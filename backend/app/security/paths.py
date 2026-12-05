"""Project file path validation (path traversal protection)."""

from __future__ import annotations

import posixpath
import re

from fastapi import HTTPException

MAX_PATH_LENGTH = 255
MAX_DEPTH = 16
_SEGMENT_RE = re.compile(r"^[A-Za-z0-9._@+\- ()\[\]]+$")
_RESERVED = {".", ".."}


def normalize_path(path: str) -> str:
    """Return a safe, normalized, relative POSIX path or raise HTTP 400.

    Rejects absolute paths, parent traversal, backslashes, control characters,
    hidden git internals and overly long or deep paths.
    """
    if not isinstance(path, str) or not path.strip():
        raise HTTPException(400, "File path is required.")
    if "\x00" in path or "\\" in path:
        raise HTTPException(400, "Invalid characters in path.")
    if any(ord(c) < 32 for c in path):
        raise HTTPException(400, "Invalid characters in path.")
    p = path.strip()
    if p.startswith("/") or re.match(r"^[A-Za-z]:", p):
        raise HTTPException(400, "Absolute paths are not allowed.")
    parts = [s for s in p.split("/") if s not in ("",)]
    if any(s in _RESERVED for s in parts):
        raise HTTPException(400, "Path traversal is not allowed.")
    for s in parts:
        if not _SEGMENT_RE.match(s):
            raise HTTPException(400, f"Invalid file name: {s!r}")
        if s.strip() != s:
            raise HTTPException(400, "File names cannot start or end with spaces.")
    if any(s.lower() == ".git" for s in parts):
        raise HTTPException(400, "The .git folder cannot be edited.")
    norm = posixpath.normpath("/".join(parts))
    if norm.startswith("..") or norm.startswith("/"):
        raise HTTPException(400, "Path traversal is not allowed.")
    if len(norm) > MAX_PATH_LENGTH:
        raise HTTPException(400, "Path is too long.")
    if len(parts) > MAX_DEPTH:
        raise HTTPException(400, "Path is nested too deeply.")
    return norm
