"""Project and file operations shared by the REST API and the AI agent tools.

Every function takes an already-authorized Project. Ownership is checked once in
`get_owned_project`, which every route and agent run goes through.
"""

from __future__ import annotations

import hashlib
import io
import re
import uuid
import zipfile
from dataclasses import dataclass

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import FileChange, Project, ProjectFile, User, utcnow
from app.projects.storage import get_storage
from app.security.paths import normalize_path
from app.services import usage

TEXT_SNIFF = 8000
MAX_ZIP_ENTRIES = 2000
BLOCKED_UPLOAD_EXT = {".exe", ".dll", ".so", ".dylib", ".bat", ".cmd", ".msi", ".scr", ".com", ".jar", ".apk"}


def get_owned_project(db: Session, user: User, project_id: uuid.UUID | str) -> Project:
    try:
        pid = uuid.UUID(str(project_id))
    except ValueError:
        raise HTTPException(404, "Project not found.")
    project = db.get(Project, pid)
    # 404 (not 403) so other users' project ids are not confirmed to exist.
    if not project or project.owner_id != user.id:
        raise HTTPException(404, "Project not found.")
    return project


def is_text(data: bytes) -> bool:
    if b"\x00" in data[:TEXT_SNIFF]:
        return False
    try:
        data[:TEXT_SNIFF].decode("utf-8")
        return True
    except UnicodeDecodeError:
        # A multi-byte char may be cut at the sniff boundary; try a little less.
        try:
            data[: TEXT_SNIFF - 4].decode("utf-8")
            return True
        except UnicodeDecodeError:
            return False


def list_files(db: Session, project: Project) -> list[ProjectFile]:
    return list(
        db.execute(select(ProjectFile).where(ProjectFile.project_id == project.id).order_by(ProjectFile.path)).scalars()
    )


def get_file(db: Session, project: Project, path: str) -> ProjectFile | None:
    path = normalize_path(path)
    return db.execute(
        select(ProjectFile).where(ProjectFile.project_id == project.id, ProjectFile.path == path)
    ).scalar_one_or_none()


def read_bytes(db: Session, project: Project, f: ProjectFile) -> bytes:
    return get_storage().read(db, project.id, f.storage_key)


def read_text(db: Session, project: Project, path: str) -> str:
    f = get_file(db, project, path)
    if not f or f.is_dir:
        raise HTTPException(404, f"File not found: {path}")
    data = read_bytes(db, project, f)
    if not is_text(data):
        raise HTTPException(415, "This is a binary file and cannot be opened as text.")
    return data.decode("utf-8", errors="replace")


def _recompute_size(db: Session, project: Project) -> None:
    total = db.execute(
        select(func.coalesce(func.sum(ProjectFile.size_bytes), 0)).where(ProjectFile.project_id == project.id)
    ).scalar_one()
    project.size_bytes = int(total)


def _check_quota(db: Session, project: Project, user_id: uuid.UUID, added: int, file_size: int) -> None:
    limits = usage.get_limits(db)
    if file_size > limits["max_file_kb"] * 1024:
        raise HTTPException(413, f"Files can be at most {limits['max_file_kb']} KB.")
    if project.size_bytes + added > limits["max_project_mb"] * 1024 * 1024:
        raise HTTPException(413, f"Projects can be at most {limits['max_project_mb']} MB.")
    # Storage counts against the project owner, also when a collaborator writes.
    if usage.storage_used(db, project.owner_id) + added > limits["storage_mb"] * 1024 * 1024:
        raise HTTPException(413, f"Your storage limit of {limits['storage_mb']} MB is reached.")


def _ensure_parents(db: Session, project: Project, path: str) -> None:
    parts = path.split("/")[:-1]
    for i in range(1, len(parts) + 1):
        d = "/".join(parts[:i])
        existing = db.execute(
            select(ProjectFile).where(ProjectFile.project_id == project.id, ProjectFile.path == d)
        ).scalar_one_or_none()
        if existing is None:
            db.add(ProjectFile(project_id=project.id, path=d, is_dir=True))
        elif not existing.is_dir:
            raise HTTPException(409, f"'{d}' is a file, not a folder.")
    db.flush()


def _history(
    db: Session,
    project: Project,
    user_id: uuid.UUID | None,
    action: str,
    path: str,
    before: str | None,
    after: str | None,
    source: str,
    agent_run_id: uuid.UUID | None = None,
    new_path: str | None = None,
) -> FileChange:
    ch = FileChange(
        project_id=project.id,
        user_id=user_id,
        action=action,
        path=path,
        new_path=new_path,
        before_text=before,
        after_text=after,
        source=source,
        agent_run_id=agent_run_id,
    )
    db.add(ch)
    return ch


def write_file(
    db: Session,
    project: Project,
    user_id: uuid.UUID,
    path: str,
    data: bytes,
    source: str = "user",
    agent_run_id: uuid.UUID | None = None,
    create_only: bool = False,
    record_history: bool = True,
) -> ProjectFile:
    path = normalize_path(path)
    st = get_storage()
    f = get_file(db, project, path)
    if f and f.is_dir:
        raise HTTPException(409, f"'{path}' is a folder.")
    if f and create_only:
        raise HTTPException(409, f"'{path}' already exists.")
    old_size = f.size_bytes if f else 0
    _check_quota(db, project, user_id, len(data) - old_size, len(data))
    before = None
    if f:
        old = st.read(db, project.id, f.storage_key)
        before = old.decode("utf-8", "replace") if is_text(old) else None
        if old == data:
            return f
    else:
        _ensure_parents(db, project, path)
    key = st.write(db, project.id, data)
    old_key = f.storage_key if f else None
    if f is None:
        f = ProjectFile(project_id=project.id, path=path)
        db.add(f)
    f.storage_key = key
    f.size_bytes = len(data)
    f.sha256 = hashlib.sha256(data).hexdigest()
    if record_history and (is_text(data) or before is not None):
        after = data.decode("utf-8", "replace") if is_text(data) else None
        _history(db, project, user_id, "edit" if old_key else "create", path, before, after, source, agent_run_id)
    db.flush()
    if old_key:
        st.delete(db, project.id, old_key)
    _recompute_size(db, project)
    project.updated_at = utcnow()
    db.commit()
    db.refresh(f)
    return f


def make_dir(db: Session, project: Project, path: str) -> ProjectFile:
    path = normalize_path(path)
    f = get_file(db, project, path)
    if f:
        if f.is_dir:
            return f
        raise HTTPException(409, f"'{path}' already exists as a file.")
    _ensure_parents(db, project, path + "/x")
    db.commit()
    return get_file(db, project, path)


def _children(db: Session, project: Project, path: str) -> list[ProjectFile]:
    like = path.replace("%", r"\%").replace("_", r"\_") + "/%"
    return list(
        db.execute(
            select(ProjectFile).where(ProjectFile.project_id == project.id, ProjectFile.path.like(like, escape="\\"))
        ).scalars()
    )


def delete_path(
    db: Session, project: Project, user_id: uuid.UUID, path: str, source: str = "user", agent_run_id=None
) -> int:
    path = normalize_path(path)
    f = get_file(db, project, path)
    if not f:
        raise HTTPException(404, f"Not found: {path}")
    targets = [f] + (_children(db, project, path) if f.is_dir else [])
    st = get_storage()
    for t in targets:
        if not t.is_dir:
            data = st.read(db, project.id, t.storage_key)
            _history(
                db, project, user_id, "delete", t.path,
                data.decode("utf-8", "replace") if is_text(data) else None, None, source, agent_run_id,
            )
            st.delete(db, project.id, t.storage_key)
        db.delete(t)
    db.flush()
    _recompute_size(db, project)
    project.updated_at = utcnow()
    db.commit()
    return len(targets)


def rename_path(
    db: Session, project: Project, user_id: uuid.UUID, path: str, new_path: str, source: str = "user", agent_run_id=None
) -> None:
    path, new_path = normalize_path(path), normalize_path(new_path)
    if path == new_path:
        return
    if new_path.startswith(path + "/"):
        raise HTTPException(400, "A folder cannot be moved inside itself.")
    f = get_file(db, project, path)
    if not f:
        raise HTTPException(404, f"Not found: {path}")
    if get_file(db, project, new_path):
        raise HTTPException(409, f"'{new_path}' already exists.")
    _ensure_parents(db, project, new_path)
    moving = [f] + (_children(db, project, path) if f.is_dir else [])
    for m in moving:
        m.path = new_path + m.path[len(path):]
    _history(db, project, user_id, "rename", path, None, None, source, agent_run_id, new_path=new_path)
    project.updated_at = utcnow()
    db.commit()


def search(db: Session, project: Project, query: str, max_results: int = 50, regex: bool = False) -> list[dict]:
    if not query:
        return []
    try:
        pat = re.compile(query if regex else re.escape(query), re.IGNORECASE)
    except re.error as e:
        raise HTTPException(400, f"Invalid search pattern: {e}")
    results: list[dict] = []
    for f in list_files(db, project):
        if f.is_dir or f.size_bytes > 512 * 1024:
            continue
        data = read_bytes(db, project, f)
        if not is_text(data):
            continue
        for i, line in enumerate(data.decode("utf-8", "replace").splitlines(), 1):
            if pat.search(line):
                results.append({"path": f.path, "line": i, "text": line.strip()[:240]})
                if len(results) >= max_results:
                    return results
    return results


def export_zip(db: Session, project: Project) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for f in list_files(db, project):
            if not f.is_dir:
                z.writestr(f.path, read_bytes(db, project, f))
    return buf.getvalue()


@dataclass
class ImportResult:
    files: int
    skipped: list[str]


def import_zip(db: Session, project: Project, user_id: uuid.UUID, data: bytes, source: str = "upload") -> ImportResult:
    """Import a zip archive with zip-bomb, traversal, symlink and file-type protection."""
    limits = usage.get_limits(db)
    max_total = limits["max_project_mb"] * 1024 * 1024
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise HTTPException(400, "That file is not a valid .zip archive.")
    infos = [i for i in z.infolist() if not i.is_dir()]
    if len(infos) > MAX_ZIP_ENTRIES:
        raise HTTPException(413, f"Archives can contain at most {MAX_ZIP_ENTRIES} files.")
    if sum(i.file_size for i in infos) > max_total:
        raise HTTPException(413, "The archive is too large once unpacked.")
    # Strip a single shared top-level folder (common for GitHub downloads).
    names = [i.filename for i in infos]
    prefix = ""
    tops = {n.split("/", 1)[0] for n in names}
    if len(tops) == 1 and all("/" in n for n in names):
        prefix = next(iter(tops)) + "/"
    count, skipped = 0, []
    for info in infos:
        name = info.filename[len(prefix):] if prefix else info.filename
        mode = (info.external_attr >> 16) & 0o170000
        if mode == 0o120000:  # symlink
            skipped.append(f"{name} (symlink)")
            continue
        if any(part in {"node_modules", "__pycache__", ".git", ".venv"} for part in name.split("/")):
            continue
        ext = "." + name.rsplit(".", 1)[-1].lower() if "." in name else ""
        if ext in BLOCKED_UPLOAD_EXT:
            skipped.append(f"{name} (blocked file type)")
            continue
        try:
            safe = normalize_path(name)
        except HTTPException:
            skipped.append(f"{name} (unsafe path)")
            continue
        if info.file_size > limits["max_file_kb"] * 1024:
            skipped.append(f"{name} (too large)")
            continue
        with z.open(info) as fh:
            content = fh.read(limits["max_file_kb"] * 1024 + 1)
        if len(content) > limits["max_file_kb"] * 1024:  # header lied about size
            skipped.append(f"{name} (too large)")
            continue
        write_file(db, project, user_id, safe, content, source=source)
        count += 1
    return ImportResult(files=count, skipped=skipped)


def file_tree_text(db: Session, project: Project, limit: int = 400) -> str:
    lines = []
    for f in list_files(db, project)[:limit]:
        lines.append(f"{f.path}/" if f.is_dir else f"{f.path} ({f.size_bytes} B)")
    return "\n".join(lines) or "(empty project)"
