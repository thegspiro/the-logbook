"""FAC2-9: a maintenance record's system must belong to the record's facility.

Create and update checked only that ``system_id`` was in the organization, so
a work order for Station 1 could be filed against Station 2's HVAC, and the
system's history then carried work done somewhere else.
"""

import uuid
from datetime import date

import pytest

from app.models.facilities import (
    Facility,
    FacilityMaintenanceType,
    FacilityStatus,
    FacilitySystem,
    FacilityType,
)
from app.models.user import Organization
from app.schemas.facilities import (
    FacilityInspectionCreate,
    FacilityInspectionUpdate,
    FacilityMaintenanceCreate,
    FacilityMaintenanceUpdate,
)
from app.services.facilities_service import FacilitiesService

pytestmark = pytest.mark.integration


@pytest.fixture
async def scene(db_session):
    org = Organization(name="Systems", slug=f"systems-{uuid.uuid4().hex[:8]}")
    db_session.add(org)
    await db_session.flush()
    kind = FacilityType(id=str(uuid.uuid4()), organization_id=org.id, name="Station")
    status = FacilityStatus(
        id=str(uuid.uuid4()), organization_id=org.id, name="In service"
    )
    mtype = FacilityMaintenanceType(
        id=str(uuid.uuid4()), organization_id=org.id, name="HVAC service"
    )
    db_session.add_all([kind, status, mtype])
    await db_session.flush()
    stations = []
    for name in ("Station 1", "Station 2"):
        fac = Facility(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            name=name,
            facility_type_id=kind.id,
            status_id=status.id,
        )
        db_session.add(fac)
        stations.append(fac)
    await db_session.flush()
    systems = []
    for fac in stations:
        system = FacilitySystem(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            facility_id=fac.id,
            name=f"{fac.name} HVAC",
        )
        db_session.add(system)
        systems.append(system)
    await db_session.flush()
    return org, stations, systems, mtype


def _create(fac, mtype, system):
    return FacilityMaintenanceCreate(
        facility_id=fac.id,
        maintenance_type_id=mtype.id,
        system_id=system.id,
        description="Filter change",
    )


class TestSystemBelongsToTheRecordsFacility:
    async def test_create_refuses_another_facilitys_system(self, db_session, scene):
        org, (station1, _), (_, station2_hvac), mtype = scene

        with pytest.raises(ValueError, match="belongs to a different facility"):
            await FacilitiesService(db_session).create_maintenance_record(
                _create(station1, mtype, station2_hvac), org.id, created_by=None
            )

    async def test_create_accepts_the_facilitys_own_system(self, db_session, scene):
        org, (station1, _), (station1_hvac, _), mtype = scene

        record = await FacilitiesService(db_session).create_maintenance_record(
            _create(station1, mtype, station1_hvac), org.id, created_by=None
        )

        assert record.system_id == station1_hvac.id

    async def test_update_refuses_another_facilitys_system(self, db_session, scene):
        org, (station1, _), (station1_hvac, station2_hvac), mtype = scene
        service = FacilitiesService(db_session)
        record = await service.create_maintenance_record(
            _create(station1, mtype, station1_hvac), org.id, created_by=None
        )

        with pytest.raises(ValueError, match="belongs to a different facility"):
            await service.update_maintenance_record(
                record.id,
                FacilityMaintenanceUpdate(system_id=station2_hvac.id),
                org.id,
                updated_by=None,
            )


class TestMovingARecordToAnotherFacility:
    """FAC2-8: a record filed under the wrong facility can be moved."""

    async def _record(self, db_session, scene, *, system=None):
        org, (station1, _), _systems, mtype = scene
        return await FacilitiesService(db_session).create_maintenance_record(
            FacilityMaintenanceCreate(
                facility_id=station1.id,
                maintenance_type_id=mtype.id,
                system_id=system.id if system else None,
                description="Filter change",
            ),
            org.id,
            created_by=None,
        )

    async def _update(self, db_session, scene, record, **changes):
        return await FacilitiesService(db_session).update_maintenance_record(
            record.id,
            FacilityMaintenanceUpdate(**changes),
            scene[0].id,
            updated_by=None,
        )

    async def test_a_record_moves(self, db_session, scene):
        record = await self._record(db_session, scene)
        station2 = scene[1][1]

        await self._update(db_session, scene, record, facility_id=station2.id)
        await db_session.refresh(record)

        assert record.facility_id == station2.id

    async def test_a_move_that_leaves_the_old_system_is_refused(
        self, db_session, scene
    ):
        record = await self._record(db_session, scene, system=scene[2][0])

        with pytest.raises(ValueError, match="belongs to a different facility"):
            await self._update(db_session, scene, record, facility_id=scene[1][1].id)

    async def test_a_move_that_clears_or_changes_the_system_is_saved(
        self, db_session, scene
    ):
        _org, (station1, station2), (_, station2_hvac), _mtype = scene
        record = await self._record(db_session, scene, system=scene[2][0])

        await self._update(
            db_session,
            scene,
            record,
            facility_id=station2.id,
            system_id=station2_hvac.id,
        )
        await self._update(
            db_session, scene, record, facility_id=station1.id, system_id=None
        )
        await db_session.refresh(record)

        assert (record.facility_id, record.system_id) == (station1.id, None)

    @pytest.mark.parametrize("target", ["foreign", None])
    async def test_a_facility_outside_the_department_is_refused(
        self, db_session, scene, target
    ):
        record = await self._record(db_session, scene)
        facility_id = None
        if target == "foreign":
            other = Organization(name="Other", slug=f"other-{uuid.uuid4().hex[:8]}")
            db_session.add(other)
            await db_session.flush()
            theirs = Facility(
                id=str(uuid.uuid4()),
                organization_id=other.id,
                name="Their station",
                facility_type_id=scene[1][0].facility_type_id,
                status_id=scene[1][0].status_id,
            )
            db_session.add(theirs)
            await db_session.flush()
            facility_id = theirs.id

        with pytest.raises(ValueError, match="Invalid facility"):
            await self._update(db_session, scene, record, facility_id=facility_id)

    async def test_an_inspection_moves_too(self, db_session, scene):
        org, (station1, station2), _systems, _mtype = scene
        service = FacilitiesService(db_session)
        inspection = await service.create_inspection(
            FacilityInspectionCreate(
                facility_id=station1.id,
                title="Annual fire inspection",
                inspection_date=date(2026, 3, 2),
            ),
            org.id,
            created_by=None,
        )

        await service.update_inspection(
            inspection.id, FacilityInspectionUpdate(facility_id=station2.id), org.id
        )
        await db_session.refresh(inspection)

        assert inspection.facility_id == station2.id
