"""The request history keeps the order its entries were written in, within a
second.

The decision log's times were whole seconds, so two entries on one request
written in the same second tied, and the history broke the tie by the
lifecycle's rank (``WAIVER_ACTION_ORDER``). That rank is right for a submission and
its decision but wrong in general: a Chief's override ranks above a
reschedule, so an override followed in the same second by a move read as the
move coming first. The column now keeps microseconds (migration
a4b23dbf1108), so the written order holds.
"""

from datetime import date, datetime, timedelta

import pytest
from sqlalchemy import select

from app.models.attendance_waiver import (
    AttendanceWaiverAction,
    AttendanceWaiverRequest,
    AttendanceWaiverRequestAction,
    AttendanceWaiverStatus,
    AttendanceWaiverWorkflow,
)
from app.services.attendance_waiver_service import AttendanceWaiverService
from tests.waiver_request_support import load, make_member, make_org, uid, utc

pytestmark = pytest.mark.integration

# One second, three entries: the submission, then the Chief's override, then
# the session moving. Ranked by lifecycle alone, the move (1) sorts ahead of
# the override (2).
SECOND = utc(2026, 11, 3, 15)
WRITTEN = [
    (AttendanceWaiverAction.SUBMITTED, 100),
    (AttendanceWaiverAction.CHIEF_OVERRIDE, 400_000),
    (AttendanceWaiverAction.RESCHEDULED, 800_000),
]


@pytest.fixture
async def request_with_log(db_session):
    org = await make_org(db_session)
    member = await make_member(db_session, org, "Robin")
    request = AttendanceWaiverRequest(
        id=uid(),
        organization_id=org,
        workflow=AttendanceWaiverWorkflow.TRAINING_SESSION,
        user_id=member,
        event_id=None,
        event_title_snapshot="Company Drill",
        event_start_snapshot=utc(2026, 11, 20, 23),
        session_date=date(2026, 11, 20),
        status=AttendanceWaiverStatus.PENDING,
        category="Family",
        reason="Childcare",
        submitted_at=SECOND,
    )
    db_session.add(request)
    await db_session.flush()
    for action, micros in WRITTEN:
        db_session.add(
            AttendanceWaiverRequestAction(
                id=uid(),
                organization_id=org,
                request_id=request.id,
                action=action,
                actor_id=None,
                created_at=SECOND + timedelta(microseconds=micros),
            )
        )
    await db_session.flush()
    # Read back from the database, not the identity map, which still holds
    # the values as written.
    db_session.expunge_all()
    return org, member, str(request.id)


async def test_the_column_keeps_the_fraction_of_a_second(db_session, request_with_log):
    _, _, request_id = request_with_log

    stored = (
        (
            await db_session.execute(
                select(AttendanceWaiverRequestAction.created_at)
                .where(AttendanceWaiverRequestAction.request_id == request_id)
                .order_by(AttendanceWaiverRequestAction.created_at)
            )
        )
        .scalars()
        .all()
    )

    assert [s.microsecond for s in stored] == [m for _, m in WRITTEN]


async def test_the_history_reads_in_the_order_it_was_written(
    db_session, request_with_log
):
    org, member, request_id = request_with_log
    request = await db_session.get(AttendanceWaiverRequest, request_id)

    (body,) = await AttendanceWaiverService(db_session).describe(
        org, await load(db_session, member), [request], with_actions=True
    )

    assert [a["action"] for a in body["actions"]] == [a.value for a, _ in WRITTEN]


async def test_entries_written_before_the_change_still_tie_break_by_lifecycle(
    db_session,
):
    """Rows written in whole seconds keep the old tie-break, which is right
    for the case it was written for: a submission and its decision."""
    org = await make_org(db_session)
    member = await make_member(db_session, org, "Sam")
    request = AttendanceWaiverRequest(
        id=uid(),
        organization_id=org,
        workflow=AttendanceWaiverWorkflow.TRAINING_SESSION,
        user_id=member,
        event_id=None,
        event_title_snapshot="Company Drill",
        event_start_snapshot=utc(2026, 11, 20, 23),
        session_date=date(2026, 11, 20),
        status=AttendanceWaiverStatus.APPROVED,
        category="Family",
        reason="Childcare",
        submitted_at=SECOND,
    )
    db_session.add(request)
    await db_session.flush()
    # Added decision first: the lifecycle still puts the submission ahead.
    for action in (AttendanceWaiverAction.APPROVED, AttendanceWaiverAction.SUBMITTED):
        db_session.add(
            AttendanceWaiverRequestAction(
                id=uid(),
                organization_id=org,
                request_id=request.id,
                action=action,
                actor_id=None,
                created_at=datetime(2026, 11, 3, 15, tzinfo=SECOND.tzinfo),
            )
        )
    await db_session.flush()

    (body,) = await AttendanceWaiverService(db_session).describe(
        org, await load(db_session, member), [request], with_actions=True
    )

    assert [a["action"] for a in body["actions"]] == ["submitted", "approved"]
