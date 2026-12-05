"""Plans (Free / Pro / Ultimate) with billing switched OFF.

Everyone is on Free. Pro and Ultimate are shown as "coming soon": nothing can be bought, no card
details are collected, and no payment provider is called. The BillingProvider abstraction is where a
real provider (e.g. Stripe) would plug in later; the only implementation today refuses every charge."""

from __future__ import annotations

from abc import ABC, abstractmethod

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models import PlatformSetting, Subscription, User
from app.services import usage

BILLING_ENABLED = False  # Hard off. Turning billing on is a code change plus a reviewed provider, never a setting.

DEFAULT_PLANS: list[dict] = [
    {"id": "free", "name": "Free", "price": "$0", "tagline": "Everything you need to learn and build.",
     "available": True, "features": [
         "Editor, terminal and live preview", "AI assistant with free providers or your own keys",
         "Up to 50 projects", "API Hub and Integrations", "Discord bot development (hosting needs a runner)"]},
    {"id": "pro", "name": "Pro", "price": "Coming soon", "tagline": "More AI and compute for serious projects.",
     "available": False, "features": [
         "Higher daily AI and agent limits", "More storage and bigger projects", "Longer code run time",
         "Priority on shared runners when they exist"]},
    {"id": "ultimate", "name": "Ultimate", "price": "Coming soon", "tagline": "For teams and always-on bots.",
     "available": False, "features": [
         "Team workspaces with shared limits", "Highest AI and agent limits", "Always-on bot hosting (when a paid runner exists)",
         "Admin controls for organisations"]},
]


class BillingProvider(ABC):
    @abstractmethod
    def start_checkout(self, user: User, plan_id: str) -> str: ...

    @abstractmethod
    def cancel(self, user: User) -> None: ...


class DisabledBilling(BillingProvider):
    def start_checkout(self, user: User, plan_id: str) -> str:
        raise HTTPException(503, "Paid plans aren't available yet. Hive Code is free while it's being built.")

    def cancel(self, user: User) -> None:
        raise HTTPException(503, "There's nothing to cancel: billing is not enabled.")


def billing() -> BillingProvider:
    return DisabledBilling()


def plans(db: Session) -> list[dict]:
    row = db.get(PlatformSetting, "plans")
    custom = {p["id"]: p for p in ((row.value or {}).get("plans") or [])} if row else {}
    out = []
    for p in DEFAULT_PLANS:
        merged = {**p, **{k: v for k, v in custom.get(p["id"], {}).items() if k in ("name", "price", "tagline", "features")}}
        merged["available"] = p["id"] == "free" or (BILLING_ENABLED and p["available"])
        out.append(merged)
    out[0]["limits"] = usage.get_limits(db)
    return out


def current_plan(db: Session, user: User) -> str:
    sub = db.query(Subscription).filter(Subscription.user_id == user.id).one_or_none()
    # Without billing nobody can be on a paid plan, whatever a row says.
    return sub.plan if (BILLING_ENABLED and sub and sub.status == "active") else "free"
