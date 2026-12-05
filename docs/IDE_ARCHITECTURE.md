# IDE architecture

How the v2 workspace is put together. The overall system (auth, AI providers, hosting) is in
[ARCHITECTURE.md](ARCHITECTURE.md).

```
Browser (Next.js 16 + React 19 + Monaco)
  │  REST /api/*  + WebSocket /ws/{kind}/{id} (ticket auth)
  ▼
Backend (FastAPI)  ── Postgres (projects, files, git objects, jobs, deploys, secrets)
  │  bearer token, private network only
  ▼
Sandbox runner (workers/execution/runner.py, Docker)
  ├─ /run      one-off runs and tests: no network, read-only root, uid 10001, time limit
  ├─ /build    production builds: job network for installs, then output collected
  └─ /jobs     long-running bots and preview servers on the isolated "hive-jobs" network
```

## Frontend

The workspace page is `frontend/app/workspace/[id]/page.tsx`. It owns:

- **Models.** One Monaco model per file (`file://` URIs). A listener on every model tracks
  dirty state, re-runs the live checks, updates the preview and autosaves per file. Models are
  disposed when you leave the workspace.
- **Activity bar views.** Files, Search, Git, Debug, Bot, Deploy, Data, Insights, Environment.
  Each lives in `frontend/features/workspace/panels/`.
- **Terminal sessions.** Several sessions; server runs stream over the WebSocket using a
  run id made by the browser, so output starts before the HTTP call returns.
- **Command palette** (`CommandPalette.tsx`): commands, files (Ctrl+P) and symbols (`@`, from
  the backend symbol index).
- **Split editor**, **diff views** (`SafeDiffEditor.tsx` gives each diff its own model
  URIs so closing one never disposes a model another editor still uses) and **breakpoints**
  (Monaco decorations, used by the time-travel debugger).
- **Editor settings** (`EditorSettings.tsx`) are stored in the user's preferences on the
  server, so they follow the account.

Other pages: `/search`, `/teams`, `/deployments`, `/extensions`, `/docs`, and the
Operations tab in `/admin`.

## Backend modules (new in v2)

| Module | What it does |
|---|---|
| `app/projects/access.py` | Role lookup (owner / editor / viewer) for every project route |
| `app/teams/` | Teams, invites, project shares |
| `app/git/` | Git service (real `git` in a per-project working tree rebuilt from the database), GitHub OAuth, import |
| `app/context/` | Project index: files, symbols, frameworks, dependencies, endpoints; feeds AI context and search |
| `app/api/insights.py` | Symbols, context, architecture, endpoints, health, SQLite explorer, code review |
| `app/api/search.py` | Global search, limited to projects the user can see |
| `app/projects/secrets.py` | Encrypted environment variables (AES-GCM with `ENCRYPTION_KEY`), masking and token detection |
| `app/projects/snapshots.py` | Snapshots, diffs, downloads, restore |
| `app/runtime/` | Bot and preview jobs on the runner, status from real container state, preview proxy, bot assistant |
| `app/deploy/` | Static deploys, history, promote/rollback, custom domains, `/sites` serving |
| `app/api/extensions.py` | Built-in extension toggles |
| `app/admin/ops.py` | Operations dashboard (counts and health, no user code) |

## Security boundaries

- Every project route calls the access check with the role it needs; viewers get read-only
  answers even if the UI is bypassed.
- Agent modes `ask`, `plan`, `architect` and `review` are read-only (a viewer may use them).
  `agent` and `debug` can propose file changes, which apply only after you approve them.
  The agent never gets push, deploy or secret tools.
- Secrets are decrypted only when a job starts and are passed to the container as an env
  file; logs are scrubbed of their values before they reach the browser or the AI.
- Preview servers are reached through `/api/preview/{job}/{token}/` with a random token,
  served sandboxed. Deployed sites under `/sites/` get a CSP `sandbox` so they can't act as
  the app.
- Production deploy, rollback, unpublish and domain changes require `confirm: true`.
