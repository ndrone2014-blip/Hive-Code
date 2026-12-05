# IDE upgrade plan

_Written 2026-12-05 for the v2 "Ultimate IDE" update. What is actually done is tracked in
[IDE_FEATURE_STATUS.md](IDE_FEATURE_STATUS.md); how it fits together is in
[IDE_ARCHITECTURE.md](IDE_ARCHITECTURE.md)._

## Goal

Turn Hive Code from "an editor with AI" into a full browser IDE: real Git, real runs, real
tests, a debugger, previews, deploys and Discord bot hosting, without fake output and
without spending money to run it.

## Rules the work followed

1. Nothing is simulated. Terminal output, test counts, Git results, deploy status and bot
   status all come from real processes. If something can't run (no runner, no key), the UI
   says so and why.
2. The server decides permissions. Viewer / editor / owner roles are checked on every API
   call; the UI only hides buttons.
3. Anything that publishes or reaches outside needs a button press: production deploys,
   rollbacks, domain changes, Git push/pull, starting a bot.
4. Secrets stay on the server, encrypted, masked in logs, and never go to the AI.
5. User code never runs inside the main app. It runs on the separate sandbox runner.
6. No feature may break an existing one: the v1 test suites stay green.

## Phases

| Phase | Scope | Status |
|---|---|---|
| 1. Foundations | Roles and sharing, teams, project index (files, symbols, frameworks), encrypted environment, job model | Done |
| 2. Workspace shell | Activity bar, resizable side bar, terminal sessions, command palette, quick open, split editor, breadcrumbs, editor settings | Done |
| 3. Git | Real Git service, GitHub OAuth, import, diffs, branches, merge, push/pull with confirmation | Done (GitHub needs your OAuth app) |
| 4. Run, test, debug | Streaming runs, stop, run history, test parsing, Python time-travel debugger with breakpoints | Done |
| 5. AI modes | ask / plan / agent / debug / architect / review, pause/resume/retry, context chip, code review findings | Done |
| 6. Preview and deploy | Instant preview, dev-server preview proxy, static deploys, history, rollback, custom domains with DNS checks | Done (HTTPS needs Caddy on your host) |
| 7. Discord bots | Templates, detection, bot workspace, runtime with real status, crash hints, bot assistant | Done (real login needs a runner with internet) |
| 8. Search, data, insights | Global search, database explorer, endpoints, health, architecture diagram | Done |
| 9. Platform | Extensions page, admin Operations tab, error pages, offline banner, docs page | Done |
| 10. Next | See below | Planned |

## Next (not built yet)

- Real-time co-editing (CRDT, for example Yjs) so two people can type in one file.
- Live step-through debugging (debugpy / Node inspector) in addition to time-travel replay.
- Pull requests and code review against GitHub.
- Server app hosting (long-running web servers as deployed sites) on a paid or self-hosted
  runner; today deploys are static.
- Vitest / unittest result parsing, replace-across-files, Postgres explorer.
- Redis for more than one backend instance.
