# Development status

_Last updated: 2026-12-05_

## Done and verified

Verified means it was run here, not just written.

| Area | Status | How it was verified |
|------|--------|---------------------|
| Backend API (auth, projects, files, history, AI, agent, admin, usage, Drive endpoints, plus all v2 modules) | ✅ | 122 pytest tests pass on PostgreSQL 16 (including real Docker runner integration tests), Alembic migrations applied |
| Auth security (Argon2id, sessions, CSRF, lockout, rate limits, verification, reset, other-user 404s, path traversal) | ✅ | Covered by `tests/test_auth.py` and `tests/test_projects.py` |
| Agent workflow (plan → approve → apply → verify → repair → revert, cancel, reject) | ✅ | `tests/test_agent.py` with a scripted provider |
| Provider fallback and streaming | ✅ | `tests/test_ai.py` with scripted providers; UI streaming checked in a browser against a local OpenAI-compatible stub |
| Sandbox runner isolation (no network, uid 10001, read-only root, no secrets, timeout, stdin) | ✅ | `test_sandbox_isolation_integration` against a real Docker runner |
| Frontend production build and type check | ✅ | `npm run build`, `tsc --noEmit` |
| Frontend unit tests | ✅ | `npm test`: 15 Vitest tests (HTML checker, preview builder, comment-to-code, fuzzy matching, editor settings) |
| v2 IDE in a browser | ✅ | `npm run e2e`: 4 Playwright tests, including palette, split editor, Git commit and diff, test run, time-travel debugger at a breakpoint, teams and global search. Every v2 screen opened without page errors; screenshots in `screenshots-v2/` |
| Git, sharing, deploys, domains, bots | ✅ | See [IDE_FEATURE_STATUS.md](IDE_FEATURE_STATUS.md) and [BOT_HOSTING_STATUS.md](BOT_HOSTING_STATUS.md) for each feature and its test |
| End-to-end in Chromium | ✅ | `npm run e2e`: sign up → skill check → starter project → live HTML warning; Python with input() in the browser. Plus manual Playwright runs: landing, dashboard, projects, tools, settings, usage, admin pages without console errors; Python lint markers; server sandbox run; Pyodide run; HTML preview; chat streaming and ghost-text autocomplete |

## Built but not verified here

| Item | Why not | What to do |
|------|---------|-----------|
| Real AI provider calls (Gemini, Groq, OpenRouter, Ollama) | No API keys in the build environment | Add a key, ask the Assistant something, check **Admin → AI providers** shows it healthy |
| Google sign-in and Drive backup/restore | Needs your Google Cloud OAuth client | Follow SETUP_GUIDE 1.3, sign in with Google, then Settings → Google Drive → Back up |
| Sending email over SMTP | No SMTP account here (dev mode prints links to the log, which was used) | Set Gmail SMTP, register a new account, check the inbox |
| `docker compose up` of the full stack and the frontend Dockerfile | The build environment blocks package downloads inside Docker builds | Run `docker compose up --build` on your computer |
| Live hosting on Netlify + Render + Neon | Set up 2026-12-05: Render backend is live (health checks pass, Alembic migrations created all tables in Neon). AI keys, Google sign-in and SMTP still empty on Render | Add the keys under Render → Environment, then sign in and ask the Assistant something |
| Netlify `/api` edge proxy on Netlify's real edge | Tested locally with Deno against the real backend (sign-up cookies, CSRF, uploads, zip download, streaming, client IP) and an offline `netlify build` produced the bundle; not run on Netlify itself | Deploy, open `/api/health`, sign in, ask the Assistant something and watch it stream |
| GitHub connect / repo import from GitHub | Needs your GitHub OAuth app | DEPLOYMENT.md → GitHub integration |
| A real Discord bot going Online | This environment blocks Discord and PyPI/npm | Runner host with internet, then BOT_HOSTING_STATUS.md |
| Framework dev-server previews (Vite, Next.js…) | Need npm/pip downloads, blocked here | Start a preview on a runner host with internet |
| Custom domain DNS check against real DNS, and HTTPS via Caddy | Needs a domain and a VPS | DEPLOYMENT.md → Deployed sites |
| Pytest inside the browser (Pyodide downloads pytest from the jsdelivr CDN on first use) | CDN blocked in the build environment | Open the Tests tab on a Python project in **Browser** mode |

## Known limitations

- One backend instance only (in-process rate limiting and WebSocket pub/sub).
- Free hosting has no server sandbox, so Lua/Ruby/C/C++ runs need a runner host; Python,
  JavaScript and TypeScript run in the browser.
- Server-side lint covers Python (full), JSON, Lua block balance and bracket balance for other
  languages; JS/TS get Monaco's full TypeScript checker; HTML gets a tag checker. Java, C#, Go,
  Rust etc. get bracket checks plus AI review (Hive Guard), not a full compiler check.
- No real-time multi-user editing: sharing works, but two people saving the same file means the
  last save wins (history keeps both).
- Breakpoints apply to the Python time-travel replay only, and don't move when you insert lines
  above them. There is no live pause-a-running-process debugger.
- Test counts are parsed for pytest, Jest and `node --test`; Vitest and unittest output is shown
  but not counted.
- Deploys are static files. Long-running server apps aren't hosted as sites.
- Bots and dev-server previews need a runner host; the free Render setup has none.
- Billing tables exist (`subscriptions`) but there is no payment integration; everything is free.

## Next steps (suggested)

1. Deploy with SETUP_GUIDE Part 3 and fill in the "not verified here" table.
2. Add Redis if you ever need more than one backend instance.
3. Language servers for Java/Go/Rust in the sandbox for compiler-grade warnings.
4. Real-time co-editing (CRDT), live step debugging, GitHub pull requests. See IDE_UPGRADE_PLAN.md.
