"""Two rosters picking the same recorded time at the same moment.

One entry answers one imported sign-up. Rosters from two systems, or a roster
and the hours that settle another, are different rows, so nothing they lock on
their own keeps them apart: each read the entry as free and both took it. They
hold one lock per department, and what is taken is read as it stands once the
lock is held, not from the snapshot the transaction opened before it waited.

REAL, independently committing sessions; see the retake race tests.
"""

import asyncio
import contextlib
import inspect
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi import BackgroundTasks
from sqlalchemy import delete, select, text, update

from app.api.v1.endpoints.event_requests import schedule_request
from app.api.v1.endpoints.training import update_record, void_record
from app.core.database import database_manager
from app.models.admin_hours import (
    AdminHoursCategory,
    AdminHoursEntry,
    AdminHoursEntryMethod,
    AdminHoursEntryStatus,
)
from app.models.historical_import import (
    HistoricalImport,
    ImportedRecordKind,
    ImportedSignupReview,
    ImportedSourceRecord,
)
from app.models.training import (
    Shift,
    ShiftAttendance,
    TrainingRecord,
    TrainingStatus,
    TrainingType,
)
from app.schemas.training import TrainingRecordUpdate
from app.services.admin_hours_service import AdminHoursService
from app.services.event_service import EventService
from app.services.external_shift_hours_service import ExternalShiftHoursService
from app.services.historical_import_service import HistoricalImportService
from app.services.historical_staffing_commit import HistoricalStaffingCommitService
from app.services.imported_signup_service import PAIRED_HOURS, ImportedSignupService
from app.services.scheduling_service import SchedulingService
from app.services.shift_history_import_service import ShiftHistoryImportService
from app.services.training_session_service import TrainingSessionService
from app.services.training_submission_service import TrainingSubmissionService
from app.utils.org_locks import SIGNUP_MATCHING, lock_organization_scope
from tests.audit_cleanup import discard_committed_audit_rows
from tests.test_apparatus_files import _org, _user

pytestmark = pytest.mark.integration

START = datetime(2016, 5, 7, 14, tzinfo=timezone.utc)
END = START + timedelta(hours=3)


def _import(org_id, source):
    return HistoricalImport(
        organization_id=org_id,
        source_filename="roster.csv",
        source_system=source,
        timezone="UTC",
        headers=[],
        column_mapping={},
        hour_columns={},
        call_columns={},
        row_count=0,
    )


def _review(ids, source, **more):
    return ImportedSignupReview(
        organization_id=ids["org"],
        source_system=source,
        seat_key="staff-seat:1",
        kind="shift",
        user_id=ids["user"],
        activity="Day Staff",
        title="Rider",
        starts_at=START,
        ends_at=END,
        **more,
    )


@pytest.fixture
async def department(_initialize_database):
    """A member with three hours of office time and two imports, committed."""
    setup = database_manager.session_factory()
    try:
        org = await _org(setup)
        member = await _user(setup, org)
        category = AdminHoursCategory(
            organization_id=org.id, name="Office", is_active=True
        )
        setup.add(category)
        await setup.flush()
        entry = AdminHoursEntry(
            organization_id=org.id,
            user_id=member.id,
            category_id=category.id,
            clock_in_at=START,
            clock_out_at=END,
            duration_minutes=180,
            entry_method=AdminHoursEntryMethod.IMPORT,
            status=AdminHoursEntryStatus.APPROVED,
        )
        first, second = _import(org.id, "First DB"), _import(org.id, "Second DB")
        setup.add_all([entry, first, second])
        await setup.commit()
        ids = {
            "org": str(org.id),
            "user": str(member.id),
            "entry": str(entry.id),
            "first": str(first.id),
            "second": str(second.id),
        }
    finally:
        await setup.close()
    try:
        yield ids
    finally:
        await discard_committed_audit_rows("user_id = :user", {"user": ids["user"]})
        cleanup = database_manager.session_factory()
        try:
            for table in (
                "imported_signup_reviews",
                "training_records",
                "shifts",
                "imported_source_records",
                "historical_imports",
                "admin_hours_entries",
                "admin_hours_categories",
                "organization_locks",
            ):
                await cleanup.execute(
                    text(f"DELETE FROM {table} WHERE organization_id = :org"),
                    {"org": ids["org"]},
                )
            for statement in (
                "DELETE FROM user_positions WHERE user_id = :user",
                "DELETE FROM users WHERE organization_id = :org",
                "DELETE FROM positions WHERE organization_id = :org",
                "DELETE FROM organizations WHERE id = :org",
            ):
                await cleanup.execute(
                    text(statement), {"org": ids["org"], "user": ids["user"]}
                )
            await cleanup.commit()
        finally:
            await cleanup.close()


async def test_time_taken_while_waiting_answers_nothing_else(department):
    ids = department
    holder = database_manager.session_factory()
    waiter = database_manager.session_factory()
    try:
        holder.add(_review(ids, "First DB"))
        await holder.commit()
        # The waiting recheck's snapshot opens while the entry is still free.
        assert await waiter.scalar(select(ImportedSignupReview.status)) == "open"

        await lock_organization_scope(holder, ids["org"], SIGNUP_MATCHING)
        rechecking = asyncio.create_task(
            ImportedSignupService(waiter).recheck_records(
                ids["org"], {ids["entry"]: ids["user"]}
            )
        )
        await asyncio.sleep(0.5)
        assert not rechecking.done()
        holder.add(
            _review(
                ids,
                "Second DB",
                status="matched",
                matched_kind=ImportedRecordKind.ADMIN_HOURS_ENTRY.value,
                matched_record_id=ids["entry"],
            )
        )
        await holder.commit()

        assert await rechecking == 0
    finally:
        await waiter.rollback()
        await waiter.close()
        await holder.close()


async def _reject(db, ids):
    await db.execute(
        update(AdminHoursEntry)
        .where(AdminHoursEntry.id == ids["entry"])
        .values(status=AdminHoursEntryStatus.REJECTED)
    )


async def test_time_rejected_while_waiting_answers_nothing(department):
    ids = department
    holder = database_manager.session_factory()
    waiter = database_manager.session_factory()
    try:
        holder.add(_review(ids, "First DB"))
        await holder.commit()
        # The waiting recheck's snapshot opens while the entry still counts.
        assert await waiter.scalar(select(ImportedSignupReview.status)) == "open"

        await lock_organization_scope(holder, ids["org"], SIGNUP_MATCHING)
        rechecking = asyncio.create_task(
            ImportedSignupService(waiter).recheck_records(
                ids["org"], {ids["entry"]: ids["user"]}
            )
        )
        await asyncio.sleep(0.5)
        assert not rechecking.done()
        await _reject(holder, ids)
        await holder.commit()

        assert await rechecking == 0
    finally:
        await waiter.rollback()
        await waiter.close()
        await holder.close()


async def test_an_edit_that_keeps_the_time_does_not_hide_it(department):
    """Somebody saving a note holds the entry and never weighs sign-ups, so a
    match that passed the entry over would leave the sign-up open for good."""
    ids = department
    editing = database_manager.session_factory()
    matching = database_manager.session_factory()
    try:
        matching.add(_review(ids, "First DB"))
        await matching.commit()
        await editing.execute(
            update(AdminHoursEntry)
            .where(AdminHoursEntry.id == ids["entry"])
            .values(description="Filed the reports")
        )
        rechecking = asyncio.create_task(
            ImportedSignupService(matching).recheck_records(
                ids["org"], {ids["entry"]: ids["user"]}
            )
        )
        await asyncio.sleep(0.5)
        await editing.commit()

        assert await rechecking == 1
    finally:
        await editing.rollback()
        await matching.rollback()
        await matching.close()
        await editing.close()


async def test_a_roster_does_not_pair_shift_hours_removed_while_it_waited(
    department,
):
    ids = department
    holder = database_manager.session_factory()
    waiter = database_manager.session_factory()
    try:
        shift = Shift(
            organization_id=ids["org"],
            shift_date=START.date(),
            start_time=START,
            end_time=END,
        )
        holder.add(shift)
        await holder.flush()
        holder.add(
            ShiftAttendance(
                shift_id=shift.id,
                user_id=ids["user"],
                checked_in_at=START,
                checked_out_at=END,
            )
        )
        await holder.commit()
        service = HistoricalStaffingCommitService(waiter)
        assert len(await service._hours_entries(ids["org"], START, END)) == 1

        await holder.execute(
            delete(ShiftAttendance).where(ShiftAttendance.user_id == ids["user"])
        )
        await holder.commit()
        await service.signups.lock_matching(ids["org"])

        assert await service._hours_entries(ids["org"], START, END) == []
    finally:
        await waiter.rollback()
        await waiter.close()
        await holder.close()


async def test_a_second_import_waits_and_sees_what_the_first_paired(department):
    ids = department
    holder = database_manager.session_factory()
    waiter = database_manager.session_factory()
    try:
        await waiter.execute(select(HistoricalImport.results))
        first = await HistoricalImportService(holder).get(
            ids["org"], ids["first"], for_update=True
        )
        locking = asyncio.create_task(
            HistoricalImportService(waiter).get(
                ids["org"], ids["second"], for_update=True
            )
        )
        await asyncio.sleep(0.5)
        assert not locking.done()
        first.results = {"staffing": {PAIRED_HOURS: {"hours-1": "staff-seat:1"}}}
        holder.add_all(
            [
                ImportedSourceRecord(
                    organization_id=ids["org"],
                    source_system="First DB",
                    source_id="staff-seat:1",
                    historical_import_id=ids["first"],
                    record_kind=ImportedRecordKind.SHIFT_ASSIGNMENT.value,
                    record_id="seat-1",
                ),
                _review(ids, "First DB", status="recorded", created_time_id="time-1"),
            ]
        )
        await holder.commit()
        await locking

        signups = ImportedSignupService(waiter)
        await signups.lock_matching(ids["org"])
        seat = ("First DB", "staff-seat:1")
        assert await signups.paired_by_rosters(ids["org"]) == {"hours-1": seat}
        assert await signups.recorded_by_officers(ids["org"]) == {"time-1": seat}
    finally:
        await waiter.rollback()
        await waiter.close()
        await holder.close()


@pytest.mark.parametrize(
    ("service", "write"),
    [
        (SchedulingService, "add_attendance"),
        (SchedulingService, "update_attendance"),
        (SchedulingService, "remove_attendance"),
        (SchedulingService, "finalize_shift"),
        (SchedulingService, "save_closeout_attendance"),
        (EventService, "update_event"),
        (EventService, "update_future_events"),
        (EventService, "cancel_event"),
        (EventService, "postpone_event"),
        (EventService, "cancel_series"),
        (EventService, "delete_event"),
        (EventService, "delete_event_series"),
        (EventService, "remove_attendee"),
        (EventService, "finalize_event_attendance_detailed"),
        (TrainingSessionService, "submit_training_approval"),
        (ShiftHistoryImportService, "commit"),
        (TrainingSubmissionService, "review_submission"),
        (TrainingSubmissionService, "reverse_approval"),
        (ExternalShiftHoursService, "update_own"),
        (ExternalShiftHoursService, "delete_own"),
        (ExternalShiftHoursService, "reject"),
        (ExternalShiftHoursService, "approve"),
        (ExternalShiftHoursService, "restore"),
        (AdminHoursService, "approve_or_reject"),
        (AdminHoursService, "bulk_approve"),
    ],
)
async def test_a_write_waits_before_it_holds_the_shift_or_event(
    department, service, write
):
    """Settling a sign-up holds the matching lock and then takes the shift or
    event. A write that held that row first and then weighed sign-ups again
    would deadlock with it, so each asks for the matching lock before it reads
    anything it locks."""
    method = getattr(service, write)
    holder = database_manager.session_factory()
    waiter = database_manager.session_factory()
    asked = []
    execute = waiter.execute

    async def watched(statement, *args, **kwargs):
        asked.append(str(statement))
        return await execute(statement, *args, **kwargs)

    waiter.execute = watched
    try:
        await lock_organization_scope(holder, department["org"], SIGNUP_MATCHING)
        wanted = {
            name: MagicMock()
            for name, p in inspect.signature(method).parameters.items()
            if p.default is p.empty and name != "self"
        }
        wanted["organization_id"] = department["org"]
        writing = asyncio.create_task(method(service(waiter), **wanted))
        await asyncio.sleep(0.3)
        assert not writing.done()
        assert "organization_locks" in asked[-1]
        assert not any("FOR UPDATE" in s for s in asked[:-1])
        writing.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await writing
    finally:
        await holder.rollback()
        await waiter.close()
        await holder.close()


@pytest.mark.parametrize("change", ["corrected", "voided"])
async def test_a_training_record_is_free_while_its_change_waits(department, change):
    """Finalizing an event holds the matching lock and then takes the records
    it credits, so an officer's change to one must not hold it while waiting."""
    ids = department
    holder = database_manager.session_factory()
    waiter = database_manager.session_factory()
    try:
        record = TrainingRecord(
            organization_id=ids["org"],
            user_id=ids["user"],
            course_name="Pump Operations",
            training_type=TrainingType.CONTINUING_EDUCATION,
            completion_date=START.date(),
            hours_completed=3,
            status=TrainingStatus.COMPLETED,
        )
        holder.add(record)
        reviewer = await _user(holder, SimpleNamespace(id=ids["org"]))
        await holder.commit()
        record_id = record.id
        officer = SimpleNamespace(
            id=reviewer.id, organization_id=ids["org"], username="officer"
        )
        await lock_organization_scope(holder, ids["org"], SIGNUP_MATCHING)
        if change == "corrected":
            changing = update_record(
                record_id,
                TrainingRecordUpdate(hours_completed=2),
                BackgroundTasks(),
                reason=None,
                db=waiter,
                current_user=officer,
            )
        else:
            changing = void_record(
                record_id,
                BackgroundTasks(),
                reason="Wrong member",
                db=waiter,
                current_user=officer,
            )
        task = asyncio.create_task(changing)
        await asyncio.sleep(0.5)
        assert not task.done()

        held = await holder.scalar(
            select(TrainingRecord.id)
            .where(TrainingRecord.id == record_id)
            .with_for_update(nowait=True)
        )

        assert held == record_id
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task
    finally:
        await holder.rollback()
        await waiter.close()
        await holder.close()


def test_rescheduling_a_request_takes_the_matching_lock_before_the_room():
    """``update_event`` takes the two in that order, and the endpoint checks
    the room before calling it."""
    source = inspect.getsource(schedule_request)
    assert source.index("SIGNUP_MATCHING") < source.index("check_overlapping_events(")
