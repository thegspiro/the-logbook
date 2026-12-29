"""The backend's own answers for short 8EK, printed as JSON.

Started once by capture.spec.ts, which writes one JSON request per line and
reads one JSON answer per line (one process, because importing the backend
takes seconds and a save in the footage waits on the answer):

    ["draft", <page>, <the editor's form>, <settings>, ...]
        -> {"status": 200, "html": "<the page>", "css": "<site.css>"}
           or {"status": 422, "detail": [...]}
    ["site", <website settings PUT body>]
        -> {"ok": true, "fields": {...}} or {"ok": false, "errors": [...]}
    ["org", <organization settings PATCH body>]
        -> {"ok": true, "fields": {...}} or {"ok": false, "errors": [...]}
    ["list", <website settings>, <organization settings>, <sets>]
        -> {"status": 200 or 404, "html": "<the Minutes page>", "css": "<site.css>"}
    ["document", <website settings>, <organization settings>, <sets>, <copy id>]
        -> {"status": 200 or 404, "html": "<one set's public page>"}

``site`` and ``org`` run a body through the schema its endpoint declares
(PublicSiteSettingsUpdate, OrganizationSettingsUpdate) and return the fields it
sets, so the capture asserts what the server would store. ``list`` and
``document`` call the /minutes and /minutes/{copy_id} page handlers
themselves. Each set arrives as the printed copy's data and is narrowed by
``narrow_for_public``, as publishing does, into the snapshot a public copy
stores; the database reads the handlers make are answered from the arguments,
newest meeting first and through the service's own ``_servable`` rule, as
``MinutesPublishingService.list_public`` and ``get_public`` do.
"""

import asyncio
import importlib
import json
import sys
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Optional

# Run with -I, so the backend is put on the path here rather than by PYTHONPATH.
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "lib"))


def _validate(schema: Any, body: dict[str, Any]) -> dict[str, Any]:
    from pydantic import ValidationError

    try:
        update = schema.model_validate(body)
    except ValidationError as exc:
        return {"ok": False, "errors": [str(e.get("msg", "")) for e in exc.errors()]}
    return {"ok": True, "fields": update.model_dump(exclude_unset=True, mode="json")}


def site_update(body: dict[str, Any]) -> dict[str, Any]:
    from app.schemas.public_site import PublicSiteSettingsUpdate

    return _validate(PublicSiteSettingsUpdate, body)


def org_update(body: dict[str, Any]) -> dict[str, Any]:
    from app.schemas.organization import OrganizationSettingsUpdate

    return _validate(OrganizationSettingsUpdate, body)


def _copies(sets: list[dict[str, Any]]) -> list[Any]:
    from app.models.minute import MinutesPublicCopy
    from app.utils.minutes_public import narrow_for_public

    return [
        MinutesPublicCopy(
            id=s["id"],
            organization_id="org-1",
            minutes_id=s["minutes_id"],
            title=s["title"],
            meeting_type=s["meeting_type"],
            meeting_date=datetime.fromisoformat(s["meeting_date"]),
            content=narrow_for_public(s["printed"]),
            posted_at=datetime.fromisoformat(s["meeting_date"]),
            under_correction_since=(
                datetime.fromisoformat(s["meeting_date"])
                if s.get("under_correction")
                else None
            ),
            withdrawn_at=None,
        )
        for s in sets
    ]


def _patch(
    settings: dict[str, Any], org_settings: dict[str, Any], sets: list[dict[str, Any]]
) -> Any:
    import app.api.public.site as site
    from app.models.public_site import PublicSiteSettings
    from app.models.user import Organization
    from app.services.minutes_publishing_service import MinutesPublishingService
    from app.utils.minutes_settings import minutes_publishing_settings_in

    columns = {c.key for c in PublicSiteSettings.__table__.columns}
    row = PublicSiteSettings(**{k: v for k, v in settings.items() if k in columns})
    org = Organization(
        id="org-1", name=settings["department_name"], settings=org_settings
    )
    the_site = site._Site(
        org=org,
        row=row,
        modules=frozenset({"public_info", "minutes"}),
        history=frozenset(),
    )
    rules = minutes_publishing_settings_in(org_settings)
    servable = sorted(
        (c for c in _copies(sets) if MinutesPublishingService._servable(c, rules)),
        key=lambda c: c.meeting_date,
        reverse=True,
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

    class Publishing:
        def __init__(self, _db: Any) -> None:
            pass

        async def list_public(
            self, _org: str, skip: int = 0, limit: int = 50
        ) -> tuple[list[Any], int]:
            if not rules.public_posting:
                return [], 0
            return servable[skip : skip + limit], len(servable)

        async def get_public(self, _org: str, copy_id: str) -> Optional[Any]:
            return next((c for c in servable if c.id == copy_id), None)

    site._site = found_site
    site._logo_version = no_logo
    site.PublicSitePhotoService = NoPhotos
    site.MinutesPublishingService = Publishing
    return site


# No mapped header: the pages are reached at the backend's own prefix
# (/public-site/...), so their links and stylesheet carry that prefix.
_REQUEST = SimpleNamespace(headers={})


def minutes_list(
    settings: dict[str, Any], org_settings: dict[str, Any], sets: list[dict[str, Any]]
) -> dict[str, Any]:
    site = _patch(settings, org_settings, sets)
    response = asyncio.run(site.minutes(_REQUEST, page_text="1", db=None))
    return {
        "status": response.status_code,
        "html": response.body.decode(),
        "css": site._STYLESHEET.decode(),
    }


def minutes_document(
    settings: dict[str, Any],
    org_settings: dict[str, Any],
    sets: list[dict[str, Any]],
    copy_id: str,
) -> dict[str, Any]:
    site = _patch(settings, org_settings, sets)
    response = asyncio.run(site.minutes_document(copy_id, _REQUEST, db=None))
    return {"status": response.status_code, "html": response.body.decode()}


def draft(
    which: str,
    form: dict[str, Any],
    settings: dict[str, Any],
    org_settings: dict[str, Any],
    sets: list[dict[str, Any]],
) -> dict[str, Any]:
    """The editor's picture of one page, with its form's values unsaved."""
    import website_draft

    try:
        merged = website_draft.form_over(settings, form, which)
    except website_draft.Refused as refused:
        return website_draft.refusal(refused)
    return website_draft.draw(
        _patch(merged, org_settings, sets), which, website_draft.empty_db()
    )


COMMANDS = {
    "draft": draft,
    "site": site_update,
    "org": org_update,
    "list": minutes_list,
    "document": minutes_document,
}

if __name__ == "__main__":
    # Loaded before the first request, so no answer waits on the import.
    importlib.import_module("app.api.public.site")
    importlib.import_module("app.schemas.public_site")
    importlib.import_module("app.schemas.organization")

    print(json.dumps({"ready": True}), flush=True)
    for line in sys.stdin:
        command, *args = json.loads(line)
        print(json.dumps(COMMANDS[command](*args)), flush=True)
