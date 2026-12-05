<p align="center"><img src="frontend/public/brand/dronehive-studios-black.png" width="200" alt="Drone Hive Studios"></p>

<h1 align="center">Hive Code</h1>
<p align="center"><b>Code that tells you it's broken before you run it.</b><br>
An editor, an AI assistant and an AI agent in one browser tab. Free to run.</p>
<p align="center">Drone Hive Studios | Developer ndrone40</p>

---

## What it does

- **Live "this won't work" warnings** while you type: Python (AST + pyflakes, with plain-English
  hints), JavaScript/TypeScript (full type checker), HTML tag matching, JSON, bracket and block
  balance for other languages. Every problem has **✨ Fix with Hive AI** and **Explain** (Ctrl+.).
- **Hive Guard**: one click asks the AI to review the open file for logic bugs the linters can't see.
- **Autofill everywhere**: AI ghost-text completion (Tab to accept), Emmet (`ul>li*3` + Tab),
  snippets for 15+ languages, and **comment-to-code**: write `# hive: sort users by age` and press
  Ctrl+Enter to turn the comment into code.
- **Skill-aware AI**: a short "How well do you know code?" check sets the level (beginner,
  intermediate, advanced). The assistant, tools, quick fixes and Hive Guard all explain at that level.
- **AI agent** that plans, proposes exact diffs, waits for your approval, applies them, runs the
  tests, offers a repair if they fail, and can revert everything.
- **Run anything**: Python, JavaScript and TypeScript run free in your browser; a Docker sandbox
  runs Python, Node, Lua, Ruby, C and C++ on a server when you have one. Live website preview
  with its own console. Program input box for `input()`.
- **9 AI tools**: code generator, bug finder, explainer, optimizer, docs, project analyzer,
  test generator, error translator, language converter.
- **Four free AI providers** (Gemini, Groq, OpenRouter, Ollama) with automatic fallback; users can
  add their own keys, encrypted at rest.
- **Google sign-in** plus optional **Google Drive backup** of projects (only files Hive Code creates).
- **Full IDE (v2)**: command palette (Ctrl+Shift+P), quick open, go to symbol, split editor,
  breadcrumbs, multiple terminals, real Git (commit, branches, merge, diff, push/pull) and GitHub
  import, test runner with pass/fail counts, a **time-travel debugger** for Python with
  breakpoints, global search (Ctrl+K), teams and sharing, snapshots, editor settings that follow
  your account.
- **AI modes**: ask, plan, agent, debug, architect (live Mermaid diagram) and review.
- **Live preview and deploys**: instant preview with phone/tablet/desktop sizes, dev-server
  previews, one-click static deploys with history and rollback, custom domains with DNS checks.
- **Discord bots**: discord.py / discord.js / TypeScript templates, encrypted token storage,
  start/stop/restart with real status (Online only after Discord confirms), crash hints and a
  bot assistant.
- File history with one-click revert, project zip import/export, templates (website, Python,
  Flask API, Node, canvas game, Lua, Next.js, React + Vite, FastAPI, three Discord bots and more), usage dashboard, admin panel, audit log.

## Quick start

```bash
cp .env.example .env              # add the values printed by: python scripts/generate_secrets.py
docker compose up --build         # then open http://localhost:3000
```

No Docker? See **[docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md)**, which also covers getting the
free keys and putting the site online for $0 (Netlify + Render + Neon).

## Repository layout

```
frontend/            Next.js 16 + React 19 + Tailwind 4 + Monaco
  app/               pages (landing, auth, welcome quiz, dashboard, workspace, settings, admin…)
  features/          workspace (editor setup, diagnostics, runners, panels), chat
  components/ lib/   shared UI, API client, auth context
  tests/ e2e/        vitest unit tests, Playwright end-to-end tests
backend/             FastAPI + SQLAlchemy 2 + Alembic + Postgres
  app/auth           sessions, CSRF, Google OAuth, verification, reset
  app/projects       files, storage backends, history, zip import/export
  app/providers      Gemini / Groq / OpenRouter / Ollama with fallback
  app/agent          agent state machine, tools, approvals, revert
  app/execution      command allowlist, runner client
  app/admin app/api  admin, AI endpoints, dashboard, usage, Drive
  tests/             pytest suite
workers/execution/   sandbox runner service + locked-down sandbox image
infrastructure/      Render blueprint, Netlify notes
scripts/             secrets generator, local setup, sandbox test
docs/                setup, architecture, API, security, deployment, status
```

## Docs

| | |
|-|-|
| [SETUP_GUIDE.md](docs/SETUP_GUIDE.md) | Step-by-step from zero to live, for free |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the pieces fit together |
| [API.md](docs/API.md) | Every HTTP and WebSocket endpoint |
| [SECURITY.md](docs/SECURITY.md) | Security model and go-live checklist |
| [DEPLOYMENT.md](docs/DEPLOYMENT.md) | Hosting options and the execution runner |
| [CONTRIBUTING.md](docs/CONTRIBUTING.md) | Dev setup, tests, conventions |
| [DEVELOPMENT_STATUS.md](docs/DEVELOPMENT_STATUS.md) | What's done, verified, and next |
| [IDE_FEATURE_STATUS.md](docs/IDE_FEATURE_STATUS.md) | Every IDE feature with its status and how it was checked |
| [IDE_UPGRADE_PLAN.md](docs/IDE_UPGRADE_PLAN.md) / [IDE_ARCHITECTURE.md](docs/IDE_ARCHITECTURE.md) | The v2 plan and how the workspace is built |
| [DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md) | Brand, colours, type, components and motion |
| [DISCORD_BOT_DEVELOPMENT.md](docs/DISCORD_BOT_DEVELOPMENT.md) | Making and running Discord bots |
| [BOT_RUNTIME_ARCHITECTURE.md](docs/BOT_RUNTIME_ARCHITECTURE.md) / [BOT_HOSTING_STATUS.md](docs/BOT_HOSTING_STATUS.md) | How bots run, and where you can host them |

## Tests

```bash
cd backend && .venv/bin/pytest -q      # 122 tests
cd frontend && npm test                # unit tests
cd frontend && npm run e2e             # browser tests against a running app
bash scripts/test-sandbox.sh           # sandbox isolation (Docker)
```

---

© Drone Hive Studios. Built by ndrone40.
