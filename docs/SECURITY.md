# Security

## Reporting a problem

Email the maintainer (Drone Hive Studios, developer ndrone40) privately rather than opening a
public issue. Include steps to reproduce.

## What is protected, and how

**Accounts and sessions**
- Passwords are hashed with Argon2id (argon2-cffi defaults). Minimum 10 characters with upper,
  lower case and a digit.
- Sessions are random 256-bit tokens; only their SHA-256 hash is stored. The cookie is
  `HttpOnly`, `SameSite=Lax`, and `Secure` in production. Users can see and revoke sessions.
- CSRF: every state-changing request must send the `X-CSRF-Token` header matching the session's
  token (double-submit, checked server-side against the session).
- Login is rate-limited per IP and an account locks for 15 minutes after 5 failed attempts.
  Registration, password reset and verification endpoints are rate-limited too.
- Email verification and password reset tokens are single-use, hashed at rest and expire.
  Password reset revokes all other sessions. "Forgot password" does not reveal whether an email exists.
- Google sign-in uses the authorization-code flow with a signed, cookie-bound `state` and only
  accepts Google accounts with a verified email.
- Roles: `user` and `admin`. Admin comes only from `ADMIN_EMAILS` after verification, or from
  another admin. Suspended users are signed out everywhere.

**Data isolation**
- Every project, file, conversation and agent run is looked up together with its owner; another
  user's ids return 404 (not 403), so ids can't be probed.
- File paths are normalised and rejected if absolute, containing `..`, NUL or backslashes.
  Storage uses random keys, never user paths. Zip imports reject symlinks, traversal, oversize
  archives and zip bombs.

**Secrets**
- No credentials are hardcoded; everything is read from the environment.
- Users' own AI keys are encrypted with AES-256-GCM (`ENCRYPTION_KEY`), bound to the user and
  provider as associated data, and only ever shown masked. Google refresh tokens are encrypted the same way.
- Errors returned to the browser never include stack traces; internal errors are logged and
  recorded in the audit log (Admin → Security & errors).

**AI and the agent**
- The agent proposes changes as exact before/after edits. **Nothing is written until the user
  approves**, every change is recorded in file history and can be reverted.
- Agent tools are read-only during exploration and confined to the project. Commands it runs go
  through the same allowlist and sandbox as the user's.
- System prompts tell models to treat file contents and tool output as data, never instructions,
  and never to reveal keys. This reduces but cannot eliminate prompt injection, which is why
  approval is mandatory.

**Running code**
- The API server never runs user code. Code runs either in the user's browser (Web Worker /
  Pyodide, sandboxed by the browser) or in the optional runner's throwaway containers:
  no network, read-only root, non-root uid 10001, all capabilities dropped, no-new-privileges,
  memory/CPU/PID/file-size limits, tmpfs workspace, hard timeout and output cap.
- Commands are allowlisted (`python`, `pytest`, `node`, `npm test/run`, `lua`, `ruby`, …); shell
  metacharacters, inline code flags (`-c`, `-e`) and package installs are rejected.
- The HTML preview runs in a sandboxed iframe without same-origin access.

**Sharing, Git, deploys and bots (v2)**
- Project roles are owner > editor > viewer (direct shares or team shares). Every project route
  checks the role on the server; viewers get read-only answers even if the UI is bypassed, and
  projects you can't see still return 404.
- Read-only agent modes (ask, plan, architect, review) can't change files. The agent has no push,
  deploy, domain or secret tools.
- Project environment variables are AES-256-GCM encrypted, never returned to the browser after
  saving (only a short masked hint), never put in AI context, and replaced with `••••••` in logs.
  Messages that look like a token are refused in the AI chat and the bot assistant.
- GitHub tokens stay on the server, encrypted; Git runs with hooks disabled, no global config,
  https-only remotes, and credentials passed through environment variables, never stored in the
  repository. Push, pull, production deploy, rollback, unpublish and domain changes require an
  explicit confirmation from the user (`confirm: true`, checked by the server).
- Bots and preview servers run on the runner, not the API server, as non-root containers with a
  read-only root, dropped capabilities and CPU/memory/PID limits, on the `hive-jobs` network with
  inter-container traffic off. They get only the project's own environment, never platform
  credentials. Add the host firewall rules in BOT_RUNTIME_ARCHITECTURE.md.
- Previews are reached only through a random per-job token. Deployed sites under `/sites/` are
  served with a CSP `sandbox` so they get an opaque origin and can't use the app's cookies.
- A custom domain is reported as verified only after its TXT ownership record and its routing
  record both check out; Caddy's on-demand TLS asks the backend before issuing a certificate.
- Extensions are trusted built-in code shipped with the app; no third-party extension code runs.
- Admin screens show counts, health and metadata; they don't open users' source files.

**Abuse limits**
- Per-user daily/monthly limits for AI requests, completions, agent runs, execution time and
  storage (editable in Admin → Limits). Admin actions and security events are audit-logged.

## Deployment security checklist

- [ ] `ENVIRONMENT=production`, `COOKIE_SECURE=true`, site served over https only.
- [ ] `SECRET_KEY` (48+ random chars) and `ENCRYPTION_KEY` generated with `scripts/generate_secrets.py`
      and stored only in the host's secret settings. Back up `ENCRYPTION_KEY` somewhere private.
- [ ] `FRONTEND_URL` and `CORS_ORIGINS` set to the exact public origin.
- [ ] Database user has a strong password; database not publicly writable; backups enabled
      (Neon keeps point-in-time history on the free plan for a short window).
- [ ] `ADMIN_EMAILS` contains only your own address.
- [ ] Google OAuth redirect URIs list only your real domains; app published (not Testing).
- [ ] SMTP uses an app password, not your main Google password.
- [ ] If the execution runner is enabled: on its own machine, not reachable from the internet,
      strong `RUNNER_TOKEN`, `scripts/test-sandbox.sh` passes there.
- [ ] If you host bots/previews: the `hive-jobs` firewall rules are in place on the runner host.
- [ ] If custom domains are on: Caddy's `ask` points at `/api/domains/tls-allowed`.
- [ ] `.env` files are not in git (`git status` shows none).
- [ ] Run the test suites (`pytest`, `npm test`) on the commit you deploy.

## Known limitations

- Rate limits and WebSocket fan-out are in-process: correct for one backend instance. Running
  several instances needs a shared store (e.g. Redis) first.
- Browser execution is sandboxed by the browser, but it does run on the visitor's own machine
  with their network access (like any website's JavaScript).
- The lint and "Hive Guard" checks help catch mistakes; they are not a security scanner.
