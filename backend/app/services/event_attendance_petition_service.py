"""
Event attendance petitions.

A member who was at an event but has no check-in (no signal, a dead phone, a
QR code nobody put up) asks to be recorded as present. The event's organizer or
alternate — or anyone holding ``events.manage`` — confirms the times and
approves it, or rejects it with a reason. Who is *asked* is narrower than who
may decide: see ``EventOrganizerService.attendance_request_recipients``.

Approval writes the same manager override the attendance screen writes (see
``EventService.override_rsvp_attendance``), so crediting stays on its one path:
the event's finalize turns the override into training records or admin hours.
It is therefore refused while attendance is finalized; reopening attendance is
the deliberate step that lets credited records change.
"""

import html as _html
from datetime import datetime, timedelta
from datetime import timezone as dt_timezone
from typing import Dict, Iterable, List, Optional, Set, Tuple, overload

from loguru import logger
from sqlalchemy import and_, case, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import user_has_permission
from app.core.config import settings
from app.core.utils import generate_uuid
from app.models.event import (
    AttendancePetitionStatus,
    Event,
    EventAttendancePetition,
    EventRSVP,
    RSVPStatus,
)
from app.models.notification import NotificationChannel, NotificationLog
from app.models.user import Organization, User
from app.schemas.event import (
    AttendancePetitionApprove,
    AttendancePetitionCreate,
    AttendancePetitionReject,
)
from app.services.attendance_correction import (
    CorrectionNeedsConfirmation,
    correction_warning,
)
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.event_audience_service import EventAudienceService
from app.services.event_organizer_service import (
    EVENT_MANAGER_PERMISSION,
    EventOrganizerService,
    can_manage_organizers,
    organizer_ids,
)
from app.services.event_service import (
    EventService,
    attendance_is_finalized,
    attendance_locked_error,
    mark_present,
)
from app.services.notifications_service import NotificationsService
from app.services.suspension_policy import is_suspended
from app.utils.org_timezone import format_in_org_timezone

# How long after an event ends a member may still ask. Long enough to cover a
# monthly compliance reconciliation, short enough that the organizer can still
# remember who was in the room. Owner decision, 2026-09-30.
PETITION_WINDOW_DAYS = 30

# How many times a member may withdraw a request for one event and ask again.
# Each new request notifies the organizer, so without a cap a request could be
# cycled to re-notify them indefinitely; at the cap the pending request is
# final and waits for an answer. Owner decision, 2026-10-09.
MAX_PETITION_WITHDRAWALS = 2

# In-app categories. Metadata carries petition_id so the reviewers' prompts can
# be archived once any one of them decides.
REVIEW_PROMPT_CATEGORY = "attendance_request"
MEMBER_UPDATE_CATEGORY = "attendance_request_update"


def pending_petition_criteria(organization_id: str, reviewer_id: str) -> tuple:
    """Pending requests in one department that ``reviewer_id`` could decide.

    Their own are left out — nobody decides their own. Shared by the reviewer
    list and the events hub's attention count, so the count is the length of
    the department-wide list it links to.
    """
    return (
        EventAttendancePetition.organization_id == organization_id,
        EventAttendancePetition.status == AttendancePetitionStatus.PENDING,
        EventAttendancePetition.user_id != reviewer_id,
    )


class PetitionNotFound(LookupError):
    """The event or petition does not exist in the caller's organization."""


@overload
def _utc(value: datetime) -> datetime:
    """A stored time read as UTC; a naive one is UTC by convention."""


@overload
def _utc(value: None) -> None:
    """No time in, no time out."""


def _utc(value: Optional[datetime]) -> Optional[datetime]:
    if value is None:
        return None
    return value.replace(tzinfo=dt_timezone.utc) if value.tzinfo is None else value


def effective_end(event: Event) -> datetime:
    """When the event ended: its recorded end if one was set, else scheduled."""
    ended: datetime = event.actual_end_time or event.end_datetime
    return _utc(ended)


def can_withdraw(petition: EventAttendancePetition) -> bool:
    """Whether the member may still take this request back."""
    return (
        petition.status == AttendancePetitionStatus.PENDING
        and (petition.withdrawal_count or 0) < MAX_PETITION_WITHDRAWALS
    )


def can_review(event: Event, reviewer: User) -> bool:
    """The organizer or alternate, or anyone the department trusts to correct
    attendance."""
    return can_manage_organizers(event, reviewer)


class EventAttendancePetitionService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------------------------------------------
    # Reads
    # ------------------------------------------------------------------

    async def get_event(
        self, event_id: str, organization_id: str, *, for_update: bool = False
    ) -> Event:
        query = select(Event).where(
            Event.id == str(event_id),
            Event.organization_id == str(organization_id),
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        event: Optional[Event] = (await self.db.execute(query)).scalar_one_or_none()
        if event is None:
            raise PetitionNotFound("Event not found")
        return event

    async def get_own(
        self, event_id: str, member: User
    ) -> Tuple[Optional[EventAttendancePetition], Optional[str]]:
        """The member's petition, and why they may not make one (None if they
        may). Both come from here so the screen never re-derives the rules."""
        organization_id = str(member.organization_id)
        event = await self.get_event(event_id, organization_id)
        result = await self.db.execute(
            select(EventAttendancePetition).where(
                EventAttendancePetition.event_id == str(event.id),
                EventAttendancePetition.user_id == str(member.id),
                EventAttendancePetition.organization_id == organization_id,
            )
        )
        petition = result.scalar_one_or_none()
        # A withdrawn request is kept only to carry its withdrawal count; to
        # the member it is gone, and they may ask again.
        if petition is not None and (
            petition.status != AttendancePetitionStatus.WITHDRAWN
        ):
            return petition, (
                "You have already requested attendance credit for this event"
            )
        return None, await self._ineligibility(event, member)

    async def _ineligibility(self, event: Event, member: User) -> Optional[str]:
        """Why *member* cannot ask about *event* right now, or None."""
        now = datetime.now(dt_timezone.utc)
        if event.is_draft or event.is_cancelled:
            return "This event is not open to attendance requests"
        # While self check-in still works, that is the way to be recorded —
        # an organizer should not be asked to vouch for a tap the member can
        # still make. The window is the backend's, not the scheduled end: a
        # "window" event accepts check-ins for a while after it.
        _, check_in_closes_at = EventService._get_check_in_window(event)
        if now < check_in_closes_at:
            return "Check-in for this event is still open. Check in instead."
        if now > effective_end(event) + timedelta(days=PETITION_WINDOW_DAYS):
            return (
                f"Attendance can only be requested within {PETITION_WINDOW_DAYS} "
                "days of an event"
            )
        rsvp = (
            await self.db.execute(
                select(EventRSVP).where(
                    EventRSVP.event_id == str(event.id),
                    EventRSVP.user_id == str(member.id),
                )
            )
        ).scalar_one_or_none()
        # An officer's back-filled check-in time counts as present even where
        # it never set checked_in (see the user_attended projection).
        if rsvp is not None and (
            rsvp.checked_in or rsvp.override_check_in_at is not None
        ):
            return "You are already recorded as present at this event"
        return None

    async def may_review(self, event: Event, reviewer: User) -> bool:
        """Whether *reviewer* may see *event*'s attendance requests.

        Anyone who may decide one of its pending requests, and a reviewer who
        has already decided one, so the card they acted on does not refuse
        them the moment they finish. Reported to the event page as
        ``can_review_attendance_requests``, so the page offers the card to
        exactly those the API serves.

        A suspended reviewer who may sign in holds none of it: not the
        organizer's or a fallback holder's routing, and not a request they
        decided before (app/services/suspension_policy.py).
        """
        if is_suspended(reviewer):
            return False
        if can_review(event, reviewer):
            return True
        rows = (
            await self.db.execute(
                select(
                    EventAttendancePetition.user_id,
                    EventAttendancePetition.status,
                    EventAttendancePetition.reviewed_by,
                ).where(
                    EventAttendancePetition.event_id == str(event.id),
                    EventAttendancePetition.organization_id
                    == str(event.organization_id),
                )
            )
        ).all()
        if any(str(reviewed_by) == str(reviewer.id) for _, _, reviewed_by in rows):
            return True
        organizers = EventOrganizerService(self.db)
        requesters = {
            str(user_id)
            for user_id, status, _ in rows
            if status == AttendancePetitionStatus.PENDING
        }
        for requester_id in requesters:
            if await organizers.may_decide_attendance_request(
                event, reviewer, requester_id
            ):
                return True
        return False

    async def list_for_event(
        self, event_id: str, reviewer: User
    ) -> List[EventAttendancePetition]:
        event = await self.get_event(event_id, reviewer.organization_id)
        if not await self.may_review(event, reviewer):
            raise PermissionError(
                "Only the event's organizer, its alternate, an event manager or "
                "the member a request was sent to can review attendance requests"
            )
        pending_first = case(
            (EventAttendancePetition.status == AttendancePetitionStatus.PENDING, 0),
            else_=1,
        )
        result = await self.db.execute(
            select(EventAttendancePetition)
            .where(
                EventAttendancePetition.event_id == str(event_id),
                EventAttendancePetition.organization_id
                == str(reviewer.organization_id),
                EventAttendancePetition.status != AttendancePetitionStatus.WITHDRAWN,
            )
            .order_by(pending_first, EventAttendancePetition.created_at)
        )
        return list(result.scalars().all())

    async def list_pending_for_reviewer(
        self, reviewer: User, *, include_all: bool = False
    ) -> List[Tuple[EventAttendancePetition, Event]]:
        """Pending requests the reviewer can act on, oldest first.

        By default, the requests routed to them: those on events they organize
        or are alternate for, and those a fallback step sent them because the
        event's organizers could not take it (``attendance_request_recipients``,
        the same rule that notified them). The Events page counts this list
        for its "waiting for you" banner, so a fallback holder's banner and
        list now match their notifications. ``include_all`` widens it to every
        event in the department and is for ``events.manage`` holders only, who
        may decide any of them. Their own requests are left out either way,
        since nobody decides their own.
        """
        if is_suspended(reviewer):
            # Suspended, they are routed nothing; their permissions are
            # already withheld, so include_all is refused below as well.
            if include_all:
                raise PermissionError(
                    "Only an event manager can list every department's attendance "
                    "requests"
                )
            return []
        if include_all and not user_has_permission(reviewer, EVENT_MANAGER_PERMISSION):
            raise PermissionError(
                "Only an event manager can list every department's attendance "
                "requests"
            )
        organization_id = str(reviewer.organization_id)
        query = (
            select(EventAttendancePetition, Event)
            .join(
                Event,
                and_(
                    Event.id == EventAttendancePetition.event_id,
                    Event.organization_id == organization_id,
                ),
            )
            .where(*pending_petition_criteria(organization_id, str(reviewer.id)))
            # created_at is stored to the second, so the id breaks ties and
            # keeps the order stable between loads.
            .order_by(EventAttendancePetition.created_at, EventAttendancePetition.id)
        )
        rows = [
            (petition, event)
            for petition, event in (await self.db.execute(query)).all()
        ]
        if include_all:
            return rows
        reviewer_id = str(reviewer.id)
        organizers = EventOrganizerService(self.db)
        # Routing depends on the event and on who is asking (the requester is
        # skipped at every step), so it is resolved once per pair.
        routed: Dict[Tuple[str, str], bool] = {}
        mine: List[Tuple[EventAttendancePetition, Event]] = []
        for petition, event in rows:
            if reviewer_id in organizer_ids(event):
                mine.append((petition, event))
                continue
            key = (str(event.id), str(petition.user_id))
            if key not in routed:
                recipients = await organizers.attendance_request_recipients(
                    event, exclude_user_id=str(petition.user_id)
                )
                routed[key] = any(str(u.id) == reviewer_id for u in recipients)
            if routed[key]:
                mine.append((petition, event))
        return mine

    async def display_names(
        self, user_ids: Iterable[Optional[str]], organization_id: str
    ) -> Dict[str, str]:
        """Names for the members on a set of petitions, org-scoped.

        Inactive members are still named: a petition from someone who has
        since left is still theirs.
        """
        ids = {str(uid) for uid in user_ids if uid}
        if not ids:
            return {}
        result = await self.db.execute(
            select(User).where(
                User.id.in_(ids), User.organization_id == str(organization_id)
            )
        )
        names: Dict[str, str] = {}
        for user in result.scalars().all():
            names[str(user.id)] = user.display_name or user.username
        return names

    # ------------------------------------------------------------------
    # Writes
    # ------------------------------------------------------------------

    async def submit(
        self, event_id: str, member: User, data: AttendancePetitionCreate
    ) -> EventAttendancePetition:
        organization_id = str(member.organization_id)
        event = await self.get_event(event_id, organization_id)
        now = datetime.now(dt_timezone.utc)

        if event.is_draft:
            raise PetitionNotFound("Event not found")
        for requested in (data.requested_check_in_at, data.requested_check_out_at):
            if requested is not None and _utc(requested) > now:
                raise ValueError("Requested times cannot be in the future")
        refusal = await self._ineligibility(event, member)
        if refusal:
            raise ValueError(refusal)

        # Locked so two submissions over a withdrawn request cannot both
        # reopen it; the second then finds it pending.
        previous = (
            await self.db.execute(
                select(EventAttendancePetition)
                .where(
                    EventAttendancePetition.event_id == str(event.id),
                    EventAttendancePetition.user_id == str(member.id),
                    EventAttendancePetition.organization_id == organization_id,
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if previous is not None:
            if previous.status != AttendancePetitionStatus.WITHDRAWN:
                raise ValueError(
                    "You have already requested attendance credit for this event"
                )
            # Asking again reuses the withdrawn row so its withdrawal_count
            # carries over; everything the member says is replaced.
            petition = previous
            petition.status = AttendancePetitionStatus.PENDING
            petition.reason = data.reason
            petition.requested_check_in_at = _utc(data.requested_check_in_at)
            petition.requested_check_out_at = _utc(data.requested_check_out_at)
            petition.reviewed_by = None
            petition.reviewed_at = None
            petition.review_note = None
            petition.created_at = now
        else:
            petition = EventAttendancePetition(
                id=generate_uuid(),
                organization_id=organization_id,
                event_id=str(event.id),
                user_id=str(member.id),
                status=AttendancePetitionStatus.PENDING,
                reason=data.reason,
                requested_check_in_at=_utc(data.requested_check_in_at),
                requested_check_out_at=_utc(data.requested_check_out_at),
            )
            self.db.add(petition)
        try:
            await self.db.commit()
        except IntegrityError:
            # The unique (event_id, user_id) index, reached by a double tap or
            # by asking a second time. One request per member per event.
            await self.db.rollback()
            raise ValueError(
                "You have already requested attendance credit for this event"
            )
        await self.db.refresh(petition)

        await self._notify_reviewers(event, petition, member)
        return petition

    async def approve(
        self,
        event_id: str,
        petition_id: str,
        reviewer: User,
        data: AttendancePetitionApprove,
    ) -> EventAttendancePetition:
        organization_id = str(reviewer.organization_id)
        # Locking the event serializes this against finalize, which reads
        # the RSVPs this writes; locking the petition serializes two
        # reviewers deciding the same request at once.
        event = await self.get_event(event_id, organization_id, for_update=True)
        petition = await self._locked_petition(event, petition_id)
        await self._assert_may_decide(event, petition, reviewer)

        if attendance_is_finalized(event):
            raise ValueError(attendance_locked_error("approving an attendance request"))

        check_in_at = _utc(data.check_in_at)
        check_out_at = _utc(data.check_out_at)
        now = datetime.now(dt_timezone.utc)
        if check_out_at > now:
            raise ValueError("Check-out time cannot be in the future")

        # A locking read: a check-in recorded while this request waited for the
        # event's row is newer than this transaction's snapshot, and missing it
        # would insert the member's RSVP a second time.
        rsvp = (
            await self.db.execute(
                select(EventRSVP)
                .where(
                    EventRSVP.event_id == str(event.id),
                    EventRSVP.user_id == str(petition.user_id),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        earlier = rsvp.status if rsvp is not None else None
        if rsvp is None:
            rsvp = EventRSVP(
                id=generate_uuid(),
                organization_id=organization_id,
                event_id=str(event.id),
                user_id=str(petition.user_id),
                status=RSVPStatus.GOING,
                guest_count=0,
                responded_at=now,
            )
            self.db.add(rsvp)

        if not data.confirm_outside_event:
            warning = await correction_warning(
                self.db, organization_id, event, rsvp, check_in_at, check_out_at
            )
            if warning:
                # Leaves no RSVP behind for a request nobody approved.
                await self.db.rollback()
                raise CorrectionNeedsConfirmation(warning)

        # The same fields EventService.override_rsvp_attendance writes, so
        # finalize credits this exactly as it credits an officer's Edit Times.
        rsvp.checked_in = True
        # They were there, whatever they answered beforehand.
        await mark_present(self.db, event, rsvp, earlier)
        if not rsvp.checked_in_at:
            rsvp.checked_in_at = check_in_at
        rsvp.override_check_in_at = check_in_at
        rsvp.override_check_out_at = check_out_at
        rsvp.override_duration_minutes = int(
            (check_out_at - check_in_at).total_seconds() / 60
        )
        rsvp.overridden_by = str(reviewer.id)
        rsvp.overridden_at = now
        rsvp.updated_at = now

        petition.status = AttendancePetitionStatus.APPROVED
        petition.reviewed_by = str(reviewer.id)
        petition.reviewed_at = now
        petition.review_note = (data.review_note or "").strip() or None

        await self.db.commit()
        await self.db.refresh(petition)

        await self._after_decision(event, petition, reviewer, check_in_at, check_out_at)
        return petition

    async def reject(
        self,
        event_id: str,
        petition_id: str,
        reviewer: User,
        data: AttendancePetitionReject,
    ) -> EventAttendancePetition:
        organization_id = str(reviewer.organization_id)
        event = await self.get_event(event_id, organization_id)
        petition = await self._locked_petition(event, petition_id)
        await self._assert_may_decide(event, petition, reviewer)

        petition.status = AttendancePetitionStatus.REJECTED
        petition.reviewed_by = str(reviewer.id)
        petition.reviewed_at = datetime.now(dt_timezone.utc)
        petition.review_note = data.review_note

        await self.db.commit()
        await self.db.refresh(petition)

        await self._after_decision(event, petition, reviewer, None, None)
        return petition

    async def withdraw(self, event_id: str, member: User) -> str:
        """Take back the member's own pending request; returns its id.

        Withdrawing is for a request made by mistake, so the member may ask
        again — but only MAX_PETITION_WITHDRAWALS times per event, since each
        new request notifies the organizer again. The row is marked rather than
        deleted so the count survives. A decided request cannot be withdrawn —
        the decision stands.
        """
        organization_id = str(member.organization_id)
        event = await self.get_event(event_id, organization_id)
        # Locked so a withdrawal cannot cross an approval: whichever takes the
        # row first wins, and the other sees the outcome.
        petition = (
            await self.db.execute(
                select(EventAttendancePetition)
                .where(
                    EventAttendancePetition.event_id == str(event.id),
                    EventAttendancePetition.user_id == str(member.id),
                    EventAttendancePetition.organization_id == organization_id,
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if petition is None or petition.status == AttendancePetitionStatus.WITHDRAWN:
            raise PetitionNotFound("Attendance request not found")
        if petition.status != AttendancePetitionStatus.PENDING:
            raise ValueError(
                "This attendance request has already been decided and can no "
                "longer be withdrawn"
            )
        if not can_withdraw(petition):
            raise ValueError(
                f"This request has already been withdrawn "
                f"{MAX_PETITION_WITHDRAWALS} times, so it now waits for the "
                "organizer's answer"
            )
        petition_id = str(petition.id)
        petition.status = AttendancePetitionStatus.WITHDRAWN
        petition.withdrawal_count = (petition.withdrawal_count or 0) + 1
        await self.db.commit()

        # Nothing is left to review, so the reviewers' prompts go.
        await NotificationsService(self.db).archive_related_notifications(
            organization_id, REVIEW_PROMPT_CATEGORY, "petition_id", petition_id
        )
        return petition_id

    async def _locked_petition(
        self, event: Event, petition_id: str
    ) -> EventAttendancePetition:
        result = await self.db.execute(
            select(EventAttendancePetition)
            .where(
                EventAttendancePetition.id == str(petition_id),
                EventAttendancePetition.event_id == str(event.id),
                EventAttendancePetition.organization_id == str(event.organization_id),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        petition: Optional[EventAttendancePetition] = result.scalar_one_or_none()
        if petition is None:
            raise PetitionNotFound("Attendance request not found")
        return petition

    async def _assert_may_decide(
        self, event: Event, petition: EventAttendancePetition, reviewer: User
    ) -> None:
        if not await EventOrganizerService(self.db).may_decide_attendance_request(
            event, reviewer, str(petition.user_id)
        ):
            raise PermissionError(
                "Only the event's organizer, its alternate, an event manager or "
                "the member a request was sent to can review attendance requests"
            )
        # The point of a petition is that someone else vouches for you.
        if str(petition.user_id) == str(reviewer.id):
            raise PermissionError("You cannot decide your own attendance request")
        if petition.status == AttendancePetitionStatus.WITHDRAWN:
            raise ValueError("This attendance request was withdrawn")
        if petition.status != AttendancePetitionStatus.PENDING:
            raise ValueError("This attendance request has already been decided")

    # ------------------------------------------------------------------
    # Notifications — in-app always, email per the member's preferences
    # (CLAUDE.md #18: email is the channel of record; no SMS for this).
    # ------------------------------------------------------------------

    async def _reviewers_to_notify(self, event: Event, member: User) -> List[User]:
        """The organizer and alternate; failing both, the department's fallback.

        Any holder of events.manage may decide, but prompting all of them for
        every request buries the organizer's own task under everyone else's
        inbox. The fallback chain covers an event whose organizers have left
        or are the member asking, where nobody would otherwise hear of it.
        """
        return await EventOrganizerService(self.db).attendance_request_recipients(
            event, exclude_user_id=str(member.id)
        )

    async def redirect_pending(
        self, event_ids: Iterable[str], organization_id: str
    ) -> int:
        """Re-address the open requests on *event_ids* after a transfer.

        Prompts held by somebody no longer asked are archived, and whoever the
        request now routes to is prompted, so a request raised before the
        handover does not sit with somebody who no longer runs the event.
        """
        ids = [str(e) for e in event_ids]
        if not ids:
            return 0
        organization_id = str(organization_id)
        pending = (
            await self.db.execute(
                select(
                    EventAttendancePetition.id,
                    EventAttendancePetition.event_id,
                    EventAttendancePetition.user_id,
                ).where(
                    EventAttendancePetition.event_id.in_(ids),
                    EventAttendancePetition.organization_id == organization_id,
                    EventAttendancePetition.status == AttendancePetitionStatus.PENDING,
                )
            )
        ).all()
        redirected = 0
        # Plain ids, and each request reloaded on its own turn: a failed
        # notice rolls the session back, which expires every loaded row, so
        # anything carried over from the previous turn could not be read.
        for petition_id, event_id, user_id in pending:
            petition = (
                await self.db.execute(
                    select(EventAttendancePetition)
                    .where(
                        EventAttendancePetition.id == petition_id,
                        EventAttendancePetition.organization_id == organization_id,
                        EventAttendancePetition.status
                        == AttendancePetitionStatus.PENDING,
                    )
                    .execution_options(populate_existing=True)
                )
            ).scalar_one_or_none()
            event = (
                await self.db.execute(
                    select(Event)
                    .where(
                        Event.id == event_id, Event.organization_id == organization_id
                    )
                    .execution_options(populate_existing=True)
                )
            ).scalar_one_or_none()
            member = (
                await self.db.execute(
                    select(User)
                    .where(User.id == user_id, User.organization_id == organization_id)
                    .execution_options(populate_existing=True)
                )
            ).scalar_one_or_none()
            if petition is None or event is None or member is None:
                continue
            recipients = await self._reviewers_to_notify(event, member)
            wanted = {str(u.id) for u in recipients}
            now = datetime.now(dt_timezone.utc).replace(microsecond=0)
            prompted = set()
            for prompt in await self._open_prompts(petition):
                if str(prompt.recipient_id) in wanted:
                    prompted.add(str(prompt.recipient_id))
                else:
                    # Same archival the decision path does: gone from the
                    # bell, kept in history.
                    prompt.expires_at = now
                    prompt.read = True
                    prompt.read_at = prompt.read_at or now
            await self.db.commit()
            # Only the reviewers who were not already asked: an organizer who
            # kept the role through the handover is not prompted twice.
            newcomers = [u for u in recipients if str(u.id) not in prompted]
            if newcomers:
                await self._notify_reviewers(event, petition, member, newcomers)
            redirected += 1
        return redirected

    async def _open_prompts(
        self, petition: EventAttendancePetition
    ) -> List[NotificationLog]:
        now = datetime.now(dt_timezone.utc)
        result = await self.db.execute(
            select(NotificationLog).where(
                NotificationLog.organization_id == str(petition.organization_id),
                NotificationLog.channel == NotificationChannel.IN_APP,
                NotificationLog.category == REVIEW_PROMPT_CATEGORY,
                or_(
                    NotificationLog.expires_at.is_(None),
                    NotificationLog.expires_at > now,
                ),
                NotificationLog.notification_metadata["petition_id"].as_string()
                == str(petition.id),
            )
        )
        return list(result.scalars().all())

    async def _organization(self, organization_id: str) -> Optional[Organization]:
        organization: Optional[Organization] = (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()
        return organization

    async def _notify_reviewers(
        self,
        event: Event,
        petition: EventAttendancePetition,
        member: User,
        recipients: Optional[List[User]] = None,
    ) -> None:
        try:
            if recipients is None:
                recipients = await self._reviewers_to_notify(event, member)
            if not recipients:
                return
            names = await self.display_names([member.id], event.organization_id)
            name = names.get(str(member.id), "A member")
            title = event.title or "an event"
            subject = f"Attendance request — {name}, {title}"
            # Approving is refused while attendance is finalized, and a request
            # may arrive after it was (they are accepted for 30 days). Saying
            # so here spares the reviewer finding out from a refused approve.
            if attendance_is_finalized(event):
                next_step = (
                    "Attendance for this event is finalized: reopen it on the "
                    "event page before approving. Declining works either way."
                )
                next_step_text = (
                    "Attendance for this event is finalized, so approving needs "
                    "it reopened first: reopen attendance on the event page, "
                    "then confirm the times and approve. Declining with a "
                    "reason works either way."
                )
                next_step_html = (
                    "<p>Attendance for this event is <strong>finalized</strong>, "
                    "so approving needs it reopened first: reopen attendance on "
                    "the event page, then confirm the times and approve. "
                    "Declining with a reason works either way.</p>"
                )
            else:
                next_step = "Review the request on the event page."
                next_step_text = (
                    "Confirm the times and approve the request, or reject it "
                    "with a reason."
                )
                next_step_html = f"<p>{next_step_text}</p>"
            message = f'{name} asked to be marked present at "{title}". {next_step}'
            action_url = f"/events/{event.id}"
            for recipient in recipients:
                self.db.add(
                    NotificationLog(
                        id=generate_uuid(),
                        organization_id=str(event.organization_id),
                        recipient_id=str(recipient.id),
                        channel=NotificationChannel.IN_APP,
                        category=REVIEW_PROMPT_CATEGORY,
                        subject=subject,
                        message=message,
                        action_url=action_url,
                        notification_metadata={
                            "event_id": str(event.id),
                            "petition_id": str(petition.id),
                        },
                        delivered=True,
                    )
                )
            await self.db.commit()

            org = await self._organization(event.organization_id)
            to_emails = [
                user.email
                for user in recipients
                if user.email
                and member_receives_email(
                    user.notification_preferences,
                    EmailKind.EVENT_DUTIES,
                    department_required_kinds(org),
                )
            ]
            if to_emails:
                reason_html = _html.escape(petition.reason)
                await self._send_email(
                    org,
                    to_emails,
                    subject,
                    "Attendance Request",
                    f"<p>{_html.escape(name)} asked to be marked present at "
                    f"<strong>{_html.escape(title)}</strong>, which they have "
                    f"no check-in for.</p>"
                    f'<p style="white-space:pre-line;"><strong>Their reason:'
                    f"</strong> {reason_html}</p>" + next_step_html,
                    f'{name} asked to be marked present at "{title}", which '
                    f"they have no check-in for.\n\nTheir reason: "
                    f"{petition.reason}\n\n{next_step_text}",
                    event,
                    "Review Request",
                    db=self.db,
                )
        except Exception:
            # The request is committed; a failed notice must not un-commit it
            # or turn the member's success into an error.
            logger.exception(
                "Failed to notify reviewers of attendance request {}", petition.id
            )
            await self._recover(petition)

    async def _after_decision(
        self,
        event: Event,
        petition: EventAttendancePetition,
        reviewer: User,
        check_in_at: Optional[datetime],
        check_out_at: Optional[datetime],
    ) -> None:
        # Every reviewer's prompt goes once any one of them has decided.
        await NotificationsService(self.db).archive_related_notifications(
            event.organization_id,
            REVIEW_PROMPT_CATEGORY,
            "petition_id",
            str(petition.id),
        )
        if event.is_restricted and not await EventAudienceService(
            self.db
        ).keep_audience(event, [petition.user_id]):
            # A member who has left a restricted meeting's audience since
            # asking is not told about it again; the decision still stands.
            return
        try:
            org = await self._organization(event.organization_id)
            names = await self.display_names(
                [reviewer.id, petition.user_id], event.organization_id
            )
            reviewer_name = names.get(str(reviewer.id), "The event organizer")
            title = event.title or "the event"
            note = petition.review_note or ""
            if petition.status == AttendancePetitionStatus.APPROVED:
                times = (
                    f"{format_in_org_timezone(check_in_at, org, '%I:%M %p')} to "
                    f"{format_in_org_timezone(check_out_at, org, '%I:%M %p')}"
                    if check_in_at and check_out_at
                    else ""
                )
                subject = f"Attendance request approved — {title}"
                message = (
                    f'{reviewer_name} approved your attendance at "{title}"'
                    + (f", from {times}" if times else "")
                    + "."
                )
                note_label = "Note"
            else:
                subject = f"Attendance request not approved — {title}"
                message = (
                    f"{reviewer_name} did not approve your attendance request "
                    f'for "{title}".'
                )
                note_label = "Reason"
            body = message + (f"\n\n{note_label}: {note}" if note else "")

            self.db.add(
                NotificationLog(
                    id=generate_uuid(),
                    organization_id=str(event.organization_id),
                    recipient_id=str(petition.user_id),
                    channel=NotificationChannel.IN_APP,
                    category=MEMBER_UPDATE_CATEGORY,
                    subject=subject,
                    message=body,
                    action_url=f"/events/{event.id}",
                    notification_metadata={
                        "event_id": str(event.id),
                        "petition_id": str(petition.id),
                    },
                    delivered=True,
                )
            )
            await self.db.commit()

            member = (
                await self.db.execute(
                    select(User).where(
                        User.id == str(petition.user_id),
                        User.organization_id == str(event.organization_id),
                    )
                )
            ).scalar_one_or_none()
            if (
                member is not None
                and member.email
                and member_receives_email(
                    member.notification_preferences,
                    EmailKind.EVENT_REMINDERS,
                    department_required_kinds(org),
                )
            ):
                note_html = (
                    f'<p style="white-space:pre-line;"><strong>{note_label}:'
                    f"</strong> {_html.escape(note)}</p>"
                    if note
                    else ""
                )
                await self._send_email(
                    org,
                    [member.email],
                    subject,
                    "Attendance Request",
                    f"<p>{_html.escape(message)}</p>{note_html}",
                    body,
                    event,
                    "View Event",
                    db=self.db,
                )
        except Exception:
            logger.exception(
                "Failed to notify member of attendance request {}", petition.id
            )
            await self._recover(petition)

    async def _recover(self, petition: EventAttendancePetition) -> None:
        """Reset the session after a failed notice, keeping *petition* usable.

        A rollback expires every loaded instance, and the endpoint still has
        to serialize the petition; reading an expired attribute in an async
        session raises rather than lazy-loading.
        """
        try:
            await self.db.rollback()
            await self.db.refresh(petition)
        except Exception:
            logger.exception("Failed to reload attendance request {}", petition.id)

    @staticmethod
    async def _send_email(
        org: Optional[Organization],
        to_emails: List[str],
        subject: str,
        heading: str,
        body_html: str,
        body_text: str,
        event: Event,
        button_label: str,
        *,
        db: AsyncSession,
    ) -> None:
        from app.services.email_service import EmailService, wrap_email_body

        url = f"{settings.FRONTEND_URL}/events/{event.id}"
        html_body = wrap_email_body(
            org,
            heading,
            body_html + f'<p style="text-align: center;">'
            f'<a href="{_html.escape(url)}" class="button" role="link">'
            f"{_html.escape(button_label)}</a></p>",
        )
        await EmailService(organization=org).send_email(
            to_emails=to_emails,
            subject=subject,
            html_body=html_body,
            text_body=f"{body_text}\n\n{button_label}: {url}",
            db=db,
            template_type="event_attendance_request",
        )


def reviewer_ids(petitions: Iterable[EventAttendancePetition]) -> Set[str]:
    ids: Set[str] = set()
    for petition in petitions:
        ids.add(str(petition.user_id))
        if petition.reviewed_by:
            ids.add(str(petition.reviewed_by))
    return ids
