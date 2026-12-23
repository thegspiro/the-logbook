"""A skill that names its evaluators is signed off only by one of them.

Owner decision 2026-12-15 (CS6-4). A shift report filed by anyone outside the
skill's own list records the skill as pending: no competency and no credit
until a named evaluator confirms it.
"""

from datetime import date, timedelta

import pytest
from sqlalchemy import select, update

from app.models.training import (
    MemberCompetency,
    SkillCheckoff,
    SkillEvaluation,
    TrainingModuleConfig,
)
from app.services.shift_completion_service import ShiftCompletionService
from app.services.training_module_config_service import TrainingModuleConfigService
from tests.test_skill_evaluation_crud import _client, _make_user, dept  # noqa: F401

pytestmark = pytest.mark.integration

URL = "/skill-evaluations/pending-signoffs"


async def _skill(db, dept, allowed) -> SkillEvaluation:  # noqa: F811
    skill = SkillEvaluation(
        organization_id=dept["org_id"], name="Pump Ops", allowed_evaluators=allowed
    )
    db.add(skill)
    db.add(
        TrainingModuleConfig(
            organization_id=dept["org_id"], practical_skills_method="shift_signoffs"
        )
    )
    await db.flush()
    return skill


async def _file_report(db, dept, officer):  # noqa: F811
    return await ShiftCompletionService(db).create_report(
        organization_id=dept["org_id"],
        officer_id=officer.id,
        trainee_id=dept["member"].id,
        shift_date=date.today() - timedelta(days=1),
        hours_on_shift=12,
        skills_observed=[{"skill_name": "Pump Ops", "demonstrated": True}],
    )


async def _checkoffs(db, dept) -> list[SkillCheckoff]:  # noqa: F811
    return list(
        await db.scalars(
            select(SkillCheckoff)
            .where(SkillCheckoff.organization_id == dept["org_id"])
            .execution_options(populate_existing=True)
        )
    )


async def _competencies(db, dept) -> int:  # noqa: F811
    return len(
        (
            await db.scalars(
                select(MemberCompetency).where(
                    MemberCompetency.organization_id == dept["org_id"]
                )
            )
        ).all()
    )


def _roles(dept):  # noqa: F811
    return {"type": "roles", "roles": [dept["trainer_slug"]]}


class TestFilingTheReport:
    async def test_an_officer_off_the_list_leaves_it_pending(
        self, db_session, dept  # noqa: F811
    ):
        await _skill(db_session, dept, _roles(dept))
        await _file_report(db_session, dept, dept["officer"])

        assert [c.status for c in await _checkoffs(db_session, dept)] == ["pending"]
        assert await _competencies(db_session, dept) == 0

    async def test_a_named_evaluator_signs_it_off_by_filing(
        self, db_session, dept  # noqa: F811
    ):
        await _skill(db_session, dept, _roles(dept))
        await _file_report(db_session, dept, dept["driver_trainer"])

        assert [c.status for c in await _checkoffs(db_session, dept)] == ["passed"]
        assert await _competencies(db_session, dept) == 1

    async def test_a_skill_naming_nobody_is_signed_off_by_the_filer(
        self, db_session, dept  # noqa: F811
    ):
        await _skill(db_session, dept, None)
        await _file_report(db_session, dept, dept["officer"])

        assert [c.status for c in await _checkoffs(db_session, dept)] == ["passed"]

    async def test_editing_the_report_keeps_a_pending_sign_off(
        self, db_session, dept  # noqa: F811
    ):
        await _skill(db_session, dept, _roles(dept))
        report = await _file_report(db_session, dept, dept["officer"])
        service = ShiftCompletionService(db_session)

        async def restate(skills):
            return await service._create_skill_checkoffs(
                organization_id=dept["org_id"],
                trainee_id=dept["member"].id,
                officer_id=dept["officer"].id,
                skills_observed=skills,
                report_id=str(report.id),
                restate=True,
            )

        observed = [{"skill_name": "Pump Ops", "demonstrated": True}]
        assert await restate(observed) == []
        assert [c.status for c in await _checkoffs(db_session, dept)] == ["pending"]

        await restate([])
        assert await _checkoffs(db_session, dept) == []

    @pytest.mark.parametrize("how", ["edited", "redacted"])
    async def test_a_skill_taken_off_the_report_stops_waiting(
        self, db_session, dept, how  # noqa: F811
    ):
        await _skill(db_session, dept, _roles(dept))
        report = await _file_report(db_session, dept, dept["officer"])
        config = await TrainingModuleConfigService(db_session).get_config(
            dept["org_id"]
        )
        config.report_review_required = True
        await db_session.flush()
        service = ShiftCompletionService(db_session)
        assert [c.status for c in await _checkoffs(db_session, dept)] == ["pending"]

        if how == "edited":
            edited = await service.update_report(
                report.id, dept["org_id"], dept["officer"].id, {"skills_observed": []}
            )
            assert edited.review_status == "pending_review"
        else:
            await service.review_report(
                report.id,
                dept["org_id"],
                dept["driver_trainer"].id,
                "approved",
                redact_fields=["skills_observed"],
            )
        assert await _checkoffs(db_session, dept) == []

    async def test_one_decided_during_the_edit_is_kept(
        self, db_session, dept  # noqa: F811
    ):
        await _skill(db_session, dept, _roles(dept))
        report = await _file_report(db_session, dept, dept["officer"])
        service = ShiftCompletionService(db_session)
        read = service._report_checkoffs

        async def read_then_somebody_decides(*args):
            rows = await read(*args)
            assert [row.status for row in rows] == ["pending"]
            await db_session.execute(
                update(SkillCheckoff)
                .where(SkillCheckoff.id == rows[0].id)
                .values(status="failed")
                .execution_options(synchronize_session=False)
            )
            return rows

        service._report_checkoffs = read_then_somebody_decides
        report.skills_observed = []
        await service._drop_unlisted_pending_signoffs(report)

        assert [c.status for c in await _checkoffs(db_session, dept)] == ["failed"]


class TestDeciding:
    async def _pending(self, db, dept) -> SkillCheckoff:  # noqa: F811
        await _skill(db, dept, _roles(dept))
        await _file_report(db, dept, dept["officer"])
        return (await _checkoffs(db, dept))[0]

    async def test_who_sees_what_is_waiting(self, db_session, dept):  # noqa: F811
        pending = await self._pending(db_session, dept)
        seen = {}
        for name in ("officer", "driver_trainer", "member", "outsider"):
            async with _client(db_session, dept[name]) as client:
                rows = (await client.get(URL)).json()
            seen[name] = [(r["id"], r["can_sign"]) for r in rows]

        assert seen == {
            # The training officer sees it but is not on the skill's list.
            "officer": [(pending.id, False)],
            "driver_trainer": [(pending.id, True)],
            "member": [],
            "outsider": [],
        }

    async def test_confirming_counts_the_skill_once(
        self, db_session, dept  # noqa: F811
    ):
        pending = await self._pending(db_session, dept)
        async with _client(db_session, dept["driver_trainer"]) as client:
            first = await client.post(f"{URL}/{pending.id}", json={"passed": True})
            again = await client.post(f"{URL}/{pending.id}", json={"passed": True})

        assert (first.status_code, again.status_code) == (204, 400)
        (row,) = await _checkoffs(db_session, dept)
        assert row.status == "passed"
        assert row.evaluator_id == dept["driver_trainer"].id
        assert row.evaluation_results["recorded_by"] == dept["officer"].id
        assert await _competencies(db_session, dept) == 1

    async def test_not_met_counts_for_nothing(self, db_session, dept):  # noqa: F811
        pending = await self._pending(db_session, dept)
        async with _client(db_session, dept["driver_trainer"]) as client:
            res = await client.post(f"{URL}/{pending.id}", json={"passed": False})

        assert res.status_code == 204
        assert [c.status for c in await _checkoffs(db_session, dept)] == ["failed"]
        assert await _competencies(db_session, dept) == 0

    async def test_nobody_else_may_decide(self, db_session, dept):  # noqa: F811
        pending = await self._pending(db_session, dept)
        codes = {}
        for name in ("officer", "member", "outsider"):
            async with _client(db_session, dept[name]) as client:
                res = await client.post(f"{URL}/{pending.id}", json={"passed": True})
            codes[name] = res.status_code

        assert codes == {"officer": 403, "member": 403, "outsider": 404}
        assert [c.status for c in await _checkoffs(db_session, dept)] == ["pending"]

    async def test_an_evaluator_never_decides_their_own(
        self, db_session, dept  # noqa: F811
    ):
        trainer = dept["driver_trainer"]
        await _skill(
            db_session, dept, {"type": "specific_users", "user_ids": [trainer.id]}
        )
        await _file_report(db_session, {**dept, "member": trainer}, dept["officer"])
        (pending,) = await _checkoffs(db_session, dept)
        async with _client(db_session, trainer) as client:
            assert (await client.get(URL)).json() == []
            res = await client.post(f"{URL}/{pending.id}", json={"passed": True})
        assert res.status_code == 403
