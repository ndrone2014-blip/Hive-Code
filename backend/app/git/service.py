"""Real Git for Hive Code projects, using the git command-line tool.

How it works
------------
A project's files live in the database/storage layer, not on a disk that git can see.
For every Git operation we:

1. take a per-project lock,
2. unpack the project's stored ``.git`` directory (a gzipped tarball in ``git_repos``)
   into a private temp folder,
3. write the project's current files into a separate temp work tree,
4. run the real ``git`` binary with ``--git-dir``/``--work-tree`` and a hardened config,
5. copy any files git changed back into the project (recorded in file history with
   source ``git``, so they can be reverted), and
6. pack the ``.git`` directory back into the database.

Hardening: hooks are disabled (``core.hooksPath=/dev/null``), no system/global config is
read, fsmonitor and symlinks are off, only the https protocol is allowed (plus
``file`` when ``GIT_ALLOW_LOCAL_REMOTES`` is on for tests), and credentials are passed
through ``GIT_CONFIG_*`` environment variables, never on the command line or in the
stored repository. Every path that comes back from git goes through the same path
validation as user uploads.
"""

from __future__ import annotations

import base64
import io
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
import threading
import uuid
from collections import defaultdict
from dataclasses import dataclass, field

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import GitRepo, Project, User, utcnow
from app.projects import service as projects
from app.security.paths import normalize_path

MAX_REPO_BYTES = 80 * 1024 * 1024  # packed .git tarball
MAX_OUTPUT = 400_000
GIT_TIMEOUT = 90
BRANCH_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/\-]{0,99}$")
SHA_RE = re.compile(r"^[0-9a-fA-F]{4,40}$")
REF_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/\-~^]{0,120}$")
GITHUB_URL_RE = re.compile(r"^https://github\.com/([A-Za-z0-9-]{1,39})/([A-Za-z0-9._-]{1,100}?)(?:\.git)?/?$")

_locks: dict[str, threading.Lock] = defaultdict(threading.Lock)
_locks_guard = threading.Lock()


def git_available() -> bool:
    return shutil.which("git") is not None


def _lock_for(project_id) -> threading.Lock:
    with _locks_guard:
        return _locks[str(project_id)]


def check_branch(name: str) -> str:
    name = (name or "").strip()
    if not BRANCH_RE.match(name) or ".." in name or name.endswith((".lock", "/", ".")) or "//" in name or "@{" in name:
        raise HTTPException(400, "That is not a valid branch name.")
    return name


def check_ref(ref: str) -> str:
    ref = (ref or "").strip()
    if not REF_RE.match(ref) or ".." in ref or "@{" in ref:
        raise HTTPException(400, "That is not a valid commit or branch reference.")
    return ref


def check_remote_url(url: str) -> str:
    url = (url or "").strip()
    if GITHUB_URL_RE.match(url):
        return url
    if get_settings().git_allow_local_remotes and url.startswith("file:///"):
        return url
    raise HTTPException(400, "Only GitHub repositories (https://github.com/owner/repo) can be used as a remote.")


@dataclass
class GitResult:
    code: int
    out: str
    err: str

    @property
    def ok(self) -> bool:
        return self.code == 0

    @property
    def text(self) -> str:
        return (self.out + ("\n" if self.out and self.err else "") + self.err).strip()


@dataclass
class SyncReport:
    written: list[str] = field(default_factory=list)
    deleted: list[str] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)


class GitWorkspace:
    """Context manager giving temporary, isolated access to a project's real git repository."""

    def __init__(self, db: Session, project: Project, user: User | None, *, require_repo: bool = True, token: str | None = None):
        self.db, self.project, self.user = db, project, user
        self.require_repo = require_repo
        self.token = token
        self.row: GitRepo | None = None
        self.tmp = ""
        self.gitdir = ""
        self.work = ""
        self.original: dict[str, bytes] = {}

    # ------------------------------------------------------------------ lifecycle
    def __enter__(self) -> "GitWorkspace":
        if not git_available():
            raise HTTPException(503, "Git is not installed on this server.")
        self._lock = _lock_for(self.project.id)
        if not self._lock.acquire(timeout=30):
            raise HTTPException(409, "Another Git operation is running on this project. Try again in a moment.")
        try:
            self.row = self.db.get(GitRepo, self.project.id)
            if self.require_repo and self.row is None:
                raise HTTPException(409, "This project is not a Git repository yet. Initialize Git first.")
            self.tmp = tempfile.mkdtemp(prefix="hive-git-")
            os.chmod(self.tmp, 0o700)
            self.gitdir = os.path.join(self.tmp, "repo.git")
            self.work = os.path.join(self.tmp, "work")
            os.makedirs(self.work)
            if self.row is not None:
                _safe_untar(self.row.data, self.gitdir)
            for f in projects.list_files(self.db, self.project):
                if f.is_dir:
                    os.makedirs(os.path.join(self.work, f.path), exist_ok=True)
                    continue
                data = projects.read_bytes(self.db, self.project, f)
                self.original[f.path] = data
                dest = os.path.join(self.work, f.path)
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                with open(dest, "wb") as fh:
                    fh.write(data)
        except BaseException:
            self._cleanup()
            raise
        return self

    def __exit__(self, *exc) -> None:
        self._cleanup()

    def _cleanup(self) -> None:
        if self.tmp:
            shutil.rmtree(self.tmp, ignore_errors=True)
        try:
            self._lock.release()
        except (RuntimeError, AttributeError):
            pass

    # ------------------------------------------------------------------ running git
    def _env(self) -> dict[str, str]:
        env = {
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "HOME": self.tmp,
            "LANG": "C.UTF-8",
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": "/dev/null",
            "GIT_TERMINAL_PROMPT": "0",
            "GIT_ASKPASS": "/bin/false",
            "SSH_ASKPASS": "/bin/false",
            "GIT_EDITOR": "true",
            "GIT_PAGER": "cat",
        }
        if self.token:
            basic = base64.b64encode(f"x-access-token:{self.token}".encode()).decode()
            env.update({
                "GIT_CONFIG_COUNT": "1",
                "GIT_CONFIG_KEY_0": "http.https://github.com/.extraheader",
                "GIT_CONFIG_VALUE_0": f"AUTHORIZATION: basic {basic}",
            })
        return env

    def _base(self) -> list[str]:
        cfg = [
            "core.hooksPath=/dev/null",
            "core.fsmonitor=false",
            "core.symlinks=false",
            "core.autocrlf=false",
            "core.checkStat=minimal",
            "core.trustctime=false",
            "core.quotePath=false",
            "core.pager=cat",
            "core.sshCommand=false",
            "credential.helper=",
            "protocol.allow=never",
            "protocol.https.allow=always",
            "submodule.recurse=false",
            "advice.detachedHead=false",
            "init.defaultBranch=main",
            "color.ui=false",
            "safe.directory=*",
        ]
        if get_settings().git_allow_local_remotes:
            cfg.append("protocol.file.allow=always")
        if self.user is not None:
            cfg += [f"user.name={(self.user.name or self.user.email.split('@')[0])[:80]}", f"user.email={self.user.email}"]
        args = ["git"]
        for c in cfg:
            args += ["-c", c]
        return args + ["--git-dir", self.gitdir, "--work-tree", self.work]

    def run(self, *args: str, check: bool = True, timeout: int = GIT_TIMEOUT, stdin: str | None = None) -> GitResult:
        try:
            p = subprocess.run(
                self._base() + list(args), cwd=self.work, env=self._env(), capture_output=True,
                timeout=timeout, input=stdin.encode() if stdin is not None else None,
            )
        except subprocess.TimeoutExpired:
            raise HTTPException(504, "Git took too long and was stopped.")
        res = GitResult(p.returncode, self._clean(p.stdout), self._clean(p.stderr))
        if check and not res.ok:
            raise HTTPException(400, f"git {args[0]} failed: {res.text[-1500:] or 'unknown error'}")
        return res

    def _clean(self, raw: bytes) -> str:
        text = raw[:MAX_OUTPUT].decode("utf-8", "replace")
        if len(raw) > MAX_OUTPUT:
            text += "\n… output truncated …"
        # Never echo credentials or our temp paths back to users.
        if self.token:
            text = text.replace(self.token, "****")
        if self.tmp:
            text = text.replace(self.work + "/", "").replace(self.work, ".").replace(self.gitdir, ".git")
        return text

    # ------------------------------------------------------------------ results
    def sync_back(self, source: str = "git") -> SyncReport:
        """Copy the work tree back into the project: changed/new files are written, removed files deleted."""
        rep = SyncReport()
        uid = self.user.id if self.user else self.project.owner_id
        current: dict[str, bytes] = {}
        for root, dirs, files in os.walk(self.work, followlinks=False):
            dirs[:] = [d for d in dirs if d != ".git" and not os.path.islink(os.path.join(root, d))]
            for name in files:
                full = os.path.join(root, name)
                rel = os.path.relpath(full, self.work).replace(os.sep, "/")
                if os.path.islink(full):
                    rep.skipped.append(f"{rel} (symlink)")
                    continue
                try:
                    safe = normalize_path(rel)
                except HTTPException:
                    rep.skipped.append(f"{rel} (unsupported path)")
                    continue
                with open(full, "rb") as fh:
                    current[safe] = fh.read()
        for path, data in sorted(current.items()):
            if self.original.get(path) == data:
                continue
            try:
                projects.write_file(self.db, self.project, uid, path, data, source=source)
                rep.written.append(path)
            except HTTPException as e:
                rep.skipped.append(f"{path} ({e.detail})")
        for path in sorted(set(self.original) - set(current), key=len, reverse=True):
            if projects.get_file(self.db, self.project, path):
                projects.delete_path(self.db, self.project, uid, path, source=source)
                rep.deleted.append(path)
        self.original = current
        return rep

    def save(self, remote_url: str | None = None) -> None:
        data = _tar_dir(self.gitdir)
        if len(data) > MAX_REPO_BYTES:
            raise HTTPException(413, f"The Git history is larger than {MAX_REPO_BYTES // (1024 * 1024)} MB.")
        if self.row is None:
            self.row = GitRepo(project_id=self.project.id, data=data, size_bytes=len(data))
            self.db.add(self.row)
        else:
            self.row.data = data
            self.row.size_bytes = len(data)
            self.row.updated_at = utcnow()
        if remote_url is not None:
            self.row.remote_url = remote_url or None
        self.db.commit()

    def init_repo(self) -> None:
        self.run("init", "-q")
        # The temp work tree path changes every time; never store it in the repo config.
        self.run("config", "--unset", "core.worktree", check=False)
        self.run("config", "core.bare", "false")

    # ------------------------------------------------------------------ queries
    def has_commits(self) -> bool:
        return self.run("rev-parse", "--verify", "-q", "HEAD", check=False).ok

    def current_branch(self) -> str | None:
        r = self.run("symbolic-ref", "--short", "-q", "HEAD", check=False)
        return r.out.strip() or None

    def merging(self) -> bool:
        return os.path.exists(os.path.join(self.gitdir, "MERGE_HEAD"))

    def status(self) -> dict:
        r = self.run("status", "--porcelain=v1", "-z", "-b", "--untracked-files=all")
        entries = r.out.split("\0")
        head = entries[0] if entries and entries[0].startswith("## ") else ""
        files = []
        i = 1 if head else 0
        while i < len(entries):
            e = entries[i]
            i += 1
            if len(e) < 4:
                continue
            x, y, path = e[0], e[1], e[3:]
            orig = None
            if x in "RC":
                orig = entries[i] if i < len(entries) else None
                i += 1
            conflicted = (x, y) in {("U", "U"), ("A", "A"), ("D", "D"), ("U", "A"), ("A", "U"), ("U", "D"), ("D", "U")}
            files.append({
                "path": path,
                "orig_path": orig,
                "index": x,
                "worktree": y,
                "staged": x not in (" ", "?") and not conflicted,
                "unstaged": y not in (" ",) and x != "?" and not conflicted,
                "untracked": x == "?",
                "conflicted": conflicted,
            })
        ahead = behind = 0
        upstream = None
        m = re.match(r"## (?:No commits yet on )?([^.\s]+)(?:\.\.\.(\S+))?(?: \[(.*)\])?", head)
        if m:
            upstream = m.group(2)
            for part in (m.group(3) or "").split(","):
                part = part.strip()
                if part.startswith("ahead "):
                    ahead = int(part[6:])
                elif part.startswith("behind "):
                    behind = int(part[7:])
        return {
            "initialized": True,
            "branch": self.current_branch(),
            "has_commits": self.has_commits(),
            "upstream": upstream,
            "ahead": ahead,
            "behind": behind,
            "merging": self.merging(),
            "files": files,
            "remote_url": self.row.remote_url if self.row else None,
        }

    def log(self, ref: str | None = None, limit: int = 50, path: str | None = None) -> list[dict]:
        if not self.has_commits():
            return []
        fmt = "%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%P%x1f%s%x1e"
        args = ["log", f"--format={fmt}", f"-n{max(1, min(limit, 500))}"]
        args.append(check_ref(ref) if ref else "HEAD")
        if path:
            args += ["--", normalize_path(path)]
        out = self.run(*args).out
        commits = []
        for rec in out.split("\x1e"):
            rec = rec.strip("\n")
            if not rec:
                continue
            sha, short, an, ae, date, parents, subject = (rec.split("\x1f") + [""] * 7)[:7]
            commits.append({"sha": sha, "short": short, "author": an, "email": ae, "date": date,
                            "parents": parents.split(), "subject": subject})
        return commits

    def branches(self) -> dict:
        out = self.run("for-each-ref", "--format=%(refname)%1f%(objectname:short)%1f%(subject)", "refs/heads", "refs/remotes").out
        local, remote = [], []
        for line in out.splitlines():
            ref, sha, subject = (line.split("\x1f") + ["", ""])[:3]
            if ref.startswith("refs/heads/"):
                local.append({"name": ref[11:], "sha": sha, "subject": subject})
            elif ref.startswith("refs/remotes/") and not ref.endswith("/HEAD"):
                remote.append({"name": ref[13:], "sha": sha, "subject": subject})
        return {"current": self.current_branch(), "local": local, "remote": remote}

    def conflicted_paths(self) -> list[str]:
        r = self.run("diff", "--name-only", "--diff-filter=U", "-z", check=False)
        return [p for p in r.out.split("\0") if p]


# ---------------------------------------------------------------------- helpers
def _tar_dir(path: str) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz", compresslevel=6) as t:
        t.add(path, arcname=".")
    return buf.getvalue()


def _safe_untar(data: bytes, dest: str) -> None:
    os.makedirs(dest, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as t:
        # The 'data' filter rejects absolute paths, traversal, links outside the tree and devices.
        t.extractall(dest, filter="data")


def snapshot_before(db: Session, project: Project, user: User, op: str) -> None:
    from app.projects import snapshots

    snapshots.create(db, project, user.id, label=f"Before git {op}", reason="before_git")


def new_repo_id() -> str:
    return uuid.uuid4().hex
