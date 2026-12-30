"""
Course Cohort API Endpoints

Endpoints for generating and running a cohort of a multi-class course — one
scheduled run of a recruit school, with its dated classes, its pipeline, and its
roster.

Permission note: these routes gate on ``training.manage`` rather than
``events.manage``. Generating events is incidental to running a course, and the
rest of the training module (courses, requirements, pipelines) already gates on
``training.manage`` — requiring the events permission would lock training
officers out of their own feature.
"""

from datetime import datetime, timezone
from typing import Any, List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.attendance_lock import attendance_lock_http_error
from app.api.dependencies import (
    AtStation,
    get_current_user,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.event_audience import PRIVATE_MEETING_TITLE
from app.core.utils import safe_error_detail
from app.models.user import User
from app.schemas.course_cohort import (
    CohortAdHocClassCreate,
    CohortClassCancel,
    CohortClassReschedule,
    CohortMakeupCreate,
    CohortMemberAdd,
    CohortMissedClassDecisionResult,
    CohortMissedClassResponse,
    CohortOperationResult,
    CohortSchedulePreviewRequest,
    CohortSchedulePreviewResponse,
    CohortShiftRequest,
    CourseCohortClassResponse,
    CourseCohortCreate,
    CourseCohortDetailResponse,
    CourseCohortMemberResponse,
    CourseCohortResponse,
    CourseCohortUpdate,
)
from app.services.course_cohort_service import (
    CourseCohortService,
    shown_class_status,
    shown_cohort_status,
)
from app.services.event_audience_service import hidden_event_ids

router = APIRouter()


def _value(enum_or_text: Any) -> str:
    return str(getattr(enum_or_text, "value", enum_or_text))


def _refusal(e: ValueError) -> HTTPException:
    """The status a cohort change's refusal is answered with.

    A class whose attendance is finalized is a conflict with its state (409),
    a record that is not there is a 404, and a rule refusing the change is a
    400: "This class is already cancelled" is no missing record.
    """
    detail = safe_error_detail(e)
    return attendance_lock_http_error(e) or HTTPException(
        status_code=(
            status.HTTP_404_NOT_FOUND
            if detail.endswith("not found")
            else status.HTTP_400_BAD_REQUEST
        ),
        detail=detail,
    )


async def _audit(
    db: AsyncSession,
    current_user: User,
    event_type: str,
    cohort_id: Any,
    *,
    severity: str = "info",
    **event_data: Any,
) -> None:
    await log_audit_event(
        db=db,
        event_type=event_type,
        event_category="training",
        severity=severity,
        event_data={"cohort_id": str(cohort_id), **event_data},
        user_id=str(current_user.id),
        username=current_user.username,
    )


def _cohort_response(
    cohort,
    course_name: Optional[str] = None,
    program_name: Optional[str] = None,
    class_count: int = 0,
    member_count: int = 0,
    end_date=None,
    first_start: Optional[datetime] = None,
    last_end: Optional[datetime] = None,
) -> CourseCohortResponse:
    """Map a cohort row plus its computed counts onto the list response."""
    return CourseCohortResponse(
        id=cohort.id,
        organization_id=cohort.organization_id,
        course_id=cohort.course_id,
        name=cohort.name,
        code=cohort.code,
        description=cohort.description,
        start_date=cohort.start_date,
        status=_value(
            shown_cohort_status(
                cohort, first_start, last_end, datetime.now(timezone.utc)
            )
        ),
        program_id=cohort.program_id,
        meeting_days=cohort.meeting_days,
        default_start_time=cohort.default_start_time,
        default_duration_minutes=cohort.default_duration_minutes,
        date_roll_policy=(
            cohort.date_roll_policy.value
            if hasattr(cohort.date_roll_policy, "value")
            else cohort.date_roll_policy
        ),
        blackout_dates=cohort.blackout_dates,
        location_id=cohort.location_id,
        location=cohort.location,
        requires_rsvp=cohort.requires_rsvp,
        auto_create_records=cohort.auto_create_records,
        generated_at=cohort.generated_at,
        generated_by=cohort.generated_by,
        notes=cohort.notes,
        created_at=cohort.created_at,
        updated_at=cohort.updated_at,
        created_by=cohort.created_by,
        course_name=course_name,
        program_name=program_name,
        class_count=class_count,
        member_count=member_count,
        end_date=end_date,
    )


def _class_response(
    row, class_course_name=None, rsvp_count=None, checked_in_count=None
) -> CourseCohortClassResponse:
    """Map a materialized class row onto its response."""
    return CourseCohortClassResponse(
        id=row.id,
        organization_id=row.organization_id,
        cohort_id=row.cohort_id,
        course_class_id=row.course_class_id,
        sequence=row.sequence,
        title=row.title,
        description=row.description,
        scheduled_start=row.scheduled_start,
        scheduled_end=row.scheduled_end,
        event_id=row.event_id,
        training_session_id=row.training_session_id,
        status=_value(shown_class_status(row, datetime.now(timezone.utc))),
        class_course_id=row.class_course_id,
        credit_hours=row.credit_hours,
        instructor_id=row.instructor_id,
        instructor=row.instructor,
        location_id=row.location_id,
        location=row.location,
        category_id=row.category_id,
        requirement_id=row.requirement_id,
        phase_id=row.phase_id,
        counts_toward_certification=row.counts_toward_certification,
        cancellation_reason=row.cancellation_reason,
        created_at=row.created_at,
        updated_at=row.updated_at,
        class_course_name=class_course_name,
        rsvp_count=rsvp_count,
        checked_in_count=checked_in_count,
    )


def _member_response(
    row,
    full_name=None,
    email=None,
    progress_percentage=None,
    display_name=None,
    missed_classes_pending=0,
) -> CourseCohortMemberResponse:
    """Map a roster row onto its response."""
    return CourseCohortMemberResponse(
        id=row.id,
        organization_id=row.organization_id,
        cohort_id=row.cohort_id,
        user_id=row.user_id,
        enrollment_id=row.enrollment_id,
        status=row.status.value if hasattr(row.status, "value") else row.status,
        notes=row.notes,
        withdrawn_at=row.withdrawn_at,
        added_at=row.added_at,
        full_name=full_name,
        display_name=display_name,
        email=email,
        progress_percentage=progress_percentage,
        missed_classes_pending=missed_classes_pending,
    )


@router.post("/preview", response_model=CohortSchedulePreviewResponse)
async def preview_cohort_schedule(
    data: CohortSchedulePreviewRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Compute the dates a cohort would get, without creating anything

    Returns every class with its resolved start/end, plus warnings for dates
    that had to move (weekend, blackout) and any room double-booking — so the
    officer sees problems before fifteen events land on the calendar.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = CourseCohortService(db)
    try:
        preview = await service.preview_schedule(data, current_user.organization_id)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )
    return CohortSchedulePreviewResponse(**preview)


@router.get("", response_model=List[CourseCohortResponse])
async def list_cohorts(
    course_id: Optional[UUID] = Query(None),
    cohort_status: Optional[str] = Query(None, alias="status"),
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    List course cohorts

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = CourseCohortService(db)
    try:
        rows = await service.list_cohorts(
            organization_id=current_user.organization_id,
            course_id=course_id,
            status=cohort_status,
            skip=skip,
            limit=limit,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    return [
        _cohort_response(
            r["cohort"],
            course_name=r.get("course_name"),
            program_name=r.get("program_name"),
            class_count=r.get("class_count", 0),
            member_count=r.get("member_count", 0),
            end_date=r.get("end_date"),
            first_start=r.get("first_start"),
            last_end=r.get("last_end"),
        )
        for r in rows
    ]


@router.get("/mine", response_model=List[CourseCohortResponse])
async def list_my_cohorts(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    List the cohorts the signed-in member is enrolled on

    **Authentication required**
    """
    service = CourseCohortService(db)
    rows = await service.list_member_cohorts(
        user_id=current_user.id, organization_id=current_user.organization_id
    )
    return [
        _cohort_response(
            r["cohort"],
            course_name=r.get("course_name"),
            program_name=r.get("program_name"),
            class_count=r.get("class_count", 0),
            member_count=r.get("member_count", 0),
            end_date=r.get("end_date"),
            first_start=r.get("first_start"),
            last_end=r.get("last_end"),
        )
        for r in rows
    ]


@router.post(
    "", response_model=CourseCohortDetailResponse, status_code=status.HTTP_201_CREATED
)
async def create_cohort(
    data: CourseCohortCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Generate a cohort from a course's syllabus

    Creates one Event + TrainingSession per class, optionally builds the matching
    pipeline, enrols the roster, and RSVPs them to every class. The whole thing
    is one transaction, so a failure cannot leave a half-scheduled cohort.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = CourseCohortService(db)
    try:
        cohort, warnings = await service.create_cohort(
            data=data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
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

    await log_audit_event(
        db=db,
        event_type="course_cohort_created",
        event_category="training",
        severity="info",
        event_data={
            "cohort_id": str(cohort.id),
            "course_id": str(cohort.course_id),
            "name": cohort.name,
            "warnings": warnings,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    detail = await _build_detail(
        service,
        cohort.id,
        current_user.organization_id,
        include_member_data=True,
    )
    detail.warnings = warnings
    return detail


async def _build_detail(
    service: CourseCohortService,
    cohort_id,
    organization_id,
    *,
    include_member_data: bool = False,
) -> CourseCohortDetailResponse:
    """Assemble cohort details with peer data excluded by default."""
    detail = await service.get_cohort_detail(
        UUID(str(cohort_id)),
        organization_id,
        include_member_data=include_member_data,
    )
    base = _cohort_response(
        detail["cohort"],
        course_name=detail.get("course_name"),
        program_name=detail.get("program_name"),
        class_count=detail.get("class_count", 0),
        member_count=detail.get("member_count", 0),
        end_date=detail.get("end_date"),
        first_start=detail.get("first_start"),
        last_end=detail.get("last_end"),
    )
    if not include_member_data:
        # Notes are the training officers' own (the wizard says so); a roster
        # member gets the description and the schedule, not the officers'
        # remarks about the class, nor the officers' user ids, which the
        # class page does not show.
        base.notes = None
        base.created_by = None
        base.generated_by = None
    hidden = await hidden_event_ids(
        service.db, (c["row"].event_id for c in detail["classes"])
    )
    classes = []
    for c in detail["classes"]:
        response = _class_response(
            c["row"],
            class_course_name=c.get("class_course_name"),
            rsvp_count=c.get("rsvp_count"),
            checked_in_count=c.get("checked_in_count"),
        )
        if str(c["row"].event_id) in hidden:
            # A class whose event was made restricted copied its title,
            # description and instructor; a reader outside the audience sees
            # the busy block's time and room only.
            response.title = PRIVATE_MEETING_TITLE
            response.description = None
            response.instructor = None
            response.instructor_id = None
            response.event_id = None
            response.training_session_id = None
        classes.append(response)
    return CourseCohortDetailResponse(
        **base.model_dump(),
        classes=classes,
        members=[
            _member_response(
                m["row"],
                full_name=m.get("full_name"),
                display_name=m.get("display_name"),
                email=m.get("email"),
                progress_percentage=m.get("progress_percentage"),
                missed_classes_pending=m.get("missed_classes_pending", 0),
            )
            for m in detail["members"]
        ],
    )


@router.get("/{cohort_id}", response_model=CourseCohortDetailResponse)
async def get_cohort(
    cohort_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Get one cohort with its class timeline

    Officers see the roster and attendance aggregates for any cohort in their
    organization. Other members see only the schedule for cohorts they are on;
    peer names, contact details, progress, roster size, and attendance totals
    are withheld.

    **Authentication required**
    """
    service = CourseCohortService(db)
    is_officer = user_has_permission(
        current_user, "training.manage"
    ) or user_has_permission(current_user, "training.view_all")
    if not is_officer and not await service.is_roster_member(
        cohort_id, current_user.id, current_user.organization_id
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Cohort not found"
        )

    try:
        detail = await _build_detail(
            service,
            cohort_id,
            current_user.organization_id,
            include_member_data=is_officer,
        )
        if at_station:
            for entry in detail.members:
                entry.email = None
        return detail
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=safe_error_detail(e)
        )


@router.patch("/{cohort_id}", response_model=CourseCohortResponse)
async def update_cohort(
    cohort_id: UUID,
    data: CourseCohortUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Update cohort details

    Rescheduling goes through the class endpoints, not here.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = CourseCohortService(db)
    try:
        cohort = await service.update_cohort(
            cohort_id, data, current_user.organization_id
        )
    except ValueError as e:
        raise _refusal(e)
    await _audit(
        db,
        current_user,
        "course_cohort_updated",
        cohort_id,
        fields=sorted(data.model_fields_set),
    )
    return _cohort_response(
        cohort,
        **await service.cohort_summary(cohort, current_user.organization_id),
    )


@router.post("/{cohort_id}/regenerate", response_model=CohortOperationResult)
async def regenerate_cohort_events(
    cohort_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Create events for cohort classes that have none

    Safe to run repeatedly — a class that already has an event is skipped, so
    this repairs a partial generation without ever duplicating a class.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = CourseCohortService(db)
    try:
        created, warnings = await service.regenerate_missing(
            cohort_id=cohort_id,
            organization_id=current_user.organization_id,
            actor_id=current_user.id,
        )
    except ValueError as e:
        raise _refusal(e)
    if created:
        await _audit(
            db,
            current_user,
            "course_cohort_events_generated",
            cohort_id,
            events_created=created,
        )
    return CohortOperationResult(success_count=created, warnings=warnings)


@router.post("/{cohort_id}/shift", response_model=CohortOperationResult)
async def shift_cohort_classes(
    cohort_id: UUID,
    data: CohortShiftRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Shift upcoming classes by N days

    Classes that already happened keep their dates — their attendance records
    are anchored to them.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = CourseCohortService(db)
    try:
        moved = await service.shift_remaining(
            cohort_id=cohort_id,
            data=data,
            organization_id=current_user.organization_id,
            actor_id=current_user.id,
        )
    except ValueError as e:
        raise _refusal(e)

    await log_audit_event(
        db=db,
        event_type="course_cohort_shifted",
        event_category="training",
        severity="info",
        event_data={
            "cohort_id": str(cohort_id),
            "days": data.days,
            "classes_moved": moved,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return CohortOperationResult(success_count=moved)


@router.post("/{cohort_id}/cancel", response_model=CourseCohortResponse)
async def cancel_cohort(
    cohort_id: UUID,
    data: CohortClassCancel,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Cancel a cohort and all of its remaining classes

    Events are cancelled, never deleted, so members who RSVP'd see the
    cancellation rather than the classes silently disappearing.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = CourseCohortService(db)
    try:
        cohort = await service.cancel_cohort(
            cohort_id=cohort_id,
            reason=data.reason,
            organization_id=current_user.organization_id,
            actor_id=current_user.id,
        )
    except ValueError as e:
        raise _refusal(e)

    await log_audit_event(
        db=db,
        event_type="course_cohort_cancelled",
        event_category="training",
        severity="warning",
        event_data={"cohort_id": str(cohort_id), "reason": data.reason},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return _cohort_response(
        cohort,
        **await service.cohort_summary(cohort, current_user.organization_id),
    )


@router.post(
    "/{cohort_id}/classes",
    response_model=CourseCohortClassResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_cohort_class(
    cohort_id: UUID,
    data: CohortAdHocClassCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Add a class that was never on the syllabus (make-up sessions, add-ons)

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = CourseCohortService(db)
    try:
        cohort_class = await service.add_ad_hoc_class(
            cohort_id=cohort_id,
            data=data,
            organization_id=current_user.organization_id,
            actor_id=current_user.id,
        )
    except ValueError as e:
        raise _refusal(e)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )
    await _audit(
        db,
        current_user,
        "course_cohort_class_added",
        cohort_id,
        class_id=str(cohort_class.id),
        scheduled_start=cohort_class.scheduled_start.isoformat(),
    )
    return _class_response(
        cohort_class,
        class_course_name=await service.class_course_name(
            cohort_class, current_user.organization_id
        ),
    )


@router.patch(
    "/{cohort_id}/classes/{cohort_class_id}",
    response_model=CourseCohortClassResponse,
)
async def reschedule_cohort_class(
    cohort_id: UUID,
    cohort_class_id: UUID,
    data: CohortClassReschedule,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Move one class — the linked event moves with it, RSVPs are preserved

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = CourseCohortService(db)
    try:
        cohort_class = await service.reschedule_class(
            cohort_class_id=cohort_class_id,
            data=data,
            organization_id=current_user.organization_id,
            actor_id=current_user.id,
            cohort_id=cohort_id,
        )
    except ValueError as e:
        raise _refusal(e)

    await _audit(
        db,
        current_user,
        "course_cohort_class_rescheduled",
        cohort_id,
        class_id=str(cohort_class_id),
        scheduled_start=data.scheduled_start.isoformat(),
        scheduled_end=data.scheduled_end.isoformat(),
    )
    return _class_response(
        cohort_class,
        class_course_name=await service.class_course_name(
            cohort_class, current_user.organization_id
        ),
    )


@router.post(
    "/{cohort_id}/classes/{cohort_class_id}/cancel",
    response_model=CourseCohortClassResponse,
)
async def cancel_cohort_class(
    cohort_id: UUID,
    cohort_class_id: UUID,
    data: CohortClassCancel,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Cancel one class — the event is cancelled, not deleted

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = CourseCohortService(db)
    try:
        cohort_class = await service.cancel_class(
            cohort_class_id=cohort_class_id,
            reason=data.reason,
            organization_id=current_user.organization_id,
            actor_id=current_user.id,
            cohort_id=cohort_id,
        )
    except ValueError as e:
        raise _refusal(e)

    await log_audit_event(
        db=db,
        event_type="course_cohort_class_cancelled",
        event_category="training",
        severity="info",
        event_data={
            "cohort_id": str(cohort_id),
            "class_id": str(cohort_class_id),
            "reason": data.reason,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return _class_response(
        cohort_class,
        class_course_name=await service.class_course_name(
            cohort_class, current_user.organization_id
        ),
    )


@router.post("/{cohort_id}/members", response_model=CohortOperationResult)
async def add_cohort_members(
    cohort_id: UUID,
    data: CohortMemberAdd,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Add members to a cohort's roster

    Members are enrolled in the linked pipeline and RSVP'd to every remaining
    class. A member who cannot be enrolled is still added to the roster and
    reported in ``warnings``.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = CourseCohortService(db)
    try:
        added, warnings = await service.add_members(
            cohort_id=cohort_id,
            data=data,
            organization_id=current_user.organization_id,
            actor_id=current_user.id,
        )
    except ValueError as e:
        raise _refusal(e)
    if added:
        await _audit(
            db,
            current_user,
            "course_cohort_members_added",
            cohort_id,
            member_ids=added,
        )
    return CohortOperationResult(success_count=len(added), warnings=warnings)


@router.delete("/{cohort_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_cohort_member(
    cohort_id: UUID,
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Withdraw a member from a cohort's roster

    Soft: the pipeline enrollment and any credit already earned are kept.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = CourseCohortService(db)
    try:
        await service.remove_member(
            cohort_id=cohort_id,
            user_id=user_id,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise _refusal(e)
    await _audit(
        db,
        current_user,
        "course_cohort_member_withdrawn",
        cohort_id,
        member_id=str(user_id),
    )


def _missed_class_response(entry: dict, hidden: set[str]) -> CohortMissedClassResponse:
    cohort_class = entry["cohort_class"]
    resolution = entry.get("resolution")
    makeup = entry.get("makeup_class")
    return CohortMissedClassResponse(
        cohort_class_id=cohort_class.id,
        sequence=cohort_class.sequence,
        # The class copied its title from an event that may now be restricted;
        # the officer deciding the make-up sees only the busy block's name,
        # as on the cohort page.
        title=(
            PRIVATE_MEETING_TITLE
            if str(cohort_class.event_id) in hidden
            else cohort_class.title
        ),
        scheduled_start=cohort_class.scheduled_start,
        scheduled_end=cohort_class.scheduled_end,
        credit_hours=cohort_class.credit_hours,
        resolution=(
            resolution.resolution.value
            if resolution is not None and hasattr(resolution.resolution, "value")
            else (resolution.resolution if resolution is not None else None)
        ),
        pending=entry["pending"],
        training_record_id=resolution.training_record_id if resolution else None,
        makeup_class_id=resolution.makeup_class_id if resolution else None,
        makeup_scheduled_start=makeup.scheduled_start if makeup else None,
        makeup_status=(
            makeup.status.value if makeup and hasattr(makeup.status, "value") else None
        ),
        recorded_at=resolution.recorded_at if resolution else None,
    )


async def _missed_class_responses(
    db: AsyncSession, entries: List[dict]
) -> List[CohortMissedClassResponse]:
    hidden = await hidden_event_ids(db, (e["cohort_class"].event_id for e in entries))
    return [_missed_class_response(e, hidden) for e in entries]


async def _missed_entry(
    service: CourseCohortService, cohort_id: UUID, user_id: UUID, class_id, org_id
) -> dict:
    entries = await service.list_missed_classes(cohort_id, user_id, org_id)
    return next(e for e in entries if e["cohort_class"].id == str(class_id))


@router.get(
    "/{cohort_id}/members/{user_id}/missed-classes",
    response_model=List[CohortMissedClassResponse],
)
async def list_missed_classes(
    cohort_id: UUID,
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Classes held before a member joined the cohort, and what was decided

    A member added to a running cohort is RSVP'd only to classes still to come.
    Each class before they joined needs a decision: credit it, or schedule a
    make-up session for them.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = CourseCohortService(db)
    try:
        entries = await service.list_missed_classes(
            cohort_id, user_id, current_user.organization_id
        )
    except ValueError as e:
        raise _refusal(e)
    return await _missed_class_responses(db, entries)


@router.post(
    "/{cohort_id}/members/{user_id}/missed-classes/{cohort_class_id}/credit",
    response_model=CohortMissedClassDecisionResult,
)
async def credit_missed_class(
    cohort_id: UUID,
    user_id: UUID,
    cohort_class_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Credit a late joiner for a class held before they joined

    Writes a completed training record for the class and, when the class feeds
    a pipeline requirement, applies it to the member's enrollment.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = CourseCohortService(db)
    try:
        _, record, warnings = await service.credit_missed_class(
            cohort_id,
            user_id,
            cohort_class_id,
            current_user.organization_id,
            current_user.id,
        )
    except ValueError as e:
        raise _refusal(e)

    await log_audit_event(
        db=db,
        event_type="course_cohort_missed_class_credited",
        event_category="training",
        severity="info",
        event_data={
            "cohort_id": str(cohort_id),
            "member_id": str(user_id),
            "class_id": str(cohort_class_id),
            "training_record_id": str(record.id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    entry = await _missed_entry(
        service, cohort_id, user_id, cohort_class_id, current_user.organization_id
    )
    (missed,) = await _missed_class_responses(db, [entry])
    return CohortMissedClassDecisionResult(missed_class=missed, warnings=warnings)


@router.post(
    "/{cohort_id}/members/{user_id}/missed-classes/{cohort_class_id}/makeup",
    response_model=CohortMissedClassDecisionResult,
)
async def schedule_makeup_class(
    cohort_id: UUID,
    user_id: UUID,
    cohort_class_id: UUID,
    data: CohortMakeupCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Schedule a make-up session for one late joiner

    Copies the missed class onto a new date and RSVPs only this member. It is
    credited like any class, when its attendance is finalized.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = CourseCohortService(db)
    try:
        _, makeup = await service.schedule_makeup_class(
            cohort_id,
            user_id,
            cohort_class_id,
            data,
            current_user.organization_id,
            current_user.id,
        )
    except ValueError as e:
        raise _refusal(e)

    await log_audit_event(
        db=db,
        event_type="course_cohort_makeup_scheduled",
        event_category="training",
        severity="info",
        event_data={
            "cohort_id": str(cohort_id),
            "member_id": str(user_id),
            "class_id": str(cohort_class_id),
            "makeup_class_id": str(makeup.id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    entry = await _missed_entry(
        service, cohort_id, user_id, cohort_class_id, current_user.organization_id
    )
    (missed,) = await _missed_class_responses(db, [entry])
    return CohortMissedClassDecisionResult(missed_class=missed)
