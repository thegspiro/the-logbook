"""
Medical Screening API Endpoints

Endpoints for managing medical screening requirements, records,
and compliance tracking for active members and prospective members.
"""

from typing import List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from fastapi.exceptions import RequestValidationError
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    PaginationParams,
    get_current_user,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.membership_pipeline import ProspectiveMember
from app.models.user import User
from app.schemas.medical_screening import (
    NARRATIVE_FIELDS,
    ComplianceRoster,
    ComplianceRosterFilter,
    ComplianceSummary,
    ExpiringScreening,
    MedicalScreeningSettings,
    MyAppointmentSet,
    MyComplianceSummary,
    MyScreeningComplete,
    MyScreeningCompleted,
    MyScreenings,
    ScreeningBirthdaySet,
    ScreeningChargeResponse,
    ScreeningChargeUpdate,
    ScreeningInfoPageResponse,
    ScreeningInfoPageUpdate,
    ScreeningLongGap,
    ScreeningLongGapDecision,
    ScreeningPosition,
    ScreeningRecordCreate,
    ScreeningRecordResponse,
    ScreeningRecordUpdate,
    ScreeningRequirementCreate,
    ScreeningRequirementResponse,
    ScreeningRequirementUpdate,
    ScreeningStandardResponse,
    ScreeningSubjects,
    ShiftClearanceResponse,
    StandardAdoption,
    StandardAdoptionResult,
    StandardComponentResponse,
)
from app.services.medical_screening_service import (
    MedicalScreeningService,
    PositionCostError,
    PositionScopeError,
)
from app.services.screening_awaiting_reminders import (
    FollowUpState,
    notify_follow_up,
)
from app.services.screening_birthdays import add_birthday
from app.services.screening_due_rule import DueRuleError
from app.services.screening_info_page_service import ScreeningInfoPageService
from app.services.screening_long_gaps import list_long_gaps, set_long_gap
from app.services.screening_member_view import get_member_view, set_member_view
from app.services.screening_schedule_notice_service import (
    NoticeOutcome,
    ScheduleState,
    ScreeningScheduleNotices,
)
from app.services.screening_self_service import ScreeningSelfService
from app.services.screening_standards import (
    STANDARDS,
    StandardAdoptionConflict,
    adopt_components,
    adopted_components,
)
from app.services.seat_clearance_service import shift_seat_clearance
from app.utils.org_scoping import is_in_org

router = APIRouter()


def _position_cost_refusal(exc: PositionCostError) -> RequestValidationError:
    # A 422 on the refused row, in the shape of any other validation failure,
    # so the requirement form flags that row and an edit saves the rest.
    return RequestValidationError(
        [
            {
                "loc": ("body", "position_costs", exc.index, "position"),
                "msg": str(exc),
                "type": "value_error",
            }
        ]
    )


def _position_scope_refusal(exc: PositionScopeError) -> RequestValidationError:
    return RequestValidationError(
        [
            {
                "loc": ("body", "applies_to_roles"),
                "msg": str(exc),
                "type": "value_error",
            }
        ]
    )


def _due_rule_refusal(exc: DueRuleError) -> RequestValidationError:
    return RequestValidationError(
        [{"loc": ("body", exc.field), "msg": str(exc), "type": "value_error"}]
    )


async def _audit_phi_read(
    db: AsyncSession,
    current_user: User,
    event_type: str,
    event_data: dict,
) -> None:
    """Record one audit event for a read that returned screening PHI (MS-12).

    HIPAA's audit-control standard (§164.312(b)) covers access to PHI, not only
    changes to it, so who opened a member's drug-screening or psychological
    result has to be answerable after the fact. Owner decision: one event per
    request, naming the subject(s) returned or the filter used — not one per
    row, which would flood the log from the list views loaded on every visit.

    Committed here rather than left to the session teardown so the entry is
    written before the PHI response leaves the server.
    """
    await log_audit_event(
        db=db,
        event_type=event_type,
        event_category="medical_screening",
        severity="info",
        event_data=event_data,
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()


def can_view_narrative(user: User) -> bool:
    """Whether ``user`` may read a screening record's clinical narrative (MS-14).

    ``medical_screening.view_details`` is the grant for it. ``.manage`` reads
    it too: the edit form that writes the narrative has to show it, and one
    that could not would send the fields back blank and erase them.
    """
    return user_has_permission(
        user, "medical_screening.view_details"
    ) or user_has_permission(user, "medical_screening.manage")


def _record_response(record, narrative: bool) -> ScreeningRecordResponse:
    """A record as the caller may see it: narrative nulled without the grant."""
    response = ScreeningRecordResponse.model_validate(record)
    if narrative:
        return response
    return response.model_copy(update=dict.fromkeys(NARRATIVE_FIELDS))


def _subjects_of(rows) -> dict:
    """The distinct members and prospects a list response discloses."""
    return {
        "subject_user_ids": sorted({str(r.user_id) for r in rows if r.user_id}),
        "subject_prospect_ids": sorted(
            {str(r.prospect_id) for r in rows if r.prospect_id}
        ),
    }


# --- Screening Requirements ---


@router.get(
    "/requirements",
    response_model=List[ScreeningRequirementResponse],
)
async def list_requirements(
    is_active: Optional[bool] = Query(None),
    screening_type: Optional[str] = Query(None),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.view")),
):
    """List screening requirements for the current organization."""
    service = MedicalScreeningService(db)
    requirements = await service.list_requirements(
        organization_id=current_user.organization_id,
        is_active=is_active,
        screening_type=screening_type,
        skip=pagination.skip,
        limit=pagination.limit,
    )
    return await service.present_requirements(
        current_user.organization_id, requirements
    )


@router.get(
    "/requirements/{requirement_id}",
    response_model=ScreeningRequirementResponse,
)
async def get_requirement(
    requirement_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.view")),
):
    """Get a single screening requirement."""
    service = MedicalScreeningService(db)
    requirement = await service.get_requirement(
        requirement_id, current_user.organization_id
    )
    if not requirement:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Screening requirement not found",
        )
    (presented,) = await service.present_requirements(
        current_user.organization_id, [requirement]
    )
    return presented


@router.post(
    "/requirements",
    response_model=ScreeningRequirementResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_requirement(
    data: ScreeningRequirementCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.manage")),
):
    """Create a new screening requirement."""
    service = MedicalScreeningService(db)
    try:
        requirement = await service.create_requirement(
            organization_id=current_user.organization_id,
            data=data,
        )
    except PositionCostError as exc:
        raise _position_cost_refusal(exc) from exc
    except PositionScopeError as exc:
        raise _position_scope_refusal(exc) from exc
    except DueRuleError as exc:
        raise _due_rule_refusal(exc) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(exc),
        )
    await log_audit_event(
        db=db,
        event_type="medical_screening.requirement_created",
        event_category="medical_screening",
        severity="info",
        event_data={"requirement_id": requirement.id, "requirement_name": data.name},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    (presented,) = await service.present_requirements(
        current_user.organization_id, [requirement]
    )
    return presented


@router.put(
    "/requirements/{requirement_id}",
    response_model=ScreeningRequirementResponse,
)
async def update_requirement(
    requirement_id: str,
    data: ScreeningRequirementUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.manage")),
):
    """Update a screening requirement."""
    service = MedicalScreeningService(db)
    try:
        requirement = await service.update_requirement(
            requirement_id, current_user.organization_id, data
        )
    except PositionCostError as exc:
        raise _position_cost_refusal(exc) from exc
    except PositionScopeError as exc:
        raise _position_scope_refusal(exc) from exc
    except DueRuleError as exc:
        raise _due_rule_refusal(exc) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(exc),
        )
    if not requirement:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Screening requirement not found",
        )
    await log_audit_event(
        db=db,
        event_type="medical_screening.requirement_updated",
        event_category="medical_screening",
        severity="info",
        event_data={"requirement_id": requirement_id},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    (presented,) = await service.present_requirements(
        current_user.organization_id, [requirement]
    )
    return presented


@router.delete(
    "/requirements/{requirement_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def delete_requirement(
    requirement_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.manage")),
):
    """Delete a screening requirement."""
    service = MedicalScreeningService(db)
    deleted = await service.delete_requirement(
        requirement_id, current_user.organization_id
    )
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Screening requirement not found",
        )
    await log_audit_event(
        db=db,
        event_type="medical_screening.requirement_deleted",
        event_category="medical_screening",
        severity="warning",
        event_data={"requirement_id": requirement_id},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()


# --- Screening Records ---


@router.get(
    "/records",
    response_model=List[ScreeningRecordResponse],
)
async def list_records(
    response: Response,
    user_id: Optional[str] = Query(None),
    prospect_id: Optional[str] = Query(None),
    screening_type: Optional[str] = Query(None),
    record_status: Optional[str] = Query(None, alias="status"),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.view")),
):
    """List screening records with optional filters, a page at a time.

    ``X-Total-Count`` carries the number of records matching the filters, so
    a caller can tell a full page from the last one (MS2-19).

    The clinical narrative (``NARRATIVE_FIELDS``) is null unless the caller
    holds ``medical_screening.view_details`` or ``.manage`` (MS-14).
    """
    service = MedicalScreeningService(db)
    records = await service.list_records(
        organization_id=current_user.organization_id,
        user_id=user_id,
        prospect_id=prospect_id,
        screening_type=screening_type,
        status=record_status,
        skip=pagination.skip,
        limit=pagination.limit,
    )
    total = await service.count_records(
        organization_id=current_user.organization_id,
        user_id=user_id,
        prospect_id=prospect_id,
        screening_type=screening_type,
        status=record_status,
    )
    response.headers["X-Total-Count"] = str(total)
    # Resolves the name fields the response schema promises (else the UI
    # shows "Unknown" for every row).
    await service.attach_record_names(current_user.organization_id, records)
    narrative = can_view_narrative(current_user)
    await _audit_phi_read(
        db,
        current_user,
        "medical_screening.records_viewed",
        {
            "filters": {
                "user_id": user_id,
                "prospect_id": prospect_id,
                # MS-18 (owner decision 2026-11-06): whether the list was
                # narrowed to one type, not which type. Beside a user_id
                # filter the value would name the member's screening in a
                # log that cannot be scrubbed later (it is hash-chained).
                "screening_type_filtered": bool(screening_type),
                "status": record_status,
                "skip": pagination.skip,
                "limit": pagination.limit,
            },
            "record_count": len(records),
            "narrative_included": narrative,
            **_subjects_of(records),
        },
    )
    return [_record_response(record, narrative) for record in records]


@router.get(
    "/positions",
    response_model=List[ScreeningPosition],
)
async def list_positions(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.manage")),
):
    """The department's positions, for limiting or pricing a requirement.

    Names only. Served here rather than through ``/roles`` because that list
    needs positions.view, which whoever runs physicals need not hold.

    **Requires permission: medical_screening.manage**
    """
    service = MedicalScreeningService(db)
    return await service.list_positions(current_user.organization_id)


@router.get(
    "/subjects",
    response_model=ScreeningSubjects,
)
async def list_subjects(
    include_recorded: bool = Query(
        False,
        description=(
            "Also name everyone who already has a record, closed applicants "
            "and former members included"
        ),
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.manage")),
):
    """Members and prospects a new screening record can be filed against.

    Backs the member/prospect picker on the Add Record dialog and, with
    ``include_recorded``, the Records tab's Person filter. Names and ids only, nothing about anyone's screenings, so it is not audit-logged the way
    the PHI reads are.

    **Requires permission: medical_screening.manage**
    """
    service = MedicalScreeningService(db)
    return await service.list_subjects(
        current_user.organization_id, include_recorded=include_recorded
    )


@router.get(
    "/records/{record_id}",
    response_model=ScreeningRecordResponse,
)
async def get_record(
    record_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.view")),
):
    """Get a single screening record; narrative as on the list (MS-14)."""
    service = MedicalScreeningService(db)
    record = await service.get_record(record_id, current_user.organization_id)
    if not record:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Screening record not found",
        )
    await service.attach_record_names(current_user.organization_id, [record])
    narrative = can_view_narrative(current_user)
    await _audit_phi_read(
        db,
        current_user,
        "medical_screening.record_viewed",
        {
            "record_id": record.id,
            "record_user_id": record.user_id,
            "record_prospect_id": record.prospect_id,
            "narrative_included": narrative,
        },
    )
    return _record_response(record, narrative)


@router.post(
    "/records",
    response_model=ScreeningRecordResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_record(
    data: ScreeningRecordCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.manage")),
):
    """Create a new screening record."""
    service = MedicalScreeningService(db)
    try:
        record = await service.create_record(
            organization_id=current_user.organization_id,
            data=data,
            recorded_by=str(current_user.id),
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(exc),
        )
    await log_audit_event(
        db=db,
        event_type="medical_screening.record_created",
        event_category="medical_screening",
        severity="info",
        event_data={
            "record_id": record.id,
            "record_user_id": data.user_id,
            # No screening_type (MS-18, owner decision 2026-11-06): the type is
            # encrypted on the record, and the audit log is hash-chained, so a
            # type written here could never be removed.
            "self_recorded": record.self_recorded,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    await service.try_advance_pipeline_stage(
        record, current_user.organization_id, str(current_user.id)
    )
    if data.notify_member:
        await ScreeningScheduleNotices(db).notify(record)
    else:
        await ScreeningScheduleNotices(db).withheld(record)
    if data.notify_follow_up:
        await notify_follow_up(db, record)
    await service.attach_record_names(current_user.organization_id, [record])
    # Gated on .manage, which reads the narrative, so this never redacts; it
    # goes through the helper so no record response bypasses the rule.
    return _record_response(record, can_view_narrative(current_user))


@router.put(
    "/records/{record_id}",
    response_model=ScreeningRecordResponse,
)
async def update_record(
    record_id: str,
    data: ScreeningRecordUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.manage")),
):
    """Update a screening record."""
    service = MedicalScreeningService(db)
    # Read before the update so the confirmation email can tell a newly
    # scheduled or moved appointment from an edit that left it alone.
    existing = await service.get_record(record_id, current_user.organization_id)
    before = ScheduleState.of(existing) if existing else None
    follow_up_before = FollowUpState.of(existing) if existing else None
    try:
        record = await service.update_record(
            record_id,
            current_user.organization_id,
            data,
            reviewed_by=str(current_user.id),
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(exc),
        )
    if not record:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Screening record not found",
        )
    await log_audit_event(
        db=db,
        event_type="medical_screening.record_updated",
        event_category="medical_screening",
        severity="info",
        event_data={"record_id": record_id, "self_recorded": record.self_recorded},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    await service.try_advance_pipeline_stage(
        record, current_user.organization_id, str(current_user.id)
    )
    if data.notify_member:
        await ScreeningScheduleNotices(db).notify(record, before)
    else:
        await ScreeningScheduleNotices(db).withheld(record, before)
    if data.notify_follow_up:
        await notify_follow_up(db, record, follow_up_before)
    await service.attach_record_names(current_user.organization_id, [record])
    # Gated on .manage, which reads the narrative, so this never redacts; it
    # goes through the helper so no record response bypasses the rule.
    return _record_response(record, can_view_narrative(current_user))


#: Why a confirmation the officer asked for did not go.
_RESEND_REFUSALS = {
    NoticeOutcome.NOT_DUE: (
        status.HTTP_409_CONFLICT,
        "Only a screening scheduled for today or later has an appointment "
        "email to send again.",
    ),
    NoticeOutcome.SWITCHED_OFF: (
        status.HTTP_409_CONFLICT,
        "The Medical Screening Scheduled email is switched off in Email Templates.",
    ),
    NoticeOutcome.NO_MEMBER: (
        status.HTTP_409_CONFLICT,
        "This person is no longer a current member or an open applicant, so "
        "they were not emailed.",
    ),
    NoticeOutcome.OPTED_OUT: (
        status.HTTP_409_CONFLICT,
        "This person has no email address, or has turned these emails off, so "
        "they were not emailed.",
    ),
    NoticeOutcome.FAILED: (
        status.HTTP_502_BAD_GATEWAY,
        "The email could not be sent. Check the department's email settings "
        "and try again.",
    ),
}


@router.post(
    "/records/{record_id}/resend-notice",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def resend_schedule_notice(
    record_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.manage")),
):
    """Email the appointment and its link again, without changing the record.

    Requires ``medical_screening.manage``.
    """
    record = await MedicalScreeningService(db).get_record(
        record_id, current_user.organization_id
    )
    if not record:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Screening record not found",
        )
    outcome = await ScreeningScheduleNotices(db).resend(record)
    if outcome in _RESEND_REFUSALS:
        code, detail = _RESEND_REFUSALS[outcome]
        raise HTTPException(status_code=code, detail=detail)
    await log_audit_event(
        db=db,
        event_type="medical_screening.schedule_notice_resent",
        event_category="medical_screening",
        severity="info",
        event_data={"record_id": record_id},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()


@router.delete(
    "/records/{record_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def delete_record(
    record_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.manage")),
):
    """Delete a screening record.

    **Requires permission: medical_screening.manage**

    A visit a paid clinic invoice covers is refused with 400.
    """
    service = MedicalScreeningService(db)
    try:
        deleted = await service.delete_record(record_id, current_user.organization_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Screening record not found",
        )
    await log_audit_event(
        db=db,
        event_type="medical_screening.record_deleted",
        event_category="medical_screening",
        severity="warning",
        event_data={"record_id": record_id},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()


# --- Charges ---


@router.get(
    "/records/{record_id}/charge",
    response_model=Optional[ScreeningChargeResponse],
)
async def get_record_charge(
    record_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.manage")),
):
    """What a record's visit cost; null while the record records no visit.

    Carries the visit's date and cost and who paid, nothing about the
    screening itself (owner decision 2026-12-16).

    **Requires permission: medical_screening.manage**
    """
    service = MedicalScreeningService(db)
    record = await service.get_record(record_id, current_user.organization_id)
    if record is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Screening record not found",
        )
    charge = await service.get_charge(record_id, current_user.organization_id)
    # The charge says a named member had a visit on a day (MS-12): logged as
    # the record read beside it is.
    await _audit_phi_read(
        db,
        current_user,
        "medical_screening.charge_viewed",
        {
            "record_id": record_id,
            "record_user_id": record.user_id,
            "record_prospect_id": record.prospect_id,
        },
    )
    return ScreeningChargeResponse.model_validate(charge) if charge else None


@router.put(
    "/records/{record_id}/charge",
    response_model=ScreeningChargeResponse,
)
async def update_record_charge(
    record_id: str,
    data: ScreeningChargeUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.manage")),
):
    """Set one visit's own cost, or say whether the department or the member paid.

    Owner decision 2026-12-17: the screening officer can set a visit's cost
    apart from its requirement's prices. ``cost_override: null`` returns it to
    the price. Refused with 400 until the record says the visit took place.

    **Requires permission: medical_screening.manage**
    """
    service = MedicalScreeningService(db)
    try:
        charge = await service.update_charge(
            record_id, current_user.organization_id, data, str(current_user.id)
        )
    except LookupError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Screening record not found",
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(exc),
        )
    await log_audit_event(
        db=db,
        event_type="medical_screening.charge_updated",
        event_category="medical_screening",
        severity="info",
        event_data={
            "record_id": record_id,
            "cost_override": (
                str(charge.cost_override) if charge.cost_override is not None else None
            ),
            "paid_by": str(getattr(charge.paid_by, "value", charge.paid_by)),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    return ScreeningChargeResponse.model_validate(charge)


# --- Compliance ---


@router.get(
    "/compliance",
    response_model=ComplianceRoster,
)
async def get_compliance_roster(
    standing: Optional[ComplianceRosterFilter] = Query(
        None,
        description=(
            "Only rows with this standing: not_compliant (a requirement unmet — "
            "expired or never recorded), expiring_soon or compliant; or rows "
            "awaiting_result from the doctor, or with a missing_birthday"
        ),
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.view")),
):
    """The department's screening standing, one row per member and prospect.

    Graded by the same rule as ``GET /compliance/{user_id}``; counts only.

    **Authentication required**
    **Requires permission: medical_screening.view**
    """
    service = MedicalScreeningService(db)
    roster = await service.get_compliance_roster(
        organization_id=current_user.organization_id,
        standing=standing,
    )
    await _audit_phi_read(
        db,
        current_user,
        "medical_screening.compliance_roster_viewed",
        {
            "filters": {"standing": standing},
            "row_count": len(roster.rows),
            "subject_user_ids": sorted(
                r.subject_id for r in roster.rows if r.subject_type == "user"
            ),
            "subject_prospect_ids": sorted(
                r.subject_id for r in roster.rows if r.subject_type == "prospect"
            ),
        },
    )
    return roster


# Registered before "/compliance/{user_id}" so "me" is matched as this route
# and never captured as a user id by the admin route below it.
@router.get(
    "/compliance/me",
    response_model=MyComplianceSummary,
)
async def get_my_compliance(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Compliance counts for the signed-in member.

    Self-scoped by construction: the subject is taken from the authenticated
    session and the route accepts no id, so there is nothing for a caller to
    substitute. Reading anybody else's compliance still requires
    ``medical_screening.view`` on the route below.

    Returns counts only, never which screening or what it found — see
    ``MyComplianceSummary`` for why the dashboard is not given the detail.

    Not audit-logged, unlike the reads below (MS-12): it discloses nothing
    about anyone but the caller, and only counts at that, while the dashboard
    loads it on every visit.

    **Authentication required**
    """
    service = MedicalScreeningService(db)
    return await service.get_my_compliance_summary(
        organization_id=current_user.organization_id,
        user_id=current_user.id,
    )


@router.put("/birthdays", status_code=status.HTTP_204_NO_CONTENT)
async def set_missing_birthday(
    data: ScreeningBirthdaySet,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.manage")),
):
    """Add the birthday a birth-month requirement needs.

    Owner decision 2026-12-22: the physicals coordinator adds a missing one.
    Only a blank is filled; correcting a birthday stays with whoever edits
    member profiles, so 400 when one is already on file.

    **Requires permission: medical_screening.manage**
    """
    try:
        await add_birthday(
            db,
            str(current_user.organization_id),
            data.date_of_birth,
            user_id=data.user_id,
            prospect_id=data.prospect_id,
        )
    except LookupError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Member or applicant not found",
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(exc)
        )
    # Who was given a birthday, never the date.
    await log_audit_event(
        db=db,
        event_type="medical_screening.birthday_added",
        event_category="medical_screening",
        severity="info",
        event_data={"user_id": data.user_id, "prospect_id": data.prospect_id},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()


@router.get("/long-gaps", response_model=List[ScreeningLongGap])
async def get_long_gaps(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.approve_gap")),
):
    """New members whose first annual would fall more than 13 months after
    their entry screening. Names and dates only.

    **Requires permission: medical_screening.approve_gap**
    """
    gaps = await list_long_gaps(db, str(current_user.organization_id))
    await _audit_phi_read(
        db,
        current_user,
        "medical_screening.long_gaps_viewed",
        {"record_ids": sorted(gap.record_id for gap in gaps)},
    )
    return gaps


@router.put("/long-gaps/{record_id}", response_model=List[ScreeningLongGap])
async def decide_long_gap(
    record_id: str,
    data: ScreeningLongGapDecision,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.approve_gap")),
):
    """Allow a first annual more than 13 months after the entry screening, or
    withdraw that.

    **Requires permission: medical_screening.approve_gap**
    """
    org_id = str(current_user.organization_id)
    try:
        await set_long_gap(
            db, org_id, record_id, approved=data.approved, by=str(current_user.id)
        )
    except LookupError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="That member is no longer on this list",
        )
    await log_audit_event(
        db=db,
        event_type=(
            "medical_screening.long_gap_allowed"
            if data.approved
            else "medical_screening.long_gap_withdrawn"
        ),
        event_category="medical_screening",
        severity="info",
        event_data={"record_id": record_id},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    return await list_long_gaps(db, org_id)


# --- The member's own physicals (owner, 2026-12-07) ---
#
# Self-scoped by construction, like /compliance/me: the subject is the
# signed-in member and no route here accepts a member id, so there is nothing
# for a caller to substitute. The requirement id in the path is resolved
# through the member's own applicable requirements, which is its in-org check.
# Not audit-logged on read, as /compliance/me is not: it discloses nothing
# about anyone but the caller. Every write is audited.

_REQUIREMENT_NOT_FOUND = "Screening requirement not found"

_DETERMINATION_ONLY = (
    "Your department's medical officer arranges your screenings. "
    "Contact them to book or record one."
)


async def _refuse_when_determination_only(db: AsyncSession, user: User) -> None:
    """A member shown only their determination cannot see the requirements
    these writes address, so the department has kept them to its officers."""
    if await get_member_view(db, str(user.organization_id)) == "determination":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=_DETERMINATION_ONLY
        )


async def _my_screenings(db: AsyncSession, current_user: User) -> MyScreenings:
    """The member's own page, with a PHI-read event when it says what is needed.

    The follow-up text is the only clinical detail these reads carry, so the
    everyday visit without any is not logged (MS-12).
    """
    mine = await ScreeningSelfService(db).list_mine(
        str(current_user.organization_id), str(current_user.id)
    )
    disclosed = [i.requirement_id for i in mine.items if i.follow_up_needed]
    if disclosed:
        await _audit_phi_read(
            db,
            current_user,
            "medical_screening.my_follow_up_viewed",
            {
                "requirement_ids": disclosed,
                "subject_user_ids": [str(current_user.id)],
                "subject_prospect_ids": [],
            },
        )
    return mine


@router.get("/my/screenings", response_model=MyScreenings)
async def list_my_screenings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The signed-in member's screening requirements and appointments.

    Audit-logged as a PHI read when it says what a follow-up needs.

    **Authentication required**
    """
    return await _my_screenings(db, current_user)


@router.put(
    "/my/screenings/{requirement_id}/appointment",
    response_model=MyScreenings,
)
async def set_my_appointment(
    requirement_id: str,
    data: MyAppointmentSet,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Book, or move, the signed-in member's own appointment.

    With ``notify`` (the default), the member is emailed the confirmation and
    its calendar invite, as when an officer books it.

    **Authentication required**
    """
    await _refuse_when_determination_only(db, current_user)
    org_id = str(current_user.organization_id)
    service = ScreeningSelfService(db)
    try:
        saved = await service.set_appointment(
            org_id,
            str(current_user.id),
            requirement_id,
            data.scheduled_date,
            data.scheduled_time,
        )
    except LookupError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=_REQUIREMENT_NOT_FOUND
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(exc)
        )
    await log_audit_event(
        db=db,
        event_type=(
            "medical_screening.record_created"
            if saved.before is None
            else "medical_screening.record_updated"
        ),
        event_category="medical_screening",
        severity="info",
        event_data={
            "record_id": saved.record.id,
            "record_user_id": str(current_user.id),
            "self_recorded": saved.record.self_recorded,
            "self_service": "appointment",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    confirmation_sent: Optional[bool] = None
    if data.notify:
        outcome = await ScreeningScheduleNotices(db).notify(saved.record, saved.before)
        confirmation_sent = outcome in (
            NoticeOutcome.SENT,
            NoticeOutcome.ALREADY_SENT,
        )
    else:
        await ScreeningScheduleNotices(db).withheld(saved.record, saved.before)
    mine = await _my_screenings(db, current_user)
    return mine.model_copy(update={"confirmation_sent": confirmation_sent})


@router.post(
    "/my/screenings/{requirement_id}/complete",
    response_model=MyScreeningCompleted,
)
async def complete_my_screening(
    requirement_id: str,
    data: MyScreeningComplete,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Mark the signed-in member's own screening done.

    It waits on the doctor's result and is shown as self-recorded. With
    ``hours_start`` and ``hours_end``, the time is claimed as a pending
    admin-hours entry in the department's category for physicals.

    **Authentication required**
    """
    await _refuse_when_determination_only(db, current_user)
    org_id = str(current_user.organization_id)
    service = ScreeningSelfService(db)
    try:
        done = await service.mark_done(
            org_id,
            str(current_user.id),
            requirement_id,
            data.completed_date,
            data.hours_start,
            data.hours_end,
        )
    except LookupError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=_REQUIREMENT_NOT_FOUND
        )
    except ValueError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(exc)
        )
    await log_audit_event(
        db=db,
        event_type=(
            "medical_screening.record_created"
            if done.created
            else "medical_screening.record_updated"
        ),
        event_category="medical_screening",
        severity="info",
        event_data={
            "record_id": done.record.id,
            "record_user_id": str(current_user.id),
            "self_recorded": True,
            "self_service": "completed",
            "admin_hours_entry_id": done.hours_entry.id if done.hours_entry else None,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    # Done is not scheduled: a confirmation row left on the record would make
    # an officer's later re-schedule on that date report already-sent.
    await ScreeningScheduleNotices(db).withheld(done.record)
    mine = await _my_screenings(db, current_user)
    return MyScreeningCompleted(
        **mine.model_dump(), hours_claimed=done.hours_entry is not None
    )


@router.get("/my/records", response_model=List[ScreeningRecordResponse])
async def list_my_records(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The signed-in member's own screening records, with their clinical detail.

    Offered only when the department shows members their full record
    (``member_view`` is ``full``); otherwise 403. Self-scoped by
    construction, like the rest of ``/my``. Unlike the counts the other
    ``/my`` reads return, this carries clinical results and narrative, so it
    is audit-logged as a PHI read (MS-12): a session used by someone other
    than its member leaves a trace of what it opened.

    **Authentication required**
    """
    org_id = str(current_user.organization_id)
    if await get_member_view(db, org_id) != "full":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your department does not show members their screening records.",
        )
    service = MedicalScreeningService(db)
    records = await service.list_records(org_id, user_id=str(current_user.id))
    await service.attach_record_names(org_id, records)
    await _audit_phi_read(
        db,
        current_user,
        "medical_screening.my_records_viewed",
        {"record_count": len(records), **_subjects_of(records)},
    )
    return [_record_response(record, narrative=True) for record in records]


# --- Department settings and standards (owner, 2026-12-14) ---


@router.get("/settings", response_model=MedicalScreeningSettings)
async def get_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.view")),
):
    """The department's medical-screening settings.

    **Requires permission: medical_screening.view**
    """
    return MedicalScreeningSettings(
        member_view=await get_member_view(db, str(current_user.organization_id))
    )


@router.put("/settings", response_model=MedicalScreeningSettings)
async def update_settings(
    data: MedicalScreeningSettings,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.manage")),
):
    """Choose what members see about their own screenings.

    **Requires permission: medical_screening.manage**
    """
    org_id = str(current_user.organization_id)
    before = await get_member_view(db, org_id)
    try:
        view = await set_member_view(db, org_id, data.member_view)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(exc)
        )
    await log_audit_event(
        db=db,
        event_type="medical_screening.settings_updated",
        event_category="medical_screening",
        severity="info",
        event_data={"member_view": {"before": before, "after": view}},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    return MedicalScreeningSettings(member_view=view)


@router.get("/standards", response_model=List[ScreeningStandardResponse])
async def list_standards(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.view")),
):
    """Standards a department can adopt requirements from, with which of
    each standard's components this department has already adopted.

    **Requires permission: medical_screening.view**
    """
    adopted = await adopted_components(db, str(current_user.organization_id))
    return [
        ScreeningStandardResponse(
            key=standard.key,
            name=standard.name,
            reference=standard.reference,
            note=standard.note,
            components=[
                StandardComponentResponse(
                    key=c.key,
                    name=c.name,
                    screening_type=c.screening_type.value,
                    description=c.description,
                    frequency_months=c.frequency_months,
                    adopted_requirement_id=adopted.get(c.key),
                )
                for c in standard.components
            ],
        )
        for standard in STANDARDS.values()
    ]


@router.post(
    "/standards/{standard_key}/adopt",
    response_model=StandardAdoptionResult,
    status_code=status.HTTP_201_CREATED,
)
async def adopt_standard(
    standard_key: str,
    data: StandardAdoption,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.manage")),
):
    """Create requirements from the chosen components of a standard.

    A component already adopted is skipped and reported, so adopting again
    is safe.

    **Requires permission: medical_screening.manage**
    """
    standard = STANDARDS.get(standard_key)
    if standard is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Standard not found"
        )
    try:
        created, skipped = await adopt_components(
            db,
            str(current_user.organization_id),
            standard,
            [(c.key, c.required_for_duty) for c in data.components],
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(exc)
        )
    except StandardAdoptionConflict:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Someone adopted these components at the same time. "
            "Reload and try again.",
        )
    await log_audit_event(
        db=db,
        event_type="medical_screening.standard_adopted",
        event_category="medical_screening",
        severity="info",
        event_data={
            "standard": standard.key,
            "requirement_ids": [r.id for r in created],
            "component_keys": [r.standard_component_key for r in created],
            "skipped": skipped,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    return StandardAdoptionResult(
        created=await MedicalScreeningService(db).present_requirements(
            current_user.organization_id, created
        ),
        skipped=skipped,
    )


@router.get("/shifts/{shift_id}/clearance", response_model=ShiftClearanceResponse)
async def get_shift_clearance(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.view")),
):
    """Cleared or not for each member in a seat that needs medical clearance.

    The roster's badges (owner decisions, 2026-12-14). Only the medical
    screening people read it, so the roster everyone else sees carries
    nothing about any member's status. Audited as a PHI read (MS-12), naming
    the members whose state it returned.

    **Permissions required:** medical_screening.view
    """
    clearance = await shift_seat_clearance(
        db, current_user.organization_id, str(shift_id)
    )
    if clearance is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Shift not found"
        )
    if clearance.seats:
        await _audit_phi_read(
            db,
            current_user,
            "medical_screening.shift_clearance_viewed",
            {
                "shift_id": str(shift_id),
                "subject_user_ids": sorted({seat.user_id for seat in clearance.seats}),
            },
        )
    return ShiftClearanceResponse(
        enforcement=clearance.enforcement,
        seats=[seat.__dict__ for seat in clearance.seats],
    )


@router.get(
    "/compliance/{user_id}",
    response_model=ComplianceSummary,
)
async def get_user_compliance(
    user_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.view")),
):
    """Get compliance status for a specific user."""
    # MS-17: grading an id that names nobody in the org answered 200 with a
    # blank name and a verdict — fully compliant when no requirement is active.
    if not await is_in_org(db, User, user_id, current_user.organization_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Member not found"
        )
    service = MedicalScreeningService(db)
    summary = await service.get_compliance_status(
        organization_id=current_user.organization_id,
        user_id=user_id,
    )
    await _audit_phi_read(
        db,
        current_user,
        "medical_screening.compliance_viewed",
        {"subject_type": "user", "subject_id": user_id},
    )
    return summary


@router.get(
    "/compliance/prospect/{prospect_id}",
    response_model=ComplianceSummary,
)
async def get_prospect_compliance(
    prospect_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.view")),
):
    """Get compliance status for a prospective member."""
    # MS-17, as on the member route above.
    if not await is_in_org(
        db, ProspectiveMember, prospect_id, current_user.organization_id
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Prospect not found"
        )
    service = MedicalScreeningService(db)
    summary = await service.get_compliance_status(
        organization_id=current_user.organization_id,
        prospect_id=prospect_id,
    )
    await _audit_phi_read(
        db,
        current_user,
        "medical_screening.compliance_viewed",
        {"subject_type": "prospect", "subject_id": prospect_id},
    )
    return summary


@router.get(
    "/expiring",
    response_model=List[ExpiringScreening],
)
async def get_expiring_screenings(
    days: int = Query(default=30, ge=1, le=365),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.view")),
):
    """Get screening records expiring within the specified number of days."""
    service = MedicalScreeningService(db)
    expiring = await service.get_expiring_soon(
        organization_id=current_user.organization_id,
        days=days,
    )
    await _audit_phi_read(
        db,
        current_user,
        "medical_screening.expiring_viewed",
        {
            "filters": {"days": days},
            "record_count": len(expiring),
            **_subjects_of(expiring),
        },
    )
    return expiring


# --- Physicals Information Page ---


@router.get(
    "/info",
    response_model=ScreeningInfoPageResponse,
)
async def get_info_page(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The department's physicals information page.

    Every member reads it: where screenings take place, how to book one, what
    to bring, the department's FAQ, and the forms in the Medical Screening
    documents folder. The files listed are only those the caller may open.
    It describes department policy, not a person, so it is not audit-logged.

    **Authentication required**
    """
    return await ScreeningInfoPageService(db).build_response(
        current_user.organization_id, current_user
    )


@router.put(
    "/info",
    response_model=ScreeningInfoPageResponse,
)
async def update_info_page(
    data: ScreeningInfoPageUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("medical_screening.manage")),
):
    """Replace the physicals information page's content.

    The form owns every field, so a field left out or blank is cleared.

    **Requires permission: medical_screening.manage**
    """
    service = ScreeningInfoPageService(db)
    try:
        page = await service.save_page(
            current_user.organization_id, data, str(current_user.id)
        )
    except ValueError as exc:
        # An admin-hours category that is not this department's.
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(exc),
        )
    except IntegrityError:
        # Two first saves at once: the unique key on organization_id keeps one.
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The page was saved by someone else at the same moment. "
            "Reload it and save again.",
        )
    await log_audit_event(
        db=db,
        event_type="medical_screening.info_page_updated",
        event_category="medical_screening",
        severity="info",
        event_data={"page_id": page.id, "faq_entries": len(data.faq_entries)},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    return await service.build_response(current_user.organization_id, current_user)
