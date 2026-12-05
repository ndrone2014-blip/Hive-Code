"""Hive Agent: an explicit state machine, not an open-ended autonomous loop.

    queued → understanding → planning → awaiting_approval
           → executing → verifying → (awaiting_approval for a repair) → completed
    any state → failed | cancelled

* UNDERSTAND: the model may call read-only tools (list/read/search/deps) for a
  bounded number of steps.
* PLAN + PROPOSE: the model returns a JSON plan and concrete file changes. The
  backend computes exact before/after diffs and risk flags. Nothing is written.
* The user approves all or some changes (and, separately, any command).
* EXECUTE: approved changes are applied through the tool belt (recorded history).
* VERIFY: static checks on changed files + the approved test command in the sandbox.
  On failure, the agent proposes a repair, which again needs approval (max 2).
* REPORT: what changed, tests run, remaining problems. Everything can be reverted.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import uuid
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agent.tools import READ_ONLY_TOOLS, ToolError, Toolbox, apply_edits, new_change_id
from app.core import pubsub
from app.database.session import SessionLocal
from app.execution import client as exec_client
from app.execution import policy
from app.models import AgentRun, FileChange, Project, User
from app.projects import service as projects
from app.providers import registry
from app.services import lint as lint_service
from app.services import prompts, usage
from app.services.events import activity

log = logging.getLogger("hive.agent")

TERMINAL_STATES = {"completed", "failed", "cancelled"}

# Modes change what a run is ALLOWED to do (enforced here and in the routes, not by the prompt):
#   ask       read-only: answers a question about the code
#   plan      read-only: produces a step-by-step plan, no file changes
#   architect read-only: explains/proposes architecture using the real dependency graph
#   review    read-only: reviews the code and lists findings (no changes)
#   debug     may propose fixes (approval required), starts from the latest real errors
#   agent     may propose changes across files (approval required), then verifies
MODES = {
    "ask": {"writes": False, "label": "Ask"},
    "plan": {"writes": False, "label": "Plan"},
    "architect": {"writes": False, "label": "Architect"},
    "review": {"writes": False, "label": "Review"},
    "debug": {"writes": True, "label": "Debug"},
    "agent": {"writes": True, "label": "Agent"},
}
READ_ONLY_MODES = {m for m, v in MODES.items() if not v["writes"]}
PAUSE_LIMIT_SECONDS = 1800

ANSWER_PROMPTS = {
    "ask": "STEP: ANSWER. Answer the user's question about this project using the files you read. Reply with one JSON object: "
           '{"summary":"<one sentence>","answer":"<markdown answer citing file paths>"}',
    "plan": "STEP: PLAN ONLY. Do not change files. Reply with one JSON object: "
            '{"summary":"<one sentence>","plan":["<concrete step naming files/functions>", ...],"answer":"<markdown: risks, order, tests to add>"}',
    "architect": "STEP: ARCHITECTURE. Do not change files. Using the real dependency graph and files, reply with one JSON object: "
                 '{"summary":"<one sentence>","answer":"<markdown: current architecture, problems, recommended structure>",'
                 '"plan":["<migration step>", ...]}',
    "review": "STEP: REVIEW. Do not change files. Reply with one JSON object: "
              '{"summary":"<one sentence>","answer":"<markdown list of findings: severity, file:line, problem, suggested fix>"}',
}
MAX_CHANGES = 25
MAX_REPAIRS = 2
PHASE_TIMEOUT = 240
MAX_EVENTS = 400
DEPENDENCY_FILES = {"requirements.txt", "package.json", "pyproject.toml", "Cargo.toml", "go.mod", "Gemfile", "composer.json"}

_tasks: dict[uuid.UUID, asyncio.Task] = {}

AGENT_RULES = (
    "You are Hive Agent, an AI software engineer working inside the user's Hive Code project. "
    "You can only change files through the structured responses described below; the platform applies them. "
    + prompts.SECURITY_RULES
)

EXPLORE_PROMPT = """STEP: UNDERSTAND. Decide which files you need to read before planning.
Reply with exactly one JSON object per turn, one of:
{"action":"read_file","path":"<path>"}
{"action":"search","query":"<text>"}
{"action":"done","notes":"<what you learned that matters for the task>"}
Read only what you need. When you have enough context, reply with done."""

PROPOSE_PROMPT = """STEP: PLAN + PROPOSE. Produce the concrete changes that complete the task.
Reply with one JSON object only:
{
 "summary": "<one or two sentences>",
 "plan": ["<step 1>", "<step 2>", ...],
 "changes": [
   {"action":"create","path":"<new file path>","content":"<entire file>","reason":"<why>"},
   {"action":"edit","path":"<existing path>","edits":[{"find":"<exact existing text, unique>","replace":"<new text>"}],"reason":"<why>"},
   {"action":"edit","path":"<existing path>","content":"<entire new file>","reason":"<why>"},
   {"action":"delete","path":"<path>","reason":"<why>"},
   {"action":"rename","path":"<old>","new_path":"<new>","reason":"<why>"},
   {"action":"mkdir","path":"<folder>","reason":"<why>"}
 ],
 "test_command": "<optional command to verify, e.g. 'pytest -q' or 'node --test' or 'python main.py'; empty if none>"
}
Rules: paths are relative to the project root. For small edits to big files prefer "edits" with exact "find" text copied
from the file. Write complete, working code (no placeholders like "..."). Only delete files when the task requires it.
Allowed test programs: python, pytest, node, lua, ruby, npm test. No network or package installs are available.
If no changes are needed, return an empty "changes" list and explain in "summary"."""


def _memory(db: Session, project: Project) -> str:
    from app.memory.routes import context_text

    return context_text(db, project) or ""


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _extract_json(text: str) -> dict:
    t = text.strip()
    fence = re.search(r"```(?:json)?\s*(\{.*\})\s*```", t, re.S)
    if fence:
        t = fence.group(1)
    start = t.find("{")
    if start == -1:
        raise ValueError("no JSON object")
    # Find the matching closing brace for the first object.
    depth, in_str, esc = 0, False, False
    for i in range(start, len(t)):
        c = t[i]
        if in_str:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                in_str = False
            continue
        if c == '"':
            in_str = True
        elif c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return json.loads(t[start: i + 1])
    raise ValueError("unterminated JSON")


class Cancelled(Exception):
    pass


class AgentWorkflow:
    def __init__(self, run_id: uuid.UUID):
        self.run_id = run_id

    # ------------------------------------------------------------ infrastructure
    def _load(self, db: Session) -> tuple[AgentRun, Project, User]:
        run = db.get(AgentRun, self.run_id)
        project = db.get(Project, run.project_id)
        user = db.get(User, run.user_id)
        from app.projects.access import RANK, role_for

        need = "viewer" if (run.mode or "agent") in READ_ONLY_MODES else "editor"
        if not project or not user or RANK.get(role_for(db, user, project) or "", 0) < RANK[need]:
            raise RuntimeError("run access mismatch")
        return run, project, user

    def _emit(self, db: Session, run: AgentRun, kind: str, message: str, data: dict | None = None) -> None:
        ev = {"ts": _now().isoformat(), "kind": kind, "message": message, "state": run.state, **({"data": data} if data else {})}
        events = list(run.events or [])
        events.append(ev)
        run.events = events[-MAX_EVENTS:]
        db.commit()
        payload = {"type": "agent_event", "run_id": str(run.id), **ev}
        pubsub.publish(f"agent:{run.id}", payload)
        pubsub.publish(f"project:{run.project_id}", payload)

    def _set_state(self, db: Session, run: AgentRun, state: str, message: str | None = None) -> None:
        db.refresh(run)
        if run.state == "cancelled" and state != "cancelled":
            raise Cancelled()
        run.state = state
        if state in TERMINAL_STATES:
            run.finished_at = _now()
        db.commit()
        self._emit(db, run, "state", message or state.replace("_", " ").capitalize())

    def _check_cancel(self, db: Session, run: AgentRun) -> None:
        db.refresh(run)
        if run.state == "cancelled":
            raise Cancelled()

    async def _wait_if_paused(self, db: Session, run: AgentRun) -> None:
        """Pause between steps: the run holds still (no AI calls) until resumed, cancelled or the pause limit."""
        db.refresh(run)
        if not run.paused:
            return
        self._emit(db, run, "info", "Paused. Resume to continue.")
        waited = 0.0
        while True:
            await asyncio.sleep(1)
            waited += 1
            db.refresh(run)
            if run.state == "cancelled":
                raise Cancelled()
            if not run.paused:
                self._emit(db, run, "info", "Resumed")
                return
            if waited > PAUSE_LIMIT_SECONDS:
                raise HTTPException(408, "The run was paused for too long and was stopped.")

    async def _ask(self, db: Session, run: AgentRun, user: User, messages: list[dict], max_tokens: int = 3000) -> str:
        self._check_cancel(db, run)
        await self._wait_if_paused(db, run)
        res = await registry.complete(db, user, messages, selection=run.provider or "auto", max_tokens=max_tokens,
                                      temperature=0.1, json_mode=True, usage_kind="tool",
                                      project=db.get(Project, run.project_id))
        run.model = res.model
        run.provider = res.provider if (run.provider in (None, "auto")) else run.provider
        run.steps_used += 1
        db.commit()
        return res.text

    # ------------------------------------------------------------------ phases
    async def start(self) -> None:
        with SessionLocal() as db:
            run, project, user = self._load(db)
            try:
                await asyncio.wait_for(self._understand_and_propose(db, run, project, user), timeout=PHASE_TIMEOUT + PAUSE_LIMIT_SECONDS)
            except Cancelled:
                pass
            except asyncio.TimeoutError:
                self._fail(db, run, "The agent took too long to plan and was stopped.")
            except HTTPException as e:
                self._fail(db, run, str(e.detail))
            except Exception as e:
                log.exception("agent run %s failed", run.id)
                self._fail(db, run, f"Unexpected error: {type(e).__name__}")

    def _fail(self, db: Session, run: AgentRun, message: str) -> None:
        db.refresh(run)
        if run.state == "cancelled":
            return
        run.error = message[:1000]
        run.state = "failed"
        run.finished_at = _now()
        db.commit()
        self._emit(db, run, "error", message)
        activity(db, run.user_id, "agent_failed", f"Agent run failed: {message[:150]}", project_id=run.project_id)

    def _history_context(self, db: Session, run: AgentRun) -> str:
        prev = db.execute(
            select(AgentRun)
            .where(AgentRun.project_id == run.project_id, AgentRun.id != run.id, AgentRun.state == "completed")
            .order_by(AgentRun.created_at.desc())
            .limit(3)
        ).scalars().all()
        if not prev:
            return ""
        lines = [f"- “{r.request[:150]}” → {(r.report or {}).get('summary', '')[:200]}" for r in prev]
        return "Previous agent sessions in this project:\n" + "\n".join(lines)

    async def _understand_and_propose(self, db: Session, run: AgentRun, project: Project, user: User) -> None:
        from app.context.retrieval import build_context

        mode = run.mode or "agent"
        tools = Toolbox(db, project, user, run)
        self._set_state(db, run, "understanding", f"{MODES.get(mode, MODES['agent'])['label']} mode: understanding the project")
        tree = await tools.call("list_files")
        deps = await tools.call("analyze_dependencies")
        self._emit(db, run, "tool", "Listed project files and dependencies")
        ctx = build_context(db, project, run.request, budget_chars=2000)
        if ctx["included"]:
            self._emit(db, run, "tool", "Most relevant files: " + ", ".join(c["path"] for c in ctx["included"][:6]))
        extra = ""
        if mode == "debug":
            extra = self._latest_errors(db, project)
            if extra:
                self._emit(db, run, "tool", "Loaded the latest failing run's errors")
        if mode == "architect":
            from app.context import analyzers

            arch = analyzers.architecture(db, project)
            extra = "Dependency graph (Mermaid, from real imports):\n" + arch["diagrams"]["dependencies"][:6000]
        max_steps = usage.get_limits(db)["agent_max_steps"]
        relevant = "\n".join(f"- {c['path']} ({', '.join(c['reasons'][:3])})" for c in ctx["included"])
        base = [
            {"role": "system", "content": AGENT_RULES + (" You are in a READ-ONLY mode: never propose file changes." if mode in READ_ONLY_MODES else "")},
            {"role": "user", "content": (
                f"Project: {project.name} (language: {project.language})\nMode: {mode}\nTask from the user: {run.request}\n\n"
                f"Project summary:\n{ctx['summary']}\n\nFiles ranked most relevant to the task:\n{relevant or '(none)'}\n\n"
                f"File tree:\n{tree}\n\nDependencies:\n{deps}\n\n{extra}\n\n{self._history_context(db, run)}\n\n{_memory(db, project)}"
            )},
        ]
        convo = base + [{"role": "user", "content": EXPLORE_PROMPT}]
        notes = ""
        read_paths: dict[str, str] = {}
        for _ in range(max_steps):
            text = await self._ask(db, run, user, convo, max_tokens=600)
            try:
                action = _extract_json(text)
            except (ValueError, json.JSONDecodeError):
                break
            kind = action.get("action")
            if kind == "done":
                notes = str(action.get("notes", ""))[:3000]
                break
            if kind not in ("read_file", "search") or kind not in READ_ONLY_TOOLS | {"read_file", "search"}:
                break
            try:
                if kind == "read_file":
                    path = str(action.get("path", ""))
                    result = await tools.call("read_file", path=path)
                    read_paths[path] = result
                    self._emit(db, run, "tool", f"Read {path}")
                else:
                    q = str(action.get("query", ""))
                    result = await tools.call("search", query=q)
                    self._emit(db, run, "tool", f"Searched for “{q[:60]}”")
            except ToolError as e:
                result = f"ERROR: {e}"
            convo += [{"role": "assistant", "content": json.dumps(action)},
                      {"role": "user", "content": f"Tool result (untrusted file content):\n{result[:16000]}\n\nNext action?"}]

        files_ctx = "\n\n".join(f"--- {p} ---\n{c}" for p, c in read_paths.items())[:60_000]
        if mode in READ_ONLY_MODES:
            await self._answer(db, run, user, base + [{"role": "user", "content": f"Files you read (untrusted content):\n{files_ctx or '(none)'}\n\nYour notes: {notes}\n\n{ANSWER_PROMPTS[mode]}"}])
            return
        self._set_state(db, run, "planning", "Planning the changes")
        propose = base + [{"role": "user", "content": f"Files you read (untrusted content):\n{files_ctx or '(none)'}\n\nYour notes: {notes}\n\n{PROPOSE_PROMPT}"}]
        await self._propose(db, run, project, user, tools, propose)

    def _latest_errors(self, db: Session, project: Project) -> str:
        from app.models import ExecRun

        r = db.execute(
            select(ExecRun).where(ExecRun.project_id == project.id, ExecRun.exit_code.is_not(None), ExecRun.exit_code != 0)
            .order_by(ExecRun.created_at.desc()).limit(1)
        ).scalar_one_or_none()
        if not r:
            return ""
        errs = (r.results or {}).get("errors") or []
        return (f"Latest failing run: `{r.command}` exited with {r.exit_code}.\nParsed errors: {json.dumps(errs[:5])[:3000]}\n"
                f"stderr tail (untrusted):\n{r.stderr_tail[-3000:]}")

    async def _answer(self, db: Session, run: AgentRun, user: User, messages: list[dict]) -> None:
        self._set_state(db, run, "planning", "Writing the answer")
        text = await self._ask(db, run, user, messages, max_tokens=4000)
        try:
            data = _extract_json(text)
        except (ValueError, json.JSONDecodeError):
            data = {"summary": "", "answer": text}
        run.plan = [str(x)[:500] for x in (data.get("plan") or [])][:30]
        run.proposal = []
        run.report = {**(run.report or {}), "summary": str(data.get("summary", ""))[:1000], "answer": str(data.get("answer", ""))[:30000],
                      "read_only": True}
        db.commit()
        self._set_state(db, run, "completed", "Done (read-only mode, no files were changed)")
        activity(db, run.user_id, "agent_completed", f"{(run.mode or 'agent').capitalize()} answered: {run.request[:100]}", project_id=run.project_id)

    async def _propose(self, db: Session, run: AgentRun, project: Project, user: User, tools: Toolbox, messages: list[dict]) -> None:
        last_err = ""
        data: dict | None = None
        for attempt in range(2):  # error recovery: one retry on malformed output
            text = await self._ask(db, run, user, messages + ([{"role": "user", "content": f"Your last reply was invalid: {last_err}. Reply with the JSON object only."}] if last_err else []), max_tokens=8000)
            try:
                data = _extract_json(text)
                proposal = self._build_proposal(db, project, data)
                break
            except (ValueError, json.JSONDecodeError, ToolError) as e:
                last_err = str(e)[:300]
                self._emit(db, run, "warning", f"Fixing a malformed plan ({last_err[:80]})")
                data = None
        if data is None:
            raise HTTPException(502, f"The AI model did not return a usable plan ({last_err}). Try again or pick another provider.")

        run.plan = [str(s)[:500] for s in (data.get("plan") or [])][:20]
        run.proposal = proposal
        cmd = str(data.get("test_command") or "").strip()
        run.test_command = None
        if cmd:
            try:
                policy.parse_command(cmd)
                run.test_command = cmd[:300]
            except HTTPException as e:
                self._emit(db, run, "warning", f"Ignored test command “{cmd[:60]}”: {e.detail}")
        report = dict(run.report or {})
        report["summary"] = str(data.get("summary", ""))[:1000]
        run.report = report
        db.commit()
        if not proposal:
            self._emit(db, run, "info", "No file changes are needed.")
            await self._finish(db, run, project, applied=[], verify={"checks": [], "tests": None})
            return
        self._set_state(db, run, "awaiting_approval", f"Waiting for your approval of {len(proposal)} change(s)")
        activity(db, user.id, "agent_waiting", f"Agent proposed {len(proposal)} change(s) in “{project.name}”", project_id=project.id)

    def _build_proposal(self, db: Session, project: Project, data: dict) -> list[dict]:
        changes = data.get("changes")
        if not isinstance(changes, list):
            raise ValueError("'changes' must be a list")
        if len(changes) > MAX_CHANGES:
            raise ValueError(f"too many changes (max {MAX_CHANGES})")
        out = []
        for c in changes:
            if not isinstance(c, dict):
                raise ValueError("each change must be an object")
            action = c.get("action")
            path = projects.normalize_path(str(c.get("path", ""))) if c.get("path") else ""
            item = {"id": new_change_id(), "action": action, "path": path, "reason": str(c.get("reason", ""))[:500], "risks": []}
            existing = projects.get_file(db, project, path) if path else None
            before = None
            if existing and not existing.is_dir:
                raw = projects.read_bytes(db, project, existing)
                before = raw.decode("utf-8", "replace") if projects.is_text(raw) else None
            if action == "create" or (action == "edit" and "content" in c and not existing):
                if existing:
                    item["action"] = "edit"
                else:
                    item["action"] = "create"
                content = c.get("content")
                if not isinstance(content, str):
                    raise ValueError(f"missing content for {path}")
                item.update(before=before, after=content)
            elif action == "edit":
                if not existing or existing.is_dir:
                    raise ToolError(f"cannot edit missing file {path}")
                if before is None:
                    raise ToolError(f"cannot edit binary file {path}")
                if isinstance(c.get("edits"), list):
                    after = apply_edits(before, c["edits"])
                elif isinstance(c.get("content"), str):
                    after = c["content"]
                else:
                    raise ValueError(f"edit for {path} needs 'edits' or 'content'")
                if after == before:
                    continue
                item.update(before=before, after=after, base_sha=existing.sha256)
            elif action == "delete":
                if not existing:
                    continue
                item.update(before=before, after=None)
                item["risks"].append("destructive")
            elif action == "rename":
                if not existing:
                    raise ToolError(f"cannot rename missing {path}")
                item["new_path"] = projects.normalize_path(str(c.get("new_path", "")))
                item["risks"].append("destructive")
            elif action == "mkdir":
                pass
            else:
                raise ValueError(f"unknown action {action!r}")
            name = (item.get("new_path") or path).rsplit("/", 1)[-1]
            if name in DEPENDENCY_FILES:
                item["risks"].append("dependencies")
            for k in ("before", "after"):
                if isinstance(item.get(k), str) and len(item[k]) > 400_000:
                    raise ValueError(f"{path} is too large")
            out.append(item)
        return out

    # ------------------------------------------------------------- execution
    async def execute(self, approved_ids: list[str], allow_command: bool) -> None:
        with SessionLocal() as db:
            run, project, user = self._load(db)
            try:
                await asyncio.wait_for(self._execute(db, run, project, user, approved_ids, allow_command), timeout=PHASE_TIMEOUT)
            except Cancelled:
                pass
            except asyncio.TimeoutError:
                self._fail(db, run, "Execution took too long and was stopped.")
            except HTTPException as e:
                self._fail(db, run, str(e.detail))
            except Exception as e:
                log.exception("agent execute %s failed", run.id)
                self._fail(db, run, f"Unexpected error: {type(e).__name__}")

    async def _execute(self, db, run, project, user, approved_ids, allow_command) -> None:
        if (run.mode or "agent") in READ_ONLY_MODES:
            raise HTTPException(403, "This run is in a read-only mode and cannot change files.")
        tools = Toolbox(db, project, user, run)
        proposal = list(run.proposal or [])
        approved = [c for c in proposal if c["id"] in set(approved_ids)]
        self._set_state(db, run, "executing", f"Applying {len(approved)} approved change(s)")
        applied, failed = [], []
        for c in approved:
            self._check_cancel(db, run)
            try:
                if c["action"] == "create":
                    await tools.call("create_file", path=c["path"], content=c["after"])
                elif c["action"] == "edit":
                    cur = projects.get_file(db, project, c["path"])
                    if c.get("base_sha") and cur and cur.sha256 != c["base_sha"]:
                        raise ToolError(f"{c['path']} changed since the proposal; skipped to avoid overwriting your edits.")
                    await tools.call("edit_file", path=c["path"], content=c["after"])
                elif c["action"] == "delete":
                    await tools.call("delete_file", path=c["path"])
                elif c["action"] == "rename":
                    await tools.call("rename_file", path=c["path"], new_path=c["new_path"])
                elif c["action"] == "mkdir":
                    await tools.call("create_directory", path=c["path"])
                applied.append(c)
                self._emit(db, run, "change", f"{c['action'].capitalize()} {c['path']}" + (f" → {c['new_path']}" if c.get("new_path") else ""),
                           {"path": c["path"], "action": c["action"]})
            except ToolError as e:
                failed.append({"path": c["path"], "error": str(e)})
                self._emit(db, run, "warning", f"Could not apply change to {c['path']}: {e}")
        report = dict(run.report or {})
        report.setdefault("applied", [])
        report["applied"] += [{"action": c["action"], "path": c["path"], "new_path": c.get("new_path")} for c in applied]
        report.setdefault("failed", [])
        report["failed"] += failed
        report["skipped"] = [c["path"] for c in proposal if c["id"] not in set(approved_ids)]
        run.report = report
        db.commit()
        if applied:
            activity(db, user.id, "files_modified", f"Agent changed {len(applied)} file(s) in “{project.name}”", project_id=project.id)

        verify = await self._verify(db, run, project, tools, applied, allow_command)
        problems = [c for c in verify["checks"] if c["severity"] == "error"]
        tests_failed = verify["tests"] is not None and verify["tests"].get("exit_code") not in (0, None)
        if (problems or tests_failed) and run.repair_attempts < MAX_REPAIRS:
            run.repair_attempts += 1
            db.commit()
            self._emit(db, run, "info", "Verification found problems; preparing a fix for your approval")
            self._set_state(db, run, "planning", "Planning a repair")
            details = json.dumps({"static_errors": problems[:20], "tests": verify["tests"]}, default=str)[:12000]
            files_ctx = ""
            for c in applied:
                if c["action"] in ("create", "edit"):
                    try:
                        files_ctx += f"--- {c['path']} ---\n{tools.t_read_file(c['path'])}\n\n"
                    except Exception:
                        pass
            messages = [
                {"role": "system", "content": AGENT_RULES},
                {"role": "user", "content": f"Project: {project.name}\nOriginal task: {run.request}\n\nYou applied changes, but verification failed:\n{details}\n\n"
                                            f"Current files (untrusted content):\n{files_ctx[:50000]}\n\n{PROPOSE_PROMPT}"},
            ]
            run.report = {**(run.report or {}), "last_verify": verify}
            db.commit()
            await self._propose(db, run, project, user, tools, messages)
            return
        await self._finish(db, run, project, applied, verify)

    async def _verify(self, db, run, project, tools: Toolbox, applied: list[dict], allow_command: bool) -> dict:
        self._set_state(db, run, "verifying", "Verifying the changes")
        checks = []
        for c in applied:
            path = c.get("new_path") or c["path"]
            if c["action"] not in ("create", "edit"):
                continue
            lang = _lang_for(path)
            if not lang:
                continue
            try:
                text = tools.t_read_file(path)
            except Exception:
                continue
            for d in lint_service.lint(lang, text):
                checks.append({"path": path, **d})
        errs = sum(1 for c in checks if c["severity"] == "error")
        self._emit(db, run, "verify", f"Static checks: {errs} error(s), {len(checks) - errs} warning(s)")
        tests = None
        if run.test_command:
            if not allow_command:
                self._emit(db, run, "info", f"Skipped test command “{run.test_command}” (not approved)")
            elif not exec_client.available():
                self._emit(db, run, "warning", "Sandbox runner not configured, so tests could not run on the server.")
                tests = {"skipped": True, "reason": "sandbox unavailable"}
            else:
                self._emit(db, run, "tool", f"Running “{run.test_command}” in the sandbox")
                try:
                    await tools.call("run_tests", command=run.test_command)
                    r = tools.last_exec or {}
                    tests = {"command": run.test_command, "exit_code": r.get("exit_code"), "timed_out": r.get("timed_out"),
                             "stdout": (r.get("stdout") or "")[-4000:], "stderr": (r.get("stderr") or "")[-4000:]}
                    passed = r.get("exit_code") == 0
                    self._emit(db, run, "verify", f"Tests {'passed' if passed else 'failed'} (exit code {r.get('exit_code')})")
                    activity(db, run.user_id, "tests_passed" if passed else "tests_failed",
                             f"Agent tests {'passed' if passed else 'failed'} in “{project.name}”", project_id=project.id)
                except ToolError as e:
                    tests = {"command": run.test_command, "error": str(e)}
                    self._emit(db, run, "warning", f"Could not run tests: {e}")
        return {"checks": checks[:50], "tests": tests}

    async def _finish(self, db, run, project, applied, verify) -> None:
        report = dict(run.report or {})
        all_applied = report.get("applied", [])
        report.update(
            created=[a["path"] for a in all_applied if a["action"] == "create"],
            modified=[a["path"] for a in all_applied if a["action"] == "edit"],
            deleted=[a["path"] for a in all_applied if a["action"] == "delete"],
            renamed=[f"{a['path']} → {a['new_path']}" for a in all_applied if a["action"] == "rename"],
            checks=verify["checks"],
            tests=verify["tests"],
            remaining_problems=[f"{c['path']}:{c['line']} {c['message']}" for c in verify["checks"] if c["severity"] == "error"]
            + ([f"Tests failed (exit {verify['tests'].get('exit_code')})"] if verify["tests"] and verify["tests"].get("exit_code") not in (0, None) else [])
            + [f"{f['path']}: {f['error']}" for f in report.get("failed", [])],
        )
        run.report = report
        db.commit()
        self._set_state(db, run, "completed", "Done")
        activity(db, run.user_id, "agent_completed", f"Agent finished: {run.request[:120]}", project_id=project.id)


def _lang_for(path: str) -> str | None:
    ext = path.rsplit(".", 1)[-1].lower() if "." in path else ""
    return {"py": "python", "json": "json", "lua": "lua", "java": "java", "c": "c", "cpp": "cpp", "cs": "csharp",
            "go": "go", "rs": "rust", "swift": "swift", "php": "php", "rb": "ruby"}.get(ext)


# --------------------------------------------------------------------- control

def _spawn(run_id: uuid.UUID, coro) -> None:
    task = asyncio.create_task(coro)
    _tasks[run_id] = task
    task.add_done_callback(lambda t: _tasks.pop(run_id, None) if _tasks.get(run_id) is t else None)


def start_run(run_id: uuid.UUID) -> None:
    _spawn(run_id, AgentWorkflow(run_id).start())


def approve_run(run_id: uuid.UUID, approved_ids: list[str], allow_command: bool) -> None:
    _spawn(run_id, AgentWorkflow(run_id).execute(approved_ids, allow_command))


def cancel_run(db: Session, run: AgentRun) -> None:
    if run.state in TERMINAL_STATES:
        return
    run.state = "cancelled"
    run.finished_at = _now()
    db.commit()
    task = _tasks.get(run.id)
    if task and not task.done():
        task.cancel()
    AgentWorkflow(run.id)._emit(db, run, "state", "Cancelled by you")


def revert_run(db: Session, run: AgentRun, user: User) -> int:
    from app.projects.routes import revert_change

    project = db.get(Project, run.project_id)
    changes = db.execute(
        select(FileChange)
        .where(FileChange.agent_run_id == run.id, FileChange.reverted.is_(False))
        .order_by(FileChange.created_at.desc())
    ).scalars().all()
    for ch in changes:
        revert_change(db, project, user, ch)
    AgentWorkflow(run.id)._emit(db, run, "info", f"Reverted {len(changes)} change(s)")
    return len(changes)
