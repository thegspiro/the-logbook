"""
Roles API Endpoints

Post-Onboarding Role Management endpoints for:
- Role CRUD operations (add/edit/delete roles)
- Permission management
- User-role assignments
- Role cloning
"""

from contextlib import asynccontextmanager
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import (
    _collect_user_permissions,
    get_current_user,
    require_permission,
    require_stepup,
    within_grant_ceiling,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.permissions import (
    get_admin_role_slugs,
    get_permission_details,
    get_permissions_by_category,
    permission_matches,
)
from app.core.security_middleware import get_client_ip
from app.core.utils import ensure_found, handle_service_errors, safe_error_detail
from app.models.user import User
from app.schemas.role import (
    PermissionCategory,
    PermissionDetail,
    RoleCloneRequest,
    RoleCreate,
    RoleResponse,
    RoleUpdate,
    RoleUserItem,
    RoleUsersResponse,
    RoleWithUserCount,
    UserPermissionsResponse,
)
from app.services.role_service import DuplicatePositionNameError, role_service
from app.services.security_monitoring import report_privilege_escalation_attempt
from app.utils.member_names import format_legal_name

router = APIRouter()


async def _enforce_permission_grant_ceiling(
    current_user: User,
    permissions: list[str] | None,
    db: AsyncSession,
    ip_address: str | None,
) -> None:
    """Prevent privilege escalation when minting or editing a role.

    A caller may only create or update a role to contain permissions that are a
    subset of their own effective permissions. Without this ceiling, a holder of
    a role-management permission could add ``*`` / ``security.manage`` / etc. to
    any role (including the org-wide ``member`` system role every user carries)
    and mass-grant privileges beyond their own authority.

    Wildcards are honored via ``permission_matches``: a caller with ``settings.*``
    may grant ``settings.edit``, and only a ``*`` holder may put ``*`` on a role.

    A blocked attempt is audited, and repeated ones raise a CRITICAL alert.
    """
    if not permissions:
        return
    caller_perms = _collect_user_permissions(current_user)
    for perm in permissions:
        if not permission_matches(perm, caller_perms):
            await report_privilege_escalation_attempt(
                db, str(current_user.id), f"permission:{perm}", ip_address
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "You cannot grant a role permissions beyond your own "
                    f"(offending permission: {perm})."
                ),
            )


async def _enforce_role_edit_ceiling(
    current_user: User,
    existing_permissions: list[str] | None,
    db: AsyncSession,
    ip_address: str | None,
    *,
    verb: str = "edit",
) -> None:
    """Prevent a lower-privileged caller from editing a MORE-privileged role.

    ORU-7: the grant ceiling only validates the *new* permission list, and it
    early-returns on an empty list — so a caller who cannot grant ``*`` could
    still set the ``*`` "System Owner" role's permissions to ``[]`` (the
    early-return bypass), or downgrade it to their own subset, gutting the
    tenant's wildcard admin (availability/sabotage). Editing or
    deleting a role therefore also requires the caller's own ceiling to already
    cover the role's CURRENT permissions — i.e. you cannot edit a role more
    privileged than you could have created. (The separate last-admin guard
    ensures *some* admin survives; this stops the downgrade/sabotage of a
    specific higher role.)
    """
    if not existing_permissions:
        return
    caller_perms = _collect_user_permissions(current_user)
    for perm in existing_permissions:
        if not permission_matches(perm, caller_perms):
            await report_privilege_escalation_attempt(
                db,
                str(current_user.id),
                f"{verb}-role-permission:{perm}",
                ip_address,
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"You cannot {verb} a role that holds permissions beyond your "
                    f"own (offending permission: {perm})."
                ),
            )


# ============================================
# Permission Endpoints
# ============================================


@router.get("/permissions", response_model=list[PermissionDetail])
async def list_permissions(
    current_user: User = Depends(get_current_user),
):
    """
    Get list of all available permissions

    Returns permission details grouped by category for display in the UI.

    **Authentication required**
    """
    return get_permission_details()


@router.get("/permissions/by-category", response_model=list[PermissionCategory])
async def list_permissions_by_category(
    current_user: User = Depends(get_current_user),
):
    """
    Get permissions organized by category

    Useful for building permission selection UI with category grouping.

    **Authentication required**
    """
    categorized = get_permissions_by_category()

    result = []
    for category, permissions in categorized.items():
        result.append(
            {
                "category": category,
                "permissions": [
                    {
                        "name": p.name,
                        "description": p.description,
                        "category": p.category.value,
                    }
                    for p in permissions
                ],
            }
        )

    return result


# ============================================
# Role CRUD Endpoints
# ============================================


@router.get("", response_model=list[RoleWithUserCount])
async def list_roles(
    include_user_count: bool = Query(
        True, description="Include count of users per role"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("positions.view", "roles.view")),
):
    """
    Get all roles for the organization

    Returns all roles including system roles and custom roles with user counts.
    ``can_assign`` is whether the caller may give each one to a member: assigning
    a role that grants more than the caller holds is refused, and reported as an
    escalation attempt, so a picker leaves those out.

    **Authentication required**

    **Permissions required:** positions.view or roles.view
    """
    roles = await role_service.list_roles(
        db=db,
        organization_id=str(current_user.organization_id),
        include_user_count=include_user_count,
    )
    held = _collect_user_permissions(current_user)
    for role in roles:
        role["can_assign"] = within_grant_ceiling(role["permissions"], held)

    return roles


@asynccontextmanager
async def _duplicate_name_409():
    """A reused position name is a conflict, not a malformed request (W05-5)."""
    try:
        yield
    except DuplicatePositionNameError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))


@router.post("", response_model=RoleResponse, status_code=status.HTTP_201_CREATED)
async def create_role(
    role_data: RoleCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "positions.create", "positions.manage_permissions", "roles.create"
        )
    ),
    _stepup: User = Depends(require_stepup),
):
    """
    Create a new custom role

    System roles cannot be created through this endpoint.

    **Authentication required**

    **Permissions required:** positions.create, positions.manage_permissions, or
    roles.create
    """
    # Prevent privilege escalation: cannot mint a role that exceeds your own
    # permissions.
    await _enforce_permission_grant_ceiling(
        current_user, role_data.permissions, db, get_client_ip(request)
    )

    async with handle_service_errors("Failed to create role"), _duplicate_name_409():
        role = await role_service.create_role(
            db=db,
            organization_id=str(current_user.organization_id),
            name=role_data.name,
            permissions=role_data.permissions,
            created_by=str(current_user.id),
            description=role_data.description,
            priority=role_data.priority,
            is_system=False,
            kind=role_data.kind,
            audit_username=current_user.username,
            audit_ip_address=get_client_ip(request),
            audit_user_agent=request.headers.get("user-agent"),
        )

        return role


@router.get("/{role_id:uuid}", response_model=RoleResponse)
async def get_role(
    role_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("positions.view", "roles.view")),
):
    """
    Get a specific role by ID

    **Authentication required**

    **Permissions required:** positions.view or roles.view
    """
    role = ensure_found(
        await role_service.get_role(
            db=db,
            role_id=str(role_id),
            organization_id=str(current_user.organization_id),
        ),
        "Role",
    )

    return role


@router.patch("/{role_id:uuid}", response_model=RoleResponse)
async def update_role(
    role_id: UUID,
    role_update: RoleUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "positions.edit",
            "positions.update",
            "positions.manage_permissions",
            "roles.edit",
            "roles.update",
        )
    ),
    _stepup: User = Depends(require_stepup),
):
    """
    Update a role

    System roles can have their permissions and description updated. The system
    position identified by the immutable ``member`` slug may also have its display
    name customized. Other system-position names cannot be changed, and no
    position slug can be changed through this API.

    **Authentication required**

    **Permissions required:** positions.edit, positions.manage_permissions,
    positions.update, roles.edit, or roles.update
    """
    existing_role = ensure_found(
        await role_service.get_role(
            db, str(role_id), str(current_user.organization_id)
        ),
        "Role",
    )

    if (
        role_update.name is not None
        and existing_role.is_system
        and existing_role.slug != "member"
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot rename this system position",
        )

    # Prevent privilege escalation: cannot raise a role's permissions above your
    # own (guards the org-wide "member" system role in particular).
    await _enforce_permission_grant_ceiling(
        current_user, role_update.permissions, db, get_client_ip(request)
    )

    # ORU-7: and you cannot EDIT a role whose current permissions already exceed
    # your ceiling — otherwise the empty-list early-return above lets a non-`*`
    # caller wipe/downgrade the `*` System Owner role. Renaming or re-kinding
    # one counts as an edit (ORU2-34).
    await _enforce_role_edit_ceiling(
        current_user, existing_role.permissions, db, get_client_ip(request)
    )

    async with handle_service_errors("Failed to update role"), _duplicate_name_409():
        role = await role_service.update_role(
            db=db,
            role_id=str(role_id),
            organization_id=str(current_user.organization_id),
            updated_by=str(current_user.id),
            name=role_update.name,
            description=role_update.description,
            permissions=role_update.permissions,
            priority=role_update.priority,
            kind=role_update.kind,
            audit_username=current_user.username,
            audit_ip_address=get_client_ip(request),
            audit_user_agent=request.headers.get("user-agent"),
        )

        return role


@router.delete("/{role_id:uuid}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_role(
    role_id: UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "positions.delete", "positions.manage_permissions", "roles.delete"
        )
    ),
    _stepup: User = Depends(require_stepup),
):
    """
    Delete a role

    System roles cannot be deleted.

    **Authentication required**

    **Permissions required:** positions.delete, positions.manage_permissions, or
    roles.delete
    """
    # Guard: prevent deletion of system positions at the API layer
    position = ensure_found(
        await role_service.get_role(
            db, str(role_id), str(current_user.organization_id)
        ),
        "Role",
    )
    if position.is_system:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot delete system positions",
        )
    # Deleting takes the role from every holder, so it needs the ceiling that
    # granting it does (ORU2-34).
    await _enforce_role_edit_ceiling(
        current_user,
        position.permissions,
        db,
        get_client_ip(request),
        verb="delete",
    )

    try:
        await role_service.delete_role(
            db=db,
            role_id=str(role_id),
            organization_id=str(current_user.organization_id),
            deleted_by=str(current_user.id),
            audit_username=current_user.username,
            audit_ip_address=get_client_ip(request),
            audit_user_agent=request.headers.get("user-agent"),
        )
    except ValueError as e:
        if "not found" in str(e).lower():
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail=safe_error_detail(e)
            )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )


@router.post(
    "/{role_id:uuid}/clone",
    response_model=RoleResponse,
    status_code=status.HTTP_201_CREATED,
)
async def clone_role(
    role_id: UUID,
    clone_request: RoleCloneRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "positions.create", "positions.manage_permissions", "roles.create"
        )
    ),
    _stepup: User = Depends(require_stepup),
):
    """
    Clone an existing role with new name and slug

    Creates a copy of the role with all its permissions.
    The cloned role is always a custom role (not a system role).

    **Authentication required**

    **Permissions required:** positions.create, positions.manage_permissions, or
    roles.create
    """
    # Prevent privilege escalation: cloning copies all of the source role's
    # permissions, so the caller must already hold every one of them.
    source_role = ensure_found(
        await role_service.get_role(
            db=db,
            role_id=str(role_id),
            organization_id=str(current_user.organization_id),
        ),
        "Role",
    )
    await _enforce_permission_grant_ceiling(
        current_user, source_role.permissions, db, get_client_ip(request)
    )

    try:
        role = await role_service.clone_role(
            db=db,
            source_role_id=str(role_id),
            organization_id=str(current_user.organization_id),
            new_name=clone_request.name,
            created_by=str(current_user.id),
            new_description=clone_request.description,
        )

        await log_audit_event(
            db=db,
            event_type="role_cloned",
            event_category="access_control",
            severity="warning",
            event_data={
                "source_role_id": str(role_id),
                "new_role_id": str(role.id),
                "new_role_name": role.name,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        return role
    except DuplicatePositionNameError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    except ValueError as e:
        if "not found" in str(e).lower():
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail=safe_error_detail(e)
            )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )


@router.get("/{role_id:uuid}/users", response_model=RoleUsersResponse)
async def get_role_users(
    role_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("positions.view", "roles.view", "users.view")
    ),
):
    """
    Get all users assigned to a specific role

    **Authentication required**

    **Permissions required:** positions.view, roles.view, or users.view
    """
    role = ensure_found(
        await role_service.get_role(
            db=db,
            role_id=str(role_id),
            organization_id=str(current_user.organization_id),
        ),
        "Role",
    )

    users = await role_service.get_users_with_role(
        db=db,
        role_id=str(role_id),
        organization_id=str(current_user.organization_id),
    )

    return RoleUsersResponse(
        role_id=role.id,
        role_name=role.name,
        users=[
            RoleUserItem(
                id=user.id,
                username=user.username,
                email=user.email,
                first_name=user.first_name,
                last_name=user.last_name,
                preferred_name=user.preferred_name,
                full_name=format_legal_name(user.first_name, user.last_name) or None,
                display_name=user.display_name or None,
                is_active=user.is_active,
            )
            for user in users
        ],
        total_count=len(users),
    )


# ============================================
# User-Role Assignment Endpoints
# NOTE: The canonical user-role CRUD endpoints live in users.py
# (GET/PUT/POST/DELETE /users/{user_id}/roles).
# This file only provides the permissions lookup and current-user helpers.
# ============================================


@router.get("/user/{user_id}/permissions", response_model=UserPermissionsResponse)
async def get_user_permissions(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("users.view", "positions.view", "roles.view")
    ),
):
    """
    Get all permissions for a specific user, from their roles and their rank

    **Authentication required**

    **Permissions required:** positions.view, roles.view, or users.view
    """
    # Verify user exists in same organization
    result = await db.execute(
        select(User)
        .where(
            User.id == str(user_id),
            User.organization_id == current_user.organization_id,
        )
        .options(selectinload(User.positions))
    )
    user = ensure_found(result.scalar_one_or_none(), "User")

    # What the permission checks enforce, the rank's own grants included.
    permissions = _collect_user_permissions(user)
    roles = await role_service.get_user_roles(db=db, user_id=str(user_id))

    return UserPermissionsResponse(
        user_id=user_id,
        permissions=sorted(list(permissions)),
        roles=[role.name for role in roles],
    )


# ============================================
# Current User Endpoints
# ============================================


@router.get("/my/roles", response_model=list[RoleResponse])
async def get_my_roles(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get all roles assigned to the current user

    No special permissions required - users can always view their own roles.
    **Authentication required**
    """
    roles = await role_service.get_user_roles(db=db, user_id=str(current_user.id))
    return roles


@router.get("/my/permissions", response_model=UserPermissionsResponse)
async def get_my_permissions(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get all permissions for the current user, from their roles and their rank

    No special permissions required - users can always view their own permissions.
    **Authentication required**
    """
    permissions = _collect_user_permissions(current_user)
    roles = await role_service.get_user_roles(db=db, user_id=str(current_user.id))

    return UserPermissionsResponse(
        user_id=current_user.id,
        permissions=sorted(list(permissions)),
        roles=[role.name for role in roles],
    )


# ============================================
# Admin Access Check
# ============================================


@router.get("/admin-access/check")
async def check_admin_access(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Check if the current user has access to the Members admin page

    Returns True if the user has one of the admin roles or admin-related permissions.
    **Authentication required**
    """
    permissions = _collect_user_permissions(current_user)
    roles = await role_service.get_user_roles(db=db, user_id=str(current_user.id))

    # Check for admin access - either through admin roles or specific permissions
    admin_role_slugs = get_admin_role_slugs()
    user_role_slugs = {role.slug for role in roles}

    has_admin_role = bool(user_role_slugs.intersection(admin_role_slugs))

    # Admin permissions that grant access to member management
    admin_permissions = {
        "users.view",
        "users.create",
        "users.edit",
        "users.delete",
        "roles.view",
        "roles.create",
        "roles.edit",
        "roles.delete",
        "admin.access",
        "members.manage",
    }

    # Wildcard-aware: a role granting e.g. "users.*" must satisfy "users.view".
    granted_admin_permissions = sorted(
        p for p in admin_permissions if permission_matches(p, permissions)
    )
    has_admin_permission = bool(granted_admin_permissions)

    return {
        "has_access": has_admin_role or has_admin_permission,
        "admin_roles": admin_role_slugs,
        "user_roles": [role.slug for role in roles],
        "admin_permissions": granted_admin_permissions,
    }
