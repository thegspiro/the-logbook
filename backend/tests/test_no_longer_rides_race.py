"""A shift can be extended while an officer's roster entry waits for its row.

Two real sessions, because the savepoint-based ``db_session`` never commits
and cannot show what one transaction's snapshot hides from another.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.core.database import database_manager
from app.models.training import Shift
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
