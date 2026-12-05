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
    db.add(Notification(user_id=user_id, kind=kind, message=message[:500], project_id=project_id))
    if commit:
        db.commit()
