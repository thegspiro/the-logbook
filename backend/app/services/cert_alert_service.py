"""
Certification Expiration Alert Service

Implements tiered notification pipeline for expiring certifications:
- 90 days out: notify member (in-app + email if enabled)
- 60 days out: notify member (in-app + email if enabled)
- 30 days out: notify member + CC training officer
- 7 days out: notify member + CC training officer + compliance officer
- Expired (no renewal logged): escalation to training chief + personal email

Integrates with the notification module for in-app notifications
and delivery tracking. Email is sent only when the member has not
disabled email notifications.

Designed to be triggered by a daily cron job / scheduled task.
Can also be triggered manually by training officers.
"""

import copy
import html as _html
from datetime import date, datetime, timedelta, timezone
from typing import Dict, List, Optional
from uuid import UUID

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.constants import (
    CHIEF_POSITION_SLUGS,
    DEFAULT_COMPLIANCE_OFFICER_ROLES,
    DEFAULT_TRAINING_OFFICER_ROLES,
)
from app.models.email_template import EmailTemplateType
from app.models.notification import NotificationCategory, NotificationChannel
from app.models.training import TrainingRecord, TrainingStatus
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User
from app.services.clearance_watch import WarnedToday
from app.services.email_policy import (
    DepartmentRequired,
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.email_service import EmailService, wrap_email_body
from app.services.email_template_service import EmailTemplateService
from app.services.email_theme import ACCENT_RED
from app.services.notifications_service import NotificationsService
from app.utils.certification_currency import not_renewed
from app.utils.held_positions import holds_any_position
from app.utils.org_locks import (
    CERT_ALERT_RUN,
    lock_organization_row,
    lock_organization_scope,
)
from app.utils.org_timezone import org_today, resolve_org_today

# The three switches a department sets on ``cert_alert_config``. The other keys
# (the officer position slugs) stay hand-edited and are carried through untouched.
ALERT_SWITCHES = (
    "enabled",
    "cc_chief_on_escalation",
    "include_personal_email_on_final",
)

# Alert tiers: (days_before, field_name, cc_officers)
ALERT_TIERS = [
    (90, "alert_90_sent_at", False),
    (60, "alert_60_sent_at", False),
    (30, "alert_30_sent_at", True),  # CC training officer
    (7, "alert_7_sent_at", True),  # CC training + compliance
]


# The member's own training page. Every alert here goes to the member whose
# certification it is; /training/records is an API path, not a page, and
# linking it opened the Not Found page (NOTIF2-8).
MY_TRAINING_PATH = "/training/my-training"

# After the first failed reminder or escalation email, how many more days it
# is tried (owner decision NOTIF2-12).
MAX_EMAIL_RETRIES = 3


def restart_expiry_alerts(record: TrainingRecord) -> None:
    """Forget what was sent about a record's old expiry date.

    Each reminder is stamped on the record once. A corrected date kept the old
    date's stamps, so nobody was ever reminded about the new one.
    """
    for _days, field, _cc in ALERT_TIERS:
        setattr(record, field, None)
    record.expiry_alert_in_app_tier = None
    record.expiry_alert_email_attempts = 0
    record.escalation_sent_at = None
    record.escalation_in_app_sent_at = None
    record.escalation_email_attempts = 0


def _expires_when(days_until: int) -> str:
    """How soon a certificate expires, as it reads in a sentence.

    The expiring query includes a certificate on its final day, so a bare
    count produced "expires in 0 days" and "in 1 days".
    """
    if days_until <= 0:
        return "today"
    if days_until == 1:
        return "tomorrow"
    return f"in {days_until} days"


def _days_ago(days: int) -> str:
    return "1 day ago" if days == 1 else f"{days} days ago"


def _expiry_subject(days_until: int, course_name: str) -> str:
    if days_until <= 1:
        return (
            f"Certification Expires {_expires_when(days_until).title()}: {course_name}"
        )
    return f"Certification Expiring in {days_until} Days: {course_name}"


class CertAlertService:
    """Service for managing certification expiration alerts."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_alert_config(self, organization_id: UUID | str) -> Dict:
        """
        Get the organization's cert alert configuration.

        Stored in organization.settings.cert_alert_config:
        {
            "enabled": true,
            "training_officer_roles": ["training_officer", "assistant_training_officer"],
            "compliance_officer_roles": ["compliance_officer"],
            "escalation_roles": ["training_officer", "chief"],
            "cc_chief_on_escalation": true,
            "include_personal_email_on_final": true
        }
        """
        result = await self.db.execute(
            select(Organization).where(Organization.id == str(organization_id))
        )
        org = result.scalar_one_or_none()
        if not org:
            return {"enabled": False}
        stored = (org.settings or {}).get("cert_alert_config")
        return stored if isinstance(stored, dict) else {"enabled": False}

    async def get_alert_settings(self, organization_id: UUID | str) -> Dict[str, bool]:
        """The three alert switches as the sender reads them.

        Anything but a stored truthy value reads as off, which is what
        ``process_alerts`` does too, so a malformed ``cert_alert_config`` shows
        as off here rather than raising.
        """
        config = await self.get_alert_config(organization_id)
        return {name: bool(config.get(name)) for name in ALERT_SWITCHES}

    async def update_alert_settings(
        self, organization_id: UUID | str, updates: Dict[str, bool]
    ) -> Optional[Dict[str, bool]]:
        """Write the given switches and leave every other key as it was.

        Returns the settings as they now read, or ``None`` when the
        organization does not exist.
        """
        org = await lock_organization_row(self.db, organization_id)
        if not org:
            return None

        # Deep copy: a shallow copy shares the nested dict with SQLAlchemy's
        # committed state, and the UPDATE is then skipped as "no change".
        settings = copy.deepcopy(org.settings or {})
        stored = settings.get("cert_alert_config")
        config = stored if isinstance(stored, dict) else {}
        for name in ALERT_SWITCHES:
            if name in updates:
                config[name] = bool(updates[name])
        settings["cert_alert_config"] = config
        org.settings = settings
        await self.db.commit()
        return {name: bool(config.get(name)) for name in ALERT_SWITCHES}

    async def get_expiring_certifications(
        self,
        organization_id: UUID | str,
        within_days: int = 90,
        today: Optional[date] = None,
    ) -> List[TrainingRecord]:
        """Find all training records with certifications expiring within N days.

        ``today`` is the department's date; it is resolved from the org when
        the caller has not already done so.
        """
        if today is None:
            today = await resolve_org_today(self.db, organization_id)
        cutoff = today + timedelta(days=within_days)
        result = await self.db.execute(
            select(TrainingRecord)
            .where(TrainingRecord.organization_id == organization_id)
            .where(TrainingRecord.status == TrainingStatus.COMPLETED)
            .where(TrainingRecord.expiration_date.isnot(None))
            .where(TrainingRecord.expiration_date <= cutoff)
            .where(TrainingRecord.expiration_date >= today)
            # A renewed card's old record sends nothing (NOTIF2-13).
            .where(not_renewed())
            # A locking read, for process_alerts: see the run lock there.
            .with_for_update()
        )
        return list(result.scalars().all())

    async def get_expired_certifications(
        self,
        organization_id: UUID | str,
        today: Optional[date] = None,
    ) -> List[TrainingRecord]:
        """Find all expired certifications whose escalation is not finished."""
        if today is None:
            today = await resolve_org_today(self.db, organization_id)
        result = await self.db.execute(
            select(TrainingRecord)
            .where(TrainingRecord.organization_id == organization_id)
            .where(TrainingRecord.status == TrainingStatus.COMPLETED)
            .where(TrainingRecord.expiration_date.isnot(None))
            .where(TrainingRecord.expiration_date < today)
            .where(TrainingRecord.escalation_sent_at.is_(None))
            .where(not_renewed())
            # A locking read, for process_alerts: see the run lock there.
            .with_for_update()
        )
        return list(result.scalars().all())

    async def _get_officers_with_roles(
        self, organization_id: UUID | str, role_slugs: List[str]
    ) -> List[User]:
        """Get users with specific roles."""
        result = await self.db.execute(
            select(User)
            .where(User.organization_id == organization_id)
            .where(User.status.in_(ACTIVE_ACCOUNT_STATUSES))
            .where(User.deleted_at.is_(None))
            .options(selectinload(User.roles))
        )
        users = result.scalars().all()
        return [u for u in users if holds_any_position(u, role_slugs)]

    async def _get_officer_emails(
        self, organization_id: UUID | str, role_slugs: List[str]
    ) -> List[str]:
        """Get email addresses for users with specific roles."""
        officers = await self._get_officers_with_roles(organization_id, role_slugs)
        return [u.email for u in officers if u.email]

    def _member_has_email_enabled(
        self, member: User, department_required: DepartmentRequired
    ) -> bool:
        """Whether a member receives certification reminder emails.

        Decided by the email policy (``EmailKind.TRAINING_REMINDERS``), which
        honours the member's email switch and their older
        ``training_reminders`` choice. In-app notifications are still created
        regardless so opted-out members can see alerts in their inbox.
        """
        return member_receives_email(
            getattr(member, "notification_preferences", None),
            EmailKind.TRAINING_REMINDERS,
            department_required,
        )

    async def _log_in_app_notification(
        self,
        organization_id: UUID | str,
        recipient_id: str,
        subject: str,
        message: str,
        action_url: Optional[str] = None,
    ) -> None:
        """Create an in-app notification via the notification module."""
        notif_service = NotificationsService(self.db)
        await notif_service.log_notification(
            organization_id=organization_id,
            log_data={
                "recipient_id": recipient_id,
                "channel": NotificationChannel.IN_APP,
                "subject": subject,
                "message": message,
                "category": NotificationCategory.TRAINING,
                "action_url": action_url,
                "delivered": True,
                "sent_at": datetime.now(timezone.utc),
            },
        )

    async def process_alerts(self, organization_id: UUID | str) -> Dict[str, int]:
        """
        Process all certification expiration alerts for an organization.

        Sends both in-app notifications (always) and email notifications
        (unless the member has disabled email). Integrates with the
        notification module for delivery tracking.

        Should be called daily via cron job.

        The Training module must be switched on. Two further switches gate
        this, and they compose as AND. The training module's
        own ``cert_alert_config.enabled`` decides whether the org has these
        alerts at all; the org's TRAINING_EXPIRY notification rule can then
        turn them off. Creating an enabled rule does not switch them on for an
        org that never configured cert alerts.

        Both checks live here, in the shared service, rather than in the
        scheduled task — three entry points reach this method (the daily task,
        ``/training/certifications/process-alerts`` and the all-orgs endpoint
        via ``run_daily_cert_alerts``), and a gate on only one of them would
        report the trigger as enforced while two routes still sent the alerts.

        Returns: {"alerts_sent": N, "escalations_sent": N, "in_app_sent": N, "errors": N}
        """
        silent = {
            "alerts_sent": 0,
            "escalations_sent": 0,
            "in_app_sent": 0,
            "errors": 0,
        }

        config = await self.get_alert_config(organization_id)
        if not config.get("enabled"):
            return silent

        # A department that switched Training off has its training routes
        # refused (module_gate), but the daily task reaches here without a
        # route, so the module switch is read here as well.
        from app.services.organization_service import OrganizationService

        modules = await OrganizationService(self.db).get_enabled_modules(
            organization_id
        )
        if "training" not in modules.enabled_modules:
            return silent

        from app.models.notification import NotificationTrigger
        from app.services.notification_rules import NotificationRuleResolver

        resolver = NotificationRuleResolver(self.db)
        if not await resolver.is_enabled(
            organization_id, NotificationTrigger.TRAINING_EXPIRY
        ):
            return silent

        # One run per department at a time. The daily task and the officer's
        # process-alerts route both reach here, and each stamps a tier only
        # after sending it, committing at the end: a second run that read the
        # records before the first committed sent every notice again (TR2-28,
        # Pitfall #36). The second run now waits here, and its record reads
        # are locking reads, which see the first run's stamps; a plain read
        # would answer from the snapshot this transaction already took.
        await lock_organization_scope(self.db, organization_id, CERT_ALERT_RUN)

        org_result = await self.db.execute(
            select(Organization).where(Organization.id == str(organization_id))
        )
        org = org_result.scalar_one_or_none()
        if not org:
            return {
                "alerts_sent": 0,
                "escalations_sent": 0,
                "in_app_sent": 0,
                "errors": 0,
            }

        email_service = EmailService(org)
        template_service = EmailTemplateService(self.db)
        expiry_email_off = await template_service.is_switched_off(
            str(organization_id), EmailTemplateType.CERT_EXPIRATION
        )

        training_roles = config.get(
            "training_officer_roles", DEFAULT_TRAINING_OFFICER_ROLES
        )
        compliance_roles = config.get(
            "compliance_officer_roles", DEFAULT_COMPLIANCE_OFFICER_ROLES
        )
        escalation_roles = config.get(
            "escalation_roles", training_roles + CHIEF_POSITION_SLUGS
        )

        alerts_sent = 0
        escalations_sent = 0
        in_app_sent = 0
        errors = 0

        # Process tiered alerts for expiring certifications
        # The department's date, not the server's: this runs at 06:00 UTC,
        # which is still yesterday across the western US, and every "N days"
        # count and tier boundary below is measured from it.
        today = org_today(org)
        expiring = await self.get_expiring_certifications(organization_id, today=today)

        warned = await WarnedToday.load(self.db, org) if expiring else WarnedToday()
        for record in expiring:
            # get_expiring_certifications selects only dated records.
            expiration_date = record.expiration_date
            if expiration_date is None:
                continue
            days_until = (expiration_date - today).days

            # Tiers whose threshold this cert has already crossed. Fire only
            # the MOST urgent (smallest days_before) so a cert added late jumps
            # straight to the urgent tier (with its officer/compliance CC)
            # instead of walking down from 90; the skipped, less-urgent tiers
            # are suppressed below so they don't fire backwards on later runs.
            applicable = [t for t in ALERT_TIERS if days_until <= t[0]]
            target = min(applicable, key=lambda t: t[0]) if applicable else None
            for tier_days, field_name, cc_officers in [target] if target else []:
                # Skip if already alerted at this most-urgent tier
                if getattr(record, field_name) is not None:
                    continue

                # Get the member
                member_result = await self.db.execute(
                    select(User).where(
                        User.id == record.user_id,
                        # Current members only, probationary included; a
                        # departed member is not alerted (NOTIF2-10).
                        User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                        User.retired_on.is_(None),
                        User.deleted_at.is_(None),
                    )
                )
                member = member_result.scalar_one_or_none()
                if not member:
                    continue

                subject = _expiry_subject(days_until, record.course_name)
                message = (
                    f"Your {record.course_name} certification expires on "
                    f"{expiration_date.strftime('%B %d, %Y')} "
                    f"({_expires_when(days_until)}). "
                    f"Please renew before it expires."
                )

                settled = True
                try:
                    officers: List[User] = []
                    if cc_officers:
                        officers = await self._get_officers_with_roles(
                            organization_id, training_roles
                        )
                        if tier_days <= 7:
                            officers.extend(
                                await self._get_officers_with_roles(
                                    organization_id, compliance_roles
                                )
                            )
                        # One notice each: someone holding both a training and
                        # a compliance role was notified twice, as the
                        # escalation path already guards against.
                        officers = list({str(o.id): o for o in officers}.values())

                    # The bell rings once for each reminder, however often its
                    # email has to be tried again.
                    if record.expiry_alert_in_app_tier != tier_days:
                        await self._log_in_app_notification(
                            organization_id=organization_id,
                            recipient_id=str(member.id),
                            subject=subject,
                            message=message,
                            action_url=MY_TRAINING_PATH,
                        )
                        in_app_sent += 1
                        for officer in officers:
                            await self._log_in_app_notification(
                                organization_id=organization_id,
                                recipient_id=str(officer.id),
                                subject=f"Member Cert Expiring: {record.course_name} - {member.display_name}",
                                message=f"{member.display_name}'s {record.course_name} certification expires {_expires_when(days_until)}.",
                                action_url=f"/members/{member.id}/training",
                            )
                        record.expiry_alert_in_app_tier = tier_days
                        record.expiry_alert_email_attempts = 0
                    record.expiry_alert_email_attempts += 1

                    # The member's copy follows their own email choice; the
                    # officers' copy at the later tiers does not, as with an
                    # expired certificate below. Neither goes out while the
                    # department has the Cert Expiration template switched
                    # off. The tier is stamped below either way, so a
                    # switched-off reminder is not retried.
                    to_emails: List[str] = []
                    cc_emails: List[str] = []
                    if not expiry_email_off:
                        if (
                            member.email
                            and self._member_has_email_enabled(
                                member, department_required_kinds(org)
                            )
                            and not warned.covers_card(record)
                        ):
                            to_emails.append(member.email)
                        cc_emails = list(
                            dict.fromkeys(o.email for o in officers if o.email)
                        )
                        if not to_emails:
                            to_emails, cc_emails = cc_emails[:1], cc_emails[1:]

                    if to_emails:
                        # The record's number and agency are not template
                        # variables; they follow the template's own body.
                        extra_html = ""
                        extra_lines = []
                        if record.certification_number:
                            extra_html += (
                                "<p><strong>Certification #:</strong> "
                                f"{_html.escape(record.certification_number)}</p>"
                            )
                            extra_lines.append(
                                f"Certification #: {record.certification_number}"
                            )
                        if record.issuing_agency:
                            extra_html += (
                                "<p><strong>Issuing Agency:</strong> "
                                f"{_html.escape(record.issuing_agency)}</p>"
                            )
                            extra_lines.append(
                                f"Issuing Agency: {record.issuing_agency}"
                            )

                        (
                            subject,
                            html_body,
                            text_body,
                        ) = await template_service.render_stored_or_default(
                            org,
                            EmailTemplateType.CERT_EXPIRATION,
                            {
                                "recipient_name": member.preferred_name
                                or member.first_name
                                or "",
                                "cert_name": record.course_name or "",
                                "expiration_date": expiration_date.strftime(
                                    "%B %d, %Y"
                                ),
                                "days_remaining": str(days_until),
                                "days_unit": "day" if days_until == 1 else "days",
                                "expires_when": _expires_when(days_until),
                                "renewal_url": (
                                    f"{settings.FRONTEND_URL}{MY_TRAINING_PATH}"
                                ),
                            },
                            appendix_html=extra_html or None,
                            appendix_text="\n".join(extra_lines) or None,
                        )

                        success, _ = await email_service.send_email(
                            to_emails=to_emails,
                            subject=subject,
                            html_body=html_body,
                            text_body=text_body,
                            cc_emails=cc_emails if cc_emails else None,
                            db=self.db,
                            template_type=EmailTemplateType.CERT_EXPIRATION.value,
                        )

                        if success > 0:
                            alerts_sent += 1
                        else:
                            errors += 1
                            settled = False

                except Exception as e:
                    logger.error(f"Failed to send cert alert: {e}")
                    errors += 1
                    settled = False

                if (
                    not settled
                    and record.expiry_alert_email_attempts > MAX_EMAIL_RETRIES
                ):
                    logger.warning(
                        "Certification reminder email given up after {} attempts "
                        "| org={} record={}",
                        record.expiry_alert_email_attempts,
                        organization_id,
                        record.id,
                    )
                    settled = True
                if settled:
                    # Mark the fired tier as sent, and suppress any earlier
                    # (less-urgent) tiers that were skipped so they don't fire
                    # backwards on subsequent daily runs.
                    now = datetime.now(timezone.utc)
                    for _td, _field, _cc in applicable:
                        if getattr(record, _field) is None:
                            setattr(record, _field, now)

                break

        # Process escalations for already-expired certifications
        expired = await self.get_expired_certifications(organization_id, today=today)
        if expired and not expiring:
            warned = await WarnedToday.load(self.db, org)
        include_personal_email = config.get("include_personal_email_on_final", False)

        for record in expired:
            member_result = await self.db.execute(
                select(User).where(
                    User.id == record.user_id,
                    # Current members only, probationary included; a
                    # departed member is not alerted (NOTIF2-10).
                    User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                    User.retired_on.is_(None),
                    User.deleted_at.is_(None),
                )
            )
            member = member_result.scalar_one_or_none()
            # get_expired_certifications selects only dated records.
            expiration_date = record.expiration_date
            if not member or expiration_date is None:
                continue

            days_expired = (today - expiration_date).days
            subject = (
                f"EXPIRED Certification: {record.course_name} - {member.display_name}"
            )
            message = (
                f"{member.display_name}'s {record.course_name} certification "
                f"expired on {expiration_date.strftime('%B %d, %Y')} "
                f"({_days_ago(days_expired)}). No renewal has been logged."
            )

            attempts_before = record.escalation_email_attempts or 0
            try:
                if record.escalation_in_app_sent_at is None:
                    # In-app notification to member
                    await self._log_in_app_notification(
                        organization_id=organization_id,
                        recipient_id=str(member.id),
                        subject=subject,
                        message=message,
                        action_url=MY_TRAINING_PATH,
                    )
                    in_app_sent += 1

                    # In-app notification to escalation officers
                    escalation_officers = await self._get_officers_with_roles(
                        organization_id, escalation_roles
                    )
                    for officer in escalation_officers:
                        await self._log_in_app_notification(
                            organization_id=organization_id,
                            recipient_id=str(officer.id),
                            subject=subject,
                            message=message,
                            action_url=f"/members/{member.id}/training",
                        )
                    # Stamped apart from the email: while mail was down, the
                    # alert was repeated to everyone each day (NOTIF2-12).
                    record.escalation_in_app_sent_at = datetime.now(timezone.utc)

                # Email escalation. Three lookups over overlapping groups, so
                # dedupe: one member may be the training officer and the chief,
                # and the CC list is split into to/cc by index below.
                escalation_cc = list(
                    await self._get_officer_emails(organization_id, training_roles)
                )
                escalation_cc.extend(
                    await self._get_officer_emails(organization_id, compliance_roles)
                )
                if config.get("cc_chief_on_escalation"):
                    # Both spellings: an admin who turns this on gets the chief
                    # whether the department holds the seeded `fire_chief` or a
                    # hand-made `chief`. It resolved to neither until
                    # 2026-08-26, so the toggle did nothing at all.
                    escalation_cc.extend(
                        await self._get_officer_emails(
                            organization_id, CHIEF_POSITION_SLUGS
                        )
                    )
                cc_emails = list(dict.fromkeys(escalation_cc))

                to_emails = []
                # The personal address is a second copy for the member, so it
                # follows the member's own choice; it used to be added even
                # when they had turned these emails off. The officers' CC is
                # the escalation and is unaffected, by that or by a clearance
                # warning that told the member about this card today.
                if self._member_has_email_enabled(
                    member, department_required_kinds(org)
                ) and not warned.covers_card(record):
                    if member.email:
                        to_emails.append(member.email)
                    if include_personal_email and member.personal_email:
                        to_emails.append(member.personal_email)

                if to_emails or cc_emails:
                    e_full_name = _html.escape(member.display_name or "")
                    e_course = _html.escape(record.course_name or "")
                    e_cert_num = (
                        _html.escape(record.certification_number or "")
                        if record.certification_number
                        else ""
                    )

                    html_body = wrap_email_body(
                        org,
                        "Certification Expired",
                        f"""<p><strong>{e_full_name}</strong>'s <strong>{e_course}</strong> certification
        expired on <strong>{expiration_date.strftime('%B %d, %Y')}</strong>
        ({_days_ago(days_expired)}).</p>
        {f'<p><strong>Certification #:</strong> {e_cert_num}</p>' if record.certification_number else ''}
        <p>No renewal has been logged. This member may need to be taken out of service for activities requiring this certification.</p>""",
                        header_color=ACCENT_RED,
                        chip="Expired",
                    )
                    text_body = (
                        f"EXPIRED Certification: {record.course_name}\n\n"
                        f"{member.display_name}'s certification expired on "
                        f"{expiration_date.strftime('%B %d, %Y')} ({_days_ago(days_expired)}).\n\n"
                        f"No renewal has been logged."
                    )

                    # If no direct recipient, send only to CCs
                    send_to = to_emails if to_emails else cc_emails[:1]
                    send_cc = cc_emails if to_emails else cc_emails[1:]

                    record.escalation_email_attempts = attempts_before + 1
                    success, _ = await email_service.send_email(
                        to_emails=send_to,
                        subject=subject,
                        html_body=html_body,
                        text_body=text_body,
                        cc_emails=send_cc if send_cc else None,
                        db=self.db,
                        template_type="cert_expiration_escalation",
                    )

                    if success > 0:
                        record.escalation_sent_at = datetime.now(timezone.utc)
                        escalations_sent += 1
                    else:
                        errors += 1
                else:
                    # No emails to send, but still mark as processed
                    record.escalation_sent_at = datetime.now(timezone.utc)

            except Exception as e:
                logger.error(f"Failed to send cert escalation: {e}")
                errors += 1

            if (
                record.escalation_sent_at is None
                and (record.escalation_email_attempts or 0) > MAX_EMAIL_RETRIES
            ):
                # The alert reached the bell on the first day; the email is
                # given up rather than tried for as long as mail is down.
                logger.warning(
                    "Certification escalation email given up after {} attempts "
                    "| org={} record={}",
                    record.escalation_email_attempts,
                    organization_id,
                    record.id,
                )
                record.escalation_sent_at = datetime.now(timezone.utc)

        await self.db.commit()

        logger.info(
            f"Cert alerts processed | org={organization_id} "
            f"alerts={alerts_sent} escalations={escalations_sent} "
            f"in_app={in_app_sent} errors={errors}"
        )
        return {
            "alerts_sent": alerts_sent,
            "escalations_sent": escalations_sent,
            "in_app_sent": in_app_sent,
            "errors": errors,
        }


async def run_daily_cert_alerts(db: AsyncSession) -> Dict[str, int]:
    """
    Run certification expiration alerts for ALL organizations.

    Intended to be called by a daily scheduled task / cron job.
    Iterates over all organizations that have cert alerts enabled
    and processes alerts for each.
    """
    # Skip decommissioned departments (CRON-2), matching the _for_each_org
    # helper the scheduled runners use.
    result = await db.execute(
        select(Organization).where(Organization.active.isnot(False))
    )
    organizations = result.scalars().all()

    total_results = {
        "alerts_sent": 0,
        "escalations_sent": 0,
        "in_app_sent": 0,
        "errors": 0,
        "orgs_processed": 0,
    }

    for org in organizations:
        config = (org.settings or {}).get("cert_alert_config")
        # Untyped JSON, read outside the per-department guard below: a null
        # stored here ended the run for every department after it.
        if not isinstance(config, dict) or not config.get("enabled"):
            continue

        try:
            service = CertAlertService(db)
            org_results = await service.process_alerts(UUID(str(org.id)))
            for key in ["alerts_sent", "escalations_sent", "in_app_sent", "errors"]:
                total_results[key] += org_results.get(key, 0)
            total_results["orgs_processed"] += 1
        except Exception as e:
            logger.error(f"Failed to process cert alerts for org {org.id}: {e}")
            # Orgs share one session — roll back a failed org so its poisoned
            # state doesn't cascade into every later org (the CRON-1 class).
            try:
                await db.rollback()
            except Exception:
                pass
            total_results["errors"] += 1

    logger.info(f"Daily cert alert run complete: {total_results}")
    return total_results
