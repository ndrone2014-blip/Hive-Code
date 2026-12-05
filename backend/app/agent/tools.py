"""The agent's controlled tool belt.

Every tool acts only on the run's own project (already ownership-checked), goes
through the same validated project service as the REST API, and is recorded in
agent_tool_executions. Mutating tools are only called after user approval.
"""

from __future__ import annotations

import json
import re
import time
import uuid

from fastapi import HTTPException
from app.providers.privacy import is_excluded
from sqlalchemy.orm import Session

from app.execution import client as exec_client
from app.execution import policy
from app.models import AgentRun, AgentToolExecution, Project, User
from app.projects import service as projects

READ_ONLY_TOOLS = {"list_files", "read_file", "search", "analyze_dependencies", "read_logs"}
MAX_READ_CHARS = 16_000


class ToolError(Exception):
    pass


class Toolbox:
    def __init__(self, db: Session, project: Project, user: User, run: AgentRun):
        self.db, self.project, self.user, self.run = db, project, user, run
        self.last_exec: dict | None = None

    def _log(self, tool: str, args: dict, ok: bool, summary: str, started: float) -> None:
        safe_args = {k: (v[:200] + "…" if isinstance(v, str) and len(v) > 200 else v) for k, v in args.items()}
        self.db.add(
            AgentToolExecution(
                run_id=self.run.id, tool=tool, arguments=safe_args, ok=ok,
                result_summary=summary[:1000], duration_ms=int((time.monotonic() - started) * 1000),
            )
        )
        self.db.commit()

    async def call(self, tool: str, **args) -> str:
        started = time.monotonic()
        fn = getattr(self, f"t_{tool}", None)
        if fn is None:
            self._log(tool, args, False, "unknown tool", started)
            raise ToolError(f"Unknown tool: {tool}")
        try:
            result = fn(**args)
            if hasattr(result, "__await__"):
                result = await result
            self._log(tool, args, True, str(result)[:300], started)
            return result
        except HTTPException as e:
            self._log(tool, args, False, str(e.detail), started)
            raise ToolError(str(e.detail)) from e
        except TypeError as e:
            self._log(tool, args, False, f"bad arguments: {e}", started)
            raise ToolError(f"Bad arguments for {tool}") from e

    # ----------------------------------------------------------- read-only tools
    def t_list_files(self) -> str:
        return projects.file_tree_text(self.db, self.project, 400)

    def t_read_file(self, path: str) -> str:
        if is_excluded(self.project, path):
            return f"{path} is excluded from AI access by the project's privacy settings (it may hold secrets)."
        text = projects.read_text(self.db, self.project, path)
        if len(text) > MAX_READ_CHARS:
            return text[:MAX_READ_CHARS] + f"\n… [truncated, {len(text)} chars total]"
        return text

    def t_search(self, query: str) -> str:
        hits = projects.search(self.db, self.project, str(query)[:200], max_results=40)
        hits = [h for h in hits if not is_excluded(self.project, h["path"])]
        return "\n".join(f"{h['path']}:{h['line']}: {h['text']}" for h in hits) or "No matches."

    def t_analyze_dependencies(self) -> str:
        out = []
        for name in ("requirements.txt", "pyproject.toml", "package.json", "Cargo.toml", "go.mod", "Gemfile", "composer.json"):
            f = projects.get_file(self.db, self.project, name)
            if not f:
                continue
            text = projects.read_text(self.db, self.project, name)
            if name == "package.json":
                try:
                    pkg = json.loads(text)
                    deps = {**pkg.get("dependencies", {}), **pkg.get("devDependencies", {})}
                    out.append(f"package.json: {len(deps)} deps: {', '.join(list(deps)[:40])}; scripts: {', '.join(pkg.get('scripts', {}))}")
                except json.JSONDecodeError:
                    out.append("package.json: invalid JSON")
            else:
                lines = [l.strip() for l in text.splitlines() if l.strip() and not l.strip().startswith("#")]
                out.append(f"{name}: " + "; ".join(lines[:40]))
        return "\n".join(out) or "No dependency manifest found."

    def t_read_logs(self) -> str:
        if not self.last_exec:
            return "No command has run in this session yet."
        r = self.last_exec
        return f"exit={r.get('exit_code')} timed_out={r.get('timed_out')}\nstdout:\n{r.get('stdout', '')[-4000:]}\nstderr:\n{r.get('stderr', '')[-4000:]}"

    # ------------------------------------------------- mutating tools (approved)
    def t_create_file(self, path: str, content: str) -> str:
        f = projects.write_file(self.db, self.project, self.user.id, path, content.encode(), source="agent", agent_run_id=self.run.id)
        return f"created {f.path}"

    def t_edit_file(self, path: str, content: str) -> str:
        if not projects.get_file(self.db, self.project, path):
            raise HTTPException(404, f"File not found: {path}")
        f = projects.write_file(self.db, self.project, self.user.id, path, content.encode(), source="agent", agent_run_id=self.run.id)
        return f"edited {f.path}"

    def t_delete_file(self, path: str) -> str:
        n = projects.delete_path(self.db, self.project, self.user.id, path, source="agent", agent_run_id=self.run.id)
        return f"deleted {path} ({n} item(s))"

    def t_rename_file(self, path: str, new_path: str) -> str:
        projects.rename_path(self.db, self.project, self.user.id, path, new_path, source="agent", agent_run_id=self.run.id)
        return f"renamed {path} -> {new_path}"

    def t_create_directory(self, path: str) -> str:
        projects.make_dir(self.db, self.project, path)
        return f"created folder {path}"

    async def t_run_command(self, command: str) -> str:
        argv = policy.parse_command(command)
        self.last_exec = await exec_client.run(self.db, self.project, argv)
        return f"exit code {self.last_exec['exit_code']}"

    async def t_run_tests(self, command: str) -> str:
        return await self.t_run_command(command)


# ------------------------------------------------------------- edit application

def apply_edits(original: str, edits: list[dict]) -> str:
    """Apply search/replace edits. Each `find` must match exactly once."""
    text = original
    for i, e in enumerate(edits, 1):
        find, replace = e.get("find"), e.get("replace", "")
        if not isinstance(find, str) or not find:
            raise ToolError(f"Edit {i}: missing 'find' text.")
        count = text.count(find)
        if count == 0:
            # Tolerate whitespace differences at line ends.
            pattern = re.escape(find.strip()).replace(r"\ ", r"\s+")
            m = list(re.finditer(pattern, text))
            if len(m) == 1:
                text = text[: m[0].start()] + replace.strip("\n") + text[m[0].end():]
                continue
            raise ToolError(f"Edit {i}: the text to replace was not found.")
        if count > 1:
            raise ToolError(f"Edit {i}: the text to replace appears {count} times; it must be unique.")
        text = text.replace(find, replace, 1)
    return text


def new_change_id() -> str:
    return uuid.uuid4().hex[:10]
