"""The historical CSV import keeps impossible hours out of the record.

A negative number in the hours column was parsed, shown as ready, and stored,
so it subtracted from every total and requirement it was counted toward. And
the confirm step imported a row whatever the preview had said was wrong with
it, so "abc" in the hours column became a 0-hour record listed under Errors.
"""

from datetime import date
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.api.v1.endpoints import training as training_endpoints
from app.api.v1.endpoints.training import confirm_historical_import
from app.models.training import TrainingCourse, TrainingRecord
from app.schemas.training import (
    CourseMappingEntry,
    HistoricalImportConfirmRequest,
    HistoricalImportParsedRow,
)
from tests.signup_lock_support import without_signup_lock
from tests.test_training_import_enum_rows import _rows, _Session, _user
from tests.test_training_import_undated_rows import _member, _officer, _parse

_no_signup_lock = without_signup_lock("app.api.v1.endpoints.training")


@pytest.mark.integration
class TestParse:
    @pytest.mark.parametrize(
        ("hours", "error"),
        [
            ("-3", "Hours cannot be negative: -3"),
            ("nan", "Invalid number: nan"),
            ("inf", "Invalid number: inf"),
        ],
    )
    async def test_an_impossible_hours_value_is_an_error(
        self, db_session, setup_org_and_admin, hours, error
    ):
        org_id, admin_id = setup_org_and_admin
        member = await _member(db_session, org_id)
        officer = await _officer(db_session, admin_id)

        result = await _parse(
            db_session,
            officer,
            "email,course_name,completion_date,hours,credit_hours\n"
            f"{member.email},Hazmat Awareness,2019-05-01,{hours},{hours}\n",
        )

        row = result.rows[0]
        assert row.errors == [error, error]
        assert row.hours_completed is None
        assert row.credit_hours is None
        assert result.valid_rows == 0

    async def test_zero_hours_is_accepted(self, db_session, setup_org_and_admin):
        org_id, admin_id = setup_org_and_admin
        member = await _member(db_session, org_id)
        officer = await _officer(db_session, admin_id)

        result = await _parse(
            db_session,
            officer,
            "email,course_name,completion_date,hours\n"
            f"{member.email},Hazmat Awareness,2019-05-01,0\n",
        )

        assert result.rows[0].errors == []
        assert result.rows[0].hours_completed == 0


@pytest.mark.unit
class TestConfirm:
    @pytest.fixture(autouse=True)
    def _quiet(self, monkeypatch):
        # The fake session models rows and savepoints only, as in
        # test_training_import_enum_rows.py.
        monkeypatch.setattr(training_endpoints, "_sync_qualifications", AsyncMock())
        monkeypatch.setattr(training_endpoints, "ledger_csv_imports", AsyncMock())
        monkeypatch.setattr(training_endpoints, "log_audit_event", AsyncMock())

    def test_a_negative_hours_value_is_refused_by_the_schema(self):
        for field in ("hours_completed", "credit_hours"):
            with pytest.raises(ValidationError):
                HistoricalImportParsedRow(
                    row_number=1, course_name="CPR", **{field: -1}
                )

    async def test_a_row_the_preview_flagged_is_not_imported(self):
        member_id = str(uuid4())
        db = _Session(results=[_rows([(member_id,)])])
        flagged = HistoricalImportParsedRow(
            row_number=1,
            user_id=member_id,
            course_name="CPR",
            completion_date=date(2026, 1, 1),
            errors=["Invalid number: abc"],
        )
        clean = HistoricalImportParsedRow(
            row_number=2,
            user_id=member_id,
            course_name="Ladders",
            completion_date=date(2026, 1, 1),
            hours_completed=2,
        )
        request = HistoricalImportConfirmRequest(
            rows=[flagged, clean],
            course_mappings=[],
            default_training_type="continuing_education",
            default_status="completed",
        )

        result = await confirm_historical_import(request, db, _user())

        assert result.imported == 1
        assert result.failed == 1
        assert result.errors == ["Row 1: Invalid number: abc"]
        assert [r.course_name for r in db.added] == ["Ladders"]


@pytest.mark.unit
class TestNewCourses:
    @pytest.fixture(autouse=True)
    def _quiet(self, monkeypatch):
        monkeypatch.setattr(training_endpoints, "_sync_qualifications", AsyncMock())
        monkeypatch.setattr(training_endpoints, "ledger_csv_imports", AsyncMock())
        monkeypatch.setattr(training_endpoints, "log_audit_event", AsyncMock())

    @staticmethod
    def _row(member_id, number, **fields):
        fields.setdefault("completion_date", date(2026, 1, 1))
        return HistoricalImportParsedRow(
            row_number=number,
            user_id=member_id,
            course_name="Rope Rescue",
            course_matched=False,
            **fields,
        )

    @staticmethod
    def _request(rows):
        return HistoricalImportConfirmRequest(
            rows=rows,
            course_mappings=[
                CourseMappingEntry(csv_course_name="Rope Rescue", action="create_new")
            ],
            default_training_type="continuing_education",
            default_status="completed",
        )

    async def test_a_course_whose_rows_are_all_refused_is_not_created(self):
        member_id = str(uuid4())
        db = _Session(results=[_rows([(member_id,)])])
        request = self._request(
            [self._row(member_id, 1, errors=["Hours cannot be negative: -3"])]
        )

        result = await confirm_historical_import(request, db, _user())

        assert (result.imported, result.failed) == (0, 1)
        assert not any(isinstance(obj, TrainingCourse) for obj in db.added)

    async def test_a_new_course_is_created_once_for_its_rows(self):
        member_id = str(uuid4())
        db = _Session(results=[_rows([(member_id,)])])
        request = self._request(
            [
                self._row(member_id, 1, hours_completed=2),
                # Another day: the same member, course and date with other
                # hours is held for review (owner decision 2026-12-15).
                self._row(
                    member_id, 2, hours_completed=3, completion_date=date(2026, 1, 2)
                ),
            ]
        )

        result = await confirm_historical_import(request, db, _user())

        assert result.imported == 2
        (course,) = [obj for obj in db.added if isinstance(obj, TrainingCourse)]
        records = [obj for obj in db.added if isinstance(obj, TrainingRecord)]
        assert [r.course_id for r in records] == [course.id, course.id]
