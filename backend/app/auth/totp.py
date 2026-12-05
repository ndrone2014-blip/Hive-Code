"""Time-based one-time passwords (RFC 6238, SHA-1, 6 digits, 30 s), standard library only."""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote, urlencode

STEP = 30
DIGITS = 6


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _code(secret: str, counter: int) -> str:
    key = base64.b32decode(secret + "=" * (-len(secret) % 8), casefold=True)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    off = digest[-1] & 0x0F
    num = (struct.unpack(">I", digest[off:off + 4])[0] & 0x7FFFFFFF) % (10 ** DIGITS)
    return str(num).zfill(DIGITS)


def now_step(at: float | None = None) -> int:
    return int((at if at is not None else time.time()) // STEP)


def verify(secret: str, code: str, last_step: int | None = None, window: int = 1, at: float | None = None) -> int | None:
    """Returns the matched time step (so callers can block reuse), or None."""
    code = "".join(ch for ch in (code or "") if ch.isdigit())
    if len(code) != DIGITS:
        return None
    cur = now_step(at)
    for step in range(cur - window, cur + window + 1):
        if last_step is not None and step <= last_step:
            continue
        if hmac.compare_digest(_code(secret, step), code):
            return step
    return None


def otpauth_uri(secret: str, account: str, issuer: str = "Hive Code") -> str:
    return f"otpauth://totp/{quote(issuer)}:{quote(account)}?" + urlencode({"secret": secret, "issuer": issuer, "digits": DIGITS, "period": STEP})


def recovery_codes(n: int = 10) -> list[str]:
    return [f"{secrets.token_hex(3)}-{secrets.token_hex(3)}" for _ in range(n)]


def hash_code(code: str) -> str:
    return hashlib.sha256(code.strip().lower().encode()).hexdigest()
