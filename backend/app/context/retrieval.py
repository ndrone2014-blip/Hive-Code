"""Pick the project files worth sending to the AI for a request, within a size budget.

Scoring (lexical + structural):
  * request words found in the file path (strong) and in symbol names (strong)
  * request words found in the file content (weaker, log-scaled)
  * files the active file imports / is imported by (proximity bonus)
  * entry points and config files when the request is about the whole project
Only file contents that win a place are read and sent; everything else is
represented by the summary and the file tree.
"""

from __future__ import annotations

import math
import re

from app.providers.privacy import is_excluded
from sqlalchemy.orm import Session

from app.context.indexer import get_index
from app.models import Project
from app.projects import service as projects

STOP = {
    "the", "a", "an", "and", "or", "to", "of", "in", "on", "for", "is", "it", "my", "me", "this", "that", "with", "how",
    "what", "why", "can", "you", "please", "add", "make", "fix", "create", "file", "code", "does", "do", "be", "are",
    "i", "we", "should", "would", "could", "into", "from", "at", "as", "by", "all", "some", "use", "using", "new",
}
WHOLE_PROJECT = re.compile(r"\b(project|architecture|structure|overview|everything|whole|entire|app|application|codebase)\b", re.I)
SPLIT = re.compile(r"[A-Za-z][a-z0-9]+|[A-Z]+(?![a-z])|\d+")


def words(text: str) -> set[str]:
    out = set()
    for w in re.findall(r"[A-Za-z_][A-Za-z0-9_]{1,}", text or ""):
        lw = w.lower()
        if lw not in STOP:
            out.add(lw)
        for part in SPLIT.findall(w):
            p = part.lower()
            if len(p) > 2 and p not in STOP:
                out.add(p)
    return out


def rank_files(db: Session, project: Project, query: str, active_path: str | None = None, limit: int = 8) -> list[dict]:
    idx, _ = get_index(db, project)
    data = idx.data or {}
    q = words(query)
    whole = bool(WHOLE_PROJECT.search(query or ""))
    neighbours: set[str] = set()
    if active_path:
        for a, b in data.get("edges", []):
            if a == active_path:
                neighbours.add(b)
            if b == active_path:
                neighbours.add(a)
    scored = []
    for f in data.get("files", []):
        if f.get("binary"):
            continue
        path = f["path"]
        pw = words(path.replace("/", " ").replace(".", " "))
        sw = set()
        for s in f.get("symbols", []):
            sw |= words(s["name"].replace(".", " "))
        score = 0.0
        reasons = []
        hit_p = q & pw
        hit_s = q & sw
        if hit_p:
            score += 6 * len(hit_p)
            reasons.append("name matches " + ", ".join(sorted(hit_p)[:3]))
        if hit_s:
            score += 4 * len(hit_s)
            reasons.append("defines " + ", ".join(sorted(hit_s)[:3]))
        if path == active_path:
            score += 8
            reasons.append("open in the editor")
        elif path in neighbours:
            score += 3
            reasons.append("linked to the open file")
        if whole and (path in data.get("entry_points", []) or path in data.get("config_files", [])):
            score += 3
            reasons.append("entry point/config")
        scored.append({"path": path, "score": score, "reasons": reasons, "size": f.get("size", 0)})
    # Content matches for the strongest candidates (and everything in small projects).
    candidates = sorted(scored, key=lambda x: -x["score"])[:60] if len(scored) > 60 else scored
    if q:
        for c in candidates:
            if c["size"] > 200_000:
                continue
            try:
                text = projects.read_text(db, project, c["path"]).lower()
            except Exception:
                continue
            hits = sum(text.count(w) for w in q)
            if hits:
                c["score"] += 2 * math.log2(1 + hits)
                c["reasons"].append(f"mentions the request words {hits}×")
    ranked = [c for c in sorted(scored, key=lambda x: (-x["score"], x["size"])) if c["score"] > 0]
    return ranked[:limit]


def build_context(
    db: Session, project: Project, query: str, active_path: str | None = None, budget_chars: int = 24_000,
    exclude: set[str] | None = None,
) -> dict:
    """Summary + the most relevant files (truncated to the budget). Never includes secrets (they are not files)."""
    idx, rebuilt = get_index(db, project)
    picked = rank_files(db, project, query, active_path, limit=10)
    blocks, used, included = [], 0, []
    for c in picked:
        if (exclude and c["path"] in exclude) or is_excluded(project, c["path"]):
            continue
        try:
            text = projects.read_text(db, project, c["path"])
        except Exception:
            continue
        room = budget_chars - used
        if room < 800:
            break
        body = text if len(text) <= room else text[: room - 60] + "\n… (truncated)"
        blocks.append(f"--- {c['path']} ---\n{body}")
        used += len(body)
        included.append({"path": c["path"], "reasons": c["reasons"], "truncated": len(text) > len(body)})
    tree = projects.file_tree_text(db, project, limit=250)
    return {
        "summary": idx.summary,
        "tree": tree,
        "files_text": "\n\n".join(blocks),
        "included": included,
        "index_rebuilt": rebuilt,
    }
