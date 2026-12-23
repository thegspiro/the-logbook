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

import re
from datetime import date, datetime, timedelta, timezone
from typing import Any

import pytest
from starlette.requests import Request

from app.api.public import site
from app.api.v1.endpoints import public_site as endpoints
from app.models.history import DatePrecision, FieldVisibility, PublicationLevel
from app.models.public_site import PublicSiteSettings
from app.services import branding_service
from app.services import history_public_links as links
from app.services import public_site_history as history_pages
from app.services.history_apparatus_service import HistoryApparatusService
from app.services.history_article_service import HistoryArticleService
from app.services.history_document_service import HistoryDocumentService
from app.services.history_event_service import HistoryEventService
from app.services.history_media_service import HistoryMediaService
from app.services.history_service import HistoryService
from app.services.public_site_history import written_date
from tests.test_history_articles import _article, _landscape
from tests.test_history_articles import _photo as _block_photo
from tests.test_history_articles import _text as _block_text
from tests.test_history_documents import _upload as _upload_document
from tests.test_history_events import _apparatus, _event, _person
from tests.test_history_media import _upload as _upload_photo
from tests.test_history_public import _enable_modules, _forged, _go_public
from tests.test_history_public import _site as _department
from tests.test_history_public import _switch, _withdraw

ALL_OFF = {
    "people": False,
    "honor_roll": False,
    "photos": False,
    "documents": False,
    "events": False,
    "apparatus": False,
    "articles": False,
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
def uploads(tmp_path, monkeypatch):
    from app.services import file_storage_service

    monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
    return tmp_path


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
        "people": (await site.history_people(_request(), "1", db)).status_code,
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

        body = _text(await site.history_people(_request(), "1", db_session))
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
        people = _text(await site.history_people(_request(), "1", db_session))
        assert "Brennan" not in people
        assert "Draft" not in people
        assert (
            await site.history_people(_request(), "2", db_session)
        ).status_code == 404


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

        fifties = _text(await site.history_timeline(_request(), "1950", db_session))
        assert "New station" in fifties
        assert "Mill fire" not in fifties
        assert 'rel="canonical"' not in fifties

        empty = await site.history_timeline(_request(), "1800", db_session)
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


async def _photo_made_public(db, dept, name="parade.jpg", **kwargs):
    photo = await _upload_photo(db, dept.dept, name=name, **kwargs)
    return await _go_public(db, HistoryMediaService, photo)


def _token(url: str) -> str:
    assert url.startswith(history_pages.FILES_PATH)
    return url[len(history_pages.FILES_PATH) :]


@pytest.mark.usefixtures("uploads")
@pytest.mark.integration
class TestRecordsWithPagesOfTheirOwn:
    async def test_each_part_answers_only_while_history_has_it_on(
        self, db_session, dept
    ):
        await _switch(db_session, dept, **{**ALL_OFF, "events": True})
        await _website(db_session, dept, public_url="https://www.example.org")
        fire = await _event(db_session, dept.dept, title="Mill fire")
        await _go_public(db_session, HistoryEventService, fire)
        photo = await _photo_made_public(db_session, dept)

        listed = await site.history_section(_request(), "events", "1", db_session)
        assert listed.status_code == 200
        assert f'href="/public-site/history/events/{fire.id}"' in _text(listed)
        for slug in ("photos", "documents", "apparatus", "articles", "no-such-part"):
            off = await site.history_section(_request(), slug, "1", db_session)
            assert off.status_code == 404
        shown = await site.history_record(_request(), "photos", photo.id, db_session)
        assert shown.status_code == 404
        landing = _text(await site.history(_request(), db_session))
        assert "/history/events" in landing
        assert "/history/photos" not in landing
        sitemap = _text(await site.sitemap(db_session))
        assert f"https://www.example.org/history/events/{fire.id}" in sitemap
        assert "/history/photos" not in sitemap

    async def test_an_event_shows_its_cleared_copy_and_links_what_is_public(
        self, db_session, dept
    ):
        await _switch(db_session, dept)
        await _website(db_session, dept)
        photo = await _photo_made_public(db_session, dept, name="crew.jpg")
        hidden = await _upload_photo(db_session, dept.dept, name="hidden.jpg")
        fire = await _event(
            db_session,
            dept.dept,
            title="Mill <b>fire</b>",
            place="Mill St",
            research_notes="A private lead",
            links={"media_ids": [photo.id, hidden.id]},
        )
        await _go_public(db_session, HistoryEventService, fire)
        await _event(db_session, dept.dept, title="Never public")

        body = _text(
            await site.history_record(_request(), "events", fire.id, db_session)
        )
        assert "Mill &lt;b&gt;fire&lt;/b&gt;" in body
        assert "<b>fire</b>" not in body
        assert "March 4, 1911" in body
        assert "Mill St" in body
        assert "A private lead" not in body
        assert f'href="/public-site/history/photos/{photo.id}"' in body
        assert hidden.id not in body
        listed = _text(
            await site.history_section(_request(), "events", "1", db_session)
        )
        assert "Never public" not in listed
        timeline = _text(await site.history_timeline(_request(), None, db_session))
        assert f'href="/public-site/history/events/{fire.id}"' in timeline

        await _switch(db_session, dept, photos=False)
        body = _text(
            await site.history_record(_request(), "events", fire.id, db_session)
        )
        assert photo.id not in body

    async def test_a_withdrawn_record_has_no_page(self, db_session, dept):
        await _switch(db_session, dept)
        await _website(db_session, dept)
        fire = await _event(db_session, dept.dept, title="Mill fire")
        fire = await _go_public(db_session, HistoryEventService, fire)
        await _withdraw(db_session, fire)

        gone = await site.history_record(_request(), "events", fire.id, db_session)
        assert gone.status_code == 404
        assert (
            await site.history_section(_request(), "events", "2", db_session)
        ).status_code == 404

    async def test_a_photo_page_and_its_file(self, db_session, dept):
        await _switch(db_session, dept)
        row = await _website(db_session, dept)
        photo = await _photo_made_public(db_session, dept)

        body = _text(
            await site.history_record(_request(), "photos", photo.id, db_session)
        )
        src = re.search(r'<img src="/public-site(/history/files/[^"]+)"', body)
        assert src is not None
        assert "/api/public" not in body
        served = await site.history_file(_token(src.group(1)), db_session)
        assert served.status_code == 200
        assert served.media_type.startswith("image/")

        # The website's own switch closes the file as well as the page.
        row.show_history = False
        await db_session.flush()
        closed = await site.history_file(_token(src.group(1)), db_session)
        assert closed.status_code == 404
        row.show_history = True
        await db_session.flush()

        # History's switch, and withdrawing the photo, each close it at once.
        await _switch(db_session, dept, photos=False)
        off = await site.history_file(_token(src.group(1)), db_session)
        assert off.status_code == 404
        await _switch(db_session, dept, photos=True)
        await _withdraw(db_session, photo)
        withdrawn = await site.history_file(_token(src.group(1)), db_session)
        assert withdrawn.status_code == 404

    async def test_a_file_link_must_be_historys_own(self, db_session, dept):
        await _switch(db_session, dept)
        await _website(db_session, dept)
        photo = await _photo_made_public(db_session, dept)
        org = dept.dept.org_id
        token = links.sign(org, links.KIND_PHOTO, photo.id, "thumbnail")
        stale = links.sign(
            org,
            links.KIND_PHOTO,
            photo.id,
            "thumbnail",
            now=datetime.now(timezone.utc) - timedelta(days=2),
        )
        elsewhere = links.sign("another-org", links.KIND_PHOTO, photo.id, "thumbnail")

        assert (await site.history_file(token, db_session)).status_code == 200
        for bad in (_forged(token), stale, elsewhere, "nonsense"):
            assert (await site.history_file(bad, db_session)).status_code == 404

    async def test_a_document_page_links_its_readable_copy(self, db_session, dept):
        await _switch(db_session, dept)
        await _website(db_session, dept)
        paper = await _upload_document(db_session, dept.dept)
        paper = await _go_public(db_session, HistoryDocumentService, paper)

        body = _text(
            await site.history_record(
                _request(), "documents", paper.document_id, db_session
            )
        )
        href = re.search(
            r'class="button" href="/public-site(/history/files/[^"]+)"', body
        )
        assert href is not None
        served = await site.history_file(_token(href.group(1)), db_session)
        assert served.status_code == 200
        assert served.media_type == "application/pdf"

    async def test_an_article_shows_only_public_photos_and_clean_text(
        self, db_session, dept
    ):
        await _switch(db_session, dept, **{**ALL_OFF, "articles": True})
        await _website(db_session, dept)
        shown = await _photo_made_public(
            db_session, dept, name="shown.jpg", content=_landscape("red")
        )
        hidden = await _upload_photo(
            db_session, dept.dept, content=_landscape("green"), name="hidden.jpg"
        )
        hidden.publication_level = PublicationLevel.MEMBERS
        await db_session.flush()
        article = await _article(
            db_session,
            dept.dept,
            blocks=[
                _block_text("<p>It began at <strong>night</strong>.</p>"),
                _block_photo(shown, "Public"),
                _block_photo(hidden, "Members only"),
            ],
        )
        await _go_public(db_session, HistoryArticleService, article)

        body = _text(
            await site.history_record(_request(), "articles", article.id, db_session)
        )
        assert "It began at <strong>night</strong>." in body
        assert "Public" in body
        assert "Members only" not in body
        images = re.findall(r'<img src="/public-site(/history/files/[^"]+)"', body)
        assert len(images) == 1
        # The article's own photo opens with the photo section off.
        served = await site.history_file(_token(images[0]), db_session)
        assert served.status_code == 200
        pdf = re.search(
            r'class="button" href="/public-site(/history/files/[^"]+)"', body
        )
        assert pdf is not None
        printed = await site.history_file(_token(pdf.group(1)), db_session)
        assert printed.media_type == "application/pdf"

        await _switch(db_session, dept, articles=False)
        assert (
            await site.history_file(_token(images[0]), db_session)
        ).status_code == 404

    async def test_an_apparatus_page(self, db_session, dept):
        await _switch(db_session, dept)
        await _website(db_session, dept)
        truck = await _apparatus(
            db_session,
            dept.dept,
            make="Ahrens-Fox",
            pump_gpm=750,
            in_service_date=date(1924, 5, 1),
            in_service_precision=DatePrecision.MONTH,
            research_notes="Bought second-hand?",
        )
        await _go_public(db_session, HistoryApparatusService, truck)

        body = _text(
            await site.history_record(_request(), "apparatus", truck.id, db_session)
        )
        assert "1924 Ahrens-Fox" in body
        assert "750 gallons a minute" in body
        assert "May 1924" in body
        assert "Bought second-hand?" not in body
        timeline = _text(await site.history_timeline(_request(), None, db_session))
        assert f'href="/public-site/history/apparatus/{truck.id}"' in timeline

    async def test_a_public_station_is_linked_from_events_and_apparatus(
        self, db_session, dept
    ):
        from tests.test_history_stations import _go_public as _station_public
        from tests.test_history_stations import _station

        await _switch(db_session, dept)
        await _website(db_session, dept)
        station = await _station(db_session, dept.dept, "Central Station")
        fire = await _event(db_session, dept.dept, station_id=station.id)
        await _go_public(db_session, HistoryEventService, fire)
        truck = await _apparatus(
            db_session,
            dept.dept,
            designations=[{"designation": "Engine 1", "station_id": station.id}],
        )
        await _go_public(db_session, HistoryApparatusService, truck)
        link = f'href="/public-site/history/stations/{station.id}"'

        # A draft station is named but not linked.
        event_page = _text(
            await site.history_record(_request(), "events", fire.id, db_session)
        )
        assert "Central Station" in event_page
        assert link not in event_page

        await _station_public(db_session, station)
        event_page = _text(
            await site.history_record(_request(), "events", fire.id, db_session)
        )
        assert f"{link}>Central Station</a>" in event_page
        truck_page = _text(
            await site.history_record(_request(), "apparatus", truck.id, db_session)
        )
        assert f"Engine 1 · <a {link}>Central Station</a>" in truck_page

    async def test_a_photo_document_and_article_name_their_stations(
        self, db_session, dept
    ):
        from tests.test_history_stations import _go_public as _station_public
        from tests.test_history_stations import _station

        await _switch(db_session, dept)
        await _website(db_session, dept)
        station = await _station(db_session, dept.dept, "Hose House No. 2")
        await _station_public(db_session, station)
        actor = dept.dept.actor
        photo = await _upload_photo(db_session, dept.dept)
        photos = HistoryMediaService(db_session)
        await photos.replace_station_tags(photo, [station.id], actor)
        await _go_public(db_session, HistoryMediaService, photo)
        paper = await _upload_document(db_session, dept.dept)
        papers = HistoryDocumentService(db_session)
        await papers.replace_station_tags(paper, [station.id], actor)
        await _go_public(db_session, HistoryDocumentService, paper)
        article = await _article(
            db_session, dept.dept, links={"station_ids": [station.id]}
        )
        await _go_public(db_session, HistoryArticleService, article)

        for kind, record_id in (
            ("photos", photo.id),
            ("documents", paper.document_id),
            ("articles", article.id),
        ):
            page = _text(
                await site.history_record(_request(), kind, record_id, db_session)
            )
            assert "Hose House No. 2" in page, kind

    async def test_an_odd_address_gets_the_websites_own_not_found(
        self, db_session, dept
    ):
        await _switch(db_session, dept)
        await _website(db_session, dept)

        for call in (
            site.history_record(_request(), "events", "no_such/id", db_session),
            site.history_person(_request(), "no_such id", db_session),
        ):
            response = await call
            assert response.status_code == 404
            assert "<html" in _text(response)
