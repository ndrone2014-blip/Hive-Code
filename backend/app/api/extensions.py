"""Built-in extensions.

Hive Code only ships trusted, built-in extensions that are part of the app's own code.
Third-party extension code is never loaded or executed (in the main process or anywhere);
an extension here is a reviewed feature module the user can enable or disable. The
user's choices are stored in their preferences and read by the editor.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.auth.deps import get_current_user
from app.database.session import get_db
from app.models import User

router = APIRouter(prefix="/api/extensions", tags=["extensions"])

PUBLISHER = "Drone Hive Studios"
REGISTRY = [
    {"id": "hive.live-guard", "name": "Live Guard", "version": "2.0.0", "category": "Diagnostics", "default": True,
     "description": "Warns you while you type when code won't work: syntax errors, undefined names, unsafe patterns.",
     "permissions": ["Read the open file in your browser"], "required": False},
    {"id": "hive.ai-autocomplete", "name": "AI Autocomplete", "version": "2.0.0", "category": "AI", "default": True,
     "description": "Inline ghost-text completions from your configured AI provider. Press Tab to accept.",
     "permissions": ["Send the code around your cursor to your AI provider"], "required": False},
    {"id": "hive.snippets", "name": "Smart Snippets", "version": "1.1.0", "category": "Editing", "default": True,
     "description": "Language snippets and project-aware word completions.", "permissions": [], "required": False},
    {"id": "hive.formatter", "name": "Formatter", "version": "1.0.0", "category": "Editing", "default": True,
     "description": "Format documents with the editor's built-in formatters (JSON, HTML, CSS, JS/TS) and format on save.",
     "permissions": [], "required": False},
    {"id": "hive.bracket-colors", "name": "Bracket Pair Colors", "version": "1.0.0", "category": "Appearance", "default": True,
     "description": "Colors matching brackets and shows bracket guides.", "permissions": [], "required": False},
    {"id": "hive.sticky-scroll", "name": "Sticky Scroll", "version": "1.0.0", "category": "Appearance", "default": True,
     "description": "Keeps the current class/function header pinned while you scroll.", "permissions": [], "required": False},
    {"id": "hive.mermaid", "name": "Architecture Diagrams", "version": "1.0.0", "category": "AI", "default": True,
     "description": "Renders Mermaid diagrams of your project's real dependencies, API routes and database models.",
     "permissions": ["Read your project's index"], "required": False},
    {"id": "hive.python-runtime", "name": "Python in the Browser", "version": "0.314.0", "category": "Runtimes", "default": True,
     "description": "Runs Python with Pyodide inside your browser, with no server needed.", "permissions": ["Download the Python runtime (~10 MB) once"],
     "required": False},
    {"id": "hive.git", "name": "Git", "version": "1.0.0", "category": "Source control", "default": True,
     "description": "Real Git: commit, branch, merge, diff, and GitHub push/pull.", "permissions": ["Store your project's Git history on the server"],
     "required": True},
    {"id": "hive.discord", "name": "Discord Bot Tools", "version": "1.0.0", "category": "Runtimes", "default": True,
     "description": "Bot panel with start/stop/restart, live console, status and token management.",
     "permissions": ["Run your bot in an isolated container when you press Start"], "required": False},
    {"id": "hive.minimap", "name": "Minimap", "version": "1.0.0", "category": "Appearance", "default": True,
     "description": "Shows a zoomed-out overview of the file beside the scrollbar.", "permissions": [], "required": False},
]
IDS = {e["id"] for e in REGISTRY}


def _state(user: User) -> dict[str, bool]:
    saved = (user.preferences or {}).get("extensions") or {}
    return {e["id"]: bool(saved.get(e["id"], e["default"])) or e["required"] for e in REGISTRY}


@router.get("")
def list_extensions(user: User = Depends(get_current_user)):
    st = _state(user)
    return {"extensions": [{**e, "publisher": PUBLISHER, "enabled": st[e["id"]], "builtin": True, "trusted": True} for e in REGISTRY],
            "third_party": False}


class ToggleIn(BaseModel):
    enabled: bool


@router.put("/{ext_id}")
def toggle(ext_id: str, body: ToggleIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if ext_id not in IDS:
        raise HTTPException(404, "Extension not found.")
    ext = next(e for e in REGISTRY if e["id"] == ext_id)
    if ext["required"] and not body.enabled:
        raise HTTPException(409, f"{ext['name']} is a core part of Hive Code and can't be disabled.")
    prefs = dict(user.preferences or {})
    exts = dict(prefs.get("extensions") or {})
    exts[ext_id] = body.enabled
    prefs["extensions"] = exts
    user.preferences = prefs
    db.commit()
    return {"id": ext_id, "enabled": body.enabled}
