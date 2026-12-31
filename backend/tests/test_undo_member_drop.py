"""
Undo a mistaken drop (W15-3).

A member dropped by mistake could not be put back the same day: a rejoin
refuses a return date on or before the last day of service. The owner chose an
undo-drop action instead of redefining how service is counted. Within a week of
the drop it restores the member and reopens the stint the drop closed, so the
member's service runs on unbroken — no gap, no second stint.
"""

import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.api.v1.endpoints.member_status import (
    UNDO_DROP_WINDOW_DAYS,
    UndoDropRequest,
    get_undo_drop_availability,
    undo_member_drop,
)
from app.models.user import MemberServicePeriod, Organization, User, UserStatus

pytestmark = [pytest.mark.integration]


async def _org(db_session) -> Organization:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Undo Drop Department",
        slug=f"undodrop-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _user(db_session, org, **overrides) -> User:
    handle = uuid.uuid4().hex[:10]
    fields = dict(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"u-{handle}",
        email=f"{handle}@undodrop.test",
        first_name="Sam",
        last_name="Smith",
        password_hash="x",
        status=UserStatus.ACTIVE,
        hire_date=date(2018, 3, 1),
        # Loaded, as get_current_user loads it: the privilege ceiling reads it.
        positions=[],
    )
    fields.update(overrides)
    user = User(**fields)
    db_session.add(user)
    await db_session.flush()
    return user


async def _dropped(db_session, org, *, days_ago=0, status=UserStatus.DROPPED_VOLUNTARY):
    when = datetime.now(timezone.utc) - timedelta(days=days_ago)
    member = await _user(db_session, org, status=status, status_changed_at=when)
    period = MemberServicePeriod(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        user_id=member.id,
        start_date=None,
        end_date=when.date(),
        separation_status=status.value,
        counts_toward_service=True,
    )
    db_session.add(period)
    await db_session.flush()
    return member, period


async def test_undo_restores_the_member_and_reopens_their_service(db_session):
    org = await _org(db_session)
    officer = await _user(db_session, org)
    member, period = await _dropped(db_session, org)

    result = await undo_member_drop(
        user_id=uuid.UUID(member.id),
        request=UndoDropRequest(reason="Dropped the wrong Smith"),
        db=db_session,
        current_user=officer,
    )

    assert result.previous_status == "dropped_voluntary"
    assert result.new_status == "active"
    assert member.status == UserStatus.ACTIVE
    periods = (
        (
            await db_session.execute(
                select(MemberServicePeriod).where(
                    MemberServicePeriod.user_id == member.id
                )
            )
        )
        .scalars()
        .all()
    )
    # The same stint, reopened — not a new one beside it.
    assert [p.id for p in periods] == [period.id]
    assert periods[0].end_date is None
    assert periods[0].separation_status is None


async def test_undo_can_restore_another_status(db_session):
    org = await _org(db_session)
    officer = await _user(db_session, org)
    member, _ = await _dropped(db_session, org, status=UserStatus.DROPPED_INVOLUNTARY)

    await undo_member_drop(
        user_id=uuid.UUID(member.id),
        request=UndoDropRequest(restore_status="probationary"),
        db=db_session,
        current_user=officer,
    )

    assert member.status == UserStatus.PROBATIONARY


async def test_undo_does_not_restore_a_suspension(db_session):
    org = await _org(db_session)
    officer = await _user(db_session, org)
    member, _ = await _dropped(db_session, org)

    with pytest.raises(HTTPException) as exc:
        await undo_member_drop(
            user_id=uuid.UUID(member.id),
            request=UndoDropRequest(restore_status="suspended"),
            db=db_session,
            current_user=officer,
        )

    assert exc.value.status_code == 400
    assert member.status == UserStatus.DROPPED_VOLUNTARY


async def test_after_the_window_it_is_a_rejoin_instead(db_session):
    org = await _org(db_session)
    officer = await _user(db_session, org)
    member, _ = await _dropped(db_session, org, days_ago=UNDO_DROP_WINDOW_DAYS + 1)

    availability = await get_undo_drop_availability(
        user_id=uuid.UUID(member.id), db=db_session, current_user=officer
    )
    assert availability.available is False
    assert "change their status" in availability.detail

    with pytest.raises(HTTPException) as exc:
        await undo_member_drop(
            user_id=uuid.UUID(member.id),
            request=UndoDropRequest(),
            db=db_session,
            current_user=officer,
        )
    assert exc.value.status_code == 400


async def test_only_a_dropped_member_can_be_undone(db_session):
    org = await _org(db_session)
    officer = await _user(db_session, org)
    member = await _user(
        db_session,
        org,
        status=UserStatus.SUSPENDED,
        status_changed_at=datetime.now(timezone.utc),
    )

    availability = await get_undo_drop_availability(
        user_id=uuid.UUID(member.id), db=db_session, current_user=officer
    )

    assert availability.available is False


async def test_a_member_recorded_as_deceased_can_be_put_back_at_any_time(db_session):
    org = await _org(db_session)
    officer = await _user(db_session, org)
    member, period = await _dropped(
        db_session, org, days_ago=400, status=UserStatus.DECEASED
    )

    availability = await get_undo_drop_availability(
        user_id=uuid.UUID(member.id), db=db_session, current_user=officer
    )
    assert availability.available is True
    assert availability.available_until is None

    result = await undo_member_drop(
        user_id=uuid.UUID(member.id),
        request=UndoDropRequest(),
        db=db_session,
        current_user=officer,
    )

    assert result.previous_status == "deceased"
    assert member.status == UserStatus.ACTIVE
    assert member.status_change_reason == "Recorded as deceased by mistake"
    # Their service runs on: no gap, and nothing says they left.
    assert period.end_date is None
    assert period.separation_status is None


async def test_another_organization_cannot_undo_it(db_session):
    org = await _org(db_session)
    other = await _org(db_session)
    outsider = await _user(db_session, other)
    member, _ = await _dropped(db_session, org)

    with pytest.raises(HTTPException) as exc:
        await undo_member_drop(
            user_id=uuid.UUID(member.id),
            request=UndoDropRequest(),
            db=db_session,
            current_user=outsider,
        )

    assert exc.value.status_code == 404


# ---------------------------------------------------------------------------
# The window counts from the drop's effective date, not the day it was entered
# ---------------------------------------------------------------------------


async def _dropped_on(db_session, org, *, recorded, effective):
    """A drop recorded at ``recorded`` whose stint closed on ``effective``."""
    member = await _user(
        db_session,
        org,
        status=UserStatus.DROPPED_VOLUNTARY,
        status_changed_at=recorded,
    )
    db_session.add(
        MemberServicePeriod(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            user_id=member.id,
            start_date=None,
            end_date=effective,
            separation_status=UserStatus.DROPPED_VOLUNTARY.value,
            counts_toward_service=True,
        )
    )
    await db_session.flush()
    return member


def _now():
    # Whole seconds: the column keeps no fraction, so an exact comparison of
    # available_until would otherwise depend on whether the row was re-read.
    return datetime.now(timezone.utc).replace(microsecond=0)


async def test_a_drop_not_back_dated_keeps_its_week(db_session):
    org = await _org(db_session)
    officer = await _user(db_session, org)
    recorded = _now()
    member = await _dropped_on(
        db_session, org, recorded=recorded, effective=recorded.date()
    )

    availability = await get_undo_drop_availability(
        user_id=uuid.UUID(member.id), db=db_session, current_user=officer
    )

    assert availability.available is True
    assert availability.available_until == recorded + timedelta(
        days=UNDO_DROP_WINDOW_DAYS
    )


async def test_a_back_dated_drop_has_only_what_is_left_of_its_week(db_session):
    org = await _org(db_session)
    officer = await _user(db_session, org)
    recorded = _now()
    member = await _dropped_on(
        db_session,
        org,
        recorded=recorded,
        effective=recorded.date() - timedelta(days=3),
    )

    availability = await get_undo_drop_availability(
        user_id=uuid.UUID(member.id), db=db_session, current_user=officer
    )

    assert availability.available is True
    assert availability.available_until == recorded + timedelta(
        days=UNDO_DROP_WINDOW_DAYS - 3
    )


async def test_a_drop_back_dated_past_the_week_cannot_be_undone(db_session):
    org = await _org(db_session)
    officer = await _user(db_session, org)
    recorded = _now()
    member = await _dropped_on(
        db_session,
        org,
        recorded=recorded,
        effective=recorded.date() - timedelta(days=UNDO_DROP_WINDOW_DAYS + 3),
    )

    availability = await get_undo_drop_availability(
        user_id=uuid.UUID(member.id), db=db_session, current_user=officer
    )
    assert availability.available is False
    assert "change their status" in availability.detail

    with pytest.raises(HTTPException) as exc:
        await undo_member_drop(
            user_id=uuid.UUID(member.id),
            request=UndoDropRequest(),
            db=db_session,
            current_user=officer,
        )
    assert exc.value.status_code == 400
    assert member.status == UserStatus.DROPPED_VOLUNTARY


async def test_moving_the_end_date_later_does_not_reopen_the_window(db_session):
    org = await _org(db_session)
    officer = await _user(db_session, org)
    recorded = _now() - timedelta(days=UNDO_DROP_WINDOW_DAYS + 1)
    # An officer later moved the stint's end to today in the service history.
    member = await _dropped_on(
        db_session, org, recorded=recorded, effective=_now().date()
    )

    availability = await get_undo_drop_availability(
        user_id=uuid.UUID(member.id), db=db_session, current_user=officer
    )

    assert availability.available is False


async def test_the_effective_date_is_read_on_the_departments_calendar(db_session):
    org = await _org(db_session)
    org.timezone = "America/New_York"
    await db_session.flush()
    officer = await _user(db_session, org)
    # 02:00 UTC is still the previous evening in New York, so a drop entered
    # then with that evening's date is not back-dated by a day.
    recorded = (_now() - timedelta(days=1)).replace(hour=2, minute=0, second=0)
    member = await _dropped_on(
        db_session,
        org,
        recorded=recorded,
        effective=(recorded - timedelta(days=1)).date(),
    )

    availability = await get_undo_drop_availability(
        user_id=uuid.UUID(member.id), db=db_session, current_user=officer
    )

    assert availability.available_until == recorded + timedelta(
        days=UNDO_DROP_WINDOW_DAYS
    )
