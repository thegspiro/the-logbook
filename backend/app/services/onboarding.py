"""
Onboarding Service

Handles first-time system setup and configuration.
This module guides users through initial setup and can be disabled once complete.
"""

import copy
from datetime import UTC, datetime
from typing import Any, Dict, Iterable, List, Optional
from uuid import UUID

from loguru import logger
from sqlalchemy import delete, func, or_, select
from sqlalchemy.exc import IntegrityError, OperationalError, ProgrammingError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import log_audit_event
from app.core.config import settings
from app.core.constants import ROLE_IT_MANAGER, ROLE_MEMBER
from app.core.permissions import default_positions_for
from app.core.security import email_fingerprints
from app.core.seed_admin_hours import seed_admin_hours_data
from app.core.utils import (
    generate_display_code,
    generate_uuid,
    list_within_detail_limit,
)
from app.models.facilities import Facility, FacilityStatus, FacilityType
from app.models.location import Location
from app.models.onboarding import OnboardingStatus
from app.models.training import BasicApparatus
from app.models.user import IdentifierType, Organization, OrganizationType, Role, User
from app.schemas.organization import MembershipTierSettings
from app.services.auth_service import AuthService
from app.services.document_service import DocumentService
from app.services.grant_federal_programs import seed_federal_program_opportunities
from app.services.location_service import (
    LocationService,
    save_system_named_location,
)
from app.services.operational_rank_service import OperationalRankService
from app.services.organization_service import OrganizationService
from app.services.suggestion_service import SuggestionService
from app.utils.minutes_attendance import NEW_DEPARTMENT_ATTENDANCE_LISTING
from app.utils.minutes_settings import ATTENDANCE_LISTING_FLAG, MINUTES_SETTINGS_KEY
from app.utils.positions import normalize_stored_positions

# ── Modules the setup wizard offers ───────────────────────────────────────
#
# The wizard's module step is driven by the frontend registry
# (frontend/src/modules/onboarding/config/moduleRegistry.ts), and a module the
# registry does not list can never be enabled during setup — it stays off in
# Organization.settings.modules, marked as an explicit choice, and the whole
# feature is invisible to members until somebody finds the Settings → Modules
# toggle. That is what happened to the Department Store, so the two lists are
# now named here and compared by tests/test_onboarding_module_parity.py.

ONBOARDING_CORE_MODULES = ["members", "events", "documents", "forms"]

# The core modules the server keeps on whatever is stored: the list
# ModuleSettings.get_enabled_modules adds, and the cards the Modules step shows
# as "Always on" (ALWAYS_ON_MODULE_IDS in the frontend registry). Custom Forms
# is core (shown with the others) but not always on: the step offers Skip, it
# is a stored ModuleSettings field, and Settings → Modules can turn it off.
# configure_modules used to force the whole core list on, so it stored Forms on
# where the completion step honoured the skip.
# tests/test_onboarding_module_defaults.py holds it to both of those.
ONBOARDING_ALWAYS_ON_MODULES = ["members", "events", "documents"]

ONBOARDING_OFFERED_MODULES = [
    # Operations
    "training",
    "inventory",
    "medical_supplies",
    "scheduling",
    "apparatus",
    "facilities",
    "storefront",
    # Governance
    "elections",
    "minutes",
    "reports",
    # Communication
    "notifications",
    # Owner decision 2026-11-01 (workflow review W01-24): asked during setup
    # rather than left at its default, so the department decides whether it
    # runs public pages.
    "public_info",
    # Advanced
    "integrations",
    # Membership
    "prospective_members",
]

# Real modules that setup deliberately does not ask about — they are configured
# later, from Settings → Modules, and a department is not expected to decide on
# them during first-run setup. Every remaining ModuleSettings field has to be
# either core, offered, or listed here; the partition is asserted by
# tests/test_onboarding_module_parity.py, so adding a module without deciding
# where it belongs fails rather than quietly landing off-by-default.
ONBOARDING_SETTINGS_ONLY_MODULES = [
    "communications",
    "finance",
    "grants",
    "history",
    "hr_payroll",
    "incidents",
    "links",
    "medical_screening",
    "testing",
]

# Storable module settings that no screen offers any more. Owner decision
# 2026-11-01 (workflow review W01-23): Mobile App Access was offered by setup
# and by Settings → Modules while nothing read the switch — the app installs
# and works on a phone either way. The field stays on ModuleSettings so stored
# settings and the modules API are unchanged, and the id stays accepted so a
# setup session saved before the change still validates.
ONBOARDING_RETIRED_MODULES = ["mobile"]

# Accepted from older saved sessions but not presented by the wizard. These are
# not ModuleSettings fields, so they are stored in OnboardingStatus and go no
# further; do not add to this list.
ONBOARDING_LEGACY_MODULES = [
    "compliance",
    "meetings",
    "fundraising",
    "equipment",
    "vehicles",
    "budget",
]


# Every module row the Positions step's permission editor renders: the whole
# frontend MODULE_REGISTRY, System entries included (RoleSetup passes the full
# registry to buildPermissionCategories). A position's ``permissions`` keys are
# checked against this before anything is stored (owner decision ONB-7): the
# expansion turns any key into ``{key}.view`` / ``{key}.*`` grants, so without
# an allowlist a setup session could mint ``users.*`` or ``audit.*`` — modules
# the editor never shows. tests/test_onboarding_role_clamps.py holds it to the
# registry file.
ONBOARDING_POSITION_EDITOR_MODULE_IDS: frozenset[str] = frozenset(
    {*ONBOARDING_CORE_MODULES, *ONBOARDING_OFFERED_MODULES, "positions", "settings"}
)


def _with_hyphenated(ids: set[str]) -> set[str]:
    """Accept "hr-payroll" wherever "hr_payroll" is accepted.

    Saved onboarding sessions carry both spellings, and the wizard's own
    config routes are hyphenated.
    """
    return ids | {module_id.replace("_", "-") for module_id in ids}


def modules_from_setup_answers(enabled: Iterable[str]) -> dict[str, bool]:
    """The ``Organization.settings.modules`` dict a set of setup answers means.

    - A module named in the answers is on.
    - A module setup asked about and the answers do not name is off: a real
      "no".
    - Every other module keeps its declared ``ModuleSettings`` default.

    Writing False for a module the wizard never showed turns "nobody was asked"
    into "the department said no", which is how Public Information came to be
    stored off on every fresh install despite defaulting on. Setup now asks
    about Public Information itself (owner decision 2026-11-01, confirmed
    2026-11-04, workflow review W01-24), so its answer decides. A module the
    answers do name stays on even if today's wizard no longer offers it, so a
    choice recorded by an older setup is not dropped.

    The one rule for every writer of setup answers:
    ``OnboardingService.configure_modules``, the completion step's copy of the
    session into the organization, and ``OrganizationService``'s one-time build
    from the legacy onboarding record.
    """
    from app.schemas.organization import ModuleSettings

    # Hyphenated ids ("hr-payroll") come from older saved sessions.
    normalized = {module_id.replace("-", "_") for module_id in enabled}
    asked_about = set(ONBOARDING_CORE_MODULES) | set(ONBOARDING_OFFERED_MODULES)
    defaults = ModuleSettings()
    return {
        key: (
            True
            if key in normalized
            else False if key in asked_about else getattr(defaults, key)
        )
        for key in ModuleSettings.model_fields
    }


# Every module ID the onboarding endpoints will accept, from any step.
#
# There were three of these lists — the wizard's, the session endpoint's, and
# the Settings screen's — and they disagreed. Storefront was added to one of
# them, which is how enabling the Department Store could get as far as the
# final Continue and then fail validation with "Invalid modules". A single set
# is the only thing that keeps a newly offered module working end to end;
# tests/test_onboarding_module_parity.py holds it to the offered list.
ONBOARDING_ACCEPTED_MODULE_IDS: frozenset[str] = frozenset(
    _with_hyphenated(
        {
            *ONBOARDING_CORE_MODULES,
            *ONBOARDING_OFFERED_MODULES,
            *ONBOARDING_SETTINGS_ONLY_MODULES,
            *ONBOARDING_RETIRED_MODULES,
            *ONBOARDING_LEGACY_MODULES,
        }
    )
)


def onboarding_station_columns(station: Dict[str, Any]) -> Dict[str, Optional[str]]:
    """The Facility columns an onboarding station row is saved as.

    Shared by the save and by the stations step's replay check, which compares
    a resent row with the saved one column by column: the two must agree on
    what a row is stored as, or an unchanged replay would read as an edit.
    """

    def clean(key: str) -> Optional[str]:
        return (station.get(key) or "").strip() or None

    return {
        "name": (station.get("name") or "").strip(),
        "facility_number": clean("station_number"),
        "address_line1": clean("address"),
        "city": clean("city"),
        "state": clean("state"),
        "zip_code": clean("zip_code"),
        "phone": clean("phone"),
        "email": clean("email"),
    }


def onboarding_apparatus_columns(unit: Dict[str, Any]) -> Dict[str, Any]:
    """The BasicApparatus columns an onboarding unit is saved as. See
    ``onboarding_station_columns`` for why this is shared."""
    unit_number = (unit.get("unit_number") or "").strip()
    positions = normalize_stored_positions(
        [str(p).strip() for p in (unit.get("positions") or []) if str(p).strip()]
    )
    return {
        "unit_number": unit_number,
        "name": (unit.get("name") or "").strip() or unit_number,
        "apparatus_type": (unit.get("apparatus_type") or "engine").strip().lower(),
        "min_staffing": max(1, int(unit.get("min_staffing") or 1)),
        "positions": positions or None,
    }


class OnboardingService:
    """
    Manages the onboarding process for first-time system setup
    """

    # The wizard's step order, mirroring frontend `config/steps.ts`.
    #
    # Ordered by what a department can answer, not by what the system wants to
    # store. Identity is second so the remainder of setup belongs to a real
    # account rather than to an anonymous 30-minute session. The encryption
    # key is third: it is the one thing setup cannot finish without, and the
    # account just created is the one recorded as having confirmed it. What
    # the department uses (modules, ranks, stations, apparatus) precedes the
    # external integrations (email, storage, sign-in), which are the steps that
    # send an operator away to find credentials and are all skippable.
    #
    # `name` values are persisted in `OnboardingStatus.steps_completed` and one
    # of them is load-bearing in `complete_onboarding`'s `required_steps`, so
    # they are stable identifiers: reorder the ids, never rename a step.
    STEPS = [
        {
            "id": 1,
            "name": "organization",
            "title": "Organization Setup",
            "description": "Set up your fire department or emergency services organization",
            "required": True,
        },
        {
            "id": 2,
            "name": "admin_user",
            "title": "Create System Owner",
            "description": "Create the first admin user with secure credentials",
            "required": True,
        },
        {
            "id": 3,
            "name": "key_custody",
            "title": "Encryption Key",
            "description": "Confirm the encryption key is stored separately from the server and its backups",
            "required": True,
        },
        {
            "id": 4,
            "name": "modules",
            "title": "Select Modules",
            "description": "Choose which modules to enable for your organization",
            "required": False,
        },
        {
            "id": 5,
            "name": "roles",
            "title": "Ranks & Positions",
            "description": "Configure the rank ladder, positions and permissions",
            "required": False,
        },
        {
            "id": 6,
            "name": "stations",
            "title": "Stations",
            "description": "Add the stations beyond headquarters",
            "required": False,
        },
        {
            "id": 7,
            "name": "apparatus",
            "title": "Apparatus",
            "description": "Add your engines, trucks, and ambulances",
            "required": False,
        },
        {
            "id": 8,
            "name": "it_team",
            "title": "IT Team & Backup Access",
            "description": "Configure IT team and backup access",
            "required": False,
        },
        {
            "id": 9,
            "name": "email_platform",
            "title": "Email Platform",
            "description": "Select your email service provider",
            "required": False,
        },
        {
            "id": 10,
            "name": "email_config",
            "title": "Email Configuration",
            "description": "Configure email settings",
            "required": False,
        },
        {
            "id": 11,
            "name": "file_storage",
            "title": "File Storage",
            "description": "Choose your file storage solution",
            "required": False,
        },
        {
            "id": 12,
            "name": "authentication",
            "title": "Authentication",
            "description": "Select authentication method",
            "required": False,
        },
        {
            "id": 13,
            "name": "navigation",
            "title": "Navigation Layout",
            "description": "Choose your preferred navigation layout",
            "required": False,
        },
    ]

    # How many times `start_onboarding` re-reads after losing the insert race.
    # Each loss costs one rollback and one re-read; three is far past what a
    # genuine race needs and still bounded, so a pathological loop cannot hang
    # the request.
    _START_RACE_ATTEMPTS = 3

    def __init__(self, db: AsyncSession):
        self.db = db

    async def needs_onboarding(self) -> bool:
        """
        Check if the system needs onboarding

        Returns:
            True if onboarding is needed, False if already completed
        """
        try:
            # `.first()`, not `scalar_one_or_none()`, on both of these.
            #
            # The table is a singleton and is now constrained to be one (see
            # ONBOARD-7), but this read has to survive a database that is
            # ALREADY duplicated -- one written before that constraint existed.
            # `scalar_one_or_none()` raised MultipleResultsFound there, which
            # turned two harmless rows into a permanent 500 on
            # GET /onboarding/status and left setup with no way forward.
            #
            # Either row answers the only question being asked ("is there a
            # completed one? an in-progress one?"), so taking the first is
            # correct rather than merely tolerant, and it is what lets the
            # de-duplicating migration reach an installation that is already
            # stuck.

            # First, check if onboarding is explicitly marked as completed
            result = await self.db.execute(
                select(OnboardingStatus)
                .where(OnboardingStatus.is_completed.is_(True))
                .limit(1)
            )
            completed = result.scalars().first()

            if completed:
                return False

            # Check if there's an onboarding in progress (not completed)
            result = await self.db.execute(
                select(OnboardingStatus)
                .where(OnboardingStatus.is_completed.is_(False))
                .limit(1)
            )
            in_progress = result.scalars().first()

            if in_progress:
                # Onboarding is in progress, needs to continue
                return True

            # No OnboardingStatus found - check if this is a legacy installation
            # (organizations exist but no onboarding record was ever created)
            count_result = await self.db.execute(select(func.count(Organization.id)))
            org_count = count_result.scalar() or 0

            if org_count > 0:
                # Legacy installation - auto-mark as completed
                await self._mark_legacy_completed()
                return False

            # No onboarding status and no organizations - needs onboarding
            return True
        except (ProgrammingError, OperationalError):
            # Tables don't exist yet (migrations haven't run).
            # Treat as needing onboarding — the frontend will show the
            # setup wizard, and subsequent requests will work once
            # migrations complete.
            await self.db.rollback()
            return True

    async def get_onboarding_status(self) -> Optional[OnboardingStatus]:
        """
        Get current onboarding status

        Returns:
            OnboardingStatus object or None if not started
        """
        try:
            result = await self.db.execute(
                select(OnboardingStatus)
                .order_by(OnboardingStatus.created_at.desc())
                .limit(1)
            )
            onboarding_status: Optional[OnboardingStatus] = result.scalar_one_or_none()
            return onboarding_status
        except (ProgrammingError, OperationalError):
            await self.db.rollback()
            return None

    async def start_onboarding(
        self, ip_address: Optional[str] = None, user_agent: Optional[str] = None
    ) -> OnboardingStatus:
        """
        Start the onboarding process

        Get-or-create, and the "or create" is contended. Two concurrent callers
        both read "none exists" and both insert; the wizard's own page load
        issues them in parallel, so an ordinary first run reaches it. There is
        nothing to lock instead -- the conflicting row does not exist yet, so
        `FOR UPDATE` has no target (CLAUDE.md pitfall #27). The unique index on
        `singleton` decides the race, and the loser adopts the winner's row.

        Args:
            ip_address: IP address of user starting onboarding
            user_agent: User agent string

        Returns:
            OnboardingStatus object
        """
        last_error: Optional[IntegrityError] = None

        for _ in range(self._START_RACE_ATTEMPTS):
            existing = await self.get_onboarding_status()
            if existing and not existing.is_completed:
                return existing

            status = OnboardingStatus(
                current_step=1,
                steps_completed={},
                setup_ip_address=ip_address,
                setup_user_agent=user_agent,
            )

            try:
                # Inside a SAVEPOINT: a failed flush otherwise poisons the whole
                # session and takes the caller's transaction down with it. The
                # nested block rolls back just this statement.
                async with self.db.begin_nested():
                    self.db.add(status)
                    await self.db.flush()
            except IntegrityError as exc:
                last_error = exc
                # Roll back the TRANSACTION, not just the SAVEPOINT, and this is
                # the part that is easy to get wrong: under InnoDB's default
                # REPEATABLE READ this session's snapshot was taken at its first
                # read -- before the winner committed -- so re-reading inside it
                # finds nothing and we would raise on a row that demonstrably
                # exists. Only a new transaction sees the winner.
                #
                # Nothing is lost by doing so. Every caller reaches here having
                # only read (the completion check and the owner check), so there
                # is no work in this transaction to discard.
                await self.db.rollback()
                continue

            await self.db.refresh(
                status,
                attribute_names=["created_at", "updated_at", "setup_started_at"],
            )
            return status

        # Losing every attempt is no longer a race worth retrying. Prefer the
        # row that beat us over an error, and only raise if there genuinely is
        # none -- a concurrent /reset truncates the table, and then there is no
        # winner to defer to and no duplicate being avoided.
        winner = await self.get_onboarding_status()
        if winner is not None:
            return winner
        if last_error is not None:
            raise last_error
        raise RuntimeError("Unable to start onboarding")

    async def verify_security_configuration(self) -> Dict[str, Any]:
        """
        Verify that security settings are properly configured

        Returns:
            Dictionary with verification results
        """
        issues = []
        warnings = []
        passed = True

        # Check SECRET_KEY
        _insecure = ("INSECURE_DEFAULT", "CHANGE_ME", "change_me")
        if not settings.SECRET_KEY or any(p in settings.SECRET_KEY for p in _insecure):
            issues.append(
                {
                    "field": "SECRET_KEY",
                    "severity": "critical",
                    "message": (
                        "SECRET_KEY is not set or uses an insecure default. "
                        "Generate a secure key in your .env file."
                    ),
                    "fix": (
                        'Run: python -c "import secrets; print(secrets.token_urlsafe(64))"'
                        " and set SECRET_KEY in .env"
                    ),
                }
            )
            passed = False
        elif len(settings.SECRET_KEY) < 32:
            issues.append(
                {
                    "field": "SECRET_KEY",
                    "severity": "critical",
                    "message": "SECRET_KEY is too short. Must be at least 32 characters.",
                    "fix": 'Generate a longer key with: python -c "import secrets; print(secrets.token_urlsafe(64))"',
                }
            )
            passed = False

        # Check ENCRYPTION_KEY
        if not settings.ENCRYPTION_KEY or any(
            p in settings.ENCRYPTION_KEY for p in _insecure
        ):
            issues.append(
                {
                    "field": "ENCRYPTION_KEY",
                    "severity": "critical",
                    "message": (
                        "ENCRYPTION_KEY is not set or uses an insecure default. "
                        "Generate a secure key in your .env file."
                    ),
                    "fix": (
                        'Run: python -c "import secrets; print(secrets.token_hex(32))"'
                        " and set ENCRYPTION_KEY in .env"
                    ),
                }
            )
            passed = False

        # Check database password
        if not settings.DB_PASSWORD or any(
            p in settings.DB_PASSWORD for p in _insecure
        ):
            issues.append(
                {
                    "field": "DB_PASSWORD",
                    "severity": "critical",
                    "message": "Database password is using default value",
                    "fix": "Set a strong database password in .env file",
                }
            )
            passed = False

        # Check if in production with DEBUG=True
        if settings.ENVIRONMENT == "production" and settings.DEBUG:
            warnings.append(
                {
                    "field": "DEBUG",
                    "severity": "high",
                    "message": "DEBUG mode is enabled in production environment",
                    "fix": "Set DEBUG=false in .env file",
                }
            )

        # Check password policy
        if settings.PASSWORD_MIN_LENGTH < 12:
            warnings.append(
                {
                    "field": "PASSWORD_MIN_LENGTH",
                    "severity": "medium",
                    "message": "Password minimum length is below recommended 12 characters",
                    "fix": "Set PASSWORD_MIN_LENGTH=12 or higher",
                }
            )

        # Check CORS origins
        if "*" in str(settings.ALLOWED_ORIGINS):
            warnings.append(
                {
                    "field": "ALLOWED_ORIGINS",
                    "severity": "high",
                    "message": "CORS is allowing all origins (*)",
                    "fix": "Restrict ALLOWED_ORIGINS to specific domains",
                }
            )

        # Safety check: if passed=False but no issues, add a generic issue
        # This prevents the UI from showing "Please fix the following errors" with empty bullets
        if not passed and len(issues) == 0:
            issues.append(
                {
                    "field": "CONFIGURATION",
                    "severity": "critical",
                    "message": (
                        "Security configuration check failed but no specific issues "
                        "were identified. Please review logs for details."
                    ),
                    "fix": "Check application logs for more information about the security validation failure.",
                }
            )

        return {
            "passed": passed,
            "issues": issues,
            "warnings": warnings,
            "total_issues": len(issues),
            "total_warnings": len(warnings),
        }

    async def create_organization(
        self,
        name: str,
        slug: str,
        organization_type: str = "fire_department",
        description: Optional[str] = None,
        settings_dict: Optional[Dict[str, Any]] = None,
        # New comprehensive fields
        timezone: str = "America/New_York",
        phone: Optional[str] = None,
        fax: Optional[str] = None,
        email: Optional[str] = None,
        website: Optional[str] = None,
        # Mailing address
        mailing_address_line1: Optional[str] = None,
        mailing_address_line2: Optional[str] = None,
        mailing_city: Optional[str] = None,
        mailing_state: Optional[str] = None,
        mailing_zip: Optional[str] = None,
        mailing_country: str = "USA",
        # Physical address
        physical_address_same: bool = True,
        physical_address_line1: Optional[str] = None,
        physical_address_line2: Optional[str] = None,
        physical_city: Optional[str] = None,
        physical_state: Optional[str] = None,
        physical_zip: Optional[str] = None,
        physical_country: Optional[str] = "USA",
        # Department identifiers
        identifier_type: str = "department_id",
        fdid: Optional[str] = None,
        state_id: Optional[str] = None,
        department_id: Optional[str] = None,
        # Additional info
        county: Optional[str] = None,
        founded_year: Optional[int] = None,
        logo: Optional[str] = None,
    ) -> Organization:
        """
        Create the first organization during onboarding

        Args:
            name: Organization name
            slug: URL-friendly slug
            organization_type: Type of organization (fire_department, ems_only, fire_ems_combined)
            description: Optional description
            settings_dict: Optional organization settings
            timezone: Organization timezone (e.g., America/New_York)
            phone: Main phone number
            fax: Fax number
            email: Main contact email
            website: Organization website URL
            mailing_address_*: Mailing address fields
            physical_address_same: Whether physical address is same as mailing
            physical_address_*: Physical address fields (if different)
            identifier_type: Type of identifier (fdid, state_id, department_id)
            fdid: Fire Department ID (NFIRS)
            state_id: State license/certification number
            department_id: Internal department ID
            county: County/jurisdiction
            founded_year: Year organization was founded
            logo: Logo as base64 data URL or external URL

            Note: EIN/tax_id can be added later via organization settings when
            enabling the Financial or Reports module.

        Returns:
            Created Organization object
        """
        # Validate slug is URL-safe
        if not slug.replace("-", "").replace("_", "").isalnum():
            raise ValueError(
                "Slug must contain only letters, numbers, hyphens, and underscores"
            )

        # Single-instance onboarding provisions exactly ONE organization. Reject
        # a second org outright: a leaked/replayed in-progress session could
        # otherwise create several (each with its own default roles), and
        # downstream "first active org" logic would silently pick one and strand
        # the rest -- including create_system_owner's own "first active org"
        # lookup, so a second, attacker-created org that wins the race could
        # receive the real operator's System Owner account instead of its own.
        #
        # This was a plain read-then-write with nothing serializing it -- the
        # exact shape ONB3-30-3 found and fixed one call below, in
        # create_system_owner (CLAUDE.md pitfall #27: "a capacity check is a
        # read-then-write and needs the row locked"). Reproduced against a
        # real database: two concurrent /organization calls both read "no
        # organization exists" and both created one -- 2/2 succeeded, two
        # rows in `organizations`. There is no Organization row to lock yet
        # (the conflicting row does not exist until the loser has already
        # lost), so onboarding_status is the parent to lock instead -- exactly
        # one row from /start onward (ONBOARD-7's unique constraint), and
        # always present by the time this method can be reached at all (the
        # session required to call it is only mintable after /start has
        # created it). The existence check must then be a locking read too,
        # not a plain one: under InnoDB's default REPEATABLE READ, a loser
        # that already took its own snapshot would still see zero
        # organizations after winning the onboarding_status lock, and would
        # create a second one anyway.
        await self.db.execute(select(OnboardingStatus).with_for_update())
        any_org = await self.db.execute(
            select(Organization.id).limit(1).with_for_update()
        )
        if any_org.scalar_one_or_none() is not None:
            raise ValueError("An organization has already been created")

        # Check if organization already exists
        result = await self.db.execute(
            select(Organization).where(Organization.slug == slug)
        )
        existing = result.scalar_one_or_none()
        if existing:
            raise ValueError(f"Organization with slug '{slug}' already exists")

        # Map organization type string to enum
        org_type_enum = OrganizationType.FIRE_DEPARTMENT
        if organization_type == "ems_only":
            org_type_enum = OrganizationType.EMS_ONLY
        elif organization_type == "fire_ems_combined":
            org_type_enum = OrganizationType.FIRE_EMS_COMBINED

        # Map identifier type string to enum
        id_type_enum = IdentifierType.DEPARTMENT_ID
        if identifier_type == "fdid":
            id_type_enum = IdentifierType.FDID
        elif identifier_type == "state_id":
            id_type_enum = IdentifierType.STATE_ID

        # The membership ladder is seeded here rather than left to whoever
        # opens the screen first. It decides the ballot electorate, who may
        # hold office and who is graded for training, and `advance_all` does
        # nothing at all while `settings["membership_tiers"]` is absent — so an
        # organization created without it had no ladder, no advancement, and a
        # setup screen reading "No tiers configured" beneath its own copy about
        # the arrangement we ship. Stored state and the screen now agree from
        # the first request.
        #
        # A caller that supplied its own block keeps it verbatim.
        org_settings: Dict[str, Any] = dict(settings_dict or {})
        org_settings.setdefault(
            "membership_tiers", MembershipTierSettings().model_dump()
        )
        # Owner decision 2026-11-01: a department set up from now on lists
        # only who attended on its minutes. Written here, at creation, rather
        # than by changing how an absent value reads, so a department that
        # predates the decision keeps listing everyone across an upgrade.
        minutes_section = org_settings.get(MINUTES_SETTINGS_KEY)
        minutes_section = (
            dict(minutes_section) if isinstance(minutes_section, dict) else {}
        )
        minutes_section.setdefault(
            ATTENDANCE_LISTING_FLAG, NEW_DEPARTMENT_ATTENDANCE_LISTING
        )
        org_settings[MINUTES_SETTINGS_KEY] = minutes_section

        # Create organization with all fields
        org = Organization(
            name=name,
            slug=slug,
            organization_type=org_type_enum,
            type=organization_type,  # Keep legacy field for compatibility
            description=description,
            settings=org_settings,
            active=True,
            # Timezone
            timezone=timezone,
            # Contact info
            phone=phone,
            fax=fax,
            email=email,
            website=website,
            # Mailing address
            mailing_address_line1=mailing_address_line1,
            mailing_address_line2=mailing_address_line2,
            mailing_city=mailing_city,
            mailing_state=mailing_state,
            mailing_zip=mailing_zip,
            mailing_country=mailing_country,
            # Physical address
            physical_address_same=physical_address_same,
            physical_address_line1=physical_address_line1,
            physical_address_line2=physical_address_line2,
            physical_city=physical_city,
            physical_state=physical_state,
            physical_zip=physical_zip,
            physical_country=physical_country,
            # Identifiers
            identifier_type=id_type_enum,
            fdid=fdid,
            state_id=state_id,
            department_id=department_id,
            # Additional info
            county=county,
            founded_year=founded_year,
            logo=logo,
        )

        self.db.add(org)
        await self.db.flush()
        await self.db.refresh(org)  # Refresh to load all attributes properly

        # Create default roles for organization, narrowed to this agency type
        await self._create_default_roles(org.id, org_type_enum.value)

        # After the positions: its reviewer is the seeded Compliance Officer.
        await SuggestionService(self.db).seed_compliance_box(org.id)

        # The Federal Programs on the Grant Opportunities page are this
        # department's own opportunity records (owner decision, 2026-11-01).
        await seed_federal_program_opportunities(self.db, org.id)

        # Create headquarters facility from station address
        await self._create_headquarters_facility(org)

        # Update onboarding status
        status = await self.get_onboarding_status()
        if status:
            status.organization_name = name
            # The coerced value, not the raw argument: the enum column above
            # silently falls back to fire_department for anything it does not
            # recognise, and a status record that disagrees with the
            # organization row is a second answer to the same question.
            status.organization_type = org_type_enum.value
            await self._mark_step_completed(status, "organization")

        return org

    async def _create_headquarters_facility(self, org: Organization):
        """Create a headquarters facility from the organization's physical address.

        Uses the physical address (or mailing address if same) from onboarding
        to auto-create the primary station/headquarters as a facility record,
        so the Facilities module is pre-populated with the station's address.

        Falls back to mailing address when physical address is selected but
        fields are missing, ensuring the facility always has address data when
        the organization has a mailing address on file.
        """
        # Determine address source: physical address if different, else mailing
        if org.physical_address_same:
            addr_line1 = org.mailing_address_line1
            addr_line2 = org.mailing_address_line2
            city = org.mailing_city
            state = org.mailing_state
            zip_code = org.mailing_zip
        else:
            addr_line1 = org.physical_address_line1
            addr_line2 = org.physical_address_line2
            city = org.physical_city
            state = org.physical_state
            zip_code = org.physical_zip

            # Fall back to mailing address if physical fields are missing.
            # This guards against direct API calls that set
            # physical_address_same=False without providing the actual address.
            if not addr_line1 and org.mailing_address_line1:
                logger.warning(
                    "Physical address selected but missing — falling back to "
                    "mailing address for headquarters facility"
                )
                addr_line1 = org.mailing_address_line1
                addr_line2 = org.mailing_address_line2
                city = org.mailing_city
                state = org.mailing_state
                zip_code = org.mailing_zip

        facility_type, facility_status = await self._resolve_facility_defaults(org)
        if not facility_type or not facility_status:
            logger.warning(
                "No facility types/statuses available for org {} — skipping "
                "headquarters facility creation",
                org.id,
            )
            return

        await self._create_facility_with_location(
            org=org,
            name=org.name,
            facility_number="Station 1",
            facility_type_id=facility_type.id,
            status_id=facility_status.id,
            address_line1=addr_line1,
            address_line2=addr_line2,
            city=city,
            state=state,
            zip_code=zip_code,
            phone=org.phone,
            email=org.email,
            fax=org.fax,
        )

    async def _resolve_facility_defaults(
        self, org: Organization
    ) -> tuple[Optional[FacilityType], Optional[FacilityStatus]]:
        """Resolve the facility type and status new stations should be created with.

        Preference order for the type is: the station type matching the
        organization type ("EMS Station" for EMS-only, "Fire Station"
        otherwise), then any active type, then any active type after forcing
        the system defaults to seed. That last step matters because a fresh
        install whose seed migration did not run has no facility types at all,
        and silently skipping station creation would lose the admin's input.
        """
        default_type_name = (
            "EMS Station"
            if org.organization_type == OrganizationType.EMS_ONLY
            else "Fire Station"
        )

        def _org_scoped(model):
            return or_(
                model.organization_id == org.id,
                model.organization_id.is_(None),
            )

        async def _find_type(name: Optional[str]) -> Optional[FacilityType]:
            query = select(FacilityType).where(
                _org_scoped(FacilityType),
                FacilityType.is_active.is_(True),
            )
            if name:
                query = query.where(FacilityType.name == name)
            result = await self.db.execute(query.limit(1))
            facility_type: Optional[FacilityType] = result.scalars().first()
            return facility_type

        facility_type = await _find_type(default_type_name) or await _find_type(None)

        if not facility_type:
            # Seed data may be missing — attempt auto-creation
            from app.services.facilities_service import FacilitiesService

            await FacilitiesService(self.db)._ensure_system_defaults(str(org.id))
            facility_type = await _find_type(default_type_name) or await _find_type(
                None
            )

        async def _find_status(name: Optional[str]) -> Optional[FacilityStatus]:
            query = select(FacilityStatus).where(
                _org_scoped(FacilityStatus),
                FacilityStatus.is_active.is_(True),
            )
            if name:
                query = query.where(FacilityStatus.name == name)
            result = await self.db.execute(query.limit(1))
            facility_status: Optional[FacilityStatus] = result.scalars().first()
            return facility_status

        facility_status = await _find_status("Operational") or await _find_status(None)

        return facility_type, facility_status

    async def _create_facility_with_location(
        self,
        *,
        org: Organization,
        name: str,
        facility_number: Optional[str],
        facility_type_id: str,
        status_id: str,
        address_line1: Optional[str],
        address_line2: Optional[str] = None,
        city: Optional[str],
        state: Optional[str],
        zip_code: Optional[str],
        phone: Optional[str] = None,
        email: Optional[str] = None,
        fax: Optional[str] = None,
    ) -> Facility:
        """Create a Facility and its linked Location.

        Every station needs both records: the Facility drives the Facilities
        module (maintenance, inspections), while the Location is what the
        Events location picker, QR check-in, and scheduling read. Creating one
        without the other leaves a station that exists in one module and is
        invisible in the others.
        """
        facility = Facility(
            id=generate_uuid(),
            organization_id=org.id,
            name=name,
            facility_number=facility_number,
            facility_type_id=facility_type_id,
            status_id=status_id,
            address_line1=address_line1,
            address_line2=address_line2,
            city=city,
            state=state,
            zip_code=zip_code,
            county=org.county,
            phone=phone,
            fax=fax,
            email=email,
            is_owned=True,
            is_archived=False,
            status_changed_at=datetime.now(UTC),
        )

        self.db.add(facility)
        await self.db.flush()

        display_code = await self._generate_unique_display_code()

        # Two stations may be entered under one name; their locations (no
        # building) may not share it (LOC-41), so the later is numbered.
        await save_system_named_location(
            self.db,
            org.id,
            name,
            None,
            None,
            {
                "id": generate_uuid(),
                "address": address_line1,
                "city": city,
                "state": state,
                "zip": zip_code,
                "facility_id": facility.id,
                "is_active": True,
                "display_code": display_code,
            },
        )

        return facility

    async def _generate_unique_display_code(self, max_attempts: int = 20) -> str:
        """Generate a display code that doesn't collide with existing ones."""
        for attempt in range(max_attempts):
            length = 8 if attempt < 10 else 12
            code = generate_display_code(length=length)
            result = await self.db.execute(
                select(Location.id).where(Location.display_code == code)
            )
            if result.scalar_one_or_none() is None:
                return code
        raise ValueError("Unable to generate a unique display code.")

    async def _create_default_roles(self, organization_id: str, organization_type: str):
        """Create default positions for an organization.

        Uses DEFAULT_POSITIONS from permissions.py as the single source of
        truth, narrowed to what this kind of agency actually has: an EMS-only
        service is given no Firefighter position, and its chief is a Chief. The
        agency type is taken as an argument rather than re-read, because the
        only caller has just written the organization row and holds it — see
        ``OperationalRankService._seed_set`` for the case that goes the other
        way. It is required rather than defaulted so a second caller has to
        decide what kind of agency it is seeding instead of inheriting a fire
        department by omission.

        The it_manager position (priority 100, all permissions) serves as
        the System Owner position for the person who sets up the platform.
        The user may later customize which positions to keep during the PositionSetup
        onboarding step.

        This runs exactly once per install — ``create_organization`` rejects a
        second organization — and has no idempotency guard of its own. The
        unique index on ``(organization_id, slug)`` is what would catch a
        second pass.
        """
        for slug, role_data in default_positions_for(organization_type).items():
            role = Role(
                organization_id=organization_id,
                name=role_data["name"],
                slug=slug,
                description=role_data["description"],
                # Copy: the seven rank-mirroring entries hold the *same* list
                # object as the rank registry (pitfall #23), so persisting the
                # reference would let an in-place edit of one row rewrite a
                # module constant — and with it every other org's seed.
                permissions=list(role_data["permissions"]),
                is_system=role_data.get("is_system", True),
                priority=role_data["priority"],
                kind=role_data.get("kind", "office"),
            )
            self.db.add(role)

        await self.db.flush()

    async def replace_onboarding_stations(
        self,
        organization_id: str,
        stations: List[Dict[str, Any]],
        previous_facility_ids: List[str],
    ) -> List[str]:
        """Create the additional stations collected during onboarding.

        The wizard lets the admin go back and edit this step, so the previous
        pass's records are removed first — identified by the ids the session
        recorded, never by "everything that is not the HQ". Deleting by shape
        would take out stations an admin created in another tab.

        Args:
            organization_id: Organization UUID
            stations: dicts with name, station_number, address, city, state,
                zip_code, phone, email
            previous_facility_ids: facility ids created by an earlier pass

        Returns:
            The facility ids created by this pass.
        """
        org = await self._get_organization(organization_id)
        if not org:
            raise ValueError("Organization not found")

        if previous_facility_ids:
            # Locations FK to facilities without a cascade, so they go first.
            # Through the shared rule: a station location something already
            # names (an event, a meeting, training history) is deactivated and
            # kept rather than tripping its ON DELETE RESTRICT key.
            previous_locations = (
                await self.db.execute(
                    select(Location).where(
                        Location.organization_id == organization_id,
                        Location.facility_id.in_(previous_facility_ids),
                    )
                )
            ).scalars()
            location_service = LocationService(self.db)
            for location in list(previous_locations):
                await location_service.remove_location(location)
            await self.db.execute(
                delete(Facility).where(
                    Facility.organization_id == organization_id,
                    Facility.id.in_(previous_facility_ids),
                )
            )
            await self.db.flush()

        if not stations:
            return []

        facility_type, facility_status = await self._resolve_facility_defaults(org)
        if not facility_type or not facility_status:
            raise ValueError(
                "No facility types or statuses are available. "
                "Station setup cannot continue."
            )

        created_ids: List[str] = []
        for station in stations:
            columns = onboarding_station_columns(station)
            if not columns["name"]:
                continue

            facility = await self._create_facility_with_location(
                org=org,
                name=columns["name"] or "",
                facility_number=columns["facility_number"],
                facility_type_id=facility_type.id,
                status_id=facility_status.id,
                address_line1=columns["address_line1"],
                city=columns["city"],
                state=columns["state"],
                zip_code=columns["zip_code"],
                phone=columns["phone"],
                email=columns["email"],
            )
            created_ids.append(facility.id)

        return created_ids

    async def replace_onboarding_apparatus(
        self,
        organization_id: str,
        apparatus: List[Dict[str, Any]],
        previous_apparatus_ids: List[str],
    ) -> List[str]:
        """Create the apparatus collected during onboarding.

        Writes ``BasicApparatus`` rather than the full Apparatus module record:
        onboarding collects only what shift staffing needs (unit number, type,
        minimum staffing, riding positions), and BasicApparatus is exactly that
        shape. Departments that enable the Apparatus module later get the full
        record with maintenance history and inventory on top.

        Like stations, a re-submission replaces only the rows this step created.
        """
        if previous_apparatus_ids:
            await self.db.execute(
                delete(BasicApparatus).where(
                    BasicApparatus.organization_id == organization_id,
                    BasicApparatus.id.in_(previous_apparatus_ids),
                )
            )
            await self.db.flush()

        created_ids: List[str] = []
        for unit in apparatus:
            columns = onboarding_apparatus_columns(unit)
            if not columns["unit_number"]:
                continue

            record = BasicApparatus(
                id=generate_uuid(),
                organization_id=organization_id,
                is_active=True,
                **columns,
            )
            self.db.add(record)
            created_ids.append(record.id)

        await self.db.flush()
        return created_ids

    async def _get_organization(self, organization_id: str) -> Optional[Organization]:
        result = await self.db.execute(
            select(Organization).where(Organization.id == organization_id)
        )
        organization: Optional[Organization] = result.scalar_one_or_none()
        return organization

    async def _deferred_rank(
        self,
        organization_id: str,
        chosen: Optional[str],
        contact: int,
    ) -> Optional[str]:
        """The rank to store for an IT contact, or ``None``.

        A *deferred* write: the rank is chosen at step 10 and the account is
        created at completion, with the ladder edited at step 11 in between.
        Two things follow from that gap.

        It must not resurrect a deleted rank. ``resolve_rank_code`` honours the
        built-in seed codes for an organization with no rank rows — right for
        a department never seeded, wrong here, because a department that
        removes every rung on the ladder step would otherwise still get an
        account holding ``captain`` and the static Captain grants that come
        with it.
        ``resolve_configured_rank_code`` requires a row, which onboarding always
        has: the ladder is seeded on arrival at that step.

        And it must not fail the whole of setup. The rank is optional, and a
        department that names one here and then removes it from its own ladder
        has made a coherent choice, twice. So an unresolvable value is dropped
        with a warning rather than raised: a contact with no rank is a member an
        officer sets one for later, which is recoverable, while a failed
        completion is not.
        """
        chosen = (chosen or "").strip()
        if not chosen:
            return None
        rank_service = OperationalRankService(self.db)
        resolved = await rank_service.resolve_configured_rank_code(
            organization_id, chosen
        )
        if resolved is None:
            # Loguru formats with str.format, not %-style: the printf
            # placeholders logged literally and recorded neither the rank nor
            # the contact, which is the whole content of the warning.
            logger.warning(
                "Dropping rank {rank!r} for IT contact {contact} during "
                "onboarding: the organization has no such rank",
                rank=chosen,
                contact=contact,
            )
        return resolved

    async def create_it_team_users(
        self,
        organization_id: str,
        it_team_members: List[Dict[str, Any]],
    ) -> List[User]:
        """
        Create user accounts for IT team members collected during onboarding.

        Each member gets an ACTIVE account with ``must_change_password`` set
        so they are forced to choose their own password on first login.
        They are assigned the default ``member`` role.

        Args:
            organization_id: Organization UUID
            it_team_members: List of dicts with keys: name, email, phone, role
                and an optional rank

        Returns:
            List of created User objects
        """
        auth_service = AuthService(self.db)
        org_service = OrganizationService(self.db)
        created_users: List[User] = []

        # Look up the member role once
        member_role_result = await self.db.execute(
            select(Role).where(
                Role.organization_id == organization_id, Role.slug == ROLE_MEMBER
            )
        )
        member_role = member_role_result.scalar_one_or_none()

        # *contact* is the row's place in the wizard's list (1-based), which
        # a log line names instead of the address (Pitfall #33).
        for contact, member in enumerate(it_team_members, start=1):
            email = member.get("email", "").strip()
            name = member.get("name", "").strip()
            phone = member.get("phone", "").strip()

            if not email or not name:
                continue

            # Split name into first/last
            name_parts = name.split(None, 1)
            first_name = name_parts[0]
            last_name = name_parts[1] if len(name_parts) > 1 else ""

            # Generate username from email local part
            username = email.split("@")[0].lower()
            username = "".join(c for c in username if c.isalnum() or c in "-_")
            if not username:
                username = first_name.lower()

            # Check if a user with this email already exists (e.g. the System Owner)
            existing = await self.db.execute(
                select(User).where(
                    User.email_hash.in_(email_fingerprints(email)),
                    User.organization_id == organization_id,
                )
            )
            existing_user = existing.scalar_one_or_none()
            if existing_user:
                # The primary IT contact row is auto-populated with the System
                # Owner, so this is the *ordinary* case, not an edge one — and
                # returning here discarded the rank chosen for that row without
                # a word.
                #
                # Only when the account has no rank yet. The rank step runs
                # after this one and offers the System Owner its own picker, so
                # a rank already set there is the later and more deliberate
                # choice; overwriting it from a row filled in two screens
                # earlier would be the same silent loss in the other direction.
                if existing_user.rank is None:
                    deferred = await self._deferred_rank(
                        organization_id, member.get("rank"), contact
                    )
                    if deferred is not None:
                        existing_user.rank = deferred
                        await self.db.flush()
                continue

            # Check for username conflict and append a suffix if needed
            base_username = username
            suffix = 1
            while True:
                dup = await self.db.execute(
                    select(User).where(
                        User.username == username,
                        User.organization_id == organization_id,
                    )
                )
                if dup.scalar_one_or_none() is None:
                    break
                username = f"{base_username}{suffix}"
                suffix += 1

            # Generate a secure temporary password that passes validation
            from app.core.security import generate_temporary_password

            temp_password = generate_temporary_password()

            # Numbered in the order the wizard collected them, continuing the
            # sequence the System Owner started. Nothing here to type a number
            # into, so this is the only chance these accounts get one without an
            # officer editing each profile after setup.
            user, error = await auth_service.register_user(
                organization_id=organization_id,
                username=username,
                email=email,
                password=temp_password,
                first_name=first_name,
                last_name=last_name,
                membership_number=await org_service.generate_next_membership_id(
                    UUID(organization_id)
                ),
            )

            if error or not user:
                continue

            # Force password change on first login
            user.must_change_password = True
            # A contact with no phone is NULL, not an encrypted empty string.
            user.phone = phone or None

            # The rank the wizard collected for this contact, if any.
            #
            # Resolved rather than stored verbatim, and dropped rather than
            # refused when it does not resolve. The rank step runs after the IT
            # team step, so a department that names a rank here and then removes
            # it from its ladder would otherwise fail the whole of setup at the
            # final Continue over an optional field. A contact with no rank is
            # a member an officer sets a rank for later; a contact with an
            # unresolvable one is a member with no seats and no permissions and
            # nothing saying why.
            user.rank = await self._deferred_rank(
                organization_id, member.get("rank"), contact
            )

            # Assign member role
            if member_role:
                await self.db.refresh(user, ["positions"])
                if member_role not in user.positions:
                    user.positions.append(member_role)

            await self.db.flush()
            # Refresh server-computed updated_at to prevent MissingGreenlet
            await self.db.refresh(user, attribute_names=["updated_at"])
            created_users.append(user)

        return created_users

    async def create_system_owner(
        self,
        organization_id: str,
        username: str,
        email: str,
        password: str,
        first_name: str,
        last_name: str,
        membership_number: Optional[str] = None,
    ) -> User:
        """
        Create the System Owner (IT Manager) user

        This is the first user created during onboarding. They receive
        the ``it_manager`` position with wildcard permissions.

        Args:
            organization_id: Organization UUID
            username: Username
            email: Email address
            password: Plain text password (will be hashed)
            first_name: First name
            last_name: Last name
            membership_number: Optional membership number

        Returns:
            Created User object
        """
        # The System Owner is the FIRST user created during onboarding. Refuse to
        # mint a second wildcard-permission owner: without this, a leaked/replayed
        # in-progress session -- or, since the resumability fix, a second
        # session minted by an unrelated caller during the org-exists-but-
        # no-owner-yet window (see `_require_owner_authority`'s own
        # docstring: "before the owner exists the wizard is unauthenticated by
        # design") -- could call /system-owner concurrently with the real
        # operator and create two full-access "*" accounts, one attacker-
        # controlled. Reproduced against a real database: two concurrent
        # calls both read "no user exists" and both created a user (see
        # docs/security-review/ONB3-30-onboarding.md, pass 4).
        #
        # There is no user row to lock yet -- the conflicting row does not
        # exist until the loser has already lost (CLAUDE.md pitfall #27's
        # "nothing to lock instead" case, same shape ONBOARD-7 hit for
        # onboarding_status). onboarding_status is the parent to lock
        # instead: exactly one row from /start onward (enforced by
        # ONBOARD-7's unique constraint), and always present by the time this
        # method can be reached at all. The existence check must then be a
        # locking read too, not a plain one -- InnoDB's REPEATABLE READ
        # answers a plain SELECT from this transaction's own snapshot even
        # after the row lock is granted, so a loser that already holds an
        # older snapshot would still see zero users after winning the lock.
        await self.db.execute(select(OnboardingStatus).with_for_update())
        existing_user = await self.db.execute(
            select(User.id).limit(1).with_for_update()
        )
        if existing_user.scalar_one_or_none() is not None:
            raise ValueError("A system owner has already been created")

        # Use AuthService to create user with proper password hashing
        auth_service = AuthService(self.db)

        # The System Owner is member number one, when the department numbers its
        # members at all. Assigned here rather than left for later because the
        # counter only advances for members created after numbering is switched
        # on: a department that turned it on afterwards had its first accounts
        # holding no number and the roster import starting at the number they
        # should have had. A typed number wins -- an officer transcribing an
        # existing badge is not asking for the next one in the sequence.
        assigned_number = membership_number or await OrganizationService(
            self.db
        ).generate_next_membership_id(UUID(organization_id))

        user, error = await auth_service.register_user(
            organization_id=organization_id,
            username=username,
            email=email,
            password=password,
            first_name=first_name,
            last_name=last_name,
            membership_number=assigned_number,
            # The System Owner chooses their own password in the onboarding
            # form, so there is no temporary password to force-change. Leaving
            # this True would 403 every request outside the auth allow-list via
            # the must_change_password gate in get_current_user.
            must_change_password=False,
        )

        if error or not user:
            raise ValueError(error or "Failed to create System Owner user")

        # Assign IT Manager position — the System Owner position for the
        # person who sets up the platform.  This position carries wildcard
        # "*" permissions granting full access.
        result = await self.db.execute(
            select(Role).where(
                Role.organization_id == organization_id, Role.slug == ROLE_IT_MANAGER
            )
        )
        it_manager_position = result.scalar_one_or_none()

        if it_manager_position:
            # Refresh user with positions relationship loaded to avoid MissingGreenlet error
            await self.db.refresh(user, ["positions"])
            user.positions.append(it_manager_position)
            await self.db.flush()

        # Also assign the default "member" position
        member_result = await self.db.execute(
            select(Role).where(
                Role.organization_id == organization_id, Role.slug == ROLE_MEMBER
            )
        )
        member_position = member_result.scalar_one_or_none()
        if member_position and member_position not in user.positions:
            user.positions.append(member_position)
            await self.db.flush()

        # Update onboarding status
        status = await self.get_onboarding_status()
        if status:
            status.admin_email = email
            status.admin_username = username
            await self._mark_step_completed(status, "admin_user")

        # Log event
        await log_audit_event(
            db=self.db,
            event_type="onboarding.admin_created",
            event_category="onboarding",
            severity="INFO",
            user_id=str(user.id),
            username=username,
            event_data={"organization_id": organization_id},
        )

        # Refresh server-computed updated_at to prevent MissingGreenlet
        # if the caller serializes this user object.
        await self.db.refresh(user, attribute_names=["updated_at"])
        return user

    async def configure_modules(self, enabled_modules: List[str]) -> Dict[str, bool]:
        """
        Configure which modules are enabled.

        Writes to **both** OnboardingStatus.enabled_modules (for onboarding
        state tracking) and Organization.settings.modules (the canonical
        source of truth used by the rest of the application).

        Args:
            enabled_modules: List of module names to enable

        Returns:
            Dictionary of module name to enabled status
        """
        # Only the modules the server keeps on regardless are forced; a
        # skipped Custom Forms stays skipped, as it does on completion.
        always_on_modules = list(ONBOARDING_ALWAYS_ON_MODULES)
        available_modules = sorted(ONBOARDING_ACCEPTED_MODULE_IDS)

        # Validate modules
        invalid_modules = [m for m in enabled_modules if m not in available_modules]
        if invalid_modules:
            raise ValueError(
                list_within_detail_limit("Invalid modules: ", invalid_modules)
            )

        final_modules = list(set(enabled_modules) | set(always_on_modules))

        # Update onboarding status
        status = await self.get_onboarding_status()
        if status:
            status.enabled_modules = final_modules
            await self._mark_step_completed(status, "modules")

        # ── Also persist to Organization.settings.modules (canonical store) ──
        modules_dict = modules_from_setup_answers(final_modules)

        result = await self.db.execute(
            select(Organization).order_by(Organization.created_at.asc()).limit(1)
        )
        org = result.scalar_one_or_none()
        if org:
            settings_dict = copy.deepcopy(org.settings or {})
            settings_dict["modules"] = modules_dict
            org.settings = settings_dict
            await self.db.flush()

        return {module: module in final_modules for module in available_modules}

    async def verify_database_connection(self) -> Dict[str, Any]:
        """
        Verify database connectivity and configuration

        Returns:
            Dictionary with connection status
        """
        try:
            # Test query
            result = await self.db.execute(select(func.now()))
            db_time = result.scalar()

            # Check table existence
            result = await self.db.execute(
                select(func.count()).select_from(Organization)
            )
            org_count = result.scalar()

            return {
                "connected": True,
                "database": settings.DB_NAME,
                "host": settings.DB_HOST,
                "port": settings.DB_PORT,
                "server_time": str(db_time),
                "organizations_count": org_count,
                "charset": settings.DB_CHARSET,
            }
        except Exception as e:
            # Log the real error server-side but return a generic message — the
            # raw driver exception can embed the DSN / internal host details.
            logger.error("Database connectivity check failed: {}", e)
            return {
                "connected": False,
                "error": "Could not connect to the database. Check server logs.",
                "database": settings.DB_NAME,
                "host": settings.DB_HOST,
                "port": settings.DB_PORT,
            }

    async def complete_onboarding(
        self, notes: Optional[str] = None
    ) -> OnboardingStatus:
        """
        Mark onboarding as completed

        Args:
            notes: Optional notes about the setup

        Returns:
            Updated OnboardingStatus object
        """
        status = await self.get_onboarding_status()
        if not status:
            raise ValueError("Onboarding has not been started")

        if status.is_completed:
            raise ValueError("Onboarding is already completed")

        # Verify all critical steps are completed. key_custody is required
        # because a lost encryption key cannot be recovered from any backup
        # (docs/FILE_STORAGE_HARDENING.md decision 25).
        required_steps = ["organization", "admin_user", "key_custody"]
        for step in required_steps:
            step_data = (status.steps_completed or {}).get(step)
            if not step_data or not step_data.get("completed", False):
                raise ValueError(f"Required step '{step}' has not been completed")

        # Mark as completed
        status.is_completed = True
        status.completed_at = datetime.now(UTC)
        status.current_step = len(self.STEPS)
        status.setup_notes = notes

        await self.db.flush()

        # Seed default data for the new organization
        await self._seed_default_data(owner_username=status.admin_username)

        # Log completion
        await log_audit_event(
            db=self.db,
            event_type="onboarding.completed",
            event_category="onboarding",
            severity="INFO",
            event_data={
                "organization": status.organization_name,
                "admin_user": status.admin_username,
                "enabled_modules": status.enabled_modules,
            },
        )

        # Refresh server-computed updated_at to prevent MissingGreenlet
        # if the caller serializes this status object.
        await self.db.refresh(status, attribute_names=["updated_at"])
        return status

    @classmethod
    def step_number(cls, step_name: str) -> int:
        """The 1-based position of a step in the wizard.

        Derived rather than passed in. Every caller used to hand over a
        literal alongside the name, and three of them were left behind by
        steps inserted since: the System Owner was recorded as step 7 and the
        module step as 10, against a list where they are 9 and 12, and the
        notifications endpoint recorded a "notifications" step that has never
        existed. ``GET /onboarding/status`` reports ``current_step`` from
        these, so a resumed setup was told it was further back than it was.
        """
        for step in cls.STEPS:
            if step["name"] == step_name:
                step_id = step["id"]
                if not isinstance(step_id, int):
                    raise TypeError(f"Onboarding step {step_name!r} has no integer id")
                return step_id
        raise ValueError(f"Unknown onboarding step: {step_name}")

    async def _mark_step_completed(self, status: OnboardingStatus, step_name: str):
        """Mark a step as completed in onboarding status"""
        step_number = self.step_number(step_name)
        # Copy the dict so SQLAlchemy detects the JSON column mutation.
        # Assigning the same dict object back won't trigger change detection.
        steps = dict(status.steps_completed or {})
        steps[step_name] = {
            "completed": True,
            "completed_at": datetime.now(UTC).isoformat(),
            "step_number": step_number,
        }
        status.steps_completed = steps
        # The last step has no successor, so completing it leaves the wizard
        # on its final step rather than one past the end.
        status.current_step = min(step_number + 1, len(self.STEPS))
        await self.db.flush()

    async def _mark_legacy_completed(self):
        """Mark onboarding as completed for existing installations.

        Races the same way `start_onboarding` does, and from a hotter path:
        this is reached from `needs_onboarding`, which every first page load
        calls. Two concurrent callers on a legacy installation both see no row
        and both insert. Losing that race is harmless -- the winner wrote the
        same "legacy, completed" fact -- so the loser simply stands down.
        """
        status = OnboardingStatus(
            is_completed=True,
            completed_at=datetime.now(UTC),
            current_step=len(self.STEPS),
            steps_completed={"legacy": True},
            setup_notes="Auto-completed for existing installation",
        )
        try:
            async with self.db.begin_nested():
                self.db.add(status)
                await self.db.flush()
        except IntegrityError:
            # Same reason as start_onboarding: the SAVEPOINT rollback has
            # already detached `status`, and the winner wrote the same fact.
            pass

    async def _seed_default_data(self, *, owner_username: Optional[str]):
        """Seed admin hours categories, event mappings and document folders.

        Seeds the department's standard hour-tracking categories and its
        standard Documents folders so they are available immediately after
        setup, credited to the System Owner the wizard recorded
        (*owner_username*). An unscoped ``select(User)`` here
        credited whichever account the database returned first, which could
        be an IT contact created moments earlier at this same completion.
        """
        try:
            org_result = await self.db.execute(
                select(Organization).order_by(Organization.created_at.asc()).limit(1)
            )
            org = org_result.scalar_one_or_none()

            user = None
            if org and owner_username:
                user = (
                    await self.db.execute(
                        select(User).where(
                            User.organization_id == org.id,
                            User.username == owner_username,
                        )
                    )
                ).scalar_one_or_none()
            if org and user is None:
                # The owner is a required step, so this is a backstop: credit
                # the department's earliest account rather than skip the seed.
                user = (
                    await self.db.execute(
                        select(User)
                        .where(User.organization_id == org.id)
                        .order_by(User.created_at.asc())
                        .limit(1)
                    )
                ).scalar_one_or_none()

            if org and user:
                result = await seed_admin_hours_data(self.db, org.id, user.id)
                logger.info(
                    "Seeded {} admin hours categories and {} event mappings",
                    result["categories_count"],
                    result["mappings_created"],
                )
                # Nothing else creates these until somebody files a document
                # or publishes minutes, and other screens (the physicals Info
                # Page, for one) send people to a folder by name before then.
                await DocumentService(self.db).add_missing_system_folders(
                    org.id, user.id
                )
        except Exception as e:
            logger.warning("Non-critical: failed to seed default data: {}", e)

    async def get_system_info(self) -> Dict[str, Any]:
        """
        Get system information for onboarding display

        Returns:
            Dictionary with system info
        """
        return {
            "app_name": settings.APP_NAME,
            "version": settings.VERSION,
            "environment": settings.ENVIRONMENT,
            "database": {
                "type": "MySQL",
                "host": settings.DB_HOST,
                "port": settings.DB_PORT,
                "name": settings.DB_NAME,
            },
            "security": {
                "password_min_length": settings.PASSWORD_MIN_LENGTH,
                "mfa_available": True,
                "session_timeout_minutes": settings.ACCESS_TOKEN_EXPIRE_MINUTES,
                "encryption": "AES-256",
                "password_hashing": "Argon2id",
            },
            "features": {
                "hipaa_security_features": True,
                "section_508_accessible": True,
                "tamper_proof_logging": True,
                "multi_factor_auth": True,
                "role_based_access": True,
            },
        }
