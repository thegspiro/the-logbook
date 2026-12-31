"""Training-compliance emails to members (CMP2-1).

Owner decision: a daily task makes the two Notifications settings on the
Compliance configuration screen do what they say, email-first.

=========================================  =====================================
Setting                                    What the member receives
=========================================  =====================================
``notify_days_before_deadline`` (a list    A reminder when an unmet requirement's
of day counts, e.g. 30, 14, 7)             deadline is that many days away
``notify_non_compliant_members``           A notice when they fall out of
                                           compliance, listing what is unmet
=========================================  =====================================

Each setting stands on its own: an empty day list sends no reminders, the
switch off sends no notices. A department with no compliance configuration
gets neither, as before this existed.

**What counts is the shared evaluator's answer** (CLAUDE.md pitfall #29):
``training_compliance.grade_org_members`` grades members exactly as the
dashboard and the compliance matrix do -- profiles, thresholds, waivers,
grandfathering and catch-up periods included. A requirement's *deadline* is
the end of its current compliance window, or the member's catch-up deadline
while one protects them; a completed or already-lapsed requirement has none.
"Non-compliant" is the ``non_compliant`` standing those screens show; an
at-risk member is not sent the notice.

**Email only.** These are not urgent alerts and none is in ``SmsAlert``
(pitfall #18). They are ``EmailKind.TRAINING_REMINDERS`` mail, so a member who
turned training reminders off is not sent them unless the department made the
kind required.

**Idempotency.** The task runs once a day and again whenever the scheduler
restarts, so each email sent is recorded as an email-channel
``NotificationLog`` row and read back before sending:

- a reminder is keyed by (requirement, deadline, offset). The most urgent
  offset whose window has begun is the one due, so a run missed while the
  scheduler was down still sends on the next one, and a member is never sent
  two reminders for the same deadline on one day;
- a non-compliance notice is keyed by the unmet (requirement, window) pairs it
  listed. A member still non-compliant tomorrow is not told again; one who
  falls short of a further requirement, or of the same one in a new period,
  is.

**Rolling requirements have no deadline and no period** (2026-11-21). A
rolling window ends on the grading day, so its end moved every day: read as a
deadline it made the requirement "due today" on every run, and as part of a
key it never repeated, so the member got a reminder and a notice daily. A
rolling requirement is met or short on every day it is graded, and while it
is short no date ahead of today would make it met, so it gets no deadline
reminder (a catch-up deadline still counts).

**A rolling requirement's notice key is the last day it was met** (owner
decision 2026-11-23). Each run records, in ``rolling_requirement_last_met``,
the department's date for every member it finds meeting a rolling
requirement. A short one is keyed ``id|met:<that date>``: every day of one
lapse shares the key, so the member is told once, and a lapse after a recovery
has a later date, so they are told again, once. A member with no recorded date
keeps the bare-id key used from 2026-11-21, so nobody already told is told
again by the upgrade.

**The date is recorded even when both settings are off** (2026-12-09). The
monthly training emails count a rolling lapse from the day after it, so every
department with a compliance configuration is graded daily for it and only
then does the task stop for want of anything to send.
"""

from __future__ import annotations

import html
from dataclasses import dataclass
from datetime import date
from typing import Any, Iterable, Optional, Sequence

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.models.compliance_config import ComplianceConfig
from app.models.notification import NotificationChannel, NotificationLog
from app.models.training import (
    RollingRequirementLastMet,
    TrainingRequirement,
    TrainingStatus,
)
from app.models.user import Organization, User
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.email_theme import ACCENT_AMBER, ACCENT_RED, action, fact, facts
from app.services.training_compliance import (
    CATCH_UP_STATUS,
    UNGRADED_STATUSES,
    MemberCompliance,
    RequirementEvaluation,
    grade_org_members,
)
from app.services.training_waiver_service import get_rolling_period_months
from app.utils.org_timezone import org_today

REMINDER_LOG_CATEGORY = "compliance_deadline_reminder"
NONCOMPLIANT_LOG_CATEGORY = "compliance_noncompliant_notice"
MY_TRAINING_PATH = "/training/my-training"
#: Logged in place of a notice the day's clearance warning already gave.
COVERED_SUBJECT = "Covered by today's clearance warning"

# A reminder further out than a year is not a reminder; a value outside this
# range in the stored JSON is ignored rather than trusted.
MAX_OFFSET_DAYS = 365

# Unmet statuses a deadline can still be ahead of.
_OPEN_STATUSES = frozenset({"not_started", "in_progress"})


def reminder_offsets(raw: Any) -> list[int]:
    """The configured day counts, cleaned.

    ``notify_days_before_deadline`` is free-form JSON (pitfall #19): anything
    that is not a whole number of days from 0 to a year is dropped rather than
    allowed to fail the department's run.
    """
    if not isinstance(raw, (list, tuple)):
        return []
    offsets = set()
    for value in raw:
        if isinstance(value, bool):
            continue
        try:
            days = int(value)
        except (TypeError, ValueError):
            continue
        if 0 <= days <= MAX_OFFSET_DAYS and days == value:
            offsets.add(days)
    return sorted(offsets)


def due_offset(deadline: date, today: date, offsets: Sequence[int]) -> Optional[int]:
    """The reminder whose window has begun, the most urgent first.

    The 14-day reminder is due from fourteen days before the deadline until
    the 7-day one takes over. ``None`` before the first window and after the
    deadline.
    """
    days_left = (deadline - today).days
    if days_left < 0:
        return None
    due = [offset for offset in offsets if days_left <= offset]
    return min(due) if due else None


def is_rolling(req: TrainingRequirement) -> bool:
    """Graded over a window ending on the grading day (``rolling_window``)."""
    return bool(get_rolling_period_months(req))


def requirement_deadline(
    req: TrainingRequirement, ev: RequirementEvaluation, today: date
) -> Optional[date]:
    """When an unmet requirement falls due for this member, if it still can."""
    if ev.status == TrainingStatus.COMPLETED.value:
        return None
    if ev.status == CATCH_UP_STATUS and ev.catch_up_deadline:
        return date.fromisoformat(ev.catch_up_deadline)
    if is_rolling(req):
        # Its window_end is the grading day, not a deadline (module docstring).
        return None
    if ev.status in _OPEN_STATUSES and ev.window_end:
        deadline = date.fromisoformat(ev.window_end)
        return deadline if deadline >= today else None
    return None


def _unmet_key(
    req: TrainingRequirement,
    ev: RequirementEvaluation,
    last_met_on: Optional[date] = None,
) -> str:
    # A rolling requirement has no period to key on: its window_end is the
    # grading day, which made a new key on every run. The last day it was met
    # stands in for the period: fixed for one lapse, later for the next.
    if is_rolling(req):
        if last_met_on is None:
            return str(req.id)
        return f"{req.id}|met:{last_met_on.isoformat()}"
    return f"{req.id}|{ev.window_end or ''}"


def _already_noticed(key: str, noticed: set[str]) -> bool:
    """Whether a notice already listed ``key``.

    A rolling requirement's key is its bare id; notices logged before
    2026-11-21 keyed it ``id|window_end``, so any such key for the same id
    counts too, or the first run after the upgrade would tell every member
    short of one again.
    """
    if key in noticed:
        return True
    return "|" not in key and any(k.split("|", 1)[0] == key for k in noticed)


def _progress(ev: RequirementEvaluation) -> str:
    if ev.progress_required is None or ev.progress_current is None:
        return ""
    current = f"{ev.progress_current:g}"
    required = f"{ev.progress_required:g}"
    return f"{current} of {required} {ev.progress_unit or ''}".strip()


def long_date(value: date) -> str:
    return f"{value:%B} {value.day}, {value.year}"


def _link(path: str) -> str:
    return f"{settings.FRONTEND_URL.rstrip('/')}{path}"


def _subject_safe(text: str) -> str:
    return " ".join((text or "").split())


@dataclass(frozen=True)
class _DueReminder:
    requirement: TrainingRequirement
    evaluation: RequirementEvaluation
    deadline: date
    offset: int


async def _load_config(db: AsyncSession, org_id: str) -> Optional[ComplianceConfig]:
    result = await db.execute(
        select(ComplianceConfig)
        .options(selectinload(ComplianceConfig.profiles))
        .where(ComplianceConfig.organization_id == org_id)
    )
    config: Optional[ComplianceConfig] = result.scalars().first()
    return config


async def _sent_logs(
    db: AsyncSession, org_id: str, member_ids: Iterable[str]
) -> dict[str, list[NotificationLog]]:
    ids = list(member_ids)
    if not ids:
        return {}
    result = await db.execute(
        select(NotificationLog).where(
            NotificationLog.organization_id == org_id,
            NotificationLog.channel == NotificationChannel.EMAIL,
            NotificationLog.category.in_(
                [REMINDER_LOG_CATEGORY, NONCOMPLIANT_LOG_CATEGORY]
            ),
            NotificationLog.recipient_id.in_(ids),
        )
    )
    by_member: dict[str, list[NotificationLog]] = {}
    for log in result.scalars().all():
        by_member.setdefault(str(log.recipient_id), []).append(log)
    return by_member


def _reminded(logs: Iterable[NotificationLog]) -> set[tuple[str, str, Any]]:
    told = set()
    for log in logs:
        meta = log.notification_metadata
        if log.category != REMINDER_LOG_CATEGORY or not isinstance(meta, dict):
            continue
        for item in meta.get("items") or []:
            if isinstance(item, dict):
                told.add(
                    (
                        str(item.get("requirement_id")),
                        str(item.get("deadline")),
                        item.get("offset_days"),
                    )
                )
    return told


def _noticed(logs: Iterable[NotificationLog]) -> set[str]:
    told: set[str] = set()
    for log in logs:
        meta = log.notification_metadata
        if log.category != NONCOMPLIANT_LOG_CATEGORY or not isinstance(meta, dict):
            continue
        told.update(str(k) for k in meta.get("unmet") or [])
    return told


async def record_rolling_met(
    db: AsyncSession,
    org_id: str,
    graded_members: Sequence[MemberCompliance],
    today: date,
) -> dict[tuple[str, str], date]:
    """Move each member's met date forward for the rolling requirements they
    meet today, and return every member's last met date by
    ``(user_id, requirement_id)``.

    Run for every graded member, not just those emailed: the date is a fact
    about the member, and a member who turns reminders back on is keyed from
    it. Idempotent: a second run on the same day writes the same date. The
    caller's commit is the one that keeps it, with the day's notices.
    """
    met_today = {
        (str(g.member.id), str(req.id))
        for g in graded_members
        for req, ev in g.evaluations
        if is_rolling(req) and ev.status == TrainingStatus.COMPLETED.value
    }
    rows = (
        (
            await db.execute(
                select(RollingRequirementLastMet).where(
                    RollingRequirementLastMet.organization_id == org_id
                )
            )
        )
        .scalars()
        .all()
    )
    by_key = {(str(r.user_id), str(r.requirement_id)): r for r in rows}
    for user_id, requirement_id in met_today:
        row = by_key.get((user_id, requirement_id))
        if row is None:
            row = RollingRequirementLastMet(
                organization_id=org_id,
                user_id=user_id,
                requirement_id=requirement_id,
                last_met_on=today,
            )
            db.add(row)
            by_key[(user_id, requirement_id)] = row
        elif row.last_met_on < today:
            row.last_met_on = today
    return {key: row.last_met_on for key, row in by_key.items()}


async def _send(
    db: AsyncSession,
    org: Organization,
    member: User,
    *,
    subject: str,
    title: str,
    body_html: str,
    text_body: str,
    chip: str,
    accent: str,
    template_type: str,
) -> bool:
    from app.services.email_service import EmailService, wrap_email_body

    html_body = wrap_email_body(org, title, body_html, header_color=accent, chip=chip)
    sent, _failed = await EmailService(organization=org).send_email(
        to_emails=[member.email],
        subject=_subject_safe(subject),
        html_body=html_body,
        text_body=text_body,
        db=db,
        template_type=template_type,
    )
    return bool(sent)


def _record(
    db: AsyncSession,
    org_id: str,
    member: User,
    *,
    category: str,
    subject: str,
    metadata: dict,
) -> None:
    db.add(
        NotificationLog(
            organization_id=org_id,
            recipient_id=str(member.id),
            recipient_email=member.email,
            channel=NotificationChannel.EMAIL,
            category=category,
            subject=_subject_safe(subject)[:500],
            action_url=MY_TRAINING_PATH,
            delivered=True,
            notification_metadata=dict(metadata),
        )
    )


def _requirement_rows(items: Sequence[tuple[str, str]]) -> str:
    return facts(
        [[fact(html.escape(name), html.escape(detail))] for name, detail in items]
    )


async def _remind(
    db: AsyncSession,
    org: Organization,
    member: User,
    due: list[_DueReminder],
    today: date,
) -> bool:
    soonest = min(r.deadline for r in due)
    days_left = (soonest - today).days
    when = {0: "today", 1: "tomorrow"}.get(days_left, f"in {days_left} days")
    subject = (
        f"Reminder: {due[0].requirement.name} is due {long_date(soonest)}"
        if len(due) == 1
        else f"Reminder: {len(due)} training requirements are due soon"
    )
    lead = (
        f"A training requirement you have not yet met is due {when}."
        if len(due) == 1
        else "These training requirements are not yet met and are due soon."
    )
    rows = []
    for r in sorted(due, key=lambda r: (r.deadline, r.requirement.name)):
        progress = _progress(r.evaluation)
        detail = f"Due {long_date(r.deadline)}" + (
            f" ({progress} so far)" if progress else ""
        )
        rows.append((r.requirement.name, detail))
    link = _link(MY_TRAINING_PATH)
    body = (
        f"<p>{html.escape(lead)}</p>"
        + _requirement_rows(rows)
        + action(html.escape(link), "Open my training")
    )
    text = (
        f"{lead}\n\n"
        + "\n".join(f"- {name}: {detail}" for name, detail in rows)
        + f"\n\nOpen my training: {link}\n"
    )
    if not await _send(
        db,
        org,
        member,
        subject=subject,
        title="Training requirement due soon",
        body_html=body,
        text_body=text,
        chip="Training",
        accent=ACCENT_AMBER,
        template_type="compliance_deadline_reminder",
    ):
        return False
    _record_reminded(db, str(org.id), member, subject, due, today)
    return True


def _record_reminded(
    db: AsyncSession,
    org_id: str,
    member: User,
    subject: str,
    due: Sequence[_DueReminder],
    today: date,
) -> None:
    _record(
        db,
        org_id,
        member,
        category=REMINDER_LOG_CATEGORY,
        subject=subject,
        metadata={
            "org_date": today.isoformat(),
            "items": [
                {
                    "requirement_id": str(r.requirement.id),
                    "deadline": r.deadline.isoformat(),
                    "offset_days": r.offset,
                }
                for r in due
            ],
        },
    )


async def _notify_non_compliant(
    db: AsyncSession,
    org: Organization,
    graded: MemberCompliance,
    unmet: list[tuple[TrainingRequirement, RequirementEvaluation]],
    today: date,
    last_met: dict[tuple[str, str], date],
) -> bool:
    member = graded.member
    subject = "You are not currently meeting your training requirements"
    lead = (
        "Your department's training records show you are not currently "
        "meeting your training requirements. These are not yet met:"
    )
    rows = []
    for req, ev in sorted(unmet, key=lambda pair: pair[0].name):
        progress = _progress(ev)
        due = requirement_deadline(req, ev, today)
        parts = [p for p in (progress, f"due {long_date(due)}" if due else "") if p]
        rows.append((req.name, "; ".join(parts) or "Not yet met"))
    link = _link(MY_TRAINING_PATH)
    body = (
        f"<p>{html.escape(lead)}</p>"
        + _requirement_rows(rows)
        + action(html.escape(link), "Open my training")
    )
    text = (
        f"{lead}\n\n"
        + "\n".join(f"- {name}: {detail}" for name, detail in rows)
        + f"\n\nOpen my training: {link}\n"
    )
    if not await _send(
        db,
        org,
        member,
        subject=subject,
        title="Training requirements not met",
        body_html=body,
        text_body=text,
        chip="Training",
        accent=ACCENT_RED,
        template_type="compliance_noncompliant_notice",
    ):
        return False
    _record_noticed(
        db,
        str(org.id),
        member,
        subject,
        (
            _unmet_key(req, ev, last_met.get((str(member.id), str(req.id))))
            for req, ev in unmet
        ),
        today,
    )
    return True


def _record_noticed(
    db: AsyncSession,
    org_id: str,
    member: User,
    subject: str,
    keys: Iterable[str],
    today: date,
) -> None:
    _record(
        db,
        org_id,
        member,
        category=NONCOMPLIANT_LOG_CATEGORY,
        subject=subject,
        metadata={"org_date": today.isoformat(), "unmet": sorted(keys)},
    )


async def send_member_compliance_notices(db: AsyncSession, org: Organization) -> int:
    """One department's reminders and notices for today. Returns emails sent.

    Commits after each member who was sent something, so the sent-log keeps
    pace with the sends. A single commit at the end let one member's failure
    roll back every earlier member's sent-log row through the scheduler's
    per-org guard, and those members were emailed again on the next run
    (Pitfall #36: send, then stamp and commit, is at-least-once; this keeps
    the repeat to the one member whose send was in flight).
    """
    org_id = str(org.id)
    config = await _load_config(db, org_id)
    if config is None:
        return 0
    offsets = reminder_offsets(config.notify_days_before_deadline)
    notify_non_compliant = bool(config.notify_non_compliant_members)

    today = org_today(org)
    graded_members = await grade_org_members(db, org_id, today, config)
    if not graded_members:
        return 0
    # Recorded before the department's own notice settings are consulted: the
    # monthly training emails date a rolling lapse from it, whether or not
    # the department sends these notices.
    last_met = await record_rolling_met(db, org_id, graded_members, today)
    if not offsets and not notify_non_compliant:
        await db.commit()
        return 0
    required_kinds = department_required_kinds(org)
    recipients = [
        g
        for g in graded_members
        if g.member.email
        and member_receives_email(
            g.member.notification_preferences,
            EmailKind.TRAINING_REMINDERS,
            required_kinds,
        )
    ]
    logs = await _sent_logs(db, org_id, (str(g.member.id) for g in recipients))

    # Imported here: clearance_watch reads this module's deadline rule.
    from app.services.clearance_lapses import requirement_cause
    from app.services.clearance_watch import WarnedToday

    warned = await WarnedToday.load(db, org)
    sent = 0
    for graded in recipients:
        member_logs = logs.get(str(graded.member.id), [])
        if offsets:
            reminded = _reminded(member_logs)
            due: list[_DueReminder] = []
            for req, ev in graded.evaluations:
                deadline = requirement_deadline(req, ev, today)
                if deadline is None:
                    continue
                offset = due_offset(deadline, today, offsets)
                if offset is None:
                    continue
                if (str(req.id), deadline.isoformat(), offset) in reminded:
                    continue
                due.append(_DueReminder(req, ev, deadline, offset))
            replaced = [
                r
                for r in due
                if (str(graded.member.id), requirement_cause(r.requirement.id))
                in warned.causes
            ]
            if replaced:
                _record_reminded(
                    db,
                    org_id,
                    graded.member,
                    COVERED_SUBJECT,
                    replaced,
                    today,
                )
                await db.commit()
                due = [r for r in due if r not in replaced]
            if due and await _remind(db, org, graded.member, due, today):
                sent += 1
                await db.commit()

        if notify_non_compliant and graded.standing == "non_compliant":
            # Catch-up and not-yet-held requirements count neither way
            # (tally_standing), so they are not listed as unmet either.
            unmet = [
                (req, ev)
                for req, ev in graded.evaluations
                if ev.status != TrainingStatus.COMPLETED.value
                and ev.status not in UNGRADED_STATUSES
            ]
            noticed = _noticed(member_logs)
            member_id = str(graded.member.id)
            new_keys: set[str] = set()
            covered_keys: set[str] = set()
            listed: list[tuple[TrainingRequirement, RequirementEvaluation]] = []
            for req, ev in unmet:
                key = _unmet_key(req, ev, last_met.get((member_id, str(req.id))))
                covered = (member_id, requirement_cause(req.id)) in warned.causes
                if not covered:
                    listed.append((req, ev))
                if not _already_noticed(key, noticed):
                    (covered_keys if covered else new_keys).add(key)
            if covered_keys:
                # Told today by the clearance warning, so not again tomorrow.
                _record_noticed(
                    db,
                    org_id,
                    graded.member,
                    COVERED_SUBJECT,
                    covered_keys,
                    today,
                )
                await db.commit()
            if new_keys and await _notify_non_compliant(
                db, org, graded, listed, today, last_met
            ):
                sent += 1
                await db.commit()

    await db.commit()
    if sent:
        logger.info("Compliance member notices: {} sent for org {}", sent, org_id)
    return sent
