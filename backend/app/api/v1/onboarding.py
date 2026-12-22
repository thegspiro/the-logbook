"""
Onboarding API Endpoints

Handles first-time system setup and configuration.
"""

import asyncio
import copy
import json
import re
import secrets
from datetime import datetime, timedelta, timezone
from functools import partial
from typing import Annotated, Any, Iterable, NamedTuple, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from loguru import logger
from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    ValidationInfo,
    field_validator,
)
from sqlalchemy import delete, select
from sqlalchemy.exc import OperationalError, ProgrammingError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import get_optional_current_user
from app.api.v1.email_test_helper import (
    UNIFORM_SMTP_UNREACHABLE_MESSAGE,
    test_cloudflare_email,
    test_gmail_connection,
    test_microsoft_connection,
    test_smtp_connection_uniform,
)
from app.core.constants import ROLE_IT_MANAGER, ROLE_MEMBER
from app.core.database import get_db
from app.core.error_codes import CodedHTTPException, ErrorCode
from app.core.permissions import (
    DEFAULT_ROLES,
    module_checkbox_grants,
    module_checkbox_is_held,
    module_for_permission,
    position_kind_for,
)
from app.core.security_middleware import check_rate_limit, get_client_ip
from app.core.utils import list_within_detail_limit, safe_error_detail
from app.models.facilities import Facility
from app.models.onboarding import (
    OnboardingSessionModel,
    OnboardingStatus,
)
from app.models.training import BasicApparatus
from app.models.user import User, UserStatus
from app.schemas.organization import OrganizationSetupCreate, OrganizationSetupResponse
from app.schemas.system_notices import KeyCustodyConfirm, KeyCustodyStatus
from app.services import key_custody_service, s3_storage
from app.services.auth_service import AuthService
from app.services.onboarding import (
    ONBOARDING_ACCEPTED_MODULE_IDS,
    ONBOARDING_POSITION_EDITOR_MODULE_IDS,
    OnboardingService,
    modules_from_setup_answers,
    onboarding_apparatus_columns,
    onboarding_station_columns,
)
from app.services.upload_scanning import scan_and_validate_logo
from app.utils.constant_time import text_equals
from app.utils.email_providers import (
    MICROSOFT_AUTH_METHODS,
    invalid_for_enabled,
    missing_for_enabled,
    required_field_message,
)
from app.utils.onboarding_security import find_system_owner

router = APIRouter(prefix="/onboarding", tags=["onboarding"])


# ============================================
# Rate limiting
# ============================================
#
# Each onboarding route that used bare Depends(check_rate_limit) shared one
# "auth" counter with every other bare use of check_rate_limit in the app
# (see check_rate_limit's own docstring on why: without scope, unrelated
# operations exhaust each other's budget). A department retrying /test/email
# a few times while fixing an SMTP typo, or /reset after a validation error,
# could lock its IP out of /system-owner or /reset for 30 minutes with no
# other way to complete or restart bootstrap — a self-inflicted DoS on the
# one path that provisions the whole instance. One wrapper per route, same
# defaults as check_rate_limit, isolated scope — matches the pattern already
# used for admin password resets (users.py's _rate_limit_admin_reset).


async def _rate_limit_onboarding_status(request: Request) -> None:
    # ONB-30-1 addendum, Codex-caught: this is a cheap, read-only routing
    # check the frontend calls on every LoginPage/OnboardingCheck mount (and
    # twice under React StrictMode in dev) — the 5-per-60s/30-minute-lockout
    # auth defaults would 429 (or, on the Redis-down fallback, lock out) a
    # legitimate user after a handful of page loads or tab switches. It gates
    # no sensitive action and, once onboarding is complete, returns a fixed
    # non-sensitive response, so a much looser budget and a short lockout are
    # enough to still blunt scripted hammering.
    await check_rate_limit(
        request,
        max_requests=60,
        window_seconds=60,
        lockout_seconds=60,
        scope="onboarding_status",
    )


async def _rate_limit_onboarding_start(request: Request) -> None:
    await check_rate_limit(request, scope="onboarding_start")


async def _rate_limit_onboarding_system_info(request: Request) -> None:
    await check_rate_limit(request, scope="onboarding_system_info")


async def _rate_limit_onboarding_security_check(request: Request) -> None:
    await check_rate_limit(request, scope="onboarding_security_check")


async def _rate_limit_onboarding_database_check(request: Request) -> None:
    await check_rate_limit(request, scope="onboarding_database_check")


async def _rate_limit_onboarding_system_owner(request: Request) -> None:
    await check_rate_limit(request, scope="onboarding_system_owner")


async def _rate_limit_onboarding_test_email(request: Request) -> None:
    await check_rate_limit(request, scope="onboarding_test_email")


async def _rate_limit_onboarding_reset(request: Request) -> None:
    await check_rate_limit(request, scope="onboarding_reset")


def _parse_smtp_port(value: Any) -> int:
    """Return a usable port, or raise ValueError for a malformed one.

    The onboarding config is a free dict, so the port arrives as whatever the
    client sent. A missing or blank value is the submission default; a value
    that is not an integer in 1-65535 is a client error that must surface as
    a 400, not as an unhandled int() inside the request.
    """
    if value is None or value == "":
        return 587
    if isinstance(value, bool):
        raise ValueError("SMTP port must be a number between 1 and 65535")
    try:
        port = int(value)
    except (TypeError, ValueError):
        raise ValueError("SMTP port must be a number between 1 and 65535") from None
    if not 1 <= port <= 65535:
        raise ValueError("SMTP port must be a number between 1 and 65535")
    return port


def _incomplete_session_email(session_data: Optional[dict]) -> Optional[str]:
    """Why the email configuration saved in this session cannot send, or None.

    A session persisted by an earlier release may hold only the OAuth fields
    that release collected; the mapping drops them and the section would
    complete as disabled without a word. Checked before completion writes
    anything, so the admin is sent back to the email step instead. A session
    with no email data, or one that chose "Other / Skip", is fine.
    """

    from app.core.security import decrypt_data

    email_data = (session_data or {}).get("email")
    if not email_data or not email_data.get("config_encrypted"):
        return None
    try:
        raw_config = json.loads(decrypt_data(email_data["config_encrypted"]))
    except Exception:
        return (
            "The saved email configuration could not be read. Return to the "
            "email step and enter it again."
        )
    platform = email_data.get("platform", "other")
    try:
        mapped = _email_settings_from_onboarding(platform, raw_config)
    except ValueError as e:
        return f"{e}. Return to the email step and correct it."
    missing = missing_for_enabled(mapped)
    if missing:
        return (
            f"{required_field_message(platform, missing)} Return to the email "
            "step and save it again, or choose Other to configure email later."
        )
    invalid = invalid_for_enabled(mapped)
    if invalid:
        return f"{invalid} Return to the email step and correct it."
    return None


def _validated_microsoft_auth_method(value: Any) -> Optional[str]:
    """The submitted Microsoft auth method, or None when absent.

    Refused rather than stored verbatim: every reader treats an unrecognized
    method as App Password, so an unsupported value paired with an App
    Password would pass the enabled check and persist — and the settings
    schema, which every read rebuilds stored rows through, rejects it. The
    organization would be locked out of the screen that could fix it, which
    is the trap normalize_stored_platform exists to undo for platform.
    """
    if value is None or value == "":
        return None
    if not isinstance(value, str) or value not in MICROSOFT_AUTH_METHODS:
        raise ValueError(
            "Microsoft 365 authentication method must be one of: "
            f"{', '.join(MICROSOFT_AUTH_METHODS)}"
        )
    return value


def _email_settings_from_onboarding(platform: str, raw_config: dict) -> dict:
    """Map the onboarding form's camelCase config to the org settings shape.

    Shared by the session save (which validates the result) and completion
    (which persists it), so the two cannot drift. "Other / Skip" records a
    deliberate configure-later choice with an empty config — it must persist
    as disabled, or EmailService prefers this hollow org record (enabled, no
    host, no from address) over the working global SMTP settings and sending
    breaks until someone finds the empty config in settings.
    """
    email_settings = {
        "enabled": platform != "other" and bool(raw_config),
        "platform": platform,
        "smtp_host": raw_config.get("smtpHost"),
        "smtp_port": _parse_smtp_port(raw_config.get("smtpPort")),
        "smtp_user": raw_config.get("smtpUsername"),
        "smtp_password": raw_config.get("smtpPassword"),
        "smtp_encryption": raw_config.get("smtpEncryption", "tls"),
        "from_email": raw_config.get("fromEmail"),
        "from_name": raw_config.get("fromName"),
        # use_tls is not stored: EmailServiceSettings derives it from the
        # effective encryption, so computing it here too would be a second
        # definition of one value.
        "google_app_password": raw_config.get("googleAppPassword"),
        "microsoft_app_password": raw_config.get("microsoftAppPassword"),
        "microsoft_auth_method": _validated_microsoft_auth_method(
            raw_config.get("microsoftAuthMethod")
        ),
        "microsoft_tenant_id": raw_config.get("microsoftTenantId"),
        "microsoft_client_id": raw_config.get("microsoftClientId"),
        "microsoft_client_secret": raw_config.get("microsoftClientSecret"),
        "cloudflare_account_id": raw_config.get("cloudflareAccountId"),
        "cloudflare_api_token": raw_config.get("cloudflareApiToken"),
    }
    # Remove None values so only configured fields are stored
    return {k: v for k, v in email_settings.items() if v is not None}


# ============================================
# Request/Response Models
# ============================================


class OnboardingStatusResponse(BaseModel):
    """Response model for onboarding status"""

    needs_onboarding: bool
    is_completed: bool
    current_step: int
    total_steps: int
    steps_completed: dict
    organization_name: str | None

    model_config = ConfigDict(from_attributes=True)


class SecurityCheckResponse(BaseModel):
    """Response for security configuration check"""

    passed: bool
    issues: list[dict]
    warnings: list[dict]
    total_issues: int
    total_warnings: int


class SystemOwnerCreate(BaseModel):
    """Request model for creating the System Owner (IT Manager) user"""

    username: str = Field(..., min_length=3, max_length=100)
    email: EmailStr
    password: str = Field(..., min_length=12)
    password_confirm: str = Field(..., min_length=12)
    first_name: str = Field(..., min_length=1, max_length=100)
    last_name: str = Field(..., min_length=1, max_length=100)
    membership_number: str | None = Field(None, max_length=50)

    @field_validator("password_confirm")
    @classmethod
    def passwords_match(cls, v: str, info: ValidationInfo) -> str:
        if "password" in info.data and v != info.data["password"]:
            raise ValueError("Passwords do not match")
        return v

    @field_validator("username")
    @classmethod
    def validate_username(cls, v: str) -> str:
        if not re.match(r"^[a-zA-Z0-9_-]+$", v):
            raise ValueError(
                "Username can only contain letters, numbers, hyphens, and underscores"
            )
        return v


class UserResponse(BaseModel):
    """Response model for user"""

    id: str
    username: str
    email: str
    first_name: str
    last_name: str
    membership_number: str | None
    status: str

    model_config = ConfigDict(from_attributes=True)


class SystemOwnerResponse(BaseModel):
    """Response model for System Owner creation.

    Auth tokens are set exclusively as httpOnly cookies by _set_auth_cookies().
    The ``authenticated`` flag tells the frontend to set ``has_session`` so that
    loadUser() attempts cookie-based auth on the next request.
    """

    id: str
    username: str
    email: str
    first_name: str
    last_name: str
    membership_number: str | None
    status: str
    authenticated: bool = True

    model_config = ConfigDict(from_attributes=True)


class ModulesConfig(BaseModel):
    """Request model for module configuration"""

    enabled_modules: list[str] = Field(default_factory=list)


class NotificationsConfig(BaseModel):
    """Request model for notifications configuration"""

    email_enabled: bool = False
    smtp_host: str | None = None
    smtp_port: int | None = Field(None, ge=1, le=65535)
    smtp_user: str | None = None
    smtp_from_email: EmailStr | None = None

    sms_enabled: bool = False
    twilio_account_sid: str | None = None
    twilio_phone_number: str | None = None


class CompleteOnboardingRequest(BaseModel):
    """Request model for completing onboarding"""

    notes: str | None = Field(None, max_length=2000)


class SystemInfoResponse(BaseModel):
    """Response model for system information"""

    app_name: str
    version: str
    environment: str
    database: dict
    security: dict
    features: dict


class DatabaseCheckResponse(BaseModel):
    """Response model for database connectivity check"""

    connected: bool
    database: str
    host: str
    port: int
    server_time: str | None = None
    organizations_count: int | None = None
    error: str | None = None


# The free-form config dicts below are stored, encrypted, in the onboarding
# session's JSON ``data`` column by a caller who holds nothing but a session
# cookie. The global request ceiling (MAX_REQUEST_BODY_SIZE, 60 MB) is the only
# other bound, so without this cap one request could park tens of megabytes in
# the session row and spend CPU encrypting it. The largest honest value is a
# Google service-account key at about 2.5 KB.
ONBOARDING_CONFIG_MAX_BYTES = 64 * 1024


def _bounded_config(value: dict[str, Any]) -> dict[str, Any]:
    if len(json.dumps(value)) > ONBOARDING_CONFIG_MAX_BYTES:
        raise ValueError(
            f"Configuration is too large (limit {ONBOARDING_CONFIG_MAX_BYTES} bytes)"
        )
    return value


BoundedConfig = Annotated[dict[str, Any], AfterValidator(_bounded_config)]


class EmailTestRequest(BaseModel):
    """Request model for testing email configuration"""

    platform: str = Field(
        ...,
        description="Email platform: gmail, microsoft, selfhosted, cloudflare, other",
    )
    config: BoundedConfig = Field(..., description="Email configuration")

    @field_validator("platform")
    @classmethod
    def validate_platform(cls, v: str) -> str:
        valid_platforms = ["gmail", "microsoft", "selfhosted", "cloudflare", "other"]
        if v not in valid_platforms:
            raise ValueError(f'Platform must be one of: {", ".join(valid_platforms)}')
        return v


class EmailTestResponse(BaseModel):
    """Response model for email test"""

    success: bool
    message: str
    details: dict[str, Any] | None = None


class StartSessionResponse(BaseModel):
    """Response model for starting onboarding session"""

    session_id: str
    expires_at: str
    csrf_token: str
    message: str
    current_step: int
    steps: list[dict[str, Any]]


class DepartmentInfoRequest(BaseModel):
    """Request model for saving department information"""

    # The same bounds as OrganizationSetupCreate.name (and organizations.name,
    # String(255)): the navigation step resends the name step 1 accepted, so a
    # narrower range here left a 2-character or 101-character name unable to
    # finish setup.
    name: str = Field(..., min_length=2, max_length=255, description="Department name")
    logo: str | None = Field(None, description="Base64-encoded logo image")
    navigation_layout: str = Field(
        ..., description="Navigation layout: 'top' or 'left'"
    )

    @field_validator("name", mode="before")
    @classmethod
    def strip_name(cls, v: Any) -> Any:
        # Before the length check, so "  A  " is measured as "A" and refused.
        return v.strip() if isinstance(v, str) else v

    @field_validator("navigation_layout")
    @classmethod
    def validate_layout(cls, v: str) -> str:
        if v not in ["top", "left"]:
            raise ValueError('Navigation layout must be "top" or "left"')
        return v


class EmailConfigRequest(BaseModel):
    """Request model for saving email configuration"""

    platform: str = Field(
        ...,
        description="Email platform: gmail, microsoft, selfhosted, cloudflare, other",
    )
    config: BoundedConfig = Field(..., description="Email configuration")


class FileStorageConfigRequest(BaseModel):
    """Request model for saving file storage configuration"""

    platform: str = Field(
        ..., description="Platform: googledrive, onedrive, s3, local, other"
    )
    config: BoundedConfig = Field(..., description="Storage configuration")


class AuthConfigRequest(BaseModel):
    """Request model for saving authentication configuration"""

    platform: str = Field(..., description="Platform: google, microsoft, authentik")


class ITTeamMemberRequest(BaseModel):
    """A single IT team member collected during onboarding"""

    name: str = Field("", max_length=255)
    email: str = Field("", max_length=255)
    phone: str = Field("", max_length=20)
    role: str = Field("", max_length=100)
    # Optional, and validated at completion rather than here. The rank step
    # runs after this one, so a department that picks a rank here and then
    # removes it from its ladder must not be unable to finish setup over an
    # optional field — create_it_team_users resolves it and drops what it
    # cannot resolve, with a warning.
    rank: str = Field("", max_length=100)


class ITTeamRequest(BaseModel):
    """Request model for saving IT team information"""

    it_team: list[ITTeamMemberRequest] = Field(
        default_factory=list,
        # Same rationale as StationsRequest/ApparatusListRequest: a cap so a
        # malformed or hostile payload cannot drive an unbounded write loop
        # (each entry does a password hash + DB round-trip at /complete).
        max_length=50,
        description="IT team members",
    )
    backup_access: BoundedConfig = Field(..., description="Backup access information")


class StationRequest(BaseModel):
    """A single additional station collected during onboarding"""

    name: str = Field(..., min_length=1, max_length=255)
    # The id an earlier save returned for this row, so a resave after the
    # session renewed replaces it rather than adding a copy. Only honoured for
    # an id the session carries (_plan_row_step).
    record_id: str | None = Field(None, max_length=36)
    station_number: str | None = Field(None, max_length=50)
    address: str | None = Field(None, max_length=255)
    city: str | None = Field(None, max_length=100)
    state: str | None = Field(None, max_length=50)
    zip_code: str | None = Field(None, max_length=20)
    phone: str | None = Field(None, max_length=20)
    email: EmailStr | None = None


class StationsRequest(BaseModel):
    """Request model for saving additional stations"""

    stations: list[StationRequest] = Field(
        default_factory=list,
        # 50 stations is far past any real department; the cap exists so a
        # malformed or hostile payload cannot drive an unbounded write loop.
        max_length=50,
        description="Stations beyond the headquarters created at org setup",
    )


class ApparatusRequest(BaseModel):
    """A single apparatus collected during onboarding"""

    unit_number: str = Field(..., min_length=1, max_length=20)
    # See StationRequest.record_id.
    record_id: str | None = Field(None, max_length=36)
    name: str | None = Field(None, max_length=100)
    apparatus_type: str = Field(default="engine", max_length=50)
    min_staffing: int = Field(default=1, ge=1, le=20)
    positions: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("apparatus_type")
    @classmethod
    def normalize_type(cls, v: str) -> str:
        # Backend enums are lowercase by convention; the frontend sends the
        # value it renders, which may be title-cased.
        return v.strip().lower()


class ApparatusListRequest(BaseModel):
    """Request model for saving apparatus"""

    apparatus: list[ApparatusRequest] = Field(
        default_factory=list,
        max_length=100,
        description="Apparatus/vehicles for shift staffing",
    )


class SessionModulesRequest(BaseModel):
    """Request model for saving module configuration via session"""

    modules: list[str] = Field(
        default_factory=list, description="List of enabled modules"
    )


class RolePermission(BaseModel):
    """Permission settings for a module"""

    view: bool = True
    manage: bool = False


class RoleSetupItem(BaseModel):
    """Individual role configuration"""

    id: str = Field(..., description="Unique role identifier (slug)")
    name: str = Field(..., min_length=1, max_length=100)
    description: str | None = Field(None, max_length=500)
    priority: int = Field(default=50, ge=0, le=100)
    permissions: dict[str, RolePermission] = Field(
        default_factory=dict,
        # Keys are checked against ONBOARDING_POSITION_EDITOR_MODULE_IDS by
        # save_session_roles (ONB-7); this cap only bounds the request size
        # before that check runs. The outer `RolesSetupRequest.roles` /
        # `PositionsSetupRequest.positions` caps (ONB2-30-2) bound the number
        # of roles in one request, not the size of any one role's own
        # permission set — headroom above the registry's current count.
        max_length=50,
        description="Module permissions with view/manage flags",
    )
    is_custom: bool = Field(default=False, description="Whether this is a custom role")


def _reject_duplicate_ids(items: list["RoleSetupItem"]) -> list["RoleSetupItem"]:
    """A position id is its slug, which is unique per organization.

    Two new rows sharing one id fail at flush with an IntegrityError, which the
    client saw as a 500; refusing the payload up front answers 422 instead.
    """
    seen: set[str] = set()
    for item in items:
        if item.id in seen:
            raise ValueError(f"Position id {item.id!r} appears more than once")
        seen.add(item.id)
    return items


class RolesSetupRequest(BaseModel):
    """Request model for role setup during onboarding"""

    roles: list[RoleSetupItem] = Field(
        ...,
        min_length=1,
        # Same rationale as StationsRequest/ApparatusListRequest: bounds the
        # per-request Role-row write loop.
        max_length=200,
        description="List of roles to create for the organization",
    )

    @field_validator("roles")
    @classmethod
    def _ids_are_unique(cls, roles: list["RoleSetupItem"]) -> list["RoleSetupItem"]:
        return _reject_duplicate_ids(roles)


class RolesSetupResponse(BaseModel):
    """Response model for role setup"""

    success: bool
    message: str
    created: list[str] = Field(default_factory=list)
    updated: list[str] = Field(default_factory=list)
    removed: list[str] = Field(default_factory=list)
    #: Unticked positions that could not be removed because a member holds one.
    #: Reported rather than left out: the save succeeds either way, so without
    #: this an administrator finishes setup believing a position was removed and
    #: then finds it still listed in every picker.
    retained: list[str] = Field(default_factory=list)
    total_roles: int


class PositionsSetupRequest(BaseModel):
    """Request model for position setup during onboarding (frontend uses 'positions' key)"""

    positions: list[RoleSetupItem] = Field(
        ...,
        min_length=1,
        max_length=200,
        description="List of positions to create for the organization",
    )

    @field_validator("positions")
    @classmethod
    def _ids_are_unique(cls, positions: list["RoleSetupItem"]) -> list["RoleSetupItem"]:
        return _reject_duplicate_ids(positions)


class PositionsSetupResponse(BaseModel):
    """Response model for position setup"""

    success: bool
    message: str
    created: list[str] = Field(default_factory=list)
    updated: list[str] = Field(default_factory=list)
    removed: list[str] = Field(default_factory=list)
    #: Unticked positions that could not be removed because a member holds one.
    #: Reported rather than left out: the save succeeds either way, so without
    #: this an administrator finishes setup believing a position was removed and
    #: then finds it still listed in every picker.
    retained: list[str] = Field(default_factory=list)
    total_positions: int


class SessionDataResponse(BaseModel):
    """Response model for session data operations"""

    success: bool
    message: str
    step: str | None = None
    # Stations and apparatus: the created record ids, in the order the rows
    # were submitted, for the wizard to keep in its draft and send back.
    record_ids: list[str] | None = None


# ============================================
# Session Helper Functions
# ============================================

SESSION_EXPIRY_HOURS = 0.5  # 30 minutes
# Absolute lifetime from creation, however active the session is (owner
# decision ONB2-30-8). Activity slides the 30-minute window, and three routes
# slide it on the session id alone (no CSRF token), so without a ceiling a
# holder of just the id could keep the pre-completion window open forever by
# polling. 24 hours outlasts any real sitting of the wizard; a setup that
# runs longer starts a fresh session and resumes its saved progress.
SESSION_MAX_LIFETIME_HOURS = 24


def _session_hard_expiry(session: OnboardingSessionModel) -> Optional[datetime]:
    """When ``session`` dies regardless of activity, or None if unknown.

    ``created_at`` is a server default and present on every stored row; it is
    only absent on an object that was never flushed, which no caller holds.
    """
    created = session.created_at
    if created is None:
        return None
    if created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    expires_at: datetime = created + timedelta(hours=SESSION_MAX_LIFETIME_HOURS)
    return expires_at


def _slid_expiry(session: OnboardingSessionModel, now: datetime) -> datetime:
    """The sliding 30-minute expiry, never past the absolute ceiling."""
    slid = now + timedelta(hours=SESSION_EXPIRY_HOURS)
    hard = _session_hard_expiry(session)
    return min(slid, hard) if hard is not None else slid


async def _rehydrate_department_org_id(
    session: OnboardingSessionModel, db: AsyncSession
) -> None:
    """Point a freshly minted session at the organization setup already created.

    /session/stations and /session/apparatus resolve their target org from
    ``session.data["department"]["organization_id"]``. A session minted after
    the original one lapsed starts with empty data, so without this those two
    steps reject a setup whose organization demonstrably exists, with a
    precondition error naming a step the operator already finished.

    Single-instance onboarding provisions exactly one organization (see
    ``OnboardingService.create_organization``), so the oldest row is
    unambiguous.
    """
    from app.models.user import Organization

    data = session.data or {}
    if (data.get("department") or {}).get("organization_id"):
        return

    org_result = await db.execute(
        select(Organization.id).order_by(Organization.created_at.asc()).limit(1)
    )
    organization_id = org_result.scalar_one_or_none()
    if organization_id is None:
        return

    department = dict(data.get("department") or {})
    department["organization_id"] = organization_id
    # Reassign the whole mapping rather than mutating in place: MutableDict
    # tracks top-level key changes only, so a nested write would leave the JSON
    # column clean and the UPDATE would never be issued.
    session.data = {**data, "department": department}
    await db.commit()


# Steps that write real rows and replace their own on a re-save, keyed by the
# ids they recorded in the session. Only this bookkeeping crosses into a fresh
# session: the configuration other steps saved (some of it encrypted
# credentials) does not, which is ONB2-11 and an owner decision.
_ROW_STEP_KEYS = {"stations": "facility_ids", "apparatus": "apparatus_ids"}


async def _carry_row_step_ids(
    session: OnboardingSessionModel, db: AsyncSession
) -> None:
    """Give a freshly minted session the row ids an earlier session recorded.

    ``/session/stations`` and ``/session/apparatus`` delete the rows the
    session says they created before inserting the new set. A session minted
    after a lapse started with none, so re-saving either step after the
    restart stacked a second copy of the department's stations or units, and
    the first copy was in no session's list to be replaced (ONB2-12).

    The newest earlier session of the same organization that saved the step
    holds the live ids: each save deletes the rows its predecessor recorded.

    The ids arrive marked ``carried_ids``. This session's form never loaded
    those rows -- it may be a second tab with a stale or empty draft -- so a
    save edits or replaces a carried row only when the draft sends its record
    id; otherwise the row is kept (``_plan_row_step``).
    """
    data = session.data or {}
    organization_id = (data.get("department") or {}).get("organization_id")
    missing = [key for key in _ROW_STEP_KEYS if key not in data]
    if not organization_id or not missing:
        return

    earlier = await db.execute(
        select(OnboardingSessionModel.data)
        .where(OnboardingSessionModel.id != session.id)
        .order_by(
            OnboardingSessionModel.created_at.desc(),
            OnboardingSessionModel.id.desc(),
        )
    )
    carried: dict[str, Any] = {}
    for earlier_data in earlier.scalars():
        earlier_data = earlier_data or {}
        earlier_org = (earlier_data.get("department") or {}).get("organization_id")
        if earlier_org != organization_id:
            continue
        for key in missing:
            if key not in carried and isinstance(earlier_data.get(key), dict):
                record = copy.deepcopy(earlier_data[key])
                record["carried_ids"] = list(record.get(_ROW_STEP_KEYS[key]) or [])
                carried[key] = record
        if len(carried) == len(missing):
            break
    if not carried:
        return

    session.data = {**data, **carried}
    await db.commit()


class _RowConflict(ValueError):
    """A submitted station or unit that cannot be saved without changing or
    deleting a saved one it has no leave to touch. Its message is composed
    here, from the department's own names and numbers, for the wizard to
    show."""


def _norm(value: Optional[str]) -> str:
    return (value or "").strip().casefold()


def _stored(value: Any) -> Any:
    """A column value as the replay check compares it: text stripped, and a
    blank the same as no value."""
    if isinstance(value, str):
        return value.strip() or None
    return value


_ROW_KEY_LABELS = {
    "name": "name",
    "facility_number": "station number",
    "unit_number": "unit number",
}


class _RowPlan(NamedTuple):
    previous_ids: list[str]
    """Recorded rows this save deletes."""
    kept_ids: list[str]
    """Carried rows this save keeps, still carried."""
    replayed: list[Optional[str]]
    """Per submitted row: the carried row it replays unchanged (and is not
    inserted again), or None."""


async def _plan_row_step(
    db: AsyncSession,
    organization_id: str,
    record: dict[str, Any],
    ids_key: str,
    model: type[Facility] | type[BasicApparatus],
    submitted: list[tuple[Optional[str], dict[str, Any]]],
    keys: tuple[str, ...],
    noun: str,
    edit_elsewhere: str,
) -> _RowPlan:
    """Decide what a stations or apparatus save does to the rows already saved.

    ``submitted`` holds, per row, the record id the draft sent and the columns
    the row is stored as (``onboarding_station_columns`` and its apparatus
    twin). ``keys`` are the columns that say two rows are meant to be the same
    station or unit.

    * Rows this session wrote itself are replaced: its form showed them.
    * Rows carried from an earlier session (``carried_ids``) were never loaded
      into this session's form, which may be a stale draft in another tab.
      Only a record id naming one of them gives leave to edit or replace it;
      a client id that is not one of this session's carried ids in this
      organization is ignored (Pitfall #14c) and the row is new.
    * A row without such an id that shares a key with a carried row is that
      row only as an unchanged replay -- every stored column equal -- and the
      saved row is left exactly as it is. If it differs in anything, the
      draft is out of date: the row is refused rather than overwriting what
      another tab saved. Reloading does not help -- the browser's draft may
      be this tab's own -- so the owner is told to drop the row (the saved
      one is kept) and change it ``edit_elsewhere`` after setup.
    * A row to be inserted whose number a kept carried row holds is refused,
      rather than deleting that row to make room.

    Raises:
        _RowConflict: for either refusal, before anything is deleted.
    """
    recorded = [str(i) for i in record.get(ids_key) or []]
    carried_ids = {str(i) for i in record.get("carried_ids") or []}
    previous = [i for i in recorded if i not in carried_ids]
    replayed: list[Optional[str]] = [None] * len(submitted)
    if not carried_ids:
        return _RowPlan(previous, [], replayed)

    columns = list(submitted[0][1]) if submitted else list(keys)
    rows = await db.execute(
        select(model.id, *(getattr(model, c) for c in columns)).where(
            model.organization_id == organization_id,
            model.id.in_(carried_ids),
        )
    )
    carried = {
        str(row_id): {c: _stored(v) for c, v in zip(columns, values)}
        for row_id, *values in rows.all()
    }

    def describe(row_id: str) -> str:
        saved = carried[row_id]
        extra = [f"{_ROW_KEY_LABELS[k]} {saved[k]}" for k in keys[1:] if saved[k]]
        return f'"{saved[keys[0]]}"' + (f" ({', '.join(extra)})" if extra else "")

    edited = {str(i) for i, _ in submitted if i and str(i) in carried}
    for index, (record_id, values) in enumerate(submitted):
        if record_id and str(record_id) in carried:
            continue
        sharing = [
            row_id
            for row_id, saved in carried.items()
            if row_id not in edited
            and any(
                _norm(values[k]) and _norm(values[k]) == _norm(saved[k]) for k in keys
            )
        ]
        if not sharing:
            continue
        stored = {c: _stored(values[c]) for c in columns}
        same = [i for i in sharing if carried[i] == stored]
        unclaimed = [i for i in same if i not in replayed]
        if unclaimed:
            replayed[index] = unclaimed[0]
            continue
        if same:
            # A second identical row in the same draft: the owner asked for
            # two, and the first already replays the saved one.
            continue
        raise _RowConflict(
            list_within_detail_limit(
                f'"{values[keys[0]]}" matches ',
                [describe(i) for i in sharing],
                f", saved earlier and changed elsewhere since. Remove this row "
                f"to continue; the saved {noun} is kept, and can be edited "
                f"{edit_elsewhere} after setup.",
            )
        )

    kept = [i for i in carried if i not in edited]
    guard = keys[-1]
    for index, (_record_id, values) in enumerate(submitted):
        wanted = _norm(values[guard])
        if replayed[index] or not wanted:
            continue
        for row_id in kept:
            if _norm(carried[row_id][guard]) == wanted:
                raise _RowConflict(
                    f'{_ROW_KEY_LABELS[guard].capitalize()} "{values[guard]}" is '
                    f"already used by {describe(row_id)}, a {noun} saved earlier "
                    f"in setup. Choose a different {_ROW_KEY_LABELS[guard]}."
                )

    return _RowPlan(previous + sorted(edited), kept, replayed)


def _saved_record_ids(
    replayed: list[Optional[str]], created: list[str], inserted: int
) -> Optional[list[str]]:
    """The record id of each submitted row, in order, for the draft to keep.
    None when a row was skipped on insert, so ids cannot be paired safely."""
    if len(created) != inserted:
        return None
    fresh = iter(created)
    return [row_id or next(fresh) for row_id in replayed]


async def _refuse_taken_station_numbers(
    db: AsyncSession,
    organization_id: str,
    inserting: list[dict[str, Any]],
    replaced_ids: list[str],
) -> None:
    """A station number is unique within the organization
    (``idx_facilities_org_number``). Refuse a clash as a 409 the wizard can
    show, rather than letting the insert fail as a 500: two new rows sharing a
    number, or a number held by a station this save does not replace -- the
    headquarters, one added under Facilities, or one a row replays.
    """
    numbers: dict[str, str] = {}
    for station in inserting:
        number = station["facility_number"]
        if not number:
            continue
        if _norm(number) in numbers:
            raise _RowConflict(
                f'Two stations have station number "{number}". Give each '
                "station its own number."
            )
        numbers[_norm(number)] = number
    if not numbers:
        return
    query = select(Facility.name, Facility.facility_number).where(
        Facility.organization_id == organization_id,
        Facility.facility_number.in_(list(numbers.values())),
    )
    if replaced_ids:
        query = query.where(Facility.id.not_in(replaced_ids))
    for taken_name, taken_number in (await db.execute(query)).all():
        if _norm(taken_number) in numbers:
            raise _RowConflict(
                f'Station number "{taken_number}" is already used by '
                f'"{taken_name}". '
                "Choose a different station number."
            )


async def _require_owner_authority(
    db: AsyncSession, current_user: Optional[User], detail: str
) -> None:
    """Restrict an in-progress-setup operation to the System Owner, once one exists.

    Before the owner is minted the whole wizard is unauthenticated by design,
    so the operation is open. After it, possession of an onboarding session is
    no longer sufficient authority over the tenant -- the same boundary /reset
    applies, and the reason resuming a lapsed setup cannot be used to seize a
    half-provisioned install.

    The owner is identified by the wildcard position ``create_system_owner``
    grants; creation timestamps can tie at database precision and are not an
    authority boundary. Fails closed when users exist but none carries that
    grant, so a damaged owner row never promotes an arbitrary first user.
    """
    owner_result = await db.execute(
        select(User)
        .options(selectinload(User.positions))
        .order_by(User.created_at, User.id)
    )
    users = owner_result.scalars().all()
    owner = find_system_owner(users)

    if users and owner is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="System-owner role is missing; onboarding cannot proceed safely.",
        )

    if owner is not None and (
        current_user is None or str(current_user.id) != str(owner.id)
    ):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)


async def get_or_create_session(
    request: Request, db: AsyncSession
) -> OnboardingSessionModel:
    """
    Get existing session or create a new one.

    Args:
        request: FastAPI request object
        db: Database session

    Returns:
        OnboardingSessionModel instance

    Raises:
        HTTPException: If session is invalid or expired
    """
    # Guard on completion, never on the mere existence of an organization.
    #
    # Step 1 of the wizard creates the real Organization row, so an
    # org-existence guard here made every subsequent session un-mintable: once
    # the 30-minute session lapsed mid-setup, /start returned 403, /reset
    # needed that same dead session to authenticate, and no System Owner
    # existed yet to log in as -- leaving the install recoverable only by
    # dropping the database. Completion is the state that must refuse a new
    # session; an in-progress setup has to stay resumable. Authority over an
    # in-progress setup is bounded separately, by _require_owner_authority()
    # in the /start handler.
    service = OnboardingService(db)
    if not await service.needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    session_id = request.headers.get("X-Session-ID")

    if session_id:
        # Try to get existing session
        result = await db.execute(
            select(OnboardingSessionModel).where(
                OnboardingSessionModel.session_id == session_id,
                OnboardingSessionModel.expires_at > datetime.now(timezone.utc),
            )
        )
        session: OnboardingSessionModel | None = result.scalar_one_or_none()

        hard = _session_hard_expiry(session) if session else None
        if session and (hard is None or hard > datetime.now(timezone.utc)):
            # Update expiration on activity, within the absolute ceiling. A
            # session past its ceiling falls through to a fresh one, which
            # rehydrates the saved progress below.
            session.expires_at = _slid_expiry(session, datetime.now(timezone.utc))
            await db.commit()
            return session

    # Create new session
    ip_address = get_client_ip(request)
    user_agent = request.headers.get("user-agent")

    new_session = OnboardingSessionModel(
        session_id=secrets.token_urlsafe(32),
        data={},
        ip_address=ip_address,
        user_agent=user_agent,
        expires_at=datetime.now(timezone.utc) + timedelta(hours=SESSION_EXPIRY_HOURS),
    )

    db.add(new_session)
    await db.commit()
    await db.refresh(new_session)

    await _rehydrate_department_org_id(new_session, db)
    await _carry_row_step_ids(new_session, db)

    return new_session


async def validate_session(
    request: Request, db: AsyncSession, require_csrf: bool = True
) -> OnboardingSessionModel:
    """
    Validate an existing session from X-Session-ID header.

    Args:
        request: FastAPI request object
        db: Database session
        require_csrf: Whether to validate CSRF token (default True)

    Returns:
        OnboardingSessionModel instance

    Raises:
        HTTPException: If session is invalid or expired
    """
    session_id = request.headers.get("X-Session-ID")

    if not session_id:
        raise CodedHTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session ID required. Please start onboarding first.",
            error_code=ErrorCode.ONBD_SESSION_INVALID,
        )

    # Get session
    result = await db.execute(
        select(OnboardingSessionModel).where(
            OnboardingSessionModel.session_id == session_id
        )
    )
    session: OnboardingSessionModel | None = result.scalar_one_or_none()

    # Completing setup deletes every setup session (ONB2-9), and one started at
    # that same moment can be stored just after. So the check is made whether or
    # not the session is there, and a finished installation says so rather than
    # offering a restart.
    completed = await db.execute(
        select(OnboardingStatus.id).where(OnboardingStatus.is_completed.is_(True))
    )
    if completed.first() is not None:
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    if not session:
        raise CodedHTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid session. Please restart onboarding.",
            error_code=ErrorCode.ONBD_SESSION_INVALID,
        )

    # Check expiration
    session_exp = (
        session.expires_at.replace(tzinfo=timezone.utc)
        if session.expires_at.tzinfo is None
        else session.expires_at
    )
    now = datetime.now(timezone.utc)
    hard_expiry = _session_hard_expiry(session)
    if hard_expiry is not None and hard_expiry <= now:
        raise CodedHTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Your onboarding session reached its 24-hour limit. Please refresh the page to start a new session. Your previously saved progress will be retained.",
            error_code=ErrorCode.ONBD_SESSION_INVALID,
        )
    if session_exp < now:
        raise CodedHTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Your onboarding session has expired due to inactivity (30-minute limit). Please refresh the page to start a new session. Your previously saved progress will be retained.",
            error_code=ErrorCode.ONBD_SESSION_INVALID,
        )

    # Validate CSRF token if required
    if require_csrf:
        csrf_token = request.headers.get("X-CSRF-Token")
        stored_csrf = session.data.get("csrf_token") if session.data else None

        if (
            not csrf_token
            or not stored_csrf
            or not text_equals(csrf_token, stored_csrf)
        ):
            raise CodedHTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="CSRF validation failed. Please refresh and try again.",
                error_code=ErrorCode.AUTH_CSRF_INVALID,
            )

    # Update expiration on activity, within the absolute ceiling
    session.expires_at = _slid_expiry(session, now)
    await db.commit()

    return session


def generate_csrf_token() -> str:
    """Generate a CSRF token"""
    return secrets.token_urlsafe(32)


async def _persist_session_data_to_org(
    session: OnboardingSessionModel,
    db: AsyncSession,
) -> None:
    """
    Copy IT team and auth configuration from the ephemeral onboarding session
    into the permanent Organization.settings JSON column.

    Called during onboarding completion so the data survives after the
    session is cleaned up.
    """
    from app.models.user import Organization

    session_data = session.data or {}

    # Find the organization (single-org system)
    org_result = await db.execute(
        select(Organization)
        .where(Organization.active.is_(True))
        .order_by(Organization.created_at.asc())
        .limit(1)
    )
    organization = org_result.scalar_one_or_none()
    if not organization:
        return

    org_settings = copy.deepcopy(organization.settings or {})

    # Carry the navigation layout the wizard asked for onto the organization.
    # Until now the answer reached only the browser that gave it: the wizard
    # wrote localStorage, the server stored the value on the ephemeral session,
    # and nothing read it back — so every other member got the default. See
    # KNOWN_LIMITATIONS ONBOARD-5.
    department_data = session_data.get("department") or {}
    layout = department_data.get("navigation_layout")
    if layout in ("top", "left"):
        appearance = dict(org_settings.get("appearance") or {})
        appearance["navigation_layout"] = layout
        org_settings["appearance"] = appearance

    # Persist IT team data and create user accounts for IT team members
    it_team_data = session_data.get("it_team")
    if it_team_data:
        org_settings["it_team"] = {
            "members": it_team_data.get("members", []),
            "backup_access": it_team_data.get("backup_access", {}),
        }

        # Create user accounts for IT team members so they can log in
        members = it_team_data.get("members", [])
        if members:
            service = OnboardingService(db)
            try:
                created_users = await service.create_it_team_users(
                    organization_id=str(organization.id),
                    it_team_members=members,
                )
                if created_users:
                    logger.info(
                        f"Created {len(created_users)} IT team user account(s) "
                        f"(must_change_password=True)"
                    )
            except Exception as e:
                logger.warning(f"Could not create IT team user accounts: {e}")

        # `create_it_team_users` numbers each contact through
        # `generate_next_membership_id`, which advances the counter on the live
        # organization row -- while `org_settings` above is a snapshot taken
        # before it ran. Reassigning that snapshot at the end of this function
        # would roll the counter back to the value from before those contacts
        # were numbered, so the Membership ID screen would report a number
        # already on a badge and the next generator call would have to
        # rediscover the occupied ones.
        #
        # Read back unconditionally and after the try/except: the counter
        # advances per contact, so a failure part-way through still leaves it
        # ahead of the snapshot.
        live_membership_id = (organization.settings or {}).get("membership_id")
        if live_membership_id is not None:
            org_settings["membership_id"] = copy.deepcopy(live_membership_id)

    # Persist email configuration
    email_data = session_data.get("email")
    if email_data and email_data.get("config_encrypted"):
        try:

            from app.core.security import decrypt_data
            from app.schemas.organization import encrypt_settings_secrets

            raw_config = json.loads(decrypt_data(email_data["config_encrypted"]))
            platform = email_data.get("platform", "other")

            email_settings = _email_settings_from_onboarding(platform, raw_config)
            # The same invariant the settings endpoints enforce with a 400:
            # an enabled configuration that cannot send must not be stored
            # enabled. Completion cannot reject, so it stores it disabled and
            # says so; the admin finishes it in Settings > Email.
            missing = missing_for_enabled(email_settings)
            if missing:
                logger.warning(
                    "Onboarding email config for {} is missing {}; stored disabled",
                    platform,
                    missing,
                )
                email_settings["enabled"] = False
            # A malformed identifier is as unsendable as an absent one, and
            # this is the path that cannot reject. Without it the comment
            # above describes an invariant the code only half enforces.
            invalid = invalid_for_enabled(email_settings)
            if invalid:
                logger.warning(
                    "Onboarding email config for {} is unusable ({}); stored disabled",
                    platform,
                    invalid,
                )
                email_settings["enabled"] = False
            org_settings["email_service"] = email_settings

            # Encrypt secret fields before persisting
            org_settings = encrypt_settings_secrets(org_settings)
            logger.info("Persisted email configuration from onboarding")
        except Exception as e:
            logger.warning(f"Could not persist email config from onboarding: {e}")

    # Persist file storage configuration. Without this the storage platform the
    # admin picked — and any credentials they entered — died with the session,
    # so a department that chose S3 silently ran on local disk.
    storage_data = session_data.get("file_storage")
    if storage_data and storage_data.get("platform"):
        try:

            from app.core.security import decrypt_data
            from app.schemas.organization import encrypt_settings_secrets

            raw_config = {}
            if storage_data.get("config_encrypted"):
                raw_config = json.loads(decrypt_data(storage_data["config_encrypted"]))

            # Map camelCase onboarding keys to snake_case org settings keys
            storage_settings = {
                "platform": storage_data["platform"],
                "google_drive_service_account_key": raw_config.get(
                    "googleDriveServiceAccountKey"
                ),
                "google_drive_shared_drive_id": raw_config.get(
                    "googleDriveSharedDriveId"
                ),
                "google_drive_folder_id": raw_config.get("googleDriveFolderId"),
                "onedrive_tenant_id": raw_config.get("oneDriveTenantId"),
                "onedrive_client_id": raw_config.get("oneDriveClientId"),
                "onedrive_client_secret": raw_config.get("oneDriveClientSecret"),
                "sharepoint_site_url": raw_config.get("sharePointSiteUrl"),
                "s3_access_key_id": raw_config.get("s3AccessKeyId"),
                "s3_secret_access_key": raw_config.get("s3SecretAccessKey"),
                "s3_bucket_name": raw_config.get("s3BucketName"),
                "s3_region": raw_config.get("s3Region"),
                "s3_endpoint_url": raw_config.get("s3EndpointUrl"),
                "local_storage_path": raw_config.get("localStoragePath"),
            }
            storage_settings = {
                k: v for k, v in storage_settings.items() if v is not None
            }
            org_settings["file_storage"] = storage_settings

            org_settings = encrypt_settings_secrets(org_settings)
            logger.info("Persisted file storage configuration from onboarding")
        except Exception as e:
            logger.warning(
                f"Could not persist file storage config from onboarding: {e}"
            )

    # Persist auth provider choice
    auth_data = session_data.get("auth")
    if auth_data and auth_data.get("platform"):
        org_settings.setdefault("auth", {})
        org_settings["auth"]["provider"] = auth_data["platform"]

    # Persist module selections
    modules_data = session_data.get("modules")
    if modules_data and modules_data.get("enabled"):
        # Every module key, so Settings has the full picture, but only the
        # modules setup asked about follow the answer; the rest keep their
        # declared default. This used to write False for everything not
        # enabled, which stored Public Information off on every fresh install.
        org_settings["modules"] = modules_from_setup_answers(modules_data["enabled"])

    organization.settings = org_settings
    await db.flush()
    logger.info(
        "Persisted session data (IT team, email, file storage, auth, modules) "
        "to Organization.settings"
    )


# ============================================
# Endpoints
# ============================================


@router.get(
    "/status",
    response_model=OnboardingStatusResponse,
    dependencies=[Depends(_rate_limit_onboarding_status)],
)
async def get_onboarding_status(db: AsyncSession = Depends(get_db)):
    """
    Check if onboarding is needed and get current status

    Returns onboarding status including:
    - Whether onboarding is needed
    - Current completion status
    - Steps completed
    - Current step number
    """
    service = OnboardingService(db)

    needs_onboarding = await service.needs_onboarding()
    status = await service.get_onboarding_status()

    if status and status.is_completed:
        # ONB-8: this endpoint is unauthenticated. Once onboarding is complete its
        # only job is to tell the login guard there is nothing to set up — so do
        # NOT leak the org name or the setup progress to anonymous callers
        # post-completion. (Before completion the onboarding wizard legitimately
        # reads these back to resume, so the in-progress branch keeps them.)
        return OnboardingStatusResponse(
            needs_onboarding=False,
            is_completed=True,
            current_step=0,
            total_steps=len(service.STEPS),
            steps_completed={},
            organization_name=None,
        )

    if status:
        return OnboardingStatusResponse(
            needs_onboarding=not status.is_completed,
            is_completed=status.is_completed,
            current_step=status.current_step,
            total_steps=len(service.STEPS),
            steps_completed=status.steps_completed or {},
            organization_name=status.organization_name,
        )
    else:
        return OnboardingStatusResponse(
            needs_onboarding=needs_onboarding,
            is_completed=False,
            current_step=0,
            total_steps=len(service.STEPS),
            steps_completed={},
            organization_name=None,
        )


@router.post(
    "/start",
    response_model=StartSessionResponse,
    dependencies=[Depends(_rate_limit_onboarding_start)],
)
async def start_onboarding(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_current_user),
):
    """
    Start the onboarding process

    Initializes onboarding tracking, creates a server-side session,
    and returns session ID and CSRF token for secure form submissions.

    Also the resume path: an operator whose session lapsed mid-setup calls
    this to mint a new one, which is why it must not refuse merely because
    step 1 already created the organization.
    """
    service = OnboardingService(db)

    # Check if already completed
    if not await service.needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    # Once setup has minted its System Owner, resuming it is that owner's
    # right alone -- otherwise a lapsed session on a half-provisioned install
    # would be an open invitation to take it over.
    await _require_owner_authority(
        db,
        current_user,
        "System-owner authentication is required to resume onboarding.",
    )

    # Get client info
    ip_address = get_client_ip(request)
    user_agent = request.headers.get("user-agent")

    onboarding_status = await service.start_onboarding(
        ip_address=ip_address, user_agent=user_agent
    )

    # Create server-side session for secure data storage
    session = await get_or_create_session(request, db)

    # Generate CSRF token
    csrf_token = generate_csrf_token()

    # Store CSRF token in session data
    session.data = session.data or {}
    session.data["csrf_token"] = csrf_token
    await db.commit()

    # Set CSRF token in response header for client to store
    response.headers["X-CSRF-Token"] = csrf_token

    return StartSessionResponse(
        session_id=session.session_id,
        expires_at=session.expires_at.isoformat(),
        csrf_token=csrf_token,
        message="Onboarding started successfully",
        current_step=onboarding_status.current_step,
        steps=service.STEPS,
    )


@router.get(
    "/system-info",
    response_model=SystemInfoResponse,
    dependencies=[Depends(_rate_limit_onboarding_system_info)],
)
async def get_system_info(request: Request, db: AsyncSession = Depends(get_db)):
    """
    Get system information for display during onboarding

    Returns app version, security features, and configuration.
    Requires a valid onboarding session to prevent information disclosure.
    """
    await validate_session(request, db, require_csrf=False)
    service = OnboardingService(db)
    return await service.get_system_info()


@router.get(
    "/security-check",
    response_model=SecurityCheckResponse,
    dependencies=[Depends(_rate_limit_onboarding_security_check)],
)
async def verify_security(request: Request, db: AsyncSession = Depends(get_db)):
    """
    Verify security configuration

    Checks:
    - SECRET_KEY is not default value
    - ENCRYPTION_KEY is not default value
    - Database password is not default
    - Other security settings

    Returns issues and warnings that need to be addressed.
    Requires a valid onboarding session to prevent information disclosure.
    """
    await validate_session(request, db, require_csrf=False)
    service = OnboardingService(db)
    result = await service.verify_security_configuration()

    # Track security verification status (not a separate onboarding step)
    if result["passed"]:
        status = await service.get_onboarding_status()
        if status and not status.is_completed:
            status.security_keys_verified = True
            await db.commit()

    return result


@router.get(
    "/database-check",
    response_model=DatabaseCheckResponse,
    dependencies=[Depends(_rate_limit_onboarding_database_check)],
)
async def verify_database(request: Request, db: AsyncSession = Depends(get_db)):
    """
    Verify database connectivity and configuration

    Tests database connection and returns connection info.
    Requires a valid onboarding session to prevent information disclosure.
    """
    await validate_session(request, db, require_csrf=False)
    service = OnboardingService(db)
    result = await service.verify_database_connection()

    # Mark database as verified if connected
    if result.get("connected"):
        status = await service.get_onboarding_status()
        if status:
            status.database_verified = True
            await db.commit()

    return result


def _membership_id_settings(data: OrganizationSetupCreate) -> dict:
    """The organization settings step 1 writes, or an empty dict.

    Only ``membership_id`` is set here; every other key keeps whatever
    ``create_organization`` defaults it to. Omitting the block entirely leaves
    the shipped default (numbering off) rather than writing an explicit "off",
    so a department that skipped the question is indistinguishable from one
    that has never seen it.
    """
    if data.membership_id is None:
        return {}
    return {"membership_id": data.membership_id.model_dump(mode="json")}


def _slug_from_name(name: str) -> str:
    """The organization slug the wizard derives, since it never sends one.

    Bounded to the column's 100 characters: the name may be up to 255, and a
    longer slug failed at flush as "Failed to create organization", so step 1
    could not be completed with a legal name. A name with no ASCII letter or
    digit (wholly non-Latin, or punctuation) derived an empty slug, refused
    with a message about a field the administrator never sees.
    """
    slug = re.sub(r"[^a-z0-9-]", "", name.lower().replace(" ", "-"))
    return slug[:100].strip("-") or "department"


@router.post("/organization", response_model=OrganizationSetupResponse)
async def create_organization(
    request: Request,
    org_data: OrganizationSetupCreate,
    db: AsyncSession = Depends(get_db),
):
    """
    Create the first organization

    This creates the organization and default roles.
    Can only be called during onboarding.

    Accepts the full OrganizationSetupCreate schema so all fields
    (address, contact info, identifiers, etc.) are properly persisted
    and flow through to the auto-created headquarters facility.
    """
    # Validate session
    await validate_session(request, db)

    service = OnboardingService(db)

    # Verify onboarding is in progress
    if not await service.needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    slug = org_data.slug or _slug_from_name(org_data.name)

    try:
        # Extract address fields
        mailing = org_data.mailing_address
        physical = (
            org_data.physical_address if not org_data.physical_address_same else None
        )

        org = await service.create_organization(
            name=org_data.name,
            slug=slug,
            organization_type=org_data.organization_type.value,
            description=None,
            timezone=org_data.timezone,
            # Contact info
            phone=org_data.phone,
            fax=org_data.fax,
            email=org_data.email,
            website=org_data.website,
            # Mailing address
            mailing_address_line1=mailing.line1,
            mailing_address_line2=mailing.line2,
            mailing_city=mailing.city,
            mailing_state=mailing.state,
            mailing_zip=mailing.zip_code,
            mailing_country=mailing.country,
            # Physical address
            physical_address_same=org_data.physical_address_same,
            physical_address_line1=physical.line1 if physical else None,
            physical_address_line2=physical.line2 if physical else None,
            physical_city=physical.city if physical else None,
            physical_state=physical.state if physical else None,
            physical_zip=physical.zip_code if physical else None,
            physical_country=physical.country if physical else None,
            # Identifiers
            identifier_type=org_data.identifier_type.value,
            fdid=org_data.fdid,
            state_id=org_data.state_id,
            department_id=org_data.department_id,
            # Additional info
            county=org_data.county,
            founded_year=org_data.founded_year,
            # Before an account exists, so no user is recorded with a detection.
            logo=await scan_and_validate_logo(db, org_data.logo, user=None),
            settings_dict=_membership_id_settings(org_data),
        )

        await db.commit()

        return OrganizationSetupResponse(
            id=org.id,
            name=org.name,
            slug=org.slug,
            organization_type=(
                org.organization_type.value if org.organization_type else org.type
            ),
            timezone=org.timezone,
            active=org.active,
            created_at=org.created_at,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    except HTTPException:
        # The logo scan refuses with its own 400; a blanket 500 would bury why.
        raise
    except Exception as e:
        logger.error(f"Error creating organization during onboarding: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create organization. Please check the server logs for details.",
        )


@router.post(
    "/system-owner", dependencies=[Depends(_rate_limit_onboarding_system_owner)]
)
async def create_system_owner(
    request: Request, user_data: SystemOwnerCreate, db: AsyncSession = Depends(get_db)
):
    """
    Create the System Owner (IT Manager) user

    Creates the first user with the IT Manager position (full system access).
    Requires organization to be created first.
    Returns access token for automatic login.
    """
    # Validate session
    await validate_session(request, db)

    service = OnboardingService(db)

    # Verify onboarding is in progress
    if not await service.needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    # Get organization from onboarding status
    onboarding_status = await service.get_onboarding_status()
    if not onboarding_status or not onboarding_status.organization_name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Organization must be created before adding an admin user. Please complete the organization setup step first.",
        )

    # Find organization — use first active org (single-org system).
    # Matching by name is fragile; onboarding creates exactly one org,
    # so look it up the same robust way as /auth/register.
    from app.models.user import Organization

    result = await db.execute(
        select(Organization)
        .where(Organization.active.is_(True))
        .order_by(Organization.created_at.asc())
        .limit(1)
    )
    org = result.scalar_one_or_none()

    if not org:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Organization not found. The organization setup may not have completed. Please go back and complete the organization setup step.",
        )

    try:
        user = await service.create_system_owner(
            organization_id=str(org.id),
            username=user_data.username,
            email=user_data.email,
            password=user_data.password,
            first_name=user_data.first_name,
            last_name=user_data.last_name,
            membership_number=user_data.membership_number,
        )

        # Commit all changes (user, role assignment, onboarding step) before
        # returning — the frontend immediately calls /complete which needs
        # to see the admin_user step as committed in a new DB session.
        await db.commit()

        # Create a proper session so the token works with get_user_from_token().
        # A bare create_access_token() would produce a JWT with no matching
        # UserSession row, causing immediate 401 on any authenticated request.
        auth_service = AuthService(db)
        access_token, refresh_token = await auth_service.create_user_tokens(
            user=user,
            ip_address=get_client_ip(request),
            user_agent=request.headers.get("user-agent"),
        )

        # Build JSON body and set httpOnly auth cookies so the frontend
        # session persists through the remaining onboarding steps.
        # Without cookies, loadUser() → /auth/me would 401.
        from fastapi.responses import JSONResponse

        from app.api.v1.endpoints.auth import _set_auth_cookies

        body = SystemOwnerResponse(
            id=str(user.id),
            username=user.username,
            email=user.email,
            first_name=user.first_name,
            last_name=user.last_name,
            membership_number=user.membership_number,
            status=(user.status or UserStatus.ACTIVE).value,
        ).model_dump()

        response = JSONResponse(content=body)
        _set_auth_cookies(response, access_token, refresh_token)
        return response
    except ValueError as e:
        logger.error(f"Admin user creation failed with ValueError: {e}")
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    except Exception as e:
        # Log full details server-side, return generic message to client
        logger.error(
            f"Admin user creation failed with unexpected error: {type(e).__name__}: {e}"
        )
        import traceback

        logger.error(f"Traceback: {traceback.format_exc()}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create admin user due to an unexpected error. Please try again. If the problem persists, check the server logs or contact support.",
        )


@router.post("/modules")
async def configure_modules(
    request: Request, modules: ModulesConfig, db: AsyncSession = Depends(get_db)
):
    """
    Configure enabled modules

    Select which modules to enable for the organization.
    """
    # Validate session
    await validate_session(request, db)

    service = OnboardingService(db)

    # Reject once onboarding is complete — a still-valid session must not be
    # replayable to mutate org settings after setup.
    if not await service.needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    try:
        result = await service.configure_modules(modules.enabled_modules)
        return {"message": "Modules configured successfully", "modules": result}
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )


@router.post("/notifications")
async def configure_notifications(
    request: Request, config: NotificationsConfig, db: AsyncSession = Depends(get_db)
):
    """
    Configure notification settings (optional)

    Sets up email and SMS notifications.
    This step is optional and can be skipped.
    """
    # Validate session
    await validate_session(request, db)

    service = OnboardingService(db)

    if not await service.needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    onboarding_status = await service.get_onboarding_status()
    if onboarding_status:
        onboarding_status.email_configured = config.email_enabled
        await service._mark_step_completed(onboarding_status, "email_config")

    return {
        "message": "Notifications configured successfully",
        "email_enabled": config.email_enabled,
        "sms_enabled": config.sms_enabled,
    }


@router.post("/complete")
async def complete_onboarding(
    request: Request,
    request_data: CompleteOnboardingRequest,
    db: AsyncSession = Depends(get_db),
):
    """
    Complete the onboarding process

    Marks onboarding as finished. Persists IT team and auth config from session
    data into Organization.settings. Remaining setup work is tracked by the
    department setup checklist (``GET /organization/setup-checklist``), which
    derives completion from live data rather than a static seeded list.
    """
    # Validate session
    session = await validate_session(request, db)
    # Serialized before the completion check, or two submissions (a retry of a
    # slow POST) both pass it, and the second re-seeds the default rows and
    # rewrites the settings from its own snapshot. The status row was locked
    # only by the UPDATE at the end, after the check had already passed.
    await _lock_onboarding_status(db)

    service = OnboardingService(db)

    # Reject replay after completion before re-persisting session data. The
    # service also latches on is_completed, but guarding here avoids re-writing
    # org settings from a stale session.
    if not await service.needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    # A saved email configuration that cannot send (one persisted by an
    # earlier release with only OAuth fields, say) is refused here, before
    # anything is written, rather than stored disabled behind a success.
    email_problem = _incomplete_session_email(session.data)
    if email_problem:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=email_problem
        )

    # Persist session-collected data into Organization.settings before completion
    await _persist_session_data_to_org(session, db)

    try:
        onboarding_status = await service.complete_onboarding(notes=request_data.notes)

        # Setup is over, so no setup session outlives it: every route behind
        # validate_session, including any added later, refuses from here on.
        await db.execute(
            delete(OnboardingSessionModel).execution_options(synchronize_session=False)
        )

        # Commit all changes (org settings, onboarding status, seeded defaults)
        # before returning the response to ensure data is persisted
        await db.commit()

        return {
            "message": "Onboarding completed successfully!",
            "organization": onboarding_status.organization_name,
            "admin_user": onboarding_status.admin_username,
            "completed_at": (
                onboarding_status.completed_at.isoformat()
                if onboarding_status.completed_at
                else None
            ),
            "next_steps": "Work through the department setup checklist at /setup",
        }
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )


@router.post(
    "/test/email",
    response_model=EmailTestResponse,
    dependencies=[Depends(_rate_limit_onboarding_test_email)],
)
async def verify_email_configuration(
    request: EmailTestRequest, raw_request: Request, db: AsyncSession = Depends(get_db)
):
    """
    Test email configuration without saving it

    Tests SMTP connection, authentication, and validates email settings.
    Gmail and Microsoft 365 are tested as SMTP submission with an App Password;
    self-hosted SMTP as entered; Cloudflare through its API.

    Requires a valid onboarding session to prevent unauthenticated SSRF.

    Args:
        request: Email configuration to test

    Returns:
        EmailTestResponse with success status and details

    Raises:
        HTTPException: If session is invalid or configuration is invalid
    """
    # Require valid session to prevent unauthenticated SSRF
    await validate_session(raw_request, db)

    # A session issued before completion stays valid until it idles out or
    # reaches SESSION_MAX_LIFETIME_HOURS, and this route opens outbound SMTP
    # connections to a host the caller chooses. Every other session route
    # refuses once setup is done; this one must not be the exception.
    service = OnboardingService(db)
    if not await service.needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    platform = request.platform
    config = request.config

    # Run SMTP tests in thread pool to avoid blocking async event loop
    # Use a 30-second timeout to prevent indefinite hangs if mail server is unreachable
    EMAIL_TEST_TIMEOUT = 30
    loop = asyncio.get_event_loop()

    try:
        if platform == "gmail":
            # Gmail: SMTP submission with an App Password
            test_func = partial(test_gmail_connection, config)
        elif platform == "microsoft":
            # Microsoft 365: SMTP submission with an App Password, or an
            # Entra ID app-registration token over XOAUTH2
            test_func = partial(test_microsoft_connection, config)
        elif platform == "cloudflare":
            # Test Cloudflare Email Service API token
            test_func = partial(test_cloudflare_email, config)
        elif platform == "selfhosted" or platform == "other":
            if config.get("smtpUsername") and not config.get("smtpPassword"):
                # test_smtp_connection reads a missing password as "no
                # authentication" and reports any reachable server as a
                # success. That is right for a relay that accepts
                # unauthenticated submission — which is why a username is
                # optional here — but a username with no password is a
                # credential that was not finished, and a green result would
                # vouch for a configuration that cannot sign in. Mirrors
                # _smtp_login_incomplete on the settings screen's test.
                return EmailTestResponse(
                    success=False,
                    message=(
                        "SMTP password is required for the username entered. "
                        "Enter the password, or clear the username if the "
                        "server accepts unauthenticated submission."
                    ),
                    details={"required": ["smtpPassword"]},
                )
            # Self-hosted SMTP points at a host the caller chooses, before any
            # account exists — connection-stage failures are made identical
            # so the test cannot map the internal network (ONB-30-3).
            test_func = partial(test_smtp_connection_uniform, config)
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unsupported email platform: {platform}",
            )

        async with asyncio.timeout(EMAIL_TEST_TIMEOUT):
            success, message, details = await loop.run_in_executor(None, test_func)

        return EmailTestResponse(success=success, message=message, details=details)

    except TimeoutError:
        if platform in ("selfhosted", "other"):
            # A hang (a slow DNS answer, a host that drops packets) is one more
            # connection-stage outcome; give it the same answer as the rest.
            logger.warning(
                "Onboarding SMTP test exceeded {}s against a self-hosted server",
                EMAIL_TEST_TIMEOUT,
            )
            return EmailTestResponse(
                success=False,
                message=UNIFORM_SMTP_UNREACHABLE_MESSAGE,
                details={"error": "connection_failed"},
            )
        return EmailTestResponse(
            success=False,
            message=f"Email connection test timed out after {EMAIL_TEST_TIMEOUT} seconds. The mail server may be unreachable or slow to respond.",
            details={"error": "timeout", "timeout_seconds": EMAIL_TEST_TIMEOUT},
        )

    except Exception as e:
        logger.error(f"Error testing email configuration: {e}")

        return EmailTestResponse(
            success=False,
            message=safe_error_detail(e, "Failed to test email configuration"),
            details={"error": "internal_error"},
        )


# ============================================
# Session Data Endpoints
# ============================================


@router.post("/session/department", response_model=SessionDataResponse)
async def save_department_info(
    request: Request, data: DepartmentInfoRequest, db: AsyncSession = Depends(get_db)
):
    """
    Save department information to the onboarding session.

    Stores department name, logo (base64), and navigation layout preference.
    This data is safe to store as it contains no secrets.
    """
    # Validate session
    session = await validate_session(request, db)

    # Reject once onboarding is complete — matches the sibling /session/*
    # mutations (ONB-3/ONB-9); a still-valid session must not keep rewriting
    # a completed org's onboarding-session data indefinitely.
    if not await OnboardingService(db).needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    # Validate and sanitize logo before storing
    validated_logo = await scan_and_validate_logo(db, data.logo, user=None)

    # Merge into what the organization step stored rather than replacing it:
    # that entry carries organization_id, which the stations, apparatus and
    # key-custody steps resolve their organization from. Every key this step
    # owns is written explicitly, so none of them survives stale. Deep-copied
    # and reassigned because MutableDict tracks top-level changes only
    # (CLAUDE.md pitfall #12).
    existing = copy.deepcopy(session.data or {})
    department = dict(existing.get("department") or {})
    department.update(
        {
            "name": data.name,
            "logo": validated_logo,
            "navigation_layout": data.navigation_layout,
            "saved_at": datetime.now(timezone.utc).isoformat(),
        }
    )
    session.data = {**existing, "department": department}

    await db.commit()

    return SessionDataResponse(
        success=True,
        message="Department information saved successfully",
        step="department",
    )


@router.post("/session/email", response_model=SessionDataResponse)
async def save_email_config(
    request: Request, data: EmailConfigRequest, db: AsyncSession = Depends(get_db)
):
    """
    Save email configuration to the onboarding session.

    SECURITY: Sensitive fields (passwords, API keys) are encrypted before
    storage using AES-256. Only the platform type is stored in plain text.
    """
    from app.core.security import encrypt_data

    # Validate session
    session = await validate_session(request, db)

    # Reject once onboarding is complete — matches the sibling /session/*
    # mutations (ONB-3/ONB-9); a still-valid session must not keep rewriting
    # a completed org's onboarding-session data indefinitely.
    if not await OnboardingService(db).needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    # Validate platform
    # Keep this list aligned with EmailConfigRequest and the choices rendered
    # by EmailPlatformChoice. Cloudflare was selectable and testable, but the
    # save endpoint rejected it, trapping users after they entered credentials.
    valid_platforms = ["gmail", "microsoft", "selfhosted", "cloudflare", "other"]
    if data.platform not in valid_platforms:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid platform. Must be one of: {', '.join(valid_platforms)}",
        )

    # The same invariant the settings endpoints enforce: a configuration
    # that would be enabled but cannot send is refused here, naming the
    # field, rather than accepted and then quietly stored disabled at
    # completion — which the admin would only discover from missing mail.
    try:
        mapped = _email_settings_from_onboarding(data.platform, data.config)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    missing = missing_for_enabled(mapped)
    if missing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=required_field_message(data.platform, missing),
        )
    # Judged here rather than only at completion: an identifier that cannot
    # be used is refused while the admin is still looking at the field, not
    # after they have worked through the remaining steps and been sent back.
    invalid = invalid_for_enabled(mapped)
    if invalid:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=invalid)

    # Encrypt sensitive config data (contains passwords, API keys, etc.)

    encrypted_config = encrypt_data(json.dumps(data.config))

    # Update session data - store config encrypted, platform in plain text
    session.data = session.data or {}
    session.data["email"] = {
        "platform": data.platform,
        "config_encrypted": encrypted_config,
        "saved_at": datetime.now(timezone.utc).isoformat(),
    }

    await db.commit()

    return SessionDataResponse(
        success=True, message="Email configuration saved successfully", step="email"
    )


@router.post("/session/file-storage", response_model=SessionDataResponse)
async def save_file_storage_config(
    request: Request, data: FileStorageConfigRequest, db: AsyncSession = Depends(get_db)
):
    """
    Save file storage configuration to the onboarding session.

    SECURITY: API keys and secrets are encrypted before storage using AES-256.
    Only the platform type is stored in plain text.
    """
    from app.core.security import encrypt_data

    # Validate session
    session = await validate_session(request, db)

    # Reject once onboarding is complete — matches the sibling /session/*
    # mutations (ONB-3/ONB-9); a still-valid session must not keep rewriting
    # a completed org's onboarding-session data indefinitely.
    if not await OnboardingService(db).needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    # Validate platform
    valid_platforms = ["googledrive", "onedrive", "s3", "local", "other"]
    if data.platform not in valid_platforms:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid platform. Must be one of: {', '.join(valid_platforms)}",
        )

    # A self-hosted S3 endpoint is the installation operator's choice
    # (S3_ALLOWED_ENDPOINTS), not something setup may type in; refused here so
    # the wizard says so, rather than the bucket failing later in Settings.
    endpoint = data.config.get("s3EndpointUrl")
    if (
        isinstance(endpoint, str)
        and endpoint.strip()
        and not s3_storage.endpoint_allowed(endpoint)
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=s3_storage.ENDPOINT_NOT_ALLOWED,
        )

    # Encrypt sensitive config data (contains API keys, AWS credentials, etc.)

    encrypted_config = encrypt_data(json.dumps(data.config))

    # Update session data - store config encrypted, platform in plain text
    session.data = session.data or {}
    session.data["file_storage"] = {
        "platform": data.platform,
        "config_encrypted": encrypted_config,
        "saved_at": datetime.now(timezone.utc).isoformat(),
    }

    await db.commit()

    return SessionDataResponse(
        success=True,
        message="File storage configuration saved successfully",
        step="file_storage",
    )


@router.post("/session/auth", response_model=SessionDataResponse)
async def save_auth_config(
    request: Request, data: AuthConfigRequest, db: AsyncSession = Depends(get_db)
):
    """
    Save authentication platform preference to the onboarding session.
    """
    # Validate session
    session = await validate_session(request, db)

    # Reject once onboarding is complete — matches the sibling /session/*
    # mutations (ONB-3/ONB-9); a still-valid session must not keep rewriting
    # a completed org's onboarding-session data indefinitely.
    if not await OnboardingService(db).needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    # Validate platform
    valid_platforms = ["google", "microsoft", "authentik", "local"]
    if data.platform not in valid_platforms:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid platform. Must be one of: {', '.join(valid_platforms)}",
        )

    # Update session data with auth config
    session.data = session.data or {}
    session.data["auth"] = {
        "platform": data.platform,
        "saved_at": datetime.now(timezone.utc).isoformat(),
    }

    await db.commit()

    return SessionDataResponse(
        success=True, message="Authentication platform saved successfully", step="auth"
    )


@router.post("/session/it-team", response_model=SessionDataResponse)
async def save_it_team(
    request: Request, data: ITTeamRequest, db: AsyncSession = Depends(get_db)
):
    """
    Save IT team and backup access information to the onboarding session.
    """
    # Validate session
    session = await validate_session(request, db)

    # Reject once onboarding is complete — matches the sibling /session/*
    # mutations (ONB-3/ONB-9); a still-valid session must not keep rewriting
    # a completed org's onboarding-session data indefinitely.
    if not await OnboardingService(db).needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    # Update session data with IT team info. session.data is a JSON column —
    # store plain dicts, not the pydantic models themselves.
    session.data = session.data or {}
    session.data["it_team"] = {
        "members": [m.model_dump() for m in data.it_team],
        "backup_access": data.backup_access,
        "saved_at": datetime.now(timezone.utc).isoformat(),
    }

    await db.commit()

    return SessionDataResponse(
        success=True, message="IT team information saved successfully", step="it_team"
    )


async def _lock_session_for_step(
    db: AsyncSession, session: OnboardingSessionModel
) -> None:
    """Serialize a step that reads its own earlier output out of the session.

    Stations and apparatus replace "the rows this step created last time", and
    know which those are only because the session recorded their ids. Two
    submissions of the step at once -- a double-tap, or a retry of a POST that
    timed out after being processed -- both read the same ids, both insert, and
    the session keeps only the last writer's, leaving the first writer's rows
    unreachable by any later pass.

    The lock order is the onboarding status row, then the session row: the
    order every other step takes (it locks the status row in the service, and
    reaches the session row when it records its result). The refresh is a
    locking read so the waiter sees the ids the winner committed; the snapshot
    ``validate_session`` took before its commit would still show the old ones.
    """
    await _lock_onboarding_status(db)
    await db.refresh(session, with_for_update=True)


async def _lock_onboarding_status(db: AsyncSession) -> None:
    """Serialize a step on the onboarding status row, before its checks.

    The positions step and completion read nothing back from the session, so
    they need only this half of ``_lock_session_for_step``. Taken before
    ``needs_onboarding()``: a plain read after a locking one sees what the
    lock holder committed, so a second submission finds setup complete
    rather than re-seeding defaults or re-inserting positions.
    """
    await db.execute(select(OnboardingStatus).limit(1).with_for_update())


@router.post("/session/stations", response_model=SessionDataResponse)
async def save_session_stations(
    request: Request, data: StationsRequest, db: AsyncSession = Depends(get_db)
):
    """
    Create the department's additional stations.

    Unlike the settings-shaped steps, this writes real Facility and Location
    rows immediately — the organization already exists by this point, and a
    station is only useful to the rest of the app once those records are in
    place. The session keeps the ids so re-submitting this step replaces its
    own rows instead of stacking duplicates.
    """
    session = await validate_session(request, db)

    organization_id = (session.data or {}).get("department", {}).get("organization_id")
    if not organization_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Organization must be created before adding stations",
        )

    service = OnboardingService(db)

    # Locked before the completion check as well as the id read: completing
    # onboarding takes the same status-row lock, so this write cannot land
    # after completion has committed.
    await _lock_session_for_step(db, session)

    # Reject once onboarding is complete — completion does not delete the
    # session, so a still-valid (or stolen) session must not be replayable to
    # write real Facility/Location rows into the provisioned org, bypassing the
    # authenticated facilities.manage path. Matches the sibling steps.
    if not await service.needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    rows = [s.model_dump() for s in data.stations]
    # The messages are composed from the department's own station names, for
    # the wizard's error banner; safe_error_detail would log each at ERROR.
    try:
        plan = await _plan_row_step(
            db,
            organization_id,
            (session.data or {}).get("stations") or {},
            "facility_ids",
            Facility,
            [
                (s.record_id, onboarding_station_columns(r))
                for s, r in zip(data.stations, rows)
            ],
            ("name", "facility_number"),
            noun="station",
            edit_elsewhere="under Facilities",
        )
        inserting = [r for r, replay in zip(rows, plan.replayed) if not replay]
        await _refuse_taken_station_numbers(
            db,
            organization_id,
            [onboarding_station_columns(r) for r in inserting],
            plan.previous_ids,
        )
    except _RowConflict as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))

    try:
        created_ids = await service.replace_onboarding_stations(
            organization_id=organization_id,
            stations=inserting,
            previous_facility_ids=plan.previous_ids,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    session.data = session.data or {}
    session.data["stations"] = {
        "facility_ids": created_ids + plan.kept_ids,
        "carried_ids": plan.kept_ids,
        "count": len(created_ids) + len(plan.kept_ids),
        "saved_at": datetime.now(timezone.utc).isoformat(),
    }

    onboarding_status = await service.get_onboarding_status()
    if onboarding_status:
        await service._mark_step_completed(onboarding_status, "stations")

    await db.commit()

    record_ids = _saved_record_ids(plan.replayed, created_ids, len(inserting))
    return SessionDataResponse(
        success=True,
        message=f"Saved {len(rows)} station(s)",
        step="stations",
        record_ids=record_ids,
    )


@router.get("/session/key-custody", response_model=KeyCustodyStatus)
async def get_session_key_custody(request: Request, db: AsyncSession = Depends(get_db)):
    """
    The encryption key's fingerprint (an HMAC, never the key) and whether it
    has been confirmed as stored separately.

    A read, so no CSRF token, like the other GETs here: the setup screen sends
    one only with its writes. Requiring it refused this step's own first
    request with a 403 and stopped every new installation's setup at it.
    """
    await validate_session(request, db, require_csrf=False)
    record = await key_custody_service.confirmation_for_current_key(db)
    return KeyCustodyStatus(
        key_fingerprint=key_custody_service.current_fingerprint(),
        confirmed=record is not None,
        confirmed_at=record.confirmed_at if record else None,
        confirmed_via=record.confirmed_via if record else None,
    )


@router.post("/session/key-custody", response_model=SessionDataResponse)
async def save_session_key_custody(
    request: Request, data: KeyCustodyConfirm, db: AsyncSession = Depends(get_db)
):
    """
    Confirm the encryption key is stored apart from the server and its
    backups. Required before setup can finish
    (docs/FILE_STORAGE_HARDENING.md decision 25); recorded against the system
    owner created in the step before, and audited.
    """
    session = await validate_session(request, db)
    service = OnboardingService(db)
    if not await service.needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )
    onboarding_status = await service.get_onboarding_status()
    organization_id = (session.data or {}).get("department", {}).get("organization_id")
    if (
        not onboarding_status
        or not organization_id
        or not onboarding_status.admin_username
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Create the system owner account before confirming the key",
        )
    owner = (
        await db.execute(
            select(User).where(
                User.organization_id == organization_id,
                User.username == onboarding_status.admin_username,
            )
        )
    ).scalar_one_or_none()

    try:
        await key_custody_service.confirm(
            db,
            key_fingerprint=data.key_fingerprint,
            user_id=str(owner.id) if owner else None,
            username=onboarding_status.admin_username,
            via="onboarding",
            ip_address=get_client_ip(request),
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=safe_error_detail(e)
        )
    await service._mark_step_completed(onboarding_status, "key_custody")
    await db.commit()

    return SessionDataResponse(
        success=True,
        message="Encryption key safekeeping confirmed",
        step="key_custody",
    )


@router.post("/session/apparatus", response_model=SessionDataResponse)
async def save_session_apparatus(
    request: Request, data: ApparatusListRequest, db: AsyncSession = Depends(get_db)
):
    """
    Create the department's apparatus for shift staffing.

    Writes BasicApparatus rows immediately, with the same replace-my-own-rows
    behavior as the stations step.
    """
    session = await validate_session(request, db)

    organization_id = (session.data or {}).get("department", {}).get("organization_id")
    if not organization_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Organization must be created before adding apparatus",
        )

    service = OnboardingService(db)

    # See save_session_stations for why the lock precedes the completion check.
    await _lock_session_for_step(db, session)

    # Reject once onboarding is complete — a still-valid (or stolen) session
    # must not be replayable to write real BasicApparatus rows into the
    # provisioned org after setup. Matches the sibling steps.
    if not await service.needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    rows = [a.model_dump() for a in data.apparatus]
    try:
        plan = await _plan_row_step(
            db,
            organization_id,
            (session.data or {}).get("apparatus") or {},
            "apparatus_ids",
            BasicApparatus,
            [
                (a.record_id, onboarding_apparatus_columns(r))
                for a, r in zip(data.apparatus, rows)
            ],
            ("unit_number",),
            noun="unit",
            edit_elsewhere="under Operations, Apparatus",
        )
    except _RowConflict as e:
        # See save_session_stations.
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    inserting = [r for r, replay in zip(rows, plan.replayed) if not replay]

    try:
        created_ids = await service.replace_onboarding_apparatus(
            organization_id=organization_id,
            apparatus=inserting,
            previous_apparatus_ids=plan.previous_ids,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    session.data = session.data or {}
    session.data["apparatus"] = {
        "apparatus_ids": created_ids + plan.kept_ids,
        "carried_ids": plan.kept_ids,
        "count": len(created_ids) + len(plan.kept_ids),
        "saved_at": datetime.now(timezone.utc).isoformat(),
    }

    onboarding_status = await service.get_onboarding_status()
    if onboarding_status:
        await service._mark_step_completed(onboarding_status, "apparatus")

    await db.commit()

    record_ids = _saved_record_ids(plan.replayed, created_ids, len(inserting))
    return SessionDataResponse(
        success=True,
        message=f"Saved {len(rows)} apparatus",
        step="apparatus",
        record_ids=record_ids,
    )


@router.post("/session/modules", response_model=SessionDataResponse)
async def save_session_modules(
    request: Request, data: SessionModulesRequest, db: AsyncSession = Depends(get_db)
):
    """
    Save module configuration to the onboarding session.

    This saves the module selection to the session before final onboarding completion.
    """
    # Validate session
    session = await validate_session(request, db)

    # Reject once onboarding is complete — matches the sibling /session/*
    # mutations (ONB-3/ONB-9); a still-valid session must not keep rewriting
    # a completed org's onboarding-session data indefinitely.
    if not await OnboardingService(db).needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    # One accepted set, shared with the wizard's own module step. This used
    # to be a second hardcoded list, and it did not list the Department
    # Store — so enabling the store got all the way to the final Continue
    # and then failed here with "Invalid modules".
    invalid_modules = [
        m for m in data.modules if m not in ONBOARDING_ACCEPTED_MODULE_IDS
    ]
    if invalid_modules:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid modules: {', '.join(invalid_modules)}",
        )

    # Update session data with modules
    session.data = session.data or {}
    session.data["modules"] = {
        "enabled": data.modules,
        "saved_at": datetime.now(timezone.utc).isoformat(),
    }

    await db.commit()

    return SessionDataResponse(
        success=True, message="Module configuration saved successfully", step="modules"
    )


@router.post("/session/organization", response_model=OrganizationSetupResponse)
async def save_session_organization(
    request: Request, data: OrganizationSetupCreate, db: AsyncSession = Depends(get_db)
):
    """
    Create and save organization during onboarding (Step 1).

    This endpoint collects comprehensive organization information and commits
    it to the database immediately. This includes:
    - Basic info: name, slug, description, organization type
    - Contact info: phone, fax, email, website
    - Mailing address
    - Physical address (if different from mailing)
    - Department identifiers: FDID, State ID, or Department ID
    - Additional info: county, founded year, tax ID, logo

    The organization is committed to the database at this step so that
    subsequent steps can reference it (e.g., role setup, admin user creation).
    """
    # Validate session
    session = await validate_session(request, db)

    service = OnboardingService(db)

    # Verify onboarding is in progress
    if not await service.needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    slug = data.slug or _slug_from_name(data.name)

    try:
        # Extract address fields
        mailing = data.mailing_address
        physical = data.physical_address if not data.physical_address_same else None

        org = await service.create_organization(
            name=data.name,
            slug=slug,
            organization_type=data.organization_type.value,
            description=None,  # Description not collected in OrganizationSetupCreate schema
            timezone=data.timezone,
            # Contact info
            phone=data.phone,
            fax=data.fax,
            email=data.email,
            website=data.website,
            # Mailing address
            mailing_address_line1=mailing.line1,
            mailing_address_line2=mailing.line2,
            mailing_city=mailing.city,
            mailing_state=mailing.state,
            mailing_zip=mailing.zip_code,
            mailing_country=mailing.country,
            # Physical address
            physical_address_same=data.physical_address_same,
            physical_address_line1=physical.line1 if physical else None,
            physical_address_line2=physical.line2 if physical else None,
            physical_city=physical.city if physical else None,
            physical_state=physical.state if physical else None,
            physical_zip=physical.zip_code if physical else None,
            physical_country=physical.country if physical else None,
            # Identifiers
            identifier_type=data.identifier_type.value,
            fdid=data.fdid,
            state_id=data.state_id,
            department_id=data.department_id,
            # Additional info
            county=data.county,
            founded_year=data.founded_year,
            # Scanned, validated and re-encoded.
            logo=await scan_and_validate_logo(db, data.logo, user=None),
            settings_dict=_membership_id_settings(data),
        )

        # Store organization ID in session for subsequent steps
        session.data = session.data or {}
        session.data["department"] = {
            "name": data.name,
            "organization_id": str(org.id),
            "logo": org.logo,  # Use sanitized logo from org object
            "saved_at": datetime.now(timezone.utc).isoformat(),
        }
        await db.commit()

        return OrganizationSetupResponse(
            id=org.id,
            name=org.name,
            slug=org.slug,
            organization_type=(
                org.organization_type.value if org.organization_type else org.type
            ),
            timezone=org.timezone,
            active=org.active,
            created_at=org.created_at,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    except HTTPException:
        # The logo scan refuses with its own 400; a blanket 500 would bury why.
        raise
    except Exception as e:
        logger.error(f"Error creating organization during onboarding: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create organization. Please check the server logs for details.",
        )


_CARRYOVER_SUBPERMISSIONS = frozenset({"facilities.view_sensitive", "scheduling.swap"})

# Permissions the editor's View checkbox grants on top of ``module.view``.
#
# Carrying a sub-permission over from DEFAULT_POSITIONS only helps a position
# that was seeded with it. A position built from scratch in the editor has no
# defaults to carry, so an advertised capability that lives in a separate
# permission is simply never granted — the member browses the catalogue and
# takes a 403 at checkout.
#
# ``storefront.order`` qualifies on the evidence: all fourteen seeded positions
# holding ``storefront.view`` hold ``storefront.order`` too, with no exception.
# The permissions are separate so a department can revoke ordering
# deliberately, not because view without ordering is a state setup should be
# able to produce by accident.
#
# Only applied when Manage is unticked — Manage already emits the ``module.*``
# wildcard, which covers every sub-permission without padding the list.
_VIEW_IMPLIED_PERMISSIONS: dict[str, tuple[str, ...]] = {
    "storefront": ("storefront.order",),
}


def expand_module_checkboxes(submitted: dict[str, RolePermission]) -> list[str]:
    """Turn the editor's per-module view/manage checkboxes into permissions.

    What a checkbox grants comes from ``module_checkbox_grants``, because a
    registry module id is a *settings* key and is only usually the permission
    prefix as well. Four are not, and expanding those by prefix wrote grants no
    endpoint reads — see ``_MODULE_CHECKBOX_GRANTS`` in ``core/permissions``.
    """
    permission_list: list[str] = []
    for module_id, perms in submitted.items():
        if perms.view:
            permission_list.extend(module_checkbox_grants(module_id, "view"))
            if not perms.manage:
                permission_list.extend(_VIEW_IMPLIED_PERMISSIONS.get(module_id, ()))
        if perms.manage:
            permission_list.extend(module_checkbox_grants(module_id, "manage"))
    return permission_list


def _merge_default_permissions(
    submitted: dict[str, RolePermission],
    default_perms: list[str],
) -> list[str]:
    """Rebuild a seeded system position's permission list from the editor.

    The editor models exactly two checkboxes per module, so a list rebuilt
    from it contains only ``module.view``, ``module.manage`` and ``module.*``.
    DEFAULT_POSITIONS says much more than that, which is why a rebuild is only
    applied where the admin actually asked for one. Three cases:

    1. **A module the admin left alone** — its checkboxes still read exactly
       what the registry seeded — keeps its seeded grants verbatim, rebuilt
       from nothing. This is the common case by a wide margin: "Regular
       Member" is preselected and the checkbox matrix is collapsed, so most
       departments press Continue having edited no module at all, and that
       must not change what was seeded.
    2. **Whole modules the frontend registry doesn't cover** (audit,
       organization, users, locations, meetings, ...) keep all their defaults;
       there are no checkboxes to read.
    3. **A module the admin changed** is rebuilt from the checkboxes, plus the
       read-only sub-permissions in ``_CARRYOVER_SUBPERMISSIONS`` while the
       module keeps view. Other action permissions are not representable by
       the editor and must not survive an admin clearing Manage. A module
       saved with manage carries the ``module.*`` wildcard, which covers every
       sub-permission without cluttering the list.
    """
    untouched = _untouched_modules(submitted, default_perms)
    merged = expand_module_checkboxes(
        {
            module_id: perms
            for module_id, perms in submitted.items()
            if module_id not in untouched
        }
    )
    for perm in default_perms:
        if "." not in perm:
            continue
        owning_module = module_for_permission(perm)
        if owning_module not in submitted or owning_module in untouched:
            merged.append(perm)
        elif perm in _CARRYOVER_SUBPERMISSIONS:
            module_perms = submitted[owning_module]
            if module_perms.view and not module_perms.manage:
                merged.append(perm)
    # dict keys keep first-seen order, so this drops repeats without
    # reordering the grants.
    return list(dict.fromkeys(merged))


def registry_checkboxes(default_perms: Iterable[str], module_id: str) -> tuple:
    """The (view, manage) pair the editor shows for a seeded module.

    The wizard presents these — see
    ``frontend/src/modules/onboarding/config/seededPositionGrants.ts``, which
    is generated from ``DEFAULT_POSITIONS`` and checked against it by
    ``tests/test_seeded_position_grants.py``. Recomputing them here is what
    lets the backend tell "the admin left this module alone" from "the admin
    set it to look like the default", without the wizard having to send a
    baseline it could get wrong.

    A tier the wizard does not offer reads as unticked, so a submission that
    ticks it can only have come from a client the registry no longer matches.
    """
    granted = set(default_perms)
    return (
        module_checkbox_is_held(module_id, "view", granted),
        module_checkbox_is_held(module_id, "manage", granted),
    )


def _untouched_modules(
    submitted: dict[str, RolePermission],
    default_perms: list[str],
) -> set[str]:
    """Modules whose checkboxes still say exactly what the registry seeded.

    A module the admin did not touch keeps its seeded grants verbatim, because
    two checkboxes cannot express what DEFAULT_POSITIONS says: rebuilding an
    untouched module from them drops the action permissions that pair with
    view (``apparatus.maintenance``, ``events.create``, ``facilities.maintenance``)
    and, where Manage is ticked, replaces a curated list with the
    ``module.*`` wildcard. Pressing Continue without editing anything must
    leave a seeded position exactly as it was seeded.
    """
    return {
        module_id
        for module_id, perms in submitted.items()
        if (perms.view, perms.manage) == registry_checkboxes(default_perms, module_id)
    }


def _custom_priority_ceiling() -> int:
    """The highest priority a position the client defines may claim.

    One below the System Owner's own position, so nothing invented during
    setup can rank above the account setting the installation up.
    """
    return int(DEFAULT_ROLES[ROLE_IT_MANAGER]["priority"]) - 1


def _check_submitted_positions(
    roles: list[RoleSetupItem], existing_system_slugs: set[str]
) -> None:
    """Refuse what the Positions editor cannot produce (owner decision ONB-7).

    Two things, both checked before anything is written:

    * a ``permissions`` key the editor never renders — the expansion would
      otherwise turn it into a ``{key}.view`` / ``{key}.*`` grant, so a setup
      session could mint ``users.*`` or ``audit.*``;
    * a custom position reusing a built-in position's identifier. The update
      branch keys on the slug, so this used to rewrite the built-in row with
      the custom position's checkboxes and priority; and a custom ``member``
      would take over the baseline every new account is given.
    """
    unknown = sorted(
        {
            module_id
            for role in roles
            for module_id in role.permissions
            if module_id not in ONBOARDING_POSITION_EDITOR_MODULE_IDS
        }
    )
    if unknown:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unknown modules in position permissions: {', '.join(unknown)}",
        )
    reserved = sorted(
        role.name
        for role in roles
        if role.is_custom
        and (role.id in DEFAULT_ROLES or role.id in existing_system_slugs)
    )
    if reserved:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "These custom positions use the name of a built-in position: "
                f"{', '.join(reserved)}. Tick the built-in position instead, "
                "or give the custom one a different name."
            ),
        )


def _stored_priority(role_data: RoleSetupItem, existing: Optional[Any]) -> int:
    """The priority to store; the client's figure is never trusted outright.

    A built-in position keeps the registry's priority (or, for a seeded row
    the registry no longer lists, the row's own) — the same rule
    ``RoleService.update_role`` applies after setup, where a system position's
    priority cannot be changed. Anything the client defines is clamped below
    the System Owner's position.
    """
    if not role_data.is_custom:
        registry = DEFAULT_ROLES.get(role_data.id)
        if registry is not None:
            return int(registry["priority"])
        if existing is not None and existing.priority is not None:
            return int(existing.priority)
    return min(role_data.priority, _custom_priority_ceiling())


@router.post("/session/roles", response_model=RolesSetupResponse)
async def save_session_roles(
    request: Request, data: RolesSetupRequest, db: AsyncSession = Depends(get_db)
):
    """
    Save role configuration during onboarding.

    Creates or updates roles for the organization based on user selections.
    This endpoint should be called after the organization is created.

    The roles data includes:
    - id: Unique identifier (slug) for the role
    - name: Display name
    - description: Role description
    - priority: Role priority (0-100, higher = more authority)
    - permissions: Dictionary of module_id -> {view: bool, manage: bool}
    - is_custom: Whether this is a user-created custom role
    """
    # Validate session
    session = await validate_session(request, db)
    # Two saves at once both delete and re-insert the custom positions, and
    # the second fails on the slug index or a row already deleted: a 500.
    await _lock_onboarding_status(db)

    # Reject once onboarding is complete — the sibling mutations guard on this,
    # but roles/positions did not, so a still-valid session could rewrite org
    # roles after setup with no authenticated-user or permission check.
    guard_service = OnboardingService(db)
    if not await guard_service.needs_onboarding():
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Onboarding has already been completed",
            error_code=ErrorCode.ONBD_ALREADY_COMPLETED,
        )

    # Get organization from session data
    organization_id = None
    if session.data and "department" in session.data:
        organization_id = session.data["department"].get("organization_id")

    if not organization_id:
        # Try to get from onboarding status
        service = OnboardingService(db)
        onboarding_status = await service.get_onboarding_status()
        if onboarding_status and onboarding_status.organization_name:
            from app.models.user import Organization

            result = await db.execute(
                select(Organization).where(
                    Organization.name == onboarding_status.organization_name
                )
            )
            org = result.scalar_one_or_none()
            if org:
                organization_id = str(org.id)

    if not organization_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Organization must be created before configuring roles",
        )

    # Convert role permissions to backend format
    # Frontend sends: { module_id: { view: bool, manage: bool } }
    # Backend stores: ["module.view", "module.manage", ...]
    from sqlalchemy import delete

    from app.models.member_position_term import close_terms_for_positions
    from app.models.user import Role, user_positions

    # Get existing system roles. Read before the delete below (which only
    # touches non-system rows) so the submission is checked before any write.
    system_role_result = await db.execute(
        select(Role).where(
            Role.organization_id == organization_id,
            Role.is_system.is_(True),
        )
    )
    existing_system_roles = {
        role.slug: role for role in system_role_result.scalars().all()
    }
    _check_submitted_positions(data.roles, set(existing_system_roles))

    # Delete existing non-system roles for this organization (custom roles from previous attempts)
    # A bulk delete bypasses the flush hook, so anyone's open term in one of
    # them is closed first; the foreign key would otherwise orphan it.
    await close_terms_for_positions(
        db,
        select(Role.id).where(
            Role.organization_id == organization_id,
            Role.is_system.is_(False),
        ),
    )
    await db.execute(
        delete(Role).where(
            Role.organization_id == organization_id,
            Role.is_system.is_(False),
        )
    )

    created_roles = []
    updated_roles = []

    for role_data in data.roles:
        permission_list = expand_module_checkboxes(role_data.permissions)

        # Check if this is an existing system position
        if role_data.id in existing_system_roles:
            # Update existing system role permissions
            existing_role = existing_system_roles[role_data.id]

            default_perms = DEFAULT_ROLES.get(role_data.id, {}).get("permissions", [])

            # Preserve the wildcard permission for positions that have it in
            # DEFAULT_POSITIONS (e.g. it_manager). The frontend position editor
            # only knows about module-scoped view/manage permissions and cannot
            # represent the backend wildcard "*". Without this guard the
            # it_manager's ["*"] gets overwritten with a granular list
            # that is missing action-specific permissions (users.create,
            # audit.view, etc.), causing 403 errors on System Owner operations.
            if "*" in default_perms:
                permission_list = ["*"]
            else:
                permission_list = _merge_default_permissions(
                    role_data.permissions, default_perms
                )

            existing_role.permissions = permission_list
            existing_role.priority = _stored_priority(role_data, existing_role)
            if role_data.description:
                existing_role.description = role_data.description
            updated_roles.append(role_data.name)
        else:
            # A slug the registry seeds gets the registry's grants, exactly as
            # the update branch above gives them to a row that already exists.
            #
            # The two branches disagreeing is what made `emt` a live disclosure:
            # the wizard offered it, nothing had seeded a row, so this branch
            # stored the editor's checkbox expansion verbatim — a role-type
            # heuristic's output, `reports.view` among it — as an `is_system`
            # row. The registry entry alone does not close that, because an
            # organization created before the entry shipped has no seeded row
            # for a resumed session to update, and lands here.
            #
            # It also recovers what the checkboxes cannot express at all. They
            # only produce `{module}.view`, `{module}.manage`, `{module}.*` and
            # the entries in `_VIEW_IMPLIED_PERMISSIONS`, so a row built from
            # them alone loses every action grant the registry seeds —
            # `scheduling.swap` and the rest.
            # Only for a position the wizard offered, never one the department
            # invented: a custom position that happened to reuse a registry slug
            # is theirs, and its grants are whatever they ticked.
            registry_defaults = (
                []
                if role_data.is_custom
                else DEFAULT_ROLES.get(role_data.id, {}).get("permissions", [])
            )
            if registry_defaults:
                permission_list = (
                    ["*"]
                    if "*" in registry_defaults
                    else _merge_default_permissions(
                        role_data.permissions, registry_defaults
                    )
                )

            new_role = Role(
                organization_id=organization_id,
                name=role_data.name,
                slug=role_data.id,
                description=role_data.description or f"Custom role: {role_data.name}",
                permissions=permission_list,
                # System (undeletable) only for a position the registry defines.
                # The client's is_custom flag alone used to decide this, so any
                # invented slug could be minted as a system row (ONB-7); an
                # unknown non-custom slug — a template a stale draft remembers —
                # is stored as an ordinary position instead.
                is_system=bool(registry_defaults),
                priority=_stored_priority(role_data, None),
                kind=position_kind_for(role_data.id),
            )
            db.add(new_role)
            created_roles.append(role_data.name)

    # A seeded position the wizard did not submit was unticked, and unticking
    # has to mean something. It did not: only non-system rows were deleted
    # above, so an unticked Lieutenant survived setup and went on appearing in
    # every position picker — the wizard showed a checkbox that looked like it
    # removed a position and quietly did not, which is the opposite of letting
    # a department describe the structure it actually has.
    #
    # Three things are never removed this way:
    #   - it_manager, which is the System Owner's own position;
    #   - member, the baseline every account is given;
    #   - any position somebody already holds. During setup that is only the
    #     System Owner, whose positions are both protected, so this is a guard
    #     against a resumed or unusual session rather than an expected case —
    #     but silently stripping a member's access is not a thing to leave to
    #     circumstance.
    submitted_slugs = {role_data.id for role_data in data.roles}
    unticked = [
        role
        for slug, role in existing_system_roles.items()
        if slug not in submitted_slugs and slug not in {ROLE_IT_MANAGER, ROLE_MEMBER}
    ]
    removed_roles: list[str] = []
    retained_roles: list[str] = []
    if unticked:
        held = await db.execute(
            select(user_positions.c.position_id).where(
                user_positions.c.position_id.in_([role.id for role in unticked])
            )
        )
        held_ids = set(held.scalars().all())
        for role in unticked:
            if role.id in held_ids:
                # Reported, not skipped in silence. The endpoint still returns
                # success and the toast still says the configuration was saved,
                # so an administrator who unticked this would otherwise finish
                # setup believing the position was gone -- and go looking for it
                # in a picker where it is still listed.
                retained_roles.append(role.name)
                continue
            await db.delete(role)
            removed_roles.append(role.name)

    # Update session data
    session.data = session.data or {}
    session.data["roles"] = {
        "configured": True,
        "role_count": len(data.roles),
        "roles": [
            {"id": r.id, "name": r.name, "priority": r.priority} for r in data.roles
        ],
        "saved_at": datetime.now(timezone.utc).isoformat(),
    }

    await db.commit()

    return RolesSetupResponse(
        success=True,
        message="Roles configured successfully",
        created=created_roles,
        updated=updated_roles,
        removed=removed_roles,
        retained=retained_roles,
        total_roles=len(data.roles),
    )


@router.post("/session/positions", response_model=PositionsSetupResponse)
async def save_session_positions(
    request: Request, data: PositionsSetupRequest, db: AsyncSession = Depends(get_db)
):
    """
    Save position configuration during onboarding.

    This is the canonical endpoint used by the frontend PositionSetup page.
    It accepts a ``positions`` key and delegates to the same role-creation
    logic used by ``/session/roles``.
    """
    # Delegate to save_session_roles by converting positions -> roles
    roles_request = RolesSetupRequest(roles=data.positions)
    roles_response = await save_session_roles(request, roles_request, db)

    return PositionsSetupResponse(
        success=roles_response.success,
        message=roles_response.message.replace("Roles", "Positions"),
        created=roles_response.created,
        updated=roles_response.updated,
        removed=roles_response.removed,
        retained=roles_response.retained,
        total_positions=roles_response.total_roles,
    )


@router.get("/session/data")
async def get_session_data(request: Request, db: AsyncSession = Depends(get_db)):
    """
    Get current session data (non-sensitive fields only).

    Returns the session data without sensitive information like passwords and API keys.
    """
    # Validate session
    session = await validate_session(request, db)

    # Return safe data (excluding sensitive config details)
    safe_data = {}

    if session.data:
        # Department info is safe
        if "department" in session.data:
            safe_data["department"] = session.data["department"]

        # Only return platform, not full config for sensitive sections
        if "email" in session.data:
            safe_data["email"] = {
                "platform": session.data["email"].get("platform"),
                "configured": True,
            }

        if "file_storage" in session.data:
            safe_data["file_storage"] = {
                "platform": session.data["file_storage"].get("platform"),
                "configured": True,
            }

        if "auth" in session.data:
            safe_data["auth"] = session.data["auth"]

        if "it_team" in session.data:
            safe_data["it_team"] = {
                "members_count": len(session.data["it_team"].get("members", [])),
                "has_backup_access": bool(session.data["it_team"].get("backup_access")),
            }

        if "modules" in session.data:
            safe_data["modules"] = session.data["modules"]

    return {
        "session_id": session.session_id,
        "expires_at": session.expires_at.isoformat(),
        "data": safe_data,
    }


class _ResetRefusedAfterCompletion(Exception):
    """Setup was completed while a reset was waiting for the status lock."""


async def _audit_reset_durably(event_type: str, client_ip: str, message: str) -> None:
    """Write one reset audit event in a transaction of its own, and commit it."""
    from app.core.audit import log_audit_event
    from app.core.database import async_session_factory

    async with async_session_factory() as audit_db:
        entry = await log_audit_event(
            db=audit_db,
            event_type=event_type,
            event_category="onboarding",
            severity="warning",
            ip_address=client_ip,
            event_data={"action": "full_reset", "message": message},
        )
        if entry is None:
            # create_log_entry swallows its own failures and returns None.
            raise RuntimeError(f"audit log refused {event_type}")
        await audit_db.commit()


@router.post("/reset", dependencies=[Depends(_rate_limit_onboarding_reset)])
async def reset_onboarding(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    """
    Reset onboarding and clear all database records.

    WARNING: This is a destructive operation that cannot be undone.
    It will delete all users, organizations, roles, and onboarding data.
    Only allowed while onboarding has not been completed.
    """
    # Verify onboarding has NOT been completed - never allow reset after completion
    service = OnboardingService(db)
    onboarding_status = await service.get_onboarding_status()
    if onboarding_status and onboarding_status.is_completed:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot reset after onboarding is completed. Use the admin panel to manage settings.",
        )

    # Require a valid session — never allow unauthenticated destructive operations
    await validate_session(request, db)

    # Import models for deletion
    from app.models.location import Location

    # OnboardingStatus and OnboardingSessionModel are already imported at module level
    from app.models.user import Organization, Role

    # Once setup has created its system owner, possession of the resumable
    # onboarding cookie is no longer sufficient authority to erase the tenant.
    # Shared with /start's resume path so the two cannot drift apart.
    await _require_owner_authority(
        db,
        current_user,
        "System-owner authentication is required to reset onboarding.",
    )

    # The attempt is recorded and committed in its own transaction before any
    # row is deleted (owner decision ONB-8). Written on the request's session,
    # a failed reset rolled the record of its own attempt back with the data.
    # No durable record, no reset: this is the one operation that erases
    # everything else the audit log could have said.
    client_ip = get_client_ip(request)
    try:
        await _audit_reset_durably(
            "onboarding.reset_initiated",
            client_ip,
            "Onboarding reset initiated - clearing all data",
        )
    except Exception as e:
        logger.error(f"Refusing onboarding reset: audit write failed: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to reset onboarding. Please check the server logs for details.",
        )

    try:
        from sqlalchemy import delete

        from app.core.audit import log_audit_event

        # The check at the top ran before the owner lookup and the audit
        # write, and a Finish in another tab can commit in between; deleting
        # then erases a just-completed install (ONB2-13). Re-check under the
        # status row's lock, which completion takes before its own check.
        # The commit ends the transaction whose REPEATABLE READ snapshot
        # (opened by the owner lookup) predates the lock. The flag is read as
        # a column by the locking statement itself, not through the ORM
        # object loaded at the top (expire_on_commit is off, so that would be
        # handed back stale), and not through get_onboarding_status(), which
        # answers a database error with None: a connection lost here must
        # stop the reset, not read as "not completed" and let it delete.
        await db.commit()
        completed = (
            await db.execute(
                select(OnboardingStatus.is_completed)
                .order_by(OnboardingStatus.created_at.desc())
                .limit(1)
                .with_for_update()
            )
        ).scalar_one_or_none()
        if completed:
            raise _ResetRefusedAfterCompletion()

        # Delete in order to respect foreign key constraints
        # 1. Delete onboarding sessions
        await db.execute(
            delete(OnboardingSessionModel).execution_options(synchronize_session=False)
        )

        # 2. Delete onboarding status
        await db.execute(
            delete(OnboardingStatus).execution_options(synchronize_session=False)
        )

        # 3. Delete the HQ location and facility created during org setup BEFORE
        #    users. Location.created_by -> users.id has no ON DELETE rule (i.e.
        #    RESTRICT), so deleting users while a Location references one would
        #    FK-fail and abort the whole reset. These are otherwise only removed
        #    via the organizations CASCADE (step 7), which runs too late.
        #    Events, training history, meetings, requests and apparatus point
        #    at locations with ON DELETE RESTRICT, so they are let go first;
        #    they are deleted with their organization in step 7 regardless.
        from app.services.location_service import release_location_references

        await release_location_references(db, select(Location.id))
        await db.execute(delete(Location).execution_options(synchronize_session=False))
        await db.execute(delete(Facility).execution_options(synchronize_session=False))

        # 4. Delete user_positions associations (junction table for user-role/position mapping)
        try:
            from sqlalchemy import text

            await db.execute(text("DELETE FROM user_positions"))
        except (ProgrammingError, OperationalError) as e:
            # Only tolerate a genuinely-missing table (MySQL raises
            # ProgrammingError, SQLite OperationalError); any other failure must
            # abort the reset rather than proceed to delete users and FK-fail.
            logger.warning(
                f"Could not delete user_positions (table may not exist yet): {e}"
            )

        # 5. Delete users
        await db.execute(delete(User).execution_options(synchronize_session=False))

        # 6. Delete roles
        await db.execute(delete(Role).execution_options(synchronize_session=False))

        # 7. Delete organizations
        await db.execute(
            delete(Organization).execution_options(synchronize_session=False)
        )

        # Commit all deletions
        await db.commit()

        # The deletions above are already committed and irreversible. A
        # failure to log their completion must not fall into the except
        # block below: that would both report this request as a 500 and
        # write a "reset_failed - nothing was deleted" audit entry (via
        # _audit_reset_durably) that is false — everything WAS deleted.
        # Log-and-continue instead; the response below is accurate either way.
        try:
            await log_audit_event(
                db=db,
                event_type="onboarding.reset_completed",
                event_category="onboarding",
                severity="warning",
                ip_address=client_ip,
                event_data={
                    "action": "full_reset",
                    "message": "Onboarding reset completed - all data cleared successfully",
                },
            )
        except Exception as log_error:
            logger.error(
                f"Onboarding reset succeeded but completion audit log failed: {log_error}"
            )

        # The caller's auth cookies name a user this reset just deleted. Left
        # in place they make every later request fail authentication, and
        # /onboarding/start refuses invalid credentials rather than treating
        # them as anonymous, so the wizard could not begin again.
        from fastapi.responses import JSONResponse

        from app.api.v1.endpoints.auth import _clear_auth_cookies

        reset_response = JSONResponse(
            content={
                "success": True,
                "message": "Onboarding has been reset. All data has been cleared.",
                "next_step": "Navigate to /onboarding/start to begin again",
            }
        )
        _clear_auth_cookies(reset_response)
        return reset_response

    except _ResetRefusedAfterCompletion:
        await db.rollback()
        try:
            await _audit_reset_durably(
                "onboarding.reset_failed",
                client_ip,
                "Onboarding reset refused - setup was completed meanwhile; "
                "nothing was deleted",
            )
        except Exception as audit_error:
            logger.error(
                "Could not record the refused onboarding reset: {}",
                type(audit_error).__name__,
            )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot reset after onboarding is completed. Use the admin panel to manage settings.",
        )

    except Exception as e:
        await db.rollback()
        logger.error(f"Failed to reset onboarding: {e}")
        try:
            await _audit_reset_durably(
                "onboarding.reset_failed",
                client_ip,
                "Onboarding reset failed - nothing was deleted",
            )
        except Exception as audit_error:
            logger.error(f"Could not record the failed onboarding reset: {audit_error}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to reset onboarding. Please check the server logs for details.",
        )
