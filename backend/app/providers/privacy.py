"""Per-project AI privacy: whether AI may see the project, which providers, and which files never leave.

Stored in project.settings["ai"] = {"enabled": bool, "providers": [names] | None, "exclude": [globs]}.
Sensitive files (keys, certificates, .env files...) are always excluded, whatever the project says."""

from __future__ import annotations

import fnmatch
import posixpath

from app.models import Project

ALWAYS_EXCLUDED = (
    ".env", ".env.*", "*.env", "*.pem", "*.key", "*.p12", "*.pfx", "*.keystore", "*.jks",
    "id_rsa*", "id_ed25519*", "id_ecdsa*", "*.ppk", "credentials.json", "service-account*.json",
    "*secret*.json", ".npmrc", ".pypirc", ".netrc", ".git-credentials", "*.sqlite", "*.db",
)
MAX_CUSTOM_PATTERNS = 50


def policy(project: Project | None) -> dict:
    raw = ((project.settings or {}).get("ai") if project else None) or {}
    providers = raw.get("providers")
    return {
        "enabled": raw.get("enabled", True) is not False,
        "providers": [str(p) for p in providers] if isinstance(providers, list) else None,
        "exclude": [str(g) for g in (raw.get("exclude") or [])][:MAX_CUSTOM_PATTERNS],
        "always_excluded": list(ALWAYS_EXCLUDED),
    }


def _matches(path: str, pattern: str) -> bool:
    path = path.lstrip("/")
    base = posixpath.basename(path)
    pattern = pattern.strip().lstrip("/")
    if not pattern:
        return False
    if pattern.endswith("/"):
        return path.startswith(pattern) or f"/{pattern}" in f"/{path}"
    return fnmatch.fnmatch(base, pattern) or fnmatch.fnmatch(path, pattern)


def is_excluded(project: Project | None, path: str | None) -> bool:
    """True when this file must never be sent to an AI provider."""
    if not path:
        return False
    pats = list(ALWAYS_EXCLUDED) + (policy(project)["exclude"] if project else [])
    return any(_matches(path, p) for p in pats)
