"""Whether a member is cleared to staff an apparatus, and what stops them.

Clearance is worked out, never stored: a member is cleared on a day when no
hold is in effect and no leave of absence covers it. A second stored answer
would go stale the day a leave ended (owner decision 2026-12-27; the design is
in docs/superpowers/specs/2026-12-27-clearance-to-staff-design.md).

It is separate from the account status. A member who is not cleared still signs
in, attends events and books classes, because a class is often how they get
cleared again.

Only operational members who still ride have a clearance. An administrative or
social member never staffs a crew seat, and neither does one marked No longer
rides or Retired, so telling them they are "not cleared" would describe
a lapse where there is none.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from datetime import date, datetime, timezone
from typing import Dict, Iterable, List, Optional, Sequence

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.staffing_hold import (
    NEW_MEMBER_CAUSE,
    HoldReason,
    HoldState,
    StaffingHold,
)
from app.models.user import (
    ACTIVE_ACCOUNT_STATUSES,
    CURRENT_MEMBER_STATUSES,
    MemberLeaveOfAbsence,
    User,
)
from app.services.clearance_policy import (
    ClearanceActivity,
    ClearancePolicy,
    ClearanceReason,
    load_clearance_policy,
)
from app.services.suspension_policy import load_suspension_policy
from app.utils.membership import (
    MemberStatus,
    effective_member_class,
    is_operational,
)
from app.utils.org_timezone import (
    local_date,
    resolve_org_today,
    resolve_scheduling_timezone,
    today_in,
)


@dataclass(frozen=True)
class Clearance:
    """One member's answer for one day."""

    applies: bool
    reasons: tuple[ClearanceReason, ...] = ()
    policy: ClearancePolicy = field(default_factory=ClearancePolicy)

    @property
    def cleared(self) -> bool:
        return not self.reasons

    def stops(self, activity: ClearanceActivity) -> bool:
        return self.policy.stops(self.reasons, activity)

    @property
    def stopped_activities(self) -> List[ClearanceActivity]:
        """Everything these reasons stop, for telling the member. A crew seat
        is not listed: it is what "not cleared" already says."""
        return [activity for activity in ClearanceActivity if self.stops(activity)]

    @property
    def held(self) -> bool:
        """Whether anything but leave holds the member."""
        return any(r is not ClearanceReason.ON_LEAVE for r in self.reasons)

    @property
    def outside_leave(self) -> Clearance:
        """What is left once a leave ends, which needs no officer."""
        return replace(
            self,
            reasons=tuple(r for r in self.reasons if r != ClearanceReason.ON_LEAVE),
        )

    @property
    def stops_crew_seat(self) -> bool:
        """Whether the member may not take a crew seat by their own sign-up.

        Leave counts only while the department says it stops one. Paths where
        somebody else seats the member refuse a leave on their own.
        """
        return self.held or self.stops(ClearanceActivity.SHIFT_SIGNUP)

    @property
    def stops_training_seat(self) -> bool:
        """The same for a training seat, which a recruit may usually take."""
        return self.stops(ClearanceActivity.TRAINING_SEATS) or self.stops(
            ClearanceActivity.SHIFT_SIGNUP
        )


#: Says nothing about why: whoever is seating the member may not be someone who
#: may see the reason, which can be medical.
NOT_OPERATIONAL = (
    "Only operational members staff apparatus, so this member has "
    "no clearance to change."
)
STILL_IN_GRACE = "This member is still inside the time they were given to fix it."
NOT_CLEARED = "Member is not cleared to staff on this date"
NOT_CLEARED_SELF = (
    "You are not cleared to staff on this date. Your profile says why and "
    "what to do next."
)

#: Shown on the member's profile as the reason they start not cleared.
NEW_MEMBER_NOTE = (
    "New probationary members start not cleared to staff until their training "
    "is complete."
)

NOT_CLEARED_EVENTS = (
    "Your department does not let members attend events while they are not "
    "cleared to staff. Your profile says why you are not cleared."
)
_STOPPED = {
    ClearanceActivity.EVENTS: NOT_CLEARED_EVENTS,
    ClearanceActivity.REIMBURSEMENTS: (
        "Your department does not take reimbursement requests from members "
        "while they are not cleared to staff. Your profile says why you are "
        "not cleared."
    ),
    ClearanceActivity.STORE_ORDERS: (
        "Your department does not take store orders from members while they "
        "are not cleared to staff. Your profile says why you are not cleared."
    ),
}


class StaffingClearanceService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def on_day(
        self,
        organization_id: str,
        user: User,
        day: date,
        *,
        holds_on: Optional[date] = None,
        lock: bool = False,
    ) -> Clearance:
        """This member's clearance on *day*.

        ``holds_on`` reads holds, but not leave, as of that day if it is
        later: a seat on a shift dated yesterday whose crew is still out is
        taken today, so a hold placed since midnight counts
        (``scheduling_service.holds_day``).

        ``lock`` makes both reads locking ones, for a caller about to seat the
        member. Take the member's row lock first: ``place_hold`` holds it too,
        and a plain read would answer from the snapshot taken before waiting
        for it (CLAUDE.md pitfall #27).
        """
        days = await self.on_days(
            organization_id, user, [day], holds_on=holds_on, lock=lock
        )
        return days[day]

    async def on_days(
        self,
        organization_id: str,
        user: User,
        days: Iterable[date],
        *,
        holds_on: Optional[date] = None,
        lock: bool = False,
    ) -> Dict[date, Clearance]:
        """This member's clearance on each of *days*, from one pair of reads.

        ``holds_on`` is as in ``on_day``.
        """
        wanted = sorted(set(days))
        if not wanted:
            return {}
        holds = await self._holds(organization_id, [str(user.id)], lock=lock)
        if not holds and not self._applies(user):
            return {day: Clearance(applies=False) for day in wanted}
        leaves = await self._leaves(
            organization_id, [str(user.id)], wanted[0], wanted[-1], lock=lock
        )
        zone = await self._zone(organization_id) if holds else None
        policy = await self._policy(organization_id, holds, leaves)
        return {
            day: self._answer(holds, leaves, day, zone, policy, holds_on=holds_on)
            for day in wanted
        }

    async def for_members(
        self, organization_id: str, users: Sequence[User], day: date
    ) -> Dict[str, Clearance]:
        """Each member's clearance on *day*, for a roster or a list."""
        answers = {str(user.id): Clearance(applies=False) for user in users}
        if not answers:
            return answers
        holds = await self._holds(organization_id, list(answers))
        held = {str(hold.user_id) for hold in holds}
        crew = [
            str(user.id)
            for user in users
            if str(user.id) in held or self._applies(user)
        ]
        if not crew:
            return answers
        leaves = await self._leaves(organization_id, crew, day, day)
        zone = await self._zone(organization_id) if holds else None
        policy = await self._policy(organization_id, holds, leaves)
        for user_id in crew:
            answers[user_id] = self._answer(
                [hold for hold in holds if str(hold.user_id) == user_id],
                [leave for leave in leaves if str(leave.user_id) == user_id],
                day,
                zone,
                policy,
            )
        return answers

    async def cleared_today(
        self, organization_id: str, users: Sequence[User]
    ) -> Dict[str, bool]:
        """Whether each current member who staffs, or whom a hold still keeps
        off, is cleared today, for a roster. Anybody else is left out: they
        have nothing to be cleared for. A suspended member counts as current
        only where the department lets them work shifts.
        """
        policy = await load_suspension_policy(self.db, organization_id)
        statuses = policy.shift_statuses()
        current = [
            user for user in users if user.status in statuses and not user.deleted_at
        ]
        if not current:
            return {}
        today = await resolve_org_today(self.db, organization_id)
        answers = await self.for_members(organization_id, current, today)
        return {uid: a.cleared for uid, a in answers.items() if a.applies}

    async def held_on(
        self,
        organization_id: str,
        day: date,
        *,
        training_seats: bool,
        user_ids: Optional[Iterable[str]] = None,
        lock: bool = False,
    ) -> set[str]:
        """Members a hold keeps out of a seat on *day*.

        ``training_seats`` asks about a training seat, which a member still in
        training may take, rather than a crew seat. Leave is not read here:
        the callers handle it themselves. ``user_ids`` limits the answer to
        those members, and ``lock`` is as in ``on_day``. Without ``user_ids``
        only current members are named: whoever fills shifts reads that list,
        and may not be someone who may see a former member's clearance.
        """
        query = (
            select(StaffingHold)
            .join(User, User.id == StaffingHold.user_id)
            .where(
                StaffingHold.organization_id == str(organization_id),
                StaffingHold.state == HoldState.IN_EFFECT,
                User.organization_id == str(organization_id),
            )
        )
        if user_ids is not None:
            query = query.where(StaffingHold.user_id.in_(sorted(user_ids)))
        else:
            query = query.where(
                User.status.in_(CURRENT_MEMBER_STATUSES), User.deleted_at.is_(None)
            )
        if lock:
            query = query.with_for_update(read=True)
        holds: Dict[str, List[StaffingHold]] = {}
        for hold in await self.db.scalars(query):
            holds.setdefault(str(hold.user_id), []).append(hold)
        if not holds:
            return set()
        zone = await self._zone(organization_id)
        policy = await load_clearance_policy(self.db, organization_id)
        answers = {
            uid: self._answer(own, [], day, zone, policy) for uid, own in holds.items()
        }
        return {
            uid
            for uid, answer in answers.items()
            if (
                answer.stops_training_seat if training_seats else answer.stops_crew_seat
            )
        }

    async def kept_off_crew(
        self, organization_id: str, seats: Iterable[tuple[str, date]]
    ) -> set[tuple[str, date]]:
        """Which of these (member, day) crew seats an officer may not fill:
        something other than leave holds the member, or they are on leave.

        The seats are on shifts not yet over, so one dated before today has
        its crew out now and is judged by the holds that stand today.

        For a path that writes many seats at once. Locks the members in id
        order until the transaction ends, so a hold placed meanwhile waits and
        then finds these seats to release. Take any shift lock first, as
        ``SchedulingService._lock_members_for_seating`` explains.
        """
        days: Dict[str, set[date]] = {}
        for user_id, day in seats:
            days.setdefault(str(user_id), set()).add(day)
        if not days:
            return set()
        org_id = str(organization_id)
        members = (
            await self.db.scalars(
                select(User)
                .where(User.id.in_(sorted(days)), User.organization_id == org_id)
                .order_by(User.id)
                .with_for_update()
            )
        ).all()
        today = today_in(await self._zone(org_id))
        kept: set[tuple[str, date]] = set()
        for member in members:
            user_id = str(member.id)
            wanted = days[user_id]
            answers = await self.on_days(
                org_id, member, wanted, holds_on=today, lock=True
            )
            leaves = await self._leaves(
                org_id, [user_id], min(wanted), max(wanted), lock=True
            )
            kept |= {
                (user_id, day)
                for day in wanted
                if answers[day].outside_leave.stops_crew_seat
                or any(
                    leave.start_date <= day
                    and (leave.end_date is None or day <= leave.end_date)
                    for leave in leaves
                )
            }
        return kept

    async def on_leave(
        self,
        organization_id: str,
        day: date,
        user_ids: Iterable[str],
        *,
        lock: bool = False,
    ) -> set[str]:
        """Which of these members have a leave covering *day*."""
        leaves = await self._leaves(
            organization_id, sorted(set(user_ids)), day, day, lock=lock
        )
        return {str(leave.user_id) for leave in leaves}

    async def leave_on(
        self, organization_id: str, user_id: str, day: date
    ) -> Optional[tuple[date, Optional[date]]]:
        """The first and last day of the leave covering *day*, if any. Of
        several, the one that ends last, since that is when it lets go."""
        leaves = await self._leaves(organization_id, [str(user_id)], day, day)
        if not leaves:
            return None
        last = max(leaves, key=lambda leave: leave.end_date or date.max)
        return last.start_date, last.end_date

    async def lock_if_in_effect(
        self, organization_id: str, user_id: str, hold_id: str
    ) -> bool:
        """Whether the hold still stands, and keep it so until this
        transaction ends.

        ``end_hold`` takes the member's row lock first, so holding it here
        makes an officer clearing the member wait for whatever the caller is
        about to do on the strength of the answer.
        """
        try:
            await self._locked_member(organization_id, user_id)
        except LookupError:
            return False
        return (
            await self.db.scalar(
                select(StaffingHold.id)
                .where(
                    StaffingHold.id == str(hold_id),
                    StaffingHold.organization_id == str(organization_id),
                    StaffingHold.user_id == str(user_id),
                    StaffingHold.state == HoldState.IN_EFFECT,
                )
                .with_for_update()
            )
            is not None
        )

    async def history(self, organization_id: str, user_id: str) -> List[StaffingHold]:
        """Every hold on the member's record, newest first."""
        return list(
            (
                await self.db.scalars(
                    select(StaffingHold)
                    .where(
                        StaffingHold.organization_id == str(organization_id),
                        StaffingHold.user_id == str(user_id),
                    )
                    .order_by(StaffingHold.created_at.desc(), StaffingHold.id)
                )
            ).all()
        )

    async def refusal(
        self, organization_id: str, user: User, activity: ClearanceActivity
    ) -> Optional[str]:
        """Why the member may not do *activity* today, or None.

        For things a member does for themselves, so it is addressed to them.
        """
        # Most departments stop none of these, and then nothing about the
        # member needs reading.
        policy = await load_clearance_policy(self.db, organization_id)
        if not policy.stops(ClearanceReason, activity):
            return None
        today = await resolve_org_today(self.db, organization_id)
        clearance = await self.on_day(organization_id, user, today)
        return _STOPPED[activity] if clearance.stops(activity) else None

    async def place_hold(
        self,
        organization_id: str,
        user_id: str,
        reason: HoldReason,
        note: str,
        officer: User,
        *,
        cause: str = "",
        may_manage: bool = False,
    ) -> StaffingHold:
        """Mark the member not cleared, in effect from now. Does not commit.

        Raises ``ValueError`` when the officer is the member, the member has
        no clearance to lose, or the same reason already holds them.
        ``may_manage`` as in ``_member_to_change``.
        """
        if str(officer.id) == str(user_id):
            raise ValueError(
                "You cannot change your own clearance. Ask another officer who "
                "can confirm clearance."
            )
        if not note.strip():
            raise ValueError("Say why, so the member can be told.")
        member = await self._member_to_change(organization_id, user_id, may_manage)
        if not self._applies(member):
            raise ValueError(NOT_OPERATIONAL)
        key = StaffingHold.open_key_for(str(member.id), reason, cause)
        # A locking read: the member's lock was waited for, and a plain read
        # would not show the hold another officer placed meanwhile.
        if await self.db.scalar(
            select(StaffingHold.id)
            .where(StaffingHold.open_key == key)
            .with_for_update()
        ):
            raise ValueError("This member is already not cleared for this reason.")
        hold = StaffingHold(
            organization_id=str(organization_id),
            user_id=str(member.id),
            reason=reason,
            state=HoldState.IN_EFFECT,
            cause=cause,
            open_key=key,
            note=note.strip(),
            effective_at=datetime.now(timezone.utc),
            confirmed_by=str(officer.id),
        )
        self.db.add(hold)
        await self.db.flush()
        return hold

    async def start_new_member(self, member: User) -> bool:
        """Hold a member who was just created until their training is done, if
        the department starts probationary members that way. Does not commit.

        ``member`` is flushed, which settles their class and standing. Returns
        whether they start not cleared. No officer decided it, so none is
        recorded.
        """
        if member.member_status != MemberStatus.PROBATIONARY or not self._applies(
            member
        ):
            return False
        policy = await load_clearance_policy(self.db, member.organization_id)
        if not policy.new_members_start_not_cleared:
            return False
        self.db.add(
            StaffingHold(
                organization_id=str(member.organization_id),
                user_id=str(member.id),
                reason=HoldReason.IN_TRAINING,
                state=HoldState.IN_EFFECT,
                cause=NEW_MEMBER_CAUSE,
                open_key=StaffingHold.open_key_for(
                    str(member.id), HoldReason.IN_TRAINING
                ),
                note=NEW_MEMBER_NOTE,
                effective_at=datetime.now(timezone.utc),
            )
        )
        await self.db.flush()
        return True

    async def finish_training(
        self,
        organization_id: str,
        user_id: str,
        program_id: str,
        program_name: str,
        completed_by: Optional[str] = None,
    ) -> Optional[StaffingHold]:
        """End "still in training" because the member completed a program the
        department says does so. Does not commit.

        Returns the hold that ended, or None when there was nothing to end. A
        member who marked their own enrollment complete is not cleared by it:
        the hold is only recorded as fixed, which puts them in front of the
        confirming officers.
        """
        policy = await load_clearance_policy(self.db, organization_id)
        if str(program_id) not in policy.clearing_program_ids:
            return None
        await self._locked_member(organization_id, user_id)
        hold = await self.db.scalar(
            select(StaffingHold)
            .where(
                StaffingHold.organization_id == str(organization_id),
                StaffingHold.user_id == str(user_id),
                StaffingHold.reason == HoldReason.IN_TRAINING,
                StaffingHold.state == HoldState.IN_EFFECT,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if hold is None:
            return None
        now = datetime.now(timezone.utc)
        hold.fixed_at = now
        if completed_by is not None and str(completed_by) == str(user_id):
            hold.officers_told_at = None
            await self.db.flush()
            return None
        hold.state = HoldState.ENDED
        hold.open_key = None
        hold.ended_at = now
        hold.end_note = f"Completed {program_name}"
        await self.db.flush()
        return hold

    async def confirm_proposal(
        self,
        organization_id: str,
        user_id: str,
        hold_id: str,
        note: Optional[str],
        officer: User,
    ) -> StaffingHold:
        """Put a proposed hold in effect from now. Does not commit.

        The caller checks first that the lapse is still there.
        """
        hold = await self.undecided(organization_id, user_id, hold_id, officer)
        if hold.state is not HoldState.PROPOSED:
            raise ValueError(STILL_IN_GRACE)
        member = await self._member_to_change(organization_id, user_id, False)
        if not self._applies(member):
            # Moved to another class since it was proposed. The next daily run
            # takes it off the list.
            raise ValueError(NOT_OPERATIONAL)
        hold.state = HoldState.IN_EFFECT
        hold.note = (note or "").strip() or None
        hold.effective_at = datetime.now(timezone.utc)
        hold.confirmed_by = str(officer.id)
        hold.officers_told_at = None
        await self.db.flush()
        return hold

    async def dismiss_proposal(
        self,
        organization_id: str,
        user_id: str,
        hold_id: str,
        note: Optional[str],
        officer: User,
    ) -> StaffingHold:
        """Leave the member cleared. Does not commit.

        The row stays open, so the same lapse is not proposed again. It is
        ``ended_by`` the officer who decided, though the state is not ended.
        """
        hold = await self.undecided(organization_id, user_id, hold_id, officer)
        hold.state = HoldState.DISMISSED
        hold.end_note = (note or "").strip() or None
        hold.ended_at = datetime.now(timezone.utc)
        hold.ended_by = str(officer.id)
        await self.db.flush()
        return hold

    async def waiting(self, organization_id: str) -> List[tuple[StaffingHold, User]]:
        """Every open lapse and every hold in effect that came from one or has
        been fixed, with its member, for the confirming officers' list."""
        rows = await self.db.execute(
            select(StaffingHold, User)
            .join(User, User.id == StaffingHold.user_id)
            .where(
                StaffingHold.organization_id == str(organization_id),
                StaffingHold.state.in_(
                    (HoldState.WARNED, HoldState.PROPOSED, HoldState.IN_EFFECT)
                ),
                User.organization_id == str(organization_id),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
                # A hold they retired with waits for their return.
                User.retired_on.is_(None),
            )
            .order_by(User.last_name, User.first_name, User.id, StaffingHold.created_at)
        )
        return [
            (hold, user)
            for hold, user in rows.all()
            if hold.state == HoldState.IN_EFFECT or self._applies(user)
        ]

    def staffs(self, user: User) -> bool:
        """Whether this member's class staffs, hold or no hold: whether a new
        reason may be given, or a new lapse is worth warning them about."""
        return self._applies(user)

    async def end_hold(
        self,
        organization_id: str,
        user_id: str,
        hold_id: str,
        note: Optional[str],
        officer: User,
        *,
        may_manage: bool = False,
    ) -> StaffingHold:
        """End one reason. Does not commit.

        The member is cleared only when no other reason remains, which the
        caller reads afresh rather than assuming.
        """
        if str(officer.id) == str(user_id):
            raise ValueError(
                "You cannot change your own clearance. Ask another officer who "
                "can confirm clearance."
            )
        await self._member_to_change(organization_id, user_id, may_manage)
        hold = await self.db.scalar(
            select(StaffingHold)
            .where(
                StaffingHold.id == str(hold_id),
                StaffingHold.organization_id == str(organization_id),
                StaffingHold.user_id == str(user_id),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if hold is None:
            raise LookupError("Clearance record not found")
        if hold.state != HoldState.IN_EFFECT:
            raise ValueError("This reason has already ended.")
        hold.state = HoldState.ENDED
        hold.open_key = None
        hold.ended_at = datetime.now(timezone.utc)
        hold.ended_by = str(officer.id)
        hold.end_note = (note or "").strip() or None
        await self.db.flush()
        return hold

    # ------------------------------------------------------------------

    async def undecided(
        self, organization_id: str, user_id: str, hold_id: str, officer: User
    ) -> StaffingHold:
        """A warned or proposed lapse this officer may act on, locked."""
        if str(officer.id) == str(user_id):
            raise ValueError(
                "You cannot change your own clearance. Ask another officer who "
                "can confirm clearance."
            )
        # Nobody decides a former member's lapse: they have left the list.
        await self._member_to_change(organization_id, user_id, may_manage=False)
        hold = await self.db.scalar(
            select(StaffingHold)
            .where(
                StaffingHold.id == str(hold_id),
                StaffingHold.organization_id == str(organization_id),
                StaffingHold.user_id == str(user_id),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if hold is None:
            raise LookupError("Clearance record not found")
        if hold.state not in (HoldState.WARNED, HoldState.PROPOSED):
            raise ValueError("This has already been decided.")
        return hold

    @staticmethod
    def _applies(user: User) -> bool:
        """Whether this member staffs, and so has a clearance to lose.

        A hold already placed counts whatever the answer: it ends only when an
        officer confirms the return, not by moving the member to another class
        and back.
        """
        if getattr(user, "no_longer_rides", False) is True:
            return False
        return is_operational(
            effective_member_class(
                getattr(user, "member_class", None),
                getattr(user, "membership_type", None),
            )
        )

    async def _member_to_change(
        self, organization_id: str, user_id: str, may_manage: bool
    ) -> User:
        """The member, locked, or nobody if they have left the department.

        Whoever may not manage the membership is not told a former member was
        here, and the answer to a change carries the member's history. Asked
        once the row is held, because a retirement may be what the lock
        waited for. ``may_manage`` says the officer holds `members.manage`.
        """
        member = await self._locked_member(organization_id, user_id)
        if member.status not in CURRENT_MEMBER_STATUSES and not may_manage:
            raise LookupError("Member not found")
        return member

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

    async def _zone(self, organization_id: str):
        return await resolve_scheduling_timezone(self.db, organization_id)

    async def _policy(self, organization_id: str, holds, leaves) -> ClearancePolicy:
        """The department's choices, read only when something needs them."""
        if not holds and not leaves:
            return ClearancePolicy()
        return await load_clearance_policy(self.db, organization_id)

    async def _holds(
        self, organization_id: str, user_ids: List[str], *, lock: bool = False
    ) -> List[StaffingHold]:
        query = select(StaffingHold).where(
            StaffingHold.organization_id == str(organization_id),
            StaffingHold.user_id.in_(user_ids),
            StaffingHold.state == HoldState.IN_EFFECT,
        )
        if lock:
            query = query.with_for_update(read=True)
        return list((await self.db.scalars(query)).all())

    async def _leaves(
        self,
        organization_id: str,
        user_ids: List[str],
        start: date,
        end: date,
        *,
        lock: bool = False,
    ) -> List[MemberLeaveOfAbsence]:
        query = select(MemberLeaveOfAbsence).where(
            MemberLeaveOfAbsence.organization_id == str(organization_id),
            MemberLeaveOfAbsence.user_id.in_(user_ids),
            MemberLeaveOfAbsence.active.is_(True),
            MemberLeaveOfAbsence.start_date <= end,
            or_(
                MemberLeaveOfAbsence.end_date.is_(None),
                MemberLeaveOfAbsence.end_date >= start,
            ),
        )
        if lock:
            query = query.with_for_update(read=True)
        return list((await self.db.scalars(query)).all())

    @staticmethod
    def _answer(
        holds,
        leaves,
        day: date,
        zone,
        policy: ClearancePolicy,
        *,
        holds_on: Optional[date] = None,
    ) -> Clearance:
        held_day = max(day, holds_on or day)
        found = {
            ClearanceReason(hold.reason.value)
            for hold in holds
            # A hold says nothing about the days before it took effect: an
            # officer correcting last week's roster may still name the member.
            if hold.effective_at is None
            or local_date(hold.effective_at, zone) <= held_day
        }
        if any(
            leave.start_date <= day
            and (leave.end_date is None or leave.end_date >= day)
            for leave in leaves
        ):
            found.add(ClearanceReason.ON_LEAVE)
        return Clearance(
            applies=True,
            reasons=tuple(r for r in ClearanceReason if r in found),
            policy=policy,
        )
