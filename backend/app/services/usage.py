"""Usage tracking and configurable limits."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import PlatformSetting, Project, UsageRecord

DEFAULT_LIMITS: dict[str, int] = {
    "daily_ai_requests": 150,
    "monthly_ai_requests": 3000,
    "daily_completions": 1500,
    "monthly_agent_runs": 150,
    "daily_exec_seconds": 600,
    "storage_mb": 100,
    "max_project_mb": 25,
    "max_file_kb": 1024,
    "max_projects": 50,
    "max_response_tokens": 4096,
    "agent_max_steps": 8,
    "max_running_jobs": 2,
    "max_snapshots": 20,
    "max_deployments": 10,
}


def get_limits(db: Session) -> dict[str, int]:
    row = db.get(PlatformSetting, "limits")
    limits = dict(DEFAULT_LIMITS)
    if row and isinstance(row.value, dict):
        for k, v in row.value.items():
            if k in limits and isinstance(v, int) and v >= 0:
                limits[k] = v
    return limits


def set_limits(db: Session, values: dict[str, int]) -> dict[str, int]:
    clean = {k: int(v) for k, v in values.items() if k in DEFAULT_LIMITS and int(v) >= 0}
    row = db.get(PlatformSetting, "limits")
    merged = {**(row.value if row else {}), **clean}
    if row:
        row.value = merged
    else:
        db.add(PlatformSetting(key="limits", value=merged))
    db.commit()
    return get_limits(db)


def _start_of_day() -> datetime:
    now = datetime.now(timezone.utc)
    return now.replace(hour=0, minute=0, second=0, microsecond=0)


def _start_of_month() -> datetime:
    return _start_of_day().replace(day=1)


def _sum(db: Session, user_id: uuid.UUID, kind: str, since: datetime) -> float:
    q = select(func.coalesce(func.sum(UsageRecord.amount), 0)).where(
        UsageRecord.user_id == user_id, UsageRecord.kind == kind, UsageRecord.created_at >= since
    )
    return float(db.execute(q).scalar_one())


def record(
    db: Session,
    user_id: uuid.UUID,
    kind: str,
    amount: float = 1.0,
    provider: str | None = None,
    model: str | None = None,
    tokens_in: int = 0,
    tokens_out: int = 0,
) -> None:
    db.add(
        UsageRecord(
            user_id=user_id,
            kind=kind,
            amount=amount,
            provider=provider,
            model=model,
            tokens_in=tokens_in or 0,
            tokens_out=tokens_out or 0,
        )
    )
    db.commit()


def check(db: Session, user_id: uuid.UUID, kind: str) -> None:
    """Raise HTTP 429 with a clear message when a limit is reached."""
    limits = get_limits(db)
    checks: list[tuple[str, str, datetime]] = []
    if kind == "ai_request":
        checks = [("daily_ai_requests", "ai_request", _start_of_day()), ("monthly_ai_requests", "ai_request", _start_of_month())]
    elif kind == "completion":
        checks = [("daily_completions", "completion", _start_of_day())]
    elif kind == "agent_run":
        checks = [("monthly_agent_runs", "agent_run", _start_of_month())]
    elif kind == "exec_seconds":
        checks = [("daily_exec_seconds", "exec_seconds", _start_of_day())]
    for limit_key, usage_kind, since in checks:
        if _sum(db, user_id, usage_kind, since) >= limits[limit_key]:
            raise HTTPException(
                429,
                f"Usage limit reached ({limit_key.replace('_', ' ')}: {limits[limit_key]}). "
                "It resets automatically (daily limits at midnight UTC, monthly limits on the 1st).",
            )


def storage_used(db: Session, user_id: uuid.UUID) -> int:
    q = select(func.coalesce(func.sum(Project.size_bytes), 0)).where(Project.owner_id == user_id)
    return int(db.execute(q).scalar_one())


def summary(db: Session, user_id: uuid.UUID) -> dict:
    limits = get_limits(db)
    day, month = _start_of_day(), _start_of_month()
    tokens = db.execute(
        select(
            func.coalesce(func.sum(UsageRecord.tokens_in), 0), func.coalesce(func.sum(UsageRecord.tokens_out), 0)
        ).where(UsageRecord.user_id == user_id, UsageRecord.created_at >= month)
    ).one()
    # 30-day daily series for the usage chart
    since = day - timedelta(days=29)
    rows = db.execute(
        select(UsageRecord.created_at, UsageRecord.kind, UsageRecord.amount).where(
            UsageRecord.user_id == user_id, UsageRecord.created_at >= since
        )
    ).all()
    series: dict[str, dict[str, float]] = {}
    for i in range(30):
        d = (since + timedelta(days=i)).date().isoformat()
        series[d] = {"ai_request": 0, "completion": 0, "agent_run": 0}
    for created, kind, amount in rows:
        ts = created if created.tzinfo else created.replace(tzinfo=timezone.utc)
        d = ts.date().isoformat()
        if d in series and kind in series[d]:
            series[d][kind] += amount
    return {
        "limits": limits,
        "today": {
            "ai_requests": _sum(db, user_id, "ai_request", day),
            "completions": _sum(db, user_id, "completion", day),
            "exec_seconds": round(_sum(db, user_id, "exec_seconds", day), 1),
        },
        "month": {
            "ai_requests": _sum(db, user_id, "ai_request", month),
            "agent_runs": _sum(db, user_id, "agent_run", month),
            "tokens_in": int(tokens[0]),
            "tokens_out": int(tokens[1]),
        },
        "storage_bytes": storage_used(db, user_id),
        "daily": [{"date": d, **v} for d, v in series.items()],
    }
