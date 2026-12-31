"""
Training Program API Endpoints

Endpoints for managing training programs, enrollments, and member progress tracking.
"""

import asyncio
from datetime import date
from pathlib import Path
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    AtStation,
    _collect_user_permissions,
    can_view_officer_training_data,
    get_current_user,
    require_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.permissions import permission_matches
from app.core.utils import safe_error_detail
from app.models.user import User
from app.schemas.training_program import (  # Requirements; Programs; Phases; Program Requirements; Milestones; Enrollments; Progress; Registry
    ApplyTrainingRecordRequest,
    MemberEligibilityResponse,
    MemberProgramProgress,
    MilestoneOptionsResponse,
    PhaseReorderRequest,
    ProgramBuildRequest,
    ProgramEnrollmentComplete,
    ProgramEnrollmentCreate,
    ProgramEnrollmentReopen,
    ProgramEnrollmentResponse,
    ProgramEnrollmentWithdraw,
    ProgramEnrollmentWithUserResponse,
    ProgramMilestoneCreate,
    ProgramMilestoneResponse,
    ProgramMilestoneUpdate,
    ProgramPhaseCreate,
    ProgramPhaseResponse,
    ProgramPhaseUpdate,
    ProgramRequirementCreate,
    ProgramRequirementResponse,
    ProgramRequirementUpdate,
    ProgramWithPhasesAndRequirements,
    RegistryImportResult,
    RegistryRequirementPreview,
    RegistrySelectiveImport,
    RequirementProgressResponse,
    RequirementProgressUpdate,
    RequirementReorderRequest,
    SampleTemplateInstantiate,
    SampleTemplateSummary,
    TrainingProgramCreate,
    TrainingProgramResponse,
    TrainingProgramUpdate,
    TrainingRequirementEnhancedCreate,
    TrainingRequirementEnhancedResponse,
    TrainingRequirementEnhancedUpdate,
)
from app.services import program_milestones
from app.services.program_requirement_deadlines import annotate_progress_rows
from app.services.sample_program_templates import (
    SAMPLE_TEMPLATES,
    list_sample_template_summaries,
)
from app.services.training_program_service import (
    TrainingProgramService,
    link_counts_toward_completion,
)
from app.utils.org_timezone import (
    local_date,
    resolve_scheduling_timezone,
    today_in,
)

router = APIRouter()


def _is_behind_schedule(
    *,
    today: date,
    cycle_start: date,
    target_completion_date: date,
    progress_percentage: Optional[float],
) -> bool:
    """Whether the share of the cycle gone exceeds progress by over 20 points.

    A missing percentage reads as no progress. The column is nullable, and a
    row that had never recorded one used to raise here and take the whole
    progress view down with it.
    """
    total_time = (target_completion_date - cycle_start).days
    if total_time <= 0:
        return False
    time_progress = ((today - cycle_start).days / total_time) * 100
    return time_progress > (progress_percentage or 0) + 20


def _member_requirement(requirement) -> TrainingRequirementEnhancedResponse:
    """Return a requirement with officer-only checklist steps redacted.

    Redacted, not stripped: the member-facing progress view folds hidden
    steps into "+N more steps your officer records", and the step arithmetic
    on their progress bar has to add up against the officer's ticks — both
    need the *count* of hidden steps. Neither the text nor the id of a
    hidden step may leak, so each one is replaced by an anonymous stub.
    Stripping them entirely made the fold line unreachable in the real app
    while the component test asserted it against a payload the API never
    produced.
    """
    response: TrainingRequirementEnhancedResponse = (
        TrainingRequirementEnhancedResponse.model_validate(requirement)
    )
    redacted = [
        (
            item
            if item.member_visible
            else item.model_copy(
                update={"id": None, "text": "Recorded by your officer"}
            )
        )
        for item in (response.checklist_items or [])
    ]
    member_view: TrainingRequirementEnhancedResponse = response.model_copy(
        update={"checklist_items": redacted}
    )
    return member_view


def _member_progress(progress) -> RequirementProgressResponse:
    """Return progress without officer-only checklist identifiers."""
    response: RequirementProgressResponse = RequirementProgressResponse.model_validate(
        progress
    )
    requirement = response.requirement
    if requirement is None:
        return response

    visible_requirement = _member_requirement(requirement)
    visible_ids = {
        item.id for item in (visible_requirement.checklist_items or []) if item.id
    }
    # Claims are shown only for steps the member can still self-report. After
    # an officer disables member_can_complete on a claimed step, echoing the
    # stale claim back would keep the member's UI showing (and resubmitting)
    # a self-report the service no longer accepts.
    claimable_ids = {
        item.id
        for item in (visible_requirement.checklist_items or [])
        if item.id and item.member_can_complete
    }
    notes = dict(response.progress_notes or {})
    if isinstance(notes.get("checklist_done"), list):
        notes["checklist_done"] = [
            item_id
            for item_id in notes["checklist_done"]
            if str(item_id) in visible_ids
        ]
    if isinstance(notes.get("checklist_claimed"), list):
        notes["checklist_claimed"] = [
            item_id
            for item_id in notes["checklist_claimed"]
            if str(item_id) in claimable_ids
        ]
    member_view: RequirementProgressResponse = response.model_copy(
        update={"requirement": visible_requirement, "progress_notes": notes or None}
    )
    return member_view


def _member_enrollment(enrollment) -> ProgramEnrollmentResponse:
    """Return an enrollment without the officer's manual-completion reason.

    ``completion_reason`` is the note an officer wrote when completing the
    pipeline by hand — for the department's record and the audit log, not a
    message to the member, who may read it as a verdict on the items they had
    not met. The member still sees that the enrollment is complete and when.
    """
    response: ProgramEnrollmentResponse = ProgramEnrollmentResponse.model_validate(
        enrollment
    )
    member_view: ProgramEnrollmentResponse = response.model_copy(
        update={"completion_reason": None}
    )
    return member_view


def _member_program_requirement(program_requirement) -> ProgramRequirementResponse:
    """Return a program-requirement link without officer-only checklist steps."""
    response: ProgramRequirementResponse = ProgramRequirementResponse.model_validate(
        program_requirement
    )
    # The completion message is the officer's word to a member who has just
    # finished; it arrives by email then, not ahead of time on the member's
    # own copy of the program.
    response = response.model_copy(update={"notification_message": None})
    if response.requirement is None:
        return response
    member_view: ProgramRequirementResponse = response.model_copy(
        update={"requirement": _member_requirement(response.requirement)}
    )
    return member_view


# Registry JSON files, resolved relative to the app package (…/backend/app/data)
# so they load no matter what the process working directory is.
_REGISTRY_DIR = Path(__file__).resolve().parents[3] / "data" / "registries"
_REGISTRY_FILES = {
    "nfpa": "nfpa_requirements.json",
    "proboard": "proboard_requirements.json",
    # NREMT split by provider level so a department imports only what it staffs.
    "emr": "emr_requirements.json",
    "emt": "emt_requirements.json",
    "aemt": "aemt_requirements.json",
    "paramedic": "paramedic_requirements.json",
}


# ==================== Training Requirement Endpoints ====================


@router.post(
    "/requirements",
    response_model=TrainingRequirementEnhancedResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_training_requirement(
    requirement_data: TrainingRequirementEnhancedCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Create a new training requirement

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)

    requirement, error = await service.create_training_requirement(
        requirement_data=requirement_data,
        organization_id=current_user.organization_id,
        created_by=current_user.id,
    )

    if error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=error)

    return requirement


@router.get("/requirements", response_model=list[TrainingRequirementEnhancedResponse])
async def get_training_requirements(
    source: str | None = Query(
        None, description="Filter by source (department, state, national)"
    ),
    registry_name: str | None = Query(None, description="Filter by registry name"),
    requirement_type: str | None = Query(
        None, description="Filter by requirement type"
    ),
    position: str | None = Query(None, description="Filter by position"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get training requirements with optional filters

    **Authentication required**
    """
    service = TrainingProgramService(db)

    requirements = await service.get_requirements(
        organization_id=current_user.organization_id,
        source=source,
        registry_name=registry_name,
        requirement_type=requirement_type,
        position=position,
    )

    if can_view_officer_training_data(current_user):
        return requirements
    return [_member_requirement(requirement) for requirement in requirements]


# ==================== Registry Import Endpoints ====================


class RegistryInfo(BaseModel):
    """Metadata about an available registry"""

    key: str
    name: str
    description: str
    last_updated: str | None = None
    source_url: str | None = None
    requirement_count: int


@router.get("/requirements/registries", response_model=list[RegistryInfo])
async def list_available_registries(
    _current_user: User = Depends(require_permission("training.manage")),
):
    """
    List available registries and their metadata

    **Authentication required**
    **Requires permission: training.manage**
    """
    import json

    def _read_json(p: Path):
        with open(p) as f:
            return json.load(f)

    registries = []
    for key, filename in _REGISTRY_FILES.items():
        path = _REGISTRY_DIR / filename
        if not path.exists():
            continue
        try:
            data = await asyncio.to_thread(_read_json, path)
            registries.append(
                RegistryInfo(
                    key=key,
                    name=data.get("registry_name", key),
                    description=data.get("registry_description", ""),
                    last_updated=data.get("last_updated"),
                    source_url=data.get("source_url"),
                    requirement_count=len(data.get("requirements", [])),
                )
            )
        except (json.JSONDecodeError, OSError):
            continue

    return registries


@router.get(
    "/requirements/registries/{registry_name}/preview",
    response_model=list[RegistryRequirementPreview],
)
async def preview_registry_requirements(
    registry_name: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    List a registry's requirements so the user can pick which ones to import.
    Each item is flagged with ``already_imported``.

    **Requires permission: training.manage**
    """
    filename = _REGISTRY_FILES.get(registry_name.lower())
    if not filename:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unknown registry: {registry_name}. Available: {', '.join(_REGISTRY_FILES.keys())}",
        )

    service = TrainingProgramService(db)
    items, error = await service.preview_registry_requirements(
        registry_file_path=str(_REGISTRY_DIR / filename),
        organization_id=current_user.organization_id,
    )
    if error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=error)
    return items


@router.post(
    "/requirements/import/{registry_name}", response_model=RegistryImportResult
)
async def import_registry_requirements(
    registry_name: str,
    options: RegistrySelectiveImport | None = None,
    skip_existing: bool = Query(
        True, description="Skip requirements that already exist (when no body)"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Import requirements from a registry JSON file. With a body listing
    ``registry_codes``, only those requirements are imported (pick and choose);
    with no body, the whole registry is imported.

    Available registries: nfpa, proboard, emr, emt, aemt, paramedic

    **Authentication required**
    **Requires permission: training.manage**
    """
    filename = _REGISTRY_FILES.get(registry_name.lower())
    if not filename:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unknown registry: {registry_name}. Available: {', '.join(_REGISTRY_FILES.keys())}",
        )
    registry_file = str(_REGISTRY_DIR / filename)

    selected_codes = options.registry_codes if options else None
    effective_skip = options.skip_existing if options else skip_existing

    service = TrainingProgramService(db)

    (
        imported_count,
        skipped_count,
        categories_created,
        errors,
        last_updated,
        source_url,
    ) = await service.import_registry_requirements(
        registry_file_path=registry_file,
        organization_id=current_user.organization_id,
        created_by=current_user.id,
        skip_existing=effective_skip,
        selected_codes=selected_codes,
    )

    return RegistryImportResult(
        registry_name=registry_name,
        imported_count=imported_count,
        categories_created=categories_created,
        skipped_count=skipped_count,
        errors=errors,
        last_updated=last_updated,
        source_url=source_url,
    )


@router.get(
    "/requirements/{requirement_id}", response_model=TrainingRequirementEnhancedResponse
)
async def get_training_requirement(
    requirement_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get a specific training requirement by ID

    **Authentication required**
    """
    from sqlalchemy import select

    from app.models.training import TrainingRequirement

    result = await db.execute(
        select(TrainingRequirement).where(
            TrainingRequirement.id == str(requirement_id),
            TrainingRequirement.organization_id == str(current_user.organization_id),
        )
    )
    requirement = result.scalar_one_or_none()

    if not requirement:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Training requirement not found",
        )

    if can_view_officer_training_data(current_user):
        return requirement
    return _member_requirement(requirement)


@router.patch(
    "/requirements/{requirement_id}", response_model=TrainingRequirementEnhancedResponse
)
async def update_training_requirement(
    requirement_id: UUID,
    updates: TrainingRequirementEnhancedUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Update a training requirement

    Only editable requirements can be modified.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)

    requirement, error = await service.update_training_requirement(
        requirement_id=requirement_id,
        organization_id=current_user.organization_id,
        updates=updates.model_dump(exclude_unset=True),
    )

    if error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=error)

    await log_audit_event(
        db=db,
        event_type="training_program_updated",
        event_category="training",
        severity="info",
        event_data={
            "requirement_id": str(requirement_id),
            "action": "requirement_updated",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return requirement


# ==================== Training Program Endpoints ====================


@router.post(
    "/programs",
    response_model=TrainingProgramResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_training_program(
    program_data: TrainingProgramCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Create a new training program

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)

    program, error = await service.create_training_program(
        program_data=program_data,
        organization_id=current_user.organization_id,
        created_by=current_user.id,
    )

    if error or program is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="training_program_created",
        event_category="training",
        severity="info",
        event_data={
            "program_id": str(program.id),
            "program_name": program.name,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return program


@router.post(
    "/programs/build",
    response_model=TrainingProgramResponse,
    status_code=status.HTTP_201_CREATED,
)
async def build_training_program(
    payload: ProgramBuildRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Create a training program together with all of its phases, requirements,
    and milestones in a single atomic transaction.

    This backs the create-pipeline wizard. Building everything in one request
    means a failure part-way can't leave an orphaned, half-built program.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)

    program, error = await service.build_program(
        payload=payload,
        organization_id=current_user.organization_id,
        created_by=current_user.id,
    )

    if error or program is None:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="training_program_created",
        event_category="training",
        severity="info",
        event_data={
            "program_id": str(program.id),
            "program_name": program.name,
            "action": "built_via_wizard",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return program


@router.get(
    "/sample-templates",
    response_model=list[SampleTemplateSummary],
)
async def list_sample_templates(
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    List the built-in sample program templates (firefighter recruit school,
    EMT recruit school, new-member orientation) available to add to the
    department with one click.

    **Authentication required**
    **Requires permission: training.manage**
    """
    return list_sample_template_summaries()


@router.post(
    "/sample-templates/{template_key}/instantiate",
    response_model=TrainingProgramResponse,
    status_code=status.HTTP_201_CREATED,
)
async def instantiate_sample_template(
    template_key: str,
    options: SampleTemplateInstantiate | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Add a built-in sample template to the caller's organization. This replays
    the same atomic build the wizard uses, creating an editable copy the
    department owns (a template by default, so it lands in the Templates tab).

    **Authentication required**
    **Requires permission: training.manage**
    """
    build = SAMPLE_TEMPLATES.get(template_key)
    if build is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Sample template not found",
        )

    # Never mutate the shared catalog instance — copy and apply overrides.
    payload = build.model_copy(deep=True)
    opts = options or SampleTemplateInstantiate()
    if opts.name:
        payload.program.name = opts.name
    payload.program.is_template = opts.is_template

    service = TrainingProgramService(db)
    program, error = await service.build_program(
        payload=payload,
        organization_id=current_user.organization_id,
        created_by=current_user.id,
    )

    if error or program is None:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="training_program_created",
        event_category="training",
        severity="info",
        event_data={
            "program_id": str(program.id),
            "program_name": program.name,
            "action": "instantiated_sample_template",
            "template_key": template_key,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return program


@router.get("/programs", response_model=list[TrainingProgramResponse])
async def get_training_programs(
    target_position: str | None = Query(None, description="Filter by target position"),
    is_template: bool | None = Query(None, description="Filter by template status"),
    include_inactive: bool = Query(
        False,
        description=(
            "Also return deactivated programs, so an officer can find one to "
            "reactivate"
        ),
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get all training programs with optional filters

    **Authentication required**
    """
    service = TrainingProgramService(db)

    programs = await service.get_programs(
        organization_id=current_user.organization_id,
        target_position=target_position,
        is_template=is_template,
        include_inactive=include_inactive,
    )

    return programs


@router.get("/programs/{program_id}", response_model=ProgramWithPhasesAndRequirements)
async def get_training_program(
    program_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get detailed training program information including phases and requirements

    **Authentication required**
    """
    service = TrainingProgramService(db)

    program = await service.get_program_by_id(
        program_id=program_id,
        organization_id=current_user.organization_id,
        include_phases=True,
        include_requirements=True,
    )

    if not program:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Training program not found"
        )

    # Get phases
    phases = await service.get_program_phases(program_id, current_user.organization_id)

    # Get requirements
    program_requirements = await service.get_program_requirements(
        program_id, current_user.organization_id
    )
    requirements = [pr.requirement for pr in program_requirements]
    visible_requirements = (
        requirements
        if can_view_officer_training_data(current_user)
        else [_member_requirement(requirement) for requirement in requirements]
    )

    milestones = await _milestone_payloads(
        db,
        current_user,
        await program_milestones.load_milestones(db, str(program_id)),
    )

    await service.attach_prerequisite_summaries([program], current_user.organization_id)

    # Required *and active*: a deactivated requirement is not required while
    # inactive, the same rule the member percentages use.
    total_required = sum(
        1 for pr in program_requirements if link_counts_toward_completion(pr)
    )

    return ProgramWithPhasesAndRequirements(
        id=program.id,
        organization_id=program.organization_id,
        name=program.name,
        description=program.description,
        code=program.code,
        version=program.version,
        target_position=program.target_position,
        target_roles=program.target_roles,
        structure_type=program.structure_type.value,
        time_limit_days=program.time_limit_days,
        warning_days_before=program.warning_days_before,
        # The edit form is seeded from this response, so a field left out
        # here comes back as its schema default and is saved over the real
        # value the next time anyone edits the program.
        reminder_conditions=program.reminder_conditions,
        recert_enabled=program.recert_enabled,
        recert_interval_months=program.recert_interval_months,
        recert_anchor_month=program.recert_anchor_month,
        recert_anchor_day=program.recert_anchor_day,
        prerequisite_program_ids=program.prerequisite_program_ids,
        allows_concurrent_enrollment=program.allows_concurrent_enrollment,
        prerequisite_programs=program.prerequisite_programs,
        shift_evaluation_template_id=program.shift_evaluation_template_id,
        is_template=program.is_template,
        active=program.active,
        created_at=program.created_at,
        updated_at=program.updated_at,
        created_by=program.created_by,
        phases=phases,
        requirements=visible_requirements,
        milestones=milestones,
        total_requirements=len(requirements),
        total_required=total_required,
        no_active_requirements=total_required == 0,
        phases_without_active_requirements=(
            await service.phases_without_active_requirements(program.id)
        ),
    )


@router.patch("/programs/{program_id}", response_model=TrainingProgramResponse)
async def update_training_program(
    program_id: UUID,
    updates: TrainingProgramUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Update a training program's own fields (name, description, code, structure,
    time limits, target position/roles, template flag, active).

    ``active: true`` on a deactivated program is how it is reactivated, and is
    audited as ``program_reactivated``. It restores the program to the lists
    and nothing else: enrollments withdrawn when it was deactivated stay
    withdrawn.

    ``active: false`` on an active program deactivates it the way deleting a
    program with graduates does: enrollments still in progress (active or on
    hold) are withdrawn, completed and other closed ones are kept, and it is
    audited as ``program_deactivated``.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)
    # Read before the update so the audit can tell a reactivation from an
    # edit that merely resends ``active: true``. Org-scoped like the update
    # itself; a miss is left to the update, which answers the 404.
    before = await service.get_program_by_id(program_id, current_user.organization_id)
    was_active = before.active if before else None
    program, error = await service.update_training_program(
        program_id=program_id,
        organization_id=current_user.organization_id,
        updates=updates,
    )
    if error:
        code = (
            status.HTTP_404_NOT_FOUND
            if "not found" in error.lower()
            else status.HTTP_400_BAD_REQUEST
        )
        raise HTTPException(status_code=code, detail=error)
    reactivated = was_active is not True and updates.active is True
    deactivated = was_active is True and updates.active is False
    if deactivated:
        action = "program_deactivated"
    elif reactivated:
        action = "program_reactivated"
    else:
        action = "program_updated"
    await log_audit_event(
        db=db,
        event_type="training_program_updated",
        event_category="training",
        # Deactivating withdraws members, as the delete path's does.
        severity="warning" if deactivated else "info",
        event_data={
            "program_id": str(program_id),
            "action": action,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return program


@router.delete(
    "/programs/{program_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def delete_training_program(
    program_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Delete a training program and everything under it (phases, requirements,
    milestones, enrollments, and enrolled members' progress).

    A program any member has graduated from is deactivated instead, keeping
    its structure and every enrollment; enrollments still in progress are
    withdrawn. The UI guards both behind a confirmation that says which.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)
    outcome, error = await service.delete_training_program(
        program_id=program_id,
        organization_id=current_user.organization_id,
    )
    if not outcome:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=error)
    await log_audit_event(
        db=db,
        event_type="training_program_updated",
        event_category="training",
        severity="warning",
        event_data={
            "program_id": str(program_id),
            "action": (
                "program_deactivated" if outcome == "deactivated" else "program_deleted"
            ),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()


# ==================== Program Phase Endpoints ====================


@router.post(
    "/programs/{program_id}/phases",
    response_model=ProgramPhaseResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_program_phase(
    program_id: UUID,
    phase_data: ProgramPhaseCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Create a new phase for a training program

    **Authentication required**
    **Requires permission: training.manage**
    """
    # Ensure program_id in path matches program_id in body
    if phase_data.program_id != program_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Program ID in path must match program ID in request body",
        )

    service = TrainingProgramService(db)

    phase, error = await service.create_program_phase(
        phase_data=phase_data,
        organization_id=current_user.organization_id,
    )

    if error or phase is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="training_program_updated",
        event_category="training",
        severity="info",
        event_data={
            "program_id": str(program_id),
            "phase_id": str(phase.id),
            "action": "phase_created",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return phase


@router.get("/programs/{program_id}/phases", response_model=list[ProgramPhaseResponse])
async def get_program_phases(
    program_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get all phases for a training program

    **Authentication required**
    """
    service = TrainingProgramService(db)

    phases = await service.get_program_phases(
        program_id=program_id,
        organization_id=current_user.organization_id,
    )

    return phases


@router.post(
    "/programs/{program_id}/phases/reorder",
    response_model=list[ProgramPhaseResponse],
)
async def reorder_program_phases(
    program_id: UUID,
    payload: PhaseReorderRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Renumber a program's phases to match the given order (1-based).

    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)
    phases, error = await service.reorder_program_phases(
        program_id=program_id,
        organization_id=current_user.organization_id,
        phase_ids=payload.phase_ids,
    )
    if error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=error)
    await log_audit_event(
        db=db,
        event_type="training_program_updated",
        event_category="training",
        severity="info",
        event_data={"program_id": str(program_id), "action": "phases_reordered"},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return phases


@router.patch(
    "/programs/{program_id}/phases/{phase_id}",
    response_model=ProgramPhaseResponse,
)
async def update_program_phase(
    program_id: UUID,
    phase_id: UUID,
    updates: ProgramPhaseUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Update a phase's name, description, time limit, manual-advance flag, or
    prerequisites. Use the reorder endpoint to change phase numbers.

    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)
    phase, error = await service.update_program_phase(
        phase_id=phase_id,
        program_id=program_id,
        organization_id=current_user.organization_id,
        updates=updates,
    )
    if error:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=error)
    await log_audit_event(
        db=db,
        event_type="training_program_updated",
        event_category="training",
        severity="info",
        event_data={
            "program_id": str(program_id),
            "phase_id": str(phase_id),
            "action": "phase_updated",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return phase


@router.delete(
    "/programs/{program_id}/phases/{phase_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def delete_program_phase(
    program_id: UUID,
    phase_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Delete a phase and its requirements/milestones, cleaning up enrolled members
    (drops their progress for the phase's requirements and re-anchors anyone
    parked on it).

    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)
    ok, error = await service.delete_program_phase(
        phase_id=phase_id,
        program_id=program_id,
        organization_id=current_user.organization_id,
    )
    if not ok:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=error)
    await log_audit_event(
        db=db,
        event_type="training_program_updated",
        event_category="training",
        severity="warning",
        event_data={
            "program_id": str(program_id),
            "phase_id": str(phase_id),
            "action": "phase_deleted",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


# ==================== Program Requirement Endpoints ====================


@router.post(
    "/programs/{program_id}/requirements",
    response_model=ProgramRequirementResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_requirement_to_program(
    program_id: UUID,
    requirement_link: ProgramRequirementCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Add a requirement to a training program or phase

    ``apply_to_current_enrollments`` (default true) decides whether members
    already enrolled must complete it too; false waives it for them.

    **Authentication required**
    **Requires permission: training.manage**
    """
    # Ensure program_id in path matches program_id in body
    if requirement_link.program_id != program_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Program ID in path must match program ID in request body",
        )

    service = TrainingProgramService(db)

    program_requirement, error = await service.add_requirement_to_program(
        program_requirement_data=requirement_link,
        organization_id=current_user.organization_id,
        acting_user_id=str(current_user.id),
    )

    if error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=error)

    if not requirement_link.apply_to_current_enrollments:
        # Waiving a requirement for a whole cohort at once is the kind of
        # change a compliance officer is asked to account for.
        await log_audit_event(
            db=db,
            event_type="program_requirement_waived_for_current_enrollees",
            event_category="training",
            severity="info",
            event_data={
                "program_id": str(program_id),
                "requirement_id": str(requirement_link.requirement_id),
                "phase_id": (
                    str(requirement_link.phase_id)
                    if requirement_link.phase_id
                    else None
                ),
            },
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=str(current_user.organization_id),
        )
        await db.commit()

    return program_requirement


@router.patch(
    "/programs/{program_id}/requirements/{program_requirement_id}",
    response_model=ProgramRequirementResponse,
)
async def update_program_requirement(
    program_id: UUID,
    program_requirement_id: UUID,
    updates: ProgramRequirementUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Update a program requirement link — e.g. toggle whether it's **required** to
    complete the phase, mark it a prerequisite, or reorder it. Toggling
    ``is_required`` recomputes affected members' progress.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)

    program_requirement, error = await service.update_program_requirement(
        program_requirement_id=program_requirement_id,
        organization_id=current_user.organization_id,
        updates=updates,
        program_id=program_id,
    )

    if error or program_requirement is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="training_program_updated",
        event_category="training",
        severity="info",
        event_data={
            "program_id": str(program_id),
            "program_requirement_id": str(program_requirement_id),
            "action": "program_requirement_updated",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return program_requirement


@router.post(
    "/programs/{program_id}/requirements/reorder",
    response_model=list[ProgramRequirementResponse],
)
async def reorder_program_requirements(
    program_id: UUID,
    payload: RequirementReorderRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Set the display order (``sort_order``) of a program's requirement links to
    match the given order. Accepts a subset (e.g. one phase's requirements).

    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)
    links, error = await service.reorder_program_requirements(
        program_id=program_id,
        organization_id=current_user.organization_id,
        program_requirement_ids=payload.program_requirement_ids,
    )
    if error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=error)
    await log_audit_event(
        db=db,
        event_type="training_program_updated",
        event_category="training",
        severity="info",
        event_data={
            "program_id": str(program_id),
            "action": "requirements_reordered",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return links


@router.delete(
    "/programs/{program_id}/requirements/{program_requirement_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def remove_requirement_from_program(
    program_id: UUID,
    program_requirement_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Unlink a requirement from the program, cleaning up enrolled members (drops
    their progress for it and recomputes) and deleting the requirement if it's
    no longer used anywhere.

    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)
    ok, error = await service.remove_requirement_from_program(
        program_requirement_id=program_requirement_id,
        program_id=program_id,
        organization_id=current_user.organization_id,
    )
    if not ok:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=error)
    await log_audit_event(
        db=db,
        event_type="training_program_updated",
        event_category="training",
        severity="warning",
        event_data={
            "program_id": str(program_id),
            "program_requirement_id": str(program_requirement_id),
            "action": "program_requirement_removed",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.get(
    "/programs/{program_id}/requirements",
    response_model=list[ProgramRequirementResponse],
)
async def get_program_requirements(
    program_id: UUID,
    phase_id: UUID | None = Query(None, description="Filter by phase"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get requirements for a training program, optionally filtered by phase

    **Authentication required**
    """
    service = TrainingProgramService(db)

    requirements = await service.get_program_requirements(
        program_id=program_id,
        organization_id=current_user.organization_id,
        phase_id=phase_id,
    )

    # The nested requirement carries the full checklist; members must not see
    # steps flagged member_visible=False (same rule as the other program views).
    if can_view_officer_training_data(current_user):
        return requirements
    return [_member_program_requirement(pr) for pr in requirements]


# ==================== Program Milestone Endpoints ====================


async def _milestone_payloads(db: AsyncSession, current_user: User, milestones: list):
    """Milestones as responses; who else is told, and what, only for officers."""
    payloads = await program_milestones.serialize_milestones(
        db, str(current_user.organization_id), milestones
    )
    if can_view_officer_training_data(current_user):
        return payloads
    return [program_milestones.member_milestone_view(p) for p in payloads]


async def _milestone_payload(db: AsyncSession, current_user: User, milestone_id: str):
    milestones = await program_milestones.load_milestones_by_id(db, [milestone_id])
    if not milestones:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Program milestone not found",
        )
    return (await _milestone_payloads(db, current_user, milestones))[0]


@router.get("/milestone-options", response_model=MilestoneOptionsResponse)
async def get_milestone_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    What the milestone editor offers: active courses, skills tests and
    knowledge tests to wait on, and the positions and current members that
    can be notified.

    **Requires permission: training.manage**
    """
    return await program_milestones.milestone_options(
        db, str(current_user.organization_id)
    )


@router.post(
    "/programs/{program_id}/milestones",
    response_model=ProgramMilestoneResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_program_milestone(
    program_id: UUID,
    milestone_data: ProgramMilestoneCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Create a milestone for a training program

    **Authentication required**
    **Requires permission: training.manage**
    """
    # Ensure program_id in path matches program_id in body
    if milestone_data.program_id != program_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Program ID in path must match program ID in request body",
        )

    service = TrainingProgramService(db)

    milestone, error = await service.create_program_milestone(
        milestone_data=milestone_data,
        organization_id=current_user.organization_id,
    )

    if error or milestone is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "Milestone not created",
        )

    milestone_id = str(milestone.id)
    await log_audit_event(
        db=db,
        event_type="training_program_updated",
        event_category="training",
        severity="info",
        event_data={
            "program_id": str(program_id),
            "milestone_id": milestone_id,
            "action": "milestone_created",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return await _milestone_payload(db, current_user, milestone_id)


@router.patch(
    "/programs/{program_id}/milestones/{milestone_id}",
    response_model=ProgramMilestoneResponse,
)
async def update_program_milestone(
    program_id: UUID,
    milestone_id: UUID,
    updates: ProgramMilestoneUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Update a milestone: name, description, percentage, completion items,
    recipients or messages. ``items`` and each recipient list replace the
    stored set when sent. Changing a trigger records members who already meet
    the milestone as reached without notifying them.

    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)
    try:
        milestone, error = await service.update_program_milestone(
            milestone_id=milestone_id,
            program_id=program_id,
            organization_id=current_user.organization_id,
            updates=updates,
        )
    except ValueError as e:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if error or milestone is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=error or "Program milestone not found",
        )
    await log_audit_event(
        db=db,
        event_type="training_program_updated",
        event_category="training",
        severity="info",
        event_data={
            "program_id": str(program_id),
            "milestone_id": str(milestone_id),
            "action": "milestone_updated",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return await _milestone_payload(db, current_user, str(milestone.id))


@router.delete(
    "/programs/{program_id}/milestones/{milestone_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def delete_program_milestone(
    program_id: UUID,
    milestone_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Delete a program milestone.

    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)
    ok, error = await service.delete_program_milestone(
        milestone_id=milestone_id,
        program_id=program_id,
        organization_id=current_user.organization_id,
    )
    if not ok:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=error)
    await log_audit_event(
        db=db,
        event_type="training_program_updated",
        event_category="training",
        severity="warning",
        event_data={
            "program_id": str(program_id),
            "milestone_id": str(milestone_id),
            "action": "milestone_deleted",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


# ==================== Program Enrollment Endpoints ====================


@router.post(
    "/enrollments",
    response_model=ProgramEnrollmentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def enroll_member_in_program(
    enrollment_data: ProgramEnrollmentCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Enroll a member in a training program

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)

    enrollment, error = await service.enroll_member(
        enrollment_data=enrollment_data,
        organization_id=current_user.organization_id,
        enrolled_by=current_user.id,
    )

    if error or enrollment is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="training_enrollment_created",
        event_category="training",
        severity="info",
        event_data={
            "enrollment_id": str(enrollment.id),
            "program_id": str(enrollment.program_id),
            "target_user_id": str(enrollment.user_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return enrollment


@router.get("/enrollments/me", response_model=list[ProgramEnrollmentResponse])
async def get_my_enrollments(
    status: str | None = Query(None, description="Filter by status"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Get current user's program enrollments

    **Authentication required**
    """
    service = TrainingProgramService(db)

    enrollments = await service.get_member_enrollments(
        user_id=current_user.id,
        organization_id=current_user.organization_id,
        status=status,
    )
    # A linked requirement reads the compliance result (W26-1); bring the
    # percentages up to it before they are shown.
    if await service.refresh_linked_progress(list(enrollments)):
        enrollments = await service.get_member_enrollments(
            user_id=current_user.id,
            organization_id=current_user.organization_id,
            status=status,
        )

    if can_view_officer_training_data(current_user) and not at_station:
        return enrollments
    return [_member_enrollment(enrollment) for enrollment in enrollments]


@router.get(
    "/enrollments/user/{user_id}", response_model=list[ProgramEnrollmentResponse]
)
async def get_user_enrollments(
    user_id: UUID,
    status: str | None = Query(None, description="Filter by status"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.view_all")),
    at_station: AtStation = False,
):
    """
    Get enrollments for a specific user (requires permission)

    **Authentication required**
    **Requires permission: training.view_all**
    """
    service = TrainingProgramService(db)

    enrollments = await service.get_member_enrollments(
        user_id=user_id,
        organization_id=current_user.organization_id,
        status=status,
    )
    if await service.refresh_linked_progress(list(enrollments)):
        enrollments = await service.get_member_enrollments(
            user_id=user_id,
            organization_id=current_user.organization_id,
            status=status,
        )

    if at_station:
        return [_member_enrollment(enrollment) for enrollment in enrollments]
    return enrollments


@router.get("/enrollments/{enrollment_id}", response_model=MemberProgramProgress)
async def get_enrollment_progress(
    enrollment_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Get detailed progress information for an enrollment

    **Authentication required**
    """
    service = TrainingProgramService(db)

    enrollment = await service.get_enrollment_by_id(
        enrollment_id=enrollment_id,
        organization_id=current_user.organization_id,
    )

    if not enrollment:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Enrollment not found"
        )

    # Check permission: members can view their own; officers need
    # training.view_all or training.manage (managing a member's progress
    # implies viewing it). Use the shared helper so wildcard grants
    # (e.g. "training.*") are honored, matching the rest of this module.
    if enrollment.user_id != current_user.id:
        perms = _collect_user_permissions(current_user)
        if not (
            permission_matches("training.view_all", perms)
            or permission_matches("training.manage", perms)
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized to view this enrollment",
            )

    # If the recert deadline has passed, roll the enrollment into a fresh cycle
    # before reporting progress so the view reflects the reset immediately (the
    # scheduled sweep handles members whose progress no one is watching). Runs
    # only after the permission check so an unauthorized caller can never trigger
    # a write. On a reset, re-load the enrollment so its eager-loaded phase and
    # requirement rows reflect the new cycle rather than the pre-reset state.
    # An enrollment past its completion deadline expires the same way, so the
    # page reports the state it is actually in rather than showing "42 days
    # overdue" against a status that still says active.
    # One department-local date for the reset, the expiry and the days-left
    # figures below, so the page cannot report a deadline it just expired on.
    org_tz = await resolve_scheduling_timezone(db, current_user.organization_id)
    today = today_in(org_tz)
    if await service.auto_reset_if_due(
        enrollment, today=today
    ) or await service.auto_expire_if_overdue(enrollment, today=today):
        refreshed = await service.get_enrollment_by_id(
            enrollment_id=enrollment_id,
            organization_id=current_user.organization_id,
        )
        if refreshed is not None:
            enrollment = refreshed

    # A linked department requirement reads the member's compliance result
    # rather than a tally started at enrollment (W26-1). Brought up to date
    # here, after the permission check, so the page, the percentage and the
    # phase all show what the compliance screens show today.
    if await service.refresh_linked_progress([enrollment]):
        refreshed = await service.get_enrollment_by_id(
            enrollment_id=enrollment_id,
            organization_id=current_user.organization_id,
        )
        if refreshed is not None:
            enrollment = refreshed
    await service.mark_linked_rows(
        enrollment.program_id, list(enrollment.requirement_progress)
    )
    # Per-requirement due dates and the program's own description, decided on
    # the department's calendar so the page never re-derives them.
    await annotate_progress_rows(
        db, enrollment, enrollment.requirement_progress, org_tz, today
    )

    # Calculate time remaining
    time_remaining_days = None
    is_behind_schedule = False
    if enrollment.target_completion_date:
        days_remaining = (enrollment.target_completion_date - today).days
        time_remaining_days = days_remaining

        # Simple heuristic: behind schedule if less than 50% time and less than 50% progress.
        # Measure from the current cycle start (cycle_started_at), not the original
        # enrollment, so a fresh recert cycle isn't instantly flagged "behind".
        cycle_start = local_date(
            enrollment.cycle_started_at or enrollment.enrolled_at, org_tz
        )
        is_behind_schedule = _is_behind_schedule(
            today=today,
            cycle_start=cycle_start,
            target_completion_date=enrollment.target_completion_date,
            progress_percentage=enrollment.progress_percentage,
        )

    # The next three percentage milestones still ahead, as before items
    # existed; the full picture, items included, is ``milestones`` below.
    all_milestones = await program_milestones.load_milestones(
        db, str(enrollment.program_id)
    )
    next_milestones = await _milestone_payloads(
        db,
        current_user,
        [
            m
            for m in all_milestones
            if m.completion_percentage_threshold is not None
            and m.completion_percentage_threshold
            > (enrollment.progress_percentage or 0.0)
        ][:3],
    )
    milestone_standings = await program_milestones.member_standings(db, enrollment)

    # Count requirements the same way the percentage does, so the two never
    # disagree in the UI ("3/5 complete · 100%"): only *required* items count
    # toward the total, and every satisfied state — completed, officer-verified,
    # or waived — counts as done, not just the literal "completed" status.
    required_ids = set(
        await service.get_required_requirement_ids(program_id=enrollment.program_id)
    )
    done_statuses = {"completed", "verified", "waived"}
    tracked = {
        str(rp.requirement_id): rp
        for rp in enrollment.requirement_progress
        if str(rp.requirement_id) in required_ids
    }
    completed_requirements = sum(
        1
        for rp in tracked.values()
        if str(getattr(rp.status, "value", rp.status)) in done_statuses
    )

    # SEC: an officer's notes on a member are not for whoever uses the screen next.
    can_view_officer_data = (
        can_view_officer_training_data(current_user) and not at_station
    )
    visible_progress = (
        enrollment.requirement_progress
        if can_view_officer_data
        else [
            _member_progress(progress) for progress in enrollment.requirement_progress
        ]
    )

    return MemberProgramProgress(
        enrollment=(
            enrollment if can_view_officer_data else _member_enrollment(enrollment)
        ),
        program=enrollment.program,
        current_phase=enrollment.current_phase,
        requirement_progress=visible_progress,
        completed_requirements=completed_requirements,
        total_requirements=len(tracked),
        next_milestones=next_milestones,
        milestones=milestone_standings,
        time_remaining_days=time_remaining_days,
        is_behind_schedule=is_behind_schedule,
        locked_requirements=await service.prerequisite_locks(
            enrollment.id, enrollment.program_id
        ),
        # The same empty required set the rollup refuses to complete on.
        no_active_requirements=not required_ids,
        phases_without_active_requirements=(
            await service.phases_without_active_requirements(enrollment.program_id)
        ),
    )


@router.get(
    "/programs/{program_id}/enrollments",
    response_model=list[ProgramEnrollmentWithUserResponse],
)
async def get_program_enrollments(
    program_id: UUID,
    status: str | None = Query(None, description="Filter by enrollment status"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("training.view_all", "training.manage")
    ),
    at_station: AtStation = False,
):
    """
    List members enrolled in a program, each with their name and progress.

    Powers the program detail view's Enrollments tab.

    **Authentication required**
    **Requires permission: training.view_all or training.manage**
    """
    service = TrainingProgramService(db)

    rows = await service.get_program_enrollments(
        program_id=program_id,
        organization_id=current_user.organization_id,
        status=status,
    )
    if await service.refresh_linked_progress([enrollment for enrollment, _ in rows]):
        rows = await service.get_program_enrollments(
            program_id=program_id,
            organization_id=current_user.organization_id,
            status=status,
        )

    return [
        ProgramEnrollmentWithUserResponse(
            **(
                _member_enrollment(enrollment)
                if at_station
                else ProgramEnrollmentResponse.model_validate(enrollment)
            ).model_dump(),
            user_name=user.display_name,
            user_email=None if at_station else user.email,
        )
        for enrollment, user in rows
    ]


@router.post(
    "/enrollments/{enrollment_id}/advance-phase",
    response_model=ProgramEnrollmentResponse,
)
async def advance_enrollment_phase(
    enrollment_id: UUID,
    force: bool = Query(
        False, description="Advance even if the current phase is incomplete"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Advance a member to the next phase of a phased training program.

    By default the current phase's required requirements must be complete;
    pass ``force=true`` to override.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)

    enrollment, error = await service.advance_enrollment_phase(
        enrollment_id=enrollment_id,
        organization_id=current_user.organization_id,
        advanced_by=current_user.id,
        force=force,
    )

    if error or enrollment is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="training_enrollment_phase_advanced",
        event_category="training",
        severity="info",
        event_data={
            "enrollment_id": str(enrollment_id),
            "new_phase_id": str(enrollment.current_phase_id),
            "forced": force,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return enrollment


# ==================== Requirement Progress Endpoints ====================


@router.patch("/progress/{progress_id}", response_model=RequirementProgressResponse)
async def update_requirement_progress(
    progress_id: UUID,
    updates: RequirementProgressUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Update progress on a specific requirement

    Users can update their own progress, training officers can verify and adjust.

    **Authentication required**
    """
    service = TrainingProgramService(db)

    # Training officers (training.manage) may update and verify any member's
    # progress; everyone else may only update their own. The service enforces
    # the ownership rule given acting_user_id + can_manage.
    perms = _collect_user_permissions(current_user)
    can_manage = permission_matches("training.manage", perms)
    verified_by = current_user.id if can_manage else None

    progress, error = await service.update_requirement_progress(
        progress_id=progress_id,
        organization_id=current_user.organization_id,
        updates=updates,
        verified_by=verified_by,
        acting_user_id=current_user.id,
        can_manage=can_manage,
    )

    if error:
        if "not authorized" in error:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=error)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=error)

    if can_manage:
        return progress
    return _member_progress(progress)


@router.post(
    "/progress/{progress_id}/reset", response_model=RequirementProgressResponse
)
async def reset_requirement_progress(
    progress_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Reset a member's progress on one requirement to not-started (start a new
    recert cycle for that item). Officer action.

    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)
    progress, error = await service.reset_requirement_progress(
        progress_id=progress_id,
        organization_id=current_user.organization_id,
    )
    if error or progress is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="training_requirement_progress_reset",
        event_category="training",
        severity="info",
        event_data={
            "progress_id": str(progress_id),
            "enrollment_id": str(progress.enrollment_id),
            "action": "requirement_progress_reset",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return progress


@router.post(
    "/enrollments/{enrollment_id}/reset", response_model=ProgramEnrollmentResponse
)
async def reset_enrollment_progress(
    enrollment_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Start a fresh cycle for a member's whole enrollment — resets every
    requirement's progress and returns them to the first phase. Officer action
    for when a recert period rolls over.

    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)
    enrollment, error = await service.reset_enrollment_progress(
        enrollment_id=enrollment_id,
        organization_id=current_user.organization_id,
    )
    if error or enrollment is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="training_enrollment_progress_reset",
        event_category="training",
        severity="info",
        event_data={
            "enrollment_id": str(enrollment_id),
            "target_user_id": str(enrollment.user_id),
            "action": "enrollment_cycle_reset",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return enrollment


@router.post(
    "/enrollments/{enrollment_id}/reopen", response_model=ProgramEnrollmentResponse
)
async def reopen_enrollment(
    enrollment_id: UUID,
    payload: ProgramEnrollmentReopen | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Put an expired enrollment back to active, optionally on a new deadline.

    An officer granting an extension to a member who ran out of time. The
    member's completed requirements are untouched.

    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)
    enrollment, error = await service.reopen_enrollment(
        enrollment_id=enrollment_id,
        organization_id=current_user.organization_id,
        target_completion_date=payload.target_completion_date if payload else None,
    )
    if error == "Enrollment not found":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=error)
    if error or enrollment is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="training_enrollment_reopened",
        event_category="training",
        severity="info",
        event_data={
            "enrollment_id": str(enrollment_id),
            "target_user_id": str(enrollment.user_id),
            "new_deadline": (
                str(enrollment.target_completion_date)
                if enrollment.target_completion_date
                else None
            ),
            "action": "enrollment_reopened",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return enrollment


@router.post(
    "/enrollments/{enrollment_id}/complete", response_model=ProgramEnrollmentResponse
)
async def complete_enrollment(
    enrollment_id: UUID,
    payload: ProgramEnrollmentComplete,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Mark a member's whole pipeline enrollment complete by hand, with a reason.

    For an active or on-hold enrollment, finished or not — including a
    pipeline whose required items are all inactive, which never completes on
    its own. The member is completed now, through the same path as an
    automatic completion (completion notice, EVOC operator handling); required
    items they had not met stay unmet on record. Audited with the reason and
    the unmet count.

    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)
    enrollment, error, unmet = await service.complete_enrollment_manually(
        enrollment_id=enrollment_id,
        organization_id=current_user.organization_id,
        reason=payload.reason,
        completed_by=current_user.id,
    )
    if error == "Enrollment not found":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=error)
    if error or enrollment is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="training_enrollment_completed_manually",
        event_category="training",
        severity="warning",
        event_data={
            "enrollment_id": str(enrollment_id),
            "target_user_id": str(enrollment.user_id),
            "program_id": str(enrollment.program_id),
            "program_name": enrollment.program.name if enrollment.program else None,
            "reason": payload.reason,
            "unmet_required_count": unmet,
            "action": "enrollment_completed_manually",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return enrollment


@router.post(
    "/enrollments/{enrollment_id}/withdraw",
    response_model=ProgramEnrollmentResponse,
)
async def withdraw_enrollment(
    enrollment_id: UUID,
    payload: ProgramEnrollmentWithdraw | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Withdraw from a program enrollment. A member can withdraw their own
    enrollment (e.g. they've stepped down from a certification level they no
    longer need to maintain); officers with training.manage can withdraw anyone.
    Soft — the record is kept for history but drops off the active dashboard.

    **Authentication required** (own enrollment, or `training.manage`)
    """
    service = TrainingProgramService(db)
    perms = _collect_user_permissions(current_user)
    can_manage = permission_matches("training.manage", perms)

    enrollment, error = await service.withdraw_enrollment(
        enrollment_id=enrollment_id,
        organization_id=current_user.organization_id,
        acting_user_id=current_user.id,
        can_manage=can_manage,
        reason=payload.reason if payload else None,
    )
    if error == "Enrollment not found":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=error)
    if error or enrollment is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="training_enrollment_withdrawn",
        event_category="training",
        severity="info",
        event_data={
            "enrollment_id": str(enrollment_id),
            "target_user_id": str(enrollment.user_id),
            "self_withdrawal": str(enrollment.user_id) == str(current_user.id),
            "action": "enrollment_withdrawn",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return enrollment


@router.post("/apply-training-record")
async def apply_training_record(
    payload: ApplyTrainingRecordRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Apply an existing (approved) training record toward a specific pipeline
    requirement for the member — an officer sign-off, e.g. crediting a make-up
    session that had no scheduled training date. Advances the requirement through
    the real updater (percentage, auto-completion, rollup, phase advancement).

    **Requires permission: training.manage**
    """
    from sqlalchemy import select

    from app.models.training import TrainingRecord

    record_result = await db.execute(
        select(TrainingRecord).where(
            TrainingRecord.id == str(payload.record_id),
            TrainingRecord.organization_id == str(current_user.organization_id),
        )
    )
    record = record_result.scalar_one_or_none()
    if not record:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Training record not found"
        )

    service = TrainingProgramService(db)
    applied, error = await service.apply_training_to_requirement(
        user_id=record.user_id,
        organization_id=current_user.organization_id,
        program_id=payload.program_id,
        requirement_id=payload.requirement_id,
        hours=float(record.hours_completed or 0),
        verified_by=current_user.id,
        source_id=str(payload.record_id),
        completed_on=record.completion_date,
    )
    if not applied:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=error)

    await log_audit_event(
        db=db,
        event_type="training_record_applied_to_requirement",
        event_category="training",
        severity="info",
        event_data={
            "record_id": str(payload.record_id),
            "target_user_id": str(record.user_id),
            "program_id": str(payload.program_id),
            "requirement_id": str(payload.requirement_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return {"applied": True}


@router.post("/recert/run-due")
async def run_due_recert_resets(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Reset every enrollment in the organization whose stored recert deadline has
    passed, starting each a fresh certification cycle. Meant to be called by a
    scheduled sweep (e.g. a daily job), but also usable on demand so a
    coordinator can trigger due resets immediately.

    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)
    count, error = await service.run_due_recert_resets(
        organization_id=current_user.organization_id,
    )
    if error:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=error
        )

    # Only record the sweep when it actually reset something, to avoid flooding
    # the audit log with no-op entries from a frequent scheduled run.
    if count:
        await log_audit_event(
            db=db,
            event_type="training_recert_sweep_run",
            event_category="training",
            severity="info",
            event_data={"reset_count": count, "action": "recert_sweep"},
            user_id=str(current_user.id),
            username=current_user.username,
        )

    return {"reset_count": count}


# ==================== Program Duplication Endpoints ====================


@router.post(
    "/programs/{program_id}/duplicate",
    response_model=TrainingProgramResponse,
    status_code=status.HTTP_201_CREATED,
)
async def duplicate_program(
    program_id: UUID,
    new_name: str = Query(..., description="Name for the duplicated program"),
    increment_version: bool = Query(True, description="Increment version number"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Duplicate a program (template or regular) with all phases, requirements, and milestones

    Creates an independent copy of the program with a new name and optional version increment.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)

    new_program, error = await service.duplicate_program(
        source_program_id=program_id,
        new_name=new_name,
        organization_id=current_user.organization_id,
        created_by=current_user.id,
        increment_version=increment_version,
    )

    if error or new_program is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="training_program_created",
        event_category="training",
        severity="info",
        event_data={
            "program_id": str(new_program.id),
            "program_name": new_program.name,
            "source_program_id": str(program_id),
            "action": "duplicated",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return new_program


# ==================== Export / Import Endpoints ====================


@router.get("/programs/{program_id}/export")
async def export_program(
    program_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Export a training program as portable JSON.

    The export includes all phases, milestones, and the full definition
    of each referenced requirement so the file can be imported by
    another department.

    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)
    try:
        data = await service.export_program_to_json(
            program_id, current_user.organization_id
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    return data


@router.post("/programs/import")
async def import_program(
    payload: dict,
    dry_run: bool = Query(
        False,
        description="Validate the file and report what it would create, "
        "without creating anything",
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Import a training program from a portable JSON export.

    Creates the program, all phases, milestones, and any requirements
    that don't already exist (matched by name + source). Requirements
    that already exist in the department are reused.

    With ``dry_run=true`` nothing is created: the response carries the
    summary the officer confirms before importing for real.

    **Requires permission: training.manage**
    """
    if "program" not in payload:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invalid import format — missing 'program' key",
        )

    service = TrainingProgramService(db)
    try:
        result = await service.import_program_from_json(
            payload,
            current_user.organization_id,
            current_user.id,
            dry_run=dry_run,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    program = result.program
    if program is None:
        return {"success": True, "dry_run": True, "summary": result.summary}

    await log_audit_event(
        db,
        event_type="training.program.imported",
        event_category="training",
        severity="info",
        event_data={
            "program_id": str(program.id),
            "program_name": program.name,
            "action": "imported",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return {
        "success": True,
        "dry_run": False,
        "program_id": str(program.id),
        "program_name": program.name,
        "summary": result.summary,
        "message": f"Program '{program.name}' imported successfully",
    }


# ==================== Bulk Enrollment Endpoints ====================


class BulkEnrollmentRequest(BaseModel):
    """Request schema for bulk enrollment"""

    user_ids: list[UUID] = Field(
        ..., min_length=1, description="List of user IDs to enroll"
    )
    target_completion_date: date | None = None


class BulkEnrollmentResponse(BaseModel):
    """Response schema for bulk enrollment"""

    success_count: int
    enrolled_users: list[UUID]
    errors: list[str]


@router.post(
    "/programs/{program_id}/bulk-enroll", response_model=BulkEnrollmentResponse
)
async def bulk_enroll_members(
    program_id: UUID,
    enrollment_request: BulkEnrollmentRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Enroll multiple members in a program at once

    Validates prerequisites and concurrent enrollment restrictions before enrolling.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)

    enrollments, errors = await service.bulk_enroll_members(
        program_id=program_id,
        user_ids=enrollment_request.user_ids,
        organization_id=current_user.organization_id,
        target_completion_date=enrollment_request.target_completion_date,
        enrolled_by=current_user.id,
    )

    if enrollments:
        await log_audit_event(
            db=db,
            event_type="training_enrollment_created",
            event_category="training",
            severity="info",
            event_data={
                "program_id": str(program_id),
                "enrolled_user_ids": [str(e.user_id) for e in enrollments],
                "action": "bulk_enrolled",
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

    return BulkEnrollmentResponse(
        success_count=len(enrollments),
        enrolled_users=[e.user_id for e in enrollments],
        errors=errors,
    )


@router.get(
    "/programs/{program_id}/eligibility",
    response_model=list[MemberEligibilityResponse],
)
async def get_enrollment_eligibility(
    program_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    List every member with whether they can be enrolled in this program right
    now (eligible / already enrolled / missing prerequisite / concurrent-block),
    so the enroll picker can show eligibility up front. Eligible members sort
    first.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = TrainingProgramService(db)

    eligibility = await service.get_enrollment_eligibility(
        program_id=program_id,
        organization_id=current_user.organization_id,
    )
    if eligibility is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Training program not found",
        )

    return eligibility
