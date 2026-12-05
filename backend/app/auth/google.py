"""Sign in with Google (OAuth 2.0 / OpenID Connect, authorization code flow) and
connecting Google Drive for project backups (drive.file scope only: Hive Code can
see only the files it creates, never the rest of the user's Drive)."""

from __future__ import annotations

import logging
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import create_session, get_optional_user
from app.auth.routes import ensure_new_user_setup
from app.core.config import get_settings
from app.database.session import get_db
from app.models import OAuthAccount, User
from app.security.crypto import encrypt_secret, new_token, sign_payload, verify_payload
from app.security.ratelimit import client_ip, enforce
from app.services.events import activity, audit

log = logging.getLogger("hive.google")
router = APIRouter(tags=["google"])

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file"
STATE_COOKIE = "hive_oauth_state"


def redirect_uri() -> str:
    return f"{get_settings().frontend_url}/api/auth/google/callback"


def _safe_next(path: str | None) -> str:
    if not path or not path.startswith("/") or path.startswith("//"):
        return "/dashboard"
    return path[:200]


def _begin(mode: str, next_path: str | None, login_hint: str | None = None) -> RedirectResponse:
    s = get_settings()
    if not s.google_enabled:
        raise HTTPException(503, "Google sign-in is not configured on this server yet (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).")
    nonce = new_token(16)
    state = sign_payload({"n": nonce, "m": mode, "next": _safe_next(next_path)}, ttl_seconds=600)
    params = {
        "client_id": s.google_client_id,
        "redirect_uri": redirect_uri(),
        "response_type": "code",
        "scope": "openid email profile" + (f" {DRIVE_SCOPE}" if mode == "drive" else ""),
        "state": state,
        "include_granted_scopes": "true",
        "prompt": "consent" if mode == "drive" else "select_account",
    }
    if mode == "drive":
        params["access_type"] = "offline"
    if login_hint:
        params["login_hint"] = login_hint
    resp = RedirectResponse(f"{AUTH_URL}?{urlencode(params)}", status_code=302)
    # Bind the state to this browser so a stolen callback URL can't be replayed elsewhere.
    resp.set_cookie(STATE_COOKIE, nonce, max_age=600, httponly=True, secure=s.cookie_secure, samesite="lax", path="/")
    return resp


@router.get("/api/auth/google/start")
def google_start(request: Request, next: str | None = None):
    enforce(request, "auth", get_settings().auth_rate_limit_per_minute)
    return _begin("login", next)


@router.get("/api/integrations/drive/connect")
def drive_connect(request: Request, user: User | None = Depends(get_optional_user)):
    if not user:
        return RedirectResponse(f"{get_settings().frontend_url}/login?next=/settings", status_code=302)
    return _begin("drive", "/settings?drive=connected", login_hint=user.email)


def _fail(msg: str) -> RedirectResponse:
    return RedirectResponse(f"{get_settings().frontend_url}/login?{urlencode({'error': msg})}", status_code=302)


@router.get("/api/auth/google/callback")
async def google_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    db: Session = Depends(get_db),
    current: User | None = Depends(get_optional_user),
):
    s = get_settings()
    enforce(request, "auth", s.auth_rate_limit_per_minute)
    if error:
        return _fail("Google sign-in was cancelled.")
    payload = verify_payload(state or "")
    if not code or not payload or payload.get("n") != request.cookies.get(STATE_COOKIE):
        audit(db, "security", "oauth_state_mismatch", ip=client_ip(request))
        return _fail("Sign-in expired. Please try again.")

    async with httpx.AsyncClient(timeout=15) as client:
        tok = await client.post(
            TOKEN_URL,
            data={
                "code": code,
                "client_id": s.google_client_id,
                "client_secret": s.google_client_secret,
                "redirect_uri": redirect_uri(),
                "grant_type": "authorization_code",
            },
        )
        if tok.status_code != 200:
            log.error("Google token exchange failed: %s", tok.status_code)
            return _fail("Google sign-in failed. Please try again.")
        tokens = tok.json()
        info_resp = await client.get(USERINFO_URL, headers={"Authorization": f"Bearer {tokens['access_token']}"})
    if info_resp.status_code != 200:
        return _fail("Could not read your Google profile.")
    info = info_resp.json()
    sub, email = info.get("sub"), (info.get("email") or "").lower()
    if not sub or not email or not info.get("email_verified"):
        return _fail("Your Google account email is not verified.")

    acct = db.execute(
        select(OAuthAccount).where(OAuthAccount.provider == "google", OAuthAccount.subject == sub)
    ).scalar_one_or_none()

    mode = payload.get("m")
    if mode == "drive":
        if not current:
            return _fail("Please sign in first, then connect Google Drive.")
        if acct and acct.user_id != current.id:
            return RedirectResponse(f"{s.frontend_url}/settings?drive=error_other_account", status_code=302)
        refresh = tokens.get("refresh_token")
        if not refresh or DRIVE_SCOPE not in tokens.get("scope", ""):
            return RedirectResponse(f"{s.frontend_url}/settings?drive=error_permission", status_code=302)
        if not acct:
            acct = OAuthAccount(user_id=current.id, provider="google", subject=sub, email=email)
            db.add(acct)
        acct.refresh_token_enc = encrypt_secret(refresh, associated_data=str(current.id))
        acct.scopes = tokens.get("scope", "")
        db.commit()
        audit(db, "auth", "drive_connected", actor_id=current.id)
        activity(db, current.id, "drive", "Connected Google Drive for project backups")
        resp = RedirectResponse(f"{s.frontend_url}{payload.get('next')}", status_code=302)
        resp.delete_cookie(STATE_COOKIE, path="/")
        return resp

    # --- login mode
    if acct:
        user = db.get(User, acct.user_id)
    else:
        user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
        if user is None:
            user = User(email=email, name=info.get("name") or email.split("@")[0], email_verified=True)
            db.add(user)
            db.flush()
            activity(db, user.id, "account", "Created your Hive Code account with Google", commit=False)
        # Google verified the address, so linking to an existing account with this email is safe.
        db.add(OAuthAccount(user_id=user.id, provider="google", subject=sub, email=email))
    if user.suspended:
        return _fail("This account is suspended.")
    user.email_verified = True
    if info.get("picture"):
        user.avatar_url = info["picture"][:1000]
    db.commit()
    ensure_new_user_setup(db, user)
    dest = payload.get("next") or "/dashboard"
    if not user.onboarding:
        dest = "/welcome"
    if user.totp_enabled:
        from app.auth.twofa import start_pending

        resp = RedirectResponse(f"{s.frontend_url}/login?step=2fa", status_code=302)
        start_pending(user, resp)
        resp.delete_cookie(STATE_COOKIE, path="/")
        return resp
    resp = RedirectResponse(f"{s.frontend_url}{dest}", status_code=302)
    create_session(db, user, request, resp)
    resp.delete_cookie(STATE_COOKIE, path="/")
    audit(db, "auth", "login_google", actor_id=user.id, ip=client_ip(request))
    return resp
