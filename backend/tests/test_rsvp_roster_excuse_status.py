"""The attendance roster says whether a member who declined asked to be excused
(owner decision 2026-12-05).

The roster that an event's organizer and the officers read reports, per RSVP,
the status of the member's request to be excused from that event: pending,
approved, denied or expired. It never carries the reason, which stays with the
member and the officers who decide requests. A withdrawn or voided request is
no request at all, so the roster reports nothing for it.
"""

import uuid
from datetime import timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import update

from app.api.v1.endpoints import events
from app.models.attendance_waiver import AttendanceWaiverWorkflow
from app.models.event import Event
from app.schemas.event import RSVPCreate
from app.services.attendance_waiver_service import (
    AttendanceWaiverService,
    excuse_request_statuses,
)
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
    sam = await make_member(db_session, org_id, "Sam")
    ria = await make_member(db_session, org_id, "Ria")
    officer = await make_member(db_session, org_id, "Olive")
    organizer = await make_member(db_session, org_id, "Otto")
    clerk = await make_member(db_session, org_id, "Cleo")
    await assign(db_session, officer, officer_pos)
    await assign(db_session, clerk, clerk_pos)
    await set_policy(db_session, org_id, approver_position_ids=[officer_pos])
    await set_meeting_policy(db_session, org_id, approver_position_ids=[clerk_pos])
    requirement = await make_requirement(db_session, org_id)
    drill = await make_session(db_session, org_id, DRILL, link=[requirement])
    meeting = await make_meeting_event(db_session, org_id, DRILL + timedelta(days=1))
    await db_session.execute(
        update(Event)
        .where(Event.id.in_([drill, meeting]))
        .values(organizer_id=organizer)
    )
    await db_session.flush()
    return SimpleNamespace(
        org=org_id,
        sam=sam,
        ria=ria,
        officer=officer,
        organizer=organizer,
        drill=drill,
        meeting=meeting,
    )


async def _decline(db, dept, member, event_id):
    _, error = await EventService(db).create_or_update_rsvp(
        event_id=event_id,
        user_id=member,
        rsvp_data=RSVPCreate(status="not_going"),
        organization_id=dept.org,
    )
    assert error is None, error


async def _ask(
    db, dept, member, event_id, workflow=AttendanceWaiverWorkflow.TRAINING_SESSION
):
    return await AttendanceWaiverService(db, workflow).submit(
        dept.org, await load(db, member), event_id, None, "Work shift"
    )


async def _roster(db, dept, event_id):
    rows = await events.list_event_rsvps(
        event_id=uuid.UUID(event_id),
        status_filter=None,
        skip=0,
        limit=100,
        db=db,
        current_user=await load(db, dept.organizer),
    )
    return {str(r.user_id): r for r in rows}


async def test_the_roster_reports_a_pending_request(db_session, dept):
    await _decline(db_session, dept, dept.sam, dept.drill)
    await _decline(db_session, dept, dept.ria, dept.drill)
    await _ask(db_session, dept, dept.sam, dept.drill)

    roster = await _roster(db_session, dept, dept.drill)

    assert roster[dept.sam].excuse_request_status == "pending"
    assert roster[dept.ria].excuse_request_status is None


async def test_the_roster_never_carries_the_reason(db_session, dept):
    await _decline(db_session, dept, dept.sam, dept.drill)
    await _ask(db_session, dept, dept.sam, dept.drill)

    roster = await _roster(db_session, dept, dept.drill)

    assert "Work shift" not in roster[dept.sam].model_dump_json()


async def test_a_decision_is_reported(db_session, dept):
    await _decline(db_session, dept, dept.sam, dept.drill)
    approved = await _ask(db_session, dept, dept.sam, dept.drill)
    await AttendanceWaiverService(db_session).approve(
        dept.org, await load(db_session, dept.officer), approved.id
    )

    roster = await _roster(db_session, dept, dept.drill)

    assert roster[dept.sam].excuse_request_status == "approved"


async def test_a_withdrawn_request_is_not_reported(db_session, dept):
    await _decline(db_session, dept, dept.sam, dept.drill)
    request = await _ask(db_session, dept, dept.sam, dept.drill)
    await AttendanceWaiverService(db_session).withdraw(
        dept.org, await load(db_session, dept.sam), request.id
    )

    roster = await _roster(db_session, dept, dept.drill)

    assert roster[dept.sam].excuse_request_status is None


async def test_a_meeting_roster_reports_meeting_requests(db_session, dept):
    await _decline(db_session, dept, dept.sam, dept.meeting)
    await _ask(
        db_session,
        dept,
        dept.sam,
        dept.meeting,
        AttendanceWaiverWorkflow.BUSINESS_MEETING,
    )

    roster = await _roster(db_session, dept, dept.meeting)

    assert roster[dept.sam].excuse_request_status == "pending"


async def test_statuses_are_scoped_to_the_organization(db_session, dept):
    await _decline(db_session, dept, dept.sam, dept.drill)
    await _ask(db_session, dept, dept.sam, dept.drill)
    elsewhere = await make_org(db_session)

    assert await excuse_request_statuses(db_session, elsewhere, dept.drill) == {}
    assert await excuse_request_statuses(db_session, dept.org, dept.drill) == {
        dept.sam: "pending"
    }
