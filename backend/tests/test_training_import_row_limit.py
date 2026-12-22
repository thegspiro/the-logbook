"""A training CSV holds at most 5,000 rows (owner decision 2026-12-20).

Each row of a historical import is matched, checked against the records the
department already holds and against the file's own earlier rows, and read
for hours and times, all inside the request. Nothing bounded how many rows
one upload could make it do, so a small file could hold the worker for
seconds (security review). A file over the limit is refused when it is
uploaded, before any row is matched, and the preview's rows sent back to be
re-checked or imported are held to the same limit.
"""

import io
import uuid
from datetime import date
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException, UploadFile
from pydantic import ValidationError
from sqlalchemy import select

from app.api.v1.endpoints import training as training_endpoints
from app.api.v1.endpoints.training import (
    import_training_csv,
    parse_historical_import,
)
from app.models.training import TrainingRecord
from app.models.user import User
from app.schemas.training import (
    MAX_TRAINING_CSV_ROWS,
    HistoricalImportConfirmRequest,
    HistoricalImportParsedRow,
)


def _upload(text: str) -> UploadFile:
    return UploadFile(filename="history.csv", file=io.BytesIO(text.encode()))


def _history(rows: int, *, blank_lines: int = 0) -> str:
    lines = ["email,course_name,completion_date,hours"]
    lines += [f"m{n}@dept.test,Hazmat Awareness,2019-05-01,2" for n in range(rows)]
    lines += [""] * blank_lines
    return "\n".join(lines) + "\n"


def _row(number: int) -> HistoricalImportParsedRow:
    return HistoricalImportParsedRow(
        row_number=number,
        member_matched=False,
        course_name="Hazmat Awareness",
        course_matched=False,
        completion_date=date(2019, 5, 1),
        errors=[],
    )


@pytest.mark.unit
def test_the_limit_is_five_thousand_rows():
    assert MAX_TRAINING_CSV_ROWS == 5000


@pytest.mark.unit
class TestRowsSentBack:
    """/import/recheck and /import/confirm take the preview's rows back."""

    def test_the_limit_is_accepted(self):
        rows = [_row(n) for n in range(1, MAX_TRAINING_CSV_ROWS + 1)]

        request = HistoricalImportConfirmRequest(rows=rows)

        assert len(request.rows) == MAX_TRAINING_CSV_ROWS

    def test_one_row_over_is_refused(self):
        rows = [_row(n) for n in range(1, MAX_TRAINING_CSV_ROWS + 2)]

        with pytest.raises(ValidationError) as raised:
            HistoricalImportConfirmRequest(rows=rows)

        assert raised.value.errors()[0]["loc"] == ("rows",)


@pytest.mark.integration
class TestUploads:
    @pytest.fixture(autouse=True)
    def _no_malware_scan(self, monkeypatch):
        monkeypatch.setattr(training_endpoints, "reject_if_malicious", AsyncMock())

    async def _officer(self, db_session, admin_id) -> User:
        result = await db_session.execute(select(User).where(User.id == admin_id))
        return result.scalar_one()

    async def test_the_preview_refuses_a_file_over_the_limit(
        self, db_session, setup_org_and_admin
    ):
        _org_id, admin_id = setup_org_and_admin
        officer = await self._officer(db_session, admin_id)

        with pytest.raises(HTTPException) as raised:
            await parse_historical_import(
                file=_upload(_history(MAX_TRAINING_CSV_ROWS + 1)),
                match_by="email",
                db=db_session,
                current_user=officer,
            )

        assert raised.value.status_code == 413
        assert raised.value.detail == (
            "The CSV file has more than 5,000 rows. Split it into files of "
            "5,000 rows or fewer and import each one."
        )

    async def test_the_preview_reads_a_file_at_the_limit(
        self, db_session, setup_org_and_admin
    ):
        """Blank lines are not rows, as the preview does not number them."""
        _org_id, admin_id = setup_org_and_admin
        officer = await self._officer(db_session, admin_id)

        preview = await parse_historical_import(
            file=_upload(_history(MAX_TRAINING_CSV_ROWS, blank_lines=3)),
            match_by="email",
            db=db_session,
            current_user=officer,
        )

        assert preview.total_rows == MAX_TRAINING_CSV_ROWS

    async def test_the_record_upload_refuses_a_file_over_the_limit(
        self, db_session, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        officer = await self._officer(db_session, admin_id)
        member = User(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            username=f"m{uuid.uuid4().hex[:10]}",
            email=f"{uuid.uuid4().hex[:8]}@dept.test",
            first_name="Pat",
            last_name="Member",
            password_hash="x",
        )
        db_session.add(member)
        await db_session.flush()
        header = "memberEmail,courseName,trainingType,completionDate,hoursCompleted\n"
        row = f"{member.email},Upload class,continuing_education,2019-05-01,2\n"

        with pytest.raises(HTTPException) as raised:
            await import_training_csv(
                file=_upload(header + row * (MAX_TRAINING_CSV_ROWS + 1)),
                db=db_session,
                current_user=officer,
            )

        assert raised.value.status_code == 413
        saved = await db_session.execute(
            select(TrainingRecord).where(TrainingRecord.user_id == member.id)
        )
        assert saved.scalars().all() == []
