# Bot hosting status

_Last updated: 2026-12-05_

## What works

| Part | Status | How verified |
|---|---|---|
| Discord bot templates (discord.py, discord.js, TypeScript) | Complete | `test_new_templates_are_complete` |
| Detecting the bot, framework and entry file | Complete | backend integration tests |
| Encrypted `DISCORD_TOKEN`, masked values, tokens refused in chat | Complete | `test_env_secrets_are_masked_and_tokens_refused_in_chat` |
| Start / stop / restart in an isolated container with limits | Complete | `test_bot_lifecycle_online_only_after_ready_and_token_masked` (real Docker runner) |
| Online only after a Discord ready line; Starting before that | Complete | same test: a fake bot is Starting until it prints the ready line |
| Crashed / Restarting / Error with exit code, restart count and hint | Complete | `test_crashing_bot_is_reported_with_a_hint`, `test_runtime_hints.py`; screenshot 11 |
| Live console, CPU/memory stats, uptime | Complete | manual check in the Bot view |
| Bot assistant (propose → confirm → act; diagnose from masked logs) | Complete | `test_bot_assistant_proposes_then_needs_confirmation` |

## What is blocked here

| Part | Why | What to do |
|---|---|---|
| A real bot logging in to Discord | This build environment's network blocks Discord and PyPI/npm downloads (screenshot 11 shows the real pip SSL failure that causes) | Run the runner on a machine with normal internet, add your token, press Start |
| HTTPS/real domains for previews | Needs your host | See DEPLOYMENT.md |

## Where bots can run

Bots need the **sandbox runner** (`workers/execution`, needs Docker) running somewhere that
stays on. The free Netlify + Render + Neon setup has **no runner**, so on that setup you can
write bots but the Start button explains that hosting isn't configured.

| Option | Cost | Trade-offs |
|---|---|---|
| Your own computer running the runner (`docker compose up runner`) and reachable by the backend (for example through a Cloudflare Tunnel or Tailscale) | Free | Bots stop when the computer sleeps or turns off |
| An "always free" cloud VM (some providers offer one, with limits and availability that change) | Free while the offer lasts | Capacity and terms aren't guaranteed; check the provider's current terms |
| A small VPS | Usually a few dollars a month | Reliable, 24/7; you manage updates |

Hive Code does **not** offer unlimited free bot hosting. Each runner host has the per-bot
limits in BOT_RUNTIME_ARCHITECTURE.md and the per-user limit of running jobs (default 2).

## Runner setup checklist

1. Install Docker on the host, copy `workers/execution`, and start it with a long random
   `RUNNER_TOKEN` (see DEPLOYMENT.md → "Server-side execution runner").
2. Point the backend at it: `EXECUTION_RUNNER_URL` and `EXECUTION_RUNNER_TOKEN`.
3. Set `ENCRYPTION_KEY` on the backend (otherwise you can't save `DISCORD_TOKEN`).
4. Add the firewall rules from BOT_RUNTIME_ARCHITECTURE.md.
5. Open a Discord bot template, add `DISCORD_TOKEN`, press Start, and wait for Online.
