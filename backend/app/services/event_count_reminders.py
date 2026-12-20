"""Quarterly email reminders for event count requirements.

Owner decisions, 2026-12-19: the department chooses whether a requirement
sends reminders, and they go out quarterly. A requirement with
``quarterly_reminders`` on emails each member who owes it and has not met it
yet, on each of the first :data:`SEND_WINDOW_DAYS` days of each quarter of
the requirement's year (``reminder_quarter``). One email per member carries
every requirement due a reminder that day. Email only: attendance is a
business-hours matter and has no ``SmsAlert`` (pitfall #18).

The figures are ``EventCountRequirementService.standings`` for today, the
computation the member's profile shows (pitfall #29). Only a requirement in
progress is reminded: one met, one whose target is nothing (a member who
joined after the period) and one whose period is over say nothing.

**At most once per requirement, quarter and member** (pitfall #36). Each
reminder is claimed by inserting and committing its
``event_count_reminder_sends`` row before the email is sent; a rerun, a
second worker or tomorrow's run finds the row and sends nothing. A send the
mailer reports as failed releases its claims, so the next day's run inside
the window tries again. A crash between the claim and the send loses that
reminder rather than send it twice; the member's profile shows the same
count at any time.

The window is also what keeps a requirement switched on mid-quarter, or the
first run after an upgrade, from reminding about a quarter that began weeks
ago: it waits for the next quarter.

``EVENT_REQUIREMENT_REMINDERS`` is an optional email kind, on by default; a
member may turn it off or the department may make it required on the usual
email-preferences screens. A member who does not receive it is not claimed,
so nothing is recorded for them.
"""

from __future__ import annotations

import html
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from loguru import logger
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.compliance_config import EventCountReminderSend
from app.models.user import Organization
from app.schemas.event_count_requirement import EventCountProgress
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.email_theme import ACCENT_BLUE, action, fact, facts
from app.services.event_count_requirement_service import (
    EventCountRequirementService,
    MemberStanding,
)
from app.services.training_compliance import member_join_date
from app.utils.event_count_requirements import reminder_quarter
from app.utils.org_timezone import local_date, resolve_scheduling_timezone, today_in

SEND_WINDOW_DAYS = 7
TEMPLATE_TYPE = EmailKind.EVENT_REQUIREMENT_REMINDERS.value


def _day(value: date) -> str:
    return f"{value:%B} {value.day}, {value.year}"


def _one_line(text: str) -> str:
    # A subject is a header: a line break in a requirement's name would end it.
    return " ".join((text or "").split())


@dataclass
class _Outgoing:
    """One member's email, rendered before any claim is committed."""

    user_id: str
    email: str
    keys: List[Tuple[str, date]] = field(default_factory=list)
    subject: str = ""
    html_body: str = ""
    text: str = ""


def due_quarter(
    requirement: Dict[str, Any], progress: EventCountProgress, today: date
) -> Optional[date]:
    """The first day of the quarter this standing is reminded for today, or
    ``None`` when no reminder is due."""
    if not requirement.get("quarterly_reminders"):
        return None
    if progress.status != "in_progress":
        return None
    start, _end = reminder_quarter(requirement, today)
    if (today - start).days >= SEND_WINDOW_DAYS:
        return None
    return start


def _render(
    org: Organization, user_id: str, items: List[EventCountProgress], tz: Any
) -> Tuple[str, str, str]:
    from app.services.email_service import wrap_email_body

    link = f"{settings.FRONTEND_URL.rstrip('/')}/members/{user_id}"
    if len(items) == 1:
        only = items[0]
        subject = (
            f"Event attendance: {only.attended_count} of {only.target} "
            f"for {_one_line(only.name)}"
        )
    else:
        subject = f"Event attendance: {len(items)} requirements still to meet"
    lead = (
        "Here is where you stand on the department's event attendance "
        "requirements. Checking in at a qualifying event counts it."
    )
    blocks: List[str] = []
    lines: List[str] = []
    for item in items:
        left = item.target - item.attended_count
        rows = [
            [fact("Requirement", html.escape(item.name))],
            [
                fact("Attended", f"{item.attended_count} of {item.target}"),
                fact("Period ends", html.escape(_day(item.period_end))),
            ],
        ]
        counted = "".join(
            f"<li>{html.escape(e.title)} "
            f"({html.escape(_day(local_date(e.start_datetime, tz)))})</li>"
            for e in item.events
        )
        blocks.append(
            facts(rows)
            + f"<p>{left} more to attend.</p>"
            + (f"<p>Counted so far:</p><ul>{counted}</ul>" if counted else "")
        )
        lines.append(
            f"{item.name}: attended {item.attended_count} of {item.target}, "
            f"{left} more to attend by {_day(item.period_end)}."
        )
        for event in item.events:
            lines.append(
                f"  - {event.title} ({_day(local_date(event.start_datetime, tz))})"
            )
    body = (
        f"<p>{html.escape(lead)}</p>"
        + "".join(blocks)
        + action(html.escape(link), "See my progress")
    )
    text = f"{lead}\n\n" + "\n".join(lines) + f"\n\nSee my progress: {link}\n"
    return (
        _one_line(subject),
        wrap_email_body(
            org,
            "Event attendance reminder",
            body,
            header_color=ACCENT_BLUE,
            chip="Events",
        ),
        text,
    )


def _outgoing(
    org: Organization,
    standings: List[MemberStanding],
    today: date,
    tz: Any,
    already: set,
) -> List[_Outgoing]:
    """One email per member, each holding only the reminders not already
    claimed."""
    required = department_required_kinds(org)
    by_member: Dict[str, Tuple[Any, List[Tuple[EventCountProgress, date]]]] = {}
    for standing in standings:
        requirement = next(
            (
                r
                for r in standing.profile.event_count_requirements or []
                if str(r.get("id")) == standing.progress.requirement_id
            ),
            None,
        )
        if requirement is None:
            continue
        quarter = due_quarter(requirement, standing.progress, today)
        if quarter is None:
            continue
        member = standing.member
        # A member added ahead of a future join date is on the roster
        # already, but a reminder now would use up the quarter's one send
        # before they have joined. Wait until the join date arrives.
        joined = member_join_date(member)
        if joined is not None and joined > today:
            continue
        if (standing.progress.requirement_id, quarter, str(member.id)) in already:
            continue
        entry = by_member.setdefault(str(member.id), (member, []))
        entry[1].append((standing.progress, quarter))
    out: List[_Outgoing] = []
    for user_id, (member, due) in by_member.items():
        if not member.email or not member_receives_email(
            member.notification_preferences,
            EmailKind.EVENT_REQUIREMENT_REMINDERS,
            required,
        ):
            continue
        subject, html_body, text = _render(org, user_id, [p for p, _q in due], tz)
        out.append(
            _Outgoing(
                user_id=user_id,
                email=member.email,
                keys=[(p.requirement_id, q) for p, q in due],
                subject=subject,
                html_body=html_body,
                text=text,
            )
        )
    return out


async def _claim(
    db: AsyncSession, org_id: str, requirement_id: str, quarter: date, user_id: str
) -> Optional[EventCountReminderSend]:
    """Insert and commit the claim, or ``None`` when another run holds it.

    In a savepoint, so a lost race rolls back only the savepoint and leaves
    the rows of departments ``_for_each_org`` has yet to reach unexpired.
    """
    claim = EventCountReminderSend(
        organization_id=org_id,
        requirement_id=requirement_id,
        quarter_start=quarter,
        recipient_key=user_id,
    )
    try:
        async with db.begin_nested():
            db.add(claim)
    except IntegrityError:
        return None
    await db.commit()
    return claim


async def _release(db: AsyncSession, claims: List[EventCountReminderSend]) -> None:
    for claim in claims:
        await db.delete(claim)
    await db.commit()


async def _deliver(db: AsyncSession, org: Organization, item: _Outgoing) -> bool:
    from app.services.email_service import EmailService

    try:
        sent, _failed = await EmailService(organization=org).send_email(
            to_emails=[item.email],
            subject=item.subject,
            html_body=item.html_body,
            text_body=item.text,
            db=db,
            template_type=TEMPLATE_TYPE,
        )
    except Exception as exc:
        logger.warning(
            "event_count_reminders: email to member {} raised {}",
            item.user_id,
            type(exc).__name__,
        )
        return False
    return bool(sent)


async def _claimed(db: AsyncSession, org_id: str, since: date) -> set:
    rows = await db.execute(
        select(
            EventCountReminderSend.requirement_id,
            EventCountReminderSend.quarter_start,
            EventCountReminderSend.recipient_key,
        ).where(
            EventCountReminderSend.organization_id == org_id,
            EventCountReminderSend.quarter_start >= since,
        )
    )
    return {(r[0], r[1], r[2]) for r in rows.all()}


async def send_event_count_reminders(
    db: AsyncSession, org: Organization, today: Optional[date] = None
) -> int:
    """Send this department's event count reminders due today; the number of
    members emailed."""
    org_id = str(org.id)
    tz = await resolve_scheduling_timezone(db, org_id)
    if today is None:
        today = today_in(tz)
    standings = await EventCountRequirementService(db).standings(org_id, today, today)
    if not standings:
        return 0
    already = await _claimed(db, org_id, today - timedelta(days=SEND_WINDOW_DAYS))
    # Rendered before the first claim: a claim that loses its race rolls back
    # a savepoint, and nothing after that may lean on a loaded row.
    outgoing = _outgoing(org, standings, today, tz, already)
    sent_count = 0
    for item in outgoing:
        claims: List[EventCountReminderSend] = []
        for requirement_id, quarter in item.keys:
            claim = await _claim(db, org_id, requirement_id, quarter, item.user_id)
            if claim is None:
                break
            claims.append(claim)
        if len(claims) != len(item.keys):
            # Another run is reminding this member; leave the email to it.
            await _release(db, claims)
            continue
        if await _deliver(db, org, item):
            stamp = datetime.now(timezone.utc)
            for claim in claims:
                claim.status = "sent"
                claim.sent_at = stamp
            await db.commit()
            sent_count += 1
        else:
            await _release(db, claims)
    if sent_count:
        logger.info(
            "event_count_reminders: emailed {} member(s) for org {}",
            sent_count,
            org_id,
        )
    return sent_count
