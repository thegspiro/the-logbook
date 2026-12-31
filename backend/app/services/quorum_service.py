"""
Quorum Service

Manages meeting quorum configuration, calculation, and enforcement.
Quorum rules are set at the organization level and can be overridden per meeting.
"""

import math
from datetime import datetime
from typing import Dict, Optional, Tuple
from uuid import UUID

from loguru import logger
from sqlalchemy import ColumnElement, and_, func, not_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.minute import MeetingMinutes, MinutesStatus
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User
from app.utils.minutes_attendance import counts_toward_quorum
from app.utils.minutes_settings import quorum_counting_in

# Recorded as the basis when quorum checking is off; the result is left empty.
QUORUM_NOT_CHECKED = "Quorum checking not enabled"


# Recorded at approval when no roll was ever taken, so there was nothing to count.
QUORUM_NO_ROLL = "No attendance recorded"

# (met, present, required, how the bar was reached)
QuorumResult = Tuple[bool, int, int, Optional[str]]


def _retired_by(moment: datetime) -> ColumnElement[bool]:
    """Whether a member was marked Retired at ``moment``.

    Asked of the meeting, not of today: marking somebody afterwards, with any
    date the officer likes, or bringing them back, must not change whether
    that meeting had a quorum.
    """
    # Coalesced, so that neither answer is NULL: the caller also asks NOT this.
    return and_(
        func.coalesce(User.retired_recorded_at <= moment, User.retired_on.is_not(None)),
        func.coalesce(User.retired_ended_at > moment, User.retired_on.is_not(None)),
    )


class QuorumService:
    """Service for quorum calculation and enforcement."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def _org_settings(self, organization_id: UUID | str) -> Optional[Dict]:
        """The organization's settings JSON, or None when there is no such org."""
        result = await self.db.execute(
            select(Organization).where(Organization.id == str(organization_id))
        )
        org = result.scalar_one_or_none()
        if not org:
            return None
        return org.settings or {}

    @staticmethod
    def _quorum_config_in(settings: Optional[Dict]) -> Dict:
        """
        The organization's default quorum configuration.

        Stored in organization.settings.quorum_config:
        {
            "enabled": true,
            "type": "percentage",       # "count" or "percentage"
            "threshold": 50.0,          # number of members or percent
            "count_method": "checked_in" # "checked_in" (present at this meeting)
        }
        """
        if settings is None:
            return {"enabled": False}
        config: Dict = settings.get("quorum_config", {"enabled": False})
        return config

    async def get_active_member_count(
        self, organization_id: UUID | str, *, retired_by: Optional[datetime] = None
    ) -> int:
        """The membership a percentage quorum is taken of, without the members
        already Retired at ``retired_by`` when that is given."""
        query = (
            select(func.count(User.id))
            .where(User.organization_id == str(organization_id))
            .where(User.status.in_(ACTIVE_ACCOUNT_STATUSES))
            .where(User.deleted_at.is_(None))
        )
        if retired_by is not None:
            query = query.where(not_(_retired_by(retired_by)))
        return (await self.db.execute(query)).scalar() or 0

    async def _retired_ids(
        self, organization_id: UUID | str, moment: datetime
    ) -> set[str]:
        rows = await self.db.scalars(
            select(User.id).where(
                User.organization_id == str(organization_id),
                _retired_by(moment),
            )
        )
        return {str(user_id) for user_id in rows}

    async def calculate_quorum(
        self,
        minutes_id: str,
        organization_id: UUID | str,
    ) -> Tuple[bool, int, int, Optional[str]]:
        """
        Calculate whether quorum is met for a meeting based on attendees.

        Returns: (quorum_met, present_count, required_count, quorum_description)
        """
        # Locked (Pitfall #27): two check-ins recalculating quorum for the
        # same meeting at nearly the same instant would otherwise each read
        # `attendees` before the other's commit landed and each write back a
        # `quorum_met`/`quorum_count` that undercounts who was actually
        # present — whichever write lands last overwrites the other's. A
        # locking read serializes them and always sees the latest committed
        # attendee list.
        #
        # populate_existing=True is required alongside the lock, not optional
        # polish: set_meeting_quorum_config loads this same MeetingMinutes row
        # (a plain, unlocked read) and commits it on the same session before
        # calling here. With expire_on_commit=False that instance stays in the
        # session's identity map, and by default a re-SELECT for a row already
        # in the identity map returns the cached Python object without copying
        # the new row's columns onto it -- the lock is acquired at the SQL
        # level, but `minutes.attendees` would still read the value from
        # before whatever a concurrent transaction just committed. Matches the
        # same pattern in membership_pipeline_service.py/inventory_service.py.
        result = await self.db.execute(
            select(MeetingMinutes)
            .where(MeetingMinutes.id == minutes_id)
            .where(MeetingMinutes.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        minutes = result.scalar_one_or_none()
        if not minutes:
            return False, 0, 0, "Meeting not found"

        # Approved minutes report the bar recorded with their result. The
        # threshold, the roster it was taken of and the counting rule may all
        # have changed since, and a bar rebuilt from today's figures can
        # contradict the "met" it sits beside.
        if minutes.status == MinutesStatus.APPROVED.value:
            return await self._approved_result(minutes, organization_id)

        result_now = await self.settle(minutes, organization_id)
        await self.db.commit()

        met, present_count, required, _description = result_now
        logger.info(
            f"Quorum calculated | meeting={minutes_id} present={present_count} "
            f"required={required} met={met}"
        )
        return result_now

    async def _approved_result(
        self, minutes: MeetingMinutes, organization_id: UUID | str
    ) -> QuorumResult:
        """The result approved minutes were settled with; nothing is written.

        MM-17: they are the ratified record, so a correction reopens them.
        """
        if minutes.quorum_basis in (QUORUM_NOT_CHECKED, QUORUM_NO_ROLL):
            fallback = minutes.quorum_basis == QUORUM_NOT_CHECKED
            return (
                fallback if minutes.quorum_met is None else minutes.quorum_met,
                minutes.quorum_count or 0,
                minutes.quorum_required or 0,
                minutes.quorum_basis,
            )
        if minutes.quorum_met is not None and minutes.quorum_required is not None:
            return (
                minutes.quorum_met,
                minutes.quorum_count or 0,
                minutes.quorum_required,
                minutes.quorum_basis,
            )
        # Reached only for minutes approved before the bar was recorded; the
        # bar shown for those is today's, the best figure left.
        measured = await self._measure(minutes, organization_id)
        if measured is None:
            return True, 0, 0, QUORUM_NOT_CHECKED
        met, present_count, required, description = measured
        if minutes.quorum_met is not None:
            met = minutes.quorum_met
        if minutes.quorum_count is not None:
            present_count = minutes.quorum_count
        return met, present_count, required, description

    async def settle(
        self,
        minutes: MeetingMinutes,
        organization_id: UUID | str,
        *,
        approving: bool = False,
    ) -> QuorumResult:
        """Calculate the quorum and write it to ``minutes``, without committing.

        The caller holds the row's lock. A result set by hand stands
        (MM6-20): only the count and the bar beside it are refreshed.
        ``approving`` is the last calculation these minutes get, so one with
        no roll to count records no result rather than "not met".
        """
        overridden = minutes.quorum_override_reason is not None
        measured = await self._measure(minutes, organization_id)
        if measured is None:
            # Recorded, so an earlier calculation made while the rule was on is
            # not what these minutes report once approved, but as "not checked"
            # rather than a pass: the minutes page and the printed minutes
            # state any stored result as fact, and no rule was evaluated.
            if not overridden:
                minutes.quorum_met = None
            minutes.quorum_count = None
            minutes.quorum_required = None
            minutes.quorum_basis = QUORUM_NOT_CHECKED
            met = minutes.quorum_met if overridden else True
            return bool(met), 0, 0, QUORUM_NOT_CHECKED

        met, present_count, required, description = measured
        if approving and not minutes.attendees:
            if not overridden:
                minutes.quorum_met = None
            minutes.quorum_count = None
            minutes.quorum_required = required
            minutes.quorum_basis = QUORUM_NO_ROLL
            return bool(minutes.quorum_met), 0, required, QUORUM_NO_ROLL

        if overridden:
            met = bool(minutes.quorum_met)
        minutes.quorum_met = met
        minutes.quorum_count = present_count
        minutes.quorum_required = required
        minutes.quorum_basis = description
        return met, present_count, required, description

    async def _measure(
        self, minutes: MeetingMinutes, organization_id: UUID | str
    ) -> Optional[QuorumResult]:
        """The roll against today's rule; None when no rule is switched on."""
        # One read of the department's settings serves both the default
        # quorum rule and who counts toward it.
        org_settings = await self._org_settings(organization_id)

        # Determine quorum config: per-meeting override > org default
        if minutes.quorum_type and minutes.quorum_threshold is not None:
            q_type = minutes.quorum_type
            q_threshold = minutes.quorum_threshold
        else:
            config = self._quorum_config_in(org_settings)
            if not config.get("enabled"):
                return None
            q_type = config.get("type", "percentage")
            q_threshold = config.get("threshold", 50.0)

        # Who counts is the department's choice (late arrivals, early leavers,
        # proxies); absent settings count as before the choice existed.
        counting = quorum_counting_in(org_settings)
        attendees = minutes.attendees or []
        # Left out of both sides, or a department could reach its quorum with
        # members it does not count.
        left_out = (
            set()
            if counting.retired or not attendees
            else await self._retired_ids(organization_id, minutes.meeting_date)
        )
        present_count = sum(
            1
            for a in attendees
            if counts_toward_quorum(a, counting.statuses)
            and a.get("user_id") not in left_out
        )

        # Calculate required count
        if q_type == "count":
            # A head-count bar is met or exceeded, like the percentage one, so
            # a fractional threshold rounds up and never falls below one (MM6-10).
            required = max(1, math.ceil(q_threshold - 1e-9))
            description = (
                "1 member required" if required == 1 else f"{required} members required"
            )
        else:  # percentage
            total_active = await self.get_active_member_count(
                organization_id,
                retired_by=None if counting.retired else minutes.meeting_date,
            )
            # A percentage threshold is a floor that must be met or exceeded, so
            # the required head-count rounds UP (ceil), never to nearest. Rounding
            # to nearest would let a supermajority pass below its threshold — e.g.
            # 67% of 9 members is 6.03, and 6/9 = 66.7% must NOT count as quorum.
            # Multiply before dividing and subtract a tiny epsilon so exact values
            # (e.g. 50% of 10 = 5.0) aren't pushed up by float overshoot.
            raw_required = q_threshold * total_active / 100.0
            required = max(1, math.ceil(raw_required - 1e-9))
            description = (
                f"{q_threshold:g}% of {total_active} active members = "
                f"{required} required"
            )

        if counting.note():
            description = f"{description} ({counting.note()})"

        return present_count >= required, present_count, required, description

    async def update_quorum_on_checkin(
        self,
        minutes_id: str,
        organization_id: UUID | str,
    ) -> Dict:
        """
        Recalculate quorum after an attendee check-in or removal.
        Returns the quorum status dict suitable for API response.
        """
        met, present, required, description = await self.calculate_quorum(
            minutes_id, organization_id
        )
        return {
            "quorum_met": met,
            "present_count": present,
            "required_count": required,
            "description": description,
        }
