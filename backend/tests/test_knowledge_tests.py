"""Online knowledge tests: question bank, delivery, grading and credit.

Driven through a real app against MySQL. The properties that matter most are
the ones a member could exploit: the answers never reach them before they
submit, the score is the server's, and the requirement's attempt cap holds
the same way it does for an officer's typed-in score.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import insert, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.v1.endpoints import knowledge_tests as endpoint
from app.models.knowledge_test import KnowledgeTestAttempt
from app.models.training import (
    EnrollmentStatus,
    ProgramEnrollment,
    RequirementFrequency,
    RequirementProgress,
    RequirementProgressStatus,
    RequirementType,
    TrainingProgram,
    TrainingRequirement,
)
from app.models.user import Position, User, user_positions

pytestmark = [pytest.mark.integration]


def _uid() -> str:
    return str(uuid.uuid4())


async def _make_org(db: AsyncSession) -> str:
    org_id = _uid()
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone)"
            " VALUES (:id, 'Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"d-{org_id[:8]}"},
    )
    return org_id


async def _make_user(
    db: AsyncSession, org_id: str, first: str, officer: bool = False
) -> User:
    user_id = _uid()
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :org, :un, :fn, 'X', :em, 'hashed', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"u-{user_id[:8]}",
            "fn": first,
            "em": f"u-{user_id[:8]}@test.example",
        },
    )
    if officer:
        position = Position(
            organization_id=org_id,
            name="Training Officer",
            slug=f"to-{user_id[:8]}",
            permissions=["training.manage"],
        )
        db.add(position)
        await db.flush()
        await db.execute(
            insert(user_positions).values(user_id=user_id, position_id=position.id)
        )
    await db.flush()
    return (
        await db.execute(
            select(User).options(selectinload(User.positions)).where(User.id == user_id)
        )
    ).scalar_one()


async def make_dept(db_session: AsyncSession) -> dict:
    """A department with an officer, a member enrolled on a knowledge-test
    requirement, an hours requirement, and an officer in another department."""
    org_id = await _make_org(db_session)
    officer = await _make_user(db_session, org_id, "Olive", officer=True)
    member = await _make_user(db_session, org_id, "Mary")
    requirement = TrainingRequirement(
        organization_id=org_id,
        name="Hazmat Awareness Exam",
        requirement_type=RequirementType.KNOWLEDGE_TEST,
        frequency=RequirementFrequency.ONE_TIME,
        passing_score=80,
        max_attempts=2,
    )
    hours = TrainingRequirement(
        organization_id=org_id,
        name="Annual hours",
        requirement_type=RequirementType.HOURS,
        frequency=RequirementFrequency.ANNUAL,
    )
    db_session.add_all([requirement, hours])
    await db_session.flush()
    program = TrainingProgram(organization_id=org_id, name="Probationary")
    db_session.add(program)
    await db_session.flush()
    enrollment = ProgramEnrollment(
        program_id=program.id,
        user_id=member.id,
        organization_id=org_id,
        status=EnrollmentStatus.ACTIVE,
    )
    db_session.add(enrollment)
    await db_session.flush()
    progress = RequirementProgress(
        enrollment_id=enrollment.id,
        requirement_id=requirement.id,
        status=RequirementProgressStatus.NOT_STARTED,
    )
    db_session.add(progress)

    other_org = await _make_org(db_session)
    outsider = await _make_user(db_session, other_org, "Otto", officer=True)
    await db_session.flush()
    return {
        "org_id": org_id,
        "officer": officer,
        "member": member,
        "requirement": requirement,
        "hours": hours,
        "progress": progress,
        "outsider": outsider,
    }


@pytest.fixture
async def dept(db_session: AsyncSession):
    return await make_dept(db_session)


def _client(db_session, viewer):
    from fastapi import FastAPI
    from httpx import ASGITransport, AsyncClient

    from app.api.dependencies import get_current_user
    from app.core.database import get_db

    app = FastAPI()
    app.include_router(endpoint.router, prefix="/kt")
    app.dependency_overrides[get_current_user] = lambda: viewer
    app.dependency_overrides[get_db] = lambda: db_session
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


QUESTIONS = [
    {
        "prompt": "Placard colour for flammable liquids?",
        "question_type": "single_choice",
        "options": [
            {"text": "Red", "correct": True},
            {"text": "Green", "correct": False},
            {"text": "White", "correct": False},
        ],
        "explanation": "Class 3 placards are red.",
    },
    {
        "prompt": "Which are PPE levels?",
        "question_type": "multiple_choice",
        "options": [
            {"text": "Level A", "correct": True},
            {"text": "Level B", "correct": True},
            {"text": "Level Z", "correct": False},
        ],
    },
    {
        "prompt": "The ERG is published every four years.",
        "question_type": "true_false",
        "options": [
            {"text": "True", "correct": True},
            {"text": "False", "correct": False},
        ],
    },
    {
        "prompt": "Isolation distance for an unknown spill?",
        "question_type": "single_choice",
        "options": [
            {"text": "330 ft", "correct": True},
            {"text": "30 ft", "correct": False},
        ],
    },
    {
        "prompt": "Decon happens in which zone?",
        "question_type": "single_choice",
        "options": [
            {"text": "Warm", "correct": True},
            {"text": "Cold", "correct": False},
        ],
    },
]


async def _published_test(db_session, dept, **settings) -> dict:
    async with _client(db_session, dept["officer"]) as client:
        created = await client.post(
            "/kt",
            json={
                "name": "Hazmat Awareness",
                "requirement_id": dept["requirement"].id,
                **settings,
            },
        )
        assert created.status_code == 201, created.text
        test_id = created.json()["id"]
        for q in QUESTIONS:
            resp = await client.post(f"/kt/{test_id}/questions", json=q)
            assert resp.status_code == 201, resp.text
        published = await client.patch(f"/kt/{test_id}", json={"status": "published"})
        assert published.status_code == 200, published.text
    return published.json()


def _correct_answers(test_detail: dict, attempt: dict) -> dict:
    by_id = {q["id"]: q for q in test_detail["questions"]}
    return {
        q["id"]: [o["id"] for o in by_id[q["id"]]["options"] if o["correct"]]
        for q in attempt["questions"]
    }


class TestAuthoring:
    async def test_member_cannot_author_or_see_drafts(self, db_session, dept):
        async with _client(db_session, dept["officer"]) as client:
            draft = (await client.post("/kt", json={"name": "Draft"})).json()
        async with _client(db_session, dept["member"]) as client:
            create = await client.post("/kt", json={"name": "Mine"})
            listed = await client.get("/kt")
            got = await client.get(f"/kt/{draft['id']}")
        assert create.status_code == 403
        assert listed.json() == []
        assert got.status_code == 404

    async def test_requirement_link_must_be_an_own_knowledge_test(
        self, db_session, dept
    ):
        async with _client(db_session, dept["officer"]) as client:
            hours = await client.post(
                "/kt", json={"name": "X", "requirement_id": dept["hours"].id}
            )
        async with _client(db_session, dept["outsider"]) as client:
            foreign = await client.post(
                "/kt", json={"name": "X", "requirement_id": dept["requirement"].id}
            )
        assert hours.status_code == 400
        assert foreign.status_code == 400

    async def test_question_validation(self, db_session, dept):
        async with _client(db_session, dept["officer"]) as client:
            test = (await client.post("/kt", json={"name": "Q"})).json()
            two_right = await client.post(
                f"/kt/{test['id']}/questions",
                json={
                    "prompt": "?",
                    "question_type": "single_choice",
                    "options": [
                        {"text": "a", "correct": True},
                        {"text": "b", "correct": True},
                    ],
                },
            )
            empty_publish = await client.patch(
                f"/kt/{test['id']}", json={"status": "published"}
            )
        assert two_right.status_code == 422
        assert empty_publish.status_code == 409

    async def test_other_departments_test_is_invisible(self, db_session, dept):
        test = await _published_test(db_session, dept)
        async with _client(db_session, dept["outsider"]) as client:
            got = await client.get(f"/kt/{test['id']}")
            start = await client.post(f"/kt/{test['id']}/attempts")
        assert got.status_code == 404
        assert start.status_code == 404


class TestSitting:
    async def test_answers_are_never_delivered_before_submission(
        self, db_session, dept
    ):
        test = await _published_test(db_session, dept, show_correct_answers=False)
        async with _client(db_session, dept["member"]) as client:
            detail = await client.get(f"/kt/{test['id']}")
            attempt = await client.post(f"/kt/{test['id']}/attempts")
        assert "questions" not in detail.json()
        body = attempt.json()
        assert attempt.status_code == 201
        assert body["review"] is None
        for q in body["questions"]:
            assert set(q) == {
                "id",
                "prompt",
                "question_type",
                "options",
                "points",
                "config",
                "image_url",
                "scenario",
                "locked_progression",
                "locked",
            }
            # A choice question's config carries nothing; the key is the
            # options' ``correct`` flags, which never leave the server.
            assert q["config"] == {}
            for option in q["options"]:
                assert set(option) == {"id", "text"}

    async def test_a_full_pass_is_graded_and_credited(self, db_session, dept):
        test = await _published_test(db_session, dept, show_correct_answers=True)
        async with _client(db_session, dept["officer"]) as client:
            detail = (await client.get(f"/kt/{test['id']}")).json()
        async with _client(db_session, dept["member"]) as client:
            attempt = (await client.post(f"/kt/{test['id']}/attempts")).json()
            # Starting again resumes rather than drawing a second paper.
            again = (await client.post(f"/kt/{test['id']}/attempts")).json()
            saved = await client.put(
                f"/kt/attempts/{attempt['id']}/answers",
                json={"answers": _correct_answers(detail, attempt)},
            )
            result = await client.post(f"/kt/attempts/{attempt['id']}/submit")
        assert again["id"] == attempt["id"]
        assert saved.status_code == 200
        body = result.json()
        assert body["status"] == "submitted"
        assert body["score"] == 100.0
        assert body["passed"] is True
        assert body["credited"] is True
        assert all(q["correct"] for q in body["review"])
        await db_session.refresh(dept["progress"])
        assert dept["progress"].status == RequirementProgressStatus.COMPLETED
        notes = dept["progress"].progress_notes
        assert notes["test_attempts"][-1]["source"] == "online_test"
        assert notes["latest_score"] == 100.0

    async def test_multiple_choice_needs_the_exact_set(self, db_session, dept):
        test = await _published_test(db_session, dept)
        async with _client(db_session, dept["officer"]) as client:
            detail = (await client.get(f"/kt/{test['id']}")).json()
        async with _client(db_session, dept["member"]) as client:
            attempt = (await client.post(f"/kt/{test['id']}/attempts")).json()
            answers = _correct_answers(detail, attempt)
            multi = next(
                q
                for q in attempt["questions"]
                if q["question_type"] == "multiple_choice"
            )
            # Ticking every box is not "including the right ones".
            answers[multi["id"]] = [o["id"] for o in multi["options"]]
            await client.put(
                f"/kt/attempts/{attempt['id']}/answers", json={"answers": answers}
            )
            result = (await client.post(f"/kt/attempts/{attempt['id']}/submit")).json()
        assert result["score"] == 80.0
        # Answers hidden: the test does not show them, and this is the member.
        assert result["review"] is None

    async def test_answers_are_validated_against_the_paper(self, db_session, dept):
        test = await _published_test(db_session, dept)
        async with _client(db_session, dept["member"]) as client:
            attempt = (await client.post(f"/kt/{test['id']}/attempts")).json()
            single = next(
                q for q in attempt["questions"] if q["question_type"] == "single_choice"
            )
            bad_question = await client.put(
                f"/kt/attempts/{attempt['id']}/answers",
                json={"answers": {"nope": []}},
            )
            two_for_one = await client.put(
                f"/kt/attempts/{attempt['id']}/answers",
                json={"answers": {single["id"]: [o["id"] for o in single["options"]]}},
            )
        assert bad_question.status_code == 400
        assert two_for_one.status_code == 400

    async def test_another_member_cannot_touch_an_attempt(self, db_session, dept):
        test = await _published_test(db_session, dept)
        other = await _make_user(db_session, dept["org_id"], "Nosy")
        async with _client(db_session, dept["member"]) as client:
            attempt = (await client.post(f"/kt/{test['id']}/attempts")).json()
        async with _client(db_session, other) as client:
            got = await client.get(f"/kt/attempts/{attempt['id']}")
            submit = await client.post(f"/kt/attempts/{attempt['id']}/submit")
        async with _client(db_session, dept["officer"]) as client:
            officer_view = await client.get(f"/kt/attempts/{attempt['id']}")
            officer_submit = await client.post(f"/kt/attempts/{attempt['id']}/submit")
        assert got.status_code == 404
        assert submit.status_code == 404
        assert officer_view.status_code == 200
        # Only the member sitting it may submit it.
        assert officer_submit.status_code == 404

    async def test_question_count_draws_a_subset(self, db_session, dept):
        test = await _published_test(db_session, dept, question_count=3)
        async with _client(db_session, dept["member"]) as client:
            attempt = (await client.post(f"/kt/{test['id']}/attempts")).json()
            listed = (await client.get("/kt")).json()
        assert len(attempt["questions"]) == 3
        # A member is told how many they will be asked, not the bank size.
        assert listed[0]["active_question_count"] == 3

    async def test_an_expired_attempt_is_graded_on_what_was_saved(
        self, db_session, dept
    ):
        test = await _published_test(db_session, dept, time_limit_minutes=5)
        async with _client(db_session, dept["member"]) as client:
            attempt = (await client.post(f"/kt/{test['id']}/attempts")).json()
        row = await db_session.get(KnowledgeTestAttempt, attempt["id"])
        row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=5)
        await db_session.flush()
        async with _client(db_session, dept["member"]) as client:
            late = await client.put(
                f"/kt/attempts/{attempt['id']}/answers", json={"answers": {}}
            )
            got = (await client.get(f"/kt/attempts/{attempt['id']}")).json()
        assert late.status_code == 409
        assert got["status"] == "submitted"
        assert got["score"] == 0.0


class TestAttemptCap:
    async def test_the_requirement_cap_is_shared_with_officer_scores(
        self, db_session, dept
    ):
        test = await _published_test(db_session, dept)
        # Two failed attempts already recorded the old way, by an officer.
        dept["progress"].progress_notes = {
            "test_attempts": [{"score": 40, "passed": False}] * 2
        }
        dept["progress"].status = RequirementProgressStatus.IN_PROGRESS
        await db_session.flush()
        async with _client(db_session, dept["member"]) as client:
            refused = await client.post(f"/kt/{test['id']}/attempts")
        assert refused.status_code == 400
        assert "Maximum attempts" in refused.json()["detail"]

    async def test_a_failed_attempt_spends_one(self, db_session, dept):
        test = await _published_test(db_session, dept)
        async with _client(db_session, dept["member"]) as client:
            for _ in range(2):
                attempt = (await client.post(f"/kt/{test['id']}/attempts")).json()
                done = (
                    await client.post(f"/kt/attempts/{attempt['id']}/submit")
                ).json()
                assert done["passed"] is False
                assert done["credited"] is True
            third = await client.post(f"/kt/{test['id']}/attempts")
        assert third.status_code == 400

    async def test_delete_is_refused_once_sat(self, db_session, dept):
        test = await _published_test(db_session, dept)
        async with _client(db_session, dept["member"]) as client:
            await client.post(f"/kt/{test['id']}/attempts")
        async with _client(db_session, dept["officer"]) as client:
            refused = await client.delete(f"/kt/{test['id']}")
            attempts = (await client.get(f"/kt/{test['id']}/attempts")).json()
        assert refused.status_code == 409
        assert [a["user_name"] for a in attempts] == [dept["member"].display_name]


class TestLinkedDepartmentRequirement:
    """Department requirements linked into a program (owns_requirement=False)
    project compliance rather than mutating progress_notes directly."""

    async def _link_requirement(self, db_session: AsyncSession, dept):
        from app.models.training import ProgramRequirement

        enrollment = await db_session.get(
            ProgramEnrollment, dept["progress"].enrollment_id
        )
        link = ProgramRequirement(
            program_id=enrollment.program_id,
            requirement_id=dept["requirement"].id,
            is_required=True,
            owns_requirement=False,
        )
        db_session.add(link)
        await db_session.flush()
        return enrollment

    async def test_passing_online_test_credits_linked_enrollment_and_compliance(
        self, db_session, dept
    ):
        from app.services.training_service import TrainingService

        enrollment = await self._link_requirement(db_session, dept)
        test = await _published_test(db_session, dept)
        bank = {q["id"]: q for q in test["questions"]}

        async with _client(db_session, dept["member"]) as client:
            attempt = (await client.post(f"/kt/{test['id']}/attempts")).json()
            answers = {
                q["id"]: [o["id"] for o in bank[q["id"]]["options"] if o["correct"]]
                for q in attempt["questions"]
            }
            await client.put(
                f"/kt/attempts/{attempt['id']}/answers", json={"answers": answers}
            )
            done = (await client.post(f"/kt/attempts/{attempt['id']}/submit")).json()

        assert done["passed"] is True
        assert done["credited"] is True

        await db_session.refresh(dept["progress"])
        await db_session.refresh(enrollment)
        assert dept["progress"].status == RequirementProgressStatus.COMPLETED
        assert dept["progress"].progress_percentage == 100.0
        assert enrollment.progress_percentage == 100.0

        svc = TrainingService(db_session)
        req_progress = await svc.check_requirement_progress(
            dept["member"].id,
            dept["requirement"].id,
            dept["org_id"],
        )
        assert req_progress.is_complete is True
        assert req_progress.percentage_complete == 100.0
        assert req_progress.completed_hours == 1.0
        assert req_progress.required_hours == 1.0

        from uuid import UUID

        from app.api.v1.endpoints.training import (
            get_compliance_summary,
            get_training_dashboard_summary,
        )

        summary = await get_compliance_summary(
            user_id=UUID(dept["member"].id),
            db=db_session,
            current_user=dept["member"],
        )
        assert summary.requirements_met == 1

        dash = await get_training_dashboard_summary(
            expiration_days=90,
            db=db_session,
            current_user=dept["officer"],
        )
        assert all(
            entry["requirement_id"] != str(dept["requirement"].id)
            for entry in dash["members_needing_intervention"]
            if entry["member_id"] == str(dept["member"].id)
        )

    async def test_max_attempts_enforced_on_linked_department_requirement(
        self, db_session, dept
    ):
        await self._link_requirement(db_session, dept)
        dept["requirement"].max_attempts = 1
        await db_session.flush()
        test = await _published_test(db_session, dept)

        async with _client(db_session, dept["member"]) as client:
            first = (await client.post(f"/kt/{test['id']}/attempts")).json()
            done = (await client.post(f"/kt/attempts/{first['id']}/submit")).json()
            assert done["passed"] is False
            assert done["credited"] is True

            second = await client.post(f"/kt/{test['id']}/attempts")

        assert second.status_code == 400
        assert "Maximum attempts" in second.json()["detail"]

        await db_session.refresh(dept["progress"])
        # No attempts left, so it no longer reads as under way (CS9-2).
        assert dept["progress"].status == RequirementProgressStatus.NOT_STARTED

    def test_online_pass_in_excluded_current_month_is_not_credited_early(self):
        from datetime import date
        from types import SimpleNamespace

        from app.services.training_compliance import (
            evaluate_member_requirement_detail,
        )

        req = SimpleNamespace(
            id="req-kt-annual",
            requirement_type=RequirementType.KNOWLEDGE_TEST,
            frequency=RequirementFrequency.ANNUAL,
            include_current_month=None,
            due_date_type=None,
            due_date=None,
            period_start_month=None,
            period_start_day=None,
            period_end_month=None,
            period_end_day=None,
            rolling_period_months=None,
            recency_months=None,
            training_type=None,
            year=None,
            name="Annual Exam",
        )
        # Graded on May 15 with current month excluded -> cutoff is April 30.
        # Whether a May 10 pass counts yet is the department's choice
        # (count_excluded_month, owner decision 2026-12-14): not when it
        # holds the month back...
        ev = evaluate_member_requirement_detail(
            req,
            [],
            date(2026, 5, 15),
            org_include_current_month=False,
            knowledge_test_attempts={
                "req-kt-annual": [(date(2026, 5, 10), True, True)]
            },
            count_excluded_month=False,
        )
        assert ev.status == "not_started"

        # ...and yes when it counts the month's training through today.
        ev_counted = evaluate_member_requirement_detail(
            req,
            [],
            date(2026, 5, 15),
            org_include_current_month=False,
            knowledge_test_attempts={
                "req-kt-annual": [(date(2026, 5, 10), True, True)]
            },
            count_excluded_month=True,
        )
        assert ev_counted.status == "completed"

        # A pass on or before April 30 is credited.
        ev_prior = evaluate_member_requirement_detail(
            req,
            [],
            date(2026, 5, 15),
            org_include_current_month=False,
            knowledge_test_attempts={
                "req-kt-annual": [(date(2026, 4, 30), True, True)]
            },
        )
        assert ev_prior.status == "completed"

    async def test_resetting_program_owned_requirement_restores_attempts(
        self, db_session, dept
    ):
        from uuid import UUID

        from app.services.training_program_service import TrainingProgramService

        dept["requirement"].max_attempts = 1
        await db_session.flush()
        test = await _published_test(db_session, dept)

        async with _client(db_session, dept["member"]) as client:
            first = (await client.post(f"/kt/{test['id']}/attempts")).json()
            await client.post(f"/kt/attempts/{first['id']}/submit")
            blocked = await client.post(f"/kt/{test['id']}/attempts")
            assert blocked.status_code == 400

        svc = TrainingProgramService(db_session)
        progress, err = await svc.reset_requirement_progress(
            UUID(dept["progress"].id), dept["org_id"]
        )
        assert err is None
        assert progress is not None

        async with _client(db_session, dept["member"]) as client:
            resumed = await client.post(f"/kt/{test['id']}/attempts")
            assert resumed.status_code == 201

    async def test_open_attempt_on_one_test_blocks_opening_sibling_test_at_cap(
        self, db_session, dept
    ):
        await self._link_requirement(db_session, dept)
        dept["requirement"].max_attempts = 1
        await db_session.flush()

        test_a = await _published_test(db_session, dept)
        test_b = await _published_test(db_session, dept)

        async with _client(db_session, dept["member"]) as client:
            started = await client.post(f"/kt/{test_a['id']}/attempts")
            assert started.status_code == 201

            # With max_attempts=1 and test A still open, starting test B must be blocked.
            sibling = await client.post(f"/kt/{test_b['id']}/attempts")
            assert sibling.status_code == 400
            assert "Maximum attempts" in sibling.json()["detail"]

        # Once test A is archived, its unfinished sitting must not block replacement test B.
        async with _client(db_session, dept["officer"]) as officer_client:
            archived = await officer_client.patch(
                f"/kt/{test_a['id']}", json={"status": "archived"}
            )
            assert archived.status_code == 200

        async with _client(db_session, dept["member"]) as client:
            replacement = await client.post(f"/kt/{test_b['id']}/attempts")
            assert replacement.status_code == 201
