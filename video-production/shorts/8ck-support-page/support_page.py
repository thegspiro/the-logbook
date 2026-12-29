"""The backend's own answers for short 8CK, printed as JSON.

Started once by capture.spec.ts, which writes one JSON request per line and
reads one JSON answer per line (one process, because importing the backend
takes seconds and a save in the footage waits on the answer):

    ["draft", <page>, <the editor's form>, <settings>, ...]
        -> {"status": 200, "html": "<the page>", "css": "<site.css>"}
           or {"status": 422, "detail": [...]}
    ["validate", <settings PUT body>]
        -> {"ok": true} or {"ok": false, "status": 422, "body": {...}}
    ["render", <settings>, <campaigns>]
        -> {"status": 200, "html": "<the Support page>", "css": "<site.css>"}

``validate`` runs the body through PublicSiteSettingsUpdate, the schema the
PUT endpoint declares, and words a refusal as main.py's validation handler
does, so the capture's mock refuses exactly what the server would. ``render``
calls the /support page handler itself, with the database lookups it makes
answered from the arguments, so the page is the template, the context and the
goal figures the website serves to a visitor.
"""

import asyncio
import importlib
import json
import sys
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from typing import Any

# Run with -I, so the backend is put on the path here rather than by PYTHONPATH.
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "lib"))

_PREFIX = "Value error, "


def validate(body: dict[str, Any]) -> dict[str, Any]:
    from pydantic import ValidationError

    from app.schemas.public_site import PublicSiteSettingsUpdate

    try:
        PublicSiteSettingsUpdate.model_validate(body)
    except ValidationError as exc:
        detail = []
        for err in exc.errors():
            message = str(err.get("msg", ""))
            message = message.removeprefix(_PREFIX)
            field = ".".join(str(part) for part in err.get("loc", ()))
            detail.append({"field": field, "message": message})
        return {
            "ok": False,
            "status": 422,
            "body": {"detail": detail, "code": "VALIDATION_FAILED"},
        }
    return {"ok": True}


def _patch(settings: dict[str, Any], campaigns: list[dict[str, Any]]) -> Any:
    import app.api.public.site as site
    from app.models.grant import FundraisingCampaign
    from app.models.public_site import PublicSiteSettings
    from app.models.user import Organization
    from app.services.public_site_fundraising import goal_view

    columns = {c.key for c in PublicSiteSettings.__table__.columns}
    row = PublicSiteSettings(**{k: v for k, v in settings.items() if k in columns})
    org = Organization(id="org-1", name=settings["department_name"])
    the_site = site._Site(
        org=org,
        row=row,
        modules=frozenset({"public_info", "grants"}),
        history=frozenset(),
    )

    async def found_site(_db: Any) -> Any:
        return the_site

    class NoPhotos:
        def __init__(self, _db: Any) -> None:
            pass

        async def slot_photos(self, _org: str) -> dict[str, Any]:
            return {}

        async def post_photos(self, _org: str, _ids: Any) -> dict[str, Any]:
            return {}

    async def no_logo(_db: Any) -> None:
        return None

    async def goals(_db: Any, _org_id: str, modules: frozenset[str]) -> list[Any]:
        return [
            goal_view(
                FundraisingCampaign(
                    **{
                        **campaign,
                        "goal_amount": Decimal(campaign["goal_amount"]),
                        "current_amount": Decimal(campaign["current_amount"]),
                    }
                )
            )
            for campaign in campaigns
        ]

    site._site = found_site
    site._logo_version = no_logo
    site.PublicSitePhotoService = NoPhotos
    site.website_goals = goals
    return site


def render(settings: dict[str, Any], campaigns: list[dict[str, Any]]) -> dict[str, Any]:
    site = _patch(settings, campaigns)
    # No mapped header: the page is reached at the backend's own prefix
    # (/public-site/support), so its links and stylesheet carry that prefix.
    request = SimpleNamespace(headers={})
    response = asyncio.run(site.support(request, db=None))
    return {
        "status": response.status_code,
        "html": response.body.decode(),
        "css": site._STYLESHEET.decode(),
    }


def draft(
    which: str,
    form: dict[str, Any],
    settings: dict[str, Any],
    campaigns: list[dict[str, Any]],
) -> dict[str, Any]:
    """The editor's picture of one page, with its form's values unsaved."""
    import website_draft

    try:
        merged = website_draft.form_over(settings, form, which)
    except website_draft.Refused as refused:
        return website_draft.refusal(refused)
    return website_draft.draw(
        _patch(merged, campaigns), which, website_draft.empty_db()
    )


COMMANDS = {"validate": validate, "render": render, "draft": draft}

if __name__ == "__main__":
    # Loaded before the first request, so no answer waits on the import.
    importlib.import_module("app.api.public.site")

    print(json.dumps({"ready": True}), flush=True)
    for line in sys.stdin:
        command, *args = json.loads(line)
        print(json.dumps(COMMANDS[command](*args)), flush=True)
