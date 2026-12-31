"""
Organization Pydantic Schemas

Request and response schemas for organization-related endpoints.
"""

import re
from datetime import datetime
from enum import Enum
from typing import Any, Dict, List, Literal, Optional
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    TypeAdapter,
    field_validator,
    model_validator,
)

from app.core.constants import ADMIN_NOTIFY_ROLE_SLUGS
from app.schemas.base import UTCResponseBase
from app.schemas.column_bounds import INT32_MAX, INT32_MIN
from app.services.clearance_policy import (
    CHOICES,
    ClearanceActivity,
    ClearancePolicy,
    ClearanceReason,
)
from app.utils import membership_numbers
from app.utils.embed_origins import MAX_EMBED_ORIGINS, normalize_embed_origin
from app.utils.mileage_rate import parse_mileage_rate
from app.utils.minutes_settings import quorum_rule_problem
from app.utils.website_address import validate_website


class OrganizationTypeEnum(str, Enum):
    """Organization/Department type"""

    FIRE_DEPARTMENT = "fire_department"
    EMS_ONLY = "ems_only"
    FIRE_EMS_COMBINED = "fire_ems_combined"


class IdentifierTypeEnum(str, Enum):
    """Type of department identifier used"""

    FDID = "fdid"
    STATE_ID = "state_id"
    DEPARTMENT_ID = "department_id"


class AddressSchema(BaseModel):
    """Address schema for mailing and physical addresses"""

    line1: str = Field(..., min_length=1, max_length=255)
    line2: Optional[str] = Field(None, max_length=255)
    city: str = Field(..., min_length=1, max_length=100)
    state: str = Field(..., min_length=2, max_length=50)
    zip_code: str = Field(..., min_length=5, max_length=20)
    country: str = Field(default="USA", max_length=100)

    @field_validator("zip_code")
    @classmethod
    def validate_zip(cls, v: str) -> str:
        """Validate ZIP code format"""
        v = v.strip()
        # Allow US ZIP (12345 or 12345-6789) or Canadian postal codes
        if not re.match(r"^(\d{5}(-\d{4})?|[A-Za-z]\d[A-Za-z] ?\d[A-Za-z]\d)$", v):
            raise ValueError("Invalid ZIP/postal code format")
        return v


class ContactInfoSettings(BaseModel):
    """Settings for controlling member contact information visibility"""

    enabled: bool = Field(
        default=False, description="Whether to show contact information on member list"
    )
    show_email: bool = Field(default=True, description="Show email addresses")
    show_phone: bool = Field(default=True, description="Show phone numbers")
    show_mobile: bool = Field(default=True, description="Show mobile phone numbers")


def _redact(value: Optional[str]) -> Optional[str]:
    """Redact a secret value for safe API responses. Returns None if unset, '••••••••' if set."""
    if not value:
        return None
    return "••••••••"


# SEC: Fields that contain secrets and must be encrypted at rest.
# Used by encrypt_settings_secrets / decrypt_settings_secrets in the service layer.
_EMAIL_SECRET_FIELDS = frozenset(
    {
        "google_app_password",
        "google_service_account_key",
        "microsoft_app_password",
        "microsoft_client_secret",
        "smtp_password",
        "cloudflare_api_token",
    }
)

# Gmail OAuth client credentials collected by earlier versions. Nothing ever
# sent through them — the sender only speaks SMTP — so they were dropped from
# EmailServiceSettings (2026-09-03). Rows written before then still carry the
# keys, encrypted; they are ignored on read and pruned on the next write so a
# dead client secret does not sit in the database forever.
#
# The three Microsoft names that were pruned alongside these are back as real
# fields: Exchange Online is retiring Basic auth for SMTP AUTH, so the client
# credentials flow is now a supported way to send, and it needs exactly the
# tenant, client and secret an app registration issues. Migration
# e3a9c1d5b7f2 still deletes the values it found — they belonged to an OAuth
# path that could not send — and it must, so a department re-enters
# credentials rather than inheriting ones no administrator has looked at
# since. A row it cleared reads back as App Password, because
# microsoft_auth_method is absent there.
_LEGACY_EMAIL_OAUTH_FIELDS = frozenset(
    {
        "google_client_id",
        "google_client_secret",
    }
)

_FILE_STORAGE_SECRET_FIELDS = frozenset(
    {
        "google_drive_service_account_key",
        "google_drive_client_secret",
        "onedrive_client_secret",
        "s3_secret_access_key",
    }
)

# Prefix that marks a value as already encrypted (avoids double-encryption)
_ENC_PREFIX = "enc:"


def encrypt_settings_secrets(settings_dict: dict) -> dict:
    """
    Encrypt secret fields inside email_service / file_storage sub-dicts
    before persisting to the database JSON column.

    Idempotent: already-encrypted values (prefixed with 'enc:') are skipped.
    Redacted placeholder values ('••••••••') are also skipped so PATCH
    operations that echo back the redacted response don't overwrite the
    real encrypted value.
    """
    from app.core.security import encrypt_data

    result = {**settings_dict}

    for section_key, secret_fields in [
        ("email_service", _EMAIL_SECRET_FIELDS),
        ("file_storage", _FILE_STORAGE_SECRET_FIELDS),
    ]:
        section = result.get(section_key)
        if not isinstance(section, dict):
            continue
        section = {**section}
        for field in secret_fields:
            val = section.get(field)
            if not val or not isinstance(val, str):
                continue
            # Skip already-encrypted, redacted, or empty values
            if val.startswith(_ENC_PREFIX) or val == "••••••••":
                continue
            section[field] = _ENC_PREFIX + encrypt_data(val)
        result[section_key] = section

    return result


def decrypt_settings_secrets(settings_dict: dict) -> dict:
    """
    Decrypt secret fields inside email_service / file_storage sub-dicts
    after reading from the database JSON column.

    Backward-compatible: plaintext values (without the 'enc:' prefix)
    are returned as-is so existing installations keep working.
    """
    from app.core.security import decrypt_data

    result = {**settings_dict}

    for section_key, secret_fields in [
        ("email_service", _EMAIL_SECRET_FIELDS),
        ("file_storage", _FILE_STORAGE_SECRET_FIELDS),
    ]:
        section = result.get(section_key)
        if not isinstance(section, dict):
            continue
        section = {**section}
        for field in secret_fields:
            val = section.get(field)
            if not val or not isinstance(val, str):
                continue
            if val.startswith(_ENC_PREFIX):
                try:
                    section[field] = decrypt_data(val[len(_ENC_PREFIX) :])
                except Exception:
                    # Decryption failed — return raw value so the admin can
                    # see there's a problem rather than silently swallowing it
                    pass
        result[section_key] = section

    return result


class EmailServiceSettings(BaseModel):
    """Settings for organization email service configuration.

    Gmail and Microsoft 365 are plain SMTP submission behind an App Password:
    the account address is ``from_email`` and the provider's host, port and
    encryption are fixed (``app.utils.email_providers``), so those two
    platforms store only the password. ``smtp_*`` is for self-hosted servers.
    """

    enabled: bool = Field(
        default=False,
        description="Whether to use organization-specific email configuration",
    )
    platform: str = Field(
        default="other",
        description="Email platform: gmail, microsoft, selfhosted, cloudflare, other",
    )
    # Cloudflare Email Service
    cloudflare_account_id: Optional[str] = Field(
        None, description="Cloudflare account ID"
    )
    cloudflare_api_token: Optional[str] = Field(
        None, description="Cloudflare API token with email sending permission"
    )
    # Gmail / Google Workspace — signs in to smtp.gmail.com as from_email with
    # an App Password, or sends through the Gmail API as from_email with a
    # domain-wide delegated service account (Workspace only).
    google_auth_method: str = Field(
        default="app_password",
        description="Gmail authentication: app_password or service_account",
    )
    google_app_password: Optional[str] = Field(
        None, description="Google App Password for the sending account"
    )
    google_service_account_key: Optional[str] = Field(
        None,
        description=(
            "Google service account JSON key with domain-wide delegation for "
            "the gmail.send scope"
        ),
    )
    # Derived from google_service_account_key on every validation, never
    # stored as an independent choice: the key is redacted on read, and this
    # is the value an administrator has to authorize in the Admin console.
    google_service_account_client_id: Optional[str] = Field(
        None,
        description=(
            "Client ID of the saved service account key, for the Google Admin "
            "console's domain-wide delegation screen. Read-only."
        ),
    )
    # Microsoft 365 — signs in to smtp.office365.com as from_email, with
    # either an App Password (Basic auth) or an app-registration token.
    microsoft_auth_method: str = Field(
        default="app_password",
        description="Microsoft 365 SMTP authentication: app_password or oauth",
    )
    microsoft_app_password: Optional[str] = Field(
        None, description="Microsoft 365 App Password for the sending mailbox"
    )
    microsoft_tenant_id: Optional[str] = Field(
        None, description="Entra ID directory (tenant) ID for OAuth submission"
    )
    microsoft_client_id: Optional[str] = Field(
        None, description="Entra ID application (client) ID for OAuth submission"
    )
    microsoft_client_secret: Optional[str] = Field(
        None, description="Entra ID client secret for OAuth submission"
    )
    # Self-hosted SMTP
    smtp_host: Optional[str] = Field(None, description="SMTP server hostname")
    smtp_port: int = Field(default=587, ge=1, le=65535, description="SMTP server port")
    smtp_user: Optional[str] = Field(None, description="SMTP username")
    smtp_password: Optional[str] = Field(None, description="SMTP password")
    smtp_encryption: str = Field(
        default="tls", description="SMTP encryption: tls, ssl, none"
    )
    # Common
    from_email: Optional[str] = Field(None, description="From email address")
    from_name: Optional[str] = Field(None, description="From name")
    # Derived from smtp_encryption / the platform preset, never stored as an
    # independent choice — see _derive_use_tls.
    use_tls: bool = Field(
        default=True,
        description=(
            "Whether the connection is encrypted. Derived from the effective "
            "encryption; set smtp_encryption to change it."
        ),
    )

    @model_validator(mode="after")
    def _derive_use_tls(self) -> "EmailServiceSettings":
        """Make ``use_tls`` report the encryption the sender will actually use.

        It was a switch with no reader (CLAUDE.md pitfall 19): stored by
        onboarding, present in the API response and the frontend type, and
        consulted by nothing — ``smtp_encryption`` (or the platform preset)
        is what ``_smtp_connect`` acts on. Left settable it could disagree
        with the transport and describe a plaintext connection as encrypted.

        Wiring a second reader would create two authorities for one decision,
        so it is a projection of the one that already exists instead
        (pitfall 29). Kept in the schema rather than deleted because it is in
        the response shape of ``GET /organizations/settings`` and removing it
        would be a breaking API change for no gain.
        """
        from app.utils.email_providers import resolve_smtp_settings

        resolved = resolve_smtp_settings(self.model_dump())
        self.use_tls = resolved["encryption"] != "none"
        return self

    @model_validator(mode="after")
    def _derive_service_account_client_id(self) -> "EmailServiceSettings":
        """Report the saved key's client ID, whatever a caller submitted.

        Reads validate the decrypted key, so this is the stored key's ID; a
        write that echoes the redaction marker derives None here and the read
        that follows the write reports the real one.
        """
        from app.utils.google_oauth import service_account_client_id

        self.google_service_account_client_id = service_account_client_id(
            self.google_service_account_key
        )
        return self

    @field_validator("platform")
    @classmethod
    def _validate_platform(cls, value: str) -> str:
        from app.utils.email_providers import EMAIL_PLATFORMS

        if value not in EMAIL_PLATFORMS:
            raise ValueError(f"platform must be one of: {', '.join(EMAIL_PLATFORMS)}")
        return value

    @field_validator("microsoft_auth_method", mode="before")
    @classmethod
    def _validate_microsoft_auth_method(cls, value: Any) -> str:
        """Settle the method, defaulting a stored null to App Password.

        Rows written before OAuth existed have no method and authenticate
        with a password; reads rebuild every stored section through this
        schema, so a null has to land on the behaviour that row already has.
        """
        from app.utils.email_providers import MICROSOFT_AUTH_METHODS

        if value is None or value == "":
            return "app_password"
        if not isinstance(value, str) or value not in MICROSOFT_AUTH_METHODS:
            raise ValueError(
                "microsoft_auth_method must be one of: "
                f"{', '.join(MICROSOFT_AUTH_METHODS)}"
            )
        return value

    @field_validator("google_auth_method", mode="before")
    @classmethod
    def _validate_google_auth_method(cls, value: Any) -> str:
        """Settle the method, defaulting a stored null to App Password.

        The same reasoning as the Microsoft method: rows written before the
        service account existed have no method and sign in with a password.
        """
        from app.utils.email_providers import GOOGLE_AUTH_METHODS

        if value is None or value == "":
            return "app_password"
        if not isinstance(value, str) or value not in GOOGLE_AUTH_METHODS:
            raise ValueError(
                "google_auth_method must be one of: "
                f"{', '.join(GOOGLE_AUTH_METHODS)}"
            )
        return value

    def redacted(self) -> "EmailServiceSettings":
        """Return a copy with secret fields replaced by redaction markers."""
        copied: EmailServiceSettings = self.model_copy(
            update={
                "google_app_password": _redact(self.google_app_password),
                "google_service_account_key": _redact(self.google_service_account_key),
                "microsoft_app_password": _redact(self.microsoft_app_password),
                "microsoft_client_secret": _redact(self.microsoft_client_secret),
                "smtp_password": _redact(self.smtp_password),
                "cloudflare_api_token": _redact(self.cloudflare_api_token),
            }
        )
        return copied

    def without_infrastructure(self) -> "EmailServiceSettings":
        """Drop identifiers that describe the deployment, not the department."""
        copied: EmailServiceSettings = self.model_copy(
            update=dict.fromkeys(
                (
                    "smtp_host",
                    "smtp_user",
                    "cloudflare_account_id",
                    "microsoft_tenant_id",
                    "microsoft_client_id",
                    "google_service_account_client_id",
                ),
                None,
            )
        )
        return copied


class EmailConnectionTestResponse(BaseModel):
    """Outcome of an email connection test run from the settings screen."""

    success: bool
    message: str
    details: Dict[str, Any] = Field(default_factory=dict)


class EmailLinkDomainSource(str, Enum):
    """Where the address emailed links are built from came from."""

    FRONTEND_URL = "frontend_url"
    ALLOWED_ORIGINS = "allowed_origins"
    UNRESOLVED_LOOPBACK = "unresolved_loopback"
    OVERRIDE = "override"


class EmailLinkDomainResponse(BaseModel):
    """The deployment-wide address every emailed link is built from.

    It comes from the FRONTEND_URL environment variable unless an IT
    administrator has saved an override (``source == "override"``), in which
    case ``deployment_url`` is what the environment would otherwise give.
    """

    effective_url: str
    configured_url: str
    deployment_url: str
    override_url: Optional[str] = None
    source: EmailLinkDomainSource
    is_loopback: bool
    is_private_network: bool = Field(
        False,
        description=(
            "The address only resolves inside a local network (a private IP, "
            ".local and similar, or a bare hostname), so emailed links fail "
            "for anyone reading away from the station"
        ),
    )
    is_https: bool
    email_enabled: bool
    allowed_hosts: List[str] = Field(default_factory=list)


class EmailLinkDomainUpdate(BaseModel):
    """An administrator's choice of address for emailed links."""

    url: str = Field(..., min_length=1, max_length=255)


class FileStorageSettings(BaseModel):
    """Settings for organization file storage configuration"""

    platform: str = Field(
        default="local",
        description="File storage platform: googledrive, onedrive, s3, local, other",
    )
    # Google Drive (decision 32): a service account writing to a Shared Drive.
    google_drive_service_account_key: Optional[str] = Field(
        None,
        description=(
            "The service account's JSON key, as Google downloads it; "
            "encrypted at rest and never returned"
        ),
    )
    google_drive_shared_drive_id: Optional[str] = Field(
        None, description="The Shared Drive the service account was added to"
    )
    google_drive_folder_id: Optional[str] = Field(
        None, description="A folder in that Shared Drive for new files (optional)"
    )
    # Read by nothing, and accepted only so a client written before the
    # service-account change can still save the form.
    google_drive_client_id: Optional[str] = Field(
        None, description="Unused: Google Drive signs in with a service account"
    )
    google_drive_client_secret: Optional[str] = Field(
        None, description="Unused: Google Drive signs in with a service account"
    )
    # OneDrive / SharePoint
    onedrive_tenant_id: Optional[str] = Field(
        None, description="Microsoft 365 Tenant ID"
    )
    onedrive_client_id: Optional[str] = Field(
        None, description="OneDrive OAuth Client ID"
    )
    onedrive_client_secret: Optional[str] = Field(
        None, description="OneDrive OAuth Client Secret"
    )
    sharepoint_site_url: Optional[str] = Field(None, description="SharePoint site URL")
    # Amazon S3
    s3_access_key_id: Optional[str] = Field(None, description="AWS S3 Access Key ID")
    s3_secret_access_key: Optional[str] = Field(
        None, description="AWS S3 Secret Access Key"
    )
    s3_bucket_name: Optional[str] = Field(None, description="S3 bucket name")
    s3_region: Optional[str] = Field(None, description="AWS region")
    s3_endpoint_url: Optional[str] = Field(
        None, description="Custom S3 endpoint (for MinIO)"
    )
    # Local storage
    local_storage_path: Optional[str] = Field(
        None, description="Local file storage path"
    )

    def redacted(self) -> "FileStorageSettings":
        """Return a copy with secret fields replaced by redaction markers."""
        copied: FileStorageSettings = self.model_copy(
            update={
                "google_drive_service_account_key": _redact(
                    self.google_drive_service_account_key
                ),
                "google_drive_client_secret": _redact(self.google_drive_client_secret),
                "onedrive_client_secret": _redact(self.onedrive_client_secret),
                "s3_secret_access_key": _redact(self.s3_secret_access_key),
            }
        )
        return copied

    def without_infrastructure(self) -> "FileStorageSettings":
        """Drop identifiers that describe the deployment, not the department."""
        copied: FileStorageSettings = self.model_copy(
            update=dict.fromkeys(
                (
                    "google_drive_client_id",
                    "google_drive_shared_drive_id",
                    "google_drive_folder_id",
                    "onedrive_tenant_id",
                    "onedrive_client_id",
                    "sharepoint_site_url",
                    "s3_access_key_id",
                    "s3_bucket_name",
                    "s3_region",
                    "s3_endpoint_url",
                    "local_storage_path",
                ),
                None,
            )
        )
        return copied


class FileStorageStatusResponse(BaseModel):
    """Where a department's new files go, and why (decision 31)."""

    platform: str = Field(description="The platform saved in File Storage settings")
    platform_label: Optional[str] = Field(
        None, description="How the screen names the saved platform, if it connects"
    )
    platform_short_label: Optional[str] = Field(
        None, description='The shorter name buttons use ("S3")'
    )
    container_noun: Optional[str] = Field(
        None, description='What one container is called on the platform ("bucket")'
    )
    container: Optional[str] = Field(
        None,
        description="The bucket or drive the last passed connection test used",
    )
    available_platforms: List[str] = Field(
        default_factory=list,
        description="The platforms this installation can switch files to, by label",
    )
    platform_connectable: bool = Field(
        False,
        description=(
            "The saved platform is one this installation can switch files to; "
            "otherwise files stay on the server whatever is saved"
        ),
    )
    new_files_go_to: str = Field(
        description=(
            'Where an upload made now is stored: "local", or the remote '
            'platform\'s setting value (such as "s3")'
        )
    )
    location: Dict[str, Any] = Field(
        default_factory=dict,
        description=(
            "Where the last passed connection test sent files (bucket, "
            "endpoint, region, drive…), never a secret"
        ),
    )
    bucket: Optional[str] = Field(
        None, description="The bucket the last passed S3 connection test used"
    )
    endpoint_url: Optional[str] = None
    activated_at: Optional[str] = Field(
        None, description="When the last connection test passed (UTC, ISO 8601)"
    )
    changed_since_test: bool = Field(
        False,
        description=(
            "The storage settings were edited after the last passed test, so "
            "new files go to local disk until it is run again"
        ),
    )
    problem: Optional[str] = Field(
        None,
        description="Why the saved platform's settings cannot be used, if they cannot",
    )
    s3_problem: Optional[str] = Field(
        None, description="Why the saved S3 settings cannot be used, if they cannot"
    )
    private_endpoints_allowed: bool = Field(
        False,
        description="The operator allows a private or plain-HTTP S3 endpoint",
    )
    allowed_s3_endpoints: List[str] = Field(
        default_factory=list,
        description=(
            "The self-hosted S3/MinIO endpoints the installation operator "
            "listed (S3_ALLOWED_ENDPOINTS), the only custom endpoints a "
            "department may choose; empty means Amazon S3 only"
        ),
    )


class SchedulingNotificationSettings(BaseModel):
    """Configuration for shift scheduling notifications.

    Controls who gets notified when a member declines or is removed
    from a shift, and whether email notifications are sent.
    """

    notify_on_decline: bool = Field(
        default=True,
        description="Send notifications when a member declines/drops a shift",
    )
    notify_roles: List[str] = Field(
        default_factory=lambda: ["chief", "deputy_chief", "captain"],
        description="Role slugs whose holders receive shift decline notifications",
    )
    notify_shift_officer: bool = Field(
        default=True,
        description="Also notify the shift officer (if assigned)",
    )
    send_email: bool = Field(
        default=False,
        description="Send email in addition to in-app notifications",
    )
    cc_emails: List[EmailStr] = Field(
        default_factory=list,
        description="Additional email addresses to CC on decline emails",
    )


_EMAIL_ADAPTER = TypeAdapter(EmailStr)


def _is_email(value: Any) -> bool:
    try:
        _EMAIL_ADAPTER.validate_python(value)
    except ValueError:
        return False
    return True


class EquipmentCheckAlertSettings(BaseModel):
    """Who hears that an equipment check failed (``equipment_check_alerts``).

    The one definition of these defaults: the settings read reports them to
    the scheduling notifications panel, and the failure-alert sender reads the
    same model, so a department that never saved the panel is alerted exactly
    as the panel shows (CLAUDE.md #19, #29). ``notify_roles`` holds the
    panel's office keys; ``position_recipients.current_holder_ids`` expands
    ``chief`` to the seeded ``fire_chief``.
    """

    notify_on_failure: bool = True
    notify_roles: List[str] = Field(default_factory=lambda: ["chief", "captain"])
    notify_shift_officer: bool = True
    send_email: bool = False
    cc_emails: List[EmailStr] = Field(default_factory=list)
    # The maintenance type "Open a repair" files a failed check under. None
    # means the repair form asks for one. Checked against the department's
    # types (and the system ones) on save, in OrganizationService.
    repair_maintenance_type_id: Optional[str] = None

    @classmethod
    def from_stored(cls, stored: Any) -> "EquipmentCheckAlertSettings":
        """Rebuild from the stored JSON, keeping each well-formed value.

        The column is free-form and is written without this model, so a
        malformed value falls back to its default rather than raising: on the
        settings read that would fail every setting of the organization, and
        in the sender it would cost the alert.
        """
        if not isinstance(stored, dict):
            return cls()
        fields: Dict[str, Any] = {
            key: stored[key]
            for key in ("notify_on_failure", "notify_shift_officer", "send_email")
            if isinstance(stored.get(key), bool)
        }
        roles = stored.get("notify_roles")
        if isinstance(roles, list):
            fields["notify_roles"] = [r for r in roles if isinstance(r, str)]
        emails = stored.get("cc_emails")
        if isinstance(emails, list):
            fields["cc_emails"] = [e for e in emails if _is_email(e)]
        repair_type = stored.get("repair_maintenance_type_id")
        if isinstance(repair_type, str) and repair_type:
            fields["repair_maintenance_type_id"] = repair_type
        return cls(**fields)


class ChecklistTimingSettings(BaseModel):
    """Controls the shift-start and shift-end windows.

    The two booleans decide whether each checklist is prompted at all. The two
    hour bounds decide how long either side of a shift a member may record
    attendance against it: check-in used to be refused only once an officer had
    finalised the shift, so a stale link let somebody check in to a shift that
    had ended days earlier — and stamped the arrival time as *now*. The
    generous defaults are deliberate: the point is to stop a link from a
    previous week, not to police punctuality.
    """

    start_of_shift_enabled: bool = Field(
        default=True,
        description="Prompt members to complete equipment checks at shift start",
    )
    end_of_shift_enabled: bool = Field(
        default=True,
        description="Remind members to complete equipment checks before shift end",
    )
    checkin_opens_hours_before: int = Field(
        default=2,
        ge=0,
        le=24,
        description=(
            "How early before a shift starts a member may check in. "
            "0 means not before the start time."
        ),
    )
    checkin_closes_hours_after: int = Field(
        default=12,
        ge=0,
        le=72,
        description=(
            "How long after a shift ends a member may still check in. "
            "0 closes check-in at the end time. Checking *out* is never "
            "blocked — refusing it would leave the attendance record open."
        ),
    )


class PostShiftValidationSettings(BaseModel):
    """Controls post-shift validation behavior."""

    enabled: bool = Field(
        default=True,
        description="Send validation reminders to shift officers after shift ends",
    )
    require_officer_report: bool = Field(
        default=False,
        description="Require a shift completion report before finalization",
    )
    validation_window_hours: int = Field(
        default=2,
        ge=1,
        le=24,
        description="Hours after shift end to send the validation reminder",
    )


class ShiftReportSettings(BaseModel):
    """Organization-level shift report and checklist timing settings."""

    checklist_timing: ChecklistTimingSettings = Field(
        default_factory=ChecklistTimingSettings,
    )
    post_shift_validation: PostShiftValidationSettings = Field(
        default_factory=PostShiftValidationSettings,
    )


class MemberDropNotificationSettings(BaseModel):
    """
    Configuration for notifications sent when a member is dropped.

    Controls message recipients, CC behavior, and whether the member's
    personal email is included in drop/property-return notifications.
    """

    cc_roles: List[str] = Field(
        default_factory=lambda: list(ADMIN_NOTIFY_ROLE_SLUGS),
        description=(
            "Position *slugs* whose holders are automatically CC'd on drop "
            "notifications. The consumer matches Position.slug, so a display "
            "name will not match."
        ),
    )
    cc_emails: List[EmailStr] = Field(
        default_factory=list,
        description="Additional static email addresses always CC'd on drop notifications",
    )
    include_personal_email: bool = Field(
        default=True,
        description="Also send the drop notification to the member's personal email (if on file)",
    )


class MembershipTierBenefits(BaseModel):
    """Benefits granted at a specific membership tier.

    Every field here has a reader. A key it does not name is dropped on save:
    a benefit nothing reads would look granted and do nothing.
    """

    training_exempt: bool = Field(
        default=False,
        description="Exempt members at this tier from all training requirements",
    )
    training_exempt_non_riding_only: bool = Field(
        default=False,
        description=(
            "Limit this tier's training exemption to members who do not ride: "
            "administrative and social members, and those marked No longer rides"
        ),
    )
    training_exempt_types: List[str] = Field(
        default_factory=list,
        description="If not fully exempt, exempt only these requirement types (e.g. ['continuing_education'])",
    )
    voting_eligible: bool = Field(
        default=True,
        description="Whether members at this tier can vote in elections",
    )
    voting_requires_meeting_attendance: bool = Field(
        default=False,
        description="Require a minimum meeting attendance percentage to vote",
    )
    voting_min_attendance_pct: float = Field(
        default=0.0,
        ge=0.0,
        le=100.0,
        description="Minimum meeting attendance percentage required to vote (0-100)",
    )
    voting_attendance_period_months: int = Field(
        default=12,
        ge=1,
        le=60,
        description="Look-back window (in months) for calculating meeting attendance",
    )
    can_hold_office: bool = Field(
        default=True,
        description="Whether members at this tier are eligible to hold elected office",
    )
    dues_exempt: bool = Field(
        default=False,
        description=(
            "Members at this tier pay no dues: every schedule records theirs as "
            "Exempt when dues are generated"
        ),
    )


class MembershipTier(BaseModel):
    """A single membership tier (e.g. Probationary, Active, Life)."""

    id: str = Field(
        ...,
        min_length=1,
        max_length=50,
        description="Machine-readable identifier (e.g. 'probationary', 'life')",
    )
    name: str = Field(
        ...,
        min_length=1,
        max_length=100,
        description="Display name (e.g. 'Life Member')",
    )
    years_required: int = Field(
        default=0,
        ge=0,
        le=INT32_MAX,
        description="Minimum credited years of service to reach this tier (time away between stints is not counted)",
    )
    # Hours and calls beside the years, in the Hours Board's own figures over
    # the member's whole counted service. Unset means the tier does not ask.
    hours_required: Optional[int] = Field(
        default=None,
        ge=1,
        le=INT32_MAX,
        description="Total credited hours to reach this tier; unset to not ask",
    )
    calls_required: Optional[int] = Field(
        default=None,
        ge=1,
        le=INT32_MAX,
        description="Total calls to reach this tier; unset to not ask",
    )
    criteria_match: Literal["all", "any"] = Field(
        default="all",
        description=(
            "Whether a member needs all of the years, hours and calls this "
            "tier asks for, or any one of them"
        ),
    )
    sort_order: int = Field(
        default=0,
        description="Display and progression order (lower = earlier tier)",
        ge=INT32_MIN,
        le=INT32_MAX,
    )
    benefits: MembershipTierBenefits = Field(
        default_factory=MembershipTierBenefits,
        description="Benefits granted to members at this tier",
    )
    # "Counts as". A tier whose id is one of the built-in statuses (the
    # shipped probationary, active and life rungs) is that status and needs
    # nothing here. Any other tier (senior) counts as the built-in status
    # named here wherever a rule is keyed on status -- ballots restricted to
    # regular members, the probationary account-status mirror -- and as
    # nothing at all when unset, which is what such a tier matched before
    # the setting existed. The shipped `senior` rung counts as regular
    # (owner decision 2026-12-26): a senior member is a regular member with
    # more years in, and unset they were left off every ballot restricted by
    # status. A department whose bylaws differ changes it in the editor.
    ranks_as: Optional[str] = Field(
        default=None,
        description=(
            "The built-in membership status this tier counts as "
            "(prospective | probationary | regular | life | retired | "
            "honorary | junior); unset means it counts as none"
        ),
    )

    requires_confirmation: bool = Field(
        default=False,
        description=(
            "Whether an officer confirms each member who reaches this tier. "
            "When false the monthly run moves them up by itself"
        ),
    )

    @field_validator("ranks_as")
    @classmethod
    def _ranks_as_is_a_builtin_status(cls, value: Optional[str]) -> Optional[str]:
        from app.utils.membership import MemberStatus

        if value is None:
            return None
        normalised = value.strip().lower()
        if not normalised:
            return None
        if normalised not in MemberStatus.ALL:
            raise ValueError(
                f"Unknown status '{value}' for ranks_as. "
                f"Expected one of: {', '.join(MemberStatus.ALL)}."
            )
        return normalised


class RejoinServiceCredit(str, Enum):
    """How a returning member's earlier stints count toward length of service."""

    CONTINUE = "continue"
    RESTART = "restart"


class MembershipTierSettings(BaseModel):
    """
    Organization-level membership tier configuration.

    Defines the tiers a member progresses through based on their service,
    the benefits at each tier, and whether auto-advancement is enabled.
    """

    auto_advance: bool = Field(
        default=True,
        description="Automatically advance members to higher tiers when they meet what the tier asks for",
    )
    rejoin_service_credit: RejoinServiceCredit = Field(
        default=RejoinServiceCredit.CONTINUE,
        description=(
            "What a former member's earlier service counts for when they "
            "rejoin, unless the officer reinstating them chooses otherwise: "
            "'continue' keeps crediting it (only the time away is excluded), "
            "'restart' starts their service at zero and keeps the earlier "
            "time on record as prior service"
        ),
    )
    tiers: List[MembershipTier] = Field(
        # Bounded because this is reachable from the API directly, and the
        # duplicate-id and ordering checks below are per-tier. A department's
        # ladder is four rungs in the shipped defaults; fifty is headroom no
        # real bylaws reach, and the alternative is an unbounded payload
        # occupying a worker.
        max_length=50,
        default_factory=lambda: [
            MembershipTier(
                id="probationary",
                name="Probationary",
                years_required=0,
                sort_order=0,
                benefits=MembershipTierBenefits(
                    voting_eligible=False,
                    can_hold_office=False,
                ),
            ),
            MembershipTier(
                id="active",
                name="Active Member",
                years_required=1,
                sort_order=1,
                benefits=MembershipTierBenefits(
                    voting_requires_meeting_attendance=True,
                    voting_min_attendance_pct=50.0,
                    voting_attendance_period_months=12,
                ),
            ),
            MembershipTier(
                id="senior",
                name="Senior Member",
                years_required=10,
                sort_order=2,
                ranks_as="regular",
                requires_confirmation=True,
                benefits=MembershipTierBenefits(),
            ),
            MembershipTier(
                id="life",
                name="Life Member",
                years_required=20,
                sort_order=3,
                requires_confirmation=True,
                benefits=MembershipTierBenefits(
                    training_exempt=True,
                    training_exempt_non_riding_only=True,
                ),
            ),
        ],
        description="Ordered list of membership tiers",
    )


def mandatory_for_tiers(org_settings: Any) -> List[MembershipTier]:
    """The tiers an event's "Mandatory for" offers, in ladder order.

    The ladder the department saved, else the default ladder (unlike
    ``configured_tiers``, which reads only a saved one): the event forms'
    chips and the mandatory-tier pre-fill read this one definition, so the
    pre-fill can only ever pick ids the chips show.
    """
    section = (
        org_settings.get("membership_tiers", {})
        if isinstance(org_settings, dict)
        else {}
    )
    tier_settings = MembershipTierSettings.model_validate(section)
    return sorted(tier_settings.tiers, key=lambda tier: tier.sort_order)


class MembershipYearBasis(str, Enum):
    """Which year a membership number's ``{YYYY}`` and yearly reset follow"""

    CALENDAR = "calendar"
    FISCAL = "fiscal"


class FiscalYearLabel(str, Enum):
    """Which calendar year names a fiscal year that spans two of them"""

    END = "end"
    START = "start"


class MembershipIdSettings(BaseModel):
    """Settings for membership ID number display and generation

    Every field added after ``next_number`` has a default that reproduces the
    format generated before patterns existed -- prefix, then the counter padded
    to four digits -- so an organization whose stored settings predate them
    keeps issuing exactly the numbers it did.

    The period a yearly counter last issued in is kept beside these fields in
    the stored JSON as ``counter_year``. It is not part of this schema: the
    generator owns it, and a client saving the settings screen must not be able
    to write it back stale.
    """

    enabled: bool = Field(
        default=False,
        description="Whether membership ID numbers are enabled for the organization",
    )
    auto_generate: bool = Field(
        default=False,
        description="Automatically assign the next sequential ID to new members",
    )
    prefix: str = Field(
        default="",
        max_length=10,
        description="Text substituted for {PREFIX} in the pattern (e.g. 'FD-')",
    )
    next_number: int = Field(
        default=1,
        ge=1,
        description="Next number to use when auto-generating IDs",
    )
    pattern: str = Field(
        default=membership_numbers.DEFAULT_PATTERN,
        max_length=membership_numbers.MAX_PATTERN_LENGTH,
        description=(
            "How a number is built: literal text plus {SEQ} (required), "
            "{PREFIX}, {YYYY} and {YY}"
        ),
    )
    padding: int = Field(
        default=4,
        ge=1,
        le=10,
        description="Minimum digits for {SEQ}, zero-filled (1 means no padding)",
    )
    start_number: int = Field(
        default=1,
        ge=1,
        description="The number a yearly counter restarts at each new year",
    )
    reset_yearly: bool = Field(
        default=False,
        description=(
            "Restart the counter at start_number when the year changes. "
            "Requires {YYYY} or {YY} in the pattern"
        ),
    )
    year_basis: MembershipYearBasis = Field(
        default=MembershipYearBasis.CALENDAR,
        description="Whether the year follows the calendar or a fiscal year",
    )
    fiscal_year_start_month: int = Field(
        default=1,
        ge=1,
        le=12,
        description="Month (1-12) the fiscal year starts in",
    )
    fiscal_year_label: FiscalYearLabel = Field(
        default=FiscalYearLabel.END,
        description=(
            "Whether a fiscal year is named by the calendar year it ends in "
            "or the one it starts in"
        ),
    )

    @model_validator(mode="after")
    def _pattern_is_usable(self) -> "MembershipIdSettings":
        membership_numbers.validate_pattern(self.pattern)
        # Without a year in the number, a counter that restarts every January
        # re-issues last year's numbers -- which the generator would refuse as
        # taken, so the "reset" would silently never happen.
        if self.reset_yearly and not membership_numbers.uses_year(self.pattern):
            raise ValueError(
                "Restarting the count each year needs {YYYY} or {YY} in the "
                "pattern, or every new year would repeat last year's numbers"
            )
        longest = membership_numbers.longest_membership_number(
            self.pattern,
            prefix=self.prefix,
            padding=self.padding,
            number=max(self.next_number, self.start_number),
        )
        if longest > membership_numbers.MAX_MEMBERSHIP_NUMBER_LENGTH:
            raise ValueError(
                f"Numbers built from this pattern would be {longest} characters; "
                f"the limit is {membership_numbers.MAX_MEMBERSHIP_NUMBER_LENGTH}"
            )
        return self


class DepartmentEmailFormat(str, Enum):
    """Supported patterns for auto-generated department email addresses"""

    FIRST_DOT_LAST = "first.last"
    FIRST_INITIAL_LAST = "flast"
    FIRST_LAST = "firstlast"
    LAST_DOT_FIRST = "last.first"


class DepartmentEmailSettings(BaseModel):
    """Settings for auto-generating department email addresses on member creation"""

    enabled: bool = Field(
        default=False,
        description="Generate department email addresses when transferring prospects to members",
    )
    domain: str = Field(
        default="",
        max_length=255,
        description="Email domain for department addresses (e.g. 'firedept.org')",
    )
    format: DepartmentEmailFormat = Field(
        default=DepartmentEmailFormat.FIRST_DOT_LAST,
        description="Username pattern for the generated email address",
    )


class ITTeamMember(BaseModel):
    """An IT team member stored in organization settings"""

    name: str = ""
    email: Optional[str] = None
    phone: Optional[str] = None
    role: Optional[str] = None


class ITTeamSettings(BaseModel):
    """IT team and backup access configuration"""

    members: list[ITTeamMember] = Field(default_factory=list)
    backup_access: Dict[str, Any] = Field(default_factory=dict)


class ITContactUpdate(BaseModel):
    """One IT contact saved from Organization Settings"""

    name: str = Field(min_length=1, max_length=255)
    # Every contact is emailed when a member asks for a password reset, so an
    # address that cannot receive mail is refused here.
    email: EmailStr = Field(max_length=255)
    phone: str = Field(default="", max_length=20)
    role: str = Field(default="", max_length=100)

    model_config = ConfigDict(str_strip_whitespace=True)


class BackupAccessUpdate(BaseModel):
    """Recovery details for when the administrator's own mailbox is lost"""

    email: Optional[EmailStr] = Field(default=None, max_length=255)
    phone: Optional[str] = Field(default=None, max_length=20)
    secondary_admin_email: Optional[EmailStr] = Field(default=None, max_length=255)

    model_config = ConfigDict(str_strip_whitespace=True)


class ITTeamUpdate(BaseModel):
    """IT & Backup Contacts saved from Organization Settings.

    Replaces the stored contacts as a whole: a contact left out is removed and
    stops receiving password-reset notices.
    """

    members: List[ITContactUpdate] = Field(max_length=50)
    backup_access: BackupAccessUpdate


class AuthSettings(BaseModel):
    """Which provider the department signs in with.

    The provider's credentials are server environment settings (see
    ``app.services.oauth_service``) and are never stored here.
    """

    provider: str = Field(
        default="local",
        description="Authentication provider: local, google, microsoft, authentik",
    )

    def is_local_auth(self) -> bool:
        """Check if local password authentication is enabled"""
        return self.provider == "local"


class AuthServerStatus(BaseModel):
    """Which single sign-on providers the server's environment is set up for."""

    google: bool
    microsoft: bool
    authentik: bool


class SetupProgressSettings(BaseModel):
    """Tracks which department-setup checklist steps the admin has acknowledged.

    Most checklist items derive completion from real data (member counts,
    apparatus counts, ...). A handful are *review* steps — "look over your
    org settings", "confirm your enabled modules" — where no entity count can
    tell us whether the admin actually looked. Those are completed by explicit
    acknowledgment, recorded here by checklist item key.
    """

    acknowledged: List[str] = Field(
        default_factory=list,
        description="Checklist item keys the admin has explicitly marked reviewed",
    )


class AppearanceSettings(BaseModel):
    """How the application presents itself to every member of the department.

    `navigation_layout` is a department-wide decision, not a personal one. The
    setup wizard has asked for it since the beginning, but the answer only ever
    reached the browser that gave it — the wizard wrote `localStorage`, which is
    where AppLayout still reads it, so the officer who ran setup saw their
    choice and nobody else did. The copy POSTed to the server was stored on the
    onboarding session and read by nothing. Recorded here so the answer means
    what the question implies.
    """

    navigation_layout: Literal["top", "left"] = Field(
        default="left",
        description="Where the primary navigation sits for every member",
    )


class ClearanceSettings(BaseModel):
    """What each reason for being not cleared to staff stops, and how a member
    in training starts and finishes.

    Read by ``app/services/clearance_policy.py``, which owns the choices and
    their defaults. A reason or activity left out keeps its default; one that
    is not a choice is refused rather than stored and ignored.
    """

    stops: Dict[ClearanceReason, Dict[ClearanceActivity, bool]] = Field(
        default_factory=lambda: ClearancePolicy().as_stops()
    )
    new_members_start_not_cleared: bool = Field(
        default=True,
        description=(
            "A new operational member who is probationary starts not cleared "
            "to staff, still in training"
        ),
    )
    clearing_program_ids: List[UUID] = Field(
        default_factory=list,
        max_length=100,
        description=(
            "Training programs that clear a member who is still in training. "
            "Completing any one of them is enough"
        ),
    )

    @field_validator("stops")
    @classmethod
    def _only_real_choices(
        cls, value: Dict[ClearanceReason, Dict[ClearanceActivity, bool]]
    ) -> Dict[ClearanceReason, Dict[ClearanceActivity, bool]]:
        for reason, chosen in value.items():
            extra = set(chosen) - CHOICES[reason]
            if extra:
                names = ", ".join(sorted(activity.value for activity in extra))
                raise ValueError(f"{reason.value} has no choice for: {names}")
        return value


class SuspensionSettings(BaseModel):
    """What a suspension stops a member from doing.

    Read by ``app/services/suspension_policy.py``. Every switch defaults to
    off, which is the behaviour before these existed: a suspended member can
    neither sign in, attend training and events, nor be scheduled for shifts.
    A suspended member who may sign in keeps no officer permissions from their
    positions or rank while suspended.
    """

    may_sign_in: bool = Field(
        default=False,
        description="Suspended members may sign in to see their own records",
    )
    may_attend_events: bool = Field(
        default=False,
        description="Suspended members may RSVP to, be added to and check in to "
        "training and events",
    )
    may_work_shifts: bool = Field(
        default=False,
        description="Suspended members may sign up for and be assigned to shifts",
    )


class FormsSettings(BaseModel):
    """Department-wide settings for the Forms module.

    ``embed_allowed_origins`` are the department's own websites, the only pages
    allowed to show one of its forms in an ``<iframe>`` (and only a form with
    ``allow_embed`` on). See ``app/utils/embed_origins.py`` for why each entry
    is an exact https origin.
    """

    embed_allowed_origins: List[str] = Field(
        default_factory=list,
        max_length=MAX_EMBED_ORIGINS,
        description="Websites (exact https origins) that may embed this department's forms",
    )

    @field_validator("embed_allowed_origins")
    @classmethod
    def _normalize_origins(cls, values: List[str]) -> List[str]:
        origins: List[str] = []
        for value in values:
            origin = normalize_embed_origin(value)
            if origin not in origins:
                origins.append(origin)
        return origins


class ModuleSettings(BaseModel):
    """Settings for module enablement across the organization.

    Standard modules default to True so that new organizations have a
    fully-functional app out of the box.  Niche / premium modules
    default to False and can be opted-in via Settings > Modules.
    """

    # Essential modules are always enabled
    # members, events, documents, roles, settings

    # ── Standard modules (enabled by default) ──
    training: bool = Field(default=True, description="Training & Certifications module")
    inventory: bool = Field(default=True, description="Equipment & Inventory module")
    scheduling: bool = Field(default=True, description="Scheduling & Shifts module")
    apparatus: bool = Field(default=True, description="Apparatus Management module")
    minutes: bool = Field(default=True, description="Meeting Minutes module")
    reports: bool = Field(default=True, description="Reports & Analytics module")
    notifications: bool = Field(
        default=True,
        description="In-App Notifications module (bell, inbox, push, notification rules)",
    )
    forms: bool = Field(default=True, description="Custom Forms module")
    integrations: bool = Field(default=True, description="External Integrations module")
    facilities: bool = Field(
        default=True,
        description="Facilities Management module (maintenance, inspections, systems)",
    )
    prospective_members: bool = Field(
        default=True, description="Prospective Members Pipeline module"
    )
    public_info: bool = Field(default=True, description="Public Information module")

    # ── Niche / premium modules (disabled by default) ──
    communications: bool = Field(
        default=False, description="Communications module (announcements, messaging)"
    )
    elections: bool = Field(default=False, description="Elections & Voting module")
    mobile: bool = Field(default=False, description="Mobile App Access module")
    incidents: bool = Field(default=False, description="Incidents & Reports module")
    hr_payroll: bool = Field(default=False, description="HR & Payroll module")
    grants: bool = Field(default=False, description="Grants & Fundraising module")
    storefront: bool = Field(
        default=False,
        description="Department Storefront module (member ordering, sold via "
        "Venmo/PayPal/cash/check)",
    )
    medical_supplies: bool = Field(
        default=False,
        description="Medical Supplies module (EMS stock, lot numbers, "
        "expiration tracking) — separate from gear and uniforms so a "
        "department can appoint its own supply officer",
    )
    # Opt-in, and deliberately not "preserve what the deployment does today".
    # Both shipped with no ModuleSettings field, so the resolver's
    # absent-key-means-default rule decides what an upgrade sees, and for
    # these two "default" has to mean off: a department that never enabled
    # Finance was still shown its dues, cash-flow and budget cards, which are
    # the only link into /finance anywhere in the UI. Defaulting them on would
    # have left that exact complaint unanswered on every installation that had
    # not asked for the module. Medical Screening is the clearer case still —
    # SideNavigation has always gated its entry on a field that did not exist,
    # so the entry was hidden for every configured organization, and off is
    # what restores that rather than what changes it.
    #
    # This is the documented exception to CLAUDE.md pitfall 19, not an
    # oversight of it: the rule protects a module a department is *using*, and
    # neither of these could be reached from the navigation. A department that
    # does keep its books here turns Finance back on under Settings > Modules,
    # where both now appear alongside the other opt-in modules.
    finance: bool = Field(
        default=False,
        description="Finance module (budgets, dues, expenses, purchase requests)",
    )
    medical_screening: bool = Field(
        default=False,
        description="Medical Screening module (physicals, clearances, expirations)",
    )
    # Off by default, and deliberately so: the testing checklist is a tool for
    # walking a new installation before it goes live, not a screen a department
    # runs day to day. A department that wants it turns it on under
    # Settings > Modules; it is not offered during onboarding, where the
    # question would be noise.
    testing: bool = Field(
        default=False,
        description="Testing Checklist module (page-by-page QA of the app)",
    )
    # Off by default: a new module, not one an upgrade could be hiding from a
    # department already using it. The Historian turns it on under
    # Settings > Modules when the department is ready to start its archive.
    history: bool = Field(
        default=False,
        description="History module (past members, honor roll, department archive)",
    )
    # Off by default: a new module, so no upgrade can be hiding it from a
    # department already using it. Turned on under Settings > Modules.
    links: bool = Field(
        default=False,
        description="Link Shortener module (short links on the department's "
        "own address, with click counts and QR codes)",
    )

    def get_enabled_modules(self) -> list[str]:
        """Get list of all enabled module IDs including essential modules"""
        # Essential modules are always enabled
        enabled = ["members", "events", "documents", "roles", "settings"]

        # Add configurable modules that are enabled. Read off the class:
        # instance access to model_fields is deprecated in Pydantic 2.11 and
        # removed in 3.
        for field_name in type(self).model_fields:
            if getattr(self, field_name):
                enabled.append(field_name)

        return enabled

    def is_module_enabled(self, module_id: str) -> bool:
        """Check if a specific module is enabled"""
        return module_id in self.get_enabled_modules()


class ModuleSettingsUpdate(BaseModel):
    """Schema for updating module settings"""

    training: Optional[bool] = None
    inventory: Optional[bool] = None
    scheduling: Optional[bool] = None
    apparatus: Optional[bool] = None
    communications: Optional[bool] = None
    elections: Optional[bool] = None
    minutes: Optional[bool] = None
    reports: Optional[bool] = None
    notifications: Optional[bool] = None
    mobile: Optional[bool] = None
    forms: Optional[bool] = None
    integrations: Optional[bool] = None
    facilities: Optional[bool] = None
    incidents: Optional[bool] = None
    hr_payroll: Optional[bool] = None
    grants: Optional[bool] = None
    storefront: Optional[bool] = None
    medical_supplies: Optional[bool] = None
    prospective_members: Optional[bool] = None
    public_info: Optional[bool] = None
    finance: Optional[bool] = None
    medical_screening: Optional[bool] = None
    testing: Optional[bool] = None
    history: Optional[bool] = None
    links: Optional[bool] = None


class OrganizationSettings(BaseModel):
    """
    Organization-wide settings

    This is a flexible schema that can be extended with additional settings.
    """

    contact_info_visibility: ContactInfoSettings = Field(
        default_factory=ContactInfoSettings,
        description="Settings for member contact information visibility",
    )
    email_service: EmailServiceSettings = Field(
        default_factory=EmailServiceSettings, description="Email service configuration"
    )
    file_storage: FileStorageSettings = Field(
        default_factory=FileStorageSettings, description="File storage configuration"
    )
    auth: AuthSettings = Field(
        default_factory=AuthSettings,
        description="Authentication provider configuration",
    )
    modules: ModuleSettings = Field(
        default_factory=ModuleSettings, description="Module enablement settings"
    )
    it_team: ITTeamSettings = Field(
        default_factory=ITTeamSettings,
        description="IT team members and backup access configuration",
    )
    scheduling: SchedulingNotificationSettings = Field(
        default_factory=SchedulingNotificationSettings,
        description="Scheduling module notification settings",
    )
    equipment_check_alerts: EquipmentCheckAlertSettings = Field(
        default_factory=EquipmentCheckAlertSettings,
        description="Who is alerted when an equipment check fails",
    )
    member_drop_notifications: MemberDropNotificationSettings = Field(
        default_factory=MemberDropNotificationSettings,
        description="Configuration for drop/separation notifications (CC, personal email, template)",
    )
    membership_tiers: MembershipTierSettings = Field(
        default_factory=MembershipTierSettings,
        description="Membership tier definitions, years-of-service thresholds, and tier benefits",
    )
    membership_id: MembershipIdSettings = Field(
        default_factory=MembershipIdSettings,
        description="Membership ID number configuration",
    )
    department_email: DepartmentEmailSettings = Field(
        default_factory=DepartmentEmailSettings,
        description="Department email generation settings for new members",
    )
    setup: SetupProgressSettings = Field(
        default_factory=SetupProgressSettings,
        description="Department setup checklist acknowledgment state",
    )
    appearance: AppearanceSettings = Field(
        default_factory=AppearanceSettings,
        description="Department-wide presentation settings",
    )
    forms: FormsSettings = Field(
        default_factory=FormsSettings,
        description="Forms module settings, including the websites that may embed forms",
    )
    suspension: SuspensionSettings = Field(
        default_factory=SuspensionSettings,
        description="What a suspension stops a member from doing",
    )
    clearance: ClearanceSettings = Field(
        default_factory=ClearanceSettings,
        description="What being not cleared to staff stops, for each reason",
    )

    # Allow additional settings
    model_config = ConfigDict(extra="allow")


class OrganizationBase(BaseModel):
    """Base organization schema"""

    name: str = Field(..., min_length=1, max_length=255)
    slug: str = Field(..., min_length=1, max_length=100)
    description: Optional[str] = None
    type: str = Field(default="fire_department", max_length=50)


class OrganizationCreate(OrganizationBase):
    """Schema for creating a new organization"""

    settings: Optional[OrganizationSettings] = Field(
        default_factory=OrganizationSettings
    )


class OrganizationUpdate(BaseModel):
    """Schema for updating an organization"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    type: Optional[str] = Field(None, max_length=50)
    active: Optional[bool] = None


class InventorySettingsUpdate(BaseModel):
    """Inventory module settings.

    Only the NFC switch is typed. The section also holds values with no editing
    screen (``write_off_acknowledgement_threshold``), so extra keys are kept
    rather than dropped, exactly as they were before this schema existed.
    """

    nfc_tracking_enabled: Optional[bool] = Field(
        None,
        description=(
            "Allow NFC tags to be linked to items and tapped to find them. "
            "Absent reads as off; read by app/utils/inventory_nfc.py."
        ),
    )

    model_config = ConfigDict(extra="allow")


class ApparatusSettingsUpdate(BaseModel):
    """Apparatus module settings. Extra keys are kept, as for inventory."""

    nfpa_compliance_enabled: Optional[bool] = Field(
        None,
        description=(
            "Track NFPA apparatus compliance. Unset follows the organization "
            "type (on for fire and combined departments, off for EMS-only); "
            "read by app/utils/apparatus_nfpa.py."
        ),
    )

    model_config = ConfigDict(extra="allow")


class SignatureSlotSetting(BaseModel):
    """One place on adopted minutes for a signature."""

    key: str = Field(..., pattern=r"^[a-z][a-z0-9_]{0,49}$")
    title: str = Field(..., min_length=1, max_length=100)
    position_slug: Optional[str] = Field(
        None,
        max_length=100,
        description="The position whose holders may sign; anyone who manages "
        "minutes may when unset",
    )


class MinutesSettingsUpdate(BaseModel):
    """Meeting minutes settings; read by app/utils/minutes_settings.py."""

    action_item_reminders: Optional[bool] = Field(
        None,
        description=(
            "Email an assignee before an action item is due and while it is "
            "overdue. Absent reads as on."
        ),
    )
    reminder_days_before_due: Optional[int] = Field(
        None,
        ge=0,
        le=30,
        description=(
            "Days ahead of the due date the first reminder goes out; 0 "
            "reminds on the day it is due. 3 when unset."
        ),
    )
    overdue_repeat_days: Optional[int] = Field(
        None,
        ge=0,
        le=90,
        description=(
            "Days between repeat reminders on an overdue item; 0 sends the "
            "first overdue reminder only. 7 when unset."
        ),
    )
    open_items_digest: Optional[bool] = Field(
        None,
        description=(
            "Send members who manage minutes a weekly list of open action "
            "items. Absent reads as on."
        ),
    )
    signature_slots: Optional[List[SignatureSlotSetting]] = Field(
        None,
        max_length=6,
        description=(
            "Who signs adopted minutes, in order. Unset reads as a recording "
            "secretary and a presiding officer."
        ),
    )
    public_posting: Optional[bool] = Field(
        None,
        description=(
            "Also post published minutes on the department's public minutes "
            "page. Absent reads as off."
        ),
    )
    attendance_listing: Optional[Literal["all", "present_excused", "present"]] = Field(
        None,
        description=(
            "Which attendance statuses the minutes name. The roll is always "
            "recorded in full. Absent reads as all."
        ),
    )
    auto_file_election_results: Optional[bool] = Field(
        None,
        description=(
            "File a closed election's result with the minutes of the meeting "
            "it was held at, without a manager importing it. Absent reads as on."
        ),
    )
    quorum_counts_late: Optional[bool] = Field(
        None,
        description=(
            "Count a member who arrived late toward quorum. Absent reads as on."
        ),
    )
    quorum_counts_left_early: Optional[bool] = Field(
        None,
        description=(
            "Count a member who left before the end toward quorum. Absent "
            "reads as on."
        ),
    )
    quorum_counts_retired: Optional[bool] = Field(
        None,
        description=(
            "Count members marked Retired toward quorum, in the membership "
            "total and when present. Absent reads as off."
        ),
    )
    proxy_attendance: Optional[bool] = Field(
        None,
        description=(
            "Offer a 'represented by proxy' roll-call status, counted toward "
            "quorum. Absent reads as off."
        ),
    )
    executive_library_publishing: Optional[bool] = Field(
        None,
        description=(
            "Allow executive-session minutes to be published to the library "
            "(leadership-only folder). Absent reads as off."
        ),
    )
    executive_public_posting: Optional[bool] = Field(
        None,
        description=(
            "Allow executive-session minutes to be posted publicly. Needs "
            "public posting and executive library publishing on as well. "
            "Absent reads as off."
        ),
    )

    model_config = ConfigDict(extra="allow")


class QuorumRuleSettings(BaseModel):
    """How many members a meeting needs; read by ``quorum_rule_in``.

    Sent whole: a figure means nothing without its type.
    """

    enabled: bool
    type: Optional[Literal["percentage", "count"]] = Field(
        None, description="A percentage of current members, or a number of them."
    )
    threshold: Optional[float] = Field(
        None, description="The percentage, up to 100, or the number of members."
    )

    @model_validator(mode="after")
    def _check_figure(self) -> "QuorumRuleSettings":
        if self.enabled:
            problem = quorum_rule_problem(self.type, self.threshold)
            if problem:
                raise ValueError(problem)
        else:
            self.type = None
            self.threshold = None
        return self

    model_config = ConfigDict(extra="forbid")


class AdminHoursSettingsUpdate(BaseModel):
    """Administrative hours review rules; read by app/utils/admin_hours_settings.py."""

    allow_self_approval: Optional[bool] = Field(
        None,
        description=(
            "Let an approver approve their own entries — for a department with "
            "a single admin_hours.manage holder. Absent reads as off."
        ),
    )
    resync_requeue_growth_percent: Optional[int] = Field(
        None,
        ge=0,
        le=1000,
        description=(
            "Return an approved event-attendance entry to Pending Review when a "
            "reopened event's correction grows it by more than this percentage "
            "(and its category would not auto-approve the new length). "
            "Absent reads as 25."
        ),
    )

    model_config = ConfigDict(extra="allow")


class DualApprovalThresholdsUpdate(BaseModel):
    """A dual-approval threshold per request type, in whole dollars.

    Null (or leaving the type out of a fresh section) follows the department
    threshold; 0 turns the rule off for that type alone.
    """

    purchase_request: Optional[int] = Field(None, ge=0, le=9_999_999_999)
    check_request: Optional[int] = Field(None, ge=0, le=9_999_999_999)
    expense_report: Optional[int] = Field(None, ge=0, le=9_999_999_999)
    reimbursement_request: Optional[int] = Field(None, ge=0, le=9_999_999_999)

    # A misspelt type would otherwise be stored and read by nothing.
    model_config = ConfigDict(extra="forbid")


class FinanceSettingsUpdate(BaseModel):
    """Finance rules; read by app/utils/finance_settings.py."""

    dual_approval_threshold: Optional[int] = Field(
        None,
        ge=1,
        le=9_999_999_999,
        description=(
            "Whole dollars. A purchase request, check request, expense report or "
            "reimbursement request "
            "of this amount or more needs two different approvers. Null turns "
            "the rule off, which is also the default."
        ),
    )
    dual_approval_thresholds: Optional[DualApprovalThresholdsUpdate] = Field(
        None,
        description=(
            "A separate threshold per request type. A type left null follows "
            "dual_approval_threshold; 0 turns the rule off for that type."
        ),
    )
    second_approver_position: Optional[str] = Field(
        None,
        max_length=100,
        description=(
            "The slug of the position whose holder must be one of the two "
            "approvers of a request held by the threshold. Null or blank: any "
            "finance approver other than the first."
        ),
    )
    substantiation_mode: Optional[Literal["off", "warn", "block"]] = Field(
        None,
        description=(
            "The accountable-plan deadline for expense reports: off (the "
            "default), warn (an approver must confirm reviewing late lines) or "
            "block (a report with a late line cannot be submitted)."
        ),
    )
    substantiation_days: Optional[int] = Field(
        None,
        ge=1,
        le=60,
        description=(
            "Days after an expense is incurred within which it must be "
            "submitted. At most 60, the IRS safe harbor; 60 when unset."
        ),
    )
    fund_overspend_mode: Optional[Literal["off", "warn", "block"]] = Field(
        None,
        description=(
            "A payment charged to a restricted fund for more than the fund has "
            "left: off (not checked), warn (the default; flagged, and the "
            "approval goes through) or block (it cannot be approved)."
        ),
    )
    advance_return_method: Optional[Literal["fixed_date", "periodic_statement"]] = (
        Field(
            None,
            description=(
                "How a cash advance's return deadline is worked out: "
                "fixed_date (the default; 120 days from the check) or "
                "periodic_statement (120 days from the first quarterly "
                "statement after it). An advance keeps the method in force "
                "when its check was issued."
            ),
        )
    )
    mileage_rate: Optional[str] = Field(
        None,
        max_length=10,
        description=(
            "Dollars per mile a mileage line's trip log is priced at, as a "
            "decimal string of at most three places, 0.001 to 5. Null: no "
            "rate, and trip logs are refused until one is set "
            "(app/services/expense_mileage.py)."
        ),
    )

    @field_validator("mileage_rate", mode="before")
    @classmethod
    def _check_mileage_rate(cls, value: Any) -> Optional[str]:
        # Stored as a string: the settings JSON cannot hold a Decimal, and a
        # float would round a rate such as 0.725.
        if value is None or (isinstance(value, str) and not value.strip()):
            return None
        rate = parse_mileage_rate(value)
        if rate is None:
            raise ValueError(
                "The mileage rate must be between 0.001 and 5 dollars a mile, "
                "with at most three decimal places"
            )
        return str(rate)

    model_config = ConfigDict(extra="allow")


class OrganizationSettingsUpdate(BaseModel):
    """Schema for updating organization settings"""

    contact_info_visibility: Optional[ContactInfoSettings] = None
    email_service: Optional[EmailServiceSettings] = None
    file_storage: Optional[FileStorageSettings] = None
    auth: Optional[AuthSettings] = None
    modules: Optional[ModuleSettingsUpdate] = None
    it_team: Optional[ITTeamSettings] = None
    scheduling: Optional[SchedulingNotificationSettings] = None
    shift_reports: Optional[ShiftReportSettings] = None
    member_drop_notifications: Optional[MemberDropNotificationSettings] = None
    membership_tiers: Optional[MembershipTierSettings] = None
    membership_id: Optional[MembershipIdSettings] = None
    department_email: Optional[DepartmentEmailSettings] = None
    setup: Optional[SetupProgressSettings] = None
    appearance: Optional[AppearanceSettings] = None
    forms: Optional[FormsSettings] = None
    suspension: Optional[SuspensionSettings] = None
    clearance: Optional[ClearanceSettings] = None
    inventory: Optional[InventorySettingsUpdate] = None
    apparatus: Optional[ApparatusSettingsUpdate] = None
    admin_hours: Optional[AdminHoursSettingsUpdate] = None
    minutes: Optional[MinutesSettingsUpdate] = None
    quorum_config: Optional[QuorumRuleSettings] = None
    finance: Optional[FinanceSettingsUpdate] = None

    # Allow additional settings
    model_config = ConfigDict(extra="allow")


class MailingAddressUpdate(BaseModel):
    """Schema for updating organization mailing address"""

    line1: Optional[str] = Field(None, max_length=255)
    line2: Optional[str] = Field(None, max_length=255)
    city: Optional[str] = Field(None, max_length=100)
    state: Optional[str] = Field(None, max_length=50)
    zip: Optional[str] = Field(None, max_length=20)


class PhysicalAddressUpdate(BaseModel):
    """Schema for updating organization physical address"""

    line1: Optional[str] = Field(None, max_length=255)
    line2: Optional[str] = Field(None, max_length=255)
    city: Optional[str] = Field(None, max_length=100)
    state: Optional[str] = Field(None, max_length=50)
    zip: Optional[str] = Field(None, max_length=20)


class OrganizationProfileUpdate(BaseModel):
    """Schema for updating organization profile details (name, contact, branding)

    Every ``max_length`` here matches its column on ``Organization``. A longer
    limit than the column lets a value through validation that MySQL's strict
    mode then rejects at flush time, which the caller sees as a 500 rather
    than a message saying what was too long.
    """

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    # An explicit null — or a blank, which the validator turns into one —
    # clears it, and readers then fall back to ``name``.
    short_name: Optional[str] = Field(None, max_length=20)
    timezone: Optional[str] = Field(None, max_length=50)
    phone: Optional[str] = Field(None, max_length=20)
    email: Optional[str] = Field(None, max_length=255)
    website: Optional[str] = Field(None, max_length=255)
    county: Optional[str] = Field(None, max_length=100)
    founded_year: Optional[int] = Field(None, ge=1600, le=2100)
    logo: Optional[str] = None
    mailing_address: Optional[MailingAddressUpdate] = None
    physical_address_same: Optional[bool] = None
    physical_address: Optional[PhysicalAddressUpdate] = None

    @field_validator("short_name", mode="before")
    @classmethod
    def _blank_short_name_is_none(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip() or None
        return value


class OrganizationResponse(OrganizationBase):
    """Schema for organization response"""

    id: UUID
    settings: Dict[str, Any] = {}
    active: bool
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class OrganizationSettingsResponse(BaseModel):
    """Schema for organization settings response"""

    contact_info_visibility: ContactInfoSettings
    email_service: EmailServiceSettings
    file_storage: FileStorageSettings = Field(default_factory=FileStorageSettings)
    auth: AuthSettings = Field(default_factory=AuthSettings)
    it_team: ITTeamSettings = Field(default_factory=ITTeamSettings)
    modules: ModuleSettings = Field(default_factory=ModuleSettings)
    membership_id: MembershipIdSettings = Field(default_factory=MembershipIdSettings)
    appearance: AppearanceSettings = Field(default_factory=AppearanceSettings)
    forms: FormsSettings = Field(default_factory=FormsSettings)
    suspension: SuspensionSettings = Field(default_factory=SuspensionSettings)
    clearance: ClearanceSettings = Field(default_factory=ClearanceSettings)

    model_config = ConfigDict(from_attributes=True, extra="allow")

    def redacted(self) -> "OrganizationSettingsResponse":
        """Return a copy with secret fields in nested settings replaced by redaction markers."""
        copied: OrganizationSettingsResponse = self.model_copy(
            update={
                "email_service": self.email_service.redacted(),
                "file_storage": self.file_storage.redacted(),
            }
        )
        return copied

    def without_infrastructure(self) -> "OrganizationSettingsResponse":
        """Return a copy with deployment identifiers removed.

        SEC (ORU-8): `GET /organization/settings` is reachable by any
        authenticated member — the page needs branding, module enablement and
        contact-visibility flags. `redacted()` strips the credentials, but it
        left the identifiers those credentials authenticate *to*: mail server
        hostname and username, S3 bucket, region and endpoint, SharePoint site
        URL, the SSO issuer URL, and every OAuth tenant/client ID. Together
        those map the department's infrastructure for anyone who can log in,
        including a member who left last week and a compromised volunteer
        account. Callers holding `settings.manage` still get the full object,
        because they are the ones who configure it.

        The response keeps its shape — fields are nulled, not dropped — so the
        settings UI renders "not configured" instead of breaking.
        """
        copied: OrganizationSettingsResponse = self.model_copy(
            update={
                "email_service": self.email_service.without_infrastructure(),
                "file_storage": self.file_storage.without_infrastructure(),
                # The IT team block is the same class of disclosure as the
                # identifiers above, and was missed when they were stripped: it
                # names the people who administer the deployment, with their
                # direct email and phone, alongside `backup_access` — an
                # unstructured dict holding whatever an admin wrote about
                # break-glass access. Emptied rather than nulled so the settings
                # UI still renders the (empty) section.
                "it_team": ITTeamSettings(),
            }
        )
        return copied


class EnabledModulesResponse(BaseModel):
    """Schema for enabled modules response"""

    enabled_modules: list[str] = Field(
        default_factory=list,
        description="List of enabled module IDs for this organization",
    )
    module_settings: ModuleSettings = Field(
        default_factory=ModuleSettings,
        description="Detailed module enablement settings",
    )
    configured: bool = Field(
        default=False,
        description=(
            "True when the organization has actually chosen its modules. "
            "False means these values are declared defaults, not a decision. "
            "The navigation needs the difference: it shows everything for an "
            "organization that has not configured its modules, and must not "
            "read a department that deliberately switched them all off as "
            "that same case."
        ),
    )

    def is_module_enabled(self, module_id: str) -> bool:
        """Check if a specific module is enabled"""
        return module_id in self.enabled_modules


# ============================================
# Organization Setup Schemas (Onboarding)
# ============================================


class OrganizationSetupCreate(BaseModel):
    """
    Schema for creating an organization during onboarding setup.

    This is the comprehensive schema used in Step 1 of onboarding
    to collect all organization details and commit to database.
    """

    # Basic Information
    name: str = Field(
        ..., min_length=2, max_length=255, description="Organization/Department name"
    )
    slug: Optional[str] = Field(
        None,
        max_length=100,
        description="URL slug (automatically generated from name - used for unique web addresses)",
    )

    # Organization Type
    organization_type: OrganizationTypeEnum = Field(
        ...,
        description="Type of organization: fire_department, ems_only, or fire_ems_combined",
    )

    # Timezone
    timezone: str = Field(
        default="America/New_York",
        max_length=50,
        description="Organization timezone (e.g., America/New_York)",
    )

    # Contact Information
    phone: Optional[str] = Field(None, max_length=20, description="Main phone number")
    fax: Optional[str] = Field(None, max_length=20, description="Fax number")
    email: Optional[str] = Field(None, max_length=255, description="Main contact email")
    website: Optional[str] = Field(
        None, max_length=255, description="Organization website URL"
    )

    # Mailing Address
    mailing_address: AddressSchema = Field(..., description="Mailing address")

    # Physical Address
    physical_address_same: bool = Field(
        default=True, description="Is physical address same as mailing address?"
    )
    physical_address: Optional[AddressSchema] = Field(
        None, description="Physical address (if different from mailing)"
    )

    # Department Identifiers (Optional - can be configured later in Members module)
    identifier_type: IdentifierTypeEnum = Field(
        default=IdentifierTypeEnum.DEPARTMENT_ID,
        description="Type of identifier used: fdid, state_id, or department_id",
    )
    fdid: Optional[str] = Field(
        None,
        max_length=50,
        description="Fire Department ID (NFIRS) - Optional, can be set later in Members module",
    )
    state_id: Optional[str] = Field(
        None,
        max_length=50,
        description="State license/certification number - Optional, can be set later in Members module",
    )
    department_id: Optional[str] = Field(
        None,
        max_length=50,
        description="Internal department ID - Optional, can be set later in Members module",
    )

    # Additional Information
    county: Optional[str] = Field(
        None, max_length=100, description="County/jurisdiction"
    )
    founded_year: Optional[int] = Field(
        None, ge=1700, le=2100, description="Year organization was founded"
    )

    # Logo
    logo: Optional[str] = Field(
        None, description="Logo as base64 data URL or external URL"
    )

    # Member numbering.
    #
    # Asked here, in step 1, rather than on a members screen, because the
    # counter only produces a coherent sequence for members created after it is
    # switched on. The System Owner is created in step 9 and the IT team in step
    # 10, so a department that turned numbering on afterwards ended up with its
    # first two or three members holding no number at all and the roster import
    # starting at 0001 behind them -- an off-by-a-few nobody notices until a
    # badge is printed.
    membership_id: Optional[MembershipIdSettings] = Field(
        None,
        description=(
            "How member numbers are assigned. Omitted leaves the shipped "
            "default, which is off."
        ),
    )

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        """Validate and sanitize organization name"""
        v = v.strip()
        if any(char in v for char in ["<", ">", ";", "--", "/*", "*/"]):
            raise ValueError("Organization name contains invalid characters")
        return v

    @field_validator("slug")
    @classmethod
    def validate_slug(cls, v: Optional[str]) -> Optional[str]:
        """Validate slug format"""
        if v is None:
            return v
        v = v.strip().lower()
        if not re.match(r"^[a-z0-9-]+$", v):
            raise ValueError(
                "Slug can only contain lowercase letters, numbers, and hyphens"
            )
        return v

    @field_validator("phone", "fax")
    @classmethod
    def validate_phone(cls, v: Optional[str]) -> Optional[str]:
        """Validate phone number format"""
        if v is None:
            return v
        # Remove common formatting characters for storage
        cleaned = re.sub(r"[\s\-\.\(\)]", "", v)
        if not re.match(r"^\+?[\d]{10,15}$", cleaned):
            raise ValueError("Invalid phone number format")
        return v.strip()

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: Optional[str]) -> Optional[str]:
        """Validate email format"""
        if v is None:
            return v
        v = v.strip().lower()
        if not re.match(r"^[^@]+@[^@]+\.[^@]+$", v):
            raise ValueError("Invalid email format")
        return v

    @field_validator("website")
    @classmethod
    def validate_website(cls, v: Optional[str]) -> Optional[str]:
        """Validate website URL"""
        return validate_website(v)


class SetupChecklistItem(BaseModel):
    """A single item on the department setup checklist"""

    key: str
    title: str
    description: str
    path: str
    category: str
    is_complete: bool = False
    count: int = 0
    required: bool = True
    # "auto" items derive completion from entity counts and cannot be
    # hand-completed; "review" items have no measurable signal and are
    # completed by the admin acknowledging them.
    kind: Literal["auto", "review"] = "auto"


class SetupChecklistResponse(BaseModel):
    """Department setup checklist with completion status for each step"""

    items: List[SetupChecklistItem]
    completed_count: int = 0
    total_count: int = 0
    enabled_modules: List[str] = Field(default_factory=list)


class OrganizationSetupResponse(UTCResponseBase):
    """Response schema for organization setup"""

    id: UUID
    name: str
    slug: str
    organization_type: str
    timezone: str
    active: bool
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)
