"""The Training Progress report counts the enrollments of current members only.

App review B16 pass 7: the report's member list already left soft-deleted
members out, but their enrollments were still counted. Each read "Unknown"
and still went into the total, the status counts and the average progress,
the class of defect RPT2-37 fixed in the Annual Training report.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.models.training import EnrollmentStatus
from app.services.reports_service import ReportsService

pytestmark = pytest.mark.unit


def _all(items):
    result = MagicMock()
    result.scalars.return_value.all.return_value = items
    result.scalars.return_value.unique.return_value.all.return_value = items
    return result


def _enrollment(user_id, progress):
    return SimpleNamespace(
        id=uuid4(),
        user_id=user_id,
        program=SimpleNamespace(name="Recruit Academy"),
        program_id="prog-1",
        status=EnrollmentStatus.ACTIVE,
        progress_percentage=progress,
        requirement_progress=[],
        enrolled_at=None,
        target_completion_date=None,
        completed_at=None,
    )


async def test_a_deleted_members_enrollment_is_not_counted():
    current = SimpleNamespace(
        id="current", first_name="Pat", last_name="Member", username="pat"
    )
    db = MagicMock()
    db.execute = AsyncMock(
        side_effect=[
            _all([_enrollment("current", 40.0), _enrollment("deleted", 100.0)]),
            _all([current]),
        ]
    )

    out = await ReportsService(db)._generate_training_progress(uuid4())

    assert [e["member_id"] for e in out["entries"]] == ["current"]
    assert out["total_enrollments"] == 1
    assert out["average_progress"] == 40.0
    assert out["status_summary"]["active"] == 1
