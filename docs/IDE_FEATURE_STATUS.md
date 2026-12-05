# IDE feature status

_Last updated: 2026-12-05 (v2 "Ultimate IDE" update)_

Statuses: **Complete** (built and checked here), **In progress** (partly built), **Planned**
(designed, not built), **Blocked** (built, but needs an account or host this environment
doesn't have), **Not implemented** (not built and not planned yet).

"How verified" names the test or the manual browser check that ran here. Screenshots of
these screens are in `hive-code/screenshots-v2/` next to the zip.

## Editor

| Feature | Status | How verified / notes |
|---|---|---|
| Monaco editor with tabs, dirty markers, per-file autosave | Complete | e2e `ide-expansion.spec.ts`, manual |
| Split editor (side-by-side, choose the file in the right pane) | Complete | e2e opens a split and checks both panes |
| Breadcrumbs with the current symbol, click to go to symbol | Complete | manual |
| Go to file (Ctrl+P), go to symbol (Ctrl+T / `@`), command palette (Ctrl+Shift+P, ~50 commands) | Complete | e2e runs palette commands; vitest fuzzy tests |
| Editor settings (font size, tab size, word wrap, minimap, line numbers, whitespace, ligatures, format on save, autosave, sticky scroll) saved to the account | Complete | vitest `readEditorPrefs`, manual |
| Format on save (built-in formatter extension) | Complete | manual |
| Compare with saved, compare with another file, diff vs last commit | Complete | e2e diff modal |
| Live "this won't work" warnings and AI quick fix | Complete | v1 tests; AI fix needs a provider key |
| Real-time multi-user co-editing | Not implemented | Shared projects work, but two people editing the same file at once overwrite each other (last save wins, history keeps both) |
| Language servers for Java/Go/Rust | Planned | Bracket checks + AI review today |

## Running, terminal, testing, debugging

| Feature | Status | How verified / notes |
|---|---|---|
| Multiple terminal sessions, live streamed output, stop button | Complete | e2e runs main.py on the server runner |
| Run in browser (Python via Pyodide, JS/TS) when no runner is configured | Complete | v1 e2e |
| Test runner: parses pytest, Jest and `node --test` pass/fail counts | Complete | e2e checks "2 passed"; backend tests |
| Vitest / unittest counts | Not implemented | Their output is shown, but counts are not parsed |
| Time-travel debugger for Python (record a run, step back and forward, variables per step) | Complete | e2e reaches the breakpoint step; screenshot 02 |
| Breakpoints (F9 / glyph click) | Complete, with limits | They apply to the Python time-travel replay only, and don't move when lines are inserted above them |
| Live step-through debugger (pause a running process) | Not implemented | |

## AI

| Feature | Status | How verified / notes |
|---|---|---|
| Chat with project context ("N files in context") | Complete | backend tests with a scripted provider |
| Agent modes: ask, plan, agent, debug, architect, review | Complete | `test_ide_expansion.py`; read-only modes can't edit files (server-enforced) |
| Agent pause, resume, stop, retry, revert | Complete | pause/resume and revert have backend tests; retry checked manually |
| Approval before the agent applies changes | Complete | backend tests |
| AI code review with findings you can accept/dismiss | Complete (needs a key) | Built; real findings need a provider key, so not exercised end to end here |
| Architecture view (Mermaid) and "ask the architect" | Complete | screenshot 09; the ask needs a provider key |
| Real AI answers (Gemini, Groq, OpenRouter, Ollama) | Blocked | Needs your API key |

## Git and GitHub

| Feature | Status | How verified / notes |
|---|---|---|
| Real Git: init, stage, unstage, discard, commit, log, diff, show commit, branches, checkout, merge, abort, revert | Complete | backend tests run real `git`; e2e commits |
| Remotes, push, pull, fetch | Complete | backend tests against a local bare repo |
| GitHub OAuth connect, list repos, import a repo | Blocked | Needs your GitHub OAuth app; the token stays on the server, encrypted |
| Push needs an explicit button press (no automatic pushes) | Complete | code review; the agent has no push tool |
| Pull requests from inside Hive Code | Planned | |

## Preview and deployment

| Feature | Status | How verified / notes |
|---|---|---|
| Instant HTML preview with device presets and rotate | Complete | screenshot 07 |
| Dev-server preview (Vite, Next.js, CRA, Flask, FastAPI, Node, static, custom command) through a token proxy | Complete on a runner host | Integration test starts a real static preview container; framework dev servers need `npm`/`pip` downloads, which this environment blocks |
| Static deploys with history, promote/rollback, unpublish | Complete | screenshot 08 (live v1); backend tests |
| Production deploy / rollback / domain changes need confirmation | Complete | API refuses without `confirm: true`; tested |
| Custom domains: TXT ownership + CNAME/ALIAS check before "verified" | Complete | backend tests with a mocked resolver |
| HTTPS for custom domains | Blocked | Needs a reverse proxy (Caddy on-demand TLS) on your host; see DEPLOYMENT.md |
| Server-rendered app hosting (keeping a Node/Python server running as a site) | Not implemented | Deploys publish static files only |

## Discord bots

See `BOT_HOSTING_STATUS.md`. Summary: workspace, templates, start/stop/restart, real status
from the container and log, crash hints, masked logs, encrypted token storage and the bot
assistant are Complete. A real Discord login is Blocked here (no internet in the sandbox).

## Search, data, project management

| Feature | Status | How verified / notes |
|---|---|---|
| Global search (Ctrl+K) across file names, file contents, symbols, chats, history and docs, with a regex option | Complete | e2e searches "def greet"; backend permission test |
| Search inside the open project (side bar) | Complete | manual |
| Replace across files | Not implemented | Use Monaco's replace (Ctrl+H) per file |
| Project index, symbols, endpoints explorer, health | Complete | `test_index_symbols_context_and_architecture` covers all four |
| Database explorer (SQLite files: tables, read-only queries) | Complete | checked manually in the Data panel; no automated test yet |
| Postgres/MySQL explorer for external databases | Not implemented | |
| Environment manager (encrypted, masked values, never sent to AI) | Complete | backend tests; needs `ENCRYPTION_KEY` |
| Projects: folders, tags, favourites, archive, duplicate, sort, import from Git | Complete | manual, screenshot 12 |
| Teams, invites, project sharing (viewer/editor) | Complete | e2e creates a team; backend role tests |
| Snapshots (take, compare, download, restore), deleted-file restore, undo history | Complete | backend tests, screenshot 10 |
| Google Drive backup | Blocked | Needs your Google OAuth client |

## Extensions, admin, reliability

| Feature | Status | How verified / notes |
|---|---|---|
| Built-in extensions you can toggle (11, trusted code shipped with the app) | Complete | screenshot 16 |
| Third-party extension marketplace | Not implemented | On purpose: no untrusted extension code runs in the app process |
| Admin: users, providers, limits, audit, announcements, Operations tab | Complete | backend tests |
| Admin can't read user source code through admin screens | Complete | admin endpoints return counts/metadata only |
| Error pages, offline banner, retry on network loss | Complete | manual |
| More than one backend instance | Not implemented | Rate limits and WebSocket pub/sub are in-process |
