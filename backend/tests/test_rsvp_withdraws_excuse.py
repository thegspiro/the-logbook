"""Saying you are coming takes back a request to be excused (owner decision
2026-12-05).

A member who asked to be excused and then changes their RSVP to Going (or
joins the waitlist) no longer needs to be excused, so their pending request
is withdrawn as if they had withdrawn it: the decision log says so, and the
deciders stop being asked. An approved request is left alone; reversing a
decision is the deciders' call. A Not going RSVP leaves a request untouched.
"""

from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import UUID

import pytest
from sqlalchemy import select

from app.api.v1.endpoints import events as events_api
from app.models.attendance_waiver import (
    AttendanceWaiverAction,
    AttendanceWaiverRequest,
    AttendanceWaiverRequestAction,
    AttendanceWaiverStatus,
    AttendanceWaiverWorkflow,
)
from app.schemas.event import RSVPCreate
from app.services.attendance_waiver_service import AttendanceWaiverService
from app.services.event_service import EventService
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

# Far enough ahead that the session is open to RSVPs and requests whenever
# the suite runs.
DRILL = utc(2030, 1, 10, 23)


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
    await set_policy(db_session, org_id, approver_position_ids=[officer_pos])
    await set_meeting_policy(db_session, org_id, approver_position_ids=[clerk_pos])
    requirement = await make_requirement(db_session, org_id)
    drill = await make_session(db_session, org_id, DRILL, link=[requirement])
    meeting = await make_meeting_event(db_session, org_id, DRILL + timedelta(days=1))
    await db_session.flush()
    return SimpleNamespace(
        org=org_id,
        member=member,
        officer=officer,
        drill=drill,
        meeting=meeting,
    )


async def _ask(db, dept, event_id, workflow=AttendanceWaiverWorkflow.TRAINING_SESSION):
    return await AttendanceWaiverService(db, workflow).submit(
        dept.org, await load(db, dept.member), event_id, None, "Work shift"
    )


async def _rsvp(db, dept, event_id, status):
    rsvp, error = await EventService(db).create_or_update_rsvp(
        event_id=event_id,
        user_id=dept.member,
        rsvp_data=RSVPCreate(status=status),
        organization_id=dept.org,
    )
    assert error is None, error
    return rsvp


async def _status(db, request_id):
    return (
        await db.execute(
            select(AttendanceWaiverRequest.status)
            .where(AttendanceWaiverRequest.id == request_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


async def test_going_withdraws_a_pending_request(db_session, dept):
    await _rsvp(db_session, dept, dept.drill, "not_going")
    request = await _ask(db_session, dept, dept.drill)

    rsvp = await _rsvp(db_session, dept, dept.drill, "going")

    assert rsvp.status.value == "going"
    assert await _status(db_session, request.id) == AttendanceWaiverStatus.WITHDRAWN
    (logged,) = (
        (
            await db_session.execute(
                select(AttendanceWaiverRequestAction).where(
                    AttendanceWaiverRequestAction.request_id == request.id,
                    AttendanceWaiverRequestAction.action
                    == AttendanceWaiverAction.WITHDRAWN,
                )
            )
        )
        .scalars()
        .all()
    )
    assert logged.actor_id == dept.member


async def test_a_meeting_request_is_withdrawn_too(db_session, dept):
    await _rsvp(db_session, dept, dept.meeting, "not_going")
    request = await _ask(
        db_session, dept, dept.meeting, AttendanceWaiverWorkflow.BUSINESS_MEETING
    )

    await _rsvp(db_session, dept, dept.meeting, "going")

    assert await _status(db_session, request.id) == AttendanceWaiverStatus.WITHDRAWN


async def test_an_approved_request_is_left_for_the_deciders(db_session, dept):
    await _rsvp(db_session, dept, dept.drill, "not_going")
    request = await _ask(db_session, dept, dept.drill)
    await AttendanceWaiverService(db_session).approve(
        dept.org, await load(db_session, dept.officer), request.id
    )

    await _rsvp(db_session, dept, dept.drill, "going")

    assert await _status(db_session, request.id) == AttendanceWaiverStatus.APPROVED


async def test_not_going_again_leaves_it_pending(db_session, dept):
    await _rsvp(db_session, dept, dept.drill, "not_going")
    request = await _ask(db_session, dept, dept.drill)

    await _rsvp(db_session, dept, dept.drill, "not_going")

    assert await _status(db_session, request.id) == AttendanceWaiverStatus.PENDING


async def test_a_failed_withdrawal_still_answers_the_saved_rsvp(db_session, dept):
    """The RSVP commits before the withdrawal runs, so a withdrawal that fails
    (an officer approving the request in the same moment, say) must not turn
    the member's saved answer into an error. The failure rolls the session
    back, which expires the signed-in member the endpoint then reads."""
    await _rsvp(db_session, dept, dept.drill, "not_going")
    # Read before the call: the rollback under test expires every loaded row.
    request_id = (await _ask(db_session, dept, dept.drill)).id
    member = await load(db_session, dept.member)
    name = member.display_name

    with patch.object(
        AttendanceWaiverService,
        "withdraw",
        AsyncMock(side_effect=ValueError("This request has already been decided.")),
    ):
        answered = await events_api.create_or_update_rsvp(
            event_id=UUID(str(dept.drill)),
            rsvp_data=RSVPCreate(status="going"),
            override=False,
            db=db_session,
            current_user=member,
        )

    assert answered.status == "going"
    assert answered.user_name == name
    assert await _status(db_session, request_id) == AttendanceWaiverStatus.PENDING
