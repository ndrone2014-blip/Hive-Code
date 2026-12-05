"""More starter templates: frameworks, Discord bots, Roblox and C#.

Each template is a complete, working project. `settings` pre-fills the project's run,
test, build, preview and bot settings so the matching panels work right away.
"""

from __future__ import annotations

NEXTJS = {
    "title": "Next.js app",
    "description": "Next.js App Router starter with a static export build for Hive deploys.",
    "language": "javascript",
    "settings": {"build_command": "npm install --no-audit --no-fund && npx next build", "output_dir": "out"},
    "files": {
        "package.json": """{
  "name": "hive-next-app",
  "private": true,
  "version": "0.1.0",
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start"
  },
  "dependencies": {
    "next": "^16.0.0",
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  }
}
""",
        "next.config.mjs": """/** Static export so `next build` writes plain files to out/ (deployable anywhere). */
const nextConfig = { output: "export", images: { unoptimized: true } };
export default nextConfig;
""",
        "app/layout.js": """import "./globals.css";

export const metadata = { title: "My Next.js app", description: "Built with Hive Code" };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
""",
        "app/page.js": """"use client";
import { useState } from "react";

export default function Home() {
  const [count, setCount] = useState(0);
  return (
    <main className="hero">
      <h1>Next.js on Hive Code</h1>
      <p>Edit <code>app/page.js</code> and the preview reloads.</p>
      <button onClick={() => setCount((c) => c + 1)}>Clicked {count} times</button>
    </main>
  );
}
""",
        "app/globals.css": """body { margin: 0; font-family: system-ui, sans-serif; background: #0b0b0a; color: #f2f0e9; }
.hero { min-height: 100vh; display: grid; place-content: center; gap: 12px; text-align: center; }
button { padding: 10px 18px; border: 0; border-radius: 8px; background: #f5b301; color: #111; font-weight: 600; cursor: pointer; }
""",
        "README.md": "# Next.js app\n\n- **Preview**: open the Preview panel and press *Start dev server* (runs `next dev`).\n"
                     "- **Deploy**: `next build` writes a static site to `out/`, which Hive Code publishes.\n"
                     "- Locally: `npm install && npm run dev`.\n",
    },
}

REACT_VITE = {
    "title": "React + Vite",
    "description": "React 19 single-page app with Vite: fast dev server and static build.",
    "language": "javascript",
    "settings": {"build_command": "npm install --no-audit --no-fund && npx vite build", "output_dir": "dist"},
    "files": {
        "package.json": """{
  "name": "hive-react-app",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  },
  "devDependencies": {
    "@vitejs/plugin-react": "^5.0.0",
    "vite": "^7.0.0"
  }
}
""",
        "vite.config.js": """import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" keeps asset links relative, so the build works under any path.
export default defineConfig({ plugins: [react()], base: "./" });
""",
        "index.html": """<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>React + Vite</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
""",
        "src/main.jsx": """import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./index.css";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>
);
""",
        "src/App.jsx": """import { useState } from "react";

export default function App() {
  const [todos, setTodos] = useState([]);
  const [text, setText] = useState("");
  const add = (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    setTodos([...todos, { id: Date.now(), text: text.trim(), done: false }]);
    setText("");
  };
  return (
    <main>
      <h1>Todo list</h1>
      <form onSubmit={add}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a task" />
        <button>Add</button>
      </form>
      <ul>
        {todos.map((t) => (
          <li key={t.id} onClick={() => setTodos(todos.map((x) => (x.id === t.id ? { ...x, done: !x.done } : x)))}
              style={{ textDecoration: t.done ? "line-through" : "none", cursor: "pointer" }}>
            {t.text}
          </li>
        ))}
      </ul>
    </main>
  );
}
""",
        "src/index.css": """body { font-family: system-ui, sans-serif; background: #0b0b0a; color: #f2f0e9; display: grid; place-items: center; min-height: 100vh; margin: 0; }
input, button { padding: 8px 12px; border-radius: 6px; border: 1px solid #333; }
button { background: #f5b301; border: 0; font-weight: 600; margin-left: 6px; }
""",
        "README.md": "# React + Vite\n\nPreview runs `vite`; deploy runs `vite build` and publishes `dist/`.\n",
    },
}

FASTAPI = {
    "title": "Python API (FastAPI)",
    "description": "FastAPI JSON API with tests. Preview runs it with uvicorn.",
    "language": "python",
    "settings": {"test_command": "pytest -q"},
    "files": {
        "main.py": '''from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

app = FastAPI(title="Todo API")


class TodoIn(BaseModel):
    title: str


class Todo(TodoIn):
    id: int
    done: bool = False


todos: dict[int, Todo] = {}


@app.get("/")
def root():
    return {"message": "Todo API is running. Open /docs for the interactive docs."}


@app.get("/todos")
def list_todos() -> list[Todo]:
    return list(todos.values())


@app.post("/todos", status_code=201)
def add_todo(body: TodoIn) -> Todo:
    todo = Todo(id=len(todos) + 1, title=body.title)
    todos[todo.id] = todo
    return todo


@app.post("/todos/{todo_id}/done")
def finish(todo_id: int) -> Todo:
    if todo_id not in todos:
        raise HTTPException(404, "Todo not found")
    todos[todo_id].done = True
    return todos[todo_id]
''',
        "logic.py": '''def slugify(text: str) -> str:
    """Turn a title into a URL-friendly slug."""
    out = "".join(c.lower() if c.isalnum() else "-" for c in text.strip())
    while "--" in out:
        out = out.replace("--", "-")
    return out.strip("-")
''',
        "test_logic.py": '''from logic import slugify


def test_slugify():
    assert slugify("Hello World") == "hello-world"
    assert slugify("  Many   spaces ") == "many-spaces"
''',
        "requirements.txt": "fastapi>=0.115\nuvicorn>=0.30\n",
        "README.md": "# FastAPI starter\n\n- Preview: *Start dev server* runs `uvicorn main:app` (installs requirements first).\n"
                     "- Tests: `pytest -q` (runs in the sandbox).\n- Locally: `pip install -r requirements.txt && uvicorn main:app --reload`.\n",
    },
}

_DISCORD_PY_BOT = '''"""A Discord bot built with discord.py: slash commands, moderation and logging.

Set DISCORD_TOKEN in the Environment panel (it is stored encrypted and never shown again).
"""
import logging
import os

import discord
from discord import app_commands

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
TOKEN = os.environ.get("DISCORD_TOKEN")
if not TOKEN:
    raise SystemExit("DISCORD_TOKEN is not set. Add it in the Environment panel.")

intents = discord.Intents.default()
client = discord.Client(intents=intents)
tree = app_commands.CommandTree(client)


@client.event
async def on_ready():
    await tree.sync()
    # Hive Code watches for this line to confirm the Discord connection.
    print(f"HIVE_BOT_READY Logged in as {client.user} ({len(client.guilds)} servers)", flush=True)


@tree.command(name="ping", description="Check that the bot is alive")
async def ping(interaction: discord.Interaction):
    await interaction.response.send_message(f"Pong! {round(client.latency * 1000)} ms")


@tree.command(name="purge", description="Delete recent messages (moderators only)")
@app_commands.describe(count="How many messages (1-50)")
@app_commands.default_permissions(manage_messages=True)
async def purge(interaction: discord.Interaction, count: app_commands.Range[int, 1, 50]):
    await interaction.response.defer(ephemeral=True)
    deleted = await interaction.channel.purge(limit=count)
    logging.info("%s purged %d messages in #%s", interaction.user, len(deleted), interaction.channel)
    await interaction.followup.send(f"Deleted {len(deleted)} messages.", ephemeral=True)


client.run(TOKEN, log_handler=None)
'''

DISCORD_PY = {
    "title": "Discord bot (Python, discord.py)",
    "description": "Slash commands, a moderation command and logging. Start it from the Bot panel.",
    "language": "python",
    "settings": {"bot_entry": "bot.py"},
    "files": {
        "bot.py": _DISCORD_PY_BOT,
        "requirements.txt": "discord.py>=2.4\n",
        ".env.example": "# Do not put real tokens in files. Set DISCORD_TOKEN in Hive Code's Environment panel.\nDISCORD_TOKEN=\n",
        ".gitignore": ".env\n__pycache__/\n.deps/\n",
        "README.md": "# Discord bot (discord.py)\n\n1. Create an application at https://discord.com/developers/applications → Bot → Reset Token.\n"
                     "2. In Hive Code open **Bot → Environment** and save it as `DISCORD_TOKEN` (stored encrypted).\n"
                     "3. Invite the bot: OAuth2 → URL Generator → scopes `bot` + `applications.commands`.\n"
                     "4. Press **Start**. The status turns *Online* only after Discord confirms the login.\n",
    },
}

DISCORD_JS = {
    "title": "Discord bot (JavaScript, discord.js)",
    "description": "discord.js v14 bot with slash commands and a ticket button.",
    "language": "javascript",
    "settings": {"bot_entry": "index.js"},
    "files": {
        "index.js": """// Discord bot with discord.js v14. Set DISCORD_TOKEN in Hive Code's Environment panel.
const { Client, GatewayIntentBits, Events, SlashCommandBuilder, REST, Routes,
        ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");

const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.error("DISCORD_TOKEN is not set. Add it in the Environment panel.");
  process.exit(1);
}

const commands = [
  new SlashCommandBuilder().setName("ping").setDescription("Check that the bot is alive"),
  new SlashCommandBuilder().setName("ticket").setDescription("Open a support ticket panel"),
].map((c) => c.toJSON());

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, async (c) => {
  await new REST().setToken(token).put(Routes.applicationCommands(c.user.id), { body: commands });
  // Hive Code watches for this line to confirm the Discord connection.
  console.log(`HIVE_BOT_READY Logged in as ${c.user.tag} (${c.guilds.cache.size} servers)`);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isChatInputCommand()) {
    if (interaction.commandName === "ping") {
      await interaction.reply(`Pong! ${client.ws.ping} ms`);
    } else if (interaction.commandName === "ticket") {
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("open_ticket").setLabel("Open ticket").setStyle(ButtonStyle.Primary)
      );
      await interaction.reply({ content: "Need help? Press the button.", components: [row] });
    }
  } else if (interaction.isButton() && interaction.customId === "open_ticket") {
    const thread = await interaction.channel.threads.create({ name: `ticket-${interaction.user.username}` });
    await thread.members.add(interaction.user.id);
    await interaction.reply({ content: `Ticket opened: ${thread}`, ephemeral: true });
  }
});

client.login(token);
""",
        "package.json": """{
  "name": "hive-discord-bot",
  "version": "1.0.0",
  "private": true,
  "main": "index.js",
  "scripts": { "start": "node index.js" },
  "dependencies": { "discord.js": "^14.16.0" }
}
""",
        ".gitignore": "node_modules/\n.env\n",
        "README.md": "# Discord bot (discord.js)\n\nSave your bot token as `DISCORD_TOKEN` in **Bot → Environment**, invite the bot with the "
                     "`bot` + `applications.commands` scopes, then press **Start**.\n",
    },
}

DISCORD_TS = {
    "title": "Discord bot (TypeScript, discord.js)",
    "description": "Typed discord.js bot run with tsx; multi-file command handler.",
    "language": "typescript",
    "settings": {"bot_entry": "src/index.ts"},
    "files": {
        "src/index.ts": """import { Client, Events, GatewayIntentBits, REST, Routes } from "discord.js";
import { commands } from "./commands.js";

const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.error("DISCORD_TOKEN is not set. Add it in the Environment panel.");
  process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, async (c) => {
  await new REST().setToken(token).put(Routes.applicationCommands(c.user.id), {
    body: commands.map((cmd) => cmd.data.toJSON()),
  });
  console.log(`HIVE_BOT_READY Logged in as ${c.user.tag}`);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const cmd = commands.find((c) => c.data.name === interaction.commandName);
  if (!cmd) return;
  try {
    await cmd.execute(interaction);
  } catch (err) {
    console.error(err);
    await interaction.reply({ content: "Something went wrong.", ephemeral: true });
  }
});

client.login(token);
""",
        "src/commands.ts": """import { ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";

export interface Command {
  data: SlashCommandBuilder;
  execute: (i: ChatInputCommandInteraction) => Promise<void>;
}

const balances = new Map<string, number>();

export const commands: Command[] = [
  {
    data: new SlashCommandBuilder().setName("ping").setDescription("Check latency"),
    execute: async (i) => { await i.reply(`Pong! ${i.client.ws.ping} ms`); },
  },
  {
    data: new SlashCommandBuilder().setName("daily").setDescription("Collect 100 coins"),
    execute: async (i) => {
      const total = (balances.get(i.user.id) ?? 0) + 100;
      balances.set(i.user.id, total);
      await i.reply(`You now have ${total} coins.`);
    },
  },
];
""",
        "package.json": """{
  "name": "hive-discord-bot-ts",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": { "start": "tsx src/index.ts", "typecheck": "tsc --noEmit" },
  "dependencies": { "discord.js": "^14.16.0" },
  "devDependencies": { "tsx": "^4.19.0", "typescript": "^5.6.0" }
}
""",
        "tsconfig.json": """{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  },
  "include": ["src"]
}
""",
        ".gitignore": "node_modules/\n.env\n",
        "README.md": "# Discord bot (TypeScript)\n\nSave `DISCORD_TOKEN` under **Bot → Environment** and press **Start** (runs `tsx src/index.ts`).\n",
    },
}

ROBLOX = {
    "title": "Roblox game scripts (Luau + Rojo)",
    "description": "Server, client and shared module scripts laid out for Rojo; shared logic is tested with Lua.",
    "language": "lua",
    "settings": {"test_command": "lua tests/run.lua"},
    "files": {
        "default.project.json": """{
  "name": "HiveGame",
  "tree": {
    "$className": "DataModel",
    "ReplicatedStorage": { "Shared": { "$path": "src/shared" } },
    "ServerScriptService": { "Server": { "$path": "src/server" } },
    "StarterPlayer": { "StarterPlayerScripts": { "Client": { "$path": "src/client" } } }
  }
}
""",
        "src/shared/Coins.lua": """-- Pure game logic (no Roblox APIs), so it can be unit-tested outside Roblox.
local Coins = {}

function Coins.reward(streak)
  -- Daily reward grows with the streak, capped at 500.
  local amount = 100 + (streak - 1) * 25
  if amount > 500 then amount = 500 end
  return amount
end

function Coins.canAfford(balance, price)
  return balance >= price
end

return Coins
""",
        "src/server/main.server.lua": """local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Coins = require(ReplicatedStorage.Shared.Coins)

Players.PlayerAdded:Connect(function(player)
  local stats = Instance.new("Folder")
  stats.Name = "leaderstats"
  stats.Parent = player
  local coins = Instance.new("IntValue")
  coins.Name = "Coins"
  coins.Value = Coins.reward(1)
  coins.Parent = stats
  print(player.Name .. " joined with " .. coins.Value .. " coins")
end)
""",
        "src/client/main.client.lua": """local Players = game:GetService("Players")
local player = Players.LocalPlayer
print("Hello from the client, " .. player.Name)
""",
        "tests/run.lua": """package.path = "src/shared/?.lua;" .. package.path
local Coins = require("Coins")
local passed, failed = 0, 0
local function check(name, cond)
  if cond then passed = passed + 1 else failed = failed + 1; print("FAIL " .. name) end
end
check("first day reward", Coins.reward(1) == 100)
check("streak grows", Coins.reward(3) == 150)
check("reward capped", Coins.reward(100) == 500)
check("can afford", Coins.canAfford(100, 50))
check("cannot afford", not Coins.canAfford(10, 50))
print(string.format("%d passed, %d failed", passed, failed))
os.exit(failed == 0 and 0 or 1)
""",
        "README.md": "# Roblox game scripts\n\nSync into Roblox Studio with [Rojo](https://rojo.space) (`rojo serve`).\n"
                     "Shared logic in `src/shared` is plain Lua, so `lua tests/run.lua` tests it here in the sandbox.\n"
                     "Hive Code can't run Roblox APIs (`game:GetService`) itself; those run in Studio.\n",
    },
}

CSHARP = {
    "title": "C# console app (.NET)",
    "description": "A .NET 9 console app with a class library. Build and run it with the .NET SDK on your computer.",
    "language": "csharp",
    "settings": {},
    "files": {
        "HiveApp.csproj": """<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net9.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
</Project>
""",
        "Program.cs": """using HiveApp;

var inventory = new Inventory();
inventory.Add("Sword", 1);
inventory.Add("Potion", 3);
inventory.Add("Potion", 2);

foreach (var (item, count) in inventory.Items)
    Console.WriteLine($"{item}: {count}");

Console.WriteLine($"Total items: {inventory.Total}");
""",
        "Inventory.cs": """namespace HiveApp;

public class Inventory
{
    private readonly Dictionary<string, int> _items = new();

    public IReadOnlyDictionary<string, int> Items => _items;

    public int Total => _items.Values.Sum();

    public void Add(string name, int count)
    {
        if (count <= 0) throw new ArgumentOutOfRangeException(nameof(count));
        _items[name] = _items.GetValueOrDefault(name) + count;
    }
}
""",
        "README.md": "# C# console app\n\nRun locally with the free .NET SDK: `dotnet run`.\n\n"
                     "Note: Hive Code's sandbox does not include the .NET SDK yet, so C# can be edited, checked and reviewed here "
                     "but runs on your own computer.\n",
    },
}

EXTRA_TEMPLATES = {
    "nextjs": NEXTJS,
    "react-vite": REACT_VITE,
    "fastapi": FASTAPI,
    "discord-py": DISCORD_PY,
    "discord-js": DISCORD_JS,
    "discord-ts": DISCORD_TS,
    "roblox": ROBLOX,
    "csharp": CSHARP,
}
