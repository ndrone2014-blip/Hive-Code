"""Bots, previews and builds against a REAL runner + Docker (scripts/test-sandbox.sh starts one).

Skipped unless HIVE_TEST_RUNNER_URL / HIVE_TEST_RUNNER_TOKEN are set.
"""

from __future__ import annotations

import os
import time

import pytest

pytestmark = pytest.mark.skipif(not os.environ.get("HIVE_TEST_RUNNER_URL"), reason="sandbox runner not running")

FAKE_BOT = """# discord bot stand-in for tests: behaves like discord.py's on_ready without contacting Discord
import os, sys, time
token = os.environ["DISCORD_TOKEN"]
print("connecting with token", token, flush=True)
print("HIVE_BOT_READY Logged in as TestBot#0001", flush=True)
while True:
    time.sleep(1)
"""

CRASH_BOT = """# discord bot that crashes
import os
raise SystemExit("discord.errors.LoginFailure: Improper token has been passed.")
"""


@pytest.fixture
def runner(monkeypatch):
    from app.core.config import get_settings

    s = get_settings()
    monkeypatch.setattr(s, "execution_runner_url", os.environ["HIVE_TEST_RUNNER_URL"])
    monkeypatch.setattr(s, "execution_runner_token", os.environ["HIVE_TEST_RUNNER_TOKEN"])


def _poll(c, pid, kind, want, timeout=90):
    deadline = time.time() + timeout
    st = None
    while time.time() < deadline:
        st = c.get(f"/api/projects/{pid}/runtime/{kind}").json()
        if st["job"] and st["job"]["status"] in want:
            return st
        time.sleep(1)
    raise AssertionError(st)


def test_bot_lifecycle_online_only_after_ready_and_token_masked(alice, runner):
    pid = alice.post("/api/projects", json={"name": "Bot", "template": "blank"}).json()["id"]
    alice.post(f"/api/projects/{pid}/files", json={"path": "bot.py", "content": FAKE_BOT})
    token = "test-token-value-1234567890"
    alice.put(f"/api/projects/{pid}/env", json={"name": "DISCORD_TOKEN", "value": token})
    r = alice.post(f"/api/projects/{pid}/runtime/bot/start")
    assert r.status_code == 200, r.text
    assert r.json()["job"]["status"] == "starting"
    st = _poll(alice, pid, "bot", {"online", "crashed", "error"})
    assert st["job"]["status"] == "online", st
    logs = alice.get(f"/api/projects/{pid}/runtime/bot/logs").json()["logs"]
    assert "HIVE_BOT_READY" in logs and token not in logs and "••••••" in logs
    stats = alice.get(f"/api/projects/{pid}/runtime/bot/stats").json()
    assert stats["available"] is True
    r = alice.post(f"/api/projects/{pid}/bot-assistant", json={"message": "restart my bot", "confirm": True}).json()
    assert r["intent"] == "restart" and r["job"]["status"] == "starting"
    _poll(alice, pid, "bot", {"online"})
    assert alice.post(f"/api/projects/{pid}/runtime/bot/stop").json()["job"]["status"] == "stopped"


def test_crashing_bot_is_reported_with_a_hint(alice, runner):
    pid = alice.post("/api/projects", json={"name": "Crash", "template": "blank"}).json()["id"]
    alice.post(f"/api/projects/{pid}/files", json={"path": "bot.py", "content": CRASH_BOT})
    alice.put(f"/api/projects/{pid}/env", json={"name": "DISCORD_TOKEN", "value": "bad-token-xyz"})
    alice.post(f"/api/projects/{pid}/runtime/bot/start")
    st = _poll(alice, pid, "bot", {"crashed", "error", "restarting"})
    assert st["job"]["status"] != "online"
    st = _poll(alice, pid, "bot", {"crashed"}, timeout=120)
    assert "token" in (st["job"]["hint"] or "").lower()
    alice.post(f"/api/projects/{pid}/runtime/bot/stop")


def test_static_preview_is_proxied_with_sandbox(alice, runner):
    pid = alice.post("/api/projects", json={"name": "Site", "template": "website"}).json()["id"]
    r = alice.post(f"/api/projects/{pid}/runtime/preview/start")
    assert r.status_code == 200, r.text
    st = _poll(alice, pid, "preview", {"online", "crashed", "error"}, timeout=60)
    assert st["job"]["status"] == "online", st
    url = st["job"]["url"]
    page = alice.get(url)
    assert page.status_code == 200 and "Hello from Hive Code" in page.text
    assert page.headers["content-security-policy"].startswith("sandbox")
    css = alice.get(url + "style.css")
    assert css.status_code == 200 and "box-sizing" in css.text
    assert alice.get(url.replace("/api/preview/", "/api/preview/").rsplit("/", 2)[0] + "/badtoken/").status_code == 404
    alice.post(f"/api/projects/{pid}/runtime/preview/stop")
    assert alice.get(url).status_code == 404


def test_build_then_deploy_uses_the_runner(alice, runner):
    pid = alice.post("/api/projects", json={"name": "Built", "template": "website"}).json()["id"]
    alice.patch(f"/api/projects/{pid}", json={"settings": {"build_command": "mkdir -p dist && sed 's/Hello/Built/' index.html > dist/index.html && echo build-ok",
                                                           "output_dir": "dist"}})
    r = alice.post(f"/api/projects/{pid}/deploy", json={"confirm": True}).json()
    assert r["deployment"]["status"] == "ready", r["deployment"]["log"]
    assert "build-ok" in r["deployment"]["log"]
    assert "Built from Hive Code" in alice.get(f"/sites/{r['site']['slug']}/").text
    alice.patch(f"/api/projects/{pid}", json={"settings": {"build_command": "exit 3", "output_dir": "dist"}})
    r = alice.post(f"/api/projects/{pid}/deploy", json={"confirm": True}).json()
    assert r["deployment"]["status"] == "failed" and "exit code 3" in r["deployment"]["log"]
