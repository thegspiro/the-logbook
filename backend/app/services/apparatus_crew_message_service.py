"""Message the crew of one apparatus night (owner decisions of 2026-12-12).

Reaches the members holding a seat on this night only: a five-night run has
five crews, and "meet at Station 1 at 5:30" for Monday must not reach
Wednesday's. Each member gets an email and a bell notice. The email goes as a
"Department messages" notice, which members cannot turn off: they took a
seat, and an instruction about it is part of crewing the night. It is never a
text (pitfall #18; a crew message is not in ``SmsAlert``).

A coordinator may send again on purpose, so a send is not idempotent and makes
no attempt to be (pitfall #36 is about a side effect repeated without anyone
asking). Each send is recorded instead, and the crew card shows the last one,
so a second send is a decision rather than an accident.

Bells and the record are written, then the email is sent, then the caller
commits. A failed email does not undo the bells: the crew can still read the
message in the app, and the result says how many were emailed.
"""

from __future__ import annotations

import html as _html
from datetime import datetime
from datetime import timezone as dt_timezone
from typing import Any, Dict, List, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.event_audience import INCLUDE_RESTRICTED
from app.core.utils import generate_uuid
from app.models.apparatus_event import (
    ApparatusEventCrewMessage,
    EventApparatusPlan,
    EventApparatusSeat,
)
from app.models.event import Event
from app.models.notification import (
    NotificationCategory,
    NotificationChannel,
    NotificationLog,
)
from app.models.user import ACTIVE_ACCOUNT_STATUSES, User
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.event_audience_service import EventAudienceService
from app.utils.member_names import format_display_name
from app.utils.org_timezone import resolve_scheduling_timezone, to_local

MAX_MESSAGE_LENGTH = 2000


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=dt_timezone.utc)


class ApparatusCrewMessageService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def crew_count(self, event_id: str, organization_id: str) -> int:
        """How many a send would reach, by the same rule ``send`` uses, so
        the card never offers a message the server would refuse."""
        return len(await self._crew(event_id, organization_id))

    async def _crew(self, event_id: str, organization_id: str) -> List[User]:
        """Current members seated on the night, each once."""
        result = await self.db.execute(
            select(User)
            .join(EventApparatusSeat, EventApparatusSeat.user_id == User.id)
            .where(
                EventApparatusSeat.event_id == str(event_id),
                EventApparatusSeat.organization_id == str(organization_id),
                User.organization_id == str(organization_id),
                User.deleted_at.is_(None),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
            )
            .distinct()
        )
        crew = list(result.scalars().all())
        event = (
            await self.db.execute(
                select(Event)
                .where(
                    Event.id == str(event_id),
                    Event.organization_id == str(organization_id),
                )
                .execution_options(**{INCLUDE_RESTRICTED: True})
            )
        ).scalar_one_or_none()
        if event is None or not event.is_restricted:
            return crew
        # A coordinator may have seated someone who has since left a
        # restricted meeting's audience; the seat stays, the mail does not.
        keep = set(
            await EventAudienceService(self.db).keep_audience(
                event, (m.id for m in crew)
            )
        )
        return [m for m in crew if str(m.id) in keep]

    async def last_message(
        self, event_id: str, organization_id: str
    ) -> Optional[Dict[str, Any]]:
        """The most recent send for a night, for the crew card."""
        row = (
            await self.db.execute(
                select(
                    ApparatusEventCrewMessage,
                    User.first_name,
                    User.last_name,
                    User.preferred_name,
                )
                .outerjoin(User, User.id == ApparatusEventCrewMessage.sent_by)
                .where(
                    ApparatusEventCrewMessage.organization_id == str(organization_id),
                    ApparatusEventCrewMessage.event_id == str(event_id),
                )
                .order_by(
                    ApparatusEventCrewMessage.sent_at.desc(),
                    ApparatusEventCrewMessage.id.desc(),
                )
                .limit(1)
            )
        ).first()
        if row is None:
            return None
        sent, first, last, preferred = row
        name = format_display_name(first, last, preferred) if first or last else None
        return {
            "sent_at": _utc(sent.sent_at),
            "recipients": sent.recipients,
            "sent_by_name": name,
            "message": sent.message,
        }

    async def send(
        self,
        event_id: str,
        organization: Any,
        organization_id: str,
        actor_id: str,
        message: str,
        frontend_url: str,
    ) -> Dict[str, Any]:
        """Message the night's crew. Raises LookupError when the event has no
        crew, ValueError when there is nobody to message. Does not commit."""
        from app.services.email_service import EmailService, wrap_email_body

        text = message.strip()
        if not text:
            raise ValueError("Write a message for the crew.")
        if len(text) > MAX_MESSAGE_LENGTH:
            raise ValueError(
                f"A crew message can be at most {MAX_MESSAGE_LENGTH} characters."
            )
        row = (
            await self.db.execute(
                select(Event)
                .join(EventApparatusPlan, EventApparatusPlan.event_id == Event.id)
                .where(
                    Event.id == str(event_id),
                    Event.organization_id == str(organization_id),
                    EventApparatusPlan.organization_id == str(organization_id),
                )
            )
        ).scalar_one_or_none()
        if row is None:
            raise LookupError("This event has no apparatus crew.")
        event: Event = row
        if event.is_cancelled:
            raise ValueError("This night was cancelled; there is no crew to message.")
        # A night switched back to a draft is hidden from members, so a message
        # would email them a title and time they cannot open.
        if event.is_draft:
            raise ValueError(
                "This night is a draft. Publish it before messaging the crew."
            )
        crew = await self._crew(event_id, organization_id)
        if not crew:
            raise ValueError("Nobody holds a seat on this night yet.")

        tz = await resolve_scheduling_timezone(self.db, organization_id)
        when = to_local(_utc(event.start_datetime), tz).strftime(
            "%A, %B %d at %I:%M %p"
        )
        subject = f"Crew message: {event.title}"
        action_url = f"/events/{event.id}"
        now = datetime.now(dt_timezone.utc)

        for member in crew:
            self.db.add(
                NotificationLog(
                    id=generate_uuid(),
                    organization_id=str(organization_id),
                    recipient_id=str(member.id),
                    channel=NotificationChannel.IN_APP,
                    category=NotificationCategory.EVENTS,
                    subject=subject,
                    message=text,
                    action_url=action_url,
                    notification_metadata={"event_id": str(event.id)},
                    delivered=True,
                    sent_at=now,
                )
            )
        record = ApparatusEventCrewMessage(
            organization_id=str(organization_id),
            event_id=str(event.id),
            sent_by=str(actor_id),
            sent_at=now,
            message=text,
            recipients=len(crew),
        )
        self.db.add(record)
        await self.db.flush()

        required = department_required_kinds(organization)
        emails = [
            m.email
            for m in crew
            if m.email
            and member_receives_email(
                m.notification_preferences, EmailKind.DEPARTMENT_MESSAGES, required
            )
        ]
        emailed = 0
        if emails:
            url = f"{frontend_url.rstrip('/')}{action_url}"
            html_body = wrap_email_body(
                organization,
                f"A message for the {event.title} crew",
                f"<p>For the crew of <strong>{_html.escape(event.title)}</strong>, "
                f"{_html.escape(when)}:</p>"
                f'<p style="white-space:pre-line;">{_html.escape(text)}</p>'
                f'<p style="text-align: center;"><a href="{_html.escape(url)}" '
                f'class="button" role="link">View the night</a></p>',
            )
            emailed, _failed = await EmailService(organization=organization).send_email(
                to_emails=emails,
                subject=subject,
                html_body=html_body,
                text_body=(
                    f"For the crew of {event.title}, {when}:\n\n{text}\n\n"
                    f"View the night: {url}"
                ),
                db=self.db,
                template_type="apparatus_event_crew_message",
                sent_by=str(actor_id),
            )
        record.emailed = emailed

        count = len(crew)
        noun = "member" if count == 1 else "members"
        if emailed == count:
            summary = f"Messaged {count} crew {noun}."
        elif emailed == 0:
            summary = (
                f"Messaged {count} crew {noun} in the app. No email went out; "
                "email may not be set up for this department."
            )
        else:
            summary = f"Messaged {count} crew {noun}; {emailed} by email."
        return {
            "message": summary,
            "recipients": count,
            "emailed": emailed,
            "sent_at": now,
        }
