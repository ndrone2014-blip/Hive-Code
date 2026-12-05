"""Teams, invitations and project sharing.

* A team has an owner, admins and members. Owners/admins invite by email; an invite can be
  accepted only by a signed-in user whose verified email matches it.
* A project owner shares a project with a user (by email) or a team, as viewer or editor.
  Access is enforced on the server in app.projects.access for every request.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user, require_verified
from app.core.config import get_settings
from app.database.session import get_db
from app.models import Project, ProjectShare, Team, TeamInvite, TeamMember, User, utcnow
from app.projects.access import get_project
from app.security.crypto import hash_token, new_token
from app.services.email import send_email
from app.services.events import activity, audit

router = APIRouter(prefix="/api", tags=["teams"])
MAX_TEAMS = 20
MAX_MEMBERS = 50
TEAM_RANK = {"member": 1, "admin": 2, "owner": 3}


def _member(db: Session, team_id, user_id) -> TeamMember | None:
    return db.execute(select(TeamMember).where(TeamMember.team_id == team_id, TeamMember.user_id == user_id)).scalar_one_or_none()


def _team(db: Session, user: User, team_id: uuid.UUID, need: str = "member") -> tuple[Team, TeamMember]:
    t = db.get(Team, team_id)
    m = _member(db, team_id, user.id) if t else None
    if not t or not m:
        raise HTTPException(404, "Team not found.")
    if TEAM_RANK.get(m.role, 0) < TEAM_RANK[need]:
        raise HTTPException(403, "Only team owners and admins can do that.")
    return t, m


def _team_out(db: Session, t: Team, me: TeamMember) -> dict:
    members = db.execute(
        select(TeamMember, User).join(User, User.id == TeamMember.user_id).where(TeamMember.team_id == t.id).order_by(TeamMember.created_at)
    ).all()
    invites = db.execute(
        select(TeamInvite).where(TeamInvite.team_id == t.id, TeamInvite.accepted_at.is_(None)).order_by(TeamInvite.created_at.desc())
    ).scalars()
    now = datetime.now(timezone.utc)
    return {
        "id": str(t.id), "name": t.name, "my_role": me.role, "created_at": t.created_at,
        "members": [{"user_id": str(u.id), "name": u.name, "email": u.email, "role": m.role, "avatar_url": u.avatar_url} for m, u in members],
        "invites": [{"id": str(i.id), "email": i.email, "role": i.role, "expires_at": i.expires_at,
                     "expired": i.expires_at.replace(tzinfo=i.expires_at.tzinfo or timezone.utc) < now}
                    for i in invites] if TEAM_RANK.get(me.role, 0) >= 2 else [],
    }


@router.get("/teams")
def my_teams(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.execute(select(Team, TeamMember).join(TeamMember, TeamMember.team_id == Team.id).where(TeamMember.user_id == user.id)).all()
    pending = db.execute(
        select(TeamInvite, Team).join(Team, Team.id == TeamInvite.team_id)
        .where(TeamInvite.email == user.email.lower(), TeamInvite.accepted_at.is_(None), TeamInvite.expires_at > utcnow())
    ).all()
    return {
        "teams": [_team_out(db, t, m) for t, m in rows],
        "pending_invites": [{"id": str(i.id), "team": t.name, "role": i.role} for i, t in pending],
    }


class TeamIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)


@router.post("/teams", status_code=201)
def create_team(body: TeamIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    owned = db.execute(select(Team).where(Team.owner_id == user.id)).scalars().all()
    if len(owned) >= MAX_TEAMS:
        raise HTTPException(403, f"You can own at most {MAX_TEAMS} teams.")
    t = Team(name=body.name.strip(), owner_id=user.id)
    db.add(t)
    db.flush()
    m = TeamMember(team_id=t.id, user_id=user.id, role="owner")
    db.add(m)
    db.commit()
    activity(db, user.id, "team", f"Created team “{t.name}”")
    return _team_out(db, t, m)


@router.patch("/teams/{team_id}")
def rename_team(team_id: uuid.UUID, body: TeamIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    t, m = _team(db, user, team_id, "admin")
    t.name = body.name.strip()
    db.commit()
    return _team_out(db, t, m)


@router.delete("/teams/{team_id}")
def delete_team(team_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    t, _ = _team(db, user, team_id, "owner")
    db.delete(t)
    db.commit()
    audit(db, "team", "deleted", actor_id=user.id, target=str(team_id))
    return {"ok": True}


class InviteIn(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    role: str = Field(default="member", pattern="^(member|admin)$")


@router.post("/teams/{team_id}/invites", status_code=201)
def invite(team_id: uuid.UUID, body: InviteIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    t, _ = _team(db, user, team_id, "admin")
    email = body.email.strip().lower()
    if "@" not in email:
        raise HTTPException(400, "Enter a valid email address.")
    count = len(db.execute(select(TeamMember).where(TeamMember.team_id == t.id)).scalars().all())
    if count >= MAX_MEMBERS:
        raise HTTPException(403, f"Teams can have at most {MAX_MEMBERS} members.")
    existing_user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if existing_user and _member(db, t.id, existing_user.id):
        raise HTTPException(409, "That person is already in the team.")
    raw = new_token(24)
    inv = TeamInvite(team_id=t.id, email=email, role=body.role, token_hash=hash_token(raw), invited_by=user.id,
                     expires_at=utcnow() + timedelta(days=7))
    db.add(inv)
    db.commit()
    link = f"{get_settings().frontend_url}/teams?invite={raw}"
    emailed = send_email(email, f"{user.name} invited you to {t.name} on Hive Code",
                         f"{user.name} invited you to join the team “{t.name}” on Hive Code.\n\nAccept: {link}\n\nThis link expires in 7 days.")
    if existing_user:
        activity(db, existing_user.id, "team", f"{user.name} invited you to team “{t.name}”. Open Teams to accept.")
    audit(db, "team", "invited", actor_id=user.id, target=str(t.id), detail={"email": email, "role": body.role})
    # The link is shown to the inviter so invites work even without email configured.
    return {"id": str(inv.id), "email": email, "emailed": emailed, "link": link}


@router.delete("/teams/{team_id}/invites/{invite_id}")
def revoke_invite(team_id: uuid.UUID, invite_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    t, _ = _team(db, user, team_id, "admin")
    inv = db.get(TeamInvite, invite_id)
    if not inv or inv.team_id != t.id:
        raise HTTPException(404, "Invite not found.")
    db.delete(inv)
    db.commit()
    return {"ok": True}


class AcceptIn(BaseModel):
    token: str | None = Field(default=None, max_length=200)
    invite_id: uuid.UUID | None = None


@router.post("/teams/invites/accept")
def accept_invite(body: AcceptIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    if body.token:
        inv = db.execute(select(TeamInvite).where(TeamInvite.token_hash == hash_token(body.token))).scalar_one_or_none()
    elif body.invite_id:
        inv = db.get(TeamInvite, body.invite_id)
    else:
        inv = None
    if not inv or inv.accepted_at is not None:
        raise HTTPException(404, "This invite is not valid any more.")
    exp = inv.expires_at if inv.expires_at.tzinfo else inv.expires_at.replace(tzinfo=timezone.utc)
    if exp < datetime.now(timezone.utc):
        raise HTTPException(410, "This invite has expired. Ask for a new one.")
    if inv.email != user.email.lower():
        raise HTTPException(403, "This invite was sent to a different email address.")
    if not _member(db, inv.team_id, user.id):
        db.add(TeamMember(team_id=inv.team_id, user_id=user.id, role=inv.role))
    inv.accepted_at = utcnow()
    db.commit()
    t = db.get(Team, inv.team_id)
    activity(db, user.id, "team", f"Joined team “{t.name}”")
    return _team_out(db, t, _member(db, t.id, user.id))


class RoleIn(BaseModel):
    role: str = Field(pattern="^(member|admin)$")


@router.patch("/teams/{team_id}/members/{user_id}")
def set_member_role(team_id: uuid.UUID, user_id: uuid.UUID, body: RoleIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    t, me = _team(db, user, team_id, "owner")
    m = _member(db, t.id, user_id)
    if not m or m.role == "owner":
        raise HTTPException(404, "Member not found.")
    m.role = body.role
    db.commit()
    return _team_out(db, t, me)


@router.delete("/teams/{team_id}/members/{user_id}")
def remove_member(team_id: uuid.UUID, user_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    leaving = user_id == user.id
    t, me = _team(db, user, team_id, "member" if leaving else "admin")
    m = _member(db, t.id, user_id)
    if not m:
        raise HTTPException(404, "Member not found.")
    if m.role == "owner":
        raise HTTPException(409, "The team owner can't be removed. Delete the team instead.")
    if not leaving and m.role == "admin" and me.role != "owner":
        raise HTTPException(403, "Only the owner can remove an admin.")
    db.delete(m)
    db.commit()
    audit(db, "team", "member_removed", actor_id=user.id, target=str(t.id), detail={"user": str(user_id)})
    return {"ok": True}


# ------------------------------------------------------------------- project sharing
@router.get("/projects/{project_id}/shares")
def list_shares(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    rows = db.execute(select(ProjectShare).where(ProjectShare.project_id == p.id).order_by(ProjectShare.created_at)).scalars()
    out = []
    for s in rows:
        if s.user_id:
            u = db.get(User, s.user_id)
            out.append({"id": str(s.id), "type": "user", "name": u.name if u else "?", "email": u.email if u else "", "role": s.role})
        else:
            t = db.get(Team, s.team_id)
            out.append({"id": str(s.id), "type": "team", "name": t.name if t else "?", "team_id": str(s.team_id), "role": s.role})
    owner = db.get(User, p.owner_id)
    return {"owner": {"name": owner.name, "email": owner.email}, "shares": out, "can_manage": p.owner_id == user.id}


class ShareIn(BaseModel):
    email: str | None = Field(default=None, max_length=320)
    team_id: uuid.UUID | None = None
    role: str = Field(default="viewer", pattern="^(viewer|editor)$")


@router.post("/projects/{project_id}/shares", status_code=201)
def add_share(project_id: uuid.UUID, body: ShareIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="owner")
    if bool(body.email) == bool(body.team_id):
        raise HTTPException(400, "Share with either one person (email) or one team.")
    if body.email:
        target = db.execute(select(User).where(User.email == body.email.strip().lower())).scalar_one_or_none()
        if not target:
            raise HTTPException(404, "No Hive Code account uses that email. Ask them to sign up first.")
        if target.id == user.id:
            raise HTTPException(400, "You already own this project.")
        share = db.execute(select(ProjectShare).where(ProjectShare.project_id == p.id, ProjectShare.user_id == target.id)).scalar_one_or_none()
        if not share:
            share = ProjectShare(project_id=p.id, user_id=target.id, created_by=user.id)
            db.add(share)
        share.role = body.role
        db.commit()
        activity(db, target.id, "share", f"{user.name} shared “{p.name}” with you ({body.role})", project_id=p.id)
    else:
        _team(db, user, body.team_id, "member")
        share = db.execute(select(ProjectShare).where(ProjectShare.project_id == p.id, ProjectShare.team_id == body.team_id)).scalar_one_or_none()
        if not share:
            share = ProjectShare(project_id=p.id, team_id=body.team_id, created_by=user.id)
            db.add(share)
        share.role = body.role
        db.commit()
    audit(db, "share", "granted", actor_id=user.id, target=str(p.id), detail={"role": body.role, "team": str(body.team_id) if body.team_id else None})
    return list_shares(project_id, user, db)


@router.delete("/projects/{project_id}/shares/{share_id}")
def remove_share(project_id: uuid.UUID, share_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = db.get(Project, project_id)
    share = db.get(ProjectShare, share_id)
    if not p or not share or share.project_id != p.id:
        raise HTTPException(404, "Share not found.")
    # The owner can remove any share; a person can remove their own access ("leave").
    if p.owner_id != user.id and share.user_id != user.id:
        get_project(db, user, project_id, need="owner")
    db.delete(share)
    db.commit()
    audit(db, "share", "revoked", actor_id=user.id, target=str(p.id))
    return {"ok": True}
