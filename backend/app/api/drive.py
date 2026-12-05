"""Google Drive backups: save projects to the user's own Google Drive and restore them.

Uses the `drive.file` scope, so Hive Code can only see files it created itself.
Backups live in a "Hive Code Backups" folder in the user's Drive.
"""

from __future__ import annotations

import json
import logging
import uuid

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user
from app.core.config import get_settings
from app.database.session import get_db
from app.models import OAuthAccount, Project, User
from app.projects import service as projects
from app.security.crypto import decrypt_secret
from app.services.events import activity, audit

log = logging.getLogger("hive.drive")
router = APIRouter(prefix="/api/drive", tags=["drive"])

FOLDER_NAME = "Hive Code Backups"
API = "https://www.googleapis.com/drive/v3"
UPLOAD = "https://www.googleapis.com/upload/drive/v3"


def _account(db: Session, user: User) -> OAuthAccount:
    acct = db.execute(
        select(OAuthAccount).where(OAuthAccount.user_id == user.id, OAuthAccount.provider == "google", OAuthAccount.refresh_token_enc.is_not(None))
    ).scalars().first()
    if not acct:
        raise HTTPException(400, "Connect Google Drive first (Settings → Google Drive).")
    return acct


async def _access_token(db: Session, user: User) -> str:
    s = get_settings()
    acct = _account(db, user)
    refresh = decrypt_secret(acct.refresh_token_enc, associated_data=str(user.id))
    async with httpx.AsyncClient(timeout=15) as c:
        r = await c.post("https://oauth2.googleapis.com/token", data={
            "client_id": s.google_client_id, "client_secret": s.google_client_secret,
            "refresh_token": refresh, "grant_type": "refresh_token",
        })
    if r.status_code != 200:
        if r.status_code in (400, 401):
            acct.refresh_token_enc = None  # revoked by the user in their Google account
            db.commit()
            raise HTTPException(400, "Google Drive access was revoked. Please connect Google Drive again.")
        raise HTTPException(502, "Could not reach Google Drive. Try again later.")
    return r.json()["access_token"]


async def _folder(c: httpx.AsyncClient, h: dict) -> str:
    q = f"name = '{FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
    r = await c.get(f"{API}/files", params={"q": q, "fields": "files(id)", "spaces": "drive"}, headers=h)
    r.raise_for_status()
    files = r.json().get("files", [])
    if files:
        return files[0]["id"]
    r = await c.post(f"{API}/files", json={"name": FOLDER_NAME, "mimeType": "application/vnd.google-apps.folder"}, headers=h)
    r.raise_for_status()
    return r.json()["id"]


@router.get("/status")
def status(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    s = get_settings()
    connected = db.execute(
        select(OAuthAccount).where(OAuthAccount.user_id == user.id, OAuthAccount.refresh_token_enc.is_not(None))
    ).scalars().first() is not None
    return {"available": s.google_enabled, "connected": connected}


@router.post("/disconnect")
def disconnect(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    for a in db.execute(select(OAuthAccount).where(OAuthAccount.user_id == user.id)).scalars():
        a.refresh_token_enc = None
    db.commit()
    audit(db, "auth", "drive_disconnected", actor_id=user.id)
    return {"ok": True}


@router.post("/backup/{project_id}")
async def backup(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = projects.get_owned_project(db, user, project_id)
    token = await _access_token(db, user)
    data = projects.export_zip(db, p)
    name = f"{p.name} [{p.id}].zip".replace("/", "-")
    h = {"Authorization": f"Bearer {token}"}
    try:
        async with httpx.AsyncClient(timeout=60) as c:
            folder = await _folder(c, h)
            q = f"name = '{name.replace(chr(39), '')}' and '{folder}' in parents and trashed = false"
            r = await c.get(f"{API}/files", params={"q": q, "fields": "files(id)"}, headers=h)
            r.raise_for_status()
            existing = r.json().get("files", [])
            meta = {"name": name, "mimeType": "application/zip", "appProperties": {"hiveProjectId": str(p.id)}}
            boundary = "hivecodeboundary"
            meta_part = dict(meta) if existing else {**meta, "parents": [folder]}
            body = (
                f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{json.dumps(meta_part)}\r\n"
                f"--{boundary}\r\nContent-Type: application/zip\r\n\r\n"
            ).encode() + data + f"\r\n--{boundary}--".encode()
            hh = {**h, "Content-Type": f"multipart/related; boundary={boundary}"}
            if existing:
                r = await c.patch(f"{UPLOAD}/files/{existing[0]['id']}", params={"uploadType": "multipart"}, content=body, headers=hh)
            else:
                r = await c.post(f"{UPLOAD}/files", params={"uploadType": "multipart"}, content=body, headers=hh)
            r.raise_for_status()
    except httpx.HTTPStatusError as e:
        log.error("drive backup failed: %s", e.response.status_code)
        raise HTTPException(502, "Google Drive rejected the upload. Try reconnecting Google Drive.")
    activity(db, user.id, "drive_backup", f"Backed up “{p.name}” to Google Drive", project_id=p.id)
    return {"ok": True, "name": name, "bytes": len(data)}


@router.get("/backups")
async def backups(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    token = await _access_token(db, user)
    h = {"Authorization": f"Bearer {token}"}
    async with httpx.AsyncClient(timeout=30) as c:
        folder = await _folder(c, h)
        r = await c.get(f"{API}/files", params={
            "q": f"'{folder}' in parents and trashed = false", "fields": "files(id,name,size,modifiedTime)", "orderBy": "modifiedTime desc",
        }, headers=h)
        r.raise_for_status()
    return r.json().get("files", [])


class RestoreIn(BaseModel):
    file_id: str = Field(min_length=5, max_length=200, pattern=r"^[A-Za-z0-9_\-]+$")
    name: str = Field(default="Restored project", max_length=120)


@router.post("/restore")
async def restore(body: RestoreIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    token = await _access_token(db, user)
    async with httpx.AsyncClient(timeout=60) as c:
        r = await c.get(f"{API}/files/{body.file_id}", params={"alt": "media"}, headers={"Authorization": f"Bearer {token}"})
    if r.status_code != 200:
        raise HTTPException(404, "Backup not found in Google Drive.")
    p = Project(owner_id=user.id, name=body.name.replace(".zip", "")[:120], description="Restored from Google Drive")
    db.add(p)
    db.commit()
    res = projects.import_zip(db, p, user.id, r.content, source="drive")
    activity(db, user.id, "project_created", f"Restored “{p.name}” from Google Drive", project_id=p.id)
    return {"ok": True, "project_id": str(p.id), "files": res.files, "skipped": res.skipped}
