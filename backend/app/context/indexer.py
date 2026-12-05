from __future__ import annotations

import ast
import hashlib
import json
import posixpath
import re
from dataclasses import dataclass

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Project, ProjectIndex, utcnow
from app.projects import service as projects

MAX_INDEX_FILE = 300 * 1024
MAX_FILES = 2000
INDEX_VERSION = 3

EXT_LANG = {
    "py": "python", "js": "javascript", "mjs": "javascript", "cjs": "javascript", "jsx": "javascript",
    "ts": "typescript", "tsx": "typescript", "lua": "lua", "luau": "lua", "java": "java", "cs": "csharp",
    "go": "go", "rs": "rust", "c": "c", "h": "c", "cpp": "cpp", "cc": "cpp", "hpp": "cpp", "php": "php",
    "rb": "ruby", "swift": "swift", "kt": "kotlin", "html": "html", "htm": "html", "css": "css", "scss": "css",
    "json": "json", "yml": "yaml", "yaml": "yaml", "md": "markdown", "sql": "sql", "toml": "toml", "vue": "vue",
    "sh": "shell",
}

CONFIG_NAMES = {
    "package.json", "tsconfig.json", "requirements.txt", "pyproject.toml", "setup.py", "Pipfile", "Cargo.toml",
    "go.mod", "Gemfile", "composer.json", "Dockerfile", "docker-compose.yml", "vite.config.js", "vite.config.ts",
    "next.config.js", "next.config.mjs", "next.config.ts", ".env.example", "default.project.json", "alembic.ini",
    "pytest.ini", "jest.config.js", "tailwind.config.js", "manage.py",
}
ENTRY_NAMES = [
    "main.py", "app.py", "bot.py", "manage.py", "server.py", "run.py", "index.js", "main.js", "server.js", "bot.js",
    "app.js", "index.ts", "main.ts", "bot.ts", "src/index.js", "src/index.ts", "src/main.ts", "src/main.tsx",
    "src/main.jsx", "src/App.jsx", "src/App.tsx", "app/page.tsx", "app/layout.tsx", "pages/index.js", "index.html",
    "main.lua", "src/server/init.server.lua", "Program.cs", "main.go", "src/main.rs", "main.c", "main.cpp",
]

_JS_SYMBOLS = [
    (re.compile(r"^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)", re.M), "function"),
    (re.compile(r"^\s*(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)", re.M), "class"),
    (re.compile(r"^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>", re.M), "function"),
    (re.compile(r"^\s*(?:export\s+)?(?:interface|type)\s+([A-Za-z_$][\w$]*)", re.M), "type"),
    (re.compile(r"^\s*(?:export\s+)?enum\s+([A-Za-z_$][\w$]*)", re.M), "enum"),
]
_JS_IMPORTS = re.compile(r"""(?:import\s+(?:[^'"]*?\s+from\s+)?|require\(\s*|import\(\s*)['"]([^'"]+)['"]""")
_GENERIC_SYMBOLS = {
    "lua": [(re.compile(r"^\s*(?:local\s+)?function\s+([\w.:]+)", re.M), "function")],
    "java": [(re.compile(r"\b(?:class|interface|enum|record)\s+([A-Z]\w*)"), "class"),
             (re.compile(r"^\s*(?:public|private|protected|static|\s)+[\w<>\[\],\s]+\s+(\w+)\s*\([^;]*\)\s*(?:throws [\w, ]+)?\{", re.M), "method")],
    "csharp": [(re.compile(r"\b(?:class|interface|enum|record|struct)\s+([A-Z]\w*)"), "class"),
               (re.compile(r"^\s*(?:public|private|protected|internal|static|async|override|virtual|\s)+[\w<>\[\],?\s]+\s+(\w+)\s*\([^;]*\)\s*\{?\s*$", re.M), "method")],
    "go": [(re.compile(r"^func\s+(?:\([^)]*\)\s*)?(\w+)", re.M), "function"), (re.compile(r"^type\s+(\w+)", re.M), "type")],
    "rust": [(re.compile(r"^\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)", re.M), "function"),
             (re.compile(r"^\s*(?:pub\s+)?(?:struct|enum|trait)\s+(\w+)", re.M), "type")],
    "php": [(re.compile(r"^\s*(?:public|private|protected|static|\s)*function\s+(\w+)", re.M), "function"),
            (re.compile(r"^\s*(?:abstract\s+|final\s+)?class\s+(\w+)", re.M), "class")],
    "ruby": [(re.compile(r"^\s*def\s+([\w.?!]+)", re.M), "method"), (re.compile(r"^\s*(?:class|module)\s+([\w:]+)", re.M), "class")],
    "c": [(re.compile(r"^[\w\s\*]+?\b(\w+)\s*\([^;]*\)\s*\{", re.M), "function")],
    "cpp": [(re.compile(r"^[\w\s\*:&<>]+?\b(\w+)\s*\([^;]*\)\s*(?:const\s*)?\{", re.M), "function"),
            (re.compile(r"^\s*(?:class|struct)\s+(\w+)", re.M), "class")],
    "swift": [(re.compile(r"^\s*(?:public\s+|private\s+)?func\s+(\w+)", re.M), "function"),
              (re.compile(r"^\s*(?:class|struct|enum|protocol)\s+(\w+)", re.M), "class")],
    "kotlin": [(re.compile(r"^\s*(?:fun)\s+(\w+)", re.M), "function"), (re.compile(r"^\s*(?:data\s+)?class\s+(\w+)", re.M), "class")],
    "sql": [(re.compile(r"create\s+table\s+(?:if\s+not\s+exists\s+)?[`\"]?(\w+)", re.I), "table")],
}
_GENERIC_IMPORTS = {
    "lua": re.compile(r"""require\s*\(?\s*['"]([^'"]+)['"]"""),
    "go": re.compile(r'^\s*(?:import\s+)?"([\w./-]+)"', re.M),
    "rust": re.compile(r"^\s*use\s+([\w:]+)", re.M),
    "java": re.compile(r"^\s*import\s+([\w.]+)", re.M),
    "csharp": re.compile(r"^\s*using\s+([\w.]+)\s*;", re.M),
    "php": re.compile(r"""(?:require|include)(?:_once)?\s*\(?\s*['"]([^'"]+)['"]"""),
    "ruby": re.compile(r"""require(?:_relative)?\s+['"]([^'"]+)['"]"""),
    "c": re.compile(r'^\s*#include\s+"([^"]+)"', re.M),
    "cpp": re.compile(r'^\s*#include\s+"([^"]+)"', re.M),
    "html": re.compile(r"""(?:src|href)=["']([^"':]+\.(?:js|mjs|css))["']"""),
    "css": re.compile(r"""@import\s+(?:url\()?['"]?([^'")]+)"""),
}


def lang_of(path: str) -> str:
    name = path.rsplit("/", 1)[-1]
    if name == "Dockerfile":
        return "dockerfile"
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    return EXT_LANG.get(ext, "text")


def _line_of(text: str, idx: int) -> int:
    return text.count("\n", 0, idx) + 1


def python_symbols(text: str) -> tuple[list[dict], list[str], str | None]:
    try:
        tree = ast.parse(text)
    except SyntaxError as e:
        return [], [], f"syntax error line {e.lineno}"
    symbols, imports = [], []
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            symbols.append({"name": node.name, "kind": "function", "line": node.lineno})
        elif isinstance(node, ast.ClassDef):
            symbols.append({"name": node.name, "kind": "class", "line": node.lineno})
            for sub in node.body:
                if isinstance(sub, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    symbols.append({"name": f"{node.name}.{sub.name}", "kind": "method", "line": sub.lineno})
        elif isinstance(node, ast.Assign):
            for t in node.targets:
                if isinstance(t, ast.Name) and t.id.isupper():
                    symbols.append({"name": t.id, "kind": "constant", "line": node.lineno})
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imports += [a.name for a in node.names]
        elif isinstance(node, ast.ImportFrom):
            mod = ("." * node.level) + (node.module or "")
            imports.append(mod)
    return symbols, imports, None


def extract(path: str, text: str) -> dict:
    lang = lang_of(path)
    symbols: list[dict] = []
    imports: list[str] = []
    note = None
    if lang == "python":
        symbols, imports, note = python_symbols(text)
    elif lang in ("javascript", "typescript", "vue"):
        for rx, kind in _JS_SYMBOLS:
            symbols += [{"name": m.group(1), "kind": kind, "line": _line_of(text, m.start())} for m in rx.finditer(text)]
        imports = [m.group(1) for m in _JS_IMPORTS.finditer(text)]
    else:
        for rx, kind in _GENERIC_SYMBOLS.get(lang, []):
            symbols += [{"name": m.group(1), "kind": kind, "line": _line_of(text, m.start())} for m in rx.finditer(text)]
        rx = _GENERIC_IMPORTS.get(lang)
        if rx:
            imports = [m.group(1) for m in rx.finditer(text)]
    seen, uniq = set(), []
    for s in sorted(symbols, key=lambda s: s["line"]):
        key = (s["name"], s["line"])
        if key not in seen and s["name"] not in {"if", "for", "while", "switch", "return", "catch"}:
            seen.add(key)
            uniq.append(s)
    return {"lang": lang, "symbols": uniq[:300], "imports": list(dict.fromkeys(imports))[:200], "note": note}


def resolve_import(src: str, spec: str, lang: str, paths: set[str]) -> str | None:
    """Map an import to a project file, if it is local."""
    base = posixpath.dirname(src)
    cands: list[str] = []
    if lang == "python":
        if spec.startswith("."):
            level = len(spec) - len(spec.lstrip("."))
            d = base
            for _ in range(level - 1):
                d = posixpath.dirname(d)
            mod = spec.lstrip(".").replace(".", "/")
            stem = posixpath.join(d, mod) if mod else d
        else:
            stem = spec.replace(".", "/")
        roots = ["", base, "src", "app"]
        for r in roots:
            s = posixpath.normpath(posixpath.join(r, stem)) if r else stem
            cands += [s + ".py", s + "/__init__.py"]
    elif lang in ("javascript", "typescript", "vue", "html", "css"):
        if spec.startswith("@/"):
            stem = spec[2:]
            stems = [stem, "src/" + stem]
        elif spec.startswith(".") or lang in ("html", "css"):
            stems = [posixpath.normpath(posixpath.join(base, spec))]
        else:
            return None
        for stem in stems:
            cands += [stem] + [stem + e for e in (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".vue", ".json")]
            cands += [stem + "/index" + e for e in (".ts", ".tsx", ".js", ".jsx")]
    elif lang == "lua":
        stem = spec.replace(".", "/")
        cands = [stem + ".lua", posixpath.join(base, stem) + ".lua", stem + "/init.lua"]
    elif lang in ("c", "cpp", "php", "ruby"):
        s = posixpath.normpath(posixpath.join(base, spec))
        cands = [s, s + ".rb", s + ".php", spec]
    for c in cands:
        c = c.lstrip("./") if c.startswith("./") else c
        if c in paths:
            return c
    return None


def _detect_frameworks(texts: dict[str, str], paths: set[str]) -> dict:
    found: set[str] = set()
    deps: dict = {}
    pkg = texts.get("package.json")
    if pkg:
        try:
            data = json.loads(pkg)
            d = {**(data.get("dependencies") or {}), **(data.get("devDependencies") or {})}
            deps["node"] = {"dependencies": data.get("dependencies") or {}, "devDependencies": data.get("devDependencies") or {},
                            "scripts": data.get("scripts") or {}}
            for name, fw in [("next", "nextjs"), ("react", "react"), ("vite", "vite"), ("vue", "vue"), ("svelte", "svelte"),
                             ("express", "express"), ("discord.js", "discord.js"), ("@angular/core", "angular"), ("astro", "astro")]:
                if name in d:
                    found.add(fw)
        except (json.JSONDecodeError, AttributeError):
            deps["node"] = {"error": "package.json is not valid JSON"}
    req = texts.get("requirements.txt", "") + "\n" + texts.get("pyproject.toml", "")
    if req.strip():
        names = sorted({re.split(r"[<>=~!\[; ]", l.strip(), maxsplit=1)[0].lower() for l in texts.get("requirements.txt", "").splitlines()
                        if l.strip() and not l.strip().startswith(("#", "-"))})
        deps["python"] = names
        for name, fw in [("fastapi", "fastapi"), ("flask", "flask"), ("django", "django"), ("discord.py", "discord.py"),
                         ("discord", "discord.py"), ("pygame", "pygame"), ("streamlit", "streamlit"), ("sqlalchemy", "sqlalchemy")]:
            if re.search(rf"(?im)^\s*{re.escape(name)}\b", req) or f'"{name}' in req:
                found.add(fw)
    if any(p.endswith(".csproj") for p in paths):
        found.add("dotnet")
    if "default.project.json" in paths or any(p.endswith((".server.lua", ".client.lua", ".luau")) for p in paths):
        found.add("roblox")
    if any(p.endswith((".html", ".htm")) for p in paths) and not found & {"nextjs", "react", "vue", "vite"}:
        found.add("static-site")
    return {"frameworks": sorted(found), "dependencies": deps}


def fingerprint(files) -> str:
    h = hashlib.sha256(str(INDEX_VERSION).encode())
    for f in files:
        h.update(f"{f.path}:{f.sha256}:{int(f.is_dir)}\n".encode())
    return h.hexdigest()


@dataclass
class Built:
    data: dict
    summary: str


def build(db: Session, project: Project) -> Built:
    files = projects.list_files(db, project)[:MAX_FILES]
    paths = {f.path for f in files if not f.is_dir}
    texts: dict[str, str] = {}
    entries: list[dict] = []
    for f in files:
        if f.is_dir:
            continue
        entry = {"path": f.path, "size": f.size_bytes, "lang": lang_of(f.path), "symbols": [], "imports": [], "local_imports": []}
        if f.size_bytes <= MAX_INDEX_FILE:
            raw = projects.read_bytes(db, project, f)
            if projects.is_text(raw):
                text = raw.decode("utf-8", "replace")
                texts[f.path] = text
                ex = extract(f.path, text)
                entry.update(lines=text.count("\n") + 1, symbols=ex["symbols"], imports=ex["imports"])
                if ex["note"]:
                    entry["note"] = ex["note"]
            else:
                entry["binary"] = True
        entries.append(entry)
    edges = []
    for e in entries:
        for spec in e["imports"]:
            target = resolve_import(e["path"], spec, e["lang"], paths)
            if target and target != e["path"]:
                e["local_imports"].append(target)
                edges.append([e["path"], target])
    imported_by: dict[str, int] = {}
    for _, t in edges:
        imported_by[t] = imported_by.get(t, 0) + 1
    fw = _detect_frameworks(texts, paths)
    entry_points = [p for p in ENTRY_NAMES if p in paths]
    for p in paths:  # scripts that run themselves
        if p.endswith(".py") and "__main__" in texts.get(p, "") and p not in entry_points:
            entry_points.append(p)
    configs = sorted(p for p in paths if p.rsplit("/", 1)[-1] in CONFIG_NAMES or p.endswith(".csproj"))
    langs: dict[str, int] = {}
    for e in entries:
        if e["lang"] not in ("text", "json", "markdown", "yaml", "toml"):
            langs[e["lang"]] = langs.get(e["lang"], 0) + 1
    hubs = sorted(imported_by.items(), key=lambda x: -x[1])[:8]
    data = {
        "version": INDEX_VERSION,
        "files": entries,
        "edges": edges,
        "entry_points": entry_points[:20],
        "config_files": configs,
        "languages": dict(sorted(langs.items(), key=lambda x: -x[1])),
        "symbol_count": sum(len(e["symbols"]) for e in entries),
        "hubs": [{"path": p, "imported_by": n} for p, n in hubs],
        **fw,
    }
    return Built(data=data, summary=summarize(project, data))


def summarize(project: Project, data: dict) -> str:
    parts = [f"Project “{project.name}” — {len(data['files'])} files"]
    if data["languages"]:
        parts.append("languages: " + ", ".join(f"{k} ({v})" for k, v in list(data["languages"].items())[:6]))
    if data["frameworks"]:
        parts.append("frameworks: " + ", ".join(data["frameworks"]))
    lines = ["; ".join(parts) + "."]
    if data["entry_points"]:
        lines.append("Entry points: " + ", ".join(data["entry_points"][:6]) + ".")
    if data["config_files"]:
        lines.append("Config: " + ", ".join(data["config_files"][:10]) + ".")
    if data["hubs"]:
        lines.append("Most imported modules: " + ", ".join(f"{h['path']} ({h['imported_by']})" for h in data["hubs"][:5]) + ".")
    node = data.get("dependencies", {}).get("node", {})
    if isinstance(node, dict) and node.get("dependencies"):
        lines.append("npm dependencies: " + ", ".join(list(node["dependencies"])[:15]) + ".")
    py = data.get("dependencies", {}).get("python")
    if py:
        lines.append("Python packages: " + ", ".join(py[:15]) + ".")
    return "\n".join(lines)


def get_index(db: Session, project: Project, refresh: bool = False) -> tuple[ProjectIndex, bool]:
    """Return the cached index, rebuilding it when files changed. Second value: rebuilt?"""
    fp = fingerprint(projects.list_files(db, project))
    row = db.get(ProjectIndex, project.id)
    if row and row.fingerprint == fp and not refresh and (row.data or {}).get("version") == INDEX_VERSION:
        return row, False
    built = build(db, project)
    if not row:
        row = ProjectIndex(project_id=project.id)
        db.add(row)
    row.fingerprint = fp
    row.data = built.data
    row.summary = built.summary
    row.updated_at = utcnow()
    try:
        db.commit()
    except IntegrityError:
        # Another request built the same index at the same moment (e.g. several files opened at once).
        db.rollback()
        row = db.get(ProjectIndex, project.id)
        if row is None:
            raise
        return row, False
    return row, True


def is_stale(db: Session, project: Project) -> bool:
    row = db.get(ProjectIndex, project.id)
    return not row or row.fingerprint != fingerprint(projects.list_files(db, project))
