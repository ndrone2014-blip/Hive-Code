"""Hive Code execution runner.

A tiny service that runs user code in throwaway, locked-down Docker containers.
It is deliberately separate from the main API: it holds no application secrets,
no database credentials and no user data beyond the files of the current run.

Each run:
  * gets a fresh container from the sandbox image, removed afterwards
  * runs as an unprivileged user (uid 10001) with all capabilities dropped
  * has NO network, a read-only root filesystem and no-new-privileges
  * is limited in CPU, memory, process count, open files and disk (tmpfs quotas)
  * is killed when it exceeds its timeout or output limit
Files arrive as a tar stream on stdin, so nothing from the host is ever mounted.
"""

from __future__ import annotations

import asyncio
import base64
import hmac
import io
import json
import os
import posixpath
import tarfile
import time
import uuid

from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

TOKEN = os.environ.get("RUNNER_TOKEN", "")
IMAGE = os.environ.get("SANDBOX_IMAGE", "hive-sandbox:latest")
MEMORY = os.environ.get("SANDBOX_MEMORY", "256m")
CPUS = os.environ.get("SANDBOX_CPUS", "0.5")
PIDS = os.environ.get("SANDBOX_PIDS", "128")
DISK = os.environ.get("SANDBOX_DISK", "100m")
MAX_OUTPUT = int(os.environ.get("SANDBOX_MAX_OUTPUT", str(256 * 1024)))
MAX_CONCURRENT = int(os.environ.get("SANDBOX_MAX_CONCURRENT", "4"))
MAX_TIMEOUT = 120

app = FastAPI(title="Hive Code Runner", docs_url=None, redoc_url=None, openapi_url=None)
_slots = asyncio.Semaphore(MAX_CONCURRENT)


class FileIn(BaseModel):
    path: str = Field(max_length=255)
    content_b64: str


class RunIn(BaseModel):
    files: list[FileIn] = Field(default_factory=list, max_length=3000)
    argv: list[str] = Field(min_length=1, max_length=40)
    timeout: int = Field(default=20, ge=1, le=MAX_TIMEOUT)
    stdin: str = Field(default="", max_length=64 * 1024)  # text fed to the program's input()


def _safe(path: str) -> str:
    norm = posixpath.normpath(path)
    if not path or norm.startswith(("/", "..")) or "\x00" in path or "\\" in path or norm == ".":
        raise HTTPException(400, f"unsafe path {path!r}")
    return norm


STDIN_NAME = ".hive-stdin"


def _tar(files: list[FileIn], stdin: str = "") -> bytes:
    buf = io.BytesIO()
    total = 0
    entries = [(_safe(f.path), base64.b64decode(f.content_b64)) for f in files if _safe(f.path) != STDIN_NAME]
    entries.append((STDIN_NAME, stdin.encode()))
    with tarfile.open(fileobj=buf, mode="w") as tar:
        for path, data in entries:
            total += len(data)
            if total > 50 * 1024 * 1024:
                raise HTTPException(413, "files too large")
            info = tarfile.TarInfo(path)
            info.size = len(data)
            info.mode = 0o644
            info.uid = info.gid = 10001
            info.mtime = int(time.time())
            tar.addfile(info, io.BytesIO(data))
    return buf.getvalue()


def _docker_argv(name: str, argv: list[str]) -> list[str]:
    return [
        "docker", "run", "-i", "--rm", "--name", name,
        "--network", "none",
        "--memory", MEMORY, "--memory-swap", MEMORY,
        "--cpus", CPUS,
        "--pids-limit", PIDS,
        "--ulimit", "nofile=256:256",
        "--ulimit", "fsize=52428800:52428800",
        "--read-only",
        "--tmpfs", "/tmp:rw,exec,nosuid,size=64m",
        "--tmpfs", f"/workspace:rw,exec,nosuid,size={DISK},uid=10001,gid=10001,mode=0755",
        "--user", "10001:10001",
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        "--workdir", "/workspace",
        "--env", "HOME=/tmp",
        "--label", "hive-sandbox=1",
        IMAGE,
        # Unpack the project, move the program's input out of the project folder, then run with it on stdin.
        "sh", "-c", f'tar -x -f - -C /workspace && mv /workspace/{STDIN_NAME} /tmp/{STDIN_NAME} && exec "$@" < /tmp/{STDIN_NAME}', "hive", *argv,
    ]


@app.get("/health")
async def health():
    proc = await asyncio.create_subprocess_exec(
        "docker", "image", "inspect", IMAGE, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL
    )
    return {"ok": (await proc.wait()) == 0, "image": IMAGE}


@app.post("/run")
async def run(body: RunIn, authorization: str = Header(default="")):
    if not TOKEN or not hmac.compare_digest(authorization, f"Bearer {TOKEN}"):
        raise HTTPException(401, "unauthorized")
    payload = _tar(body.files, body.stdin)
    name = f"hive-run-{uuid.uuid4().hex[:12]}"

    async def stream():
        async with _slots:
            proc = await asyncio.create_subprocess_exec(
                *_docker_argv(name, body.argv),
                stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            )
            proc.stdin.write(payload)
            await proc.stdin.drain()
            proc.stdin.close()
            queue: asyncio.Queue = asyncio.Queue()
            state = {"bytes": 0, "truncated": False}

            async def pump(reader, kind):
                while True:
                    chunk = await reader.read(4096)
                    if not chunk:
                        break
                    state["bytes"] += len(chunk)
                    if state["bytes"] > MAX_OUTPUT:
                        state["truncated"] = True
                        await queue.put({"type": kind, "data": "\n[output limit reached; stopping]\n"})
                        await _kill(name)
                        break
                    await queue.put({"type": kind, "data": chunk.decode("utf-8", "replace")})

            pumps = [asyncio.create_task(pump(proc.stdout, "stdout")), asyncio.create_task(pump(proc.stderr, "stderr"))]
            done_pumps = asyncio.gather(*pumps)
            timed_out = False
            deadline = time.monotonic() + body.timeout + 3  # small allowance for container start
            while True:
                try:
                    ev = await asyncio.wait_for(queue.get(), timeout=0.2)
                    yield json.dumps(ev) + "\n"
                except asyncio.TimeoutError:
                    pass
                if done_pumps.done() and queue.empty():
                    break
                if time.monotonic() > deadline and not timed_out:
                    timed_out = True
                    await _kill(name)
            code = await proc.wait()
            yield json.dumps({"type": "exit", "exit_code": code, "timed_out": timed_out, "truncated": state["truncated"]}) + "\n"

    return StreamingResponse(stream(), media_type="application/x-ndjson")


async def _kill(name: str) -> None:
    p = await asyncio.create_subprocess_exec("docker", "kill", name, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
    await p.wait()
