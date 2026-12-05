"""Quick-start project templates."""

from __future__ import annotations

TEMPLATES: dict[str, dict] = {
    "blank": {
        "title": "Blank project",
        "description": "An empty project with a README.",
        "language": "text",
        "files": {"README.md": "# My Hive Code project\n\nStart building!\n"},
    },
    "website": {
        "title": "Website (HTML, CSS, JS)",
        "description": "A responsive starter site you can preview live.",
        "language": "html",
        "files": {
            "index.html": """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>My Site</title>
  <link rel="stylesheet" href="style.css" />
</head>
<body>
  <main class="hero">
    <h1>Hello from Hive Code 🐝</h1>
    <p>Edit <code>index.html</code> and watch the preview update.</p>
    <button id="cta">Click me</button>
    <p id="count">Clicked 0 times</p>
  </main>
  <script src="script.js"></script>
</body>
</html>
""",
            "style.css": """* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; background: #0b0b0a; color: #f2f0e9; }
.hero { min-height: 100vh; display: grid; place-content: center; text-align: center; gap: 12px; }
button { padding: 10px 18px; border: 0; border-radius: 8px; background: #d38e0b; color: #111111; font-size: 16px; cursor: pointer; }
button:hover { background: #e09a17; }
""",
            "script.js": """let clicks = 0;
const button = document.getElementById("cta");
const label = document.getElementById("count");

button.addEventListener("click", () => {
  clicks += 1;
  label.textContent = `Clicked ${clicks} time${clicks === 1 ? "" : "s"}`;
});
""",
        },
    },
    "python": {
        "title": "Python script + tests",
        "description": "A Python module with pytest tests.",
        "language": "python",
        "files": {
            "main.py": '''"""A tiny Python starter."""


def greet(name: str) -> str:
    return f"Hello, {name}!"


def add(a: float, b: float) -> float:
    return a + b


if __name__ == "__main__":
    print(greet("Hive Code"))
    print("2 + 3 =", add(2, 3))
''',
            "test_main.py": """from main import add, greet


def test_greet():
    assert greet("Bee") == "Hello, Bee!"


def test_add():
    assert add(2, 3) == 5
""",
            "README.md": "# Python starter\n\nRun `python main.py`, test with `pytest`.\n",
        },
    },
    "flask-api": {
        "title": "Python web API (Flask)",
        "description": "A small JSON API. Install Flask locally to run it.",
        "language": "python",
        "files": {
            "app.py": '''from flask import Flask, jsonify, request

app = Flask(__name__)
todos = []


@app.get("/api/todos")
def list_todos():
    return jsonify(todos)


@app.post("/api/todos")
def add_todo():
    data = request.get_json(force=True)
    todo = {"id": len(todos) + 1, "title": data.get("title", ""), "done": False}
    todos.append(todo)
    return jsonify(todo), 201


if __name__ == "__main__":
    app.run(debug=True)
''',
            "requirements.txt": "flask>=3.0\n",
            "README.md": "# Flask API\n\n```\npip install -r requirements.txt\npython app.py\n```\n",
        },
    },
    "node": {
        "title": "JavaScript (Node.js)",
        "description": "A Node.js script with the built-in test runner.",
        "language": "javascript",
        "files": {
            "index.js": """function fizzBuzz(n) {
  if (n % 15 === 0) return "FizzBuzz";
  if (n % 3 === 0) return "Fizz";
  if (n % 5 === 0) return "Buzz";
  return String(n);
}

for (let i = 1; i <= 15; i++) console.log(fizzBuzz(i));

module.exports = { fizzBuzz };
""",
            "index.test.js": """const test = require("node:test");
const assert = require("node:assert");
const { fizzBuzz } = require("./index.js");

test("fizzBuzz", () => {
  assert.strictEqual(fizzBuzz(3), "Fizz");
  assert.strictEqual(fizzBuzz(5), "Buzz");
  assert.strictEqual(fizzBuzz(15), "FizzBuzz");
  assert.strictEqual(fizzBuzz(7), "7");
});
""",
            "package.json": '{\n  "name": "hive-node-starter",\n  "version": "1.0.0",\n  "scripts": { "test": "node --test" }\n}\n',
        },
    },
    "canvas-game": {
        "title": "Browser game (Canvas)",
        "description": "A tiny arcade game loop to build on.",
        "language": "javascript",
        "files": {
            "index.html": """<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>Bee Dodge</title><link rel="stylesheet" href="style.css" /></head>
<body>
  <canvas id="game" width="480" height="320"></canvas>
  <p>Arrow keys to move. Avoid the red blocks!</p>
  <script src="game.js"></script>
</body>
</html>
""",
            "style.css": "body{margin:0;display:grid;place-items:center;min-height:100vh;background:#0b0b0a;color:#9a968b;font-family:system-ui}canvas{background:#161614;border:1px solid #2a2925;border-radius:8px}\n",
            "game.js": """const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const player = { x: 230, y: 280, size: 20, speed: 4 };
const keys = {};
let blocks = [];
let score = 0;
let over = false;

addEventListener("keydown", (e) => (keys[e.key] = true));
addEventListener("keyup", (e) => (keys[e.key] = false));

function spawn() {
  blocks.push({ x: Math.random() * (canvas.width - 20), y: -20, size: 20, speed: 2 + Math.random() * 3 });
}

function update() {
  if (keys.ArrowLeft) player.x = Math.max(0, player.x - player.speed);
  if (keys.ArrowRight) player.x = Math.min(canvas.width - player.size, player.x + player.speed);
  for (const b of blocks) {
    b.y += b.speed;
    const hit = b.x < player.x + player.size && b.x + b.size > player.x && b.y < player.y + player.size && b.y + b.size > player.y;
    if (hit) over = true;
  }
  blocks = blocks.filter((b) => b.y < canvas.height);
  if (Math.random() < 0.05) spawn();
  score++;
}

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#f5c542";
  ctx.fillRect(player.x, player.y, player.size, player.size);
  ctx.fillStyle = "#ef4444";
  for (const b of blocks) ctx.fillRect(b.x, b.y, b.size, b.size);
  ctx.fillStyle = "#f4f6fc";
  ctx.fillText(`Score: ${score}`, 10, 16);
  if (over) ctx.fillText("Game over! Refresh to retry.", 170, 160);
}

function loop() {
  if (!over) update();
  draw();
  requestAnimationFrame(loop);
}
loop();
""",
        },
    },
    "lua": {
        "title": "Lua script",
        "description": "A Lua starter (great for Roblox-style scripting practice).",
        "language": "lua",
        "files": {
            "main.lua": """local function greet(name)
  return "Hello, " .. name .. "!"
end

local scores = { 10, 25, 7 }
local total = 0
for _, s in ipairs(scores) do
  total = total + s
end

print(greet("Hive Code"))
print("Total score: " .. total)
""",
        },
    },
}


from app.projects.templates_extra import EXTRA_TEMPLATES  # noqa: E402

TEMPLATES.update(EXTRA_TEMPLATES)

CATEGORIES = {
    "blank": "Basics", "python": "Basics", "node": "Basics", "lua": "Basics",
    "website": "Web", "canvas-game": "Web", "nextjs": "Web", "react-vite": "Web",
    "flask-api": "APIs", "fastapi": "APIs",
    "discord-py": "Discord bots", "discord-js": "Discord bots", "discord-ts": "Discord bots",
    "roblox": "Games", "csharp": "Desktop",
}


def list_templates() -> list[dict]:
    return [
        {"id": k, "title": v["title"], "description": v["description"], "language": v["language"], "files": list(v["files"]),
         "category": CATEGORIES.get(k, "Other"), "settings": v.get("settings", {})}
        for k, v in TEMPLATES.items()
    ]
