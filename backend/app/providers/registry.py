"""Provider registry: resolves which providers a user may use, with fallback.

Order of precedence for credentials: the user's own key for that provider, then
the platform key from the environment. Admins can disable providers or change
models in the admin panel (ProviderConfig rows).
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections.abc import AsyncIterator, Callable

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import Project, ProviderConfig, User, UserCredential
from app.providers.base import PROVIDER_NAMES, ChatResult, Provider, ProviderError, StreamEvent
from app.providers.catalog import CATALOG, DEFAULT_ORDER, cloudflare_base_url
from app.security.crypto import EncryptionUnavailable, decrypt_secret
from app.services import usage

log = logging.getLogger("hive.providers")

# Tests can replace provider construction with this hook. Never set in production.
provider_factory_override: Callable[[Session, User | None], list[Provider]] | None = None


def _setting(name: str, field: str, fallback: str = "") -> str:
    return getattr(get_settings(), f"{name}_{field}", "") or fallback


def _defaults(name: str) -> Provider:
    """A provider with its catalog/default settings and no key."""
    s = get_settings()
    info = CATALOG[name]
    base = getattr(s, f"{name}_base_url", "") or info.base_url
    if name == "cloudflare":
        base = cloudflare_base_url(s.cloudflare_account_id or "{account_id}")
    p = Provider(name, base, "", _setting(name, "model", info.model), _setting(name, "fast_model", info.fast_model),
                 timeout=s.ai_timeout_seconds, max_retries=s.ai_max_retries)
    if name == "openrouter":
        p.extra_headers = {"HTTP-Referer": s.frontend_url, "X-Title": "Hive Code"}
    return p


def _platform_provider(name: str) -> Provider | None:
    """The site owner's provider (keys from the server environment), if configured."""
    s = get_settings()
    if name == "ollama":
        if not s.ollama_base_url:
            return None
        p = _defaults(name)
        p.base_url = s.ollama_base_url
        return p
    key = getattr(s, f"{name}_api_key", "")
    if not key or (name == "cloudflare" and not s.cloudflare_account_id):
        return None
    p = _defaults(name)
    p.api_key = key
    return p


def user_ai_prefs(user: User | None) -> dict:
    """The user's provider preferences: {"order": [...], "disabled": [...], "models": {name: model}}."""
    prefs = ((user.preferences or {}).get("ai") if user is not None else None) or {}
    order = [n for n in prefs.get("order") or [] if n in PROVIDER_NAMES]
    disabled = [n for n in prefs.get("disabled") or [] if n in PROVIDER_NAMES]
    models = {k: str(v)[:120] for k, v in (prefs.get("models") or {}).items() if k in PROVIDER_NAMES and v}
    return {"order": order, "disabled": disabled, "models": models}


def provider_order(user: User | None) -> list[str]:
    s = get_settings()
    order = user_ai_prefs(user)["order"]
    order += [n.strip() for n in s.provider_order.split(",") if n.strip() in PROVIDER_NAMES and n.strip() not in order]
    order += [n for n in DEFAULT_ORDER if n not in order]
    return order


def available_providers(db: Session, user: User | None, project: Project | None = None) -> list[Provider]:
    """Providers this user may use right now, in their preferred order.

    Skips providers the admin disabled, the user turned off, and (when `project` is given)
    providers the project's owner hasn't allowed to receive that project's code."""
    if provider_factory_override is not None:
        providers = provider_factory_override(db, user)
        return [p for p in providers if p.name in _allowed_for(user, project, [p.name for p in providers])]
    configs = {c.provider: c for c in db.execute(select(ProviderConfig)).scalars()}
    creds: dict[str, UserCredential] = {}
    if user is not None:
        creds = {c.provider: c for c in db.execute(select(UserCredential).where(UserCredential.user_id == user.id)).scalars()}
    prefs = user_ai_prefs(user)
    allowed = _allowed_for(user, project, PROVIDER_NAMES)
    result: list[Provider] = []
    for name in provider_order(user):
        cfg = configs.get(name)
        if (cfg is not None and not cfg.enabled) or name not in allowed:
            continue
        provider: Provider | None = None
        cred = creds.get(name)
        if cred is not None:
            try:
                secret = decrypt_secret(cred.secret_enc, associated_data=f"{user.id}:{name}")
                provider = _defaults(name)
                provider.source = "user"
                if name == "ollama":
                    provider.base_url = cred.base_url or provider.base_url
                    provider.api_key = secret if secret != "-" else ""
                elif name == "cloudflare":
                    provider.base_url = cloudflare_base_url(cred.base_url or "")
                    provider.api_key = secret
                else:
                    provider.api_key = secret
            except (EncryptionUnavailable, Exception) as e:  # bad key/rotation: fall back to platform
                log.warning("Could not decrypt credential for %s: %s", name, type(e).__name__)
                provider = None
        if provider is None:
            provider = _platform_provider(name)
        if provider is None:
            continue
        if cfg is not None:
            provider.model = cfg.default_model or provider.model
            provider.fast_model = cfg.fast_model or provider.fast_model
        chosen = prefs["models"].get(name)
        if chosen and (cfg is None or not cfg.allowed_models or chosen in cfg.allowed_models):
            provider.model = chosen
        result.append(provider)
    return result


def _allowed_for(user: User | None, project: Project | None, names) -> set[str]:
    disabled = set(user_ai_prefs(user)["disabled"])
    allowed = {n for n in names if n not in disabled}
    if project is not None:
        policy = (project.settings or {}).get("ai") or {}
        if policy.get("providers"):
            allowed &= set(policy["providers"])
    return allowed


NO_PROVIDER_MESSAGE = (
    "No AI provider is set up yet. Add a free API key (Google Gemini, Groq or OpenRouter) "
    "on the AI Providers page, or ask the site owner to configure one."
)


def resolve(db: Session, user: User | None, selection: str = "auto", project: Project | None = None) -> list[Provider]:
    if project is not None and ((project.settings or {}).get("ai") or {}).get("enabled") is False:
        raise HTTPException(403, "AI is turned off for this project. Turn it on in the project's AI privacy settings.")
    providers = available_providers(db, user, project)
    if not providers:
        if project is not None and available_providers(db, user):
            raise HTTPException(503, "None of the AI providers allowed for this project is set up. "
                                     "Change the project's AI privacy settings or add a key for an allowed provider.")
        raise HTTPException(503, NO_PROVIDER_MESSAGE)
    if selection and selection != "auto":
        chosen = [p for p in providers if p.name == selection]
        if not chosen:
            raise HTTPException(400, f"{selection} is not configured. Pick Automatic or add a key on the AI Providers page.")
        return chosen
    return providers


def _is_user_key(providers: list[Provider]) -> bool:
    return all(p.source == "user" for p in providers)


async def complete(
    db: Session,
    user: User,
    messages: list[dict],
    selection: str = "auto",
    model: str | None = None,
    fast: bool = False,
    max_tokens: int | None = None,
    temperature: float = 0.2,
    json_mode: bool = False,
    usage_kind: str = "ai_request",
    project: Project | None = None,
) -> ChatResult:
    """Non-streaming completion with automatic fallback across providers.

    Pass `project` whenever the messages contain that project's code, so its AI privacy
    settings decide which providers may receive it."""
    providers = resolve(db, user, selection, project)
    usage.check(db, user.id, usage_kind)
    limit = usage.get_limits(db)["max_response_tokens"]
    max_tokens = min(max_tokens or limit, limit)
    errors: list[ProviderError] = []
    for p in providers:
        try:
            res = await p.complete(
                messages,
                model=model if (model and selection != "auto") else (p.fast_model if fast else p.model),
                max_tokens=max_tokens,
                temperature=temperature,
                json_mode=json_mode,
            )
            usage.record(db, user.id, usage_kind, provider=p.name, model=res.model, tokens_in=res.tokens_in, tokens_out=res.tokens_out)
            return res
        except ProviderError as e:
            log.warning("provider %s failed: %s (status=%s)", p.name, e, e.status)
            note_failure(p.name, e)
            errors.append(e)
            continue
    raise HTTPException(502, " / ".join(e.public() for e in errors) or "All AI providers failed.")


def prepare_stream(db: Session, user: User, selection: str = "auto", max_tokens: int | None = None,
                   project: Project | None = None) -> tuple[list[Provider], int]:
    """Checks that can fail with a normal JSON error before a stream starts (no provider set up, usage limit)."""
    providers = resolve(db, user, selection, project)
    usage.check(db, user.id, "ai_request")
    limit = usage.get_limits(db)["max_response_tokens"]
    return providers, min(max_tokens or limit, limit)


async def first_event(p: Provider, messages: list[dict], model: str, max_tokens: int):
    """Start one provider's stream and wait (at most ai_first_token_seconds) for its first event."""
    gen = p.stream(messages, model=model, max_tokens=max_tokens)
    try:
        first = await asyncio.wait_for(gen.__anext__(), timeout=get_settings().ai_first_token_seconds)
    except asyncio.TimeoutError as e:
        await gen.aclose()
        raise ProviderError(p.name, "took too long to start answering", retryable=True) from e
    return first, gen


async def stream(
    db: Session,
    user: User,
    messages: list[dict],
    selection: str = "auto",
    model: str | None = None,
    max_tokens: int | None = None,
    project: Project | None = None,
) -> tuple[Provider, AsyncIterator[StreamEvent]]:
    """Start a stream, falling back to the next provider if one fails before the first token."""
    providers, max_tokens = prepare_stream(db, user, selection, max_tokens, project=project)
    errors: list[ProviderError] = []
    for p in providers:
        try:
            first, gen = await first_event(p, messages, model if (model and selection != "auto") else p.model, max_tokens)
        except ProviderError as e:
            log.warning("provider %s stream failed: %s", p.name, e)
            note_failure(p.name, e)
            errors.append(e)
            continue
        except StopAsyncIteration:
            continue

        async def chained(first=first, gen=gen):
            yield first
            async for ev in gen:
                yield ev

        return p, chained()
    raise HTTPException(502, " / ".join(e.public() for e in errors) or "All AI providers failed.")


# Recent failures per provider (in memory, this server process only): lets the provider page show
# "rate limited 3 min ago" without pretending to know the account's remaining quota.
_recent_failures: dict[str, dict] = {}


def note_failure(name: str, e: ProviderError) -> None:
    import time

    kind = "rate_limit" if e.status == 429 else "auth" if e.status in (401, 403) else "payment" if e.status == 402 \
        else "model" if e.status == 404 else "outage" if (e.status or 0) >= 500 or e.status is None else "error"
    _recent_failures[name] = {"kind": kind, "message": e.public(), "at": time.time()}


def recent_failure(name: str, within_seconds: int = 900) -> dict | None:
    import time

    f = _recent_failures.get(name)
    if f and time.time() - f["at"] < within_seconds:
        return {**f, "seconds_ago": int(time.time() - f["at"])}
    return None


def provider_status(db: Session, user: User | None) -> list[dict]:
    configured = {p.name: p for p in available_providers(db, user)}
    configs = {c.provider: c for c in db.execute(select(ProviderConfig)).scalars()}
    creds = set()
    if user is not None:
        creds = {c.provider for c in db.execute(select(UserCredential).where(UserCredential.user_id == user.id)).scalars()}
    prefs = user_ai_prefs(user)
    out = []
    for i, name in enumerate(provider_order(user)):
        p = configured.get(name)
        d = _defaults(name)
        cfg = configs.get(name)
        out.append(
            {
                "name": name,
                "label": d.label,
                "priority": i + 1,
                "configured": p is not None,
                "source": p.source if p else None,
                "has_own_key": name in creds,
                "platform_key": _platform_provider(name) is not None,
                "admin_disabled": bool(cfg is not None and not cfg.enabled),
                "user_disabled": name in prefs["disabled"],
                "model": p.model if p else d.model,
                "fast_model": p.fast_model if p else d.fast_model,
                "allowed_models": list(cfg.allowed_models) if cfg and cfg.allowed_models else [],
                "recent_failure": recent_failure(name),
                "info": CATALOG[name].public(),
            }
        )
    return out


def user_id_str(user_id: uuid.UUID) -> str:
    return str(user_id)
