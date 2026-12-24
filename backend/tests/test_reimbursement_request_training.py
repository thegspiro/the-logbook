"""The training record an approved reimbursement request starts.

Owner decisions of 2026-12-16 (thread "Add pre-approved reimbursement
requests to finance"): a request does not complete a training requirement,
but it may start one as a draft. The draft the owner accepted is a
scheduled training record for the course, which the training officer
completes as usual.
"""

import importlib.util
from datetime import date
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from sqlalchemy import func, select

from app.models.reimbursement_request import (
    ReimbursementRequest,
    ReimbursementRequestStatus,
)
from app.models.training import (
    TrainingCourse,
    TrainingRecord,
    TrainingStatus,
    TrainingType,
)
from tests.test_finance_budget_owners import _org
from tests.test_reimbursement_request_completion import (
    NOTICES,
    _claim,
    _verify,
)
from tests.test_reimbursement_request_completion import dept as completion_dept
from tests.test_reimbursement_request_payouts import _reread
from tests.test_reimbursement_requests import RR, _client, _file, _get, _submit, _type

dept = completion_dept


async def _course(db, org_id, name="EMT-Basic", active=True) -> TrainingCourse:
    course = TrainingCourse(
        organization_id=org_id,
        name=name,
        code="EMT-B",
        training_type=TrainingType.CERTIFICATION,
        active=active,
    )
    db.add(course)
    await db.flush()
    return course


async def _filed(db, dept, course=None, **body):
    extra = {"trainingCourseId": course.id} if course is not None else {}
    request_type = await _type(db, dept, **extra)
    filed = await _file(
        db,
        dept,
        request_type["id"],
        vendor="County EMS",
        startDate="2027-01-11",
        endDate="2027-05-28",
        **body,
    )
    submitted = await _submit(db, dept["alice"], filed["id"])
    assert submitted.status_code == 200, submitted.text
    return request_type, filed


async def _decide(db, dept, request_id, verb="approve"):
    body = {"reason": "Not in this year's plan"} if verb == "deny" else {}
    async with _client(db, dept["chief"]) as client:
        resp = await client.post(
            f"/finance/approvals/manual/{RR.value}/{request_id}/{verb}", json=body
        )
    assert resp.status_code == 204, resp.text


async def _records(db, dept) -> list[TrainingRecord]:
    return list(
        (
            await db.execute(
                select(TrainingRecord).where(
                    TrainingRecord.organization_id == dept["org_id"],
                    TrainingRecord.user_id == dept["alice"].id,
                )
            )
        )
        .scalars()
        .all()
    )


@pytest.mark.integration
class TestTheType:
    async def test_it_names_a_course(self, db_session, dept):
        course = await _course(db_session, dept["org_id"])

        created = await _type(db_session, dept, trainingCourseId=course.id)

        assert created["trainingCourseId"] == course.id
        assert created["trainingCourseName"] == "EMT-Basic"

    async def test_another_departments_course_is_refused(self, db_session, dept):
        other_org = await _org(db_session, "rr-training-other")
        foreign = await _course(db_session, other_org)

        async with _client(db_session, dept["treasurer"]) as client:
            resp = await client.post(
                "/finance/reimbursement-types",
                json={
                    "name": "EMT school",
                    "budgetCategoryId": dept["category_id"],
                    "trainingCourseId": foreign.id,
                },
            )

        assert resp.status_code == 400, resp.text
        assert resp.json()["detail"] == "Training course not found"

    async def test_a_course_turned_off_is_refused(self, db_session, dept):
        course = await _course(db_session, dept["org_id"], active=False)

        async with _client(db_session, dept["treasurer"]) as client:
            resp = await client.post(
                "/finance/reimbursement-types",
                json={
                    "name": "EMT school",
                    "budgetCategoryId": dept["category_id"],
                    "trainingCourseId": course.id,
                },
            )

        assert resp.status_code == 400, resp.text
        assert "turned off" in resp.json()["detail"]

    async def test_a_course_turned_off_later_does_not_block_other_edits(
        self, db_session, dept
    ):
        course = await _course(db_session, dept["org_id"])
        created = await _type(db_session, dept, trainingCourseId=course.id)
        course.active = False
        await db_session.flush()

        async with _client(db_session, dept["treasurer"]) as client:
            resp = await client.put(
                f"/finance/reimbursement-types/{created['id']}",
                json={"description": "County academy", "trainingCourseId": course.id},
            )

        assert resp.status_code == 200, resp.text
        assert resp.json()["description"] == "County academy"
        assert resp.json()["trainingCourseId"] == course.id

    async def test_the_course_can_be_cleared(self, db_session, dept):
        course = await _course(db_session, dept["org_id"])
        created = await _type(db_session, dept, trainingCourseId=course.id)

        async with _client(db_session, dept["treasurer"]) as client:
            resp = await client.put(
                f"/finance/reimbursement-types/{created['id']}",
                json={"trainingCourseId": None},
            )

        assert resp.status_code == 200, resp.text
        assert resp.json()["trainingCourseId"] is None


@pytest.mark.integration
class TestApproving:
    async def test_approval_starts_a_scheduled_record(self, db_session, dept):
        course = await _course(db_session, dept["org_id"])
        _type_, filed = await _filed(db_session, dept, course)
        waiting = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert waiting["trainingRecordId"] is None
        assert waiting["trainingCourseName"] == "EMT-Basic"
        assert await _records(db_session, dept) == []

        await _decide(db_session, dept, filed["id"])

        records = await _records(db_session, dept)
        assert len(records) == 1
        record = records[0]
        assert record.status == TrainingStatus.SCHEDULED
        assert record.course_id == course.id
        assert record.course_name == "EMT-Basic"
        assert record.course_code == "EMT-B"
        assert record.training_type == TrainingType.CERTIFICATION
        assert record.scheduled_date == date(2027, 1, 11)
        assert record.completion_date is None
        assert record.hours_completed == 0.0
        assert record.created_by == dept["chief"].id
        assert filed["requestNumber"] in (record.notes or "")
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.training_record_id == record.id
        shown = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert shown["trainingRecordId"] == record.id
        assert shown["trainingCourseName"] == "EMT-Basic"

    async def test_a_scheduled_record_already_there_is_adopted(self, db_session, dept):
        course = await _course(db_session, dept["org_id"])
        existing = TrainingRecord(
            organization_id=dept["org_id"],
            user_id=dept["alice"].id,
            course_id=course.id,
            course_name=course.name,
            training_type=course.training_type,
            hours_completed=0.0,
            status=TrainingStatus.SCHEDULED,
        )
        db_session.add(existing)
        await db_session.flush()
        _type_, filed = await _filed(db_session, dept, course)

        await _decide(db_session, dept, filed["id"])

        records = await _records(db_session, dept)
        assert [r.id for r in records] == [existing.id]
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.training_record_id == existing.id

    async def test_a_completed_record_for_the_course_is_not_adopted(
        self, db_session, dept
    ):
        course = await _course(db_session, dept["org_id"])
        done = TrainingRecord(
            organization_id=dept["org_id"],
            user_id=dept["alice"].id,
            course_id=course.id,
            course_name=course.name,
            training_type=course.training_type,
            hours_completed=120.0,
            completion_date=date(2024, 6, 1),
            status=TrainingStatus.COMPLETED,
        )
        db_session.add(done)
        await db_session.flush()
        _type_, filed = await _filed(db_session, dept, course)

        await _decide(db_session, dept, filed["id"])

        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.training_record_id not in (None, done.id)

    async def test_a_type_with_no_course_starts_nothing(self, db_session, dept):
        _type_, filed = await _filed(db_session, dept)

        await _decide(db_session, dept, filed["id"])

        assert await _records(db_session, dept) == []
        shown = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert shown["trainingRecordId"] is None
        assert shown["trainingCourseName"] is None

    async def test_a_course_turned_off_before_approval_starts_nothing(
        self, db_session, dept
    ):
        course = await _course(db_session, dept["org_id"])
        _type_, filed = await _filed(db_session, dept, course)
        course.active = False
        await db_session.flush()
        waiting = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert waiting["trainingCourseName"] is None

        await _decide(db_session, dept, filed["id"])

        assert await _records(db_session, dept) == []

    async def test_a_denial_starts_nothing(self, db_session, dept):
        course = await _course(db_session, dept["org_id"])
        _type_, filed = await _filed(db_session, dept, course)

        await _decide(db_session, dept, filed["id"], "deny")

        assert await _records(db_session, dept) == []
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.DENIED
        assert request.training_record_id is None


@pytest.mark.integration
class TestTheRequestNeverCompletesIt:
    async def test_verifying_the_claim_leaves_the_record_scheduled(
        self, db_session, dept
    ):
        course = await _course(db_session, dept["org_id"])
        _type_, filed = await _filed(db_session, dept, course)
        await _decide(db_session, dept, filed["id"])

        with patch(NOTICES, AsyncMock(return_value=1)):
            claimed = await _claim(db_session, dept["alice"], filed["id"], [])
            assert claimed.status_code == 200, claimed.text
            verified = await _verify(db_session, dept["treasurer"], filed["id"])
        assert verified.status_code == 200, verified.text

        record = (await _records(db_session, dept))[0]
        assert record.status == TrainingStatus.SCHEDULED
        assert record.completion_date is None

    async def test_cancelling_the_request_leaves_the_record(self, db_session, dept):
        course = await _course(db_session, dept["org_id"])
        _type_, filed = await _filed(db_session, dept, course)
        await _decide(db_session, dept, filed["id"])

        async with _client(db_session, dept["alice"]) as client:
            resp = await client.post(
                f"/finance/reimbursement-requests/{filed['id']}/cancel"
            )
        assert resp.status_code == 200, resp.text

        record = (await _records(db_session, dept))[0]
        assert record.status == TrainingStatus.SCHEDULED
        count = await db_session.scalar(
            select(func.count(TrainingRecord.id)).where(
                TrainingRecord.user_id == dept["alice"].id
            )
        )
        assert count == 1


def _migration():
    path = (
        Path(__file__).parents[1] / "alembic/versions/"
        "20261224_1130_abe8f723731a_reimbursement_request_training_link.py"
    )
    spec = importlib.util.spec_from_file_location("rr_training_migration", path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.unit
class TestDowngrade:
    def test_it_refuses_once_a_request_started_a_record(self, monkeypatch):
        migration = _migration()
        bind = MagicMock()
        bind.scalar.return_value = 3
        monkeypatch.setattr(migration.op, "get_bind", lambda: bind, raising=False)

        with pytest.raises(RuntimeError, match="Restore the database backup"):
            migration._refuse_linked()

    def test_it_goes_ahead_while_none_has(self, monkeypatch):
        migration = _migration()
        bind = MagicMock()
        bind.scalar.return_value = 0
        monkeypatch.setattr(migration.op, "get_bind", lambda: bind, raising=False)

        migration._refuse_linked()
