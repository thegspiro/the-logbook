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
from app.api.v1.endpoints.external_training import (
    update_course_mapping,
    update_user_mapping,
)
from app.api.v1.endpoints.training import update_record, void_record
from app.api.v1.endpoints.users import delete_user
from app.core.database import database_manager
from app.models.admin_hours import (
    AdminHoursCategory,
    AdminHoursEntry,
    AdminHoursEntryMethod,
    AdminHoursEntryStatus,
)
from app.models.event import Event, EventRSVP, EventType, RSVPStatus
from app.models.historical_import import (
    HistoricalImport,
    ImportedRecordKind,
    ImportedSignupReview,
    ImportedSourceRecord,
)
from app.models.training import (
    AssignmentStatus,
    ExternalCourseMapping,
    ExternalProviderType,
    ExternalTrainingProvider,
    ExternalTrainingSyncLog,
    ExternalUserMapping,
    Shift,
    ShiftAssignment,
    ShiftAttendance,
    SubmissionStatus,
    TrainingRecord,
    TrainingStatus,
    TrainingSubmission,
    TrainingType,
)
from app.models.user import User
from app.schemas.training import (
    ExternalCourseMappingUpdate,
    ExternalUserMappingUpdate,
    TrainingRecordUpdate,
)
from app.services.admin_hours_service import AdminHoursService
from app.services.event_service import EventService
from app.services.external_shift_hours_service import ExternalShiftHoursService
from app.services.external_training_service import ExternalTrainingSyncService
from app.services.historical_import_service import HistoricalImportService
from app.services.historical_staffing_commit import HistoricalStaffingCommitService
from app.services.imported_signup_service import PAIRED_HOURS, ImportedSignupService
from app.services.member_anonymization_service import MemberAnonymizationService
from app.services.scheduling_service import SchedulingService
from app.services.shift_history_import_service import ShiftHistoryImportService
from app.services.signup_review_service import SignupReviewService
from app.services.training_program_service import TrainingProgramService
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
                "event_rsvps",
                "events",
                "training_submissions",
                "training_records",
                "external_training_providers",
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


@pytest.mark.parametrize("change", ["sync", "upload", "member", "course"])
async def test_a_provider_change_holds_none_of_its_rows_while_it_waits(
    department, change
):
    """An import holds matching and then needs the provider row for the record
    it adds; a sync holds it and then updates the provider's mappings. So none
    of them may hold one of those rows and wait for matching."""
    ids = department
    holder = database_manager.session_factory()
    waiter = database_manager.session_factory()
    service = ExternalTrainingSyncService(waiter)
    try:
        provider = ExternalTrainingProvider(
            organization_id=ids["org"],
            name="Target Solutions",
            provider_type=ExternalProviderType.TARGET_SOLUTIONS,
        )
        holder.add(provider)
        await holder.flush()
        scope = {"organization_id": ids["org"], "provider_id": provider.id}
        member = ExternalUserMapping(external_user_id="77", **scope)
        course = ExternalCourseMapping(
            external_course_id="9", external_course_name="Pump Operations", **scope
        )
        holder.add_all([member, course])
        await holder.commit()
        rows = [
            (ExternalTrainingProvider, provider.id),
            (ExternalUserMapping, member.id),
            (ExternalCourseMapping, course.id),
        ]
        officer = SimpleNamespace(
            id=ids["user"], organization_id=ids["org"], username="officer"
        )
        theirs = await waiter.get(ExternalTrainingProvider, provider.id)

        await lock_organization_scope(holder, ids["org"], SIGNUP_MATCHING)
        if change == "sync":
            changing = service._stage_records(
                theirs,
                ExternalTrainingSyncLog(sync_type="incremental", **scope),
                [],
            )
            # Crediting what was staged is what asks for matching.
            changing = _then(
                changing,
                lambda: lock_organization_scope(waiter, ids["org"], SIGNUP_MATCHING),
            )
        elif change == "upload":
            changing = service.upload_target_solutions_report(
                theirs,
                "Employee ID,Email,Transcript ID,Course Name,Completion Date\n"
                "77,,1,Pump Operations,05/07/2016\n",
                ids["user"],
            )
        elif change == "member":
            changing = update_user_mapping(
                provider.id,
                member.id,
                ExternalUserMappingUpdate(internal_user_id=ids["user"]),
                db=waiter,
                current_user=officer,
            )
        else:
            changing = update_course_mapping(
                provider.id,
                course.id,
                ExternalCourseMappingUpdate(internal_course_id=None),
                db=waiter,
                current_user=officer,
            )
        task = asyncio.create_task(changing)
        await asyncio.sleep(0.5)
        assert not task.done()

        for model, row_id in rows:
            held = await holder.scalar(
                select(model.id)
                .where(model.id == row_id)
                .with_for_update(nowait=True, of=model)
            )
            assert held == row_id
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task
    finally:
        await service.close()
        await holder.rollback()
        await waiter.close()
        await holder.close()


async def _then(first, following):
    await first
    await following()


@pytest.mark.parametrize("meanwhile", ["corrected", "reversed"])
async def test_a_reversal_lets_go_of_the_record_until_it_holds_matching_again(
    department, monkeypatch, meanwhile
):
    """Taking back pipeline credit commits, which releases matching. Voiding
    the record before asking for it again deadlocked with an officer
    correcting that record, after the credit was already gone."""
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
        reviewer = await _user(holder, SimpleNamespace(id=ids["org"]))
        holder.add(record)
        await holder.flush()
        submission = TrainingSubmission(
            organization_id=ids["org"],
            submitted_by=ids["user"],
            course_name="Pump Operations",
            training_type=TrainingType.CONTINUING_EDUCATION,
            completion_date=START.date(),
            hours_completed=3,
            status=SubmissionStatus.APPROVED,
            training_record_id=record.id,
        )
        holder.add(submission)
        await holder.commit()
        record_id, submission_id = record.id, submission.id

        async def credit_taken_back(self, *, source_id, **_):
            await self.db.commit()
            if source_id == record_id:
                await lock_organization_scope(holder, ids["org"], SIGNUP_MATCHING)
            return 1

        monkeypatch.setattr(
            TrainingProgramService, "reverse_credits_for_source", credit_taken_back
        )
        task = asyncio.create_task(
            TrainingSubmissionService(waiter).reverse_approval(
                submission_id, reviewer.id, ids["org"]
            )
        )
        await asyncio.sleep(0.5)
        assert not task.done()
        held = await holder.scalar(
            select(TrainingRecord.id)
            .where(TrainingRecord.id == record_id)
            .with_for_update(nowait=True)
        )
        assert held == record_id

        if meanwhile == "corrected":
            await holder.execute(
                update(TrainingRecord)
                .where(TrainingRecord.id == record_id)
                .values(hours_completed=2)
            )
            await holder.commit()
            result = await task
            assert result.status == SubmissionStatus.PENDING_REVIEW
            voided = await holder.get(TrainingRecord, record_id, populate_existing=True)
            assert voided.status == TrainingStatus.CANCELLED
            assert voided.hours_completed == 2
        else:
            await holder.execute(
                update(TrainingSubmission)
                .where(TrainingSubmission.id == submission_id)
                .values(status=SubmissionStatus.PENDING_REVIEW)
            )
            await holder.commit()
            with pytest.raises(ValueError, match="changed by someone else"):
                await task
    finally:
        await waiter.rollback()
        await holder.rollback()
        await waiter.close()
        await holder.close()


async def test_an_approval_waits_for_the_member_before_it_holds_the_entry(department):
    """An edit locks the member and then the entry. The approval's match needs
    the member as well, so it takes the two in that order."""
    ids = department
    editing = database_manager.session_factory()
    approving = database_manager.session_factory()
    try:
        await editing.execute(
            update(AdminHoursEntry)
            .where(AdminHoursEntry.id == ids["entry"])
            .values(status=AdminHoursEntryStatus.PENDING)
        )
        officer = await _user(editing, SimpleNamespace(id=ids["org"]))
        editing.add(_review(ids, "First DB"))
        await editing.commit()
        await editing.execute(
            select(User.id).where(User.id == ids["user"]).with_for_update()
        )
        task = asyncio.create_task(
            AdminHoursService(approving).approve_or_reject(
                ids["entry"], ids["org"], officer.id, "approve"
            )
        )
        await asyncio.sleep(0.5)
        assert not task.done()

        held = await editing.scalar(
            select(AdminHoursEntry.id)
            .where(AdminHoursEntry.id == ids["entry"])
            .with_for_update(nowait=True)
        )

        assert held == ids["entry"]
        await editing.commit()
        approved = await task
        assert approved.status == AdminHoursEntryStatus.APPROVED
    finally:
        await approving.rollback()
        await editing.rollback()
        await approving.close()
        await editing.close()


@pytest.mark.parametrize("erasure", ["anonymized", "deleted"])
async def test_a_member_is_free_while_their_erasure_waits(department, erasure):
    """A match holds the member's sign-ups and then reads the member; an
    erasure goes on from the member to those sign-ups."""
    ids = department
    holder = database_manager.session_factory()
    waiter = database_manager.session_factory()
    try:
        await lock_organization_scope(holder, ids["org"], SIGNUP_MATCHING)
        if erasure == "anonymized":
            erasing = MemberAnonymizationService(waiter).get_user_for_anonymization(
                ids["user"], ids["org"]
            )
        else:
            officer = SimpleNamespace(id="someone-else", organization_id=ids["org"])
            erasing = delete_user(
                ids["user"],
                hard=True,
                db=waiter,
                current_user=officer,
                _stepup=officer,
                request=MagicMock(),
            )
        task = asyncio.create_task(erasing)
        await asyncio.sleep(0.5)
        assert not task.done()

        held = await holder.scalar(
            select(User.id)
            .where(User.id == ids["user"])
            .with_for_update(nowait=True, of=User)
        )

        assert held == ids["user"]
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task
    finally:
        await holder.rollback()
        await waiter.close()
        await holder.close()


async def test_a_preview_after_the_commit_only_reads(department):
    """The commit let go of matching, so locking what the preview reads could
    deadlock with the next roster and report a saved one as failed."""
    ids = department
    db = database_manager.session_factory()
    try:
        signups = ImportedSignupService(db)
        await signups.lock_matching(ids["org"])
        query = select(ImportedSignupReview.id)
        assert "FOR UPDATE" in str(signups.current(query))
        async with db.begin_nested():
            assert "FOR UPDATE" in str(signups.current(query))

        await db.commit()

        assert "FOR UPDATE" not in str(signups.current(query))
        await db.execute(query)
        assert "FOR UPDATE" not in str(signups.current(query))
    finally:
        await db.rollback()
        await db.close()


async def test_an_event_reopened_while_a_match_waited_is_open_to_it(department):
    ids = department
    holder = database_manager.session_factory()
    waiter = database_manager.session_factory()
    try:
        event = Event(
            organization_id=ids["org"],
            title="Station Open House",
            event_type=EventType.PUBLIC_EDUCATION,
            start_datetime=START,
            end_datetime=END,
            # Closed by an officer, after the import wrote it.
            attendance_finalized_at=datetime.now(timezone.utc) + timedelta(hours=1),
        )
        holder.add(event)
        await holder.flush()
        review = _review(ids, "First DB", event_id=event.id)
        review.kind = "event"
        holder.add_all(
            [
                review,
                EventRSVP(
                    organization_id=ids["org"],
                    event_id=event.id,
                    user_id=ids["user"],
                    status=RSVPStatus.GOING,
                ),
            ]
        )
        await holder.commit()
        # The waiting recheck's snapshot opens while the event is closed.
        assert await waiter.scalar(select(ImportedSignupReview.status)) == "open"

        await lock_organization_scope(holder, ids["org"], SIGNUP_MATCHING)
        rechecking = asyncio.create_task(
            ImportedSignupService(waiter).recheck_records(
                ids["org"], {ids["entry"]: ids["user"]}
            )
        )
        await asyncio.sleep(0.5)
        assert not rechecking.done()
        await holder.execute(
            update(Event)
            .where(Event.id == event.id)
            .values(attendance_finalized_at=None)
        )
        await holder.commit()

        assert await rechecking == 1
    finally:
        await waiter.rollback()
        await waiter.close()
        await holder.close()


async def test_a_seat_is_given_by_the_limit_the_event_has_now(department):
    ids = department
    holder = database_manager.session_factory()
    waiter = database_manager.session_factory()
    try:
        going = await _user(holder, SimpleNamespace(id=ids["org"]))
        event = Event(
            organization_id=ids["org"],
            title="Station Open House",
            event_type=EventType.PUBLIC_EDUCATION,
            start_datetime=START,
            end_datetime=END,
            max_attendees=5,
        )
        holder.add(event)
        await holder.flush()
        review = _review(ids, "First DB", event_id=event.id)
        review.kind = "event"
        waitlisted = EventRSVP(
            organization_id=ids["org"],
            event_id=event.id,
            user_id=ids["user"],
            status=RSVPStatus.WAITLISTED,
        )
        holder.add_all(
            [
                review,
                waitlisted,
                EventRSVP(
                    organization_id=ids["org"],
                    event_id=event.id,
                    user_id=going.id,
                    status=RSVPStatus.GOING,
                ),
            ]
        )
        await holder.commit()
        event_id, waitlisted_id = event.id, waitlisted.id
        # The waiting recheck's snapshot opens while the event has room.
        assert await waiter.scalar(select(ImportedSignupReview.status)) == "open"

        await lock_organization_scope(holder, ids["org"], SIGNUP_MATCHING)
        rechecking = asyncio.create_task(
            ImportedSignupService(waiter).recheck_records(
                ids["org"], {ids["entry"]: ids["user"]}
            )
        )
        await asyncio.sleep(0.5)
        assert not rechecking.done()
        await holder.execute(
            update(Event).where(Event.id == event_id).values(max_attendees=1)
        )
        await holder.commit()

        assert await rechecking == 1
        rsvp = await waiter.get(EventRSVP, waitlisted_id)
        assert rsvp.checked_in is True
        assert rsvp.present_without_seat is True
    finally:
        await waiter.rollback()
        await waiter.close()
        await holder.close()


async def test_two_matches_lost_at_once_take_the_check_in_with_them(department):
    ids = department
    holder = database_manager.session_factory()
    waiter = database_manager.session_factory()
    try:
        first = await holder.get(AdminHoursEntry, ids["entry"])
        second = AdminHoursEntry(
            organization_id=ids["org"],
            user_id=ids["user"],
            category_id=first.category_id,
            clock_in_at=START,
            clock_out_at=END,
            duration_minutes=180,
            entry_method=AdminHoursEntryMethod.IMPORT,
            status=AdminHoursEntryStatus.APPROVED,
        )
        event = Event(
            organization_id=ids["org"],
            title="Station Open House",
            event_type=EventType.PUBLIC_EDUCATION,
            start_datetime=START,
            end_datetime=END,
        )
        holder.add_all([second, event])
        await holder.flush()
        rsvp = EventRSVP(
            organization_id=ids["org"],
            event_id=event.id,
            user_id=ids["user"],
            status=RSVPStatus.GOING,
            checked_in=True,
            checked_in_at=START,
        )
        holder.add(rsvp)
        await holder.flush()
        for source, entry_id, wrote in (
            ("First DB", ids["entry"], rsvp.id),
            ("Second DB", second.id, None),
        ):
            review = _review(
                ids,
                source,
                event_id=event.id,
                status="matched",
                matched_kind=ImportedRecordKind.ADMIN_HOURS_ENTRY.value,
                matched_record_id=str(entry_id),
                created_time_id=wrote,
            )
            review.kind = "event"
            holder.add(review)
        await holder.commit()
        entry_two, rsvp_id = str(second.id), rsvp.id
        # The waiting request's snapshot opens while both are matched.
        await waiter.scalars(select(ImportedSignupReview.status))

        async def reject(db, entry_id):
            await lock_organization_scope(db, ids["org"], SIGNUP_MATCHING)
            await db.execute(
                update(AdminHoursEntry)
                .where(AdminHoursEntry.id == entry_id)
                .values(status=AdminHoursEntryStatus.REJECTED)
            )
            await ImportedSignupService(db).reopen_unbacked(ids["org"], entry_id)

        await reject(holder, ids["entry"])
        rejecting = asyncio.create_task(reject(waiter, entry_two))
        await asyncio.sleep(0.5)
        assert not rejecting.done()
        await holder.commit()
        await rejecting

        after = await waiter.get(EventRSVP, rsvp_id, populate_existing=True)
        assert after.checked_in is False
    finally:
        await waiter.rollback()
        await waiter.close()
        await holder.close()


async def test_taking_an_answer_back_sees_the_seat_as_it_is_now(department):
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
        seat = ShiftAssignment(
            organization_id=ids["org"],
            shift_id=shift.id,
            user_id=ids["user"],
            position="firefighter",
            assignment_status=AssignmentStatus.NO_SHOW,
        )
        holder.add(seat)
        await holder.flush()
        review = _review(
            ids,
            "First DB",
            status="absent",
            shift_assignment_id=seat.id,
            previous_status="confirmed",
        )
        holder.add(review)
        await holder.commit()
        review_id, seat_id = review.id, seat.id
        # The waiting request's snapshot opens while the seat is a no-show.
        await waiter.scalar(select(ShiftAssignment.assignment_status))

        await lock_organization_scope(holder, ids["org"], SIGNUP_MATCHING)
        reopening = asyncio.create_task(
            SignupReviewService(waiter).reopen(ids["org"], review_id, ["shift"])
        )
        await asyncio.sleep(0.5)
        assert not reopening.done()
        await holder.execute(
            update(ShiftAssignment)
            .where(ShiftAssignment.id == seat_id)
            .values(assignment_status=AssignmentStatus.DECLINED)
        )
        await holder.commit()
        await reopening

        after = await holder.get(ShiftAssignment, seat_id, populate_existing=True)
        assert after.assignment_status == AssignmentStatus.DECLINED
    finally:
        await waiter.rollback()
        await waiter.close()
        await holder.close()
