"""An edit to a self-report is held to the department's limits, as filing it is.

``create_submission`` and ``submit_draft`` refuse hours above the
department's per-submission maximum and a training type it does not allow
for self-reporting. ``update_submission`` checked neither, so a member could
file 3 hours of continuing education and then edit the pending entry to 40
hours of certification, which is what the officer then approved (TR2-30).
"""

import uuid
from datetime import date

import pytest

from app.models.training import SelfReportConfig, SubmissionStatus
from app.models.user import Organization, User, UserStatus
from app.services.training_submission_service import TrainingSubmissionService

pytestmark = pytest.mark.integration


async def _pending_submission(db):
    org = Organization(name="Limits FD", slug=f"lim-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    db.add(
        SelfReportConfig(
            organization_id=org.id,
            require_approval=True,
            auto_approve_under_hours=None,
            max_hours_per_submission=8,
            allowed_training_types=["continuing_education"],
        )
    )
    member = User(
        organization_id=org.id,
        username=f"lim-{uuid.uuid4().hex[:8]}",
        email=f"lim-{uuid.uuid4().hex[:8]}@example.org",
        first_name="Casey",
        last_name="Tester",
        status=UserStatus.ACTIVE,
    )
    db.add(member)
    await db.flush()
    submission = await TrainingSubmissionService(db).create_submission(
        organization_id=org.id,
        submitted_by=member.id,
        course_name="Hose Handling",
        training_type="continuing_education",
        completion_date=date(2026, 9, 20),
        hours_completed=3,
    )
    assert submission.status == SubmissionStatus.PENDING_REVIEW
    return org, member, submission


async def test_an_edit_past_the_hour_limit_is_refused(db_session):
    org, member, submission = await _pending_submission(db_session)
    with pytest.raises(ValueError, match="exceed maximum of 8"):
        await TrainingSubmissionService(db_session).update_submission(
            submission.id, member.id, org.id, hours_completed=40
        )


async def test_an_edit_to_a_type_not_allowed_is_refused(db_session):
    org, member, submission = await _pending_submission(db_session)
    with pytest.raises(ValueError, match="not allowed for self-reporting"):
        await TrainingSubmissionService(db_session).update_submission(
            submission.id, member.id, org.id, training_type="certification"
        )


async def test_an_edit_within_the_limits_is_kept(db_session):
    org, member, submission = await _pending_submission(db_session)
    updated = await TrainingSubmissionService(db_session).update_submission(
        submission.id, member.id, org.id, hours_completed=8
    )
    assert updated.hours_completed == 8


async def test_a_draft_saves_after_its_type_is_no_longer_allowed(db_session):
    """A draft is not in front of anybody, so its edits are not held to the
    filing limits; ``submit_draft`` applies them when it is filed (owner
    decision 2026-11-05: saving is never the step that refuses)."""
    org, member, _ = await _pending_submission(db_session)
    service = TrainingSubmissionService(db_session)
    draft = await service.create_submission(
        organization_id=org.id,
        submitted_by=member.id,
        course_name="Pump Ops",
        training_type="continuing_education",
        completion_date=date(2026, 9, 21),
        hours_completed=3,
        save_as_draft=True,
    )
    config = await service.get_config(org.id)
    config.allowed_training_types = ["certification"]
    config.max_hours_per_submission = 2
    await db_session.commit()

    updated = await service.update_submission(
        draft.id,
        member.id,
        org.id,
        training_type="continuing_education",
        hours_completed=3,
        instructor="Casey",
    )
    assert updated.status == SubmissionStatus.DRAFT
    assert updated.instructor == "Casey"

    with pytest.raises(ValueError, match="exceed maximum of 2"):
        await service.submit_draft(draft.id, member.id, org.id)


async def test_a_revision_resubmitted_is_still_held_to_the_limits(db_session):
    org, member, submission = await _pending_submission(db_session)
    submission.status = SubmissionStatus.REVISION_REQUESTED
    await db_session.commit()
    with pytest.raises(ValueError, match="exceed maximum of 8"):
        await TrainingSubmissionService(db_session).update_submission(
            submission.id, member.id, org.id, hours_completed=40
        )
