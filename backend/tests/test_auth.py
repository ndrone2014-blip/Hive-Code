from app.core.config import get_settings
from tests.conftest import csrf, register


def test_register_login_logout(client):
    user = register(client)
    assert user["email"] == "alice@example.com"
    assert client.get("/api/auth/me").json()["user"]["email"] == "alice@example.com"
    assert client.post("/api/auth/logout").status_code == 200
    assert client.get("/api/auth/me").json()["user"] is None
    r = client.post("/api/auth/login", json={"email": "ALICE@example.com", "password": "Sup3rSecret!"})
    assert r.status_code == 200
    assert client.get("/api/auth/me").json()["user"]["name"] == "Alice"


def test_password_is_hashed_with_argon2id(client):
    register(client)
    from app.database.session import SessionLocal
    from app.models import User

    with SessionLocal() as db:
        u = db.query(User).first()
        assert u.password_hash.startswith("$argon2id$")
        assert "Sup3rSecret!" not in u.password_hash


def test_weak_password_rejected(client):
    r = client.post("/api/auth/register", json={"email": "x@example.com", "password": "short"})
    assert r.status_code == 422
    r = client.post("/api/auth/register", json={"email": "x@example.com", "password": "alllowercase123"})
    assert r.status_code == 422


def test_duplicate_registration(client):
    register(client)
    r = client.post("/api/auth/register", json={"email": "alice@example.com", "password": "Sup3rSecret!"})
    assert r.status_code == 409


def test_wrong_password_and_lockout(client):
    register(client)
    client.post("/api/auth/logout")
    for _ in range(5):
        assert client.post("/api/auth/login", json={"email": "alice@example.com", "password": "Wrong1234X"}).status_code == 401
    # Locked now, even with the right password (credential stuffing protection)
    r = client.post("/api/auth/login", json={"email": "alice@example.com", "password": "Sup3rSecret!"})
    assert r.status_code == 429


def test_unknown_email_same_error(client):
    r = client.post("/api/auth/login", json={"email": "nobody@example.com", "password": "Whatever123"})
    assert r.status_code == 401
    assert r.json()["detail"] == "Incorrect email or password."


def test_ip_rate_limit(client):
    codes = [client.post("/api/auth/login", json={"email": f"u{i}@example.com", "password": "Whatever123"}).status_code for i in range(25)]
    assert 429 in codes


def test_csrf_required_for_mutations(client):
    register(client)
    client.headers.pop("X-CSRF-Token")
    r = client.post("/api/projects", json={"name": "P"})
    assert r.status_code == 403
    r = client.post("/api/projects", json={"name": "P"}, headers={"X-CSRF-Token": "forged"})
    assert r.status_code == 403
    r = client.post("/api/projects", json={"name": "P"}, headers=csrf(client))
    assert r.status_code == 201


def test_email_verification_flow(client, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "email_verification_required", True)
    sent = {}
    monkeypatch.setattr("app.auth.routes.send_verification", lambda to, token: sent.update(token=token))
    user = register(client, "v@example.com")
    assert user["email_verified"] is False
    # Unverified users can't use AI
    r = client.post("/api/ai/tools/run", json={"tool": "explain", "input": "print(1)"})
    assert r.status_code == 403
    assert client.post("/api/auth/verify-email", json={"token": "x" * 30}).status_code == 400
    assert client.post("/api/auth/verify-email", json={"token": sent["token"]}).status_code == 200
    assert client.get("/api/auth/me").json()["user"]["email_verified"] is True
    # Tokens are single use
    assert client.post("/api/auth/verify-email", json={"token": sent["token"]}).status_code == 400


def test_password_reset_flow(client, monkeypatch):
    sent = {}
    monkeypatch.setattr("app.auth.routes.send_password_reset", lambda to, token: sent.update(token=token))
    register(client)
    assert client.post("/api/auth/forgot-password", json={"email": "alice@example.com"}).json() == {"ok": True}
    # Unknown emails get the same answer
    assert client.post("/api/auth/forgot-password", json={"email": "nope@example.com"}).json() == {"ok": True}
    r = client.post("/api/auth/reset-password", json={"token": sent["token"], "password": "N3wPassword!"})
    assert r.status_code == 200
    # Old session revoked
    assert client.get("/api/auth/me").json()["user"] is None
    assert client.post("/api/auth/login", json={"email": "alice@example.com", "password": "N3wPassword!"}).status_code == 200
    assert client.post("/api/auth/reset-password", json={"token": sent["token"], "password": "An0therPass!"}).status_code == 400


def test_sessions_list_and_revoke(client):
    register(client)
    sessions = client.get("/api/auth/sessions").json()
    assert len(sessions) == 1 and sessions[0]["current"]
    assert client.delete(f"/api/auth/sessions/{sessions[0]['id']}").status_code == 200
    assert client.get("/api/auth/me").json()["user"] is None


def test_onboarding_sets_skill_level(client):
    register(client)
    r = client.post("/api/auth/onboarding", json={"score": 85, "answers": {"q1": "a"}, "goals": ["games"], "languages": ["python"]})
    assert r.status_code == 200
    assert r.json()["skill_level"] == "advanced"
    me = client.get("/api/auth/me").json()["user"]
    assert me["onboarding"]["goals"] == ["games"]


def test_cannot_escalate_role_via_profile(client):
    register(client)
    client.patch("/api/auth/profile", json={"name": "Hacker", "preferences": {"role": "admin"}})
    r = client.post("/api/auth/register", json={"email": "z@example.com", "password": "Sup3rSecret!", "role": "admin"})
    assert r.status_code == 201
    assert r.json()["user"]["role"] == "user"
    assert client.get("/api/admin/stats").status_code == 403


def test_google_not_configured_gives_clear_error(client):
    r = client.get("/api/auth/google/start", follow_redirects=False)
    assert r.status_code == 503
    assert "not configured" in r.json()["detail"]


def test_google_callback_rejects_bad_state(client):
    r = client.get("/api/auth/google/callback?code=abc&state=forged", follow_redirects=False)
    assert r.status_code == 302
    assert "/login?error=" in r.headers["location"]


def test_delete_account(client):
    register(client)
    client.post("/api/projects", json={"name": "P"})
    assert client.delete("/api/auth/account").status_code == 200
    assert client.post("/api/auth/login", json={"email": "alice@example.com", "password": "Sup3rSecret!"}).status_code == 401
