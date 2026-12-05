# Architecture

```
 Browser ──────────────► Next.js frontend (Netlify / container)
   │  same origin           │  /api/*  rewrite
   │                        ▼
   │                   FastAPI backend ──► PostgreSQL (users, projects, files*, chats, runs, audit)
   │  wss (ticket)          │   │
   └───────────────────────►│   ├──► AI providers (Gemini · Groq · OpenRouter · Ollama), OpenAI-compatible APIs
                            │   ├──► Google OAuth / Drive API
                            │   └──► Execution runner (optional) ──► docker run (sandbox image, no network)
   Web Workers in the browser: JS/TS (sucrase) and Python (Pyodide) runners
   * file contents live in Postgres (STORAGE_BACKEND=database) or a local folder (local)
```

## Frontend (`frontend/`)

- **Next.js 16 App Router**, React 19, Tailwind 4 (theme tokens in `app/globals.css`), lucide icons.
- `lib/api.ts`: fetch wrapper that sends cookies and the `X-CSRF-Token` header, SSE reader for
  streamed AI replies, and `openSocket` (gets a ticket from `/api/ws-ticket`, reconnects).
- `lib/auth.tsx`: current user context. `components/AppShell.tsx` guards app pages and sends
  unverified or un-onboarded users to the right place.
- **Workspace** (`app/workspace/[id]/page.tsx` + `features/workspace/`):
  - Monaco is self-hosted from `public/monaco` (copied from `node_modules` by
    `scripts-copy-assets.mjs`), one model per file, tabs, autosave.
  - `monacoSetup.ts`: Hive theme, stricter JS/TS diagnostics, Emmet, snippets, AI inline
    completions, and code actions (Fix with Hive AI / Explain) on every marker.
  - `diagnostics.ts`: local HTML checker plus server lint (`/api/lint`) for Python, JSON, Lua and
    bracket balance; results become Monaco markers and the Problems panel.
  - `runner.ts`: Web Worker runners. JS/TS are transpiled with sucrase and get a small CommonJS
    `require`; Python uses Pyodide (self-hosted in `public/pyodide`) with stdin and pytest support.
    `buildPreview` inlines local CSS/JS into a sandboxed iframe with a console bridge.
  - Panels: file tree, terminal (commands go to the sandbox), problems, tests, preview,
    assistant chat, agent, history.
- **Onboarding** (`app/welcome`): 8-question skill check → goals and languages → skill level
  stored on the user and used by every AI prompt.

## Backend (`backend/app`)

| Module | Role |
|--------|------|
| `core/config.py` | All settings from env vars (pydantic-settings) |
| `database/`, `models/` | SQLAlchemy 2 models; Alembic migrations in `alembic/` |
| `security/` | Argon2id, token hashing, AES-GCM secrets, HMAC tickets, rate limiter, path normalisation |
| `auth/` | Sessions + CSRF, register/login/verify/reset, Google OAuth + Drive connect |
| `projects/` | Ownership checks, file CRUD with history, search, zip import/export, templates, storage backends |
| `providers/` | One OpenAI-compatible client per provider, registry with ordering, health and fallback |
| `services/` | Prompts (skill-aware), lint, usage limits, email, audit/activity |
| `api/` | Chat (SSE), AI tools, completion, comment-to-code, guard, quick-fix, dashboard, usage, Drive |
| `agent/` | Agent workflow, tools, routes, WebSocket endpoint |
| `execution/` | Command allowlist and runner client |
| `admin/` | Stats, users, providers, limits, audit, announcements |

### AI provider fallback

`providers/registry.py` builds the provider list in `PROVIDER_ORDER`, skipping providers an
admin disabled. For each provider it uses the user's own saved key if there is one, otherwise the
platform key. Timeouts and 5xx errors are retried once on the same provider; any provider error
(including 429 "out of quota") then moves on to the next provider. Streaming falls
back only if no token has been sent yet, so a reply is never stitched from two models.
Each reply records which provider and model answered; there are no canned responses.

### Agent workflow

`agent/workflow.py` is an explicit state machine:

```
understanding → planning (read-only tools: list/read/search files, bounded steps)
  → awaiting_approval (proposal: plan, exact before/after edits, risk flags)
  → executing (apply edits, recorded in FileChange history)
  → verifying (runs tests in the sandbox if available)
  → repair proposal (up to 2) or reporting → completed
```

Every step is persisted (`AgentRun`, `AgentToolExecution`) and published to `agent:<run id>`
over the WebSocket. Users can reject, cancel at any point, or revert a completed run.

### Live events

`core/pubsub.py` is an in-process pub/sub. The WebSocket endpoint `/ws/{kind}/{id}` checks a
signed 60-second ticket bound to the user and channel, then streams events: agent progress and
sandbox output (`exec_start`, `exec_output`, `exec_end`).

## Execution runner (`workers/execution`)

A separate FastAPI service with no access to the database or app secrets. `POST /run` receives
files (base64), argv, timeout and stdin; it streams NDJSON events back. See
[DEPLOYMENT.md](DEPLOYMENT.md#server-side-execution-runner) and [SECURITY.md](SECURITY.md).

## Data model (main tables)

`users`, `oauth_accounts`, `sessions`, `email_verification_tokens`, `password_reset_tokens`,
`projects`, `project_files`, `file_blobs`, `file_changes`, `conversations`, `messages`,
`agent_runs`, `agent_tool_executions`, `provider_configs`, `user_credentials`, `usage_records`,
`subscriptions`, `notifications`, `audit_logs`, `announcements`, `platform_settings`.
