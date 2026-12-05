from __future__ import annotations

import base64
import os
import tempfile

_tmp = tempfile.mkdtemp(prefix="hive-test-")
os.environ.update(
    {
        "ENVIRONMENT": "test",
        "DATABASE_URL": os.environ.get("HIVE_TEST_DATABASE_URL", f"sqlite:///{_tmp}/test.db"),
        "STORAGE_DIR": f"{_tmp}/storage",
        "ENCRYPTION_KEY": base64.urlsafe_b64encode(os.urandom(32)).decode(),
        "SECRET_KEY": "test-secret-key-that-is-long-enough-1234567890",
        "EMAIL_VERIFICATION_REQUIRED": "false",
        "ADMIN_EMAILS": "boss@example.com",
        "GEMINI_API_KEY": "",
        "GROQ_API_KEY": "",
        "OPENROUTER_API_KEY": "",
        "OLLAMA_BASE_URL": "",
        "EXECUTION_RUNNER_URL": "",
        "GIT_ALLOW_LOCAL_REMOTES": "true",
    }
)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import session as dbs  # noqa: E402
from app.main import app  # noqa: E402
from app.providers import registry  # noqa: E402
from app.providers.base import ChatResult, Provider, ProviderError, StreamEvent  # noqa: E402
from app.security.ratelimit import limiter  # noqa: E402


class ScriptedProvider(Provider):
    """Test double: returns queued replies. Used only by the test suite."""

    def __init__(self, name: str, replies: list | None = None, fail_with: int | None = None):
        super().__init__(name=name, base_url="http://test.invalid", api_key="k", model=f"{name}-model", fast_model=f"{name}-fast")
        self.replies = list(replies or [])
        self.fail_with = fail_with
        self.calls: list[list[dict]] = []

    def _next(self) -> str:
        if self.fail_with:
            raise ProviderError(self.name, "scripted failure", status=self.fail_with, retryable=self.fail_with >= 500)
        if not self.replies:
            return "ok"
        r = self.replies.pop(0)
        return r() if callable(r) else r

    async def complete(self, messages, model=None, max_tokens=2048, temperature=0.2, json_mode=False):
        self.calls.append(messages)
        return ChatResult(text=self._next(), provider=self.name, model=model or self.model, tokens_in=10, tokens_out=5)

    async def stream(self, messages, model=None, max_tokens=2048, temperature=0.3):
        self.calls.append(messages)
        text = self._next()
        for i in range(0, len(text), 4):
            yield StreamEvent("delta", text=text[i: i + 4])
        yield StreamEvent("done", tokens_in=10, tokens_out=len(text))

    async def health(self):
        return {"ok": True, "models": [self.model]}


@pytest.fixture(scope="session", autouse=True)
def _schema():
    import app.models  # noqa: F401

    dbs.Base.metadata.create_all(dbs.engine)
    yield


@pytest.fixture(autouse=True)
def _clean():
    limiter.reset()
    registry.provider_factory_override = None
    yield
    registry.provider_factory_override = None
    with dbs.engine.begin() as conn:
        for table in reversed(dbs.Base.metadata.sorted_tables):
            conn.execute(table.delete())


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def csrf(c: TestClient) -> dict:
    return {"X-CSRF-Token": c.cookies.get("hive_csrf", "")}


def register(c: TestClient, email: str = "alice@example.com", password: str = "Sup3rSecret!", name: str = "Alice") -> dict:
    r = c.post("/api/auth/register", json={"email": email, "password": password, "name": name})
    assert r.status_code == 201, r.text
    c.headers.update(csrf(c))
    return r.json()["user"]


@pytest.fixture
def alice():
    with TestClient(app) as c:
        register(c, "alice@example.com")
        yield c


@pytest.fixture
def bob():
    with TestClient(app) as c:
        register(c, "bob@example.com", name="Bob")
        yield c


def use_providers(*providers: Provider) -> None:
    registry.provider_factory_override = lambda db, user: list(providers)
