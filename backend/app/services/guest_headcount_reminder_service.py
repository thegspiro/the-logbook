"""The close-out reminder for an outreach event (stored as the guest
headcount reminder, which it grew from).

Run daily by the ``guest_headcount_reminders`` task. An outreach event — by
the same rule the Outreach Impact report counts (``outreach_event_clause``,
pitfall #29) — that ended at least ``closeout_days_after`` days ago on the
department's calendar (one by default: the morning after), within the
``LOOKBACK_DAYS`` before that, gets one reminder while part of its record is
missing: its guest headcount, or its close-out ("How it went": the outcome,
apparatus, materials and photos — nothing recorded there at all). It is an
email and a bell notification linking to the event page, naming what is
still to record. Owner decision, 2026-12-12: one email for both, rather than a
second one the same morning, switched and timed in Event settings → Outreach
Reminders (``app/utils/outreach_reminders``).

Who is reminded: the event's organizer and alternate, and its creator, but only
those who hold ``events.manage``, because recording either needs it and a
reminder about a card the recipient cannot see would only confuse them. The
organizer and alternate come first; the creator is asked only when neither of
them can record it. The Community Outreach Managers are always asked too
(owner decision, 2026-12-12). When nobody qualifies, nobody is reminded, and
the event is marked so later runs do not keep looking at it.

Each event is reminded at most once: ``REMINDER_MARKER`` in its
``custom_fields`` is set after the sends and committed with them. That is
"send, then stamp" (pitfall #36), so a crash between the two can at worst send
a second reminder, which for a reminder is a nuisance and not harm.
Postponing an event clears the marker, since the reminder was about a run that
did not happen.

Email is the channel of record (pitfall #18): the bell is an addition. The
email honours the member's "Event officer duties" preference and the
department's switch on the Outreach Close-out Reminder template.
"""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone, tzinfo
from typing import List, Optional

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
from app.services.event_service import EventService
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

REMINDER_MARKER = "guest_headcount_reminder_sent"

# Only events that ended this recently are reminded about. Without a limit the
# first run after an upgrade would email organizers about every outreach event
# they ever ran without a count.
LOOKBACK_DAYS = 14

MISSING_HEADCOUNT = "The guest headcount"
MISSING_CLOSEOUT = "How it went"


def closeout_recorded(event: Event) -> bool:
    """Whether anything has been recorded under the event's "How it went"
    (``EventOutreachCloseoutCard``): the outcome, apparatus, materials or
    photos. The same four the event page folds the card by."""
    return bool(
        (event.outreach_outcome_note or "").strip()
        or event.outreach_apparatus_ids
        or event.outreach_materials
        or event.outreach_photos
    )


def still_missing(event: Event) -> List[str]:
    """What the close-out reminder asks for, in the order it names them."""
    missing = []
    if event.guest_headcount is None:
        missing.append(MISSING_HEADCOUNT)
    if not closeout_recorded(event):
        missing.append(MISSING_CLOSEOUT)
    return missing


def describe_missing(missing: List[str]) -> str:
    if len(missing) == 2:
        return f"{missing[0]} and {missing[1][0].lower()}{missing[1][1:]}"
    return missing[0] if missing else ""


NOTIFICATION_CATEGORY = "event_headcount"


def closeout_cutoff(today: date, tz: tzinfo, days_after: int) -> datetime:
    """The UTC instant an event must have ended before to be reminded about:
    midnight on the department's calendar, ``days_after - 1`` days before
    today. With the default of one, an event that ended before today ended
    "yesterday or earlier", so the next morning's run is the one that
    reminds.

    The days are counted on the calendar before converting: subtracting
    24-hour periods from today's midnight in UTC lands an hour off it across
    a daylight-saving change, and moves an event that ended near midnight to
    the wrong day."""
    day = today - timedelta(days=days_after - 1)
    return datetime.combine(day, time.min, tzinfo=tz).astimezone(timezone.utc)


@dataclass
class ReminderCounts:
    events: int = 0
    emails: int = 0
    notifications: int = 0


class GuestHeadcountReminderService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def send_reminders(self, organization: Organization) -> ReminderCounts:
        """Remind about each outreach event still owed part of its record;
        commits."""
        org_id = str(organization.id)
        counts = ReminderCounts()
        config = outreach_reminder_settings(organization)
        if not config.closeout_enabled:
            return counts

        # Midnight at the start of today on the department's calendar, less
        # the days the department waits: with the default of one, an event
        # that ended before today ended "yesterday or earlier", so the first
        # run after it, the next morning, is the one that reminds.
        ended_before = closeout_cutoff(
            org_today(organization),
            scheduling_timezone(organization),
            config.closeout_days_after,
        )
        earliest_end = ended_before - timedelta(days=LOOKBACK_DAYS)

        # When it ended by the rule every other screen uses: the finish a
        # host recorded, else the scheduled end (pitfall #29). A draft was
        # never held, so there is nothing to close out.
        ended_at = EventService._event_ended_at()
        events = (
            (
                await self.db.execute(
                    select(Event).where(
                        Event.organization_id == org_id,
                        outreach_event_clause(org_id),
                        or_(Event.is_draft.is_(None), Event.is_draft.is_(False)),
                        ended_at < ended_before,
                        ended_at >= earliest_end,
                    )
                )
            )
            .scalars()
            .all()
        )
        pending = [
            e
            for e in events
            if not (e.custom_fields or {}).get(REMINDER_MARKER) and still_missing(e)
        ]
        if not pending:
            return counts

        template_svc = EmailTemplateService(self.db)
        email_off = await template_svc.is_switched_off(
            org_id, EmailTemplateType.GUEST_HEADCOUNT_REMINDER
        )
        required_kinds = department_required_kinds(organization)
        people = await load_event_people(self.db, pending, org_id)
        managers = await load_outreach_managers(self.db, org_id)

        for event in pending:
            recipients = outreach_reminder_recipients(event, people, managers)
            for recipient in recipients:
                self._add_bell(event, recipient, org_id)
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
                        organization, template_svc, event, recipient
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

    def _add_bell(self, event: Event, recipient: User, org_id: str) -> None:
        self.db.add(
            NotificationLog(
                id=generate_uuid(),
                organization_id=org_id,
                recipient_id=str(recipient.id),
                channel=NotificationChannel.IN_APP,
                category=NOTIFICATION_CATEGORY,
                subject=f"Close out {event.title}",
                message=(
                    f'"{event.title}" has ended. Still to record: '
                    f"{describe_missing(still_missing(event))}."
                ),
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
    ) -> bool:
        event_date: Optional[str] = (
            format_in_org_timezone(event.start_datetime, organization, "%B %d, %Y")
            if event.start_datetime
            else ""
        )
        try:
            subject, html_body, text_body = await template_svc.render_stored_or_default(
                organization,
                EmailTemplateType.GUEST_HEADCOUNT_REMINDER,
                {
                    "recipient_name": recipient.preferred_name
                    or recipient.first_name
                    or "",
                    "event_title": event.title or "",
                    "event_date": event_date,
                    "still_missing": describe_missing(still_missing(event)),
                    "event_url": f"{settings.FRONTEND_URL}/events/{event.id}",
                },
            )
            sent, _ = await EmailService(organization=organization).send_email(
                to_emails=[recipient.email],
                subject=subject,
                html_body=html_body,
                text_body=text_body,
                db=self.db,
                template_type=EmailTemplateType.GUEST_HEADCOUNT_REMINDER.value,
            )
            return sent > 0
        except Exception as e:
            # One bad address must not stop the rest of the department's
            # reminders; the bell is already queued for this recipient.
            logger.error(
                "Guest headcount reminder email to {} for event {} failed: {}",
                _redact_email(recipient.email),
                event.id,
                e,
            )
            return False
