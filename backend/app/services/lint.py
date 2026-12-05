"""Fast, deterministic code checks used for live "this won't work" warnings.

Code is only parsed, never executed. Python uses the AST + pyflakes; JSON uses
the JSON parser. Browser-side checks in the editor cover JS/TS/HTML/CSS.
"""

from __future__ import annotations

import ast
import json
import re
import warnings

from pyflakes import checker, messages as m

FRIENDLY = {
    m.UndefinedName: "This name hasn't been defined yet. Check the spelling, or define/import it before using it.",
    m.UnusedImport: "This import is never used. You can remove it.",
    m.UnusedVariable: "This variable is assigned but never used.",
    m.RedefinedWhileUnused: "This redefines something that was never used.",
    m.ImportShadowedByLoopVar: "A loop variable hides an import with the same name.",
    m.UndefinedLocal: "This variable is used before it gets a value in this function.",
    m.ReturnOutsideFunction: "`return` can only be used inside a function.",
    m.DuplicateArgument: "Two parameters have the same name.",
    m.MultiValueRepeatedKeyLiteral: "This dictionary has the same key twice; the first value is lost.",
    m.FStringMissingPlaceholders: "This f-string has no {placeholders}; the f prefix does nothing.",
    m.IsLiteral: "Use == to compare with a literal value, not `is`.",
}

ERROR_TYPES = (m.UndefinedName, m.UndefinedLocal, m.ReturnOutsideFunction, m.DuplicateArgument, m.UndefinedExport)


def _python(code: str) -> list[dict]:
    out: list[dict] = []
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        try:
            tree = ast.parse(code)
        except SyntaxError as e:
            msg = e.msg or "Syntax error"
            hint = _syntax_hint(msg)
            return [
                {
                    "line": e.lineno or 1,
                    "column": e.offset or 1,
                    "end_line": getattr(e, "end_lineno", None) or e.lineno or 1,
                    "end_column": getattr(e, "end_offset", None) or ((e.offset or 1) + 1),
                    "severity": "error",
                    "message": f"SyntaxError: {msg}",
                    "hint": hint,
                    "source": "python",
                }
            ]
    w = checker.Checker(tree, filename="<file>")
    for msg in sorted(w.messages, key=lambda x: x.lineno):
        text = msg.message % msg.message_args
        out.append(
            {
                "line": msg.lineno,
                "column": (msg.col or 0) + 1,
                "end_line": msg.lineno,
                "end_column": (msg.col or 0) + 2 + (len(str(msg.message_args[0])) if msg.message_args else 1),
                "severity": "error" if isinstance(msg, ERROR_TYPES) else "warning",
                "message": text,
                "hint": FRIENDLY.get(type(msg), ""),
                "source": "pyflakes",
            }
        )
    out.extend(_python_extra(code, tree))
    return out


def _python_extra(code: str, tree: ast.AST) -> list[dict]:
    """A few extra checks pyflakes doesn't do but beginners often hit."""
    out = []
    for node in ast.walk(tree):
        # while True without break -> likely infinite loop
        if isinstance(node, ast.While) and isinstance(node.test, ast.Constant) and node.test.value is True:
            if not any(isinstance(n, (ast.Break, ast.Return, ast.Raise)) for n in ast.walk(node)):
                out.append(_d(node.lineno, "warning", "This `while True` loop never breaks, so it will run forever.",
                              "Add a `break` (or `return`) when the loop should stop.", "hive"))
        # comparison to None with ==
        if isinstance(node, ast.Compare):
            for op, comp in zip(node.ops, node.comparators):
                if isinstance(op, (ast.Eq, ast.NotEq)) and isinstance(comp, ast.Constant) and comp.value is None:
                    out.append(_d(node.lineno, "info", "Compare with None using `is None` / `is not None`.", "", "hive"))
        # mutable default arguments
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for default in node.args.defaults + node.args.kw_defaults:
                if isinstance(default, (ast.List, ast.Dict, ast.Set)):
                    out.append(_d(default.lineno, "warning", "Mutable default argument: it is shared between calls.",
                                  "Use None as the default and create the list/dict inside the function.", "hive"))
        # bare except
        if isinstance(node, ast.ExceptHandler) and node.type is None:
            out.append(_d(node.lineno, "info", "A bare `except:` also catches Ctrl+C and typos. Catch a specific exception.", "", "hive"))
    return out


def _d(line: int, severity: str, message: str, hint: str, source: str) -> dict:
    return {"line": line, "column": 1, "end_line": line, "end_column": 200, "severity": severity, "message": message, "hint": hint, "source": source}


def _syntax_hint(msg: str) -> str:
    low = msg.lower()
    if "expected ':'" in low:
        return "Lines that start a block (if, for, while, def, class) must end with a colon `:`."
    if "unexpected indent" in low or "expected an indented block" in low or "unindent" in low:
        return "Python uses indentation to group code. Make sure lines in the same block line up exactly (use 4 spaces)."
    if "was never closed" in low or "unmatched" in low or "does not match" in low:
        return "A bracket or quote isn't closed (or has an extra closing one). Check ( ) [ ] { } and quotes."
    if "invalid syntax" in low:
        return "Python couldn't understand this line. Look for a typo, a missing operator or comma, or a missing quote."
    if "unterminated string" in low:
        return "A string is missing its closing quote."
    if "print" in low:
        return "In Python 3, print is a function: write print(...) with parentheses."
    return ""


def _json(code: str) -> list[dict]:
    try:
        json.loads(code)
        return []
    except json.JSONDecodeError as e:
        return [{"line": e.lineno, "column": e.colno, "end_line": e.lineno, "end_column": e.colno + 1, "severity": "error",
                 "message": f"Invalid JSON: {e.msg}", "hint": "JSON needs double quotes around keys and strings, and no trailing commas.", "source": "json"}]


_PAIRS = {")": "(", "]": "[", "}": "{"}


def _brackets(code: str, line_comment: str | None = "//") -> list[dict]:
    """Language-agnostic bracket balance check, skipping strings and comments."""
    stack: list[tuple[str, int, int]] = []
    out: list[dict] = []
    i, line, col, n = 0, 1, 0, len(code)
    in_str: str | None = None
    while i < n:
        c = code[i]
        col += 1
        if c == "\n":
            line, col = line + 1, 0
            if in_str in ("'", '"'):
                in_str = None
            i += 1
            continue
        if in_str:
            if c == "\\":
                i += 2
                col += 1
                continue
            if c == in_str:
                in_str = None
            i += 1
            continue
        if line_comment and code.startswith(line_comment, i):
            j = code.find("\n", i)
            i = n if j == -1 else j
            continue
        if code.startswith("/*", i) and line_comment == "//":
            j = code.find("*/", i + 2)
            seg = code[i: (n if j == -1 else j + 2)]
            line += seg.count("\n")
            i = n if j == -1 else j + 2
            continue
        if line_comment == "--" and code.startswith("--[[", i):
            j = code.find("]]", i)
            seg = code[i: (n if j == -1 else j + 2)]
            line += seg.count("\n")
            i = n if j == -1 else j + 2
            continue
        if c in "\"'`":
            in_str = c
        elif c in "([{":
            stack.append((c, line, col))
        elif c in ")]}":
            if not stack or stack[-1][0] != _PAIRS[c]:
                out.append(_d(line, "error", f"Unexpected `{c}`: there is no matching opening bracket.", "Remove it or add the opening bracket.", "hive"))
                out[-1]["column"], out[-1]["end_column"] = col, col + 1
                return out
            stack.pop()
        i += 1
    for ch, ln, cl in stack[-3:]:
        d = _d(ln, "error", f"`{ch}` is opened here but never closed.", "Add the matching closing bracket.", "hive")
        d["column"], d["end_column"] = cl, cl + 1
        out.append(d)
    return out


def _lua(code: str) -> list[dict]:
    out = _brackets(code, "--")
    # Block balance: function/if/for/while/do ... end
    opens = len(re.findall(r"\b(function|if|for|while|repeat)\b", re.sub(r"--.*", "", code)))
    # `for ... do` and `while ... do` count once; `elseif` doesn't open a block; `repeat` closes with `until`
    ends = len(re.findall(r"\b(end|until)\b", re.sub(r"--.*", "", code)))
    if opens > ends:
        out.append(_d(max(1, code.count("\n")), "error", f"Missing `end`: {opens - ends} block(s) are never closed.",
                      "Every function, if, for and while block needs a matching `end`.", "hive"))
    elif ends > opens:
        out.append(_d(1, "error", f"There are {ends - opens} extra `end` keyword(s).", "Remove the extra `end`.", "hive"))
    return out


def lint(language: str, code: str) -> list[dict]:
    language = (language or "").lower()
    if len(code) > 400_000:
        return []
    if language in ("python", "py"):
        return _python(code)
    if language == "json":
        return _json(code)
    if language == "lua":
        return _lua(code)
    if language in ("java", "c", "cpp", "c++", "csharp", "c#", "go", "rust", "swift", "php", "kotlin", "dart"):
        return _brackets(code, "//")
    if language in ("ruby",):
        return _brackets(code, "#")
    if language in ("sql",):
        return _brackets(code, "--")
    return []
