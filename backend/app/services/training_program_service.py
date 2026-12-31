"""
Training Program Service

Business logic for training program management, enrollment, and progress tracking.
"""

import asyncio
import calendar
import copy
import html
import json
from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple
from uuid import UUID

from loguru import logger
from sqlalchemy import delete, func
from sqlalchemy import inspect as sa_inspect
from sqlalchemy import or_, select, update
from sqlalchemy.exc import IntegrityError, StatementError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.orm.attributes import set_committed_value

from app.core.config import settings
from app.models.notification import NotificationCategory, NotificationChannel
from app.models.shift_evaluation import ShiftEvaluationTemplate
from app.models.training import (
    EnrollmentStatus,
    ProgramEnrollment,
    ProgramMilestone,
    ProgramMilestoneItem,
    ProgramPhase,
    ProgramRequirement,
    ProgramStructureType,
    ProgressCreditSource,
    RequirementFrequency,
    RequirementProgress,
    RequirementProgressCredit,
    RequirementProgressStatus,
    RequirementSource,
    RequirementType,
    SkillEvaluation,
    TrainingCategory,
    TrainingCourse,
    TrainingProgram,
    TrainingRequirement,
    TrainingStatus,
    TrainingType,
)
from app.models.user import (
    ACTIVE_ACCOUNT_STATUSES,
    Organization,
    Position,
    User,
    UserStatus,
)
from app.utils.counted import counted

# Members who have left the department: never enrolled, and not offered in the
# enroll picker. Leave and suspension are not in it, since whether a member
# away for a time can be enrolled is the department's call (B18 pass 7).
DEPARTED_STATUSES = (
    UserStatus.DECEASED,
    UserStatus.DROPPED_VOLUNTARY,
    UserStatus.DROPPED_INVOLUNTARY,
    UserStatus.ARCHIVED,
)
from app.schemas.training_program import (
    ProgramEnrollmentCreate,
    ProgramMilestoneCreate,
    ProgramMilestoneUpdate,
    ProgramPhaseCreate,
    ProgramPhaseUpdate,
    ProgramRequirementCreate,
    ProgramRequirementUpdate,
    RequirementProgressUpdate,
    TrainingProgramCreate,
    TrainingProgramUpdate,
    TrainingRequirementEnhancedCreate,
)
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.email_service import EmailService, wrap_email_body
from app.services.email_theme import ACCENT_GREEN, ACCENT_RED
from app.services.notifications_service import NotificationsService
from app.services.program_requirement_deadlines import (
    long_date,
    notify_completed_requirements,
)
from app.services.shift_evaluation_rules import EVALUATION_REQUIREMENT_TARGETS
from app.services.shift_evaluation_template_service import INACTIVE_FORM_MESSAGE
from app.services.training_compliance import (
    RequirementEvaluation,
    evaluate_member_requirement_detail,
    get_org_month_rules,
    load_credited_shift_dates,
    load_evaluation_credits,
    load_graded_records,
    load_held_sessions,
    load_knowledge_test_attempts,
    load_tier_exemptions,
    member_join_date,
    recency_cutoff,
)
from app.services.training_waiver_service import (
    adjust_required,
    fetch_org_waivers,
    fetch_user_waivers,
    get_rolling_period_months,
)
from app.utils.checklist import (
    checklist_progress,
    normalize_checklist_items,
    prune_done_ids,
    to_storage,
)
from app.utils.hours import meets_recorded_hours
from app.utils.json_ids import json_array_contains, normalize_id_list
from app.utils.model_updates import apply_updates
from app.utils.org_locks import PROGRAM_ENROLLMENT, lock_organization_scope
from app.utils.org_scoping import assert_all_in_org
from app.utils.org_timezone import (
    local_date,
    resolve_org_today,
    resolve_scheduling_timezone,
    today_in,
)
from app.utils.phase_prerequisites import find_cycle
from app.utils.sql_results import rows_affected

# progress_notes keys written only through officer-gated paths: checklist
# sign-off state and knowledge-test scoring. A member editing their own notes
# must not be able to replace (wipe) or forge these — see the merge in
# update_requirement_progress.
OFFICER_PROGRESS_NOTE_KEYS = (
    "checklist_done",
    "checklist_claimed",
    "test_attempts",
    "latest_score",
    "passing_score",
    "passed",
)


# Program enrollments whose linked rows follow the compliance result. A
# completed, withdrawn, failed or expired enrollment keeps the progress it
# finished with: re-reading it live would reopen a program finished last year
# the day an annual requirement's window rolled over.
_LIVE_ENROLLMENT_STATUSES = (EnrollmentStatus.ACTIVE, EnrollmentStatus.ON_HOLD)

# Enrollments an officer may mark complete by hand (complete_enrollment_manually).
# Wider than the rollup's ACTIVE-only rule on purpose; see that method.
MANUALLY_COMPLETABLE_STATUSES = (EnrollmentStatus.ACTIVE, EnrollmentStatus.ON_HOLD)

# Recorded on enrollments still in progress when their program is deactivated,
# whether in place of a delete or from the edit form (see
# _withdraw_in_progress_enrollments).
PROGRAM_DEACTIVATED_WITHDRAWAL_REASON = (
    "Withdrawn automatically: the pipeline was deactivated."
)


#: Carried by a copy, an export and an import of a program.
_RECERT_FIELDS = (
    "recert_enabled",
    "recert_interval_months",
    "recert_anchor_month",
    "recert_anchor_day",
)

#: What a requirement needs to be graded, beyond the fields the export names
#: one by one. Linked course and skill ids are left out: they are this
#: department's, and would point at nothing in the one importing the file.
_PORTABLE_REQUIREMENT_FIELDS = (
    "required_shifts",
    "required_calls",
    "required_call_types",
    "required_transports",
    "required_refusals",
    "evaluation_excludes_lowest_rating",
    "checklist_items",
    "recency_days",
    "allows_external_credit",
)


def link_counts_toward_completion(link: Any) -> bool:
    """Whether one program↔requirement link counts toward completion.

    The in-memory projection of ``get_required_requirement_ids`` — required,
    and the requirement active — for callers that already hold the links with
    their requirements loaded (the program detail's "required" total). Keep
    the two in step.
    """
    requirement = getattr(link, "requirement", None)
    return (
        getattr(link, "is_required", False) is True
        and requirement is not None
        and getattr(requirement, "active", None) is True
    )


def prerequisite_refusal(missing_names: Sequence[str]) -> str:
    """The refusal for a member missing these prerequisite pipelines — the
    one wording every enrollment path and the eligibility picker give."""
    return f"Must first complete: {', '.join(missing_names)}"


def _evaluation_requirement_target(requirement: Any) -> Optional[float]:
    """The numeric target of a shift-evaluation requirement, else None."""
    requirement_type = getattr(requirement, "requirement_type", None)
    if requirement_type not in EVALUATION_REQUIREMENT_TARGETS:
        return None
    column = EVALUATION_REQUIREMENT_TARGETS[requirement_type]
    return getattr(requirement, column, None) or None


def _counts_as_prerequisite(program_active: Optional[bool]) -> bool:
    """Whether a prerequisite program with this ``active`` value is enforced.

    ``IS TRUE`` like the program lists: a NULL flag hides a program from every
    list, so it cannot be something a member is told to complete first.
    """
    return program_active is True


LINKED_PROGRESS_REFUSAL = (
    "This requirement is the department's own and reads the member's "
    "compliance record, as the compliance screens do. Record the training "
    "instead, or waive it for this program."
)


def compliance_projection(
    ev: RequirementEvaluation,
) -> Tuple[RequirementProgressStatus, float, float]:
    """A compliance evaluation as program progress: (status, value, percent).

    The one mapping from what the compliance grader decided to what a
    program's progress row shows (W26-1, CLAUDE.md pitfall 29). A counted
    requirement carries its count ("4 of 6 hours" is 4 and 67%); a status
    requirement (certification, skills, test) is all or nothing. Only a met
    requirement is complete; a lapsed one is worth nothing, as on My Training.

    One departure from the grader: an hours requirement it passed on the
    quarter-hour figure shown is not complete here until the recorded total
    reaches the target. Completing a program acts (an EVOC program certifies
    a driver), so it needs the full hours (owner decision, 2026-12-13). An
    excused requirement owes nothing and stays complete.
    """
    met = ev.status == TrainingStatus.COMPLETED.value
    required = ev.progress_required
    current = ev.progress_current
    if (
        met
        and ev.progress_unit == "hours"
        and not ev.excused
        and required
        and current is not None
        and not meets_recorded_hours(current, required)
    ):
        met = False
    if required and required > 0 and current is not None:
        value = float(current)
        if met:
            pct = 100.0
        elif ev.status == "expired":
            pct = 0.0
        else:
            pct = min(100.0, value / float(required) * 100)
    elif ev.progress_unit and current is not None:
        # A counted requirement whose target leave prorated to nothing: it is
        # met, and the hours the member did record are still theirs. Falling
        # through to the all-or-nothing value printed "1 hour" for four
        # hours logged, and for none.
        value = float(current)
        pct = 100.0 if met else 0.0
    else:
        value = 1.0 if met else 0.0
        pct = 100.0 if met else 0.0
    if met:
        return RequirementProgressStatus.COMPLETED, value, pct
    if pct > 0 or ev.status == TrainingStatus.IN_PROGRESS.value:
        return RequirementProgressStatus.IN_PROGRESS, value, pct
    return RequirementProgressStatus.NOT_STARTED, value, pct


@dataclass
class ProgramImportResult:
    """Outcome of ``import_program_from_json``.

    ``program`` is None on a dry run, which stages and discards the import.
    """

    summary: Dict[str, Any]
    program: Optional[TrainingProgram] = None


def _link_customization(source: Any) -> Dict[str, Any]:
    """The per-program settings a create or build payload carries for a link.

    Read with ``getattr`` so a caller passing an older payload shape (the
    sample templates, a stub in a test) simply sets none of them.
    """
    return {
        field: getattr(source, field, None)
        for field in (
            "program_specific_description",
            "custom_deadline_days",
            "notification_message",
        )
    }


def _status_value(status: Any) -> Optional[str]:
    """A progress status as its stored string, whether enum or plain text."""
    value = getattr(status, "value", status)
    return None if value is None else str(value)


class TrainingProgramService:
    """Service for training program management"""

    # Statuses an automatic recert reset may act on. ACTIVE/COMPLETED/EXPIRED are
    # members still holding (or renewing) the certification; WITHDRAWN and FAILED
    # left or washed out, and ON_HOLD is deliberately paused — auto-resetting any
    # of those would silently resurrect them, so the sweep skips them. (A manual
    # officer reset is not bound by this — it's an explicit choice.)
    _RECERTABLE_STATUSES = (
        EnrollmentStatus.ACTIVE,
        EnrollmentStatus.COMPLETED,
        EnrollmentStatus.EXPIRED,
    )

    def __init__(self, db: AsyncSession):
        self.db = db

    # ==================== Notification Helpers ====================

    async def _notify_enrollment(
        self,
        enrollment: ProgramEnrollment,
        program: TrainingProgram,
        user: User,
        organization_id: UUID | str,
    ) -> None:
        """Send enrollment notification to the member."""
        notif_service = NotificationsService(self.db)

        # Notify the member
        await notif_service.log_notification(
            organization_id=organization_id,
            log_data={
                "recipient_id": str(user.id),
                "channel": NotificationChannel.IN_APP,
                "subject": f"Enrolled in Training Program: {program.name}",
                "message": (
                    f"You have been enrolled in the {program.name} training program. "
                    f"{'Target completion: ' + long_date(enrollment.target_completion_date) if enrollment.target_completion_date else 'Check your training dashboard for details.'}"
                ),
                "category": NotificationCategory.TRAINING,
                "action_url": f"/training/my-progress/{enrollment.id}",
                "delivered": True,
                "sent_at": datetime.now(timezone.utc),
            },
        )

    async def _notify_phase_advancement(
        self,
        enrollment: ProgramEnrollment,
        program: TrainingProgram,
        user: User,
        new_phase_name: str,
        organization_id: UUID,
    ) -> None:
        """Send phase advancement notification."""
        notif_service = NotificationsService(self.db)

        await notif_service.log_notification(
            organization_id=organization_id,
            log_data={
                "recipient_id": str(user.id),
                "channel": NotificationChannel.IN_APP,
                "subject": f"Phase Advanced: {program.name}",
                "message": f"Congratulations! You have advanced to {new_phase_name} in {program.name}.",
                "category": NotificationCategory.TRAINING,
                "action_url": f"/training/my-progress/{enrollment.id}",
                "delivered": True,
                "sent_at": datetime.now(timezone.utc),
            },
        )

    async def _email_member_program_notice(
        self,
        user: User,
        organization_id: UUID | str,
        *,
        subject: str,
        message: str,
        action_path: str,
        chip: str,
        template_type: str,
        accent: str = "",
    ) -> None:
        """Email a program notice the member must not miss.

        Sent beside the in-app notice, never instead of it (Pitfall #18). A
        mail failure is logged and swallowed: the change it reports has
        already been committed.
        """
        try:
            if not user.email or user.status not in ACTIVE_ACCOUNT_STATUSES:
                return
            org = (
                await self.db.execute(
                    select(Organization).where(Organization.id == str(organization_id))
                )
            ).scalar_one_or_none()
            if org is None or not member_receives_email(
                user.notification_preferences,
                EmailKind.TRAINING_REMINDERS,
                department_required_kinds(org),
            ):
                return
            url = f"{settings.FRONTEND_URL.rstrip('/')}{action_path}"
            greeting = user.preferred_name or user.first_name or user.display_name
            await EmailService(org).send_email(
                to_emails=[user.email],
                subject=subject,
                html_body=wrap_email_body(
                    org,
                    subject,
                    f"<p>Hello {html.escape(greeting or '')},</p>"
                    f"<p>{html.escape(message)}</p>"
                    f'<p><a href="{html.escape(url, quote=True)}">'
                    "Open your training progress</a></p>",
                    header_color=accent,
                    chip=chip,
                ),
                text_body=(
                    f"Hello {greeting or ''},\n\n{message}\n\n"
                    f"Open your training progress: {url}"
                ),
                db=self.db,
                template_type=template_type,
            )
        except Exception as e:
            logger.error(
                "Program notice email failed for user {} ({}): {}",
                user.id,
                template_type,
                e,
            )

    async def _notify_program_completion(
        self,
        enrollment: ProgramEnrollment,
        program: TrainingProgram,
        user: User,
        organization_id: UUID,
    ) -> None:
        """Send program completion notification."""
        notif_service = NotificationsService(self.db)
        subject = f"Program Completed: {program.name}"
        message = (
            f"Congratulations! You have completed the {program.name} training program."
        )
        action_path = f"/training/my-progress/{enrollment.id}"

        await notif_service.log_notification(
            organization_id=organization_id,
            log_data={
                "recipient_id": str(user.id),
                "channel": NotificationChannel.IN_APP,
                "subject": subject,
                "message": message,
                "category": NotificationCategory.TRAINING,
                "action_url": action_path,
                "delivered": True,
                "sent_at": datetime.now(timezone.utc),
            },
        )
        await self._email_member_program_notice(
            user,
            organization_id,
            subject=subject,
            message=message,
            action_path=action_path,
            chip="Program completed",
            template_type="training_program_completed",
            accent=ACCENT_GREEN,
        )

    async def _notify_enrollment_expired(
        self,
        enrollment: ProgramEnrollment,
        program: TrainingProgram,
    ) -> None:
        """Tell the member their program deadline passed, and tell the training
        officers so someone can extend it, reopen it, or close it out. An
        expiry nobody is told about is just the record going quiet."""
        from app.services.struggling_member_service import StrugglingMemberService

        organization_id = enrollment.organization_id
        notif_service = NotificationsService(self.db)

        user_result = await self.db.execute(
            select(User).where(User.id == str(enrollment.user_id))
        )
        user = user_result.scalar_one_or_none()

        deadline = getattr(enrollment, "target_completion_date", None)
        progress = round(enrollment.progress_percentage or 0)

        if user:
            subject = f"Training deadline passed: {program.name}"
            message = (
                f"The deadline for {program.name} "
                f"{'was ' + long_date(deadline) if deadline else 'has passed'} and "
                f"you finished {progress}% of it. Your progress is saved — "
                f"talk to a training officer about getting more time."
            )
            action_path = f"/training/my-progress/{enrollment.id}"
            await notif_service.log_notification(
                organization_id=organization_id,
                log_data={
                    "recipient_id": str(user.id),
                    "channel": NotificationChannel.IN_APP,
                    "subject": subject,
                    "message": message,
                    "category": NotificationCategory.TRAINING,
                    "action_url": action_path,
                    "delivered": True,
                    "sent_at": datetime.now(timezone.utc),
                },
            )
            await self._email_member_program_notice(
                user,
                organization_id,
                subject=subject,
                message=message,
                action_path=action_path,
                chip="Deadline passed",
                template_type="training_program_deadline_passed",
                accent=ACCENT_RED,
            )

        member_name = getattr(user, "display_name", None) or "A member"
        officers = await StrugglingMemberService(self.db)._get_training_officers(
            str(organization_id)
        )
        for officer in officers:
            await notif_service.log_notification(
                organization_id=organization_id,
                log_data={
                    "recipient_id": str(officer.id),
                    "channel": NotificationChannel.IN_APP,
                    "subject": f"Enrollment expired: {member_name} - {program.name}",
                    "message": (
                        f"{member_name} passed the {program.name} deadline at "
                        f"{progress}% complete. Reopen the enrollment to grant an "
                        f"extension, or close it out."
                    ),
                    "category": NotificationCategory.TRAINING,
                    "action_url": f"/training/programs/{program.id}?tab=enrollments",
                    "delivered": True,
                    "sent_at": datetime.now(timezone.utc),
                },
            )

    async def _notify_recert_reset(
        self,
        enrollment: ProgramEnrollment,
        program: TrainingProgram,
    ) -> None:
        """Tell the member their progress was reset: for a new recertification
        cycle, or, on a program without recertification, because an officer
        started it over. Best-effort — callers wrap this so a notification
        failure never breaks the reset itself."""
        organization_id = enrollment.organization_id
        user_result = await self.db.execute(
            select(User).where(User.id == str(enrollment.user_id))
        )
        user = user_result.scalar_one_or_none()
        if not user:
            return

        notif_service = NotificationsService(self.db)
        deadline = getattr(enrollment, "next_recert_reset_at", None)
        deadline_clause = (
            f" Complete the requirements before {long_date(deadline)}."
            if deadline
            else ""
        )
        if program.recert_enabled:
            subject = f"Recertification cycle started: {program.name}"
            message = (
                f"A new recertification cycle for {program.name} has begun and "
                f"your progress has been reset for it.{deadline_clause}"
            )
        else:
            subject = f"Program started over: {program.name}"
            message = (
                f"An officer started {program.name} over for you and your "
                "progress has been reset."
            )
        action_path = f"/training/my-progress/{enrollment.id}"
        await notif_service.log_notification(
            organization_id=organization_id,
            log_data={
                "recipient_id": str(user.id),
                "channel": NotificationChannel.IN_APP,
                "subject": subject,
                "message": message,
                "category": NotificationCategory.TRAINING,
                "action_url": action_path,
                "delivered": True,
                "sent_at": datetime.now(timezone.utc),
            },
        )
        await self._email_member_program_notice(
            user,
            organization_id,
            subject=subject,
            message=message,
            action_path=action_path,
            chip="Recertification",
            template_type="training_program_recert_reset",
        )

    async def _safe_notify_recert_reset(
        self,
        enrollment: ProgramEnrollment,
        program: Optional[TrainingProgram],
    ) -> None:
        """Send the recert-reset notification, swallowing any failure (the reset
        is already committed and must not be undone by a notification error)."""
        if program is None:
            return
        try:
            await self._notify_recert_reset(enrollment, program)
        except Exception as e:
            logger.error(f"Failed to send recert-reset notification: {e}")

    async def _handle_evoc_completion(
        self,
        program: TrainingProgram,
        enrollment: ProgramEnrollment,
        completion_credit_id: Optional[str] = None,
    ) -> None:
        """When a training program linked to an EVOC level completes,
        auto-add the member as an operator on qualifying apparatus."""
        from app.models.apparatus import EvocLevel
        from app.services.evoc_level_service import EvocLevelService

        evoc_result = await self.db.execute(
            select(EvocLevel).where(
                EvocLevel.training_program_id == str(program.id),
                EvocLevel.organization_id == str(program.organization_id),
                EvocLevel.is_active.is_(True),
            )
        )
        # Nothing stops two levels naming the same program; it certifies both.
        evoc_service = EvocLevelService(self.db)
        for evoc_level in evoc_result.scalars().all():
            new_operators = await evoc_service.auto_add_operators_for_evoc_completion(
                user_id=str(enrollment.user_id),
                evoc_level_id=str(evoc_level.id),
                organization_id=str(program.organization_id),
                completion_credit_id=completion_credit_id,
            )
            if new_operators:
                logger.info(
                    "Auto-added {} operator record(s) for user {} after EVOC "
                    "level {} completion",
                    len(new_operators),
                    enrollment.user_id,
                    evoc_level.level_number,
                )

    async def _claim_completion(
        self,
        enrollment_id: UUID | str,
        from_statuses: Sequence[EnrollmentStatus],
        completion_reason: Optional[str] = None,
    ) -> bool:
        """Move an enrollment to COMPLETED if it is still in one of
        ``from_statuses``; True when this call made the change.

        ``completion_reason`` is an officer's reason for a manual completion,
        written by the same conditional UPDATE so that a call which loses the
        race cannot put its reason on someone else's completion. None for an
        automatic completion, which stores NULL.

        A compare-and-set rather than a read then a write: the status check is
        in the UPDATE's own WHERE clause, which InnoDB evaluates against the
        latest committed row, so two completions racing each other — the
        rollup and an officer, or two officers — cannot both succeed, and the
        completion side effects (``_after_enrollment_completed``) are fired
        only by the caller that got True. Does not commit.
        """
        now = datetime.now(timezone.utc)
        claimed = await self.db.execute(
            update(ProgramEnrollment)
            .where(
                ProgramEnrollment.id == str(enrollment_id),
                ProgramEnrollment.status.in_(tuple(from_statuses)),
            )
            .values(
                status=EnrollmentStatus.COMPLETED,
                completed_at=now,
                completion_reason=completion_reason,
                updated_at=now,
            )
            .execution_options(synchronize_session=False)
        )
        return rows_affected(claimed) == 1

    async def _after_enrollment_completed(
        self,
        enrollment: ProgramEnrollment,
        completion_credit_id: Optional[str] = None,
        completed_by: Optional[Any] = None,
    ) -> None:
        """Everything that follows an enrollment becoming COMPLETED.

        The single list of completion side effects, shared by the automatic
        rollup (``_recalculate_enrollment_progress``) and an officer's manual
        completion (``complete_enrollment_manually``) so the two cannot drift
        (pitfall #29): the member's completion notice, the EVOC operator
        grant for a program linked to an EVOC level, then their clearance to
        staff for a program that ends "still in training". ``completed_by`` is
        the officer, when one marked it complete by hand. Call it only after the
        ``_claim_completion`` that returned True has been committed.

        Best-effort: the completion is already committed, and a notification
        failure must not turn it into an error for the caller.
        """
        try:
            await self.db.refresh(enrollment)
            program_result = await self.db.execute(
                select(TrainingProgram).where(
                    TrainingProgram.id == str(enrollment.program_id)
                )
            )
            program = program_result.scalar_one_or_none()
            user_result = await self.db.execute(
                select(User).where(User.id == str(enrollment.user_id))
            )
            user = user_result.scalar_one_or_none()
            if program and user:
                await self._notify_program_completion(
                    enrollment, program, user, UUID(str(program.organization_id))
                )

                # Auto-add as operator on matching apparatus when
                # an EVOC training program completes
                await self._handle_evoc_completion(
                    program, enrollment, completion_credit_id
                )
        except Exception as e:
            logger.error(f"Failed to send program completion notification: {e}")
        await self._release_training_seats(
            enrollment.program_id, [enrollment.user_id], enrollment.organization_id
        )
        await self.db.refresh(enrollment)
        # Imported here: clearance reads the scheduling side, which reads
        # training programs.
        from app.services.clearance_training import clear_on_completion

        await clear_on_completion(
            self.db,
            enrollment.organization_id,
            enrollment.user_id,
            enrollment.program_id,
            enrollment.id,
            completed_by,
        )
        await self.db.refresh(enrollment)

    async def _program_seat_holders(self, program_id: UUID | str) -> List[str]:
        """The members a program's active enrollments put in training seats.
        ``program_id`` must come from an org-scoped read of the program."""
        rows = await self.db.execute(
            select(ProgramEnrollment.user_id).where(
                ProgramEnrollment.program_id == str(program_id),
                ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
            )
        )
        return [str(user_id) for user_id in rows.scalars().all()]

    async def _release_training_seats(
        self,
        program_id: Any,
        user_ids: Sequence[Any],
        organization_id: Any,
        program: Optional[Tuple[Optional[str], str]] = None,
    ) -> None:
        """Take members off the future training seats a program put them in
        (SCH2-70), after the enrollment change that ended it has committed.

        ``program`` is its (target position, name) as they were, for a program
        that has been deleted or edited. Best-effort: the change is saved, and a failure here must not
        be answered as that change failing. A failure rolls the session back,
        so the caller refreshes what it still holds.
        """
        # Imported here: the scheduling service reads training programs.
        from app.services.scheduling_service import SchedulingService

        ids = [str(user_id) for user_id in user_ids]
        org_id = str(organization_id)
        try:
            if program is None:
                row = (
                    await self.db.execute(
                        select(
                            TrainingProgram.target_position, TrainingProgram.name
                        ).where(
                            TrainingProgram.id == str(program_id),
                            TrainingProgram.organization_id == org_id,
                        )
                    )
                ).first()
                if row is None:
                    return
                program = (row.target_position, row.name)
            for user_id in ids:
                await SchedulingService(self.db).release_training_seats(
                    org_id, user_id, program[0], program[1]
                )
        except Exception as e:
            await self.db.rollback()
            logger.error(
                "Could not release training seats for program {}: {}", program_id, e
            )

    # ==================== Training Requirement Methods ====================

    async def _validate_required_skills(
        self, skill_ids: Optional[List[str]], organization_id: UUID | str
    ) -> Optional[str]:
        """Verify every skill id on a SKILLS_EVALUATION requirement is the
        caller's own skill evaluation (XC-1).

        ``required_skills`` holds SkillEvaluation ids that shift completion
        matches checkoffs against; a foreign id can never be satisfied, so the
        requirement would sit unmeetable. Returns the message instead of
        raising, to match this service's ``(result, error)`` convention.
        """
        try:
            await assert_all_in_org(
                self.db,
                SkillEvaluation,
                skill_ids,
                organization_id,
                label="required skill",
            )
        except ValueError as exc:
            return str(exc)
        return None

    async def _validate_evaluation_template(
        self,
        template_id: Any,
        organization_id: UUID | str,
        current: Any = None,
    ) -> Optional[str]:
        """Refuse an evaluation template that is not this department's, or
        one deactivated (unless it is the program's form already).

        None is "no form" and always allowed. The message does not say whether
        the id exists elsewhere, so it is no cross-tenant oracle (XC-1).
        """
        if template_id is None:
            return None
        is_active = (
            await self.db.execute(
                select(ShiftEvaluationTemplate.is_active).where(
                    ShiftEvaluationTemplate.id == str(template_id),
                    ShiftEvaluationTemplate.organization_id == str(organization_id),
                )
            )
        ).scalar_one_or_none()
        if is_active is None:
            return "Invalid shift evaluation template"
        if not is_active and str(template_id) != str(current or ""):
            return INACTIVE_FORM_MESSAGE
        return None

    async def _validate_target_roles(
        self, role_ids: Optional[List[Any]], organization_id: UUID | str
    ) -> Optional[str]:
        """Verify every position id in a program's ``target_roles`` is the
        caller's own (XC-1). The schema accepts only UUIDs, so these are
        position ids. Returns the message instead of raising."""
        try:
            await assert_all_in_org(
                self.db,
                Position,
                normalize_id_list(role_ids),
                organization_id,
                label="target position",
            )
        except ValueError as exc:
            return str(exc)
        return None

    async def _validate_prerequisite_programs(
        self,
        prerequisite_ids: Optional[List[Any]],
        organization_id: UUID | str,
        program_id: UUID | str | None = None,
    ) -> Tuple[List[str], Optional[str]]:
        """Settle a program's ``prerequisite_program_ids`` before it is stored.

        Returns the de-duplicated id list and an error message (or None). The
        ids are client-supplied, so each must name a program in the caller's
        org (XC-1). A program may not require itself, and — on an existing
        program — may not require one that already requires it, directly or
        through a chain: a cycle makes every program on it impossible to
        enroll in, because nobody can complete the first one.
        """
        ids = normalize_id_list(prerequisite_ids)
        if not ids:
            return [], None
        if program_id is not None and str(program_id) in ids:
            return [], "A program cannot be its own prerequisite"
        try:
            await assert_all_in_org(
                self.db,
                TrainingProgram,
                ids,
                organization_id,
                label="prerequisite program",
            )
        except ValueError as exc:
            return [], str(exc)
        if program_id is None:
            # A program not yet created cannot be anyone's prerequisite, so
            # no cycle can pass through it.
            return ids, None

        # One query for the org's whole prerequisite graph; a department has
        # tens of programs, not thousands.
        rows = await self.db.execute(
            select(
                TrainingProgram.id,
                TrainingProgram.name,
                TrainingProgram.prerequisite_program_ids,
            ).where(TrainingProgram.organization_id == str(organization_id))
        )
        graph: Dict[str, List[str]] = {}
        names: Dict[str, str] = {}
        for row_id, row_name, row_prereqs in rows.all():
            graph[str(row_id)] = normalize_id_list(row_prereqs)
            names[str(row_id)] = row_name
        target = str(program_id)
        graph[target] = ids

        for start in ids:
            seen: set = set()
            stack = [start]
            while stack:
                current = stack.pop()
                if current == target:
                    return [], (
                        f"{names.get(start, 'A selected program')} already "
                        "requires this program, directly or through its own "
                        "prerequisites, so it cannot also be a prerequisite of it"
                    )
                if current in seen:
                    continue
                seen.add(current)
                stack.extend(graph.get(current, []))
        return ids, None

    async def attach_prerequisite_summaries(
        self, programs: List[TrainingProgram], organization_id: UUID | str
    ) -> None:
        """Stamp ``prerequisite_programs`` (id + name) on each program.

        One org-scoped query for the whole list rather than one per program.
        An id whose program has since been deleted is left out.
        """
        wanted = {
            str(pid)
            for program in programs
            for pid in (program.prerequisite_program_ids or [])
        }
        found: Dict[str, Tuple[str, bool]] = {}
        if wanted:
            rows = await self.db.execute(
                select(
                    TrainingProgram.id, TrainingProgram.name, TrainingProgram.active
                ).where(
                    TrainingProgram.id.in_(wanted),
                    TrainingProgram.organization_id == str(organization_id),
                )
            )
            found = {
                str(row_id): (row_name, _counts_as_prerequisite(row_active))
                for row_id, row_name, row_active in rows.all()
            }
        for program in programs:
            # An inactive prerequisite is listed, flagged, rather than hidden:
            # it is still stored and applies again the day it is reactivated.
            program.prerequisite_programs = [
                {
                    "id": str(pid),
                    "name": found[str(pid)][0],
                    "active": found[str(pid)][1],
                }
                for pid in (program.prerequisite_program_ids or [])
                if str(pid) in found
            ]

    async def _validate_required_courses(
        self, course_ids: Optional[List[str]], organization_id: UUID | str
    ) -> Optional[str]:
        """Verify every course id a client linked to a requirement belongs to the
        caller's org, returning an error message if not.

        ``required_courses`` is a JSON array of client-supplied catalog ids, so
        nothing about the write itself constrains them to the caller's tenant.
        Storing an out-of-org id would persist a dangling cross-tenant reference
        that the compliance evaluator then matches records against — so the ids
        are checked before they are stored (XC-1).

        Returns the message instead of raising, to match this service's
        ``(result, error)`` convention.
        """
        try:
            await assert_all_in_org(
                self.db,
                TrainingCourse,
                course_ids,
                organization_id,
                label="linked course",
            )
        except ValueError as exc:
            return str(exc)
        return None

    @staticmethod
    def _build_requirement_groups(payload: Any) -> List[Tuple[str, List[Any]]]:
        """Every (label, requirements) group in a build payload — each phase, plus
        the program-level group a flexible program uses instead of phases."""
        groups: List[Tuple[str, List[Any]]] = [
            (f"Phase {phase_input.phase_number}", list(phase_input.requirements))
            for phase_input in payload.phases
        ]
        program_level = list(getattr(payload, "requirements", None) or [])
        if program_level:
            groups.append(("The program", program_level))
        return groups

    async def _validate_linked_requirements(
        self, payload: Any, organization_id: UUID | str
    ) -> Optional[str]:
        """Verify the existing requirements a build payload links are usable.

        Two checks, both before anything is written: the ids belong to the
        caller's org (XC-1 — a client-supplied FK), and no phase links the same
        requirement twice, which would otherwise produce duplicate links and a
        member counted against the same item twice in one phase. The same
        requirement in *different* phases is allowed, matching
        ``add_requirement_to_program``.

        Returns the message instead of raising, to match this service's
        ``(result, error)`` convention.
        """
        linked_ids: List[str] = []
        for label, requirements in self._build_requirement_groups(payload):
            seen_in_group: set[str] = set()
            for req_input in requirements:
                req_id = getattr(req_input, "requirement_id", None)
                if not req_id:
                    continue
                req_id = str(req_id)
                if req_id in seen_in_group:
                    return f"{label} links the same requirement more than once"
                seen_in_group.add(req_id)
                linked_ids.append(req_id)

        if not linked_ids:
            return None

        try:
            await assert_all_in_org(
                self.db,
                TrainingRequirement,
                linked_ids,
                organization_id,
                label="linked requirement",
            )
        except ValueError as exc:
            return str(exc)
        return None

    async def create_training_requirement(
        self,
        requirement_data: TrainingRequirementEnhancedCreate,
        organization_id: UUID | str,
        created_by: UUID | str,
    ) -> Tuple[Optional[TrainingRequirement], Optional[str]]:
        """
        Create a new training requirement

        Returns: (requirement, error_message)
        """
        # Validate requirement type
        try:
            req_type = RequirementType(requirement_data.requirement_type)
        except ValueError:
            return (
                None,
                f"Invalid requirement type: {requirement_data.requirement_type}",
            )

        # Validate source
        try:
            source = RequirementSource(requirement_data.source)
        except ValueError:
            return None, f"Invalid source: {requirement_data.source}"

        course_error = await self._validate_required_courses(
            requirement_data.required_courses, organization_id
        )
        if course_error:
            return None, course_error
        skill_error = await self._validate_required_skills(
            requirement_data.required_skills, organization_id
        )
        if skill_error:
            return None, skill_error

        # Create requirement
        requirement = TrainingRequirement(
            organization_id=organization_id,
            name=requirement_data.name,
            description=requirement_data.description,
            requirement_type=req_type,
            source=source,
            registry_name=requirement_data.registry_name,
            registry_code=requirement_data.registry_code,
            is_editable=requirement_data.is_editable,
            allows_external_credit=getattr(
                requirement_data, "allows_external_credit", False
            ),
            training_type=requirement_data.training_type,
            required_hours=requirement_data.required_hours,
            required_courses=requirement_data.required_courses,
            required_shifts=requirement_data.required_shifts,
            required_calls=requirement_data.required_calls,
            required_transports=getattr(requirement_data, "required_transports", None),
            required_refusals=getattr(requirement_data, "required_refusals", None),
            evaluation_excludes_lowest_rating=bool(
                getattr(requirement_data, "evaluation_excludes_lowest_rating", False)
            ),
            required_call_types=requirement_data.required_call_types,
            required_skills=requirement_data.required_skills,
            checklist_items=to_storage(requirement_data.checklist_items),
            passing_score=getattr(requirement_data, "passing_score", None),
            max_attempts=getattr(requirement_data, "max_attempts", None),
            recency_days=getattr(requirement_data, "recency_days", None),
            frequency=requirement_data.frequency,
            time_limit_days=requirement_data.time_limit_days,
            applies_to_all=requirement_data.applies_to_all,
            required_positions=requirement_data.required_positions,
            required_roles=requirement_data.required_roles,
            created_by=created_by,
        )

        self.db.add(requirement)
        await self.db.commit()
        await self.db.refresh(requirement)

        return requirement, None

    async def get_requirements(
        self,
        organization_id: UUID | str,
        source: Optional[str] = None,
        registry_name: Optional[str] = None,
        requirement_type: Optional[str] = None,
        position: Optional[str] = None,
    ) -> List[TrainingRequirement]:
        """
        Get training requirements with optional filters
        """
        query = select(TrainingRequirement).where(
            TrainingRequirement.organization_id == organization_id,
            TrainingRequirement.active.is_(True),
        )

        if source:
            query = query.where(TrainingRequirement.source == source)
        if registry_name:
            query = query.where(TrainingRequirement.registry_name == registry_name)
        if requirement_type:
            query = query.where(
                TrainingRequirement.requirement_type == requirement_type
            )
        if position:
            query = query.where(
                json_array_contains(TrainingRequirement.required_positions, position)
            )

        result = await self.db.execute(query.order_by(TrainingRequirement.name))
        return list(result.scalars().all())

    async def update_training_requirement(
        self,
        requirement_id: UUID,
        organization_id: UUID | str,
        updates: Dict[str, Any],
    ) -> Tuple[Optional[TrainingRequirement], Optional[str]]:
        """
        Update a training requirement
        Only editable requirements can be modified

        Returns: (requirement, error_message)
        """
        result = await self.db.execute(
            select(TrainingRequirement)
            .where(TrainingRequirement.id == str(requirement_id))
            .where(TrainingRequirement.organization_id == str(organization_id))
        )
        requirement = result.scalar_one_or_none()

        if not requirement:
            return None, "Training requirement not found"

        if not requirement.is_editable:
            return None, "This requirement cannot be edited"

        if "required_courses" in updates:
            course_error = await self._validate_required_courses(
                updates["required_courses"], organization_id
            )
            if course_error:
                return None, course_error
        if "required_skills" in updates:
            skill_error = await self._validate_required_skills(
                updates["required_skills"], organization_id
            )
            if skill_error:
                return None, skill_error

        # Steps arrive as schema objects or legacy strings; store one shape.
        if "checklist_items" in updates:
            updates["checklist_items"] = to_storage(updates["checklist_items"])

        # A changed target changes completion math for enrolled members. For a
        # checklist that means the *set of steps*: adding a ninth step to an
        # eight-step list has to drop everyone tracking it from 100% to 89%.
        target_fields = {
            "required_hours",
            "required_shifts",
            "required_calls",
            "required_transports",
            "required_refusals",
            "required_courses",
            "checklist_items",
        }
        target_changed = any(
            self._target_field_changed(field, getattr(requirement, field, None), value)
            for field, value in updates.items()
            if field in target_fields
        )
        # Deactivating or reactivating changes whether the requirement counts
        # toward pipeline completion (get_required_requirement_ids).
        active_changed = updates.get("active") is not None and (
            updates["active"] is True
        ) != (requirement.active is True)
        # What an evaluation is worth toward this requirement: its type, and
        # whether the lowest rating is left out. A change restates every
        # evaluation's credit, or removes it where evaluations no longer count.
        crediting_changed = any(
            field in updates and updates[field] != getattr(requirement, field)
            for field in ("requirement_type", "evaluation_excludes_lowest_rating")
        )

        # `updates` is built with exclude_unset, so a None here was sent
        # deliberately: the officer cleared the field. That applies to every
        # nullable column, not just the freshness window that used to be the
        # single hand-listed exception.
        apply_updates(requirement, updates)

        requirement.updated_at = datetime.now(timezone.utc)
        await self.db.commit()
        await self.db.refresh(requirement)

        # Re-derive progress-row percentages so enrolled members' progress isn't
        # left stale against the new target.
        if target_changed:
            await self._recompute_progress_for_requirement(requirement)
        if active_changed:
            await self.recalculate_enrollments_for_requirement(
                requirement.id, organization_id
            )
        if crediting_changed:
            # Imported here: the evaluation service imports this module.
            from app.services.shift_evaluation_service import ShiftEvaluationService

            await ShiftEvaluationService(self.db).sync_credit_for_requirement(
                requirement.id, organization_id
            )

        return requirement, None

    # ==================== Training Program Methods ====================

    async def create_training_program(
        self,
        program_data: TrainingProgramCreate,
        organization_id: UUID | str,
        created_by: UUID | str,
    ) -> Tuple[Optional[TrainingProgram], Optional[str]]:
        """
        Create a new training program

        Returns: (program, error_message)
        """
        # Validate structure type
        try:
            structure_type = ProgramStructureType(program_data.structure_type)
        except ValueError:
            return None, f"Invalid structure type: {program_data.structure_type}"

        roles_error = await self._validate_target_roles(
            program_data.target_roles, organization_id
        )
        if roles_error:
            return None, roles_error
        prerequisite_ids, prereq_error = await self._validate_prerequisite_programs(
            program_data.prerequisite_program_ids, organization_id
        )
        if prereq_error:
            return None, prereq_error
        template_error = await self._validate_evaluation_template(
            program_data.shift_evaluation_template_id, organization_id
        )
        if template_error:
            return None, template_error

        # Create program
        program = TrainingProgram(
            organization_id=organization_id,
            name=program_data.name,
            description=program_data.description,
            code=program_data.code,
            target_position=program_data.target_position,
            # JSON column — ids arrive as UUIDs and json.dumps can't write those.
            target_roles=normalize_id_list(program_data.target_roles) or None,
            structure_type=structure_type,
            time_limit_days=program_data.time_limit_days,
            warning_days_before=program_data.warning_days_before,
            reminder_conditions=(
                program_data.reminder_conditions.model_dump(exclude_none=True)
                if program_data.reminder_conditions
                else None
            ),
            is_template=program_data.is_template,
            recert_enabled=program_data.recert_enabled,
            recert_interval_months=program_data.recert_interval_months,
            recert_anchor_month=program_data.recert_anchor_month,
            recert_anchor_day=program_data.recert_anchor_day,
            prerequisite_program_ids=prerequisite_ids or None,
            allows_concurrent_enrollment=program_data.allows_concurrent_enrollment,
            shift_evaluation_template_id=(
                str(program_data.shift_evaluation_template_id)
                if program_data.shift_evaluation_template_id
                else None
            ),
            created_by=created_by,
        )

        self.db.add(program)
        await self.db.commit()
        await self.db.refresh(program)
        await self.attach_prerequisite_summaries([program], organization_id)

        return program, None

    async def build_program(
        self,
        payload: Any,
        organization_id: UUID | str,
        created_by: UUID | str,
        *,
        commit: bool = True,
    ) -> Tuple[Optional[TrainingProgram], Optional[str]]:
        """Create a program and its full structure (phases, requirements,
        milestones) in a single transaction.

        The create-pipeline wizard used to fire one request per entity with no
        rollback, so any failure part-way left an orphaned, half-built program.
        Persisting everything under one commit makes the whole build atomic:
        it either lands complete or not at all. ``commit=False`` leaves it in
        the caller's transaction, for a caller building more than the program.

        Returns: (program, error_message)
        """
        prog = payload.program

        try:
            structure_type = ProgramStructureType(prog.structure_type)
        except ValueError:
            return None, f"Invalid structure type: {prog.structure_type}"

        numbers = [phase.phase_number for phase in payload.phases]
        for number in numbers:
            if numbers.count(number) > 1:
                return None, (
                    f"Two phases are numbered {number}. "
                    "Give each phase its own number."
                )

        # Validate every linked course up front, before anything is added to the
        # session — a rejection part-way through the build would otherwise leave
        # flushed rows behind for this transaction to roll back.
        all_linked_courses = [
            course_id
            for _label, requirements in self._build_requirement_groups(payload)
            for req_input in requirements
            for course_id in (getattr(req_input, "required_courses", None) or [])
        ]
        course_error = await self._validate_required_courses(
            all_linked_courses, organization_id
        )
        if course_error:
            return None, course_error

        # Same for requirements the payload links rather than defines: the ids
        # come from the client, so they must be confirmed in-org before any of
        # them is stored (an unvalidated FK would persist a cross-tenant
        # reference).
        requirement_error = await self._validate_linked_requirements(
            payload, organization_id
        )
        if requirement_error:
            return None, requirement_error
        roles_error = await self._validate_target_roles(
            prog.target_roles, organization_id
        )
        if roles_error:
            return None, roles_error
        prerequisite_ids, prereq_error = await self._validate_prerequisite_programs(
            getattr(prog, "prerequisite_program_ids", None), organization_id
        )
        if prereq_error:
            return None, prereq_error
        build_template_id = getattr(prog, "shift_evaluation_template_id", None)
        template_error = await self._validate_evaluation_template(
            build_template_id, organization_id
        )
        if template_error:
            return None, template_error

        program = TrainingProgram(
            organization_id=organization_id,
            name=prog.name,
            description=prog.description,
            code=prog.code,
            target_position=prog.target_position,
            target_roles=normalize_id_list(prog.target_roles) or None,
            structure_type=structure_type,
            time_limit_days=prog.time_limit_days,
            warning_days_before=prog.warning_days_before,
            reminder_conditions=(
                prog.reminder_conditions.model_dump(exclude_none=True)
                if prog.reminder_conditions
                else None
            ),
            is_template=prog.is_template,
            recert_enabled=getattr(prog, "recert_enabled", False),
            recert_interval_months=getattr(prog, "recert_interval_months", None),
            recert_anchor_month=getattr(prog, "recert_anchor_month", None),
            recert_anchor_day=getattr(prog, "recert_anchor_day", None),
            prerequisite_program_ids=prerequisite_ids or None,
            allows_concurrent_enrollment=getattr(
                prog, "allows_concurrent_enrollment", True
            ),
            shift_evaluation_template_id=(
                str(build_template_id) if build_template_id else None
            ),
            created_by=created_by,
        )
        self.db.add(program)
        await self.db.flush()

        for phase_input in payload.phases:
            phase = ProgramPhase(
                program_id=program.id,
                phase_number=phase_input.phase_number,
                name=phase_input.name,
                description=phase_input.description,
                time_limit_days=phase_input.time_limit_days,
                requires_manual_advancement=phase_input.requires_manual_advancement,
            )
            self.db.add(phase)
            await self.db.flush()

            error = await self._add_built_requirements(
                program_id=program.id,
                phase_id=phase.id,
                requirements=phase_input.requirements,
                organization_id=organization_id,
                created_by=created_by,
            )
            if error:
                return None, error

            for ms_input in phase_input.milestones:
                self.db.add(
                    ProgramMilestone(
                        program_id=program.id,
                        phase_id=phase.id,
                        name=ms_input.name,
                        description=ms_input.description,
                        completion_percentage_threshold=(
                            ms_input.completion_percentage_threshold
                        ),
                        notification_message=ms_input.notification_message,
                    )
                )

        # Program-level requirements and milestones — what a flexible program
        # (no phases) is made of.
        error = await self._add_built_requirements(
            program_id=program.id,
            phase_id=None,
            requirements=list(getattr(payload, "requirements", None) or []),
            organization_id=organization_id,
            created_by=created_by,
        )
        if error:
            return None, error

        for ms_input in getattr(payload, "milestones", None) or []:
            self.db.add(
                ProgramMilestone(
                    program_id=program.id,
                    phase_id=None,
                    name=ms_input.name,
                    description=ms_input.description,
                    completion_percentage_threshold=(
                        ms_input.completion_percentage_threshold
                    ),
                    notification_message=ms_input.notification_message,
                )
            )

        if commit:
            await self.db.commit()
        else:
            await self.db.flush()
        await self.db.refresh(program)
        await self.attach_prerequisite_summaries([program], organization_id)

        return program, None

    async def _add_built_requirements(
        self,
        program_id: Any,
        phase_id: Optional[Any],
        requirements: List[Any],
        organization_id: UUID | str,
        created_by: UUID | str,
    ) -> Optional[str]:
        """Persist one build-payload requirement group under a phase (or under
        the program itself when ``phase_id`` is None). Returns an error message
        on invalid input, or None on success."""
        for idx, req_input in enumerate(requirements):
            # An existing department requirement: link it and move on. It
            # belongs to the department, so the link never owns it.
            if getattr(req_input, "requirement_id", None):
                self.db.add(
                    ProgramRequirement(
                        program_id=program_id,
                        phase_id=phase_id,
                        requirement_id=str(req_input.requirement_id),
                        is_required=req_input.is_required,
                        is_prerequisite=getattr(req_input, "is_prerequisite", False),
                        sort_order=req_input.sort_order or idx,
                        owns_requirement=False,
                        **_link_customization(req_input),
                    )
                )
                continue

            try:
                req_type = RequirementType(req_input.requirement_type)
            except ValueError:
                return f"Invalid requirement type: {req_input.requirement_type}"
            try:
                frequency = RequirementFrequency(req_input.frequency)
            except ValueError:
                return f"Invalid frequency: {req_input.frequency}"

            checklist = to_storage(req_input.checklist_items) or None

            requirement = TrainingRequirement(
                organization_id=organization_id,
                name=req_input.name,
                description=req_input.description,
                requirement_type=req_type,
                source=RequirementSource.DEPARTMENT,
                frequency=frequency,
                required_hours=req_input.required_hours,
                required_shifts=req_input.required_shifts,
                required_calls=req_input.required_calls,
                required_transports=getattr(req_input, "required_transports", None),
                required_refusals=getattr(req_input, "required_refusals", None),
                evaluation_excludes_lowest_rating=bool(
                    getattr(req_input, "evaluation_excludes_lowest_rating", False)
                ),
                required_call_types=getattr(req_input, "required_call_types", None),
                passing_score=req_input.passing_score,
                max_attempts=req_input.max_attempts,
                checklist_items=checklist,
                required_courses=(getattr(req_input, "required_courses", None) or None),
                recency_days=getattr(req_input, "recency_days", None),
                is_editable=True,
                allows_external_credit=getattr(
                    req_input, "allows_external_credit", False
                ),
                applies_to_all=False,
                created_by=created_by,
            )
            self.db.add(requirement)
            await self.db.flush()

            self.db.add(
                ProgramRequirement(
                    program_id=program_id,
                    phase_id=phase_id,
                    requirement_id=requirement.id,
                    is_required=req_input.is_required,
                    is_prerequisite=getattr(req_input, "is_prerequisite", False),
                    sort_order=req_input.sort_order or idx,
                    # The requirement was created just above for this program,
                    # so unlinking it may clean it up.
                    owns_requirement=True,
                    **_link_customization(req_input),
                )
            )
        return None

    async def get_program_by_id(
        self,
        program_id: UUID | str,
        organization_id: UUID | str,
        include_phases: bool = False,
        include_requirements: bool = False,
    ) -> Optional[TrainingProgram]:
        """
        Get a training program by ID with optional eager loading
        """
        query = select(TrainingProgram).where(
            TrainingProgram.id == str(program_id),
            TrainingProgram.organization_id == str(organization_id),
        )

        if include_phases:
            query = query.options(selectinload(TrainingProgram.phases))
        if include_requirements:
            query = query.options(
                selectinload(TrainingProgram.program_requirements).selectinload(
                    ProgramRequirement.requirement
                )
            )

        result = await self.db.execute(query)
        training_program: Optional[TrainingProgram] = result.scalar_one_or_none()
        return training_program

    async def get_programs(
        self,
        organization_id: UUID | str,
        target_position: Optional[str] = None,
        is_template: Optional[bool] = None,
        include_inactive: bool = False,
    ) -> List[TrainingProgram]:
        """
        Get training programs with optional filters. Deactivated programs are
        left out unless *include_inactive*, which the list screen asks for so
        an officer can reactivate one.
        """
        query = select(TrainingProgram).where(
            TrainingProgram.organization_id == organization_id,
        )
        if not include_inactive:
            query = query.where(TrainingProgram.active.is_(True))

        if target_position:
            query = query.where(TrainingProgram.target_position == target_position)
        if is_template is not None:
            query = query.where(TrainingProgram.is_template == is_template)

        result = await self.db.execute(query.order_by(TrainingProgram.name))
        programs = list(result.scalars().all())
        await self._attach_enrolled_counts(programs)
        await self.attach_prerequisite_summaries(programs, organization_id)
        return programs

    async def _attach_enrolled_counts(self, programs: List[TrainingProgram]) -> None:
        """Stamp `enrolled_count` on each programme in the list.

        The programme cards report how many members are on each pipeline. The
        count was never sent, and the card rendered a hardcoded zero — so every
        pipeline read "0 enrolled" however many members were working through
        it. One grouped count for the whole page rather than a query per card.

        Withdrawn enrollments are excluded: the number answers "how many people
        am I running through this", not "how many ever started".
        """
        if not programs:
            return

        counts = await self.db.execute(
            select(
                ProgramEnrollment.program_id,
                func.count(ProgramEnrollment.id),
            )
            .where(
                ProgramEnrollment.program_id.in_([p.id for p in programs]),
                ProgramEnrollment.status != EnrollmentStatus.WITHDRAWN,
            )
            .group_by(ProgramEnrollment.program_id)
        )
        by_program = {str(pid): total for pid, total in counts.all()}
        for program in programs:
            program.enrolled_count = by_program.get(str(program.id), 0)

    # ==================== Program Phase Methods ====================

    async def update_training_program(
        self,
        program_id: UUID,
        organization_id: UUID | str,
        updates: TrainingProgramUpdate,
    ) -> Tuple[Optional[TrainingProgram], Optional[str]]:
        """
        Update a program's own fields (name, description, code, structure, time
        limits, target position/roles, template flag, active). Returns
        (program, error_message).
        """
        program = await self.get_program_by_id(program_id, organization_id)
        if not program:
            return None, "Training program not found"

        data = updates.model_dump(exclude_unset=True)
        if "structure_type" in data and data["structure_type"] is not None:
            try:
                data["structure_type"] = ProgramStructureType(data["structure_type"])
            except ValueError:
                return None, f"Invalid structure type: {data['structure_type']}"

        # Both are JSON columns; model_dump leaves UUIDs as objects, which
        # json.dumps refuses at commit time.
        if data.get("target_roles"):
            roles_error = await self._validate_target_roles(
                data["target_roles"], organization_id
            )
            if roles_error:
                return None, roles_error
            data["target_roles"] = normalize_id_list(data["target_roles"]) or None
        if data.get("reminder_conditions"):
            data["reminder_conditions"] = {
                key: value
                for key, value in data["reminder_conditions"].items()
                if value is not None
            }
        # Present-but-empty (null or []) clears; a fresh list is assigned so
        # the JSON column registers the change (pitfall #12).
        if "prerequisite_program_ids" in data:
            prerequisite_ids, prereq_error = await self._validate_prerequisite_programs(
                data["prerequisite_program_ids"], organization_id, program.id
            )
            if prereq_error:
                return None, prereq_error
            data["prerequisite_program_ids"] = list(prerequisite_ids) or None
        if "shift_evaluation_template_id" in data:
            template_error = await self._validate_evaluation_template(
                data["shift_evaluation_template_id"],
                organization_id,
                current=program.shift_evaluation_template_id,
            )
            if template_error:
                return None, template_error
            if data["shift_evaluation_template_id"] is not None:
                data["shift_evaluation_template_id"] = str(
                    data["shift_evaluation_template_id"]
                )
        # Null would hide the program from every list (they match
        # ``active IS TRUE``) without being a deactivation anyone can undo.
        if "active" in data and data["active"] is None:
            return None, "Choose whether the program is active"
        if (
            "allows_concurrent_enrollment" in data
            and data["allows_concurrent_enrollment"] is None
        ):
            return None, (
                "Choose whether members may be enrolled in other programs at "
                "the same time"
            )

        # Deactivating from the edit form does what deactivating in place of
        # a delete does: nobody can finish a pipeline that has left every
        # list, so its in-progress members are withdrawn. Only a real
        # transition — resending ``active: false`` on an inactive program
        # withdraws nothing new.
        deactivating = data.get("active") is False and program.active is True

        # Before the edit: the seats were given for the target it had then.
        described = (program.target_position, program.name)
        for field, value in data.items():
            setattr(program, field, value)

        seated: List[str] = []
        if deactivating:
            seated = await self._program_seat_holders(program.id)
            await self._withdraw_in_progress_enrollments(program.id)

        await self.db.commit()
        await self._release_training_seats(
            program_id, seated, organization_id, described
        )
        await self.db.refresh(program)
        await self.attach_prerequisite_summaries([program], organization_id)
        return program, None

    async def _withdraw_in_progress_enrollments(self, program_id: UUID | str) -> int:
        """Withdraw a deactivated program's ACTIVE / ON_HOLD enrollments.

        The same fields ``withdraw_enrollment`` sets — status WITHDRAWN, record
        kept — with ``PROGRAM_DEACTIVATED_WITHDRAWAL_REASON``. Completed,
        failed, expired and already-withdrawn enrollments are left alone:
        they are the history the deactivation exists to keep. Reactivating
        the program does not undo this. No commit; returns the count.

        ``program_id`` must come from an org-scoped read of the program.
        """
        result = await self.db.execute(
            update(ProgramEnrollment)
            .where(
                ProgramEnrollment.program_id == str(program_id),
                ProgramEnrollment.status.in_(_LIVE_ENROLLMENT_STATUSES),
            )
            .values(
                status=EnrollmentStatus.WITHDRAWN,
                withdrawn_at=datetime.now(timezone.utc),
                withdrawal_reason=PROGRAM_DEACTIVATED_WITHDRAWAL_REASON,
            )
            .execution_options(synchronize_session=False)
        )
        return int(getattr(result, "rowcount", 0) or 0)

    async def delete_training_program(
        self,
        program_id: UUID,
        organization_id: UUID | str,
    ) -> Tuple[Optional[str], Optional[str]]:
        """
        Delete a program, or deactivate it when members have graduated from it.

        A program with any COMPLETED enrollment is deactivated
        (``active=False``) instead: a delete would erase those graduates'
        enrollments and progress, which are the department's record that they
        finished it. Its structure and every enrollment are kept. Enrollments
        still in progress (ACTIVE / ON_HOLD) are withdrawn the same way
        ``withdraw_enrollment`` withdraws one — status WITHDRAWN, record kept —
        because nobody can finish a pipeline that has left every list, and an
        open enrollment in it would keep raising deadline warnings.

        Otherwise the program is permanently deleted with everything under it —
        phases, requirement links, milestones, enrollments, and enrolled
        members' progress — along with the program-specific requirements it
        owns once they're no longer referenced anywhere. Explicit ordered
        deletes (rather than ORM cascade) keep this deterministic on the async
        session.

        Returns ``("deleted" | "deactivated", None)`` on success and
        ``(None, error_message)`` otherwise.
        """
        program = await self.get_program_by_id(program_id, organization_id)
        if not program:
            return None, "Training program not found"

        pid = str(program_id)
        seated = await self._program_seat_holders(pid)
        described = (program.target_position, program.name)

        graduated = await self.db.execute(
            select(ProgramEnrollment.id)
            .where(
                ProgramEnrollment.program_id == pid,
                ProgramEnrollment.status == EnrollmentStatus.COMPLETED,
            )
            .limit(1)
        )
        if graduated.scalar_one_or_none() is not None:
            program.active = False
            await self._withdraw_in_progress_enrollments(pid)
            await self.db.commit()
            await self._release_training_seats(pid, seated, organization_id)
            return "deactivated", None

        enroll_rows = await self.db.execute(
            select(ProgramEnrollment.id).where(ProgramEnrollment.program_id == pid)
        )
        enrollment_ids = [str(r[0]) for r in enroll_rows.all()]

        link_rows = await self.db.execute(
            select(ProgramRequirement.requirement_id).where(
                ProgramRequirement.program_id == pid,
                ProgramRequirement.owns_requirement.is_(True),
            )
        )
        requirement_ids = [str(r[0]) for r in link_rows.all()]

        if enrollment_ids:
            await self.db.execute(
                delete(RequirementProgress).where(
                    RequirementProgress.enrollment_id.in_(enrollment_ids)
                )
            )
        await self.db.execute(
            delete(ProgramEnrollment).where(ProgramEnrollment.program_id == pid)
        )
        await self.db.execute(
            delete(ProgramMilestone).where(ProgramMilestone.program_id == pid)
        )
        await self.db.execute(
            delete(ProgramRequirement).where(ProgramRequirement.program_id == pid)
        )
        await self.db.execute(
            delete(ProgramPhase).where(ProgramPhase.program_id == pid)
        )

        # Drop program-specific requirements no longer referenced by any program.
        for req_id in set(requirement_ids):
            still_used = await self.db.execute(
                select(ProgramRequirement.id)
                .where(ProgramRequirement.requirement_id == req_id)
                .limit(1)
            )
            if still_used.scalar_one_or_none() is None:
                await self.db.execute(
                    delete(TrainingRequirement).where(TrainingRequirement.id == req_id)
                )

        # A program that listed this one as a prerequisite would otherwise
        # keep a dangling id that no member can ever complete, blocking every
        # future enrollment in it.
        dependents = await self.db.execute(
            select(TrainingProgram).where(
                TrainingProgram.organization_id == str(organization_id),
                TrainingProgram.id != pid,
                json_array_contains(TrainingProgram.prerequisite_program_ids, pid),
            )
        )
        for dependent in dependents.scalars().all():
            dependent.prerequisite_program_ids = [
                str(other)
                for other in (dependent.prerequisite_program_ids or [])
                if str(other) != pid
            ] or None

        await self.db.execute(delete(TrainingProgram).where(TrainingProgram.id == pid))
        await self.db.commit()
        await self._release_training_seats(pid, seated, organization_id, described)
        return "deleted", None

    @staticmethod
    def _target_field_changed(field: str, stored: Any, new: Any) -> bool:
        """Whether an update to a target field changes the completion math.

        For ``checklist_items`` the raw values can't be compared directly:
        normalization injects metadata (``member_can_complete``, visibility
        defaults) into every stored item, so a legacy row lacking those keys
        makes ANY full-array resave look "changed" — and a metadata-only edit
        (toggling who may self-report a step) would recompute and reopen
        progress that nothing about the member's work invalidated. Only the
        set of step ids feeds the completion math, so that is all we compare.
        """
        if field != "checklist_items":
            return bool(stored != new)
        stored_ids = sorted(i["id"] for i in normalize_checklist_items(stored))
        new_ids = sorted(i["id"] for i in normalize_checklist_items(new))
        return stored_ids != new_ids

    async def _recompute_checklist_progress(
        self, requirement: TrainingRequirement
    ) -> None:
        """Re-derive percentages after the *steps* of a checklist changed.

        Only rows that carry a per-step tick record are touched. A row an
        officer marked complete wholesale has no tick set to re-measure, and
        knocking it back to 0% because a ninth step was added would discard a
        sign-off nobody asked to revisit.
        """
        rows_result = await self.db.execute(
            select(RequirementProgress).where(
                RequirementProgress.requirement_id == str(requirement.id)
            )
        )
        affected_enrollment_ids = set()
        for row in rows_result.scalars().all():
            notes = row.progress_notes or {}
            if "checklist_done" not in notes:
                continue
            # Same rule as the numeric branch below: a row an officer marked
            # complete/verified/waived stays satisfied. Re-deriving its status
            # from the tick count would reopen a sign-off (a partially ticked
            # row that was completed wholesale) nobody asked to revisit.
            if row.status in (
                RequirementProgressStatus.COMPLETED,
                RequirementProgressStatus.VERIFIED,
                RequirementProgressStatus.WAIVED,
            ):
                continue

            done = prune_done_ids(requirement.checklist_items, notes["checklist_done"])
            completed, total = checklist_progress(requirement.checklist_items, done)

            updated_notes = copy.deepcopy(notes)
            updated_notes["checklist_done"] = done
            row.progress_notes = updated_notes
            row.progress_value = float(completed)
            row.progress_percentage = (completed / total * 100) if total else 0.0
            row.status = self._checklist_status(completed, total)
            row.completed_at = (
                datetime.now(timezone.utc) if completed and completed == total else None
            )
            affected_enrollment_ids.add(row.enrollment_id)

        if affected_enrollment_ids:
            await self.db.commit()
            for eid in affected_enrollment_ids:
                await self._recalculate_enrollment_progress(UUID(str(eid)))
                await self._maybe_auto_advance_phase(UUID(str(eid)))

    @staticmethod
    def _derived_percentage(progress: "RequirementProgress") -> float:
        """What a progress row is worth from its own recorded work.

        Used when a requirement is pushed back to in-progress: the percentage
        must stop reflecting the satisfied state it just left, but must not
        throw away work the member actually did — a checklist at four of six
        steps should read 67%, not zero.
        """
        requirement = progress.requirement
        # Read defensively: this runs on a status change, and the requirement
        # relationship is not guaranteed to be loaded on every caller's row.
        # Falling back to nothing-earned is the safe direction on a revert — an
        # officer has just said the item is not finished.
        requirement_type = getattr(requirement, "requirement_type", None)
        if requirement is None or requirement_type is None:
            return 0.0

        if requirement_type == RequirementType.CHECKLIST:
            done = (progress.progress_notes or {}).get("checklist_done") or []
            completed, total = checklist_progress(
                getattr(requirement, "checklist_items", None), done
            )
            return (completed / total * 100) if total else 0.0

        target = {
            RequirementType.HOURS: getattr(requirement, "required_hours", None),
            RequirementType.SHIFTS: getattr(requirement, "required_shifts", None),
            RequirementType.CALLS: getattr(requirement, "required_calls", None),
            RequirementType.COURSES: (
                len(requirement.required_courses or [])
                if getattr(requirement, "required_courses", None)
                else None
            ),
        }.get(requirement_type) or _evaluation_requirement_target(requirement)
        if not target:
            # Status-based type (skills evaluation, certification, knowledge
            # test): nothing accrues, so it is worth nothing until marked done.
            return 0.0
        return min(100.0, ((progress.progress_value or 0) / target) * 100)

    @staticmethod
    def _checklist_status(completed: int, total: int) -> "RequirementProgressStatus":
        """Status implied by a checklist's tick count."""
        if total and completed >= total:
            return RequirementProgressStatus.COMPLETED
        if completed:
            return RequirementProgressStatus.IN_PROGRESS
        return RequirementProgressStatus.NOT_STARTED

    async def _recompute_progress_for_requirement(
        self, requirement: TrainingRequirement
    ) -> None:
        """
        After a requirement's target changes (hours/shifts/calls/course count,
        or the set of checklist steps), re-derive the stored
        ``progress_percentage`` on every progress row for it, then roll up each
        affected enrollment. Without this the row percentages stay stale until
        the next manual progress update.
        """
        if requirement.requirement_type == RequirementType.CHECKLIST:
            await self._recompute_checklist_progress(requirement)
            return

        numeric_targets = {
            RequirementType.HOURS: requirement.required_hours,
            RequirementType.SHIFTS: requirement.required_shifts,
            RequirementType.CALLS: requirement.required_calls,
            RequirementType.COURSES: (
                len(requirement.required_courses)
                if requirement.required_courses
                else None
            ),
        }
        target = numeric_targets.get(
            requirement.requirement_type
        ) or _evaluation_requirement_target(requirement)
        if not target:
            return  # status-based type, or no target set — nothing to recompute

        rows_result = await self.db.execute(
            select(RequirementProgress).where(
                RequirementProgress.requirement_id == str(requirement.id)
            )
        )
        rows = rows_result.scalars().all()
        affected_enrollment_ids = set()
        for row in rows:
            # Don't reopen a manually completed/verified/waived requirement.
            if row.status in (
                RequirementProgressStatus.COMPLETED,
                RequirementProgressStatus.VERIFIED,
                RequirementProgressStatus.WAIVED,
            ):
                continue
            row.progress_percentage = min(
                100.0, ((row.progress_value or 0) / target) * 100
            )
            if row.progress_percentage >= 100.0:
                row.status = RequirementProgressStatus.COMPLETED
                row.completed_at = datetime.now(timezone.utc)
            affected_enrollment_ids.add(row.enrollment_id)

        if affected_enrollment_ids:
            await self.db.commit()
            for eid in affected_enrollment_ids:
                await self._recalculate_enrollment_progress(UUID(str(eid)))
                await self._maybe_auto_advance_phase(UUID(str(eid)))

    async def recalculate_enrollments_for_requirement(
        self, requirement_id: UUID | str, organization_id: UUID | str
    ) -> int:
        """Re-roll every in-progress enrollment whose program links this
        requirement, after something changed whether it counts — its
        ``active`` flag. Returns the number of enrollments recalculated.

        The same scope and steps as toggling a link's ``is_required``:
        ACTIVE / ON_HOLD enrollments only, each recalculated and re-checked
        for phase advancement. So an ACTIVE member who had finished
        everything else completes the program here, through
        ``_recalculate_enrollment_progress`` — the one place any completion
        happens, with its completion notice and EVOC operator side effects.
        A COMPLETED enrollment is never reopened by a reactivation: it is not
        in scope, as it is not for the ``is_required`` toggle.
        """
        enrollment_ids = await self.live_enrollment_ids_for_requirement(
            requirement_id, organization_id
        )
        await self.recalculate_enrollments(enrollment_ids)
        return len(enrollment_ids)

    async def live_enrollment_ids_for_requirement(
        self, requirement_id: UUID | str, organization_id: UUID | str
    ) -> List[str]:
        """ACTIVE / ON_HOLD enrollments whose program links this requirement.

        A permanent requirement delete reads these before the links go, since
        afterwards nothing connects the enrollments to the requirement.
        """
        rows = await self.db.execute(
            select(ProgramEnrollment.id)
            .join(TrainingProgram, TrainingProgram.id == ProgramEnrollment.program_id)
            .join(
                ProgramRequirement,
                ProgramRequirement.program_id == ProgramEnrollment.program_id,
            )
            .where(
                ProgramRequirement.requirement_id == str(requirement_id),
                TrainingProgram.organization_id == str(organization_id),
                ProgramEnrollment.status.in_(_LIVE_ENROLLMENT_STATUSES),
            )
            .distinct()
        )
        return [str(row[0]) for row in rows.all()]

    async def recalculate_enrollments(self, enrollment_ids: List[str]) -> None:
        """Recalculate each enrollment and re-check it for phase advancement."""
        for eid in enrollment_ids:
            await self._recalculate_enrollment_progress(UUID(eid))
            await self._maybe_auto_advance_phase(UUID(eid))

    async def _validate_phase_prerequisites(
        self,
        program_id: Any,
        phase_id: Optional[Any],
        prerequisite_phase_ids: Optional[Any],
    ) -> Tuple[Optional[List[str]], Optional[str]]:
        """Check a phase's ``prerequisite_phase_ids`` and return them as strings.

        Three things can go wrong with a client-supplied prerequisite list, and
        all three are silent if unchecked:

        * an id from another program (or a typo) — a dangling edge that gates
          nothing, and a cross-tenant reference we must not persist (Pitfall 14c)
        * a phase listing itself — nobody could ever start it
        * a cycle — "Phase 2 needs Phase 3, Phase 3 needs Phase 2" strands every
          enrolled member with no error an officer could act on

        Returns ``(ids, None)`` on success — ``None`` for ids when the list is
        empty, so the column stays NULL rather than holding an empty array.
        """
        ids = normalize_id_list(prerequisite_phase_ids)
        if not ids:
            return None, None

        result = await self.db.execute(
            select(ProgramPhase).where(ProgramPhase.program_id == str(program_id))
        )
        phases = list(result.scalars().all())
        names = {str(p.id): p.name for p in phases}

        unknown = [pid for pid in ids if pid not in names]
        if unknown:
            return None, (
                f"{counted(len(unknown), 'prerequisite phase is', 'prerequisite phases are')} not part of this program"
            )

        if phase_id is not None and str(phase_id) in ids:
            return None, "A phase cannot be its own prerequisite"

        if phase_id is not None:
            graph: Dict[str, Sequence[str]] = {
                str(p.id): normalize_id_list(p.prerequisite_phase_ids) for p in phases
            }
            graph[str(phase_id)] = ids
            cycle = find_cycle(graph, str(phase_id))
            if cycle:
                chain = " → ".join(names.get(pid, pid) for pid in cycle)
                return None, (
                    "These prerequisites loop back on each other, so no member "
                    f"could ever finish them: {chain}"
                )

        return ids, None

    async def create_program_phase(
        self,
        phase_data: ProgramPhaseCreate,
        organization_id: UUID | str,
    ) -> Tuple[Optional[ProgramPhase], Optional[str]]:
        """
        Create a new program phase

        Returns: (phase, error_message)
        """
        # Verify program exists
        program = await self.get_program_by_id(phase_data.program_id, organization_id)
        if not program:
            return None, "Training program not found"

        # Check for duplicate phase numbers (application-level check for friendly errors)
        existing_phase = await self.db.execute(
            select(ProgramPhase).where(
                ProgramPhase.program_id == str(phase_data.program_id),
                ProgramPhase.phase_number == phase_data.phase_number,
            )
        )
        if existing_phase.scalar_one_or_none():
            return (
                None,
                f"Phase {phase_data.phase_number} already exists for this program",
            )

        prerequisite_ids, error = await self._validate_phase_prerequisites(
            program_id=phase_data.program_id,
            phase_id=None,
            prerequisite_phase_ids=phase_data.prerequisite_phase_ids,
        )
        if error:
            return None, error

        # Create phase (DB-level unique constraint prevents race conditions)
        phase = ProgramPhase(
            program_id=phase_data.program_id,
            phase_number=phase_data.phase_number,
            name=phase_data.name,
            description=phase_data.description,
            prerequisite_phase_ids=prerequisite_ids,
            time_limit_days=phase_data.time_limit_days,
            requires_manual_advancement=phase_data.requires_manual_advancement,
        )

        self.db.add(phase)
        try:
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            return (
                None,
                f"Phase {phase_data.phase_number} already exists for this program",
            )
        await self.db.refresh(phase)

        return phase, None

    async def _get_program_phase(
        self, phase_id: UUID, program_id: UUID | str, organization_id: UUID | str
    ) -> Optional[ProgramPhase]:
        result = await self.db.execute(
            select(ProgramPhase)
            .join(TrainingProgram, ProgramPhase.program_id == TrainingProgram.id)
            .where(
                ProgramPhase.id == str(phase_id),
                ProgramPhase.program_id == str(program_id),
                TrainingProgram.organization_id == str(organization_id),
            )
        )
        program_phase: Optional[ProgramPhase] = result.scalar_one_or_none()
        return program_phase

    async def update_program_phase(
        self,
        phase_id: UUID,
        program_id: UUID,
        organization_id: UUID | str,
        updates: ProgramPhaseUpdate,
    ) -> Tuple[Optional[ProgramPhase], Optional[str]]:
        """
        Update a phase's fields (name, description, time limit, manual-advance
        flag, prerequisites). ``phase_number`` is NOT changed here — use
        ``reorder_program_phases`` so numbering stays contiguous and collision-
        free. Returns (phase, error_message).
        """
        phase = await self._get_program_phase(phase_id, program_id, organization_id)
        if not phase:
            return None, "Program phase not found"

        data = updates.model_dump(exclude_unset=True)
        data.pop("phase_number", None)  # reordering is a separate operation

        if "prerequisite_phase_ids" in data:
            prerequisite_ids, error = await self._validate_phase_prerequisites(
                program_id=program_id,
                phase_id=phase_id,
                prerequisite_phase_ids=data["prerequisite_phase_ids"],
            )
            if error:
                return None, error
            data["prerequisite_phase_ids"] = prerequisite_ids

        for field, value in data.items():
            setattr(phase, field, value)

        await self.db.commit()
        await self.db.refresh(phase)
        return phase, None

    async def reorder_program_phases(
        self,
        program_id: UUID,
        organization_id: UUID | str,
        phase_ids: List[UUID],
    ) -> Tuple[Optional[List[ProgramPhase]], Optional[str]]:
        """
        Renumber phases to match the given order (1-based). The list must be
        exactly the program's current phases. Because (program_id, phase_number)
        is unique, we park everything on temporary negative numbers first, then
        assign the finals — avoiding mid-update collisions.
        """
        result = await self.db.execute(
            select(ProgramPhase)
            .join(TrainingProgram, ProgramPhase.program_id == TrainingProgram.id)
            .where(
                ProgramPhase.program_id == str(program_id),
                TrainingProgram.organization_id == str(organization_id),
            )
        )
        phases = {str(p.id): p for p in result.scalars().all()}
        ordered_ids = [str(pid) for pid in phase_ids]
        if set(ordered_ids) != set(phases) or len(ordered_ids) != len(phases):
            return None, "The phase list must include every phase exactly once"

        for offset, pid in enumerate(ordered_ids):
            phases[pid].phase_number = -(offset + 1)
        await self.db.flush()
        for index, pid in enumerate(ordered_ids):
            phases[pid].phase_number = index + 1
        await self.db.commit()

        return [phases[pid] for pid in ordered_ids], None

    async def delete_program_phase(
        self,
        phase_id: UUID,
        program_id: UUID,
        organization_id: UUID | str,
    ) -> Tuple[bool, Optional[str]]:
        """
        Delete a phase and everything anchored to it, cleaning up enrolled
        members (auto-clean): drop the phase's requirement links and their
        progress rows, delete the phase's milestones, re-anchor any enrollee
        parked on this phase to the next phase (the previous one
        when it was the last), then recompute /
        re-advance those enrollments. Returns (ok, error_message).
        """
        phase = await self._get_program_phase(phase_id, program_id, organization_id)
        if not phase:
            return False, "Program phase not found"

        # Requirement links on this phase, and the enrollments of this program.
        link_result = await self.db.execute(
            select(
                ProgramRequirement.requirement_id, ProgramRequirement.owns_requirement
            ).where(ProgramRequirement.phase_id == str(phase_id))
        )
        link_rows = link_result.all()
        phase_requirement_ids = {str(r[0]) for r in link_rows}
        owned_requirement_ids = {str(r[0]) for r in link_rows if r[1]}

        # A requirement another phase of this same program still links stays
        # tracked by the program, so its progress rows must survive — dropping
        # them would silently reset work members have already done. Mirrors the
        # guard in remove_requirement_from_program.
        still_linked_ids: set[str] = set()
        if phase_requirement_ids:
            sibling_result = await self.db.execute(
                select(ProgramRequirement.requirement_id).where(
                    ProgramRequirement.program_id == str(program_id),
                    ProgramRequirement.requirement_id.in_(phase_requirement_ids),
                    # A phase-less link (phase_id NULL) still counts; a bare
                    # `!=` would drop it, since NULL != x is not true in SQL.
                    or_(
                        ProgramRequirement.phase_id.is_(None),
                        ProgramRequirement.phase_id != str(phase_id),
                    ),
                )
            )
            still_linked_ids = {str(r[0]) for r in sibling_result.all()}
        requirement_ids = sorted(phase_requirement_ids - still_linked_ids)

        enroll_result = await self.db.execute(
            select(ProgramEnrollment.id, ProgramEnrollment.current_phase_id).where(
                ProgramEnrollment.program_id == str(program_id)
            )
        )
        enroll_rows = enroll_result.all()
        program_enrollment_ids = [str(r[0]) for r in enroll_rows]

        # Drop progress rows for the phase's requirements (this program only).
        if requirement_ids and program_enrollment_ids:
            await self.db.execute(
                delete(RequirementProgress).where(
                    RequirementProgress.requirement_id.in_(requirement_ids),
                    RequirementProgress.enrollment_id.in_(program_enrollment_ids),
                )
            )

        # Re-anchor enrollees parked on this phase to the one after it: they
        # have finished everything before. Sending them back to the first phase
        # left them behind any phase an officer has to advance them out of.
        remaining_result = await self.db.execute(
            select(ProgramPhase)
            .where(
                ProgramPhase.program_id == str(program_id),
                ProgramPhase.id != str(phase_id),
            )
            .order_by(ProgramPhase.phase_number)
        )
        remaining_phases = list(remaining_result.scalars().all())
        later = [p for p in remaining_phases if p.phase_number > phase.phase_number]
        landing = later[:1] or remaining_phases[-1:]
        fallback_phase_id = landing[0].id if landing else None

        # Drop the deleted phase from every other phase's prerequisite list. A
        # dangling id gates nothing, but it survives duplication and export, and
        # it reads as a real prerequisite in the editor. Reassign a fresh list
        # rather than mutating in place — a plain JSON column doesn't track
        # in-place changes and the UPDATE would never be issued.
        for other in remaining_phases:
            current = normalize_id_list(other.prerequisite_phase_ids)
            if str(phase_id) in current:
                pruned = [pid for pid in current if pid != str(phase_id)]
                other.prerequisite_phase_ids = pruned or None
        reanchored_ids = [str(r[0]) for r in enroll_rows if str(r[1]) == str(phase_id)]
        if reanchored_ids:
            await self.db.execute(
                update(ProgramEnrollment)
                .where(ProgramEnrollment.id.in_(reanchored_ids))
                .values(current_phase_id=fallback_phase_id)
            )

        # Delete the phase (cascades its ProgramRequirement links + milestones).
        await self.db.delete(phase)
        await self.db.flush()

        # A requirement one of this phase's links created, and that nothing
        # links any longer, is an orphan: remove it so it doesn't linger in the
        # requirements library. One linked in from the library (owns_requirement
        # False) belongs to the department and is never deleted here.
        if owned_requirement_ids:
            remaining_links = await self.db.execute(
                select(ProgramRequirement.requirement_id).where(
                    ProgramRequirement.requirement_id.in_(owned_requirement_ids)
                )
            )
            still_referenced = {str(r[0]) for r in remaining_links.all()}
            orphaned_ids = owned_requirement_ids - still_referenced
            if orphaned_ids:
                await self.db.execute(
                    delete(TrainingRequirement).where(
                        TrainingRequirement.id.in_(orphaned_ids)
                    )
                )

        await self.db.commit()

        # Recompute the whole program's enrollments (removed requirements change
        # the denominator); re-advance the re-anchored ones through any phases
        # they've already completed.
        for eid in program_enrollment_ids:
            await self._recalculate_enrollment_progress(UUID(eid))
        for eid in reanchored_ids:
            await self._maybe_auto_advance_phase(UUID(eid))

        return True, None

    async def get_program_phases(
        self,
        program_id: UUID,
        organization_id: UUID | str,
    ) -> List[ProgramPhase]:
        """
        Get all phases for a program, ordered by phase_number
        """
        # Verify program exists and belongs to organization
        program = await self.get_program_by_id(program_id, organization_id)
        if not program:
            return []

        result = await self.db.execute(
            select(ProgramPhase)
            .where(ProgramPhase.program_id == str(program_id))
            .order_by(ProgramPhase.phase_number)
        )
        return list(result.scalars().all())

    # ==================== Program Requirement Methods ====================

    async def _load_program_requirement(
        self, program_requirement_id: str
    ) -> Optional[ProgramRequirement]:
        """Reload a program↔requirement link with its ``requirement`` eagerly
        loaded, so responses can include the requirement's name/type. Callers
        that commit (which expires attributes) must use this instead of a bare
        refresh — the response schema now declares a nested ``requirement`` and
        accessing an unloaded relationship on an async session raises.
        """
        result = await self.db.execute(
            select(ProgramRequirement)
            .options(selectinload(ProgramRequirement.requirement))
            .where(ProgramRequirement.id == str(program_requirement_id))
        )
        program_requirement: Optional[ProgramRequirement] = result.scalar_one_or_none()
        return program_requirement

    async def add_requirement_to_program(
        self,
        program_requirement_data: ProgramRequirementCreate,
        organization_id: UUID | str,
        acting_user_id: Optional[str] = None,
    ) -> Tuple[Optional[ProgramRequirement], Optional[str]]:
        """
        Link a requirement to a program or phase

        ``program_requirement_data.apply_to_current_enrollments`` False waives
        the new requirement for every member already enrolled, recorded as
        verified by ``acting_user_id``.

        Returns: (program_requirement, error_message)
        """
        # Verify program exists
        program = await self.get_program_by_id(
            program_requirement_data.program_id, organization_id
        )
        if not program:
            return None, "Training program not found"

        # Verify requirement exists
        req_result = await self.db.execute(
            select(TrainingRequirement)
            .where(
                TrainingRequirement.id == str(program_requirement_data.requirement_id)
            )
            .where(TrainingRequirement.organization_id == str(organization_id))
        )
        requirement = req_result.scalar_one_or_none()
        if not requirement:
            return None, "Training requirement not found"

        # Verify phase exists if specified
        if program_requirement_data.phase_id:
            phase_result = await self.db.execute(
                select(ProgramPhase)
                .where(ProgramPhase.id == str(program_requirement_data.phase_id))
                .where(
                    ProgramPhase.program_id == str(program_requirement_data.program_id)
                )
            )
            if not phase_result.scalar_one_or_none():
                return None, "Program phase not found"

        # Check for duplicate
        existing = await self.db.execute(
            select(ProgramRequirement).where(
                ProgramRequirement.program_id
                == str(program_requirement_data.program_id),
                ProgramRequirement.requirement_id
                == str(program_requirement_data.requirement_id),
                ProgramRequirement.phase_id
                == (
                    str(program_requirement_data.phase_id)
                    if program_requirement_data.phase_id
                    else None
                ),
            )
        )
        if existing.scalar_one_or_none():
            return None, "This requirement is already linked to the program/phase"

        # Create program requirement link
        program_requirement = ProgramRequirement(
            program_id=program_requirement_data.program_id,
            phase_id=program_requirement_data.phase_id,
            requirement_id=program_requirement_data.requirement_id,
            is_required=program_requirement_data.is_required,
            is_prerequisite=program_requirement_data.is_prerequisite,
            sort_order=program_requirement_data.sort_order,
            owns_requirement=program_requirement_data.owns_requirement,
            **_link_customization(program_requirement_data),
        )

        self.db.add(program_requirement)
        await self.db.flush()

        # Backfill progress rows for in-progress enrollments. Enrollment creates
        # a RequirementProgress row per requirement up front, and completion is
        # the average over those rows — so a requirement added after members
        # enrolled would never be counted, letting them be (or stay) marked
        # complete without it. Give every non-terminal enrollment a NOT_STARTED
        # row for the new requirement and recompute, so the new requirement
        # actually counts toward completion.
        enrollment_rows = await self.db.execute(
            select(ProgramEnrollment.id).where(
                ProgramEnrollment.program_id
                == str(program_requirement_data.program_id),
                ProgramEnrollment.status.in_(
                    [EnrollmentStatus.ACTIVE, EnrollmentStatus.ON_HOLD]
                ),
            )
        )
        affected_ids = [row[0] for row in enrollment_rows.all()]

        # Skip enrollments that already track this requirement — linking the
        # same requirement into a second phase of the program must not give the
        # member a duplicate row (and wipe the progress they already have on it).
        existing_rows = await self.db.execute(
            select(RequirementProgress.enrollment_id).where(
                RequirementProgress.requirement_id
                == str(program_requirement_data.requirement_id),
                RequirementProgress.enrollment_id.in_(affected_ids or [""]),
            )
        )
        already_tracked = {str(eid) for eid in existing_rows.scalars().all()}

        # When the officer keeps current enrollees on the standard they enrolled
        # under, their row is a recorded waiver rather than an absent one:
        # _is_phase_complete treats a missing row for a required requirement
        # as unfinished, which would strand them in their current phase.
        waive_existing = not program_requirement_data.apply_to_current_enrollments
        now = datetime.now(timezone.utc)
        for eid in affected_ids:
            if str(eid) in already_tracked:
                continue
            if waive_existing:
                progress = RequirementProgress(
                    enrollment_id=eid,
                    requirement_id=program_requirement_data.requirement_id,
                    status=RequirementProgressStatus.WAIVED,
                    progress_value=0.0,
                    progress_percentage=100.0,
                    completed_at=now,
                    verified_by=acting_user_id,
                    verified_at=now,
                    verification_notes=(
                        "Added to the program after this member enrolled; "
                        "not required of members already enrolled."
                    ),
                )
            else:
                progress = RequirementProgress(
                    enrollment_id=eid,
                    requirement_id=program_requirement_data.requirement_id,
                    status=RequirementProgressStatus.NOT_STARTED,
                    progress_value=0.0,
                    progress_percentage=0.0,
                )
            self.db.add(progress)
        await self.db.flush()
        for eid in affected_ids:
            await self._recalculate_enrollment_progress(UUID(eid))

        await self.db.commit()
        await self.db.refresh(program_requirement)

        loaded = await self._load_program_requirement(program_requirement.id)
        return (loaded or program_requirement), None

    async def update_program_requirement(
        self,
        program_requirement_id: UUID,
        organization_id: UUID | str,
        updates: ProgramRequirementUpdate,
        *,
        program_id: UUID | str,
    ) -> Tuple[Optional[ProgramRequirement], Optional[str]]:
        """
        Update a program↔requirement link (is_required / is_prerequisite /
        sort_order). Toggling ``is_required`` changes which items count toward
        completion, so affected enrollments are recomputed (and re-checked for
        phase advancement).

        The link is resolved through ``program_id`` as well as the org, so a
        link that belongs to a different program is never loaded, let alone
        written: checking the program after the commit would leave the edit
        and the recompute in place behind an error response.

        Returns: (program_requirement, error_message)
        """
        result = await self.db.execute(
            select(ProgramRequirement)
            .join(
                TrainingProgram,
                ProgramRequirement.program_id == TrainingProgram.id,
            )
            .where(
                ProgramRequirement.id == str(program_requirement_id),
                ProgramRequirement.program_id == str(program_id),
                TrainingProgram.organization_id == str(organization_id),
            )
        )
        program_requirement = result.scalar_one_or_none()
        if not program_requirement:
            return None, "Program requirement not found"

        data = updates.model_dump(exclude_unset=True)
        required_changed = (
            "is_required" in data
            and data["is_required"] != program_requirement.is_required
        )

        phase_changed = "phase_id" in data and str(data["phase_id"] or "") != str(
            program_requirement.phase_id or ""
        )

        # Moving to a different phase: the target must belong to this program.
        if data.get("phase_id") is not None:
            target_phase = await self._get_program_phase(
                data["phase_id"], program_requirement.program_id, organization_id
            )
            if not target_phase:
                return None, "Target phase not found in this program"
            twin = await self.db.scalar(
                select(ProgramRequirement.id)
                .where(
                    ProgramRequirement.program_id == program_requirement.program_id,
                    ProgramRequirement.requirement_id
                    == program_requirement.requirement_id,
                    ProgramRequirement.phase_id == str(data["phase_id"]),
                    ProgramRequirement.id != program_requirement.id,
                )
                .limit(1)
            )
            if twin:
                return None, "This requirement is already in that phase"

        for field, value in data.items():
            setattr(program_requirement, field, value)

        await self.db.commit()
        await self.db.refresh(program_requirement)
        # Capture before the recompute below: _recalculate/_maybe_auto_advance
        # commit internally, which re-expires this instance's attributes.
        pr_id = program_requirement.id
        program_id_str = str(program_requirement.program_id)

        # Recompute enrollments whose completion math just changed. Moving the
        # last open item out of a phase finishes the phase for its members.
        if required_changed or phase_changed:
            enrollment_rows = await self.db.execute(
                select(ProgramEnrollment.id).where(
                    ProgramEnrollment.program_id == program_id_str,
                    ProgramEnrollment.status.in_(
                        [EnrollmentStatus.ACTIVE, EnrollmentStatus.ON_HOLD]
                    ),
                )
            )
            for row in enrollment_rows.all():
                await self._recalculate_enrollment_progress(UUID(row[0]))
                await self._maybe_auto_advance_phase(UUID(row[0]))

        loaded = await self._load_program_requirement(pr_id)
        return (loaded or program_requirement), None

    async def remove_requirement_from_program(
        self,
        program_requirement_id: UUID,
        program_id: UUID,
        organization_id: UUID | str,
    ) -> Tuple[bool, Optional[str]]:
        """
        Unlink a requirement from the program (auto-clean): delete its progress
        rows for this program's enrollments, drop the link, delete the now-
        orphaned requirement if this link owned it and nothing else references
        it, then recompute the affected enrollments. Returns (ok, error_message).
        """
        result = await self.db.execute(
            select(ProgramRequirement)
            .join(TrainingProgram, ProgramRequirement.program_id == TrainingProgram.id)
            .where(
                ProgramRequirement.id == str(program_requirement_id),
                ProgramRequirement.program_id == str(program_id),
                TrainingProgram.organization_id == str(organization_id),
            )
        )
        link = result.scalar_one_or_none()
        if not link:
            return False, "Program requirement not found"

        requirement_id = str(link.requirement_id)
        owned = bool(link.owns_requirement)

        # Another phase of this same program may still link the requirement, in
        # which case the program still tracks it and the members' progress rows
        # must survive — dropping them would silently reset work already done.
        sibling_links = await self.db.execute(
            select(ProgramRequirement.id)
            .where(
                ProgramRequirement.program_id == str(program_id),
                ProgramRequirement.requirement_id == requirement_id,
                ProgramRequirement.id != str(program_requirement_id),
            )
            .limit(1)
        )
        still_linked_here = sibling_links.scalar_one_or_none() is not None

        enroll_result = await self.db.execute(
            select(ProgramEnrollment.id).where(
                ProgramEnrollment.program_id == str(program_id)
            )
        )
        enrollment_ids = [str(r[0]) for r in enroll_result.all()]
        if enrollment_ids and not still_linked_here:
            await self.db.execute(
                delete(RequirementProgress).where(
                    RequirementProgress.requirement_id == requirement_id,
                    RequirementProgress.enrollment_id.in_(enrollment_ids),
                )
            )

        await self.db.delete(link)
        await self.db.flush()

        # If this link created the requirement and no other program links it,
        # remove the orphan so it doesn't linger in the requirements library. A
        # requirement that was linked in from the library (owns_requirement
        # False) belongs to the department, not to this program — deleting it
        # here would take the department's own copy with it.
        if owned:
            others = await self.db.execute(
                select(ProgramRequirement.id)
                .where(ProgramRequirement.requirement_id == requirement_id)
                .limit(1)
            )
            if others.scalar_one_or_none() is None:
                await self.db.execute(
                    delete(TrainingRequirement).where(
                        TrainingRequirement.id == requirement_id
                    )
                )

        await self.db.commit()

        for eid in enrollment_ids:
            await self._recalculate_enrollment_progress(UUID(eid))
            await self._maybe_auto_advance_phase(UUID(eid))

        return True, None

    async def reorder_program_requirements(
        self,
        program_id: UUID,
        organization_id: UUID | str,
        program_requirement_ids: List[UUID],
    ) -> Tuple[Optional[List[ProgramRequirement]], Optional[str]]:
        """
        Set ``sort_order`` on the given links to match their order (0-based).
        The list may be a subset (e.g. one phase's requirements). Every id must
        belong to this program. Returns (links, error_message).
        """
        # The response nests each link's requirement; loading it here is what
        # keeps serialization from lazy-loading on the async session, which
        # raised MissingGreenlet and answered 500 after the order had saved.
        result = await self.db.execute(
            select(ProgramRequirement)
            .options(selectinload(ProgramRequirement.requirement))
            .join(TrainingProgram, ProgramRequirement.program_id == TrainingProgram.id)
            .where(
                ProgramRequirement.program_id == str(program_id),
                TrainingProgram.organization_id == str(organization_id),
            )
        )
        links = {str(link.id): link for link in result.scalars().all()}
        ordered_ids = [str(i) for i in program_requirement_ids]
        if any(pid not in links for pid in ordered_ids):
            return None, "A requirement does not belong to this program"

        for index, pid in enumerate(ordered_ids):
            links[pid].sort_order = index
        await self.db.commit()

        return [links[pid] for pid in ordered_ids], None

    async def get_program_requirements(
        self,
        program_id: UUID | str,
        organization_id: UUID | str,
        phase_id: Optional[UUID] = None,
    ) -> List[ProgramRequirement]:
        """
        Get requirements for a program, optionally filtered by phase
        """
        # Verify program exists
        program = await self.get_program_by_id(program_id, organization_id)
        if not program:
            return []

        query = (
            select(ProgramRequirement)
            .options(selectinload(ProgramRequirement.requirement))
            .where(ProgramRequirement.program_id == str(program_id))
        )

        if phase_id:
            query = query.where(ProgramRequirement.phase_id == str(phase_id))

        query = query.order_by(ProgramRequirement.sort_order)

        result = await self.db.execute(query)
        return list(result.scalars().all())

    # ==================== Program Milestone Methods ====================

    async def create_program_milestone(
        self,
        milestone_data: ProgramMilestoneCreate,
        organization_id: UUID | str,
    ) -> Tuple[Optional[ProgramMilestone], Optional[str]]:
        """
        Create a program milestone

        Returns: (milestone, error_message)
        """
        # Verify program exists
        program = await self.get_program_by_id(
            milestone_data.program_id, organization_id
        )
        if not program:
            return None, "Training program not found"

        # Verify phase exists if specified
        if milestone_data.phase_id:
            phase_result = await self.db.execute(
                select(ProgramPhase)
                .where(ProgramPhase.id == str(milestone_data.phase_id))
                .where(ProgramPhase.program_id == str(milestone_data.program_id))
            )
            if not phase_result.scalar_one_or_none():
                return None, "Program phase not found"

        from app.services import program_milestones

        try:
            items = await program_milestones.validate_items(
                self.db,
                str(organization_id),
                [(i.item_type, str(i.item_id)) for i in milestone_data.items],
            )
            position_ids = await program_milestones.validate_positions(
                self.db, str(organization_id), milestone_data.notify_position_ids
            )
            user_ids = await program_milestones.validate_users(
                self.db, str(organization_id), milestone_data.notify_user_ids
            )
        except ValueError as exc:
            return None, str(exc)

        milestone = ProgramMilestone(
            program_id=str(milestone_data.program_id),
            phase_id=str(milestone_data.phase_id) if milestone_data.phase_id else None,
            name=milestone_data.name,
            description=milestone_data.description,
            completion_percentage_threshold=milestone_data.completion_percentage_threshold,
            notification_message=milestone_data.notification_message,
            item_match_mode=milestone_data.item_match_mode,
            counts_prior_completions=milestone_data.counts_prior_completions,
            notify_member=milestone_data.notify_member,
            notify_position_ids=position_ids or None,
            notify_user_ids=user_ids or None,
            officer_message=milestone_data.officer_message,
        )
        milestone.items = [
            program_milestones.build_item(item_type, target_id, index)
            for index, (item_type, target_id) in enumerate(items)
        ]

        self.db.add(milestone)
        await self.db.commit()
        # Members who already meet it are not told: it is not news to them.
        await program_milestones.baseline_milestone(self.db, str(milestone.id))
        await self.db.refresh(milestone)

        return milestone, None

    async def _get_program_milestone(
        self, milestone_id: UUID, program_id: UUID, organization_id: UUID | str
    ) -> Optional[ProgramMilestone]:
        result = await self.db.execute(
            select(ProgramMilestone)
            .join(TrainingProgram, ProgramMilestone.program_id == TrainingProgram.id)
            .where(
                ProgramMilestone.id == str(milestone_id),
                ProgramMilestone.program_id == str(program_id),
                TrainingProgram.organization_id == str(organization_id),
            )
        )
        program_milestone: Optional[ProgramMilestone] = result.scalar_one_or_none()
        return program_milestone

    async def update_program_milestone(
        self,
        milestone_id: UUID,
        program_id: UUID,
        organization_id: UUID | str,
        updates: ProgramMilestoneUpdate,
    ) -> Tuple[Optional[ProgramMilestone], Optional[str]]:
        """Update a milestone.

        Raises ``ValueError`` for an item or recipient outside the department
        and for an edit that would leave the milestone with no trigger. An
        edit that changes a trigger re-baselines the milestone: members who
        now meet it are recorded as skipped and not told (the editor warns
        about this before saving).
        """
        from app.services import program_milestones

        milestone = await self._get_program_milestone(
            milestone_id, program_id, organization_id
        )
        if not milestone:
            return None, "Program milestone not found"
        milestone = (
            await program_milestones.load_milestones_by_id(self.db, [str(milestone.id)])
        )[0]

        changes = updates.model_dump(exclude_unset=True)
        new_items = changes.pop("items", None)
        # Absent: untouched. Null or empty: cleared.
        position_ids = (
            changes.pop("notify_position_ids") or []
            if "notify_position_ids" in changes
            else None
        )
        user_ids = (
            changes.pop("notify_user_ids") or []
            if "notify_user_ids" in changes
            else None
        )

        validated_items = None
        if new_items is not None:
            validated_items = await program_milestones.validate_items(
                self.db,
                str(organization_id),
                [(i["item_type"], str(i["item_id"])) for i in new_items],
            )
        # Every id is checked before anything is changed, so a refused edit
        # leaves nothing half-applied in the session.
        validated_positions = (
            await program_milestones.validate_positions(
                self.db, str(organization_id), position_ids
            )
            if position_ids is not None
            else None
        )
        validated_users = (
            await program_milestones.validate_users(
                self.db, str(organization_id), user_ids
            )
            if user_ids is not None
            else None
        )

        old_items = [
            (i.item_type, str(program_milestones.item_target_id(i)))
            for i in milestone.items
        ]
        trigger_before = (
            milestone.completion_percentage_threshold,
            milestone.item_match_mode,
            bool(milestone.counts_prior_completions),
            sorted(old_items),
        )

        apply_updates(milestone, changes, skip={"id", "program_id", "phase_id"})
        if validated_positions is not None:
            milestone.notify_position_ids = validated_positions or None
        if validated_users is not None:
            milestone.notify_user_ids = validated_users or None

        if validated_items is not None and validated_items != old_items:
            milestone.items.clear()
            await self.db.flush()
            milestone.items.extend(
                program_milestones.build_item(item_type, target_id, index)
                for index, (item_type, target_id) in enumerate(validated_items)
            )
        current_items = validated_items if validated_items is not None else old_items
        trigger_after = (
            milestone.completion_percentage_threshold,
            milestone.item_match_mode,
            bool(milestone.counts_prior_completions),
            sorted(current_items),
        )
        # Refused only when this edit is what removes the last trigger. A row
        # stored without one before triggers existed (an old import could
        # write a NULL percentage) still takes a rename; it simply never fires.
        if trigger_after != trigger_before and not program_milestones.has_trigger(
            milestone, current_items
        ):
            await self.db.rollback()
            raise ValueError(
                "A milestone needs a percentage, at least one course or test, "
                "or both"
            )
        await self.db.commit()
        if trigger_after != trigger_before:
            await program_milestones.baseline_milestone(self.db, str(milestone.id))
        await self.db.refresh(milestone)
        return milestone, None

    async def delete_program_milestone(
        self,
        milestone_id: UUID,
        program_id: UUID,
        organization_id: UUID | str,
    ) -> Tuple[bool, Optional[str]]:
        """Delete a milestone (no enrollment side-effects — it's a notify hook)."""
        milestone = await self._get_program_milestone(
            milestone_id, program_id, organization_id
        )
        if not milestone:
            return False, "Program milestone not found"

        await self.db.delete(milestone)
        await self.db.commit()
        return True, None

    # ==================== Program Enrollment Methods ====================

    async def enroll_member(
        self,
        enrollment_data: ProgramEnrollmentCreate,
        organization_id: UUID | str,
        enrolled_by: UUID | str | None = None,
        *,
        commit: bool = True,
    ) -> Tuple[Optional[ProgramEnrollment], Optional[str]]:
        """
        Enroll a member in a training program

        ``commit=False`` leaves the enrollment in the caller's transaction,
        and the member's notice to ``announce_enrollment`` once that commits.

        Returns: (enrollment, error_message)
        """
        # Verify program exists
        program = await self.get_program_by_id(
            enrollment_data.program_id, organization_id, include_phases=True
        )
        if not program:
            return None, "Training program not found"
        # Deactivating a program withdraws its members, because nobody can
        # finish a pipeline that has left every list; a new enrollment by id
        # would be the same dead end.
        if program.active is not True:
            return None, "This training program is no longer active."

        # Verify user exists in the same organization — the user_id comes
        # from the request body, so without this filter an officer could
        # enroll a member of another organization.
        user_result = await self.db.execute(
            select(User).where(
                User.id == str(enrollment_data.user_id),
                User.organization_id == str(organization_id),
            )
        )
        user = user_result.scalar_one_or_none()
        if not user:
            return None, "User not found"
        if user.deleted_at is not None or user.status in DEPARTED_STATUSES:
            return None, "This member is no longer with the department."

        # Every enrollment path ends here, so the prerequisite gate lives here
        # too: the single-member endpoint used to skip it, while the picker,
        # bulk enrollment and cohort roster sync applied it on their own.
        missing = await self.missing_prerequisites(
            getattr(program, "prerequisite_program_ids", None),
            [enrollment_data.user_id],
            organization_id,
        )
        if missing:
            return None, prerequisite_refusal(next(iter(missing.values())))

        enrollment = await self.add_enrollment_rows(
            program,
            enrollment_data.user_id,
            organization_id,
            target_completion_date=enrollment_data.target_completion_date,
            notes=enrollment_data.notes,
            enrolled_by=enrolled_by,
        )
        if enrollment is None:
            # Locking, so it sees what add_enrollment_rows' own read saw.
            active = await self.db.scalar(
                select(ProgramEnrollment.id)
                .where(
                    ProgramEnrollment.user_id == str(enrollment_data.user_id),
                    ProgramEnrollment.program_id == str(program.id),
                    ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
                )
                .limit(1)
                .with_for_update()
            )
            if active:
                return None, "User is already enrolled in this program"
            return None, "This member is already enrolled in this program, on hold"

        if not commit:
            return enrollment, None

        await self.db.commit()
        await self.db.refresh(enrollment)
        await self._ensure_program_loaded(enrollment)

        # Send enrollment notification
        try:
            await self._notify_enrollment(enrollment, program, user, organization_id)
        except Exception as e:
            logger.error(f"Failed to send enrollment notification: {e}")

        return enrollment, None

    async def add_enrollment_rows(
        self,
        program: TrainingProgram,
        user_id: UUID | str,
        organization_id: UUID | str,
        *,
        target_completion_date: Optional[date] = None,
        notes: Optional[str] = None,
        enrolled_by: UUID | str | None = None,
    ) -> Optional[ProgramEnrollment]:
        """Write an active enrollment and everything it needs, uncommitted.

        The one builder of these rows, for ``enroll_member`` and for the
        automatic enrollment inside a conversion, which cannot commit or send
        a notice midway. Returns None when the member already has an active or
        on-hold enrollment in the program. The caller has checked the program, the
        member and the prerequisites.
        """
        # Check for existing active enrollment. A read-then-insert: two
        # concurrent enrollments of one member both passed a plain SELECT and
        # left two ACTIVE rows. The department's enrollment lock serializes
        # the decision, and the locking read sees an enrollment committed
        # while this one waited (pitfall #27). Per department rather than per
        # program for the gap-lock reason OrganizationLock explains.
        await lock_organization_scope(self.db, organization_id, PROGRAM_ENROLLMENT)
        existing = await self.db.execute(
            select(ProgramEnrollment)
            .where(
                ProgramEnrollment.user_id == str(user_id),
                ProgramEnrollment.program_id == str(program.id),
                ProgramEnrollment.status.in_(
                    [EnrollmentStatus.ACTIVE, EnrollmentStatus.ON_HOLD]
                ),
            )
            .with_for_update()
        )
        # Not scalar_one_or_none: a member can hold one of each.
        if existing.scalars().first() is not None:
            return None

        # Calculate target completion date if not provided
        # The department's date: a deadline counted from the UTC day lands a
        # day late for anyone enrolled in the evening.
        today = await resolve_org_today(self.db, organization_id)
        if not target_completion_date and program.time_limit_days:
            target_completion_date = today + timedelta(days=program.time_limit_days)

        # Determine initial phase for phase-based programs
        current_phase_id = None
        if program.structure_type == ProgramStructureType.PHASES:
            # Read rather than taken from ``program.phases``: a caller may hold
            # a program loaded without them, and a lazy load fails here.
            current_phase_id = await self.db.scalar(
                select(ProgramPhase.id)
                .where(ProgramPhase.program_id == str(program.id))
                .order_by(ProgramPhase.phase_number)
                .limit(1)
            )

        # Schedule the first recert deadline for recert-enabled programs so the
        # member's cycle is tracked from day one.
        next_recert_reset_at = self._compute_next_recert_date(program, today)

        # Create enrollment
        enrolled_now = datetime.now(timezone.utc)
        enrollment = ProgramEnrollment(
            # organization_id is NOT NULL; omitting it made the INSERT fail
            # outright once the row got as far as the database.
            organization_id=str(organization_id),
            user_id=str(user_id),
            program_id=str(program.id),
            enrolled_at=enrolled_now,
            cycle_started_at=enrolled_now,
            target_completion_date=target_completion_date,
            current_phase_id=current_phase_id,
            progress_percentage=0.0,
            status=EnrollmentStatus.ACTIVE,
            notes=notes,
            enrolled_by=str(enrolled_by) if enrolled_by else None,
            next_recert_reset_at=next_recert_reset_at,
        )

        self.db.add(enrollment)
        await self.db.flush()

        # Create requirement progress tracking for all program requirements.
        # One row per *requirement*, not per link: the same requirement may be
        # attached to more than one phase of a program, and two rows for it would
        # be updated independently — the member would see the item twice and
        # satisfying one copy would not satisfy the other.
        program_requirements = await self.get_program_requirements(
            program.id, organization_id
        )
        seen_requirement_ids: set = set()
        for prog_req in program_requirements:
            requirement_id = str(prog_req.requirement_id)
            if requirement_id in seen_requirement_ids:
                continue
            seen_requirement_ids.add(requirement_id)
            req_progress = RequirementProgress(
                enrollment_id=enrollment.id,
                requirement_id=prog_req.requirement_id,
                status=RequirementProgressStatus.NOT_STARTED,
                progress_value=0.0,
                progress_percentage=0.0,
            )
            self.db.add(req_progress)

        await self.db.flush()
        return enrollment

    async def announce_enrollment(
        self, enrollment_id: str, organization_id: UUID | str
    ) -> None:
        """Tell a member about an enrollment made with ``commit=False``."""
        row = (
            await self.db.execute(
                select(ProgramEnrollment, TrainingProgram, User)
                .join(
                    TrainingProgram, ProgramEnrollment.program_id == TrainingProgram.id
                )
                .join(User, ProgramEnrollment.user_id == User.id)
                .where(
                    ProgramEnrollment.id == str(enrollment_id),
                    ProgramEnrollment.organization_id == str(organization_id),
                )
            )
        ).first()
        if row is None:
            return
        try:
            await self._notify_enrollment(row[0], row[1], row[2], organization_id)
        except Exception as e:
            logger.error(f"Failed to send enrollment notification: {e}")

    async def missing_prerequisites(
        self,
        prerequisite_program_ids: Optional[Sequence[str]],
        user_ids: Sequence[UUID | str],
        organization_id: UUID | str,
    ) -> Dict[str, List[str]]:
        """Which members have not completed a program's prerequisites.

        Returns ``{user_id: [names of the prerequisite programs not yet
        completed]}``, with members who have finished all of them left out. A
        prerequisite counts only once its enrollment is COMPLETED. An id that
        names no program in this department (a stale clone or import) can never
        be completed and is reported as "a prerequisite program".

        A prerequisite program that is currently inactive is skipped: the
        department decided a deactivated pipeline blocks nobody. It is skipped
        here, at check time, rather than pruned from the stored list, so
        reactivating it makes it a requirement again.

        The one definition behind every enrollment path (``enroll_member``,
        which single, bulk and cohort enrollment all end in), the enroll
        picker's eligibility and cohort roster sync, so they cannot disagree
        about who is eligible.
        """
        prereq_ids = [str(p) for p in (prerequisite_program_ids or [])]
        user_id_strs = [str(u) for u in user_ids]
        if not prereq_ids or not user_id_strs:
            return {}

        name_rows = await self.db.execute(
            select(
                TrainingProgram.id, TrainingProgram.name, TrainingProgram.active
            ).where(
                TrainingProgram.id.in_(prereq_ids),
                TrainingProgram.organization_id == str(organization_id),
            )
        )
        prereq_names: Dict[str, str] = {}
        inactive: set[str] = set()
        for row_id, row_name, row_active in name_rows.all():
            if _counts_as_prerequisite(row_active):
                prereq_names[str(row_id)] = row_name
            else:
                inactive.add(str(row_id))
        prereq_ids = [pid for pid in prereq_ids if pid not in inactive]
        if not prereq_ids:
            return {}
        completed_pairs: set[tuple[str, str]] = set()
        if prereq_names:
            completed_result = await self.db.execute(
                select(ProgramEnrollment.user_id, ProgramEnrollment.program_id).where(
                    ProgramEnrollment.user_id.in_(user_id_strs),
                    ProgramEnrollment.program_id.in_(list(prereq_names)),
                    ProgramEnrollment.status == EnrollmentStatus.COMPLETED,
                )
            )
            completed_pairs = {(str(r[0]), str(r[1])) for r in completed_result.all()}

        missing: Dict[str, List[str]] = {}
        for uid in user_id_strs:
            names = [
                prereq_names.get(pid, "a prerequisite program")
                for pid in prereq_ids
                if (uid, pid) not in completed_pairs
            ]
            if names:
                missing[uid] = names
        return missing

    async def notify_officers_enrollment_skipped(
        self,
        organization_id: UUID | str,
        member_name: str,
        program_id: UUID | str,
        program_name: str,
        missing_names: Sequence[str],
    ) -> int:
        """Email the training officers that a member was not enrolled in a
        pipeline automatically because a prerequisite is unfinished.

        Email only: an operational notice acted on in business hours, never a
        text (pitfall #18). Recipients are the members holding
        ``training.manage`` who take Training officer duties email — the same
        resolver and email kind as the provider course-match notice. Returns
        the number of emails sent. Never raises: the conversion that skipped
        the enrollment is already done, and a mail failure must not undo it.
        """
        import html

        from app.core.config import settings
        from app.models.user import Organization
        from app.services.email_policy import (
            EmailKind,
            department_required_kinds,
            recipients_for,
        )
        from app.services.email_service import EmailService, wrap_email_body
        from app.services.email_theme import ACCENT_AMBER, action
        from app.services.external_course_mapping import training_officers

        sent = 0
        try:
            org = await self.db.get(Organization, str(organization_id))
            officers = recipients_for(
                await training_officers(self.db, str(organization_id)),
                EmailKind.TRAINING_DUTIES,
                department_required_kinds(org),
            )
            if not officers:
                return 0
            missing = ", ".join(missing_names)
            url = f"{settings.FRONTEND_URL.rstrip('/')}/training/programs/{program_id}"
            lead = (
                f"{member_name} was not enrolled in {program_name} automatically "
                f"because they have not completed its prerequisite: {missing}."
            )
            follow_up = (
                "Enroll them by hand once the prerequisite is complete, or "
                "enroll them in the prerequisite first."
            )
            body = (
                f"<p>{html.escape(lead)}</p><p>{html.escape(follow_up)}</p>"
                + action(html.escape(url), "Open the pipeline")
            )
            html_body = wrap_email_body(
                org,
                "Automatic enrollment skipped",
                body,
                header_color=ACCENT_AMBER,
                chip="Action required",
            )
            # A subject is a header: a line break in a name would end it.
            subject = " ".join(
                f"Not enrolled automatically: {member_name} - {program_name}".split()
            )
            email_service = EmailService(organization=org)
            for officer in officers:
                try:
                    delivered, _ = await email_service.send_email(
                        to_emails=[officer.email],
                        subject=subject,
                        html_body=html_body,
                        text_body=f"{lead}\n\n{follow_up}\n\n{url}\n",
                        db=self.db,
                        template_type="auto_enrollment_prerequisite_skipped",
                    )
                    sent += 1 if delivered else 0
                except Exception as exc:
                    logger.error(
                        f"Enrollment-skipped email to officer {officer.id} failed: "
                        f"{exc}"
                    )
        except Exception as exc:
            logger.error(f"Enrollment-skipped notice failed: {exc}")
        return sent

    async def get_enrollment_eligibility(
        self,
        program_id: UUID,
        organization_id: UUID | str,
    ) -> Optional[List[dict]]:
        """
        For every member of the org, decide whether they can be enrolled in this
        program right now, and if not, why. Mirrors the hard gates enforced by
        ``bulk_enroll_members`` so the enroll picker can surface eligibility up
        front instead of failing on submit:

          * ``enrolled``      — already enrolled in *this* program, active or
                                on hold
          * ``prerequisite``  — hasn't completed a required prerequisite program
          * ``concurrent``    — active in another program and this one forbids
                                concurrent enrollment
          * ``eligible``      — none of the above

        The program's target position/roles are intentionally NOT gated here —
        they remain advisory. Returns None if the program doesn't exist.
        """
        program = await self.get_program_by_id(program_id, organization_id)
        if not program:
            return None

        users_result = await self.db.execute(
            select(User).where(
                User.organization_id == str(organization_id),
                User.deleted_at.is_(None),
                User.status.notin_(DEPARTED_STATUSES),
            )
        )
        users = users_result.scalars().all()
        user_id_strs = [str(u.id) for u in users]

        # Already actively enrolled in THIS program.
        enrolled_result = await self.db.execute(
            select(ProgramEnrollment.user_id, ProgramEnrollment.status).where(
                ProgramEnrollment.program_id == str(program_id),
                ProgramEnrollment.status.in_(
                    [EnrollmentStatus.ACTIVE, EnrollmentStatus.ON_HOLD]
                ),
            )
        )
        enrolled_rows = enrolled_result.all()
        enrolled_ids = {str(row[0]) for row in enrolled_rows}
        on_hold_ids = {
            str(row[0]) for row in enrolled_rows if row[1] == EnrollmentStatus.ON_HOLD
        }

        # Missing prerequisites — per user, the specific programs not yet done.
        missing_prereqs = await self.missing_prerequisites(
            program.prerequisite_program_ids, user_id_strs, organization_id
        )

        # Active in another program — a soft advisory, NOT a block. A member can
        # be in several programs at once (e.g. onboarding courses); we only note
        # it when this program prefers one-at-a-time so the officer has a
        # heads-up, and they can enroll anyway.
        concurrent_ids: set[str] = set()
        if not program.allows_concurrent_enrollment and user_id_strs:
            active_any_result = await self.db.execute(
                select(ProgramEnrollment.user_id)
                .join(TrainingProgram)
                .where(
                    ProgramEnrollment.user_id.in_(user_id_strs),
                    ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
                    TrainingProgram.organization_id == str(organization_id),
                )
            )
            concurrent_ids = {str(row[0]) for row in active_any_result.all()}

        results: List[dict] = []
        for user in users:
            uid = str(user.id)
            # Hard gates first: already in this program, or missing a prereq.
            if uid in enrolled_ids:
                status, reason, eligible = (
                    "enrolled",
                    (
                        "Already enrolled in this program, on hold"
                        if uid in on_hold_ids
                        else "Already enrolled in this program"
                    ),
                    False,
                )
            elif uid in missing_prereqs:
                status, reason, eligible = (
                    "prerequisite",
                    prerequisite_refusal(missing_prereqs[uid]),
                    False,
                )
            elif uid in concurrent_ids:
                # Advisory only — still eligible to enroll.
                status, reason, eligible = (
                    "concurrent",
                    "Also enrolled in another program",
                    True,
                )
            else:
                status, reason, eligible = "eligible", None, True
            results.append(
                {
                    "user_id": user.id,
                    "first_name": user.first_name,
                    "last_name": user.last_name,
                    "preferred_name": user.preferred_name,
                    "membership_number": user.membership_number,
                    "eligible": eligible,
                    "status": status,
                    "reason": reason,
                }
            )

        # Eligible first, then alphabetical by the name the picker shows —
        # the preferred name when one is set — then last name.
        results.sort(
            key=lambda r: (
                not r["eligible"],
                (r["preferred_name"] or r["first_name"] or "").lower(),
                (r["last_name"] or "").lower(),
            )
        )
        return results

    async def _ensure_program_loaded(self, enrollment: ProgramEnrollment) -> None:
        """Load ``enrollment.program`` before the row is handed to the API.

        ProgramEnrollmentResponse carries the nested programme, so Pydantic
        reads the relationship during FastAPI's response validation — after the
        endpoint's last await. Left unloaded, that read is an implicit lazy load
        outside greenlet_spawn: the mutation has already committed and the
        caller still gets a 500 (MissingGreenlet). ``Session.refresh(obj)``
        does not cover it — refreshing the row leaves an unloaded relationship
        unloaded — so every mutation path that returns an enrollment calls this.

        Reads are a no-op: an already-loaded relationship costs no query, and a
        non-ORM stand-in (unit tests mock the session) is not inspectable and is
        left alone.
        """
        state = sa_inspect(enrollment, raiseerr=False)
        if state is None or "program" not in state.unloaded:
            return
        await self.db.refresh(enrollment, ["program"])

    async def get_member_enrollments(
        self,
        user_id: UUID | str,
        organization_id: UUID | str,
        status: Optional[str] = None,
    ) -> List[ProgramEnrollment]:
        """
        Get all program enrollments for a member
        """
        query = (
            select(ProgramEnrollment)
            .options(
                selectinload(ProgramEnrollment.program),
                selectinload(ProgramEnrollment.current_phase),
            )
            .join(TrainingProgram)
            .where(
                ProgramEnrollment.user_id == str(user_id),
                TrainingProgram.organization_id == str(organization_id),
            )
        )

        if status:
            query = query.where(ProgramEnrollment.status == status)

        result = await self.db.execute(
            query.order_by(ProgramEnrollment.enrolled_at.desc()).execution_options(
                populate_existing=True
            )
        )
        return list(result.scalars().all())

    async def get_program_enrollments(
        self,
        program_id: UUID,
        organization_id: UUID | str,
        status: Optional[str] = None,
    ) -> List[Tuple[ProgramEnrollment, User]]:
        """
        Get all enrollments for a program paired with the enrolled member.

        Powers the program detail view's Enrollments tab. Returning the User
        alongside each enrollment lets the API surface member names directly,
        so the UI doesn't render bare user_ids or make N follow-up lookups.
        """
        # Verify the program belongs to the organization
        program = await self.get_program_by_id(program_id, organization_id)
        if not program:
            return []

        query = (
            select(ProgramEnrollment, User)
            .join(User, ProgramEnrollment.user_id == User.id)
            # ProgramEnrollmentResponse carries the nested programme, so
            # serializing without this lazy-loads it mid-await and the endpoint
            # answers 500 (MissingGreenlet). Every method whose result reaches
            # that model has to load it.
            .options(selectinload(ProgramEnrollment.program))
            .where(ProgramEnrollment.program_id == str(program_id))
        )

        if status:
            query = query.where(ProgramEnrollment.status == status)

        query = query.order_by(ProgramEnrollment.enrolled_at.desc())

        result = await self.db.execute(query.execution_options(populate_existing=True))
        return list(result.all())

    async def get_enrollment_by_id(
        self,
        enrollment_id: UUID,
        organization_id: UUID | str,
    ) -> Optional[ProgramEnrollment]:
        """
        Get enrollment by ID with eager loading
        """
        result = await self.db.execute(
            select(ProgramEnrollment)
            .options(
                selectinload(ProgramEnrollment.program),
                selectinload(ProgramEnrollment.current_phase),
                selectinload(ProgramEnrollment.requirement_progress).selectinload(
                    RequirementProgress.requirement
                ),
            )
            .join(TrainingProgram)
            .where(
                ProgramEnrollment.id == str(enrollment_id),
                TrainingProgram.organization_id == str(organization_id),
            )
            # A read after refresh_linked_progress or an auto-reset must see
            # the committed rollup, not the instances the session already
            # holds (expire_on_commit is off).
            .execution_options(populate_existing=True)
        )
        program_enrollment: Optional[ProgramEnrollment] = result.scalar_one_or_none()
        return program_enrollment

    # ==================== Linked Requirements Read Compliance ====================

    async def linked_requirement_ids(self, program_ids: List[str]) -> Dict[str, set]:
        """``{program_id: requirement ids}`` whose progress reads compliance.

        A *linked* requirement is a department requirement a program points
        at — the wizard's "Link existing". It is told apart from one a program
        created for itself by ownership: a requirement some program link owns
        (``owns_requirement``) was created inside a program, applies to nobody
        on the compliance screens, and keeps its program-scoped progress
        ledger — including in a duplicated program, whose links share it
        without owning it. Every other requirement a program links is graded
        live.
        """
        program_ids = [str(p) for p in program_ids]
        if not program_ids:
            return {}
        links = (
            await self.db.execute(
                select(
                    ProgramRequirement.program_id, ProgramRequirement.requirement_id
                ).where(ProgramRequirement.program_id.in_(program_ids))
            )
        ).all()
        requirement_ids = {str(r) for _, r in links}
        if not requirement_ids:
            return {}
        owned = {
            str(r)
            for r in (
                await self.db.execute(
                    select(ProgramRequirement.requirement_id).where(
                        ProgramRequirement.requirement_id.in_(requirement_ids),
                        ProgramRequirement.owns_requirement.is_(True),
                    )
                )
            )
            .scalars()
            .all()
        }
        linked: Dict[str, set] = {}
        for program_id, requirement_id in links:
            if str(requirement_id) not in owned:
                linked.setdefault(str(program_id), set()).add(str(requirement_id))
        return linked

    async def _is_linked_row(self, progress: RequirementProgress) -> bool:
        """Whether ``progress`` is a linked requirement's row (see above)."""
        program_id = (
            await self.db.execute(
                select(ProgramEnrollment.program_id).where(
                    ProgramEnrollment.id == str(progress.enrollment_id)
                )
            )
        ).scalar_one_or_none()
        if program_id is None:
            return False
        linked = await self.linked_requirement_ids([str(program_id)])
        return str(progress.requirement_id) in linked.get(str(program_id), set())

    async def _sync_linked_progress(self, enrollments: List[ProgramEnrollment]) -> set:
        """Write the live compliance result onto each linked progress row.

        The row becomes a projection of ``evaluate_member_requirement_detail``
        — the grader behind the compliance matrix — as of the department's
        today, with the member's graded records, shifts worked, waivers and
        join date, so a member who already holds a linked requirement reads
        credited from enrollment on, and the program and My Training show one
        figure (W26-1). Stored so the enrollment rollup, phase completion and
        the reports reading these rows see it. A WAIVED row is an officer's
        program-level exemption and is left alone. Only active and on-hold
        enrollments follow the live result (``_LIVE_ENROLLMENT_STATUSES``).

        Batched: one load of requirements, members, records, shifts and
        waivers per department per call, however many enrollments. Flushes,
        does not commit. Returns the ids of enrollments whose rows changed.
        """
        live = [e for e in enrollments if e.status in _LIVE_ENROLLMENT_STATUSES]
        if not live:
            return set()
        linked = await self.linked_requirement_ids(
            list({str(e.program_id) for e in live})
        )
        wanted = {
            str(e.id): linked[str(e.program_id)]
            for e in live
            if linked.get(str(e.program_id))
        }
        if not wanted:
            return set()
        rows = [
            row
            for row in (
                await self.db.execute(
                    select(RequirementProgress).where(
                        RequirementProgress.enrollment_id.in_(list(wanted)),
                        RequirementProgress.requirement_id.in_(
                            list(set().union(*wanted.values()))
                        ),
                    )
                )
            )
            .scalars()
            .all()
            if str(row.requirement_id) in wanted[str(row.enrollment_id)]
            and row.status != RequirementProgressStatus.WAIVED
        ]
        if not rows:
            return set()

        by_enrollment = {str(e.id): e for e in live}

        def _org(row: RequirementProgress) -> str:
            return str(by_enrollment[str(row.enrollment_id)].organization_id)

        changed: set = set()
        for org_id in {_org(r) for r in rows}:
            org_rows = [r for r in rows if _org(r) == org_id]
            requirements = {
                str(req.id): req
                for req in (
                    await self.db.execute(
                        select(TrainingRequirement).where(
                            TrainingRequirement.id.in_(
                                list({str(r.requirement_id) for r in org_rows})
                            ),
                            TrainingRequirement.organization_id == org_id,
                        )
                    )
                )
                .scalars()
                .all()
            }
            user_ids = list(
                {str(by_enrollment[str(r.enrollment_id)].user_id) for r in org_rows}
            )
            members = {
                str(u.id): u
                for u in (
                    await self.db.execute(
                        select(User).where(
                            User.id.in_(user_ids), User.organization_id == org_id
                        )
                    )
                )
                .scalars()
                .all()
            }
            today = await resolve_org_today(self.db, org_id)
            include_current, count_excluded = await get_org_month_rules(self.db, org_id)
            records_by_user: Dict[str, list] = {}
            for record in await load_graded_records(
                self.db,
                org_id,
                user_ids,
                list(requirements.values()),
                today,
                include_current,
            ):
                records_by_user.setdefault(str(record.user_id), []).append(record)
            shifts_by_user = await load_credited_shift_dates(
                self.db,
                org_id,
                user_ids,
                list(requirements.values()),
                today,
                include_current,
            )
            evaluations_by_user = await load_evaluation_credits(
                self.db,
                org_id,
                user_ids,
                list(requirements.values()),
                today,
                include_current,
            )
            kt_attempts_by_user = await load_knowledge_test_attempts(
                self.db,
                org_id,
                user_ids,
                list(requirements.values()),
            )
            held_sessions = await load_held_sessions(
                self.db, str(org_id), list(requirements.values())
            )
            waivers_by_user = await fetch_org_waivers(self.db, org_id)
            tier_exemptions = await load_tier_exemptions(self.db, org_id)

            for row in org_rows:
                enrollment = by_enrollment[str(row.enrollment_id)]
                requirement = requirements.get(str(row.requirement_id))
                member = members.get(str(enrollment.user_id))
                if requirement is None or member is None:
                    continue
                ev = evaluate_member_requirement_detail(
                    requirement,
                    records_by_user.get(str(member.id), []),
                    today,
                    waivers=waivers_by_user.get(str(member.id), []),
                    org_include_current_month=include_current,
                    count_excluded_month=count_excluded,
                    join_date=member_join_date(member),
                    shift_dates=shifts_by_user.get(str(member.id), []),
                    evaluation_credits=evaluations_by_user.get(str(member.id), {}),
                    held_sessions=held_sessions,
                    knowledge_test_attempts=kt_attempts_by_user.get(str(member.id), {}),
                )
                if tier_exemptions.exempts(member, requirement):
                    # The compliance screens grade the member on nothing here
                    # (TR2-6), so the program asks nothing of them either.
                    # Decided on every sync, so a tier change brings it back
                    # until the enrollment completes. A completed one stays
                    # completed, as when any other credit later lapses
                    # (_LIVE_ENROLLMENT_STATUSES).
                    ev = replace(
                        ev, status=TrainingStatus.COMPLETED.value, excused=True
                    )
                status, value, pct = compliance_projection(ev)
                if (
                    row.status == status
                    and float(row.progress_value or 0) == value
                    and float(row.progress_percentage or 0) == pct
                ):
                    continue
                now = datetime.now(timezone.utc)
                if status == RequirementProgressStatus.COMPLETED:
                    if row.status != RequirementProgressStatus.COMPLETED:
                        row.completed_at = now
                else:
                    row.completed_at = None
                if status != RequirementProgressStatus.NOT_STARTED:
                    row.started_at = row.started_at or now
                row.status = status
                row.progress_value = value
                row.progress_percentage = pct
                changed.add(str(row.enrollment_id))
        if changed:
            await self.db.flush()
        return changed

    async def refresh_linked_progress(
        self, enrollments: List[ProgramEnrollment]
    ) -> bool:
        """Bring linked rows up to the compliance result before they are shown.

        Called by every read that shows program progress, after its
        permission check. When a row moved, commits, re-rolls the enrollment
        percentage and lets a now-complete phase advance, as a progress
        update would. Returns whether anything changed, so a caller holding
        eager-loaded rows re-reads them.
        """
        changed = await self._sync_linked_progress(list(enrollments))
        if not changed:
            return False
        await self.db.commit()
        for enrollment_id in changed:
            await self._recalculate_enrollment_progress(UUID(enrollment_id))
            await self._maybe_auto_advance_phase(UUID(enrollment_id))
        return True

    async def mark_linked_rows(
        self, program_id: Any, rows: List[RequirementProgress]
    ) -> None:
        """Set ``reads_compliance`` on each row for the response.

        A plain instance attribute, never persisted: it tells the progress
        screens to show the compliance figure in place of officer controls
        the service refuses on a linked row.
        """
        linked = (await self.linked_requirement_ids([str(program_id)])).get(
            str(program_id), set()
        )
        for row in rows:
            row.reads_compliance = str(row.requirement_id) in linked

    # ==================== Progress Tracking Methods ====================

    async def update_requirement_progress(
        self,
        progress_id: UUID | str,
        organization_id: UUID | str,
        updates: RequirementProgressUpdate,
        verified_by: UUID | str | None = None,
        acting_user_id: UUID | str | None = None,
        can_manage: bool = False,
        completion_credit_id: Optional[str] = None,
        enforce_prerequisites: bool = True,
        test_attempt_source: Optional[dict] = None,
        keep_enrollment_completion: bool = False,
        test_passing_score: Optional[float] = None,
    ) -> Tuple[Optional[RequirementProgress], Optional[str]]:
        """
        Update progress on a specific requirement

        ``keep_enrollment_completion``: a completed enrollment is not reopened
        by this write even if its rollup falls below 100% — for corrections
        to source-backed credit (owner decision 2026-11-23).

        ``test_attempt_source`` is merged into the attempt a ``test_score``
        records, so an online knowledge test's attempt can be told apart from
        an officer-entered one (``{"source": "online_test", ...}``).
        ``test_passing_score`` is the mark that attempt froze when it started,
        judged instead of the requirement's current one.

        Authorization: when ``acting_user_id`` is supplied (a member-initiated
        request), the member may only update progress on their own enrollment
        unless ``can_manage`` is True (training officers). System callers omit
        ``acting_user_id`` and are always permitted.

        Returns: (progress, error_message)
        """
        # Get progress with enrollment and program. Locked FOR UPDATE: a
        # member's self-report and an officer's sign-off both read-modify-write
        # the whole progress_notes JSON, so concurrent writers must serialize
        # or the second commit silently drops the first one's changes (same
        # pattern as membership_pipeline_service.get_prospect).
        result = await self.db.execute(
            select(RequirementProgress)
            .options(
                selectinload(RequirementProgress.enrollment).selectinload(
                    ProgramEnrollment.program
                ),
                selectinload(RequirementProgress.requirement),
            )
            .join(ProgramEnrollment)
            .join(TrainingProgram)
            .where(
                RequirementProgress.id == str(progress_id),
                TrainingProgram.organization_id == str(organization_id),
            )
            .with_for_update(of=RequirementProgress)
        )
        progress = result.scalar_one_or_none()

        if not progress:
            return None, "Requirement progress not found"

        # Authorization: a member may only update their own progress; editing
        # or verifying another member's requires training.manage. System
        # callers (acting_user_id is None) bypass this check.
        if (
            acting_user_id is not None
            and not can_manage
            and str(progress.enrollment.user_id) != str(acting_user_id)
        ):
            return None, "You are not authorized to update this training progress"

        # A linked department requirement reads the compliance result (W26-1):
        # nothing accrues on its row and nobody marks it off here. A feed (a
        # shift report, a session, a skills test) is answered by re-reading
        # the compliance result; a person may only waive it for this program,
        # or lift that waiver.
        if await self._is_linked_row(progress):
            return await self._update_linked_row(
                progress, updates, acting_user_id, can_manage=can_manage
            )

        # A member may not self-verify their own pipeline requirements: only a
        # training officer (can_manage) may mark one complete/verified/waived,
        # record a test score, or set a numeric progress value. Otherwise a
        # member could PATCH their own row to 100% and bypass officer review
        # entirely. Members log training through the self-report submission flow,
        # which routes to an officer. System callers (acting_user_id is None) and
        # officers are unaffected.
        if acting_user_id is not None and not can_manage:
            if updates.status is not None and self._satisfied_by_officer(progress):
                return (
                    None,
                    "A training officer has signed off or waived this "
                    "requirement, so only an officer can change its status",
                )
            if updates.checklist_done is not None:
                return (
                    None,
                    "Only a training officer can check off a checklist step",
                )
            if updates.checklist_claimed is not None:
                requirement = progress.requirement
                if (
                    requirement is None
                    or requirement.requirement_type != RequirementType.CHECKLIST
                ):
                    return None, "This requirement is not a checklist"
                stored_claims = {
                    str(item_id)
                    for item_id in (
                        (progress.progress_notes or {}).get("checklist_claimed") or []
                    )
                }
                # Validate only the ids this submission ADDS. The member's UI
                # echoes previously stored claims back on every save, so if an
                # officer has since disabled self-reporting on a claimed step,
                # holding the whole update hostage to that stale claim would
                # leave the member unable to save anything at all. Retracting
                # a claim is always allowed.
                new_claims = [
                    str(item_id)
                    for item_id in updates.checklist_claimed
                    if str(item_id) not in stored_claims
                ]
                if new_claims and progress.status in (
                    RequirementProgressStatus.COMPLETED,
                    RequirementProgressStatus.VERIFIED,
                    RequirementProgressStatus.WAIVED,
                ):
                    return (
                        None,
                        "This requirement is already satisfied and no longer "
                        "accepts self-reported steps",
                    )
                allowed = {
                    item["id"]
                    for item in normalize_checklist_items(requirement.checklist_items)
                    if item["member_visible"] and item["member_can_complete"]
                }
                if any(item_id not in allowed for item_id in new_claims):
                    return (
                        None,
                        "One or more checklist steps cannot be completed by a member",
                    )
            if (
                updates.progress_notes is not None
                and "checklist_done" in updates.progress_notes
            ):
                return (
                    None,
                    "Only a training officer can update checklist progress notes",
                )
            if updates.test_score is not None:
                return None, "Only a training officer can record a test score"
            if updates.progress_value is not None:
                return (
                    None,
                    "Only a training officer can set requirement progress. "
                    "Submit your training for review instead.",
                )
            if updates.status in (
                RequirementProgressStatus.COMPLETED.value,
                RequirementProgressStatus.VERIFIED.value,
                RequirementProgressStatus.WAIVED.value,
            ):
                return (
                    None,
                    "Only a training officer can mark a requirement "
                    "complete or verified",
                )

        # A requirement gated by an unfinished prerequisite can't be signed off
        # yet. Checked before anything is applied so a locked requirement is
        # rejected whole rather than half-updated.
        if enforce_prerequisites:
            locks = await self.prerequisite_locks(
                progress.enrollment_id, progress.enrollment.program_id
            )
            blockers = locks.get(str(progress.requirement_id))
            if blockers:
                return None, self._locked_message(blockers)

        # Update status
        if updates.status:
            try:
                status = RequirementProgressStatus(updates.status)
            except ValueError:
                return None, f"Invalid status: {updates.status}"

            progress.status = status

            if status == RequirementProgressStatus.NOT_STARTED:
                progress.progress_percentage = 0.0
                progress.completed_at = None
            elif status == RequirementProgressStatus.IN_PROGRESS:
                if not progress.started_at:
                    progress.started_at = datetime.now(timezone.utc)
                # Reverting from a completed/verified state — no longer done.
                # The percentage has to come back with it. The satisfied
                # branches below pin it to 100, and leaving it there let a
                # reverted requirement keep counting as fully done in the
                # enrollment rollup, which averages per-requirement
                # percentages — so the header read "7 of 13 complete" beside
                # 65%, the count and the bar disagreeing about the same row.
                progress.completed_at = None
                progress.progress_percentage = self._derived_percentage(progress)
            elif status in (
                RequirementProgressStatus.COMPLETED,
                RequirementProgressStatus.VERIFIED,
                RequirementProgressStatus.WAIVED,
            ):
                # Any satisfied state counts fully toward the enrollment rollup.
                # This is what lets non-numeric requirements (checklist, skills
                # evaluation, certification, knowledge test) advance progress
                # when an officer marks them done — previously only
                # hours/shifts/calls, which accrue a numeric progress_value,
                # ever moved progress_percentage off 0.
                progress.progress_percentage = 100.0
                progress.completed_at = datetime.now(timezone.utc)
                if verified_by:
                    progress.verified_by = str(verified_by)
                    progress.verified_at = datetime.now(timezone.utc)

        # Knowledge/skills test score entry: an officer records a score and
        # pass/fail is derived from the requirement's passing_score (default 70).
        # The raw score + attempt history live in progress_notes; a pass completes
        # the requirement (which then rolls up and can advance the phase). This is
        # the lightweight groundwork for a fuller test-taking feature later.
        if updates.test_score is not None:
            requirement = progress.requirement

            # Enforce the attempt cap: once all attempts are used and the
            # requirement isn't already satisfied, no further scores are accepted.
            prior_attempts = len(
                (progress.progress_notes or {}).get("test_attempts", [])
            )
            already_done = progress.status in (
                RequirementProgressStatus.COMPLETED,
                RequirementProgressStatus.VERIFIED,
            )
            max_attempts = getattr(requirement, "max_attempts", None)
            if max_attempts and prior_attempts >= max_attempts and not already_done:
                return (
                    None,
                    f"Maximum attempts ({max_attempts}) reached for this test",
                )

            if test_passing_score is not None:
                threshold = test_passing_score
            elif requirement is not None and requirement.passing_score is not None:
                threshold = requirement.passing_score
            else:
                threshold = 70.0
            passed = updates.test_score >= threshold

            notes = copy.deepcopy(progress.progress_notes or {})
            attempts = notes.get("test_attempts", [])
            attempts.append(
                {
                    "score": updates.test_score,
                    "passed": passed,
                    "recorded_at": datetime.now(timezone.utc).isoformat(),
                    "recorded_by": str(verified_by) if verified_by else None,
                    **(test_attempt_source or {}),
                }
            )
            notes["test_attempts"] = attempts
            notes["latest_score"] = updates.test_score
            notes["passing_score"] = threshold
            notes["passed"] = passed
            progress.progress_notes = notes

            if passed:
                progress.status = RequirementProgressStatus.COMPLETED
                progress.progress_percentage = 100.0
                progress.completed_at = datetime.now(timezone.utc)
                if verified_by:
                    progress.verified_by = str(verified_by)
                    progress.verified_at = datetime.now(timezone.utc)
            else:
                # Failed attempt — recorded, but the requirement is not complete.
                if not progress.started_at:
                    progress.started_at = datetime.now(timezone.utc)
                if progress.status != RequirementProgressStatus.IN_PROGRESS:
                    progress.status = RequirementProgressStatus.IN_PROGRESS
                progress.completed_at = None
                progress.progress_percentage = self._derived_percentage(progress)

        # Checklist step sign-off: the officer sends the full set of ticked
        # steps and the percentage is ticked/total, which is what turns a
        # checklist from an all-or-nothing item into something a member can
        # watch fill up. Officer-only steps are in the denominator — they are
        # real work, and leaving them out would let the requirement read 100%
        # while the background check was still outstanding.
        if updates.checklist_done is not None:
            requirement = progress.requirement
            if (
                requirement is None
                or requirement.requirement_type != RequirementType.CHECKLIST
            ):
                return None, "This requirement is not a checklist"

            done = prune_done_ids(requirement.checklist_items, updates.checklist_done)
            completed, total = checklist_progress(requirement.checklist_items, done)
            if total == 0:
                return None, "This checklist has no steps to check off"

            notes = copy.deepcopy(progress.progress_notes or {})
            notes["checklist_done"] = done
            # Validated or unchecked items are no longer pending review.
            claimed = prune_done_ids(
                requirement.checklist_items, notes.get("checklist_claimed")
            )
            notes["checklist_claimed"] = [
                item_id for item_id in claimed if item_id not in done
            ]
            progress.progress_notes = notes
            progress.progress_value = float(completed)
            progress.progress_percentage = completed / total * 100
            progress.status = self._checklist_status(completed, total)

            if completed and not progress.started_at:
                progress.started_at = datetime.now(timezone.utc)
            if completed == total:
                progress.completed_at = datetime.now(timezone.utc)
                if verified_by:
                    progress.verified_by = str(verified_by)
                    progress.verified_at = datetime.now(timezone.utc)
            else:
                progress.completed_at = None

        # A member's self-report is evidence for an officer to review; it does
        # not count toward progress until the officer checks the step above.
        if updates.checklist_claimed is not None:
            requirement = progress.requirement
            claimed = prune_done_ids(
                requirement.checklist_items, updates.checklist_claimed
            )
            done_ids = set((progress.progress_notes or {}).get("checklist_done") or [])
            notes = copy.deepcopy(progress.progress_notes or {})
            notes["checklist_claimed"] = [
                item_id for item_id in claimed if item_id not in done_ids
            ]
            progress.progress_notes = notes

        # Update progress value
        if updates.progress_value is not None:
            progress.progress_value = updates.progress_value

            # Fetch waivers to adjust required values
            enrollment = progress.enrollment
            user_waivers = await fetch_user_waivers(
                self.db,
                str(enrollment.program.organization_id),
                str(enrollment.user_id),
            )

            # Determine evaluation window from enrollment period, on the
            # department's calendar: the UTC date of an evening enrollment is
            # the next day, which would drop that evening's completions.
            org_tz = await resolve_scheduling_timezone(
                self.db, enrollment.program.organization_id
            )
            enroll_start = (
                local_date(enrollment.enrolled_at, org_tz)
                if enrollment.enrolled_at
                else today_in(org_tz)
            )
            enroll_end = enrollment.target_completion_date or today_in(org_tz)

            # Calculate percentage based on requirement type (with waiver adjustment)
            requirement = progress.requirement
            if (
                requirement.requirement_type == RequirementType.HOURS
                and requirement.required_hours
            ):
                adj_required, _, _ = (
                    adjust_required(
                        requirement.required_hours,
                        enroll_start,
                        enroll_end,
                        user_waivers,
                        str(requirement.id),
                        period_months=get_rolling_period_months(requirement),
                    )
                    if user_waivers
                    else (requirement.required_hours, 0, 0)
                )
                progress.progress_percentage = min(
                    100.0,
                    (
                        (updates.progress_value / adj_required) * 100
                        # Leave can excuse the whole enrollment, which leaves
                        # nothing owed.
                        if adj_required > 0
                        else 100.0
                    ),
                )
            elif (
                requirement.requirement_type == RequirementType.SHIFTS
                and requirement.required_shifts
            ):
                adj_required, _, _ = (
                    adjust_required(
                        requirement.required_shifts,
                        enroll_start,
                        enroll_end,
                        user_waivers,
                        str(requirement.id),
                        period_months=get_rolling_period_months(requirement),
                        whole_units=True,
                    )
                    if user_waivers
                    else (requirement.required_shifts, 0, 0)
                )
                progress.progress_percentage = min(
                    100.0,
                    (
                        (updates.progress_value / adj_required) * 100
                        # A prorated shift or call target can round down to
                        # zero, which the member has already met.
                        if adj_required > 0
                        else 100.0
                    ),
                )
            elif (
                requirement.requirement_type == RequirementType.CALLS
                and requirement.required_calls
            ):
                adj_required, _, _ = (
                    adjust_required(
                        requirement.required_calls,
                        enroll_start,
                        enroll_end,
                        user_waivers,
                        str(requirement.id),
                        period_months=get_rolling_period_months(requirement),
                        whole_units=True,
                    )
                    if user_waivers
                    else (requirement.required_calls, 0, 0)
                )
                progress.progress_percentage = min(
                    100.0,
                    (
                        (updates.progress_value / adj_required) * 100
                        # A prorated shift or call target can round down to
                        # zero, which the member has already met.
                        if adj_required > 0
                        else 100.0
                    ),
                )
            elif evaluation_target := _evaluation_requirement_target(requirement):
                adj_required, _, _ = (
                    adjust_required(
                        evaluation_target,
                        enroll_start,
                        enroll_end,
                        user_waivers,
                        str(requirement.id),
                        period_months=get_rolling_period_months(requirement),
                        # Evaluated shifts and calls, transports and refusals
                        # are counts, prorated like shifts and calls: never
                        # part of one.
                        whole_units=True,
                    )
                    if user_waivers
                    else (evaluation_target, 0, 0)
                )
                progress.progress_percentage = min(
                    100.0,
                    (
                        (updates.progress_value / adj_required) * 100
                        # A prorated count can round down to zero, which the
                        # member has already met.
                        if adj_required > 0
                        else 100.0
                    ),
                )
            elif (
                requirement.requirement_type == RequirementType.COURSES
                and requirement.required_courses
            ):
                # progress_value is the count of required courses completed;
                # percentage is that count over the number required. (Course-count
                # requirements are not waiver-adjusted.)
                total_required = len(requirement.required_courses)
                if total_required > 0:
                    progress.progress_percentage = min(
                        100.0, (updates.progress_value / total_required) * 100
                    )

            # Auto-complete if reached 100%
            if (
                progress.progress_percentage or 0.0
            ) >= 100.0 and progress.status != RequirementProgressStatus.COMPLETED:
                progress.status = RequirementProgressStatus.COMPLETED
                progress.completed_at = datetime.now(timezone.utc)
            elif (
                acting_user_id is not None
                and not updates.status
                and progress.status == RequirementProgressStatus.COMPLETED
                and (progress.progress_percentage or 0.0) < 100.0
            ):
                # An officer typed a figure below the target. A correction to a
                # source (acting_user_id None) reopens through
                # _reopen_if_below_target, which also tells the officers.
                progress.status = RequirementProgressStatus.IN_PROGRESS
                progress.completed_at = None
            elif (
                updates.status is None
                and updates.progress_value > 0
                and progress.status == RequirementProgressStatus.NOT_STARTED
            ):
                # Feeds such as a finalized class credit hours without naming a
                # status, and "Not started" beside 12 of 16 hours is wrong.
                progress.status = RequirementProgressStatus.IN_PROGRESS
                if not progress.started_at:
                    progress.started_at = datetime.now(timezone.utc)

        # Update notes. progress_notes is a whole-dict replacement for officers
        # and system callers, but a member's update is merged: officer-recorded
        # keys (checklist sign-offs, test attempts) are carried over from the
        # stored value so a member note edit can neither wipe nor forge them.
        # Built as a fresh deep copy so SQLAlchemy sees the JSON column change
        # (shared nested references would make old == new and skip the UPDATE).
        if updates.progress_notes is not None:
            new_notes = copy.deepcopy(updates.progress_notes)
            if acting_user_id is not None and not can_manage:
                stored_notes = progress.progress_notes or {}
                for key in OFFICER_PROGRESS_NOTE_KEYS:
                    if key in stored_notes:
                        new_notes[key] = copy.deepcopy(stored_notes[key])
                    else:
                        new_notes.pop(key, None)
            progress.progress_notes = new_notes

        # Update verification
        if verified_by:
            progress.verified_by = str(verified_by)
            progress.verified_at = datetime.now(timezone.utc)

        progress.updated_at = datetime.now(timezone.utc)
        await self.db.commit()
        await self.db.refresh(progress)
        enrollment_id = progress.enrollment_id

        # Recalculate enrollment progress
        await self._recalculate_enrollment_progress(
            enrollment_id,
            completion_credit_id=completion_credit_id,
            keep_completed=keep_enrollment_completion,
        )

        # Auto-advance phases whose requirements are now complete (no-op for
        # non-phased programs and phases flagged for manual advancement)
        await self._maybe_auto_advance_phase(enrollment_id)

        # Re-read before returning: the recalculation rolls back when its
        # best-effort milestone step fails, which expires this row, and the
        # endpoint serializes it straight after (MissingGreenlet, a 500 on a
        # change that was already saved).
        await self.db.refresh(progress)
        return progress, None

    @staticmethod
    def _satisfied_by_officer(progress: RequirementProgress) -> bool:
        """Whether an officer verified or waived this requirement.

        ``verified_by`` covers the officer who marked it plainly complete:
        the sign-off stamps it, and automatic credit does not.
        """
        if progress.status in (
            RequirementProgressStatus.VERIFIED,
            RequirementProgressStatus.WAIVED,
        ):
            return True
        return (
            progress.status == RequirementProgressStatus.COMPLETED
            and progress.verified_by is not None
        )

    async def _update_linked_row(
        self,
        progress: RequirementProgress,
        updates: RequirementProgressUpdate,
        acting_user_id: UUID | str | None,
        can_manage: bool = False,
    ) -> Tuple[Optional[RequirementProgress], Optional[str]]:
        """``update_requirement_progress`` for a linked requirement's row."""
        # Waiving a linked requirement, or lifting the waiver, is an officer's
        # call. Checked here because these rows never reach the member rules
        # in update_requirement_progress.
        if acting_user_id is not None and not can_manage:
            return None, LINKED_PROGRESS_REFUSAL
        enrollment = (
            await self.db.execute(
                select(ProgramEnrollment).where(
                    ProgramEnrollment.id == str(progress.enrollment_id)
                )
            )
        ).scalar_one()
        if acting_user_id is not None:
            requested = updates.model_dump(exclude_unset=True)
            status = requested.get("status")
            status = getattr(status, "value", status)
            waived = RequirementProgressStatus.WAIVED.value
            current = getattr(progress.status, "value", progress.status)
            if set(requested) - {"status", "verified_by"} or status is None:
                return None, LINKED_PROGRESS_REFUSAL
            if status != waived and current != waived:
                return None, LINKED_PROGRESS_REFUSAL
            if status == waived:
                # Phase gates and the rollup read the percentage, so a waived
                # item left at 0% still blocked the member. Who waived it is
                # recorded as on any other sign-off.
                progress.status = RequirementProgressStatus.WAIVED
                progress.progress_percentage = 100.0
                progress.completed_at = datetime.now(timezone.utc)
                progress.verified_by = str(acting_user_id)
                progress.verified_at = datetime.now(timezone.utc)
            else:
                # Lifting a waiver hands the row back to the compliance result.
                progress.status = RequirementProgressStatus.NOT_STARTED
                progress.progress_percentage = 0.0
                progress.completed_at = None
                progress.verified_by = None
                progress.verified_at = None
            await self.db.commit()
            await self._recalculate_enrollment_progress(UUID(str(enrollment.id)))
            await self._maybe_auto_advance_phase(UUID(str(enrollment.id)))
        await self.refresh_linked_progress([enrollment])
        await self.db.refresh(progress)
        return progress, None

    async def _get_org_scoped_progress(
        self, progress_id: Any, organization_id: UUID | str, *, lock: bool = False
    ) -> Optional[RequirementProgress]:
        """Fetch a requirement-progress row, scoped to the org via its program.

        ``lock``: for a read-then-write of ``progress_value`` (crediting and
        reversing). The row is locked, and re-read rather than answered from
        the session's copy, so two credits at once cannot both start from the
        same value and lose one (Pitfall #27).
        """
        query = (
            select(RequirementProgress)
            .join(ProgramEnrollment)
            .join(TrainingProgram)
            .where(
                RequirementProgress.id == str(progress_id),
                TrainingProgram.organization_id == str(organization_id),
            )
        )
        if lock:
            query = query.with_for_update(of=RequirementProgress).execution_options(
                populate_existing=True
            )
        result = await self.db.execute(query)
        requirement_progress: Optional[RequirementProgress] = (
            result.scalar_one_or_none()
        )
        return requirement_progress

    async def apply_requirement_credit(
        self,
        progress_id: Any,
        organization_id: UUID | str,
        source_type: ProgressCreditSource,
        source_id: str,
        units: float,
        verified_by: UUID | str | None = None,
        applied_by: UUID | str | None = None,
        progress_notes: Optional[Dict] = None,
        mark_in_progress: bool = False,
        mark_completed: bool = False,
        acting_user_id: UUID | str | None = None,
        can_manage: bool = False,
        restate: bool = False,
        keep_enrollment_completion: bool = False,
    ) -> Tuple[Optional[RequirementProgress], Optional[str]]:
        """Idempotently apply source-backed progress to a requirement.

        Positive ``units`` accrue numeric progress. A zero-unit credit may mark a
        status-based requirement complete when ``mark_completed`` is true, making
        that sign-off reversible through the same ledger. The ledger's unique key
        is (progress_id, source_type, source_id). If that
        source has already been credited to this requirement, the call is a no-op
        that returns the current progress — a retry, an external re-sync, or a
        re-finalized session lands here and changes nothing, so a single real
        training can never be counted twice. Otherwise the ledger row is written
        and the accrual is applied through ``update_requirement_progress`` (so
        percentage, auto-completion, enrollment rollup, and phase advancement all
        run exactly as for any other feed).

        ``restate`` is for a caller whose source has *changed* rather than been
        replayed — a reopened training session re-finalized with corrected
        hours. It reverses the recorded credit and applies the new figure, so
        the correction reaches the pipeline instead of being swallowed by the
        idempotency above. Identical units are still a no-op. Leave it false for
        ordinary feeds: replay safety is the default for a reason.

        ``progress_notes`` and ``mark_in_progress`` pass through to the updater so
        richer feeds (shift completion tracks call-type history and forces the
        row to IN_PROGRESS) keep their behavior while gaining idempotency.

        Returns (progress, error). Feed callers should route source-backed
        accruals and sign-offs through here rather than mutating progress directly.
        """
        if units is None or units < 0 or (units == 0 and not mark_completed):
            return None, None

        restated_from_completed = False
        progress = await self._get_org_scoped_progress(
            progress_id, organization_id, lock=True
        )
        if progress is None:
            return None, "Requirement progress not found"

        # A linked department requirement accrues nothing from a feed: it
        # reads the compliance result, which already counts the record or
        # shift behind this credit (W26-1). No ledger row is written, so
        # nothing is left to reverse.
        if await self._is_linked_row(progress):
            enrollment = (
                await self.db.execute(
                    select(ProgramEnrollment).where(
                        ProgramEnrollment.id == str(progress.enrollment_id)
                    )
                )
            ).scalar_one()
            if (
                acting_user_id is not None
                and not can_manage
                and str(enrollment.user_id) != str(acting_user_id)
            ):
                return None, "You are not authorized to update this training progress"
            await self.refresh_linked_progress([enrollment])
            await self.db.refresh(progress)
            return progress, None

        # Preserve the authorization boundary of the real progress updater.
        # Feed callers handling a user request must identify that user; otherwise
        # the downstream updater treats the write as a trusted system action.
        if (
            acting_user_id is not None
            and not can_manage
            # Read, not walked to through the relationship: the row above was
            # loaded without it.
            and str(
                await self.db.scalar(
                    select(ProgramEnrollment.user_id).where(
                        ProgramEnrollment.id == str(progress.enrollment_id)
                    )
                )
            )
            != str(acting_user_id)
        ):
            return None, "You are not authorized to update this training progress"

        # A locking read: under REPEATABLE READ a plain one answers from the
        # transaction's snapshot and can miss a credit committed meanwhile.
        existing = await self.db.execute(
            select(RequirementProgressCredit)
            .where(
                RequirementProgressCredit.progress_id == str(progress_id),
                RequirementProgressCredit.source_type == source_type,
                RequirementProgressCredit.source_id == str(source_id),
            )
            .with_for_update()
        )
        existing_credit = existing.scalar_one_or_none()
        if existing_credit is not None:
            if not restate or float(existing_credit.units or 0) == float(units):
                # Already credited from this source — the idempotent no-op that
                # makes the feeds safe to replay.
                return progress, None

            # A restating caller is not replaying, it is correcting: the source
            # still exists but now says a different number. Plain idempotency
            # would drop the correction on the floor, which is how a reopened
            # and re-finalized session left the member's training record showing
            # the corrected hours while the pipeline kept the original figure.
            if await self._credited_last_cycle(progress, existing_credit):
                # The corrected work belongs to a cycle already closed.
                existing_credit.units = float(units)
                await self.db.commit()
                return progress, None
            # Reverse the old units through the normal reversal path — so the
            # requirement percentage, enrollment rollup and phase state all
            # unwind exactly as they accrued — then fall through and apply the
            # new ones as a fresh credit.
            restated_from_completed = _status_value(progress.status) == (
                RequirementProgressStatus.COMPLETED.value
            )
            _, revoke_error = await self.revoke_requirement_credit(
                progress_id=progress_id,
                organization_id=organization_id,
                source_type=source_type,
                source_id=source_id,
                verified_by=verified_by,
                # Decided once the corrected figure is on, below.
                reopen_below_target=False,
            )
            if revoke_error:
                return None, revoke_error
            # The reversal committed, which released the lock: take it again.
            progress = await self._get_org_scoped_progress(
                progress_id, organization_id, lock=True
            )
            if progress is None:
                return None, "Requirement progress not found"

        phase_before_id = None
        if mark_completed:
            phase_before_result = await self.db.execute(
                select(ProgramEnrollment.current_phase_id).where(
                    ProgramEnrollment.id == str(progress.enrollment_id)
                )
            )
            phase_before_id = phase_before_result.scalar_one_or_none()

        # Insert the ledger row first: the DB unique constraint — not the check
        # above — is the real guard, catching a duplicate that races in from a
        # concurrent request on a separate session.
        ledger = RequirementProgressCredit(
            progress_id=str(progress_id),
            source_type=source_type,
            source_id=str(source_id),
            units=float(units),
            applied_by=str(applied_by) if applied_by else None,
            previous_status=(
                str(getattr(progress.status, "value", progress.status))
                if mark_completed and progress.status is not None
                else None
            ),
            phase_before_id=str(phase_before_id) if phase_before_id else None,
        )
        self.db.add(ledger)
        try:
            await self.db.flush()
        except IntegrityError:
            await self.db.rollback()
            return progress, None

        new_value = float(progress.progress_value or 0) + float(units)
        update_kwargs: Dict[str, Any] = {"progress_value": new_value}
        if mark_in_progress:
            update_kwargs["status"] = RequirementProgressStatus.IN_PROGRESS.value
        if mark_completed:
            update_kwargs["status"] = RequirementProgressStatus.COMPLETED.value
        if progress_notes is not None:
            update_kwargs["progress_notes"] = progress_notes
        result = await self.update_requirement_progress(
            progress_id=progress.id,
            organization_id=organization_id,
            updates=RequirementProgressUpdate(**update_kwargs),
            verified_by=verified_by,
            completion_credit_id=str(ledger.id) if mark_completed else None,
            acting_user_id=acting_user_id,
            can_manage=can_manage,
            # Logged numeric progress reflects work that already happened and
            # must accrue even while the requirement is gated. Source-backed
            # sign-offs remain subject to the same lock as manual sign-offs.
            enforce_prerequisites=mark_completed,
            keep_enrollment_completion=(
                restated_from_completed or keep_enrollment_completion
            ),
        )
        if restated_from_completed and result[0] is not None:
            # A correction that left the member below the target reopens the
            # requirement; one that stays above it changes nothing (the
            # requirement stayed COMPLETED through the restate, so its
            # completed_at is the original).
            if await self._reopen_if_below_target(result[0].id, organization_id):
                result = (
                    await self._get_org_scoped_progress(progress_id, organization_id),
                    None,
                )
        if mark_completed:
            phase_after_result = await self.db.execute(
                select(ProgramEnrollment.current_phase_id).where(
                    ProgramEnrollment.id == str(progress.enrollment_id)
                )
            )
            phase_after_id = phase_after_result.scalar_one_or_none()
            if str(phase_after_id or "") != str(phase_before_id or ""):
                ledger.phase_after_id = str(phase_after_id) if phase_after_id else None
                await self.db.commit()
        return result

    async def _credited_last_cycle(
        self, progress: RequirementProgress, credit: RequirementProgressCredit
    ) -> bool:
        """Whether ``credit`` was written before the enrollment's last reset.

        A reset blanks progress and keeps the ledger, so that old work is not
        credited again to the new cycle. Reversing such a credit must not take
        its units off work done since.
        """
        row = (
            await self.db.execute(
                select(
                    ProgramEnrollment.cycle_started_at, ProgramEnrollment.enrolled_at
                ).where(ProgramEnrollment.id == str(progress.enrollment_id))
            )
        ).first()
        if row is None or not row[0] or not credit.created_at or row[0] == row[1]:
            return False
        # MySQL hands back naive UTC; a value just set in this session is aware.
        credited, started = (
            value if value.tzinfo else value.replace(tzinfo=timezone.utc)
            for value in (credit.created_at, row[0])
        )
        return bool(credited < started)

    async def _phase_still_in_program(
        self, phase_id: Optional[str], program_id: Any
    ) -> bool:
        """Whether a credit's ``phase_before_id`` can still be restored.

        ``requirement_progress_credits.phase_before_id`` has no foreign key, and
        ``delete_program_phase`` keeps a requirement's progress (and its
        credits) when another phase still links the requirement. Restoring a
        phase that is gone would point ``current_phase_id`` at nothing, which
        its foreign key refuses at commit, failing the whole reversal. No
        phase at all (``None``) is always restorable.
        """
        if phase_id is None:
            return True
        found = await self.db.execute(
            select(ProgramPhase.id).where(
                ProgramPhase.id == str(phase_id),
                ProgramPhase.program_id == str(program_id),
            )
        )
        return found.scalar_one_or_none() is not None

    async def _reopen_if_below_target(
        self, progress_id: Any, organization_id: UUID | str
    ) -> bool:
        """Move a completed requirement a correction left short back to in progress.

        Owner decision 2026-11-23: when a correction to source-backed credit (a
        shift report fixed, a session re-finalized, a record voided) takes a
        member below a requirement they had completed, the requirement goes
        back to IN_PROGRESS and ``completed_at`` is cleared. Certificates
        already issued, the enrollment's completion and phase advancement are
        not touched, and the training officers are told so.

        Only COMPLETED reopens: VERIFIED and WAIVED are an officer's explicit
        decision and stand. "Below" is the row's own percentage, which the
        updater recalculates from ``progress_value`` for every requirement with
        a numeric target; a requirement with none stays at 100 and is never
        reopened here. Returns whether it reopened; a second identical
        correction finds the row already in progress and does nothing.
        """
        progress = await self._get_org_scoped_progress(
            progress_id, organization_id, lock=True
        )
        if progress is None or _status_value(progress.status) != (
            RequirementProgressStatus.COMPLETED.value
        ):
            return False
        if float(progress.progress_percentage or 0) >= 100.0:
            return False
        progress.status = RequirementProgressStatus.IN_PROGRESS
        progress.completed_at = None
        progress.updated_at = datetime.now(timezone.utc)
        enrollment_id = str(progress.enrollment_id)
        await self.db.commit()
        # The rollup clears the requirement's completion-notice stamp, so a
        # later restore is announced as a completion again.
        await self._recalculate_enrollment_progress(enrollment_id, keep_completed=True)

        from app.services.program_requirement_reopen import (
            notify_requirement_reopened,
        )

        row = (
            await self.db.execute(
                select(RequirementProgress)
                .options(
                    selectinload(RequirementProgress.enrollment).selectinload(
                        ProgramEnrollment.program
                    ),
                    selectinload(RequirementProgress.requirement),
                )
                .where(RequirementProgress.id == str(progress_id))
            )
        ).scalar_one()
        await notify_requirement_reopened(
            self.db, row, row.enrollment, row.enrollment.program, row.requirement
        )
        return True

    async def revoke_requirement_credit(
        self,
        progress_id: Any,
        organization_id: UUID | str,
        source_type: ProgressCreditSource,
        source_id: str,
        verified_by: UUID | str | None = None,
        reopen_below_target: bool = True,
    ) -> Tuple[Optional[RequirementProgress], Optional[str]]:
        """Reverse a single previously-applied credit: drop its ledger row and
        subtract its units back off the requirement (floored at 0), re-running
        the normal recompute so the enrollment rollup and phase state follow.

        Idempotent — reversing a credit that was never recorded is a no-op. This
        is the primitive an officer's "un-apply" action builds on.

        Taking units off a completed requirement that leaves it below its
        target reopens it (``_reopen_if_below_target``); the enrollment's
        completion and phase are kept. ``reopen_below_target`` False defers
        that to a caller about to apply a corrected figure (a restate), so a
        correction that stays above the target changes nothing.
        """
        progress = await self._get_org_scoped_progress(
            progress_id, organization_id, lock=True
        )
        if progress is None:
            return None, "Requirement progress not found"

        # Locking, like the row above: a reversal that raced another to the
        # same credit must find it gone, not subtract its units a second time.
        credit_result = await self.db.execute(
            select(RequirementProgressCredit)
            .where(
                RequirementProgressCredit.progress_id == str(progress_id),
                RequirementProgressCredit.source_type == source_type,
                RequirementProgressCredit.source_id == str(source_id),
            )
            .with_for_update()
        )
        credit = credit_result.scalar_one_or_none()
        if credit is None:
            return progress, None
        if await self._credited_last_cycle(progress, credit):
            await self.db.delete(credit)
            await self.db.commit()
            return progress, None

        units = float(credit.units or 0)
        was_completed = _status_value(progress.status) == (
            RequirementProgressStatus.COMPLETED.value
        )
        previous_status = credit.previous_status
        phase_before_id = credit.phase_before_id
        phase_after_id = credit.phase_after_id
        if units == 0:
            # Only qualifications created by this exact completion are removed;
            # pre-existing and manually managed operator records have no id.
            from app.models.apparatus import ApparatusOperator

            await self.db.execute(
                delete(ApparatusOperator).where(
                    ApparatusOperator.completion_credit_id == str(credit.id)
                )
            )
        await self.db.delete(credit)
        await self.db.flush()

        new_value = max(0.0, float(progress.progress_value or 0) - units)
        update_kwargs: Dict[str, Any] = {"progress_value": new_value}
        if units == 0:
            # A zero-unit row represents a source-backed sign-off for a
            # status-based requirement. Keep the requirement complete while
            # another source still supports it; otherwise undo the sign-off.
            remaining_result = await self.db.execute(
                select(RequirementProgressCredit.id)
                .where(
                    RequirementProgressCredit.progress_id == str(progress_id),
                    RequirementProgressCredit.units == 0,
                )
                .limit(1)
            )
            if remaining_result.scalar_one_or_none() is None:
                update_kwargs["status"] = (
                    previous_status or RequirementProgressStatus.NOT_STARTED.value
                )
        result = await self.update_requirement_progress(
            progress_id=progress.id,
            organization_id=organization_id,
            updates=RequirementProgressUpdate(**update_kwargs),
            verified_by=verified_by,
            # Reversal is bookkeeping, not a new sign-off. Blocking it after
            # deleting the ledger row would leave progress and its audit trail
            # inconsistent.
            enforce_prerequisites=False,
            # Taking hours back reopens at most the requirement, never the
            # enrollment. A sign-off reversal (zero units) keeps its old rule.
            keep_enrollment_completion=units > 0,
        )
        if units > 0 and was_completed and reopen_below_target and result[0]:
            await self._reopen_if_below_target(result[0].id, organization_id)
            result = (
                await self._get_org_scoped_progress(progress_id, organization_id),
                None,
            )
        if units == 0 and phase_after_id:
            phase_result = await self.db.execute(
                select(ProgramEnrollment).where(
                    ProgramEnrollment.id == str(progress.enrollment_id)
                )
            )
            enrollment = phase_result.scalar_one_or_none()
            # Do not overwrite a later manual or legitimate phase change.
            if (
                enrollment
                and str(enrollment.current_phase_id) == str(phase_after_id)
                and await self._phase_still_in_program(
                    phase_before_id, enrollment.program_id
                )
            ):
                enrollment.current_phase_id = phase_before_id
                await self.db.commit()
        return result

    async def reverse_credits_for_source_except(
        self,
        organization_id: UUID | str,
        source_id: str,
        keep_progress_ids: set,
        source_type: Optional[ProgressCreditSource] = None,
        verified_by: UUID | str | None = None,
    ) -> int:
        """Reverse this source's credits everywhere it no longer feeds.

        ``reverse_credits_for_source`` un-applies a source entirely, for a void
        or a reversed approval. This is the reconciling variant: the source is
        still valid but the set of requirements it feeds has *changed*, so
        anything it credited outside the current set is stale and has to come
        back off.

        Two things reach this. A training session whose program, requirement or
        category linkage was corrected during a reopen now feeds different
        requirement rows, and the old ones carry a different ``progress_id`` —
        so restating the new destinations would leave the old credit standing
        and the member counted twice. And a member corrected down to zero hours
        never reaches the crediting call at all (it is gated on positive
        hours), so their previous credit would simply survive the correction.

        Returns the number of credits reversed.
        """
        filters = [
            RequirementProgressCredit.source_id == str(source_id),
            TrainingProgram.organization_id == str(organization_id),
        ]
        if source_type is not None:
            filters.append(RequirementProgressCredit.source_type == source_type)

        result = await self.db.execute(
            select(
                RequirementProgressCredit.progress_id,
                RequirementProgressCredit.source_type,
            )
            .join(
                RequirementProgress,
                RequirementProgressCredit.progress_id == RequirementProgress.id,
            )
            .join(
                ProgramEnrollment,
                RequirementProgress.enrollment_id == ProgramEnrollment.id,
            )
            .join(
                TrainingProgram,
                ProgramEnrollment.program_id == TrainingProgram.id,
            )
            .where(*filters)
        )

        keep = {str(pid) for pid in keep_progress_ids}
        reversed_count = 0
        for progress_id, row_source_type in result.all():
            if str(progress_id) in keep:
                continue
            _, error = await self.revoke_requirement_credit(
                progress_id=progress_id,
                organization_id=organization_id,
                source_type=row_source_type,
                source_id=str(source_id),
                verified_by=verified_by,
            )
            if error is None:
                reversed_count += 1
        return reversed_count

    async def reverse_credits_for_source(
        self,
        organization_id: UUID | str,
        source_id: str,
        source_type: Optional[ProgressCreditSource] = None,
        verified_by: UUID | str | None = None,
        user_id: Optional[Any] = None,
    ) -> int:
        """Un-apply every pipeline credit that a given source record produced.

        A single training record or submission can have fanned out credit to
        several requirements (e.g. an imported course that matched two programs).
        When an officer voids that record or reverses its approval, all of those
        credits must come back off — this finds each ledger row keyed on
        ``source_id`` (scoped to the org, optionally narrowed to one source type)
        and reverses it through ``revoke_requirement_credit``. Returns the number
        of credits reversed.

        ``user_id`` narrows it to one member's credit — a training session
        credits a whole roster, and removing one attendee takes back only
        theirs. Found by the source, not through a program: the session may
        have been re-linked to another program since it credited this one.
        """
        filters = [
            RequirementProgressCredit.source_id == str(source_id),
            TrainingProgram.organization_id == str(organization_id),
        ]
        if source_type is not None:
            filters.append(RequirementProgressCredit.source_type == source_type)
        if user_id is not None:
            filters.append(ProgramEnrollment.user_id == str(user_id))

        result = await self.db.execute(
            select(
                RequirementProgressCredit.progress_id,
                RequirementProgressCredit.source_type,
            )
            .join(
                RequirementProgress,
                RequirementProgressCredit.progress_id == RequirementProgress.id,
            )
            .join(
                ProgramEnrollment,
                RequirementProgress.enrollment_id == ProgramEnrollment.id,
            )
            .join(
                TrainingProgram,
                ProgramEnrollment.program_id == TrainingProgram.id,
            )
            .where(*filters)
        )
        rows = result.all()

        reversed_count = 0
        for progress_id, credit_source_type in rows:
            _, error = await self.revoke_requirement_credit(
                progress_id=progress_id,
                organization_id=organization_id,
                source_type=credit_source_type,
                source_id=str(source_id),
                verified_by=verified_by,
            )
            if not error:
                reversed_count += 1
        return reversed_count

    async def credit_category_progress(
        self,
        user_id: Any,
        organization_id: UUID,
        category_id: str,
        hours: float,
        is_course_completion: bool = True,
        source_id: Optional[str] = None,
    ) -> int:
        """Advance a member's ACTIVE pipeline requirements that are tagged with
        ``category_id`` from an out-of-band completion — e.g. a course synced from
        an external provider (Vector Solutions, etc.), which lands as a
        ``TrainingRecord`` and would otherwise never touch pipeline progress.

        HOURS requirements accrue ``hours``; COURSES requirements accrue one
        completion. Other requirement types (skills, certification, checklist,
        knowledge test) are left for explicit sign-off. The same completion counts
        toward every active program that requires the category — mirroring how the
        compliance engine credits category-matched hours everywhere.

        Routes each accrual through ``apply_requirement_credit`` (keyed on the
        originating record via ``source_id``) so percentage, auto-completion,
        enrollment rollup, and phase advancement all run — and, crucially, a
        re-synced record cannot double-credit. Returns the number of requirement
        rows advanced.
        """
        if hours <= 0 and not is_course_completion:
            return 0

        enrollments_result = await self.db.execute(
            select(ProgramEnrollment)
            .join(TrainingProgram)
            .where(
                ProgramEnrollment.user_id == str(user_id),
                ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
                TrainingProgram.organization_id == str(organization_id),
            )
        )
        enrollments = enrollments_result.scalars().all()
        if not enrollments:
            return 0

        advanced = 0
        for enrollment in enrollments:
            rows_result = await self.db.execute(
                select(RequirementProgress, TrainingRequirement)
                .join(
                    TrainingRequirement,
                    RequirementProgress.requirement_id == TrainingRequirement.id,
                )
                .where(
                    RequirementProgress.enrollment_id == enrollment.id,
                    json_array_contains(TrainingRequirement.category_ids, category_id),
                )
            )
            for progress, requirement in rows_result.all():
                # Only requirements an officer has opted into external credit for
                # may be auto-satisfied by an import; the rest need in-house
                # delivery (a linked session, a skills test, or manual sign-off).
                if not getattr(requirement, "allows_external_credit", False):
                    continue
                if requirement.requirement_type == RequirementType.HOURS:
                    increment = float(hours)
                elif (
                    requirement.requirement_type == RequirementType.COURSES
                    and is_course_completion
                ):
                    increment = 1.0
                else:
                    continue
                if increment <= 0:
                    continue

                if source_id:
                    # Key the credit on the imported record so re-syncing the
                    # same record is an idempotent no-op — cannot double-credit.
                    _, error = await self.apply_requirement_credit(
                        progress_id=progress.id,
                        organization_id=organization_id,
                        source_type=ProgressCreditSource.EXTERNAL_IMPORT,
                        source_id=str(source_id),
                        units=increment,
                    )
                else:
                    # No source record to key on (defensive; the import feed
                    # always passes one). Accrue directly without a ledger entry
                    # rather than invent a colliding key that would silently drop
                    # legitimate later accruals.
                    new_value = float(progress.progress_value or 0) + increment
                    _, error = await self.update_requirement_progress(
                        progress_id=progress.id,
                        organization_id=organization_id,
                        updates=RequirementProgressUpdate(progress_value=new_value),
                    )
                if error:
                    logger.error(
                        f"External pipeline feed failed: user={user_id} "
                        f"requirement={requirement.id}: {error}"
                    )
                else:
                    advanced += 1
        return advanced

    async def _resolve_apply_target(
        self,
        user_id: Any,
        organization_id: UUID | str,
        program_id: Any,
        requirement_id: Any,
        completed_on: Optional[date] = None,
    ) -> Tuple[Optional[Any], Optional[str]]:
        """Resolve the (progress, requirement) row an officer would apply training
        to, or an error explaining why it can't be applied. Shared by the
        pre-flight validator and the apply itself so both judge eligibility the
        same way. Returns (row, None) or (None, error_message).

        ``completed_on`` is the training's completion date. A requirement with a
        freshness window rejects a missing date because freshness cannot be
        verified."""
        enrollment_result = await self.db.execute(
            select(ProgramEnrollment)
            .join(TrainingProgram)
            .where(
                ProgramEnrollment.user_id == str(user_id),
                ProgramEnrollment.program_id == str(program_id),
                ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
                TrainingProgram.organization_id == str(organization_id),
            )
        )
        enrollment = enrollment_result.scalar_one_or_none()
        if not enrollment:
            return None, "Member is not actively enrolled in this program"

        row_result = await self.db.execute(
            select(RequirementProgress, TrainingRequirement)
            .join(
                TrainingRequirement,
                RequirementProgress.requirement_id == TrainingRequirement.id,
            )
            .where(
                RequirementProgress.enrollment_id == enrollment.id,
                RequirementProgress.requirement_id == str(requirement_id),
            )
        )
        row = row_result.first()
        if row is None:
            return None, "That requirement is not part of this member's enrollment"

        # A requirement with a freshness window rejects an old completion even
        # on an explicit officer sign-off: "CPR within the last 180 days" is the
        # point of the requirement, so crediting a three-year-old record would
        # quietly defeat it. An undated completion must fail closed when a
        # window is configured because its freshness cannot be verified.
        _, requirement = row
        if requirement.requirement_type in EVALUATION_REQUIREMENT_TARGETS:
            # Counted from submitted shift evaluations; a training record is
            # neither an evaluated shift nor a transport, and the status
            # sign-off path below would otherwise mark it complete outright.
            return None, (
                "That requirement is credited by shift evaluations, not by "
                "training records"
            )
        # The department's date: a completion from exactly N days ago is still
        # inside the window for the evening hours when UTC has moved on.
        cutoff = recency_cutoff(
            requirement, await resolve_org_today(self.db, organization_id)
        )
        if cutoff is not None:
            if completed_on is None:
                return None, (
                    "That training has no completion date, so it can't be credited "
                    f"toward this requirement's {requirement.recency_days}-day window."
                )
            if completed_on < cutoff:
                return None, (
                    f"That training was completed on {long_date(completed_on)}, "
                    f"outside this requirement's {requirement.recency_days}-day "
                    "window — it can't be credited toward it."
                )
        return row, None

    async def validate_apply_target(
        self,
        user_id: Any,
        organization_id: UUID | str,
        program_id: Any,
        requirement_id: Any,
        completed_on: Optional[date] = None,
    ) -> Tuple[bool, Optional[str]]:
        """Pre-flight check: can this training be applied to this requirement?
        Lets a caller reject an invalid target BEFORE committing a side effect
        (e.g. approving a submission), so we never half-apply. Returns
        (ok, error_message)."""
        _, error = await self._resolve_apply_target(
            user_id, organization_id, program_id, requirement_id, completed_on
        )
        return error is None, error

    async def apply_training_to_requirement(
        self,
        user_id: Any,
        organization_id: UUID | str,
        program_id: Any,
        requirement_id: Any,
        hours: float,
        verified_by: UUID | str | None = None,
        source_id: Optional[str] = None,
        completed_on: Optional[date] = None,
    ) -> Tuple[bool, Optional[str]]:
        """Apply a completed training toward one specific pipeline requirement for
        a member's ACTIVE enrollment — an explicit officer action (e.g. crediting a
        make-up session that had no scheduled training date, or a self-reported
        completion).

        Unlike the automatic import feed, this is a deliberate sign-off, so it is
        NOT gated by the requirement's ``allows_external_credit`` flag. Numeric
        requirements accrue the hours (HOURS) or one unit (COURSES/SHIFTS/CALLS);
        status-based requirements (certification, skills, checklist, knowledge
        test) are marked complete. Runs through ``update_requirement_progress`` so
        percentage, auto-completion, rollup, and phase advancement all fire.

        It is, however, gated by the requirement's freshness window. An officer
        may waive delivery method, but not the "must be within the last N days"
        rule that defines the requirement; an undated completion therefore
        cannot satisfy a freshness window.

        Returns ``(applied, error_message)``.
        """
        row, error = await self._resolve_apply_target(
            user_id, organization_id, program_id, requirement_id, completed_on
        )
        # Every error return carries row=None, so this is the error branch.
        if row is None:
            return False, error

        progress, requirement = row
        rtype = requirement.requirement_type
        if rtype == RequirementType.HOURS:
            units: Optional[float] = float(hours)
        elif rtype in (
            RequirementType.COURSES,
            RequirementType.SHIFTS,
            RequirementType.CALLS,
        ):
            units = 1.0
        else:
            units = None

        if units is not None:
            # Numeric accrual — route through the credit ledger, keyed on the
            # originating record/submission, so applying the same source twice
            # (e.g. re-approving a submission) cannot double-count. When no
            # source id is supplied, accrue directly.
            if source_id:
                _, error = await self.apply_requirement_credit(
                    progress_id=progress.id,
                    organization_id=organization_id,
                    source_type=ProgressCreditSource.OFFICER_APPLY,
                    source_id=str(source_id),
                    units=units,
                    verified_by=verified_by,
                    applied_by=verified_by,
                )
            else:
                new_value = float(progress.progress_value or 0) + units
                _, error = await self.update_requirement_progress(
                    progress_id=progress.id,
                    organization_id=organization_id,
                    updates=RequirementProgressUpdate(progress_value=new_value),
                    verified_by=verified_by,
                )
        else:
            # Certification / skills / checklist / knowledge-test: the officer is
            # signing off that this training satisfies the requirement. When a
            # source is available, record a zero-unit completion in the ledger so
            # reversing that source can also reverse the status-based sign-off.
            if source_id:
                _, error = await self.apply_requirement_credit(
                    progress_id=progress.id,
                    organization_id=organization_id,
                    source_type=ProgressCreditSource.OFFICER_APPLY,
                    source_id=str(source_id),
                    units=0.0,
                    verified_by=verified_by,
                    applied_by=verified_by,
                    mark_completed=True,
                )
            else:
                _, error = await self.update_requirement_progress(
                    progress_id=progress.id,
                    organization_id=organization_id,
                    updates=RequirementProgressUpdate(status="completed"),
                    verified_by=verified_by,
                )
        if error:
            return False, error
        return True, None

    @staticmethod
    def _clamp_day(year: int, month: int, day: int) -> date:
        """Build a date, clamping the day to the month's last valid day so a
        fixed anchor (e.g. day 30 or 31) never raises in a short month, and
        Feb 29 falls back to Feb 28 in a non-leap year."""
        last_day = calendar.monthrange(year, month)[1]
        return date(year, month, min(day, last_day))

    @classmethod
    def _add_months(cls, base: date, months: int) -> date:
        """Return `base` shifted forward by `months`, clamping the day."""
        total = (base.year * 12 + (base.month - 1)) + months
        year, month0 = divmod(total, 12)
        return cls._clamp_day(year, month0 + 1, base.day)

    @classmethod
    def _compute_next_recert_date(
        cls, program: TrainingProgram, base: date
    ) -> Optional[date]:
        """Next auto-reset date for an enrollment on this program, strictly
        after `base` (the enrollment date, or the last reset). Returns None when
        the program has no usable recert config.

        With a fixed anchor month/day the reset lands on that calendar date
        (e.g. NREMT's March 30) at the program's cadence; without one it rolls
        forward by the interval from `base`.
        """
        if not getattr(program, "recert_enabled", False):
            return None

        interval = program.recert_interval_months
        anchor_month = program.recert_anchor_month
        anchor_day = program.recert_anchor_day

        if anchor_month and anchor_day:
            # Number of whole years between resets (a 24-month cycle → every 2nd
            # anchor date). Defaults to yearly when no interval is set.
            interval_years = max(1, round((interval or 12) / 12))
            anchor = cls._clamp_day(base.year, anchor_month, anchor_day)
            if anchor <= base:
                anchor = cls._clamp_day(base.year + 1, anchor_month, anchor_day)
            if interval_years > 1:
                anchor = cls._clamp_day(
                    anchor.year + interval_years - 1, anchor_month, anchor_day
                )
            return anchor

        if interval:
            return cls._add_months(base, interval)
        return None

    @staticmethod
    def _blank_progress(row: RequirementProgress) -> None:
        """Zero a progress row back to a fresh, not-started state (for a new
        recert cycle) — clears the tally, the completion/verification stamps,
        and any recorded test attempts."""
        row.status = RequirementProgressStatus.NOT_STARTED
        row.progress_value = 0.0
        row.progress_percentage = 0.0
        row.progress_notes = None
        row.started_at = None
        row.completed_at = None
        row.verified_at = None
        row.verified_by = None
        row.verification_notes = None
        # A fresh cycle owes its own reminders and its own completion message.
        row.due_warning_sent_for = None
        row.due_warning_days_before = None
        row.overdue_notice_sent_for = None
        row.completion_notice_sent_at = None

    async def reset_requirement_progress(
        self,
        progress_id: UUID,
        organization_id: UUID | str,
    ) -> Tuple[Optional[RequirementProgress], Optional[str]]:
        """
        Reset a single member's progress on one requirement to not-started
        (start a new cycle). Recomputes the enrollment rollup afterward.
        Returns (progress, error_message).
        """
        result = await self.db.execute(
            select(RequirementProgress)
            .options(selectinload(RequirementProgress.requirement))
            .join(ProgramEnrollment)
            .join(TrainingProgram)
            .where(
                RequirementProgress.id == str(progress_id),
                TrainingProgram.organization_id == str(organization_id),
            )
        )
        progress = result.scalar_one_or_none()
        if not progress:
            return None, "Requirement progress not found"

        self._blank_progress(progress)
        await self.db.commit()

        enrollment_id = progress.enrollment_id
        await self._recalculate_enrollment_progress(UUID(str(enrollment_id)))
        await self.db.refresh(progress)
        return progress, None

    async def _get_program_for_enrollment(
        self, enrollment: ProgramEnrollment
    ) -> Optional[TrainingProgram]:
        """Load the parent program for an enrollment (for recert config)."""
        result = await self.db.execute(
            select(TrainingProgram).where(
                TrainingProgram.id == str(enrollment.program_id)
            )
        )
        training_program: Optional[TrainingProgram] = result.scalar_one_or_none()
        return training_program

    async def _perform_enrollment_reset(
        self,
        enrollment: ProgramEnrollment,
        program: Optional[TrainingProgram],
        today: Optional[date] = None,
    ) -> None:
        """Core reset mutation shared by the manual and automatic paths: blank
        every requirement row, return the member to ACTIVE at the first phase,
        and — for recert-enabled programs — advance the recert deadline so the
        next cycle is scheduled. The caller owns the commit."""
        rows_result = await self.db.execute(
            select(RequirementProgress).where(
                RequirementProgress.enrollment_id == str(enrollment.id)
            )
        )
        for row in rows_result.scalars().all():
            self._blank_progress(row)

        # Re-anchor to the first phase for phased programs.
        first_phase_result = await self.db.execute(
            select(ProgramPhase.id)
            .where(ProgramPhase.program_id == str(enrollment.program_id))
            .order_by(ProgramPhase.phase_number)
            .limit(1)
        )
        first_phase_id = first_phase_result.scalar_one_or_none()

        # The new cycle earns its milestones again.
        from app.services.program_milestones import clear_for_new_cycle

        await clear_for_new_cycle(self.db, enrollment.id)

        # Whole seconds, as the credit ledger's server-set timestamps are, so
        # a credit written in this same second counts as the new cycle's.
        now = datetime.now(timezone.utc).replace(microsecond=0)
        enrollment.status = EnrollmentStatus.ACTIVE
        enrollment.progress_percentage = 0.0
        enrollment.withdrawn_at = None
        enrollment.withdrawal_reason = None
        enrollment.completed_at = None
        enrollment.completion_reason = None
        enrollment.current_phase_id = first_phase_id
        # Anchor pace/behind-schedule heuristics to the fresh cycle and clear the
        # prior deadline-warning bookkeeping so warnings can fire for the new one.
        enrollment.cycle_started_at = now
        enrollment.deadline_warning_sent = False
        enrollment.deadline_warning_sent_at = None

        if today is None:
            today = await resolve_org_today(self.db, enrollment.organization_id)

        # The new cycle gets the program's time limit again. A deadline already
        # behind it would expire the member at the next load.
        time_limit = getattr(program, "time_limit_days", None)
        if time_limit:
            enrollment.target_completion_date = today + timedelta(days=time_limit)
        elif (
            enrollment.target_completion_date
            and enrollment.target_completion_date < today
        ):
            enrollment.target_completion_date = None

        # Schedule the next recert deadline (from today) so the cycle repeats, and
        # move the completion target to it so the member isn't instantly "overdue".
        if program is not None and getattr(program, "recert_enabled", False):
            enrollment.last_recert_reset_at = now
            next_reset = self._compute_next_recert_date(program, today)
            enrollment.next_recert_reset_at = next_reset
            if next_reset is not None:
                enrollment.target_completion_date = next_reset

    async def reset_enrollment_progress(
        self,
        enrollment_id: UUID,
        organization_id: UUID | str,
    ) -> Tuple[Optional[ProgramEnrollment], Optional[str]]:
        """
        Start a fresh cycle for a whole enrollment: reset every requirement's
        progress, put the member back to ACTIVE at the first phase, and zero the
        overall percentage. Returns (enrollment, error_message).
        """
        # Fetch the enrollment and its program together (one query) so the reset
        # doesn't need a follow-up lookup for the recert config.
        result = await self.db.execute(
            select(ProgramEnrollment, TrainingProgram)
            .join(TrainingProgram, ProgramEnrollment.program_id == TrainingProgram.id)
            .where(
                ProgramEnrollment.id == str(enrollment_id),
                TrainingProgram.organization_id == str(organization_id),
            )
        )
        row = result.first()
        if row is None:
            return None, "Enrollment not found"

        enrollment, program = row
        await self._perform_enrollment_reset(enrollment, program)

        await self.db.commit()
        await self.db.refresh(enrollment)
        await self._ensure_program_loaded(enrollment)
        await self._safe_notify_recert_reset(enrollment, program)
        return enrollment, None

    async def withdraw_enrollment(
        self,
        enrollment_id: UUID,
        organization_id: UUID | str,
        acting_user_id: UUID | str,
        can_manage: bool,
        reason: Optional[str] = None,
    ) -> Tuple[Optional[ProgramEnrollment], Optional[str]]:
        """
        Withdraw a member from a program (soft — sets status WITHDRAWN and keeps
        the record for history). A member may withdraw their own enrollment; an
        officer with training.manage may withdraw anyone's. Withdrawn enrollments
        drop off the member's active dashboard and stop generating warnings, and
        the member can be re-enrolled later. Returns (enrollment, error_message).
        """
        result = await self.db.execute(
            select(ProgramEnrollment)
            .join(TrainingProgram)
            .where(
                ProgramEnrollment.id == str(enrollment_id),
                TrainingProgram.organization_id == str(organization_id),
            )
        )
        enrollment = result.scalar_one_or_none()
        if not enrollment:
            return None, "Enrollment not found"

        if str(enrollment.user_id) != str(acting_user_id) and not can_manage:
            return None, "Not authorized to withdraw this enrollment"

        # Idempotent: already withdrawn is not an error.
        if enrollment.status == EnrollmentStatus.WITHDRAWN:
            await self._ensure_program_loaded(enrollment)
            return enrollment, None

        # Self-service withdrawal is only valid while an enrollment is still
        # in progress. Finalized outcomes are official records and may only be
        # changed by an officer with training.manage.
        if not can_manage and enrollment.status not in {
            EnrollmentStatus.ACTIVE,
            EnrollmentStatus.ON_HOLD,
        }:
            return None, "Not authorized to withdraw a finalized enrollment"

        withdrawn_at = datetime.now(timezone.utc)

        if not can_manage:
            # Do not turn the status check above into a check-then-update race.
            # Progress recalculation may finalize the enrollment in another
            # transaction after our read, so make the allowed source states part
            # of the UPDATE itself and require it to have matched.
            values = {
                "status": EnrollmentStatus.WITHDRAWN,
                "withdrawn_at": withdrawn_at,
            }
            if reason:
                values["withdrawal_reason"] = reason
            withdrawal = await self.db.execute(
                update(ProgramEnrollment)
                .where(
                    ProgramEnrollment.id == str(enrollment_id),
                    ProgramEnrollment.status.in_(
                        (EnrollmentStatus.ACTIVE, EnrollmentStatus.ON_HOLD)
                    ),
                )
                .values(**values)
                .execution_options(synchronize_session=False)
            )
            if rows_affected(withdrawal) != 1:
                return None, "Not authorized to withdraw a finalized enrollment"

            # Keep the already-loaded return object in sync without marking it
            # dirty: a normal assignment here would emit an unconditional ORM
            # UPDATE at commit and defeat the compare-and-set above.
            for field, value in values.items():
                set_committed_value(enrollment, field, value)
        else:
            enrollment.status = EnrollmentStatus.WITHDRAWN
            enrollment.withdrawn_at = withdrawn_at
            # An officer may withdraw a completed enrollment; the reason it
            # was completed no longer describes it (the audit log keeps it).
            enrollment.completion_reason = None
            if reason:
                enrollment.withdrawal_reason = reason

        await self.db.commit()
        await self._release_training_seats(
            enrollment.program_id, [enrollment.user_id], organization_id
        )
        await self.db.refresh(enrollment)
        await self._ensure_program_loaded(enrollment)
        return enrollment, None

    async def complete_enrollment_manually(
        self,
        enrollment_id: UUID | str,
        organization_id: UUID | str,
        reason: str,
        completed_by: Optional[UUID | str] = None,
    ) -> Tuple[Optional[ProgramEnrollment], Optional[str], int]:
        """An officer marks a member's whole enrollment complete by hand.

        For a pipeline the rollup will not finish — every required item
        retired — or a member the department has decided is done, whether or
        not every required item is met. Returns
        ``(enrollment, error, unmet_required_count)``; the count is how many
        required items the member had not met, which the endpoint audits with
        the officer's reason.

        ON_HOLD is allowed as well as ACTIVE. The rollup refuses ON_HOLD
        because nobody chose that completion; here an officer does, and a
        member paused while waiting for exactly this sign-off is the case the
        action exists for. WITHDRAWN, FAILED and EXPIRED are outcomes on record
        and are reopened through their own paths first.

        Completion goes through ``_claim_completion`` and
        ``_after_enrollment_completed`` — the same write and the same side
        effects as an automatic completion. Requirement progress is untouched:
        what the member had not met stays unmet on record. The trimmed
        ``reason`` is stored on the enrollment (``completion_reason``) by the
        claim itself; the endpoint audits it as well.
        """
        # Locked so two officers, or an officer and the rollup, serialize on
        # the row (pitfall #27); the claim re-checks the status in its own
        # WHERE clause besides. Org-scoped through the program, as the other
        # enrollment actions are (pitfall #14).
        result = await self.db.execute(
            select(ProgramEnrollment)
            .join(TrainingProgram, TrainingProgram.id == ProgramEnrollment.program_id)
            .where(
                ProgramEnrollment.id == str(enrollment_id),
                TrainingProgram.organization_id == str(organization_id),
            )
            .with_for_update(of=ProgramEnrollment)
            .execution_options(populate_existing=True)
        )
        enrollment = result.scalar_one_or_none()
        if not enrollment:
            return None, "Enrollment not found", 0

        if enrollment.status not in MANUALLY_COMPLETABLE_STATUSES:
            current = getattr(enrollment.status, "value", enrollment.status)
            if enrollment.status == EnrollmentStatus.COMPLETED:
                message = "This enrollment is already complete"
            else:
                message = (
                    "Only an active or on-hold enrollment can be marked "
                    f"complete; this one is {str(current).replace('_', ' ')}"
                )
            return None, message, 0

        unmet = await self._unmet_required_count(enrollment.id, enrollment.program_id)

        if not await self._claim_completion(
            enrollment.id,
            MANUALLY_COMPLETABLE_STATUSES,
            completion_reason=reason.strip(),
        ):
            return None, "This enrollment is already complete", 0

        await self.db.commit()
        await self._after_enrollment_completed(enrollment, completed_by=completed_by)
        await self.db.refresh(enrollment)
        await self._ensure_program_loaded(enrollment)
        return enrollment, None, unmet

    async def _unmet_required_count(self, enrollment_id: Any, program_id: Any) -> int:
        """How many of a program's counting (required, active) items this
        enrollment has not met — met meaning 100%, the rollup's own test, and a
        missing progress row counting as unmet as it does in
        ``_is_phase_complete``. ``program_id`` must come from an org-scoped
        read (pitfall #14)."""
        required_ids = set(
            await self.get_required_requirement_ids(program_id=program_id)
        )
        if not required_ids:
            return 0
        result = await self.db.execute(
            select(RequirementProgress.requirement_id).where(
                RequirementProgress.enrollment_id == str(enrollment_id),
                RequirementProgress.requirement_id.in_(required_ids),
                RequirementProgress.progress_percentage >= 100.0,
            )
        )
        met = {str(rid) for rid in result.scalars().all()}
        return len(required_ids - met)

    async def _relock_enrollment(self, enrollment: ProgramEnrollment) -> None:
        """Lock this enrollment's row and reload it in place.

        The read-time checks and the weekly sweeps decide on an enrollment
        loaded earlier, and both expire or reset it and notify the member.
        Under REPEATABLE READ that copy can predate the other one's commit, so
        each decided on a state already acted on and the member was told twice
        (TR2-29). A locking read waits for the other transaction and returns
        the row as committed; ``populate_existing`` puts that over the copy
        the session already holds. Re-check the condition after this.
        """
        await self.db.execute(
            select(ProgramEnrollment)
            .where(ProgramEnrollment.id == str(enrollment.id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )

    async def _member_is_current(self, enrollment: ProgramEnrollment) -> bool:
        """Whether the enrolled member is on the roster today and not Retired.

        The sweeps leave a departed member's enrollment as it stood; opening
        its page must not reset or expire it either.
        """
        found = await self.db.execute(
            select(User.id).where(
                User.id == str(enrollment.user_id),
                User.organization_id == str(enrollment.organization_id),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.retired_on.is_(None),
                User.deleted_at.is_(None),
            )
        )
        return found.scalar_one_or_none() is not None

    async def auto_reset_if_due(
        self, enrollment: ProgramEnrollment, today: Optional[date] = None
    ) -> bool:
        """If this enrollment's recert deadline has passed, reset it in place for
        a new cycle. Returns True when a reset occurred. Safe to call on every
        progress load — a no-op when recert is disabled or the date is in the
        future."""
        reset_date = getattr(enrollment, "next_recert_reset_at", None)
        if not reset_date:
            return False
        if today is None:
            today = await resolve_org_today(self.db, enrollment.organization_id)
        if reset_date > today:
            return False
        if not await self._member_is_current(enrollment):
            return False
        # Due on the copy loaded earlier: confirm it on the row as committed,
        # under its lock, before resetting it (TR2-29).
        await self._relock_enrollment(enrollment)
        reset_date = getattr(enrollment, "next_recert_reset_at", None)
        if not reset_date or reset_date > today:
            return False

        # Never auto-resurrect a member who has left, failed, or paused the
        # program (see _RECERTABLE_STATUSES) — that would undo a withdrawal.
        if enrollment.status not in self._RECERTABLE_STATUSES:
            return False

        program = await self._get_program_for_enrollment(enrollment)
        if not program or not getattr(program, "recert_enabled", False):
            return False
        # A deactivated program is kept for its graduates' history; resetting
        # their enrollments would erase the very record it was kept for.
        if getattr(program, "active", True) is False:
            return False

        await self._perform_enrollment_reset(enrollment, program, today=today)
        await self.db.commit()
        await self.db.refresh(enrollment)
        await self._safe_notify_recert_reset(enrollment, program)
        return True

    @staticmethod
    def _is_overdue(enrollment: ProgramEnrollment, today: date) -> bool:
        """Whether an ACTIVE enrollment has run past its completion deadline.

        ``today`` is the department's date: a deadline is the last day the
        member has, on their calendar, not UTC's.
        """
        if enrollment.status != EnrollmentStatus.ACTIVE:
            return False
        target = getattr(enrollment, "target_completion_date", None)
        return bool(target and target < today)

    async def _expire_enrollment(
        self, enrollment: ProgramEnrollment, today: date
    ) -> bool:
        """Move one overdue enrollment to EXPIRED and tell the people affected.

        Returns False, doing nothing, when the row as committed is no longer
        overdue: the sweep or a progress page expired it first (TR2-29), or an
        officer moved its deadline.
        """
        await self._relock_enrollment(enrollment)
        if not self._is_overdue(enrollment, today):
            return False
        enrollment.status = EnrollmentStatus.EXPIRED
        enrollment.updated_at = datetime.now(timezone.utc)
        await self.db.commit()
        await self.db.refresh(enrollment)

        try:
            program = await self._get_program_for_enrollment(enrollment)
            if program:
                await self._notify_enrollment_expired(enrollment, program)
        except Exception as e:
            logger.error(f"Failed to send enrollment-expiry notification: {e}")
        await self._release_training_seats(
            enrollment.program_id, [enrollment.user_id], enrollment.organization_id
        )
        await self.db.refresh(enrollment)
        return True

    async def auto_expire_if_overdue(
        self, enrollment: ProgramEnrollment, today: Optional[date] = None
    ) -> bool:
        """If this enrollment is past its deadline, mark it EXPIRED in place.

        Returns True when it expired. Safe to call on every progress load — the
        same read-time pattern as ``auto_reset_if_due``, so an enrollment nobody
        has swept yet still reports its true state the moment someone opens it.
        """
        if today is None:
            today = await resolve_org_today(self.db, enrollment.organization_id)
        if not self._is_overdue(enrollment, today):
            return False
        if not await self._member_is_current(enrollment):
            return False
        return await self._expire_enrollment(enrollment, today)

    async def run_due_expirations(
        self, organization_id: UUID
    ) -> Tuple[int, Optional[str]]:
        """Expire every enrollment in the organization that has run past its
        completion deadline. Intended for the weekly deadline sweep — the
        read-time check only catches the ones somebody looks at.

        Returns (expired_count, error_message).
        """
        today = await resolve_org_today(self.db, organization_id)
        result = await self.db.execute(
            select(ProgramEnrollment)
            .join(TrainingProgram, ProgramEnrollment.program_id == TrainingProgram.id)
            .join(User, ProgramEnrollment.user_id == User.id)
            .where(
                TrainingProgram.organization_id == str(organization_id),
                # A member who has left or retired keeps their enrollment
                # as it stood.
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.retired_on.is_(None),
                User.deleted_at.is_(None),
                ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
                ProgramEnrollment.target_completion_date.isnot(None),
                ProgramEnrollment.target_completion_date < today,
            )
        )

        count = 0
        for enrollment in result.scalars().all():
            # Re-check per row: the WHERE clause and _is_overdue must agree, and
            # the helper is the single definition of "overdue".
            if not self._is_overdue(enrollment, today):
                continue
            if await self._expire_enrollment(enrollment, today):
                count += 1

        return count, None

    async def reopen_enrollment(
        self,
        enrollment_id: UUID,
        organization_id: UUID | str,
        target_completion_date: Optional[date] = None,
    ) -> Tuple[Optional[ProgramEnrollment], Optional[str]]:
        """Put an expired enrollment back to ACTIVE, optionally on a new
        deadline (an officer granting an extension).

        Without this, EXPIRED would be a state with no way out — the member
        would be stuck and their progress frozen with no officer recourse.
        Progress rows are untouched: the member keeps everything they finished.
        """
        enrollment = await self.get_enrollment_by_id(enrollment_id, organization_id)
        if not enrollment:
            return None, "Enrollment not found"
        if enrollment.status != EnrollmentStatus.EXPIRED:
            return None, "Only an expired enrollment can be reopened"

        today = await resolve_org_today(self.db, organization_id)
        if target_completion_date is not None:
            if target_completion_date < today:
                return None, "The new deadline cannot be in the past"
            enrollment.target_completion_date = target_completion_date
        elif (
            enrollment.target_completion_date
            and enrollment.target_completion_date < today
        ):
            # Reopened on the old date, it would expire again at the next load.
            return None, "The deadline has passed. Set a new one to reopen."

        enrollment.status = EnrollmentStatus.ACTIVE
        # Only an EXPIRED enrollment reaches here, and none should carry a
        # reason; cleared anyway because a reason must never sit on an active
        # enrollment, whatever path left it there.
        enrollment.completion_reason = None
        # Let the warning sweep speak again on the new deadline.
        enrollment.deadline_warning_sent = False
        enrollment.deadline_warning_sent_at = None
        enrollment.updated_at = datetime.now(timezone.utc)
        await self.db.commit()
        await self.db.refresh(enrollment)

        # A member who quietly finished everything while expired should not have
        # to wait for the next progress edit to be marked complete.
        await self._recalculate_enrollment_progress(UUID(str(enrollment.id)))
        await self.db.refresh(enrollment)
        await self._ensure_program_loaded(enrollment)
        return enrollment, None

    async def run_due_recert_resets(
        self, organization_id: UUID | str
    ) -> Tuple[int, Optional[str]]:
        """Auto-reset every enrollment in the organization whose recert deadline
        has passed. Intended for a scheduled sweep, but safe to call on demand.
        Returns (reset_count, error_message)."""
        today = await resolve_org_today(self.db, organization_id)
        # Select the parent program alongside each enrollment so the reset loop
        # doesn't issue a per-enrollment program lookup (N+1). Only recertable
        # statuses are eligible so a withdrawn member is never resurrected.
        result = await self.db.execute(
            select(ProgramEnrollment, TrainingProgram)
            .join(TrainingProgram, ProgramEnrollment.program_id == TrainingProgram.id)
            .join(User, ProgramEnrollment.user_id == User.id)
            .where(
                TrainingProgram.organization_id == str(organization_id),
                # Resetting a departed or retired member would clear progress
                # nobody is there to redo.
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.retired_on.is_(None),
                User.deleted_at.is_(None),
                TrainingProgram.recert_enabled.is_(True),
                # Deactivated programs are kept for their graduates' history.
                TrainingProgram.active.is_(True),
                ProgramEnrollment.status.in_(self._RECERTABLE_STATUSES),
                ProgramEnrollment.next_recert_reset_at.isnot(None),
                ProgramEnrollment.next_recert_reset_at <= today,
            )
        )

        count = 0
        reset_pairs: List[Tuple[ProgramEnrollment, TrainingProgram]] = []
        for enrollment, program in result.all():
            # Defense in depth: the WHERE clause already excludes non-recertable
            # statuses, but enforce the invariant here too so the sweep can never
            # reactivate a member who has left the program.
            if enrollment.status not in self._RECERTABLE_STATUSES:
                continue
            # A progress page may have reset it since the select above
            # (TR2-29): re-check on the row as committed, under its lock.
            await self._relock_enrollment(enrollment)
            reset_date = enrollment.next_recert_reset_at
            if (
                enrollment.status not in self._RECERTABLE_STATUSES
                or reset_date is None
                or reset_date > today
            ):
                continue
            await self._perform_enrollment_reset(enrollment, program, today=today)
            reset_pairs.append((enrollment, program))
            count += 1

        if count:
            await self.db.commit()
            # Notify each member their cycle restarted (after the batch commits).
            for enrollment, program in reset_pairs:
                await self._safe_notify_recert_reset(enrollment, program)
        return count, None

    async def get_required_requirement_ids(
        self,
        program_id: Optional[Any] = None,
        phase_id: Optional[Any] = None,
    ) -> List[str]:
        """The distinct requirement ids that count toward completing a program
        (or one phase of it): linked as *required*, and the requirement itself
        active.

        A deactivated requirement is not required while it stays inactive —
        the same rule compliance grading applies — so it drops out of the
        enrollment percentage, phase completion and advancement, and the
        "N of M" count, all of which read this set. Members' recorded progress
        on it is kept, and it counts again once reactivated.
        ``link_counts_toward_completion`` is the per-link projection of this
        query for callers that already hold the links.

        Progress rows key off ``requirement_id``, and there is no foreign key
        between ``requirement_progress`` and ``program_requirements`` to join on,
        so callers resolve the id set first and filter progress by it.
        """
        query = (
            select(ProgramRequirement.requirement_id)
            .join(
                TrainingRequirement,
                TrainingRequirement.id == ProgramRequirement.requirement_id,
            )
            .where(
                ProgramRequirement.is_required.is_(True),
                TrainingRequirement.active.is_(True),
            )
        )
        if program_id is not None:
            query = query.where(ProgramRequirement.program_id == str(program_id))
        if phase_id is not None:
            query = query.where(ProgramRequirement.phase_id == str(phase_id))
        result = await self.db.execute(query)
        return list({str(rid) for rid in result.scalars().all()})

    async def _has_required_links(self, phase_id: Any) -> bool:
        """Whether anything in a phase is linked as required, active or not —
        what tells "nothing to do here" from "everything here is inactive"."""
        result = await self.db.execute(
            select(ProgramRequirement.id)
            .where(
                ProgramRequirement.phase_id == str(phase_id),
                ProgramRequirement.is_required.is_(True),
            )
            .limit(1)
        )
        return result.first() is not None

    async def phases_without_active_requirements(self, program_id: Any) -> List[str]:
        """Ids of the phases whose required items are all inactive.

        Such a phase is never complete (``_is_phase_complete``), so the
        progress read names them and the page says why the phase is not
        finishing rather than leaving the member stuck without a word. A phase
        with nothing linked as required is not listed: it is complete.
        ``program_id`` must come from an org-scoped read; ``program_requirements``
        has no organization column (pitfall #14).
        """
        result = await self.db.execute(
            select(ProgramRequirement.phase_id, TrainingRequirement.active)
            .join(
                TrainingRequirement,
                TrainingRequirement.id == ProgramRequirement.requirement_id,
            )
            .where(
                ProgramRequirement.program_id == str(program_id),
                ProgramRequirement.is_required.is_(True),
                ProgramRequirement.phase_id.isnot(None),
            )
        )
        has_active: Dict[str, bool] = {}
        for phase_id, active in result.all():
            key = str(phase_id)
            has_active[key] = has_active.get(key, False) or active is True
        return sorted(pid for pid, active in has_active.items() if not active)

    async def _recalculate_enrollment_progress(
        self,
        enrollment_id: UUID | str,
        completion_credit_id: Optional[str] = None,
        keep_completed: bool = False,
    ) -> None:
        """
        Recalculate overall progress percentage for an enrollment.
        Sends notifications on program completion.

        ``keep_completed`` leaves a completed enrollment completed when the
        rollup falls below 100%: a correction to credit reopens the
        requirement it lowered, never the enrollment (owner decision
        2026-11-23).
        """
        # Get enrollment before update to detect state changes
        enrollment_result = await self.db.execute(
            select(ProgramEnrollment).where(ProgramEnrollment.id == str(enrollment_id))
        )
        enrollment = enrollment_result.scalar_one_or_none()
        if not enrollment:
            return

        was_completed = enrollment.status == EnrollmentStatus.COMPLETED
        was_active = enrollment.status == EnrollmentStatus.ACTIVE
        previous_percentage = enrollment.progress_percentage or 0.0

        # Which requirements count toward completion in *this* program. Resolved
        # as an id set rather than a join: requirement_progress has no foreign
        # key to program_requirements, so SQLAlchemy cannot infer an ON clause
        # and `select(RequirementProgress).join(ProgramRequirement)` raises at
        # compile time. Scoping by program_id also matters now that a
        # requirement may be linked in from the department library and shared
        # with other programs — an unscoped join would drag the other program's
        # links in and weight the average wrong.
        required_ids = await self.get_required_requirement_ids(
            program_id=enrollment.program_id
        )
        if not required_ids:
            # Nothing left counts toward completion — every required item is
            # inactive, or none was ever marked required. Department rule
            # (2026-10-23): an empty set is not a passing set (pitfall #29), so
            # nobody is auto-completed for finishing nothing, the stored
            # percentage is left as it was rather than rolled up to 100, and
            # a completed enrollment is not reopened. The progress read says
            # so instead (``no_active_requirements``); an officer completes a
            # member by hand or reactivates a requirement, which recalculates.
            return

        result = await self.db.execute(
            select(RequirementProgress).where(
                RequirementProgress.enrollment_id == str(enrollment_id),
                RequirementProgress.requirement_id.in_(required_ids),
            )
        )
        all_progress = result.scalars().all()

        if not all_progress:
            return

        # Average one percentage per *requirement*: the same requirement may be
        # linked to more than one phase, and legacy data may carry a duplicate
        # progress row, neither of which should let one item count twice.
        best_by_requirement: Dict[str, float] = {}
        for row in all_progress:
            key = str(row.requirement_id)
            pct = row.progress_percentage or 0.0
            if pct > best_by_requirement.get(key, -1.0):
                best_by_requirement[key] = pct

        avg_percentage = sum(best_by_requirement.values()) / len(best_by_requirement)

        # Update enrollment
        await self.db.execute(
            update(ProgramEnrollment)
            .where(ProgramEnrollment.id == str(enrollment_id))
            .values(
                progress_percentage=avg_percentage,
                updated_at=datetime.now(timezone.utc),
            )
        )

        # Only an ACTIVE enrollment may auto-complete. A WITHDRAWN, FAILED,
        # EXPIRED, or ON_HOLD enrollment retains its progress rows, so without
        # this guard a progress edit that reaches 100% would silently flip it to
        # COMPLETED — reversing a withdrawal or overriding a terminal state.
        # The status is part of the claim's WHERE clause, so an officer's
        # manual completion committed since ``was_active`` was read wins and
        # the side effects below fire once, not twice.
        newly_completed = (
            avg_percentage >= 100.0
            and was_active
            and await self._claim_completion(enrollment_id, (EnrollmentStatus.ACTIVE,))
        )
        if (
            avg_percentage < 100.0
            and was_completed
            and previous_percentage >= 100.0
            and not keep_completed
        ):
            # Progress fell back below 100% for an enrollment that had already
            # completed — e.g. an officer corrected an over-count downward, or a
            # new required requirement was added to the program. Reopen it so it
            # doesn't stay marked complete without actually satisfying every
            # required item.
            #
            # Only when it *fell*: an enrollment an officer marked complete by
            # hand (``complete_enrollment_manually``) was completed below 100%
            # on purpose and keeps whatever percentage it had, so the next
            # progress edit must not quietly undo the officer's decision. An
            # automatic completion always stores >= 100 in the same write.
            await self.db.execute(
                update(ProgramEnrollment)
                .where(ProgramEnrollment.id == str(enrollment_id))
                .values(
                    status=EnrollmentStatus.ACTIVE,
                    completed_at=None,
                    completion_reason=None,
                )
            )

        await self.db.commit()

        # Milestones the member now meets. Only for an enrollment that was
        # actually running — congratulating someone who has withdrawn or failed
        # out because an officer corrected a number would be worse than silence
        # — but including one this very write completed, so the 100% milestone
        # is still announced. Not gated on the percentage rising: a milestone
        # can wait on courses and tests as well. Best-effort: a notification
        # failure must not undo committed progress.
        if was_active:
            try:
                from app.services.program_milestones import process_enrollments

                await process_enrollments(self.db, [enrollment_id], any_status=True)
            except Exception as e:
                logger.error("Failed to process milestones: {}", e)
                await self.db.rollback()
                # Rolling back the request's transaction expires every object
                # in the session, and an expired attribute read on an async
                # session raises MissingGreenlet. The completion steps below
                # read the enrollment; callers re-read what they return.
                await self.db.refresh(enrollment)

        if newly_completed:
            await self._after_enrollment_completed(enrollment, completion_credit_id)

        # A requirement's own completion message. Every progress write ends in
        # this rollup, so this is the one place that sees every path that can
        # complete a requirement; the per-row stamp keeps it to once per
        # completion. A member who is no longer running the program is
        # stamped but not written to. Best-effort, like the milestones above.
        try:
            await notify_completed_requirements(self.db, enrollment, send=was_active)
        except Exception as e:
            logger.error(f"Failed to send requirement completion message: {e}")

    # ==================== Requirement Prerequisite Methods ====================

    async def prerequisite_locks(
        self,
        enrollment_id: Any,
        program_id: Any,
    ) -> Dict[str, List[str]]:
        """Which requirements this enrollment can't work on yet, and why.

        A program↔requirement link flagged ``is_prerequisite`` gates the *other*
        requirements sharing its scope — its phase, or the program-level pool
        for links with no phase. Until every gate in a scope is satisfied, the
        rest of that scope is locked.

        Returns ``{requirement_id: [blocking requirement names]}``, empty when
        nothing is gated. A requirement linked into more than one scope is
        locked only when *every* one of its links is locked — otherwise an
        unrelated phase's gate would block work the member is cleared for.

        The gate governs officer sign-off and what the member is told to work on.
        Credit that flows in automatically from logged training is deliberately
        not blocked: the hours happened, and dropping them on the floor would be
        worse than crediting them early.
        """
        result = await self.db.execute(
            select(ProgramRequirement)
            .options(selectinload(ProgramRequirement.requirement))
            .where(ProgramRequirement.program_id == str(program_id))
        )
        links = list(result.scalars().all())
        gates = [link for link in links if link.is_prerequisite]
        if not gates:
            return {}

        progress_result = await self.db.execute(
            select(RequirementProgress).where(
                RequirementProgress.enrollment_id == str(enrollment_id),
                RequirementProgress.requirement_id.in_(
                    [str(gate.requirement_id) for gate in gates]
                ),
            )
        )
        satisfied = {
            str(row.requirement_id)
            for row in progress_result.scalars().all()
            if (row.progress_percentage or 0.0) >= 100.0
        }

        unmet_by_scope: Dict[Optional[str], List[str]] = {}
        for gate in gates:
            if str(gate.requirement_id) in satisfied:
                continue
            scope = str(gate.phase_id) if gate.phase_id else None
            name = getattr(gate.requirement, "name", None) or "an earlier step"
            blockers = unmet_by_scope.setdefault(scope, [])
            if name not in blockers:
                blockers.append(name)
        if not unmet_by_scope:
            return {}

        blocked_links: Dict[str, List[List[str]]] = {}
        for link in links:
            if link.is_prerequisite:
                continue
            scope = str(link.phase_id) if link.phase_id else None
            blocked_links.setdefault(str(link.requirement_id), []).append(
                unmet_by_scope.get(scope) or []
            )

        return {
            requirement_id: sorted({name for scope in scopes for name in scope})
            for requirement_id, scopes in blocked_links.items()
            if all(scopes)
        }

    @staticmethod
    def _locked_message(blockers: List[str]) -> str:
        """Plain-language reason a requirement is still locked."""
        if len(blockers) == 1:
            listed = blockers[0]
        elif len(blockers) == 2:
            listed = f"{blockers[0]} and {blockers[1]}"
        else:
            listed = f"{', '.join(blockers[:-1])}, and {blockers[-1]}"
        return f"Finish {listed} first — this step unlocks after that."

    # ==================== Phase Advancement Methods ====================

    async def _is_phase_complete(
        self,
        enrollment_id: UUID | str,
        phase_id: UUID,
    ) -> bool:
        """Whether every *required* requirement in a phase is satisfied for
        this enrollment. A phase with nothing linked as required is trivially
        complete (there is nothing gating advancement out of it). A phase whose
        required items are *all inactive* is not: that is an empty set, not a
        passing one (pitfall #29), so it neither completes nor auto-advances,
        and the progress read lists it in ``phases_without_active_requirements``.
        An officer can still advance the member by hand.

        A required requirement with no progress row at all counts as *not*
        satisfied: an enrollment missing a row for it has not done it, and
        treating the gap as "nothing to check" would advance the member past a
        phase they never finished.
        """
        required_ids = await self.get_required_requirement_ids(phase_id=phase_id)
        if not required_ids:
            return not await self._has_required_links(phase_id=phase_id)

        result = await self.db.execute(
            select(RequirementProgress).where(
                RequirementProgress.enrollment_id == str(enrollment_id),
                RequirementProgress.requirement_id.in_(required_ids),
            )
        )
        satisfied = {
            str(row.requirement_id)
            for row in result.scalars().all()
            if (row.progress_percentage or 0.0) >= 100.0
        }
        return all(rid in satisfied for rid in required_ids)

    async def _unmet_phase_prerequisites(
        self,
        enrollment_id: UUID | str,
        phase: ProgramPhase,
        phases_by_id: Dict[str, ProgramPhase],
    ) -> List[str]:
        """Names of the phases that gate ``phase`` and aren't finished yet.

        Phase order and phase prerequisites answer different questions:
        ``phase_number`` is the order phases are *shown and walked* in, while
        ``prerequisite_phase_ids`` says which phases must be *finished* first.
        A program with an optional or parallel track needs both — e.g. Ride-Along
        (phase 3) may require Skills (phase 2) while Classroom (phase 4) doesn't.

        A prerequisite pointing at a phase that no longer exists is ignored: it
        can't be completed, so honoring it would strand the member forever.
        """
        unmet: List[str] = []
        for prerequisite_id in normalize_id_list(phase.prerequisite_phase_ids):
            prerequisite = phases_by_id.get(prerequisite_id)
            if prerequisite is None:
                continue
            if not await self._is_phase_complete(
                enrollment_id, UUID(str(prerequisite.id))
            ):
                unmet.append(prerequisite.name)
        return unmet

    @staticmethod
    def _next_phase(
        phases: List[ProgramPhase],
        current_phase_id: Optional[str],
    ) -> Optional[ProgramPhase]:
        """The phase with the smallest phase_number greater than the current
        one, or the first phase when there is no current phase."""
        ordered = sorted(phases, key=lambda p: p.phase_number)
        if not ordered:
            return None
        if current_phase_id is None:
            return ordered[0]
        current = next((p for p in ordered if str(p.id) == str(current_phase_id)), None)
        if current is None:
            return ordered[0]
        for phase in ordered:
            if phase.phase_number > current.phase_number:
                return phase
        return None

    async def _notify_phase_for_enrollment(
        self,
        enrollment: ProgramEnrollment,
        program: TrainingProgram,
        new_phase_name: str,
    ) -> None:
        """Fetch the member and send the phase-advancement notification.
        Notification failures must never abort the advancement itself."""
        try:
            user_result = await self.db.execute(
                select(User).where(User.id == str(enrollment.user_id))
            )
            user = user_result.scalar_one_or_none()
            if user:
                await self._notify_phase_advancement(
                    enrollment,
                    program,
                    user,
                    new_phase_name,
                    UUID(str(program.organization_id)),
                )
        except Exception as e:
            logger.error(f"Failed to send phase advancement notification: {e}")

    async def advance_enrollment_phase(
        self,
        enrollment_id: UUID,
        organization_id: UUID | str,
        advanced_by: UUID | str | None = None,
        force: bool = False,
    ) -> Tuple[Optional[ProgramEnrollment], Optional[str]]:
        """
        Manually advance an enrollment to the next phase (officer action).

        Requires the current phase's required requirements to be complete
        unless ``force`` is set. Returns: (enrollment, error_message)
        """
        enrollment = await self.get_enrollment_by_id(enrollment_id, organization_id)
        if not enrollment:
            return None, "Enrollment not found"

        program = await self.get_program_by_id(
            UUID(str(enrollment.program_id)), organization_id, include_phases=True
        )
        if not program:
            return None, "Training program not found"

        if program.structure_type != ProgramStructureType.PHASES:
            return None, "This program is not organized into phases"

        next_phase = self._next_phase(program.phases, enrollment.current_phase_id)
        if next_phase is None:
            return None, "Member is already at the final phase"

        if not force and enrollment.current_phase_id:
            complete = await self._is_phase_complete(
                enrollment_id, UUID(str(enrollment.current_phase_id))
            )
            if not complete:
                return (
                    None,
                    "The current phase's requirements are not yet complete",
                )

        if not force:
            unmet = await self._unmet_phase_prerequisites(
                enrollment_id,
                next_phase,
                {str(p.id): p for p in program.phases},
            )
            if unmet:
                return (
                    None,
                    f"{next_phase.name} can't start until these phases are "
                    f"finished: {', '.join(unmet)}",
                )

        await self.db.execute(
            update(ProgramEnrollment)
            .where(ProgramEnrollment.id == str(enrollment_id))
            .values(
                current_phase_id=next_phase.id,
                updated_at=datetime.now(timezone.utc),
            )
        )
        await self.db.commit()
        enrollment.current_phase_id = next_phase.id
        await self._ensure_program_loaded(enrollment)

        await self._notify_phase_for_enrollment(enrollment, program, next_phase.name)

        return enrollment, None

    async def _maybe_auto_advance_phase(
        self,
        enrollment_id: UUID | str,
    ) -> None:
        """Auto-advance an active enrollment through any consecutive phases
        whose required requirements are complete.

        Stops at a phase flagged ``requires_manual_advancement`` (an officer
        must advance out of it) or one that isn't complete. Safe to call after
        every progress update — it no-ops for non-phased programs and
        enrollments without a current phase.
        """
        enroll_result = await self.db.execute(
            select(ProgramEnrollment).where(ProgramEnrollment.id == str(enrollment_id))
        )
        enrollment = enroll_result.scalar_one_or_none()
        if not enrollment:
            return
        if not getattr(enrollment, "current_phase_id", None):
            return
        if getattr(enrollment, "status", None) != EnrollmentStatus.ACTIVE:
            return

        program_result = await self.db.execute(
            select(TrainingProgram)
            .options(selectinload(TrainingProgram.phases))
            .where(TrainingProgram.id == str(enrollment.program_id))
        )
        program = program_result.scalar_one_or_none()
        if not program or program.structure_type != ProgramStructureType.PHASES:
            return

        phases = list(program.phases)
        by_id = {str(p.id): p for p in phases}

        # Bound the loop by the phase count so a data anomaly can't spin forever.
        for _ in range(len(phases)):
            current = by_id.get(str(enrollment.current_phase_id))
            if current is None or current.requires_manual_advancement:
                return
            if not await self._is_phase_complete(enrollment_id, UUID(str(current.id))):
                return
            next_phase = self._next_phase(phases, enrollment.current_phase_id)
            if next_phase is None:
                return
            if await self._unmet_phase_prerequisites(enrollment_id, next_phase, by_id):
                # The member finished this phase but not everything the next one
                # depends on. Advancing anyway would drop them into work they
                # aren't cleared for; an officer can still force it.
                return

            await self.db.execute(
                update(ProgramEnrollment)
                .where(ProgramEnrollment.id == str(enrollment_id))
                .values(
                    current_phase_id=next_phase.id,
                    updated_at=datetime.now(timezone.utc),
                )
            )
            await self.db.commit()
            enrollment.current_phase_id = next_phase.id
            await self._notify_phase_for_enrollment(
                enrollment, program, next_phase.name
            )

    # ==================== Program Duplication Methods ====================

    async def duplicate_program(
        self,
        source_program_id: UUID,
        new_name: str,
        organization_id: UUID | str,
        created_by: UUID | str,
        increment_version: bool = True,
    ) -> Tuple[Optional[TrainingProgram], Optional[str]]:
        """
        Duplicate a program (template or regular) with all phases, requirements, and milestones

        Returns: (new_program, error_message)
        """
        # Get source program with all relationships
        source_result = await self.db.execute(
            select(TrainingProgram)
            .options(
                selectinload(TrainingProgram.phases).selectinload(
                    ProgramPhase.requirements
                ),
                selectinload(TrainingProgram.phases).selectinload(
                    ProgramPhase.milestones
                ),
            )
            .where(TrainingProgram.id == str(source_program_id))
            .where(TrainingProgram.organization_id == str(organization_id))
        )
        source_program = source_result.scalar_one_or_none()

        if not source_program:
            return None, "Source program not found"

        # Calculate new version
        new_version = (
            (source_program.version or 1) + 1
            if increment_version
            else source_program.version
        )

        # Create new program
        new_program = TrainingProgram(
            organization_id=organization_id,
            name=new_name,
            description=source_program.description,
            code=source_program.code,
            version=new_version,
            target_position=source_program.target_position,
            target_roles=source_program.target_roles,
            structure_type=source_program.structure_type,
            prerequisite_program_ids=source_program.prerequisite_program_ids,
            allows_concurrent_enrollment=source_program.allows_concurrent_enrollment,
            shift_evaluation_template_id=source_program.shift_evaluation_template_id,
            time_limit_days=source_program.time_limit_days,
            warning_days_before=source_program.warning_days_before,
            reminder_conditions=source_program.reminder_conditions,
            **{f: getattr(source_program, f) for f in _RECERT_FIELDS},
            active=True,
            is_template=False,  # Duplicates are not templates by default
            created_by=created_by,
        )

        self.db.add(new_program)
        await self.db.flush()

        # Map old phase IDs to new phase IDs
        phase_id_map = {}
        milestone_items = await self._milestone_items_by_id(source_program_id)

        # Get all phases sorted by phase_number
        phases = sorted(source_program.phases, key=lambda p: p.phase_number)

        # Duplicate phases
        for source_phase in phases:
            new_phase = ProgramPhase(
                program_id=new_program.id,
                phase_number=source_phase.phase_number,
                name=source_phase.name,
                description=source_phase.description,
                prerequisite_phase_ids=None,  # Will update after all phases created
                requires_manual_advancement=source_phase.requires_manual_advancement,
                time_limit_days=source_phase.time_limit_days,
            )
            self.db.add(new_phase)
            await self.db.flush()
            phase_id_map[str(source_phase.id)] = new_phase.id

            # Duplicate phase requirements
            for source_req in source_phase.requirements:
                new_req = ProgramRequirement(
                    program_id=new_program.id,
                    phase_id=new_phase.id,
                    requirement_id=source_req.requirement_id,
                    is_required=source_req.is_required,
                    is_prerequisite=source_req.is_prerequisite,
                    sort_order=source_req.sort_order,
                    program_specific_description=source_req.program_specific_description,
                    custom_deadline_days=source_req.custom_deadline_days,
                    notification_message=source_req.notification_message,
                    # The copy shares the source program's requirement rather
                    # than cloning it, so ownership stays with the source.
                    owns_requirement=False,
                )
                self.db.add(new_req)

            # Duplicate phase milestones
            for source_milestone in source_phase.milestones:
                self.db.add(
                    self._copy_milestone(
                        source_milestone,
                        milestone_items,
                        new_program.id,
                        new_phase.id,
                    )
                )

        # Update prerequisite phase IDs with new phase IDs
        for source_phase in phases:
            if source_phase.prerequisite_phase_ids:
                new_phase_id = phase_id_map[str(source_phase.id)]
                new_prerequisite_ids = [
                    str(phase_id_map[str(old_id)])
                    for old_id in source_phase.prerequisite_phase_ids
                    if str(old_id) in phase_id_map
                ]
                await self.db.execute(
                    update(ProgramPhase)
                    .where(ProgramPhase.id == str(new_phase_id))
                    .values(prerequisite_phase_ids=new_prerequisite_ids)
                )

        # Get program-level requirements (not in phases)
        program_reqs_result = await self.db.execute(
            select(ProgramRequirement)
            .where(ProgramRequirement.program_id == str(source_program_id))
            .where(ProgramRequirement.phase_id.is_(None))
        )
        program_reqs = program_reqs_result.scalars().all()

        # Duplicate program-level requirements
        for source_req in program_reqs:
            new_req = ProgramRequirement(
                program_id=new_program.id,
                phase_id=None,
                requirement_id=source_req.requirement_id,
                is_required=source_req.is_required,
                is_prerequisite=source_req.is_prerequisite,
                sort_order=source_req.sort_order,
                program_specific_description=source_req.program_specific_description,
                custom_deadline_days=source_req.custom_deadline_days,
                notification_message=source_req.notification_message,
                # Shared with the source program — see the phase copy above.
                owns_requirement=False,
            )
            self.db.add(new_req)

        # Get program-level milestones
        program_milestones_result = await self.db.execute(
            select(ProgramMilestone)
            .where(ProgramMilestone.program_id == str(source_program_id))
            .where(ProgramMilestone.phase_id.is_(None))
        )
        program_milestones = program_milestones_result.scalars().all()

        # Duplicate program-level milestones
        for source_milestone in program_milestones:
            self.db.add(
                self._copy_milestone(
                    source_milestone, milestone_items, new_program.id, None
                )
            )

        await self.db.commit()
        await self.db.refresh(new_program)

        return new_program, None

    async def _milestone_items_by_id(
        self, program_id: Any
    ) -> Dict[str, List[ProgramMilestoneItem]]:
        """Every milestone's items in a program, by milestone id — loaded once,
        since the phases' milestones are loaded without them."""
        from app.services.program_milestones import load_milestones

        return {
            str(m.id): list(m.items)
            for m in await load_milestones(self.db, str(program_id))
        }

    @staticmethod
    def _copy_milestone(
        source: ProgramMilestone,
        items_by_id: Dict[str, List[ProgramMilestoneItem]],
        program_id: Any,
        phase_id: Any,
    ) -> ProgramMilestone:
        """A copy of a milestone for a duplicated program in the same
        department: items and recipients carry over as they are."""
        from app.services.program_milestones import build_item, item_target_id

        copy_ = ProgramMilestone(
            program_id=program_id,
            phase_id=phase_id,
            name=source.name,
            description=source.description,
            completion_percentage_threshold=source.completion_percentage_threshold,
            notification_message=source.notification_message,
            requires_verification=source.requires_verification,
            verification_notes=source.verification_notes,
            item_match_mode=source.item_match_mode,
            counts_prior_completions=source.counts_prior_completions,
            notify_member=source.notify_member,
            notify_position_ids=list(source.notify_position_ids or []) or None,
            notify_user_ids=list(source.notify_user_ids or []) or None,
            officer_message=source.officer_message,
        )
        copy_.items = [
            build_item(item.item_type, str(item_target_id(item)), index)
            for index, item in enumerate(items_by_id.get(str(source.id), []))
            if item_target_id(item)
        ]
        return copy_

    async def _milestone_export_context(
        self, program_id: Any, organization_id: Any
    ) -> Tuple[
        Dict[str, List[ProgramMilestoneItem]],
        Dict[Tuple[str, str], str],
        Dict[str, str],
    ]:
        from app.models.user import Position
        from app.services.program_milestones import item_names

        items_by_id = await self._milestone_items_by_id(program_id)
        names = await item_names(
            self.db,
            str(organization_id),
            [item for items in items_by_id.values() for item in items],
        )
        slugs = {
            str(i): slug
            for i, slug in (
                await self.db.execute(
                    select(Position.id, Position.slug).where(
                        Position.organization_id == str(organization_id)
                    )
                )
            ).all()
        }
        return items_by_id, names, slugs

    @staticmethod
    def _export_milestone(
        ms: ProgramMilestone,
        items_by_id: Dict[str, List[ProgramMilestoneItem]],
        names: Dict[Tuple[str, str], str],
        position_slugs: Dict[str, str],
    ) -> Dict[str, Any]:
        """A milestone for an export file.

        Items travel by type and name, and positions by slug, since ids mean
        nothing in another department. Chosen members are not exported: a
        person is not part of a program's definition.
        """
        from app.services.program_milestones import item_target_id

        return {
            "name": ms.name,
            "description": ms.description,
            "completion_percentage_threshold": ms.completion_percentage_threshold,
            "notification_message": ms.notification_message,
            "requires_verification": ms.requires_verification,
            "verification_notes": ms.verification_notes,
            "item_match_mode": ms.item_match_mode,
            "counts_prior_completions": bool(ms.counts_prior_completions),
            "notify_member": ms.notify_member is not False,
            "officer_message": ms.officer_message,
            "items": [
                {
                    "item_type": item.item_type,
                    "name": names.get((item.item_type, str(item_target_id(item)))),
                }
                for item in items_by_id.get(str(ms.id), [])
                if names.get((item.item_type, str(item_target_id(item))))
            ],
            "notify_position_slugs": [
                position_slugs[str(p)]
                for p in (ms.notify_position_ids or [])
                if str(p) in position_slugs
            ],
        }

    async def _import_milestone(
        self,
        ms_data: Dict[str, Any],
        program_id: Any,
        phase_id: Any,
        organization_id: Any,
        unmatched: List[str],
    ) -> ProgramMilestone:
        """A milestone from an export file, its items matched by name and its
        positions by slug in this department.

        An item with no match is left off and named in ``unmatched`` so the
        summary can say so. Files written before items existed import as the
        percentage milestones they were.
        """
        from app.models.knowledge_test import KnowledgeTest
        from app.models.skills_testing import SkillTemplate
        from app.models.user import Position
        from app.services.program_milestones import build_item

        models: Dict[str, Any] = {
            "course": TrainingCourse,
            "skill_test": SkillTemplate,
            "knowledge_test": KnowledgeTest,
        }
        items: List[ProgramMilestoneItem] = []
        for entry in ms_data.get("items") or []:
            if not isinstance(entry, dict):
                continue
            item_type = entry.get("item_type")
            name = entry.get("name")
            if not isinstance(item_type, str) or item_type not in models:
                continue
            if not isinstance(name, str) or not name.strip():
                continue
            model = models[item_type]
            target = (
                await self.db.execute(
                    select(model.id)
                    .where(
                        model.organization_id == str(organization_id),
                        func.lower(model.name) == name.strip().lower(),
                    )
                    .limit(1)
                )
            ).scalar_one_or_none()
            if target is None:
                unmatched.append(f"{ms_data.get('name', '')}: {name.strip()}")
                continue
            items.append(build_item(item_type, str(target), len(items)))

        slugs = [
            s
            for s in (ms_data.get("notify_position_slugs") or [])
            if isinstance(s, str)
        ]
        position_ids: List[str] = []
        if slugs:
            position_ids = [
                str(p)
                for p in (
                    await self.db.execute(
                        select(Position.id).where(
                            Position.organization_id == str(organization_id),
                            Position.slug.in_(slugs),
                        )
                    )
                )
                .scalars()
                .all()
            ]

        mode = ms_data.get("item_match_mode")
        threshold = ms_data.get("completion_percentage_threshold")
        if threshold is None and not items:
            # Every one of its items failed to match: without them the
            # milestone has no trigger, and an unconditional one would fire
            # for every member at once. Fall back to program completion.
            threshold = 100.0
        milestone = ProgramMilestone(
            program_id=program_id,
            phase_id=phase_id,
            name=ms_data.get("name", ""),
            description=ms_data.get("description"),
            completion_percentage_threshold=threshold,
            notification_message=ms_data.get("notification_message"),
            requires_verification=ms_data.get("requires_verification", False),
            verification_notes=ms_data.get("verification_notes"),
            item_match_mode=mode if mode in ("all", "any") else "all",
            counts_prior_completions=bool(ms_data.get("counts_prior_completions")),
            notify_member=ms_data.get("notify_member") is not False,
            notify_position_ids=position_ids or None,
            officer_message=ms_data.get("officer_message"),
        )
        milestone.items = items
        return milestone

    # ==================== Export / Import ====================

    async def export_program_to_json(
        self, program_id: UUID, organization_id: UUID | str
    ) -> dict:
        """Export a training program as a portable JSON structure.

        Includes all phases, milestones, and the full definition of each
        referenced TrainingRequirement so the program can be imported by
        another department without needing matching requirement IDs.
        """
        result = await self.db.execute(
            select(TrainingProgram)
            .options(
                selectinload(TrainingProgram.phases)
                .selectinload(ProgramPhase.requirements)
                .selectinload(ProgramRequirement.requirement),
                selectinload(TrainingProgram.phases).selectinload(
                    ProgramPhase.milestones
                ),
            )
            .where(
                TrainingProgram.id == str(program_id),
                TrainingProgram.organization_id == str(organization_id),
            )
        )
        program = result.scalar_one_or_none()
        if not program:
            raise ValueError("Program not found")

        ms_items, ms_names, ms_slugs = await self._milestone_export_context(
            program_id, organization_id
        )

        # Serialize phases
        phases = []
        by_id = {str(p.id): p for p in program.phases}
        for phase in sorted(program.phases, key=lambda p: p.phase_number):
            phase_reqs = []
            for pr in sorted(phase.requirements, key=lambda r: r.sort_order or 0):
                req = pr.requirement
                phase_reqs.append(
                    {
                        "is_required": pr.is_required,
                        "is_prerequisite": pr.is_prerequisite,
                        "sort_order": pr.sort_order,
                        "program_specific_description": pr.program_specific_description,
                        "custom_deadline_days": pr.custom_deadline_days,
                        "notification_message": pr.notification_message,
                        "requirement": (
                            self._serialize_requirement(req) if req else None
                        ),
                    }
                )
            phase_milestones = [
                self._export_milestone(ms, ms_items, ms_names, ms_slugs)
                for ms in sorted(phase.milestones, key=lambda m: m.created_at or "")
            ]
            phases.append(
                {
                    "phase_number": phase.phase_number,
                    "name": phase.name,
                    "description": phase.description,
                    "requires_manual_advancement": phase.requires_manual_advancement,
                    "time_limit_days": phase.time_limit_days,
                    # Exported by phase *number*, not id: the importing
                    # department mints new phase ids, so raw ids would land as
                    # dangling references. Numbers survive the round trip.
                    "prerequisite_phase_numbers": sorted(
                        by_id[pid].phase_number
                        for pid in normalize_id_list(phase.prerequisite_phase_ids)
                        if pid in by_id
                    ),
                    "requirements": phase_reqs,
                    "milestones": phase_milestones,
                }
            )

        # Program-level requirements (no phase)
        prog_reqs_result = await self.db.execute(
            select(ProgramRequirement)
            .options(selectinload(ProgramRequirement.requirement))
            .where(
                ProgramRequirement.program_id == str(program_id),
                ProgramRequirement.phase_id.is_(None),
            )
        )
        program_reqs = []
        for pr in prog_reqs_result.scalars().all():
            req = pr.requirement
            program_reqs.append(
                {
                    "is_required": pr.is_required,
                    "is_prerequisite": pr.is_prerequisite,
                    "sort_order": pr.sort_order,
                    "program_specific_description": pr.program_specific_description,
                    "custom_deadline_days": pr.custom_deadline_days,
                    "notification_message": pr.notification_message,
                    "requirement": self._serialize_requirement(req) if req else None,
                }
            )

        # Program-level milestones
        prog_ms_result = await self.db.execute(
            select(ProgramMilestone).where(
                ProgramMilestone.program_id == str(program_id),
                ProgramMilestone.phase_id.is_(None),
            )
        )
        program_milestones = [
            self._export_milestone(ms, ms_items, ms_names, ms_slugs)
            for ms in prog_ms_result.scalars().all()
        ]

        return {
            "export_version": "1.0",
            "program": {
                "name": program.name,
                "description": program.description,
                "code": program.code,
                "version": program.version,
                "target_position": program.target_position,
                "target_roles": program.target_roles,
                "structure_type": (
                    program.structure_type.value
                    if hasattr(program.structure_type, "value")
                    else str(program.structure_type)
                ),
                "allows_concurrent_enrollment": program.allows_concurrent_enrollment,
                "time_limit_days": program.time_limit_days,
                "warning_days_before": program.warning_days_before,
                "reminder_conditions": program.reminder_conditions,
                **{f: getattr(program, f) for f in _RECERT_FIELDS},
            },
            "phases": phases,
            "program_requirements": program_reqs,
            "program_milestones": program_milestones,
        }

    @staticmethod
    def _serialize_requirement(req: "TrainingRequirement") -> dict:
        """Serialize a TrainingRequirement for portable JSON export."""
        return {
            "name": req.name,
            "description": req.description,
            "requirement_type": (
                req.requirement_type.value
                if hasattr(req.requirement_type, "value")
                else str(req.requirement_type)
            ),
            "training_type": (
                (
                    req.training_type.value
                    if hasattr(req.training_type, "value")
                    else req.training_type
                )
                if req.training_type
                else None
            ),
            "source": (
                req.source.value if hasattr(req.source, "value") else str(req.source)
            ),
            "registry_name": req.registry_name,
            "registry_code": req.registry_code,
            "required_hours": req.required_hours,
            "frequency": (
                req.frequency.value
                if hasattr(req.frequency, "value")
                else str(req.frequency)
            ),
            "time_limit_days": req.time_limit_days,
            "applies_to_all": req.applies_to_all,
            "required_positions": req.required_positions,
            "required_roles": req.required_roles,
            "category_ids": req.category_ids,
            "passing_score": req.passing_score,
            "max_attempts": req.max_attempts,
            **{f: getattr(req, f) for f in _PORTABLE_REQUIREMENT_FIELDS},
        }

    async def import_program_from_json(
        self,
        data: dict,
        organization_id: UUID | str,
        created_by: UUID | str,
        *,
        dry_run: bool = False,
    ) -> ProgramImportResult:
        """Import a training program from a portable JSON export.

        Creates the program, phases, milestones, and any referenced
        requirements that don't already exist (matched by name + source).

        With ``dry_run`` the same build runs inside a SAVEPOINT that is then
        rolled back, and only the summary is returned. Running the real build
        rather than a parallel read-only walk is deliberate: the preview must
        reject exactly the files the import would reject (enum values, foreign
        category ids) and count requirements exactly as the import resolves
        them, and a second implementation would drift from the first.
        """
        savepoint = await self.db.begin_nested()
        try:
            program, summary = await self._build_program_from_json(
                data, organization_id, created_by
            )
        except StatementError as exc:
            await savepoint.rollback()
            raise ValueError(
                "A value in this file is too long, or not the kind of value "
                "its field takes."
            ) from exc
        except (AttributeError, TypeError) as exc:
            await savepoint.rollback()
            raise ValueError(
                "This file is not laid out like a program export."
            ) from exc
        except ValueError:
            await savepoint.rollback()
            raise
        if dry_run:
            await savepoint.rollback()
            return ProgramImportResult(program=None, summary=summary)
        await savepoint.commit()
        await self.db.commit()
        await self.db.refresh(program)
        return ProgramImportResult(program=program, summary=summary)

    async def _build_program_from_json(
        self,
        data: dict,
        organization_id: UUID | str,
        created_by: UUID | str,
    ) -> Tuple[TrainingProgram, Dict[str, Any]]:
        """Stage an imported program in the session without committing.

        Returns the program and a summary of what the import creates.
        """
        prog_data = data.get("program", {})
        numbers = [p.get("phase_number", 0) for p in data.get("phases", [])]
        for number in numbers:
            if numbers.count(number) > 1:
                raise ValueError(f"Phase {number} appears twice in this file")
        # A requirement referenced twice in one file is created once and then
        # resolved; tracking the ids created here keeps that second reference
        # from being reported as a pre-existing requirement being reused.
        created_requirement_ids: set = set()
        requirements_created: List[str] = []
        requirements_reused: List[str] = []
        phase_summaries: List[Dict[str, Any]] = []
        milestone_count = 0
        unmatched_milestone_items: List[str] = []

        async def _resolve(req_data: dict) -> Tuple[Optional[str], bool]:
            req_id, req_created = await self._resolve_or_create_requirement(
                req_data, organization_id, created_by
            )
            if req_id is None:
                return req_id, req_created
            name = str(req_data.get("name"))
            if req_created:
                created_requirement_ids.add(str(req_id))
                requirements_created.append(name)
            elif (
                str(req_id) not in created_requirement_ids
                and name not in requirements_reused
            ):
                requirements_reused.append(name)
            return req_id, req_created

        # Uploaded JSON — validate the enum-backed field before it reaches
        # the DB enum column (invalid values crash at flush as a 500).
        try:
            structure_type = ProgramStructureType(
                str(prog_data.get("structure_type", "flexible")).strip().lower()
            )
        except ValueError:
            raise ValueError(
                f"Invalid structure_type '{prog_data.get('structure_type')}' "
                "in imported program"
            )

        # A program exported from another department carries that department's
        # position ids, which mean nothing here; keep only this org's own
        # rather than refusing the whole import over a field nothing reads (XC-1).
        imported_target_roles = None
        raw_roles = normalize_id_list(prog_data.get("target_roles") or [])
        if raw_roles:
            own_roles = await self.db.execute(
                select(Position.id).where(
                    Position.id.in_(raw_roles),
                    Position.organization_id == str(organization_id),
                )
            )
            kept = {str(row[0]) for row in own_roles.all()}
            imported_target_roles = [r for r in raw_roles if r in kept] or None

        program = TrainingProgram(
            organization_id=organization_id,
            name=prog_data.get("name", "Imported Program"),
            description=prog_data.get("description"),
            code=prog_data.get("code"),
            version=prog_data.get("version", 1),
            target_position=prog_data.get("target_position"),
            target_roles=imported_target_roles,
            structure_type=structure_type,
            allows_concurrent_enrollment=prog_data.get(
                "allows_concurrent_enrollment", True
            ),
            time_limit_days=prog_data.get("time_limit_days"),
            warning_days_before=prog_data.get("warning_days_before"),
            reminder_conditions=prog_data.get("reminder_conditions"),
            **{f: prog_data[f] for f in _RECERT_FIELDS if prog_data.get(f) is not None},
            active=True,
            is_template=False,
            created_by=created_by,
        )
        self.db.add(program)
        await self.db.flush()

        # Import phases
        phases_by_number: Dict[int, ProgramPhase] = {}
        for phase_data in data.get("phases", []):
            phase = ProgramPhase(
                program_id=program.id,
                phase_number=phase_data.get("phase_number", 0),
                name=phase_data.get("name", ""),
                description=phase_data.get("description"),
                requires_manual_advancement=phase_data.get(
                    "requires_manual_advancement", False
                ),
                time_limit_days=phase_data.get("time_limit_days"),
            )
            self.db.add(phase)
            await self.db.flush()
            phases_by_number[phase.phase_number] = phase
            phase_summary: Dict[str, Any] = {
                "phase_number": phase.phase_number,
                "name": phase.name,
                "requirement_count": 0,
                "milestone_count": len(phase_data.get("milestones", [])),
            }
            phase_summaries.append(phase_summary)
            milestone_count += phase_summary["milestone_count"]

            for req_data in phase_data.get("requirements", []):
                req_id, req_created = await _resolve(req_data.get("requirement", {}))
                if req_id:
                    phase_summary["requirement_count"] += 1
                    self.db.add(
                        ProgramRequirement(
                            program_id=program.id,
                            phase_id=phase.id,
                            requirement_id=req_id,
                            is_required=req_data.get("is_required", True),
                            is_prerequisite=req_data.get("is_prerequisite", False),
                            sort_order=req_data.get("sort_order", 0),
                            program_specific_description=req_data.get(
                                "program_specific_description"
                            ),
                            custom_deadline_days=req_data.get("custom_deadline_days"),
                            notification_message=req_data.get("notification_message"),
                            owns_requirement=req_created,
                        )
                    )

            for ms_data in phase_data.get("milestones", []):
                self.db.add(
                    await self._import_milestone(
                        ms_data,
                        program.id,
                        phase.id,
                        organization_id,
                        unmatched_milestone_items,
                    )
                )

        # Re-link phase prerequisites now that every phase has an id in this
        # department. Numbers that aren't in the file are dropped rather than
        # imported as dangling references.
        for phase_data in data.get("phases", []):
            linked_phase = phases_by_number.get(phase_data.get("phase_number", 0))
            if linked_phase is None:
                continue
            linked = [
                str(phases_by_number[number].id)
                for number in phase_data.get("prerequisite_phase_numbers") or []
                if number in phases_by_number and number != linked_phase.phase_number
            ]
            if linked:
                linked_phase.prerequisite_phase_ids = linked

        # Program-level requirements
        program_requirement_count = 0
        for req_data in data.get("program_requirements", []):
            req_id, req_created = await _resolve(req_data.get("requirement", {}))
            if req_id:
                program_requirement_count += 1
                self.db.add(
                    ProgramRequirement(
                        program_id=program.id,
                        phase_id=None,
                        requirement_id=req_id,
                        is_required=req_data.get("is_required", True),
                        is_prerequisite=req_data.get("is_prerequisite", False),
                        sort_order=req_data.get("sort_order", 0),
                        program_specific_description=req_data.get(
                            "program_specific_description"
                        ),
                        custom_deadline_days=req_data.get("custom_deadline_days"),
                        notification_message=req_data.get("notification_message"),
                        owns_requirement=req_created,
                    )
                )

        # Program-level milestones
        for ms_data in data.get("program_milestones", []):
            self.db.add(
                await self._import_milestone(
                    ms_data,
                    program.id,
                    None,
                    organization_id,
                    unmatched_milestone_items,
                )
            )

        milestone_count += len(data.get("program_milestones", []))
        summary: Dict[str, Any] = {
            "program_name": program.name,
            "structure_type": program.structure_type.value,
            "phase_count": len(phase_summaries),
            "phases": phase_summaries,
            "program_requirement_count": program_requirement_count,
            "milestone_count": milestone_count,
            "unmatched_milestone_items": unmatched_milestone_items,
            "requirements_created": requirements_created,
            "requirements_reused": requirements_reused,
        }
        await self.db.flush()
        return program, summary

    async def _resolve_or_create_requirement(
        self,
        req_data: dict,
        organization_id: UUID | str,
        created_by: UUID | str,
    ) -> Tuple[Optional[str], bool]:
        """
        Find an existing requirement by name+source, or create it.

        Returns ``(requirement_id, created)``. The caller needs ``created`` to
        decide whether its ProgramRequirement link owns the requirement: a
        resolved match is a pre-existing department requirement that must
        survive the program being edited or deleted.
        """
        if not req_data or not req_data.get("name"):
            return None, False

        name = req_data["name"]

        # req_data comes from an uploaded JSON file, so enum-backed fields
        # must be validated here — an invalid value would otherwise be
        # written to (or crash on) the DB enum columns.
        def _coerce_enum(raw: Any, enum_cls: type, field: str, default: Any = None):
            if raw is None:
                return default
            try:
                return enum_cls(str(raw).strip().lower())
            except ValueError:
                raise ValueError(
                    f"Invalid {field} '{raw}' in imported requirement '{name}'"
                )

        source = _coerce_enum(
            req_data.get("source"),
            RequirementSource,
            "source",
            RequirementSource.DEPARTMENT,
        )
        requirement_type = _coerce_enum(
            req_data.get("requirement_type"),
            RequirementType,
            "requirement_type",
            RequirementType.HOURS,
        )
        training_type = _coerce_enum(
            req_data.get("training_type"), TrainingType, "training_type"
        )
        frequency = _coerce_enum(
            req_data.get("frequency"),
            RequirementFrequency,
            "frequency",
            RequirementFrequency.ANNUAL,
        )

        # Requirement names are not unique, so a department can hold the same
        # name twice; scalar_one_or_none() then raised MultipleResultsFound and
        # the import answered a bare 500. Prefer an active match, then the
        # oldest, so the choice is the same every time.
        existing = await self.db.execute(
            select(TrainingRequirement)
            .where(
                TrainingRequirement.organization_id == str(organization_id),
                TrainingRequirement.name == name,
                TrainingRequirement.source == source,
            )
            .order_by(
                TrainingRequirement.active.desc(),
                TrainingRequirement.created_at,
                TrainingRequirement.id,
            )
            .limit(1)
        )
        found = existing.scalar_one_or_none()
        if found:
            return found.id, False

        # category_ids is a client-supplied FK array from an uploaded JSON
        # file, same XC-1 shape _validate_required_courses already guards
        # for required_courses: an out-of-org id would persist a dangling
        # cross-tenant reference the compliance evaluator later matches
        # records against.
        try:
            await assert_all_in_org(
                self.db,
                TrainingCategory,
                req_data.get("category_ids"),
                organization_id,
                label="linked category",
            )
        except ValueError as exc:
            raise ValueError(f"{exc} (in imported requirement '{name}')") from exc

        req = TrainingRequirement(
            organization_id=organization_id,
            name=name,
            description=req_data.get("description"),
            requirement_type=requirement_type,
            training_type=training_type,
            source=source,
            registry_name=req_data.get("registry_name"),
            registry_code=req_data.get("registry_code"),
            required_hours=req_data.get("required_hours"),
            frequency=frequency,
            time_limit_days=req_data.get("time_limit_days"),
            applies_to_all=req_data.get("applies_to_all", False),
            required_positions=req_data.get("required_positions"),
            required_roles=req_data.get("required_roles"),
            category_ids=req_data.get("category_ids"),
            passing_score=req_data.get("passing_score"),
            max_attempts=req_data.get("max_attempts"),
            **{
                f: req_data[f]
                for f in _PORTABLE_REQUIREMENT_FIELDS
                if req_data.get(f) is not None
            },
            is_editable=True,
            created_by=created_by,
        )
        self.db.add(req)
        await self.db.flush()
        return req.id, True

    # ==================== Bulk Enrollment Methods ====================

    async def bulk_enroll_members(
        self,
        program_id: UUID,
        user_ids: List[UUID],
        organization_id: UUID | str,
        target_completion_date: Optional[date] = None,
        enrolled_by: UUID | str | None = None,
    ) -> Tuple[List[ProgramEnrollment], List[str]]:
        """
        Enroll multiple members in a program at once

        Returns: (enrollments, errors)
        """
        # Verify program exists
        program = await self.get_program_by_id(
            program_id, organization_id, include_phases=True
        )
        if not program:
            return [], ["Training program not found"]

        # Batch-fetch user names for error messages (single query). Org-scoped:
        # a foreign user_id must not resolve to that org's member's real name
        # in the returned error strings — it falls back to the raw id instead.
        user_id_strs = [str(uid) for uid in user_ids]
        users_result = await self.db.execute(
            select(User).where(
                User.id.in_(user_id_strs),
                User.organization_id == str(organization_id),
            )
        )
        user_map = {str(u.id): u for u in users_result.scalars().all()}

        def _user_name(uid: UUID) -> str:
            u = user_map.get(str(uid))
            return u.display_name if u else str(uid)

        # Track which users failed a gate keyed by UUID, so the enrollment loop
        # below can reliably skip them. (Error strings are name-based for the
        # UI, so matching the raw user_id against them would never hit — that
        # bug previously let members who failed prerequisite/concurrency checks
        # get enrolled anyway.)
        blocked_user_ids: set[str] = set()

        # Check for prerequisite programs (batch query instead of O(U*P) queries)
        prerequisite_errors = []
        missing_prereqs = await self.missing_prerequisites(
            program.prerequisite_program_ids, user_id_strs, organization_id
        )
        for uid in user_ids:
            if str(uid) in missing_prereqs:
                prerequisite_errors.append(
                    f"{_user_name(uid)} has not completed prerequisite program"
                )
                blocked_user_ids.add(str(uid))

        # Concurrent enrollment is a soft advisory, not a block — a member can be
        # in several programs at once (onboarding courses, etc.). The picker
        # surfaces it; enrollment is never prevented on that basis. (A duplicate
        # active enrollment in *this same* program is still rejected by
        # enroll_member below.)

        enrollments = []
        errors = prerequisite_errors.copy()

        for user_id in user_ids:
            # Skip users blocked by a prerequisite/concurrency gate above
            if str(user_id) in blocked_user_ids:
                continue

            # Try to enroll
            enrollment, error = await self.enroll_member(
                enrollment_data=ProgramEnrollmentCreate(
                    user_id=user_id,
                    program_id=program_id,
                    target_completion_date=target_completion_date,
                ),
                organization_id=organization_id,
                enrolled_by=enrolled_by,
            )

            if error:
                errors.append(f"{_user_name(user_id)}: {error}")
            elif enrollment:
                enrollments.append(enrollment)

        return enrollments, errors

    # ==================== Registry Import Methods ====================

    async def preview_registry_requirements(
        self,
        registry_file_path: str,
        organization_id: UUID | str,
    ) -> Tuple[Optional[List[dict]], Optional[str]]:
        """
        List a registry's requirements for the "pick and choose" import UI, each
        flagged with whether the org has already imported it (by registry_name +
        registry_code). Returns (items, error_message).
        """
        file_path = Path(registry_file_path)
        if not file_path.exists():
            return None, f"Registry file not found: {registry_file_path}"

        def _read_json(path: Path) -> Any:
            with open(path, "r") as f:
                return json.load(f)

        try:
            registry_data = await asyncio.to_thread(_read_json, file_path)
        except json.JSONDecodeError as e:
            return None, f"Invalid JSON in registry file: {str(e)}"

        registry_name = registry_data.get("registry_name")
        requirements_data = registry_data.get("requirements", [])
        topic_names = {
            ta.get("code"): ta.get("name")
            for ta in registry_data.get("nccr_topic_areas", [])
            if ta.get("code")
        }

        # Which of this registry's codes the org already holds (one query).
        existing_result = await self.db.execute(
            select(TrainingRequirement.registry_code).where(
                TrainingRequirement.organization_id == str(organization_id),
                TrainingRequirement.registry_name == registry_name,
            )
        )
        existing_codes = {row[0] for row in existing_result.all() if row[0]}

        items: List[dict] = []
        for req in requirements_data:
            code = req.get("registry_code")
            sections = [
                topic_names.get(d.get("registry_code"), d.get("registry_code"))
                for d in (req.get("category_hour_distributions") or [])
                if d.get("registry_code")
            ]
            items.append(
                {
                    "registry_code": code,
                    "name": req.get("name"),
                    "description": req.get("description"),
                    "requirement_type": req.get("requirement_type", "hours"),
                    "required_hours": req.get("required_hours"),
                    "frequency": req.get("frequency"),
                    "already_imported": bool(code and code in existing_codes),
                    "sections": sections,
                }
            )
        return items, None

    async def import_registry_requirements(
        self,
        registry_file_path: str,
        organization_id: UUID | str,
        created_by: UUID | str,
        skip_existing: bool = True,
        selected_codes: Optional[List[str]] = None,
    ) -> Tuple[int, int, int, List[str], Optional[str], Optional[str]]:
        """
        Import requirements from a registry JSON file.

        When ``selected_codes`` is provided, only requirements whose
        ``registry_code`` is in that list are imported (the "pick and choose"
        path); when it is None, the whole registry is imported.

        Returns:
            (imported_count, skipped_count, categories_created, errors,
             last_updated, source_url)
        """
        file_path = Path(registry_file_path)
        if not file_path.exists():
            return (
                0,
                0,
                0,
                [f"Registry file not found: {registry_file_path}"],
                None,
                None,
            )

        def _read_json(path: Path) -> Any:
            with open(path, "r") as f:
                return json.load(f)

        try:
            registry_data = await asyncio.to_thread(_read_json, file_path)
        except json.JSONDecodeError as e:
            return 0, 0, 0, [f"Invalid JSON in registry file: {str(e)}"], None, None

        registry_name = registry_data.get("registry_name")
        last_updated = registry_data.get("last_updated")
        source_url = registry_data.get("source_url")
        requirements_data = registry_data.get("requirements", [])

        # Topic-area (section) names keyed by their registry_code, e.g.
        # "NCCR-AIRWAY" -> "Airway, Respiration & Ventilation". Used to name any
        # section categories we auto-create so imported requirements actually
        # link to something the org can tag courses/sessions with.
        topic_names = {
            ta.get("code"): ta.get("name")
            for ta in registry_data.get("nccr_topic_areas", [])
            if ta.get("code")
        }
        # Cache of ensured section categories: registry_code -> category id.
        ensured_categories: dict = {}
        categories_created = 0

        selected = set(selected_codes) if selected_codes is not None else None

        imported_count = 0
        skipped_count = 0
        errors = []

        for req_data in requirements_data:
            # Selective import: skip anything the caller didn't pick.
            if selected is not None and req_data.get("registry_code") not in selected:
                continue

            # Check if requirement already exists
            if skip_existing and req_data.get("registry_code"):
                # An existence check: limit(1) so a code held twice skips
                # rather than raising MultipleResultsFound.
                existing = await self.db.execute(
                    select(TrainingRequirement.id)
                    .where(
                        TrainingRequirement.organization_id == str(organization_id),
                        TrainingRequirement.registry_name == registry_name,
                        TrainingRequirement.registry_code
                        == req_data.get("registry_code"),
                    )
                    .limit(1)
                )
                if existing.scalar_one_or_none():
                    skipped_count += 1
                    continue

            try:
                # Resolve category_ids from category_hour_distributions by
                # matching registry_code on TrainingCategory. Auto-create the
                # section category if the org doesn't have it yet, so the
                # requirement links to real categories (courses/sessions tagged
                # with a section then count toward it).
                category_ids = None
                distributions = req_data.get("category_hour_distributions")
                if distributions:
                    resolved_ids = []
                    for dist in distributions:
                        rc = dist.get("registry_code")
                        if not rc:
                            continue
                        if rc in ensured_categories:
                            resolved_ids.append(ensured_categories[rc])
                            continue
                        cat_result = await self.db.execute(
                            select(TrainingCategory).where(
                                TrainingCategory.organization_id
                                == str(organization_id),
                                TrainingCategory.registry_code == rc,
                                TrainingCategory.active.is_(True),
                            )
                        )
                        cat = cat_result.scalar_one_or_none()
                        if not cat:
                            cat = TrainingCategory(
                                organization_id=organization_id,
                                name=topic_names.get(rc, rc),
                                registry_code=rc,
                                created_by=created_by,
                                active=True,
                            )
                            self.db.add(cat)
                            await self.db.flush()
                            categories_created += 1
                        ensured_categories[rc] = cat.id
                        resolved_ids.append(cat.id)
                    if resolved_ids:
                        category_ids = resolved_ids

                # Create requirement from registry data
                requirement = TrainingRequirement(
                    organization_id=organization_id,
                    name=req_data.get("name"),
                    description=req_data.get("description"),
                    requirement_type=RequirementType(
                        req_data.get("requirement_type", "hours")
                    ),
                    source=RequirementSource.NATIONAL,
                    registry_name=registry_name,
                    registry_code=req_data.get("registry_code"),
                    is_editable=req_data.get("is_editable", True),
                    training_type=req_data.get("training_type"),
                    required_hours=req_data.get("required_hours"),
                    required_courses=req_data.get("required_courses"),
                    required_shifts=req_data.get("required_shifts"),
                    required_calls=req_data.get("required_calls"),
                    required_call_types=req_data.get("required_call_types"),
                    required_skills=req_data.get("required_skills"),
                    checklist_items=to_storage(req_data.get("checklist_items")),
                    category_ids=category_ids,
                    frequency=req_data.get("frequency", "annual"),
                    time_limit_days=req_data.get("time_limit_days"),
                    applies_to_all=req_data.get("applies_to_all", False),
                    required_positions=req_data.get("required_positions"),
                    required_roles=req_data.get("required_roles"),
                    created_by=created_by,
                )
                self.db.add(requirement)
                imported_count += 1

            except Exception as e:
                errors.append(
                    f"Error importing {req_data.get('name', 'unknown')}: {str(e)}"
                )

        await self.db.commit()
        return (
            imported_count,
            skipped_count,
            categories_created,
            errors,
            last_updated,
            source_url,
        )
