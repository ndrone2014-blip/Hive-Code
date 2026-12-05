# Hive Code: step-by-step setup guide

This guide takes you from the zip file to a working Hive Code, first on your own computer
and then live on the internet, **for $0**. Every service used has a free plan and none of
them need a credit card for what Hive Code uses.

You will:

1. Get the free accounts and keys you need (about 20 minutes, once).
2. Run Hive Code on your computer to try it.
3. Put it online (Neon database + Render backend + Netlify website).

If something goes wrong, jump to [Troubleshooting](#troubleshooting) at the end.

---

## Part 0. Install the tools (once)

| Tool | Why | Get it |
|------|-----|--------|
| **Git** | upload the code to GitHub | https://git-scm.com/downloads |
| **Python 3.12 or newer** | runs the backend | https://www.python.org/downloads/ (on Windows tick **"Add python.exe to PATH"**) |
| **Node.js 22 LTS** | runs the website | https://nodejs.org |
| **PostgreSQL 17** *(local testing only)* | the database on your computer | https://www.postgresql.org/download/ |
| **Docker Desktop** *(optional)* | the one-command way to run everything, plus the server code sandbox | https://www.docker.com/products/docker-desktop/ |

> **Shortcut:** if you install Docker Desktop you can skip Python, Node and PostgreSQL for local
> testing and use [Option A](#option-a-one-command-with-docker) below.

---

## Part 1. Free accounts and keys

Make a text file somewhere private called `my-hive-keys.txt` and paste each value into it as you go.
**Never** put these values in GitHub, screenshots or chats.

### 1.1 Secrets for Hive Code itself

In a terminal, inside the unzipped `hive-code` folder:

```bash
python scripts/generate_secrets.py
```

(on Mac/Linux it may be `python3`). It prints three lines: `SECRET_KEY=…`, `ENCRYPTION_KEY=…`,
`RUNNER_TOKEN=…`. Copy all three into your keys file.

- `SECRET_KEY` signs sign-in links and tickets.
- `ENCRYPTION_KEY` encrypts people's own AI keys, project environment variables (such as a
  Discord bot token) and GitHub tokens in the database. **Without it you can't save
  environment variables. If you lose or change it, saved values can no longer be read**
  (users just re-enter them).

### 1.2 AI keys (add at least one; all are free)

Hive Code tries them in order (Gemini → Groq → OpenRouter → Ollama) and automatically falls back
to the next one if one is down or out of free quota. Two or three keys make it much more reliable.

**Google Gemini (recommended first):**
1. Go to https://aistudio.google.com/apikey and sign in with Google.
2. Click **Create API key** → pick or create a project → copy the key → save as `GEMINI_API_KEY`.

**Groq (very fast):**
1. Go to https://console.groq.com/keys, sign up.
2. **Create API Key** → copy → save as `GROQ_API_KEY`.

**OpenRouter (many free models):**
1. Go to https://openrouter.ai/keys, sign up.
2. **Create Key** → copy → save as `OPENROUTER_API_KEY`.
   Hive Code uses the `openrouter/free` router, which only picks free models.

**Ollama (optional, AI on your own computer, no key):** install from https://ollama.com,
run `ollama pull qwen2.5-coder:7b`, and set `OLLAMA_BASE_URL=http://localhost:11434/v1`.
This only works while your computer is on, so it is for local use.

> Free tiers have rate limits (requests per minute and per day). Hive Code shows a friendly
> message when a provider is out of quota and moves on to the next one. Users can also paste their
> own free keys in **Settings → AI Providers** so they get their own quota.

### 1.3 Google sign-in and Google Drive backup

This lets people click **Continue with Google**, and lets them back up projects to their own
Google Drive. You need your website address for this, so if you are only testing locally use
`http://localhost:3000` now and add the live address later (step 3.4).

1. Go to https://console.cloud.google.com and create a project called `Hive Code`.
2. **APIs & Services → Library**: search **Google Drive API** → **Enable**.
3. **Google Auth Platform** (or **APIs & Services → OAuth consent screen**) → **Get started**:
   - App name `Hive Code`, your support email, **Audience: External**, your contact email → Create.
4. **Data access → Add or remove scopes**: tick `openid`, `.../auth/userinfo.email`,
   `.../auth/userinfo.profile`, and add `https://www.googleapis.com/auth/drive.file` → Save.
   (`drive.file` only lets Hive Code see files **it** created, never the rest of someone's Drive.)
5. **Audience**: while testing, add your own Gmail under **Test users**. When you go live, click
   **Publish app** so anyone can sign in. (Apps left in *Testing* mode lose Drive access after 7 days.)
6. **Clients → Create client** → *Web application*, name `Hive Code web`.
   Under **Authorized redirect URIs** add:
   - `http://localhost:3000/api/auth/google/callback`
   - later also `https://YOUR-SITE.netlify.app/api/auth/google/callback`
7. Create → copy **Client ID** → `GOOGLE_CLIENT_ID` and **Client secret** → `GOOGLE_CLIENT_SECRET`.

### 1.4 Email (verification and password reset) with Gmail

1. Turn on **2-Step Verification** on your Google account: https://myaccount.google.com/security
2. Go to https://myaccount.google.com/apppasswords, create one called `Hive Code`, copy the
   16-letter password (no spaces).
3. Save: `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER=you@gmail.com`,
   `SMTP_PASSWORD=<the app password>`, `SMTP_FROM=Hive Code <you@gmail.com>`.

Gmail allows roughly 500 emails a day, which is plenty to start. If you skip email, set
`EMAIL_VERIFICATION_REQUIRED=false`; people who sign in with Google are verified automatically anyway.

### 1.5 Make yourself the admin

Save `ADMIN_EMAILS=you@gmail.com`. When that email signs up and is verified (Google sign-in
counts) it gets the **Admin** page.

---

## Part 2. Run it on your computer

### Option A: one command with Docker

1. Open the `hive-code` folder in a terminal.
2. Copy `.env.example` to `.env` and paste in your values from Part 1
   (at least `SECRET_KEY`, `ENCRYPTION_KEY`, `RUNNER_TOKEN` and one AI key).
3. Run:
   ```bash
   docker compose up --build
   ```
   The first build takes several minutes.
4. Open http://localhost:3000 and click **Get started**.

This also starts the **server sandbox**, so the **Server** run option works for Python, Node,
Lua, Ruby, C and C++ in locked-down containers (no network, no secrets).

### Option B: without Docker

1. Create the database (in **pgAdmin** or `psql`):
   ```sql
   CREATE USER hive WITH PASSWORD 'hive';
   CREATE DATABASE hive OWNER hive;
   ```
2. Run the setup script (Mac/Linux, or Git Bash on Windows):
   ```bash
   bash scripts/setup-local.sh
   ```
   It creates `backend/.venv`, installs everything, writes `backend/.env` with fresh secrets and
   creates the database tables.

   *Manual Windows (PowerShell) version:*
   ```powershell
   cd backend
   python -m venv .venv
   .venv\Scripts\pip install -r requirements-dev.txt
   copy .env.example .env      # then open .env and paste SECRET_KEY, ENCRYPTION_KEY, keys…
   .venv\Scripts\alembic upgrade head
   cd ..\frontend
   npm install
   ```
3. Open `backend/.env` and paste your AI key(s), Google and email values.
4. Start the backend (terminal 1):
   ```bash
   cd backend
   .venv/bin/uvicorn app.main:app --reload --port 8000     # Windows: .venv\Scripts\uvicorn ...
   ```
5. Start the website (terminal 2):
   ```bash
   cd frontend
   npm run dev
   ```
6. Open http://localhost:3000.

Without Docker, code runs **in the browser** (Python via Pyodide, JavaScript and TypeScript).
That is also how the free online version works.

### Check that it works

- Sign up → the "How well do you know code?" skill check appears → finish it.
- Open the starter project, type a mistake (for example a closing `</span>` with no opening tag):
  a red squiggle and a **Problems** entry appear while you type.
- Press **Run**: the website preview or terminal output appears.
- Ask the **Assistant** something: the answer streams in. If it says no provider is set up,
  your AI key is missing from `backend/.env` (restart the backend after editing it).

### Run the tests

```bash
cd backend && .venv/bin/pytest -q          # backend: auth, projects, AI, agent, admin, security
cd frontend && npm test                    # frontend unit tests
cd frontend && npm run e2e                 # browser tests (needs the app running, with EMAIL_VERIFICATION_REQUIRED=false)
bash scripts/test-sandbox.sh               # sandbox isolation test (needs Docker)
```

---

## Part 3. Put it online for free

The free setup is three services:

| Piece | Service | Free plan notes |
|-------|---------|-----------------|
| Database | **Neon** (neon.tech) | Free Postgres with 0.5 GB storage; does not expire |
| Backend API | **Render** (render.com) | Free web service; **sleeps after 15 minutes idle** and takes about a minute to wake up |
| Website | **Netlify** (netlify.com) | Free plan: 300 credits a month with a hard stop (no surprise bill). See 3.4 for what uses credits |

Netlify can't run the Python backend, which is why the backend lives on Render and the website on Netlify.

(Render's own free Postgres is deleted after 30 days, which is why the database is on Neon.)

### 3.1 Put the code on GitHub

Your repository is `ndrone2014-blip/Hive-Code`. If you are using this zip instead of the branch,
create a repo on GitHub and push the folder:

```bash
cd hive-code
git init && git add . && git commit -m "Hive Code"
git branch -M main
git remote add origin https://github.com/YOUR-NAME/Hive-Code.git
git push -u origin main
```

`.gitignore` already keeps `.env` files out of GitHub.

### 3.2 Database on Neon

1. Sign up at https://neon.tech (Google sign-in is fine) → **Create project** `hive-code`
   (pick the region closest to your Render region, e.g. US East / Ohio).
2. On the dashboard click **Connect**, copy the connection string
   (`postgresql://…neon.tech/neondb?sslmode=require`). Save as `DATABASE_URL`.

### 3.3 Backend on Render

1. Sign up at https://render.com with GitHub.
2. **New → Blueprint** → choose your repo → **Blueprint path**:
   `infrastructure/deployment/render.yaml` → Continue.
3. Render asks for the values marked secret. Fill in:
   - `DATABASE_URL`: from Neon
   - `FRONTEND_URL` and `CORS_ORIGINS`: your Netlify address. If you don't know it yet, put
     `https://hive-code.netlify.app` and fix it after step 3.4.
   - `ENCRYPTION_KEY` and `SECRET_KEY`: Render makes these for you (leave them as generated)
   - `SMTP_HOST`: `smtp.gmail.com` if you set up Gmail SMTP, otherwise leave empty. New accounts
     skip the email check (`EMAIL_VERIFICATION_REQUIRED=false`) until you turn it on
   - **AI keys go here, on Render** (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`), not on
     Netlify. The website never sees them.
   - Google ID/secret, `ADMIN_EMAILS`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`
4. **Apply**. The first deploy takes a few minutes. It runs the database migrations automatically.
5. Copy your backend address, e.g. `https://hive-code-api.onrender.com`, and check
   `https://hive-code-api.onrender.com/api/health` shows `"ok":true`.

*(No Blueprint? Use **New → Web Service** → your repo → Root directory `backend`, Runtime
**Docker**, Instance type **Free**, health check path `/api/health`, and add the environment
variables from `infrastructure/deployment/render.yaml` by hand, plus `SECRET_KEY` from your keys file.)*

### 3.4 Website on Netlify

The repo already has a `netlify.toml` at its root, so Netlify knows to build the `frontend`
folder. It also sets up a small forwarder (`frontend/netlify/edge-functions/api-proxy.ts`) that
passes every `/api/...` request to your Render backend. That keeps sign-in cookies on your
website's own address and lets AI answers stream in word by word.

1. Sign up at https://netlify.com with GitHub → **Add new project → Import an existing project**
   → GitHub → pick `Hive-Code`.
2. Leave the build settings as Netlify shows them (they come from `netlify.toml`: base directory
   `frontend`, build command `npm run build`). Pick the `main` branch.
3. **Environment variables** (Add environment variables → Add a single variable):
   - `BACKEND_URL` = `https://hive-code-api.onrender.com` (your Render address, no slash at the end)
   - `NEXT_PUBLIC_WS_URL` = `wss://hive-code-api.onrender.com`

   These two are the only ones Netlify needs. **Don't put AI keys, Google secrets or any other
   secret on Netlify**, and never in a variable starting with `NEXT_PUBLIC_` (those are sent to
   every visitor's browser). Secrets live on Render (step 3.3).
4. **Deploy**. Your site is at something like `https://hive-code.netlify.app`
   (rename it under **Project configuration → Change project name**).
5. Go back to Render → your service → **Environment** and make sure `FRONTEND_URL` and
   `CORS_ORIGINS` are exactly this address (no slash at the end). Save (it redeploys).
6. In Google Cloud (step 1.3.6) add `https://hive-code.netlify.app/api/auth/google/callback`
   as an authorized redirect URI, and **Publish** the app. If you use GitHub connect, set the
   GitHub OAuth app's callback to `https://hive-code.netlify.app/api/integrations/github/callback`.
7. Open `https://hive-code.netlify.app/api/health`. It should show `"ok":true`. If it says the site
   isn't connected to its backend, `BACKEND_URL` is missing: add it and redeploy.

Open your site, sign in with Google, and you're live.

**Netlify free credits.** The free plan gives 300 credits a month and pauses the site (no bill)
if you run out. Roughly: each production deploy costs 15 credits, 1 GB of visitor downloads costs
20, and 10,000 requests cost 2. Deploy previews don't count. The editor (Monaco, about 18 MB) and
in-browser Python (about 13 MB) are cached by each visitor after their first load, but a new
visitor downloads them once, so 300 credits is roughly 15 GB of traffic. Push changes in batches
rather than one deploy per tiny edit. Check usage under **Team → Usage & billing**.

**If the first request after a quiet spell fails.** Netlify waits up to 40 seconds for the backend
to start answering, and a sleeping Render free service can take about a minute to wake. The site
then shows "The backend didn't answer… try again in a minute". Step 3.5 keeps the backend awake
so this doesn't happen.

### 3.5 Optional: keep the backend awake

The free Render backend falls asleep after 15 minutes with no visitors, so the first visit after
that is slow. A free monitor such as UptimeRobot (https://uptimerobot.com) pinging
`https://YOUR-BACKEND.onrender.com/api/health` every 10 minutes keeps it awake. One always-on
service fits inside Render's 750 free hours a month.

### 3.6 What runs where on the free setup

- **Code runs in the user's browser** (Python, JavaScript, TypeScript, HTML/CSS preview).
  This costs you nothing and is safe for your server.
- The **Server** run option (Lua, Ruby, C/C++, Node with npm scripts) needs the Docker runner,
  which free hosts can't run. It appears greyed out online. If you later get a small VPS
  (or a spare computer), run `workers/execution` there and set `EXECUTION_RUNNER_URL` and
  `EXECUTION_RUNNER_TOKEN` on Render. See `docs/DEPLOYMENT.md`.
- **Project files** are stored in Neon (because `STORAGE_BACKEND=database`), so nothing is lost
  when Render restarts.

---

## Part 4. Where to change things

| I want to… | Edit |
|------------|------|
| Change free usage limits | **Admin → Limits** in the app (no code) |
| Turn an AI provider off, or check its health | **Admin → AI providers** |
| Post a site-wide announcement | **Admin → Announcements** |
| Change AI models | `GEMINI_MODEL`, `GROQ_MODEL`, `OPENROUTER_MODEL` env vars (see `backend/app/core/config.py`) |
| Change the provider order | `PROVIDER_ORDER` env var |
| Edit the landing page text | `frontend/app/page.tsx` |
| Edit colors | `frontend/app/globals.css` (the `@theme` block) |
| Add a starter template | `backend/app/projects/templates.py` |
| Add editor snippets (autofill) | `frontend/features/workspace/snippets.ts` |
| Change the skill-check questions | `frontend/app/welcome/page.tsx` |
| Turn built-in extensions on/off | **Extensions** page in the app (per user) |
| Change how many bots/previews a user can run | **Admin → Limits** (`max_running_jobs`) |

## Part 5. Optional extras (v2)

All of these are optional; the app works without them.

| Extra | What you set | Guide |
|---|---|---|
| GitHub connect and import | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | DEPLOYMENT.md → GitHub integration |
| Discord bot hosting and dev-server previews | A runner host + `EXECUTION_RUNNER_URL`, `EXECUTION_RUNNER_TOKEN`, `ENCRYPTION_KEY` | BOT_HOSTING_STATUS.md |
| Correct links to deployed sites | `BACKEND_PUBLIC_URL` (your Render address) | DEPLOYMENT.md → Deployed sites |
| Sites on your own subdomain / custom domains with HTTPS | `DEPLOY_BASE_DOMAIN`, `CUSTOM_DOMAIN_TARGET`, Caddy on a VPS | DEPLOYMENT.md → Deployed sites |

On the free Netlify + Render + Neon setup, static deploys work at
`https://YOUR-BACKEND.onrender.com/sites/<name>/` with nothing extra.

---

## Troubleshooting

**"No AI provider is set up yet"**: no AI key reached the backend. Check the variable name
(`GEMINI_API_KEY` etc.), then restart the backend (Render: **Manual Deploy → Deploy latest commit**).

**Google sign-in says `redirect_uri_mismatch`**: the redirect URI in Google Cloud must be exactly
`<FRONTEND_URL>/api/auth/google/callback`, same `https`, no extra slash.

**Google says "access blocked / app not verified"**: you are not a test user. Add your email under
**Audience → Test users**, or publish the app.

**Signed in but immediately signed out on the live site**: `COOKIE_SECURE=true` needs `https`
(Netlify is https, so this means `FRONTEND_URL` doesn't match the address you opened).

**Render says "Refusing to start in production without …"**: set the variables it lists
(`SECRET_KEY` 32+ characters, `ENCRYPTION_KEY`, `COOKIE_SECURE=true`).

**`ENCRYPTION_KEY must decode to exactly 32 bytes`**: use the value from `scripts/generate_secrets.py`.

**Emails don't arrive**: check spam; check the Gmail app password; locally with no SMTP the
verification link is printed in the backend terminal.

**First load is slow online**: Render is waking up (about a minute). See 3.5.

**Netlify shows "The site isn't connected to its backend yet"**: add `BACKEND_URL` under
**Project configuration → Environment variables** on Netlify, then **Deploys → Trigger deploy**.

**Netlify shows "The backend didn't answer"**: Render was asleep or is redeploying. Wait a minute
and reload; set up the uptime ping in 3.5 so it stays awake.

**Netlify build fails**: check the deploy log. The base directory must be `frontend` (it comes from
`netlify.toml` at the repo root; don't override it in the Netlify UI).

**Netlify site paused, "usage limit reached"**: the free 300 credits ran out for the month.
It comes back next month, or check **Usage & billing** for what used them (usually deploys or
bandwidth).

**Python "Loading Python (first run only)…" takes a while**: the browser downloads Python once
(about 10 MB), then it's cached.

**"Environment variables need ENCRYPTION_KEY" (503)**: set `ENCRYPTION_KEY` on the backend and restart.

**Bot shows "Starting" for a long time**: it is installing packages or waiting for Discord. If the
hint says the token was rejected, reset it in the Discord Developer Portal and save it again under
Environment. A bot is shown Online only after Discord confirms the login.

**Start bot says the runner isn't configured**: bots need a runner host. See BOT_HOSTING_STATUS.md.

**Custom domain stays "waiting for DNS"**: DNS can take up to a day. Check both records with
`nslookup -type=TXT _hive-verify.yourdomain.com` and `nslookup yourdomain.com`, then press Verify.

**Live agent/terminal updates don't appear online**: set `NEXT_PUBLIC_WS_URL=wss://<render address>`
on Netlify and redeploy (it is read at build time).
