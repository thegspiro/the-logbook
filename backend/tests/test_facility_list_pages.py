"""The cross-facility maintenance and inspection lists page on the server (FAC2-5).

Both screens loaded the first 100 rows and then filtered and searched them in
the browser. A search for a vendor that appeared only on an older record found
nothing, an organization with more than 100 matching records saw a silently
short list, and the inspections "pending" tab could not be asked of the server
at all, because the list endpoint's ``passed=None`` already meant "no filter".

``GET /facilities/maintenance/page`` and ``/inspections/page`` return a page
plus the organization-wide total, with search and the tri-state ``result``
applied in SQL.
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from app.api.v1.endpoints import facilities as endpoints
from app.api.v1.endpoints.dashboard import get_asset_widgets
from app.models.facilities import (
    Facility,
    FacilityComplianceChecklist,
    FacilityInspection,
    FacilityMaintenance,
    FacilityMaintenanceType,
    FacilityStatus,
    FacilityType,
)
from app.models.user import Organization
from app.services.facilities_service import FacilitiesService
from app.utils.org_timezone import resolve_org_today

pytestmark = pytest.mark.integration


async def _org(db, label):
    org = Organization(name=label, slug=f"{label.lower()}-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    return org


async def _facility(db, org):
    kind = FacilityType(id=str(uuid.uuid4()), organization_id=org.id, name="Station")
    status = FacilityStatus(
        id=str(uuid.uuid4()), organization_id=org.id, name="In service"
    )
    db.add_all([kind, status])
    await db.flush()
    fac = Facility(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Station 1",
        facility_type_id=kind.id,
        status_id=status.id,
    )
    db.add(fac)
    await db.flush()
    return fac


async def _maintenance(db, org, fac, kind, count, **fields):
    base = datetime(2026, 1, 1, tzinfo=timezone.utc)
    rows = [
        FacilityMaintenance(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            facility_id=fac.id,
            maintenance_type_id=kind.id,
            description=f"Job {i}",
            created_at=base + timedelta(minutes=i),
            **fields,
        )
        for i in range(count)
    ]
    db.add_all(rows)
    await db.flush()
    return rows


@pytest.fixture
async def scene(db_session):
    org = await _org(db_session, "Pages")
    fac = await _facility(db_session, org)
    kind = FacilityMaintenanceType(
        id=str(uuid.uuid4()), organization_id=org.id, name="HVAC"
    )
    db_session.add(kind)
    await db_session.flush()
    return org, fac, kind


class TestMaintenancePage:
    async def test_total_counts_past_the_page(self, db_session, scene):
        org, fac, kind = scene
        await _maintenance(db_session, org, fac, kind, 7)

        items, total = await FacilitiesService(db_session).page_maintenance_records(
            org.id, skip=5, limit=5
        )

        assert total == 7
        # Newest first: the two oldest are what is left after skipping five.
        assert [r.description for r in items] == ["Job 1", "Job 0"]

    async def test_search_reaches_a_record_beyond_the_first_page(
        self, db_session, scene
    ):
        org, fac, kind = scene
        old = await _maintenance(db_session, org, fac, kind, 1, vendor="Acme HVAC")
        await _maintenance(db_session, org, fac, kind, 3)
        old[0].created_at = datetime(2020, 1, 1, tzinfo=timezone.utc)
        await db_session.flush()

        items, total = await FacilitiesService(db_session).page_maintenance_records(
            org.id, search="acme", limit=1
        )

        assert total == 1
        assert [r.id for r in items] == [old[0].id]

    async def test_a_percent_sign_is_searched_for_not_matched_as_a_wildcard(
        self, db_session, scene
    ):
        org, fac, kind = scene
        await _maintenance(db_session, org, fac, kind, 3)

        _, total = await FacilitiesService(db_session).page_maintenance_records(
            org.id, search="%"
        )

        assert total == 0

    async def test_filters_and_tenancy(self, db_session, scene):
        org, fac, kind = scene
        await _maintenance(db_session, org, fac, kind, 2, is_overdue=True)
        await _maintenance(db_session, org, fac, kind, 3, is_overdue=False)
        other = await _org(db_session, "Other")
        other_fac = await _facility(db_session, other)
        await _maintenance(db_session, other, other_fac, kind, 4, is_overdue=True)

        page = await endpoints.get_facility_maintenance_page(
            facility_id=None,
            maintenance_type_id=None,
            is_completed=None,
            is_overdue=True,
            is_historic=None,
            occurred_after=None,
            occurred_before=None,
            search=None,
            due_within_days=None,
            skip=0,
            limit=50,
            db=db_session,
            current_user=type("U", (), {"organization_id": org.id})(),
        )

        assert page["total"] == 2
        assert {r.organization_id for r in page["items"]} == {org.id}


class TestInspectionPage:
    async def _inspections(self, db, org, fac):
        today = date(2026, 6, 1)
        rows = []
        for i, passed in enumerate([True, False, None, None]):
            rows.append(
                FacilityInspection(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    facility_id=fac.id,
                    inspection_type="fire",
                    title=f"Inspection {i}",
                    inspection_date=today - timedelta(days=i),
                    inspector_name="Pat Marshal" if i == 3 else "Lee",
                    passed=passed,
                )
            )
        db.add_all(rows)
        await db.flush()
        return rows

    @pytest.mark.parametrize(
        ("result", "titles"),
        [
            ("passed", ["Inspection 0"]),
            ("failed", ["Inspection 1"]),
            ("pending", ["Inspection 2", "Inspection 3"]),
            (None, ["Inspection 0", "Inspection 1", "Inspection 2", "Inspection 3"]),
        ],
    )
    async def test_result_is_three_way(self, db_session, scene, result, titles):
        org, fac, _ = scene
        await self._inspections(db_session, org, fac)

        items, total = await FacilitiesService(db_session).page_inspections(
            org.id, result=result
        )

        assert [i.title for i in items] == titles
        assert total == len(titles)

    async def test_search_matches_the_inspector(self, db_session, scene):
        org, fac, _ = scene
        await self._inspections(db_session, org, fac)

        items, total = await FacilitiesService(db_session).page_inspections(
            org.id, search="marshal"
        )

        assert total == 1
        assert [i.title for i in items] == ["Inspection 3"]


class TestDashboardDueWindows:
    """The dashboard's "Upcoming inspections" and "Compliance deadlines" tiles
    link here with a 30-day window (DASH-37). Rows sit on both sides of every
    edge the tiles' queries in dashboard.py draw: before today, today, the
    thirtieth day, the day after, and a facility that has been archived."""

    async def _archived_facility(self, db, org, beside):
        fac = Facility(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            name="Old Station",
            facility_type_id=beside.facility_type_id,
            status_id=beside.status_id,
            is_archived=True,
        )
        db.add(fac)
        await db.flush()
        return fac

    async def test_inspections_due_within_the_window(self, db_session, scene):
        org, fac, _ = scene
        archived = await self._archived_facility(db_session, org, fac)
        today = await resolve_org_today(db_session, org.id)
        # Each its own type: a later inspection of one type retires the next
        # date of an earlier one.
        offsets = {
            "yesterday": ("fire", -1),
            "today": ("health", 0),
            "day 30": ("ada", 30),
            "day 31": ("routine", 31),
        }
        for title, (inspection_type, days) in offsets.items():
            db_session.add(
                FacilityInspection(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    facility_id=fac.id,
                    inspection_type=inspection_type,
                    title=title,
                    inspection_date=today - timedelta(days=365),
                    next_inspection_date=today + timedelta(days=days),
                )
            )
        db_session.add(
            FacilityInspection(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                facility_id=archived.id,
                inspection_type="fire",
                title="archived facility",
                inspection_date=today - timedelta(days=365),
                next_inspection_date=today + timedelta(days=5),
            )
        )
        await db_session.flush()

        items, total = await FacilitiesService(db_session).page_inspections(
            org.id, due_within_days=30
        )

        # A missed one stays on the list until the inspection is held.
        assert sorted(i.title for i in items) == ["day 30", "today", "yesterday"]
        assert total == 3

        _, unfiltered = await FacilitiesService(db_session).page_inspections(org.id)
        assert unfiltered == 5

    async def test_the_facilities_dashboard_counts_what_the_list_shows(
        self, db_session, scene
    ):
        """FAC2-7: the facilities dashboard's "Upcoming inspections" count and
        preview left the archived-facility filter off, so a closed station's
        inspection inflated the card above both the main dashboard tile and
        the ``dueWithin=30`` list the card opens."""
        org, fac, _ = scene
        archived = await self._archived_facility(db_session, org, fac)
        today = await resolve_org_today(db_session, org.id)
        for title, facility in (("open station", fac), ("archived", archived)):
            db_session.add(
                FacilityInspection(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    facility_id=facility.id,
                    inspection_type="fire",
                    title=title,
                    inspection_date=today - timedelta(days=365),
                    next_inspection_date=today + timedelta(days=5),
                )
            )
        await db_session.flush()
        service = FacilitiesService(db_session)

        counts = await service.get_dashboard_counts(org.id)
        summary = await service.get_dashboard_summary(org.id)
        _, listed = await service.page_inspections(org.id, due_within_days=30)

        assert counts["upcoming_inspections"] == listed == 1
        assert [row["title"] for row in summary["upcoming_inspection_records"]] == [
            "open station"
        ]

    async def test_compliance_due_within_the_window(self, db_session, scene):
        org, fac, _ = scene
        archived = await self._archived_facility(db_session, org, fac)
        today = await resolve_org_today(db_session, org.id)

        def checklist(name, days, facility=fac, done=False):
            return FacilityComplianceChecklist(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                facility_id=facility.id,
                checklist_name=name,
                compliance_type="fire_code",
                due_date=today + timedelta(days=days),
                is_completed=done,
            )

        db_session.add_all(
            [
                checklist("yesterday", -1),
                checklist("today", 0),
                checklist("day 30", 30),
                checklist("day 31", 31),
                checklist("completed", 5, done=True),
                checklist("archived facility", 5, facility=archived),
            ]
        )
        other = await _org(db_session, "Other")
        other_fac = await _facility(db_session, other)
        db_session.add(
            FacilityComplianceChecklist(
                id=str(uuid.uuid4()),
                organization_id=other.id,
                facility_id=other_fac.id,
                checklist_name="other org",
                compliance_type="fire_code",
                due_date=today + timedelta(days=5),
            )
        )
        await db_session.flush()

        rows = await endpoints.list_facility_compliance_checklists(
            facility_id=None,
            compliance_type=None,
            is_completed=False,
            due_within_days=30,
            skip=0,
            limit=500,
            db=db_session,
            current_user=type("U", (), {"organization_id": org.id})(),
        )

        assert sorted(r.checklist_name for r in rows) == [
            "day 30",
            "today",
            "yesterday",
        ]

    async def _maintenance_page(self, db, org, **filters):
        params = dict(
            facility_id=None,
            maintenance_type_id=None,
            is_completed=None,
            is_overdue=None,
            is_historic=None,
            occurred_after=None,
            occurred_before=None,
            search=None,
            due_within_days=None,
            skip=0,
            limit=50,
        )
        params.update(filters)
        return await endpoints.get_facility_maintenance_page(
            **params,
            db=db,
            current_user=type("U", (), {"organization_id": org.id})(),
        )

    async def test_maintenance_tiles_partition_and_match_their_lists(
        self, db_session, scene
    ):
        """DASH-39, and the overdue mismatch found while building it.

        "Urgent work orders" links to ``?status=overdue`` and "Maintenance due"
        to ``?status=due``. Each tile's number must be its list's total, and
        the two must split the open work due by day 30 between them: every
        record in exactly one. Overdue is the stored ``is_overdue`` verdict
        every row badge, the facilities dashboard and the overdue filter
        already read, at facilities that are not archived. The tile used to
        count ``due_date <= today`` instead, so work due today, and work whose
        flag the daily task had not yet flipped, was "urgent" on the tile and
        absent from the list it opened.
        """
        org, fac, kind = scene
        archived = await self._archived_facility(db_session, org, fac)
        today = await resolve_org_today(db_session, org.id)

        def job(name, days, facility=fac, done=False, flagged=False):
            return FacilityMaintenance(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                facility_id=facility.id,
                maintenance_type_id=kind.id,
                description=name,
                due_date=today + timedelta(days=days),
                is_completed=done,
                is_overdue=flagged,
            )

        db_session.add_all(
            [
                job("overdue", -1, flagged=True),
                # Past due, but the daily task has not flipped it yet.
                job("not yet flagged", -1),
                job("today", 0),
                job("day 1", 1),
                job("day 30", 30),
                job("day 31", 31),
                job("completed", 5, done=True),
                job("archived facility, due", 5, facility=archived),
                job("archived facility, overdue", -3, facility=archived, flagged=True),
            ]
        )
        other = await _org(db_session, "Other")
        other_fac = await _facility(db_session, other)
        db_session.add(
            FacilityMaintenance(
                id=str(uuid.uuid4()),
                organization_id=other.id,
                facility_id=other_fac.id,
                maintenance_type_id=kind.id,
                description="other org",
                due_date=today - timedelta(days=5),
                is_overdue=True,
            )
        )
        await db_session.flush()

        overdue = await self._maintenance_page(db_session, org, is_overdue=True)
        due = await self._maintenance_page(db_session, org, due_within_days=30)

        assert [r.description for r in overdue["items"]] == ["overdue"]
        assert sorted(r.description for r in due["items"]) == [
            "day 1",
            "day 30",
            "not yet flagged",
            "today",
        ]

        with (
            patch(
                "app.api.v1.endpoints.dashboard.OrganizationService"
                ".get_enabled_modules",
                new=AsyncMock(
                    return_value=SimpleNamespace(enabled_modules=["facilities"])
                ),
            ),
            patch(
                "app.api.v1.endpoints.dashboard.user_has_permission",
                side_effect=lambda _user, permission: permission == "facilities.manage",
            ),
        ):
            widgets = await get_asset_widgets(
                db=db_session, current_user=SimpleNamespace(organization_id=org.id)
            )
        tiles = {w.id: w for w in widgets.widgets}
        urgent = tiles["facilities-urgent-work-orders"]
        upcoming = tiles["facilities-maintenance-due"]
        assert urgent.count == overdue["total"]
        assert urgent.href == "/facilities/maintenance?status=overdue"
        assert upcoming.count == due["total"]
        assert upcoming.href == "/facilities/maintenance?status=due"

        # The facilities dashboard's own "Overdue Maintenance" card and preview
        # link to the same list, so they count the same records.
        summary = await FacilitiesService(db_session).get_dashboard_summary(org.id)
        assert summary["overdue_maintenance"] == overdue["total"]
        assert [r["description"] for r in summary["overdue_maintenance_records"]] == [
            "overdue"
        ]


@pytest.mark.parametrize("prefix", ["/maintenance", "/inspections"])
def test_the_page_route_is_matched_before_the_by_id_route(prefix):
    """``/maintenance/page`` must not be captured as ``/maintenance/{record_id}``."""
    paths = [
        route.path
        for route in endpoints.router.routes
        if "GET" in getattr(route, "methods", set())
    ]
    page = paths.index(f"{endpoints.router.prefix}{prefix}/page")
    by_id = next(
        i
        for i, path in enumerate(paths)
        if path.startswith(f"{endpoints.router.prefix}{prefix}/{{")
    )
    assert page < by_id
