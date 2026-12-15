"""Asking to be excused from a series in one submission (owner decision
2026-12-10).

The request form's "apply to the series" used to send one request per
occurrence, so each decider was emailed and prompted once per occurrence.
Now one submission makes every request or none:

* each listed occurrence gets its own request, decided on its own, and the
  requests share a ``series_batch_id``;
* if any occurrence is refused, nothing is made, and the refusal names the
  occurrence;
* each decider gets one in-app prompt and one email for the whole series,
  both leading to the waiver queue, never one per occurrence;
* the series prompt goes once nothing in the series is left to decide.
"""

from datetime import timedelta
from types import SimpleNamespace
from typing import List
from unittest.mock import patch

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select, update

from app.api.dependencies import get_current_user, get_request_enabled_modules
from app.api.v1.api import api_router
from app.core.database import get_db
from app.core.security_middleware import verify_csrf_token
from app.models.attendance_waiver import (
    AttendanceWaiverRequest,
    AttendanceWaiverStatus,
    AttendanceWaiverWorkflow,
)
from app.models.event import Event
from app.models.notification import NotificationLog
from app.schemas.attendance_waiver import MAX_SERIES_REQUESTS
from app.schemas.event import MAX_RECURRING_OCCURRENCES
from app.services import attendance_waiver_service as engine
from app.services.attendance_waiver_email_service import (
    SERIES_LISTING_MAX_CHARS,
    series_listing,
)
from app.services.attendance_waiver_service import (
    REVIEW_PROMPT_CATEGORY,
    AttendanceWaiverService,
)
from app.services.email_service import EmailService
from tests.waiver_request_support import (
    assign,
    load,
    make_meeting_event,
    make_member,
    make_org,
    make_position,
    make_requirement,
    make_session,
    set_meeting_policy,
    set_policy,
    utc,
)

pytestmark = pytest.mark.integration

NOW = utc(2026, 11, 10, 12)
FIRST = utc(2026, 11, 20, 23)
WEEK = timedelta(days=7)
MEETING = utc(2026, 11, 21, 0)


class _Outbox:
    def __init__(self) -> None:
        self.sent: List[SimpleNamespace] = []

    async def __call__(
        self, template_type, to_email, context, db=None, organization_id=None
    ) -> bool:
        self.sent.append(
            SimpleNamespace(type=template_type, to=to_email, context=dict(context))
        )
        return True


@pytest.fixture(autouse=True)
def _clock(monkeypatch):
    monkeypatch.setattr(engine, "_now", lambda: NOW)


@pytest.fixture
def outbox():
    box = _Outbox()
    with patch.object(EmailService, "send_attendance_waiver_notice", box):
        yield box


async def _series(db, org_id, make, count, start=FIRST):
    """A parent and its children, one a week from ``start``; the event ids."""
    ids = [await make(db, org_id, start + WEEK * n) for n in range(count)]
    await db.execute(update(Event).where(Event.id == ids[0]).values(is_recurring=True))
    if len(ids) > 1:
        await db.execute(
            update(Event)
            .where(Event.id.in_(ids[1:]))
            .values(recurrence_parent_id=ids[0])
        )
    await db.flush()
    return ids


@pytest.fixture
async def dept(db_session):
    org_id = await make_org(db_session)
    officer_pos = await make_position(db_session, org_id, "Training Officer")
    clerk_pos = await make_position(db_session, org_id, "Clerk")
    member = await make_member(db_session, org_id, "Sam")
    officer = await make_member(db_session, org_id, "Olive")
    clerk = await make_member(db_session, org_id, "Cleo")
    await assign(db_session, officer, officer_pos)
    await assign(db_session, clerk, clerk_pos)
    await set_policy(
        db_session,
        org_id,
        approver_position_ids=[officer_pos],
        categories=["Work"],
        deadline="7d_after_end",
    )
    await set_meeting_policy(db_session, org_id, approver_position_ids=[clerk_pos])
    requirement = await make_requirement(db_session, org_id)

    async def drill(db, org, start):
        return await make_session(db, org, start, link=[requirement])

    await db_session.flush()
    return SimpleNamespace(
        org=org_id,
        member=await load(db_session, member),
        officer=await load(db_session, officer),
        clerk=await load(db_session, clerk),
        drill=drill,
        officer_pos=officer_pos,
    )


def _svc(db, workflow=AttendanceWaiverWorkflow.TRAINING_SESSION):
    return AttendanceWaiverService(db, workflow)


async def _requests(db, org_id) -> List[AttendanceWaiverRequest]:
    rows = await db.execute(
        select(AttendanceWaiverRequest)
        .where(AttendanceWaiverRequest.organization_id == org_id)
        .order_by(AttendanceWaiverRequest.session_date)
    )
    return list(rows.scalars().all())


async def _prompts(db, recipient_id: str, *, archived: bool = False):
    query = select(NotificationLog).where(
        NotificationLog.recipient_id == recipient_id,
        NotificationLog.category == REVIEW_PROMPT_CATEGORY,
    )
    rows = (await db.execute(query.execution_options(populate_existing=True))).scalars()
    # Archiving a prompt expires it (archive_related_notifications).
    return [n for n in rows.all() if (n.expires_at is not None) == archived]


class TestOneSubmission:
    async def test_one_request_per_occurrence_sharing_a_series_id(
        self, db_session, dept, outbox
    ):
        ids = await _series(db_session, dept.org, dept.drill, 3)

        made = await _svc(db_session).submit_series(
            dept.org, dept.member, list(reversed(ids)), "Work", "Night shifts"
        )

        assert [r.event_id for r in made] == ids
        stored = await _requests(db_session, dept.org)
        assert [r.event_id for r in stored] == ids
        assert {r.status for r in stored} == {AttendanceWaiverStatus.PENDING}
        assert {(r.category, r.reason) for r in stored} == {("Work", "Night shifts")}
        (batch,) = {r.series_batch_id for r in stored}
        assert batch is not None

    async def test_a_series_longer_than_sixty_sessions_is_sent_whole(
        self, db_session, dept, outbox
    ):
        # A series can run to MAX_RECURRING_OCCURRENCES sessions and the form
        # sends every one it may ask about, so the submission takes them all.
        ids = await _series(db_session, dept.org, dept.drill, 61)

        made = await _svc(db_session).submit_series(
            dept.org, dept.member, ids, "Work", None
        )

        assert len(made) == 61
        (batch,) = {r.series_batch_id for r in await _requests(db_session, dept.org)}
        assert batch is not None

    async def test_each_decider_is_prompted_once_and_led_to_the_queue(
        self, db_session, dept, outbox
    ):
        ids = await _series(db_session, dept.org, dept.drill, 3)

        await _svc(db_session).submit_series(dept.org, dept.member, ids, "Work", None)

        (prompt,) = await _prompts(db_session, dept.officer.id)
        assert prompt.action_url == "/attendance-waivers"
        assert prompt.message == (
            'Sam Member asked to be excused from 3 sessions of "Company Drill": '
            "November 20, November 27 and December 4, 2026. "
            "Open the waiver requests to approve or deny each."
        )

    async def test_each_decider_is_emailed_once(self, db_session, dept, outbox):
        ids = await _series(db_session, dept.org, dept.drill, 3)

        await _svc(db_session).submit_series(dept.org, dept.member, ids, "Work", None)

        (mail,) = outbox.sent
        assert mail.to == dept.officer.email
        assert mail.context["session_date"] == (
            "November 20, November 27 and December 4, 2026"
        )
        assert "3 sessions" in mail.context["summary"]
        # One button to the queue, not Approve and Deny for one request.
        assert "/attendance-waivers" in mail.context["review_buttons_html"]
        assert "?action=" not in mail.context["review_buttons_html"]
        assert "?action=" not in mail.context["review_links_text"]

    async def test_a_renamed_session_is_not_filed_under_the_first_title(
        self, db_session, dept, outbox
    ):
        ids = await _series(db_session, dept.org, dept.drill, 2)
        await db_session.execute(
            update(Event).where(Event.id == ids[1]).values(title="Night Drill")
        )
        await db_session.flush()

        await _svc(db_session).submit_series(dept.org, dept.member, ids, "Work", None)

        (mail,) = outbox.sent
        # The facts table prints Session beside Date; one title over both
        # dates would say the Night Drill was a Company Drill.
        assert mail.context["session_title"] == "Several sessions, listed above"
        assert mail.context["summary"].startswith(
            'Sam Member asked to be excused from 2 sessions: "Company Drill": '
            'November 20, 2026; "Night Drill": November 27, 2026.'
        )

    async def test_a_series_of_one_reads_as_a_single_request(
        self, db_session, dept, outbox
    ):
        (alone,) = await _series(db_session, dept.org, dept.drill, 1)

        (made,) = await _svc(db_session).submit_series(
            dept.org, dept.member, [alone], "Work", None
        )

        (prompt,) = await _prompts(db_session, dept.officer.id)
        assert prompt.action_url == f"/attendance-waivers/{made.id}"
        assert "?action=approve" in outbox.sent[0].context["review_buttons_html"]


class TestAllOrNothing:
    async def test_one_refused_occurrence_makes_nothing_and_is_named(
        self, db_session, dept, outbox
    ):
        ids = await _series(db_session, dept.org, dept.drill, 3)
        await _svc(db_session).submit(dept.org, dept.member, ids[1], "Work", None)
        outbox.sent.clear()

        with pytest.raises(
            ValueError, match=r'^"Company Drill" on November 27, 2026: .*already'
        ):
            await _svc(db_session).submit_series(
                dept.org, dept.member, ids, "Work", None
            )

        assert [r.event_id for r in await _requests(db_session, dept.org)] == [ids[1]]
        assert outbox.sent == []

    async def test_submitting_twice_makes_the_requests_once(
        self, db_session, dept, outbox
    ):
        ids = await _series(db_session, dept.org, dept.drill, 2)
        await _svc(db_session).submit_series(dept.org, dept.member, ids, "Work", None)

        with pytest.raises(ValueError, match="already"):
            await _svc(db_session).submit_series(
                dept.org, dept.member, ids, "Work", None
            )

        assert len(await _requests(db_session, dept.org)) == 2
        assert len(outbox.sent) == 1

    async def test_the_answers_are_checked_before_anything_is_made(
        self, db_session, dept, outbox
    ):
        ids = await _series(db_session, dept.org, dept.drill, 2)
        with pytest.raises(ValueError, match="categories"):
            await _svc(db_session).submit_series(
                dept.org, dept.member, ids, "Nonsense", None
            )
        assert await _requests(db_session, dept.org) == []

    async def test_occurrences_of_two_series_are_refused(
        self, db_session, dept, outbox
    ):
        first = await _series(db_session, dept.org, dept.drill, 2)
        second = await _series(
            db_session, dept.org, dept.drill, 2, start=FIRST + timedelta(days=1)
        )
        with pytest.raises(ValueError, match="one series"):
            await _svc(db_session).submit_series(
                dept.org, dept.member, [first[0], second[0]], "Work", None
            )
        assert await _requests(db_session, dept.org) == []

    async def test_a_repeated_occurrence_is_refused(self, db_session, dept, outbox):
        ids = await _series(db_session, dept.org, dept.drill, 2)
        with pytest.raises(ValueError, match="more than once"):
            await _svc(db_session).submit_series(
                dept.org, dept.member, [ids[0], ids[0]], "Work", None
            )

    async def test_another_departments_session_is_not_found(
        self, db_session, dept, outbox
    ):
        elsewhere = await make_org(db_session)
        theirs = await _series(db_session, elsewhere, make_session, 1)
        with pytest.raises(engine.AttendanceWaiverNotFound):
            await _svc(db_session).submit_series(
                dept.org, dept.member, theirs, "Work", None
            )


class TestALongSeriesNotice:
    async def test_mixed_titles_are_grouped_and_the_notice_is_bounded(
        self, db_session, dept, outbox
    ):
        # One occurrence renamed in a long series used to list every session
        # with its title, past the notification's TEXT column (Devin, #5146).
        ids = await _series(db_session, dept.org, dept.drill, 61)
        long_a, long_b = "A" * 200, "B" * 200
        await db_session.execute(
            update(Event).where(Event.id.in_(ids[0::2])).values(title=long_a)
        )
        await db_session.execute(
            update(Event).where(Event.id.in_(ids[1::2])).values(title=long_b)
        )
        await db_session.flush()

        made = await _svc(db_session).submit_series(
            dept.org, dept.member, ids, "Work", None
        )

        assert len(made) == 61
        (prompt,) = await _prompts(db_session, dept.officer.id)
        assert prompt.message.count(long_a) == 1
        assert prompt.message.count(long_b) == 1
        assert len(prompt.message) <= SERIES_LISTING_MAX_CHARS + 200

    async def test_a_notice_that_cannot_be_saved_keeps_the_submission(
        self, db_session, dept, outbox, monkeypatch
    ):
        # Past the TEXT column the insert fails at the commit; the requests
        # are already committed and must still come back to the member.
        ids = await _series(db_session, dept.org, dept.drill, 2)
        monkeypatch.setattr(engine, "series_what", lambda sessions: "x" * 70_000)

        made = await _svc(db_session).submit_series(
            dept.org, dept.member, ids, "Work", None
        )

        assert [r.event_id for r in made] == ids
        assert await _prompts(db_session, dept.officer.id) == []
        assert len(await _requests(db_session, dept.org)) == 2


class TestTheSeriesPrompt:
    async def test_it_stays_until_nothing_is_left_to_decide(
        self, db_session, dept, outbox
    ):
        ids = await _series(db_session, dept.org, dept.drill, 2)
        first, second = await _svc(db_session).submit_series(
            dept.org, dept.member, ids, "Work", None
        )

        await _svc(db_session).approve(dept.org, dept.officer, first.id)
        assert len(await _prompts(db_session, dept.officer.id)) == 1

        await _svc(db_session).withdraw(dept.org, dept.member, second.id)
        assert await _prompts(db_session, dept.officer.id) == []
        assert len(await _prompts(db_session, dept.officer.id, archived=True)) == 1

    async def test_a_withdrawal_reaches_the_deciders_the_series_email_reached(
        self, db_session, dept, outbox
    ):
        ids = await _series(db_session, dept.org, dept.drill, 2)
        _, second = await _svc(db_session).submit_series(
            dept.org, dept.member, ids, "Work", None
        )
        outbox.sent.clear()

        await _svc(db_session).withdraw(dept.org, dept.member, second.id)

        assert [m.to for m in outbox.sent] == [dept.officer.email]
        assert "December" not in outbox.sent[0].context["summary"]
        assert "November 27, 2026" in outbox.sent[0].context["summary"]


class TestMeetings:
    async def test_a_meeting_series_is_one_submission_too(
        self, db_session, dept, outbox
    ):
        ids = await _series(db_session, dept.org, make_meeting_event, 2, start=MEETING)
        made = await _svc(
            db_session, AttendanceWaiverWorkflow.BUSINESS_MEETING
        ).submit_series(dept.org, dept.member, ids, None, None)

        assert len({r.series_batch_id for r in made}) == 1
        (prompt,) = await _prompts(db_session, dept.clerk.id)
        assert prompt.action_url == "/meetings/waiver-requests"
        assert [m.to for m in outbox.sent] == [dept.clerk.email]


_CURRENT: dict = {}
_APP = FastAPI()
_APP.include_router(api_router, prefix="/api/v1")
_APP.dependency_overrides[get_current_user] = lambda: _CURRENT["user"]
_APP.dependency_overrides[get_db] = lambda: _CURRENT["db"]
_APP.dependency_overrides[verify_csrf_token] = lambda: None
_APP.dependency_overrides[get_request_enabled_modules] = lambda: None


@pytest.fixture
def as_user(db_session):
    _CURRENT["db"] = db_session

    def client(user) -> AsyncClient:
        _CURRENT["user"] = user
        return AsyncClient(transport=ASGITransport(app=_APP), base_url="http://test")

    yield client
    _CURRENT.clear()


class TestRoutes:
    async def test_training_series_route(self, as_user, db_session, dept, outbox):
        ids = await _series(db_session, dept.org, dept.drill, 2)
        async with as_user(dept.member) as client:
            made = await client.post(
                "/api/v1/training/waivers/requests/series",
                json={"event_ids": ids, "category": "Work"},
            )
            again = await client.post(
                "/api/v1/training/waivers/requests/series",
                json={"event_ids": ids, "category": "Work"},
            )
        assert made.status_code == 201, made.text
        assert [r["event_id"] for r in made.json()] == ids
        assert again.status_code == 400
        assert "already" in again.json()["detail"]

    async def test_meeting_series_route(self, as_user, db_session, dept, outbox):
        ids = await _series(db_session, dept.org, make_meeting_event, 2, start=MEETING)
        async with as_user(dept.member) as client:
            made = await client.post(
                "/api/v1/meetings/waiver-requests/series", json={"event_ids": ids}
            )
        assert made.status_code == 201, made.text
        assert len(made.json()) == 2

    async def test_an_empty_or_oversized_list_is_refused(
        self, as_user, db_session, dept, outbox
    ):
        async with as_user(dept.member) as client:
            empty = await client.post(
                "/api/v1/training/waivers/requests/series", json={"event_ids": []}
            )
            huge = await client.post(
                "/api/v1/training/waivers/requests/series",
                json={
                    "event_ids": [str(n) for n in range(MAX_RECURRING_OCCURRENCES + 1)]
                },
            )
        assert (empty.status_code, huge.status_code) == (422, 422)
        count = (
            await db_session.execute(
                select(func.count()).select_from(AttendanceWaiverRequest)
            )
        ).scalar()
        assert count == 0


@pytest.mark.unit
def test_a_series_submission_takes_as_many_sessions_as_a_series_can_have():
    assert MAX_SERIES_REQUESTS == MAX_RECURRING_OCCURRENCES


@pytest.mark.unit
class TestSeriesListing:
    def test_one_title_reads_as_before(self):
        days = [FIRST.date() + WEEK * n for n in range(3)]
        assert series_listing([("Company Drill", d) for d in days]) == (
            '"Company Drill": November 20, November 27 and December 4, 2026'
        )

    def test_dates_are_grouped_under_each_title_in_order(self):
        d1, d2, d3 = (FIRST.date() + WEEK * n for n in range(3))
        assert series_listing([("Drill", d1), ("Night Drill", d2), ("Drill", d3)]) == (
            '"Drill": November 20 and December 4, 2026; '
            '"Night Drill": November 27, 2026'
        )

    def test_a_listing_past_the_budget_ends_with_how_many_more(self):
        days = [FIRST.date() + timedelta(days=n) for n in range(365)]
        sessions = [(f"{'T' * 250}{n % 40}", d) for n, d in enumerate(days)]
        text = series_listing(sessions)
        assert len(text) <= SERIES_LISTING_MAX_CHARS + 30
        shown = sum(text.count(label) for label in ("November", "December"))
        assert shown > 0
        assert text.endswith(" more sessions")
