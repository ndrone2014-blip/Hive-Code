"""Administration. Every route requires role=admin (from the database) and every
mutating action is written to the audit log."""

from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from app.auth.deps import require_admin
from app.database.session import get_db
from app.models import (
    AgentRun,
    Announcement,
    AuditLog,
    Conversation,
    Project,
    ProviderConfig,
    UsageRecord,
    User,
    UserSession,
)
from app.providers import registry
from app.providers.base import PROVIDER_NAMES
from app.security.ratelimit import client_ip
from app.services import usage
from app.services.events import audit

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.get("/stats")
def stats(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    day = datetime.now(timezone.utc) - timedelta(days=1)
    month = datetime.now(timezone.utc) - timedelta(days=30)
    count = lambda model, *w: db.execute(select(func.count()).select_from(model).where(*w)).scalar_one()  # noqa: E731
    by_provider = db.execute(
        select(UsageRecord.provider, func.count(), func.coalesce(func.sum(UsageRecord.tokens_in + UsageRecord.tokens_out), 0))
        .where(UsageRecord.created_at >= month, UsageRecord.provider.is_not(None))
        .group_by(UsageRecord.provider)
    ).all()
    return {
        "users": count(User),
        "new_users_24h": count(User, User.created_at >= day),
        "suspended": count(User, User.suspended.is_(True)),
        "projects": count(Project),
        "conversations": count(Conversation),
        "agent_runs_30d": count(AgentRun, AgentRun.created_at >= month),
        "ai_requests_24h": count(UsageRecord, UsageRecord.kind == "ai_request", UsageRecord.created_at >= day),
        "storage_bytes": int(db.execute(select(func.coalesce(func.sum(Project.size_bytes), 0))).scalar_one()),
        "by_provider": [{"provider": p, "requests": n, "tokens": int(t)} for p, n, t in by_provider],
    }


@router.get("/users")
def users(q: str = "", page: int = 1, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    stmt = select(User)
    if q:
        like = f"%{q[:80]}%"
        stmt = stmt.where(or_(User.email.ilike(like), User.name.ilike(like)))
    rows = db.execute(stmt.order_by(User.created_at.desc()).offset((max(page, 1) - 1) * 50).limit(50)).scalars()
    return [
        {"id": str(u.id), "email": u.email, "name": u.name, "role": u.role, "suspended": u.suspended,
         "email_verified": u.email_verified, "skill_level": u.skill_level, "created_at": u.created_at, "last_login_at": u.last_login_at}
        for u in rows
    ]


class SuspendIn(BaseModel):
    reason: str = Field(default="", max_length=300)


def _target(db: Session, admin: User, user_id: uuid.UUID) -> User:
    u = db.get(User, user_id)
    if not u:
        raise HTTPException(404, "User not found.")
    if u.id == admin.id:
        raise HTTPException(400, "You can't change your own account here.")
    return u


@router.post("/users/{user_id}/suspend")
def suspend(user_id: uuid.UUID, body: SuspendIn, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    u = _target(db, admin, user_id)
    u.suspended = True
    db.execute(update(UserSession).where(UserSession.user_id == u.id).values(revoked=True))
    db.commit()
    audit(db, "admin", "user_suspended", actor_id=admin.id, target=u.email, detail={"reason": body.reason}, ip=client_ip(request))
    return {"ok": True}


@router.post("/users/{user_id}/restore")
def restore(user_id: uuid.UUID, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    u = _target(db, admin, user_id)
    u.suspended = False
    db.commit()
    audit(db, "admin", "user_restored", actor_id=admin.id, target=u.email, ip=client_ip(request))
    return {"ok": True}


class RoleIn(BaseModel):
    role: str = Field(pattern="^(user|admin)$")


@router.post("/users/{user_id}/role")
def set_role(user_id: uuid.UUID, body: RoleIn, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    u = _target(db, admin, user_id)
    u.role = body.role
    db.commit()
    audit(db, "admin", "role_changed", actor_id=admin.id, target=u.email, detail={"role": body.role}, ip=client_ip(request))
    return {"ok": True}


@router.get("/providers")
async def providers(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    configs = {c.provider: c for c in db.execute(select(ProviderConfig)).scalars()}
    platform = {p.name: p for p in registry.available_providers(db, None)}
    names = list(PROVIDER_NAMES)
    healths = await asyncio.gather(*[platform[n].health() if n in platform else _none() for n in names])
    out = []
    for n, h in zip(names, healths):
        c = configs.get(n)
        p = platform.get(n)
        out.append({
            "name": n, "enabled": c.enabled if c else True, "configured": p is not None,
            "default_model": (c.default_model if c else None) or (p.model if p else registry._defaults(n).model),
            "fast_model": (c.fast_model if c else None) or (p.fast_model if p else registry._defaults(n).fast_model),
            "health": h,
        })
    return out


async def _none():
    return {"ok": False, "message": "No platform key configured."}


class ProviderPatch(BaseModel):
    enabled: bool | None = None
    default_model: str | None = Field(default=None, max_length=120)
    fast_model: str | None = Field(default=None, max_length=120)


@router.patch("/providers/{name}")
def patch_provider(name: str, body: ProviderPatch, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    if name not in PROVIDER_NAMES:
        raise HTTPException(404, "Unknown provider.")
    c = db.execute(select(ProviderConfig).where(ProviderConfig.provider == name)).scalar_one_or_none()
    if not c:
        c = ProviderConfig(provider=name)
        db.add(c)
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(c, k, v.strip() if isinstance(v, str) else v)
    db.commit()
    audit(db, "admin", "provider_updated", actor_id=admin.id, target=name, detail=body.model_dump(exclude_none=True), ip=client_ip(request))
    return {"ok": True}


@router.get("/limits")
def get_limits(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    return {"limits": usage.get_limits(db), "defaults": usage.DEFAULT_LIMITS}


@router.put("/limits")
def put_limits(body: dict, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    limits = usage.set_limits(db, body)
    audit(db, "admin", "limits_updated", actor_id=admin.id, detail=body, ip=client_ip(request))
    return {"limits": limits}


@router.get("/audit")
def audit_log(category: str | None = None, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    stmt = select(AuditLog)
    if category:
        stmt = stmt.where(AuditLog.category == category)
    rows = db.execute(stmt.order_by(AuditLog.created_at.desc()).limit(200)).scalars()
    return [{"id": str(a.id), "category": a.category, "action": a.action, "actor_id": str(a.actor_id) if a.actor_id else None,
             "target": a.target, "detail": a.detail, "ip": a.ip, "created_at": a.created_at} for a in rows]


class AnnouncementIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    body: str = Field(default="", max_length=4000)
    active: bool = True


@router.get("/announcements")
def list_announcements(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    rows = db.execute(select(Announcement).order_by(Announcement.created_at.desc())).scalars()
    return [{"id": str(a.id), "title": a.title, "body": a.body, "active": a.active, "created_at": a.created_at} for a in rows]


@router.post("/announcements", status_code=201)
def create_announcement(body: AnnouncementIn, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    a = Announcement(title=body.title, body=body.body, active=body.active, created_by=admin.id)
    db.add(a)
    db.commit()
    audit(db, "admin", "announcement_created", actor_id=admin.id, target=body.title, ip=client_ip(request))
    return {"id": str(a.id)}


@router.patch("/announcements/{aid}")
def update_announcement(aid: uuid.UUID, body: AnnouncementIn, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    a = db.get(Announcement, aid)
    if not a:
        raise HTTPException(404, "Not found.")
    a.title, a.body, a.active = body.title, body.body, body.active
    db.commit()
    audit(db, "admin", "announcement_updated", actor_id=admin.id, target=body.title, ip=client_ip(request))
    return {"ok": True}


@router.delete("/announcements/{aid}")
def delete_announcement(aid: uuid.UUID, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    a = db.get(Announcement, aid)
    if a:
        db.delete(a)
        db.commit()
        audit(db, "admin", "announcement_deleted", actor_id=admin.id, target=a.title, ip=client_ip(request))
    return {"ok": True}
