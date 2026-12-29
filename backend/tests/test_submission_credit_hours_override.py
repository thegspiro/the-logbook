"""An approval's credit hours reach the record, zero included.

The review accepts ``override_credit_hours=0`` (a session the department
counts for attendance but grants no credit for), and the record built from the
approval used ``credit_hours or hours_completed``, so the 0 became the full
hours and the officer's decision was lost.
"""

from datetime import date
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.models.training import TrainingRecord
from app.services.imported_signup_service import ImportedSignupService
from app.services.training_submission_service import TrainingSubmissionService

pytestmark = pytest.mark.unit


@pytest.fixture(autouse=True)
def _no_imported_signups(monkeypatch):
    """What approval does to imported sign-ups is covered against a real
    database in test_imported_signups.py."""
    monkeypatch.setattr(ImportedSignupService, "recheck_records", AsyncMock())


def _submission(credit_hours):
    return SimpleNamespace(
        id=str(uuid4()),
        organization_id=str(uuid4()),
        submitted_by=str(uuid4()),
        course_name="Pump operations",
        course_code=None,
        training_type="continuing_education",
        category_id=None,
        completion_date=date(2026, 11, 3),
        start_time=None,
        hours_completed=3.0,
        credit_hours=credit_hours,
        certification_number=None,
        issuing_agency=None,
        instructor=None,
        location=None,
        description=None,
        attachments=[],
        expiration_date=None,
        training_record_id=None,
    )


async def _record_for(credit_hours) -> TrainingRecord:
    db = MagicMock()
    no_member = MagicMock()
    no_member.scalar_one_or_none.return_value = None
    db.execute = AsyncMock(return_value=no_member)
    db.commit = AsyncMock()
    service = TrainingSubmissionService(db)
    return await service._create_record_from_submission(_submission(credit_hours))


@pytest.mark.parametrize(
    ("credit_hours", "expected"),
    [(0.0, 0.0), (1.5, 1.5), (None, 3.0)],
)
async def test_the_record_carries_the_approved_credit_hours(credit_hours, expected):
    record = await _record_for(credit_hours)
    assert record.credit_hours == expected
    assert record.hours_completed == 3.0
