"""The public website's History pages.

Pinned:

* a History page is served only while the website's own switch is on, the
  History module is on, *and* History has that part switched on for the
  public. The website's switch opens nothing History holds back;
* everything shown is read from the cleared public copy, through History's
  own public service: a draft, a withdrawn record and a member-only field
  never reach a page;
* the Honor Roll on its own names the fallen and opens nobody's page;
* a biography reaches the page through the archive's Markdown renderer, and
  every other value as text;
* the portal API being off changes nothing here.
"""

from datetime import date
from typing import Any

import pytest
from starlette.requests import Request

from app.api.public import site
from app.api.v1.endpoints import public_site as endpoints
from app.models.history import DatePrecision, FieldVisibility
from app.models.public_site import PublicSiteSettings
from app.services import branding_service
from app.services.history_event_service import HistoryEventService
from app.services.history_service import HistoryService
from app.services.public_site_history import written_date
from tests.test_history_events import _event, _person
from tests.test_history_public import _enable_modules, _go_public
from tests.test_history_public import _site as _department
from tests.test_history_public import _switch, _withdraw

ALL_OFF = {
    "people": False,
    "honor_roll": False,
    "timeline": False,
    "today": False,
}


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/",
            "headers": [],
            "query_string": b"",
        }
    )


def _text(response) -> str:
    return response.body.decode("utf-8")


@pytest.fixture(autouse=True)
def _no_cached_logo():
    branding_service.reset_branding_cache()
    yield
    branding_service.reset_branding_cache()


@pytest.fixture
def _march_fourth(monkeypatch):
    async def today(db, organization_id):
        return date(2026, 3, 4)

    monkeypatch.setattr(site, "resolve_org_today", today)


@pytest.fixture
async def dept(db_session):
    """One department with the History module on and its portal API off:
    the website does not depend on the portal."""
    made = await _department(db_session)
    made.config.enabled = False
    await db_session.flush()
    return made


async def _website(db, dept, **fields: Any) -> PublicSiteSettings:
    values = {"enabled": True, "show_history": True, **fields}
    row = PublicSiteSettings(organization_id=dept.dept.org_id, **values)
    db.add(row)
    await db.flush()
    return row


async def _fallen(db, dept, **values: Any):
    person = await _person(
        db,
        dept.dept,
        "Brennan",
        first_name="Tom",
        is_memorial=True,
        is_line_of_duty_death=True,
        death_date=date(1911, 3, 4),
        death_date_precision=DatePrecision.DAY,
        death_date_visibility=FieldVisibility.PUBLIC,
        biography="Joined in **1902**. <script>alert(1)</script>",
        research_notes="Family letters",
        **values,
    )
    return await _go_public(db, HistoryService, person)


async def _pages(db) -> dict[str, int]:
    return {
        "history": (await site.history(_request(), db)).status_code,
        "timeline": (await site.history_timeline(_request(), None, db)).status_code,
        "honor_roll": (await site.history_honor_roll(_request(), db)).status_code,
        "people": (await site.history_people(_request(), 1, db)).status_code,
    }


@pytest.mark.unit
class TestWrittenDates:
    @pytest.mark.parametrize(
        ("value", "precision", "circa", "expected"),
        [
            ("1911-03-04", "day", False, "March 4, 1911"),
            (date(1911, 3, 4), DatePrecision.MONTH, False, "March 1911"),
            ("1911-01-01", "year", True, "c. 1911"),
            ("1911-03-04", None, False, "1911"),
            (None, "day", False, ""),
            ("not a date", "day", False, ""),
        ],
    )
    def test_only_as_much_as_is_known(self, value, precision, circa, expected):
        assert written_date(value, precision, circa) == expected


@pytest.mark.integration
class TestThreeThingsMustAllBeOn:
    async def test_historys_switches_alone_put_nothing_on_the_website(
        self, db_session, dept
    ):
        await _switch(db_session, dept)
        await _website(db_session, dept, show_history=False)
        await _fallen(db_session, dept)

        assert set((await _pages(db_session)).values()) == {404}
        assert "/history" not in _text(await site.home(_request(), db_session))

    async def test_the_websites_switch_alone_shows_nothing(self, db_session, dept):
        """History has made nothing public, so the website's switch has
        nothing to open, and offers no page."""
        await _switch(db_session, dept, **ALL_OFF)
        row = await _website(db_session, dept, public_url="https://www.example.org")
        fallen = await _fallen(db_session, dept)

        assert set((await _pages(db_session)).values()) == {404}
        person = await site.history_person(_request(), fallen.id, db_session)
        assert person.status_code == 404
        assert "Brennan" not in _text(person)
        assert "/history" not in _text(await site.home(_request(), db_session))
        assert "/history" not in _text(await site.sitemap(db_session))
        view = await endpoints._view(db_session, dept.dept.org_id, row)
        assert view.show_history is True
        assert view.history_parts_public is False

    async def test_the_history_module_off_shows_nothing(self, db_session, dept):
        await _switch(db_session, dept)
        await _website(db_session, dept)
        await _fallen(db_session, dept)
        await _enable_modules(db_session, dept.dept.org_id, history=False)

        assert set((await _pages(db_session)).values()) == {404}

    async def test_all_three_on_serves_each_part_history_has_on(self, db_session, dept):
        await _switch(db_session, dept)
        row = await _website(db_session, dept, public_url="https://www.example.org")
        fallen = await _fallen(db_session, dept)

        assert set((await _pages(db_session)).values()) == {200}
        home = _text(await site.home(_request(), db_session))
        assert 'href="/public-site/history"' in home
        landing = _text(await site.history(_request(), db_session))
        for path in ("/history/timeline", "/history/honor-roll", "/history/people"):
            assert f'href="/public-site{path}"' in landing
        sitemap = _text(await site.sitemap(db_session))
        assert "https://www.example.org/history/honor-roll" in sitemap
        assert f"https://www.example.org/history/people/{fallen.id}" in sitemap
        view = await endpoints._view(db_session, dept.dept.org_id, row)
        assert view.history_parts_public is True


@pytest.mark.integration
class TestTheHonorRollAlone:
    async def test_names_the_fallen_and_opens_nobodys_page(self, db_session, dept):
        await _switch(db_session, dept, **{**ALL_OFF, "honor_roll": True})
        await _website(db_session, dept, public_url="https://www.example.org")
        fallen = await _fallen(db_session, dept)

        assert await _pages(db_session) == {
            "history": 200,
            "timeline": 404,
            "honor_roll": 200,
            "people": 404,
        }
        roll = _text(await site.history_honor_roll(_request(), db_session))
        assert "Tom Brennan" in roll
        assert "March 4, 1911" in roll
        assert f"/history/people/{fallen.id}" not in roll
        person = await site.history_person(_request(), fallen.id, db_session)
        assert person.status_code == 404
        sitemap = _text(await site.sitemap(db_session))
        assert "/history/people" not in sitemap
        landing = _text(await site.history(_request(), db_session))
        assert "/history/people" not in landing
        assert "/history/timeline" not in landing


@pytest.mark.integration
class TestOnlyTheClearedCopy:
    async def test_a_persons_page(self, db_session, dept):
        await _switch(db_session, dept)
        await _website(db_session, dept, public_url="https://www.example.org")
        fallen = await _fallen(db_session, dept)

        response = await site.history_person(_request(), fallen.id, db_session)
        body = _text(response)
        assert response.status_code == 200
        assert "<h1>Tom Brennan</h1>" in body
        assert "March 4, 1911" in body
        assert "<strong>1902</strong>" in body
        assert "<script>alert(1)</script>" not in body
        assert "Family letters" not in body
        assert (
            f'<link rel="canonical" href="https://www.example.org'
            f'/history/people/{fallen.id}">'
        ) in body
        roll = _text(await site.history_honor_roll(_request(), db_session))
        assert f'href="/public-site/history/people/{fallen.id}"' in roll

    async def test_a_name_is_text(self, db_session, dept):
        await _switch(db_session, dept)
        await _website(db_session, dept)
        person = await _person(db_session, dept.dept, "<b>Smith</b>")
        await _go_public(db_session, HistoryService, person)

        body = _text(await site.history_people(_request(), 1, db_session))
        assert "<b>Smith</b>" not in body
        assert "&lt;b&gt;Smith&lt;/b&gt;" in body

    async def test_a_draft_and_a_withdrawn_person_have_no_page(self, db_session, dept):
        await _switch(db_session, dept)
        await _website(db_session, dept)
        draft = await _person(db_session, dept.dept, "Draft")
        fallen = await _fallen(db_session, dept)
        await _withdraw(db_session, fallen)

        for person in (draft, fallen):
            response = await site.history_person(_request(), person.id, db_session)
            assert response.status_code == 404
        people = _text(await site.history_people(_request(), 1, db_session))
        assert "Brennan" not in people
        assert "Draft" not in people
        assert (await site.history_people(_request(), 2, db_session)).status_code == 404


@pytest.mark.integration
class TestTimelineAndToday:
    async def test_the_timeline_a_decade_at_a_time(self, db_session, dept):
        await _switch(db_session, dept)
        await _website(db_session, dept, public_url="https://www.example.org")
        fire = await _event(db_session, dept.dept, title="Mill fire", place="Mill St")
        await _go_public(db_session, HistoryEventService, fire)
        later = await _event(
            db_session, dept.dept, title="New station", start=date(1952, 6, 1)
        )
        await _go_public(db_session, HistoryEventService, later)
        await _event(db_session, dept.dept, title="Draft fire", start=date(1915, 1, 1))
        fallen = await _fallen(db_session, dept)

        first = _text(await site.history_timeline(_request(), None, db_session))
        assert "The 1910s" in first
        assert "Mill fire" in first
        assert "Mill St" in first
        assert "March 4, 1911" in first
        assert "New station" not in first
        assert "Draft fire" not in first
        assert f'href="/public-site/history/people/{fallen.id}"' in first
        assert 'href="/public-site/history/timeline?decade=1950"' in first
        assert (
            'rel="canonical" href="https://www.example.org/history/timeline"' in first
        )

        fifties = _text(await site.history_timeline(_request(), 1950, db_session))
        assert "New station" in fifties
        assert "Mill fire" not in fifties
        assert 'rel="canonical"' not in fifties

        empty = await site.history_timeline(_request(), 1800, db_session)
        assert empty.status_code == 404

    async def test_an_empty_timeline_says_so(self, db_session, dept):
        await _switch(db_session, dept)
        await _website(db_session, dept)

        response = await site.history_timeline(_request(), None, db_session)
        assert response.status_code == 200
        assert "Nothing has been added to the timeline yet" in _text(response)

    @pytest.mark.usefixtures("_march_fourth")
    async def test_today_in_history_is_on_the_history_page(self, db_session, dept):
        await _switch(db_session, dept)
        await _website(db_session, dept)
        fire = await _event(db_session, dept.dept, title="Mill fire")
        await _go_public(db_session, HistoryEventService, fire)

        landing = _text(await site.history(_request(), db_session))
        assert "Today in history" in landing
        assert "Mill fire" in landing
        assert "115 years ago" in landing
        # On the day itself the entry's own date says which day it is.
        assert "March 4 · March 4, 1911" not in landing

        await _switch(db_session, dept, today=False)
        landing = _text(await site.history(_request(), db_session))
        assert "Today in history" not in landing
        assert "Mill fire" not in landing
