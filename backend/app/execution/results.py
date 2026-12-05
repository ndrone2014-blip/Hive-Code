"""Turn real program/test output into structured results: test counts and errors.

Only parses what the tools actually printed. If no known summary line is found, the
counts are left empty (None) rather than guessed; pass/fail then comes from the
exit code alone.
"""

from __future__ import annotations

import re

_PYTEST_SUMMARY = re.compile(r"^=+ (.+?) in ([\d.]+)s(?: \([^)]*\))? =+$", re.M)
_PYTEST_SHORT = re.compile(r"^(\d+ (?:passed|failed|skipped|errors?|error|xfailed|xpassed|deselected|warnings?).*?) in ([\d.]+)s\s*$", re.M)
_COUNT = re.compile(r"(\d+) (passed|failed|skipped|errors?|xfailed|xpassed|deselected)")
_PYTEST_FAILED = re.compile(r"^(?:FAILED|ERROR) ([^\s]+?)(?: - (.*))?$", re.M)
_TAP = {k: re.compile(rf"^# {k} (\d+)$", re.M) for k in ("tests", "pass", "fail", "skipped", "todo", "cancelled")}
_TAP_DURATION = re.compile(r"^# duration_ms ([\d.]+)$", re.M)
_TAP_NOT_OK = re.compile(r"^\s*not ok \d+ - (.+)$", re.M)
_JEST = re.compile(r"^Tests:\s+(.+?)$", re.M)
_JEST_TIME = re.compile(r"^Time:\s+([\d.]+)\s*s", re.M)
_JEST_FAIL = re.compile(r"^\s+● (.+?)$", re.M)
_UNITTEST_RAN = re.compile(r"^Ran (\d+) tests? in ([\d.]+)s$", re.M)
_UNITTEST_RESULT = re.compile(r"^(OK|FAILED)(?: \((.*)\))?$", re.M)
_CARGO = re.compile(r"test result: (ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored")
_GO = re.compile(r"^(ok|FAIL)\s+\S+\s+([\d.]+)s", re.M)


def parse_tests(output: str, exit_code: int | None, duration_ms: int | None = None) -> dict:
    res: dict = {"framework": None, "total": None, "passed": None, "failed": None, "skipped": None, "errors": None,
                 "duration_s": round(duration_ms / 1000, 2) if duration_ms else None, "failures": [],
                 "ok": exit_code == 0}
    m = None
    for m in _PYTEST_SUMMARY.finditer(output):
        pass
    if m is None:
        for m in _PYTEST_SHORT.finditer(output):
            pass
    if m is not None and _COUNT.search(m.group(1)):
        counts = {k: int(v) for v, k in ((c.group(1), c.group(2)) for c in _COUNT.finditer(m.group(1)))}
        res.update(framework="pytest", passed=counts.get("passed", 0), failed=counts.get("failed", 0),
                   skipped=counts.get("skipped", 0) + counts.get("deselected", 0),
                   errors=counts.get("error", 0) + counts.get("errors", 0), duration_s=float(m.group(2)))
        res["total"] = res["passed"] + res["failed"] + res["skipped"] + res["errors"]
        res["failures"] = [{"name": f.group(1), "message": (f.group(2) or "")[:300]} for f in _PYTEST_FAILED.finditer(output)][:50]
        return res
    if _TAP["tests"].search(output):
        g = {k: int(rx.search(output).group(1)) if rx.search(output) else 0 for k, rx in _TAP.items()}
        d = _TAP_DURATION.search(output)
        res.update(framework="node:test", total=g["tests"], passed=g["pass"], failed=g["fail"],
                   skipped=g["skipped"] + g["todo"], errors=g["cancelled"],
                   duration_s=round(float(d.group(1)) / 1000, 2) if d else res["duration_s"])
        res["failures"] = [{"name": n.strip(), "message": ""} for n in _TAP_NOT_OK.findall(output)][:50]
        return res
    j = None
    for j in _JEST.finditer(output):
        pass
    if j:
        counts = dict((k, int(v)) for v, k in re.findall(r"(\d+) (passed|failed|skipped|todo|total)", j.group(1)))
        t = _JEST_TIME.search(output)
        res.update(framework="jest", total=counts.get("total"), passed=counts.get("passed", 0), failed=counts.get("failed", 0),
                   skipped=counts.get("skipped", 0) + counts.get("todo", 0), errors=0,
                   duration_s=float(t.group(1)) if t else res["duration_s"])
        res["failures"] = [{"name": n.strip(), "message": ""} for n in _JEST_FAIL.findall(output)][:50]
        return res
    ran = _UNITTEST_RAN.search(output)
    if ran:
        r = _UNITTEST_RESULT.search(output)
        detail = dict(re.findall(r"(\w+)=(\d+)", r.group(2) or "")) if r else {}
        failed = int(detail.get("failures", 0))
        errors = int(detail.get("errors", 0))
        skipped = int(detail.get("skipped", 0))
        total = int(ran.group(1))
        res.update(framework="unittest", total=total, failed=failed, errors=errors, skipped=skipped,
                   passed=total - failed - errors - skipped, duration_s=float(ran.group(2)))
        return res
    cargo = _CARGO.search(output)
    if cargo:
        p, f, i = int(cargo.group(2)), int(cargo.group(3)), int(cargo.group(4))
        res.update(framework="cargo", total=p + f + i, passed=p, failed=f, skipped=i, errors=0)
        return res
    go = _GO.findall(output)
    if go:
        res.update(framework="go", failed=sum(1 for s, _ in go if s == "FAIL"))
        return res
    return res


# ---------------------------------------------------------------- error analysis
_PY_FRAME = re.compile(r'^\s*File "([^"]+)", line (\d+)(?:, in (.+))?$', re.M)
_PY_ERROR = re.compile(r"^(\w+(?:\.\w+)*(?:Error|Exception|Exit|Interrupt|Warning)|AssertionError|StopIteration|KeyboardInterrupt)(?::\s*(.*))?$", re.M)
_JS_FRAME = re.compile(r"^\s*at (?:(.+?) \()?(?:file://)?([^\s()]+?):(\d+):(\d+)\)?$", re.M)
_JS_ERROR = re.compile(r"^(?:Uncaught )?(\w*Error|\w*Exception): (.+)$", re.M)
_LUA_ERROR = re.compile(r"^(?:lua\S*: )?([\w./-]+\.lua):(\d+): (.+)$", re.M)
_C_ERROR = re.compile(r"^([\w./-]+\.(?:c|cpp|cc|h|hpp)):(\d+):(\d+): (error|warning): (.+)$", re.M)
_RUBY_ERROR = re.compile(r"^([\w./-]+\.rb):(\d+):in [`'](.+?)': (.+?) \((\w+)\)$", re.M)

CATEGORIES = {
    "syntax": ("SyntaxError", "IndentationError", "TabError"),
    "name": ("NameError", "UnboundLocalError", "ReferenceError"),
    "type": ("TypeError",),
    "dependency": ("ModuleNotFoundError", "ImportError"),
    "value": ("ValueError", "KeyError", "IndexError", "AttributeError", "RangeError", "ZeroDivisionError"),
    "test": ("AssertionError",),
    "resource": ("MemoryError", "RecursionError", "TimeoutError"),
    "input": ("EOFError",),
    "network": ("ConnectionError", "ConnectionRefusedError", "LoginFailure", "HTTPException", "ClientConnectorError"),
}

HINTS = {
    "syntax": "The code isn't valid for the language: look for a missing bracket, colon, quote or wrong indentation at or just above the line.",
    "name": "A name is used before it exists: check the spelling, or define/import it first.",
    "type": "A value of the wrong type was used, e.g. adding text to a number or calling something that isn't a function.",
    "dependency": "A package or module isn't installed or the import path is wrong. Add it to requirements.txt / package.json, or fix the path.",
    "value": "The value exists but isn't what the code expects (missing key, index past the end, None, division by zero…).",
    "test": "A test's expectation didn't match the real result. Compare the expected and actual values.",
    "resource": "The program used too much memory, recursed too deeply or took too long. Look for infinite loops/recursion.",
    "input": "The program asked for input but none was given. Type it in the Program input box.",
    "network": "A network call failed. In the code sandbox there is no network; bots and previews have outbound network.",
}


def _category(err_type: str) -> str:
    for cat, names in CATEGORIES.items():
        if any(err_type.endswith(n) for n in names):
            return cat
    return "runtime"


def _rel(path: str) -> str:
    for prefix in ("/workspace/", "/home/pyodide/project/", "./"):
        if path.startswith(prefix):
            return path[len(prefix):]
    return path


def parse_errors(output: str, project_paths: set[str] | None = None, max_errors: int = 10) -> list[dict]:
    """Find error reports in output and map stack frames back to project files."""
    errors: list[dict] = []

    def is_project(p: str) -> bool:
        return project_paths is None or p in project_paths

    # Python tracebacks: frames then the "XxxError: message" line.
    for block in re.split(r"(?=^Traceback \(most recent call last\):)", output, flags=re.M):
        if not block.startswith("Traceback"):
            continue
        frames = [{"path": _rel(f), "line": int(l), "function": fn or None} for f, l, fn in _PY_FRAME.findall(block)]
        m = None
        for m in _PY_ERROR.finditer(block):
            pass
        if not m:
            continue
        own = [f for f in frames if is_project(f["path"])]
        loc = own[-1] if own else (frames[-1] if frames else None)
        typ = m.group(1).rsplit(".", 1)[-1]
        cat = _category(typ)
        errors.append({"language": "python", "type": typ, "message": (m.group(2) or "").strip()[:500], "category": cat,
                       "hint": HINTS.get(cat), "path": loc["path"] if loc and is_project(loc["path"]) else None,
                       "line": loc["line"] if loc and is_project(loc["path"]) else None, "frames": frames[-12:]})
    # Python syntax errors print "File ..., line N" without a Traceback header in some cases.
    if not errors:
        se = re.search(r'File "([^"]+)", line (\d+)\n(?:.*\n){0,3}?(SyntaxError|IndentationError|TabError): (.+)', output)
        if se:
            p = _rel(se.group(1))
            errors.append({"language": "python", "type": se.group(3), "message": se.group(4)[:500], "category": "syntax",
                           "hint": HINTS["syntax"], "path": p if is_project(p) else None, "line": int(se.group(2)) if is_project(p) else None,
                           "frames": [{"path": p, "line": int(se.group(2)), "function": None}]})
    # JavaScript / Node
    for m in _JS_ERROR.finditer(output):
        tail = output[m.end(): m.end() + 3000]
        frames = [{"path": _rel(f[1]), "line": int(f[2]), "column": int(f[3]), "function": f[0] or None} for f in _JS_FRAME.findall(tail)]
        own = [f for f in frames if is_project(f["path"])]
        loc = own[0] if own else None
        cat = _category(m.group(1))
        errors.append({"language": "javascript", "type": m.group(1), "message": m.group(2)[:500], "category": cat, "hint": HINTS.get(cat),
                       "path": loc["path"] if loc else None, "line": loc["line"] if loc else None, "frames": frames[:12]})
    for m in _LUA_ERROR.finditer(output):
        p = _rel(m.group(1))
        errors.append({"language": "lua", "type": "LuaError", "message": m.group(3)[:500], "category": "runtime", "hint": None,
                       "path": p if is_project(p) else None, "line": int(m.group(2)), "frames": [{"path": p, "line": int(m.group(2))}]})
    for m in _C_ERROR.finditer(output):
        p = _rel(m.group(1))
        if m.group(4) == "error":
            errors.append({"language": "c/c++", "type": "CompileError", "message": m.group(5)[:500], "category": "syntax",
                           "hint": "The compiler rejected this line.", "path": p if is_project(p) else None, "line": int(m.group(2)),
                           "frames": [{"path": p, "line": int(m.group(2)), "column": int(m.group(3))}]})
    for m in _RUBY_ERROR.finditer(output):
        p = _rel(m.group(1))
        cat = _category(m.group(5))
        errors.append({"language": "ruby", "type": m.group(5), "message": m.group(4)[:500], "category": cat, "hint": HINTS.get(cat),
                       "path": p if is_project(p) else None, "line": int(m.group(2)), "frames": [{"path": p, "line": int(m.group(2)), "function": m.group(3)}]})
    return errors[:max_errors]
