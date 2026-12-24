"""A budget line added from the grant page is listed after the lines before it.

The Add Budget Item dialog sends no sort order, so every line it made was
stored at 0, and the Budget tab orders lines by (sort_order, id) with random
uuid4 ids: a new line landed anywhere in the table. A line created without a
sort order now goes after the application's existing lines.
"""

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.grant import GrantBudgetItem
from app.models.user import Organization, User
from app.services.grant_service import GrantService

pytestmark = pytest.mark.integration


@pytest.fixture
async def setup(db_session: AsyncSession):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Grant Order VFD",
        slug=f"grant-order-{uuid.uuid4().hex[:8]}",
        timezone="America/Chicago",
    )
    db_session.add(org)
    await db_session.flush()
    name = f"treasurer-{uuid.uuid4().hex[:8]}"
    user = User(
        organization_id=org.id,
        username=name,
        first_name="Tess",
        last_name="Park",
        email=f"{name}@example.com",
    )
    db_session.add(user)
    await db_session.flush()
    service = GrantService(db_session)
    application = await service.create_application(
        org.id,
        {"grant_program_name": "Rescue Tools Grant", "grant_agency": "SFM"},
        user.id,
    )
    return {
        "db": db_session,
        "service": service,
        "org": org.id,
        "app": application.id,
    }


async def _add(setup, description, **extra):
    return await setup["service"].create_budget_item(
        setup["app"],
        setup["org"],
        {
            "category": "equipment",
            "description": description,
            "amount_budgeted": Decimal("1000"),
            **extra,
        },
    )


async def _listed(setup):
    rows = await setup["db"].execute(
        select(GrantBudgetItem.description)
        .where(GrantBudgetItem.application_id == setup["app"])
        .order_by(GrantBudgetItem.sort_order, GrantBudgetItem.id)
    )
    return list(rows.scalars().all())


class TestNewLineOrder:
    async def test_lines_added_without_an_order_list_in_the_order_added(self, setup):
        names = [f"Line {n}" for n in range(1, 7)]
        for name in names:
            await _add(setup, name)
        assert await _listed(setup) == names

    async def test_an_explicit_order_is_kept(self, setup):
        item = await _add(setup, "Pinned first", sort_order=-5)
        assert item.sort_order == -5

    async def test_a_new_line_follows_the_highest_existing_order(self, setup):
        await _add(setup, "Placed", sort_order=10)
        item = await _add(setup, "Added after")
        assert item.sort_order == 11
