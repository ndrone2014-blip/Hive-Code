"""AI Provider Manager: catalog, preferences, per-project privacy and sensitive-file exclusion."""

from app.providers.catalog import CATALOG, PROVIDER_NAMES
from app.providers.privacy import is_excluded
from tests.conftest import ScriptedProvider, use_providers


def _project(c):
    r = c.post("/api/projects", json={"name": "Demo"})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_catalog_lists_every_provider_with_honest_free_labels(alice):
    provs = alice.get("/api/ai/catalog").json()["providers"]
    assert [p["name"] for p in provs] == list(PROVIDER_NAMES)
    by = {p["name"]: p for p in provs}
    assert by["mistral"]["free_kind"] == "paid"  # Mistral's free mode rejects API calls (402)
    assert by["huggingface"]["free_kind"] == "paid"  # free accounts get no monthly credits
    assert by["cohere"]["free_kind"] == "trial"
    assert all(p["verified"] and p["docs_url"].startswith("https://") for p in provs if p["name"] != "ollama")


def test_preferences_reorder_and_disable(alice):
    a, b = ScriptedProvider("gemini", ["from gemini"]), ScriptedProvider("groq", ["from groq"])
    use_providers(a, b)
    r = alice.put("/api/ai/preferences", json={"order": ["groq", "gemini"], "disabled": ["gemini"], "models": {"groq": "openai/gpt-oss-20b"}})
    assert r.status_code == 200, r.text
    assert r.json()["effective_order"][:2] == ["groq", "gemini"]
    assert alice.put("/api/ai/preferences", json={"order": ["nope"]}).status_code == 400
    assert alice.put("/api/ai/preferences", json={"models": {"groq": "bad model; rm -rf"}}).status_code == 400
    out = alice.post("/api/ai/tools/run", json={"tool": "explain", "input": "x = 1"}).json()
    assert out["provider"] == "groq"


def test_project_ai_policy_blocks_and_limits_providers(alice, bob):
    use_providers(ScriptedProvider("gemini", ["g"] * 5), ScriptedProvider("groq", ["q"] * 5))
    pid = _project(alice)
    assert alice.get(f"/api/projects/{pid}/ai-policy").json()["enabled"] is True
    assert bob.put(f"/api/projects/{pid}/ai-policy", json={"enabled": False}).status_code in (403, 404)
    r = alice.put(f"/api/projects/{pid}/ai-policy", json={"enabled": True, "providers": ["groq"], "exclude": ["private/"]})
    assert r.status_code == 200 and r.json()["providers"] == ["groq"]
    out = alice.post("/api/ai/tools/run", json={"tool": "explain", "input": "hi", "project_id": pid}).json()
    assert out["provider"] == "groq"
    alice.put(f"/api/projects/{pid}/ai-policy", json={"enabled": False})
    r = alice.post("/api/ai/tools/run", json={"tool": "explain", "input": "hi", "project_id": pid})
    assert r.status_code == 403 and "turned off" in r.json()["detail"]


def test_sensitive_files_never_reach_the_ai(alice):
    p = ScriptedProvider("gemini", ["ok"] * 3)
    use_providers(p)
    pid = _project(alice)
    alice.post(f"/api/projects/{pid}/files", json={"path": ".env", "content": "TOKEN_SECRET_MARKER=abc\n"})
    alice.post(f"/api/projects/{pid}/files", json={"path": "notes/private.txt", "content": "PRIVATE_MARKER token\n"})
    alice.put(f"/api/projects/{pid}/ai-policy", json={"enabled": True, "exclude": ["notes/"]})
    r = alice.post("/api/ai/tools/run", json={"tool": "explain", "input": "token secret private marker", "project_id": pid})
    assert r.status_code == 200, r.text
    sent = " ".join(m["content"] for call in p.calls for m in call)
    assert "TOKEN_SECRET_MARKER" not in sent and "PRIVATE_MARKER" not in sent


def test_is_excluded_patterns():
    assert is_excluded(None, ".env") and is_excluded(None, "config/.env.local") and is_excluded(None, "keys/server.pem")
    assert is_excluded(None, "id_rsa") and not is_excluded(None, "src/main.py") and not is_excluded(None, "environment.py")


def test_cloudflare_needs_account_id(alice):
    r = alice.post("/api/ai/credentials", json={"provider": "cloudflare", "api_key": "x" * 40})
    assert r.status_code == 400 and "account ID" in r.json()["detail"]


def test_models_endpoint_uses_catalog_when_provider_has_no_list(alice):
    use_providers(ScriptedProvider("cohere", ["x"]))
    r = alice.get("/api/ai/providers/cohere/models").json()
    assert r["source"] == "catalog" and CATALOG["cohere"].model in r["models"]
    assert alice.get("/api/ai/providers/nope/models").status_code == 404
