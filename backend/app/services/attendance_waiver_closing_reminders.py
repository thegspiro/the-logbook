"""
Warn the deciders before a waiver request closes undecided.

Owner decision, 2026-12-15: a request nobody decides closes as a missed
session at the end of its last open day (``expires_at_for``, the one
definition the queue's "Closes undecided on…" also reads, pitfall #29). The
people a new request is sent to (``AttendanceWaiverService.recipients``) get
a friendly list two days before that day, and another on the day itself:
one email and one in-app notice per decider, listing every request of theirs
that closes then, rather than one per request.

Left out:

* a request waiting on the member to confirm a moved session
  (``reconfirm_requested_at``): nobody can decide it until they answer
  (``_refuse_while_reconfirming``), so warning the deciders would ask for
  something they cannot do;
* a request made inside the window it would be listed in: its deciders were
  just sent the request itself, so a warning hours later says nothing new.
  One made on its last open day is still escalated (below), under the stage
  ``escalation``, since the officers it is escalated to were not sent it.

Two more notices ride the same sweep, schedule and claims (owner decisions
of 2026-12-15):

* **The member is reminded** of a pending request waiting on them (an
  officer's open question, or a moved session to confirm), two days before its
  last open day and on the day: one notice per member and workflow, listing
  their requests. A question asked inside the window is not repeated; the
  member was just sent it.
* **The last day is escalated**: when a request's "today" warning goes out,
  the Chief (training) or the Chief and the President (business meetings) are
  told as well, unless the request is one of theirs or it already reaches
  them as a decider; also for a request made on its last day (owner decision
  2026-12-16), once it has been pending five minutes (``SETTLE``, owner
  decision 2026-12-20), so withdrawing and asking again restarts the wait
  rather than alerting them each time. ``escalate_settled`` sends those every
  minute, at any hour. Either may decide it, so the notice asks something
  they can do.

Driven hourly by ``scheduled_tasks.run_attendance_waiver_closing_reminders``,
and sends only from ``SEND_FROM_HOUR`` on the department's clock, so the list
arrives in the morning wherever the department is. Both workflows.
"""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple
from zoneinfo import ZoneInfo

from loguru import logger
from sqlalchemy import and_, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid
from app.models.attendance_waiver import (
    AttendanceWaiverClosingReminder,
    AttendanceWaiverRequest,
    AttendanceWaiverStatus,
    AttendanceWaiverWorkflow,
)
from app.models.event import Event
from app.models.notification import NotificationChannel, NotificationLog
from app.models.user import User
from app.services import attendance_waiver_service as engine
from app.services.attendance_waiver_email_service import (
    REQUEST_PATHS,
    SERIES_LISTING_MAX_CHARS,
)
from app.services.attendance_waiver_service import (
    EXPIRY_DAYS,
    MEETING_WORKFLOW,
    SPECS,
    AttendanceWaiverService,
    expires_at_for,
    member_answer_url,
    send_waiver_email,
)
from app.utils.org_timezone import local_date, resolve_scheduling_timezone

# The two warnings: two days before a request's last open day, and on it.
STAGE_TWO_DAYS = "two_days"
STAGE_TODAY = "today"
TWO_DAYS = 2

# The member's reminders, claimed in the same table under their own stages so
# a request can owe both its deciders' warning and its member's on one day.
STAGE_MEMBER_TWO_DAYS = "member_two_days"
STAGE_MEMBER_TODAY = "member_today"
MEMBER_STAGES = {STAGE_TWO_DAYS: STAGE_MEMBER_TWO_DAYS, STAGE_TODAY: STAGE_MEMBER_TODAY}

# The last day's escalation alone, for a request made on that day: its
# deciders were just sent it and get no list, but the Chief (and President)
# are still told (owner decision 2026-12-16).
STAGE_ESCALATION = "escalation"

# How long such a request stays pending before it is escalated (owner decision
# 2026-12-20). A member who withdraws and asks again files a new request, so
# each change restarts the wait and the officers hear about the one that
# stands, rather than once per change; one withdrawn inside it is never told.
SETTLE = timedelta(minutes=5)

# How close to closing a request may settle and still be left to
# ``escalate_settled``. It runs once a minute, so a request settling less than
# a tick before it closes would settle after the last tick that could tell
# anyone; two ticks leave room for one that starts late. Inside that margin it
# is told when filed, as one closing before it settles is.
SETTLE_MARGIN = timedelta(minutes=2)

# The hour, on the department's clock, from which a day's warnings go out:
# the morning, so the list reaches a decider at the start of their day and
# the closing day's list leaves most of that day to act on it.
SEND_FROM_HOUR = 8

# The in-app row's category: its own, so the bell can tell a warning about
# several requests from the prompt to decide one.
CLOSING_REMINDER_CATEGORY = "attendance_waiver_closing_reminder"
MEMBER_REMINDER_CATEGORY = "attendance_waiver_member_reminder"
ESCALATION_CATEGORY = "attendance_waiver_closing_escalation"

# Who the escalation says the reader is told as, by workflow.
ESCALATION_ROLE = {
    AttendanceWaiverWorkflow.TRAINING_SESSION: "Chief",
    AttendanceWaiverWorkflow.BUSINESS_MEETING: "Chief or President",
}


@dataclass
class _Due:
    request_id: str
    stage: str
    closing_day: date
    # None when the request closes at the end of its last day.
    closing_time: Optional[time]


@dataclass
class _Listing:
    """One decider's warning: the requests that close today, by the hour
    they close, and those that close on a later day, by day and hour. An hour
    of None is the end of the day."""

    decider: User
    today: Dict[Optional[time], List[AttendanceWaiverRequest]] = field(
        default_factory=lambda: defaultdict(list)
    )
    later: Dict[Tuple[date, Optional[time]], List[AttendanceWaiverRequest]] = field(
        default_factory=lambda: defaultdict(list)
    )


def closing_day(expires_at: datetime, tz: ZoneInfo) -> date:
    """The request's last open day on the department's calendar: the day
    whose end is ``expires_at`` (a local midnight, or the deadline itself
    when a later one keeps it open)."""
    return local_date(expires_at - timedelta(microseconds=1), tz)


def warning_day(expires_at: datetime, tz: ZoneInfo) -> date:
    """The day the last warning is due: the last open day, or the day before
    it when the request closes before that day's list can reach anyone.

    Lists go out from ``SEND_FROM_HOUR`` on the hourly sweep, so the first
    one of a day can run as late as an hour after that. A request closing by
    then (an overnight session ends early in the morning, and its request
    closes at that hour seven days later) is warned about the day before, so
    the last warning still arrives while it can be decided.
    """
    # On the department's wall clock, not the UTC instant: a day that gains
    # or loses an hour to daylight saving would move a subtraction across it.
    last_day = closing_day(expires_at, tz)
    at = closing_time(expires_at, tz)
    if at is not None and at <= time(SEND_FROM_HOUR + 1):
        return last_day - timedelta(days=1)
    return last_day


def closing_time(expires_at: datetime, tz: ZoneInfo) -> Optional[time]:
    """The hour a request closes on its last day, or None for the end of it.

    Usually a local midnight. A session running over several days closes
    seven days after it ends, at that hour (``expires_at_for``), and a notice
    saying "the end of" that day would send a decider to it after it had
    closed.
    """
    local = expires_at.astimezone(tz)
    if local.time() == time(0):
        return None
    return local.time().replace(second=0, microsecond=0)


def settled(submitted_at: datetime, expires: datetime, now: datetime) -> bool:
    """Whether a request made on or after its warning day is due its
    escalation: once it has been pending for ``SETTLE``, or at once when it
    closes before then or within ``SETTLE_MARGIN`` after, since waiting would
    tell the officers after nothing can be done about it."""
    settles = engine._utc(submitted_at) + SETTLE
    return now >= settles or expires <= settles + SETTLE_MARGIN


def stage_for(today: date, last_day: date, submitted_on: date) -> Optional[str]:
    """Which warning, if any, a pending request is owed today.

    "today" on its last open day; "two_days" from two days before it until
    the day before, so a sweep missed on the first of those days still warns.
    Neither for a request made inside that window (see the module docstring).
    """
    if today == last_day:
        return STAGE_TODAY if submitted_on < last_day else None
    window_opens = last_day - timedelta(days=TWO_DAYS)
    if window_opens <= today < last_day:
        return STAGE_TWO_DAYS if submitted_on < window_opens else None
    return None


def _entry(request: AttendanceWaiverRequest, names: Dict[str, str]) -> str:
    member = names.get(str(request.user_id), "A member")
    day = engine._day_label(request.session_date)
    return f'{member}, "{request.event_title_snapshot}" on {day}'


def _weekday(day: date) -> str:
    return f"{day.strftime('%A')}, {engine._day_label(day)}"


def _clock(at: time) -> str:
    return at.strftime("%I:%M %p").lstrip("0")


def _when(day: Optional[date], at: Optional[time]) -> str:
    """'the end of today', '5:00 PM today', 'the end of Sunday, November
    29, 2026' or '5:00 PM on Sunday, November 29, 2026'."""
    if day is None:
        return "the end of today" if at is None else f"{_clock(at)} today"
    if at is None:
        return f"the end of {_weekday(day)}"
    return f"{_clock(at)} on {_weekday(day)}"


def _end_last(at: Optional[time]) -> Tuple[int, time]:
    return (1, time(0)) if at is None else (0, at)


def closing_notice(listing: _Listing, names: Dict[str, str]) -> Tuple[str, List[str]]:
    """The subject and sentences, shared by the email and the in-app row.

    Names, session titles and dates only, as the request email has: never a
    reason, a category or a note, which may be medical.
    """
    count = sum(len(v) for v in listing.today.values()) + sum(
        len(v) for v in listing.later.values()
    )
    if listing.today and not listing.later:
        subject = (
            "A waiver request closes today"
            if count == 1
            else "Waiver requests close today"
        )
    else:
        subject = (
            "A waiver request closes soon"
            if count == 1
            else "Waiver requests close soon"
        )
    sentences = [
        "A friendly reminder: "
        + (
            "this request to be excused is"
            if count == 1
            else "these requests to be excused are"
        )
        + " still waiting for a decision."
    ]
    groups = [
        (_when(None, at), listing.today[at])
        for at in sorted(listing.today, key=_end_last)
    ] + [
        (_when(day, at), listing.later[(day, at)])
        for day, at in sorted(listing.later, key=lambda k: (k[0], _end_last(k[1])))
    ]
    # The in-app row stores the list in a TEXT column, and a commit that
    # fails there loses every decider's notice with the claims already
    # taken. Past SERIES_LISTING_MAX_CHARS the rest is counted, not listed,
    # as a series notice does: the queue the notice links to shows them all.
    used = 0
    rest = 0
    for when, requests in groups:
        entries: List[str] = []
        for request in requests:
            entry = _entry(request, names)
            if rest or used + len(entry) + 2 > SERIES_LISTING_MAX_CHARS:
                rest += 1
                continue
            entries.append(entry)
            used += len(entry) + 2
        if entries:
            sentences.append(f"Closing at {when}: " + "; ".join(entries) + ".")
    if rest:
        sentences.append(f"And {rest} more, listed in the Logbook.")
    sentences.append(
        "A request nobody decides by then closes, and its session counts as "
        "missed. Each is approved or denied on its own in the Logbook."
    )
    return subject, sentences


def escalation_notice(
    listing: _Listing, names: Dict[str, str], role: str
) -> Tuple[str, List[str]]:
    """The last-day escalation: the deciders' list, told to an officer the
    request does not reach. The same names, titles and dates, never a reason."""
    subject, sentences = closing_notice(listing, names)
    count = sum(len(v) for v in listing.today.values()) + sum(
        len(v) for v in listing.later.values()
    )
    one = count == 1
    subject = (
        ("A waiver request closes " if one else "Waiver requests close ")
        + ("today" if listing.today and not listing.later else "soon")
        + " undecided"
    )
    sentences[0] = (
        "Nobody has decided "
        + (
            "this request to be excused, and it closes"
            if one
            else "these requests to be excused, and they close"
        )
        + f" soon. You are told as {role}, who may decide "
        + ("it." if one else "them.")
    )
    return subject, sentences


def member_notice(
    items: Sequence[Tuple[AttendanceWaiverRequest, Optional[date], Optional[time]]],
    session_word: str,
) -> Tuple[str, List[str]]:
    """The member's reminder: each request waiting on them, what it waits
    for and when it closes (``(request, closing day or None for today, hour
    or None for the end of the day)``). Never the question, which may be
    medical and stays behind sign-in."""
    one = len(items) == 1
    today_only = all(day is None for _, day, _ in items)
    subject = (
        "Your waiver request closes " if one else "Your waiver requests close "
    ) + ("today" if today_only else "soon")
    sentences = [
        "A friendly reminder: "
        + (
            "your request to be excused is"
            if one
            else "your requests to be excused are"
        )
        + " waiting on you."
    ]
    used = 0
    rest = 0
    for request, day, at in items:
        what = f'"{request.event_title_snapshot}" on {engine._day_label(request.session_date)}'
        when = _when(day, at)
        if request.reconfirm_requested_at is not None:
            line = (
                f"{what} moved: confirm you still need to be excused, or "
                f"withdraw the request, by {when}."
            )
        else:
            line = f"{what}: an officer asked you a question. Answer it by {when}."
        if rest or used + len(line) > SERIES_LISTING_MAX_CHARS:
            rest += 1
            continue
        sentences.append(line)
        used += len(line)
    if rest:
        sentences.append(f"And {rest} more, listed in the Logbook.")
    sentences.append(
        f"A request still waiting then closes, and its {session_word} counts as "
        "missed."
    )
    return subject, sentences


class AttendanceWaiverClosingReminders:
    """The sweep that warns deciders before requests close undecided."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def sweep(
        self,
        now: Optional[datetime] = None,
        organization_ids: Optional[Sequence[str]] = None,
    ) -> Dict[str, Any]:
        """Warn every decider owed a list today, in every department (or in
        ``organization_ids``, for a manual run of one).

        Idempotent (pitfall #36): each listed request claims its
        ``(request, stage, closing day)`` row, committed, before anything is sent, and the
        unique key refuses a second claim, so a second run, or a second
        worker, lists nothing again.

        Claim, commit, then send (at most once), the order the waiver emails
        already use: a crash between the two loses one warning and never
        repeats it. The queue still shows when each request closes.

        Each department and workflow is its own try: one failure is rolled
        back and logged, and the rest go on.
        """
        now = now or engine._now()
        results: Dict[str, Any] = {
            "orgs_processed": 0,
            "requests_listed": 0,
            "deciders_warned": 0,
            "officers_escalated": 0,
            "members_reminded": 0,
            "errors": [],
        }
        query = (
            select(AttendanceWaiverRequest.organization_id)
            .where(AttendanceWaiverRequest.status == AttendanceWaiverStatus.PENDING)
            .distinct()
        )
        if organization_ids is not None:
            query = query.where(
                AttendanceWaiverRequest.organization_id.in_(
                    [str(o) for o in organization_ids]
                )
            )
        # Plain values, read before the loop: a rollback expires ORM objects.
        org_ids = sorted(str(o) for o in (await self.db.execute(query)).scalars())
        for org_id in org_ids:
            try:
                tz = await resolve_scheduling_timezone(self.db, org_id)
                await self.db.commit()
            except Exception as exc:
                logger.error(
                    "Waiver closing reminders failed for org {}: {}", org_id, exc
                )
                results["errors"].append({"org_id": org_id, "error": str(exc)})
                await self.db.rollback()
                continue
            if now.astimezone(tz).hour < SEND_FROM_HOUR:
                continue
            results["orgs_processed"] += 1
            for workflow in SPECS:
                try:
                    listed, warned, escalated = await self._warn(
                        org_id, workflow, tz, now
                    )
                    results["requests_listed"] += listed
                    results["deciders_warned"] += warned
                    results["officers_escalated"] += escalated
                    results["members_reminded"] += await self._remind(
                        org_id, workflow, tz, now
                    )
                except Exception as exc:
                    logger.error(
                        "Waiver closing reminders failed for org {} ({}): {}",
                        org_id,
                        workflow.value,
                        exc,
                    )
                    results["errors"].append(
                        {
                            "org_id": org_id,
                            "workflow": workflow.value,
                            "error": str(exc),
                        }
                    )
                    await self.db.rollback()
        return results

    async def escalate_settled(
        self,
        now: Optional[datetime] = None,
        organization_ids: Optional[Sequence[str]] = None,
    ) -> Dict[str, Any]:
        """Escalate, at any hour, the requests made on or after their warning
        day that have stayed pending for ``SETTLE``; every minute, so each
        goes out within a minute of settling.

        Owner decision 2026-12-20. A request made earlier is left to the
        hourly sweep, which lists it to its deciders as well. The claim is
        the sweep's, so whichever runs first sends it and the other finds it
        claimed. Each department and workflow is its own try, as in ``sweep``.
        """
        now = now or engine._now()
        results: Dict[str, Any] = {
            "orgs_processed": 0,
            "officers_escalated": 0,
            "errors": [],
        }
        query = (
            select(AttendanceWaiverRequest.organization_id)
            .where(AttendanceWaiverRequest.status == AttendanceWaiverStatus.PENDING)
            .distinct()
        )
        if organization_ids is not None:
            query = query.where(
                AttendanceWaiverRequest.organization_id.in_(
                    [str(o) for o in organization_ids]
                )
            )
        # Plain values, read before the loop: a rollback expires ORM objects.
        org_ids = sorted(str(o) for o in (await self.db.execute(query)).scalars())
        for org_id in org_ids:
            results["orgs_processed"] += 1
            for workflow in SPECS:
                try:
                    tz = await resolve_scheduling_timezone(self.db, org_id)
                    _, _, escalated = await self._warn(
                        org_id, workflow, tz, now, escalation_only=True
                    )
                    results["officers_escalated"] += escalated
                except Exception as exc:
                    logger.error(
                        "Waiver escalation failed for org {} ({}): {}",
                        org_id,
                        workflow.value,
                        exc,
                    )
                    results["errors"].append(
                        {
                            "org_id": org_id,
                            "workflow": workflow.value,
                            "error": str(exc),
                        }
                    )
                    await self.db.rollback()
        return results

    async def escalate_new(
        self,
        organization_id: str,
        workflow: AttendanceWaiverWorkflow,
        request_ids: Sequence[str],
        now: Optional[datetime] = None,
    ) -> int:
        """Escalate requests just filed that close before they would settle
        (``settled``), at any hour; the number of officers told.

        Owner decisions 2026-12-16 and 2026-12-20: such a request would close
        before ``escalate_settled`` reached it, so filing sends it. Any other
        request made on or after its warning day is left to that task, and one
        made earlier to the sweep. The ``escalation`` claim is the same one, so
        whichever runs first sends it and the other finds it claimed.
        """
        org_id = str(organization_id)
        tz = await resolve_scheduling_timezone(self.db, org_id)
        _, _, escalated = await self._warn(
            org_id,
            workflow,
            tz,
            now or engine._now(),
            only={str(i) for i in request_ids},
            escalation_only=True,
        )
        return escalated

    async def _due(
        self,
        org_id: str,
        workflow: AttendanceWaiverWorkflow,
        tz: ZoneInfo,
        now: datetime,
    ) -> List[_Due]:
        """The department's pending requests owed a warning today and not yet
        given it, oldest session first.

        The date bound is the calendar half of ``expires_at_for``: a request's
        last open day is at least seven days after its session, so a session
        more than ``EXPIRY_DAYS`` days before today cannot be inside a window
        unless a later deadline keeps it open, which the per-row check below
        then decides. Sessions up to ``TWO_DAYS`` days later than that are
        read so the earlier warning is found.
        """
        today = local_date(now, tz)
        reminded = AttendanceWaiverClosingReminder
        rows = (
            await self.db.execute(
                select(
                    AttendanceWaiverRequest.id,
                    AttendanceWaiverRequest.event_id,
                    AttendanceWaiverRequest.session_date,
                    AttendanceWaiverRequest.submitted_at,
                )
                .where(
                    AttendanceWaiverRequest.organization_id == org_id,
                    AttendanceWaiverRequest.workflow == workflow,
                    AttendanceWaiverRequest.status == AttendanceWaiverStatus.PENDING,
                    AttendanceWaiverRequest.reconfirm_requested_at.is_(None),
                    AttendanceWaiverRequest.session_date
                    <= today - timedelta(days=EXPIRY_DAYS - TWO_DAYS),
                )
                .order_by(
                    AttendanceWaiverRequest.session_date, AttendanceWaiverRequest.id
                )
            )
        ).all()
        event_ids = sorted({str(r.event_id) for r in rows if r.event_id})
        events: Dict[str, Event] = {}
        if event_ids:
            found = await self.db.execute(
                select(Event).where(
                    Event.organization_id == org_id, Event.id.in_(event_ids)
                )
            )
            events = {str(e.id): e for e in found.scalars().all()}
        claimed = (
            {
                (str(c.request_id), c.stage, c.closes_on)
                for c in (
                    await self.db.execute(
                        select(
                            reminded.request_id, reminded.stage, reminded.closes_on
                        ).where(
                            reminded.organization_id == org_id,
                            reminded.request_id.in_([str(r.id) for r in rows]),
                        )
                    )
                ).all()
            }
            if rows
            else set()
        )
        due: List[_Due] = []
        for row in rows:
            expires = expires_at_for(
                row.session_date,
                tz,
                events.get(str(row.event_id)) if row.event_id else None,
            )
            if now >= expires:
                # The expiry sweep closes it within the hour.
                continue
            last_day = closing_day(expires, tz)
            warn_on = warning_day(expires, tz)
            submitted_on = local_date(row.submitted_at, tz)
            stage = stage_for(today, warn_on, submitted_on)
            # Made on or after its warning day, so its deciders were just sent
            # it and get no list, but the escalation is still owed. "After"
            # covers a request closing early in the morning, whose warning day
            # is the day before it was made.
            if stage is None and warn_on <= submitted_on and warn_on <= today:
                if not settled(row.submitted_at, expires, now):
                    continue
                stage = STAGE_ESCALATION
            if stage is None or (str(row.id), stage, last_day) in claimed:
                continue
            due.append(_Due(str(row.id), stage, last_day, closing_time(expires, tz)))
        return due

    async def _claim(self, org_id: str, item: _Due) -> Optional[str]:
        """Claim one request's warning and commit; its claim id, or None when
        another run claimed it first (that one lists it)."""
        claim_id = generate_uuid()
        self.db.add(
            AttendanceWaiverClosingReminder(
                id=claim_id,
                organization_id=org_id,
                request_id=item.request_id,
                stage=item.stage,
                closes_on=item.closing_day,
            )
        )
        try:
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            return None
        return claim_id

    async def _warn(
        self,
        org_id: str,
        workflow: AttendanceWaiverWorkflow,
        tz: ZoneInfo,
        now: datetime,
        only: Optional[Set[str]] = None,
        escalation_only: bool = False,
    ) -> Tuple[int, int, int]:
        """Claim the workflow's due requests, then send each decider their
        list, and on a request's last day each officer it is escalated to
        theirs. Returns (requests listed, deciders warned, officers told).

        ``escalation_only`` limits it to the escalations of requests made on
        or after their warning day, for ``escalate_settled`` and
        ``escalate_new``: no decider list goes out from those, and ``only``
        narrows it to the requests just filed.
        """
        due = await self._due(org_id, workflow, tz, now)
        if escalation_only:
            due = [d for d in due if d.stage == STAGE_ESCALATION]
        if only is not None:
            due = [d for d in due if d.request_id in only]
        # End the read-only transaction before claiming.
        await self.db.commit()
        if not due:
            return 0, 0, 0
        claims: List[Tuple[str, _Due]] = []
        for item in due:
            claim_id = await self._claim(org_id, item)
            if claim_id is not None:
                claims.append((claim_id, item))
        if not claims:
            return 0, 0, 0

        service = AttendanceWaiverService(self.db, workflow)
        policy = await service.get_policy(org_id)
        told, officers = await service.closing_escalation(org_id, policy)
        officer_users = (
            {
                str(u.id): u
                for u in (
                    await self.db.execute(
                        select(User).where(
                            User.organization_id == org_id, User.id.in_(sorted(told))
                        )
                    )
                )
                .scalars()
                .all()
            }
            if told
            else {}
        )
        by_id = {
            str(r.id): r
            for r in (
                await self.db.execute(
                    select(AttendanceWaiverRequest).where(
                        AttendanceWaiverRequest.organization_id == org_id,
                        AttendanceWaiverRequest.id.in_(
                            [item.request_id for _, item in claims]
                        ),
                    )
                )
            )
            .scalars()
            .all()
        }
        today = local_date(now, tz)
        listings: Dict[str, _Listing] = {}
        escalations: Dict[str, _Listing] = {}

        def add(listing: _Listing, item: _Due, request: AttendanceWaiverRequest):
            # By the day it closes, not by the stage: a request closing early
            # tomorrow morning gets its last warning today.
            if item.closing_day == today:
                listing.today[item.closing_time].append(request)
            else:
                listing.later[(item.closing_day, item.closing_time)].append(request)

        for _, item in claims:
            request = by_id.get(item.request_id)
            if request is None or request.status != AttendanceWaiverStatus.PENDING:
                # Decided between the read and the claim.
                continue
            member_id = str(request.user_id)
            routed = await service.recipients(org_id, request, policy)
            # Made today (STAGE_ESCALATION): its deciders were just sent the
            # request, so only the escalation below goes out.
            listed = routed if item.stage != STAGE_ESCALATION else []
            for decider in listed:
                if str(decider.id) == member_id or not decider.is_active:
                    continue
                add(
                    listings.setdefault(str(decider.id), _Listing(decider)),
                    item,
                    request,
                )
            if item.stage == STAGE_TWO_DAYS or member_id in officers:
                continue
            # The last day: the officers it is escalated to, but never twice
            # to one who already has it as a decider.
            reached = {str(d.id) for d in routed} | {member_id}
            # A sweep has no viewer, so the audience rule does not narrow the
            # officers: a session restricted after the request was filed is
            # escalated only to the officers in its audience.
            escalated_to = await service.within_audience(
                org_id, request, told - reached
            )
            for officer_id in sorted(escalated_to):
                officer = officer_users.get(officer_id)
                if officer is None or not officer.is_active:
                    continue
                add(
                    escalations.setdefault(officer_id, _Listing(officer)), item, request
                )
        names = {
            str(u.id): u.display_name
            for u in (
                await self.db.execute(
                    select(User).where(
                        User.organization_id == org_id,
                        User.id.in_(sorted({str(r.user_id) for r in by_id.values()})),
                    )
                )
            )
            .scalars()
            .all()
        }
        path = REQUEST_PATHS[workflow]
        spec = SPECS[workflow]
        notices = [
            (
                listing.decider,
                CLOSING_REMINDER_CATEGORY,
                *closing_notice(listing, names),
            )
            for listing in listings.values()
        ] + [
            (
                listing.decider,
                ESCALATION_CATEGORY,
                *escalation_notice(listing, names, ESCALATION_ROLE[workflow]),
            )
            for listing in escalations.values()
        ]
        for decider, category, subject, sentences in notices:
            self.db.add(
                NotificationLog(
                    id=generate_uuid(),
                    organization_id=org_id,
                    recipient_id=str(decider.id),
                    channel=NotificationChannel.IN_APP,
                    category=category,
                    subject=subject,
                    message=" ".join(sentences),
                    action_url=path,
                    delivered=True,
                )
            )
        await self.db.commit()
        for decider, _, subject, sentences in notices:
            try:
                await send_waiver_email(
                    self.db,
                    org_id,
                    [decider],
                    spec.decider_email_kind,
                    subject,
                    sentences,
                    path,
                    "Review Requests",
                    heading="Waiver Requests",
                )
            except Exception:
                # The in-app row is there; the claim stays, so the email is
                # not retried (at most once).
                logger.exception(
                    "Failed to email a waiver closing reminder to decider {}",
                    decider.id,
                )
        await self.db.execute(
            update(AttendanceWaiverClosingReminder)
            .where(
                and_(
                    AttendanceWaiverClosingReminder.organization_id == org_id,
                    AttendanceWaiverClosingReminder.id.in_(
                        [claim_id for claim_id, _ in claims]
                    ),
                )
            )
            .values(sent_at=now)
        )
        await self.db.commit()
        return len(claims), len(listings), len(escalations)

    async def _member_due(
        self,
        org_id: str,
        workflow: AttendanceWaiverWorkflow,
        tz: ZoneInfo,
        now: datetime,
    ) -> List[_Due]:
        """The department's pending requests waiting on their member and owed
        a reminder today, not yet given it.

        Closing is read as the expiry sweep reads it, the moved-session grace
        included (``expires_at_for``). The window is counted from when the
        member was asked, not from the submission: a question asked inside
        it was just sent to them. No session-date bound, unlike the
        deciders': a moved session keeps its request open for
        ``EXPIRY_DAYS`` after the member was asked, whatever the date.
        """
        today = local_date(now, tz)
        reminded = AttendanceWaiverClosingReminder
        rows = (
            await self.db.execute(
                select(
                    AttendanceWaiverRequest.id,
                    AttendanceWaiverRequest.event_id,
                    AttendanceWaiverRequest.session_date,
                    AttendanceWaiverRequest.info_requested_at,
                    AttendanceWaiverRequest.reconfirm_requested_at,
                )
                .where(
                    AttendanceWaiverRequest.organization_id == org_id,
                    AttendanceWaiverRequest.workflow == workflow,
                    AttendanceWaiverRequest.status == AttendanceWaiverStatus.PENDING,
                    or_(
                        AttendanceWaiverRequest.info_requested_at.is_not(None),
                        AttendanceWaiverRequest.reconfirm_requested_at.is_not(None),
                    ),
                )
                .order_by(
                    AttendanceWaiverRequest.session_date, AttendanceWaiverRequest.id
                )
            )
        ).all()
        if not rows:
            return []
        event_ids = sorted({str(r.event_id) for r in rows if r.event_id})
        events: Dict[str, Event] = {}
        if event_ids:
            found = await self.db.execute(
                select(Event).where(
                    Event.organization_id == org_id, Event.id.in_(event_ids)
                )
            )
            events = {str(e.id): e for e in found.scalars().all()}
        claimed = {
            (str(c.request_id), c.stage, c.closes_on)
            for c in (
                await self.db.execute(
                    select(
                        reminded.request_id, reminded.stage, reminded.closes_on
                    ).where(
                        reminded.organization_id == org_id,
                        reminded.request_id.in_([str(r.id) for r in rows]),
                        reminded.stage.in_(list(MEMBER_STAGES.values())),
                    )
                )
            ).all()
        }
        due: List[_Due] = []
        for row in rows:
            expires = expires_at_for(
                row.session_date,
                tz,
                events.get(str(row.event_id)) if row.event_id else None,
                row.reconfirm_requested_at,
            )
            if now >= expires:
                continue
            asked = max(
                engine._utc(at)
                for at in (row.info_requested_at, row.reconfirm_requested_at)
                if at is not None
            )
            stage = stage_for(today, warning_day(expires, tz), local_date(asked, tz))
            if stage is None:
                continue
            stage = MEMBER_STAGES[stage]
            last_day = closing_day(expires, tz)
            if (str(row.id), stage, last_day) in claimed:
                continue
            due.append(_Due(str(row.id), stage, last_day, closing_time(expires, tz)))
        return due

    async def _remind(
        self,
        org_id: str,
        workflow: AttendanceWaiverWorkflow,
        tz: ZoneInfo,
        now: datetime,
    ) -> int:
        """Claim the workflow's requests waiting on their members, then send
        each member one notice listing theirs. Returns the members told.

        Claim, commit, then send, as the deciders' warning does (at most
        once). Sent under the member's record-changes email kind, the one the
        question and the moved-session notices use: unanswered, the request
        closes and the session counts as missed (pitfall #18)."""
        due = await self._member_due(org_id, workflow, tz, now)
        await self.db.commit()
        if not due:
            return 0
        claims: List[Tuple[str, _Due]] = []
        for item in due:
            claim_id = await self._claim(org_id, item)
            if claim_id is not None:
                claims.append((claim_id, item))
        if not claims:
            return 0

        by_id = {
            str(r.id): r
            for r in (
                await self.db.execute(
                    select(AttendanceWaiverRequest).where(
                        AttendanceWaiverRequest.organization_id == org_id,
                        AttendanceWaiverRequest.id.in_(
                            [item.request_id for _, item in claims]
                        ),
                    )
                )
            )
            .scalars()
            .all()
        }
        today = local_date(now, tz)
        per_member: Dict[
            str,
            List[Tuple[AttendanceWaiverRequest, Optional[date], Optional[time]]],
        ] = defaultdict(list)
        for _, item in claims:
            request = by_id.get(item.request_id)
            if (
                request is None
                or request.status != AttendanceWaiverStatus.PENDING
                or (
                    request.info_requested_at is None
                    and request.reconfirm_requested_at is None
                )
            ):
                # Decided or answered between the read and the claim.
                continue
            per_member[str(request.user_id)].append(
                (
                    request,
                    None if item.closing_day == today else item.closing_day,
                    item.closing_time,
                )
            )
        members = (
            {
                str(u.id): u
                for u in (
                    await self.db.execute(
                        select(User).where(
                            User.organization_id == org_id,
                            User.id.in_(sorted(per_member)),
                        )
                    )
                )
                .scalars()
                .all()
            }
            if per_member
            else {}
        )
        spec = SPECS[workflow]
        session_word = "meeting" if workflow == MEETING_WORKFLOW else "session"
        notices = []
        for member_id, items in per_member.items():
            member = members.get(member_id)
            if member is None or not member.is_active:
                continue
            items.sort(key=lambda i: (i[1] or today, _end_last(i[2])))
            subject, sentences = member_notice(items, session_word)
            # Where they answer or confirm: My Training for training, the
            # first meeting's page for meetings, which have no list.
            notices.append((member, subject, sentences, member_answer_url(items[0][0])))
        for member, subject, sentences, path in notices:
            self.db.add(
                NotificationLog(
                    id=generate_uuid(),
                    organization_id=org_id,
                    recipient_id=str(member.id),
                    channel=NotificationChannel.IN_APP,
                    category=MEMBER_REMINDER_CATEGORY,
                    subject=subject,
                    message=" ".join(sentences),
                    action_url=path,
                    delivered=True,
                )
            )
        await self.db.commit()
        for member, subject, sentences, path in notices:
            try:
                await send_waiver_email(
                    self.db,
                    org_id,
                    [member],
                    spec.member_record_email_kind,
                    subject,
                    sentences,
                    path,
                    (
                        "Open the Request"
                        if len(per_member[str(member.id)]) == 1
                        else "Open the Requests"
                    ),
                    heading="Waiver Request",
                )
            except Exception:
                logger.exception(
                    "Failed to email a waiver reminder to member {}", member.id
                )
        await self.db.execute(
            update(AttendanceWaiverClosingReminder)
            .where(
                and_(
                    AttendanceWaiverClosingReminder.organization_id == org_id,
                    AttendanceWaiverClosingReminder.id.in_(
                        [claim_id for claim_id, _ in claims]
                    ),
                )
            )
            .values(sent_at=now)
        )
        await self.db.commit()
        return len(notices)
