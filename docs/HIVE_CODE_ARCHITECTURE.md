# Hive Code architecture

```
Browser (Next.js 16, React 19, Monaco, Tailwind 4)
   │  same-origin /api/*  (cookie session + CSRF header)
   ▼
Netlify (static + Next server handler) ── edge function api-proxy ──▶ Render: FastAPI backend
                                          (streams, 35 s header limit)     │
                                                                           ├── Neon Postgres (all data, project files on free hosting)
                                                                           ├── AI providers (OpenAI-compatible endpoints, server-side keys)
                                                                           ├── API Hub / Integrations test calls (fixed https endpoints)
                                                                           └── optional Docker runner (code runs, previews, bots)
```

## Backend modules (backend/app)

| Module | What it does |
|---|---|
| `auth/` | Email + Google sign-in, sessions, CSRF, **`twofa.py` (TOTP, recovery codes, usernames)**, `totp.py` (RFC 6238, stdlib only) |
| `providers/` | `catalog.py` (8 providers with documented free tiers), `base.py` (OpenAI-compatible client, model listing, health), `registry.py` (per-user order/disable/model, project allow-lists, fallback, recent failures), `privacy.py` (project AI policy, sensitive-file exclusion) |
| `hub/` | API Hub: `catalog.json` seed + admin overrides in `platform_settings`, encrypted `ApiConnection` keys, `ApiAssignment` to projects (copied into the project's encrypted env) |
| `integrations/` | Connector registry; each connector verifies a token with the service's own "who am I" endpoint |
| `billing/` | Plans, `BillingProvider` abstraction, `DisabledBilling` (the only implementation), waitlist |
| `memory/` | Project AI memory CRUD and the prompt block |
| `api/`, `agent/`, `context/` | Chat (SSE), tools, agent modes, retrieval |
| `projects/`, `git/`, `runtime/`, `deploy/`, `teams/` | Files, Git, runner jobs, deploys, sharing |
| `services/events.py` | Audit log and notifications (with per-group preferences) |

## Data added in this update (migration `0003_master_expansion`)

- `users.username` (unique), `users.totp_secret_enc`, `users.totp_enabled`, `users.recovery_codes` (sha256 hashes).
- `api_connections`, `api_assignments`, `integration_connections`, `project_memories`.
- JSON settings, no migration needed: `user.preferences.ai` (order/disabled/models), `user.preferences.notifications`,
  `user.preferences.plan_waitlist`, `project.settings.ai` (enabled/providers/exclude), `platform_settings` rows
  `api_hub_catalog` and `plans`.

## Frontend pages added

`/ai-providers`, `/api-hub`, `/integrations`, `/plans`; Settings gained Username, Notifications and Two-factor
sections; the workspace activity bar gained **AI memory & privacy**; sign-in has a second step when 2FA is on.
