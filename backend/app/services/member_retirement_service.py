"""Marking a Life member Retired, and bringing them back.

Retired means a living Life member who has stepped away from the department
(owner decision 2026-12-27). They keep Life, still sign in, and still get
meeting notices, ballots and announcements. They take no shifts, answer to no
training or compliance requirement, and get no reminders about either. Whether
they count toward quorum, and whether they vote, are the department's choices
(``minutes_settings.quorum_counting_in`` and the Retired row of the voting
rules).

It is not the ``retired`` account status, which is a former member.

A member who comes back starts not cleared to staff, and that hold ends only
once they are in compliance.
"""

from datetime import date, datetime, timezone
from typing import List, Optional

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.staffing_hold import (
    RETURNED_CAUSE,
    HoldReason,
    HoldState,
    StaffingHold,
)
from app.models.training import TrainingRequirement, TrainingStatus
from app.models.user import CURRENT_MEMBER_STATUSES, Organization, User
from app.services.clearance_lapses import (
    SCREENING_CAUSE,
    LapseSettings,
    find_lapses,
)
from app.services.staffing_clearance_service import StaffingClearanceService
from app.services.training_compliance import (
    STANDING_NOT_APPLICABLE,
    UNGRADED_STATUSES,
    fetch_org_waivers,
    grade_members,
    load_compliance_grading,
    load_held_sessions,
)
from app.utils.membership import (
    MemberStatus,
    configured_tiers,
    member_standing,
    ranks_as_from_tiers,
    status_for_tier,
)
from app.utils.org_timezone import org_today

#: Refused in these words wherever one of the two boxes the mark keeps ticked
#: would be unticked on its own.
RETURN_THEM_FIRST = (
    "This member is marked Retired. Bring them back from Retired on the "
    "Membership tab of Edit Member first."
)

RETURNED_NOTE = (
    "Members who come back from Retired are not cleared to staff until they "
    "meet the department's requirements again."
)

#: What a medical screening is called to anyone who may not see screenings.
_HIDDEN_SCREENING = "A department requirement"


class MemberRetirementService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def retire(
        self,
        organization_id: str,
        user_id: str,
        retired_on: Optional[date],
        officer_id: str,
    ) -> User:
        """Mark the member Retired. Does not commit."""
        if str(officer_id) == str(user_id):
            raise ValueError("Ask another officer to mark you Retired.")
        org = await self._organization(organization_id)
        member = await self._locked_member(organization_id, user_id)
        if member.retired_on is not None:
            raise ValueError("This member is already marked Retired.")
        if member.status not in CURRENT_MEMBER_STATUSES:
            raise ValueError("Only a current member can be marked Retired.")
        standing = status_for_tier(
            member_standing(member),
            ranks_as_from_tiers(configured_tiers(org.settings)),
        )
        if standing != MemberStatus.LIFE:
            raise ValueError(
                "Only a Life member can be marked Retired. Someone else who has "
                "left the department is dropped instead."
            )
        today = org_today(org)
        if retired_on is not None and retired_on > today:
            raise ValueError("The date they retired cannot be in the future.")
        now = datetime.now(timezone.utc)
        member.retired_on = retired_on or today
        member.retired_recorded_at = now
        member.retired_ended_at = None
        member.no_longer_rides = True
        member.compliance_exempt = True
        # A warning or proposal about a requirement they no longer answer to
        # would otherwise be waiting for them, long expired, on their return.
        # The hold from an earlier return goes too: the next one places it anew.
        for hold in await self.db.scalars(
            select(StaffingHold)
            .where(
                StaffingHold.organization_id == str(organization_id),
                StaffingHold.user_id == str(user_id),
                or_(
                    StaffingHold.state.in_(
                        (HoldState.WARNED, HoldState.PROPOSED, HoldState.DISMISSED)
                    ),
                    and_(
                        StaffingHold.state == HoldState.IN_EFFECT,
                        StaffingHold.cause == RETURNED_CAUSE,
                    ),
                ),
            )
            .with_for_update()
        ):
            hold.state = HoldState.ENDED
            hold.open_key = None
            hold.ended_at = now
        await self.db.flush()
        return member

    async def bring_back(
        self, organization_id: str, user_id: str, officer: User
    ) -> tuple[User, Optional[StaffingHold]]:
        """Take the mark off. Does not commit.

        Returns the hold they come back with, or None for a member whose class
        never staffs.
        """
        if str(officer.id) == str(user_id):
            raise ValueError("Ask another officer to bring you back from Retired.")
        member = await self._locked_member(organization_id, user_id)
        if member.retired_on is None:
            raise ValueError("This member is not marked Retired.")
        member.retired_on = None
        member.retired_ended_at = datetime.now(timezone.utc)
        member.no_longer_rides = False
        member.compliance_exempt = False
        await self.db.flush()
        clearance = StaffingClearanceService(self.db)
        if not clearance.staffs(member):
            return member, None
        hold = await clearance.place_hold(
            organization_id,
            user_id,
            HoldReason.OUT_OF_COMPLIANCE,
            RETURNED_NOTE,
            officer,
            cause=RETURNED_CAUSE,
            may_manage=True,
        )
        return member, hold

    async def _organization(self, organization_id: str) -> Organization:
        org = await self.db.get(Organization, str(organization_id))
        if org is None:
            raise LookupError("Member not found")
        return org

    async def _locked_member(self, organization_id: str, user_id: str) -> User:
        member = await self.db.scalar(
            select(User)
            .where(
                User.id == str(user_id),
                User.organization_id == str(organization_id),
                User.deleted_at.is_(None),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if member is None:
            raise LookupError("Member not found")
        return member


async def unmet_on_return(
    db: AsyncSession, org: Organization, user_id: str, *, name_screenings: bool
) -> List[str]:
    """What still keeps a returned member out of compliance, by name.

    Two answers the department already has, not a third: their standing as the
    compliance matrix grades it, thresholds and all, and the lapses chosen on
    the clearance settings page.
    """
    org_id = str(org.id)
    member = await db.scalar(
        select(User)
        .options(selectinload(User.positions))
        .where(User.id == str(user_id), User.organization_id == org_id)
    )
    if member is None:
        return []
    today = org_today(org)
    unmet: List[str] = []
    requirements = list(
        await db.scalars(
            select(TrainingRequirement).where(
                TrainingRequirement.organization_id == org_id,
                TrainingRequirement.active.is_(True),
            )
        )
    )
    if requirements:
        [graded] = await grade_members(
            db,
            org_id,
            [member],
            requirements,
            today,
            await load_compliance_grading(db, org_id),
            waivers_by_user=await fetch_org_waivers(db, org_id),
            held_sessions=await load_held_sessions(db, org_id, requirements),
        )
        if graded.standing not in ("compliant", STANDING_NOT_APPLICABLE):
            unmet = [
                requirement.name
                for requirement, evaluation in graded.evaluations
                if evaluation.status != TrainingStatus.COMPLETED.value
                and evaluation.status not in UNGRADED_STATUSES
            ]
    report = await find_lapses(
        db,
        org,
        [member],
        LapseSettings.from_settings(org.settings),
        today,
        ended_periods={},
    )
    for lapse in report.by_member.get(str(member.id), []):
        if not lapse.lapsed:
            continue
        hidden = lapse.cause.startswith(SCREENING_CAUSE) and not name_screenings
        label = _HIDDEN_SCREENING if hidden else lapse.label
        if label not in unmet:
            unmet.append(label)
    return unmet


async def follow_returns(db: AsyncSession, org: Organization) -> None:
    """Note which returned members now meet the department's requirements, so
    the confirming officers are asked to clear them. Commits.

    Safe to run twice: a hold already marked is left as it is, and one whose
    member has fallen behind again is unmarked.
    """
    org_id = str(org.id)
    rows = (
        await db.execute(
            select(StaffingHold.id, StaffingHold.user_id).where(
                StaffingHold.organization_id == org_id,
                StaffingHold.cause == RETURNED_CAUSE,
                StaffingHold.state == HoldState.IN_EFFECT,
            )
        )
    ).all()
    for hold_id, user_id in rows:
        unmet = await unmet_on_return(db, org, str(user_id), name_screenings=False)
        hold = await db.scalar(
            select(StaffingHold)
            .where(
                StaffingHold.id == hold_id,
                StaffingHold.organization_id == org_id,
                StaffingHold.state == HoldState.IN_EFFECT,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if hold is not None and bool(unmet) == (hold.fixed_at is not None):
            hold.fixed_at = None if unmet else datetime.now(timezone.utc)
            hold.officers_told_at = None
        await db.commit()
