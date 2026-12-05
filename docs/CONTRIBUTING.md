# Contributing

## Dev setup

Follow [SETUP_GUIDE.md](SETUP_GUIDE.md) Part 2 (Option B gives hot reload on both sides).

- Backend: `cd backend && .venv/bin/uvicorn app.main:app --reload --port 8000`
- Frontend: `cd frontend && npm run dev`

## Checks before a pull request

```bash
cd backend && .venv/bin/pytest -q                  # all backend tests (SQLite by default)
HIVE_TEST_DATABASE_URL=postgresql+psycopg://hive:hive@localhost:5432/hive_test .venv/bin/pytest -q   # same on Postgres
cd frontend && npm run lint && npm test && npm run build
cd frontend && npm run e2e                         # with the app running locally
bash scripts/test-sandbox.sh                       # if you touched execution
```

## Conventions

- **No fake AI output.** Features call a real provider or show an honest "not configured" state.
- **No secrets in code.** Add new settings to `app/core/config.py` and `backend/.env.example`.
- **Ownership on every query.** Use `projects.service.get_owned_project` (or filter by
  `owner_id`/`user_id`) for anything user-owned, and return 404 for other users' ids.
- **Never run user code in the API process.** Use the runner or the browser workers.
- **Schema changes** go through Alembic: `alembic revision --autogenerate -m "..."`, then review.
- **Tests** for every new endpoint, including the unauthenticated and other-user cases.
- Frontend: TypeScript strict, Tailwind classes, the component classes in `app/globals.css`
  (`btn-primary`, `card`, `input`…), and `useDialogs()` instead of `alert/confirm`.
- Keep user-facing text plain and friendly; beginners use this.

## Commit messages

Short imperative summary line ("Add Lua lint for unclosed functions"), then details if needed.
