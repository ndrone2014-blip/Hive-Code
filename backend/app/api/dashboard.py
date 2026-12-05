"""Dashboard, activity feed, usage and announcements (all from real data)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user
from app.database.session import get_db
from app.models import Announcement, Conversation, Notification, Project, User
from app.projects.templates import list_templates
from app.services import usage

router = APIRouter(prefix="/api", tags=["dashboard"])


def _streak(db: Session, user: User) -> int:
    """Consecutive days (ending today or yesterday) with any activity."""
    since = datetime.now(timezone.utc) - timedelta(days=60)
    days = {
        (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).date()
        for (d,) in db.execute(select(Notification.created_at).where(Notification.user_id == user.id, Notification.created_at >= since))
    }
    today = datetime.now(timezone.utc).date()
    cur = today if today in days else today - timedelta(days=1)
    n = 0
    while cur in days:
        n += 1
        cur -= timedelta(days=1)
    return n


@router.get("/dashboard")
def dashboard(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    projects = db.execute(
        select(Project).where(Project.owner_id == user.id, Project.archived.is_(False)).order_by(Project.updated_at.desc()).limit(6)
    ).scalars().all()
    total = db.execute(select(func.count()).select_from(Project).where(Project.owner_id == user.id)).scalar_one()
    convs = db.execute(
        select(Conversation).where(Conversation.user_id == user.id).order_by(Conversation.updated_at.desc()).limit(5)
    ).scalars().all()
    acts = db.execute(
        select(Notification).where(Notification.user_id == user.id).order_by(Notification.created_at.desc()).limit(12)
    ).scalars().all()
    anns = db.execute(select(Announcement).where(Announcement.active.is_(True)).order_by(Announcement.created_at.desc()).limit(3)).scalars().all()
    u = usage.summary(db, user.id)
    return {
        "user": {"name": user.name, "skill_level": user.skill_level},
        "total_projects": total,
        "recent_projects": [
            {"id": str(p.id), "name": p.name, "language": p.language, "description": p.description, "updated_at": p.updated_at, "size_bytes": p.size_bytes}
            for p in projects
        ],
        "recent_conversations": [{"id": str(c.id), "title": c.title, "updated_at": c.updated_at} for c in convs],
        "activity": [{"id": str(a.id), "kind": a.kind, "message": a.message, "created_at": a.created_at, "project_id": str(a.project_id) if a.project_id else None} for a in acts],
        "usage": {k: u[k] for k in ("limits", "today", "month", "storage_bytes")},
        "announcements": [{"id": str(a.id), "title": a.title, "body": a.body, "created_at": a.created_at} for a in anns],
        "streak_days": _streak(db, user),
        "templates": list_templates(),
    }


@router.get("/usage")
def usage_summary(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return usage.summary(db, user.id)


@router.get("/notifications/preferences")
def get_notification_prefs(user: User = Depends(get_current_user)):
    from app.services.events import ALWAYS_ON, NOTIFICATION_GROUPS, notification_prefs

    prefs = notification_prefs(user.preferences)
    return {"groups": [{"id": g, "label": d["label"], "enabled": prefs[g]} for g, d in NOTIFICATION_GROUPS.items()],
            "always_on": "Account and security notices are always on."}


@router.put("/notifications/preferences")
def put_notification_prefs(body: dict[str, bool], user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.services.events import NOTIFICATION_GROUPS

    clean = {k: bool(v) for k, v in body.items() if k in NOTIFICATION_GROUPS}
    user.preferences = {**(user.preferences or {}), "notifications": {**((user.preferences or {}).get("notifications") or {}), **clean}}
    db.commit()
    return get_notification_prefs(user)


@router.get("/notifications")
def notifications(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.execute(
        select(Notification).where(Notification.user_id == user.id).order_by(Notification.created_at.desc()).limit(50)
    ).scalars()
    return [{"id": str(n.id), "kind": n.kind, "message": n.message, "read": n.read, "created_at": n.created_at,
             "project_id": str(n.project_id) if n.project_id else None} for n in rows]


@router.post("/notifications/read")
def mark_read(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.execute(update(Notification).where(Notification.user_id == user.id).values(read=True))
    db.commit()
    return {"ok": True}
