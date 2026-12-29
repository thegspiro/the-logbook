"""
Training Submission Service

Handles self-reported training submissions, approval workflow,
and self-report configuration management.
"""

import calendar
from datetime import date, datetime, timedelta, timezone
from typing import Awaitable, Callable, List, Optional, Tuple
from uuid import UUID

from loguru import logger
from sqlalchemy import and_
from sqlalchemy import func as sa_func
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.constants import ROLE_TRAINING_OFFICER
from app.core.utils import generate_uuid
from app.models.notification import NotificationChannel, NotificationLog
from app.models.pending_file_deletion import PendingDeletionReason
from app.models.training import (
    SelfReportConfig,
    Shift,
    SubmissionStatus,
    TrainingCategory,
    TrainingCourse,
    TrainingRecord,
    TrainingRequirement,
    TrainingStatus,
    TrainingSubmission,
    TrainingType,
)
from app.models.user import Role, User, user_roles
from app.services.file_storage_service import StorageArea
from app.services.imported_signup_service import ImportedSignupService
from app.services.member_files import attachment_paths_by_area
from app.services.notifications_service import NotificationsService
from app.services.pending_file_deletions import (
    enqueue as enqueue_pending_file_deletions,
)
from app.services.qualification_service import QualificationService
from app.services.separation_of_duties import assert_different_person
from app.utils.counted import counted
from app.utils.member_names import format_display_name
from app.utils.model_updates import apply_updates
from app.utils.org_locks import (
    FIRST_USE_DEFAULTS,
    SIGNUP_MATCHING,
    lock_organization_scope,
)
from app.utils.org_scoping import assert_in_org
from app.utils.training_attachments import with_entry_ids

# In-app prompts for a submission awaiting review share this category so the
# inbox stacks them, and carry ``submission_id`` in their metadata so a
# decision can archive every officer's copy at once.
REVIEW_PROMPT_CATEGORY = "training_submission"
REVIEW_QUEUE_URL = "/training/admin?page=records&tab=submissions"

# In-app notices to the submitter when an officer's decision differs from what
# they sent. A separate category from the officers' prompt, so neither stacks
# with nor archives the other.
MEMBER_NOTICE_CATEGORY = "training_submission_update"
MEMBER_SUBMISSIONS_URL = "/training/submit"
MEMBER_NOTICE_DECISIONS = (
    "rejected",
    "approved_with_changes",
    "revision_requested",
    "approval_reversed",
)


def assert_member_may_change(submission: TrainingSubmission) -> None:
    """Refuse a member's edit, delete or attachment change to a crew entry.

    A crew entry is the recording officer's statement of who was present and
    for how long. Letting the member credited by it change the hours would put
    words in the officer's mouth that the reviewer would read as theirs. The
    training officer adjusts it on approval instead.
    """
    if submission.crew_batch_id:
        raise PermissionError(
            "This training was recorded by your officer. Ask the training "
            "officer to correct it."
        )


class TrainingSubmissionService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # ==================== Self-Report Config ====================

    async def get_config(self, organization_id: str) -> SelfReportConfig:
        """Get or create self-report config for an organization.

        Creating the default row commits. A path holding row locks must call
        this before it takes them, or the commit releases them.
        """
        query = select(SelfReportConfig).where(
            SelfReportConfig.organization_id == organization_id
        )
        config: Optional[SelfReportConfig] = (
            await self.db.execute(query)
        ).scalar_one_or_none()

        if not config:
            # The organization is unique here, so two first reads that both
            # found nothing answered the second with a 500.
            await lock_organization_scope(self.db, organization_id, FIRST_USE_DEFAULTS)
            config = (
                await self.db.execute(query.with_for_update())
            ).scalar_one_or_none()

        if not config:
            # Create default config
            config = SelfReportConfig(
                id=generate_uuid(),
                organization_id=organization_id,
            )
            self.db.add(config)
            await self.db.commit()
            await self.db.refresh(config)

        return config

    async def update_config(
        self,
        organization_id: str,
        updated_by: str,
        **kwargs,
    ) -> SelfReportConfig:
        """Update self-report configuration."""
        config = await self.get_config(organization_id)

        apply_updates(config, kwargs)

        config.updated_by = updated_by
        await self.db.commit()
        await self.db.refresh(config)
        return config

    # ==================== Submissions ====================

    async def create_submission(
        self,
        organization_id: str,
        submitted_by: str,
        course_name: str,
        training_type: str,
        completion_date: date,
        hours_completed: float,
        save_as_draft: bool = False,
        client_request_id: Optional[str] = None,
        **kwargs,
    ) -> TrainingSubmission:
        """Create a new self-reported training submission.

        ``save_as_draft`` parks the submission in the member's own list without
        entering the review workflow; ``submit_draft`` is the only way out of
        that state, and it re-runs the approval routing below.

        ``client_request_id`` makes a resend safe: a device repeats it on every
        attempt at one submission, and a repeat returns the submission already
        stored instead of filing — and, under auto-approval, crediting — a
        second one. It is checked before anything else, because the first
        attempt already passed every check below and notified reviewers.
        """
        if client_request_id:
            existing = await self._find_by_client_request(
                organization_id, submitted_by, client_request_id
            )
            if existing is not None:
                return existing

        config = await self.get_config(organization_id)

        if hours_completed <= 0:
            raise ValueError("Hours completed must be greater than zero")

        self._assert_within_department_limits(config, training_type, hours_completed)

        await assert_in_org(
            self.db,
            TrainingCategory,
            kwargs.get("category_id"),
            organization_id,
            allow_none=True,
            label="training category",
        )

        if save_as_draft:
            # A draft is a note to oneself; it is not in front of anybody yet.
            status = SubmissionStatus.DRAFT
        else:
            self._assert_required_evidence(config, kwargs.get("attachments"))
            status = await self._route_for_review(
                config,
                training_type,
                hours_completed,
                {
                    **kwargs,
                    "course_name": course_name,
                    "completion_date": completion_date,
                },
            )

        submission = TrainingSubmission(
            id=generate_uuid(),
            organization_id=organization_id,
            submitted_by=submitted_by,
            course_name=course_name,
            training_type=training_type,
            completion_date=completion_date,
            hours_completed=hours_completed,
            status=status,
            client_request_id=client_request_id or None,
            **{k: v for k, v in kwargs.items() if v is not None},
        )
        if status == SubmissionStatus.APPROVED:
            await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        self.db.add(submission)

        # One transaction for the submission and any record it spawns, so a
        # failed record insert cannot leave an approved submission that
        # credits nothing and can never be retried.
        try:
            if status == SubmissionStatus.APPROVED:
                await self._record_if_auto_approved(submission)
            else:
                await self.db.commit()
        except IntegrityError:
            # Two attempts at the same submission raced past the lookup above;
            # the unique key let one in. Its submission — and record — stand,
            # and this attempt's are rolled back together.
            await self.db.rollback()
            if client_request_id:
                existing = await self._find_by_client_request(
                    organization_id, submitted_by, client_request_id
                )
                if existing is not None:
                    return existing
            raise
        await self.db.refresh(submission)

        logger.info(
            f"Training submission created: {course_name} by {submitted_by} "
            f"({hours_completed}h, status={status.value})"
        )

        if status == SubmissionStatus.PENDING_REVIEW:
            await self._notify_reviewers(submission, triggered_by=submitted_by)

        return submission

    async def _find_by_client_request(
        self, organization_id: str, submitted_by: str, client_request_id: str
    ) -> Optional[TrainingSubmission]:
        """The member's submission made under ``client_request_id``, if any."""
        result = await self.db.execute(
            select(TrainingSubmission).where(
                TrainingSubmission.organization_id == str(organization_id),
                TrainingSubmission.submitted_by == str(submitted_by),
                TrainingSubmission.client_request_id == client_request_id,
            )
        )
        return result.scalar_one_or_none()

    async def _record_if_auto_approved(self, submission: TrainingSubmission) -> None:
        """Create the training record immediately for an auto-approved submission.

        Runs the same duplicate check the manual-review path uses so an
        auto-approved submission can't silently spawn a duplicate record without
        any warning.
        """
        if submission.status != SubmissionStatus.APPROVED:
            return
        duplicate_info = await self._check_duplicate(submission)
        if duplicate_info:
            logger.warning(
                f"Duplicate detected on auto-approve: submission={submission.id} "
                f"existing_record={duplicate_info['existing_record_id']}"
            )
        await self._create_record_from_submission(submission)

    async def submit_draft(
        self, submission_id: str, user_id: str, organization_id: str
    ) -> TrainingSubmission:
        """Move a member's own saved draft into the review workflow.

        Routing is decided here rather than at save time: a draft can sit for
        weeks, and the department's approval settings may have changed in the
        meantime.
        """
        # Before the locks: get_config commits when it creates the default
        # row, and a commit would release them.
        config = await self.get_config(organization_id)
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        await self._lock_submitter(submission_id, organization_id)
        submission = await self.get_submission(
            submission_id, organization_id, for_update=True
        )
        if not submission:
            raise ValueError("Submission not found")

        if str(submission.submitted_by) != str(user_id):
            raise PermissionError("You can only submit your own drafts")

        if submission.status != SubmissionStatus.DRAFT:
            raise ValueError("Only a draft can be submitted for review")

        # A draft can sit for weeks. Re-check the department's restrictions as
        # well as its routing: an entry the same member could no longer create
        # must not reach the queue just because it was started earlier.
        self._assert_within_department_limits(
            config, submission.training_type, submission.hours_completed
        )
        self._assert_required_evidence(config, submission.attachments)

        submission.status = await self._route_for_review(
            config,
            submission.training_type,
            submission.hours_completed,
            {
                "certification_number": submission.certification_number,
                "issuing_agency": submission.issuing_agency,
                "expiration_date": submission.expiration_date,
                "category_id": submission.category_id,
                "course_name": submission.course_name,
                "completion_date": submission.completion_date,
            },
        )
        # The review queue orders by submitted_at and the review card prints
        # it. Left at the draft's creation time, a draft kept for a fortnight
        # arrives already buried under submissions filed after it.
        submission.submitted_at = datetime.now(timezone.utc)

        # One transaction for the status change and the record it spawns. Two
        # would leave a failed record insert behind an already-approved
        # submission that no retry can reach — it is no longer a draft.
        if submission.status == SubmissionStatus.APPROVED:
            await self._record_if_auto_approved(submission)
        else:
            await self.db.commit()
        await self.db.refresh(submission)

        if submission.status == SubmissionStatus.PENDING_REVIEW:
            await self._notify_reviewers(submission, triggered_by=user_id)

        return submission

    @staticmethod
    def _assert_within_department_limits(
        config: SelfReportConfig, training_type: str, hours_completed: float
    ) -> None:
        """Reject an entry the department's self-report settings disallow."""
        if (
            config.max_hours_per_submission
            and hours_completed > config.max_hours_per_submission
        ):
            raise ValueError(
                "One submission can hold at most "
                f"{config.max_hours_per_submission:g} "
                f"{'hour' if config.max_hours_per_submission == 1 else 'hours'}."
            )

        if (
            config.allowed_training_types
            and training_type not in config.allowed_training_types
        ):
            type_name = str(getattr(training_type, "value", training_type))
            raise ValueError(
                f"Your department doesn't take {type_name.replace('_', ' ').title()} "
                "by self-report."
            )

    async def assert_evidence_requirement(
        self, organization_id: str, attachments
    ) -> None:
        """Raise when the department requires evidence and there is none left.

        The endpoint layer's way in to the same rule the create and the draft
        handoff apply, so removing the last attachment cannot sidestep it.
        """
        config = await self.get_config(organization_id)
        self._assert_required_evidence(config, attachments)

    @staticmethod
    def _requires_evidence(config: SelfReportConfig) -> bool:
        """Whether the department marked supporting documents required.

        Tolerant of a config without `field_config` at all: the column is NOT
        NULL with a default, but a response that lacked it once took the submit
        page down, and this guard sits on the create path for every submission.
        """
        field_config = getattr(config, "field_config", None) or {}
        return bool((field_config.get("attachments") or {}).get("required"))

    @classmethod
    def _assert_required_evidence(cls, config: SelfReportConfig, attachments) -> None:
        """Enforce a department that requires supporting documents.

        Checked at every point a submission can reach — or stay in — the review
        queue without evidence: a create that is not a draft, the draft handoff,
        and removing the last attachment from a filed submission. A promise made
        in the settings screen that only the form kept is not a rule.
        """
        if not cls._requires_evidence(config):
            return
        if not attachments:
            raise ValueError(
                "This department requires supporting documents on a submission"
            )

    async def _route_for_review(
        self,
        config: SelfReportConfig,
        training_type: str,
        hours_completed: float,
        fields: dict,
    ) -> SubmissionStatus:
        """Decide whether a submission goes to an officer or is auto-approved.

        Auto-approve is a convenience for low-stakes logged hours — it must never
        let a member self-credit a certification or a training requirement without
        a second person's sign-off (separation of duties, owner decision
        2026-08-09). A submission that would credit a certification/requirement is
        always routed to manual review regardless of the org's auto-approve
        settings.
        """
        if self._credits_certification_or_requirement(training_type, fields):
            return SubmissionStatus.PENDING_REVIEW
        auto_approves = not config.require_approval or bool(
            config.auto_approve_under_hours
            and hours_completed <= config.auto_approve_under_hours
        )
        if not auto_approves or await self._an_active_requirement_would_credit(
            str(config.organization_id), training_type, fields
        ):
            return SubmissionStatus.PENDING_REVIEW
        return SubmissionStatus.APPROVED

    async def _an_active_requirement_would_credit(
        self, organization_id: str, training_type: str, fields: dict
    ) -> bool:
        """Whether the record this submission becomes would count toward any of
        the department's active requirements (owner decision 2026-12-15, TR2-7).

        Any of them, not only those that grade the member today: the record
        outlives a promotion or a change of membership type.
        """
        from app.services.training_compliance import requirement_credits_record

        # Never added to the session. The model derives the match keys the
        # graders compare, as it does for the real record.
        record = TrainingRecord(
            course_name=fields.get("course_name"),
            training_type=TrainingType(training_type),
            category_id=fields.get("category_id"),
            certification_number=fields.get("certification_number"),
            completion_date=fields.get("completion_date"),
        )
        requirements = await self.db.scalars(
            select(TrainingRequirement).where(
                TrainingRequirement.organization_id == organization_id,
                TrainingRequirement.active.is_(True),
            )
        )
        return any(requirement_credits_record(req, record) for req in requirements)

    @staticmethod
    def _credits_certification_or_requirement(training_type: str, fields: dict) -> bool:
        """Whether a self-reported submission would credit a certification or a
        training requirement — the cases that must not auto-approve.

        A submission credits a certification/requirement when it (a) is itself a
        certification, (b) carries certification credential data (number, issuing
        agency, expiration), or (c) is linked to a training category, which is the
        mechanism by which completed training counts toward a requirement. Anything
        else (plain logged hours, skills practice) is non-crediting and may
        auto-approve.
        """
        # TrainingType is a str-Enum, so both the enum member and a plain
        # "certification" string compare equal to the enum value here.
        if training_type == TrainingType.CERTIFICATION.value:
            return True
        return any(
            fields.get(key)
            for key in (
                "certification_number",
                "issuing_agency",
                "expiration_date",
                "category_id",
            )
        )

    async def get_submission(
        self,
        submission_id: str,
        organization_id: str,
        *,
        for_update: bool = False,
    ) -> Optional[TrainingSubmission]:
        """Get a single submission by ID, scoped to the caller's organization.

        The org filter is the tenant-isolation boundary for every mutation
        path (update/delete/review) that funnels through this method — do
        not remove it or add an unscoped variant.

        ``for_update`` makes it a locking read, for any path that decides on
        the submission or rewrites its attachments: an approval racing a
        removal otherwise copies a list whose file has already been deleted
        (pitfall #27). ``populate_existing`` is what makes the re-read worth
        having: the caller has usually loaded this instance already, and
        without it the identity map hands back the stale copy. It also
        discards unflushed changes on the instance, so lock before mutating.
        """
        query = select(TrainingSubmission).where(
            TrainingSubmission.id == submission_id,
            TrainingSubmission.organization_id == organization_id,
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        result = await self.db.execute(query)
        training_submission: Optional[TrainingSubmission] = result.scalar_one_or_none()
        return training_submission

    async def _lock_submitter(self, submission_id: str, organization_id: str) -> None:
        """Take a shared lock on the submitting member's ``users`` row.

        For a path that will insert a training record. Lock order is the
        member, then the submission, then records: anonymisation and the
        permanent delete write the member row before they lock the member's
        submissions, and the record insert's foreign key check needs a shared
        lock on that row anyway. Taking it first, before the submission, is
        what keeps an atomic approval from deadlocking against them.
        """
        submitted_by = (
            await self.db.execute(
                select(TrainingSubmission.submitted_by).where(
                    TrainingSubmission.id == submission_id,
                    TrainingSubmission.organization_id == organization_id,
                )
            )
        ).scalar_one_or_none()
        if submitted_by is None:
            return
        await self.db.execute(
            select(User.id)
            .where(
                User.id == submitted_by,
                User.organization_id == organization_id,
            )
            .with_for_update(read=True)
        )

    async def get_submissions(
        self,
        organization_id: str,
        user_id: Optional[str] = None,
        status: Optional[str] = None,
        limit: Optional[int] = None,
        offset: int = 0,
        exclude_statuses: Optional[List[str]] = None,
    ) -> List[TrainingSubmission]:
        """Get submissions with optional filters.

        No ``limit`` means every match. The review queue and a member's own
        list ask for that: neither screen pages, so a cut-off list hid
        entries the pending count still counted.
        """
        query = select(TrainingSubmission).where(
            TrainingSubmission.organization_id == organization_id
        )

        if user_id:
            query = query.where(TrainingSubmission.submitted_by == user_id)

        if status:
            query = query.where(TrainingSubmission.status == status)

        if exclude_statuses:
            query = query.where(TrainingSubmission.status.notin_(exclude_statuses))

        # The id settles entries filed in the same second, or a page could
        # repeat one and skip another.
        query = query.order_by(
            TrainingSubmission.submitted_at.desc(), TrainingSubmission.id
        )
        if limit is not None:
            query = query.limit(limit).offset(offset)

        result = await self.db.execute(query)
        submissions = list(result.scalars().all())
        await self._attach_submitter_names(submissions)
        return submissions

    async def _attach_submitter_names(
        self, submissions: List[TrainingSubmission]
    ) -> None:
        """Resolve submitter display names for the review queue.

        The model has no relationship to User, so the response carried only
        the raw submitted_by id — which is what the Review Submissions queue
        then printed where a reviewer expects a name. Attached as a transient
        attribute the response schema declares, resolved in one query.
        """
        user_ids = {str(s.submitted_by) for s in submissions if s.submitted_by}
        user_ids |= {str(s.recorded_by) for s in submissions if s.recorded_by}
        if not user_ids:
            return
        result = await self.db.execute(
            select(User.id, User.first_name, User.last_name).where(
                User.id.in_(user_ids)
            )
        )
        names = {
            str(row.id): f"{row.first_name or ''} {row.last_name or ''}".strip()
            for row in result.all()
        }
        for submission in submissions:
            submission.submitter_name = names.get(str(submission.submitted_by))
            submission.recorder_name = (
                names.get(str(submission.recorded_by))
                if submission.recorded_by
                else None
            )

    async def update_submission(
        self,
        submission_id: str,
        user_id: str,
        organization_id: str,
        **kwargs,
    ) -> TrainingSubmission:
        """Update a submission (only by the submitter, before approval)."""
        # Before the lock: get_config commits when it creates the default
        # row, and a commit would release it.
        config = await self.get_config(organization_id)
        submission = await self.get_submission(
            submission_id, organization_id, for_update=True
        )
        if not submission:
            raise ValueError("Submission not found")

        if submission.submitted_by != user_id:
            raise PermissionError("You can only edit your own submissions")

        assert_member_may_change(submission)

        if submission.status not in (
            SubmissionStatus.DRAFT,
            SubmissionStatus.PENDING_REVIEW,
            SubmissionStatus.REVISION_REQUESTED,
        ):
            raise ValueError(
                "Cannot edit a submission that has been approved or rejected"
            )

        # Held to the limits filing it was (TR2-30): otherwise 3 hours of an
        # allowed type could be edited, once filed, to 40 hours of one the
        # department does not take by self-report. Not on a draft: saving a
        # draft never refuses (owner decision 2026-11-05), and submit_draft
        # applies the limits in force when it is filed.
        if submission.status != SubmissionStatus.DRAFT and (
            "hours_completed" in kwargs or "training_type" in kwargs
        ):
            self._assert_within_department_limits(
                config,
                kwargs.get("training_type") or submission.training_type,
                kwargs.get("hours_completed") or submission.hours_completed,
            )

        if "category_id" in kwargs:
            await assert_in_org(
                self.db,
                TrainingCategory,
                kwargs["category_id"],
                organization_id,
                allow_none=True,
                label="training category",
            )

        apply_updates(submission, kwargs)

        # If it was revision_requested, move back to pending
        resubmitted = submission.status == SubmissionStatus.REVISION_REQUESTED
        if resubmitted:
            submission.status = SubmissionStatus.PENDING_REVIEW
            # The approval deadline counts the officer's days with the entry,
            # not the days it spent back with the member.
            submission.submitted_at = datetime.now(timezone.utc)

        await self.db.commit()
        await self.db.refresh(submission)

        # Requesting a revision archived the officers' prompt, so the
        # corrected submission needs a fresh one. An edit to a submission that
        # is still pending already has one.
        if resubmitted:
            # The "changes requested" notice has been acted on.
            await self._archive_member_notices(organization_id, submission_id)
            await self._notify_reviewers(
                submission, triggered_by=user_id, resubmitted=True
            )
        return submission

    async def delete_submission(
        self,
        submission_id: str,
        user_id: str,
        organization_id: str,
        *,
        queued: Optional[List[str]] = None,
    ) -> bool:
        """Delete a submission (only if draft or pending).

        Its stored certificates are queued on ``pending_file_deletions`` in
        the delete's own transaction, so a failure after the commit (the
        prompt archiving below, a killed process) cannot leave them behind
        with nothing recording them. The new rows' ids are appended to
        *queued* for the caller to process straight away; the hourly sweep
        finishes whatever it does not. A deletable submission can still
        share its files (``reverse_approval`` leaves a voided record naming
        them), and the processing keeps any file another row still names.
        """
        submission = await self.get_submission(
            submission_id, organization_id, for_update=True
        )
        if not submission:
            raise ValueError("Submission not found")

        if submission.submitted_by != user_id:
            raise PermissionError("You can only delete your own submissions")

        assert_member_may_change(submission)

        if submission.status not in (
            SubmissionStatus.DRAFT,
            SubmissionStatus.PENDING_REVIEW,
            SubmissionStatus.REVISION_REQUESTED,
        ):
            raise ValueError(
                "Cannot delete a submission that has been approved or rejected"
            )

        ids = enqueue_pending_file_deletions(
            self.db,
            str(organization_id),
            attachment_paths_by_area(
                submission.attachments, organization_id, StorageArea.SELF_REPORTS
            ),
            PendingDeletionReason.SUBMISSION_DELETED,
        )
        await self.db.delete(submission)
        await self.db.commit()
        if queued is not None:
            queued.extend(ids)
        await self._archive_review_prompts(organization_id, submission_id)
        await self._archive_member_notices(organization_id, submission_id)
        return True

    # ==================== Crew-Recorded Training ====================

    async def create_crew_submissions(
        self,
        organization_id: str,
        recorded_by: str,
        member_ids: List[str],
        course_name: str,
        training_type: str,
        completion_date: date,
        hours_completed: float,
        shift_id: Optional[str] = None,
        **kwargs,
    ) -> Tuple[str, List[TrainingSubmission]]:
        """File one pending submission per member present at a drill.

        Every entry waits for the training officer regardless of the
        department's auto-approve settings: the people credited did not report
        it themselves, so nobody has yet confirmed it but the officer who
        recorded it. No evidence attachment is required — the recording
        officer's attestation is the evidence, and the reviewer sees who gave
        it.

        Caller authorization (the recorder can serve as a shift officer) is
        the endpoint's job; this enforces everything about the data.
        """
        config = await self.get_config(organization_id)
        self._assert_within_department_limits(config, training_type, hours_completed)

        await assert_in_org(
            self.db,
            TrainingCategory,
            kwargs.get("category_id"),
            organization_id,
            allow_none=True,
            label="training category",
        )
        await assert_in_org(
            self.db,
            Shift,
            shift_id,
            organization_id,
            allow_none=True,
            label="shift",
        )

        wanted = list(dict.fromkeys(str(m) for m in member_ids))
        if not wanted:
            raise ValueError("Select at least one member who was present")
        result = await self.db.execute(
            select(User.id).where(
                User.id.in_(wanted),
                User.organization_id == organization_id,
                User.is_active,
            )
        )
        found = {str(uid) for (uid,) in result.all()}
        missing = [m for m in wanted if m not in found]
        if missing:
            raise ValueError(
                f"{counted(len(missing), 'selected member is', 'selected members are')} not active members of "
                "this department"
            )

        batch_id = generate_uuid()
        fields = {k: v for k, v in kwargs.items() if v is not None}
        submissions = []
        for member_id in wanted:
            submission = TrainingSubmission(
                id=generate_uuid(),
                organization_id=organization_id,
                submitted_by=member_id,
                recorded_by=recorded_by,
                crew_batch_id=batch_id,
                shift_id=shift_id,
                course_name=course_name,
                training_type=training_type,
                completion_date=completion_date,
                hours_completed=hours_completed,
                status=SubmissionStatus.PENDING_REVIEW,
                **fields,
            )
            self.db.add(submission)
            submissions.append(submission)

        await self.db.commit()
        for submission in submissions:
            await self.db.refresh(submission)
        await self._attach_submitter_names(submissions)

        logger.info(
            f"Crew training recorded: {course_name} by {recorded_by} for "
            f"{len(submissions)} member(s) (batch={batch_id})"
        )
        await self._notify_crew_reviewers(
            organization_id=organization_id,
            batch_id=batch_id,
            recorded_by=recorded_by,
            summary=self._describe(submissions[0]),
            count=len(submissions),
        )
        return batch_id, submissions

    async def get_crew_batch(
        self, batch_id: str, organization_id: str
    ) -> List[TrainingSubmission]:
        """Every submission filed in one crew recording, in this org."""
        result = await self.db.execute(
            select(TrainingSubmission)
            .where(
                TrainingSubmission.crew_batch_id == batch_id,
                TrainingSubmission.organization_id == organization_id,
            )
            .order_by(TrainingSubmission.submitted_at)
        )
        submissions = list(result.scalars().all())
        await self._attach_submitter_names(submissions)
        return submissions

    async def approve_crew_batch(
        self,
        batch_id: str,
        reviewer_id: str,
        organization_id: str,
        reviewer_notes: Optional[str] = None,
    ) -> Tuple[List[TrainingSubmission], List[dict]]:
        """Approve every pending entry in a crew recording, as recorded.

        An entry the reviewer adjusted or decided individually is already out
        of the pending state and is left as it is. The reviewer's own entry,
        when they were in the crew, is skipped rather than failing the batch:
        separation of duties means another officer approves that one.
        """
        batch = await self.get_crew_batch(batch_id, organization_id)
        if not batch:
            raise ValueError("Crew training entry not found")

        recorded_by = next((s.recorded_by for s in batch if s.recorded_by), None)
        assert_different_person(
            reviewer_id,
            recorded_by,
            action="approve",
            record="crew training you recorded",
        )

        approved: List[TrainingSubmission] = []
        skipped: List[dict] = []
        pending = [s for s in batch if s.status == SubmissionStatus.PENDING_REVIEW]
        if not pending:
            raise ValueError("Nothing in this crew entry is awaiting approval")
        for submission in pending:
            name = getattr(submission, "submitter_name", None)
            if str(submission.submitted_by) == str(reviewer_id):
                skipped.append(
                    {
                        "submission_id": submission.id,
                        "member_name": name,
                        "reason": "Your own entry needs another officer's approval",
                    }
                )
                continue
            reviewed = await self.review_submission(
                submission_id=str(submission.id),
                reviewer_id=reviewer_id,
                organization_id=organization_id,
                action="approve",
                reviewer_notes=reviewer_notes,
            )
            approved.append(reviewed)
        return approved, skipped

    async def _archive_crew_prompt_if_settled(
        self, organization_id: str, batch_id: str
    ) -> None:
        """Clear the crew prompt once nothing in the batch awaits review."""
        remaining = (
            await self.db.execute(
                select(sa_func.count(TrainingSubmission.id)).where(
                    TrainingSubmission.crew_batch_id == batch_id,
                    TrainingSubmission.organization_id == organization_id,
                    TrainingSubmission.status == SubmissionStatus.PENDING_REVIEW,
                )
            )
        ).scalar_one()
        if not remaining:
            await NotificationsService(self.db).archive_related_notifications(
                organization_id, REVIEW_PROMPT_CATEGORY, "crew_batch_id", batch_id
            )

    async def _notify_crew_reviewers(
        self,
        *,
        organization_id: str,
        batch_id: str,
        recorded_by: str,
        summary: str,
        count: int,
    ) -> None:
        """One prompt per training officer for the whole crew, not one each."""

        async def build() -> List[NotificationLog]:
            if not await self._switched_on(organization_id, "notify_officer_on_submit"):
                return []
            officers = [
                officer
                for officer in await self._training_officers(organization_id)
                if str(officer.id) != str(recorded_by)
            ]
            if not officers:
                return []
            name = await self._display_name(recorded_by, organization_id, "An officer")
            people = "1 member" if count == 1 else f"{count} members"
            return [
                NotificationLog(
                    organization_id=organization_id,
                    recipient_id=str(officer.id),
                    channel=NotificationChannel.IN_APP,
                    category=REVIEW_PROMPT_CATEGORY,
                    subject=f"Crew training awaiting approval — {name}",
                    message=f"{name} recorded {summary} for {people}.",
                    action_url=REVIEW_QUEUE_URL,
                    notification_metadata={
                        "crew_batch_id": batch_id,
                        "recorded_by": str(recorded_by),
                    },
                )
                for officer in officers
            ]

        await self._deliver_in_app(build, f"review of crew batch {batch_id}")

    # ==================== Review / Approval ====================

    async def review_submission(
        self,
        submission_id: str,
        reviewer_id: str,
        organization_id: str,
        action: str,
        reviewer_notes: Optional[str] = None,
        override_hours: Optional[float] = None,
        override_credit_hours: Optional[float] = None,
        override_training_type: Optional[str] = None,
    ) -> TrainingSubmission:
        """Officer reviews a submission: approve, reject, or request revision.

        Holds the member's row and the submission until the decision commits,
        so a member's removal, upload or delete waits for it and then sees
        the decision (pitfall #27).
        """
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        await self._lock_submitter(submission_id, organization_id)
        submission = await self.get_submission(
            submission_id, organization_id, for_update=True
        )
        if not submission:
            raise ValueError("Submission not found")

        if submission.status not in (
            SubmissionStatus.PENDING_REVIEW,
            SubmissionStatus.REVISION_REQUESTED,
        ):
            raise ValueError(
                f"Cannot review a submission with status '{submission.status.value}'"
            )

        # Separation of duties: a training officer cannot approve their own
        # self-reported training. A second officer must sign it off, so an
        # officer can't grant themselves hours/credit unchecked. (Rejecting or
        # requesting revision on one's own submission is harmless and allowed.)
        if action == "approve":
            assert_different_person(
                reviewer_id,
                submission.submitted_by,
                action="approve",
                record="training submission",
            )
            # The officer who vouched for a crew entry is the other half of
            # the same control: their word is what the review checks.
            assert_different_person(
                reviewer_id,
                submission.recorded_by,
                action="approve",
                record="crew training entry you recorded",
            )

        if action == "revision_requested" and submission.crew_batch_id:
            # The member cannot edit an entry their officer filed (see
            # assert_member_may_change), so sending it back to them would
            # strand it. The reviewer corrects it on approval or rejects it.
            raise ValueError(
                "A crew-recorded entry cannot be sent back to the member. "
                "Adjust it when approving, or reject it."
            )

        # What the member sent, so an approval that changes it can say how.
        submitted_values = (
            ("Hours", submission.hours_completed),
            ("Credit hours", submission.credit_hours),
            ("Training type", submission.training_type),
        )

        if action == "approve":
            # Apply overrides
            if override_hours is not None and override_hours <= 0:
                raise ValueError("Override hours must be greater than zero")
            if override_credit_hours is not None and override_credit_hours < 0:
                raise ValueError("Override credit hours cannot be negative")
            if override_hours:
                submission.hours_completed = override_hours
            if override_credit_hours is not None:
                submission.credit_hours = override_credit_hours
            if override_training_type:
                submission.training_type = TrainingType(override_training_type)

            submission.status = SubmissionStatus.APPROVED
            submission.reviewed_by = reviewer_id
            submission.reviewed_at = datetime.now(timezone.utc)
            submission.reviewer_notes = reviewer_notes

            # No commit here: _create_record_from_submission commits the
            # decision and the record together, as submit_draft does. Two
            # commits left an approved submission behind a failed record
            # insert, and released the lock between them, so anonymisation
            # or a reversal could run before the record copied a list whose
            # files they had just removed.

            # Check for duplicate before creating record
            duplicate_info = await self._check_duplicate(submission)

            # Create training record from the approved submission
            await self._create_record_from_submission(submission)

            if duplicate_info:
                logger.warning(
                    f"Duplicate detected on approval: submission={submission.id} "
                    f"existing_record={duplicate_info['existing_record_id']}"
                )

        elif action == "reject":
            submission.status = SubmissionStatus.REJECTED
            submission.reviewed_by = reviewer_id
            submission.reviewed_at = datetime.now(timezone.utc)
            submission.reviewer_notes = reviewer_notes
            await self.db.commit()

        elif action == "revision_requested":
            submission.status = SubmissionStatus.REVISION_REQUESTED
            submission.reviewed_by = reviewer_id
            submission.reviewed_at = datetime.now(timezone.utc)
            submission.reviewer_notes = reviewer_notes
            await self.db.commit()

        else:
            raise ValueError(
                f"Invalid action: {action}. Use 'approve', 'reject', or 'revision_requested'"
            )

        await self.db.refresh(submission)
        logger.info(f"Submission {submission_id} reviewed: {action} by {reviewer_id}")
        # Every decision takes the submission out of the queue, so no officer
        # should still be prompted for it — including a revision request,
        # which waits on the member rather than on an officer.
        await self._archive_review_prompts(organization_id, submission_id)
        if submission.crew_batch_id:
            await self._archive_crew_prompt_if_settled(
                organization_id, str(submission.crew_batch_id)
            )

        if action == "approve":
            changes = self._changed_values(
                submitted_values,
                (
                    submission.hours_completed,
                    submission.credit_hours,
                    submission.training_type,
                ),
            )
            if changes:
                await self._notify_member(
                    submission,
                    decision="approved_with_changes",
                    officer_id=reviewer_id,
                    notes=reviewer_notes,
                    changes=changes,
                )
        else:
            await self._notify_member(
                submission,
                decision=("rejected" if action == "reject" else "revision_requested"),
                officer_id=reviewer_id,
                notes=reviewer_notes,
            )
        return submission

    @staticmethod
    def _changed_values(submitted, approved) -> List[Tuple[str, str, str]]:
        """``(label, before, after)`` for each value the approval changed."""

        def show(value) -> str:
            value = getattr(value, "value", value)
            if value is None:
                return "none"
            if isinstance(value, float):
                return f"{value:g}"
            if isinstance(value, str):
                return value.replace("_", " ").capitalize()
            return str(value)

        changes = []
        for (label, before), after in zip(submitted, approved):
            if getattr(before, "value", before) != getattr(after, "value", after):
                changes.append((label, show(before), show(after)))
        return changes

    async def reverse_approval(
        self,
        submission_id: str,
        reviewer_id: str,
        organization_id: str,
        reason: Optional[str] = None,
    ) -> TrainingSubmission:
        """Undo a mistaken approval: void the record it spawned, un-apply any
        pipeline credit, and send the submission back to pending review.

        This is the correction path for "approved by accident" or "approved the
        wrong thing" — an officer shouldn't have to hunt down the spawned record
        and manually unwind progress. The submission returns to PENDING_REVIEW so
        it can be re-decided (rejected, or re-approved with corrected values).
        """
        from app.services.training_program_service import TrainingProgramService

        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        submission = await self.get_submission(
            submission_id, organization_id, for_update=True
        )
        if not submission:
            raise ValueError("Submission not found")
        if submission.status != SubmissionStatus.APPROVED:
            raise ValueError(
                f"Only an approved submission can be reversed "
                f"(status is '{submission.status.value}')"
            )

        # Members and officers read these notes, so they name the officer.
        officer = await self._display_name(
            str(reviewer_id), str(organization_id), "An officer"
        )
        program_service = TrainingProgramService(self.db)
        record_id = submission.training_record_id
        voided_record = None

        # Each credit taken back commits, which lets go of every lock above.
        # Taking one back twice does nothing, so a reversal cut off after this
        # can be run again.
        # Un-apply pipeline credit keyed on the submission itself (officer-apply)
        # and on the spawned record (any feed), across every requirement it hit.
        await program_service.reverse_credits_for_source(
            organization_id=UUID(str(organization_id)),
            source_id=str(submission_id),
            verified_by=UUID(str(reviewer_id)),
        )
        if record_id:
            await program_service.reverse_credits_for_source(
                organization_id=UUID(str(organization_id)),
                source_id=str(record_id),
                verified_by=UUID(str(reviewer_id)),
            )

        # Taken again in the same order before the record is touched: an
        # officer correcting the record holds matching and waits for the row.
        await self.db.commit()
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        submission = await self.get_submission(
            submission_id, organization_id, for_update=True
        )
        if (
            submission is None
            or submission.status != SubmissionStatus.APPROVED
            or submission.training_record_id != record_id
        ):
            raise ValueError(
                "This submission was changed by someone else. Reload and try again."
            )
        if record_id:
            # Void the spawned record (kept for audit, no longer counts).
            record_result = await self.db.execute(
                select(TrainingRecord).where(
                    TrainingRecord.id == str(record_id),
                    TrainingRecord.organization_id == organization_id,
                )
            )
            record = record_result.scalar_one_or_none()
            if record and record.status != TrainingStatus.CANCELLED:
                record.status = TrainingStatus.CANCELLED
                record.voided_at = datetime.now(timezone.utc)
                record.voided_by = str(reviewer_id)
                record.void_reason = reason or None
                voided_record = record
                void_note = f"[Voided: {officer} reversed the approval."
                if reason:
                    void_note += f" {reason}"
                void_note += "]"
                record.notes = (
                    f"{record.notes}\n{void_note}" if record.notes else void_note
                )

        submission.status = SubmissionStatus.PENDING_REVIEW
        submission.training_record_id = None
        submission.reviewed_by = None
        submission.reviewed_at = None
        note = f"Approval reversed by {officer}"
        if reason:
            note += f": {reason}"
        submission.reviewer_notes = note
        if voided_record is not None:
            # An imported sign-up this class answered needs an answer again.
            await ImportedSignupService(self.db).reopen_unbacked(
                str(organization_id), str(voided_record.id)
            )

        await self.db.commit()
        if voided_record is not None:
            # The qualification the record conferred is recomputed from the
            # records still standing, so the reversal withdraws it too.
            try:
                await QualificationService(self.db).sync_from_training_record(
                    voided_record
                )
                await self.db.commit()
            except Exception:
                logger.exception(
                    f"Failed to recompute qualifications after reversing {submission_id}"
                )
                await self.db.rollback()
        await self.db.refresh(submission)
        logger.info(f"Submission {submission_id} approval reversed by {reviewer_id}")
        await self._notify_reviewers(submission, triggered_by=reviewer_id)
        await self._notify_member(
            submission,
            decision="approval_reversed",
            officer_id=reviewer_id,
            notes=reason,
        )
        return submission

    async def get_pending_count(self, organization_id: str) -> int:
        """Get count of pending submissions for an organization."""
        result = await self.db.execute(
            select(TrainingSubmission).where(
                and_(
                    TrainingSubmission.organization_id == organization_id,
                    TrainingSubmission.status == SubmissionStatus.PENDING_REVIEW,
                )
            )
        )
        return len(result.scalars().all())

    # ==================== Review Notifications ====================

    async def _training_officers(self, organization_id: str) -> List[User]:
        """Active members holding the Training Officer position.

        Matches the recipients of the email sent for training-session
        approvals (``TrainingSessionService._notify_training_officers``), by
        owner decision 2026-09-29. A department with nobody in the position
        gets no prompt; the pending count on the review queue still shows.
        """
        result = await self.db.execute(
            select(User)
            .join(user_roles, User.id == user_roles.c.user_id)
            .join(Role, Role.id == user_roles.c.position_id)
            .where(
                Role.slug == ROLE_TRAINING_OFFICER,
                Role.organization_id == organization_id,
                User.organization_id == organization_id,
                User.deleted_at.is_(None),
                User.is_active,
            )
        )
        return list(result.scalars().unique().all())

    @staticmethod
    def _describe(submission: TrainingSubmission) -> str:
        """ "Hazmat Ops (3.5h, completed Sep 20, 2026)" — read while loaded."""
        completed = (
            submission.completion_date.strftime("%b %d, %Y")
            if submission.completion_date
            else "an unknown date"
        )
        return (
            f"{submission.course_name} "
            f"({submission.hours_completed:g}h, completed {completed})"
        )

    async def _display_name(
        self, user_id: str, organization_id: str, fallback: str
    ) -> str:
        """The name a member goes by, for in-app notification text."""
        row = (
            await self.db.execute(
                select(User.first_name, User.last_name, User.preferred_name).where(
                    User.id == user_id,
                    User.organization_id == organization_id,
                )
            )
        ).first()
        name = (
            format_display_name(row.first_name, row.last_name, row.preferred_name)
            if row
            else ""
        )
        return name or fallback

    async def _deliver_in_app(
        self,
        build: Callable[[], Awaitable[List[NotificationLog]]],
        context: str,
    ) -> None:
        """Write the in-app rows ``build`` returns, without ever raising.

        Callers run this after the submission's own commit: a member's
        training must not fail to save, or an officer's decision fail to
        stand, because a notification could not be written.

        ``build`` runs inside a SAVEPOINT together with the inserts, so a
        failure undoes only its own work. A session-level rollback here would
        expire every instance the request holds — the submission the endpoint
        is about to serialize and the current user among them.
        """
        try:
            async with self.db.begin_nested():
                rows = await build()
                for row in rows:
                    self.db.add(row)
        except Exception:
            logger.exception(f"Failed to write in-app notifications for {context}")
            return
        if not rows:
            return
        try:
            await self.db.commit()
        except Exception:
            logger.exception(f"Failed to commit in-app notifications for {context}")
            # A failed commit has already lost the transaction; rollback only
            # resets the session. The submission committed before this ran.
            await self.db.rollback()

    async def _switched_on(self, organization_id: str, setting: str) -> bool:
        """Whether the department left a review notification switched on.

        Read without creating the config row, and on when there is none: an
        installation that never opened the settings keeps the notifications it
        always had (CLAUDE.md pitfall 19).
        """
        value = (
            await self.db.execute(
                select(getattr(SelfReportConfig, setting)).where(
                    SelfReportConfig.organization_id == organization_id
                )
            )
        ).scalar_one_or_none()
        return value is not False

    async def _notify_reviewers(
        self,
        submission: TrainingSubmission,
        *,
        triggered_by: str,
        resubmitted: bool = False,
    ) -> None:
        """Prompt training officers that a submission is waiting on them.

        The submitter is skipped (separation of duties bars them from
        approving it), as is whoever moved it into the queue — an officer who
        reverses an approval already knows it is back.
        """
        # Read everything off the submission before touching the database, so
        # nothing below depends on it staying loaded.
        organization_id = str(submission.organization_id)
        submission_id = str(submission.id)
        submitted_by = str(submission.submitted_by)
        summary = self._describe(submission)
        skip = {submitted_by, str(triggered_by)}
        verb = "resubmitted" if resubmitted else "submitted"

        async def build() -> List[NotificationLog]:
            if not await self._switched_on(organization_id, "notify_officer_on_submit"):
                return []
            officers = [
                officer
                for officer in await self._training_officers(organization_id)
                if str(officer.id) not in skip
            ]
            if not officers:
                return []
            name = await self._display_name(submitted_by, organization_id, "A member")
            return [
                NotificationLog(
                    organization_id=organization_id,
                    recipient_id=str(officer.id),
                    channel=NotificationChannel.IN_APP,
                    category=REVIEW_PROMPT_CATEGORY,
                    subject=f"Training submission awaiting approval — {name}",
                    message=f"{name} {verb} {summary} for review.",
                    action_url=REVIEW_QUEUE_URL,
                    notification_metadata={
                        "submission_id": submission_id,
                        "submitted_by": submitted_by,
                    },
                )
                for officer in officers
            ]

        await self._deliver_in_app(build, f"review of submission {submission_id}")

    async def _notify_member(
        self,
        submission: TrainingSubmission,
        *,
        decision: str,
        officer_id: str,
        notes: Optional[str] = None,
        changes: Optional[List[Tuple[str, str, str]]] = None,
    ) -> None:
        """Tell the submitter an officer changed or turned down their entry.

        ``decision`` is one of :data:`MEMBER_NOTICE_DECISIONS`. Plain
        approvals send nothing, by owner decision 2026-09-29: the member is
        told when the outcome differs from what they submitted. An officer
        deciding their own submission is not told about it.
        """
        organization_id = str(submission.organization_id)
        submission_id = str(submission.id)
        submitted_by = str(submission.submitted_by)
        if submitted_by == str(officer_id):
            return
        summary = self._describe(submission)
        course = submission.course_name
        notes = (notes or "").strip()

        async def build() -> List[NotificationLog]:
            if not await self._switched_on(
                organization_id, "notify_member_on_decision"
            ):
                return []
            officer = await self._display_name(
                str(officer_id), organization_id, "A training officer"
            )
            if decision == "rejected":
                subject = f"Training submission not approved — {course}"
                body = f"{officer} did not approve your submission for {summary}."
                note_label = "Reason"
            elif decision == "approved_with_changes":
                subject = f"Training submission approved with changes — {course}"
                lines = [
                    f"{officer} approved your submission for {summary} "
                    f"after changing:"
                ]
                lines += [
                    f"• {label}: {before} → {after}"
                    for label, before, after in (changes or [])
                ]
                body = "\n".join(lines)
                note_label = "Officer's notes"
            elif decision == "revision_requested":
                subject = f"Changes requested on your training submission — {course}"
                body = (
                    f"{officer} sent back your submission for {summary}. "
                    f"Edit it and resubmit it for review."
                )
                note_label = "Officer's notes"
            else:
                subject = f"Training approval reversed — {course}"
                body = (
                    f"{officer} reversed the approval of your submission for "
                    f"{summary}. Its hours are no longer on your record, and it "
                    f"is back awaiting review."
                )
                note_label = "Reason"
            if notes:
                body += f"\n\n{note_label}: {notes}"
            return [
                NotificationLog(
                    organization_id=organization_id,
                    recipient_id=submitted_by,
                    channel=NotificationChannel.IN_APP,
                    category=MEMBER_NOTICE_CATEGORY,
                    subject=subject,
                    message=body,
                    action_url=MEMBER_SUBMISSIONS_URL,
                    notification_metadata={
                        "submission_id": submission_id,
                        "decision": decision,
                    },
                )
            ]

        await self._deliver_in_app(
            build, f"{decision} notice on submission {submission_id}"
        )

    async def _archive_review_prompts(
        self, organization_id: str, submission_id: str
    ) -> None:
        """Clear every officer's prompt once a submission leaves the queue."""
        await NotificationsService(self.db).archive_related_notifications(
            organization_id, REVIEW_PROMPT_CATEGORY, "submission_id", submission_id
        )

    async def _archive_member_notices(
        self, organization_id: str, submission_id: str
    ) -> None:
        """Clear the member's notices once they have acted on them."""
        await NotificationsService(self.db).archive_related_notifications(
            organization_id, MEMBER_NOTICE_CATEGORY, "submission_id", submission_id
        )

    # ==================== Internal ====================

    async def _check_duplicate(self, submission: TrainingSubmission) -> Optional[dict]:
        """Check for potential duplicate training records for this submission."""
        if not submission.completion_date:
            return None

        result = await self.db.execute(
            select(TrainingRecord)
            .where(TrainingRecord.organization_id == submission.organization_id)
            .where(TrainingRecord.user_id == submission.submitted_by)
            .where(
                sa_func.lower(TrainingRecord.course_name)
                == submission.course_name.lower()
            )
            .where(
                TrainingRecord.completion_date
                >= submission.completion_date - timedelta(days=1)
            )
            .where(
                TrainingRecord.completion_date
                <= submission.completion_date + timedelta(days=1)
            )
        )
        existing = result.scalars().first()
        if existing:
            return {
                "existing_record_id": str(existing.id),
                "existing_completion_date": str(existing.completion_date),
                "message": f"Potential duplicate: '{submission.course_name}' already recorded on {existing.completion_date}",
            }
        return None

    async def _create_record_from_submission(
        self, submission: TrainingSubmission
    ) -> TrainingRecord:
        """Create a TrainingRecord from an approved submission."""
        # Auto-calculate expiration_date from the course's expiration_months
        # when not explicitly provided but completion_date and course_code are set
        expiration_date = submission.expiration_date
        if (
            not expiration_date
            and submission.completion_date
            and submission.course_code
        ):
            course_result = await self.db.execute(
                select(TrainingCourse).where(
                    TrainingCourse.code == submission.course_code,
                    TrainingCourse.organization_id == submission.organization_id,
                )
            )
            # Codes are not unique. Two courses sharing one cannot say which
            # was taken, so no expiry is worked out from either.
            courses = list(course_result.scalars().all())
            course = courses[0] if len(courses) == 1 else None
            if course and course.expiration_months:
                comp = submission.completion_date
                month = comp.month - 1 + course.expiration_months
                year = comp.year + month // 12
                month = month % 12 + 1
                day = min(comp.day, calendar.monthrange(year, month)[1])
                expiration_date = date(year, month, day)

        # Capture member's current rank/station
        rank_at_completion = None
        station_at_completion = None
        member_result = await self.db.execute(
            select(User).where(User.id == submission.submitted_by)
        )
        member = member_result.scalar_one_or_none()
        if member:
            rank_at_completion = member.rank
            station_at_completion = member.station

        record = TrainingRecord(
            id=generate_uuid(),
            organization_id=submission.organization_id,
            user_id=submission.submitted_by,
            course_name=submission.course_name,
            course_code=submission.course_code,
            training_type=submission.training_type,
            category_id=submission.category_id,
            completion_date=submission.completion_date,
            start_time=submission.start_time,
            hours_completed=submission.hours_completed,
            # An officer may approve with zero credit hours; only an unset
            # value falls back to the hours the member reported.
            credit_hours=(
                submission.credit_hours
                if submission.credit_hours is not None
                else submission.hours_completed
            ),
            certification_number=submission.certification_number,
            issuing_agency=submission.issuing_agency,
            instructor=submission.instructor,
            location=submission.location,
            notes=submission.description,
            # A copy, keeping each entry's id: the record's entry and the
            # submission's are one upload, and the two rows must not share a
            # Python list that a later edit to either would change in both.
            attachments=with_entry_ids(submission.attachments),
            status=TrainingStatus.COMPLETED,
            expiration_date=expiration_date,
            rank_at_completion=rank_at_completion,
            station_at_completion=station_at_completion,
            created_by=submission.submitted_by,
        )
        self.db.add(record)

        # Link the record back to the submission
        submission.training_record_id = record.id

        # Approving it is what makes it recorded time, so it may answer an
        # imported sign-up nothing backed.
        await ImportedSignupService(self.db).recheck_records(
            str(submission.organization_id),
            {str(record.id): str(submission.submitted_by)},
        )
        await self.db.commit()
        logger.info(
            f"TrainingRecord {record.id} created from submission {submission.id}"
        )
        return record
