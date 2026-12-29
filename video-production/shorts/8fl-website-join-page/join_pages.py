"""The backend's own answers for short 8FL, printed as JSON.

Started once by capture.spec.ts, which writes one JSON request per line and
reads one JSON answer per line (one process, because importing the backend
takes seconds and a save in the footage waits on the answer):

    ["draft", <page>, <the editor's form>, <settings>, ...]
        -> {"status": 200, "html": "<the page>", "css": "<site.css>"}
           or {"status": 422, "detail": [...]}
    ["forms", <forms>]
        -> {"ok": true}
    ["unpublish", <form id>]
        -> {"ok": true}
    ["site", <website settings PUT body>]
        -> {"ok": true, "fields": {...}, "stored": {...}}
           or {"ok": false, "errors": [...]}
    ["page", <website settings>]
        -> {"status": 200 or 404, "html": "<the Join page>", "css": "<site.css>"}

``forms`` writes the department's forms to an in-memory SQLite database.
``unpublish`` takes a form back to draft, as the Forms module's Unpublish
does. ``site`` runs a body through PublicSiteSettingsUpdate, the schema the
PUT endpoint declares, and then through ``PublicSiteService.update_settings`` with
the fields it sets, as the endpoint passes them, so a form id that is not one
of the department's published public forms is refused by the backend and not
by this file. ``page`` calls the website's own /join handler, whose
``PublicSiteService.form_url`` lookup runs against the same forms, so whether
the button shows, and where it points, is the backend's.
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

#: Where the members' application appears to live on camera; a linked form
#: opens there. `.invalid` can never resolve.
SHOWN_ORIGIN = "https://logbook.oakville-fire.invalid"
ORG_ID = "org-1"
USER_ID = "user-1"


class _Db:
    """The AsyncSession calls the service and the handler make, run on a sync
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


def forms(rows: list[dict[str, Any]]) -> dict[str, Any]:
    from app.models.forms import Form

    db = _db()
    for f in rows:
        db.add(
            Form(
                id=f["id"],
                organization_id=ORG_ID,
                name=f["name"],
                status=f["status"],
                is_public=f["is_public"],
                is_template=False,
                public_slug=f["slug"],
                integration_type=f.get("integration_type"),
                created_by=USER_ID,
            )
        )
    db.session.commit()
    return {"ok": True}


def unpublish(form_id: str) -> dict[str, Any]:
    from app.models.forms import Form, FormStatus

    db = _db()
    form = db.session.get(Form, form_id)
    form.status = FormStatus.DRAFT
    db.session.commit()
    return {"ok": True}


def site_update(body: dict[str, Any]) -> dict[str, Any]:
    from pydantic import ValidationError

    from app.schemas.public_site import PublicSiteSettingsUpdate
    from app.services.public_site_service import PublicSiteService

    try:
        update = PublicSiteSettingsUpdate.model_validate(body)
    except ValidationError as exc:
        return {"ok": False, "errors": [str(e.get("msg", "")) for e in exc.errors()]}
    # As update_public_site_settings passes it: only the fields sent.
    values = update.model_dump(exclude_unset=True)

    async def go() -> Any:
        try:
            return await PublicSiteService(_db()).update_settings(
                ORG_ID, values, USER_ID
            )
        except ValueError as exc:
            return str(exc)

    row = asyncio.run(go())
    if isinstance(row, str):
        _db().session.rollback()
        return {"ok": False, "errors": [row]}
    _db().session.commit()
    return {
        "ok": True,
        "fields": update.model_dump(exclude_unset=True, mode="json"),
        "stored": {
            "show_join": row.show_join,
            "join_text": row.join_text,
            "join_form_id": row.join_form_id,
        },
    }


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
        modules=frozenset({"public_info", "forms"}),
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


# No mapped header: the page is reached at the backend's own prefix
# (/public-site/...), so its links and stylesheet carry that prefix.
_REQUEST = SimpleNamespace(headers={})


def page(settings: dict[str, Any]) -> dict[str, Any]:
    site = _patch(settings)
    response = asyncio.run(site.join(_REQUEST, db=_db()))
    return {
        "status": response.status_code,
        "html": response.body.decode(),
        "css": site._STYLESHEET.decode(),
    }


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
    "forms": forms,
    "unpublish": unpublish,
    "site": site_update,
    "page": page,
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
