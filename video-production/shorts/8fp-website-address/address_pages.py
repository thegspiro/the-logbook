"""The backend's own answers for short 8FP, printed as JSON.

Started once by capture.spec.ts, which writes one JSON request per line and
reads one JSON answer per line (one process, because importing the backend
takes seconds and a save in the footage waits on the answer):

    ["draft", <page>, <the editor's form>, <settings>, ...]
        -> {"status": 200, "html": "<the page>", "css": "<site.css>"}
           or {"status": 422, "detail": [...]}
    ["site", <website settings PUT body>]
        -> {"ok": true, "stored": {"public_url": ...}}
           or {"ok": false, "status": 422, "body": {...}}
    ["page", <website settings>, <path>]
        -> {"status": 200 or 404, "html": "<the page>", "css": "<site.css>"}
    ["robots", <website settings>]
        -> {"status": 200, "text": "<robots.txt>"}
    ["sitemap", <website settings>]
        -> {"status": 200 or 404, "body": "<sitemap.xml>"}

``site`` runs a body through PublicSiteSettingsUpdate, the schema the PUT
endpoint declares, and words a refusal as main.py's validation handler does
(the "Value error, " prefix taken off, the field named by its location), so
the capture's mock refuses exactly what the server would. A body it accepts
goes on through ``PublicSiteService.update_settings`` with the fields it sets,
as the endpoint passes them, against an in-memory database, and the address
the backend stored is returned. ``page``, ``robots`` and ``sitemap`` call the
website's own handlers for the settings as saved.
"""

import asyncio
import importlib
import json
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any

# Run with -I, so the backend is put on the path here rather than by PYTHONPATH.
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "lib"))

ORG_ID = "org-1"
USER_ID = "user-1"
_PREFIX = "Value error, "


class _Db:
    """The AsyncSession calls the service and the handlers make, run on a sync
    session."""

    def __init__(self, session: Any) -> None:
        self.session = session

    async def execute(self, statement: Any) -> Any:
        return self.session.execute(statement)

    async def scalar(self, statement: Any) -> Any:
        return self.session.scalar(statement)

    def add(self, row: Any) -> None:
        self.session.add(row)

    async def flush(self) -> None:
        self.session.flush()


_STATE: dict[str, Any] = {}


def _db() -> _Db:
    if "db" not in _STATE:
        from sqlalchemy import create_engine
        from sqlalchemy.orm import Session

        import website_draft

        engine = create_engine("sqlite://")
        website_draft.tables(engine)
        _STATE["db"] = _Db(Session(engine, expire_on_commit=False))
    return _STATE["db"]


def site_update(body: dict[str, Any]) -> dict[str, Any]:
    from pydantic import ValidationError

    from app.schemas.public_site import PublicSiteSettingsUpdate
    from app.services.public_site_service import PublicSiteService

    try:
        update = PublicSiteSettingsUpdate.model_validate(body)
    except ValidationError as exc:
        detail = []
        for err in exc.errors():
            message = str(err.get("msg", "")).removeprefix(_PREFIX)
            field = ".".join(str(part) for part in err.get("loc", ()))
            detail.append({"field": field, "message": message})
        return {
            "ok": False,
            "status": 422,
            "body": {"detail": detail, "code": "VALIDATION_FAILED"},
        }
    # As update_public_site_settings passes it: only the fields sent.
    values = update.model_dump(exclude_unset=True)
    row = asyncio.run(PublicSiteService(_db()).update_settings(ORG_ID, values, USER_ID))
    _db().session.commit()
    return {"ok": True, "stored": {"public_url": row.public_url}}


def _patch(settings: dict[str, Any]) -> Any:
    import app.api.public.site as site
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
        modules=frozenset({"public_info"}),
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
    return site


# No mapped header: the page is reached at the backend's own prefix
# (/public-site/...), so its links and stylesheet carry that prefix.
_REQUEST = SimpleNamespace(headers={})


def page(settings: dict[str, Any], path: str) -> dict[str, Any]:
    site = _patch(settings)
    handler = {"/": site.home, "/about": site.about}[path]
    response = asyncio.run(handler(_REQUEST, db=_db()))
    return {
        "status": response.status_code,
        "html": response.body.decode(),
        "css": site._STYLESHEET.decode(),
    }


def robots(settings: dict[str, Any]) -> dict[str, Any]:
    site = _patch(settings)
    response = asyncio.run(site.robots(db=_db()))
    return {"status": response.status_code, "text": response.body.decode()}


def sitemap(settings: dict[str, Any]) -> dict[str, Any]:
    site = _patch(settings)
    response = asyncio.run(site.sitemap(db=_db()))
    return {"status": response.status_code, "body": response.body.decode()}


def draft(
    which: str,
    form: dict[str, Any],
    settings: dict[str, Any],
) -> dict[str, Any]:
    """The editor's picture of one page, with its form's values unsaved."""
    import website_draft

    try:
        merged = website_draft.form_over(settings, form, which)
    except website_draft.Refused as refused:
        return website_draft.refusal(refused)
    return website_draft.draw(_patch(merged), which, _db())


COMMANDS = {
    "draft": draft,
    "site": site_update,
    "page": page,
    "robots": robots,
    "sitemap": sitemap,
}

if __name__ == "__main__":
    # Loaded before the first request, so no answer waits on the import.
    importlib.import_module("app.models")
    importlib.import_module("app.api.public.site")
    importlib.import_module("app.schemas.public_site")
    importlib.import_module("app.services.public_site_service")

    print(json.dumps({"ready": True}), flush=True)
    for line in sys.stdin:
        command, *args = json.loads(line)
        print(json.dumps(COMMANDS[command](*args)), flush=True)
