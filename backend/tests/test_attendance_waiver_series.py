"""Asking to be excused from the rest of a series (owner decision 2026-12-05).

A member who declines every future occurrence of a recurring session or
meeting can ask to be excused from each one in the same form: one request per
occurrence, each decided on its own. Before sending, the form asks the server
which occurrences it may ask about. That answer covers exactly the series'
future occurrences the series RSVP covers, each assessed as the single-event
form would assess it, and marks the ones that would be past the member's
waiver limit if every earlier one in the series were approved.
"""

import uuid
from datetime import timedelta
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import update

from app.api.v1.endpoints import attendance_waiver_requests, meeting_waiver_requests
from app.models.attendance_waiver import AttendanceWaiverWorkflow
from app.models.event import Event
from app.services.attendance_waiver_service import AttendanceWaiverService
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

# Far ahead, so the occurrences are in the future whenever the suite runs.
FIRST = utc(2030, 1, 10, 23)
WEEK = timedelta(days=7)


async def _series(db, org_id, make, count, *, past=0, cancelled=()):
    """A parent and its children, one a week from FIRST; ``past`` extra
    occurrences long gone, ``cancelled`` indexes cancelled. The event ids."""
    ids = [await make(db, org_id, FIRST + WEEK * n) for n in range(count)]
    ids += [await make(db, org_id, utc(2020, 1, 1 + n, 23)) for n in range(past)]
    parent, children = ids[0], ids[1:]
    await db.execute(update(Event).where(Event.id == parent).values(is_recurring=True))
    if children:
        await db.execute(
            update(Event)
            .where(Event.id.in_(children))
            .values(recurrence_parent_id=parent)
        )
    for index in cancelled:
        await db.execute(
            update(Event).where(Event.id == ids[index]).values(is_cancelled=True)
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
    await set_policy(db_session, org_id, approver_position_ids=[officer_pos])
    await set_meeting_policy(db_session, org_id, approver_position_ids=[clerk_pos])
    requirement = await make_requirement(db_session, org_id)

    async def drill(db, org, start):
        return await make_session(db, org, start, link=[requirement])

    await db_session.flush()
    return SimpleNamespace(
        org=org_id, member=member, officer=officer, drill=drill, officer_pos=officer_pos
    )


async def _ask_series(
    db, dept, event_id, workflow=AttendanceWaiverWorkflow.TRAINING_SESSION
):
    return await AttendanceWaiverService(db, workflow).series_eligibility(
        dept.org, await load(db, dept.member), event_id
    )


async def test_covers_the_future_occurrences_in_order(db_session, dept):
    ids = await _series(db_session, dept.org, dept.drill, 4, past=1, cancelled=(2,))

    answer = await _ask_series(db_session, dept, ids[0])

    assert [o.event_id for o in answer] == [ids[0], ids[1], ids[3]]
    assert all(o.allowed for o in answer)


async def test_any_occurrence_finds_the_whole_series(db_session, dept):
    ids = await _series(db_session, dept.org, dept.drill, 3)

    answer = await _ask_series(db_session, dept, ids[2])

    assert [o.event_id for o in answer] == ids


async def test_a_session_outside_a_series_is_its_own_series(db_session, dept):
    alone = await dept.drill(db_session, dept.org, FIRST)

    answer = await _ask_series(db_session, dept, alone)

    assert [o.event_id for o in answer] == [alone]


async def test_an_occurrence_already_asked_about_is_refused(db_session, dept):
    ids = await _series(db_session, dept.org, dept.drill, 3)
    await AttendanceWaiverService(db_session).submit(
        dept.org, await load(db_session, dept.member), ids[1], None, "Work"
    )

    answer = await _ask_series(db_session, dept, ids[0])

    assert [o.allowed for o in answer] == [True, False, True]
    assert answer[1].refusal_code == "already_requested"


async def test_marks_the_occurrences_past_the_limit(db_session, dept):
    await set_policy(
        db_session,
        dept.org,
        approver_position_ids=[dept.officer_pos],
        cap=2,
        cap_period="calendar_year",
    )
    ids = await _series(db_session, dept.org, dept.drill, 3)

    answer = await _ask_series(db_session, dept, ids[0])

    assert [o.allowed for o in answer] == [True, True, True]
    assert [o.beyond_cap for o in answer] == [False, False, True]


async def test_no_limit_marks_nothing(db_session, dept):
    ids = await _series(db_session, dept.org, dept.drill, 3)

    answer = await _ask_series(db_session, dept, ids[0])

    assert [o.beyond_cap for o in answer] == [False, False, False]


async def test_the_training_route_answers_for_the_caller(db_session, dept):
    ids = await _series(db_session, dept.org, dept.drill, 2)

    response = (
        await attendance_waiver_requests.get_attendance_waiver_series_eligibility(
            event_id=ids[0],
            db=db_session,
            current_user=await load(db_session, dept.member),
        )
    )

    assert [o.event_id for o in response.occurrences] == ids
    assert all(o.allowed for o in response.occurrences)


async def test_the_meeting_route_answers_for_meetings(db_session, dept):
    ids = await _series(db_session, dept.org, make_meeting_event, 2)

    response = await meeting_waiver_requests.get_meeting_waiver_series_eligibility(
        event_id=ids[0],
        db=db_session,
        current_user=await load(db_session, dept.member),
    )

    assert [o.event_id for o in response.occurrences] == ids
    assert all(o.allowed for o in response.occurrences)


async def test_another_departments_series_is_not_found(db_session, dept):
    ids = await _series(db_session, dept.org, dept.drill, 2)
    elsewhere = await make_org(db_session)
    outsider = await make_member(db_session, elsewhere, "Una")

    with pytest.raises(HTTPException) as refused:
        await attendance_waiver_requests.get_attendance_waiver_series_eligibility(
            event_id=ids[0],
            db=db_session,
            current_user=await load(db_session, outsider),
        )

    assert refused.value.status_code == 404


async def test_an_unknown_id_is_not_found(db_session, dept):
    with pytest.raises(HTTPException) as refused:
        await attendance_waiver_requests.get_attendance_waiver_series_eligibility(
            event_id=str(uuid.uuid4()),
            db=db_session,
            current_user=await load(db_session, dept.member),
        )

    assert refused.value.status_code == 404
