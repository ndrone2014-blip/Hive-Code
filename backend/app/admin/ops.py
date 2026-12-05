"""Admin operations dashboard: agent statistics, storage, failed jobs/deployments, system
configuration and recent errors. Metadata only: administrators never see user source code,
secret values or bot tokens here."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth.deps import require_admin
from app.core.config import get_settings
from app.database.session import get_db
from app.execution import client
from app.git.service import git_available
from app.models import (
    AgentRun, AuditLog, CustomDomain, Deployment, ExecRun, FileBlob, GitRepo, Job, Project, Snapshot, Team, User,
)

router = APIRouter(prefix="/api/admin/ops", tags=["admin"])


@router.get("")
def ops(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    s = get_settings()
    month = datetime.now(timezone.utc) - timedelta(days=30)
    agent_states = dict(db.execute(select(AgentRun.state, func.count()).where(AgentRun.created_at >= month).group_by(AgentRun.state)).all())
    agent_modes = dict(db.execute(select(AgentRun.mode, func.count()).where(AgentRun.created_at >= month).group_by(AgentRun.mode)).all())
    avg_steps = db.execute(select(func.avg(AgentRun.steps_used)).where(AgentRun.created_at >= month)).scalar() or 0
    total_runs = sum(agent_states.values())
    size = lambda col: int(db.execute(select(func.coalesce(func.sum(col), 0))).scalar_one())  # noqa: E731
    top = db.execute(select(Project.id, Project.name, Project.size_bytes, User.email).join(User, User.id == Project.owner_id)
                     .order_by(Project.size_bytes.desc()).limit(10)).all()
    failed_jobs = db.execute(select(Job, Project.name).join(Project, Project.id == Job.project_id)
                             .where(Job.status.in_(["crashed", "error"])).order_by(Job.updated_at.desc()).limit(20)).all()
    running = dict(db.execute(select(Job.kind, func.count()).where(Job.status.in_(["starting", "online", "restarting"])).group_by(Job.kind)).all())
    failed_deps = db.execute(select(Deployment, Project.name).join(Project, Project.id == Deployment.project_id)
                             .where(Deployment.status == "failed").order_by(Deployment.created_at.desc()).limit(20)).all()
    errors = db.execute(select(AuditLog).where(AuditLog.category == "error").order_by(AuditLog.created_at.desc()).limit(20)).scalars()
    exec_month = dict(db.execute(select(ExecRun.kind, func.count()).where(ExecRun.created_at >= month).group_by(ExecRun.kind)).all())
    return {
        "agent": {"runs_30d": total_runs, "by_state": agent_states, "by_mode": agent_modes, "avg_steps": round(float(avg_steps), 1),
                  "failure_rate": round(agent_states.get("failed", 0) / total_runs, 3) if total_runs else 0},
        "storage": {"project_files_bytes": size(Project.size_bytes), "db_blobs_bytes": int(db.execute(select(func.coalesce(func.sum(func.length(FileBlob.data)), 0))).scalar_one()),
                    "snapshots_bytes": size(Snapshot.size_bytes), "git_bytes": size(GitRepo.size_bytes), "deployments_bytes": size(Deployment.size_bytes),
                    "top_projects": [{"id": str(i), "name": n, "size_bytes": b, "owner": e} for i, n, b, e in top]},
        "runtime": {"running": running, "failed_jobs": [{"project": n, "kind": j.kind, "status": j.status, "error": (j.last_error or "")[:200],
                                                        "exit_code": j.exit_code, "updated_at": j.updated_at} for j, n in failed_jobs],
                    "exec_runs_30d": exec_month},
        "deploy": {"sites_live": int(db.execute(select(func.count()).select_from(Deployment).where(Deployment.status == "ready")).scalar_one()),
                   "domains_verified": int(db.execute(select(func.count()).select_from(CustomDomain).where(CustomDomain.status == "verified")).scalar_one()),
                   "failed": [{"project": n, "version": d.version, "created_at": d.created_at, "log_tail": (d.log or "")[-300:]} for d, n in failed_deps]},
        "teams": int(db.execute(select(func.count()).select_from(Team)).scalar_one()),
        "errors": [{"action": e.action, "target": e.target, "message": (e.detail or {}).get("message", "")[:200], "created_at": e.created_at} for e in errors],
        "config": {  # which features are configured, never the secret values themselves
            "environment": s.environment, "storage_backend": s.storage_backend, "email": s.email_enabled, "google_oauth": s.google_enabled,
            "github_oauth": s.github_enabled, "encryption_key": bool(s.encryption_key), "sandbox_runner": client.available(),
            "git_cli": git_available(), "deploy_base_domain": s.deploy_base_domain or None, "custom_domains": bool(s.custom_domain_target),
            "ai_providers": {"gemini": bool(s.gemini_api_key), "groq": bool(s.groq_api_key), "openrouter": bool(s.openrouter_api_key), "ollama": bool(s.ollama_base_url)},
        },
    }
