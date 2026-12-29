"""
Earlier offices and committee seats, entered or corrected by hand.

GET    /users/{user_id}/past-positions/options    - what the form may offer
POST   /users/{user_id}/past-positions            - add one
PUT    /users/{user_id}/past-positions/{term_id}  - correct one
DELETE /users/{user_id}/past-positions/{term_id}  - remove one

The app records a position by itself when it is taken away. These cover what it
could not have seen: offices held before that record began, and dates that were
entered late. Reading the list is part of the member's profile
(GET /users/{user_id}/with-roles).
"""

from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    get_current_user,
    get_request_enabled_modules,
    require_module,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import ensure_found, handle_service_errors
from app.models.member_position_term import MemberPositionTerm
from app.models.user import CURRENT_MEMBER_STATUSES, User
from app.schemas.member_past_position import PastPositionOption, PastPositionWrite
from app.schemas.user import PastPositionResponse
from app.services.member_position_term_service import (
    MemberPastPositionService,
    past_positions_for,
)
from app.utils.org_timezone import local_date, resolve_scheduling_timezone
from app.utils.partial_dates import partial_date_text

# Member managers keep the roster; the historian keeps the department's past.
_EDITORS = ("members.manage", "history.manage")


async def _history_on_for_the_historian(
    current_user: User = Depends(get_current_user),
    enabled: frozenset[str] | None = Depends(get_request_enabled_modules),
) -> None:
    """The historian's right belongs to the History module, so it counts only
    while the department has that on. This router sits under /users, outside
    the module's own gate. Managing members does not depend on History."""
    if not user_has_permission(current_user, "members.manage"):
        await require_module("history")(enabled)


router = APIRouter(dependencies=[Depends(_history_on_for_the_historian)])


async def _locked_member(db: AsyncSession, user_id: str, current_user: User) -> User:
    """The member, locked, if the caller may open their profile.

    A former member's profile is for those who manage the membership (owner
    decision, 2026-12-20), and what these routes return is part of it. The
    historian gets the same 404 as for no such member, and corrects a former
    member's offices on their history record.
    """
    member: User | None = await db.scalar(
        select(User)
        .where(
            User.id == str(user_id),
            User.organization_id == str(current_user.organization_id),
            User.deleted_at.is_(None),
        )
        .with_for_update()
    )
    if (
        member is not None
        and member.status not in CURRENT_MEMBER_STATUSES
        and not user_has_permission(current_user, "members.manage")
    ):
        member = None
    return ensure_found(member, "Member")


async def _listed(db: AsyncSession, member: User) -> list[PastPositionResponse]:
    return [
        PastPositionResponse.model_validate(row)
        for row in await past_positions_for(
            db, str(member.id), str(member.organization_id)
        )
    ]


async def _described(db: AsyncSession, term: MemberPositionTerm) -> dict[str, Any]:
    """The entry as the audit history shows it. The dates are written out, since
    the stored moment of a year-only date names a day nobody entered."""
    tz = await resolve_scheduling_timezone(db, term.organization_id)
    return {
        "position": term.position_name,
        "started": partial_date_text(
            local_date(term.started_at, tz), term.started_precision, term.started_circa
        ),
        "ended": (
            partial_date_text(
                local_date(term.ended_at, tz), term.ended_precision, term.ended_circa
            )
            if term.ended_at
            else None
        ),
    }


async def _audit(
    db: AsyncSession, event: str, current_user: User, member: User, data: dict[str, Any]
) -> None:
    await log_audit_event(
        db=db,
        event_type=event,
        event_category="user_management",
        severity="info",
        event_data={"target_user_id": str(member.id), **data},
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.get(
    "/{user_id}/past-positions/options", response_model=list[PastPositionOption]
)
async def list_past_position_options(
    user_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission(*_EDITORS)),
):
    """
    The department's offices and committees, to choose an earlier one from.

    **Requires permission: members.manage or history.manage**
    """
    return [
        PastPositionOption(id=str(p.id), name=p.name, kind=p.kind)
        for p in await MemberPastPositionService(db).options(
            str(current_user.organization_id)
        )
    ]


@router.post(
    "/{user_id}/past-positions",
    response_model=list[PastPositionResponse],
    status_code=201,
)
async def add_past_position(
    user_id: str,
    payload: PastPositionWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission(*_EDITORS)),
):
    """
    Add an office or committee seat the member held earlier. Returns the
    member's whole list, newest first.

    **Requires permission: members.manage or history.manage**
    """
    member = await _locked_member(db, user_id, current_user)
    async with handle_service_errors("Failed to add the earlier position"):
        term = await MemberPastPositionService(db).add(
            member, payload.model_dump(), str(current_user.id)
        )
        await db.commit()
    await _audit(
        db,
        "member_past_position_added",
        current_user,
        member,
        await _described(db, term),
    )
    return await _listed(db, member)


@router.put(
    "/{user_id}/past-positions/{term_id}", response_model=list[PastPositionResponse]
)
async def update_past_position(
    user_id: str,
    term_id: str,
    payload: PastPositionWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission(*_EDITORS)),
):
    """
    Correct an earlier position, whether it was entered by hand or recorded
    when it was taken away. A position still held is not one of these. Returns
    the member's whole list, newest first.

    **Requires permission: members.manage or history.manage**
    """
    member = await _locked_member(db, user_id, current_user)
    before = await db.scalar(
        select(MemberPositionTerm).where(
            MemberPositionTerm.id == term_id,
            MemberPositionTerm.user_id == str(member.id),
            MemberPositionTerm.organization_id == str(member.organization_id),
        )
    )
    was = await _described(db, ensure_found(before, "Earlier position"))
    async with handle_service_errors("Failed to save the earlier position"):
        term = ensure_found(
            await MemberPastPositionService(db).update(
                member, term_id, payload.model_dump()
            ),
            "Earlier position",
        )
        await db.commit()
    await _audit(
        db,
        "member_past_position_updated",
        current_user,
        member,
        {"from": was, "to": await _described(db, term)},
    )
    return await _listed(db, member)


@router.delete(
    "/{user_id}/past-positions/{term_id}", response_model=list[PastPositionResponse]
)
async def remove_past_position(
    user_id: str,
    term_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission(*_EDITORS)),
):
    """
    Remove an earlier position that was recorded in error. Returns what is
    left of the member's list.

    **Requires permission: members.manage or history.manage**
    """
    member = await _locked_member(db, user_id, current_user)
    async with handle_service_errors("Failed to remove the earlier position"):
        term = ensure_found(
            await MemberPastPositionService(db).remove(member, term_id),
            "Earlier position",
        )
        removed = await _described(db, term)
        await db.commit()
    await _audit(db, "member_past_position_removed", current_user, member, removed)
    return await _listed(db, member)
