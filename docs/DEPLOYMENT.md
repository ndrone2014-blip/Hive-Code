# Deployment

Hive Code is three deployable pieces plus an optional fourth:

| Piece | Folder | Image / runtime | Needs |
|-------|--------|-----------------|-------|
| Frontend | `frontend/` | Next.js 16 (Netlify, or `frontend/Dockerfile`) | `BACKEND_URL`, `NEXT_PUBLIC_WS_URL` |
| Backend API | `backend/` | `backend/Dockerfile` (runs `alembic upgrade head`, then uvicorn on `$PORT`) | Postgres + env vars |
| Database | — | PostgreSQL 15+ | — |
| Execution runner *(optional)* | `workers/execution/` | `workers/execution/Dockerfile` + `workers/execution/sandbox` image | A Docker daemon |

The browser only talks to the frontend's origin: `/api/*` is forwarded to `BACKEND_URL`, so
session cookies are first-party. On Netlify the forwarding is done by the edge function
`frontend/netlify/edge-functions/api-proxy.ts` (route set in the root `netlify.toml`), which
streams responses (AI answers, SSE) and sets `X-Forwarded-For` to the real client IP. Netlify's
plain proxy rewrites time out after 26 s and can buffer streams, which is why an edge function is
used. Locally and in Docker, Next.js rewrites do the same job. WebSockets (live agent and terminal events) connect directly
to the backend at `NEXT_PUBLIC_WS_URL`, authenticated by a 60-second single-use ticket, not cookies.

## Free path: Netlify + Render + Neon

The beginner walkthrough is in [SETUP_GUIDE.md](SETUP_GUIDE.md) Part 3. Summary:

1. **Neon**: create a project, copy the connection string (`postgres://` / `postgresql://` URLs
   are converted to the psycopg driver automatically).
2. **Render**: Blueprint from `infrastructure/deployment/render.yaml` (free web service, Docker
   runtime, `rootDir: backend`). Set `STORAGE_BACKEND=database` (already in the blueprint) because
   the free disk is wiped on every restart.
3. **Netlify**: import the repo; `netlify.toml` sets base `frontend`. Env `BACKEND_URL=https://<render>`,
   `NEXT_PUBLIC_WS_URL=wss://<render>`. No secrets on Netlify: AI keys, OAuth secrets and
   `ENCRYPTION_KEY` stay on Render.
4. Set `FRONTEND_URL` and `CORS_ORIGINS` on Render to the Netlify URL, and register
   `<FRONTEND_URL>/api/auth/google/callback` in Google Cloud.

Limits of the free path: the Render service sleeps after 15 idle minutes (cold start about a
minute); there is no server sandbox, so code runs in the browser (Python/JS/TS); the Netlify free plan
is 300 credits a month with a hard stop (production deploys 15 credits each, 1 GB bandwidth 20);
the edge proxy must get response headers from Render within 40 s, so keep Render awake with an
uptime ping (SETUP_GUIDE 3.5). In-process rate limiting and WebSocket pub/sub assume **one backend
instance**, which is what the free plan gives you.

## Self-hosted: Docker Compose

```bash
cp .env.example .env     # fill in; python scripts/generate_secrets.py makes the secrets
docker compose up --build
```

Starts Postgres, backend (port 8000), runner, and frontend (port 3000). For a public server, put
a TLS reverse proxy (Caddy, nginx) in front of ports 3000 and 8000, set `ENVIRONMENT=production`,
`COOKIE_SECURE=true`, `FRONTEND_URL`/`CORS_ORIGINS` to the https address, and build the frontend
with `NEXT_PUBLIC_WS_URL=wss://<api host>`.

## Server-side execution runner

The runner starts one throwaway container per run:
`--network none --read-only --user 10001 --cap-drop ALL --security-opt no-new-privileges`,
memory/CPU/PID/file-size limits, tmpfs workspace, hard timeout, output cap. Project files are
piped in as a tar stream; nothing from the host is mounted.

The runner itself needs the Docker socket, which is equivalent to root on that machine. So:

- Run it on a **separate machine or VM** from anything sensitive, never on the API host if you
  can avoid it. It holds no app secrets, only `RUNNER_TOKEN`.
- Do not expose it publicly; let only the backend reach it (private network, firewall, or a
  tunnel such as Tailscale/Cloudflare Tunnel with access control).
- Build the sandbox image there: `docker build -t hive-sandbox:latest workers/execution/sandbox`.
- Start: `RUNNER_TOKEN=… uvicorn runner:app --host 0.0.0.0 --port 9000` (or the Dockerfile).
- On the backend set `EXECUTION_RUNNER_URL` and `EXECUTION_RUNNER_TOKEN`.
- Verify isolation with `scripts/test-sandbox.sh`.

For stronger isolation, configure Docker to use gVisor (`--runtime=runsc`) on the runner host.

## Bots and dev-server previews

Bots and framework previews run as long-lived jobs on the same runner (`/jobs` endpoints) on an
isolated Docker network called `hive-jobs`. Add the host firewall rules in
[BOT_RUNTIME_ARCHITECTURE.md](BOT_RUNTIME_ARCHITECTURE.md#firewall-note-for-self-hosting).
Hosting options and costs: [BOT_HOSTING_STATUS.md](BOT_HOSTING_STATUS.md).

## Deployed sites and custom domains

Deploys are static files served by the backend:

- Always at `{BACKEND_PUBLIC_URL}/sites/{slug}/` (sandboxed with a CSP so the page can't use
  the app's cookies). Set `BACKEND_PUBLIC_URL` to the public backend address so the links
  in the UI are right.
- At `https://{slug}.{DEPLOY_BASE_DOMAIN}` when you set `DEPLOY_BASE_DOMAIN` and point a wildcard
  DNS record (`*.sites.example.com`) at the backend host.
- At a user's own domain after it is verified. Set `CUSTOM_DOMAIN_TARGET` to the host name
  users should CNAME to (for example `sites.example.com`). A domain shows as **verified** only
  after both the `_hive-verify.<domain>` TXT record and the CNAME/ALIAS routing check pass.
- `MAX_DEPLOY_MB` (default 25) caps one deployment.

HTTPS for those hosts needs a reverse proxy that can issue certificates on demand. With Caddy:

```caddyfile
{
    on_demand_tls {
        ask http://127.0.0.1:8000/api/domains/tls-allowed
    }
}

https:// {
    tls {
        on_demand
    }
    reverse_proxy 127.0.0.1:8000
}
```

Caddy asks `/api/domains/tls-allowed?domain=…` before getting a certificate; the backend only
says yes for published sites and verified domains, so nobody can make you request
certificates for random names. This doesn't work on Render's free plan (no custom proxy
there); use it on a VPS.

## GitHub integration (optional)

1. GitHub → Settings → Developer settings → **OAuth Apps → New OAuth App**.
2. Homepage URL: your `FRONTEND_URL`. Callback URL:
   `{FRONTEND_URL}/api/integrations/github/callback`.
3. Put the client id and a new client secret in `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`
   on the backend and restart. Users connect under **Settings → GitHub**. Tokens are stored
   encrypted on the server (needs `ENCRYPTION_KEY`) and never sent to the browser.

## Environment variables

Every backend setting is documented in `backend/.env.example` and defined in
`backend/app/core/config.py`. In production the backend refuses to start without a strong
`SECRET_KEY`, an `ENCRYPTION_KEY`, and `COOKIE_SECURE=true`.

## Database migrations

The backend image runs `alembic upgrade head` on start. To create a migration after changing
`app/models`:

```bash
cd backend && .venv/bin/alembic revision --autogenerate -m "describe change"
```

Review the generated file before committing.

## Before going live

Work through the deployment checklist in [SECURITY.md](SECURITY.md#deployment-security-checklist).
