"""GitHub OAuth: connect a GitHub account to browse, import, push and pull repositories.

The access token is stored AES-GCM encrypted on the server (bound to the user id) and is
only ever used server-side. It is never returned to the browser, logged, or given to the AI.
"""

from __future__ import annotations

import logging
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user, get_optional_user
from app.core.config import get_settings
from app.database.session import get_db
from app.models import OAuthAccount, User
from app.security.crypto import decrypt_secret, encrypt_secret, new_token, sign_payload, verify_payload
from app.security.ratelimit import enforce
from app.services.events import activity, audit

log = logging.getLogger("hive.github")
router = APIRouter(tags=["github"])

AUTHORIZE_URL = "https://github.com/login/oauth/authorize"
TOKEN_URL = "https://github.com/login/oauth/access_token"
API = "https://api.github.com"
STATE_COOKIE = "hive_gh_state"
SCOPES = "repo read:user"


def redirect_uri() -> str:
    return f"{get_settings().frontend_url}/api/integrations/github/callback"


def account(db: Session, user: User) -> OAuthAccount | None:
    return db.execute(
        select(OAuthAccount).where(OAuthAccount.provider == "github", OAuthAccount.user_id == user.id)
    ).scalar_one_or_none()


def token_for(db: Session, user: User) -> str | None:
    acct = account(db, user)
    if not acct or not acct.refresh_token_enc:
        return None
    try:
        return decrypt_secret(acct.refresh_token_enc, associated_data=f"github:{user.id}")
    except Exception:
        log.warning("Could not decrypt GitHub token for user %s", user.id)
        return None


def require_token(db: Session, user: User) -> str:
    tok = token_for(db, user)
    if not tok:
        raise HTTPException(409, "Connect your GitHub account first (Settings → GitHub).")
    return tok


async def gh_get(token: str, path: str, **params) -> httpx.Response:
    async with httpx.AsyncClient(timeout=20) as c:
        return await c.get(f"{API}{path}", params=params or None, headers={
            "Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
        })


@router.get("/api/integrations/github/status")
def github_status(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    acct = account(db, user)
    return {
        "configured": get_settings().github_enabled,
        "connected": bool(acct and acct.refresh_token_enc),
        "login": acct.email if acct else None,
        "scopes": acct.scopes if acct else "",
    }


@router.get("/api/integrations/github/connect")
def github_connect(request: Request, user: User | None = Depends(get_optional_user)):
    s = get_settings()
    if not user:
        return RedirectResponse(f"{s.frontend_url}/login?next=/settings", status_code=302)
    if not s.github_enabled:
        raise HTTPException(503, "GitHub is not configured on this server yet (GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET).")
    enforce(request, "auth", s.auth_rate_limit_per_minute)
    nonce = new_token(16)
    state = sign_payload({"n": nonce, "u": str(user.id)}, ttl_seconds=600)
    params = {"client_id": s.github_client_id, "redirect_uri": redirect_uri(), "scope": SCOPES, "state": state, "allow_signup": "true"}
    resp = RedirectResponse(f"{AUTHORIZE_URL}?{urlencode(params)}", status_code=302)
    resp.set_cookie(STATE_COOKIE, nonce, max_age=600, httponly=True, secure=s.cookie_secure, samesite="lax", path="/")
    return resp


@router.get("/api/integrations/github/callback")
async def github_callback(
    request: Request, code: str | None = None, state: str | None = None, error: str | None = None,
    db: Session = Depends(get_db), user: User | None = Depends(get_optional_user),
):
    s = get_settings()
    done = lambda q: RedirectResponse(f"{s.frontend_url}/settings?github={q}", status_code=302)  # noqa: E731
    if error:
        return done("cancelled")
    payload = verify_payload(state or "")
    if not user or not code or not payload or payload.get("n") != request.cookies.get(STATE_COOKIE) or payload.get("u") != str(user.id):
        return done("expired")
    async with httpx.AsyncClient(timeout=15) as c:
        r = await c.post(TOKEN_URL, headers={"Accept": "application/json"}, data={
            "client_id": s.github_client_id, "client_secret": s.github_client_secret,
            "code": code, "redirect_uri": redirect_uri(),
        })
    body = r.json() if r.status_code == 200 else {}
    token = body.get("access_token")
    if not token:
        log.error("GitHub token exchange failed: %s %s", r.status_code, body.get("error"))
        return done("error")
    me = await gh_get(token, "/user")
    if me.status_code != 200:
        return done("error")
    info = me.json()
    sub, login = str(info.get("id")), info.get("login") or ""
    other = db.execute(select(OAuthAccount).where(OAuthAccount.provider == "github", OAuthAccount.subject == sub)).scalar_one_or_none()
    if other and other.user_id != user.id:
        return done("other_account")
    acct = account(db, user) or other
    if acct is None:
        acct = OAuthAccount(user_id=user.id, provider="github", subject=sub, email=login)
        db.add(acct)
    acct.subject, acct.email = sub, login
    acct.refresh_token_enc = encrypt_secret(token, associated_data=f"github:{user.id}")
    acct.scopes = body.get("scope", "")
    db.commit()
    audit(db, "auth", "github_connected", actor_id=user.id, target=login)
    activity(db, user.id, "github", f"Connected GitHub account @{login}")
    resp = done("connected")
    resp.delete_cookie(STATE_COOKIE, path="/")
    return resp


@router.delete("/api/integrations/github")
def github_disconnect(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    acct = account(db, user)
    if acct:
        db.delete(acct)
        db.commit()
        audit(db, "auth", "github_disconnected", actor_id=user.id)
    return {"ok": True}


@router.get("/api/integrations/github/repos")
async def github_repos(page: int = 1, q: str = "", user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    token = require_token(db, user)
    r = await gh_get(token, "/user/repos", per_page=50, page=max(1, min(page, 50)), sort="updated", affiliation="owner,collaborator,organization_member")
    if r.status_code == 401:
        raise HTTPException(409, "Your GitHub connection expired. Reconnect GitHub in Settings.")
    if r.status_code != 200:
        raise HTTPException(502, "GitHub did not answer. Try again.")
    repos = [{
        "full_name": x["full_name"], "private": x["private"], "default_branch": x.get("default_branch") or "main",
        "description": x.get("description") or "", "updated_at": x.get("updated_at"), "html_url": x["html_url"],
        "clone_url": x["clone_url"], "language": x.get("language"),
    } for x in r.json()]
    if q:
        repos = [x for x in repos if q.lower() in x["full_name"].lower()]
    return {"repos": repos, "page": page}
