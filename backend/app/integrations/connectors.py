"""Hive Integrations: connectors for outside services.

Each connector checks a token against the service's own "who am I" endpoint, so "Connected" only
appears once the service has accepted it. Tokens are encrypted server-side and never returned.
Connectors that need an OAuth app the site owner hasn't configured are listed with that status
instead of pretending to work."""

from __future__ import annotations

import asyncio
import base64
import ipaddress
import socket
from dataclasses import dataclass, field
from typing import Awaitable, Callable
from urllib.parse import urlsplit

import httpx


class ConnectorError(Exception):
    pass


@dataclass(frozen=True)
class Field_:
    name: str
    label: str
    secret: bool = False
    placeholder: str = ""
    choices: tuple[str, ...] = ()


@dataclass(frozen=True)
class Connector:
    id: str
    name: str
    category: str
    description: str
    docs_url: str
    token_url: str
    least_privilege: str
    fields: tuple[Field_, ...]
    check: Callable[[dict], Awaitable[str]] | None = None  # returns an account label or raises
    status_note: str = ""  # shown when check is None (not available yet)
    uses: tuple[str, ...] = field(default_factory=tuple)

    def public(self) -> dict:
        return {
            "id": self.id, "name": self.name, "category": self.category, "description": self.description,
            "docs_url": self.docs_url, "token_url": self.token_url, "least_privilege": self.least_privilege,
            "fields": [{"name": f.name, "label": f.label, "secret": f.secret, "placeholder": f.placeholder, "choices": list(f.choices)}
                       for f in self.fields],
            "available": self.check is not None, "status_note": self.status_note, "uses": list(self.uses),
        }


TOKEN = Field_("token", "Access token", secret=True)
UA = {"User-Agent": "HiveCode-Integrations/1.0", "Accept": "application/json"}


async def _get(url: str, headers: dict | None = None, method: str = "GET", json: dict | None = None) -> dict | list:
    try:
        async with httpx.AsyncClient(timeout=10, follow_redirects=False) as c:
            r = await c.request(method, url, headers={**UA, **(headers or {})}, json=json)
    except httpx.HTTPError as e:
        raise ConnectorError(f"Couldn't reach {urlsplit(url).hostname} ({type(e).__name__}).")
    if r.status_code in (401, 403):
        raise ConnectorError("The service rejected the token (wrong token, expired, or missing a permission).")
    if r.status_code == 429:
        raise ConnectorError("The service is rate limiting right now. Try again in a minute.")
    if r.status_code >= 400:
        raise ConnectorError(f"The service answered with HTTP {r.status_code}.")
    try:
        return r.json()
    except ValueError:
        raise ConnectorError("The service didn't answer with JSON.")


def _bearer(v: dict) -> dict:
    return {"Authorization": f"Bearer {v['token']}"}


async def _public_https_base(url: str) -> str:
    """A user-supplied base URL (e.g. self-hosted Grafana) must be https and resolve to public addresses only."""
    parts = urlsplit((url or "").strip())
    if parts.scheme != "https" or not parts.hostname or parts.username or parts.port not in (None, 443):
        raise ConnectorError("Use an https:// address on the default port, like https://yourname.grafana.net")
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(parts.hostname, 443, type=socket.SOCK_STREAM)
    except socket.gaierror:
        raise ConnectorError("That address doesn't resolve.")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global:
            raise ConnectorError("That address points to a private network, which Hive Code won't call.")
    return f"https://{parts.hostname}"


async def check_github(v):
    return (await _get("https://api.github.com/user", _bearer(v)))["login"]


async def check_gitlab(v):
    return (await _get("https://gitlab.com/api/v4/user", {"PRIVATE-TOKEN": v["token"]}))["username"]


async def check_bitbucket(v):
    auth = base64.b64encode(f"{v['email']}:{v['token']}".encode()).decode()
    return (await _get("https://api.bitbucket.org/2.0/user", {"Authorization": f"Basic {auth}"})).get("display_name", "Bitbucket user")


async def check_vercel(v):
    u = (await _get("https://api.vercel.com/v2/user", _bearer(v)))["user"]
    return u.get("username") or u.get("email") or "Vercel user"


async def check_netlify(v):
    u = await _get("https://api.netlify.com/api/v1/user", _bearer(v))
    return u.get("full_name") or u.get("email") or "Netlify user"


async def check_cloudflare(v):
    r = await _get("https://api.cloudflare.com/client/v4/user/tokens/verify", _bearer(v))
    if (r.get("result") or {}).get("status") != "active":
        raise ConnectorError("Cloudflare says this token isn't active.")
    return "API token (active)"


async def check_supabase(v):
    projects = await _get("https://api.supabase.com/v1/projects", _bearer(v))
    return f"{len(projects)} project(s)"


async def check_neon(v):
    u = await _get("https://console.neon.tech/api/v2/users/me", _bearer(v))
    return u.get("email") or u.get("name") or "Neon user"


async def check_discord(v):
    u = await _get("https://discord.com/api/v10/users/@me", {"Authorization": f"Bot {v['token']}"})
    return f"{u.get('username', 'bot')} (bot)"


async def check_slack(v):
    r = await _get("https://slack.com/api/auth.test", _bearer(v), method="POST")
    if not r.get("ok"):
        raise ConnectorError("Slack rejected the token.")
    return f"{r.get('user', 'app')} in {r.get('team', 'workspace')}"


async def check_figma(v):
    u = await _get("https://api.figma.com/v1/me", {"X-Figma-Token": v["token"]})
    return u.get("handle") or u.get("email") or "Figma user"


async def check_notion(v):
    u = await _get("https://api.notion.com/v1/users/me", {**_bearer(v), "Notion-Version": "2022-06-28"})
    return u.get("name") or "Notion integration"


async def check_linear(v):
    r = await _get("https://api.linear.app/graphql", {"Authorization": v["token"]}, method="POST", json={"query": "{ viewer { name } }"})
    name = ((r.get("data") or {}).get("viewer") or {}).get("name")
    if not name:
        raise ConnectorError("Linear rejected the key.")
    return name


async def check_trello(v):
    u = await _get(f"https://api.trello.com/1/members/me?key={v['api_key']}&token={v['token']}")
    return u.get("username") or "Trello user"


async def check_sentry(v):
    orgs = await _get("https://sentry.io/api/0/organizations/", _bearer(v))
    return ", ".join(o.get("slug", "?") for o in orgs[:3]) or "no organizations"


async def check_grafana(v):
    base = await _public_https_base(v.get("url", ""))
    await _get(f"{base}/api/search?limit=1", _bearer(v))
    return urlsplit(base).hostname


DATADOG_SITES = ("datadoghq.com", "us3.datadoghq.com", "us5.datadoghq.com", "datadoghq.eu", "ap1.datadoghq.com", "ap2.datadoghq.com")


async def check_datadog(v):
    site = v.get("site") or "datadoghq.com"
    if site not in DATADOG_SITES:
        raise ConnectorError("Pick your Datadog site from the list.")
    r = await _get(f"https://api.{site}/api/v1/validate", {"DD-API-KEY": v["token"]})
    if not r.get("valid"):
        raise ConnectorError("Datadog says this API key isn't valid.")
    return f"API key on {site}"


C = Connector
CONNECTORS: dict[str, Connector] = {c.id: c for c in [
    C("github", "GitHub", "Code hosting", "Repositories, pull requests and issues. Sign in with GitHub in Settings for push/pull; a token here lets automations read your account.",
      "https://docs.github.com/en/rest", "https://github.com/settings/personal-access-tokens/new",
      "Use a fine-grained token limited to the repositories you need, with read-only access unless you need writes.", (TOKEN,), check_github, uses=("git", "deploy")),
    C("gitlab", "GitLab", "Code hosting", "Projects, merge requests and pipelines on gitlab.com.",
      "https://docs.gitlab.com/api/rest/", "https://gitlab.com/-/user_settings/personal_access_tokens",
      "Give the token only read_user and read_api (add write_repository only if you'll push).", (TOKEN,), check_gitlab, uses=("git",)),
    C("bitbucket", "Bitbucket", "Code hosting", "Repositories and pull requests on Bitbucket Cloud.",
      "https://developer.atlassian.com/cloud/bitbucket/rest/", "https://id.atlassian.com/manage-profile/security/api-tokens",
      "Create an API token with Bitbucket read scopes only.", (Field_("email", "Atlassian account email"), TOKEN), check_bitbucket, uses=("git",)),
    C("vercel", "Vercel", "Deployment", "See your Vercel projects and deployments.",
      "https://vercel.com/docs/rest-api", "https://vercel.com/account/settings/tokens",
      "Scope the token to one team and give it an expiry date.", (TOKEN,), check_vercel, uses=("deploy",)),
    C("netlify", "Netlify", "Deployment", "See your Netlify sites and deploys.",
      "https://docs.netlify.com/api/get-started/", "https://app.netlify.com/user/applications#personal-access-tokens",
      "Personal access tokens have full account access, so set an expiry and remove the token when you're done.", (TOKEN,), check_netlify, uses=("deploy",)),
    C("cloudflare", "Cloudflare", "Deployment", "DNS, Pages and Workers on your Cloudflare account.",
      "https://developers.cloudflare.com/api/", "https://dash.cloudflare.com/profile/api-tokens",
      "Create a custom API token limited to the zones and permissions you need (for example Zone:DNS:Read).", (TOKEN,), check_cloudflare, uses=("deploy", "dns")),
    C("supabase", "Supabase", "Databases", "Postgres, auth and storage projects on Supabase.",
      "https://supabase.com/docs/reference/api/introduction", "https://supabase.com/dashboard/account/tokens",
      "Personal access tokens can manage every project; remove it when you no longer need it.", (TOKEN,), check_supabase, uses=("database",)),
    C("firebase", "Firebase", "Databases", "Firestore, Realtime Database and Hosting.",
      "https://firebase.google.com/docs/reference/rest", "https://console.firebase.google.com/",
      "Use a service account with only the roles your project needs.", (), None,
      status_note="Not available yet: Firebase needs a Google service account file, which Hive Code can't store safely yet. "
                  "Put Firebase config in your project's Environment panel for now.", uses=("database",)),
    C("neon", "Neon", "Databases", "Serverless Postgres projects and branches.",
      "https://api-docs.neon.tech/reference/getting-started-with-neon-api", "https://console.neon.tech/app/settings/api-keys",
      "Use a project-scoped API key where you can.", (TOKEN,), check_neon, uses=("database",)),
    C("discord", "Discord", "Messaging", "Check a bot token belongs to a real bot before you host it.",
      "https://discord.com/developers/docs/intro", "https://discord.com/developers/applications",
      "For hosting, keep the bot token in the project's Environment panel; this connector only checks it.", (Field_("token", "Bot token", secret=True),), check_discord, uses=("bots",)),
    C("slack", "Slack", "Messaging", "Post build and bot alerts to a Slack workspace.",
      "https://api.slack.com/web", "https://api.slack.com/apps",
      "Create a Slack app with only chat:write and install it to one workspace; paste its bot token (xoxb-).", (TOKEN,), check_slack, uses=("notifications",)),
    C("gmail", "Gmail", "Messaging", "Send notification email from your Gmail account.",
      "https://developers.google.com/workspace/gmail/api/guides", "https://console.cloud.google.com/apis/credentials",
      "Would ask only for the gmail.send scope.", (), None,
      status_note="Blocked by external configuration: needs the site owner's Google OAuth app to be approved for the Gmail scope.", uses=("notifications",)),
    C("figma", "Figma", "Design & planning", "Read designs and export assets into a project.",
      "https://www.figma.com/developers/api", "https://www.figma.com/developers/api#access-tokens",
      "Give the token read-only file content scope and an expiry.", (TOKEN,), check_figma, uses=("design",)),
    C("notion", "Notion", "Design & planning", "Read specs and notes from pages you share with the integration.",
      "https://developers.notion.com/", "https://www.notion.so/profile/integrations",
      "Create an internal integration with read content only, then share just the pages it needs.", (TOKEN,), check_notion, uses=("docs",)),
    C("linear", "Linear", "Design & planning", "Read and create issues.",
      "https://linear.app/developers", "https://linear.app/settings/account/security",
      "Personal API keys act as you; create one per tool and revoke it when done.", (Field_("token", "Personal API key", secret=True),), check_linear, uses=("issues",)),
    C("trello", "Trello", "Design & planning", "Read boards and cards.",
      "https://developer.atlassian.com/cloud/trello/rest/", "https://trello.com/power-ups/admin",
      "Generate the token with read scope and an expiration.", (Field_("api_key", "API key", secret=True), Field_("token", "Token", secret=True)), check_trello, uses=("issues",)),
    C("sentry", "Sentry", "Monitoring", "See errors from your deployed apps.",
      "https://docs.sentry.io/api/", "https://sentry.io/settings/account/api/auth-tokens/",
      "Give the token only org:read and project:read (event:read to see errors).", (TOKEN,), check_sentry, uses=("monitoring",)),
    C("grafana", "Grafana", "Monitoring", "Dashboards and alerts from Grafana Cloud or your own Grafana.",
      "https://grafana.com/docs/grafana/latest/developers/http_api/", "https://grafana.com/docs/grafana/latest/administration/service-accounts/",
      "Use a service account with the Viewer role.", (Field_("url", "Grafana address", placeholder="https://yourname.grafana.net"), Field_("token", "Service account token", secret=True)),
      check_grafana, uses=("monitoring",)),
    C("datadog", "Datadog", "Monitoring", "Metrics and monitors from Datadog.",
      "https://docs.datadoghq.com/api/latest/", "https://app.datadoghq.com/organization-settings/api-keys",
      "An API key only sends data; Hive Code just validates it.", (Field_("site", "Datadog site", choices=DATADOG_SITES), Field_("token", "API key", secret=True)),
      check_datadog, uses=("monitoring",)),
]}
