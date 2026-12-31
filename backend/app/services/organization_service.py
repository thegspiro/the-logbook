"""
Organization Service

Business logic for organization-related operations.
"""

import copy
from datetime import date
from typing import Any, Awaitable, Callable, Dict, List, Optional
from uuid import UUID

from loguru import logger
from pydantic import EmailStr, TypeAdapter
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.apparatus import ApparatusMaintenanceType
from app.models.onboarding import OnboardingStatus
from app.models.user import Organization, Position, User
from app.schemas.attendance_waiver import POLICY_LOCATIONS as WAIVER_POLICY_LOCATIONS
from app.schemas.organization import (
    _LEGACY_EMAIL_OAUTH_FIELDS,
    ClearanceSettings,
    ContactInfoSettings,
    DepartmentEmailSettings,
    EmailServiceSettings,
    EnabledModulesResponse,
    EquipmentCheckAlertSettings,
    FileStorageSettings,
    FormsSettings,
    ITTeamMember,
    ITTeamSettings,
    MemberDropNotificationSettings,
    MembershipIdSettings,
    ModuleSettings,
    OrganizationSettings,
    SchedulingNotificationSettings,
    SetupProgressSettings,
    SuspensionSettings,
    decrypt_settings_secrets,
    encrypt_settings_secrets,
)
from app.services.clearance_policy import LAPSE_SETTINGS_KEY, ClearancePolicy
from app.services.file_storage_service import (
    ACTIVATION_KEY as FILE_STORAGE_ACTIVATION_KEY,
)
from app.services.file_storage_service import forget_org_storage
from app.services.s3_storage import (
    ENDPOINT_NOT_ALLOWED,
    endpoint_allowed,
    same_endpoint,
)
from app.services.suspension_policy import SuspensionPolicy
from app.utils import membership_numbers
from app.utils.email_providers import (
    EMAIL_SECRET_FIELDS,
    REDACTED_SECRET,
    connection_identity,
    invalid_for_enabled,
    missing_for_enabled,
    normalize_stored_platform,
    required_field_message,
    uses_google_service_account,
)
from app.utils.embed_origins import valid_embed_origins
from app.utils.org_timezone import org_today

_EMAIL_ADAPTER = TypeAdapter(EmailStr)


def _valid_emails(values: Any) -> List[str]:
    """Filter to syntactically valid addresses, dropping anything a
    since-tightened schema would reject.

    Used only when reconstructing *stored* settings for a read (never on a
    write, which stays strictly validated by ``OrganizationSettingsUpdate``).
    Without this, a legacy value saved back when ``cc_emails`` was a plain
    ``List[str]`` would make ``get_organization_settings`` raise a
    ``ValidationError`` on every future read of that org's settings —
    including the read at the end of an unrelated settings update (e.g.
    toggling a module), locking an admin out of fixing anything.
    """
    if not isinstance(values, list):
        return []
    out: List[str] = []
    for value in values:
        try:
            out.append(_EMAIL_ADAPTER.validate_python(value))
        except Exception:
            continue
    return out


def _deep_merge_settings(
    base: Dict[str, Any], updates: Dict[str, Any]
) -> Dict[str, Any]:
    """Recursively merge ``updates`` into ``base`` (returns a new dict).

    A shallow ``{**base, **updates}`` merge replaces a whole nested section when
    a partial PATCH touches only one of its sub-keys — dropping the section's
    other keys (ORU-9 data-loss risk). This merges dict-valued sections key by
    key; a non-dict value (including an explicit null/list) still replaces.
    """
    result = dict(base)
    for key, value in updates.items():
        existing = result.get(key)
        if isinstance(value, dict) and isinstance(existing, dict):
            result[key] = _deep_merge_settings(existing, value)
        else:
            result[key] = value
    return result


def _refuse_unlisted_s3_endpoint(merged: Any, stored: Any) -> None:
    """Refuse to save a custom S3 endpoint the operator has not listed in
    S3_ALLOWED_ENDPOINTS (owner decision 2026-11-01; KNOWN_LIMITATIONS SCH-10).

    Judged on the merged section, so neither the dedicated file-storage PATCH
    nor the full-settings PATCH can slip one in. An endpoint already stored is
    let through unchanged: it is refused wherever a client is built, and
    refusing it here would stop the department saving anything else in the
    section — including switching to local storage — until somebody cleared
    a field the screen no longer offers as free text.
    """
    if not isinstance(merged, dict):
        return
    value = merged.get("s3_endpoint_url")
    endpoint = value.strip() if isinstance(value, str) else ""
    if not endpoint or endpoint_allowed(endpoint):
        return
    previous = stored.get("s3_endpoint_url") if isinstance(stored, dict) else None
    if isinstance(previous, str) and same_endpoint(endpoint, previous):
        return
    raise ValueError(ENDPOINT_NOT_ALLOWED)


def _membership_id_settings_from(stored: Any) -> MembershipIdSettings:
    """Stored ``membership_id`` JSON as settings, ignoring keys it does not own.

    The stored block also carries the generator's ``counter_year``, which the
    schema deliberately leaves out.
    """
    if not isinstance(stored, dict):
        return MembershipIdSettings()
    return MembershipIdSettings(
        **{k: v for k, v in stored.items() if k in MembershipIdSettings.model_fields}
    )


def _it_team_settings_from(stored: Any) -> ITTeamSettings:
    """Stored ``it_team`` JSON as settings, dropping entries it cannot read.

    One malformed contact must not make the whole settings read raise.
    """
    if not isinstance(stored, dict):
        return ITTeamSettings()
    members = stored.get("members")
    backup_access = stored.get("backup_access")
    return ITTeamSettings(
        members=[
            ITTeamMember(
                **{
                    field: member[field]
                    for field in ITTeamMember.model_fields
                    if isinstance(member.get(field), str)
                }
            )
            for member in (members if isinstance(members, list) else [])
            if isinstance(member, dict)
        ],
        backup_access=backup_access if isinstance(backup_access, dict) else {},
    )


def _membership_period_year(settings: MembershipIdSettings, today: date) -> int:
    return membership_numbers.period_year(
        today,
        year_basis=settings.year_basis.value,
        fiscal_year_start_month=settings.fiscal_year_start_month,
        fiscal_year_label=settings.fiscal_year_label.value,
    )


_MAIL_SERVER_REFUSAL = (
    "Only the IT Manager can change the mail server or account that sends the "
    "department's email"
)


class OrganizationService:
    """Service for organization-related business logic"""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_organization(
        self, organization_id: UUID | str, for_update: bool = False
    ) -> Optional[Organization]:
        """Get an organization by ID.

        ``for_update`` locks the row and re-reads it under the lock, for a
        caller about to rewrite the settings JSON it read.
        """
        query = select(Organization).where(Organization.id == str(organization_id))
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        result = await self.db.execute(query)
        organization: Optional[Organization] = result.scalar_one_or_none()
        return organization

    # Mapping from onboarding module IDs (hyphenated) to ModuleSettings
    # field names (snake_case).  Entries where the ID already matches the
    # field name are included for clarity.
    _ONBOARDING_ID_TO_FIELD: Dict[str, str] = {
        "training": "training",
        "inventory": "inventory",
        "scheduling": "scheduling",
        "apparatus": "apparatus",
        "communications": "communications",
        "elections": "elections",
        "minutes": "minutes",
        "reports": "reports",
        "notifications": "notifications",
        "mobile": "mobile",
        "forms": "forms",
        "documents": "forms",  # legacy alias
        "integrations": "integrations",
        "facilities": "facilities",
        "incidents": "incidents",
        "hr-payroll": "hr_payroll",
        "hr_payroll": "hr_payroll",
        "grants": "grants",
        "storefront": "storefront",
        "prospective-members": "prospective_members",
        "prospective_members": "prospective_members",
        "public-info": "public_info",
        "public_info": "public_info",
    }

    @staticmethod
    def _trusted_stored_modules(settings_dict: Dict[str, Any]) -> Optional[dict]:
        """The stored per-field flags, when the dict is a real configuration.

        ``None`` means the organization has not configured its modules — no
        stored dict at all, or the every-field-False shape with no
        ``_user_configured`` marker, which is onboarding's failed-dual-write
        signature rather than a department's choice.

        One implementation, because two callers ask the same question for
        opposite purposes and must not drift: :meth:`_resolve_module_settings`
        decides whether to trust the dict or fall back, and
        :meth:`get_enabled_modules` reports the answer to the client as
        ``configured`` so the navigation can tell "everything is switched off"
        from "nothing has been chosen yet".

        A key that is simply absent means "this field did not exist when the
        dict was written", not "off". Both writers persist the whole field
        set, so the only way a field goes missing is that it was added to
        ``ModuleSettings`` afterwards — and reading those as False would
        switch a live module off for every existing installation on upgrade,
        which is the failure CLAUDE.md pitfall 19 is about. Absent keys are
        left out here so Pydantic applies the declared default.

        Trust is asked of what was actually *stored*, never of the resolved
        model: a field merely falling back to a True default is no evidence
        the dict survived onboarding, and counting it would disarm the
        recovery path.
        """
        modules = settings_dict.get("modules")
        if not isinstance(modules, dict) or not modules:
            return None
        stored = {
            f: bool(modules[f]) for f in ModuleSettings.model_fields if f in modules
        }
        if any(stored.values()) or modules.get("_user_configured"):
            return stored
        return None

    async def _resolve_module_settings(
        self,
        settings_dict: Dict[str, Any],
        org: Optional["Organization"] = None,
    ) -> ModuleSettings:
        """
        Build ModuleSettings from org.settings.modules — the single
        canonical source of truth for module enablement.

        For backward-compatibility with installations that completed
        onboarding before modules were written to org.settings, we
        perform a one-time migration from OnboardingStatus.enabled_modules
        and persist the result so subsequent reads are fast and consistent.

        Safety net: if org.settings.modules exists but ALL configurable
        modules are False AND the dict was NOT explicitly saved by the
        Settings page (_user_configured flag), we check OnboardingStatus
        to recover from failed dual-writes during onboarding.
        """
        field_names = list(ModuleSettings.model_fields.keys())

        stored = self._trusted_stored_modules(settings_dict)
        if stored is not None:
            return ModuleSettings(**stored)

        # No stored dict, or the all-off shape that signals a failed
        # onboarding dual-write — fall through to OnboardingStatus.

        # ── Migration from OnboardingStatus ──
        # OnboardingStatus is a system-wide singleton (single-org install) with
        # no organization_id column, so the row can only be tied to an org by
        # the organization_name it recorded during setup. Require that match —
        # seeding from a row that names a different org would leak another
        # tenant's module choices (and then persist them below). No match →
        # fall through to defaults (fail closed).
        onboarding = None
        if org is not None:
            onboarding_result = await self.db.execute(select(OnboardingStatus).limit(1))
            candidate = onboarding_result.scalars().first()
            if candidate is not None and candidate.organization_name == org.name:
                onboarding = candidate

        if onboarding and onboarding.enabled_modules:
            enabled_list = onboarding.enabled_modules
            # Map onboarding IDs (may be hyphenated) to field names
            enabled_fields: set[str] = set()
            for mod_id in enabled_list:
                field = self._ONBOARDING_ID_TO_FIELD.get(mod_id)
                if field:
                    enabled_fields.add(field)

            # The setup rule, not "everything unnamed is off": that stored
            # Public Information off on every installation old enough to come
            # through here, and the 289504a34d3c backfill runs once, before
            # this does. Imported here because services.onboarding imports
            # this module.
            from app.services.onboarding import modules_from_setup_answers

            answers = modules_from_setup_answers(enabled_fields)
            # A legacy record was written by a setup that never asked about
            # Public Information, so its absence there is not a "no": keep the
            # module's declared default (owner decision 2026-11-04). Today's
            # setup asks, and its answer is stored as given.
            if "public_info" not in enabled_fields:
                answers["public_info"] = ModuleSettings().public_info
            migrated = ModuleSettings(**answers)

            # Persist to org.settings.modules so we never need the
            # fallback again — single source of truth going forward.
            if org is not None:
                await self.get_organization(str(org.id), for_update=True)
                new_settings = copy.deepcopy(org.settings or {})
                new_settings["modules"] = {f: getattr(migrated, f) for f in field_names}
                new_settings["modules"]["_user_configured"] = True
                org.settings = new_settings
                await self.db.flush()

            return migrated

        # No data anywhere — return defaults (standard modules enabled)
        return ModuleSettings()

    async def get_organization_settings(
        self, organization_id: UUID | str, for_update: bool = False
    ) -> OrganizationSettings:
        """
        Get organization settings

        Returns a parsed OrganizationSettings object with defaults if not set.
        ``for_update`` locks the row and reads it under the lock, for a caller
        that builds its update from what it read.
        """
        org = await self.get_organization(organization_id, for_update=for_update)
        if not org:
            # Return default settings if org not found
            return OrganizationSettings()

        # Get settings from JSONB field, or use defaults
        # SEC: Decrypt any encrypted secret fields (backward-compatible with plaintext)
        settings_dict = decrypt_settings_secrets(org.settings or {})

        # Parse contact info visibility settings
        contact_info = settings_dict.get("contact_info_visibility", {})
        contact_settings = ContactInfoSettings(
            enabled=contact_info.get("enabled", False),
            show_email=contact_info.get("show_email", True),
            show_phone=contact_info.get("show_phone", True),
            show_mobile=contact_info.get("show_mobile", True),
        )

        # Parse email service settings. A platform label saved before the
        # schema validated the field is settled onto a known value first, or
        # this read raises for that organization (see normalize_stored_platform).
        # `or {}`: the section is optional and may be stored as null.
        email_service = normalize_stored_platform(
            settings_dict.get("email_service") or {}
        )
        email_settings = (
            EmailServiceSettings(
                **{
                    k: email_service[k]
                    for k in email_service
                    if k in EmailServiceSettings.model_fields
                }
            )
            if email_service
            else EmailServiceSettings()
        )

        # Parse file storage settings
        file_storage = settings_dict.get("file_storage", {})
        file_storage_settings = (
            FileStorageSettings(
                **{
                    k: file_storage[k]
                    for k in file_storage
                    if k in FileStorageSettings.model_fields
                }
            )
            if file_storage
            else FileStorageSettings()
        )

        # Parse auth settings
        from app.schemas.organization import AuthSettings

        auth = settings_dict.get("auth", {})
        auth_settings = (
            AuthSettings(**{k: auth[k] for k in auth if k in AuthSettings.model_fields})
            if auth
            else AuthSettings()
        )

        # Parse module settings (auto-migrates from onboarding if needed)
        module_settings = await self._resolve_module_settings(settings_dict, org=org)

        # Parse membership ID settings
        membership_id_settings = _membership_id_settings_from(
            settings_dict.get("membership_id")
        )

        # Parse department email settings
        dept_email = settings_dict.get("department_email", {})
        dept_email_settings = (
            DepartmentEmailSettings(
                **{
                    k: dept_email[k]
                    for k in dept_email
                    if k in DepartmentEmailSettings.model_fields
                }
            )
            if dept_email
            else DepartmentEmailSettings()
        )

        # Parse department setup checklist acknowledgment state
        setup = settings_dict.get("setup", {})
        setup_settings = SetupProgressSettings(
            acknowledged=[
                key for key in setup.get("acknowledged", []) if isinstance(key, str)
            ]
        )

        # Parse scheduling notification settings. Reconstructed explicitly
        # (rather than left in extra_settings for Pydantic to validate
        # blindly) so a legacy cc_emails entry saved before EmailStr
        # tightened the field is dropped rather than raising — see
        # _valid_emails' docstring.
        scheduling = settings_dict.get("scheduling", {})
        scheduling_settings = (
            SchedulingNotificationSettings(
                **{
                    k: (
                        _valid_emails(scheduling[k])
                        if k == "cc_emails"
                        else scheduling[k]
                    )
                    for k in scheduling
                    if k in SchedulingNotificationSettings.model_fields
                }
            )
            if scheduling
            else SchedulingNotificationSettings()
        )

        equipment_alert_settings = EquipmentCheckAlertSettings.from_stored(
            settings_dict.get("equipment_check_alerts")
        )

        # As with scheduling above: rebuilt so one bad stored address is left
        # out instead of failing the whole settings read.
        drop = settings_dict.get("member_drop_notifications")
        drop_settings = MemberDropNotificationSettings(
            **{
                k: _valid_emails(v) if k == "cc_emails" else v
                for k, v in (drop if isinstance(drop, dict) else {}).items()
                if k in MemberDropNotificationSettings.model_fields
            }
        )

        # Parse forms settings. Rebuilt from the valid entries only: the list
        # is free-form JSON underneath, and a stored entry that is not an exact
        # https origin would otherwise make this whole read raise, for every
        # setting of the organization, not just the embed list.
        forms = settings_dict.get("forms")
        embed_origins = (
            forms.get("embed_allowed_origins") if isinstance(forms, dict) else None
        )
        forms_settings = FormsSettings(
            embed_allowed_origins=valid_embed_origins(
                embed_origins if isinstance(embed_origins, list) else []
            )
        )

        # Read through the policy, which takes only a literal true as on, so
        # a malformed stored value reads as off instead of failing the whole
        # settings read.
        policy = SuspensionPolicy.from_settings(settings_dict)
        suspension_settings = SuspensionSettings(
            may_sign_in=policy.may_sign_in,
            may_attend_events=policy.may_attend_events,
            may_work_shifts=policy.may_work_shifts,
        )

        # Collect extra/custom settings (e.g. station_mode) that aren't
        # covered by a dedicated sub-schema so they round-trip through the API.
        known_keys = {
            "contact_info_visibility",
            "email_service",
            "file_storage",
            "auth",
            "modules",
            "it_team",
            "member_drop_notifications",
            "membership_tiers",
            "membership_id",
            "department_email",
            "setup",
            "scheduling",
            "equipment_check_alerts",
            "forms",
            "suspension",
            "clearance",
        }
        extra_settings = {k: v for k, v in settings_dict.items() if k not in known_keys}

        # it_team is left at its empty default on purpose: it names people with
        # their email and phone, and this answer is cached by the browser and
        # read by every member. get_it_team_settings returns it.
        return OrganizationSettings(
            contact_info_visibility=contact_settings,
            email_service=email_settings,
            file_storage=file_storage_settings,
            auth=auth_settings,
            modules=module_settings,
            membership_id=membership_id_settings,
            department_email=dept_email_settings,
            setup=setup_settings,
            scheduling=scheduling_settings,
            member_drop_notifications=drop_settings,
            equipment_check_alerts=equipment_alert_settings,
            forms=forms_settings,
            suspension=suspension_settings,
            clearance=ClearanceSettings.model_validate(
                ClearancePolicy.from_settings(settings_dict).as_settings()
            ),
            **extra_settings,
        )

    async def get_it_team_settings(self, organization_id: UUID | str) -> ITTeamSettings:
        """The department's IT & Backup Contacts, as last saved"""
        org = await self.get_organization(organization_id)
        if not org:
            raise ValueError("Organization not found")
        return _it_team_settings_from((org.settings or {}).get("it_team"))

    async def save_clearance_lapses(
        self, organization_id: str, section: Dict[str, Any]
    ) -> None:
        """Replace which lapses count against clearance to staff, whole."""
        # Locked for the reason given in update_organization_settings.
        org = await self.get_organization(organization_id, for_update=True)
        if not org:
            raise ValueError("Organization not found")
        current = copy.deepcopy(org.settings or {})
        current[LAPSE_SETTINGS_KEY] = section
        org.settings = current
        await self.db.commit()

    async def update_organization_settings(
        self,
        organization_id: UUID | str,
        settings_update: Dict[str, Any],
        may_configure_delegated_email: bool = False,
        confirm_delegated_email_change: Optional[Callable[[], Awaitable[None]]] = None,
        may_change_mail_account: bool = False,
        may_choose_clearing_programs: bool = False,
    ) -> OrganizationSettings:
        """
        Update organization settings

        Args:
            organization_id: The organization ID
            settings_update: Dictionary of settings to update
            may_configure_delegated_email: The caller holds ``admin.access``,
                so may set up or change Gmail sending through a domain-wide
                delegated service account. Defaults to refusing, so a caller
                that never thought about it fails closed.
            confirm_delegated_email_change: Awaited when this save sets up or
                changes that service account, before anything is written; the
                endpoints pass the step-up check (USR-12). Required whenever
                ``may_configure_delegated_email`` is true: without it such a
                change is refused, again so a new caller fails closed.
            may_change_mail_account: The caller holds
                ``system.manage_mail_server``, so may change which server or
                account sends the department's email. Defaults to refusing.
            may_choose_clearing_programs: The caller checked who may choose the
                training programs that clear a member. Without it that part of
                the clearance section is left as it was.

        Returns:
            Updated OrganizationSettings
        """
        # Locked: the whole settings JSON is written back, so an unlocked read
        # reverted a concurrent locked writer's change (the tier ladder, a
        # membership-type change, the member-number counter) (app-review ORU6-4).
        org = await self.get_organization(organization_id, for_update=True)
        if not org:
            raise ValueError("Organization not found")

        # SEC: the saved email link domain decides where password-reset and
        # ballot links send people for the whole deployment, and has its own
        # endpoint behind system.manage_link_domain. The settings schemas allow
        # extra keys, so without this a settings.manage holder could write it
        # here and skip that permission and its allowed-host check. The same
        # holds for the record of a passed S3 connection test: only
        # file_storage_service.activate_remote may write it, after the test.
        settings_update = {
            k: v
            for k, v in settings_update.items()
            if k not in ("email_link_domain", FILE_STORAGE_ACTIVATION_KEY)
            # The tier ladder has its own endpoint (members.manage), which
            # refuses removing an occupied tier, a ladder whose years fall as
            # it rises, and duplicate ids. Written here, a settings.manage
            # holder skipped all three and could drop members out of the
            # operational body and the electorate (app-review ORU6-3).
            and k != "membership_tiers"
            # What members see of their own medical screenings has its own
            # endpoint behind medical_screening.manage. Written here, a
            # settings.manage holder could open members' clinical records
            # without that permission.
            and k != "medical_screening"
            # The hours board has its own endpoint, which checks each list's
            # ranks and positions are this department's before storing them.
            and k != "hours_board"
            # Which lapses count against clearance to staff has its own
            # endpoint. It checks the picked requirements, and that the caller
            # may confirm clearance while returns are automatic.
            and k != LAPSE_SETTINGS_KEY
        }
        # The training programs that clear a member are chosen only on the
        # clearance endpoint, which checks each one and that the caller may
        # confirm clearance.
        clearance_update = settings_update.get("clearance")
        if isinstance(clearance_update, dict) and not may_choose_clearing_programs:
            settings_update["clearance"] = {
                k: v for k, v in clearance_update.items() if k != "clearing_program_ids"
            }
        # Likewise the waiver policies, training and business meeting: each
        # has its own endpoint, which requires training.manage or
        # meetings.manage, validates the policy and checks its positions are
        # this department's. Written here it would skip all three, and a value
        # the policy model cannot read turns the feature off for every member
        # without a word (policy_from_settings reads it as the disabled
        # default).
        for policy_section, policy_key in WAIVER_POLICY_LOCATIONS:
            section_update = settings_update.get(policy_section)
            if isinstance(section_update, dict) and policy_key in section_update:
                settings_update[policy_section] = {
                    k: v for k, v in section_update.items() if k != policy_key
                }

        # Deep copy to avoid mutating SQLAlchemy's committed state
        current_settings = copy.deepcopy(org.settings or {})

        # SEC: If the update contains redacted placeholder values ('••••••••'),
        # preserve the existing encrypted values instead of overwriting them.
        # What the client actually sent for the email secrets, before marker
        # substitution: a fresh value is kept across an identity change, a
        # marker or an omission is not.
        email_incoming = settings_update.get("email_service")
        email_submitted_secrets = (
            {k: email_incoming.get(k) for k in EMAIL_SECRET_FIELDS}
            if isinstance(email_incoming, dict)
            else {}
        )

        for section_key in ("email_service", "file_storage"):
            incoming = settings_update.get(section_key)
            existing = current_settings.get(section_key)
            if isinstance(incoming, dict) and isinstance(existing, dict):
                for field, val in incoming.items():
                    if val == REDACTED_SECRET:
                        incoming[field] = existing.get(field)

        # Deep-merge so a partial PATCH of one sub-key doesn't wipe the rest of
        # its section (ORU-9). A shallow {**a, **b} would replace whole sections.
        updated_settings = _deep_merge_settings(current_settings, settings_update)

        # The merge keeps every key the row already had, which is right for a
        # partial PATCH and wrong for the OAuth client credentials the email
        # section no longer has a field for: nothing reads them, but a merge
        # would carry the encrypted secret forward on every save. Prune them
        # once the section is being written anyway.
        email_section = updated_settings.get("email_service")
        # SEC (ADV3-2): clearing the whole section forgets the server and its
        # password, so it needs the same permission as changing them.
        if (
            "email_service" in settings_update
            and not isinstance(email_section, dict)
            and current_settings.get("email_service")
            and not may_change_mail_account
        ):
            raise PermissionError(_MAIL_SERVER_REFUSAL)
        if "email_service" in settings_update and isinstance(email_section, dict):
            for legacy_key in _LEGACY_EMAIL_OAUTH_FIELDS:
                email_section.pop(legacy_key, None)
            # Settle the platform before anything judges it. Two ways a write
            # arrives without a usable one, both of which validated fine
            # before the "other" check existed: a legacy label from a row
            # written when the field was a free string, and no platform key
            # at all — the full-settings PATCH dumps with exclude_unset, which
            # propagates into the nested model, so a partial email_service
            # payload omits it. Left unnormalized, the first spuriously
            # differs from the normalized stored platform and wipes the
            # organization's saved secrets, and the second is refused with
            # "Email cannot be enabled without an email platform" for a
            # configuration that names a perfectly good SMTP host.
            email_section = normalize_stored_platform(email_section)
            updated_settings["email_service"] = email_section
            # A saved email secret belongs to the server / account it was
            # saved for. The identity is judged on the merged section — a
            # partial PATCH that changes only the host still changes it —
            # against the stored one with its platform normalized, so an
            # upgraded row with a legacy label round-trips. On a change, every
            # secret the client did not freshly submit is cleared rather than
            # carried to the new server, where it would be disclosed on the
            # next login (or, for a preset, fail every send).
            stored_section = normalize_stored_platform(
                current_settings.get("email_service") or {}
            )
            identity_changed = connection_identity(
                stored_section.get("platform"), stored_section
            ) != connection_identity(email_section.get("platform"), email_section)
            # SEC (ADV3-2): password-reset and ballot links travel through this
            # server, so an officer who could point it at one of their own
            # could collect the IT Manager's reset link and take over that
            # account. Judged whether or not email is switched on: a server
            # saved while it is off would take effect at the next switch-on.
            # The From address is part of it even where the server signs in as
            # somebody else, since it is who the mail says it is from.
            sender_changed = (stored_section.get("from_email") or None) != (
                email_section.get("from_email") or None
            )
            if (identity_changed or sender_changed) and not may_change_mail_account:
                raise PermissionError(_MAIL_SERVER_REFUSAL)
            # SEC: a delegated service-account key can send as any user in the
            # department's Workspace domain, so choosing it, changing the
            # address it sends as, or replacing the key needs an organization
            # administrator, not just settings.manage (owner decision,
            # 2026-10-25). Saving an unchanged form — a new From name, turning
            # email off — stays open to settings.manage.
            fresh_key = email_submitted_secrets.get("google_service_account_key")
            if uses_google_service_account(email_section) and (
                identity_changed or (fresh_key and fresh_key != REDACTED_SECRET)
            ):
                if not may_configure_delegated_email:
                    raise PermissionError(
                        "Only an organization administrator can set up or change "
                        "Gmail sending with a service account"
                    )
                # Owner decision 2026-11-01 (USR-12): the administrator also
                # re-verifies, but only for this change, so an ordinary email
                # save (a From name, turning email off) never prompts.
                if confirm_delegated_email_change is None:
                    raise PermissionError(
                        "Setting up Gmail sending with a service account needs "
                        "you to confirm your identity"
                    )
                await confirm_delegated_email_change()
            if identity_changed:
                for field in EMAIL_SECRET_FIELDS:
                    fresh = email_submitted_secrets.get(field)
                    if not fresh or fresh == REDACTED_SECRET:
                        email_section[field] = None
            # An enabled configuration that cannot send must not save green.
            # Checked here, on the merged section, so both the dedicated
            # email PATCH and the full settings PATCH enforce it.
            missing = missing_for_enabled(email_section)
            if missing:
                raise ValueError(
                    required_field_message(email_section.get("platform"), missing)
                )
            # Present but unusable is the same failure as absent: it saves
            # green and then cannot send.
            invalid = invalid_for_enabled(email_section)
            if invalid:
                raise ValueError(invalid)

        if "file_storage" in settings_update:
            _refuse_unlisted_s3_endpoint(
                updated_settings.get("file_storage"),
                current_settings.get("file_storage"),
            )

        finance_incoming = settings_update.get("finance")
        if isinstance(finance_incoming, dict):
            await self._settle_second_approver_position(
                organization_id, finance_incoming, updated_settings
            )

        await self._check_repair_maintenance_type(
            organization_id,
            settings_update.get("equipment_check_alerts"),
            current_settings.get("equipment_check_alerts"),
        )

        # SEC: Encrypt secret fields before persisting to the database
        updated_settings = encrypt_settings_secrets(updated_settings)

        org.settings = updated_settings
        await self.db.commit()
        await self.db.refresh(org)
        # Where this department's new files go may have just changed.
        forget_org_storage(organization_id)

        # Return updated settings
        return await self.get_organization_settings(organization_id)

    async def _check_repair_maintenance_type(
        self, organization_id: UUID | str, incoming: Any, stored: Any
    ) -> None:
        """Refuse a repair type that is not this department's or a system one.

        Only a changed value is judged. The scheduling notifications panel
        sends the whole section back on every save, so a type chosen earlier
        and deleted since would otherwise stop that panel saving anything;
        opening a repair checks the stored id again before using it.
        """
        if not isinstance(incoming, dict):
            return
        type_id = incoming.get("repair_maintenance_type_id")
        if not type_id:
            return
        previous = (
            stored.get("repair_maintenance_type_id")
            if isinstance(stored, dict)
            else None
        )
        if type_id == previous:
            return
        found = await self.db.scalar(
            select(ApparatusMaintenanceType.id).where(
                ApparatusMaintenanceType.id == str(type_id),
                or_(
                    ApparatusMaintenanceType.organization_id == str(organization_id),
                    ApparatusMaintenanceType.organization_id.is_(None),
                ),
            )
        )
        if found is None:
            raise ValueError("That maintenance type is not available.")

    async def _settle_second_approver_position(
        self,
        organization_id: UUID | str,
        incoming: Dict[str, Any],
        merged: Dict[str, Any],
    ) -> None:
        """Refuse a dual-approval office the department does not have.

        ``app/utils/finance_settings.py`` reads a slug naming no position as
        nobody, which holds every large request until the setting is fixed —
        right for one that was deleted after it was chosen, wrong to accept
        from a typo. A blank value is stored as null (any approver).
        """
        if "second_approver_position" not in incoming:
            return
        value = incoming.get("second_approver_position")
        slug = value.strip() if isinstance(value, str) else ""
        section = merged.get("finance")
        if not isinstance(section, dict):
            return
        if not slug:
            section["second_approver_position"] = None
            return
        result = await self.db.execute(
            select(Position.slug).where(
                Position.organization_id == str(organization_id),
                func.lower(Position.slug) == slug.lower(),
            )
        )
        stored = result.scalars().first()
        if stored is None:
            raise ValueError(
                "The position chosen for the second approval does not exist"
            )
        section["second_approver_position"] = stored

    async def get_enabled_modules(
        self, organization_id: UUID | str
    ) -> EnabledModulesResponse:
        """
        Get enabled modules for an organization

        Returns the list of enabled module IDs from organization settings.
        Uses the ModuleSettings schema to determine which modules are enabled.
        """
        org = await self.get_organization(organization_id)
        if not org:
            # Return default (essential modules only)
            default_modules = ModuleSettings()
            return EnabledModulesResponse(
                enabled_modules=default_modules.get_enabled_modules(),
                module_settings=default_modules,
            )

        settings_dict = org.settings or {}
        module_settings = await self._resolve_module_settings(settings_dict, org=org)

        enabled = module_settings.get_enabled_modules()

        # Safeguard: if NO configurable modules are enabled (only essential
        # ones remain), something is likely misconfigured.  Log a warning so
        # operators can investigate.
        configurable_fields = list(ModuleSettings.model_fields.keys())
        if not any(getattr(module_settings, f) for f in configurable_fields):
            logger.warning(
                "All configurable modules are disabled for org {} — "
                "users will see a minimal navigation.  Check the "
                "organization's module settings.",
                organization_id,
            )

        # Asked of org.settings *after* resolving, not of the dict we were
        # handed: the OnboardingStatus migration inside the resolver writes a
        # real configuration back, and reading the pre-resolution dict would
        # report that organization as unconfigured for one more request.
        return EnabledModulesResponse(
            enabled_modules=enabled,
            module_settings=module_settings,
            configured=self._trusted_stored_modules(org.settings or {}) is not None,
        )

    async def update_module_settings(
        self, organization_id: UUID | str, module_updates: Dict[str, bool]
    ) -> EnabledModulesResponse:
        """
        Update module settings for an organization

        Args:
            organization_id: The organization ID
            module_updates: Dictionary of module_id -> enabled status

        Returns:
            Updated EnabledModulesResponse
        """
        org = await self.get_organization(organization_id, for_update=True)
        if not org:
            raise ValueError("Organization not found")

        # Get current settings — _resolve_module_settings will auto-migrate
        # from onboarding data if org.settings.modules is empty.
        current_settings = org.settings or {}
        resolved = await self._resolve_module_settings(current_settings, org=org)
        # Deep copy after potential migration flush to avoid shared references
        current_settings = copy.deepcopy(org.settings or {})
        field_names = list(ModuleSettings.model_fields.keys())
        current_modules = current_settings.get(
            "modules",
            {f: getattr(resolved, f) for f in field_names},
        )

        # Merge the incoming toggles and mark as explicitly configured.
        # The resolved layer sits between the two so a field added to
        # ModuleSettings since this dict was written is persisted at its
        # resolved value rather than staying absent — otherwise the dict never
        # self-heals and every read keeps depending on the default fallback.
        updated_modules = {
            **current_modules,
            **{f: getattr(resolved, f) for f in field_names},
            **module_updates,
            "_user_configured": True,
        }
        current_settings["modules"] = updated_modules

        org.settings = current_settings
        await self.db.commit()
        await self.db.refresh(org)

        # Return updated enabled modules
        return await self.get_enabled_modules(organization_id)

    async def get_membership_id_settings(
        self, organization_id: UUID | str
    ) -> MembershipIdSettings:
        """Get membership ID settings for an organization."""
        org_settings = await self.get_organization_settings(organization_id)
        return org_settings.membership_id

    async def membership_number_in_use(
        self,
        organization_id: UUID | str,
        membership_number: str,
        exclude_user_id: Optional[str] = None,
    ) -> bool:
        """Whether any member row in the org holds this membership number.

        Deleted rows count. ``idx_user_org_membership_number`` is unique over
        every row, and an anonymized member keeps its number with ``deleted_at``
        set, so a check that skipped deleted rows passed a number the insert
        then refused with an IntegrityError.
        """
        query = (
            select(func.count())
            .select_from(User)
            .where(
                User.organization_id == str(organization_id),
                User.membership_number == membership_number,
            )
        )
        if exclude_user_id is not None:
            query = query.where(User.id != str(exclude_user_id))
        result = await self.db.execute(query)
        return (result.scalar() or 0) > 0

    async def membership_number_reserved(
        self,
        organization_id: UUID | str,
        membership_number: str,
        exclude_user_id: Optional[str] = None,
    ) -> bool:
        """Whether a former member's number is being held for their return.

        A soft-deleted member's number moves to ``previous_membership_number``
        so the unique index is free, and reactivation gives it back. A member
        may return many years later, so the department's rule is that the
        number stays theirs: it is never issued automatically and cannot be
        typed in for anybody else. ``exclude_user_id`` is the member being
        edited, who may be given their own old number back.
        """
        query = (
            select(func.count())
            .select_from(User)
            .where(
                User.organization_id == str(organization_id),
                User.previous_membership_number == membership_number,
            )
        )
        if exclude_user_id is not None:
            query = query.where(User.id != str(exclude_user_id))
        result = await self.db.execute(query)
        return (result.scalar() or 0) > 0

    async def ensure_membership_number_available(
        self,
        organization_id: UUID | str,
        membership_number: str,
        exclude_user_id: Optional[str] = None,
    ) -> None:
        """Refuse a typed-in number that another member holds or once held.

        Raises ``ValueError`` with a message fit for the officer who typed it.
        """
        if await self.membership_number_in_use(
            organization_id, membership_number, exclude_user_id
        ):
            raise ValueError("A member with this membership number already exists")
        if await self.membership_number_reserved(
            organization_id, membership_number, exclude_user_id
        ):
            raise ValueError(
                "This membership number belonged to a former member and is kept "
                "for them in case they return. Reactivate that member to give it "
                "back, or choose another number"
            )

    async def _membership_number_ever_held(
        self, organization_id: UUID | str, membership_number: str
    ) -> bool:
        """Whether any member, current or former, holds or held this number."""
        result = await self.db.execute(
            select(func.count())
            .select_from(User)
            .where(
                User.organization_id == str(organization_id),
                or_(
                    User.membership_number == membership_number,
                    User.previous_membership_number == membership_number,
                ),
            )
        )
        return (result.scalar() or 0) > 0

    async def _first_free_membership_id(
        self,
        organization_id: UUID | str,
        settings: MembershipIdSettings,
        start: int,
        year: int,
    ) -> tuple[str, int]:
        """The first never-held ID at or after ``start``, and the number it uses.

        Shared by the generator and the preview so the preview shows the ID
        that will actually be issued rather than one already taken. The search
        is capped so a pathological, dense ID space cannot spin forever.
        """
        max_attempts = 100_000
        number = start
        for _ in range(max_attempts):
            candidate = membership_numbers.format_membership_number(
                settings.pattern,
                prefix=settings.prefix,
                padding=settings.padding,
                number=number,
                year=year,
            )
            if len(candidate) > membership_numbers.MAX_MEMBERSHIP_NUMBER_LENGTH:
                raise ValueError(
                    f"The next membership number, {candidate}, is longer than "
                    f"{membership_numbers.MAX_MEMBERSHIP_NUMBER_LENGTH} characters. "
                    "Shorten the number pattern in Members settings"
                )
            if not await self._membership_number_ever_held(organization_id, candidate):
                return candidate, number
            number += 1
        raise ValueError(
            f"Unable to generate a unique membership ID after {max_attempts} attempts"
        )

    @staticmethod
    def _counter_start(
        settings: MembershipIdSettings, counter_year: Any, year: int
    ) -> int:
        """Where the counter stands for ``year``, before skipping taken numbers.

        A yearly counter restarts at ``start_number`` once the period moves on.
        No recorded period means the counter has not issued since yearly reset
        was switched on, and ``next_number`` is whatever the officer set it to
        -- restarting it then would discard that choice.

        Otherwise the counter never issues below ``start_number``: that is the
        number a department says its members start at, and raising it should
        take effect without the officer also having to move the counter.
        """
        if settings.reset_yearly and counter_year is not None and counter_year != year:
            return settings.start_number
        return max(settings.next_number, settings.start_number)

    async def preview_next_membership_id(
        self, organization_id: UUID | str
    ) -> Optional[str]:
        """The ID the next auto-generated member would receive, or None.

        None when numbering or auto-generation is off: nothing will be assigned
        automatically, so there is nothing to preview. Read-only — the counter
        is not advanced.
        """
        org = await self.get_organization(organization_id)
        if not org:
            return None
        raw = (org.settings or {}).get("membership_id") or {}
        mid = _membership_id_settings_from(raw)
        if not mid.enabled or not mid.auto_generate:
            return None
        year = _membership_period_year(mid, org_today(org))
        membership_id, _ = await self._first_free_membership_id(
            organization_id,
            mid,
            self._counter_start(mid, raw.get("counter_year"), year),
            year,
        )
        return membership_id

    async def generate_next_membership_id(
        self, organization_id: UUID | str
    ) -> Optional[str]:
        """
        Generate the next membership ID for a new member.

        Builds the ID from the org's number pattern and counter, then
        atomically advances the counter. Never issues a number any member,
        current or former, has held. Returns None if auto-generation is
        disabled.
        """
        # Lock the org row FOR UPDATE so two concurrent member creations can't
        # both read the same next_number and mint duplicate membership IDs
        # (TOCTOU on the JSON counter). The lock is released at commit/rollback.
        org = await self.get_organization(organization_id, for_update=True)
        if not org:
            return None

        settings_dict = copy.deepcopy(org.settings or {})
        raw = settings_dict.get("membership_id") or {}
        mid = _membership_id_settings_from(raw)

        if not mid.enabled or not mid.auto_generate:
            return None

        year = _membership_period_year(mid, org_today(org))
        membership_id, number = await self._first_free_membership_id(
            organization_id,
            mid,
            self._counter_start(mid, raw.get("counter_year"), year),
            year,
        )

        raw["next_number"] = number + 1
        raw["counter_year"] = year
        settings_dict["membership_id"] = raw
        org.settings = settings_dict
        await self.db.flush()

        return membership_id
