# Hive Code master plan

Hive Code (Drone Hive Studios | Developer ndrone40) is a browser IDE that warns you while you type when code
won't work, with AI help, real Git, previews, deploys and Discord bot hosting. This plan covers the
"Master platform expansion" spec (parts 1–18). Status words used everywhere in these docs:

- **Planned**: designed, no code yet.
- **In development**: some code exists, not finished.
- **Implemented**: built and reachable in the app.
- **Tested**: implemented and covered by automated tests (named in HIVE_CODE_FEATURE_STATUS.md).
- **Blocked by external configuration**: built, but needs an account, key or host only the owner can provide.

## Phases

| Phase | Scope | Status |
|---|---|---|
| 1. Audit | Compare the existing app (v1, v2 IDE, premium redesign) with the spec | Done 2026-12-05 |
| 2. Brand | Exact Drone Hive logo, ink/ivory/honey palette, honeycomb motifs (docs/DESIGN_SYSTEM.md) | Implemented (earlier update) |
| 3. Accounts | Google + email sign-in, verification, reset, sessions, deletion (earlier); username and two-factor sign-in (this update) | Tested |
| 4. AI Provider Manager | 8 providers, catalog, model discovery, key tests, priority/fallback, privacy | Tested (real AI calls need keys) |
| 5. API Hub | 19-API catalog with honest pricing, encrypted keys, tests, project assignment, admin-editable catalog | Tested |
| 6. Integrations | 19 connectors (code hosts, deploy, databases, messaging, design/planning, monitoring) | Tested with mocked services; real tokens not yet tried |
| 7. Agent modes and change management | Ask/Plan/Agent/Debug/Architect/Review with approval, pause, revert | Tested (earlier update) |
| 8. Workspace | Editor, terminal, debugger, live preview with devices, deploy | Tested (earlier update) |
| 9. Discord bots | Templates, token in encrypted env, runner jobs, honest Online status | Implemented; hosting blocked by needing a Docker runner host |
| 10. Cloud projects | Database file storage, snapshots, Drive backup, teams, sharing | Implemented (Drive backup blocked by Google OAuth setup) |
| 11. Project AI memory | Editable, deletable memory that the AI sees, secrets refused | Tested |
| 12. Plans | Free / Pro / Ultimate with **billing off**, waitlist, billing abstraction | Tested |
| 13. Admin Center | Users, providers, limits, audit, announcements (earlier); API Hub catalog + plan wording APIs (this update) | Implemented; the admin screen for the API Hub catalog is still API-only |
| 14. Notifications | Bell feed plus per-group preferences | Tested |
| 15. Security | See HIVE_CODE_SECURITY.md | Ongoing |
| 16. $0 development | Netlify free + Render free + Neon free; free AI tiers | In use |
| 17. Docs | The 12 required documents | This set |

## What's next (not built yet)

- Admin page UI for editing the API Hub catalog (the API exists: `PUT /api/admin/hub/apis/{id}`).
- OAuth sign-in flows for Integrations (today they use tokens the user creates; Gmail needs an approved Google app).
- Real-time co-editing, language servers for Java/Go/Rust, a hosted Docker runner for always-on bots.
- Paid plans: only after a payment provider is chosen and reviewed. Billing stays off until then.
