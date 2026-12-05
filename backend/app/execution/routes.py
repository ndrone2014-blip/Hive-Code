from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.auth.deps import require_verified
from app.core import pubsub
from app.database.session import get_db
from app.execution import client, policy
from app.models import User
from app.projects import service as projects
from app.services import usage
from app.services.events import activity

router = APIRouter(prefix="/api", tags=["execution"])


@router.get("/execution/status")
def status():
    return {"server_execution": client.available(), "message": None if client.available() else client.UNAVAILABLE}


class ExecIn(BaseModel):
    command: str | None = Field(default=None, max_length=300)
    file: str | None = Field(default=None, max_length=255)
    kind: str = Field(default="run", pattern="^(run|test)$")
    stdin: str = Field(default="", max_length=64 * 1024)


@router.post("/projects/{project_id}/execute")
async def execute(project_id: uuid.UUID, body: ExecIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = projects.get_owned_project(db, user, project_id)
    if body.file:
        argv = policy.run_file_argv(body.file)
    elif body.command:
        argv = policy.parse_command(body.command)
    else:
        raise HTTPException(400, "Choose a file to run or enter a command.")
    usage.check(db, user.id, "exec_seconds")
    channel = f"project:{p.id}"
    run_id = str(uuid.uuid4())
    pubsub.publish(channel, {"type": "exec_start", "run_id": run_id, "argv": argv})

    def on_output(stream: str, data: str) -> None:
        pubsub.publish(channel, {"type": "exec_output", "run_id": run_id, "stream": stream, "data": data})

    result = await client.run(db, p, argv, on_output=on_output, stdin=body.stdin)
    usage.record(db, user.id, "exec_seconds", amount=result["duration_ms"] / 1000)
    pubsub.publish(channel, {"type": "exec_end", "run_id": run_id, **{k: result[k] for k in ("exit_code", "timed_out", "duration_ms")}})
    if body.kind == "test":
        passed = result["exit_code"] == 0
        activity(db, user.id, "tests_passed" if passed else "tests_failed",
                 f"Tests {'passed' if passed else 'failed'} in “{p.name}”", project_id=p.id)
    return {"run_id": run_id, "argv": argv, **result}
