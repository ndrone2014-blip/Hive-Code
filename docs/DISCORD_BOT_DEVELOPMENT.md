# Discord bot development

Hive Code can create, edit, run and host Discord bots written with **discord.py** (Python),
**discord.js** (JavaScript) or **discord.js with TypeScript**.

## 1. Make the bot in Discord (once)

1. Open <https://discord.com/developers/applications> → **New Application**.
2. **Bot** tab → **Reset Token** → copy the token. Keep it secret.
3. If your bot reads message text, turn on **Message Content Intent** on the same page
   (and **Server Members Intent** if you use member events).
4. **OAuth2 → URL Generator**: tick `bot` and `applications.commands`, pick the permissions,
   open the URL and add the bot to your server.

## 2. Make the project

**Projects → New project → Templates**, then pick one:

- *Discord bot (Python, discord.py)*: slash commands, a moderation command, logging.
- *Discord bot (JavaScript, discord.js)*: discord.js v14, slash commands, a ticket button.
- *Discord bot (TypeScript, discord.js)*: the same in TypeScript, run with `tsx`.

You can also bring your own bot: Hive Code looks for `bot.py`/`main.py` that imports
`discord`, or a `package.json` that depends on `discord.js`. Set a different entry file in
the project settings if yours is named differently.

## 3. Save the token (never in chat, never in code)

Open the **Environment** view in the activity bar and add `DISCORD_TOKEN`.

- The value is encrypted on the server (needs `ENCRYPTION_KEY`, see SETUP_GUIDE) and is never
  shown again; you can replace or delete it.
- It is never sent to the AI. Console output replaces it with `••••••`, and the Environment
  view shows only a short masked hint such as `MTI••••abcd`.
- If you paste something that looks like a token into the AI chat or the bot assistant,
  Hive Code refuses the message and tells you to use Environment instead.
- Don't commit tokens: keep using `os.environ["DISCORD_TOKEN"]` /
  `process.env.DISCORD_TOKEN`, as the templates do.

## 4. Build features with AI

Open the **Agent** panel in Agent mode and describe what you want ("add a /poll command with
buttons", "log deleted messages to #mod-log"). The agent plans the change, shows the diff,
and applies it only after you approve. Then restart the bot.

## 5. Run it

In the **Bot** view press **Start**. Status values, all read from the real process:

| Status | Meaning |
|---|---|
| Starting | The container is running (installing packages or logging in), but Discord hasn't confirmed the login yet |
| Online | The process is running **and** its log shows Discord confirmed the login (`Logged in as …`, `Ready!`) |
| Offline | The process ended normally or was never started |
| Crashed | The process exited with an error or ran out of memory |
| Restarting | It crashed and is being restarted automatically (up to 3 times) |
| Error | It can't start: a known problem (bad token, missing intent, missing package…) was found in the log |

Under the status you get the console (live, masked), CPU and memory use, restarts, uptime,
the exit code and a plain-English hint for common failures:

- bad or reset token, missing privileged intents, `DISCORD_TOKEN` not set,
- a missing package (add it to `requirements.txt` / `package.json`),
- packages that couldn't be downloaded (the host has no internet access),
- no internet access at all.

## 6. Talk to it

The **bot assistant** box understands "start my bot", "restart it", "stop the bot", "show the
console" and "why is it offline?". Start/stop/restart are proposed first and run only when you
press the confirm button. "Why…" answers with the real facts (status, exit code, restarts,
hint) and, if you have an AI key, an explanation of the masked log.

## Limits

- Bots need a **runner host** (Docker). The free Render setup has none, so there you can edit
  bots but not host them. See [BOT_HOSTING_STATUS.md](BOT_HOSTING_STATUS.md) for free and cheap
  options (the simplest free one is running the runner on your own computer).
- Default limits per bot: 384 MB memory, half a CPU, 256 processes; at most 2 bots/previews
  running per user (an admin can change this in **Admin → Limits**).
- Voice (audio) bots aren't tested and may need extra system packages.

## Master expansion notes (2026-12-05)

- The Integrations page has a Discord connector that checks a bot token with `GET /users/@me` before showing it as connected. For hosting, keep the token in the project's Environment panel (encrypted); the connector only verifies it.
- Project AI memory (workspace → AI memory & privacy) is a good place for bot rules such as "slash commands only"; the AI reads it in every chat about the project.
- Status is unchanged: a bot only shows **Online** after the running process reports Discord's READY event. Always-on hosting needs a Docker runner host, which free Render doesn't provide (Blocked by external configuration).
