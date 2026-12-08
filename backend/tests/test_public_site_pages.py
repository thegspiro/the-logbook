"""The department's public website pages (``app/api/public/site.py``).

Pinned:

* nothing is served, and nobody is named, until the website is switched on,
  on a deployment with any number of departments but one, or with the Public
  Information module off;
* each page and each contact detail answers to its own switch;
* what a department types reaches the page as text, never as markup;
* links carry the router's prefix unless the public website port mapped the
  request to its own root.
"""

import re
from datetime import datetime, timedelta, timezone

import pytest
from starlette.requests import Request

from app.api.public import site
from app.api.v1.endpoints.events import get_public_calendar
from app.models.event import Event, EventType
from app.models.event_request import EventRequest
from app.models.forms import Form, FormStatus
from app.models.public_site import PublicSiteSettings
from app.models.user import Organization
from app.services import branding_service, public_site_service

pytestmark = pytest.mark.integration

_NAME = "Falls Church VFD"


@pytest.fixture(autouse=True)
def _no_cached_logo():
    branding_service.reset_branding_cache()
    yield
    branding_service.reset_branding_cache()


def _request(mapped: bool = False) -> Request:
    headers = [(b"x-public-site-mapped", b"1")] if mapped else []
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/",
            "headers": headers,
            "query_string": b"",
        }
    )


async def _org(db, slug: str = "fcvfd", **fields) -> Organization:
    org = Organization(name=_NAME, slug=slug, **fields)
    db.add(org)
    await db.flush()
    return org


async def _settings(db, org: Organization, **fields) -> PublicSiteSettings:
    values = {"enabled": True, **fields}
    row = PublicSiteSettings(organization_id=str(org.id), **values)
    db.add(row)
    await db.flush()
    return row


def _text(response) -> str:
    return response.body.decode("utf-8")


class TestNothingIsServedUntilItIsSwitchedOn:
    async def test_no_department(self, db_session):
        response = await site.home(_request(), db_session)
        assert response.status_code == 404

    async def test_a_department_with_no_settings(self, db_session):
        await _org(db_session)
        response = await site.home(_request(), db_session)
        assert response.status_code == 404
        assert _NAME not in _text(response)

    async def test_switched_off(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org, enabled=False, show_about=True)
        for handler in (site.home, site.about, site.contact):
            response = await handler(_request(), db_session)
            assert response.status_code == 404
            assert _NAME not in _text(response)

    async def test_two_departments(self, db_session):
        first = await _org(db_session)
        await _settings(db_session, first)
        await _org(db_session, slug="other")
        response = await site.home(_request(), db_session)
        assert response.status_code == 404
        assert _NAME not in _text(response)

    async def test_the_module_switched_off(self, db_session):
        org = await _org(
            db_session,
            settings={"modules": {"public_info": False, "_user_configured": True}},
        )
        await _settings(db_session, org)
        response = await site.home(_request(), db_session)
        assert response.status_code == 404

    async def test_robots_keeps_crawlers_out_of_an_empty_address(self, db_session):
        response = await site.robots(db_session)
        assert _text(response) == "User-agent: *\nDisallow: /\n"

    async def test_the_logo_is_not_served(self, db_session):
        response = await site.logo(v="anything", db=db_session)
        assert response.status_code == 404


class TestTheHomePage:
    async def test_names_the_department(self, db_session):
        org = await _org(db_session)
        await _settings(
            db_session,
            org,
            tagline="Serving the city since 1925",
            welcome_text="First paragraph.\n\nSecond paragraph.",
        )
        response = await site.home(_request(), db_session)
        body = _text(response)
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert f"<h1>{_NAME}</h1>" in body
        assert "Serving the city since 1925" in body
        assert "<p>First paragraph.</p>" in body
        assert "<p>Second paragraph.</p>" in body

    async def test_a_page_switched_off_is_not_linked(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org)
        body = _text(await site.home(_request(), db_session))
        assert "/about" not in body
        assert "/contact" not in body

    async def test_links_to_the_pages_switched_on(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org, show_about=True, show_contact=True)
        body = _text(await site.home(_request(), db_session))
        assert 'href="/public-site/about"' in body
        assert 'href="/public-site/contact"' in body
        assert 'href="/public-site/" aria-current="page"' in body

    async def test_links_sit_at_the_root_on_the_public_website_port(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org, show_about=True)
        body = _text(await site.home(_request(mapped=True), db_session))
        assert 'href="/about"' in body
        assert 'href="/assets/site.css?v=' in body
        assert "/public-site" not in body

    async def test_robots_invites_crawlers(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org)
        response = await site.robots(db_session)
        assert _text(response) == "User-agent: *\nAllow: /\n"

    @pytest.mark.parametrize("theme", ["classic", "modern", "heritage"])
    async def test_wears_the_chosen_theme(self, db_session, theme):
        org = await _org(db_session)
        await _settings(db_session, org, theme=theme)
        body = _text(await site.home(_request(), db_session))
        assert f'<body class="theme-{theme}">' in body

    async def test_an_unknown_stored_theme_falls_back(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org, theme="retired")
        body = _text(await site.home(_request(), db_session))
        assert '<body class="theme-classic">' in body


class TestWhatADepartmentTypesIsText:
    async def test_markup_is_escaped_everywhere_it_is_shown(self, db_session):
        attack = '<script>alert(1)</script>"><img src=x onerror=alert(2)>'
        # The phone column holds 20 characters, so it gets a shorter tag.
        org = await _org(db_session, phone="<b>1</b>", email=attack, county=attack)
        org.name = f"{_NAME} {attack}"
        await _settings(
            db_session,
            org,
            tagline=attack,
            welcome_text=attack,
            about_text=attack,
            emergency_notice=attack,
            show_about=True,
            show_contact=True,
            show_phone=True,
            show_email=True,
        )
        for handler in (site.home, site.about, site.contact):
            body = _text(await handler(_request(), db_session))
            assert "&lt;script&gt;alert(1)&lt;/script&gt;" in body
            assert "<script" not in body
            assert "<img src=x" not in body
            assert "<b>" not in body

    async def test_a_phone_note_with_no_digits_is_not_a_link(self, db_session):
        org = await _org(db_session, phone="javascript:alert(1)"[:20])
        await _settings(db_session, org, show_contact=True, show_phone=True)
        body = _text(await site.contact(_request(), db_session))
        assert 'href="javascript:' not in body
        assert 'href="tel:1"' in body


class TestTheAboutPage:
    async def test_switched_off_is_the_sites_own_not_found(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org, about_text="Our story.")
        response = await site.about(_request(), db_session)
        body = _text(response)
        assert response.status_code == 404
        assert "Page not found" in body
        assert "Our story." not in body
        assert 'content="noindex"' in body

    async def test_shows_the_text_and_the_record(self, db_session):
        org = await _org(db_session, founded_year=1925, county="Fairfax")
        await _settings(db_session, org, show_about=True, about_text="Our story.")
        body = _text(await site.about(_request(), db_session))
        assert "<p>Our story.</p>" in body
        assert "<dd>1925</dd>" in body
        assert "<dd>Fairfax</dd>" in body
        assert "<title>About | Falls Church VFD</title>" in body


class TestTheContactPage:
    async def _org_with_everything(self, db):
        return await _org(
            db,
            phone="(703) 555-0100",
            email="info@fcvfd.example",
            mailing_address_line1="PO Box 1",
            mailing_city="Falls Church",
            mailing_state="VA",
            mailing_zip="22046",
            physical_address_same=False,
            physical_address_line1="6950 Little Falls Rd",
            physical_city="Arlington",
            physical_state="VA",
            physical_zip="22213",
        )

    async def test_a_detail_is_shown_only_while_its_switch_is_on(self, db_session):
        org = await self._org_with_everything(db_session)
        await _settings(db_session, org, show_contact=True)
        body = _text(await site.contact(_request(), db_session))
        assert "555-0100" not in body
        assert "info@fcvfd.example" not in body
        assert "Little Falls" not in body
        assert "Contact details will be posted here soon." in body

    async def test_every_detail_switched_on(self, db_session):
        org = await self._org_with_everything(db_session)
        await _settings(
            db_session,
            org,
            show_contact=True,
            show_phone=True,
            show_email=True,
            show_address=True,
        )
        body = _text(await site.contact(_request(), db_session))
        assert '<a href="tel:7035550100">(703) 555-0100</a>' in body
        assert '<a href="mailto:info@fcvfd.example">info@fcvfd.example</a>' in body
        assert "6950 Little Falls Rd" in body
        assert "Arlington, VA 22213" in body
        assert "PO Box 1" not in body

    async def test_the_mailing_address_stands_in_for_the_station(self, db_session):
        org = await _org(
            db_session,
            mailing_address_line1="6950 Little Falls Rd",
            mailing_city="Arlington",
            mailing_state="VA",
            mailing_zip="22213",
        )
        await _settings(db_session, org, show_contact=True, show_address=True)
        body = _text(await site.contact(_request(), db_session))
        assert "6950 Little Falls Rd" in body

    async def test_the_page_switched_off_hides_the_home_page_card(self, db_session):
        org = await self._org_with_everything(db_session)
        await _settings(db_session, org, show_phone=True)
        assert (await site.contact(_request(), db_session)).status_code == 404
        assert "555-0100" not in _text(await site.home(_request(), db_session))


class TestAnyOtherAddress:
    async def test_is_the_sites_own_not_found_page(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org)
        response = await site.unknown("wp-login.php", _request(), db_session)
        assert response.status_code == 404
        assert response.headers["content-type"].startswith("text/html")
        assert "Page not found" in _text(response)

    async def test_names_nobody_while_the_website_is_off(self, db_session):
        await _org(db_session)
        response = await site.unknown("about-us", _request(), db_session)
        assert response.status_code == 404
        assert _NAME not in _text(response)


class TestTheMemberSignInLink:
    async def test_is_absent_unless_switched_on(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org)
        assert "Member sign-in" not in _text(await site.home(_request(), db_session))

    async def test_points_at_the_members_address(self, db_session, monkeypatch):
        monkeypatch.setattr(
            public_site_service.app_settings,
            "FRONTEND_URL",
            "https://logbook.fcvfd.example/",
        )
        org = await _org(db_session)
        await _settings(db_session, org, show_member_login=True)
        body = _text(await site.home(_request(), db_session))
        assert 'href="https://logbook.fcvfd.example/login"' in body


class TestTheStylesheet:
    async def test_is_served_as_css_and_cached_by_its_digest(self):
        response = await site.stylesheet()
        assert response.headers["content-type"] == "text/css; charset=utf-8"
        assert "immutable" in response.headers["cache-control"]
        assert b".theme-classic" in response.body


async def _event(db, org, title, **fields) -> Event:
    start = fields.pop("start", datetime.now(timezone.utc) + timedelta(days=7))
    values = {
        "event_type": EventType.PUBLIC_EDUCATION,
        "start_datetime": start,
        "end_datetime": start + timedelta(hours=2),
        **fields,
    }
    event = Event(organization_id=str(org.id), title=title, **values)
    db.add(event)
    await db.flush()
    return event


async def _form(db, org, name="Join us", **fields) -> Form:
    values = {"status": FormStatus.PUBLISHED, "is_public": True, **fields}
    form = Form(organization_id=str(org.id), name=name, **values)
    db.add(form)
    await db.flush()
    return form


@pytest.fixture
def _members_address(monkeypatch):
    monkeypatch.setattr(
        public_site_service.app_settings,
        "FRONTEND_URL",
        "https://logbook.fcvfd.example",
    )


class TestTheEventsPage:
    @pytest.mark.parametrize("linked", [True, False], ids=["linked", "copied"])
    async def test_outreach_request_details_are_private(self, db_session, linked):
        org = await _org(db_session)
        await _settings(db_session, org, show_events=True)
        title = "Station Tour — Example Requester"
        intake = "Private intake details from requester@example.test"
        description = (
            intake
            if linked
            else f"Public outreach event request from Example Requester.\n\n{intake}"
        )
        location = "1 Private Lane"
        event = await _event(
            db_session,
            org,
            title,
            description=description,
            location=location,
            location_details="Private directions",
        )
        if linked:
            db_session.add(
                EventRequest(
                    organization_id=str(org.id),
                    event_id=event.id,
                    contact_name="Example Requester",
                    outreach_type="station_tour",
                    description=intake,
                )
            )
            await db_session.flush()

        for handler in (site.events, site.home):
            body = _text(await handler(_request(), db_session))
            assert "Community outreach event" in body
            for private_text in (
                "Example Requester",
                intake,
                location,
                "Private directions",
            ):
                assert private_text not in body

        (item,) = await get_public_calendar(organization_id=str(org.id), db=db_session)
        assert item.title == "Community outreach event"
        assert item.description is None
        assert item.location is None
        assert item.location_details is None
        assert (event.title, event.description, event.location) == (
            title,
            description,
            location,
        )

    async def test_switched_off_is_not_found_and_not_linked(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org)
        await _event(db_session, org, "Open house")
        assert (await site.events(_request(), db_session)).status_code == 404
        home = _text(await site.home(_request(), db_session))
        assert "Open house" not in home
        assert "/events" not in home

    async def test_lists_public_events_soonest_first(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org, show_events=True)
        soon = datetime.now(timezone.utc) + timedelta(days=2)
        await _event(
            db_session,
            org,
            "Pancake breakfast",
            start=soon + timedelta(days=5),
            event_type=EventType.FUNDRAISER,
        )
        await _event(
            db_session,
            org,
            "Open house",
            start=soon,
            location="Station 1",
            location_details="Use the side door",
            description="Meet the crew.\n\nTour the engine.",
        )
        body = _text(await site.events(_request(), db_session))
        assert body.index("Open house") < body.index("Pancake breakfast")
        assert "Station 1" in body
        assert "Use the side door" in body
        assert "<p>Meet the crew.</p>" in body
        assert "<dd>Fundraiser</dd>" in body
        assert "<title>Events | Falls Church VFD</title>" in body

    async def test_what_is_not_public_is_never_listed(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org, show_events=True)
        await _event(
            db_session, org, "Business meeting", event_type=EventType.BUSINESS_MEETING
        )
        await _event(db_session, org, "Drill night", event_type=EventType.TRAINING)
        await _event(db_session, org, "Draft open house", is_draft=True)
        await _event(db_session, org, "Cancelled parade", is_cancelled=True)
        await _event(
            db_session,
            org,
            "Last year's open house",
            start=datetime.now(timezone.utc) - timedelta(days=1),
        )
        body = _text(await site.events(_request(), db_session))
        for title in (
            "Business meeting",
            "Drill night",
            "Draft open house",
            "Cancelled parade",
            "Last year",
        ):
            assert title not in body
        assert "No public events are scheduled right now." in body

    async def test_times_are_the_departments_own(self, db_session):
        org = await _org(db_session, timezone="America/New_York")
        await _settings(db_session, org, show_events=True)
        # 23:30 UTC on a far-off January 15 is 6:30 PM the same day in New
        # York; rendered in UTC it would read 11:30 PM.
        start = datetime(
            datetime.now(timezone.utc).year + 2, 1, 15, 23, 30, tzinfo=timezone.utc
        )
        await _event(db_session, org, "Open house", start=start)
        body = _text(await site.events(_request(), db_session))
        assert f"January 15, {start.year}, 6:30 PM to 8:30 PM" in body
        assert f'datetime="{start.year}-01-15T18:30:00-05:00"' in body

    async def test_event_text_is_escaped(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org, show_events=True)
        await _event(
            db_session,
            org,
            "<script>alert(1)</script>",
            description="<img src=x onerror=alert(2)>",
            location="<b>Station</b>",
        )
        for handler in (site.events, site.home):
            body = _text(await handler(_request(), db_session))
            assert "<script" not in body
            assert "<img src=x" not in body
            assert "<b>Station" not in body

    async def test_the_home_page_previews_the_next_three(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org, show_events=True)
        base = datetime.now(timezone.utc) + timedelta(days=1)
        for number in range(1, 5):
            await _event(
                db_session, org, f"Event {number}", start=base + timedelta(days=number)
            )
        body = _text(await site.home(_request(), db_session))
        assert "Event 1" in body
        assert "Event 3" in body
        assert "Event 4" not in body
        assert 'href="/public-site/events"' in body

    @pytest.mark.usefixtures("_members_address")
    async def test_links_the_program_request_form(self, db_session):
        org = await _org(db_session)
        form = await _form(db_session, org, "Request a visit")
        await _settings(
            db_session, org, show_events=True, program_request_form_id=str(form.id)
        )
        body = _text(await site.events(_request(), db_session))
        assert f'href="https://logbook.fcvfd.example/f/{form.public_slug}"' in body


class TestTheJoinPage:
    async def test_switched_off_is_not_found(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org, join_text="We need you.")
        response = await site.join(_request(), db_session)
        assert response.status_code == 404
        assert "We need you." not in _text(response)

    @pytest.mark.usefixtures("_members_address")
    async def test_shows_the_text_and_links_the_form(self, db_session):
        org = await _org(db_session)
        form = await _form(db_session, org)
        await _settings(
            db_session,
            org,
            show_join=True,
            join_text="We need you.\n\nNo experience required.",
            join_form_id=str(form.id),
        )
        body = _text(await site.join(_request(), db_session))
        assert "<p>We need you.</p>" in body
        assert "<p>No experience required.</p>" in body
        assert f'href="https://logbook.fcvfd.example/f/{form.public_slug}"' in body
        assert "Tell us you are interested" in body

    @pytest.mark.usefixtures("_members_address")
    @pytest.mark.parametrize(
        "change",
        [
            {"status": FormStatus.DRAFT},
            {"status": FormStatus.ARCHIVED},
            {"is_public": False},
            {"is_template": True},
        ],
    )
    async def test_a_form_no_longer_public_stops_being_linked(self, db_session, change):
        org = await _org(db_session)
        form = await _form(db_session, org, **change)
        await _settings(db_session, org, show_join=True, join_form_id=str(form.id))
        body = _text(await site.join(_request(), db_session))
        assert "/f/" not in body
        assert "Details about joining will be posted here soon." in body

    @pytest.mark.usefixtures("_members_address")
    async def test_no_link_while_the_forms_module_is_off(self, db_session):
        org = await _org(
            db_session,
            settings={"modules": {"forms": False, "_user_configured": True}},
        )
        form = await _form(db_session, org)
        await _settings(db_session, org, show_join=True, join_form_id=str(form.id))
        assert "/f/" not in _text(await site.join(_request(), db_session))

    async def test_no_link_while_the_members_address_is_not_a_web_address(
        self, db_session, monkeypatch
    ):
        monkeypatch.setattr(public_site_service.app_settings, "FRONTEND_URL", "")
        org = await _org(db_session)
        form = await _form(db_session, org)
        await _settings(db_session, org, show_join=True, join_form_id=str(form.id))
        assert "/f/" not in _text(await site.join(_request(), db_session))


class TestThePublicAddress:
    async def test_no_canonical_link_or_sitemap_until_it_is_stated(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org, show_about=True)
        assert 'rel="canonical"' not in _text(await site.about(_request(), db_session))
        assert (await site.sitemap(db_session)).status_code == 404
        assert "Sitemap:" not in _text(await site.robots(db_session))

    async def test_each_page_names_its_own_address(self, db_session):
        org = await _org(db_session)
        await _settings(
            db_session, org, show_about=True, public_url="https://www.fcvfd.example"
        )
        home = _text(await site.home(_request(), db_session))
        about = _text(await site.about(_request(), db_session))
        assert '<link rel="canonical" href="https://www.fcvfd.example/">' in home
        assert '<link rel="canonical" href="https://www.fcvfd.example/about">' in about
        assert 'property="og:url" content="https://www.fcvfd.example/about"' in about

    async def test_a_page_that_is_not_found_names_no_address(self, db_session):
        org = await _org(db_session)
        await _settings(db_session, org, public_url="https://www.fcvfd.example")
        body = _text(await site.unknown("nope", _request(), db_session))
        assert 'rel="canonical"' not in body

    async def test_the_sitemap_lists_the_pages_switched_on(self, db_session):
        org = await _org(db_session)
        await _settings(
            db_session,
            org,
            show_about=True,
            show_join=True,
            public_url="https://www.fcvfd.example",
        )
        response = await site.sitemap(db_session)
        body = _text(response)
        assert response.headers["content-type"].startswith("application/xml")
        assert re.findall(r"<loc>([^<]+)</loc>", body) == [
            "https://www.fcvfd.example/",
            "https://www.fcvfd.example/about",
            "https://www.fcvfd.example/join",
        ]
        robots = _text(await site.robots(db_session))
        assert "Sitemap: https://www.fcvfd.example/sitemap.xml" in robots

    async def test_no_sitemap_while_the_website_is_off(self, db_session):
        org = await _org(db_session)
        await _settings(
            db_session, org, enabled=False, public_url="https://www.fcvfd.example"
        )
        assert (await site.sitemap(db_session)).status_code == 404


class TestTheMenu:
    async def test_lists_the_pages_switched_on_in_order(self, db_session):
        org = await _org(db_session)
        await _settings(
            db_session,
            org,
            show_about=True,
            show_events=True,
            show_join=True,
            show_contact=True,
        )
        body = _text(await site.home(_request(mapped=True), db_session))
        menu = body[body.index('<ul class="nav">') : body.index("</nav>")]
        assert re.findall(r'href="([^"]+)"', menu) == [
            "/",
            "/about",
            "/events",
            "/join",
            "/contact",
        ]
