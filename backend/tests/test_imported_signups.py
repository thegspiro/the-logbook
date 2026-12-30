"""Imported sign-ups that no recorded time backs (owner decisions, 2026-12-28).

* every kind of recorded time is compared, not shift hours alone; a class
  during a shift does not answer for the shift unless it covers half of it;
* a sign-up nothing backs is not attendance: it is listed, open, until an
  officer settles it or hours imported later answer it;
* undoing those hours opens it again, and undoing the roster drops its
  questions but never an officer's answer;
* each answer writes what it says and can be taken back whole.
"""

import io
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock
from zoneinfo import ZoneInfo

import pytest
from fastapi import UploadFile
from sqlalchemy import delete, func, select, text, update

from app.api.v1.endpoints import training as training_api
from app.core.event_audience import EventViewer, reset_event_viewer, set_viewer
from app.core.security import decrypt_data
from app.models.admin_hours import (
    AdminHoursCategory,
    AdminHoursEntry,
    AdminHoursEntryMethod,
    AdminHoursEntryStatus,
)
from app.models.crr import CrrActivity, CrrActivityType
from app.models.event import Event, EventRSVP, EventType, RSVPStatus
from app.models.external_shift_hours import ExternalShiftHours
from app.models.historical_import import (
    ImportedRecordKind,
    ImportedSignupReview,
    ImportedSourceRecord,
    SignupReviewKind,
)
from app.models.staffing_hold import HoldReason, HoldState, StaffingHold
from app.models.training import (
    AssignmentStatus,
    ExternalCourseMapping,
    ExternalProviderType,
    ExternalTrainingImport,
    ExternalTrainingProvider,
    Shift,
    ShiftAssignment,
    ShiftAttendance,
    ShiftStatus,
    SubmissionStatus,
    TrainingCourse,
    TrainingRecord,
    TrainingSession,
    TrainingStatus,
    TrainingSubmission,
    TrainingType,
    XAPIStatement,
)
from app.models.user import LeaveType, MemberLeaveOfAbsence, User
from app.schemas.training import (
    BulkTrainingRecordCreate,
    HistoricalImportConfirmRequest,
    HistoricalImportParsedRow,
    TrainingRecordCreate,
)
from app.services import historical_hours_match as hours_match
from app.services.admin_hours_service import AdminHoursService
from app.services.crr_activity_service import CrrActivityService
from app.services.data_export_service import DataExportService
from app.services.event_service import EventService
from app.services.external_course_mapping import apply_course_mapping
from app.services.external_shift_hours_service import ExternalShiftHoursService
from app.services.external_training_service import ExternalTrainingSyncService
from app.services.historical_import_service import HistoricalImportService
from app.services.historical_import_undo import HistoricalImportUndoService
from app.services.historical_staffing_commit import HistoricalStaffingCommitService
from app.services.historical_staffing_service import HistoricalStaffingService
from app.services.imported_signup_match import OpenSignup, TimeEntry, match
from app.services.imported_signup_service import (
    ImportedSignupService,
    moved_since_import,
)
from app.services.member_anonymization_service import MemberAnonymizationService
from app.services.scheduling_service import SchedulingService
from app.services.signup_review_service import (
    SignupReviewNotFound,
    SignupReviewService,
)
from app.services.training_enhancement_service import XAPIService
from app.services.training_session_service import TrainingSessionService
from app.services.training_submission_service import TrainingSubmissionService
from app.utils.edit_window import as_utc
from tests import test_historical_staffing_commit as staffing_sample
from tests.clock_support import reread_each_test
from tests.test_apparatus_files import _org
from tests.test_historical_import import _uid
from tests.test_historical_staffing_commit import _hours_entry, _setup, _user

SHIFT, EVENT = SignupReviewKind.SHIFT, SignupReviewKind.EVENT
BOTH = ["shift", "event"]


def _clock() -> dict[str, Any]:
    return {"NOW": datetime.now(timezone.utc).replace(microsecond=0)}


(NOW,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


def _at(day: int, hour: int) -> datetime:
    return datetime(2016, 5, day, hour, tzinfo=timezone.utc)


def _signup(key="s", kind=SHIFT, start=12, end=22, **more):
    return OpenSignup(
        key, "alice", kind, _at(2, start), _at(2, end), date(2016, 5, 2), **more
    )


def _entry(kind, rid="r", start=None, end=None, day=2, user="alice", **more):
    return TimeEntry(
        kind,
        rid,
        user,
        date(2016, 5, day),
        _at(day, start) if start is not None else None,
        _at(day, end) if end is not None else None,
        **more,
    )


CLASS = ImportedRecordKind.TRAINING_RECORD
OFFICE = ImportedRecordKind.ADMIN_HOURS_ENTRY
OUTSIDE = ImportedRecordKind.EXTERNAL_SHIFT_HOURS


@pytest.mark.unit
class TestADateOnlySignUpsDay:
    """The clocks went back on 6 November 2016 and forward on 13 March."""

    @pytest.mark.parametrize(
        ("day", "begins", "moved"),
        [
            (date(2016, 11, 6), datetime(2016, 11, 6, 23), False),
            (date(2016, 11, 6), datetime(2016, 11, 7, 0, 15), True),
            (date(2016, 3, 13), datetime(2016, 3, 13, 23), False),
            (date(2016, 3, 13), datetime(2016, 3, 14, 0, 15), True),
        ],
    )
    def test_it_ends_at_the_departments_midnight(self, day, begins, moved):
        tz = ZoneInfo("America/New_York")
        midnight = datetime(day.year, day.month, day.day, tzinfo=tz)
        row = ImportedSignupReview(
            starts_at=midnight.astimezone(timezone.utc),
            ends_at=midnight.astimezone(timezone.utc) + timedelta(hours=1),
            has_times=False,
        )
        start = begins.replace(tzinfo=tz).astimezone(timezone.utc)

        assert (
            moved_since_import(row, start, start + timedelta(minutes=30), tz) is moved
        )


@pytest.mark.unit
class TestTheRules:
    @pytest.mark.parametrize("kind", [CLASS, OFFICE, OUTSIDE])
    def test_any_kind_of_time_backs_an_event(self, kind):
        assert match([_signup(kind=EVENT)], [_entry(kind, start=12, end=13)])

    def test_less_than_half_an_hour_shared_is_not_the_same_thing(self):
        entry = TimeEntry(
            OFFICE,
            "r",
            "alice",
            date(2016, 5, 2),
            _at(2, 22) - timedelta(minutes=29),
            _at(2, 23),
        )
        assert match([_signup(kind=EVENT)], [entry]) == {}

    @pytest.mark.parametrize(("hours", "backs"), [(4, False), (5, True)])
    def test_a_class_answers_for_a_shift_only_from_half_of_it(self, hours, backs):
        found = match([_signup()], [_entry(CLASS, start=12, end=12 + hours)])
        assert bool(found) is backs

    def test_an_outside_shift_needs_only_the_usual_overlap(self):
        assert match([_signup()], [_entry(OUTSIDE, start=12, end=13)])

    def test_time_with_only_a_date(self):
        assert match([_signup()], [_entry(OUTSIDE)])
        assert match([_signup(kind=EVENT)], [_entry(CLASS)])
        assert match([_signup()], [_entry(CLASS)]) == {}
        assert match([_signup()], [_entry(OUTSIDE, day=3)]) == {}

    def test_a_sign_up_with_only_a_date(self):
        signup = _signup(kind=EVENT, start=4, end=5, has_times=False)
        assert match([signup], [_entry(OFFICE, start=18, end=20)])

    def test_another_members_time_backs_nothing(self):
        assert match([_signup()], [_entry(OUTSIDE, start=12, end=22, user="bob")]) == {}

    def test_one_entry_backs_one_sign_up_the_one_it_overlaps_most(self):
        found = match(
            [_signup("short", EVENT, 12, 14), _signup("long", EVENT, 12, 20)],
            [_entry(OFFICE, start=12, end=20)],
        )
        assert list(found) == ["long"]

    def test_a_flagged_sign_up_hears_only_newer_time(self):
        signup = _signup(kind=EVENT, flagged_at=_at(9, 1))
        old = _entry(OFFICE, "old", 12, 20, recorded_at=_at(8, 1))
        new = _entry(OFFICE, "new", 12, 14, recorded_at=_at(9, 1))
        assert match([signup], [old, new])["s"].record_id == "new"


async def _category(db, org):
    category = AdminHoursCategory(
        id=_uid(), organization_id=org, name="Office", is_active=True
    )
    db.add(category)
    await db.flush()
    return category.id


async def _office_time(db, org, user_id, start, end, minutes=None, assumed=False):
    entry = AdminHoursEntry(
        id=_uid(),
        organization_id=org,
        user_id=user_id,
        category_id=await _category(db, org),
        clock_in_at=start,
        clock_out_at=end,
        duration_minutes=minutes or int((end - start).total_seconds() // 60),
        times_assumed=assumed,
        entry_method=AdminHoursEntryMethod.IMPORT,
        status=AdminHoursEntryStatus.APPROVED,
    )
    db.add(entry)
    await db.commit()
    return entry.id


async def _outside_shift(db, org, user_id, vouched_for=True):
    """A shift with another agency over the party, entered before the import."""
    entered = NOW - timedelta(days=1)
    entry = ExternalShiftHours(
        id=_uid(),
        organization_id=org,
        user_id=user_id,
        shift_date=date(2016, 5, 7),
        start_at=_at(7, 14),
        end_at=_at(7, 17),
        duration_minutes=180,
        agency_name="Neighbouring FD",
        apparatus_name="Engine 1",
        status="counted",
        vouched_for=vouched_for,
        created_at=entered,
        updated_at=entered,
    )
    db.add(entry)
    await db.commit()
    return entry.id


async def _rows(db, org):
    rows = await db.execute(
        select(ImportedSignupReview)
        .where(ImportedSignupReview.organization_id == org)
        .order_by(ImportedSignupReview.starts_at, ImportedSignupReview.title)
        .execution_options(populate_existing=True)
    )
    return list(rows.scalars().all())


async def _one(db, org, activity, user_id):
    return next(
        r
        for r in await _rows(db, org)
        if r.activity == activity and r.user_id == user_id
    )


async def _party_rsvp(db, org, user_id):
    return (
        await db.execute(
            select(EventRSVP)
            .join(Event, Event.id == EventRSVP.event_id)
            .where(
                Event.organization_id == org,
                Event.title == "Birthday Party",
                EventRSVP.user_id == user_id,
            )
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()


async def _committed(db, **options):
    org, admin, import_id = await _setup(db)
    service = HistoricalStaffingCommitService(db)
    if options:
        await service.set_options(org, import_id, **options)
    counts = await service.commit(org, import_id, admin)
    alice = await _user(db, org, "101")
    bob = await _user(db, org, "102")
    return org, admin, import_id, alice, bob, counts


@pytest.mark.integration
class TestFlagging:
    async def test_every_unbacked_past_seat_is_listed_once(self, db_session):
        org, admin, import_id, alice, bob, counts = await _committed(db_session)

        rows = await _rows(db_session, org)
        assert {r.status for r in rows} == {"open"}
        assert sorted((r.kind, r.activity, r.user_id) for r in rows) == sorted(
            [
                ("shift", "LA106 Day Staff", alice),
                ("shift", "LA106 Day Staff", bob),
                ("shift", "A106E NS", alice),
                ("event", "Birthday Party", bob),
                ("event", "Birthday Party", alice),
            ]
        )
        # Next year's Santamobile has not happened yet, so nothing is missing.
        assert counts["signups_to_review"] == 5

        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)
        assert len(await _rows(db_session, org)) == 5

    async def test_events_are_locked_before_the_answers_to_them(
        self, db_session, monkeypatch
    ):
        """An officer correcting somebody's attendance locks them that way
        round, so a roster written again must not hold the answer first."""
        org, admin, import_id, *_ = await _committed(db_session)
        locked = []
        execute = db_session.execute

        async def watched(statement, *args, **kwargs):
            text = str(statement)
            if text.startswith("SELECT") and "FOR UPDATE" in text:
                locked.append(text.partition("FROM ")[2].split()[0])
            return await execute(statement, *args, **kwargs)

        monkeypatch.setattr(db_session, "execute", watched)
        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)

        assert {"events", "event_rsvps"} <= set(locked)
        assert locked.index("events") < locked.index("event_rsvps")

    async def test_office_time_backs_an_event_sign_up(self, db_session):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        entry = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        service = HistoricalStaffingCommitService(db_session)

        preview = await service.preview(org, import_id)
        assert preview["hours_match"]["backed_by_other_time"] == 1
        assert preview["hours_match"]["to_review"] == 4
        assert preview["counts"]["check_ins"] == 1
        assert preview["counts"]["unconfirmed_signups"] == 0

        counts = await service.commit(org, import_id, admin)

        assert counts["check_ins"] == 1
        row = await _one(db_session, org, "Birthday Party", bob)
        assert (row.status, row.matched_record_id) == ("matched", entry)
        assert (await _party_rsvp(db_session, org, bob)).checked_in is True

    async def test_office_time_credited_less_than_its_span_is_not_placed(
        self, db_session
    ):
        """Two hours of a twelve-hour span need not have been at the party."""
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        await _office_time(db_session, org, bob, _at(7, 8), _at(7, 20), minutes=120)

        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert not (await _party_rsvp(db_session, org, bob)).checked_in

    @pytest.mark.parametrize(
        ("day", "hours", "status"),
        [
            # Written from the department's midnight because the row had no times.
            (7, 3, "matched"),
            (6, 3, "open"),
            # More than its day holds: a longer period, summed on one row.
            (7, 40, "open"),
            (6, 40, "open"),
        ],
    )
    async def test_office_time_with_no_clock_times_is_compared_by_its_day(
        self, db_session, day, hours, status
    ):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        begins = datetime(2016, 5, day, tzinfo=ZoneInfo("America/New_York"))
        begins = begins.astimezone(timezone.utc)
        ends = begins + timedelta(hours=hours)
        await _office_time(db_session, org, bob, begins, ends, assumed=True)

        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)

        row = await _one(db_session, org, "Birthday Party", bob)
        assert row.status == status
        rsvp = await _party_rsvp(db_session, org, bob)
        assert bool(rsvp.checked_in) is (status == "matched")

    async def test_office_time_that_did_begin_at_midnight_keeps_its_times(
        self, db_session
    ):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        begins = datetime(2016, 5, 7, tzinfo=ZoneInfo("America/New_York"))
        begins = begins.astimezone(timezone.utc)
        await _office_time(db_session, org, bob, begins, begins + timedelta(hours=3))

        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert not (await _party_rsvp(db_session, org, bob)).checked_in

    async def test_a_dated_class_backs_the_event_but_not_the_shift(self, db_session):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        for day in (2, 7):
            db_session.add(
                TrainingRecord(
                    id=_uid(),
                    organization_id=org,
                    user_id=bob,
                    course_name="Pump Operations",
                    training_type=TrainingType.CONTINUING_EDUCATION,
                    completion_date=date(2016, 5, day),
                    hours_completed=3,
                    status=TrainingStatus.COMPLETED,
                )
            )
        await db_session.commit()

        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "matched"
        assert (await _one(db_session, org, "LA106 Day Staff", bob)).status == "open"

    async def test_a_class_of_no_hours_is_not_evidence(self, db_session):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        db_session.add(
            TrainingRecord(
                id=_uid(),
                organization_id=org,
                user_id=bob,
                course_name="Pump Operations",
                training_type=TrainingType.CONTINUING_EDUCATION,
                completion_date=date(2016, 5, 7),
                hours_completed=0,
                status=TrainingStatus.COMPLETED,
            )
        )
        await db_session.commit()

        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert not (await _party_rsvp(db_session, org, bob)).checked_in

    async def test_a_seat_with_shift_hours_is_not_listed(self, db_session):
        org, admin, import_id = await _setup(db_session)
        alice = await _user(db_session, org, "101")
        await _hours_entry(db_session, org, alice, _at(2, 12), _at(2, 22))

        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)

        listed = {(r.activity, r.user_id) for r in await _rows(db_session, org)}
        assert ("LA106 Day Staff", alice) not in listed
        assert len(listed) == 4

    async def test_a_sheet_that_is_the_attendance_record(self, db_session):
        org, _, _, _, bob, counts = await _committed(
            db_session, signups_are_attendance=True
        )
        assert counts["check_ins"] == 1
        assert (await _party_rsvp(db_session, org, bob)).checked_in is True
        assert {r.kind for r in await _rows(db_session, org)} == {"shift"}

    async def test_a_leftover_the_importer_reviewed_is_not_asked_again(
        self, db_session
    ):
        org, admin, import_id = await _setup(db_session)
        service = HistoricalStaffingCommitService(db_session)
        await service.review_shown_leftovers(org, import_id, kind="signups")
        await service.commit(org, import_id, admin)
        assert await _rows(db_session, org) == []


@pytest.mark.integration
class TestLaterHours:
    async def test_hours_recorded_later_settle_and_their_undo_reopens(self, db_session):
        org, _, _, _, bob, _ = await _committed(db_session)
        entry = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        signups = ImportedSignupService(db_session)
        before = (await _party_rsvp(db_session, org, bob)).updated_at

        assert await signups.recheck(org) == 1
        assert await signups.recheck(org) == 0

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "matched"
        rsvp = await _party_rsvp(db_session, org, bob)
        assert rsvp.checked_in is True
        # Undo tells an officer's edit by this, and the import is not one.
        assert rsvp.updated_at == before

        await db_session.execute(
            AdminHoursEntry.__table__.delete().where(AdminHoursEntry.id == entry)
        )
        assert await signups.reopen_unbacked(org) == 1
        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

    async def test_hours_credited_from_a_check_in_are_not_evidence(self, db_session):
        org, _, _, _, bob, _ = await _committed(db_session)
        entry = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        await db_session.execute(
            update(AdminHoursEntry)
            .where(AdminHoursEntry.id == entry)
            .values(entry_method=AdminHoursEntryMethod.EVENT_ATTENDANCE)
        )
        assert await ImportedSignupService(db_session).recheck(org) == 0

    async def test_the_admin_hours_step_rechecks(self, db_session, monkeypatch):
        asked = []

        async def recheck(self, organization_id):
            asked.append(organization_id)
            return 0

        monkeypatch.setattr(ImportedSignupService, "recheck", recheck)
        from tests.test_historical_import_undo import (
            _admin_committed as committed_admin,
        )

        _, org, _, _ = await committed_admin(db_session)
        assert asked == [org]


async def _second_roster(db, org, admin, source, seats=(), events=()):
    """Another import of the sample roster, or of these seats and events."""
    record = await HistoricalImportService(db).create(
        org, admin, "hours.csv", staffing_sample.CSV, source, None
    )
    import_id = record.id
    staffing = HistoricalStaffingService(db)
    for role, sample, lines in (
        ("seats", staffing_sample.SEATS_CSV, seats),
        ("events", staffing_sample.EVENTS_CSV, events),
    ):
        text_ = "\n".join([sample.splitlines()[0], *lines]) if lines else sample
        await staffing.upload(org, import_id, role, f"{role}.csv", text_, admin)
    for name, updates in staffing_sample.DECISIONS.items():
        await staffing.update_decisions(org, import_id, name, updates)
    return import_id


async def _undo_roster(db, org, import_id, admin):
    record = await HistoricalImportService(db).get(org, import_id, for_update=True)
    counts = await HistoricalImportUndoService(db).undo(record, "staffing", admin)
    await db.commit()
    return counts


@pytest.mark.integration
class TestUndoingTheRoster:
    async def test_open_questions_go_with_the_roster(self, db_session):
        org, admin, import_id, *_ = await _committed(db_session)
        await _undo_roster(db_session, org, import_id, admin)
        assert await _rows(db_session, org) == []

    async def test_a_seat_that_was_there_before_loses_its_check_in(self, db_session):
        """Undo leaves an answer the roster found already on the event. The
        check-in matching gave it goes with the question that explains it."""
        org, admin, import_id, _, bob, _ = await _committed(db_session)
        rsvp = await _party_rsvp(db_session, org, bob)
        rsvp_id = rsvp.id
        rsvp.responded_at = NOW - timedelta(days=30)
        await db_session.commit()
        entry = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        signups = ImportedSignupService(db_session)
        assert await signups.recheck_records(org, {entry: bob}) == 1
        await db_session.commit()

        await _undo_roster(db_session, org, import_id, admin)

        assert await _rows(db_session, org) == []
        rsvp = await _party_rsvp(db_session, org, bob)
        assert (rsvp.id, rsvp.checked_in, rsvp.checked_in_at) == (rsvp_id, False, None)

    async def test_a_role_loses_the_check_in_it_gave_an_earlier_answer(
        self, db_session
    ):
        """The seat takes its question with it, so the check-in goes first."""
        org, admin, import_id, alice, _, _ = await _committed(db_session)
        role = await _one(db_session, org, "Birthday Party", alice)
        db_session.add(
            EventRSVP(
                organization_id=org,
                event_id=role.event_id,
                user_id=alice,
                status=RSVPStatus.MAYBE,
            )
        )
        await db_session.commit()
        entry = await _office_time(db_session, org, alice, _at(7, 14), _at(7, 17))
        signups = ImportedSignupService(db_session)
        assert await signups.recheck_records(org, {entry: alice}) == 1
        await db_session.commit()
        assert (await _party_rsvp(db_session, org, alice)).checked_in is True

        await _undo_roster(db_session, org, import_id, admin)

        assert await _rows(db_session, org) == []
        rsvp = await _party_rsvp(db_session, org, alice)
        assert (rsvp.checked_in, rsvp.status) == (False, RSVPStatus.MAYBE)

    async def test_two_roles_backed_apart_take_their_check_in_together(
        self, db_session
    ):
        org, admin, import_id, alice, _, _ = await _committed(db_session)
        role = await _one(db_session, org, "Birthday Party", alice)
        event_id, starts_at, ends_at = role.event_id, role.starts_at, role.ends_at
        db_session.add(
            EventRSVP(
                organization_id=org,
                event_id=event_id,
                user_id=alice,
                status=RSVPStatus.MAYBE,
            )
        )
        await db_session.commit()
        entries = [
            await _office_time(db_session, org, alice, _at(7, 14), _at(7, 17)),
            await _office_time(db_session, org, alice, _at(8, 14), _at(8, 17)),
        ]
        signups = ImportedSignupService(db_session)
        assert await signups.recheck_records(org, {entries[0]: alice}) == 1
        db_session.add(
            ImportedSignupReview(
                organization_id=org,
                historical_import_id=import_id,
                source_system=role.source_system,
                seat_key="staff-seat:second-role",
                kind=SignupReviewKind.EVENT.value,
                status="matched",
                user_id=alice,
                event_id=event_id,
                activity="Birthday Party",
                title="Second role",
                starts_at=starts_at,
                ends_at=ends_at,
                matched_kind=ImportedRecordKind.ADMIN_HOURS_ENTRY.value,
                matched_record_id=entries[1],
            )
        )
        await db_session.commit()

        await _undo_roster(db_session, org, import_id, admin)

        assert await _rows(db_session, org) == []
        rsvp = await _party_rsvp(db_session, org, alice)
        assert (rsvp.checked_in, rsvp.status) == (False, RSVPStatus.MAYBE)

    async def test_a_check_in_an_officer_made_stays(self, db_session):
        """They can check somebody in as of the scheduled start, the time
        matching writes; which of the two did it is kept, not guessed."""
        org, admin, import_id, _, bob, _ = await _committed(db_session)
        rsvp = await _party_rsvp(db_session, org, bob)
        rsvp.responded_at = NOW - timedelta(days=30)
        row = await _one(db_session, org, "Birthday Party", bob)
        rsvp.checked_in, rsvp.checked_in_at = True, row.starts_at
        await db_session.commit()
        entry = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        signups = ImportedSignupService(db_session)
        assert await signups.recheck_records(org, {entry: bob}) == 1
        await db_session.commit()

        await _undo_roster(db_session, org, import_id, admin)

        assert await _rows(db_session, org) == []
        assert (await _party_rsvp(db_session, org, bob)).checked_in is True

    async def test_an_officers_answer_stays(self, db_session):
        org, admin, import_id, alice, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "LA106 Day Staff", bob)
        seat_id = row.shift_assignment_id
        await SignupReviewService(db_session).mark_absent(org, [row.id], BOTH, admin)

        counts = await _undo_roster(db_session, org, import_id, admin)

        assert counts["kept"] >= 1
        assert [r.status for r in await _rows(db_session, org)] == ["absent"]
        assert (
            await db_session.get(ShiftAssignment, seat_id, populate_existing=True)
        ).assignment_status == AssignmentStatus.NO_SHOW


@pytest.mark.integration
class TestSettling:
    async def test_recording_a_shift_adds_attendance_and_total(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "LA106 Day Staff", bob)
        seat = await db_session.get(ShiftAssignment, row.shift_assignment_id)
        service = SignupReviewService(db_session)

        await service.record_time(org, row.id, BOTH, admin, _at(2, 12), _at(2, 20))

        attendance = (
            await db_session.execute(
                select(ShiftAttendance).where(ShiftAttendance.user_id == bob)
            )
        ).scalar_one()
        assert (attendance.shift_id, attendance.duration_minutes) == (
            seat.shift_id,
            480,
        )
        shift = await db_session.get(Shift, seat.shift_id, populate_existing=True)
        assert float(shift.total_hours) == 8
        with pytest.raises(ValueError, match="already settled"):
            await service.record_time(org, row.id, BOTH, admin, _at(2, 12), _at(2, 20))

        await service.reopen(org, row.id, BOTH)

        assert (
            await db_session.scalar(
                select(func.count(ShiftAttendance.id)).where(
                    ShiftAttendance.user_id == bob
                )
            )
            == 0
        )
        shift = await db_session.get(Shift, seat.shift_id, populate_existing=True)
        assert float(shift.total_hours) == 0
        assert (await _one(db_session, org, "LA106 Day Staff", bob)).status == "open"

    async def test_recording_an_event_checks_the_member_in(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "Birthday Party", bob)
        service = SignupReviewService(db_session)

        await service.record_time(org, row.id, BOTH, admin, _at(7, 14), _at(7, 16))

        rsvp = await _party_rsvp(db_session, org, bob)
        assert (rsvp.checked_in, rsvp.override_duration_minutes) == (True, 120)
        assert rsvp.overridden_by == admin

        await service.reopen(org, row.id, BOTH)
        rsvp = await _party_rsvp(db_session, org, bob)
        assert (rsvp.checked_in, rsvp.override_duration_minutes) == (False, None)

    async def test_recording_an_outreach_role_adds_a_volunteer(self, db_session):
        org, admin, _, alice, _, _ = await _committed(db_session)
        row = await _one(db_session, org, "Birthday Party", alice)
        service = SignupReviewService(db_session)

        await service.record_time(org, row.id, BOTH, admin, _at(7, 14), _at(7, 17))
        rsvp = await _party_rsvp(db_session, org, alice)
        assert (rsvp.checked_in, rsvp.is_volunteer) == (True, True)

        await service.reopen(org, row.id, BOTH)
        assert await _party_rsvp(db_session, org, alice) is None
        assert (await _one(db_session, org, "Birthday Party", alice)).status == "open"

    @pytest.mark.parametrize(
        ("start", "end", "why"),
        [
            (_at(2, 20), _at(2, 12), "after the start"),
            (_at(9, 12), _at(9, 20), "within a day"),
            (_at(2, 1), _at(4, 12), "48 hours"),
        ],
    )
    async def test_times_that_cannot_be_right(self, db_session, start, end, why):
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "LA106 Day Staff", bob)
        with pytest.raises(ValueError, match=why):
            await SignupReviewService(db_session).record_time(
                org, row.id, BOTH, admin, start, end
            )

    async def test_nobody_records_their_own_time(self, db_session):
        org, _, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "LA106 Day Staff", bob)
        with pytest.raises(ValueError, match="Another officer"):
            await SignupReviewService(db_session).record_time(
                org, row.id, BOTH, bob, _at(2, 12), _at(2, 20)
            )

    async def test_absent_and_dismissed_in_bulk(self, db_session):
        org, admin, _, alice, bob, _ = await _committed(db_session)
        mine = await _one(db_session, org, "A106E NS", alice)
        party = await _one(db_session, org, "Birthday Party", bob)
        service = SignupReviewService(db_session)
        ids = [mine.id, party.id]

        assert await service.mark_absent(org, ids, BOTH, admin, "Sick") == 2
        assert await service.dismiss(org, ids, BOTH, admin) == 0

        seat = await db_session.get(
            ShiftAssignment, mine.shift_assignment_id, populate_existing=True
        )
        assert seat.assignment_status == AssignmentStatus.NO_SHOW
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False
        await service.reopen(org, mine.id, BOTH)
        await db_session.refresh(seat)
        assert seat.assignment_status == AssignmentStatus.CONFIRMED

    async def test_covered_moves_the_question_to_the_other_member(self, db_session):
        org, admin, _, alice, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "A106E NS", alice)
        service = SignupReviewService(db_session)

        await service.mark_covered(org, row.id, BOTH, admin, bob)

        seat = await db_session.get(
            ShiftAssignment, row.shift_assignment_id, populate_existing=True
        )
        assert seat.assignment_status == AssignmentStatus.CANCELLED
        asked = await _one(db_session, org, "A106E NS", bob)
        row_id, asked_id = row.id, asked.id
        assert asked.status == "open"
        theirs = await db_session.get(ShiftAssignment, asked.shift_assignment_id)
        assert (theirs.user_id, theirs.shift_id, theirs.position) == (
            bob,
            seat.shift_id,
            seat.position,
        )

        await service.mark_absent(org, [asked_id], BOTH, admin)
        with pytest.raises(ValueError, match="Reopen that one first"):
            await service.reopen(org, row_id, BOTH)
        await db_session.rollback()
        await service.reopen(org, asked_id, BOTH)
        await service.reopen(org, row_id, BOTH)
        await db_session.refresh(seat)
        assert seat.assignment_status == AssignmentStatus.CONFIRMED
        assert [
            r.user_id for r in await _rows(db_session, org) if r.activity == "A106E NS"
        ] == [alice]

    @pytest.mark.parametrize(
        ("answered", "limit", "expected"),
        [
            (RSVPStatus.WAITLISTED, 1, RSVPStatus.WAITLISTED),
            (RSVPStatus.GOING, 1, RSVPStatus.GOING),
            (RSVPStatus.WAITLISTED, None, RSVPStatus.GOING),
        ],
    )
    async def test_a_cover_takes_only_a_seat_there_is(
        self, db_session, answered, limit, expected
    ):
        org, admin, _, alice, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "Birthday Party", bob)
        review_id, event_id = row.id, row.event_id
        event = await db_session.get(Event, event_id)
        event.max_attendees = limit
        (await _party_rsvp(db_session, org, bob)).status = answered
        if answered != RSVPStatus.GOING:
            # Somebody else holds the one seat.
            db_session.add(
                EventRSVP(
                    organization_id=org,
                    event_id=event_id,
                    user_id=alice,
                    status=RSVPStatus.GOING,
                )
            )
        await db_session.commit()
        service = SignupReviewService(db_session)

        await service.mark_covered(org, review_id, BOTH, admin, admin)

        assert (await _party_rsvp(db_session, org, admin)).status == expected
        asked = next(r for r in await _rows(db_session, org) if r.user_id == admin)
        # Nobody records their own time, so another officer does.
        await service.record_time(org, asked.id, BOTH, alice, _at(7, 14), _at(7, 17))
        rsvp = await _party_rsvp(db_session, org, admin)
        assert (rsvp.checked_in, rsvp.status) == (True, RSVPStatus.GOING)
        assert rsvp.present_without_seat is (expected == RSVPStatus.WAITLISTED)

    async def test_a_cover_with_recorded_time_is_not_asked_about(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "Birthday Party", bob)
        await _office_time(db_session, org, admin, _at(7, 14), _at(7, 17))

        await SignupReviewService(db_session).mark_covered(
            org, row.id, BOTH, admin, admin
        )

        assert (await _party_rsvp(db_session, org, bob)).status == RSVPStatus.NOT_GOING
        asked = await _one(db_session, org, "Birthday Party", admin)
        assert asked.status == "matched"
        assert (await _party_rsvp(db_session, org, admin)).checked_in is True

    @pytest.mark.parametrize("answer", ["absent", "dismissed", "covered"])
    @pytest.mark.parametrize("activity", ["LA106 Day Staff", "Birthday Party"])
    async def test_a_cover_cannot_contradict_an_answer(
        self, db_session, activity, answer
    ):
        org, admin, _, alice, bob, _ = await _committed(db_session)
        service = SignupReviewService(db_session)
        hers = await _one(db_session, org, activity, alice)
        his = await _one(db_session, org, activity, bob)
        if answer == "absent":
            await service.mark_absent(org, [his.id], BOTH, admin)
        elif answer == "dismissed":
            await service.dismiss(org, [his.id], BOTH, admin)
        else:
            await service.mark_covered(org, his.id, BOTH, admin, alice)

        with pytest.raises(ValueError, match="Take back"):
            await service.mark_covered(org, hers.id, BOTH, admin, bob)

        assert (await _one(db_session, org, activity, alice)).status == "open"
        await service.reopen(org, his.id, BOTH)
        await service.mark_covered(org, hers.id, BOTH, admin, bob)
        assert (await _one(db_session, org, activity, bob)).status == "open"

    @pytest.mark.parametrize("why", ["held", "on leave"])
    async def test_a_shift_moved_to_come_takes_no_cover_who_may_not_staff(
        self, db_session, why
    ):
        org, admin, _, alice, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "A106E NS", alice)
        row_id, seat_id = row.id, row.shift_assignment_id
        seat = await db_session.get(ShiftAssignment, seat_id)
        shift_id = seat.shift_id
        today = datetime.now(timezone.utc).date()
        if why == "held":
            db_session.add(
                StaffingHold(
                    organization_id=org,
                    user_id=bob,
                    reason=HoldReason.OFFICER_DECISION,
                    state=HoldState.IN_EFFECT,
                    effective_at=datetime.now(timezone.utc) - timedelta(days=1),
                )
            )
        else:
            db_session.add(
                MemberLeaveOfAbsence(
                    organization_id=org,
                    user_id=bob,
                    leave_type=LeaveType.PERSONAL,
                    start_date=today,
                    end_date=today + timedelta(days=30),
                    active=True,
                )
            )
        begins = datetime.now(timezone.utc) + timedelta(days=5)
        await db_session.execute(
            update(Shift)
            .where(Shift.id == shift_id)
            .values(
                shift_date=begins.date(),
                start_time=begins,
                end_time=begins + timedelta(hours=12),
                is_finalized=False,
            )
        )
        await db_session.commit()
        service = SignupReviewService(db_session)

        with pytest.raises(ValueError, match="cannot be put on this shift"):
            await service.mark_covered(org, row_id, BOTH, admin, bob)
        await db_session.rollback()

        crew = await db_session.scalars(
            select(ShiftAssignment.user_id).where(
                ShiftAssignment.shift_id == shift_id,
                ShiftAssignment.assignment_status == AssignmentStatus.CONFIRMED,
            )
        )
        assert bob not in crew.all()
        # Somebody who may staff it still can.
        await service.mark_covered(org, row_id, BOTH, admin, admin)

    async def test_a_past_shift_records_a_cover_who_is_held_now(self, db_session):
        org, admin, _, alice, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "A106E NS", alice)
        db_session.add(
            StaffingHold(
                organization_id=org,
                user_id=bob,
                reason=HoldReason.OFFICER_DECISION,
                state=HoldState.IN_EFFECT,
                effective_at=datetime.now(timezone.utc) - timedelta(days=1),
            )
        )
        await db_session.commit()

        await SignupReviewService(db_session).mark_covered(
            org, row.id, BOTH, admin, bob
        )

        assert (await _one(db_session, org, "A106E NS", bob)).status == "open"

    async def test_a_cover_has_to_be_in_the_department(self, db_session):
        org, admin, _, alice, *_ = await _committed(db_session)
        row = await _one(db_session, org, "A106E NS", alice)
        with pytest.raises(ValueError, match="Member"):
            await SignupReviewService(db_session).mark_covered(
                org, row.id, BOTH, admin, _uid()
            )


@pytest.mark.integration
class TestWhoSeesWhat:
    async def test_the_list_looks_back_18_months_unless_asked(self, db_session):
        org, _, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "LA106 Day Staff", bob)
        recent = NOW - timedelta(days=30)
        row.starts_at, row.ends_at = recent, recent + timedelta(hours=8)
        await db_session.commit()
        service = SignupReviewService(db_session)

        page = await service.page(org, "shift")
        assert ([i["member_id"] for i in page["items"]], page["older"]) == ([bob], 2)
        assert [m["id"] for m in page["members"]] == [bob]

        everything = await service.page(org, "shift", include_older=True)
        assert (everything["total"], everything["older"]) == (3, 0)
        assert (await service.page(org, "event", include_older=True))["total"] == 2
        assert bob in {m["id"] for m in await service.members(org)}
        assert (await service.page(org, "shift", include_older=True, member_id=bob))[
            "total"
        ] == 1

    async def test_another_department_and_another_officer_find_nothing(
        self, db_session
    ):
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "LA106 Day Staff", bob)
        neighbour = str((await _org(db_session)).id)
        service = SignupReviewService(db_session)
        with pytest.raises(SignupReviewNotFound):
            await service.mark_absent(neighbour, [row.id], BOTH, admin)
        with pytest.raises(SignupReviewNotFound):
            await service.mark_absent(org, [row.id], ["event"], admin)


@pytest.mark.integration
async def test_the_officers_note_is_stored_encrypted(db_session):
    db = db_session
    org, admin, *_ = await _committed(db)
    row = next(r for r in await _rows(db, org) if r.status == "open")
    # The longest note the page accepts, in the widest characters.
    note = ("Was in hospital " + "\U0001f691" * 500)[:500]
    await SignupReviewService(db).dismiss(org, [str(row.id)], BOTH, admin, note)
    await db.flush()

    stored = (
        await db.execute(
            text("SELECT note FROM imported_signup_reviews WHERE id = :id"),
            {"id": str(row.id)},
        )
    ).scalar_one()
    assert "hospital" not in stored
    assert decrypt_data(stored) == note
    await db.refresh(row)
    assert row.note == note


@pytest.mark.integration
async def test_anonymizing_clears_the_officers_note_and_keeps_the_answer(db_session):
    db = db_session
    org, admin, *_ = await _committed(db)
    rows = [r for r in await _rows(db, org) if r.status == "open"]
    row = rows[0]
    await SignupReviewService(db).dismiss(
        org, [str(row.id)], BOTH, admin, "Was in hospital"
    )
    member = await db.get(User, row.user_id)
    member.deleted_at = NOW
    await db.flush()

    summary = await MemberAnonymizationService(db).anonymize_member(member)

    assert summary["imported_signup_notes_scrubbed"] >= 1
    await db.refresh(row)
    assert (row.status, row.note) == ("dismissed", None)


def _roster(monkeypatch, *, drop=(), seats=(), events=()):
    """The sample roster with seats dropped or seats and events added."""
    kept = [
        line
        for line in staffing_sample.SEATS_CSV.splitlines()
        if line.split(",")[1] not in drop
    ]
    monkeypatch.setattr(staffing_sample, "SEATS_CSV", "\n".join([*kept, *seats]))
    monkeypatch.setattr(
        staffing_sample,
        "EVENTS_CSV",
        "\n".join([staffing_sample.EVENTS_CSV, *events]),
    )


@pytest.mark.integration
class TestWhatAnAnswerRestsOn:
    async def test_undo_keeps_an_answered_outreach_only_event(
        self, db_session, monkeypatch
    ):
        # Nobody but the volunteer, so no RSVP would keep the event.
        _roster(monkeypatch, drop={"6"})
        org, admin, import_id, alice, *_ = await _committed(db_session)
        row = await _one(db_session, org, "Birthday Party", alice)
        event_id = row.event_id
        await SignupReviewService(db_session).mark_absent(org, [row.id], BOTH, admin)

        await _undo_roster(db_session, org, import_id, admin)

        assert [r.status for r in await _rows(db_session, org)] == ["absent"]
        assert await db_session.get(Event, event_id, populate_existing=True)

    async def test_event_time_corrected_since_is_not_erased(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "Birthday Party", bob)
        service = SignupReviewService(db_session)
        await service.record_time(org, row.id, BOTH, admin, _at(7, 14), _at(7, 15))
        rsvp = await _party_rsvp(db_session, org, bob)
        rsvp.override_check_out_at = _at(7, 16)
        await db_session.commit()

        with pytest.raises(ValueError, match="Correct it on the event"):
            await service.reopen(org, row.id, BOTH)
        await db_session.rollback()

        rsvp = await _party_rsvp(db_session, org, bob)
        assert rsvp.checked_in is True
        assert as_utc(rsvp.override_check_out_at) == _at(7, 16)

    async def test_a_length_corrected_on_its_own_is_not_erased(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "Birthday Party", bob)
        service = SignupReviewService(db_session)
        await service.record_time(org, row.id, BOTH, admin, _at(7, 14), _at(7, 17))
        rsvp = await _party_rsvp(db_session, org, bob)
        rsvp.override_duration_minutes = 90
        await db_session.commit()

        with pytest.raises(ValueError, match="Correct it on the event"):
            await service.reopen(org, row.id, BOTH)

    async def test_time_an_officer_recorded_answers_only_that_sign_up(
        self, db_session, monkeypatch
    ):
        # A second event during Bob's day shift.
        _roster(
            monkeypatch,
            seats=["505,9,Attendee,102,Bob Diaz,0"],
            events=["505,2016-05-02,1000,1300,Meeting Hall,Birthday Party"],
        )
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "LA106 Day Staff", bob)
        await SignupReviewService(db_session).record_time(
            org, row.id, BOTH, admin, _at(2, 12), _at(2, 22)
        )

        assert await ImportedSignupService(db_session).recheck(org) == 0

    async def test_shift_time_corrected_since_is_not_erased(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "LA106 Day Staff", bob)
        service = SignupReviewService(db_session)
        await service.record_time(org, row.id, BOTH, admin, _at(2, 12), _at(2, 20))
        row = await _one(db_session, org, "LA106 Day Staff", bob)
        attendance = await db_session.get(ShiftAttendance, row.created_time_id)
        attendance.call_count = 4
        await db_session.commit()

        with pytest.raises(ValueError, match="Correct it on the shift"):
            await service.reopen(org, row.id, BOTH)

    async def test_a_cover_already_listed_is_asked_about_once(self, db_session):
        org, admin, _, alice, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "LA106 Day Staff", alice)
        service = SignupReviewService(db_session)

        await service.mark_covered(org, row.id, BOTH, admin, bob)

        async def _bobs():
            return [
                r.status
                for r in await _rows(db_session, org)
                if (r.activity, r.user_id) == ("LA106 Day Staff", bob)
            ]

        assert await _bobs() == ["open"]
        await service.reopen(org, row.id, BOTH)
        assert await _bobs() == ["open"]

    @pytest.mark.parametrize("sources", ["one_source", "two_sources"])
    async def test_one_member_covering_two_sign_ups(self, db_session, sources):
        org, admin, _, alice, bob, _ = await _committed(db_session)
        if sources == "two_sources":
            his = await _one(db_session, org, "LA106 Day Staff", bob)
            his.source_system = "Another system"
            await db_session.commit()
        ids = [
            (await _one(db_session, org, "LA106 Day Staff", who)).id
            for who in (alice, bob)
        ]
        service = SignupReviewService(db_session)
        for review_id in ids:
            await service.mark_covered(org, review_id, BOTH, admin, admin)

        async def _asked():
            return [r for r in await _rows(db_session, org) if r.user_id == admin]

        asked = await _asked()
        assert len(asked) == 1
        seat_id = asked[0].shift_assignment_id

        await service.reopen(org, ids[0], BOTH)
        assert [r.status for r in await _asked()] == ["open"]
        await service.reopen(org, ids[1], BOTH)
        assert await _asked() == []
        assert (
            await db_session.get(ShiftAssignment, seat_id, populate_existing=True)
        ) is None

    async def test_a_cover_handed_over_takes_the_hours_still_covered(self, db_session):
        # Two rosters gave one shift different hours, and the member worked
        # elsewhere through each half.
        org, admin, _, alice, bob, _ = await _committed(db_session)
        hers = await _one(db_session, org, "LA106 Day Staff", alice)
        his = await _one(db_session, org, "LA106 Day Staff", bob)
        noon = as_utc(hers.starts_at) + timedelta(hours=4)
        start, end = noon - timedelta(hours=4), noon + timedelta(hours=4)
        hers.ends_at = noon
        his.source_system, his.starts_at, his.ends_at = "Another system", noon, end
        ids = [hers.id, his.id]
        await db_session.commit()
        morning = await _office_time(db_session, org, admin, start, noon)
        afternoon = await _office_time(db_session, org, admin, noon, end)
        service = SignupReviewService(db_session)
        for review_id in ids:
            await service.mark_covered(org, review_id, BOTH, admin, admin)

        async def _asked():
            (row,) = [r for r in await _rows(db_session, org) if r.user_id == admin]
            return row.matched_record_id, as_utc(row.starts_at), as_utc(row.ends_at)

        assert await _asked() == (morning, start, noon)
        await service.reopen(org, ids[0], BOTH)
        assert await _asked() == (afternoon, noon, end)

    async def test_taking_back_time_keeps_a_place_another_answer_is_about(
        self, db_session
    ):
        # Alice's volunteer time made her RSVP; she then covers for Bob too.
        org, admin, _, alice, bob, _ = await _committed(db_session)
        hers = await _one(db_session, org, "Birthday Party", alice)
        his = await _one(db_session, org, "Birthday Party", bob)
        hers_id, his_id = hers.id, his.id
        service = SignupReviewService(db_session)
        await service.record_time(org, hers_id, BOTH, admin, _at(7, 14), _at(7, 17))
        rsvp_id = (await _party_rsvp(db_session, org, alice)).id
        await db_session.execute(
            update(ImportedSignupReview)
            .where(ImportedSignupReview.id == his_id)
            .values(event_rsvp_id=rsvp_id)
        )
        await db_session.commit()

        await service.reopen(org, hers_id, BOTH)

        assert his_id in {r.id for r in await _rows(db_session, org)}
        assert (await _party_rsvp(db_session, org, alice)).checked_in is False

    @pytest.mark.parametrize("seat", ["role", "place"])
    async def test_taking_back_time_keeps_a_check_in_other_time_answers(
        self, db_session, seat
    ):
        """A later roster can give the member a second sign-up at the event,
        answered by hours of their own while they are already checked in."""
        org, admin, import_id, alice, bob, _ = await _committed(db_session)
        who = alice if seat == "role" else bob
        row = await _one(db_session, org, "Birthday Party", who)
        review_id, event_id = row.id, row.event_id
        before = await _party_rsvp(db_session, org, who)
        status = before.status if before else None
        second = ImportedSignupReview(
            organization_id=org,
            historical_import_id=import_id,
            source_system=row.source_system,
            seat_key="staff-seat:second",
            kind=SignupReviewKind.EVENT.value,
            status="open",
            user_id=who,
            event_id=event_id,
            activity="Second sheet",
            title="Second",
            starts_at=as_utc(row.starts_at) + timedelta(minutes=30),
            ends_at=row.ends_at,
        )
        service = SignupReviewService(db_session)
        await service.record_time(org, review_id, BOTH, admin, _at(7, 14), _at(7, 17))
        entry = await _office_time(db_session, org, who, _at(7, 14), _at(7, 17))
        db_session.add(second)
        await db_session.flush()
        signups = ImportedSignupService(db_session)
        assert await signups.back(second, _entry(OFFICE, entry)) is True
        await db_session.commit()

        await service.reopen(org, review_id, BOTH)

        rsvp = await _party_rsvp(db_session, org, who)
        assert rsvp.checked_in is True
        assert as_utc(rsvp.checked_in_at) == as_utc(second.starts_at)
        assert rsvp.override_check_in_at is None
        assert rsvp.override_duration_minutes is None

        # The check-in now goes with the hours that answer the second.
        await db_session.execute(
            AdminHoursEntry.__table__.delete().where(AdminHoursEntry.id == entry)
        )
        assert await signups.reopen_unbacked(org) == 1
        rsvp = await _party_rsvp(db_session, org, who)
        assert (rsvp and (rsvp.checked_in, rsvp.status)) == (status and (False, status))

    @pytest.mark.parametrize("role_first", [True, False])
    async def test_one_member_covering_a_role_and_a_place(self, db_session, role_first):
        org, admin, _, alice, bob, _ = await _committed(db_session)
        role = (await _one(db_session, org, "Birthday Party", alice)).id
        place = (await _one(db_session, org, "Birthday Party", bob)).id
        service = SignupReviewService(db_session)
        await service.mark_covered(org, role, BOTH, admin, admin)
        await service.mark_covered(org, place, BOTH, admin, admin)

        async def _left():
            seats = await db_session.scalar(
                select(func.count(ShiftAssignment.id)).where(
                    ShiftAssignment.organization_id == org,
                    ShiftAssignment.user_id == admin,
                )
            )
            asked = [r for r in await _rows(db_session, org) if r.user_id == admin]
            rsvp = await _party_rsvp(db_session, org, admin)
            return seats, rsvp is not None, [r.status for r in asked]

        assert await _left() == (1, True, ["open"])
        first, second = (role, place) if role_first else (place, role)
        await service.reopen(org, first, BOTH)
        assert await _left() == (
            (0, True, ["open"]) if role_first else (1, False, ["open"])
        )
        await service.reopen(org, second, BOTH)
        assert await _left() == (0, False, [])

    async def test_hours_count_once_an_officer_approves_them(self, db_session):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        ids = [
            await _office_time(db_session, org, bob, _at(*start), _at(*end))
            for start, end in (((7, 14), (7, 17)), ((2, 12), (2, 22)))
        ]
        await db_session.execute(
            update(AdminHoursEntry)
            .where(AdminHoursEntry.id.in_(ids))
            .values(
                status=AdminHoursEntryStatus.PENDING,
                created_at=NOW - timedelta(days=1),
            )
        )
        await db_session.commit()
        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)
        hours = AdminHoursService(db_session)

        await hours.approve_or_reject(ids[0], org, admin, "approve")
        assert (await _one(db_session, org, "Birthday Party", bob)).status == "matched"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is True
        assert (await _one(db_session, org, "LA106 Day Staff", bob)).status == "open"

        await hours.bulk_approve([ids[1]], org, admin)
        shift = await _one(db_session, org, "LA106 Day Staff", bob)
        assert (shift.status, shift.matched_record_id) == ("matched", ids[1])

    async def test_an_outside_shift_rejected_and_restored(self, db_session):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        entry_id = await _outside_shift(db_session, org, bob)
        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)
        service = ExternalShiftHoursService(db_session)

        await service.reject(org, entry_id, admin, "Wrong member")
        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

        await service.restore(org, entry_id, admin)
        row = await _one(db_session, org, "Birthday Party", bob)
        assert (row.status, row.matched_record_id) == ("matched", entry_id)
        assert (await _party_rsvp(db_session, org, bob)).checked_in is True

    async def test_a_settled_cover_is_reopened_before_the_seat_under_it_goes(
        self, db_session
    ):
        org, admin, _, alice, bob, _ = await _committed(db_session)
        role = (await _one(db_session, org, "Birthday Party", alice)).id
        place = (await _one(db_session, org, "Birthday Party", bob)).id
        service = SignupReviewService(db_session)
        await service.mark_covered(org, place, BOTH, admin, admin)
        await service.mark_covered(org, role, BOTH, admin, admin)
        asked = (await _one(db_session, org, "Birthday Party", admin)).id
        await service.mark_absent(org, [asked], BOTH, admin)

        with pytest.raises(ValueError, match="Reopen that one first"):
            await service.reopen(org, place, BOTH)
        await db_session.rollback()

        await service.reopen(org, asked, BOTH)
        await service.reopen(org, place, BOTH)
        await service.reopen(org, role, BOTH)
        assert {
            r.user_id
            for r in await _rows(db_session, org)
            if r.activity == "Birthday Party"
        } == {alice, bob}

    @pytest.mark.parametrize(("credited", "status"), [(120, "open"), (690, "matched")])
    async def test_an_outside_shift_backs_only_what_it_credits(
        self, db_session, credited, status
    ):
        """Two hours of a twelve-hour span could be any two of them."""
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        entry_id = await _outside_shift(db_session, org, bob)
        entry = await db_session.get(ExternalShiftHours, entry_id)
        entry.start_at, entry.end_at = _at(7, 10), _at(7, 22)
        entry.duration_minutes = credited
        await db_session.commit()

        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)

        assert (await _one(db_session, org, "Birthday Party", bob)).status == status
        rsvp = await _party_rsvp(db_session, org, bob)
        assert rsvp.checked_in is (status == "matched")

    async def test_an_outside_shift_moved_to_another_day(self, db_session):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        entry_id = await _outside_shift(db_session, org, bob)
        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)
        assert (await _one(db_session, org, "Birthday Party", bob)).status == "matched"

        await ExternalShiftHoursService(db_session).update_own(
            org, bob, entry_id, {"shift_date": date(2016, 5, 2), "hours": 10}
        )

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

    async def test_a_class_corrected_to_the_day_of_the_event(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        record = TrainingRecord(
            id=_uid(),
            organization_id=org,
            user_id=bob,
            course_name="Pump Operations",
            training_type=TrainingType.CONTINUING_EDUCATION,
            completion_date=date(2016, 5, 7),
            hours_completed=3,
            status=TrainingStatus.COMPLETED,
        )
        db_session.add(record)
        await db_session.commit()
        signups = ImportedSignupService(db_session)

        await signups.record_changed(org, record.id, bob)
        assert (await _one(db_session, org, "Birthday Party", bob)).status == "matched"

        record.completion_date = date(2016, 5, 20)
        await signups.record_changed(org, record.id, bob)
        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

    @pytest.mark.parametrize("removed", [True, False])
    async def test_shift_hours_corrected_after_they_answered(self, db_session, removed):
        org, _, _, _, bob, _ = await _committed(db_session)
        shift = await _hours_entry(db_session, org, bob, _at(7, 14), _at(7, 17))
        shift.is_finalized = False
        await db_session.commit()
        assert await ImportedSignupService(db_session).recheck(org) == 1
        row = await _one(db_session, org, "Birthday Party", bob)
        assert row.matched_kind == "shift_attendance"
        service = SchedulingService(db_session)

        if removed:
            done, error = await service.remove_attendance(row.matched_record_id, org)
        else:
            done, error = await service.update_attendance(
                row.matched_record_id,
                org,
                {"checked_in_at": _at(7, 20), "checked_out_at": _at(7, 23)},
            )
        assert (bool(done), error) == (True, None)

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

    @pytest.mark.parametrize("way", ["added", "closeout", "finalized"])
    async def test_shift_hours_an_officer_enters_answer(self, db_session, way):
        org, admin, _, alice, bob, _ = await _committed(db_session)
        shift = await _hours_entry(db_session, org, alice, _at(7, 14), _at(7, 17))
        shift.is_finalized = False
        await db_session.commit()
        shift_id = shift.id
        service = SchedulingService(db_session)
        times = {
            "user_id": bob,
            "checked_in_at": _at(7, 14),
            "checked_out_at": _at(7, 17),
        }

        if way == "added":
            done, error = await service.add_attendance(shift_id, org, times)
        elif way == "closeout":
            done, error = await service.save_closeout_attendance(shift_id, org, [times])
        else:
            done, error = await service.finalize_shift(
                shift_id, org, admin, manual_hours=[{"user_id": bob, "hours": 3}]
            )
        assert (bool(done), error) == (True, None)

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "matched"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is True

    @pytest.mark.parametrize("hours", [None, (20, 23)])
    async def test_shift_hours_changed_in_the_closeout(self, db_session, hours):
        org, _, _, _, bob, _ = await _committed(db_session)
        shift = await _hours_entry(db_session, org, bob, _at(7, 14), _at(7, 17))
        shift.is_finalized = False
        await db_session.commit()
        shift_id = shift.id
        assert await ImportedSignupService(db_session).recheck(org) == 1
        came, left = (_at(7, hours[0]), _at(7, hours[1])) if hours else (None, None)

        done, error = await SchedulingService(db_session).save_closeout_attendance(
            shift_id,
            org,
            [{"user_id": bob, "checked_in_at": came, "checked_out_at": left}],
        )
        assert (bool(done), error) == (True, None)

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

    @pytest.mark.parametrize("had_hours", [False, True])
    async def test_a_checkout_alone_answers_nothing(self, db_session, had_hours):
        org, _, _, alice, bob, _ = await _committed(db_session)
        member = bob if had_hours else alice
        shift = await _hours_entry(db_session, org, member, _at(7, 14), _at(7, 17))
        shift.is_finalized = False
        await db_session.commit()
        shift_id = shift.id
        if had_hours:
            assert await ImportedSignupService(db_session).recheck(org) == 1

        done, error = await SchedulingService(db_session).save_closeout_attendance(
            shift_id,
            org,
            [{"user_id": bob, "checked_in_at": None, "checked_out_at": _at(7, 8)}],
        )
        assert (bool(done), error) == (True, None)

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

    @pytest.mark.parametrize(("hours", "status"), [(2, "open"), (11, "matched")])
    async def test_hours_without_times_answer_only_what_they_must_cover(
        self, db_session, hours, status
    ):
        """Hours entered at close-out are stored with the whole shift's times;
        two of twelve need not have been the party's."""
        org, admin, _, alice, bob, _ = await _committed(db_session)
        shift = await _hours_entry(db_session, org, alice, _at(7, 10), _at(7, 22))
        shift.is_finalized = False
        await db_session.commit()

        done, error = await SchedulingService(db_session).finalize_shift(
            shift.id, org, admin, manual_hours=[{"user_id": bob, "hours": hours}]
        )
        assert (bool(done), error) == (True, None)

        assert (await _one(db_session, org, "Birthday Party", bob)).status == status

    async def test_hours_without_times_pair_the_same_way_at_the_commit(
        self, db_session
    ):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        await _hours_entry(db_session, org, bob, _at(7, 10), _at(7, 22))
        await db_session.execute(
            update(ShiftAttendance)
            .where(ShiftAttendance.user_id == bob)
            .values(duration_minutes=120)
        )
        await db_session.commit()

        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"

    async def test_shift_hours_corrected_to_nothing_answer_nothing(self, db_session):
        org, _, _, _, bob, _ = await _committed(db_session)
        shift = await _hours_entry(db_session, org, bob, _at(7, 14), _at(7, 17))
        shift.is_finalized = False
        await db_session.commit()
        assert await ImportedSignupService(db_session).recheck(org) == 1
        row = await _one(db_session, org, "Birthday Party", bob)

        done, error = await SchedulingService(db_session).update_attendance(
            row.matched_record_id,
            org,
            {"checked_in_at": _at(7, 14), "checked_out_at": _at(7, 14)},
        )
        assert (bool(done), error) == (True, None)

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

    async def test_cleared_shift_hours_answer_nothing(self, db_session):
        org, _, _, _, bob, _ = await _committed(db_session)
        shift = await _hours_entry(db_session, org, bob, _at(7, 6), _at(7, 8))
        shift.is_finalized = False
        await db_session.commit()
        assert await ImportedSignupService(db_session).recheck(org) == 0
        attendance = await db_session.scalar(
            select(ShiftAttendance.id).where(ShiftAttendance.shift_id == shift.id)
        )

        done, error = await SchedulingService(db_session).update_attendance(
            attendance,
            org,
            {"checked_in_at": None, "checked_out_at": None, "duration_minutes": None},
        )
        assert (bool(done), error) == (True, None)

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

    async def test_a_shift_with_only_a_check_out_is_not_hours(self, db_session):
        org, _, _, _, bob, _ = await _committed(db_session)
        shift = await _hours_entry(db_session, org, bob, _at(7, 6), _at(7, 8))
        await db_session.execute(
            update(ShiftAttendance)
            .where(ShiftAttendance.shift_id == shift.id)
            .values(checked_in_at=None, duration_minutes=None)
        )
        assert await ImportedSignupService(db_session).recheck(org) == 0

    @pytest.mark.parametrize(("hour", "stands"), [(15, True), (20, False)])
    async def test_shift_hours_already_there_at_the_commit_are_corrected(
        self, db_session, hour, stands
    ):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        shift = await _hours_entry(db_session, org, bob, _at(7, 14), _at(7, 17))
        shift.is_finalized = False
        await db_session.commit()
        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)
        assert (await _party_rsvp(db_session, org, bob)).checked_in is True
        attendance = await db_session.scalar(
            select(ShiftAttendance.id).where(ShiftAttendance.shift_id == shift.id)
        )

        done, error = await SchedulingService(db_session).update_attendance(
            attendance,
            org,
            {"checked_in_at": _at(7, hour), "checked_out_at": _at(7, hour + 3)},
        )
        assert (bool(done), error) == (True, None)

        row = await _one(db_session, org, "Birthday Party", bob)
        assert row.status == ("matched" if stands else "open")
        assert (await _party_rsvp(db_session, org, bob)).checked_in is stands

    @pytest.mark.parametrize("cleared", [False, True])
    async def test_a_pair_made_by_hand_outlives_a_correction(self, db_session, cleared):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        shift = await _hours_entry(db_session, org, bob, _at(7, 20), _at(7, 23))
        shift.is_finalized = False
        await db_session.commit()
        attendance = await db_session.scalar(
            select(ShiftAttendance.id).where(ShiftAttendance.shift_id == shift.id)
        )
        service = HistoricalStaffingCommitService(db_session)
        party = next(
            row["key"]
            for row in (await service.leftovers_view(org, import_id, kind="signups"))[
                "items"
            ]
            if (row["activity"], row["member_id"]) == ("Birthday Party", bob)
        )
        await service.update_leftovers(org, import_id, {party: attendance}, {})
        await service.commit(org, import_id, admin)
        row = await _one(db_session, org, "Birthday Party", bob)
        assert (row.status, row.matched_record_id) == ("matched", attendance)

        done, error = await SchedulingService(db_session).update_attendance(
            attendance,
            org,
            (
                {
                    "checked_in_at": None,
                    "checked_out_at": None,
                    "duration_minutes": None,
                }
                if cleared
                else {"checked_in_at": _at(7, 21)}
            ),
        )
        assert (bool(done), error) == (True, None)

        row = await _one(db_session, org, "Birthday Party", bob)
        assert row.status == ("open" if cleared else "matched")
        assert (await _party_rsvp(db_session, org, bob)).checked_in is not cleared

    @pytest.mark.parametrize("other_time", [False, True])
    async def test_the_attendance_sheets_check_in_outlives_the_hours(
        self, db_session, other_time
    ):
        org, admin, import_id, _, bob, _ = await _committed(
            db_session, signups_are_attendance=True
        )
        if other_time:
            entry = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        else:
            await _hours_entry(db_session, org, bob, _at(7, 14), _at(7, 17))
            entry = await db_session.scalar(
                select(ShiftAttendance.id).where(ShiftAttendance.user_id == bob)
            )
        service = HistoricalStaffingCommitService(db_session)
        await service.set_options(org, import_id, signups_are_attendance=False)
        await service.commit(org, import_id, admin)

        await db_session.execute(
            delete(AdminHoursEntry if other_time else ShiftAttendance).where(
                (AdminHoursEntry if other_time else ShiftAttendance).id == entry
            )
        )
        await ImportedSignupService(db_session).reopen_unbacked(org, entry)

        assert (await _party_rsvp(db_session, org, bob)).checked_in is True

    @pytest.mark.parametrize("closed", [False, True])
    async def test_a_place_first_matched_when_written_again(self, db_session, closed):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        service = HistoricalStaffingCommitService(db_session)
        # Written with nobody asked, as an event still to come is.
        await service.review_shown_leftovers(org, import_id, kind="signups")
        await service.commit(org, import_id, admin)
        rsvp = await _party_rsvp(db_session, org, bob)
        assert rsvp.checked_in is False
        if closed:
            event = await db_session.get(Event, rsvp.event_id)
            event.attendance_finalized_at = as_utc(event.created_at) + timedelta(
                hours=1
            )
        shift = await _hours_entry(db_session, org, bob, _at(7, 14), _at(7, 17))
        if closed:
            # Hours are never matched to a closed event, only paired by hand.
            shown = await service.leftovers_view(
                org, import_id, kind="signups", show_resolved=True
            )
            place = next(
                r
                for r in shown["items"]
                if (r["activity"], r["member_id"]) == ("Birthday Party", bob)
            )
            entry = await db_session.scalar(
                select(ShiftAttendance.id).where(ShiftAttendance.shift_id == shift.id)
            )
            await service.update_leftovers(org, import_id, {place["key"]: entry}, {})

        await service.commit(org, import_id, admin)

        row = await _one(db_session, org, "Birthday Party", bob)
        assert row.status == ("open" if closed else "matched")
        assert (await _party_rsvp(db_session, org, bob)).checked_in is not closed

    @pytest.mark.parametrize("zero_length", [False, True])
    async def test_a_place_on_the_shift_with_no_time_is_still_asked_about(
        self, db_session, zero_length
    ):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        service = HistoricalStaffingCommitService(db_session)
        await service.commit(org, import_id, admin)
        row = await _one(db_session, org, "LA106 Day Staff", bob)
        seat = await db_session.get(ShiftAssignment, row.shift_assignment_id)
        shift_id, came = seat.shift_id, _at(2, 12) if zero_length else None
        db_session.add(
            ShiftAttendance(
                shift_id=shift_id,
                user_id=bob,
                checked_in_at=came,
                checked_out_at=came,
                call_count=2,
            )
        )
        await db_session.execute(delete(ImportedSignupReview))
        await db_session.commit()

        await service.commit(org, import_id, admin)

        row = await _one(db_session, org, "LA106 Day Staff", bob)
        assert row.status == "open"
        await SignupReviewService(db_session).record_time(
            org, row.id, BOTH, admin, _at(2, 12), _at(2, 22)
        )
        minutes = await db_session.scalars(
            select(ShiftAttendance.duration_minutes).where(
                ShiftAttendance.shift_id == shift_id, ShiftAttendance.user_id == bob
            )
        )
        assert minutes.all() == [600]

        await SignupReviewService(db_session).reopen(org, row.id, BOTH)
        assert (await _one(db_session, org, "LA106 Day Staff", bob)).status == "open"

    async def test_a_cover_with_an_empty_place_is_asked_about(self, db_session):
        org, admin, _, alice, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "A106E NS", alice)
        seat = await db_session.get(ShiftAssignment, row.shift_assignment_id)
        db_session.add(ShiftAttendance(shift_id=seat.shift_id, user_id=bob))
        await db_session.commit()

        await SignupReviewService(db_session).mark_covered(
            org, row.id, BOTH, admin, bob
        )

        assert (await _one(db_session, org, "A106E NS", bob)).status == "open"

    async def test_time_an_officer_recorded_stays_with_its_sign_up(
        self, db_session, monkeypatch
    ):
        org, admin, import_id, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "LA106 Day Staff", bob)
        await SignupReviewService(db_session).record_time(
            org, row.id, BOTH, admin, _at(2, 14), _at(2, 17)
        )
        # An event over the same hours, added to the roster since.
        _roster(
            monkeypatch,
            seats=["505,9,Attendee,102,Bob Diaz,0"],
            events=["505,2016-05-02,0700,1800,Meeting Hall,Birthday Party"],
        )
        staffing = HistoricalStaffingService(db_session)
        for role, text_ in (
            ("seats", staffing_sample.SEATS_CSV),
            ("events", staffing_sample.EVENTS_CSV),
        ):
            await staffing.upload(org, import_id, role, f"{role}.csv", text_, admin)
        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)

        assert [
            r.status
            for r in await _rows(db_session, org)
            if (r.activity, r.user_id) == ("Birthday Party", bob)
        ] == ["open", "open"]

    async def test_an_event_closed_while_the_time_was_being_matched(
        self, db_session, monkeypatch
    ):
        """The first look can predate the close; the locked one decides."""
        org, _, _, _, bob, _ = await _committed(db_session)
        await _hours_entry(db_session, org, bob, _at(7, 14), _at(7, 17))
        rsvp = await _party_rsvp(db_session, org, bob)
        event = await db_session.get(Event, rsvp.event_id)
        event.attendance_finalized_at = datetime.now(timezone.utc) + timedelta(hours=1)
        await db_session.commit()
        signups = ImportedSignupService(db_session)
        monkeypatch.setattr(signups, "shut_out_seats", AsyncMock(return_value=set()))

        assert await signups.recheck(org) == 0

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

    @pytest.mark.parametrize(
        "correction",
        [
            {"override_duration_minutes": 90},
            {"override_check_out_at": _at(7, 16)},
        ],
    )
    async def test_an_officers_correction_outlives_the_time_behind_it(
        self, db_session, correction
    ):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        entry = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)
        rsvp = await _party_rsvp(db_session, org, bob)
        assert rsvp.checked_in is True
        for field, value in correction.items():
            setattr(rsvp, field, value)
        await db_session.commit()

        await db_session.execute(
            AdminHoursEntry.__table__.delete().where(AdminHoursEntry.id == entry)
        )
        await ImportedSignupService(db_session).reopen_unbacked(org, entry)

        assert (await _party_rsvp(db_session, org, bob)).checked_in is True

    @pytest.mark.parametrize("later", [True, False])
    async def test_time_that_answers_a_role_counts_as_attending(
        self, db_session, monkeypatch, later
    ):
        # Nobody but the volunteer, whom the roster gives a seat and no answer.
        _roster(monkeypatch, drop={"6"})
        org, admin, import_id = await _setup(db_session)
        alice = await _user(db_session, org, "101")
        roster = HistoricalStaffingCommitService(db_session)
        signups = ImportedSignupService(db_session)
        if later:
            await roster.commit(org, import_id, admin)
        entry = await _office_time(db_session, org, alice, _at(7, 14), _at(7, 17))
        if later:
            assert await signups.recheck(org) == 1
        else:
            await roster.commit(org, import_id, admin)

        row = await _one(db_session, org, "Birthday Party", alice)
        event_id = row.event_id
        assert row.status == "matched"
        rsvp = await _party_rsvp(db_session, org, alice)
        assert (rsvp.checked_in, rsvp.is_volunteer) == (True, True)

        await db_session.execute(
            update(AdminHoursEntry)
            .where(AdminHoursEntry.id == entry)
            .values(status=AdminHoursEntryStatus.REJECTED)
        )
        await signups.reopen_unbacked(org, entry)
        assert await _party_rsvp(db_session, org, alice) is None

        await db_session.execute(
            update(AdminHoursEntry)
            .where(AdminHoursEntry.id == entry)
            .values(status=AdminHoursEntryStatus.APPROVED)
        )
        assert await signups.recheck_records(org, {entry: alice}) == 1
        assert (await _party_rsvp(db_session, org, alice)).checked_in is True
        await db_session.commit()

        await _undo_roster(db_session, org, import_id, admin)
        assert await _rows(db_session, org) == []
        assert await db_session.get(Event, event_id, populate_existing=True) is None

    async def test_an_answer_changed_since_stays_when_the_time_goes(self, db_session):
        org, _, _, alice, _, _ = await _committed(db_session)
        entry = await _office_time(db_session, org, alice, _at(7, 14), _at(7, 17))
        signups = ImportedSignupService(db_session)
        await signups.recheck(org)
        rsvp = await _party_rsvp(db_session, org, alice)
        rsvp.override_duration_minutes = 90
        await db_session.commit()

        await db_session.execute(
            AdminHoursEntry.__table__.delete().where(AdminHoursEntry.id == entry)
        )
        await signups.reopen_unbacked(org, entry)

        rsvp = await _party_rsvp(db_session, org, alice)
        assert (rsvp.checked_in, rsvp.override_duration_minutes) == (True, 90)

    @pytest.mark.parametrize("answered", [True, False])
    async def test_taking_back_a_cover_takes_back_its_check_in(
        self, db_session, answered
    ):
        org, admin, _, alice, _, _ = await _committed(db_session)
        role = await _one(db_session, org, "Birthday Party", alice)
        role_id = role.id
        if answered:
            db_session.add(
                EventRSVP(
                    organization_id=org,
                    event_id=role.event_id,
                    user_id=admin,
                    status=RSVPStatus.GOING,
                )
            )
        await _office_time(db_session, org, admin, _at(7, 14), _at(7, 17))
        service = SignupReviewService(db_session)
        await service.mark_covered(org, role_id, BOTH, admin, admin)
        assert (await _party_rsvp(db_session, org, admin)).checked_in is True

        await service.reopen(org, role_id, BOTH)

        rsvp = await _party_rsvp(db_session, org, admin)
        assert (rsvp is not None) is answered
        assert not (rsvp and rsvp.checked_in)

    @pytest.mark.parametrize("crew", [False, True])
    @pytest.mark.parametrize(
        "answer", [RSVPStatus.NOT_GOING, RSVPStatus.MAYBE, RSVPStatus.WAITLISTED]
    )
    async def test_a_cover_checked_in_by_recorded_time_is_going(
        self, db_session, answer, crew
    ):
        org, admin, _, _, bob, _ = await _committed(db_session)
        place = await _one(db_session, org, "Birthday Party", bob)
        place_id, event_id = place.id, place.event_id
        changed = datetime(2020, 1, 1, tzinfo=timezone.utc)
        db_session.add(
            EventRSVP(
                organization_id=org,
                event_id=event_id,
                user_id=admin,
                status=answer,
                is_volunteer=crew,
                updated_at=changed,
            )
        )
        await _office_time(db_session, org, admin, _at(7, 14), _at(7, 17))
        service = SignupReviewService(db_session)

        await service.mark_covered(org, place_id, BOTH, admin, admin)

        rsvp = await _party_rsvp(db_session, org, admin)
        assert (rsvp.checked_in, rsvp.status) == (True, RSVPStatus.GOING)
        assert as_utc(rsvp.updated_at) == changed

        await service.reopen(org, place_id, BOTH)

        rsvp = await _party_rsvp(db_session, org, admin)
        assert (rsvp.checked_in, rsvp.status) == (False, answer)
        assert rsvp.answer_before_check_in is None
        assert as_utc(rsvp.updated_at) == changed

    async def test_taking_back_a_cover_keeps_a_check_in_made_since(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        place = await _one(db_session, org, "Birthday Party", bob)
        place_id, event_id = place.id, place.event_id
        service = SignupReviewService(db_session)
        await service.mark_covered(org, place_id, BOTH, admin, admin)
        await db_session.execute(
            update(Event)
            .where(Event.id == event_id)
            .values(attendance_finalized_at=None)
        )
        _, problem = await EventService(db_session).manager_add_attendee(
            event_id, admin, org, bob, checked_in=True
        )
        assert problem is None

        await service.reopen(org, place_id, BOTH)

        rsvp = await _party_rsvp(db_session, org, admin)
        assert rsvp is not None
        assert rsvp.checked_in is True

    async def test_taking_back_a_cover_keeps_the_members_own_later_check_in(
        self, db_session
    ):
        org, admin, _, _, bob, _ = await _committed(db_session)
        place = await _one(db_session, org, "Birthday Party", bob)
        place_id, event_id = place.id, place.event_id
        (await _party_rsvp(db_session, org, bob)).status = RSVPStatus.MAYBE
        await db_session.commit()
        service = SignupReviewService(db_session)
        await service.mark_covered(org, place_id, BOTH, admin, admin)
        await db_session.execute(
            update(Event)
            .where(Event.id == event_id)
            .values(attendance_finalized_at=None)
        )
        _, problem = await EventService(db_session).manager_add_attendee(
            event_id, bob, org, admin, checked_in=True
        )
        assert problem is None

        await service.reopen(org, place_id, BOTH)

        rsvp = await _party_rsvp(db_session, org, bob)
        assert (rsvp.checked_in, rsvp.status) == (True, RSVPStatus.GOING)
        # What a postponement would restore is the answer they gave.
        assert rsvp.answer_before_check_in == "maybe"

    async def test_reopening_keeps_what_an_officer_has_said_of_the_seat_since(
        self, db_session
    ):
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "LA106 Day Staff", bob)
        row_id, seat_id = row.id, row.shift_assignment_id
        service = SignupReviewService(db_session)
        await service.mark_absent(org, [row_id], BOTH, admin)
        seat = await db_session.get(ShiftAssignment, seat_id, populate_existing=True)
        seat.assignment_status = AssignmentStatus.DECLINED
        await db_session.commit()

        await service.reopen(org, row_id, BOTH)

        seat = await db_session.get(ShiftAssignment, seat_id, populate_existing=True)
        assert seat.assignment_status == AssignmentStatus.DECLINED

    @pytest.mark.parametrize("later", [0, 1])
    async def test_a_matched_cover_of_a_role_and_then_a_place(self, db_session, later):
        org, admin, _, alice, bob, _ = await _committed(db_session)
        role = (await _one(db_session, org, "Birthday Party", alice)).id
        # The place may come from a roster that gives the event other hours.
        his = await _one(db_session, org, "Birthday Party", bob)
        his.starts_at = as_utc(his.starts_at) + timedelta(hours=later)
        await db_session.commit()
        place = (await _one(db_session, org, "Birthday Party", bob)).id
        await _office_time(db_session, org, admin, _at(7, 14), _at(7, 17))
        service = SignupReviewService(db_session)
        await service.mark_covered(org, role, BOTH, admin, admin)
        await service.mark_covered(org, place, BOTH, admin, admin)

        await service.reopen(org, role, BOTH)
        assert (await _party_rsvp(db_session, org, admin)).checked_in is True
        await service.reopen(org, place, BOTH)

        assert await _party_rsvp(db_session, org, admin) is None
        assert admin not in {r.user_id for r in await _rows(db_session, org)}

    async def test_a_members_own_outside_shift_waits_for_an_officer(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        entry_id = await _outside_shift(db_session, org, bob, vouched_for=False)
        service = ExternalShiftHoursService(db_session)
        signups = ImportedSignupService(db_session)

        await service.update_own(
            org, bob, entry_id, {"shift_date": date(2016, 5, 7), "hours": 3}
        )
        # Entered since the question was asked, so only the review is missing.
        await db_session.execute(
            update(ExternalShiftHours)
            .where(ExternalShiftHours.id == entry_id)
            .values(created_at=NOW + timedelta(hours=1))
        )
        assert await signups.recheck(org) == 0
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

        await service.reject(org, entry_id, admin, "Which unit?")
        await service.restore(org, entry_id, admin)
        assert (await _one(db_session, org, "Birthday Party", bob)).status == "matched"

    async def test_an_imported_outside_shift_counts_until_the_member_edits_it(
        self, db_session
    ):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        entry_id = await _outside_shift(db_session, org, bob)
        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)
        assert (await _one(db_session, org, "Birthday Party", bob)).status == "matched"
        service = ExternalShiftHoursService(db_session)

        # As the form sends it: every field, the times unchanged.
        await service.update_own(
            org,
            bob,
            entry_id,
            {
                "notes": "With the new crew",
                "start_at": _at(7, 14),
                "end_at": _at(7, 17),
            },
        )
        # Undoing some other import of hours weighs every match again.
        assert await ImportedSignupService(db_session).reopen_unbacked(org) == 0
        assert (await _one(db_session, org, "Birthday Party", bob)).status == "matched"

        await service.update_own(
            org, bob, entry_id, {"shift_date": date(2016, 5, 7), "hours": 2}
        )
        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

    @pytest.mark.parametrize("reviewer", ["nobody", "themselves"])
    async def test_office_time_nobody_else_approved_is_not_evidence(
        self, db_session, reviewer
    ):
        org, _, _, _, bob, _ = await _committed(db_session)
        entry = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        await db_session.execute(
            update(AdminHoursEntry)
            .where(AdminHoursEntry.id == entry)
            .values(
                entry_method=AdminHoursEntryMethod.MANUAL,
                approved_by=bob if reviewer == "themselves" else None,
            )
        )
        assert await ImportedSignupService(db_session).recheck(org) == 0

    async def _outreach(self, db, org, admin, bob, shares=1, approved=True):
        """An afternoon's outreach by Bob that the department credits as
        ``shares`` entries, each showing the whole afternoon."""
        kind = CrrActivityType(
            id=_uid(), organization_id=org, code="tour", name="Station tour"
        )
        db.add(kind)
        await db.flush()
        activity = CrrActivity(
            id=_uid(),
            organization_id=org,
            activity_type_id=kind.id,
            occurred_at=_at(7, 14),
            recorded_by=admin,
        )
        db.add(activity)
        await db.flush()
        entries = [
            await _office_time(db, org, bob, _at(7, 14), _at(7, 17))
            for _ in range(shares)
        ]
        await db.execute(
            update(AdminHoursEntry)
            .where(AdminHoursEntry.id.in_(entries))
            .values(
                entry_method=AdminHoursEntryMethod.CRR_ACTIVITY,
                source_crr_activity_id=activity.id,
                approved_by=admin if approved else None,
            )
        )
        return activity.id, entries

    @pytest.mark.parametrize("approved", [True, False])
    async def test_outreach_counts_once_somebody_has_approved_it(
        self, db_session, approved
    ):
        """Any member who may record outreach can log it for another, so the
        recorder alone does not stand behind it."""
        org, admin, _, _, bob, _ = await _committed(db_session)
        await self._outreach(db_session, org, admin, bob, approved=approved)
        assert await ImportedSignupService(db_session).recheck(org) == int(approved)

    @pytest.mark.parametrize("later", [True, False])
    async def test_one_outreach_activity_answers_one_sign_up(
        self, db_session, monkeypatch, later
    ):
        _roster(
            monkeypatch,
            seats=["505,9,Attendee,102,Bob Diaz,0"],
            events=["505,2016-05-07,1100,1400,Meeting Hall,Birthday Party"],
        )
        org, admin, _, _, bob, _ = await _committed(db_session)
        _, (first, second) = await self._outreach(db_session, org, admin, bob, shares=2)
        signups = ImportedSignupService(db_session)

        if later:
            assert await signups.recheck_records(org, {first: bob}) == 1
            assert await signups.recheck_records(org, {second: bob}) == 0
        else:
            assert await signups.recheck(org) == 1

    async def test_outreach_deleted_after_it_answered(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        activity, _ = await self._outreach(db_session, org, admin, bob)
        assert await ImportedSignupService(db_session).recheck(org) == 1
        assert (await _party_rsvp(db_session, org, bob)).checked_in is True

        await CrrActivityService(db_session).delete(org, activity)

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

    async def test_a_class_submission_nobody_reviewed_is_not_evidence(self, db_session):
        org, _, _, _, bob, _ = await _committed(db_session)
        service = TrainingSubmissionService(db_session)
        config = await service.get_config(org)
        config.require_approval = False
        await db_session.commit()

        submission = await service.create_submission(
            organization_id=org,
            submitted_by=bob,
            course_name="Pump Operations",
            training_type="continuing_education",
            completion_date=date(2016, 5, 7),
            hours_completed=3,
        )

        assert submission.training_record_id is not None
        assert await ImportedSignupService(db_session).recheck(org) == 0
        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"

    async def test_corrected_shift_hours_may_answer_another_sign_up(
        self, db_session, monkeypatch
    ):
        _roster(
            monkeypatch,
            seats=["505,9,Attendee,102,Bob Diaz,0"],
            events=["505,2016-05-09,1000,1300,Meeting Hall,Birthday Party"],
        )
        org, _, _, _, bob, _ = await _committed(db_session)
        shift = await _hours_entry(db_session, org, bob, _at(7, 14), _at(7, 17))
        shift.is_finalized = False
        await db_session.commit()
        await ImportedSignupService(db_session).recheck(org)

        async def _parties():
            return [
                r.status
                for r in await _rows(db_session, org)
                if (r.activity, r.user_id) == ("Birthday Party", bob)
            ]

        assert await _parties() == ["matched", "open"]
        row = await _one(db_session, org, "Birthday Party", bob)

        _, error = await SchedulingService(db_session).update_attendance(
            row.matched_record_id,
            org,
            {"checked_in_at": _at(9, 14), "checked_out_at": _at(9, 17)},
        )
        assert error is None
        assert await _parties() == ["open", "matched"]

    async def test_a_closed_event_does_not_use_up_time_another_needs(
        self, db_session, monkeypatch
    ):
        _roster(
            monkeypatch,
            seats=["505,9,Attendee,102,Bob Diaz,0"],
            events=["505,2016-05-07,1200,1500,Meeting Hall,Birthday Party"],
        )
        org, _, _, _, bob, _ = await _committed(db_session)
        first, second = [
            r
            for r in await _rows(db_session, org)
            if (r.activity, r.user_id) == ("Birthday Party", bob)
        ]
        event = await db_session.get(Event, first.event_id)
        event.attendance_finalized_at = as_utc(event.created_at) + timedelta(hours=1)
        await db_session.commit()
        # All of the closed event, and an hour of the other.
        await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))

        assert await ImportedSignupService(db_session).recheck(org) == 1
        await db_session.refresh(first)
        await db_session.refresh(second)
        assert (first.status, second.status) == ("open", "matched")

    @pytest.mark.parametrize("stale_pair", [False, True])
    async def test_a_closed_event_leaves_shift_hours_to_a_sign_up_added_since(
        self, db_session, monkeypatch, stale_pair
    ):
        org, admin, import_id, _, bob, _ = await _committed(db_session)
        first = await _one(db_session, org, "Birthday Party", bob)
        event = await db_session.get(Event, first.event_id)
        event.attendance_finalized_at = as_utc(event.created_at) + timedelta(hours=1)
        await db_session.commit()
        if stale_pair:
            # Paired by hand with hours that have since been removed.
            shift = await _hours_entry(db_session, org, bob, _at(7, 14), _at(7, 17))
            gone = await db_session.scalar(
                select(ShiftAttendance.id).where(ShiftAttendance.shift_id == shift.id)
            )
            await HistoricalStaffingCommitService(db_session).update_leftovers(
                org, import_id, {first.seat_key: gone}, {}
            )
            await db_session.execute(
                ShiftAttendance.__table__.delete().where(ShiftAttendance.id == gone)
            )
            await db_session.commit()
        # All of the closed event, and an hour of the one added since.
        await _hours_entry(db_session, org, bob, _at(7, 14), _at(7, 17))
        _roster(
            monkeypatch,
            seats=["505,9,Attendee,102,Bob Diaz,0"],
            events=["505,2016-05-07,1200,1500,Meeting Hall,Birthday Party"],
        )
        staffing = HistoricalStaffingService(db_session)
        for role, text_ in (
            ("seats", staffing_sample.SEATS_CSV),
            ("events", staffing_sample.EVENTS_CSV),
        ):
            await staffing.upload(org, import_id, role, f"{role}.csv", text_, admin)

        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)

        parties = {
            r.seat_key == first.seat_key: r
            for r in await _rows(db_session, org)
            if (r.activity, r.user_id) == ("Birthday Party", bob)
        }
        assert parties[True].status == "open"
        assert parties[False].status == "matched"
        paired = await ImportedSignupService(db_session).paired_by_rosters(
            org, besides=""
        )
        assert first.seat_key not in {key for _, key in paired.values()}

    async def test_time_corrected_after_the_event_closed_still_answers(
        self, db_session
    ):
        org, _, _, _, bob, _ = await _committed(db_session)
        shift = await _hours_entry(db_session, org, bob, _at(7, 14), _at(7, 17))
        shift.is_finalized = False
        await db_session.commit()
        await ImportedSignupService(db_session).recheck(org)
        row = await _one(db_session, org, "Birthday Party", bob)
        event = await db_session.get(Event, row.event_id)
        event.attendance_finalized_at = as_utc(event.created_at) + timedelta(hours=1)
        await db_session.commit()

        await SchedulingService(db_session).update_attendance(
            row.matched_record_id, org, {"checked_out_at": _at(7, 16)}
        )

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "matched"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is True

    async def test_undo_keeps_attendance_an_officer_closed_right_away(self, db_session):
        org, admin, import_id, alice, _, _ = await _committed(db_session)
        await _office_time(db_session, org, alice, _at(7, 14), _at(7, 17))
        await ImportedSignupService(db_session).recheck(org)
        rsvp = await _party_rsvp(db_session, org, alice)
        rsvp.attendance_duration_minutes = 180
        await db_session.commit()

        await _undo_roster(db_session, org, import_id, admin)

        assert (await _party_rsvp(db_session, org, alice)).checked_in is True

    async def test_an_approved_class_submission_answers(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        submission = TrainingSubmission(
            id=_uid(),
            organization_id=org,
            submitted_by=bob,
            course_name="Pump Operations",
            training_type=TrainingType.CONTINUING_EDUCATION,
            completion_date=date(2016, 5, 7),
            hours_completed=3,
            status=SubmissionStatus.PENDING_REVIEW,
        )
        db_session.add(submission)
        await db_session.commit()

        await TrainingSubmissionService(db_session).review_submission(
            submission_id=submission.id,
            reviewer_id=admin,
            action="approve",
            organization_id=org,
        )

        row = await _one(db_session, org, "Birthday Party", bob)
        assert (row.status, row.matched_kind) == ("matched", "training_record")
        assert (await _party_rsvp(db_session, org, bob)).checked_in is True

    async def test_approving_hours_leaves_a_closed_event_alone(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "Birthday Party", bob)
        event = await db_session.get(Event, row.event_id)
        event.attendance_finalized_at = as_utc(event.created_at) + timedelta(hours=1)
        await db_session.commit()
        entry = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))

        assert (
            await ImportedSignupService(db_session).recheck_records(org, {entry: bob})
            == 0
        )
        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

    @pytest.mark.parametrize(
        "way", ["one", "bulk", "sheet", "csv", "learning_system", "provider"]
    )
    async def test_training_added_after_the_roster_answers(self, db_session, way):
        org, admin, _, _, bob, _ = await _committed(db_session)
        officer = await db_session.get(User, admin)
        member = await db_session.get(User, bob)
        member.email = "bob@dept.test"
        await db_session.commit()
        day = date(2016, 5, 7)
        fields = {
            "user_id": bob,
            "course_name": "Pump Operations",
            "completion_date": day,
            "hours_completed": 3,
        }

        if way == "one":
            await training_api.create_record(
                TrainingRecordCreate(
                    **fields, training_type="continuing_education", status="completed"
                ),
                db_session,
                officer,
            )
        elif way == "bulk":
            done = await training_api.create_records_bulk(
                BulkTrainingRecordCreate(records=[fields]), db_session, officer
            )
            assert done.created == 1
        elif way == "sheet":
            row = HistoricalImportParsedRow(row_number=1, member_matched=True, **fields)
            done = await training_api.confirm_historical_import(
                HistoricalImportConfirmRequest(rows=[row]), db_session, officer
            )
            assert done.imported == 1
        elif way == "csv":
            text_ = (
                "memberEmail,courseName,trainingType,completionDate,hoursCompleted\n"
                "bob@dept.test,Pump Operations,continuing_education,2016-05-07,3\n"
            )
            done = await training_api.import_training_csv(
                UploadFile(io.BytesIO(text_.encode()), filename="training.csv"),
                db_session,
                officer,
            )
            assert done["success"] == 1
        elif way == "learning_system":
            db_session.add(
                XAPIStatement(
                    organization_id=org,
                    user_id=bob,
                    verb_id="http://adlnet.gov/expapi/verbs/completed",
                    object_id="https://lms.test/pump",
                    object_name="Pump Operations",
                    completion=True,
                    duration_seconds=3 * 3600,
                    statement_timestamp=_at(7, 17),
                    raw_statement={},
                )
            )
            await db_session.flush()
            assert await XAPIService(db_session).process_unprocessed(org) == 1
        else:
            provider = ExternalTrainingProvider(
                organization_id=org,
                name="Provider",
                provider_type=ExternalProviderType.TARGET_SOLUTIONS,
            )
            db_session.add(provider)
            await db_session.flush()
            staged = ExternalTrainingImport(
                organization_id=org,
                provider_id=provider.id,
                user_id=bob,
                external_record_id="T-1",
                course_title="Pump Operations",
                duration_minutes=180,
                completion_date=datetime(2016, 5, 7, tzinfo=timezone.utc),
            )
            db_session.add(staged)
            await db_session.flush()
            assert await ExternalTrainingSyncService(db_session).import_single_record(
                staged
            )

        row = await _one(db_session, org, "Birthday Party", bob)
        assert (row.status, row.matched_kind) == ("matched", "training_record")
        assert (await _party_rsvp(db_session, org, bob)).checked_in is True

    @pytest.mark.parametrize("own", [True, False])
    @pytest.mark.parametrize("way", ["upload", "statement"])
    async def test_a_report_an_officer_brought_in_for_themselves(
        self, db_session, way, own
    ):
        """Nothing stops the file naming the officer who uploads it."""
        org, admin, _, _, bob, _ = await _committed(db_session)
        (await db_session.get(User, bob)).membership_number = "77"
        await db_session.commit()
        by = bob if own else admin
        if way == "upload":
            provider = ExternalTrainingProvider(
                organization_id=org,
                name="Provider",
                provider_type=ExternalProviderType.TARGET_SOLUTIONS,
            )
            db_session.add(provider)
            await db_session.flush()
            _, created, _ = await ExternalTrainingSyncService(
                db_session
            ).upload_target_solutions_report(
                provider,
                "Employee ID,Email,Transcript ID,Assignment Name,Completion Date,"
                "Duration (hours)\n77,,1,Pump Operations,05/07/2016,3\n",
                by,
            )
            assert created == 1
        else:
            db_session.add(
                XAPIStatement(
                    organization_id=org,
                    user_id=bob,
                    verb_id="http://adlnet.gov/expapi/verbs/completed",
                    object_id="https://lms.test/pump",
                    object_name="Pump Operations",
                    completion=True,
                    duration_seconds=3 * 3600,
                    statement_timestamp=_at(7, 17),
                    raw_statement={},
                )
            )
            await db_session.flush()
            service = XAPIService(db_session)
            assert await service.process_unprocessed(org, created_by=by) == 1

        row = await _one(db_session, org, "Birthday Party", bob)
        assert row.status == ("open" if own else "matched")
        assert (await _party_rsvp(db_session, org, bob)).checked_in is not own

    async def test_hours_from_a_course_mapping_come_and_go(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        course = TrainingCourse(
            organization_id=org,
            name="Pump Operations",
            training_type=TrainingType.CONTINUING_EDUCATION,
            duration_hours=3,
            credit_hours=3,
        )
        provider = ExternalTrainingProvider(
            organization_id=org,
            name="Provider",
            provider_type=ExternalProviderType.TARGET_SOLUTIONS,
        )
        db_session.add_all([course, provider])
        await db_session.flush()
        mapping = ExternalCourseMapping(
            organization_id=org,
            provider_id=provider.id,
            external_course_id="C-1",
            external_course_name="Pump Operations",
        )
        staged = ExternalTrainingImport(
            organization_id=org,
            provider_id=provider.id,
            user_id=bob,
            external_record_id="T-1",
            external_course_id="C-1",
            course_title="Pump Operations",
            completion_date=datetime(2016, 5, 7, tzinfo=timezone.utc),
        )
        db_session.add_all([mapping, staged])
        await db_session.flush()
        assert await ExternalTrainingSyncService(db_session).import_single_record(
            staged
        )

        async def answered():
            row = await _one(db_session, org, "Birthday Party", bob)
            rsvp = await _party_rsvp(db_session, org, bob)
            return row.status, rsvp.checked_in

        assert await answered() == ("open", False)
        await apply_course_mapping(db_session, mapping, course.id, admin)
        assert await answered() == ("matched", True)
        await apply_course_mapping(db_session, mapping, None, admin)
        assert await answered() == ("open", False)

    async def test_a_voided_class_no_longer_answers(self, db_session):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        record = TrainingRecord(
            id=_uid(),
            organization_id=org,
            user_id=bob,
            course_name="Pump Operations",
            training_type=TrainingType.CONTINUING_EDUCATION,
            completion_date=date(2016, 5, 7),
            hours_completed=3,
            status=TrainingStatus.COMPLETED,
        )
        db_session.add(record)
        await db_session.commit()
        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)
        signups = ImportedSignupService(db_session)
        assert await signups.reopen_unbacked(org) == 0

        record.status = TrainingStatus.CANCELLED
        record.voided_at = NOW
        assert await signups.reopen_unbacked(org, record.id) == 1

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

    @pytest.mark.parametrize("with_details", [True, False])
    async def test_credit_a_training_event_gave_is_followed(
        self, db_session, with_details
    ):
        """Finalizing the event again can move, withdraw or restore the credit
        that answered an imported sign-up."""
        org, admin, _, _, bob, _ = await _committed(db_session)
        event = Event(
            id=_uid(),
            organization_id=org,
            title="Pump Operations",
            event_type=EventType.TRAINING,
            start_datetime=_at(7, 14),
            end_datetime=_at(7, 17),
        )
        db_session.add(event)
        await db_session.flush()
        session = TrainingSession(
            id=_uid(),
            organization_id=org,
            event_id=event.id,
            course_name="Pump Operations",
            training_type=TrainingType.CONTINUING_EDUCATION,
            credit_hours=3,
        )
        if with_details:
            db_session.add(session)
        db_session.add(
            EventRSVP(
                organization_id=org,
                event_id=event.id,
                user_id=bob,
                status=RSVPStatus.GOING,
                checked_in=True,
            )
        )
        await db_session.commit()
        service = TrainingSessionService(db_session)
        event_id, session_id = event.id, session.id

        async def _credit(day, hour=14):
            event = await db_session.get(Event, event_id)
            event.start_datetime = _at(day, hour)
            event.end_datetime = _at(day, hour + 3)
            await db_session.flush()
            if with_details:
                await service._finalize_training_records(
                    SimpleNamespace(
                        id=None, training_session_id=session_id, event_id=event_id
                    ),
                    [SimpleNamespace(user_id=bob, override_duration_minutes=None)],
                    admin,
                    {bob: 180},
                )
            else:
                await service._write_sessionless_records(
                    event, {bob: 180}, date(2016, 5, day), admin, org, NOW
                )
            await db_session.commit()

        async def _standing():
            row = await _one(db_session, org, "Birthday Party", bob)
            return row.status, (await _party_rsvp(db_session, org, bob)).checked_in

        await _credit(7)
        assert await _standing() == ("matched", True)

        await _credit(20)
        assert await _standing() == ("open", False)

        # The same day as the party, and over before it began.
        await _credit(7, 8)
        assert await _standing() == ("open", False)

        await _credit(7)
        assert await _standing() == ("matched", True)

        # Moved off it again: the record's own date and hours stay the same.
        await _credit(7, 8)
        assert await _standing() == ("open", False)

        await _credit(7)
        assert await _standing() == ("matched", True)

        await service.void_event_records(event_id, org)
        assert await _standing() == ("open", False)

        await _credit(7)
        assert await _standing() == ("matched", True)

    @pytest.mark.parametrize(
        ("arrived", "status"),
        [(None, "matched"), (_at(7, 16), "open"), (_at(9, 9), "matched")],
    )
    async def test_event_credit_runs_from_when_the_member_came(
        self, db_session, arrived, status
    ):
        """A check-in during the class dates its time; one written later by an
        officer does not."""
        org, _, _, _, bob, _ = await _committed(db_session)
        party = await _one(db_session, org, "Birthday Party", bob)
        party.starts_at, party.ends_at = _at(7, 14), _at(7, 16)
        event = Event(
            id=_uid(),
            organization_id=org,
            title="Pump Operations",
            event_type=EventType.TRAINING,
            start_datetime=_at(7, 14),
            end_datetime=_at(7, 18),
        )
        db_session.add(event)
        await db_session.flush()
        db_session.add_all(
            [
                EventRSVP(
                    organization_id=org,
                    event_id=event.id,
                    user_id=bob,
                    status=RSVPStatus.GOING,
                    checked_in=True,
                    checked_in_at=arrived,
                ),
                TrainingRecord(
                    id=_uid(),
                    organization_id=org,
                    user_id=bob,
                    source_event_id=event.id,
                    course_name="Pump Operations",
                    training_type=TrainingType.CONTINUING_EDUCATION,
                    completion_date=date(2016, 5, 7),
                    hours_completed=2,
                    status=TrainingStatus.COMPLETED,
                ),
            ]
        )
        await db_session.commit()
        record_id = await db_session.scalar(
            select(TrainingRecord.id).where(TrainingRecord.source_event_id == event.id)
        )

        await ImportedSignupService(db_session).recheck_records(org, {record_id: bob})

        assert (await _one(db_session, org, "Birthday Party", bob)).status == status

        # The class was on another day, whatever the record's event says.
        await db_session.execute(
            update(TrainingRecord)
            .where(TrainingRecord.id == record_id)
            .values(completion_date=date(2016, 5, 20))
        )
        await ImportedSignupService(db_session).record_changed(org, record_id, bob)
        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"

    @pytest.mark.parametrize(
        ("began", "tapped", "corrected", "party", "status"),
        [
            # A class that began two hours late credits nobody for the wait.
            (_at(7, 16), _at(7, 14), None, (14, 16), "open"),
            (_at(7, 16), _at(7, 14), None, (16, 18), "matched"),
            # An officer's correction stands, before the scheduled start too.
            (None, _at(7, 14), _at(7, 12), (12, 14), "matched"),
            (None, _at(7, 14), _at(7, 12), (14, 16), "open"),
        ],
    )
    async def test_event_credit_is_dated_as_it_was_credited(
        self, db_session, began, tapped, corrected, party, status
    ):
        org, _, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "Birthday Party", bob)
        row.starts_at, row.ends_at = _at(7, party[0]), _at(7, party[1])
        held = await db_session.get(Event, row.event_id)
        held.start_datetime, held.end_datetime = row.starts_at, row.ends_at
        event = Event(
            id=_uid(),
            organization_id=org,
            title="Pump Operations",
            event_type=EventType.TRAINING,
            start_datetime=_at(7, 14),
            actual_start_time=began,
            end_datetime=_at(7, 18),
        )
        record = TrainingRecord(
            id=_uid(),
            organization_id=org,
            user_id=bob,
            source_event_id=event.id,
            course_name="Pump Operations",
            training_type=TrainingType.CONTINUING_EDUCATION,
            completion_date=date(2016, 5, 7),
            hours_completed=2,
            status=TrainingStatus.COMPLETED,
        )
        record_id = record.id
        db_session.add(event)
        await db_session.flush()
        db_session.add_all(
            [
                EventRSVP(
                    organization_id=org,
                    event_id=event.id,
                    user_id=bob,
                    status=RSVPStatus.GOING,
                    checked_in=True,
                    checked_in_at=tapped,
                    override_check_in_at=corrected,
                ),
                record,
            ]
        )
        await db_session.commit()

        await ImportedSignupService(db_session).recheck_records(org, {record_id: bob})

        assert (await _one(db_session, org, "Birthday Party", bob)).status == status

    async def test_a_class_filed_under_an_imported_drill_has_only_a_date(
        self, db_session
    ):
        """The drills step gives a drill nobody timed an assumed start, and
        points the members' classes at it. It writes no check-ins."""
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        drill = Event(
            id=_uid(),
            organization_id=org,
            title="Company Drill",
            event_type=EventType.TRAINING,
            start_datetime=_at(2, 12),
            end_datetime=_at(2, 22),
        )
        db_session.add(drill)
        await db_session.flush()
        db_session.add(
            TrainingRecord(
                id=_uid(),
                organization_id=org,
                user_id=bob,
                source_event_id=drill.id,
                course_name="Company Drill",
                training_type=TrainingType.CONTINUING_EDUCATION,
                completion_date=date(2016, 5, 2),
                hours_completed=10,
                status=TrainingStatus.COMPLETED,
            )
        )
        await db_session.commit()

        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)

        assert (await _one(db_session, org, "LA106 Day Staff", bob)).status == "open"

    async def test_deleted_time_leaves_it_to_other_time(self, db_session):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        first = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        second = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 15))
        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)
        signups = ImportedSignupService(db_session)

        async def _delete(entry):
            await db_session.execute(
                AdminHoursEntry.__table__.delete().where(AdminHoursEntry.id == entry)
            )
            return await signups.reopen_unbacked(org, entry)

        await _delete(first)
        row = await _one(db_session, org, "Birthday Party", bob)
        assert (row.status, row.matched_record_id) == ("matched", second)
        assert (await _party_rsvp(db_session, org, bob)).checked_in is True

        await _delete(second)
        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

    async def test_hours_nobody_has_approved_are_not_evidence(self, db_session):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        entry = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        await db_session.execute(
            update(AdminHoursEntry)
            .where(AdminHoursEntry.id == entry)
            .values(status=AdminHoursEntryStatus.PENDING)
        )
        await db_session.commit()

        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert not (await _party_rsvp(db_session, org, bob)).checked_in

    async def test_an_event_an_officer_closed_has_to_be_reopened_there(
        self, db_session
    ):
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "Birthday Party", bob)
        review_id, event_id = row.id, row.event_id
        event = await db_session.get(Event, event_id)
        event.attendance_finalized_at = as_utc(event.created_at) + timedelta(hours=1)
        await db_session.commit()
        service = SignupReviewService(db_session)

        with pytest.raises(ValueError, match="Reopen it on the event first"):
            await service.record_time(
                org, review_id, BOTH, admin, _at(7, 14), _at(7, 17)
            )
        with pytest.raises(ValueError, match="Reopen it on the event first"):
            await service.mark_covered(org, review_id, BOTH, admin, admin)
        await db_session.rollback()

        event = await db_session.get(Event, event_id, populate_existing=True)
        event.attendance_finalized_at = None
        await db_session.commit()
        await service.record_time(org, review_id, BOTH, admin, _at(7, 14), _at(7, 17))
        assert (await _party_rsvp(db_session, org, bob)).checked_in is True

    @pytest.mark.parametrize("how", ["postponed", "cancelled"])
    async def test_an_event_called_off_is_not_attended(self, db_session, how):
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "Birthday Party", bob)
        review_id = row.id
        event = await db_session.get(Event, row.event_id)
        event.attendance_finalized_at = None
        await db_session.commit()
        later = NOW.replace(microsecond=0) + timedelta(days=30)
        events = EventService(db_session)
        if how == "postponed":
            await events.postpone_event(
                row.event_id,
                org,
                later,
                later + timedelta(hours=3),
                "Storm",
                send_notifications=False,
            )
        else:
            await events.cancel_event(
                row.event_id, org, "Storm", send_notifications=False
            )
        entry = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        signups = ImportedSignupService(db_session)

        assert await signups.recheck_records(org, {entry: bob}) == 0
        assert await signups.recheck(org) == 0
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False
        service = SignupReviewService(db_session)
        with pytest.raises(ValueError, match=f"has been {how}"):
            await service.record_time(
                org, review_id, BOTH, admin, _at(7, 14), _at(7, 17)
            )
        with pytest.raises(ValueError, match=f"has been {how}"):
            await service.mark_covered(org, review_id, BOTH, admin, admin)
        assert await service.dismiss(org, [review_id], BOTH, admin) == 1

    async def test_an_event_closed_again_right_after_the_import_is_closed(
        self, db_session
    ):
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "Birthday Party", bob)
        review_id = row.id
        event = await db_session.get(Event, row.event_id, populate_existing=True)
        assert event.attendance_finalized_at == event.created_at
        event.attendance_finalized_at += timedelta(seconds=5)
        await db_session.commit()
        entry = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))

        signups = ImportedSignupService(db_session)
        assert await signups.recheck_records(org, {entry: bob}) == 0
        with pytest.raises(ValueError, match="finalized since the import"):
            await SignupReviewService(db_session).record_time(
                org, review_id, BOTH, admin, _at(7, 14), _at(7, 17)
            )

    async def test_an_event_moved_in_the_editor_is_not_attended(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "Birthday Party", bob)
        review_id = row.id
        event = await db_session.get(Event, row.event_id)
        event.attendance_finalized_at = None
        event.start_datetime += timedelta(days=30)
        event.end_datetime += timedelta(days=30)
        await db_session.commit()
        entry = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        signups = ImportedSignupService(db_session)

        assert await signups.recheck_records(org, {entry: bob}) == 0
        assert await signups.back(row, _entry(OFFICE, entry)) is False
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False
        service = SignupReviewService(db_session)
        with pytest.raises(ValueError, match="has been moved"):
            await service.record_time(
                org, review_id, BOTH, admin, _at(7, 14), _at(7, 17)
            )
        with pytest.raises(ValueError, match="has been moved"):
            await service.mark_covered(org, review_id, BOTH, admin, admin)
        assert await service.dismiss(org, [review_id], BOTH, admin) == 1

    @pytest.mark.parametrize(("days", "held"), [(0, True), (1, False), (-1, False)])
    async def test_a_sign_up_with_only_a_date_takes_any_hours_that_day(
        self, db_session, monkeypatch, days, held
    ):
        """Its midnight start is a filler, so an officer who gives the event
        its real hours has not moved it."""
        _roster(
            monkeypatch,
            seats=["505,9,Attendee,102,Bob Diaz,0"],
            events=["505,2016-05-10,,,Meeting Hall,Birthday Party"],
        )
        org, admin, import_id = await _setup(db_session)
        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)
        bob = await _user(db_session, org, "102")
        row = next(
            r
            for r in await _rows(db_session, org)
            if r.user_id == bob and not r.has_times
        )
        review_id, event_id = row.id, row.event_id
        event = await db_session.get(Event, event_id)
        event.attendance_finalized_at = None
        event.start_datetime = _at(10 + days, 18)
        event.end_datetime = _at(10 + days, 21)
        await db_session.commit()
        service = SignupReviewService(db_session)

        if not held:
            with pytest.raises(ValueError, match="has been moved"):
                await service.record_time(
                    org, review_id, BOTH, admin, _at(10, 18), _at(10, 21)
                )
            return
        await service.record_time(org, review_id, BOTH, admin, _at(10, 18), _at(10, 21))
        assert await db_session.scalar(
            select(EventRSVP.checked_in).where(
                EventRSVP.event_id == event_id, EventRSVP.user_id == bob
            )
        )

    async def test_a_cancelled_shift_takes_no_attendance(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "LA106 Day Staff", bob)
        review_id = row.id
        seat = await db_session.get(ShiftAssignment, row.shift_assignment_id)
        shift = await db_session.get(Shift, seat.shift_id)
        shift.status = ShiftStatus.CANCELLED
        await db_session.commit()
        service = SignupReviewService(db_session)

        with pytest.raises(ValueError, match="has been cancelled"):
            await service.record_time(
                org, review_id, BOTH, admin, _at(2, 12), _at(2, 20)
            )
        with pytest.raises(ValueError, match="has been cancelled"):
            await service.mark_covered(org, review_id, BOTH, admin, admin)
        assert await service.dismiss(org, [review_id], BOTH, admin) == 1

    async def test_a_cancelled_event_still_gives_up_a_check_in(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        entry = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        signups = ImportedSignupService(db_session)
        assert await signups.recheck_records(org, {entry: bob}) == 1
        row = await _one(db_session, org, "Birthday Party", bob)
        review_id = row.id
        event = await db_session.get(Event, row.event_id)
        event.attendance_finalized_at = None
        event.is_cancelled = True
        await db_session.execute(
            AdminHoursEntry.__table__.delete().where(AdminHoursEntry.id == entry)
        )
        await db_session.commit()

        assert await signups.reopen_unbacked(org, entry) == 1

        assert (await _party_rsvp(db_session, org, bob)).checked_in is False
        service = SignupReviewService(db_session)
        assert await service.mark_absent(org, [review_id], BOTH, admin) == 1

    @pytest.mark.parametrize("order", [(0, 1), (1, 0)])
    async def test_a_check_in_shared_by_sign_ups_that_start_apart(
        self, db_session, order
    ):
        """Whichever loses its time last takes the check-in with it."""
        org, _, _, _, bob, _ = await _committed(db_session)
        signups = ImportedSignupService(db_session)
        entries = [
            await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17)),
            await _office_time(db_session, org, bob, _at(8, 14), _at(8, 17)),
        ]
        assert await signups.recheck_records(org, {entries[0]: bob}) == 1
        row = await _one(db_session, org, "Birthday Party", bob)
        later = as_utc(row.starts_at) + timedelta(hours=1)
        db_session.add(
            ImportedSignupReview(
                organization_id=org,
                source_system="Retimed DB",
                seat_key="retimed",
                kind=SignupReviewKind.EVENT.value,
                status="matched",
                user_id=bob,
                event_id=row.event_id,
                activity="Birthday Party again",
                title="Attendee",
                starts_at=later,
                ends_at=row.ends_at,
                matched_kind=ImportedRecordKind.ADMIN_HOURS_ENTRY.value,
                matched_record_id=entries[1],
            )
        )
        await db_session.commit()

        for lost, left in zip(order, (True, False)):
            await db_session.execute(
                AdminHoursEntry.__table__.delete().where(
                    AdminHoursEntry.id == entries[lost]
                )
            )
            assert await signups.reopen_unbacked(org, entries[lost]) == 1
            assert (await _party_rsvp(db_session, org, bob)).checked_in is left

    @pytest.mark.parametrize("answered", [False, True])
    async def test_deleting_a_role_takes_back_the_check_in_it_gave(
        self, db_session, answered
    ):
        org, _, _, alice, _, _ = await _committed(db_session)
        role = await _one(db_session, org, "Birthday Party", alice)
        event_id, seat_id = role.event_id, role.shift_assignment_id
        if answered:
            db_session.add(
                EventRSVP(
                    organization_id=org,
                    event_id=event_id,
                    user_id=alice,
                    status=RSVPStatus.MAYBE,
                )
            )
        # An officer reopened the event and its sheet.
        event = await db_session.get(Event, event_id)
        event.attendance_finalized_at = None
        seat = await db_session.get(ShiftAssignment, seat_id)
        shift = await db_session.get(Shift, seat.shift_id)
        shift.is_finalized = False
        await db_session.commit()
        entry = await _office_time(db_session, org, alice, _at(7, 14), _at(7, 17))
        signups = ImportedSignupService(db_session)
        assert await signups.recheck_records(org, {entry: alice}) == 1
        await db_session.commit()
        assert (await _party_rsvp(db_session, org, alice)).checked_in is True

        done = await SchedulingService(db_session).delete_assignment(seat_id, org)

        assert done == (True, None)
        assert not [
            r
            for r in await _rows(db_session, org)
            if r.event_id == event_id and r.user_id == alice
        ]
        rsvp = await _party_rsvp(db_session, org, alice)
        assert rsvp.checked_in is False if answered else rsvp is None

    async def test_an_uninvited_importer_adds_nobody_to_a_restricted_event(
        self, db_session
    ):
        org, _, _, alice, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "Birthday Party", bob)
        event_id = row.event_id
        event = await db_session.get(Event, event_id)
        event.is_restricted = True
        rsvp = await _party_rsvp(db_session, org, bob)
        # The ledger's seat is new to the roster, so only the event stops it.
        await db_session.execute(
            delete(ImportedSourceRecord).where(
                ImportedSourceRecord.organization_id == org,
                ImportedSourceRecord.record_id == rsvp.id,
            )
        )
        await db_session.delete(rsvp)
        await db_session.commit()
        again = await _second_roster(db_session, org, alice, "FCVFD Hours DB")
        db_session.expunge_all()

        token = set_viewer(EventViewer(alice, sees_all=False))
        try:
            await HistoricalStaffingCommitService(db_session).commit(org, again, alice)
        finally:
            reset_event_viewer(token)

        assert await _party_rsvp(db_session, org, bob) is None

    @pytest.mark.parametrize("listed", [False, True])
    async def test_a_restricted_event_called_off_takes_no_check_in(
        self, db_session, listed
    ):
        """Whoever approves the time, invited to the event or not."""
        org, _, _, alice, bob, _ = await _committed(db_session)
        entry = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        row = await _one(db_session, org, "Birthday Party", bob)
        event = await db_session.get(Event, row.event_id)
        event.is_restricted = True
        event.attendance_finalized_at = None
        event.is_cancelled = True
        await db_session.commit()
        signups = ImportedSignupService(db_session)

        token = set_viewer(EventViewer(alice, sees_all=False))
        try:
            if listed:
                assert await signups.shut_out_seats([row]) == {str(row.id)}
            else:
                assert await signups._attendance_closed(row) is True
                assert await signups.recheck_records(org, {entry: bob}) == 0
        finally:
            reset_event_viewer(token)

        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

    @pytest.mark.parametrize("by_hand", [False, True])
    @pytest.mark.parametrize("answer", ["matched", "recorded"])
    async def test_undoing_a_check_in_takes_back_the_hours_it_credited(
        self, db_session, by_hand, answer
    ):
        """Hours a supervisor approved by hand go back to them instead."""
        org, admin, _, _, bob, _ = await _committed(db_session)
        signups = ImportedSignupService(db_session)
        reviews = SignupReviewService(db_session)
        review_id = (await _one(db_session, org, "Birthday Party", bob)).id
        entry = None
        if answer == "matched":
            entry = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
            assert await signups.recheck_records(org, {entry: bob}) == 1
        else:
            await reviews.record_time(
                org, review_id, BOTH, admin, _at(7, 14), _at(7, 17)
            )
        rsvp = await _party_rsvp(db_session, org, bob)
        # What finalizing the event credits, kept when it is reopened.
        credit = AdminHoursEntry(
            id=_uid(),
            organization_id=org,
            user_id=bob,
            category_id=await _category(db_session, org),
            clock_in_at=_at(7, 14),
            clock_out_at=_at(7, 17),
            duration_minutes=180,
            entry_method=AdminHoursEntryMethod.EVENT_ATTENDANCE,
            status=AdminHoursEntryStatus.APPROVED,
            approved_by=admin if by_hand else None,
            source_event_id=rsvp.event_id,
            source_rsvp_id=rsvp.id,
        )
        db_session.add(credit)
        await db_session.execute(
            AdminHoursEntry.__table__.delete().where(AdminHoursEntry.id == entry)
        )
        await db_session.commit()
        credit_id = credit.id

        if entry:
            assert await signups.reopen_unbacked(org, entry) == 1
        else:
            await reviews.reopen(org, review_id, BOTH)

        assert (await _party_rsvp(db_session, org, bob)).checked_in is False
        left = await db_session.scalar(
            select(AdminHoursEntry.status).where(AdminHoursEntry.id == credit_id)
        )
        assert left == (AdminHoursEntryStatus.PENDING if by_hand else None)

    @pytest.mark.parametrize("how", ["re-paired", "withdrawn"])
    async def test_hours_an_event_credited_outlast_a_change_of_record(
        self, db_session, how
    ):
        """Other time answers the sign-up at once, so the member was there
        throughout and the credit keeps its approval."""
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        office = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        service = HistoricalStaffingCommitService(db_session)
        await service.commit(org, import_id, admin)
        key = (await _one(db_session, org, "Birthday Party", bob)).seat_key
        rsvp = await _party_rsvp(db_session, org, bob)
        event = await db_session.get(Event, rsvp.event_id)
        event.attendance_finalized_at = None
        credit = AdminHoursEntry(
            id=_uid(),
            organization_id=org,
            user_id=bob,
            category_id=await _category(db_session, org),
            clock_in_at=_at(7, 14),
            clock_out_at=_at(7, 17),
            duration_minutes=180,
            entry_method=AdminHoursEntryMethod.EVENT_ATTENDANCE,
            status=AdminHoursEntryStatus.APPROVED,
            approved_by=admin,
            source_event_id=rsvp.event_id,
            source_rsvp_id=rsvp.id,
        )
        db_session.add(credit)
        await _hours_entry(db_session, org, bob, _at(7, 14), _at(7, 18))
        await db_session.commit()
        credit_id = credit.id
        hours = await db_session.scalar(
            select(ShiftAttendance.id).where(ShiftAttendance.user_id == bob)
        )

        if how == "re-paired":
            await service.update_leftovers(org, import_id, {key: hours}, {})
            await service.commit(org, import_id, admin)
        else:
            await db_session.execute(
                AdminHoursEntry.__table__.delete().where(AdminHoursEntry.id == office)
            )
            assert await ImportedSignupService(db_session).reopen_unbacked(org) == 0

        row = await _one(db_session, org, "Birthday Party", bob)
        assert (row.status, row.matched_record_id) == ("matched", hours)
        assert (await _party_rsvp(db_session, org, bob)).checked_in is True
        left = await db_session.scalar(
            select(AdminHoursEntry.approved_by).where(AdminHoursEntry.id == credit_id)
        )
        assert left == admin

    @pytest.mark.parametrize("again", ["recheck", "commit"])
    async def test_credit_from_the_event_itself_is_not_evidence(
        self, db_session, again
    ):
        """The event was made a Training event and finalized with the check-in
        matching gave it. That credit does not stand in for the office time the
        check-in rested on."""
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        office = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        service = HistoricalStaffingCommitService(db_session)
        await service.commit(org, import_id, admin)
        rsvp = await _party_rsvp(db_session, org, bob)
        assert rsvp.checked_in is True
        event = await db_session.get(Event, rsvp.event_id)
        event.attendance_finalized_at = None
        db_session.add(
            TrainingRecord(
                id=_uid(),
                organization_id=org,
                user_id=bob,
                source_event_id=rsvp.event_id,
                course_name="Birthday Party",
                training_type=TrainingType.CONTINUING_EDUCATION,
                completion_date=date(2016, 5, 7),
                hours_completed=3,
                status=TrainingStatus.COMPLETED,
            )
        )
        await db_session.execute(
            AdminHoursEntry.__table__.delete().where(AdminHoursEntry.id == office)
        )
        await db_session.commit()

        assert await ImportedSignupService(db_session).reopen_unbacked(org) == 1
        if again == "commit":
            await service.commit(org, import_id, admin)
        else:
            row = await _one(db_session, org, "Birthday Party", bob)
            await ImportedSignupService(db_session).answer_from_records(row)

        assert (await _one(db_session, org, "Birthday Party", bob)).status == "open"
        assert (await _party_rsvp(db_session, org, bob)).checked_in is False

    @pytest.mark.parametrize("before", [True, False])
    async def test_a_role_and_a_place_at_one_event(
        self, db_session, monkeypatch, before
    ):
        _roster(monkeypatch, seats=["502,8,Attendee,101,Alice Ng,0"])
        org, admin, import_id = await _setup(db_session)
        alice = await _user(db_session, org, "101")
        service = HistoricalStaffingCommitService(db_session)
        signups = ImportedSignupService(db_session)
        if not before:
            await service.commit(org, import_id, admin)
        entry = await _office_time(db_session, org, alice, _at(7, 14), _at(7, 17))
        if before:
            await service.commit(org, import_id, admin)
        else:
            assert await signups.recheck(org) == 1
        row = await _one(db_session, org, "Birthday Party", alice)
        assert (row.status, row.event_rsvp_id) == ("matched", None)
        assert (await _party_rsvp(db_session, org, alice)).checked_in is True

        await db_session.execute(
            AdminHoursEntry.__table__.delete().where(AdminHoursEntry.id == entry)
        )
        await signups.reopen_unbacked(org)
        assert (await _party_rsvp(db_session, org, alice)).checked_in is False

    async def test_a_seat_added_later_does_not_take_time_already_given(
        self, db_session, monkeypatch
    ):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        # Two hours of the party, and all three of the event added later.
        entry = await _office_time(db_session, org, bob, _at(7, 15), _at(7, 19))
        service = HistoricalStaffingCommitService(db_session)
        await service.commit(org, import_id, admin)

        _roster(
            monkeypatch,
            seats=["505,9,Attendee,102,Bob Diaz,0"],
            events=["505,2016-05-07,1200,1500,Meeting Hall,Birthday Party"],
        )
        staffing = HistoricalStaffingService(db_session)
        for role, text_ in (
            ("seats", staffing_sample.SEATS_CSV),
            ("events", staffing_sample.EVENTS_CSV),
        ):
            await staffing.upload(org, import_id, role, f"{role}.csv", text_, admin)
        await service.commit(org, import_id, admin)

        mine = [
            (r.status, r.matched_record_id, as_utc(r.starts_at))
            for r in await _rows(db_session, org)
            if (r.activity, r.user_id) == ("Birthday Party", bob)
        ]
        assert mine == [
            ("matched", entry, _at(7, 14)),
            ("open", None, _at(7, 16)),
        ]

    @pytest.mark.parametrize("answer", ["absent", "dismissed"])
    @pytest.mark.parametrize("time", ["office", "shift"])
    async def test_a_settled_sign_up_does_not_use_up_time(
        self, db_session, monkeypatch, answer, time
    ):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        service = HistoricalStaffingCommitService(db_session)
        await service.commit(org, import_id, admin)
        first = (await _one(db_session, org, "Birthday Party", bob)).id
        settle = SignupReviewService(db_session)
        if answer == "absent":
            await settle.mark_absent(org, [first], BOTH, admin)
        else:
            await settle.dismiss(org, [first], BOTH, admin)
        # All three hours of the first party, two of the one added later.
        if time == "office":
            await _office_time(db_session, org, bob, _at(7, 14), _at(7, 18))
        else:
            shift = Shift(
                id=_uid(),
                organization_id=org,
                shift_date=date(2016, 5, 7),
                start_time=_at(7, 14),
                end_time=_at(7, 18),
            )
            db_session.add(shift)
            await db_session.flush()
            db_session.add(
                ShiftAttendance(
                    id=_uid(),
                    shift_id=shift.id,
                    user_id=bob,
                    checked_in_at=_at(7, 14),
                    checked_out_at=_at(7, 18),
                    duration_minutes=240,
                )
            )
            await db_session.commit()

        _roster(
            monkeypatch,
            seats=["505,9,Attendee,102,Bob Diaz,0"],
            events=["505,2016-05-07,1200,1500,Meeting Hall,Birthday Party"],
        )
        staffing = HistoricalStaffingService(db_session)
        for role, text_ in (
            ("seats", staffing_sample.SEATS_CSV),
            ("events", staffing_sample.EVENTS_CSV),
        ):
            await staffing.upload(org, import_id, role, f"{role}.csv", text_, admin)
        await service.commit(org, import_id, admin)

        mine = [
            (r.status, as_utc(r.starts_at))
            for r in await _rows(db_session, org)
            if (r.activity, r.user_id) == ("Birthday Party", bob)
        ]
        assert mine == [(answer, _at(7, 14)), ("matched", _at(7, 16))]

    async def test_a_check_in_written_with_another_seat_goes_with_the_hours(
        self, db_session, monkeypatch
    ):
        """A role listed earlier is answered by the commit that also adds the
        member's place, and it is the place that writes the check-in."""
        org, admin, import_id = await _setup(db_session)
        alice = await _user(db_session, org, "101")
        service = HistoricalStaffingCommitService(db_session)
        await service.commit(org, import_id, admin)
        role = await _one(db_session, org, "Birthday Party", alice)
        key = role.seat_key
        assert (role.status, role.event_rsvp_id) == ("open", None)
        await _hours_entry(db_session, org, alice, _at(7, 14), _at(7, 17))
        hours = await db_session.scalar(
            select(ShiftAttendance.id).where(ShiftAttendance.user_id == alice)
        )
        _roster(monkeypatch, seats=["502,8,Attendee,101,Alice Ng,0"])
        await HistoricalStaffingService(db_session).upload(
            org, import_id, "seats", "seats.csv", staffing_sample.SEATS_CSV, admin
        )
        await service.update_leftovers(org, import_id, {key: hours}, {})
        await service.commit(org, import_id, admin)
        assert (await _party_rsvp(db_session, org, alice)).checked_in is True

        await db_session.execute(
            delete(ShiftAttendance).where(ShiftAttendance.id == hours)
        )
        await ImportedSignupService(db_session).reopen_unbacked(org)

        role = await _one(db_session, org, "Birthday Party", alice)
        assert role.status == "open"
        assert (await _party_rsvp(db_session, org, alice)).checked_in is False

    @pytest.mark.parametrize("paired", [False, True])
    async def test_a_backed_sign_up_uses_one_record(self, db_session, paired):
        """Shift hours entered after office time answered a sign-up stay free
        for another, unless the reviewer pairs them with it themselves. Then
        the office time is let go."""
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        office = await _office_time(db_session, org, bob, _at(7, 14), _at(7, 17))
        service = HistoricalStaffingCommitService(db_session)
        await service.commit(org, import_id, admin)
        row = await _one(db_session, org, "Birthday Party", bob)
        key = row.seat_key
        assert row.matched_record_id == office
        await _hours_entry(db_session, org, bob, _at(7, 14), _at(7, 18))
        await db_session.commit()
        hours = await db_session.scalar(
            select(ShiftAttendance.id).where(ShiftAttendance.user_id == bob)
        )
        if paired:
            await service.update_leftovers(org, import_id, {key: hours}, {})

        await service.commit(org, import_id, admin)

        row = await _one(db_session, org, "Birthday Party", bob)
        assert (row.status, row.matched_record_id) == (
            "matched",
            hours if paired else office,
        )
        assert await ImportedSignupService(db_session).paired_by_rosters(org) == {}
        assert (await _party_rsvp(db_session, org, bob)).checked_in is True

    async def test_shift_hours_that_answered_one_event_do_not_answer_another(
        self, db_session, monkeypatch
    ):
        _roster(
            monkeypatch,
            seats=["505,9,Attendee,102,Bob Diaz,0"],
            events=["505,2016-05-07,1200,1500,Meeting Hall,Birthday Party"],
        )
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        # The shift covers the first event and half of the second.
        await _hours_entry(
            db_session, org, bob, _at(7, 14), _at(7, 17) + timedelta(minutes=30)
        )
        entry = await _office_time(db_session, org, bob, _at(7, 16), _at(7, 19))
        service = HistoricalStaffingCommitService(db_session)
        await service.commit(org, import_id, admin)

        async def _second():
            return [
                (r.status, r.matched_record_id)
                for r in await _rows(db_session, org)
                if (r.activity, r.user_id) == ("Birthday Party", bob)
            ]

        shift_hours = await db_session.scalar(
            select(ShiftAttendance.id).where(ShiftAttendance.user_id == bob)
        )
        assert await _second() == [("matched", shift_hours), ("matched", entry)]
        assert "paired_hours" not in (await service.preview(org, import_id))["result"]

        await db_session.execute(
            AdminHoursEntry.__table__.delete().where(AdminHoursEntry.id == entry)
        )
        await ImportedSignupService(db_session).reopen_unbacked(org, entry)
        assert await _second() == [("matched", shift_hours), ("open", None)]

    async def test_another_roster_does_not_take_hours_a_seat_was_given(
        self, db_session
    ):
        org, admin, import_id = await _setup(db_session)
        alice = await _user(db_session, org, "101")
        await _hours_entry(db_session, org, alice, _at(2, 12), _at(2, 22))
        service = HistoricalStaffingCommitService(db_session)
        await service.commit(org, import_id, admin)
        other_id = await _second_roster(
            db_session,
            org,
            admin,
            "Events DB",
            ["900,90,Attendee,101,Alice Ng,0"],
            ["900,2016-05-02,1000,1300,Meeting Hall,Birthday Party"],
        )

        await service.commit(org, other_id, admin)

        parties = [
            r.status
            for r in await _rows(db_session, org)
            if r.user_id == alice and as_utc(r.starts_at) == _at(2, 14)
        ]
        assert parties == ["open"]

        # Written again, the first roster's seat still has its hours.
        counts = await service.commit(org, import_id, admin)
        assert counts["signups_without_hours"] == 4
        assert ("LA106 Day Staff", alice) not in {
            (r.activity, r.user_id) for r in await _rows(db_session, org)
        }

    async def test_undoing_a_roster_imported_twice_frees_its_hours(self, db_session):
        org, admin, import_id = await _setup(db_session)
        alice = await _user(db_session, org, "101")
        await _hours_entry(db_session, org, alice, _at(2, 12), _at(2, 22))
        service = HistoricalStaffingCommitService(db_session)
        await service.commit(org, import_id, admin)
        again = await _second_roster(db_session, org, admin, "FCVFD Hours DB")
        await service.commit(org, again, admin)
        signups = ImportedSignupService(db_session)
        assert len(await signups.paired_by_rosters(org)) == 1

        await _undo_roster(db_session, org, import_id, admin)

        assert await signups.paired_by_rosters(org) == {}
        party = await _second_roster(
            db_session,
            org,
            admin,
            "Events DB",
            ["900,90,Attendee,101,Alice Ng,0"],
            ["900,2016-05-02,1000,1300,Meeting Hall,Birthday Party"],
        )
        await service.commit(org, party, admin)
        assert (await _one(db_session, org, "Birthday Party", alice)).status == (
            "matched"
        )

    async def test_deleting_a_seat_frees_the_hours_it_was_given(self, db_session):
        org, admin, import_id = await _setup(db_session)
        alice = await _user(db_session, org, "101")
        await _hours_entry(db_session, org, alice, _at(2, 12), _at(2, 22))
        service = HistoricalStaffingCommitService(db_session)
        await service.commit(org, import_id, admin)
        signups = ImportedSignupService(db_session)
        [(_, seat_key)] = (await signups.paired_by_rosters(org)).values()
        seat_id = await db_session.scalar(
            select(ImportedSourceRecord.record_id).where(
                ImportedSourceRecord.organization_id == org,
                ImportedSourceRecord.source_id == seat_key,
            )
        )

        # An officer takes the member off the shift.
        await db_session.delete(await db_session.get(ShiftAssignment, seat_id))
        await db_session.commit()

        assert await signups.paired_by_rosters(org) == {}
        party = await _second_roster(
            db_session,
            org,
            admin,
            "Events DB",
            ["900,90,Attendee,101,Alice Ng,0"],
            ["900,2016-05-02,1000,1300,Meeting Hall,Birthday Party"],
        )
        await service.commit(org, party, admin)
        assert (await _one(db_session, org, "Birthday Party", alice)).status == (
            "matched"
        )

    @pytest.mark.parametrize("crew", [False, True])
    async def test_time_recorded_at_a_full_event_takes_no_seat(self, db_session, crew):
        """As any check-in: the earlier answer is kept for a postponement, and
        taking the time back restores it with its guests."""
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "Birthday Party", bob)
        row_id = row.id
        rsvp = await _party_rsvp(db_session, org, bob)
        rsvp.status = RSVPStatus.WAITLISTED
        rsvp.guest_count = 2
        rsvp.is_volunteer = crew
        event = await db_session.get(Event, row.event_id)
        event.max_attendees = 1
        db_session.add(
            EventRSVP(
                organization_id=org,
                event_id=event.id,
                user_id=admin,
                status=RSVPStatus.GOING,
            )
        )
        await db_session.commit()
        service = SignupReviewService(db_session)

        await service.record_time(org, row_id, BOTH, admin, _at(7, 14), _at(7, 17))

        rsvp = await _party_rsvp(db_session, org, bob)
        assert (rsvp.status, rsvp.checked_in) == (RSVPStatus.GOING, True)
        assert rsvp.present_without_seat is not crew
        assert rsvp.answer_before_check_in == (None if crew else "waitlisted")

        await service.reopen(org, row_id, BOTH)

        rsvp = await _party_rsvp(db_session, org, bob)
        assert (rsvp.status, rsvp.guest_count) == (RSVPStatus.WAITLISTED, 2)
        assert (rsvp.checked_in, rsvp.present_without_seat) == (False, False)
        assert rsvp.answer_before_check_in is None

    @pytest.mark.parametrize("edited", [False, True])
    async def test_a_cover_with_only_a_checkout_on_the_shift_stays_answered(
        self, db_session, edited
    ):
        """Being on that shift answers for it, whatever else is undone."""
        org, admin, _, alice, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "A106E NS", alice)
        seat = await db_session.get(ShiftAssignment, row.shift_assignment_id)
        attendance = ShiftAttendance(
            shift_id=seat.shift_id, user_id=bob, checked_out_at=_at(4, 11)
        )
        db_session.add(attendance)
        await db_session.commit()
        attendance_id = attendance.id
        await SignupReviewService(db_session).mark_covered(
            org, row.id, BOTH, admin, bob
        )
        assert (await _one(db_session, org, "A106E NS", bob)).status == "matched"
        signups = ImportedSignupService(db_session)

        if edited:
            await signups.record_changed(org, attendance_id, bob)
        else:
            assert await signups.reopen_unbacked(org) == 0
        assert (await _one(db_session, org, "A106E NS", bob)).status == "matched"

        await db_session.execute(
            update(ShiftAttendance)
            .where(ShiftAttendance.id == attendance_id)
            .values(checked_out_at=None)
        )
        await signups.record_changed(org, attendance_id, bob)
        assert (await _one(db_session, org, "A106E NS", bob)).status == "open"

    @pytest.mark.parametrize("answer", ["covered", "absent"])
    @pytest.mark.parametrize("activity", ["Birthday Party", "LA106 Day Staff"])
    async def test_a_member_recorded_since_was_there(
        self, db_session, activity, answer
    ):
        """Attendance entered after the question was asked cannot be answered
        with somebody else having come, or nobody."""
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, activity, bob)
        row_id, event_id = row.id, row.event_id
        if event_id:
            rsvp = await _party_rsvp(db_session, org, bob)
            rsvp.checked_in = True
        else:
            seat = await db_session.get(ShiftAssignment, row.shift_assignment_id)
            db_session.add(
                ShiftAttendance(
                    shift_id=seat.shift_id,
                    user_id=bob,
                    checked_in_at=_at(2, 12),
                    checked_out_at=_at(2, 13),
                    duration_minutes=60,
                )
            )
        await db_session.commit()
        service = SignupReviewService(db_session)

        settling = (
            service.mark_covered(org, row_id, BOTH, admin, admin)
            if answer == "covered"
            else service.mark_absent(org, [row_id], BOTH, admin)
        )
        with pytest.raises(ValueError, match="already has attendance"):
            await settling
        await db_session.rollback()

        assert (await _one(db_session, org, activity, bob)).status == "open"
        if event_id:
            rsvp = await _party_rsvp(db_session, org, bob)
            assert (rsvp.status, rsvp.checked_in) == (RSVPStatus.GOING, True)

        # In a longer list it is passed over, and the rest are settled.
        if answer == "absent":
            rest = await _rows(db_session, org)
            ids = [r.id for r in rest]
            assert await service.mark_absent(org, ids, BOTH, admin) == len(ids) - 1

    async def test_a_members_download_leaves_out_the_officers_note(self, db_session):
        org, admin, _, _, bob, _ = await _committed(db_session)
        row = await _one(db_session, org, "LA106 Day Staff", bob)
        await SignupReviewService(db_session).dismiss(
            org, [row.id], BOTH, admin, "Unreliable"
        )
        member = await db_session.get(User, bob)

        export = await DataExportService(db_session).export_user_data(member)

        mine = export["imported_signups"]
        assert "dismissed" in {r["status"] for r in mine}
        assert all("note" not in r for r in mine)


@pytest.mark.unit
def test_filler_times_are_not_weighed_but_can_be_pinned():
    # A date-only seat's midnight filler falls inside the night shift before.
    seat = hours_match.SignUp("s", "alice", _at(2, 4), _at(2, 5), timed=False)
    night = hours_match.HoursEntry("a", "shift", "alice", _at(1, 23), _at(2, 11))
    assert hours_match.match([seat], [night]).matched == {}
    assert hours_match.match([seat], [night], {"s": "a"}).matched == {"s": night}
