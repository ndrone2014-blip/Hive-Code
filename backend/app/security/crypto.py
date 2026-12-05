"""Password hashing, token generation, authenticated encryption and signed tickets."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import get_settings

# Argon2id with OWASP-recommended baseline parameters.
_hasher = PasswordHasher(time_cost=3, memory_cost=64 * 1024, parallelism=2)


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str | None, password: str) -> bool:
    if not password_hash:
        # Spend comparable time so missing accounts are not distinguishable by timing.
        try:
            _hasher.verify(_DUMMY_HASH, password)
        except Exception:
            pass
        return False
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


_DUMMY_HASH = _hasher.hash("not-a-real-password-" + secrets.token_hex(8))


def new_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def hash_token(token: str) -> str:
    """Tokens are stored hashed so a database leak does not leak live sessions."""
    return hashlib.sha256(token.encode()).hexdigest()


# --- Authenticated encryption for stored credentials -----------------------------

class EncryptionUnavailable(RuntimeError):
    pass


def _key() -> bytes:
    raw = get_settings().encryption_key
    if not raw:
        raise EncryptionUnavailable(
            "HIVE encryption key is not configured. Set ENCRYPTION_KEY to store credentials."
        )
    key = base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4))
    if len(key) != 32:
        raise EncryptionUnavailable("ENCRYPTION_KEY must decode to exactly 32 bytes.")
    return key


def encrypt_secret(plaintext: str, associated_data: str = "") -> str:
    nonce = os.urandom(12)
    ct = AESGCM(_key()).encrypt(nonce, plaintext.encode(), associated_data.encode() or None)
    return "v1." + base64.urlsafe_b64encode(nonce + ct).decode()


def decrypt_secret(token: str, associated_data: str = "") -> str:
    if not token.startswith("v1."):
        raise ValueError("Unknown ciphertext version")
    blob = base64.urlsafe_b64decode(token[3:])
    nonce, ct = blob[:12], blob[12:]
    return AESGCM(_key()).decrypt(nonce, ct, associated_data.encode() or None).decode()


def mask_secret(value: str) -> str:
    if len(value) <= 8:
        return "••••"
    return f"{value[:3]}••••{value[-4:]}"


# --- Signed, expiring tickets (OAuth state, WebSocket tickets) ------------------

def sign_payload(payload: dict, ttl_seconds: int) -> str:
    body = dict(payload)
    body["exp"] = int(time.time()) + ttl_seconds
    raw = base64.urlsafe_b64encode(json.dumps(body, separators=(",", ":")).encode()).decode()
    sig = hmac.new(get_settings().secret_key.encode(), raw.encode(), hashlib.sha256).hexdigest()
    return f"{raw}.{sig}"


def verify_payload(token: str) -> dict | None:
    try:
        raw, sig = token.rsplit(".", 1)
    except ValueError:
        return None
    expected = hmac.new(get_settings().secret_key.encode(), raw.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        body = json.loads(base64.urlsafe_b64decode(raw.encode()))
    except Exception:
        return None
    if int(body.get("exp", 0)) < time.time():
        return None
    return body
