"""Reminding the physicals coordinator of visits the doctor has not answered.

Owner decision 2026-12-22: a visit waits on the doctor with no time limit, and
after 30 days without an answer the coordinator is reminded, so they can reach
out to the doctor. A visit still waiting is listed again every 30 days.

* **Which visits** -- ``MedicalScreeningService.awaiting_results``, the ones
  the Compliance tab shows as waiting on the doctor (pitfall #29).
* **Who receives it** -- current members holding ``medical_screening.manage``
  who have not muted ``EmailKind.MEDICAL_SCREENING_DUTIES``; one email each,
  listing every visit due a reminder.
* **What it says** -- the person's name and the day of the visit. Never the
  screening or a result: the recipient can open Medical Screening for that.
  The subject names nobody. Email only (pitfall #18).

Run twice, it sends once (pitfall #36): each visit, recipient and 30-day step
is a row in ``screening_awaiting_reminder_sends``, unique, inserted before the
send and committed with it. A crash in between sends again on the next run: at
least once, which is right for a reminder.
"""

import html
from datetime import date
from typing import Dict, List, NamedTuple, Optional, Sequence, Set, Tuple

from loguru import logger
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import user_has_permission
from app.core.config import settings
from app.models.medical_screening import ScreeningAwaitingReminderSend
from app.models.user import Organization, User
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    recipients_for,
)
from app.services.email_theme import ACCENT_AMBER, action
from app.services.medical_screening_service import MedicalScreeningService
from app.services.organization_service import OrganizationService
from app.utils.org_timezone import org_today

#: Days between a visit and its first reminder, and between reminders.
REMIND_EVERY_DAYS = 30
MANAGE_PERMISSION = "medical_screening.manage"
SCREENING_PATH = "/medical-screening?tab=compliance&standing=awaiting_result"
SUBJECT = "Physicals still waiting on the doctor"


class Waiting(NamedTuple):
    """One visit due a reminder. ``step`` is 30, 60, 90 ..."""

    record_id: str
    name: str
    visited_on: date
    days: int
    step: int


def _day(value: date) -> str:
    return f"{value:%B} {value.day}, {value.year}"


async def visits_to_chase(
    db: AsyncSession, organization_id: str, today: date
) -> List[Waiting]:
    """Visits at least 30 days without an answer, longest wait first."""
    waiting: List[Waiting] = []
    for visit in await MedicalScreeningService(db).awaiting_results(
        organization_id, today
    ):
        days = (today - visit.visited_on).days
        if days >= REMIND_EVERY_DAYS:
            waiting.append(
                Waiting(
                    visit.record_id,
                    visit.subject_name,
                    visit.visited_on,
                    days,
                    days // REMIND_EVERY_DAYS * REMIND_EVERY_DAYS,
                )
            )
    return sorted(waiting, key=lambda w: (w.visited_on, w.name, w.record_id))


def _render(org: Organization, visits: Sequence[Waiting]) -> Tuple[str, str]:
    from app.services.email_service import wrap_email_body

    lead = (
        "These people have had their visit, and the doctor's answer has not "
        "been recorded for 30 days or more. You may want to contact the doctor."
    )
    link = f"{settings.FRONTEND_URL.rstrip('/')}{SCREENING_PATH}"
    lines = [
        f"{v.name}: visit on {_day(v.visited_on)}, {v.days} days ago" for v in visits
    ]
    body = (
        f"<p>{html.escape(lead)}</p><ul>"
        + "".join(f"<li>{html.escape(line)}</li>" for line in lines)
        + "</ul><p>Record the answer on each person's screening record.</p>"
        + action(html.escape(link), "Open Compliance")
    )
    return (
        wrap_email_body(
            org, SUBJECT, body, header_color=ACCENT_AMBER, chip="Medical Screening"
        ),
        f"{lead}\n\n" + "\n".join(f"- {line}" for line in lines) + f"\n\n{link}\n",
    )


async def _recipients(db: AsyncSession, org: Organization) -> List[User]:
    members = (
        await db.execute(
            select(User)
            .options(selectinload(User.positions))
            .where(
                User.organization_id == str(org.id),
                User.is_active,
                User.deleted_at.is_(None),
            )
        )
    ).scalars()
    return recipients_for(
        [u for u in members if u.email and user_has_permission(u, MANAGE_PERMISSION)],
        EmailKind.MEDICAL_SCREENING_DUTIES,
        department_required_kinds(org),
    )


async def _claim(
    db: AsyncSession, org_id: str, recipient_id: str, visits: Sequence[Waiting]
) -> Optional[List[ScreeningAwaitingReminderSend]]:
    """Insert the send rows, or None when another run has any of them."""
    claims = [
        ScreeningAwaitingReminderSend(
            organization_id=org_id,
            screening_record_id=visit.record_id,
            recipient_id=recipient_id,
            waited_days=visit.step,
        )
        for visit in visits
    ]
    try:
        async with db.begin_nested():
            db.add_all(claims)
    except IntegrityError:
        return None
    return claims


async def _deliver(
    db: AsyncSession, org: Organization, recipient_id: str, email: str, visits
) -> bool:
    from app.services.email_service import EmailService

    html_body, text = _render(org, visits)
    try:
        sent, _failed = await EmailService(organization=org).send_email(
            to_emails=[email],
            subject=SUBJECT,
            html_body=html_body,
            text_body=text,
            db=db,
            template_type=EmailKind.MEDICAL_SCREENING_DUTIES.value,
        )
    except Exception as exc:
        # The type, not the text, which can hold the address (pitfall #33).
        logger.warning(
            "screening_awaiting_reminders: email to member {} raised {}",
            recipient_id,
            type(exc).__name__,
        )
        return False
    return bool(sent)


async def send_awaiting_reminders(
    db: AsyncSession, org: Organization, today: Optional[date] = None
) -> int:
    """Send this department's reminders due today; the number of emails sent."""
    org_id = str(org.id)
    modules = await OrganizationService(db).get_enabled_modules(org_id)
    if "medical_screening" not in modules.enabled_modules:
        return 0
    visits = await visits_to_chase(db, org_id, today or org_today(org))
    if not visits:
        return 0
    recipients = [(str(u.id), u.email) for u in await _recipients(db, org)]
    already: Dict[str, Set[Tuple[str, int]]] = {}
    for recipient_id, record_id, step in (
        await db.execute(
            select(
                ScreeningAwaitingReminderSend.recipient_id,
                ScreeningAwaitingReminderSend.screening_record_id,
                ScreeningAwaitingReminderSend.waited_days,
            ).where(ScreeningAwaitingReminderSend.organization_id == org_id)
        )
    ).all():
        already.setdefault(recipient_id, set()).add((record_id, step))
    sent = 0
    for recipient_id, email in recipients:
        seen = already.get(recipient_id, set())
        due = [v for v in visits if (v.record_id, v.step) not in seen]
        if not due:
            continue
        claims = await _claim(db, org_id, recipient_id, due)
        if claims is None:
            continue
        if await _deliver(db, org, recipient_id, email, due):
            sent += 1
        else:
            # Not sent: release the claims so tomorrow's run tries again.
            for claim in claims:
                await db.delete(claim)
        await db.commit()
    return sent
