"""Project environment variables (bot tokens, API keys) stored encrypted on the server.

Values are encrypted with AES-GCM (ENCRYPTION_KEY) bound to the project and name,
are never returned to the browser after saving (only a masked hint), are never put
into AI prompts, and are masked out of program output and bot logs.
"""

from __future__ import annotations

import re

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Project, ProjectSecret
from app.security.crypto import EncryptionUnavailable, decrypt_secret, encrypt_secret, mask_secret

NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,99}$")
RESERVED = {"PATH", "HOME", "PORT", "HOST", "PYTHONPATH", "LD_PRELOAD", "LD_LIBRARY_PATH", "NODE_OPTIONS", "PYTHONSTARTUP",
            "PYTHONHOME", "BASH_ENV", "ENV", "SHELL", "USER", "HOSTNAME", "npm_config_cache"}
MAX_SECRETS = 50


def _ad(project: Project, name: str) -> str:
    return f"project:{project.id}:{name}"


def list_secrets(db: Session, project: Project) -> list[ProjectSecret]:
    return list(db.execute(select(ProjectSecret).where(ProjectSecret.project_id == project.id).order_by(ProjectSecret.name)).scalars())


def set_secret(db: Session, project: Project, name: str, value: str) -> ProjectSecret:
    if not NAME.match(name):
        raise HTTPException(400, "Names use letters, numbers and _ and can't start with a number (e.g. DISCORD_TOKEN).")
    if name.upper() in RESERVED:
        raise HTTPException(400, f"{name} is reserved by the runtime.")
    if not value or len(value) > 4096 or "\n" in value or "\x00" in value:
        raise HTTPException(400, "The value must be one line, up to 4096 characters.")
    try:
        enc = encrypt_secret(value, associated_data=_ad(project, name))
    except EncryptionUnavailable as e:
        raise HTTPException(503, str(e))
    row = db.execute(select(ProjectSecret).where(ProjectSecret.project_id == project.id, ProjectSecret.name == name)).scalar_one_or_none()
    if not row:
        if len(list_secrets(db, project)) >= MAX_SECRETS:
            raise HTTPException(400, f"A project can have at most {MAX_SECRETS} variables.")
        row = ProjectSecret(project_id=project.id, name=name, value_enc=enc)
        db.add(row)
    row.value_enc = enc
    row.hint = mask_secret(value)
    db.commit()
    return row


def delete_secret(db: Session, project: Project, name: str) -> None:
    row = db.execute(select(ProjectSecret).where(ProjectSecret.project_id == project.id, ProjectSecret.name == name)).scalar_one_or_none()
    if not row:
        raise HTTPException(404, "Variable not found.")
    db.delete(row)
    db.commit()


def env_for(db: Session, project: Project) -> dict[str, str]:
    """Decrypted values, only for handing to the sandbox runner."""
    out = {}
    for row in list_secrets(db, project):
        try:
            out[row.name] = decrypt_secret(row.value_enc, associated_data=_ad(project, row.name))
        except Exception:  # rotated key or corrupt value: skip rather than leak an error
            continue
    return out


def redactor(values: dict[str, str]):
    secrets = sorted((v for v in values.values() if len(v) >= 6), key=len, reverse=True)

    def redact(text: str) -> str:
        for v in secrets:
            if v in text:
                text = text.replace(v, "••••••")
        return text

    return redact


# Well-known credential shapes: Discord bot tokens, GitHub tokens, OpenAI/Groq/Google keys, Slack tokens, AWS keys.
TOKEN_PATTERNS = re.compile(
    r"(?:[MNO][A-Za-z\d_-]{23,27}\.[A-Za-z\d_-]{6,7}\.[A-Za-z\d_-]{27,40})"  # Discord bot token
    r"|(?:gh[pousr]_[A-Za-z0-9]{30,})|(?:github_pat_[A-Za-z0-9_]{40,})"
    r"|(?:sk-[A-Za-z0-9_-]{20,})|(?:gsk_[A-Za-z0-9]{20,})|(?:AIza[0-9A-Za-z_-]{35})"
    r"|(?:xox[abpr]-[A-Za-z0-9-]{10,})|(?:AKIA[0-9A-Z]{16})"
)


def looks_like_token(text: str) -> bool:
    return bool(TOKEN_PATTERNS.search(text or ""))


def scrub_tokens(text: str) -> str:
    """Replace anything shaped like a credential before it is stored in chat or sent to an AI provider."""
    return TOKEN_PATTERNS.sub("[REDACTED_SECRET]", text or "")
