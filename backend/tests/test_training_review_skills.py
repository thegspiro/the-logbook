"""Skills tests and online tests: line-by-line review, 2026-12-23."""

import random
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.schemas.knowledge_test import QuestionWrite
from app.services.knowledge_test_questions import (
    AnswerError,
    clean_answer,
    highlight_units,
    question_fields,
    snapshot_entry,
)

IMG = "https://img.example/panel.png"


def _rating(**config):
    return {
        "prompt": "How sure are you?",
        "question_type": "rating_scale",
        "config": {"min": 0, "max": 10, "step": 5, "graded": True, **config},
    }


def _labels(*label_ids):
    return {
        "prompt": "Label the panel",
        "question_type": "image_labeling",
        "image_url": IMG,
        "config": {
            "zones": [
                {
                    "id": f"z{i}",
                    "x": 0.1 * i,
                    "y": 0.1,
                    "width": 0.1,
                    "height": 0.1,
                    "label_id": label,
                }
                for i, label in enumerate(label_ids)
            ],
            "labels": [{"id": "a", "text": "Intake"}, {"id": "b", "text": "Relief"}],
        },
    }


def _calculated(prompt):
    return {
        "prompt": prompt,
        "question_type": "calculated_numeric",
        "config": {
            "formula": "gpm * minutes",
            "variables": [
                {"name": "gpm", "min": 100, "max": 200, "decimals": 0},
                {"name": "minutes", "min": 1, "max": 5, "decimals": 0},
            ],
        },
    }


def _entry(payload):
    fields = question_fields(QuestionWrite(**payload))
    q = SimpleNamespace(id="q1", category_id=None, **fields)
    return snapshot_entry(
        q, default_scoring_mode="all_or_nothing", rng=random.Random(1), shuffle=False
    )


@pytest.mark.unit
class TestKnowledgeQuestions:
    @pytest.mark.parametrize("bad", [[["i1"], "i2"], [{"id": "i1"}]])
    def test_an_unhashable_ordering_answer_is_refused(self, bad):
        entry = _entry(
            {
                "prompt": "Order",
                "question_type": "ordering",
                "config": {
                    "items": [{"id": "i1", "text": "A"}, {"id": "i2", "text": "B"}]
                },
            }
        )
        with pytest.raises(AnswerError):
            clean_answer(entry, bad)

    def test_an_unhashable_dropdown_answer_is_refused(self):
        entry = _entry(
            {
                "prompt": "Turn {{d}}",
                "question_type": "inline_dropdown",
                "config": {
                    "dropdowns": [
                        {
                            "id": "d",
                            "options": [
                                {"id": "l", "text": "Left"},
                                {"id": "r", "text": "Right"},
                            ],
                            "correct_option_id": "r",
                        }
                    ]
                },
            }
        )
        with pytest.raises(AnswerError):
            clean_answer(entry, {"d": ["r"]})

    def test_a_decimal_does_not_end_a_sentence(self):
        _, units, targets = highlight_units(
            "Pull the 1.75 inch line. [[Flow 2.5 gpm.]] Report.", "sentence"
        )
        assert [u["text"] for u in units] == [
            "Pull the 1.75 inch line.",
            "Flow 2.5 gpm.",
            "Report.",
        ]
        assert targets == [units[1]["id"]]

    @pytest.mark.parametrize(
        "config", [{"target": 7}, {"accept_min": 6, "accept_max": 9}]
    )
    def test_a_rating_nobody_can_pick_is_refused(self, config):
        with pytest.raises(ValidationError, match="members can pick"):
            QuestionWrite(**_rating(**config))

    @pytest.mark.parametrize(
        "config", [{"target": 5}, {"accept_min": 6, "accept_max": 10}]
    )
    def test_a_rating_on_a_step_is_kept(self, config):
        QuestionWrite(**_rating(**config))

    def test_one_label_cannot_answer_two_zones(self):
        QuestionWrite(**_labels("a", "b"))
        with pytest.raises(ValidationError, match="same label"):
            QuestionWrite(**_labels("a", "a"))

    def test_a_calculated_prompt_shows_each_variable_and_no_other(self):
        QuestionWrite(**_calculated("{{gpm}} gpm for {{ minutes }} minutes?"))
        with pytest.raises(ValidationError, match="{{gmp}}.*not a variable"):
            QuestionWrite(**_calculated("{{gmp}} gpm for {{minutes}} minutes?"))
        with pytest.raises(ValidationError, match="Put {{minutes}} in the prompt"):
            QuestionWrite(**_calculated("{{gpm}} gpm for a while?"))


@pytest.mark.unit
class TestScoreText:
    @pytest.mark.parametrize(
        ("score", "text"),
        [(79.6, "Failed (79.6%)"), (80.0, "Failed (80%)"), (0, "Failed (0%)")],
    )
    def test_a_near_miss_is_not_rounded_onto_the_mark(self, score, text):
        from app.services.skills_testing_service import _result_headline

        assert (
            _result_headline(SimpleNamespace(result="fail", overall_score=score))
            == text
        )

    def test_export_rows_add_up_to_the_score(self):
        from app.services.skills_testing_service import (
            build_score_breakdown,
            iter_criterion_rows,
        )

        template = SimpleNamespace(
            sections=[
                {
                    "name": "Hose",
                    "criteria": [
                        {"label": "Over", "type": "score", "max_score": 5},
                        {"label": "Waived", "type": "score", "max_score": 5},
                        {"label": "Done", "type": "pass_fail"},
                    ],
                }
            ],
            score_pass_fail_criteria=True,
            require_all_critical=False,
            passing_percentage=70,
        )
        ids = [f"criterion-0-{i}" for i in range(3)]
        test = SimpleNamespace(
            section_results=[
                {
                    "section_id": "section-0",
                    "criteria_results": [
                        {"criterion_id": ids[0], "score": 9, "passed": True},
                        {"criterion_id": ids[1], "score": 4, "waived": True},
                        {"criterion_id": ids[2], "passed": True},
                    ],
                }
            ]
        )
        rows = list(iter_criterion_rows(test, template))
        breakdown = build_score_breakdown(test, template)
        assert [r["points_delta"] for r in rows] == [5.0, 0.0, 1.0]
        assert sum(r["points_delta"] for r in rows) == breakdown["earned"] == 6.0


async def _department(db):
    from tests.test_knowledge_tests import make_dept

    return await make_dept(db)


async def _sheet(db, dept, **over):
    from app.models.skills_testing import SkillTemplate

    template = SkillTemplate(
        organization_id=dept["org_id"],
        name="SCBA Donning",
        status="published",
        version=1,
        sections=[
            {"name": "Don", "criteria": [{"label": "Mask", "type": "pass_fail"}]}
        ],
        **over,
    )
    db.add(template)
    await db.flush()
    return template


async def _skill_test(db, dept, template, **over):
    from app.models.skills_testing import SkillTest

    now = datetime.now(timezone.utc)
    test = SkillTest(
        **{
            "organization_id": dept["org_id"],
            "template_id": template.id,
            "candidate_id": dept["member"].id,
            "status": "completed",
            "result": "fail",
            "overall_score": 40.0,
            "is_practice": False,
            "started_at": now,
            "completed_at": now,
            **over,
        }
    )
    db.add(test)
    await db.flush()
    return test


async def _reset_enrollment(db, dept, when):
    from app.models.training import ProgramEnrollment

    enrollment = await db.get(ProgramEnrollment, dept["progress"].enrollment_id)
    enrollment.enrolled_at = when - timedelta(days=365)
    enrollment.cycle_started_at = when
    await db.flush()


@pytest.mark.integration
class TestAttemptCapStartsAgainWithTheCycle:
    async def test_a_skills_attempt_from_the_last_cycle_is_not_spent(self, db_session):
        from app.services.skills_testing_service import (
            AttemptLimitReached,
            assert_attempts_remaining,
        )

        dept = await _department(db_session)
        dept["requirement"].max_attempts = 1
        template = await _sheet(db_session, dept)
        now = datetime.now(timezone.utc)
        old = now - timedelta(days=30)
        await _skill_test(
            db_session,
            dept,
            template,
            requirement_id=dept["requirement"].id,
            validated_at=old,
            completed_at=old,
        )

        async def check():
            await assert_attempts_remaining(
                db_session,
                str(dept["member"].id),
                str(dept["requirement"].id),
                dept["org_id"],
            )

        with pytest.raises(AttemptLimitReached):
            await check()
        await _reset_enrollment(db_session, dept, now - timedelta(days=1))
        await check()

    async def test_an_online_attempt_from_the_last_cycle_is_not_spent(self, db_session):
        from app.api.v1.endpoints.knowledge_tests import _has_attempts_remaining
        from app.models.knowledge_test import (
            KnowledgeTest,
            KnowledgeTestAttempt,
            KnowledgeTestAttemptRequirement,
        )

        dept = await _department(db_session)
        requirement = dept["requirement"]
        requirement.max_attempts = 1
        # Linked, so attempts are read from the online ledger.
        from app.models.training import ProgramEnrollment, ProgramRequirement

        enrollment = await db_session.get(
            ProgramEnrollment, dept["progress"].enrollment_id
        )
        db_session.add(
            ProgramRequirement(
                program_id=enrollment.program_id,
                requirement_id=requirement.id,
                is_required=True,
                owns_requirement=False,
            )
        )
        test = KnowledgeTest(
            organization_id=dept["org_id"], name="Hazmat", status="published"
        )
        db_session.add(test)
        await db_session.flush()
        old = datetime.now(timezone.utc) - timedelta(days=30)
        attempt = KnowledgeTestAttempt(
            organization_id=dept["org_id"],
            test_id=test.id,
            user_id=str(dept["member"].id),
            attempt_number=1,
            status="submitted",
            passed=False,
            passing_score=80,
            questions_snapshot=[],
            answers={},
            started_at=old,
            submitted_at=old,
        )
        db_session.add(attempt)
        await db_session.flush()
        db_session.add(
            KnowledgeTestAttemptRequirement(
                organization_id=dept["org_id"],
                attempt_id=attempt.id,
                requirement_id=requirement.id,
            )
        )
        await db_session.flush()
        member = str(dept["member"].id)
        assert not await _has_attempts_remaining(db_session, member, requirement)
        await _reset_enrollment(
            db_session, dept, datetime.now(timezone.utc) - timedelta(days=1)
        )
        assert await _has_attempts_remaining(db_session, member, requirement)


@pytest.mark.integration
class TestSkillTestResponses:
    async def test_validating_says_who_validated(self, db_session, monkeypatch):
        from app.api.v1.endpoints import skills_testing as api

        dept = await _department(db_session)
        test = await _skill_test(db_session, dept, await _sheet(db_session, dept))
        body = await api.validate_test(
            test_id=uuid.UUID(test.id), db=db_session, current_user=dept["officer"]
        )
        assert "Olive" in (body.validated_by_name or "")

        voided = await api.void_test(
            test_id=uuid.UUID(test.id),
            void_data=SimpleNamespace(reason="Wrong sheet"),
            db=db_session,
            current_user=dept["officer"],
        )
        assert "Olive" in (voided.validated_by_name or "")
        assert "Olive" in (voided.voided_by_name or "")

    async def test_a_returned_test_has_no_score_and_names_the_officer(self, db_session):
        from app.api.v1.endpoints import skills_testing as api

        dept = await _department(db_session)
        test = await _skill_test(db_session, dept, await _sheet(db_session, dept))
        await api.return_test_for_correction(
            test_id=uuid.UUID(test.id),
            return_data=SimpleNamespace(reason="Step 4"),
            db=db_session,
            current_user=dept["officer"],
        )
        body = await api.get_test(
            test_id=uuid.UUID(test.id), db=db_session, current_user=dept["officer"]
        )
        assert body.overall_score is None
        assert "Olive" in (body.returned_by_name or "")

    @pytest.mark.parametrize("sections", [[], [{"name": "Empty", "criteria": []}]])
    async def test_a_published_sheet_keeps_a_step(self, db_session, sections):
        from fastapi import HTTPException

        from app.api.v1.endpoints import skills_testing as api
        from app.schemas.skills_testing import SkillTemplateUpdate

        dept = await _department(db_session)
        template = await _sheet(db_session, dept)
        with pytest.raises(HTTPException) as refused:
            await api.update_template(
                template_id=uuid.UUID(template.id),
                template_update=SkillTemplateUpdate(sections=sections),
                db=db_session,
                current_user=dept["officer"],
            )
        assert refused.value.status_code == 400

    async def test_the_results_email_says_what_was_recorded(
        self, db_session, monkeypatch
    ):
        from app.api.v1.endpoints import skills_testing as api
        from app.services.email_service import EmailService

        dept = await _department(db_session)
        template = await _sheet(db_session, dept)
        template.sections = [
            {
                "name": "Don",
                "criteria": [
                    {"label": "Seal", "type": "score", "max_score": 5},
                    {"label": "Mask", "type": "score", "max_score": 5},
                    {"label": "Alarm", "type": "score", "max_score": 5},
                ],
            }
        ]
        now = datetime.now(timezone.utc)
        test = await _skill_test(
            db_session,
            dept,
            template,
            overall_score=79.6,
            validated_at=now,
            validated_by=dept["officer"].id,
            result_disclosure="full",
            result_release="on_completion",
            section_results=[
                {
                    "section_id": "section-0",
                    "criteria_results": [
                        {
                            "criterion_id": "criterion-0-0",
                            "score": None,
                            "waived": True,
                        },
                        {"criterion_id": "criterion-0-1", "score": None},
                        {"criterion_id": "criterion-0-2", "score": 4.0},
                    ],
                }
            ],
        )
        sent = {}

        async def _send(self, **kwargs):
            sent.update(kwargs)
            return 1, 0

        monkeypatch.setattr(EmailService, "send_email", _send)
        await api.email_test_results(
            test_id=uuid.UUID(test.id), db=db_session, current_user=dept["officer"]
        )
        body = sent["html_body"]
        assert "None/5" not in body
        assert "Not observed" in body
        assert "4/5 pts" in body
        assert "79.6%" in body
