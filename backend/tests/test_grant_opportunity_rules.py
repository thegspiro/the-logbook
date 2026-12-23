"""A grant opportunity's award range and fixed deadline, checked at the API.

The opportunity form refuses a largest typical award below the smallest and a
fixed deadline with no date, but the API took both: a direct POST or PUT stored
a range that reads backwards on the card and a "fixed" deadline the library
then sorted with the undated programs. The service now refuses both, on create
and on a partial update judged against what is already stored.
"""

import uuid
from datetime import date
from decimal import Decimal
from unittest.mock import patch

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import Organization, User
from app.services.grant_service import GrantService

pytestmark = pytest.mark.integration


@pytest.fixture
async def setup(db_session: AsyncSession):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Grant Rules VFD",
        slug=f"grant-rules-{uuid.uuid4().hex[:8]}",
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
    return {
        "db": db_session,
        "service": GrantService(db_session),
        "org": org.id,
        "user": user.id,
    }


async def _create(setup, **fields):
    return await setup["service"].create_opportunity(
        setup["org"], {"name": "Small Equipment Grant", **fields}, setup["user"]
    )


class TestAwardRange:
    async def test_create_refuses_a_largest_award_below_the_smallest(self, setup):
        with pytest.raises(ValueError, match="largest award cannot be below"):
            await _create(
                setup,
                typical_award_min=Decimal("5000"),
                typical_award_max=Decimal("500"),
            )

    async def test_create_takes_an_equal_or_one_sided_range(self, setup):
        both = await _create(
            setup,
            typical_award_min=Decimal("5000"),
            typical_award_max=Decimal("5000"),
        )
        assert both.typical_award_max == Decimal("5000")
        only_max = await _create(setup, typical_award_max=Decimal("500"))
        assert only_max.typical_award_min is None

    async def test_update_judges_one_side_against_the_stored_other(self, setup):
        opportunity = await _create(
            setup,
            typical_award_min=Decimal("5000"),
            typical_award_max=Decimal("50000"),
        )
        with pytest.raises(ValueError, match="largest award cannot be below"):
            await setup["service"].update_opportunity(
                opportunity.id, setup["org"], {"typical_award_max": Decimal("500")}
            )


class TestFixedDeadline:
    async def test_create_refuses_a_fixed_deadline_without_its_date(self, setup):
        with pytest.raises(ValueError, match="fixed deadline needs its date"):
            await _create(setup, deadline_type="fixed")

    async def test_create_takes_a_fixed_deadline_with_its_date(self, setup):
        opportunity = await _create(
            setup, deadline_type="fixed", deadline_date=date(2027, 2, 12)
        )
        assert opportunity.deadline_date == date(2027, 2, 12)

    async def test_update_refuses_clearing_the_date_of_a_fixed_deadline(self, setup):
        opportunity = await _create(
            setup, deadline_type="fixed", deadline_date=date(2027, 2, 12)
        )
        with pytest.raises(ValueError, match="fixed deadline needs its date"):
            await setup["service"].update_opportunity(
                opportunity.id, setup["org"], {"deadline_date": None}
            )

    async def test_update_to_rolling_may_drop_the_date(self, setup):
        opportunity = await _create(
            setup, deadline_type="fixed", deadline_date=date(2027, 2, 12)
        )
        updated = await setup["service"].update_opportunity(
            opportunity.id,
            setup["org"],
            {"deadline_type": "rolling", "deadline_date": None},
        )
        assert updated is not None
        assert updated.deadline_date is None


class TestUpdateLocksTheRow:
    async def test_update_reads_the_opportunity_under_a_lock(self, setup):
        # Two managers each moving one bound passed the check against the row
        # as both had read it, and together stored a backwards range. The
        # update reads the row under a lock, so the second waits for the
        # first and checks the bounds the first saved.
        opportunity = await _create(
            setup,
            typical_award_min=Decimal("5000"),
            typical_award_max=Decimal("50000"),
        )
        db = setup["db"]
        real_execute = db.execute
        statements = []

        async def recording_execute(statement, *args, **kwargs):
            statements.append(statement)
            return await real_execute(statement, *args, **kwargs)

        with patch.object(db, "execute", recording_execute):
            await setup["service"].update_opportunity(
                opportunity.id, setup["org"], {"notes": "Opens in spring"}
            )
        assert statements[0]._for_update_arg is not None
