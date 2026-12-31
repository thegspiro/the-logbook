"""Program notices reach the member by email (TR2-25), the nightly sweeps leave
former members alone (NOTIF2-37), and a member cannot undo what an officer
signed off or waived (TR2-26).
"""

from datetime import timedelta

import pytest
from sqlalchemy import select, text

from app.models.notification import NotificationLog
from app.models.training import (
    EnrollmentStatus,
    ProgramEnrollment,
    ProgressCreditSource,
    RequirementProgress,
    RequirementProgressStatus,
    TrainingProgram,
)
from app.models.user import User, UserStatus
from app.schemas.training_program import RequirementProgressUpdate
from app.services.program_requirement_deadlines import long_date
from app.services.training_program_service import TrainingProgramService
from app.utils.org_timezone import resolve_org_today
from tests.test_program_requirement_reopen import (  # noqa: F401
    _credit,
    sent_emails,
    setup,
)

pytestmark = pytest.mark.integration


def _types(send) -> list:
    return [c.kwargs["template_type"] for c in send.await_args_list]


async def _overdue(db, ids) -> ProgramEnrollment:
    enrollment = await db.get(ProgramEnrollment, ids["enrollment"])
    today = await resolve_org_today(db, ids["org"])
    enrollment.target_completion_date = today - timedelta(days=1)
    await db.flush()
    return enrollment


async def _due_reset(db, ids) -> ProgramEnrollment:
    enrollment = await db.get(ProgramEnrollment, ids["enrollment"])
    program = await db.get(TrainingProgram, enrollment.program_id)
    program.recert_enabled = True
    program.recert_interval_months = 24
    enrollment.next_recert_reset_at = await resolve_org_today(db, ids["org"])
    progress = await db.get(RequirementProgress, ids["progress"])
    progress.progress_value = 4.0
    await db.flush()
    return enrollment


async def _member(db, enrollment) -> User:
    return await db.get(User, enrollment.user_id)


SWEEPS = {
    "expiry": (_overdue, "run_due_expirations", "deadline_passed"),
    "recert": (_due_reset, "run_due_recert_resets", "recert_reset"),
}


class TestTheEmails:
    async def test_completing_a_program(
        self, db_session, setup, sent_emails  # noqa: F811
    ):
        await _credit(
            db_session, setup, ProgressCreditSource.SHIFT_REPORT, 12.0, restate=False
        )
        assert "training_program_completed" in _types(sent_emails)

    @pytest.mark.parametrize("sweep", sorted(SWEEPS))
    async def test_the_sweeps(
        self, db_session, setup, sent_emails, sweep  # noqa: F811
    ):
        prepare, run, kind = SWEEPS[sweep]
        enrollment = await prepare(db_session, setup)
        member = await _member(db_session, enrollment)

        await getattr(TrainingProgramService(db_session), run)(setup["org"])

        mine = [
            c.kwargs
            for c in sent_emails.await_args_list
            if c.kwargs["template_type"] == f"training_program_{kind}"
        ]
        assert [m["to_emails"] for m in mine] == [[member.email]]
        assert "Probationary Firefighter" in mine[0]["subject"]

    async def test_a_member_who_turned_training_email_off_is_not_emailed(
        self, db_session, setup, sent_emails  # noqa: F811
    ):
        enrollment = await _overdue(db_session, setup)
        member = await _member(db_session, enrollment)
        member.notification_preferences = {"training_reminders": False}
        await db_session.flush()

        await TrainingProgramService(db_session).run_due_expirations(setup["org"])

        assert "training_program_deadline_passed" not in _types(sent_emails)


async def _bell(db, enrollment) -> NotificationLog:
    rows = await db.scalars(
        select(NotificationLog).where(
            NotificationLog.recipient_id == enrollment.user_id,
            NotificationLog.action_url == f"/training/my-progress/{enrollment.id}",
        )
    )
    return rows.one()


class TestTheWords:
    async def test_a_passed_deadline_is_written_as_a_date(
        self, db_session, setup, sent_emails  # noqa: F811
    ):
        enrollment = await _overdue(db_session, setup)
        deadline = enrollment.target_completion_date

        await TrainingProgramService(db_session).run_due_expirations(setup["org"])

        notice = await _bell(db_session, enrollment)
        assert f"was {long_date(deadline)} and" in notice.message

    async def test_the_next_cycle_is_written_as_a_date(
        self, db_session, setup, sent_emails  # noqa: F811
    ):
        enrollment = await _due_reset(db_session, setup)

        await TrainingProgramService(db_session).run_due_recert_resets(setup["org"])

        await db_session.refresh(enrollment)
        notice = await _bell(db_session, enrollment)
        due = long_date(enrollment.next_recert_reset_at)
        assert f"before {due}." in notice.message

    async def test_starting_over_is_not_called_recertification(
        self, db_session, setup, sent_emails  # noqa: F811
    ):
        """The program has no recertification, so there is no cycle to name."""
        enrollment = await db_session.get(ProgramEnrollment, setup["enrollment"])

        await TrainingProgramService(db_session).reset_enrollment_progress(
            enrollment.id, setup["org"]
        )

        notice = await _bell(db_session, enrollment)
        assert notice.subject.startswith("Program started over: ")
        assert "ecertification" not in notice.message


class TestFormerMembers:
    @pytest.mark.parametrize("sweep", sorted(SWEEPS))
    async def test_their_enrollment_is_left_as_it_stood(
        self, db_session, setup, sent_emails, sweep  # noqa: F811
    ):
        prepare, run, _ = SWEEPS[sweep]
        enrollment = await prepare(db_session, setup)
        (await _member(db_session, enrollment)).status = UserStatus.DROPPED_VOLUNTARY
        due = enrollment.next_recert_reset_at
        await db_session.flush()

        await getattr(TrainingProgramService(db_session), run)(setup["org"])

        await db_session.refresh(enrollment)
        assert enrollment.status == EnrollmentStatus.ACTIVE
        assert enrollment.next_recert_reset_at == due
        sent_emails.assert_not_awaited()


async def _set(db, ids, status, *, can_manage=False):
    enrollment = await db.get(ProgramEnrollment, ids["enrollment"])
    return await TrainingProgramService(db).update_requirement_progress(
        ids["progress"],
        ids["org"],
        RequirementProgressUpdate(status=status),
        acting_user_id=ids["officer"] if can_manage else enrollment.user_id,
        can_manage=can_manage,
    )


class TestWhatAnOfficerDecidedStands:
    @pytest.mark.parametrize("status", ["verified", "waived", "completed"])
    async def test_a_member_cannot_reopen_it(
        self, db_session, setup, sent_emails, status  # noqa: F811
    ):
        await db_session.execute(
            text(
                "UPDATE requirement_progress SET status = :s, verified_by = :v "
                "WHERE id = :id"
            ),
            {"s": status, "v": setup["officer"], "id": setup["progress"]},
        )
        db_session.expire_all()

        _, error = await _set(db_session, setup, "in_progress")

        assert error is not None
        assert "only an officer" in error
        row = await db_session.get(RequirementProgress, setup["progress"])
        await db_session.refresh(row)
        assert row.status.value == status

    async def test_an_officer_can(self, db_session, setup, sent_emails):  # noqa: F811
        row = await db_session.get(RequirementProgress, setup["progress"])
        row.status = RequirementProgressStatus.WAIVED
        await db_session.flush()

        _, error = await _set(db_session, setup, "in_progress", can_manage=True)

        assert error is None
