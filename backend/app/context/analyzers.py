"""Static analysis on project files: API endpoints, data models, dependency diagrams,
duplicate code and project health. Everything here is derived from the real files;
diagrams describe what was found, never an imagined architecture."""

from __future__ import annotations

import hashlib
import json
import re

from sqlalchemy.orm import Session

from app.context.indexer import get_index
from app.models import Project
from app.projects import service as projects

# ----------------------------------------------------------------------- endpoints
_PY_ROUTE = re.compile(r"@(\w+)\.(get|post|put|patch|delete|route|websocket|api_route)\(\s*[rf]?['\"]([^'\"]*)['\"]([^)]*)\)")
_FLASK_METHODS = re.compile(r"methods\s*=\s*\[([^\]]*)\]")
_EXPRESS = re.compile(r"\b(app|router|server)\.(get|post|put|patch|delete|all|use)\(\s*['\"`]([^'\"`]+)['\"`]")
_NEXT_HANDLER = re.compile(r"export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b")
_DJANGO_PATH = re.compile(r"\bpath\(\s*['\"]([^'\"]*)['\"]\s*,\s*([\w.]+)")
_PREFIX = re.compile(r"(\w+)\s*=\s*(?:APIRouter|Blueprint)\(([^)]*)\)")
_PREFIX_ARG = re.compile(r"(?:prefix|url_prefix)\s*=\s*['\"]([^'\"]*)['\"]")
_PY_FUNC_AFTER = re.compile(r"\s*(?:async\s+)?def\s+(\w+)\s*\(([^)]*)\)")


def find_endpoints(files: dict[str, str]) -> list[dict]:
    out: list[dict] = []
    for path, text in files.items():
        if path.endswith(".py"):
            prefixes = {}
            for m in _PREFIX.finditer(text):
                pm = _PREFIX_ARG.search(m.group(2))
                prefixes[m.group(1)] = pm.group(1) if pm else ""
            for m in _PY_ROUTE.finditer(text):
                obj, method, route, rest = m.groups()
                methods = [method.upper()]
                if method in ("route", "api_route"):
                    mm = _FLASK_METHODS.search(rest)
                    methods = [x.strip(" '\"").upper() for x in mm.group(1).split(",")] if mm else ["GET"]
                fn = _PY_FUNC_AFTER.match(text, m.end())
                line = text.count("\n", 0, m.start()) + 1
                for meth in methods:
                    out.append({
                        "method": "WS" if meth == "WEBSOCKET" else meth,
                        "path": prefixes.get(obj, "") + route, "file": path, "line": line,
                        "handler": fn.group(1) if fn else None,
                        "params": [p.strip().split(":")[0].split("=")[0].strip() for p in fn.group(2).split(",") if p.strip()] if fn else [],
                        "framework": "fastapi/flask",
                    })
            if path.rsplit("/", 1)[-1] == "urls.py":
                for m in _DJANGO_PATH.finditer(text):
                    out.append({"method": "ANY", "path": "/" + m.group(1), "file": path, "line": text.count("\n", 0, m.start()) + 1,
                                "handler": m.group(2), "params": [], "framework": "django"})
        elif path.endswith((".js", ".ts", ".mjs", ".cjs")):
            for m in _EXPRESS.finditer(text):
                if m.group(2) == "use" and not m.group(3).startswith("/"):
                    continue
                out.append({"method": "ANY" if m.group(2) in ("all", "use") else m.group(2).upper(), "path": m.group(3),
                            "file": path, "line": text.count("\n", 0, m.start()) + 1, "handler": None, "params": [], "framework": "express"})
            norm = "/" + path
            if re.search(r"/(app|src/app)/(.+/)?route\.(t|j)s$", norm) or re.search(r"/pages/api/", norm):
                route = re.sub(r"^.*?/(app|pages)", "", norm.rsplit("/", 1)[0] if "route." in norm else re.sub(r"\.(t|j)sx?$", "", norm))
                route = re.sub(r"\[(\w+)\]", r"{\1}", route) or "/"
                methods = _NEXT_HANDLER.findall(text) or ["ANY"]
                for meth in methods:
                    out.append({"method": meth, "path": route, "file": path, "line": 1, "handler": None, "params": [], "framework": "nextjs"})
    return sorted(out, key=lambda e: (e["path"], e["method"]))


# -------------------------------------------------------------------------- models
_SQLA_CLASS = re.compile(r"^class\s+(\w+)\(([^)]*)\):", re.M)
_TABLENAME = re.compile(r"__tablename__\s*=\s*['\"](\w+)['\"]")
_SQLA_COL = re.compile(r"^\s+(\w+)\s*(?::\s*[^=]+)?=\s*(?:mapped_column|Column|db\.Column)\(([^\n]*)", re.M)
_FK = re.compile(r"ForeignKey\(\s*['\"](\w+)\.(\w+)['\"]")
_DJANGO_FIELD = re.compile(r"^\s+(\w+)\s*=\s*models\.(\w+)\(([^\n]*)", re.M)
_PRISMA_MODEL = re.compile(r"^model\s+(\w+)\s*\{([^}]*)\}", re.M)
_SQL_TABLE = re.compile(r"create\s+table\s+(?:if\s+not\s+exists\s+)?[`\"]?(\w+)[`\"]?\s*\((.*?)\);", re.I | re.S)


def find_models(files: dict[str, str]) -> list[dict]:
    models: list[dict] = []
    for path, text in files.items():
        if path.endswith(".py"):
            for m in _SQLA_CLASS.finditer(text):
                name, bases = m.groups()
                body_end = _SQLA_CLASS.search(text, m.end())
                body = text[m.end(): body_end.start() if body_end else len(text)]
                if "models.Model" in bases:
                    fields, rels = [], []
                    for f in _DJANGO_FIELD.finditer(body):
                        fields.append({"name": f.group(1), "type": f.group(2)})
                        if f.group(2) in ("ForeignKey", "OneToOneField", "ManyToManyField"):
                            target = f.group(3).split(",")[0].strip(" '\"")
                            rels.append({"field": f.group(1), "target": target, "kind": f.group(2)})
                    models.append({"name": name, "table": name.lower(), "file": path, "line": text.count("\n", 0, m.start()) + 1,
                                   "fields": fields, "relations": rels, "orm": "django"})
                    continue
                tn = _TABLENAME.search(body)
                if not tn:
                    continue
                fields, rels = [], []
                for c in _SQLA_COL.finditer(body):
                    args = c.group(2)
                    typ = re.match(r"\s*(?:sa\.|db\.)?(\w+)", args)
                    fields.append({"name": c.group(1), "type": typ.group(1) if typ else "?", "primary_key": "primary_key=True" in args})
                    for fk in _FK.finditer(args):
                        rels.append({"field": c.group(1), "target_table": fk.group(1), "kind": "ForeignKey"})
                models.append({"name": name, "table": tn.group(1), "file": path, "line": text.count("\n", 0, m.start()) + 1,
                               "fields": fields, "relations": rels, "orm": "sqlalchemy"})
        elif path.endswith(".prisma"):
            for m in _PRISMA_MODEL.finditer(text):
                fields, rels = [], []
                for line in m.group(2).strip().splitlines():
                    parts = line.split()
                    if len(parts) >= 2 and not parts[0].startswith("@@"):
                        fields.append({"name": parts[0], "type": parts[1]})
                        if "@relation" in line:
                            rels.append({"field": parts[0], "target": parts[1].strip("[]?"), "kind": "relation"})
                models.append({"name": m.group(1), "table": m.group(1), "file": path, "line": text.count("\n", 0, m.start()) + 1,
                               "fields": fields, "relations": rels, "orm": "prisma"})
        elif path.endswith(".sql"):
            for m in _SQL_TABLE.finditer(text):
                fields, rels = [], []
                for col in re.split(r",\s*\n", m.group(2)):
                    col = col.strip()
                    w = col.split()
                    if len(w) >= 2 and w[0].lower() not in ("primary", "foreign", "unique", "constraint", "check"):
                        fields.append({"name": w[0].strip('`"'), "type": w[1]})
                    ref = re.search(r"references\s+[`\"]?(\w+)", col, re.I)
                    if ref:
                        rels.append({"field": w[0].strip('`"') if w else "", "target_table": ref.group(1), "kind": "references"})
                models.append({"name": m.group(1), "table": m.group(1), "file": path, "line": text.count("\n", 0, m.start()) + 1,
                               "fields": fields, "relations": rels, "orm": "sql"})
    return models


# ------------------------------------------------------------------------- mermaid
def _mid(s: str) -> str:
    return "n" + hashlib.md5(s.encode()).hexdigest()[:8]


def _label(s: str) -> str:
    return s.replace('"', "'")


def dependency_mermaid(data: dict, max_nodes: int = 40) -> str:
    edges = data.get("edges", [])
    if not edges:
        return ""
    degree: dict[str, int] = {}
    for a, b in edges:
        degree[a] = degree.get(a, 0) + 1
        degree[b] = degree.get(b, 0) + 1
    keep = set(sorted(degree, key=lambda p: -degree[p])[:max_nodes])
    lines = ["graph LR"]
    for p in sorted(keep):
        lines.append(f'  {_mid(p)}["{_label(p)}"]')
    for a, b in edges:
        if a in keep and b in keep:
            lines.append(f"  {_mid(a)} --> {_mid(b)}")
    return "\n".join(lines)


def er_mermaid(models: list[dict]) -> str:
    if not models:
        return ""
    by_table = {m["table"]: m for m in models}
    by_name = {m["name"]: m for m in models}
    lines = ["erDiagram"]
    for m in models:
        ent = re.sub(r"\W", "_", m["name"])
        lines.append(f"  {ent} {{")
        for f in m["fields"][:25]:
            typ = re.sub(r"\W", "_", str(f.get("type") or "field"))[:30] or "field"
            lines.append(f"    {typ} {re.sub(r'\\W', '_', f['name'])}{' PK' if f.get('primary_key') else ''}")
        lines.append("  }")
    for m in models:
        for r in m["relations"]:
            target = by_table.get(r.get("target_table", "")) or by_name.get(r.get("target", ""))
            if target:
                lines.append(f"  {re.sub(r'\\W', '_', target['name'])} ||--o{{ {re.sub(r'\\W', '_', m['name'])} : \"{_label(r['field'])}\"")
    return "\n".join(lines)


def endpoints_mermaid(endpoints: list[dict], max_items: int = 40) -> str:
    if not endpoints:
        return ""
    lines = ["graph LR"]
    files = sorted({e["file"] for e in endpoints[:max_items]})
    for f in files:
        lines.append(f'  {_mid(f)}["{_label(f)}"]')
    for i, e in enumerate(endpoints[:max_items]):
        lines.append(f'  e{i}(["{e["method"]} {_label(e["path"])}"]) --> {_mid(e["file"])}')
    return "\n".join(lines)


# --------------------------------------------------------------------------- health
def duplicates(files: dict[str, str], window: int = 6, max_groups: int = 15) -> list[dict]:
    seen: dict[str, list[tuple[str, int]]] = {}
    for path, text in files.items():
        if not path.endswith((".py", ".js", ".ts", ".tsx", ".jsx", ".lua", ".java", ".cs", ".go", ".rs", ".php", ".rb", ".cpp", ".c")):
            continue
        lines = [l.strip() for l in text.splitlines()]
        for i in range(0, max(0, len(lines) - window + 1)):
            chunk = lines[i: i + window]
            meaningful = [l for l in chunk if len(l) > 3 and l not in ("{", "}", "};", ")", "]", "end", "pass", "else:")]
            if len(meaningful) < window - 1:
                continue
            h = hashlib.sha1("\n".join(chunk).encode()).hexdigest()
            seen.setdefault(h, []).append((path, i + 1))
    groups = []
    used: set[tuple[str, int]] = set()
    for h, locs in seen.items():
        if len(locs) < 2:
            continue
        locs = [l for l in locs if not any(u[0] == l[0] and abs(u[1] - l[1]) < window for u in used)]
        if len(locs) < 2:
            continue
        used.update(locs)
        groups.append({"locations": [{"path": p, "line": n} for p, n in locs[:6]], "lines": window})
        if len(groups) >= max_groups:
            break
    return groups


def load_texts(db: Session, project: Project, max_size: int = 300_000) -> dict[str, str]:
    out = {}
    for f in projects.list_files(db, project):
        if f.is_dir or f.size_bytes > max_size:
            continue
        raw = projects.read_bytes(db, project, f)
        if projects.is_text(raw):
            out[f.path] = raw.decode("utf-8", "replace")
    return out


def architecture(db: Session, project: Project) -> dict:
    idx, _ = get_index(db, project)
    texts = load_texts(db, project)
    eps = find_endpoints(texts)
    models = find_models(texts)
    data = idx.data or {}
    return {
        "summary": idx.summary,
        "frameworks": data.get("frameworks", []),
        "languages": data.get("languages", {}),
        "entry_points": data.get("entry_points", []),
        "config_files": data.get("config_files", []),
        "hubs": data.get("hubs", []),
        "dependencies": data.get("dependencies", {}),
        "endpoints": eps,
        "models": models,
        "diagrams": {
            "dependencies": dependency_mermaid(data),
            "database": er_mermaid(models),
            "api": endpoints_mermaid(eps),
        },
        "stats": {"files": len(data.get("files", [])), "symbols": data.get("symbol_count", 0), "edges": len(data.get("edges", []))},
    }


def health(db: Session, project: Project) -> dict:
    from app.services import lint as lint_service
    from app.models import ExecRun
    from sqlalchemy import select

    idx, _ = get_index(db, project)
    texts = load_texts(db, project)
    lint_results = {"errors": 0, "warnings": 0, "files": []}
    lang_map = {"py": "python", "json": "json", "lua": "lua"}
    for path, text in texts.items():
        ext = path.rsplit(".", 1)[-1].lower() if "." in path else ""
        lang = lang_map.get(ext)
        if not lang:
            continue
        diags = lint_service.lint(lang, text)
        e = sum(1 for d in diags if d["severity"] == "error")
        w = sum(1 for d in diags if d["severity"] == "warning")
        lint_results["errors"] += e
        lint_results["warnings"] += w
        if e or w:
            lint_results["files"].append({"path": path, "errors": e, "warnings": w,
                                          "first": next((f"{d['line']}: {d['message']}" for d in diags), "")})
    large = [{"path": f["path"], "size": f["size"], "lines": f.get("lines")} for f in (idx.data or {}).get("files", [])
             if f.get("size", 0) > 100_000 or (f.get("lines") or 0) > 800]
    dups = duplicates(texts)
    deps = (idx.data or {}).get("dependencies", {})
    dep_warnings = []
    node = deps.get("node") if isinstance(deps.get("node"), dict) else None
    if node:
        if node.get("error"):
            dep_warnings.append(node["error"])
        for name, ver in {**node.get("dependencies", {}), **node.get("devDependencies", {})}.items():
            if ver in ("*", "latest") or str(ver).startswith(("git", "http", "file:")):
                dep_warnings.append(f"{name}@{ver} is not pinned to a version range")
    if "requirements.txt" in texts:
        for line in texts["requirements.txt"].splitlines():
            l = line.strip()
            if l and not l.startswith(("#", "-")) and not re.search(r"[=<>~]", l):
                dep_warnings.append(f"{l} has no version constraint in requirements.txt")
    if "package.json" in texts and "package-lock.json" not in texts and "yarn.lock" not in texts and "pnpm-lock.yaml" not in texts:
        dep_warnings.append("package.json has no lockfile, so installs are not reproducible")
    perf = []
    for path, text in texts.items():
        if path.endswith((".js", ".ts", ".jsx", ".tsx")):
            for m in re.finditer(r"for\s*\([^)]*\)\s*\{[^{}]*document\.(querySelector|getElementById)", text):
                perf.append({"path": path, "line": text.count("\n", 0, m.start()) + 1, "message": "DOM lookup inside a loop; look it up once before the loop"})
        if path.endswith(".py"):
            for m in re.finditer(r"for [^\n]+:\n(?:\s+[^\n]*\n){0,4}?\s+[^\n]*\.execute\(", text):
                perf.append({"path": path, "line": text.count("\n", 0, m.start()) + 1, "message": "Database query inside a loop (N+1 pattern)"})
        if path.endswith((".html", ".htm")):
            for m in re.finditer(r"<img\b(?![^>]*\bloading=)[^>]*>", text):
                perf.append({"path": path, "line": text.count("\n", 0, m.start()) + 1, "message": "Image without loading=\"lazy\""})
                break
    tests = db.execute(select(ExecRun).where(ExecRun.project_id == project.id, ExecRun.kind == "test")
                       .order_by(ExecRun.created_at.desc()).limit(1)).scalar_one_or_none()
    test_status = None
    if tests:
        test_status = {"passed": tests.exit_code == 0 and not tests.timed_out, "exit_code": tests.exit_code, "command": tests.command,
                       "results": tests.results, "at": tests.created_at, "where": tests.where}
    recs = []
    if lint_results["errors"]:
        recs.append(f"Fix {lint_results['errors']} error(s) the checker found; they will stop the code from running.")
    if dups:
        recs.append(f"{len(dups)} block(s) of duplicated code: move shared logic into one function.")
    if large:
        recs.append(f"{len(large)} very large file(s): split them into smaller modules.")
    if dep_warnings:
        recs.append("Pin dependency versions so installs are reproducible.")
    if not test_status:
        recs.append("No test run recorded yet. Add tests and run them from the Tests tab.")
    elif not test_status["passed"]:
        recs.append("The last test run failed. Open the Tests tab to see which tests.")
    score = 100
    score -= min(40, lint_results["errors"] * 8) + min(15, lint_results["warnings"])
    score -= min(15, len(dups) * 3) + min(10, len(large) * 5) + min(10, len(dep_warnings) * 2)
    if test_status and not test_status["passed"]:
        score -= 15
    return {
        "score": max(0, score),
        "lint": lint_results,
        "large_files": large,
        "duplicates": dups,
        "dependency_warnings": dep_warnings[:30],
        "performance": perf[:30],
        "tests": test_status,
        "recommendations": recs,
        "checked_languages": ["python", "json", "lua"],
    }


def env_requirements(texts: dict[str, str]) -> list[dict]:
    """Environment variable names the code reads (os.environ / getenv / process.env / .env.example)."""
    found: dict[str, list[str]] = {}
    pats = [
        re.compile(r"os\.environ(?:\.get)?\(\s*['\"]([A-Z][A-Z0-9_]+)['\"]"),
        re.compile(r"os\.environ\[\s*['\"]([A-Z][A-Z0-9_]+)['\"]\s*\]"),
        re.compile(r"os\.getenv\(\s*['\"]([A-Z][A-Z0-9_]+)['\"]"),
        re.compile(r"process\.env\.([A-Z][A-Z0-9_]+)"),
        re.compile(r"process\.env\[\s*['\"]([A-Z][A-Z0-9_]+)['\"]\s*\]"),
        re.compile(r"Environment\.GetEnvironmentVariable\(\s*\"([A-Z][A-Z0-9_]+)\""),
    ]
    for path, text in texts.items():
        name = path.rsplit("/", 1)[-1]
        if name in (".env.example", ".env.sample", ".env.template"):
            for line in text.splitlines():
                m = re.match(r"\s*([A-Z][A-Z0-9_]+)\s*=", line)
                if m:
                    found.setdefault(m.group(1), []).append(path)
            continue
        for p in pats:
            for m in p.finditer(text):
                found.setdefault(m.group(1), []).append(path)
    ignore = {"NODE_ENV", "PATH", "HOME", "PORT", "PYTHONPATH"}
    return [{"name": k, "files": sorted(set(v))[:5]} for k, v in sorted(found.items()) if k not in ignore]
