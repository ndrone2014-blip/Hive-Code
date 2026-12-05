from __future__ import annotations

import re
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import require_verified
from app.core import pubsub
from app.database.session import get_db
from app.execution import client, policy
from app.models import ExecRun, User
from app.execution.results import parse_errors, parse_tests
from app.projects import secrets
from app.projects import service as projects
from app.projects.access import get_project
from app.services import usage
from app.services.events import activity

router = APIRouter(prefix="/api", tags=["execution"])


@router.get("/execution/status")
def status():
    return {"server_execution": client.available(), "message": None if client.available() else client.UNAVAILABLE}


class ExecIn(BaseModel):
    command: str | None = Field(default=None, max_length=300)
    file: str | None = Field(default=None, max_length=255)
    kind: str = Field(default="run", pattern="^(run|test|terminal)$")
    stdin: str = Field(default="", max_length=64 * 1024)
    run_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")  # chosen by the client so it can stop the run


def _tail(text: str, n: int = 20_000) -> str:
    return text if len(text) <= n else "…" + text[-n:]


def record_run(db: Session, p, user: User, kind: str, where: str, command: str, result: dict) -> ExecRun:
    output = (result.get("stdout") or "") + "\n" + (result.get("stderr") or "")
    paths = {f.path for f in projects.list_files(db, p) if not f.is_dir}
    errors = parse_errors(output, paths)
    tests = parse_tests(output, result.get("exit_code"), result.get("duration_ms")) if kind == "test" else None
    row = ExecRun(project_id=p.id, user_id=user.id, kind=kind, where=where, command=command[:400],
                  exit_code=result.get("exit_code"), timed_out=bool(result.get("timed_out")),
                  duration_ms=int(result.get("duration_ms") or 0), stdout_tail=_tail(result.get("stdout") or ""),
                  stderr_tail=_tail(result.get("stderr") or ""), results={"errors": errors, "tests": tests})
    db.add(row)
    db.commit()
    return row


@router.post("/projects/{project_id}/execute")
async def execute(project_id: uuid.UUID, body: ExecIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="editor")
    if body.file:
        argv = policy.run_file_argv(body.file)
        label = f"run {body.file}"
    elif body.command:
        argv = policy.parse_command(body.command)
        label = body.command
    else:
        raise HTTPException(400, "Choose a file to run or enter a command.")
    usage.check(db, user.id, "exec_seconds")
    channel = f"project:{p.id}"
    run_id = body.run_id or uuid.uuid4().hex
    env = secrets.env_for(db, p)
    redact = secrets.redactor(env)
    pubsub.publish(channel, {"type": "exec_start", "run_id": run_id, "argv": argv})

    def on_output(stream: str, data: str) -> None:
        pubsub.publish(channel, {"type": "exec_output", "run_id": run_id, "stream": stream, "data": redact(data)})

    result = await client.run(db, p, argv, on_output=on_output, stdin=body.stdin, run_id=run_id, env=env)
    result["stdout"], result["stderr"] = redact(result.get("stdout") or ""), redact(result.get("stderr") or "")
    usage.record(db, user.id, "exec_seconds", amount=result["duration_ms"] / 1000)
    pubsub.publish(channel, {"type": "exec_end", "run_id": run_id, **{k: result[k] for k in ("exit_code", "timed_out", "duration_ms")}})
    row = record_run(db, p, user, body.kind, "sandbox", label, result)
    if body.kind == "test":
        passed = result["exit_code"] == 0
        activity(db, user.id, "tests_passed" if passed else "tests_failed",
                 f"Tests {'passed' if passed else 'failed'} in “{p.name}”", project_id=p.id)
    return {"run_id": run_id, "argv": argv, **result, "record_id": str(row.id), **(row.results or {})}


@router.post("/projects/{project_id}/execute/{run_id}/stop")
async def stop(project_id: uuid.UUID, run_id: str, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    get_project(db, user, project_id, need="editor")
    if not re.match(r"^[a-f0-9]{32}$", run_id):
        raise HTTPException(400, "Bad run id.")
    await client.stop(run_id)
    return {"ok": True}


class BrowserRunIn(BaseModel):
    kind: str = Field(default="run", pattern="^(run|test)$")
    command: str = Field(default="", max_length=300)
    exit_code: int | None = None
    timed_out: bool = False
    duration_ms: int = Field(default=0, ge=0)
    output: str = Field(default="", max_length=200_000)


@router.post("/projects/{project_id}/runs")
def record_browser_run(project_id: uuid.UUID, body: BrowserRunIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    """Record a run that happened in the user's browser (labelled as such) so history, debugging and health see it."""
    p = get_project(db, user, project_id, need="editor")
    row = record_run(db, p, user, body.kind, "browser", body.command,
                     {"stdout": body.output, "stderr": "", "exit_code": body.exit_code, "timed_out": body.timed_out, "duration_ms": body.duration_ms})
    return {"id": str(row.id), **(row.results or {})}


@router.get("/projects/{project_id}/runs")
def list_runs(project_id: uuid.UUID, kind: str | None = Query(default=None, pattern="^(run|test|terminal)$"), limit: int = Query(30, le=100),
              user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    stmt = select(ExecRun).where(ExecRun.project_id == p.id)
    if kind:
        stmt = stmt.where(ExecRun.kind == kind)
    rows = db.execute(stmt.order_by(ExecRun.created_at.desc()).limit(limit)).scalars()
    return [{"id": str(r.id), "kind": r.kind, "where": r.where, "command": r.command, "exit_code": r.exit_code,
             "timed_out": r.timed_out, "duration_ms": r.duration_ms, "created_at": r.created_at,
             "stdout": r.stdout_tail, "stderr": r.stderr_tail, **(r.results or {})} for r in rows]


class AnalyzeIn(BaseModel):
    output: str = Field(max_length=200_000)
    exit_code: int | None = None
    kind: str = Field(default="run", pattern="^(run|test)$")


@router.post("/projects/{project_id}/analyze-output")
def analyze_output(project_id: uuid.UUID, body: AnalyzeIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    paths = {f.path for f in projects.list_files(db, p) if not f.is_dir}
    return {"errors": parse_errors(body.output, paths),
            "tests": parse_tests(body.output, body.exit_code) if body.kind == "test" else None}
