"""Imported sign-ups that no recorded time backs (owner decisions, 2026-12-28).

* every kind of recorded time is compared, not shift hours alone; a class
  during a shift does not answer for the shift unless it covers half of it;
* a sign-up nothing backs is not attendance: it is listed, open, until an
  officer settles it or hours imported later answer it;
* undoing those hours opens it again, and undoing the roster drops its
  questions but never an officer's answer;
* each answer writes what it says and can be taken back whole.
"""

from datetime import date, datetime, timedelta, timezone
from typing import Any

import pytest
from sqlalchemy import func, select, update

from app.models.admin_hours import (
    AdminHoursCategory,
    AdminHoursEntry,
    AdminHoursEntryMethod,
    AdminHoursEntryStatus,
)
from app.models.event import Event, EventRSVP, RSVPStatus
from app.models.historical_import import (
    ImportedRecordKind,
    ImportedSignupReview,
    SignupReviewKind,
)
from app.models.training import (
    AssignmentStatus,
    Shift,
    ShiftAssignment,
    ShiftAttendance,
    TrainingRecord,
    TrainingStatus,
    TrainingType,
)
from app.models.user import User
from app.services.historical_import_service import HistoricalImportService
from app.services.historical_import_undo import HistoricalImportUndoService
from app.services.historical_staffing_commit import HistoricalStaffingCommitService
from app.services.imported_signup_match import OpenSignup, TimeEntry, match
from app.services.imported_signup_service import ImportedSignupService
from app.services.member_anonymization_service import MemberAnonymizationService
from app.services.signup_review_service import (
    SignupReviewNotFound,
    SignupReviewService,
)
from tests.clock_support import reread_each_test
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


async def _office_time(db, org, user_id, start, end):
    entry = AdminHoursEntry(
        id=_uid(),
        organization_id=org,
        user_id=user_id,
        category_id=await _category(db, org),
        clock_in_at=start,
        clock_out_at=end,
        duration_minutes=int((end - start).total_seconds() // 60),
        entry_method=AdminHoursEntryMethod.IMPORT,
        status=AdminHoursEntryStatus.APPROVED,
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
        service = SignupReviewService(db_session)
        with pytest.raises(SignupReviewNotFound):
            await service.mark_absent(_uid(), [row.id], BOTH, admin)
        with pytest.raises(SignupReviewNotFound):
            await service.mark_absent(org, [row.id], ["event"], admin)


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
