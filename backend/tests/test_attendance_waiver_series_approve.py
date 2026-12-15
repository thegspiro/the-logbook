"""Approving a whole series at once (owner decisions 2026-12-10 and 2026-12-12).

A series submitted together (``series_batch_id``) can be approved from the
queue in one action:

* the series' pending requests are approved earliest first, each through the
  same checks and lock as approving it alone, each logged and audited on its
  own;
* a request that cannot be approved (past the member's limit, closed, waiting
  on the member) is left pending, and the result says which and why;
* the member gets one in-app notice and one email for the whole batch, and
  each CC position holder one copy, never one per request;
* a second "Approve all" finds nothing waiting and is refused, and sends
  nothing more.

The member can take a series back the same way (owner decision 2026-12-15):
each listed pending request is withdrawn as withdrawing it alone would, and
the officers the series request reached get one email naming every session
withdrawn.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from typing import List
from unittest.mock import patch

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, update

from app.api.dependencies import get_current_user, get_request_enabled_modules
from app.api.v1.api import api_router
from app.core.database import get_db
from app.core.security_middleware import verify_csrf_token
from app.models.attendance_waiver import (
    AttendanceWaiverAction,
    AttendanceWaiverRequest,
    AttendanceWaiverRequestAction,
    AttendanceWaiverStatus,
    AttendanceWaiverWorkflow,
)
from app.models.event import Event
from app.models.notification import NotificationLog
from app.services import attendance_waiver_service as engine
from app.services.attendance_waiver_service import (
    CC_NOTICE_CATEGORY,
    MEMBER_UPDATE_CATEGORY,
    REVIEW_PROMPT_CATEGORY,
    AttendanceWaiverNotFound,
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
    records_pos = await make_position(db_session, org_id, "Records")
    member = await make_member(db_session, org_id, "Sam")
    officer = await make_member(db_session, org_id, "Olive")
    clerk = await make_member(db_session, org_id, "Cleo")
    keeper = await make_member(db_session, org_id, "Kit")
    await assign(db_session, officer, officer_pos)
    await assign(db_session, clerk, clerk_pos)
    await assign(db_session, keeper, records_pos)
    requirement = await make_requirement(db_session, org_id)

    async def policy(**fields):
        await set_policy(
            db_session,
            org_id,
            approver_position_ids=[officer_pos],
            categories=["Work"],
            deadline="7d_after_end",
            **fields,
        )

    await policy()
    await set_meeting_policy(db_session, org_id, approver_position_ids=[clerk_pos])

    async def drill(db, org, start):
        return await make_session(db, org, start, link=[requirement])

    await db_session.flush()
    return SimpleNamespace(
        org=org_id,
        member=await load(db_session, member),
        officer=await load(db_session, officer),
        clerk=await load(db_session, clerk),
        keeper=await load(db_session, keeper),
        records_pos=records_pos,
        drill=drill,
        policy=policy,
    )


def _svc(db, workflow=AttendanceWaiverWorkflow.TRAINING_SESSION):
    return AttendanceWaiverService(db, workflow)


async def _submitted(db, dept, count, **kwargs):
    ids = await _series(db, dept.org, dept.drill, count, **kwargs)
    made = await _svc(db).submit_series(dept.org, dept.member, ids, "Work", None)
    return made[0].series_batch_id, ids


async def _ids_in(db, batch_id: str) -> List[str]:
    """Every request id of the series, as a queue that loaded it all sends."""
    rows = await db.execute(
        select(AttendanceWaiverRequest.id).where(
            AttendanceWaiverRequest.series_batch_id == batch_id
        )
    )
    return [str(i) for i in rows.scalars().all()]


async def _notices(db, recipient_id: str, category: str):
    rows = await db.execute(
        select(NotificationLog)
        .where(
            NotificationLog.recipient_id == recipient_id,
            NotificationLog.category == category,
        )
        .execution_options(populate_existing=True)
    )
    return list(rows.scalars().all())


async def _requests(db, org_id) -> List[AttendanceWaiverRequest]:
    rows = await db.execute(
        select(AttendanceWaiverRequest)
        .where(AttendanceWaiverRequest.organization_id == org_id)
        .order_by(AttendanceWaiverRequest.session_date)
        .execution_options(populate_existing=True)
    )
    return list(rows.scalars().all())


class TestApproveAll:
    async def test_every_pending_request_is_approved_and_logged_on_its_own(
        self, db_session, dept, outbox
    ):
        batch, ids = await _submitted(db_session, dept, 3)
        outbox.sent.clear()

        result = await _svc(db_session).approve_series(
            dept.org,
            dept.officer,
            batch,
            "Approved for the rotation",
            request_ids=await _ids_in(db_session, batch),
        )

        assert [r.event_id for r in result.approved] == ids
        assert result.left == []
        stored = await _requests(db_session, dept.org)
        assert {r.status for r in stored} == {AttendanceWaiverStatus.APPROVED}
        assert {str(r.decided_by) for r in stored} == {str(dept.officer.id)}
        approvals = (
            (
                await db_session.execute(
                    select(AttendanceWaiverRequestAction).where(
                        AttendanceWaiverRequestAction.organization_id == dept.org,
                        AttendanceWaiverRequestAction.action
                        == AttendanceWaiverAction.APPROVED,
                    )
                )
            )
            .scalars()
            .all()
        )
        assert sorted(str(a.request_id) for a in approvals) == sorted(
            str(r.id) for r in stored
        )

    async def test_past_the_limit_the_rest_are_left_pending_with_the_reason(
        self, db_session, dept, outbox
    ):
        await dept.policy(cap=2, cap_period="calendar_year")
        batch, ids = await _submitted(db_session, dept, 3)

        result = await _svc(db_session).approve_series(
            dept.org,
            dept.officer,
            batch,
            None,
            request_ids=await _ids_in(db_session, batch),
        )

        assert [r.event_id for r in result.approved] == ids[:2]
        ((left, reason),) = result.left
        assert left.event_id == ids[2]
        assert "cap" in reason
        stored = await _requests(db_session, dept.org)
        assert [r.status for r in stored] == [
            AttendanceWaiverStatus.APPROVED,
            AttendanceWaiverStatus.APPROVED,
            AttendanceWaiverStatus.PENDING,
        ]

    async def test_a_request_already_decided_is_neither_approved_nor_listed(
        self, db_session, dept, outbox
    ):
        batch, ids = await _submitted(db_session, dept, 3)
        first = (await _requests(db_session, dept.org))[0]
        await _svc(db_session).deny(
            dept.org, dept.officer, str(first.id), "Required session"
        )

        result = await _svc(db_session).approve_series(
            dept.org,
            dept.officer,
            batch,
            None,
            request_ids=await _ids_in(db_session, batch),
        )

        assert [r.event_id for r in result.approved] == ids[1:]
        assert result.left == []

    async def test_a_second_approve_all_is_refused_and_sends_nothing(
        self, db_session, dept, outbox
    ):
        batch, _ = await _submitted(db_session, dept, 2)
        await _svc(db_session).approve_series(
            dept.org,
            dept.officer,
            batch,
            None,
            request_ids=await _ids_in(db_session, batch),
        )
        outbox.sent.clear()

        with pytest.raises(ValueError, match="Nothing in this series is waiting"):
            await _svc(db_session).approve_series(
                dept.org,
                dept.officer,
                batch,
                None,
                request_ids=await _ids_in(db_session, batch),
            )

        assert outbox.sent == []
        assert (
            len(await _notices(db_session, dept.member.id, MEMBER_UPDATE_CATEGORY)) == 1
        )

    async def test_only_the_requests_the_decider_saw_are_approved(
        self, db_session, dept, outbox
    ):
        # The queue pages by request, so a series can cross a page: the
        # decider confirms what was on screen, and only that is approved.
        batch, ids = await _submitted(db_session, dept, 3)
        stored = await _requests(db_session, dept.org)
        seen = [str(r.id) for r in stored[:2]]

        result = await _svc(db_session).approve_series(
            dept.org, dept.officer, batch, None, request_ids=seen
        )

        assert [r.event_id for r in result.approved] == ids[:2]
        assert result.left == []
        stored = await _requests(db_session, dept.org)
        assert [r.status for r in stored] == [
            AttendanceWaiverStatus.APPROVED,
            AttendanceWaiverStatus.APPROVED,
            AttendanceWaiverStatus.PENDING,
        ]
        (notice,) = await _notices(db_session, dept.member.id, MEMBER_UPDATE_CATEGORY)
        assert notice.message.endswith("1 other is still waiting for a decision.")

    async def test_an_id_from_outside_the_series_is_not_approved(
        self, db_session, dept, outbox
    ):
        batch, _ = await _submitted(db_session, dept, 2)
        other_batch, _ = await _submitted(db_session, dept, 1, start=FIRST + WEEK * 10)
        (stray,) = await _ids_in(db_session, other_batch)

        with pytest.raises(ValueError, match="Nothing in this series is waiting"):
            await _svc(db_session).approve_series(
                dept.org, dept.officer, batch, None, request_ids=[stray]
            )
        (lone,) = [
            r for r in await _requests(db_session, dept.org) if str(r.id) == stray
        ]
        assert lone.status == AttendanceWaiverStatus.PENDING

    async def test_only_a_decider_may_approve_the_series(
        self, db_session, dept, outbox
    ):
        batch, _ = await _submitted(db_session, dept, 2)

        with pytest.raises(PermissionError):
            await _svc(db_session).approve_series(
                dept.org,
                dept.member,
                batch,
                None,
                request_ids=await _ids_in(db_session, batch),
            )
        with pytest.raises(AttendanceWaiverNotFound):
            await _svc(db_session).approve_series(
                dept.org,
                dept.clerk,
                batch,
                None,
                request_ids=await _ids_in(db_session, batch),
            )

        stored = await _requests(db_session, dept.org)
        assert {r.status for r in stored} == {AttendanceWaiverStatus.PENDING}

    async def test_another_departments_series_is_not_found(
        self, db_session, dept, outbox
    ):
        batch, _ = await _submitted(db_session, dept, 2)
        other = await make_org(db_session)

        with pytest.raises(AttendanceWaiverNotFound):
            await _svc(db_session).approve_series(
                other,
                dept.officer,
                batch,
                None,
                request_ids=await _ids_in(db_session, batch),
            )

    async def test_the_deciders_series_prompt_goes(self, db_session, dept, outbox):
        batch, _ = await _submitted(db_session, dept, 2)

        await _svc(db_session).approve_series(
            dept.org,
            dept.officer,
            batch,
            None,
            request_ids=await _ids_in(db_session, batch),
        )

        (prompt,) = await _notices(db_session, dept.officer.id, REVIEW_PROMPT_CATEGORY)
        assert prompt.expires_at is not None


class TestOneNoticeForTheBatch:
    async def test_the_member_gets_one_notice_listing_the_dates(
        self, db_session, dept, outbox
    ):
        await dept.policy(cap=2, cap_period="calendar_year")
        batch, _ = await _submitted(db_session, dept, 3)

        await _svc(db_session).approve_series(
            dept.org,
            dept.officer,
            batch,
            None,
            request_ids=await _ids_in(db_session, batch),
        )

        (notice,) = await _notices(db_session, dept.member.id, MEMBER_UPDATE_CATEGORY)
        assert notice.subject == "Waiver requests approved — Company Drill"
        assert notice.message == (
            'Your requests to be excused from 2 sessions of "Company Drill": '
            "November 20 and November 27, 2026 were approved. 1 other is still "
            "waiting for a decision."
        )
        assert notice.action_url == "/training/my-training"

    async def test_the_member_gets_one_email(self, db_session, dept, outbox):
        batch, _ = await _submitted(db_session, dept, 3)
        outbox.sent.clear()

        await _svc(db_session).approve_series(
            dept.org,
            dept.officer,
            batch,
            None,
            request_ids=await _ids_in(db_session, batch),
        )

        (email,) = outbox.sent
        assert email.to == dept.member.email
        assert email.context["outcome"] == "Approved"
        assert email.context["session_date"] == (
            "November 20, November 27 and December 4, 2026"
        )
        assert email.context["summary"] == (
            'Your requests to be excused from 3 sessions of "Company Drill": '
            "November 20, November 27 and December 4, 2026 were approved."
        )
        assert email.context["decided_by"] == dept.officer.display_name

    async def test_the_approval_does_not_file_a_renamed_session_under_the_first(
        self, db_session, dept, outbox
    ):
        batch, _ = await _submitted(db_session, dept, 2)
        second = (await _requests(db_session, dept.org))[1]
        second.event_title_snapshot = "Night Drill"
        await db_session.flush()
        outbox.sent.clear()

        await _svc(db_session).approve_series(
            dept.org,
            dept.officer,
            batch,
            None,
            request_ids=await _ids_in(db_session, batch),
        )

        (email,) = outbox.sent
        assert email.context["session_title"] == "Several sessions, listed above"

    async def test_each_cc_holder_gets_one_copy(self, db_session, dept, outbox):
        await dept.policy(cc_position_ids=[dept.records_pos])
        batch, _ = await _submitted(db_session, dept, 3)

        await _svc(db_session).approve_series(
            dept.org,
            dept.officer,
            batch,
            None,
            request_ids=await _ids_in(db_session, batch),
        )

        (copy,) = await _notices(db_session, dept.keeper.id, CC_NOTICE_CATEGORY)
        assert copy.message == (
            "Sam Member's requests to be excused from 3 sessions of "
            '"Company Drill": November 20, November 27 and December 4, 2026 '
            "were approved."
        )
        assert "Work" not in (copy.message or "")

    async def test_one_approval_reads_as_one_and_a_retry_sends_nothing(
        self, db_session, dept, outbox
    ):
        await dept.policy(cap=1, cap_period="calendar_year")
        batch, _ = await _submitted(db_session, dept, 2)
        outbox.sent.clear()

        await _svc(db_session).approve_series(
            dept.org,
            dept.officer,
            batch,
            None,
            request_ids=await _ids_in(db_session, batch),
        )
        again = await _svc(db_session).approve_series(
            dept.org,
            dept.officer,
            batch,
            None,
            request_ids=await _ids_in(db_session, batch),
        )

        assert again.approved == []
        (notice,) = await _notices(db_session, dept.member.id, MEMBER_UPDATE_CATEGORY)
        assert notice.subject == "Waiver request approved — Company Drill"
        assert notice.message == (
            'Your request to be excused from "Company Drill" on November 20, '
            "2026 was approved. 1 other is still waiting for a decision."
        )
        assert [m.to for m in outbox.sent] == [dept.member.email]

    async def test_approving_one_request_still_tells_the_member_about_it(
        self, db_session, dept, outbox
    ):
        await _submitted(db_session, dept, 2)
        first = (await _requests(db_session, dept.org))[0]
        outbox.sent.clear()

        await _svc(db_session).approve(dept.org, dept.officer, str(first.id), None)

        (notice,) = await _notices(db_session, dept.member.id, MEMBER_UPDATE_CATEGORY)
        assert notice.subject == "Waiver request approved — Company Drill"
        assert [m.to for m in outbox.sent] == [dept.member.email]


class TestTheQueueGroupsASeries:
    async def test_a_series_reaches_the_queue_earliest_session_first(
        self, db_session, dept, outbox, monkeypatch
    ):
        # The queue pages by request, so a series can be split across pages:
        # its earliest sessions must come first, or "Approve all" on the first
        # page spends the member's limit on later ones. Real time moves on
        # while a series is written, so the clock ticks here too.
        ticks = iter(range(10_000))
        monkeypatch.setattr(
            engine, "_now", lambda: NOW + timedelta(microseconds=next(ticks))
        )
        _, ids = await _submitted(db_session, dept, 3)

        first_page, total = await _svc(db_session).list_for_decider(
            dept.org, dept.officer, state="pending", limit=2
        )

        assert total == 3
        assert [r.event_id for r in first_page] == ids[:2]

    async def test_a_listed_request_carries_its_series_id(
        self, db_session, dept, outbox
    ):
        batch, _ = await _submitted(db_session, dept, 2)
        service = _svc(db_session)

        requests, _ = await service.list_for_decider(
            dept.org, dept.officer, state="pending"
        )
        bodies = await service.describe(dept.org, dept.officer, requests)

        assert {b["series_batch_id"] for b in bodies} == {batch}

    async def test_the_queue_lists_one_whole_series_on_request(
        self, db_session, dept, outbox
    ):
        # A series split across queue pages is loaded whole before "Approve
        # all", which approves only the requests the decider saw.
        batch, ids = await _submitted(db_session, dept, 3)
        await _submitted(db_session, dept, 2, start=FIRST + WEEK * 10)

        rows, total = await _svc(db_session).list_for_decider(
            dept.org, dept.officer, state="pending", series_batch_id=batch
        )

        assert total == 3
        assert [r.event_id for r in rows] == ids
        assert {r.series_batch_id for r in rows} == {batch}

    async def test_a_series_the_caller_cannot_decide_lists_nothing(
        self, db_session, dept, outbox
    ):
        batch, _ = await _submitted(db_session, dept, 2)

        rows, total = await _svc(db_session).list_for_decider(
            dept.org, dept.keeper, state="pending", series_batch_id=batch
        )

        assert (rows, total) == ([], 0)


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
    async def test_the_list_route_filters_by_series(
        self, as_user, db_session, dept, outbox
    ):
        batch, ids = await _submitted(db_session, dept, 3)
        await _submitted(db_session, dept, 2, start=FIRST + WEEK * 10)
        async with as_user(dept.officer) as client:
            resp = await client.get(
                "/api/v1/training/waivers/requests",
                params={"state": "pending", "series": batch, "limit": 200},
            )
        assert resp.status_code == 200, resp.text
        assert resp.json()["total"] == 3
        assert [r["event_id"] for r in resp.json()["items"]] == ids

    @pytest.mark.parametrize(
        "url",
        ["/api/v1/training/waivers/requests", "/api/v1/meetings/waiver-requests"],
    )
    async def test_an_overlong_series_id_is_refused_on_both_routers(
        self, as_user, dept, url
    ):
        async with as_user(dept.officer) as client:
            resp = await client.get(url, params={"series": "x" * 37})
        assert resp.status_code == 422

    async def test_training_route_reports_what_was_approved_and_left(
        self, as_user, db_session, dept, outbox
    ):
        await dept.policy(cap=1, cap_period="calendar_year")
        batch, ids = await _submitted(db_session, dept, 2)
        url = f"/api/v1/training/waivers/requests/series/{batch}/approve"
        async with as_user(dept.officer) as client:
            body = {"request_ids": await _ids_in(db_session, batch)}
            done = await client.post(url, json=body)
            again = await client.post(url, json=body)
        assert done.status_code == 200, done.text
        body = done.json()
        assert [r["event_id"] for r in body["approved"]] == ids[:1]
        assert [r["status"] for r in body["approved"]] == ["approved"]
        ((left,),) = [body["left_pending"]]
        assert left["request"]["event_id"] == ids[1]
        assert "cap" in left["reason"]
        # The one left pending is still waiting, so asking again is answered,
        # approves nothing and gives the same reason.
        assert again.status_code == 200, again.text
        assert again.json()["approved"] == []
        assert [p["request"]["event_id"] for p in again.json()["left_pending"]] == [
            ids[1]
        ]

    async def test_the_route_needs_the_requests_the_decider_saw(
        self, as_user, db_session, dept, outbox
    ):
        batch, _ = await _submitted(db_session, dept, 2)
        async with as_user(dept.officer) as client:
            refused = await client.post(
                f"/api/v1/training/waivers/requests/series/{batch}/approve", json={}
            )
        assert refused.status_code == 422
        stored = await _requests(db_session, dept.org)
        assert {r.status for r in stored} == {AttendanceWaiverStatus.PENDING}

    async def test_a_failed_email_still_reports_what_was_approved_and_left(
        self, as_user, db_session, dept, outbox
    ):
        # The email service rolls the session back on a failure, which
        # expires every loaded request, the ones left pending included.
        await dept.policy(cap=1, cap_period="calendar_year")
        batch, ids = await _submitted(db_session, dept, 2)

        async def broken(self, *args, **kwargs):
            # A failure after the email service has read the database, so
            # its rollback has an open transaction to end.
            await self.db.execute(select(AttendanceWaiverRequest.id).limit(1))
            raise RuntimeError("mail server down")

        with patch.object(
            engine.AttendanceWaiverEmails, "_send_for_series_decision", broken
        ):
            async with as_user(dept.officer) as client:
                done = await client.post(
                    f"/api/v1/training/waivers/requests/series/{batch}/approve",
                    json={"request_ids": await _ids_in(db_session, batch)},
                )

        assert done.status_code == 200, done.text
        assert [r["event_id"] for r in done.json()["approved"]] == ids[:1]
        assert [p["request"]["event_id"] for p in done.json()["left_pending"]] == [
            ids[1]
        ]

    async def test_a_member_cannot_approve_their_own_series(
        self, as_user, db_session, dept, outbox
    ):
        batch, _ = await _submitted(db_session, dept, 2)
        async with as_user(dept.member) as client:
            refused = await client.post(
                f"/api/v1/training/waivers/requests/series/{batch}/approve",
                json={"request_ids": await _ids_in(db_session, batch)},
            )
        assert refused.status_code == 403

    async def test_meeting_route(self, as_user, db_session, dept, outbox):
        ids = await _series(db_session, dept.org, make_meeting_event, 2, start=MEETING)
        made = await _svc(
            db_session, AttendanceWaiverWorkflow.BUSINESS_MEETING
        ).submit_series(dept.org, dept.member, ids, None, None)
        batch = made[0].series_batch_id
        async with as_user(dept.clerk) as client:
            done = await client.post(
                f"/api/v1/meetings/waiver-requests/series/{batch}/approve",
                json={"request_ids": await _ids_in(db_session, batch)},
            )
        assert done.status_code == 200, done.text
        assert [r["event_id"] for r in done.json()["approved"]] == ids


URL = "/api/v1/training/waivers/requests/series/{}/withdraw"


async def _live_prompts(db, officer_id: str):
    """The officer's review prompts not yet archived (an archived one has
    expired)."""
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    return [
        n
        for n in await _notices(db, officer_id, REVIEW_PROMPT_CATEGORY)
        if n.expires_at is None or n.expires_at.replace(tzinfo=None) > now
    ]


async def _withdraw_all(db, dept, batch, ids=None):
    return await _svc(db).withdraw_series(
        dept.org,
        dept.member,
        batch,
        request_ids=ids if ids is not None else await _ids_in(db, batch),
    )


class TestWithdrawAll:
    async def test_every_listed_pending_request_is_withdrawn_and_logged(
        self, db_session, dept, outbox
    ):
        batch, ids = await _submitted(db_session, dept, 3)

        withdrawn = await _withdraw_all(db_session, dept, batch)

        assert [r.event_id for r in withdrawn] == ids
        stored = await _requests(db_session, dept.org)
        assert {r.status for r in stored} == {AttendanceWaiverStatus.WITHDRAWN}
        # The session is free again, so the member may ask once more.
        assert {r.live_key for r in stored} == {None}
        logged = await db_session.execute(
            select(AttendanceWaiverRequestAction.request_id).where(
                AttendanceWaiverRequestAction.action == AttendanceWaiverAction.WITHDRAWN
            )
        )
        assert sorted(logged.scalars().all()) == sorted(r.id for r in stored)

    async def test_only_the_requests_the_member_was_shown(
        self, db_session, dept, outbox
    ):
        batch, ids = await _submitted(db_session, dept, 3)
        stored = await _requests(db_session, dept.org)
        shown = [str(stored[0].id), str(stored[1].id)]

        withdrawn = await _withdraw_all(db_session, dept, batch, shown)

        assert [r.event_id for r in withdrawn] == ids[:2]
        stored = await _requests(db_session, dept.org)
        assert [r.status for r in stored] == [
            AttendanceWaiverStatus.WITHDRAWN,
            AttendanceWaiverStatus.WITHDRAWN,
            AttendanceWaiverStatus.PENDING,
        ]

    async def test_a_decided_request_is_left_as_it_is(self, db_session, dept, outbox):
        batch, ids = await _submitted(db_session, dept, 3)
        first = (await _requests(db_session, dept.org))[0]
        await _svc(db_session).approve(dept.org, dept.officer, str(first.id))

        withdrawn = await _withdraw_all(db_session, dept, batch)

        assert [r.event_id for r in withdrawn] == ids[1:]
        stored = await _requests(db_session, dept.org)
        assert [r.status for r in stored] == [
            AttendanceWaiverStatus.APPROVED,
            AttendanceWaiverStatus.WITHDRAWN,
            AttendanceWaiverStatus.WITHDRAWN,
        ]

    async def test_the_officers_prompt_goes_once_nothing_waits(
        self, db_session, dept, outbox
    ):
        batch, _ = await _submitted(db_session, dept, 2)
        assert await _live_prompts(db_session, dept.officer.id)

        await _withdraw_all(db_session, dept, batch)

        assert await _live_prompts(db_session, dept.officer.id) == []

    async def test_a_decider_is_refused_and_anyone_else_finds_nothing(
        self, db_session, dept, outbox
    ):
        batch, _ = await _submitted(db_session, dept, 2)
        ids = await _ids_in(db_session, batch)

        with pytest.raises(PermissionError):
            await _svc(db_session).withdraw_series(
                dept.org, dept.officer, batch, request_ids=ids
            )
        with pytest.raises(AttendanceWaiverNotFound):
            await _svc(db_session).withdraw_series(
                dept.org, dept.keeper, batch, request_ids=ids
            )
        with pytest.raises(AttendanceWaiverNotFound):
            await _svc(db_session).withdraw_series(
                dept.org, dept.member, "no-such-series", request_ids=ids
            )
        stored = await _requests(db_session, dept.org)
        assert {r.status for r in stored} == {AttendanceWaiverStatus.PENDING}


class TestOneEmailForTheBatch:
    async def test_the_officers_get_one_email_naming_every_session(
        self, db_session, dept, outbox
    ):
        batch, _ = await _submitted(db_session, dept, 3)
        outbox.sent.clear()

        await _withdraw_all(db_session, dept, batch)

        (email,) = outbox.sent
        assert email.to == dept.officer.email
        assert email.context["session_date"] == (
            "November 20, November 27 and December 4, 2026"
        )
        assert email.context["summary"] == (
            "Sam Member withdrew their requests to be excused from 3 sessions of "
            '"Company Drill": November 20, November 27 and December 4, 2026.'
        )

    async def test_the_email_names_only_what_was_withdrawn(
        self, db_session, dept, outbox
    ):
        batch, _ = await _submitted(db_session, dept, 3)
        first = (await _requests(db_session, dept.org))[0]
        await _svc(db_session).approve(dept.org, dept.officer, str(first.id))
        outbox.sent.clear()

        await _withdraw_all(db_session, dept, batch)

        (email,) = outbox.sent
        assert email.context["summary"] == (
            "Sam Member withdrew their requests to be excused from 2 sessions of "
            '"Company Drill": November 27 and December 4, 2026.'
        )

    async def test_a_renamed_session_is_not_filed_under_the_first_title(
        self, db_session, dept, outbox
    ):
        batch, _ = await _submitted(db_session, dept, 2)
        second = (await _requests(db_session, dept.org))[1]
        second.event_title_snapshot = "Night Drill"
        await db_session.flush()
        outbox.sent.clear()

        await _withdraw_all(db_session, dept, batch)

        (email,) = outbox.sent
        assert email.context["session_title"] == "Several sessions, listed above"
        assert email.context["summary"] == (
            "Sam Member withdrew their requests to be excused from 2 sessions: "
            '"Company Drill": November 20, 2026; "Night Drill": November 27, 2026.'
        )

    async def test_a_batch_of_one_title_names_it(self, db_session, dept, outbox):
        batch, _ = await _submitted(db_session, dept, 2)
        outbox.sent.clear()

        await _withdraw_all(db_session, dept, batch)

        (email,) = outbox.sent
        assert email.context["session_title"] == "Company Drill"

    async def test_one_withdrawal_reads_as_one_and_a_retry_sends_nothing(
        self, db_session, dept, outbox
    ):
        batch, _ = await _submitted(db_session, dept, 2)
        first = (await _requests(db_session, dept.org))[0]
        outbox.sent.clear()

        await _withdraw_all(db_session, dept, batch, [str(first.id)])
        with pytest.raises(ValueError, match="Nothing in this series is waiting"):
            await _withdraw_all(db_session, dept, batch, [str(first.id)])

        (email,) = outbox.sent
        assert email.context["summary"] == (
            'Sam Member withdrew their request to be excused from "Company Drill" '
            "on November 20, 2026."
        )


class TestWithdrawRoutes:
    async def test_the_route_withdraws_and_returns_the_requests(
        self, as_user, db_session, dept, outbox
    ):
        batch, ids = await _submitted(db_session, dept, 2)
        async with as_user(dept.member) as client:
            resp = await client.post(
                URL.format(batch),
                json={"request_ids": await _ids_in(db_session, batch)},
            )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert [r["event_id"] for r in body] == ids
        assert {r["status"] for r in body} == {"withdrawn"}

    async def test_the_route_needs_the_requests_the_member_saw(
        self, as_user, db_session, dept, outbox
    ):
        batch, _ = await _submitted(db_session, dept, 2)
        async with as_user(dept.member) as client:
            resp = await client.post(URL.format(batch), json={})
        assert resp.status_code == 422
        stored = await _requests(db_session, dept.org)
        assert {r.status for r in stored} == {AttendanceWaiverStatus.PENDING}

    async def test_a_decider_gets_403(self, as_user, db_session, dept, outbox):
        batch, _ = await _submitted(db_session, dept, 2)
        async with as_user(dept.officer) as client:
            resp = await client.post(
                URL.format(batch),
                json={"request_ids": await _ids_in(db_session, batch)},
            )
        assert resp.status_code == 403

    async def test_the_meetings_route_answers_too(
        self, as_user, db_session, dept, outbox
    ):
        async with as_user(dept.member) as client:
            resp = await client.post(
                "/api/v1/meetings/waiver-requests/series/no-such-series/withdraw",
                json={},
            )
        # Validated before anything is read: the route exists and needs the
        # requests the member saw, as the training one does.
        assert resp.status_code == 422

    async def test_a_failed_email_still_returns_the_withdrawn_requests(
        self, as_user, db_session, dept, outbox
    ):
        batch, ids = await _submitted(db_session, dept, 2)

        async def broken(self, *args, **kwargs):
            # Fails after reading, so its rollback ends an open transaction
            # and expires what the session had loaded.
            await self.db.execute(select(AttendanceWaiverRequest.id).limit(1))
            raise RuntimeError("mail server down")

        with patch.object(
            engine.AttendanceWaiverEmails, "_send_for_series_withdrawal", broken
        ):
            async with as_user(dept.member) as client:
                resp = await client.post(
                    URL.format(batch),
                    json={"request_ids": await _ids_in(db_session, batch)},
                )

        assert resp.status_code == 200, resp.text
        assert [r["event_id"] for r in resp.json()] == ids
