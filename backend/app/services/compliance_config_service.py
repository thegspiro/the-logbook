"""
Compliance Requirements Configuration Service

Manages compliance configuration, profiles, and report generation/storage.
"""

import html
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from loguru import logger
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.constants import OFFICE_CATALOG, position_slugs_for_offices
from app.core.utils import list_within_detail_limit, safe_error_detail
from app.models.admin_hours import AdminHoursCategory
from app.models.compliance_config import (
    ComplianceConfig,
    ComplianceProfile,
    ComplianceReport,
    ReportStatus,
)
from app.models.training import TrainingRequirement
from app.models.user import (
    ACTIVE_ACCOUNT_STATUSES,
    Organization,
    Position,
    User,
    user_positions,
)
from app.services.compliance_officer_service import AnnualComplianceReportService
from app.services.email_service import EmailService, wrap_email_body
from app.services.email_theme import ACCENT_AMBER, fact, facts
from app.services.monthly_training_settings import normalize_monthly_emails
from app.utils.event_count_requirements import normalize_event_count_requirements
from app.utils.external_recipients import audit_external_recipients, dedupe_addresses
from app.utils.model_updates import apply_updates

_OVERRIDE_KEYS = {"compliant_threshold_override", "at_risk_threshold_override"}

_THRESHOLD_ORDER_MESSAGE = (
    "at_risk_threshold must be less than or equal to compliant_threshold"
)


def _check_effective_thresholds(compliant: Any, at_risk: Any) -> None:
    """Refuse an at-risk threshold above the compliant one, as the grader sees it.

    The schemas check the pair only when both halves arrive in one payload.
    A partial update naming one half, or a profile overriding one half and
    inheriting the other from the org, slipped past that check and stored an
    inverted pair, under which the at-risk band is empty: a member below
    compliant drops straight to non-compliant with no warning period.
    """
    if compliant is None or at_risk is None:
        return
    if float(at_risk) > float(compliant):
        raise ValueError(_THRESHOLD_ORDER_MESSAGE)


def _effective(data: Dict[str, Any], key: str, stored: Any, org_default: Any) -> Any:
    """A profile override as the grader will read it after this write.

    A key in the payload replaces the stored override, an explicit null
    clears it, and a cleared or absent override falls back to the org's
    threshold, as ``training_compliance`` resolves it (``is not None``, so
    an override of 0 stands).
    """
    value = data[key] if key in data else stored
    return value if value is not None else org_default


def _drop_required_from_optional(
    data: Dict[str, Any],
    stored_required: Optional[List[str]],
    stored_optional: Optional[List[str]],
) -> None:
    """Keep an id out of a profile's optional list while it is required.

    The grader already treats an id in both lists as required (owner decision
    2026-11-21); this stores it that way. On a partial update the list the
    payload omits is the stored one, so a payload naming only the required
    list can still write ``optional_requirement_ids``: the ids it now
    requires leave it. Safe to run twice: a second pass finds nothing to drop.
    """
    required = (
        data["required_requirement_ids"]
        if "required_requirement_ids" in data
        else stored_required
    )
    optional = (
        data["optional_requirement_ids"]
        if "optional_requirement_ids" in data
        else stored_optional
    )
    if not required or not optional:
        return
    required_set = set(required)
    kept = [rid for rid in optional if rid not in required_set]
    if kept != list(optional):
        data["optional_requirement_ids"] = kept


class ComplianceConfigService:
    """Service for managing compliance configuration."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_config(self, organization_id: str) -> Optional[ComplianceConfig]:
        """Get the compliance config for an organization, with profiles."""
        result = await self.db.execute(
            select(ComplianceConfig)
            .options(selectinload(ComplianceConfig.profiles))
            .where(ComplianceConfig.organization_id == organization_id)
        )
        compliance_config: Optional[ComplianceConfig] = result.scalars().first()
        return compliance_config

    async def create_or_update_config(
        self,
        organization_id: str,
        data: Dict[str, Any],
        updated_by: Optional[str] = None,
    ) -> ComplianceConfig:
        """Create or update the compliance config for an organization."""
        config = await self.get_config(organization_id)

        if "monthly_emails" in data:
            data = {
                **data,
                "monthly_emails": await self._settled_monthly_emails(
                    organization_id,
                    data["monthly_emails"],
                    config.monthly_emails if config is not None else None,
                ),
            }

        _check_effective_thresholds(
            data.get(
                "compliant_threshold",
                config.compliant_threshold if config is not None else None,
            ),
            data.get(
                "at_risk_threshold",
                config.at_risk_threshold if config is not None else None,
            ),
        )
        if config is not None:
            self._check_profiles_against_department(config, data)
        if config is None:
            config = ComplianceConfig(
                organization_id=organization_id,
                updated_by=updated_by,
                **data,
            )
            self.db.add(config)
            try:
                await self.db.flush()
            except IntegrityError:
                # Two concurrent first-time saves for the same org (PUT
                # /config and/or POST /config/initialize) can both read
                # config is None and both attempt an insert; organization_id
                # is unique so the loser's insert fails. Without this, that
                # raw IntegrityError surfaces as an unhandled 500 instead of
                # a clean 400 (Pitfall #1/#4).
                await self.db.rollback()
                raise ValueError(
                    "Compliance configuration already exists for this organization"
                )
        else:
            apply_updates(config, data)
            config.updated_by = updated_by
            await self.db.flush()

        # Re-fetch with profiles. The row was flushed in this transaction, so
        # finding nothing is a broken invariant, not a client error.
        saved = await self.get_config(organization_id)
        if saved is None:
            raise RuntimeError("Compliance configuration was not found after saving")
        return saved

    async def _settled_monthly_emails(
        self, organization_id: str, raw: Any, stored: Any = None
    ) -> Dict[str, Any]:
        """The canonical monthly email settings, with every added position checked.

        A position must be an office key (``chief``, which also finds the
        seeded ``fire_chief``) or a slug of one of this department's own
        positions; anything else would silently email nobody (pitfall #14c).
        Only positions not already in *stored* are checked: the page resubmits
        the stored settings with every save, and a position deleted since must
        not block an unrelated change. A deleted one simply has no holders.
        """
        settled = normalize_monthly_emails(raw)

        def positions(value: Dict[str, Any]) -> set[str]:
            return {
                position
                for key in ("officer_report", "chief_escalation")
                for position in value[key]["positions"]
            }

        named = positions(settled)
        if stored is not None:
            named -= positions(normalize_monthly_emails(stored))
        known = {str(office["key"]) for office in OFFICE_CATALOG}
        unknown = named - known
        if unknown:
            result = await self.db.execute(
                select(Position.slug).where(
                    Position.organization_id == organization_id,
                    Position.slug.in_(sorted(unknown)),
                )
            )
            unknown -= {row[0] for row in result.all()}
        if unknown:
            raise ValueError(
                list_within_detail_limit(
                    "Not a position in this department: ", sorted(unknown)
                )
            )
        return settled

    @staticmethod
    def _check_profiles_against_department(
        config: ComplianceConfig, data: Dict[str, Any]
    ) -> None:
        """Refuse a department threshold that would invert a profile's pair.

        A profile that overrides one half inherits the other from the
        department, so lowering the department's Compliant under a profile's
        own At-Risk (or raising At-Risk over its own Compliant) inverts that
        profile though the department's pair is in order. Every profile is
        checked, active or not: reactivating one does not re-check its
        thresholds. A profile overriding both halves is unaffected.

        Only an inversion this save causes is refused. A profile stored
        inverted before this check existed must not block an unrelated save
        (the reminder schedule, say); it is caught when the profile is edited.
        """
        if "compliant_threshold" not in data and "at_risk_threshold" not in data:
            return

        def pair(profile: Any, compliant: Any, at_risk: Any) -> tuple[Any, Any]:
            # An override of 0 stands; only a null inherits (as the grader
            # reads it).
            return (
                (
                    profile.compliant_threshold_override
                    if profile.compliant_threshold_override is not None
                    else compliant
                ),
                (
                    profile.at_risk_threshold_override
                    if profile.at_risk_threshold_override is not None
                    else at_risk
                ),
            )

        def inverted(compliant: Any, at_risk: Any) -> bool:
            return (
                compliant is not None
                and at_risk is not None
                and float(at_risk) > float(compliant)
            )

        before = (config.compliant_threshold, config.at_risk_threshold)
        after = (
            data.get("compliant_threshold", config.compliant_threshold),
            data.get("at_risk_threshold", config.at_risk_threshold),
        )
        for profile in config.profiles:
            compliant, at_risk = pair(profile, *after)
            if inverted(compliant, at_risk) and not inverted(*pair(profile, *before)):
                raise ValueError(
                    f"{_THRESHOLD_ORDER_MESSAGE}: the {profile.name} profile "
                    f"would grade at-risk from {float(at_risk):g}% "
                    f"but compliant from {float(compliant):g}%. "
                    "Change that profile's override first."
                )

    async def _validate_profile_fks(
        self, organization_id: str, data: Dict[str, Any]
    ) -> None:
        """Reject compliance-profile FK ids that don't belong to the caller's
        org before they are stored.

        A profile stores client-supplied requirement ids, role (position) ids,
        and admin-hours category ids that drive every member's compliance
        evaluation. An unvalidated foreign/garbage id silently corrupts that
        math (a member measured against a requirement that doesn't exist in-org
        drops out or mis-flags) and is a latent cross-tenant disclosure vector
        if a downstream renderer resolves the id without an org filter. Only
        keys present in ``data`` are checked (update passes partial dumps).
        """

        async def _all_in_org(model: Any, ids: List[Any]) -> None:
            wanted = {str(i) for i in ids if i}
            if not wanted:
                return
            result = await self.db.execute(
                select(model.id).where(
                    model.id.in_(list(wanted)),
                    model.organization_id == organization_id,
                )
            )
            found = {str(r) for r in result.scalars().all()}
            if wanted - found:
                raise ValueError(
                    f"One or more {model.__name__} ids are not in this organization"
                )

        if "required_requirement_ids" in data or "optional_requirement_ids" in data:
            await _all_in_org(
                TrainingRequirement,
                (data.get("required_requirement_ids") or [])
                + (data.get("optional_requirement_ids") or []),
            )
        if "role_ids" in data:
            await _all_in_org(Position, data.get("role_ids") or [])
        if "admin_hours_requirements" in data:
            cat_ids = [
                item.get("category_id")
                for item in (data.get("admin_hours_requirements") or [])
                if isinstance(item, dict) and item.get("category_id")
            ]
            await _all_in_org(AdminHoursCategory, cat_ids)

    async def _settle_event_count_requirements(
        self,
        organization_id: str,
        data: Dict[str, Any],
        profile: Optional[ComplianceProfile],
    ) -> None:
        """Check the custom categories and store the canonical shape.

        A category must be one the department defines in its event settings,
        so a typo cannot leave a requirement nothing can ever meet. One the
        profile already carries is kept even after the department retires it,
        so editing the profile is never blocked by an old entry.
        """
        items = data.get("event_count_requirements")
        if "event_count_requirements" not in data or items is None:
            return
        wanted = {
            str(c).strip()
            for item in items
            for c in (item.get("custom_categories") or [])
            if str(c).strip()
        }
        already = {
            str(c)
            for item in ((profile.event_count_requirements if profile else None) or [])
            for c in (item.get("custom_categories") or [])
        }
        unknown = wanted - already
        if unknown:
            organization = await self.db.get(Organization, organization_id)
            events = ((organization.settings if organization else None) or {}).get(
                "events"
            ) or {}
            defined = {
                str(c.get("value"))
                for c in (events.get("custom_event_categories") or [])
                if isinstance(c, dict) and c.get("value")
            }
            if unknown - defined:
                raise ValueError(
                    "An event count requirement names an event category this "
                    "department does not have"
                )
        # An id names one requirement across the department: rosters, reports
        # and reminders look a requirement up by id alone, so one copied into
        # a second profile with its id is given a fresh one.
        others = await self.db.execute(
            select(ComplianceProfile.event_count_requirements)
            .join(ComplianceConfig, ComplianceConfig.id == ComplianceProfile.config_id)
            .where(
                ComplianceConfig.organization_id == organization_id,
                ComplianceProfile.id != (profile.id if profile else ""),
            )
        )
        taken = {
            str(item.get("id"))
            for (stored,) in others.all()
            for item in (stored or [])
            if isinstance(item, dict) and item.get("id")
        }
        data["event_count_requirements"] = normalize_event_count_requirements(
            items, taken=taken
        )

    async def _check_profile_thresholds(
        self, organization_id: str, profile: ComplianceProfile, data: Dict[str, Any]
    ) -> None:
        config = await self.get_config(organization_id)
        _check_effective_thresholds(
            _effective(
                data,
                "compliant_threshold_override",
                profile.compliant_threshold_override,
                config.compliant_threshold if config is not None else None,
            ),
            _effective(
                data,
                "at_risk_threshold_override",
                profile.at_risk_threshold_override,
                config.at_risk_threshold if config is not None else None,
            ),
        )

    async def create_profile(
        self,
        organization_id: str,
        data: Dict[str, Any],
    ) -> ComplianceProfile:
        """Create a compliance profile for the organization's config."""
        config = await self.get_config(organization_id)
        if config is None:
            raise ValueError(
                "Compliance configuration must be set up before creating profiles"
            )

        await self._validate_profile_fks(organization_id, data)
        await self._settle_event_count_requirements(organization_id, data, None)
        if _OVERRIDE_KEYS & data.keys():
            _check_effective_thresholds(
                _effective(
                    data,
                    "compliant_threshold_override",
                    None,
                    config.compliant_threshold,
                ),
                _effective(
                    data, "at_risk_threshold_override", None, config.at_risk_threshold
                ),
            )
        _drop_required_from_optional(data, None, None)
        profile = ComplianceProfile(config_id=config.id, **data)
        self.db.add(profile)
        await self.db.flush()
        await self.db.refresh(profile)
        return profile

    async def update_profile(
        self,
        profile_id: str,
        organization_id: str,
        data: Dict[str, Any],
    ) -> ComplianceProfile:
        """Update a compliance profile."""
        result = await self.db.execute(
            select(ComplianceProfile)
            .join(ComplianceConfig)
            .where(
                ComplianceProfile.id == profile_id,
                ComplianceConfig.organization_id == organization_id,
            )
        )
        profile: Optional[ComplianceProfile] = result.scalars().first()
        if not profile:
            raise ValueError("Profile not found")

        await self._validate_profile_fks(organization_id, data)
        await self._settle_event_count_requirements(organization_id, data, profile)
        if _OVERRIDE_KEYS & data.keys():
            await self._check_profile_thresholds(organization_id, profile, data)
        if "required_requirement_ids" in data or "optional_requirement_ids" in data:
            _drop_required_from_optional(
                data,
                profile.required_requirement_ids,
                profile.optional_requirement_ids,
            )
        apply_updates(profile, data, skip={"config_id", "id"})

        await self.db.flush()
        await self.db.refresh(profile)
        return profile

    async def delete_profile(
        self,
        profile_id: str,
        organization_id: str,
    ) -> str:
        """Delete a compliance profile and return its name for the audit trail."""
        result = await self.db.execute(
            select(ComplianceProfile)
            .join(ComplianceConfig)
            .where(
                ComplianceProfile.id == profile_id,
                ComplianceConfig.organization_id == organization_id,
            )
        )
        profile = result.scalars().first()
        if not profile:
            raise ValueError("Profile not found")

        name = profile.name
        await self.db.delete(profile)
        await self.db.flush()
        return name

    async def get_available_requirements(
        self,
        organization_id: str,
    ) -> List[Dict[str, Any]]:
        """Get all training requirements for the organization (for selection UI)."""
        result = await self.db.execute(
            select(TrainingRequirement)
            .where(TrainingRequirement.organization_id == organization_id)
            .where(TrainingRequirement.active.is_(True))
            .order_by(TrainingRequirement.name)
        )
        requirements = result.scalars().all()
        return [
            {
                "id": str(req.id),
                "name": req.name,
                "requirement_type": req.requirement_type,
                "source": getattr(req, "source", None),
                "frequency": getattr(req, "frequency", None),
                "escalate_after_days": getattr(req, "escalate_after_days", None),
            }
            for req in requirements
        ]

    async def get_available_positions(
        self,
        organization_id: str,
    ) -> List[Dict[str, Any]]:
        """Get the organization's positions (for profile ``role_ids`` selection).

        Served here rather than by ``GET /roles`` because that endpoint is gated
        on ``positions.view``, which the compliance officers who manage profiles
        do not necessarily hold. Only the id, name and slug are returned of the
        position itself: enough to pick one (profiles store the id, the monthly
        emails' recipient setting the slug), without widening who can read a
        position's permissions.

        ``holders`` and ``offices`` let the monthly emails' recipient picker
        say when a chosen key reaches nobody: ``holders`` counts the current
        members with an email, as ``monthly_training_emails`` sends to, and
        ``offices`` names the office keys that expand to this slug, since the
        setting may hold ``chief`` where the position is ``fire_chief``.
        """
        result = await self.db.execute(
            select(Position)
            .where(Position.organization_id == organization_id)
            .order_by(Position.name)
        )
        positions = result.scalars().all()
        # Email is encrypted at rest, so "has one" is decided here, after
        # decryption, the way the send's own holder lookup decides it.
        held = await self.db.execute(
            select(user_positions.c.position_id, User.id, User.email)
            .join(User, User.id == user_positions.c.user_id)
            .join(Position, Position.id == user_positions.c.position_id)
            .where(
                Position.organization_id == organization_id,
                User.organization_id == organization_id,
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
        )
        reached: Dict[str, set] = {}
        for position_id, user_id, email in held.all():
            if email:
                reached.setdefault(str(position_id), set()).add(str(user_id))
        holders = {position_id: len(ids) for position_id, ids in reached.items()}
        return [
            {
                "id": str(position.id),
                "name": position.name,
                "slug": position.slug,
                "holders": holders.get(str(position.id), 0),
                "offices": [
                    str(office["key"])
                    for office in OFFICE_CATALOG
                    if position.slug in position_slugs_for_offices(str(office["key"]))
                ],
            }
            for position in positions
        ]


def quarter_end_month(month: int) -> int:
    """The last month of the calendar quarter ``month`` falls in."""
    return ((month - 1) // 3 + 1) * 3


def report_period_label(report_type: str, year: int, month: Optional[int]) -> str:
    """How a report's period reads: "March 2026", "Q1 2026" or "2026"."""
    if report_type == "monthly" and month:
        return datetime(year, month, 1).strftime("%B %Y")
    if report_type == "quarterly" and month:
        return f"Q{quarter_end_month(month) // 3} {year}"
    return str(year)


class ComplianceReportService:
    """Service for generating, storing, and emailing compliance reports."""

    # How long after a scheduled report is stored its email keeps being retried.
    # The task runs daily, so this is at most that many further attempts: long
    # enough to ride out a mail outage over a weekend, short enough that a
    # report nobody has been able to deliver for a week stops being re-sent.
    UNSENT_EMAIL_RETRY_DAYS = 7

    def __init__(self, db: AsyncSession):
        self.db = db
        # What the most recent _email_report did: "sent", "no_recipients" or
        # "failed". generate_report returns the stored report, so a caller that
        # must tell a delivered report from one that was only stored (the
        # scheduled task) reads it here.
        self.last_email_outcome: Optional[str] = None

    async def generate_report(
        self,
        organization_id: str,
        report_type: str,
        year: int,
        month: Optional[int] = None,
        generated_by: Optional[str] = None,
        send_email: bool = False,
        additional_recipients: Optional[List[str]] = None,
    ) -> ComplianceReport:
        """Generate and store a compliance report."""
        # Constrain report_type to the known set rather than accepting a
        # free-form string (it is persisted and interpolated into the report
        # email) (CS-9).
        if report_type not in ("monthly", "quarterly", "annual", "yearly"):
            raise ValueError(
                "report_type must be 'monthly', 'quarterly', 'annual', or 'yearly'"
            )
        if report_type in ("monthly", "quarterly") and not month:
            raise ValueError(f"A {report_type} report needs a month")
        if report_type == "quarterly" and month:
            month = quarter_end_month(month)

        period_label = report_period_label(report_type, year, month)

        # Create the report record
        report = ComplianceReport(
            organization_id=organization_id,
            report_type=report_type,
            period_label=period_label,
            period_year=year,
            period_month=(month if report_type in ("monthly", "quarterly") else None),
            status=ReportStatus.GENERATING.value,
            generated_by=generated_by,
        )
        self.db.add(report)
        await self.db.flush()

        start_time = time.monotonic()

        try:
            # Generate the actual report data using existing service
            annual_service = AnnualComplianceReportService(self.db)
            if report_type == "monthly" and month:
                report_data = await annual_service.generate_monthly_report(
                    organization_id, year=year, month=month
                )
            elif report_type == "quarterly" and month:
                report_data = await annual_service.generate_quarterly_report(
                    organization_id, year=year, quarter=month // 3
                )
            else:
                report_data = await annual_service.generate_annual_report(
                    organization_id, year=year
                )

            if report_type in ("monthly", "quarterly") and month:
                report_data["report_period"] = {
                    "type": report_type,
                    "year": year,
                    "month": month,
                    "label": period_label,
                }

            elapsed_ms = int((time.monotonic() - start_time) * 1000)

            # Build summary
            exec_summary = report_data.get("executive_summary", {})
            summary = {
                "overall_compliance_pct": exec_summary.get("overall_compliance_pct", 0),
                "fully_compliant_members": exec_summary.get(
                    "fully_compliant_members", 0
                ),
                "total_members": exec_summary.get("total_members", 0),
                "graded_members": exec_summary.get(
                    "graded_members", exec_summary.get("total_members", 0)
                ),
                "at_risk_members": exec_summary.get("at_risk_members", 0),
                "non_compliant_members": exec_summary.get("non_compliant_members", 0),
                "total_training_hours": exec_summary.get("total_training_hours", 0),
            }

            report.report_data = report_data
            report.summary = summary
            report.status = ReportStatus.COMPLETED.value
            report.generation_duration_ms = elapsed_ms

            await self.db.flush()

            # Email the report if requested
            if send_email:
                await self._email_report(
                    report,
                    organization_id,
                    additional_recipients,
                    sent_by=generated_by,
                )

            await self.db.refresh(report)
            return report

        except Exception as e:
            elapsed_ms = int((time.monotonic() - start_time) * 1000)
            report.status = ReportStatus.FAILED.value
            report.error_message = safe_error_detail(e)
            report.generation_duration_ms = elapsed_ms
            await self.db.flush()
            logger.error("Report generation failed: {}", e)
            raise

    async def auto_report_exists(
        self,
        organization_id: str,
        report_type: str,
        year: int,
        month: Optional[int] = None,
    ) -> bool:
        """Whether the scheduled run already produced this period's report."""
        return (
            await self.find_auto_report(organization_id, report_type, year, month)
            is not None
        )

    async def find_auto_report(
        self,
        organization_id: str,
        report_type: str,
        year: int,
        month: Optional[int] = None,
    ) -> Optional[ComplianceReport]:
        """The scheduled run's completed report for this period, if any.

        The scheduled task runs daily and again on any manual trigger, retry or
        second worker, and each run would otherwise store and email another
        copy. Only reports with no ``generated_by`` count: a manual report for
        the same period is a deliberate regeneration (and the endpoint allows
        it), not a reason to withhold the scheduled one.

        No unique key backs this, because manual regeneration of a period must
        keep working. The organization's config row is locked to serialize two
        runs, and the lookup is itself a locking read: under REPEATABLE READ a
        plain SELECT answers from the snapshot taken before the lock was won
        and would not see the other run's commit (CLAUDE.md pitfall #27).
        """
        await self.db.execute(
            select(ComplianceConfig.id)
            .where(ComplianceConfig.organization_id == organization_id)
            .with_for_update()
        )
        query = (
            select(ComplianceReport)
            .where(
                ComplianceReport.organization_id == organization_id,
                ComplianceReport.report_type == report_type,
                ComplianceReport.period_year == year,
                ComplianceReport.generated_by.is_(None),
                ComplianceReport.status == ReportStatus.COMPLETED.value,
            )
            .with_for_update()
            .limit(1)
        )
        if month is None:
            query = query.where(ComplianceReport.period_month.is_(None))
        else:
            query = query.where(ComplianceReport.period_month == month)
        found: Optional[ComplianceReport] = (
            (await self.db.execute(query)).scalars().first()
        )
        return found

    async def retry_unsent_auto_emails(
        self, organization_id: str
    ) -> List[tuple[ComplianceReport, str]]:
        """Re-send scheduled reports that were stored but never emailed.

        The scheduled task generates a period's report on one day only, so an
        email that failed that day would otherwise never be tried again. Each
        report is retried on every later daily run for ``UNSENT_EMAIL_RETRY_DAYS``.

        Returns (report, outcome) for every report attempted. Nothing is
        attempted when the department has no recipients configured, since
        there is nothing to retry into and the reports were never expected to
        be emailed.

        Only reports with no ``generated_by`` qualify: a manual report is the
        officer's own, and its send is the officer's to repeat. The lookup is a
        locking read, so a second worker waits for the first to stamp
        ``emailed_at`` and then no longer sees the report; the send goes out
        before that stamp commits, so a crash between the two sends a second
        copy, which for a summary with a link is the lesser harm (pitfall #36).
        """
        config = (
            (
                await self.db.execute(
                    select(ComplianceConfig).where(
                        ComplianceConfig.organization_id == organization_id
                    )
                )
            )
            .scalars()
            .first()
        )
        if not config or not dedupe_addresses(config.report_email_recipients):
            return []
        cutoff = datetime.now(timezone.utc) - timedelta(
            days=self.UNSENT_EMAIL_RETRY_DAYS
        )
        unsent = (
            (
                await self.db.execute(
                    select(ComplianceReport)
                    .where(
                        ComplianceReport.organization_id == organization_id,
                        ComplianceReport.generated_by.is_(None),
                        ComplianceReport.status == ReportStatus.COMPLETED.value,
                        ComplianceReport.emailed_at.is_(None),
                        ComplianceReport.generated_at >= cutoff,
                    )
                    .order_by(ComplianceReport.generated_at)
                    .with_for_update()
                )
            )
            .scalars()
            .all()
        )
        attempted: List[tuple[ComplianceReport, str]] = []
        for report in unsent:
            outcome = await self._email_report(report, organization_id)
            if outcome != "no_recipients":
                attempted.append((report, outcome))
        return attempted

    async def record_failed_attempt(
        self,
        organization_id: str,
        report_type: str,
        year: int,
        month: Optional[int],
        error: BaseException,
    ) -> None:
        """Store a FAILED row for a scheduled generation that raised.

        ``generate_report`` marks its row FAILED and re-raises, but the
        scheduled task rolls the session back on that exception, which discards
        the row along with everything else the attempt wrote. Without this the
        only trace of a missed month is the error log; with it the failure is
        on the compliance reports screen where staff look for the report.
        ``auto_report_exists`` ignores FAILED rows, so the next run retries.
        A period that keeps failing keeps one row: the retry is daily for the
        rest of the month.
        """
        earlier = await self.db.scalar(
            select(ComplianceReport)
            .where(
                ComplianceReport.organization_id == organization_id,
                ComplianceReport.report_type == report_type,
                ComplianceReport.period_year == year,
                (
                    ComplianceReport.period_month.is_(None)
                    if month is None
                    else ComplianceReport.period_month == month
                ),
                ComplianceReport.generated_by.is_(None),
                ComplianceReport.status == ReportStatus.FAILED.value,
            )
            .limit(1)
        )
        if earlier is not None:
            earlier.error_message = safe_error_detail(error)
            earlier.generated_at = datetime.now(timezone.utc)
            await self.db.flush()
            return
        self.db.add(
            ComplianceReport(
                organization_id=organization_id,
                report_type=report_type,
                period_label=report_period_label(report_type, year, month),
                period_year=year,
                period_month=month,
                status=ReportStatus.FAILED.value,
                error_message=safe_error_detail(error),
            )
        )
        await self.db.flush()

    async def _email_report(
        self,
        report: ComplianceReport,
        organization_id: str,
        additional_recipients: Optional[List[str]] = None,
        sent_by: Optional[str] = None,
        only_to: Optional[List[str]] = None,
    ) -> str:
        """Email a completed report to configured recipients.

        ``only_to`` replaces them: an officer re-sending a report chose who
        gets it (CS7-10, owner decision 2026-12-16).

        Returns the outcome (also kept on ``last_email_outcome``): "sent" when
        at least one recipient was reached, "no_recipients" when none are
        configured, "failed" when there were recipients and nobody was reached.
        """
        self.last_email_outcome = None
        # Get organization for email service
        org_result = await self.db.execute(
            select(Organization).where(Organization.id == organization_id)
        )
        org = org_result.scalars().first()

        recipients: List[str] = []
        if only_to is not None:
            recipients.extend(only_to)
        else:
            config_result = await self.db.execute(
                select(ComplianceConfig).where(
                    ComplianceConfig.organization_id == organization_id
                )
            )
            config = config_result.scalars().first()
            if config and config.report_email_recipients:
                recipients.extend(config.report_email_recipients)
            if additional_recipients:
                recipients.extend(additional_recipients)

        recipients = dedupe_addresses(recipients)

        if not recipients:
            logger.info("No recipients configured for compliance report email")
            self.last_email_outcome = "no_recipients"
            return self.last_email_outcome

        # The report carries member-by-member compliance data; any recipient
        # outside the org's membership is an external send and must be audited
        # (owner decision 2026-08-09). Sending to external addresses is allowed —
        # only the audit trail is required.
        await audit_external_recipients(
            self.db,
            organization_id=organization_id,
            recipients=recipients,
            context=f"compliance_report:{report.report_type}",
            user_id=sent_by or report.generated_by,
        )

        summary = report.summary or {}
        compliance_pct = summary.get("overall_compliance_pct")
        # None when no member is graded against anything (TR4-4).
        compliance_text = "N/A" if compliance_pct is None else f"{compliance_pct:.1f}%"
        # The percentage's own denominator: members something grades. A
        # report stored before that split carries only total_members.
        total_members = summary.get("graded_members", summary.get("total_members", 0))
        compliant_members = summary.get("fully_compliant_members", 0)

        # Escape attacker-influenceable text before interpolating into the email
        # HTML. org.name is user-controlled, and report_type flows from the
        # report request (period_label goes in the title, which the shell
        # escapes) — an unescaped value would be HTML/script
        # injection in the recipient's mail client (CS-9).
        org_name = html.escape(org.name if org else "Your Organization")
        report_type_label = html.escape(str(report.report_type or ""))

        html_body = wrap_email_body(
            org,
            # wrap_email_body escapes the title itself.
            f"Compliance Report — {report.period_label or ''}",
            f"""<p>The {report_type_label} compliance report for <strong>{org_name}</strong>
               has been generated.</p>
            <h2>Executive summary</h2>
"""
            + facts(
                [
                    [
                        fact("Overall compliance", compliance_text),
                        fact(
                            "Compliant members",
                            f"{compliant_members} / {total_members}",
                        ),
                    ],
                    [
                        fact("At risk", str(summary.get("at_risk_members", 0))),
                        fact(
                            "Non-compliant",
                            str(summary.get("non_compliant_members", 0)),
                        ),
                    ],
                ]
            )
            + """<p>Log in to The Logbook to view the full report with detailed
               member-by-member compliance data.</p>""",
            header_color=ACCENT_AMBER,
            chip="Compliance report",
        )

        text_body = (
            f"Compliance Report — {report.period_label}\n\n"
            f"Overall Compliance: {compliance_text}\n"
            f"Compliant Members: {compliant_members} / {total_members}\n"
            f"At Risk: {summary.get('at_risk_members', 0)}\n"
            f"Non-Compliant: {summary.get('non_compliant_members', 0)}\n\n"
            f"Log in to The Logbook to view the full report."
        )

        try:
            email_svc = EmailService(organization=org)
            success_count, _ = await email_svc.send_email(
                to_emails=recipients,
                subject=f"Compliance Report — {report.period_label}",
                html_body=html_body,
                text_body=text_body,
                db=self.db,
                template_type="compliance_report",
                sent_by=sent_by or report.generated_by,
            )
            if success_count > 0:
                report.emailed_to = recipients
                report.emailed_at = datetime.now(timezone.utc)
                await self.db.flush()
                logger.info(
                    "Compliance report emailed to {} recipient(s)", len(recipients)
                )
                self.last_email_outcome = "sent"
                return self.last_email_outcome
        except Exception as e:
            logger.error("Failed to email compliance report: {}", e)
        self.last_email_outcome = "failed"
        return self.last_email_outcome

    async def list_reports(
        self,
        organization_id: str,
        report_type: Optional[str] = None,
        year: Optional[int] = None,
        limit: int = 20,
        offset: int = 0,
    ) -> Dict[str, Any]:
        """List stored compliance reports."""
        query = select(ComplianceReport).where(
            ComplianceReport.organization_id == organization_id
        )

        if report_type:
            query = query.where(ComplianceReport.report_type == report_type)
        if year:
            query = query.where(ComplianceReport.period_year == year)

        query = query.order_by(ComplianceReport.generated_at.desc())

        # Count total
        from sqlalchemy import func

        count_query = (
            select(func.count())
            .select_from(ComplianceReport)
            .where(ComplianceReport.organization_id == organization_id)
        )
        if report_type:
            count_query = count_query.where(ComplianceReport.report_type == report_type)
        if year:
            count_query = count_query.where(ComplianceReport.period_year == year)
        total_result = await self.db.execute(count_query)
        total = total_result.scalar() or 0

        result = await self.db.execute(query.offset(offset).limit(limit))
        reports = result.scalars().all()

        return {
            "reports": reports,
            "total": total,
            "limit": limit,
            "offset": offset,
        }

    async def get_report(
        self,
        report_id: str,
        organization_id: str,
    ) -> Optional[ComplianceReport]:
        """Get a single report by ID."""
        result = await self.db.execute(
            select(ComplianceReport).where(
                ComplianceReport.id == report_id,
                ComplianceReport.organization_id == organization_id,
            )
        )
        compliance_report: Optional[ComplianceReport] = result.scalars().first()
        return compliance_report

    async def delete_report(
        self,
        report_id: str,
        organization_id: str,
    ) -> str:
        """Delete a stored report and return its period label for the audit trail."""
        result = await self.db.execute(
            select(ComplianceReport).where(
                ComplianceReport.id == report_id,
                ComplianceReport.organization_id == organization_id,
            )
        )
        report = result.scalars().first()
        if not report:
            raise ValueError("Report not found")

        period_label = report.period_label
        await self.db.delete(report)
        await self.db.flush()
        return period_label

    async def email_existing_report(
        self,
        report_id: str,
        organization_id: str,
        recipients: List[str],
        sent_by: Optional[str] = None,
    ) -> None:
        """Send an existing report to ``recipients`` and nobody else."""
        report = await self.get_report(report_id, organization_id)
        if not report:
            raise ValueError("Report not found")
        if report.status != ReportStatus.COMPLETED.value:
            raise ValueError("Cannot email a report that is not completed")

        outcome = await self._email_report(
            report, organization_id, only_to=recipients, sent_by=sent_by
        )
        # The caller asked for this send, so telling them it went out when it
        # did not is worse than the error.
        if outcome == "no_recipients":
            raise ValueError("There is no recipient to email this report to")
        if outcome == "failed":
            raise ValueError(
                "The report could not be emailed. Check the email settings "
                "and the recipient addresses."
            )
