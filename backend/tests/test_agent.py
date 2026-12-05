import json
import time

from tests.conftest import ScriptedProvider, use_providers

TERMINAL = {"completed", "failed", "cancelled"}


def wait_for(c, run_id, states, timeout=10):
    deadline = time.time() + timeout
    while time.time() < deadline:
        run = c.get(f"/api/agent/runs/{run_id}").json()
        if run["state"] in states:
            return run
        time.sleep(0.05)
    raise AssertionError(f"run stuck in {run['state']}: {run.get('error')} {run.get('events')}")


def _project(c):
    return c.post("/api/projects", json={"name": "Calc", "template": "python"}).json()["id"]


PROPOSAL = {
    "summary": "Add a subtract function with tests",
    "plan": ["Add subtract() to main.py", "Create test_sub.py"],
    "changes": [
        {"action": "edit", "path": "main.py", "edits": [{"find": "def add(a: float, b: float) -> float:\n    return a + b\n",
                                                          "replace": "def add(a: float, b: float) -> float:\n    return a + b\n\n\ndef subtract(a, b):\n    return a - b\n"}],
         "reason": "new feature"},
        {"action": "create", "path": "test_sub.py", "content": "from main import subtract\n\n\ndef test_sub():\n    assert subtract(5, 3) == 2\n", "reason": "tests"},
    ],
    "test_command": "pytest -q",
}


def test_full_agent_workflow_with_approval_and_revert(alice):
    p = ScriptedProvider("gemini", [
        json.dumps({"action": "read_file", "path": "main.py"}),
        json.dumps({"action": "done", "notes": "main.py has add()"}),
        json.dumps(PROPOSAL),
    ])
    use_providers(p)
    pid = _project(alice)
    r = alice.post("/api/agent/runs", json={"project_id": pid, "request": "Add a subtract function with a test"})
    assert r.status_code == 201, r.text
    run_id = r.json()["id"]
    run = wait_for(alice, run_id, {"awaiting_approval"} | TERMINAL)
    assert run["state"] == "awaiting_approval", run
    assert run["plan"][0].startswith("Add subtract")
    edit = next(c for c in run["proposal"] if c["action"] == "edit")
    assert "def subtract" in edit["after"] and "def subtract" not in edit["before"]
    # Nothing written before approval
    assert "subtract" not in alice.get(f"/api/projects/{pid}/file", params={"path": "main.py"}).json()["content"]
    tools = [t["tool"] for t in run["tool_calls"]]
    assert tools[:3] == ["list_files", "analyze_dependencies", "read_file"]
    # The file content the model read was passed as untrusted data
    assert "untrusted" in p.calls[1][-1]["content"]

    ids = [c["id"] for c in run["proposal"]]
    assert alice.post(f"/api/agent/runs/{run_id}/approve", json={"change_ids": ids, "allow_command": True}).status_code == 200
    run = wait_for(alice, run_id, TERMINAL)
    assert run["state"] == "completed", run
    assert run["report"]["created"] == ["test_sub.py"]
    assert run["report"]["modified"] == ["main.py"]
    assert run["report"]["tests"]["skipped"] is True  # no sandbox runner in unit tests
    assert "subtract" in alice.get(f"/api/projects/{pid}/file", params={"path": "main.py"}).json()["content"]
    hist = alice.get(f"/api/projects/{pid}/history").json()
    assert {h["source"] for h in hist} == {"agent"}

    assert alice.post(f"/api/agent/runs/{run_id}/revert").json()["reverted"] == 2
    assert "subtract" not in alice.get(f"/api/projects/{pid}/file", params={"path": "main.py"}).json()["content"]
    assert alice.get(f"/api/projects/{pid}/file", params={"path": "test_sub.py"}).status_code == 404


def test_partial_approval(alice):
    use_providers(ScriptedProvider("gemini", [json.dumps({"action": "done", "notes": ""}), json.dumps(PROPOSAL)]))
    pid = _project(alice)
    run_id = alice.post("/api/agent/runs", json={"project_id": pid, "request": "add subtract"}).json()["id"]
    run = wait_for(alice, run_id, {"awaiting_approval"})
    create = next(c for c in run["proposal"] if c["action"] == "create")
    alice.post(f"/api/agent/runs/{run_id}/approve", json={"change_ids": [create["id"]]})
    run = wait_for(alice, run_id, TERMINAL)
    assert run["report"]["created"] == ["test_sub.py"] and run["report"]["modified"] == []
    assert run["report"]["skipped"] == ["main.py"]


def test_reject_proposal(alice):
    use_providers(ScriptedProvider("gemini", [json.dumps({"action": "done"}), json.dumps(PROPOSAL)]))
    pid = _project(alice)
    run_id = alice.post("/api/agent/runs", json={"project_id": pid, "request": "add subtract"}).json()["id"]
    wait_for(alice, run_id, {"awaiting_approval"})
    alice.post(f"/api/agent/runs/{run_id}/reject")
    assert alice.get(f"/api/agent/runs/{run_id}").json()["state"] == "cancelled"
    assert alice.post(f"/api/agent/runs/{run_id}/approve", json={"change_ids": ["x"]}).status_code == 409
    assert alice.get(f"/api/projects/{pid}/file", params={"path": "test_sub.py"}).status_code == 404


def test_cancel_while_planning(alice):
    import asyncio

    async def slow(*a, **k):
        await asyncio.sleep(5)
        return json.dumps({"action": "done"})

    p = ScriptedProvider("gemini")

    async def slow_complete(messages, **kw):
        from app.providers.base import ChatResult

        await asyncio.sleep(3)
        return ChatResult(text=json.dumps({"action": "done"}), provider="gemini", model="m")

    p.complete = slow_complete
    use_providers(p)
    pid = _project(alice)
    run_id = alice.post("/api/agent/runs", json={"project_id": pid, "request": "do something slow"}).json()["id"]
    wait_for(alice, run_id, {"understanding"})
    assert alice.post(f"/api/agent/runs/{run_id}/cancel").json()["state"] == "cancelled"
    time.sleep(0.2)
    assert alice.get(f"/api/agent/runs/{run_id}").json()["state"] == "cancelled"


def test_malformed_plan_recovers(alice):
    use_providers(ScriptedProvider("gemini", [json.dumps({"action": "done"}), "Sure! Here's what I'd do... (no json)", json.dumps(PROPOSAL)]))
    pid = _project(alice)
    run_id = alice.post("/api/agent/runs", json={"project_id": pid, "request": "add subtract"}).json()["id"]
    run = wait_for(alice, run_id, {"awaiting_approval"} | TERMINAL)
    assert run["state"] == "awaiting_approval"
    assert any(e["kind"] == "warning" for e in run["events"])


def test_agent_rejects_path_traversal(alice):
    evil = {"summary": "x", "plan": [], "changes": [{"action": "create", "path": "../../etc/cron.d/evil", "content": "x"}]}
    use_providers(ScriptedProvider("gemini", [json.dumps({"action": "done"}), json.dumps(evil), json.dumps(evil)]))
    pid = _project(alice)
    run_id = alice.post("/api/agent/runs", json={"project_id": pid, "request": "x" * 5}).json()["id"]
    run = wait_for(alice, run_id, TERMINAL | {"awaiting_approval"})
    assert run["state"] == "failed"


def test_agent_blocks_dangerous_test_command(alice):
    prop = dict(PROPOSAL, test_command="rm -rf /")
    use_providers(ScriptedProvider("gemini", [json.dumps({"action": "done"}), json.dumps(prop)]))
    pid = _project(alice)
    run_id = alice.post("/api/agent/runs", json={"project_id": pid, "request": "add subtract"}).json()["id"]
    run = wait_for(alice, run_id, {"awaiting_approval"})
    assert run["test_command"] is None
    assert any("Ignored test command" in e["message"] for e in run["events"])


def test_destructive_changes_flagged(alice):
    prop = {"summary": "cleanup", "plan": [], "changes": [{"action": "delete", "path": "README.md", "reason": "unused"}]}
    use_providers(ScriptedProvider("gemini", [json.dumps({"action": "done"}), json.dumps(prop)]))
    pid = _project(alice)
    run_id = alice.post("/api/agent/runs", json={"project_id": pid, "request": "remove readme"}).json()["id"]
    run = wait_for(alice, run_id, {"awaiting_approval"})
    assert "destructive" in run["proposal"][0]["risks"]


def test_verification_failure_triggers_repair_proposal(alice):
    broken = {"summary": "s", "plan": [], "changes": [{"action": "create", "path": "bad.py", "content": "def f(:\n  pass\n"}]}
    fixed = {"summary": "fix", "plan": [], "changes": [{"action": "edit", "path": "bad.py", "content": "def f():\n    pass\n"}]}
    use_providers(ScriptedProvider("gemini", [json.dumps({"action": "done"}), json.dumps(broken), json.dumps(fixed)]))
    pid = _project(alice)
    run_id = alice.post("/api/agent/runs", json={"project_id": pid, "request": "make bad.py"}).json()["id"]
    run = wait_for(alice, run_id, {"awaiting_approval"})
    alice.post(f"/api/agent/runs/{run_id}/approve", json={"change_ids": [run["proposal"][0]["id"]]})
    time.sleep(0.2)
    run = wait_for(alice, run_id, {"awaiting_approval"} | TERMINAL)
    assert run["state"] == "awaiting_approval" and run["repair_attempts"] == 1
    alice.post(f"/api/agent/runs/{run_id}/approve", json={"change_ids": [run["proposal"][0]["id"]]})
    run = wait_for(alice, run_id, TERMINAL)
    assert run["state"] == "completed" and run["report"]["remaining_problems"] == []


def test_other_user_cannot_touch_run(alice, bob):
    use_providers(ScriptedProvider("gemini", [json.dumps({"action": "done"}), json.dumps(PROPOSAL)]))
    pid = _project(alice)
    run_id = alice.post("/api/agent/runs", json={"project_id": pid, "request": "add subtract"}).json()["id"]
    wait_for(alice, run_id, {"awaiting_approval"})
    assert bob.get(f"/api/agent/runs/{run_id}").status_code == 404
    assert bob.post(f"/api/agent/runs/{run_id}/approve", json={"change_ids": []}).status_code == 404
    assert bob.post(f"/api/agent/runs/{run_id}/revert").status_code == 404
    assert bob.post("/api/agent/runs", json={"project_id": pid, "request": "steal it"}).status_code == 404


def test_websocket_ticket_and_events(alice):
    use_providers(ScriptedProvider("gemini", [json.dumps({"action": "done"}), json.dumps(PROPOSAL)]))
    pid = _project(alice)
    ticket = alice.post("/api/ws-ticket", json={"channel": f"project:{pid}"}).json()["ticket"]
    with alice.websocket_connect(f"/ws/project/{pid}?ticket={ticket}") as ws:
        assert ws.receive_json()["type"] == "hello"
        alice.post("/api/agent/runs", json={"project_id": pid, "request": "add subtract"})
        ev = ws.receive_json()
        assert ev["type"] == "agent_event"


def test_websocket_rejects_bad_ticket(alice):
    import pytest
    from starlette.websockets import WebSocketDisconnect

    pid = _project(alice)
    with pytest.raises(WebSocketDisconnect):
        with alice.websocket_connect(f"/ws/project/{pid}?ticket=forged") as ws:
            ws.receive_json()
