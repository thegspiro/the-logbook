"""An edit is checked on the period boundaries it moves, not on ones it resends.

Before TR2-32 the API took a period's month and day separately, so a
requirement could be stored ending "June 31". The requirement editor sends
every period value on every save, so refusing any impossible pair in the
update schema made such a requirement impossible to rename (Devin review
4817788526). The check now runs against the stored requirement: a boundary
the edit leaves where it was is kept, and one the edit moves onto a day the
month does not have is refused on the half that moved, so the editor can
save the rest and flag that box (owner decision 2026-11-05).
"""

import uuid
from datetime import date, datetime, timezone
from types import SimpleNamespace
from uuid import UUID

import pytest
from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.training import update_requirement
from app.models.training import TrainingRequirement
from app.schemas.training import TrainingRequirementUpdate

pytestmark = [pytest.mark.integration]


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def current_user(db_session: AsyncSession):
    org_id = _uid()
    user_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Period Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"period-{org_id[:8]}"},
    )
    await db_session.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :org, :un, 'Casey', 'Officer', :em, 'hashed', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"casey-{user_id[:8]}",
            "em": f"casey-{user_id[:8]}@test.com",
        },
    )
    await db_session.flush()
    return SimpleNamespace(
        id=user_id, organization_id=org_id, username=f"casey-{user_id[:8]}"
    )


async def _insert_calendar_requirement(
    db_session: AsyncSession,
    org_id: str,
    *,
    start: tuple[int, int],
    end: tuple[int, int],
) -> str:
    req_id = _uid()
    now = datetime.now(timezone.utc)
    await db_session.execute(
        text(
            "INSERT INTO training_requirements "
            "(id, organization_id, name, requirement_type, source, required_hours, "
            "frequency, due_date_type, period_start_month, period_start_day, "
            "period_end_month, period_end_day, applies_to_all, active, "
            "created_at, updated_at) "
            "VALUES (:id, :org, 'Annual Hours', 'hours', 'department', 24, "
            "'annual', 'calendar_period', :sm, :sd, :em, :ed, 1, 1, :now, :now)"
        ),
        {
            "id": req_id,
            "org": org_id,
            "sm": start[0],
            "sd": start[1],
            "em": end[0],
            "ed": end[1],
            "now": now,
        },
    )
    await db_session.flush()
    return req_id


async def _load(db_session: AsyncSession, req_id: str) -> TrainingRequirement:
    db_session.expire_all()
    result = await db_session.execute(
        select(TrainingRequirement).where(TrainingRequirement.id == req_id)
    )
    return result.scalar_one()


async def test_a_rename_resending_a_stored_june_31_saves(
    db_session: AsyncSession, current_user
):
    req_id = await _insert_calendar_requirement(
        db_session, current_user.organization_id, start=(1, 1), end=(6, 31)
    )

    await update_requirement(
        requirement_id=UUID(req_id),
        requirement_update=TrainingRequirementUpdate(
            name="Annual Hours (renamed)",
            period_start_month=1,
            period_start_day=1,
            period_end_month=6,
            period_end_day=31,
        ),
        db=db_session,
        current_user=current_user,
    )

    stored = await _load(db_session, req_id)
    assert stored.name == "Annual Hours (renamed)"
    assert (stored.period_end_month, stored.period_end_day) == (6, 31)


async def test_a_split_for_new_members_carries_a_stored_june_31(
    db_session: AsyncSession, current_user
):
    req_id = await _insert_calendar_requirement(
        db_session, current_user.organization_id, start=(1, 1), end=(6, 31)
    )

    response = await update_requirement(
        requirement_id=UUID(req_id),
        requirement_update=TrainingRequirementUpdate(
            apply_to="new_members_only",
            effective_date=date(2026, 11, 1),
            required_hours=30,
            period_end_month=6,
            period_end_day=31,
        ),
        db=db_session,
        current_user=current_user,
    )

    copy = await _load(db_session, str(response.id))
    assert copy.required_hours == 30
    assert (copy.period_end_month, copy.period_end_day) == (6, 31)


async def test_moving_the_day_onto_one_the_month_lacks_is_refused_on_the_day(
    db_session: AsyncSession, current_user
):
    req_id = await _insert_calendar_requirement(
        db_session, current_user.organization_id, start=(1, 1), end=(4, 30)
    )

    with pytest.raises(HTTPException) as refused:
        await update_requirement(
            requirement_id=UUID(req_id),
            requirement_update=TrainingRequirementUpdate(
                period_end_month=4, period_end_day=31
            ),
            db=db_session,
            current_user=current_user,
        )

    assert refused.value.status_code == 422
    assert refused.value.detail == [
        {
            "field": "period_end_day",
            "message": "April has no day 31 (end of the period)",
        }
    ]
    stored = await _load(db_session, req_id)
    assert (stored.period_end_month, stored.period_end_day) == (4, 30)


async def test_moving_the_month_under_a_31st_is_refused_on_the_month(
    db_session: AsyncSession, current_user
):
    req_id = await _insert_calendar_requirement(
        db_session, current_user.organization_id, start=(1, 31), end=(12, 31)
    )

    with pytest.raises(HTTPException) as refused:
        await update_requirement(
            requirement_id=UUID(req_id),
            requirement_update=TrainingRequirementUpdate(period_start_month=9),
            db=db_session,
            current_user=current_user,
        )

    assert refused.value.status_code == 422
    assert refused.value.detail == [
        {
            "field": "period_start_month",
            "message": "September has no day 31 (start of the period)",
        }
    ]
    stored = await _load(db_session, req_id)
    assert (stored.period_start_month, stored.period_start_day) == (1, 31)
