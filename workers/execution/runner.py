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
    id: str | None = Field(default=None, pattern=r"^[a-f0-9]{8,32}$")  # lets the API stop this run
    env: dict[str, str] = Field(default_factory=dict, max_length=100)  # the project's own variables (never app secrets)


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


ENV_NAME = __import__("re").compile(r"^[A-Za-z_][A-Za-z0-9_]{0,99}$")


def _env_file(env: dict[str, str]) -> str | None:
    """Write variables to a private temp file (keeps values out of the process list)."""
    if not env:
        return None
    import tempfile

    fd, path = tempfile.mkstemp(prefix="hive-env-")
    with os.fdopen(fd, "w") as fh:
        for k, v in env.items():
            if not ENV_NAME.match(k) or "\n" in v or "\x00" in v:
                raise HTTPException(400, f"invalid environment variable {k!r}")
            fh.write(f"{k}={v}\n")
    os.chmod(path, 0o600)
    return path


def _docker_argv(name: str, argv: list[str], env_file: str | None = None) -> list[str]:
    return [
        "docker", "run", "-i", "--rm", "--name", name, *(["--env-file", env_file] if env_file else []),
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
    name = f"hive-run-{body.id or uuid.uuid4().hex[:12]}"
    env_file = _env_file(body.env)

    async def stream():
        async with _slots:
            proc = await asyncio.create_subprocess_exec(
                *_docker_argv(name, body.argv, env_file),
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
            if env_file:
                os.unlink(env_file)
            yield json.dumps({"type": "exit", "exit_code": code, "timed_out": timed_out, "truncated": state["truncated"]}) + "\n"

    return StreamingResponse(stream(), media_type="application/x-ndjson")


async def _kill(name: str) -> None:
    p = await asyncio.create_subprocess_exec("docker", "kill", name, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
    await p.wait()


def _auth(authorization: str) -> None:
    if not TOKEN or not hmac.compare_digest(authorization, f"Bearer {TOKEN}"):
        raise HTTPException(401, "unauthorized")


@app.post("/stop/{run_id}")
async def stop_run(run_id: str, authorization: str = Header(default="")):
    _auth(authorization)
    if not __import__("re").match(r"^[a-f0-9]{8,32}$", run_id):
        raise HTTPException(400, "bad id")
    await _kill(f"hive-run-{run_id}")
    return {"ok": True}


# ----------------------------------------------------------------------------- jobs
# Long-running processes (Discord bots, preview dev servers). Each job gets its own
# container and volume, the same lockdown as runs (non-root, read-only root, no
# capabilities, memory/CPU/PID limits) but outbound network so bots can reach
# Discord and `pip/npm install` can download packages. Containers on the job network
# cannot talk to each other (ICC disabled). Block the host and cloud metadata
# addresses with a firewall on the runner machine (see docs/BOT_RUNTIME_ARCHITECTURE.md).

import re as _re

import httpx
from fastapi import Request
from fastapi.responses import Response

JOB_NETWORK = os.environ.get("JOB_NETWORK", "hive-jobs")
JOB_MEMORY = os.environ.get("JOB_MEMORY", "384m")
JOB_CPUS = os.environ.get("JOB_CPUS", "0.5")
MAX_JOBS = int(os.environ.get("MAX_JOBS", "10"))
JOB_ID = _re.compile(r"^[a-f0-9]{8,32}$")
_HOP = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailers", "transfer-encoding", "upgrade",
        "content-encoding", "content-length", "host"}


class JobIn(BaseModel):
    id: str = Field(pattern=r"^[a-f0-9]{8,32}$")
    files: list[FileIn] = Field(default_factory=list, max_length=3000)
    command: str = Field(min_length=1, max_length=600)  # run with sh -c inside the sandbox
    env: dict[str, str] = Field(default_factory=dict, max_length=100)
    network: bool = True
    port: int | None = Field(default=None, ge=1024, le=65535)


async def _sh(*args: str, stdin: bytes | None = None, timeout: float = 60) -> tuple[int, str, str]:
    proc = await asyncio.create_subprocess_exec(
        *args, stdin=asyncio.subprocess.PIPE if stdin is not None else asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
    )
    try:
        out, err = await asyncio.wait_for(proc.communicate(stdin), timeout=timeout)
    except asyncio.TimeoutError:
        proc.kill()
        return 124, "", "timeout"
    return proc.returncode, out.decode("utf-8", "replace"), err.decode("utf-8", "replace")


async def _ensure_network() -> None:
    code, _, _ = await _sh("docker", "network", "inspect", JOB_NETWORK)
    if code != 0:
        await _sh("docker", "network", "create", "--driver", "bridge",
                  "-o", "com.docker.network.bridge.enable_icc=false", JOB_NETWORK)


async def _inspect(name: str) -> dict | None:
    code, out, _ = await _sh("docker", "inspect", name)
    if code != 0:
        return None
    try:
        return json.loads(out)[0]
    except (ValueError, IndexError):
        return None


@app.post("/jobs")
async def start_job(body: JobIn, authorization: str = Header(default="")):
    _auth(authorization)
    if "\n" in body.command or "\x00" in body.command:
        raise HTTPException(400, "command must be one line")
    code, out, _ = await _sh("docker", "ps", "-q", "--filter", "label=hive-job=1")
    if len(out.split()) >= MAX_JOBS:
        raise HTTPException(429, "The runner is at its job limit. Stop another bot or preview first.")
    name, vol = f"hive-job-{body.id}", f"hive-job-{body.id}"
    await _sh("docker", "rm", "-f", name)
    await _sh("docker", "volume", "rm", "-f", vol)
    code, _, err = await _sh("docker", "volume", "create", "--label", "hive-job=1", vol)
    if code != 0:
        raise HTTPException(500, f"volume create failed: {err[:200]}")
    payload = _tar(body.files, "")
    code, _, err = await _sh(
        "docker", "run", "-i", "--rm", "--network", "none", "--cap-drop", "ALL", "--cap-add", "CHOWN", "--cap-add", "DAC_OVERRIDE",
        "--cap-add", "FOWNER", "--security-opt", "no-new-privileges", "--user", "0:0", "-v", f"{vol}:/workspace", IMAGE,
        "sh", "-c", "tar -x -f - -C /workspace && rm -f /workspace/.hive-stdin && chown -R 10001:10001 /workspace",
        stdin=payload, timeout=120,
    )
    if code != 0:
        await _sh("docker", "volume", "rm", "-f", vol)
        raise HTTPException(500, f"could not copy files: {err[:300]}")
    if body.network:
        await _ensure_network()
    env_file = _env_file({**body.env, **({"PORT": str(body.port), "HOST": "0.0.0.0"} if body.port else {})})
    argv = [
        "docker", "run", "-d", "--name", name, "--label", "hive-job=1", "--restart", "on-failure:3",
        "--network", JOB_NETWORK if body.network else "none",
        "--memory", JOB_MEMORY, "--memory-swap", JOB_MEMORY, "--cpus", JOB_CPUS, "--pids-limit", "256",
        "--ulimit", "nofile=1024:1024", "--read-only", "--tmpfs", "/tmp:rw,exec,nosuid,size=256m",
        "--user", "10001:10001", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "-v", f"{vol}:/workspace", "--workdir", "/workspace", "--env", "HOME=/tmp", "--env", "npm_config_cache=/tmp/.npm",
        *(["--env-file", env_file] if env_file else []),
        IMAGE, "sh", "-c", body.command,
    ]
    code, out, err = await _sh(*argv)
    if env_file:
        os.unlink(env_file)
    if code != 0:
        await _sh("docker", "volume", "rm", "-f", vol)
        raise HTTPException(500, f"could not start: {err[:300]}")
    return {"ok": True, "name": name}


@app.get("/jobs/{job_id}")
async def job_status(job_id: str, authorization: str = Header(default="")):
    _auth(authorization)
    if not JOB_ID.match(job_id):
        raise HTTPException(400, "bad id")
    info = await _inspect(f"hive-job-{job_id}")
    if not info:
        return {"exists": False}
    st = info.get("State", {})
    nets = (info.get("NetworkSettings") or {}).get("Networks") or {}
    return {
        "exists": True, "running": st.get("Running", False), "status": st.get("Status"), "exit_code": st.get("ExitCode"),
        "oom_killed": st.get("OOMKilled", False), "restarting": st.get("Restarting", False),
        "restart_count": info.get("RestartCount", 0), "started_at": st.get("StartedAt"), "finished_at": st.get("FinishedAt"),
        "error": st.get("Error") or None, "has_ip": any(n.get("IPAddress") for n in nets.values()),
    }


@app.get("/jobs/{job_id}/logs")
async def job_logs(job_id: str, tail: int = 300, authorization: str = Header(default="")):
    _auth(authorization)
    if not JOB_ID.match(job_id):
        raise HTTPException(400, "bad id")
    code, out, err = await _sh("docker", "logs", "--tail", str(max(1, min(tail, 2000))), f"hive-job-{job_id}")
    if code != 0:
        return {"logs": "", "error": "not found"}
    # docker logs writes the container's stdout to our stdout and its stderr to our stderr.
    return {"logs": (out + err)[-200_000:]}


@app.get("/jobs/{job_id}/stats")
async def job_stats(job_id: str, authorization: str = Header(default="")):
    _auth(authorization)
    if not JOB_ID.match(job_id):
        raise HTTPException(400, "bad id")
    code, out, _ = await _sh("docker", "stats", "--no-stream", "--format", "{{json .}}", f"hive-job-{job_id}", timeout=20)
    if code != 0 or not out.strip():
        return {"available": False}
    s = json.loads(out.strip().splitlines()[0])
    return {"available": True, "cpu": s.get("CPUPerc"), "memory": s.get("MemUsage"), "memory_percent": s.get("MemPerc")}


@app.delete("/jobs/{job_id}")
async def stop_job(job_id: str, authorization: str = Header(default="")):
    _auth(authorization)
    if not JOB_ID.match(job_id):
        raise HTTPException(400, "bad id")
    await _sh("docker", "rm", "-f", f"hive-job-{job_id}")
    await _sh("docker", "volume", "rm", "-f", f"hive-job-{job_id}")
    return {"ok": True}


@app.api_route("/jobs/{job_id}/http/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"])
async def job_http(job_id: str, path: str, request: Request, port: int, authorization: str = Header(default="")):
    """Forward an HTTP request to a preview server inside a job container (job network only)."""
    _auth(authorization)
    if not JOB_ID.match(job_id) or not (1024 <= port <= 65535):
        raise HTTPException(400, "bad target")
    info = await _inspect(f"hive-job-{job_id}")
    nets = ((info or {}).get("NetworkSettings") or {}).get("Networks") or {}
    ip = (nets.get(JOB_NETWORK) or {}).get("IPAddress")
    if not ip:
        raise HTTPException(503, "The preview server is not running.")
    headers = {k: v for k, v in request.headers.items() if k.lower() not in _HOP and k.lower() not in ("authorization", "cookie")}
    url = f"http://{ip}:{port}/{path}"
    if request.url.query:
        q = "&".join(x for x in request.url.query.split("&") if not x.startswith("port="))
        if q:
            url += "?" + q
    try:
        async with httpx.AsyncClient(timeout=30, follow_redirects=False) as c:
            r = await c.request(request.method, url, headers=headers, content=await request.body())
    except httpx.HTTPError as e:
        raise HTTPException(502, f"The preview server did not answer ({type(e).__name__}). It may still be starting.")
    out_headers = {k: v for k, v in r.headers.items() if k.lower() not in _HOP and k.lower() != "set-cookie"}
    return Response(r.content, status_code=r.status_code, headers=out_headers)


# ---------------------------------------------------------------------- builds
class BuildIn(BaseModel):
    id: str = Field(pattern=r"^[a-f0-9]{8,32}$")
    files: list[FileIn] = Field(default_factory=list, max_length=3000)
    command: str = Field(default="", max_length=600)  # empty = publish files as they are
    output_dir: str = Field(default=".", max_length=200)
    env: dict[str, str] = Field(default_factory=dict, max_length=100)
    timeout: int = Field(default=300, ge=10, le=900)


MAX_BUILD_OUTPUT = int(os.environ.get("MAX_BUILD_OUTPUT", str(60 * 1024 * 1024)))


@app.post("/build")
async def build(body: BuildIn, authorization: str = Header(default="")):
    """Run a production build in an isolated container and return the output folder as a tar (base64).

    The build may use the network (npm/pip installs) on the isolated job network, runs as a
    non-root user with CPU/memory/pid limits and a hard timeout, and gets only the project's
    own variables. The container and its volume are always removed afterwards.
    """
    _auth(authorization)
    if "\n" in body.command or "\x00" in body.command:
        raise HTTPException(400, "command must be one line")
    out_dir = "." if body.output_dir in ("", ".", "./") else _safe(body.output_dir)
    name = vol = f"hive-build-{body.id}"
    started = time.monotonic()
    await _sh("docker", "rm", "-f", name)
    await _sh("docker", "volume", "rm", "-f", vol)
    code, _, err = await _sh("docker", "volume", "create", "--label", "hive-build=1", vol)
    if code != 0:
        raise HTTPException(500, f"volume create failed: {err[:200]}")
    env_file = None
    try:
        code, _, err = await _sh(
            "docker", "run", "-i", "--rm", "--network", "none", "--cap-drop", "ALL", "--cap-add", "CHOWN", "--cap-add", "DAC_OVERRIDE",
            "--cap-add", "FOWNER", "--security-opt", "no-new-privileges", "--user", "0:0", "-v", f"{vol}:/workspace", IMAGE,
            "sh", "-c", "tar -x -f - -C /workspace && rm -f /workspace/.hive-stdin && chown -R 10001:10001 /workspace",
            stdin=_tar(body.files, ""), timeout=120,
        )
        if code != 0:
            raise HTTPException(500, f"could not copy files: {err[:300]}")
        log = ""
        exit_code = 0
        if body.command.strip():
            await _ensure_network()
            env_file = _env_file(body.env)
            argv = [
                "docker", "run", "--rm", "--name", name, "--label", "hive-build=1", "--network", JOB_NETWORK,
                "--memory", JOB_MEMORY, "--memory-swap", JOB_MEMORY, "--cpus", JOB_CPUS, "--pids-limit", "256",
                "--read-only", "--tmpfs", "/tmp:rw,exec,nosuid,size=512m", "--user", "10001:10001", "--cap-drop", "ALL",
                "--security-opt", "no-new-privileges", "-v", f"{vol}:/workspace", "--workdir", "/workspace",
                "--env", "HOME=/tmp", "--env", "npm_config_cache=/tmp/.npm", "--env", "CI=true", "--env", "NODE_ENV=production",
                *(["--env-file", env_file] if env_file else []),
                IMAGE, "sh", "-c", body.command,
            ]
            exit_code, out, err = await _sh(*argv, timeout=body.timeout)
            log = (out + err)[-100_000:]
            if exit_code == 124:
                await _sh("docker", "rm", "-f", name)
                return {"ok": False, "exit_code": None, "timed_out": True, "log": log + "\nBuild timed out.",
                        "duration_ms": int((time.monotonic() - started) * 1000)}
            if exit_code != 0:
                return {"ok": False, "exit_code": exit_code, "timed_out": False, "log": log,
                        "duration_ms": int((time.monotonic() - started) * 1000)}
        proc = await asyncio.create_subprocess_exec(
            "docker", "run", "--rm", "--network", "none", "--user", "10001:10001", "--cap-drop", "ALL", "--read-only",
            "-v", f"{vol}:/workspace:ro", IMAGE, "sh", "-c", 'cd "/workspace/$1" && tar -c --exclude=node_modules --exclude=.git -f - .', "hive", out_dir,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        )
        data, err_b = await asyncio.wait_for(proc.communicate(), timeout=120)
        if proc.returncode != 0:
            return {"ok": False, "exit_code": exit_code, "timed_out": False,
                    "log": log + f"\nThe output folder '{out_dir}' was not found after the build.\n{err_b.decode('utf-8', 'replace')[:300]}",
                    "duration_ms": int((time.monotonic() - started) * 1000)}
        if len(data) > MAX_BUILD_OUTPUT:
            return {"ok": False, "exit_code": exit_code, "timed_out": False, "log": log + "\nThe build output is too large.",
                    "duration_ms": int((time.monotonic() - started) * 1000)}
        return {"ok": True, "exit_code": exit_code, "timed_out": False, "log": log, "tar_b64": base64.b64encode(data).decode(),
                "duration_ms": int((time.monotonic() - started) * 1000)}
    finally:
        if env_file:
            os.unlink(env_file)
        await _sh("docker", "rm", "-f", name)
        await _sh("docker", "volume", "rm", "-f", vol)
