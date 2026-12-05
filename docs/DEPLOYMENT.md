# Deployment

Hive Code is three deployable pieces plus an optional fourth:

| Piece | Folder | Image / runtime | Needs |
|-------|--------|-----------------|-------|
| Frontend | `frontend/` | Next.js 16 (Vercel, or `frontend/Dockerfile`) | `BACKEND_URL`, `NEXT_PUBLIC_WS_URL` |
| Backend API | `backend/` | `backend/Dockerfile` (runs `alembic upgrade head`, then uvicorn on `$PORT`) | Postgres + env vars |
| Database | — | PostgreSQL 15+ | — |
| Execution runner *(optional)* | `workers/execution/` | `workers/execution/Dockerfile` + `workers/execution/sandbox` image | A Docker daemon |

The browser only talks to the frontend's origin: Next.js rewrites `/api/*` to `BACKEND_URL`,
so session cookies are first-party. WebSockets (live agent and terminal events) connect directly
to the backend at `NEXT_PUBLIC_WS_URL`, authenticated by a 60-second single-use ticket, not cookies.

## Free path: Vercel + Render + Neon

The beginner walkthrough is in [SETUP_GUIDE.md](SETUP_GUIDE.md) Part 3. Summary:

1. **Neon**: create a project, copy the connection string (`postgres://` / `postgresql://` URLs
   are converted to the psycopg driver automatically).
2. **Render**: Blueprint from `infrastructure/deployment/render.yaml` (free web service, Docker
   runtime, `rootDir: backend`). Set `STORAGE_BACKEND=database` (already in the blueprint) because
   the free disk is wiped on every restart.
3. **Vercel**: root directory `frontend`, env `BACKEND_URL=https://<render>`,
   `NEXT_PUBLIC_WS_URL=wss://<render>`.
4. Set `FRONTEND_URL` and `CORS_ORIGINS` on Render to the Vercel URL, and register
   `<FRONTEND_URL>/api/auth/google/callback` in Google Cloud.

Limits of the free path: the Render service sleeps after 15 idle minutes (cold start about a
minute); there is no server sandbox, so code runs in the browser (Python/JS/TS); Vercel Hobby is
for non-commercial use. In-process rate limiting and WebSocket pub/sub assume **one backend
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
