"""Plans page API. Billing is disabled: these endpoints never take money."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user, require_admin
from app.billing import plans as billing
from app.database.session import get_db
from app.models import PlatformSetting, User
from app.services.events import audit

router = APIRouter(prefix="/api", tags=["plans"])


@router.get("/plans")
def get_plans(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    waitlist = ((user.preferences or {}).get("plan_waitlist") or [])
    return {"billing_enabled": billing.BILLING_ENABLED, "current": billing.current_plan(db, user),
            "plans": billing.plans(db), "waitlist": waitlist}


@router.post("/plans/{plan_id}/checkout")
def checkout(plan_id: str, user: User = Depends(get_current_user)):
    return {"url": billing.billing().start_checkout(user, plan_id)}


class WaitlistIn(BaseModel):
    plan_id: str
    join: bool = True


@router.post("/plans/waitlist")
def waitlist(body: WaitlistIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """'Tell me when it launches': stored on the user's own preferences, nothing is charged or sent."""
    if body.plan_id not in ("pro", "ultimate"):
        raise HTTPException(400, "Unknown plan.")
    cur = set((user.preferences or {}).get("plan_waitlist") or [])
    cur = cur | {body.plan_id} if body.join else cur - {body.plan_id}
    user.preferences = {**(user.preferences or {}), "plan_waitlist": sorted(cur)}
    db.commit()
    return {"waitlist": sorted(cur)}


class PlanText(BaseModel):
    id: str
    name: str = Field(max_length=40)
    price: str = Field(max_length=40)
    tagline: str = Field(max_length=160)
    features: list[str] = Field(max_length=12)


class PlansIn(BaseModel):
    plans: list[PlanText]


@router.put("/admin/plans")
def admin_plans(body: PlansIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Admins can edit the wording of plans. Prices are labels only while billing is off."""
    ids = {p["id"] for p in billing.DEFAULT_PLANS}
    if any(p.id not in ids for p in body.plans):
        raise HTTPException(400, "Plans are free, pro and ultimate.")
    row = db.get(PlatformSetting, "plans") or PlatformSetting(key="plans", value={})
    row.value = {"plans": [p.model_dump() for p in body.plans]}
    db.merge(row)
    db.commit()
    audit(db, "admin", "plans_edited", actor_id=admin.id)
    return {"plans": billing.plans(db)}


@router.get("/admin/waitlist")
def admin_waitlist(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Counts only: admins see how many people want each plan, not who."""
    counts = {"pro": 0, "ultimate": 0}
    for (prefs,) in db.query(User.preferences).all():
        for p in (prefs or {}).get("plan_waitlist") or []:
            if p in counts:
                counts[p] += 1
    return counts
