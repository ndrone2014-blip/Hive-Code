"""Audit logging and the user-facing activity feed."""

from __future__ import annotations

import logging
import uuid

from sqlalchemy.orm import Session

from app.models import AuditLog, Notification

log = logging.getLogger("hive.audit")


def audit(
    db: Session,
    category: str,
    action: str,
    actor_id: uuid.UUID | None = None,
    target: str | None = None,
    detail: dict | None = None,
    ip: str | None = None,
    commit: bool = True,
) -> None:
    # Never put secrets in `detail`; callers pass ids and short descriptions only.
    db.add(AuditLog(category=category, action=action, actor_id=actor_id, target=target, detail=detail or {}, ip=ip))
    log.info("audit %s.%s actor=%s target=%s", category, action, actor_id, target)
    if commit:
        db.commit()


def activity(
    db: Session,
    user_id: uuid.UUID,
    kind: str,
    message: str,
    project_id: uuid.UUID | None = None,
    commit: bool = True,
) -> None:
    if not notification_wanted(db, user_id, kind):
        return
    db.add(Notification(user_id=user_id, kind=kind, message=message[:500], project_id=project_id))
    if commit:
        db.commit()


# Notification preferences: users can mute whole groups. Account and security notices can't be muted.
NOTIFICATION_GROUPS: dict[str, dict] = {
    "agent": {"label": "AI agent runs", "kinds": ("agent_started", "agent_completed", "agent_failed", "agent_waiting", "files_modified")},
    "tests": {"label": "Tests and code runs", "kinds": ("tests_passed", "tests_failed", "run")},
    "bots": {"label": "Discord bots", "kinds": ("bot",)},
    "deploy": {"label": "Deployments", "kinds": ("deploy",)},
    "git": {"label": "Git and GitHub", "kinds": ("git", "github")},
    "projects": {"label": "Projects, snapshots and backups", "kinds": ("project_created", "project_updated", "project_deleted", "snapshot", "drive", "drive_backup")},
    "team": {"label": "Teams and sharing", "kinds": ("team", "share")},
}
ALWAYS_ON = {"account", "security", "onboarding"}


def notification_prefs(prefs: dict | None) -> dict[str, bool]:
    saved = ((prefs or {}).get("notifications") or {})
    return {g: saved.get(g, True) is not False for g in NOTIFICATION_GROUPS}


def notification_wanted(db: Session, user_id: uuid.UUID, kind: str) -> bool:
    if kind in ALWAYS_ON:
        return True
    group = next((g for g, d in NOTIFICATION_GROUPS.items() if kind in d["kinds"]), None)
    if group is None:
        return True
    from app.models import User

    user = db.get(User, user_id)
    return user is None or notification_prefs(user.preferences)[group]
