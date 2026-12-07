"""A refused standing-claim seat must not cost the shift its other claims.

``create_assignment`` rolls the session back when a seat is refused with a
``CodedValueError`` (the driver block). Every successful seating has already
committed, so the rollback loses no data, but it expires every object the
session holds: the new shift and the claims being walked. ``apply_to_shift``
then read an expired attribute, the error was swallowed by
``apply_standing_claims``, every later claim on the shift went unseated, and
``create_shift`` handed back an expired shift the endpoint could not
serialize (a 500 for a shift already committed, inviting a duplicate).
"""

import json
import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.error_codes import CodedValueError, ErrorCode
from app.models.training import (
    ShiftAssignment,
    StandingShiftClaim,
    StandingShiftPattern,
    StandingShiftPeriod,
)
from app.services.scheduling_service import SchedulingService
from app.services.standing_shift_service import _weekday_sunday_first

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def dept(db_session: AsyncSession):
    org_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, 'Claim FD', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {
            "id": org_id,
            "slug": f"claim-{org_id[:8]}",
            "settings": json.dumps(
                {"scheduling": {"open_positions": ["firefighter", "ems"]}}
            ),
        },
    )
    users = {}
    for name in ("chief", "alice", "bob"):
        uid = _uid()
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) VALUES "
                "(:id, :org, :un, :fn, 'User', :em, 'hashed', 'active')"
            ),
            {
                "id": uid,
                "org": org_id,
                "un": f"{name}-{uid[:6]}",
                "fn": name.title(),
                "em": f"{name}-{uid[:6]}@t.com",
            },
        )
        users[name] = uid
    await db_session.flush()
    return org_id, users


async def _claims(db_session, org_id, day, user_ids):
    # Oldest first: the refused member's claim is walked before the other.
    oldest = datetime.now(timezone.utc) - timedelta(days=30)
    for offset, user_id in enumerate(user_ids):
        db_session.add(
            StandingShiftClaim(
                id=_uid(),
                organization_id=org_id,
                user_id=user_id,
                pattern=StandingShiftPattern.WEEKLY,
                weekday=_weekday_sunday_first(day),
                period=StandingShiftPeriod.DAY,
                position="firefighter",
                start_date=day - timedelta(days=7),
                end_date=day + timedelta(days=7),
                created_at=oldest + timedelta(minutes=offset),
            )
        )
    await db_session.commit()


class TestARefusedClaimKeepsTheOthers:
    async def test_the_next_claim_is_seated_and_the_shift_is_returned(
        self, db_session, dept
    ):
        org_id, users = dept
        svc = SchedulingService(db_session)
        day = (datetime.now(timezone.utc) + timedelta(days=3)).date()
        start = datetime(day.year, day.month, day.day, 7, 0)
        await _claims(db_session, org_id, day, [users["alice"], users["bob"]])

        real_check = svc._check_driver_qualification

        async def driver_check(*, user_id, shift_id, organization_id, position):
            if user_id == users["alice"]:
                raise CodedValueError(
                    "Not cleared to drive",
                    error_code=ErrorCode.SCHED_DRIVER_NOT_QUALIFIED,
                )
            return await real_check(
                user_id=user_id,
                shift_id=shift_id,
                organization_id=organization_id,
                position=position,
            )

        with patch.object(svc, "_check_driver_qualification", driver_check):
            shift, error = await svc.create_shift(
                uuid.UUID(org_id),
                {
                    "shift_date": day,
                    "start_time": start,
                    "end_time": start + timedelta(hours=12),
                    "positions": [
                        {"position": "firefighter", "required": True},
                        {"position": "firefighter", "required": True},
                    ],
                    "open_to_all_members": True,
                },
                uuid.UUID(users["chief"]),
            )

        assert error is None
        assert shift is not None
        # The endpoint serializes the returned shift; it must be loaded.
        assert shift.shift_date == day
        seated = {
            str(uid)
            for (uid,) in (
                await db_session.execute(
                    select(ShiftAssignment.user_id).where(
                        ShiftAssignment.shift_id == shift.id
                    )
                )
            ).all()
        }
        assert seated == {users["bob"]}
