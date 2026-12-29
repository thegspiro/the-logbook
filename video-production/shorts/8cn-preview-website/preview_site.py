"""The backend's own preview pages for short 8CN, printed as JSON.

Started once by capture.spec.ts, which writes one JSON request per line and
reads one JSON answer per line (one process, because importing the backend
takes seconds and the preview tab waits on the answer):

    ["draft", <page>, <the editor's form>, <settings>, ...]
        -> {"status": 200, "html": "<the page>", "css": "<site.css>"}
           or {"status": 422, "detail": [...]}
    ["page", <address under /api/v1/public-site/preview>, <settings>]
        -> {"status": 200, "headers": {...}, "body": "<the page>"}

Each request goes through the preview's own dependency (``_previewing``) and
the website's own ``_site``, so the page is marked a preview exactly as the
server marks it, and the website's Publish switch is set aside the way the
server sets it aside. The database lookups those make are answered from the
arguments: the department, its enabled modules and the settings row as last
saved. The page itself is the handler's own output (template, context,
banner and headers).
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

MEMBERS_API = "/api/v1"
ORG_ID = "org-1"


def _org(settings: dict[str, Any]) -> Any:
    from app.models.user import Organization

    record = settings["record"]
    return Organization(
        id=ORG_ID,
        name=record["name"],
        phone=record["phone"],
        mailing_address_line1=record["address"][0],
        mailing_city=record["address"][1],
        mailing_state=record["address"][2],
        mailing_zip=record["address"][3],
        physical_address_same=True,
    )


class _Db:
    """The calls the preview makes on its database session, nothing more."""

    def __init__(self, org: Any) -> None:
        self.info: dict[str, Any] = {}
        self._org = org

    async def get(self, _model: Any, key: str) -> Any:
        return self._org if key == ORG_ID else None


def _row(settings: dict[str, Any]) -> Any:
    from app.models.public_site import PublicSiteSettings

    columns = {c.key for c in PublicSiteSettings.__table__.columns}
    return PublicSiteSettings(**{k: v for k, v in settings.items() if k in columns})


def _plain(site: Any) -> None:
    """A department with no logo and no photos on its website."""

    class NoPhotos:
        def __init__(self, _db: Any) -> None:
            pass

        async def slot_photos(self, _org: str) -> dict[str, Any]:
            return {}

        async def post_photos(self, _org: str, _ids: Any) -> dict[str, Any]:
            return {}

    async def no_logo(_db: Any) -> None:
        return None

    site._logo_version = no_logo
    site.PublicSitePhotoService = NoPhotos


async def _page(path: str, settings: dict[str, Any]) -> Any:
    import app.api.public.site as site
    from app.services.public_site_service import PUBLIC_SITE_MODULE

    row = _row(settings)

    class Modules:
        def __init__(self, _db: Any) -> None:
            pass

        async def get_enabled_modules(self, _org_id: Any) -> Any:
            return SimpleNamespace(enabled_modules=[PUBLIC_SITE_MODULE])

    class Settings:
        def __init__(self, _db: Any) -> None:
            pass

        async def settings(self, _org_id: str) -> Any:
            return row

    site.OrganizationService = Modules
    site.PublicSiteService = Settings
    _plain(site)

    db = _Db(_org(settings))
    full = f"{MEMBERS_API}{site.PREVIEW_PREFIX}{path}"
    request = SimpleNamespace(headers={}, url=SimpleNamespace(path=full))
    member = SimpleNamespace(organization_id=ORG_ID)
    marking = site._previewing(request, db=db, current_user=member)
    await marking.__anext__()
    try:
        if path == site._PREVIEW_STYLESHEET_PATH:
            return await site.stylesheet()
        handler = {"/": site.home, "/about": site.about, "/contact": site.contact}
        if path in handler:
            return await handler[path](request, db=db)
        return await site.unknown(path.lstrip("/"), request, db=db)
    finally:
        await marking.aclose()


def page(path: str, settings: dict[str, Any]) -> dict[str, Any]:
    response = asyncio.run(_page(path, settings))
    return {
        "status": response.status_code,
        "headers": dict(response.headers),
        "body": response.body.decode(),
    }


def draft(which: str, form: dict[str, Any], settings: dict[str, Any]) -> dict[str, Any]:
    """The editor's picture of one page, with its form's values unsaved."""
    import website_draft

    import app.api.public.site as site
    from app.services.public_site_service import PUBLIC_SITE_MODULE

    try:
        merged = website_draft.form_over(settings, form, which)
    except website_draft.Refused as refused:
        return website_draft.refusal(refused)
    the_site = site._Site(
        org=_org(settings),
        row=_row(merged),
        modules=frozenset({PUBLIC_SITE_MODULE}),
        history=frozenset(),
    )

    async def found_site(_db: Any) -> Any:
        return the_site

    _plain(site)
    kept = site._site
    site._site = found_site
    try:
        return website_draft.draw(site, which, website_draft.empty_db())
    finally:
        site._site = kept


COMMANDS = {"page": page, "draft": draft}

if __name__ == "__main__":
    # Loaded before the first request, so no answer waits on the import.
    importlib.import_module("app.api.public.site")

    print(json.dumps({"ready": True}), flush=True)
    for line in sys.stdin:
        if not line.strip():
            continue
        command, *args = json.loads(line)
        print(json.dumps(COMMANDS[command](*args)), flush=True)
