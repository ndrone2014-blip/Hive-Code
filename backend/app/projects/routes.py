from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user
from app.database.session import get_db
from app.models import AgentRun, FileChange, Notification, Project, User
from app.projects import service as svc
from app.projects.storage import get_storage
from app.projects.templates import TEMPLATES, list_templates
from app.schemas import FileCreate, FileOut, FileRename, FileWrite, ProjectIn, ProjectOut, ProjectPatch
from app.services import usage
from app.services.events import activity

router = APIRouter(prefix="/api", tags=["projects"])


@router.get("/templates")
def templates():
    return list_templates()


@router.get("/projects", response_model=list[ProjectOut])
def list_projects(
    archived: bool = False, q: str | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    stmt = select(Project).where(Project.owner_id == user.id, Project.archived.is_(archived))
    if q:
        stmt = stmt.where(Project.name.ilike(f"%{q[:60]}%"))
    return list(db.execute(stmt.order_by(Project.updated_at.desc())).scalars())


@router.post("/projects", response_model=ProjectOut, status_code=201)
def create_project(body: ProjectIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    limits = usage.get_limits(db)
    count = db.execute(select(func.count()).select_from(Project).where(Project.owner_id == user.id)).scalar_one()
    if count >= limits["max_projects"]:
        raise HTTPException(403, f"You can have at most {limits['max_projects']} projects. Delete or archive one first.")
    tpl = TEMPLATES.get(body.template or "blank")
    if body.template and not tpl:
        raise HTTPException(400, "Unknown template.")
    project = Project(
        owner_id=user.id,
        name=body.name.strip(),
        description=body.description.strip(),
        language=body.language if not body.template else tpl["language"],
    )
    db.add(project)
    db.commit()
    for path, content in (tpl or TEMPLATES["blank"])["files"].items():
        svc.write_file(db, project, user.id, path, content.encode(), source="template", record_history=False)
    activity(db, user.id, "project_created", f"Created project “{project.name}”", project_id=project.id)
    db.refresh(project)
    return project


@router.get("/projects/{project_id}", response_model=ProjectOut)
def get_project(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return svc.get_owned_project(db, user, project_id)


@router.patch("/projects/{project_id}", response_model=ProjectOut)
def update_project(
    project_id: uuid.UUID, body: ProjectPatch, user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    p = svc.get_owned_project(db, user, project_id)
    data = body.model_dump(exclude_none=True)
    for k, v in data.items():
        setattr(p, k, v.strip() if isinstance(v, str) else v)
    db.commit()
    verb = "Archived" if data.get("archived") else "Updated"
    activity(db, user.id, "project_updated", f"{verb} project “{p.name}”", project_id=p.id)
    return p


@router.delete("/projects/{project_id}")
def delete_project(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = svc.get_owned_project(db, user, project_id)
    name = p.name
    get_storage().delete_project(db, p.id)
    db.delete(p)
    db.commit()
    activity(db, user.id, "project_deleted", f"Deleted project “{name}”")
    return {"ok": True}


# ------------------------------------------------------------------------- files

@router.get("/projects/{project_id}/files", response_model=list[FileOut])
def files(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return svc.list_files(db, svc.get_owned_project(db, user, project_id))


@router.get("/projects/{project_id}/file")
def read_file(
    project_id: uuid.UUID, path: str = Query(max_length=255), user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    p = svc.get_owned_project(db, user, project_id)
    f = svc.get_file(db, p, path)
    if not f or f.is_dir:
        raise HTTPException(404, "File not found.")
    data = svc.read_bytes(db, p, f)
    if not svc.is_text(data):
        return {"path": f.path, "binary": True, "size": f.size_bytes, "content": None}
    return {"path": f.path, "binary": False, "size": f.size_bytes, "content": data.decode("utf-8", "replace"), "sha256": f.sha256}


@router.put("/projects/{project_id}/file")
def save_file(project_id: uuid.UUID, body: FileWrite, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = svc.get_owned_project(db, user, project_id)
    f = svc.write_file(db, p, user.id, body.path, body.content.encode())
    return {"ok": True, "path": f.path, "size": f.size_bytes, "sha256": f.sha256}


@router.post("/projects/{project_id}/files", status_code=201)
def create_file(project_id: uuid.UUID, body: FileCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = svc.get_owned_project(db, user, project_id)
    if body.is_dir:
        f = svc.make_dir(db, p, body.path)
    else:
        f = svc.write_file(db, p, user.id, body.path, body.content.encode(), create_only=True)
    return {"ok": True, "path": f.path}


@router.delete("/projects/{project_id}/file")
def delete_file(
    project_id: uuid.UUID, path: str = Query(max_length=255), user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    p = svc.get_owned_project(db, user, project_id)
    n = svc.delete_path(db, p, user.id, path)
    return {"ok": True, "deleted": n}


@router.post("/projects/{project_id}/rename")
def rename_file(project_id: uuid.UUID, body: FileRename, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = svc.get_owned_project(db, user, project_id)
    svc.rename_path(db, p, user.id, body.path, body.new_path)
    return {"ok": True}


@router.get("/projects/{project_id}/search")
def search(
    project_id: uuid.UUID,
    q: str = Query(min_length=1, max_length=200),
    regex: bool = False,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return svc.search(db, svc.get_owned_project(db, user, project_id), q, max_results=200, regex=regex)


@router.post("/projects/{project_id}/upload")
async def upload_archive(
    project_id: uuid.UUID, file: UploadFile = File(...), user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    p = svc.get_owned_project(db, user, project_id)
    limit = usage.get_limits(db)["max_project_mb"] * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, "Archive is too large.")
    name = (file.filename or "").lower()
    if name.endswith(".zip"):
        res = svc.import_zip(db, p, user.id, data)
        activity(db, user.id, "files_modified", f"Uploaded {res.files} files to “{p.name}”", project_id=p.id)
        return {"ok": True, "files": res.files, "skipped": res.skipped}
    # Single file upload
    from app.security.paths import normalize_path

    path = normalize_path(file.filename or "upload.txt")
    ext = "." + path.rsplit(".", 1)[-1].lower() if "." in path else ""
    if ext in svc.BLOCKED_UPLOAD_EXT:
        raise HTTPException(400, "That file type is not allowed.")
    svc.write_file(db, p, user.id, path, data, source="upload")
    return {"ok": True, "files": 1, "skipped": []}


@router.get("/projects/{project_id}/download")
def download(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = svc.get_owned_project(db, user, project_id)
    data = svc.export_zip(db, p)
    safe = "".join(c if c.isalnum() or c in "-_" else "-" for c in p.name)[:60] or "project"
    return Response(
        data, media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{safe}.zip"'}
    )


# ---------------------------------------------------------------- history / activity

@router.get("/projects/{project_id}/history")
def history(
    project_id: uuid.UUID, path: str | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    p = svc.get_owned_project(db, user, project_id)
    stmt = select(FileChange).where(FileChange.project_id == p.id)
    if path:
        stmt = stmt.where(FileChange.path == path)
    rows = db.execute(stmt.order_by(FileChange.created_at.desc()).limit(100)).scalars()
    return [
        {
            "id": str(c.id),
            "action": c.action,
            "path": c.path,
            "new_path": c.new_path,
            "source": c.source,
            "agent_run_id": str(c.agent_run_id) if c.agent_run_id else None,
            "reverted": c.reverted,
            "created_at": c.created_at,
            "before": c.before_text,
            "after": c.after_text,
        }
        for c in rows
    ]


def revert_change(db: Session, p: Project, user: User, ch: FileChange) -> None:
    if ch.reverted:
        raise HTTPException(409, "This change was already reverted.")
    if ch.action in ("create",):
        if svc.get_file(db, p, ch.path):
            svc.delete_path(db, p, user.id, ch.path, source="revert")
    elif ch.action in ("edit", "delete"):
        if ch.before_text is None:
            raise HTTPException(409, "This change cannot be reverted (binary content).")
        svc.write_file(db, p, user.id, ch.path, ch.before_text.encode(), source="revert")
    elif ch.action == "rename" and ch.new_path:
        svc.rename_path(db, p, user.id, ch.new_path, ch.path, source="revert")
    ch.reverted = True
    db.commit()


@router.post("/projects/{project_id}/history/{change_id}/revert")
def revert(project_id: uuid.UUID, change_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = svc.get_owned_project(db, user, project_id)
    ch = db.get(FileChange, change_id)
    if not ch or ch.project_id != p.id:
        raise HTTPException(404, "Change not found.")
    revert_change(db, p, user, ch)
    return {"ok": True}


@router.get("/projects/{project_id}/overview")
def overview(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = svc.get_owned_project(db, user, project_id)
    acts = db.execute(
        select(Notification).where(Notification.project_id == p.id).order_by(Notification.created_at.desc()).limit(20)
    ).scalars()
    runs = db.execute(
        select(AgentRun).where(AgentRun.project_id == p.id).order_by(AgentRun.created_at.desc()).limit(20)
    ).scalars()
    return {
        "project": ProjectOut.model_validate(p),
        "activity": [{"kind": a.kind, "message": a.message, "created_at": a.created_at} for a in acts],
        "agent_runs": [
            {"id": str(r.id), "request": r.request[:200], "state": r.state, "created_at": r.created_at} for r in runs
        ],
    }
