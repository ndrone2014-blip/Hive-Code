"""Snapshots (version history of the whole project), backups and deleted-file recovery."""

from __future__ import annotations

import difflib
import uuid

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user
from app.database.session import get_db
from app.models import FileChange, Snapshot, User
from app.projects import service as svc
from app.projects import snapshots
from app.projects.access import get_project
from app.services import usage
from app.services.events import activity

router = APIRouter(prefix="/api/projects", tags=["backups"])


def _snap(db: Session, project_id, sid: uuid.UUID) -> Snapshot:
    s = db.get(Snapshot, sid)
    if not s or s.project_id != project_id:
        raise HTTPException(404, "Snapshot not found.")
    return s


def _out(s: Snapshot) -> dict:
    return {"id": str(s.id), "label": s.label, "reason": s.reason, "size_bytes": s.size_bytes,
            "file_count": s.file_count, "created_at": s.created_at}


@router.get("/{project_id}/snapshots")
def list_snapshots(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    rows = db.execute(select(Snapshot).where(Snapshot.project_id == p.id).order_by(Snapshot.created_at.desc())).scalars()
    return {"snapshots": [_out(s) for s in rows], "retention": usage.get_limits(db).get("max_snapshots", 20)}


class SnapIn(BaseModel):
    label: str = Field(default="", max_length=200)


@router.post("/{project_id}/snapshots", status_code=201)
def create_snapshot(project_id: uuid.UUID, body: SnapIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="editor")
    s = snapshots.create(db, p, user.id, label=body.label.strip() or "Manual snapshot", reason="manual")
    activity(db, user.id, "snapshot", f"Saved snapshot “{s.label}” of “{p.name}”", project_id=p.id)
    return _out(s)


@router.post("/{project_id}/snapshots/{sid}/restore")
def restore_snapshot(project_id: uuid.UUID, sid: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="editor")
    result = snapshots.restore(db, p, user.id, _snap(db, p.id, sid))
    activity(db, user.id, "snapshot", f"Restored a snapshot of “{p.name}”", project_id=p.id)
    return result


@router.get("/{project_id}/snapshots/{sid}/download")
def download_snapshot(project_id: uuid.UUID, sid: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    s = _snap(db, p.id, sid)
    name = f"{p.name}-{s.created_at:%Y%m%d-%H%M}.zip".replace(" ", "_")
    return Response(s.data, media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/{project_id}/snapshots/{sid}/diff")
def diff_snapshot(project_id: uuid.UUID, sid: uuid.UUID, path: str | None = None,
                  user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Compare a snapshot with the current project: a file list, or one file's unified diff."""
    p = get_project(db, user, project_id)
    old = snapshots.files_of(_snap(db, p.id, sid))
    cur = {f.path: svc.read_bytes(db, p, f) for f in svc.list_files(db, p) if not f.is_dir}
    if path:
        a, b = old.get(path), cur.get(path)
        if a is not None and not svc.is_text(a) or b is not None and not svc.is_text(b):
            return {"path": path, "binary": True, "diff": ""}
        at = (a or b"").decode("utf-8", "replace").splitlines(keepends=True)
        bt = (b or b"").decode("utf-8", "replace").splitlines(keepends=True)
        return {"path": path, "binary": False, "before": (a or b"").decode("utf-8", "replace"),
                "after": (b or b"").decode("utf-8", "replace"),
                "diff": "".join(difflib.unified_diff(at, bt, f"snapshot/{path}", f"current/{path}"))}
    files = []
    for name in sorted(set(old) | set(cur)):
        if name not in cur:
            files.append({"path": name, "status": "deleted since"})
        elif name not in old:
            files.append({"path": name, "status": "added since"})
        elif old[name] != cur[name]:
            files.append({"path": name, "status": "changed"})
    return {"files": files}


@router.delete("/{project_id}/snapshots/{sid}")
def delete_snapshot(project_id: uuid.UUID, sid: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="owner")
    db.delete(_snap(db, p.id, sid))
    db.commit()
    return {"ok": True}


# -------------------------------------------------------------- deleted file recovery
@router.get("/{project_id}/deleted")
def deleted_files(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Files that were deleted and do not exist now, newest deletion first (recoverable from history)."""
    p = get_project(db, user, project_id)
    rows = db.execute(
        select(FileChange).where(FileChange.project_id == p.id, FileChange.action == "delete", FileChange.reverted.is_(False))
        .order_by(FileChange.created_at.desc()).limit(300)
    ).scalars()
    existing = {f.path for f in svc.list_files(db, p)}
    seen, out = set(), []
    for c in rows:
        if c.path in seen or c.path in existing:
            continue
        seen.add(c.path)
        out.append({"change_id": str(c.id), "path": c.path, "deleted_at": c.created_at, "source": c.source,
                    "recoverable": c.before_text is not None, "size": len(c.before_text or "")})
    return {"files": out}


@router.post("/{project_id}/deleted/{change_id}/restore")
def restore_deleted(project_id: uuid.UUID, change_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="editor")
    c = db.get(FileChange, change_id)
    if not c or c.project_id != p.id or c.action != "delete":
        raise HTTPException(404, "Deleted file not found.")
    if c.before_text is None:
        raise HTTPException(409, "This file was binary and can only be recovered from a snapshot.")
    if svc.get_file(db, p, c.path):
        raise HTTPException(409, f"A file already exists at {c.path}.")
    svc.write_file(db, p, user.id, c.path, c.before_text.encode(), source="restore")
    c.reverted = True
    db.commit()
    return {"ok": True, "path": c.path}
