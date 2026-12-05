"""Two-factor sign-in (authenticator app codes + one-time recovery codes) and usernames."""

from __future__ import annotations

import re
import uuid
import time

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth import totp
from app.auth.deps import create_session, get_current_user
from app.core.config import get_settings
from app.database.session import get_db
from app.models import User
from app.security.crypto import decrypt_secret, encrypt_secret, hash_token, new_token, verify_password
from app.security.ratelimit import client_ip, limiter
from app.services.events import activity, audit

router = APIRouter(prefix="/api/auth", tags=["auth"])
PENDING_COOKIE = "hive_2fa"
PENDING_SECONDS = 300
# Sign-ins waiting for their second step: hashed token -> (user id, expiry). Kept in memory on
# purpose: if the server restarts the person simply signs in again.
_pending: dict[str, tuple[str, float]] = {}


def _ad(user: User) -> str:
    return f"totp:{user.id}"


def start_pending(user: User, response: Response) -> dict:
    now = time.time()
    for k, (_, exp) in list(_pending.items()):
        if exp < now:
            _pending.pop(k, None)
    raw = new_token(32)
    _pending[hash_token(raw)] = (str(user.id), now + PENDING_SECONDS)
    s = get_settings()
    response.set_cookie(PENDING_COOKIE, raw, max_age=PENDING_SECONDS, httponly=True, secure=s.cookie_secure, samesite="lax", path="/api/auth")
    return {"totp_required": True}


def _check(db: Session, user: User, code: str, allow_recovery: bool = True) -> bool:
    secret = decrypt_secret(user.totp_secret_enc, associated_data=_ad(user)) if user.totp_secret_enc else None
    if not secret:
        return False
    last = (user.preferences or {}).get("totp_last_step")
    step = totp.verify(secret, code, last_step=last)
    if step is not None:
        user.preferences = {**(user.preferences or {}), "totp_last_step": step}
        return True
    if allow_recovery and user.recovery_codes:
        h = totp.hash_code(code)
        if h in user.recovery_codes:
            user.recovery_codes = [c for c in user.recovery_codes if c != h]  # each works once
            activity(db, user.id, "security", "A recovery code was used to sign in.", commit=False)
            return True
    return False


class CodeIn(BaseModel):
    code: str = Field(min_length=6, max_length=20)


@router.post("/2fa/verify")
def verify_pending(body: CodeIn, request: Request, response: Response, db: Session = Depends(get_db)):
    raw = request.cookies.get(PENDING_COOKIE) or ""
    entry = _pending.get(hash_token(raw)) if raw else None
    if not entry or entry[1] < time.time():
        raise HTTPException(401, "That sign-in expired. Please sign in again.")
    if not limiter.hit(f"2fa:{entry[0]}", 6, 300):
        _pending.pop(hash_token(raw), None)
        raise HTTPException(429, "Too many wrong codes. Sign in again in a few minutes.")
    user = db.get(User, uuid.UUID(entry[0]))
    if not user or user.suspended or not _check(db, user, body.code):
        audit(db, "security", "2fa_failed", target=entry[0], ip=client_ip(request))
        raise HTTPException(401, "That code didn't work. Codes change every 30 seconds.")
    _pending.pop(hash_token(raw), None)
    db.commit()
    response.delete_cookie(PENDING_COOKIE, path="/api/auth")
    create_session(db, user, request, response)
    audit(db, "auth", "login_2fa", actor_id=user.id, ip=client_ip(request))
    from app.auth.routes import user_out

    return {"user": user_out(db, user)}


class SetupIn(BaseModel):
    password: str | None = Field(default=None, max_length=200)


def _reauth(user: User, password: str | None) -> None:
    if user.password_hash and not verify_password(user.password_hash, password or ""):
        raise HTTPException(403, "Enter your current password to change two-factor sign-in.")


@router.post("/2fa/setup")
def setup(body: SetupIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    _reauth(user, body.password)
    if user.totp_enabled:
        raise HTTPException(400, "Two-factor sign-in is already on. Turn it off first to set up a new app.")
    secret = totp.new_secret()
    user.totp_secret_enc = encrypt_secret(secret, associated_data=_ad(user))
    db.commit()
    # The secret is shown once, so it can be typed into an authenticator app; it's never shown again.
    return {"secret": secret, "otpauth_uri": totp.otpauth_uri(secret, user.email)}


@router.post("/2fa/enable")
def enable(body: CodeIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.totp_enabled or not user.totp_secret_enc:
        raise HTTPException(400, "Start the setup first.")
    if not _check(db, user, body.code, allow_recovery=False):
        raise HTTPException(400, "That code didn't match. Check the time on your phone is correct and try the newest code.")
    codes = totp.recovery_codes()
    user.recovery_codes = [totp.hash_code(c) for c in codes]
    user.totp_enabled = True
    db.commit()
    audit(db, "security", "2fa_enabled", actor_id=user.id)
    activity(db, user.id, "security", "Two-factor sign-in was turned on.")
    return {"enabled": True, "recovery_codes": codes}


class DisableIn(BaseModel):
    code: str = Field(min_length=6, max_length=20)
    password: str | None = Field(default=None, max_length=200)


@router.post("/2fa/disable")
def disable(body: DisableIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    _reauth(user, body.password)
    if not user.totp_enabled:
        raise HTTPException(400, "Two-factor sign-in is already off.")
    if not _check(db, user, body.code):
        raise HTTPException(400, "That code didn't work.")
    user.totp_enabled, user.totp_secret_enc, user.recovery_codes = False, None, None
    db.commit()
    audit(db, "security", "2fa_disabled", actor_id=user.id)
    activity(db, user.id, "security", "Two-factor sign-in was turned off.")
    return {"enabled": False}


@router.post("/2fa/recovery-codes")
def new_recovery_codes(body: CodeIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not user.totp_enabled or not _check(db, user, body.code, allow_recovery=False):
        raise HTTPException(400, "Enter a current code from your authenticator app.")
    codes = totp.recovery_codes()
    user.recovery_codes = [totp.hash_code(c) for c in codes]
    db.commit()
    audit(db, "security", "2fa_recovery_regenerated", actor_id=user.id)
    return {"recovery_codes": codes}


# ------------------------------------------------------------------ usernames

USERNAME_RE = re.compile(r"^[a-z0-9](?:[a-z0-9_-]{1,28}[a-z0-9])$")
RESERVED = {"admin", "administrator", "root", "support", "help", "hive", "hivecode", "drone", "dronehive", "api", "www",
            "settings", "login", "logout", "signup", "system", "staff", "moderator", "security", "official", "null", "undefined"}


def _username_problem(db: Session, user: User, name: str) -> str | None:
    if not USERNAME_RE.match(name):
        return "3 to 30 characters: lowercase letters, numbers, - and _, starting and ending with a letter or number."
    if name in RESERVED or name.startswith(("hive-", "admin")):
        return "That username is reserved."
    taken = db.execute(select(User.id).where(func.lower(User.username) == name, User.id != user.id)).first()
    return "That username is taken." if taken else None


@router.get("/username-available")
def username_available(u: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    name = u.strip().lower()
    problem = _username_problem(db, user, name)
    return {"available": problem is None, "message": problem or "Available"}


class UsernameIn(BaseModel):
    username: str = Field(max_length=40)


@router.put("/username")
def set_username(body: UsernameIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    name = body.username.strip().lower()
    problem = _username_problem(db, user, name)
    if problem:
        raise HTTPException(400, problem)
    user.username = name
    db.commit()
    from app.auth.routes import user_out

    return {"user": user_out(db, user)}
