"""The roles-still-open reminder for upcoming outreach events (owner decision,
2026-12-12).

A few days before an outreach event — three by default, set under Events
settings → Outreach Reminders — the organizers and the Community Outreach
Managers are told when its signup sheet still has essential seats open. Only
essential roles count: ``essential`` is the department's own statement of the
seats that must be filled for the day to count as staffed (owner decision,
2026-11-23), so a short photographer seat on a sheet that marks it optional is
not worth an email. Nor is the third tour guide on a sheet that requires two.

Each event is reminded about once (``REMINDER_MARKER`` in ``custom_fields``).
Rescheduling the event clears the marker (``EventService``'s postpone path),
and so does copying it (``EVENT_LIFECYCLE_CUSTOM_FIELD_KEYS``), so a new date
gets its own reminder.

Send, then stamp and commit (pitfall #36): a crash between the two sends the
reminder again on the next run, which for a reminder is a nuisance rather than
harm.

Email is the channel of record (pitfall #18): the bell is an addition. The
email honours the member's "Event officer duties" preference and the
department's switch on the Outreach Roles Still Open template.
"""

from dataclasses import dataclass
from datetime import datetime, time, timedelta, timezone
from typing import Any, List, Optional

from loguru import logger
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.utils import generate_uuid
from app.models.email_template import EmailTemplateType
from app.models.event import Event
from app.models.notification import NotificationChannel, NotificationLog
from app.models.user import Organization, User
from app.services.dashboard_widget_service import outreach_event_clause
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.email_service import EmailService, _redact_email
from app.services.email_template_service import EmailTemplateService
from app.services.event_staffing_service import get_event_staffing
from app.services.outreach_reminder_recipients import (
    load_event_people,
    load_outreach_managers,
    outreach_reminder_recipients,
)
from app.utils.org_timezone import (
    format_in_org_timezone,
    org_today,
    scheduling_timezone,
)
from app.utils.outreach_reminders import outreach_reminder_settings

REMINDER_MARKER = "outreach_unfilled_roles_reminder_sent"

NOTIFICATION_CATEGORY = "event_unfilled_roles"


def open_essential_roles(staffing: dict[str, Any]) -> List[dict[str, Any]]:
    """The roles on a staffing state still short of the seats they require.

    ``remaining`` on each is the required seats left, not every open one: with
    two of three tour guides required and one signed up, one is still needed.
    """
    return [
        {**role, "remaining": role["required"] - role["filled"]}
        for role in staffing.get("roles") or []
        if role["filled"] < role["required"]
    ]


def describe_roles(roles: List[dict[str, Any]]) -> str:
    """``"2 x Tour guide, 1 x Driver"`` — what the email and the bell name."""
    return ", ".join(f"{role['remaining']} x {role['label']}" for role in roles)


@dataclass
class UnfilledRolesCounts:
    events: int = 0
    emails: int = 0
    notifications: int = 0


class OutreachUnfilledRolesService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def send_reminders(self, organization: Organization) -> UnfilledRolesCounts:
        """Remind about each upcoming outreach event still short of essential
        volunteers; commits."""
        org_id = str(organization.id)
        counts = UnfilledRolesCounts()
        config = outreach_reminder_settings(organization)
        if not config.unfilled_roles_enabled:
            return counts

        # "Three days before" on the department's calendar: an event starting
        # any time up to the end of the day three days from today. The first
        # run that sees it is the one that reminds, so an event created inside
        # the window is reminded about on the next run rather than never.
        now = datetime.now(timezone.utc)
        today = org_today(organization)
        tz = scheduling_timezone(organization)
        window_end = datetime.combine(
            today + timedelta(days=config.unfilled_roles_days_before + 1),
            time.min,
            tzinfo=tz,
        ).astimezone(timezone.utc)

        events = (
            (
                await self.db.execute(
                    select(Event).where(
                        Event.organization_id == org_id,
                        outreach_event_clause(org_id),
                        or_(Event.is_draft.is_(None), Event.is_draft.is_(False)),
                        Event.start_datetime > now,
                        Event.start_datetime < window_end,
                    )
                )
            )
            .scalars()
            .all()
        )
        candidates = [
            e for e in events if not (e.custom_fields or {}).get(REMINDER_MARKER)
        ]
        if not candidates:
            return counts

        pending: List[tuple[Event, List[dict[str, Any]]]] = []
        for event in candidates:
            staffing = await get_event_staffing(self.db, event, organization)
            short = open_essential_roles(staffing) if staffing["shift_id"] else []
            if short:
                pending.append((event, short))
        if not pending:
            return counts

        template_svc = EmailTemplateService(self.db)
        email_off = await template_svc.is_switched_off(
            org_id, EmailTemplateType.OUTREACH_UNFILLED_ROLES
        )
        required_kinds = department_required_kinds(organization)
        people = await load_event_people(self.db, [e for e, _ in pending], org_id)
        managers = await load_outreach_managers(self.db, org_id)

        for event, short in pending:
            roles_needed = describe_roles(short)
            recipients = outreach_reminder_recipients(event, people, managers)
            for recipient in recipients:
                self._add_bell(event, recipient, org_id, roles_needed)
                counts.notifications += 1
                if (
                    recipient.email
                    and not email_off
                    and member_receives_email(
                        recipient.notification_preferences,
                        EmailKind.EVENT_DUTIES,
                        required_kinds,
                    )
                    and await self._send_email(
                        organization, template_svc, event, recipient, roles_needed
                    )
                ):
                    counts.emails += 1
            if recipients:
                counts.events += 1
            # A new dict rather than an in-place change, so the JSON column is
            # seen as modified (pitfall #12).
            event.custom_fields = {**(event.custom_fields or {}), REMINDER_MARKER: True}

        await self.db.commit()
        return counts

    def _add_bell(
        self, event: Event, recipient: User, org_id: str, roles_needed: str
    ) -> None:
        self.db.add(
            NotificationLog(
                id=generate_uuid(),
                organization_id=org_id,
                recipient_id=str(recipient.id),
                channel=NotificationChannel.IN_APP,
                category=NOTIFICATION_CATEGORY,
                subject=f"{event.title} still needs volunteers",
                message=f'"{event.title}" still needs: {roles_needed}.',
                action_url=f"/events/{event.id}",
                notification_metadata={"event_id": str(event.id)},
                delivered=True,
            )
        )

    async def _send_email(
        self,
        organization: Organization,
        template_svc: EmailTemplateService,
        event: Event,
        recipient: User,
        roles_needed: str,
    ) -> bool:
        event_date: Optional[str] = (
            format_in_org_timezone(event.start_datetime, organization, "%B %d, %Y")
            if event.start_datetime
            else ""
        )
        try:
            subject, html_body, text_body = await template_svc.render_stored_or_default(
                organization,
                EmailTemplateType.OUTREACH_UNFILLED_ROLES,
                {
                    "recipient_name": recipient.preferred_name
                    or recipient.first_name
                    or "",
                    "event_title": event.title or "",
                    "event_date": event_date,
                    "roles_needed": roles_needed,
                    "event_url": f"{settings.FRONTEND_URL}/events/{event.id}",
                },
            )
            sent, _ = await EmailService(organization=organization).send_email(
                to_emails=[recipient.email],
                subject=subject,
                html_body=html_body,
                text_body=text_body,
                db=self.db,
                template_type=EmailTemplateType.OUTREACH_UNFILLED_ROLES.value,
            )
            return sent > 0
        except Exception as e:
            # One bad address must not stop the rest of the department's
            # reminders; the bell is already queued for this recipient.
            logger.error(
                "Unfilled roles reminder email to {} for event {} failed: {}",
                _redact_email(recipient.email),
                event.id,
                e,
            )
            return False
