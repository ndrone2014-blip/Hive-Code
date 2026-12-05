"""Hive API Hub: catalog, encrypted keys, tests, project assignment, admin overrides."""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from tests.conftest import register

from app.hub import service


@pytest.fixture
def admin():
    with TestClient(app) as c:
        register(c, "boss@example.com", name="Boss")
        yield c


@pytest.fixture(autouse=True)
def fake_test(monkeypatch):
    calls = []

    async def run_test(entry, secret):
        calls.append((entry.id, secret))
        return (secret != "bad-key-123", "Working." if secret != "bad-key-123" else "The API rejected the key.")

    monkeypatch.setattr(service, "run_test", run_test)
    return calls


def test_catalog_has_honest_labels(alice):
    r = alice.get("/api/hub/apis").json()
    by = {a["id"]: a for a in r["apis"]}
    assert by["newsapi"]["pricing"] == "trial" and "development only" in by["newsapi"]["pricing_note"]
    assert all(a["pricing"] in service.PRICING for a in r["apis"])
    assert "Weather" in r["categories"]


def test_key_saved_encrypted_tested_and_never_returned(alice, fake_test):
    r = alice.post("/api/hub/connections", json={"api_id": "openweathermap", "api_key": "abcdef1234567890SECRET"})
    assert r.status_code == 201, r.text
    c = r.json()
    assert c["last_test_ok"] is True and "SECRET" not in str(c) and c["env_var"] == "OPENWEATHER_API_KEY"
    assert "SECRET" not in alice.get("/api/hub/connections").text
    bad = alice.post("/api/hub/connections", json={"api_id": "openweathermap", "api_key": "bad-key-123"}).json()
    assert bad["last_test_ok"] is False
    assert alice.post("/api/hub/connections", json={"api_id": "open-meteo", "api_key": "whatever123"}).status_code == 400


def test_stripe_accepts_test_keys_only(alice):
    r = alice.post("/api/hub/connections", json={"api_id": "stripe-test", "api_key": "sk_live_1234567890abc"})
    assert r.status_code == 400 and "sk_test_" in r.json()["detail"]


def test_assign_key_to_project_as_env_var(alice, bob):
    pid = alice.post("/api/projects", json={"name": "Weather bot"}).json()["id"]
    cid = alice.post("/api/hub/connections", json={"api_id": "openweathermap", "api_key": "abcdef1234567890"}).json()["id"]
    r = alice.post(f"/api/hub/connections/{cid}/assign", json={"project_id": pid})
    assert r.status_code == 200 and r.json()["projects"][0]["env_var"] == "OPENWEATHER_API_KEY"
    names = [s["name"] for s in alice.get(f"/api/projects/{pid}/env").json()["variables"]]
    assert "OPENWEATHER_API_KEY" in names
    # Bob can't use Alice's key or touch her project.
    assert bob.post(f"/api/hub/connections/{cid}/assign", json={"project_id": pid}).status_code == 404
    assert alice.delete(f"/api/hub/connections/{cid}/assign/{pid}").status_code == 200
    assert "OPENWEATHER_API_KEY" not in [s["name"] for s in alice.get(f"/api/projects/{pid}/env").json()["variables"]]


def test_admin_can_edit_catalog_without_rebuild(admin, alice):
    entry = next(a for a in admin.get("/api/admin/hub/apis").json() if a["id"] == "pokeapi")
    entry.update({"pricing_note": "Edited by admin", "overridden": None})
    entry.pop("overridden")
    assert admin.put("/api/admin/hub/apis/pokeapi", json=entry).status_code == 200
    assert next(a for a in alice.get("/api/hub/apis").json()["apis"] if a["id"] == "pokeapi")["pricing_note"] == "Edited by admin"
    entry["hidden"] = True
    admin.put("/api/admin/hub/apis/pokeapi", json=entry)
    assert "pokeapi" not in [a["id"] for a in alice.get("/api/hub/apis").json()["apis"]]
    assert alice.put("/api/admin/hub/apis/pokeapi", json=entry).status_code == 403
    bad = {**entry, "pricing": "totally-free"}
    assert admin.put("/api/admin/hub/apis/pokeapi", json=bad).status_code == 422
    admin.delete("/api/admin/hub/apis/pokeapi/override")
    assert "pokeapi" in [a["id"] for a in alice.get("/api/hub/apis").json()["apis"]]
