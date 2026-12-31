"""Findings of the full training review (2026-12-23): grading and reports.

Each case is one a member or officer could reach from a screen: an unrelated
certificate changing a courses requirement, a member charged with sessions
held before they joined, a renewal task for a certificate the pathway is not
about, and lists that showed an arbitrary five rows.
"""

import csv
import inspect
import io
import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from typing import get_args

import pytest
from sqlalchemy import text

from app.api.v1.endpoints.training import (
    _check_duplicate_records,
    get_expiring_certifications,
    get_training_dashboard_summary,
    list_records,
)
from app.models.training import (
    InstructorQualification,
    RecertificationPathway,
    RenewalTask,
    TrainingRecord,
    TrainingRequirement,
    TrainingStatus,
)
from app.models.user import User
from app.services.training_compliance import evaluate_member_requirement_detail
from app.services.training_enhancement_service import (
    InstructorQualificationService,
    RecertificationService,
    ReportExportService,
    XAPIService,
)
from app.services.training_service import TrainingService
from tests.test_my_training_compliance_profiles import (
    _insert_hours_req,
    _insert_member,
    _insert_org,
    _my_training,
)
from tests.test_training_compliance import _make_record, _make_requirement

TODAY = date(2026, 6, 15)


def _today() -> date:
    return datetime.now(timezone.utc).date()


def _courses_requirement(**kwargs):
    return _make_requirement(
        requirement_type=SimpleNamespace(value="courses"),
        frequency=SimpleNamespace(value="biannual"),
        required_hours=None,
        required_courses=["course-a"],
        **kwargs,
    )


@pytest.mark.unit
class TestCoursesRequirementReadsItsOwnCourses:
    """A requirement for one course is judged by that course's records."""

    def _records(self):
        required = _make_record(
            id="a", course_id="course-a", completion_date=date(2026, 2, 1)
        )
        unrelated = _make_record(
            id="b",
            course_id="course-b",
            course_name="CPR",
            completion_date=date(2026, 3, 1),
            expiration_date=date(2026, 5, 1),
        )
        return [required, unrelated]

    def test_an_unrelated_lapsed_card_does_not_expire_it(self):
        result = evaluate_member_requirement_detail(
            _courses_requirement(), self._records(), TODAY
        )
        assert result.status == "completed"

    def test_the_completion_date_is_the_required_courses(self):
        result = evaluate_member_requirement_detail(
            _courses_requirement(), self._records(), TODAY
        )
        assert result.completion_date == "2026-02-01"

    def test_my_training_agrees(self):
        detail = TrainingService.evaluate_requirement_detail(
            _courses_requirement(), self._records(), TODAY
        )
        assert detail["is_met"] is True
        assert detail["cert_expired"] is False

    def test_the_required_courses_own_lapsed_card_still_expires_it(self):
        record = _make_record(
            course_id="course-a",
            completion_date=date(2026, 2, 1),
            expiration_date=date(2026, 5, 1),
        )
        result = evaluate_member_requirement_detail(
            _courses_requirement(), [record], TODAY
        )
        assert result.status == "expired"

    def test_the_due_date_is_not_an_unrelated_cards_expiry(self):
        records = [
            _make_record(course_id="course-a", completion_date=date(2026, 2, 1)),
            _make_record(
                course_id="course-b",
                completion_date=date(2026, 3, 1),
                expiration_date=date(2028, 3, 1),
            ),
        ]
        detail = TrainingService.evaluate_requirement_detail(
            _courses_requirement(), records, TODAY
        )
        assert detail["due_date"] == "2026-12-31"


async def _add_requirement(db, org_id, **values):
    row = TrainingRequirement(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        name=values.pop("name", "Requirement"),
        source="department",
        frequency=values.pop("frequency", "annual"),
        applies_to_all=True,
        active=True,
        **values,
    )
    db.add(row)
    await db.flush()
    return row


async def _add_record(db, org_id, user_id, **values):
    row = TrainingRecord(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        user_id=user_id,
        course_name=values.pop("course_name", "Drill"),
        training_type=values.pop("training_type", "continuing_education"),
        status=values.pop("status", TrainingStatus.COMPLETED),
        completion_date=values.pop("completion_date", _today()),
        hours_completed=values.pop("hours_completed", 1.0),
        **values,
    )
    db.add(row)
    await db.flush()
    return row


@pytest.mark.integration
class TestJoinDateReachesSessionAttendance:
    async def test_the_join_date_is_read_for_a_session_requirement(self, db_session):
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id)
        await db_session.execute(
            text("UPDATE users SET hire_date = '2026-05-01' WHERE id = :id"),
            {"id": user_id},
        )
        requirement = await _add_requirement(
            db_session,
            org_id,
            requirement_type="session_attendance",
            passing_score=75,
        )

        joined = await TrainingService(db_session)._catch_up_join_date(
            uuid.UUID(user_id), org_id, [requirement]
        )

        assert joined == date(2026, 5, 1)


@pytest.mark.integration
class TestRenewalTasksFollowTheirPathway:
    async def test_only_the_pathways_certificate_gets_a_task(self, db_session):
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id)
        requirement = await _add_requirement(
            db_session,
            org_id,
            name="EMT",
            requirement_type="certification",
            registry_code="EMT",
        )
        db_session.add(
            RecertificationPathway(
                organization_id=org_id,
                name="EMT renewal",
                renewal_type="hours",
                source_requirement_id=requirement.id,
                renewal_window_days=90,
                active=True,
            )
        )
        soon = _today() + timedelta(days=30)
        emt = await _add_record(
            db_session,
            org_id,
            user_id,
            course_name="EMT card",
            certification_number="EMT-100",
            expiration_date=soon,
        )
        await _add_record(
            db_session,
            org_id,
            user_id,
            course_name="CPR card",
            certification_number="CPR-9",
            expiration_date=soon,
        )

        created = await RecertificationService(db_session).generate_renewal_tasks(
            org_id
        )

        assert created == 1
        tasks = (
            await db_session.execute(
                RenewalTask.__table__.select().where(
                    RenewalTask.organization_id == org_id
                )
            )
        ).all()
        assert [str(t.training_record_id) for t in tasks] == [emt.id]


@pytest.mark.integration
class TestInstructorWithTwoQualifications:
    async def test_a_current_one_beside_a_lapsed_one_qualifies(self, db_session):
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id)
        course_id = str(uuid.uuid4())
        await db_session.execute(
            text(
                "INSERT INTO training_courses (id, organization_id, name, "
                "training_type, active, created_at, updated_at) VALUES "
                "(:id, :org, 'Pumps', 'certification', 1, NOW(), NOW())"
            ),
            {"id": course_id, "org": org_id},
        )
        for kind, expires in (
            ("instructor", _today() - timedelta(days=1)),
            ("evaluator", _today() + timedelta(days=100)),
        ):
            db_session.add(
                InstructorQualification(
                    organization_id=org_id,
                    user_id=user_id,
                    course_id=course_id,
                    qualification_type=kind,
                    expiration_date=expires,
                    active=True,
                )
            )
        await db_session.flush()

        service = InstructorQualificationService(db_session)
        assert await service.validate_instructor_for_session(user_id, course_id, org_id)


@pytest.mark.integration
class TestDuplicateCheck:
    @pytest.mark.parametrize("status", ["cancelled", "failed"])
    async def test_a_record_that_credits_nothing_is_no_duplicate(
        self, db_session, status
    ):
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id)
        await _add_record(db_session, org_id, user_id, status=status)

        found = await _check_duplicate_records(
            db_session, org_id, user_id, "drill", _today()
        )

        assert found == []

    async def test_a_completed_one_still_is(self, db_session):
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id)
        await _add_record(db_session, org_id, user_id)

        found = await _check_duplicate_records(
            db_session, org_id, user_id, "drill", _today()
        )

        assert len(found) == 1


@pytest.mark.integration
class TestDashboardLists:
    async def test_expirations_are_the_soonest(self, db_session):
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id)
        for offset in (60, 50, 40, 30, 20, 10, 5):
            await _add_record(
                db_session,
                org_id,
                user_id,
                course_name=f"Card {offset}",
                completion_date=_today() - timedelta(days=100),
                expiration_date=_today() + timedelta(days=offset),
            )
        caller = User(id=str(uuid.uuid4()), organization_id=org_id)

        summary = await get_training_dashboard_summary(
            expiration_days=90, db=db_session, current_user=caller
        )

        names = [row["course_name"] for row in summary["expirations"]]
        assert names == ["Card 5", "Card 10", "Card 20", "Card 30", "Card 40"]

    async def test_at_risk_requirements_list_the_most_members_first(self, db_session):
        org_id = await _insert_org(db_session)
        first = await _insert_member(db_session, org_id)
        await _insert_member(db_session, org_id, last_name="Second")
        for name in "FEDCB":
            await _insert_hours_req(db_session, org_id, name=name, required_hours=8)
        await _insert_hours_req(db_session, org_id, name="A", required_hours=100)
        # The first member meets every 8-hour requirement, so only "A" is
        # open for both members.
        await _add_record(db_session, org_id, first, hours_completed=20)
        caller = User(id=str(uuid.uuid4()), organization_id=org_id)

        summary = await get_training_dashboard_summary(
            expiration_days=90, db=db_session, current_user=caller
        )

        at_risk = summary["requirements_at_risk"]
        assert [(r["name"], r["members_at_risk"]) for r in at_risk] == [
            ("A", 2),
            ("B", 1),
            ("C", 1),
            ("D", 1),
            ("E", 1),
        ]
        assert [r["name"] for r in summary["requirements"]] == list("ABCDE")


def _csv_rows(body: str) -> list[dict]:
    return list(csv.DictReader(io.StringIO(body.lstrip("\ufeff"))))


@pytest.mark.integration
class TestExportsKeepQuarterHours:
    async def test_the_members_sheet(self, db_session):
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id)
        await _add_record(
            db_session,
            org_id,
            user_id,
            hours_completed=2.25,
            credit_hours=1.75,
            score=0,
        )

        (row,) = _csv_rows(
            await ReportExportService(db_session).generate_individual_csv(
                user_id, org_id
            )
        )

        assert row["Hours"] == "2.25"
        assert row["Credit Hours"] == "1.75"
        assert row["Score"] == "0.0"
        assert row["Training Type"] == "Continuing Education"

    async def test_the_certification_sheet_lists_the_card_held_now(self, db_session):
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id)
        for years, number in ((3, "OLD"), (1, "NEW")):
            taken = _today() - timedelta(days=365 * years)
            await _add_record(
                db_session,
                org_id,
                user_id,
                course_name="CPR",
                certification_number=number,
                completion_date=taken,
                expiration_date=taken + timedelta(days=730),
            )

        rows = _csv_rows(
            await ReportExportService(db_session).generate_certification_csv(org_id)
        )

        assert [r["Certification #"] for r in rows] == ["NEW"]

    async def test_the_combined_pdf_covers_the_members_the_csv_does(
        self, db_session, monkeypatch
    ):
        org_id = await _insert_org(db_session)
        current = await _insert_member(db_session, org_id)
        former = await _insert_member(db_session, org_id, last_name="Former")
        await db_session.execute(
            text("UPDATE users SET status = 'dropped_voluntary' WHERE id = :id"),
            {"id": former},
        )
        for user_id in (current, former):
            await _add_record(db_session, org_id, user_id)
        service = ReportExportService(db_session)
        printed = []
        original = ReportExportService._individual_rows

        def _spy(records, sources):
            printed.extend(str(r.user_id) for r in records)
            return original(records, sources)

        monkeypatch.setattr(service, "_individual_rows", _spy)

        await service.generate_bulk_pdf(org_id)

        assert printed == [current]


def _statement(name="Hazmat", **result):
    return {
        "actor": {"mbox": "mailto:nobody@example.com"},
        "verb": {"id": "completed"},
        "object": {
            "id": "https://lms.example.com/1",
            "definition": {"name": {"en-US": name}},
        },
        "result": {"completion": True, "duration": "PT1H", **result},
    }


@pytest.mark.integration
class TestOnlineCourseStatements:
    async def test_a_failed_course_is_recorded_as_failed(self, db_session):
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id)
        service = XAPIService(db_session)
        for name, success in (("Passed", True), ("Failed", False)):
            row = await service.ingest_statement(
                org_id, _statement(name, success=success)
            )
            row.user_id = user_id
        await db_session.flush()

        await service.process_unprocessed(org_id)

        rows = await db_session.execute(
            text(
                "SELECT course_name, status FROM training_records "
                "WHERE organization_id = :org"
            ),
            {"org": org_id},
        )
        assert dict(rows.all()) == {"Passed": "completed", "Failed": "failed"}

    async def test_one_bad_statement_does_not_sink_the_batch(self, db_session):
        org_id = await _insert_org(db_session)
        bad = _statement()
        bad["context"] = {"registration": "x" * 5000}

        outcome = await XAPIService(db_session).ingest_batch(
            org_id, [_statement(), bad, _statement()]
        )

        assert (outcome["accepted"], outcome["rejected"]) == (2, 1)
        stored = await db_session.scalar(
            text("SELECT COUNT(*) FROM xapi_statements WHERE organization_id = :org"),
            {"org": org_id},
        )
        assert stored == 2


@pytest.mark.integration
class TestMyTrainingMonth:
    async def test_a_record_dated_next_month_is_not_this_months(self, db_session):
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id)
        await _add_record(db_session, org_id, user_id, hours_completed=2)
        await _add_record(
            db_session,
            org_id,
            user_id,
            hours_completed=5,
            completion_date=_today() + timedelta(days=40),
        )

        page = await _my_training(db_session, user_id)

        assert page["hours_summary"]["hours_this_month"] == 2


@pytest.mark.unit
class TestListFiltersAreChecked:
    """An unknown status, or a date past the calendar, was a server error."""

    def test_the_status_filter_is_one_of_the_statuses(self):
        annotation = inspect.signature(list_records).parameters["status"].annotation
        assert TrainingStatus in get_args(annotation)

    def test_the_look_ahead_is_bounded(self):
        default = (
            inspect.signature(get_expiring_certifications)
            .parameters["days_ahead"]
            .default
        )
        bounds = {type(m).__name__ for m in default.metadata}
        assert bounds == {"Ge", "Le"}
