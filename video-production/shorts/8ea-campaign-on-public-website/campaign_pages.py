"""The backend's own answers for short 8EA, printed as JSON.

Started once by capture.spec.ts, which writes one JSON request per line and
reads one JSON answer per line (one process, because importing the backend
takes seconds and a save in the footage waits on the answer):

    ["validate", <campaign PUT body>]
        -> {"ok": true, "fields": {...}} or {"ok": false, "errors": [...]}
    ["support", <settings>, <campaigns>]
        -> {"status": 200, "html": "<the Support page>", "css": "<site.css>"}
    ["campaign", <settings>, <campaigns>, <slug>]
        -> {"status": 200 or 404, "html": "<the campaign's own page>"}

``validate`` runs the body through CampaignUpdate, the schema the campaign
PUT endpoint declares, and returns the snake_case fields it sets, so the
capture asserts what the server would store. ``support`` and ``campaign``
call the /support and /support/{slug} page handlers themselves, with the
database lookups they make answered from the arguments: the campaigns the
website may list are those marked for it and Active (the rule
``public_site_fundraising._listed`` puts to the database), each turned into
what the page prints by the service's own ``goal_view``.
"""

import asyncio
import importlib
import json
import sys
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Iterable, Optional

# Run with -I, so the backend is put on the path here rather than by PYTHONPATH.
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


def validate(body: dict[str, Any]) -> dict[str, Any]:
    from pydantic import ValidationError

    from app.schemas.grant import CampaignUpdate

    try:
        update = CampaignUpdate.model_validate(body)
    except ValidationError as exc:
        return {"ok": False, "errors": [str(e.get("msg", "")) for e in exc.errors()]}
    return {"ok": True, "fields": update.model_dump(exclude_unset=True, mode="json")}


def _site(settings: dict[str, Any]) -> Any:
    import app.api.public.site as site
    from app.models.public_site import PublicSiteSettings
    from app.models.user import Organization

    columns = {c.key for c in PublicSiteSettings.__table__.columns}
    row = PublicSiteSettings(**{k: v for k, v in settings.items() if k in columns})
    org = Organization(id="org-1", name=settings["department_name"])
    return site._Site(
        org=org,
        row=row,
        modules=frozenset({"public_info", "grants"}),
        history=frozenset(),
    )


def _listed(campaigns: list[dict[str, Any]]) -> list[Any]:
    from app.models.grant import FundraisingCampaign

    return [
        FundraisingCampaign(
            **{
                **campaign,
                "goal_amount": Decimal(campaign["goal_amount"]),
                "current_amount": Decimal(campaign["current_amount"]),
            }
        )
        for campaign in campaigns
        if campaign["public_page_enabled"] and campaign["status"] == "active"
    ]


def _patch(settings: dict[str, Any], campaigns: list[dict[str, Any]]) -> Any:
    import app.api.public.site as site
    from app.services.public_site_fundraising import goal_view

    the_site = _site(settings)

    async def found_site(_db: Any) -> Any:
        return the_site

    class NoPhotos:
        def __init__(self, _db: Any) -> None:
            pass

        async def slot_photos(self, _org: str) -> dict[str, Any]:
            return {}

    async def no_logo(_db: Any) -> None:
        return None

    async def goals(_db: Any, _org: str, _modules: Iterable[str]) -> list[Any]:
        return [goal_view(c) for c in _listed(campaigns)]

    async def goal(
        _db: Any,
        _org: str,
        _modules: Iterable[str],
        slug: str,
        _names_version: Optional[str] = None,
    ) -> Optional[dict[str, Any]]:
        match = [c for c in _listed(campaigns) if c.public_slug == slug]
        return goal_view(match[0]) if match else None

    site._site = found_site
    site._logo_version = no_logo
    site.PublicSitePhotoService = NoPhotos
    site.website_goals = goals
    site.website_goal = goal
    return site


# No mapped header: the pages are reached at the backend's own prefix
# (/public-site/...), so their links and stylesheet carry that prefix.
_REQUEST = SimpleNamespace(headers={})


def support(settings: dict[str, Any], campaigns: list[dict[str, Any]]) -> Any:
    site = _patch(settings, campaigns)
    response = asyncio.run(site.support(_REQUEST, db=None))
    return {
        "status": response.status_code,
        "html": response.body.decode(),
        "css": site._STYLESHEET.decode(),
    }


def campaign(
    settings: dict[str, Any], campaigns: list[dict[str, Any]], slug: str
) -> Any:
    site = _patch(settings, campaigns)
    response = asyncio.run(site.support_campaign(slug, _REQUEST, db=None))
    return {"status": response.status_code, "html": response.body.decode()}


COMMANDS = {"validate": validate, "support": support, "campaign": campaign}

if __name__ == "__main__":
    # Loaded before the first request, so no answer waits on the import.
    importlib.import_module("app.api.public.site")
    importlib.import_module("app.schemas.grant")

    print(json.dumps({"ready": True}), flush=True)
    for line in sys.stdin:
        command, *args = json.loads(line)
        print(json.dumps(COMMANDS[command](*args)), flush=True)
