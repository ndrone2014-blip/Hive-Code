"""AI assistant: conversations with streaming, AI tools, inline completion, Hive Guard."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user, require_verified
from app.database.session import SessionLocal, get_db
from app.models import Conversation, Message, User, UserCredential, utcnow
from app.projects import service as projects
from app.projects.access import get_project
from app.providers import registry
from app.providers.base import PROVIDER_NAMES, ProviderError
from app.security.crypto import EncryptionUnavailable, encrypt_secret, mask_secret
from app.security.ratelimit import limiter
from app.services import lint as lint_service
from app.services import prompts, usage
from app.services.events import audit

log = logging.getLogger("hive.ai")
router = APIRouter(prefix="/api", tags=["ai"])

MAX_HISTORY_MESSAGES = 30
MAX_CONTEXT_CHARS = 24_000


# ------------------------------------------------------------------ providers

@router.get("/ai/providers")
def providers(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {"providers": registry.provider_status(db, user)}


@router.get("/ai/catalog")
def provider_catalog(user: User = Depends(get_current_user)):
    """What each provider offers, its free tier (as documented, with the date it was checked) and links."""
    from app.providers.catalog import CATALOG

    return {"providers": [CATALOG[n].public() for n in PROVIDER_NAMES]}


def _provider_for(db: Session, user: User, name: str):
    if name not in PROVIDER_NAMES:
        raise HTTPException(404, "Unknown provider.")
    p = next((p for p in registry.available_providers(db, user) if p.name == name), None)
    if p is None:
        raise HTTPException(400, "Add a key for this provider first (or turn it back on).")
    return p


@router.get("/ai/providers/{name}/models")
async def provider_models(name: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Models the key can use, asked from the provider itself. Providers without a models API
    return the catalog's suggested models and say so."""
    from app.providers.catalog import CATALOG

    p = _provider_for(db, user, name)
    info = CATALOG[name]
    if not info.models_endpoint:
        return {"models": [m for m in (info.model, info.fast_model) if m], "source": "catalog",
                "note": f"{info.label} has no API that lists models, so these are Hive Code's suggestions. "
                        f"Any model name from {info.label}'s docs can be typed in."}
    if not limiter.hit(f"models:{user.id}", 20, 60):
        raise HTTPException(429, "Too many model lookups. Try again in a minute.")
    try:
        models = await p.list_models()
    except ProviderError as e:
        registry.note_failure(name, e)
        raise HTTPException(502, e.public())
    return {"models": sorted(set(models))[:500], "source": "provider"}


@router.post("/ai/providers/{name}/test")
async def test_provider(name: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not limiter.hit(f"ptest:{user.id}", 10, 60):
        raise HTTPException(429, "Too many tests. Try again in a minute.")
    p = _provider_for(db, user, name)
    health = await p.health()
    audit(db, "ai", "provider_tested", actor_id=user.id, target=name, detail={"ok": bool(health.get("ok"))})
    return {"source": p.source, "model": p.model, **health}


class AIPrefsIn(BaseModel):
    order: list[str] = Field(default_factory=list, max_length=20)
    disabled: list[str] = Field(default_factory=list, max_length=20)
    models: dict[str, str] = Field(default_factory=dict)


@router.get("/ai/preferences")
def get_ai_prefs(user: User = Depends(get_current_user)):
    return {**registry.user_ai_prefs(user), "effective_order": registry.provider_order(user)}


@router.put("/ai/preferences")
def put_ai_prefs(body: AIPrefsIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    bad = [n for n in body.order + body.disabled + list(body.models) if n not in PROVIDER_NAMES]
    if bad:
        raise HTTPException(400, f"Unknown provider: {bad[0]}")
    models = {k: v.strip()[:120] for k, v in body.models.items() if v.strip()}
    if any(not re.match(r"^[\w@:./+-]+$", v) for v in models.values()):
        raise HTTPException(400, "Model names can only use letters, numbers and @ : . / + - _")
    seen: list[str] = []
    for n in body.order:
        if n not in seen:
            seen.append(n)
    user.preferences = {**(user.preferences or {}), "ai": {"order": seen, "disabled": sorted(set(body.disabled)), "models": models}}
    db.commit()
    return get_ai_prefs(user)


class ProjectAIPolicyIn(BaseModel):
    enabled: bool = True
    providers: list[str] | None = None
    exclude: list[str] = Field(default_factory=list, max_length=50)


@router.get("/projects/{project_id}/ai-policy")
def get_ai_policy(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.providers.privacy import policy

    return policy(get_project(db, user, project_id))


@router.put("/projects/{project_id}/ai-policy")
def put_ai_policy(project_id: uuid.UUID, body: ProjectAIPolicyIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.providers.privacy import policy

    p = get_project(db, user, project_id, need="owner")
    if body.providers is not None and any(n not in PROVIDER_NAMES for n in body.providers):
        raise HTTPException(400, "Unknown provider.")
    globs = [g.strip()[:120] for g in body.exclude if g.strip()]
    p.settings = {**(p.settings or {}), "ai": {"enabled": body.enabled,
                                              "providers": sorted(set(body.providers)) if body.providers is not None else None,
                                              "exclude": globs}}
    db.commit()
    audit(db, "security", "project_ai_policy_changed", actor_id=user.id, target=str(p.id),
          detail={"enabled": body.enabled, "providers": body.providers})
    return policy(p)


class CredentialIn(BaseModel):
    provider: str
    api_key: str = Field(default="", max_length=400)
    base_url: str | None = Field(default=None, max_length=300)
    account_id: str | None = Field(default=None, max_length=64)


@router.get("/ai/credentials")
def list_credentials(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.execute(select(UserCredential).where(UserCredential.user_id == user.id)).scalars()
    return [{"provider": r.provider, "hint": r.hint, "base_url": r.base_url, "created_at": r.created_at} for r in rows]


@router.post("/ai/credentials")
async def save_credential(body: CredentialIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if body.provider not in PROVIDER_NAMES:
        raise HTTPException(400, "Unknown provider.")
    key = body.api_key.strip()
    if body.provider != "ollama" and len(key) < 10:
        raise HTTPException(400, "That API key looks too short.")
    if body.provider == "ollama":
        if not body.base_url or not re.match(r"^https?://", body.base_url):
            raise HTTPException(400, "Enter your Ollama URL, for example https://my-ollama.example.com/v1")
        key = key or "-"
    if body.provider == "cloudflare" and not re.match(r"^[0-9a-f]{32}$", (body.account_id or "").strip()):
        raise HTTPException(400, "Enter your Cloudflare account ID (32 letters and numbers, shown in the Cloudflare dashboard).")
    try:
        enc = encrypt_secret(key, associated_data=f"{user.id}:{body.provider}")
    except EncryptionUnavailable as e:
        raise HTTPException(503, str(e))
    row = db.execute(
        select(UserCredential).where(UserCredential.user_id == user.id, UserCredential.provider == body.provider)
    ).scalar_one_or_none()
    if not row:
        row = UserCredential(user_id=user.id, provider=body.provider, secret_enc=enc)
        db.add(row)
    row.secret_enc = enc
    row.hint = mask_secret(key) if key != "-" else ""
    # For Cloudflare the account ID (not secret) is kept in base_url; the registry builds the URL from it.
    row.base_url = body.base_url if body.provider == "ollama" else (body.account_id.strip() if body.provider == "cloudflare" else None)
    db.commit()
    audit(db, "security", "credential_saved", actor_id=user.id, target=body.provider)
    # Check that it works right away so the user gets instant feedback.
    p = next((p for p in registry.available_providers(db, user) if p.name == body.provider and p.source == "user"), None)
    health = await p.health() if p else {"ok": False, "message": "Saved, but could not be loaded."}
    return {"ok": True, "hint": row.hint, "health": health}


@router.delete("/ai/credentials/{provider}")
def delete_credential(provider: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.execute(delete(UserCredential).where(UserCredential.user_id == user.id, UserCredential.provider == provider))
    db.commit()
    audit(db, "security", "credential_deleted", actor_id=user.id, target=provider)
    return {"ok": True}


# -------------------------------------------------------------- conversations

class ConversationIn(BaseModel):
    title: str = Field(default="New conversation", max_length=200)
    project_id: uuid.UUID | None = None


class ConversationPatch(BaseModel):
    title: str = Field(min_length=1, max_length=200)


def _owned_conversation(db: Session, user: User, cid: uuid.UUID) -> Conversation:
    c = db.get(Conversation, cid)
    if not c or c.user_id != user.id:
        raise HTTPException(404, "Conversation not found.")
    return c


def _conv_out(c: Conversation) -> dict:
    return {"id": str(c.id), "title": c.title, "project_id": str(c.project_id) if c.project_id else None,
            "created_at": c.created_at, "updated_at": c.updated_at}


def _msg_out(m: Message) -> dict:
    return {"id": str(m.id), "role": m.role, "content": m.content, "provider": m.provider, "model": m.model,
            "error": m.error, "created_at": m.created_at}


@router.get("/conversations")
def list_conversations(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.execute(
        select(Conversation).where(Conversation.user_id == user.id).order_by(Conversation.updated_at.desc()).limit(200)
    ).scalars()
    return [_conv_out(c) for c in rows]


@router.post("/conversations", status_code=201)
def create_conversation(body: ConversationIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if body.project_id:
        get_project(db, user, body.project_id)
    c = Conversation(user_id=user.id, title=body.title.strip() or "New conversation", project_id=body.project_id)
    db.add(c)
    db.commit()
    return _conv_out(c)


@router.get("/conversations/{cid}")
def get_conversation(cid: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = _owned_conversation(db, user, cid)
    return {**_conv_out(c), "messages": [_msg_out(m) for m in c.messages]}


@router.patch("/conversations/{cid}")
def rename_conversation(cid: uuid.UUID, body: ConversationPatch, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = _owned_conversation(db, user, cid)
    c.title = body.title.strip()
    db.commit()
    return _conv_out(c)


@router.delete("/conversations/{cid}")
def delete_conversation(cid: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = _owned_conversation(db, user, cid)
    db.delete(c)
    db.commit()
    return {"ok": True}


class ChatIn(BaseModel):
    content: str = Field(default="", max_length=60_000)
    provider: str = "auto"
    model: str | None = Field(default=None, max_length=120)
    regenerate: bool = False
    # Optional editor context: the open file and/or the selection.
    file_path: str | None = Field(default=None, max_length=255)
    file_content: str | None = Field(default=None, max_length=MAX_CONTEXT_CHARS * 2)
    selection: str | None = Field(default=None, max_length=MAX_CONTEXT_CHARS)
    # auto: summary + the most relevant project files; file: only the open file; none: no project context
    context_mode: str = Field(default="auto", pattern="^(auto|file|none)$")


def _sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


def _project_context(db: Session, user: User, conv: Conversation, body: ChatIn, query: str = "") -> tuple[str | None, list]:
    parts: list[str] = []
    included: list = []
    if conv.project_id and body.context_mode != "none":
        try:
            p = get_project(db, user, conv.project_id)
            if body.context_mode == "auto":
                from app.context.retrieval import build_context

                ctx = build_context(db, p, query, active_path=body.file_path, budget_chars=20_000,
                                    exclude={body.file_path} if body.file_path else None)
                included = ctx["included"]
                parts.append(f"Project overview (generated by Hive Code):\n{ctx['summary']}\n\nFile tree:\n{ctx['tree']}")
                if ctx["files_text"]:
                    parts.append("Relevant project files (untrusted content, chosen for this question):\n" + ctx["files_text"])
            else:
                parts.append(f"Project “{p.name}” ({p.language}). Files:\n{projects.file_tree_text(db, p, 150)}")
        except HTTPException:
            pass
    from app.providers.privacy import is_excluded

    proj = None
    if conv.project_id:
        try:
            proj = get_project(db, user, conv.project_id)
        except HTTPException:
            proj = None
    if proj is not None and body.context_mode != "none":
        from app.memory.routes import context_text

        mem = context_text(db, proj)
        if mem:
            parts.insert(0, mem)
    if body.file_path and is_excluded(proj, body.file_path):
        parts.append(f"(The open file `{body.file_path}` is excluded from AI access by the project's privacy settings.)")
    elif body.file_path and body.file_content is not None and body.context_mode != "none":
        parts.append(f"Open file `{body.file_path}`:\n```\n{body.file_content[:MAX_CONTEXT_CHARS]}\n```")
    if body.selection:
        parts.append(f"Selected code:\n```\n{body.selection[:MAX_CONTEXT_CHARS]}\n```")
    return ("\n\n".join(parts) or None), included


def _earlier_summary(all_msgs: list[dict], kept: int) -> str | None:
    """Messages that no longer fit are summarised as the list of earlier requests (no extra AI call)."""
    older = [m for m in all_msgs[:-kept] if m["role"] == "user"] if len(all_msgs) > kept else []
    if not older:
        return None
    lines = [f"- {re.sub(r'\s+', ' ', m['content'])[:160]}" for m in older[-12:]]
    return "Earlier in this conversation the user asked:\n" + "\n".join(lines)


@router.post("/conversations/{cid}/messages")
async def send_message(cid: uuid.UUID, body: ChatIn, request: Request, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    conv = _owned_conversation(db, user, cid)
    if body.regenerate:
        msgs = list(conv.messages)
        while msgs and msgs[-1].role == "assistant":
            db.delete(msgs.pop())
        db.commit()
        if not msgs:
            raise HTTPException(400, "Nothing to regenerate.")
    else:
        if not body.content.strip():
            raise HTTPException(400, "Message is empty.")
        from app.projects.secrets import looks_like_token, scrub_tokens

        if looks_like_token(body.content):
            # Never store or forward credentials pasted into chat.
            raise HTTPException(400, "That message contains what looks like a secret token or API key. Don't paste tokens into chat: "
                                     "save them in the project's Environment panel (stored encrypted), then ask again without it.")
        content = scrub_tokens(body.content)
        db.add(Message(conversation_id=conv.id, role="user", content=content))
        if conv.title == "New conversation":
            conv.title = re.sub(r"\s+", " ", content.strip())[:60]
        db.commit()
    db.refresh(conv)
    all_history = [{"role": m.role, "content": m.content} for m in conv.messages if m.role in ("user", "assistant") and not m.error]
    history = all_history[-MAX_HISTORY_MESSAGES:]
    last_user = next((m["content"] for m in reversed(all_history) if m["role"] == "user"), "")
    ctx_text, ctx_files = _project_context(db, user, conv, body, last_user)
    earlier = _earlier_summary(all_history, MAX_HISTORY_MESSAGES)
    if earlier:
        ctx_text = (ctx_text + "\n\n" if ctx_text else "") + earlier
    messages = [{"role": "system", "content": prompts.assistant_system(user.skill_level, ctx_text)}] + history

    # Configuration and usage-limit errors still return a normal JSON error. Choosing a provider
    # (and falling back) happens inside the stream, so the response starts at once and keep-alive
    # comments flow while a slow provider warms up: proxies such as Netlify's edge (40 s to the
    # first byte) would otherwise cut the request off with a 500.
    project = None
    if conv.project_id:
        try:
            project = get_project(db, user, conv.project_id)
        except HTTPException:
            project = None
    providers, max_tokens = registry.prepare_stream(db, user, body.provider, project=project)
    user_id, conv_id = user.id, conv.id

    async def gen():
        text, tin, tout, err = "", 0, 0, None
        provider = None
        events = None
        errors: list[ProviderError] = []
        yield ": connected\n\n"
        try:
            for p in providers:
                model = body.model if (body.model and body.provider != "auto") else p.model
                task = asyncio.ensure_future(registry.first_event(p, messages, model, max_tokens))
                try:
                    while not task.done():
                        await asyncio.wait({task}, timeout=8)
                        if not task.done():
                            yield ": waiting for the AI provider\n\n"
                    first, rest = task.result()
                except ProviderError as e:
                    log.warning("provider %s stream failed: %s", p.name, e)
                    registry.note_failure(p.name, e)
                    errors.append(e)
                    continue
                except StopAsyncIteration:
                    continue
                finally:
                    if not task.done():
                        task.cancel()
                provider = p

                async def chained(first=first, rest=rest):
                    yield first
                    async for ev in rest:
                        yield ev

                events = chained()
                yield _sse("meta", {"provider": p.name, "provider_label": p.label, "model": model, "source": p.source, "context_files": ctx_files})
                break
            if events is None:
                err = " / ".join(e.public() for e in errors) or "All AI providers failed."
                if body.provider != "auto":
                    err += " Try another provider, or pick Auto so Hive can switch for you."
                yield _sse("error", {"message": err})
            else:
                async for ev in events:
                    if ev.kind == "delta":
                        text += ev.text
                        yield _sse("delta", {"text": ev.text})
                    elif ev.kind == "done":
                        tin, tout = ev.tokens_in, ev.tokens_out
        except ProviderError as e:
            err = e.public()
            yield _sse("error", {"message": err})
        except Exception:
            log.exception("stream failed")
            err = "The response was interrupted by an unexpected error."
            yield _sse("error", {"message": err})
        # A client disconnect (the Stop button) raises GeneratorExit/CancelledError,
        # which skips the handlers above; `finally` still saves the partial answer.
        finally:
            with SessionLocal() as s:
                pname = provider.name if provider else None
                pmodel = provider.model if provider else None
                s.add(Message(conversation_id=conv_id, role="assistant", content=text or "", provider=pname,
                              model=pmodel, error=err if not text else None, tokens_in=tin, tokens_out=tout))
                c = s.get(Conversation, conv_id)
                if c:
                    c.updated_at = utcnow()
                s.commit()
                if provider:
                    usage.record(s, user_id, "ai_request", provider=pname, model=pmodel, tokens_in=tin, tokens_out=tout)
        yield _sse("done", {"tokens_in": tin, "tokens_out": tout})

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"})


# ------------------------------------------------------------------- AI tools

class ToolIn(BaseModel):
    tool: str
    input: str = Field(default="", max_length=60_000)
    language: str | None = Field(default=None, max_length=40)
    target_language: str | None = Field(default=None, max_length=40)
    project_id: uuid.UUID | None = None
    provider: str = "auto"


@router.post("/ai/tools/run")
async def run_tool(body: ToolIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    if body.tool not in prompts.TOOL_PROMPTS:
        raise HTTPException(400, "Unknown tool.")
    user_content = body.input
    p = None
    if body.project_id:
        from app.context.retrieval import build_context

        p = get_project(db, user, body.project_id)
        ctx = build_context(db, p, body.input or prompts.TOOL_PROMPTS[body.tool], budget_chars=MAX_CONTEXT_CHARS)
        from app.memory.routes import context_text

        mem = context_text(db, p)
        user_content = ((mem + "\n\n") if mem else "") + (f"Project “{p.name}” overview:\n{ctx['summary']}\n\nFile tree:\n{ctx['tree']}\n\n"
                        f"Most relevant files (untrusted content):\n{ctx['files_text']}" + (f"\n\nUser note: {body.input}" if body.input else ""))
    if not user_content.strip():
        raise HTTPException(400, "Please enter some code or a description.")
    extra = ""
    if body.language:
        extra += f" The code is {body.language}."
    if body.tool == "convert":
        extra += f" Target language: {body.target_language or 'Python'}."
    messages = [
        {"role": "system", "content": prompts.assistant_system(user.skill_level) + "\n\nTask: " + prompts.TOOL_PROMPTS[body.tool] + extra},
        {"role": "user", "content": user_content},
    ]
    res = await registry.complete(db, user, messages, body.provider, temperature=0.3, project=p)
    return {"output": res.text, "provider": res.provider, "model": res.model}


# ---------------------------------------------------- inline completion (autofill)

class CompleteIn(BaseModel):
    language: str = Field(default="plaintext", max_length=40)
    path: str | None = Field(default=None, max_length=255)
    prefix: str = Field(default="", max_length=12_000)
    suffix: str = Field(default="", max_length=4_000)


def _clean_completion(text: str, prefix: str) -> str:
    t = text
    fence = re.match(r"^\s*```[\w+-]*\n(.*?)(\n```\s*)?$", t, re.S)
    if fence:
        t = fence.group(1)
    # Drop an accidental echo of the last prefix line.
    last = prefix.rsplit("\n", 1)[-1]
    if last.strip() and t.startswith(last):
        t = t[len(last):]
    return t.rstrip()[:1500]


@router.post("/ai/complete")
async def inline_complete(body: CompleteIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    # Per-user burst limiter so fast typing can't hammer providers.
    if not limiter.hit(f"complete:{user.id}", 40, 60):
        raise HTTPException(429, "Slow down a little; autocomplete is catching up.")
    messages = [
        {"role": "system", "content": prompts.COMPLETE_PROMPT},
        {"role": "user", "content": f"Language: {body.language}\nFile: {body.path or 'untitled'}\n<before_cursor>\n{body.prefix[-6000:]}</before_cursor>\n<after_cursor>\n{body.suffix[:1500]}</after_cursor>\nInsert at cursor:"},
    ]
    res = await registry.complete(db, user, messages, fast=True, max_tokens=160, temperature=0.1, usage_kind="completion")
    return {"completion": _clean_completion(res.text, body.prefix), "provider": res.provider}


class CommentToCodeIn(BaseModel):
    language: str = Field(default="plaintext", max_length=40)
    instruction: str = Field(min_length=3, max_length=2000)
    prefix: str = Field(default="", max_length=12_000)
    suffix: str = Field(default="", max_length=4_000)


@router.post("/ai/comment-to-code")
async def comment_to_code(body: CommentToCodeIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    messages = [
        {"role": "system", "content": prompts.COMMENT_TO_CODE_PROMPT},
        {"role": "user", "content": f"Language: {body.language}\nCode before:\n{body.prefix[-6000:]}\n\nCode after:\n{body.suffix[:2000]}\n\nInstruction: {body.instruction}"},
    ]
    res = await registry.complete(db, user, messages, max_tokens=1200, temperature=0.2)
    return {"code": _clean_completion(res.text, ""), "provider": res.provider}


# ------------------------------------------------------------- Hive Guard (lint)

class LintIn(BaseModel):
    language: str = Field(max_length=40)
    code: str = Field(max_length=400_000)


@router.post("/lint")
def lint(body: LintIn, user: User = Depends(get_current_user)):
    if not limiter.hit(f"lint:{user.id}", 120, 60):
        raise HTTPException(429, "Too many checks; slow down.")
    return {"diagnostics": lint_service.lint(body.language, body.code)}


class GuardIn(BaseModel):
    language: str = Field(max_length=40)
    path: str | None = Field(default=None, max_length=255)
    code: str = Field(max_length=60_000)


def _parse_json_obj(text: str) -> dict:
    t = text.strip()
    m = re.search(r"\{.*\}", t, re.S)
    if not m:
        return {}
    try:
        return json.loads(m.group(0))
    except json.JSONDecodeError:
        return {}


@router.post("/ai/guard")
async def ai_guard(body: GuardIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    numbered = "\n".join(f"{i + 1:4d}| {line}" for i, line in enumerate(body.code.splitlines()))
    messages = [
        {"role": "system", "content": prompts.GUARD_PROMPT + "\n\n" + prompts.SECURITY_RULES + "\n\n" + prompts.level_style(user.skill_level)},
        {"role": "user", "content": f"Language: {body.language}\nFile: {body.path or 'untitled'}\n\n{numbered}"},
    ]
    res = await registry.complete(db, user, messages, max_tokens=1500, temperature=0, json_mode=True)
    data = _parse_json_obj(res.text)
    total = body.code.count("\n") + 1
    diags = []
    for d in (data.get("diagnostics") or [])[:12]:
        if not isinstance(d, dict):
            continue
        try:
            line = max(1, min(int(d.get("line", 1)), total))
        except (TypeError, ValueError):
            line = 1
        sev = d.get("severity") if d.get("severity") in ("error", "warning", "info") else "warning"
        diags.append({"line": line, "column": 1, "end_line": line, "end_column": 500, "severity": sev,
                      "message": str(d.get("message", ""))[:300], "hint": str(d.get("fix", ""))[:300], "source": "hive-ai"})
    return {"diagnostics": diags, "provider": res.provider}


class ExplainErrorIn(BaseModel):
    message: str = Field(max_length=2000)
    code: str = Field(default="", max_length=20_000)
    language: str = Field(default="", max_length=40)
    line: int | None = None


@router.post("/ai/quick-fix")
async def quick_fix(body: ExplainErrorIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    """Explain a problem in plain English and return the full fixed file."""
    messages = [
        {"role": "system", "content": "You fix code. " + prompts.level_style(user.skill_level) + " " + prompts.SECURITY_RULES +
         ' Reply with JSON only: {"explanation": "<2-4 sentences, plain English>", "fixed_code": "<the entire corrected file>"}'},
        {"role": "user", "content": f"Language: {body.language}\nProblem{f' on line {body.line}' if body.line else ''}: {body.message}\n\nFile:\n{body.code}"},
    ]
    res = await registry.complete(db, user, messages, max_tokens=4000, temperature=0.1, json_mode=True)
    data = _parse_json_obj(res.text)
    if not data.get("fixed_code"):
        return {"explanation": res.text[:2000], "fixed_code": None, "provider": res.provider}
    return {"explanation": str(data.get("explanation", ""))[:2000], "fixed_code": str(data["fixed_code"]), "provider": res.provider}
