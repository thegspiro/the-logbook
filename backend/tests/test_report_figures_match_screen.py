"""Report figures against what the Reports page says they are.

Each test pins a figure whose label promised something the query did not count:
"Maintenance Due" counted inspections, "Out of Service" counted reserve and
on-order apparatus, "Last Inspection" was always blank, "Assigned" left out
gear issued from a pool, and the applicant cohorts were cut at the UTC New
Year.
"""

import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from pydantic import ValidationError
from reportlab.pdfbase.pdfmetrics import stringWidth
from sqlalchemy import text

from app.models.apparatus import (
    Apparatus,
    ApparatusMaintenance,
    ApparatusMaintenanceType,
    ApparatusStatus,
    ApparatusType,
    MaintenanceCategory,
)
from app.models.inventory import InventoryItem, TrackingType
from app.models.membership_pipeline import MembershipPipeline, ProspectiveMember
from app.models.user import Organization
from app.schemas.reports import (
    ReportExportRequest,
    ReportRequest,
    SavedReportCreate,
    SavedReportUpdate,
)
from app.services.apparatus_service import ApparatusService
from app.services.report_export import export_filename
from app.services.report_tables import build_export_table
from app.services.reports_service import ReportsService
from app.utils import pdf_report_kit
from app.utils.pdf_fonts import BODY_FONT


async def _org(db, tz: str = "America/New_York") -> str:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Oakville",
        slug=f"oak-{uuid.uuid4().hex[:8]}",
        timezone=tz,
    )
    db.add(org)
    await db.flush()
    return str(org.id)


async def _truck(db, org_id: str, unit: str, code: str, **extra) -> Apparatus:
    kind = ApparatusType(
        id=str(uuid.uuid4()), organization_id=org_id, name=unit, code=f"t{unit}"
    )
    status = ApparatusStatus(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        name=code.replace("_", " ").title(),
        code=code,
    )
    db.add_all([kind, status])
    await db.flush()
    truck = Apparatus(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        unit_number=unit,
        apparatus_type_id=kind.id,
        status_id=status.id,
        **extra,
    )
    db.add(truck)
    await db.flush()
    return truck


@pytest.mark.integration
class TestApparatusStatusFigures:
    async def test_reserve_and_on_order_are_not_out_of_service(self, db_session):
        org_id = await _org(db_session)
        for unit, code in (
            ("E1", "in_service"),
            ("E2", "out_of_service"),
            ("E3", "in_maintenance"),
            ("E4", "reserve"),
            ("E5", "on_order"),
        ):
            await _truck(db_session, org_id, unit, code)

        report = await ReportsService(db_session)._generate_apparatus_status(org_id)
        fleet = await ApparatusService(db_session).get_fleet_summary(org_id)

        assert report["in_service_count"] == 1
        # The fleet page's "Out of service" tile is these two added together.
        assert (
            report["out_of_service_count"]
            == fleet["out_of_service_count"] + fleet["in_maintenance_count"]
            == 2
        )
        assert report["other_status_count"] == 2

    async def test_maintenance_due_is_the_fleet_pages_figure(self, db_session):
        org_id = await _org(db_session)
        today = date.today()
        truck = await _truck(
            db_session,
            org_id,
            "E1",
            "in_service",
            inspection_expiration=today + timedelta(days=5),
        )
        kind = ApparatusMaintenanceType(
            id=str(uuid.uuid4()), organization_id=org_id, name="Oil", code="oil"
        )
        db_session.add(kind)
        await db_session.flush()
        for days in (3, 10, 200):
            db_session.add(
                ApparatusMaintenance(
                    organization_id=org_id,
                    apparatus_id=truck.id,
                    maintenance_type_id=kind.id,
                    due_date=today + timedelta(days=days),
                )
            )
        await db_session.flush()

        report = await ReportsService(db_session)._generate_apparatus_status(org_id)
        fleet = await ApparatusService(db_session).get_fleet_summary(org_id)

        assert report["maintenance_due_count"] == fleet["maintenance_due_soon"] == 2
        assert report["inspections_due_count"] == 1

        figures = dict(build_export_table("apparatus_status", report).kpis)
        assert figures["Maintenance Due"] == "2"
        assert figures["Inspections Due"] == "1"

    async def test_last_inspection_is_the_newest_completed_one(self, db_session):
        org_id = await _org(db_session)
        truck = await _truck(db_session, org_id, "E1", "in_service")
        inspection = ApparatusMaintenanceType(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            name="State inspection",
            code="insp",
            category=MaintenanceCategory.INSPECTION,
        )
        repair = ApparatusMaintenanceType(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            name="Repair",
            code="rep",
            category=MaintenanceCategory.REPAIR,
        )
        db_session.add_all([inspection, repair])
        await db_session.flush()
        for kind, done in (
            (inspection, date(2025, 3, 1)),
            (inspection, date(2026, 3, 1)),
            (repair, date(2026, 8, 1)),
        ):
            db_session.add(
                ApparatusMaintenance(
                    organization_id=org_id,
                    apparatus_id=truck.id,
                    maintenance_type_id=kind.id,
                    completed_date=done,
                    is_completed=True,
                )
            )
        await db_session.flush()

        report = await ReportsService(db_session)._generate_apparatus_status(org_id)

        (row,) = report["entries"]
        assert row["last_inspection_date"] == "2026-03-01"


@pytest.mark.integration
async def test_pool_gear_that_is_issued_counts_as_assigned(db_session):
    org_id = await _org(db_session)
    db_session.add_all(
        [
            InventoryItem(
                organization_id=org_id,
                name="Gloves",
                tracking_type=TrackingType.POOL,
                quantity=10,
                quantity_issued=4,
            ),
            InventoryItem(
                organization_id=org_id,
                name="Hoods",
                tracking_type=TrackingType.POOL,
                quantity=10,
                quantity_issued=0,
            ),
        ]
    )
    await db_session.flush()

    report = await ReportsService(db_session).generate_report(
        org_id, "inventory_status"
    )

    assert report["total_items"] == 2
    assert report["assigned_count"] == 1


@pytest.mark.integration
async def test_an_applicant_belongs_to_the_departments_year(db_session):
    """9 PM on New Year's Eve in New York is already January in UTC."""
    org_id = await _org(db_session)
    pipeline = MembershipPipeline(
        organization_id=org_id, name="Standard", is_default=True
    )
    db_session.add(pipeline)
    await db_session.flush()
    db_session.add(
        ProspectiveMember(
            organization_id=org_id,
            pipeline_id=pipeline.id,
            first_name="Dana",
            last_name="Active",
            email=f"dana-{org_id[:8]}@example.com",
            created_at=datetime(2026, 1, 1, 2, 0, tzinfo=timezone.utc),
        )
    )
    await db_session.flush()
    db_session.expire_all()

    report = await ReportsService(db_session).generate_report(
        org_id,
        "pipeline_overview",
        start_date=date(2025, 12, 1),
        end_date=date(2025, 12, 31),
    )

    assert [c["year"] for c in report["yearly_trends"]] == [2025]
    # The table's date is the department's too.
    assert report["prospects"][0]["applied_at"] == "2025-12-31"


@pytest.mark.unit
class TestReportCatalog:
    async def test_the_catalog_says_which_reports_follow_a_period(self):
        """Saved Reports offers a reporting period only where it changes
        anything; every report the page marks "Date Range" is one."""
        catalog = await ReportsService(None).get_available_reports()  # type: ignore[arg-type]
        dated = {
            r["id"] for r in catalog["available_reports"] if r.get("usesDateRange")
        }
        assert dated == {
            "training_summary",
            "event_attendance",
            "annual_training",
            "admin_hours",
            "event_requirements",
            "position_hours",
            "department_overview",
            "call_volume",
            "pipeline_overview",
        }


@pytest.mark.unit
class TestReportRequestBounds:
    def test_a_period_that_ends_before_it_starts_is_refused(self):
        backwards = {
            "report_type": "event_attendance",
            "start_date": "2026-03-01",
            "end_date": "2026-02-01",
        }
        with pytest.raises(ValidationError, match="end date cannot be before"):
            ReportRequest(**backwards)
        with pytest.raises(ValidationError, match="end date cannot be before"):
            ReportExportRequest(format="csv", **backwards)

    def test_a_one_day_or_open_ended_period_is_allowed(self):
        ReportRequest(
            report_type="x", start_date=date(2026, 3, 1), end_date=date(2026, 3, 1)
        )
        ReportRequest(report_type="x", start_date=date(2026, 3, 1))

    def test_a_saved_description_is_bounded(self):
        with pytest.raises(ValidationError):
            SavedReportCreate(name="n", report_type="x", description="d" * 2001)
        with pytest.raises(ValidationError):
            SavedReportUpdate(description="d" * 2001)


@pytest.mark.unit
def test_a_saved_reports_name_makes_a_usable_file_name():
    name = export_filename('Q1/Q2 "Board": roster', date(2026, 3, 1), "pdf")
    assert name == "q1_q2_board_roster_2026-03-01.pdf"
    assert export_filename("///", date(2026, 3, 1), "csv") == "report_2026-03-01.csv"
    assert (
        export_filename("Member Roster", date(2026, 3, 1), "csv")
        == "member_roster_2026-03-01.csv"
    )


class _Canvas:
    """Records footer text with where it starts and ends."""

    def __init__(self) -> None:
        self.font = (BODY_FONT, 7.5)
        self.spans: list[tuple[float, float, float, str]] = []

    def setFont(self, name: str, size: float) -> None:
        self.font = (name, size)

    def drawString(self, x: float, y: float, value: str) -> None:
        self.spans.append((y, x, x + stringWidth(value, *self.font), value))

    def drawRightString(self, x: float, y: float, value: str) -> None:
        self.spans.append((y, x - stringWidth(value, *self.font), x, value))

    def __getattr__(self, _name: str):
        return lambda *args, **kwargs: None


@pytest.mark.unit
def test_a_long_footer_never_runs_under_the_text_at_its_right():
    meta = pdf_report_kit.ReportMeta(
        "Quarterly Community Risk Reduction and Outreach Attendance " * 2,
        "Westmoreland Consolidated Volunteer Fire Department",
        "2026-11-09 10:00 EST",
        generated_by="Lieutenant Maximiliana Wolfeschlegelsteinhausen, "
        "Community Risk Reduction Coordinator",
        confidentiality=pdf_report_kit.CONFIDENTIAL_MEMBER_RECORDS,
    )
    canvas = _Canvas()

    pdf_report_kit._footer(meta, 120)(canvas, type("Doc", (), {"page": 100})())

    for y in {span[0] for span in canvas.spans}:
        left, right = sorted(s for s in canvas.spans if s[0] == y)
        assert left[2] < right[1], f"{left[3]!r} runs under {right[3]!r}"


@pytest.mark.integration
async def test_the_error_breakdown_adds_up_to_the_failed_check_ins(db_session):
    from types import SimpleNamespace

    from app.api.v1.endpoints.analytics import get_metrics

    org_id = await _org(db_session)
    await db_session.execute(
        text(
            "INSERT INTO analytics_events "
            "(id, organization_id, event_type, device_type, metadata) "
            "VALUES (:id, :org, 'check_in_failure', 'mobile', "
            '\'{"error_reason": "closed"}\')'
        ),
        [{"id": str(uuid.uuid4()), "org": org_id} for _ in range(503)],
    )

    metrics = await get_metrics(
        event_id=None,
        db=db_session,
        current_user=SimpleNamespace(organization_id=org_id),
    )

    assert metrics["failed_check_ins"] == 503
    assert metrics["error_breakdown"] == {"closed": 503}


@pytest.mark.integration
async def test_time_to_check_in_is_the_first_success_after_the_scan(db_session):
    """One scan is kept per member and event, so a member who checks in, out
    and in again has two successes to one scan. Only the first is the time it
    took to check in."""
    from types import SimpleNamespace

    from app.api.v1.endpoints.analytics import get_metrics

    org_id = await _org(db_session)
    user_id, event_id = str(uuid.uuid4()), str(uuid.uuid4())
    await db_session.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) VALUES "
            "(:id, :org, :un, 'A', 'B', :em, 'x', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": user_id[:8],
            "em": f"{user_id[:8]}@example.org",
        },
    )
    for kind, at in (
        ("qr_scan", "2026-03-01 18:00:00"),
        ("check_in_success", "2026-03-01 18:00:10"),
        ("check_in_success", "2026-03-01 20:00:00"),
    ):
        await db_session.execute(
            text(
                "INSERT INTO analytics_events "
                "(id, organization_id, event_type, event_id, user_id, created_at) "
                "VALUES (:id, :org, :kind, :ev, :uid, :at)"
            ),
            {
                "id": str(uuid.uuid4()),
                "org": org_id,
                "kind": kind,
                "ev": event_id,
                "uid": user_id,
                "at": at,
            },
        )

    metrics = await get_metrics(
        event_id=None,
        db=db_session,
        current_user=SimpleNamespace(organization_id=org_id),
    )

    assert metrics["avg_time_to_check_in"] == 10.0
