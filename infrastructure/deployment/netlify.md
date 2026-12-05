# Netlify settings for the frontend

Everything is in `netlify.toml` at the repo root:

- Base directory `frontend`, build command `npm run build` (Netlify's Next.js adapter is automatic).
- Edge function `api-proxy` on `/api/*` forwards to the Render backend with streaming.
- Long cache headers for `/monaco/*` and `/pyodide/*`.

Environment variables to set in the Netlify UI (and only these):

- `BACKEND_URL` = your Render URL, e.g. `https://hive-code-api.onrender.com`
- `NEXT_PUBLIC_WS_URL` = the same URL with `wss://`, e.g. `wss://hive-code-api.onrender.com`

Secrets (AI keys, OAuth client secrets, `ENCRYPTION_KEY`, `SECRET_KEY`) belong on Render, never on
Netlify. See docs/SETUP_GUIDE.md step 3.4 for the full walkthrough.

Other hosts: the frontend also builds as a standalone Node server (`frontend/Dockerfile`) and works
on any Next.js host that supports rewrites, with the same two variables.
