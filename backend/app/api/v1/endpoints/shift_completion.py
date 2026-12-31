"""
Shift Completion Report API Endpoints

Allows shift officers to submit reports on trainee shift experiences.
Auto-updates pipeline requirement progress for shift/call/hour requirements.
"""

from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    AtStation,
    ShiftScopeParams,
    _collect_user_permissions,
    _has_permission,
    get_current_user,
    require_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.training import Shift
from app.models.user import User
from app.schemas.shift_completion import (
    BatchReviewRequest,
    BatchShiftReportCreate,
    BatchShiftReportResponse,
    ReportReview,
    ShiftCompletionReportCreate,
    ShiftCompletionReportResponse,
    ShiftCompletionReportUpdate,
    TraineeAcknowledgment,
)
from app.services.shift_completion_service import (
    ShiftCompletionService,
    reject_future_shift_date,
)
from app.services.shift_evaluation_service import ShiftEvaluationService
from app.services.shift_scope import ShiftScope
from app.services.suspension_policy import is_suspended
from app.services.training_module_config_service import TrainingModuleConfigService

router = APIRouter()


def _trainee_view(report, visibility: dict) -> ShiftCompletionReportResponse:
    """The report as a trainee may see it, with hidden fields blanked.

    The fields are blanked on a serialized copy, never on ``report``: it is
    attached to the request's session, and ``get_db`` commits at the end of
    every request, reads included, so a None set on the ORM row would erase
    the officer's narrative and the reviewer's notes from the database.
    """
    hidden: dict = {"reviewer_notes": None}
    if not visibility.get("show_performance_rating", True):
        hidden["performance_rating"] = None
    if not visibility.get("show_officer_narrative", False):
        hidden["officer_narrative"] = None
    if not visibility.get("show_areas_of_strength", True):
        hidden["areas_of_strength"] = None
    if not visibility.get("show_areas_for_improvement", True):
        hidden["areas_for_improvement"] = None
    if not visibility.get("show_skills_observed", True):
        hidden["skills_observed"] = None
    return ShiftCompletionReportResponse.model_validate(report).model_copy(
        update=hidden
    )


def _manages_training(user: User) -> bool:
    return _has_permission("training.manage", _collect_user_permissions(user))


# The reviewer-role picker offers training_officer, captain and chief. "chief"
# is not itself a seeded position: the department's chiefs hold fire_chief,
# deputy_chief or assistant_chief, and naming the rank should reach all three.
REVIEW_ROLE_SLUGS: dict[str, frozenset[str]] = {
    "chief": frozenset({"chief", "fire_chief", "deputy_chief", "assistant_chief"}),
}


async def _reviews_by_role(db: AsyncSession, user: User) -> bool:
    """Whether ``user`` reviews shift reports through the department's
    chosen reviewer role.

    Owner decision 2026-10-31 (KNOWN_LIMITATIONS, "Scheduling — Settings That
    Do Nothing", item 2): holders of the role chosen under Shift Reports →
    Reviewer role may review reports in addition to ``training.manage``
    holders, who keep the access they had. Only while review is required: the
    role is chosen alongside that switch and means nothing without it.
    """
    # A position or rank grants nothing while suspended.
    if is_suspended(user):
        return False
    config = await TrainingModuleConfigService(db).get_config(user.organization_id)
    if not config.report_review_required:
        return False
    role = (config.report_review_role or "training_officer").strip().lower()
    slugs = REVIEW_ROLE_SLUGS.get(role, frozenset({role}))
    # A department may express captain or chief as an operational rank rather
    # than a position; either counts.
    if str(getattr(user, "rank", None) or "").strip().lower() in slugs:
        return True
    return any((p.slug or "").lower() in slugs for p in (user.positions or []))


async def require_report_reviewer(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> User:
    """``training.manage``, or the department's reviewer role."""
    if _manages_training(current_user) or await _reviews_by_role(db, current_user):
        return current_user
    raise HTTPException(status_code=403, detail="Insufficient permissions")


def _not_about_reviewer(report, user: User) -> bool:
    """A role reviewer does not review, or see in the queue, a report about
    themselves or one they filed: the second review exists to put another
    pair of eyes on it. ``training.manage`` holders are not limited, as
    before."""
    if _manages_training(user):
        return True
    return str(report.trainee_id) != str(user.id) and str(report.officer_id) != str(
        user.id
    )


# What the review queue shows a role reviewer, and so all they may review. A
# draft still belongs to its officer, and an approved report has already been
# released to the trainee and credited.
_ROLE_REVIEWABLE = ("pending_review", "flagged")


def _role_review_refusal(report, user: User) -> HTTPException | None:
    """Why a role reviewer may not review ``report``, or None if they may."""
    if report is None or _manages_training(user):
        return None
    if not _not_about_reviewer(report, user):
        return HTTPException(
            status_code=403,
            detail="A report about you, or one you filed, is reviewed by someone else",
        )
    if report.review_status not in _ROLE_REVIEWABLE:
        return HTTPException(
            status_code=409, detail="This report is not awaiting review"
        )
    return None


async def _is_officer_of_shift(db: AsyncSession, user: User, shift_id) -> bool:
    """Whether ``user`` is the assigned Shift Officer of ``shift_id``.

    Org-scoped: a shift id from another department never matches. A suspended
    officer is officer of nothing, as ``scheduling._is_shift_officer`` holds.
    """
    if not shift_id or is_suspended(user):
        return False
    officer = (
        await db.execute(
            select(Shift.shift_officer_id).where(
                Shift.id == str(shift_id),
                Shift.organization_id == str(user.organization_id),
            )
        )
    ).scalar_one_or_none()
    return bool(officer) and str(officer) == str(user.id)


async def _authorize_report_filing(db: AsyncSession, user: User, shift_id) -> None:
    """``training.manage``, or being the shift's assigned Shift Officer.

    The officer on the rig files that shift's reports, and an acting officer —
    a senior firefighter in the officer seat — often holds no training
    permission at all. Being assigned officer of *this* shift is the whole
    grant: it reaches no other shift, no other department's report, and none
    of the review, analytics or listing endpoints, which keep
    ``training.manage``. Mirrors ``_authorize_shift_management`` in
    scheduling.py, which lets the same officer close the shift out.
    """
    if _manages_training(user) or await _is_officer_of_shift(db, user, shift_id):
        return
    raise HTTPException(status_code=403, detail="Insufficient permissions")


@router.get("/shift-preview/{shift_id}/{trainee_id}")
async def preview_shift_data(
    shift_id: str,
    trainee_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Preview auto-populated data for a shift+trainee before filing.

    Returns hours, call count, and call types from actual records.
    """
    service = ShiftCompletionService(db)
    if not await service.validate_shift_ownership(
        shift_id, current_user.organization_id
    ):
        raise HTTPException(status_code=404, detail="Shift not found")
    hours = await service._get_trainee_hours_from_shift(shift_id, trainee_id)
    calls, call_types = await service._get_trainee_call_data_from_shift(
        shift_id, trainee_id
    )
    return {
        "hours_on_shift": hours,
        "calls_responded": calls,
        "call_types": call_types,
    }


@router.post("", response_model=ShiftCompletionReportResponse, status_code=201)
async def create_shift_report(
    data: ShiftCompletionReportCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Submit a shift completion report for a trainee.
    Auto-updates pipeline requirement progress.
    Only shift officers / training officers can submit.
    If report_review_required is enabled, sets review_status to pending_review.
    The shift's own Shift Officer may file without training.manage.
    """
    await _authorize_report_filing(db, current_user, data.shift_id)
    # Check if review is required for this organization
    config_service = TrainingModuleConfigService(db)
    config = await config_service.get_config(current_user.organization_id)
    if data.save_as_draft:
        review_status = "draft"
    elif config.report_review_required:
        review_status = "pending_review"
    else:
        review_status = "approved"

    service = ShiftCompletionService(db)
    try:
        await reject_future_shift_date(
            db, current_user.organization_id, data.shift_date
        )
        report = await service.create_report(
            organization_id=current_user.organization_id,
            officer_id=current_user.id,
            review_status=review_status,
            **data.model_dump(
                exclude_unset=True,
                exclude={"save_as_draft"},
            ),
        )
        await log_audit_event(
            db=db,
            event_type="shift_report_created",
            event_category="training",
            severity="info",
            event_data={
                "report_id": str(report.id),
                "trainee_id": data.trainee_id,
                "shift_date": str(data.shift_date),
                "shift_id": data.shift_id,
                "review_status": review_status,
                "hours_on_shift": report.hours_on_shift,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return report
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))


@router.get("/shift-crew/{shift_id}")
async def get_shift_crew_status(
    shift_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get crew members for a shift with enrollment and report status.

    Readable by the shift's own Shift Officer, who needs it to file.
    """
    await _authorize_report_filing(db, current_user, shift_id)
    service = ShiftCompletionService(db)
    try:
        return await service.get_shift_crew_status(
            current_user.organization_id, shift_id
        )
    except Exception as e:
        logger.error(
            "Failed to load crew status for shift {}: {}",
            shift_id,
            str(e),
        )
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/batch",
    response_model=BatchShiftReportResponse,
    status_code=201,
)
async def batch_create_shift_reports(
    data: BatchShiftReportCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Create shift reports for all crew members on a shift.

    Non-trainees get hours/calls credit only.
    Trainees with evaluations get full evaluation data. The shift's own Shift
    Officer may file without training.manage; an unlinked batch still needs it.
    """
    await _authorize_report_filing(db, current_user, data.shift_id)
    config_service = TrainingModuleConfigService(db)
    config = await config_service.get_config(current_user.organization_id)
    if data.save_as_draft:
        review_status = "draft"
    elif config.report_review_required:
        review_status = "pending_review"
    else:
        review_status = "approved"

    service = ShiftCompletionService(db)
    try:
        await reject_future_shift_date(
            db, current_user.organization_id, data.shift_date
        )
        result = await service.batch_create_reports(
            organization_id=current_user.organization_id,
            officer_id=current_user.id,
            shift_id=data.shift_id,
            shift_date=data.shift_date,
            hours_on_shift=data.hours_on_shift,
            calls_responded=data.calls_responded,
            call_types=data.call_types,
            officer_narrative=data.officer_narrative,
            crew_member_ids=data.crew_member_ids,
            trainee_evaluations=(
                [e.model_dump() for e in data.trainee_evaluations]
                if data.trainee_evaluations
                else None
            ),
            review_status=review_status,
            member_call_counts=data.member_call_counts,
            member_hours=data.member_hours,
        )
        await log_audit_event(
            db=db,
            event_type="shift_report_batch_created",
            event_category="training",
            severity="info",
            event_data={
                "shift_id": data.shift_id,
                "shift_date": str(data.shift_date),
                "crew_count": len(data.crew_member_ids),
                "created": result["created"],
                "skipped": result["skipped"],
                "review_status": review_status,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return result
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/review-access")
async def get_review_access(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """Whether the caller may work the review queue, and why.

    The Shift Reports screen asks rather than working it out, because the
    answer depends on the reviewer role and the caller's positions, which
    the server decides (``require_report_reviewer``). Nobody reviews from a
    shared station.
    """
    if at_station:
        return {"can_review": False, "by_role": False}
    if _manages_training(current_user):
        return {"can_review": True, "by_role": False}
    by_role = await _reviews_by_role(db, current_user)
    return {"can_review": by_role, "by_role": by_role}


@router.get("/my-reports", response_model=list[ShiftCompletionReportResponse])
async def get_my_shift_reports(
    start_date: date | None = Query(None),
    end_date: date | None = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    scope: ShiftScopeParams = ShiftScope(),
):
    """Get officer-released reports where the current user is the trainee."""
    service = ShiftCompletionService(db)
    reports = await service.get_reports_for_trainee(
        organization_id=current_user.organization_id,
        trainee_id=str(current_user.id),
        start_date=start_date,
        end_date=end_date,
        released_only=True,
        scope=await scope.bind(db, current_user.organization_id),
    )

    config_service = TrainingModuleConfigService(db)
    config = await config_service.get_config(current_user.organization_id)

    visibility = config.to_visibility_dict()
    return [_trainee_view(report, visibility) for report in reports]


@router.get("/my-stats")
async def get_my_shift_stats(
    start_date: date | None = Query(None),
    end_date: date | None = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get aggregate stats for the current user's shift completion reports."""
    config_service = TrainingModuleConfigService(db)
    config = await config_service.get_config(current_user.organization_id)
    visibility = config.to_visibility_dict()

    service = ShiftCompletionService(db)
    stats = await service.get_trainee_stats(
        organization_id=current_user.organization_id,
        trainee_id=str(current_user.id),
        start_date=start_date,
        end_date=end_date,
        released_only=True,
    )

    if not visibility.get("show_performance_rating", True):
        stats["avg_rating"] = None
    if not visibility.get("show_shift_stats", True):
        stats["total_hours"] = None
        stats["total_calls"] = None
        stats["monthly"] = []
    # Only evaluations the member can already read, on the same terms as
    # /training/shift-evaluations/mine.
    stats["evaluation_averages"] = await ShiftEvaluationService(db).averages_by_form(
        current_user.id,
        current_user.organization_id,
        start_date=start_date,
        end_date=end_date,
        member_view=True,
    )

    return stats


@router.get("/officer-analytics")
async def get_officer_analytics(
    scope: Literal["mine", "department"] = Query("mine"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
    at_station: AtStation = False,
):
    """Shift report analytics.

    ``scope=mine`` (the default) covers only the reports the caller filed.
    ``scope=department`` covers every officer's and needs
    ``training.view_analytics`` as well: every company officer holds
    ``training.manage`` to file reports, and the department's totals are for
    its leadership. Until 2026-10-04 this endpoint was department-wide for
    every caller, under a screen titled "Your reporting summary".
    """
    if scope == "department" and not _has_permission(
        "training.view_analytics", _collect_user_permissions(current_user)
    ):
        raise HTTPException(
            status_code=403,
            detail="Department-wide analytics need the training.view_analytics permission",
        )
    if scope == "department" and at_station:
        raise HTTPException(
            status_code=403,
            detail="Open the department's shift reports on your own phone or computer.",
        )
    service = ShiftCompletionService(db)
    return await service.get_officer_analytics(
        organization_id=current_user.organization_id,
        officer_id=(str(current_user.id) if scope == "mine" else None),
    )


@router.get("/by-officer", response_model=list[ShiftCompletionReportResponse])
async def get_reports_by_officer(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
    scope: ShiftScopeParams = ShiftScope(),
):
    """Get shift reports filed by the current officer."""
    service = ShiftCompletionService(db)
    return await service.get_reports_by_officer(
        organization_id=current_user.organization_id,
        officer_id=str(current_user.id),
        scope=await scope.bind(db, current_user.organization_id),
    )


@router.get(
    "/trainee/{trainee_id}",
    response_model=list[ShiftCompletionReportResponse],
)
async def get_reports_for_trainee(
    trainee_id: str,
    start_date: date | None = Query(None),
    end_date: date | None = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Get all reports for a specific trainee (officers only)."""
    service = ShiftCompletionService(db)
    return await service.get_reports_for_trainee(
        organization_id=current_user.organization_id,
        trainee_id=trainee_id,
        start_date=start_date,
        end_date=end_date,
    )


@router.get("/trainee/{trainee_id}/stats")
async def get_trainee_stats(
    trainee_id: str,
    start_date: date | None = Query(None),
    end_date: date | None = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Get aggregate stats for a specific trainee (officers only)."""
    service = ShiftCompletionService(db)
    stats = await service.get_trainee_stats(
        organization_id=current_user.organization_id,
        trainee_id=trainee_id,
        start_date=start_date,
        end_date=end_date,
    )
    stats["evaluation_averages"] = await ShiftEvaluationService(db).averages_by_form(
        trainee_id,
        current_user.organization_id,
        start_date=start_date,
        end_date=end_date,
    )
    return stats


@router.get("/all", response_model=list[ShiftCompletionReportResponse])
async def get_all_reports(
    trainee_id: str | None = Query(None),
    officer_id: str | None = Query(None),
    start_date: date | None = Query(None),
    end_date: date | None = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Get all shift completion reports (officers only)."""
    service = ShiftCompletionService(db)
    return await service.get_all_reports(
        organization_id=current_user.organization_id,
        trainee_id=trainee_id,
        officer_id=officer_id,
        start_date=start_date,
        end_date=end_date,
        limit=limit,
        offset=offset,
    )


async def _get_reports_by_review_status(
    review_status: str,
    db: AsyncSession,
    current_user: User,
    scope: ShiftScope = ShiftScope(),
) -> list:
    """Shared implementation for fetching reports by review status."""
    valid_statuses = {"pending_review", "flagged", "draft"}
    if review_status not in valid_statuses:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid review_status. Must be one of: "
            f"{', '.join(sorted(valid_statuses))}",
        )
    service = ShiftCompletionService(db)
    return await service.get_reports_by_status(
        organization_id=current_user.organization_id,
        review_status=review_status,
        scope=await scope.bind(db, current_user.organization_id),
    )


@router.get(
    "/by-status",
    response_model=list[ShiftCompletionReportResponse],
)
async def get_reports_by_status(
    review_status: str = Query(
        ..., description="Filter by review status: pending_review, flagged, or draft"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Get shift completion reports filtered by review status."""
    return await _get_reports_by_review_status(review_status, db, current_user)


@router.get(
    "/pending-review",
    response_model=list[ShiftCompletionReportResponse],
)
async def get_pending_review_reports(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_report_reviewer),
    scope: ShiftScopeParams = ShiftScope(),
):
    """Get shift completion reports pending review for this organization."""
    reports = await _get_reports_by_review_status(
        "pending_review", db, current_user, scope
    )
    return [r for r in reports if _not_about_reviewer(r, current_user)]


@router.get(
    "/flagged",
    response_model=list[ShiftCompletionReportResponse],
)
async def get_flagged_reports(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_report_reviewer),
    scope: ShiftScopeParams = ShiftScope(),
):
    """Get shift completion reports that have been flagged for follow-up."""
    reports = await _get_reports_by_review_status("flagged", db, current_user, scope)
    return [r for r in reports if _not_about_reviewer(r, current_user)]


@router.get("/drafts", response_model=list[ShiftCompletionReportResponse])
async def get_draft_reports(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    scope: ShiftScopeParams = ShiftScope(),
    at_station: AtStation = False,
):
    """Get auto-created draft shift completion reports awaiting officer input.

    Drafts are created automatically when a shift is finalized for
    trainees with active program enrollments. Without training.manage the
    caller sees only drafts assigned to them — a Shift Officer completing
    their own shift's drafts — never the department's. So does everyone at a
    shared station.
    """
    drafts = await _get_reports_by_review_status("draft", db, current_user, scope)
    if _manages_training(current_user) and not at_station:
        return drafts
    if is_suspended(current_user):
        return []
    return [d for d in drafts if str(d.officer_id) == str(current_user.id)]


@router.post("/drafts/submit-all")
async def submit_all_drafts(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Submit all draft reports at once.

    Transitions each draft to pending_review or approved based on the org's
    review workflow setting. Pending review remains provisional; pipeline
    progress is applied only after approval.
    """
    config_service = TrainingModuleConfigService(db)
    config = await config_service.get_config(current_user.organization_id)
    target_status = "pending_review" if config.report_review_required else "approved"

    service = ShiftCompletionService(db)
    drafts = await service.get_reports_by_status(
        organization_id=current_user.organization_id,
        review_status="draft",
    )

    submitted = 0
    manages = _manages_training(current_user)
    own_drafts = []
    for draft in drafts:
        if draft.officer_id != str(current_user.id):
            continue
        # Without training.manage, only drafts on a shift the caller is the
        # Shift Officer of: a draft assigned to someone who has since lost
        # the permission and the officer seat is not theirs to release.
        if manages or await _is_officer_of_shift(db, current_user, draft.shift_id):
            own_drafts.append((str(draft.id), draft.shift_date))

    for draft_id, shift_date in own_drafts:
        try:
            await service.update_report(
                report_id=draft_id,
                organization_id=(current_user.organization_id),
                officer_id=str(current_user.id),
                updates={
                    "review_status": target_status,
                },
            )
            submitted += 1
        except ValueError as exc:
            logger.warning(
                "Draft shift report {} for {} was not submitted: {}",
                draft_id,
                shift_date,
                exc,
            )

    if submitted > 0:
        await log_audit_event(
            db=db,
            event_type="shift_reports_bulk_submitted",
            event_category="training",
            severity="info",
            event_data={
                "submitted_count": submitted,
                "total_drafts": len(own_drafts),
                "target_status": target_status,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

    return {
        "submitted": submitted,
        "total": len(own_drafts),
    }


@router.get(
    "/{report_id}",
    response_model=ShiftCompletionReportResponse,
)
async def get_shift_report(
    report_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """Get a specific shift completion report.

    At a shared station, only one about the caller or filed by them.
    """
    service = ShiftCompletionService(db)
    report = await service.get_report(report_id, current_user.organization_id)
    if not report:
        raise HTTPException(status_code=404, detail="Report not found")

    user_id = str(current_user.id)
    is_trainee = report.trainee_id == user_id
    # Filing a report about somebody else lapses with a suspension, as a
    # position does: a suspended officer reads only reports about themselves.
    is_filing_officer = report.officer_id == user_id and not is_suspended(current_user)
    user_perms = _collect_user_permissions(current_user)
    has_manage = not at_station and _has_permission("training.manage", user_perms)
    # A role reviewer reads what the review queue shows them: a report awaiting
    # review or flagged, about somebody else.
    reviews_it = (
        not has_manage
        and not at_station
        and not is_trainee
        and report.review_status in ("pending_review", "flagged")
        and await _reviews_by_role(db, current_user)
    )

    if not (is_trainee or is_filing_officer or has_manage or reviews_it):
        raise HTTPException(status_code=404, detail="Report not found")

    # A report belongs to the officer until it is explicitly released. This is
    # unconditional: disabling the optional second-review workflow means the
    # filing officer can approve directly, not that drafts become trainee data.
    if is_trainee and not has_manage and report.review_status != "approved":
        raise HTTPException(status_code=404, detail="Report not found")

    # Trainees without manage permission see visibility-filtered data
    if is_trainee and not has_manage:
        config_service = TrainingModuleConfigService(db)
        config = await config_service.get_config(current_user.organization_id)
        return _trainee_view(report, config.to_visibility_dict())

    return report


@router.put("/{report_id}", response_model=ShiftCompletionReportResponse)
async def update_shift_report(
    report_id: str,
    data: ShiftCompletionReportUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """Update a draft shift completion report.

    Officers use this to complete auto-created drafts with ratings,
    narratives, and skills before submitting. Training pipeline progress is
    triggered only when review_status transitions to approved. The service
    allows only drafts, and only the filing officer (or a training.manage
    holder, for a draft whose officer's account was deleted); without
    training.manage the report must also be on a shift the caller is the Shift
    Officer of. Where a submitted draft goes is the department's review
    setting, not the client's.
    """
    service = ShiftCompletionService(db)
    manages = _manages_training(current_user)
    if not manages:
        existing = await service.get_report(
            report_id, organization_id=current_user.organization_id
        )
        if not existing:
            raise HTTPException(status_code=404, detail="Report not found")
        await _authorize_report_filing(db, current_user, existing.shift_id)
    try:
        update_fields = data.model_dump(exclude_unset=True)
        report = await service.update_report(
            report_id=report_id,
            organization_id=current_user.organization_id,
            officer_id=str(current_user.id),
            updates=update_fields,
            # Only for a draft with no officer left, which a station does not show.
            manages_training=manages and not at_station,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    if not report:
        raise HTTPException(status_code=404, detail="Report not found")
    await log_audit_event(
        db=db,
        event_type="shift_report_updated",
        event_category="training",
        severity="info",
        event_data={
            "report_id": report_id,
            "updated_fields": list(update_fields.keys()),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    restatement = getattr(report, "credit_restatement", None)
    if restatement:
        # Review is off, so the edit moved the trainee's credit with no
        # reviewer in the loop; the audit trail is the only record of it.
        await log_audit_event(
            db=db,
            event_type="shift_report_credit_restated",
            event_category="training",
            severity="info",
            event_data={
                "report_id": report_id,
                "trainee_id": str(report.trainee_id),
                **restatement,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    return report


@router.post(
    "/{report_id}/acknowledge",
    response_model=ShiftCompletionReportResponse,
)
async def acknowledge_report(
    report_id: str,
    ack: TraineeAcknowledgment,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Trainee acknowledges an approved, officer-released report."""
    service = ShiftCompletionService(db)
    report = await service.acknowledge_report(
        report_id=report_id,
        trainee_id=str(current_user.id),
        organization_id=current_user.organization_id,
        trainee_comments=ack.trainee_comments,
    )
    if not report:
        raise HTTPException(
            status_code=404,
            detail="Report not found or not your report",
        )
    await log_audit_event(
        db=db,
        event_type="shift_report_acknowledged",
        event_category="training",
        severity="info",
        event_data={
            "report_id": report_id,
            "has_comments": bool(ack.trainee_comments),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    # The same view the trainee reads it in: the stored report also carries the
    # reviewer's notes and whatever else the department keeps from trainees.
    config = await TrainingModuleConfigService(db).get_config(
        current_user.organization_id
    )
    return _trainee_view(report, config.to_visibility_dict())


@router.post(
    "/{report_id}/review",
    response_model=ShiftCompletionReportResponse,
)
async def review_report(
    report_id: str,
    review: ReportReview,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_report_reviewer),
):
    """Review a shift completion report.

    Approve, flag, or redact fields. Redacting clears specified
    fields before making the report visible to trainee.
    """
    service = ShiftCompletionService(db)
    if not _manages_training(current_user):
        existing = await service.get_report(report_id, current_user.organization_id)
        refusal = _role_review_refusal(existing, current_user)
        if refusal is not None:
            raise refusal
    report = await service.review_report(
        report_id=report_id,
        organization_id=current_user.organization_id,
        reviewer_id=str(current_user.id),
        review_status=review.review_status,
        reviewer_notes=review.reviewer_notes,
        redact_fields=review.redact_fields,
        reviewer_name=current_user.full_name,
    )
    if not report:
        raise HTTPException(status_code=404, detail="Report not found")
    await log_audit_event(
        db=db,
        event_type="shift_report_reviewed",
        event_category="training",
        severity="info",
        event_data={
            "report_id": report_id,
            "review_status": review.review_status,
            "redacted_fields": (
                review.redact_fields if review.review_status == "approved" else None
            ),
            "trainee_id": report.trainee_id,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return report


@router.post("/batch-review")
async def batch_review_reports(
    data: BatchReviewRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_report_reviewer),
):
    """Review multiple shift completion reports at once."""
    service = ShiftCompletionService(db)
    reviewed = 0
    failed = 0
    role_reviewer = not _manages_training(current_user)
    for report_id in data.report_ids:
        try:
            if role_reviewer:
                existing = await service.get_report(
                    report_id, current_user.organization_id
                )
                if _role_review_refusal(existing, current_user) is not None:
                    failed += 1
                    continue
            report = await service.review_report(
                report_id=report_id,
                organization_id=current_user.organization_id,
                reviewer_id=str(current_user.id),
                review_status=data.review_status,
                reviewer_notes=data.reviewer_notes,
                redact_fields=None,
                reviewer_name=current_user.full_name,
            )
            if report:
                reviewed += 1
                await log_audit_event(
                    db=db,
                    event_type="shift_report_reviewed",
                    event_category="training",
                    severity="info",
                    event_data={
                        "report_id": report_id,
                        "review_status": data.review_status,
                        "batch": True,
                        "trainee_id": report.trainee_id,
                    },
                    user_id=str(current_user.id),
                    username=current_user.username,
                )
            else:
                failed += 1
        except Exception as e:
            logger.error(f"Batch review failed for report {report_id}: {e}")
            failed += 1
    return {"reviewed": reviewed, "failed": failed}
