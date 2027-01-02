"""Volunteer signup sheets on outreach events (owner decision, 2026-11-20).

A public request has always been able to open a role-based signup sheet. An
outreach event an officer creates directly, with no request behind it, now can
too, with the same kind of shift, the same roles and the same signup rules.

Who owns a sheet is decided once, here: an event a request was scheduled onto
is staffed from its request (the sheet, its roles and its volunteer call live
there, and the request's own date and cancellation syncs already move it), so
only an event with no request opens a sheet of its own. Both read the same
state through ``get_staffing_state``.
"""

from datetime import datetime, timezone
from typing import Any, Collection, Iterable, Optional
from uuid import UUID

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.event import Event, EventType
from app.models.event_request import EventRequest
from app.models.user import Organization
from app.services.dashboard_widget_service import (
    SHEET_TYPES_REFUSAL,
    can_open_signup_sheet,
)
from app.services.event_audience_service import SIGNUPS_REFUSAL
from app.services.event_request_service import (
    create_outreach_shift,
    describe_roles,
    email_volunteer_call,
    get_live_staffing_shift,
    get_staffing_state,
    note_sheet_moved,
    outreach_timezone,
    roles_still_needed,
    set_required_seats,
    staffing_counts_by_request,
    validate_staffing_roles,
    volunteer_call_message,
    volunteer_call_recipients,
)
from app.services.member_audience import AudienceFilter
from app.utils.outreach_roles import normalize_staffing_roles
from app.utils.volunteer_setup import owner_setup_minutes, volunteer_arrival


async def linked_request(db: AsyncSession, event: Event) -> Optional[EventRequest]:
    """The request this event was scheduled from, if any (org-scoped).

    The first, if two were ever linked: the same one the Outreach Overview and
    Outreach Impact name (pitfall #29).
    """
    return await db.scalar(
        select(EventRequest)
        .where(
            EventRequest.event_id == str(event.id),
            EventRequest.organization_id == str(event.organization_id),
        )
        .order_by(EventRequest.created_at, EventRequest.id)
        .limit(1)
    )


async def get_event_staffing(
    db: AsyncSession, event: Event, org: Optional[Organization]
) -> dict[str, Any]:
    """The signup sheet that staffs this event, whichever owns it.

    ``request_id`` names the request when the sheet is the request's, so the
    event page can send the organizer there to change it.
    """
    request = await linked_request(db, event)
    if request is not None:
        state = await get_staffing_state(db, request, org)
        return {**state, "request_id": str(request.id), "planned_roles": []}
    state = await get_staffing_state(db, event, org)
    planned = (
        [] if state["shift_id"] else normalize_staffing_roles(event.staffing_roles)
    )
    return {**state, "request_id": None, "planned_roles": planned}


async def open_volunteer_seats(
    db: AsyncSession, organization_id: str, events: Iterable[Event]
) -> dict[str, int]:
    """Seats still open on each event's live signup sheet, keyed by event id.

    For the events list's "Volunteers needed" badge. Counted by
    ``staffing_counts_by_request``, which the requests list and the Outreach
    Overview read, on the sheet ``get_event_staffing`` would name (the linked
    request's, else the event's own), so the badge cannot disagree with the
    sheet it links to (pitfall #29). An event members cannot sign up for is
    left out: a draft, a cancelled event, one that has ended, one with no live
    sheet, one whose sheet is full, and one whose sheet is past the member
    signup deadline (``_signup_window_error``, the rule ``create_assignment``
    enforces), so the badge never offers a seat the signup would refuse.
    """
    from app.models.training import Shift
    from app.services.scheduling_service import SchedulingService, SignupActor

    now = datetime.now(timezone.utc)

    def _upcoming(event: Event) -> bool:
        end = event.end_datetime or event.start_datetime
        if end.tzinfo is None:
            end = end.replace(tzinfo=timezone.utc)
        return end > now

    candidates = [
        e for e in events if not e.is_draft and not e.is_cancelled and _upcoming(e)
    ]
    if not candidates:
        return {}
    org_id = str(organization_id)
    # Not named ``requests``: Bandit reads ``requests.get(...)`` as the HTTP
    # library called without a timeout (B113) and fails the security scan.
    request_of: dict[str, EventRequest] = {}
    for request in (
        await db.execute(
            select(EventRequest)
            .where(
                EventRequest.organization_id == org_id,
                EventRequest.event_id.in_([str(e.id) for e in candidates]),
            )
            .order_by(EventRequest.created_at, EventRequest.id)
        )
    ).scalars():
        request_of.setdefault(str(request.event_id), request)
    owners = {str(e.id): request_of.get(str(e.id), e) for e in candidates}
    counts = await staffing_counts_by_request(
        db=db, organization_id=org_id, requests=owners.values()
    )
    open_seats: dict[str, int] = {}
    sheet_of: dict[str, str] = {}
    for event_id, owner in owners.items():
        sheet = counts.get(str(owner.id))
        if sheet and sheet[1] > sheet[0]:
            open_seats[event_id] = sheet[1] - sheet[0]
            sheet_of[event_id] = str(owner.staffing_shift_id)
    if not open_seats:
        return {}

    org_settings = await db.scalar(
        select(Organization.settings).where(Organization.id == org_id)
    )
    shifts = {
        str(shift.id): shift
        for shift in (
            await db.execute(
                select(Shift).where(
                    Shift.id.in_(list(sheet_of.values())),
                    Shift.organization_id == org_id,
                )
            )
        ).scalars()
    }
    for event_id, shift_id in sheet_of.items():
        shift = shifts.get(shift_id)
        if shift is None or SchedulingService._signup_window_error(
            shift, org_settings or {}, SignupActor.MEMBER, now=now
        ):
            del open_seats[event_id]
    return open_seats


async def member_signup_sheet(
    db: AsyncSession, event: Event, org: Optional[Organization], user_id: str
) -> Optional[dict[str, Any]]:
    """The event's live signup sheet for a member to sign up from, or None.

    Reads the same state the organizer's card does (``get_event_staffing``),
    so the two cannot disagree about what is still needed, but returns only the
    roles and the caller's own seat. Signing up itself goes through the
    scheduling signup endpoint, which enforces eligibility and the window.
    """
    if event.is_cancelled:
        return None
    state = await get_event_staffing(db, event, org)
    if not state["shift_id"]:
        return None
    mine = next(
        (v for v in state["volunteers"] if str(v["user_id"]) == str(user_id)), None
    )
    return {
        "shift_id": str(state["shift_id"]),
        "roles": state["roles"],
        "signed_up": mine is not None,
        "my_role_label": mine["outreach_role_label"] if mine else None,
    }


def seat_board(
    state: dict[str, Any],
    user_id: str,
    waitlist: Optional[list[dict[str, Any]]] = None,
    waitable: Optional[list[dict[str, str]]] = None,
) -> dict[str, Any]:
    """One row per seat on a signup sheet, as the shift crew board lays seats out.

    ``waitlist`` is who is waiting, in order (``waitlist_board``), and
    ``waitable`` the roles a member could join it for (``waitable_roles``).

    Built from ``get_staffing_state``: each role's holders in signup order, then
    its open seats, essential seats first and otherwise in the order the sheet
    asks for them. Where only part of a role is required, its first holders
    fill that part and the seats past it are optional. A role somebody
    holds that the sheet no longer asks for is listed after them (its total is
    zero), so the person is still shown as coming.
    """
    holders: dict[str, list[dict[str, Any]]] = {}
    for volunteer in state["volunteers"]:
        holders.setdefault(volunteer["outreach_role"] or "", []).append(volunteer)

    seats: list[dict[str, Any]] = []
    for role in state["roles"]:
        taken = holders.get(role["role"], [])
        for index, volunteer in enumerate(taken):
            seats.append(
                {
                    "role": role["role"],
                    "label": role["label"],
                    "member_name": volunteer["member_name"],
                    "is_me": str(volunteer["user_id"]) == str(user_id),
                    "essential": index < role["required"],
                }
            )
        for index in range(len(taken), role["total"]):
            seats.append(
                {
                    "role": role["role"],
                    "label": role["label"],
                    "member_name": None,
                    "is_me": False,
                    "essential": index < role["required"],
                }
            )
    # Essential seats first (owner decision, 2026-11-23), so the seats the day
    # cannot run without are read before the optional ones; sheet order
    # otherwise, as sort() is stable.
    seats.sort(key=lambda seat: not seat["essential"])
    mine = next(
        (v for v in state["volunteers"] if str(v["user_id"]) == str(user_id)), None
    )
    return {
        "shift_id": str(state["shift_id"]),
        "seats": seats,
        "signed_up": mine is not None,
        "my_role_label": mine["outreach_role_label"] if mine else None,
        "waitlist": waitlist or [],
        "waitable_roles": waitable or [],
    }


async def open_event_staffing(
    db: AsyncSession,
    event: Event,
    org: Optional[Organization],
    staffing_roles: Any,
    actor_id: str,
    notes: Optional[str] = None,
) -> Optional[str]:
    """Open a signup sheet on an outreach event with no request behind it.

    Returns an error message, or ``None`` once the sheet is created and linked
    (the caller commits). On a draft the roles are kept and the sheet opens
    with the publish. The event row is locked first: opening is
    read-then-write on ``staffing_shift_id``, and two organizers pressing at
    once would otherwise each create a sheet.
    """
    event_id, organization_id = str(event.id), str(event.organization_id)
    locked = await _lock_event(db, event_id, organization_id)
    if locked is None:
        return "Event not found"
    event = locked

    if event.is_cancelled:
        return "This event was cancelled."
    if event.is_restricted:
        return SIGNUPS_REFUSAL
    if not await can_open_signup_sheet(db, str(event.organization_id), str(event.id)):
        return SHEET_TYPES_REFUSAL
    if await linked_request(db, event) is not None:
        return (
            "This event came from a public request. Open signups from the "
            "request, where its staffing is kept."
        )
    if await get_live_staffing_shift(db, event) is not None:
        return "Volunteer signups are already open for this event."

    try:
        roles = validate_staffing_roles(org, staffing_roles)
    except ValueError as e:
        return str(e)

    if event.is_draft:
        # A sheet is a shift on the schedule, which members read. The roles
        # wait on the event instead and Publish opens the sheet
        # (``open_planned_staffing``), so nothing names an event nobody has
        # announced (EV2-38).
        if notes:
            return (
                "Signups for a draft open when it is published. Add the note "
                "to the shift then."
            )
        event.staffing_roles = roles
        # A sheet stood down before would keep Publish from opening this one.
        event.staffing_shift_id = None
        return None

    # What the shift's note opens with on the schedule: a recruitment night is
    # not community outreach, and its volunteers should not read that it is.
    kind = (
        "Recruitment"
        if event.event_type == EventType.RECRUITMENT
        else "Community outreach"
    )
    note_lines = [f"{kind}: {event.title}."]
    note_lines.append("Roles needed: " + describe_roles(org, roles))
    if notes:
        note_lines.append(notes)
    where = event.location or event.location_details
    if where:
        note_lines.append(f"Location: {where}")

    shift, error = await create_outreach_shift(
        db,
        str(event.organization_id),
        org,
        event.start_datetime,
        event.end_datetime,
        roles,
        note_lines,
        actor_id,
        setup_minutes=owner_setup_minutes(event),
    )
    if error or shift is None:
        return error or "Unable to create the volunteer signup shift."
    shift_id = str(shift.id)

    # ``create_shift`` commits, which lets go of the lock taken above before
    # the link is saved. Another opener waiting on that lock (a second
    # organizer, or Publish opening a draft's planned sheet) finds no link yet
    # and creates a sheet too. So the lock is taken again and the link read
    # again: whoever gets here first keeps their sheet, and the other finds
    # that link and takes their own sheet back off the schedule.
    locked = await _lock_event(db, event_id, organization_id)
    if locked is None:
        await _withdraw_duplicate_sheet(db, shift_id, organization_id, actor_id)
        return "Event not found"
    event = locked
    standing = await get_live_staffing_shift(db, event)
    if standing is not None and str(standing.id) != shift_id:
        await _withdraw_duplicate_sheet(db, shift_id, organization_id, actor_id)
        return "Volunteer signups are already open for this event."
    event.staffing_shift_id = shift_id
    event.staffing_roles = roles
    return None


async def set_event_required_seats(
    db: AsyncSession,
    event: Event,
    org: Optional[Organization],
    required: dict[str, int],
) -> list[dict[str, Any]]:
    """Change how many people this event's own open sheet requires.

    Raises ``ValueError`` when the sheet is a request's, where its staffing is
    kept, and for everything ``set_required_seats`` refuses.
    """
    locked = await _lock_event(db, str(event.id), str(event.organization_id))
    if locked is None:
        raise ValueError("Event not found")
    if await linked_request(db, locked) is not None:
        raise ValueError(
            "This event came from a public request. Change how many people "
            "are required from the request, where its staffing is kept."
        )
    return await set_required_seats(db, locked, org, required)


async def _lock_event(
    db: AsyncSession, event_id: str, organization_id: str
) -> Optional[Event]:
    """The event row, locked and read afresh, or None.

    ``populate_existing`` because the session usually holds the event already:
    without it the locking read returns the row but leaves the instance with
    the ``staffing_shift_id`` it was loaded with, which is the value another
    opener may just have changed.
    """
    return await db.scalar(
        select(Event)
        .where(Event.id == event_id, Event.organization_id == organization_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )


async def _withdraw_duplicate_sheet(
    db: AsyncSession, shift_id: str, organization_id: str, actor_id: str
) -> None:
    """Take a sheet that lost the race to open off the schedule, and commit.

    Committed here because every caller rolls back on the refusal that
    follows, which would put the duplicate back. Deleted when the schedule
    allows it (a shift made a moment ago has nothing to lose), else cancelled,
    which is how a sheet that has already started is withdrawn.
    """
    from app.services.scheduling_service import SchedulingService

    scheduling = SchedulingService(db)
    try:
        deleted, _reason = await scheduling.delete_shift(
            UUID(shift_id), organization_id
        )
        if not deleted:
            await scheduling.cancel_shift(
                shift_id,
                organization_id,
                cancelled_by_user_id=actor_id,
                reason="Opened twice; the other signup sheet is the one in use.",
                standing_down_for_event=True,
            )
        await db.commit()
    except Exception as e:
        await db.rollback()
        logger.warning("Could not withdraw duplicate signup sheet {}: {}", shift_id, e)


async def open_planned_staffing(
    db: AsyncSession,
    event: Event,
    org: Optional[Organization],
    actor_id: str,
) -> tuple[bool, Optional[str]]:
    """Open the sheet an event was created or published with roles for.

    An event carries ``staffing_roles`` with no sheet when it was created with
    roles (from the form, a template or a duplicate) and has not opened one
    yet. This opens it and commits. Returns ``(opened, error)``.

    Only an event that has never had a sheet: ``staffing_shift_id`` still set
    means one was opened and then stood down, and publishing must not bring a
    cancelled sheet back.

    Never raises into the caller, and a failure does not undo the create or
    publish that called it: the event is already saved, the roles stay on it,
    and the organizer opens the sheet from the event page, where the reason is
    shown.
    """
    if event.staffing_shift_id or not normalize_staffing_roles(event.staffing_roles):
        return False, None
    event_id = str(event.id)
    try:
        error = await open_event_staffing(
            db, event, org, event.staffing_roles, actor_id
        )
        if error:
            await db.rollback()
            logger.warning(
                "Could not open the planned signup sheet for event {}: {}",
                event_id,
                error,
            )
            return False, error
        await db.commit()
        return True, None
    except Exception as e:
        await db.rollback()
        logger.warning(
            "Could not open the planned signup sheet for event {}: {}", event_id, e
        )
        return False, "Unable to open volunteer signups."


async def send_event_volunteer_call(
    db: AsyncSession,
    event: Event,
    org: Optional[Organization],
    message: Optional[str] = None,
    audience: Optional[AudienceFilter] = None,
) -> dict[str, Any]:
    """Email the membership asking who can help with this event's own sheet.

    The same call a request's sheet sends (``send_volunteer_call``), worded
    from the event: its title, its time, its location and the roles still
    open. Only an event that staffs itself sends one — an event scheduled from
    a request is called for from the request, which keeps that call's record.
    Raises ``ValueError`` with the reason it cannot be sent; the caller
    commits and audits.
    """
    if event.is_cancelled:
        raise ValueError("This event was cancelled.")
    # The call links members to an event they cannot open until it is published.
    if event.is_draft:
        raise ValueError("This event has not been published yet.")
    if await linked_request(db, event) is not None:
        raise ValueError(
            "This event came from a public request. Email the membership from "
            "the request, where its staffing is kept."
        )
    if await get_live_staffing_shift(db, event) is None:
        raise ValueError("Open volunteer signups before asking the membership.")
    end = event.end_datetime or event.start_datetime
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    if end <= datetime.now(timezone.utc):
        raise ValueError("This event has already happened.")

    audience = audience or AudienceFilter()
    recipients, skipped = await volunteer_call_recipients(
        db, org, str(event.organization_id), audience
    )

    detail_rows: list[tuple[str, str]] = []
    still_needed = await roles_still_needed(db, event, org)
    if still_needed:
        detail_rows.append(("Roles needed", still_needed))
    where = event.location or event.location_details
    if where:
        detail_rows.append(("Where", where))

    sent = await email_volunteer_call(
        org,
        recipients,
        label=event.title,
        requester=None,
        start=event.start_datetime,
        detail_rows=detail_rows,
        sheet_open=True,
        message=message,
        db=db,
        setup_minutes=owner_setup_minutes(event),
    )

    sent_at = datetime.now(timezone.utc)
    event.volunteer_call_sent_at = sent_at
    return {
        "message": volunteer_call_message(sent, len(recipients)),
        "recipients": sent,
        "skipped_opted_out": skipped,
        "volunteer_call_sent_at": sent_at,
    }


async def move_event_staffing(
    db: AsyncSession, event: Event, org: Optional[Organization]
) -> None:
    """Keep an event's own sheet on the event's time, inside its transaction.

    Members keep their seats — the event moved, not the roster. A sheet that
    was stood down or finalized is left alone. Never raises into the caller:
    the event edit itself must not fail over its sheet.
    """
    if not event.staffing_shift_id:
        return
    try:
        shift = await get_live_staffing_shift(db, event)
        if shift is None or shift.is_finalized:
            return
        start = event.start_datetime
        end = event.end_datetime
        if start.tzinfo is None:
            start = start.replace(tzinfo=timezone.utc)
        if end is not None and end.tzinfo is None:
            end = end.replace(tzinfo=timezone.utc)
        # The sheet starts when its volunteers arrive to set up.
        start = volunteer_arrival(start, owner_setup_minutes(event))
        if shift.start_time == start and shift.end_time == end:
            return
        old_date = shift.shift_date
        shift.shift_date = start.astimezone(outreach_timezone(org)).date()
        shift.start_time = start
        shift.end_time = end
        # The line is tried once the caller has committed the move.
        note_sheet_moved(db, shift, old_date)
    except Exception as e:
        logger.warning(
            "Could not move staffing shift {} for event {}: {}",
            event.staffing_shift_id,
            event.id,
            e,
        )


async def stand_down_event_staffing(
    db: AsyncSession,
    shift_id: Optional[str],
    organization_id: str,
    actor_id: Optional[str],
    reason: str,
    *,
    told_by_event: Collection[str] = (),
) -> None:
    """Cancel a sheet whose event was cancelled or deleted, and tell its crew.

    ``told_by_event`` is whoever the event's own cancellation notice is
    telling; ``cancel_shift`` leaves them out of the sheet's notice.

    Takes the shift id rather than the event, because a deleted event is gone
    by the time this runs: ``cancel_shift`` commits, so it is called after the
    event's own commit. Never raises into the caller.
    """
    if not shift_id:
        return
    from app.services.scheduling_service import SchedulingService

    try:
        _shift, error = await SchedulingService(db).cancel_shift(
            shift_id,
            organization_id,
            cancelled_by_user_id=actor_id,
            reason=reason,
            told_by_event=told_by_event,
            standing_down_for_event=True,
        )
        if error and error != "Shift is already cancelled.":
            logger.warning("Could not cancel staffing shift {}: {}", shift_id, error)
    except Exception as e:
        logger.warning("Could not cancel staffing shift {}: {}", shift_id, e)


async def sheet_event(
    db: AsyncSession, shift_id: str, organization_id: str
) -> Optional[Event]:
    """The event a signup sheet staffs: its request's event, or its own."""
    event_id = await db.scalar(
        select(EventRequest.event_id).where(
            EventRequest.staffing_shift_id == str(shift_id),
            EventRequest.organization_id == str(organization_id),
        )
    )
    query = select(Event).where(Event.organization_id == str(organization_id))
    if event_id:
        query = query.where(Event.id == str(event_id))
    else:
        query = query.where(Event.staffing_shift_id == str(shift_id))
    return await db.scalar(query)


async def sync_volunteer_rsvps(
    db: AsyncSession,
    shift_id: str,
    organization_id: str,
    removed_user_ids: Iterable[str] = (),
) -> Optional[str]:
    """Make the event's RSVPs agree with who holds a seat on its signup sheet.

    Owner decision, 2026-11-20: a member who claims a role at an outreach event
    is going to it, so they appear in its Attendance and at the head of its
    check-in list rather than only on the schedule. Idempotent — it compares
    and corrects, so running it twice, or after any seat change, settles the
    same RSVPs (pitfall #36):

    * a member holding a seat has a ``going`` RSVP marked ``is_volunteer``,
      created if missing — crew, so it takes no attendee seat (owner
      decision, 2026-11-21);
    * a member whose seat was cancelled, declined or removed, and who holds no
      other seat, goes from ``going`` to ``not_going`` and is no longer marked.

    A checked-in RSVP is never touched (the member was there), and nothing
    changes on a cancelled event or one whose attendance is finalized.
    ``removed_user_ids`` names members whose assignment row was deleted, which
    leaves no row to read. The caller commits.

    Returns the event's id when the sync freed attendee seats on a capped
    event — an audience RSVP that became crew, or a volunteer's guests let go
    with them — so the caller can promote from the waitlist once it has
    committed (``promote_after_sync``). ``None`` otherwise.
    """
    from app.models.event import EventRSVP, RSVPStatus
    from app.models.training import ShiftAssignment
    from app.services.event_request_service import released_seat_statuses
    from app.services.event_service import attendance_is_finalized, rsvp_seats

    event = await sheet_event(db, shift_id, organization_id)
    if event is None or event.is_cancelled or attendance_is_finalized(event):
        return None

    rows = await db.execute(
        select(ShiftAssignment.user_id, ShiftAssignment.assignment_status).where(
            ShiftAssignment.shift_id == str(shift_id),
            ShiftAssignment.organization_id == str(organization_id),
        )
    )
    released = set(released_seat_statuses())
    seated: set[str] = set()
    let_go: set[str] = {str(user_id) for user_id in removed_user_ids}
    for user_id, assignment_status in rows.all():
        if assignment_status in released:
            let_go.add(str(user_id))
        else:
            seated.add(str(user_id))
    let_go -= seated
    if not seated and not let_go:
        return None

    existing = {
        str(rsvp.user_id): rsvp
        for rsvp in (
            await db.execute(
                select(EventRSVP).where(
                    EventRSVP.event_id == str(event.id),
                    EventRSVP.organization_id == str(organization_id),
                    EventRSVP.user_id.in_(seated | let_go),
                )
            )
        ).scalars()
    }
    now = datetime.now(timezone.utc)
    freed = 0
    for user_id in seated:
        rsvp = existing.get(user_id)
        if rsvp is None:
            db.add(
                EventRSVP(
                    organization_id=str(organization_id),
                    event_id=str(event.id),
                    user_id=user_id,
                    status=RSVPStatus.GOING,
                    is_volunteer=True,
                    responded_at=now,
                )
            )
        elif not rsvp.checked_in:
            before = rsvp_seats(rsvp) if rsvp.status == RSVPStatus.GOING else 0
            if rsvp.status != RSVPStatus.GOING:
                rsvp.status = RSVPStatus.GOING
                rsvp.responded_at = now
            rsvp.is_volunteer = True
            freed += before - rsvp_seats(rsvp)
    for user_id in let_go:
        rsvp = existing.get(user_id)
        if rsvp is None or rsvp.checked_in:
            continue
        if rsvp.status == RSVPStatus.GOING:
            freed += rsvp_seats(rsvp)
            rsvp.status = RSVPStatus.NOT_GOING
            rsvp.responded_at = now
        rsvp.is_volunteer = False
    return str(event.id) if freed > 0 and event.max_attendees else None


async def promote_after_sync(
    db: AsyncSession, event_id: Optional[str], organization_id: str
) -> None:
    """Fill seats a committed ``sync_volunteer_rsvps`` freed from the waitlist.

    Looped as ``create_or_update_rsvp`` loops: one release can admit several
    parties, and ``promote_from_waitlist`` stops as soon as the head of the
    queue no longer fits. Never raises into the caller — the seat change it
    follows has already committed.
    """
    if not event_id:
        return
    from app.services.event_service import (
        MAX_WAITLIST_PROMOTIONS_PER_RELEASE,
        EventService,
    )

    service = EventService(db)
    try:
        for _ in range(MAX_WAITLIST_PROMOTIONS_PER_RELEASE):
            if not await service.promote_from_waitlist(event_id, organization_id):
                break
    except Exception as e:
        await db.rollback()
        logger.warning(
            "Could not promote from the waitlist of event {}: {}", event_id, e
        )
