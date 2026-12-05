import json

from app.database.session import SessionLocal
from app.models import UserCredential
from app.providers.base import StreamEvent
from tests.conftest import ScriptedProvider, use_providers


def _sse_events(text: str):
    out = []
    for block in text.strip().split("\n\n"):
        lines = [ln for ln in block.split("\n") if not ln.startswith(":")]  # SSE comments (keep-alives)
        if not lines:
            continue
        ev = lines[0].removeprefix("event: ")
        data = json.loads(lines[1].removeprefix("data: "))
        out.append((ev, data))
    return out


def test_no_provider_gives_setup_message(alice):
    conv = alice.post("/api/conversations", json={}).json()["id"]
    r = alice.post(f"/api/conversations/{conv}/messages", json={"content": "hi"})
    assert r.status_code == 503
    assert "No AI provider is set up" in r.json()["detail"]


def test_chat_streams_and_saves_history(alice):
    p = ScriptedProvider("gemini", ["Here is code:\n```python\nprint('hi')\n```"])
    use_providers(p)
    conv = alice.post("/api/conversations", json={}).json()["id"]
    r = alice.post(f"/api/conversations/{conv}/messages", json={"content": "write hello world"})
    assert r.status_code == 200
    events = _sse_events(r.text)
    assert events[0][0] == "meta" and events[0][1]["provider"] == "gemini"
    assert "".join(d["text"] for e, d in events if e == "delta").startswith("Here is code")
    assert events[-1][0] == "done"
    c = alice.get(f"/api/conversations/{conv}").json()
    assert [m["role"] for m in c["messages"]] == ["user", "assistant"]
    assert c["title"] == "write hello world"
    # system prompt includes skill-level guidance and security rules
    assert "Security rules" in p.calls[0][0]["content"]


def test_regenerate_and_rename_delete(alice):
    use_providers(ScriptedProvider("groq", ["first", "second"]))
    conv = alice.post("/api/conversations", json={}).json()["id"]
    alice.post(f"/api/conversations/{conv}/messages", json={"content": "hello"})
    alice.post(f"/api/conversations/{conv}/messages", json={"regenerate": True})
    msgs = alice.get(f"/api/conversations/{conv}").json()["messages"]
    assert [m["content"] for m in msgs] == ["hello", "second"]
    assert alice.patch(f"/api/conversations/{conv}", json={"title": "Renamed"}).json()["title"] == "Renamed"
    assert alice.delete(f"/api/conversations/{conv}").status_code == 200
    assert alice.get(f"/api/conversations/{conv}").status_code == 404


def test_provider_fallback(alice):
    bad = ScriptedProvider("gemini", fail_with=429)
    good = ScriptedProvider("groq", ["from groq"])
    use_providers(bad, good)
    r = alice.post("/api/ai/tools/run", json={"tool": "explain", "input": "x = 1"})
    assert r.status_code == 200
    assert r.json()["provider"] == "groq"
    conv = alice.post("/api/conversations", json={}).json()["id"]
    good.replies = ["streamed from groq"]
    events = _sse_events(alice.post(f"/api/conversations/{conv}/messages", json={"content": "hi"}).text)
    assert events[0][1]["provider"] == "groq"


def test_slow_provider_falls_back_and_stream_starts_at_once(alice, monkeypatch):
    """A provider that doesn't start answering in time is skipped; the response itself starts at once
    (keep-alive comments) so proxies with a first-byte limit (Netlify edge: 40 s) don't cut it off."""
    import asyncio

    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "ai_first_token_seconds", 0.2)

    class SlowProvider(ScriptedProvider):
        async def stream(self, messages, model=None, max_tokens=2048, temperature=0.3):
            await asyncio.sleep(5)
            yield StreamEvent("delta", text="too late")

    use_providers(SlowProvider("gemini"), ScriptedProvider("groq", ["fast answer"]))
    conv = alice.post("/api/conversations", json={}).json()["id"]
    r = alice.post(f"/api/conversations/{conv}/messages", json={"content": "hi"})
    assert r.status_code == 200
    assert r.text.startswith(": connected")
    events = _sse_events(r.text)
    assert events[0] == ("meta", events[0][1]) and events[0][1]["provider"] == "groq"
    assert "".join(d["text"] for e, d in events if e == "delta") == "fast answer"


def test_stream_reports_error_when_every_provider_fails(alice):
    use_providers(ScriptedProvider("gemini", fail_with=503))
    conv = alice.post("/api/conversations", json={}).json()["id"]
    r = alice.post(f"/api/conversations/{conv}/messages", json={"content": "hi", "provider": "gemini"})
    assert r.status_code == 200
    events = _sse_events(r.text)
    assert events[0][0] == "error" and "Try another provider" in events[0][1]["message"]
    assert events[-1][0] == "done"
    msgs = alice.get(f"/api/conversations/{conv}").json()["messages"]
    assert msgs[-1]["role"] == "assistant" and msgs[-1]["error"]


def test_all_providers_fail(alice):
    use_providers(ScriptedProvider("gemini", fail_with=401), ScriptedProvider("groq", fail_with=503))
    r = alice.post("/api/ai/tools/run", json={"tool": "explain", "input": "x = 1"})
    assert r.status_code == 502
    assert "rejected the API key" in r.json()["detail"]


def test_explicit_provider_selection(alice):
    use_providers(ScriptedProvider("gemini", ["g"]), ScriptedProvider("groq", ["q"]))
    r = alice.post("/api/ai/tools/run", json={"tool": "explain", "input": "x", "provider": "groq"})
    assert r.json()["provider"] == "groq"
    r = alice.post("/api/ai/tools/run", json={"tool": "explain", "input": "x", "provider": "ollama"})
    assert r.status_code == 400


def test_usage_limits_enforced(alice):
    from app.services import usage

    with SessionLocal() as db:
        usage.set_limits(db, {"daily_ai_requests": 2})
    use_providers(ScriptedProvider("gemini", ["a", "b", "c"]))
    for _ in range(2):
        assert alice.post("/api/ai/tools/run", json={"tool": "explain", "input": "x"}).status_code == 200
    r = alice.post("/api/ai/tools/run", json={"tool": "explain", "input": "x"})
    assert r.status_code == 429
    assert "Usage limit reached" in r.json()["detail"]
    u = alice.get("/api/usage").json()
    assert u["today"]["ai_requests"] == 2 and u["month"]["tokens_in"] == 20


def test_user_api_key_encrypted_and_never_returned(alice, monkeypatch):
    async def fake_health(self):
        return {"ok": True, "models": []}

    monkeypatch.setattr("app.providers.base.Provider.health", fake_health)
    key = "gsk_THIS_IS_A_SECRET_KEY_123456"
    r = alice.post("/api/ai/credentials", json={"provider": "groq", "api_key": key})
    assert r.status_code == 200
    assert key not in r.text
    listing = alice.get("/api/ai/credentials").text
    assert key not in listing and "3456" in listing  # masked hint only
    with SessionLocal() as db:
        row = db.query(UserCredential).one()
        assert key not in row.secret_enc and row.secret_enc.startswith("v1.")
    provs = alice.get("/api/ai/providers").json()["providers"]
    groq = next(p for p in provs if p["name"] == "groq")
    assert groq["configured"] and groq["source"] == "user"
    assert key not in json.dumps(provs)
    assert alice.delete("/api/ai/credentials/groq").status_code == 200


def test_user_keys_are_isolated(alice, bob, monkeypatch):
    async def fake_health(self):
        return {"ok": True}

    monkeypatch.setattr("app.providers.base.Provider.health", fake_health)
    alice.post("/api/ai/credentials", json={"provider": "groq", "api_key": "gsk_alice_secret_000000"})
    assert next(p for p in bob.get("/api/ai/providers").json()["providers"] if p["name"] == "groq")["configured"] is False


def test_inline_completion_cleans_output(alice):
    use_providers(ScriptedProvider("groq", ["```python\n    return a + b\n```"]))
    r = alice.post("/api/ai/complete", json={"language": "python", "prefix": "def add(a, b):\n", "suffix": ""})
    assert r.status_code == 200
    assert r.json()["completion"] == "    return a + b"


def test_ai_guard_parses_diagnostics(alice):
    use_providers(ScriptedProvider("gemini", ['{"diagnostics":[{"line":2,"severity":"error","message":"x is undefined","fix":"define x"},{"line":999,"severity":"bogus","message":"m"}]}']))
    r = alice.post("/api/ai/guard", json={"language": "python", "code": "a = 1\nprint(x)\n"})
    d = r.json()["diagnostics"]
    assert d[0]["line"] == 2 and d[0]["severity"] == "error"
    assert d[1]["line"] == 3 and d[1]["severity"] == "warning"  # clamped + sanitised


def test_quick_fix(alice):
    use_providers(ScriptedProvider("gemini", ['{"explanation":"x was never defined","fixed_code":"x = 1\\nprint(x)\\n"}']))
    r = alice.post("/api/ai/quick-fix", json={"message": "undefined name x", "code": "print(x)", "language": "python", "line": 1})
    assert r.json()["fixed_code"] == "x = 1\nprint(x)\n"


def test_lint_python(alice):
    r = alice.post("/api/lint", json={"language": "python", "code": "import os\ndef f(:\n  pass"})
    d = r.json()["diagnostics"]
    assert d[0]["severity"] == "error" and "SyntaxError" in d[0]["message"]
    r = alice.post("/api/lint", json={"language": "python", "code": "import os\nprint(undefined_thing)\nwhile True:\n    pass\n"})
    msgs = [x["message"] for x in r.json()["diagnostics"]]
    assert any("undefined name" in m for m in msgs)
    assert any("imported but unused" in m for m in msgs)
    assert any("forever" in m for m in msgs)


def test_lint_brackets_and_json(alice):
    d = alice.post("/api/lint", json={"language": "java", "code": "class A {\n  void f() {\n    int x = (1 + 2;\n  }\n}"}).json()["diagnostics"]
    assert d and d[0]["severity"] == "error"
    d = alice.post("/api/lint", json={"language": "json", "code": '{"a": 1,}'}).json()["diagnostics"]
    assert d[0]["source"] == "json"
    d = alice.post("/api/lint", json={"language": "lua", "code": "function f()\n  if x then\n    print(1)\n  end\n"}).json()["diagnostics"]
    assert any("Missing `end`" in x["message"] for x in d)
    assert alice.post("/api/lint", json={"language": "lua", "code": "local s = \"(\" -- (\nprint(s)"}).json()["diagnostics"] == []


def test_ai_tool_with_project_context(alice):
    p = ScriptedProvider("gemini", ["analysis"])
    use_providers(p)
    pid = alice.post("/api/projects", json={"name": "Demo", "template": "python"}).json()["id"]
    r = alice.post("/api/ai/tools/run", json={"tool": "analyze", "project_id": pid})
    assert r.status_code == 200
    assert "main.py" in p.calls[0][1]["content"]
