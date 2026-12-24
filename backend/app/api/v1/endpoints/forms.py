"""
Forms API Endpoints

Endpoints for custom forms including form definitions, fields,
submissions, integrations, member lookup, and reporting.
"""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    PaginationParams,
    get_current_user,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.permissions import SENSITIVE_ANSWERS_VIEW
from app.models.forms import FormCategory, FormStatus, FormSubmission
from app.models.membership_pipeline import RecruitmentPauseMode
from app.models.user import User
from app.schemas.forms import (  # Form schemas; Field schemas; Submission schemas; Integration schemas; Member lookup; Summary
    FormCreate,
    FormDetailResponse,
    FormFieldCreate,
    FormFieldResponse,
    FormFieldUpdate,
    FormIntegrationCreate,
    FormIntegrationResponse,
    FormIntegrationUpdate,
    FormPublishWarnings,
    FormResponse,
    FormsListResponse,
    FormsSummary,
    FormSubmissionCreate,
    FormSubmissionResponse,
    FormUpdate,
    MemberLookupResponse,
    SubmissionsListResponse,
)
from app.services import form_files
from app.services.forms_service import FormsService
from app.services.module_documents import serve_document
from app.services.recruitment_pause_service import (
    RecruitmentPauseService,
    pause_message,
)
from app.utils.contact_visibility import load_contact_policy
from app.utils.download_names import original_stem

router = APIRouter()


async def _present_submissions(
    db: AsyncSession,
    service: FormsService,
    current_user: User,
    form_id: UUID | str,
    submissions: list[FormSubmission],
    reveal: bool,
) -> list[FormSubmissionResponse]:
    """Build submission responses with sensitive answers revealed or withheld.

    Every submission response goes through here, so a sensitive answer reaches
    a client only when *reveal* is set — which callers derive from
    ``sensitive_answers.view`` — and each reveal is audited.

    Members are named here too: a signed-in submitter and a Member Lookup
    answer are both stored as ids. Only answers in the response are named, so
    a withheld one stays withheld.
    """
    sensitive_ids = await service.sensitive_field_ids(form_id)
    responses: list[FormSubmissionResponse] = []
    revealed: list[str] = []
    for submission in submissions:
        plain, sensitive = FormsService.partition_answers(submission, sensitive_ids)
        resp = FormSubmissionResponse.model_validate(submission)
        resp.data = plain
        if sensitive:
            if reveal:
                resp.sensitive_answers = sensitive
                revealed.append(str(submission.id))
            else:
                resp.sensitive_withheld = True
        responses.append(resp)

    lookup_ids = await service.member_lookup_field_ids(form_id)
    answered: list[set[str]] = [
        {
            str(value)
            for answers in (resp.data, resp.sensitive_answers or {})
            for field_id, value in answers.items()
            if field_id in lookup_ids and value
        }
        for resp in responses
    ]
    # `submitter_name` is stored only for a public submission, where the
    # visitor types it.
    unnamed = {
        str(r.submitted_by)
        for r in responses
        if r.submitted_by and not r.submitter_name
    }
    names = await service.member_names(
        current_user.organization_id, unnamed.union(*answered)
    )
    for resp, member_ids in zip(responses, answered):
        if resp.submitted_by and not resp.submitter_name:
            resp.submitter_name = names.get(str(resp.submitted_by))
        resp.member_names = {m: names[m] for m in member_ids if m in names}

    if revealed:
        await log_audit_event(
            db=db,
            event_type="form_sensitive_answers_viewed",
            event_category="forms",
            severity="info",
            event_data={"form_id": str(form_id), "submission_ids": revealed},
            user_id=str(current_user.id),
            username=current_user.username,
        )
    return responses


# ============================================
# Form Endpoints
# ============================================


@router.get("", response_model=FormsListResponse)
async def list_forms(
    status: str | None = None,
    category: str | None = None,
    search: str | None = None,
    is_template: bool | None = None,
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.view")),
):
    """
    List all forms for the organization

    **Authentication required**
    **Requires permission: forms.view**
    """
    service = FormsService(db)

    status_enum = None
    if status:
        try:
            status_enum = FormStatus(status)
        except ValueError:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid status: {status}",
            )

    category_enum = None
    if category:
        try:
            category_enum = FormCategory(category.lower())
        except ValueError:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid category: {category}",
            )

    forms, total = await service.get_forms(
        organization_id=current_user.organization_id,
        status=status_enum,
        category=category_enum,
        search=search,
        is_template=is_template,
        skip=pagination.skip,
        limit=pagination.limit,
    )

    # Enrich with counts
    submission_counts = await service.get_submission_counts(
        [form.id for form in forms], current_user.organization_id
    )
    form_responses = []
    for form in forms:
        resp = FormResponse.model_validate(form)
        resp.field_count = len(form.fields) if form.fields else 0
        resp.submission_count = submission_counts.get(str(form.id), 0)
        form_responses.append(resp)

    return FormsListResponse(
        forms=form_responses,
        total=total,
        skip=pagination.skip,
        limit=pagination.limit,
    )


@router.post("", response_model=FormDetailResponse, status_code=status.HTTP_201_CREATED)
async def create_form(
    form_data: FormCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    Create a new form

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    new_form, error = await service.create_form(
        organization_id=current_user.organization_id,
        form_data=form_data.model_dump(exclude_unset=True),
        created_by=current_user.id,
    )

    if error or new_form is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="form_created",
        event_category="forms",
        severity="info",
        event_data={
            "form_id": str(new_form.id),
            "form_title": new_form.name,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return new_form


@router.get("/summary", response_model=FormsSummary)
async def get_forms_summary(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.view")),
):
    """
    Get forms summary statistics

    **Authentication required**
    **Requires permission: forms.view**
    """
    service = FormsService(db)
    summary = await service.get_summary(
        organization_id=current_user.organization_id,
    )
    return summary


@router.get("/member-lookup", response_model=MemberLookupResponse)
async def member_lookup(
    q: str = Query(..., min_length=1, max_length=100, description="Search query"),
    limit: int = Query(20, ge=1, le=50),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Search members for member_lookup form fields

    **Authentication required**
    Returns matching members by name, badge number, or email.
    """
    # Any signed-in member can search here (the field appears inside prospect
    # applications and event requests), so the email column answers to the
    # same policy as the directory: the department's ceiling and the member's
    # own choice, with members-managers exempt from the latter.
    policy = await load_contact_policy(
        db,
        current_user.organization_id,
        is_manager=user_has_permission(current_user, "members.manage"),
    )
    service = FormsService(db)
    members = await service.search_members(
        organization_id=current_user.organization_id,
        query=q,
        limit=limit,
        contact_policy=policy,
    )
    return MemberLookupResponse(members=members, total=len(members))


@router.get("/{form_id}", response_model=FormDetailResponse)
async def get_form(
    form_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.view")),
):
    """
    Get a specific form by ID with all fields

    **Authentication required**
    **Requires permission: forms.view**
    """
    service = FormsService(db)
    form = await service.get_form_by_id(
        form_id=form_id,
        organization_id=current_user.organization_id,
    )

    if not form:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Form not found",
        )

    return form


@router.patch("/{form_id}", response_model=FormDetailResponse)
async def update_form(
    form_id: UUID,
    update_data: FormUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    Update a form

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    updated_form, error = await service.update_form(
        form_id=form_id,
        organization_id=current_user.organization_id,
        update_data=update_data.model_dump(exclude_unset=True),
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error,
        )

    await log_audit_event(
        db=db,
        event_type="form_updated",
        event_category="forms",
        severity="info",
        event_data={
            "form_id": str(form_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return updated_form


@router.delete("/{form_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_form(
    form_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    Delete a form and its fields

    A form that members have already submitted is archived instead, so its
    submissions are kept; only a form with no submissions is deleted.

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    outcome, error = await service.delete_form(
        form_id=form_id,
        organization_id=current_user.organization_id,
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error,
        )

    archived = outcome == "archived"
    await log_audit_event(
        db=db,
        event_type="form_archived" if archived else "form_deleted",
        event_category="forms",
        severity="info",
        event_data={
            "form_id": str(form_id),
            "action": "archived_in_place_of_delete" if archived else "deleted",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.get("/{form_id}/publish-warnings", response_model=FormPublishWarnings)
async def get_form_publish_warnings(
    form_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    What publishing this form will not do, read before the publish confirmation.

    Today: a public form that files event requests while public event requests
    are turned off in Events settings — it would accept submissions and file no
    requests. Read here rather than on the Forms screen because the events
    settings endpoint needs ``events.manage``, which a forms manager may lack.

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    warnings = await service.get_publish_warnings(
        form_id=form_id, organization_id=current_user.organization_id
    )
    if warnings is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Form not found"
        )
    return FormPublishWarnings(warnings=warnings)


@router.post("/{form_id}/publish", response_model=FormDetailResponse)
async def publish_form(
    form_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    Publish a form (make it available for submissions)

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    form, error = await service.publish_form(
        form_id=form_id,
        organization_id=current_user.organization_id,
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error,
        )

    await log_audit_event(
        db=db,
        event_type="form_published",
        event_category="forms",
        severity="info",
        event_data={
            "form_id": str(form_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return form


@router.post("/{form_id}/archive", response_model=FormDetailResponse)
async def archive_form(
    form_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    Archive a form

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    form, error = await service.archive_form(
        form_id=form_id,
        organization_id=current_user.organization_id,
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error,
        )

    await log_audit_event(
        db=db,
        event_type="form_archived",
        event_category="forms",
        severity="info",
        event_data={
            "form_id": str(form_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return form


# ============================================
# Field Endpoints
# ============================================


@router.post(
    "/{form_id}/fields",
    response_model=FormFieldResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_field(
    form_id: UUID,
    field_data: FormFieldCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    Add a field to a form

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    field, error = await service.add_field(
        form_id=form_id,
        organization_id=current_user.organization_id,
        field_data=field_data.model_dump(exclude_unset=True),
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error,
        )

    return field


@router.patch("/{form_id}/fields/{field_id}", response_model=FormFieldResponse)
async def update_field(
    form_id: UUID,
    field_id: UUID,
    update_data: FormFieldUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    Update a form field

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    field, error = await service.update_field(
        field_id=field_id,
        form_id=form_id,
        organization_id=current_user.organization_id,
        update_data=update_data.model_dump(exclude_unset=True),
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error,
        )

    return field


@router.delete("/{form_id}/fields/{field_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_field(
    form_id: UUID,
    field_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    Delete a form field

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    success, error = await service.delete_field(
        field_id=field_id,
        form_id=form_id,
        organization_id=current_user.organization_id,
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error,
        )


@router.post("/{form_id}/fields/reorder", status_code=status.HTTP_200_OK)
async def reorder_fields(
    form_id: UUID,
    field_order: list[str],
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    Reorder fields in a form

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    success, error = await service.reorder_fields(
        form_id=form_id,
        organization_id=current_user.organization_id,
        field_order=field_order,
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error,
        )

    return {"message": "Fields reordered successfully"}


# ============================================
# Integration Endpoints
# ============================================


@router.post(
    "/{form_id}/integrations",
    response_model=FormIntegrationResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_integration(
    form_id: UUID,
    integration_data: FormIntegrationCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    Add a cross-module integration to a form

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    integration, error = await service.add_integration(
        form_id=form_id,
        organization_id=current_user.organization_id,
        integration_data=integration_data.model_dump(exclude_unset=True),
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error,
        )

    return integration


@router.patch(
    "/{form_id}/integrations/{integration_id}", response_model=FormIntegrationResponse
)
async def update_integration(
    form_id: UUID,
    integration_id: UUID,
    update_data: FormIntegrationUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    Update a form integration

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    integration, error = await service.update_integration(
        integration_id=integration_id,
        form_id=form_id,
        organization_id=current_user.organization_id,
        update_data=update_data.model_dump(exclude_unset=True),
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error,
        )

    return integration


@router.delete(
    "/{form_id}/integrations/{integration_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_integration(
    form_id: UUID,
    integration_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    Delete a form integration

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    success, error = await service.delete_integration(
        integration_id=integration_id,
        form_id=form_id,
        organization_id=current_user.organization_id,
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error,
        )


# ============================================
# Submission Endpoints
# ============================================


@router.post(
    "/{form_id}/submit",
    response_model=FormSubmissionResponse,
    status_code=status.HTTP_201_CREATED,
)
async def submit_form(
    form_id: UUID,
    submission: FormSubmissionCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Submit a form

    **Authentication required**
    Any authenticated user can submit a form. A membership application is
    refused with 409 while its pipeline is closed to applications.
    """
    service = FormsService(db)
    # The same refusal as the public link's, before anything is stored.
    form = await service.get_form_by_id(form_id, current_user.organization_id)
    paused = (
        await RecruitmentPauseService(db).pause_for_form(form)
        if form is not None and form.status == FormStatus.PUBLISHED
        else None
    )
    if (
        paused is not None
        and paused.recruitment_pause_mode == RecruitmentPauseMode.CLOSED.value
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=pause_message(paused)
        )
    result, error = await service.submit_form(
        form_id=form_id,
        organization_id=current_user.organization_id,
        data=submission.data,
        submitted_by=current_user.id,
    )

    if error or result is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="form_submission_received",
        event_category="forms",
        severity="info",
        event_data={
            "form_id": str(form_id),
            "submission_id": str(result.id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    # The submitter is not shown their own sensitive answers back: the
    # response is the same shape any viewer gets, and they already have them.
    (response,) = await _present_submissions(
        db, service, current_user, result.form_id, [result], reveal=False
    )
    return response


@router.get("/{form_id}/submissions", response_model=SubmissionsListResponse)
async def list_submissions(
    form_id: UUID,
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    List submissions for a form

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    submissions, total = await service.get_submissions(
        form_id=form_id,
        organization_id=current_user.organization_id,
        skip=pagination.skip,
        limit=pagination.limit,
    )

    enriched = await _present_submissions(
        db,
        service,
        current_user,
        form_id,
        submissions,
        reveal=user_has_permission(current_user, SENSITIVE_ANSWERS_VIEW.name),
    )

    return SubmissionsListResponse(
        submissions=enriched,
        total=total,
        skip=pagination.skip,
        limit=pagination.limit,
    )


@router.get(
    "/{form_id}/submissions/{submission_id}", response_model=FormSubmissionResponse
)
async def get_submission(
    form_id: UUID,
    submission_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    Get a specific submission

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    submission = await service.get_submission_by_id(
        submission_id=submission_id,
        organization_id=current_user.organization_id,
        form_id=form_id,
    )

    if not submission:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Submission not found",
        )

    (response,) = await _present_submissions(
        db,
        service,
        current_user,
        submission.form_id,
        [submission],
        reveal=user_has_permission(current_user, SENSITIVE_ANSWERS_VIEW.name),
    )
    return response


@router.get("/{form_id}/submissions/{submission_id}/files/{field_id}")
async def download_submission_file(
    form_id: UUID,
    submission_id: UUID,
    field_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    Download a file or signature given as an answer. A file given for a
    sensitive question also needs ``sensitive_answers.view``, and the
    download is audit-logged.

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    submission = await service.get_submission_by_id(
        submission_id=submission_id,
        organization_id=current_user.organization_id,
        form_id=form_id,
    )
    answer = None
    is_sensitive = False
    if submission is not None:
        answer, is_sensitive = form_files.linked_answer(
            submission,
            str(field_id),
            await service.sensitive_field_ids(form_id),
        )
    if answer is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="File not found"
        )
    if is_sensitive:
        if not user_has_permission(current_user, SENSITIVE_ANSWERS_VIEW.name):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to view sensitive answers",
            )
        await log_audit_event(
            db=db,
            event_type="form_sensitive_answers_viewed",
            event_category="forms",
            severity="info",
            event_data={
                "form_id": str(form_id),
                "submission_ids": [str(submission_id)],
                "field_id": str(field_id),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    # The submission was just authorized, so the link is the authority; the
    # folder's rights are the same two permissions.
    return await serve_document(
        db,
        answer["document_id"],
        current_user,
        name_parts=[original_stem(answer.get("file_name"))],
        fallback="form-answer",
        folder_rights=False,
    )


@router.post(
    "/{form_id}/submissions/{submission_id}/reprocess",
    response_model=FormSubmissionResponse,
)
async def reprocess_submission_integrations(
    form_id: UUID,
    submission_id: UUID,
    override_phase_gate: bool = Query(
        False,
        description=(
            "Register the member for an event their training phase does not "
            "reach yet, which a registration form refuses otherwise"
        ),
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    Re-run integrations for an existing submission

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    submission, error = await service.reprocess_submission_integrations(
        submission_id=submission_id,
        organization_id=current_user.organization_id,
        form_id=form_id,
        override_phase_gate=override_phase_gate,
    )

    if error or submission is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="form_integration_reprocessed",
        event_category="forms",
        severity="info",
        event_data={
            "form_id": str(form_id),
            "submission_id": str(submission_id),
            "override_phase_gate": override_phase_gate,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    (response,) = await _present_submissions(
        db,
        service,
        current_user,
        submission.form_id,
        [submission],
        reveal=user_has_permission(current_user, SENSITIVE_ANSWERS_VIEW.name),
    )
    return response


@router.delete(
    "/{form_id}/submissions/{submission_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_submission(
    form_id: UUID,
    submission_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("forms.manage")),
):
    """
    Delete a submission

    **Authentication required**
    **Requires permission: forms.manage**
    """
    service = FormsService(db)
    success, error = await service.delete_submission(
        submission_id=submission_id,
        organization_id=current_user.organization_id,
        form_id=form_id,
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error,
        )

    # Every other destructive forms action is audited, and a submission can
    # hold sealed sensitive answers; ids only, never the answers.
    await log_audit_event(
        db=db,
        event_type="form_submission_deleted",
        event_category="forms",
        severity="warning",
        event_data={"form_id": str(form_id), "submission_id": str(submission_id)},
        user_id=str(current_user.id),
        username=current_user.username,
    )
