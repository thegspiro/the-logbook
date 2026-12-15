"""Historical import rules set by the owner on 2026-12-15.

- Hours come from start and end time columns when a row has both, and from
  the hours (or duration) column otherwise.
- An hours or duration cell may be written as ``1:30``, ``90 min`` or
  ``2 hrs`` as well as a plain number of hours. Anything else is refused
  with the reason.
- A row matching a record the department already accepted (same member,
  course and completion date) is skipped as already recorded, with the
  reason. When only the hours differ it is held for review instead, and is
  imported only if the officer says to.
"""

from datetime import date
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import select

from app.api.v1.endpoints import training as training_endpoints
from app.api.v1.endpoints.training import confirm_historical_import
from app.models.training import (
    TrainingCourse,
    TrainingRecord,
    TrainingStatus,
    TrainingType,
)
from app.schemas.training import HistoricalImportConfirmRequest
from app.services.training_import_rows import RepeatCheck
from tests.test_training_import_undated_rows import _member, _officer, _parse

pytestmark = pytest.mark.integration

HEADER = "email,course_name,completion_date"


async def _setup(db_session, setup_org_and_admin):
    org_id, admin_id = setup_org_and_admin
    member = await _member(db_session, org_id)
    officer = await _officer(db_session, admin_id)
    return member, officer


async def _record(db_session, member, course, day, hours, **fields):
    record = TrainingRecord(
        organization_id=member.organization_id,
        user_id=member.id,
        course_name=course,
        completion_date=day,
        hours_completed=hours,
        training_type=TrainingType.CONTINUING_EDUCATION,
        status=fields.pop("status", TrainingStatus.COMPLETED),
        **fields,
    )
    db_session.add(record)
    await db_session.flush()
    return record


class TestStartAndEndTimes:
    @pytest.mark.parametrize(
        ("start", "end", "hours"),
        [
            ("08:00", "11:30", 3.5),
            ("8:00 AM", "1:15 PM", 5.25),
            ("22:00", "02:00", 4.0),
            ("2019-05-01 08:00", "2019-05-01 10:45", 2.75),
        ],
    )
    async def test_hours_come_from_start_and_end(
        self, db_session, setup_org_and_admin, start, end, hours
    ):
        member, officer = await _setup(db_session, setup_org_and_admin)
        result = await _parse(
            db_session,
            officer,
            f"{HEADER},start_time,end_time,hours\n"
            f"{member.email},Hazmat,2019-05-01,{start},{end},9\n",
        )
        row = result.rows[0]
        assert row.errors == []
        assert row.hours_completed == hours

    async def test_without_times_the_hours_column_is_used(
        self, db_session, setup_org_and_admin
    ):
        member, officer = await _setup(db_session, setup_org_and_admin)
        result = await _parse(
            db_session,
            officer,
            f"{HEADER},start_time,end_time,duration\n"
            f"{member.email},Hazmat,2019-05-01,,,2\n",
        )
        assert result.rows[0].errors == []
        assert result.rows[0].hours_completed == 2

    @pytest.mark.parametrize(
        ("start", "end", "error"),
        [
            ("08:00", "", "A start time needs an end time"),
            ("", "10:00", "An end time needs a start time"),
            ("08:00", "noon-ish", "Unreadable end time: noon-ish"),
            (
                "2019-05-01 10:00",
                "2019-05-01 08:00",
                "End time is before the start time",
            ),
            # The same clock time either way is a zero-length entry, not a
            # full day: crediting 24 hours would be a guess.
            ("08:00", "08:00", "End time is the same as the start time"),
        ],
    )
    async def test_a_half_or_unreadable_pair_is_an_error(
        self, db_session, setup_org_and_admin, start, end, error
    ):
        member, officer = await _setup(db_session, setup_org_and_admin)
        result = await _parse(
            db_session,
            officer,
            f"{HEADER},start_time,end_time\n"
            f"{member.email},Hazmat,2019-05-01,{start},{end}\n",
        )
        assert result.rows[0].errors == [error]
        assert result.valid_rows == 0


class TestDurationFormats:
    @pytest.mark.parametrize(
        ("cell", "hours"),
        [
            ("1.5", 1.5),
            ("1:30", 1.5),
            ("0:45", 0.75),
            ("90 min", 1.5),
            ("45 minutes", 0.75),
            ("2 hrs", 2.0),
            ("2 Hours", 2.0),
            ("1h 30m", 1.5),
            ("3h", 3.0),
        ],
    )
    async def test_a_duration_is_read_as_hours(
        self, db_session, setup_org_and_admin, cell, hours
    ):
        member, officer = await _setup(db_session, setup_org_and_admin)
        result = await _parse(
            db_session,
            officer,
            f"{HEADER},duration\n{member.email},Hazmat,2019-05-01,{cell}\n",
        )
        assert result.rows[0].errors == []
        assert result.rows[0].hours_completed == hours

    @pytest.mark.parametrize("cell", ["two", "1:75", "5 days"])
    async def test_an_unreadable_duration_is_refused_with_the_reason(
        self, db_session, setup_org_and_admin, cell
    ):
        member, officer = await _setup(db_session, setup_org_and_admin)
        result = await _parse(
            db_session,
            officer,
            f"{HEADER},duration\n{member.email},Hazmat,2019-05-01,{cell}\n",
        )
        assert result.rows[0].errors == [f"Unreadable hours: {cell}"]


class TestAlreadyRecordedOnParse:
    async def test_a_row_matching_an_accepted_record_is_marked_already_recorded(
        self, db_session, setup_org_and_admin
    ):
        member, officer = await _setup(db_session, setup_org_and_admin)
        await _record(db_session, member, "Hazmat", date(2019, 5, 1), 2)
        result = await _parse(
            db_session,
            officer,
            f"{HEADER},hours\n{member.email},HAZMAT,2019-05-01,2\n",
        )
        row = result.rows[0]
        assert row.errors == []
        assert row.duplicate_reason == "Already recorded for 2019-05-01 (2 hours)"
        assert row.review_reason is None
        assert result.valid_rows == 0

    async def test_different_hours_are_held_for_review(
        self, db_session, setup_org_and_admin
    ):
        member, officer = await _setup(db_session, setup_org_and_admin)
        await _record(db_session, member, "Hazmat", date(2019, 5, 1), 2)
        result = await _parse(
            db_session,
            officer,
            f"{HEADER},hours\n{member.email},Hazmat,2019-05-01,3\n",
        )
        row = result.rows[0]
        assert row.duplicate_reason is None
        assert row.review_reason == (
            "Already recorded for 2019-05-01 with 2 hours; this row has 3"
        )
        assert result.valid_rows == 0

    async def test_another_date_or_course_or_a_cancelled_record_does_not_match(
        self, db_session, setup_org_and_admin
    ):
        member, officer = await _setup(db_session, setup_org_and_admin)
        await _record(db_session, member, "Hazmat", date(2019, 5, 2), 2)
        await _record(db_session, member, "Ladders", date(2019, 5, 1), 2)
        await _record(
            db_session,
            member,
            "Hazmat",
            date(2019, 5, 1),
            2,
            status=TrainingStatus.CANCELLED,
        )
        result = await _parse(
            db_session,
            officer,
            f"{HEADER},hours\n{member.email},Hazmat,2019-05-01,2\n",
        )
        row = result.rows[0]
        assert (row.duplicate_reason, row.review_reason) == (None, None)
        assert result.valid_rows == 1

    async def test_a_repeated_row_in_the_same_file_is_caught(
        self, db_session, setup_org_and_admin
    ):
        member, officer = await _setup(db_session, setup_org_and_admin)
        result = await _parse(
            db_session,
            officer,
            f"{HEADER},hours\n"
            f"{member.email},Hazmat,2019-05-01,2\n"
            f"{member.email},Hazmat,2019-05-01,2\n"
            f"{member.email},Hazmat,2019-05-01,4\n",
        )
        first, second, third = result.rows
        assert (first.duplicate_reason, first.review_reason) == (None, None)
        assert second.duplicate_reason == "Same as row 1 in this file"
        assert third.review_reason == (
            "Row 1 in this file has the same member, course and date with "
            "2 hours; this row has 4"
        )
        assert result.valid_rows == 1

    async def test_an_exact_repeat_in_the_file_wins_over_a_difference(
        self, db_session, setup_org_and_admin
    ):
        """2, 3 and 3 hours: the third row repeats the second exactly, so it
        is held back, not offered for review beside it -- approving both
        would credit the same 3 hours twice."""
        member, officer = await _setup(db_session, setup_org_and_admin)
        result = await _parse(
            db_session,
            officer,
            f"{HEADER},hours\n"
            f"{member.email},Hazmat,2019-05-01,2\n"
            f"{member.email},Hazmat,2019-05-01,3\n"
            f"{member.email},Hazmat,2019-05-01,3\n",
        )
        _first, second, third = result.rows
        assert second.review_reason is not None
        assert third.duplicate_reason == "Same as row 2 in this file"
        assert third.review_reason is None

    async def test_an_exact_repeat_in_the_file_wins_over_a_stored_difference(
        self, db_session, setup_org_and_admin
    ):
        """A stored 2-hour record and two 3-hour rows: the second row repeats
        the first exactly, so it is held back whatever the stored record
        says, and only one of them can be imported anyway."""
        member, officer = await _setup(db_session, setup_org_and_admin)
        await _record(db_session, member, "Hazmat", date(2019, 5, 1), 2.0)
        result = await _parse(
            db_session,
            officer,
            f"{HEADER},hours\n"
            f"{member.email},Hazmat,2019-05-01,3\n"
            f"{member.email},Hazmat,2019-05-01,3\n",
        )
        first, second = result.rows
        assert first.review_reason is not None
        assert second.duplicate_reason == "Same as row 1 in this file"
        assert second.review_reason is None


class TestAlreadyRecordedOnConfirm:
    @pytest.fixture(autouse=True)
    def _quiet(self, monkeypatch):
        monkeypatch.setattr(training_endpoints, "_sync_qualifications", AsyncMock())
        monkeypatch.setattr(training_endpoints, "log_audit_event", AsyncMock())

    async def _confirm(self, db_session, officer, rows):
        return await confirm_historical_import(
            request=HistoricalImportConfirmRequest(rows=rows),
            db=db_session,
            current_user=officer,
        )

    async def _records(self, db_session, member):
        result = await db_session.execute(
            select(TrainingRecord)
            .where(TrainingRecord.user_id == member.id)
            .order_by(TrainingRecord.hours_completed)
        )
        return list(result.scalars().all())

    async def test_resubmitting_a_file_imports_nothing_twice(
        self, db_session, setup_org_and_admin
    ):
        member, officer = await _setup(db_session, setup_org_and_admin)
        text = f"{HEADER},hours\n{member.email},Hazmat,2019-05-01,2\n"
        first = await _parse(db_session, officer, text)
        assert (await self._confirm(db_session, officer, first.rows)).imported == 1

        # The same preview sent again, as a double-click or a re-upload of the
        # first file would: the check is repeated where the record is made.
        result = await self._confirm(db_session, officer, first.rows)

        assert (result.imported, result.skipped, result.failed) == (0, 1, 0)
        assert result.notices == [
            "Row 1 skipped: Already recorded for 2019-05-01 (2 hours)"
        ]
        assert len(await self._records(db_session, member)) == 1

    async def test_a_row_held_for_review_is_imported_only_when_told_to(
        self, db_session, setup_org_and_admin
    ):
        member, officer = await _setup(db_session, setup_org_and_admin)
        await _record(db_session, member, "Hazmat", date(2019, 5, 1), 2)
        parsed = await _parse(
            db_session,
            officer,
            f"{HEADER},hours\n{member.email},Hazmat,2019-05-01,3\n",
        )
        (row,) = parsed.rows

        held = await self._confirm(db_session, officer, [row])
        assert (held.imported, held.skipped) == (0, 1)
        assert held.notices == [
            "Row 1 skipped: needs review. Already recorded for 2019-05-01 "
            "with 2 hours; this row has 3"
        ]

        row.import_anyway = True
        imported = await self._confirm(db_session, officer, [row])
        assert imported.imported == 1
        assert [r.hours_completed for r in await self._records(db_session, member)] == [
            2,
            3,
        ]

    async def test_a_reupload_under_a_deactivated_course_is_not_credited_twice(
        self, db_session, setup_org_and_admin
    ):
        """PUMP-1 was deactivated, so the re-uploaded row's code no longer
        resolves and it falls back by name to PUMP-2, another active course
        called Pump Ops. It is held for review rather than recorded again."""
        member, officer = await _setup(db_session, setup_org_and_admin)
        courses = {}
        for code, active in (("PUMP-1", False), ("PUMP-2", True)):
            course = TrainingCourse(
                organization_id=member.organization_id,
                name="Pump Ops",
                code=code,
                training_type=TrainingType.CERTIFICATION,
                duration_hours=3,
                active=active,
                created_by=officer.id,
            )
            db_session.add(course)
            courses[code] = course
        await db_session.flush()
        await _record(
            db_session,
            member,
            "Pump Ops",
            date(2019, 5, 1),
            3,
            course_id=courses["PUMP-1"].id,
        )

        parsed = await _parse(
            db_session,
            officer,
            f"{HEADER},course_code,hours\n"
            f"{member.email},Pump Ops,2019-05-01,PUMP-1,3\n",
        )
        (row,) = parsed.rows
        assert row.duplicate_reason is None
        assert "another course with the same name" in (row.review_reason or "")

        result = await self._confirm(db_session, officer, [row])
        assert (result.imported, result.skipped) == (0, 1)
        assert len(await self._records(db_session, member)) == 1


class TestEarlierRecordLookup:
    async def test_only_the_rows_member_and_date_pairs_are_fetched(
        self, db_session, setup_org_and_admin
    ):
        """Security review: the lookup matched any listed member against any
        listed date, so n member/date pairs could fetch n² stored records
        before the exact pairs were picked out. It now asks for the pairs."""
        org_id, _admin_id = setup_org_and_admin
        first = await _member(db_session, org_id)
        second = await _member(db_session, org_id)
        day_one, day_two = date(2019, 5, 1), date(2019, 5, 2)
        for member in (first, second):
            for day in (day_one, day_two):
                await _record(db_session, member, "Hazmat", day, 2)

        fetched: list[int] = []
        execute = db_session.execute

        async def counting_execute(statement, *args, **kwargs):
            result = await execute(statement, *args, **kwargs)
            rows = result.all()
            fetched.append(len(rows))

            class _Rows:
                def all(self):
                    return rows

            return _Rows()

        db_session.execute = counting_execute
        try:
            check = await RepeatCheck.load(
                db_session, org_id, [(first.id, day_one), (second.id, day_two)]
            )
        finally:
            del db_session.execute

        assert sum(fetched) == 2
        duplicate, _review = check.check(1, first.id, day_one, None, "Hazmat", 2.0)
        assert duplicate is not None
        assert check.check(2, second.id, day_two, None, "Hazmat", 2.0)[0] is not None
