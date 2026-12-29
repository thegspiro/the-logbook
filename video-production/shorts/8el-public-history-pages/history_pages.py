"""The backend's own answers for short 8EL, printed as JSON.

Started once by capture.spec.ts, which writes one JSON request per line and
reads one JSON answer per line (one process, because importing the backend
takes seconds and a save in the footage waits on the answer):

    ["draft", <page>, <the editor's form>, <settings>, ...]
        -> {"status": 200, "html": "<the page>", "css": "<site.css>"}
           or {"status": 422, "detail": [...]}
    ["site", <website settings PUT body>]
        -> {"ok": true, "fields": {...}} or {"ok": false, "errors": [...]}
    ["history", <History public-settings PUT body>]
        -> {"ok": true, "fields": {...}} or {"ok": false, "errors": [...]}
    ["parts", <History switches>]
        -> {"parts": [...]}: website_history_parts for those switches
    ["page", <website settings>, <History switches>, <records>, <path>, <today>]
        -> {"status": 200 or 404, "html": "<the page>", "css": "<site.css>"}

``site`` and ``history`` run a body through the schema its endpoint declares
(PublicSiteSettingsUpdate, HistoryPublicSettingsUpdate) and return the fields
it sets. ``parts`` is the backend's own ``website_history_parts``, which the
website settings' ``history_parts_public`` is read from. ``page`` calls the
website's own /history handlers.

Each record arrives as its live catalogue fields and the state the archive
left it in, and is built into the backend's model. A record published to the
public is given the cleared copy its own service's ``_public_snapshot`` makes
from those fields, as ``publish`` does; an edit made after that ("later") is
applied to the live fields only, which is a change still waiting for the
clearance list. A draft has no copy, and a withdrawn record (unpublished back
to members) loses its copy, as ``unpublish`` does. The public service's
database reads are answered from these rows by the same rule its queries
state: the organization's rows at the public level with a cleared copy.
"""

import asyncio
import importlib
import json
import sys
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Callable

# Run with -I, so the backend is put on the path here rather than by PYTHONPATH.
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "lib"))

ORG = "org-1"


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


def history_update(body: dict[str, Any]) -> dict[str, Any]:
    from app.schemas.history import HistoryPublicSettingsUpdate

    return _validate(HistoryPublicSettingsUpdate, body)


def _settings(switches: dict[str, bool]) -> Any:
    from app.models.history import HistoryPublicSettings
    from app.services.history_public_service import SWITCHES

    return HistoryPublicSettings(
        organization_id=ORG,
        **{field: bool(switches.get(name)) for name, field in SWITCHES.items()},
    )


def _field_value(key: str, value: Any) -> Any:
    from app.models.history import DatePrecision, FieldVisibility

    if value is None:
        return None
    if key.endswith("_date"):
        return date.fromisoformat(value)
    if key.endswith("_precision"):
        return DatePrecision(value)
    if key.endswith("_visibility"):
        return FieldVisibility(value)
    return value


def _build(spec: dict[str, Any]) -> Any:
    from app.models.history import (
        HistoricalMember,
        HistoryEvent,
        HistoryMedia,
        HistoryMediaFile,
        MediaFileRole,
        MediaKind,
        PublicationLevel,
    )
    from app.services.history_event_service import HistoryEventService
    from app.services.history_media_service import HistoryMediaService
    from app.services.history_service import HistoryService

    model, service = {
        "person": (HistoricalMember, HistoryService),
        "event": (HistoryEvent, HistoryEventService),
        "media": (HistoryMedia, HistoryMediaService),
    }[spec["kind"]]
    fields = {k: _field_value(k, v) for k, v in spec["fields"].items()}
    extra: dict[str, Any] = {}
    if spec["kind"] == "media":
        extra["kind"] = MediaKind(spec["media_kind"])
    item = model(id=spec["id"], organization_id=ORG, **fields, **extra)
    if spec["kind"] == "media":
        # A recording keeps its file like any other item; the website is
        # what declines to play it.
        item.files = [
            HistoryMediaFile(
                id=f"{spec['id']}-{role.value}",
                role=role,
                file_path=f"history/{spec['id']}/{role.value}",
                mime_type="audio/mpeg",
                size_bytes=1,
                sha256="0" * 64,
            )
            for role in (MediaFileRole.ORIGINAL, MediaFileRole.DISPLAY)
        ]
    state = spec["state"]
    item.publication_level = PublicationLevel.DRAFT
    item.public_snapshot = None
    if state in ("public", "withdrawn"):
        item.public_snapshot = service(None)._public_snapshot(item)
        item.publication_level = PublicationLevel.PUBLIC
    for key, value in (spec.get("later") or {}).items():
        setattr(item, key, _field_value(key, value))
    if state == "withdrawn":
        item.publication_level = PublicationLevel.MEMBERS
        item.public_snapshot = None
    return item


def _patch(switches: dict[str, bool], records: list[dict[str, Any]]) -> None:
    from app.models.history import PublicationLevel
    from app.services import history_public_service as public_service
    from app.services.history_public_service import HistoryPublicService

    rows = [_build(spec) for spec in records]

    def public(name: str, organization_id: str) -> list[Any]:
        # HistoryPublicService._is_public, over these rows.
        return [
            row
            for row in rows
            if isinstance(row, public_service._KINDS[name].model)
            and row.organization_id == str(organization_id)
            and row.publication_level == PublicationLevel.PUBLIC
            and row.public_snapshot is not None
        ]

    async def settings(_self: Any, _org: str) -> Any:
        return _settings(switches)

    def add(service: Any, found: Any, name: str, keep: Callable[[Any], bool]) -> None:
        if not service._may_load(found.settings, name):
            return
        kind = public_service._KINDS[name]
        getattr(found, kind.attribute).update(
            {
                str(getattr(row, kind.key)): row
                for row in public(name, found.settings.organization_id)
                if keep(row)
            }
        )

    async def load(self: Any, found: Any, name: str, *where: Any) -> None:
        # The honor roll is the one caller that passes a condition here.
        add(
            self,
            found,
            name,
            lambda row: not where
            or row.public_snapshot.get("is_line_of_duty_death") is True,
        )

    async def load_ids(self: Any, found: Any, name: str, ids: Any) -> None:
        wanted = {str(i) for i in ids if i}
        kind = public_service._KINDS[name]
        add(self, found, name, lambda row: str(getattr(row, kind.key)) in wanted)

    # What each list the short opens is sorted by: its date, undated last,
    # then its name.
    order = {
        public_service.TYPE_EVENTS: "start_date",
        public_service.TYPE_PHOTOS: "taken_date",
    }

    async def one_page(
        self: Any,
        found: Any,
        name: str,
        _order_by: Any,
        limit: int,
        offset: int,
        where: Any = None,
    ) -> tuple[list[Any], int]:
        if where is not None or name not in order:
            raise NotImplementedError(f"{name} is not a list this short opens")
        if not self._may_load(found.settings, name):
            return [], 0
        listed = sorted(
            public(name, found.settings.organization_id),
            key=lambda row: (
                str(row.public_snapshot.get(order[name]) or "9999-12-31")[:10],
                str(row.public_snapshot.get("title") or "").lower(),
                row.id,
            ),
        )
        return listed[offset : offset + limit], len(listed)

    async def no_titles(_self: Any, _org: str) -> dict[str, str]:
        return {}

    setattr(HistoryPublicService, "settings", settings)
    setattr(HistoryPublicService, "_load", load)
    setattr(HistoryPublicService, "_load_ids", load_ids)
    setattr(HistoryPublicService, "_page", one_page)
    setattr(HistoryPublicService, "_title_names", no_titles)


def website_parts(switches: dict[str, bool]) -> dict[str, Any]:
    from app.services import public_site_history as history_pages

    _patch(switches, [])
    parts = asyncio.run(
        history_pages.website_history_parts(None, ORG, {"public_info", "history"})
    )
    return {"parts": sorted(parts)}


# No mapped header: the pages are reached at the backend's own prefix
# (/public-site/...), so their links and stylesheet carry that prefix.
_REQUEST = SimpleNamespace(headers={})


def _website(
    settings: dict[str, Any],
    switches: dict[str, bool],
    records: list[dict[str, Any]],
    today: str,
) -> Any:
    import app.api.public.site as site
    from app.models.public_site import PublicSiteSettings
    from app.models.user import Organization
    from app.services import public_site_history as history_pages

    _patch(switches, records)
    columns = {c.key for c in PublicSiteSettings.__table__.columns}
    row = PublicSiteSettings(**{k: v for k, v in settings.items() if k in columns})
    org = Organization(id=ORG, name=settings["department_name"], settings={})
    modules = frozenset({"public_info", "history"})

    async def found_site(_db: Any) -> Any:
        # _site's own rule for the History parts, after its database reads.
        if not row.enabled:
            return None
        history = (
            await history_pages.website_history_parts(None, ORG, modules)
            if row.show_history
            else frozenset()
        )
        return site._Site(org=org, row=row, modules=modules, history=history)

    class NoPhotos:
        def __init__(self, _db: Any) -> None:
            pass

        async def slot_photos(self, _org: str) -> dict[str, Any]:
            return {}

        async def post_photos(self, _org: str, _ids: Any) -> dict[str, Any]:
            return {}

    async def no_logo(_db: Any) -> None:
        return None

    async def org_today(_db: Any, _org: Any) -> date:
        return date.fromisoformat(today)

    site._site = found_site
    site._logo_version = no_logo
    site.PublicSitePhotoService = NoPhotos
    site.resolve_org_today = org_today
    return site


def page(
    settings: dict[str, Any],
    switches: dict[str, bool],
    records: list[dict[str, Any]],
    path: str,
    today: str,
) -> dict[str, Any]:
    site = _website(settings, switches, records, today)

    if path == "/history":
        call = site.history(_REQUEST, db=None)
    elif path == "/history/honor-roll":
        call = site.history_honor_roll(_REQUEST, db=None)
    elif path == "/history/timeline":
        call = site.history_timeline(_REQUEST, decade_text=None, db=None)
    elif path.count("/") == 2:
        call = site.history_section(
            _REQUEST, section=path.split("/")[2], page_text="1", db=None
        )
    else:
        _, _, section, record_id = path.split("/")
        call = site.history_record(
            _REQUEST, section=section, record_id=record_id, db=None
        )
    response = asyncio.run(call)
    return {
        "status": response.status_code,
        "html": response.body.decode(),
        "css": site._STYLESHEET.decode(),
    }


def draft(
    which: str,
    form: dict[str, Any],
    settings: dict[str, Any],
    switches: dict[str, bool],
    records: list[dict[str, Any]],
    today: str,
) -> dict[str, Any]:
    """The editor's picture of one page, with its form's values unsaved."""
    import website_draft

    try:
        merged = website_draft.form_over(settings, form, which)
    except website_draft.Refused as refused:
        return website_draft.refusal(refused)
    site = _website(merged, switches, records, today)
    return website_draft.draw(site, which, website_draft.empty_db())


COMMANDS = {
    "draft": draft,
    "site": site_update,
    "history": history_update,
    "parts": website_parts,
    "page": page,
}

if __name__ == "__main__":
    # Loaded before the first request, so no answer waits on the import.
    importlib.import_module("app.api.public.site")
    importlib.import_module("app.schemas.public_site")
    importlib.import_module("app.schemas.history")
    importlib.import_module("app.services.history_service")
    importlib.import_module("app.services.history_event_service")
    importlib.import_module("app.services.history_media_service")

    print(json.dumps({"ready": True}), flush=True)
    for line in sys.stdin:
        command, *args = json.loads(line)
        print(json.dumps(COMMANDS[command](*args)), flush=True)
