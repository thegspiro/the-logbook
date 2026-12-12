"""``GET /effectiveness/summary/{course_id}`` is scoped like the list beside it.

TRX-3 confined ``GET /effectiveness/evaluations`` to a non-officer's own
submissions, because effectiveness evaluations carry ratings members would not
expect coworkers to read. The summary endpoint was left aggregating the whole
organization for any authenticated member, so on a course with one other
evaluation the "average" was that colleague's rating. It now passes the same
``user_id`` the list does, through the real service method so a signature
drift fails here rather than in production.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest

from app.api.v1.endpoints.training_enhancements import get_effectiveness_summary
from app.services.training_enhancement_service import TrainingEffectivenessService

pytestmark = pytest.mark.unit


def _user_with(*permissions: str):
    return SimpleNamespace(
        id="user-1",
        organization_id="org-1",
        rank=None,
        positions=[SimpleNamespace(permissions=list(permissions))],
    )


def _db_returning(rows):
    db = MagicMock()
    result = MagicMock()
    result.scalars.return_value.all.return_value = rows
    db.execute = AsyncMock(return_value=result)
    return db


async def _summary_query_for(user):
    """Run the endpoint against the real service and return its WHERE clause."""
    db = _db_returning([])
    await get_effectiveness_summary(course_id=uuid4(), db=db, current_user=user)
    return str(db.execute.await_args.args[0].whereclause)


class TestSummaryScoping:
    async def test_a_member_summarises_only_their_own_evaluations(self):
        assert "user_id" in await _summary_query_for(_user_with())

    @pytest.mark.parametrize("permission", ["training.manage", "training.view_all"])
    async def test_an_officer_summarises_the_whole_organization(self, permission):
        assert "user_id" not in await _summary_query_for(_user_with(permission))

    async def test_the_member_id_is_what_is_passed(self):
        course_id = uuid4()
        with patch(
            "app.api.v1.endpoints.training_enhancements.TrainingEffectivenessService"
        ) as ServiceCls:
            instance = ServiceCls.return_value
            instance.get_course_effectiveness_summary = AsyncMock(
                return_value={"total_evaluations": 0, "evaluations_by_level": {}}
            )

            await get_effectiveness_summary(
                course_id=course_id, db=SimpleNamespace(), current_user=_user_with()
            )

        instance.get_course_effectiveness_summary.assert_awaited_once_with(
            str(course_id), "org-1", user_id="user-1"
        )


class TestSummaryShape:
    async def test_averages_are_over_the_rows_returned(self):
        rows = [
            SimpleNamespace(
                overall_rating=rating,
                knowledge_gain_percentage=None,
                behavior_rating=None,
                evaluation_level=SimpleNamespace(value="reaction"),
            )
            for rating in (2.0, 4.0)
        ]
        service = TrainingEffectivenessService(_db_returning(rows))

        summary = await service.get_course_effectiveness_summary(
            "course-1", "org-1", user_id="user-1"
        )

        assert summary["total_evaluations"] == 2
        assert summary["avg_overall_rating"] == 3.0
        assert summary["evaluations_by_level"] == {"reaction": 2}
