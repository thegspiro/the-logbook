"""
Role Management Service

Comprehensive service for managing roles, permissions, and user-role assignments.
Includes audit logging for all role-related changes.
"""

import re
from typing import Any, Dict, List, Optional, Set
from uuid import uuid4

from loguru import logger
from sqlalchemy import Select, delete, func, insert, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.audit import log_audit_event
from app.core.event_audience import meetings_inviting_position
from app.core.permissions import (
    POSITION_KINDS,
    default_positions_for,
    describe_invalid_permission_grants,
    get_rank_default_permissions,
    invalid_permission_grants,
    permission_matches,
    permission_matches_any,
)
from app.models.event import Event
from app.models.member_position_term import note_position_actor, sync_position_terms
from app.models.user import Organization, Role, User, user_roles
from app.services.admin_continuity_service import (
    assert_positions_retain_administrator,
    assert_role_change_retains_administrator,
)
from app.services.documents_service import release_position_from_folders
from app.services.event_service import EventService
from app.services.messaging_service import release_role_from_messages
from app.services.suggestion_service import assert_position_not_sole_box_reviewer
from app.utils.org_scoping import assert_all_in_org, assert_in_org
from app.utils.sql_results import rows_affected


def slugify(name: str) -> str:
    """Convert a role name to a URL/DB-safe slug.

    Examples:
        "Training Officer" -> "training_officer"
        "Assistant Chief" -> "assistant_chief"
    """
    slug = name.lower().strip()
    slug = re.sub(r"[^a-z0-9]+", "_", slug)
    slug = slug.strip("_")
    return slug


class DuplicatePositionNameError(ValueError):
    """A position name another position in the organization already uses.

    W05-5: two positions named alike are indistinguishable wherever one is
    picked to grant — Role Management, Manage Roles — so a new or renamed one
    may not reuse a name (compared trimmed and case-insensitively). Positions
    that already share a name are left alone; the Role Management screen marks
    them so an administrator can rename one.
    """


class RoleManagementService:
    """
    Service for comprehensive role management.

    Features:
    - CRUD operations for roles
    - User-role assignments
    - Permission validation
    - Role cloning
    - Audit logging for all changes
    """

    # ============================================
    # Role CRUD Operations
    # ============================================

    async def list_roles(
        self,
        db: AsyncSession,
        organization_id: str,
        include_user_count: bool = False,
    ) -> List[Dict[str, Any]]:
        """
        List all roles for an organization.

        Args:
            organization_id: Organization ID
            include_user_count: Whether to include count of users per role

        Returns:
            List of role dictionaries with optional user counts
        """
        query = (
            select(Role)
            .where(Role.organization_id == str(organization_id))
            .order_by(Role.priority.desc(), Role.name)
        )

        result = await db.execute(query)
        roles = result.scalars().all()

        role_list = []
        for role in roles:
            role_dict = {
                "id": str(role.id),
                "organization_id": role.organization_id,
                "name": role.name,
                "slug": role.slug,
                "description": role.description,
                "permissions": role.permissions or [],
                "is_system": role.is_system,
                "priority": role.priority,
                "mirrors_rank": role.mirrors_rank,
                "kind": role.kind or "office",
                "created_at": role.created_at,
                "updated_at": role.updated_at,
            }

            if include_user_count:
                count_result = await db.execute(self._holder_count(role.id))
                role_dict["user_count"] = count_result.scalar() or 0

            role_list.append(role_dict)

        return role_list

    async def get_role(
        self,
        db: AsyncSession,
        role_id: str,
        organization_id: str,
    ) -> Optional[Role]:
        """Get a specific role by ID."""
        result = await db.execute(
            select(Role).where(
                Role.id == role_id, Role.organization_id == organization_id
            )
        )
        role: Optional[Role] = result.scalar_one_or_none()
        return role

    async def get_role_by_slug(
        self,
        db: AsyncSession,
        slug: str,
        organization_id: str,
    ) -> Optional[Role]:
        """Get a role by its slug."""
        result = await db.execute(
            select(Role).where(
                Role.slug == slug, Role.organization_id == organization_id
            )
        )
        role: Optional[Role] = result.scalar_one_or_none()
        return role

    async def create_role(
        self,
        db: AsyncSession,
        organization_id: str,
        name: str,
        permissions: List[str],
        created_by: str,
        slug: Optional[str] = None,
        description: Optional[str] = None,
        priority: int = 0,
        is_system: bool = False,
        kind: str = "office",
        audit_username: Optional[str] = None,
        audit_ip_address: Optional[str] = None,
        audit_user_agent: Optional[str] = None,
    ) -> Role:
        """
        Create a new role.

        Args:
            organization_id: Organization ID
            name: Role display name
            slug: Role slug (unique per organization). Auto-generated from
                name when not provided.
            permissions: List of permission names
            created_by: User ID creating the role
            description: Optional description
            priority: Role priority (higher = more powerful)
            is_system: Whether this is a system role

        Returns:
            Created Role object

        Raises:
            ValueError: If slug already exists or permissions are invalid
        """
        await self._assert_position_name_free(db, organization_id, name)

        # Auto-generate slug from name when not provided
        if not slug:
            slug = slugify(name)

        # Deduplicate: append _2, _3, … when the slug already exists
        base_slug = slug
        counter = 1
        while await self.get_role_by_slug(db, slug, organization_id):
            counter += 1
            slug = f"{base_slug}_{counter}"

        # Validate permissions
        invalid = invalid_permission_grants(permissions)
        if invalid:
            raise ValueError(describe_invalid_permission_grants(invalid))

        if kind not in POSITION_KINDS or kind == "system":
            # Mirrors update_role's check: a position is an office or a
            # committee through this surface. "system" is reserved for the
            # platform's own seeded rows (`initialize_default_roles` builds
            # those directly, never through this method), so a future caller
            # cannot mint a fake "system" position by calling create_role.
            raise ValueError(
                f"Unknown position kind '{kind}'. Expected one of: "
                f"{', '.join(k for k in POSITION_KINDS if k != 'system')}."
            )

        # Create role
        role = Role(
            id=str(uuid4()),
            organization_id=organization_id,
            name=name,
            slug=slug,
            description=description,
            permissions=permissions,
            is_system=is_system,
            priority=priority,
            kind=kind,
        )

        db.add(role)
        try:
            await db.flush()
            audit = await log_audit_event(
                db=db,
                event_type="role_created",
                event_category="roles",
                severity="info",
                event_data={
                    "role_id": str(role.id),
                    "role_name": name,
                    "role_slug": slug,
                    "permissions_count": len(permissions),
                },
                user_id=created_by,
                username=audit_username,
                ip_address=audit_ip_address,
                user_agent=audit_user_agent,
                organization_id=organization_id,
            )
            if audit is None:
                raise RuntimeError("Failed to write role creation audit entry")
            await db.commit()
        except Exception:
            await db.rollback()
            raise
        await db.refresh(role)

        logger.info(f"Role created: {name} ({slug}) by user {created_by}")

        return role

    async def _assert_position_name_free(
        self,
        db: AsyncSession,
        organization_id: str,
        name: str,
        exclude_role_id: Optional[str] = None,
    ) -> None:
        """Raise DuplicatePositionNameError if another position uses ``name``.

        A read-then-write (Pitfall #27): the organization row is locked first so
        two concurrent creates of the same name serialize, and the lookup is a
        locking read so the second sees the first's committed row rather than
        its own transaction's snapshot.
        """
        await db.execute(
            select(Organization.id)
            .where(Organization.id == str(organization_id))
            .with_for_update()
        )
        query = (
            select(Role.id)
            .where(
                Role.organization_id == str(organization_id),
                func.lower(func.trim(Role.name)) == name.strip().lower(),
            )
            .with_for_update()
        )
        if exclude_role_id is not None:
            query = query.where(Role.id != str(exclude_role_id))
        if (await db.execute(query.limit(1))).first() is not None:
            raise DuplicatePositionNameError(
                f'A position named "{name.strip()}" already exists. '
                "Choose a name no other position uses."
            )

    async def update_role(
        self,
        db: AsyncSession,
        role_id: str,
        organization_id: str,
        updated_by: str,
        name: Optional[str] = None,
        description: Optional[str] = None,
        permissions: Optional[List[str]] = None,
        priority: Optional[int] = None,
        kind: Optional[str] = None,
        audit_username: Optional[str] = None,
        audit_ip_address: Optional[str] = None,
        audit_user_agent: Optional[str] = None,
    ) -> Role:
        """
        Update a role.

        System roles can only have their permissions and description updated,
        except that the baseline ``member`` position's display name may also be
        customized. Position slugs are never updated by this method.

        Args:
            role_id: Role ID to update
            organization_id: Organization ID
            updated_by: User ID making the update
            name: New display name (only the ``member`` system position and
                custom positions may be renamed)
            description: New description
            permissions: New permissions list
            priority: New priority (ignored for system roles)

        Returns:
            Updated Role object

        Raises:
            ValueError: If role not found or update is invalid
        """
        role = await self.get_role(db, role_id, organization_id)
        if not role:
            raise ValueError("Role not found")

        # Only a real rename is checked, so saving one of a pair that already
        # shares a name (without renaming it) still works. A system position
        # that cannot be renamed at all is refused below, with that reason.
        renamable = not role.is_system or role.slug == "member"
        if name is not None and renamable and name.strip() != (role.name or "").strip():
            await self._assert_position_name_free(
                db, organization_id, name, exclude_role_id=role_id
            )

        changes: Dict[str, Dict[str, Any]] = {}

        # System roles: only the member position's display label is customizable.
        # Its stable slug remains the identifier used for baseline assignment and
        # permission resolution.
        if role.is_system:
            if kind is not None and kind != role.kind:
                # A seeded committee stays a committee and a rank mirror stays
                # the platform's: the kind is what the registry says it is.
                raise ValueError("Cannot change the kind of a system position")
            if name is not None:
                if role.slug != "member":
                    raise ValueError("Cannot rename this system position")
                changes["name"] = {"old": role.name, "new": name}
                role.name = name
            if description is not None:
                changes["description"] = {"old": role.description, "new": description}
                role.description = description
            if permissions is not None:
                invalid = invalid_permission_grants(permissions)
                if invalid:
                    raise ValueError(describe_invalid_permission_grants(invalid))
                # A position's permissions are shared by every holder, so
                # emptying the one that carries members.manage locks the whole
                # organization out at once.
                await assert_role_change_retains_administrator(
                    db,
                    organization_id,
                    role_id,
                    permissions,
                    action=f"remove these permissions from '{role.name}'",
                )
                changes["permissions"] = {
                    "old_count": len(role.permissions or []),
                    "new_count": len(permissions),
                }
                role.permissions = permissions
        else:
            # Custom roles: allow all updates
            if name is not None:
                changes["name"] = {"old": role.name, "new": name}
                role.name = name
            if description is not None:
                changes["description"] = {"old": role.description, "new": description}
                role.description = description
            if permissions is not None:
                invalid = invalid_permission_grants(permissions)
                if invalid:
                    raise ValueError(describe_invalid_permission_grants(invalid))
                await assert_role_change_retains_administrator(
                    db,
                    organization_id,
                    role_id,
                    permissions,
                    action=f"remove these permissions from '{role.name}'",
                )
                changes["permissions"] = {
                    "old_count": len(role.permissions or []),
                    "new_count": len(permissions),
                }
                role.permissions = permissions
            if priority is not None:
                changes["priority"] = {"old": role.priority, "new": priority}
                role.priority = priority
            if kind is not None and kind != role.kind:
                if kind not in POSITION_KINDS or kind == "system":
                    raise ValueError(
                        "A position is an office or a committee; 'system' is "
                        "reserved for the platform's own."
                    )
                changes["kind"] = {"old": role.kind, "new": kind}
                role.kind = kind

        if changes:
            try:
                await db.flush()
                audit = await log_audit_event(
                    db=db,
                    event_type="role_updated",
                    event_category="roles",
                    severity="info",
                    event_data={
                        "role_id": str(role.id),
                        "role_name": role.name,
                        "changes": changes,
                    },
                    user_id=updated_by,
                    username=audit_username,
                    ip_address=audit_ip_address,
                    user_agent=audit_user_agent,
                    organization_id=organization_id,
                )
                if audit is None:
                    raise RuntimeError("Failed to write role update audit entry")
                await db.commit()
            except Exception:
                await db.rollback()
                raise
            await db.refresh(role)

            logger.info(f"Role updated: {role.name} by user {updated_by}")

        return role

    async def delete_role(
        self,
        db: AsyncSession,
        role_id: str,
        organization_id: str,
        deleted_by: str,
        audit_username: Optional[str] = None,
        audit_ip_address: Optional[str] = None,
        audit_user_agent: Optional[str] = None,
    ) -> bool:
        """
        Delete a role.

        System roles cannot be deleted.
        Users with this role will have it removed.

        Args:
            role_id: Role ID to delete
            organization_id: Organization ID
            deleted_by: User ID deleting the role

        Returns:
            True if deleted successfully

        Raises:
            ValueError: If role not found, is a system role, is the only
                position that opens a document folder, or is the only reviewer
                of an open suggestion box
        """
        role = await self.get_role(db, role_id, organization_id)
        if not role:
            raise ValueError("Role not found")

        if role.is_system:
            raise ValueError("System roles cannot be deleted")

        role_name = role.name
        role_slug = role.slug

        # A private meeting invited by this position loses its invitation
        # with it, and the seats its holders took go to those waiting. The
        # meetings are read now, while the invitations are still there, and
        # locked first: waitlist promotion locks a meeting before it reads
        # its invitations and their holders, which this deletion removes, and
        # an RSVP locks the meeting before the member's row, which the
        # administrator check below locks.
        meetings = (
            await db.execute(
                meetings_inviting_position(str(role_id))
                .order_by(Event.id)
                .with_for_update(of=Event)
            )
        ).all()

        # Get count of affected users before deletion
        count_result = await db.execute(self._holder_count(str(role_id)))
        affected_users = count_result.scalar() or 0

        await assert_role_change_retains_administrator(
            db,
            organization_id,
            role_id,
            None,
            action=f"delete the position '{role_name}'",
        )

        # Both guards raise before anything changes: a folder left with no
        # position to open it, or an open suggestion box left with nobody to
        # read it.
        await assert_position_not_sole_box_reviewer(db, organization_id, str(role_id))
        released_from = await release_position_from_folders(
            db, organization_id, str(role_id)
        )
        untargeted_messages = await release_role_from_messages(
            db, organization_id, str(role_id), role_name
        )

        # Delete role (cascade will remove user_roles entries). The flush hook
        # in member_position_term closes the holders' open terms first, naming
        # whoever deleted it as the one who ended them.
        note_position_actor(db, deleted_by)
        await db.delete(role)
        try:
            await db.flush()
            audit = await log_audit_event(
                db=db,
                event_type="role_deleted",
                event_category="roles",
                severity="warning",
                event_data={
                    "role_id": role_id,
                    "role_name": role_name,
                    "role_slug": role_slug,
                    "affected_users": affected_users,
                    "removed_from_folders": released_from,
                    "removed_from_message_audiences": untargeted_messages,
                },
                user_id=deleted_by,
                username=audit_username,
                ip_address=audit_ip_address,
                user_agent=audit_user_agent,
                organization_id=organization_id,
            )
            if audit is None:
                raise RuntimeError("Failed to write role deletion audit entry")
            await db.commit()
        except Exception:
            await db.rollback()
            raise

        events = EventService(db)
        for event_id, event_organization_id in sorted(meetings):
            await events.admit_from_waitlist(event_id, event_organization_id)

        logger.info(
            f"Role deleted: {role_name} ({role_slug}) by user {deleted_by}, {affected_users} users affected"
        )

        return True

    async def clone_role(
        self,
        db: AsyncSession,
        source_role_id: str,
        organization_id: str,
        new_name: str,
        created_by: str,
        new_description: Optional[str] = None,
    ) -> Role:
        """
        Clone an existing role with a new name.

        Copies all permissions from the source role.  The slug is
        auto-generated from *new_name*.

        Args:
            source_role_id: Role ID to clone
            organization_id: Organization ID
            new_name: Name for the new role
            created_by: User ID creating the clone
            new_description: Optional new description

        Returns:
            New Role object
        """
        source = await self.get_role(db, source_role_id, organization_id)
        if not source:
            raise ValueError("Source role not found")

        return await self.create_role(
            db=db,
            organization_id=organization_id,
            name=new_name,
            permissions=source.permissions or [],
            created_by=created_by,
            description=new_description or f"Clone of {source.name}",
            priority=source.priority or 0,
            is_system=False,  # Cloned roles are never system roles
            # A copy of a committee is a committee; a copy of anything the
            # platform owns is an ordinary office.
            kind=source.kind if source.kind == "committee" else "office",
        )

    # ============================================
    # User-Role Assignments
    # ============================================

    @staticmethod
    def _holder_count(role_id: str) -> Select[tuple[int]]:
        """How many members hold a position, leaving out deleted ones (ORU2-9).

        The one count behind the positions list and the delete warning; the
        holders list below applies the same rule.
        """
        return (
            select(func.count())
            .select_from(user_roles)
            .join(User, User.id == user_roles.c.user_id)
            .where(
                user_roles.c.position_id == role_id,
                User.deleted_at.is_(None),
            )
        )

    async def get_users_with_role(
        self,
        db: AsyncSession,
        role_id: str,
        organization_id: str,
    ) -> List[User]:
        """Get all users that have a specific role."""
        result = await db.execute(
            select(User)
            .join(user_roles, User.id == user_roles.c.user_id)
            .where(
                user_roles.c.position_id == role_id,
                User.organization_id == organization_id,
                User.deleted_at.is_(None),
            )
            .order_by(User.last_name, User.first_name)
        )
        return list(result.scalars().all())

    async def get_user_roles(
        self,
        db: AsyncSession,
        user_id: str,
    ) -> List[Role]:
        """Get all roles assigned to a user."""
        result = await db.execute(
            select(Role)
            .join(user_roles, Role.id == user_roles.c.position_id)
            .where(user_roles.c.user_id == str(user_id))
            .order_by(Role.priority.desc(), Role.name)
        )
        return list(result.scalars().all())

    async def assign_role_to_user(
        self,
        db: AsyncSession,
        user_id: str,
        role_id: str,
        assigned_by: str,
        *,
        organization_id: str,
    ) -> bool:
        """
        Assign a role to a user.

        ``organization_id`` is required and keyword-only for the reason given
        on :meth:`set_user_roles`: this method has no caller in ``app/``, and
        an unscoped role-assignment helper crosses tenants the moment an
        endpoint wires it up — at which point the reviewer of *that* change
        sees only a one-line service call. Keyword-only so it cannot be
        supplied by accident of argument order; required so no unscoped path
        survives (CLAUDE.md pitfall #14b).

        **It enforces tenancy, not authority.** A caller granting a position
        must additionally hold everything that position grants; that ceiling
        lives at the endpoint layer (``_enforce_role_grant_ceiling`` in
        ``users.py``, which the live ``POST /users/{id}/roles/{role_id}``
        route calls). Any endpoint wired to this method has to call it too.

        Args:
            user_id: User ID, resolved within ``organization_id``
            role_id: Position ID to assign; verified in-org first
            assigned_by: User ID making the assignment
            organization_id: The caller's organization. Bounds both ids.

        Returns:
            True if assigned, False if already assigned

        Raises:
            ValueError: the user is not in this org, or the position is not.
        """
        # Both ids are client-supplied. Bound them before anything is written:
        # a foreign user_id pins this org's position onto another department's
        # member, and a foreign role_id grants this member another
        # department's permission list (XC-1/XC-3).
        await assert_in_org(db, User, user_id, organization_id, label="member")
        await assert_in_org(db, Role, role_id, organization_id, label="position")

        # Check if already assigned
        result = await db.execute(
            select(user_roles).where(
                user_roles.c.user_id == user_id, user_roles.c.position_id == role_id
            )
        )
        if result.first():
            return False  # Already assigned

        # Insert assignment
        await db.execute(
            insert(user_roles).values(
                user_id=user_id,
                position_id=role_id,
                assigned_by=assigned_by,
            )
        )
        await sync_position_terms(db, [(user_id, role_id)], actor_id=assigned_by)
        # Get role name for audit
        role = await db.execute(select(Role.name).where(Role.id == str(role_id)))
        role_name = role.scalar()

        # Audit log
        try:
            audit = await log_audit_event(
                db=db,
                event_type="role_assigned",
                event_category="roles",
                severity="info",
                event_data={
                    "user_id": user_id,
                    "role_id": role_id,
                    "role_name": role_name,
                },
                user_id=assigned_by,
            )
            if audit is None:
                raise RuntimeError("Failed to write role assignment audit entry")
            await db.commit()
        except Exception:
            await db.rollback()
            raise

        logger.info(f"Role '{role_name}' assigned to user {user_id} by {assigned_by}")

        return True

    async def remove_role_from_user(
        self,
        db: AsyncSession,
        user_id: str,
        role_id: str,
        removed_by: str,
        *,
        organization_id: str,
    ) -> bool:
        """
        Remove a role from a user.

        ``organization_id`` is required and keyword-only for the same reason
        as on :meth:`assign_role_to_user` — see that docstring.

        **It enforces tenancy, not continuity.** Stripping a position can take
        an organization's last administrator with it, which is what
        ``assert_positions_retain_administrator`` refuses; the live
        ``DELETE /users/{id}/roles/{role_id}`` route calls it, and any endpoint
        wired to this method has to as well.

        Args:
            user_id: User ID, resolved within ``organization_id``
            role_id: Position ID to remove; verified in-org first
            removed_by: User ID making the removal
            organization_id: The caller's organization. Bounds both ids.

        Returns:
            True if removed, False if wasn't assigned

        Raises:
            ValueError: the user is not in this org, or the position is not.
        """
        await assert_in_org(db, User, user_id, organization_id, label="member")
        await assert_in_org(db, Role, role_id, organization_id, label="position")

        # Get role name for audit before deletion
        role = await db.execute(select(Role.name).where(Role.id == str(role_id)))
        role_name = role.scalar()

        # Delete assignment
        result = await db.execute(
            delete(user_roles).where(
                user_roles.c.user_id == user_id, user_roles.c.position_id == role_id
            )
        )
        if rows_affected(result) == 0:
            return False  # Wasn't assigned
        await sync_position_terms(db, [(user_id, role_id)], actor_id=removed_by)

        # Audit log
        try:
            audit = await log_audit_event(
                db=db,
                event_type="role_removed",
                event_category="roles",
                severity="info",
                event_data={
                    "user_id": user_id,
                    "role_id": role_id,
                    "role_name": role_name,
                },
                user_id=removed_by,
            )
            if audit is None:
                raise RuntimeError("Failed to write role removal audit entry")
            await db.commit()
        except Exception:
            await db.rollback()
            raise

        logger.info(f"Role '{role_name}' removed from user {user_id} by {removed_by}")

        return True

    async def set_user_roles(
        self,
        db: AsyncSession,
        user_id: str,
        role_ids: List[str],
        set_by: str,
        *,
        organization_id: str,
    ) -> List[Role]:
        """
        Set all roles for a user (replaces existing roles).

        ``organization_id`` is required and keyword-only, deliberately. This
        method had no org parameter at all and no caller in ``app/`` — an
        unreachable bulk role-replacement that would have crossed tenants the
        moment an endpoint wired it up, which is a worse failure than a
        missing feature because the reviewer of *that* change sees only a
        one-line service call. Keyword-only so a future caller cannot supply
        it by accident of argument order; required rather than defaulting to
        ``None`` so there is no unscoped path left to forget (the shape
        CLAUDE.md pitfall #14b warns about, and the one
        ``ShiftCompletionService.get_report`` still carries as EC-9).

        Args:
            user_id: User ID, resolved within ``organization_id``
            role_ids: Position IDs to assign; each is verified in-org first
            set_by: User ID making the change
            organization_id: The caller's organization. Bounds every read and
                write below.

        Returns:
            List of newly assigned Role objects

        Raises:
            ValueError: the user is not in this org, or a position is not.
        """
        # Resolve the target inside the org before anything else. The org also
        # bounds the position ids below, so this read has to come first.
        user_result = await db.execute(
            select(User)
            .options(selectinload(User.positions))
            .where(User.id == user_id, User.organization_id == organization_id)
        )
        user = user_result.scalar_one_or_none()
        if user is None:
            raise ValueError("User not found")

        # XC-1: role_ids are client-supplied. Bound them to the org before any
        # of them is stored — an unvalidated one persists a foreign position on
        # this user, and positions carry permissions.
        await assert_all_in_org(db, Role, role_ids, organization_id, label="position")

        # Get current roles
        current_roles = await self.get_user_roles(db, user_id)
        current_role_ids = {str(r.id) for r in current_roles}

        # Calculate changes
        new_role_ids = set(role_ids)
        to_add = new_role_ids - current_role_ids
        to_remove = current_role_ids - new_role_ids

        # Guard the *resulting* set, once, rather than each removal in the
        # loop below: swapping one administrator position for another passes
        # through an intermediate state with neither, which a per-removal
        # check would reject even though the end state is fine.
        if to_remove:
            resulting_permissions: set = set()
            if role_ids:
                roles_result = await db.execute(
                    select(Role).where(
                        Role.id.in_([str(r) for r in role_ids]),
                        Role.organization_id == organization_id,
                    )
                )
                for role in roles_result.scalars().all():
                    resulting_permissions.update(role.permissions or [])
            if user.rank:
                resulting_permissions.update(get_rank_default_permissions(user.rank))
            await assert_positions_retain_administrator(
                db,
                str(user.organization_id),
                user_id,
                resulting_permissions,
                action="remove administrator positions from",
            )

        # Apply the complete replacement directly. Calling the single-assignment
        # methods here would create intermediate commits and duplicate audits.
        if to_remove:
            await db.execute(
                delete(user_roles).where(
                    user_roles.c.user_id == user_id,
                    user_roles.c.position_id.in_(to_remove),
                )
            )
        if to_add:
            await db.execute(
                insert(user_roles),
                [
                    {
                        "user_id": user_id,
                        "position_id": role_id,
                        "assigned_by": set_by,
                    }
                    for role_id in to_add
                ],
            )
        # Core statements above, so the flush hook cannot see them.
        await sync_position_terms(
            db, [(user_id, rid) for rid in to_add | to_remove], actor_id=set_by
        )

        # Audit log the bulk change
        if to_add or to_remove:
            try:
                audit = await log_audit_event(
                    db=db,
                    event_type="user_roles_replaced",
                    event_category="roles",
                    severity="warning",
                    event_data={
                        "user_id": user_id,
                        "roles_added": list(to_add),
                        "roles_removed": list(to_remove),
                        "new_role_ids": role_ids,
                    },
                    user_id=set_by,
                )
                if audit is None:
                    raise RuntimeError("Failed to write role replacement audit entry")
                await db.commit()
            except Exception:
                await db.rollback()
                raise

        # Return updated roles
        return await self.get_user_roles(db, user_id)

    # ============================================
    # Permission Utilities
    # ============================================

    async def get_user_permissions(
        self,
        db: AsyncSession,
        user_id: str,
    ) -> Set[str]:
        """
        Get all permissions for a user based on their roles.

        Returns:
            Set of permission names
        """
        roles = await self.get_user_roles(db, user_id)

        permissions = set()
        for role in roles:
            if role.permissions:
                permissions.update(role.permissions)

        return permissions

    async def user_has_permission(
        self,
        db: AsyncSession,
        user_id: str,
        permission: str,
    ) -> bool:
        """Check if a user has a specific permission (wildcard-aware)."""
        permissions = await self.get_user_permissions(db, user_id)
        return permission_matches(permission, permissions)

    async def user_has_any_permission(
        self,
        db: AsyncSession,
        user_id: str,
        permissions: List[str],
    ) -> bool:
        """Check if a user has any of the specified permissions (wildcard-aware)."""
        user_permissions = await self.get_user_permissions(db, user_id)
        return permission_matches_any(permissions, user_permissions)

    # ============================================
    # Initialization
    # ============================================

    async def initialize_default_roles(
        self,
        db: AsyncSession,
        organization_id: str,
        created_by: str,
        organization_type: str,
    ) -> List[Role]:
        """
        Initialize default roles for an organization.

        Should be called when creating a new organization.

        Nothing calls this today — ``OnboardingService._create_default_roles``
        is the live path. It takes ``organization_type`` anyway, and requires
        it, because an uncalled seeder that hands every agency a fire ladder is
        how the bug this closes would come back the day somebody wires it up.

        Args:
            organization_id: Organization ID
            created_by: User ID creating the roles
            organization_type: Agency type, deciding which positions apply

        Returns:
            List of created Role objects
        """
        created_roles = []

        for slug, role_def in default_positions_for(organization_type).items():
            # Check if role already exists
            existing = await self.get_role_by_slug(db, slug, organization_id)
            if existing:
                continue

            role = Role(
                id=str(uuid4()),
                organization_id=organization_id,
                name=role_def["name"],
                slug=role_def["slug"],
                description=role_def["description"],
                permissions=role_def["permissions"],
                is_system=role_def["is_system"],
                priority=role_def["priority"],
                kind=role_def.get("kind", "office"),
            )

            db.add(role)
            created_roles.append(role)

        if created_roles:
            await db.commit()
            for role in created_roles:
                await db.refresh(role)

            logger.info(
                f"Initialized {len(created_roles)} default roles for organization {organization_id}"
            )

        return created_roles


# Global service instance
role_service = RoleManagementService()
