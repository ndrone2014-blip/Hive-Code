"""Command allowlist for the isolated execution sandbox.

The sandbox container is the real security boundary (no network, non-root, CPU /
memory / process / disk limits). This allowlist is defence in depth: only known
runners and test tools may start, and shell metacharacters are refused.
"""

from __future__ import annotations

import re
import shlex

from fastapi import HTTPException

from app.security.paths import normalize_path

SHELL_META = re.compile(r"[;&|`$<>\\\n\r]")

ALLOWED: dict[str, set[str] | None] = {
    # program: allowed first arguments (None = any validated file path / flags)
    "python": None,
    "python3": None,
    "pytest": None,
    "node": None,
    "lua": None,
    "ruby": None,
    "npm": {"test", "run"},
}

BLOCKED_PY_MODULES = {"pip", "ensurepip", "venv", "http.server", "smtpd"}

RUN_FILE = {
    "python": lambda p: ["python", p],
    "javascript": lambda p: ["node", p],
    "lua": lambda p: ["lua", p],
    "ruby": lambda p: ["ruby", p],
    "c": lambda p: ["sh", "-c", 'gcc -O1 -o /tmp/a.out "$1" -lm && /tmp/a.out', "run", p],
    "cpp": lambda p: ["sh", "-c", 'g++ -O1 -std=c++17 -o /tmp/a.out "$1" && /tmp/a.out', "run", p],
}

EXT_LANG = {".py": "python", ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript", ".lua": "lua",
            ".rb": "ruby", ".c": "c", ".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp"}


def parse_command(command: str) -> list[str]:
    command = (command or "").strip()
    if not command or len(command) > 300:
        raise HTTPException(400, "Enter a command (max 300 characters).")
    if SHELL_META.search(command):
        raise HTTPException(400, "Shell operators (; & | $ ` < > \\) are not allowed in sandbox commands.")
    try:
        argv = shlex.split(command)
    except ValueError as e:
        raise HTTPException(400, f"Could not parse command: {e}")
    prog = argv[0]
    if prog not in ALLOWED:
        raise HTTPException(
            400, f"'{prog}' is not allowed. Allowed: {', '.join(sorted(ALLOWED))}. Dependency installs need network access, which is off by default."
        )
    allowed_first = ALLOWED[prog]
    if allowed_first is not None and (len(argv) < 2 or argv[1] not in allowed_first):
        raise HTTPException(400, f"Only `{prog} {' / '.join(sorted(allowed_first))}` is allowed.")
    if prog in ("python", "python3") and len(argv) >= 3 and argv[1] == "-m" and argv[2] in BLOCKED_PY_MODULES:
        raise HTTPException(400, f"`python -m {argv[2]}` is blocked in the sandbox.")
    if prog in ("python", "python3") and "-c" in argv:
        raise HTTPException(400, "Inline code (-c) is not allowed; put the code in a file.")
    if prog == "node" and any(a in ("-e", "--eval", "-p", "--print") for a in argv):
        raise HTTPException(400, "Inline code (-e) is not allowed; put the code in a file.")
    for a in argv[1:]:
        if not a.startswith("-") and "/" in a:
            normalize_path(a)  # refuses traversal / absolute paths
    return argv


def run_file_argv(path: str) -> list[str]:
    path = normalize_path(path)
    ext = "." + path.rsplit(".", 1)[-1].lower() if "." in path else ""
    lang = EXT_LANG.get(ext)
    if not lang:
        raise HTTPException(400, "This file type can't be run on the server. Web pages use Preview; TypeScript runs in the browser.")
    return RUN_FILE[lang](path)
