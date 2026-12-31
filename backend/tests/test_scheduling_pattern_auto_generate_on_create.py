"""A new pattern fills the calendar when it is saved, if generation is automatic.

Owner decision (2026-12-31): the daily run left a new pattern empty until the
next morning, beside a Generate button that read as a step still owed.
"""

import uuid
from datetime import date, timedelta

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import scheduling as scheduling_endpoint
from app.core.database import get_db
from app.models.training import Shift, ShiftPattern, ShiftTemplate
from app.models.user import Organization
from app.services.scheduling_service import SchedulingService
from tests.test_finance_budget_owners import _position, _user

pytestmark = pytest.mark.integration

TODAY = date(2026, 3, 2)


@pytest.fixture
async def dept(db_session: AsyncSession, monkeypatch):
    async def _today(*_args, **_kwargs):
        return TODAY

    monkeypatch.setattr("app.services.scheduling_service.resolve_org_today", _today)
    org = Organization(
        id=str(uuid.uuid4()),
        name="Pattern Fill VFD",
        slug=f"pat-fill-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
        settings={
            "scheduling": {"auto_generate_enabled": True, "auto_generate_weeks": 2}
        },
    )
    db_session.add(org)
    await db_session.flush()
    officer_pos = await _position(
        db_session, org.id, "Scheduler", ["scheduling.view", "scheduling.manage"]
    )
    user = await _user(db_session, org.id, "officer", [officer_pos])
    template = ShiftTemplate(
        organization_id=org.id,
        name="Day Shift",
        start_time_of_day="07:00",
        end_time_of_day="19:00",
        duration_hours=12.0,
    )
    db_session.add(template)
    await db_session.flush()
    return {
        "db": db_session,
        "org": org,
        "org_id": str(org.id),
        "user": user,
        "template": template,
    }


async def _create(dept, **overrides):
    body = {
        "name": "Daily cover",
        "pattern_type": "daily",
        "template_id": str(dept["template"].id),
        "start_date": TODAY.isoformat(),
        **overrides,
    }
    app = FastAPI()
    app.include_router(scheduling_endpoint.router, prefix="/scheduling")
    app.dependency_overrides[get_current_user] = lambda: dept["user"]
    app.dependency_overrides[get_db] = lambda: dept["db"]
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        response = await client.post(
            "/scheduling/patterns", json={k: v for k, v in body.items() if v}
        )
    assert response.status_code == 201, response.text
    return response.json()


async def _shift_dates(dept) -> list[date]:
    rows = await dept["db"].execute(
        select(Shift.shift_date)
        .where(Shift.organization_id == dept["org_id"])
        .order_by(Shift.shift_date)
    )
    return list(rows.scalars().all())


async def test_a_new_pattern_is_filled_to_the_weeks_ahead(dept):
    body = await _create(dept)

    assert body["auto_generated"]["shifts_created"] == 15
    assert body["auto_generated"]["error"] is None
    assert await _shift_dates(dept) == [TODAY + timedelta(days=n) for n in range(15)]


async def test_the_daily_run_adds_nothing_on_top(dept):
    await _create(dept)

    created = await SchedulingService(dept["db"]).auto_generate_shifts_for_org(
        dept["org_id"], horizon_weeks=2, reference_date=TODAY
    )

    assert created == 0
    assert len(await _shift_dates(dept)) == 15


async def test_the_patterns_own_dates_bound_it(dept):
    await _create(dept, start_date="2026-03-05", end_date="2026-03-07")

    assert await _shift_dates(dept) == [date(2026, 3, d) for d in (5, 6, 7)]


async def test_a_pattern_starting_past_the_horizon_waits(dept):
    body = await _create(dept, start_date="2026-06-01")

    assert body["auto_generated"] is None
    assert await _shift_dates(dept) == []


async def test_nothing_is_generated_with_the_setting_off(dept):
    dept["org"].settings = {"scheduling": {"auto_generate_enabled": False}}
    await dept["db"].flush()

    body = await _create(dept)

    assert body["auto_generated"] is None
    assert await _shift_dates(dept) == []


async def test_a_pattern_that_cannot_generate_is_still_saved(dept):
    body = await _create(dept, template_id=None)

    assert body["auto_generated"]["shifts_created"] == 0
    assert "template must be linked" in body["auto_generated"]["error"]
    saved = await dept["db"].scalar(
        select(func.count(ShiftPattern.id)).where(
            ShiftPattern.organization_id == dept["org_id"]
        )
    )
    assert saved == 1
