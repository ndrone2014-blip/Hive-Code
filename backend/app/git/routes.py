"""Git API: real git operations on a project (see app.git.service for how it works).

Permissions: viewers can read status/log/diffs; editors can stage, commit, branch, merge
and revert; only the project owner can change the remote, push or pull, and push/pull
require an explicit ``confirm: true`` from the user (approval before publishing).
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user, require_verified
from app.database.session import get_db
from app.git import github
from app.git.service import (
    GITHUB_URL_RE,
    GitWorkspace,
    check_branch,
    check_ref,
    check_remote_url,
    git_available,
    snapshot_before,
)
from app.models import GitRepo, Project, User
from app.projects.access import get_project
from app.projects.service import MAX_ZIP_ENTRIES
from app.security.paths import normalize_path
from app.services import usage
from app.services.events import activity, audit

router = APIRouter(prefix="/api/projects", tags=["git"])


def _paths(paths: list[str]) -> list[str]:
    return [normalize_path(p) for p in paths]


def _token_if_github(db: Session, user: User, url: str | None) -> str | None:
    if url and GITHUB_URL_RE.match(url):
        return github.token_for(db, user)
    return None


def _report(rep) -> dict:
    return {"written": rep.written, "deleted": rep.deleted, "skipped": rep.skipped}


@router.get("/{project_id}/git/status")
def status(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    if not git_available():
        return {"initialized": False, "available": False}
    if db.get(GitRepo, p.id) is None:
        return {"initialized": False, "available": True}
    with GitWorkspace(db, p, user) as g:
        return {**g.status(), "available": True}


@router.post("/{project_id}/git/init")
def init(project_id: uuid.UUID, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="editor")
    if db.get(GitRepo, p.id) is not None:
        raise HTTPException(409, "This project already has a Git repository.")
    with GitWorkspace(db, p, user, require_repo=False) as g:
        g.init_repo()
        g.save()
        st = g.status()
    activity(db, user.id, "git", f"Initialized Git in “{p.name}”", project_id=p.id)
    return st


class PathsIn(BaseModel):
    paths: list[str] = Field(default_factory=list, max_length=2000)
    all: bool = False


@router.post("/{project_id}/git/stage")
def stage(project_id: uuid.UUID, body: PathsIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="editor")
    with GitWorkspace(db, p, user) as g:
        if body.all:
            g.run("add", "-A")
        elif body.paths:
            g.run("add", "-A", "--", *_paths(body.paths))
        g.save()
        return g.status()


@router.post("/{project_id}/git/unstage")
def unstage(project_id: uuid.UUID, body: PathsIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="editor")
    with GitWorkspace(db, p, user) as g:
        targets = ["--", *_paths(body.paths)] if body.paths and not body.all else []
        if g.has_commits():
            g.run("reset", "-q", "HEAD", *targets)
        else:
            g.run("rm", "-r", "-q", "--cached", *(targets or ["--", "."]), check=False)
        g.save()
        return g.status()


@router.post("/{project_id}/git/discard")
def discard(project_id: uuid.UUID, body: PathsIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    """Throw away working-tree changes to tracked files (a snapshot is taken first)."""
    p = get_project(db, user, project_id, need="editor")
    if not body.paths:
        raise HTTPException(400, "Choose the files to discard.")
    snapshot_before(db, p, user, "discard")
    with GitWorkspace(db, p, user) as g:
        if not g.has_commits():
            raise HTTPException(409, "There is no commit to restore from yet.")
        g.run("checkout", "HEAD", "--", *_paths(body.paths))
        rep = g.sync_back()
        g.save()
        return {**g.status(), "sync": _report(rep)}


class CommitIn(BaseModel):
    message: str = Field(default="", max_length=5000)
    all: bool = False


@router.post("/{project_id}/git/commit")
def commit(project_id: uuid.UUID, body: CommitIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="editor")
    with GitWorkspace(db, p, user) as g:
        if body.all:
            g.run("add", "-A")
        if g.conflicted_paths():
            raise HTTPException(409, "Resolve and stage the conflicted files before committing.")
        msg = body.message.strip()
        if msg:
            g.run("commit", "-q", "-F", "-", stdin=msg)
        elif g.merging():
            g.run("commit", "-q", "--no-edit")
        else:
            raise HTTPException(400, "Write a commit message.")
        g.save()
        head = g.log(limit=1)[0]
    activity(db, user.id, "git", f"Committed “{head['subject'][:80]}” in “{p.name}”", project_id=p.id)
    return {"commit": head}


@router.get("/{project_id}/git/log")
def log(project_id: uuid.UUID, ref: str | None = None, path: str | None = None, limit: int = Query(50, ge=1, le=500),
        user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    with GitWorkspace(db, p, user) as g:
        return {"commits": g.log(ref, limit, path)}


@router.get("/{project_id}/git/diff")
def diff(project_id: uuid.UUID, path: str | None = None, staged: bool = False,
         user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    with GitWorkspace(db, p, user) as g:
        args = ["diff", "--no-color", "--no-ext-diff"]
        if staged:
            args.append("--cached")
        if path:
            path = normalize_path(path)
            args += ["--", path]
        out = g.run(*args).out
        if path and not out and not staged:
            # Untracked file: show it as an all-new file.
            tracked = g.run("ls-files", "--error-unmatch", "--", path, check=False).ok
            if not tracked:
                out = g.run("diff", "--no-color", "--no-index", "--", "/dev/null", path, check=False).out
        return {"diff": out}


@router.get("/{project_id}/git/show/{sha}")
def show(project_id: uuid.UUID, sha: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    with GitWorkspace(db, p, user) as g:
        ref = check_ref(sha)
        meta = g.log(ref, 1)
        if not meta:
            raise HTTPException(404, "Commit not found.")
        stat = g.run("show", "--no-color", "--format=", "--numstat", ref).out
        files = []
        for line in stat.splitlines():
            parts = line.split("\t")
            if len(parts) == 3:
                files.append({"path": parts[2], "added": None if parts[0] == "-" else int(parts[0]),
                              "removed": None if parts[1] == "-" else int(parts[1])})
        body = g.run("show", "--no-color", "--format=%B", "-s", ref).out
        patch = g.run("show", "--no-color", "--format=", "--no-ext-diff", ref).out
        return {"commit": meta[0], "message": body.strip(), "files": files, "diff": patch}


@router.get("/{project_id}/git/compare")
def compare(project_id: uuid.UUID, a: str, b: str, path: str | None = None,
            user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    with GitWorkspace(db, p, user) as g:
        args = ["diff", "--no-color", "--no-ext-diff", check_ref(a), check_ref(b)]
        if path:
            args += ["--", normalize_path(path)]
        out = g.run(*args).out
        names = g.run("diff", "--name-status", check_ref(a), check_ref(b)).out
        return {"diff": out, "files": [ln.split("\t", 1) for ln in names.splitlines() if "\t" in ln]}


@router.get("/{project_id}/git/file")
def file_at(project_id: uuid.UUID, path: str, ref: str = "HEAD",
            user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """A file's content at a commit (used by the side-by-side diff against HEAD)."""
    p = get_project(db, user, project_id)
    with GitWorkspace(db, p, user) as g:
        r = g.run("show", f"{check_ref(ref)}:{normalize_path(path)}", check=False)
        if not r.ok:
            return {"exists": False, "content": ""}
        return {"exists": True, "content": r.out}


@router.get("/{project_id}/git/branches")
def branches(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    with GitWorkspace(db, p, user) as g:
        return g.branches()


class BranchIn(BaseModel):
    name: str
    start: str | None = None
    checkout: bool = True


@router.post("/{project_id}/git/branches")
def create_branch(project_id: uuid.UUID, body: BranchIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="editor")
    name = check_branch(body.name)
    with GitWorkspace(db, p, user) as g:
        if not g.has_commits():
            raise HTTPException(409, "Make a first commit before creating branches.")
        if body.checkout:
            args = ["checkout", "-q", "-b", name] + ([check_ref(body.start)] if body.start else [])
        else:
            args = ["branch", name] + ([check_ref(body.start)] if body.start else [])
        g.run(*args)
        rep = g.sync_back()
        g.save()
        return {**g.branches(), "sync": _report(rep)}


class CheckoutIn(BaseModel):
    branch: str


@router.post("/{project_id}/git/checkout")
def checkout(project_id: uuid.UUID, body: CheckoutIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="editor")
    name = check_branch(body.branch)
    snapshot_before(db, p, user, f"checkout {name}")
    with GitWorkspace(db, p, user) as g:
        local = {b["name"] for b in g.branches()["local"]}
        if name in local:
            g.run("checkout", "-q", name)
        else:
            g.run("checkout", "-q", "--track", f"origin/{name}" if not name.startswith("origin/") else name)
        rep = g.sync_back()
        g.save()
        return {**g.status(), "sync": _report(rep)}


@router.delete("/{project_id}/git/branches/{name:path}")
def delete_branch(project_id: uuid.UUID, name: str, force: bool = False,
                  user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="editor")
    name = check_branch(name)
    with GitWorkspace(db, p, user) as g:
        if g.current_branch() == name:
            raise HTTPException(409, "You can't delete the branch you are on. Switch branches first.")
        g.run("branch", "-D" if force else "-d", name)
        g.save()
        return g.branches()


class MergeIn(BaseModel):
    branch: str


@router.post("/{project_id}/git/merge")
def merge(project_id: uuid.UUID, body: MergeIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="editor")
    ref = check_ref(body.branch)
    snapshot_before(db, p, user, f"merge {ref}")
    with GitWorkspace(db, p, user) as g:
        if g.merging():
            raise HTTPException(409, "A merge is already in progress. Finish or abort it first.")
        r = g.run("merge", "--no-edit", "--no-ff", ref, check=False)
        conflicts = g.conflicted_paths()
        if not r.ok and not conflicts:
            raise HTTPException(400, f"Merge failed: {r.text[-1500:]}")
        rep = g.sync_back()
        g.save()
        st = g.status()
    return {**st, "merged": r.ok, "conflicts": conflicts, "output": r.text, "sync": _report(rep)}


@router.post("/{project_id}/git/merge/abort")
def merge_abort(project_id: uuid.UUID, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="editor")
    with GitWorkspace(db, p, user) as g:
        if not g.merging():
            raise HTTPException(409, "No merge is in progress.")
        g.run("merge", "--abort")
        rep = g.sync_back()
        g.save()
        return {**g.status(), "sync": _report(rep)}


class RevertIn(BaseModel):
    sha: str


@router.post("/{project_id}/git/revert")
def revert(project_id: uuid.UUID, body: RevertIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="editor")
    ref = check_ref(body.sha)
    snapshot_before(db, p, user, f"revert {ref[:10]}")
    with GitWorkspace(db, p, user) as g:
        r = g.run("revert", "--no-edit", ref, check=False)
        if not r.ok:
            g.run("revert", "--abort", check=False)
            raise HTTPException(409, f"That commit can't be reverted automatically: {r.text[-800:]}")
        rep = g.sync_back()
        g.save()
        return {**g.status(), "sync": _report(rep)}


class RemoteIn(BaseModel):
    url: str = Field(default="", max_length=500)


@router.put("/{project_id}/git/remote")
def set_remote(project_id: uuid.UUID, body: RemoteIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="owner")
    with GitWorkspace(db, p, user) as g:
        g.run("remote", "remove", "origin", check=False)
        url = ""
        if body.url.strip():
            url = check_remote_url(body.url)
            g.run("remote", "add", "origin", url)
        g.save(remote_url=url)
    audit(db, "git", "remote_set", actor_id=user.id, target=str(p.id), detail={"url": url})
    return {"remote_url": url or None}


class SyncIn(BaseModel):
    confirm: bool = False
    branch: str | None = None


def _remote_token(db: Session, user: User, g: GitWorkspace) -> None:
    url = g.row.remote_url if g.row else None
    if not url:
        raise HTTPException(409, "Set a GitHub remote first.")
    g.token = _token_if_github(db, user, url)
    if GITHUB_URL_RE.match(url) and not g.token:
        raise HTTPException(409, "Connect your GitHub account first (Settings → GitHub).")


@router.post("/{project_id}/git/push")
def push(project_id: uuid.UUID, body: SyncIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="owner")
    if not body.confirm:
        raise HTTPException(428, "Pushing publishes your commits. Confirm the push to continue.")
    with GitWorkspace(db, p, user) as g:
        _remote_token(db, user, g)
        branch = check_branch(body.branch) if body.branch else g.current_branch()
        if not branch or not g.has_commits():
            raise HTTPException(409, "Commit something before pushing.")
        r = g.run("push", "-u", "origin", f"HEAD:refs/heads/{branch}", check=False, timeout=120)
        if not r.ok:
            raise HTTPException(400, f"Push was rejected: {r.text[-1200:]}")
        g.save()
        st = g.status()
    audit(db, "git", "push", actor_id=user.id, target=str(p.id), detail={"branch": branch})
    activity(db, user.id, "git", f"Pushed {branch} of “{p.name}”", project_id=p.id)
    return {**st, "output": r.text}


@router.post("/{project_id}/git/pull")
def pull(project_id: uuid.UUID, body: SyncIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="owner")
    if not body.confirm:
        raise HTTPException(428, "Pulling changes your files. Confirm the pull to continue.")
    snapshot_before(db, p, user, "pull")
    with GitWorkspace(db, p, user) as g:
        _remote_token(db, user, g)
        branch = check_branch(body.branch) if body.branch else g.current_branch()
        r = g.run("pull", "--no-rebase", "--no-edit", "origin", branch or "main", check=False, timeout=120)
        conflicts = g.conflicted_paths()
        if not r.ok and not conflicts:
            raise HTTPException(400, f"Pull failed: {r.text[-1200:]}")
        rep = g.sync_back()
        g.save()
        st = g.status()
    activity(db, user.id, "git", f"Pulled into “{p.name}”", project_id=p.id)
    return {**st, "conflicts": conflicts, "output": r.text, "sync": _report(rep)}


@router.post("/{project_id}/git/fetch")
def fetch(project_id: uuid.UUID, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="owner")
    with GitWorkspace(db, p, user) as g:
        _remote_token(db, user, g)
        g.run("fetch", "--prune", "origin", timeout=120)
        g.save()
        return g.status()


# ------------------------------------------------------------------- import a repository
class ImportIn(BaseModel):
    url: str = Field(max_length=500)
    branch: str | None = None
    name: str | None = Field(default=None, max_length=120)


@router.post("/import/git", status_code=201)
def import_repo(body: ImportIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    url = check_remote_url(body.url)
    limits = usage.get_limits(db)
    count = db.execute(select(func.count()).select_from(Project).where(Project.owner_id == user.id)).scalar_one()
    if count >= limits["max_projects"]:
        raise HTTPException(403, f"You can have at most {limits['max_projects']} projects.")
    m = GITHUB_URL_RE.match(url)
    name = (body.name or (m.group(2) if m else url.rstrip("/").rsplit("/", 1)[-1].removesuffix(".git")) or "Imported repo")[:120]
    p = Project(owner_id=user.id, name=name, description=f"Imported from {url}", language="other")
    db.add(p)
    db.commit()
    try:
        with GitWorkspace(db, p, user, require_repo=False, token=_token_if_github(db, user, url)) as g:
            g.init_repo()
            g.run("remote", "add", "origin", url)
            branch = check_branch(body.branch) if body.branch else None
            if not branch:
                head = g.run("ls-remote", "--symref", "origin", "HEAD", timeout=60).out
                for line in head.splitlines():
                    if line.startswith("ref: refs/heads/"):
                        branch = line.split()[1][len("refs/heads/"):]
                branch = branch or "main"
            g.run("fetch", "--no-tags", "origin", f"+refs/heads/{branch}:refs/remotes/origin/{branch}", timeout=180)
            files = [x for x in g.run("ls-tree", "-r", "--name-only", "-z", f"origin/{branch}").out.split("\0") if x]
            if len(files) > MAX_ZIP_ENTRIES:
                raise HTTPException(413, f"That repository has {len(files)} files; the limit is {MAX_ZIP_ENTRIES}.")
            g.run("checkout", "-q", "-B", branch, "--track", f"origin/{branch}")
            rep = g.sync_back(source="import")
            g.save(remote_url=url)
    except HTTPException:
        db.delete(p)
        db.commit()
        raise
    activity(db, user.id, "git", f"Imported {url} into “{p.name}”", project_id=p.id)
    return {"project_id": str(p.id), "name": p.name, "branch": branch, "files": len(rep.written), "skipped": rep.skipped}
