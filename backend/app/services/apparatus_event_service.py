"""
Apparatus Event Service

Templates for outreach that rolls an apparatus with a named crew, scheduling
them onto nights, and filling each night's seats. A night is an ordinary
``Event``; this service owns only the apparatus plan riding on it. Check-in,
finalization and the Admin Hours credit stay with the events module — the one
thing this feature changes there is which category a night credits
(``AdminHoursService.crew_hour_category_overrides``).

Nothing here creates or reads a ``Shift``.
"""

import uuid
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from datetime import timezone as dt_timezone
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple, overload

from loguru import logger
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.event_audience import INCLUDE_RESTRICTED, PRIVATE_MEETING_TITLE
from app.core.utils import generate_uuid
from app.models.admin_hours import AdminHoursCategory
from app.models.apparatus import (
    Apparatus,
    ApparatusOperator,
    DriverException,
    DriverExceptionStatus,
)
from app.models.apparatus_event import (
    ApparatusEventEvocMode,
    ApparatusEventSeatMethod,
    ApparatusEventSeatRequest,
    ApparatusEventSeatRequestStatus,
    ApparatusEventSeatType,
    ApparatusEventTemplate,
    ApparatusEventTemplateSeat,
    ApparatusEventTemplateUnit,
    EventApparatusPlan,
    EventApparatusSeat,
    EventApparatusUnit,
)
from app.models.event import Event, EventRSVP, EventType, RSVPHistory, RSVPStatus
from app.models.user import ACTIVE_ACCOUNT_STATUSES, User
from app.schemas.apparatus_event import (
    ApparatusConflict,
    ApparatusEventTemplateBase,
    ApparatusEventTemplateCreate,
    NightPlanUpdate,
    NightSpec,
    ScheduleNightsRequest,
)
from app.services.admin_hours_service import AdminHoursService
from app.services.event_audience_service import (
    NOT_IN_AUDIENCE,
    EventAudienceService,
)
from app.services.event_service import attendance_is_finalized, rsvp_seats
from app.services.event_staffing_service import promote_after_sync
from app.services.shift_eligibility_service import ShiftEligibilityService
from app.utils.member_names import format_display_name
from app.utils.org_scoping import assert_in_org
from app.utils.org_timezone import local_date, resolve_scheduling_timezone

# The scheduling overlay asks for one visible month (plus spill-over days) at
# a time; anything wider is a client asking for more than it can draw.
MAX_CALENDAR_RANGE_DAYS = 62


class OverlappingSeat(ValueError):
    """The member is already on the crew of another night at the same time.

    Raised only on a coordinator's path, where the answer can be overridden;
    a member's own sign-up gets an ordinary refusal.
    """


class ConflictsNotAcknowledged(ValueError):
    """Scheduling found apparatus conflicts the coordinator has not seen."""

    def __init__(self, conflicts: List[ApparatusConflict]):
        super().__init__(
            "Some nights conflict with another use of the apparatus. "
            "Review the conflicts and confirm to schedule anyway."
        )
        self.conflicts = conflicts


@dataclass
class SeatOutcome:
    """A seat write's result: the warnings the caller should show, and
    whether a sign-up became a request for the coordinator to answer."""

    warnings: List[Dict[str, Any]]
    requested: bool = False


@dataclass(frozen=True)
class SeatChange:
    """One seat whose occupant changed, for the audit row written after the
    write commits (owner decision 2026-12-15, AP2-30)."""

    seat_id: str
    user_id: Optional[str]
    previous_user_id: Optional[str]


@dataclass(frozen=True)
class RequestDecision:
    """A seat request closed by a write, for the email sent after it commits.

    Carried out of the transaction rather than emailed from inside it, so a
    rolled-back write never tells a member something that did not happen.
    """

    request_id: str
    event_id: str
    user_id: str
    seat_name: str
    status: str
    note: Optional[str]


# The reasons a member reads in the decision email when the system, not a
# coordinator's own words, closed their request.
NOTE_SEAT_TAKEN = "The seat went to another member."
NOTE_SEAT_REMOVED = "The seat was removed from this night."
NOTE_CREW_REMOVED = "The apparatus crew was taken off this event."
NOTE_NIGHT_STARTED = "The night started before the coordinator answered."
NOTE_NIGHT_CANCELLED = "The night was cancelled."
NOTE_NIGHT_FINALIZED = "The night's attendance was finalized."


@overload
def _utc(value: datetime) -> datetime:
    """A stored time read as UTC; a naive one is UTC by convention."""


@overload
def _utc(value: None) -> None:
    """No time in, no time out."""


@overload
def _utc(value: Optional[datetime]) -> Optional[datetime]:
    """A nullable column (a template's latest night) stays nullable."""


def _utc(value: Optional[datetime]) -> Optional[datetime]:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=dt_timezone.utc)
    return value.astimezone(dt_timezone.utc)


def _event_window(start: datetime, end: datetime) -> NightSpec:
    """The time an event already on the calendar takes, for ``find_conflicts``.

    Built without NightSpec's validation: that caps a night at 24 hours, and
    an event a crew is added to keeps its own window (a two-day festival is a
    valid one). ``find_conflicts`` reads only the two times.
    """
    return NightSpec.model_construct(start_datetime=_utc(start), end_datetime=_utc(end))


def _value(enum_or_str: Any) -> Any:
    return getattr(enum_or_str, "value", enum_or_str)


def _expand_seats(
    units: Iterable[Any],
) -> List[Tuple[str, List[Tuple[str, str, Optional[str], bool]]]]:
    """A template's units as (apparatus_id, [(name, seat_type, note,
    is_essential), ...]), each ``count``-wide seat row expanded into that many
    seats."""
    expanded = []
    for unit in units:
        seats: List[Tuple[str, str, Optional[str], bool]] = []
        for seat in unit.seats:
            for _ in range(int(seat.count)):
                seats.append(
                    (
                        seat.name,
                        _value(seat.seat_type),
                        seat.note,
                        bool(seat.is_essential),
                    )
                )
        expanded.append((unit.apparatus_id, seats))
    return expanded


def _essential_counts() -> Tuple[Any, Any]:
    """SQL aggregates over ``EventApparatusSeat``: essential seats filled, and
    essential seats in all. A night is staffed when the two match, whatever
    its non-essential seats hold (owner decision, 2026-11-23)."""
    essential = EventApparatusSeat.is_essential.is_(True)
    filled = func.sum(
        case((and_(essential, EventApparatusSeat.user_id.is_not(None)), 1), else_=0)
    )
    total = func.sum(case((essential, 1), else_=0))
    return filled, total


class ApparatusEventService:
    """Business logic for apparatus event templates, nights and crew seats."""

    def __init__(self, db: AsyncSession):
        self.db = db
        # Filled by a write and read by the caller once it has committed:
        # requests just made (coordinators to tell) and requests just closed
        # (members to tell). See ``apparatus_seat_request_notices``.
        self.new_request_ids: List[str] = []
        self.decisions: List[RequestDecision] = []
        # Seats a write filled or emptied, in order, for the audit log.
        self.seat_changes: List[SeatChange] = []
        # Seats this write emptied, for the offer to the event's waitlist.
        self.released_seat_ids: List[str] = []
        # Events where a write freed audience places on a capped roster.
        self._places_freed: set[str] = set()

    # ------------------------------------------------------------------
    # Reference validation
    # ------------------------------------------------------------------

    async def _assert_apparatus(
        self,
        apparatus_ids: Sequence[str],
        organization_id: str,
        already_on_night: Sequence[str] = (),
    ) -> Dict[str, Apparatus]:
        """Every apparatus in the caller's org and not archived (XC-1).

        ``already_on_night`` may be archived: an engine archived after the
        crew went on is still the one on the night, and refusing it made every
        later save of that night, even a seat rename, answer "Invalid
        apparatus" (as ``check_move_conflicts`` already allows).
        """
        kept = [str(a) for a in already_on_night]
        result = await self.db.execute(
            select(Apparatus)
            .options(
                selectinload(Apparatus.required_evoc_level),
                selectinload(Apparatus.status_record),
            )
            .where(
                Apparatus.id.in_([str(a) for a in apparatus_ids]),
                Apparatus.organization_id == str(organization_id),
                or_(Apparatus.is_archived.is_(False), Apparatus.id.in_(kept)),
            )
        )
        found = {str(a.id): a for a in result.scalars().all()}
        missing = [a for a in apparatus_ids if str(a) not in found]
        if missing:
            raise ValueError("Invalid apparatus")
        return found

    async def _assert_category(
        self, category_id: Optional[str], organization_id: str
    ) -> None:
        await assert_in_org(
            self.db,
            AdminHoursCategory,
            category_id,
            organization_id,
            allow_none=True,
            label="admin hours category",
        )

    # ------------------------------------------------------------------
    # Templates
    # ------------------------------------------------------------------

    def _template_query(self, organization_id: str):
        return (
            select(ApparatusEventTemplate)
            .options(
                selectinload(ApparatusEventTemplate.units)
                .selectinload(ApparatusEventTemplateUnit.apparatus)
                .selectinload(Apparatus.required_evoc_level),
                selectinload(ApparatusEventTemplate.units).selectinload(
                    ApparatusEventTemplateUnit.seats
                ),
            )
            .where(ApparatusEventTemplate.organization_id == str(organization_id))
        )

    async def get_template(
        self, template_id: str, organization_id: str, *, include_archived=False
    ) -> Optional[ApparatusEventTemplate]:
        query = self._template_query(organization_id).where(
            ApparatusEventTemplate.id == str(template_id)
        )
        if not include_archived:
            query = query.where(ApparatusEventTemplate.is_archived.is_(False))
        result = await self.db.execute(query)
        return result.scalar_one_or_none()

    async def list_templates(
        self, organization_id: str
    ) -> List[ApparatusEventTemplate]:
        result = await self.db.execute(
            self._template_query(organization_id)
            .where(ApparatusEventTemplate.is_archived.is_(False))
            .order_by(ApparatusEventTemplate.name)
        )
        return list(result.scalars().all())

    async def template_usage(
        self, organization_id: str, template_ids: Sequence[str]
    ) -> Dict[str, Tuple[int, Optional[datetime]]]:
        """(nights scheduled, latest night start) per template, cancelled
        nights excluded."""
        if not template_ids:
            return {}
        result = await self.db.execute(
            select(
                EventApparatusPlan.template_id,
                func.count(EventApparatusPlan.id),
                func.max(Event.start_datetime),
            )
            .join(Event, Event.id == EventApparatusPlan.event_id)
            .where(
                EventApparatusPlan.organization_id == str(organization_id),
                EventApparatusPlan.template_id.in_([str(t) for t in template_ids]),
                Event.is_cancelled.is_(False),
            )
            .group_by(EventApparatusPlan.template_id)
        )
        return {
            str(template_id): (int(count), _utc(latest))
            for template_id, count, latest in result.all()
        }

    async def template_names(
        self, organization_id: str, template_ids: Sequence[Optional[str]]
    ) -> Dict[str, str]:
        ids = [str(t) for t in template_ids if t]
        if not ids:
            return {}
        result = await self.db.execute(
            select(ApparatusEventTemplate.id, ApparatusEventTemplate.name).where(
                ApparatusEventTemplate.organization_id == str(organization_id),
                ApparatusEventTemplate.id.in_(ids),
            )
        )
        return {str(i): n for i, n in result.all()}

    async def category_names(
        self, organization_id: str, category_ids: Sequence[Optional[str]]
    ) -> Dict[str, str]:
        ids = [str(c) for c in category_ids if c]
        if not ids:
            return {}
        result = await self.db.execute(
            select(AdminHoursCategory.id, AdminHoursCategory.name).where(
                AdminHoursCategory.organization_id == str(organization_id),
                AdminHoursCategory.id.in_(ids),
            )
        )
        return {str(i): n for i, n in result.all()}

    async def _validate_template(
        self, data: ApparatusEventTemplateBase, organization_id: str
    ) -> None:
        await self._assert_apparatus(
            [unit.apparatus_id for unit in data.units], organization_id
        )
        await self._assert_category(data.admin_hours_category_id, organization_id)

    def _write_template_fields(
        self, template: ApparatusEventTemplate, data: ApparatusEventTemplateBase
    ) -> None:
        template.name = data.name
        template.description = data.description
        template.event_type = _value(data.event_type)
        template.default_start_time = data.default_start_time
        template.duration_minutes = data.duration_minutes
        template.location = data.location
        template.admin_hours_category_id = data.admin_hours_category_id
        template.evoc_mode = _value(data.evoc_mode)
        template.allow_self_signup = data.allow_self_signup
        template.require_signup_approval = data.require_signup_approval
        template.show_on_schedule = data.show_on_schedule
        template.units = [
            ApparatusEventTemplateUnit(
                apparatus_id=unit.apparatus_id,
                sort_order=unit_index,
                seats=[
                    ApparatusEventTemplateSeat(
                        name=seat.name,
                        seat_type=_value(seat.seat_type),
                        count=seat.count,
                        note=seat.note,
                        is_essential=seat.is_essential,
                        sort_order=seat_index,
                    )
                    for seat_index, seat in enumerate(unit.seats)
                ],
            )
            for unit_index, unit in enumerate(data.units)
        ]

    async def create_template(
        self,
        data: ApparatusEventTemplateCreate,
        organization_id: str,
        created_by: str,
    ) -> ApparatusEventTemplate:
        await self._validate_template(data, organization_id)
        await assert_in_org(
            self.db,
            ApparatusEventTemplate,
            data.duplicated_from_id,
            organization_id,
            allow_none=True,
            label="template",
        )
        template = ApparatusEventTemplate(
            organization_id=str(organization_id),
            created_by=str(created_by),
            duplicated_from_id=data.duplicated_from_id,
        )
        self._write_template_fields(template, data)
        self.db.add(template)
        await self.db.commit()
        created = await self.get_template(template.id, organization_id)
        if created is None:
            raise ValueError("Template not found")
        return created

    async def update_template(
        self,
        template_id: str,
        data: ApparatusEventTemplateBase,
        organization_id: str,
    ) -> Optional[ApparatusEventTemplate]:
        template = await self.get_template(template_id, organization_id)
        if template is None:
            return None
        await self._validate_template(data, organization_id)
        # Units are replaced wholesale; scheduled nights copied the old plan
        # and are unaffected, which is the documented contract.
        self._write_template_fields(template, data)
        await self.db.commit()
        return await self.get_template(template_id, organization_id)

    async def archive_template(self, template_id: str, organization_id: str) -> bool:
        template = await self.get_template(template_id, organization_id)
        if template is None:
            return False
        template.is_archived = True
        await self.db.commit()
        return True

    # ------------------------------------------------------------------
    # Conflicts and scheduling
    # ------------------------------------------------------------------

    async def find_conflicts(
        self,
        organization_id: str,
        apparatus: Dict[str, Apparatus],
        nights: Sequence[NightSpec],
        exclude_event_ids: Sequence[str] = (),
    ) -> List[ApparatusConflict]:
        """Every reason an apparatus might not be free on a night.

        Advisory, not a lock: an engine stays in service and can break off for
        a call, so the coordinator may schedule over a conflict once they have
        seen it. Shifts are deliberately not consulted — the in-service engine
        is on a shift every day, which would flag every night ever planned.
        """
        conflicts: List[ApparatusConflict] = []
        apparatus_ids = list(apparatus)

        for apparatus_id, unit in apparatus.items():
            status = unit.status_record
            if status is not None and not status.is_available:
                for index in range(len(nights)):
                    conflicts.append(
                        ApparatusConflict(
                            night_index=index,
                            apparatus_id=apparatus_id,
                            unit_number=unit.unit_number,
                            reason=f"{unit.unit_number} is currently {status.name}.",
                        )
                    )

        for index, night in enumerate(nights):
            start, end = _utc(night.start_datetime), _utc(night.end_datetime)
            query = (
                select(
                    EventApparatusUnit.apparatus_id,
                    Event.id,
                    Event.title,
                    Event.is_restricted,
                )
                .join(Event, Event.id == EventApparatusUnit.event_id)
                .where(
                    EventApparatusUnit.organization_id == str(organization_id),
                    EventApparatusUnit.apparatus_id.in_(apparatus_ids),
                    Event.organization_id == str(organization_id),
                    Event.is_cancelled.is_(False),
                    Event.start_datetime < end,
                    Event.end_datetime > start,
                )
                # A restricted meeting the caller cannot see still holds its
                # apparatus; only its name is held back, below.
                .execution_options(**{INCLUDE_RESTRICTED: True})
            )
            if exclude_event_ids:
                query = query.where(
                    Event.id.notin_([str(e) for e in exclude_event_ids])
                )
            for apparatus_id, event_id, title, restricted in (
                await self.db.execute(query)
            ).all():
                if restricted:
                    title = PRIVATE_MEETING_TITLE
                unit = apparatus[str(apparatus_id)]
                conflicts.append(
                    ApparatusConflict(
                        night_index=index,
                        apparatus_id=str(apparatus_id),
                        unit_number=unit.unit_number,
                        reason=f"{unit.unit_number} is already on {title}.",
                        conflicting_event_id=str(event_id),
                        conflicting_title=title,
                    )
                )

            # Two nights in the same request that overlap each other commit
            # the same apparatus twice just as surely.
            for other_index in range(index):
                other = nights[other_index]
                if (
                    _utc(other.start_datetime) < end
                    and _utc(other.end_datetime) > start
                ):
                    for apparatus_id, unit in apparatus.items():
                        conflicts.append(
                            ApparatusConflict(
                                night_index=index,
                                apparatus_id=apparatus_id,
                                unit_number=unit.unit_number,
                                reason=(
                                    f"Overlaps night {other_index + 1} in this "
                                    f"request, which also uses {unit.unit_number}."
                                ),
                            )
                        )
        return conflicts

    async def check_template_conflicts(
        self, template_id: str, nights: Sequence[NightSpec], organization_id: str
    ) -> Optional[List[ApparatusConflict]]:
        template = await self.get_template(template_id, organization_id)
        if template is None:
            return None
        apparatus = await self._assert_apparatus(
            [unit.apparatus_id for unit in template.units], organization_id
        )
        return await self.find_conflicts(organization_id, apparatus, nights)

    async def schedule_nights(
        self,
        template_id: str,
        request: ScheduleNightsRequest,
        organization_id: str,
        created_by: str,
    ) -> Optional[Tuple[str, List[str]]]:
        """Create one event per night, each carrying a copy of the plan.

        All nights commit together or none do, so a failure never leaves half
        a run on the calendar.
        """
        template = await self.get_template(template_id, organization_id)
        if template is None:
            return None
        # The template was valid when saved; an apparatus may have been
        # archived since.
        apparatus = await self._assert_apparatus(
            [unit.apparatus_id for unit in template.units], organization_id
        )
        conflicts = await self.find_conflicts(
            organization_id, apparatus, request.nights
        )
        if conflicts and not request.acknowledge_conflicts:
            raise ConflictsNotAcknowledged(conflicts)

        series_id = str(uuid.uuid4())
        event_ids: List[str] = []
        for night in request.nights:
            event = Event(
                organization_id=str(organization_id),
                title=request.title,
                description=template.description,
                event_type=EventType(template.event_type),
                location=night.location or template.location,
                start_datetime=_utc(night.start_datetime),
                end_datetime=_utc(night.end_datetime),
                created_by=str(created_by),
                organizer_id=str(created_by),
            )
            self.db.add(event)
            await self.db.flush()
            await self._build_plan(event, template, series_id, organization_id)
            event_ids.append(str(event.id))

        await self.db.commit()
        logger.info(
            "Scheduled {} apparatus event night(s) from template {} in org {}",
            len(event_ids),
            template.id,
            organization_id,
        )
        return series_id, event_ids

    async def _build_plan(
        self,
        event: Event,
        template: ApparatusEventTemplate,
        series_id: str,
        organization_id: str,
    ) -> EventApparatusPlan:
        """Copy a template's apparatus and seats onto one event. Shared by
        scheduling new nights and by attaching a crew to an event that
        already exists, so the two cannot build a plan differently."""
        plan = EventApparatusPlan(
            organization_id=str(organization_id),
            event_id=event.id,
            template_id=template.id,
            series_id=series_id,
            admin_hours_category_id=template.admin_hours_category_id,
            evoc_mode=template.evoc_mode,
            allow_self_signup=template.allow_self_signup,
            require_signup_approval=template.require_signup_approval,
            show_on_schedule=template.show_on_schedule,
        )
        self.db.add(plan)
        await self.db.flush()
        for unit_index, (apparatus_id, seats) in enumerate(
            _expand_seats(template.units)
        ):
            unit = EventApparatusUnit(
                organization_id=str(organization_id),
                plan_id=plan.id,
                event_id=event.id,
                apparatus_id=apparatus_id,
                sort_order=unit_index,
            )
            self.db.add(unit)
            await self.db.flush()
            for seat_index, (name, seat_type, note, essential) in enumerate(seats):
                self.db.add(
                    EventApparatusSeat(
                        organization_id=str(organization_id),
                        event_id=event.id,
                        unit_id=unit.id,
                        name=name,
                        seat_type=seat_type,
                        note=note,
                        is_essential=essential,
                        sort_order=seat_index,
                    )
                )
        await self.db.flush()
        return plan

    # ------------------------------------------------------------------
    # Attaching a crew to an event that already exists
    # ------------------------------------------------------------------

    async def _event_for_crew(
        self, event_id: str, organization_id: str, *, lock: bool = False
    ) -> Optional[Event]:
        """The event a crew is being attached to, refused when a crew cannot
        sensibly ride on it."""
        event = await self._get_event(event_id, organization_id, lock=lock)
        if event is None:
            return None
        self._assert_night_open(event)
        if _value(event.event_type) == EventType.TRAINING.value:
            raise ValueError(
                "A Training event cannot carry an apparatus crew: its hours go "
                "to training records, not Admin Hours"
            )
        return event

    async def check_attach_conflicts(
        self, event_id: str, template_id: str, organization_id: str
    ) -> Optional[List[ApparatusConflict]]:
        event = await self._event_for_crew(event_id, organization_id)
        template = await self.get_template(template_id, organization_id)
        if event is None or template is None:
            return None
        apparatus = await self._assert_apparatus(
            [unit.apparatus_id for unit in template.units], organization_id
        )
        night = _event_window(event.start_datetime, event.end_datetime)
        return await self.find_conflicts(
            organization_id, apparatus, [night], exclude_event_ids=[str(event.id)]
        )

    async def check_move_conflicts(
        self,
        event_id: str,
        start: datetime,
        end: datetime,
        organization_id: str,
    ) -> List[ApparatusConflict]:
        """The conflicts an event's crew would have if the event moved to
        *start*–*end*: what a public request's reschedule must show before it
        carries the crew to a new date.

        Empty when the event has no crew, is cancelled, or keeps the window it
        already has. That last case matters: a save that changes only the room
        must not be stopped again by a conflict the coordinator accepted when
        the crew went on.
        """
        event = await self._get_event(event_id, organization_id)
        if event is None or event.is_cancelled:
            return []
        start, end = _utc(start), _utc(end)
        if _utc(event.start_datetime) == start and _utc(event.end_datetime) == end:
            return []
        return await self._crew_conflicts_at(event_id, start, end, organization_id)

    async def check_carry_over_conflicts(
        self,
        source_event_id: str,
        start: datetime,
        end: datetime,
        organization_id: str,
    ) -> List[ApparatusConflict]:
        """The conflicts a stood-down night's crew would have on *start*–*end*,
        before ``carry_over_plan`` puts that crew on a new event there.

        Unlike ``check_move_conflicts``, a cancelled source is the point: a
        request postponed to a date TBD cancels its calendar event, and its
        crew comes back on the event re-scheduling creates.
        """
        return await self._crew_conflicts_at(
            source_event_id, _utc(start), _utc(end), organization_id
        )

    async def _crew_conflicts_at(
        self,
        event_id: str,
        start: datetime,
        end: datetime,
        organization_id: str,
    ) -> List[ApparatusConflict]:
        """Conflicts for the apparatus on *event_id*'s crew at a window.

        The apparatus are read as the night has them, archived or not. An
        engine archived after the crew went on is still the one on the night,
        and refusing the move as "invalid apparatus" would leave the request
        unable to change date at all.
        """
        result = await self.db.execute(
            select(Apparatus)
            .join(
                EventApparatusUnit,
                EventApparatusUnit.apparatus_id == Apparatus.id,
            )
            .options(selectinload(Apparatus.status_record))
            .where(
                EventApparatusUnit.event_id == str(event_id),
                EventApparatusUnit.organization_id == str(organization_id),
                Apparatus.organization_id == str(organization_id),
            )
        )
        apparatus = {str(a.id): a for a in result.scalars().all()}
        if not apparatus:
            return []
        night = _event_window(start, end)
        return await self.find_conflicts(
            organization_id,
            apparatus,
            [night],
            exclude_event_ids=[str(event_id)],
        )

    async def carry_over_plan(
        self, source_event_id: str, target_event_id: str, organization_id: str
    ) -> Optional[EventApparatusPlan]:
        """Put a stood-down night's crew on the event that replaces it, every
        seat open (owner decisions of 2026-12-10).

        Copied from the night as it was, so seats, the EVOC rule, sign-up
        approval and the hours category changed with Edit this night come
        back too. Members are not: they signed up for a date that no longer
        exists. The plan keeps its template and run, so the two nights read
        as one run with the cancelled one left out.

        Returns None, doing nothing, when the source has no crew or the target
        already has one, so a second call cannot give an event two crews.
        Does not commit.
        """
        source = await self.get_plan(source_event_id, organization_id)
        if source is None:
            return None
        if await self._plan_row(target_event_id, organization_id) is not None:
            return None
        plan = EventApparatusPlan(
            organization_id=str(organization_id),
            event_id=str(target_event_id),
            template_id=source.template_id,
            series_id=source.series_id,
            admin_hours_category_id=source.admin_hours_category_id,
            evoc_mode=source.evoc_mode,
            allow_self_signup=source.allow_self_signup,
            require_signup_approval=source.require_signup_approval,
            show_on_schedule=source.show_on_schedule,
        )
        self.db.add(plan)
        await self.db.flush()
        for unit_index, old_unit in enumerate(source.units):
            unit = EventApparatusUnit(
                organization_id=str(organization_id),
                plan_id=plan.id,
                event_id=str(target_event_id),
                apparatus_id=old_unit.apparatus_id,
                sort_order=unit_index,
            )
            self.db.add(unit)
            await self.db.flush()
            for seat_index, old_seat in enumerate(old_unit.seats):
                self.db.add(
                    EventApparatusSeat(
                        organization_id=str(organization_id),
                        event_id=str(target_event_id),
                        unit_id=unit.id,
                        name=old_seat.name,
                        seat_type=old_seat.seat_type,
                        note=old_seat.note,
                        is_essential=old_seat.is_essential,
                        sort_order=seat_index,
                    )
                )
        await self.db.flush()
        logger.info(
            "Carried the apparatus crew of event {} over to event {} in org {}",
            source_event_id,
            target_event_id,
            organization_id,
        )
        return plan

    async def attach_template(
        self,
        event_id: str,
        template_id: str,
        organization_id: str,
        *,
        acknowledge_conflicts: bool,
    ) -> Optional[EventApparatusPlan]:
        """Give an existing event — a public request's calendar entry, say —
        the apparatus and seats of a template.

        The event keeps its own title, type, time and place; only the crew
        comes from the template. Rescheduling or cancelling the event then
        carries the crew with it, because the crew rides on the event.

        Does not commit: a caller recording the attachment elsewhere (the
        request's activity log) does so in the same transaction.
        """
        event = await self._event_for_crew(event_id, organization_id, lock=True)
        template = await self.get_template(template_id, organization_id)
        if event is None or template is None:
            return None
        if await self._plan_row(event_id, organization_id) is not None:
            raise ValueError(
                "This event already has an apparatus crew. Edit it from the "
                "event's crew card."
            )
        conflicts = await self.check_attach_conflicts(
            event_id, template_id, organization_id
        )
        if conflicts and not acknowledge_conflicts:
            raise ConflictsNotAcknowledged(conflicts or [])
        plan = await self._build_plan(
            event, template, str(uuid.uuid4()), organization_id
        )
        logger.info(
            "Attached apparatus template {} to event {} in org {}",
            template.id,
            event.id,
            organization_id,
        )
        return plan

    async def remove_plan(self, event_id: str, organization_id: str) -> bool:
        """Take an apparatus crew off an event, while nobody holds a seat.

        A filled seat is a member who was told they are on the crew; removing
        it from under them is refused, as dropping a filled seat is when a
        night is edited.
        """
        event = await self._get_event(event_id, organization_id, lock=True)
        if event is None:
            return False
        plan = await self.get_plan(event_id, organization_id)
        if plan is None:
            return False
        self._assert_night_open(event)
        await self._lock_night_seats(event_id, organization_id)
        if any(seat.user_id for unit in plan.units for seat in unit.seats):
            raise ValueError(
                "Someone already has a seat on this crew. Clear the seats "
                "before removing the crew."
            )
        # The rows would go with the seats by cascade; closing them first is
        # what lets each member waiting on one be told.
        await self._close_requests(
            await self._locked_pending(event_id, organization_id),
            ApparatusEventSeatRequestStatus.DECLINED,
            NOTE_CREW_REMOVED,
            None,
        )
        await self.db.delete(plan)
        await self.db.commit()
        return True

    # ------------------------------------------------------------------
    # A night's plan and crew board
    # ------------------------------------------------------------------

    async def _get_event(
        self, event_id: str, organization_id: str, *, lock: bool = False
    ) -> Optional[Event]:
        query = select(Event).where(
            Event.id == str(event_id), Event.organization_id == str(organization_id)
        )
        if lock:
            query = query.with_for_update().execution_options(populate_existing=True)
        return (await self.db.execute(query)).scalar_one_or_none()

    async def get_plan(
        self, event_id: str, organization_id: str
    ) -> Optional[EventApparatusPlan]:
        result = await self.db.execute(
            select(EventApparatusPlan)
            .options(
                selectinload(EventApparatusPlan.units)
                .selectinload(EventApparatusUnit.apparatus)
                .selectinload(Apparatus.required_evoc_level),
                selectinload(EventApparatusPlan.units).selectinload(
                    EventApparatusUnit.seats
                ),
            )
            .where(
                EventApparatusPlan.event_id == str(event_id),
                EventApparatusPlan.organization_id == str(organization_id),
            )
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def get_night(
        self, event_id: str, organization_id: str
    ) -> Optional[Tuple[Event, EventApparatusPlan]]:
        event = await self._get_event(event_id, organization_id)
        if event is None:
            return None
        plan = await self.get_plan(event_id, organization_id)
        if plan is None:
            return None
        return event, plan

    async def series_nights(
        self, organization_id: str, series_id: str, *, include_drafts: bool = True
    ) -> List[Tuple[str, datetime, int, int, int, int]]:
        """(event id, start, filled, total, essential filled, essential total)
        for every uncancelled night in a series, in date order.

        ``include_drafts`` is for the coordinator: a member's link to an
        unpublished night answers 404."""
        filled = func.count(EventApparatusSeat.user_id)
        total = func.count(EventApparatusSeat.id)
        essential_filled, essential_total = _essential_counts()
        result = await self.db.execute(
            select(
                Event.id,
                Event.start_datetime,
                filled,
                total,
                essential_filled,
                essential_total,
            )
            .join(EventApparatusPlan, EventApparatusPlan.event_id == Event.id)
            .outerjoin(EventApparatusSeat, EventApparatusSeat.event_id == Event.id)
            .where(
                EventApparatusPlan.organization_id == str(organization_id),
                EventApparatusPlan.series_id == series_id,
                Event.organization_id == str(organization_id),
                Event.is_cancelled.is_(False),
                *([] if include_drafts else [Event.is_draft.is_(False)]),
            )
            .group_by(Event.id, Event.start_datetime)
            .order_by(Event.start_datetime)
        )
        return [
            (str(i), _utc(start), int(f), int(t), int(ef or 0), int(et or 0))
            for i, start, f, t, ef, et in result.all()
        ]

    async def member_names(
        self, organization_id: str, user_ids: Iterable[Optional[str]]
    ) -> Dict[str, str]:
        """Display names by id, read as columns.

        Deliberately not through ``EventApparatusSeat.user``: the plan is
        re-read with ``populate_existing``, and a seat's ``User`` is often the
        request's own ``current_user`` — re-populating that object resets the
        ``positions`` it was authorized from, and the next permission check
        lazy-loads outside the event loop.
        """
        ids = sorted({str(u) for u in user_ids if u})
        if not ids:
            return {}
        result = await self.db.execute(
            select(User.id, User.first_name, User.last_name, User.preferred_name).where(
                User.organization_id == str(organization_id), User.id.in_(ids)
            )
        )
        return {
            str(uid): format_display_name(first, last, preferred)
            for uid, first, last, preferred in result.all()
        }

    async def checked_in_users(self, event_id: str, organization_id: str) -> set:
        result = await self.db.execute(
            select(EventRSVP.user_id).where(
                EventRSVP.event_id == str(event_id),
                EventRSVP.organization_id == str(organization_id),
                EventRSVP.checked_in.is_(True),
            )
        )
        return {str(u) for u in result.scalars().all()}

    async def _event_local_date(self, event: Event, organization_id: str) -> date:
        """The department-local day of the night, which is the day the driving
        happens — an evening event is already tomorrow in UTC."""
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        return local_date(_utc(event.start_datetime), tz)

    async def evaluate_driver(
        self,
        event: Event,
        plan: EventApparatusPlan,
        unit: EventApparatusUnit,
        user_id: str,
        organization_id: str,
    ) -> Dict[str, Any]:
        """The Driver seat rule for this night, by the plan's EVOC mode.

        ``enforce`` is exactly the shift rule (``evaluate_driver_for_apparatus``
        — the department's ``enforce_evoc`` setting and approved exceptions
        included); ``warn`` reports what that rule says without blocking;
        ``ignore`` checks nothing.
        """
        mode = plan.evoc_mode
        if mode == ApparatusEventEvocMode.IGNORE.value:
            return ShiftEligibilityService._allowed_driver_outcome()
        outcome = await ShiftEligibilityService(self.db).evaluate_driver_for_apparatus(
            user_id=str(user_id),
            apparatus_id=str(unit.apparatus_id),
            organization_id=str(organization_id),
            on_date=await self._event_local_date(event, organization_id),
        )
        if mode == ApparatusEventEvocMode.WARN.value and not outcome["allowed"]:
            outcome = dict(outcome)
            outcome["allowed"] = True
            outcome["blocked_reason"] = None
            if not outcome["warnings"]:
                outcome["warnings"] = [
                    {
                        "type": "evoc_mismatch",
                        "message": "EVOC requirement not met.",
                        "severity": "warning",
                    }
                ]
        return outcome

    # ------------------------------------------------------------------
    # Seat writes
    # ------------------------------------------------------------------

    def _assert_night_open(self, event: Event) -> None:
        if event.is_cancelled:
            raise ValueError("This night has been cancelled")
        if event.is_draft:
            raise ValueError("This night has not been published")
        if attendance_is_finalized(event):
            raise ValueError(
                "Attendance for this night has been finalized, so its crew can "
                "no longer change. A department leader can reopen attendance to "
                "make corrections."
            )

    async def _locked_seat(
        self, event_id: str, seat_id: str, organization_id: str
    ) -> Optional[EventApparatusSeat]:
        # A locking read, taken after the event row is locked: under REPEATABLE
        # READ a plain SELECT would answer from the snapshot the request's
        # first read took, before a concurrent claim committed (pitfall #27).
        result = await self.db.execute(
            select(EventApparatusSeat)
            .where(
                EventApparatusSeat.id == str(seat_id),
                EventApparatusSeat.event_id == str(event_id),
                EventApparatusSeat.organization_id == str(organization_id),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def _lock_night_seats(self, event_id: str, organization_id: str) -> None:
        """Re-read every seat on the night with a locking read.

        Taken after the event row lock, before an edit or a removal asks "is
        anyone seated?". The plan's seats were loaded by a plain SELECT, which
        answers from the snapshot the request's first read took (pitfall #27),
        so a member's claim committed while the edit waited on the lock read
        as an empty seat, and the edit deleted it. ``populate_existing``
        refreshes the plan's own seat objects.
        """
        await self.db.execute(
            select(EventApparatusSeat)
            .where(
                EventApparatusSeat.event_id == str(event_id),
                EventApparatusSeat.organization_id == str(organization_id),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )

    async def _locked_seat_of(
        self, event_id: str, user_id: str, organization_id: str
    ) -> Optional[EventApparatusSeat]:
        result = await self.db.execute(
            select(EventApparatusSeat)
            .where(
                EventApparatusSeat.event_id == str(event_id),
                EventApparatusSeat.user_id == str(user_id),
                EventApparatusSeat.organization_id == str(organization_id),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def _unit(self, unit_id: str, organization_id: str) -> EventApparatusUnit:
        result = await self.db.execute(
            select(EventApparatusUnit).where(
                EventApparatusUnit.id == str(unit_id),
                EventApparatusUnit.organization_id == str(organization_id),
            )
        )
        unit = result.scalar_one_or_none()
        if unit is None:
            raise ValueError("Seat not found")
        return unit

    async def _plan_row(
        self, event_id: str, organization_id: str
    ) -> Optional[EventApparatusPlan]:
        result = await self.db.execute(
            select(EventApparatusPlan).where(
                EventApparatusPlan.event_id == str(event_id),
                EventApparatusPlan.organization_id == str(organization_id),
            )
        )
        return result.scalar_one_or_none()

    async def _rsvp(
        self, event_id: str, user_id: str, organization_id: str
    ) -> Optional[EventRSVP]:
        result = await self.db.execute(
            select(EventRSVP)
            .where(
                EventRSVP.event_id == str(event_id),
                EventRSVP.user_id == str(user_id),
                EventRSVP.organization_id == str(organization_id),
            )
            .with_for_update()
        )
        return result.scalar_one_or_none()

    async def _ensure_going(
        self, event_id: str, user_id: str, organization_id: str, actor_id: str
    ) -> None:
        """A seat holder is attending, so they hold a GOING RSVP: that row is
        what check-in, finalization and the Admin Hours credit all work from.
        They are crew, not audience (AP2-22), so it is a volunteer RSVP and
        takes no attendee place. One already checked in is left as it was, as
        ``sync_volunteer_rsvps`` leaves it for a signup sheet."""
        rsvp = await self._rsvp(event_id, user_id, organization_id)
        old_status = _value(rsvp.status) if rsvp is not None else None
        if rsvp is not None and not rsvp.checked_in and not rsvp.is_volunteer:
            rsvp.is_volunteer = True
            if old_status == RSVPStatus.GOING.value:
                self._places_freed.add(str(event_id))
        if rsvp is None:
            rsvp = EventRSVP(
                organization_id=str(organization_id),
                event_id=str(event_id),
                user_id=str(user_id),
                status=RSVPStatus.GOING,
                is_volunteer=True,
            )
            self.db.add(rsvp)
        elif old_status == RSVPStatus.GOING.value:
            return
        else:
            rsvp.status = RSVPStatus.GOING
        await self.db.flush()
        self.db.add(
            RSVPHistory(
                rsvp_id=rsvp.id,
                event_id=str(event_id),
                user_id=str(user_id),
                old_status=old_status,
                new_status=RSVPStatus.GOING.value,
                changed_at=datetime.now(dt_timezone.utc),
                changed_by=str(actor_id),
                is_automatic=True,
            )
        )

    def _occupy(self, seat: EventApparatusSeat, user_id: Optional[str]) -> None:
        """Set who is in a seat. The only place that does, so that no change
        of occupant can miss the audit log."""
        if seat.user_id != user_id:
            self.seat_changes.append(
                SeatChange(
                    seat_id=str(seat.id),
                    user_id=user_id,
                    previous_user_id=seat.user_id,
                )
            )
        seat.user_id = user_id

    async def _vacate(
        self,
        seat: EventApparatusSeat,
        organization_id: str,
        actor_id: str,
    ) -> None:
        """Empty a seat. The former occupant's RSVP goes to not going — they
        were attending as crew — unless they already checked in, which the
        caller refuses before getting here."""
        former = seat.user_id
        self._occupy(seat, None)
        seat.assignment_method = None
        seat.assigned_by = None
        seat.assigned_at = None
        if not former:
            return
        self.released_seat_ids.append(str(seat.id))
        await self.db.flush()
        rsvp = await self._rsvp(seat.event_id, former, organization_id)
        if rsvp is None:
            return
        held = rsvp_seats(rsvp)
        rsvp.is_volunteer = False
        if _value(rsvp.status) != RSVPStatus.GOING.value:
            return
        if held:
            self._places_freed.add(str(seat.event_id))
        rsvp.status = RSVPStatus.NOT_GOING
        self.db.add(
            RSVPHistory(
                rsvp_id=rsvp.id,
                event_id=str(seat.event_id),
                user_id=str(former),
                old_status=RSVPStatus.GOING.value,
                new_status=RSVPStatus.NOT_GOING.value,
                changed_at=datetime.now(dt_timezone.utc),
                changed_by=str(actor_id),
                is_automatic=True,
            )
        )

    async def _assert_not_checked_in(
        self, event_id: str, user_id: Optional[str], organization_id: str
    ) -> None:
        if not user_id:
            return
        rsvp = await self._rsvp(event_id, user_id, organization_id)
        if rsvp is not None and rsvp.checked_in:
            raise ValueError(
                "This crew member has already checked in. Correct the night's "
                "attendance instead of changing the seat."
            )

    async def _overlapping_night(
        self, event: Event, user_id: str, organization_id: str
    ) -> Optional[str]:
        """The title of another night this member crews at the same time.

        Two nights are two events, so neither event's lock covers both. The
        member's own row is locked first, which puts two claims by one member
        in order, and the seats are then read with a locking read: a plain one
        answers from a snapshot taken before the other claim committed
        (pitfall #27).
        """
        await self.db.execute(
            select(User.id)
            .where(
                User.id == str(user_id),
                User.organization_id == str(organization_id),
            )
            .with_for_update()
        )
        held = (
            (
                await self.db.execute(
                    select(EventApparatusSeat.event_id)
                    .where(
                        EventApparatusSeat.organization_id == str(organization_id),
                        EventApparatusSeat.user_id == str(user_id),
                        EventApparatusSeat.event_id != str(event.id),
                    )
                    .with_for_update()
                )
            )
            .scalars()
            .all()
        )
        if not held:
            return None
        row = (
            await self.db.execute(
                select(Event.title, Event.is_restricted)
                .where(
                    Event.id.in_([str(event_id) for event_id in held]),
                    Event.organization_id == str(organization_id),
                    Event.is_cancelled.is_(False),
                    Event.start_datetime < event.end_datetime,
                    Event.end_datetime > event.start_datetime,
                )
                .order_by(Event.start_datetime, Event.id)
                .limit(1)
                .execution_options(**{INCLUDE_RESTRICTED: True})
            )
        ).first()
        if row is None:
            return None
        return PRIVATE_MEETING_TITLE if row.is_restricted else row.title

    async def crewing_at_the_same_time(
        self, event: Event, user_ids: Sequence[str], organization_id: str
    ) -> set[str]:
        """Which of these members crew another night during this one.

        Reads without locking, for telling people about a seat. Taking one is
        decided by ``_overlapping_night``, under the member's lock.
        """
        rows = await self.db.execute(
            select(EventApparatusSeat.user_id)
            .join(Event, Event.id == EventApparatusSeat.event_id)
            .where(
                EventApparatusSeat.organization_id == str(organization_id),
                EventApparatusSeat.user_id.in_([str(u) for u in user_ids]),
                EventApparatusSeat.event_id != str(event.id),
                Event.is_cancelled.is_(False),
                Event.start_datetime < event.end_datetime,
                Event.end_datetime > event.start_datetime,
            )
            .execution_options(**{INCLUDE_RESTRICTED: True})
        )
        return {str(user_id) for user_id in rows.scalars()}

    async def _assert_no_overlap(
        self, event: Event, user_id: str, organization_id: str, override: bool
    ) -> None:
        if override:
            return
        overlap = await self._overlapping_night(event, user_id, organization_id)
        if overlap is not None:
            raise OverlappingSeat(
                f"This member is already on the crew for {overlap} at the same time."
            )

    async def _commit_seat(self, organization_id: str) -> None:
        try:
            await self.db.commit()
        except IntegrityError as exc:
            await self.db.rollback()
            # ux_event_apparatus_seats_event_user: the member took another seat
            # on this night in a request that committed first.
            raise ValueError("That member already has a seat on this night") from exc
        freed, self._places_freed = self._places_freed, set()
        for event_id in sorted(freed):
            await promote_after_sync(self.db, event_id, organization_id)

    async def claim_seat(
        self, event_id: str, seat_id: str, organization_id: str, user: User
    ) -> Optional[SeatOutcome]:
        """A member takes an open seat for themselves."""
        event = await self._get_event(event_id, organization_id, lock=True)
        if event is None:
            return None
        plan = await self._plan_row(event_id, organization_id)
        if plan is None:
            return None
        self._assert_night_open(event)
        if not plan.allow_self_signup:
            raise ValueError("Seats on this night are assigned by the coordinator")
        # Taking a seat and leaving one both close when the night starts
        # (AP2-25): from then on the crew is a record of who rode, which the
        # coordinator corrects.
        if _utc(event.start_datetime) <= datetime.now(dt_timezone.utc):
            raise ValueError(
                "This night has started, so seats can no longer be taken. "
                "Ask the coordinator to assign you."
            )

        seat = await self._locked_seat(event_id, seat_id, organization_id)
        if seat is None:
            return None
        if seat.user_id:
            if str(seat.user_id) == str(user.id):
                return SeatOutcome(warnings=[])
            raise ValueError("Someone else took that seat first")
        held = await self._locked_seat_of(event_id, str(user.id), organization_id)
        if held is not None:
            raise ValueError(
                f"You already have the {held.name} seat on this night. Leave it "
                "first to take a different one."
            )
        overlap = await self._overlapping_night(event, str(user.id), organization_id)
        if overlap is not None:
            raise ValueError(
                f"You are already on the crew for {overlap} at the same time. "
                "Give up that seat first, or ask the coordinator to assign you."
            )

        mine = await self._locked_pending(
            event_id, organization_id, user_id=str(user.id)
        )
        if plan.require_signup_approval and mine:
            if str(mine[0].seat_id) == str(seat.id):
                return SeatOutcome(warnings=[], requested=True)
            raise ValueError(
                "You already asked for another seat on this night. Withdraw "
                "that request first to ask for a different one."
            )

        warnings: List[Dict[str, Any]] = []
        if seat.seat_type == ApparatusEventSeatType.DRIVER.value:
            unit = await self._unit(seat.unit_id, organization_id)
            outcome = await self.evaluate_driver(
                event, plan, unit, str(user.id), organization_id
            )
            if not outcome["allowed"]:
                raise ValueError(outcome["blocked_reason"])
            warnings = list(outcome["warnings"])

        if plan.require_signup_approval:
            # The id is chosen here, not at flush, so it can be read after the
            # commit without reloading an expired row.
            request_id = generate_uuid()
            request = ApparatusEventSeatRequest(
                id=request_id,
                organization_id=str(organization_id),
                event_id=str(event_id),
                seat_id=str(seat.id),
                user_id=str(user.id),
                status=ApparatusEventSeatRequestStatus.PENDING.value,
                pending_user_id=str(user.id),
                requested_at=datetime.now(dt_timezone.utc),
            )
            self.db.add(request)
            try:
                await self.db.commit()
            except IntegrityError as exc:
                await self.db.rollback()
                # ux_apparatus_event_seat_requests_pending: a second request by
                # this member on this night committed first.
                raise ValueError(
                    "You already have a request waiting on this night"
                ) from exc
            self.new_request_ids.append(request_id)
            return SeatOutcome(warnings=warnings, requested=True)

        self._occupy(seat, str(user.id))
        seat.assignment_method = ApparatusEventSeatMethod.SELF_SIGNUP.value
        seat.assigned_by = str(user.id)
        seat.assigned_at = datetime.now(dt_timezone.utc)
        # Approval was switched off with requests still waiting: the member's
        # own one is moot now they have a seat, and anyone else waiting on
        # this seat has lost it.
        await self._close_requests(
            mine,
            ApparatusEventSeatRequestStatus.WITHDRAWN,
            None,
            str(user.id),
            notify=False,
        )
        await self._close_requests(
            await self._locked_pending(event_id, organization_id, seat_id=seat.id),
            ApparatusEventSeatRequestStatus.DECLINED,
            NOTE_SEAT_TAKEN,
            None,
        )
        await self._ensure_going(event_id, str(user.id), organization_id, str(user.id))
        await self._commit_seat(organization_id)
        return SeatOutcome(warnings=warnings)

    async def release_seat(
        self,
        event_id: str,
        seat_id: str,
        organization_id: str,
        actor: User,
        *,
        as_manager: bool,
    ) -> Optional[SeatOutcome]:
        """The occupant leaves their seat, or a coordinator clears it."""
        event = await self._get_event(event_id, organization_id, lock=True)
        if event is None:
            return None
        self._assert_night_open(event)
        seat = await self._locked_seat(event_id, seat_id, organization_id)
        if seat is None:
            return None
        if not seat.user_id:
            return SeatOutcome(warnings=[])
        if str(seat.user_id) != str(actor.id) and not as_manager:
            raise PermissionError("Only the coordinator can clear someone else's seat")
        if not as_manager and _utc(event.start_datetime) <= datetime.now(
            dt_timezone.utc
        ):
            raise ValueError(
                "This night has started, so you can no longer give up your "
                "seat. Ask the coordinator to change it."
            )
        await self._assert_not_checked_in(event_id, seat.user_id, organization_id)
        await self._vacate(seat, organization_id, str(actor.id))
        await self._commit_seat(organization_id)
        return SeatOutcome(warnings=[])

    async def assign_seat(
        self,
        event_id: str,
        seat_id: str,
        target_user_id: Optional[str],
        organization_id: str,
        actor: User,
        *,
        override_overlap: bool = False,
    ) -> Optional[SeatOutcome]:
        """A coordinator puts a member in a seat, moves them, or clears it.

        A member already seated elsewhere on the night is moved, not
        duplicated — that is what Swap means on the crew board.
        """
        if target_user_id is None:
            return await self.release_seat(
                event_id, seat_id, organization_id, actor, as_manager=True
            )
        event = await self._get_event(event_id, organization_id, lock=True)
        if event is None:
            return None
        plan = await self._plan_row(event_id, organization_id)
        if plan is None:
            return None
        self._assert_night_open(event)
        seat = await self._locked_seat(event_id, seat_id, organization_id)
        if seat is None:
            return None
        if seat.user_id and str(seat.user_id) == str(target_user_id):
            return SeatOutcome(warnings=[])

        target = (
            await self.db.execute(
                select(User).where(
                    User.id == str(target_user_id),
                    User.organization_id == str(organization_id),
                    User.deleted_at.is_(None),
                    User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                )
            )
        ).scalar_one_or_none()
        if target is None:
            raise ValueError("Invalid member")
        if event.is_restricted and not await EventAudienceService(
            self.db
        ).keep_audience(event, [target.id]):
            raise ValueError(NOT_IN_AUDIENCE)
        await self._assert_no_overlap(
            event, str(target.id), organization_id, override_overlap
        )

        warnings: List[Dict[str, Any]] = []
        if seat.seat_type == ApparatusEventSeatType.DRIVER.value:
            unit = await self._unit(seat.unit_id, organization_id)
            outcome = await self.evaluate_driver(
                event, plan, unit, str(target.id), organization_id
            )
            if not outcome["allowed"]:
                raise ValueError(outcome["blocked_reason"])
            warnings = list(outcome["warnings"])

        # Whoever is in the seat now gives it up, unless they are already on
        # the truck.
        await self._assert_not_checked_in(event_id, seat.user_id, organization_id)
        if seat.user_id:
            await self._vacate(seat, organization_id, str(actor.id))

        previous = await self._locked_seat_of(event_id, str(target.id), organization_id)
        if previous is not None and previous.id != seat.id:
            self._occupy(previous, None)
            previous.assignment_method = None
            previous.assigned_by = None
            previous.assigned_at = None
            self.released_seat_ids.append(str(previous.id))
            await self.db.flush()

        self._occupy(seat, str(target.id))
        seat.assignment_method = ApparatusEventSeatMethod.ASSIGNED.value
        seat.assigned_by = str(actor.id)
        seat.assigned_at = datetime.now(dt_timezone.utc)
        await self._settle_requests_for_fill(
            event_id, seat, str(target.id), organization_id, str(actor.id)
        )
        await self._ensure_going(
            event_id, str(target.id), organization_id, str(actor.id)
        )
        await self._commit_seat(organization_id)
        return SeatOutcome(warnings=warnings)

    # ------------------------------------------------------------------
    # Seat requests, on a night whose self sign-ups need approval
    # ------------------------------------------------------------------

    async def _locked_pending(
        self,
        event_id: str,
        organization_id: str,
        *,
        seat_id: Optional[str] = None,
        user_id: Optional[str] = None,
        seat_ids: Optional[Sequence[str]] = None,
    ) -> List[ApparatusEventSeatRequest]:
        """Waiting requests on a night, narrowed to a seat, a set of seats or a
        member, as a locking read (pitfall #27) oldest first."""
        query = select(ApparatusEventSeatRequest).where(
            ApparatusEventSeatRequest.event_id == str(event_id),
            ApparatusEventSeatRequest.organization_id == str(organization_id),
            ApparatusEventSeatRequest.status
            == ApparatusEventSeatRequestStatus.PENDING.value,
        )
        if seat_id is not None:
            query = query.where(ApparatusEventSeatRequest.seat_id == str(seat_id))
        if seat_ids is not None:
            if not seat_ids:
                return []
            query = query.where(
                ApparatusEventSeatRequest.seat_id.in_([str(i) for i in seat_ids])
            )
        if user_id is not None:
            query = query.where(ApparatusEventSeatRequest.user_id == str(user_id))
        result = await self.db.execute(
            # ``requested_at`` is to the second; the id only makes two requests
            # sent in the same second come back in a stable order.
            query.order_by(
                ApparatusEventSeatRequest.requested_at, ApparatusEventSeatRequest.id
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return list(result.scalars().all())

    async def _seat_names(self, seat_ids: Iterable[str]) -> Dict[str, str]:
        ids = sorted({str(i) for i in seat_ids})
        if not ids:
            return {}
        result = await self.db.execute(
            select(EventApparatusSeat.id, EventApparatusSeat.name).where(
                EventApparatusSeat.id.in_(ids)
            )
        )
        return {str(i): name for i, name in result.all()}

    async def _close_requests(
        self,
        requests: Sequence[ApparatusEventSeatRequest],
        status: ApparatusEventSeatRequestStatus,
        note: Optional[str],
        actor_id: Optional[str],
        *,
        notify: bool = True,
    ) -> None:
        """Decide *requests*; the member is emailed after commit unless
        *notify* is off (a member withdrawing their own needs no email)."""
        if not requests:
            return
        names = await self._seat_names(r.seat_id for r in requests)
        now = datetime.now(dt_timezone.utc)
        for request in requests:
            request.status = status.value
            request.pending_user_id = None
            request.decided_by = actor_id
            request.decided_at = now
            request.decision_note = note
            if notify:
                self.decisions.append(
                    RequestDecision(
                        request_id=str(request.id),
                        event_id=str(request.event_id),
                        user_id=str(request.user_id),
                        seat_name=names.get(str(request.seat_id), "crew"),
                        status=status.value,
                        note=note,
                    )
                )
        await self.db.flush()

    async def _settle_requests_for_fill(
        self,
        event_id: str,
        seat: EventApparatusSeat,
        member_id: str,
        organization_id: str,
        actor_id: str,
    ) -> None:
        """A coordinator filled *seat* with *member_id*: everyone else waiting
        on it has lost it, and the member's own waiting request is answered —
        yes if it was for this seat, otherwise no, with the seat they got."""
        own = await self._locked_pending(event_id, organization_id, user_id=member_id)
        same = [r for r in own if str(r.seat_id) == str(seat.id)]
        other = [r for r in own if str(r.seat_id) != str(seat.id)]
        await self._close_requests(
            same, ApparatusEventSeatRequestStatus.APPROVED, None, actor_id
        )
        await self._close_requests(
            other,
            ApparatusEventSeatRequestStatus.DECLINED,
            f"The coordinator gave you the {seat.name} seat instead.",
            actor_id,
        )
        await self._close_requests(
            await self._locked_pending(event_id, organization_id, seat_id=seat.id),
            ApparatusEventSeatRequestStatus.DECLINED,
            NOTE_SEAT_TAKEN,
            actor_id,
        )

    async def _locked_request(
        self, event_id: str, request_id: str, organization_id: str
    ) -> Optional[ApparatusEventSeatRequest]:
        result = await self.db.execute(
            select(ApparatusEventSeatRequest)
            .where(
                ApparatusEventSeatRequest.id == str(request_id),
                ApparatusEventSeatRequest.event_id == str(event_id),
                ApparatusEventSeatRequest.organization_id == str(organization_id),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    @staticmethod
    def _assert_waiting(request: ApparatusEventSeatRequest) -> None:
        if request.status != ApparatusEventSeatRequestStatus.PENDING.value:
            raise ValueError("That request has already been answered")

    async def approve_request(
        self,
        event_id: str,
        request_id: str,
        organization_id: str,
        actor: User,
        *,
        override_overlap: bool = False,
    ) -> Optional[SeatOutcome]:
        """Put the member in the seat they asked for. Everyone else waiting on
        that seat is declined in the same transaction."""
        event = await self._get_event(event_id, organization_id, lock=True)
        if event is None:
            return None
        plan = await self._plan_row(event_id, organization_id)
        if plan is None:
            return None
        request = await self._locked_request(event_id, request_id, organization_id)
        if request is None:
            return None
        self._assert_waiting(request)
        self._assert_night_open(event)
        if _utc(event.start_datetime) <= datetime.now(dt_timezone.utc):
            raise ValueError("This night has already started")
        seat = await self._locked_seat(event_id, request.seat_id, organization_id)
        if seat is None:
            return None
        if seat.user_id:
            raise ValueError(
                f"The {seat.name} seat is already filled. Decline this request, "
                "or clear the seat first."
            )
        member = (
            await self.db.execute(
                select(User.id).where(
                    User.id == str(request.user_id),
                    User.organization_id == str(organization_id),
                    User.deleted_at.is_(None),
                    User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                )
            )
        ).scalar_one_or_none()
        if member is None:
            raise ValueError("This member is no longer active. Decline the request.")
        held = await self._locked_seat_of(
            event_id, str(request.user_id), organization_id
        )
        if held is not None:
            raise ValueError(
                f"This member already has the {held.name} seat on this night."
            )
        await self._assert_no_overlap(
            event, str(request.user_id), organization_id, override_overlap
        )

        warnings: List[Dict[str, Any]] = []
        if seat.seat_type == ApparatusEventSeatType.DRIVER.value:
            unit = await self._unit(seat.unit_id, organization_id)
            outcome = await self.evaluate_driver(
                event, plan, unit, str(request.user_id), organization_id
            )
            if not outcome["allowed"]:
                raise ValueError(outcome["blocked_reason"])
            warnings = list(outcome["warnings"])

        self._occupy(seat, str(request.user_id))
        # The member chose the seat; the coordinator only agreed to it.
        seat.assignment_method = ApparatusEventSeatMethod.SELF_SIGNUP.value
        seat.assigned_by = str(actor.id)
        seat.assigned_at = datetime.now(dt_timezone.utc)
        await self._settle_requests_for_fill(
            event_id, seat, str(request.user_id), organization_id, str(actor.id)
        )
        await self._ensure_going(
            event_id, str(request.user_id), organization_id, str(actor.id)
        )
        await self._commit_seat(organization_id)
        return SeatOutcome(warnings=warnings)

    async def decline_request(
        self,
        event_id: str,
        request_id: str,
        organization_id: str,
        actor: User,
        note: Optional[str],
    ) -> Optional[SeatOutcome]:
        """Say no. Allowed on a cancelled or finalized night too, so a
        coordinator can always clear what is waiting."""
        event = await self._get_event(event_id, organization_id, lock=True)
        if event is None:
            return None
        request = await self._locked_request(event_id, request_id, organization_id)
        if request is None:
            return None
        self._assert_waiting(request)
        await self._close_requests(
            [request], ApparatusEventSeatRequestStatus.DECLINED, note, str(actor.id)
        )
        await self.db.commit()
        return SeatOutcome(warnings=[])

    async def withdraw_request(
        self, event_id: str, request_id: str, organization_id: str, user: User
    ) -> Optional[SeatOutcome]:
        """The member takes back their own request. Another member's request
        reads as not found, so its id tells the caller nothing."""
        event = await self._get_event(event_id, organization_id, lock=True)
        if event is None:
            return None
        request = await self._locked_request(event_id, request_id, organization_id)
        if request is None or str(request.user_id) != str(user.id):
            return None
        self._assert_waiting(request)
        await self._close_requests(
            [request],
            ApparatusEventSeatRequestStatus.WITHDRAWN,
            None,
            str(user.id),
            notify=False,
        )
        await self.db.commit()
        return SeatOutcome(warnings=[])

    async def pending_requests(
        self, event_id: str, organization_id: str
    ) -> List[ApparatusEventSeatRequest]:
        """A night's waiting requests, oldest first, for the crew board."""
        result = await self.db.execute(
            select(ApparatusEventSeatRequest)
            .where(
                ApparatusEventSeatRequest.event_id == str(event_id),
                ApparatusEventSeatRequest.organization_id == str(organization_id),
                ApparatusEventSeatRequest.status
                == ApparatusEventSeatRequestStatus.PENDING.value,
            )
            .order_by(
                ApparatusEventSeatRequest.requested_at, ApparatusEventSeatRequest.id
            )
        )
        return list(result.scalars().all())

    async def lapse_unanswered_requests(self, organization_id: str) -> int:
        """Close every request still waiting on a night that has started,
        been cancelled or had its attendance finalized. Commits.

        Stamp, then send (pitfall #36): the status change commits before the
        caller emails anyone, and only a request still ``pending`` is picked
        up, so a second run finds nothing and cannot email a member twice. A
        crash between the commit and the email costs that member the notice;
        the crew card shows the request is gone either way.
        """
        now = datetime.now(dt_timezone.utc)
        rows = (
            await self.db.execute(
                select(ApparatusEventSeatRequest, Event)
                .join(Event, Event.id == ApparatusEventSeatRequest.event_id)
                .where(
                    ApparatusEventSeatRequest.organization_id == str(organization_id),
                    ApparatusEventSeatRequest.status
                    == ApparatusEventSeatRequestStatus.PENDING.value,
                    Event.organization_id == str(organization_id),
                    or_(
                        Event.start_datetime <= now,
                        Event.is_cancelled.is_(True),
                        Event.attendance_finalized_at.is_not(None),
                    ),
                )
                .with_for_update(of=ApparatusEventSeatRequest)
            )
        ).all()
        for request, event in rows:
            if event.is_cancelled:
                note = NOTE_NIGHT_CANCELLED
            elif _utc(event.start_datetime) <= now:
                note = NOTE_NIGHT_STARTED
            else:
                note = NOTE_NIGHT_FINALIZED
            await self._close_requests(
                [request], ApparatusEventSeatRequestStatus.LAPSED, note, None
            )
        if rows:
            await self.db.commit()
        return len(rows)

    # ------------------------------------------------------------------
    # The template editor's pick-lists
    # ------------------------------------------------------------------

    async def editor_options(self, organization_id: str) -> Dict[str, Any]:
        """Apparatus and Admin Hours categories a coordinator can pick.

        Served here rather than from ``/apparatus`` and ``/admin-hours``:
        those need ``apparatus.view`` and an Admin Hours grant, and a
        coordinator who runs outreach need hold neither.
        """
        apparatus = (
            await self.db.execute(
                select(Apparatus)
                .options(
                    selectinload(Apparatus.required_evoc_level),
                    selectinload(Apparatus.status_record),
                )
                .where(
                    Apparatus.organization_id == str(organization_id),
                    Apparatus.is_archived.is_(False),
                )
                .order_by(Apparatus.unit_number)
            )
        ).scalars()
        categories = (
            await self.db.execute(
                select(AdminHoursCategory.id, AdminHoursCategory.name)
                .where(
                    AdminHoursCategory.organization_id == str(organization_id),
                    AdminHoursCategory.is_active.is_(True),
                )
                .order_by(AdminHoursCategory.name)
            )
        ).all()
        return {
            "apparatus": [
                {
                    "id": str(unit.id),
                    "unit_number": unit.unit_number,
                    "name": unit.name,
                    "required_evoc_level_name": (
                        unit.required_evoc_level.name
                        if unit.required_evoc_level
                        else None
                    ),
                    "status_name": (
                        unit.status_record.name if unit.status_record else None
                    ),
                    "is_available": (
                        unit.status_record.is_available if unit.status_record else True
                    ),
                }
                for unit in apparatus
            ],
            "categories": [
                {"id": str(category_id), "name": name}
                for category_id, name in categories
            ],
            # A night with no category of its own is credited through its event
            # type's mapping; the editor warns when neither would credit the
            # crew's hours.
            "mapped_event_types": await AdminHoursService(self.db).mapped_event_types(
                organization_id
            ),
        }

    # ------------------------------------------------------------------
    # Assignment pickers
    # ------------------------------------------------------------------

    async def assignable_members(self, organization_id: str) -> List[Tuple[str, str]]:
        result = await self.db.execute(
            select(User)
            .where(
                User.organization_id == str(organization_id),
                User.deleted_at.is_(None),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
            )
            .order_by(User.last_name, User.first_name)
        )
        return [
            (
                str(u.id),
                format_display_name(u.first_name, u.last_name, u.preferred_name),
            )
            for u in result.scalars().all()
        ]

    async def driver_candidates(
        self, event_id: str, unit_id: str, organization_id: str
    ) -> Optional[Tuple[EventApparatusPlan, EventApparatusUnit, List[Dict[str, Any]]]]:
        """Members with a reason to be considered for the Driver seat, each
        judged by the real rule.

        Considered: anyone holding a current operator certification or an
        approved driver exception. That narrows who is *evaluated*; the verdict
        on each is ``evaluate_driver``'s, so this list cannot say yes where the
        seat write would say no. A member outside it can still be picked from
        the full roster, and the write judges them the same way.
        """
        night = await self.get_night(event_id, organization_id)
        if night is None:
            return None
        event, plan = night
        unit = next((u for u in plan.units if str(u.id) == str(unit_id)), None)
        if unit is None:
            return None
        on_date = await self._event_local_date(event, organization_id)

        certified = select(ApparatusOperator.user_id).where(
            ApparatusOperator.organization_id == str(organization_id),
            ApparatusOperator.is_active.is_(True),
            ApparatusOperator.is_certified.is_(True),
            ApparatusOperator.evoc_level_id.is_not(None),
        )
        excepted = select(DriverException.user_id).where(
            DriverException.organization_id == str(organization_id),
            DriverException.status == DriverExceptionStatus.APPROVED,
            DriverException.valid_from <= on_date,
            DriverException.valid_until >= on_date,
            or_(
                DriverException.apparatus_id.is_(None),
                DriverException.apparatus_id == str(unit.apparatus_id),
            ),
        )
        result = await self.db.execute(
            select(User)
            .where(
                User.organization_id == str(organization_id),
                User.deleted_at.is_(None),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                or_(User.id.in_(certified), User.id.in_(excepted)),
            )
            .order_by(User.last_name, User.first_name)
        )
        candidates = []
        for member in result.scalars().all():
            outcome = await self.evaluate_driver(
                event, plan, unit, str(member.id), organization_id
            )
            exception = outcome.get("exception")
            candidates.append(
                {
                    "user_id": str(member.id),
                    "name": format_display_name(
                        member.first_name, member.last_name, member.preferred_name
                    ),
                    "allowed": outcome["allowed"],
                    "blocked_reason": outcome["blocked_reason"],
                    "warnings": outcome["warnings"],
                    "exception_valid_until": (
                        exception.valid_until.isoformat() if exception else None
                    ),
                }
            )
        candidates.sort(key=lambda c: (not c["allowed"], c["name"].casefold()))
        return plan, unit, candidates

    # ------------------------------------------------------------------
    # Editing one night's plan
    # ------------------------------------------------------------------

    async def update_night_plan(
        self,
        event_id: str,
        data: NightPlanUpdate,
        organization_id: str,
    ) -> Optional[List[ApparatusConflict]]:
        """Reshape one night — seats added or removed, an apparatus swapped —
        without touching its template or its sibling nights.

        A filled seat is kept by naming its id; leaving a filled seat out is
        refused rather than silently dropping someone from the crew. Returns
        the conflicts the new apparatus line-up has, as warnings: the night is
        already on the calendar, so there is nothing to hold back.
        """
        event = await self._get_event(event_id, organization_id, lock=True)
        if event is None:
            return None
        plan = await self.get_plan(event_id, organization_id)
        if plan is None:
            return None
        self._assert_night_open(event)
        await self._lock_night_seats(event_id, organization_id)
        apparatus = await self._assert_apparatus(
            [unit.apparatus_id for unit in data.units],
            organization_id,
            already_on_night=[str(unit.apparatus_id) for unit in plan.units],
        )
        await self._assert_category(data.admin_hours_category_id, organization_id)

        existing_units = {str(u.id): u for u in plan.units}
        existing_seats = {str(s.id): s for u in plan.units for s in u.seats}
        kept_seat_ids = {
            seat.id for unit in data.units for seat in unit.seats if seat.id
        }
        unknown = [s for s in kept_seat_ids if s not in existing_seats] + [
            u.id for u in data.units if u.id and u.id not in existing_units
        ]
        if unknown:
            raise ValueError("Seat not found")
        for seat_id, seat in existing_seats.items():
            if seat.user_id and seat_id not in kept_seat_ids:
                # The seat, not the member: a name of any length would push
                # the refusal past safe_error_detail's limit.
                raise ValueError(
                    f"Someone is in the {seat.name} seat. Move or clear them "
                    "before removing it."
                )

        plan.evoc_mode = _value(data.evoc_mode)
        plan.allow_self_signup = data.allow_self_signup
        if data.require_signup_approval is not None:
            plan.require_signup_approval = data.require_signup_approval
        plan.show_on_schedule = data.show_on_schedule
        plan.admin_hours_category_id = data.admin_hours_category_id

        # A unit is one apparatus on one night, unique on the pair, and carries
        # nothing else a member could lose: every seat is re-pointed below from
        # the payload. So a spec takes the row already holding its apparatus,
        # and only a row whose apparatus no spec asks for is renamed. Renaming
        # onto an apparatus another row still held is what made a swap, or a
        # unit replaced on the same apparatus, collide on the key.
        holding = {str(u.apparatus_id): u for u in plan.units}
        wanted = {str(spec.apparatus_id) for spec in data.units}
        claimed: set = set()

        def _unit_for(unit_spec) -> Optional[EventApparatusUnit]:
            row = holding.get(str(unit_spec.apparatus_id))
            if row is None and unit_spec.id:
                own = existing_units.get(unit_spec.id)
                if own is not None and str(own.apparatus_id) not in wanted:
                    row = own
            if row is not None and str(row.id) in claimed:
                return None
            return row

        kept_unit_ids = set()
        for unit_index, unit_spec in enumerate(data.units):
            unit = _unit_for(unit_spec)
            if unit is None:
                unit = EventApparatusUnit(
                    organization_id=str(organization_id),
                    plan_id=plan.id,
                    event_id=event.id,
                    apparatus_id=unit_spec.apparatus_id,
                )
                plan.units.append(unit)
            unit.apparatus_id = unit_spec.apparatus_id
            unit.sort_order = unit_index
            await self.db.flush()
            claimed.add(str(unit.id))
            kept_unit_ids.add(str(unit.id))
            for seat_index, seat_spec in enumerate(unit_spec.seats):
                seat_row = existing_seats.get(seat_spec.id) if seat_spec.id else None
                if seat_row is None:
                    seat_row = EventApparatusSeat(
                        organization_id=str(organization_id),
                        event_id=event.id,
                        unit_id=unit.id,
                        name=seat_spec.name,
                    )
                    self.db.add(seat_row)
                # Through the relationship, not the column: that takes the seat
                # out of its old unit's collection too, so dropping that unit
                # below does not cascade-delete a seat — and its occupant —
                # the payload moved here.
                seat_row.unit = unit
                seat_row.name = seat_spec.name
                seat_row.seat_type = _value(seat_spec.seat_type)
                seat_row.note = seat_spec.note
                seat_row.is_essential = seat_spec.is_essential
                seat_row.sort_order = seat_index

        await self.db.flush()
        await self._close_requests(
            await self._locked_pending(
                event_id,
                organization_id,
                seat_ids=[i for i in existing_seats if i not in kept_seat_ids],
            ),
            ApparatusEventSeatRequestStatus.DECLINED,
            NOTE_SEAT_REMOVED,
            None,
        )
        for seat_id, seat in existing_seats.items():
            if seat_id not in kept_seat_ids:
                await self.db.delete(seat)
        for unit_id, unit in existing_units.items():
            if unit_id not in kept_unit_ids:
                await self.db.delete(unit)
        await self.db.flush()

        # Every filled Driver seat is judged again against the night as it now
        # stands: a seat retyped as Driver, moved to another apparatus, or a
        # mode tightened from "don't check" to "enforce" can each leave
        # someone behind a wheel the rule would not let them take.
        plan = await self.get_plan(event_id, organization_id)
        if plan is None:
            return None
        units_by_id = {str(u.id): u for u in plan.units}
        for unit in units_by_id.values():
            for seat in unit.seats:
                if (
                    seat.user_id
                    and seat.seat_type == ApparatusEventSeatType.DRIVER.value
                ):
                    outcome = await self.evaluate_driver(
                        event, plan, unit, str(seat.user_id), organization_id
                    )
                    if not outcome["allowed"]:
                        raise ValueError(outcome["blocked_reason"])

        night = _event_window(event.start_datetime, event.end_datetime)
        conflicts = await self.find_conflicts(
            organization_id, apparatus, [night], exclude_event_ids=[str(event.id)]
        )
        await self.db.commit()
        return conflicts

    # ------------------------------------------------------------------
    # Lists
    # ------------------------------------------------------------------

    async def crew_summary(
        self, organization_id: str, event_ids: List[str]
    ) -> Tuple[Dict[str, Tuple[int, int]], Dict[str, List[str]]]:
        """``(filled, total)`` crew seats, and the unit numbers in order, per event.

        The nights lists and the Outreach Overview both report a crew's fill,
        so both read it here. An event with no seats is absent from the first
        map and one with no units from the second.
        """
        if not event_ids:
            return {}, {}
        seat_counts = {
            str(event_id): (int(filled), int(total))
            for event_id, filled, total in (
                await self.db.execute(
                    select(
                        EventApparatusSeat.event_id,
                        func.count(EventApparatusSeat.user_id),
                        func.count(EventApparatusSeat.id),
                    )
                    .where(
                        EventApparatusSeat.organization_id == str(organization_id),
                        EventApparatusSeat.event_id.in_(event_ids),
                    )
                    .group_by(EventApparatusSeat.event_id)
                )
            ).all()
        }
        units: Dict[str, List[str]] = {}
        for event_id, unit_number in (
            await self.db.execute(
                select(EventApparatusUnit.event_id, Apparatus.unit_number)
                .join(Apparatus, Apparatus.id == EventApparatusUnit.apparatus_id)
                .where(
                    EventApparatusUnit.organization_id == str(organization_id),
                    EventApparatusUnit.event_id.in_(event_ids),
                )
                .order_by(EventApparatusUnit.sort_order)
            )
        ).all():
            units.setdefault(str(event_id), []).append(unit_number)
        return seat_counts, units

    async def essential_summary(
        self, organization_id: str, event_ids: List[str]
    ) -> Dict[str, Tuple[int, int]]:
        """``(filled, total)`` essential seats per event; absent with no seats.

        Apart from ``crew_summary`` so its other reader, the Outreach Overview,
        keeps the shape it was written against."""
        if not event_ids:
            return {}
        filled, total = _essential_counts()
        rows = await self.db.execute(
            select(EventApparatusSeat.event_id, filled, total)
            .where(
                EventApparatusSeat.organization_id == str(organization_id),
                EventApparatusSeat.event_id.in_(event_ids),
            )
            .group_by(EventApparatusSeat.event_id)
        )
        return {
            str(event_id): (int(f or 0), int(t or 0)) for event_id, f, t in rows.all()
        }

    async def _night_rows(
        self, organization_id: str, *conditions: Any, order_desc: bool = False
    ) -> List[Dict[str, Any]]:
        order = Event.start_datetime.desc() if order_desc else Event.start_datetime
        result = await self.db.execute(
            select(Event, EventApparatusPlan)
            .join(EventApparatusPlan, EventApparatusPlan.event_id == Event.id)
            .where(
                Event.organization_id == str(organization_id),
                EventApparatusPlan.organization_id == str(organization_id),
                *conditions,
            )
            .order_by(order)
            .limit(200)
        )
        rows = result.all()
        if not rows:
            return []
        event_ids = [str(event.id) for event, _plan in rows]
        seat_counts, units = await self.crew_summary(organization_id, event_ids)
        essential = await self.essential_summary(organization_id, event_ids)
        checked_in = {
            str(event_id): int(count)
            for event_id, count in (
                await self.db.execute(
                    select(EventRSVP.event_id, func.count(EventRSVP.id))
                    .where(
                        EventRSVP.organization_id == str(organization_id),
                        EventRSVP.event_id.in_(event_ids),
                        EventRSVP.checked_in.is_(True),
                    )
                    .group_by(EventRSVP.event_id)
                )
            ).all()
        }
        waiting = {
            str(event_id): int(count)
            for event_id, count in (
                await self.db.execute(
                    select(
                        ApparatusEventSeatRequest.event_id,
                        func.count(ApparatusEventSeatRequest.id),
                    )
                    .where(
                        ApparatusEventSeatRequest.organization_id
                        == str(organization_id),
                        ApparatusEventSeatRequest.event_id.in_(event_ids),
                        ApparatusEventSeatRequest.status
                        == ApparatusEventSeatRequestStatus.PENDING.value,
                    )
                    .group_by(ApparatusEventSeatRequest.event_id)
                )
            ).all()
        }
        names = await self.template_names(
            organization_id, [plan.template_id for _event, plan in rows]
        )
        out = []
        for event, plan in rows:
            filled, total = seat_counts.get(str(event.id), (0, 0))
            essential_filled, essential_total = essential.get(str(event.id), (0, 0))
            out.append(
                {
                    "event": event,
                    "plan": plan,
                    "event_id": str(event.id),
                    "title": event.title,
                    "start_datetime": _utc(event.start_datetime),
                    "end_datetime": _utc(event.end_datetime),
                    "template_name": names.get(str(plan.template_id)),
                    "unit_numbers": units.get(str(event.id), []),
                    "filled": filled,
                    "total": total,
                    "essential_filled": essential_filled,
                    "essential_total": essential_total,
                    "is_cancelled": bool(event.is_cancelled),
                    "attendance_finalized": attendance_is_finalized(event),
                    "checked_in": checked_in.get(str(event.id), 0),
                    "pending_requests": waiting.get(str(event.id), 0),
                }
            )
        return out

    async def list_nights(
        self, organization_id: str, scope: str
    ) -> List[Dict[str, Any]]:
        """The coordinator's nights: ``upcoming``, ``needs_confirmation`` (over,
        not cancelled, attendance not yet finalized) or ``past``, which also
        holds every cancelled night, its date passed or not: it is on neither
        of the other two."""
        now = datetime.now(dt_timezone.utc)
        if scope == "upcoming":
            return await self._night_rows(
                organization_id,
                Event.end_datetime >= now,
                Event.is_cancelled.is_(False),
            )
        if scope == "needs_confirmation":
            rows = await self._night_rows(
                organization_id,
                Event.end_datetime < now,
                Event.is_cancelled.is_(False),
                Event.attendance_finalized_at.is_(None),
                order_desc=True,
            )
            return [row for row in rows if not row["attendance_finalized"]]
        if scope == "past":
            return await self._night_rows(
                organization_id,
                or_(
                    Event.is_cancelled.is_(True),
                    and_(
                        Event.end_datetime < now,
                        Event.attendance_finalized_at.is_not(None),
                    ),
                ),
                order_desc=True,
            )
        raise ValueError("Unknown list")

    async def calendar(
        self,
        organization_id: str,
        start: datetime,
        end: datetime,
        viewer_id: str,
    ) -> List[Dict[str, Any]]:
        """Nights shown on the scheduling calendar, read-only. Drafts,
        cancelled nights and plans that opted out are left off."""
        start, end = _utc(start), _utc(end)
        if end <= start:
            raise ValueError("The range must end after it starts")
        if end - start > timedelta(days=MAX_CALENDAR_RANGE_DAYS):
            raise ValueError(f"The range can be at most {MAX_CALENDAR_RANGE_DAYS} days")
        rows = await self._night_rows(
            organization_id,
            EventApparatusPlan.show_on_schedule.is_(True),
            Event.is_cancelled.is_(False),
            Event.is_draft.is_(False),
            and_(Event.start_datetime < end, Event.end_datetime > start),
        )
        if not rows:
            return []
        mine = {
            str(event_id)
            for event_id in (
                await self.db.execute(
                    select(EventApparatusSeat.event_id).where(
                        EventApparatusSeat.organization_id == str(organization_id),
                        EventApparatusSeat.user_id == str(viewer_id),
                        EventApparatusSeat.event_id.in_([r["event_id"] for r in rows]),
                    )
                )
            ).scalars()
        }
        for row in rows:
            row["is_mine"] = row["event_id"] in mine
        return rows
