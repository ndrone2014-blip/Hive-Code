"""Tests for the IDE expansion: sharing/permissions, project understanding, run results, secrets,
real git, snapshots, deployments and domains, agent modes, global search, extensions, admin ops."""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
import time

import pytest
from fastapi.testclient import TestClient

from app.main import app
from tests.conftest import ScriptedProvider, register, use_providers


def _project(c, template="python", name="P"):
    r = c.post("/api/projects", json={"name": name, "template": template})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _write(c, pid, path, content):
    r = c.put(f"/api/projects/{pid}/file", json={"path": path, "content": content})
    if r.status_code == 404 or r.status_code == 405:
        r = c.post(f"/api/projects/{pid}/files", json={"path": path, "content": content})
    assert r.status_code in (200, 201), r.text


def _read(c, pid, path):
    return c.get(f"/api/projects/{pid}/file", params={"path": path}).json()["content"]


# ----------------------------------------------------------------- sharing / permissions
def test_project_sharing_roles_are_enforced_on_the_server(alice, bob):
    pid = _project(alice)
    assert bob.get(f"/api/projects/{pid}").status_code == 404
    r = alice.post(f"/api/projects/{pid}/shares", json={"email": "bob@example.com", "role": "viewer"})
    assert r.status_code == 201, r.text
    assert bob.get(f"/api/projects/{pid}").json()["role"] == "viewer"
    assert "main.py" in _read(bob, pid, "main.py") or _read(bob, pid, "main.py")
    assert bob.put(f"/api/projects/{pid}/file", json={"path": "main.py", "content": "x"}).status_code == 403
    assert bob.post(f"/api/projects/{pid}/execute", json={"file": "main.py"}).status_code == 403
    # editor can write, but still not delete/settings/share/env
    alice.post(f"/api/projects/{pid}/shares", json={"email": "bob@example.com", "role": "editor"})
    assert bob.put(f"/api/projects/{pid}/file", json={"path": "main.py", "content": "print(1)\n"}).status_code == 200
    assert bob.delete(f"/api/projects/{pid}").status_code == 403
    assert bob.post(f"/api/projects/{pid}/shares", json={"email": "alice@example.com", "role": "editor"}).status_code == 403
    assert bob.put(f"/api/projects/{pid}/env", json={"name": "X", "value": "y"}).status_code == 403
    # shared project shows up in bob's list with scope=shared
    shared = bob.get("/api/projects", params={"scope": "shared"}).json()
    assert [p["id"] for p in shared] == [pid]
    # bob can leave
    share_id = alice.get(f"/api/projects/{pid}/shares").json()["shares"][0]["id"]
    assert bob.delete(f"/api/projects/{pid}/shares/{share_id}").status_code == 200
    assert bob.get(f"/api/projects/{pid}").status_code == 404


def test_team_invite_accept_and_team_share(alice, bob):
    t = alice.post("/api/teams", json={"name": "Hive Squad"}).json()
    inv = alice.post(f"/api/teams/{t['id']}/invites", json={"email": "bob@example.com"}).json()
    assert inv["link"].startswith("http") and "invite=" in inv["link"]
    token = inv["link"].split("invite=")[1]
    # someone else can't use bob's invite
    with TestClient(app) as eve:
        register(eve, "eve@example.com", name="Eve")
        assert eve.post("/api/teams/invites/accept", json={"token": token}).status_code == 403
    assert bob.get("/api/teams").json()["pending_invites"][0]["team"] == "Hive Squad"
    r = bob.post("/api/teams/invites/accept", json={"token": token})
    assert r.status_code == 200 and len(r.json()["members"]) == 2
    assert bob.post("/api/teams/invites/accept", json={"token": token}).status_code == 404  # single use
    pid = _project(alice)
    assert alice.post(f"/api/projects/{pid}/shares", json={"team_id": t["id"], "role": "editor"}).status_code == 201
    assert bob.get(f"/api/projects/{pid}").json()["role"] == "editor"
    # members can't invite; removing bob from the team removes access
    assert bob.post(f"/api/teams/{t['id']}/invites", json={"email": "x@example.com"}).status_code == 403
    bob_id = bob.get("/api/auth/me").json()["user"]["id"]
    assert alice.delete(f"/api/teams/{t['id']}/members/{bob_id}").status_code == 200
    assert bob.get(f"/api/projects/{pid}").status_code == 404


# ------------------------------------------------------------------ project understanding
def test_index_symbols_context_and_architecture(alice):
    pid = _project(alice, "flask-api")
    _write(alice, pid, "models.py", "class Todo:\n    pass\n\n\ndef make_todo(title):\n    return Todo()\n")
    _write(alice, pid, "service.py", "from models import make_todo\n\n\ndef create(title):\n    return make_todo(title)\n")
    idx = alice.get(f"/api/projects/{pid}/index").json()
    assert "flask" in idx["frameworks"]
    st = alice.get(f"/api/projects/{pid}/index/status").json()
    assert st["stale"] is False
    _write(alice, pid, "extra.py", "def helper():\n    return 1\n")
    assert alice.get(f"/api/projects/{pid}/index/status").json()["stale"] is True
    syms = alice.get(f"/api/projects/{pid}/symbols", params={"q": "make_todo"}).json()
    assert any(s["name"] == "make_todo" and s["path"] == "models.py" for s in syms)
    ctx = alice.get(f"/api/projects/{pid}/context", params={"q": "how is a todo created in service"}).json()
    paths = [c["path"] for c in ctx["included"]]
    assert "service.py" in paths[:3]
    arch = alice.get(f"/api/projects/{pid}/architecture").json()
    assert "graph" in arch["diagrams"]["dependencies"] and "service" in arch["diagrams"]["dependencies"]
    assert any(e["path"] == "/api/todos" for e in arch["endpoints"])
    health = alice.get(f"/api/projects/{pid}/health").json()
    assert 0 <= health["score"] <= 100


def test_run_result_parsers():
    from app.execution.results import parse_errors, parse_tests

    out = "....F.s\n=========== 1 failed, 5 passed, 1 skipped in 0.42s ===========\n"
    t = parse_tests(out, 1, 420)
    assert (t["passed"], t["failed"], t["skipped"]) == (5, 1, 1)
    assert parse_tests("nothing recognisable", 0, 10)["passed"] is None  # never invent counts
    tb = 'Traceback (most recent call last):\n  File "/workspace/main.py", line 3, in <module>\n    print(x)\nNameError: name \'x\' is not defined\n'
    errs = parse_errors(tb, {"main.py"})
    assert errs[0]["type"] == "NameError" and errs[0]["path"] == "main.py" and errs[0]["line"] == 3


# ------------------------------------------------------------------------------ secrets
def test_env_secrets_are_masked_and_tokens_refused_in_chat(alice):
    pid = _project(alice, "discord-py")
    token = "MTA" + "x" * 23 + ".Gabcde." + "y" * 30
    r = alice.put(f"/api/projects/{pid}/env", json={"name": "DISCORD_TOKEN", "value": token})
    assert r.status_code == 200 and token not in r.text
    env = alice.get(f"/api/projects/{pid}/env").json()
    assert env["variables"][0]["name"] == "DISCORD_TOKEN" and token not in json.dumps(env)
    assert alice.put(f"/api/projects/{pid}/env", json={"name": "PATH", "value": "x"}).status_code == 400
    conv = alice.post("/api/conversations", json={"project_id": pid}).json()
    r = alice.post(f"/api/conversations/{conv['id']}/messages", json={"content": f"my token is {token} fix my bot"})
    assert r.status_code == 400 and "Environment" in r.json()["detail"]
    r = alice.post(f"/api/projects/{pid}/bot-assistant", json={"message": f"use {token}"})
    assert r.status_code == 400
    from app.projects.secrets import redactor, scrub_tokens

    assert token not in scrub_tokens(f"x {token} y")
    assert redactor({"DISCORD_TOKEN": token})(f"login {token}") == "login ••••••"
    assert alice.delete(f"/api/projects/{pid}/env/DISCORD_TOKEN").status_code == 200
    assert alice.get(f"/api/projects/{pid}/env").json()["missing"] == ["DISCORD_TOKEN"]


def test_bot_assistant_proposes_then_needs_confirmation(alice):
    pid = _project(alice, "discord-js")
    r = alice.post(f"/api/projects/{pid}/bot-assistant", json={"message": "Start my bot"}).json()
    assert r["intent"] == "start" and r["needs_env"] == ["DISCORD_TOKEN"]
    alice.put(f"/api/projects/{pid}/env", json={"name": "DISCORD_TOKEN", "value": "abc.def.ghi"})
    r = alice.post(f"/api/projects/{pid}/bot-assistant", json={"message": "Start my bot"}).json()
    assert r["needs_confirm"] is True and "discord.js" in r["reply"]
    # no runner configured: confirming gives an honest error, never a fake "online"
    r = alice.post(f"/api/projects/{pid}/bot-assistant", json={"message": "Start my bot", "confirm": True})
    assert r.status_code == 503
    r = alice.post(f"/api/projects/{pid}/bot-assistant", json={"message": "why is my bot offline?"}).json()
    assert r["intent"] == "diagnose" and "never started" in r["reply"]
    st = alice.get(f"/api/projects/{pid}/runtime/bot").json()
    assert st["detected"]["entry"] == "index.js" and st["job"] is None


# ---------------------------------------------------------------------------------- git
def _bare_remote() -> str:
    d = tempfile.mkdtemp(prefix="hive-remote-")
    subprocess.run(["git", "init", "-q", "--bare", "-b", "main", d], check=True)
    return d


def test_real_git_commit_branch_merge_conflict_and_revert(alice):
    pid = _project(alice)
    assert alice.get(f"/api/projects/{pid}/git/status").json()["initialized"] is False
    st = alice.post(f"/api/projects/{pid}/git/init").json()
    assert st["branch"] == "main" and all(f["untracked"] for f in st["files"])
    st = alice.post(f"/api/projects/{pid}/git/stage", json={"all": True}).json()
    assert all(f["staged"] for f in st["files"])
    c1 = alice.post(f"/api/projects/{pid}/git/commit", json={"message": "Initial commit"}).json()["commit"]
    assert c1["subject"] == "Initial commit" and c1["author"] == "Alice"
    assert alice.get(f"/api/projects/{pid}/git/status").json()["files"] == []
    # edit shows as modified with a real diff
    _write(alice, pid, "main.py", _read(alice, pid, "main.py") + "\nVALUE = 1\n")
    d = alice.get(f"/api/projects/{pid}/git/diff", params={"path": "main.py"}).json()["diff"]
    assert "+VALUE = 1" in d
    alice.post(f"/api/projects/{pid}/git/commit", json={"message": "value 1", "all": True})
    # branch, change the same line, commit
    alice.post(f"/api/projects/{pid}/git/branches", json={"name": "feature/two"})
    _write(alice, pid, "main.py", _read(alice, pid, "main.py").replace("VALUE = 1", "VALUE = 2"))
    _write(alice, pid, "new_feature.py", "print('feature')\n")
    alice.post(f"/api/projects/{pid}/git/commit", json={"message": "value 2", "all": True})
    # checkout main: project files really change back
    st = alice.post(f"/api/projects/{pid}/git/checkout", json={"branch": "main"}).json()
    assert st["branch"] == "main" and "VALUE = 1" in _read(alice, pid, "main.py")
    assert alice.get(f"/api/projects/{pid}/file", params={"path": "new_feature.py"}).status_code == 404
    # conflicting change on main
    _write(alice, pid, "main.py", _read(alice, pid, "main.py").replace("VALUE = 1", "VALUE = 3"))
    alice.post(f"/api/projects/{pid}/git/commit", json={"message": "value 3", "all": True})
    m = alice.post(f"/api/projects/{pid}/git/merge", json={"branch": "feature/two"}).json()
    assert m["merged"] is False and m["conflicts"] == ["main.py"] and m["merging"] is True
    text = _read(alice, pid, "main.py")
    assert "<<<<<<<" in text and "VALUE = 3" in text and "VALUE = 2" in text
    assert alice.post(f"/api/projects/{pid}/git/commit", json={"message": "x"}).status_code == 409
    # resolve, stage, commit the merge
    resolved = "\n".join(l for l in text.splitlines() if not l.startswith(("<<<<<<<", "=======", ">>>>>>>")) and l != "VALUE = 3") + "\n"
    _write(alice, pid, "main.py", resolved)
    alice.post(f"/api/projects/{pid}/git/stage", json={"all": True})
    r = alice.post(f"/api/projects/{pid}/git/commit", json={"message": ""})
    assert r.status_code == 200, r.text
    log = alice.get(f"/api/projects/{pid}/git/log").json()["commits"]
    assert len(log[0]["parents"]) == 2 and alice.get(f"/api/projects/{pid}/file", params={"path": "new_feature.py"}).status_code == 200
    # show + compare + file at ref
    show = alice.get(f"/api/projects/{pid}/git/show/{log[-1]['sha']}").json()
    assert show["commit"]["subject"] == "Initial commit" and show["files"]
    cmp = alice.get(f"/api/projects/{pid}/git/compare", params={"a": log[-1]["sha"], "b": "HEAD"}).json()
    assert "new_feature.py" in cmp["diff"]
    old = alice.get(f"/api/projects/{pid}/git/file", params={"path": "main.py", "ref": log[-1]["sha"]}).json()
    assert old["exists"] and "VALUE" not in old["content"]
    # revert the feature merge's file add via reverting the 'value 2' commit is complex; revert the last simple commit instead
    alice.post(f"/api/projects/{pid}/git/branches", json={"name": "tmp", "checkout": False})
    br = alice.get(f"/api/projects/{pid}/git/branches").json()
    assert {"main", "feature/two", "tmp"} <= {b["name"] for b in br["local"]}
    assert alice.delete(f"/api/projects/{pid}/git/branches/tmp").status_code == 200
    _write(alice, pid, "oops.py", "bad = True\n")
    alice.post(f"/api/projects/{pid}/git/commit", json={"message": "oops", "all": True})
    sha = alice.get(f"/api/projects/{pid}/git/log").json()["commits"][0]["sha"]
    alice.post(f"/api/projects/{pid}/git/revert", json={"sha": sha})
    assert alice.get(f"/api/projects/{pid}/file", params={"path": "oops.py"}).status_code == 404
    # git changes are recorded in file history (revertable) and snapshots were taken before risky ops
    hist = alice.get(f"/api/projects/{pid}/history").json()
    assert any(h["source"] == "git" for h in hist)
    snaps = alice.get(f"/api/projects/{pid}/snapshots").json()["snapshots"]
    assert any(s["reason"] == "before_git" for s in snaps)


def test_git_validation_and_permissions(alice, bob):
    pid = _project(alice)
    alice.post(f"/api/projects/{pid}/git/init")
    assert alice.post(f"/api/projects/{pid}/git/branches", json={"name": "x"}).status_code == 409  # no commits yet
    alice.post(f"/api/projects/{pid}/git/commit", json={"message": "init", "all": True})
    for bad in ["-rf", "a..b", "x y", "--upload-pack=evil", "a@{1}"]:
        assert alice.post(f"/api/projects/{pid}/git/branches", json={"name": bad}).status_code == 400, bad
    assert alice.get(f"/api/projects/{pid}/git/show/--output=/tmp/x").status_code in (400, 404)
    assert alice.put(f"/api/projects/{pid}/git/remote", json={"url": "https://evil.example.com/x.git"}).status_code == 400
    assert alice.put(f"/api/projects/{pid}/git/remote", json={"url": "ext::sh -c touch% /tmp/pwned"}).status_code == 400
    assert alice.put(f"/api/projects/{pid}/file", json={"path": ".git/config", "content": "x"}).status_code == 400
    alice.post(f"/api/projects/{pid}/shares", json={"email": "bob@example.com", "role": "editor"})
    assert bob.post(f"/api/projects/{pid}/git/push", json={"confirm": True}).status_code == 403
    assert bob.put(f"/api/projects/{pid}/git/remote", json={"url": "https://github.com/a/b"}).status_code == 403


def test_git_push_pull_need_confirmation_and_really_sync(alice, bob):
    remote = _bare_remote()
    pid = _project(alice)
    alice.post(f"/api/projects/{pid}/git/init")
    alice.post(f"/api/projects/{pid}/git/commit", json={"message": "first", "all": True})
    assert alice.put(f"/api/projects/{pid}/git/remote", json={"url": f"file://{remote}"}).status_code == 200
    assert alice.post(f"/api/projects/{pid}/git/push", json={}).status_code == 428
    r = alice.post(f"/api/projects/{pid}/git/push", json={"confirm": True})
    assert r.status_code == 200, r.text
    log = subprocess.run(["git", "--git-dir", remote, "log", "--format=%s", "main"], capture_output=True, text=True).stdout
    assert log.strip() == "first"
    # someone else pushes to the remote; pull brings it into the project
    work = tempfile.mkdtemp()
    subprocess.run(["git", "clone", "-q", remote, work], check=True)
    with open(os.path.join(work, "from_remote.txt"), "w") as fh:
        fh.write("hello from github\n")
    subprocess.run(["git", "-C", work, "add", "."], check=True)
    subprocess.run(["git", "-C", work, "-c", "user.name=X", "-c", "user.email=x@x", "commit", "-qm", "remote change"], check=True)
    subprocess.run(["git", "-C", work, "push", "-q"], check=True)
    assert alice.post(f"/api/projects/{pid}/git/pull", json={}).status_code == 428
    r = alice.post(f"/api/projects/{pid}/git/pull", json={"confirm": True})
    assert r.status_code == 200, r.text
    assert _read(alice, pid, "from_remote.txt") == "hello from github\n"
    # import a repository as a new project
    r = bob.post("/api/projects/import/git", json={"url": f"file://{remote}", "name": "Imported"})
    assert r.status_code == 201, r.text
    new = r.json()["project_id"]
    assert _read(bob, new, "from_remote.txt") == "hello from github\n"
    assert bob.get(f"/api/projects/{new}/git/log").json()["commits"][0]["subject"] == "remote change"


# ------------------------------------------------------------------- snapshots / recovery
def test_snapshots_restore_diff_download_and_deleted_recovery(alice):
    pid = _project(alice)
    s = alice.post(f"/api/projects/{pid}/snapshots", json={"label": "v1"}).json()
    original = _read(alice, pid, "main.py")
    _write(alice, pid, "main.py", "print('changed')\n")
    _write(alice, pid, "added.py", "x = 1\n")
    files = alice.get(f"/api/projects/{pid}/snapshots/{s['id']}/diff").json()["files"]
    assert {"path": "main.py", "status": "changed"} in files and {"path": "added.py", "status": "added since"} in files
    one = alice.get(f"/api/projects/{pid}/snapshots/{s['id']}/diff", params={"path": "main.py"}).json()
    assert "+print('changed')" in one["diff"]
    z = alice.get(f"/api/projects/{pid}/snapshots/{s['id']}/download")
    assert z.status_code == 200 and z.content[:2] == b"PK"
    r = alice.post(f"/api/projects/{pid}/snapshots/{s['id']}/restore").json()
    assert r["written"] == 1 and r["deleted"] == 1 and _read(alice, pid, "main.py") == original
    assert any(x["reason"] == "before_restore" for x in alice.get(f"/api/projects/{pid}/snapshots").json()["snapshots"])
    # deleted file recovery
    alice.delete(f"/api/projects/{pid}/file", params={"path": "test_main.py"})
    gone = alice.get(f"/api/projects/{pid}/deleted").json()["files"]
    item = next(f for f in gone if f["path"] == "test_main.py")
    assert alice.post(f"/api/projects/{pid}/deleted/{item['change_id']}/restore").status_code == 200
    assert "def test" in _read(alice, pid, "test_main.py")


# ---------------------------------------------------------------------- deployments
def test_static_deploy_serve_rollback_and_approval(alice, bob, monkeypatch):
    pid = _project(alice, "website", name="My Cool Site")
    assert alice.post(f"/api/projects/{pid}/deploy", json={}).status_code == 428
    r = alice.post(f"/api/projects/{pid}/deploy", json={"confirm": True}).json()
    assert r["deployment"]["status"] == "ready", r["deployment"]["log"]
    slug = r["site"]["slug"]
    assert slug == "my-cool-site"
    page = alice.get(f"/sites/{slug}/")
    assert page.status_code == 200 and "Hello from Hive Code" in page.text
    assert page.headers["content-security-policy"].startswith("sandbox")
    assert alice.get(f"/sites/{slug}/style.css").headers["content-type"].startswith("text/css")
    assert alice.get(f"/sites/{slug}/nope.js").status_code == 404
    # v2
    _write(alice, pid, "index.html", "<h1>Version two</h1>")
    v2 = alice.post(f"/api/projects/{pid}/deploy", json={"confirm": True}).json()
    assert "Version two" in alice.get(f"/sites/{slug}/").text
    v1 = next(d for d in v2["deployments"] if d["version"] == 1)
    assert alice.post(f"/api/projects/{pid}/deployments/{v1['id']}/promote", json={"confirm": True}).status_code == 200
    assert "Hello from Hive Code" in alice.get(f"/sites/{slug}/").text
    # only the owner deploys
    alice.post(f"/api/projects/{pid}/shares", json={"email": "bob@example.com", "role": "editor"})
    assert bob.post(f"/api/projects/{pid}/deploy", json={"confirm": True}).status_code == 403
    assert len(bob.get("/api/deployments").json()["sites"]) == 1
    # a project without index.html fails honestly
    pid2 = _project(alice, "python", name="No site")
    d = alice.post(f"/api/projects/{pid2}/deploy", json={"confirm": True})
    assert d.status_code == 400 or d.json()["deployment"]["status"] == "failed"
    # unpublish
    alice.post(f"/api/projects/{pid}/deploy/unpublish", json={"confirm": True})
    assert alice.get(f"/sites/{slug}/").status_code == 404


def test_custom_domain_verification_needs_txt_and_routing(alice, monkeypatch):
    from app.core.config import get_settings
    from app.deploy import service as dsvc

    pid = _project(alice, "website")
    assert alice.post(f"/api/projects/{pid}/domains", json={"hostname": "www.example.org", "confirm": True}).status_code == 503
    monkeypatch.setattr(get_settings(), "custom_domain_target", "sites.hive.test")
    assert alice.post(f"/api/projects/{pid}/domains", json={"hostname": "www.example.org"}).status_code == 428
    assert alice.post(f"/api/projects/{pid}/domains", json={"hostname": "not a domain", "confirm": True}).status_code == 400
    d = alice.post(f"/api/projects/{pid}/domains", json={"hostname": "https://WWW.Example.org/", "confirm": True}).json()
    assert d["hostname"] == "www.example.org" and d["status"] == "pending" and d["url"] is None
    txt = d["instructions"]["txt"]
    records = {}
    monkeypatch.setattr(dsvc, "_resolve", lambda name, rtype: records.get((name, rtype), []))
    r = alice.post(f"/api/projects/{pid}/domains/{d['id']}/verify").json()
    assert r["status"] == "pending" and not r["txt_ok"]
    records[(txt["name"], "TXT")] = [txt["value"]]
    r = alice.post(f"/api/projects/{pid}/domains/{d['id']}/verify").json()
    assert r["txt_ok"] and not r["routing_ok"] and r["status"] == "pending"  # never "connected" with TXT only
    records[("www.example.org", "CNAME")] = ["sites.hive.test"]
    r = alice.post(f"/api/projects/{pid}/domains/{d['id']}/verify").json()
    assert r["status"] == "verified" and r["url"] == "https://www.example.org/"
    # TLS ask endpoint: only for served hosts (site must be live)
    assert alice.get("/api/domains/tls-allowed", params={"domain": "www.example.org"}).status_code == 404
    alice.post(f"/api/projects/{pid}/deploy", json={"confirm": True})
    assert alice.get("/api/domains/tls-allowed", params={"domain": "www.example.org"}).status_code == 200
    assert alice.get("/api/domains/tls-allowed", params={"domain": "evil.example.com"}).status_code == 404
    # host routing serves the site on the custom domain
    page = alice.get("/", headers={"host": "www.example.org"})
    assert page.status_code == 200 and "Hello from Hive Code" in page.text


# ------------------------------------------------------------------------ agent modes
def _wait(c, run_id, timeout=10):
    deadline = time.time() + timeout
    while time.time() < deadline:
        run = c.get(f"/api/agent/runs/{run_id}").json()
        if run["state"] in {"completed", "failed", "cancelled", "awaiting_approval"}:
            return run
        time.sleep(0.05)
    raise AssertionError(run)


def test_read_only_modes_answer_without_changes_and_viewer_limits(alice, bob):
    use_providers(ScriptedProvider("gemini", [
        json.dumps({"action": "read_file", "path": "main.py"}),
        json.dumps({"action": "done", "notes": "has add"}),
        json.dumps({"summary": "It adds numbers", "answer": "`add()` in main.py returns a + b"}),
    ]))
    pid = _project(alice)
    alice.post(f"/api/projects/{pid}/shares", json={"email": "bob@example.com", "role": "viewer"})
    assert bob.post("/api/agent/runs", json={"project_id": pid, "request": "change things", "mode": "agent"}).status_code == 403
    r = bob.post("/api/agent/runs", json={"project_id": pid, "request": "What does add do?", "mode": "ask"})
    assert r.status_code == 201, r.text
    run = _wait(bob, r.json()["id"])
    assert run["state"] == "completed" and run["mode"] == "ask" and run["writes_allowed"] is False
    assert "a + b" in run["report"]["answer"] and run["proposal"] == []
    assert bob.post(f"/api/agent/runs/{run['id']}/approve", json={"change_ids": ["x"]}).status_code == 409
    # retry creates a linked run
    use_providers(ScriptedProvider("gemini", [json.dumps({"action": "done", "notes": ""}),
                                              json.dumps({"summary": "s", "plan": ["Step one"], "answer": "a"})]))
    r2 = bob.post(f"/api/agent/runs/{run['id']}/retry")
    assert r2.status_code == 201 and r2.json()["parent_run_id"] == run["id"]
    assert bob.post("/api/agent/runs", json={"project_id": pid, "request": "x y z", "mode": "hack"}).status_code == 422


def test_agent_pause_and_resume(alice, monkeypatch):
    from app.agent import workflow

    started = []
    monkeypatch.setattr(workflow, "start_run", lambda run_id: started.append(run_id))
    use_providers(ScriptedProvider("gemini", [json.dumps({"action": "done", "notes": ""}),
                                              json.dumps({"summary": "s", "plan": ["p"], "answer": "planned"})]))
    pid = _project(alice)
    run_id = alice.post("/api/agent/runs", json={"project_id": pid, "request": "Plan a refactor", "mode": "plan"}).json()["id"]
    assert alice.post(f"/api/agent/runs/{run_id}/pause").status_code == 200
    alice.portal.start_task_soon(workflow.AgentWorkflow(started[0]).start)
    time.sleep(1.5)
    run = alice.get(f"/api/agent/runs/{run_id}").json()
    assert run["paused"] is True and run["state"] == "understanding" and run["steps_used"] == 0  # no AI calls while paused
    assert any("Paused" in e["message"] for e in run["events"])
    alice.post(f"/api/agent/runs/{run_id}/resume")
    run = _wait(alice, run_id)
    assert run["state"] == "completed" and run["plan"] == ["p"]


# ------------------------------------------------------------------- search / extensions / admin
def test_global_search_respects_permissions(alice, bob):
    pa = _project(alice, name="Alpha")
    _write(alice, pa, "secret_algo.py", "def zebra_quantum():\n    return 42\n")
    pb = _project(bob, name="Beta")
    _write(bob, pb, "bob_only.py", "zebra_quantum = 'bob'\n")
    alice.get(f"/api/projects/{pa}/index")
    res = alice.get("/api/search", params={"q": "zebra_quantum"}).json()["results"]
    assert {h["project"] for h in res["content"]} == {"Alpha"}
    assert res["symbols"][0]["name"] == "zebra_quantum"
    files = alice.get("/api/search", params={"q": "secret_algo", "types": "files"}).json()["results"]["files"]
    assert files[0]["path"] == "secret_algo.py"
    assert bob.get("/api/search", params={"q": "zebra", "project_id": pa}).status_code == 404
    docs = alice.get("/api/search", params={"q": "discord bot token", "types": "docs"}).json()["results"]["docs"]
    assert docs[0]["title"] == "Discord bots"
    # wildcard characters are literal
    assert alice.get("/api/search", params={"q": "%", "types": "files"}).json()["results"]["files"] == []


def test_extensions_toggle(alice):
    exts = alice.get("/api/extensions").json()
    assert exts["third_party"] is False and all(e["builtin"] and e["publisher"] for e in exts["extensions"])
    assert alice.put("/api/extensions/hive.minimap", json={"enabled": False}).json()["enabled"] is False
    st = {e["id"]: e["enabled"] for e in alice.get("/api/extensions").json()["extensions"]}
    assert st["hive.minimap"] is False
    assert alice.put("/api/extensions/hive.git", json={"enabled": False}).status_code == 409
    assert alice.put("/api/extensions/evil.remote", json={"enabled": True}).status_code == 404


def test_admin_ops_dashboard(alice):
    assert alice.get("/api/admin/ops").status_code == 403
    with TestClient(app) as admin:
        register(admin, "boss@example.com", name="Boss")
        ops = admin.get("/api/admin/ops").json()
        assert "agent" in ops and "storage" in ops and ops["config"]["git_cli"] is True
        assert "encryption_key" in ops["config"] and isinstance(ops["config"]["encryption_key"], bool)


def test_new_templates_are_complete(alice):
    tpls = {t["id"]: t for t in alice.get("/api/templates").json()}
    for tid in ("nextjs", "react-vite", "fastapi", "discord-py", "discord-js", "discord-ts", "roblox", "csharp"):
        assert tid in tpls, tid
    pid = _project(alice, "discord-py")
    p = alice.get(f"/api/projects/{pid}").json()
    assert p["settings"]["bot_entry"] == "bot.py"
    assert "HIVE_BOT_READY" in _read(alice, pid, "bot.py")
    pid = _project(alice, "roblox")
    assert alice.get(f"/api/projects/{pid}").json()["settings"]["test_command"] == "lua tests/run.lua"
