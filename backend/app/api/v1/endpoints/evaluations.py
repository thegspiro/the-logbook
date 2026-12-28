"""
Member performance evaluation endpoints.

Setup:

* ``/templates`` — ``evaluations.configure`` builds the forms and their
  workflows (``/templates/starters`` lists the ready-made ones,
  ``/templates/preview`` and ``/templates/preview-options`` show a form as it
  stands, and ``/templates/preview-pdf`` gives it as a PDF to pass round for
  review). Reading them is also open to ``evaluations.manage``, who needs to
  see which form each member will get when drafting.
* ``/periods`` — ``evaluations.manage`` opens and closes review periods;
  ``evaluations.configure`` may read them. ``/periods/{id}/reassign-options``,
  ``/reassign-preview`` and ``/reassign`` hand one person's open work in a
  period to another (``evaluations.manage``; the last needs a re-verified
  session).
* ``/data-sources`` and ``/builder-options`` — what the builder offers: the
  catalog a data block chooses from, and the department's positions and ranks.
* ``/grades`` — the stateless grade calculation the evaluation screen and the
  builder preview share.

Evaluations:

* ``""`` — evaluations a holder of ``evaluations.conduct`` evaluates, or every
  one for ``evaluations.view_all`` / ``evaluations.manage``; ``POST`` drafts
  one, and ``/draft-options`` lists what the drafting dialog offers.
* ``/export``, ``/grade-spread`` and ``/export-pdfs`` — a period's results as
  CSV, its grades by evaluator, and its signed PDFs as a zip, for
  ``evaluations.view_all`` (the zip also needs a re-verified session).
* ``/bulk-preview`` and ``/bulk`` — ``evaluations.manage`` drafts a whole
  review period at once: a preview of every current member and why any is
  left out, then the drafts for the members the manager kept.
* ``/removed`` — deletion records, for holders of ``evaluations.view_all``,
  ``evaluations.manage`` or ``evaluations.delete``.
* ``/mine``, ``/mine/live-data`` and ``/mine/removed`` — a member's own
  evaluations, their figures for the current period and the records of any
  deleted, on authentication alone: the member is entitled to their own
  record whatever positions the department grants. ``/crew`` lists the
  evaluations of the members the caller supervises today, and ``/attention``
  the counts on the section strip.
* ``/{evaluation_id}`` and its actions — open to anyone with a part in the
  evaluation. The service decides who that is and what each may read and do;
  anyone else is told it does not exist. ``/{evaluation_id}/history`` is the
  member's other finalized reviews, for ``evaluations.view_all``.
  ``/{evaluation_id}/delete`` needs ``evaluations.delete`` and a re-verified
  session; ``/{evaluation_id}/steps/{key}/assignee`` needs
  ``evaluations.manage`` and a re-verified session; ``/{evaluation_id}/amend``
  needs ``evaluations.manage`` and a re-verified session.
"""

from typing import List, Literal, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, Response
from loguru import logger
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    get_current_user,
    require_permission,
    require_stepup,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.security_middleware import get_client_ip
from app.core.utils import ensure_found, handle_service_errors
from app.models.evaluation import EvaluationTemplateKind
from app.models.user import User
from app.schemas.evaluation import (
    AssigneeCandidates,
    AttentionCounts,
    BuilderOptions,
    BulkDraftPreview,
    BulkDraftRequest,
    BulkDraftResponse,
    CalibrationComplete,
    DataSourceResponse,
    DraftOptions,
    EvaluationAmend,
    EvaluationCreate,
    EvaluationDelete,
    EvaluationDeletionRecordResponse,
    EvaluationDetail,
    EvaluationPeriodCreate,
    EvaluationPeriodResponse,
    EvaluationPeriodUpdate,
    EvaluationStarterResponse,
    EvaluationSummary,
    EvaluationTemplateCreate,
    EvaluationTemplateDetail,
    EvaluationTemplateSummary,
    EvaluationTemplateUpdate,
    GradeRequest,
    GradeSpread,
    GradesResponse,
    LiveDataResponse,
    PartWrite,
    PreviewOptions,
    PublishResult,
    ReassignmentHolder,
    ReassignmentPlan,
    ReassignmentRequest,
    ResponseWrite,
    ReviewHistoryEntry,
    SignatureWrite,
    SignResult,
    StepAssignment,
    SubmitResult,
    TemplateDraftWrite,
    TemplatePreviewPdfRequest,
    TemplatePreviewRequest,
    TemplatePreviewResponse,
)
from app.services import file_storage_service as file_storage
from app.services.evaluation_document_service import EvaluationDocumentService
from app.services.evaluation_grading import grade_content
from app.services.evaluation_service import EvaluationService
from app.services.evaluation_template_service import EvaluationTemplateService
from app.utils.csv_export import for_excel

router = APIRouter()


async def _audit(
    db: AsyncSession,
    current_user: User,
    event_type: str,
    event_data: dict,
    severity: str = "info",
) -> None:
    await log_audit_event(
        db=db,
        event_type=event_type,
        event_category="evaluations",
        severity=severity,
        event_data=event_data,
        user_id=str(current_user.id),
        username=current_user.username,
    )


async def _detail(
    service: EvaluationTemplateService, current_user: User, template_id: str
) -> dict:
    return ensure_found(
        await service.template_detail(current_user.organization_id, template_id),
        "Evaluation template",
    )


# ------------------------------------------------------------------ templates


@router.get("/templates", response_model=List[EvaluationTemplateSummary])
async def list_templates(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("evaluations.configure", "evaluations.manage")
    ),
):
    return await EvaluationTemplateService(db).list_templates(
        current_user.organization_id
    )


@router.get("/templates/starters", response_model=List[EvaluationStarterResponse])
async def list_template_starters(
    current_user: User = Depends(require_permission("evaluations.configure")),
):
    """Ready-made forms a new template can start from. Fixed content, the
    same for every department; nothing is read from the database."""
    return EvaluationTemplateService.starters()


@router.get("/templates/preview-options", response_model=PreviewOptions)
async def get_preview_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.configure")),
):
    """Review periods to measure a preview over, and — for a builder who also
    holds ``evaluations.view_all`` — the members whose figures it can show."""
    return await EvaluationService(db).preview_options(
        current_user.organization_id,
        user_has_permission(current_user, "evaluations.view_all"),
    )


@router.post("/templates/preview", response_model=TemplatePreviewResponse)
async def preview_template(
    data: TemplatePreviewRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.configure")),
):
    """The form as it stands in the builder, filled with figures.

    Building a form does not by itself let someone read members' figures
    (owner decision 2026-11-03), so a real member's figures also need
    ``evaluations.view_all``; without it the preview uses sample figures.
    Nothing is stored. A preview of a real member is audited, since it reads
    their records.
    """
    if data.member_id is not None and not user_has_permission(
        current_user, "evaluations.view_all"
    ):
        raise HTTPException(
            status_code=403,
            detail="Previewing with a member's figures needs evaluations.view_all.",
        )
    async with handle_service_errors("Failed to preview the template"):
        preview = await EvaluationService(db).preview_template(
            current_user.organization_id,
            data.definition,
            data.member_id,
            data.period_id,
            data.template_id,
        )
    if data.member_id is not None:
        await _audit(
            db,
            current_user,
            "evaluation_template_previewed",
            {"member_id": data.member_id, "period_id": data.period_id},
        )
    return preview


@router.post("/templates/preview-pdf")
async def preview_template_pdf(
    data: TemplatePreviewPdfRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.configure")),
):
    """The form as it stands in the builder, as the PDF a finalized
    evaluation would produce, every answer blank, for passing round before
    the form is published.

    The rule on whose figures it may carry is ``/templates/preview``'s
    (owner decision 2026-11-26): sample figures, or a real member's for a
    builder who also holds ``evaluations.view_all``. Every page is marked a
    preview and nothing is stored. A PDF of a real member is audited under
    its own event, since the file leaves the Logbook with their figures in it.
    """
    if data.member_id is not None and not user_has_permission(
        current_user, "evaluations.view_all"
    ):
        raise HTTPException(
            status_code=403,
            detail="Previewing with a member's figures needs evaluations.view_all.",
        )
    async with handle_service_errors("Failed to prepare the preview PDF"):
        pdf = await EvaluationDocumentService(db).preview_pdf(
            current_user.organization_id,
            data.definition,
            data.workflow,
            data.member_id,
            data.period_id,
            data.part,
            data.name,
            data.template_id,
        )
    if data.member_id is not None:
        await _audit(
            db,
            current_user,
            "evaluation_template_preview_pdf_downloaded",
            {
                "member_id": data.member_id,
                "period_id": data.period_id,
                "part": data.part,
            },
        )
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={
            "Content-Disposition": 'attachment; filename="evaluation-preview.pdf"',
            "Cache-Control": "no-store",
        },
    )


@router.post("/templates", response_model=EvaluationTemplateDetail, status_code=201)
async def create_template(
    data: EvaluationTemplateCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.configure")),
):
    service = EvaluationTemplateService(db)
    async with handle_service_errors("Failed to create evaluation template"):
        template_id = await service.create_template(
            current_user.organization_id, data, str(current_user.id)
        )
    await _audit(
        db,
        current_user,
        "evaluation_template_created",
        {"template_id": template_id, "kind": data.kind.value, "starter": data.starter},
    )
    return await _detail(service, current_user, template_id)


@router.get("/templates/{template_id}", response_model=EvaluationTemplateDetail)
async def get_template(
    template_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("evaluations.configure", "evaluations.manage")
    ),
):
    return await _detail(EvaluationTemplateService(db), current_user, template_id)


@router.patch("/templates/{template_id}", response_model=EvaluationTemplateDetail)
async def update_template(
    template_id: str,
    data: EvaluationTemplateUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.configure")),
):
    service = EvaluationTemplateService(db)
    updates = data.model_dump(exclude_unset=True)
    async with handle_service_errors("Failed to update evaluation template"):
        ensure_found(
            await service.update_template(
                current_user.organization_id, template_id, updates
            ),
            "Evaluation template",
        )
    await _audit(
        db,
        current_user,
        "evaluation_template_updated",
        {"template_id": template_id, "fields": sorted(updates)},
    )
    return await _detail(service, current_user, template_id)


@router.delete("/templates/{template_id}", status_code=204)
async def delete_template(
    template_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.configure")),
):
    async with handle_service_errors("Failed to delete evaluation template"):
        deleted = await EvaluationTemplateService(db).delete_template(
            current_user.organization_id, template_id
        )
    ensure_found(deleted or None, "Evaluation template")
    await _audit(
        db, current_user, "evaluation_template_deleted", {"template_id": template_id}
    )


@router.put("/templates/{template_id}/draft", response_model=EvaluationTemplateDetail)
async def save_draft(
    template_id: str,
    data: TemplateDraftWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.configure")),
):
    service = EvaluationTemplateService(db)
    async with handle_service_errors("Failed to save the template draft"):
        ensure_found(
            await service.save_draft(
                current_user.organization_id, template_id, data, str(current_user.id)
            ),
            "Evaluation template",
        )
    detail = await _detail(service, current_user, template_id)
    draft = detail["draft"]
    await _audit(
        db,
        current_user,
        "evaluation_template_draft_saved",
        {
            "template_id": template_id,
            "version": draft["version_number"] if draft else None,
        },
    )
    return detail


@router.delete(
    "/templates/{template_id}/draft", response_model=EvaluationTemplateDetail
)
async def discard_draft(
    template_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.configure")),
):
    service = EvaluationTemplateService(db)
    async with handle_service_errors("Failed to discard the template draft"):
        found = await service.discard_draft(current_user.organization_id, template_id)
    ensure_found(found or None, "Evaluation template")
    await _audit(
        db,
        current_user,
        "evaluation_template_draft_discarded",
        {"template_id": template_id},
    )
    return await _detail(service, current_user, template_id)


@router.post("/templates/{template_id}/publish", response_model=PublishResult)
async def publish_template(
    template_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.configure")),
):
    """Freeze the draft as the version new evaluations start on.

    A draft that is not ready answers 200 with ``published: false`` and the
    list of what to finish, so the builder can show every problem at once.
    """
    service = EvaluationTemplateService(db)
    async with handle_service_errors("Failed to publish the template"):
        errors = ensure_found(
            await service.publish(
                current_user.organization_id, template_id, str(current_user.id)
            ),
            "Evaluation template",
        )
    if errors:
        return PublishResult(published=False, errors=errors)
    detail = await _detail(service, current_user, template_id)
    await _audit(
        db,
        current_user,
        "evaluation_template_published",
        {"template_id": template_id, "version": detail["published_version"]},
    )
    return PublishResult(published=True, template=detail)


@router.post("/grades", response_model=Optional[GradesResponse])
async def calculate_grades(
    data: GradeRequest,
    current_user: User = Depends(
        require_permission(
            "evaluations.conduct", "evaluations.manage", "evaluations.configure"
        )
    ),
):
    """Section and overall grades for a form and a set of ratings, so the
    evaluation screen and the builder's preview can show them as ratings
    change, from the same calculation the record and the PDF use.

    Requires ``evaluations.conduct``, ``evaluations.manage`` or
    ``evaluations.configure``: whoever grades an evaluation or builds a form.
    It reads nothing from the database and returns only arithmetic on what
    was sent. ``null`` for a form that is not graded by section.
    """
    return grade_content(data.definition, data.content)


@router.get("/data-sources", response_model=List[DataSourceResponse])
async def list_data_sources(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.configure")),
):
    """The catalog the builder offers, each source marked with why the
    department cannot measure it, if it cannot."""
    return await EvaluationTemplateService(db).data_sources(
        current_user.organization_id
    )


@router.get("/builder-options", response_model=BuilderOptions)
async def get_builder_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.configure")),
):
    """Position and rank names for the builder's pickers.

    Served here rather than from ``/roles`` so building a template does not
    also require ``positions.view``; only ids and names leave, never a
    position's permissions or its members.
    """
    return await EvaluationTemplateService(db).builder_options(
        current_user.organization_id
    )


# -------------------------------------------------------------------- periods


@router.get("/periods", response_model=List[EvaluationPeriodResponse])
async def list_periods(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("evaluations.manage", "evaluations.configure")
    ),
):
    return await EvaluationTemplateService(db).list_periods(
        current_user.organization_id
    )


@router.post("/periods", response_model=EvaluationPeriodResponse, status_code=201)
async def create_period(
    data: EvaluationPeriodCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.manage")),
):
    async with handle_service_errors("Failed to create review period"):
        period = await EvaluationTemplateService(db).create_period(
            current_user.organization_id, data, str(current_user.id)
        )
    await _audit(
        db,
        current_user,
        "evaluation_period_created",
        {
            "period_id": period["id"],
            "start_date": period["start_date"].isoformat(),
            "end_date": period["end_date"].isoformat(),
        },
    )
    return period


@router.patch("/periods/{period_id}", response_model=EvaluationPeriodResponse)
async def update_period(
    period_id: str,
    data: EvaluationPeriodUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.manage")),
):
    updates = data.model_dump(exclude_unset=True)
    async with handle_service_errors("Failed to update review period"):
        period = ensure_found(
            await EvaluationTemplateService(db).update_period(
                current_user.organization_id, period_id, updates
            ),
            "Review period",
        )
    await _audit(
        db,
        current_user,
        "evaluation_period_updated",
        {"period_id": period_id, "fields": sorted(updates)},
    )
    return period


@router.delete("/periods/{period_id}", status_code=204)
async def delete_period(
    period_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.manage")),
):
    async with handle_service_errors("Failed to delete review period"):
        deleted = await EvaluationTemplateService(db).delete_period(
            current_user.organization_id, period_id
        )
    ensure_found(deleted or None, "Review period")
    await _audit(
        db, current_user, "evaluation_period_deleted", {"period_id": period_id}
    )


@router.get(
    "/periods/{period_id}/reassign-options",
    response_model=List[ReassignmentHolder],
)
async def list_reassignment_holders(
    period_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.manage")),
):
    """Everyone holding open work in the period that a reassignment moves --
    an evaluator who has not submitted, or a name on an approval or
    calibration step not yet done -- with how many evaluations each.

    **Permissions required:** evaluations.manage
    """
    return ensure_found(
        await EvaluationService(db).reassignment_options(
            current_user.organization_id, period_id
        ),
        "Review period",
    )


@router.get("/periods/{period_id}/reassign-preview", response_model=ReassignmentPlan)
async def preview_reassignment(
    period_id: str,
    from_user_id: str = Query(min_length=1, max_length=36),
    to_user_id: str = Query(min_length=1, max_length=36),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.manage")),
):
    """What handing one person's open work in the period to another would
    move, and what it would skip and why. Changes nothing.

    **Permissions required:** evaluations.manage
    """
    async with handle_service_errors("Failed to preview the reassignment"):
        plan = await EvaluationService(db).reassignment_plan(
            current_user.organization_id,
            period_id,
            from_user_id,
            to_user_id,
            current_user.id,
        )
    return ensure_found(plan, "Review period")


@router.post("/periods/{period_id}/reassign", response_model=ReassignmentPlan)
async def reassign_period_work(
    period_id: str,
    data: ReassignmentRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.manage")),
    _stepup: User = Depends(require_stepup),
):
    """Hand one person's open work in the period to another: evaluations
    they have not yet submitted as evaluator (their draft stays for the new
    evaluator), and approval and calibration steps naming them. An
    evaluation the new person may not take over is skipped with the reason.

    Choosing who writes and signs personnel records needs a recently
    re-verified session, as assigning one step does. Each evaluation moved
    is audited at ``warning`` with both people. ``from_user_id`` may be
    ``no-evaluator``: the evaluator's part of every evaluation in progress
    whose evaluator's account was hard-deleted, which nothing else can move.

    **Permissions required:** evaluations.manage
    """
    async with handle_service_errors("Failed to reassign"):
        plan = ensure_found(
            await EvaluationService(db).reassignment_plan(
                current_user.organization_id,
                period_id,
                data.from_user_id,
                data.to_user_id,
                current_user.id,
                apply=True,
            ),
            "Review period",
        )
    for row in plan["rows"]:
        if row["skipped_reason"] is None:
            await _audit(
                db,
                current_user,
                "evaluation_work_reassigned",
                {
                    "evaluation_id": row["evaluation_id"],
                    "period_id": period_id,
                    "from_user_id": data.from_user_id,
                    "to_user_id": data.to_user_id,
                    "evaluator_moved": row["moves_evaluator"],
                    "steps_moved": row["steps"],
                },
                severity="warning",
            )
    return plan


# ---------------------------------------------------------------- evaluations

PartKind = Literal["self_evaluation", "evaluator"]


async def _evaluation(
    service: EvaluationService, current_user: User, evaluation_id: str
) -> dict:
    return ensure_found(
        await service.detail(current_user.organization_id, evaluation_id, current_user),
        "Evaluation",
    )


async def _build_document(
    db: AsyncSession,
    current_user: User,
    evaluation_id: str,
    *,
    with_response: bool = False,
) -> None:
    """Freeze the PDF the moment an evaluation finalizes, then commit.

    A failure here does not undo the signature or the submission that
    finalized it, nor the audit row the caller has just added: the build runs
    in a savepoint, so only its own work is rolled back, the commit after it
    keeps the audit row, and the download endpoint builds the document on
    first request instead (``ensure_document`` is idempotent).

    A full ``db.rollback()`` here would discard that audit row and expire every
    loaded object, ``current_user`` and its positions included, so the
    response built straight afterwards would lazy-load on an AsyncSession and
    fail with ``MissingGreenlet``. Rolling back a savepoint expires only what
    changed inside it.
    """
    try:
        async with db.begin_nested():
            await EvaluationDocumentService(db).ensure_document(
                current_user.organization_id,
                evaluation_id,
                current_user,
                with_response=with_response,
                commit=False,
            )
    except Exception:
        logger.exception(
            "Could not build the {} for evaluation {}",
            "response PDF" if with_response else "PDF at finalization",
            evaluation_id,
        )
    await db.commit()


@router.get("", response_model=List[EvaluationSummary])
async def list_evaluations(
    period_id: Optional[str] = Query(default=None, max_length=36),
    status: Optional[Literal["in_progress", "finalized"]] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "evaluations.conduct", "evaluations.view_all", "evaluations.manage"
        )
    ),
):
    return await EvaluationService(db).list_evaluations(
        current_user.organization_id,
        current_user,
        period_id=period_id,
        status=status,
    )


@router.get("/export")
async def export_period_results(
    period_id: str = Query(min_length=1, max_length=36),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.view_all")),
):
    """A review period's evaluations as CSV, with each finalized one's overall
    grade. Requires ``evaluations.view_all``: grades are personnel content,
    and a manager runs the process without reading it."""
    csv_text = await EvaluationService(db).period_results_csv(
        current_user.organization_id, current_user, period_id
    )
    if csv_text is None:
        raise HTTPException(status_code=404, detail="Review period not found")
    await _audit(
        db,
        current_user,
        "evaluation_period_exported",
        {"period_id": period_id},
    )
    return Response(
        content=for_excel(csv_text),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="evaluation-results.csv"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/grade-spread", response_model=GradeSpread)
async def get_grade_spread(
    period_id: str = Query(min_length=1, max_length=36),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.view_all")),
):
    """How each evaluator's finalized reviews in a period fall across the five
    grades, beside the department's. Requires ``evaluations.view_all``, as
    the grades it counts do; a period of another department answers 404.

    **Permissions required:** evaluations.view_all
    """
    return ensure_found(
        await EvaluationService(db).grade_spread(
            current_user.organization_id, current_user, period_id
        ),
        "Review period",
    )


@router.get("/export-pdfs")
async def export_period_pdfs(
    period_id: str = Query(min_length=1, max_length=36),
    status: Optional[Literal["in_progress", "finalized"]] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.view_all")),
    _stepup: User = Depends(require_stepup),
):
    """A zip of the signed PDF of every finalized evaluation in a period: the
    copy the signatures attest to, without any later response. Requires
    ``evaluations.view_all`` and a recently re-verified session, since it
    hands over a period's personnel records at once (owner decision
    2026-11-22). ``status`` narrows it as the list's Show filter does (owner
    decision 2026-12-16); only a finalized evaluation is signed, so
    ``in_progress`` holds none. Audited, and watched as a bulk export; a period of another
    department answers 404.

    **Permissions required:** evaluations.view_all
    """
    async with handle_service_errors("Failed to prepare the PDFs"):
        bundle = await EvaluationDocumentService(db).period_bundle(
            current_user.organization_id, current_user, period_id, status=status
        )
    content, count = ensure_found(bundle, "Review period")
    await _audit(
        db,
        current_user,
        "evaluation_period_pdfs_exported",
        {"period_id": period_id, "documents": count},
    )
    return Response(
        content=content,
        media_type="application/zip",
        headers={
            "Content-Disposition": 'attachment; filename="evaluation-pdfs.zip"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/draft-options", response_model=DraftOptions)
async def get_draft_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("evaluations.conduct", "evaluations.manage")
    ),
):
    """Members, open periods and eligible evaluators for the draft dialog."""
    return await EvaluationService(db).draft_options(current_user.organization_id)


@router.get("/bulk-preview", response_model=BulkDraftPreview)
async def preview_bulk_drafts(
    period_id: str = Query(min_length=1, max_length=36),
    kind: EvaluationTemplateKind = EvaluationTemplateKind.ANNUAL,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.manage")),
):
    """Every current member as drafting the whole period would treat them."""
    async with handle_service_errors("Failed to prepare the drafts"):
        return await EvaluationService(db).bulk_preview(
            current_user.organization_id, current_user, period_id, kind
        )


@router.post("/bulk", response_model=BulkDraftResponse)
async def bulk_draft_evaluations(
    data: BulkDraftRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.manage")),
):
    """Draft the listed members for one period. Each draft stands alone: a
    member who cannot be drafted is reported and the rest go ahead."""
    async with handle_service_errors("Failed to draft the evaluations"):
        results = await EvaluationService(db).bulk_create(
            current_user.organization_id,
            current_user,
            data.period_id,
            data.kind,
            data.items,
        )
    drafted = [r["evaluation_id"] for r in results if r.get("evaluation_id")]
    await _audit(
        db,
        current_user,
        "evaluations_bulk_drafted",
        {
            "period_id": data.period_id,
            "evaluation_ids": drafted,
            "failed": len(results) - len(drafted),
        },
    )
    return {"drafted": len(drafted), "results": results}


@router.get("/removed", response_model=List[EvaluationDeletionRecordResponse])
async def list_deletion_records(
    member_id: Optional[str] = Query(default=None, max_length=36),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "evaluations.view_all", "evaluations.manage", "evaluations.delete"
        )
    ),
):
    """The department's deletion records, newest first."""
    return await EvaluationService(db).deletion_records(
        current_user.organization_id, member_id
    )


@router.post("", response_model=EvaluationDetail, status_code=201)
async def create_evaluation(
    data: EvaluationCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("evaluations.conduct", "evaluations.manage")
    ),
):
    service = EvaluationService(db)
    async with handle_service_errors("Failed to draft the evaluation"):
        evaluation_id = await service.create(
            current_user.organization_id, current_user, data
        )
    await _audit(
        db,
        current_user,
        "evaluation_created",
        {
            "evaluation_id": evaluation_id,
            "member_id": data.member_id,
            "period_id": data.period_id,
        },
    )
    return await _evaluation(service, current_user, evaluation_id)


@router.get("/mine", response_model=List[EvaluationSummary])
async def list_my_evaluations(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return await EvaluationService(db).list_mine(
        current_user.organization_id, current_user
    )


@router.get("/crew", response_model=List[EvaluationSummary])
async def list_crew_evaluations(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Evaluations of the members the caller supervises today.

    **Authentication required.** Access comes from the dated supervisor
    assignments, not a permission: a member who supervises nobody gets an
    empty list. Each evaluation's content opens to the supervisor once it is
    released to the member (``GET /evaluations/{id}``)."""
    return await EvaluationService(db).list_crew(
        current_user.organization_id, current_user
    )


@router.get("/mine/removed", response_model=List[EvaluationDeletionRecordResponse])
async def list_my_deletion_records(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Records of the caller's own evaluations that were deleted, with the
    reason given: the member is told an evaluation was removed, and why."""
    return await EvaluationService(db).deletion_records(
        current_user.organization_id, current_user.id
    )


@router.get("/attention", response_model=AttentionCounts)
async def get_attention_counts(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """How many of the caller's own evaluations wait on them, and how many
    they may list on the conduct page are overdue — the badges on the
    evaluation pages' section strip. Counts only, scoped to the caller: a
    member with no evaluation grant gets 0 for the second."""
    return await EvaluationService(db).attention_counts(
        current_user.organization_id, current_user
    )


@router.get("/mine/live-data", response_model=LiveDataResponse)
async def get_my_live_data(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The member's figures for the current review period, measured now."""
    async with handle_service_errors("Failed to load your figures"):
        return await EvaluationService(db).live_data(
            current_user.organization_id, current_user
        )


@router.get("/{evaluation_id}", response_model=EvaluationDetail)
async def get_evaluation(
    evaluation_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return await _evaluation(EvaluationService(db), current_user, evaluation_id)


@router.get("/{evaluation_id}/history", response_model=List[ReviewHistoryEntry])
async def get_review_history(
    evaluation_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.view_all")),
):
    """The member's other finalized reviews, newest first, with the overall
    result each stood at. Requires ``evaluations.view_all``: grades are
    personnel content. Each review is read as the caller could open it, and
    a review of another department answers 404."""
    entries = await EvaluationService(db).review_history(
        current_user.organization_id, evaluation_id, current_user
    )
    return ensure_found(entries, "Evaluation")


@router.put("/{evaluation_id}/parts/{kind}", response_model=EvaluationDetail)
async def save_evaluation_part(
    evaluation_id: str,
    kind: PartKind,
    data: PartWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Save progress on a part. Saving never locks it."""
    service = EvaluationService(db)
    async with handle_service_errors("Failed to save"):
        ensure_found(
            await service.save_part(
                current_user.organization_id,
                evaluation_id,
                current_user,
                kind,
                data.content,
            ),
            "Evaluation",
        )
    await _audit(
        db,
        current_user,
        "evaluation_part_saved",
        {"evaluation_id": evaluation_id, "part": kind},
    )
    return await _evaluation(service, current_user, evaluation_id)


@router.post("/{evaluation_id}/parts/{kind}/submit", response_model=SubmitResult)
async def submit_evaluation_part(
    evaluation_id: str,
    kind: PartKind,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Submit and lock a saved part.

    An evaluator's first submission on a form with a calibration step sends
    it to calibration instead (``sent_for_calibration``); a check-in is
    finalized when the evaluator locks it (``finalized``).
    """
    service = EvaluationService(db)
    async with handle_service_errors("Failed to submit"):
        outcome = ensure_found(
            await service.submit_part(
                current_user.organization_id, evaluation_id, current_user, kind
            ),
            "Evaluation",
        )
    await _audit(
        db,
        current_user,
        "evaluation_part_submitted",
        {"evaluation_id": evaluation_id, "part": kind, "outcome": outcome},
    )
    if outcome == "finalized":
        await _build_document(db, current_user, evaluation_id)
    return SubmitResult(
        outcome=outcome,
        evaluation=await _evaluation(service, current_user, evaluation_id),
    )


@router.post("/{evaluation_id}/refresh-data", response_model=EvaluationDetail)
async def refresh_evaluation_data(
    evaluation_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Measure the figures again; allowed until the evaluator locks, and
    never on an amended evaluation."""
    service = EvaluationService(db)
    async with handle_service_errors("Failed to refresh the figures"):
        ensure_found(
            await service.refresh_data(
                current_user.organization_id, evaluation_id, current_user
            ),
            "Evaluation",
        )
    await _audit(
        db,
        current_user,
        "evaluation_data_refreshed",
        {"evaluation_id": evaluation_id},
    )
    return await _evaluation(service, current_user, evaluation_id)


@router.post("/{evaluation_id}/calibration/complete", response_model=EvaluationDetail)
async def complete_evaluation_calibration(
    evaluation_id: str,
    data: Optional[CalibrationComplete] = Body(default=None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Record that calibration happened. The body is optional: without one,
    nothing is flagged, as before flags existed.

    Completed by the person a manager named on the calibration step, or else
    a holder of ``evaluations.view_all`` -- never the evaluation's own
    evaluator or member. The service decides, since a named calibrator may
    hold no view_all; everyone else gets 404 or 403 as for any other part of
    an evaluation they may not see or act on.
    """
    flagged = data.flagged_items if data else []
    service = EvaluationService(db)
    async with handle_service_errors("Failed to complete calibration"):
        ensure_found(
            await service.complete_calibration(
                current_user.organization_id, evaluation_id, current_user, flagged
            ),
            "Evaluation",
        )
    await _audit(
        db,
        current_user,
        "evaluation_calibration_completed",
        {"evaluation_id": evaluation_id, "flagged_items": len(set(flagged))},
    )
    return await _evaluation(service, current_user, evaluation_id)


@router.get(
    "/{evaluation_id}/steps/{step_key}/assignee-candidates",
    response_model=AssigneeCandidates,
)
async def list_step_assignee_candidates(
    evaluation_id: str,
    step_key: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.manage")),
):
    """The current members who may be named on an approval or calibration
    step: everyone except the member, the evaluator and, on an approval,
    anyone who signed another approval on this revision.

    **Permissions required:** evaluations.manage
    """
    service = EvaluationService(db)
    async with handle_service_errors("Failed to list who may take this step"):
        candidates = ensure_found(
            await service.assignee_candidates(
                current_user.organization_id, evaluation_id, current_user, step_key
            ),
            "Evaluation",
        )
    return AssigneeCandidates(candidates=candidates)


@router.put(
    "/{evaluation_id}/steps/{step_key}/assignee", response_model=EvaluationDetail
)
async def assign_evaluation_step(
    evaluation_id: str,
    step_key: str,
    data: StepAssignment,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.manage")),
    _stepup: User = Depends(require_stepup),
):
    """Name the one person who acts on an approval or calibration step not
    yet done, or clear the name to hand it back to the workflow's actor.

    For the evaluation whose only holder of the step's position may not act
    on it -- the evaluator never approves or calibrates their own work, and
    nobody signs two approvals on one revision (owner decision 2026-11-16,
    ADV2-4). Choosing who signs a personnel record needs a recently
    re-verified session, as signing does. Audited at ``warning`` with both
    names; the new assignee is emailed when the step is already open.

    **Permissions required:** evaluations.manage
    """
    service = EvaluationService(db)
    async with handle_service_errors("Failed to assign the step"):
        change = ensure_found(
            await service.assign_step(
                current_user.organization_id,
                evaluation_id,
                current_user,
                step_key,
                data.assignee_id,
            ),
            "Evaluation",
        )
    await _audit(
        db,
        current_user,
        "evaluation_step_assigned",
        {
            "evaluation_id": evaluation_id,
            "step_key": step_key,
            "previous_assignee_id": change["previous"],
            "assignee_id": change["assignee"],
        },
        severity="warning",
    )
    return await _evaluation(service, current_user, evaluation_id)


@router.post("/{evaluation_id}/sign", response_model=SignResult)
async def sign_evaluation(
    evaluation_id: str,
    data: SignatureWrite,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    _stepup: User = Depends(require_stepup),
):
    """Sign the step now open to the caller.

    Requires a recent re-verification of the session (step-up) and the
    caller's own name typed as the signature. An approver signs; the member
    acknowledges receipt or refuses with a reason, and either finalizes.
    """
    service = EvaluationService(db)
    async with handle_service_errors("Failed to record the signature"):
        outcome = ensure_found(
            await service.sign(
                current_user.organization_id,
                evaluation_id,
                current_user,
                signed_name=data.signed_name,
                disposition=data.disposition,
                comment=data.comment,
                ip_address=get_client_ip(request),
                user_agent=request.headers.get("user-agent"),
            ),
            "Evaluation",
        )
    await _audit(
        db,
        current_user,
        "evaluation_signed",
        {
            "evaluation_id": evaluation_id,
            "disposition": data.disposition,
            "finalized": outcome == "finalized",
        },
    )
    if outcome == "finalized":
        await _build_document(db, current_user, evaluation_id)
    return SignResult(
        outcome=outcome,
        evaluation=await _evaluation(service, current_user, evaluation_id),
    )


@router.get("/{evaluation_id}/document")
async def download_evaluation_document(
    evaluation_id: str,
    version: Literal["latest", "signed"] = "latest",
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The finalized evaluation's frozen PDF, for whoever may read it.

    ``latest`` is the PDF carrying the member's written response once they
    have submitted one, and the signed PDF otherwise; ``signed`` is always
    the PDF as it was signed."""
    detail = await _evaluation(EvaluationService(db), current_user, evaluation_id)
    if not detail["document_available"]:
        raise HTTPException(status_code=404, detail="This evaluation has no PDF yet.")
    with_response = version == "latest" and detail["response_document_available"]
    documents = EvaluationDocumentService(db)
    async with handle_service_errors("Failed to prepare the evaluation PDF"):
        document = await documents.ensure_document(
            current_user.organization_id,
            evaluation_id,
            current_user,
            with_response=with_response,
        )
    document = ensure_found(document, "Evaluation PDF")
    evaluation = ensure_found(
        await documents.evaluations._evaluation(
            current_user.organization_id, evaluation_id
        ),
        "Evaluation",
    )
    await _audit(
        db,
        current_user,
        "evaluation_document_downloaded",
        {
            "evaluation_id": evaluation_id,
            "revision": document.revision,
            "includes_response": document.includes_response,
        },
    )
    try:
        return await documents.response(
            current_user.organization_id, evaluation, document
        )
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="The evaluation's PDF is missing.")


@router.post("/{evaluation_id}/delete", response_model=EvaluationDeletionRecordResponse)
async def delete_evaluation(
    evaluation_id: str,
    data: EvaluationDelete,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.delete")),
    _stepup: User = Depends(require_stepup),
):
    """Delete an evaluation, keeping a record with the reason on the member's
    history and emailing the member.

    A personnel record is removed for good, so the session must have
    re-verified recently, as for deleting a member account. The stored PDFs
    go too: a deleted evaluation's signed copy must not outlive it.
    """
    service = EvaluationService(db)
    async with handle_service_errors("Failed to delete the evaluation"):
        removed = ensure_found(
            await service.delete(
                current_user.organization_id, evaluation_id, current_user, data.reason
            ),
            "Evaluation",
        )
    record, paths = removed
    for path in paths:
        await file_storage.delete_quietly(path)
    await _audit(
        db,
        current_user,
        "evaluation_deleted",
        {
            "evaluation_id": evaluation_id,
            "member_id": record["member"]["id"],
            "was_finalized": record["was_finalized"],
            "documents_removed": len(paths),
        },
        severity="warning",
    )
    return record


@router.post("/{evaluation_id}/amend", response_model=EvaluationDetail)
async def amend_evaluation(
    evaluation_id: str,
    data: EvaluationAmend,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("evaluations.manage")),
    _stepup: User = Depends(require_stepup),
):
    """Reopen a finalized evaluation as a new revision, from the evaluator
    onward, with the reason kept on the evaluation and its PDF. The member
    and everyone who signed are emailed; the earlier revision's text and PDF
    are removed.

    **Permissions required:** evaluations.manage, with a re-verified session.
    Amending discards the signed PDF, the earlier parts and any response the
    member wrote, so it asks for the same re-verification as deleting does
    (owner decision 2026-12-05)."""
    service = EvaluationService(db)
    async with handle_service_errors("Failed to amend the evaluation"):
        paths = ensure_found(
            await service.amend(
                current_user.organization_id, evaluation_id, current_user, data.reason
            ),
            "Evaluation",
        )
    for path in paths:
        await file_storage.delete_quietly(path)
    await _audit(
        db,
        current_user,
        "evaluation_amended",
        {"evaluation_id": evaluation_id, "documents_removed": len(paths)},
        severity="warning",
    )
    return await _evaluation(service, current_user, evaluation_id)


@router.put("/{evaluation_id}/response", response_model=EvaluationDetail)
async def save_evaluation_response(
    evaluation_id: str,
    data: ResponseWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Save the member's written response as a draft. Only the member, on
    their finalized evaluation, inside the template's response window."""
    service = EvaluationService(db)
    async with handle_service_errors("Failed to save your response"):
        ensure_found(
            await service.save_response(
                current_user.organization_id, evaluation_id, current_user, data.text
            ),
            "Evaluation",
        )
    return await _evaluation(service, current_user, evaluation_id)


@router.delete("/{evaluation_id}/response", response_model=EvaluationDetail)
async def discard_evaluation_response(
    evaluation_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Discard the member's draft response, which only they have seen. Only
    the member, inside the response window, and never once it is submitted.
    Discarding when there is no draft changes nothing.

    **Authentication required.** The service admits the evaluation's member
    alone."""
    service = EvaluationService(db)
    async with handle_service_errors("Failed to discard your draft response"):
        ensure_found(
            await service.discard_response(
                current_user.organization_id, evaluation_id, current_user
            ),
            "Evaluation",
        )
    return await _evaluation(service, current_user, evaluation_id)


@router.post("/{evaluation_id}/response/submit", response_model=EvaluationDetail)
async def submit_evaluation_response(
    evaluation_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Submit the saved response. It is final, joins the record, and is
    printed in a second PDF beside the signed one; the evaluator and the
    evaluation managers are emailed."""
    service = EvaluationService(db)
    async with handle_service_errors("Failed to submit your response"):
        ensure_found(
            await service.submit_response(
                current_user.organization_id, evaluation_id, current_user
            ),
            "Evaluation",
        )
    await _audit(
        db,
        current_user,
        "evaluation_response_submitted",
        {"evaluation_id": evaluation_id},
    )
    # Built on first download instead if this fails; the response itself is
    # saved, and so is its audit row.
    await _build_document(db, current_user, evaluation_id, with_response=True)
    return await _evaluation(service, current_user, evaluation_id)
