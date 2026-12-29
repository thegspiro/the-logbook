"""An ended shift that is extended, and the members on it who no longer ride.

Two real sessions, because the savepoint-based ``db_session`` never commits
and cannot show what one transaction's snapshot hides from another.
"""

import asyncio
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.core.database import database_manager
from app.models.training import Shift, ShiftAssignment
from app.models.user import Organization, User, UserStatus
from app.services.scheduling_service import SchedulingService, SignupActor

pytestmark = pytest.mark.integration


@pytest.fixture
async def ended_shift(_initialize_database):
    """Two sessions, and a committed shift that ended an hour ago with a member
    who no longer rides."""
    factory = database_manager.session_factory
    first, second = factory(), factory()
    tag = uuid.uuid4().hex[:10]
    org = Organization(name="Extension Dept", slug=f"ext-{tag}", timezone="UTC")
    first.add(org)
    await first.flush()
    member = User(
        organization_id=org.id,
        username=f"ext-{tag}",
        email=f"{tag}@example.test",
        first_name="Pat",
        last_name="Doe",
        status=UserStatus.ACTIVE,
        no_longer_rides=True,
    )
    now = datetime.now(timezone.utc)
    shift = Shift(
        organization_id=org.id,
        shift_date=now.date(),
        start_time=now - timedelta(hours=8),
        end_time=now - timedelta(hours=1),
        open_to_all_members=True,
    )
    first.add_all([member, shift])
    await first.commit()
    ids = (org.id, member.id, shift.id)
    try:
        yield first, second, ids
    finally:
        await first.rollback()
        await second.rollback()
        await second.close()
        await first.execute(Shift.__table__.delete().where(Shift.id == ids[2]))
        await first.execute(User.__table__.delete().where(User.id == ids[1]))
        await first.execute(
            Organization.__table__.delete().where(Organization.id == ids[0])
        )
        await first.commit()
        await first.close()


async def test_a_shift_extended_meanwhile_is_not_a_past_roster(ended_shift):
    editor, assigner, (org_id, member_id, shift_id) = ended_shift
    # The assignment request authorizes, which opens its snapshot.
    await assigner.execute(select(Shift.end_time).where(Shift.id == shift_id))

    shift = await editor.get(Shift, shift_id)
    shift.end_time = datetime.now(timezone.utc) + timedelta(hours=2)
    await editor.commit()

    assignment, error = await SchedulingService(assigner).create_assignment(
        org_id,
        shift_id,
        {"user_id": member_id, "position": "firefighter"},
        member_id,
        actor=SignupActor.MANAGER,
    )
    assert assignment is None
    assert error == SchedulingService.NO_LONGER_RIDES


async def _recorded_on_the_ended_shift(session, org_id, member_id, shift_id):
    _, error = await SchedulingService(session).create_assignment(
        org_id,
        shift_id,
        {"user_id": member_id, "position": "firefighter"},
        member_id,
        actor=SignupActor.MANAGER,
    )
    assert error is None


async def _stored_end(session, shift_id):
    await session.rollback()
    return (
        await session.execute(select(Shift.end_time).where(Shift.id == shift_id))
    ).scalar_one()


async def test_an_ended_shift_cannot_reopen_with_a_member_who_no_longer_rides(
    ended_shift,
):
    editor, other, (org_id, member_id, shift_id) = ended_shift
    await _recorded_on_the_ended_shift(editor, org_id, member_id, shift_id)
    before = await _stored_end(other, shift_id)
    later = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(hours=2)

    shift, error = await SchedulingService(editor).update_shift(
        shift_id, org_id, {"end_time": later}
    )
    assert shift is None
    assert error == (
        "This shift is over, and these members on it no longer ride: Pat Doe. "
        "Remove them first, then change the time."
    )
    assert await _stored_end(other, shift_id) == before

    # With them taken off, the same edit goes through.
    await editor.execute(
        ShiftAssignment.__table__.delete().where(ShiftAssignment.shift_id == shift_id)
    )
    await editor.commit()
    shift, error = await SchedulingService(editor).update_shift(
        shift_id, org_id, {"end_time": later}
    )
    assert error is None
    assert shift is not None


async def test_an_entry_made_while_the_shift_reopens_is_seen(ended_shift):
    """The edit's snapshot is older than the entry; the crew is still found."""
    editor, assigner, (org_id, member_id, shift_id) = ended_shift
    await editor.execute(select(ShiftAssignment.id))
    await _recorded_on_the_ended_shift(assigner, org_id, member_id, shift_id)

    shift, error = await SchedulingService(editor).update_shift(
        shift_id,
        org_id,
        {"end_time": datetime.now(timezone.utc) + timedelta(hours=2)},
    )
    assert shift is None
    assert "no longer ride" in str(error)


async def test_a_shift_ended_while_it_is_being_extended_counts_as_over(ended_shift):
    """The edit's snapshot still shows the shift running."""
    editor, other, (org_id, member_id, shift_id) = ended_shift
    now = datetime.now(timezone.utc)
    running = await other.get(Shift, shift_id)
    running.end_time = now + timedelta(hours=1)
    await other.commit()
    await editor.rollback()
    await editor.execute(select(Shift.end_time).where(Shift.id == shift_id))

    ended = await other.get(Shift, shift_id)
    ended.end_time = now - timedelta(hours=1)
    await other.commit()
    await _recorded_on_the_ended_shift(other, org_id, member_id, shift_id)

    shift, error = await SchedulingService(editor).update_shift(
        shift_id, org_id, {"end_time": now + timedelta(hours=2)}
    )
    assert shift is None
    assert "no longer ride" in str(error)


async def test_an_ended_shift_can_be_corrected_with_them_on_it(ended_shift):
    editor, _, (org_id, member_id, shift_id) = ended_shift
    await _recorded_on_the_ended_shift(editor, org_id, member_id, shift_id)

    shift, error = await SchedulingService(editor).update_shift(
        shift_id,
        org_id,
        {"end_time": datetime.now(timezone.utc) - timedelta(minutes=30)},
    )
    assert error is None
    assert shift is not None


async def test_an_edit_holds_no_crew_lock_while_it_waits_for_the_shift(ended_shift):
    """A time edit locks the shift and then its crew; a notes edit made at the
    same moment must not take the crew first, or the two deadlock."""
    timing, notes, (org_id, member_id, shift_id) = ended_shift
    await _recorded_on_the_ended_shift(timing, org_id, member_id, shift_id)
    shift = await timing.get(Shift, shift_id)
    shift.training_positions = [{"position": "firefighter"}]
    await timing.commit()

    await SchedulingService(timing).get_shift_by_id(shift_id, org_id, for_update=True)
    waiting = asyncio.create_task(
        SchedulingService(notes).update_shift(shift_id, org_id, {"notes": "Hydrants"})
    )
    try:
        # Long enough for the notes edit to reach the lock it waits on.
        await asyncio.sleep(0.5)
        assert not waiting.done()
        await timing.execute(
            select(ShiftAssignment.id)
            .where(ShiftAssignment.shift_id == shift_id)
            .with_for_update(nowait=True)
        )
    finally:
        await timing.rollback()
        updated, error = await waiting
    assert error is None
    assert updated.notes == "Hydrants"


async def _name_officer(session, org_id, member_id, shift_id, **changes):
    shift = await session.get(Shift, shift_id)
    shift.positions = [
        {"position": "officer", "required": True},
        {"position": "firefighter", "required": True},
    ]
    for key, value in changes.items():
        setattr(shift, key, value)
    await session.commit()
    return await SchedulingService(session).update_shift(
        shift_id, org_id, {"shift_officer_id": member_id}
    )


async def test_an_ended_shift_can_name_an_officer_who_no_longer_rides(ended_shift):
    editor, other, (org_id, member_id, shift_id) = ended_shift
    shift, error = await _name_officer(editor, org_id, member_id, shift_id)
    assert error is None
    assert str(shift.shift_officer_id) == str(member_id)
    seat = await other.scalar(
        select(ShiftAssignment.position).where(
            ShiftAssignment.shift_id == shift_id,
            ShiftAssignment.user_id == member_id,
        )
    )
    assert seat == "officer"


async def test_a_shift_still_on_cannot_name_an_officer_who_no_longer_rides(
    ended_shift,
):
    editor, _, (org_id, member_id, shift_id) = ended_shift
    shift, error = await _name_officer(
        editor,
        org_id,
        member_id,
        shift_id,
        end_time=datetime.now(timezone.utc) + timedelta(hours=2),
    )
    assert shift is None
    assert "cannot be named shift officer" in error


async def test_a_member_who_stopped_riding_meanwhile_is_not_named_officer(
    ended_shift,
):
    """The officer edit's snapshot still shows the member riding."""
    recorder, editor, (org_id, member_id, shift_id) = ended_shift
    member = await recorder.get(User, member_id)
    member.no_longer_rides = False
    shift = await recorder.get(Shift, shift_id)
    shift.end_time = datetime.now(timezone.utc) + timedelta(hours=2)
    shift.positions = [{"position": "officer", "required": True}]
    await recorder.commit()
    await editor.execute(select(User.no_longer_rides).where(User.id == member_id))

    member.no_longer_rides = True
    await recorder.commit()

    shift, error = await SchedulingService(editor).update_shift(
        shift_id, org_id, {"shift_officer_id": member_id}
    )
    assert shift is None
    assert "cannot be named shift officer" in error


async def _name_seatless_officer(session, org_id, member_id, shift_id, **changes):
    """Name them on a shift with no officer seat, which gives them no seat."""
    return await SchedulingService(session).update_shift(
        shift_id,
        org_id,
        {
            "positions": [{"position": "firefighter", "required": True}],
            "shift_officer_id": member_id,
            **changes,
        },
    )


async def test_an_ended_shift_cannot_reopen_under_an_officer_with_no_seat(
    ended_shift,
):
    editor, other, (org_id, member_id, shift_id) = ended_shift
    _, error = await _name_seatless_officer(editor, org_id, member_id, shift_id)
    assert error is None
    assert (
        await other.scalar(
            select(ShiftAssignment.id).where(ShiftAssignment.shift_id == shift_id)
        )
        is None
    )
    before = await _stored_end(other, shift_id)
    later = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(hours=2)

    shift, error = await SchedulingService(editor).update_shift(
        shift_id, org_id, {"end_time": later}
    )
    assert shift is None
    assert error == (
        "This shift is over, and these members on it no longer ride: Pat Doe. "
        "Remove them first, including as shift officer, then change the time."
    )
    assert await _stored_end(other, shift_id) == before

    # Clearing the officer in the same edit lets it through.
    shift, error = await SchedulingService(editor).update_shift(
        shift_id, org_id, {"end_time": later, "shift_officer_id": None}
    )
    assert error is None
    assert shift.shift_officer_id is None


async def test_a_shift_still_on_cannot_name_a_non_rider_with_no_seat(ended_shift):
    editor, _, (org_id, member_id, shift_id) = ended_shift
    shift = await editor.get(Shift, shift_id)
    shift.end_time = datetime.now(timezone.utc) + timedelta(hours=2)
    await editor.commit()

    shift, error = await _name_seatless_officer(editor, org_id, member_id, shift_id)
    assert shift is None
    assert error == "The member cannot be named shift officer: they no longer ride."


async def test_a_new_shift_cannot_name_a_non_rider_with_no_seat(ended_shift):
    editor, _, (org_id, member_id, _) = ended_shift
    now = datetime.now(timezone.utc)
    shift, error = await SchedulingService(editor).create_shift(
        org_id,
        {
            "shift_date": now.date(),
            "start_time": now + timedelta(hours=1),
            "end_time": now + timedelta(hours=9),
            "positions": [{"position": "firefighter", "required": True}],
            "shift_officer_id": member_id,
        },
        member_id,
    )
    assert shift is None
    assert error == "The member cannot be named shift officer: they no longer ride."


async def test_two_shifts_naming_the_same_officer_both_save(ended_shift):
    """Each shift's own row already holds a shared lock on its officer, so
    asking for the exclusive one would leave the two waiting on each other."""
    first, second, (org_id, member_id, _) = ended_shift
    member = await first.get(User, member_id)
    member.no_longer_rides = False
    await first.commit()
    start = datetime.now(timezone.utc) + timedelta(days=1)
    both_saved = asyncio.Barrier(2)

    async def create(session):
        service = SchedulingService(session)
        seat_officer = service._sync_officer_assignment

        async def after_both_are_saved(*args, **kwargs):
            await both_saved.wait()
            await seat_officer(*args, **kwargs)

        service._sync_officer_assignment = after_both_are_saved
        return await service.create_shift(
            org_id,
            {
                "shift_date": start.date(),
                "start_time": start,
                "end_time": start + timedelta(hours=8),
                "open_to_all_members": True,
                "positions": [{"position": "officer", "required": True}],
                "shift_officer_id": member_id,
            },
            member_id,
        )

    try:
        results = await asyncio.gather(create(first), create(second))
        assert [error for _, error in results] == [None, None]
    finally:
        await first.rollback()
        await first.execute(
            Shift.__table__.delete().where(Shift.organization_id == org_id)
        )
        await first.commit()


async def test_two_shifts_with_each_others_officer_both_reopen(ended_shift):
    """Each shift's officer is on the other's crew, so a check that held its
    crew exclusively would leave the two waiting on each other."""
    first, second, (org_id, member_id, shift_id) = ended_shift
    member = await first.get(User, member_id)
    member.no_longer_rides = False
    tag = uuid.uuid4().hex[:10]
    other = User(
        organization_id=org_id,
        username=f"ext-{tag}",
        email=f"{tag}@example.test",
        first_name="Sam",
        last_name="Roe",
        status=UserStatus.ACTIVE,
    )
    shift = await first.get(Shift, shift_id)
    crossed = Shift(
        organization_id=org_id,
        shift_date=shift.shift_date,
        start_time=shift.start_time,
        end_time=shift.end_time,
        open_to_all_members=True,
        shift_officer_id=member_id,
    )
    first.add(other)
    await first.flush()
    shift.shift_officer_id = other.id
    first.add(crossed)
    await first.flush()
    for on, crew in ((shift, member), (crossed, other)):
        first.add(
            ShiftAssignment(
                organization_id=org_id,
                shift_id=on.id,
                user_id=crew.id,
                position="firefighter",
            )
        )
    other_id, crossed_id = other.id, crossed.id
    await first.commit()
    later = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(hours=2)
    both_read_their_crew = asyncio.Barrier(2)

    async def extend(session, which):
        service = SchedulingService(session)
        read_officer = service._non_riding_officer

        async def after_both_crews(*args, **kwargs):
            await both_read_their_crew.wait()
            return await read_officer(*args, **kwargs)

        service._non_riding_officer = after_both_crews
        return await service.update_shift(which, org_id, {"end_time": later})

    try:
        results = await asyncio.wait_for(
            asyncio.gather(extend(first, shift_id), extend(second, crossed_id)), 10
        )
        assert [error for _, error in results] == [None, None]
    finally:
        await first.rollback()
        await second.rollback()
        await first.execute(
            Shift.__table__.delete().where(Shift.organization_id == org_id)
        )
        await first.execute(User.__table__.delete().where(User.id == other_id))
        await first.commit()
