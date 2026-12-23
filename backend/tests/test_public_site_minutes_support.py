"""The public website's Minutes and Support pages.

Minutes, pinned:

* the page is served only while the department posts its minutes publicly
  (its own setting, in the Minutes module) *and* the website's switch is on.
  Neither alone is enough, and the website's switch cannot show anything the
  department's setting holds back;
* the copies shown are the public copies the minutes module posted, through
  its own service, so a withdrawn copy or a setting switched off afterwards
  takes effect at once;
* a rich-text section reaches the page through the allowlist sanitizer, and
  every other value as text.

Support, pinned: each donation link is held to its provider's own domains,
and the page shows only the links that are set.
"""

import re
from datetime import datetime, timezone
from typing import Any

import pytest
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.requests import Request

from app.api.public import site
from app.api.v1.endpoints import public_site as endpoints
from app.models.minute import MinutesPublicCopy
from app.models.public_site import PublicSiteSettings
from app.models.user import Organization
from app.schemas.public_site import PublicSiteSettingsUpdate
from app.services import branding_service
from tests.minutes_support import (
    MANAGE,
    _approve,
    _client,
    _create,
    _org,
    _user,
    _World,
)

PUBLIC_ON = {"public_posting": True}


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


def _text(response) -> str:
    return response.body.decode("utf-8")


@pytest.fixture(autouse=True)
def _no_cached_logo():
    branding_service.reset_branding_cache()
    yield
    branding_service.reset_branding_cache()


@pytest.fixture
async def one_org(db_session: AsyncSession) -> _World:
    """Exactly one organization, which is what the website answers on."""
    w = _World()
    w.db = db_session
    w.org_id = await _org(db_session, "solo")
    w.other_org_id = ""
    w.secretary = await _user(db_session, w.org_id, "Secretary", MANAGE)
    w.approver = await _user(db_session, w.org_id, "Approver", MANAGE)
    w.member = await _user(db_session, w.org_id, "Member", ["minutes.view"])
    w.assignee = w.member
    w.outsider = w.member
    return w


async def _minutes_settings(w: _World, minutes_settings: dict[str, Any]) -> None:
    org = await w.db.get(Organization, w.org_id)
    assert org is not None
    org.settings = {**(org.settings or {}), "minutes": minutes_settings}
    await w.db.flush()


async def _website(w: _World, **fields: Any) -> PublicSiteSettings:
    values = {"enabled": True, "show_minutes": True, **fields}
    row = PublicSiteSettings(organization_id=w.org_id, **values)
    w.db.add(row)
    await w.db.flush()
    return row


async def _published(w: _World, **extra: Any) -> str:
    """Minutes adopted and published through the minutes module's own API."""
    minutes = await _create(w, **extra)
    await _approve(w, minutes["id"])
    async with _client(w.db, w.secretary) as c:
        resp = await c.post(f"/minutes/{minutes['id']}/publish")
    assert resp.status_code == 200, resp.text
    return minutes["id"]


async def _copy(w: _World) -> MinutesPublicCopy:
    return (await w.db.execute(select(MinutesPublicCopy))).scalar_one()


@pytest.mark.integration
class TestMinutesNeedTheDepartmentsOwnDecision:
    async def test_the_websites_switch_alone_shows_nothing(self, one_org):
        """Published to the members' library only: the department has not
        chosen to post minutes publicly, so the website has nothing to show
        and offers no page."""
        await _website(one_org, public_url="https://www.example.org")
        await _published(one_org)

        response = await site.minutes(_request(), "1", one_org.db)
        assert response.status_code == 404
        assert "Monthly meeting" not in _text(response)
        home = _text(await site.home(_request(), one_org.db))
        assert "/minutes" not in home
        assert "/minutes" not in _text(await site.sitemap(one_org.db))

    async def test_the_departments_setting_alone_shows_nothing_here(self, one_org):
        await _minutes_settings(one_org, PUBLIC_ON)
        await _website(one_org, show_minutes=False)
        await _published(one_org)
        copy = await _copy(one_org)

        assert (await site.minutes(_request(), "1", one_org.db)).status_code == 404
        document = await site.minutes_document(str(copy.id), _request(), one_org.db)
        assert document.status_code == 404
        assert "/minutes" not in _text(await site.home(_request(), one_org.db))

    async def test_both_on_lists_what_was_posted_publicly(self, one_org):
        await _minutes_settings(one_org, PUBLIC_ON)
        await _website(one_org, public_url="https://www.example.org")
        await _published(one_org)
        copy = await _copy(one_org)

        body = _text(await site.minutes(_request(), "1", one_org.db))
        assert "Monthly meeting" in body
        assert f'href="/public-site/minutes/{copy.id}"' in body
        assert "<title>Minutes | solo" in body or "<title>Minutes |" in body
        home = _text(await site.home(_request(mapped=True), one_org.db))
        assert 'href="/minutes"' in home
        locations = re.findall(
            r"<loc>([^<]+)</loc>", _text(await site.sitemap(one_org.db))
        )
        assert locations == [
            "https://www.example.org/",
            "https://www.example.org/minutes",
            f"https://www.example.org/minutes/{copy.id}",
        ]

    async def test_switching_public_posting_off_takes_the_page_down_at_once(
        self, one_org
    ):
        await _minutes_settings(one_org, PUBLIC_ON)
        await _website(one_org)
        await _published(one_org)
        copy = await _copy(one_org)
        assert (await site.minutes(_request(), "1", one_org.db)).status_code == 200

        await _minutes_settings(one_org, {"public_posting": False})
        assert (await site.minutes(_request(), "1", one_org.db)).status_code == 404
        document = await site.minutes_document(str(copy.id), _request(), one_org.db)
        assert document.status_code == 404
        assert "Monthly meeting" not in _text(document)

    @pytest.mark.parametrize("bad_value", ["true", 1, "yes"], ids=repr)
    async def test_a_malformed_setting_reads_as_not_posted(self, one_org, bad_value):
        await _minutes_settings(one_org, PUBLIC_ON)
        await _website(one_org)
        await _published(one_org)
        # By way of False: Python counts {"public_posting": 1} equal to
        # {"public_posting": True}, so assigning one over the other is no
        # change to SQLAlchemy and the row would keep the True it had.
        await _minutes_settings(one_org, {"public_posting": False})
        await _minutes_settings(one_org, {"public_posting": bad_value})
        stored = await one_org.db.scalar(
            select(Organization.settings).where(Organization.id == one_org.org_id)
        )
        assert stored["minutes"]["public_posting"] == bad_value
        assert stored["minutes"]["public_posting"] is not True
        assert (await site.minutes(_request(), "1", one_org.db)).status_code == 404

    async def test_the_minutes_module_switched_off_takes_the_page_down(self, one_org):
        await _minutes_settings(one_org, PUBLIC_ON)
        await _website(one_org)
        await _published(one_org)
        org = await one_org.db.get(Organization, one_org.org_id)
        org.settings = {
            **org.settings,
            "modules": {"minutes": False, "_user_configured": True},
        }
        await one_org.db.flush()
        assert (await site.minutes(_request(), "1", one_org.db)).status_code == 404

    async def test_a_withdrawn_copy_is_gone(self, one_org):
        await _minutes_settings(one_org, PUBLIC_ON)
        await _website(one_org)
        await _published(one_org)
        copy = await _copy(one_org)
        copy.withdrawn_at = datetime.now(timezone.utc)
        await one_org.db.flush()

        listing = await site.minutes(_request(), "1", one_org.db)
        assert listing.status_code == 200
        assert "Monthly meeting" not in _text(listing)
        assert "No minutes have been posted yet." in _text(listing)
        document = await site.minutes_document(str(copy.id), _request(), one_org.db)
        assert document.status_code == 404

    async def test_executive_minutes_stay_private_without_their_own_switches(
        self, one_org
    ):
        await _minutes_settings(one_org, PUBLIC_ON)
        await _website(one_org)
        await _published(one_org)
        copy = await _copy(one_org)
        copy.meeting_type = "executive"
        await one_org.db.flush()

        assert "Monthly meeting" not in _text(
            await site.minutes(_request(), "1", one_org.db)
        )
        document = await site.minutes_document(str(copy.id), _request(), one_org.db)
        assert document.status_code == 404


@pytest.mark.integration
class TestAMinutesDocument:
    async def _posted(self, w: _World) -> MinutesPublicCopy:
        await _minutes_settings(w, PUBLIC_ON)
        await _website(w, public_url="https://www.example.org")
        await _published(w)
        return await _copy(w)

    async def test_shows_what_the_public_copy_holds(self, one_org):
        copy = await self._posted(one_org)
        response = await site.minutes_document(
            str(copy.id), _request(mapped=True), one_org.db
        )
        body = _text(response)
        assert response.status_code == 200
        assert "<h1>Monthly meeting</h1>" in body
        assert "<dt>Location</dt><dd>Station 1</dd>" in body
        assert "<dt>Present</dt><dd>1</dd>" in body
        assert "<dt>Guests</dt><dd>1</dd>" in body
        assert (
            f'<link rel="canonical" href="https://www.example.org/minutes/{copy.id}">'
            in body
        )
        assert 'href="/minutes"' in body

    async def test_a_rich_text_section_passes_through_the_sanitizer(self, one_org):
        copy = await self._posted(one_org)
        copy.content = {
            **copy.content,
            "sections": [
                {
                    "title": "Chief's report <script>alert(0)</script>",
                    "format": "html",
                    "content": (
                        '<p onclick="alert(1)">Calls were <strong>up</strong>.</p>'
                        "<script>alert(2)</script>"
                        '<a href="javascript:alert(3)">link</a>'
                        '<img src=x onerror="alert(4)">'
                    ),
                },
                {
                    "title": "Old business",
                    "format": "text",
                    "content": "<b>Nothing</b> carried over.\n\nSecond paragraph.",
                },
                {"title": "New business", "format": "text", "not_taken_up": True},
            ],
        }
        await one_org.db.flush()
        body = _text(await site.minutes_document(str(copy.id), _request(), one_org.db))

        assert "<strong>up</strong>" in body
        assert "<script" not in body
        assert "onclick" not in body
        assert "onerror" not in body
        assert "javascript:" not in body
        assert "<img" not in body
        assert "Chief&#39;s report &lt;script&gt;" in body
        assert "<p>&lt;b&gt;Nothing&lt;/b&gt; carried over.</p>" in body
        assert "<p>Second paragraph.</p>" in body
        assert "Not taken up at this meeting." in body

    async def test_every_other_part_is_text(self, one_org):
        attack = "<script>alert(1)</script>"
        copy = await self._posted(one_org)
        copy.title = f"Meeting {attack}"
        copy.content = {
            "location": attack,
            "meeting_type_display": attack,
            "attendance": {
                "present": 3,
                "guests": 0,
                "officers_present": [{"name": attack, "role": attack}],
            },
            "sections": [],
            "motions": [
                {
                    "number": 1,
                    "text": attack,
                    "moved_by": attack,
                    "seconded_by": "B",
                    "status": "Carried",
                    "vote_display": "5 to 1",
                }
            ],
            "action_items": [
                {
                    "description": attack,
                    "assignee": "A",
                    "due": "May 1",
                    "status": "Open",
                }
            ],
            "closed_sessions": [
                {
                    "reason": attack,
                    "legal_basis": attack,
                    "started": "8:00",
                    "ended": "8:20",
                }
            ],
            "election_results": [
                {
                    "title": attack,
                    "addendum": True,
                    "superseded_on": "May 2",
                    "closed": "May 1",
                    "eligible_voters": 40,
                    "votes_cast": 30,
                    "turnout_percentage": 75,
                    "contests": [
                        {
                            "label": attack,
                            "candidates": [
                                {
                                    "name": attack,
                                    "votes": 20,
                                    "percentage": 66.7,
                                    "outcome": "winner",
                                },
                                {
                                    "name": "B",
                                    "votes": 10,
                                    "percentage": 33.3,
                                    "outcome": None,
                                },
                            ],
                        }
                    ],
                }
            ],
            "approval": {
                "adopted_on": "June 1",
                "as_amended": True,
                "signatures": [
                    {"name": attack, "title": "Secretary", "signed_at": "June 2"}
                ],
            },
        }
        await one_org.db.flush()
        body = _text(await site.minutes_document(str(copy.id), _request(), one_org.db))

        assert "<script" not in body
        assert body.count("&lt;script&gt;alert(1)&lt;/script&gt;") >= 10
        assert "Motion 1: " in body
        assert "seconded by B" in body
        assert "Carried · 5 to 1" in body
        assert " — assigned to A — due May 1 — Open" in body
        assert "From 8:00 to 8:20" in body
        assert "(added after adoption) (superseded)" in body
        assert (
            "Closed May 1 · 40 eligible to vote · 30 votes cast · 75% turnout" in body
        )
        assert ": 20 (66.7%) — elected" in body
        assert "B: 10 (33.3%)</li>" in body
        assert "Adopted on June 1 as amended." in body
        assert ", Secretary — signed June 2" in body

    @pytest.mark.parametrize(
        "content",
        [
            {},
            {"sections": "not a list", "motions": [1, None, "x"], "attendance": []},
            {
                "approval": [],
                "election_results": [{"contests": [None, {"candidates": 3}]}],
            },
            {"sections": [{"content": 12, "format": "html"}, {"format": None}]},
        ],
    )
    async def test_a_copy_of_an_unexpected_shape_still_renders(self, one_org, content):
        copy = await self._posted(one_org)
        copy.content = content
        await one_org.db.flush()
        response = await site.minutes_document(str(copy.id), _request(), one_org.db)
        assert response.status_code == 200
        assert "<h1>Monthly meeting</h1>" in _text(response)

    async def test_a_correction_in_progress_is_said(self, one_org):
        copy = await self._posted(one_org)
        copy.under_correction_since = datetime.now(timezone.utc)
        copy.replaced_version = 1
        copy.replaced_posted_at = datetime(2026, 3, 14, 15, 0, tzinfo=timezone.utc)
        await one_org.db.flush()
        body = _text(await site.minutes_document(str(copy.id), _request(), one_org.db))
        assert "These minutes are being corrected." in body
        assert "This version replaces version 1, posted March 14, 2026." in body

    @pytest.mark.parametrize(
        "copy_id",
        ["nope", "../../etc/passwd", "00000000-0000-0000-0000-000000000000"],
    )
    async def test_an_address_that_is_no_copys_is_not_found(self, one_org, copy_id):
        await self._posted(one_org)
        response = await site.minutes_document(copy_id, _request(), one_org.db)
        assert response.status_code == 404
        assert "Page not found" in _text(response)

    async def test_a_page_past_the_last_is_not_found(self, one_org):
        await self._posted(one_org)
        assert (await site.minutes(_request(), "2", one_org.db)).status_code == 404


async def _support_site(db, **fields: Any) -> Organization:
    org = Organization(name="Falls Church VFD", slug="fcvfd")
    db.add(org)
    await db.flush()
    db.add(
        PublicSiteSettings(
            organization_id=str(org.id),
            **{"enabled": True, "show_support": True, **fields},
        )
    )
    await db.flush()
    return org


@pytest.mark.integration
class TestTheSupportPage:
    async def test_switched_off_is_not_found_and_not_linked(self, db_session):
        await _support_site(
            db_session, show_support=False, paypal_url="https://paypal.me/fcvfd"
        )
        response = await site.support(_request(), db_session)
        assert response.status_code == 404
        assert "paypal.me" not in _text(response)
        assert "/support" not in _text(await site.home(_request(), db_session))

    async def test_shows_the_text_and_a_button_for_each_link_that_is_set(
        self, db_session
    ):
        await _support_site(
            db_session,
            support_text="Every gift buys equipment.\n\nThank you.",
            zeffy_url="https://www.zeffy.com/en-US/donation-form/fcvfd",
            paypal_url="https://www.paypal.com/donate/?hosted_button_id=ABC123&x=1",
        )
        body = _text(await site.support(_request(), db_session))
        assert "<p>Every gift buys equipment.</p>" in body
        assert "<p>Thank you.</p>" in body
        assert re.findall(r'class="button" href="([^"]+)"[^>]*>([^<]+)<', body) == [
            (
                "https://www.paypal.com/donate/?hosted_button_id=ABC123&amp;x=1",
                "Give with PayPal",
            ),
            ("https://www.zeffy.com/en-US/donation-form/fcvfd", "Give with Zeffy"),
        ]
        assert "Venmo" not in body
        assert "This website takes no payment itself." in body
        assert "<title>Support us | Falls Church VFD</title>" in body

    async def test_with_nothing_set_it_says_so(self, db_session):
        await _support_site(db_session)
        body = _text(await site.support(_request(), db_session))
        assert "Ways to support the department will be posted here soon." in body
        assert 'class="button"' not in body

    async def test_the_home_page_links_to_it(self, db_session):
        await _support_site(db_session)
        body = _text(await site.home(_request(), db_session))
        assert 'href="/public-site/support"' in body
        assert "Ways to give" in body


@pytest.mark.unit
class TestDonationLinks:
    @pytest.mark.parametrize(
        ("field", "typed"),
        [
            ("paypal_url", "https://www.paypal.com/donate/?hosted_button_id=ABC123"),
            ("paypal_url", "https://paypal.me/fcvfd"),
            ("paypal_url", "  https://PayPal.com/us/fundraiser/charity/123  "),
            ("venmo_url", "https://venmo.com/u/fcvfd"),
            ("venmo_url", "https://account.venmo.com/u/fcvfd"),
            ("zeffy_url", "https://www.zeffy.com/en-US/donation-form/fcvfd"),
        ],
    )
    def test_a_providers_own_address_is_kept_as_typed(self, field, typed):
        update = PublicSiteSettingsUpdate(**{field: typed})
        assert getattr(update, field) == typed.strip()

    @pytest.mark.parametrize("blank", ["", "   ", None])
    def test_a_blank_link_is_none(self, blank):
        assert PublicSiteSettingsUpdate(venmo_url=blank).venmo_url is None

    @pytest.mark.parametrize(
        ("field", "typed"),
        [
            ("paypal_url", "http://www.paypal.com/donate"),
            ("paypal_url", "https://paypal.com.evil.example/donate"),
            ("paypal_url", "https://evilpaypal.com/donate"),
            ("paypal_url", "https://venmo.com/u/fcvfd"),
            ("paypal_url", "https://user:pass@paypal.com/donate"),
            ("paypal_url", "https://paypal.com:8443/donate"),
            ("paypal_url", "javascript:alert(1)//paypal.com"),
            ("paypal_url", "https://paypal.com/donate\nhttps://evil.example"),
            ("paypal_url", "https://paypal.com/do nate"),
            ("paypal_url", "paypal.me/fcvfd"),
            ("venmo_url", "https://www.paypal.com/donate"),
            ("venmo_url", "@fcvfd"),
            ("zeffy_url", "https://zeffy.com.example.org/form"),
            ("zeffy_url", "https://[::1]/form"),
        ],
    )
    def test_anything_else_is_refused(self, field, typed):
        with pytest.raises(ValidationError):
            PublicSiteSettingsUpdate(**{field: typed})


@pytest.mark.integration
class TestTheSettingsView:
    async def test_says_whether_the_department_posts_minutes_publicly(self, one_org):
        view = await endpoints.get_public_site_settings(
            db=one_org.db, current_user=one_org.secretary
        )
        assert view.minutes_posted_publicly is False
        assert (view.show_minutes, view.show_support) == (False, False)
        assert (view.paypal_url, view.venmo_url, view.zeffy_url) == (None, None, None)

        await _minutes_settings(one_org, PUBLIC_ON)
        view = await endpoints.get_public_site_settings(
            db=one_org.db, current_user=one_org.secretary
        )
        assert view.minutes_posted_publicly is True

    async def test_donation_links_are_saved_and_cleared(self, one_org):
        request = Request(
            {
                "type": "http",
                "method": "PUT",
                "path": "/",
                "headers": [],
                "query_string": b"",
                "client": ("203.0.113.9", 4000),
            }
        )
        view = await endpoints.update_public_site_settings(
            payload=PublicSiteSettingsUpdate(
                show_support=True,
                support_text="  Thank you.  ",
                venmo_url="https://venmo.com/u/solo",
            ),
            request=request,
            db=one_org.db,
            current_user=one_org.secretary,
        )
        assert (view.show_support, view.support_text, view.venmo_url) == (
            True,
            "Thank you.",
            "https://venmo.com/u/solo",
        )
        view = await endpoints.update_public_site_settings(
            payload=PublicSiteSettingsUpdate(venmo_url=None),
            request=request,
            db=one_org.db,
            current_user=one_org.secretary,
        )
        assert view.venmo_url is None
        assert view.support_text == "Thank you."
