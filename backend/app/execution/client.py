"""Client for the isolated execution runner (workers/execution).

The main API never executes user code. It packages the project's files and asks
the runner, which starts a locked-down, throwaway container for each run.
"""

from __future__ import annotations

import base64
import json
import logging
import time
from collections.abc import Callable

import httpx
from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import Project
from app.projects import service as projects

log = logging.getLogger("hive.exec")
MAX_UPLOAD = 20 * 1024 * 1024

UNAVAILABLE = (
    "Server-side code execution is not available on this deployment (no sandbox runner configured). "
    "You can still run Python, JavaScript, TypeScript and web pages directly in your browser with the Run button."
)


def available() -> bool:
    s = get_settings()
    return bool(s.execution_runner_url and s.execution_runner_token)


def _bundle(db: Session, project: Project) -> list[dict]:
    files, total = [], 0
    for f in projects.list_files(db, project):
        if f.is_dir:
            continue
        data = projects.read_bytes(db, project, f)
        total += len(data)
        if total > MAX_UPLOAD:
            raise HTTPException(413, "Project is too large to run in the sandbox.")
        files.append({"path": f.path, "content_b64": base64.b64encode(data).decode()})
    return files


async def run(
    db: Session,
    project: Project,
    argv: list[str],
    on_output: Callable[[str, str], None] | None = None,
    timeout: int | None = None,
    stdin: str = "",
) -> dict:
    if not available():
        raise HTTPException(503, UNAVAILABLE)
    s = get_settings()
    timeout = min(timeout or s.execution_timeout_seconds, 120)
    payload = {"files": _bundle(db, project), "argv": argv, "timeout": timeout, "stdin": stdin}
    started = time.monotonic()
    result: dict = {"exit_code": None, "stdout": "", "stderr": "", "timed_out": False}
    try:
        async with httpx.AsyncClient(timeout=timeout + 30) as client:
            async with client.stream(
                "POST",
                s.execution_runner_url.rstrip("/") + "/run",
                headers={"Authorization": f"Bearer {s.execution_runner_token}"},
                json=payload,
            ) as resp:
                if resp.status_code != 200:
                    body = (await resp.aread()).decode(errors="replace")[:300]
                    raise HTTPException(502, f"Sandbox runner error ({resp.status_code}): {body}")
                async for line in resp.aiter_lines():
                    if not line.strip():
                        continue
                    ev = json.loads(line)
                    if ev["type"] in ("stdout", "stderr"):
                        result[ev["type"]] += ev["data"]
                        if on_output:
                            on_output(ev["type"], ev["data"])
                    elif ev["type"] == "exit":
                        result.update(exit_code=ev.get("exit_code"), timed_out=ev.get("timed_out", False), truncated=ev.get("truncated", False))
                    elif ev["type"] == "error":
                        raise HTTPException(502, f"Sandbox error: {ev.get('message', 'unknown')}")
    except httpx.HTTPError as e:
        log.error("runner unreachable: %s", e)
        raise HTTPException(503, "The sandbox runner is unreachable right now. Try again, or run in the browser.")
    result["duration_ms"] = int((time.monotonic() - started) * 1000)
    return result
