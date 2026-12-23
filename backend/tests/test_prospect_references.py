"""MP2-18: references recorded for an applicant complete a Reference Check stage.

Nothing recorded a reference, so the stage, required by default, could never
be completed. Through the real router and schema.
"""

import uuid
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.membership_pipeline import (
    ProspectActivityLog,
    ProspectAssignment,
    ProspectiveMember,
    ProspectReference,
)
from app.models.user import UserStatus
from app.services.member_anonymization_service import MemberAnonymizationService
from app.services.membership_pipeline_service import MembershipPipelineService
from tests.test_prospect_access import VIEW_ALL, _call, _member, _org

pytestmark = [pytest.mark.integration]


async def _setup(db: AsyncSession, **config) -> SimpleNamespace:
    org_id = await _org(db)
    svc = MembershipPipelineService(db)
    pipeline = await svc.create_pipeline(organization_id=org_id, name="Pipeline")
    stage = await svc.add_step(
        str(pipeline.id),
        org_id,
        {
            "name": "References",
            "step_type": "reference_check",
            "required": True,
            "config": {
                "required_count": 2,
                "reference_types": ["Professional", "Personal"],
                "require_all_before_advance": True,
                **config,
            },
        },
    )
    after = await svc.add_step(
        str(pipeline.id),
        org_id,
        {"name": "Vote", "step_type": "checkbox", "required": True, "config": {}},
    )
    applicant = await svc.create_prospect(
        organization_id=org_id,
        data={
            "first_name": "Riley",
            "last_name": "Bishop",
            "email": f"riley-{org_id[:8]}@example.com",
            "pipeline_id": str(pipeline.id),
        },
    )
    w = SimpleNamespace(
        org_id=org_id,
        stage_id=str(stage.id),
        after_id=str(after.id),
        applicant_id=str(applicant.id),
        coordinator=await _member(db, org_id, "coordinator", VIEW_ALL),
        case_manager=await _member(db, org_id, "casemgr"),
        interviewer=await _member(db, org_id, "interviewer"),
        stranger=await _member(db, org_id, "stranger"),
    )
    for member, role in (
        (w.case_manager, "case_manager"),
        (w.interviewer, "interviewer"),
    ):
        db.add(
            ProspectAssignment(
                organization_id=org_id,
                prospect_id=w.applicant_id,
                user_id=member.id,
                role=role,
                assigned_by=w.coordinator.id,
            )
        )
    await db.commit()
    w.path = f"/prospects/{w.applicant_id}/references"
    return w


def _answer(name: str = "Pat Lee", outcome: str = "favorable", **extra) -> dict:
    return {
        "name": name,
        "reference_type": "Professional",
        "contact_info": "555-0100",
        "contacted_on": "2026-01-15",
        "outcome": outcome,
        "notes": "Reliable",
        **extra,
    }


async def _stage(db: AsyncSession, w) -> str:
    return str(
        await db.scalar(
            select(ProspectiveMember.current_step_id).where(
                ProspectiveMember.id == w.applicant_id
            )
        )
    )


async def _advance(db: AsyncSession, w):
    return await _call(
        db, w.coordinator, "POST", f"/prospects/{w.applicant_id}/advance", json={}
    )


class TestCompletingTheStage:
    async def test_recorded_references_let_the_applicant_advance(self, db_session):
        w = await _setup(db_session)
        first = await _call(
            db_session, w.coordinator, "POST", w.path, json=_answer("Pat Lee")
        )
        assert first.status_code == 201, first.text
        assert first.json()["recorded_by_name"]

        refused = await _advance(db_session, w)
        assert refused.status_code == 409
        assert "at least 2 reference(s); only 1 recorded" in refused.json()["detail"]

        await _call(db_session, w.coordinator, "POST", w.path, json=_answer("Sam Roe"))
        listed = (await _call(db_session, w.coordinator, "GET", w.path)).json()
        assert [r["name"] for r in listed["references"]] == ["Pat Lee", "Sam Roe"]
        assert listed["stage"] == {
            "step_id": w.stage_id,
            "required_count": 2,
            "answered_count": 2,
            "unfavorable_count": 0,
            "required_before_advance": True,
            "complete": True,
        }

        advanced = await _advance(db_session, w)
        assert advanced.status_code == 200, advanced.text
        assert await _stage(db_session, w) == w.after_id

    async def test_only_a_reference_who_answered_counts(self, db_session):
        w = await _setup(db_session)
        await _call(
            db_session, w.coordinator, "POST", w.path, json=_answer("A", "not_reached")
        )
        await _call(db_session, w.coordinator, "POST", w.path, json={"name": "B"})

        listed = (await _call(db_session, w.coordinator, "GET", w.path)).json()

        assert listed["stage"]["answered_count"] == 0
        assert (await _advance(db_session, w)).status_code == 409

    async def test_a_list_sent_with_the_request_records_nothing(self, db_session):
        w = await _setup(db_session)
        res = await _call(
            db_session,
            w.coordinator,
            "POST",
            f"/prospects/{w.applicant_id}/complete-step",
            json={
                "step_id": w.stage_id,
                "action_result": {"references": [{"name": "A"}, {"name": "B"}]},
            },
        )
        assert res.status_code == 400, res.text
        assert await _stage(db_session, w) == w.stage_id


class TestAutoAdvance:
    async def test_the_last_reference_advances_the_applicant(self, db_session):
        w = await _setup(db_session, auto_advance=True)
        await _call(db_session, w.coordinator, "POST", w.path, json=_answer("A"))
        assert await _stage(db_session, w) == w.stage_id
        waiting = await _call(
            db_session, w.coordinator, "POST", w.path, json={"name": "B"}
        )
        assert await _stage(db_session, w) == w.stage_id

        res = await _call(
            db_session,
            w.coordinator,
            "PUT",
            f"{w.path}/{waiting.json()['id']}",
            json={"outcome": "reservations", "contacted_on": "2026-01-16"},
        )

        assert res.status_code == 200, res.text
        assert await _stage(db_session, w) == w.after_id

    async def test_it_waits_for_all_of_them_when_a_manual_move_need_not(
        self, db_session
    ):
        """The two boxes are separate: letting a coordinator move somebody
        early does not make the first answer move them."""
        w = await _setup(
            db_session, auto_advance=True, require_all_before_advance=False
        )
        await _call(db_session, w.coordinator, "POST", w.path, json=_answer("A"))
        assert await _stage(db_session, w) == w.stage_id
        await _call(db_session, w.coordinator, "POST", w.path, json=_answer("B"))
        assert await _stage(db_session, w) == w.after_id

    async def test_an_unfavorable_reference_waits_for_a_person(self, db_session):
        w = await _setup(db_session, auto_advance=True)
        await _call(
            db_session, w.coordinator, "POST", w.path, json=_answer("A", "unfavorable")
        )
        await _call(db_session, w.coordinator, "POST", w.path, json=_answer("B"))
        assert await _stage(db_session, w) == w.stage_id

        bulk = await MembershipPipelineService(db_session).bulk_advance_prospects(
            [w.applicant_id], w.org_id, str(w.coordinator.id)
        )
        assert "A reference was unfavorable" in str(bulk)
        assert await _stage(db_session, w) == w.stage_id

        assert (await _advance(db_session, w)).status_code == 200
        assert await _stage(db_session, w) == w.after_id

    async def test_nothing_moves_when_the_box_is_off(self, db_session):
        w = await _setup(db_session)
        for name in ("A", "B"):
            await _call(db_session, w.coordinator, "POST", w.path, json=_answer(name))
        assert await _stage(db_session, w) == w.stage_id


class TestRecording:
    async def test_an_outcome_needs_the_date_contacted(self, db_session):
        w = await _setup(db_session)
        missing = await _call(
            db_session,
            w.coordinator,
            "POST",
            w.path,
            json={"name": "A", "outcome": "favorable"},
        )
        assert missing.status_code == 400
        assert "date this reference was contacted" in missing.json()["detail"]

        future = (date.today() + timedelta(days=3)).isoformat()
        late = await _call(
            db_session,
            w.coordinator,
            "POST",
            w.path,
            json=_answer(contacted_on=future),
        )
        assert late.status_code == 400
        assert "cannot be in the future" in late.json()["detail"]

    async def test_an_edit_clears_what_it_sends_as_null(self, db_session):
        w = await _setup(db_session)
        made = await _call(db_session, w.coordinator, "POST", w.path, json=_answer())
        path = f"{w.path}/{made.json()['id']}"

        edited = await _call(
            db_session, w.coordinator, "PUT", path, json={"notes": None}
        )
        assert edited.json()["notes"] is None
        assert edited.json()["contact_info"] == "555-0100"

        # The date alone cannot go while an outcome depends on it.
        refused = await _call(
            db_session, w.coordinator, "PUT", path, json={"contacted_on": None}
        )
        assert refused.status_code == 400

    @pytest.mark.parametrize(
        "body", [{"name": "   "}, {}, {"name": "A", "outcome": "great"}]
    )
    async def test_an_unusable_reference_is_refused(self, db_session, body):
        w = await _setup(db_session)
        res = await _call(db_session, w.coordinator, "POST", w.path, json=body)
        assert res.status_code == 422

    async def test_deleting_leaves_no_name_in_the_activity_log(self, db_session):
        w = await _setup(db_session)
        made = await _call(db_session, w.coordinator, "POST", w.path, json=_answer())
        res = await _call(
            db_session, w.coordinator, "DELETE", f"{w.path}/{made.json()['id']}"
        )
        assert res.status_code == 204
        assert (await db_session.scalars(select(ProspectReference))).all() == []
        log = (
            await db_session.scalars(
                select(ProspectActivityLog).where(
                    ProspectActivityLog.prospect_id == w.applicant_id,
                    ProspectActivityLog.action.like("reference_%"),
                )
            )
        ).all()
        assert {entry.action for entry in log} == {
            "reference_added",
            "reference_deleted",
        }
        assert "Pat Lee" not in str([entry.details for entry in log])

    async def test_a_closed_application_takes_no_more(self, db_session):
        w = await _setup(db_session)
        await _call(
            db_session,
            w.coordinator,
            "POST",
            f"/prospects/{w.applicant_id}/status",
            json={"status": "withdrawn", "reason": "Moved away"},
        )
        prospect = await db_session.get(
            ProspectiveMember, w.applicant_id, populate_existing=True
        )
        assert prospect.status.value == "withdrawn"
        res = await _call(db_session, w.coordinator, "POST", w.path, json=_answer())
        assert res.status_code == 400
        assert "closed" in res.json()["detail"]


class TestWhoMayUseThem:
    async def test_a_case_manager_records_and_an_interviewer_sees_none(
        self, db_session
    ):
        w = await _setup(db_session)
        made = await _call(db_session, w.case_manager, "POST", w.path, json=_answer())
        assert made.status_code == 201, made.text

        for method, body in (("GET", None), ("POST", _answer("X"))):
            res = await _call(db_session, w.interviewer, method, w.path, json=body)
            assert res.status_code == 403, method
            res = await _call(db_session, w.stranger, method, w.path, json=body)
            assert res.status_code == 404, method

    async def test_a_reference_is_reached_only_through_its_own_applicant(
        self, db_session
    ):
        w = await _setup(db_session)
        elsewhere = await _setup(db_session)
        made = await _call(
            db_session, elsewhere.coordinator, "POST", elsewhere.path, json=_answer()
        )
        for method in ("PUT", "DELETE"):
            res = await _call(
                db_session,
                w.coordinator,
                method,
                f"{w.path}/{made.json()['id']}",
                json={"name": "Taken"},
            )
            assert res.status_code == 404, method
        missing = await _call(
            db_session, w.coordinator, "PUT", f"{w.path}/{uuid.uuid4()}", json={}
        )
        assert missing.status_code == 404


class TestErasure:
    async def test_anonymizing_the_member_removes_the_references_details(
        self, db_session
    ):
        w = await _setup(db_session)
        await _call(db_session, w.coordinator, "POST", w.path, json=_answer())
        prospect = await db_session.get(ProspectiveMember, w.applicant_id)
        prospect.transferred_user_id = w.stranger.id
        w.stranger.status = UserStatus.ARCHIVED
        await db_session.commit()

        await MemberAnonymizationService(db_session).anonymize_member(w.stranger)
        await db_session.flush()

        row = (
            await db_session.scalars(
                select(ProspectReference).execution_options(populate_existing=True)
            )
        ).one()
        assert (row.name, row.contact_info, row.notes) == ("Removed", None, None)
        assert row.outcome.value == "favorable"
