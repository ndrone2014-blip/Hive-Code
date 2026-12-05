"""Two-factor sign-in and usernames."""

import time

from fastapi.testclient import TestClient

from app.auth import totp
from app.main import app
from tests.conftest import csrf, register


def test_totp_matches_rfc6238_vector():
    # RFC 6238 SHA-1 test secret "12345678901234567890", T=59 -> 94287082 (8 digits); 6 digits -> 287082
    import base64

    secret = base64.b32encode(b"12345678901234567890").decode()
    assert totp._code(secret, 59 // 30) == "287082"
    assert totp.verify(secret, "287082", at=59) == 1
    assert totp.verify(secret, "287082", last_step=1, at=59) is None  # no reuse


def test_enable_login_with_code_and_recovery_then_disable():
    with TestClient(app) as c:
        register(c, "tf@example.com")
        assert c.post("/api/auth/2fa/setup", json={"password": "wrong"}).status_code == 403
        secret = c.post("/api/auth/2fa/setup", json={"password": "Sup3rSecret!"}).json()["secret"]
        assert c.post("/api/auth/2fa/enable", json={"code": "000000"}).status_code == 400
        codes = c.post("/api/auth/2fa/enable", json={"code": totp._code(secret, totp.now_step())}).json()["recovery_codes"]
        assert len(codes) == 10 and c.get("/api/auth/me").json()["user"]["totp_enabled"]
        c.post("/api/auth/logout")

    with TestClient(app) as c:
        r = c.post("/api/auth/login", json={"email": "tf@example.com", "password": "Sup3rSecret!"})
        assert r.json() == {"totp_required": True}
        assert c.get("/api/auth/me").json().get("user") is None
        assert c.post("/api/auth/2fa/verify", json={"code": "123456"}).status_code == 401
        assert c.post("/api/auth/2fa/verify", json={"code": codes[0]}).status_code == 200
        assert c.get("/api/auth/me").json()["user"]["email"] == "tf@example.com"
        c.post("/api/auth/logout")

    with TestClient(app) as c:
        c.post("/api/auth/login", json={"email": "tf@example.com", "password": "Sup3rSecret!"})
        assert c.post("/api/auth/2fa/verify", json={"code": codes[0]}).status_code == 401  # recovery codes work once
        nxt = totp._code(secret, totp.now_step() + 1)  # a code the previous step didn't use
        assert c.post("/api/auth/2fa/verify", json={"code": nxt}).status_code == 200
        c.headers.update(csrf(c))
        assert c.post("/api/auth/2fa/disable", json={"code": codes[1], "password": "Sup3rSecret!"}).status_code == 200
        assert c.get("/api/auth/me").json()["user"]["totp_enabled"] is False


def test_usernames(alice, bob):
    assert alice.put("/api/auth/username", json={"username": "Alice_Dev"}).json()["user"]["username"] == "alice_dev"
    assert bob.put("/api/auth/username", json={"username": "alice_dev"}).status_code == 400
    assert bob.get("/api/auth/username-available", params={"u": "admin"}).json()["available"] is False
    assert bob.get("/api/auth/username-available", params={"u": "a"}).json()["available"] is False
    assert bob.get("/api/auth/username-available", params={"u": "bobby"}).json()["available"] is True
