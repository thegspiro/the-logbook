"""Reports (app-review B16 pass 6).

- The annual training report leaves deleted members out, counts hours from
  completed records only, and counts approved shift reports only.
- The training summary counts completed hours only.
- The inventory report reads ready shelf stock, does not turn an empty shelf
  into one unit, and leaves retired items out.
- The roster's join date is the member's hire date where there is one.
- A filter of the wrong shape is ignored instead of raising.
"""

import uuid
from csv import DictReader
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy import text

from app.api.v1.endpoints.dashboard import get_admin_summary
from app.api.v1.endpoints.events import get_analytics_summary
from app.models.event import Event, EventType
from app.models.inventory import (
    CheckOutRecord,
    InventoryCategory,
    InventoryItem,
    InventoryLot,
    InventoryLotRecall,
    ItemStatus,
    ItemType,
    TrackingType,
)
from app.models.training import (
    ShiftCompletionReport,
    TrainingRecord,
    TrainingStatus,
    TrainingType,
)
from app.services.inventory_service import InventoryService
from app.services.report_export import render_report_csv
from app.services.report_tables import build_export_table
from app.services.reports_service import ReportsService

pytestmark = pytest.mark.integration


async def _org(db):
    org_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Pass6 Reports', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"rpt6-{org_id[:8]}"},
    )
    return org_id


async def _member(db, org_id, first, deleted=False, hire=None, status="active"):
    uid = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, last_name, "
            "email, password_hash, status, deleted_at, hire_date, created_at) VALUES "
            "(:id, :org, :un, :f, 'M', :em, 'x', :status, :del, :hire, :ca)"
        ),
        {
            "id": uid,
            "org": org_id,
            "un": f"u-{uid[:8]}",
            "f": first,
            "em": f"{uid[:8]}@example.com",
            "status": status,
            "del": datetime(2026, 3, 1, tzinfo=timezone.utc) if deleted else None,
            "hire": hire,
            "ca": datetime(2026, 1, 15, tzinfo=timezone.utc),
        },
    )
    return uid


def _record(org, uid, status, hours):
    return TrainingRecord(
        organization_id=org,
        user_id=uid,
        course_name="Drill",
        training_type=TrainingType.CONTINUING_EDUCATION,
        status=status,
        completion_date=date(2026, 5, 9),
        hours_completed=hours,
    )


def _shift(org, uid, day, hours, calls, review_status):
    return ShiftCompletionReport(
        organization_id=org,
        shift_date=date(2026, 5, day),
        trainee_id=uid,
        hours_on_shift=hours,
        calls_responded=calls,
        review_status=review_status,
    )


class TestAnnualTraining:
    async def test_counts_completed_training_and_approved_shifts_of_current_members(
        self, db_session
    ):
        org = await _org(db_session)
        current = await _member(db_session, org, "Current")
        await _member(db_session, org, "Departed", deleted=True)
        db_session.add_all(
            [
                _record(org, current, TrainingStatus.COMPLETED, 4.0),
                _record(org, current, TrainingStatus.FAILED, 8.0),
                _record(org, current, TrainingStatus.CANCELLED, 2.0),
                _shift(org, current, 9, 12.0, 3, "draft"),
                _shift(org, current, 10, 12.0, 2, "flagged"),
                _shift(org, current, 11, 10.0, 4, "approved"),
            ]
        )
        await db_session.flush()

        report = await ReportsService(db_session).generate_report(
            org, "annual_training", filters={"year": 2026}
        )

        assert [e["member_name"] for e in report["entries"]] == ["Current M"]
        assert report["summary"]["total_members"] == 1
        entry = report["entries"][0]
        assert entry["training_hours"] == 4.0
        assert entry["shift_hours"] == 10.0
        assert entry["shifts_completed"] == 1
        assert entry["calls_responded"] == 4

    async def test_training_by_type_counts_the_completions_beside_it(self, db_session):
        org = await _org(db_session)
        current = await _member(db_session, org, "Current")
        departed = await _member(db_session, org, "Departed", deleted=True)
        db_session.add_all(
            [
                _record(org, current, TrainingStatus.COMPLETED, 4.0),
                _record(org, current, TrainingStatus.FAILED, 8.0),
                _record(org, departed, TrainingStatus.COMPLETED, 2.0),
            ]
        )
        await db_session.flush()

        report = await ReportsService(db_session).generate_report(
            org, "annual_training", filters={"year": 2026}
        )

        summary = report["summary"]
        assert summary["training_by_type"] == {"continuing_education": 1}
        assert sum(summary["training_by_type"].values()) == summary["total_completions"]


class TestTrainingSummary:
    async def test_counts_completed_hours_only(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org, "Pat")
        db_session.add_all(
            [
                _record(org, member, TrainingStatus.COMPLETED, 4.0),
                _record(org, member, TrainingStatus.FAILED, 8.0),
            ]
        )
        await db_session.flush()

        report = await ReportsService(db_session).generate_report(
            org, "training_summary", date(2026, 1, 1), date(2026, 12, 31)
        )

        (entry,) = report["entries"]
        assert entry["total_hours"] == 4.0

    async def test_a_courses_hours_are_its_completed_hours_too(self, db_session):
        """The course table sits beside the member table on one report.

        RPT2-38 limited a member's hours to completed records and left the
        course's Total Hours adding every record, so the two columns of the
        same report disagreed: 4 hours for the member, 14 for the course.
        """
        org = await _org(db_session)
        member = await _member(db_session, org, "Pat")
        db_session.add_all(
            [
                _record(org, member, TrainingStatus.COMPLETED, 4.0),
                _record(org, member, TrainingStatus.FAILED, 8.0),
                _record(org, member, TrainingStatus.SCHEDULED, 2.0),
            ]
        )
        await db_session.flush()

        report = await ReportsService(db_session).generate_report(
            org, "training_summary", date(2026, 1, 1), date(2026, 12, 31)
        )

        (course,) = report["course_breakdown"]
        assert course["total"] == 3
        assert course["completed"] == 1
        assert course["total_hours"] == 4.0

    async def test_a_courses_hours_count_the_same_members_as_the_member_table(
        self, db_session
    ):
        """A departed member's record is out of the member table, so the
        course table beside it leaves it out too."""
        org = await _org(db_session)
        member = await _member(db_session, org, "Pat")
        departed = await _member(db_session, org, "Lee", deleted=True)
        db_session.add_all(
            [
                _record(org, member, TrainingStatus.COMPLETED, 4.0),
                _record(org, departed, TrainingStatus.COMPLETED, 6.0),
            ]
        )
        await db_session.flush()

        report = await ReportsService(db_session).generate_report(
            org, "training_summary", date(2026, 1, 1), date(2026, 12, 31)
        )

        (course,) = report["course_breakdown"]
        assert course["total"] == 1
        assert course["completed"] == 1
        assert course["total_hours"] == sum(e["total_hours"] for e in report["entries"])


def _event(org, start, **status):
    return Event(
        organization_id=org,
        title="Drill",
        event_type=EventType.TRAINING,
        start_datetime=start,
        end_datetime=start + timedelta(hours=1),
        **status,
    )


async def test_attendance_trends_uses_department_day_across_dst(db_session):
    org = await _org(db_session)
    await db_session.execute(
        text("UPDATE organizations SET timezone = 'America/New_York' WHERE id = :id"),
        {"id": org},
    )
    local_day = date(2026, 3, 8)
    db_session.add_all(
        [
            _event(org, datetime(2026, 3, 8, 4, 59, tzinfo=timezone.utc)),
            _event(org, datetime(2026, 3, 8, 5, tzinfo=timezone.utc)),
            _event(org, datetime(2026, 3, 9, 3, 59, tzinfo=timezone.utc)),
            _event(org, datetime(2026, 3, 9, 4, tzinfo=timezone.utc)),
        ]
    )
    await db_session.flush()

    trends = await get_analytics_summary(
        start_date=local_day,
        end_date=local_day,
        db=db_session,
        current_user=SimpleNamespace(organization_id=org),
    )
    report = await ReportsService(db_session).generate_report(
        org, "event_attendance", start_date=local_day, end_date=local_day
    )
    assert trends.total_events == report["total_events"] == 2
    assert sum(bucket.count for bucket in trends.monthly_event_counts) == 2


async def test_event_totals_exclude_drafts_and_cancellations(db_session):
    org = await _org(db_session)
    start = datetime.now(timezone.utc) + timedelta(days=1)
    db_session.add_all(
        [
            _event(org, start),
            _event(org, start, is_draft=True),
            _event(org, start, is_cancelled=True),
        ]
    )
    await db_session.flush()

    user = SimpleNamespace(
        id=await _member(db_session, org, "Chief"),
        organization_id=org,
        positions=[],
        rank=None,
    )
    trends = await get_analytics_summary(db=db_session, current_user=user)
    dashboard = await get_admin_summary(db=db_session, current_user=user)
    reports = ReportsService(db_session)
    period = {"start_date": start.date(), "end_date": start.date()}
    attendance = await reports.generate_report(org, "event_attendance", **period)
    department = await reports.generate_report(org, "department_overview", **period)

    assert (
        attendance["total_events"],
        trends.total_events,
        department["events"]["total_events"],
        dashboard.upcoming_events_count,
    ) == (1, 1, 1, 1)


class TestInventoryStatus:
    async def test_quantities_are_on_hand_and_retired_items_are_left_out(
        self, db_session
    ):
        org = await _org(db_session)
        category = InventoryCategory(
            organization_id=org,
            name="Gloves",
            item_type=list(ItemType)[0],
            low_stock_threshold=5,
        )
        db_session.add(category)
        await db_session.flush()
        db_session.add_all(
            [
                # 10 received, 4 issued: issuing lowered quantity to 6.
                InventoryItem(
                    organization_id=org,
                    category_id=category.id,
                    name="Gloves M",
                    tracking_type=TrackingType.POOL,
                    quantity=6,
                    quantity_issued=4,
                ),
                InventoryItem(
                    organization_id=org,
                    category_id=category.id,
                    name="Gloves L",
                    tracking_type=TrackingType.POOL,
                    quantity=0,
                    quantity_issued=10,
                ),
                InventoryItem(
                    organization_id=org,
                    category_id=category.id,
                    name="Old retired",
                    tracking_type=TrackingType.POOL,
                    quantity=3,
                    active=False,
                ),
            ]
        )
        await db_session.flush()

        report = await ReportsService(db_session).generate_report(
            org, "inventory_status"
        )

        rows = {e["name"]: e for e in report["entries"]}
        assert set(rows) == {"Gloves M", "Gloves L"}
        assert rows["Gloves M"]["available_quantity"] == 6
        assert rows["Gloves M"]["total_quantity"] == 10
        assert rows["Gloves L"]["available_quantity"] == 0
        assert rows["Gloves L"]["total_quantity"] == 10

    async def test_report_and_csv_use_ready_stock_and_category_thresholds(
        self, db_session
    ):
        org = await _org(db_session)
        other_org = await _org(db_session)
        stocked = InventoryCategory(
            organization_id=org,
            name="Gloves",
            item_type=ItemType.CONSUMABLE,
            low_stock_threshold=5,
        )
        at_threshold = InventoryCategory(
            organization_id=org,
            name="Gauze",
            item_type=ItemType.CONSUMABLE,
            low_stock_threshold=5,
        )
        db_session.add_all([stocked, at_threshold])
        await db_session.flush()

        def item(name, category_id, quantity, issued=0, org_id=org):
            return InventoryItem(
                organization_id=org_id,
                category_id=category_id,
                name=name,
                tracking_type=TrackingType.POOL,
                quantity=quantity,
                quantity_issued=issued,
            )

        column = item("Column stock", stocked.id, 3, 2)
        lot_backed = item("Lot stock", stocked.id, 0)
        mixed = item("Mixed lots", at_threshold.id, 0, 3)
        unusable = item("Unusable lots", at_threshold.id, 99, 2)
        foreign = item("Other department", None, 50, org_id=other_org)
        db_session.add_all([column, lot_backed, mixed, unusable, foreign])
        await db_session.flush()

        today = datetime.now(timezone.utc).date()

        def lot(stock_item, number, quantity, expiry=None):
            return InventoryLot(
                organization_id=stock_item.organization_id,
                inventory_item_id=stock_item.id,
                lot_number=number,
                quantity=quantity,
                expiration_date=expiry,
            )

        db_session.add_all(
            [
                lot(lot_backed, "ready", 4),
                lot(mixed, "ready", 5, today + timedelta(days=10)),
                lot(mixed, "expired", 20, today - timedelta(days=10)),
                lot(mixed, " RECALLED ", 30),
                lot(unusable, "expired", 20, today - timedelta(days=10)),
                lot(unusable, "recalled", 30),
                lot(foreign, "ready", 50),
                *[
                    InventoryLotRecall(
                        organization_id=org,
                        inventory_item_id=stock_item.id,
                        lot_number="Recalled",
                        lot_number_key="recalled",
                    )
                    for stock_item in (mixed, unusable)
                ],
            ]
        )
        await db_session.flush()

        report = await ReportsService(db_session).generate_report(
            org, "inventory_status"
        )
        inventory_low = await InventoryService(db_session).get_low_stock_items(org)

        expected = {
            "Column stock": (5, 2, 3, False),
            "Lot stock": (4, 0, 4, False),
            "Mixed lots": (8, 3, 5, True),
            "Unusable lots": (2, 2, 0, True),
        }
        assert {
            row["name"]: (
                row["total_quantity"],
                row["assigned_quantity"],
                row["available_quantity"],
                row["is_low_stock"],
            )
            for row in report["entries"]
        } == expected
        assert report["total_items"] == 4
        assert report["low_stock_count"] == 2
        assert (
            {r["category_name"] for r in report["entries"] if r["is_low_stock"]}
            == {r["category_name"] for r in inventory_low}
            == {"Gauze"}
        )

        csv_bytes = render_report_csv(build_export_table("inventory_status", report))
        assert {
            row["Item"]: (
                row["Total Qty"],
                row["Assigned"],
                row["Available"],
                row["Low Stock"],
            )
            for row in DictReader(csv_bytes.decode("utf-8-sig").splitlines())
        } == {
            name: (str(total), str(issued), str(available), str(low).lower())
            for name, (total, issued, available, low) in expected.items()
        }

    async def test_switching_to_apparatus_only_hides_retained_lots(self, db_session):
        org = await _org(db_session)
        category = InventoryCategory(
            organization_id=org,
            name="Medical supplies",
            item_type=ItemType.MEDICAL,
            low_stock_threshold=5,
        )
        db_session.add(category)
        await db_session.flush()
        supply = InventoryItem(
            organization_id=org,
            category_id=category.id,
            name="Gauze",
            tracking_type=TrackingType.POOL,
            quantity=0,
            quantity_issued=2,
        )
        db_session.add(supply)
        await db_session.flush()
        shelf_lot = InventoryLot(
            organization_id=org, inventory_item_id=supply.id, quantity=12
        )
        db_session.add(shelf_lot)
        await db_session.flush()

        reports = ReportsService(db_session)
        before = await reports.generate_report(org, "inventory_status")
        assert before["entries"][0]["available_quantity"] == 12

        inventory = InventoryService(db_session)
        updated, error = await inventory.update_item(
            uuid.UUID(supply.id),
            org,
            {"apparatus_only": True},
            required_item_types=[ItemType.MEDICAL],
        )
        assert error is None
        assert updated is not None
        assert updated.apparatus_only is True
        await db_session.refresh(shelf_lot)
        assert shelf_lot.quantity == 12

        breakdown = await inventory.stock_breakdown(org, [supply])
        assert breakdown[supply.id]["shelf"] == 0

        report = await reports.generate_report(org, "inventory_status")
        (row,) = report["entries"]
        assert row["available_quantity"] == breakdown[supply.id]["shelf"]
        assert row["assigned_quantity"] == row["total_quantity"] == 2
        assert row["is_low_stock"] is True
        assert report["low_stock_count"] == 1

        csv_bytes = render_report_csv(build_export_table("inventory_status", report))
        (csv_row,) = DictReader(csv_bytes.decode("utf-8-sig").splitlines())
        assert (csv_row["Available"], csv_row["Total Qty"], csv_row["Low Stock"]) == (
            "0",
            "2",
            "true",
        )

    async def test_a_filter_of_the_wrong_shape_is_ignored(self, db_session):
        org = await _org(db_session)

        report = await ReportsService(db_session).generate_report(
            org, "inventory_status", filters={"item_type": ["uniform"]}
        )

        assert report["total_items"] == 0

    async def test_individual_assignment_matches_the_assigned_summary(self, db_session):
        org = await _org(db_session)
        uid = await _member(db_session, org, "Member")
        db_session.add(
            InventoryItem(
                organization_id=org,
                name="Radio",
                tracking_type=TrackingType.INDIVIDUAL,
                status=ItemStatus.ASSIGNED,
                assigned_to_user_id=uid,
                quantity=1,
                quantity_issued=0,
            )
        )
        await db_session.flush()

        report = await ReportsService(db_session).generate_report(
            org, "inventory_status"
        )
        (row,) = report["entries"]
        assert report["assigned_count"] == row["assigned_quantity"] == 1
        assert row["available_quantity"] == 0
        assert row["total_quantity"] == 1

    async def test_threshold_equality_and_pool_on_hand_valuation(self, db_session):
        org = await _org(db_session)
        category = InventoryCategory(
            organization_id=org,
            name="Gloves",
            item_type=ItemType.CONSUMABLE,
            low_stock_threshold=5,
        )
        db_session.add(category)
        await db_session.flush()
        db_session.add(
            InventoryItem(
                organization_id=org,
                category_id=category.id,
                name="Gloves",
                tracking_type=TrackingType.POOL,
                quantity=5,
                quantity_issued=2,
                current_value=35,
            )
        )
        await db_session.flush()

        report = await ReportsService(db_session).generate_report(
            org, "inventory_status"
        )
        assert (report["low_stock_count"], report["total_value"]) == (1, 175)
        assert report["entries"][0]["is_low_stock"] is True
        summary = await InventoryService(db_session).get_inventory_summary(org)
        assert summary["total_value"] == report["total_value"]

    async def test_lot_stock_drives_availability_and_valuation(self, db_session):
        org = await _org(db_session)
        item = InventoryItem(
            organization_id=org,
            name="Lot-stocked gloves",
            tracking_type=TrackingType.POOL,
            quantity=2,
            quantity_issued=1,
            current_value=10,
        )
        db_session.add(item)
        await db_session.flush()
        inventory = InventoryService(db_session)
        await inventory.add_lot(item.id, org, {"quantity": 4})
        await inventory.add_lot(
            item.id, org, {"quantity": 9, "expiration_date": date(2000, 1, 1)}
        )

        assert item.quantity == 0
        report = await ReportsService(db_session).generate_report(
            org, "inventory_status"
        )
        row = report["entries"][0]
        assert row["is_low_stock"] is False
        assert row["available_quantity"] == 6
        assert row["assigned_quantity"] == 1
        assert row["total_quantity"] == 7
        assert report["total_value"] == 60
        summary = await inventory.get_inventory_summary(org)
        assert summary["total_items"] == row["available_quantity"]
        assert summary["total_value"] == report["total_value"]


async def test_member_summary_uses_live_overdue_state(db_session):
    org = await _org(db_session)
    uid = await _member(db_session, org, "Member")
    now = datetime.now(timezone.utc)
    records = []
    for index, (due, stored, returned) in enumerate(
        [
            (now - timedelta(days=1), False, False),
            (now - timedelta(days=2), False, False),
            (now + timedelta(days=1), True, False),
            (None, True, False),
            (now - timedelta(days=1), True, True),
        ]
    ):
        item = InventoryItem(organization_id=org, name=f"Loan {index}")
        db_session.add(item)
        await db_session.flush()
        records.append(
            CheckOutRecord(
                organization_id=org,
                user_id=uid,
                item_id=item.id,
                expected_return_at=due,
                is_overdue=stored,
                is_returned=returned,
            )
        )
    db_session.add_all(records)
    await db_session.flush()

    service = InventoryService(db_session)
    (member,) = await service.get_members_inventory_summary(org)
    assert (
        member["overdue_count"]
        == sum(
            service.checkout_is_overdue(record)
            for record in records
            if not record.is_returned
        )
        == 3
    )


class TestRoster:
    async def test_joined_is_the_hire_date(self, db_session):
        org = await _org(db_session)
        await _member(db_session, org, "Veteran", hire=date(2004, 3, 1))

        report = await ReportsService(db_session).generate_report(org, "member_roster")

        assert [m["joined_date"] for m in report["members"]] == ["2004-03-01"]

    async def test_active_filter_matches_the_active_tally(self, db_session):
        org = await _org(db_session)
        active = await _member(db_session, org, "Active")
        probationary = await _member(
            db_session, org, "Probationary", status="probationary"
        )
        await _member(db_session, org, "Suspended", status="suspended")
        reports = ReportsService(db_session)

        unfiltered = await reports.generate_report(org, "member_roster")
        filtered = await reports.generate_report(
            org, "member_roster", filters={"status": "active"}
        )

        assert filtered["total_members"] == unfiltered["active_members"] == 2
        assert {member["id"] for member in filtered["members"]} == {
            active,
            probationary,
        }


class TestPipelineFilter:
    async def test_a_pipeline_id_of_the_wrong_shape_is_ignored(self, db_session):
        org = await _org(db_session)

        report = await ReportsService(db_session).generate_report(
            org, "pipeline_overview", filters={"pipeline_id": {"a": 1}}
        )

        assert report["report_type"] == "pipeline_overview"


class TestCallVolume:
    async def test_counts_calls_from_approved_reports_only(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org, "Current")
        db_session.add_all(
            [
                _shift(org, member, 9, 12.0, 3, "draft"),
                _shift(org, member, 10, 12.0, 2, "flagged"),
                _shift(org, member, 11, 12.0, 5, "pending_review"),
                _shift(org, member, 12, 10.0, 4, "approved"),
            ]
        )
        await db_session.flush()

        report = await ReportsService(db_session).generate_report(
            org,
            "call_volume",
            start_date=date(2026, 5, 1),
            end_date=date(2026, 5, 31),
        )

        assert report["source"] == "shift_reports"
        assert report["summary"]["total_calls"] == 4
        assert [e["date"] for e in report["entries"]] == ["2026-05-12"]
