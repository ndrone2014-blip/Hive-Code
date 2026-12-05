"""Integrations marketplace endpoints (/api/connectors)."""

from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user
from app.database.session import get_db
from app.integrations.connectors import CONNECTORS, ConnectorError
from app.models import IntegrationConnection, OAuthAccount, User, utcnow
from app.security.crypto import EncryptionUnavailable, decrypt_secret, encrypt_secret, mask_secret
from app.security.ratelimit import limiter
from app.services.events import audit

router = APIRouter(prefix="/api/connectors", tags=["integrations"])


def _ad(user: User, cid: str) -> str:
    return f"integration:{user.id}:{cid}"


def _out(c: IntegrationConnection | None) -> dict | None:
    if c is None:
        return None
    return {"status": c.status, "account": c.account_label, "hint": c.hint, "extra": c.extra or {},
            "last_checked_at": c.last_checked_at, "connected_at": c.created_at}


@router.get("")
def list_connectors(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    mine = {c.connector: c for c in db.execute(select(IntegrationConnection).where(IntegrationConnection.user_id == user.id)).scalars()}
    github_oauth = db.execute(select(OAuthAccount).where(OAuthAccount.user_id == user.id, OAuthAccount.provider == "github")).scalar_one_or_none()
    out = []
    for c in CONNECTORS.values():
        d = c.public()
        d["connection"] = _out(mine.get(c.id))
        if c.id == "github":
            d["oauth_connected"] = github_oauth is not None
        out.append(d)
    return {"connectors": out}


class ConnectIn(BaseModel):
    values: dict[str, str] = Field(default_factory=dict)


@router.post("/{cid}")
async def connect(cid: str, body: ConnectIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    con = CONNECTORS.get(cid)
    if not con:
        raise HTTPException(404, "Unknown integration.")
    if con.check is None:
        raise HTTPException(400, con.status_note)
    if not limiter.hit(f"connect:{user.id}", 10, 60):
        raise HTTPException(429, "Too many attempts. Try again in a minute.")
    values = {}
    for f in con.fields:
        v = (body.values.get(f.name) or "").strip()
        if not v or len(v) > 2000 or any(ch in v for ch in "\r\n\x00"):
            raise HTTPException(400, f"Enter the {f.label.lower()}.")
        if f.choices and v not in f.choices:
            raise HTTPException(400, f"Pick a {f.label.lower()} from the list.")
        values[f.name] = v
    try:
        account = await con.check(values)
    except ConnectorError as e:
        raise HTTPException(400, f"{con.name} didn't accept it: {e}")
    except (KeyError, TypeError, AttributeError):
        raise HTTPException(400, f"{con.name} answered in an unexpected way, so the connection wasn't saved.")
    secrets = {f.name: values[f.name] for f in con.fields if f.secret}
    extra = {f.name: values[f.name] for f in con.fields if not f.secret}
    try:
        enc = encrypt_secret(json.dumps(secrets), associated_data=_ad(user, cid))
    except EncryptionUnavailable as e:
        raise HTTPException(503, str(e))
    row = db.execute(select(IntegrationConnection).where(IntegrationConnection.user_id == user.id, IntegrationConnection.connector == cid)).scalar_one_or_none()
    if not row:
        row = IntegrationConnection(user_id=user.id, connector=cid, secret_enc=enc)
        db.add(row)
    row.secret_enc, row.extra, row.status = enc, extra, "connected"
    row.hint = mask_secret(secrets.get("token") or next(iter(secrets.values()), ""))
    row.account_label = str(account)[:200]
    row.last_checked_at = utcnow()
    db.commit()
    audit(db, "security", "integration_connected", actor_id=user.id, target=cid)
    return {"ok": True, "connection": _out(row)}


@router.post("/{cid}/check")
async def recheck(cid: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    con = CONNECTORS.get(cid)
    row = db.execute(select(IntegrationConnection).where(IntegrationConnection.user_id == user.id, IntegrationConnection.connector == cid)).scalar_one_or_none()
    if not con or not row or con.check is None:
        raise HTTPException(404, "Not connected.")
    if not limiter.hit(f"connect:{user.id}", 10, 60):
        raise HTTPException(429, "Too many attempts. Try again in a minute.")
    try:
        values = {**(row.extra or {}), **json.loads(decrypt_secret(row.secret_enc, associated_data=_ad(user, cid)))}
        row.account_label = str(await con.check(values))[:200]
        row.status, message = "connected", "Still connected."
    except ConnectorError as e:
        row.status, message = "error", str(e)
    except Exception:
        row.status, message = "error", "The saved token can't be read any more. Disconnect and connect again."
    row.last_checked_at = utcnow()
    db.commit()
    return {"ok": row.status == "connected", "message": message, "connection": _out(row)}


@router.delete("/{cid}")
def disconnect(cid: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = db.execute(select(IntegrationConnection).where(IntegrationConnection.user_id == user.id, IntegrationConnection.connector == cid)).scalar_one_or_none()
    if not row:
        raise HTTPException(404, "Not connected.")
    db.delete(row)
    db.commit()
    audit(db, "security", "integration_disconnected", actor_id=user.id, target=cid)
    return {"ok": True, "note": "Removed from Hive Code. Also revoke the token on the service's own site if you no longer need it."}
