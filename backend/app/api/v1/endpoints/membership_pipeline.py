"""
Membership Pipeline API Endpoints

Endpoints for managing prospective member pipelines, prospects,
step progression, and transfer to full membership.
"""

from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    UploadFile,
    status,
)
from loguru import logger
from pydantic import BaseModel
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    get_current_user,
    require_permission,
    user_has_permission,
)
from app.api.prospect_access import (
    Level,
    require_interview_access,
    require_pipeline_reader,
    require_prospect_access,
    require_view_all,
)
from app.api.prospect_privacy import (
    block_self_interview_access,
    block_self_prospect_access,
    get_hidden_prospect_ids,
)
from app.api.v1.endpoints.users import (
    _canonical_rank_or_400,
    _enforce_rank_grant_ceiling,
    _enforce_role_grant_ceiling,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.permissions import SENSITIVE_ANSWERS_VIEW
from app.core.security_middleware import get_client_ip
from app.core.utils import handle_service_errors, safe_error_detail
from app.models.event import Event
from app.models.membership_pipeline import PipelineStepType, ProspectStatus
from app.models.user import Role, User
from app.schemas.membership_pipeline import (
    ActivityLogResponse,
    AdvanceProspectRequest,
    AssignPackageToElectionRequest,
    AssignStageRequest,
    BulkActionItemResult,
    BulkActionResponse,
    BulkAdvanceRequest,
    BulkStatusRequest,
    CompleteStepRequest,
    ElectionPackageCreate,
    ElectionPackageResponse,
    ElectionPackageUpdate,
    FollowUpAnswersResponse,
    FollowUpFormRequestResponse,
    InterviewCreate,
    InterviewRequirementProgress,
    InterviewResponse,
    InterviewUpdate,
    KanbanBoardResponse,
    KanbanColumnResponse,
    MedicalRequirementProgress,
    PaginatedProspectListResponse,
    PendingSignOffResponse,
    PipelineCreate,
    PipelineListResponse,
    PipelineResponse,
    PipelineStatsResponse,
    PipelineStepCreate,
    PipelineStepResponse,
    PipelineStepUpdate,
    PipelineUpdate,
    ProspectAccessResponse,
    ProspectAssignmentCreate,
    ProspectAssignmentResponse,
    ProspectCreate,
    ProspectDocumentResponse,
    ProspectEventLinkCreate,
    ProspectEventLinkResponse,
    ProspectListResponse,
    ProspectReferencesResponse,
    ProspectResponse,
    ProspectSourceEventResponse,
    ProspectStatusChangeRequest,
    ProspectUpdate,
    PurgeInactiveRequest,
    PurgeInactiveResponse,
    RecruitmentPauseRequest,
    RecruitmentStatusResponse,
    ReferenceCheckProgress,
    ReferenceCreate,
    ReferenceResponse,
    ReferenceUpdate,
    ReportStageGroupsUpdate,
    StepApprovalRequest,
    StepApprovalResponse,
    StepReorderRequest,
    TransferProspectRequest,
    TransferProspectResponse,
)
from app.services import file_storage_service as file_storage
from app.services import membership_pipeline_service
from app.services.email_service import welcome_email_can_send
from app.services.file_storage_service import (
    FileRules,
    FileStorageService,
    StorageArea,
)
from app.services.follow_up_form_service import FollowUpFormService
from app.services.membership_pipeline_service import (
    DuplicateApplicantError,
    ElectionStageAmbiguousError,
    MembershipPipelineService,
    describe_existing_applicant,
    duplicate_applicant_message,
    effective_step_type,
    interviewer_title,
)
from app.services.module_documents import serve_document
from app.services.prospect_access import (
    ProspectAccess,
    assigned_prospect_ids,
    visible_prospect_ids,
)
from app.services.prospect_assignment_service import ProspectAssignmentService
from app.services.prospect_reference_service import ProspectReferenceService
from app.services.recruitment_pause_service import (
    PauseStateChangedError,
    RecruitmentPauseService,
    release_held_in_background,
)
from app.utils import download_names
from app.utils.download_names import original_stem
from app.utils.org_timezone import resolve_scheduling_timezone

# Applied router-wide, not per route: every endpoint that takes a
# {prospect_id} path parameter — including ones added later — must refuse to
# serve the caller their own prospective-membership file. See
# app/api/prospect_privacy.py for why.
router = APIRouter(dependencies=[Depends(block_self_prospect_access)])


# The widget shows a glance, not the queue: the most recent applicants, with a
# "View all" link (queue_url) to the full list (owner decision, MP-08).
PIPELINE_WIDGET_DETAIL_LIMIT = 10


class PipelineWidgetResponse(BaseModel):
    """Privacy-preserving dashboard summary; never a substitute for the queue."""

    total: int
    by_status: dict[str, int]
    aging: dict[str, int]
    # At most PIPELINE_WIDGET_DETAIL_LIMIT entries, most recently created
    # first. ``details_truncated`` says more exist behind ``queue_url``.
    details: list[dict[str, str]] | None = None
    details_truncated: bool = False
    queue_url: str = "/prospective-members?status=active"


@router.get("/widget-summary", response_model=PipelineWidgetResponse)
async def pipeline_widget_summary(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_view_all()),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
):
    """Aggregate the prospect workflow without exposing applicant records.

    View-only users receive counts and aging buckets.  Names are deliberately
    opt-in for managers, matching the detailed-record permission boundary.
    All results omit the caller's own prospective-membership record.
    """
    from app.models.membership_pipeline import ProspectiveMember

    # Counted in SQL: loading every prospect row (PII columns included) to
    # count them scaled with the department's whole applicant history.
    scope = [ProspectiveMember.organization_id == current_user.organization_id]
    if hidden_prospect_ids:
        scope.append(ProspectiveMember.id.notin_(hidden_prospect_ids))

    by_status: dict[str, int] = {}
    status_rows = await db.execute(
        select(ProspectiveMember.status, func.count(ProspectiveMember.id))
        .where(*scope)
        .group_by(ProspectiveMember.status)
    )
    for status_value, count in status_rows.all():
        key = str(getattr(status_value, "value", status_value))
        by_status[key] = by_status.get(key, 0) + int(count)
    total = sum(by_status.values())

    # Buckets match the whole-days age the Python version computed:
    # ``(now - created).days <= 7`` is ``created > now - 8 days``, and
    # ``<= 30`` is ``created > now - 31 days``. A missing created_at counted
    # as age 0, so it stays in the newest bucket.
    now = datetime.now(timezone.utc)
    created = ProspectiveMember.created_at
    newest = or_(created.is_(None), created > now - timedelta(days=8))
    middle = and_(
        created <= now - timedelta(days=8), created > now - timedelta(days=31)
    )
    aging_row = (
        await db.execute(
            select(
                func.coalesce(func.sum(case((newest, 1), else_=0)), 0),
                func.coalesce(func.sum(case((middle, 1), else_=0)), 0),
            ).where(*scope)
        )
    ).one()
    week, month = int(aging_row[0]), int(aging_row[1])
    aging = {
        "0_7_days": week,
        "8_30_days": month,
        "31_plus_days": total - week - month,
    }

    can_detail = user_has_permission(current_user, "prospective_members.manage")
    details = None
    if can_detail:
        # Only the columns the widget shows, most recent first, capped.
        detail_rows = await db.execute(
            select(
                ProspectiveMember.id,
                ProspectiveMember.first_name,
                ProspectiveMember.last_name,
                ProspectiveMember.status,
            )
            .where(*scope)
            .order_by(ProspectiveMember.created_at.desc(), ProspectiveMember.id.desc())
            .limit(PIPELINE_WIDGET_DETAIL_LIMIT)
        )
        details = [
            {
                "id": str(row_id),
                "name": f"{first or ''} {last or ''}".strip(),
                "status": str(getattr(status_value, "value", status_value)),
            }
            for row_id, first, last, status_value in detail_rows.all()
        ]
    return PipelineWidgetResponse(
        total=total,
        by_status=by_status,
        aging=aging,
        details=details,
        details_truncated=details is not None and total > len(details),
    )


# ============================================
# Pipeline Endpoints
# ============================================


@router.get("/pipelines", response_model=list[PipelineListResponse])
async def list_pipelines(
    include_templates: bool = Query(True, description="Include template pipelines"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_pipeline_reader),
):
    """
    List all membership pipelines for the organization.

    **Requires permission: prospective_members.view, prospective_members.manage or prospective_members.view_all, or an assignment to any applicant**
    """
    service = MembershipPipelineService(db)
    pipelines = await service.list_pipelines(
        current_user.organization_id, include_templates
    )

    result = []
    for p in pipelines:
        result.append(
            PipelineListResponse(
                id=p.id,
                name=p.name,
                description=p.description,
                is_template=bool(p.is_template),
                is_default=bool(p.is_default),
                is_active=bool(p.is_active),
                recruitment_paused=bool(p.recruitment_paused),
                auto_transfer_on_approval=bool(p.auto_transfer_on_approval),
                step_count=len(p.steps) if p.steps else 0,
                prospect_count=getattr(p, "prospect_count", 0),
                created_at=p.created_at,
            )
        )
    return result


@router.post(
    "/pipelines", response_model=PipelineResponse, status_code=status.HTTP_201_CREATED
)
async def create_pipeline(
    data: PipelineCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
):
    """
    Create a new membership pipeline.

    **Requires permission: members.manage or prospective_members.manage**
    """
    service = MembershipPipelineService(db)
    steps = None
    if data.steps:
        steps = [s.model_dump() for s in data.steps]

    try:
        pipeline = await service.create_pipeline(
            organization_id=current_user.organization_id,
            name=data.name,
            description=data.description,
            is_template=data.is_template,
            is_default=data.is_default,
            is_active=data.is_active,
            auto_transfer_on_approval=data.auto_transfer_on_approval,
            inactivity_config=data.inactivity_config,
            conversion_config=(
                data.conversion_config.model_dump() if data.conversion_config else None
            ),
            steps=steps,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    await log_audit_event(
        db=db,
        event_type="membership_pipeline.pipeline_created",
        event_category="membership",
        severity="info",
        event_data={"pipeline_name": data.name, "pipeline_id": str(pipeline.id)},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return pipeline


@router.get("/pipelines/{pipeline_id}", response_model=PipelineResponse)
async def get_pipeline(
    pipeline_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_pipeline_reader),
):
    """
    Get a single pipeline with its steps.

    **Requires permission: prospective_members.view, prospective_members.manage or prospective_members.view_all, or an assignment to any applicant**
    """
    service = MembershipPipelineService(db)
    pipeline = await service.get_pipeline(
        str(pipeline_id), current_user.organization_id
    )
    if not pipeline:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found"
        )
    return pipeline


@router.put("/pipelines/{pipeline_id}", response_model=PipelineResponse)
async def update_pipeline(
    pipeline_id: UUID,
    data: PipelineUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
):
    """
    Update a pipeline's properties.

    **Requires permission: members.manage or prospective_members.manage**
    """
    service = MembershipPipelineService(db)
    # apply_updates raises ValueError for a null aimed at a NOT NULL column
    # (name, public_show_future_stages); unhandled, that was a 500.
    try:
        pipeline = await service.update_pipeline(
            str(pipeline_id),
            current_user.organization_id,
            data.model_dump(exclude_unset=True),
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if not pipeline:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found"
        )
    return pipeline


@router.get(
    "/pipelines/{pipeline_id}/recruitment-status",
    response_model=RecruitmentStatusResponse,
)
async def get_recruitment_status(
    pipeline_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
):
    """
    Whether recruitment is paused on a pipeline, and how many applicants the
    pause is holding.

    **Requires permission: members.manage or prospective_members.manage**
    """
    result = await RecruitmentPauseService(db).status(
        str(pipeline_id), current_user.organization_id
    )
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found"
        )
    return result


@router.post(
    "/pipelines/{pipeline_id}/recruitment-pause",
    response_model=RecruitmentStatusResponse,
)
async def pause_recruitment(
    pipeline_id: UUID,
    data: RecruitmentPauseRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
):
    """
    Pause recruitment on a pipeline, or change the settings of a pause in force.

    While paused, a new application is kept on file (mode `hold`) or refused
    (mode `closed`). With `freeze_applicants`, applicants already in the
    pipeline are put on hold until recruitment re-opens. A request that names
    `expect_paused` is refused with 409 when that is no longer the state.

    **Requires permission: members.manage or prospective_members.manage**
    """
    try:
        result = await RecruitmentPauseService(db).pause(
            str(pipeline_id),
            current_user.organization_id,
            mode=data.mode,
            freeze_applicants=data.freeze_applicants,
            message=data.message,
            reopens_at=data.reopens_at,
            retention_days=data.retention_days,
            paused_by=str(current_user.id),
            expect_paused=data.expect_paused,
        )
    except PauseStateChangedError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found"
        )
    await log_audit_event(
        db=db,
        event_type="membership_pipeline.recruitment_paused",
        event_category="membership",
        severity="info",
        event_data={
            "pipeline_id": str(pipeline_id),
            "mode": result["mode"],
            "retention_days": result["retention_days"],
            "freeze_applicants": result["freeze_applicants"],
            "reopens_at": (
                result["reopens_at"].isoformat() if result["reopens_at"] else None
            ),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return result


@router.post(
    "/pipelines/{pipeline_id}/recruitment-reopen",
    response_model=RecruitmentStatusResponse,
)
async def reopen_recruitment(
    pipeline_id: UUID,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
):
    """
    Re-open recruitment on a paused pipeline.

    Every application the pause was holding is released and its applicant
    emailed. The release runs after the response, so the counts returned are
    those still held at the moment of re-opening.

    **Requires permission: members.manage or prospective_members.manage**
    """
    try:
        result = await RecruitmentPauseService(db).reopen(
            str(pipeline_id), current_user.organization_id
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found"
        )
    await log_audit_event(
        db=db,
        event_type="membership_pipeline.recruitment_reopened",
        event_category="membership",
        severity="info",
        event_data={
            "pipeline_id": str(pipeline_id),
            "held_new": result["held_new_count"],
            "held_in_progress": result["held_in_progress_count"],
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    # One email per held applicant: too slow to make the officer wait on.
    background_tasks.add_task(
        release_held_in_background,
        str(pipeline_id),
        str(current_user.organization_id),
        str(current_user.id),
    )
    return result


@router.patch(
    "/pipelines/{pipeline_id}/report-settings",
    response_model=PipelineResponse,
)
async def update_pipeline_report_settings(
    pipeline_id: UUID,
    data: ReportStageGroupsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
):
    """
    Update report stage groups for a pipeline.

    Allows coordinators to configure which stages are merged
    together when generating pipeline reports.

    **Requires permission: members.manage or prospective_members.manage**
    """
    service = MembershipPipelineService(db)
    pipeline = await service.get_pipeline(
        str(pipeline_id), current_user.organization_id
    )
    if not pipeline:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found"
        )

    # Validate that all step_ids belong to this pipeline
    valid_step_ids = {str(step.id) for step in pipeline.steps}
    for group in data.report_stage_groups:
        for step_id in group.step_ids:
            if step_id not in valid_step_ids:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Step ID {step_id} does not belong to this pipeline",
                )

    groups_data = [g.model_dump() for g in data.report_stage_groups]
    updated = await service.update_pipeline(
        str(pipeline_id),
        current_user.organization_id,
        {"report_stage_groups": groups_data},
    )
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to update report settings",
        )
    return updated


@router.delete("/pipelines/{pipeline_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_pipeline(
    pipeline_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
):
    """
    Delete a pipeline.

    **Requires permission: members.manage or prospective_members.manage**
    """
    service = MembershipPipelineService(db)
    try:
        deleted = await service.delete_pipeline(
            str(pipeline_id), current_user.organization_id
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found"
        )
    await log_audit_event(
        db=db,
        event_type="membership_pipeline.pipeline_deleted",
        event_category="membership",
        severity="warning",
        event_data={"pipeline_id": str(pipeline_id)},
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.post(
    "/pipelines/{pipeline_id}/duplicate",
    response_model=PipelineResponse,
    status_code=status.HTTP_201_CREATED,
)
async def duplicate_pipeline(
    pipeline_id: UUID,
    name: str = Query(..., description="Name for the duplicated pipeline"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
):
    """
    Duplicate a pipeline (useful for creating from templates).

    **Requires permission: members.manage or prospective_members.manage**
    """
    service = MembershipPipelineService(db)
    pipeline = await service.duplicate_pipeline(
        str(pipeline_id),
        current_user.organization_id,
        new_name=name,
        created_by=current_user.id,
    )
    if not pipeline:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Source pipeline not found"
        )
    return pipeline


@router.post(
    "/pipelines/{pipeline_id}/seed-templates", status_code=status.HTTP_201_CREATED
)
async def seed_templates(
    pipeline_id: str = "default",
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
):
    """
    Seed default pipeline templates for the organization.

    **Requires permission: members.manage or prospective_members.manage**
    """
    service = MembershipPipelineService(db)
    await service.seed_default_templates(current_user.organization_id, current_user.id)
    return {"message": "Default pipeline templates created"}


# ============================================
# Pipeline Step Endpoints
# ============================================


@router.get("/validate-form/{form_id}")
async def validate_form_for_pipeline(
    form_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("prospective_members.manage")),
):
    """
    Check whether a form has the fields required by the membership
    pipeline (first name, last name, email).

    Returns mapped fields, any missing required fields, and
    suggestions for fixing gaps.  Called by the stage config modal
    when the user selects a form.

    **Requires permission: prospective_members.manage**
    """
    from app.models.forms import Form

    form_result = await db.execute(
        select(Form).where(
            Form.id == str(form_id),
            Form.organization_id == current_user.organization_id,
        )
    )
    if not form_result.scalar_one_or_none():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Form not found"
        )

    service = MembershipPipelineService(db)
    return await service.validate_form_for_pipeline(str(form_id))


@router.get("/pipelines/{pipeline_id}/steps", response_model=list[PipelineStepResponse])
async def list_steps(
    pipeline_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_pipeline_reader),
):
    """
    List all steps for a pipeline.

    **Requires permission: prospective_members.view, prospective_members.manage or prospective_members.view_all, or an assignment to any applicant**
    """
    service = MembershipPipelineService(db)
    pipeline = await service.get_pipeline(
        str(pipeline_id), current_user.organization_id
    )
    if not pipeline:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found"
        )
    return sorted(pipeline.steps, key=lambda s: s.sort_order)


@router.post(
    "/pipelines/{pipeline_id}/steps",
    response_model=PipelineStepResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_step(
    pipeline_id: UUID,
    data: PipelineStepCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
):
    """
    Add a step to a pipeline.

    **Requires permission: members.manage or prospective_members.manage**
    """
    service = MembershipPipelineService(db)
    try:
        step = await service.add_step(
            str(pipeline_id),
            current_user.organization_id,
            # exclude_unset, as update_step already does, so a field the client
            # left out arrives absent rather than as the schema's default.
            # add_step places a stage with no sort_order after the last one;
            # dumping the default 0 instead told it the caller had asked for
            # position 0, and on a pipeline whose live stages start at 5 that
            # is not even a collision — the new stage silently went first.
            # Every other field add_step reads has the same fallback here as
            # the schema declares, so nothing else changes shape.
            data.model_dump(exclude_unset=True),
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if not step:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found"
        )
    return step


@router.put(
    "/pipelines/{pipeline_id}/steps/reorder", response_model=list[PipelineStepResponse]
)
async def reorder_steps(
    pipeline_id: UUID,
    data: StepReorderRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
):
    """
    Reorder steps in a pipeline by providing an ordered list of step IDs.

    **Requires permission: members.manage or prospective_members.manage**
    """
    service = MembershipPipelineService(db)
    try:
        steps = await service.reorder_steps(
            str(pipeline_id),
            current_user.organization_id,
            [str(sid) for sid in data.step_ids],
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )
    if steps is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found"
        )
    return steps


@router.put(
    "/pipelines/{pipeline_id}/steps/{step_id}", response_model=PipelineStepResponse
)
async def update_step(
    pipeline_id: UUID,
    step_id: UUID,
    data: PipelineStepUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
):
    """
    Update a pipeline step.

    **Requires permission: members.manage or prospective_members.manage**
    """
    service = MembershipPipelineService(db)
    try:
        step = await service.update_step(
            str(step_id),
            str(pipeline_id),
            current_user.organization_id,
            data.model_dump(exclude_unset=True),
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if not step:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Step or pipeline not found"
        )
    return step


@router.delete(
    "/pipelines/{pipeline_id}/steps/{step_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_step(
    pipeline_id: UUID,
    step_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
):
    """
    Remove a step from a pipeline.

    **Requires permission: members.manage or prospective_members.manage**
    """
    service = MembershipPipelineService(db)
    deleted = await service.delete_step(
        str(step_id), str(pipeline_id), current_user.organization_id
    )
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Step or pipeline not found"
        )
    # Deleting a stage deletes every applicant's progress record for it, so
    # the trail has to say who removed it.
    await log_audit_event(
        db=db,
        event_type="membership_pipeline.step_deleted",
        event_category="membership",
        severity="warning",
        event_data={"pipeline_id": str(pipeline_id), "step_id": str(step_id)},
        user_id=str(current_user.id),
        username=current_user.username,
        organization_id=str(current_user.organization_id),
    )


async def _listed_prospect_ids(
    db: AsyncSession, user: User, assigned_to_me: bool
) -> set[str] | None:
    """The applicants a board or list shows: everyone the caller may see, or,
    with ``assigned_to_me``, only those they are assigned to. The assigned set
    is always within what the caller may see, so the toggle can only narrow."""
    if assigned_to_me:
        return await assigned_prospect_ids(db, user)
    return await visible_prospect_ids(db, user)


# ============================================
# Kanban Board Endpoint
# ============================================


@router.get("/pipelines/{pipeline_id}/kanban", response_model=KanbanBoardResponse)
async def get_kanban_board(
    pipeline_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "prospective_members.view",
            "prospective_members.manage",
            "prospective_members.view_all",
        )
    ),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
    assigned_to_me: bool = Query(
        False,
        description="Only the applicants the caller is assigned to",
    ),
):
    """
    Get the kanban board view for a pipeline.

    Returns prospects grouped by their current step, omitting the caller's
    own prospective-membership record if they have one. Cards are capped;
    each column's ``count`` is the true total regardless, and ``truncated``
    says whether anything was withheld.

    **Requires permission: prospective_members.view, prospective_members.manage or prospective_members.view_all.** Without prospective_members.view_all, only the applicants the caller is assigned to are included.
    """
    service = MembershipPipelineService(db)
    board = await service.get_kanban_board(
        str(pipeline_id),
        current_user.organization_id,
        exclude_prospect_ids=hidden_prospect_ids,
        only_prospect_ids=await _listed_prospect_ids(db, current_user, assigned_to_me),
    )
    if not board:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found"
        )

    now = datetime.now(timezone.utc)
    pending = await FollowUpFormService(db).pending_contact_changes(
        [str(p.id) for column in board["columns"] for p in column["prospects"]],
        current_user.organization_id,
    )
    return KanbanBoardResponse(
        pipeline=board["pipeline"],
        columns=[
            KanbanColumnResponse(
                step=column["step"],
                prospects=[
                    _prospect_list_item(p, now, pending) for p in column["prospects"]
                ],
                count=column["count"],
            )
            for column in board["columns"]
        ],
        total_prospects=board["total_prospects"],
        returned_prospects=board["returned_prospects"],
        truncated=board["truncated"],
    )


# ============================================
# Pipeline Statistics
# ============================================


@router.get("/pipelines/{pipeline_id}/stats", response_model=PipelineStatsResponse)
async def get_pipeline_stats(
    pipeline_id: UUID,
    search: str | None = Query(
        None, description="Count only prospects matching this name/email search"
    ),
    event_id: UUID | None = Query(
        None, description="Count only prospects linked to this event"
    ),
    assigned_to_me: bool = Query(
        False,
        description="Count only the applicants the caller is assigned to",
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_view_all()),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
):
    """
    Get statistics for a pipeline (counts by status, by step, conversion rate).

    Counts exclude the caller's own prospective-membership record so the
    totals reconcile with the list and board views.

    ``search`` and ``event_id`` narrow the counted population the same way they
    narrow ``GET /prospects``, so a filtered board's header describes the
    applicants on screen rather than the whole pipeline. ``assigned_to_me``
    narrows them to the applicants the caller is assigned to, as it narrows the
    list and the board when My applicants is on. All are optional and omitting
    them returns the whole-pipeline counts, which is what every client written
    before they existed sends.

    The caller's status filter is deliberately not accepted here: it applies to
    the open-pipeline view alone, and counting through it would zero the
    Rejected / Withdrawn / Converted badges this same response feeds.

    **Requires permission: prospective_members.view_all**
    """
    if event_id is not None:
        # A client-supplied FK, so confirm it is this organization's event
        # before counting through it (CLAUDE.md #14c) -- the same check
        # GET /prospects makes, for the same reason.
        await _require_org_event(db, str(event_id), current_user.organization_id)

    service = MembershipPipelineService(db)
    stats = await service.get_pipeline_stats(
        str(pipeline_id),
        current_user.organization_id,
        exclude_prospect_ids=hidden_prospect_ids,
        search=search,
        event_id=str(event_id) if event_id else None,
        only_prospect_ids=(
            await assigned_prospect_ids(db, current_user) if assigned_to_me else None
        ),
    )
    if not stats:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found"
        )
    return stats


# ============================================
# Purge Inactive Prospects
# ============================================


@router.post(
    "/pipelines/{pipeline_id}/purge-inactive", response_model=PurgeInactiveResponse
)
async def purge_inactive_prospects(
    pipeline_id: UUID,
    data: PurgeInactiveRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
    _sees_all: User = Depends(require_view_all()),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
):
    """
    Permanently delete inactive prospects from a pipeline, with their files.

    Only applications in the ``inactive`` status are deleted; any other id is
    skipped, and ``purged_count`` is the number actually deleted. With no
    ``prospect_ids``, every inactive application in the pipeline is purged.

    The caller's own application is never purged, named or not: the body
    carries ids the router's path-parameter guard cannot see, the same reason
    both bulk routes filter explicitly.

    Requires `confirm: true` in the request body to execute.

    **Requires permission: members.manage or prospective_members.manage, and prospective_members.view_all**
    """
    if not data.confirm:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Must set confirm=true to execute purge",
        )

    service = MembershipPipelineService(db)
    prospect_ids = (
        [str(pid) for pid in data.prospect_ids] if data.prospect_ids else None
    )
    async with handle_service_errors("Failed to purge inactive applications"):
        count = await service.purge_inactive_prospects(
            pipeline_id=str(pipeline_id),
            organization_id=current_user.organization_id,
            prospect_ids=prospect_ids,
            exclude_prospect_ids=hidden_prospect_ids,
        )

    # Irreversible deletion of applicant PII, so it is recorded -- by count
    # and the ids asked for, never the applicants' details.
    await log_audit_event(
        db=db,
        event_type="membership_pipeline.prospects_purged",
        event_category="membership",
        severity="warning",
        event_data={
            "pipeline_id": str(pipeline_id),
            "purged_count": count,
            "requested_ids": prospect_ids,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return PurgeInactiveResponse(
        purged_count=count,
        message=f"Purged {count} inactive application(s)",
    )


# ============================================
# Prospect Endpoints
# ============================================


def _prospect_list_item(
    prospect, now: datetime, pending_contact_changes: set[str]
) -> ProspectListResponse:
    """Map a prospect ORM row onto the card/list projection.

    Shared by the list and kanban endpoints so a field added to one view
    cannot silently diverge from the other — and so neither can fall back to
    serializing the raw model, which exposes the status token.
    """
    enriched = MembershipPipelineService.enrich_prospect_list_item(prospect, now)
    return ProspectListResponse(
        id=prospect.id,
        first_name=prospect.first_name,
        last_name=prospect.last_name,
        email=prospect.email,
        phone=prospect.phone,
        status=(
            prospect.status.value
            if hasattr(prospect.status, "value")
            else prospect.status
        ),
        pipeline_id=prospect.pipeline_id,
        pipeline_name=(prospect.pipeline.name if prospect.pipeline else None),
        current_step_id=prospect.current_step_id,
        current_step_name=(
            prospect.current_step.name if prospect.current_step else None
        ),
        desired_membership_type=prospect.desired_membership_type,
        created_at=prospect.created_at,
        updated_at=enriched["last_activity"],
        stage_entered_at=enriched["stage_entered_at"],
        days_in_stage=enriched["days_in_stage"],
        days_in_pipeline=enriched["days_in_pipeline"],
        days_since_activity=enriched["days_since_activity"],
        inactivity_alert_level=enriched["inactivity_alert_level"],
        inactivity_timeout_days=enriched["inactivity_timeout_days"],
        target_role_name=(prospect.target_role.name if prospect.target_role else None),
        deactivated_at=prospect.deactivated_at,
        withdrawn_at=prospect.withdrawn_at,
        withdrawal_reason=prospect.withdrawal_reason,
        recruitment_hold=prospect.recruitment_hold,
        contact_change_pending=str(prospect.id) in pending_contact_changes,
    )


async def _require_org_event(db: AsyncSession, event_id: str, organization_id: str):
    """Resolve an event id inside the caller's organization, or 404.

    Fails the same way for an event that does not exist and one that belongs to
    another department, so the response cannot be used to probe which event ids
    are real elsewhere.
    """
    result = await db.execute(
        select(Event.id).where(
            Event.id == event_id,
            Event.organization_id == organization_id,
        )
    )
    if result.scalar_one_or_none() is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )


@router.get("/source-events", response_model=list[ProspectSourceEventResponse])
async def list_prospect_source_events(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_view_all()),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
):
    """
    List the events recorded as applicant sources, newest first, with counts.

    Backs the "came from" filter on the pipeline board. Only events with at
    least one sourced applicant appear — offering the whole calendar would bury
    the two open houses that matter under a year of business meetings.

    **Requires permission: prospective_members.view_all**
    """
    service = MembershipPipelineService(db)
    rows = await service.list_source_events(
        current_user.organization_id,
        exclude_prospect_ids=hidden_prospect_ids,
    )
    return [ProspectSourceEventResponse(**row) for row in rows]


@router.get("/prospects", response_model=PaginatedProspectListResponse)
async def list_prospects(
    pipeline_id: UUID | None = Query(None, description="Filter by pipeline"),
    status_filter: str | None = Query(
        None, alias="status", description="Filter by status"
    ),
    search: str | None = Query(None, description="Search by name or email"),
    event_id: UUID | None = Query(
        None, description="Only prospects linked to this event"
    ),
    open_only: bool = Query(
        False,
        description=(
            "Only applications still open — excludes rejected, withdrawn, "
            "inactive and transferred records"
        ),
    ),
    assigned_to_me: bool = Query(
        False,
        description="Only the applicants the caller is assigned to",
    ),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "prospective_members.view",
            "prospective_members.manage",
            "prospective_members.view_all",
        )
    ),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
):
    """
    List prospective members with optional filters.

    Returns a paginated response with ``items``, ``total``, ``limit``,
    and ``offset`` so clients can implement proper pagination.

    ``event_id`` narrows the list to the applicants a given event produced or
    was linked to — what an open house actually brought in.

    ``open_only`` drops closed applications (rejected, withdrawn, inactive,
    transferred), which is what the pipeline board and applicant table ask
    for — a rejected applicant is out of the pipeline. The archive tabs fetch
    one closed status at a time through ``status`` instead.

    ``assigned_to_me`` narrows the list to the applicants the caller is
    assigned to as case manager or interviewer.

    The caller's own prospective-membership record, if they have one, is
    omitted from the results and from ``total``.

    **Requires permission: prospective_members.view, prospective_members.manage or prospective_members.view_all.** Without prospective_members.view_all, only the applicants the caller is assigned to are included.
    """
    service = MembershipPipelineService(db)

    if event_id is not None:
        # A client-supplied FK, so confirm it is this organization's event
        # before filtering on it (CLAUDE.md #14c). The prospect query is
        # org-scoped either way, but an unchecked foreign id would come back as
        # an empty applicant list rather than as the wrong-org id it is.
        await _require_org_event(db, str(event_id), current_user.organization_id)

    prospects, total = await service.list_prospects(
        organization_id=current_user.organization_id,
        pipeline_id=str(pipeline_id) if pipeline_id else None,
        status=status_filter,
        search=search,
        event_id=str(event_id) if event_id else None,
        limit=limit,
        offset=offset,
        exclude_prospect_ids=hidden_prospect_ids,
        open_only=open_only,
        only_prospect_ids=await _listed_prospect_ids(db, current_user, assigned_to_me),
    )

    now = datetime.now(timezone.utc)
    pending = await FollowUpFormService(db).pending_contact_changes(
        [str(p.id) for p in prospects], current_user.organization_id
    )
    items = [_prospect_list_item(p, now, pending) for p in prospects]
    return PaginatedProspectListResponse(
        items=items, total=total, limit=limit, offset=offset
    )


@router.post("/prospects/check-existing")
async def check_existing_members_for_prospect(
    email: str = Query(..., description="Email to check against existing members"),
    first_name: str | None = Query(None, description="First name for name matching"),
    last_name: str | None = Query(None, description="Last name for name matching"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.create", "prospective_members.manage")
    ),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
):
    """
    Check if a prospective member matches any existing users in the organization.

    Call this before creating a prospect or transferring them to membership.
    Returns any matches (active, archived, dropped, etc.) so leadership can
    decide whether to reactivate an archived member instead of creating a
    duplicate entry.

    ``existing_applicant`` names the active applicant already holding this
    email (name, pipeline, stage), or is null. It is reported separately from
    ``matches`` because it is not a judgement call: ``POST /prospects``
    refuses that email with a 409, so the form can say so before submitting.
    It is null when the applicant is the caller: typing their own email must
    not show them the pipeline and stage of their own application.

    **Requires permission: members.create or prospective_members.manage**
    """
    service = MembershipPipelineService(db)
    matches = await service.check_existing_members(
        organization_id=current_user.organization_id,
        email=email,
        first_name=first_name,
        last_name=last_name,
    )
    # Return only non-sensitive summary data to avoid leaking PII.
    # The full match details (user_id, email, membership_number) are
    # only used internally by create_prospect and _do_transfer.
    safe_matches = [
        {
            "status": m["status"],
            "match_type": m["match_type"],
        }
        for m in matches
    ]
    existing_applicant = await service.find_existing_applicant(
        organization_id=current_user.organization_id, email=email
    )
    if existing_applicant and existing_applicant["prospect_id"] in hidden_prospect_ids:
        existing_applicant = None
    return {
        "has_matches": len(matches) > 0,
        "match_count": len(matches),
        "matches": safe_matches,
        "existing_applicant": existing_applicant,
    }


async def _enforce_target_role_ceiling(
    current_user: User,
    target_role_id: UUID | None,
    db: AsyncSession,
    request: Request,
) -> None:
    """Refuse storing a target role that grants more than the caller holds.

    The stored role becomes the new member's position at conversion, so
    choosing it is granting it (see _target_role_setter_may_grant, which
    re-checks the chooser at automatic conversion). An id outside the org is
    left for the service's in-org check to refuse with a 400.
    """
    if not target_role_id:
        return
    role = (
        await db.execute(
            select(Role).where(
                Role.id == str(target_role_id),
                Role.organization_id == str(current_user.organization_id),
            )
        )
    ).scalar_one_or_none()
    if role is not None:
        await _enforce_role_grant_ceiling(
            current_user, [role], db, get_client_ip(request)
        )


@router.post(
    "/prospects", response_model=ProspectResponse, status_code=status.HTTP_201_CREATED
)
async def create_prospect(
    data: ProspectCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.create", "prospective_members.manage")
    ),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
):
    """
    Add a new prospective member manually.

    Before creating, the system checks for existing members with the same
    email. If an archived member is found, a 409 Conflict is returned with
    the match details and a recommendation to reactivate instead.

    If an active applicant already holds the email, a 409 Conflict names them
    (name, pipeline, stage) and nothing is created or audited. The public
    application form returns the existing applicant instead; this form must
    not report "added" for a record it did not create.
    When that applicant is the caller, the 409 says only that an active
    application uses the email, without naming its pipeline or stage.

    **Requires permission: members.create or prospective_members.manage**
    """
    service = MembershipPipelineService(db)

    await _enforce_target_role_ceiling(current_user, data.target_role_id, db, request)

    # Check for existing members (especially archived) before creating
    matches = await service.check_existing_members(
        organization_id=current_user.organization_id,
        email=data.email,
        first_name=data.first_name,
        last_name=data.last_name,
    )
    archived_matches = [m for m in matches if m["status"] == "archived"]
    if archived_matches:
        # MP-7: match details can contain an email the caller did not submit
        # when the service matched by name. Keep the create response aligned
        # with /check-existing's deliberately minimized projection: the caller
        # needs to know what workflow to use, not the archived member's PII.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "A previously archived member matches this prospect. Consider "
                "reactivating their account from the archived members list "
                "instead of creating a new prospect."
            ),
        )

    prospect_data = data.model_dump(by_alias=True)
    # Rename 'metadata' key to 'metadata_' for the model
    if "metadata" in prospect_data:
        prospect_data["metadata_"] = prospect_data.pop("metadata")
    if "pipeline_id" in prospect_data and prospect_data["pipeline_id"]:
        prospect_data["pipeline_id"] = str(prospect_data["pipeline_id"])
    if "referred_by" in prospect_data and prospect_data["referred_by"]:
        prospect_data["referred_by"] = str(prospect_data["referred_by"])

    try:
        prospect = await service.create_prospect(
            organization_id=current_user.organization_id,
            data=prospect_data,
            created_by=current_user.id,
            reject_duplicate=True,
            # A pause stops applications arriving, not an officer entering
            # somebody on purpose.
            bypass_recruitment_pause=True,
        )
    except DuplicateApplicantError as e:
        # The caller's own application is refused without being described:
        # naming its pipeline and stage would show them their own file.
        detail = (
            str(e)
            if str(e.existing.id) in hidden_prospect_ids
            else duplicate_applicant_message(describe_existing_applicant(e.existing))
        )
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)
    except ValueError as e:
        # Rejected foreign keys (pipeline, referring member) are client errors.
        # Without this they reached the catch-all handler as a 500.
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    await log_audit_event(
        db=db,
        event_type="membership_pipeline.prospect_created",
        event_category="membership",
        severity="info",
        event_data={
            "prospect_name": f"{data.first_name} {data.last_name}",
            "prospect_email": data.email,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return prospect


@router.get("/prospects/{prospect_id}", response_model=ProspectResponse)
async def get_prospect(
    prospect_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.SEE)),
):
    """
    Get a prospective member's full details including step progress.

    **Requires permission: prospective_members.view_all, or an assignment to this applicant as case manager or interviewer**
    """
    service = MembershipPipelineService(db)
    prospect = await service.get_prospect(
        str(prospect_id), current_user.organization_id
    )
    if not prospect:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Prospect not found"
        )
    response = ProspectResponse.model_validate(prospect)
    if not access.can_see_full:
        # The coordinators' notes are written about the applicant, not for an
        # interviewer assessing them; they go with the rest of the file an
        # interviewer does not see (activity log, election package).
        response.notes = None
    return response


@router.put("/prospects/{prospect_id}", response_model=ProspectResponse)
async def update_prospect(
    prospect_id: UUID,
    data: ProspectUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.WORK)),
):
    """
    Update a prospective member's information.

    **Requires permission: members.manage or prospective_members.manage, or assignment to this applicant as case manager**
    """
    service = MembershipPipelineService(db)
    if data.target_role_id is not None:
        # Only a change is checked: the applicant drawer re-sends the stored
        # role on every save, and a coordinator editing a phone number on an
        # applicant whose position the Chief chose is not granting anything.
        # The service likewise re-records who chose the role only on a change.
        existing = await service.get_prospect(
            str(prospect_id), str(current_user.organization_id)
        )
        if existing is not None and str(existing.target_role_id or "") != str(
            data.target_role_id
        ):
            await _enforce_target_role_ceiling(
                current_user, data.target_role_id, db, request
            )
    try:
        prospect = await service.update_prospect(
            str(prospect_id),
            current_user.organization_id,
            data.model_dump(exclude_unset=True),
            updated_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if not prospect:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Prospect not found"
        )
    return prospect


@router.post("/prospects/{prospect_id}/complete-step", response_model=ProspectResponse)
async def complete_step(
    prospect_id: UUID,
    data: CompleteStepRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.WORK)),
):
    """
    Mark a pipeline step as completed for a prospect.

    If the step is the final step and auto-transfer is enabled on the pipeline,
    the prospect will be automatically transferred to full membership.

    **Requires permission: members.manage or prospective_members.manage, or assignment to this applicant as case manager**
    """
    service = MembershipPipelineService(db)
    try:
        prospect = await service.complete_step(
            prospect_id=str(prospect_id),
            organization_id=current_user.organization_id,
            step_id=str(data.step_id),
            completed_by=current_user.id,
            notes=data.notes,
            action_result=data.action_result,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    if not prospect:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Prospect not found"
        )
    return prospect


@router.get("/my-sign-offs", response_model=list[PendingSignOffResponse])
async def list_my_sign_offs(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
):
    """
    Multi-Signer Approval stages waiting on the caller's own signature.

    Not permission-gated, like /approve-step: the roles a stage asks for
    (chief, president, ...) are rarely held by prospective_members.manage
    holders, and the list only ever contains stages asking for a role the
    caller holds. Each entry carries the applicant's name and stage, not
    their record.

    Carries no ``{prospect_id}`` path parameter, so the router-level
    ``block_self_prospect_access`` guard never runs for it (same reason
    ``/interviews/{interview_id}`` needed its own guard) — an officer who
    also has an active application of their own, naming a role they hold as
    a required signer, must not see their own name and stage in this list.
    Filtered the same way every other list/aggregate route in this file
    hides a caller's own record.
    """
    service = MembershipPipelineService(db)
    sign_offs = await service.list_pending_sign_offs(
        str(current_user.organization_id), str(current_user.id)
    )
    return [
        entry for entry in sign_offs if entry["prospect_id"] not in hidden_prospect_ids
    ]


@router.get("/my-applicants", response_model=list[ProspectListResponse])
async def list_my_applicants(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
):
    """
    The applicants the caller is assigned to as case manager or interviewer,
    with their roles on each in ``my_roles``. Needs no pipeline permission:
    the assignment is the grant, so this is how a member asked to interview
    (a board member, a trustee) finds the applicant.
    """
    rows = await ProspectAssignmentService(db).my_applicants(current_user)
    rows = [(p, roles) for p, roles in rows if str(p.id) not in hidden_prospect_ids]
    now = datetime.now(timezone.utc)
    pending = await FollowUpFormService(db).pending_contact_changes(
        [str(p.id) for p, _ in rows], current_user.organization_id
    )
    items = []
    for prospect, roles in rows:
        item = _prospect_list_item(prospect, now, pending)
        item.my_roles = roles
        items.append(item)
    return items


@router.post(
    "/prospects/{prospect_id}/approve-step", response_model=StepApprovalResponse
)
async def approve_step(
    prospect_id: UUID,
    data: StepApprovalRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Record the caller's own sign-off on a multi-approval pipeline step.

    Multi-approval stages require separately signed approvals from members
    holding the configured roles (chief, president, ...). Those role
    holders do not necessarily hold members.manage — this endpoint lets an
    authenticated signer record the one approval they are entitled to make.
    The service only accepts an approval for a role the caller currently
    holds, so no broader permission gate is needed; the step completes (and
    the prospect advances) only when the last required role has signed.

    Returns a minimal result, not the full prospect record: the caller is
    authorized by the role they hold, not by prospective_members.view, and
    the full record carries PII (DOB, address, coordinator notes) that
    holding an approval role does not entitle them to see.
    """
    from app.models.membership_pipeline import StepProgressStatus

    service = MembershipPipelineService(db)
    try:
        prospect = await service.record_step_approval(
            prospect_id=str(prospect_id),
            organization_id=current_user.organization_id,
            step_id=str(data.step_id),
            signer_id=current_user.id,
            role=data.role,
            notes=data.notes,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    if not prospect:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Prospect not found"
        )
    progress = next(
        (
            p
            for p in (prospect.step_progress or [])
            if str(p.step_id) == str(data.step_id)
        ),
        None,
    )
    step_completed = bool(progress and progress.status == StepProgressStatus.COMPLETED)
    return StepApprovalResponse(
        prospect_id=prospect_id,
        step_id=data.step_id,
        step_completed=step_completed,
    )


@router.post("/prospects/{prospect_id}/skip-step", response_model=ProspectResponse)
async def skip_step(
    prospect_id: UUID,
    data: AdvanceProspectRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(
        require_prospect_access(
            Level.WORK, manage_permissions=("prospective_members.manage",)
        )
    ),
):
    """
    Explicitly bypass the current stage and record who skipped it.

    **Requires permission: prospective_members.manage, or assignment to this applicant as case manager**
    """
    service = MembershipPipelineService(db)
    try:
        prospect = await service.skip_current_step(
            prospect_id=str(prospect_id),
            organization_id=current_user.organization_id,
            skipped_by=current_user.id,
            notes=data.notes,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(exc),
        ) from exc
    if not prospect:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Prospect not found"
        )
    return prospect


@router.post("/prospects/{prospect_id}/advance", response_model=ProspectResponse)
async def advance_prospect(
    prospect_id: UUID,
    data: AdvanceProspectRequest | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.WORK)),
):
    """
    Advance a prospect to the next step in the pipeline.

    **Requires permission: members.manage or prospective_members.manage, or assignment to this applicant as case manager**
    """
    service = MembershipPipelineService(db)
    try:
        prospect = await service.advance_prospect(
            prospect_id=str(prospect_id),
            organization_id=current_user.organization_id,
            advanced_by=current_user.id,
            notes=data.notes if data else None,
            completed_items=data.completed_items if data else None,
        )
    except ValueError as e:
        # 409, not 400: the request is well-formed, the prospect just has
        # nowhere to advance to. Answering 200 here previously let the UI
        # report a movement that never happened.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=safe_error_detail(e)
        )
    if not prospect:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Prospect not found"
        )
    await log_audit_event(
        db=db,
        event_type="membership_pipeline.prospect_advanced",
        event_category="membership",
        severity="info",
        event_data={"prospect_id": str(prospect_id)},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return prospect


@router.post("/prospects/{prospect_id}/assign-stage", response_model=ProspectResponse)
async def assign_prospect_stage(
    prospect_id: UUID,
    data: AssignStageRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.MANAGE)),
):
    """
    Place a prospect who is on no stage onto one.

    Recovery only: refused when the applicant already has a current stage, so
    this is not a way past the stage completion gates. Deleting a pipeline's
    last stage is what leaves an applicant with none.

    **Requires permission: members.manage or prospective_members.manage**
    """
    service = MembershipPipelineService(db)
    try:
        prospect = await service.assign_stage(
            prospect_id=str(prospect_id),
            organization_id=current_user.organization_id,
            step_id=data.step_id,
            assigned_by=current_user.id,
            notes=data.notes,
        )
    except ValueError as e:
        # 409 like advance: the request is well formed, the applicant is just
        # in the wrong state for it (already on a stage, stopped, or the stage
        # named is not theirs).
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=safe_error_detail(e)
        )
    if not prospect:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Prospect not found"
        )
    await log_audit_event(
        db=db,
        event_type="membership_pipeline.prospect_stage_assigned",
        event_category="membership",
        severity="info",
        event_data={"prospect_id": str(prospect_id), "step_id": data.step_id},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return prospect


def _bulk_response(results: list[dict]) -> BulkActionResponse:
    items = [BulkActionItemResult(**r) for r in results]
    succeeded = sum(1 for r in items if r.succeeded)
    return BulkActionResponse(
        succeeded_count=succeeded,
        failed_count=len(items) - succeeded,
        results=items,
    )


@router.post("/prospects/bulk-advance", response_model=BulkActionResponse)
async def bulk_advance_prospects(
    data: BulkAdvanceRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
    _sees_all: User = Depends(require_view_all()),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
):
    """
    Advance several prospects to their next step in one request.

    Returns a per-prospect result rather than a single status, so the caller
    can name which applicants did not move and why — a prospect already at
    the final stage is reported as a failure, not silently counted as
    advanced.

    **Requires permission: members.manage or prospective_members.manage, and prospective_members.view_all**
    """
    service = MembershipPipelineService(db)
    results = await service.bulk_advance_prospects(
        prospect_ids=[str(pid) for pid in data.prospect_ids],
        organization_id=current_user.organization_id,
        advanced_by=current_user.id,
        notes=data.notes,
        exclude_prospect_ids=hidden_prospect_ids,
    )
    response = _bulk_response(results)
    if response.succeeded_count:
        await log_audit_event(
            db=db,
            event_type="membership_pipeline.prospects_bulk_advanced",
            event_category="membership",
            severity="info",
            event_data={
                "advanced_count": response.succeeded_count,
                "failed_count": response.failed_count,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    return response


@router.post("/prospects/{prospect_id}/status", response_model=ProspectResponse)
async def set_prospect_status(
    prospect_id: UUID,
    data: ProspectStatusChangeRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.WORK)),
):
    """
    Set one prospect's status (reject, place on hold, withdraw, reactivate).

    A case manager may withdraw their applicant's application and nothing
    else; every other status, reactivating a withdrawn one included, stays
    with the pipeline's managers.

    ``reason`` is recorded in the prospect's activity log. Like the bulk
    endpoint, it deliberately does not touch the coordinator notes field —
    routing a rejection reason through the update endpoint as ``notes``
    overwrote whatever had been written about the applicant.

    **Requires permission: members.manage or prospective_members.manage, or assignment to this applicant as case manager (to withdraw only)**
    """
    if not access.can_manage and data.status != ProspectStatus.WITHDRAWN.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="A case manager can withdraw an application but not set it to "
            f"{data.status}",
        )
    service = MembershipPipelineService(db)
    try:
        prospect = await service.set_prospect_status(
            prospect_id=str(prospect_id),
            organization_id=current_user.organization_id,
            status=data.status,
            changed_by=current_user.id,
            reason=data.reason,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if not prospect:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Prospect not found"
        )
    await log_audit_event(
        db=db,
        event_type="membership_pipeline.prospect_status_changed",
        event_category="membership",
        severity="info",
        event_data={"prospect_id": str(prospect_id), "status": data.status},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return prospect


@router.post("/prospects/bulk-status", response_model=BulkActionResponse)
async def bulk_set_prospect_status(
    data: BulkStatusRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
    _sees_all: User = Depends(require_view_all()),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
):
    """
    Set the status of several prospects in one request (reject, reactivate,
    withdraw, place on hold).

    ``reason`` is recorded in each prospect's activity log. It deliberately
    does not touch the coordinator notes field — the previous client-side
    bulk path sent the reason through the update endpoint as ``notes``,
    overwriting whatever had been written about each applicant.

    **Requires permission: members.manage or prospective_members.manage, and prospective_members.view_all**
    """
    service = MembershipPipelineService(db)
    try:
        results = await service.bulk_set_prospect_status(
            prospect_ids=[str(pid) for pid in data.prospect_ids],
            organization_id=current_user.organization_id,
            status=data.status,
            changed_by=current_user.id,
            reason=data.reason,
            exclude_prospect_ids=hidden_prospect_ids,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    response = _bulk_response(results)
    if response.succeeded_count:
        await log_audit_event(
            db=db,
            event_type="membership_pipeline.prospects_bulk_status_changed",
            event_category="membership",
            severity="info",
            event_data={
                "status": data.status,
                "changed_count": response.succeeded_count,
                "failed_count": response.failed_count,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    return response


@router.post("/prospects/{prospect_id}/regress", response_model=ProspectResponse)
async def regress_prospect(
    prospect_id: UUID,
    data: AdvanceProspectRequest | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.WORK)),
):
    """
    Move a prospect back to the previous step in the pipeline.

    **Requires permission: members.manage or prospective_members.manage, or assignment to this applicant as case manager**
    """
    service = MembershipPipelineService(db)
    try:
        prospect = await service.regress_prospect(
            prospect_id=str(prospect_id),
            organization_id=current_user.organization_id,
            regressed_by=current_user.id,
            notes=data.notes if data else None,
        )
    except ValueError as e:
        # 409, not 400, and mirroring /advance: the request is well-formed,
        # the prospect just has nowhere to go back to (or a status that stops
        # the move). Answering 200 here previously let the UI report a
        # movement that never happened.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=safe_error_detail(e)
        )
    if not prospect:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Prospect not found",
        )
    await log_audit_event(
        db=db,
        event_type="membership_pipeline.prospect_regressed",
        event_category="membership",
        severity="info",
        event_data={"prospect_id": str(prospect_id)},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return prospect


TRANSFER_WELCOME_EMAIL_UNAVAILABLE_DETAIL = (
    "Email is not set up for this department, so a temporary password cannot "
    "be sent to the new member. Set an initial password for them, or convert "
    "them now and set one later with Reset Password."
)


NAME_MATCH_REASON = "name_match"


@router.post(
    "/prospects/{prospect_id}/transfer", response_model=TransferProspectResponse
)
async def transfer_prospect(
    prospect_id: UUID,
    data: TransferProspectRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.MANAGE)),
):
    """
    Transfer a prospect to full membership (creates a User record).

    A member with the same email refuses the transfer (409). A member with
    only the same name answers 409 with ``detail.reason`` ``name_match``;
    send ``confirm_name_match`` to go ahead once checked.

    **Requires permission: members.manage or prospective_members.manage**
    """
    service = MembershipPipelineService(db)

    # Resolved before the ceiling check below, which reports a committed
    # CRITICAL security alert on denial (see _enforce_rank_grant_ceiling).
    # An id that doesn't exist, isn't in this org, or was already transferred
    # can never be transferred regardless of the requested rank, so it must
    # not generate that alert -- Codex review on PR #1931.
    prospect = await service.get_prospect(
        str(prospect_id), str(current_user.organization_id)
    )
    if not prospect:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Prospect not found"
        )
    if prospect.status == ProspectStatus.TRANSFERRED:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Prospect has already been transferred",
        )

    # The new member needs a password someone knows. Either the coordinator
    # sets one here, held to the same rules as POST /users, or the welcome
    # email carries a generated one -- and that email must be able to go out.
    # Neither (send_welcome_email false, no password) stays allowed: it is the
    # "set it later with Reset Password" choice, as in bulk import.
    if data.password:
        from app.core.breached_password import check_password_not_breached
        from app.core.security import validate_password_strength

        is_valid, error_msg = validate_password_strength(data.password)
        if is_valid:
            is_valid, error_msg = await check_password_not_breached(data.password)
        if not is_valid:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=error_msg
            )
    elif data.send_welcome_email and not await welcome_email_can_send(
        db, str(current_user.organization_id)
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=TRANSFER_WELCOME_EMAIL_UNAVAILABLE_DETAIL,
        )

    # A rank grants its default permissions (_collect_user_permissions unions
    # them in), so minting a new member at a rank is the same escalation
    # surface as granting one directly -- a bare members.manage/
    # prospective_members.manage holder must not transfer a prospect in at a
    # rank that outranks their own permissions. Same check, same helper,
    # users.create enforces on the other path that creates a User row.
    canonical_rank = await _canonical_rank_or_400(
        data.rank, str(current_user.organization_id), db
    )
    await _enforce_rank_grant_ceiling(
        current_user, canonical_rank, db, get_client_ip(request)
    )

    # Same escalation surface as create_member's role_ids handling: a bare
    # members.manage/prospective_members.manage holder must not transfer a
    # prospect in carrying a role whose permissions exceed their own
    # (Codex review on this PR).
    if data.role_ids:
        role_result = await db.execute(
            select(Role)
            .where(Role.id.in_([str(rid) for rid in data.role_ids]))
            .where(Role.organization_id == str(current_user.organization_id))
        )
        requested_roles = role_result.scalars().all()
        if len(requested_roles) != len(data.role_ids):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="One or more role IDs are invalid",
            )
        await _enforce_role_grant_ceiling(
            current_user, list(requested_roles), db, get_client_ip(request)
        )
        effective_role_ids = [str(rid) for rid in data.role_ids]
    elif prospect.target_role_id:
        # SEC: with no role_ids the applicant's stored target role is what the
        # new member receives, so it is held to the same ceiling. Passed on
        # explicitly so the service never falls back to it on this path: its
        # fallback vouches by who *stored* the role, which is the automatic
        # path's check, not this caller's. No alert: this caller did not choose
        # the role, and converting an applicant whose position a Chief chose is
        # an ordinary request, not an escalation attempt.
        target_role = (
            await db.execute(
                select(Role).where(
                    Role.id == str(prospect.target_role_id),
                    Role.organization_id == str(current_user.organization_id),
                )
            )
        ).scalar_one_or_none()
        if target_role is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="The applicant's target position no longer exists",
            )
        await _enforce_role_grant_ceiling(
            current_user,
            [target_role],
            db,
            get_client_ip(request),
            report=False,
            detail=(
                "This applicant's target position grants permissions beyond "
                "your own. Choose positions you can grant, or ask someone who "
                "holds them to convert this applicant."
            ),
        )
        effective_role_ids = [str(target_role.id)]
    else:
        effective_role_ids = None

    result = await service.transfer_to_membership(
        prospect_id=str(prospect_id),
        organization_id=current_user.organization_id,
        transferred_by=current_user.id,
        username=data.username,
        membership_id=data.membership_id,
        rank=canonical_rank,
        station=data.station,
        role_ids=effective_role_ids,
        send_welcome_email=data.send_welcome_email,
        initial_password=data.password,
        department_email=data.department_email,
        middle_name=data.middle_name,
        hire_date=data.hire_date,
        emergency_contacts=(
            [ec for ec in data.emergency_contacts] if data.emergency_contacts else None
        ),
        membership_type=data.membership_type,
        member_class=data.member_class,
        member_status=data.member_status,
        notes=data.notes,
        confirm_name_match=data.confirm_name_match,
    )
    if not result:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Prospect not found"
        )
    if not result.get("success"):
        if result.get("name_match_only"):
            # A warning, not a refusal: ``reason`` is what lets the screen ask
            # and send again with confirm_name_match.
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "reason": NAME_MATCH_REASON,
                    "message": (
                        "A member with this applicant's name is already on "
                        "file. Check the members list, including archived "
                        "members, and convert again if this is a different "
                        "person."
                    ),
                },
            )
        if result.get("existing_member_match"):
            # The service needs the match internally to choose the duplicate
            # workflow, but the HTTP boundary must not echo its PII. This also
            # covers name-only matches whose stored email was never supplied
            # by the caller.
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "An existing member matches this prospect. Review the "
                    "existing members list instead of creating a duplicate."
                ),
            )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=result.get("message")
        )
    await log_audit_event(
        db=db,
        event_type="membership_pipeline.prospect_transferred",
        event_category="membership",
        severity="warning",
        event_data={
            "prospect_id": str(prospect_id),
            "new_username": data.username,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    # A Google Workspace account is created only once the member is durable,
    # and the welcome email that carries its password waits for it.
    send_after_commit = result.pop("_send_welcome_email", None)
    provision_after_commit = result.pop("_provision_directory_account", None)
    # Training officers hear about a skipped automatic enrollment only once
    # the member it names exists. Its own guard: a mail failure is logged and
    # never touches the conversion or the welcome email below.
    notify_skip_after_commit = result.pop("_notify_enrollment_skipped", None)
    if notify_skip_after_commit is not None:
        await db.commit()
        try:
            await notify_skip_after_commit()
        except Exception:
            logger.exception(
                f"Enrollment-skipped notice failed for prospect {prospect_id}"
            )
    if send_after_commit is not None or provision_after_commit is not None:
        await db.commit()
        # The member is committed: nothing after this point may turn the
        # response into an error. What failed is on the account record, where
        # the member's profile offers a retry.
        try:
            if send_after_commit is not None:
                result["welcome_email_sent"] = bool(await send_after_commit())
            if provision_after_commit is not None:
                await provision_after_commit()
            from app.services.directory_account_service import (
                DirectoryAccountService,
                provider_info,
            )

            row = await DirectoryAccountService(db).get_for_user(
                str(result["user_id"]), str(current_user.organization_id)
            )
            if row is not None:
                result["google_account"] = {
                    "provider": row.provider,
                    "provider_name": provider_info(row.provider).product,
                    "status": row.status,
                    "email": row.primary_email,
                    "credentials_sent": bool(row.credentials_sent),
                    "last_error": row.last_error,
                }
        except Exception:
            logger.exception(
                f"Post-conversion delivery failed for prospect {prospect_id}"
            )
            await db.rollback()
    return result


@router.get(
    "/prospects/{prospect_id}/activity", response_model=list[ActivityLogResponse]
)
async def get_prospect_activity(
    prospect_id: UUID,
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.FULL)),
):
    """
    Get the activity log for a prospect.

    **Requires permission: prospective_members.view_all, or assignment to this applicant as case manager**
    """
    service = MembershipPipelineService(db)
    logs = await service.get_activity_log(
        str(prospect_id), current_user.organization_id, limit
    )

    result = []
    for log in logs:
        result.append(
            ActivityLogResponse(
                id=log.id,
                prospect_id=log.prospect_id,
                action=log.action,
                details=log.details,
                performed_by=log.performed_by,
                performer_name=log.performer.display_name if log.performer else None,
                created_at=log.created_at,
            )
        )
    return result


# ============================================
# Prospect Document Endpoints
# ============================================

# Files are stored under {org_id}/{prospect_id}/ within the uploads volume
# (mounted at /app/uploads in docker-compose), mirroring the event-attachments
# layout so storage is grouped per individual and walkable per organization.
# Validated, malware-scanned and stored by FileStorageService; the service
# confines every later read and delete to the organization's applicant area.
PROSPECT_DOCUMENT_RULES = FileRules(
    allowed_types={
        "application/pdf": ".pdf",
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/gif": ".gif",
        "image/heic": ".heic",
        "image/heif": ".heif",
        "application/msword": ".doc",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": (
            ".docx"
        ),
    },
    # Matches the frontend limit.
    max_bytes=50 * 1024 * 1024,
    description="PDF, Word, JPEG, PNG, GIF, HEIC",
)


@router.get(
    "/prospects/{prospect_id}/documents", response_model=list[ProspectDocumentResponse]
)
async def list_prospect_documents(
    prospect_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.SEE)),
):
    """
    List all documents for a prospect.

    **Requires permission: prospective_members.view_all, or an assignment to this applicant as case manager or interviewer**
    """
    service = MembershipPipelineService(db)
    docs = await service.get_prospect_documents(
        str(prospect_id), current_user.organization_id
    )
    return docs


@router.post(
    "/prospects/{prospect_id}/documents",
    response_model=ProspectDocumentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_prospect_document(
    prospect_id: UUID,
    file: UploadFile = File(..., description="The document file to store"),
    document_type: str = Form(
        ..., description="Type of document (e.g. application, id, background_check)"
    ),
    step_id: UUID | None = Form(None, description="Associated pipeline step"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.WORK)),
):
    """
    Upload and store a document for a prospect.

    The file is persisted under a per-prospect folder in the uploads volume and
    its metadata is recorded against the prospect. Retrieve it via the
    `/documents/{document_id}/download` endpoint.

    **Requires permission: members.manage or prospective_members.manage, or assignment to this applicant as case manager**
    """
    # Grouped per applicant under the organization (``<org>/applicants/
    # <prospect_id>/``) so each individual's files can be found, exported or
    # purged together.
    stored = await FileStorageService(db).store_upload(
        file,
        organization_id=current_user.organization_id,
        area=StorageArea.APPLICANTS,
        rules=PROSPECT_DOCUMENT_RULES,
        user=current_user,
        record_id=prospect_id,
        upload_kind="applicant_document",
        drop_photo_metadata=True,
    )
    stored_path = stored.path

    service = MembershipPipelineService(db)
    try:
        doc = await service.add_prospect_document(
            prospect_id=str(prospect_id),
            organization_id=current_user.organization_id,
            document_type=document_type,
            file_name=stored.original_name,
            file_path=stored_path,
            file_size=stored.size,
            mime_type=stored.mime_type,
            step_id=str(step_id) if step_id else None,
            uploaded_by=current_user.id,
        )
    except ValueError as e:
        await file_storage.delete_quietly(stored_path)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    except Exception:
        await file_storage.delete_quietly(stored_path)
        raise
    if not doc:
        await file_storage.delete_quietly(stored_path)
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Prospect not found"
        )
    return doc


@router.get("/prospects/{prospect_id}/documents/{document_id}/download")
async def download_prospect_document(
    prospect_id: UUID,
    document_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.SEE)),
):
    """
    Download a stored prospect document.

    **Requires permission: prospective_members.view_all, or an assignment to this applicant as case manager or interviewer**
    """
    service = MembershipPipelineService(db)
    # get_prospect_documents enforces that the prospect belongs to the caller's
    # organization, so this also scopes access to the document.
    docs = await service.get_prospect_documents(
        str(prospect_id), current_user.organization_id
    )
    doc = next((d for d in docs if d.id == str(document_id)), None)
    if not doc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Document not found"
        )

    # Defence-in-depth: ensure the stored path resolves inside *this
    # organization's* applicant-document subtree before serving it, in case
    # the DB value is ever tampered with. The shared root is not a boundary:
    # every organization's applicants are stored beneath it.
    resolved_path = membership_pipeline_service.prospect_document_path(
        doc.file_path, current_user.organization_id
    )
    if resolved_path is None:
        logger.warning(
            f"Blocked out-of-org prospect document read for {document_id}: "
            f"{doc.file_path} is outside the storage of org "
            f"{current_user.organization_id}"
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Access denied"
        )

    if not await file_storage.exists(resolved_path):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document file not found on disk",
        )

    # Applicant files are identity and background paperwork, so each read is
    # attributed the way a Document Library download is. Ids only: the file
    # name, the applicant's name and the document type stay out of the audit
    # row. The type is a free-text label from the stage editor, and the audit
    # log is readable by members who have no access to applicants.
    await log_audit_event(
        db=db,
        event_type="prospect_document_downloaded",
        event_category="membership",
        severity="info",
        event_data={
            "prospect_id": str(prospect_id),
            "document_id": str(document_id),
        },
        user_id=str(current_user.id),
    )

    prospect = await service.get_prospect(
        str(prospect_id), current_user.organization_id
    )
    extension = download_names.stored_extension(resolved_path)
    tz = await resolve_scheduling_timezone(db, current_user.organization_id)
    return await file_storage.file_response(
        resolved_path,
        filename=download_names.descriptive_filename(
            download_names.local_day(doc.created_at, tz),
            download_names.member_name_part(
                getattr(prospect, "first_name", None),
                getattr(prospect, "last_name", None),
            ),
            doc.document_type,
            extension=extension,
            fallback=download_names.original_stem(doc.file_name) or "document",
        ),
        media_type=doc.mime_type or "application/octet-stream",
    )


@router.delete(
    "/prospects/{prospect_id}/documents/{document_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def delete_prospect_document(
    prospect_id: UUID,
    document_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.WORK)),
):
    """
    Delete a prospect document.

    **Requires permission: members.manage or prospective_members.manage, or assignment to this applicant as case manager**
    """
    service = MembershipPipelineService(db)
    try:
        deleted = await service.delete_prospect_document(
            document_id=str(document_id),
            prospect_id=str(prospect_id),
            organization_id=current_user.organization_id,
            deleted_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Document not found"
        )


# ============================================
# Election Package Endpoints
# ============================================


@router.get(
    "/prospects/{prospect_id}/election-package", response_model=ElectionPackageResponse
)
async def get_election_package(
    prospect_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(
        require_prospect_access(Level.FULL, bypass_permissions=("elections.manage",))
    ),
):
    """
    Get the election package for a prospect.

    **Requires permission: prospective_members.view_all or elections.manage, or assignment to this applicant as case manager**
    """
    service = MembershipPipelineService(db)
    pkg = await service.get_election_package(
        str(prospect_id), current_user.organization_id
    )
    if not pkg:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Election package not found"
        )
    return pkg


@router.post(
    "/prospects/{prospect_id}/election-package",
    response_model=ElectionPackageResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_election_package(
    prospect_id: UUID,
    data: ElectionPackageCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.MANAGE)),
):
    """
    Create an election package for a prospect.

    This captures a snapshot of the applicant's information and prepares
    it for the election/voting process. Regenerating replaces the
    prospect's existing draft or ready package (MP-10). Returns 422 when the
    pipeline has more than one election vote stage, the applicant is on
    none of them, and `step_id` does not name one (MP-26).

    **Requires permission: members.manage or prospective_members.manage**
    """
    service = MembershipPipelineService(db)
    try:
        pkg = await service.create_election_package(
            prospect_id=str(prospect_id),
            organization_id=current_user.organization_id,
            pipeline_id=str(data.pipeline_id) if data.pipeline_id else None,
            step_id=str(data.step_id) if data.step_id else None,
            coordinator_notes=data.coordinator_notes,
            package_config=data.package_config,
            created_by=current_user.id,
        )
    except ElectionStageAmbiguousError as e:
        # MP-26: the request is missing the step_id that would name the
        # stage, not asking for something invalid — the caller can fix it.
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=safe_error_detail(e),
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if not pkg:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Prospect not found"
        )
    return pkg


@router.put(
    "/prospects/{prospect_id}/election-package", response_model=ElectionPackageResponse
)
async def update_election_package(
    prospect_id: UUID,
    data: ElectionPackageUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.MANAGE)),
):
    """
    Update an election package for a prospect.

    **Requires permission: members.manage or prospective_members.manage**
    """
    service = MembershipPipelineService(db)
    try:
        pkg = await service.update_election_package(
            prospect_id=str(prospect_id),
            organization_id=current_user.organization_id,
            updates=data.model_dump(exclude_unset=True),
            updated_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if not pkg:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Election package not found"
        )
    return pkg


@router.get("/election-packages", response_model=list[ElectionPackageResponse])
async def list_election_packages(
    pipeline_id: UUID | None = Query(None, description="Filter by pipeline"),
    status_filter: str | None = Query(
        None, alias="status", description="Filter by status"
    ),
    include_closed: bool = Query(
        False,
        description=(
            "Include packages belonging to closed applications (rejected, "
            "withdrawn, inactive, transferred)"
        ),
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_view_all("elections.manage")),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
):
    """
    List election packages across all prospects, optionally filtered.

    Packages belonging to closed applications are omitted unless
    ``include_closed`` is set: this is the list a ballot is assembled from,
    and a rejected applicant's package stays "ready" after the rejection.

    The package built for the caller's own application is omitted — it
    bundles the interview and coordinator material the vote is based on.

    **Requires permission: prospective_members.view_all or elections.manage**
    """
    service = MembershipPipelineService(db)
    packages = await service.list_election_packages(
        organization_id=current_user.organization_id,
        pipeline_id=str(pipeline_id) if pipeline_id else None,
        status_filter=status_filter,
        exclude_prospect_ids=hidden_prospect_ids,
        include_closed=include_closed,
    )
    return packages


@router.post(
    "/prospects/{prospect_id}/election-package/assign",
    response_model=ElectionPackageResponse,
)
async def assign_package_to_election(
    prospect_id: UUID,
    data: AssignPackageToElectionRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(
        require_prospect_access(
            Level.MANAGE,
            manage_permissions=("elections.manage", "prospective_members.manage"),
            bypass_permissions=("elections.manage",),
        )
    ),
):
    """
    Assign a ready election package to a draft election.

    Creates a membership_approval ballot item on the election from
    the package's applicant snapshot and links the package to the
    election.

    **Requires permission: elections.manage or prospective_members.manage**
    """
    service = MembershipPipelineService(db)
    try:
        pkg = await service.assign_package_to_election(
            prospect_id=str(prospect_id),
            organization_id=current_user.organization_id,
            election_id=str(data.election_id),
            assigned_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    return pkg


# ============================================
# Inactivity Check Endpoint
# ============================================


@router.post("/prospects/process-inactivity")
async def process_inactivity(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("members.manage", "prospective_members.manage")
    ),
    _sees_all: User = Depends(require_view_all()),
):
    """
    Process inactivity warnings for all prospects in the organization.
    Marks critical prospects as inactive and logs warnings.
    Can be triggered manually or via a scheduled job.

    **Requires permission: members.manage or prospective_members.manage, and prospective_members.view_all**
    """
    service = MembershipPipelineService(db)
    result = await service.process_inactivity_warnings(
        organization_id=current_user.organization_id,
        processed_by=current_user.id,
    )
    return result


# ============================================
# Interview Endpoints
# ============================================


def _interview_to_response(interview) -> InterviewResponse:
    """Convert a ProspectInterview model to an InterviewResponse schema."""
    interviewer_name = None
    if interview.interviewer:
        interviewer_name = interview.interviewer.display_name or None

    return InterviewResponse(
        id=interview.id,
        prospect_id=interview.prospect_id,
        pipeline_id=interview.pipeline_id,
        step_id=interview.step_id,
        interviewer_id=interview.interviewer_id,
        interviewer_name=interviewer_name,
        interviewer_role=interview.interviewer_role,
        notes=interview.notes,
        recommendation=(
            interview.recommendation.value if interview.recommendation else None
        ),
        recommendation_notes=interview.recommendation_notes,
        interview_date=interview.interview_date,
        created_at=interview.created_at,
        updated_at=interview.updated_at,
    )


@router.get(
    "/prospects/{prospect_id}/follow-up-forms",
    response_model=list[FollowUpFormRequestResponse],
)
async def list_follow_up_forms(
    prospect_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.SEE)),
):
    """
    The follow-up forms sent to an applicant, with progress and any changes
    their submission made to the applicant record.

    **Requires permission: prospective_members.view_all, or an assignment to this applicant as case manager or interviewer**
    """
    prospect = await MembershipPipelineService(db).get_prospect(
        str(prospect_id), current_user.organization_id
    )
    if prospect is None:
        raise HTTPException(status_code=404, detail="Prospect not found")
    return await FollowUpFormService(db).list_for_prospect(
        str(prospect_id), current_user.organization_id
    )


@router.post(
    "/prospects/{prospect_id}/follow-up-forms/{step_id}/send",
    response_model=FollowUpFormRequestResponse,
)
async def send_follow_up_form(
    prospect_id: UUID,
    step_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(
        require_prospect_access(
            Level.WORK, manage_permissions=("prospective_members.manage",)
        )
    ),
):
    """
    Send, or resend, a Follow-up Form stage's form to the applicant. A resend
    repeats the same link, and the applicant's draft is kept.

    **Requires permission: prospective_members.manage, or assignment to this applicant as case manager**
    """
    service = FollowUpFormService(db)
    try:
        request, sent = await service.send_now(
            str(prospect_id), str(step_id), current_user.organization_id
        )
    except LookupError:
        raise HTTPException(status_code=404, detail="Prospect not found")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    if not sent:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=(
                "The email could not be sent. Check the department's email "
                "settings and try again."
            ),
        )
    await log_audit_event(
        db=db,
        event_type="membership_pipeline.follow_up_form_sent",
        event_category="membership",
        severity="info",
        event_data={
            "prospect_id": str(prospect_id),
            "step_id": str(step_id),
            "request_id": str(request.id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    for row in await service.list_for_prospect(
        str(prospect_id), current_user.organization_id
    ):
        if str(row["id"]) == str(request.id):
            return row
    raise HTTPException(status_code=404, detail="Follow-up form not found")


@router.post(
    "/prospects/{prospect_id}/follow-up-forms/{request_id}/review-contact-change",
    response_model=FollowUpFormRequestResponse,
)
async def review_follow_up_contact_change(
    prospect_id: UUID,
    request_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(
        require_prospect_access(
            Level.WORK, manage_permissions=("prospective_members.manage",)
        )
    ),
):
    """
    Record that a coordinator has reviewed the contact details a follow-up
    form changed, which clears the flag on the applicant's card.

    **Requires permission: prospective_members.manage, or assignment to this applicant as case manager**
    """
    service = FollowUpFormService(db)
    try:
        request = await service.mark_contact_change_reviewed(
            str(prospect_id),
            str(request_id),
            current_user.organization_id,
            str(current_user.id),
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    if request is None:
        raise HTTPException(status_code=404, detail="Follow-up form not found")
    for row in await service.list_for_prospect(
        str(prospect_id), current_user.organization_id
    ):
        if str(row["id"]) == str(request.id):
            return row
    raise HTTPException(status_code=404, detail="Follow-up form not found")


def _sensitive_answer_grant(
    current_user: User, access: ProspectAccess, *, for_interview: bool
) -> str | None:
    """What lets this viewer read a sensitive answer here, or None."""
    if user_has_permission(current_user, SENSITIVE_ANSWERS_VIEW.name):
        return "permission"
    if for_interview and access.is_interviewer:
        return "interviewer_assignment"
    return None


async def _follow_up_answers(
    db: AsyncSession,
    current_user: User,
    access: ProspectAccess,
    prospect_id: UUID,
    request_id: UUID,
    *,
    for_interview: bool,
) -> dict:
    """A submitted follow-up form's answers, sensitive ones revealed only to
    ``sensitive_answers.view`` holders and, when ``for_interview``, to the
    applicant's assigned interviewers. Each reveal is audit-logged with the
    grant it was made under."""
    try:
        result = await FollowUpFormService(db).submitted_answers(
            str(prospect_id), str(request_id), current_user.organization_id
        )
    except ValueError as e:
        raise HTTPException(status_code=409, detail=safe_error_detail(e))
    if result is None:
        raise HTTPException(status_code=404, detail="Follow-up form not found")

    # An interviewer assignment is a grant for this one applicant, and only on
    # the Interview page, which reads through the interview route: the
    # interviewer reads the answers they are interviewing about, and nothing
    # else the permission would open. The audit row records which applied.
    via = _sensitive_answer_grant(current_user, access, for_interview=for_interview)
    reveal = via is not None
    revealed = False
    for answer in result["answers"]:
        if answer["is_sensitive"]:
            if reveal:
                revealed = True
            else:
                answer["answer"] = None
                answer["has_file"] = False
                answer["withheld"] = True
    if revealed:
        # Same event the Forms module records for a reveal, so one audit
        # search finds every place a sensitive answer was read.
        await log_audit_event(
            db=db,
            event_type="form_sensitive_answers_viewed",
            event_category="forms",
            severity="info",
            event_data={
                "form_id": str(result["form_id"]) if result["form_id"] else None,
                "follow_up_request_id": str(request_id),
                "prospect_id": str(prospect_id),
                "via": via,
                "screen": "interview" if for_interview else "applicant",
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    return result


@router.get(
    "/prospects/{prospect_id}/follow-up-forms/{request_id}/answers",
    response_model=FollowUpAnswersResponse,
)
async def get_follow_up_form_answers(
    prospect_id: UUID,
    request_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.SEE)),
):
    """
    A submitted follow-up form's answers. Sensitive answers are included only
    for a viewer holding ``sensitive_answers.view``, and each such reveal is
    audit-logged; anyone else sees them marked as withheld. An assigned
    interviewer reads them on the Interview page, through
    ``/prospects/{id}/interview/follow-up-forms/{request_id}/answers``.

    **Requires permission: prospective_members.view_all, or an assignment to this applicant as case manager or interviewer**
    """
    return await _follow_up_answers(
        db, current_user, access, prospect_id, request_id, for_interview=False
    )


@router.get(
    "/prospects/{prospect_id}/interview/follow-up-forms/{request_id}/answers",
    response_model=FollowUpAnswersResponse,
)
async def get_interview_follow_up_form_answers(
    prospect_id: UUID,
    request_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.SEE)),
):
    """
    A submitted follow-up form's answers, for the applicant's Interview page.
    As the general route, except that the applicant's assigned interviewers
    also see the sensitive answers; a case manager still sees them withheld.
    Each reveal is audit-logged with the grant it was made under.

    **Requires permission: prospective_members.view_all, or an assignment to this applicant as case manager or interviewer**
    """
    return await _follow_up_answers(
        db, current_user, access, prospect_id, request_id, for_interview=True
    )


@router.get(
    "/prospects/{prospect_id}/interview/follow-up-forms/{request_id}"
    "/answers/{field_id}/file"
)
async def download_interview_follow_up_file(
    prospect_id: UUID,
    request_id: UUID,
    field_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.SEE)),
):
    """
    Download a file or signature the applicant gave on a follow-up form. A
    file given for a sensitive question follows the answers' own rule: a
    ``sensitive_answers.view`` holder or the applicant's assigned interviewer,
    audit-logged.

    **Requires permission: prospective_members.view_all, or an assignment to this applicant as case manager or interviewer**
    """
    found = await FollowUpFormService(db).answer_file(
        str(prospect_id),
        str(request_id),
        str(field_id),
        str(current_user.organization_id),
    )
    if found is None:
        raise HTTPException(status_code=404, detail="File not found")
    answer, is_sensitive, submission = found
    if is_sensitive:
        via = _sensitive_answer_grant(current_user, access, for_interview=True)
        if via is None:
            raise HTTPException(
                status_code=403,
                detail="You do not have permission to view sensitive answers",
            )
        await log_audit_event(
            db=db,
            event_type="form_sensitive_answers_viewed",
            event_category="forms",
            severity="info",
            event_data={
                "form_id": str(submission.form_id),
                "follow_up_request_id": str(request_id),
                "prospect_id": str(prospect_id),
                "field_id": str(field_id),
                "via": via,
                "screen": "interview",
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    # The applicant's record is the authority here, not the Form Uploads
    # folder: an interviewer reads this application without forms.manage.
    return await serve_document(
        db,
        answer["document_id"],
        current_user,
        name_parts=[original_stem(answer.get("file_name"))],
        fallback="form-answer",
        folder_rights=False,
    )


@router.get(
    "/prospects/{prospect_id}/my-access",
    response_model=ProspectAccessResponse,
)
async def get_my_prospect_access(
    prospect_id: UUID,
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.SEE)),
):
    """
    What the caller may do with this applicant, so the applicant's page offers
    only the actions the backend will accept.
    """
    return {
        **access.as_dict(),
        "interviewer_title": interviewer_title(current_user.positions),
    }


@router.get(
    "/prospects/{prospect_id}/assignments",
    response_model=list[ProspectAssignmentResponse],
)
async def list_prospect_assignments(
    prospect_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.SEE)),
):
    """
    The members assigned to an applicant as case manager or interviewer.
    """
    return await ProspectAssignmentService(db).list_for_prospect(
        str(prospect_id), current_user.organization_id
    )


@router.post(
    "/prospects/{prospect_id}/assignments",
    response_model=ProspectAssignmentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_prospect_assignment(
    prospect_id: UUID,
    data: ProspectAssignmentCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(
        require_prospect_access(
            Level.MANAGE, manage_permissions=("prospective_members.manage",)
        )
    ),
):
    """
    Assign a current member as case manager or interviewer. The member then
    sees this applicant (and only this one, unless they hold
    ``prospective_members.view_all``) and is emailed a link. Assigning someone
    already assigned in that role changes nothing.

    **Requires permission: prospective_members.manage**
    """
    try:
        assignment, created = await ProspectAssignmentService(db).assign(
            str(prospect_id),
            str(data.user_id),
            data.role,
            current_user.organization_id,
            current_user,
        )
    except LookupError:
        raise HTTPException(status_code=404, detail="Prospect not found")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    if created:
        await log_audit_event(
            db=db,
            event_type="membership_pipeline.assignment_added",
            event_category="membership",
            severity="info",
            event_data={
                "prospect_id": str(prospect_id),
                "assignment_id": str(assignment["id"]),
                "user_id": str(data.user_id),
                "role": data.role,
            },
            user_id=str(current_user.id),
            username=current_user.username,
            ip_address=get_client_ip(request),
        )
    return assignment


@router.delete(
    "/prospects/{prospect_id}/assignments/{assignment_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def remove_prospect_assignment(
    prospect_id: UUID,
    assignment_id: UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(
        require_prospect_access(
            Level.MANAGE, manage_permissions=("prospective_members.manage",)
        )
    ),
):
    """
    Remove an assignment. The member stops seeing the applicant at once,
    unless something else still grants it.

    **Requires permission: prospective_members.manage**
    """
    removed = await ProspectAssignmentService(db).unassign(
        str(prospect_id),
        str(assignment_id),
        current_user.organization_id,
        current_user,
    )
    if removed is None:
        raise HTTPException(status_code=404, detail="Assignment not found")
    await log_audit_event(
        db=db,
        event_type="membership_pipeline.assignment_removed",
        event_category="membership",
        severity="info",
        event_data={
            "prospect_id": str(prospect_id),
            "assignment_id": str(assignment_id),
            "user_id": str(removed["user_id"]),
            "role": removed["role"],
        },
        user_id=str(current_user.id),
        username=current_user.username,
        ip_address=get_client_ip(request),
    )
    return None


@router.get(
    "/prospects/{prospect_id}/interviews",
    response_model=list[InterviewResponse],
)
async def list_interviews(
    prospect_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.SEE)),
):
    """
    List all interviews for a prospect.

    **Requires permission: prospective_members.view_all, or an assignment to this applicant as case manager or interviewer**

    An interviewer who is not also a case manager sees only their own interview.
    """
    service = MembershipPipelineService(db)
    try:
        interviews = await service.list_interviews(
            prospect_id=str(prospect_id),
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    if not access.sees_all_interviews:
        # An interviewer who is only that sees their own interview, so each
        # assessment is made without reading the others.
        interviews = [
            i for i in interviews if str(i.interviewer_id) == str(current_user.id)
        ]
    return [_interview_to_response(i) for i in interviews]


@router.get(
    "/prospects/{prospect_id}/interview-requirement",
    response_model=InterviewRequirementProgress | None,
)
async def get_interview_requirement_progress(
    prospect_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.SEE)),
):
    """
    How far the applicant's current Interview Requirement stage has got:
    interviews recorded against the stage, and which required interviewer
    positions have interviewed. Null when the applicant is not on such a stage.

    **Requires permission: prospective_members.view_all, or an assignment to this applicant as case manager or interviewer**
    """
    service = MembershipPipelineService(db)
    prospect = await service.get_prospect(
        str(prospect_id), current_user.organization_id
    )
    if prospect is None:
        raise HTTPException(status_code=404, detail="Prospect not found")
    step = prospect.current_step
    if (
        step is None
        or effective_step_type(step) != PipelineStepType.INTERVIEW_REQUIREMENT
    ):
        return None
    progress = await service.interview_requirement_progress(prospect, step)
    if not access.sees_all_interviews:
        progress["recommendation_met"] = None
        progress["recommended_count"] = None
    return progress


@router.get(
    "/prospects/{prospect_id}/medical-requirement",
    response_model=MedicalRequirementProgress | None,
)
async def get_medical_requirement_progress(
    prospect_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.FULL)),
):
    """
    Which screenings of the applicant's current Medical Screening stage are
    passed, graded as the stage's own completion grades them. Null when the
    applicant is not on such a stage. Closed to an assigned interviewer. Each
    read is audit-logged.

    **Requires permission: prospective_members.view_all, or an assignment to this applicant as case manager**
    """
    service = MembershipPipelineService(db)
    prospect = await service.get_prospect(
        str(prospect_id), current_user.organization_id
    )
    if prospect is None:
        raise HTTPException(status_code=404, detail="Prospect not found")
    step = prospect.current_step
    if step is None or effective_step_type(step) != PipelineStepType.MEDICAL_SCREENING:
        return None
    progress = await service.medical_requirement_progress(prospect, step)
    # Passed or not is screening PHI, so the read is logged as the records list
    # logs its own (MS-12): the applicant and the stage, never which screenings,
    # which could not be scrubbed from the hash-chained log (MS-18).
    await log_audit_event(
        db=db,
        event_type="medical_screening.applicant_progress_viewed",
        event_category="medical_screening",
        severity="info",
        event_data={
            "subject_prospect_ids": [str(prospect_id)],
            "step_id": progress["step_id"],
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    return progress


@router.post(
    "/prospects/{prospect_id}/interviews",
    response_model=InterviewResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_interview(
    prospect_id: UUID,
    data: InterviewCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(
        require_prospect_access(
            Level.INTERVIEW, manage_permissions=("prospective_members.manage",)
        )
    ),
):
    """
    Create a new interview record for a prospect.

    The current user is recorded as the interviewer.

    **Requires permission: prospective_members.manage, or an assignment to this applicant**
    """
    service = MembershipPipelineService(db)
    try:
        interview = await service.create_interview(
            prospect_id=str(prospect_id),
            organization_id=current_user.organization_id,
            interviewer_id=current_user.id,
            notes=data.notes,
            recommendation=data.recommendation,
            recommendation_notes=data.recommendation_notes,
            interviewer_role=data.interviewer_role,
            interview_date=data.interview_date,
            step_id=str(data.step_id) if data.step_id else None,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return _interview_to_response(interview)


@router.put(
    "/interviews/{interview_id}",
    response_model=InterviewResponse,
    dependencies=[Depends(block_self_interview_access)],
)
async def update_interview(
    interview_id: UUID,
    data: InterviewUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_interview_access),
):
    """
    Update an interview record. Only the original interviewer can update.

    **Requires permission: prospective_members.manage, or being the interviewer while assigned to the applicant**
    """
    service = MembershipPipelineService(db)
    try:
        interview = await service.update_interview(
            interview_id=str(interview_id),
            organization_id=current_user.organization_id,
            interviewer_id=current_user.id,
            # exclude_unset: an omitted key is "leave alone", an explicit null
            # is "clear" -- the distinction apply_updates relies on.
            updates=data.model_dump(exclude_unset=True),
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not interview:
        raise HTTPException(status_code=404, detail="Interview not found")
    return _interview_to_response(interview)


@router.delete(
    "/interviews/{interview_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(block_self_interview_access)],
)
async def delete_interview(
    interview_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_interview_access),
):
    """
    Delete an interview record.

    **Requires permission: prospective_members.manage, or being the interviewer while assigned to the applicant**
    """
    service = MembershipPipelineService(db)
    deleted = await service.delete_interview(
        interview_id=str(interview_id),
        organization_id=current_user.organization_id,
        deleted_by=current_user.id,
    )
    if not deleted:
        raise HTTPException(status_code=404, detail="Interview not found")


# ============================================
# Reference Endpoints
# ============================================


def _reference_to_response(reference) -> ReferenceResponse:
    return ReferenceResponse(
        id=reference.id,
        prospect_id=reference.prospect_id,
        step_id=reference.step_id,
        name=reference.name,
        reference_type=reference.reference_type,
        contact_info=reference.contact_info,
        contacted_on=reference.contacted_on,
        outcome=reference.outcome,
        notes=reference.notes,
        recorded_by_name=(
            (reference.recorder.display_name or None) if reference.recorder else None
        ),
        created_at=reference.created_at,
        updated_at=reference.updated_at,
    )


@router.get(
    "/prospects/{prospect_id}/references",
    response_model=ProspectReferencesResponse,
)
async def list_prospect_references(
    prospect_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.FULL)),
):
    """
    The references recorded for an applicant, and how far their current stage
    has got when it is a Reference Check.

    **Requires permission: prospective_members.view_all, or assignment to this applicant as case manager**
    """
    service = ProspectReferenceService(db)
    org_id = str(current_user.organization_id)
    try:
        references = await service.list_references(str(prospect_id), org_id)
        stage = await service.stage_progress(str(prospect_id), org_id)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    return ProspectReferencesResponse(
        references=[_reference_to_response(r) for r in references],
        stage=ReferenceCheckProgress(**stage) if stage else None,
    )


@router.post(
    "/prospects/{prospect_id}/references",
    response_model=ReferenceResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_prospect_reference(
    prospect_id: UUID,
    data: ReferenceCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(
        require_prospect_access(
            Level.WORK, manage_permissions=("prospective_members.manage",)
        )
    ),
):
    """
    Record a reference against the applicant's current stage.

    **Requires permission: prospective_members.manage, or assignment to this applicant as case manager**
    """
    try:
        reference = await ProspectReferenceService(db).create_reference(
            str(prospect_id),
            str(current_user.organization_id),
            str(current_user.id),
            data.model_dump(),
        )
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    return _reference_to_response(reference)


@router.put(
    "/prospects/{prospect_id}/references/{reference_id}",
    response_model=ReferenceResponse,
)
async def update_prospect_reference(
    prospect_id: UUID,
    reference_id: UUID,
    data: ReferenceUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(
        require_prospect_access(
            Level.WORK, manage_permissions=("prospective_members.manage",)
        )
    ),
):
    """
    Update a reference, for example with the outcome once they are contacted.

    **Requires permission: prospective_members.manage, or assignment to this applicant as case manager**
    """
    try:
        reference = await ProspectReferenceService(db).update_reference(
            str(prospect_id),
            str(reference_id),
            str(current_user.organization_id),
            str(current_user.id),
            data.model_dump(exclude_unset=True),
        )
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    return _reference_to_response(reference)


@router.delete(
    "/prospects/{prospect_id}/references/{reference_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def delete_prospect_reference(
    prospect_id: UUID,
    reference_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(
        require_prospect_access(
            Level.WORK, manage_permissions=("prospective_members.manage",)
        )
    ),
):
    """
    Delete a reference. A stage already completed stays completed.

    **Requires permission: prospective_members.manage, or assignment to this applicant as case manager**
    """
    try:
        await ProspectReferenceService(db).delete_reference(
            str(prospect_id),
            str(reference_id),
            str(current_user.organization_id),
            str(current_user.id),
        )
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))


# ============================================
# Event Link Endpoints
# ============================================


@router.get(
    "/prospects/{prospect_id}/events",
    response_model=list[ProspectEventLinkResponse],
)
async def list_prospect_event_links(
    prospect_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(require_prospect_access(Level.FULL)),
):
    """
    List all events linked to a prospect.

    **Requires permission: prospective_members.view_all, or assignment to this applicant as case manager**
    """
    service = MembershipPipelineService(db)
    try:
        links = await service.list_event_links(
            prospect_id=str(prospect_id),
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    return links


@router.post(
    "/prospects/{prospect_id}/events",
    response_model=ProspectEventLinkResponse,
    status_code=status.HTTP_201_CREATED,
)
async def link_event_to_prospect(
    prospect_id: UUID,
    data: ProspectEventLinkCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(
        require_prospect_access(
            Level.WORK, manage_permissions=("prospective_members.manage",)
        )
    ),
):
    """
    Link an event to a prospect.

    **Requires permission: prospective_members.manage, or assignment to this applicant as case manager**
    """
    service = MembershipPipelineService(db)
    try:
        link = await service.link_event(
            prospect_id=str(prospect_id),
            event_id=str(data.event_id),
            organization_id=current_user.organization_id,
            linked_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return link


@router.delete(
    "/prospects/{prospect_id}/events/{link_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def unlink_event_from_prospect(
    prospect_id: UUID,
    link_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    access: ProspectAccess = Depends(
        require_prospect_access(
            Level.WORK, manage_permissions=("prospective_members.manage",)
        )
    ),
):
    """
    Remove an event link from a prospect.

    **Requires permission: prospective_members.manage, or assignment to this applicant as case manager**
    """
    service = MembershipPipelineService(db)
    deleted = await service.unlink_event(
        prospect_id=str(prospect_id),
        link_id=str(link_id),
        organization_id=current_user.organization_id,
        unlinked_by=current_user.id,
    )
    if not deleted:
        raise HTTPException(status_code=404, detail="Event link not found")
