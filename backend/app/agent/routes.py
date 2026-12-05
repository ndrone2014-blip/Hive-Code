from __future__ import annotations

import asyncio
import uuid

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agent import workflow
from app.auth.deps import get_current_user, require_verified
from app.core import pubsub
from app.database.session import SessionLocal, get_db
from app.models import AgentRun, AgentToolExecution, User
from app.projects import service as projects
from app.projects.access import get_project
from app.providers import registry
from app.security.crypto import sign_payload, verify_payload
from app.services import usage
from app.services.events import activity

router = APIRouter(tags=["agent"])


class RunIn(BaseModel):
    project_id: uuid.UUID
    request: str = Field(min_length=3, max_length=8000)
    provider: str = "auto"
    mode: str = Field(default="agent", pattern="^(ask|plan|agent|debug|architect|review)$")


class ApproveIn(BaseModel):
    change_ids: list[str] = Field(default_factory=list, max_length=50)
    allow_command: bool = False


def _owned_run(db: Session, user: User, run_id: uuid.UUID) -> AgentRun:
    run = db.get(AgentRun, run_id)
    if not run or run.user_id != user.id:
        raise HTTPException(404, "Agent run not found.")
    return run


def run_out(db: Session, run: AgentRun, include_tools: bool = True) -> dict:
    out = {
        "id": str(run.id), "project_id": str(run.project_id), "request": run.request, "state": run.state,
        "plan": run.plan, "proposal": run.proposal, "test_command": run.test_command, "report": run.report,
        "events": run.events, "error": run.error, "provider": run.provider, "model": run.model,
        "steps_used": run.steps_used, "repair_attempts": run.repair_attempts,
        "mode": run.mode or "agent", "paused": bool(run.paused), "parent_run_id": str(run.parent_run_id) if run.parent_run_id else None,
        "writes_allowed": (run.mode or "agent") not in workflow.READ_ONLY_MODES,
        "created_at": run.created_at, "finished_at": run.finished_at,
    }
    if include_tools:
        tools = db.execute(
            select(AgentToolExecution).where(AgentToolExecution.run_id == run.id).order_by(AgentToolExecution.created_at)
        ).scalars()
        out["tool_calls"] = [
            {"tool": t.tool, "arguments": t.arguments, "ok": t.ok, "summary": t.result_summary, "duration_ms": t.duration_ms}
            for t in tools
        ]
    return out


@router.post("/api/agent/runs", status_code=201)
async def create_run(body: RunIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    return await _create(body, user, db)


async def _create(body: RunIn, user: User, db: Session, parent_id: uuid.UUID | None = None):
    need = "viewer" if body.mode in workflow.READ_ONLY_MODES else "editor"
    project = get_project(db, user, body.project_id, need=need)
    registry.resolve(db, user, body.provider)  # clear error now if no provider is configured
    usage.check(db, user.id, "agent_run")
    usage.check(db, user.id, "ai_request")
    active = db.execute(
        select(AgentRun).where(
            AgentRun.user_id == user.id, AgentRun.state.in_(["queued", "understanding", "planning", "executing", "verifying"])
        )
    ).scalars().all()
    if len(active) >= 2:
        raise HTTPException(429, "You already have agent runs in progress. Wait for them or cancel one.")
    run = AgentRun(user_id=user.id, project_id=project.id, request=body.request.strip(), provider=body.provider, events=[],
                   mode=body.mode, parent_run_id=parent_id)
    db.add(run)
    db.commit()
    usage.record(db, user.id, "agent_run")
    activity(db, user.id, "agent_started", f"Agent started: {run.request[:120]}", project_id=project.id)
    workflow.start_run(run.id)
    return run_out(db, run, include_tools=False)


@router.get("/api/agent/runs")
def list_runs(project_id: uuid.UUID | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(AgentRun).where(AgentRun.user_id == user.id)
    if project_id:
        stmt = stmt.where(AgentRun.project_id == project_id)
    rows = db.execute(stmt.order_by(AgentRun.created_at.desc()).limit(50)).scalars()
    return [{"id": str(r.id), "project_id": str(r.project_id), "request": r.request[:300], "state": r.state,
             "mode": r.mode or "agent", "paused": bool(r.paused), "steps_used": r.steps_used,
             "created_at": r.created_at, "finished_at": r.finished_at} for r in rows]


@router.get("/api/agent/runs/{run_id}")
def get_run(run_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return run_out(db, _owned_run(db, user, run_id))


@router.post("/api/agent/runs/{run_id}/approve")
async def approve(run_id: uuid.UUID, body: ApproveIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    run = _owned_run(db, user, run_id)
    if run.state != "awaiting_approval":
        raise HTTPException(409, f"This run is {run.state.replace('_', ' ')}, not waiting for approval.")
    valid = {c["id"] for c in (run.proposal or [])}
    ids = [i for i in body.change_ids if i in valid]
    if not ids and not body.allow_command:
        raise HTTPException(400, "Select at least one change to approve, or reject the proposal.")
    run.state = "executing"  # claim it so a double-click can't start two executions
    db.commit()
    workflow.approve_run(run.id, ids, body.allow_command)
    return {"ok": True}


@router.post("/api/agent/runs/{run_id}/reject")
async def reject(run_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    run = _owned_run(db, user, run_id)
    workflow.cancel_run(db, run)
    return {"ok": True}


@router.post("/api/agent/runs/{run_id}/cancel")
async def cancel(run_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    run = _owned_run(db, user, run_id)
    workflow.cancel_run(db, run)
    return {"ok": True, "state": run.state}


@router.post("/api/agent/runs/{run_id}/pause")
def pause(run_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    run = _owned_run(db, user, run_id)
    if run.state not in ("queued", "understanding", "planning"):
        raise HTTPException(409, "Only a run that is still thinking can be paused.")
    run.paused = True
    db.commit()
    return {"ok": True, "paused": True}


@router.post("/api/agent/runs/{run_id}/resume")
def resume(run_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    run = _owned_run(db, user, run_id)
    run.paused = False
    db.commit()
    return {"ok": True, "paused": False}


@router.post("/api/agent/runs/{run_id}/retry", status_code=201)
async def retry(run_id: uuid.UUID, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    old = _owned_run(db, user, run_id)
    if old.state not in workflow.TERMINAL_STATES:
        raise HTTPException(409, "Wait for the run to finish (or cancel it) before retrying.")
    body = RunIn(project_id=old.project_id, request=old.request, provider=old.provider or "auto", mode=old.mode or "agent")
    return await _create(body, user, db, parent_id=old.id)


@router.post("/api/agent/runs/{run_id}/revert")
def revert(run_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    run = _owned_run(db, user, run_id)
    if run.state not in workflow.TERMINAL_STATES and run.state != "awaiting_approval":
        raise HTTPException(409, "Wait for the run to finish (or cancel it) before reverting.")
    n = workflow.revert_run(db, run, user)
    return {"ok": True, "reverted": n}


# ------------------------------------------------------------ live WebSockets

class TicketIn(BaseModel):
    channel: str = Field(max_length=100)


@router.post("/api/ws-ticket")
def ws_ticket(body: TicketIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Short-lived signed ticket for opening a WebSocket (works across domains without cookies)."""
    kind, _, ident = body.channel.partition(":")
    try:
        oid = uuid.UUID(ident)
    except ValueError:
        raise HTTPException(400, "Bad channel.")
    if kind == "agent":
        _owned_run(db, user, oid)
    elif kind == "project":
        get_project(db, user, oid)
    else:
        raise HTTPException(400, "Bad channel.")
    return {"ticket": sign_payload({"u": str(user.id), "ch": f"{kind}:{oid}"}, ttl_seconds=60)}


@router.websocket("/ws/{kind}/{ident}")
async def ws(websocket: WebSocket, kind: str, ident: str, ticket: str = ""):
    payload = verify_payload(ticket)
    channel = f"{kind}:{ident}"
    if not payload or payload.get("ch") != channel:
        await websocket.close(code=4401)
        return
    with SessionLocal() as db:  # re-check the user still exists and isn't suspended
        user = db.get(User, uuid.UUID(payload["u"]))
        if not user or user.suspended:
            await websocket.close(code=4403)
            return
    await websocket.accept()
    q = pubsub.subscribe(channel)
    try:
        await websocket.send_json({"type": "hello", "channel": channel})
        while True:
            try:
                ev = await asyncio.wait_for(q.get(), timeout=25)
                await websocket.send_json(ev)
            except asyncio.TimeoutError:
                await websocket.send_json({"type": "ping"})
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        pubsub.unsubscribe(channel, q)
