"""A page of the public website drawn with settings nobody has saved.

The editor shows it beside the boxes being typed in. What matters is that
drawing one never writes the settings it was given, is answered only to
members who manage the website, and shows a page before it is switched on.
"""

import re

import pytest
from sqlalchemy import delete, select

from app.api.public import site
from app.models.public_site import PublicSiteSettings
from app.services.public_site_station import PRESETS
from tests.test_public_site_news import _no_cached_logo, _site_with_posts
from tests.test_public_site_preview import PREVIEW, PUBLIC, _client, _manager, _member

__all__ = ["_no_cached_logo"]

DRAFT = PREVIEW.removesuffix("preview") + "draft-page"


def _draft(page: str, **settings) -> dict:
    return {"page": page, "settings": settings}


async def _stored(db) -> PublicSiteSettings:
    db.expire_all()
    return (await db.execute(select(PublicSiteSettings))).scalar_one()


@pytest.mark.integration
@pytest.mark.usefixtures("_no_cached_logo")
class TestADraftPage:
    async def test_draws_what_was_sent_and_saves_none_of_it(self, db_session):
        org = await _site_with_posts(
            db_session, tagline="Since 1947", welcome_text="Kept as it is."
        )
        async with _manager(db_session, org) as client:
            draft = await client.post(DRAFT, json=_draft("home", tagline="New words"))
            public = await client.get(f"{PUBLIC}/")
        assert draft.status_code == 200
        assert "New words" in draft.text
        assert "Since 1947" not in draft.text
        assert "Kept as it is." in draft.text
        assert "Since 1947" in public.text
        assert "New words" not in public.text
        assert (await _stored(db_session)).tagline == "Since 1947"

    async def test_shows_an_emptied_box_as_empty(self, db_session):
        org = await _site_with_posts(db_session, tagline="Since 1947")
        async with _manager(db_session, org) as client:
            draft = await client.post(DRAFT, json=_draft("home", tagline=None))
        assert draft.status_code == 200
        assert "Since 1947" not in draft.text

    async def test_works_before_any_setting_was_saved(self, db_session):
        org = await _site_with_posts(db_session)
        await db_session.execute(delete(PublicSiteSettings))
        async with _manager(db_session, org) as client:
            draft = await client.post(DRAFT, json=_draft("about", about_text="Ours."))
        assert "Ours." in draft.text
        assert (await db_session.scalar(select(PublicSiteSettings))) is None

    async def test_shows_a_page_before_it_is_switched_on(self, db_session):
        org = await _site_with_posts(db_session, show_about=False, enabled=False)
        async with _manager(db_session, org) as client:
            draft = await client.post(
                DRAFT, json=_draft("about", show_about=False, about_text="Our story.")
            )
            saved = await client.get(f"{PREVIEW}/about")
        assert draft.status_code == 200
        assert "Our story." in draft.text
        assert saved.status_code == 404
        assert (await _stored(db_session)).show_about is False

    @pytest.mark.parametrize(
        "page", ["home", "about", "events", "news", "join", "support", "contact"]
    )
    async def test_draws_every_page(self, db_session, page):
        org = await _site_with_posts(db_session, count=12)
        async with _manager(db_session, org) as client:
            draft = await client.post(DRAFT, json=_draft(page))
        assert draft.status_code == 200
        assert "Falls Church VFD" in draft.text
        # The editor says what it is; the page's own band would only repeat it.
        assert "Preview of the website" not in draft.text
        assert "<script" not in draft.text
        links = re.findall(r'(?:href|src)="([^"]+)"', draft.text)
        assert all(link.startswith((f"{PREVIEW}/", "#")) for link in links), links

    async def test_cannot_show_minutes_that_are_not_posted_publicly(self, db_session):
        org = await _site_with_posts(db_session)
        async with _manager(db_session, org) as client:
            draft = await client.post(DRAFT, json=_draft("minutes", show_minutes=True))
        assert draft.status_code == 404

    async def test_draws_the_station_in_colors_not_saved(self, db_session):
        org = await _site_with_posts(
            db_session, theme="station", apparatus_color=PRESETS[0]["apparatus_color"]
        )
        async with _manager(db_session, org) as client:
            draft = await client.post(
                DRAFT, json=_draft("home", apparatus_color="#cbdd2a")
            )
            look = re.search(r'href="([^"]*draft-look[^"]*)"', draft.text)
            sheet = await client.get(look.group(1).replace("&amp;", "&"))
            font = re.search(r'url\("([^"]+)"\)', sheet.text)
            served = await client.get(font.group(1))
            bad = await client.get(
                look.group(1).split("?")[0], params={"door_color": "red;}"}
            )
        assert sheet.status_code == 200
        assert "#cbdd2a" in sheet.text
        assert "animation: none !important" in sheet.text
        assert served.headers["content-type"] == "font/woff2"
        assert bad.status_code == 422

    async def test_refuses_what_a_save_would_refuse(self, db_session):
        org = await _site_with_posts(db_session)
        async with _manager(db_session, org) as client:
            link = await client.post(
                DRAFT, json=_draft("support", paypal_url="https://example.com/pay")
            )
            theme = await client.post(DRAFT, json=_draft("home", theme=None))
            page = await client.post(DRAFT, json=_draft("../users"))
        assert [link.status_code, theme.status_code, page.status_code] == [
            422,
            400,
            422,
        ]

    async def test_is_for_members_who_manage_the_website(self, db_session):
        org = await _site_with_posts(db_session)
        async with _client(db_session, _member(org, "events.view")) as client:
            draft = await client.post(DRAFT, json=_draft("home"))
        assert draft.status_code == 403
        assert "Falls Church VFD" not in draft.text
        assert site._PREVIEW_KEY not in db_session.info
