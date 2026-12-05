"""Long-running processes on the execution runner: Discord bots and preview dev servers.

The API never runs these itself. It detects how to start the project, asks the runner
for a locked-down container, and derives the status from the container state plus the
real log output. A bot is reported "online" only when its container is running AND its
log shows Discord's ready/login message.
"""

from __future__ import annotations

import json
import re
import uuid

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.context.indexer import get_index
from app.execution import client
from app.models import Job, Project, User, utcnow
from app.projects import secrets
from app.projects import service as projects
from app.services import usage

PREVIEW_PORT = 8080
READY = re.compile(r"HIVE_BOT_READY|Logged in as |has connected to Gateway|Ready! Logged in|logged in as \S+#?\d*|Bot is ready", re.I)
FAIL_HINTS = [
    (re.compile(r"LoginFailure|Improper token|TokenInvalid|An invalid token was provided|401 Unauthorized", re.I),
     "Discord rejected the token. Reset it in the Discord Developer Portal → Bot → Reset Token, then save it again under Environment."),
    (re.compile(r"PrivilegedIntentsRequired|disallowed intents|Used disallowed intents", re.I),
     "The bot asks for privileged intents. Turn on 'Message Content Intent' (and Server Members if used) in the Developer Portal → Bot, or remove them from the code."),
    (re.compile(r"(DISCORD_TOKEN|TOKEN).{0,40}(not set|missing|undefined|None)|KeyError: '(DISCORD_TOKEN|TOKEN)'", re.I),
     "The bot token isn't configured. Add DISCORD_TOKEN under Environment (it is stored encrypted)."),
    (re.compile(r"Could not find a version that satisfies|No matching distribution found|CERTIFICATE_VERIFY_FAILED|npm ERR! code E(AI_AGAIN|CONNREFUSED|TIMEDOUT|CONNRESET|CERT)|npm ERR! network", re.I),
     "Installing your bot's packages failed because the bot host couldn't download them from PyPI or npm. Check the host's internet access (and the package names), then press Restart."),
    (re.compile(r"ModuleNotFoundError|Cannot find module|ERR_MODULE_NOT_FOUND", re.I),
     "A package is missing. Add it to requirements.txt (Python) or package.json (Node)."),
    (re.compile(r"Could not resolve host|getaddrinfo ENOTFOUND|Temporary failure in name resolution|Network is unreachable", re.I),
     "The runner has no internet access, so the bot can't reach Discord or download packages."),
]


def _hint(logs: str) -> str | None:
    for rx, hint in FAIL_HINTS:
        if rx.search(logs):
            return hint
    return None


# ------------------------------------------------------------------------ detection
def _texts(db: Session, project: Project, names: list[str]) -> dict[str, str]:
    out = {}
    for n in names:
        try:
            out[n] = projects.read_text(db, project, n)
        except HTTPException:
            pass
    return out


def detect_bot(db: Session, project: Project) -> dict:
    files = {f.path for f in projects.list_files(db, project) if not f.is_dir}
    settings = project.settings or {}
    pkg = _texts(db, project, ["package.json"]).get("package.json")
    node_deps = {}
    if pkg:
        try:
            d = json.loads(pkg)
            node_deps = {**(d.get("dependencies") or {}), **(d.get("devDependencies") or {})}
        except json.JSONDecodeError:
            pass
    entry = settings.get("bot_entry")
    if entry and entry not in files:
        raise HTTPException(400, f"The bot entry file {entry} doesn't exist. Change it in project settings.")
    candidates_py = ["bot.py", "main.py", "src/bot.py", "app.py"]
    candidates_js = ["bot.js", "index.js", "src/index.js", "src/bot.js", "main.js"]
    candidates_ts = ["src/index.ts", "bot.ts", "index.ts", "src/bot.ts"]
    lang = None
    if entry:
        lang = "python" if entry.endswith(".py") else "typescript" if entry.endswith(".ts") else "javascript"
    elif "discord.js" in node_deps:
        entry = next((c for c in candidates_ts if c in files), None) or next((c for c in candidates_js if c in files), None)
        lang = "typescript" if entry and entry.endswith(".ts") else "javascript"
    else:
        for c in candidates_py:
            if c in files and "discord" in _texts(db, project, [c]).get(c, ""):
                entry, lang = c, "python"
                break
    if not entry:
        raise HTTPException(400, "Couldn't find a Discord bot in this project (looked for bot.py/main.py using discord.py, or discord.js in package.json). Set the entry file in project settings.")
    if lang == "python":
        cmd = ("if [ -f requirements.txt ]; then pip install --quiet --disable-pip-version-check --no-warn-script-location "
               f"--target /workspace/.deps -r requirements.txt; fi && PYTHONPATH=/workspace/.deps exec python -u {entry}")
        framework = "discord.py"
    elif lang == "typescript":
        cmd = f"npm install --no-audit --no-fund --loglevel=error && exec npx tsx {entry}"
        framework = "discord.js (TypeScript)"
    else:
        cmd = f"npm install --no-audit --no-fund --omit=dev --loglevel=error && exec node {entry}"
        framework = "discord.js"
    if not re.match(r"^[\w./-]+$", entry):
        raise HTTPException(400, "The entry file name has unsupported characters.")
    return {"entry": entry, "language": lang, "framework": framework, "command": cmd, "required_env": ["DISCORD_TOKEN"]}


def detect_preview(db: Session, project: Project) -> dict:
    idx, _ = get_index(db, project)
    data = idx.data or {}
    fw = set(data.get("frameworks", []))
    files = {f["path"] for f in data.get("files", [])}
    custom = (project.settings or {}).get("preview_command")
    node = (data.get("dependencies") or {}).get("node") or {}
    scripts = node.get("scripts", {}) if isinstance(node, dict) else {}
    install = "npm install --no-audit --no-fund --loglevel=error"
    if custom:
        return {"framework": "custom", "command": str(custom), "base_aware": False}
    if "nextjs" in fw:
        return {"framework": "Next.js", "command": f"{install} && exec npx next dev -H 0.0.0.0 -p {PREVIEW_PORT}", "base_aware": False}
    if "vite" in fw or "vue" in fw or ("react" in fw and "vite" in str(scripts)):
        return {"framework": "Vite", "command": f"{install} && exec npx vite --host 0.0.0.0 --port {PREVIEW_PORT} --strictPort --base \"$HIVE_BASE\"",
                "base_aware": True}
    if "react" in fw and "react-scripts" in json.dumps(node):
        return {"framework": "Create React App", "command": f"{install} && BROWSER=none PUBLIC_URL=\"$HIVE_BASE\" exec npx react-scripts start", "base_aware": True}
    if "fastapi" in fw:
        mod = next((m for m in ("main", "app", "server", "api") if f"{m}.py" in files), "main")
        return {"framework": "FastAPI", "command": "pip install --quiet --target /workspace/.deps -r requirements.txt && PYTHONPATH=/workspace/.deps "
                f"exec python -m uvicorn {mod}:app --host 0.0.0.0 --port {PREVIEW_PORT} ", "base_aware": False}
    if "flask" in fw:
        mod = next((m for m in ("app", "main", "server") if f"{m}.py" in files), "app")
        return {"framework": "Flask", "command": "pip install --quiet --target /workspace/.deps -r requirements.txt && PYTHONPATH=/workspace/.deps "
                f"exec python -m flask --app {mod} run --host 0.0.0.0 --port {PREVIEW_PORT}", "base_aware": False}
    if "express" in fw or scripts.get("start"):
        return {"framework": "Node.js", "command": f"{install} && exec npm start", "base_aware": False}
    if any(p.endswith((".html", ".htm")) for p in files):
        return {"framework": "Static site", "command": f"exec python -m http.server {PREVIEW_PORT} --bind 0.0.0.0", "base_aware": False}
    raise HTTPException(400, "Couldn't tell how to start a dev server for this project. Set a preview command in project settings.")


# ------------------------------------------------------------------------- control
def _active(db: Session, project: Project, kind: str) -> Job | None:
    return db.execute(select(Job).where(Job.project_id == project.id, Job.kind == kind, Job.status.notin_(("stopped",)))
                      .order_by(Job.created_at.desc())).scalars().first()


def latest(db: Session, project: Project, kind: str) -> Job | None:
    return db.execute(select(Job).where(Job.project_id == project.id, Job.kind == kind).order_by(Job.created_at.desc())).scalars().first()


async def start(db: Session, project: Project, user: User, kind: str) -> Job:
    if not client.available():
        raise HTTPException(503, "Bots and dev-server previews need the execution runner, which isn't configured on this deployment. "
                                 "See docs/BOT_HOSTING_STATUS.md for how to add one (a free option is running it on your own computer).")
    limits = usage.get_limits(db)
    running = db.execute(select(Job).join(Project, Project.id == Job.project_id)
                         .where(Job.user_id == user.id, Job.status.in_(("starting", "online", "restarting")))).scalars().all()
    if len([j for j in running if j.project_id != project.id or j.kind != kind]) >= limits.get("max_running_jobs", 2):
        raise HTTPException(429, f"You can run at most {limits.get('max_running_jobs', 2)} bots/previews at once. Stop one first.")
    old = _active(db, project, kind)
    if old:
        await stop(db, old)
    spec = detect_bot(db, project) if kind == "bot" else detect_preview(db, project)
    env = secrets.env_for(db, project)
    if kind == "bot":
        missing = [n for n in spec["required_env"] if n not in env]
        if missing:
            raise HTTPException(400, f"Add {', '.join(missing)} under Environment first (it's stored encrypted, never shown to the AI).")
    job = Job(project_id=project.id, user_id=user.id, kind=kind, status="starting", framework=spec["framework"],
              command=spec["command"][:400], port=PREVIEW_PORT if kind == "preview" else None, started_at=utcnow())
    db.add(job)
    db.commit()
    job.runner_name = job.id.hex
    db.commit()
    if kind == "preview":
        job.access_path = f"/api/preview/{job.id}/{new_token(job)}/"
        db.commit()
        env["HIVE_BASE"] = job.access_path
    try:
        await client.runner_call("POST", "/jobs", {"id": job.id.hex, "files": client.bundle(db, project), "command": spec["command"],
                                                   "env": env, "network": True, "port": job.port}, timeout=180)
    except HTTPException as e:
        job.status, job.last_error, job.stopped_at = "error", str(e.detail)[:1000], utcnow()
        db.commit()
        raise
    return job


async def stop(db: Session, job: Job) -> Job:
    if client.available():
        await client.runner_call("DELETE", f"/jobs/{job.id.hex}")
    job.status, job.stopped_at = "stopped", utcnow()
    db.commit()
    return job


async def logs(db: Session, job: Job, project: Project, tail: int = 300) -> str:
    if not client.available():
        return ""
    r = await client.runner_call("GET", f"/jobs/{job.id.hex}/logs", tail=tail)
    return secrets.redactor(secrets.env_for(db, project))(r.get("logs") or "")


async def refresh(db: Session, job: Job, project: Project) -> dict:
    """Derive the real status from the container state and its log output."""
    if job.status == "stopped" or not client.available():
        return {"status": job.status, "hint": None}
    st = await client.runner_call("GET", f"/jobs/{job.id.hex}")
    text = await logs(db, job, project, tail=400) if st.get("exists") else ""
    hint = _hint(text)
    if not st.get("exists"):
        status = "offline"
    elif st.get("restarting"):
        status = "restarting"
    elif st.get("running"):
        if job.kind == "bot":
            status = "online" if READY.search(text) else "starting"
        else:
            if not job.ready_at and await _probe(job):
                job.ready_at = utcnow()
            status = "online" if job.ready_at else "starting"
    else:
        status = "crashed" if (st.get("exit_code") or 0) != 0 or st.get("oom_killed") else "offline"
        if st.get("oom_killed"):
            hint = "The process ran out of memory and was stopped."
    if status == "online" and not job.ready_at:
        job.ready_at = utcnow()
    if job.kind == "bot" and status == "starting" and hint:
        status = "error"
    job.status = status
    job.restarts = int(st.get("restart_count") or 0)
    job.exit_code = st.get("exit_code") if not st.get("running") else None
    job.last_error = hint
    db.commit()
    return {"status": status, "hint": hint, "running": st.get("running", False), "restart_count": job.restarts}


async def _probe(job: Job) -> bool:
    import httpx

    s = client.get_settings()
    prefix = job.access_path.strip("/") + "/" if job.framework in ("Vite", "Create React App") else ""
    try:
        async with httpx.AsyncClient(timeout=5) as c:
            r = await c.get(s.execution_runner_url.rstrip("/") + f"/jobs/{job.id.hex}/http/{prefix}",
                            params={"port": job.port or PREVIEW_PORT}, headers={"Authorization": f"Bearer {s.execution_runner_token}"})
        return r.status_code < 500
    except httpx.HTTPError:
        return False


def job_out(job: Job | None) -> dict | None:
    if not job:
        return None
    uptime = None
    if job.status == "online" and job.ready_at:
        uptime = int((utcnow() - (job.ready_at if job.ready_at.tzinfo else job.ready_at.replace(tzinfo=utcnow().tzinfo))).total_seconds())
    return {"id": str(job.id), "kind": job.kind, "status": job.status, "framework": job.framework, "command": job.command,
            "started_at": job.started_at, "ready_at": job.ready_at, "stopped_at": job.stopped_at, "exit_code": job.exit_code,
            "restarts": job.restarts, "hint": job.last_error, "uptime_s": uptime, "port": job.port,
            "url": job.access_path if job.kind == "preview" and job.status != "stopped" else None}


def new_token(job: Job) -> str:
    from app.security.crypto import sign_payload

    return sign_payload({"j": str(job.id)}, ttl_seconds=12 * 3600)


def job_from_token(db: Session, job_id: uuid.UUID, token: str) -> Job:
    from app.security.crypto import verify_payload

    data = verify_payload(token)
    if not data or data.get("j") != str(job_id):
        raise HTTPException(404, "Preview not found or link expired.")
    job = db.get(Job, job_id)
    if not job or job.kind != "preview" or job.status == "stopped":
        raise HTTPException(404, "This preview is not running.")
    return job
