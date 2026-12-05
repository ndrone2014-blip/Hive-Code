# Hive Code security (master expansion)

The older SECURITY.md still applies (sessions, CSRF, sandboxing, deploy isolation). This adds the rules for the new parts.

## Secrets
- Every user secret (AI keys, API Hub keys, integration tokens, TOTP secrets, project env vars) is encrypted with
  AES-GCM using `ENCRYPTION_KEY`, with associated data binding it to its owner (`apihub:{user}:{id}`,
  `integration:{user}:{connector}`, `totp:{user}`…), so a value copied to another row won't decrypt.
- Secrets are never returned to the browser: responses carry a masked hint only. They are never logged, never put in
  AI prompts, never committed. Admin endpoints never list users' keys; the plan waitlist shows counts, not names.
- Chat messages and project memory that look like tokens are refused (`looks_like_token`).

## AI privacy
- Files matching `.env*`, `*.pem`, `*.key`, SSH keys, `credentials.json`, `*secret*.json`, `.npmrc`, `.netrc`,
  `*.sqlite`, `*.db` (and any project patterns) are never sent to an AI provider: retrieval, the open-file context
  and the agent's read/search tools all check `privacy.is_excluded`.
- A project owner can switch AI off for the project or limit which providers may receive its code; the server enforces
  it in `registry.resolve` (client checks are not trusted).
- Project files and memory are marked as untrusted content in prompts; agent edits still need approval.

## Outbound calls
- API Hub tests only call the fixed https URL in the catalog entry (admin-controlled, https enforced by validation),
  without following redirects, and only return a status message, never the body.
- Integration checks call each service's documented endpoint. The only user-supplied URL (Grafana) must be https on
  port 443 and resolve to public addresses only (no private, loopback or link-local IPs).

## Accounts
- Two-factor: RFC 6238 TOTP, ±1 step window, codes can't be reused (last step stored), 6 tries per 5 minutes, then the
  pending sign-in is dropped. Recovery codes are stored as sha256 hashes and work once. Turning 2FA on/off needs the
  current password (for accounts that have one) and a valid code. Google sign-in also asks for the code.
- The pending second step lives in server memory for 5 minutes; a restart just means signing in again.

## Billing
- `BILLING_ENABLED = False` is a constant, not a setting. The only billing provider refuses every charge. No payment
  details are collected anywhere.

## Known issue
- `npm audit` reports a DOMPurify advisory (GHSA-qm7q-q8h9-jg8q) through Monaco 0.58. It concerns the
  `SAFE_FOR_TEMPLATES` option, which Hive Code doesn't use; it will be cleared when Monaco ships a fixed DOMPurify.
