"""The apparatus list grades each unit's expiration dates (2026-12).

The list screen shows each unit's registration, inspection, insurance and
warranty dates marked expired or expiring soon. The grading is done here, as of
the department's today, with the same 60-day window the fleet summary counts,
so the list and the summary cannot disagree about which units are expiring.
"""

import uuid
from datetime import date, timedelta
from types import SimpleNamespace

import pytest

from app.models.apparatus import Apparatus, ApparatusStatus, ApparatusType
from app.models.user import Organization
from app.schemas.apparatus import ApparatusListFilters
from app.services.apparatus_service import (
    APPARATUS_EXPIRING_SOON_DAYS,
    ApparatusService,
    grade_apparatus_expirations,
)
from app.utils.org_timezone import resolve_org_today

TODAY = date(2027, 3, 1)


def _unit(**dates):
    fields = {
        "is_archived": False,
        "registration_expiration": None,
        "inspection_expiration": None,
        "insurance_expiration": None,
        "warranty_expiration": None,
    }
    fields.update(dates)
    return SimpleNamespace(**fields)


@pytest.mark.unit
class TestGradeApparatusExpirations:
    def test_the_window_is_sixty_days(self):
        assert APPARATUS_EXPIRING_SOON_DAYS == 60

    def test_each_standing_at_its_boundary(self):
        graded = grade_apparatus_expirations(
            _unit(
                inspection_expiration=TODAY - timedelta(days=1),
                registration_expiration=TODAY,
                insurance_expiration=TODAY + timedelta(days=60),
                warranty_expiration=TODAY + timedelta(days=61),
            ),
            TODAY,
        )

        assert [(e["kind"], e["standing"], e["days_remaining"]) for e in graded] == [
            ("inspection", "expired", -1),
            ("registration", "expiring_soon", 0),
            ("insurance", "expiring_soon", 60),
            ("warranty", "current", 61),
        ]

    def test_soonest_first_whatever_the_column_order(self):
        graded = grade_apparatus_expirations(
            _unit(
                inspection_expiration=TODAY + timedelta(days=300),
                warranty_expiration=TODAY + timedelta(days=5),
            ),
            TODAY,
        )

        assert [e["kind"] for e in graded] == ["warranty", "inspection"]
        assert graded[0]["expires_on"] == TODAY + timedelta(days=5)

    def test_a_same_day_tie_lists_inspection_first(self):
        day = TODAY + timedelta(days=10)
        graded = grade_apparatus_expirations(
            _unit(warranty_expiration=day, inspection_expiration=day), TODAY
        )

        assert [e["kind"] for e in graded] == ["inspection", "warranty"]

    def test_no_dates_recorded_is_an_empty_list(self):
        assert grade_apparatus_expirations(_unit(), TODAY) == []

    def test_an_archived_unit_is_not_graded(self):
        unit = _unit(inspection_expiration=TODAY - timedelta(days=400))
        unit.is_archived = True

        assert grade_apparatus_expirations(unit, TODAY) == []


async def _fleet(db):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Expiry",
        slug=f"expiry-{uuid.uuid4().hex[:8]}",
    )
    db.add(org)
    await db.flush()
    kind = ApparatusType(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Engine",
        code=f"ENG{uuid.uuid4().hex[:4]}",
    )
    status = ApparatusStatus(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="In Service",
        code="in_service",
    )
    db.add_all([kind, status])
    await db.flush()

    async def add(unit, **fields):
        row = Apparatus(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            unit_number=unit,
            apparatus_type_id=kind.id,
            status_id=status.id,
            **fields,
        )
        db.add(row)
        await db.flush()
        return row

    return org, add


@pytest.mark.integration
class TestListItemsCarryGradedExpirations:
    async def test_list_items_report_dates_and_grading(self, db_session):
        org, add = await _fleet(db_session)
        today = await resolve_org_today(db_session, org.id)
        await add(
            "E-1",
            inspection_expiration=today - timedelta(days=3),
            warranty_expiration=today + timedelta(days=400),
        )
        await add("E-2")

        service = ApparatusService(db_session)
        rows, _ = await service.list_apparatus(
            org.id, filters=ApparatusListFilters(is_archived=False)
        )
        items = {
            item.unit_number: item
            for item in await service.to_graded_list_items(rows, org.id)
        }

        e1 = items["E-1"].model_dump(by_alias=True)
        assert e1["inspectionExpiration"] == today - timedelta(days=3)
        assert e1["registrationExpiration"] is None
        assert [
            (e["kind"], e["standing"], e["daysRemaining"]) for e in e1["expirations"]
        ] == [("inspection", "expired", -3), ("warranty", "current", 400)]
        assert items["E-2"].expirations == []

    async def test_the_summary_counts_the_units_the_list_marks(self, db_session):
        org, add = await _fleet(db_session)
        today = await resolve_org_today(db_session, org.id)
        # 45 days out: outside the former 30-day summary window, inside 60.
        await add("E-1", registration_expiration=today + timedelta(days=45))
        await add("E-2", registration_expiration=today + timedelta(days=61))
        await add("E-3", inspection_expiration=today + timedelta(days=59))
        await add("E-4", insurance_expiration=today + timedelta(days=60))

        service = ApparatusService(db_session)
        summary = await service.get_fleet_summary(org.id)
        rows, _ = await service.list_apparatus(
            org.id, filters=ApparatusListFilters(is_archived=False)
        )
        marked = {
            (item.unit_number, e.kind)
            for item in await service.to_graded_list_items(rows, org.id)
            for e in item.expirations
            if e.standing == "expiring_soon"
        }

        assert summary["registrations_expiring_soon"] == 1
        assert summary["inspections_expiring_soon"] == 1
        assert summary["insurance_expiring_soon"] == 1
        assert marked == {
            ("E-1", "registration"),
            ("E-3", "inspection"),
            ("E-4", "insurance"),
        }
