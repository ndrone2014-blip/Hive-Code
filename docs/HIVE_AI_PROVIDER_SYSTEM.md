# Hive AI provider system

All providers are called through their OpenAI-compatible endpoints from the **server**; keys never reach the browser.

| Provider | Endpoint | Default model (fast) | Cost (checked 2026-12-05) | Models API |
|---|---|---|---|---|
| Google Gemini | generativelanguage.googleapis.com/v1beta/openai | gemini-flash-latest (flash-lite) | Free tier with rate limits; free-tier prompts may be used by Google | yes |
| OpenRouter | openrouter.ai/api/v1 | openrouter/free | `:free` models cost nothing, daily limits | yes |
| Groq | api.groq.com/openai/v1 | openai/gpt-oss-120b (gpt-oss-20b) | Free plan with rate limits (Llama 3.x retired 2026-08-16) | yes |
| Mistral | api.mistral.ai/v1 | mistral-medium-latest (small) | Paid: free mode returns HTTP 402 for API calls | yes |
| Cohere | api.cohere.ai/compatibility/v1 | command-a-plus-05-2026 (command-r7b) | Trial key: 1,000 calls/month, 20/min, not for production | no (catalog suggestions) |
| Hugging Face | router.huggingface.co/v1 | openai/gpt-oss-120b:fastest | Paid: free accounts get no monthly credits; PRO includes $2/month | yes |
| Cloudflare Workers AI | api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1 | @cf/meta/llama-3.1-8b-instruct | 10,000 Neurons/day free | no (catalog suggestions) |
| Ollama | your URL | qwen2.5-coder:7b | Runs on your machine | yes |

## How a request picks a provider
1. Order = the user's saved order, then `PROVIDER_ORDER`, then the catalog default.
2. Skip providers the admin disabled, the user turned off, or the project doesn't allow; refuse if the project has AI off.
3. For each provider use the user's own key first, otherwise the site's key from the environment.
4. Chat streams start immediately; a provider that hasn't sent a token in 20 s, or fails (429/5xx/402…), is skipped
   and the next one is tried. The failure kind is shown on the AI Providers page for 15 minutes.

## API
`GET /api/ai/catalog` · `GET /api/ai/providers` · `GET /api/ai/providers/{name}/models` · `POST /api/ai/providers/{name}/test`
· `GET|PUT /api/ai/preferences` · `POST|DELETE /api/ai/credentials` (Cloudflare needs `account_id`) ·
`GET|PUT /api/projects/{id}/ai-policy`.

## Testing a key
Providers with a models API are tested with `GET /models` (costs nothing). Cohere and Cloudflare are tested with a
1-token chat request, which counts as one request against the key.
