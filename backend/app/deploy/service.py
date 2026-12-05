"""Static site deployments and custom domains.

A deployment is an immutable zip of the files to publish (either the project's files as
they are, or the output folder of a real production build that ran on the sandbox
runner). Sites are served by this backend:

* always at ``/sites/{slug}/`` (path mode: served with a CSP ``sandbox`` so the page gets an
  opaque origin and can never act as the Hive Code app or read its cookies), and
* at ``https://{slug}.{DEPLOY_BASE_DOMAIN}`` and verified custom domains (host mode) when
  those are configured, with HTTPS from a reverse proxy such as Caddy (on-demand TLS
  that asks ``/api/domains/tls-allowed`` before issuing a certificate).

User code never runs on the main server: builds run on the runner, and published
sites are static files only.
"""

from __future__ import annotations

import base64
import io
import mimetypes
import posixpath
import re
import secrets as pysecrets
import tarfile
import time
import uuid
import zipfile

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.execution import client
from app.models import CustomDomain, DeploySite, Deployment, Project, User, utcnow
from app.projects import secrets as project_secrets
from app.projects import service as projects
from app.services import usage

SLUG_RE = re.compile(r"[^a-z0-9-]+")
HOST_RE = re.compile(r"^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
OUTPUT_GUESSES = ("dist", "build", "out", "public", "_site", "site")
SANDBOX_CSP = "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads; frame-ancestors 'self'"


def slugify(name: str) -> str:
    s = SLUG_RE.sub("-", name.lower()).strip("-")
    s = re.sub(r"-{2,}", "-", s)[:40].strip("-")
    return s or "site"


def site_for(db: Session, project: Project, create: bool = False) -> DeploySite | None:
    site = db.get(DeploySite, project.id)
    if site or not create:
        return site
    base = slugify(project.name)
    slug = base
    while db.execute(select(DeploySite).where(DeploySite.slug == slug)).scalar_one_or_none():
        slug = f"{base}-{pysecrets.token_hex(2)}"
    site = DeploySite(project_id=project.id, slug=slug)
    db.add(site)
    db.commit()
    return site


def site_urls(site: DeploySite) -> dict:
    s = get_settings()
    out = {"path_url": f"{s.backend_public_url.rstrip('/')}/sites/{site.slug}/"}
    if s.deploy_base_domain:
        out["host_url"] = f"https://{site.slug}.{s.deploy_base_domain}/"
    return out


def guess_output_dir(project: Project, paths: set[str]) -> str:
    st = project.settings or {}
    if st.get("output_dir"):
        return st["output_dir"].strip("/") or "."
    if st.get("build_command"):
        return "dist"  # the usual build output; set output_dir in project settings for others (build, out, ...)
    if "index.html" in paths:
        return "."
    for d in OUTPUT_GUESSES:
        if f"{d}/index.html" in paths:
            return d
    raise HTTPException(400, "No index.html found. Add one, set an output folder, or set a build command in project settings.")


def _zip_from_project(db: Session, project: Project, out_dir: str) -> tuple[bytes, int]:
    prefix = "" if out_dir == "." else out_dir.rstrip("/") + "/"
    buf = io.BytesIO()
    n = 0
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for f in projects.list_files(db, project):
            if f.is_dir or not f.path.startswith(prefix):
                continue
            rel = f.path[len(prefix):]
            if any(part in {"node_modules", ".env", ".git"} or part.startswith(".env") for part in rel.split("/")):
                continue
            z.writestr(rel, projects.read_bytes(db, project, f))
            n += 1
    return buf.getvalue(), n


def _zip_from_tar(tar_b64: str) -> tuple[bytes, int]:
    buf = io.BytesIO()
    n = 0
    with tarfile.open(fileobj=io.BytesIO(base64.b64decode(tar_b64)), mode="r:") as t, zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for m in t.getmembers():
            if not m.isfile():
                continue
            name = posixpath.normpath(m.name.lstrip("./")) if m.name not in (".", "./") else ""
            if not name or name.startswith("..") or name.startswith("/") or name.startswith(".env"):
                continue
            fh = t.extractfile(m)
            if fh:
                z.writestr(name, fh.read())
                n += 1
    return buf.getvalue(), n


async def deploy(db: Session, project: Project, user: User) -> Deployment:
    site = site_for(db, project, create=True)
    limits = usage.get_limits(db)
    version = (db.execute(select(func.max(Deployment.version)).where(Deployment.project_id == project.id)).scalar() or 0) + 1
    dep = Deployment(project_id=project.id, user_id=user.id, version=version, status="building", log="")
    db.add(dep)
    db.commit()
    started = time.monotonic()
    log: list[str] = [f"Deployment v{version} of “{project.name}” started at {utcnow():%Y-%m-%d %H:%M:%S} UTC."]
    try:
        paths = {f.path for f in projects.list_files(db, project) if not f.is_dir}
        out_dir = guess_output_dir(project, paths)
        build_cmd = (project.settings or {}).get("build_command", "").strip()
        if build_cmd:
            if not client.available():
                raise HTTPException(503, "This project has a build command, but the sandbox runner is not configured, so it can't be built here. "
                                         "Remove the build command to publish the files as they are.")
            log.append(f"$ {build_cmd}")
            env = project_secrets.env_for(db, project)
            res = await client.runner_call("POST", "/build", {
                "id": uuid.uuid4().hex, "files": client.bundle(db, project), "command": build_cmd,
                "output_dir": out_dir, "env": env, "timeout": 600,
            }, timeout=700)
            red = project_secrets.redactor(env)
            log.append(red(res.get("log", "")).rstrip())
            if not res.get("ok"):
                code = res.get("exit_code")
                raise HTTPException(400, "Build timed out." if res.get("timed_out") else f"Build failed (exit code {code}).")
            data, count = _zip_from_tar(res["tar_b64"])
            log.append(f"Build finished; collected {count} files from '{out_dir}'.")
        else:
            data, count = _zip_from_project(db, project, out_dir)
            log.append(f"Publishing {count} files from '{out_dir}' (no build command).")
        if count == 0:
            raise HTTPException(400, f"Nothing to publish in '{out_dir}'.")
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            names = set(z.namelist())
        if "index.html" not in names:
            log.append("Warning: there is no index.html at the top of the output, so the site root will show 404.")
        if len(data) > get_settings().max_deploy_mb * 1024 * 1024:
            raise HTTPException(413, f"The site is larger than {get_settings().max_deploy_mb} MB.")
        dep.data, dep.file_count, dep.size_bytes = data, count, len(data)
        dep.status = "ready"
        site.active_deployment_id = dep.id
        site.output_dir = out_dir
        log.append(f"Live at {site_urls(site)['path_url']}")
    except HTTPException as e:
        dep.status = "failed"
        log.append(f"Error: {e.detail}")
    dep.build_ms = int((time.monotonic() - started) * 1000)
    dep.log = "\n".join(x for x in log if x)[-100_000:]
    db.commit()
    _prune(db, project, site, limits.get("max_deployments", 10))
    return dep


def _prune(db: Session, project: Project, site: DeploySite, keep: int) -> None:
    rows = list(db.execute(select(Deployment).where(Deployment.project_id == project.id).order_by(Deployment.created_at.desc())).scalars())
    for d in rows[keep:]:
        if d.id != site.active_deployment_id:
            db.delete(d)
    db.commit()


def dep_out(d: Deployment, site: DeploySite | None) -> dict:
    return {"id": str(d.id), "version": d.version, "status": d.status, "file_count": d.file_count, "size_bytes": d.size_bytes,
            "build_ms": d.build_ms, "created_at": d.created_at, "active": bool(site and site.active_deployment_id == d.id)}


# ---------------------------------------------------------------------- serving
def resolve_file(dep: Deployment, path: str) -> tuple[bytes, str, int] | None:
    """Find the file for a request path in a deployment: exact, folder index, .html, then 404.html."""
    if not dep.data:
        return None
    path = posixpath.normpath("/" + path).lstrip("/")
    with zipfile.ZipFile(io.BytesIO(dep.data)) as z:
        names = set(z.namelist())
        for cand in (path, f"{path}/index.html".lstrip("/"), f"{path}.html", "index.html" if not path else None):
            if cand and cand in names:
                return z.read(cand), mimetypes.guess_type(cand)[0] or "application/octet-stream", 200
        if "404.html" in names:
            return z.read("404.html"), "text/html", 404
    return None


def site_by_slug(db: Session, slug: str) -> tuple[DeploySite, Deployment] | None:
    site = db.execute(select(DeploySite).where(DeploySite.slug == slug)).scalar_one_or_none()
    if not site or not site.active_deployment_id:
        return None
    dep = db.get(Deployment, site.active_deployment_id)
    return (site, dep) if dep and dep.status == "ready" else None


def site_by_host(db: Session, host: str) -> tuple[DeploySite, Deployment] | None:
    host = host.split(":")[0].lower().rstrip(".")
    base = get_settings().deploy_base_domain.lower()
    if base and host.endswith("." + base):
        sub = host[: -len(base) - 1]
        if "." not in sub:
            return site_by_slug(db, sub)
    dom = db.execute(select(CustomDomain).where(CustomDomain.hostname == host, CustomDomain.status == "verified")).scalar_one_or_none()
    if dom:
        site = db.get(DeploySite, dom.project_id)
        if site:
            return site_by_slug(db, site.slug)
    return None


# ---------------------------------------------------------------------- domains
def check_hostname(host: str) -> str:
    host = (host or "").strip().lower().rstrip(".")
    if host.startswith(("http://", "https://")):
        host = host.split("://", 1)[1].split("/", 1)[0]
    if not HOST_RE.match(host):
        raise HTTPException(400, "Enter a domain like www.example.com.")
    base = get_settings().deploy_base_domain.lower()
    app_hosts = {u.split("://", 1)[-1].split("/", 1)[0].split(":")[0] for u in (get_settings().frontend_url, get_settings().backend_public_url)}
    if host in app_hosts or (base and (host == base or host.endswith("." + base))):
        raise HTTPException(400, "That domain belongs to this platform.")
    return host


def domain_instructions(d: CustomDomain) -> dict:
    target = get_settings().custom_domain_target
    apex = d.hostname.count(".") == 1
    return {
        "txt": {"type": "TXT", "name": f"_hive-verify.{d.hostname}", "value": f"hive-verify={d.verify_token}"},
        "routing": {"type": "ALIAS/ANAME (or A records of the target)" if apex else "CNAME", "name": d.hostname, "value": target},
        "notes": ("Apex domains can't use CNAME at most DNS providers; use ALIAS/ANAME/flattening, or A records pointing at the target's IP."
                  if apex else "DNS changes can take from a few minutes up to 48 hours to spread."),
    }


def _resolve(name: str, rtype: str) -> list[str]:
    import dns.exception
    import dns.resolver

    try:
        ans = dns.resolver.resolve(name, rtype, lifetime=6)
    except (dns.resolver.NXDOMAIN, dns.resolver.NoAnswer, dns.resolver.NoNameservers, dns.exception.Timeout):
        return []
    out = []
    for r in ans:
        if rtype == "TXT":
            out.append(b"".join(r.strings).decode("utf-8", "replace"))
        else:
            out.append(r.to_text().rstrip(".").lower())
    return out


def verify_domain(db: Session, d: CustomDomain) -> CustomDomain:
    """Check ownership (TXT) and routing (CNAME/A to the platform target). Only both make it 'verified'."""
    target = get_settings().custom_domain_target.lower().rstrip(".")
    errors = []
    txts = _resolve(f"_hive-verify.{d.hostname}", "TXT")
    d.txt_ok = f"hive-verify={d.verify_token}" in txts
    if not d.txt_ok:
        errors.append(f"TXT record _hive-verify.{d.hostname} not found or has a different value.")
    routing = False
    if target:
        cnames = _resolve(d.hostname, "CNAME")
        if target in cnames:
            routing = True
        else:
            target_ips = set(_resolve(target, "A")) if not re.match(r"^\d+\.\d+\.\d+\.\d+$", target) else {target}
            host_ips = set(_resolve(d.hostname, "A"))
            routing = bool(target_ips and host_ips and host_ips <= target_ips)
        if not routing:
            errors.append(f"{d.hostname} does not point at {target} yet.")
    else:
        errors.append("The server has no CUSTOM_DOMAIN_TARGET configured, so routing can't be checked.")
    d.routing_ok = routing
    d.last_checked_at = utcnow()
    if d.txt_ok and d.routing_ok:
        if d.status != "verified":
            d.verified_at = utcnow()
        d.status = "verified"
        d.last_error = None
    else:
        d.status = "failed" if d.status == "verified" else "pending"
        d.last_error = " ".join(errors)
    db.commit()
    return d


def domain_out(d: CustomDomain) -> dict:
    return {"id": str(d.id), "hostname": d.hostname, "status": d.status, "txt_ok": d.txt_ok, "routing_ok": d.routing_ok,
            "last_error": d.last_error, "last_checked_at": d.last_checked_at, "verified_at": d.verified_at,
            "instructions": domain_instructions(d), "url": f"https://{d.hostname}/" if d.status == "verified" else None}
