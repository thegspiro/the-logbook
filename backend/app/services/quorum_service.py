"""
Quorum Service

Manages meeting quorum configuration, calculation, and enforcement.
Quorum rules are set at the organization level and can be overridden per meeting.
"""

import math
from typing import Dict, Optional, Tuple
from uuid import UUID

from loguru import logger
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.minute import MeetingMinutes, MinutesStatus
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User
from app.utils.minutes_attendance import counts_toward_quorum
from app.utils.minutes_settings import quorum_counting_in

# Recorded as the basis when quorum checking is off; the result is left empty.
QUORUM_NOT_CHECKED = "Quorum checking not enabled"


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

    async def get_active_member_count(self, organization_id: UUID | str) -> int:
        """Count active members in the organization (denominator for percentage quorum)."""
        result = await self.db.execute(
            select(func.count(User.id))
            .where(User.organization_id == str(organization_id))
            .where(User.status.in_(ACTIVE_ACCOUNT_STATUSES))
            .where(User.deleted_at.is_(None))
        )
        return result.scalar() or 0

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
            if minutes.quorum_met is not None and minutes.quorum_required is not None:
                return (
                    minutes.quorum_met,
                    minutes.quorum_count or 0,
                    minutes.quorum_required,
                    minutes.quorum_basis,
                )
            if minutes.quorum_basis == QUORUM_NOT_CHECKED:
                return True, 0, 0, QUORUM_NOT_CHECKED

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
                # Recorded, so an earlier calculation made while the rule was
                # on is not what these minutes report once approved, but as
                # "not checked" rather than a pass: the minutes page and the
                # printed minutes state any stored result as fact, and no
                # rule was evaluated. The /quorum answer stays as it was.
                # Approved minutes are never rewritten here.
                if minutes.status != MinutesStatus.APPROVED.value:
                    minutes.quorum_met = None
                    minutes.quorum_count = None
                    minutes.quorum_required = None
                    minutes.quorum_basis = QUORUM_NOT_CHECKED
                    await self.db.commit()
                return True, 0, 0, QUORUM_NOT_CHECKED
            q_type = config.get("type", "percentage")
            q_threshold = config.get("threshold", 50.0)

        # Who counts is the department's choice (late arrivals, early leavers,
        # proxies); absent settings count as before the choice existed.
        counting = quorum_counting_in(org_settings)
        attendees = minutes.attendees or []
        present_count = sum(
            1 for a in attendees if counts_toward_quorum(a, counting.statuses)
        )

        # Calculate required count
        if q_type == "count":
            # A head-count bar is met or exceeded, like the percentage one, so
            # a fractional threshold rounds up and never falls below one (MM6-10).
            required = max(1, math.ceil(q_threshold - 1e-9))
            description = f"{required} members required"
        else:  # percentage
            total_active = await self.get_active_member_count(organization_id)
            # A percentage threshold is a floor that must be met or exceeded, so
            # the required head-count rounds UP (ceil), never to nearest. Rounding
            # to nearest would let a supermajority pass below its threshold — e.g.
            # 67% of 9 members is 6.03, and 6/9 = 66.7% must NOT count as quorum.
            # Multiply before dividing and subtract a tiny epsilon so exact values
            # (e.g. 50% of 10 = 5.0) aren't pushed up by float overshoot.
            raw_required = q_threshold * total_active / 100.0
            required = max(1, math.ceil(raw_required - 1e-9))
            description = (
                f"{q_threshold}% of {total_active} active members = {required} required"
            )

        if counting.note():
            description = f"{description} ({counting.note()})"

        quorum_met = present_count >= required

        # MM-17: approved minutes are the ratified record. Recalculating here
        # would rewrite whether quorum was met from today's active-member
        # count and today's org default, not the meeting's, so their stored
        # result is reported as it stands. A correction reopens them first.
        # Reached only for minutes approved before the bar was recorded; the
        # bar shown for those is today's, the best figure left.
        if minutes.status == MinutesStatus.APPROVED.value:
            if minutes.quorum_met is not None:
                quorum_met = minutes.quorum_met
            if minutes.quorum_count is not None:
                present_count = minutes.quorum_count
            return quorum_met, present_count, required, description

        # Update the meeting record
        minutes.quorum_met = quorum_met
        minutes.quorum_count = present_count
        minutes.quorum_required = required
        minutes.quorum_basis = description
        await self.db.commit()

        logger.info(
            f"Quorum calculated | meeting={minutes_id} present={present_count} "
            f"required={required} met={quorum_met}"
        )

        return quorum_met, present_count, required, description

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
