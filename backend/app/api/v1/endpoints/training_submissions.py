"""
Training Submissions API Endpoints

Handles self-reported training from members, officer review/approval,
and self-report configuration management.
"""

from datetime import date, datetime, timezone

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    UploadFile,
    status,
)
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.api.dependencies import (
    AtStation,
    _collect_user_permissions,
    _has_permission,
    get_current_user,
    require_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import ensure_found, handle_service_errors, safe_error_detail
from app.models.training import (
    AssignmentStatus,
    Shift,
    ShiftAssignment,
    ShiftStatus,
    SubmissionStatus,
    TrainingRecord,
    TrainingSubmission,
)
from app.models.user import User
from app.schemas.training_submission import (
    CrewBatchApproveRequest,
    CrewBatchApproveResult,
    CrewMemberOption,
    CrewRecordingContext,
    CrewShiftOption,
    CrewTrainingCreate,
    CrewTrainingResult,
    SelfReportConfigResponse,
    SelfReportConfigUpdate,
    SubmissionReviewRequest,
    TrainingSubmissionCreate,
    TrainingSubmissionResponse,
    TrainingSubmissionUpdate,
    sanitize_attachments,
)
from app.services import file_storage_service as file_storage
from app.services import member_files, pending_file_deletions
from app.services.file_storage_service import (
    FileRules,
    StorageArea,
)
from app.services.member_files import confined_attachment_path
from app.services.shift_eligibility_service import ShiftEligibilityService
from app.services.training_submission_service import (
    TrainingSubmissionService,
    assert_member_may_change,
)
from app.utils import download_names
from app.utils.member_names import format_display_name
from app.utils.training_attachments import (
    REMOVED_DOWNLOAD_DETAIL,
    EntryMoved,
    is_removal_marker,
    new_entry_id,
    parse_entry_ref,
    resolve_entry,
)

router = APIRouter()


# ==================== Self-Report Configuration ====================

APPROVAL_RULE_FIELDS = (
    "require_approval",
    "auto_approve_under_hours",
    "max_hours_per_submission",
    "allowed_training_types",
)


@router.get("/config", response_model=SelfReportConfigResponse)
async def get_self_report_config(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get self-report configuration for the organization."""
    service = TrainingSubmissionService(db)
    config = await service.get_config(current_user.organization_id)
    return config


@router.put("/config", response_model=SelfReportConfigResponse)
async def update_self_report_config(
    updates: SelfReportConfigUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Update self-report configuration (training officers only)."""
    service = TrainingSubmissionService(db)
    changes = updates.model_dump(exclude_unset=True)
    stored = await service.get_config(current_user.organization_id)
    previous_retention = stored.attachment_retention_days
    previous_rules = {field: getattr(stored, field) for field in APPROVAL_RULE_FIELDS}
    try:
        config = await service.update_config(
            organization_id=current_user.organization_id,
            updated_by=current_user.id,
            **changes,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    # Shortening the period deletes certificate files on the next sweep, so
    # who set it, and from what, is kept with the rest of the audit trail.
    if (
        "attachment_retention_days" in changes
        and changes["attachment_retention_days"] != previous_retention
    ):
        await log_audit_event(
            db=db,
            event_type="self_report_attachment_retention_updated",
            event_category="training",
            severity="warning",
            event_data={
                "previous_days": previous_retention,
                "days": changes["attachment_retention_days"],
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    # These decide what reaches a member's record without an officer.
    changed_rules = {
        field: {"before": before, "after": getattr(config, field)}
        for field, before in previous_rules.items()
        if getattr(config, field) != before
    }
    if changed_rules:
        await log_audit_event(
            db=db,
            event_type="self_report_approval_rules_updated",
            event_category="training",
            severity="warning",
            event_data=changed_rules,
            user_id=str(current_user.id),
            username=current_user.username,
        )
    return config


# ==================== Member Submissions ====================


@router.post("", response_model=TrainingSubmissionResponse, status_code=201)
async def create_submission(
    data: TrainingSubmissionCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Submit self-reported training. Any authenticated member can submit."""
    service = TrainingSubmissionService(db)
    async with handle_service_errors("Failed to create submission"):
        submission = await service.create_submission(
            organization_id=current_user.organization_id,
            submitted_by=current_user.id,
            **data.model_dump(exclude_unset=True),
        )
        return submission


@router.post(
    "/with-attachment",
    response_model=TrainingSubmissionResponse,
    status_code=201,
)
async def create_submission_with_attachment(
    payload: str = Form(..., description="TrainingSubmissionCreate as a JSON string"),
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Create a submission with its certificate in one step.

    Uploading after the fact cannot work for a submission the department
    auto-approves: it is frozen the moment it exists, and its training record
    has already been copied from it. Attaching here means the evidence is part
    of the row that routing and record creation see, in the same transaction.
    """
    try:
        data = TrainingSubmissionCreate.model_validate_json(payload)
    except ValidationError as e:
        # Re-raised as the framework's own error rather than answered here: a
        # custom validator's ctx carries the raw ValueError, which the JSON
        # response cannot serialize — the 422 would render as a 500. Going
        # through RequestValidationError also gives this endpoint the same
        # {field, message} body as every other validation failure in the app.
        raise RequestValidationError(e.errors()) from e

    stored = await _store_attachment_file(file, current_user, db)

    service = TrainingSubmissionService(db)
    async with handle_service_errors("Failed to create submission"):
        try:
            submission = await service.create_submission(
                organization_id=current_user.organization_id,
                submitted_by=current_user.id,
                attachments=[stored],
                **data.model_dump(exclude_unset=True, exclude={"attachments"}),
            )
        except (ValueError, PermissionError, IntegrityError):
            # Validation failures happen before the write, while an integrity
            # failure means the database rejected the transaction. In either
            # case no row can own the bytes on disk.
            #
            # Deliberately narrow. Anything else may have failed *after* the
            # commit (a refresh that trips on a dropped connection), where the
            # submission — and for an auto-approved one its training record —
            # durably references this path. An orphaned file is recoverable;
            # a record whose evidence was deleted out from under it is not.
            await file_storage.delete_quietly(stored["file_path"])
            raise
        # A repeated client_request_id returns the submission the first
        # attempt stored, with that attempt's file, and so does losing the
        # race on its unique key. This attempt's upload then belongs to no
        # row, and retention, anonymisation and hard delete find files only
        # through a row, so nothing would ever remove it (pitfall #36).
        named = {
            entry.get("file_path")
            for entry in (submission.attachments or [])
            if isinstance(entry, dict)
        }
        if stored["file_path"] not in named:
            await file_storage.delete_quietly(stored["file_path"])
        return submission


@router.get("/my", response_model=list[TrainingSubmissionResponse])
async def get_my_submissions(
    status: str | None = Query(None, description="Filter by status"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get current user's training submissions."""
    service = TrainingSubmissionService(db)
    submissions = await service.get_submissions(
        organization_id=current_user.organization_id,
        user_id=current_user.id,
        status=status,
    )
    return submissions


@router.get("/pending", response_model=list[TrainingSubmissionResponse])
async def get_pending_submissions(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Get all pending submissions for review (training officers only)."""
    service = TrainingSubmissionService(db)
    submissions = await service.get_submissions(
        organization_id=current_user.organization_id,
        status="pending_review",
    )
    return submissions


@router.get("/pending/count")
async def get_pending_count(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Get count of pending submissions (for badge/notification)."""
    service = TrainingSubmissionService(db)
    count = await service.get_pending_count(current_user.organization_id)
    return {"pending_count": count}


@router.get("/all", response_model=list[TrainingSubmissionResponse])
async def get_all_submissions(
    status: str | None = Query(None, description="Filter by status"),
    user_id: str | None = Query(None, description="Filter by user"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Get all submissions (training officers only)."""
    service = TrainingSubmissionService(db)
    submissions = await service.get_submissions(
        organization_id=current_user.organization_id,
        user_id=user_id,
        status=status,
        limit=limit,
        offset=offset,
        # A draft is a member's unfinished note to themselves, not something
        # they have handed to the department — it stays out of the officer
        # queue unless an officer explicitly asks for that status.
        exclude_statuses=None if status else [SubmissionStatus.DRAFT.value],
    )
    approved_ids = {
        submission.training_record_id
        for submission in submissions
        if submission.status == SubmissionStatus.APPROVED
        and submission.training_record_id
    }
    if not approved_ids:
        return submissions

    result = await db.execute(
        select(TrainingRecord).where(
            TrainingRecord.organization_id == current_user.organization_id,
            TrainingRecord.id.in_(approved_ids),
        )
    )
    records = {record.id: record for record in result.scalars()}
    return [
        _officer_submission_response(
            submission,
            (
                records.get(submission.training_record_id)
                if submission.status == SubmissionStatus.APPROVED
                and submission.training_record_id is not None
                else None
            ),
        )
        for submission in submissions
    ]


def _officer_submission_response(
    submission: TrainingSubmission, record: TrainingRecord | None
) -> TrainingSubmissionResponse:
    response = TrainingSubmissionResponse.model_validate(submission)
    if record is None:
        return response
    # Keep the original submission intact. The officer queue displays and
    # edits the credited record once it exists.
    return response.model_copy(
        update={
            "course_name": record.course_name,
            "course_code": record.course_code,
            "training_type": record.training_type,
            "completion_date": record.completion_date or submission.completion_date,
            "hours_completed": record.hours_completed,
            "credit_hours": record.credit_hours,
            "certification_number": record.certification_number,
            "issuing_agency": record.issuing_agency,
            "expiration_date": record.expiration_date,
            "instructor": record.instructor,
            "location": record.location,
        }
    )


# ==================== Crew-Recorded Training ====================

# Assignments that mean the member was not actually on the shift.
_ABSENT_ASSIGNMENT_STATUSES = (
    AssignmentStatus.DECLINED,
    AssignmentStatus.CANCELLED,
    AssignmentStatus.NO_SHOW,
)


async def _may_record_crew_training(db: AsyncSession, user: User) -> bool:
    """``training.manage``, or able to serve as a shift officer.

    Any member whose rank, qualifications or completed training clear the
    officer seat may record a drill — the driver who could be in charge on
    another day included — whether or not they are today's assigned officer.
    The grant is narrow on purpose: it files *pending* submissions only. Every
    one waits for a training officer, who cannot be the recorder, so recording
    credits nobody by itself.
    """
    if _has_permission("training.manage", _collect_user_permissions(user)):
        return True
    return await ShiftEligibilityService(db).can_serve_as_shift_officer(
        user, str(user.organization_id)
    )


async def _require_crew_recorder(db: AsyncSession, user: User) -> None:
    if not await _may_record_crew_training(db, user):
        raise HTTPException(
            status_code=403,
            detail="Only members who can serve as a shift officer may record "
            "crew training.",
        )


@router.get("/crew/context", response_model=CrewRecordingContext)
async def get_crew_recording_context(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Whether the caller may record crew training, and the members to pick.

    Answers ``can_record: false`` rather than 403 so the app can decide
    whether to offer the action without treating every member's visit as an
    error. The member list is returned only to someone who may record.
    """
    if not await _may_record_crew_training(db, current_user):
        return CrewRecordingContext(can_record=False, members=[])

    result = await db.execute(
        select(User.id, User.first_name, User.last_name, User.preferred_name)
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.is_active)
        .order_by(User.last_name, User.first_name)
    )
    members = [
        CrewMemberOption(
            id=row.id,
            name=format_display_name(row.first_name, row.last_name, row.preferred_name)
            or "Unnamed member",
        )
        for row in result.all()
    ]
    return CrewRecordingContext(can_record=True, members=members)


@router.get("/crew/shifts", response_model=list[CrewShiftOption])
async def get_crew_shift_options(
    shift_date: date = Query(..., description="The day the training ran"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Shifts on a day, with who was on each, to pre-fill who was present."""
    await _require_crew_recorder(db, current_user)
    org_id = str(current_user.organization_id)

    shifts = (
        (
            await db.execute(
                select(Shift)
                .where(Shift.organization_id == org_id)
                .where(Shift.shift_date == shift_date)
                .where(Shift.status != ShiftStatus.CANCELLED)
                .order_by(Shift.start_time)
            )
        )
        .scalars()
        .all()
    )
    if not shifts:
        return []

    shift_ids = [str(shift.id) for shift in shifts]
    assignment_rows = (
        await db.execute(
            select(ShiftAssignment.shift_id, ShiftAssignment.user_id)
            .where(ShiftAssignment.organization_id == org_id)
            .where(ShiftAssignment.shift_id.in_(shift_ids))
            .where(ShiftAssignment.user_id.isnot(None))
            .where(
                ShiftAssignment.assignment_status.notin_(_ABSENT_ASSIGNMENT_STATUSES)
            )
        )
    ).all()
    crew: dict[str, list[str]] = {}
    for shift_id, user_id in assignment_rows:
        members = crew.setdefault(str(shift_id), [])
        if str(user_id) not in members:
            members.append(str(user_id))

    officer_ids = {str(s.shift_officer_id) for s in shifts if s.shift_officer_id}
    officer_names: dict[str, str] = {}
    if officer_ids:
        for row in (
            await db.execute(
                select(
                    User.id, User.first_name, User.last_name, User.preferred_name
                ).where(User.id.in_(officer_ids), User.organization_id == org_id)
            )
        ).all():
            officer_names[str(row.id)] = format_display_name(
                row.first_name, row.last_name, row.preferred_name
            )

    return [
        CrewShiftOption(
            id=shift.id,
            start_time=shift.start_time,
            end_time=shift.end_time,
            platoon=shift.platoon,
            shift_officer_name=(
                officer_names.get(str(shift.shift_officer_id))
                if shift.shift_officer_id
                else None
            ),
            member_ids=crew.get(str(shift.id), []),
        )
        for shift in shifts
    ]


@router.post("/crew", response_model=CrewTrainingResult, status_code=201)
async def record_crew_training(
    data: CrewTrainingCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Record a drill for every member present; each entry awaits review."""
    await _require_crew_recorder(db, current_user)
    service = TrainingSubmissionService(db)
    fields = data.model_dump(exclude={"member_ids", "shift_id", "category_id"})
    async with handle_service_errors("Failed to record crew training"):
        batch_id, submissions = await service.create_crew_submissions(
            organization_id=str(current_user.organization_id),
            recorded_by=str(current_user.id),
            member_ids=[str(m) for m in data.member_ids],
            shift_id=str(data.shift_id) if data.shift_id else None,
            category_id=str(data.category_id) if data.category_id else None,
            **fields,
        )
        await log_audit_event(
            db=db,
            event_type="crew_training_recorded",
            event_category="training",
            severity="info",
            event_data={
                "crew_batch_id": batch_id,
                "course_name": data.course_name,
                "hours_completed": data.hours_completed,
                "completion_date": str(data.completion_date),
                "shift_id": str(data.shift_id) if data.shift_id else None,
                "member_ids": [str(s.submitted_by) for s in submissions],
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return CrewTrainingResult(crew_batch_id=batch_id, submissions=submissions)


@router.post("/crew/{batch_id}/approve", response_model=CrewBatchApproveResult)
async def approve_crew_training(
    batch_id: str,
    review: CrewBatchApproveRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Approve every pending entry in a crew recording as it was recorded."""
    service = TrainingSubmissionService(db)
    async with handle_service_errors("Failed to approve crew training"):
        approved, skipped = await service.approve_crew_batch(
            batch_id=batch_id,
            reviewer_id=str(current_user.id),
            organization_id=str(current_user.organization_id),
            reviewer_notes=review.reviewer_notes,
        )
        await log_audit_event(
            db=db,
            event_type="crew_training_approved",
            event_category="training",
            severity="info",
            event_data={
                "crew_batch_id": batch_id,
                "approved_submission_ids": [str(s.id) for s in approved],
                "skipped_submission_ids": [str(s["submission_id"]) for s in skipped],
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return CrewBatchApproveResult(approved=len(approved), skipped=skipped)


@router.get("/{submission_id}", response_model=TrainingSubmissionResponse)
async def get_submission(
    submission_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """Get a specific submission. Members can see their own; officers can see all.

    At a shared station everyone sees only their own.
    """
    service = TrainingSubmissionService(db)
    # Org boundary enforced in the service query (404 hides cross-org
    # existence), then authorization: members may see only their own
    # submission; officers (training.manage) may see any in their org.
    # A same-org non-owner without the permission must be rejected —
    # submissions can carry PHI.
    submission = ensure_found(
        await service.get_submission(submission_id, current_user.organization_id),
        "Submission",
    )

    if submission.submitted_by != current_user.id and (
        at_station
        or not _has_permission(
            "training.manage", _collect_user_permissions(current_user)
        )
    ):
        raise HTTPException(
            status_code=403, detail="Not authorized to view this submission"
        )

    return submission


@router.patch("/{submission_id}", response_model=TrainingSubmissionResponse)
async def update_submission(
    submission_id: str,
    updates: TrainingSubmissionUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Update a submission (only by submitter, before approval)."""
    service = TrainingSubmissionService(db)
    async with handle_service_errors("Failed to update submission"):
        submission = await service.update_submission(
            submission_id=submission_id,
            user_id=current_user.id,
            organization_id=current_user.organization_id,
            **updates.model_dump(exclude_unset=True),
        )
        return submission


@router.delete("/{submission_id}", status_code=204)
async def delete_submission(
    submission_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Delete a submission (only by submitter, before approval)."""
    service = TrainingSubmissionService(db)
    async with handle_service_errors("Failed to delete submission"):
        # A withdrawn submission's certificate can carry PHI, and deleting
        # only the row leaves the file in the uploads volume, and in its
        # backups, indefinitely. The service queues the files in the delete's
        # own transaction; they are removed here once it has committed, and
        # the hourly sweep finishes any this does not (a failure after the
        # commit, a killed process). A file another row still names, such as
        # the voided record a reversal left, is kept.
        queued: list[str] = []
        await service.delete_submission(
            submission_id,
            current_user.id,
            current_user.organization_id,
            queued=queued,
        )
        if queued:
            await pending_file_deletions.process(
                db,
                str(current_user.organization_id),
                queued,
                areas=(StorageArea.SELF_REPORTS,),
            )
            await db.commit()


# ==================== Officer Review ====================


@router.post("/{submission_id}/review", response_model=TrainingSubmissionResponse)
async def review_submission(
    submission_id: str,
    review: SubmissionReviewRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Review a submission: approve, reject, or request revision."""
    service = TrainingSubmissionService(db)
    wants_apply = bool(
        review.action == "approve"
        and review.apply_to_program_id
        and review.apply_to_requirement_id
    )

    async with handle_service_errors("Failed to review submission"):
        from app.services.training_program_service import TrainingProgramService

        program_service = TrainingProgramService(db)

        # Validate the pipeline target BEFORE approving, so an invalid choice is
        # rejected up front with nothing changed — never "approved but couldn't
        # apply". get_submission gives us the member without mutating anything.
        if wants_apply:
            preview = await service.get_submission(
                submission_id, current_user.organization_id
            )
            if not preview:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found"
                )
            ok, apply_error = await program_service.validate_apply_target(
                user_id=preview.submitted_by,
                organization_id=current_user.organization_id,
                program_id=review.apply_to_program_id,
                requirement_id=review.apply_to_requirement_id,
                completed_on=preview.completion_date,
            )
            if not ok:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST, detail=apply_error
                )

        before = await service.get_submission(
            submission_id, current_user.organization_id
        )
        hours_submitted = before.hours_completed if before else None
        submission = await service.review_submission(
            submission_id=submission_id,
            reviewer_id=current_user.id,
            organization_id=current_user.organization_id,
            action=review.action,
            reviewer_notes=review.reviewer_notes,
            override_hours=review.override_hours,
            override_credit_hours=review.override_credit_hours,
            override_training_type=review.override_training_type,
        )

        await log_audit_event(
            db=db,
            event_type="training_submission_reviewed",
            event_category="training",
            severity="info",
            event_data={
                "submission_id": str(submission_id),
                "target_user_id": str(submission.submitted_by),
                "action": review.action,
                "hours_submitted": hours_submitted,
                "hours_approved": (
                    submission.hours_completed if review.action == "approve" else None
                ),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        # Re-check the result of the actual apply: the target can change after
        # the pre-flight validation (for example, if an enrollment is removed).
        if wants_apply:
            applied, apply_error = await program_service.apply_training_to_requirement(
                user_id=submission.submitted_by,
                organization_id=current_user.organization_id,
                program_id=review.apply_to_program_id,
                requirement_id=review.apply_to_requirement_id,
                hours=float(submission.hours_completed or 0),
                verified_by=current_user.id,
                source_id=str(submission_id),
                completed_on=submission.completion_date,
            )
            if not applied:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST, detail=apply_error
                )
            await log_audit_event(
                db=db,
                event_type="training_submission_applied_to_requirement",
                event_category="training",
                severity="info",
                event_data={
                    "submission_id": str(submission_id),
                    "target_user_id": str(submission.submitted_by),
                    "program_id": str(review.apply_to_program_id),
                    "requirement_id": str(review.apply_to_requirement_id),
                },
                user_id=str(current_user.id),
                username=current_user.username,
            )

        return submission


@router.post(
    "/{submission_id}/reverse-approval",
    response_model=TrainingSubmissionResponse,
)
async def reverse_submission_approval(
    submission_id: str,
    reason: str | None = Query(
        default=None, description="Why the approval is being reversed (audit trail)"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Reverse a mistaken approval: void the spawned record, un-apply any
    pipeline credit, and return the submission to pending review."""
    service = TrainingSubmissionService(db)
    async with handle_service_errors("Failed to reverse submission approval"):
        submission = await service.reverse_approval(
            submission_id=submission_id,
            reviewer_id=current_user.id,
            organization_id=current_user.organization_id,
            reason=reason,
        )
        await log_audit_event(
            db=db,
            event_type="training_submission_approval_reversed",
            event_category="training",
            severity="warning",
            event_data={"submission_id": str(submission_id), "reason": reason},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return submission


# ==================== Draft Submission ====================


@router.post("/{submission_id}/submit", response_model=TrainingSubmissionResponse)
async def submit_draft(
    submission_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Hand a saved draft to the department (submitter only)."""
    service = TrainingSubmissionService(db)
    async with handle_service_errors("Failed to submit draft"):
        submission = await service.submit_draft(
            submission_id=submission_id,
            user_id=current_user.id,
            organization_id=current_user.organization_id,
        )
        return submission


# ==================== Certificate Attachments ====================


# A member attaches proof of the training they are reporting — a certificate
# PDF or, far more often, a phone photo of a paper card. Stored, scanned and
# confined by FileStorageService under the organization's self-reports area.
#
# Approval copies these attachment dicts verbatim onto the TrainingRecord, so
# the record download route accepts the SELF_REPORTS area as well as its own;
# without that every approved member's certificate would 404 from their own
# training history.
SUBMISSION_FILE_RULES = FileRules(
    allowed_types={
        "application/pdf": ".pdf",
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/heic": ".heic",
        "image/heif": ".heif",
    },
    max_bytes=10 * 1024 * 1024,
    description="PDF, JPG, PNG, or HEIC",
)
# Statuses in which the submitter may still change what they sent. Mirrors the
# service's edit/delete guard: once an officer has ruled, the evidence is
# frozen with the decision.
EDITABLE_SUBMISSION_STATUSES = (
    SubmissionStatus.DRAFT,
    SubmissionStatus.PENDING_REVIEW,
    SubmissionStatus.REVISION_REQUESTED,
)


async def _load_submission_for_attachment(
    db: AsyncSession,
    submission_id: str,
    current_user: User,
    *,
    for_update: bool = False,
    at_station: bool = False,
) -> TrainingSubmission:
    """Fetch a submission in the caller's org, enforcing attachment access.

    The submitter may read their own attachments; everyone else needs
    ``training.manage`` — a certificate can carry PHI, so a same-org member
    without the permission is refused like any other reader.

    ``for_update`` locks the row for a path that rewrites the list, so it
    serializes with an approval (pitfall #27).
    """
    service = TrainingSubmissionService(db)
    submission = ensure_found(
        await service.get_submission(
            submission_id, current_user.organization_id, for_update=for_update
        ),
        "Submission",
    )

    if str(submission.submitted_by) != str(current_user.id) and (
        at_station
        or not _has_permission(
            "training.manage", _collect_user_permissions(current_user)
        )
    ):
        raise HTTPException(
            status_code=403,
            detail="Not authorized to access this submission's attachments.",
        )
    return submission


def _confined_path(attachment, organization_id) -> str | None:
    """A stored self-report attachment of the submission's own organization;
    see :func:`app.services.member_files.confined_attachment_path`."""
    return confined_attachment_path(
        attachment, organization_id, StorageArea.SELF_REPORTS
    )


async def _store_attachment_file(
    file: UploadFile,
    current_user: User,
    db: AsyncSession,
    submission_id: str | None = None,
) -> dict:
    """Validate, malware-scan and store an upload; return its attachment dict.

    MIME type comes from the file's magic bytes, never the client-supplied
    Content-Type, and the stored name is server-generated with a magic-derived
    extension so a double extension (cert.pdf.exe) cannot survive the trip.
    A create-with-attachment has no submission id yet, so its file sits
    directly under the organization's self-reports area.
    """
    stored = await file_storage.FileStorageService(db).store_upload(
        file,
        organization_id=current_user.organization_id,
        area=StorageArea.SELF_REPORTS,
        rules=SUBMISSION_FILE_RULES,
        user=current_user,
        record_id=submission_id,
        upload_kind="self_report_certificate",
        drop_photo_metadata=True,
    )
    return {
        "id": new_entry_id(),
        "file_name": stored.original_name,
        "file_path": stored.path,
        "file_type": stored.mime_type,
        "file_size": stored.size,
        "uploaded_at": datetime.now(timezone.utc).isoformat(),
        "uploaded_by": str(current_user.id),
    }


@router.post("/{submission_id}/attachments")
async def upload_submission_attachment(
    submission_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Attach a certificate or photo to a submission (submitter only)."""
    submission = await _load_submission_for_attachment(db, submission_id, current_user)

    if str(submission.submitted_by) != str(current_user.id):
        raise HTTPException(
            status_code=403,
            detail="Only the submitter can attach a certificate.",
        )

    try:
        assert_member_may_change(submission)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))

    if submission.status not in EDITABLE_SUBMISSION_STATUSES:
        raise HTTPException(
            status_code=400,
            detail="Cannot attach to a submission that has been approved or rejected.",
        )

    attachment = await _store_attachment_file(
        file, current_user, db, submission_id=str(submission.id)
    )

    # Storing and scanning ran outside any lock, so a slow upload never holds
    # up an approval. Re-read the row locked and check again before writing:
    # an approval, or a removal, may have committed meanwhile, and the list
    # must be built from what is there now.
    submission = await _load_submission_for_attachment(
        db, submission_id, current_user, for_update=True
    )
    if submission.status not in EDITABLE_SUBMISSION_STATUSES:
        await db.rollback()
        await file_storage.delete_quietly(attachment["file_path"])
        raise HTTPException(
            status_code=400,
            detail="Cannot attach to a submission that has been approved or rejected.",
        )

    # Plain JSON column — reassign rather than append in place so SQLAlchemy
    # detects the change (CLAUDE.md pitfall #12).
    submission.attachments = list(submission.attachments or []) + [attachment]
    flag_modified(submission, "attachments")

    try:
        await db.commit()
    except Exception as e:
        await file_storage.delete_quietly(attachment["file_path"])
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    # Past the commit: the list names the file, so a failure from here on
    # must not remove it.
    await db.refresh(submission)

    return {
        "submission_id": submission_id,
        "attachments": sanitize_attachments(submission.attachments),
    }


@router.get("/{submission_id}/attachments")
async def get_submission_attachments(
    submission_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """List a submission's attachments (metadata only, no file paths)."""
    submission = await _load_submission_for_attachment(
        db, submission_id, current_user, at_station=at_station
    )
    return {
        "submission_id": submission_id,
        "attachments": sanitize_attachments(submission.attachments),
    }


@router.get("/{submission_id}/attachments/{entry}/download")
async def download_submission_attachment(
    submission_id: str,
    entry: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Stream one stored attachment.

    ``entry`` is the attachment's id, or, for clients written against the
    older route, its index (a string of digits). By id, a list held across a
    removal still downloads the file the reader clicked.
    """

    submission = await _load_submission_for_attachment(db, submission_id, current_user)
    found = resolve_entry(submission.attachments, entry)
    if found is None:
        raise HTTPException(status_code=404, detail="Attachment not found")

    attachment = found[1]
    if is_removal_marker(attachment):
        raise HTTPException(
            status_code=410,
            detail=REMOVED_DOWNLOAD_DETAIL[attachment["removed_reason"]],
        )
    real_path = _confined_path(attachment, submission.organization_id)
    # A legacy bare-string attachment has no path to confine, so `real_path` is
    # already None for it; the isinstance narrows the type for what follows.
    if not real_path or not isinstance(attachment, dict):
        raise HTTPException(status_code=404, detail="Attachment file not found")

    if not await file_storage.exists(real_path):
        raise HTTPException(status_code=404, detail="Attachment file not found")

    await log_audit_event(
        db=db,
        event_type="training_submission_attachment_downloaded",
        event_category="training",
        severity="info",
        event_data={
            "submission_id": submission_id,
            "attachment_id": attachment.get("id"),
            "member_id": str(submission.submitted_by),
        },
        user_id=str(current_user.id),
    )

    filename = download_names.descriptive_filename(
        submission.completion_date,
        await download_names.member_name_for(
            db, submission.submitted_by, submission.organization_id
        ),
        submission.course_name,
        extension=download_names.stored_extension(real_path),
        fallback=download_names.original_stem(attachment.get("file_name"))
        or "certificate",
    )
    return await file_storage.file_response(
        real_path,
        media_type=attachment.get("file_type") or "application/octet-stream",
        filename=filename,
    )


@router.delete("/{submission_id}/attachments/{entry}", status_code=204)
async def delete_submission_attachment(
    submission_id: str,
    entry: str,
    expected_id: str | None = Query(
        default=None,
        description=(
            "With a legacy index: the id the client believes is at that "
            "index. A mismatch answers 409 and changes nothing."
        ),
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Remove an attachment the member added (submitter only, before a ruling).

    ``entry`` is the attachment's id. Removing an id that is not there
    answers 204 and changes nothing, so a retry after a lost response is
    safe (pitfall #36); the row lock below is what makes that check and the
    removal one decision. A string of digits is a legacy index, deprecated:
    a retry by index removes whichever entry has moved into the slot, unless
    ``expected_id`` names the entry meant, in which case a moved list answers
    409.
    """
    service = TrainingSubmissionService(db)
    # The evidence check below reads the department's config, and get_config
    # commits when it creates the default row. Settled before the lock, that
    # commit cannot release it mid-removal.
    await service.get_config(current_user.organization_id)
    submission = await _load_submission_for_attachment(
        db, submission_id, current_user, for_update=True
    )

    if str(submission.submitted_by) != str(current_user.id):
        raise HTTPException(
            status_code=403,
            detail="Only the submitter can remove an attachment.",
        )

    try:
        found = resolve_entry(submission.attachments, entry, expected_id)
    except EntryMoved:
        raise HTTPException(
            status_code=409,
            detail="The attachment list has changed. Reload it and try again.",
        )
    if found is None:
        if parse_entry_ref(entry).index is not None:
            raise HTTPException(status_code=404, detail="Attachment not found")
        # Before the status check: a retry arriving after the approval is
        # still a repeat of a removal that happened, not a new request.
        return

    try:
        assert_member_may_change(submission)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))

    if submission.status not in EDITABLE_SUBMISSION_STATUSES:
        raise HTTPException(
            status_code=400,
            detail="Cannot change attachments after a decision has been made.",
        )

    attachments = list(submission.attachments or [])
    removed = attachments.pop(found[0])

    # Removing the last one would leave a filed submission sitting in the
    # review queue with no evidence behind it, which is the state the
    # department's `attachments: required` setting exists to prevent. A draft
    # is not in front of anybody yet, so it may be emptied freely.
    if submission.status != SubmissionStatus.DRAFT:
        try:
            await service.assert_evidence_requirement(
                current_user.organization_id, attachments
            )
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))

    submission.attachments = attachments
    flag_modified(submission, "attachments")
    await db.commit()

    # After the commit, and only if nothing else names it: the same list may
    # carry the file twice, and a voided record a reversal left behind still
    # names the certificate it was copied from.
    removed_path = _confined_path(removed, submission.organization_id)
    if removed_path:
        await member_files.remove_unreferenced_files(
            db,
            str(submission.organization_id),
            {removed_path},
            subject_id=f"submission {submission_id}",
            areas=(StorageArea.SELF_REPORTS,),
        )
