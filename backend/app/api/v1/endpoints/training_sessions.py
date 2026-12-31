"""
Training Session API Endpoints

Endpoints for creating and managing training sessions and approvals.
"""

from datetime import datetime
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.attendance_lock import attendance_lock_http_error
from app.api.dependencies import (
    AtStation,
    PaginationParams,
    get_current_user,
    require_permission,
    user_has_permission,
)
from app.api.draft_visibility import can_see_draft_of_type, event_visible_clause
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.event import Event
from app.models.training import TrainingApproval, TrainingSession
from app.models.user import User
from app.schemas.training_session import (
    MandatoryTiersRequest,
    MandatoryTiersResponse,
    RecurringTrainingSessionCreate,
    TrainingApprovalRequest,
    TrainingApprovalResponse,
    TrainingApprovalSummary,
    TrainingSessionAttach,
    TrainingSessionAttendanceRequirements,
    TrainingSessionCreate,
    TrainingSessionLinkageUpdate,
    TrainingSessionResponse,
    UnmappedRequirementResponse,
)
from app.services.training_session_service import (
    TRAINING_DETAILS_EXIST,
    TrainingSessionService,
)
from app.utils.org_scoping import assert_current_members

router = APIRouter()


def _session_error(error: str) -> HTTPException:
    """Map a session service error onto the right HTTP status.

    A closed event (the attendance lock) and a second set of training details
    are conflicts with the event's state, not bad requests; the lock's
    sentinel prefix is stripped so the client shows only the sentence.
    """
    locked = attendance_lock_http_error(error)
    if locked is not None:
        return locked
    if error == TRAINING_DETAILS_EXIST:
        return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=error)
    if error in ("Event not found", "Training session not found"):
        return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=error)
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=error)


def _session_response(
    ts: TrainingSession,
    attendance_requirement_ids: Optional[list[str]] = None,
    counts_toward_attendance: bool = False,
) -> TrainingSessionResponse:
    """Build the response schema from a TrainingSession row.

    One shared constructor so every endpoint carries the same fields — the
    single-create endpoint predated the linkage columns and was still
    returning a response without them (and with counts_toward_certification
    silently defaulted to True).
    """
    return TrainingSessionResponse(
        id=ts.id,
        organization_id=ts.organization_id,
        event_id=ts.event_id,
        course_id=ts.course_id,
        category_id=ts.category_id,
        program_id=ts.program_id,
        phase_id=ts.phase_id,
        requirement_id=ts.requirement_id,
        attendance_requirement_ids=attendance_requirement_ids or [],
        counts_toward_attendance=counts_toward_attendance,
        course_name=ts.course_name,
        course_code=ts.course_code,
        training_type=ts.training_type.value,
        credit_hours=ts.credit_hours,
        instructor=ts.instructor,
        instructor_id=ts.instructor_id,
        co_instructors=ts.co_instructors,
        apparatus_id=ts.apparatus_id,
        issues_certification=ts.issues_certification,
        certification_number_prefix=ts.certification_number_prefix,
        issuing_agency=ts.issuing_agency,
        expiration_months=ts.expiration_months,
        counts_toward_certification=ts.counts_toward_certification,
        auto_create_records=ts.auto_create_records,
        require_completion_confirmation=ts.require_completion_confirmation,
        approval_deadline_days=ts.approval_deadline_days,
        is_finalized=ts.is_finalized,
        finalized_at=ts.finalized_at,
        finalized_by=ts.finalized_by,
        created_at=ts.created_at,
        updated_at=ts.updated_at,
        created_by=ts.created_by,
    )


async def _session_payload(
    service: TrainingSessionService, ts: TrainingSession
) -> TrainingSessionResponse:
    links = await service.attendance_requirement_ids([str(ts.id)])
    counted = await service.events_counting_toward_attendance(
        [str(ts.event_id)], ts.organization_id
    )
    return _session_response(ts, links.get(str(ts.id)), str(ts.event_id) in counted)


@router.post(
    "", response_model=TrainingSessionResponse, status_code=status.HTTP_201_CREATED
)
async def create_training_session(
    session_data: TrainingSessionCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Create a new training session

    This creates both an Event and a TrainingSession record.
    The event will have event_type='training' and include training-specific
    metadata in custom_fields.

    **Authentication required**
    **Requires permission: events.manage**
    """
    # A lead instructor is picked from current members only. Checked here
    # rather than in the service, which cohort generation also calls with
    # instructors saved on class templates.
    try:
        await assert_current_members(
            db,
            [session_data.instructor_id],
            current_user.organization_id,
            label="the lead instructor",
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    service = TrainingSessionService(db)

    training_session, error = await service.create_training_session(
        session_data=session_data,
        organization_id=current_user.organization_id,
        created_by=current_user.id,
    )

    if error or training_session is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="training_session_created",
        event_category="training",
        severity="info",
        event_data={
            "session_id": str(training_session.id),
            "course_name": training_session.course_name,
            "event_id": str(training_session.event_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return await _session_payload(service, training_session)


@router.post(
    "/recurring",
    response_model=list[TrainingSessionResponse],
    status_code=status.HTTP_201_CREATED,
)
async def create_recurring_training_session(
    session_data: RecurringTrainingSessionCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Create a recurring training session series

    Generates individual training session + event instances based on the
    recurrence pattern. Each instance can be independently managed.

    **Authentication required**
    **Requires permission: events.manage**
    """
    # A lead instructor is picked from current members only. Checked here
    # rather than in the service, which cohort generation also calls with
    # instructors saved on class templates.
    try:
        await assert_current_members(
            db,
            [session_data.instructor_id],
            current_user.organization_id,
            label="the lead instructor",
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    service = TrainingSessionService(db)

    training_sessions, error = await service.create_recurring_training_session(
        session_data=session_data,
        organization_id=current_user.organization_id,
        created_by=current_user.id,
    )

    if error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=error)

    await log_audit_event(
        db=db,
        event_type="training_session_recurring_created",
        event_category="training",
        severity="info",
        event_data={
            "session_count": len(training_sessions),
            "recurrence_pattern": session_data.recurrence_pattern,
            "first_session_id": (
                str(training_sessions[0].id) if training_sessions else None
            ),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    links = await service.attendance_requirement_ids(
        [str(ts.id) for ts in training_sessions]
    )
    counted = await service.events_counting_toward_attendance(
        [str(ts.event_id) for ts in training_sessions],
        current_user.organization_id,
    )
    return [
        _session_response(ts, links.get(str(ts.id)), str(ts.event_id) in counted)
        for ts in training_sessions
    ]


@router.get("/by-event/{event_id}", response_model=Optional[TrainingSessionResponse])
async def get_training_session_by_event(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get the training session attached to an event

    Lets the event detail page resolve an event's training session (and its
    requirement/program links). Read-only, so any authenticated member of the
    organization may call it.

    Answers `200` with a `null` body when the event has no training session
    (a plain event, or one made before sessions existed). The page asks this
    question for every event it opens, so a `404` here put a red error line in
    the browser console each time for an ordinary answer. An id that names no
    event in the caller's organization gets the same `null`, as the `404` did
    not tell the two cases apart either.

    **Authentication required**
    """
    service = TrainingSessionService(db)
    training_session = await service.get_session_by_event(
        event_id=event_id,
        organization_id=current_user.organization_id,
    )

    if not training_session:
        return None

    # A draft event's session is hidden from a caller who may not see the
    # draft (draft_visibility), as the event itself is (ADV-5): the same null an
    # event with no session answers. The type is read only for a draft.
    if not user_has_permission(current_user, "events.manage"):
        in_org = (
            Event.id == str(event_id),
            Event.organization_id == str(current_user.organization_id),
        )
        is_draft = (
            await db.execute(select(Event.is_draft).where(*in_org))
        ).scalar_one_or_none()
        if is_draft:
            event_type = (
                await db.execute(select(Event.event_type).where(*in_org))
            ).scalar_one_or_none()
            if not can_see_draft_of_type(event_type, current_user):
                return None

    return await _session_payload(service, training_session)


@router.post(
    "/by-event/{event_id}",
    response_model=TrainingSessionResponse,
    status_code=status.HTTP_201_CREATED,
)
async def attach_training_details(
    event_id: UUID,
    details: TrainingSessionAttach,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Attach training details to an existing Training event

    For a Training event made from Events → Create Event: picking a course,
    category, training type or program requirement attaches a training
    session, which files the attendance credit under them when attendance is
    finalized. Refused (409) once attendance is finalized — reopen it first —
    or when the event already has details.

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = TrainingSessionService(db)
    training_session, error = await service.attach_session_to_event(
        event_id=event_id,
        details=details,
        organization_id=current_user.organization_id,
        created_by=current_user.id,
    )

    if error or training_session is None:
        raise _session_error(error or "An unexpected error occurred")

    await log_audit_event(
        db=db,
        event_type="training_session_updated",
        event_category="training",
        severity="info",
        event_data={
            "session_id": str(training_session.id),
            "event_id": str(event_id),
            "action": "attached",
            "fields": sorted(details.model_dump(exclude_none=True).keys()),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return await _session_payload(service, training_session)


@router.post("/mandatory-tiers", response_model=MandatoryTiersResponse)
async def get_mandatory_tiers(
    body: MandatoryTiersRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("events.manage", "training.manage")
    ),
):
    """
    Who an event counting toward these attendance requirements is mandatory for

    The training-event form's pre-fill for "Mandatory for": the membership
    tiers whose members the requirements grade, "All members" when one
    applies to everyone, and a note for each requirement no tier stands for.
    Reads only; a POST because the requirement list is a body.

    **Authentication required**
    **Requires permission: events.manage or training.manage**
    """
    tiers, error = await TrainingSessionService(db).mandatory_tiers(
        body.requirement_ids, current_user.organization_id
    )
    if error or tiers is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "An unexpected error occurred",
        )
    return MandatoryTiersResponse(
        everyone=tiers.everyone,
        tier_ids=tiers.tier_ids,
        unmapped=[
            UnmappedRequirementResponse(
                requirement_id=u.requirement_id,
                name=u.name,
                reason=u.reason,
                applies_to_no_one=u.applies_to_no_one,
            )
            for u in tiers.unmapped
        ],
        source_ids=tiers.source_ids,
    )


@router.get(
    "/by-event/{event_id}/approval",
    response_model=Optional[TrainingApprovalSummary],
)
async def get_event_training_approval(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("events.manage", "training.manage")
    ),
):
    """
    Where a Training event's attendance approval stands

    For the event page: whether finalized credit is waiting on a training
    officer, and — only for a caller who can approve it (training.manage) and
    only while it is pending — the approval link's token, so they can go
    straight to the review. Answers `200` with a `null` body when the event has
    no approval (most events have none, and the event page asks for every one;
    a `404` put a red console error on each).

    **Authentication required**
    **Requires permission: events.manage or training.manage**
    """
    summary = await TrainingSessionService(db).get_approval_summary_for_event(
        event_id=event_id,
        organization_id=current_user.organization_id,
        include_token=user_has_permission(current_user, "training.manage"),
    )
    if summary is None:
        return None
    return TrainingApprovalSummary(**summary)


@router.patch("/{training_session_id}", response_model=TrainingSessionResponse)
async def update_training_session_linkage(
    training_session_id: UUID,
    updates: TrainingSessionLinkageUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Update a training session's course, type and requirement/program links

    Omitted fields are left untouched; explicit nulls clear a link. A change
    applies the next time the event's attendance is finalized, which rewrites
    the members' records under it; while attendance is finalized it is
    refused (409) — reopen attendance first.

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = TrainingSessionService(db)

    training_session, error = await service.update_session_linkage(
        training_session_id=training_session_id,
        updates=updates,
        organization_id=current_user.organization_id,
    )

    if error or training_session is None:
        raise _session_error(error or "An unexpected error occurred")

    await log_audit_event(
        db=db,
        event_type="training_session_updated",
        event_category="training",
        severity="info",
        event_data={
            "session_id": str(training_session_id),
            "action": "linkage_updated",
            "fields": sorted(updates.model_dump(exclude_unset=True).keys()),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return await _session_payload(service, training_session)


@router.put(
    "/{training_session_id}/attendance-requirements",
    response_model=TrainingSessionResponse,
)
async def set_session_attendance_requirements(
    training_session_id: UUID,
    body: TrainingSessionAttendanceRequirements,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Set the attendance requirements a training session counts toward

    Replaces the session's whole set; an empty list makes it optional. Allowed
    whether or not attendance is finalized, since the link changes only how
    the session is graded, never a record it wrote. Every id must name a
    session-attendance requirement in the caller's organization.

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = TrainingSessionService(db)
    training_session, error = await service.set_attendance_requirements(
        training_session_id=training_session_id,
        requirement_ids=body.requirement_ids,
        organization_id=current_user.organization_id,
    )
    if error or training_session is None:
        raise _session_error(error or "An unexpected error occurred")

    await log_audit_event(
        db=db,
        event_type="training_session_updated",
        event_category="training",
        severity="info",
        event_data={
            "session_id": str(training_session_id),
            "action": "attendance_requirements_set",
            "requirement_ids": sorted(str(r) for r in body.requirement_ids),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return await _session_payload(service, training_session)


@router.post("/{training_session_id}/finalize")
async def finalize_training_session(
    training_session_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Finalize a training session after the event ends

    Finalizes the session's event attendance, exactly as Finalize Attendance
    on the event page does: the event is closed, members are credited, and a
    session that requires confirmation leaves an approval for training
    officers, who are emailed. Returns the approval that finalize issued.

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = TrainingSessionService(db)

    approval, error = await service.finalize_training_session(
        training_session_id=training_session_id,
        organization_id=current_user.organization_id,
        finalized_by=current_user.id,
        can_manage_training=user_has_permission(current_user, "training.manage"),
    )

    if error or approval is None:
        # Only the lock refusal is remapped. Everything else keeps this
        # route's 400: two of its "not found" returns come after the event's
        # finalize has committed, and a 404 would tell the caller nothing
        # happened.
        message = error or "An unexpected error occurred"
        raise attendance_lock_http_error(message) or HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=message
        )

    await log_audit_event(
        db=db,
        event_type="training_session_updated",
        event_category="training",
        severity="info",
        event_data={
            "session_id": str(training_session_id),
            "action": "finalized",
            "approval_id": str(approval.id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return {
        "message": "Training session finalized successfully",
        "approval_id": approval.id,
        "approval_deadline": approval.approval_deadline,
    }


class TrainingSessionReopenRequest(BaseModel):
    """Request body for reopening a finalized training session."""

    reason: Optional[str] = Field(
        None,
        max_length=500,
        description="Why the session is being reopened; recorded on the audit entry.",
    )


@router.post("/{training_session_id}/reopen", response_model=TrainingSessionResponse)
async def reopen_training_session(
    training_session_id: UUID,
    body: TrainingSessionReopenRequest = TrainingSessionReopenRequest(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.reopen_attendance")),
):
    """
    Reopen a finalized training session so it can be corrected and re-finalized.

    Behind the same permission as reopening event attendance, and for the same
    reason: finalizing feeds training records, certifications and pipeline
    progress, so undoing it is a department leader's call rather than part of
    the events.manage grant that finalized it.

    **Authentication required**
    **Requires permission: events.reopen_attendance**
    """
    service = TrainingSessionService(db)

    training_session, error = await service.reopen_training_session(
        training_session_id=training_session_id,
        organization_id=current_user.organization_id,
    )

    if error or training_session is None:
        raise HTTPException(
            status_code=(
                status.HTTP_404_NOT_FOUND
                if error == "Training session not found"
                else status.HTTP_409_CONFLICT
            ),
            detail=error or "An unexpected error occurred",
        )

    await log_audit_event(
        db=db,
        event_type="training_session_reopened",
        event_category="training",
        severity="warning",
        event_data={
            "session_id": str(training_session_id),
            "action": "reopened",
            "reason": (body.reason or "").strip() or None,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return await _session_payload(service, training_session)


@router.get("/approve/{token}", response_model=TrainingApprovalResponse)
async def get_training_approval(
    token: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
    at_station: AtStation = False,
):
    """
    Get training approval data by token

    Returns the roster (attendee names/emails) for an officer to review
    before approving. Requires an authenticated officer in the approval's
    organization — the token alone is not sufficient. Because the response
    contains attendee PII, it is restricted to training officers, and at a
    shared station the emails are left blank.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = TrainingSessionService(db)

    approval_data, error = await service.get_training_approval_by_token(
        token=token,
        organization_id=current_user.organization_id,
    )

    if error or approval_data is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "An unexpected error occurred",
        )

    response = TrainingApprovalResponse(**approval_data)
    if at_station:
        for attendee in response.attendees:
            attendee.user_email = ""
    return response


@router.post("/approve/{token}")
async def submit_training_approval(
    token: str,
    approval_data: TrainingApprovalRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Submit training approval with time adjustments

    Training officers can approve attendance times, adjust check-in/check-out times,
    or override durations for individual members.

    The same permission as the roster behind it (GET): approving is the
    training officer's call, and an approver who cannot open the roster cannot
    review what they are approving.

    **Authentication required**
    **Requires permission: training.manage**
    """
    service = TrainingSessionService(db)

    success, error = await service.submit_training_approval(
        token=token,
        attendees=approval_data.attendees,
        approval_notes=approval_data.approval_notes,
        approved_by=current_user.id,
        organization_id=current_user.organization_id,
        can_manage_training=user_has_permission(current_user, "training.manage"),
    )

    if error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=error)

    approval_id = (
        await db.execute(
            select(TrainingApproval.id).where(
                TrainingApproval.approval_token == token,
                TrainingApproval.organization_id == str(current_user.organization_id),
            )
        )
    ).scalar_one_or_none()

    await log_audit_event(
        db=db,
        event_type="training_session_approved",
        event_category="training",
        severity="info",
        # The token is the approval link's secret; the audit log names the
        # approval by id instead of copying it into a table more people read.
        event_data={
            "approval_id": approval_id,
            "attendee_count": len(approval_data.attendees),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return {
        "message": "Training approval submitted successfully",
        "status": "approved",
    }


@router.get("/calendar")
async def list_training_sessions_calendar(
    start_after: datetime | None = Query(
        None, description="Filter sessions starting after this datetime"
    ),
    start_before: datetime | None = Query(
        None, description="Filter sessions starting before this datetime"
    ),
    training_type: str | None = Query(None, description="Filter by training type"),
    include_finalized: bool = Query(True, description="Include finalized sessions"),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    List training sessions with calendar-relevant event data.

    Returns training sessions joined with their linked Events so the calendar
    can display dates, times, locations, and training metadata together.

    Training events show on the organization calendar alongside other events
    but can be filtered by hall coordinators via the events endpoint's
    `exclude_event_types=training` parameter.

    A draft event's session is listed only to a caller who may see the draft:
    `events.manage`, or `training.manage` for a Training event.

    **Authentication required**
    """
    query = (
        select(TrainingSession)
        .join(Event, TrainingSession.event_id == Event.id)
        .where(TrainingSession.organization_id == str(current_user.organization_id))
        .where(Event.is_cancelled.is_(False))
        .options(selectinload(TrainingSession.event))
    )
    # A draft's title and time are for those who may see the draft itself
    # (owner decision 2026-11-23), the same rule GET /events/{id} applies.
    visible = event_visible_clause(current_user)
    if visible is not None:
        query = query.where(visible)

    if start_after:
        query = query.where(Event.start_datetime >= start_after)
    if start_before:
        query = query.where(Event.start_datetime <= start_before)
    if training_type:
        query = query.where(TrainingSession.training_type == training_type)
    if not include_finalized:
        query = query.where(TrainingSession.is_finalized.is_(False))

    query = query.order_by(Event.start_datetime)
    query = query.offset(pagination.skip).limit(pagination.limit)

    result = await db.execute(query)
    sessions = list(result.scalars().all())

    calendar_items = []
    for session in sessions:
        event = session.event
        if not event:
            continue

        calendar_items.append(
            {
                "session_id": str(session.id),
                "event_id": str(session.event_id),
                "title": event.title,
                "course_name": session.course_name,
                "course_code": session.course_code,
                "training_type": (
                    session.training_type.value if session.training_type else None
                ),
                "credit_hours": session.credit_hours,
                "instructor": session.instructor,
                "start_datetime": (
                    event.start_datetime.isoformat() if event.start_datetime else None
                ),
                "end_datetime": (
                    event.end_datetime.isoformat() if event.end_datetime else None
                ),
                "location": event.location,
                "location_id": str(event.location_id) if event.location_id else None,
                "is_mandatory": event.is_mandatory,
                "is_finalized": session.is_finalized,
                "issues_certification": session.issues_certification,
                "requires_rsvp": event.requires_rsvp,
                "max_attendees": event.max_attendees,
            }
        )

    return {
        "count": len(calendar_items),
        "sessions": calendar_items,
    }
