"""Owner decisions on skills tests: a pass mark needs points (CS6-3), a void
leaves a requirement met while another pass stands (CS6-9), only the examiner's
return touches the clock (CS6-F3), and only current members are tested (CS7-11).
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException

from app.api.v1.endpoints import skills_testing as endpoint
from app.data.skill_sheet_library import SKILL_SHEETS
from app.models.skills_testing import SkillTemplate, SkillTest
from app.models.training import (
    ProgramEnrollment,
    ProgramRequirement,
    RequirementProgress,
    RequirementProgressStatus,
    RequirementType,
    TrainingProgram,
    TrainingRequirement,
)
from app.models.user import UserStatus
from app.schemas.skills_testing import (
    SkillTemplateCreate,
    SkillTemplateUpdate,
    SkillTestCreate,
    SkillTestUpdate,
    SkillTestVoidRequest,
)
from app.services.skills_testing_service import pass_mark_has_no_points
from tests.test_skill_evaluation_crud import _make_org, _make_user

PASS_FAIL = [
    {
        "name": "Donning",
        "criteria": [{"label": "Checks the seal", "type": "pass_fail"}],
    }
]
SCORED = [
    {
        "name": "Donning",
        "criteria": [
            {"label": "Speed", "type": "score", "max_score": 10, "passing_score": 5}
        ],
    }
]


@pytest.mark.unit
class TestPassMarkNeedsPoints:
    def test_a_mark_nothing_counts_toward(self):
        assert pass_mark_has_no_points(PASS_FAIL, 80, False) is True

    def test_scoring_pass_fail_steps_gives_it_points(self):
        assert pass_mark_has_no_points(PASS_FAIL, 80, True) is False

    def test_a_scored_step_gives_it_points(self):
        assert pass_mark_has_no_points(SCORED, 80, False) is False

    def test_no_mark_is_fine(self):
        assert pass_mark_has_no_points(PASS_FAIL, None, False) is False

    @pytest.mark.parametrize("sheet", SKILL_SHEETS, ids=lambda s: s["name"])
    def test_every_starter_sheet_can_be_published(self, sheet):
        assert not pass_mark_has_no_points(
            sheet["sections"],
            sheet.get("passing_percentage"),
            bool(sheet.get("score_pass_fail_criteria")),
        )


@pytest.fixture
async def dept(db_session):
    org_id = await _make_org(db_session)
    return {
        "org": org_id,
        "officer": await _make_user(db_session, org_id, "Olive", ["training.manage"]),
        "other": await _make_user(db_session, org_id, "Omar", ["training.manage"]),
        "member": await _make_user(db_session, org_id, "Mary"),
    }


async def _template(db, dept, **fields) -> SkillTemplate:
    template = SkillTemplate(
        id=str(uuid.uuid4()),
        organization_id=dept["org"],
        name="SCBA",
        **{"sections": SCORED, "status": "published", **fields},
    )
    db.add(template)
    await db.flush()
    return template


async def _refused(coro) -> HTTPException:
    with pytest.raises(HTTPException) as exc:
        await coro
    return exc.value


@pytest.mark.integration
class TestTheEndpointsRefuseIt:
    async def test_create(self, db_session, dept):
        error = await _refused(
            endpoint.create_template(
                SkillTemplateCreate(
                    name="SCBA", sections=PASS_FAIL, passing_percentage=80
                ),
                db_session,
                dept["officer"],
            )
        )
        assert error.status_code == 400
        assert "no step that earns points" in error.detail

    async def test_update_reads_the_stored_steps(self, db_session, dept):
        template = await _template(db_session, dept, sections=PASS_FAIL, status="draft")
        error = await _refused(
            endpoint.update_template(
                uuid.UUID(template.id),
                SkillTemplateUpdate(passing_percentage=80),
                db_session,
                dept["officer"],
            )
        )
        assert error.status_code == 400

    async def test_publish(self, db_session, dept):
        template = await _template(
            db_session,
            dept,
            sections=PASS_FAIL,
            status="draft",
            passing_percentage=80,
        )
        error = await _refused(
            endpoint.publish_template(
                uuid.UUID(template.id), db_session, dept["officer"]
            )
        )
        assert error.status_code == 400
        assert template.status == "draft"


async def _start(db, dept, candidate, practice):
    template = await _template(db, dept)
    return await endpoint.create_test(
        SkillTestCreate(
            template_id=template.id, candidate_id=candidate.id, is_practice=practice
        ),
        db,
        dept["officer"],
    )


@pytest.mark.integration
class TestOnlyCurrentMembersAreTested:
    @pytest.mark.parametrize("practice", [True, False])
    @pytest.mark.parametrize(
        "status", [UserStatus.DROPPED_VOLUNTARY, UserStatus.DECEASED]
    )
    async def test_a_former_member_is_refused(self, db_session, dept, status, practice):
        dept["member"].status = status
        await db_session.flush()
        error = await _refused(_start(db_session, dept, dept["member"], practice))
        assert error.status_code == 400
        assert "not a current member" in error.detail

    async def test_a_probationary_member_is_tested(self, db_session, dept):
        dept["member"].status = UserStatus.PROBATIONARY
        await db_session.flush()
        test = await _start(db_session, dept, dept["member"], False)
        assert str(test.candidate_id) == dept["member"].id


@pytest.mark.integration
class TestWhoseReturnTouchesTheClock:
    @pytest.mark.parametrize(("viewer", "count"), [("officer", 1), ("other", 0)])
    async def test_only_the_examiners(self, db_session, dept, viewer, count):
        template = await _template(db_session, dept)
        test = SkillTest(
            id=str(uuid.uuid4()),
            organization_id=dept["org"],
            template_id=template.id,
            candidate_id=dept["member"].id,
            examiner_id=dept["officer"].id,
            status="in_progress",
        )
        db_session.add(test)
        await db_session.flush()

        await endpoint.update_test(
            uuid.UUID(test.id), SkillTestUpdate(resumed=True), db_session, dept[viewer]
        )

        assert (test.resume_count or 0) == count


@pytest.mark.integration
class TestVoidingOneOfTwoPasses:
    @pytest.mark.parametrize(
        ("voided_validated", "second_validated", "kept"),
        [
            (timedelta(0), timedelta(hours=1), True),
            (timedelta(0), None, False),
            # Validated before the recertification that began this cycle.
            (timedelta(0), timedelta(days=400), False),
            # So was the voided one: this cycle's credit never came from it.
            (timedelta(days=390), timedelta(days=400), True),
            (timedelta(days=390), None, True),
        ],
    )
    async def test_the_other_pass_keeps_the_requirement(
        self, db_session, dept, voided_validated, second_validated, kept
    ):
        now = datetime.now(timezone.utc)
        requirement = TrainingRequirement(
            id=str(uuid.uuid4()),
            organization_id=dept["org"],
            name="SCBA",
            requirement_type=RequirementType.SKILLS_EVALUATION,
            frequency="one_time",
        )
        program = TrainingProgram(organization_id=dept["org"], name="SCBA program")
        template = await _template(db_session, dept)
        db_session.add_all([requirement, program])
        await db_session.flush()
        enrollment = ProgramEnrollment(
            organization_id=dept["org"],
            user_id=dept["member"].id,
            program_id=program.id,
            enrolled_at=now - timedelta(days=800),
            cycle_started_at=now - timedelta(days=30),
        )
        db_session.add(enrollment)
        await db_session.flush()
        progress = RequirementProgress(
            enrollment_id=enrollment.id,
            requirement_id=requirement.id,
            status=RequirementProgressStatus.COMPLETED,
            progress_percentage=100,
        )
        tests = [
            SkillTest(
                id=str(uuid.uuid4()),
                organization_id=dept["org"],
                template_id=template.id,
                candidate_id=dept["member"].id,
                examiner_id=dept["officer"].id,
                requirement_id=requirement.id,
                status="completed",
                result="pass",
                validated_at=None if ago is None else now - ago,
            )
            for ago in (voided_validated, second_validated)
        ]
        db_session.add_all(
            [
                progress,
                # Owned by the program, so its progress is a ledger of its own.
                ProgramRequirement(
                    program_id=program.id,
                    requirement_id=requirement.id,
                    owns_requirement=True,
                ),
                *tests,
            ]
        )
        await db_session.flush()

        await endpoint.void_test(
            uuid.UUID(tests[0].id),
            SkillTestVoidRequest(reason="Wrong sheet was used"),
            db_session,
            dept["officer"],
        )

        await db_session.refresh(progress)
        assert (progress.status == RequirementProgressStatus.COMPLETED) is kept
