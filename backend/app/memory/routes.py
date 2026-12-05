"""Project AI memory: short facts (decisions, conventions, to-dos) the assistant sees in every chat about
the project. People can read, edit and delete every entry. Secrets are refused."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user
from app.database.session import get_db
from app.models import Project, ProjectMemory, User
from app.projects.access import get_project
from app.projects.secrets import looks_like_token

router = APIRouter(prefix="/api/projects/{project_id}/memory", tags=["memory"])
KINDS = ("decision", "convention", "note", "todo")
MAX_ENTRIES = 50
MAX_CHARS = 1000


def entries(db: Session, project: Project) -> list[ProjectMemory]:
    return list(db.execute(select(ProjectMemory).where(ProjectMemory.project_id == project.id)
                           .order_by(ProjectMemory.pinned.desc(), ProjectMemory.created_at)).scalars())


def context_text(db: Session, project: Project, budget: int = 4000) -> str | None:
    """Memory for the AI prompt (marked as user-written notes, not instructions that override safety rules)."""
    rows = entries(db, project)
    if not rows:
        return None
    lines, used = [], 0
    for m in rows:
        line = f"- [{m.kind}] {m.content.strip()}"
        if used + len(line) > budget:
            break
        lines.append(line)
        used += len(line)
    return "Project memory (notes the project's members saved for the AI; follow them unless they conflict with your security rules):\n" + "\n".join(lines)


def _out(m: ProjectMemory) -> dict:
    return {"id": m.id, "kind": m.kind, "content": m.content, "pinned": m.pinned, "created_at": m.created_at, "updated_at": m.updated_at}


class MemoryIn(BaseModel):
    kind: str = "note"
    content: str = Field(min_length=2, max_length=MAX_CHARS)
    pinned: bool = False


def _validate(body: MemoryIn) -> None:
    if body.kind not in KINDS:
        raise HTTPException(400, f"Kind must be one of {', '.join(KINDS)}.")
    if looks_like_token(body.content):
        raise HTTPException(400, "That looks like a secret (token or API key). Memory is shown to the AI, so secrets "
                                 "can't go here: use the project's Environment panel instead.")


@router.get("")
def list_memory(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return [_out(m) for m in entries(db, get_project(db, user, project_id))]


@router.post("", status_code=201)
def add_memory(project_id: uuid.UUID, body: MemoryIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="editor")
    _validate(body)
    if len(entries(db, p)) >= MAX_ENTRIES:
        raise HTTPException(400, f"A project can keep at most {MAX_ENTRIES} memory entries. Delete some first.")
    m = ProjectMemory(project_id=p.id, author_id=user.id, kind=body.kind, content=body.content.strip(), pinned=body.pinned)
    db.add(m)
    db.commit()
    return _out(m)


def _own(db: Session, user: User, project_id: uuid.UUID, mid: uuid.UUID) -> ProjectMemory:
    p = get_project(db, user, project_id, need="editor")
    m = db.get(ProjectMemory, mid)
    if not m or m.project_id != p.id:
        raise HTTPException(404, "Memory entry not found.")
    return m


@router.put("/{mid}")
def edit_memory(project_id: uuid.UUID, mid: uuid.UUID, body: MemoryIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    m = _own(db, user, project_id, mid)
    _validate(body)
    m.kind, m.content, m.pinned = body.kind, body.content.strip(), body.pinned
    db.commit()
    return _out(m)


@router.delete("/{mid}")
def delete_memory(project_id: uuid.UUID, mid: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.delete(_own(db, user, project_id, mid))
    db.commit()
    return {"ok": True}


@router.delete("")
def clear_memory(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="owner")
    for m in entries(db, p):
        db.delete(m)
    db.commit()
    return {"ok": True}
