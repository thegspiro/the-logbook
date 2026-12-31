"""
Users API Endpoints

Endpoints for user management and listing.
"""

import copy
from datetime import datetime, timezone
from typing import Any, Optional
from uuid import UUID

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Cookie,
    Depends,
    File,
    Header,
    HTTPException,
    Query,
    Request,
    UploadFile,
    status,
)
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from loguru import logger
from pydantic import EmailStr, TypeAdapter, ValidationError
from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import (
    AtStation,
    _collect_user_permissions,
    _has_permission,
    access_token_from,
    ensure_stepup,
    get_current_user,
    get_request_enabled_modules,
    request_access_token,
    require_permission,
    require_stepup,
    retained_user_permissions,
    within_grant_ceiling,
)
from app.core.audit import log_audit_event
from app.core.config import settings
from app.core.constants import AUDIT_EVENT_ACCOUNT_UNLOCKED, ROLE_MEMBER
from app.core.database import database_manager, get_db
from app.core.error_codes import CodedHTTPException, ErrorCode
from app.core.permissions import member_rank_permissions
from app.core.security import email_fingerprints
from app.core.security_middleware import check_rate_limit, get_client_ip
from app.core.utils import safe_error_detail
from app.models.audit import AuditLog
from app.models.directory_account import DirectoryAccountStatus
from app.models.document import Document
from app.models.inventory import CheckOutRecord, ItemAssignment, ItemIssuance
from app.models.member_position_term import note_position_actor, sync_position_terms
from app.models.passkey import UserPasskey
from app.models.pending_file_deletion import PendingDeletionReason
from app.models.training import TrainingRecord as TrainingRecordModel
from app.models.user import (
    CURRENT_MEMBER_STATUSES,
    Organization,
    Role,
    User,
    UserStatus,
    user_roles,
)
from app.schemas.auth import PasskeyResponse
from app.schemas.role import UserRoleAssignment, UserRoleResponse
from app.schemas.user import (
    AdminPasswordReset,
    AdminUserCreate,
    BottomNavigationPreference,
    ContactInfoUpdate,
    DeletionImpactRecord,
    DeletionImpactResponse,
    EventNeeds,
    MemberAuditLogEntry,
    MemberCreateResponse,
    MemberDirectoryAccountSummary,
    MemberDirectoryEntry,
    MemberEmailChoice,
    MemberEmailChoicesResponse,
    MemberProfileResponse,
    PastPositionResponse,
    ProfileVisibility,
    UserListResponse,
    UserProfileResponse,
    UserUpdate,
    UserWithRolesResponse,
    normalize_bottom_nav_slots,
    resolve_profile_visibility,
)
from app.services import passkey_service
from app.services.admin_continuity_service import (
    LastAdministratorError,
    assert_not_last_administrator,
    assert_positions_retain_administrator,
    assert_rank_change_retains_administrator,
    lock_administrator_continuity,
    rank_grants_administrator,
)
from app.services.clearance_training import tell_new_member
from app.services.contact_copy_erasure import erase_member_contact_copies
from app.services.department_email import generate_department_email
from app.services.directory_account_service import (
    DirectoryAccountService,
    credentials_html,
    credentials_text,
    provider_info,
)
from app.services.documents_service import member_folder_name
from app.services.dues_terms import refuse_excusing_own_dues
from app.services.email_policy import (
    EMAIL_POLICIES,
    EmailAudience,
    clean_email_kind_choices,
    department_required_kinds,
    is_required,
    member_choice,
)
from app.services.email_service import describe_send_failure, welcome_email_can_send
from app.services.event_service import EventService
from app.services.instructor_erasure import replace_instructor_name
from app.services.ip_security_service import ip_security_service
from app.services.member_documents import erase_member_documents
from app.services.member_files import collect_member_files
from app.services.member_position_term_service import past_positions_for
from app.services.member_retirement_service import RETURN_THEM_FIRST
from app.services.member_service_history_service import MemberServiceHistoryService
from app.services.member_shift_release_service import (
    release_future_shift_commitments,
)
from app.services.module_documents import rename_record_folder
from app.services.notification_erasure import erase_member_from_notifications
from app.services.oauth_service import provider_display_name
from app.services.operational_rank_service import (
    OperationalRankService,
    rank_not_configured_message,
)
from app.services.organization_service import OrganizationService
from app.services.pending_file_deletions import (
    enqueue as enqueue_pending_file_deletions,
)
from app.services.pending_file_deletions import (
    process as process_pending_file_deletions,
)
from app.services.rank_permissions import rank_permissions_for
from app.services.security_monitoring import report_privilege_escalation_attempt
from app.services.separation_of_duties import SeparationOfDutiesError
from app.services.staffing_clearance_service import StaffingClearanceService
from app.services.station_pin_service import forget_station_pin
from app.services.upload_scanning import reject_if_malicious
from app.services.user_deletion_service import (
    count_records_removed_with_member,
    delete_transferred_applications,
    find_hard_delete_blockers,
    release_user_references,
    return_member_inventory,
)
from app.services.user_service import UserService
from app.utils.membership import (
    ADMINISTRATIVE_RANK_MESSAGE,
    DEACTIVATED_EMAIL_MESSAGE,
    DEACTIVATED_USERNAME_MESSAGE,
    DEFAULT_CLASS,
    MemberStatus,
    accepted_member_statuses,
    canonical_member_status,
    is_administrative,
    split_membership_type,
)
from app.utils.org_locks import SIGNUP_MATCHING, lock_organization_scope
from app.utils.phone_numbers import validate_contact_phone, validate_member_phone
from app.utils.security_notifications import notify_security_event


def _refused_field(field: str, error: ValueError) -> RequestValidationError:
    """A 422 on one field, in the shape of any other validation failure, so the
    form flags it and saves the rest."""
    return RequestValidationError(
        [
            {
                "loc": ("body", field),
                "msg": safe_error_detail(error),
                "type": "value_error",
            }
        ]
    )


def _request_origin(request: Request) -> dict[str, Optional[str]]:
    """Where an audited change came from: the caller's address and browser.

    Spread into ``log_audit_event`` so a row on a member's record says from
    where an administrator acted, not only who did (W02 second pass).
    """
    return {
        "ip_address": get_client_ip(request),
        "user_agent": request.headers.get("user-agent"),
    }


router = APIRouter()

# Preference keys no sender reads any more; dropped on the member's next save.
_RETIRED_PREFERENCE_KEYS = frozenset({"email"})


async def _rate_limit_admin_reset(request: Request) -> None:
    """Rate limit admin password resets: 5 per 5 minutes."""
    await check_rate_limit(
        request,
        max_requests=5,
        window_seconds=300,
        lockout_seconds=900,
        scope="admin_password_reset",
    )


@router.get("", response_model=list[UserListResponse])
async def list_users(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        # members.view ("View member list") is the baseline grant every default
        # position carries — this is the member directory, and RPT-3 already
        # settled members.view as the roster-read permission for reports.
        require_permission("users.view", "members.view", "members.manage")
    ),
    include_former: bool = Query(
        False,
        description=(
            "Also list dropped, retired and archived members. Honoured for "
            "history.manage while the History module is on, whose person "
            "records link to members who have left; members.manage always "
            "receives them."
        ),
    ),
    enabled_modules: frozenset[str] | None = Depends(get_request_enabled_modules),
    at_station: AtStation = False,
):
    """
    List all members in the organization

    Former members (dropped, retired, archived) are listed only for a caller
    with `members.manage`, or with `history.manage` asking `include_former`
    while the History module is enabled.

    Contact information (email, phone, mobile) will be included only if:
    1. The organization has enabled contact info visibility in settings
    2. The specific fields (email, phone, mobile) are enabled

    A privacy notice should be displayed when contact information is shown,
    stating that it is for department purposes only and should not be used
    for commercial purposes.

    At a shared station the list is only what picking a name needs: no contact
    information, username or hire date, and no former members.

    **Authentication required**

    **Permissions required:** members.manage, members.view, or users.view
    """
    user_service = UserService(db)
    include_contact_info, contact_settings = await _roster_contact_settings(
        db, current_user.organization_id
    )

    # Get users with conditional contact info. Members-managers are exempt
    # from the subject's own choice, as they are on the profile endpoint: they
    # maintain these records, and the choice governs what the *roster* shows
    # the general membership. The organisation ceiling still applies here as
    # it always has for this list.
    #
    # Only members-managers are sent former members (dropped, retired,
    # archived): owner decision 2026-12-20. Everybody else's pickers and name
    # lookups get the current membership, and an old record naming somebody
    # who has left reads "Former member" for them.
    # The history module is the exception: a historian links a person record
    # to the member account of somebody long gone, so history.manage may ask
    # for former members too. Their contact details are still governed by the
    # member's own choice, as for any non-manager. The exception lasts only
    # while the department runs the History module: switching it off blocks
    # /history, and must not leave this list open to the grant it served.
    permissions = _collect_user_permissions(current_user)
    is_manager = _has_permission("members.manage", permissions)
    history_on = enabled_modules is not None and "history" in enabled_modules
    sees_former = is_manager or (
        include_former and history_on and _has_permission("history.manage", permissions)
    )
    users = await user_service.get_users_for_organization(
        organization_id=current_user.organization_id,
        include_contact_info=include_contact_info,
        contact_settings=contact_settings,
        honor_member_choice=not is_manager,
        current_only=at_station or not sees_former,
    )
    if at_station:
        withheld = {
            "username": "",
            "email": None,
            "phone": None,
            "mobile": None,
            "hire_date": None,
            "retired_on": None,
        }
        return [row.model_copy(update=withheld) for row in users]
    return users


async def _roster_contact_settings(
    db: AsyncSession, organization_id
) -> tuple[bool, Optional[dict]]:
    """The organisation's contact-visibility ceiling for roster lists.

    If the settings cannot be read, the list is still served — without contact
    info — rather than a 500 that hides the member list.
    """
    try:
        org_settings = await OrganizationService(db).get_organization_settings(
            organization_id
        )
    except Exception as e:
        logger.warning(
            f"Failed to load organization settings, returning users without contact info: {e}"
        )
        return False, None
    visibility = org_settings.contact_info_visibility
    return visibility.enabled, {
        "contact_info_visibility": {
            "show_email": visibility.show_email,
            "show_phone": visibility.show_phone,
            "show_mobile": visibility.show_mobile,
        }
    }


@router.get("/directory", response_model=list[MemberDirectoryEntry])
async def list_member_directory(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("users.view", "members.view", "members.manage")
    ),
):
    """
    The member directory: who is in the department and how to reach them

    The narrow roster the Members page shows a member without
    `members.manage` (USR-8). It carries names, membership number, photo,
    status, rank and the contact fields the department and each member allow —
    not the username, hire date, station, platoon or membership classification
    `GET /users` sends, so what the directory hides is not in the response
    either. Each member's own contact-visibility choice always applies here,
    and archived (departed) members are not listed.

    **Authentication required**

    **Permissions required:** members.manage, members.view, or users.view
    """
    include_contact_info, contact_settings = await _roster_contact_settings(
        db, current_user.organization_id
    )
    return await UserService(db).get_directory_for_organization(
        organization_id=current_user.organization_id,
        include_contact_info=include_contact_info,
        contact_settings=contact_settings,
    )


def _checked_phone_changes(user: User, sent: dict) -> tuple[dict, dict[str, str]]:
    """The phone/mobile values to store, from whichever of them were sent, and
    the message for each one refused. Blank clears (an explicit null or empty
    box)."""
    changes = {}
    refused: dict[str, str] = {}
    for field in ("phone", "mobile"):
        if field not in sent:
            continue
        try:
            changes[field] = validate_member_phone(sent[field], getattr(user, field))
        except ValueError as e:
            refused[field] = str(e)
    return changes, refused


def _validated_phone_changes(user: User, sent: dict) -> dict:
    """``_checked_phone_changes``, refusing the save with a 400 naming the rule."""
    changes, refused = _checked_phone_changes(user, sent)
    for field, message in refused.items():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{'Phone' if field == 'phone' else 'Mobile'}: {message}",
        )
    return changes


def _checked_contact_phones(
    user: User, contacts: list[dict[str, Any]]
) -> dict[str, str]:
    """Clean each emergency contact's phone in place; the message for each one
    refused, keyed by the path a schema error on it would carry."""
    if not contacts:
        return {}
    on_file = [str(c.get("phone") or "") for c in user.emergency_contacts or []]
    refused: dict[str, str] = {}
    for index, contact in enumerate(contacts):
        try:
            contact["phone"] = validate_contact_phone(contact["phone"], on_file)
        except ValueError as e:
            refused[f"emergency_contacts.{index}.phone"] = str(e)
    return refused


async def _department_email_for_directory_account(
    db: AsyncSession, user_data: AdminUserCreate, organization_id: str
) -> Optional[str]:
    """The department address a new member's directory account is created at,
    or None when none was asked for. Refuses, before anything is written, a
    request that could only produce a failed account."""
    if not user_data.create_directory_account:
        return None
    info = await DirectoryAccountService(db).connected_provider(organization_id)
    if info is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "No Google Workspace or Microsoft 365 integration is connected, "
                "so there is no directory to create the account in."
            ),
        )
    department_email = await generate_department_email(
        db, organization_id, user_data.first_name, user_data.last_name
    )
    if department_email is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Department email addresses are not turned on (Organization "
                "Settings → Department Email), so there is no address to create "
                f"the {info.product} account at."
            ),
        )
    typed_domain = user_data.email.rsplit("@", 1)[-1].lower()
    if typed_domain == department_email.rsplit("@", 1)[-1].lower():
        # The typed address becomes the personal one the passwords go to; on
        # the department domain it is a mailbox that may not exist yet.
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Enter the member's personal email address. Their department "
                f"address and {info.product} account are created for them."
            ),
        )
    return department_email


WELCOME_EMAIL_UNAVAILABLE_DETAIL = (
    "Email is not set up for this department, so a temporary password cannot "
    "be sent to the new member. Set an initial password for them instead."
)


@router.post(
    "", response_model=MemberCreateResponse, status_code=status.HTTP_201_CREATED
)
async def create_member(
    user_data: AdminUserCreate,
    background_tasks: BackgroundTasks,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users.create")),
    access_token: str | None = Cookie(None),
):
    """
    Create a new member (Secretary/Admin only)

    Allows secretaries and admins to create new member accounts with initial roles.
    A temporary password will be generated and sent via email if send_welcome_email is True.

    With ``create_directory_account``, the member also gets an account in the
    connected Google Workspace or Microsoft 365 directory, at a generated
    department address that becomes their Logbook email; the email given is
    kept as their personal address, where the passwords are sent. Without it,
    a member whose email is already a directory account's own address is
    linked to that account, so leaving suspends it.

    **Authentication required**

    **Permissions required:** users.create
    """
    from uuid import uuid4

    from app.core.security import generate_temporary_password, hash_password

    # Check if username already exists. Deactivated rows count: the unique index
    # includes them, so skipping them only moved the failure to the insert.
    result = await db.execute(
        select(User)
        .where(User.username == user_data.username)
        .where(User.organization_id == str(current_user.organization_id))
    )
    existing_username = result.scalar_one_or_none()
    if existing_username:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                DEACTIVATED_USERNAME_MESSAGE
                if existing_username.deleted_at is not None
                else "Username already exists"
            ),
        )

    # Check if membership number already exists in the organization
    if user_data.membership_number:
        try:
            await OrganizationService(db).ensure_membership_number_available(
                current_user.organization_id, user_data.membership_number
            )
        except ValueError as e:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=str(e)
            ) from e

    # Check if email already exists (including archived and deactivated members)
    result = await db.execute(
        select(User)
        .where(User.email_hash.in_(email_fingerprints(user_data.email)))
        .where(User.organization_id == str(current_user.organization_id))
    )
    existing_user = result.scalar_one_or_none()
    if existing_user and existing_user.deleted_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=DEACTIVATED_EMAIL_MESSAGE,
        )
    if existing_user:
        if existing_user.status == UserStatus.ARCHIVED:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "message": (
                        f"An archived member with this email already exists: "
                        f"{existing_user.display_name}. Reactivate them from "
                        "Former Members instead of adding them again."
                    ),
                    "existing_user_id": str(existing_user.id),
                    "existing_member_name": existing_user.display_name,
                    "existing_status": existing_user.status.value,
                    "reactivate_url": f"/api/v1/users/{existing_user.id}/reactivate",
                },
            )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Email already exists"
        )

    department_email = await _department_email_for_directory_account(
        db, user_data, str(current_user.organization_id)
    )

    # Use admin-provided password or generate a temporary one
    if user_data.password:
        from app.core.breached_password import check_password_not_breached
        from app.core.security import validate_password_strength

        is_valid, error_msg = validate_password_strength(user_data.password)
        if not is_valid:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=error_msg,
            )

        is_valid, error_msg = await check_password_not_breached(user_data.password)
        if not is_valid:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=error_msg,
            )
        initial_password = user_data.password
        password_hash = hash_password(initial_password)
    else:
        # With no password given, the welcome email is the only place the
        # generated one is ever written down: it is never returned by the API.
        # If that email cannot be sent the account is created with a password
        # nobody knows, and the admin is told it succeeded. Refuse instead,
        # before anything is written. A create that asks for no welcome email
        # (bulk import with the toggle off) is still allowed — the admin has
        # chosen to set passwords afterwards with a reset.
        if user_data.send_welcome_email and not await welcome_email_can_send(
            db, str(current_user.organization_id)
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=WELCOME_EMAIL_UNAVAILABLE_DETAIL,
            )
        initial_password = generate_temporary_password()
        password_hash = hash_password(initial_password)

    # A rank grants its default permissions (see _collect_user_permissions), so
    # a client-chosen rank must clear the same ceiling as a granted role — a
    # bare users.create/members.manage holder must not mint a member at a rank
    # that outranks their own permissions.
    canonical_rank = await _canonical_rank_or_400(
        user_data.rank, str(current_user.organization_id), db
    )
    await _enforce_rank_grant_ceiling(
        current_user, canonical_rank, db, get_client_ip(request)
    )
    _refuse_administrative_rank(user_data.member_class, None, canonical_rank)
    # A tier id the organization does not have is refused here, not stored:
    # the column would hold a standing no ladder rung, ballot rule or
    # advancement scan could place.
    user_data.member_status = await _accepted_member_status_or_400(
        db, str(current_user.organization_id), user_data.member_status
    )

    # Auto-generate membership number if not provided and auto-generation is on
    membership_number = user_data.membership_number
    if not membership_number:
        org_service = OrganizationService(db)
        membership_number = await org_service.generate_next_membership_id(
            current_user.organization_id
        )

    # Resolve and ceiling-check the requested roles BEFORE the user row is
    # created. A denied ceiling check is recorded via
    # report_privilege_escalation_attempt, which commits the transaction so
    # the alert survives the 403 about to be raised — if that ran after
    # db.add(new_user)/flush() below, the commit would also persist the
    # should-be-rejected user, leaving a live, ACTIVE, password-set account
    # with no roles behind a request the caller believes failed outright.
    roles: list[Role] = []
    if user_data.role_ids:
        # Verify all role IDs exist and belong to the organization
        role_result = await db.execute(
            select(Role)
            .where(Role.id.in_([str(rid) for rid in user_data.role_ids]))
            .where(Role.organization_id == str(current_user.organization_id))
        )
        roles = list(role_result.scalars().all())

        if len(roles) != len(user_data.role_ids):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="One or more role IDs are invalid",
            )

        # Same privilege ceiling the assign/add-role paths enforce: a caller may
        # only grant roles whose permissions are a subset of their own. Without
        # this, a plain `users.create` holder could create an account, set its
        # password, attach a wildcard/"System Owner" role, and log in as it —
        # full-tenant escalation through the create path instead of the (already
        # guarded) assign path.
        await _enforce_role_grant_ceiling(
            current_user, list(roles), db, get_client_ip(request)
        )

    # Owner decision 2026-11-01 (PERM-10): a new member given a rank or roles
    # is a grant, so it asks for the same re-verification as assigning a role.
    # Checked here, after both ceilings and before anything is written, and
    # only for a grant: routine onboarding with neither does not prompt.
    if user_data.rank or user_data.role_ids:
        await ensure_stepup(db, request_access_token(request, access_token))

    # Create new user
    new_user = User(
        id=str(uuid4()),
        organization_id=current_user.organization_id,
        username=user_data.username,
        # A member getting a directory account signs in at its address; the
        # address typed is theirs, and where the passwords are sent.
        email=department_email or user_data.email,
        personal_email=user_data.email if department_email else None,
        password_hash=password_hash,
        first_name=user_data.first_name,
        middle_name=user_data.middle_name,
        last_name=user_data.last_name,
        preferred_name=user_data.preferred_name,
        membership_number=membership_number,
        phone=user_data.phone,
        mobile=user_data.mobile,
        date_of_birth=user_data.date_of_birth,
        hire_date=user_data.hire_date,
        # Department info
        # Canonical spelling, not the caller's — see _canonical_rank_or_400.
        rank=canonical_rank,
        station=user_data.station,
        platoon=user_data.platoon,
        # Address
        address_street=user_data.address_street,
        address_city=user_data.address_city,
        address_state=user_data.address_state,
        address_zip=user_data.address_zip,
        address_country=user_data.address_country,
        # Emergency contacts (stored as JSON)
        emergency_contacts=[ec.model_dump() for ec in user_data.emergency_contacts],
        email_verified=False,
        status=UserStatus(user_data.status) if user_data.status else UserStatus.ACTIVE,
        must_change_password=True,
        password_changed_at=datetime.now(timezone.utc),
    )

    # Set only when the caller asked for one. `_reconcile_membership` treats any
    # assignment to either column as "the caller wrote the new pair" and then
    # derives `membership_type` from it, so writing a bare None here would claim
    # authorship of a standing nobody stated and pin every new member to the
    # default pair — the opposite of the omit-and-derive path the listener
    # documents. The listener fills whichever half is missing.
    if user_data.member_class or user_data.member_status:
        new_user.member_class = user_data.member_class
        new_user.member_status = user_data.member_status

    db.add(new_user)
    try:
        await db.flush()  # Flush to get the user ID
    except IntegrityError as e:
        # The checks above cover every unique column; this is the backstop for
        # a row created concurrently between those checks and this insert, so
        # it reads as a refused create rather than a 500.
        await db.rollback()
        logger.warning(f"Member create hit a unique index: {e}")
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Another member record already uses this username, email or "
                "membership number"
            ),
        ) from e

    # Assign initial roles if provided (already resolved and ceiling-checked
    # above, before this user row existed).
    if user_data.role_ids:
        for role in roles:
            await db.execute(
                user_roles.insert().values(
                    user_id=new_user.id,
                    position_id=role.id,
                    assigned_by=current_user.id,
                )
            )

    # Ensure the default "member" role is always assigned for baseline permissions
    assigned_role_slugs = {r.slug for r in roles} if user_data.role_ids else set()
    member_role: Optional[Role] = None
    if ROLE_MEMBER not in assigned_role_slugs:
        member_result = await db.execute(
            select(Role).where(
                Role.organization_id == str(current_user.organization_id),
                Role.slug == ROLE_MEMBER,
            )
        )
        member_role = member_result.scalar_one_or_none()
        if member_role:
            await db.execute(
                user_roles.insert().values(
                    user_id=new_user.id,
                    position_id=member_role.id,
                    assigned_by=current_user.id,
                )
            )

    # Capture assigned role IDs before commit expires the relationship
    assigned_role_ids = [str(r.id) for r in roles] if user_data.role_ids else []

    # The inserts above are Core statements the flush hook cannot see, so the
    # new member's terms are opened here, in the same transaction.
    initial_position_ids = [str(r.id) for r in roles] if user_data.role_ids else []
    if member_role is not None:
        initial_position_ids.append(str(member_role.id))
    await sync_position_terms(
        db,
        [(new_user.id, pid) for pid in initial_position_ids],
        actor_id=current_user.id,
    )

    # In this transaction, so a probationary member is never on the roster
    # cleared for a moment first.
    starts_not_cleared = (
        not user_data.already_serving
        and await StaffingClearanceService(db).start_new_member(new_user)
    )

    # Staged in this transaction, before the directory is called, so a crash
    # between the commit and the call leaves a record the profile can retry.
    directory_provision_id: Optional[str] = None
    if department_email:
        staged = await DirectoryAccountService(db).stage_for_transfer(
            organization_id=str(current_user.organization_id),
            user_id=str(new_user.id),
            department_email=department_email,
            created_by=str(current_user.id),
        )
        if staged is not None:
            await db.flush()
            if staged.status == DirectoryAccountStatus.PENDING.value:
                directory_provision_id = str(staged.id)

    await db.commit()

    # Re-query with eager loading so Pydantic can serialize roles without lazy loading
    reload_result = await db.execute(
        select(User).where(User.id == new_user.id).options(selectinload(User.positions))
    )
    reloaded_user = reload_result.scalar_one_or_none()
    if not reloaded_user:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="User disappeared after creation",
        )
    new_user = reloaded_user

    await log_audit_event(
        db=db,
        event_type="user_created",
        event_category="user_management",
        severity="info",
        event_data={
            "new_user_id": str(new_user.id),
            "username": new_user.username,
            "email": new_user.email,
            "roles_assigned": assigned_role_ids,
            # No member_status_changed row records the starting status, so
            # this row is the only place an "added On Leave" is written down.
            "status": new_user.status.value,
            # Whether they start not cleared to staff is left out: it gives the
            # reason away, and audit.view is held by people who may not see it.
            "already_serving": user_data.already_serving,
        },
        user_id=str(current_user.id),
        username=current_user.username,
        **_request_origin(request),
    )

    # Built now: the directory work below commits, which expires new_user.
    response = MemberCreateResponse.model_validate(new_user)
    response.starts_not_cleared = starts_not_cleared
    new_user_id = str(new_user.id)
    organization_id = str(current_user.organization_id)
    personal_email = new_user.personal_email
    member_email = str(new_user.email)
    # The creation's audit row is committed with the member: the directory
    # work below rolls the session back when it fails, which took this row
    # with it and left a member with no record of who added them.
    await db.commit()

    # The member is committed: nothing after this point may turn the response
    # into an error. What fails is on the account record, where the member's
    # profile offers a retry.
    directory_service = DirectoryAccountService(db)
    directory_password: Optional[str] = None
    try:
        if directory_provision_id is not None:
            directory_password = await directory_service.provision(
                directory_provision_id, organization_id
            )
        elif not department_email:
            await directory_service.link_new_member(
                new_user_id, organization_id, actor_id=str(current_user.id)
            )
    except Exception:
        logger.exception(f"Directory account work failed for new member {new_user_id}")
        await db.rollback()

    # Send welcome email with temporary password via background task
    if user_data.send_welcome_email:
        from app.models.user import Organization as OrgModel
        from app.services.auth_service import (
            provider_sign_in_block_html,
            provider_sign_in_block_text,
        )
        from app.services.email_service import EmailService
        from app.services.oauth_service import sign_in_button_for

        logger.info("Welcome email requested for new member {}", new_user_id)

        # Load organization for email config
        org_result = await db.execute(
            select(OrgModel).where(OrgModel.id == str(current_user.organization_id))
        )
        organization = org_result.scalar_one_or_none()

        org_name = organization.name if organization else "The Logbook"
        login_url = (
            f"{settings.FRONTEND_URL}/login"
            if hasattr(settings, "FRONTEND_URL") and settings.FRONTEND_URL
            else "/login"
        )

        # Capture scalar values before they expire after the response returns.
        # The background task runs after this request's DB session has closed, so
        # it must open its own session and reload the org rather than reuse the
        # request `db` or the detached `organization` ORM object.
        # A mailbox being created now cannot receive the password that opens
        # it: the welcome goes to the personal address instead.
        welcome_email = (
            personal_email
            if directory_provision_id is not None and personal_email
            else member_email
        )
        # Greet the member by the name they go by.
        welcome_first = response.preferred_name or response.first_name or ""
        welcome_last = response.last_name or ""
        welcome_username = response.username
        welcome_org_id = organization_id
        welcome_directory = (
            (
                directory_provision_id,
                member_email,
                directory_password,
            )
            if directory_password and directory_provision_id is not None
            else None
        )

        async def _send_welcome():
            try:
                async for session in database_manager.get_session():
                    org = (
                        await session.execute(
                            select(OrgModel).where(OrgModel.id == welcome_org_id)
                        )
                    ).scalar_one_or_none()
                    email_svc = EmailService(org)
                    appended_html = appended_text = ""
                    directory_card = False
                    button = sign_in_button_for(org, member_email)
                    if button:
                        appended_html = provider_sign_in_block_html(
                            button, member_email
                        )
                        appended_text = provider_sign_in_block_text(
                            button, member_email
                        )
                    if welcome_directory is not None:
                        account = await DirectoryAccountService(session).get_for_user(
                            new_user_id, welcome_org_id
                        )
                        if account is not None:
                            directory_card = True
                            info = provider_info(account.provider)
                            appended_html += credentials_html(
                                info, welcome_directory[1], welcome_directory[2]
                            )
                            appended_text += credentials_text(
                                info, welcome_directory[1], welcome_directory[2]
                            )
                    sent = await email_svc.send_welcome_email(
                        to_email=welcome_email,
                        first_name=welcome_first,
                        last_name=welcome_last,
                        username=welcome_username,
                        temp_password=initial_password,
                        organization_name=org_name,
                        login_url=login_url,
                        db=session,
                        organization_id=welcome_org_id,
                        appended_html=appended_html,
                        appended_text=appended_text,
                    )
                    if sent and directory_card and welcome_directory is not None:
                        await DirectoryAccountService(session).mark_credentials_sent(
                            welcome_directory[0], welcome_org_id
                        )
            except Exception as e:
                logger.error(
                    "Failed to send welcome email to member {}: {}",
                    new_user_id,
                    describe_send_failure(e),
                )

        background_tasks.add_task(_send_welcome)
    elif directory_password and directory_provision_id is not None:
        # No welcome email: the directory password goes on its own.
        try:
            await directory_service.send_credentials_email(
                directory_provision_id, organization_id, directory_password
            )
        except Exception:
            logger.exception(
                f"Directory credentials email failed for new member {new_user_id}"
            )
            await db.rollback()

    try:
        account = await directory_service.get_for_user(new_user_id, organization_id)
        if account is not None:
            response.directory_account = MemberDirectoryAccountSummary(
                provider=account.provider,
                provider_name=provider_info(account.provider).product,
                status=account.status,
                email=account.primary_email,
                credentials_sent=bool(account.credentials_sent),
                last_error=account.last_error,
            )
    except Exception:
        logger.exception(f"Directory account summary failed for {new_user_id}")
        await db.rollback()

    if starts_not_cleared:
        await tell_new_member(db, organization_id, new_user_id)

    # Temporary passwords are communicated only by email, never in API
    # responses (prevents caching/logging leaks).
    return response


@router.get("/welcome-email-available")
async def check_welcome_email_available(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "users.create", "members.manage", "prospective_members.manage"
        )
    ),
):
    """
    Whether a new member's temporary password can be emailed to them.

    Add Member, Import Members and the prospect Convert dialog read this to
    require an initial password, or to withdraw the welcome email, before the
    create is refused. Gated on each permission that can create an account, so
    a pipeline coordinator converting a prospect can read it too.

    **Authentication required**

    **Permissions required:** users.create, members.manage or
    prospective_members.manage
    """
    return {
        "available": await welcome_email_can_send(db, str(current_user.organization_id))
    }


@router.get("/contact-info-enabled")
async def check_contact_info_enabled(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Check if contact information display is enabled for the organization

    This endpoint can be used by the frontend to determine whether to show
    the privacy notice and contact information fields.

    **Authentication required**
    """
    org_service = OrganizationService(db)
    settings = await org_service.get_organization_settings(current_user.organization_id)

    return {
        "enabled": settings.contact_info_visibility.enabled,
        "show_email": settings.contact_info_visibility.show_email,
        "show_phone": settings.contact_info_visibility.show_phone,
        "show_mobile": settings.contact_info_visibility.show_mobile,
    }


async def _load_contact_visibility(
    db: AsyncSession, current_user: User, is_admin: bool
) -> dict[str, bool]:
    """Read the org's contact_info_visibility flags for an unprivileged caller.

    Returns an empty mapping — i.e. show nothing — for admins (who bypass
    redaction anyway) and whenever the settings row cannot be read. Failing
    closed matters here: an unreadable settings row must hide contact details,
    not reveal them.
    """
    if is_admin:
        return {}

    org_service = OrganizationService(db)
    try:
        org_settings = await org_service.get_organization_settings(
            current_user.organization_id
        )
        contact = org_settings.contact_info_visibility
        if not contact.enabled:
            return {}
        return {
            "show_email": contact.show_email,
            "show_phone": contact.show_phone,
            "show_mobile": contact.show_mobile,
        }
    except Exception as e:
        logger.warning(
            f"Failed to load contact visibility settings, redacting contact "
            f"info for user {current_user.id}: {e}"
        )
        return {}


def _clear_leadership_only_fields(
    payload: UserWithRolesResponse | UserProfileResponse,
) -> None:
    """Blank, in place, the fields restricted to leadership.

    Date of birth and emergency contacts are a different category from the rest
    of the contact block, and are handled separately for that reason:

    * `contact_info_visibility` deliberately has no flag for them. They are not
      roster data a department may choose to publish — they are leadership-only
      unconditionally, so there is no configuration that discloses them.
    * Emergency contacts are PII belonging to people who are not members of the
      department at all — a member's spouse or parent, by name and phone. They
      never consented to appear in the roster, and cannot remove themselves.
    * Date of birth is identity-theft-grade and is the field most often paired
      with a name to impersonate someone.

    Cleared for everyone except `members.manage` holders and the member
    themselves; both exemptions are applied by the callers, which return early
    before reaching this.
    """
    payload.date_of_birth = None
    payload.emergency_contacts = []


def _clear_directory_only_profile_metadata(payload: UserProfileResponse) -> None:
    """Remove account and authorization metadata from a directory profile.

    ``members.view`` allows a member to find and open a colleague's directory
    entry.  It must not also reveal the colleague's account-security state,
    notification settings, or the permission sets attached to their roles.
    Role names remain available because they are displayed on the profile.
    """
    payload.email_verified = None
    payload.mfa_enabled = None
    payload.last_login_at = None
    payload.created_at = None
    payload.updated_at = None
    payload.notification_preferences = None
    for role in payload.roles:
        role.permissions = []


def _withhold_profile_visibility(
    payload: UserProfileResponse, current_user: User, is_self: bool
) -> None:
    """Blank the subject's visibility choice for anyone but them and leadership.

    What a member chose to hide is itself private: the contact nulls say
    nothing about whether a field is empty or withheld, and the choice object
    would say exactly that. The profile writes need no copy of this: only the
    subject and ``members.manage`` holders can make them, and both are entitled
    to the choice.
    """
    if is_self:
        return
    if _has_permission("members.manage", _collect_user_permissions(current_user)):
        return
    payload.profile_visibility = None


async def _redact_profile_for_viewer(
    db: AsyncSession,
    payload: UserProfileResponse,
    user: User,
    current_user: User,
    is_self: bool,
) -> None:
    """Blank, in place, what ``current_user`` may not see of ``user``'s profile.

    Applied by the profile read. The profile writes return the row unredacted,
    which is safe only because they accept nobody but the subject and
    ``members.manage`` holders — the same viewers this exempts. If a write is
    ever opened wider, it must redact through here, or the read's redaction
    becomes advisory.

    The subject and members-managers are exempt. Those are
    also exactly the viewers ``_withhold_profile_visibility`` leaves the
    ``profile_visibility`` object for, and ``MemberProfilePage`` reads its
    presence as "this record arrived unredacted" to decide whether to show
    restricted-PII sections and edit forms. Keep the two exemptions identical.
    """
    user_permissions = _collect_user_permissions(current_user)
    is_admin = _has_permission("members.manage", user_permissions)
    if not (is_admin or is_self):
        visibility = await _load_contact_visibility(db, current_user, is_admin)
        _clear_hidden_contact_fields(
            payload, visibility, resolve_profile_visibility(user)
        )
        _clear_leadership_only_fields(payload)
        if not _has_permission("users.view", user_permissions):
            _clear_directory_only_profile_metadata(payload)
    _withhold_profile_visibility(payload, current_user, is_self)


def _clear_hidden_contact_fields(
    payload: UserWithRolesResponse | UserProfileResponse,
    visibility: dict[str, bool],
    member: ProfileVisibility,
) -> None:
    """Blank, in place, the contact details an unprivileged caller may not see.

    Two decisions combine. ``visibility`` is the organisation's
    ``contact_info_visibility`` ceiling (work email, phone, mobile); ``member``
    is the subject's own ``profile_visibility`` choice. A work-contact field
    shows only when both allow it. Personal email and the home address have
    no organisation flag: they were leadership-only unconditionally until
    2026-09 and are now the member's call alone, hidden until opted in
    (``PROFILE_VISIBILITY_DEFAULTS``).

    Shared by the roster and the single-member profile so the two cannot drift:
    ORU-8 was exactly that drift — the roster redacted, the detail endpoint
    returned the same columns untouched, and a member refused an email address
    on the roster could read it (plus personal_email and the home address) by
    requesting the detail URL instead.
    """
    if not (visibility.get("show_email", False) and member.email):
        payload.email = None
    if not (visibility.get("show_phone", False) and member.phone):
        payload.phone = None
    if not (visibility.get("show_mobile", False) and member.mobile):
        payload.mobile = None

    if not member.personal_email:
        payload.personal_email = None
    # The five address columns are one fact and one toggle: a street without a
    # town is not "less" disclosure, it is a broken address.
    if not member.address:
        payload.address_street = None
        payload.address_city = None
        payload.address_state = None
        payload.address_zip = None
        payload.address_country = None


def _redact_contact_fields(
    user: User, visibility: dict[str, bool], is_admin: bool
) -> UserWithRolesResponse:
    """Blank out contact details the caller is not entitled to see.

    Builds the response from the ORM object then clears fields, rather than
    filtering at query time, so a future column added to the schema is visible
    by default and has to be considered here — the reverse (an allow-list that
    silently drops new fields) hides bugs instead of surfacing them.

    Members-managers keep everything: they are the people who maintain these
    records, and the visibility setting exists to control what the *roster*
    shows the general membership.
    """
    payload = UserWithRolesResponse.model_validate(user)
    if is_admin:
        # Only a lock still in force is news; an expired timestamp is history.
        if payload.locked_until is not None and payload.locked_until <= datetime.now(
            timezone.utc
        ):
            payload.locked_until = None
        return payload

    # Lock state is for the people who can lift it (W02-4), and the provider
    # link for those who can reset it.
    payload.locked_until = None
    payload.oauth_provider = None
    _clear_hidden_contact_fields(payload, visibility, resolve_profile_visibility(user))
    _clear_leadership_only_fields(payload)
    return payload


@router.get("/with-roles", response_model=list[UserWithRolesResponse])
async def list_users_with_roles(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users.view", "members.manage")),
):
    """
    List all users with their assigned roles

    This endpoint is for the Members admin page.

    Contact information is redacted the same way `GET /users` redacts it —
    see the note in the implementation.

    **Authentication required**

    **Permissions required:** members.manage or users.view
    """
    is_admin = _has_permission(
        "members.manage", _collect_user_permissions(current_user)
    )
    visibility = await _load_contact_visibility(db, current_user, is_admin)

    query = (
        select(User)
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.deleted_at.is_(None))
    )
    # Former members go to members-managers only, as on `GET /users`.
    if not is_admin:
        query = query.where(User.status.in_(CURRENT_MEMBER_STATUSES))
    result = await db.execute(
        query.options(selectinload(User.roles)).order_by(
            User.last_name, User.first_name
        )
    )
    users = result.scalars().all()
    with_passkeys: set[str] = set()
    if is_admin:
        passkey_rows = await db.execute(
            select(UserPasskey.user_id)
            .where(UserPasskey.organization_id == str(current_user.organization_id))
            .distinct()
        )
        with_passkeys = {str(uid) for uid in passkey_rows.scalars().all()}

    # SEC (ORU-8): this endpoint returned every field on the model, while
    # `GET /users` filtered contact details against the organization's
    # contact_info_visibility setting. Both are reachable with plain
    # `users.view`, so a member who was refused an email address on the roster
    # could read it — plus home address and personal email, which the roster
    # only exposes when the member opted in — by requesting this URL instead.
    # Redact here too, or the setting is advisory.
    payloads = []
    for user in users:
        payload = _redact_contact_fields(user, visibility, is_admin)
        if is_admin:
            payload.has_passkey = str(user.id) in with_passkeys
        payloads.append(payload)
    return payloads


@router.get("/{user_id}/roles", response_model=UserRoleResponse)
async def get_user_roles(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users.view", "members.manage")),
):
    """
    Get roles assigned to a specific user

    **Authentication required**

    **Permissions required:** members.manage or users.view
    """
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.deleted_at.is_(None))
        .options(selectinload(User.roles))
    )
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User not found"
        )

    return {
        "user_id": user.id,
        "username": user.username,
        "full_name": user.full_name,
        "display_name": user.display_name,
        "roles": user.roles,
    }


async def _enforce_role_grant_ceiling(
    current_user: User,
    roles: list[Role],
    db: AsyncSession,
    ip_address: str | None,
    *,
    report: bool = True,
    detail: str | None = None,
) -> None:
    """Prevent privilege escalation through role assignment.

    A caller may only grant a role whose permissions are a subset of their own
    effective permissions. Without this ceiling, any holder of a role-management
    permission (e.g. secretary) could assign themselves — or anyone — a wildcard
    ("*") "System Owner" role and escalate to full control of the tenant.

    Wildcards are honored via ``permission_matches``: a caller holding
    ``settings.*`` may grant ``settings.edit``, and only a holder of ``*`` may
    grant a role that itself contains ``*``.

    A blocked attempt is audited, and repeated ones raise a CRITICAL alert, so a
    user probing for an escalation path is visible even though it's denied.
    ``report=False`` refuses without the report, for a role the caller did not
    choose -- one someone else stored on the record they are acting on.
    """
    caller_perms = _collect_user_permissions(current_user)
    for role in roles:
        if within_grant_ceiling(role.permissions, caller_perms):
            continue
        if report:
            await report_privilege_escalation_attempt(
                db, str(current_user.id), f"role:{role.id}", ip_address
            )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=detail
            or "You cannot assign a role that grants permissions beyond your own.",
        )


async def _canonical_rank_or_400(
    rank: Optional[str],
    organization_id: str,
    db: AsyncSession,
    held_rank: Optional[str] = None,
) -> Optional[str]:
    """Refuse a rank the organization does not have; return the one it does.

    ``User.rank`` is a plain ``String(100)`` with no foreign key, so until now
    any string at all could be stored — and a typo does not fail loudly. It
    resolves to no eligible seats and no default permissions, so the member
    silently cannot sign up for anything, which reads as the application being
    broken rather than as a mistyped rank.

    The codebase already knew: ``OperationalRankService.validate_ranks``
    exists to *report* members whose stored rank matches no configured one.
    This asks the same question one step earlier, where it can still be
    answered by refusing the write.

    **Callers must store the value this returns, not the one they passed in.**
    Checking a normalized string and then persisting the caller's original
    re-creates the exact failure being guarded against — ``" firefighter "``
    would clear the check and then match no dictionary key downstream, leaving
    the member with no permissions and no seats.

    Clearing a rank stays allowed — an empty value is "no rank", not a bad one
    — and comes back as ``None`` so the caller writes the cleared value.

    A retired rank is refused too, except for the member who already has it:
    pass their stored rank as ``held_rank``.
    """
    if rank is None or not str(rank).strip():
        return None
    service = OperationalRankService(db)
    try:
        canonical = await service.resolve_rank_code(
            organization_id, str(rank), held_rank=held_rank
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(exc),
        ) from exc
    if canonical is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=rank_not_configured_message(str(rank)),
        )
    return canonical


async def _enforce_rank_grant_ceiling(
    current_user: User,
    rank: str | None,
    db: AsyncSession,
    ip_address: str | None,
) -> None:
    """Prevent privilege escalation through the operational rank.

    A member's rank contributes to their effective permissions
    (``_collect_user_permissions`` unions what each rank grants), so
    setting a rank grants those permissions exactly as assigning a role does.
    Rank changes are otherwise gated only on ``members.manage`` — so without
    this ceiling a secretary (who holds ``members.manage`` but not
    ``settings.manage``/``security.manage``) could set ``rank="fire_chief"`` on
    a new member (with a chosen password) or on themselves and escalate to
    tenant admin through a parallel, previously-unguarded permission source.
    The same subset rule and wildcard handling as the role ceiling apply.
    """
    if not rank:
        return
    granted = await rank_permissions_for(db, str(current_user.organization_id), rank)
    if not within_grant_ceiling(granted, _collect_user_permissions(current_user)):
        await report_privilege_escalation_attempt(
            db, str(current_user.id), f"rank:{rank}", ip_address
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot assign a rank that grants permissions beyond your own.",
        )


async def _accepted_member_status_or_400(
    db: AsyncSession,
    organization_id: str,
    member_status: str | None,
) -> str | None:
    """Settle a ``member_status`` against the organization's own ladder.

    The schema can only check the shape: the column holds the seven built-in
    statuses *and* the department's membership tier ids, and only the
    organization knows the latter. A built-in status needs no lookup. A tier
    id is checked against ``settings["membership_tiers"]`` under the
    Organization row lock (Pitfall #27), Organization before member, the
    order ``MembershipTierService.advance_all`` and ``change_membership_type``
    use -- so a request landing a member on a rung cannot interleave with
    the tier editor removing that rung between its occupancy count and its
    commit. Returns the canonical spelling.
    """
    canonical = canonical_member_status(member_status)
    if canonical is None or canonical in MemberStatus.ALL:
        return canonical
    org_result = await db.execute(
        select(Organization)
        .where(Organization.id == str(organization_id))
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    organization = org_result.scalar_one_or_none()
    settings = (organization.settings if organization else None) or {}
    tiers = (settings.get("membership_tiers") or {}).get("tiers") or []
    tier_ids: list[str] = [
        str(t["id"]) for t in tiers if isinstance(t, dict) and t.get("id")
    ]
    if canonical not in accepted_member_statuses(tier_ids):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Unknown member_status '{member_status}'. Expected one of "
                f"{', '.join(MemberStatus.ALL)} or one of this organization's "
                f"membership tiers: {', '.join(sorted(tier_ids)) or 'none'}."
            ),
        )
    return canonical


def _refuse_administrative_rank(
    member_class: str | None,
    membership_type: str | None,
    rank: str | None,
) -> None:
    """Refuse a write that makes somebody an administrative member *with* a rank.

    A rank is not decoration: ``_collect_user_permissions`` unions
    ``member_rank_permissions(user)`` into a member's effective
    permissions, so an administrative member carrying ``fire_chief`` holds
    ``settings.manage``/``security.manage`` through the operational chain of
    command they are by definition outside of.

    Only the contradictory *pair* is refused. A class change that merely strands
    an existing rank clears it instead (see the callers) — the operator is not
    asserting the rank there, so refusing would make them do two saves for one
    decision.
    """
    if rank and is_administrative(member_class, membership_type):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=ADMINISTRATIVE_RANK_MESSAGE,
        )


_EMAIL_ADAPTER = TypeAdapter(EmailStr)


def _personal_email_or_400(value: Optional[str]) -> Optional[str]:
    """A personal email as it may be stored: a usable address, or none.

    First passwords and separation letters are mailed here, so a mistyped
    address has to be refused while somebody is looking at it.
    """
    if value is None or not value.strip():
        return None
    try:
        return str(_EMAIL_ADAPTER.validate_python(value.strip()))
    except ValidationError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Enter a valid personal email address, such as name@example.com.",
        ) from e


async def _enforce_account_reset_ceiling(
    current_user: User,
    target_user: User,
    db: AsyncSession,
    *,
    action: str = "account-reset",
    detail: str = "You cannot reset the account of a user with privileges beyond your own.",
) -> None:
    """Prevent account resets from becoming a privilege-escalation path.

    Member managers may assist users whose effective permissions are within
    their own permission ceiling, but may not reset credentials or MFA for a
    user who has permissions they do not possess. Member deletion applies the
    same ceiling: removing an account is no less a takeover of it than
    resetting its password.
    """
    caller_perms = _collect_user_permissions(current_user)
    # The target's retained grants, not the reduced set a suspension leaves:
    # reinstatement restores them, so suspending a stronger member must not
    # put their credentials within a weaker manager's reach.
    target_perms = retained_user_permissions(target_user)
    if any(not _has_permission(perm, caller_perms) for perm in target_perms):
        await report_privilege_escalation_attempt(
            db, str(current_user.id), f"{action}:{target_user.id}", None
        )
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)


ROLE_REMOVAL_CEILING_DETAIL = (
    "You cannot remove a role that grants permissions beyond your own."
)

BASE_POSITION_REMOVAL_REFUSED = (
    "The Member position carries the baseline access every member needs, so it "
    "can only be removed from an archived member."
)


def _refuse_base_position_removal(user: User, role: Role) -> None:
    """W11-9: the base ``member`` position stays while the member does.

    It carries the baseline grants (members.view, training.view,
    scheduling.view and the rest); without it a member can sign in and see
    almost nothing, and there is no everyday reason to want that. An archived
    member is the exception — their account is closed anyway.
    """
    if role.slug == ROLE_MEMBER and user.status != UserStatus.ARCHIVED:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=BASE_POSITION_REMOVAL_REFUSED,
        )


@router.put("/{user_id}/roles", response_model=UserRoleResponse)
async def assign_user_roles(
    user_id: UUID,
    role_assignment: UserRoleAssignment,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "users.update_positions",
            "members.assign_positions",
            "users.update_roles",
            "members.assign_roles",
        )
    ),
    _stepup: User = Depends(require_stepup),
):
    """
    Assign roles to a user (replaces all existing roles)

    **Authentication required**

    **Permissions required:** members.assign_positions, members.assign_roles,
    users.update_positions, or users.update_roles
    """
    # Get user
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.deleted_at.is_(None))
        .options(selectinload(User.roles))
    )
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User not found"
        )

    # Verify all role IDs exist and belong to the same organization
    if role_assignment.role_ids:
        role_result = await db.execute(
            select(Role)
            .where(Role.id.in_([str(rid) for rid in role_assignment.role_ids]))
            .where(Role.organization_id == str(current_user.organization_id))
        )
        roles = role_result.scalars().all()

        if len(roles) != len(role_assignment.role_ids):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="One or more role IDs are invalid",
            )
    else:
        roles = []

    kept_ids = {str(r.id) for r in roles}
    for held_role in user.roles:
        if str(held_role.id) not in kept_ids:
            _refuse_base_position_removal(user, held_role)

    # Prevent privilege escalation: the caller cannot grant a role that exceeds
    # their own permissions (e.g. assigning a wildcard "System Owner" role).
    #
    # Only roles being *added* are grants. This call replaces the whole set, so
    # the list always repeats the member's existing positions; checking those
    # too refused a coordinator adding "Driver" to the Chief -- and reported it
    # as a CRITICAL escalation attempt -- because the Chief's own position was
    # still in the list. Keeping a position grants nothing.
    held = {str(r.id) for r in user.roles}
    await _enforce_role_grant_ceiling(
        current_user,
        [r for r in roles if str(r.id) not in held],
        db,
        get_client_ip(request),
    )
    # Taking a position away needs the ceiling that granting it does (ORU2-34).
    await _enforce_role_grant_ceiling(
        current_user,
        [r for r in user.roles if str(r.id) not in kept_ids],
        db,
        get_client_ip(request),
        detail=ROLE_REMOVAL_CEILING_DETAIL,
    )

    # The escalation ceiling above only guards *raising* permissions. This call
    # replaces the user's entire position set — including with an empty list —
    # so it is also the cheapest way to strip the last administrator.
    resulting_permissions: set[str] = set()
    for role in roles:
        resulting_permissions.update(role.permissions or [])
    resulting_permissions.update(member_rank_permissions(user))
    try:
        await assert_positions_retain_administrator(
            db,
            str(current_user.organization_id),
            user_id,
            resulting_permissions,
            action="remove administrator positions from",
        )
    except LastAdministratorError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    # Assigning the collection is what replaces the assignments: SQLAlchemy
    # diffs it against the eagerly loaded one above and emits exactly the
    # needed user_positions inserts and deletes. Clearing the table by hand
    # first would both hide the retained positions from that diff (so their
    # rows would never be re-inserted) and leave the loaded collection stale,
    # making the delete of a dropped position raise StaleDataError.
    # Named before the assignment replaces the loaded collection: the audit row
    # says what changed, which the resulting id list alone cannot (W11-13).
    roles_added = sorted(r.name for r in roles if str(r.id) not in held)
    roles_removed = sorted(r.name for r in user.roles if str(r.id) not in kept_ids)

    note_position_actor(db, current_user.id)
    user.roles = roles
    await db.commit()
    # Positions move seats at private meetings; settled now, after the
    # commit, under each meeting's own lock.
    await EventService(db).settle_seats_after_position_changes()

    # Re-query with eager loading to avoid MissingGreenlet on serialization.
    # The org filter is redundant — the user was resolved in-org above and 404s
    # otherwise — and is here so the re-read is not a by-id query kept safe only
    # by what happened earlier in the handler (CLAUDE.md pitfall #14).
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .options(selectinload(User.positions))
    )
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found after role assignment",
        )

    await log_audit_event(
        db=db,
        event_type="user_role_assigned",
        event_category="user_management",
        severity="info",
        event_data={
            "target_user_id": str(user_id),
            "role_ids": [str(r) for r in role_assignment.role_ids],
            "action": "roles_replaced",
            "roles_added": roles_added,
            "roles_removed": roles_removed,
        },
        user_id=str(current_user.id),
        username=current_user.username,
        **_request_origin(request),
    )

    return {
        "user_id": user.id,
        "username": user.username,
        "full_name": user.full_name,
        "display_name": user.display_name,
        "roles": user.roles,
    }


@router.post("/{user_id}/roles/{role_id}", response_model=UserRoleResponse)
async def add_role_to_user(
    user_id: UUID,
    role_id: UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "users.update_positions",
            "members.assign_positions",
            "users.update_roles",
            "members.assign_roles",
        )
    ),
    _stepup: User = Depends(require_stepup),
):
    """
    Add a single role to a user (keeps existing roles)

    **Authentication required**

    **Permissions required:** members.assign_positions, members.assign_roles,
    users.update_positions, or users.update_roles
    """
    # Get user
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.deleted_at.is_(None))
        .options(selectinload(User.roles))
    )
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User not found"
        )

    # Get role
    role_result = await db.execute(
        select(Role)
        .where(Role.id == str(role_id))
        .where(Role.organization_id == str(current_user.organization_id))
    )
    role = role_result.scalar_one_or_none()

    if not role:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Role not found"
        )

    # Check if user already has this role
    if role in user.roles:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="User already has this role"
        )

    # Prevent privilege escalation: the caller cannot grant a role that exceeds
    # their own permissions (e.g. assigning a wildcard "System Owner" role).
    await _enforce_role_grant_ceiling(current_user, [role], db, get_client_ip(request))

    # Capture role name before commit expires the ORM object
    added_role_name = role.name

    # Add role
    note_position_actor(db, current_user.id)
    user.roles.append(role)
    await db.commit()
    # Positions move seats at private meetings; settled now, after the
    # commit, under each meeting's own lock.
    await EventService(db).settle_seats_after_position_changes()

    # Re-query with eager loading to avoid MissingGreenlet on serialization.
    # The org filter is redundant — the user was resolved in-org above and 404s
    # otherwise — and is here so the re-read is not a by-id query kept safe only
    # by what happened earlier in the handler (CLAUDE.md pitfall #14).
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .options(selectinload(User.positions))
    )
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found after role addition",
        )

    await log_audit_event(
        db=db,
        event_type="user_role_assigned",
        event_category="user_management",
        severity="info",
        event_data={
            "target_user_id": str(user_id),
            "role_id": str(role_id),
            "role_name": added_role_name,
            "action": "role_added",
        },
        user_id=str(current_user.id),
        username=current_user.username,
        **_request_origin(request),
    )

    return {
        "user_id": user.id,
        "username": user.username,
        "full_name": user.full_name,
        "display_name": user.display_name,
        "roles": user.roles,
    }


@router.delete("/{user_id}/roles/{role_id}", response_model=UserRoleResponse)
async def remove_role_from_user(
    user_id: UUID,
    role_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "users.update_positions",
            "members.assign_positions",
            "users.update_roles",
            "members.assign_roles",
        )
    ),
    _stepup: User = Depends(require_stepup),
    *,
    request: Request,
):
    """
    Remove a role from a user

    **Authentication required**

    **Permissions required:** members.assign_positions, members.assign_roles,
    users.update_positions, or users.update_roles
    """
    # Get user
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.deleted_at.is_(None))
        .options(selectinload(User.roles))
    )
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User not found"
        )

    # Find and remove role (cast to str since role.id is String, role_id is UUID)
    role_to_remove = None
    for role in user.roles:
        if str(role.id) == str(role_id):
            role_to_remove = role
            break

    if not role_to_remove:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User does not have this role"
        )
    _refuse_base_position_removal(user, role_to_remove)
    await _enforce_role_grant_ceiling(
        current_user,
        [role_to_remove],
        db,
        get_client_ip(request),
        detail=ROLE_REMOVAL_CEILING_DETAIL,
    )

    resulting_permissions: set[str] = set()
    for role in user.roles:
        if str(role.id) != str(role_id):
            resulting_permissions.update(role.permissions or [])
    resulting_permissions.update(member_rank_permissions(user))
    try:
        await assert_positions_retain_administrator(
            db,
            str(current_user.organization_id),
            user_id,
            resulting_permissions,
            action="remove the last administrator position from",
        )
    except LastAdministratorError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    role_removed_name = role_to_remove.name
    note_position_actor(db, current_user.id)
    user.roles.remove(role_to_remove)
    await db.commit()
    # Positions move seats at private meetings; settled now, after the
    # commit, under each meeting's own lock.
    await EventService(db).settle_seats_after_position_changes()

    # Re-query with eager loading to avoid MissingGreenlet on serialization.
    # The org filter is redundant — the user was resolved in-org above and 404s
    # otherwise — and is here so the re-read is not a by-id query kept safe only
    # by what happened earlier in the handler (CLAUDE.md pitfall #14).
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .options(selectinload(User.positions))
    )
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found after role removal",
        )

    await log_audit_event(
        db=db,
        event_type="user_role_removed",
        event_category="user_management",
        severity="info",
        event_data={
            "target_user_id": str(user_id),
            "role_id": str(role_id),
            "role_name": role_removed_name,
            "action": "role_removed",
        },
        user_id=str(current_user.id),
        username=current_user.username,
        **_request_origin(request),
    )

    return {
        "user_id": user.id,
        "username": user.username,
        "full_name": user.full_name,
        "display_name": user.display_name,
        "roles": user.roles,
    }


@router.get("/{user_id}/with-roles", response_model=MemberProfileResponse)
async def get_user_with_roles(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    *,
    request: Request,
):
    """
    Get a specific user with their assigned roles and notification preferences

    This endpoint is for the member profile page and digital ID card.
    Users can always view their own record; viewing another member's record
    requires `users.view`, `members.view`, or `members.manage` — members.view
    is the directory permission every default position carries, so any
    department member can open a colleague's (redacted) profile.

    Contact information is redacted against the organization's
    `contact_info_visibility` setting and the subject's own
    `profile_visibility` choice exactly as `GET /users/with-roles` does — see
    `_clear_hidden_contact_fields`. Date of birth and emergency contacts are
    leadership-only regardless of either — see `_clear_leadership_only_fields`.
    A caller relying only on `members.view` also receives no account-security,
    notification, or role-permission metadata, and nobody but the subject and
    members-managers receives the `profile_visibility` object itself.
    Members-managers and the subject themselves are exempt from redaction.

    **Authentication required**
    """
    user_permissions = _collect_user_permissions(current_user)
    is_self = str(current_user.id) == str(user_id)

    # Self-access needs no permission grant: MemberIdCardPage, MemberProfilePage
    # and UserSettingsPage all load the caller's own record through here, and a
    # user can be stripped of every position without losing their own record.
    # For other members' records, members.view (the directory permission) is
    # enough — the redaction below withholds contact info per org settings and
    # keeps DOB/emergency contacts leadership-only, so the profile a plain
    # member sees matches what the roster already shows them.
    if not is_self and not (
        _has_permission("users.view", user_permissions)
        or _has_permission("members.view", user_permissions)
        or _has_permission("members.manage", user_permissions)
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions"
        )

    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.deleted_at.is_(None))
        .options(selectinload(User.roles))
    )
    user = result.scalar_one_or_none()
    is_admin = _has_permission("members.manage", user_permissions)

    # A former member's profile (dropped, retired, archived) is for those who
    # manage the membership, and for the member themselves (owner decision,
    # 2026-12-20). Anyone else gets the same 404 as for no such member, so
    # the answer does not confirm the person was ever here.
    if not user or (
        not is_self and not is_admin and user.status not in CURRENT_MEMBER_STATUSES
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User not found"
        )

    # Leadership reading someone else's record is the access worth being able
    # to reconstruct later: it is the only path that discloses another member's
    # date of birth and their family's names and phone numbers. Recorded on the
    # event so the audit trail answers "who saw it", not merely "who looked".
    discloses_restricted_pii = is_admin and not is_self

    await log_audit_event(
        db=db,
        event_type="user_viewed",
        event_category="user_management",
        severity="info",
        event_data={
            "viewed_user_id": str(user_id),
            "viewed_username": user.username,
            "restricted_pii_disclosed": discloses_restricted_pii,
        },
        user_id=str(current_user.id),
        username=current_user.username,
        **_request_origin(request),
    )

    # SEC (ORU-8): redact on the same terms as the roster. Without this the
    # visibility setting is advisory — anything the roster withheld is one
    # request to this URL away. The subject is exempt: UserSettingsPage loads
    # its own profile through here and writes the fields back, so redacting for
    # self would blank a member's own address and phone on their next save.
    payload = MemberProfileResponse.model_validate(user)
    await _redact_profile_for_viewer(db, payload, user, current_user, is_self)
    # "Member since" on the profile and the digital ID card is credited
    # service (owner decision 2026-11-01), not hire_date. It can count time at
    # another department, so it is shown to the member and to officers who
    # manage members or their ID cards, not to everyone who can open the
    # roster (owner decision 2026-11-05).
    if (
        is_self
        or is_admin
        or _has_permission("members.manage_id_cards", user_permissions)
    ):
        payload.service_since = await MemberServiceHistoryService(db).service_since_for(
            user
        )
    else:
        payload.service_since = None
    # Earlier offices and committee seats go to everyone who sees the current
    # ones above: they are the same kind of fact, about the same member.
    payload.past_positions = [
        PastPositionResponse.model_validate(term)
        for term in await past_positions_for(
            db, str(user.id), str(current_user.organization_id)
        )
    ]

    return payload


@router.patch("/{user_id}/contact-info", response_model=UserProfileResponse)
async def update_contact_info(
    user_id: UUID,
    contact_update: ContactInfoUpdate,
    background_tasks: BackgroundTasks,
    authorization: str | None = Header(None),
    access_token: str | None = Cookie(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    *,
    request: Request,
):
    """
    Update user contact information and notification preferences

    Members update their own contact information. Updating a colleague's
    requires ``members.manage``.

    **Authentication required**
    """
    if current_user.id != str(user_id):
        # members.manage only. users.edit once passed here too, but a member's
        # record is maintained by membership leadership: the profile page
        # hides these forms from a users.edit holder, and the API must refuse
        # what the page does not offer.
        user_perms = _collect_user_permissions(current_user)
        if not _has_permission("members.manage", user_perms):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You can only update your own contact information",
            )

    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.deleted_at.is_(None))
        .options(selectinload(User.roles))
    )
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User not found"
        )

    # Validated before anything is applied, so a refused number leaves the
    # rest of the save unapplied too. New writes only (W04-7): a number sent
    # back unchanged passes even if it predates the rule.
    new_phones = _validated_phone_changes(
        user, {k: getattr(contact_update, k) for k in contact_update.model_fields_set}
    )

    is_self = current_user.id == str(user_id)
    previous_email = user.email
    email_changing = (
        contact_update.email is not None and contact_update.email != previous_email
    )

    # Forgot-password resolves the account by its email address, so whoever
    # sets a colleague's email can mail themselves that colleague's reset link
    # and sign in as them. That makes the change a credential reset, and it
    # takes the same ceiling and re-verification as the password, MFA and
    # passkey resets below — without them a members.manage holder could take
    # over the Chief's `*` account in two requests.
    if email_changing and not is_self:
        await _enforce_account_reset_ceiling(
            current_user,
            user,
            db,
            action="email-change",
            detail=(
                "You cannot change the email of a user with privileges beyond "
                "your own."
            ),
        )
    # The same holds for a member's own address: with only a stolen session,
    # changing it and then using forgot-password sets a password the owner
    # does not know. Step-up asks for what the session alone does not prove.
    if email_changing:
        await ensure_stepup(db, access_token_from(authorization, access_token))

    # Update fields if provided
    if contact_update.email is not None:
        # Check if email is already in use by another user in the organization
        existing = await db.execute(
            select(User)
            .where(User.email_hash.in_(email_fingerprints(contact_update.email)))
            .where(User.organization_id == str(current_user.organization_id))
            # User.id is a String column; user_id is a UUID — compare as strings
            # so the caller's own row is actually excluded (a UUID-vs-str compare
            # never matches, producing a spurious "already in use" on self-save).
            .where(User.id != str(user_id))
        )
        # Deactivated rows count, as on create: the unique index includes them.
        if existing.scalar_one_or_none():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Email is already in use",
            )
        # A changed email is no longer proven to belong to the user; drop the
        # verified flag so it must be re-verified rather than inheriting trust.
        if contact_update.email != user.email:
            user.email_verified = False
            # A link to set a password went to the old address and lasts days
            # for a new member. Whoever reads that inbox must not be able to
            # use it once the address is corrected.
            user.password_reset_token = None
            user.password_reset_expires_at = None
        user.email = contact_update.email

    # Keyed on what the caller sent, not on None: an explicit null (or a blank)
    # clears the number. `is not None` made clearing impossible -- the member
    # emptied the box, saved, and got the old number back with a 200.
    for field, value in new_phones.items():
        setattr(user, field, value)

    if contact_update.notification_preferences is not None:
        # Merge, never replace. Every field on NotificationPreferences defaults
        # to True, so dumping the whole model turned a partial payload into a
        # re-subscribe: a caller sending only {"sms_notifications": false}
        # silently switched the member's other preferences back on, and the
        # 200 made it look like the save had done exactly what was asked.
        # An omitted key means "leave this alone" (CLAUDE.md pitfall 1b).
        # Deep-copied: email_kinds and scheduling_dashboard_widgets are nested,
        # and mutating a shared reference would leave SQLAlchemy seeing no
        # change (pitfall 12).
        merged = {
            key: value
            for key, value in copy.deepcopy(user.notification_preferences or {}).items()
            # Drops only the retired `email` flag, so a blob that predates
            # migration 20260816_0007 heals on its next save. This used to keep
            # only NotificationPreferences' own fields, which also discarded
            # everything else stored here — the scheduling dashboard layout
            # among it — every time a member saved their preferences.
            if key not in _RETIRED_PREFERENCE_KEYS
        }
        incoming = contact_update.notification_preferences.model_dump(
            exclude_unset=True
        )
        if "email_kinds" in incoming:
            # Merged per kind, so a screen that sends one choice does not
            # erase the others.
            merged["email_kinds"] = {
                **clean_email_kind_choices(merged.get("email_kinds")),
                **clean_email_kind_choices(incoming.pop("email_kinds")),
            }
        merged.update(incoming)
        user.notification_preferences = merged

    await db.commit()

    # Re-query with eager loading to avoid MissingGreenlet on serialization.
    # The org filter is redundant — the user was resolved in-org above and 404s
    # otherwise — and is here so the re-read is not a by-id query kept safe only
    # by what happened earlier in the handler (CLAUDE.md pitfall #14).
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .options(selectinload(User.positions))
    )
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found after contact update",
        )

    event_data: dict = {
        "updated_user_id": str(user_id),
        "fields_updated": list(contact_update.model_dump(exclude_unset=True).keys()),
    }
    if email_changing:
        # Both values, so "who pointed this account's mail somewhere else, and
        # where" is answerable from the trail even after the address is put
        # back.
        event_data["email_changed"] = {"from": previous_email, "to": user.email}
    await log_audit_event(
        db=db,
        event_type="user_updated",
        event_category="user_management",
        severity="warning" if email_changing and not is_self else "info",
        event_data=event_data,
        user_id=str(current_user.id),
        username=current_user.username,
        **_request_origin(request),
    )

    if email_changing and previous_email:
        # Sent to the address being replaced: if the change was not the
        # member's own doing, the old inbox is the one they still read.
        await notify_security_event(
            db,
            user,
            subject="The email address on your account was changed",
            message=(
                "The email address on your account was changed"
                + (" by an administrator" if not is_self else "")
                + ". Password-reset and account emails now go to the new "
                "address. If you did not expect this, contact your "
                "administrator right away."
            ),
            background_tasks=background_tasks,
            to_email=previous_email,
        )
        await db.commit()

    return user


@router.patch("/{user_id}/profile", response_model=UserProfileResponse)
async def update_user_profile(
    user_id: UUID,
    profile_update: UserUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    authorization: str | None = Header(None),
    access_token: str | None = Cookie(None),
    *,
    request: Request,
):
    """
    Update user profile information (name, address, emergency contacts, etc.)

    Members update their own profile. Updating a colleague's requires
    ``members.manage``.

    **Authentication required**
    """
    # Check if user is updating their own profile or has admin permissions
    is_self = str(current_user.id) == str(user_id)
    if not is_self:
        # Eagerly load positions so _collect_user_permissions can iterate safely
        perm_result = await db.execute(
            select(User)
            .where(User.id == current_user.id)
            .options(selectinload(User.positions))
        )
        perm_user = perm_result.scalar_one()
        user_permissions = _collect_user_permissions(perm_user)
        # members.manage only, as on the contact-info write: a colleague's
        # record is maintained by membership leadership, and users.edit alone
        # no longer reaches it.
        if not _has_permission("members.manage", user_permissions):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to update this user's profile",
            )

    # Locked, because "an administrative member holds no operational rank" is a
    # read-then-write and the two halves live in different endpoints. Without
    # this, a request setting a rank and a request setting the class to
    # administrative can both read an operational, rankless member, both pass
    # their own check, and each write only its own column — leaving a row that
    # is administrative *and* ranked, which neither request would have allowed.
    # A locking read for the same reason the capacity checks use one: under
    # REPEATABLE READ a plain SELECT answers from the transaction's first
    # snapshot, so acquiring the lock without re-reading buys nothing.
    #
    # populate_existing is required alongside the lock, not optional, on a
    # self-update specifically: get_current_user already loaded this same
    # User row into this request's session (same Depends(get_db) session),
    # so with expire_on_commit=False the instance sits in the identity map
    # before this SELECT ever runs. Without populate_existing, re-selecting a
    # row already in the identity map returns the cached pre-lock object
    # without copying the new row's columns onto it -- the lock is acquired
    # at the SQL level, but `user.member_class`/`user.rank` would still read
    # whatever they were before a concurrent request's commit. Same
    # requirement as quorum_service.py's calculate_quorum.
    # Before the member lock, because a tier id takes the Organization lock
    # (see the helper) and Organization-then-member is the order every other
    # writer of a member's standing uses; the reverse would deadlock against
    # the advancement scan.
    if profile_update.member_status is not None:
        # member_status is also in `restricted_fields` below, which is where
        # an unauthorized caller is normally refused — but that check runs
        # after this validation, so without this guard a self-edit from a
        # member who may not set member_status at all could use this
        # validator's 400 (it names every unmatched tier id) to enumerate the
        # organization's membership tiers: the same list
        # `get_membership_tier_config` already restricts to members.manage.
        # Checked only on a self-edit; a non-self edit already proved
        # members.manage above.
        if is_self:
            perm_result = await db.execute(
                select(User)
                .where(User.id == current_user.id)
                .options(selectinload(User.positions))
            )
            self_edit_actor = perm_result.scalar_one()
            if not _has_permission(
                "members.manage", _collect_user_permissions(self_edit_actor)
            ):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=(
                        "Only leadership, the secretary, or the membership "
                        "coordinator can update hire date, rank, station, "
                        "platoon, membership number, or membership class and "
                        "status"
                    ),
                )
        profile_update.member_status = await _accepted_member_status_or_400(
            db, str(current_user.organization_id), profile_update.member_status
        )

    # A rank or class change can clear the rank the sole administrator's
    # access rests on; the continuity guard below locks the administrator
    # scope, which is taken before the member row, as every path does.
    # Only when the change could clear an administrator-granting rank: a new
    # rank without that access, or a move to the administrative class.
    if (
        "rank" in profile_update.model_fields_set
        and not await rank_grants_administrator(
            db, str(current_user.organization_id), profile_update.rank
        )
    ) or is_administrative(profile_update.member_class, None):
        await lock_administrator_continuity(db, str(current_user.organization_id))
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.deleted_at.is_(None))
        .with_for_update()
        .execution_options(populate_existing=True)
        .options(selectinload(User.roles))
    )
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User not found"
        )

    if is_self and "member_status" in profile_update.model_fields_set:
        settings = await db.scalar(
            select(Organization.settings).where(
                Organization.id == str(current_user.organization_id)
            )
        )
        try:
            refuse_excusing_own_dues(
                settings, user, current_user.id, profile_update.member_status
            )
        except SeparationOfDutiesError as e:
            raise _refused_field("member_status", e) from e

    # Update only provided fields
    update_data = profile_update.model_dump(exclude_unset=True)

    # A blank member number is no number. Stored as '' it skipped the check
    # below, and the second member saved blank hit the unique
    # (organization_id, membership_number) index as a 500 (app-review ORU6-10).
    if (
        isinstance(update_data.get("membership_number"), str)
        and not update_data["membership_number"].strip()
    ):
        update_data["membership_number"] = None

    # Check membership_number uniqueness within the organization. Only a change
    # is checked: a member already holding a number that is now reserved (the
    # generator could reissue a former member's number before reservations
    # existed) must still be able to save the rest of their profile.
    if (
        "membership_number" in update_data
        and update_data["membership_number"]
        and update_data["membership_number"] != user.membership_number
    ):
        try:
            await OrganizationService(db).ensure_membership_number_available(
                current_user.organization_id,
                update_data["membership_number"],
                exclude_user_id=str(user_id),
            )
        except ValueError as e:
            raise _refused_field("membership_number", e) from e

    # Eligibility and assignment fields are restricted to leadership,
    # the secretary, or the membership coordinator — including on a member's
    # own profile. In particular, hire_date drives automatic membership tier
    # advancement, so a member must not be able to edit their own.
    restricted_fields = {
        "hire_date",
        "rank",
        "station",
        "platoon",
        "membership_number",
        # Membership classification decides who is in the operational body and
        # therefore who receives which ballot. Left out of this set, any member
        # could move themselves from social or administrative into operational
        # and vote on what they liked.
        "member_class",
        "member_status",
        # Decides who may take a shift seat, and with the Life tier who is
        # excused from training.
        "no_longer_rides",
    }
    has_restricted = restricted_fields & update_data.keys()
    if has_restricted:
        perm_result = await db.execute(
            select(User)
            .where(User.id == current_user.id)
            .options(selectinload(User.positions))
        )
        acting_member = perm_result.scalar_one_or_none()
        if not acting_member or not _has_permission(
            "members.manage", _collect_user_permissions(acting_member)
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "Only leadership, the secretary, or the membership coordinator "
                    "can update hire date, rank, station, platoon, membership "
                    "number, membership class and status, or whether a member "
                    "still rides"
                ),
            )

        # The two membership columns are one statement, not two independent
        # fields: `_reconcile_membership` treats a write to either as a
        # statement about both, filling the unwritten half with the column
        # default and re-deriving `membership_type` from the pair. That is
        # right when the missing half can be resolved — an operational member
        # moved to administrative keeps a status the legacy value implies.
        #
        # It is wrong when it has to invent one. A member on an org-configured
        # tier is stored as `membership_type='senior'` with both columns NULL
        # (what the tier endpoint and the backfill migration produce), and
        # `split_membership_type` deliberately refuses to guess a class for an
        # id it does not know. Sending `member_status` alone therefore invents
        # `member_class='operational'` and rewrites the tier to 'active',
        # enrolling them in the operational body. Verified against the live
        # schema: ('senior', None, None) becomes ('active', 'operational',
        # 'regular') on a status-only flush, and the audit event names only the
        # field that was sent, so the tier's loss goes unrecorded.
        #
        # Refused rather than guessed, which is the rule create_member already
        # follows: it declines to write "a standing nobody stated".
        stated = {"member_class", "member_status"} & update_data.keys()
        if len(stated) == 1:
            missing = ({"member_class", "member_status"} - stated).pop()
            implied = dict(
                zip(
                    ("member_class", "member_status"),
                    split_membership_type(user.membership_type),
                )
            )
            if getattr(user, missing) is None and implied[missing] is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        "This member is on a membership tier, so their "
                        f"{missing.replace('_', ' ')} is not on file. Send "
                        "member_class and member_status together, or their "
                        "membership type would be rewritten from a value "
                        "nobody supplied."
                    ),
                )

        # members.manage lets you set rank, but a rank grants its own
        # permissions — so a rank change must also clear the permission-grant
        # ceiling, or a secretary could self-promote to a chief rank and gain
        # settings.manage/security.manage. Only enforced on an actual change.
        if "rank" in update_data:
            update_data["rank"] = await _canonical_rank_or_400(
                update_data["rank"],
                str(current_user.organization_id),
                db,
                held_rank=user.rank,
            )
            if update_data["rank"] != user.rank:
                await _enforce_rank_grant_ceiling(
                    acting_member, update_data["rank"], db, None
                )

        # An administrative member holds no operational rank. Judge against the
        # class this save *lands on* — the payload's when it sets one, the
        # stored one otherwise — because the two can move in the same request.
        #
        # "in update_data" (present, however set) has to be checked before
        # falling back to the stored value: model_dump(exclude_unset=True)
        # keeps a key the client explicitly sent even when its value is null,
        # and an explicit `member_class: null` is a request to clear it, which
        # _reconcile_membership resolves to DEFAULT_CLASS -- not "leave the
        # old class in place". `update_data.get("member_class") or
        # user.member_class` could not tell the two apart: both an omitted key
        # and an explicit null read back as None from `.get`, so an explicit
        # clear was judged against the stale administrative class it was
        # clearing, wrongly rejecting a rank the resulting (operational) class
        # would have allowed.
        if "member_class" in update_data:
            resulting_class = update_data["member_class"] or DEFAULT_CLASS
        else:
            resulting_class = user.member_class
        resulting_type = user.membership_type
        if "rank" in update_data:
            _refuse_administrative_rank(
                resulting_class, resulting_type, update_data["rank"]
            )
        elif user.rank and is_administrative(resulting_class, resulting_type):
            # The save moves them to administrative and says nothing about the
            # rank they already carry. Clear it rather than refuse: the operator
            # is not asserting the rank, and leaving it would leave its default
            # permissions live on a member now outside the chain of command.
            update_data["rank"] = None

        if "rank" in update_data and update_data["rank"] != user.rank:
            try:
                await assert_rank_change_retains_administrator(
                    db,
                    str(current_user.organization_id),
                    user,
                    update_data["rank"],
                )
            except LastAdministratorError as e:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST, detail=str(e)
                ) from e

        if "hire_date" in update_data and update_data["hire_date"] != user.hire_date:
            try:
                await MemberServiceHistoryService(db).check_hire_date_change(
                    user, update_data["hire_date"]
                )
            except ValueError as e:
                raise _refused_field("hire_date", e) from e

    # A directory account's first password is mailed to `personal_email`, and
    # a retry resends a fresh one there while `credentials_sent` is false. The
    # directory mailbox is the member's login address, so repointing a
    # colleague's personal email is a credential reset and takes its ceiling:
    # otherwise members.manage could collect a mailbox above its own rights.
    if (
        not is_self
        and "personal_email" in update_data
        and update_data["personal_email"] != user.personal_email
    ):
        await _enforce_account_reset_ceiling(
            current_user,
            user,
            db,
            action="personal-email-change",
            detail=(
                "You cannot change the personal email of a user with privileges "
                "beyond your own."
            ),
        )

    # New writes only (W04-7): a number sent back unchanged passes even if it
    # predates the rule, so a member can still save the rest of their profile.
    if (
        "personal_email" in update_data
        and update_data["personal_email"] != user.personal_email
    ):
        update_data["personal_email"] = _personal_email_or_400(
            update_data["personal_email"]
        )
    # Refused by field, the way a schema error is, so the officer's editor can
    # flag the number and still save the rest.
    phones, refused_phones = _checked_phone_changes(user, update_data)
    update_data.update(phones)
    contacts = [ec.model_dump() for ec in profile_update.emergency_contacts or []]
    refused_phones.update(_checked_contact_phones(user, contacts))
    if refused_phones:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=[
                {"field": field, "message": message}
                for field, message in refused_phones.items()
            ],
        )

    # Owner decision 2026-11-01 (PERM-10): a rank carries its own permissions,
    # so giving a member a different one re-verifies like granting a role.
    # Asked last, once every other check has passed, so a save refused for
    # another reason does not prompt first. Clearing a rank grants nothing
    # (including the clear a move to administrative makes), and the rest of
    # a profile save never asks.
    if update_data.get("rank") and update_data["rank"] != user.rank:
        await ensure_stepup(db, access_token_from(authorization, access_token))

    # The mark rests on Life and keeps "No longer rides" ticked, so neither
    # changes under it.
    if user.retired_on is not None and (
        update_data.get("no_longer_rides") is False
        or update_data.get("member_status", user.member_status) != user.member_status
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=RETURN_THEM_FIRST
        )

    # Snapshot for the audit trail before `emergency_contacts` is popped below.
    # Taken from `update_data` rather than the raw payload because a move to the
    # administrative class clears the member's rank without the client having
    # named the field, and a permission-bearing change nobody requested is
    # exactly the kind the trail has to show.
    audited_fields = list(update_data.keys())
    # The preferred name is what colleagues see on shift boards, so a change
    # records both values: "who renamed this member, and to what" has to be
    # answerable from the trail alone.
    preferred_name_change = (
        {"from": user.preferred_name, "to": update_data["preferred_name"]}
        if "preferred_name" in update_data
        and update_data["preferred_name"] != user.preferred_name
        else None
    )

    # Handle emergency_contacts separately (needs serialization)
    if "emergency_contacts" in update_data:
        ec_list = update_data.pop("emergency_contacts")
        if ec_list is not None:
            user.emergency_contacts = contacts

    # Allowlist of safe fields to prevent mass-assignment of sensitive columns
    ALLOWED_PROFILE_FIELDS = {
        "first_name",
        "middle_name",
        "last_name",
        "preferred_name",
        "membership_number",
        "phone",
        "mobile",
        "personal_email",
        "date_of_birth",
        "hire_date",
        "rank",
        "station",
        "platoon",
        # Gated above by `restricted_fields`, which exists precisely so these
        # two can be written under `members.manage`. Omitting them here made
        # that gate guard a write the endpoint then discarded: the request was
        # permission-checked, audited and answered 200, and the member's class
        # never changed. `_reconcile_membership` re-derives `membership_type`
        # from whichever of the pair lands.
        "member_class",
        "member_status",
        "no_longer_rides",
        "address_street",
        "address_city",
        "address_state",
        "address_zip",
        "address_country",
    }
    previous_status = (
        user.status.value if isinstance(user.status, UserStatus) else user.status
    )
    renamed_from = (
        member_folder_name(user)
        if {"first_name", "last_name"} & update_data.keys()
        else None
    )
    for field, value in update_data.items():
        if field in ALLOWED_PROFILE_FIELDS and hasattr(user, field):
            setattr(user, field, value)
    if renamed_from is not None:
        await rename_record_folder(
            db,
            str(current_user.organization_id),
            renamed_from,
            member_folder_name(user),
            owner_user_id=str(user.id),
        )

    try:
        await db.commit()
    except IntegrityError as e:
        # The availability check above runs before the write; this is the
        # backstop for a number taken in between, as in create_member.
        await db.rollback()
        logger.warning(f"Profile update hit a unique index: {e}")
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Another member record already uses this membership number",
        ) from e
    # A class/status write may have moved the account status at flush (the
    # membership-drives-status rule); the audit entry below names the move.
    resulting_status = (
        user.status.value if isinstance(user.status, UserStatus) else user.status
    )
    account_status_change = (
        {"from": previous_status, "to": resulting_status}
        if resulting_status != previous_status
        else None
    )

    # Re-query with eager loading to avoid MissingGreenlet on serialization.
    # The org filter is redundant — the user was resolved in-org above and 404s
    # otherwise — and is here so the re-read is not a by-id query kept safe only
    # by what happened earlier in the handler (CLAUDE.md pitfall #14).
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .options(selectinload(User.positions))
    )
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found after profile update",
        )

    await log_audit_event(
        db=db,
        event_type="user_profile_updated",
        event_category="user_management",
        severity="info",
        event_data={
            "updated_user_id": str(user_id),
            "updated_by": str(current_user.id),
            "is_self_update": is_self,
            "fields_updated": audited_fields,
            **(
                {"preferred_name_change": preferred_name_change}
                if preferred_name_change
                else {}
            ),
            **(
                {"account_status_change": account_status_change}
                if account_status_change
                else {}
            ),
        },
        user_id=str(current_user.id),
        username=current_user.username,
        **_request_origin(request),
    )

    return user


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user(
    user_id: UUID,
    hard: bool = Query(
        False, description="Permanently delete the member and all associated records"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
    _stepup: User = Depends(require_stepup),
    *,
    request: Request,
):
    """
    Delete a member. By default this is a soft-delete (sets deleted_at).
    Pass `hard=true` to permanently delete the member and all associated records.
    A permanent delete also removes the stored files named by the rows it
    cascades away (self-report certificates, training-record uploads,
    attendance waiver documents). They are queued in pending_file_deletions
    inside the delete's own transaction and removed right after its commit,
    keeping any file another row still references; an hourly sweep retries
    whatever a crash or an unreachable store left. A refused delete queues
    and touches nothing. The user_hard_deleted audit row is written inside
    the delete's transaction; if it cannot be written the delete is refused
    with a 500 and nothing changes. The file outcome follows in a
    pending_file_deletions_completed event. The applicant record the member was converted from
    (its details, interviews, activity log and form answers) is deleted in
    the same transaction, and its uploaded documents are queued with the
    member's other files.

    **Authentication required**

    **Permissions required:** members.manage
    """
    if str(user_id) == str(current_user.id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot delete your own account",
        )

    if hard:
        # Before the member, whose imported sign-ups and hours go with them:
        # matching reads those first and the member after.
        await lock_organization_scope(
            db, str(current_user.organization_id), SIGNUP_MATCHING
        )
    # For hard delete, include soft-deleted users too
    query = (
        select(User)
        .where(
            User.id == str(user_id),
            User.organization_id == str(current_user.organization_id),
        )
        .options(selectinload(User.positions))
    )
    if not hard:
        query = query.where(User.deleted_at.is_(None))

    result = await db.execute(query)
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )

    # members.manage alone let a member manager delete the System Owner or
    # any other account holding permissions the manager lacks.
    await _enforce_account_reset_ceiling(
        current_user,
        user,
        db,
        action="member-delete",
        detail="You cannot delete a member with privileges beyond your own.",
    )

    # The self-delete check above stops an admin removing themselves, but not
    # one admin removing the other and only remaining one.
    try:
        await assert_not_last_administrator(
            db,
            str(current_user.organization_id),
            user_id,
            action="delete",
        )
    except LastAdministratorError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    # Capture values before delete/commit
    deleted_username = user.username
    deleted_full_name = user.full_name

    if hard:
        # Attribution columns declared ondelete="RESTRICT" (`created_by`,
        # `approved_by`, `issued_by`, ...) block the DELETE, so any member
        # who has ever created a record would otherwise fail the DELETE with
        # errno 1451. Clear the nullable ones; refuse when a record cannot be
        # left ownerless. See user_deletion_service for the full rationale.
        blockers = await find_hard_delete_blockers(db, str(user_id))
        if blockers:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "This member owns records that must retain an owner, so they "
                    "cannot be permanently deleted. Archive the member instead, "
                    "then anonymize them from their profile to remove their personal "
                    "information while keeping those records intact."
                ),
            )

        # Gear the member still holds goes back to stock in this transaction:
        # the holding rows CASCADE with the member, and without this an item
        # stayed "assigned" to nobody and pool counts stayed short for good.
        returned = await return_member_inventory(
            db,
            str(user_id),
            str(current_user.organization_id),
            performed_by=str(current_user.id),
        )

        await release_user_references(db, str(user_id))

        # Read before the delete: the rows naming these files CASCADE away
        # with the member. Queued in this transaction, so the commit below
        # records them durably with the delete, and a refused delete (the
        # rollback) queues nothing. Removed only after that commit.
        owned_files = await collect_member_files(
            db, str(user_id), str(current_user.organization_id)
        )
        # The application that became this member is linked by a SET NULL
        # key, so the delete below would only detach it. It goes here, in
        # this transaction, and its ID documents are queued with the rest.
        applications = await delete_transferred_applications(
            db, str(user_id), str(current_user.organization_id)
        )
        # LIFE-11 (owner decision 2026-11-23): the separation letters are
        # redacted and kept, the personal Member Files folder goes with its
        # documents. Before the delete, while the users row still holds the
        # name and address that find the letters. A document delete_folder
        # would refuse (catalogued in History, a receipt a submitted finance
        # record relies on) refuses the whole delete, with nothing changed.
        try:
            documents = await erase_member_documents(
                db, user, str(current_user.organization_id)
            )
        except ValueError as e:
            await db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT, detail=safe_error_detail(e)
            )
        pending_ids = enqueue_pending_file_deletions(
            db,
            str(current_user.organization_id),
            {
                **owned_files.paths_by_area(),
                **applications.document_paths,
                **documents.document_paths,
            },
            PendingDeletionReason.MEMBER_HARD_DELETE,
        )
        # The member's name as an instructor reads "Former member" (owner
        # decision 2026-11-23). Before the delete, which sets the sessions'
        # instructor_id NULL and would leave nothing to find them by.
        instructor = await replace_instructor_name(
            db, str(user_id), str(current_user.organization_id)
        )
        # Their own notifications go, and their name in everyone else's reads
        # "Former member" (owner decision 2026-12-02). Before the delete,
        # which leaves their notifications behind with recipient_id NULL and
        # takes the name the others are matched by.
        notices = await erase_member_from_notifications(
            db, user, str(current_user.organization_id)
        )
        # Likewise the store orders and sent-email log, which outlive them.
        copies = await erase_member_contact_copies(
            db, user, str(current_user.organization_id)
        )

        # Deleting the User is also what removes its user_positions rows.
        # Deleting them separately first would leave the User.positions
        # collection — eagerly loaded by the administrator guard above —
        # holding rows that no longer exist, and the flush below would then
        # fail with StaleDataError.
        await db.delete(user)
        conflict = HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "This member is still referenced by records that must keep "
                "an owner, so they cannot be permanently deleted. "
                "Archive the member instead, then anonymize them from their "
                "profile."
            ),
        )
        # Flushed here so a reference the metadata scan expected MySQL to
        # resolve on its own, and did not (schema drift from the models),
        # surfaces as a 409 before the audit row is written. Left to the audit
        # helper's savepoint, the DELETE would flush inside its swallowing try
        # and read as an audit failure.
        try:
            await db.flush()
        except IntegrityError as e:
            await db.rollback()
            logger.error(f"Hard delete of user {user_id} blocked by a reference: {e}")
            raise conflict

        # Owner decision 2026-11-21 (e): written inside the delete's
        # transaction, so the delete never commits without it, and a delete
        # whose audit row cannot be written does not happen. Every other
        # audit event keeps the rule that an audit failure never blocks. What
        # became of the files is known only after the commit, so it follows
        # in its own event below.
        hard_delete_audit = await log_audit_event(
            db=db,
            event_type="user_hard_deleted",
            event_category="user_management",
            severity="critical",
            event_data={
                "deleted_user_id": str(user_id),
                "deleted_username": deleted_username,
                "deleted_full_name": deleted_full_name,
                "action": "permanent_deletion",
                "inventory_returned": {
                    "unassigned": returned.unassigned,
                    "pool_returns": returned.pool_returns,
                    "checked_in": returned.checked_in,
                },
                "files_queued": len(pending_ids),
                "applicant_records_deleted": applications.applications,
                "separation_letters_redacted": documents.separation_letters_redacted,
                "personal_folders_deleted": documents.personal_folders_deleted,
                "personal_documents_deleted": documents.personal_documents_deleted,
                "instructor_templates_scrubbed": instructor.templates,
                "instructor_sessions_scrubbed": instructor.sessions,
                "instructor_records_scrubbed": instructor.records,
                "notifications_scrubbed": notices.scrubbed,
                "notifications_deleted": notices.deleted,
                "store_orders_scrubbed": copies.orders,
                "store_payments_scrubbed": copies.payments,
                "sent_emails_scrubbed": copies.emails,
            },
            user_id=str(current_user.id),
            username=current_user.username,
            **_request_origin(request),
        )
        if hard_delete_audit is None:
            await db.rollback()
            logger.error(
                "Hard delete of user {} refused: its audit record could not be "
                "written",
                user_id,
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=(
                    "The member was not deleted: the audit record a permanent "
                    "delete requires could not be written. Nothing was "
                    "changed; please try again."
                ),
            )

        try:
            await db.commit()
        except IntegrityError as e:
            await db.rollback()
            logger.error(f"Hard delete of user {user_id} blocked by a reference: {e}")
            raise conflict

        # Never raises. Whatever it could not remove stays queued for the
        # hourly sweep; its row resolutions commit with the event below.
        removal = await process_pending_file_deletions(
            db, str(current_user.organization_id), pending_ids
        )
        if pending_ids:
            # The sweep's event type, so one type means "files removed after a
            # delete"; this one also names the delete it follows.
            await log_audit_event(
                db=db,
                event_type="pending_file_deletions_completed",
                event_category="user_management",
                severity="info",
                event_data={
                    "files_deleted": removal.deleted,
                    "files_shared_kept": removal.shared_kept,
                    "files_still_pending": removal.not_deleted,
                    "trigger": "member_hard_delete",
                    "deleted_user_id": str(user_id),
                    "user_hard_deleted_audit_id": hard_delete_audit.id,
                },
                user_id=str(current_user.id),
                username=current_user.username,
                **_request_origin(request),
            )
    else:
        # Preserve membership number so it can be restored on reactivation,
        # then clear it to free the unique index for new members.
        if user.membership_number:
            user.previous_membership_number = user.membership_number
            user.membership_number = None
        user.deleted_at = datetime.now(timezone.utc)
        closed_ip_exceptions = (
            await ip_security_service.close_exceptions_for_departed_member(
                db,
                user_id=str(user.id),
                organization_id=str(current_user.organization_id),
                performed_by=str(current_user.id),
            )
        )
        await db.commit()
        if closed_ip_exceptions:
            await ip_security_service.clear_exception_caches()

        await log_audit_event(
            db=db,
            event_type="user_deleted",
            event_category="user_management",
            severity="warning",
            event_data={
                "deleted_user_id": str(user_id),
                "deleted_username": deleted_username,
                "deleted_full_name": deleted_full_name,
            },
            user_id=str(current_user.id),
            username=current_user.username,
            **_request_origin(request),
        )

        # A deactivated member cannot work, so their seats on shifts that
        # have not started go back to the roster (and standing claims end).
        await release_future_shift_commitments(
            db,
            organization_id=str(current_user.organization_id),
            user_id=str(user_id),
            reason="soft_deleted",
            performed_by_id=str(current_user.id),
            performed_by_username=current_user.username,
        )


@router.post(
    "/{user_id}/reset-password",
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(_rate_limit_admin_reset)],
)
async def admin_reset_password(
    user_id: UUID,
    reset_data: AdminPasswordReset,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users.create", "members.manage")),
    _stepup: User = Depends(require_stepup),
    *,
    request: Request,
):
    """
    Reset a user's password (IT Lead / Admin only)

    Allows administrators to set a new password for any member.
    By default the user is required to change the password on next login. Their
    station PIN is dropped.

    **Authentication required**

    **Permissions required:** members.manage or users.create
    """
    from app.core.breached_password import check_password_not_breached
    from app.core.security import hash_password, validate_password_strength
    from app.mcp.oauth import McpOAuthService
    from app.models.user import Session as UserSession
    from app.services.auth_service import _save_password_to_history

    if str(user_id) == str(current_user.id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Use the change-password endpoint to change your own password",
        )

    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.deleted_at.is_(None))
        .options(selectinload(User.positions))
    )
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )

    await _enforce_account_reset_ceiling(current_user, user, db)

    # Validate the new password
    is_valid, error_msg = validate_password_strength(reset_data.new_password)
    if not is_valid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error_msg,
        )

    is_valid, error_msg = await check_password_not_breached(reset_data.new_password)
    if not is_valid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error_msg,
        )

    # Capture username before commit
    target_username = user.username

    # Save current password to history before changing (HIPAA §164.312(d))
    if user.password_hash:
        await _save_password_to_history(db, str(user.id), user.password_hash)

    user.password_hash = hash_password(reset_data.new_password)
    await forget_station_pin(db, str(user.id))
    user.must_change_password = reset_data.force_change
    # An emailed reset link still open would undo what the administrator set.
    user.password_reset_token = None
    user.password_reset_expires_at = None
    user.failed_login_attempts = 0
    user.locked_until = None
    # Only update password_changed_at if user is NOT forced to change password,
    # otherwise the HIPAA minimum password age check would block their required change.
    if not reset_data.force_change:
        user.password_changed_at = datetime.now(timezone.utc)
        user.password_expiry_notified_at = None

    # Revoke all existing sessions to force re-login with the new password
    sessions_result = await db.execute(
        select(UserSession).where(UserSession.user_id == str(user_id))
    )
    for session in sessions_result.scalars().all():
        await db.delete(session)
    # Their Claude connections too, as when the member changes it themselves.
    await McpOAuthService(db).revoke_all_for_user(
        str(user_id), reason="password_change"
    )

    # Write audit log before commit so it's in the same transaction
    await log_audit_event(
        db=db,
        event_type="admin_password_reset",
        event_category="user_management",
        severity="warning",
        event_data={
            "target_user_id": str(user_id),
            "target_username": target_username,
            "force_change": reset_data.force_change,
        },
        user_id=str(current_user.id),
        username=current_user.username,
        **_request_origin(request),
    )

    await notify_security_event(
        db,
        user,
        subject="Your password was reset",
        message=(
            "An administrator set a new password on your account, and you have "
            "been signed out. If you did not ask for this, contact your "
            "administrator."
        ),
        background_tasks=background_tasks,
    )

    await db.commit()

    return {"message": f"Password has been reset for {target_username}"}


@router.post(
    "/{user_id}/reset-mfa",
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(_rate_limit_admin_reset)],
)
async def admin_reset_mfa(
    user_id: UUID,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users.create", "members.manage")),
    _stepup: User = Depends(require_stepup),
    *,
    request: Request,
):
    """
    Reset (disable) a user's two-factor authentication (IT Lead / Admin only).

    For members who have lost their authenticator device and exhausted their
    recovery codes. Clears the MFA secret, every passkey, the station PIN and the
    recovery codes so the member can re-enroll from their own Security settings. If the org requires MFA, the
    member is forced back into enrollment on next login.

    Admins cannot reset their own MFA here (they retain their recovery codes or
    can disable it from their own Security settings).

    **Authentication required**

    **Permissions required:** members.manage or users.create
    """
    from app.models.user import Session as UserSession

    if str(user_id) == str(current_user.id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Use your own Security settings to manage your MFA",
        )

    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.deleted_at.is_(None))
        .options(selectinload(User.positions))
    )
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )

    await _enforce_account_reset_ceiling(current_user, user, db)

    passkeys = await passkey_service.list_passkeys(db, str(user.id))
    if not user.mfa_enabled and not passkeys:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This user does not have MFA enabled",
        )

    target_username = user.username

    user.mfa_enabled = False
    user.mfa_secret = None
    user.mfa_backup_codes = None
    passkeys_removed = await passkey_service.delete_all_passkeys(db, str(user.id))
    await forget_station_pin(db, str(user.id))

    # Revoke active sessions so the reset takes effect immediately (and the org
    # MFA requirement, if any, re-challenges enrollment on next login).
    sessions_result = await db.execute(
        select(UserSession).where(UserSession.user_id == str(user_id))
    )
    for session in sessions_result.scalars().all():
        await db.delete(session)

    await log_audit_event(
        db=db,
        event_type="admin_mfa_reset",
        event_category="user_management",
        severity="warning",
        event_data={
            "target_user_id": str(user_id),
            "target_username": target_username,
            "passkeys_removed": passkeys_removed,
        },
        user_id=str(current_user.id),
        username=current_user.username,
        **_request_origin(request),
    )

    await notify_security_event(
        db,
        user,
        subject="Your two-factor authentication was reset",
        message=(
            "An administrator reset the two-factor authentication on your "
            "account. You have been signed out. If your organization requires "
            "MFA, you'll be asked to set it up again at your next login."
        ),
        background_tasks=background_tasks,
    )

    await db.commit()

    return {"message": f"MFA has been reset for {target_username}"}


@router.post(
    "/{user_id}/reset-provider-link",
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(_rate_limit_admin_reset)],
)
async def admin_reset_provider_link(
    user_id: UUID,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users.create", "members.manage")),
    _stepup: User = Depends(require_stepup),
    *,
    request: Request,
):
    """
    Clear a member's tie to their Google, Microsoft or Authentik account.

    For a member whose account at the provider was deleted and made again: the
    new one has a different id, so their sign-in is refused. The next provider
    sign-in with the member's email address makes a new link. Their station PIN is
    dropped; their password, MFA and passkeys are untouched. They are signed out everywhere, and any
    Claude connections they made end.

    Admins cannot reset their own link here.

    **Authentication required**

    **Permissions required:** members.manage or users.create
    """
    from app.mcp.oauth import McpOAuthService
    from app.models.user import Session as UserSession

    if str(user_id) == str(current_user.id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ask another administrator to reset your own provider sign-in",
        )

    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.deleted_at.is_(None))
        .options(selectinload(User.positions))
    )
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )

    await _enforce_account_reset_ceiling(current_user, user, db)

    provider = user.oauth_provider
    if not provider and not user.oauth_subject:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This member has no provider sign-in to reset",
        )

    target_username = user.username

    user.oauth_provider = None
    user.oauth_subject = None
    await forget_station_pin(db, str(user.id))

    # Sessions and Claude connections the old account opened must not outlive
    # its link.
    sessions_result = await db.execute(
        select(UserSession).where(UserSession.user_id == str(user_id))
    )
    for session in sessions_result.scalars().all():
        await db.delete(session)
    await McpOAuthService(db).revoke_all_for_user(
        str(user_id), reason="provider_link_reset"
    )

    await log_audit_event(
        db=db,
        event_type="admin_provider_link_reset",
        event_category="user_management",
        severity="warning",
        event_data={
            "target_user_id": str(user_id),
            "target_username": target_username,
            "provider": provider,
        },
        user_id=str(current_user.id),
        username=current_user.username,
        **_request_origin(request),
    )

    provider_name = provider_display_name(provider)
    await notify_security_event(
        db,
        user,
        subject=f"Your {provider_name} sign-in was reset",
        message=(
            f"An administrator reset the {provider_name} sign-in on your "
            f"account, and you have been signed out. The next time you sign in "
            f"with {provider_name}, that account is linked to your member "
            "record. If you did not ask for this, contact your administrator."
        ),
        background_tasks=background_tasks,
    )

    await db.commit()

    return {"message": f"{provider_name} sign-in has been reset for {target_username}"}


async def _resolve_passkey_admin_target(
    user_id: UUID, current_user: User, db: AsyncSession
) -> User:
    """The member whose passkeys an administrator is acting on, in their org."""
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.deleted_at.is_(None))
        .options(selectinload(User.positions))
    )
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )
    return user


@router.get("/{user_id}/passkeys", response_model=list[PasskeyResponse])
async def admin_list_passkeys(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users.create", "members.manage")),
):
    """
    List a member's registered passkeys (names and dates only).

    **Permissions required:** members.manage or users.create
    """
    user = await _resolve_passkey_admin_target(user_id, current_user, db)
    passkeys = await passkey_service.list_passkeys(db, str(user.id))
    return [
        PasskeyResponse(
            id=str(p.id),
            name=p.name,
            created_at=p.created_at,
            last_used_at=p.last_used_at,
            backed_up=bool(p.backed_up),
        )
        for p in passkeys
    ]


@router.delete(
    "/{user_id}/passkeys/{passkey_id}",
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(_rate_limit_admin_reset)],
)
async def admin_remove_passkey(
    user_id: UUID,
    passkey_id: UUID,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users.create", "members.manage")),
    _stepup: User = Depends(require_stepup),
    *,
    request: Request,
):
    """
    Remove one passkey from a member's account — for a lost or stolen device.

    The member keeps their other passkeys, authenticator app and recovery
    codes, and is signed out everywhere so a session opened with the lost
    device ends now. Admins remove their own passkeys from their own Security
    settings.

    **Permissions required:** members.manage or users.create
    """
    from app.models.user import Session as UserSession

    if str(user_id) == str(current_user.id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Use your own Security settings to manage your passkeys",
        )
    user = await _resolve_passkey_admin_target(user_id, current_user, db)
    await _enforce_account_reset_ceiling(current_user, user, db)

    passkey = await passkey_service.get_passkey(
        db,
        passkey_id=str(passkey_id),
        user_id=str(user.id),
        organization_id=str(current_user.organization_id),
    )
    if passkey is None:
        raise HTTPException(status_code=404, detail="Passkey not found")
    name = passkey.name
    await db.delete(passkey)
    await db.flush()
    # The lost phone could have set the PIN and shown the card's code.
    await forget_station_pin(db, str(user.id))
    if not user.mfa_enabled and not await passkey_service.list_passkeys(
        db, str(user.id)
    ):
        # Nothing left for recovery codes to back up; see the matching rule in
        # auth._drop_orphaned_recovery_codes.
        user.mfa_backup_codes = None

    sessions_result = await db.execute(
        select(UserSession).where(UserSession.user_id == str(user.id))
    )
    for session in sessions_result.scalars().all():
        await db.delete(session)

    await log_audit_event(
        db=db,
        event_type="admin_passkey_removed",
        event_category="user_management",
        severity="warning",
        event_data={
            "target_user_id": str(user.id),
            "target_username": user.username,
            "passkey_id": str(passkey_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
        **_request_origin(request),
    )
    await notify_security_event(
        db,
        user,
        subject="A passkey was removed from your account",
        message=(
            f'An administrator removed the passkey named "{name}" from your '
            "account, and you have been signed out. Your other sign-in methods "
            "still work. If you did not ask for this, contact your "
            "administrator."
        ),
        background_tasks=background_tasks,
    )
    await db.commit()
    return {"message": "Passkey removed"}


@router.post(
    "/{user_id}/unlock",
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(_rate_limit_admin_reset)],
)
async def admin_unlock_account(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
    *,
    request: Request,
):
    """
    Lift a sign-in lockout before it expires (workflow review W02-4).

    After ``MAX_LOGIN_ATTEMPTS`` failures an account is locked, and the
    sign-in screen deliberately cannot say so. The member calls an
    administrator, who sees the lock on the Members page and can lift it
    here without resetting the password. Clears the failure count with the
    lock, so the member gets the full allowance back.

    **Permissions required:** members.manage
    """
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.deleted_at.is_(None))
        .options(selectinload(User.positions))
        .with_for_update()
    )
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )

    await _enforce_account_reset_ceiling(current_user, user, db)

    locked_until = user.locked_until
    if locked_until and locked_until.tzinfo is None:
        locked_until = locked_until.replace(tzinfo=timezone.utc)
    if not locked_until or locked_until <= datetime.now(timezone.utc):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This account is not locked",
        )

    user.locked_until = None
    user.failed_login_attempts = 0

    await log_audit_event(
        db=db,
        event_type=AUDIT_EVENT_ACCOUNT_UNLOCKED,
        event_category="user_management",
        severity="info",
        event_data={
            "target_user_id": str(user_id),
            "target_username": user.username,
            "locked_until": locked_until.isoformat(),
        },
        user_id=str(current_user.id),
        username=current_user.username,
        **_request_origin(request),
    )
    await db.commit()

    return {"message": f"{user.username} can sign in again"}


@router.get("/{user_id}/deletion-impact", response_model=DeletionImpactResponse)
async def get_deletion_impact(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    Get the impact of deleting a member (how many records would be affected).

    **Authentication required**

    **Permissions required:** members.manage
    """
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
    )
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )

    org_id = str(current_user.organization_id)

    # Count training records
    tr_result = await db.execute(
        select(func.count())
        .select_from(TrainingRecordModel)
        .where(
            TrainingRecordModel.user_id == str(user_id),
            TrainingRecordModel.organization_id == org_id,
        )
    )
    training_count = tr_result.scalar() or 0

    # Count inventory the member is still holding.
    #
    # Individually-tracked gear lives in item_assignments and pool stock in
    # item_issuances; a member typically holds both, and a preview that counts
    # only one of them understates what a permanent delete destroys. Each has
    # its own "still out" column — is_active here, returned_at there — so the
    # two cannot be folded into one query.
    assignment_result = await db.execute(
        select(func.count())
        .select_from(ItemAssignment)
        .where(
            ItemAssignment.user_id == str(user_id),
            ItemAssignment.organization_id == org_id,
            ItemAssignment.is_active.is_(True),
        )
    )
    issuance_result = await db.execute(
        select(func.count())
        .select_from(ItemIssuance)
        .where(
            ItemIssuance.user_id == str(user_id),
            ItemIssuance.organization_id == org_id,
            ItemIssuance.returned_at.is_(None),
        )
    )
    inventory_count = (assignment_result.scalar() or 0) + (
        issuance_result.scalar() or 0
    )

    # Items out on a temporary checkout. A permanent delete checks them back
    # in; the preview says so rather than leaving them out of the picture.
    checkout_result = await db.execute(
        select(func.count())
        .select_from(CheckOutRecord)
        .where(
            CheckOutRecord.user_id == str(user_id),
            CheckOutRecord.organization_id == org_id,
            CheckOutRecord.is_returned.isnot(True),
        )
    )
    checked_out_count = checkout_result.scalar() or 0

    # Count uploaded documents
    doc_result = await db.execute(
        select(func.count())
        .select_from(Document)
        .where(
            Document.uploaded_by == str(user_id),
            Document.organization_id == org_id,
        )
    )
    document_count = doc_result.scalar() or 0

    # Everything a permanent delete removes outright, per table, read from
    # the models' ON DELETE CASCADE references rather than a hand-kept list.
    removed = await count_records_removed_with_member(db, str(user_id), org_id)
    total = sum(r.count for r in removed)

    return DeletionImpactResponse(
        user_id=str(user_id),
        full_name=user.full_name,
        display_name=user.display_name,
        status=(
            user.status.value
            if isinstance(user.status, UserStatus)
            else str(user.status or "unknown")
        ),
        training_records=training_count,
        inventory_items=inventory_count,
        checked_out_items=checked_out_count,
        documents=document_count,
        removed_records=[
            DeletionImpactRecord(table=r.table, label=r.label, count=r.count)
            for r in removed
        ],
        total_records=total,
    )


# users.photo_url is a TEXT column (65,535 bytes) holding the whole picture as
# a data URI, and base64 writes four characters for every three bytes.
_PHOTO_DATA_URI_PREFIX = "data:image/webp;base64,"
_MAX_STORED_PHOTO_BYTES = (65_535 - len(_PHOTO_DATA_URI_PREFIX)) // 4 * 3


async def _enforce_photo_ceiling(
    current_user: User, user: User, db: AsyncSession
) -> None:
    """The account ceiling on another member's photo (ORU2-36)."""
    await _enforce_account_reset_ceiling(
        current_user,
        user,
        db,
        action="member-photo",
        detail="You cannot change the photo of a member with privileges beyond your own.",
    )


@router.post("/{user_id}/photo", status_code=status.HTTP_200_OK)
async def upload_photo(
    user_id: UUID,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    *,
    request: Request,
):
    """
    Upload a profile photo for a member.

    Security measures:
    - MIME type validation (only jpeg, png, webp)
    - File size limit (5MB)
    - Image re-encoding to prevent polyglot attacks
    - EXIF metadata stripping
    - Resize to max 400x400, and smaller when a detailed photo needs it to
      fit the column that holds it

    Self-upload allowed; admins with `members.manage` can upload for others.

    **Authentication required**
    """
    import base64

    # Permission check
    is_self = str(current_user.id) == str(user_id)
    if not is_self:
        perm_result = await db.execute(
            select(User)
            .where(User.id == current_user.id)
            .options(selectinload(User.positions))
        )
        perm_user = perm_result.scalar_one()
        user_permissions = _collect_user_permissions(perm_user)
        if not _has_permission("members.manage", user_permissions):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You can only upload your own photo",
            )

    # File size check (5MB)
    MAX_SIZE = 5 * 1024 * 1024
    contents = await file.read()
    if len(contents) > MAX_SIZE:
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="File size must be under 5MB",
            error_code=ErrorCode.UPLD_TOO_LARGE,
        )

    # MIME type validation using file content (not just extension)
    ALLOWED_MIME_TYPES = {"image/jpeg", "image/png", "image/webp"}
    try:
        import magic

        detected_mime = magic.from_buffer(contents, mime=True)
    except ImportError:
        # Fallback: check file header bytes
        if contents[:8] == b"\x89PNG\r\n\x1a\n":
            detected_mime = "image/png"
        elif contents[:2] == b"\xff\xd8":
            detected_mime = "image/jpeg"
        elif contents[:4] == b"RIFF" and contents[8:12] == b"WEBP":
            detected_mime = "image/webp"
        else:
            detected_mime = "unknown"

    if detected_mime not in ALLOWED_MIME_TYPES:
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid file type. Allowed: JPEG, PNG, WebP. Detected: {detected_mime}",
            error_code=ErrorCode.UPLD_TYPE_NOT_ALLOWED,
        )

    # Scanned as uploaded, before re-encoding (which would otherwise be the
    # only thing standing between a crafted file and the image decoder).
    await reject_if_malicious(
        db,
        contents,
        upload_kind="member_photo",
        detected_mime=detected_mime,
        user=current_user,
    )

    # Optimize image: resize, strip EXIF, convert to WebP (smaller files)
    try:
        from app.utils.image_processing import IMAGE_SIZE_LIMITS, optimize_image_within

        clean_contents = optimize_image_within(
            contents,
            max_size=IMAGE_SIZE_LIMITS["avatar"],  # 400x400 for profile photos
            max_bytes=_MAX_STORED_PHOTO_BYTES,
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )

    # Store as base64 data URI
    photo_data_uri = (
        f"{_PHOTO_DATA_URI_PREFIX}{base64.b64encode(clean_contents).decode()}"
    )

    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.deleted_at.is_(None))
        .options(selectinload(User.positions))
    )
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User not found"
        )
    if not is_self:
        await _enforce_photo_ceiling(current_user, user, db)

    user.photo_url = photo_data_uri
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="user_photo_updated",
        event_category="user_management",
        severity="info",
        event_data={
            "target_user_id": str(user_id),
            "is_self_update": is_self,
        },
        user_id=str(current_user.id),
        username=current_user.username,
        **_request_origin(request),
    )

    return {"message": "Photo uploaded successfully", "photo_url": photo_data_uri}


@router.delete("/{user_id}/photo", status_code=status.HTTP_200_OK)
async def delete_photo(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    *,
    request: Request,
):
    """
    Remove a member's profile photo.

    Self-removal allowed; admins with `members.manage` can remove for others.

    **Authentication required**
    """
    is_self = str(current_user.id) == str(user_id)
    if not is_self:
        perm_result = await db.execute(
            select(User)
            .where(User.id == current_user.id)
            .options(selectinload(User.positions))
        )
        perm_user = perm_result.scalar_one()
        user_permissions = _collect_user_permissions(perm_user)
        if not _has_permission("members.manage", user_permissions):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You can only remove your own photo",
            )

    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.deleted_at.is_(None))
        .options(selectinload(User.positions))
    )
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User not found"
        )
    if not is_self:
        await _enforce_photo_ceiling(current_user, user, db)

    user.photo_url = None
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="user_photo_removed",
        event_category="user_management",
        severity="info",
        event_data={
            "target_user_id": str(user_id),
            "is_self_update": is_self,
        },
        user_id=str(current_user.id),
        username=current_user.username,
        **_request_origin(request),
    )

    return {"message": "Photo removed successfully"}


def _stored_name_in_words(name: object) -> str:
    """A stored field name or status as the officer reads it (W11-11).

    The history is read by people: "membership_number" and "dropped_voluntary"
    are how the rows store them, not what the screen should say.
    """
    return str(name).replace("_", " ")


# Human-readable descriptions for audit event types
_AUDIT_EVENT_DESCRIPTIONS = {
    "user_created": "Member account created",
    "user_deleted": "Member account deactivated (soft delete)",
    "user_hard_deleted": "Member account permanently deleted",
    "user_profile_updated": "Member profile updated",
    "user_updated": "Member contact information updated",
    "user_role_assigned": "Member role assignment changed",
    "user_role_removed": "Role removed from member",
    "user_viewed": "Member profile viewed",
    "admin_password_reset": "Password reset by administrator",
    "user_photo_updated": "Profile photo updated",
    "user_photo_removed": "Profile photo removed",
    "member_status_changed": "Member status changed",
    "membership_type_changed": "Membership type changed",
    "membership_tier_auto_advanced": "Advanced to the next membership tier",
    "membership_tier_confirmed": "Membership tier confirmed",
    "membership_tier_deferred": "Membership tier set aside for now",
    "membership_tier_deferral_ended": "Membership tier back on the waiting list",
    "member_archived": "Member archived",
    "member_reactivated": "Member reactivated",
    "leave_of_absence_created": "Leave of absence created",
    "leave_of_absence_updated": "Leave of absence updated",
    "leave_of_absence_deleted": "Leave of absence deactivated",
    "admin_mfa_reset": "Two-factor authentication reset by administrator",
    "admin_provider_link_reset": "Provider sign-in reset by administrator",
    "compliance_exemption_changed": "Compliance exemption changed",
    "member_drop_undone": "Drop undone",
    "member_auto_archived": (
        "Member archived automatically after returning all property"
    ),
    "member_status_reason_updated": "Status reason updated",
    "admin_passkey_removed": "Passkey removed by administrator",
    "member_supervisor_set": "Supervisor assigned",
    "member_supervisor_ended": "Supervisor assignment ended",
    "member_past_position_added": "Earlier position added",
    "member_past_position_updated": "Earlier position corrected",
    "member_past_position_removed": "Earlier position removed",
    "member_service_history_updated": "Service history updated",
}

# The audit page's Event Type dropdown speaks a coarser vocabulary than the
# stored event types — one entry covers several. Selecting "Profile Updates"
# sent "profile_update", which was compared for equality against the stored
# "user_profile_updated" and matched nothing, so every option except "All
# Events" emptied the page and told the reader to clear the filter.
_AUDIT_EVENT_FILTERS: dict[str, list[str]] = {
    "profile_update": [
        "user_profile_updated",
        "user_updated",
        "user_photo_updated",
        "user_photo_removed",
    ],
    "status_change": [
        "member_status_changed",
        "member_status_reason_updated",
        "member_drop_undone",
        "member_archived",
        "member_auto_archived",
        "member_reactivated",
        "leave_of_absence_created",
        "leave_of_absence_updated",
        "leave_of_absence_deleted",
    ],
    "role_change": ["user_role_assigned", "user_role_removed"],
    "password_reset": ["admin_password_reset"],
    "membership_change": [
        "membership_type_changed",
        "membership_tier_auto_advanced",
        "membership_tier_confirmed",
        "membership_tier_deferred",
        "membership_tier_deferral_ended",
    ],
}


@router.get("/{user_id}/audit-history", response_model=list[MemberAuditLogEntry])
async def get_member_audit_history(
    user_id: UUID,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=100),
    event_type: str | None = Query(None, description="Filter by event type"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    Get audit history for a specific member.

    Returns a chronological log of changes to the member's record including
    who made each change, what was changed, and when.

    **Authentication required**

    **Permissions required:** members.manage
    """
    # Verify the target user exists in the same org
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
    )
    member = result.scalar_one_or_none()
    if not member:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User not found"
        )
    # Rows written before the erasure still hold the member's old username,
    # email and addresses. The rows and their hash chain stay as written; what
    # is read back carries none of it (ORU2-35).
    redact = member.anonymized_at is not None

    # Relevant event types for member history
    member_event_types = list(_AUDIT_EVENT_DESCRIPTIONS.keys())

    # Query audit logs where this user is the target (in event_data)
    # We search for the user_id appearing in the JSON event_data
    user_id_str = str(user_id)
    query = (
        select(AuditLog)
        # Org filter (closes the deferred orgs-roles-users audit item):
        # without it, matching event_data ids could surface another org's
        # rows. Legacy rows were backfilled from user_id.
        .where(AuditLog.organization_id == str(current_user.organization_id))
        .where(AuditLog.event_type.in_(member_event_types))
        .where(AuditLog.event_category == "user_management")
        .where(
            or_(
                # User was the target of the action
                AuditLog.event_data["target_user_id"].as_string() == user_id_str,
                AuditLog.event_data["new_user_id"].as_string() == user_id_str,
                AuditLog.event_data["updated_user_id"].as_string() == user_id_str,
                AuditLog.event_data["deleted_user_id"].as_string() == user_id_str,
                AuditLog.event_data["viewed_user_id"].as_string() == user_id_str,
                # User performed a self-inherent action (no separate target
                # recorded at all — e.g. updating their own profile). This
                # must NOT fire whenever the user merely acted as the actor:
                # an event with one of the target keys above pointing at
                # someone else is already correctly included or excluded by
                # those clauses on its own merits, and including it here too
                # would leak that other member's event_data into this
                # member's history under their name.
                and_(
                    AuditLog.user_id == user_id_str,
                    AuditLog.event_data["target_user_id"].as_string().is_(None),
                    AuditLog.event_data["new_user_id"].as_string().is_(None),
                    AuditLog.event_data["updated_user_id"].as_string().is_(None),
                    AuditLog.event_data["deleted_user_id"].as_string().is_(None),
                    AuditLog.event_data["viewed_user_id"].as_string().is_(None),
                ),
            )
        )
        .order_by(AuditLog.timestamp.desc())
    )

    if event_type:
        # An unrecognised value falls through to an exact match, so a caller
        # naming a stored type directly still works.
        query = query.where(
            AuditLog.event_type.in_(_AUDIT_EVENT_FILTERS.get(event_type, [event_type]))
        )

    # Paginate
    offset = (page - 1) * page_size
    query = query.offset(offset).limit(page_size)

    logs_result = await db.execute(query)
    logs = logs_result.scalars().all()

    # Convert to response format
    entries = []
    for log in logs:
        description = _AUDIT_EVENT_DESCRIPTIONS.get(log.event_type, log.event_type)

        # Enhance description with details from event_data
        data = log.event_data or {}
        if log.event_type == "user_profile_updated":
            fields = data.get("fields_updated", [])
            if fields:
                description += ": " + ", ".join(
                    _stored_name_in_words(f) for f in fields
                )
        elif log.event_type == "user_role_assigned":
            action = data.get("action", "")
            role_name = data.get("role_name", "")
            if action == "role_added" and role_name:
                description = f"Role added: {role_name}"
            elif action == "role_removed" and role_name:
                description = f"Role removed: {role_name}"
            elif action == "roles_replaced":
                added = data.get("roles_added")
                removed = data.get("roles_removed")
                if added is None and removed is None:
                    # Written before W11-13: only the resulting ids were kept.
                    description = "All roles replaced"
                else:
                    parts = []
                    if added:
                        parts.append(f"added {', '.join(added)}")
                    if removed:
                        parts.append(f"removed {', '.join(removed)}")
                    description = (
                        f"Positions changed: {'; '.join(parts)}"
                        if parts
                        else "Positions saved with no change"
                    )
        elif log.event_type == "user_role_removed":
            if data.get("role_name"):
                description = f"Role removed: {data['role_name']}"
        elif log.event_type.startswith("member_past_position_"):
            # A correction holds the entry before and after it.
            position = (data.get("to") or data).get("position")
            if position:
                description += f": {position}"
        elif log.event_type == "member_drop_undone":
            undone = data.get("undone_status")
            restored = data.get("restored_status")
            if undone and restored:
                description += (
                    f": {_stored_name_in_words(undone).capitalize()} → "
                    f"{_stored_name_in_words(restored).capitalize()}"
                )
        elif log.event_type == "member_status_changed":
            prev = data.get("previous_status", "")
            new = data.get("new_status", "")
            if prev and new:
                description = (
                    "Status changed: "
                    f"{_stored_name_in_words(prev).capitalize()} → "
                    f"{_stored_name_in_words(new).capitalize()}"
                )

        entries.append(
            MemberAuditLogEntry(
                id=log.id,
                timestamp=log.timestamp,
                event_type=log.event_type,
                severity=(
                    log.severity.value
                    if hasattr(log.severity, "value")
                    else str(log.severity)
                ),
                description=description,
                changed_by_username=(
                    None if redact and str(log.user_id) == user_id_str else log.username
                ),
                changed_by_user_id=log.user_id,
                event_data={} if redact else data,
            )
        )

    return entries


@router.get("/me/data-export")
async def export_my_data(
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Download everything the system stores about the calling member
    (data portability / subject access). Self-scoped by construction —
    there is no way to export another member's data through this route.

    Rate limited hard: assembling the export touches every module's tables.
    """
    await check_rate_limit(
        request, max_requests=3, window_seconds=3600, scope="data_export"
    )

    from app.services.data_export_service import DataExportService

    export = await DataExportService(db).export_user_data(current_user)

    await log_audit_event(
        db=db,
        event_type="user_data_export",
        event_category="security",
        severity="info",
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
        event_data={"sections": len(export)},
        **_request_origin(request),
    )
    await db.commit()

    filename = "logbook-personal-data-export.json"
    return JSONResponse(
        content=export,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/{user_id}/anonymize", status_code=status.HTTP_200_OK)
async def anonymize_member(
    user_id: str,
    request: Request,
    current_user: User = Depends(require_permission("members.manage")),
    db: AsyncSession = Depends(get_db),
    _stepup: User = Depends(require_stepup),
):
    """
    Irreversibly scrub a departed member's PII while retaining their
    operational history (training, attendance, property custody) linked to
    an anonymized shell record. Refused for active members and for self.

    See member_anonymization_service for exactly what is scrubbed, kept,
    and why audit logs / election records are never rewritten.
    """
    if str(current_user.id) == str(user_id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot anonymize your own account",
        )

    from app.services.member_anonymization_service import MemberAnonymizationService

    service = MemberAnonymizationService(db)
    user = await service.get_user_for_anonymization(
        user_id, str(current_user.organization_id)
    )
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User not found"
        )

    # The same ceiling delete, archive and status change apply. A departed
    # member keeps their positions, and anonymisation cannot be undone, so a
    # manager below a former chief's privileges must not be able to erase
    # that account when they could not delete it.
    await _enforce_account_reset_ceiling(
        current_user,
        user,
        db,
        action="member-anonymize",
        detail="You cannot anonymize a member with privileges beyond your own.",
    )

    try:
        summary = await service.anonymize_member(user)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    # Deliberately no name/email in the event payload: audit rows are
    # immutable, so identity written here would survive the anonymization.
    await log_audit_event(
        db=db,
        event_type="user_anonymized",
        event_category="security",
        severity="warning",
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
        event_data={
            "anonymized_user_id": str(user_id),
            # Counts only: a path or filename here would outlive the erasure.
            "self_report_files_deleted": summary["self_report_files_deleted"],
            "self_report_files_not_deleted": summary["self_report_files_not_deleted"],
            "self_report_files_shared_kept": summary["self_report_files_shared_kept"],
            "training_record_files_deleted": summary["training_record_files_deleted"],
            "training_record_files_not_deleted": summary[
                "training_record_files_not_deleted"
            ],
            "training_record_files_shared_kept": summary[
                "training_record_files_shared_kept"
            ],
            # LIFE-11 (owner decision 2026-11-23): letters redacted, the
            # personal Member Files folder deleted.
            "separation_letters_redacted": summary["separation_letters_redacted"],
            "personal_folders_deleted": summary["personal_folders_deleted"],
            "personal_documents_deleted": summary["personal_documents_deleted"],
            "personal_document_files_queued": summary["personal_document_files_queued"],
            "instructor_templates_scrubbed": summary["instructor_templates_scrubbed"],
            "instructor_sessions_scrubbed": summary["instructor_sessions_scrubbed"],
            "instructor_records_scrubbed": summary["instructor_records_scrubbed"],
            "notifications_scrubbed": summary["notifications_scrubbed"],
            "notifications_deleted": summary["notifications_deleted"],
            # Files whose rows went but which would not delete, queued for
            # the hourly pending_file_deletions sweep.
            "attendance_waiver_files_queued": summary["attendance_waiver_files_queued"],
            "applicant_files_queued": summary["applicant_files_queued"],
        },
        **_request_origin(request),
    )
    await db.commit()

    # The personal documents' files, queued in the transaction just
    # committed. Never raises; what it cannot remove stays queued for the
    # hourly sweep, which keeps any file another row still names.
    pending_ids = service.queued_file_deletion_ids
    if pending_ids:
        removal = await process_pending_file_deletions(
            db, str(current_user.organization_id), pending_ids
        )
        await log_audit_event(
            db=db,
            event_type="pending_file_deletions_completed",
            event_category="security",
            severity="info",
            user_id=str(current_user.id),
            organization_id=str(current_user.organization_id),
            event_data={
                "files_deleted": removal.deleted,
                "files_shared_kept": removal.shared_kept,
                "files_still_pending": removal.not_deleted,
                "trigger": "member_anonymization",
                "anonymized_user_id": str(user_id),
            },
            **_request_origin(request),
        )
        await db.commit()
    return summary


@router.get("/me/consents")
async def get_my_consents(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    The calling member's optional-processing consents (photo use, public
    roster listing, SMS notifications). granted=null means never asked —
    consumers treat that exactly like a refusal.
    """
    from app.services.consent_service import ConsentService

    return await ConsentService(db).list_for_user(current_user)


# Self-scoped by construction, like the consent routes: there is no user id in
# the path, so there is nothing for one member to point at another with, and
# deliberately no admin write counterpart — what a member shares of their own
# contact details is their decision. Any future ``/{user_id}/profile-visibility``
# route must be declared *below* these two: FastAPI matches in declaration
# order and parses ``user_id: UUID`` only after choosing the route, so a
# by-id route declared above would capture ``me`` and answer 422.
def _holds_officer_permissions(user: User) -> bool:
    """Whether *user* holds any management grant, which is what makes them a
    possible recipient of the officer duty emails. Deliberately broad: showing
    an officer a toggle for an email their role never produces costs a line
    on a settings screen, while hiding one they do receive leaves them no
    way to turn it off. A medical screening viewer counts too: they receive
    the medical clearance digest, filed under scheduling duties, whatever
    else they hold."""
    permissions = _collect_user_permissions(user)
    return _has_permission("medical_screening.view", permissions) or any(
        permission == "*" or permission.endswith((".manage", ".*"))
        for permission in permissions
    )


@router.get("/me/email-choices", response_model=MemberEmailChoicesResponse)
async def get_my_email_choices(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    The optional emails the calling member can turn off, with their current
    setting for each. Officer duty emails are listed only to members who
    hold a management permission. An optional email the department has made
    required is listed under always_sent instead: the member receives it
    whatever they chose, so offering the switch would mislead them.
    """
    organization = await db.get(Organization, str(current_user.organization_id))
    department_required = department_required_kinds(organization)
    prefs = current_user.notification_preferences or {}
    show_officer = _holds_officer_permissions(current_user)
    return MemberEmailChoicesResponse(
        email_notifications=prefs.get("email_notifications", True) is not False,
        choices=[
            MemberEmailChoice(
                key=kind.value,
                label=policy.label,
                audience=policy.audience.value,
                includes=list(policy.includes),
                enabled=member_choice(prefs, kind),
            )
            for kind, policy in EMAIL_POLICIES.items()
            if not is_required(kind, department_required)
            and (show_officer or policy.audience is not EmailAudience.OFFICERS)
        ],
        always_sent=[
            policy.label
            for kind, policy in EMAIL_POLICIES.items()
            if is_required(kind, department_required)
            and (show_officer or policy.audience is not EmailAudience.OFFICERS)
        ],
    )


@router.get("/me/profile-visibility", response_model=ProfileVisibility)
async def get_my_profile_visibility(
    current_user: User = Depends(get_current_user),
):
    """
    Which of the calling member's own contact details other members may see,
    defaults applied — a member who has never chosen gets the defaults, not an
    empty object.
    """
    return resolve_profile_visibility(current_user)


@router.put("/me/profile-visibility", response_model=ProfileVisibility)
async def set_my_profile_visibility(
    body: ProfileVisibility,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Replace the calling member's profile-visibility choice as a whole. Every
    key is required (see ``ProfileVisibility``), so a save can never leave one
    field's standing ambiguous. Recorded in the audit log with the previous
    and new values, so the ledger answers "when did this member stop hiding
    their phone" as it does for consents.
    """
    previous = resolve_profile_visibility(current_user).model_dump()
    current = body.model_dump()
    # Whole-object reassignment, never a nested mutation: a fresh dict is what
    # makes SQLAlchemy see the change on a plain JSON column (pitfall #12).
    current_user.profile_visibility = current

    await log_audit_event(
        db=db,
        event_type="profile_visibility_updated",
        event_category="security",
        severity="info",
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
        event_data={"previous": previous, "current": current},
        **_request_origin(request),
    )
    await db.commit()

    return body


@router.get("/me/event-needs", response_model=EventNeeds)
async def get_my_event_needs(
    current_user: User = Depends(get_current_user),
):
    """
    The calling member's saved dietary restrictions and accessibility needs,
    which an RSVP form starts filled with. Self-scoped: there is no user id
    to read anyone else's. Under ``/users`` so the client never caches it
    (an accessibility need can be medical).
    """
    return EventNeeds(
        dietary_restrictions=current_user.event_dietary_restrictions,
        accessibility_needs=current_user.event_accessibility_needs,
    )


@router.put("/me/event-needs", response_model=EventNeeds)
async def set_my_event_needs(
    body: EventNeeds,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Replace the calling member's saved needs; a blank clears one, and their
    RSVPs to events not yet over are brought into line. Self-scoped by
    construction. Not audited: the member is editing their own note of what
    they need, which grants nothing and is read only by them and, through an
    RSVP they choose to send, the event's organizers.
    """
    current_user.event_dietary_restrictions = (
        body.dietary_restrictions or ""
    ).strip() or None
    current_user.event_accessibility_needs = (
        body.accessibility_needs or ""
    ).strip() or None
    # The hosts of events the member has already answered read the RSVP's
    # copy, so it follows the profile (owner decision 2026-12-05).
    await EventService(db).apply_saved_needs_to_upcoming_rsvps(current_user)
    await db.commit()
    return EventNeeds(
        dietary_restrictions=current_user.event_dietary_restrictions,
        accessibility_needs=current_user.event_accessibility_needs,
    )


@router.get("/me/bottom-navigation", response_model=BottomNavigationPreference)
async def get_my_bottom_navigation(
    current_user: User = Depends(get_current_user),
):
    """
    The calling member's chosen phone bottom-bar tabs, or ``null`` slots when
    they have not chosen and the bar uses its role-based defaults. The same
    value is served on ``/auth/me`` so the bar needs no request of its own.
    """
    return BottomNavigationPreference(
        slots=normalize_bottom_nav_slots(current_user.bottom_nav_slots)
    )


@router.put("/me/bottom-navigation", response_model=BottomNavigationPreference)
async def set_my_bottom_navigation(
    body: BottomNavigationPreference,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Replace the calling member's bottom-bar tabs, or clear them with
    ``null``. Self-scoped by construction: there is no user id to point at
    somebody else's bar. Not audited — it decides only which shortcuts the
    member's own phone shows, and grants nothing.
    """
    # A fresh list on every write, never an in-place mutation, so SQLAlchemy
    # sees the change on a plain JSON column (pitfall #12).
    current_user.bottom_nav_slots = list(body.slots) if body.slots else None
    await db.commit()
    return body


@router.get("/consents/photo-use")
async def get_photo_use_roster(
    include_inactive: bool = Query(
        False, description="Include members who are not currently active"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        # NOT users.view. That reads as a narrow grant and is not one: 25 of
        # the 30 default positions carry it, the EMS Supply Officer and
        # Apparatus Officer among them. Gating a whole-department list of who
        # agreed to be photographed on it would have made this endpoint a
        # *weaker* gate than the per-member ``/{user_id}/consents`` beside it
        # (users.edit or members.manage) while returning strictly more.
        #
        # users.view_consents exists because the Historian and Community Outreach Manager
        # positions have a real claim on this page — a historian curates the
        # photo archive — and share nothing with each other but broad grants
        # (users.view, members.view, events.view). Widening to any of those
        # would have reopened exactly what the paragraph above closed, so the
        # grant they needed had to be one that means only this.
        require_permission(
            "users.view_consents",
            "notifications.manage",
            "members.manage",
            "users.edit",
        )
    ),
):
    """
    Every member's photo-use standing, for the PIO / communications officer
    choosing images for a newsletter, social post, or press release.

    The consent is collected in User Settings and was, until this endpoint,
    only readable one member at a time — which is not a workable check for
    somebody selecting from a folder of incident photos. Read-only: a
    member's consent is theirs to set, so there is no admin write counterpart
    here, for the same reason ``/{user_id}/consents`` has none.

    Deliberately carries **no contact fields**. The member directory gates
    email behind the organization's contact-visibility setting; rather than
    reimplement that here (and drift from it), this returns only what
    identifies a member on a photo call sheet — name, rank, station, and
    membership number.

    **Permissions required:** users.view_consents, notifications.manage,
    members.manage, or users.edit
    """
    from app.models.consent import ConsentType
    from app.services.consent_service import ConsentService

    return await ConsentService(db).roster(
        organization_id=str(current_user.organization_id),
        consent_type=ConsentType.PHOTO_USE,
        include_inactive=include_inactive,
    )


@router.get("/{user_id}/consents")
async def get_user_consents(
    user_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Read another member's consents, for staff editing that member's contact
    and notification settings.

    **Read-only by design, and there is deliberately no admin write
    counterpart.** SMS consent is a TCPA record of what the *member* agreed
    to; an officer ticking a box on their behalf would not be consent. Staff
    need to see it because the notification preferences they can edit are
    meaningless without it — the SMS preference cannot switch texts on for a
    member who never consented, only off for one who did.
    """
    if str(current_user.id) != str(user_id):
        user_perms = _collect_user_permissions(current_user)
        if not _has_permission("users.edit", user_perms) and not _has_permission(
            "members.manage", user_perms
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to view this member's consents",
            )

    # Org-scoped: a permission is held within the caller's own organization and
    # says nothing about a member of another one (CLAUDE.md pitfall 14b).
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.deleted_at.is_(None))
    )
    member = result.scalar_one_or_none()
    if not member:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User not found"
        )

    from app.services.consent_service import ConsentService

    return await ConsentService(db).list_for_user(member)


@router.put("/me/consents/{consent_type}")
async def set_my_consent(
    consent_type: str,
    request: Request,
    granted: bool = Query(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Record the calling member's consent choice. Self-scoped by construction;
    every change is written to the tamper-evident audit log, which serves
    as the immutable consent ledger.
    """
    from app.models.consent import ConsentType
    from app.services.consent_service import ConsentService

    try:
        parsed_type = ConsentType(consent_type)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unknown consent type: {consent_type}",
        )

    row = await ConsentService(db).set_consent(current_user, parsed_type, granted)

    await log_audit_event(
        db=db,
        event_type="consent_updated",
        event_category="security",
        severity="info",
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
        event_data={"consent_type": parsed_type.value, "granted": granted},
        **_request_origin(request),
    )
    await db.commit()

    return {
        "consent_type": (
            row.consent_type.value
            if hasattr(row.consent_type, "value")
            else row.consent_type
        ),
        "granted": row.granted,
    }
