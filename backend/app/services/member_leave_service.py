"""
Member Leave of Absence Service

Business logic for managing leave of absence periods.
These periods are set in the membership module and read by
the training and shift modules to exclude months from
rolling-period requirement calculations.
"""

from datetime import date, datetime, timedelta, timezone
from typing import Dict, List, Optional, Tuple

from sqlalchemy import ColumnElement, and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import log_audit_event
from app.core.utils import generate_uuid
from app.models.training import TrainingWaiver, TrainingWaiverType
from app.models.user import LeaveType, MemberLeaveOfAbsence, User
from app.utils.model_updates import apply_updates
from app.utils.separation_of_duties import is_own_grant

#: A leave's first and last day; ``None`` as the end is an open-ended leave.
LeaveDays = Tuple[date, Optional[date]]


def days_overlap(
    a_start: date, a_end: Optional[date], b_start: date, b_end: Optional[date]
) -> bool:
    """Whether two date ranges share a day. ``None`` as an end is open."""
    return (b_end is None or a_start <= b_end) and (a_end is None or b_start <= a_end)


def days_within(
    start: date, end: Optional[date], outer_start: date, outer_end: Optional[date]
) -> bool:
    """Whether ``[start, end]`` lies entirely inside the outer range."""
    if start < outer_start:
        return False
    if outer_end is None:
        return True
    return end is not None and end <= outer_end


def newly_covered_days(
    before: Optional[LeaveDays], after: LeaveDays
) -> List[LeaveDays]:
    """The ranges ``after`` covers and ``before`` did not.

    ``before`` is None when the leave covered nothing: it is new, or was
    inactive.
    """
    if before is None or not days_overlap(*before, *after):
        return [after]
    one_day = timedelta(days=1)
    added: List[LeaveDays] = []
    if after[0] < before[0]:
        added.append((after[0], before[0] - one_day))
    if before[1] is not None and (after[1] is None or after[1] > before[1]):
        added.append((before[1] + one_day, after[1]))
    return added


def covering_day(day: date) -> ColumnElement[bool]:
    """Active leaves whose dates include ``day``: who is on leave that day
    (owner decision 2026-12-15, ORU2-6), whatever the account's status says."""
    return and_(
        MemberLeaveOfAbsence.active.is_(True),
        MemberLeaveOfAbsence.start_date <= day,
        or_(
            MemberLeaveOfAbsence.end_date.is_(None),
            MemberLeaveOfAbsence.end_date >= day,
        ),
    )


def _waiver_type(leave_type: object) -> TrainingWaiverType:
    try:
        return TrainingWaiverType(getattr(leave_type, "value", leave_type))
    except ValueError:
        return TrainingWaiverType.OTHER


def _waiver_reason(reason: Optional[str]) -> str:
    if reason:
        return f"Auto-created from leave of absence: {reason}"
    return "Auto-created from leave of absence"


class MemberLeaveService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------------------------------------------
    # Training waiver auto-link helpers
    # ------------------------------------------------------------------

    async def _create_linked_waiver(
        self,
        organization_id: str,
        user_id: str,
        leave_type: str,
        start_date: date,
        end_date: Optional[date],
        reason: Optional[str],
        granted_by: Optional[str],
    ) -> str:
        """Create a TrainingWaiver linked to a leave of absence. Returns waiver ID."""
        wt = _waiver_type(leave_type)
        waiver = TrainingWaiver(
            id=generate_uuid(),
            organization_id=organization_id,
            user_id=user_id,
            waiver_type=wt,
            reason=_waiver_reason(reason),
            start_date=start_date,
            end_date=end_date,
            requirement_ids=None,  # Applies to all requirements
            granted_by=granted_by,
            granted_at=datetime.now(timezone.utc) if granted_by else None,
            active=True,
        )
        self.db.add(waiver)
        await self._audit_linked_waiver(
            "training_waiver_created",
            waiver,
            organization_id,
            waiver_type=wt.value,
            start_date=start_date.isoformat(),
            end_date=end_date.isoformat() if end_date else None,
        )
        return str(waiver.id)

    async def _audit_linked_waiver(
        self,
        event_type: str,
        waiver: TrainingWaiver,
        organization_id: str,
        **detail: object,
    ) -> None:
        """The audit entry an officer's change to a waiver writes
        (training_waivers._audit), for the waiver a leave creates, changes or
        ends, so a search of the trail for the waiver id finds every change.

        Ids, the type and dates only: never the reason, which may be medical.
        No acting user reaches the service; the leave's own audit entry,
        written by the endpoint, names them, so the department is passed
        explicitly (the audit log otherwise takes it from the user).
        """
        await log_audit_event(
            db=self.db,
            event_type=event_type,
            event_category="training",
            severity="info",
            event_data={
                "waiver_id": str(waiver.id),
                "member_id": str(waiver.user_id),
                "source": "leave_of_absence",
                **detail,
            },
            organization_id=organization_id,
        )

    async def _linked_waiver(
        self, organization_id: str, waiver_id: str
    ) -> Optional[TrainingWaiver]:
        result = await self.db.execute(
            select(TrainingWaiver).where(
                TrainingWaiver.id == waiver_id,
                TrainingWaiver.organization_id == organization_id,
            )
        )
        return result.scalar_one_or_none()

    async def _update_linked_waiver(
        self, organization_id: str, waiver_id: str, **kwargs
    ) -> None:
        """Update an auto-linked training waiver."""
        waiver = await self._linked_waiver(organization_id, waiver_id)
        if not waiver:
            return
        apply_updates(waiver, kwargs)
        waiver.updated_at = datetime.now(timezone.utc)
        await self._audit_linked_waiver(
            "training_waiver_updated",
            waiver,
            organization_id,
            changed_fields=sorted(kwargs),
        )

    async def _deactivate_linked_waiver(
        self, organization_id: str, waiver_id: str
    ) -> None:
        """Deactivate an auto-linked training waiver."""
        waiver = await self._linked_waiver(organization_id, waiver_id)
        if waiver:
            waiver.active = False
            waiver.updated_at = datetime.now(timezone.utc)
            await self._audit_linked_waiver(
                "training_waiver_deactivated", waiver, organization_id
            )

    # ------------------------------------------------------------------
    # CRUD
    # ------------------------------------------------------------------

    async def create_leave(
        self,
        organization_id: str,
        user_id: str,
        start_date: date,
        end_date: Optional[date] = None,
        leave_type: str = "leave_of_absence",
        reason: Optional[str] = None,
        granted_by: Optional[str] = None,
        exempt_from_training_waiver: bool = False,
    ) -> MemberLeaveOfAbsence:
        """Create a new leave of absence record for a member.

        Unless ``exempt_from_training_waiver`` is True, a matching
        TrainingWaiver is automatically created so the member's training
        requirements are adjusted for the leave period.

        Nobody grants their own leave (owner decision 2026-11-16, ADV2-9): a
        leave carries a training waiver, so it would let an officer excuse
        their own requirements. Their own leave goes through a leave request,
        whose approvers never include the requester.
        """
        if is_own_grant(granted_by, user_id):
            raise ValueError(
                "You cannot grant your own leave of absence. Submit a leave "
                "request, or ask another officer."
            )
        # The target user_id is client-supplied — verify it belongs to the
        # caller's org before writing the leave (and its linked waiver), so we
        # don't create org-local rows referencing a foreign member.
        member_result = await self.db.execute(
            select(User.id).where(
                User.id == user_id,
                User.organization_id == organization_id,
            )
        )
        if member_result.scalar_one_or_none() is None:
            raise ValueError("Member not found")

        if end_date is not None and end_date < start_date:
            raise ValueError("end_date must be on or after start_date")

        try:
            lt = LeaveType(leave_type)
        except ValueError:
            lt = LeaveType.OTHER

        leave = MemberLeaveOfAbsence(
            id=generate_uuid(),
            organization_id=organization_id,
            user_id=user_id,
            leave_type=lt,
            reason=reason,
            start_date=start_date,
            end_date=end_date,
            granted_by=granted_by,
            granted_at=datetime.now(timezone.utc) if granted_by else None,
            active=True,
            exempt_from_training_waiver=exempt_from_training_waiver,
        )

        # Auto-create linked training waiver unless exempt
        if not exempt_from_training_waiver:
            waiver_id = await self._create_linked_waiver(
                organization_id=organization_id,
                user_id=user_id,
                leave_type=leave_type,
                start_date=start_date,
                end_date=end_date,
                reason=reason,
                granted_by=granted_by,
            )
            leave.linked_training_waiver_id = waiver_id

        self.db.add(leave)
        await self.db.commit()
        await self.db.refresh(leave)
        return leave

    async def leaves_touching(
        self,
        organization_id: str,
        user_id: str,
        start: date,
        end: Optional[date],
        *,
        for_update: bool = False,
    ) -> List[MemberLeaveOfAbsence]:
        """The member's active leaves that new dates would extend: they share
        a day with them, or end the day before they start."""
        query = select(MemberLeaveOfAbsence).where(
            MemberLeaveOfAbsence.organization_id == organization_id,
            MemberLeaveOfAbsence.user_id == user_id,
            MemberLeaveOfAbsence.active.is_(True),
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        leaves = (await self.db.scalars(query)).all()
        return [
            leave
            for leave in leaves
            if days_overlap(start, end, leave.start_date, leave.end_date)
            or (
                leave.end_date is not None
                and start == leave.end_date + timedelta(days=1)
            )
        ]

    async def record_leave(
        self,
        organization_id: str,
        user_id: str,
        start_date: date,
        end_date: Optional[date] = None,
        granted_by: Optional[str] = None,
        **details,
    ) -> Tuple[MemberLeaveOfAbsence, Optional[LeaveDays]]:
        """An officer records a leave. Returns it with the dates it had before
        when an existing one was extended instead of a new one written.

        Dates touching a leave the member is already on move that leave's
        dates, as an approved request does (owner decision 2026-12-15,
        ORU2-7). Its type, reason and training setting stay as they are. A
        repeat of the same request therefore finds its own leave and changes
        nothing. ``details`` is what :meth:`create_leave` takes.
        """
        if is_own_grant(granted_by, user_id):
            raise ValueError(
                "You cannot grant your own leave of absence. Submit a leave "
                "request, or ask another officer."
            )
        if end_date is not None and end_date < start_date:
            raise ValueError("end_date must be on or after start_date")
        # The member's row serializes two officers, or a double click; the
        # locking read of the leaves then sees what the first one committed.
        await self.db.execute(
            select(User.id)
            .where(User.id == user_id, User.organization_id == organization_id)
            .with_for_update()
        )
        touching = await self.leaves_touching(
            organization_id, user_id, start_date, end_date, for_update=True
        )
        if len(touching) > 1:
            raise ValueError(
                "These dates touch more than one of this member's leaves. Edit "
                "one of them to cover the dates, and remove the other."
            )
        if not touching:
            leave = await self.create_leave(
                organization_id=organization_id,
                user_id=user_id,
                start_date=start_date,
                end_date=end_date,
                granted_by=granted_by,
                **details,
            )
            return leave, None
        existing = touching[0]
        had = (existing.start_date, existing.end_date)
        if days_within(start_date, end_date, *had):
            # Ends the transaction, and the locks with it.
            await self.db.commit()
            await self.db.refresh(existing)
            return existing, had
        extended = await self.update_leave(
            organization_id=organization_id,
            leave_id=str(existing.id),
            start_date=min(existing.start_date, start_date),
            end_date=(
                None
                if end_date is None or existing.end_date is None
                else max(existing.end_date, end_date)
            ),
        )
        if extended is None:  # pragma: no cover - locked above
            raise ValueError("Leave of absence not found")
        return extended, had

    async def list_leaves(
        self,
        organization_id: str,
        user_id: Optional[str] = None,
        active_only: bool = True,
    ) -> List[MemberLeaveOfAbsence]:
        """List leave of absence records for an organization, optionally filtered by user."""
        query = select(MemberLeaveOfAbsence).where(
            MemberLeaveOfAbsence.organization_id == organization_id
        )
        if user_id:
            query = query.where(MemberLeaveOfAbsence.user_id == user_id)
        if active_only:
            query = query.where(MemberLeaveOfAbsence.active.is_(True))
        # The id breaks start_date ties so the order is total: the list
        # endpoint is read page by page, and a tie that sorted differently on
        # the next request would repeat one leave and skip another.
        query = query.order_by(
            MemberLeaveOfAbsence.start_date.desc(), MemberLeaveOfAbsence.id
        )
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_leave(
        self, organization_id: str, leave_id: str
    ) -> Optional[MemberLeaveOfAbsence]:
        """Get a single leave of absence record."""
        result = await self.db.execute(
            select(MemberLeaveOfAbsence).where(
                MemberLeaveOfAbsence.id == leave_id,
                MemberLeaveOfAbsence.organization_id == organization_id,
            )
        )
        member_leave_of_absence: Optional[MemberLeaveOfAbsence] = (
            result.scalar_one_or_none()
        )
        return member_leave_of_absence

    async def update_leave(
        self,
        organization_id: str,
        leave_id: str,
        **kwargs,
    ) -> Optional[MemberLeaveOfAbsence]:
        """Update a leave of absence record.

        Syncs changes to the linked training waiver when dates or
        exempt_from_training_waiver are modified.
        """
        leave = await self.get_leave(organization_id, leave_id)
        if not leave:
            return None

        if "leave_type" in kwargs and kwargs["leave_type"] is not None:
            try:
                kwargs["leave_type"] = LeaveType(kwargs["leave_type"])
            except ValueError:
                kwargs["leave_type"] = LeaveType.OTHER

        was_active = bool(leave.active)
        apply_updates(leave, kwargs)

        # Validate date order on the resulting record — the create path enforces
        # this but the update path previously did not, allowing an inverted range.
        if leave.end_date is not None and leave.end_date < leave.start_date:
            raise ValueError("end_date must be on or after start_date")

        # Handle exempt_from_training_waiver toggle
        exempt_changed = (
            "exempt_from_training_waiver" in kwargs
            and kwargs["exempt_from_training_waiver"] is not None
        )
        if exempt_changed:
            if leave.exempt_from_training_waiver and leave.linked_training_waiver_id:
                # Was not exempt, now is → deactivate linked waiver
                await self._deactivate_linked_waiver(
                    organization_id, leave.linked_training_waiver_id
                )
                leave.linked_training_waiver_id = None
            elif (
                not leave.exempt_from_training_waiver
                and not leave.linked_training_waiver_id
                # A leave that has been ended excuses nobody.
                and leave.active
            ):
                # Was exempt, now is not → create linked waiver
                lt_val = (
                    leave.leave_type.value
                    if hasattr(leave.leave_type, "value")
                    else str(leave.leave_type)
                )
                waiver_id = await self._create_linked_waiver(
                    organization_id=organization_id,
                    user_id=str(leave.user_id),
                    leave_type=lt_val,
                    start_date=leave.start_date,
                    end_date=leave.end_date,
                    reason=leave.reason,
                    granted_by=str(leave.granted_by) if leave.granted_by else None,
                )
                leave.linked_training_waiver_id = waiver_id

        # Sync date changes to linked waiver
        if leave.linked_training_waiver_id and not leave.exempt_from_training_waiver:
            # Presence in kwargs is the test, not truthiness: kwargs is an
            # exclude_unset dump, so clearing the end date (an open-ended
            # leave) has to propagate too, or the waiver keeps expiring on a
            # date the leave no longer has.
            waiver_updates: Dict[str, object] = {}
            if "start_date" in kwargs:
                waiver_updates["start_date"] = leave.start_date
            if "end_date" in kwargs:
                waiver_updates["end_date"] = leave.end_date
            if "leave_type" in kwargs:
                waiver_updates["waiver_type"] = _waiver_type(leave.leave_type)
            if "reason" in kwargs:
                waiver_updates["reason"] = _waiver_reason(leave.reason)
            if waiver_updates:
                await self._update_linked_waiver(
                    organization_id, leave.linked_training_waiver_id, **waiver_updates
                )

        # The waiver exists because of the leave, so it follows the leave's
        # active flag -- the same pairing deactivate_leave (the DELETE route)
        # applies. Without this, a PATCH of active=false ended the leave and
        # left the member excused from training for a leave nobody is on.
        if (
            "active" in kwargs
            and bool(leave.active) != was_active
            and leave.linked_training_waiver_id
        ):
            await self._update_linked_waiver(
                organization_id,
                leave.linked_training_waiver_id,
                active=bool(leave.active),
            )

        leave.updated_at = datetime.now(timezone.utc)
        await self.db.commit()
        await self.db.refresh(leave)
        return leave

    async def deactivate_leave(self, organization_id: str, leave_id: str) -> bool:
        """Soft-delete a leave of absence record and its linked training waiver."""
        leave = await self.get_leave(organization_id, leave_id)
        if not leave:
            return False
        leave.active = False
        leave.updated_at = datetime.now(timezone.utc)

        # Deactivate linked training waiver
        if leave.linked_training_waiver_id:
            await self._deactivate_linked_waiver(
                organization_id, leave.linked_training_waiver_id
            )

        await self.db.commit()
        return True

    # ------------------------------------------------------------------
    # Query helpers used by training / shift modules
    # ------------------------------------------------------------------

    async def get_active_leaves_for_user(
        self,
        organization_id: str,
        user_id: str,
        period_start: date,
        period_end: date,
    ) -> List[MemberLeaveOfAbsence]:
        """
        Return active leave records that overlap the given date range.

        Used by the training module to exclude months from rolling-period
        calculations and by the shift module to skip scheduling.
        """
        result = await self.db.execute(
            select(MemberLeaveOfAbsence).where(
                MemberLeaveOfAbsence.organization_id == organization_id,
                MemberLeaveOfAbsence.user_id == user_id,
                MemberLeaveOfAbsence.active.is_(True),
                MemberLeaveOfAbsence.start_date <= period_end,
                or_(
                    MemberLeaveOfAbsence.end_date >= period_start,
                    MemberLeaveOfAbsence.end_date.is_(None),  # permanent leave
                ),
            )
        )
        return list(result.scalars().all())

    async def get_active_leaves_for_users(
        self,
        organization_id: str,
        user_ids: List[str],
        period_start: date,
        period_end: date,
    ) -> Dict[str, List[MemberLeaveOfAbsence]]:
        """Batched form of ``get_active_leaves_for_user``.

        Returns a dict mapping each user_id to their overlapping active leave
        records, fetched in a single query so callers iterating over many
        members (e.g. the shift compliance report) avoid an N+1.
        Users with no leave are absent from the dict.
        """
        leaves_by_user: Dict[str, List[MemberLeaveOfAbsence]] = {}
        if not user_ids:
            return leaves_by_user
        result = await self.db.execute(
            select(MemberLeaveOfAbsence).where(
                MemberLeaveOfAbsence.organization_id == organization_id,
                MemberLeaveOfAbsence.user_id.in_(user_ids),
                MemberLeaveOfAbsence.active.is_(True),
                MemberLeaveOfAbsence.start_date <= period_end,
                or_(
                    MemberLeaveOfAbsence.end_date >= period_start,
                    MemberLeaveOfAbsence.end_date.is_(None),  # permanent leave
                ),
            )
        )
        for leave in result.scalars().all():
            leaves_by_user.setdefault(leave.user_id, []).append(leave)
        return leaves_by_user
