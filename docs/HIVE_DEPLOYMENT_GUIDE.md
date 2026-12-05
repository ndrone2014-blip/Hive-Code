# Hive Code deployment guide ($0)

The live setup (full steps in SETUP_GUIDE.md and DEPLOYMENT.md):

| Part | Service (free) | Notes |
|---|---|---|
| Website | Netlify project "hivecode" | `netlify.toml` at the repo root (base `frontend`, Next.js plugin), edge function `api-proxy` forwards `/api/*` with streaming. Free plan: 300 credits/month, hard stop. |
| Backend | Render web service from `infrastructure/deployment/render.yaml` | Docker; runs `alembic upgrade head` on every start, so migration 0003 applies itself. Sleeps after 15 minutes idle. |
| Database | Neon Postgres (us-east-2) | Also stores project files on free hosting. |

## Rule for this project
Nothing is pushed to the branch Netlify and Render deploy from until Nolan has seen screenshots and said OK, because
every push spends Netlify build credits and redeploys Render. New work goes on a separate local branch first.

## New environment variables (all optional, set on Render, never on Netlify)
`CLOUDFLARE_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `COHERE_API_KEY`, `MISTRAL_API_KEY`, `HUGGINGFACE_API_KEY`
(plus the existing `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `OLLAMA_BASE_URL`, `PROVIDER_ORDER`).
`ENCRYPTION_KEY` must stay the same, or saved keys, tokens and 2FA secrets can't be decrypted.

## Deploying this update (after approval)
1. Merge or push the `expansion` branch to the deploy branch.
2. Render rebuilds and runs migration 0003 automatically. Check `/api/health`.
3. Netlify rebuilds the frontend. Check the new pages: AI Providers, API Hub, Integrations, Plans.
4. Users who already saved keys keep them; nothing needs re-entering.
