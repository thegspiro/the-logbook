"""The website editor's pictures of its pages, for the shorts that open it.

The editor asks for a page drawn with whatever is in its form (POST
/public-site/draft-page). Each short's own script already answers as the
website for the department on camera; these two functions let it answer for a
draft as well, with the handlers that draw the real one:

    merged = form_over(settings, form, page)   # the draft's settings
    site = <the script's own patching>(merged)
    answer = draw(site, page, db)              # what the endpoint returns

``empty_db`` is a department with nothing in any table, for the pages a short
has no records for.
"""

import asyncio
from dataclasses import replace
from types import SimpleNamespace
from typing import Any

PREVIEW = "/api/v1/public-site/preview"


class Refused(Exception):
    """The form holds something the endpoint would not accept."""

    def __init__(self, detail: list[dict[str, Any]]) -> None:
        super().__init__("refused")
        self.detail = detail


def form_over(
    settings: dict[str, Any], form: dict[str, Any], page: str
) -> dict[str, Any]:
    """*settings* as ``draft_page`` would have them: the form's values over
    them, and the page's own switch on."""
    from pydantic import ValidationError

    import app.api.public.site as site
    from app.schemas.public_site import PublicSiteDraft

    try:
        payload = PublicSiteDraft.model_validate({"page": page, "settings": form})
    except ValidationError as exc:
        raise Refused(
            [{"loc": ["body", *e["loc"]], "msg": e["msg"]} for e in exc.errors()]
        ) from exc
    merged = {**settings, **payload.settings.model_dump(exclude_unset=True)}
    switch = site._PAGE_SWITCHES[page]
    if switch is not None:
        merged[switch] = True
    return merged


def draw(site: Any, page: str, db: Any) -> dict[str, Any]:
    """*page* as a draft, from a ``site`` whose ``_site`` holds the draft's row."""
    found = site._site

    async def drafting(session: Any) -> Any:
        the_site = await found(session)
        return replace(
            the_site,
            preview=site._Preview(
                organization_id=str(the_site.org.id),
                base=PREVIEW,
                draft_base=f"{PREVIEW}/draft-",
                draft=the_site.row,
            ),
        )

    site._site = drafting
    try:
        response = asyncio.run(
            site._DRAFT_PAGES[page](
                request=SimpleNamespace(
                    headers={}, url=SimpleNamespace(path=f"{PREVIEW}/draft-page")
                ),
                db=db,
            )
        )
    finally:
        site._site = found
    return {
        "status": response.status_code,
        "html": response.body.decode(),
        "css": site._STYLESHEET.decode(),
    }


def refusal(refused: Refused) -> dict[str, Any]:
    return {"status": 422, "detail": refused.detail}


class _EmptyDb:
    def __init__(self, session: Any) -> None:
        self.session = session
        self.info: dict[str, Any] = {}

    async def execute(self, statement: Any) -> Any:
        return self.session.execute(statement)

    async def scalar(self, statement: Any) -> Any:
        return self.session.scalar(statement)

    async def scalars(self, statement: Any) -> Any:
        return self.session.scalars(statement)

    async def get(self, model: Any, key: Any) -> Any:
        return self.session.get(model, key)


_STATE: dict[str, Any] = {}


def tables(engine: Any) -> None:
    """Every table a page of the website reads."""
    from app.core.database import Base
    from app.models.event import Event
    from app.models.event_request import EventRequest
    from app.models.forms import Form, FormIntegration
    from app.models.grant import FundraisingCampaign
    from app.models.location import Location
    from app.models.minute import MinutesPublicCopy
    from app.models.public_site import PublicSitePost, PublicSiteSettings

    Base.metadata.create_all(
        engine,
        tables=[
            model.__table__
            for model in (
                Event,
                EventRequest,
                Form,
                FormIntegration,
                FundraisingCampaign,
                Location,
                MinutesPublicCopy,
                PublicSitePost,
                PublicSiteSettings,
            )
        ],
    )


class NoPhotos:
    """A website nobody has added a photo to, in place of
    PublicSitePhotoService. Shared, so a page that starts asking for another
    kind of photo is answered here once rather than in every short."""

    def __init__(self, _db: Any) -> None:
        pass

    async def slot_photos(self, _org: str) -> dict[str, Any]:
        return {}

    async def post_photos(self, _org: str, _ids: Any) -> dict[str, Any]:
        return {}

    async def text_photos(self, _org: str, _ids: Any) -> dict[str, Any]:
        return {}


def empty_db() -> Any:
    if "db" not in _STATE:
        from sqlalchemy import create_engine
        from sqlalchemy.orm import Session

        engine = create_engine("sqlite://")
        tables(engine)
        _STATE["db"] = _EmptyDb(Session(engine))
    return _STATE["db"]
