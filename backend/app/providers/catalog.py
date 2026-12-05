"""Maintained catalog of supported AI providers.

Every provider here speaks the OpenAI-compatible `/chat/completions` API, so one client
(`base.Provider`) serves them all. The catalog holds what cannot be discovered from the
provider's API: documentation and sign-up links, how authentication works, and what the free
tier is. Free-tier facts were checked against each provider's own documentation on the date in
`verified`; they change, so the UI always links to the source and shows that date.

Live facts (which models a key can use, whether the key works) are discovered at runtime with
`GET /models` where the provider offers it. Account quotas are never guessed: none of these
providers expose remaining quota through their OpenAI-compatible API, so Hive Code only reports
rate-limit and quota errors when a request actually hits them.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field

VERIFIED = "2026-12-05"

# free_tier.kind:
#   free     - usable at no cost with limits (no card needed)
#   trial    - free trial key with a small fixed allowance
#   local    - runs on your own machine, no account
#   paid     - requires prepaid credits or a paid plan for API use


@dataclass(frozen=True)
class ProviderInfo:
    name: str
    label: str
    base_url: str
    model: str
    fast_model: str
    docs_url: str
    signup_url: str
    keys_url: str
    auth: str  # api_key | api_key_and_account | none_or_url
    free_kind: str
    free_note: str
    source_url: str
    capabilities: tuple[str, ...] = ("chat", "streaming")
    models_endpoint: bool = True
    key_hint: str = ""
    extra_fields: tuple[str, ...] = field(default_factory=tuple)

    def public(self) -> dict:
        d = asdict(self)
        d["capabilities"] = list(self.capabilities)
        d["extra_fields"] = list(self.extra_fields)
        d["verified"] = VERIFIED
        return d


CATALOG: dict[str, ProviderInfo] = {
    "gemini": ProviderInfo(
        name="gemini", label="Google Gemini",
        base_url="https://generativelanguage.googleapis.com/v1beta/openai",
        model="gemini-flash-latest", fast_model="gemini-flash-lite-latest",
        docs_url="https://ai.google.dev/gemini-api/docs/openai",
        signup_url="https://aistudio.google.com/", keys_url="https://aistudio.google.com/apikey",
        auth="api_key", free_kind="free",
        free_note="Free tier with per-model rate limits through Google AI Studio. Free-tier prompts may be used by Google to improve its products.",
        source_url="https://ai.google.dev/gemini-api/docs/rate-limits",
        capabilities=("chat", "streaming", "json", "long_context", "vision"), key_hint="AIza…",
    ),
    "openrouter": ProviderInfo(
        name="openrouter", label="OpenRouter",
        base_url="https://openrouter.ai/api/v1", model="openrouter/free", fast_model="openrouter/free",
        docs_url="https://openrouter.ai/docs/quickstart", signup_url="https://openrouter.ai/",
        keys_url="https://openrouter.ai/settings/keys", auth="api_key", free_kind="free",
        free_note="Models ending in :free (and the openrouter/free router) cost nothing, with daily request limits that rise once you have bought credits.",
        source_url="https://openrouter.ai/docs/api-reference/limits",
        capabilities=("chat", "streaming", "json", "many_models"), key_hint="sk-or-…",
    ),
    "groq": ProviderInfo(
        name="groq", label="Groq",
        base_url="https://api.groq.com/openai/v1", model="openai/gpt-oss-120b", fast_model="openai/gpt-oss-20b",
        docs_url="https://console.groq.com/docs/openai", signup_url="https://console.groq.com/",
        keys_url="https://console.groq.com/keys", auth="api_key", free_kind="free",
        free_note="Free plan with per-model request and token rate limits. Llama 3.x models were retired on 2026-08-16.",
        source_url="https://console.groq.com/docs/rate-limits",
        capabilities=("chat", "streaming", "json", "fast"), key_hint="gsk_…",
    ),
    "mistral": ProviderInfo(
        name="mistral", label="Mistral AI",
        base_url="https://api.mistral.ai/v1", model="mistral-medium-latest", fast_model="mistral-small-latest",
        docs_url="https://docs.mistral.ai/api/", signup_url="https://console.mistral.ai/",
        keys_url="https://console.mistral.ai/api-keys", auth="api_key", free_kind="paid",
        free_note="Mistral's Free mode lets you create keys but API requests fail (HTTP 402) until you add prepaid credits or a paid plan.",
        source_url="https://docs.mistral.ai/admin/billing-usage/usage-limits",
        capabilities=("chat", "streaming", "json", "code"),
    ),
    "cohere": ProviderInfo(
        name="cohere", label="Cohere",
        base_url="https://api.cohere.ai/compatibility/v1", model="command-a-plus-05-2026", fast_model="command-r7b-12-2024",
        docs_url="https://docs.cohere.com/docs/compatibility-api", signup_url="https://dashboard.cohere.com/",
        keys_url="https://dashboard.cohere.com/api-keys", auth="api_key", free_kind="trial",
        free_note="Free trial keys: 1,000 API calls a month and 20 chat requests a minute.",
        source_url="https://docs.cohere.com/docs/rate-limits",
        capabilities=("chat", "streaming", "rag"), models_endpoint=False,
    ),
    "huggingface": ProviderInfo(
        name="huggingface", label="Hugging Face",
        base_url="https://router.huggingface.co/v1", model="openai/gpt-oss-120b:fastest", fast_model="openai/gpt-oss-20b:fastest",
        docs_url="https://huggingface.co/docs/inference-providers/en/tasks/chat-completion",
        signup_url="https://huggingface.co/join", keys_url="https://huggingface.co/settings/tokens",
        auth="api_key", free_kind="paid",
        free_note="Inference Providers include no monthly credits for free accounts; buy credits or use PRO ($2 of credits a month).",
        source_url="https://huggingface.co/docs/inference-providers/en/pricing",
        capabilities=("chat", "streaming", "many_models"), key_hint="hf_…",
    ),
    "cloudflare": ProviderInfo(
        name="cloudflare", label="Cloudflare Workers AI",
        base_url="https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1",
        model="@cf/meta/llama-3.1-8b-instruct", fast_model="@cf/meta/llama-3.1-8b-instruct",
        docs_url="https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility",
        signup_url="https://dash.cloudflare.com/sign-up", keys_url="https://dash.cloudflare.com/profile/api-tokens",
        auth="api_key_and_account", free_kind="free",
        free_note="10,000 Neurons a day at no charge on the Workers Free and Paid plans; resets at 00:00 UTC.",
        source_url="https://developers.cloudflare.com/workers-ai/platform/pricing/",
        capabilities=("chat", "streaming", "edge"), models_endpoint=False,
        extra_fields=("account_id",),
    ),
    "ollama": ProviderInfo(
        name="ollama", label="Ollama (local)",
        base_url="http://localhost:11434/v1", model="qwen2.5-coder:7b", fast_model="qwen2.5-coder:1.5b",
        docs_url="https://github.com/ollama/ollama/blob/main/docs/openai.md", signup_url="https://ollama.com/download",
        keys_url="https://ollama.com/download", auth="none_or_url", free_kind="local",
        free_note="Free and private: models run on your own computer or server. Needs a machine with enough memory.",
        source_url="https://ollama.com/",
        capabilities=("chat", "streaming", "offline", "private"), extra_fields=("base_url",),
    ),
}

PROVIDER_NAMES: tuple[str, ...] = tuple(CATALOG)
PROVIDER_LABELS: dict[str, str] = {k: v.label for k, v in CATALOG.items()}
DEFAULT_ORDER: tuple[str, ...] = ("gemini", "openrouter", "groq", "mistral", "cohere", "huggingface", "cloudflare", "ollama")


def cloudflare_base_url(account_id: str) -> str:
    return CATALOG["cloudflare"].base_url.replace("{account_id}", account_id)
