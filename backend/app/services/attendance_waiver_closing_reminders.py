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

Driven hourly by ``scheduled_tasks.run_attendance_waiver_closing_reminders``,
and sends only from ``SEND_FROM_HOUR`` on the department's clock, so the list
arrives in the morning wherever the department is. Both workflows.
"""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from typing import Any, Dict, List, Optional, Sequence, Tuple
from zoneinfo import ZoneInfo

from loguru import logger
from sqlalchemy import and_, select, update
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
    SPECS,
    AttendanceWaiverService,
    expires_at_for,
    send_waiver_email,
)
from app.utils.org_timezone import local_date, resolve_scheduling_timezone

# The two warnings: two days before a request's last open day, and on it.
STAGE_TWO_DAYS = "two_days"
STAGE_TODAY = "today"
TWO_DAYS = 2

# The hour, on the department's clock, from which a day's warnings go out:
# the morning, so the list reaches a decider at the start of their day and
# the closing day's list leaves most of that day to act on it.
SEND_FROM_HOUR = 8

# The in-app row's category: its own, so the bell can tell a warning about
# several requests from the prompt to decide one.
CLOSING_REMINDER_CATEGORY = "attendance_waiver_closing_reminder"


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
                    listed, warned = await self._warn(org_id, workflow, tz, now)
                    results["requests_listed"] += listed
                    results["deciders_warned"] += warned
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
            stage = stage_for(
                today, warning_day(expires, tz), local_date(row.submitted_at, tz)
            )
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
    ) -> Tuple[int, int]:
        """Claim the workflow's due requests, then send each decider their
        list. Returns (requests listed, deciders warned)."""
        due = await self._due(org_id, workflow, tz, now)
        # End the read-only transaction before claiming.
        await self.db.commit()
        if not due:
            return 0, 0
        claims: List[Tuple[str, _Due]] = []
        for item in due:
            claim_id = await self._claim(org_id, item)
            if claim_id is not None:
                claims.append((claim_id, item))
        if not claims:
            return 0, 0

        service = AttendanceWaiverService(self.db, workflow)
        policy = await service.get_policy(org_id)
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
        for _, item in claims:
            request = by_id.get(item.request_id)
            if request is None or request.status != AttendanceWaiverStatus.PENDING:
                # Decided between the read and the claim.
                continue
            for decider in await service.recipients(org_id, request, policy):
                if str(decider.id) == str(request.user_id) or not decider.is_active:
                    continue
                listing = listings.setdefault(str(decider.id), _Listing(decider))
                # By the day it closes, not by the stage: a request closing
                # early tomorrow morning gets its last warning today.
                if item.closing_day == today:
                    listing.today[item.closing_time].append(request)
                else:
                    listing.later[(item.closing_day, item.closing_time)].append(request)
        names = {
            str(u.id): u.display_name
            for u in (
                await self.db.execute(
                    select(User).where(
                        User.organization_id == org_id,
                        User.id.in_({str(r.user_id) for r in by_id.values()}),
                    )
                )
            )
            .scalars()
            .all()
        }
        path = REQUEST_PATHS[workflow]
        spec = SPECS[workflow]
        notices = [
            (listing.decider, *closing_notice(listing, names))
            for listing in listings.values()
        ]
        for decider, subject, sentences in notices:
            self.db.add(
                NotificationLog(
                    id=generate_uuid(),
                    organization_id=org_id,
                    recipient_id=str(decider.id),
                    channel=NotificationChannel.IN_APP,
                    category=CLOSING_REMINDER_CATEGORY,
                    subject=subject,
                    message=" ".join(sentences),
                    action_url=path,
                    delivered=True,
                )
            )
        await self.db.commit()
        for decider, subject, sentences in notices:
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
        return len(claims), len(notices)
