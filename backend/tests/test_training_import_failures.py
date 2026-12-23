"""What both training CSV imports do with a row they can't take as written.

A failed class came in as completed training with its hours credited, the
record upload dropped values it could not read without saying so, and one
impossible number lost the whole file. A second upload doubled every record.
"""

import io
from datetime import date
from unittest.mock import AsyncMock

import pytest
from fastapi import UploadFile
from sqlalchemy import select

from app.api.v1.endpoints import training as training_endpoints
from app.api.v1.endpoints.training import (
    confirm_historical_import,
    import_training_csv,
)
from app.models.audit import AuditLog
from app.models.training import TrainingRecord, TrainingStatus
from app.schemas.training import (
    BulkTrainingRecordEntry,
    HistoricalImportConfirmRequest,
    HistoricalImportParsedRow,
)
from tests.test_training_import_undated_rows import _member, _officer, _parse

HEADER = (
    "memberEmail,courseName,trainingType,completionDate,hoursCompleted,"
    "status,expirationDate,creditHours,score\n"
)


@pytest.fixture(autouse=True)
def _no_side_effects(monkeypatch):
    monkeypatch.setattr(training_endpoints, "reject_if_malicious", AsyncMock())
    monkeypatch.setattr(training_endpoints, "_sync_qualifications", AsyncMock())


@pytest.fixture
async def people(db_session, setup_org_and_admin):
    org_id, admin_id = setup_org_and_admin
    return await _member(db_session, org_id), await _officer(db_session, admin_id)


async def _records(db_session, member) -> list[TrainingRecord]:
    result = await db_session.execute(
        select(TrainingRecord)
        .where(TrainingRecord.user_id == member.id)
        .order_by(TrainingRecord.course_name, TrainingRecord.status)
    )
    return list(result.scalars().all())


async def _upload(db_session, officer, text, filename="history.csv"):
    return await import_training_csv(
        file=UploadFile(filename=filename, file=io.BytesIO(text.encode())),
        db=db_session,
        current_user=officer,
    )


async def _confirm(db_session, officer, rows):
    return await confirm_historical_import(
        HistoricalImportConfirmRequest(rows=rows), db_session, officer
    )


@pytest.mark.integration
class TestRecordUpload:
    @pytest.mark.parametrize(
        ("cells", "error"),
        [
            ("nan,,,,", "Invalid number: nan"),
            ("inf,,,,", "Invalid number: inf"),
            ("1e300,,,,", "Hours too large: 1e300"),
            ("-2,,,,", "Hours cannot be negative: -2"),
            ("lots,,,,", "Unreadable hours: lots"),
            ("2,passed-ish,,,", "Invalid status: 'passed-ish'"),
            ("2,,next May,,", "Invalid expirationDate format: 'next May'"),
            ("2,,,lots,", "Unreadable hours: lots"),
            ("2,,,,B+", "Invalid score: 'B+'"),
            ("2,,,,nan", "Invalid score: 'nan'"),
        ],
    )
    async def test_an_unreadable_value_fails_its_row_alone(
        self, db_session, people, cells, error
    ):
        member, officer = people

        result = await _upload(
            db_session,
            officer,
            HEADER + f"{member.email},Bad,continuing_education,2019-05-01,{cells}\n"
            f"{member.email},Good,continuing_education,2019-05-01,1:30,,,,\n",
        )

        assert result["success"] == 1
        assert [f["row"] for f in result["errors"]] == [2]
        assert result["errors"][0]["error"].startswith(error)
        records = await _records(db_session, member)
        assert [(r.course_name, r.hours_completed) for r in records] == [("Good", 1.5)]

    async def test_a_name_too_long_to_store_fails_its_row_alone(
        self, db_session, people
    ):
        member, officer = people

        result = await _upload(
            db_session,
            officer,
            HEADER
            + f"{member.email},{'x' * 256},continuing_education,2019-05-01,1,,,,\n"
            f"{member.email},Good,continuing_education,2019-05-01,1,,,,\n",
        )

        assert result["success"] == 1
        assert result["errors"] == [
            {
                "row": 2,
                "error": "Course name is too long (256 characters; the most is 255)",
            }
        ]

    async def test_a_second_upload_adds_nothing(self, db_session, people):
        member, officer = people
        text = HEADER + f"{member.email},Ropes,continuing_education,2019-05-01,2,,,,\n"
        await _upload(db_session, officer, text)

        again = await _upload(db_session, officer, text)

        assert again["success"] == 0
        assert again["failed"] == 0
        assert again["skipped"] == 1
        assert again["notices"] == [
            {"row": 2, "notice": "Already recorded for 5/1/2019 (2 hours)"}
        ]
        assert len(await _records(db_session, member)) == 1

    async def test_different_hours_are_left_out_for_review(self, db_session, people):
        member, officer = people
        row = f"{member.email},Ropes,continuing_education,2019-05-01,"
        await _upload(db_session, officer, HEADER + row + "2,,,,\n")

        again = await _upload(db_session, officer, HEADER + row + "3,,,,\n")

        assert again["skipped"] == 1
        assert again["notices"][0]["notice"] == (
            "Needs review. Already recorded for 5/1/2019 with 2 hours; "
            "this row has 3"
        )

    async def test_the_upload_is_audited(self, db_session, people):
        member, officer = people

        await _upload(
            db_session,
            officer,
            HEADER + f"{member.email},Ropes,continuing_education,2019-05-01,2,,,,\n",
        )

        rows = await db_session.execute(
            select(AuditLog).where(AuditLog.event_type == "training_records_imported")
        )
        entry = rows.scalars().one()
        assert entry.user_id == officer.id

    async def test_an_upper_case_extension_is_accepted(self, db_session, people):
        member, officer = people

        result = await _upload(
            db_session,
            officer,
            HEADER + f"{member.email},Ropes,continuing_education,2019-05-01,2,,,,\n",
            filename="HISTORY.CSV",
        )

        assert result["success"] == 1


@pytest.mark.integration
class TestHistoricalImport:
    async def test_a_failed_row_is_recorded_as_failed(self, db_session, people):
        member, officer = people
        parsed = await _parse(
            db_session,
            officer,
            "email,course_name,completion_date,hours,result\n"
            f"{member.email},EMT exam,2019-05-01,2,Fail\n"
            f"{member.email},EMT exam,2019-05-01,2,Pass\n",
        )
        # The two attempts differ, so the pass is not a repeat of the fail.
        assert [r.duplicate_reason for r in parsed.rows] == [None, None]

        result = await _confirm(db_session, officer, parsed.rows)

        assert result.imported == 2
        records = await _records(db_session, member)
        assert {(r.status, r.passed) for r in records} == {
            (TrainingStatus.FAILED, False),
            (TrainingStatus.COMPLETED, True),
        }

    async def test_a_failed_row_is_not_imported_twice(self, db_session, people):
        member, officer = people
        text = (
            "email,course_name,completion_date,hours,result\n"
            f"{member.email},EMT exam,2019-05-01,2,F\n"
        )
        parsed = await _parse(db_session, officer, text)
        await _confirm(db_session, officer, parsed.rows)

        again = await _parse(db_session, officer, text)

        assert again.rows[0].duplicate_reason == (
            "Already recorded for 5/1/2019 (2 hours)"
        )

    async def test_an_unreadable_result_is_an_error(self, db_session, people):
        member, officer = people

        parsed = await _parse(
            db_session,
            officer,
            "email,course_name,completion_date,hours,result\n"
            f"{member.email},A,2019-05-01,2,see notes\n"
            f"{member.email},B,2019-05-01,2,\n",
        )

        assert parsed.rows[0].errors == ["Unreadable pass or fail: see notes"]
        assert parsed.rows[1].errors == []
        assert parsed.rows[1].passed is None

    async def test_text_too_long_to_store_is_an_error_in_the_preview(
        self, db_session, people
    ):
        member, officer = people

        parsed = await _parse(
            db_session,
            officer,
            "email,course_name,completion_date,hours,cert_number\n"
            f"{member.email},A,2019-05-01,2,{'9' * 101}\n",
        )

        assert parsed.rows[0].errors == [
            "Certification number is too long (101 characters; the most is 100)"
        ]

    async def test_a_figure_no_record_can_hold_fails_its_row_alone(
        self, db_session, people
    ):
        """It used to fail the whole preview with a server error."""
        member, officer = people

        parsed = await _parse(
            db_session,
            officer,
            "email,course_name,completion_date,hours,score\n"
            f"{member.email},A,2019-05-01,1e300,1e300\n"
            f"{member.email},B,2019-05-01,2,90\n",
        )

        assert parsed.rows[0].errors == [
            "Hours too large: 1e300",
            "Invalid number: 1e300",
        ]
        assert parsed.rows[1].errors == []

    async def test_a_negative_score_is_an_error(self, db_session, people):
        member, officer = people

        parsed = await _parse(
            db_session,
            officer,
            "email,course_name,completion_date,hours,score\n"
            f"{member.email},A,2019-05-01,2,-5\n",
        )

        assert parsed.rows[0].errors == ["Score cannot be negative: -5"]

    async def test_a_long_list_of_reasons_says_how_many_it_left_out(
        self, db_session, people
    ):
        member, officer = people
        rows = [
            HistoricalImportParsedRow(
                row_number=n,
                user_id=member.id,
                member_matched=True,
                course_name="A",
                errors=["Missing completion date"],
            )
            for n in range(1, 24)
        ]

        result = await _confirm(db_session, officer, rows)

        assert result.failed == 23
        assert result.errors[-2:] == ["Row 20: Missing completion date", "And 3 more"]

    async def test_a_refused_row_is_named_by_number(self, db_session, people):
        _member_, officer = people

        result = await _confirm(
            db_session,
            officer,
            [
                HistoricalImportParsedRow(
                    row_number=7,
                    user_id="00000000-0000-0000-0000-000000000000",
                    course_name="A",
                    completion_date=date(2019, 5, 1),
                )
            ],
        )

        assert result.errors == ["Row 7: the member is not in this organization"]


@pytest.mark.unit
def test_a_bulk_record_takes_points_over_100():
    """A score may be a raw point total, as on a single record."""
    entry = BulkTrainingRecordEntry(
        user_id="00000000-0000-0000-0000-000000000000",
        course_name="A",
        hours_completed=1,
        score=120,
        passing_score=105,
    )

    assert (entry.score, entry.passing_score) == (120, 105)
