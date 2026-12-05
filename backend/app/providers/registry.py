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
from app.models import ProviderConfig, User, UserCredential
from app.providers.base import PROVIDER_NAMES, ChatResult, Provider, ProviderError, StreamEvent
from app.security.crypto import EncryptionUnavailable, decrypt_secret
from app.services import usage

log = logging.getLogger("hive.providers")

# Tests can replace provider construction with this hook. Never set in production.
provider_factory_override: Callable[[Session, User | None], list[Provider]] | None = None


def _platform_provider(name: str) -> Provider | None:
    s = get_settings()
    common = {"timeout": s.ai_timeout_seconds, "max_retries": s.ai_max_retries}
    if name == "gemini" and s.gemini_api_key:
        return Provider("gemini", s.gemini_base_url, s.gemini_api_key, s.gemini_model, s.gemini_fast_model, **common)
    if name == "openrouter" and s.openrouter_api_key:
        return Provider(
            "openrouter", s.openrouter_base_url, s.openrouter_api_key, s.openrouter_model, s.openrouter_fast_model,
            extra_headers={"HTTP-Referer": s.frontend_url, "X-Title": "Hive Code"}, **common,
        )
    if name == "groq" and s.groq_api_key:
        return Provider("groq", s.groq_base_url, s.groq_api_key, s.groq_model, s.groq_fast_model, **common)
    if name == "ollama" and s.ollama_base_url:
        return Provider("ollama", s.ollama_base_url, "", s.ollama_model, s.ollama_fast_model, **common)
    return None


def _defaults(name: str) -> Provider:
    s = get_settings()
    base = {
        "gemini": (s.gemini_base_url, s.gemini_model, s.gemini_fast_model),
        "openrouter": (s.openrouter_base_url, s.openrouter_model, s.openrouter_fast_model),
        "groq": (s.groq_base_url, s.groq_model, s.groq_fast_model),
        "ollama": (s.ollama_base_url or "http://localhost:11434/v1", s.ollama_model, s.ollama_fast_model),
    }[name]
    p = Provider(name, base[0], "", base[1], base[2], timeout=s.ai_timeout_seconds, max_retries=s.ai_max_retries)
    if name == "openrouter":
        p.extra_headers = {"HTTP-Referer": s.frontend_url, "X-Title": "Hive Code"}
    return p


def available_providers(db: Session, user: User | None) -> list[Provider]:
    if provider_factory_override is not None:
        return provider_factory_override(db, user)
    s = get_settings()
    configs = {c.provider: c for c in db.execute(select(ProviderConfig)).scalars()}
    creds: dict[str, UserCredential] = {}
    if user is not None:
        creds = {c.provider: c for c in db.execute(select(UserCredential).where(UserCredential.user_id == user.id)).scalars()}
    order = [n.strip() for n in s.provider_order.split(",") if n.strip() in PROVIDER_NAMES]
    order += [n for n in PROVIDER_NAMES if n not in order]
    result: list[Provider] = []
    for name in order:
        cfg = configs.get(name)
        if cfg is not None and not cfg.enabled:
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
        result.append(provider)
    return result


NO_PROVIDER_MESSAGE = (
    "No AI provider is set up yet. Add a free API key (Google Gemini, Groq or OpenRouter) "
    "in Settings → AI Providers, or ask the site owner to configure one."
)


def resolve(db: Session, user: User | None, selection: str = "auto") -> list[Provider]:
    providers = available_providers(db, user)
    if not providers:
        raise HTTPException(503, NO_PROVIDER_MESSAGE)
    if selection and selection != "auto":
        chosen = [p for p in providers if p.name == selection]
        if not chosen:
            raise HTTPException(400, f"{selection} is not configured. Pick Automatic or add a key in Settings.")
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
) -> ChatResult:
    """Non-streaming completion with automatic fallback across providers."""
    providers = resolve(db, user, selection)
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
            errors.append(e)
            continue
    raise HTTPException(502, " / ".join(e.public() for e in errors) or "All AI providers failed.")


def prepare_stream(db: Session, user: User, selection: str = "auto", max_tokens: int | None = None) -> tuple[list[Provider], int]:
    """Checks that can fail with a normal JSON error before a stream starts (no provider set up, usage limit)."""
    providers = resolve(db, user, selection)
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
) -> tuple[Provider, AsyncIterator[StreamEvent]]:
    """Start a stream, falling back to the next provider if one fails before the first token."""
    providers, max_tokens = prepare_stream(db, user, selection, max_tokens)
    errors: list[ProviderError] = []
    for p in providers:
        try:
            first, gen = await first_event(p, messages, model if (model and selection != "auto") else p.model, max_tokens)
        except ProviderError as e:
            log.warning("provider %s stream failed: %s", p.name, e)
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


def provider_status(db: Session, user: User | None) -> list[dict]:
    configured = {p.name: p for p in available_providers(db, user)}
    out = []
    for name in PROVIDER_NAMES:
        p = configured.get(name)
        out.append(
            {
                "name": name,
                "label": _defaults(name).label,
                "configured": p is not None,
                "source": p.source if p else None,
                "model": p.model if p else _defaults(name).model,
                "fast_model": p.fast_model if p else _defaults(name).fast_model,
            }
        )
    return out


def user_id_str(user_id: uuid.UUID) -> str:
    return str(user_id)
