"""Project snapshots: full copies of a project's files for restore and download.

Retention: at most `max_snapshots` per project (oldest automatic ones are pruned first).
"""

from __future__ import annotations

import io
import zipfile

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Project, Snapshot
from app.projects import service as projects
from app.services import usage


def create(db: Session, project: Project, user_id, label: str = "", reason: str = "manual") -> Snapshot:
    data = projects.export_zip(db, project)
    count = sum(1 for f in projects.list_files(db, project) if not f.is_dir)
    snap = Snapshot(project_id=project.id, user_id=user_id, label=label[:200], reason=reason, data=data, size_bytes=len(data), file_count=count)
    db.add(snap)
    db.commit()
    _prune(db, project)
    return snap


def _prune(db: Session, project: Project) -> None:
    keep = usage.get_limits(db).get("max_snapshots", 20)
    rows = list(db.execute(select(Snapshot).where(Snapshot.project_id == project.id).order_by(Snapshot.created_at.desc())).scalars())
    if len(rows) <= keep:
        return
    extra = rows[keep:]
    # Prefer deleting automatic snapshots before manual ones.
    extra.sort(key=lambda s: (s.reason == "manual", s.created_at))
    for s in extra[: len(rows) - keep]:
        db.delete(s)
    db.commit()


def files_of(snap: Snapshot) -> dict[str, bytes]:
    with zipfile.ZipFile(io.BytesIO(snap.data)) as z:
        return {i.filename: z.read(i) for i in z.infolist() if not i.is_dir()}


def restore(db: Session, project: Project, user_id, snap: Snapshot) -> dict:
    """Make the project match the snapshot. A safety snapshot of the current state is taken first."""
    if snap.project_id != project.id:
        raise HTTPException(404, "Snapshot not found.")
    create(db, project, user_id, label=f"Before restoring “{snap.label or snap.created_at.strftime('%Y-%m-%d %H:%M')}”", reason="before_restore")
    target = files_of(snap)
    written = deleted = 0
    current = {f.path: f for f in projects.list_files(db, project)}
    for path, data in target.items():
        f = current.get(path)
        if f and not f.is_dir and projects.read_bytes(db, project, f) == data:
            continue
        projects.write_file(db, project, user_id, path, data, source="restore")
        written += 1
    for path, f in sorted(current.items(), key=lambda kv: -len(kv[0])):
        if not f.is_dir and path not in target and projects.get_file(db, project, path):
            projects.delete_path(db, project, user_id, path, source="restore")
            deleted += 1
    return {"written": written, "deleted": deleted}
