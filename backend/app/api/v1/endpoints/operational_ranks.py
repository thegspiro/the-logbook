"""
Operational Rank API Endpoints

CRUD endpoints for per-organization operational rank management.
"""

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    PaginationParams,
    _collect_user_permissions,
    _has_permission,
    get_current_user,
    require_permission,
    require_stepup,
    within_grant_ceiling,
)
from app.api.v1.endpoints.users import _enforce_rank_grant_ceiling
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.error_codes import CodedHTTPException, ErrorCode
from app.core.permissions import get_rank_default_permissions
from app.core.security_middleware import get_client_ip
from app.core.utils import ensure_found, handle_service_errors
from app.models.user import User
from app.schemas.operational_rank import (
    RankCreate,
    RankReorderRequest,
    RankResponse,
    RankUpdate,
    RankValidationResponse,
)
from app.services.operational_rank_service import (
    OperationalRankService,
    assert_rank_code_may_change,
)
from app.services.rank_permissions import stored_rank_permissions

router = APIRouter()


#: Ordering the ladder is an access-control operation, not a cosmetic one.
#:
#: ``OperationalRank.sort_order`` is read by the inventory authorization rule as
#: a predicate -- ``_passes_restrictions`` admits a member when their rank's
#: order is at or above an item's ``min_rank_order`` -- so whoever chooses where
#: a rank sits chooses who can see restricted stock. A members.manage officer
#: could otherwise create a rank at order 0, assign it to themselves through the
#: profile endpoint that grant already opens (the rank ceiling permits it: a
#: custom code carries no default permissions), and clear every restriction in
#: the catalogue without ever touching a permission.
#:
#: So the ladder's *contents* moved to members.manage with the page, and its
#: *order* did not. A roster officer adds, renames, retires and re-scopes rungs;
#: a new rung lands at the end of the ladder rather than wherever the request
#: asked for, and moving one keeps settings.manage.
ORDERING_PERMISSION = "settings.manage"


def _may_order_ladder(user: User) -> bool:
    return _has_permission(ORDERING_PERMISSION, _collect_user_permissions(user))


def _refuse_ordering(user: User) -> None:
    if not _may_order_ladder(user):
        raise CodedHTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Reordering the rank ladder requires the "
                f"'{ORDERING_PERMISSION}' permission, because a rank's position "
                "decides which restricted inventory its holders may see."
            ),
            error_code=ErrorCode.PERM_INSUFFICIENT,
        )


#: What a rank change is recorded as having changed. The code is left out: a
#: rename writes its own entry, with the references it moved.
_AUDITED_FIELDS = (
    "display_name",
    "description",
    "sort_order",
    "is_active",
    "eligible_positions",
)


def _audited_values(rank: Any) -> dict[str, Any]:
    return {field: getattr(rank, field) for field in _AUDITED_FIELDS}


async def _audit_ladder(
    db: AsyncSession,
    request: Request,
    current_user: User,
    action: str,
    event_data: dict[str, Any],
) -> None:
    await log_audit_event(
        db=db,
        event_type=f"operational_rank.{action}",
        event_category="administration",
        severity="info",
        event_data=event_data,
        user_id=str(current_user.id),
        username=current_user.username,
        ip_address=get_client_ip(request),
        organization_id=str(current_user.organization_id),
    )


def _rank_to_response(
    rank, mirrors: dict[str, list[str] | None], current_user: User
) -> RankResponse:
    granted = mirrors.get(rank.rank_code.lower())
    return RankResponse(
        id=UUID(rank.id),
        organization_id=UUID(rank.organization_id),
        rank_code=rank.rank_code,
        display_name=rank.display_name,
        description=rank.description,
        sort_order=rank.sort_order,
        is_active=rank.is_active,
        eligible_positions=rank.eligible_positions,
        created_at=rank.created_at,
        updated_at=rank.updated_at,
        granted_permissions=granted,
        can_assign=within_grant_ceiling(
            (
                granted
                if granted is not None
                else get_rank_default_permissions(rank.rank_code)
            ),
            _collect_user_permissions(current_user),
        ),
    )


@router.get("", response_model=list[RankResponse])
async def list_ranks(
    is_active: bool | None = Query(None, description="Filter by active status"),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    List all operational ranks for the organization.

    ``can_assign`` is whether the caller may give each one to a member: giving
    a rank that grants more than the caller holds is refused, and reported as
    an escalation attempt, so a picker does not offer those.

    **Authentication required**
    """
    service = OperationalRankService(db)

    # Auto-seed defaults if the org has none yet
    await service.seed_defaults(current_user.organization_id)
    await db.commit()

    ranks = await service.list_ranks(
        organization_id=current_user.organization_id,
        is_active=is_active,
    )
    paginated = ranks[pagination.skip : pagination.skip + pagination.limit]
    mirrors = await stored_rank_permissions(db, current_user.organization_id)
    return [_rank_to_response(r, mirrors, current_user) for r in paginated]


@router.post("", response_model=RankResponse, status_code=status.HTTP_201_CREATED)
async def create_rank(
    request: Request,
    data: RankCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "members.manage")
    ),
    _stepup: User = Depends(require_stepup),
):
    """
    Create a new operational rank.

    **Authentication required**
    **Permissions required:** settings.manage or members.manage
    """
    service = OperationalRankService(db)

    # The same ceiling update_rank applies to a rank_code change, for the same
    # reason: rank_code is the runtime key rank_permissions_for()
    # resolves against, so the code -- not the row -- decides what holding this
    # rank grants. Creating one was unguarded while only settings.manage could
    # reach it, which meant the ladder could gain a chief-coded rung authored by
    # someone who could not have renamed an existing rung into it. members.manage
    # now reaches this handler, so the two paths must agree.
    await _enforce_rank_grant_ceiling(
        current_user, data.rank_code, db, get_client_ip(request)
    )

    # Appended rather than refused: the UI already asks for the end of the
    # ladder, so a roster officer adding a rung sees no difference, and a
    # request that asked for the top is answered with a rung at the bottom
    # instead of a 403 for a field the officer never chose.
    #
    # One past the highest sort_order, NOT the row count. delete_rank removes a
    # row without renumbering the survivors, so the values go sparse: a ladder
    # holding a single rank at order 6 has a count of 1, and appending "at
    # position 1" puts the new rung five places *above* the only rung there is.
    # Since inventory reads a lower sort_order as more senior, that hands the
    # roster officer exactly the rung this carve-out exists to deny them.
    if not _may_order_ladder(current_user):
        existing = await service.list_ranks(current_user.organization_id)
        highest = max((rank.sort_order or 0) for rank in existing) if existing else -1
        data = data.model_copy(update={"sort_order": highest + 1})

    async with handle_service_errors("Failed to create rank"):
        rank = await service.create_rank(
            data=data,
            organization_id=current_user.organization_id,
        )
        # Built first: the audit write may leave the row expired.
        response = _rank_to_response(
            rank,
            await stored_rank_permissions(db, current_user.organization_id),
            current_user,
        )
        await _audit_ladder(
            db,
            request,
            current_user,
            "created",
            {
                "rank_id": str(response.id),
                "rank_code": response.rank_code,
                **_audited_values(response),
            },
        )

    return response


@router.get("/validate", response_model=RankValidationResponse)
async def validate_ranks(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "members.manage")
    ),
):
    """
    Check for active members whose rank does not match any configured rank.

    Archived, retired, and dropped members are excluded — only members
    who are still actively interacting with the platform are checked.

    **Authentication required**
    **Permissions required:** settings.manage or members.manage
    """
    service = OperationalRankService(db)
    issues = await service.validate_ranks(current_user.organization_id)
    return RankValidationResponse(issues=issues, total=len(issues))


@router.get("/{rank_id}", response_model=RankResponse)
async def get_rank(
    rank_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get a specific operational rank by ID.

    **Authentication required**
    """
    service = OperationalRankService(db)
    rank = ensure_found(
        await service.get_rank(rank_id, current_user.organization_id),
        "Rank",
    )

    return _rank_to_response(
        rank,
        await stored_rank_permissions(db, current_user.organization_id),
        current_user,
    )


@router.patch("/{rank_id}", response_model=RankResponse)
async def update_rank(
    request: Request,
    rank_id: UUID,
    data: RankUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "members.manage")
    ),
    _stepup: User = Depends(require_stepup),
):
    """
    Update an operational rank.

    **Authentication required**
    **Permissions required:** settings.manage or members.manage
    """
    service = OperationalRankService(db)

    # A rank code is the runtime key rank_permissions_for() resolves
    # against, and update_rank() cascades a code change to every member who
    # currently holds it -- so renaming one to a code that grants more than
    # the caller's own permissions is the same escalation settings.manage
    # alone must not authorize (CLAUDE.md pitfall 23's aliasing note is the
    # same failure mode: a rank's grants reach the database by a side door).
    # Enforced only on an actual change, matching _enforce_rank_grant_ceiling's
    # other call sites.
    #
    # BOTH codes, not just the destination. Checking only where the rename goes
    # catches escalation and misses its mirror image: renaming `fire_chief` to
    # an unrecognized code passes trivially, because an unknown code grants
    # nothing and nothing is a subset of everything -- and then the cascade
    # rewrites `rank` on every member who held it, so each of them silently
    # loses the chief's permissions and shift eligibility. That is stripping
    # rather than granting, and it needs the same authority: a caller may only
    # disturb a rank whose grants they already hold. It went unnoticed while
    # only settings.manage could reach this handler, since such a caller
    # typically covered every rank anyway; members.manage does not.
    update_data = data.model_dump(exclude_unset=True)
    if "sort_order" in update_data:
        _refuse_ordering(current_user)
    existing = ensure_found(
        await service.get_rank(rank_id, current_user.organization_id), "Rank"
    )
    before = _audited_values(existing)
    if "rank_code" in update_data:
        if update_data["rank_code"] != existing.rank_code:
            # Ahead of the ceiling: a built-in code is refused for everyone,
            # and saying so beats a 403 that implies more authority would do.
            async with handle_service_errors("Failed to update rank"):
                assert_rank_code_may_change(
                    existing.rank_code, update_data["rank_code"]
                )
            await _enforce_rank_grant_ceiling(
                current_user, existing.rank_code, db, get_client_ip(request)
            )
            await _enforce_rank_grant_ceiling(
                current_user, update_data["rank_code"], db, get_client_ip(request)
            )

    async with handle_service_errors("Failed to update rank"):
        rank = await service.update_rank(
            rank_id=rank_id,
            data=data,
            organization_id=current_user.organization_id,
            actor_id=str(current_user.id),
            actor_username=current_user.username,
            ip_address=get_client_ip(request),
        )

    ensure_found(rank, "Rank")
    response = _rank_to_response(
        rank,
        await stored_rank_permissions(db, current_user.organization_id),
        current_user,
    )
    changes = {
        field: {"old": before[field], "new": new}
        for field, new in _audited_values(response).items()
        if before[field] != new
    }
    if changes:
        async with handle_service_errors("Failed to update rank"):
            await _audit_ladder(
                db,
                request,
                current_user,
                "updated",
                {
                    "rank_id": str(response.id),
                    "rank_code": response.rank_code,
                    "changes": changes,
                },
            )

    return response


@router.delete("/{rank_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_rank(
    request: Request,
    rank_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "members.manage")
    ),
    _stepup: User = Depends(require_stepup),
):
    """
    Delete an operational rank.

    **Authentication required**
    **Permissions required:** settings.manage or members.manage
    """
    service = OperationalRankService(db)
    existing = ensure_found(
        await service.get_rank(rank_id, current_user.organization_id), "Rank"
    )
    removed = {
        "rank_id": str(existing.id),
        "rank_code": existing.rank_code,
        **_audited_values(existing),
    }
    async with handle_service_errors("Failed to delete rank"):
        deleted = await service.delete_rank(rank_id, current_user.organization_id)
        ensure_found(deleted, "Rank")
        await _audit_ladder(db, request, current_user, "deleted", removed)


@router.post("/reorder", response_model=list[RankResponse])
async def reorder_ranks(
    request: Request,
    data: RankReorderRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "members.manage")
    ),
):
    """
    Batch-update sort order for multiple ranks.

    **Authentication required**
    **Permissions required:** settings.manage (ordering decides which
    restricted inventory a rank's holders may see, so it is not part of the
    members.manage widening)
    """
    _refuse_ordering(current_user)

    service = OperationalRankService(db)
    ranks = await service.reorder_ranks(
        organization_id=current_user.organization_id,
        items=[
            {"id": str(item.id), "sort_order": item.sort_order} for item in data.ranks
        ],
    )
    mirrors = await stored_rank_permissions(db, current_user.organization_id)
    response = [_rank_to_response(r, mirrors, current_user) for r in ranks]
    await _audit_ladder(
        db,
        request,
        current_user,
        "reordered",
        {"order": [rank.rank_code for rank in response]},
    )
    return response
