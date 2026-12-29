"""The backend's own answers for short 8FJ, printed as JSON.

Started once by capture.spec.ts, which writes one JSON request per line and
reads one JSON answer per line (one process, because importing the backend
takes seconds and a save in the footage waits on the answer):

    ["draft", <page>, <the editor's form>, <settings>, ...]
        -> {"status": 200, "html": "<the page>", "css": "<site.css>"}
           or {"status": 422, "detail": [...]}
    ["site", <website settings PUT body>]
        -> {"ok": true, "fields": {...}} or {"ok": false, "errors": [...]}
    ["seed", <posts>]
        -> {"ok": true}
    ["list"]
        -> the GET /public-site/posts body
    ["create", <POST body>] / ["update", <post id>, <PATCH body>]
        -> {"ok": true, "post": {...}} or {"ok": false, "errors": [...]}
    ["page", "news" | "home" | "post", <website settings>, <slug or null>]
        -> {"status": 200 or 404, "html": "<the page>", "css": "<site.css>"}

The posts live in an in-memory SQLite database for the life of the process.
``create`` and ``update`` validate the body with the schema the endpoint
declares and then run ``PublicSiteNewsService`` against that database, so the
address cut from the title, the first-published date and the date kept when a
post goes back to draft and is published again are the backend's. ``page``
calls the website's own /news, / and /news/<slug> handlers on the same rows,
so which posts are listed, and in what order, is the backend's too.
"""

import asyncio
import importlib
import json
import sys
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any, AsyncIterator

# Run with -I, so the backend is put on the path here rather than by PYTHONPATH.
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "lib"))

ORG_ID = "org-1"
USER_ID = "user-1"


class _Db:
    """The AsyncSession calls the service and the handlers make, run on a
    sync session."""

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

    async def delete(self, row: Any) -> None:
        self.session.delete(row)

    def expunge(self, row: Any) -> None:
        self.session.expunge(row)

    async def refresh(self, row: Any) -> None:
        self.session.refresh(row)

    async def commit(self) -> None:
        self.session.commit()

    @asynccontextmanager
    async def begin_nested(self) -> AsyncIterator[None]:
        with self.session.begin_nested():
            yield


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

    try:
        update = PublicSiteSettingsUpdate.model_validate(body)
    except ValidationError as exc:
        return {"ok": False, "errors": [str(e.get("msg", "")) for e in exc.errors()]}
    return {"ok": True, "fields": update.model_dump(exclude_unset=True, mode="json")}


def seed(posts: list[dict[str, Any]]) -> dict[str, Any]:
    """Posts written before the short begins. Each names how many days ago it
    was written and, when it was ever published, how many days ago that was."""
    from app.models.public_site import PublicSitePost
    from app.services.public_site_news_service import slugify

    now = datetime.now(timezone.utc).replace(microsecond=0)
    db = _db()
    for p in posts:
        published = p.get("published_days_ago")
        db.add(
            PublicSitePost(
                id=p["id"],
                organization_id=ORG_ID,
                title=p["title"],
                slug=slugify(p["title"]),
                body=p["body"],
                status=p["status"],
                published_at=(
                    None if published is None else now - timedelta(days=published)
                ),
                created_by=USER_ID,
                updated_by=USER_ID,
                created_at=now - timedelta(days=p["written_days_ago"]),
                updated_at=now - timedelta(days=p["written_days_ago"]),
            )
        )
    db.session.commit()
    return {"ok": True}


def _view(post: Any) -> dict[str, Any]:
    from app.schemas.public_site import PublicSitePostView

    return PublicSitePostView.model_validate(post, from_attributes=True).model_dump(
        mode="json"
    )


def list_posts() -> dict[str, Any]:
    from app.services.public_site_news_service import PublicSiteNewsService

    posts, total = asyncio.run(PublicSiteNewsService(_db()).list_posts(ORG_ID))
    return {"posts": [_view(p) for p in posts], "total": total, "skip": 0, "limit": 50}


def _write(schema: Any, body: dict[str, Any], run: Any) -> dict[str, Any]:
    from pydantic import ValidationError

    try:
        payload = schema.model_validate(body)
    except ValidationError as exc:
        return {"ok": False, "errors": [str(e.get("msg", "")) for e in exc.errors()]}
    db = _db()

    async def go() -> Any:
        try:
            post = await run(payload)
        except ValueError as exc:
            return {"ok": False, "errors": [str(exc)]}
        await db.commit()
        await db.refresh(post)
        return {"ok": True, "post": _view(post)}

    return asyncio.run(go())


def create(body: dict[str, Any]) -> dict[str, Any]:
    from app.schemas.public_site import PublicSitePostCreate
    from app.services.public_site_news_service import PublicSiteNewsService

    service = PublicSiteNewsService(_db())
    # As create_public_site_post passes it: the whole payload.
    return _write(
        PublicSitePostCreate,
        body,
        lambda p: service.create_post(ORG_ID, p.model_dump(), USER_ID),
    )


def update(post_id: str, body: dict[str, Any]) -> dict[str, Any]:
    from app.schemas.public_site import PublicSitePostUpdate
    from app.services.public_site_news_service import PublicSiteNewsService

    service = PublicSiteNewsService(_db())
    # As update_public_site_post passes it: only the fields sent.
    return _write(
        PublicSitePostUpdate,
        body,
        lambda p: service.update_post(
            ORG_ID, post_id, p.model_dump(exclude_unset=True), USER_ID
        ),
    )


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


# No mapped header: the pages are reached at the backend's own prefix
# (/public-site/...), so their links and stylesheet carry that prefix.
_REQUEST = SimpleNamespace(headers={})


def page(which: str, settings: dict[str, Any], slug: Any) -> dict[str, Any]:
    site = _patch(settings)
    db = _db()
    if which == "news":
        response = asyncio.run(site.news(_REQUEST, page_text="1", db=db))
    elif which == "post":
        response = asyncio.run(site.news_post(str(slug), _REQUEST, db=db))
    else:
        response = asyncio.run(site.home(_REQUEST, db=db))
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
    "site": site_update,
    "seed": seed,
    "list": list_posts,
    "create": create,
    "update": update,
    "page": page,
}

if __name__ == "__main__":
    # Loaded before the first request, so no answer waits on the import.
    importlib.import_module("app.models")
    importlib.import_module("app.api.public.site")
    importlib.import_module("app.schemas.public_site")
    importlib.import_module("app.services.public_site_news_service")

    print(json.dumps({"ready": True}), flush=True)
    for line in sys.stdin:
        command, *args = json.loads(line)
        print(json.dumps(COMMANDS[command](*args)), flush=True)
