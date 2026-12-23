"""Owner decisions on who is graded and what counts.

TR2-6: a membership tier's training exemption leaves the member ungraded.
TR2-35: tiers that cannot be read exempt nobody.
NOTIF2-13: a later completed record replaces the card it renews.
TR2-7: a self-report a requirement would credit goes to an officer.
CS9-2: a failed knowledge test with no attempt left is not in progress.
CS8-5 / RPT2-34: quarterly reports, and the standing each report carries.
"""

import uuid
from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.models.training import (
    RequirementFrequency,
    RequirementType,
    SubmissionStatus,
    TrainingRecord,
    TrainingRequirement,
    TrainingStatus,
    TrainingType,
)
from app.models.user import Organization, User, UserStatus
from app.services.compliance_config_service import ComplianceReportService
from app.services.compliance_officer_service import AnnualComplianceReportService
from app.services.training_compliance import (
    TierExemptions,
    evaluate_member_requirement,
    load_compliance_grading,
)
from app.services.training_service import TrainingService
from app.services.training_submission_service import TrainingSubmissionService
from app.utils.certification_currency import newest_per_card

DAY = date(2026, 6, 10)


def _tiers(benefits) -> dict:
    return {
        "membership_tiers": {
            "tiers": [
                {"id": "active", "sort_order": 0},
                {"id": "life", "sort_order": 1, "benefits": benefits},
            ]
        }
    }


@pytest.mark.unit
class TestTierExemptions:
    LIFE = SimpleNamespace(membership_type="life", member_status="life", positions=[])
    HOURS = SimpleNamespace(training_type=TrainingType.CONTINUING_EDUCATION)
    SKILLS = SimpleNamespace(training_type=TrainingType.SKILLS_PRACTICE)

    def test_an_exempt_type_exempts_only_that_type(self):
        rule = TierExemptions.from_settings(
            _tiers({"training_exempt_types": ["continuing_education"]}), "org"
        )
        assert rule.exempts(self.LIFE, self.HOURS) is True
        assert rule.exempts(self.LIFE, self.SKILLS) is False

    @pytest.mark.parametrize("stored", ["text", {"tiers": "life"}, {"tiers": ["life"]}])
    def test_unreadable_tiers_exempt_nobody_and_say_so(self, stored):
        rule = TierExemptions.from_settings({"membership_tiers": stored}, "org")
        assert rule.unreadable is True
        assert rule.exempts(self.LIFE, self.HOURS) is False


def _card(name, completed, expires, *, course=None, user="m1", **fields):
    values = dict(
        id=str(uuid.uuid4()),
        user_id=user,
        course_id=course,
        course_name=name,
        completion_date=completed,
        expiration_date=expires,
        status=TrainingStatus.COMPLETED,
        certification_number=None,
        training_type=TrainingType.CONTINUING_EDUCATION,
    )
    return SimpleNamespace(**{**values, **fields})


@pytest.mark.unit
class TestNewestPerCard:
    OLD = (date(2024, 1, 1), date(2026, 1, 1))
    NEW = (date(2026, 1, 5), date(2028, 1, 5))

    @pytest.mark.parametrize(
        ("old", "new"),
        [
            ({"course": "c1"}, {"course": "c1", "name": "CPR renewed"}),
            ({"name": " cpr "}, {}),
            ({"course": "c1"}, {}),
        ],
    )
    def test_the_renewal_replaces_it(self, old, new):
        first = _card(old.pop("name", "CPR"), *self.OLD, **old)
        second = _card(new.pop("name", "CPR"), *self.NEW, **new)
        assert newest_per_card([first, second]) == [second]

    @pytest.mark.parametrize(
        "other",
        [
            {"name": "EMT"},
            {"user": "m2"},
            {"status": TrainingStatus.IN_PROGRESS},
        ],
    )
    def test_anything_else_does_not(self, other):
        first = _card("CPR", *self.OLD)
        second = _card(other.pop("name", "CPR"), *self.NEW, **other)
        assert first in newest_per_card([first, second])

    @pytest.mark.parametrize("course", ["c1", None])
    def test_a_class_does_not_renew_a_certificate(self, course):
        card = _card("CPR", *self.OLD, course="c1")
        refresher = _card("CPR", self.NEW[0], None, course=course)
        assert newest_per_card([card, refresher]) == [card, refresher]
        # A certificate with no expiration date still renews it.
        renewed = _card(
            "CPR", self.NEW[0], None, course=course, certification_number="9"
        )
        assert newest_per_card([card, renewed]) == [renewed]

    def test_two_courses_of_one_name_are_two_cards(self):
        cards = [
            _card("CPR", *self.OLD, course="c1"),
            _card("CPR", *self.NEW, course="c2"),
        ]
        assert newest_per_card(cards) == cards


@pytest.mark.unit
class TestFailedKnowledgeTest:
    @pytest.mark.parametrize(
        ("cap", "attempts", "expected"),
        [
            (2, [(DAY, True, False), (DAY, True, False)], "not_started"),
            (2, [(DAY, True, False)], "in_progress"),
            (None, [(DAY, True, False)] * 5, "in_progress"),
            # Still being sat, or waiting for review.
            (1, [(DAY, False, False)], "in_progress"),
        ],
    )
    def test_in_progress_means_another_go_is_possible(self, cap, attempts, expected):
        req = TrainingRequirement(
            id="r1",
            name="SOG test",
            requirement_type=RequirementType.KNOWLEDGE_TEST,
            frequency=RequirementFrequency.ONE_TIME,
            max_attempts=cap,
        )
        status, _, _ = evaluate_member_requirement(
            req, [], DAY, knowledge_test_attempts={"r1": attempts}
        )
        assert status == expected


@pytest.fixture
async def dept(db_session):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Grading Department",
        slug=f"grade-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
        settings=_tiers({"training_exempt": True}),
    )
    db_session.add(org)
    await db_session.flush()
    members = {}
    for status in ("active", "life"):
        handle = uuid.uuid4().hex[:10]
        members[status] = User(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            username=handle,
            email=f"{handle}@grade.test",
            first_name=status.title(),
            last_name="Member",
            password_hash="x",
            status=UserStatus.ACTIVE,
            membership_type=status,
            hire_date=date(2020, 1, 1),
        )
        members[status].positions = []
    requirement = TrainingRequirement(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Annual hours",
        requirement_type=RequirementType.HOURS,
        training_type=TrainingType.CONTINUING_EDUCATION,
        required_hours=4,
        frequency=RequirementFrequency.ANNUAL,
        applies_to_all=True,
        active=True,
    )
    db_session.add_all([*members.values(), requirement])
    await db_session.flush()
    for member in members.values():
        await db_session.refresh(member, ["created_at", "updated_at", "positions"])
    return {"org": org, "requirement": requirement, **members}


@pytest.mark.integration
class TestCurrentCertificates:
    @pytest.mark.parametrize(
        ("number", "still_expiring"), [(None, True), ("CPR-9", False)]
    )
    async def test_only_a_certificate_takes_one_off_the_expiring_list(
        self, db_session, dept, number, still_expiring
    ):
        today = date.today()
        shared = dict(
            organization_id=dept["org"].id,
            user_id=dept["active"].id,
            course_name="CPR",
            hours_completed=2,
            training_type=TrainingType.CONTINUING_EDUCATION,
            status=TrainingStatus.COMPLETED,
        )
        card = TrainingRecord(
            **shared,
            completion_date=today - timedelta(days=700),
            expiration_date=today + timedelta(days=10),
        )
        later = TrainingRecord(
            **shared, completion_date=today, certification_number=number
        )
        db_session.add_all([card, later])
        await db_session.flush()

        expiring = await TrainingService(db_session).get_expiring_certifications(
            dept["org"].id
        )
        assert [r.id for r in expiring] == ([card.id] if still_expiring else [])
        assert (card in newest_per_card([card, later])) is still_expiring

    async def test_the_annual_report_counts_a_card_without_a_number(
        self, db_session, dept
    ):
        today = date.today()
        db_session.add(
            TrainingRecord(
                organization_id=dept["org"].id,
                user_id=dept["active"].id,
                course_name="CPR",
                hours_completed=2,
                training_type=TrainingType.CERTIFICATION,
                status=TrainingStatus.COMPLETED,
                completion_date=today,
                expiration_date=today + timedelta(days=100),
            )
        )
        await db_session.flush()
        report = await AnnualComplianceReportService(db_session).generate_annual_report(
            dept["org"].id, today.year
        )
        assert report["executive_summary"]["total_certifications_active"] == 1


@pytest.mark.integration
class TestGradingADepartment:
    async def test_the_exempt_tier_is_graded_on_nothing(self, db_session, dept):
        grading = await load_compliance_grading(db_session, dept["org"].id)
        graded = {
            who: [
                r.name
                for r in grading.for_member(
                    dept[who], [dept["requirement"]]
                ).requirements
            ]
            for who in ("active", "life")
        }
        assert graded == {"active": ["Annual hours"], "life": []}

    async def test_a_quarter_covers_its_three_months(self, db_session, dept):
        for month, hours in ((3, 1), (4, 2), (6, 3), (7, 10)):
            db_session.add(
                TrainingRecord(
                    organization_id=dept["org"].id,
                    user_id=dept["active"].id,
                    course_name="Drill",
                    training_type=TrainingType.CONTINUING_EDUCATION,
                    completion_date=date(2025, month, 15),
                    hours_completed=hours,
                    status=TrainingStatus.COMPLETED,
                )
            )
        await db_session.flush()

        report = await ComplianceReportService(db_session).generate_report(
            organization_id=dept["org"].id,
            report_type="quarterly",
            year=2025,
            month=4,
        )

        assert (report.period_label, report.period_month) == ("Q2 2025", 6)
        data = report.report_data
        assert data["report_period"]["type"] == "quarterly"
        summary = data["executive_summary"]
        assert summary["total_training_hours"] == 5
        # Standing at the quarter's end: 6 of the 4 hours, so met.
        assert summary["overall_status"] == "compliant"
        assert [r["status"] for r in data["requirement_analysis"]] == ["compliant"]

    async def test_a_requirement_one_member_misses_is_at_risk(self, db_session, dept):
        data = await AnnualComplianceReportService(db_session).generate_annual_report(
            dept["org"].id, year=2025
        )
        assert [r["status"] for r in data["requirement_analysis"]] == ["at_risk"]
        assert data["executive_summary"]["overall_status"] == "non_compliant"


@pytest.mark.integration
class TestSelfReportsARequirementWouldCredit:
    @pytest.mark.parametrize(
        ("kind", "expected"),
        [
            ("continuing_education", SubmissionStatus.PENDING_REVIEW),
            ("skills_practice", SubmissionStatus.APPROVED),
        ],
    )
    async def test_auto_approval_leaves_them_to_an_officer(
        self, db_session, dept, monkeypatch, kind, expected
    ):
        service = TrainingSubmissionService(db_session)
        monkeypatch.setattr(service, "_notify_reviewers", AsyncMock(), raising=False)
        config = await service.get_config(dept["org"].id)
        config.require_approval = False
        await db_session.flush()

        submission = await service.create_submission(
            organization_id=dept["org"].id,
            submitted_by=dept["active"].id,
            course_name="Night drill",
            training_type=kind,
            completion_date=date(2025, 5, 1),
            hours_completed=1.0,
        )

        assert submission.status == expected
