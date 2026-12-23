"""Self-reported training: what officers and members are told and keep.

Found in the line-by-line review of training (2026-12-23).
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from pydantic import ValidationError
from sqlalchemy import select

from app.api.v1.endpoints.training_submissions import (
    get_my_submissions,
    get_pending_submissions,
    review_submission,
    update_self_report_config,
)
from app.models.training import (
    SelfReportConfig,
    SubmissionStatus,
    TrainingCourse,
    TrainingRecord,
    TrainingSubmission,
)
from app.models.user import Organization, User, UserStatus
from app.schemas.training_submission import (
    SelfReportConfigUpdate,
    SubmissionReviewRequest,
    TrainingSubmissionCreate,
    TrainingSubmissionUpdate,
)
from app.services.training_record_notices import describe_changes
from app.services.training_submission_service import TrainingSubmissionService

AUDIT = "app.api.v1.endpoints.training_submissions.log_audit_event"


async def _department(db):
    org = Organization(name="Self Report FD", slug=f"sr-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    db.add(SelfReportConfig(organization_id=org.id, require_approval=True))
    people = []
    for first in ("Alice", "Casey"):
        key = uuid.uuid4().hex[:8]
        user = User(
            organization_id=org.id,
            username=f"{first.lower()}-{key}",
            email=f"{first.lower()}-{key}@example.test",
            first_name=first,
            last_name="Tester",
            status=UserStatus.ACTIVE,
        )
        db.add(user)
        people.append(user)
    await db.flush()
    return org, *people


async def _submit(db, org, member, **overrides):
    return await TrainingSubmissionService(db).create_submission(
        organization_id=org.id,
        submitted_by=member.id,
        **{
            "course_name": "Extrication",
            "training_type": "continuing_education",
            "completion_date": date(2026, 9, 20),
            "hours_completed": 3.5,
            **overrides,
        },
    )


@pytest.mark.integration
async def test_a_returned_entry_waits_from_when_it_was_sent_again(db_session):
    """The queue marks an entry overdue by how long the officer has had it."""
    org, _alice, casey = await _department(db_session)
    entry = await _submit(db_session, org, casey)
    first_sent = datetime.now(timezone.utc) - timedelta(days=30)
    entry.submitted_at = first_sent
    entry.status = SubmissionStatus.REVISION_REQUESTED
    await db_session.flush()

    entry = await TrainingSubmissionService(db_session).update_submission(
        entry.id, casey.id, org.id, hours_completed=3
    )

    sent = entry.submitted_at
    if sent.tzinfo is None:
        sent = sent.replace(tzinfo=timezone.utc)
    assert sent > first_sent + timedelta(days=29)


@pytest.mark.integration
class TestTheReversalNote:
    async def test_names_the_officer_not_their_id(self, db_session):
        org, officer, member = await _department(db_session)
        sent = await _submit(db_session, org, member)
        service = TrainingSubmissionService(db_session)
        approved = await service.review_submission(
            str(sent.id), str(officer.id), str(org.id), "approve"
        )
        record_id = approved.training_record_id

        back = await service.reverse_approval(
            str(sent.id), str(officer.id), str(org.id), reason="Wrong class"
        )

        record = await db_session.get(TrainingRecord, record_id)
        assert back.reviewer_notes == "Approval reversed by Alice Tester: Wrong class"
        assert record.notes == (
            "[Voided: Alice Tester reversed the approval. Wrong class]"
        )


@pytest.mark.integration
class TestTheLists:
    async def _many(self, db, org, member, count=60):
        for number in range(count):
            db.add(
                TrainingSubmission(
                    organization_id=org.id,
                    submitted_by=member.id,
                    course_name=f"Class {number}",
                    training_type="refresher",
                    completion_date=date(2026, 9, 1),
                    hours_completed=1,
                    status=SubmissionStatus.PENDING_REVIEW,
                )
            )
        await db.flush()

    async def test_the_review_queue_holds_every_waiting_entry(self, db_session):
        """The badge counted them all while the list stopped at 50."""
        org, officer, member = await _department(db_session)
        await self._many(db_session, org, member)

        listed = await get_pending_submissions(db_session, officer)

        assert len(listed) == 60

    async def test_a_member_sees_all_of_their_own(self, db_session):
        org, _, member = await _department(db_session)
        await self._many(db_session, org, member)

        listed = await get_my_submissions(None, db_session, member)

        assert len(listed) == 60


@pytest.mark.integration
class TestTheAuditTrail:
    @pytest.mark.parametrize("action", ["approve", "reject", "revision_requested"])
    async def test_a_decision_is_recorded(self, db_session, action):
        org, officer, member = await _department(db_session)
        sent = await _submit(db_session, org, member)
        review = SubmissionReviewRequest(
            action=action,
            override_hours=2 if action == "approve" else None,
        )

        with patch(AUDIT, AsyncMock()) as audit:
            await review_submission(str(sent.id), review, db_session, officer)

        call = audit.await_args_list[0].kwargs
        assert call["event_type"] == "training_submission_reviewed"
        assert call["event_data"] == {
            "submission_id": str(sent.id),
            "target_user_id": str(member.id),
            "action": action,
            "hours_submitted": 3.5,
            "hours_approved": 2.0 if action == "approve" else None,
        }

    async def test_turning_officer_approval_off_is_recorded(self, db_session):
        _, officer, _ = await _department(db_session)

        with patch(AUDIT, AsyncMock()) as audit:
            await update_self_report_config(
                SelfReportConfigUpdate(
                    require_approval=False, notify_member_on_decision=True
                ),
                db_session,
                officer,
            )

        call = audit.await_args.kwargs
        assert call["event_type"] == "self_report_approval_rules_updated"
        assert call["event_data"] == {
            "require_approval": {"before": True, "after": False}
        }

    async def test_saving_the_same_rules_records_nothing(self, db_session):
        _, officer, _ = await _department(db_session)

        with patch(AUDIT, AsyncMock()) as audit:
            await update_self_report_config(
                SelfReportConfigUpdate(require_approval=True), db_session, officer
            )

        audit.assert_not_awaited()


@pytest.mark.integration
async def test_two_courses_sharing_a_code_do_not_block_an_approval(db_session):
    org, officer, member = await _department(db_session)
    for name in ("Old", "New"):
        db_session.add(
            TrainingCourse(
                organization_id=org.id,
                name=name,
                code="EX-1",
                training_type="refresher",
                expiration_months=12,
            )
        )
    await db_session.flush()
    sent = await _submit(db_session, org, member, course_code="EX-1")

    approved = await TrainingSubmissionService(db_session).review_submission(
        str(sent.id), str(officer.id), str(org.id), "approve"
    )

    record = (
        await db_session.execute(
            select(TrainingRecord).where(
                TrainingRecord.id == approved.training_record_id
            )
        )
    ).scalar_one()
    # Neither course can say which of them this was, so no date is made up.
    assert record.expiration_date is None


@pytest.mark.unit
class TestTheRefusals:
    @pytest.mark.parametrize(
        ("training_type", "hours", "message"),
        [
            ("refresher", 8.5, "One submission can hold at most 8 hours."),
            (
                "skills_practice",
                2,
                "Your department doesn't take Skills Practice by self-report.",
            ),
        ],
    )
    def test_they_read_as_the_screen_does(self, training_type, hours, message):
        config = SimpleNamespace(
            max_hours_per_submission=8.0, allowed_training_types=["refresher"]
        )
        with pytest.raises(ValueError, match=message):
            TrainingSubmissionService._assert_within_department_limits(
                config, training_type, hours
            )


@pytest.mark.unit
class TestTheBounds:
    @pytest.mark.parametrize(
        ("schema", "values"),
        [
            (SelfReportConfigUpdate, {"auto_approve_under_hours": -1}),
            (SelfReportConfigUpdate, {"allowed_training_types": ["juggling"]}),
            (SelfReportConfigUpdate, {"member_instructions": "x" * 5001}),
            (
                SubmissionReviewRequest,
                {"action": "reject", "reviewer_notes": "x" * 5001},
            ),
            (TrainingSubmissionUpdate, {"description": "x" * 5001}),
            (TrainingSubmissionUpdate, {"completion_date": date(2999, 1, 1)}),
            (
                TrainingSubmissionCreate,
                {
                    "course_name": "A",
                    "training_type": "refresher",
                    "completion_date": date(2026, 9, 1),
                    "hours_completed": 1,
                    "description": "x" * 5001,
                },
            ),
        ],
    )
    def test_a_value_nothing_could_store_or_use_is_refused(self, schema, values):
        with pytest.raises(ValidationError):
            schema(**values)


@pytest.mark.unit
def test_a_changed_name_or_number_is_told_as_it_was_typed():
    changes = describe_changes(
        {
            "course_name": "BLS",
            "certification_number": None,
            "training_type": "skills_practice",
        },
        {
            "course_name": "CPR for BLS Providers",
            "certification_number": "NR-AB12_c",
            "training_type": "continuing_education",
        },
    )

    assert changes == [
        ("Course", "BLS", "CPR for BLS Providers"),
        ("Training type", "Skills practice", "Continuing education"),
        ("Certification number", "none", "NR-AB12_c"),
    ]
