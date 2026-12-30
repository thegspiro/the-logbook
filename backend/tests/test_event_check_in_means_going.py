"""A member who is checked in is Going (app review B17 pass 10, EV2-83).

A member who answered Maybe or Not going, or who was on the waitlist, and
then came was checked in with their old answer left in place. Finalize
credited their time, but the event page's checked-in count (Going rows only)
left them out, and the attendance rate, which divides every check-in by the
Going answers, counted them above the line and not below it: five Going, all
there, plus two Maybes who came read 140%.

An approved attendance request and a signup-sheet check-in already made the
member Going. These are the four doors that did not. DB mocked; no MySQL.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.models.event import RSVPStatus
from app.schemas.event import RSVPOverride
from app.services.event_service import EventService

pytestmark = pytest.mark.unit


def _one(value):
    result = MagicMock()
    result.scalar_one_or_none.return_value = value
    return result


def _running_event():
    now = datetime.now(timezone.utc)
    return SimpleNamespace(
        id="event-1",
        organization_id="org-1",
        custom_fields={},
        attendance_finalized_at=None,
        start_datetime=now - timedelta(minutes=20),
        end_datetime=now + timedelta(hours=1),
        actual_start_time=None,
        actual_end_time=None,
        is_cancelled=False,
        is_draft=False,
        max_attendees=None,
        check_in_window_type=None,
        check_in_minutes_before=60,
        check_in_minutes_after=15,
    )


def _rsvp(status):
    return SimpleNamespace(
        id="rsvp-1",
        status=status,
        guest_count=0,
        present_without_seat=False,
        answer_before_check_in=None,
        guests_before_check_in=None,
        notes=None,
        checked_in=False,
        checked_in_at=None,
        checked_out_at=None,
        early_check_in_minutes=None,
        override_check_in_at=None,
        override_check_out_at=None,
        override_duration_minutes=None,
        attendance_duration_minutes=None,
        overridden_by=None,
        overridden_at=None,
        updated_at=None,
    )


def _service(results):
    db = MagicMock()
    db.execute = AsyncMock(side_effect=results)
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    db.flush = AsyncMock()
    db.add = MagicMock()
    service = EventService(db)
    service._auto_create_training_record = AsyncMock()
    service._evaluate_session_phase_warning = AsyncMock(return_value=None)
    return service


ORG = SimpleNamespace(timezone="UTC")
MEMBER = SimpleNamespace(id="user-1", organization_id="another-org")

ANSWERS_OTHER_THAN_GOING = [
    RSVPStatus.MAYBE,
    RSVPStatus.NOT_GOING,
    RSVPStatus.WAITLISTED,
]


@pytest.mark.parametrize("answer", ANSWERS_OTHER_THAN_GOING)
async def test_an_officer_s_check_in_makes_the_member_going(answer):
    rsvp = _rsvp(answer)
    service = _service([_one(_running_event()), _one(ORG), _one(MEMBER), _one(rsvp)])

    _, error = await service.check_in_attendee("event-1", "user-1", "org-1")

    assert error is None
    assert rsvp.checked_in is True
    assert rsvp.status == RSVPStatus.GOING


@pytest.mark.parametrize("answer", ANSWERS_OTHER_THAN_GOING)
async def test_a_member_s_own_check_in_makes_them_going(answer):
    rsvp = _rsvp(answer)
    service = _service([_one(_running_event()), _one(MEMBER), _one(ORG), _one(rsvp)])

    _, error, _ = await service.self_check_in("event-1", "user-1", "org-1")

    assert error is None
    assert rsvp.checked_in is True
    assert rsvp.status == RSVPStatus.GOING


async def test_adding_a_member_as_checked_in_makes_them_going():
    rsvp = _rsvp(RSVPStatus.MAYBE)
    service = _service([_one(_running_event()), _one(MEMBER), _one(rsvp)])

    _, error = await service.manager_add_attendee(
        "event-1", "user-1", "org-1", "officer-1", status="maybe", checked_in=True
    )

    assert error is None
    assert rsvp.checked_in is True
    assert rsvp.status == RSVPStatus.GOING


async def test_adding_a_member_without_checking_them_in_keeps_the_answer_given():
    rsvp = _rsvp(RSVPStatus.GOING)
    service = _service([_one(_running_event()), _one(MEMBER), _one(rsvp)])

    await service.manager_add_attendee(
        "event-1", "user-1", "org-1", "officer-1", status="maybe"
    )

    assert rsvp.checked_in is False
    assert rsvp.status == RSVPStatus.MAYBE


async def test_entering_an_arrival_time_makes_the_member_going():
    event = _running_event()
    rsvp = _rsvp(RSVPStatus.NOT_GOING)
    service = _service([_one(event), _one(rsvp)])

    _, error = await service.override_rsvp_attendance(
        "event-1",
        "user-1",
        "org-1",
        "officer-1",
        RSVPOverride(override_check_in_at=event.start_datetime),
    )

    assert error is None
    assert rsvp.checked_in is True
    assert rsvp.status == RSVPStatus.GOING


async def test_a_correction_with_no_arrival_time_leaves_the_answer_alone():
    rsvp = _rsvp(RSVPStatus.MAYBE)
    service = _service([_one(_running_event()), _one(rsvp)])

    await service.override_rsvp_attendance(
        "event-1",
        "user-1",
        "org-1",
        "officer-1",
        RSVPOverride(override_duration_minutes=30),
    )

    assert rsvp.checked_in is False
    assert rsvp.status == RSVPStatus.MAYBE
