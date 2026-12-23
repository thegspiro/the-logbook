"""Two fills for the same apparatus recorded at once both save.

A fuel log row carries a foreign key to its apparatus, so inserting it takes a
shared lock on the apparatus row, and advancing the meters needs an exclusive
lock on that same row. When each request inserted its log before updating the
meters, two fills arriving together each held the shared lock the other's
update was waiting on: InnoDB rolled one back as a deadlock and that fill was
lost behind a 500.

REAL, independently committing sessions: the savepoint-based ``db_session``
fixture never commits, so two of its transactions cannot contend for a lock.
Everything created is removed explicitly.
"""

import asyncio
from datetime import datetime, timezone
from decimal import Decimal

import pytest
from sqlalchemy import select, text

from app.core.database import database_manager
from app.models.apparatus import Apparatus, ApparatusFuelLog
from app.schemas.apparatus import ApparatusFuelLogCreate, ApparatusUpdate
from app.services.apparatus_service import ApparatusService
from tests.test_apparatus_service_fk_scoping_integration import (
    _actor,
    _apparatus,
    _org,
)

pytestmark = pytest.mark.integration


@pytest.fixture
async def truck(_initialize_database):
    """An apparatus at 50,000 miles and an actor, committed; removed after."""
    setup = database_manager.session_factory()
    try:
        org = await _org(setup, "FuelRace")
        apparatus = await _apparatus(setup, org)
        apparatus.current_mileage = 50_000
        apparatus.current_hours = Decimal("2000")
        actor = await _actor(setup, org)
        await setup.commit()
        ids = {"org_id": str(org.id), "apparatus_id": apparatus.id, "actor": actor}
    finally:
        await setup.close()
    try:
        yield ids
    finally:
        cleanup = database_manager.session_factory()
        try:
            for statement in (
                "DELETE FROM apparatus_fuel_logs WHERE organization_id = :org",
                "DELETE FROM apparatus WHERE organization_id = :org",
                "DELETE FROM apparatus_statuses WHERE organization_id = :org",
                "DELETE FROM apparatus_types WHERE organization_id = :org",
                "DELETE FROM users WHERE organization_id = :org",
                "DELETE FROM organizations WHERE id = :org",
            ):
                await cleanup.execute(text(statement), {"org": ids["org_id"]})
            await cleanup.commit()
        finally:
            await cleanup.close()


def _fill(apparatus_id: str, mileage: int) -> ApparatusFuelLogCreate:
    return ApparatusFuelLogCreate(
        apparatus_id=apparatus_id,
        fuel_date=datetime(2026, 12, 1, 12, tzinfo=timezone.utc),
        fuel_type="diesel",
        gallons=Decimal("40"),
        mileage_at_fill=mileage,
    )


async def test_two_fills_recorded_together_both_save(truck, monkeypatch):
    # Hold both requests at their first meter update until each has flushed
    # whatever it had pending, so both reach the update together: the
    # interleaving that deadlocked when the log was inserted first.
    barrier = asyncio.Barrier(2)
    real_advance = ApparatusService._advance_meter
    held: set[int] = set()

    async def advance_together(self, *args, **kwargs):
        if id(self) not in held:
            held.add(id(self))
            await self.db.flush()
            await asyncio.wait_for(barrier.wait(), timeout=10)
        await real_advance(self, *args, **kwargs)

    monkeypatch.setattr(ApparatusService, "_advance_meter", advance_together)

    async def record(mileage: int) -> None:
        session = database_manager.session_factory()
        try:
            await ApparatusService(session).create_fuel_log(
                _fill(truck["apparatus_id"], mileage), truck["org_id"], truck["actor"]
            )
        finally:
            await session.close()

    await asyncio.gather(record(50_100), record(50_200))

    reader = database_manager.session_factory()
    try:
        logs = await reader.execute(
            select(ApparatusFuelLog.mileage_at_fill).where(
                ApparatusFuelLog.apparatus_id == truck["apparatus_id"]
            )
        )
        mileage = await reader.scalar(
            select(Apparatus.current_mileage).where(
                Apparatus.id == truck["apparatus_id"]
            )
        )
    finally:
        await reader.close()
    assert sorted(logs.scalars().all()) == [50_100, 50_200]
    assert mileage == 50_200


async def test_an_edit_is_judged_against_a_fill_saved_since_it_loaded(
    truck, monkeypatch
):
    """50,100 is a raise from the 50,000 the edit loaded and a rollback from
    the 50,200 a fill has recorded since, so it needs a reason (AP2-13)."""
    real_get = ApparatusService.get_apparatus
    filled = False

    async def fill_after_load(self, *args, **kwargs):
        nonlocal filled
        loaded = await real_get(self, *args, **kwargs)
        if not filled:
            filled = True
            other = database_manager.session_factory()
            try:
                await ApparatusService(other).create_fuel_log(
                    _fill(truck["apparatus_id"], 50_200),
                    truck["org_id"],
                    truck["actor"],
                )
            finally:
                await other.close()
        return loaded

    monkeypatch.setattr(ApparatusService, "get_apparatus", fill_after_load)
    session = database_manager.session_factory()
    try:
        with pytest.raises(ValueError, match="needs a reason"):
            await ApparatusService(session).update_apparatus(
                truck["apparatus_id"],
                ApparatusUpdate(current_mileage=50_100),
                truck["org_id"],
                truck["actor"],
            )
        await session.rollback()
        mileage = await session.scalar(
            select(Apparatus.current_mileage).where(
                Apparatus.id == truck["apparatus_id"]
            )
        )
    finally:
        await session.close()
    assert mileage == 50_200
