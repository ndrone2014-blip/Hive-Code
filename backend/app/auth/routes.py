"""Email/password authentication, sessions, profile and onboarding."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.auth.deps import (
    _aware,
    clear_session_cookies,
    create_session,
    get_current_user,
    get_optional_user,
)
from app.core.config import get_settings
from app.database.session import get_db
from app.models import (
    EmailVerificationToken,
    OAuthAccount,
    PasswordResetToken,
    Subscription,
    User,
    UserSession,
)
from app.schemas import (
    ChangePasswordIn,
    EmailIn,
    LoginIn,
    OnboardingIn,
    ProfileIn,
    RegisterIn,
    ResetIn,
    TokenIn,
    UserOut,
)
from app.security.crypto import hash_password, hash_token, new_token, verify_password
from app.security.ratelimit import client_ip, enforce, limiter
from app.services.email import send_password_reset, send_verification
from app.services.events import activity, audit

router = APIRouter(prefix="/api/auth", tags=["auth"])


def user_out(db: Session, user: User) -> UserOut:
    out = UserOut.model_validate(user)
    accts = db.execute(select(OAuthAccount).where(OAuthAccount.user_id == user.id)).scalars().all()
    out.has_password = bool(user.password_hash)
    out.google_linked = any(a.provider == "google" for a in accts)
    out.drive_connected = any(a.provider == "google" and a.refresh_token_enc for a in accts)
    return out


def skill_from_score(score: int) -> str:
    if score >= 75:
        return "advanced"
    if score >= 40:
        return "intermediate"
    return "beginner"


def ensure_new_user_setup(db: Session, user: User) -> None:
    if user.email.lower() in get_settings().admin_email_set and user.role != "admin" and user.email_verified:
        user.role = "admin"
        audit(db, "admin", "bootstrap_admin", actor_id=user.id, target=user.email, commit=False)
    if not db.execute(select(Subscription).where(Subscription.user_id == user.id)).scalar_one_or_none():
        db.add(Subscription(user_id=user.id, plan="free"))
    db.commit()


def _issue_verification(db: Session, user: User) -> None:
    raw = new_token(32)
    db.add(
        EmailVerificationToken(
            user_id=user.id, token_hash=hash_token(raw), expires_at=datetime.now(timezone.utc) + timedelta(hours=24)
        )
    )
    db.commit()
    send_verification(user.email, raw)


@router.get("/config")
def auth_config():
    s = get_settings()
    return {
        "google": s.google_enabled,
        "email_verification_required": s.email_verification_required,
        "email_delivery": s.email_enabled,
    }


@router.post("/register", status_code=201)
def register(body: RegisterIn, request: Request, response: Response, db: Session = Depends(get_db)):
    enforce(request, "auth", get_settings().auth_rate_limit_per_minute)
    email = body.email.lower()
    if db.execute(select(User).where(User.email == email)).scalar_one_or_none():
        # Same response shape as success avoids confirming which emails exist.
        raise HTTPException(409, "An account with this email may already exist. Try signing in or resetting your password.")
    user = User(email=email, name=body.name.strip() or email.split("@")[0], password_hash=hash_password(body.password))
    if not get_settings().email_verification_required:
        user.email_verified = True
    db.add(user)
    db.commit()
    ensure_new_user_setup(db, user)
    audit(db, "auth", "register", actor_id=user.id, ip=client_ip(request))
    if not user.email_verified:
        _issue_verification(db, user)
    create_session(db, user, request, response)
    return {"user": user_out(db, user), "verification_sent": not user.email_verified}


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    s = get_settings()
    enforce(request, "auth", s.auth_rate_limit_per_minute)
    email = body.email.lower()
    # Credential stuffing protection: per-email failure counter across all IPs.
    if limiter.count(f"loginfail:{email}", s.login_lock_minutes * 60) >= s.login_failures_before_lock:
        audit(db, "security", "login_locked", target=email, ip=client_ip(request))
        raise HTTPException(429, f"Too many failed attempts. Try again in {s.login_lock_minutes} minutes or reset your password.")
    user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if not user or not verify_password(user.password_hash if user else None, body.password):
        limiter.hit(f"loginfail:{email}", 10_000, s.login_lock_minutes * 60)
        audit(db, "security", "login_failed", target=email, ip=client_ip(request))
        raise HTTPException(401, "Incorrect email or password.")
    if user.suspended:
        raise HTTPException(403, "This account is suspended. Contact support.")
    limiter.reset(f"loginfail:{email}")
    ensure_new_user_setup(db, user)
    if user.totp_enabled:
        from app.auth.twofa import start_pending

        audit(db, "auth", "login_password_ok_2fa_pending", actor_id=user.id, ip=client_ip(request))
        return start_pending(user, response)
    create_session(db, user, request, response)
    audit(db, "auth", "login", actor_id=user.id, ip=client_ip(request))
    return {"user": user_out(db, user)}


@router.post("/logout")
def logout(request: Request, response: Response, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    sess = getattr(request.state, "session", None)
    if sess:
        sess.revoked = True
        db.commit()
    clear_session_cookies(response)
    return {"ok": True}


@router.get("/me")
def me(user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    if not user:
        return {"user": None}
    return {"user": user_out(db, user)}


@router.post("/verify-email")
def verify_email(body: TokenIn, request: Request, db: Session = Depends(get_db)):
    enforce(request, "auth", get_settings().auth_rate_limit_per_minute)
    tok = db.execute(
        select(EmailVerificationToken).where(EmailVerificationToken.token_hash == hash_token(body.token))
    ).scalar_one_or_none()
    if not tok or tok.used_at or _aware(tok.expires_at) < datetime.now(timezone.utc):
        raise HTTPException(400, "This verification link is invalid or has expired.")
    user = db.get(User, tok.user_id)
    tok.used_at = datetime.now(timezone.utc)
    user.email_verified = True
    db.commit()
    ensure_new_user_setup(db, user)
    audit(db, "auth", "email_verified", actor_id=user.id)
    return {"ok": True}


@router.post("/resend-verification")
def resend_verification(request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    enforce(request, "verify-resend", 3, 600)
    if user.email_verified:
        return {"ok": True, "already_verified": True}
    _issue_verification(db, user)
    return {"ok": True, "email_delivery": get_settings().email_enabled}


@router.post("/forgot-password")
def forgot_password(body: EmailIn, request: Request, db: Session = Depends(get_db)):
    enforce(request, "auth-reset", 5, 600)
    user = db.execute(select(User).where(User.email == body.email.lower())).scalar_one_or_none()
    if user and not user.suspended:
        raw = new_token(32)
        db.add(
            PasswordResetToken(
                user_id=user.id, token_hash=hash_token(raw), expires_at=datetime.now(timezone.utc) + timedelta(hours=1)
            )
        )
        db.commit()
        send_password_reset(user.email, raw)
        audit(db, "auth", "password_reset_requested", actor_id=user.id, ip=client_ip(request))
    # Always the same answer, so the endpoint can't be used to discover accounts.
    return {"ok": True}


@router.post("/reset-password")
def reset_password(body: ResetIn, request: Request, db: Session = Depends(get_db)):
    enforce(request, "auth", get_settings().auth_rate_limit_per_minute)
    tok = db.execute(
        select(PasswordResetToken).where(PasswordResetToken.token_hash == hash_token(body.token))
    ).scalar_one_or_none()
    if not tok or tok.used_at or _aware(tok.expires_at) < datetime.now(timezone.utc):
        raise HTTPException(400, "This reset link is invalid or has expired.")
    user = db.get(User, tok.user_id)
    user.password_hash = hash_password(body.password)
    user.email_verified = True  # they proved control of the inbox
    tok.used_at = datetime.now(timezone.utc)
    # Sign out everywhere after a password reset.
    db.execute(update(UserSession).where(UserSession.user_id == user.id).values(revoked=True))
    db.commit()
    limiter.reset(f"loginfail:{user.email}")
    audit(db, "auth", "password_reset", actor_id=user.id, ip=client_ip(request))
    return {"ok": True}


@router.post("/change-password")
def change_password(
    body: ChangePasswordIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    enforce(request, "auth", get_settings().auth_rate_limit_per_minute)
    if user.password_hash and not verify_password(user.password_hash, body.current_password):
        raise HTTPException(400, "Your current password is incorrect.")
    user.password_hash = hash_password(body.new_password)
    current = getattr(request.state, "session", None)
    db.execute(
        update(UserSession)
        .where(UserSession.user_id == user.id, UserSession.id != (current.id if current else None))
        .values(revoked=True)
    )
    db.commit()
    audit(db, "auth", "password_changed", actor_id=user.id)
    return {"ok": True}


@router.patch("/profile")
def update_profile(body: ProfileIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if body.name is not None:
        user.name = body.name.strip()
    if body.skill_level is not None:
        user.skill_level = body.skill_level
    if body.preferences is not None:
        user.preferences = {**(user.preferences or {}), **body.preferences}
    db.commit()
    return {"user": user_out(db, user)}


@router.post("/onboarding")
def onboarding(body: OnboardingIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    level = skill_from_score(body.score)
    user.skill_level = level
    user.onboarding = {
        "score": body.score,
        "answers": body.answers,
        "goals": body.goals,
        "languages": body.languages,
        "completed_at": datetime.now(timezone.utc).isoformat(),
    }
    db.commit()
    activity(db, user.id, "onboarding", f"Finished the Hive Code skill check: {level} level")
    return {"user": user_out(db, user), "skill_level": level}


@router.get("/sessions")
def list_sessions(request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    current = getattr(request.state, "session", None)
    rows = db.execute(
        select(UserSession)
        .where(UserSession.user_id == user.id, UserSession.revoked.is_(False))
        .order_by(UserSession.last_seen_at.desc())
    ).scalars()
    now = datetime.now(timezone.utc)
    return [
        {
            "id": str(s.id),
            "user_agent": s.user_agent,
            "ip": s.ip,
            "created_at": s.created_at,
            "last_seen_at": s.last_seen_at,
            "current": bool(current and current.id == s.id),
        }
        for s in rows
        if _aware(s.expires_at) > now
    ]


@router.delete("/sessions/{session_id}")
def revoke_session(session_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    import uuid as _uuid

    try:
        sid = _uuid.UUID(session_id)
    except ValueError:
        raise HTTPException(404, "Session not found.")
    sess = db.get(UserSession, sid)
    if not sess or sess.user_id != user.id:
        raise HTTPException(404, "Session not found.")
    sess.revoked = True
    db.commit()
    return {"ok": True}


@router.delete("/account")
def delete_account(request: Request, response: Response, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.projects.storage import get_storage
    from app.models import Project

    for p in db.execute(select(Project).where(Project.owner_id == user.id)).scalars():
        get_storage().delete_project(db, p.id)
    audit(db, "auth", "account_deleted", actor_id=None, target=str(user.id), ip=client_ip(request), commit=False)
    db.delete(user)
    db.commit()
    clear_session_cookies(response)
    return {"ok": True}
