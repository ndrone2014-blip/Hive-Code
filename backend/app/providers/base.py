"""AI provider abstraction.

Every supported provider (see `catalog.py`) exposes an OpenAI-compatible
`/chat/completions` endpoint, so one well-tested client covers them all. Each
provider still gets its own name, base URL, models, headers and health check.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import AsyncIterator
from dataclasses import dataclass, field

import httpx

log = logging.getLogger("hive.providers")

from app.providers.catalog import CATALOG, PROVIDER_LABELS, PROVIDER_NAMES  # noqa: F401  (re-exported)


class ProviderError(Exception):
    def __init__(self, provider: str, message: str, status: int | None = None, retryable: bool = False):
        super().__init__(message)
        self.provider = provider
        self.status = status
        self.retryable = retryable

    def public(self) -> str:
        # Never echo upstream bodies verbatim (they can contain request details).
        if self.status == 401 or self.status == 403:
            return f"{PROVIDER_LABELS.get(self.provider, self.provider)} rejected the API key."
        if self.status == 429:
            return f"{PROVIDER_LABELS.get(self.provider, self.provider)} rate limit or free quota reached. Try again later."
        if self.status == 404:
            return f"{PROVIDER_LABELS.get(self.provider, self.provider)} does not offer the selected model."
        if self.status == 402:
            return f"{PROVIDER_LABELS.get(self.provider, self.provider)} needs credits or a paid plan for API use."
        return f"{PROVIDER_LABELS.get(self.provider, self.provider)} error: {str(self)[:200]}"


@dataclass
class ChatResult:
    text: str
    provider: str
    model: str
    tokens_in: int = 0
    tokens_out: int = 0


@dataclass
class StreamEvent:
    kind: str  # delta | done
    text: str = ""
    tokens_in: int = 0
    tokens_out: int = 0


@dataclass
class Provider:
    name: str
    base_url: str
    api_key: str = ""
    model: str = ""
    fast_model: str = ""
    timeout: float = 60.0
    max_retries: int = 1
    source: str = "platform"  # platform | user
    extra_headers: dict = field(default_factory=dict)

    @property
    def label(self) -> str:
        return PROVIDER_LABELS.get(self.name, self.name)

    def _headers(self) -> dict:
        h = {"Content-Type": "application/json", **self.extra_headers}
        if self.api_key:
            h["Authorization"] = f"Bearer {self.api_key}"
        return h

    def _url(self, path: str) -> str:
        return self.base_url.rstrip("/") + path

    def _body(self, messages: list[dict], model: str | None, max_tokens: int, temperature: float, stream: bool, json_mode: bool) -> dict:
        body: dict = {
            "model": model or self.model,
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "stream": stream,
        }
        if stream and self.name in ("openrouter", "groq", "gemini"):
            body["stream_options"] = {"include_usage": True}
        if json_mode and self.name != "ollama":
            body["response_format"] = {"type": "json_object"}
        return body

    def _raise_for(self, resp: httpx.Response) -> None:
        if resp.status_code < 400:
            return
        retryable = resp.status_code in (408, 409, 425, 429, 500, 502, 503, 504)
        try:
            data = resp.json()
            err = data.get("error") if isinstance(data, dict) else None
            msg = (err.get("message") if isinstance(err, dict) else None) or (data[0]["error"]["message"] if isinstance(data, list) else None) or resp.reason_phrase
        except Exception:
            msg = resp.reason_phrase or f"HTTP {resp.status_code}"
        raise ProviderError(self.name, str(msg)[:300], status=resp.status_code, retryable=retryable)

    async def complete(
        self,
        messages: list[dict],
        model: str | None = None,
        max_tokens: int = 2048,
        temperature: float = 0.2,
        json_mode: bool = False,
    ) -> ChatResult:
        attempt = 0
        while True:
            try:
                async with httpx.AsyncClient(timeout=self.timeout) as client:
                    resp = await client.post(
                        self._url("/chat/completions"),
                        headers=self._headers(),
                        json=self._body(messages, model, max_tokens, temperature, False, json_mode),
                    )
                    if resp.status_code == 400 and json_mode:
                        # Some models reject response_format; retry once without it.
                        json_mode = False
                        resp = await client.post(
                            self._url("/chat/completions"),
                            headers=self._headers(),
                            json=self._body(messages, model, max_tokens, temperature, False, False),
                        )
                    self._raise_for(resp)
                    data = resp.json()
                choice = (data.get("choices") or [{}])[0]
                text = (choice.get("message") or {}).get("content") or ""
                u = data.get("usage") or {}
                return ChatResult(
                    text=text,
                    provider=self.name,
                    model=data.get("model") or model or self.model,
                    tokens_in=int(u.get("prompt_tokens") or 0),
                    tokens_out=int(u.get("completion_tokens") or 0),
                )
            except ProviderError as e:
                if e.retryable and e.status != 429 and attempt < self.max_retries:
                    attempt += 1
                    await asyncio.sleep(0.8 * attempt)
                    continue
                raise
            except (httpx.TimeoutException, httpx.TransportError) as e:
                if attempt < self.max_retries:
                    attempt += 1
                    await asyncio.sleep(0.8 * attempt)
                    continue
                raise ProviderError(self.name, f"connection problem ({type(e).__name__})", retryable=True) from e

    async def stream(
        self, messages: list[dict], model: str | None = None, max_tokens: int = 2048, temperature: float = 0.3
    ) -> AsyncIterator[StreamEvent]:
        tokens_in = tokens_out = 0
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(self.timeout, read=self.timeout)) as client:
                async with client.stream(
                    "POST",
                    self._url("/chat/completions"),
                    headers=self._headers(),
                    json=self._body(messages, model, max_tokens, temperature, True, False),
                ) as resp:
                    if resp.status_code >= 400:
                        await resp.aread()
                        self._raise_for(resp)
                    async for line in resp.aiter_lines():
                        if not line or not line.startswith("data:"):
                            continue
                        payload = line[5:].strip()
                        if payload == "[DONE]":
                            break
                        try:
                            chunk = json.loads(payload)
                        except json.JSONDecodeError:
                            continue
                        if isinstance(chunk, dict) and chunk.get("error"):
                            err = chunk["error"]
                            raise ProviderError(self.name, str(err.get("message", err))[:300] if isinstance(err, dict) else str(err)[:300])
                        u = chunk.get("usage")
                        if u:
                            tokens_in = int(u.get("prompt_tokens") or tokens_in)
                            tokens_out = int(u.get("completion_tokens") or tokens_out)
                        for ch in chunk.get("choices") or []:
                            delta = (ch.get("delta") or {}).get("content")
                            if delta:
                                yield StreamEvent("delta", text=delta)
        except (httpx.TimeoutException, httpx.TransportError) as e:
            raise ProviderError(self.name, f"connection problem ({type(e).__name__})", retryable=True) from e
        yield StreamEvent("done", tokens_in=tokens_in, tokens_out=tokens_out)

    async def list_models(self) -> list[str]:
        """Models this key can use, from the provider's own `GET /models` (raises ProviderError)."""
        try:
            async with httpx.AsyncClient(timeout=10) as client:
                resp = await client.get(self._url("/models"), headers=self._headers())
        except httpx.HTTPError as e:
            raise ProviderError(self.name, f"unreachable ({type(e).__name__})", retryable=True) from e
        self._raise_for(resp)
        data = resp.json()
        items = data.get("data") if isinstance(data, dict) else data
        if not isinstance(items, list):
            items = (data.get("models") or []) if isinstance(data, dict) else []
        out = []
        for m in items:
            mid = (m.get("id") or m.get("name")) if isinstance(m, dict) else (m if isinstance(m, str) else None)
            if mid:
                out.append(str(mid))
        return sorted(set(out))[:500]

    async def health(self) -> dict:
        """Check the key works. Uses `GET /models` where the provider has it, otherwise the
        smallest possible chat request (which counts as one request against the key's limits)."""
        info = CATALOG.get(self.name)
        try:
            if info is None or info.models_endpoint:
                models = await self.list_models()
                return {"ok": True, "models": models[:200], "method": "models"}
            await self.complete([{"role": "user", "content": "ping"}], max_tokens=1, temperature=0)
            return {"ok": True, "models": [], "method": "chat"}
        except ProviderError as e:
            return {"ok": False, "status": e.status, "message": e.public()}
        except Exception as e:
            return {"ok": False, "message": f"{self.label} is unreachable ({type(e).__name__})."}
