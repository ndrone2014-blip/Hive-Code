"""Authentication dependencies: server-side sessions, CSRF and role checks."""

from __future__ import annotations

import hmac
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.database.session import get_db
from app.models import User, UserSession
from app.security.crypto import hash_token, new_token
from app.security.ratelimit import client_ip

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def create_session(db: Session, user: User, request: Request, response: Response) -> UserSession:
    s = get_settings()
    raw = new_token(32)
    csrf = new_token(24)
    sess = UserSession(
        user_id=user.id,
        token_hash=hash_token(raw),
        csrf_token=csrf,
        user_agent=(request.headers.get("user-agent") or "")[:300],
        ip=client_ip(request),
        expires_at=datetime.now(timezone.utc) + timedelta(days=s.session_days),
    )
    db.add(sess)
    user.last_login_at = datetime.now(timezone.utc)
    db.commit()
    set_session_cookies(response, raw, csrf)
    return sess


def set_session_cookies(response: Response, raw: str, csrf: str) -> None:
    s = get_settings()
    max_age = s.session_days * 86400
    response.set_cookie(
        s.session_cookie_name, raw, max_age=max_age, httponly=True, secure=s.cookie_secure, samesite="lax", path="/"
    )
    # Readable by JS so the frontend can echo it in the X-CSRF-Token header (double submit).
    response.set_cookie(
        s.csrf_cookie_name, csrf, max_age=max_age, httponly=False, secure=s.cookie_secure, samesite="lax", path="/"
    )


def clear_session_cookies(response: Response) -> None:
    s = get_settings()
    response.delete_cookie(s.session_cookie_name, path="/")
    response.delete_cookie(s.csrf_cookie_name, path="/")


def _load_session(db: Session, raw: str | None) -> UserSession | None:
    if not raw:
        return None
    sess = db.execute(select(UserSession).where(UserSession.token_hash == hash_token(raw))).scalar_one_or_none()
    if not sess or sess.revoked or _aware(sess.expires_at) < datetime.now(timezone.utc):
        return None
    return sess


def get_optional_user(request: Request, db: Session = Depends(get_db)) -> User | None:
    s = get_settings()
    sess = _load_session(db, request.cookies.get(s.session_cookie_name))
    if not sess:
        return None
    user = db.get(User, sess.user_id)
    if not user or user.suspended:
        return None
    request.state.session = sess
    return user


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    s = get_settings()
    sess = _load_session(db, request.cookies.get(s.session_cookie_name))
    if not sess:
        raise HTTPException(401, "Please sign in.")
    user = db.get(User, sess.user_id)
    if not user:
        raise HTTPException(401, "Please sign in.")
    if user.suspended:
        raise HTTPException(403, "This account is suspended. Contact support.")
    # CSRF: unsafe methods must echo the session's CSRF token in a header.
    if request.method not in SAFE_METHODS:
        header = request.headers.get("x-csrf-token", "")
        if not header or not hmac.compare_digest(header, sess.csrf_token):
            raise HTTPException(403, "Security check failed (CSRF). Refresh the page and try again.")
    # Touch the session at most once every 5 minutes.
    now = datetime.now(timezone.utc)
    if (now - _aware(sess.last_seen_at)).total_seconds() > 300:
        sess.last_seen_at = now
        db.commit()
    request.state.session = sess
    return user


def require_verified(user: User = Depends(get_current_user)) -> User:
    if get_settings().email_verification_required and not user.email_verified:
        raise HTTPException(403, "Please verify your email address first.")
    return user


def require_admin(user: User = Depends(get_current_user)) -> User:
    # Role comes only from the database, never from client-supplied data.
    if user.role != "admin":
        raise HTTPException(403, "Administrator access required.")
    return user
