"""A fuel log moves the apparatus odometer forward, never back.

Fills are often entered from receipts after the fact, so one logged late can
carry a lower reading than the apparatus already shows. Taking it as the
current reading rolled the odometer and engine hours back, and every
mileage-due maintenance check read from the lower figure.
"""

from datetime import datetime, timezone
from decimal import Decimal

import pytest
from sqlalchemy import update

from app.models.apparatus import Apparatus
from app.schemas.apparatus import ApparatusFuelLogCreate
from app.services.apparatus_service import ApparatusService
from tests.test_apparatus_service_fk_scoping_integration import (
    _actor,
    _apparatus,
    _org,
)

pytestmark = [pytest.mark.integration]


def _fill(apparatus_id: str, mileage: int, hours: str) -> ApparatusFuelLogCreate:
    return ApparatusFuelLogCreate(
        apparatus_id=apparatus_id,
        fuel_date=datetime(2026, 12, 1, 12, tzinfo=timezone.utc),
        fuel_type="diesel",
        gallons=Decimal("40"),
        mileage_at_fill=mileage,
        hours_at_fill=Decimal(hours),
    )


async def test_an_older_fill_does_not_roll_the_odometer_back(db_session):
    org = await _org(db_session, "Fuel")
    apparatus = await _apparatus(db_session, org)
    apparatus.current_mileage = 50_000
    apparatus.current_hours = Decimal("2000")
    await db_session.flush()

    await ApparatusService(db_session).create_fuel_log(
        _fill(apparatus.id, 48_000, "1900"), org.id, await _actor(db_session, org)
    )

    await db_session.refresh(apparatus)
    assert apparatus.current_mileage == 50_000
    assert apparatus.current_hours == Decimal("2000")


async def test_a_newer_fill_advances_the_odometer(db_session):
    org = await _org(db_session, "Fuel")
    apparatus = await _apparatus(db_session, org)
    apparatus.current_mileage = 50_000
    apparatus.current_hours = Decimal("2000")
    await db_session.flush()

    await ApparatusService(db_session).create_fuel_log(
        _fill(apparatus.id, 50_250, "2004.5"), org.id, await _actor(db_session, org)
    )

    await db_session.refresh(apparatus)
    assert apparatus.current_mileage == 50_250
    assert apparatus.current_hours == Decimal("2004.5")


async def test_a_first_reading_is_taken(db_session):
    org = await _org(db_session, "Fuel")
    apparatus = await _apparatus(db_session, org)

    await ApparatusService(db_session).create_fuel_log(
        _fill(apparatus.id, 12_000, "300"), org.id, await _actor(db_session, org)
    )

    await db_session.refresh(apparatus)
    assert apparatus.current_mileage == 12_000
    assert apparatus.current_hours == Decimal("300")


async def test_a_fill_compares_against_a_correction_saved_after_it_was_read(
    db_session,
):
    # A correction committed between the fill reading the apparatus and
    # writing it must be what the fill compares against. The UPDATE below
    # bypasses the session's copy of the apparatus, which still holds the
    # readings from before it, as another request's committed edit would.
    org = await _org(db_session, "Fuel")
    apparatus = await _apparatus(db_session, org)
    apparatus.current_mileage = 50_000
    apparatus.current_hours = Decimal("2000")
    await db_session.flush()
    await db_session.execute(
        update(Apparatus)
        .where(Apparatus.id == apparatus.id)
        .values(current_mileage=50_500, current_hours=Decimal("1980"))
        .execution_options(synchronize_session=False)
    )

    await ApparatusService(db_session).create_fuel_log(
        _fill(apparatus.id, 50_250, "1990"), org.id, await _actor(db_session, org)
    )

    await db_session.refresh(apparatus)
    # As if the correction ran first: the higher mileage stands and the
    # hours advance past the corrected figure.
    assert apparatus.current_mileage == 50_500
    assert apparatus.current_hours == Decimal("1990")
