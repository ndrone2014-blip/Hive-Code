"""Deployment API, the static site server, and custom domains.

Publishing to production and changing domains need the project owner and an explicit
``confirm: true`` (the user's approval). A domain is only reported as connected after its
TXT ownership record and its DNS routing have both been verified.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user, require_verified
from app.core.config import get_settings
from app.database.session import SessionLocal, get_db
from app.deploy import service as svc
from app.models import CustomDomain, DeploySite, Deployment, Project, User
from app.projects.access import accessible_project_ids, get_project
from app.security.crypto import new_token
from app.services.events import activity, audit

router = APIRouter(tags=["deploy"])
MAX_DOMAINS_PER_PROJECT = 5


class ConfirmIn(BaseModel):
    confirm: bool = False


def _site_info(db: Session, p: Project) -> dict:
    site = svc.site_for(db, p)
    if not site:
        return {"site": None, "deployments": [], "domains": []}
    deps = db.execute(select(Deployment).where(Deployment.project_id == p.id).order_by(Deployment.created_at.desc())).scalars().all()
    doms = db.execute(select(CustomDomain).where(CustomDomain.project_id == p.id).order_by(CustomDomain.created_at)).scalars().all()
    active = next((d for d in deps if d.id == site.active_deployment_id), None)
    return {
        "site": {"slug": site.slug, "output_dir": site.output_dir, **svc.site_urls(site),
                 "live": bool(active and active.status == "ready"), "active_version": active.version if active else None},
        "deployments": [svc.dep_out(d, site) for d in deps],
        "domains": [svc.domain_out(d) for d in doms],
    }


@router.get("/api/projects/{project_id}/deploy")
def deploy_info(project_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    s = get_settings()
    st = p.settings or {}
    paths = {f.path for f in p.files if not f.is_dir}
    try:
        guess, guess_error = svc.guess_output_dir(p, paths), None
    except HTTPException as e:
        guess, guess_error = None, e.detail
    return {
        **_site_info(db, p),
        "config": {"build_command": st.get("build_command", ""), "output_dir": st.get("output_dir", ""), "detected_output_dir": guess,
                   "detect_error": guess_error},
        "platform": {"host_routing": bool(s.deploy_base_domain), "custom_domains": bool(s.custom_domain_target),
                     "builds": bool(s.execution_runner_url and s.execution_runner_token), "max_mb": s.max_deploy_mb},
        "can_deploy": p.owner_id == user.id,
    }


@router.post("/api/projects/{project_id}/deploy")
async def deploy_now(project_id: uuid.UUID, body: ConfirmIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="owner")
    if not body.confirm:
        raise HTTPException(428, "Publishing makes this version public. Confirm the deployment to continue.")
    dep = await svc.deploy(db, p, user)
    audit(db, "deploy", "deploy", actor_id=user.id, target=str(p.id), detail={"version": dep.version, "status": dep.status})
    if dep.status == "ready":
        activity(db, user.id, "deploy", f"Deployed “{p.name}” v{dep.version}", project_id=p.id)
    site = svc.site_for(db, p)
    return {"deployment": {**svc.dep_out(dep, site), "log": dep.log}, **_site_info(db, p)}


@router.get("/api/projects/{project_id}/deployments/{dep_id}")
def deployment_detail(project_id: uuid.UUID, dep_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id)
    d = db.get(Deployment, dep_id)
    if not d or d.project_id != p.id:
        raise HTTPException(404, "Deployment not found.")
    return {**svc.dep_out(d, svc.site_for(db, p)), "log": d.log}


@router.post("/api/projects/{project_id}/deployments/{dep_id}/promote")
def promote(project_id: uuid.UUID, dep_id: uuid.UUID, body: ConfirmIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    """Roll back (or forward) production to an earlier successful deployment."""
    p = get_project(db, user, project_id, need="owner")
    if not body.confirm:
        raise HTTPException(428, "This changes the live site. Confirm to continue.")
    d = db.get(Deployment, dep_id)
    site = svc.site_for(db, p)
    if not d or d.project_id != p.id or not site:
        raise HTTPException(404, "Deployment not found.")
    if d.status != "ready" or not d.data:
        raise HTTPException(409, "Only successful deployments can be made live.")
    site.active_deployment_id = d.id
    db.commit()
    audit(db, "deploy", "promote", actor_id=user.id, target=str(p.id), detail={"version": d.version})
    activity(db, user.id, "deploy", f"Made v{d.version} of “{p.name}” live", project_id=p.id)
    return _site_info(db, p)


@router.post("/api/projects/{project_id}/deploy/unpublish")
def unpublish(project_id: uuid.UUID, body: ConfirmIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="owner")
    if not body.confirm:
        raise HTTPException(428, "This takes the site offline. Confirm to continue.")
    site = svc.site_for(db, p)
    if site:
        site.active_deployment_id = None
        db.commit()
    audit(db, "deploy", "unpublish", actor_id=user.id, target=str(p.id))
    return _site_info(db, p)


@router.get("/api/deployments")
def dashboard(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Every site the user can see, with its live version and recent deployments."""
    ids = accessible_project_ids(db, user)
    sites = db.execute(select(DeploySite, Project).join(Project, Project.id == DeploySite.project_id).where(DeploySite.project_id.in_(ids))).all()
    out = []
    for site, p in sites:
        deps = db.execute(select(Deployment).where(Deployment.project_id == p.id).order_by(Deployment.created_at.desc()).limit(5)).scalars().all()
        doms = db.execute(select(CustomDomain).where(CustomDomain.project_id == p.id)).scalars().all()
        out.append({"project_id": str(p.id), "project": p.name, "slug": site.slug, **svc.site_urls(site),
                    "live": site.active_deployment_id is not None, "recent": [svc.dep_out(d, site) for d in deps],
                    "domains": [{"hostname": d.hostname, "status": d.status} for d in doms]})
    return {"sites": out}


# ------------------------------------------------------------------------- domains
class DomainIn(BaseModel):
    hostname: str = Field(max_length=260)
    confirm: bool = False


@router.post("/api/projects/{project_id}/domains", status_code=201)
def add_domain(project_id: uuid.UUID, body: DomainIn, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="owner")
    if not body.confirm:
        raise HTTPException(428, "Confirm adding this domain.")
    if not get_settings().custom_domain_target:
        raise HTTPException(503, "Custom domains are not enabled on this server (CUSTOM_DOMAIN_TARGET is not set). See docs/DEPLOYMENT.md.")
    host = svc.check_hostname(body.hostname)
    if db.execute(select(CustomDomain).where(CustomDomain.hostname == host)).scalar_one_or_none():
        raise HTTPException(409, "That domain is already registered on Hive Code.")
    count = len(db.execute(select(CustomDomain).where(CustomDomain.project_id == p.id)).scalars().all())
    if count >= MAX_DOMAINS_PER_PROJECT:
        raise HTTPException(403, f"A project can have at most {MAX_DOMAINS_PER_PROJECT} domains.")
    svc.site_for(db, p, create=True)
    d = CustomDomain(project_id=p.id, hostname=host, verify_token=new_token(16))
    db.add(d)
    db.commit()
    audit(db, "deploy", "domain_added", actor_id=user.id, target=host)
    return svc.domain_out(d)


def _domain(db: Session, p: Project, did: uuid.UUID) -> CustomDomain:
    d = db.get(CustomDomain, did)
    if not d or d.project_id != p.id:
        raise HTTPException(404, "Domain not found.")
    return d


@router.post("/api/projects/{project_id}/domains/{did}/verify")
def verify_domain(project_id: uuid.UUID, did: uuid.UUID, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="owner")
    d = svc.verify_domain(db, _domain(db, p, did))
    if d.status == "verified":
        audit(db, "deploy", "domain_verified", actor_id=user.id, target=d.hostname)
    return svc.domain_out(d)


@router.delete("/api/projects/{project_id}/domains/{did}")
def remove_domain(project_id: uuid.UUID, did: uuid.UUID, user: User = Depends(require_verified), db: Session = Depends(get_db)):
    p = get_project(db, user, project_id, need="owner")
    d = _domain(db, p, did)
    db.delete(d)
    db.commit()
    audit(db, "deploy", "domain_removed", actor_id=user.id, target=d.hostname)
    return {"ok": True}


@router.get("/api/domains/tls-allowed")
def tls_allowed(domain: str, db: Session = Depends(get_db)):
    """Caddy on-demand TLS 'ask' endpoint: only issue certificates for hosts we actually serve."""
    if svc.site_by_host(db, domain):
        return {"ok": True}
    raise HTTPException(404, "Unknown host.")


# ------------------------------------------------------------------------- serving
def _serve(site_dep, path: str, sandbox: bool) -> Response:
    if not site_dep:
        return Response("This site is not published.", status_code=404, media_type="text/plain",
                        headers={"Content-Security-Policy": "sandbox"} if sandbox else {})
    _site, dep = site_dep
    found = svc.resolve_file(dep, path)
    if not found:
        return Response("Not found.", status_code=404, media_type="text/plain")
    data, ctype, status = found
    headers = {"Cache-Control": "public, max-age=60", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "SAMEORIGIN"}
    if sandbox:
        # Same origin as the API: an opaque origin keeps the page from using the app's cookies or APIs.
        headers["Content-Security-Policy"] = svc.SANDBOX_CSP
    if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
        ctype += "; charset=utf-8"
    return Response(data, status_code=status, media_type=ctype, headers=headers)


@router.get("/sites/{slug}")
def site_root_redirect(slug: str):
    return Response(status_code=308, headers={"Location": f"/sites/{slug}/"})


@router.get("/sites/{slug}/{path:path}")
def site_path(slug: str, path: str, db: Session = Depends(get_db)):
    return _serve(svc.site_by_slug(db, slug), path, sandbox=True)


def host_middleware_factory():
    """Serve deployed sites for {slug}.DEPLOY_BASE_DOMAIN and verified custom domains."""

    async def middleware(request: Request, call_next):
        s = get_settings()
        host = (request.headers.get("host") or "").split(":")[0].lower()
        app_hosts = {u.split("://", 1)[-1].split("/", 1)[0].split(":")[0] for u in (s.frontend_url, s.backend_public_url)}
        if host and host not in app_hosts and host not in ("localhost", "127.0.0.1", "testserver") and request.method in ("GET", "HEAD"):
            with SessionLocal() as db:
                found = svc.site_by_host(db, host)
                if found:
                    return _serve(found, request.url.path.lstrip("/"), sandbox=False)
        return await call_next(request)

    return middleware
