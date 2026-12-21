"""Progress on event count requirements: "3 outreach events a year".

Owner decisions, 2026-12-19. A compliance profile lists the requirements
(``ComplianceProfile.event_count_requirements``, shape in
``app/utils/event_count_requirements``); this service counts each member's
check-ins against them and names the events that counted. Nothing is stored:
the count is the check-ins, so a check-in added or removed shows at once.

**Which profile.** The one that grades the member's training, when it sets
event count requirements, otherwise the highest-priority matching profile
that does: the rule admin hours targets follow
(``training_compliance.admin_hours_profile``), through the same
``matching_profiles``, so a member never sits under one profile for training
and another for events by accident.

**What counts.** A department event, not cancelled, starting inside the
period on the department's calendar, whose type is one the requirement names
or whose custom category is one it names, and at which the member's
attendance is validated: checked in, or an officer's recorded check-in. That
is the evaluation's "Events attended" rule
(``EvaluationDataService._attended_event_ids``), less drafts: a draft has not
been announced, and the member could not open the event it would list. Time on an outreach signup
sheet is mirrored onto the member's RSVP for the event the sheet staffs
(``outreach_sheet_credit``), so it counts here without a rule of its own.

**Members who joined during the period** owe the share of the target the
department chose for the requirement; see ``prorated_target``.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.event_audience import INCLUDE_RESTRICTED, PRIVATE_MEETING_TITLE
from app.models.compliance_config import ComplianceConfig, ComplianceProfile
from app.models.event import Event, EventRSVP
from app.models.user import ACTIVE_ACCOUNT_STATUSES, User
from app.schemas.event_count_requirement import (
    CountedEvent,
    EventCountProgress,
    EventCountRequirementOption,
    EventCountRoster,
    EventCountRosterRow,
    EventCountStatus,
)
from app.services.training_compliance import matching_profiles, member_join_date
from app.utils.event_count_requirements import (
    period_bounds,
    periods_overlapping,
    prorated_target,
)
from app.utils.org_timezone import (
    local_date,
    local_range_utc,
    resolve_scheduling_timezone,
    today_in,
)

#: The longest range one call counts, in calendar years. Attendance is read
#: once per requirement for the whole range, so the work grows with the
#: range's length and not with how many periods it touches; a calendar year
#: of monthly requirements resetting mid-month is 13 periods each and is
#: answered (Codex and Devin reviews, 2026-12-20).
MAX_RANGE_YEARS = 5


def _range_too_long(start: date, end: date) -> bool:
    """Whether ``start`` to ``end`` (inclusive) is longer than
    ``MAX_RANGE_YEARS`` calendar years. Counted by anniversary rather than
    days, so five years holding two leap days still fit; a start on
    February 29 has its anniversary on March 1."""
    year = start.year + MAX_RANGE_YEARS
    try:
        anniversary = start.replace(year=year)
    except ValueError:
        anniversary = date(year, 3, 1)
    return end >= anniversary


@dataclass
class MemberStanding:
    member: User
    profile: ComplianceProfile
    progress: EventCountProgress


class EventCountRequirementNotFound(Exception):
    """No active profile of the department carries the requirement id."""


def event_count_profile(
    member: User, profiles: Sequence[ComplianceProfile]
) -> Optional[ComplianceProfile]:
    """The profile a member's event count requirements come from.

    ``member.positions`` must be loaded.
    """
    matched = matching_profiles(member, profiles)
    if matched and matched[0].event_count_requirements:
        return matched[0]
    return next((p for p in matched if p.event_count_requirements), None)


def _status(
    attended: int, target: int, period_end: date, today: date
) -> EventCountStatus:
    if target <= 0:
        return "not_applicable"
    if attended >= target:
        return "met"
    return "not_met" if period_end < today else "in_progress"


class EventCountRequirementService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def _profiles(self, organization_id: str) -> List[ComplianceProfile]:
        config = (
            (
                await self.db.execute(
                    select(ComplianceConfig)
                    .options(selectinload(ComplianceConfig.profiles))
                    .where(ComplianceConfig.organization_id == organization_id)
                )
            )
            .scalars()
            .first()
        )
        return list(config.profiles) if config else []

    async def _counted_events(
        self,
        organization_id: str,
        user_ids: Iterable[str],
        requirement: Dict[str, Any],
        start: date,
        end: date,
        tz: Any,
    ) -> Dict[str, List[CountedEvent]]:
        """The events each member's validated attendance counts, oldest
        first."""
        ids = [str(u) for u in user_ids]
        types = list(requirement.get("event_types") or [])
        categories = list(requirement.get("custom_categories") or [])
        if not ids or not (types or categories):
            return {}
        start_utc, end_utc = local_range_utc(start, end, tz)
        kinds = []
        if types:
            kinds.append(Event.event_type.in_(types))
        if categories:
            kinds.append(Event.custom_category.in_(categories))
        rows = (
            await self.db.execute(
                select(
                    EventRSVP.user_id,
                    Event.id,
                    Event.title,
                    Event.start_datetime,
                    Event.event_type,
                    Event.custom_category,
                )
                .join(Event, Event.id == EventRSVP.event_id)
                .where(
                    Event.organization_id == organization_id,
                    EventRSVP.organization_id == organization_id,
                    EventRSVP.user_id.in_(ids),
                    Event.is_cancelled.is_(False),
                    # A draft has not been announced: members cannot open it,
                    # so listing it here would leak its title and date.
                    Event.is_draft.isnot(True),
                    Event.start_datetime >= start_utc,
                    Event.start_datetime < end_utc,
                    or_(*kinds),
                    or_(
                        EventRSVP.checked_in.is_(True),
                        EventRSVP.override_check_in_at.isnot(None),
                    ),
                )
                .order_by(Event.start_datetime, Event.id)
                # Attendance counts whoever is reading: a member who leaves a
                # restricted meeting's audience keeps the credit they earned,
                # and an officer outside it sees the same total the member
                # does. Only the meeting's name is held back, below.
                .execution_options(**{INCLUDE_RESTRICTED: True})
            )
        ).all()
        hidden = await self._hidden_event_ids({str(r[1]) for r in rows})
        out: Dict[str, List[CountedEvent]] = {}
        seen: set[Tuple[str, str]] = set()
        for user_id, event_id, title, starts, kind, category in rows:
            # The UTC bounds are the local days' edges, so this only guards
            # against a member somehow holding two RSVPs for one event.
            if (str(user_id), str(event_id)) in seen:
                continue
            if not start <= local_date(starts, tz) <= end:
                continue
            seen.add((str(user_id), str(event_id)))
            out.setdefault(str(user_id), []).append(
                CountedEvent(
                    event_id=str(event_id),
                    title=(PRIVATE_MEETING_TITLE if str(event_id) in hidden else title),
                    start_datetime=starts,
                    event_type=str(getattr(kind, "value", kind)),
                    custom_category=category,
                )
            )
        return out

    async def _hidden_event_ids(self, event_ids: set[str]) -> set[str]:
        """Those of ``event_ids`` the current viewer cannot see. The query
        runs under the visibility rule, so it returns only the visible ones.
        """
        if not event_ids:
            return set()
        visible = set(
            (
                await self.db.execute(
                    select(Event.id).where(Event.id.in_(sorted(event_ids)))
                )
            )
            .scalars()
            .all()
        )
        return event_ids - {str(v) for v in visible}

    async def _member(self, organization_id: str, user_id: str) -> Optional[User]:
        return (
            await self.db.execute(
                select(User)
                .options(selectinload(User.positions))
                .where(
                    User.id == user_id,
                    User.organization_id == organization_id,
                    User.deleted_at.is_(None),
                )
            )
        ).scalar_one_or_none()

    async def _current_members(self, organization_id: str) -> List[User]:
        return list(
            (
                await self.db.execute(
                    select(User)
                    .options(selectinload(User.positions))
                    .where(
                        User.organization_id == organization_id,
                        User.deleted_at.is_(None),
                        User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                    )
                    .order_by(User.last_name, User.first_name, User.id)
                )
            )
            .scalars()
            .all()
        )

    async def standings(
        self,
        organization_id: str,
        start: date,
        end: date,
        members: Optional[Sequence[User]] = None,
        requirement_id: Optional[str] = None,
    ) -> List[MemberStanding]:
        """Each member's standing on each requirement that applies to them,
        for every period of it that shares a day with ``start`` to ``end``.

        ``members`` defaults to the department's current members; each must
        have ``positions`` loaded. One attendance query per requirement for
        the whole range, whatever the number of members or periods. Ordered by requirement, period and
        then the order of ``members``.
        """
        profiles = await self._profiles(organization_id)
        if members is None:
            members = await self._current_members(organization_id)
        by_profile: Dict[str, List[User]] = {}
        owners: Dict[str, ComplianceProfile] = {}
        for member in members:
            profile = event_count_profile(member, profiles)
            if profile is not None:
                by_profile.setdefault(profile.id, []).append(member)
                owners[profile.id] = profile
        if not by_profile:
            return []
        if _range_too_long(start, end):
            raise ValueError("Choose a range of five years or less")
        # Every requirement and its periods, settled before the first query
        # so a range periods_overlapping refuses is refused rather than
        # half-run.
        plan: List[Tuple[str, Dict[str, Any], List[Tuple[date, date]]]] = []
        for profile_id in by_profile:
            for requirement in owners[profile_id].event_count_requirements or []:
                if requirement_id and str(requirement.get("id")) != requirement_id:
                    continue
                periods = periods_overlapping(requirement, start, end)
                plan.append((profile_id, requirement, periods))
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        today = today_in(tz)
        out: List[MemberStanding] = []
        for profile_id, requirement, periods in plan:
            group = by_profile[profile_id]
            profile = owners[profile_id]
            counted = await self._counted_events(
                organization_id,
                [m.id for m in group],
                requirement,
                periods[0][0],
                periods[-1][1],
                tz,
            )
            for p_start, p_end in periods:
                for member in group:
                    target, prorated = self._target(
                        requirement, p_start, p_end, member_join_date(member)
                    )
                    events = [
                        e
                        for e in counted.get(str(member.id), [])
                        if p_start <= local_date(e.start_datetime, tz) <= p_end
                    ]
                    out.append(
                        MemberStanding(
                            member=member,
                            profile=profile,
                            progress=self._progress(
                                requirement,
                                profile,
                                p_start,
                                p_end,
                                target,
                                prorated,
                                events,
                                today,
                            ),
                        )
                    )
        return out

    async def member_standings(
        self, organization_id: str, user_id: str, start: date, end: date
    ) -> List[EventCountProgress]:
        """The member's standing on each requirement for every period that
        shares a day with ``start`` to ``end``: what an evaluation shows."""
        member = await self._member(organization_id, user_id)
        if member is None:
            return []
        return [
            s.progress
            for s in await self.standings(organization_id, start, end, members=[member])
        ]

    async def member_progress(
        self, organization_id: str, user_id: str, as_of: Optional[date] = None
    ) -> List[EventCountProgress]:
        """The member's standing on each requirement, for the period of each
        that contains ``as_of`` (default: today, on the department's
        calendar)."""
        member = await self._member(organization_id, user_id)
        if member is None:
            return []
        day = as_of or today_in(
            await resolve_scheduling_timezone(self.db, organization_id)
        )
        return [
            s.progress
            for s in await self.standings(organization_id, day, day, members=[member])
        ]

    @staticmethod
    def _target(
        requirement: Dict[str, Any], start: date, end: date, joined: Optional[date]
    ) -> Tuple[int, bool]:
        return prorated_target(requirement, start, end, joined)

    @staticmethod
    def _progress(
        requirement: Dict[str, Any],
        profile: ComplianceProfile,
        start: date,
        end: date,
        target: int,
        prorated: bool,
        events: List[CountedEvent],
        today: date,
    ) -> EventCountProgress:
        return EventCountProgress(
            requirement_id=str(requirement.get("id")),
            name=str(requirement.get("name") or ""),
            event_types=list(requirement.get("event_types") or []),
            custom_categories=list(requirement.get("custom_categories") or []),
            period=str(requirement.get("period") or "year"),
            period_start=start,
            period_end=end,
            required_count=int(requirement.get("required_count") or 0),
            target=target,
            prorated=prorated,
            attended_count=len(events),
            status=_status(len(events), target, end, today),
            profile_name=profile.name,
            events=events,
        )

    async def requirement_options(
        self, organization_id: str
    ) -> List[EventCountRequirementOption]:
        """Every requirement on an active profile, for the roster picker."""
        options: List[EventCountRequirementOption] = []
        for profile in await self._profiles(organization_id):
            if not profile.is_active:
                continue
            for requirement in profile.event_count_requirements or []:
                options.append(
                    EventCountRequirementOption(
                        requirement_id=str(requirement.get("id")),
                        name=str(requirement.get("name") or ""),
                        profile_name=profile.name,
                        required_count=int(requirement.get("required_count") or 0),
                        period=str(requirement.get("period") or "year"),
                    )
                )
        return options

    async def roster(
        self,
        organization_id: str,
        requirement_id: str,
        as_of: Optional[date] = None,
    ) -> EventCountRoster:
        """Every current member a requirement applies to, with their count.

        Raises ``EventCountRequirementNotFound`` when no active profile
        carries the id.
        """
        profiles = await self._profiles(organization_id)
        owner: Optional[ComplianceProfile] = None
        requirement: Optional[Dict[str, Any]] = None
        for profile in profiles:
            if not profile.is_active:
                continue
            for item in profile.event_count_requirements or []:
                if str(item.get("id")) == requirement_id:
                    owner, requirement = profile, item
                    break
            if owner is not None:
                break
        if owner is None or requirement is None:
            raise EventCountRequirementNotFound(requirement_id)

        day = as_of or today_in(
            await resolve_scheduling_timezone(self.db, organization_id)
        )
        start, end = period_bounds(requirement, day)
        # A member is on the roster only when this requirement's profile is
        # the one their event counts come from, which standings decides.
        standings = await self.standings(
            organization_id, day, day, requirement_id=requirement_id
        )
        rows = [
            EventCountRosterRow(
                user_id=str(s.member.id),
                name=s.member.full_name,
                target=s.progress.target,
                prorated=s.progress.prorated,
                attended_count=s.progress.attended_count,
                status=s.progress.status,
                events=s.progress.events,
            )
            for s in standings
            if s.profile.id == owner.id
        ]
        return EventCountRoster(
            requirement_id=requirement_id,
            name=str(requirement.get("name") or ""),
            profile_name=owner.name,
            event_types=list(requirement.get("event_types") or []),
            custom_categories=list(requirement.get("custom_categories") or []),
            period=str(requirement.get("period") or "year"),
            period_start=start,
            period_end=end,
            required_count=int(requirement.get("required_count") or 0),
            met_count=sum(1 for r in rows if r.status == "met"),
            rows=rows,
        )
