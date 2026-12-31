"""A member's clearance to staff: reading it, and an officer changing it.

Anyone who may open a member's profile learns whether they are cleared. Why is
kept to the member, whoever confirms clearance, and members-managers, because
the reason is often medical (owner decision 2026-12-27).
"""

from dataclasses import dataclass
from typing import Awaitable, Callable, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    get_current_user,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.permissions import MEMBERS_CONFIRM_CLEARANCE
from app.core.utils import list_within_detail_limit, safe_error_detail
from app.models.staffing_hold import (
    NEW_MEMBER_CAUSE,
    RETURNED_CAUSE,
    HoldReason,
    HoldState,
    StaffingHold,
)
from app.models.user import CURRENT_MEMBER_STATUSES, Organization, User
from app.schemas.staffing_clearance import (
    ClearanceChangeResponse,
    ClearanceDecisionNote,
    ClearanceHoldCreate,
    ClearanceHoldEnd,
    ClearanceHoldResponse,
    ClearanceLapseResponse,
    ClearanceResponse,
    ClearanceWaitingItem,
    ClearanceWaitingMember,
    ClearanceWaitingResponse,
)
from app.services.clearance_lapses import SCREENING_CAUSE
from app.services.clearance_policy import ClearanceActivity, load_clearance_policy
from app.services.clearance_watch import confirm_refusal, record_told_in_person
from app.services.member_retirement_service import unmet_on_return
from app.services.member_shift_release_service import (
    future_crew_seat_counts,
    release_future_shift_commitments,
)
from app.services.staffing_clearance_notices import (
    send_not_cleared,
    send_reason_ended,
    send_resolved_meanwhile,
)
from app.services.staffing_clearance_service import (
    ClearanceReason,
    StaffingClearanceService,
)
from app.utils.org_timezone import resolve_org_today

router = APIRouter()

CONFIRM = MEMBERS_CONFIRM_CLEARANCE.name


@dataclass(frozen=True)
class _Viewer:
    """The signed-in member, read before anything commits or rolls back: a
    failed seat release rolls back, which expires the row they came from."""

    id: str
    name: str
    may_confirm: bool
    may_manage: bool
    may_see_screenings: bool

    @classmethod
    def of(cls, user: User) -> "_Viewer":
        return cls(
            id=str(user.id),
            name=user.display_name,
            may_confirm=user_has_permission(user, CONFIRM),
            may_manage=user_has_permission(user, "members.manage"),
            may_see_screenings=user_has_permission(user, "medical_screening.view"),
        )

    def label(self, hold: StaffingHold) -> Optional[str]:
        """What lapsed, as this viewer may read it. Confirming clearance does
        not include seeing which medical screening somebody is behind on."""
        if (
            hold.cause.startswith(SCREENING_CAUSE)
            and not self.may_see_screenings
            and self.id != str(hold.user_id)
        ):
            return "A department requirement"
        return hold.label


def _no_such_member() -> HTTPException:
    return HTTPException(status_code=404, detail="Member not found")


async def _member(db: AsyncSession, organization_id: str, user_id: UUID) -> User:
    member = await db.scalar(
        select(User).where(
            User.id == str(user_id),
            User.organization_id == organization_id,
            User.deleted_at.is_(None),
        )
    )
    if member is None:
        raise _no_such_member()
    return member


async def _response(
    db: AsyncSession,
    member: User,
    viewer: _Viewer,
) -> ClearanceResponse:
    org_id = str(member.organization_id)
    is_self = viewer.id == str(member.id)
    can_see = is_self or viewer.may_confirm or viewer.may_manage
    service = StaffingClearanceService(db)
    today = await resolve_org_today(db, org_id)
    clearance = await service.on_day(org_id, member, today)
    may_change = viewer.may_confirm and not is_self and clearance.applies
    response = ClearanceResponse(
        applies=clearance.applies,
        cleared=clearance.cleared,
        can_see_reason=can_see,
        can_change=may_change,
        can_add=may_change and service.staffs(member),
    )
    if not can_see:
        return response
    response.reasons = list(clearance.reasons)
    response.stops = clearance.stopped_activities
    if ClearanceReason.ON_LEAVE in clearance.reasons:
        leave = await service.leave_on(org_id, str(member.id), today)
        if leave is not None:
            response.leave_start, response.leave_end = leave
    holds = await service.history(org_id, str(member.id))
    names = await _names(
        db, org_id, {h.confirmed_by for h in holds} | {h.ended_by for h in holds}
    )
    response.holds = [
        ClearanceHoldResponse(
            id=str(hold.id),
            reason=hold.reason,
            state=hold.state,
            note=hold.note,
            effective_at=hold.effective_at,
            placed_by_name=names.get(str(hold.confirmed_by)),
            automatic=hold.cause == NEW_MEMBER_CAUSE,
            ended_at=hold.ended_at,
            ended_by_name=names.get(str(hold.ended_by)),
            end_note=hold.end_note,
            label=viewer.label(hold),
            fixed_at=hold.fixed_at,
        )
        for hold in holds
        # A lapse that was fixed or dismissed never held the member, so it is
        # no part of the record of when they were not cleared.
        if hold.effective_at is not None
    ]
    response.lapses = [
        ClearanceLapseResponse(
            id=str(hold.id),
            state=hold.state,
            label=viewer.label(hold) or "",
            lapses_on=hold.lapses_on,
            warned_at=hold.warned_at,
            grace_ends_on=hold.grace_ends_on,
        )
        for hold in holds
        if hold.state in (HoldState.WARNED, HoldState.PROPOSED)
    ]
    return response


async def _names(
    db: AsyncSession, organization_id: str, ids: set[Optional[str]]
) -> dict[str, str]:
    wanted = [str(i) for i in ids if i]
    if not wanted:
        return {}
    rows = await db.scalars(
        select(User).where(User.id.in_(wanted), User.organization_id == organization_id)
    )
    return {str(user.id): user.display_name for user in rows}


def _refused(error: Exception) -> HTTPException:
    if isinstance(error, LookupError):
        return HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(error.args[0]) if error.args else "Not found",
        )
    return HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(error)
    )


@router.get("/{user_id}/clearance", response_model=ClearanceResponse)
async def get_member_clearance(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ClearanceResponse:
    """
    Whether the member is cleared to staff today, and why not.

    A member reads their own. Reading another member's requires `users.view`,
    `members.view`, `members.manage` or `members.confirm_clearance`; only the
    last two also receive the reasons, the notes and the history. A former
    member's (dropped, retired, archived) requires `members.manage`; anyone
    else gets a 404.

    **Authentication required**
    """
    is_self = str(current_user.id) == str(user_id)
    if not is_self and not any(
        user_has_permission(current_user, permission)
        for permission in ("users.view", "members.view", "members.manage", CONFIRM)
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions"
        )
    member = await _member(db, str(current_user.organization_id), user_id)
    # As a former member's profile is (owner decision, 2026-12-20): only those
    # who manage the membership and the member themselves learn they were here.
    # A change asks the same in ``_member_to_change``, under the member's lock.
    if (
        not is_self
        and member.status not in CURRENT_MEMBER_STATUSES
        and not user_has_permission(current_user, "members.manage")
    ):
        raise _no_such_member()
    response = await _response(db, member, _Viewer.of(current_user))
    records = (
        len(response.holds) + len(response.lapses) + (response.leave_start is not None)
    )
    if records and not is_self:
        # The notes can describe a member's health, so reading them is access
        # the audit trail answers for, as with a member's leave.
        await log_audit_event(
            db=db,
            event_type="member_clearance_viewed",
            event_category="user_management",
            severity="info",
            event_data={
                "target_user_id": str(user_id),
                "record_count": records,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    return response


@router.post(
    "/{user_id}/clearance/holds",
    response_model=ClearanceChangeResponse,
    status_code=status.HTTP_201_CREATED,
)
async def mark_member_not_cleared(
    user_id: UUID,
    request: ClearanceHoldCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.confirm_clearance")),
) -> ClearanceChangeResponse:
    """
    Mark a member not cleared to staff, starting now.

    Takes them off shifts that have not started, emails them the reason and
    the officer's note, and records the change. Nobody can do this to
    themselves.

    A former member's also requires `members.manage`; anyone else gets a 404.

    **Permissions required:** members.confirm_clearance
    """
    org_id = str(current_user.organization_id)
    viewer = _Viewer.of(current_user)
    service = StaffingClearanceService(db)
    try:
        hold = await service.place_hold(
            org_id,
            str(user_id),
            request.reason,
            request.note,
            current_user,
            may_manage=viewer.may_manage,
        )
    except (LookupError, ValueError) as e:
        await db.rollback()
        raise _refused(e)
    hold_id = str(hold.id)
    await db.commit()
    return await _take_effect(
        db, current_user, viewer, user_id, hold_id, request.reason, request.note
    )


async def _take_effect(
    db: AsyncSession,
    current_user: User,
    viewer: _Viewer,
    user_id: UUID,
    hold_id: str,
    hold_reason: HoldReason,
    note: str,
    lapse: Optional[str] = None,
) -> ClearanceChangeResponse:
    """A hold is in effect and saved: record it, give back the member's
    shifts, and email them why."""
    org_id = str(current_user.organization_id)
    username = current_user.username
    service = StaffingClearanceService(db)
    await _audit(db, current_user, "member_not_cleared", user_id, hold_id)

    reason = ClearanceReason(hold_reason.value)
    policy = await load_clearance_policy(db, org_id)

    async def still_held(_outreach: bool) -> bool:
        # Each release commits, so another officer may clear the member
        # between two of them. Asked under the seat's shift lock, and locks
        # the member, so nobody can clear them before that seat is released.
        return await service.lock_if_in_effect(org_id, str(user_id), hold_id)

    released = await release_future_shift_commitments(
        db,
        organization_id=org_id,
        user_id=str(user_id),
        # Not which reason: this goes in the audit log (see ``_audit``).
        reason="not_cleared",
        performed_by_id=viewer.id,
        performed_by_username=username,
        crew_only=True,
        keep_training_seats=not policy.stops(
            [reason], ClearanceActivity.TRAINING_SEATS
        ),
        still_forbidden=still_held,
    )
    # Read before the rest, so what the member is told matches it.
    stands = await still_held(False)
    member = await _member(db, org_id, user_id)
    today = await resolve_org_today(db, org_id)
    clearance = await service.on_day(org_id, member, today)
    if stands:
        email_sent = await send_not_cleared(
            db,
            member,
            viewer.name,
            reason,
            note,
            released.released_days,
            clearance.outside_leave.stopped_activities,
            lapse,
        )
    else:
        leave = await service.leave_on(org_id, str(user_id), today)
        email_sent = await send_resolved_meanwhile(
            db,
            member,
            viewer.name,
            reason,
            note,
            released.released_days,
            clearance,
            leave[1] if leave else None,
            lapse,
        )
    return ClearanceChangeResponse(
        clearance=await _response(db, await _member(db, org_id, user_id), viewer),
        email_sent=email_sent,
        shifts_released=released.assignments_released,
    )


@router.post(
    "/{user_id}/clearance/holds/{hold_id}/end",
    response_model=ClearanceChangeResponse,
)
async def confirm_reason_resolved(
    user_id: UUID,
    hold_id: UUID,
    request: ClearanceHoldEnd,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.confirm_clearance")),
) -> ClearanceChangeResponse:
    """
    Confirm that one reason a member is not cleared has been resolved.

    The member is cleared once no other reason remains. They are emailed
    either way: that they are cleared, or what still holds them. Nobody can
    do this for themselves. A member who came back from Retired is refused
    until they meet the department's requirements.

    A former member's also requires `members.manage`; anyone else gets a 404.

    **Permissions required:** members.confirm_clearance
    """
    org_id = str(current_user.organization_id)
    viewer = _Viewer.of(current_user)
    service = StaffingClearanceService(db)
    try:
        hold = await service.end_hold(
            org_id,
            str(user_id),
            str(hold_id),
            request.note,
            current_user,
            may_manage=viewer.may_manage,
        )
        org = await db.get(Organization, org_id)
        if hold.cause == RETURNED_CAUSE and org is not None:
            unmet = await unmet_on_return(
                db, org, str(user_id), name_screenings=viewer.may_see_screenings
            )
            if unmet:
                raise ValueError(
                    list_within_detail_limit(
                        "They came back from Retired and do not yet meet: ",
                        unmet,
                        ".",
                    )
                )
    except (LookupError, ValueError) as e:
        await db.rollback()
        raise _refused(e)
    reason = ClearanceReason(hold.reason.value)
    end_note = hold.end_note
    await db.commit()
    await _audit(db, current_user, "member_clearance_confirmed", user_id, hold_id)
    member = await _member(db, org_id, user_id)
    today = await resolve_org_today(db, org_id)
    clearance = await service.on_day(org_id, member, today)
    leave = await service.leave_on(org_id, str(user_id), today)
    email_sent = await send_reason_ended(
        db,
        member,
        viewer.name,
        reason,
        end_note,
        clearance,
        leave[1] if leave else None,
    )
    return ClearanceChangeResponse(
        clearance=await _response(db, await _member(db, org_id, user_id), viewer),
        email_sent=email_sent,
    )


@router.get("/clearance/waiting", response_model=ClearanceWaitingResponse)
async def list_members_waiting(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.confirm_clearance")),
) -> ClearanceWaitingResponse:
    """
    Members a clearance decision is waiting on, or soon may be.

    Everyone who has been warned about a lapse, is proposed as not cleared, or
    is not cleared now, with what an officer needs to decide.

    **Permissions required:** members.confirm_clearance
    """
    org_id = str(current_user.organization_id)
    viewer = _Viewer.of(current_user)
    grouped: dict[str, list[tuple[StaffingHold, User]]] = {}
    for hold, user in await StaffingClearanceService(db).waiting(org_id):
        grouped.setdefault(str(user.id), []).append((hold, user))
    policy = await load_clearance_policy(db, org_id)
    seats = await future_crew_seat_counts(
        db,
        org_id,
        list(grouped),
        keep_training_seats=not policy.stops(
            [ClearanceReason.OUT_OF_COMPLIANCE], ClearanceActivity.TRAINING_SEATS
        ),
    )
    members = []
    for user_id, rows in grouped.items():
        held = [hold for hold, _ in rows if hold.state is HoldState.IN_EFFECT]
        members.append(
            ClearanceWaitingMember(
                user_id=user_id,
                member_name=rows[0][1].display_name,
                future_shifts=seats.get(user_id, 0),
                ready=bool(held) and all(hold.fixed_at for hold in held),
                can_decide=user_id != viewer.id,
                items=[
                    ClearanceWaitingItem(
                        hold_id=str(hold.id),
                        reason=hold.reason,
                        state=hold.state,
                        label=viewer.label(hold),
                        lapses_on=hold.lapses_on,
                        warned_at=hold.warned_at,
                        grace_ends_on=hold.grace_ends_on,
                        effective_at=hold.effective_at,
                        fixed_at=hold.fixed_at,
                    )
                    for hold, _ in rows
                ],
            )
        )
    if members:
        await log_audit_event(
            db=db,
            event_type="member_clearance_list_viewed",
            event_category="user_management",
            severity="info",
            event_data={"member_count": len(members)},
            user_id=str(current_user.id),
            username=current_user.username,
        )
    return ClearanceWaitingResponse(members=members)


@router.post(
    "/{user_id}/clearance/holds/{hold_id}/confirm",
    response_model=ClearanceChangeResponse,
)
async def confirm_proposed_lapse(
    user_id: UUID,
    hold_id: UUID,
    request: ClearanceDecisionNote,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.confirm_clearance")),
) -> ClearanceChangeResponse:
    """
    Agree that a member is not cleared to staff because of a lapse.

    Only once they were warned and their grace period has passed. Checked
    again first, in case they fixed it since the last daily run. Takes them
    off future shifts and emails them why, as marking them by hand does.

    **Permissions required:** members.confirm_clearance
    """
    org_id = str(current_user.organization_id)
    viewer = _Viewer.of(current_user)
    try:
        hold = await StaffingClearanceService(db).confirm_proposal(
            org_id, str(user_id), str(hold_id), request.note, current_user
        )
        org = await db.get(Organization, org_id)
        refusal = await confirm_refusal(db, org, hold) if org is not None else None
        if refusal:
            raise ValueError(refusal)
    except (LookupError, ValueError) as e:
        await db.rollback()
        raise _refused(e)
    lapse, note, reason = hold.label, hold.note or "", hold.reason
    await db.commit()
    return await _take_effect(
        db, current_user, viewer, user_id, str(hold_id), reason, note, lapse
    )


@router.post(
    "/{user_id}/clearance/holds/{hold_id}/dismiss",
    response_model=ClearanceResponse,
)
async def dismiss_proposed_lapse(
    user_id: UUID,
    hold_id: UUID,
    request: ClearanceDecisionNote,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.confirm_clearance")),
) -> ClearanceResponse:
    """
    Leave a member cleared despite a lapse.

    It is not proposed again until they fix it and it lapses another time.

    **Permissions required:** members.confirm_clearance
    """
    return await _decide(
        db,
        current_user,
        user_id,
        hold_id,
        "member_clearance_proposal_dismissed",
        lambda service, org: service.dismiss_proposal(
            str(org.id), str(user_id), str(hold_id), request.note, current_user
        ),
    )


@router.post(
    "/{user_id}/clearance/holds/{hold_id}/told",
    response_model=ClearanceResponse,
)
async def record_member_told_in_person(
    user_id: UUID,
    hold_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.confirm_clearance")),
) -> ClearanceResponse:
    """
    Record that the officer told the member about a lapse themselves.

    For a member no warning email reached. It starts their notice period, as
    the email would have.

    **Permissions required:** members.confirm_clearance
    """

    async def told(
        service: StaffingClearanceService, org: Organization
    ) -> StaffingHold:
        hold = await service.undecided(
            str(org.id), str(user_id), str(hold_id), current_user
        )
        await record_told_in_person(db, org, hold)
        return hold

    return await _decide(
        db, current_user, user_id, hold_id, "member_clearance_told_in_person", told
    )


async def _decide(
    db: AsyncSession,
    current_user: User,
    user_id: UUID,
    hold_id: UUID,
    event_type: str,
    act: Callable[[StaffingClearanceService, Organization], Awaitable[StaffingHold]],
) -> ClearanceResponse:
    org_id = str(current_user.organization_id)
    viewer = _Viewer.of(current_user)
    org = await db.get(Organization, org_id)
    if org is None:
        raise HTTPException(status_code=404, detail="Organization not found")
    try:
        await act(StaffingClearanceService(db), org)
    except (LookupError, ValueError) as e:
        await db.rollback()
        raise _refused(e)
    await db.commit()
    await _audit(db, current_user, event_type, user_id, hold_id)
    return await _response(db, await _member(db, org_id, user_id), viewer)


async def _audit(
    db: AsyncSession,
    officer: User,
    event_type: str,
    user_id: UUID,
    hold_id: UUID | str,
) -> None:
    """Record the change, but neither the note nor the reason.

    ``audit.view`` is held by roles, such as treasurer, that may learn only
    that a member is not cleared (owner decision 2026-12-27). ``hold_id``
    leads whoever may know the reason to it.
    """
    await log_audit_event(
        db=db,
        event_type=event_type,
        event_category="user_management",
        severity="warning" if event_type == "member_not_cleared" else "info",
        event_data={
            "target_user_id": str(user_id),
            "hold_id": str(hold_id),
        },
        user_id=str(officer.id),
        username=officer.username,
    )
