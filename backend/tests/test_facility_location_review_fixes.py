"""Facilities and locations, from the 2026-12 line-by-line review.

- Clearing the completed date of a completed maintenance record left work that
  was done on no day at all; it is refused.
- Lists sorted by one time or name alone put equal rows in any order, so a row
  could appear on two pages and another on none.
- A name of only spaces was accepted, and rooms are matched to their station by
  name, so a station saved as "Station 1 " lost its rooms.
- Adding, changing and removing a location left no trace in the audit log,
  although rotating its kiosk code did.
"""

import uuid
from datetime import date, datetime, timezone
from typing import Any

import pytest
from pydantic import ValidationError
from sqlalchemy import select

from app.api.v1.endpoints import locations as endpoints
from app.models.audit import AuditLog
from app.models.event import Event, EventType
from app.models.facilities import (
    Facility,
    FacilityMaintenance,
    FacilityMaintenanceType,
    FacilityStatus,
    FacilityType,
)
from app.models.location import Location
from app.models.user import Organization, User
from app.schemas.facilities import (
    FacilityCreate,
    FacilityInspectionUpdate,
    FacilityMaintenanceUpdate,
    FacilityRoomCreate,
    FacilityRoomUpdate,
    FacilitySystemUpdate,
    FacilityTypeCreate,
    FacilityUpdate,
)
from app.schemas.location import LocationCreate, LocationUpdate
from app.services.facilities_service import FacilitiesService
from app.services.location_service import LocationService


def _id() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def department(db_session: Any) -> tuple[Organization, User]:
    org = Organization(name="Review", slug=f"review-{uuid.uuid4().hex[:8]}")
    db_session.add(org)
    await db_session.flush()
    user = User(
        id=_id(),
        organization_id=org.id,
        username=f"officer-{uuid.uuid4().hex[:8]}",
        email=f"{uuid.uuid4().hex[:8]}@example.org",
        first_name="Ada",
        last_name="Officer",
        positions=[],
    )
    db_session.add(user)
    await db_session.flush()
    return org, user


@pytest.fixture
async def station(db_session: Any, department: Any) -> tuple[Facility, Any]:
    org, _ = department
    kind = FacilityType(id=_id(), organization_id=org.id, name="Station")
    status = FacilityStatus(id=_id(), organization_id=org.id, name="In service")
    work = FacilityMaintenanceType(id=_id(), organization_id=org.id, name="Service")
    db_session.add_all([kind, status, work])
    await db_session.flush()
    facility = Facility(
        id=_id(),
        organization_id=org.id,
        name="Station 1",
        facility_type_id=kind.id,
        status_id=status.id,
    )
    db_session.add(facility)
    await db_session.flush()
    return facility, work


def _record(org: Any, facility: Any, work: Any, **values: Any) -> FacilityMaintenance:
    return FacilityMaintenance(
        id=_id(),
        organization_id=org.id,
        facility_id=facility.id,
        maintenance_type_id=work.id,
        description="Filter change",
        **values,
    )


@pytest.mark.integration
class TestACompletedRecordKeepsItsDate:
    @pytest.fixture
    async def done(self, db_session: Any, department: Any, station: Any) -> Any:
        record = _record(
            department[0],
            *station,
            is_completed=True,
            completed_date=date(2026, 3, 4),
        )
        db_session.add(record)
        await db_session.flush()
        return record

    async def test_clearing_only_the_date_is_refused(
        self, db_session: Any, department: Any, done: Any
    ) -> None:
        with pytest.raises(ValueError, match="needs the date it was completed"):
            await FacilitiesService(db_session).update_maintenance_record(
                done.id,
                FacilityMaintenanceUpdate(completed_date=None),
                department[0].id,
                updated_by=None,
            )

        assert done.completed_date == date(2026, 3, 4)

    async def test_reopening_still_clears_it(
        self, db_session: Any, department: Any, done: Any
    ) -> None:
        record = await FacilitiesService(db_session).update_maintenance_record(
            done.id,
            FacilityMaintenanceUpdate(is_completed=False, completed_date=None),
            department[0].id,
            updated_by=None,
        )

        assert record is not None
        assert (record.is_completed, record.completed_date) == (False, None)


@pytest.mark.integration
class TestEqualRowsKeepOneOrder:
    async def test_maintenance_created_in_the_same_second(
        self, db_session: Any, department: Any, station: Any
    ) -> None:
        org, _ = department
        moment = datetime(2026, 3, 4, 12, tzinfo=timezone.utc)
        records = [_record(org, *station, created_at=moment) for _ in range(12)]
        db_session.add_all(records)
        await db_session.flush()
        service = FacilitiesService(db_session)

        seen = []
        for skip in range(0, 12, 4):
            page = await service.list_maintenance_records(org.id, skip=skip, limit=4)
            seen += [r.id for r in page]

        assert seen == sorted((r.id for r in records), reverse=True)

    async def test_rooms_of_one_name_at_two_stations(
        self, db_session: Any, department: Any
    ) -> None:
        org, _ = department
        rooms = [
            Location(
                id=_id(),
                organization_id=org.id,
                name="Kitchen",
                building=f"Station {n}",
            )
            for n in range(12)
        ]
        db_session.add_all(rooms)
        await db_session.flush()
        service = LocationService(db_session)

        seen = []
        for skip in range(0, 12, 4):
            page = await service.list_locations(org.id, skip=skip, limit=4)
            seen += [r.id for r in page]

        assert seen == sorted(r.id for r in rooms)


@pytest.mark.unit
class TestSpacesAreNotAName:
    @pytest.mark.parametrize(
        ("schema", "values"),
        [
            (FacilityTypeCreate, {"name": "  "}),
            (FacilityCreate, {"name": "  "}),
            (FacilityUpdate, {"name": "  "}),
            (FacilitySystemUpdate, {"name": "  "}),
            (FacilityInspectionUpdate, {"title": "  "}),
            (FacilityRoomCreate, {"facility_id": "f", "name": "  "}),
            (FacilityRoomUpdate, {"name": "  "}),
            (LocationCreate, {"name": "  "}),
            (LocationUpdate, {"name": "  "}),
        ],
    )
    def test_refused(self, schema: Any, values: dict[str, Any]) -> None:
        with pytest.raises(ValidationError, match="at least 1 character"):
            schema(**values)

    def test_a_station_name_is_stored_without_its_outer_spaces(self) -> None:
        assert LocationCreate(name=" Station 1 ").name == "Station 1"
        assert LocationUpdate(building="Station 1 ").building == "Station 1"


@pytest.mark.integration
class TestLocationChangesAreAudited:
    @staticmethod
    async def _entries(db_session: Any, user: User) -> list[tuple[str, dict[str, Any]]]:
        rows = await db_session.execute(
            select(AuditLog)
            .where(AuditLog.user_id == str(user.id))
            .order_by(AuditLog.id)
        )
        return [(row.event_type, row.event_data) for row in rows.scalars()]

    async def test_create_update_and_delete_each_leave_an_entry(
        self, db_session: Any, department: Any
    ) -> None:
        _, user = department
        made = await endpoints.create_location(
            LocationCreate(name="Annex", address="1 Main Street"),
            db=db_session,
            current_user=user,
        )
        changed = await endpoints.update_location(
            made.id,
            LocationUpdate(name="Annex Hall", floor="2"),
            db=db_session,
            current_user=user,
        )
        await endpoints.delete_location(made.id, db=db_session, current_user=user)

        assert changed.name == "Annex Hall"
        entries = await self._entries(db_session, user)
        assert [name for name, _ in entries] == [
            "location_created",
            "location_updated",
            "location_deleted",
        ]
        assert entries[1][1]["fields"] == ["floor", "name"]
        assert entries[2][1]["location_name"] == "Annex Hall"

    async def test_a_location_still_in_use_is_recorded_as_deactivated(
        self, db_session: Any, department: Any
    ) -> None:
        org, user = department
        hall = Location(id=_id(), organization_id=org.id, name="Hall")
        db_session.add(hall)
        await db_session.flush()
        start = datetime(2026, 3, 4, 18, tzinfo=timezone.utc)
        db_session.add(
            Event(
                id=_id(),
                organization_id=org.id,
                title="Drill",
                event_type=EventType.TRAINING,
                location_id=hall.id,
                start_datetime=start,
                end_datetime=start.replace(hour=20),
            )
        )
        await db_session.flush()

        await endpoints.delete_location(
            uuid.UUID(hall.id), db=db_session, current_user=user
        )

        assert [name for name, _ in await self._entries(db_session, user)] == [
            "location_deactivated"
        ]
