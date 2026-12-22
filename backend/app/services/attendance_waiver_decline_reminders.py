"""
Remind a member who declined a session that counts to ask to be excused.

Owner decisions, 2026-11-29 and 2026-11-30: a member whose RSVP says Not going
to a training session or business meeting that counts against them, and who
has not asked to be excused, is reminded 24 hours before the request deadline
the department chose; a member who declines later than that is reminded at
once. Decliners only: a member who never answered is not reminded. Once per
member per session and deadline: a session that moves, or a department that
changes when requests close, gives a new deadline and a fresh reminder (owner
decision MM7-10, 2026-12-16).

Who is owed one is the engine's eligibility answer (``_assess``), the same one
the event page's card and the RSVP form read (CLAUDE.md pitfall #29): the
session counts for the member, they have no request, they have waivers left,
they did not check in, the deadline has not passed, and no leave of absence
already covers the session (``on_leave``). This module only adds
the time window and the RSVP.

Driven every 15 minutes by ``scheduled_tasks.run_attendance_waiver_decline_
reminders``, so "at once" is within 15 minutes of the decline. Across every
department with a policy turned on, both workflows.
"""

from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Sequence, Tuple

from loguru import logger
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid
from app.models.attendance_waiver import AttendanceWaiverDeclineReminder
from app.models.event import Event, EventRSVP, RSVPStatus
from app.models.notification import NotificationChannel, NotificationLog
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User
from app.schemas.attendance_waiver import AttendanceWaiverPolicy
from app.services import attendance_waiver_service as engine
from app.services.attendance_waiver_service import (
    SPECS,
    AttendanceWaiverNotFound,
    AttendanceWaiverService,
    Eligibility,
    WorkflowSpec,
    send_waiver_email,
)
from app.utils.org_timezone import format_in_org_timezone

# How long before the deadline the reminder goes out (owner decision,
# 2026-11-30). A decline inside this window is reminded on the next sweep.
REMINDER_LEAD = timedelta(hours=24)

# The in-app row's category: its own, so the bell can tell a nudge to ask
# from a notice about a request that exists.
REMINDER_CATEGORY = "attendance_waiver_decline_reminder"

_DEADLINE_FORMAT = "%A, %B %d, %Y at %I:%M %p"


def _stored(moment: datetime) -> datetime:
    """``moment`` as the database keeps it: UTC, to the whole second.

    The deadline is part of the key a second sweep looks for, so both sides
    are cut to the precision a DATETIME column has rather than compared at
    whatever precision an event not yet re-read carries.
    """
    return engine._utc(moment).replace(microsecond=0)


def reminder_notice(
    spec: WorkflowSpec,
    event_title: Optional[str],
    eligibility: Eligibility,
    organization: Optional[Organization],
) -> Tuple[str, List[str]]:
    """The subject and sentences, shared by the email and the in-app row.

    Ids, the event's title and figures the engine computed only: never an
    RSVP note, which the member may have filled with medical detail.
    """
    noun = spec.session_noun
    title = event_title or spec.default_title
    closes = eligibility.deadline
    deadline = (
        format_in_org_timezone(closes, organization, _DEADLINE_FORMAT)
        if closes
        else None
    )
    day = (
        engine._day_label(eligibility.session_date) if eligibility.session_date else ""
    )
    subject = f'You declined "{title}" — ask to be excused'
    if closes:
        subject += f" by {format_in_org_timezone(closes, organization, '%a, %b %d')}"
    sentences = [
        f'You answered Not going to "{title}"{f" on {day}" if day else ""}. This '
        f"{noun} counts against you, and you have not asked to be excused "
        f"from it.",
    ]
    if deadline:
        sentences.append(
            f"Requests for this {noun} close {deadline}. After that it counts "
            f"as missed."
        )
    policy = eligibility.policy
    if policy.cap is not None and eligibility.cap_remaining is not None:
        sentences.append(
            f"You have used {eligibility.cap_used or 0} of {policy.cap} waivers "
            f"({eligibility.cap_remaining} left)."
        )
    sentences.append(
        f"If you can make it after all, update your RSVP instead. You will not "
        f"be reminded about this {noun} again unless its deadline changes."
    )
    return subject, sentences


class AttendanceWaiverDeclineReminders:
    """The sweep that sends the reminders."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def sweep(
        self,
        now: Optional[datetime] = None,
        organization_ids: Optional[Sequence[str]] = None,
    ) -> Dict[str, Any]:
        """Remind every member owed one, in every department (or in
        ``organization_ids``, for a manual run of one).

        Idempotent (pitfall #36): each reminder claims its
        ``(event, member, workflow, deadline)`` row, committed, before anything is sent,
        and the unique key refuses a second claim, so a second run, or a
        second worker, sends nothing.

        Claim, commit, then send (at most once), the order the waiver emails
        already use: a crash between the two loses one nudge and never repeats
        it. A reminder is a nuisance twice; once missed, the member still has
        the event page, which offers the request until the deadline.

        Each reminder is its own transaction and its own try: one member's
        failure is rolled back and logged, and the rest go on.
        """
        now = now or engine._now()
        results: Dict[str, Any] = {
            "orgs_processed": 0,
            "reminders_sent": 0,
            "errors": [],
        }
        query = select(Organization.id)
        if organization_ids is not None:
            query = query.where(Organization.id.in_([str(o) for o in organization_ids]))
        # Plain values, read before the loop: a rollback expires ORM objects.
        org_ids = sorted(str(o) for o in (await self.db.execute(query)).scalars())
        for org_id in org_ids:
            results["orgs_processed"] += 1
            for workflow, spec in SPECS.items():
                service = AttendanceWaiverService(self.db, workflow)
                try:
                    policy = await service.get_policy(org_id)
                    due = (
                        await self._candidates(org_id, spec, policy, now)
                        if policy.enabled
                        else []
                    )
                    # End the read-only transaction before claiming.
                    await self.db.commit()
                except Exception as exc:
                    logger.error(
                        "Decline reminders failed for org {} ({}): {}",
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
                    continue
                for event_id, user_id, title in due:
                    try:
                        if await self._remind(
                            service, org_id, event_id, user_id, title, now
                        ):
                            results["reminders_sent"] += 1
                    except Exception as exc:
                        logger.error(
                            "Decline reminder failed for event {} member {}: {}",
                            event_id,
                            user_id,
                            exc,
                        )
                        results["errors"].append(
                            {
                                "org_id": org_id,
                                "event_id": event_id,
                                "user_id": user_id,
                                "error": str(exc),
                            }
                        )
                        await self.db.rollback()
        return results

    async def _candidates(
        self,
        org_id: str,
        spec: WorkflowSpec,
        policy: AttendanceWaiverPolicy,
        now: datetime,
    ) -> List[Tuple[str, str, Optional[str]]]:
        """The (event, member, event title) rows whose window is open and who are still on
        Not going with no reminder yet for that deadline: a superset of who is owed one, which
        ``_remind`` narrows with the engine's answer.

        The window is ``deadline - 24h <= now < deadline``. The deadline is
        the event's start or its end plus an offset (``deadline_for``), so
        the bound is put on whichever column the policy measures from, and
        only sessions with a deadline in the next 24 hours are read.
        """
        offset = engine._DEADLINE_OFFSETS.get(policy.deadline)
        if offset is None:
            measured, shift = Event.start_datetime, timedelta(0)
        else:
            measured, shift = Event.end_datetime, offset
        rows = (
            await self.db.execute(
                select(
                    EventRSVP.event_id,
                    EventRSVP.user_id,
                    Event.title,
                    Event.start_datetime,
                    Event.end_datetime,
                )
                .join(Event, Event.id == EventRSVP.event_id)
                .join(User, User.id == EventRSVP.user_id)
                .where(
                    EventRSVP.organization_id == org_id,
                    Event.organization_id == org_id,
                    User.organization_id == org_id,
                    Event.event_type == spec.event_type,
                    Event.is_cancelled.is_(False),
                    Event.is_draft.isnot(True),
                    measured > now - shift,
                    measured <= now - shift + REMINDER_LEAD,
                    EventRSVP.status == RSVPStatus.NOT_GOING,
                    User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                    User.deleted_at.is_(None),
                )
                .order_by(measured, EventRSVP.event_id, EventRSVP.user_id)
            )
        ).all()
        if not rows:
            return []
        reminded = AttendanceWaiverDeclineReminder
        settled = {
            (str(event_id), str(user_id), _stored(deadline))
            for event_id, user_id, deadline in await self.db.execute(
                select(reminded.event_id, reminded.user_id, reminded.deadline_at).where(
                    reminded.organization_id == org_id,
                    reminded.workflow == spec.workflow,
                    reminded.event_id.in_({r.event_id for r in rows}),
                )
            )
        }
        return [
            (str(r.event_id), str(r.user_id), r.title)
            for r in rows
            if (
                str(r.event_id),
                str(r.user_id),
                _stored(
                    engine.deadline_from(
                        policy.deadline, r.start_datetime, r.end_datetime
                    )
                ),
            )
            not in settled
        ]

    async def _remind(
        self,
        service: AttendanceWaiverService,
        org_id: str,
        event_id: str,
        user_id: str,
        event_title: Optional[str],
        now: datetime,
    ) -> bool:
        """Remind one member about one session if they are still owed it.

        Ask the engine, claim the row and commit, write the in-app row and
        commit, send the email, then stamp ``sent_at``. Returns whether a
        reminder went out (in-app at least). The window is checked against
        the engine's own deadline, the one the card shows.
        """
        member = (
            await self.db.execute(
                select(User).where(User.id == user_id, User.organization_id == org_id)
            )
        ).scalar_one_or_none()
        if member is None:
            return False
        try:
            eligibility = await service.eligibility(org_id, member, event_id)
        except AttendanceWaiverNotFound:
            # Deleted or turned back into a draft since the candidates query.
            return False
        deadline = eligibility.deadline
        # Already on leave for the session: the member may still ask, but is
        # not nudged to (owner decision, 2026-11-30).
        if not eligibility.allowed or eligibility.on_leave or deadline is None:
            return False
        if not (deadline - REMINDER_LEAD <= now < deadline):
            return False
        organization = (
            await self.db.execute(select(Organization).where(Organization.id == org_id))
        ).scalar_one_or_none()
        subject, sentences = reminder_notice(
            service.spec, event_title, eligibility, organization
        )
        path = f"/events/{event_id}"

        claim_id = generate_uuid()
        self.db.add(
            AttendanceWaiverDeclineReminder(
                id=claim_id,
                organization_id=org_id,
                workflow=service.workflow,
                event_id=event_id,
                user_id=user_id,
                deadline_at=_stored(deadline),
            )
        )
        try:
            await self.db.commit()
        except IntegrityError:
            # Another run claimed it first: that one sends, this one does not.
            await self.db.rollback()
            return False

        self.db.add(
            NotificationLog(
                id=generate_uuid(),
                organization_id=org_id,
                recipient_id=user_id,
                channel=NotificationChannel.IN_APP,
                category=REMINDER_CATEGORY,
                subject=subject,
                message=" ".join(sentences),
                action_url=path,
                delivered=True,
            )
        )
        await self.db.commit()
        try:
            await send_waiver_email(
                self.db,
                org_id,
                [member],
                service.spec.decline_reminder_email_kind,
                subject,
                sentences,
                path,
                "Ask to Be Excused",
                heading="Waiver Reminder",
            )
        except Exception:
            # The in-app row is there; the claim stays, so the email is not
            # retried (at most once).
            logger.exception(
                "Failed to email a decline reminder for event {} member {}",
                event_id,
                user_id,
            )
        await self.db.execute(
            update(AttendanceWaiverDeclineReminder)
            .where(AttendanceWaiverDeclineReminder.id == claim_id)
            .values(sent_at=now)
        )
        await self.db.commit()
        return True


async def record_declined_without_asking(
    db: AsyncSession,
    organization_id: str,
    member: User,
    event_id: str,
    workflow,
) -> bool:
    """The member said Not going and chose not to ask to be excused, so they
    are not reminded to (owner decision 2026-12-05).

    Recorded as a reminder claim that sent nothing (``sent_at`` stays NULL),
    which is what the sweep already treats as "this member's reminder for
    this session is settled". Only while the member's own RSVP to an event
    in their department says Not going: a stale call after they changed
    their mind records nothing. Safe to repeat: the unique key makes a
    second call a no-op (CLAUDE.md pitfall #36). Returns whether a row was
    written. Commits.

    The answer is kept against the session's request deadline, like the
    reminder itself: a session that then moves is asked about again (MM7-10).

    Each workflow answers only for its own kind of event (EV2-45): a claim
    for a meeting recorded through the training route raises
    ``ValueError`` rather than settling the wrong reminder.
    """
    org_id = str(organization_id)
    spec = SPECS[workflow]
    declined = (
        await db.execute(
            select(Event.event_type, Event.start_datetime, Event.end_datetime)
            .join(EventRSVP, Event.id == EventRSVP.event_id)
            .where(
                EventRSVP.event_id == str(event_id),
                EventRSVP.user_id == str(member.id),
                EventRSVP.organization_id == org_id,
                Event.organization_id == org_id,
                EventRSVP.status == RSVPStatus.NOT_GOING,
            )
        )
    ).one_or_none()
    if declined is None:
        return False
    if declined.event_type != spec.event_type:
        raise ValueError(f"This answer is only for a {spec.session_noun}.")
    policy = await AttendanceWaiverService(db, workflow).get_policy(org_id)
    db.add(
        AttendanceWaiverDeclineReminder(
            id=generate_uuid(),
            organization_id=org_id,
            workflow=workflow,
            event_id=str(event_id),
            user_id=str(member.id),
            deadline_at=_stored(
                engine.deadline_from(
                    policy.deadline, declined.start_datetime, declined.end_datetime
                )
            ),
        )
    )
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        return False
    return True
