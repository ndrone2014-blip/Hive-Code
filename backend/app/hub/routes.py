"""API Hub endpoints: browse the catalog, save/test your own keys, hand a key to a project."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user, require_admin
from app.database.session import get_db
from app.hub import service
from app.models import ApiAssignment, ApiConnection, User, utcnow
from app.projects import secrets as project_secrets
from app.projects.access import get_project
from app.security.crypto import EncryptionUnavailable, decrypt_secret, encrypt_secret, mask_secret
from app.security.ratelimit import limiter
from app.services.events import audit

router = APIRouter(prefix="/api", tags=["api-hub"])
MAX_CONNECTIONS = 50


def _ad(user_id: uuid.UUID, conn_id: uuid.UUID) -> str:
    return f"apihub:{user_id}:{conn_id}"


def _conn_out(c: ApiConnection) -> dict:
    return {"id": c.id, "api_id": c.api_id, "label": c.label, "hint": c.hint, "env_var": c.env_var,
            "last_tested_at": c.last_tested_at, "last_test_ok": c.last_test_ok, "last_test_message": c.last_test_message,
            "created_at": c.created_at, "projects": [{"project_id": a.project_id, "env_var": a.env_var} for a in c.assignments]}


def _own(db: Session, user: User, cid: uuid.UUID) -> ApiConnection:
    c = db.get(ApiConnection, cid)
    if not c or c.user_id != user.id:
        raise HTTPException(404, "Key not found.")
    return c


@router.get("/hub/apis")
def list_apis(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    entries = service.catalog(db)
    return {"apis": [e.model_dump(exclude={"hidden"}) for e in entries], "categories": sorted({e.category for e in entries})}


@router.get("/hub/connections")
def list_connections(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.execute(select(ApiConnection).where(ApiConnection.user_id == user.id).order_by(ApiConnection.created_at)).scalars()
    return [_conn_out(c) for c in rows]


class ConnectionIn(BaseModel):
    api_id: str = Field(max_length=60)
    api_key: str = Field(min_length=8, max_length=400)
    label: str = Field(default="", max_length=120)


@router.post("/hub/connections", status_code=201)
async def add_connection(body: ConnectionIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    entry = service.get_entry(db, body.api_id)
    if entry.auth == "none":
        raise HTTPException(400, f"{entry.name} doesn't need a key.")
    key = body.api_key.strip()
    if any(ch.isspace() for ch in key):
        raise HTTPException(400, "API keys don't contain spaces or line breaks.")
    if entry.key_prefix and not key.startswith(tuple(entry.key_prefix)):
        raise HTTPException(400, f"{entry.name} only accepts keys starting with {' or '.join(entry.key_prefix)} here.")
    count = len(list(db.execute(select(ApiConnection.id).where(ApiConnection.user_id == user.id)).scalars()))
    if count >= MAX_CONNECTIONS:
        raise HTTPException(400, f"You can save at most {MAX_CONNECTIONS} API keys.")
    c = ApiConnection(id=uuid.uuid4(), user_id=user.id, api_id=entry.id, label=body.label.strip() or entry.name,
                      hint=mask_secret(key), env_var=entry.env_var or "API_KEY", secret_enc="")
    try:
        c.secret_enc = encrypt_secret(key, associated_data=_ad(user.id, c.id))
    except EncryptionUnavailable as e:
        raise HTTPException(503, str(e))
    db.add(c)
    db.commit()
    audit(db, "security", "api_key_saved", actor_id=user.id, target=entry.id)
    if entry.test:
        await _test(db, entry, c, key)
    db.refresh(c)
    return _conn_out(c)


async def _test(db: Session, entry: service.Entry, c: ApiConnection, key: str) -> None:
    ok, msg = await service.run_test(entry, key)
    c.last_tested_at, c.last_test_ok, c.last_test_message = utcnow(), ok, msg
    db.commit()


@router.post("/hub/connections/{cid}/test")
async def test_connection(cid: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not limiter.hit(f"hubtest:{user.id}", 10, 60):
        raise HTTPException(429, "Too many tests. Try again in a minute.")
    c = _own(db, user, cid)
    entry = service.get_entry(db, c.api_id)
    try:
        key = decrypt_secret(c.secret_enc, associated_data=_ad(user.id, c.id))
    except Exception:
        raise HTTPException(409, "This key can't be read any more (the server's encryption key changed). Remove it and add it again.")
    await _test(db, entry, c, key)
    return _conn_out(c)


@router.post("/hub/apis/{api_id}/test")
async def test_keyless(api_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not limiter.hit(f"hubtest:{user.id}", 10, 60):
        raise HTTPException(429, "Too many tests. Try again in a minute.")
    entry = service.get_entry(db, api_id)
    if entry.auth != "none":
        raise HTTPException(400, "Save a key first, then test it.")
    ok, msg = await service.run_test(entry, None)
    return {"ok": ok, "message": msg}


@router.delete("/hub/connections/{cid}")
def delete_connection(cid: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = _own(db, user, cid)
    for a in list(c.assignments):
        _unassign(db, user, c, a)
    db.delete(c)
    db.commit()
    audit(db, "security", "api_key_deleted", actor_id=user.id, target=c.api_id)
    return {"ok": True}


class AssignIn(BaseModel):
    project_id: uuid.UUID
    env_var: str | None = Field(default=None, max_length=60)


@router.post("/hub/connections/{cid}/assign")
def assign(cid: uuid.UUID, body: AssignIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Copy the key into the project's encrypted environment so the project's code can read it."""
    c = _own(db, user, cid)
    project = get_project(db, user, body.project_id, need="editor")
    name = (body.env_var or c.env_var).strip()
    if not service.ENV_RE.match(name):
        raise HTTPException(400, "Variable names use UPPER_CASE letters, numbers and _.")
    try:
        key = decrypt_secret(c.secret_enc, associated_data=_ad(user.id, c.id))
    except Exception:
        raise HTTPException(409, "This key can't be read any more. Remove it and add it again.")
    project_secrets.set_secret(db, project, name, key)
    a = next((a for a in c.assignments if a.project_id == project.id), None)
    if a:
        a.env_var = name
    else:
        db.add(ApiAssignment(connection_id=c.id, project_id=project.id, env_var=name))
    db.commit()
    audit(db, "security", "api_key_assigned", actor_id=user.id, target=f"{c.api_id}->{project.id}")
    db.refresh(c)
    return _conn_out(c)


def _unassign(db: Session, user: User, c: ApiConnection, a: ApiAssignment) -> None:
    from app.models import Project

    project = db.get(Project, a.project_id)
    if project:
        try:
            project_secrets.delete_secret(db, project, a.env_var)
        except HTTPException:
            pass  # already removed from the project's Environment panel
    db.delete(a)


@router.delete("/hub/connections/{cid}/assign/{project_id}")
def unassign(cid: uuid.UUID, project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = _own(db, user, cid)
    get_project(db, user, project_id, need="editor")
    a = next((a for a in c.assignments if a.project_id == project_id), None)
    if not a:
        raise HTTPException(404, "That key isn't assigned to this project.")
    _unassign(db, user, c, a)
    db.commit()
    db.refresh(c)
    return _conn_out(c)


# ------------------------------------------------------------------ admin: edit the catalog without a rebuild

@router.get("/admin/hub/apis")
def admin_list(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    over = service.overrides(db)
    return [{**e.model_dump(), "overridden": e.id in over} for e in service.catalog(db, include_hidden=True)]


@router.put("/admin/hub/apis/{api_id}")
def admin_put(api_id: str, body: service.Entry, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    if body.id != api_id:
        raise HTTPException(400, "The id in the URL and the body must match.")
    service.save_override(db, body)
    audit(db, "admin", "api_hub_entry_saved", actor_id=admin.id, target=api_id)
    return body.model_dump()


@router.delete("/admin/hub/apis/{api_id}/override")
def admin_reset(api_id: str, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    service.reset_override(db, api_id)
    audit(db, "admin", "api_hub_entry_reset", actor_id=admin.id, target=api_id)
    return {"ok": True}
