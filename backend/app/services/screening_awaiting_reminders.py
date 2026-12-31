"""Reminding people about a visit that has not ended in an answer yet.

Owner decisions of 2026-12-22 (a visit waits on the doctor with no time limit,
and after 30 days the coordinator is reminded) and 2026-12-30 (the member may
owe follow-up, and a requirement may have a hard limit).

====================  ==========================  ===========================
What                  Coordinators                The member
====================  ==========================  ===========================
No answer yet         30 days after the visit,    --
                      then every 30 days
Clearance ends at     30 and 7 days before        30 and 7 days before
the hard limit
Follow-up still owed  once its date has come      7 days before, and once its
                                                  date has come
====================  ==========================  ===========================

* **Which visits** -- ``MedicalScreeningService.open_visits``, the ones the
  Compliance tab shows as waiting on the doctor or needing follow-up (pitfall
  #29).
* **Who receives it** -- current members holding ``medical_screening.manage``
  who have not muted ``EmailKind.MEDICAL_SCREENING_DUTIES``, one email each
  listing everything due a reminder; and the member themself, unless they
  muted ``EmailKind.TRAINING_REMINDERS`` as for every other screening email.
  An applicant has no page to read the follow-up on, so only the coordinator
  is told. Nobody is reminded about a member marked Retired, who answers to no
  requirement; the follow-up stays on their page and the Compliance tab.
* **What it says** -- a name and a date to the coordinator, a date to the
  member. Never the screening, a result or what the follow-up is: the
  recipient opens the app for that. The subject names nobody. Email only
  (pitfall #18).

Run twice, it sends once (pitfall #36): each reminder is a row in
``screening_awaiting_reminder_sends``, unique, inserted before the send and
committed with it. A crash in between sends again on the next run: at least
once, which is right for a reminder.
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
from app.models.medical_screening import (
    ScreeningAwaitingReminderSend,
    ScreeningRecord,
)
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    recipients_for,
)
from app.services.email_theme import ACCENT_AMBER, action
from app.services.medical_screening_service import (
    MedicalScreeningService,
    OpenVisit,
    follow_up_open,
)
from app.services.organization_service import OrganizationService
from app.services.screening_member_view import member_view_of
from app.utils.org_timezone import org_today

#: Days between a visit and its first reminder, and between reminders.
REMIND_EVERY_DAYS = 30
#: Days before the hard limit at which it is announced.
LIMIT_TIERS = (30, 7)
#: Days before the follow-up is due at which the member is reminded; 0 is the
#: day itself or any day after it.
FOLLOW_UP_TIERS = (7, 0)
WAITING = "waiting"
MANAGE_PERMISSION = "medical_screening.manage"
COMPLIANCE_PATH = "/medical-screening?tab=compliance"
PHYSICALS_PATH = "/medical-screening/info"
SUBJECT = "Physicals still waiting on the doctor"
MEMBER_SUBJECT = "Your medical office is waiting on you"
MEMBER_LIMIT_SUBJECT = "Your medical clearance is about to end"

CONTACT_OFFICER = "Contact your medical officer to find out what is needed."
OPEN_PAGE = "Open the Physicals page to see what is needed."


class Reminder(NamedTuple):
    """One line of an email, and the send row that makes it go once."""

    record_id: str
    topic: str
    step: int
    line: str


def _day(value: date) -> str:
    return f"{value:%B} {value.day}, {value.year}"


def _tier(days_left: int, tiers: Sequence[int]) -> Optional[int]:
    reached = [tier for tier in tiers if days_left <= tier]
    return min(reached) if reached else None


def _limit(visit: OpenVisit, today: date, line: str) -> Optional[Reminder]:
    if visit.cleared_until is None or visit.waiting is None:
        return None
    tier = _tier((visit.cleared_until - today).days, LIMIT_TIERS)
    if tier is None:
        return None
    return Reminder(
        str(visit.waiting.id), f"limit:{visit.cleared_until.isoformat()}", tier, line
    )


def _follow_up(
    record: Optional[ScreeningRecord], today: date, tiers: Sequence[int], line: str
) -> Optional[Reminder]:
    due = record.follow_up_due if record is not None else None
    if record is None or due is None:
        return None
    tier = _tier((due - today).days, tiers)
    if tier is None:
        return None
    return Reminder(str(record.id), f"follow_up:{due.isoformat()}", tier, line)


def coordinator_reminders(
    visits: Sequence[OpenVisit], today: date
) -> Dict[str, List[Reminder]]:
    """What a coordinator is due to hear, by section, longest wait first."""
    limits: List[Tuple[date, Reminder]] = []
    owed: List[Tuple[date, Reminder]] = []
    waits: List[Tuple[date, Reminder]] = []
    for visit in visits:
        name = visit.subject_name
        if visit.cleared_until is not None:
            line = f"{name}: cleared until {_day(visit.cleared_until)}"
            if visit.waiting is not None and visit.waiting.self_recorded:
                line = (
                    f"{name}: up to date until {_day(visit.cleared_until)}. They "
                    "marked this visit done themselves, so it does not count "
                    "toward duty until you save the record"
                )
            limit = _limit(visit, today, line)
            if limit is not None:
                limits.append((visit.cleared_until, limit))
        if visit.follow_up is not None and visit.follow_up.follow_up_due is not None:
            due = visit.follow_up.follow_up_due
            late = _follow_up(
                visit.follow_up, today, (0,), f"{name}: was due by {_day(due)}"
            )
            if late is not None:
                owed.append((due, late))
        visited_on = visit.waiting.completed_date if visit.waiting else None
        if visit.waiting is not None and visited_on is not None:
            days = (today - visited_on).days
            if days >= REMIND_EVERY_DAYS:
                line = f"{name}: visit on {_day(visited_on)}, {days} days ago"
                if visit.follow_up is not None:
                    line += ", follow-up needed from them"
                waits.append(
                    (
                        visited_on,
                        Reminder(
                            str(visit.waiting.id),
                            WAITING,
                            days // REMIND_EVERY_DAYS * REMIND_EVERY_DAYS,
                            line,
                        ),
                    )
                )
    return {
        key: [reminder for _, reminder in sorted(found, key=lambda f: (f[0], f[1]))]
        for key, found in (("limit", limits), ("follow_up", owed), ("waiting", waits))
    }


def member_reminders(
    visits: Sequence[OpenVisit], today: date
) -> Dict[str, List[Reminder]]:
    """What each member is due to hear, by member id."""
    due: Dict[str, List[Reminder]] = {}
    for visit in visits:
        if visit.user_id is None:
            continue
        found: List[Optional[Reminder]] = []
        if visit.cleared_until is not None:
            ends = _day(visit.cleared_until)
            line = (
                "You have had your visit and are waiting on the doctor. Your "
                f"current clearance ends on {ends} unless the doctor's answer is "
                "recorded by then."
            )
            if visit.waiting is not None and visit.waiting.self_recorded:
                # ``duty_clearance`` leaves such a visit out, so this member
                # may already be off duty and must not read otherwise.
                line = (
                    "You marked your visit done, and your medical office has not "
                    "confirmed it. Until they do, it does not count toward your "
                    f"clearance for duty. Your last clearance ends on {ends} at the "
                    "latest. Contact your medical officer."
                )
            found.append(_limit(visit, today, line))
        if visit.follow_up is not None and visit.follow_up.follow_up_due is not None:
            on = visit.follow_up.follow_up_due
            passed = on < today
            found.append(
                _follow_up(
                    visit.follow_up,
                    today,
                    FOLLOW_UP_TIERS,
                    "Your medical office still needs something from you after your "
                    f"visit. It {'was' if passed else 'is'} due by {_day(on)}.",
                )
            )
        lines = [reminder for reminder in found if reminder is not None]
        if lines:
            due.setdefault(visit.user_id, []).extend(lines)
    return due


#: Section, what it says above its list, and the filter that lists the same people.
_SECTIONS: Tuple[Tuple[str, str, str], ...] = (
    (
        "limit",
        "These people are waiting on the doctor, and their current clearance is "
        "about to reach your department's hard limit. After the date shown they "
        "are not cleared until an answer is recorded.",
        "awaiting_result",
    ),
    (
        "follow_up",
        "These people still owe follow-up, and its date has come.",
        "follow_up",
    ),
    (
        "waiting",
        "These people have had their visit, and the doctor's answer has not "
        "been recorded for 30 days or more. You may want to contact the doctor.",
        "awaiting_result",
    ),
)


def _render_coordinator(
    org: Organization, sections: Dict[str, List[Reminder]]
) -> Tuple[str, str]:
    from app.services.email_service import wrap_email_body

    body: List[str] = []
    text: List[str] = []
    standing = ""
    for key, lead, filter_name in _SECTIONS:
        reminders = sections.get(key)
        if not reminders:
            continue
        standing = standing or filter_name
        body.append(
            f"<p>{html.escape(lead)}</p><ul>"
            + "".join(f"<li>{html.escape(r.line)}</li>" for r in reminders)
            + "</ul>"
        )
        text.append(f"{lead}\n\n" + "\n".join(f"- {r.line}" for r in reminders))
    link = f"{settings.FRONTEND_URL.rstrip('/')}{COMPLIANCE_PATH}&standing={standing}"
    body.append(
        "<p>Record the answer on each person's screening record.</p>"
        + action(html.escape(link), "Open Compliance")
    )
    return (
        wrap_email_body(
            org,
            SUBJECT,
            "".join(body),
            header_color=ACCENT_AMBER,
            chip="Medical Screening",
        ),
        "\n\n".join(text) + f"\n\n{link}\n",
    )


def _render_member(
    org: Organization, subject: str, lines: Sequence[str]
) -> Tuple[str, str]:
    from app.services.email_service import wrap_email_body

    # Under this view the member's page says only whether they are cleared.
    page_shows_it = member_view_of(org) != "determination"
    lines = [*lines, OPEN_PAGE if page_shows_it else CONTACT_OFFICER]
    link = f"{settings.FRONTEND_URL.rstrip('/')}{PHYSICALS_PATH}"
    body = "".join(f"<p>{html.escape(line)}</p>" for line in lines)
    return (
        wrap_email_body(
            org,
            subject,
            body + action(html.escape(link), "Open Physicals"),
            header_color=ACCENT_AMBER,
            chip="Medical Screening",
        ),
        "\n\n".join(lines) + f"\n\n{link}\n",
    )


async def _coordinators(db: AsyncSession, org: Organization) -> List[User]:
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


async def _members(
    db: AsyncSession, org: Organization, user_ids: Sequence[str]
) -> List[User]:
    if not user_ids:
        return []
    members = (
        await db.execute(
            select(User).where(
                User.organization_id == str(org.id),
                User.id.in_(user_ids),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
        )
    ).scalars()
    return recipients_for(
        [u for u in members if u.email],
        EmailKind.TRAINING_REMINDERS,
        department_required_kinds(org),
    )


async def _without_retired(
    db: AsyncSession, org_id: str, visits: Sequence[OpenVisit]
) -> List[OpenVisit]:
    user_ids = {visit.user_id for visit in visits if visit.user_id is not None}
    if not user_ids:
        return list(visits)
    retired = {
        str(user_id)
        for user_id in await db.scalars(
            select(User.id).where(
                User.organization_id == org_id,
                User.id.in_(user_ids),
                User.retired_on.is_not(None),
            )
        )
    }
    return [visit for visit in visits if visit.user_id not in retired]


async def _claim(
    db: AsyncSession, org_id: str, recipient_id: str, reminders: Sequence[Reminder]
) -> Optional[List[ScreeningAwaitingReminderSend]]:
    """Insert the send rows, or None when another run has any of them."""
    claims = [
        ScreeningAwaitingReminderSend(
            organization_id=org_id,
            screening_record_id=reminder.record_id,
            recipient_id=recipient_id,
            topic=reminder.topic,
            waited_days=reminder.step,
        )
        for reminder in reminders
    ]
    try:
        async with db.begin_nested():
            db.add_all(claims)
    except IntegrityError:
        return None
    return claims


async def _deliver(
    db: AsyncSession,
    org: Organization,
    recipient_id: str,
    email: str,
    subject: str,
    rendered: Tuple[str, str],
    kind: EmailKind,
) -> bool:
    from app.services.email_service import EmailService

    html_body, text = rendered
    try:
        sent, _failed = await EmailService(organization=org).send_email(
            to_emails=[email],
            subject=subject,
            html_body=html_body,
            text_body=text,
            # The message history keeps subjects in plaintext for the whole
            # department's senders to read, so a member's own go without it.
            db=db if kind is EmailKind.MEDICAL_SCREENING_DUTIES else None,
            template_type=kind.value,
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
    today = today or org_today(org)
    visits = await _without_retired(
        db, org_id, await MedicalScreeningService(db).open_visits(org_id, today)
    )
    # Worked out before anything commits: a commit expires the records.
    sections = coordinator_reminders(visits, today)
    by_member = member_reminders(visits, today)
    if not by_member and not any(sections.values()):
        return 0
    coordinators = (
        [(str(u.id), str(u.email)) for u in await _coordinators(db, org)]
        if any(sections.values())
        else []
    )
    members = [
        (str(u.id), str(u.email)) for u in await _members(db, org, list(by_member))
    ]
    already: Set[Tuple[str, str, str, int]] = {
        (recipient_id, record_id, topic, step)
        for recipient_id, record_id, topic, step in (
            await db.execute(
                select(
                    ScreeningAwaitingReminderSend.recipient_id,
                    ScreeningAwaitingReminderSend.screening_record_id,
                    ScreeningAwaitingReminderSend.topic,
                    ScreeningAwaitingReminderSend.waited_days,
                ).where(ScreeningAwaitingReminderSend.organization_id == org_id)
            )
        ).all()
    }

    def unsent(recipient_id: str, reminders: Sequence[Reminder]) -> List[Reminder]:
        return [
            r
            for r in reminders
            if (recipient_id, r.record_id, r.topic, r.step) not in already
        ]

    async def send(
        recipient_id: str,
        email: str,
        reminders: Sequence[Reminder],
        subject: str,
        rendered: Tuple[str, str],
        kind: EmailKind,
    ) -> bool:
        claims = await _claim(db, org_id, recipient_id, reminders)
        if claims is None:
            return False
        delivered = await _deliver(
            db, org, recipient_id, email, subject, rendered, kind
        )
        if not delivered:
            # Not sent: release the claims so tomorrow's run tries again.
            for claim in claims:
                await db.delete(claim)
        await db.commit()
        if delivered:
            # A coordinator can also be the member: one key already sent would
            # refuse every other reminder in their second email.
            already.update(
                (recipient_id, r.record_id, r.topic, r.step) for r in reminders
            )
        return delivered

    sent = 0
    for recipient_id, email in coordinators:
        due = {key: unsent(recipient_id, found) for key, found in sections.items()}
        reminders = [reminder for found in due.values() for reminder in found]
        if reminders:
            sent += await send(
                recipient_id,
                email,
                reminders,
                SUBJECT,
                _render_coordinator(org, due),
                EmailKind.MEDICAL_SCREENING_DUTIES,
            )
    for recipient_id, email in members:
        reminders = unsent(recipient_id, by_member[recipient_id])
        if reminders:
            subject = (
                MEMBER_LIMIT_SUBJECT
                if any(r.topic.startswith("limit:") for r in reminders)
                else MEMBER_SUBJECT
            )
            # Two requirements ending on one day read as one sentence.
            lines = list(dict.fromkeys(r.line for r in reminders))
            sent += await send(
                recipient_id,
                email,
                reminders,
                subject,
                _render_member(org, subject, lines),
                EmailKind.TRAINING_REMINDERS,
            )
    return sent


class FollowUpState(NamedTuple):
    """A record's follow-up as it stood before a save."""

    needed: Optional[str]
    due: Optional[date]

    @classmethod
    def of(cls, record: ScreeningRecord) -> "FollowUpState":
        if not follow_up_open(record):
            return cls(None, None)
        return cls(record.follow_up_needed, record.follow_up_due)


async def notify_follow_up(
    db: AsyncSession, record: ScreeningRecord, before: Optional[FollowUpState] = None
) -> bool:
    """Tell the member their medical office needs something, after a save that
    opened or changed the follow-up. Whether an email went.

    Called after the record's own commit. A failed email never fails the save:
    the member still sees the follow-up on their page, and is reminded before
    it is due.
    """
    now = FollowUpState.of(record)
    if now.needed is None or now == before or record.user_id is None:
        return False
    record_id, org_id = str(record.id), str(record.organization_id)
    # Only what their page and the reminders will show: not a record a later
    # result replaced, or one for a requirement they are not graded on.
    standing = await MedicalScreeningService(db).get_compliance_status(
        organization_id=org_id, user_id=str(record.user_id)
    )
    if record_id not in {str(i.follow_up_record_id) for i in standing.items}:
        return False
    org = await db.get(Organization, org_id)
    if org is None:
        return False
    recipients = await _members(db, org, [str(record.user_id)])
    if not recipients:
        return False
    recipient_id, email = str(recipients[0].id), str(recipients[0].email)
    lines = ["After your visit, your medical office needs something more from you."]
    if now.due is not None:
        lines.append(f"It is due by {_day(now.due)}.")
    delivered = await _deliver(
        db,
        org,
        recipient_id,
        email,
        MEMBER_SUBJECT,
        _render_member(org, MEMBER_SUBJECT, lines),
        EmailKind.TRAINING_REMINDERS,
    )
    if delivered and now.due is not None:
        # This email stands in for any reminder already reached, so tomorrow's
        # run does not repeat it.
        reached = _follow_up(record, org_today(org), FOLLOW_UP_TIERS, "")
        if reached is not None:
            await _claim(db, org_id, recipient_id, [reached])
    await db.commit()
    await db.refresh(record)
    logger.info("Screening follow-up notice | record={} sent={}", record_id, delivered)
    return delivered
