"""Plans (billing off), notification preferences and project AI memory."""

from tests.conftest import ScriptedProvider, use_providers


def test_plans_billing_is_off(alice):
    r = alice.get("/api/plans").json()
    assert r["billing_enabled"] is False and r["current"] == "free"
    by = {p["id"]: p for p in r["plans"]}
    assert by["free"]["available"] and not by["pro"]["available"] and by["pro"]["price"] == "Coming soon"
    assert alice.post("/api/plans/pro/checkout").status_code == 503
    assert alice.post("/api/plans/waitlist", json={"plan_id": "pro"}).json()["waitlist"] == ["pro"]
    assert alice.post("/api/plans/waitlist", json={"plan_id": "pro", "join": False}).json()["waitlist"] == []


def test_notification_preferences_mute_groups(alice):
    groups = {g["id"]: g["enabled"] for g in alice.get("/api/notifications/preferences").json()["groups"]}
    assert all(groups.values())
    alice.post("/api/projects", json={"name": "Loud"})
    n1 = len(alice.get("/api/notifications").json())
    alice.put("/api/notifications/preferences", json={"projects": False})
    alice.post("/api/projects", json={"name": "Muted"})
    assert len(alice.get("/api/notifications").json()) == n1 and n1 >= 1


def test_project_memory_crud_reaches_ai_and_refuses_secrets(alice, bob):
    p = ScriptedProvider("gemini", ["ok"])
    use_providers(p)
    pid = alice.post("/api/projects", json={"name": "Mem"}).json()["id"]
    r = alice.post(f"/api/projects/{pid}/memory", json={"kind": "convention", "content": "Use tabs, never spaces. MEMORY_MARKER"})
    assert r.status_code == 201
    mid = r.json()["id"]
    bad = alice.post(f"/api/projects/{pid}/memory", json={"content": "key is sk-proj-abcdefghijklmnopqrstuvwxyz1234567890"})
    assert bad.status_code == 400
    assert bob.get(f"/api/projects/{pid}/memory").status_code in (403, 404)
    alice.post("/api/ai/tools/run", json={"tool": "explain", "input": "hi", "project_id": pid})
    assert "MEMORY_MARKER" in " ".join(m["content"] for m in p.calls[0])
    assert alice.put(f"/api/projects/{pid}/memory/{mid}", json={"kind": "decision", "content": "Edited"}).json()["content"] == "Edited"
    assert alice.delete(f"/api/projects/{pid}/memory/{mid}").status_code == 200
    assert alice.get(f"/api/projects/{pid}/memory").json() == []
