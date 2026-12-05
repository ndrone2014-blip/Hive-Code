"""Global search across everything the user may read: files, file contents, symbols,
AI conversations, change history and the built-in help docs.

Permissions: only projects from `accessible_project_ids` (owned, shared, team) and only the
user's own conversations are searched, so results never leak other people's code.
"""

from __future__ import annotations

import re
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user
from app.database.session import get_db
from app.models import Conversation, FileChange, Message, Project, ProjectFile, ProjectIndex, User
from app.projects import service as svc
from app.projects.access import accessible_project_ids

router = APIRouter(prefix="/api", tags=["search"])
TYPES = {"files", "content", "symbols", "conversations", "history", "docs"}
MAX_CONTENT_PROJECTS = 25

DOCS = [
    {"title": "Keyboard shortcuts", "href": "/docs#shortcuts", "text": "command palette ctrl shift p quick open ctrl p save ctrl s run ctrl enter find replace split editor"},
    {"title": "Run and test code", "href": "/docs#running", "text": "run button browser sandbox terminal tests pytest node test exit code stdin input"},
    {"title": "Git and GitHub", "href": "/docs#git", "text": "git init commit branch merge conflicts push pull github connect import repository"},
    {"title": "Discord bots", "href": "/docs#bots", "text": "discord bot token environment start stop restart online offline crashed logs discord.py discord.js"},
    {"title": "Live preview", "href": "/docs#preview", "text": "preview dev server device toolbar mobile tablet desktop next vite react console errors"},
    {"title": "Deploy a site", "href": "/docs#deploy", "text": "deploy publish rollback redeploy custom domain dns txt cname https"},
    {"title": "AI assistant and agent modes", "href": "/docs#ai", "text": "ask plan agent debug architect review mode approval context files"},
    {"title": "Teams and sharing", "href": "/docs#teams", "text": "team invite member share project viewer editor permissions"},
    {"title": "Snapshots and backups", "href": "/docs#backups", "text": "snapshot restore backup download recover deleted file history version"},
    {"title": "Environment variables and secrets", "href": "/docs#env", "text": "environment variables secrets api keys tokens encrypted masked"},
]


def _projects(db: Session, user: User, project_id: uuid.UUID | None) -> dict[uuid.UUID, Project]:
    ids = accessible_project_ids(db, user)
    if project_id:
        if project_id not in ids:
            raise HTTPException(404, "Project not found.")
        ids = [project_id]
    rows = db.execute(select(Project).where(Project.id.in_(ids)).order_by(Project.updated_at.desc())).scalars()
    return {p.id: p for p in rows}


@router.get("/search")
def global_search(
    q: str = Query(min_length=1, max_length=200),
    types: str = "files,content,symbols,conversations,history,docs",
    project_id: uuid.UUID | None = None,
    language: str | None = None,
    limit: int = Query(20, ge=1, le=100),
    regex: bool = False,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    wanted = {t for t in types.split(",") if t in TYPES} or TYPES
    projects = _projects(db, user, project_id)
    if language:
        projects = {k: v for k, v in projects.items() if v.language == language}
    ql = q.lower()
    like = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    out: dict[str, list] = {}
    pids = list(projects)

    if "files" in wanted and pids:
        rows = db.execute(
            select(ProjectFile).where(ProjectFile.project_id.in_(pids), ProjectFile.path.ilike(like, escape="\\")).limit(limit * 3)
        ).scalars().all()
        rows.sort(key=lambda f: (ql not in f.path.rsplit("/", 1)[-1].lower(), len(f.path)))
        out["files"] = [{"project_id": str(f.project_id), "project": projects[f.project_id].name, "path": f.path, "is_dir": f.is_dir}
                        for f in rows[:limit]]

    if "content" in wanted and pids:
        hits = []
        for pid in pids[:MAX_CONTENT_PROJECTS]:
            for h in svc.search(db, projects[pid], q, max_results=limit, regex=regex):
                hits.append({"project_id": str(pid), "project": projects[pid].name, **h})
                if len(hits) >= limit:
                    break
            if len(hits) >= limit:
                break
        out["content"] = hits

    if "symbols" in wanted and pids:
        hits = []
        for idx in db.execute(select(ProjectIndex).where(ProjectIndex.project_id.in_(pids))).scalars():
            for f in (idx.data or {}).get("files", []):
                for s in f.get("symbols", []):
                    if ql in str(s.get("name", "")).lower():
                        hits.append({"project_id": str(idx.project_id), "project": projects[idx.project_id].name, "path": f["path"],
                                     "name": s["name"], "kind": s.get("kind"), "line": s.get("line")})
        hits.sort(key=lambda h: (h["name"].lower() != ql, not h["name"].lower().startswith(ql), len(h["name"])))
        out["symbols"] = hits[:limit]

    if "conversations" in wanted:
        stmt = (select(Message, Conversation).join(Conversation, Conversation.id == Message.conversation_id)
                .where(Conversation.user_id == user.id, or_(Message.content.ilike(like, escape="\\"), Conversation.title.ilike(like, escape="\\")))
                .order_by(Message.created_at.desc()).limit(limit))
        if project_id:
            stmt = stmt.where(Conversation.project_id == project_id)
        res = []
        for m, c in db.execute(stmt).all():
            i = m.content.lower().find(ql)
            snippet = m.content[max(0, i - 60): i + 120] if i >= 0 else m.content[:160]
            res.append({"conversation_id": str(c.id), "title": c.title, "project_id": str(c.project_id) if c.project_id else None,
                        "role": m.role, "snippet": snippet.replace("\n", " "), "created_at": m.created_at})
        out["conversations"] = res

    if "history" in wanted and pids:
        rows = db.execute(
            select(FileChange).where(FileChange.project_id.in_(pids), or_(FileChange.path.ilike(like, escape="\\"), FileChange.new_path.ilike(like, escape="\\")))
            .order_by(FileChange.created_at.desc()).limit(limit)
        ).scalars()
        out["history"] = [{"project_id": str(c.project_id), "project": projects[c.project_id].name, "path": c.path, "action": c.action,
                           "source": c.source, "created_at": c.created_at, "change_id": str(c.id)} for c in rows]

    if "docs" in wanted:
        words = re.findall(r"\w+", ql)
        scored = [(sum(w in (d["title"] + " " + d["text"]).lower() for w in words), d) for d in DOCS]
        out["docs"] = [{"title": d["title"], "href": d["href"]} for s, d in sorted(scored, key=lambda x: -x[0]) if s > 0][:limit]

    return {"query": q, "results": out, "searched_projects": len(projects),
            "content_projects_limited": "content" in wanted and len(pids) > MAX_CONTENT_PROJECTS}
