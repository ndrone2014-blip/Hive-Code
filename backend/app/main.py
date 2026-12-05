"""Hive Code API — by Drone Hive Studios (developer ndrone40)."""

from __future__ import annotations

import logging
import traceback
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.admin.ops import router as admin_ops_router
from app.admin.routes import router as admin_router
from app.api.extensions import router as extensions_router
from app.api.insights import router as insights_router
from app.api.search import router as search_router
from app.hub.routes import router as hub_router
from app.billing.routes import router as plans_router
from app.memory.routes import router as memory_router
from app.integrations.routes import router as connectors_router
from app.deploy.routes import host_middleware_factory
from app.deploy.routes import router as deploy_router
from app.git.github import router as github_router
from app.git.routes import router as git_router
from app.projects.backup_routes import router as backup_router
from app.runtime.routes import router as runtime_router
from app.teams.routes import router as teams_router
from app.agent.routes import router as agent_router
from app.api.ai import router as ai_router
from app.api.dashboard import router as dashboard_router
from app.api.drive import router as drive_router
from app.auth.google import router as google_router
from app.auth.routes import router as auth_router
from app.auth.twofa import router as twofa_router
from app.core.config import get_settings
from app.database import session as dbs
from app.execution import client as exec_client
from app.execution.routes import router as exec_router
from app.projects.routes import router as projects_router

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("hive")


def create_app() -> FastAPI:
    s = get_settings()
    if s.is_production:
        problems = []
        if "dev-only" in s.secret_key or len(s.secret_key) < 32:
            problems.append("SECRET_KEY")
        if not s.encryption_key:
            problems.append("ENCRYPTION_KEY")
        if not s.cookie_secure:
            problems.append("COOKIE_SECURE=true")
        if problems:
            raise RuntimeError(f"Refusing to start in production without: {', '.join(problems)}")

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        # Keep worker threads below the database pool size (see db_worker_threads in config).
        import anyio.to_thread

        st = get_settings()
        anyio.to_thread.current_default_thread_limiter().total_tokens = max(
            4, min(st.db_worker_threads, st.db_pool_size + st.db_max_overflow - 5))
        if get_settings().auto_create_tables:
            import app.models  # noqa: F401

            dbs.Base.metadata.create_all(dbs.engine)
        yield

    app = FastAPI(
        lifespan=lifespan,
        title="Hive Code API",
        version="1.0.0",
        description="Hive Code by Drone Hive Studios | Developer ndrone40",
        docs_url=None if s.is_production else "/docs",
        redoc_url=None,
        openapi_url=None if s.is_production else "/openapi.json",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=s.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Content-Type", "X-CSRF-Token"],
    )

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError):
        errs = exc.errors()
        first = errs[0] if errs else {}
        field = ".".join(str(x) for x in first.get("loc", [])[1:]) or "input"
        msg = str(first.get("msg", "Invalid input")).replace("Value error, ", "")
        return JSONResponse({"detail": f"{field}: {msg}" if field != "input" else msg}, status_code=422)

    @app.exception_handler(Exception)
    async def unhandled(request: Request, exc: Exception):
        if isinstance(exc, HTTPException):
            raise exc
        log.error("Unhandled error on %s %s\n%s", request.method, request.url.path, traceback.format_exc())
        def _record() -> None:
            from app.services.events import audit

            with dbs.SessionLocal() as db:
                audit(db, "error", type(exc).__name__, target=f"{request.method} {request.url.path}"[:200],
                      detail={"message": str(exc)[:300]})

        # Off the event loop: a blocking database call here would freeze every request when the
        # connection pool is busy (which is often exactly when errors happen).
        try:
            await run_in_threadpool(_record)
        except Exception:
            pass
        # Never leak internals to the client.
        return JSONResponse({"detail": "Something went wrong on our side. It has been logged."}, status_code=500)

    for r in (auth_router, twofa_router, google_router, projects_router, ai_router, agent_router, exec_router,
              dashboard_router, drive_router, admin_router, admin_ops_router, insights_router, runtime_router,
              git_router, github_router, backup_router, teams_router, deploy_router, search_router, extensions_router, hub_router, connectors_router, plans_router, memory_router):
        app.include_router(r)

    # Deployed sites on their own hosts ({slug}.DEPLOY_BASE_DOMAIN and verified custom domains).
    app.middleware("http")(host_middleware_factory())

    @app.get("/api/health")
    def health():
        db_ok = True
        try:
            with dbs.engine.connect() as c:
                c.execute(text("SELECT 1"))
        except Exception:
            db_ok = False
        return {"ok": db_ok, "database": db_ok, "server_execution": exec_client.available(), "version": "1.0.0"}

    return app


app = create_app()
