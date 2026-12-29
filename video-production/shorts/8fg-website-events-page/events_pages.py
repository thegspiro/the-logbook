"""The backend's own answers for short 8FG, printed as JSON.

Started once by capture.spec.ts, which writes one JSON request per line and
reads one JSON answer per line (one process, because importing the backend
takes seconds and a save in the footage waits on the answer):

    ["draft", <page>, <the editor's form>, <settings>, ...]
        -> {"status": 200, "html": "<the page>", "css": "<site.css>"}
           or {"status": 422, "detail": [...]}
    ["site", <website settings PUT body>]
        -> {"ok": true, "fields": {...}} or {"ok": false, "errors": [...]}
    ["page", "events" | "home", <website settings>, <events>, <forms>]
        -> {"status": 200 or 404, "html": "<the page>", "css": "<site.css>"}

``site`` runs a body through PublicSiteSettingsUpdate, the schema the PUT
endpoint declares, and returns the fields it sets. ``page`` calls the website's
own /events or / handler. Nothing about which events are listed is decided
here: the events, the outreach requests linked to them and the forms are
written to an in-memory SQLite database, and the handler's own
``upcoming_public_events`` query and ``PublicSiteService.form_url`` lookup run
against it, so the type filter, the draft and cancelled rules, the past-event
cut and the outreach privacy rule are all the backend's.
"""

import asyncio
import importlib
import json
import sys
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any

# Run with -I, so the backend is put on the path here rather than by PYTHONPATH.
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "lib"))

#: Where the members' application appears to live on camera; a linked form
#: opens there. `.invalid` can never resolve.
SHOWN_ORIGIN = "https://logbook.oakville-fire.invalid"
ORG_ID = "org-1"


def site_update(body: dict[str, Any]) -> dict[str, Any]:
    from pydantic import ValidationError

    from app.schemas.public_site import PublicSiteSettingsUpdate

    try:
        update = PublicSiteSettingsUpdate.model_validate(body)
    except ValidationError as exc:
        return {"ok": False, "errors": [str(e.get("msg", "")) for e in exc.errors()]}
    return {"ok": True, "fields": update.model_dump(exclude_unset=True, mode="json")}


class _Db:
    """The two AsyncSession calls the handlers make, run on a sync session."""

    def __init__(self, session: Any) -> None:
        self.session = session

    async def execute(self, statement: Any) -> Any:
        return self.session.execute(statement)

    async def scalar(self, statement: Any) -> Any:
        return self.session.scalar(statement)


def _database(events: list[dict[str, Any]], forms: list[dict[str, Any]]) -> _Db:
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session

    import website_draft
    from app.models.event import Event
    from app.models.event_request import EventRequest
    from app.models.forms import Form
    from app.models.location import Location

    engine = create_engine("sqlite://")
    website_draft.tables(engine)
    session = Session(engine)
    # A place picked from the department's locations: one row per name, as
    # the locations table holds it.
    places = {
        name: f"loc-{index}"
        for index, name in enumerate(
            sorted({e["place"] for e in events if e.get("place")})
        )
    }
    for name, location_id in places.items():
        session.add(Location(id=location_id, organization_id=ORG_ID, name=name))
    for e in events:
        location_id = places.get(e.get("place") or "")
        session.add(
            Event(
                id=e["id"],
                organization_id=ORG_ID,
                title=e["title"],
                description=e.get("description"),
                event_type=e["event_type"],
                start_datetime=datetime.fromisoformat(e["start"]),
                end_datetime=datetime.fromisoformat(e["end"]),
                location=e.get("location"),
                location_id=location_id,
                location_details=e.get("location_details"),
                is_draft=bool(e.get("is_draft")),
                is_cancelled=bool(e.get("is_cancelled")),
                created_by="user-1",
            )
        )
        if e.get("requested_by"):
            # The outreach request it was scheduled from, linked as the
            # Schedule action links it (EventRequest.event_id).
            session.add(
                EventRequest(
                    id=f"req-{e['id']}",
                    organization_id=ORG_ID,
                    contact_name=e["requested_by"],
                    outreach_type="station_tour",
                    description=e["intake"],
                    event_id=e["id"],
                )
            )
    for f in forms:
        session.add(
            Form(
                id=f["id"],
                organization_id=ORG_ID,
                name=f["name"],
                status="published",
                is_public=True,
                is_template=False,
                public_slug=f["slug"],
                created_by="user-1",
            )
        )
    session.commit()
    return _Db(session)


def _patch(settings: dict[str, Any]) -> Any:
    import app.api.public.site as site
    import app.services.public_site_service as site_service
    from app.models.public_site import PublicSiteSettings
    from app.models.user import Organization

    columns = {c.key for c in PublicSiteSettings.__table__.columns}
    row = PublicSiteSettings(**{k: v for k, v in settings.items() if k in columns})
    org = Organization(
        id=ORG_ID,
        name=settings["department_name"],
        timezone=settings["timezone"],
        settings={},
    )
    the_site = site._Site(
        org=org,
        row=row,
        modules=frozenset({"public_info", "events", "forms"}),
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

    site._site = found_site
    site._logo_version = no_logo
    site.PublicSitePhotoService = NoPhotos
    site_service.app_settings.FRONTEND_URL = SHOWN_ORIGIN
    return site


# No mapped header: the pages are reached at the backend's own prefix
# (/public-site/...), so their links and stylesheet carry that prefix.
_REQUEST = SimpleNamespace(headers={})


def page(
    which: str,
    settings: dict[str, Any],
    events: list[dict[str, Any]],
    forms: list[dict[str, Any]],
) -> dict[str, Any]:
    site = _patch(settings)
    db = _database(events, forms)
    handler = site.events if which == "events" else site.home
    response = asyncio.run(handler(_REQUEST, db=db))
    return {
        "status": response.status_code,
        "html": response.body.decode(),
        "css": site._STYLESHEET.decode(),
    }


def draft(
    which: str,
    form: dict[str, Any],
    settings: dict[str, Any],
    events: list[dict[str, Any]],
    forms: list[dict[str, Any]],
) -> dict[str, Any]:
    """The editor's picture of one page, with its form's values unsaved."""
    import website_draft

    try:
        merged = website_draft.form_over(settings, form, which)
    except website_draft.Refused as refused:
        return website_draft.refusal(refused)
    return website_draft.draw(_patch(merged), which, _database(events, forms))


COMMANDS = {"site": site_update, "page": page, "draft": draft}

if __name__ == "__main__":
    # Loaded before the first request, so no answer waits on the import.
    importlib.import_module("app.models")
    importlib.import_module("app.api.public.site")
    importlib.import_module("app.schemas.public_site")

    print(json.dumps({"ready": True}), flush=True)
    for line in sys.stdin:
        command, *args = json.loads(line)
        print(json.dumps(COMMANDS[command](*args)), flush=True)
