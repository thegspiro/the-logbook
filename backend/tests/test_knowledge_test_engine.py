"""The knowledge-test engine end to end, against MySQL: reusable banks and
topics, draw quotas, scenarios with locked progression, officer review,
retakes, multi-requirement credit and evidence uploads.

The legacy single-requirement flows stay covered by test_knowledge_tests.py.
"""

import base64
import os
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select, update

from app.api.v1.endpoints import knowledge_test_library as library
from app.api.v1.endpoints import knowledge_tests as endpoint
from app.models.knowledge_test import (
    KnowledgeTestAttempt,
    KnowledgeTestAttemptRequirement,
    KnowledgeTestEvidence,
    KnowledgeTestEvidenceReservation,
    KnowledgeTestRequirementLink,
    KnowledgeTestRetakeUnlock,
)
from app.models.training import (
    ProgramEnrollment,
    ProgramRequirement,
    RequirementFrequency,
    RequirementProgress,
    RequirementProgressStatus,
    RequirementType,
    TrainingProgram,
    TrainingRequirement,
)
from app.services import file_storage_service as file_storage
from app.services import upload_relocation
from app.services.file_storage_service import StorageArea
from app.services.knowledge_test_evidence import remove_member_evidence
from app.services.training_compliance import load_knowledge_test_attempts
from app.services.training_requirement_removal import purge_requirement
from app.utils.photo_metadata import strip_photo_metadata
from tests.test_knowledge_tests import _make_user, make_dept
from tests.test_upload_photo_metadata import JPEG as GPS_JPEG

pytestmark = [pytest.mark.integration]


@pytest.fixture
async def dept(db_session):
    return await make_dept(db_session)


# A 1x1 transparent PNG.
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA"
    "60e6kgAAAABJRU5ErkJggg=="
)


def _client(db_session, viewer):
    from fastapi import FastAPI
    from httpx import ASGITransport, AsyncClient

    from app.api.dependencies import get_current_user
    from app.core.database import get_db

    app = FastAPI()
    app.include_router(endpoint.router, prefix="/kt")
    app.include_router(library.router, prefix="/lib")
    app.dependency_overrides[get_current_user] = lambda: viewer
    app.dependency_overrides[get_db] = lambda: db_session
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


def _choice(prompt: str, **extra) -> dict:
    return {
        "prompt": prompt,
        "question_type": "single_choice",
        "options": [
            {"id": "right", "text": "Right", "correct": True},
            {"id": "wrong", "text": "Wrong"},
        ],
        **extra,
    }


def _numeric(prompt: str, **extra) -> dict:
    return {
        "prompt": prompt,
        "question_type": "numeric",
        "config": {"answer": 150, "tolerance": 5},
        **extra,
    }


async def _ok(resp, code=200):
    assert resp.status_code == code, resp.text
    return resp.json()


async def _make_test(client, questions, **settings) -> dict:
    test = await _ok(await client.post("/kt", json={"name": "T", **settings}), 201)
    for q in questions:
        test = await _ok(await client.post(f"/kt/{test['id']}/questions", json=q), 201)
    return test


async def _publish(client, test_id) -> dict:
    return await _ok(await client.patch(f"/kt/{test_id}", json={"status": "published"}))


class TestBanksAndDraws:
    async def test_bank_topics_and_quotas(self, db_session, dept):
        async with _client(db_session, dept["officer"]) as client:
            hazmat = await _ok(
                await client.post("/lib/categories", json={"name": "HazMat"}), 201
            )
            ems = await _ok(
                await client.post("/lib/categories", json={"name": "EMS"}), 201
            )
            dup = await client.post("/lib/categories", json={"name": "HazMat"})
            bank = await _ok(
                await client.post("/lib/banks", json={"name": "Core"}), 201
            )
            for i in range(6):
                await _ok(
                    await client.post(
                        f"/lib/banks/{bank['id']}/questions",
                        json=_choice(f"H{i}", category_id=hazmat["id"]),
                    ),
                    201,
                )
            for i in range(6):
                await _ok(
                    await client.post(
                        f"/lib/banks/{bank['id']}/questions",
                        json=_choice(f"E{i}", category_id=ems["id"]),
                    ),
                    201,
                )
            for i in range(4):
                await _ok(
                    await client.post(
                        f"/lib/banks/{bank['id']}/questions", json=_numeric(f"N{i}")
                    ),
                    201,
                )
            test = await _make_test(
                client,
                [_choice("Own question")],
                bank_ids=[bank["id"]],
                question_count=8,
                draw_rules=[
                    {"category_id": hazmat["id"], "count": 3},
                    {"category_id": ems["id"], "count": 2},
                    {"question_type": "numeric", "count": 2},
                ],
            )
            assert test["drawable_unit_count"] == 17
            assert test["banks"][0]["id"] == bank["id"]
            await _publish(client, test["id"])
            listed = await _ok(await client.get("/lib/banks"))
            categories = await _ok(await client.get("/lib/categories"))
        assert dup.status_code == 409
        assert listed[0]["tests"][0]["id"] == test["id"]
        assert {c["name"]: c["question_count"] for c in categories} == {
            "EMS": 6,
            "HazMat": 6,
        }

        async with _client(db_session, dept["member"]) as client:
            listed_member = await _ok(await client.get("/kt"))
            attempt = await _ok(await client.post(f"/kt/{test['id']}/attempts"), 201)
        assert listed_member[0]["active_question_count"] == 8
        prompts = [q["prompt"] for q in attempt["questions"]]
        assert len(prompts) == 8
        assert sum(p.startswith("H") for p in prompts) >= 3
        assert sum(p.startswith("E") for p in prompts) >= 2
        assert sum(p.startswith("N") for p in prompts) >= 2

    async def test_impossible_rules_cannot_be_published(self, db_session, dept):
        async with _client(db_session, dept["officer"]) as client:
            test = await _make_test(
                client,
                [_choice("Only one")],
                draw_rules=[{"question_type": "numeric", "count": 1}],
            )
            refused = await client.patch(
                f"/kt/{test['id']}", json={"status": "published"}
            )
        assert refused.status_code == 409

    async def test_bank_in_use_is_protected(self, db_session, dept):
        async with _client(db_session, dept["officer"]) as client:
            bank = await _ok(await client.post("/lib/banks", json={"name": "B"}), 201)
            detail = await _ok(
                await client.post(
                    f"/lib/banks/{bank['id']}/questions", json=_choice("Q")
                ),
                201,
            )
            question_id = detail["questions"][0]["id"]
            a = await _make_test(client, [], bank_ids=[bank["id"]])
            b = await _make_test(client, [], bank_ids=[bank["id"]])
            await _publish(client, a["id"])
            await _publish(client, b["id"])
            delete_bank = await client.delete(f"/lib/banks/{bank['id']}")
            delete_question = await client.delete(
                f"/lib/banks/{bank['id']}/questions/{question_id}"
            )
            retire = await client.patch(
                f"/lib/banks/{bank['id']}", json={"active": False}
            )
            shared = await _ok(await client.get(f"/lib/banks/{bank['id']}"))
        assert delete_bank.status_code == 409
        assert delete_question.status_code == 409
        assert retire.status_code == 409
        assert {t["id"] for t in shared["tests"]} == {a["id"], b["id"]}

    async def test_library_is_tenant_isolated(self, db_session, dept):
        async with _client(db_session, dept["officer"]) as client:
            bank = await _ok(
                await client.post("/lib/banks", json={"name": "Mine"}), 201
            )
            topic = await _ok(
                await client.post("/lib/categories", json={"name": "T"}), 201
            )
        async with _client(db_session, dept["outsider"]) as client:
            got = await client.get(f"/lib/banks/{bank['id']}")
            linked = await client.post(
                "/kt", json={"name": "X", "bank_ids": [bank["id"]]}
            )
            mine = await _ok(
                await client.post("/lib/banks", json={"name": "Theirs"}), 201
            )
            tagged = await client.post(
                f"/lib/banks/{mine['id']}/questions",
                json=_choice("Q", category_id=topic["id"]),
            )
            ruled = await client.post(
                "/kt",
                json={
                    "name": "X",
                    "draw_rules": [{"category_id": topic["id"], "count": 1}],
                },
            )
            listed = await _ok(await client.get("/lib/banks"))
        async with _client(db_session, dept["member"]) as client:
            member = await client.get("/lib/banks")
        assert got.status_code == 404
        assert linked.status_code == 400
        assert tagged.status_code == 400
        assert ruled.status_code == 400
        assert [b["id"] for b in listed] == [mine["id"]]
        assert member.status_code == 403


class TestScenarios:
    async def test_locked_scenario_reveals_in_order(self, db_session, dept):
        async with _client(db_session, dept["officer"]) as client:
            test = await _make_test(
                client, [_choice("Standalone")], shuffle_questions=True
            )
            test = await _ok(
                await client.post(
                    f"/kt/{test['id']}/scenarios",
                    json={
                        "title": "Structure fire",
                        "narrative": "You arrive at a two-story...",
                        "locked_progression": True,
                    },
                ),
                201,
            )
            scenario_id = test["scenarios"][0]["id"]
            for pos, prompt in ((1, "First size-up"), (2, "Then tactics")):
                test = await _ok(
                    await client.post(
                        f"/kt/{test['id']}/questions",
                        json=_choice(
                            prompt, scenario_id=scenario_id, scenario_position=pos
                        ),
                    ),
                    201,
                )
            assert test["drawable_unit_count"] == 2
            assert len(test["scenarios"][0]["question_ids"]) == 2
            await _publish(client, test["id"])

        async with _client(db_session, dept["member"]) as client:
            attempt = await _ok(await client.post(f"/kt/{test['id']}/attempts"), 201)
            shown = {q["prompt"]: q for q in attempt["questions"]}
            assert attempt["hidden_question_count"] == 1
            assert "Then tactics" not in shown
            first = shown["First size-up"]
            assert first["scenario"]["title"] == "Structure fire"

            q_ids = {
                q["prompt"]: q["id"]
                for q in (
                    await db_session.execute(
                        select(KnowledgeTestAttempt).where(
                            KnowledgeTestAttempt.id == attempt["id"]
                        )
                    )
                )
                .scalar_one()
                .questions_snapshot
            }
            out_of_order = await client.put(
                f"/kt/attempts/{attempt['id']}/answers",
                json={"answers": {q_ids["Then tactics"]: ["right"]}},
            )
            step = await _ok(
                await client.put(
                    f"/kt/attempts/{attempt['id']}/answers",
                    json={"answers": {q_ids["First size-up"]: ["wrong"]}},
                )
            )
            change = await client.put(
                f"/kt/attempts/{attempt['id']}/answers",
                json={"answers": {q_ids["First size-up"]: ["right"]}},
            )
            dropped = await _ok(
                await client.put(
                    f"/kt/attempts/{attempt['id']}/answers", json={"answers": {}}
                )
            )
        assert out_of_order.status_code == 409
        assert step["hidden_question_count"] == 0
        revealed = {q["prompt"]: q for q in step["questions"]}
        assert revealed["First size-up"]["locked"] is True
        assert "Then tactics" in revealed
        assert change.status_code == 409
        # Leaving a locked answer out of a save keeps it.
        assert dropped["answers"] == {q_ids["First size-up"]: ["wrong"]}

    async def test_scenario_must_belong_to_the_test(self, db_session, dept):
        async with _client(db_session, dept["officer"]) as client:
            a = await _make_test(client, [])
            a = await _ok(
                await client.post(f"/kt/{a['id']}/scenarios", json={"title": "S"}), 201
            )
            b = await _make_test(client, [])
            cross = await client.post(
                f"/kt/{b['id']}/questions",
                json=_choice("Q", scenario_id=a["scenarios"][0]["id"]),
            )
        assert cross.status_code == 400


class TestOfficerReview:
    async def test_open_ended_waits_for_review_then_credits(self, db_session, dept):
        async with _client(db_session, dept["officer"]) as client:
            test = await _make_test(
                client,
                [
                    _choice("Auto"),
                    {
                        "prompt": "Describe your size-up",
                        "question_type": "open_ended",
                        "points": 3,
                        "config": {"rubric": "Construction, occupancy, smoke"},
                    },
                ],
                requirement_ids=[dept["requirement"].id],
                passing_score=75,
                show_correct_answers=True,
            )
            await _publish(client, test["id"])
        async with _client(db_session, dept["member"]) as client:
            attempt = await _ok(await client.post(f"/kt/{test['id']}/attempts"), 201)
            by_type = {q["question_type"]: q["id"] for q in attempt["questions"]}
            await _ok(
                await client.put(
                    f"/kt/attempts/{attempt['id']}/answers",
                    json={
                        "answers": {
                            by_type["single_choice"]: ["right"],
                            by_type[
                                "open_ended"
                            ]: "Two-story wood frame, smoke showing",
                        }
                    },
                )
            )
            submitted = await _ok(
                await client.post(f"/kt/attempts/{attempt['id']}/submit")
            )
            retake = await client.post(f"/kt/{test['id']}/attempts")
            self_review = await client.post(
                f"/kt/attempts/{attempt['id']}/review", json={"finalize": True}
            )
        assert submitted["status"] == "pending_review"
        assert submitted["score"] is None
        assert submitted["review"] is None
        assert submitted["pending_question_count"] == 1
        assert retake.status_code == 409
        assert self_review.status_code == 403
        await db_session.refresh(dept["progress"])
        assert dept["progress"].status == RequirementProgressStatus.NOT_STARTED

        async with _client(db_session, dept["officer"]) as client:
            queue = await _ok(await client.get("/kt/review-queue"))
            seen = await _ok(await client.get(f"/kt/attempts/{attempt['id']}"))
            early = await client.post(
                f"/kt/attempts/{attempt['id']}/review", json={"finalize": True}
            )
            too_many = await client.post(
                f"/kt/attempts/{attempt['id']}/review",
                json={"grades": {by_type["open_ended"]: {"points_awarded": 4}}},
            )
            final = await _ok(
                await client.post(
                    f"/kt/attempts/{attempt['id']}/review",
                    json={
                        "grades": {
                            by_type["open_ended"]: {
                                "points_awarded": 3,
                                "feedback": "Missed occupancy",
                            }
                        },
                        "finalize": True,
                    },
                )
            )
            listed = await _ok(await client.get("/kt"))
        assert [q["id"] for q in queue] == [attempt["id"]]
        assert queue[0]["pending_question_count"] == 1
        open_review = {r["question_type"]: r for r in seen["review"]}["open_ended"]
        assert open_review["answer_key"]["rubric"].startswith("Construction")
        assert early.status_code == 409
        assert too_many.status_code == 400
        assert final["status"] == "submitted"
        assert final["score"] == 100.0
        assert final["passed"] is True
        assert final["credited"] is True
        assert final["reviewed_at"] is not None
        assert listed[0]["pending_review_count"] == 0
        await db_session.refresh(dept["progress"])
        assert dept["progress"].status == RequirementProgressStatus.COMPLETED

        async with _client(db_session, dept["member"]) as client:
            mine = await _ok(await client.get(f"/kt/attempts/{attempt['id']}"))
        feedback = {r["question_type"]: r for r in mine["review"]}["open_ended"]
        assert feedback["feedback"] == "Missed occupancy"
        assert "rubric" not in (feedback["answer_key"] or {})
        assert feedback["grading_status"] == "officer"

    async def test_officer_overrides_an_auto_grade_before_credit(
        self, db_session, dept
    ):
        async with _client(db_session, dept["officer"]) as client:
            test = await _make_test(client, [_choice("Q")])
            await _publish(client, test["id"])
        async with _client(db_session, dept["member"]) as client:
            attempt = await _ok(await client.post(f"/kt/{test['id']}/attempts"), 201)
            qid = attempt["questions"][0]["id"]
            await client.put(
                f"/kt/attempts/{attempt['id']}/answers",
                json={"answers": {qid: ["wrong"]}},
            )
            failed = await _ok(
                await client.post(f"/kt/attempts/{attempt['id']}/submit")
            )
        assert failed["passed"] is False
        async with _client(db_session, dept["officer"]) as client:
            regraded = await _ok(
                await client.post(
                    f"/kt/attempts/{attempt['id']}/review",
                    json={"grades": {qid: {"points_awarded": 1}}},
                )
            )
        assert regraded["score"] == 100.0
        assert regraded["passed"] is True
        async with _client(db_session, dept["officer"]) as client:
            undo = await client.post(
                f"/kt/attempts/{attempt['id']}/review",
                json={"grades": {qid: {"points_awarded": 0}}},
            )
        assert undo.status_code == 409

    async def test_attempts_graded_before_the_upgrade_show_their_results(
        self, db_session, dept
    ):
        async with _client(db_session, dept["officer"]) as client:
            test = await _make_test(client, [_choice("Q")], show_correct_answers=True)
            await _publish(client, test["id"])
        async with _client(db_session, dept["member"]) as client:
            attempt = await _ok(await client.post(f"/kt/{test['id']}/attempts"), 201)
            qid = attempt["questions"][0]["id"]
            await client.put(
                f"/kt/attempts/{attempt['id']}/answers",
                json={"answers": {qid: ["right"]}},
            )
            await _ok(await client.post(f"/kt/attempts/{attempt['id']}/submit"))
        # What an attempt graded by the old endpoint looks like: no
        # per-question results were stored.
        await db_session.execute(
            update(KnowledgeTestAttempt)
            .where(KnowledgeTestAttempt.id == attempt["id"])
            .values(question_results=None)
        )
        await db_session.flush()
        async with _client(db_session, dept["member"]) as client:
            seen = await _ok(await client.get(f"/kt/attempts/{attempt['id']}"))
        assert seen["review"][0]["correct"] is True


class TestRetakes:
    async def _sit(self, client, test_id, *, answer="right") -> dict:
        attempt = await _ok(await client.post(f"/kt/{test_id}/attempts"), 201)
        answers = {q["id"]: [answer] for q in attempt["questions"]}
        await client.put(
            f"/kt/attempts/{attempt['id']}/answers", json={"answers": answers}
        )
        return await _ok(await client.post(f"/kt/attempts/{attempt['id']}/submit"))

    async def test_cooldown_and_officer_unlock(self, db_session, dept):
        async with _client(db_session, dept["officer"]) as client:
            test = await _make_test(client, [_choice("Q")], retake_cooldown_hours=24)
            await _publish(client, test["id"])
        async with _client(db_session, dept["member"]) as client:
            first = await self._sit(client, test["id"], answer="wrong")
            blocked = await client.post(f"/kt/{test['id']}/attempts")
            listed = await _ok(await client.get("/kt"))
        assert blocked.status_code == 409
        assert listed[0]["my_retake"]["can_start"] is False
        assert listed[0]["my_retake"]["available_at"] is not None

        async with _client(db_session, dept["officer"]) as client:
            outsider = await client.post(
                f"/kt/{test['id']}/retake-unlocks",
                json={"user_id": dept["outsider"].id},
            )
            unlock = await _ok(
                await client.post(
                    f"/kt/{test['id']}/retake-unlocks",
                    json={"user_id": dept["member"].id, "note": "Remediated"},
                ),
                201,
            )
            twice = await client.post(
                f"/kt/{test['id']}/retake-unlocks", json={"user_id": dept["member"].id}
            )
            listed_unlocks = await _ok(
                await client.get(f"/kt/{test['id']}/retake-unlocks")
            )
        assert [u["user_name"] for u in listed_unlocks] == [dept["member"].full_name]
        assert outsider.status_code == 400
        assert twice.status_code == 409
        async with _client(db_session, dept["member"]) as client:
            second = await _ok(await client.post(f"/kt/{test['id']}/attempts"), 201)
        assert second["attempt_number"] == 2
        used = (
            await db_session.execute(
                select(KnowledgeTestRetakeUnlock).where(
                    KnowledgeTestRetakeUnlock.id == unlock["id"]
                )
            )
        ).scalar_one()
        assert used.used_by_attempt_id == second["id"]
        assert first["id"] != second["id"]

        # Once the cooldown has passed, no unlock is needed.
        await db_session.execute(
            update(KnowledgeTestAttempt)
            .where(KnowledgeTestAttempt.test_id == test["id"])
            .values(
                status="submitted",
                submitted_at=datetime.now(timezone.utc) - timedelta(hours=30),
            )
        )
        await db_session.flush()
        async with _client(db_session, dept["member"]) as client:
            third = await client.post(f"/kt/{test['id']}/attempts")
        assert third.status_code == 201

    async def test_unlock_required_between_attempts(self, db_session, dept):
        async with _client(db_session, dept["officer"]) as client:
            test = await _make_test(client, [_choice("Q")], retake_requires_unlock=True)
            await _publish(client, test["id"])
        async with _client(db_session, dept["member"]) as client:
            await self._sit(client, test["id"])
            blocked = await client.post(f"/kt/{test['id']}/attempts")
        assert blocked.status_code == 409
        assert "unlock" in blocked.json()["detail"]
        async with _client(db_session, dept["officer"]) as client:
            unlock = await _ok(
                await client.post(
                    f"/kt/{test['id']}/retake-unlocks",
                    json={"user_id": dept["member"].id},
                ),
                201,
            )
            withdrawn = await client.delete(
                f"/kt/{test['id']}/retake-unlocks/{unlock['id']}"
            )
        assert withdrawn.status_code == 204
        async with _client(db_session, dept["member"]) as client:
            still = await client.post(f"/kt/{test['id']}/attempts")
        assert still.status_code == 409

    async def test_fresh_draw_or_same_paper(self, db_session, dept):
        async with _client(db_session, dept["officer"]) as client:
            questions = [_choice(f"Q{i}") for i in range(30)]
            fresh = await _make_test(client, questions, question_count=5)
            same = await _make_test(
                client, questions, question_count=5, retake_fresh_draw=False
            )
            await _publish(client, fresh["id"])
            await _publish(client, same["id"])
        async with _client(db_session, dept["member"]) as client:
            papers = {}
            for test in (fresh, same):
                a = await self._sit(client, test["id"], answer="wrong")
                b = await self._sit(client, test["id"], answer="wrong")
                papers[test["id"]] = [
                    sorted(r["prompt"] for r in x["review"] or []) for x in (a, b)
                ]
        # Without show_correct_answers the member's view has no review; read
        # the frozen papers instead.
        rows = (
            (
                await db_session.execute(
                    select(KnowledgeTestAttempt).where(
                        KnowledgeTestAttempt.test_id.in_([fresh["id"], same["id"]])
                    )
                )
            )
            .scalars()
            .all()
        )
        drawn: dict = {}
        for row in rows:
            drawn.setdefault(row.test_id, []).append(
                sorted(q["prompt"] for q in row.questions_snapshot)
            )
        assert drawn[same["id"]][0] == drawn[same["id"]][1]
        assert len(drawn[fresh["id"]]) == 2


class TestConnections:
    async def test_program_credit_uses_the_mark_frozen_at_the_start(
        self, db_session, dept
    ):
        async with _client(db_session, dept["officer"]) as client:
            test = await _make_test(
                client,
                [_choice("Q1"), _choice("Q2")],
                requirement_ids=[dept["requirement"].id],
            )
            await _publish(client, test["id"])
        async with _client(db_session, dept["member"]) as client:
            attempt = await _ok(await client.post(f"/kt/{test['id']}/attempts"), 201)
            first, second = (q["id"] for q in attempt["questions"])
            # The requirement's 80 is lowered to 50 mid-sitting.
            dept["requirement"].passing_score = 50
            await db_session.flush()
            await client.put(
                f"/kt/attempts/{attempt['id']}/answers",
                json={"answers": {first: ["right"], second: ["wrong"]}},
            )
            done = await _ok(await client.post(f"/kt/attempts/{attempt['id']}/submit"))
        assert done["score"] == 50
        await db_session.refresh(dept["progress"])
        assert dept["progress"].status != RequirementProgressStatus.COMPLETED
        assert dept["progress"].progress_notes["passing_score"] == 80

    async def test_one_test_credits_several_requirements(self, db_session, dept):
        org_id = dept["org_id"]
        second = TrainingRequirement(
            organization_id=org_id,
            name="Recruit exam",
            requirement_type=RequirementType.KNOWLEDGE_TEST,
            frequency=RequirementFrequency.ONE_TIME,
            passing_score=60,
        )
        db_session.add(second)
        await db_session.flush()
        enrollment = (
            await db_session.execute(
                select(ProgramEnrollment).where(
                    ProgramEnrollment.id == dept["progress"].enrollment_id
                )
            )
        ).scalar_one()
        progress2 = RequirementProgress(
            enrollment_id=enrollment.id,
            requirement_id=second.id,
            status=RequirementProgressStatus.NOT_STARTED,
        )
        db_session.add(progress2)
        third = TrainingRequirement(
            organization_id=org_id,
            name="Driver exam",
            requirement_type=RequirementType.KNOWLEDGE_TEST,
            frequency=RequirementFrequency.ONE_TIME,
        )
        db_session.add(third)
        recruit = TrainingProgram(organization_id=org_id, name="Recruit academy")
        db_session.add(recruit)
        await db_session.flush()
        db_session.add(
            ProgramRequirement(program_id=recruit.id, requirement_id=second.id)
        )
        await db_session.flush()

        async with _client(db_session, dept["officer"]) as client:
            test = await _make_test(
                client,
                [_choice("Q")],
                requirement_ids=[dept["requirement"].id, second.id],
            )
            assert [r["id"] for r in test["requirements"]] == [
                dept["requirement"].id,
                second.id,
            ]
            # The first linked requirement's threshold is the fallback.
            assert test["effective_passing_score"] == 80
            await _publish(client, test["id"])
            usage = await _ok(await client.get(f"/kt/{test['id']}/usage"))
        assert {p["name"] for p in usage["programs"]} == {"Recruit academy"}
        assert len(usage["requirements"]) == 2

        async with _client(db_session, dept["member"]) as client:
            attempt = await _ok(await client.post(f"/kt/{test['id']}/attempts"), 201)
            qid = attempt["questions"][0]["id"]
            await client.put(
                f"/kt/attempts/{attempt['id']}/answers",
                json={"answers": {qid: ["right"]}},
            )
            done = await _ok(await client.post(f"/kt/attempts/{attempt['id']}/submit"))
        assert done["credited"] is True
        await db_session.refresh(dept["progress"])
        await db_session.refresh(progress2)
        assert dept["progress"].status == RequirementProgressStatus.COMPLETED
        assert progress2.status == RequirementProgressStatus.COMPLETED

        loaded = await load_knowledge_test_attempts(
            db_session, org_id, [dept["member"].id], [dept["requirement"], second]
        )
        assert set(loaded[dept["member"].id]) == {dept["requirement"].id, second.id}

        # A 70 fails the first requirement's 80 and passes the second's 60.
        await db_session.execute(
            update(KnowledgeTestAttempt)
            .where(KnowledgeTestAttempt.id == attempt["id"])
            .values(score=70, passed=False)
        )
        await db_session.flush()
        loaded = await load_knowledge_test_attempts(
            db_session, org_id, [dept["member"].id], [dept["requirement"], second]
        )
        by_req = loaded[dept["member"].id]
        assert by_req[dept["requirement"].id][0][2] is False
        assert by_req[second.id][0][2] is True
        # Marks were frozen when the attempt started.
        second.passing_score = 90
        await db_session.flush()
        loaded = await load_knowledge_test_attempts(
            db_session, org_id, [dept["member"].id], [dept["requirement"], second]
        )
        assert loaded[dept["member"].id][second.id][0][2] is True

        # The single-requirement editor sends the first link back on every
        # save; that must not drop the second.
        async with _client(db_session, dept["officer"]) as client:
            renamed = await _ok(
                await client.patch(
                    f"/kt/{test['id']}",
                    json={"name": "Renamed", "requirement_id": dept["requirement"].id},
                )
            )
            secondary = await _ok(
                await client.patch(
                    f"/kt/{test['id']}", json={"requirement_id": second.id}
                )
            )
            swapped = await _ok(
                await client.patch(
                    f"/kt/{test['id']}", json={"requirement_id": third.id}
                )
            )
        assert [r["id"] for r in renamed["requirements"]] == [
            dept["requirement"].id,
            second.id,
        ]
        assert [r["id"] for r in secondary["requirements"]] == [
            dept["requirement"].id,
            second.id,
        ]
        assert [r["id"] for r in swapped["requirements"]] == [third.id, second.id]
        async with _client(db_session, dept["officer"]) as client:
            await _ok(
                await client.patch(
                    f"/kt/{test['id']}",
                    json={"requirement_ids": [dept["requirement"].id, second.id]},
                )
            )

        # Removing one requirement drops only its links: the test, its
        # attempt and the other link stay.
        await purge_requirement(db_session, second)
        await db_session.flush()
        links = (
            (
                await db_session.execute(
                    select(KnowledgeTestRequirementLink.requirement_id).where(
                        KnowledgeTestRequirementLink.test_id == test["id"]
                    )
                )
            )
            .scalars()
            .all()
        )
        attempt_links = (
            (
                await db_session.execute(
                    select(KnowledgeTestAttemptRequirement.requirement_id).where(
                        KnowledgeTestAttemptRequirement.attempt_id == attempt["id"]
                    )
                )
            )
            .scalars()
            .all()
        )
        assert links == [dept["requirement"].id]
        assert attempt_links == [dept["requirement"].id]


class TestEvidence:
    async def _setup(self, db_session, dept, **config):
        async with _client(db_session, dept["officer"]) as client:
            test = await _make_test(
                client,
                [
                    {
                        "prompt": "Photo of your bowline",
                        "question_type": "file_upload",
                        "config": {"rubric": "Correct knot", **config},
                    }
                ],
            )
            await _publish(client, test["id"])
        async with _client(db_session, dept["member"]) as client:
            attempt = await _ok(await client.post(f"/kt/{test['id']}/attempts"), 201)
        return test, attempt, attempt["questions"][0]["id"]

    async def test_upload_review_and_cleanup(self, db_session, dept):
        test, attempt, qid = await self._setup(
            db_session, dept, accepted_kinds=["image"], max_files=1
        )
        base = f"/kt/attempts/{attempt['id']}/evidence"
        async with _client(db_session, dept["member"]) as client:
            wrong = await client.post(
                f"{base}/{qid}", files={"file": ("notes.txt", b"hello", "text/plain")}
            )
            uploaded = await _ok(
                await client.post(
                    f"{base}/{qid}", files={"file": ("knot.png", PNG, "image/png")}
                ),
                201,
            )
            over = await client.post(
                f"{base}/{qid}", files={"file": ("knot2.png", PNG, "image/png")}
            )
            evidence_id = uploaded["evidence"][0]["id"]
            ignored = await _ok(
                await client.put(
                    f"/kt/attempts/{attempt['id']}/answers",
                    json={"answers": {qid: ["forged"]}},
                )
            )
            own = await client.get(f"{base}/{evidence_id}/download")
        assert wrong.status_code in (400, 415)
        assert over.status_code == 400
        assert uploaded["answers"][qid] == [evidence_id]
        assert ignored["answers"][qid] == [evidence_id]
        assert own.status_code == 200
        assert own.content == PNG

        refs = await upload_relocation.collect_references(
            db_session, organization_id=dept["org_id"]
        )
        mine = [r for r in refs if r.table == "knowledge_test_evidence"]
        assert [r.row_id for r in mine] == [evidence_id]

        other = await _make_user(db_session, dept["org_id"], "Nosy")
        async with _client(db_session, other) as client:
            snoop = await client.get(f"{base}/{evidence_id}/download")
        async with _client(db_session, dept["outsider"]) as client:
            foreign = await client.get(f"{base}/{evidence_id}/download")
        assert snoop.status_code == 404
        assert foreign.status_code == 404

        async with _client(db_session, dept["member"]) as client:
            removed = await _ok(await client.delete(f"{base}/{evidence_id}"))
            assert removed["evidence"] == []
            assert qid not in removed["answers"]
            again = await _ok(
                await client.post(
                    f"{base}/{qid}", files={"file": ("knot.png", PNG, "image/png")}
                ),
                201,
            )
            submitted = await _ok(
                await client.post(f"/kt/attempts/{attempt['id']}/submit")
            )
            late = await client.post(
                f"{base}/{qid}", files={"file": ("knot.png", PNG, "image/png")}
            )
        assert submitted["status"] == "pending_review"
        assert late.status_code == 409
        rows = (
            (
                await db_session.execute(
                    select(KnowledgeTestEvidence).where(
                        KnowledgeTestEvidence.attempt_id == attempt["id"]
                    )
                )
            )
            .scalars()
            .all()
        )
        assert [r.id for r in rows] == [again["evidence"][0]["id"]]

        async with _client(db_session, dept["officer"]) as client:
            officer_view = await client.get(
                f"{base}/{rows[0].id}/download", headers={"range": "bytes=0-3"}
            )
            graded = await _ok(
                await client.post(
                    f"/kt/attempts/{attempt['id']}/review",
                    json={"grades": {qid: {"points_awarded": 1}}, "finalize": True},
                )
            )
        assert officer_view.status_code == 206
        assert officer_view.content == PNG[:4]
        assert graded["passed"] is True

        stored = file_storage.resolve(
            rows[0].file_path, dept["org_id"], StorageArea.TRAINING_RECORDS
        )
        assert stored
        assert os.path.exists(stored)
        removed = await remove_member_evidence(db_session, dept["member"])
        await db_session.flush()
        assert removed == 1
        assert not os.path.exists(stored)
        left = (
            await db_session.execute(
                select(KnowledgeTestEvidence.id).where(
                    KnowledgeTestEvidence.attempt_id == attempt["id"]
                )
            )
        ).all()
        assert left == []

    async def test_evidence_budgets(self, db_session, dept, monkeypatch):
        test, attempt, qid = await self._setup(
            db_session, dept, accepted_kinds=["image"], max_files=3
        )
        url = f"/kt/attempts/{attempt['id']}/evidence/{qid}"
        monkeypatch.setattr(endpoint, "EVIDENCE_ATTEMPT_BUDGET", len(PNG) + 10)
        async with _client(db_session, dept["member"]) as client:
            await _ok(
                await client.post(url, files={"file": ("a.png", PNG, "image/png")}),
                201,
            )
            full = await client.post(url, files={"file": ("b.png", PNG, "image/png")})
        assert full.status_code == 413

        monkeypatch.setattr(endpoint, "EVIDENCE_ATTEMPT_BUDGET", 10 * len(PNG))
        monkeypatch.setattr(endpoint, "EVIDENCE_ORG_BUDGET", len(PNG) + 10)
        async with _client(db_session, dept["member"]) as client:
            org_full = await client.post(
                url, files={"file": ("c.png", PNG, "image/png")}
            )
        assert org_full.status_code == 413
        rows = (
            await db_session.execute(
                select(KnowledgeTestEvidence).where(
                    KnowledgeTestEvidence.attempt_id == attempt["id"]
                )
            )
        ).all()
        assert len(rows) == 1
        held = (
            await db_session.execute(
                select(KnowledgeTestEvidenceReservation).where(
                    KnowledgeTestEvidenceReservation.attempt_id == attempt["id"]
                )
            )
        ).all()
        assert held == []

    async def test_photos_are_budgeted_at_their_stored_size(
        self, db_session, dept, monkeypatch
    ):
        test, attempt, qid = await self._setup(
            db_session, dept, accepted_kinds=["image"], max_files=1
        )
        reserved = []
        real = endpoint.reserve_evidence_bytes

        async def _recording(db, org_id, attempt_id, size):
            reserved.append(size)
            return await real(db, org_id, attempt_id, size)

        monkeypatch.setattr(endpoint, "reserve_evidence_bytes", _recording)
        async with _client(db_session, dept["member"]) as client:
            await _ok(
                await client.post(
                    f"/kt/attempts/{attempt['id']}/evidence/{qid}",
                    files={"file": ("gps.jpg", GPS_JPEG, "image/jpeg")},
                ),
                201,
            )
        stripped = strip_photo_metadata(GPS_JPEG, "image/jpeg")
        assert reserved == [len(stripped)]
        assert len(stripped) < len(GPS_JPEG)

    async def test_a_file_that_cannot_be_removed_keeps_its_row(
        self, db_session, dept, monkeypatch
    ):
        test, attempt, qid = await self._setup(
            db_session, dept, accepted_kinds=["image"], max_files=1
        )
        base = f"/kt/attempts/{attempt['id']}/evidence"
        async with _client(db_session, dept["member"]) as client:
            uploaded = await _ok(
                await client.post(
                    f"{base}/{qid}", files={"file": ("knot.png", PNG, "image/png")}
                ),
                201,
            )
            evidence_id = uploaded["evidence"][0]["id"]

            async def _cannot(ref):
                return False

            monkeypatch.setattr(file_storage, "delete", _cannot)
            refused = await client.delete(f"{base}/{evidence_id}")
            monkeypatch.undo()
            # The refusal rolled the session back.
            await db_session.refresh(dept["member"])
            kept = await _ok(await client.get(f"/kt/attempts/{attempt['id']}"))
        assert refused.status_code == 503
        assert kept["answers"][qid] == [evidence_id]
        row = (
            await db_session.execute(
                select(KnowledgeTestEvidence).where(
                    KnowledgeTestEvidence.id == evidence_id
                )
            )
        ).scalar_one_or_none()
        assert row is not None

    async def test_only_file_questions_take_files(self, db_session, dept):
        async with _client(db_session, dept["officer"]) as client:
            test = await _make_test(client, [_choice("Q")])
            await _publish(client, test["id"])
        async with _client(db_session, dept["member"]) as client:
            attempt = await _ok(await client.post(f"/kt/{test['id']}/attempts"), 201)
            qid = attempt["questions"][0]["id"]
            refused = await client.post(
                f"/kt/attempts/{attempt['id']}/evidence/{qid}",
                files={"file": ("knot.png", PNG, "image/png")},
            )
        assert refused.status_code == 400


class TestEveryTypeThroughTheApi:
    async def test_all_types_author_sit_and_grade(self, db_session, dept):
        from tests.test_knowledge_test_engine_unit import CASES, _answer

        async with _client(db_session, dept["officer"]) as client:
            test = await _make_test(
                client,
                [c["payload"] for c in CASES.values()],
                scoring_mode="partial",
                show_correct_answers=True,
            )
            assert len(test["questions"]) == 19
            await _publish(client, test["id"])
        async with _client(db_session, dept["member"]) as client:
            attempt = await _ok(await client.post(f"/kt/{test['id']}/attempts"), 201)
        snapshot = (
            (
                await db_session.execute(
                    select(KnowledgeTestAttempt).where(
                        KnowledgeTestAttempt.id == attempt["id"]
                    )
                )
            )
            .scalar_one()
            .questions_snapshot
        )
        answers = {}
        for entry in snapshot:
            qtype = entry["question_type"]
            if qtype == "open_ended":
                answers[entry["id"]] = "My answer"
            elif qtype != "file_upload":
                answers[entry["id"]] = _answer(entry, "right")
        async with _client(db_session, dept["member"]) as client:
            await _ok(
                await client.put(
                    f"/kt/attempts/{attempt['id']}/answers", json={"answers": answers}
                )
            )
            submitted = await _ok(
                await client.post(f"/kt/attempts/{attempt['id']}/submit")
            )
        # Open-ended waits for an officer; the unanswered upload scores zero.
        assert submitted["status"] == "pending_review"
        assert submitted["pending_question_count"] == 1
        open_id = next(e["id"] for e in snapshot if e["question_type"] == "open_ended")
        async with _client(db_session, dept["officer"]) as client:
            final = await _ok(
                await client.post(
                    f"/kt/attempts/{attempt['id']}/review",
                    json={"grades": {open_id: {"points_awarded": 1}}, "finalize": True},
                )
            )
        assert final["points_earned"] == 18.0
        assert final["points_possible"] == 19.0
