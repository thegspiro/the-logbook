"""What the apparatus screens say about a record is what the server holds."""

import uuid
from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace

import pytest
from pydantic import ValidationError
from sqlalchemy import select

from app.api.dependencies import PaginationParams
from app.api.v1.endpoints.apparatus import list_operators
from app.models.apparatus import (
    Apparatus,
    ApparatusComponent,
    ApparatusComponentNote,
    ApparatusLocationHistory,
    ApparatusMaintenance,
    ApparatusMaintenanceType,
    ApparatusNFPACompliance,
    ApparatusOperator,
    ApparatusStatus,
    ApparatusType,
)
from app.models.location import Location
from app.models.user import Organization, User
from app.schemas.apparatus import (
    ApparatusArchive,
    ApparatusCreate,
    ApparatusMaintenanceUpdate,
    ApparatusResponse,
    ApparatusStatusChange,
    ApparatusUpdate,
)
from app.services.apparatus_options import department_apparatus_options
from app.services.apparatus_service import ApparatusService
from app.utils.org_timezone import resolve_org_today

pytestmark = pytest.mark.integration


def _id() -> str:
    return str(uuid.uuid4())


class Fleet:
    """One department with an engine-like unit in service."""

    async def build(self, db) -> "Fleet":
        self.db = db
        self.org = Organization(id=_id(), name="FD", slug=f"fd-{uuid.uuid4().hex[:8]}")
        db.add(self.org)
        await db.flush()
        self.kind = ApparatusType(
            id=_id(),
            organization_id=self.org.id,
            name="Ladder/Aerial",
            code="ladder",
        )
        self.in_service = self.status("In Service", "in_service")
        self.out = self.status("Out of Service", "out_of_service", requires_reason=True)
        self.service_type = ApparatusMaintenanceType(
            id=_id(), organization_id=self.org.id, name="Pump test", code="pump"
        )
        self.member = User(
            id=_id(),
            organization_id=self.org.id,
            username=f"u-{uuid.uuid4().hex[:8]}",
            email=f"{uuid.uuid4().hex[:8]}@example.org",
            first_name="Kim",
            last_name="Zed",
        )
        db.add_all([self.kind, self.service_type, self.member])
        await db.flush()
        self.unit = await self.apparatus("L-1")
        self.today = await resolve_org_today(db, self.org.id)
        return self

    def status(self, name, code, **fields):
        row = ApparatusStatus(
            id=_id(), organization_id=self.org.id, name=name, code=code, **fields
        )
        self.db.add(row)
        return row

    async def apparatus(self, number, **fields):
        fields.setdefault("status_id", self.in_service.id)
        unit = Apparatus(
            id=_id(),
            organization_id=self.org.id,
            unit_number=number,
            apparatus_type_id=self.kind.id,
            **fields,
        )
        self.db.add(unit)
        await self.db.flush()
        return unit

    async def job(self, unit, **fields):
        row = ApparatusMaintenance(
            id=_id(),
            organization_id=self.org.id,
            apparatus_id=unit.id,
            maintenance_type_id=self.service_type.id,
            **fields,
        )
        self.db.add(row)
        await self.db.flush()
        return row

    def update(self, **fields):
        return ApparatusService(self.db).update_apparatus(
            self.unit.id, ApparatusUpdate(**fields), self.org.id, self.member.id
        )


@pytest.fixture
async def fleet(db_session):
    return await Fleet().build(db_session)


class TestStatusReasonLimit:
    """A reason is repeated on every shift of the rig, so it is capped at 1,000."""

    def test_a_status_change_is_limited(self):
        ApparatusStatusChange(status_id="s", reason="x" * 1000)
        with pytest.raises(ValidationError, match="at most 1000"):
            ApparatusStatusChange(status_id="s", reason="x" * 1001)

    def test_a_new_rig_is_limited(self):
        new = {"unit_number": "E1", "apparatus_type_id": "t", "status_id": "s"}
        ApparatusCreate(**new, status_reason="x" * 1000)
        with pytest.raises(ValidationError, match="at most 1000"):
            ApparatusCreate(**new, status_reason="x" * 1001)

    async def test_an_edit_is_limited(self, fleet):
        with pytest.raises(ValueError, match="1,000 characters"):
            await fleet.update(status_id=fleet.out.id, status_reason="x" * 1001)
        unit = await fleet.update(status_id=fleet.out.id, status_reason="x" * 1000)
        assert unit.status_reason == "x" * 1000

    async def test_a_longer_one_already_stored_is_kept_and_served(self, fleet):
        stored = "x" * 1500
        fleet.unit.status_reason = stored
        await fleet.db.flush()

        unit = await fleet.update(name="Old Reliable", status_reason=stored)

        assert unit.name == "Old Reliable"
        assert ApparatusResponse.model_validate(unit).status_reason == stored


class TestStatusChangedByAnEdit:
    async def test_one_that_needs_a_reason_is_refused_without_it(self, fleet):
        with pytest.raises(ValueError, match="Reason required"):
            await fleet.update(status_id=fleet.out.id)

    async def test_the_old_reason_does_not_follow_the_unit_back(self, fleet):
        await fleet.update(status_id=fleet.out.id, status_reason="Pump seal")
        unit = await fleet.update(status_id=fleet.in_service.id)
        assert unit.status_reason is None

    async def test_an_edit_that_keeps_the_status_keeps_its_reason(self, fleet):
        await fleet.update(status_id=fleet.out.id, status_reason="Pump seal")
        unit = await fleet.update(status_id=fleet.out.id, name="Truck")
        assert unit.status_reason == "Pump seal"


async def test_clearing_the_station_closes_its_history(fleet, db_session):
    station = Location(id=_id(), organization_id=fleet.org.id, name="Station 1")
    db_session.add(station)
    await db_session.flush()
    await fleet.update(primary_station_id=station.id)
    await fleet.update(primary_station_id=None)

    rows = (
        (
            await db_session.execute(
                select(ApparatusLocationHistory).where(
                    ApparatusLocationHistory.apparatus_id == fleet.unit.id
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(rows) == 1
    assert rows[0].unassigned_date is not None


@pytest.mark.parametrize(
    ("method", "expected"), [("sold", "sold"), ("donated", "disposed")]
)
async def test_an_archived_unit_reads_how_it_left(fleet, method, expected):
    fleet.status("Disposed", "disposed", is_archived_status=True)
    fleet.status("Sold", "sold", is_archived_status=True)
    await fleet.db.flush()
    unit = await ApparatusService(fleet.db).archive_apparatus(
        fleet.unit.id,
        ApparatusArchive(disposal_method=method, sold_price=Decimal("0")),
        fleet.org.id,
        fleet.member.id,
    )
    assert unit.status_record.code == expected
    assert unit.sold_price == 0


class TestFleetFigures:
    async def test_an_archived_unit_is_in_no_fleet_figure(self, fleet):
        gone = await fleet.apparatus("L-9", is_archived=True)
        await fleet.job(gone, due_date=fleet.today)
        summary = await ApparatusService(fleet.db).get_fleet_summary(fleet.org.id)
        assert summary["total_apparatus"] == 1
        assert summary["in_service_count"] == 1
        assert summary["archived_count"] == 1
        assert summary["maintenance_due_soon"] == 0

    async def test_work_is_overdue_the_day_after_it_was_due(self, fleet):
        # The stored flag is set by a daily job, which has not run yet.
        await fleet.job(fleet.unit, due_date=fleet.today - timedelta(days=1))
        (row,) = await ApparatusService(fleet.db).get_maintenance_due(fleet.org.id)
        assert row["is_overdue"] is True


async def test_operators_list_active_drivers_first_by_name(fleet, db_session):
    for last, active in (("Young", True), ("Adams", False), ("Baker", True)):
        user = User(
            id=_id(),
            organization_id=fleet.org.id,
            username=f"u-{uuid.uuid4().hex[:8]}",
            email=f"{uuid.uuid4().hex[:8]}@example.org",
            first_name="Kim",
            last_name=last,
        )
        db_session.add(user)
        await db_session.flush()
        db_session.add(
            ApparatusOperator(
                id=_id(),
                organization_id=fleet.org.id,
                apparatus_id=fleet.unit.id,
                user_id=user.id,
                is_active=active,
            )
        )
    await db_session.flush()
    rows = await ApparatusService(db_session).list_operators(
        fleet.org.id, apparatus_id=fleet.unit.id, is_active=None
    )
    assert [r.user.last_name for r in rows] == ["Baker", "Young", "Adams"]


async def test_a_compliance_item_due_this_month_counts_as_due_soon(fleet, db_session):
    db_session.add(
        ApparatusNFPACompliance(
            id=_id(),
            organization_id=fleet.org.id,
            apparatus_id=fleet.unit.id,
            standard_code="NFPA 1911",
            section_reference="4.1",
            requirement_description="Annual inspection",
            is_compliant=True,
            compliance_status="compliant",
            next_due_date=fleet.today + timedelta(days=10),
        )
    )
    await db_session.flush()
    summary = await ApparatusService(db_session).get_nfpa_summary(
        fleet.unit.id, fleet.org.id
    )
    assert summary["compliance_items"][0]["status"] == "due_soon"
    assert summary["due_soon_count"] == 1


async def test_a_historic_record_cannot_lose_its_date(fleet):
    row = await fleet.job(fleet.unit, is_historic=True, occurred_date=date(2020, 1, 1))
    with pytest.raises(ValueError, match="occurred_date is required"):
        await ApparatusService(fleet.db).update_maintenance_record(
            row.id,
            ApparatusMaintenanceUpdate(occurred_date=None),
            fleet.org.id,
            fleet.member.id,
        )


class TestServiceReport:
    async def test_retired_components_do_not_bring_in_the_whole_unit(
        self, fleet, db_session
    ):
        def component(name, active):
            return ApparatusComponent(
                id=_id(),
                organization_id=fleet.org.id,
                apparatus_id=fleet.unit.id,
                name=name,
                component_type="other",
                is_active=active,
            )

        pump, retired = component("Pump", True), component("Old winch", False)
        db_session.add_all([pump, retired])
        await db_session.flush()
        db_session.add(
            ApparatusComponentNote(
                id=_id(),
                organization_id=fleet.org.id,
                apparatus_id=fleet.unit.id,
                component_id=pump.id,
                title="Leaking",
                description="At the seal",
            )
        )
        await db_session.flush()
        report = await ApparatusService(db_session).generate_service_report(
            fleet.unit.id, fleet.org.id, component_ids=[retired.id]
        )
        assert report["components"] == []
        assert report["open_issues"] == []

    async def test_recent_means_when_the_work_was_done(self, fleet):
        await fleet.job(
            fleet.unit,
            description="paper record from years ago, typed in today",
            is_completed=True,
            is_historic=True,
            occurred_date=fleet.today - timedelta(days=2000),
        )
        recent = await fleet.job(
            fleet.unit,
            description="done last week",
            is_completed=True,
            completed_date=fleet.today - timedelta(days=7),
        )
        report = await ApparatusService(fleet.db).generate_service_report(
            fleet.unit.id, fleet.org.id
        )
        assert [m.id for m in report["recent_maintenance"]] == [recent.id]


async def test_the_vehicle_picker_names_the_type_checklists_match_on(fleet):
    options, source = await department_apparatus_options(fleet.db, fleet.org.id)
    assert source == "apparatus"
    assert options[0].apparatus_type == "ladder"


class TestAnArchivedUnitStaysArchived:
    async def test_an_edit_cannot_put_it_back_in_service(self, fleet):
        sold = fleet.status("Sold", "sold", is_archived_status=True)
        await fleet.db.flush()
        fleet.unit.is_archived = True
        fleet.unit.status_id = sold.id
        await fleet.db.flush()
        with pytest.raises(ValueError, match="has left the fleet"):
            await fleet.update(status_id=fleet.in_service.id)
        with pytest.raises(ValueError, match="has left the fleet"):
            await ApparatusService(fleet.db).change_apparatus_status(
                fleet.unit.id,
                ApparatusStatusChange(status_id=fleet.in_service.id),
                fleet.org.id,
                fleet.member.id,
            )


async def test_the_operator_list_can_hold_the_inactive_ones(fleet, db_session):
    db_session.add(
        ApparatusOperator(
            id=_id(),
            organization_id=fleet.org.id,
            apparatus_id=fleet.unit.id,
            user_id=fleet.member.id,
            is_active=False,
        )
    )
    await db_session.flush()

    async def listed(include_inactive):
        return await list_operators(
            apparatus_id=fleet.unit.id,
            user_id=None,
            is_active=True,
            include_inactive=include_inactive,
            pagination=PaginationParams(skip=0, limit=100),
            db=db_session,
            current_user=SimpleNamespace(organization_id=fleet.org.id),
        )

    assert await listed(False) == []
    assert len(await listed(True)) == 1
