"""
Compliance & Skills, app review B22 pass 6 (CS6-1, CS6-2, CS6-5, CS6-6).

The scoring, mark-locking and filter fixes need no database, so this module
is unit-only. The database-backed fixes of the same pass (CS6-7, CS6-10) are
in ``test_compliance_skills_pass6_integration.py``.
"""

from datetime import date, datetime, timezone
from types import SimpleNamespace as N
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.services.skills_testing_service import (
    build_score_breakdown,
    calculate_test_result,
    unresolved_criteria,
)

pytestmark = pytest.mark.unit


def _template(sections, **overrides):
    values = dict(
        sections=sections,
        passing_percentage=None,
        require_all_critical=True,
        score_pass_fail_criteria=False,
        time_limit_seconds=None,
    )
    values.update(overrides)
    return N(**values)


def _criterion(index, label, passed, section=0):
    return {
        "criterion_id": f"criterion-{section}-{index}",
        "criterion_label": label,
        "passed": passed,
    }


class TestResultsMatchById:
    """CS6-1: two criteria sharing a label, or two sections sharing a name,
    were matched by text, so the first one's mark answered for both."""

    def test_a_failed_critical_step_is_not_masked_by_a_namesake(self):
        sections = [
            {
                "name": "Donning",
                "criteria": [
                    {"label": "Check seal", "type": "pass_fail"},
                    {"label": "Check seal", "type": "pass_fail", "required": True},
                ],
            }
        ]
        test = N(
            section_results=[
                {
                    "section_id": "section-0",
                    "section_name": "Donning",
                    "criteria_results": [
                        _criterion(0, "Check seal", True),
                        _criterion(1, "Check seal", False),
                    ],
                }
            ]
        )
        template = _template(sections)

        assert calculate_test_result(test, template)[1] == "fail"
        assert len(build_score_breakdown(test, template)["critical_failures"]) == 1

    def test_a_section_sharing_a_name_is_read_from_its_own_result(self):
        sections = [
            {"name": "Part", "criteria": [{"label": "A", "type": "pass_fail"}]},
            {
                "name": "Part",
                "criteria": [{"label": "B", "type": "pass_fail", "required": True}],
            },
        ]
        test = N(
            section_results=[
                {
                    "section_id": "section-0",
                    "section_name": "Part",
                    "criteria_results": [_criterion(0, "A", True)],
                },
                {
                    "section_id": "section-1",
                    "section_name": "Part",
                    "criteria_results": [_criterion(0, "B", False, section=1)],
                },
            ]
        )
        template = _template(sections)

        assert unresolved_criteria(test, template) == []
        assert calculate_test_result(test, template)[1] == "fail"

    def test_a_result_with_no_id_still_matches_by_label(self):
        sections = [
            {
                "name": "S",
                "criteria": [{"label": "Step", "type": "pass_fail", "required": True}],
            }
        ]
        test = N(
            section_results=[
                {
                    "section_name": "S",
                    "criteria_results": [{"criterion_label": "Step", "passed": False}],
                }
            ]
        )
        assert calculate_test_result(test, _template(sections))[1] == "fail"


def _completed_test(org_id, sections_results):
    stamp = datetime(2026, 11, 1, tzinfo=timezone.utc)
    return N(
        id=str(uuid4()),
        organization_id=org_id,
        template_id=str(uuid4()),
        candidate_id=str(uuid4()),
        examiner_id=str(uuid4()),
        requirement_id=None,
        is_practice=False,
        status="completed",
        result="pass",
        overall_score=None,
        validated_at=stamp,
        validated_by=str(uuid4()),
        released_at=None,
        released_by=None,
        voided_at=None,
        voided_by=None,
        void_reason=None,
        returned_at=None,
        returned_by=None,
        return_reason=None,
        return_count=0,
        resume_count=0,
        version=4,
        elapsed_seconds=10,
        notes=None,
        section_results=sections_results,
        started_at=None,
        completed_at=stamp,
        created_at=stamp,
        updated_at=stamp,
        template_snapshot=None,
        result_disclosure=None,
        result_release=None,
        result_viewer_positions=None,
    )


def _scalar(value):
    result = MagicMock()
    result.scalar_one_or_none.return_value = value
    return result


class TestCompletedMarksAreLocked:
    """CS6-2: PATCH on a completed test rewrote its marks under a stored
    result, validation and release that described the old ones."""

    async def _update(self, monkeypatch, new_results, notes=None):
        from app.api.v1.endpoints import skills_testing as endpoint
        from app.schemas.skills_testing import SkillTestUpdate

        org_id = uuid4()
        stored = [
            {
                "section_id": "section-0",
                "section_name": "S",
                "criteria_results": [_criterion(0, "Critical step", True)],
            }
        ]
        test = _completed_test(org_id, stored)
        sections = [
            {
                "name": "S",
                "criteria": [
                    {"label": "Critical step", "type": "pass_fail", "required": True}
                ],
            }
        ]
        template = N(
            id=test.template_id,
            name="T",
            result_disclosure=None,
            result_release=None,
            result_viewer_positions=None,
            **vars(_template(sections)),
        )
        queue = [_scalar(test), _scalar(template)]
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=lambda *a, **k: queue.pop(0) if queue else _scalar(None)
        )
        db.commit = AsyncMock()
        db.refresh = AsyncMock()
        monkeypatch.setattr(
            endpoint, "_org_training_config", AsyncMock(return_value=None)
        )
        monkeypatch.setattr(endpoint, "_can_manage_tests", lambda _user: True)
        officer = N(
            id=uuid4(), organization_id=org_id, username="o", roles=[], positions=[]
        )
        payload = {"section_results": new_results, "expected_version": 4}
        if notes is not None:
            payload["notes"] = notes
        update = SkillTestUpdate(**payload)
        return db, await endpoint.update_test(
            test_id=test.id, test_update=update, db=db, current_user=officer
        )

    async def test_changing_a_mark_is_refused(self, monkeypatch):
        changed = [
            {
                "section_id": "section-0",
                "section_name": "S",
                "criteria_results": [_criterion(0, "Critical step", False)],
            }
        ]
        with pytest.raises(HTTPException) as caught:
            await self._update(monkeypatch, changed)
        assert caught.value.status_code == 400
        assert "marks cannot be changed" in caught.value.detail

    async def test_notes_with_the_same_marks_still_save(self, monkeypatch):
        same = [
            {
                "section_id": "section-0",
                "section_name": "S",
                "criteria_results": [
                    {**_criterion(0, "Critical step", True), "notes": "Good seal"}
                ],
            }
        ]
        db, response = await self._update(monkeypatch, same, notes="Reviewed")
        assert db.commit.await_count == 1
        assert response.result == "pass"


class TestDateFilterUsesTheDepartmentsDay:
    """CS6-5: the records tab's From/To dates were read as UTC days, so an
    evening test in a US department fell on the next day's filter."""

    def test_the_bounds_are_the_departments_midnights(self):
        from app.api.v1.endpoints.skills_testing import _apply_test_filters
        from app.models.skills_testing import SkillTest

        query = _apply_test_filters(
            select(SkillTest),
            organization_id="org",
            status_filter=None,
            candidate_id=None,
            template_id=None,
            include_practice=True,
            pending_validation=False,
            search=None,
            date_from=date(2026, 11, 10),
            date_to=date(2026, 11, 10),
            tz=ZoneInfo("America/New_York"),
        )
        values = sorted(
            value
            for value in query.compile().params.values()
            if isinstance(value, datetime)
        )
        assert values == [
            datetime(2026, 11, 10, 5, tzinfo=timezone.utc),
            datetime(2026, 11, 11, 5, tzinfo=timezone.utc),
        ]


class TestCompleteReadsUnderTheLock:
    """CS6-6: complete_test read the row without a lock, so two taps on
    Complete both saw it in progress and both completed it."""

    async def test_complete_reads_the_row_through_the_lock(self, monkeypatch):
        from app.api.v1.endpoints import skills_testing as endpoint

        org_id = uuid4()
        test = _completed_test(org_id, [])
        db = MagicMock()
        db.execute = AsyncMock(return_value=_scalar(N(requirement_id=None)))
        locked = AsyncMock(return_value=test)
        monkeypatch.setattr(endpoint, "_lock_test_for_transition", locked)
        monkeypatch.setattr(endpoint, "_can_manage_tests", lambda _user: True)
        officer = N(
            id=uuid4(), organization_id=org_id, username="o", roles=[], positions=[]
        )

        with pytest.raises(HTTPException) as caught:
            await endpoint.complete_test(test_id=test.id, db=db, current_user=officer)

        locked.assert_awaited_once()
        assert caught.value.status_code == 400
