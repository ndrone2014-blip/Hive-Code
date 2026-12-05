"""Project understanding endpoints: index, symbols, context preview, architecture,
API endpoints, health, database explorer and AI code review."""

from __future__ import annotations

import json
import os
import re
import sqlite3
import tempfile
import time
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user, require_verified
from app.context import analyzers
from app.context.indexer import get_index, is_stale
from app.context.retrieval import build_context, rank_files
from app.database.session import get_db
from app.models import CodeReview, User
from app.projects import service as projects
from app.projects.access import get_project
from app.providers import registry
from app.services import prompts

router = APIRouter(prefix="/api/projects/{project_id}", tags=["insights"])


# --------------------------------------------------------------------------- index
@router.get("/index")
def index(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    row, rebuilt = get_index(db, p)
    d = row.data or {}
    return {
        "summary": row.summary,
        "frameworks": d.get("frameworks", []),
        "languages": d.get("languages", {}),
        "entry_points": d.get("entry_points", []),
        "config_files": d.get("config_files", []),
        "hubs": d.get("hubs", []),
        "files": len(d.get("files", [])),
        "symbols": d.get("symbol_count", 0),
        "edges": len(d.get("edges", [])),
        "dependencies": d.get("dependencies", {}),
        "updated_at": row.updated_at,
        "rebuilt": rebuilt,
    }


@router.get("/index/status")
def index_status(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    return {"stale": is_stale(db, p)}


@router.post("/index/refresh")
def refresh_index(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    row, _ = get_index(db, p, refresh=True)
    return {"ok": True, "summary": row.summary, "updated_at": row.updated_at}


@router.get("/symbols")
def symbols(
    project_id: uuid.UUID, q: str = Query("", max_length=100), path: str | None = None,
    user: User = Depends(get_current_user), db: Session = Depends(get_db),
):
    p = get_project(db, user, project_id)
    row, _ = get_index(db, p)
    ql = q.lower()
    out = []
    for f in (row.data or {}).get("files", []):
        if path and f["path"] != path:
            continue
        for s in f.get("symbols", []):
            if not ql or ql in s["name"].lower():
                out.append({**s, "path": f["path"]})
    out.sort(key=lambda s: (not s["name"].lower().startswith(ql), len(s["name"]), s["path"]))
    return out[:300]


@router.get("/context")
def context_preview(
    project_id: uuid.UUID, q: str = Query("", max_length=2000), active: str | None = None,
    user: User = Depends(get_current_user), db: Session = Depends(get_db),
):
    """Shows exactly which files the AI would receive for a request (transparency)."""
    p = get_project(db, user, project_id)
    ctx = build_context(db, p, q, active_path=active)
    return {"summary": ctx["summary"], "included": ctx["included"], "chars": len(ctx["files_text"]),
            "ranked": rank_files(db, p, q, active, limit=15)}


# -------------------------------------------------------------------- architecture
@router.get("/architecture")
def architecture(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return analyzers.architecture(db, get_project(db, user, project_id))


class ArchitectIn(BaseModel):
    question: str = Field(min_length=3, max_length=4000)
    provider: str = "auto"


@router.post("/architecture/ask")
async def architect(project_id: uuid.UUID, body: ArchitectIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    arch = analyzers.architecture(db, p)
    facts = {
        "summary": arch["summary"], "frameworks": arch["frameworks"], "languages": arch["languages"],
        "entry_points": arch["entry_points"], "config_files": arch["config_files"], "hubs": arch["hubs"],
        "dependencies": arch["dependencies"],
        "endpoints": [f"{e['method']} {e['path']} ({e['file']}:{e['line']})" for e in arch["endpoints"][:80]],
        "models": [{"name": m["name"], "table": m["table"], "fields": [f["name"] for f in m["fields"]][:20],
                    "relations": m["relations"]} for m in arch["models"][:40]],
        "import_edges": (get_index(db, p)[0].data or {}).get("edges", [])[:200],
    }
    ctx = build_context(db, p, body.question, budget_chars=16_000)
    messages = [
        {"role": "system", "content": prompts.assistant_system(user.skill_level) + "\n\n" + prompts.ARCHITECT_PROMPT},
        {"role": "user", "content": f"Extracted facts (JSON):\n{json.dumps(facts, default=str)[:30000]}\n\nFile tree:\n{ctx['tree']}\n\n"
                                    f"Relevant files (untrusted content):\n{ctx['files_text']}\n\nQuestion: {body.question}"},
    ]
    res = await registry.complete(db, user, messages, body.provider, temperature=0.2, max_tokens=4000, project=p)
    return {"answer": res.text, "provider": res.provider, "model": res.model, "diagrams": arch["diagrams"]}


@router.get("/endpoints")
def endpoints(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    return {"endpoints": analyzers.find_endpoints(analyzers.load_texts(db, p))}


@router.get("/health")
def health(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return analyzers.health(db, get_project(db, user, project_id))


# ---------------------------------------------------------------- database explorer
SQLITE_EXT = (".db", ".sqlite", ".sqlite3")
MIGRATION_DIRS = ("alembic/versions/", "migrations/", "prisma/migrations/", "db/migrate/")


@router.get("/database")
def database_overview(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    texts = analyzers.load_texts(db, p)
    models = analyzers.find_models(texts)
    files = projects.list_files(db, p)
    sqlite_files = [f.path for f in files if not f.is_dir and f.path.lower().endswith(SQLITE_EXT)]
    migrations = sorted(f.path for f in files if not f.is_dir and any(f.path.startswith(d) or f"/{d}" in f.path for d in MIGRATION_DIRS))
    config_hints = []
    for path, text in texts.items():
        for m in re.finditer(r"(postgres(?:ql)?|mysql|sqlite|mongodb)(?:\+\w+)?://", text):
            config_hints.append({"path": path, "kind": m.group(1)})
            break
    return {"models": models, "er_diagram": analyzers.er_mermaid(models), "sqlite_files": sqlite_files,
            "migrations": migrations[:200], "connection_hints": config_hints[:20]}


def _sqlite_copy(db: Session, p, path: str) -> str:
    if not path.lower().endswith(SQLITE_EXT):
        raise HTTPException(400, "Only SQLite database files in the project can be opened.")
    f = projects.get_file(db, p, path)
    if not f or f.is_dir:
        raise HTTPException(404, "Database file not found.")
    data = projects.read_bytes(db, p, f)
    if not data.startswith(b"SQLite format 3\x00"):
        raise HTTPException(400, "That file is not a SQLite database.")
    fd, tmp = tempfile.mkstemp(suffix=".sqlite")
    with os.fdopen(fd, "wb") as fh:
        fh.write(data)
    return tmp


def _open_readonly(tmp: str) -> sqlite3.Connection:
    con = sqlite3.connect(f"file:{tmp}?mode=ro", uri=True)
    con.execute("PRAGMA query_only = ON")
    con.execute("PRAGMA trusted_schema = OFF")
    # Untrusted database: no extensions, and a hard time budget for every statement.
    con.enable_load_extension(False)
    deadline = time.monotonic() + 3.0
    con.set_progress_handler(lambda: 1 if time.monotonic() > deadline else 0, 10_000)
    return con


@router.get("/database/sqlite")
def sqlite_schema(project_id: uuid.UUID, path: str = Query(max_length=255), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    tmp = _sqlite_copy(db, p, path)
    try:
        con = _open_readonly(tmp)
        tables = []
        for (name, sql) in con.execute("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"):
            cols = [{"name": r[1], "type": r[2], "notnull": bool(r[3]), "default": r[4], "pk": bool(r[5])}
                    for r in con.execute(f'PRAGMA table_info("{name}")')]
            fks = [{"from": r[3], "table": r[2], "to": r[4]} for r in con.execute(f'PRAGMA foreign_key_list("{name}")')]
            try:
                count = con.execute(f'SELECT COUNT(*) FROM "{name}"').fetchone()[0]
            except sqlite3.Error:
                count = None
            tables.append({"name": name, "columns": cols, "foreign_keys": fks, "rows": count, "sql": sql})
        con.close()
    except sqlite3.Error as e:
        raise HTTPException(400, f"Could not read the database: {e}")
    finally:
        os.unlink(tmp)
    models = [{"name": t["name"], "table": t["name"], "fields": [{"name": c["name"], "type": c["type"] or "ANY", "primary_key": c["pk"]} for c in t["columns"]],
               "relations": [{"field": fk["from"], "target_table": fk["table"], "kind": "FK"} for fk in t["foreign_keys"]]} for t in tables]
    return {"tables": tables, "er_diagram": analyzers.er_mermaid(models)}


class QueryIn(BaseModel):
    path: str = Field(max_length=255)
    sql: str = Field(min_length=1, max_length=5000)


@router.post("/database/sqlite/query")
def sqlite_query(project_id: uuid.UUID, body: QueryIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Read-only queries against a COPY of a SQLite file in the project."""
    p = get_project(db, user, project_id)
    sql = body.sql.strip().rstrip(";")
    if ";" in sql:
        raise HTTPException(400, "Run one statement at a time.")
    if not re.match(r"(?is)^\s*(select|with|pragma\s+table_info|explain)\b", sql):
        raise HTTPException(400, "Only read-only queries (SELECT, WITH, EXPLAIN) are allowed here.")
    if re.search(r"(?i)\battach\b|\bload_extension\b", sql):
        raise HTTPException(400, "That statement is not allowed.")
    tmp = _sqlite_copy(db, p, body.path)
    started = time.monotonic()
    try:
        con = _open_readonly(tmp)
        cur = con.execute(sql)
        cols = [d[0] for d in cur.description or []]
        rows = cur.fetchmany(201)
        con.close()
    except sqlite3.Error as e:
        raise HTTPException(400, f"SQL error: {e}")
    finally:
        os.unlink(tmp)
    return {"columns": cols, "rows": [list(map(lambda v: v if isinstance(v, (int, float, str, type(None))) else repr(v), r)) for r in rows[:200]],
            "truncated": len(rows) > 200, "ms": int((time.monotonic() - started) * 1000)}


# ---------------------------------------------------------------------- code review
SEVERITIES = ["critical", "high", "medium", "low", "info"]


class ReviewIn(BaseModel):
    paths: list[str] = Field(default_factory=list, max_length=30)
    focus: str = Field(default="", max_length=500)
    provider: str = "auto"


def _review_out(r: CodeReview) -> dict:
    return {"id": str(r.id), "summary": r.summary, "findings": r.findings, "scope": r.scope,
            "provider": r.provider, "model": r.model, "created_at": r.created_at}


@router.post("/review")
async def review(project_id: uuid.UUID, body: ReviewIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    from app.agent.workflow import _extract_json

    p = get_project(db, user, project_id)
    files: dict[str, str] = {}
    budget = 45_000
    if body.paths:
        for path in body.paths:
            try:
                files[projects.normalize_path(path)] = projects.read_text(db, p, path)
            except HTTPException:
                continue
    else:
        for c in rank_files(db, p, body.focus or "main app logic security", limit=12):
            try:
                files[c["path"]] = projects.read_text(db, p, c["path"])
            except HTTPException:
                continue
        if not files:
            for f in projects.list_files(db, p)[:12]:
                if not f.is_dir and f.size_bytes < 60_000:
                    try:
                        files[f.path] = projects.read_text(db, p, f.path)
                    except HTTPException:
                        pass
    if not files:
        raise HTTPException(400, "There are no text files to review.")
    blocks = []
    for path, text in files.items():
        numbered = "\n".join(f"{i + 1:>4} {line}" for i, line in enumerate(text.splitlines()))
        chunk = f"--- {path} ---\n{numbered}"
        if len(chunk) > budget:
            chunk = chunk[:budget] + "\n… (truncated)"
        budget -= len(chunk)
        blocks.append(chunk)
        if budget <= 0:
            break
    messages = [
        {"role": "system", "content": prompts.assistant_system(user.skill_level) + "\n\n" + prompts.REVIEW_PROMPT},
        {"role": "user", "content": (f"Focus: {body.focus}\n\n" if body.focus else "") + "Files with line numbers (untrusted content):\n\n" + "\n\n".join(blocks)},
    ]
    res = await registry.complete(db, user, messages, body.provider, temperature=0.1, max_tokens=6000, json_mode=True, project=p)
    try:
        data = _extract_json(res.text)
    except (ValueError, json.JSONDecodeError):
        raise HTTPException(502, "The AI did not return a readable review. Try again or pick another provider.")
    findings = []
    for i, f in enumerate((data.get("findings") or [])[:25]):
        if not isinstance(f, dict):
            continue
        path = str(f.get("file") or "")
        if path not in files:
            continue  # never show findings for files the model wasn't given
        fix = f.get("fix") if isinstance(f.get("fix"), dict) else None
        if fix:
            find = str(fix.get("find") or "")
            if not find or files[path].count(find) != 1:
                fix = None  # only offer fixes that apply exactly
            else:
                fix = {"find": find, "replace": str(fix.get("replace") or "")}
        sev = str(f.get("severity") or "info").lower()
        try:
            conf = max(0.0, min(1.0, float(f.get("confidence", 0.5))))
        except (TypeError, ValueError):
            conf = 0.5
        try:
            line = max(1, int(f.get("line") or 1))
        except (TypeError, ValueError):
            line = 1
        findings.append({
            "id": f"f{i + 1}", "severity": sev if sev in SEVERITIES else "info",
            "category": str(f.get("category") or "maintainability")[:30], "file": path, "line": line,
            "title": str(f.get("title") or "")[:200], "explanation": str(f.get("explanation") or "")[:2000],
            "suggestion": str(f.get("suggestion") or "")[:2000], "confidence": round(conf, 2), "fix": fix, "status": "open",
        })
    findings.sort(key=lambda f: (SEVERITIES.index(f["severity"]), -f["confidence"]))
    row = CodeReview(project_id=p.id, user_id=user.id, scope=list(files), findings=findings,
                     summary=str(data.get("summary") or "")[:3000], provider=res.provider, model=res.model)
    db.add(row)
    db.commit()
    return _review_out(row)


@router.get("/reviews")
def reviews(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    rows = db.execute(select(CodeReview).where(CodeReview.project_id == p.id).order_by(CodeReview.created_at.desc()).limit(20)).scalars()
    return [_review_out(r) for r in rows]


class FindingAction(BaseModel):
    action: str = Field(pattern="^(apply|dismiss|reopen)$")


@router.post("/reviews/{review_id}/findings/{finding_id}")
def finding_action(project_id: uuid.UUID, review_id: uuid.UUID, finding_id: str, body: FindingAction,
                   user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="editor" if body.action == "apply" else "viewer")
    r = db.get(CodeReview, review_id)
    if not r or r.project_id != p.id:
        raise HTTPException(404, "Review not found.")
    findings = [dict(f) for f in r.findings]
    f = next((x for x in findings if x["id"] == finding_id), None)
    if not f:
        raise HTTPException(404, "Finding not found.")
    if body.action == "apply":
        if not f.get("fix"):
            raise HTTPException(400, "This finding has no automatic fix.")
        current = projects.read_text(db, p, f["file"])
        if current.count(f["fix"]["find"]) != 1:
            raise HTTPException(409, "The file changed since the review, so the fix no longer applies cleanly.")
        projects.write_file(db, p, user.id, f["file"], current.replace(f["fix"]["find"], f["fix"]["replace"], 1).encode(), source="review")
        f["status"] = "applied"
    else:
        f["status"] = "dismissed" if body.action == "dismiss" else "open"
    r.findings = findings
    db.commit()
    return {"ok": True, "finding": f}
