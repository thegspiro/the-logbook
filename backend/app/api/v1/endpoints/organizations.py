"""
Organizations API Endpoints

Endpoints for organization settings management.
"""

import asyncio
from functools import partial
from typing import Any, Mapping

from fastapi import (
    APIRouter,
    Cookie,
    Depends,
    Header,
    HTTPException,
    Query,
    Request,
    status,
)
from fastapi.responses import Response
from loguru import logger
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import (
    AtStation,
    _collect_user_permissions,
    _has_permission,
    access_token_from,
    ensure_stepup,
    get_current_user,
    request_access_token,
    require_permission,
    require_stepup,
    retained_user_permissions,
    user_has_permission,
)
from app.api.v1.email_test_helper import (
    test_cloudflare_email,
    test_gmail_connection,
    test_microsoft_connection,
    test_smtp_connection,
)
from app.core.audit import log_audit_event
from app.core.config import settings as app_settings
from app.core.database import get_db
from app.core.security_middleware import check_rate_limit, get_client_ip
from app.core.utils import ensure_found, handle_service_errors, safe_error_detail
from app.models.passkey import UserPasskey
from app.models.training import TrainingProgram
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User
from app.schemas.clearance_lapses import ClearanceLapseSettings
from app.schemas.organization import (
    AppearanceSettings,
    AuthServerStatus,
    AuthSettings,
    ClearanceSettings,
    ContactInfoSettings,
    EmailConnectionTestResponse,
    EmailLinkDomainResponse,
    EmailLinkDomainUpdate,
    EmailServiceSettings,
    EnabledModulesResponse,
    FileStorageSettings,
    FileStorageStatusResponse,
    FormsSettings,
    ITTeamSettings,
    ITTeamUpdate,
    MemberDropNotificationSettings,
    MembershipIdSettings,
    ModuleSettingsUpdate,
    OrganizationProfileUpdate,
    OrganizationSettingsResponse,
    OrganizationSettingsUpdate,
    SetupChecklistItem,
    SetupChecklistResponse,
    SuspensionSettings,
    decrypt_settings_secrets,
)
from app.services import file_storage_service as file_storage
from app.services import remote_storage
from app.services.branding_service import reset_branding_cache
from app.services.clearance_lapses import SETTINGS_KEY as LAPSE_SETTINGS_KEY
from app.services.clearance_lapses import (
    LapseKind,
    LapseSettings,
    assert_lapse_requirements,
)
from app.services.clearance_policy import load_clearance_policy
from app.services.member_shift_release_service import (
    release_seats_the_suspension_policy_forbids,
)
from app.services.mfa_policy import is_privileged
from app.services.oauth_service import sso_provider_is_live
from app.services.org_template_service import OrgTemplateService
from app.services.organization_service import OrganizationService
from app.services.upload_scanning import scan_and_validate_logo
from app.utils.email_providers import (
    EMAIL_SECRET_FIELDS,
    REDACTED_SECRET,
    connection_identity,
    normalize_stored_platform,
)
from app.utils.org_scoping import assert_in_org
from app.utils.phone_numbers import validate_member_phone
from app.utils.website_address import validate_website

router = APIRouter()

# Setup checklist items with no measurable completion signal — they ask the
# admin to look something over, and only the admin can say they did. Every
# other item derives completion from entity counts and must not be hand-waved
# complete, so acknowledgment is restricted to this set.
#
# "roles" is here because setup seeds the default positions: a count of them is
# met before anyone has looked at one.
REVIEW_CHECKLIST_KEYS = {"org_settings", "modules", "roles"}

# Modules the setup wizard offers that deliberately get no checklist item of
# their own, and why. Everything else it offers must add one, so a department
# that turns a module on is told what the module still needs before anyone can
# use it — which is how the Department Store and Medical Supplies came to be
# enableable during setup and then silently unusable, with an empty catalog and
# no indication that was the problem.
#
# tests/test_setup_checklist.py holds the partition.
MODULES_WITHOUT_SETUP_CHECKLIST_ITEM: dict[str, str] = {
    "members": "covered by the essential members and member-sign-in items",
    "events": "covered by the essential first-event item",
    "documents": "covered by the essential SOPs and policies item",
    "apparatus": "covered by the essential apparatus item, module on or off",
    "facilities": "covered by the essential stations and locations item",
    "elections": "nothing to configure ahead of time; an election is created when one is called",
    "minutes": "nothing to configure ahead of time; minutes are recorded per meeting",
    "reports": "reads what the other modules record; there is nothing to seed",
}


# The two grants that may write settings (see the PATCH routes below). A
# caller who may write the email section must also read its identifiers, or
# the form loads with the host / account cleared, the identity comparison
# refuses the saved secret, and a save from that form wipes the fields.
_SETTINGS_WRITE_PERMISSIONS = ("settings.manage", "organization.update_settings")


def _administers_settings(user_permissions: set) -> bool:
    return any(
        _has_permission(p, user_permissions) for p in _SETTINGS_WRITE_PERMISSIONS
    )


# Sections OrganizationSettingsResponse does not declare, which its conversion
# from OrganizationSettings would otherwise drop: the model copies only declared
# fields, so the returned dict carried none of these and the screens that read
# them showed built-in defaults (a save from them then wrote those defaults
# over the stored values). Named rather than passed through wholesale, because
# org.settings also holds sections such as the officer directory that this
# endpoint, open to every member, must not hand out.
_PUBLIC_SECTIONS = ("station_mode",)
# Read by the scheduling notifications panel. They carry CC addresses and
# position keys, so only those who may manage settings or scheduling get them.
_NOTIFICATION_SECTIONS = (
    "scheduling",
    "scheduling_assignment",
    "shift_reminders",
    "equipment_check_alerts",
)


def _with_stored_sections(
    body: dict[str, Any],
    settings: Any,
    user_permissions: set,
    at_station: bool = False,
) -> dict[str, Any]:
    stored = settings.model_dump()
    keys = list(_PUBLIC_SECTIONS)
    if _administers_settings(user_permissions) or _has_permission(
        "scheduling.manage", user_permissions
    ):
        keys.extend(_NOTIFICATION_SECTIONS)
    for key in keys:
        if key in stored:
            body[key] = stored[key]
    if at_station:
        # SEC: who is copied is somebody's email address, and the next person
        # at a shared screen could read it. Emptied, so the page still renders.
        for key in _NOTIFICATION_SECTIONS:
            if isinstance(body.get(key), dict) and "cc_emails" in body[key]:
                body[key] = {**body[key], "cc_emails": []}
    return body


@router.get("/settings", response_model=OrganizationSettingsResponse)
async def get_organization_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Get organization settings

    Returns all organization settings including contact info visibility settings.

    **Authentication required**
    """
    org_service = OrganizationService(db)
    settings = await org_service.get_organization_settings(current_user.organization_id)

    # Convert internal model to response schema so we can call .redacted()
    response = OrganizationSettingsResponse.model_validate(
        settings, from_attributes=True
    )

    # SEC: Redact secrets (OAuth client secrets, SMTP passwords, etc.)
    # before returning to the client to prevent credential exfiltration.
    redacted = response.redacted()

    # SEC (ORU-8): this endpoint is open to every authenticated member, so
    # also strip the infrastructure identifiers those secrets authenticate to
    # (mail host, S3 bucket/endpoint, SSO issuer, OAuth tenant/client IDs)
    # unless the caller actually administers settings, and does so from their
    # own device rather than a screen in a shared room.
    user_permissions = _collect_user_permissions(current_user)
    if at_station or not _administers_settings(user_permissions):
        redacted = redacted.without_infrastructure()

    # Returned as a dict, which FastAPI's response_model validation keeps the
    # extra keys of; the conversion above has already dropped them, so the
    # sections the screens read are put back from the service's model.
    return _with_stored_sections(
        redacted.model_dump(), settings, user_permissions, at_station
    )


@router.patch("/settings", response_model=OrganizationSettingsResponse)
async def update_organization_settings(
    settings_update: OrganizationSettingsUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "settings.manage",
            "organization.update_settings",
        )
    ),
    access_token: str | None = Cookie(None),
):
    """
    Update organization settings

    This endpoint requires any of:
    - settings.manage
    - organization.update_settings

    This accepts the full settings body (auth/SSO, SMTP, file-storage, modules,
    IT team). It intentionally does NOT accept the narrow
    `settings.manage_contact_visibility` secretary permission: that permission
    grants only contact-info visibility toggling via `PATCH /settings/contact-info`,
    and allowing it here would let a contact-visibility secretary rewrite auth/SMTP/
    storage secrets and disable modules through the full settings schema.

    **Authentication and permission required**
    """
    org_service = OrganizationService(db)

    # Convert Pydantic model to dict for updating
    settings_dict = settings_update.model_dump(exclude_unset=True)

    # model_dump() already converts nested Pydantic models to dicts,
    # so contact_info_visibility is already in the correct format for JSONB.

    # SEC (USR-13): `auth` and `file_storage` are schema fields here too, and
    # reach the identical OrganizationService.update_organization_settings
    # the dedicated, require_stepup-gated `PATCH /settings/auth` and
    # `PATCH /settings/file-storage` routes use. Without this, a settings.manage
    # holder could change the SSO provider or the file-storage platform through
    # this route and skip the re-verification those two routes already ask for.
    # ensure_stepup (not the require_stepup Depends) is used because the vast
    # majority of saves through this route are low-stakes (modules, forms,
    # membership ID format, ...) and should not all demand a fresh step-up.
    token = request_access_token(request, access_token)
    if "auth" in settings_dict or "file_storage" in settings_dict:
        await ensure_stepup(db, token)

    # Update settings
    async with handle_service_errors("Failed to update organization settings"):
        updated_settings = await org_service.update_organization_settings(
            current_user.organization_id,
            settings_dict,
            may_configure_delegated_email=user_has_permission(
                current_user, "admin.access"
            ),
            confirm_delegated_email_change=lambda: ensure_stepup(db, token),
            may_change_mail_account=user_has_permission(
                current_user, "system.manage_mail_server"
            ),
        )
        # The suspension section can be saved here as well as on its own
        # screen, and either way seats it no longer allows are released.
        if "suspension" in settings_dict:
            await release_seats_the_suspension_policy_forbids(
                db,
                organization_id=str(current_user.organization_id),
                performed_by_id=str(current_user.id),
                performed_by_username=current_user.username,
            )

        await log_audit_event(
            db=db,
            event_type="organization_settings_updated",
            event_category="administration",
            severity="warning",
            event_data={
                "settings_changed": list(settings_dict.keys()),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        # Convert internal model to response schema and redact secrets.
        # Returned as a dict with the stored sections put back (see GET /settings).
        response = OrganizationSettingsResponse.model_validate(
            updated_settings, from_attributes=True
        )
        return _with_stored_sections(
            response.redacted().model_dump(),
            updated_settings,
            _collect_user_permissions(current_user),
        )


@router.patch("/settings/contact-info", response_model=ContactInfoSettings)
async def update_contact_info_settings(
    contact_settings: ContactInfoSettings,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "settings.manage",
            "settings.manage_contact_visibility",
            "organization.update_settings",
        )
    ),
):
    """
    Update contact information visibility settings

    This is a convenience endpoint specifically for updating contact info settings.
    Requires secretary permissions.

    **Authentication and permission required**
    """
    org_service = OrganizationService(db)

    # Update just the contact info visibility settings
    settings_dict = {
        "contact_info_visibility": {
            "enabled": contact_settings.enabled,
            "show_email": contact_settings.show_email,
            "show_phone": contact_settings.show_phone,
            "show_mobile": contact_settings.show_mobile,
        }
    }

    async with handle_service_errors("Failed to update contact info settings"):
        await org_service.update_organization_settings(
            current_user.organization_id, settings_dict
        )

        await log_audit_event(
            db=db,
            event_type="organization_settings_updated",
            event_category="administration",
            severity="warning",
            event_data={
                "settings_changed": ["contact_info_visibility"],
                "contact_info_enabled": contact_settings.enabled,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        return contact_settings


@router.patch("/settings/email", response_model=EmailServiceSettings)
async def update_email_settings(
    email_settings: EmailServiceSettings,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
    authorization: str | None = Header(None),
    access_token: str | None = Cookie(None),
):
    """
    Update email service settings

    Configure the email platform (Gmail, Microsoft 365, self-hosted SMTP)
    and connection details for sending notifications. Changing which server
    or account sends also needs `system.manage_mail_server`; without it, only
    the sender name, the password for the same account and the on/off switch
    can be saved.

    **Authentication and admin permission required**
    """
    org_service = OrganizationService(db)

    # OrganizationService.update_organization_settings refuses an enabled
    # configuration that cannot send (missing App Password, host, ...) with a
    # ValueError, which handle_service_errors returns as a 400 naming the
    # field. It lives there so the full settings PATCH enforces it too.
    settings_dict = {"email_service": email_settings.model_dump(exclude_unset=False)}

    async with handle_service_errors("Failed to update email settings"):
        updated = await org_service.update_organization_settings(
            current_user.organization_id,
            settings_dict,
            may_configure_delegated_email=user_has_permission(
                current_user, "admin.access"
            ),
            # USR-12: re-verify only when the service account is set up or
            # changed; the service decides, as it does the admin check.
            confirm_delegated_email_change=lambda: ensure_stepup(
                db, access_token_from(authorization, access_token)
            ),
            may_change_mail_account=user_has_permission(
                current_user, "system.manage_mail_server"
            ),
        )

        await log_audit_event(
            db=db,
            event_type="organization_settings_updated",
            event_category="administration",
            severity="warning",
            event_data={
                "settings_changed": ["email_service"],
                "email_platform": email_settings.platform,
                "email_enabled": email_settings.enabled,
                # Recorded because the service-account method can send as
                # anyone in the domain; the audit trail should say when a
                # department switched to it.
                "email_auth_method": {
                    "gmail": updated.email_service.google_auth_method,
                    "microsoft": updated.email_service.microsoft_auth_method,
                }.get(updated.email_service.platform),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        # SEC: Redact secrets before returning to the client. Return what was
        # persisted, not what was submitted: the service may have cleared a
        # secret whose connection identity changed, and the form must show
        # that rather than a marker for a password that no longer exists.
        return updated.email_service.redacted()


@router.get("/settings/email/link-domain", response_model=EmailLinkDomainResponse)
async def get_email_link_domain(
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    Report the address that links in outgoing email are built from

    It is the deployment's FRONTEND_URL (or the public ALLOWED_ORIGINS entry
    substituted for a loopback one), unless an IT administrator has saved an
    override with PUT on this path.

    **Authentication and admin permission required**
    """
    return EmailLinkDomainResponse(**app_settings.describe_frontend_url())


async def _audit_link_domain_change(
    db: AsyncSession, current_user: User, previous: str, new: str, action: str
) -> None:
    await log_audit_event(
        db=db,
        event_type="email_link_domain_changed",
        event_category="administration",
        severity="warning",
        event_data={"action": action, "previous_url": previous, "new_url": new},
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.put("/settings/email/link-domain", response_model=EmailLinkDomainResponse)
async def set_email_link_domain(
    update: EmailLinkDomainUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("system.manage_link_domain")),
):
    """
    Change the address that links in outgoing email are built from

    The address must be one this server already accepts traffic on (its
    TRUSTED_HOSTS, or the ALLOWED_ORIGINS hostnames), so it cannot be used to
    send password-reset or ballot links to another site. It overrides
    FRONTEND_URL for the whole deployment until cleared with DELETE.

    **Requires system.manage_link_domain (platform System Owner).**
    """
    from app.core.link_domain_sync import publish_link_domain_invalidation
    from app.services.email_link_domain_service import set_link_domain

    try:
        previous, new = await set_link_domain(
            db, str(current_user.organization_id), update.url, str(current_user.id)
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=safe_error_detail(e))
    await publish_link_domain_invalidation()
    await _audit_link_domain_change(db, current_user, previous, new, "set")
    return EmailLinkDomainResponse(**app_settings.describe_frontend_url())


@router.delete("/settings/email/link-domain", response_model=EmailLinkDomainResponse)
async def clear_email_link_domain(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("system.manage_link_domain")),
):
    """
    Remove a saved email link address and go back to the server's own

    Links are built from FRONTEND_URL (or ALLOWED_ORIGINS) again.

    **Requires system.manage_link_domain (platform System Owner).**
    """
    from app.core.link_domain_sync import publish_link_domain_invalidation
    from app.services.email_link_domain_service import clear_link_domain

    try:
        previous, new = await clear_link_domain(db, str(current_user.organization_id))
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=safe_error_detail(e))
    await publish_link_domain_invalidation()
    await _audit_link_domain_change(db, current_user, previous, new, "cleared")
    return EmailLinkDomainResponse(**app_settings.describe_frontend_url())


# A connection test opens a socket to whatever host the admin typed. The same
# admin can already point the saved configuration anywhere, so this is not a
# new capability, but it is cheap to spam, so it shares the onboarding test's
# per-IP budget.
async def _rate_limit_settings_test_email(request: Request) -> None:
    # lockout_seconds only applies on the in-memory fallback (Redis enforces
    # the window alone); the default 1800 s is an authentication lockout and
    # would block an admin for 30 minutes after five troubleshooting attempts
    # while the UI tells them to wait one. Match the window.
    await check_rate_limit(
        request, scope="settings_test_email", window_seconds=60, lockout_seconds=60
    )


EMAIL_CONNECTION_TEST_TIMEOUT_SECONDS = 30

_REDACTED = REDACTED_SECRET


def _resolve_redacted_secrets(
    submitted: EmailServiceSettings, stored: Mapping[str, Any]
) -> EmailServiceSettings:
    """Substitute the saved secret for each field the client sent as redacted.

    GET /settings hands the form ``••••••••`` for every stored secret, and the
    form sends it straight back. Testing what is saved without retyping the
    password is the whole point of the button, so map the marker back to the
    stored (already decrypted) value before the test runs.

    SEC: only when the submitted connection is the one the secret was saved
    for. The caller cannot read the stored password, and this endpoint
    presents it to whatever server the form names — so a marker paired with a
    different host (or a different account on a preset platform) would hand
    the saved credential to that host. In that case the marker resolves to
    nothing and the test reports the password as missing.
    """
    # The stored platform may be a legacy label the read path presents as
    # selfhosted; compare like with like or an unchanged form never matches.
    stored = normalize_stored_platform(stored)
    if connection_identity(submitted.platform, submitted.model_dump()) != (
        connection_identity(stored.get("platform"), stored)
    ):
        stored = {}
    updates = {}
    # EMAIL_SECRET_FIELDS is the one list of what counts as a secret here; a
    # second copy is what would silently skip a newly added credential,
    # leaving its marker to travel to the provider as a literal password.
    for field in EMAIL_SECRET_FIELDS:
        if getattr(submitted, field) == _REDACTED:
            updates[field] = stored.get(field)
    return submitted.model_copy(update=updates) if updates else submitted


def _smtp_login_incomplete(resolved: EmailServiceSettings) -> bool:
    """A self-hosted username with no password cannot be tested honestly.

    The SMTP helper treats a missing password as "no authentication" and
    reports any reachable server as a success. That is right for a relay that
    takes unauthenticated mail, but a username with no password is a
    credential that could not be restored — the marker was submitted against
    a different server than it was saved for — and a green result would
    misreport the saved configuration.
    """
    return bool(resolved.smtp_user) and not resolved.smtp_password


@router.post("/settings/email/test", response_model=EmailConnectionTestResponse)
async def check_email_settings(
    email_settings: EmailServiceSettings,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
    _rate_limited: None = Depends(_rate_limit_settings_test_email),
):
    """
    Test the email configuration shown on the settings screen without saving it.

    Signs in to the provider's SMTP server (Gmail, Microsoft 365, self-hosted),
    obtains a delegated send token for a Gmail service account, or verifies the
    Cloudflare API token. Redacted secrets are resolved against
    the saved configuration, so an admin can test what is stored.

    **Authentication and admin permission required**
    """
    org_service = OrganizationService(db)
    org = await org_service.get_organization(current_user.organization_id)
    stored_email = {}
    if org and org.settings:
        stored_email = decrypt_settings_secrets(org.settings).get("email_service", {})
    if not isinstance(stored_email, dict):
        stored_email = {}

    resolved = _resolve_redacted_secrets(email_settings, stored_email)
    platform = resolved.platform

    # The test helpers read the onboarding form's camelCase keys.
    config = {
        "fromEmail": resolved.from_email,
        "fromName": resolved.from_name,
        "googleAuthMethod": resolved.google_auth_method,
        "googleAppPassword": resolved.google_app_password,
        "googleServiceAccountKey": resolved.google_service_account_key,
        "microsoftAppPassword": resolved.microsoft_app_password,
        "microsoftAuthMethod": resolved.microsoft_auth_method,
        "microsoftTenantId": resolved.microsoft_tenant_id,
        "microsoftClientId": resolved.microsoft_client_id,
        "microsoftClientSecret": resolved.microsoft_client_secret,
        "smtpHost": resolved.smtp_host,
        "smtpPort": resolved.smtp_port,
        "smtpUsername": resolved.smtp_user,
        "smtpPassword": resolved.smtp_password,
        "smtpEncryption": resolved.smtp_encryption,
        "cloudflareAccountId": resolved.cloudflare_account_id,
        "cloudflareApiToken": resolved.cloudflare_api_token,
    }

    if platform == "gmail":
        test_func = partial(test_gmail_connection, config)
    elif platform == "microsoft":
        test_func = partial(test_microsoft_connection, config)
    elif platform == "cloudflare":
        test_func = partial(test_cloudflare_email, config)
    elif platform == "selfhosted":
        if _smtp_login_incomplete(resolved):
            return EmailConnectionTestResponse(
                success=False,
                message=(
                    "SMTP password is required. A saved password is only "
                    "reused for the server it was saved for; enter the "
                    "password for this server and test again."
                ),
                details={"required": ["smtp_password"]},
            )
        test_func = partial(test_smtp_connection, config)
    else:
        return EmailConnectionTestResponse(
            success=False,
            message=(
                "No email platform selected. Choose Gmail, Microsoft 365, "
                "SMTP (any provider) or Cloudflare before testing."
            ),
        )

    # Every attempt is audited, whichever way it ends: a timed-out or crashed
    # test still contacted a mail server with the department's credentials,
    # and an audit trail that records only the clean outcomes would hide the
    # attempts an investigator most wants to see.
    try:
        async with asyncio.timeout(EMAIL_CONNECTION_TEST_TIMEOUT_SECONDS):
            success, message, details = await asyncio.get_event_loop().run_in_executor(
                None, test_func
            )
        details = details or {}
    except TimeoutError:
        success = False
        message = (
            "Email connection test timed out after "
            f"{EMAIL_CONNECTION_TEST_TIMEOUT_SECONDS} seconds. The mail "
            "server may be unreachable or slow to respond."
        )
        details = {"error": "timeout"}
    except Exception as e:
        logger.error("Error testing email settings: {}", e)
        success = False
        message = safe_error_detail(e, "Failed to test email configuration")
        details = {"error": "internal_error"}

    await log_audit_event(
        db=db,
        event_type="email_settings_tested",
        event_category="administration",
        severity="info",
        event_data={
            "email_platform": platform,
            "success": success,
            "error": details.get("error"),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return EmailConnectionTestResponse(
        success=success, message=message, details=details
    )


@router.patch("/settings/file-storage", response_model=FileStorageSettings)
async def update_file_storage_settings(
    storage_settings: FileStorageSettings,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
    _stepup: User = Depends(require_stepup),
):
    """
    Update file storage settings

    Configure the file storage platform (Google Drive, OneDrive, S3, local)
    and connection details.

    **Authentication and admin permission required**
    """
    org_service = OrganizationService(db)

    settings_dict = {"file_storage": storage_settings.model_dump(exclude_unset=False)}

    async with handle_service_errors("Failed to update file storage settings"):
        await org_service.update_organization_settings(
            current_user.organization_id, settings_dict
        )

        await log_audit_event(
            db=db,
            event_type="organization_settings_updated",
            event_category="administration",
            severity="warning",
            event_data={
                "settings_changed": ["file_storage"],
                "storage_platform": storage_settings.platform,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        # SEC: Redact secrets before returning to the client
        return storage_settings.redacted()


async def _file_storage_status(
    db: AsyncSession, organization_id: Any
) -> FileStorageStatusResponse:
    view = await file_storage.org_storage(organization_id, db)
    activation = view.activation or {}
    platforms = remote_storage.platforms()
    chosen = platforms.get(view.platform)
    location = {
        key: value
        for key, value in activation.items()
        if key
        not in ("platform", "fingerprint", "activated_at", "activated_by", "container")
    }
    return FileStorageStatusResponse(
        platform=view.platform,
        platform_label=chosen.label if chosen else None,
        platform_short_label=chosen.short_label if chosen else None,
        container_noun=chosen.container_noun if chosen else None,
        # Records written before the platform-neutral rename name only the
        # bucket.
        container=activation.get("container") or activation.get("bucket"),
        platform_connectable=chosen is not None,
        available_platforms=list(remote_storage.labels().values()),
        new_files_go_to=view.writes_to or "local",
        location=location,
        bucket=activation.get("bucket"),
        endpoint_url=activation.get("endpoint_url"),
        activated_at=activation.get("activated_at"),
        changed_since_test=view.changed_since_test,
        problem=view.problems.get(view.platform),
        s3_problem=view.problems.get("s3"),
        private_endpoints_allowed=app_settings.S3_ALLOW_PRIVATE_ENDPOINT,
        allowed_s3_endpoints=app_settings.get_s3_allowed_endpoints(),
    )


@router.get("/settings/file-storage/status", response_model=FileStorageStatusResponse)
async def get_file_storage_status(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    Where new files are stored for this department, and why

    Local disk until a connection test passes with the settings saved now for
    a platform this installation can connect to (see
    `POST /settings/file-storage/activate`).

    **Authentication and admin permission required**
    """
    return await _file_storage_status(db, current_user.organization_id)


async def _rate_limit_settings_test_storage(request: Request) -> None:
    # Each attempt makes signed requests to the department's endpoint; the
    # window matches the email test's so a troubleshooting admin is not
    # locked out for longer than the UI says.
    await check_rate_limit(
        request, scope="settings_test_storage", window_seconds=60, lockout_seconds=60
    )


async def _activate(db: AsyncSession, current_user: User) -> FileStorageStatusResponse:
    try:
        view = await file_storage.activate_remote(
            db, current_user.organization_id, current_user.id
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=safe_error_detail(exc))
    status_view = await _file_storage_status(db, current_user.organization_id)
    await log_audit_event(
        db=db,
        event_type=f"file_storage_{view.writes_to}_activated",
        event_category="administration",
        severity="warning",
        event_data=dict(status_view.location),
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return status_view


async def _deactivate(
    db: AsyncSession, current_user: User
) -> FileStorageStatusResponse:
    before = await file_storage.org_storage(current_user.organization_id, db)
    async with handle_service_errors("Failed to change where files are stored"):
        await file_storage.deactivate_remote(db, current_user.organization_id)
    status_view = await _file_storage_status(db, current_user.organization_id)
    platform = (before.activation or {}).get("platform") or before.platform
    await log_audit_event(
        db=db,
        event_type=f"file_storage_{platform}_deactivated",
        event_category="administration",
        severity="warning",
        event_data={},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return status_view


@router.post(
    "/settings/file-storage/activate", response_model=FileStorageStatusResponse
)
async def activate_file_storage(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
    _rate_limited: None = Depends(_rate_limit_settings_test_storage),
):
    """
    Test the saved settings for the chosen platform and, if they work, store
    new files there

    Writes a small test file, reads it back and removes it. Only when all
    three succeed does the department switch; on any failure nothing changes.
    Files already on local disk stay there and keep working.

    **Authentication and admin permission required**
    """
    return await _activate(db, current_user)


@router.post(
    "/settings/file-storage/deactivate", response_model=FileStorageStatusResponse
)
async def deactivate_file_storage(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    Store new files on local disk again

    Files already in the remote store stay there and are still served from it.

    **Authentication and admin permission required**
    """
    return await _deactivate(db, current_user)


@router.post(
    "/settings/file-storage/s3/activate", response_model=FileStorageStatusResponse
)
async def activate_s3_file_storage(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
    _rate_limited: None = Depends(_rate_limit_settings_test_storage),
):
    """
    The S3-era name of `POST /settings/file-storage/activate`, kept so a
    client written against it keeps working

    **Authentication and admin permission required**
    """
    return await _activate(db, current_user)


@router.post(
    "/settings/file-storage/s3/deactivate", response_model=FileStorageStatusResponse
)
async def deactivate_s3_file_storage(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    The S3-era name of `POST /settings/file-storage/deactivate`, kept so a
    client written against it keeps working

    **Authentication and admin permission required**
    """
    return await _deactivate(db, current_user)


@router.get("/settings/auth/server-status", response_model=AuthServerStatus)
async def get_auth_server_status(
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    Report which single sign-on providers this server is set up for

    The credentials are server environment settings, so this answers with a
    yes or no per provider and never with a value. Unlike the sign-in page's
    `/auth/oauth-config` it does not depend on which provider is saved, so the
    settings screen can say what choosing one would do before it is saved.

    **Authentication and admin permission required**
    """
    return AuthServerStatus(
        google=sso_provider_is_live("google"),
        microsoft=sso_provider_is_live("microsoft"),
        authentik=sso_provider_is_live("authentik"),
    )


@router.patch("/settings/auth", response_model=AuthSettings)
async def update_auth_settings(
    auth_settings: AuthSettings,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
    _stepup: User = Depends(require_stepup),
):
    """
    Update authentication settings

    Configure the authentication provider (Google OAuth, Microsoft Azure AD,
    Authentik SSO, or local passwords).

    **Authentication and admin permission required**
    """
    org_service = OrganizationService(db)

    settings_dict = {"auth": auth_settings.model_dump(exclude_unset=True)}

    async with handle_service_errors("Failed to update auth settings"):
        updated_settings = await org_service.update_organization_settings(
            current_user.organization_id, settings_dict
        )

        await log_audit_event(
            db=db,
            event_type="organization_settings_updated",
            event_category="administration",
            severity="warning",
            event_data={
                "settings_changed": ["auth"],
                "auth_provider": updated_settings.auth.provider,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        return updated_settings.auth


@router.patch("/settings/appearance", response_model=AppearanceSettings)
async def update_appearance_settings(
    appearance_settings: AppearanceSettings,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    Update department-wide presentation settings

    Currently the navigation layout, which applies to every member rather than
    to the browser that set it.

    **Authentication and admin permission required**
    """
    org_service = OrganizationService(db)

    settings_dict = {"appearance": appearance_settings.model_dump(exclude_unset=False)}

    async with handle_service_errors("Failed to update appearance settings"):
        await org_service.update_organization_settings(
            current_user.organization_id, settings_dict
        )

        await log_audit_event(
            db=db,
            event_type="organization_settings_updated",
            event_category="administration",
            severity="info",
            event_data={
                "settings_changed": ["appearance"],
                "navigation_layout": appearance_settings.navigation_layout,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        return appearance_settings


@router.patch("/settings/suspension", response_model=SuspensionSettings)
async def update_suspension_settings(
    suspension_settings: SuspensionSettings,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "settings.manage", "organization.update_settings", "members.manage"
        )
    ),
):
    """
    Update what a suspension stops a member from doing

    Three switches, each off by default: suspended members may sign in (to
    their own records only, with no officer permissions), may attend training
    and events, and may be scheduled for shifts. The whole section is written
    on every save, so an omitted switch is turned off rather than left as it
    was.

    Open to ``members.manage`` as well as the settings grants: whoever runs
    the roster is who suspends members, and the screen sits in Members
    Settings beside leave of absence.

    This endpoint requires any of:
    - settings.manage
    - organization.update_settings
    - members.manage

    **Authentication and permission required**
    """
    org_service = OrganizationService(db)

    settings_dict = {"suspension": suspension_settings.model_dump(exclude_unset=False)}

    async with handle_service_errors("Failed to update suspension settings"):
        await org_service.update_organization_settings(
            current_user.organization_id, settings_dict
        )
        await release_seats_the_suspension_policy_forbids(
            db,
            organization_id=str(current_user.organization_id),
            performed_by_id=str(current_user.id),
            performed_by_username=current_user.username,
        )

        await log_audit_event(
            db=db,
            event_type="organization_settings_updated",
            event_category="administration",
            severity="warning",
            event_data={
                "settings_changed": ["suspension"],
                **settings_dict["suspension"],
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        return suspension_settings


@router.get("/settings/clearance-lapses", response_model=ClearanceLapseSettings)
async def get_clearance_lapse_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "settings.manage",
            "organization.update_settings",
            "members.manage",
            "members.confirm_clearance",
        )
    ),
):
    """
    Which lapses count against a member's clearance to staff

    As the daily run reads them, defaults included.

    This endpoint requires any of:
    - settings.manage
    - organization.update_settings
    - members.manage
    - members.confirm_clearance

    **Authentication and permission required**
    """
    org = await db.get(Organization, str(current_user.organization_id))
    return ClearanceLapseSettings.from_stored(
        LapseSettings.from_settings(org.settings if org else None)
    )


@router.patch("/settings/clearance-lapses", response_model=ClearanceLapseSettings)
async def update_clearance_lapse_settings(
    lapse_settings: ClearanceLapseSettings,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "settings.manage", "organization.update_settings", "members.manage"
        )
    ),
):
    """
    Update which lapses count against a member's clearance to staff

    The whole section is written on every save. Turning a lapse off withdraws
    its warnings and proposals with the next daily run; a member an officer
    already marked not cleared stays so. A date a member was already given is
    never brought forward. Saving with automatic return on also needs
    `members.confirm_clearance`; turning it off does not.

    This endpoint requires any of:
    - settings.manage
    - organization.update_settings
    - members.manage

    **Authentication and permission required**
    """
    org_id = str(current_user.organization_id)
    # With automatic return on, no officer stands between these rules and a
    # member's clearance: a held member could turn it on once their lapse is
    # fixed, or loosen the rule that holds them, and so clear themselves.
    if lapse_settings.automatic_return and not user_has_permission(
        current_user, "members.confirm_clearance"
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="While members are cleared as soon as everything is fixed, "
            "only someone who confirms clearance can change these settings.",
        )
    stored = lapse_settings.model_dump(mode="json")
    async with handle_service_errors("Failed to update clearance settings"):
        await assert_lapse_requirements(
            db,
            org_id,
            {
                LapseKind.CERTIFICATION: lapse_settings.certification.requirement_ids,
                LapseKind.TRAINING: lapse_settings.training.requirement_ids,
                LapseKind.ACTIVITY: lapse_settings.activity.requirement_ids,
            },
        )
        await OrganizationService(db).save_clearance_lapses(org_id, stored)
        await log_audit_event(
            db=db,
            event_type="organization_settings_updated",
            event_category="administration",
            severity="warning",
            event_data={"settings_changed": [LAPSE_SETTINGS_KEY], **stored},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return lapse_settings


@router.patch("/settings/clearance", response_model=ClearanceSettings)
async def update_clearance_settings(
    clearance_settings: ClearanceSettings,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "settings.manage", "organization.update_settings", "members.manage"
        )
    ),
):
    """
    Update what each reason for being not cleared to staff stops, whether new
    probationary members start not cleared, and which training programs clear
    a member who is still in training

    Only what is sent is written. A crew seat is not a switch: every reason but leave always
    stops one. A change applies to what members do from then on; seats and
    replies they already hold are left alone. Adding a training program also
    needs `members.confirm_clearance`; taking one off does not.

    This endpoint requires any of:
    - settings.manage
    - organization.update_settings
    - members.manage

    **Authentication and permission required**
    """
    org_service = OrganizationService(db)
    stored = clearance_settings.model_dump(mode="json", exclude_unset=True)

    async with handle_service_errors("Failed to update clearance settings"):
        # A program deleted since it was chosen is still in the list a save
        # sends back, so only a new choice is checked.
        org_id = str(current_user.organization_id)
        known = (await load_clearance_policy(db, org_id)).clearing_program_ids
        added = [
            program_id
            for program_id in clearance_settings.clearing_program_ids
            if str(program_id) not in known
        ]
        # Completing a chosen program ends a hold, so whoever could choose one
        # and mark it complete could clear anybody.
        if added and not user_has_permission(current_user, "members.confirm_clearance"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only someone who confirms clearance can add a training "
                "program that clears a member. You can take one off.",
            )
        for program_id in added:
            await assert_in_org(
                db,
                TrainingProgram,
                program_id,
                current_user.organization_id,
                label="Training program",
            )
        await org_service.update_organization_settings(
            current_user.organization_id,
            {"clearance": stored},
            may_choose_clearing_programs=True,
        )
        await log_audit_event(
            db=db,
            event_type="organization_settings_updated",
            event_category="administration",
            severity="warning",
            event_data={"settings_changed": ["clearance"], **stored},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        policy = await load_clearance_policy(db, org_id)
        return ClearanceSettings.model_validate(policy.as_settings())


@router.get(
    "/settings/member-drop-notifications",
    response_model=MemberDropNotificationSettings,
)
async def get_member_drop_notification_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "settings.manage", "organization.update_settings", "members.manage"
        )
    ),
):
    """
    Who is copied on the property return email when a member leaves

    Kept off the settings every member can read, because it lists addresses.

    **Requires settings.manage, organization.update_settings or members.manage**
    """
    settings = await OrganizationService(db).get_organization_settings(
        current_user.organization_id
    )
    return settings.member_drop_notifications


@router.patch(
    "/settings/member-drop-notifications",
    response_model=MemberDropNotificationSettings,
)
async def update_member_drop_notification_settings(
    drop_settings: MemberDropNotificationSettings,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "settings.manage", "organization.update_settings", "members.manage"
        )
    ),
):
    """
    Update who is copied on the property return email when a member leaves

    The whole section is written on every save, so an omitted field goes back
    to its default rather than being left as it was.

    **Requires settings.manage, organization.update_settings or members.manage**
    """
    org_service = OrganizationService(db)
    settings_dict = {"member_drop_notifications": drop_settings.model_dump()}

    async with handle_service_errors("Failed to update departure email settings"):
        updated = await org_service.update_organization_settings(
            current_user.organization_id, settings_dict
        )
        await log_audit_event(
            db=db,
            event_type="organization_settings_updated",
            event_category="administration",
            severity="warning",
            event_data={
                "settings_changed": ["member_drop_notifications"],
                "cc_roles": drop_settings.cc_roles,
                "cc_email_count": len(drop_settings.cc_emails),
                "include_personal_email": drop_settings.include_personal_email,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return updated.member_drop_notifications


@router.patch("/settings/forms", response_model=FormsSettings)
async def update_forms_settings(
    forms_settings: FormsSettings,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    Update the department's Forms settings

    Currently the websites allowed to show the department's forms in an
    iframe. Each must be an exact https origin; the list replaces the stored
    one.

    **Authentication and admin permission required**
    """
    org_service = OrganizationService(db)

    settings_dict = {"forms": forms_settings.model_dump(exclude_unset=False)}

    async with handle_service_errors("Failed to update forms settings"):
        await org_service.update_organization_settings(
            current_user.organization_id, settings_dict
        )

        # Which sites may frame the department's forms is a security setting,
        # so the list itself is recorded, not just the fact of a change.
        await log_audit_event(
            db=db,
            event_type="organization_settings_updated",
            event_category="administration",
            severity="info",
            event_data={
                "settings_changed": ["forms"],
                "embed_allowed_origins": forms_settings.embed_allowed_origins,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        return forms_settings


@router.get("/settings/it-team", response_model=ITTeamSettings)
async def get_it_team_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    Get the department's IT & Backup Contacts

    The people emailed whenever a member asks to reset their password, and the
    backup recovery details given during setup.

    **Authentication and admin permission required**
    """
    async with handle_service_errors("Failed to load the IT contacts"):
        return await OrganizationService(db).get_it_team_settings(
            current_user.organization_id
        )


@router.patch("/settings/it-team", response_model=ITTeamSettings)
async def update_it_team_settings(
    it_team: ITTeamUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    Update the department's IT & Backup Contacts

    Every contact listed is emailed whenever a member asks to reset their
    password. The list sent replaces the stored one, so a contact left out
    stops receiving those notices.

    **Authentication and admin permission required**
    """
    org_service = OrganizationService(db)
    stored = it_team.model_dump()

    async with handle_service_errors("Failed to update the IT contacts"):
        await org_service.update_organization_settings(
            current_user.organization_id, {"it_team": stored}
        )

        # Who is told about password resets is a security setting. The count is
        # recorded rather than the contacts' names and addresses.
        await log_audit_event(
            db=db,
            event_type="organization_settings_updated",
            event_category="administration",
            severity="info",
            event_data={
                "settings_changed": ["it_team"],
                "it_contact_count": len(it_team.members),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        return await org_service.get_it_team_settings(current_user.organization_id)


@router.patch("/settings/membership-id", response_model=MembershipIdSettings)
async def update_membership_id_settings(
    membership_id_settings: MembershipIdSettings,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.edit", "organization.update_settings")
    ),
):
    """
    Update membership ID number settings

    Configure whether membership IDs are enabled, auto-generated, and their
    format: a pattern of literal text and the tokens {SEQ} (required), {PREFIX},
    {YYYY} and {YY}, the counter, and whether it restarts each calendar or
    fiscal year.

    **Authentication and permission required**
    """
    org_service = OrganizationService(db)

    # Every schema field, and nothing else: the settings merge is deep, so the
    # generator's counter_year, which the schema leaves out, is kept as stored.
    settings_dict = {"membership_id": membership_id_settings.model_dump(mode="json")}

    async with handle_service_errors("Failed to update membership ID settings"):
        await org_service.update_organization_settings(
            current_user.organization_id, settings_dict
        )

        await log_audit_event(
            db=db,
            event_type="organization_settings_updated",
            event_category="administration",
            severity="warning",
            event_data={
                "settings_changed": ["membership_id"],
                "membership_id_enabled": membership_id_settings.enabled,
                "membership_id_pattern": membership_id_settings.pattern,
                "membership_id_reset_yearly": membership_id_settings.reset_yearly,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        return membership_id_settings


@router.get("/modules", response_model=EnabledModulesResponse)
async def get_enabled_modules(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get enabled modules for the current organization

    Returns the list of module IDs that are enabled for this organization.
    This is used to conditionally display module-specific UI components.

    **Authentication required**
    """
    org_service = OrganizationService(db)
    return await org_service.get_enabled_modules(current_user.organization_id)


@router.patch("/modules", response_model=EnabledModulesResponse)
async def update_module_settings(
    module_update: ModuleSettingsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    Update module settings for the current organization

    Enable or disable optional modules. Essential modules (members, events,
    documents, roles, settings) are always enabled and cannot be disabled.

    Configurable modules:
    - training: Training & Certifications
    - inventory: Equipment & Inventory
    - scheduling: Scheduling & Shifts
    - apparatus: Apparatus Management
    - communications: Communications
    - elections: Elections & Voting
    - minutes: Meeting Minutes
    - reports: Reports & Analytics
    - notifications: In-App Notifications (bell, inbox, push, rules)
    - forms: Custom Forms
    - integrations: External Integrations
    - facilities: Facilities Management
    - incidents: Incidents & Reports
    - hr_payroll: HR & Payroll
    - grants: Grants & Fundraising
    - prospective_members: Prospective Members Pipeline
    - public_info: Public Information

    **Authentication and admin permission required**
    """
    org_service = OrganizationService(db)

    # Convert to dict, excluding unset values
    module_updates = module_update.model_dump(exclude_unset=True)

    async with handle_service_errors("Failed to update module settings"):
        result = await org_service.update_module_settings(
            current_user.organization_id, module_updates
        )

        await log_audit_event(
            db=db,
            event_type="organization_settings_updated",
            event_category="administration",
            severity="warning",
            event_data={
                "settings_changed": ["modules"],
                "module_updates": module_updates,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        return result


@router.get("/settings/membership-id", response_model=MembershipIdSettings)
async def get_membership_id_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get membership ID settings for the organization.

    **Authentication required**
    """
    org_service = OrganizationService(db)
    return await org_service.get_membership_id_settings(current_user.organization_id)


@router.get("/settings/membership-id/preview")
async def preview_next_membership_id(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Preview the next membership ID that would be assigned without incrementing.

    ``next_id`` is null unless auto-generation is on, since otherwise nothing
    is assigned automatically; Add Member reads it to decide whether the
    Membership Number field may be left blank.

    **Authentication required**
    """
    org_service = OrganizationService(db)
    membership_id_settings = await org_service.get_membership_id_settings(
        current_user.organization_id
    )
    if not membership_id_settings.enabled:
        return {"enabled": False, "next_id": None}

    async with handle_service_errors("Failed to preview the next membership ID"):
        next_id = await org_service.preview_next_membership_id(
            current_user.organization_id
        )
    return {"enabled": True, "next_id": next_id}


@router.get("/setup-checklist", response_model=SetupChecklistResponse)
async def get_setup_checklist(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get the department setup checklist with completion status.

    Queries entity counts to determine which setup steps have been completed.
    Used by the Department Setup page to guide administrators through
    post-onboarding configuration.

    **Authentication required**
    """
    from app.models.apparatus import Apparatus
    from app.models.document import Document, DocumentStatus
    from app.models.email_template import MessageHistory, MessageHistoryStatus
    from app.models.event import Event
    from app.models.forms import Form
    from app.models.inventory import MEDICAL_ITEM_TYPES, InventoryCategory
    from app.models.location import Location
    from app.models.membership_pipeline import MembershipPipeline
    from app.models.notification import NotificationChannel, NotificationLog
    from app.models.public_portal import PublicPortalConfig
    from app.models.storefront import StoreProduct, StoreProductStatus
    from app.models.training import (
        BasicApparatus,
        ShiftTemplate,
        TrainingCourse,
        TrainingRequirement,
    )

    org_id = str(current_user.organization_id)

    # Run all counts in parallel-ish (sequential awaits, but fast DB queries)
    # Current members only, as Platform Analytics counts them: a retired,
    # dropped or deleted account is not on the roster, and counting it could
    # mark the sign-in step done on the strength of people who have left.
    current_member = (
        User.organization_id == org_id,
        User.deleted_at.is_(None),
        User.status.in_(ACTIVE_ACCOUNT_STATUSES),
    )
    member_count = (
        await db.execute(select(func.count()).select_from(User).where(*current_member))
    ).scalar() or 0

    # Members who have actually signed in at least once. Adding a member row is
    # not the same as that member having working access, and the gap between the
    # two is the most common "we set it up but nobody uses it" failure.
    signed_in_count = (
        await db.execute(
            select(func.count())
            .select_from(User)
            .where(*current_member, User.last_login_at.isnot(None))
        )
    ).scalar() or 0

    # The step asks for the administrators, so one member with MFA must not
    # finish it. Who counts is the sign-in policy's own answer. A passkey is a
    # second factor as much as the authenticator app is.
    has_passkey = select(UserPasskey.id).where(UserPasskey.user_id == User.id).exists()
    mfa_status = (
        await db.execute(
            select(User, or_(User.mfa_enabled.is_(True), has_passkey))
            .options(selectinload(User.positions))
            .where(*current_member)
        )
    ).all()
    administrators_enrolled = [
        bool(enrolled)
        for member, enrolled in mfa_status
        if is_privileged(retained_user_permissions(member))
    ]

    # Count from both BasicApparatus and full Apparatus tables
    basic_apparatus_count = (
        await db.execute(
            select(func.count())
            .select_from(BasicApparatus)
            .where(
                BasicApparatus.organization_id == org_id,
                BasicApparatus.is_active == True,
            )  # noqa: E712
        )
    ).scalar() or 0

    full_apparatus_count = 0
    try:
        full_apparatus_count = (
            await db.execute(
                select(func.count())
                .select_from(Apparatus)
                .where(
                    Apparatus.organization_id == org_id,
                    Apparatus.is_archived == False,
                )  # noqa: E712
            )
        ).scalar() or 0
    except Exception as e:
        logger.warning(f"Failed to query full apparatus count for setup checklist: {e}")

    apparatus_count = basic_apparatus_count + full_apparatus_count

    location_count = (
        await db.execute(
            select(func.count())
            .select_from(Location)
            .where(
                Location.organization_id == org_id, Location.is_active == True
            )  # noqa: E712
        )
    ).scalar() or 0

    shift_template_count = (
        await db.execute(
            select(func.count())
            .select_from(ShiftTemplate)
            .where(
                ShiftTemplate.organization_id == org_id, ShiftTemplate.is_active == True
            )  # noqa: E712
        )
    ).scalar() or 0

    course_count = (
        await db.execute(
            select(func.count())
            .select_from(TrainingCourse)
            .where(TrainingCourse.organization_id == org_id)
        )
    ).scalar() or 0

    requirement_count = (
        await db.execute(
            select(func.count())
            .select_from(TrainingRequirement)
            .where(TrainingRequirement.organization_id == org_id)
        )
    ).scalar() or 0

    # Non-medical only. Medical stock shares this catalog, separated by item
    # type, and the ordinary inventory API excludes MEDICAL_ITEM_TYPES from
    # every list it serves — so counting them here reported a department "done"
    # on the gear item on the strength of categories the gear page never shows,
    # which is the opposite of what a checklist is for.
    inventory_category_count = (
        await db.execute(
            select(func.count())
            .select_from(InventoryCategory)
            .where(
                InventoryCategory.organization_id == org_id,
                InventoryCategory.active == True,  # noqa: E712
                InventoryCategory.item_type.notin_(MEDICAL_ITEM_TYPES),
            )
        )
    ).scalar() or 0

    # The other half of that split.
    medical_category_count = (
        await db.execute(
            select(func.count())
            .select_from(InventoryCategory)
            .where(
                InventoryCategory.organization_id == org_id,
                InventoryCategory.active == True,  # noqa: E712
                InventoryCategory.item_type.in_(MEDICAL_ITEM_TYPES),
            )
        )
    ).scalar() or 0

    # A published product, not a draft: an order window over a catalog of
    # drafts opens a store with nothing in it.
    # Turning Public Information on publishes nothing: the portal has its own
    # switch and serves data only when both are on, so the step is done once
    # the department has switched it on.
    public_portal_enabled = False
    try:
        public_portal_enabled = bool(
            (
                await db.execute(
                    select(PublicPortalConfig.enabled).where(
                        PublicPortalConfig.organization_id == org_id
                    )
                )
            ).scalar()
        )
    except Exception as e:
        logger.warning(
            "Failed to read the public portal switch for setup checklist: {}", e
        )

    store_product_count = 0
    try:
        store_product_count = (
            await db.execute(
                select(func.count())
                .select_from(StoreProduct)
                .where(
                    StoreProduct.organization_id == org_id,
                    StoreProduct.status == StoreProductStatus.ACTIVE,
                )
            )
        ).scalar() or 0
    except Exception as e:
        logger.warning(f"Failed to query store product count for setup checklist: {e}")

    form_count = 0
    try:
        form_count = (
            await db.execute(
                select(func.count())
                .select_from(Form)
                .where(Form.organization_id == org_id)
            )
        ).scalar() or 0
    except Exception as e:
        logger.warning(f"Failed to query form count for setup checklist: {e}")

    pipeline_count = 0
    try:
        pipeline_count = (
            await db.execute(
                select(func.count())
                .select_from(MembershipPipeline)
                .where(
                    MembershipPipeline.organization_id == org_id,
                    MembershipPipeline.is_active == True,
                )  # noqa: E712
            )
        ).scalar() or 0
    except Exception as e:
        logger.warning(f"Failed to query pipeline count for setup checklist: {e}")

    document_count = (
        await db.execute(
            select(func.count())
            .select_from(Document)
            .where(
                Document.organization_id == org_id,
                Document.status == DocumentStatus.ACTIVE,
            )
        )
    ).scalar() or 0

    event_count = (
        await db.execute(
            select(func.count())
            .select_from(Event)
            .where(Event.organization_id == org_id)
        )
    ).scalar() or 0

    # A configured email service is not a working one — SMTP hosts reject,
    # API keys expire, and departments discover it when the first reminder
    # never arrives. Count messages the mailer confirmed it delivered.
    delivered_email_count = (
        await db.execute(
            select(func.sum(MessageHistory.recipient_count)).where(
                MessageHistory.organization_id == org_id,
                MessageHistory.status == MessageHistoryStatus.SENT,
            )
        )
    ).scalar() or 0
    if not delivered_email_count:
        # The email history is cleared after 90 days by default, and reminder
        # rows in the notification log are kept. A quiet quarter must not
        # reopen a step the department has finished.
        delivered_email_count = (
            await db.execute(
                select(func.count())
                .select_from(NotificationLog)
                .where(
                    NotificationLog.organization_id == org_id,
                    NotificationLog.channel == NotificationChannel.EMAIL,
                    NotificationLog.delivered.is_(True),
                )
            )
        ).scalar() or 0

    # Get organization settings for email/module info
    org_service = OrganizationService(db)
    settings = await org_service.get_organization_settings(current_user.organization_id)
    enabled_modules = settings.modules.get_enabled_modules()
    email_configured = settings.email_service.enabled
    acknowledged = set(settings.setup.acknowledged)

    # Build the checklist items
    items = [
        SetupChecklistItem(
            key="members",
            title="Add Department Members",
            description="Import or manually add your department roster. Members need accounts to use the system.",
            path="/members/admin",
            category="essential",
            is_complete=member_count > 1,
            count=member_count,
            required=True,
        ),
        SetupChecklistItem(
            key="roles",
            title="Review Roles & Permissions",
            description="Verify role assignments and fine-tune permissions for each role in your department.",
            path="/settings/roles",
            category="essential",
            is_complete="roles" in acknowledged,
            count=0,
            required=True,
            kind="review",
        ),
        SetupChecklistItem(
            key="apparatus",
            title="Set Up Apparatus & Vehicles",
            description="Define your apparatus with unit numbers, types, and crew positions for shift staffing.",
            path=(
                "/apparatus-basic"
                if "apparatus" not in enabled_modules
                else "/apparatus"
            ),
            category="essential",
            is_complete=apparatus_count > 0,
            count=apparatus_count,
            required=True,
        ),
        SetupChecklistItem(
            key="locations",
            title="Set Up Stations & Locations",
            description="Add your stations and rooms for event check-in, scheduling, and resource management.",
            path="/locations" if "facilities" not in enabled_modules else "/facilities",
            category="essential",
            is_complete=location_count > 0,
            count=location_count,
            required=True,
        ),
        SetupChecklistItem(
            key="org_settings",
            title="Review Organization Settings",
            description="Verify the department name, logo, timezone, contact details and addresses.",
            path="/settings",
            category="essential",
            is_complete="org_settings" in acknowledged,
            count=0,
            required=True,
            kind="review",
        ),
        SetupChecklistItem(
            key="modules",
            title="Review Enabled Modules",
            description="Enable the modules your department needs: training, scheduling, inventory, forms, and more.",
            path="/settings?tab=modules",
            category="essential",
            is_complete="modules" in acknowledged,
            count=len(enabled_modules),
            required=True,
            kind="review",
        ),
        SetupChecklistItem(
            key="members_signed_in",
            title="Get Members Signed In",
            description="Send member logins and confirm they can sign in. Adding a member to the roster does not give them access on its own.",
            path="/members/admin",
            category="essential",
            is_complete=signed_in_count > 1,
            count=signed_in_count,
            required=True,
        ),
        SetupChecklistItem(
            key="documents",
            title="Upload SOPs & Policies",
            description="Add your standard operating procedures, bylaws, and policy documents so members can find them in one place.",
            path="/documents",
            category="essential",
            is_complete=document_count > 0,
            count=document_count,
            required=True,
        ),
        SetupChecklistItem(
            key="events",
            title="Schedule Your First Event",
            description="Create a drill, business meeting, or training so members have something to RSVP to and check in against.",
            path="/events",
            category="essential",
            is_complete=event_count > 0,
            count=event_count,
            required=True,
        ),
        SetupChecklistItem(
            key="mfa",
            title="Enable Multi-Factor Authentication",
            description="Every administrator needs MFA or a passkey on their own account. This system holds protected health information, and admin accounts are the highest-value target.",
            path="/account?tab=security",
            category="essential",
            is_complete=bool(administrators_enrolled) and all(administrators_enrolled),
            count=sum(administrators_enrolled),
            required=True,
        ),
    ]

    # Module-specific items (only shown if module is enabled)
    if "scheduling" in enabled_modules:
        items.append(
            SetupChecklistItem(
                key="scheduling",
                title="Create Shift Templates",
                description="Define reusable shift templates (Day Shift, Night Shift, etc.) for faster schedule building.",
                # The templates screen itself; "/scheduling" is the week
                # calendar, which has no way to create one (workflow review W06).
                path="/scheduling/admin/planning/templates",
                category="scheduling",
                is_complete=shift_template_count > 0,
                count=shift_template_count,
                required=False,
            )
        )

    if "training" in enabled_modules:
        items.append(
            SetupChecklistItem(
                key="training",
                title="Set Up Training Courses & Requirements",
                description="Create training courses, set certification requirements, and define expiration periods.",
                path="/training/admin",
                category="training",
                is_complete=course_count > 0,
                count=course_count,
                required=False,
            )
        )
        items.append(
            SetupChecklistItem(
                key="training_requirements",
                title="Add Training Requirements",
                description="Define mandatory training requirements such as state certifications, NFPA standards, and department-specific courses.",
                path="/training/admin?page=setup&tab=requirements",
                category="training",
                is_complete=requirement_count > 0,
                count=requirement_count,
                required=False,
            )
        )

    if "inventory" in enabled_modules:
        items.append(
            SetupChecklistItem(
                key="inventory",
                title="Set Up Inventory Categories",
                description="Create equipment categories (PPE, tools, uniforms, etc.) so items can be tracked and assigned to members.",
                path="/inventory/admin",
                category="inventory",
                is_complete=inventory_category_count > 0,
                count=inventory_category_count,
                required=False,
            )
        )

    if "medical_supplies" in enabled_modules:
        items.append(
            SetupChecklistItem(
                key="medical_supplies",
                title="Set Up Medical Supply Categories",
                description=(
                    "Create the categories your EMS stock is tracked under, so "
                    "supplies can be received with lot numbers and expiration dates."
                ),
                path="/medical-supplies/categories",
                category="inventory",
                is_complete=medical_category_count > 0,
                count=medical_category_count,
                required=False,
            )
        )

    if "storefront" in enabled_modules:
        items.append(
            SetupChecklistItem(
                key="storefront",
                title="Add Products to the Department Store",
                description=(
                    "Publish the apparel and gear members can order. An order "
                    "window over an empty catalog opens a store with nothing in it."
                ),
                path="/inventory/admin/store",
                category="storefront",
                is_complete=store_product_count > 0,
                count=store_product_count,
                required=False,
            )
        )

    if "public_info" in enabled_modules:
        items.append(
            SetupChecklistItem(
                key="public_info",
                title="Set Up the Public Portal",
                description=(
                    "Choose what the public pages show and switch the portal on. "
                    "Turning on Public Information alone publishes nothing."
                ),
                path="/admin/public-portal",
                category="public_info",
                is_complete=public_portal_enabled,
                required=False,
            )
        )

    if "forms" in enabled_modules:
        items.append(
            SetupChecklistItem(
                key="forms",
                title="Create Custom Forms",
                description="Build forms for shift checkouts, equipment inspections, surveys, and other data collection.",
                path="/forms",
                category="forms",
                is_complete=form_count > 0,
                count=form_count,
                required=False,
            )
        )

    if "notifications" in enabled_modules:
        items.append(
            SetupChecklistItem(
                key="email",
                title="Configure & Verify Email Delivery",
                description=(
                    "Set up your email service, then send a test message to confirm it "
                    "actually delivers before members start relying on reminders."
                    if not email_configured
                    else "Email is configured. Send a test message to confirm it delivers."
                ),
                # The Email section; bare "/settings" opens the Profile section
                # (workflow review W06).
                path="/settings?tab=email",
                category="notifications",
                is_complete=email_configured and delivered_email_count > 0,
                count=delivered_email_count,
                required=False,
            )
        )

    if "prospective_members" in enabled_modules:
        items.append(
            SetupChecklistItem(
                key="pipeline",
                title="Configure Prospective Members Pipeline",
                description="Define the stages applicants go through from initial interest to full membership.",
                path="/prospective-members/settings",
                category="prospective_members",
                is_complete=pipeline_count > 0,
                count=pipeline_count,
                required=False,
            )
        )

    if "integrations" in enabled_modules:
        from app.api.v1.endpoints.integrations import (
            _effective_enabled,
            _effective_status,
        )
        from app.models.integration import Integration

        # The same reading as the Integrations page's Active tile, through the
        # same helpers, so the two screens cannot disagree about a department.
        integration_rows = (
            (
                await db.execute(
                    select(Integration).where(Integration.organization_id == org_id)
                )
            )
            .scalars()
            .all()
        )
        active_integration_count = sum(
            1
            for row in integration_rows
            if _effective_status(row) == "connected" and _effective_enabled(row)
        )
        items.append(
            SetupChecklistItem(
                key="integrations",
                title="Set Up Integrations",
                description="Connect the outside services your department uses, such as a calendar feed, Slack or a webhook.",
                path="/integrations",
                category="integrations",
                is_complete=active_integration_count > 0,
                count=active_integration_count,
                required=False,
            )
        )

    completed_count = sum(1 for item in items if item.is_complete)

    return SetupChecklistResponse(
        items=items,
        completed_count=completed_count,
        total_count=len(items),
        enabled_modules=enabled_modules,
    )


@router.post("/setup-checklist/{item_key}/acknowledge")
async def acknowledge_setup_checklist_item(
    item_key: str,
    acknowledged: bool = True,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    Mark a review-type setup checklist item as reviewed (or clear that mark).

    Only items with `kind == "review"` can be acknowledged. Items whose
    completion is derived from entity counts must be completed by doing the
    work, not by asserting it was done.

    **Requires `settings.manage`**
    """
    if item_key not in REVIEW_CHECKLIST_KEYS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"'{item_key}' is not a review checklist item. "
                "Only review items can be acknowledged."
            ),
        )

    org_service = OrganizationService(db)
    # Locked (Pitfall #27): the list written back is built from this read, so
    # an unlocked one -- the request's snapshot -- lost an item acknowledged
    # by a save committed meanwhile.
    settings = await org_service.get_organization_settings(
        current_user.organization_id, for_update=True
    )

    keys = set(settings.setup.acknowledged)
    if acknowledged:
        keys.add(item_key)
    else:
        keys.discard(item_key)

    updated = await org_service.update_organization_settings(
        current_user.organization_id,
        {"setup": {"acknowledged": sorted(keys)}},
    )

    return {
        "item_key": item_key,
        "acknowledged": item_key in updated.setup.acknowledged,
    }


@router.get("/address")
async def get_organization_address(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Return the organization's physical/mailing address.
    Used by the location wizard to pre-fill the single-station address.
    """
    from app.models.user import Organization

    result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    org = result.scalar_one_or_none()
    if not org:
        return {"address": "", "city": "", "state": "", "zip": ""}

    # Prefer physical address; fall back to mailing address
    if org.physical_address_line1 and not org.physical_address_same:
        return {
            "address": org.physical_address_line1 or "",
            "city": org.physical_city or "",
            "state": org.physical_state or "",
            "zip": org.physical_zip or "",
        }
    return {
        "address": org.mailing_address_line1 or "",
        "city": org.mailing_city or "",
        "state": org.mailing_state or "",
        "zip": org.mailing_zip or "",
    }


@router.get("/profile")
async def get_organization_profile(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get organization profile details (name, timezone, logo, contact, address).
    Accessible by any authenticated user.
    """
    from app.models.user import Organization

    result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    org = ensure_found(result.scalar_one_or_none(), "Organization")

    return {
        "name": org.name,
        "short_name": org.short_name or "",
        "timezone": org.timezone or "America/New_York",
        "phone": org.phone or "",
        "email": org.email or "",
        "website": org.website or "",
        "county": org.county or "",
        "founded_year": org.founded_year,
        "logo": org.logo,
        "mailing_address": {
            "line1": org.mailing_address_line1 or "",
            "line2": org.mailing_address_line2 or "",
            "city": org.mailing_city or "",
            "state": org.mailing_state or "",
            "zip": org.mailing_zip or "",
        },
        "physical_address_same": (
            org.physical_address_same if org.physical_address_same is not None else True
        ),
        "physical_address": {
            "line1": org.physical_address_line1 or "",
            "line2": org.physical_address_line2 or "",
            "city": org.physical_city or "",
            "state": org.physical_state or "",
            "zip": org.physical_zip or "",
        },
    }


@router.patch("/profile")
async def update_organization_profile(
    updates: OrganizationProfileUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    Update organization profile details.
    Requires settings.manage permission.
    """

    from app.models.user import Organization

    result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    org = ensure_found(result.scalar_one_or_none(), "Organization")

    # Apply validated scalar fields (only those explicitly provided)
    update_data = updates.model_dump(
        exclude_unset=True, exclude={"mailing_address", "physical_address"}
    )

    # Checked here rather than on the schema because a value sent back exactly
    # as stored is accepted: the Settings screen sends the whole profile.
    for field, label, check in (
        ("phone", "Phone", validate_member_phone),
        ("website", "Website", validate_website),
    ):
        if field in update_data:
            try:
                update_data[field] = check(update_data[field], getattr(org, field))
            except ValueError as e:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST, detail=f"{label}: {e}"
                ) from e

    # A new logo goes through the same validation onboarding applies: PNG or
    # JPEG only, bounded size and dimensions, re-encoded to strip anything
    # riding along in the file. Emails, app icons and the login page all
    # render from this column, so an unusable value here is a broken image
    # in every one of them — and an external address could not be served
    # through the email logo route at all.
    #
    # Only when it changed: the Settings screen sends the whole profile on
    # every save, so validating an unchanged logo would lock a department
    # whose stored logo predates this check out of saving its own name.
    new_logo = update_data.get("logo")
    if new_logo and new_logo != org.logo:
        if new_logo.lower().startswith(("http://", "https://")):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Upload the logo as a PNG or JPEG file rather than a link.",
            )
        # Scanned, then decoded and re-encoded by Pillow off the event loop.
        update_data["logo"] = await scan_and_validate_logo(
            db, new_logo, user=current_user
        )

    for field, value in update_data.items():
        setattr(org, field, value)

    # Handle mailing address
    if updates.mailing_address is not None:
        addr = updates.mailing_address.model_dump(exclude_unset=True)
        field_map = {
            "line1": "mailing_address_line1",
            "line2": "mailing_address_line2",
            "city": "mailing_city",
            "state": "mailing_state",
            "zip": "mailing_zip",
        }
        for key, value in addr.items():
            setattr(org, field_map[key], value)

    # Handle physical address
    if updates.physical_address is not None:
        addr = updates.physical_address.model_dump(exclude_unset=True)
        field_map = {
            "line1": "physical_address_line1",
            "line2": "physical_address_line2",
            "city": "physical_city",
            "state": "physical_state",
            "zip": "physical_zip",
        }
        for key, value in addr.items():
            setattr(org, field_map[key], value)

    await db.commit()
    await db.refresh(org)

    if "logo" in update_data:
        # The installed app's icons are rendered from this column and cached
        # for a minute, so a chief who uploads a crest and immediately
        # reinstalls the app would otherwise be served the old one. This clears
        # only THIS worker's cache — the others fall out on the same short TTL,
        # which is why the TTL is short rather than this being the mechanism.
        reset_branding_cache()

    # Also update localStorage branding for the caller
    await log_audit_event(
        db=db,
        event_type="organization.profile_updated",
        event_category="administration",
        severity="info",
        event_data={
            "fields_changed": list(updates.model_dump(exclude_unset=True).keys())
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return {
        "name": org.name,
        "short_name": org.short_name or "",
        "timezone": org.timezone or "America/New_York",
        "phone": org.phone or "",
        "email": org.email or "",
        "website": org.website or "",
        "county": org.county or "",
        "founded_year": org.founded_year,
        "logo": org.logo,
        "mailing_address": {
            "line1": org.mailing_address_line1 or "",
            "line2": org.mailing_address_line2 or "",
            "city": org.mailing_city or "",
            "state": org.mailing_state or "",
            "zip": org.mailing_zip or "",
        },
        "physical_address_same": (
            org.physical_address_same if org.physical_address_same is not None else True
        ),
        "physical_address": {
            "line1": org.physical_address_line1 or "",
            "line2": org.physical_address_line2 or "",
            "city": org.physical_city or "",
            "state": org.physical_state or "",
            "zip": org.physical_zip or "",
        },
    }


@router.get("/template/export")
async def export_department_template(
    modules: str | None = Query(
        None,
        description="Comma-separated module names to export; all when omitted.",
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("organization.template.manage")),
) -> Response:
    """
    Export this department's structural template as a downloadable ``.zip``.

    Restricted to the System Owner (``organization.template.manage``). Contains
    configuration/definitions only — no members, PHI, history, or secrets — and
    is always scoped to the caller's own organization.
    """
    module_names: set[str] | None = None
    if modules:
        module_names = {m.strip() for m in modules.split(",") if m.strip()}

    service = OrgTemplateService(db)
    async with handle_service_errors("Failed to export department template"):
        zip_bytes, filename, manifest = await service.export_template(
            str(current_user.organization_id), module_names
        )
        await log_audit_event(
            db=db,
            event_type="organization_template_exported",
            event_category="administration",
            severity="warning",
            event_data={
                "modules": manifest.get("modules"),
                "tables": manifest.get("tables", {}),
                "data_sha256": manifest.get("data_sha256"),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return Response(
            content=zip_bytes,
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )


@router.get("/retention-policy")
async def get_retention_policy(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    The organization's records-retention schedule: every managed record
    class with its default, floor, and effective setting. Documents and
    meeting minutes are deliberately not auto-deleted — see
    retention_service.py for the rationale.
    """
    from app.models.user import Organization
    from app.services.retention_service import RetentionService

    org = ensure_found(
        await db.get(Organization, str(current_user.organization_id)), "Organization"
    )
    return RetentionService(db).get_policy(org)


@router.put("/retention-policy/{record_class}")
async def set_retention_policy(
    record_class: str,
    request: Request,
    days: int | None = Query(
        default=None,
        ge=0,
        description="Retention in days; omit for keep-forever",
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    Set one record class's retention. Enforced daily by the
    retention_enforcement task; class floors prevent accidental
    short-retention foot-guns.
    """
    from app.models.user import Organization
    from app.services.retention_service import RetentionService

    # Locked and refreshed: the policy is written back as the whole settings
    # document, and a copy read unlocked put back whatever another settings
    # save had changed in the meantime (the ORU2-13 class).
    org = ensure_found(
        await db.get(
            Organization,
            str(current_user.organization_id),
            with_for_update=True,
            populate_existing=True,
        ),
        "Organization",
    )

    try:
        result = await RetentionService(db).set_policy(org, record_class, days)
    except ValueError as e:
        from fastapi import HTTPException
        from fastapi import status as http_status

        raise HTTPException(status_code=http_status.HTTP_400_BAD_REQUEST, detail=str(e))

    await log_audit_event(
        db=db,
        event_type="retention_policy_updated",
        event_category="security",
        severity="info",
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
        ip_address=get_client_ip(request),
        event_data={"record_class": record_class, "days": days},
    )
    await db.commit()
    return result
