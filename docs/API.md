# API reference

Base path: `/api` (served by the backend; the frontend proxies it, so the browser uses the same
origin). Requests and responses are JSON unless noted.

**Auth:** a session cookie (`hive_session`) set by login/register/Google sign-in.
**CSRF:** every `POST`, `PUT`, `PATCH` and `DELETE` must send `X-CSRF-Token` with the value of
the `hive_csrf` cookie.
**Errors:** `{"detail": "human-readable message"}` with a matching status code
(`401` signed out, `403` not allowed / unverified, `404` not found or not yours, `422` invalid input,
`429` rate or usage limit, `502`/`503` AI provider or sandbox problem).

In development the interactive docs are at `http://localhost:8000/docs` (disabled in production).

## Authentication

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/auth/config` | Auth Config |
| `POST` | `/api/auth/register` | Register |
| `POST` | `/api/auth/login` | Login |
| `POST` | `/api/auth/logout` | Logout |
| `GET` | `/api/auth/me` | Me |
| `POST` | `/api/auth/verify-email` | Verify Email |
| `POST` | `/api/auth/resend-verification` | Resend Verification |
| `POST` | `/api/auth/forgot-password` | Forgot Password |
| `POST` | `/api/auth/reset-password` | Reset Password |
| `POST` | `/api/auth/change-password` | Change Password |
| `PATCH` | `/api/auth/profile` | Update Profile |
| `POST` | `/api/auth/onboarding` | Onboarding |
| `GET` | `/api/auth/sessions` | List Sessions |
| `DELETE` | `/api/auth/sessions/{session_id}` | Revoke Session |
| `DELETE` | `/api/auth/account` | Delete Account |

## Google sign-in and Drive connect

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/auth/google/start` | Google Start |
| `GET` | `/api/integrations/drive/connect` | Drive Connect |
| `GET` | `/api/auth/google/callback` | Google Callback |

## Projects and files

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/templates` | Templates |
| `GET` | `/api/projects` | List Projects |
| `POST` | `/api/projects` | Create Project |
| `GET` | `/api/projects/{project_id}` | Get Project |
| `PATCH` | `/api/projects/{project_id}` | Update Project |
| `DELETE` | `/api/projects/{project_id}` | Delete Project |
| `GET` | `/api/projects/{project_id}/files` | Files |
| `POST` | `/api/projects/{project_id}/files` | Create File |
| `GET` | `/api/projects/{project_id}/file` | Read File |
| `PUT` | `/api/projects/{project_id}/file` | Save File |
| `DELETE` | `/api/projects/{project_id}/file` | Delete File |
| `POST` | `/api/projects/{project_id}/rename` | Rename File |
| `GET` | `/api/projects/{project_id}/search` | Search |
| `POST` | `/api/projects/{project_id}/upload` | Upload Archive |
| `GET` | `/api/projects/{project_id}/download` | Download |
| `GET` | `/api/projects/{project_id}/history` | History |
| `POST` | `/api/projects/{project_id}/history/{change_id}/revert` | Revert |
| `GET` | `/api/projects/{project_id}/overview` | Overview |

## AI

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/ai/providers` | Providers |
| `GET` | `/api/ai/credentials` | List Credentials |
| `POST` | `/api/ai/credentials` | Save Credential |
| `DELETE` | `/api/ai/credentials/{provider}` | Delete Credential |
| `GET` | `/api/conversations` | List Conversations |
| `POST` | `/api/conversations` | Create Conversation |
| `GET` | `/api/conversations/{cid}` | Get Conversation |
| `PATCH` | `/api/conversations/{cid}` | Rename Conversation |
| `DELETE` | `/api/conversations/{cid}` | Delete Conversation |
| `POST` | `/api/conversations/{cid}/messages` | Send Message |
| `POST` | `/api/ai/tools/run` | Run Tool |
| `POST` | `/api/ai/complete` | Inline Complete |
| `POST` | `/api/ai/comment-to-code` | Comment To Code |
| `POST` | `/api/lint` | Lint |
| `POST` | `/api/ai/guard` | Ai Guard |
| `POST` | `/api/ai/quick-fix` | Quick Fix |

## Agent

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/agent/runs` | Create Run |
| `GET` | `/api/agent/runs` | List Runs |
| `GET` | `/api/agent/runs/{run_id}` | Get Run |
| `POST` | `/api/agent/runs/{run_id}/approve` | Approve |
| `POST` | `/api/agent/runs/{run_id}/reject` | Reject |
| `POST` | `/api/agent/runs/{run_id}/cancel` | Cancel |
| `POST` | `/api/agent/runs/{run_id}/revert` | Revert |
| `POST` | `/api/ws-ticket` | Ws Ticket |

## Code execution

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/execution/status` | Status |
| `POST` | `/api/projects/{project_id}/execute` | Execute |

## Dashboard, usage, notifications

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/dashboard` | Dashboard |
| `GET` | `/api/usage` | Usage Summary |
| `GET` | `/api/notifications` | Notifications |
| `POST` | `/api/notifications/read` | Mark Read |

## Google Drive

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/drive/status` | Status |
| `POST` | `/api/drive/disconnect` | Disconnect |
| `POST` | `/api/drive/backup/{project_id}` | Backup |
| `GET` | `/api/drive/backups` | Backups |
| `POST` | `/api/drive/restore` | Restore |

## Admin (admin role required)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/admin/stats` | Stats |
| `GET` | `/api/admin/users` | Users |
| `POST` | `/api/admin/users/{user_id}/suspend` | Suspend |
| `POST` | `/api/admin/users/{user_id}/restore` | Restore |
| `POST` | `/api/admin/users/{user_id}/role` | Set Role |
| `GET` | `/api/admin/providers` | Providers |
| `PATCH` | `/api/admin/providers/{name}` | Patch Provider |
| `GET` | `/api/admin/limits` | Get Limits |
| `PUT` | `/api/admin/limits` | Put Limits |
| `GET` | `/api/admin/audit` | Audit Log |
| `GET` | `/api/admin/announcements` | List Announcements |
| `POST` | `/api/admin/announcements` | Create Announcement |
| `PATCH` | `/api/admin/announcements/{aid}` | Update Announcement |
| `DELETE` | `/api/admin/announcements/{aid}` | Delete Announcement |

## Health

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Health |

## Streaming chat

`POST /api/conversations/{cid}/messages` with `{"content": "...", "provider": "auto"}` (optional
`model`, `regenerate`, and editor context `file_path`, `file_content`, `selection`)
returns `text/event-stream`. Events:

- `meta`: `{"provider", "provider_label", "model", "source"}` once a provider is chosen
- `delta`: `{"text": "..."}` chunks of the reply
- `error`: `{"message": "..."}` (the partial reply is still saved)
- `done`: `{"tokens_in", "tokens_out"}`

## WebSocket

1. `POST /api/ws-ticket` with `{"channel": "project:<id>"}` or `{"channel": "agent:<run id>"}` → `{"ticket": "..."}` (valid 60 s).
2. Connect to `wss://<backend>/ws/project/<id>?ticket=...` (or `/ws/agent/<run id>`).

Project channel events: `exec_start`, `exec_output` (`stream`, `data`), `exec_end`.
Agent events (sent on both `agent:<run id>` and `project:<id>`): `agent_event` with
`run_id`, `ts`, `kind`, `message`, `state` and optional `data`. Fetch `GET /api/agent/runs/{id}` for the full run.

## Execution

`POST /api/projects/{id}/execute` with either `{"file": "main.py"}` or `{"command": "pytest -q"}`,
optional `"stdin": "lines for input()"` and `"kind": "run" | "test"`. Returns
`{run_id, argv, exit_code, stdout, stderr, timed_out, duration_ms}`. `503` when no runner is configured
(`GET /api/execution/status` tells the frontend which mode to offer).


## v2 endpoints

All of these use the same cookie + CSRF rules. `{id}` is a project id. Project routes need the
viewer role to read and editor to change, unless noted. Interactive docs at `/docs` in
development list every body and response field.

### Sharing and teams
- `GET|POST /api/projects/{id}/shares`, `DELETE /api/projects/{id}/shares/{share_id}` (owner; a member may remove their own share to leave). Body: `{email | team_id, role: "viewer"|"editor"}`.
- `GET|POST /api/teams`, `PATCH|DELETE /api/teams/{team_id}`.
- `POST /api/teams/{team_id}/invites` → `{token, link}`, `DELETE …/invites/{invite_id}`, `POST /api/teams/invites/accept {token}`.
- `PATCH|DELETE /api/teams/{team_id}/members/{user_id}`.

### Projects (additions)
- `GET /api/projects?scope=all|mine|shared&archived=&q=&folder=&tag=&favorite=&sort=updated|created|name|opened|size`, `GET /api/projects/meta/folders`.
- `POST /api/projects/{id}/opened`, `POST /api/projects/{id}/duplicate`.
- `GET /api/projects/{id}/overview`.

### Git and GitHub
- `GET /api/projects/{id}/git/status | log | diff?path=&staged= | show/{sha} | compare?a=&b= | file?path=&ref= | branches`.
- `POST /api/projects/{id}/git/init | stage | unstage | discard | commit | branches | checkout | merge | merge/abort | revert | fetch`, `DELETE …/git/branches/{name}`.
- `PUT /api/projects/{id}/git/remote`, `POST …/git/push` and `…/git/pull` (both need `confirm: true`).
- `POST /api/projects/import/git {url, name?}`.
- `GET /api/integrations/github/status | connect | callback | repos`, `DELETE /api/integrations/github`. The token never leaves the server.

### Runs, tests, history
- `POST /api/projects/{id}/execute/{run_id}/stop`, `POST|GET /api/projects/{id}/runs` (run history with parsed test counts), `POST /api/projects/{id}/analyze-output`.
- `GET|POST /api/projects/{id}/snapshots`, `POST …/snapshots/{sid}/restore`, `GET …/snapshots/{sid}/download | diff`, `DELETE …/snapshots/{sid}` (owner).
- `GET /api/projects/{id}/deleted`, `POST …/deleted/{change_id}/restore`.

### Insights and search
- `GET /api/projects/{id}/index | index/status | symbols?path= | context?q= | architecture | endpoints | health | database | database/sqlite?path=`, `POST …/index/refresh`.
- `POST /api/projects/{id}/database/sqlite/query` (read-only SQL), `POST …/architecture/ask`.
- `POST /api/projects/{id}/review`, `GET …/reviews`, `POST …/reviews/{review_id}/findings/{finding_id}`.
- `GET /api/search?q=&types=files,content,symbols,conversations,history,docs&regex=&project_id=&language=&limit=`: only projects you can see.

### Agent (additions)
- `POST /api/agent/runs` accepts `mode`: `ask | plan | agent | debug | architect | review`.
- `POST /api/agent/runs/{id}/pause | resume | retry`.

### Environment, bots and previews
- `GET /api/projects/{id}/env` (names and masked hints only), `PUT …/env {name, value}`, `DELETE …/env/{name}`. `503` without `ENCRYPTION_KEY`.
- `GET /api/projects/{id}/runtime/{bot|preview}` → detected spec + latest job.
- `POST /api/projects/{id}/runtime/{kind}/{start|stop|restart}`, `GET …/logs` (masked), `GET …/stats`.
- `/api/preview/{job_id}/{token}/{path}`: token-protected proxy to a preview server.
- `POST /api/projects/{id}/bot-assistant {message, confirm?}` → `{intent, reply, needs_confirm?, logs?, explanation?, job}`.

### Deploys and domains
- `GET /api/projects/{id}/deploy` (site, deployments, domains), `POST /api/projects/{id}/deploy {confirm: true}` (owner; `428` without confirm; runs `settings.build_command` on the runner first when one is set).
- `GET /api/projects/{id}/deployments/{dep_id}`, `POST …/deployments/{dep_id}/promote {confirm: true}` (rollback), `POST /api/projects/{id}/deploy/unpublish {confirm: true}`.
- `GET /api/deployments`: all your sites.
- `POST /api/projects/{id}/domains {hostname, confirm: true}` → DNS records to add, `POST …/domains/{did}/verify`, `DELETE …/domains/{did}`.
- `GET /api/domains/tls-allowed?domain=`: Caddy on-demand TLS check (no auth).
- `GET /sites/{slug}/{path}`: published files.

### Extensions and admin
- `GET /api/extensions`, `PUT /api/extensions/{ext_id} {enabled}`.
- `GET /api/admin/ops` (admin): runner, providers, jobs, deploys, recent errors. No user source code.
