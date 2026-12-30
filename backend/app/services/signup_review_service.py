"""
Imported sign-ups for officers to settle.

A past sign-up the historical import could not back with recorded time is
listed here (``imported_signup_service`` fills the list). Scheduling managers
settle shifts and event managers settle events: the member was there, was not
there, somebody else covered for them, or the question does not matter (owner
decisions, 2026-12-28). No hours count until one of them says so, and members
are not asked.

The shifts and events are finalized history, whose own screens refuse changes,
so this writes the seat, the attendance and the check-in itself, under the
shift's or event's lock. Each answer can be taken back: the row remembers what
the answer wrote and what it replaced.
"""

from datetime import date, datetime, timedelta, timezone
from typing import Any, Collection, Dict, List, Optional, Sequence, Tuple

from dateutil.relativedelta import relativedelta
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.models.event import Event, EventRSVP, RSVPStatus
from app.models.historical_import import (
    ImportedRecordKind,
    ImportedSignupReview,
    SignupReviewKind,
    SignupReviewStatus,
)
from app.models.training import (
    AssignmentStatus,
    Shift,
    ShiftAssignment,
    ShiftAttendance,
    ShiftStatus,
)
from app.models.user import User
from app.services.admin_hours_service import AdminHoursService
from app.services.event_service import (
    EventService,
    answer_for_a_new_place,
    mark_present,
    restore_earlier_answer,
)
from app.services.imported_signup_service import (
    COVER_KEY,
    ImportedSignupService,
    closed_since_import,
)
from app.services.pre_shift_work_service import PreShiftWorkService
from app.services.scheduling_service import SchedulingService
from app.services.staffing_clearance_service import StaffingClearanceService
from app.utils.edit_window import as_utc
from app.utils.org_locks import SIGNUP_MATCHING, lock_organization_scope
from app.utils.org_scoping import assert_in_org
from app.utils.org_timezone import (
    local_day_start_utc,
    resolve_scheduling_timezone,
    today_in,
)

#: How far back the list looks unless asked for everything (owner decision,
#: 2026-12-28): older gaps are kept, but nobody is likely to remember them.
LOOKBACK = relativedelta(months=18)
#: A recorded time may start this far from the sign-up. Beyond it the date was
#: almost certainly mistyped.
_NEAR = timedelta(days=1)
_LONGEST = timedelta(hours=48)
_WAS_THERE = (
    "This member already has attendance recorded here. Dismiss the sign-up instead."
)

OPEN = SignupReviewStatus.OPEN.value
MATCHED = SignupReviewStatus.MATCHED.value
RECORDED = SignupReviewStatus.RECORDED.value
ABSENT = SignupReviewStatus.ABSENT.value
COVERED = SignupReviewStatus.COVERED.value
DISMISSED = SignupReviewStatus.DISMISSED.value

VIEW_OPEN = "open"
VIEW_MATCHED = "matched"
VIEW_SETTLED = "settled"
_VIEWS: Dict[str, Tuple[str, ...]] = {
    VIEW_OPEN: (OPEN,),
    VIEW_MATCHED: (MATCHED,),
    VIEW_SETTLED: (RECORDED, ABSENT, COVERED, DISMISSED),
}


class SignupReviewNotFound(LookupError):
    """No such sign-up in this department, for this kind of officer."""


def _name(first: Optional[str], last: Optional[str]) -> str:
    return " ".join(part for part in (first, last) if part)


def _minutes(start: datetime, end: datetime) -> int:
    return int((end - start).total_seconds() // 60)


class SignupReviewService:
    def __init__(self, db: AsyncSession):
        self.db = db
        self.signups = ImportedSignupService(db)

    # ------------------------------------------------------------------
    # The list
    # ------------------------------------------------------------------

    async def page(
        self,
        organization_id: str,
        kind: str,
        *,
        view: str = VIEW_OPEN,
        member_id: Optional[str] = None,
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
        include_older: bool = False,
        offset: int = 0,
        limit: int = 50,
    ) -> Dict[str, Any]:
        """Sign-ups of one kind, newest first, with how many open ones are
        older than the default 18 months."""
        org_id = str(organization_id)
        tz = await resolve_scheduling_timezone(self.db, org_id)
        since = local_day_start_utc(today_in(tz) - LOOKBACK, tz)
        scope = [
            ImportedSignupReview.organization_id == org_id,
            ImportedSignupReview.kind == kind,
            ImportedSignupReview.status.in_(_VIEWS[view]),
        ]
        if date_from is not None:
            scope.append(
                ImportedSignupReview.starts_at >= local_day_start_utc(date_from, tz)
            )
        if date_to is not None:
            scope.append(
                ImportedSignupReview.starts_at
                < local_day_start_utc(date_to + timedelta(days=1), tz)
            )
        older = 0
        if not include_older:
            older = (
                await self.db.scalar(
                    select(func.count(ImportedSignupReview.id)).where(
                        *scope, ImportedSignupReview.starts_at < since
                    )
                )
            ) or 0
            scope.append(ImportedSignupReview.starts_at >= since)

        named = await self.db.execute(
            select(User.id, User.first_name, User.last_name)
            .where(
                User.organization_id == org_id,
                User.id.in_(select(ImportedSignupReview.user_id).where(*scope)),
            )
            .order_by(User.last_name, User.first_name, User.id)
        )
        members = [
            {"id": str(uid), "name": _name(first, last)}
            for uid, first, last in named.all()
        ]
        if member_id:
            scope.append(ImportedSignupReview.user_id == str(member_id))
        total = (
            await self.db.scalar(
                select(func.count(ImportedSignupReview.id)).where(*scope)
            )
        ) or 0
        member, cover, officer = aliased(User), aliased(User), aliased(User)
        rows = await self.db.execute(
            select(
                ImportedSignupReview,
                ShiftAssignment.shift_id,
                member.first_name,
                member.last_name,
                cover.first_name,
                cover.last_name,
                officer.first_name,
                officer.last_name,
            )
            .join(member, member.id == ImportedSignupReview.user_id)
            .outerjoin(cover, cover.id == ImportedSignupReview.covered_by_user_id)
            .outerjoin(officer, officer.id == ImportedSignupReview.resolved_by)
            .outerjoin(
                ShiftAssignment,
                ShiftAssignment.id == ImportedSignupReview.shift_assignment_id,
            )
            .where(*scope)
            .order_by(ImportedSignupReview.starts_at.desc(), ImportedSignupReview.id)
            .offset(offset)
            .limit(limit)
        )
        return {
            "items": [
                {
                    "id": row.id,
                    "kind": row.kind,
                    "status": row.status,
                    "member_id": row.user_id,
                    "member": _name(first, last),
                    "activity": row.activity,
                    "title": row.title,
                    "starts_at": as_utc(row.starts_at),
                    "ends_at": as_utc(row.ends_at),
                    "has_times": row.has_times,
                    # An outreach sheet is not a shift anyone opens.
                    "shift_id": (
                        shift_id if row.kind == SignupReviewKind.SHIFT.value else None
                    ),
                    "event_id": row.event_id,
                    "matched_kind": row.matched_kind,
                    "covered_by": _name(cover_first, cover_last) or None,
                    "note": row.note,
                    "resolved_by": _name(by_first, by_last) or None,
                    "resolved_at": as_utc(row.resolved_at),
                }
                for (
                    row,
                    shift_id,
                    first,
                    last,
                    cover_first,
                    cover_last,
                    by_first,
                    by_last,
                ) in rows.all()
            ],
            "total": total,
            "older": older,
            "members": members,
        }

    async def members(self, organization_id: str) -> List[Dict[str, str]]:
        """Everyone who could have covered a sign-up, by name: these are past
        shifts, so former members still on record are included."""
        rows = await self.db.execute(
            select(User.id, User.first_name, User.last_name, User.username)
            .where(
                User.organization_id == str(organization_id),
                User.deleted_at.is_(None),
            )
            .order_by(User.last_name, User.first_name, User.id)
        )
        return [
            {"id": str(uid), "name": _name(first, last) or username or ""}
            for uid, first, last, username in rows.all()
        ]

    # ------------------------------------------------------------------
    # Loading
    # ------------------------------------------------------------------

    async def _row(
        self, organization_id: str, review_id: str, kinds: Collection[str]
    ) -> ImportedSignupReview:
        # Before the row, in the order an import takes them: an answer here
        # gives a sign-up its time, or frees it.
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        row = (
            await self.db.execute(
                select(ImportedSignupReview)
                .where(
                    ImportedSignupReview.id == str(review_id),
                    ImportedSignupReview.organization_id == str(organization_id),
                    ImportedSignupReview.kind.in_(list(kinds)),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if row is None:
            raise SignupReviewNotFound("Sign-up not found.")
        return row

    async def _open_row(
        self, organization_id: str, review_id: str, kinds: Collection[str]
    ) -> ImportedSignupReview:
        row = await self._row(organization_id, review_id, kinds)
        if row.status != OPEN:
            raise ValueError("This sign-up is already settled.")
        return row

    async def _seat(self, row: ImportedSignupReview) -> Optional[ShiftAssignment]:
        if not row.shift_assignment_id:
            return None
        return (
            await self.db.execute(
                select(ShiftAssignment).where(
                    ShiftAssignment.id == row.shift_assignment_id,
                    ShiftAssignment.organization_id == row.organization_id,
                )
            )
        ).scalar_one_or_none()

    async def _hold_seat(self, row: ImportedSignupReview) -> Optional[ShiftAssignment]:
        """The seat as it is now, for a change to it. Its shift is locked
        first, in the order the schedule's own writes take them."""
        seat = await self._seat(row)
        if seat is None:
            return None
        await self._lock_shift(row.organization_id, str(seat.shift_id))
        return (
            await self.db.execute(
                select(ShiftAssignment)
                .where(
                    ShiftAssignment.id == row.shift_assignment_id,
                    ShiftAssignment.organization_id == row.organization_id,
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()

    async def _lock_shift(self, organization_id: str, shift_id: str) -> Shift:
        return (
            await self.db.execute(
                select(Shift)
                .where(Shift.id == shift_id, Shift.organization_id == organization_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one()

    async def _lock_event(self, row: ImportedSignupReview) -> Event:
        """The event, held for a change to its attendance.

        The import closes the attendance of the past events it makes, and
        these questions are what it left open on them. Once an officer has
        reopened and closed one themselves, it takes
        ``events.reopen_attendance`` to change again, as anywhere else.
        """
        event = (
            await self.db.execute(
                select(Event)
                .where(
                    Event.id == row.event_id,
                    Event.organization_id == row.organization_id,
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one()
        if closed_since_import(event.attendance_finalized_at, event.created_at):
            raise ValueError(
                "Attendance for this event has been finalized since the import. "
                "Reopen it on the event first."
            )
        return event

    async def _refuse_not_held(self, row: ImportedSignupReview, event: Event) -> None:
        if event.is_cancelled or event.postponed_at is not None:
            what = "cancelled" if event.is_cancelled else "postponed"
            raise ValueError(
                f"This event has been {what} since the import, so attendance on "
                "its imported date cannot be recorded on it. Dismiss the "
                "sign-up instead."
            )
        if await self.signups.moved(row, event.start_datetime, event.end_datetime):
            raise ValueError(
                "This event has been moved since the import, so attendance on "
                "its imported date cannot be recorded on it. Dismiss the "
                "sign-up instead."
            )

    @staticmethod
    def _refuse_cancelled(shift: Shift) -> None:
        if shift.status == ShiftStatus.CANCELLED:
            raise ValueError(
                "This shift has been cancelled since the import, so attendance "
                "cannot be recorded on it. Dismiss the sign-up instead."
            )

    async def _rsvp(
        self, organization_id: str, event_id: str, user_id: str
    ) -> Optional[EventRSVP]:
        return (
            await self.db.execute(
                select(EventRSVP)
                .where(
                    EventRSVP.organization_id == organization_id,
                    EventRSVP.event_id == event_id,
                    EventRSVP.user_id == user_id,
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()

    async def _attendance(
        self, shift_id: str, user_id: str
    ) -> Optional[ShiftAttendance]:
        return (
            await self.db.execute(
                select(ShiftAttendance)
                .where(
                    ShiftAttendance.shift_id == shift_id,
                    ShiftAttendance.user_id == user_id,
                )
                .with_for_update()
            )
        ).scalar_one_or_none()

    async def _time_there(
        self, shift_id: str, user_id: str
    ) -> Optional[ShiftAttendance]:
        """Their attendance if it holds any time: one an officer cleared is
        only a place on the shift (see ``recorded_shift_time``)."""
        found = await self._attendance(shift_id, user_id)
        if found is None:
            return None
        came, left = as_utc(found.checked_in_at), as_utc(found.checked_out_at)
        if came is not None and left is not None:
            return found if left > came else None
        return found if came or left or found.duration_minutes else None

    async def _was_there(self, row: ImportedSignupReview) -> bool:
        """Whether the member has attendance where they signed up, recorded
        since the question was asked."""
        if row.kind == SignupReviewKind.EVENT.value:
            if not row.event_id:
                return False
            answer = await self._rsvp(
                row.organization_id, str(row.event_id), str(row.user_id)
            )
            return answer is not None and answer.checked_in
        seat = await self._seat(row)
        if seat is None:
            return False
        return await self._time_there(str(seat.shift_id), str(row.user_id)) is not None

    async def _refuse_if_there(self, row: ImportedSignupReview) -> None:
        if await self._was_there(row):
            raise ValueError(_WAS_THERE)

    async def _retotal(self, shift: Shift) -> None:
        """A finalized shift stores its hours; keep them the sum of its rows."""
        await self.db.flush()
        if shift.is_finalized:
            shift.total_hours = await PreShiftWorkService(self.db).shift_total_hours(
                str(shift.id)
            )

    @staticmethod
    def _settle(
        row: ImportedSignupReview, status: str, by: str, note: Optional[str]
    ) -> None:
        row.status = status
        row.note = (note or "").strip() or None
        row.resolved_by = str(by)
        row.resolved_at = datetime.now(timezone.utc)

    # ------------------------------------------------------------------
    # Answers
    # ------------------------------------------------------------------

    async def record_time(
        self,
        organization_id: str,
        review_id: str,
        kinds: Collection[str],
        by: str,
        start: datetime,
        end: datetime,
        note: Optional[str] = None,
    ) -> ImportedSignupReview:
        """The member was there, from ``start`` to ``end``.

        Nobody records their own time here: these are hours no clock saw, so
        a second person has to be the one saying so.
        """
        row = await self._open_row(organization_id, review_id, kinds)
        if str(row.user_id) == str(by):
            raise ValueError("Another officer has to record your own time.")
        start, end = as_utc(start) or start, as_utc(end) or end
        if end <= start:
            raise ValueError("The end time must be after the start time.")
        if end - start > _LONGEST:
            raise ValueError("Enter 48 hours or less.")
        if end > datetime.now(timezone.utc):
            raise ValueError("The time cannot be in the future.")
        signed_from = as_utc(row.starts_at) or row.starts_at
        signed_to = as_utc(row.ends_at) or row.ends_at
        if start < signed_from - _NEAR or start > signed_to + _NEAR:
            raise ValueError("The time must be within a day of the sign-up.")

        if row.kind == SignupReviewKind.SHIFT.value:
            await self._record_on_shift(row, start, end)
        else:
            await self._record_at_event(row, by, start, end)
        row.recorded_start_at, row.recorded_end_at = start, end
        self._settle(row, RECORDED, by, note)
        await self.db.commit()
        return row

    async def _record_on_shift(
        self, row: ImportedSignupReview, start: datetime, end: datetime
    ) -> None:
        seat = await self._seat(row)
        if seat is None:
            raise ValueError("The seat for this sign-up is no longer there.")
        shift = await self._lock_shift(row.organization_id, str(seat.shift_id))
        self._refuse_cancelled(shift)
        if await self._time_there(str(shift.id), str(row.user_id)) is not None:
            raise ValueError(
                "This member already has time on this shift. Dismiss the "
                "sign-up instead."
            )
        # One row per member and shift: an empty one gives way. Any calls on it
        # were counted for time that has since been cleared.
        empty = await self._attendance(str(shift.id), str(row.user_id))
        if empty is not None:
            await self.db.delete(empty)
            await self.db.flush()
        attendance = ShiftAttendance(
            shift_id=str(shift.id),
            user_id=str(row.user_id),
            checked_in_at=start,
            checked_out_at=end,
            duration_minutes=_minutes(start, end),
        )
        self.db.add(attendance)
        await self._retotal(shift)
        row.created_time_id = str(attendance.id)

    async def _record_at_event(
        self, row: ImportedSignupReview, by: str, start: datetime, end: datetime
    ) -> None:
        event = await self._lock_event(row)
        await self._refuse_not_held(row, event)
        now = datetime.now(timezone.utc)
        rsvp = await self._rsvp(row.organization_id, str(event.id), str(row.user_id))
        if rsvp is not None and rsvp.checked_in:
            raise ValueError(
                "This member is already checked in at this event. Dismiss the "
                "sign-up instead."
            )
        if rsvp is None:
            rsvp = EventRSVP(
                organization_id=row.organization_id,
                event_id=str(event.id),
                user_id=str(row.user_id),
                status=RSVPStatus.GOING,
                # A role on the event's sheet: crew, not audience.
                is_volunteer=row.shift_assignment_id is not None,
                responded_at=now,
            )
            self.db.add(rsvp)
            await self.db.flush()
            row.created_seat_id = str(rsvp.id)
            await mark_present(self.db, event, rsvp, None)
        else:
            row.previous_status = rsvp.status.value
            await mark_present(self.db, event, rsvp, rsvp.status)
        rsvp.checked_in = True
        rsvp.checked_in_at = start
        rsvp.override_check_in_at = start
        rsvp.override_check_out_at = end
        rsvp.override_duration_minutes = _minutes(start, end)
        rsvp.overridden_by = str(by)
        rsvp.overridden_at = now
        await self.db.flush()
        row.created_time_id = str(rsvp.id)
        # The event was finalized by the import, so nothing else will credit it.
        await EventService(self.db).credit_admin_hours_for_rsvp(
            event, rsvp, EventService.effective_end(event) or end
        )

    async def _mark_absent(self, row: ImportedSignupReview) -> None:
        seat = await self._seat(row)
        if seat is not None:
            row.previous_status = seat.assignment_status.value
            seat.assignment_status = AssignmentStatus.NO_SHOW

    async def mark_absent(
        self,
        organization_id: str,
        review_ids: Sequence[str],
        kinds: Collection[str],
        by: str,
        note: Optional[str] = None,
    ) -> int:
        """The members did not attend. One already settled is passed over, so
        a list another officer is working through is not refused whole. Nor is
        one naming somebody whose attendance has been recorded since."""
        return await self._each_open(
            organization_id, review_ids, kinds, by, note, ABSENT
        )

    async def dismiss(
        self,
        organization_id: str,
        review_ids: Sequence[str],
        kinds: Collection[str],
        by: str,
        note: Optional[str] = None,
    ) -> int:
        """Stop asking. Nothing on record changes, and it is not attendance."""
        return await self._each_open(
            organization_id, review_ids, kinds, by, note, DISMISSED
        )

    async def _each_open(
        self,
        organization_id: str,
        review_ids: Sequence[str],
        kinds: Collection[str],
        by: str,
        note: Optional[str],
        status: str,
    ) -> int:
        changed = present = 0
        # In one order, so two officers' overlapping lists cannot deadlock.
        for review_id in sorted({str(i) for i in review_ids}):
            row = await self._row(organization_id, review_id, kinds)
            if row.status != OPEN:
                continue
            if status == ABSENT:
                if await self._was_there(row):
                    present += 1
                    continue
                await self._mark_absent(row)
            self._settle(row, status, by, note)
            changed += 1
        if present and not changed:
            raise ValueError(_WAS_THERE)
        await self.db.commit()
        return changed

    async def _refuse_who_may_not_staff(self, shift: Shift, user_id: str) -> None:
        """Refuse a cover who is not cleared to staff, or is on leave, on a
        shift that is not over. These questions are about past shifts, but one
        reopened and moved to a later date is a crew still to come. The caller
        holds the shift's lock.
        """
        if shift.is_outreach or not shift.shift_date:
            return
        org_id = str(shift.organization_id)
        # A past shift is a record of who was there, which a hold placed since
        # does not change.
        if await SchedulingService(self.db)._shift_is_over(shift, org_id, locked=True):
            return
        if await StaffingClearanceService(self.db).kept_off_crew(
            org_id, [(user_id, shift.shift_date)]
        ):
            raise ValueError(
                "That member cannot be put on this shift: it is not over yet, "
                "and they are not cleared to staff or are on leave that day."
            )

    async def mark_covered(
        self,
        organization_id: str,
        review_id: str,
        kinds: Collection[str],
        by: str,
        covered_by_user_id: str,
        note: Optional[str] = None,
    ) -> ImportedSignupReview:
        """Somebody else took the sign-up. It moves to them, and becomes a
        question about them unless their own recorded time answers it."""
        row = await self._open_row(organization_id, review_id, kinds)
        await assert_in_org(
            self.db, User, covered_by_user_id, organization_id, label="Member"
        )
        cover_id = str(covered_by_user_id)
        if cover_id == str(row.user_id):
            raise ValueError("Choose a different member.")

        seat_id: Optional[str] = None
        rsvp_id: Optional[str] = None
        there: Optional[str] = None
        present = False
        event = await self._lock_event(row) if row.event_id else None
        if event is not None:
            await self._refuse_not_held(row, event)
        seat = await self._hold_seat(row)
        if seat is not None:
            shift = await self._lock_shift(row.organization_id, str(seat.shift_id))
            self._refuse_cancelled(shift)
            await self._refuse_if_there(row)
            theirs = (
                (
                    await self.db.execute(
                        select(ShiftAssignment)
                        .where(
                            ShiftAssignment.organization_id == row.organization_id,
                            ShiftAssignment.shift_id == str(shift.id),
                            ShiftAssignment.user_id == cover_id,
                        )
                        .with_for_update()
                    )
                )
                .scalars()
                .first()
            )
            await self._refuse_contradiction(
                row, cover_id, str(theirs.id) if theirs else None, str(shift.id)
            )
            if theirs is None:
                await self._refuse_who_may_not_staff(shift, cover_id)
                theirs = ShiftAssignment(
                    organization_id=row.organization_id,
                    shift_id=str(shift.id),
                    user_id=cover_id,
                    position=seat.position,
                    outreach_role=seat.outreach_role,
                    assignment_status=AssignmentStatus.CONFIRMED,
                    assigned_by=str(by),
                    confirmed_at=datetime.now(timezone.utc),
                )
                self.db.add(theirs)
                await self.db.flush()
                row.created_seat_id = str(theirs.id)
            seat_id = str(theirs.id)
            row.previous_status = seat.assignment_status.value
            seat.assignment_status = AssignmentStatus.CANCELLED
            if row.kind == SignupReviewKind.SHIFT.value:
                attendance = await self._time_there(str(shift.id), cover_id)
                there = str(attendance.id) if attendance is not None else None
        elif row.event_rsvp_id:
            await self._refuse_if_there(row)
            await self._refuse_contradiction(row, cover_id, None, None)
            mine = await self._rsvp(
                row.organization_id, str(row.event_id), str(row.user_id)
            )
            if mine is not None:
                row.previous_status = mine.status.value
                mine.status = RSVPStatus.NOT_GOING
            answer = await self._rsvp(row.organization_id, str(row.event_id), cover_id)
            if answer is None:
                await self.db.flush()
                answer = EventRSVP(
                    organization_id=row.organization_id,
                    event_id=str(row.event_id),
                    user_id=cover_id,
                    # The place given up may not have held a seat.
                    status=await answer_for_a_new_place(self.db, event, cover_id),
                    responded_at=datetime.now(timezone.utc),
                )
                self.db.add(answer)
                await self.db.flush()
                row.created_seat_id = str(answer.id)
            rsvp_id = str(answer.id)
        else:
            raise ValueError("The seat for this sign-up is no longer there.")

        if row.kind == SignupReviewKind.EVENT.value:
            answer = await self._rsvp(row.organization_id, str(row.event_id), cover_id)
            present = answer is not None and answer.checked_in

        row.covered_by_user_id = cover_id
        self._settle(row, COVERED, by, note)
        if not present and not await self._answers_of(row, cover_id, seat_id):
            await self._ask_about_cover(row, cover_id, seat_id, rsvp_id, there)
        await self.db.commit()
        return row

    async def _answers_of(
        self, row: ImportedSignupReview, cover_id: str, seat_id: Optional[str]
    ) -> set[str]:
        """Where the covering member's own questions for this seat or event
        stand; empty when they were never asked."""
        same: Any = (
            ImportedSignupReview.event_id == row.event_id
            if row.event_id
            else ImportedSignupReview.shift_assignment_id == seat_id
        )
        found = await self.db.scalars(
            select(ImportedSignupReview.status).where(
                ImportedSignupReview.organization_id == row.organization_id,
                ImportedSignupReview.kind == row.kind,
                ImportedSignupReview.user_id == cover_id,
                same,
            )
            # Another officer may be answering theirs at this moment.
            .with_for_update()
        )
        return {str(status) for status in found.all()}

    async def _refuse_contradiction(
        self,
        row: ImportedSignupReview,
        cover_id: str,
        seat_id: Optional[str],
        shift_id: Optional[str],
    ) -> None:
        """Refuse a cover by a member already answered as not having been
        there. Nobody would be asked again, so the two answers would stand."""
        answers = await self._answers_of(row, cover_id, seat_id)
        if not answers or answers - {ABSENT, COVERED, DISMISSED}:
            return
        if row.kind == SignupReviewKind.EVENT.value:
            answer = await self._rsvp(row.organization_id, str(row.event_id), cover_id)
            there = answer is not None and answer.checked_in
        else:
            there = (
                shift_id is not None
                and await self._time_there(shift_id, cover_id) is not None
            )
        if not there:
            raise ValueError(
                "That member's own sign-up here is already settled. Take back "
                "that answer first, then choose them."
            )

    @staticmethod
    def _cover_key(row: ImportedSignupReview) -> str:
        return f"{COVER_KEY}{row.id}"

    async def _ask_about_cover(
        self,
        row: ImportedSignupReview,
        cover_id: str,
        seat_id: Optional[str],
        rsvp_id: Optional[str],
        attendance_id: Optional[str],
    ) -> None:
        asked = ImportedSignupReview(
            organization_id=row.organization_id,
            historical_import_id=row.historical_import_id,
            source_system=row.source_system,
            seat_key=self._cover_key(row),
            kind=row.kind,
            status=OPEN,
            user_id=cover_id,
            shift_assignment_id=seat_id,
            event_id=row.event_id,
            event_rsvp_id=rsvp_id,
            activity=row.activity,
            title=row.title,
            starts_at=row.starts_at,
            ends_at=row.ends_at,
            has_times=row.has_times,
        )
        self.db.add(asked)
        await self.db.flush()
        if attendance_id is not None:
            asked.status = MATCHED
            asked.matched_kind = ImportedRecordKind.SHIFT_ATTENDANCE.value
            asked.matched_record_id = attendance_id
            return
        await self.signups.answer_from_records(asked)

    # ------------------------------------------------------------------
    # Taking an answer back
    # ------------------------------------------------------------------

    async def reopen(
        self, organization_id: str, review_id: str, kinds: Collection[str]
    ) -> ImportedSignupReview:
        """Undo an officer's answer and what it wrote, and ask again."""
        row = await self._row(organization_id, review_id, kinds)
        if row.status not in _VIEWS[VIEW_SETTLED]:
            raise ValueError("This sign-up has not been settled by an officer.")
        if row.event_id:
            await self._lock_event(row)
        seat = await self._hold_seat(row)
        if row.status == RECORDED:
            await self._take_back_time(row)
        elif row.status == COVERED:
            await self._take_back_cover(row)
        if row.status in (ABSENT, COVERED):
            wrote = (
                AssignmentStatus.NO_SHOW
                if row.status == ABSENT
                else AssignmentStatus.CANCELLED
            )
            # A seat an officer has changed since keeps what they said.
            if (
                seat is not None
                and row.previous_status
                and seat.assignment_status == wrote
            ):
                seat.assignment_status = AssignmentStatus(row.previous_status)
        row.status = OPEN
        row.note = None
        row.covered_by_user_id = None
        row.created_seat_id = None
        row.created_time_id = None
        row.recorded_start_at = None
        row.recorded_end_at = None
        row.previous_status = None
        row.resolved_by = None
        row.resolved_at = None
        await self.db.commit()
        return row

    @staticmethod
    def _unchanged(
        row: ImportedSignupReview,
        start: Optional[datetime],
        end: Optional[datetime],
        minutes: Optional[int],
        *,
        corrected: bool = False,
    ) -> None:
        """Refuse to take back time that has been corrected since. The length
        can be corrected on its own, so it is compared too."""
        came, left = as_utc(row.recorded_start_at), as_utc(row.recorded_end_at)
        if (
            corrected
            or (as_utc(start), as_utc(end)) != (came, left)
            or (came and left and minutes != _minutes(came, left))
        ):
            raise ValueError(
                "This time has been changed since it was recorded here. "
                f"Correct it on the {row.kind} instead."
            )

    async def _take_back_time(self, row: ImportedSignupReview) -> None:
        if row.kind == SignupReviewKind.SHIFT.value:
            seat = await self._seat(row)
            if seat is None:
                return
            shift = await self._lock_shift(row.organization_id, str(seat.shift_id))
            attendance = await self._attendance(str(shift.id), str(row.user_id))
            if attendance is not None and str(attendance.id) == row.created_time_id:
                self._unchanged(
                    row,
                    attendance.checked_in_at,
                    attendance.checked_out_at,
                    attendance.duration_minutes,
                    # Calls are only ever put on it afterwards.
                    corrected=attendance.call_count is not None,
                )
                await self.db.delete(attendance)
                await self._retotal(shift)
            return
        rsvp = await self._rsvp(
            row.organization_id, str(row.event_id), str(row.user_id)
        )
        if rsvp is None or str(rsvp.id) != row.created_time_id:
            return
        self._unchanged(
            row,
            rsvp.override_check_in_at,
            rsvp.override_check_out_at,
            rsvp.override_duration_minutes,
        )
        hours = AdminHoursService(self.db)
        still = await self.signups.other_match(row)
        rsvp.override_check_in_at = None
        rsvp.override_check_out_at = None
        rsvp.override_duration_minutes = None
        rsvp.overridden_by = None
        rsvp.overridden_at = None
        if still is not None:
            await self.signups.hand_over_recorded(row, still, rsvp)
            # The hours came from the officer's times. Those approved go back
            # to a supervisor (EV2-7).
            await hours.withdraw_unearned_event_entries(
                row.organization_id, rsvp_id=str(rsvp.id)
            )
            return
        if str(rsvp.id) == row.created_seat_id and not await self._asked_about(
            row, rsvp
        ):
            await hours.delete_event_attendance_entries(
                str(rsvp.id), row.organization_id
            )
            await self.db.delete(rsvp)
            await self.db.flush()
            return
        await hours.withdraw_unearned_event_entries(
            row.organization_id, rsvp_id=str(rsvp.id)
        )
        restore_earlier_answer(rsvp)
        if row.previous_status:
            # Crew keep Going through a postponement, but not through this.
            rsvp.status = RSVPStatus(row.previous_status)
        rsvp.checked_in = False
        rsvp.checked_in_at = None

    async def _take_back_cover(self, row: ImportedSignupReview) -> None:
        asked = (
            await self.db.execute(
                select(ImportedSignupReview)
                .where(
                    ImportedSignupReview.organization_id == row.organization_id,
                    ImportedSignupReview.source_system == row.source_system,
                    ImportedSignupReview.seat_key == self._cover_key(row),
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        other = await self._other_cover(row)
        if other is not None:
            # The same member covered a second sign-up here, and it may rest on
            # the question and seat this one made: hand them over. A role and a
            # place at one event are two seats, so there only the question goes
            # over, to be about the seat that stays.
            if bool(other.shift_assignment_id) == bool(row.shift_assignment_id):
                other.created_seat_id = other.created_seat_id or row.created_seat_id
                row.created_seat_id = None
            elif asked is not None:
                # What an answer would undo belongs to the seat it was about.
                self._refuse_settled(asked)
                await self._move_to_seat_of(asked, other)
            if asked is not None:
                asked.seat_key = self._cover_key(other)
                asked.source_system = other.source_system
                asked.historical_import_id = other.historical_import_id
                await self._ask_again_for(asked, other)
            await self.db.flush()
        elif asked is not None:
            self._refuse_settled(asked)
            if asked.status == MATCHED:
                await self.signups.unback(asked)
            await self.db.delete(asked)
            await self.db.flush()
        if row.created_seat_id:
            model: Any = ShiftAssignment if row.shift_assignment_id else EventRSVP
            made = (
                await self.db.execute(
                    select(model)
                    .where(
                        model.id == row.created_seat_id,
                        model.organization_id == row.organization_id,
                    )
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            ).scalar_one_or_none()
            if made is not None and not await self._in_use(row, made):
                await self.db.delete(made)
                await self.db.flush()
        if row.event_rsvp_id and row.previous_status:
            mine = await self._rsvp(
                row.organization_id, str(row.event_id), str(row.user_id)
            )
            # An answer changed since, such as by an officer checking the
            # member in, is no longer the one the cover wrote.
            if mine is not None and mine.status == RSVPStatus.NOT_GOING:
                mine.status = RSVPStatus(row.previous_status)
            elif (
                mine is not None
                and mine.answer_before_check_in == RSVPStatus.NOT_GOING.value
            ):
                mine.answer_before_check_in = row.previous_status

    @staticmethod
    def _refuse_settled(asked: ImportedSignupReview) -> None:
        if asked.status in _VIEWS[VIEW_SETTLED]:
            raise ValueError(
                "The covering member's own sign-up has been settled. "
                "Reopen that one first."
            )

    async def _ask_again_for(
        self, asked: ImportedSignupReview, cover: ImportedSignupReview
    ) -> None:
        """Weigh a question against the hours of the cover it is now about,
        which may differ on another roster. Time that answered the old hours
        may not answer these, unless it is their attendance on the shift
        itself. Called once the question has the cover's seat, so dropping
        the old match clears the check-in and not the place."""
        if asked.status not in (OPEN, MATCHED) or (
            (asked.starts_at, asked.ends_at, asked.has_times)
            == (cover.starts_at, cover.ends_at, cover.has_times)
        ):
            return
        if asked.status == MATCHED and not (
            await self.signups.on_their_own_shift([asked])
        ):
            await self.signups.unback(asked)
        asked.starts_at = cover.starts_at
        asked.ends_at = cover.ends_at
        asked.has_times = cover.has_times
        if asked.status == OPEN:
            await self.signups.answer_from_records(asked)

    async def _move_to_seat_of(
        self, asked: ImportedSignupReview, cover: ImportedSignupReview
    ) -> None:
        """Make a question about the seat its member took for this cover."""
        seat = await self._seat(cover)
        if seat is None:
            rsvp = await self._rsvp(
                cover.organization_id, str(cover.event_id), str(asked.user_id)
            )
            asked.shift_assignment_id = None
            asked.event_rsvp_id = str(rsvp.id) if rsvp is not None else None
            if asked.created_seat_id and asked.created_seat_id == asked.event_rsvp_id:
                # Matching made this answer for the role; it goes with the
                # cover it is now about.
                cover.created_seat_id = cover.created_seat_id or asked.created_seat_id
                asked.created_seat_id = None
            return
        theirs = await self.db.scalar(
            select(ShiftAssignment.id)
            .where(
                ShiftAssignment.organization_id == cover.organization_id,
                ShiftAssignment.shift_id == seat.shift_id,
                ShiftAssignment.user_id == asked.user_id,
            )
            .limit(1)
            .with_for_update()
        )
        asked.shift_assignment_id = str(theirs) if theirs is not None else None
        asked.event_rsvp_id = None

    async def _other_cover(
        self, row: ImportedSignupReview
    ) -> Optional[ImportedSignupReview]:
        """Another sign-up here that the same member is said to have covered,
        whichever import it came from: the member is asked about both once."""
        query = select(ImportedSignupReview).where(
            ImportedSignupReview.organization_id == row.organization_id,
            ImportedSignupReview.kind == row.kind,
            ImportedSignupReview.status == COVERED,
            ImportedSignupReview.covered_by_user_id == row.covered_by_user_id,
            ImportedSignupReview.id != row.id,
        )
        if row.event_id:
            query = query.where(ImportedSignupReview.event_id == row.event_id)
        else:
            seat = await self._seat(row)
            if seat is None:
                return None
            query = query.join(
                ShiftAssignment,
                ShiftAssignment.id == ImportedSignupReview.shift_assignment_id,
            ).where(ShiftAssignment.shift_id == seat.shift_id)
        same_seat = (
            ImportedSignupReview.shift_assignment_id.isnot(None)
            if row.shift_assignment_id
            else ImportedSignupReview.shift_assignment_id.is_(None)
        )
        return (
            await self.db.execute(
                query.order_by(same_seat.desc(), ImportedSignupReview.id)
                .limit(1)
                .with_for_update(of=ImportedSignupReview)
            )
        ).scalar_one_or_none()

    async def _asked_about(self, row: ImportedSignupReview, made: Any) -> bool:
        """Whether another sign-up is about this seat. Deleting the seat would
        delete that question, or its answer, with it."""
        column = (
            ImportedSignupReview.event_rsvp_id
            if isinstance(made, EventRSVP)
            else ImportedSignupReview.shift_assignment_id
        )
        found = await self.db.execute(
            select(ImportedSignupReview.id)
            .where(
                ImportedSignupReview.organization_id == row.organization_id,
                ImportedSignupReview.id != row.id,
                column == str(made.id),
            )
            .limit(1)
            .with_for_update()
        )
        return found.scalar_one_or_none() is not None

    async def _in_use(self, row: ImportedSignupReview, made: Any) -> bool:
        """Whether the covering member's seat has since been given time of its
        own by another screen, or is what another sign-up is about."""
        if await self._asked_about(row, made):
            return True
        if isinstance(made, EventRSVP):
            # Matching's own check-in has been cleared by now, unless another
            # sign-up still rests on it.
            return (
                made.checked_in
                or made.override_check_in_at is not None
                or made.override_check_out_at is not None
                or made.override_duration_minutes is not None
                or made.checked_out_at is not None
            )
        return await self._attendance(str(made.shift_id), str(made.user_id)) is not None
