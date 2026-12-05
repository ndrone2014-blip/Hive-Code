# Bot runtime architecture

How Hive Code runs Discord bots (and dev-server previews, which use the same job system).
Code: `backend/app/runtime/` and the `/jobs` endpoints in `workers/execution/runner.py`.

```
Bot view ──POST /api/projects/{id}/runtime/bot/start──▶ backend (jobs.start)
                                                         │ detect framework + entry file
                                                         │ decrypt project env (DISCORD_TOKEN…)
                                                         ▼
                                     runner POST /jobs  (bearer RUNNER_TOKEN)
                                                         │ docker volume with the project files
                                                         ▼
                        container on the "hive-jobs" network, restart on-failure:3
                        pip/npm install → python -u bot.py / node index.js / npx tsx index.ts
```

## Start

1. `detect_bot` reads the project index: `discord` imports in `bot.py`/`main.py`, or
   `discord.js` in `package.json` (TypeScript when the entry is `.ts`). The entry file name is
   validated (`[\w./-]+`).
2. Required environment (`DISCORD_TOKEN`) must exist, otherwise start is refused with a
   message telling you to add it in Environment.
3. Per-user limit: at most `max_running_jobs` (default 2) bots/previews running.
4. The backend sends the files, the command and the decrypted env to the runner. A `Job` row
   records status, framework, command, restarts, exit code, timestamps.

## Container

- `docker run -d --restart on-failure:3`, user `10001:10001`, `--read-only` root with a
  256 MB `/tmp` tmpfs, `--cap-drop ALL`, `no-new-privileges`.
- Limits: `JOB_MEMORY` (384m), `JOB_CPUS` (0.5), 256 pids, 1024 open files.
- Secrets arrive through a temporary `--env-file` (not on the command line).
- Network: the `hive-jobs` bridge network with inter-container traffic turned off
  (`enable_icc=false`), so a bot can reach Discord and package registries but not other bots.

### Firewall note for self-hosting

Docker bridge networks can still reach the host and your private network. On the runner
host, block traffic from the `hive-jobs` subnet to private ranges (10/8, 172.16/12,
192.168/16, 169.254/16 and the host itself), for example:

```bash
SUBNET=$(docker network inspect hive-jobs -f '{{(index .IPAM.Config 0).Subnet}}')
for net in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16; do
  sudo iptables -I DOCKER-USER -s "$SUBNET" -d "$net" -j DROP
done
```

Run the runner on its own machine or VM, never on the same host as the database.

## Status (no guessing)

`jobs.refresh` reads `docker inspect` and the last log lines every time the panel polls:

| Container state | Log | Status |
|---|---|---|
| running | a ready line (`Logged in as`, `has connected to Gateway`, `Ready! Logged in`, `HIVE_BOT_READY`, `Bot is ready`) seen | **Online** |
| running | no ready line yet | **Starting** |
| running | no ready line, but a known failure (bad token, intents…) | **Error** |
| restarting | | **Restarting** |
| exited ≠ 0 or OOM-killed | | **Crashed** |
| exited 0 / missing | | **Offline** |
| stopped by you | | **Stopped** |

`hint` comes from `FAIL_HINTS` in `jobs.py` (token, intents, missing token, missing module,
package download failure, no network).

## Logs and secrets

`GET …/runtime/bot/logs` returns the tail of the container log after replacing every value
of the project's environment with `••••••` and scrubbing anything shaped like a Discord token.
The bot assistant uses the same masked log for AI diagnosis, and its system prompt marks the
log as untrusted data.

## Stop / restart

Stop removes the container and its volume and marks the job `stopped`. Restart is stop +
start with the current files and env, so code and env changes take effect.

## When there is no runner

`EXECUTION_RUNNER_URL` empty → start returns 503 with a pointer to BOT_HOSTING_STATUS.md.
The Bot view still lets you edit, and shows the same message.

## Master expansion notes (2026-12-05)

- The Integrations page has a Discord connector that checks a bot token with `GET /users/@me` before showing it as connected. For hosting, keep the token in the project's Environment panel (encrypted); the connector only verifies it.
- Project AI memory (workspace → AI memory & privacy) is a good place for bot rules such as "slash commands only"; the AI reads it in every chat about the project.
- Status is unchanged: a bot only shows **Online** after the running process reports Discord's READY event. Always-on hosting needs a Docker runner host, which free Render doesn't provide (Blocked by external configuration).
