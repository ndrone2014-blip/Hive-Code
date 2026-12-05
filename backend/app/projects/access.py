"""Project authorization: owner, explicit user shares and team shares.

Every project route resolves access here, on the server. Anyone without access
gets 404 so project ids are never confirmed to exist.

Roles, lowest to highest: viewer (read files, history, chat) < editor (change
files, run code) < owner (settings, sharing, git push, deploy, secrets, delete).
"""

from __future__ import annotations

import uuid

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.models import Project, ProjectShare, TeamMember, User

RANK = {"viewer": 1, "editor": 2, "owner": 3}


def role_for(db: Session, user: User, project: Project) -> str | None:
    if project.owner_id == user.id:
        return "owner"
    team_ids = select(TeamMember.team_id).where(TeamMember.user_id == user.id)
    shares = db.execute(
        select(ProjectShare.role).where(
            ProjectShare.project_id == project.id,
            or_(ProjectShare.user_id == user.id, ProjectShare.team_id.in_(team_ids)),
        )
    ).scalars().all()
    if not shares:
        return None
    return max(shares, key=lambda r: RANK.get(r, 0))


def get_project(db: Session, user: User, project_id: uuid.UUID | str, need: str = "viewer") -> Project:
    try:
        pid = uuid.UUID(str(project_id))
    except ValueError:
        raise HTTPException(404, "Project not found.")
    project = db.get(Project, pid)
    if not project:
        raise HTTPException(404, "Project not found.")
    role = role_for(db, user, project)
    if role is None:
        raise HTTPException(404, "Project not found.")
    if RANK[role] < RANK[need]:
        raise HTTPException(403, f"You have {role} access to this project; this needs {need} access.")
    return project


def accessible_project_ids(db: Session, user: User) -> list[uuid.UUID]:
    """Every project the user may read: owned, shared directly or through a team."""
    team_ids = select(TeamMember.team_id).where(TeamMember.user_id == user.id)
    owned = select(Project.id).where(Project.owner_id == user.id)
    shared = select(ProjectShare.project_id).where(
        or_(ProjectShare.user_id == user.id, ProjectShare.team_id.in_(team_ids))
    )
    return list(set(db.execute(owned).scalars()) | set(db.execute(shared).scalars()))
