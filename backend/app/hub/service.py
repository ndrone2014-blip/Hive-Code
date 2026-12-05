"""Hive API Hub: a curated catalog of APIs with honest pricing labels, plus users' own keys.

The catalog ships as catalog.json and can be changed without a rebuild: admins store overrides
(edited, added or hidden entries) in the platform_settings row "api_hub_catalog"."""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlencode, urlsplit, urlunsplit, parse_qsl

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.models import PlatformSetting

SETTING_KEY = "api_hub_catalog"
PRICING = ("free", "limited", "trial", "subscription", "paid")
CATEGORIES_HINT = ("Weather", "Maps & location", "Data", "Games & fun", "Science", "Media", "News", "Finance",
                   "Developer tools", "Messaging & bots", "Email", "Language", "Payments")
ENV_RE = re.compile(r"^[A-Z_][A-Z0-9_]{1,59}$")
AUTH_RE = re.compile(r"^(none|bearer|path|query:[A-Za-z0-9_]{1,40}|header:[A-Za-z0-9-]{1,40}(:.{0,30})?)$")


class TestSpec(BaseModel):
    url: str = Field(max_length=400)
    auth: str = "none"
    expect_key: str | None = Field(default=None, max_length=60)

    @field_validator("url")
    @classmethod
    def _https(cls, v: str) -> str:
        if not v.startswith("https://"):
            raise ValueError("Test URLs must use https://")
        return v

    @field_validator("auth")
    @classmethod
    def _auth(cls, v: str) -> str:
        if not AUTH_RE.match(v):
            raise ValueError("auth must be none, bearer, path, query:<param> or header:<Name>[:prefix]")
        return v


class Entry(BaseModel):
    id: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{1,59}$")
    name: str = Field(max_length=80)
    category: str = Field(max_length=40)
    description: str = Field(max_length=300)
    pricing: str
    pricing_note: str = Field(max_length=400)
    auth: str = "api_key"  # api_key | none
    env_var: str | None = None
    key_prefix: list[str] = Field(default_factory=list)
    docs_url: str = Field(max_length=300)
    signup_url: str = Field(max_length=300)
    source_url: str = Field(max_length=300)
    test: TestSpec | None = None
    tags: list[str] = Field(default_factory=list)
    verified: str | None = None
    hidden: bool = False

    @field_validator("pricing")
    @classmethod
    def _pricing(cls, v: str) -> str:
        if v not in PRICING:
            raise ValueError(f"pricing must be one of {', '.join(PRICING)}")
        return v

    @field_validator("env_var")
    @classmethod
    def _env(cls, v: str | None) -> str | None:
        if v is not None and not ENV_RE.match(v):
            raise ValueError("env_var must be UPPER_SNAKE_CASE")
        return v

    @field_validator("docs_url", "signup_url", "source_url")
    @classmethod
    def _links(cls, v: str) -> str:
        if not v.startswith("https://"):
            raise ValueError("Links must use https://")
        return v


@lru_cache
def _seed() -> dict[str, Entry]:
    raw = json.loads((Path(__file__).parent / "catalog.json").read_text())
    return {e["id"]: Entry(**e) for e in raw["entries"]}


def overrides(db: Session) -> dict[str, dict]:
    row = db.get(PlatformSetting, SETTING_KEY)
    return dict((row.value or {}).get("entries") or {}) if row else {}


def catalog(db: Session, include_hidden: bool = False) -> list[Entry]:
    entries = dict(_seed())
    for eid, data in overrides(db).items():
        try:
            entries[eid] = Entry(**data)
        except Exception:  # a bad override must not break the hub
            continue
    out = [e for e in entries.values() if include_hidden or not e.hidden]
    return sorted(out, key=lambda e: (e.category, e.name.lower()))


def get_entry(db: Session, api_id: str) -> Entry:
    e = next((e for e in catalog(db) if e.id == api_id), None)
    if not e:
        raise HTTPException(404, "That API isn't in the hub.")
    return e


def save_override(db: Session, entry: Entry) -> None:
    row = db.get(PlatformSetting, SETTING_KEY)
    if not row:
        row = PlatformSetting(key=SETTING_KEY, value={"entries": {}})
        db.add(row)
    entries = dict((row.value or {}).get("entries") or {})
    entries[entry.id] = entry.model_dump()
    row.value = {"entries": entries}
    db.commit()


def reset_override(db: Session, api_id: str) -> None:
    row = db.get(PlatformSetting, SETTING_KEY)
    if row:
        entries = dict((row.value or {}).get("entries") or {})
        entries.pop(api_id, None)
        row.value = {"entries": entries}
        db.commit()


def _with_query(url: str, key: str, value: str) -> str:
    parts = urlsplit(url)
    q = parse_qsl(parts.query) + [(key, value)]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(q), ""))


async def run_test(entry: Entry, secret: str | None) -> tuple[bool, str]:
    """Call the entry's harmless read-only test endpoint. Only the catalog's fixed https URL is ever
    called, and only the status (never the body) goes back to the user."""
    if not entry.test:
        return False, "This API has no automatic test. Try a request from your project instead."
    url, headers, auth = entry.test.url, {"User-Agent": "HiveCode-API-Hub/1.0"}, entry.test.auth
    if auth != "none" and not secret:
        return False, "No key saved."
    if auth == "bearer":
        headers["Authorization"] = f"Bearer {secret}"
    elif auth == "path":
        if "{key}" not in url or not re.match(r"^[A-Za-z0-9:_-]+$", secret or ""):
            return False, "That key has characters this API doesn't use."
        url = url.replace("{key}", secret)
    elif auth.startswith("query:"):
        url = _with_query(url, auth.split(":", 1)[1], secret or "")
    elif auth.startswith("header:"):
        _, name, *prefix = auth.split(":", 2)
        headers[name] = (prefix[0] if prefix else "") + (secret or "")
    try:
        async with httpx.AsyncClient(timeout=10, follow_redirects=False) as client:
            r = await client.get(url, headers=headers)
    except httpx.HTTPError as e:
        return False, f"Couldn't reach {urlsplit(entry.test.url).hostname} ({type(e).__name__})."
    if r.status_code in (401, 403):
        return False, "The API rejected the key."
    if r.status_code == 429:
        return False, "The API says you're rate limited right now (the key itself may be fine)."
    if r.status_code >= 400:
        return False, f"The API answered with HTTP {r.status_code}."
    if entry.test.expect_key:
        try:
            ok = entry.test.expect_key in r.json()
        except ValueError:
            ok = False
        if not ok:
            return False, "The API answered, but not with data (often a bad key or a used-up daily limit)."
    return True, "Working."
