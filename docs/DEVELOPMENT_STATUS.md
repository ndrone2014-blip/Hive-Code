# Development status

_Last updated: 2026-12-05_

## Done and verified

Verified means it was run here, not just written.

| Area | Status | How it was verified |
|------|--------|---------------------|
| Backend API (auth, projects, files, history, AI, agent, admin, usage, Drive endpoints) | ✅ | 97 pytest tests pass on SQLite and on PostgreSQL 16, Alembic migration applied to Postgres |
| Auth security (Argon2id, sessions, CSRF, lockout, rate limits, verification, reset, other-user 404s, path traversal) | ✅ | Covered by `tests/test_auth.py` and `tests/test_projects.py` |
| Agent workflow (plan → approve → apply → verify → repair → revert, cancel, reject) | ✅ | `tests/test_agent.py` with a scripted provider |
| Provider fallback and streaming | ✅ | `tests/test_ai.py` with scripted providers; UI streaming checked in a browser against a local OpenAI-compatible stub |
| Sandbox runner isolation (no network, uid 10001, read-only root, no secrets, timeout, stdin) | ✅ | `test_sandbox_isolation_integration` against a real Docker runner |
| Frontend production build and type check | ✅ | `npm run build`, `tsc --noEmit` |
| Frontend unit tests | ✅ | `npm test` (HTML checker, preview builder, comment-to-code parsing) |
| End-to-end in Chromium | ✅ | `npm run e2e`: sign up → skill check → starter project → live HTML warning; Python with input() in the browser. Plus manual Playwright runs: landing, dashboard, projects, tools, settings, usage, admin pages without console errors; Python lint markers; server sandbox run; Pyodide run; HTML preview; chat streaming and ghost-text autocomplete |

## Built but not verified here

| Item | Why not | What to do |
|------|---------|-----------|
| Real AI provider calls (Gemini, Groq, OpenRouter, Ollama) | No API keys in the build environment | Add a key, ask the Assistant something, check **Admin → AI providers** shows it healthy |
| Google sign-in and Drive backup/restore | Needs your Google Cloud OAuth client | Follow SETUP_GUIDE 1.3, sign in with Google, then Settings → Google Drive → Back up |
| Sending email over SMTP | No SMTP account here (dev mode prints links to the log, which was used) | Set Gmail SMTP, register a new account, check the inbox |
| `docker compose up` of the full stack and the frontend Dockerfile | The build environment blocks package downloads inside Docker builds | Run `docker compose up --build` on your computer |
| Live hosting on Vercel + Render + Neon | Needs your accounts | SETUP_GUIDE Part 3 |
| Pytest inside the browser (Pyodide downloads pytest from the jsdelivr CDN on first use) | CDN blocked in the build environment | Open the Tests tab on a Python project in **Browser** mode |

## Known limitations

- One backend instance only (in-process rate limiting and WebSocket pub/sub).
- Free hosting has no server sandbox, so Lua/Ruby/C/C++ runs need a runner host; Python,
  JavaScript and TypeScript run in the browser.
- Server-side lint covers Python (full), JSON, Lua block balance and bracket balance for other
  languages; JS/TS get Monaco's full TypeScript checker; HTML gets a tag checker. Java, C#, Go,
  Rust etc. get bracket checks plus AI review (Hive Guard), not a full compiler check.
- No real-time multi-user editing.
- Billing tables exist (`subscriptions`) but there is no payment integration; everything is free.

## Next steps (suggested)

1. Deploy with SETUP_GUIDE Part 3 and fill in the "not verified here" table.
2. Add Redis if you ever need more than one backend instance.
3. Language servers for Java/Go/Rust in the sandbox for compiler-grade warnings.
4. Shareable read-only project links and a public project gallery.
