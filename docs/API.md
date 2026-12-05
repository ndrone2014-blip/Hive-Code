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

