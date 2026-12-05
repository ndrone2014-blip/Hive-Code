"""Integrations: a connection is only saved after the service accepts the token."""

import pytest

from app.integrations import connectors
from app.integrations.connectors import ConnectorError


@pytest.fixture(autouse=True)
def fake_checks(monkeypatch):
    async def ok(v):
        if v["token"] == "bad-token-123":
            raise ConnectorError("The service rejected the token.")
        return "octocat"

    for cid in ("github", "netlify"):
        monkeypatch.setitem(connectors.CONNECTORS, cid, connectors.CONNECTORS[cid].__class__(
            **{**connectors.CONNECTORS[cid].__dict__, "check": ok}))


def test_list_and_connect_flow(alice):
    cons = {c["id"]: c for c in alice.get("/api/connectors").json()["connectors"]}
    assert {"github", "gitlab", "bitbucket", "vercel", "netlify", "cloudflare", "supabase", "firebase", "neon", "discord",
            "slack", "gmail", "figma", "notion", "linear", "trello", "sentry", "grafana", "datadog"} <= set(cons)
    assert cons["gmail"]["available"] is False and "Blocked by external configuration" in cons["gmail"]["status_note"]
    r = alice.post("/api/connectors/github", json={"values": {"token": "bad-token-123"}})
    assert r.status_code == 400 and "rejected" in r.json()["detail"]
    assert alice.get("/api/connectors").json()["connectors"][0]["connection"] is None
    r = alice.post("/api/connectors/github", json={"values": {"token": "ghp_realLookingTokenSECRET"}})
    assert r.status_code == 200 and r.json()["connection"]["account"] == "octocat"
    assert "SECRET" not in alice.get("/api/connectors").text
    assert alice.post("/api/connectors/firebase", json={"values": {}}).status_code == 400
    assert alice.delete("/api/connectors/github").status_code == 200


@pytest.mark.parametrize("url", ["http://example.com", "https://127.0.0.1", "https://localhost", "https://10.0.0.5", "https://user@x.com"])
def test_grafana_url_must_be_public_https(url):
    import asyncio

    with pytest.raises(ConnectorError):
        asyncio.run(connectors._public_https_base(url))
