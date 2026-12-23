"""
Training Waivers API Endpoints

Manages leave of absence / waiver periods for training requirements.
When a member has an active waiver for a month, that month is excluded
from rolling-period requirement calculations.

POST   /training/waivers          - Create a waiver (training officers; not for oneself)
GET    /training/waivers          - List waivers (training officers)
GET    /training/waivers/me       - Get current user's waivers
PATCH  /training/waivers/{id}     - Update a waiver (training officers; not one's own)
DELETE /training/waivers/{id}     - Deactivate a waiver (training officers)
"""

from datetime import date, datetime, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from pydantic import BaseModel, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import PaginationParams, get_current_user, require_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import ensure_found, generate_uuid, safe_error_detail
from app.models.training import TrainingRequirement, TrainingWaiver, TrainingWaiverType
from app.models.user import MemberLeaveOfAbsence, User
from app.services.training_waiver_notices import (
    notice_kind,
    send_training_waiver_notice,
    snapshot,
)
from app.utils.model_updates import apply_updates
from app.utils.org_scoping import assert_all_in_org
from app.utils.separation_of_duties import is_own_grant

router = APIRouter()

# Owner decision 2026-11-22: nobody grants or extends their own training
# waiver, which would excuse their own requirements. It closes what ADV2-9 left
# open, after which a leave of absence for oneself was refused but a
# training-only waiver here was not (MemberLeaveService.create_leave and
# RequirementOverrideService.grant refuse the same self case).
_OWN_WAIVER = (
    "You cannot grant or change your own training waiver. Ask another "
    "training officer, or submit a leave request."
)


# ==================== Schemas ====================


_NO_REQUIREMENTS = (
    "Choose at least one requirement, or leave the requirements out to cover "
    "every requirement."
)


def _lower_type(value: object) -> object:
    """Accept "MEDICAL" as "medical" (CLAUDE.md pitfall #5). Anything that is
    not a waiver type is then refused with a 422: it used to be stored as
    "other", which quietly lost a medical waiver's classification."""
    return value.strip().lower() if isinstance(value, str) else value


def _some_requirements(value: list[str] | None) -> list[str] | None:
    """None means every requirement; an empty list would mean the same to
    every reader of the waiver, while saying "no requirements", so it is
    refused rather than stored as a blanket waiver."""
    if value is not None and len(value) == 0:
        raise ValueError(_NO_REQUIREMENTS)
    return value


class TrainingWaiverCreate(BaseModel):
    user_id: str
    waiver_type: TrainingWaiverType = TrainingWaiverType.LEAVE_OF_ABSENCE
    reason: str | None = None
    start_date: date
    end_date: date | None = None  # None = permanent waiver
    requirement_ids: list[str] | None = None

    _type = field_validator("waiver_type", mode="before")(_lower_type)
    _requirements = field_validator("requirement_ids")(_some_requirements)


class TrainingWaiverUpdate(BaseModel):
    waiver_type: TrainingWaiverType | None = None
    reason: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    requirement_ids: list[str] | None = None
    active: bool | None = None

    _type = field_validator("waiver_type", mode="before")(_lower_type)
    _requirements = field_validator("requirement_ids")(_some_requirements)


class TrainingWaiverResponse(BaseModel):
    id: str
    organization_id: str
    user_id: str
    waiver_type: str
    reason: str | None = None
    start_date: date
    end_date: date | None = None
    requirement_ids: list[str] | None = None
    granted_by: str | None = None
    granted_at: datetime | None = None
    active: bool
    created_at: datetime | None = None
    updated_at: datetime | None = None

    model_config = {"from_attributes": True}


_FOLLOWS_LEAVE = (
    "This waiver follows a leave of absence. Change or end the leave instead."
)


async def _refuse_if_follows_leave(db: AsyncSession, waiver: TrainingWaiver) -> None:
    """A waiver a leave created is read-only (owner decision 2026-11-30).

    The leave itself excuses the member, so an edit to its waiver could only
    widen what is excused, never narrow it, while the screen showed the
    narrower waiver. It follows its leave: the leave routes change it.
    """
    linked = (
        await db.execute(
            select(MemberLeaveOfAbsence.id)
            .where(
                MemberLeaveOfAbsence.organization_id == str(waiver.organization_id),
                MemberLeaveOfAbsence.linked_training_waiver_id == str(waiver.id),
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    if linked is not None:
        raise HTTPException(status_code=409, detail=_FOLLOWS_LEAVE)


def _notify(
    background_tasks: BackgroundTasks,
    waiver: TrainingWaiver,
    actor: User,
    before: dict | None,
) -> None:
    """Queue the member's notice, if this request changed what they are
    excused from (``training_waiver_notices``); after the commit, so a notice
    never reports a change that rolled back."""
    kind = notice_kind(before, snapshot(waiver))
    if kind is not None:
        background_tasks.add_task(
            send_training_waiver_notice,
            str(waiver.organization_id),
            str(waiver.id),
            str(actor.id),
            kind,
        )


# ==================== Endpoints ====================


@router.post(
    "", response_model=TrainingWaiverResponse, status_code=status.HTTP_201_CREATED
)
async def create_training_waiver(
    data: TrainingWaiverCreate,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Create a training waiver / leave of absence for a member.

    Not for oneself (400): see ``_OWN_WAIVER``.
    """
    if is_own_grant(current_user.id, data.user_id):
        raise HTTPException(status_code=400, detail=_OWN_WAIVER)
    if data.end_date and data.end_date < data.start_date:
        raise HTTPException(
            status_code=400, detail="The end date cannot be before the start date"
        )

    # The target member must belong to the caller's org — otherwise a waiver
    # could be attached to an arbitrary user id and skew that org's compliance.
    member_result = await db.execute(
        select(User)
        .where(User.id == str(data.user_id))
        .where(User.organization_id == str(current_user.organization_id))
    )
    if member_result.scalar_one_or_none() is None:
        raise HTTPException(status_code=404, detail="Member not found")

    try:
        await assert_all_in_org(
            db,
            TrainingRequirement,
            data.requirement_ids,
            current_user.organization_id,
            label="training requirement",
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))

    waiver_type = data.waiver_type
    waiver = TrainingWaiver(
        id=generate_uuid(),
        organization_id=str(current_user.organization_id),
        user_id=data.user_id,
        waiver_type=waiver_type,
        reason=data.reason,
        start_date=data.start_date,
        end_date=data.end_date,
        requirement_ids=data.requirement_ids,
        granted_by=str(current_user.id),
        granted_at=datetime.now(timezone.utc),
        active=True,
    )
    db.add(waiver)
    await _audit(
        db,
        "training_waiver_created",
        waiver,
        current_user,
        waiver_type=waiver_type.value,
        start_date=waiver.start_date.isoformat(),
        end_date=waiver.end_date.isoformat() if waiver.end_date else None,
        requirement_ids=waiver.requirement_ids,
    )
    await db.commit()
    await db.refresh(waiver)
    _notify(background_tasks, waiver, current_user, None)

    return _to_response(waiver)


@router.get("", response_model=list[TrainingWaiverResponse])
async def list_training_waivers(
    user_id: str | None = Query(None),
    active_only: bool = Query(True),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """List training waivers for the organization."""
    query = select(TrainingWaiver).where(
        TrainingWaiver.organization_id == str(current_user.organization_id)
    )

    if user_id:
        query = query.where(TrainingWaiver.user_id == user_id)
    if active_only:
        query = query.where(TrainingWaiver.active.is_(True))

    # The id breaks start_date ties so the order is total: the waiver screen
    # reads every page, and a tie that sorted differently on the next request
    # would repeat one waiver and skip another at the page boundary.
    query = query.order_by(TrainingWaiver.start_date.desc(), TrainingWaiver.id)
    query = query.offset(pagination.skip).limit(pagination.limit)
    result = await db.execute(query)
    waivers = result.scalars().all()

    # The reason is often medical: reading other members' is access the
    # audit trail must answer for, as leave reads are (owner decision
    # 2026-11-30, HIPAA §164.312(b)). Ids only, never the text, and not the
    # officer's own waivers.
    read = [str(w.id) for w in waivers if str(w.user_id) != str(current_user.id)]
    if read:
        await log_audit_event(
            db=db,
            event_type="training_waivers_listed",
            event_category="training",
            severity="info",
            event_data={
                "waiver_ids": read,
                "member_id": user_id,
                "active_only": active_only,
                "record_count": len(read),
            },
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=str(current_user.organization_id),
        )
    return [_to_response(w) for w in waivers]


@router.get("/me", response_model=list[TrainingWaiverResponse])
async def get_my_waivers(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get current user's training waivers."""
    result = await db.execute(
        select(TrainingWaiver)
        .where(
            TrainingWaiver.organization_id == str(current_user.organization_id),
            TrainingWaiver.user_id == str(current_user.id),
            TrainingWaiver.active.is_(True),
        )
        .order_by(TrainingWaiver.start_date.desc())
    )
    waivers = result.scalars().all()
    return [_to_response(w) for w in waivers]


@router.patch("/{waiver_id}", response_model=TrainingWaiverResponse)
async def update_training_waiver(
    waiver_id: str,
    data: TrainingWaiverUpdate,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Update a training waiver.

    Not one's own (403): extending it, widening its requirements or turning it
    back on excuses requirements as granting one does. Deactivating one's own
    waiver goes through the delete route, which stays open: it excuses nothing.
    """
    result = await db.execute(
        select(TrainingWaiver).where(
            TrainingWaiver.id == waiver_id,
            TrainingWaiver.organization_id == str(current_user.organization_id),
        )
    )
    waiver = ensure_found(result.scalar_one_or_none(), "Waiver")
    if is_own_grant(current_user.id, waiver.user_id):
        raise HTTPException(status_code=403, detail=_OWN_WAIVER)
    await _refuse_if_follows_leave(db, waiver)
    before = snapshot(waiver)

    updates = data.model_dump(exclude_unset=True)
    # The dates as they will stand, so an edit to either one cannot leave the
    # end before the start; create refuses that, and a waiver stored that way
    # excuses nothing while every screen lists it as granted.
    start = updates.get("start_date", waiver.start_date)
    end = updates.get("end_date", waiver.end_date)
    if start is not None and end is not None and end < start:
        raise HTTPException(
            status_code=400, detail="The end date cannot be before the start date"
        )

    try:
        await assert_all_in_org(
            db,
            TrainingRequirement,
            updates.get("requirement_ids"),
            current_user.organization_id,
            label="training requirement",
        )
        apply_updates(waiver, updates)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))

    waiver.updated_at = datetime.now(timezone.utc)
    await _audit(
        db,
        "training_waiver_updated",
        waiver,
        current_user,
        changed_fields=sorted(updates),
    )
    await db.commit()
    await db.refresh(waiver)
    _notify(background_tasks, waiver, current_user, before)

    return _to_response(waiver)


@router.delete("/{waiver_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_training_waiver(
    waiver_id: str,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Deactivate a training waiver (soft delete)."""
    result = await db.execute(
        select(TrainingWaiver).where(
            TrainingWaiver.id == waiver_id,
            TrainingWaiver.organization_id == str(current_user.organization_id),
        )
    )
    waiver = ensure_found(result.scalar_one_or_none(), "Waiver")
    await _refuse_if_follows_leave(db, waiver)
    before = snapshot(waiver)

    waiver.active = False
    waiver.updated_at = datetime.now(timezone.utc)
    await _audit(db, "training_waiver_deactivated", waiver, current_user)
    await db.commit()
    _notify(background_tasks, waiver, current_user, before)


async def _audit(
    db: AsyncSession,
    event_type: str,
    waiver: TrainingWaiver,
    actor: User,
    **details: object,
) -> None:
    """Record a waiver change in the caller's transaction, so the entry
    commits or rolls back with the change it describes.

    Ids and field names only. The reason is free text that is often medical
    and is encrypted at rest; copying it into the audit trail would store it
    a second time, in plain JSON, in a table kept far longer than the waiver.
    """
    await log_audit_event(
        db=db,
        event_type=event_type,
        event_category="training",
        severity="info",
        event_data={
            "waiver_id": str(waiver.id),
            "member_id": str(waiver.user_id),
            **details,
        },
        user_id=str(actor.id),
        username=actor.username,
        organization_id=str(actor.organization_id),
    )


def _to_response(waiver: TrainingWaiver) -> TrainingWaiverResponse:
    return TrainingWaiverResponse(
        id=str(waiver.id),
        organization_id=str(waiver.organization_id),
        user_id=str(waiver.user_id),
        waiver_type=(
            waiver.waiver_type.value
            if hasattr(waiver.waiver_type, "value")
            else str(waiver.waiver_type)
        ),
        reason=waiver.reason,
        start_date=waiver.start_date,
        end_date=waiver.end_date,
        requirement_ids=waiver.requirement_ids,
        granted_by=str(waiver.granted_by) if waiver.granted_by else None,
        granted_at=waiver.granted_at,
        active=waiver.active,
        created_at=waiver.created_at,
        updated_at=waiver.updated_at,
    )
