"""
Imported sign-ups nothing recorded backs: keeping the officers' list.

The staffing roster commit flags what it could not back with recorded time
(``flag``). Importing more hours afterwards settles what those hours answer
(``recheck``), and undoing an import of hours opens again what they had
answered (``reopen_unbacked``). What an officer decides is
``signup_review_service``; nothing here changes a row an officer has settled.
"""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Dict, Iterable, Iterator, List, Optional, Sequence, Set, Tuple
from zoneinfo import ZoneInfo

from sqlalchemy import delete, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.admin_hours import (
    AdminHoursEntry,
    AdminHoursEntryMethod,
    AdminHoursEntryStatus,
)
from app.models.event import EventRSVP
from app.models.external_shift_hours import (
    ExternalShiftHours,
    ExternalShiftHoursStatus,
)
from app.models.historical_import import (
    HistoricalImport,
    ImportedRecordKind,
    ImportedSignupReview,
    SignupReviewKind,
    SignupReviewStatus,
)
from app.models.training import (
    Shift,
    ShiftAttendance,
    TrainingRecord,
    TrainingStatus,
)
from app.services import imported_signup_match as signup_match
from app.utils.edit_window import as_utc
from app.utils.org_timezone import local_date, resolve_scheduling_timezone

_CHUNK = 500
# An overnight entry can start the day before the sign-up it backs.
_MARGIN = timedelta(days=2)

# Begins the key of the question an officer's "someone else covered" asks about
# the covering member, whose seat the roster never wrote.
COVER_KEY = "cover:"

# What an officer has answered; never changed by an import.
SETTLED = (
    SignupReviewStatus.RECORDED.value,
    SignupReviewStatus.ABSENT.value,
    SignupReviewStatus.COVERED.value,
)


def _chunks(values: Iterable[str]) -> Iterator[List[str]]:
    ordered = sorted(set(values))
    for start in range(0, len(ordered), _CHUNK):
        yield ordered[start : start + _CHUNK]


@dataclass(frozen=True)
class FlaggedSeat:
    """One roster seat no shift hours were paired with, as written."""

    signup: signup_match.OpenSignup
    activity: str
    title: str
    shift_assignment_id: Optional[str] = None
    event_id: Optional[str] = None
    event_rsvp_id: Optional[str] = None


class ImportedSignupService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------------------------------------------
    # Recorded time
    # ------------------------------------------------------------------

    async def time_entries(
        self,
        organization_id: str,
        user_ids: Iterable[str],
        first: date,
        last: date,
        tz: ZoneInfo,
        *,
        include_shifts: bool = False,
    ) -> List[signup_match.TimeEntry]:
        """The members' recorded time between these days, of every kind.

        Shift attendance is left out unless asked for: the roster commit has
        already paired it by its own rules. Hours credited from an event's
        attendance are never evidence, because they come from the check-in
        this is deciding.
        """
        org_id = str(organization_id)
        first, last = first - _MARGIN, last + _MARGIN
        low = datetime.combine(first, time(0), tzinfo=timezone.utc)
        high = datetime.combine(last, time(0), tzinfo=timezone.utc)
        found: List[signup_match.TimeEntry] = []

        def add(
            kind: ImportedRecordKind,
            record_id: Any,
            user_id: Any,
            start: Optional[datetime],
            end: Optional[datetime],
            day: Optional[date],
            recorded_at: Optional[datetime],
        ) -> None:
            start, end = as_utc(start), as_utc(end)
            if start is not None:
                day = local_date(start, tz)
            if day is None:
                return
            timed = start is not None and end is not None and end > start
            found.append(
                signup_match.TimeEntry(
                    kind=kind,
                    record_id=str(record_id),
                    user_id=str(user_id),
                    day=day,
                    start=start if timed else None,
                    end=end if timed else None,
                    recorded_at=as_utc(recorded_at),
                )
            )

        for users in _chunks(user_ids):
            external = await self.db.execute(
                select(
                    ExternalShiftHours.id,
                    ExternalShiftHours.user_id,
                    ExternalShiftHours.start_at,
                    ExternalShiftHours.end_at,
                    ExternalShiftHours.shift_date,
                    ExternalShiftHours.created_at,
                ).where(
                    ExternalShiftHours.organization_id == org_id,
                    ExternalShiftHours.user_id.in_(users),
                    ExternalShiftHours.status == ExternalShiftHoursStatus.COUNTED.value,
                    ExternalShiftHours.shift_date.between(first, last),
                )
            )
            for row in external.all():
                add(ImportedRecordKind.EXTERNAL_SHIFT_HOURS, *row)

            admin = await self.db.execute(
                select(
                    AdminHoursEntry.id,
                    AdminHoursEntry.user_id,
                    AdminHoursEntry.clock_in_at,
                    AdminHoursEntry.clock_out_at,
                    AdminHoursEntry.created_at,
                ).where(
                    AdminHoursEntry.organization_id == org_id,
                    AdminHoursEntry.user_id.in_(users),
                    AdminHoursEntry.status.in_(
                        [AdminHoursEntryStatus.PENDING, AdminHoursEntryStatus.APPROVED]
                    ),
                    AdminHoursEntry.entry_method
                    != AdminHoursEntryMethod.EVENT_ATTENDANCE,
                    AdminHoursEntry.clock_in_at.between(low, high),
                )
            )
            for rid, user_id, clock_in, clock_out, made in admin.all():
                add(
                    ImportedRecordKind.ADMIN_HOURS_ENTRY,
                    rid,
                    user_id,
                    clock_in,
                    clock_out,
                    None,
                    made,
                )

            training = await self.db.execute(
                select(
                    TrainingRecord.id,
                    TrainingRecord.user_id,
                    TrainingRecord.completion_date,
                    TrainingRecord.start_time,
                    TrainingRecord.hours_completed,
                    TrainingRecord.created_at,
                ).where(
                    TrainingRecord.organization_id == org_id,
                    TrainingRecord.user_id.in_(users),
                    TrainingRecord.status == TrainingStatus.COMPLETED,
                    TrainingRecord.voided_at.is_(None),
                    TrainingRecord.completion_date.between(first, last),
                )
            )
            for rid, user_id, day, began, hours, saved in training.all():
                started: Optional[datetime] = None
                ended: Optional[datetime] = None
                if day is not None and began is not None and hours:
                    started = datetime.combine(day, began, tzinfo=tz).astimezone(
                        timezone.utc
                    )
                    ended = started + timedelta(hours=float(hours))
                add(
                    ImportedRecordKind.TRAINING_RECORD,
                    rid,
                    user_id,
                    started,
                    ended,
                    day,
                    saved,
                )

            if include_shifts:
                shifts = await self.db.execute(
                    select(
                        ShiftAttendance.id,
                        ShiftAttendance.user_id,
                        ShiftAttendance.checked_in_at,
                        ShiftAttendance.checked_out_at,
                        ShiftAttendance.duration_minutes,
                        Shift.shift_date,
                        ShiftAttendance.created_at,
                    )
                    .join(Shift, Shift.id == ShiftAttendance.shift_id)
                    .where(
                        Shift.organization_id == org_id,
                        Shift.is_outreach.is_(False),
                        ShiftAttendance.user_id.in_(users),
                        Shift.shift_date.between(first, last),
                    )
                )
                for rid, user_id, came, left, minutes, day, made in shifts.all():
                    if came is not None and left is None and minutes:
                        left = came + timedelta(minutes=int(minutes))
                    add(
                        ImportedRecordKind.SHIFT_ATTENDANCE,
                        rid,
                        user_id,
                        came,
                        left,
                        day,
                        made,
                    )
        return found

    async def spoken_for(
        self, organization_id: str, roster: Optional[HistoricalImport] = None
    ) -> Set[Tuple[str, str]]:
        """Records already backing a flagged sign-up: one entry backs one
        sign-up. A roster's own rows are left out when it is the one being
        matched again, or its second look would find its first in the way."""
        query = select(
            ImportedSignupReview.matched_kind,
            ImportedSignupReview.matched_record_id,
        ).where(
            ImportedSignupReview.organization_id == str(organization_id),
            ImportedSignupReview.matched_record_id.isnot(None),
        )
        if roster is not None:
            query = query.where(
                ImportedSignupReview.source_system != roster.source_system
            )
        rows = await self.db.execute(query)
        return {(str(kind), str(rid)) for kind, rid in rows.all()}

    async def answered_keys(self, roster: HistoricalImport) -> Set[str]:
        """The roster's seats that are listed and no longer open: hours
        imported since, or an officer, answered them."""
        rows = await self.db.execute(
            select(ImportedSignupReview.seat_key).where(
                ImportedSignupReview.organization_id == roster.organization_id,
                ImportedSignupReview.source_system == roster.source_system,
                ImportedSignupReview.status != SignupReviewStatus.OPEN.value,
            )
        )
        return {str(key) for key in rows.scalars().all()}

    async def match(
        self,
        organization_id: str,
        signups: Sequence[signup_match.OpenSignup],
        tz: ZoneInfo,
        *,
        include_shifts: bool = False,
        extra: Sequence[signup_match.TimeEntry] = (),
        roster: Optional[HistoricalImport] = None,
    ) -> Dict[str, signup_match.TimeEntry]:
        """Which of these sign-ups other recorded time backs."""
        if not signups:
            return {}
        entries = await self.time_entries(
            organization_id,
            {s.user_id for s in signups},
            min(s.day for s in signups),
            max(s.day for s in signups),
            tz,
            include_shifts=include_shifts,
        )
        taken = await self.spoken_for(organization_id, roster)
        return signup_match.match(
            signups, [e for e in [*entries, *extra] if e.ref not in taken]
        )

    # ------------------------------------------------------------------
    # Writing the list
    # ------------------------------------------------------------------

    async def flag(
        self,
        record: HistoricalImport,
        seats: Sequence[FlaggedSeat],
        matched: Dict[str, signup_match.TimeEntry],
    ) -> int:
        """List the seats, open or already backed, and return how many this
        adds as open. A seat an earlier commit listed is not listed twice
        (pitfall #36); if it is still open and ``matched`` now answers it,
        because the reviewer has paired it since, it is settled."""
        listed: Set[str] = set()
        rows = await self.db.execute(
            select(ImportedSignupReview)
            .where(
                ImportedSignupReview.organization_id == record.organization_id,
                ImportedSignupReview.source_system == record.source_system,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        for row in rows.scalars().all():
            listed.add(row.seat_key)
            backing = matched.get(row.seat_key)
            if backing and row.status == SignupReviewStatus.OPEN.value:
                await self.back(row, backing)
        opened = 0
        for seat in seats:
            signup = seat.signup
            if signup.key in listed:
                continue
            entry = matched.get(signup.key)
            self.db.add(
                ImportedSignupReview(
                    organization_id=record.organization_id,
                    historical_import_id=record.id,
                    source_system=record.source_system,
                    seat_key=signup.key,
                    kind=signup.kind.value,
                    status=(
                        SignupReviewStatus.MATCHED.value
                        if entry
                        else SignupReviewStatus.OPEN.value
                    ),
                    user_id=signup.user_id,
                    shift_assignment_id=seat.shift_assignment_id,
                    event_id=seat.event_id,
                    event_rsvp_id=seat.event_rsvp_id,
                    activity=seat.activity[:200],
                    title=seat.title[:200],
                    starts_at=signup.start,
                    ends_at=signup.end,
                    has_times=signup.has_times,
                    matched_kind=entry.kind.value if entry else None,
                    matched_record_id=entry.record_id if entry else None,
                )
            )
            opened += entry is None
        await self.db.flush()
        return opened

    async def back(
        self, row: ImportedSignupReview, entry: signup_match.TimeEntry
    ) -> None:
        """Settle an open sign-up with the recorded time that answers it."""
        row.status = SignupReviewStatus.MATCHED.value
        row.matched_kind = entry.kind.value
        row.matched_record_id = entry.record_id
        if row.event_rsvp_id:
            await self._set_checked_in(
                row.organization_id, row.event_rsvp_id, row.starts_at
            )

    async def _set_checked_in(
        self, organization_id: str, rsvp_id: str, at: Optional[datetime]
    ) -> None:
        """Check an imported attendee in, or out again. ``updated_at`` is held
        where it was: it is how undo tells an officer's edit from an import's
        own write."""
        await self.db.execute(
            update(EventRSVP)
            .where(
                EventRSVP.organization_id == str(organization_id),
                EventRSVP.id == rsvp_id,
            )
            .values(
                checked_in=at is not None,
                checked_in_at=at,
                updated_at=EventRSVP.updated_at,
            )
            .execution_options(synchronize_session=False)
        )

    def _as_signup(
        self, row: ImportedSignupReview, tz: ZoneInfo
    ) -> signup_match.OpenSignup:
        start = as_utc(row.starts_at) or row.starts_at
        return signup_match.OpenSignup(
            key=row.id,
            user_id=str(row.user_id),
            kind=SignupReviewKind(row.kind),
            start=start,
            end=as_utc(row.ends_at) or row.ends_at,
            day=local_date(start, tz),
            has_times=row.has_times,
            flagged_at=as_utc(row.created_at),
        )

    async def recheck(self, organization_id: str) -> int:
        """Settle open sign-ups that time recorded since they were flagged
        backs, and return how many. The caller commits."""
        org_id = str(organization_id)
        rows = (
            (
                await self.db.execute(
                    select(ImportedSignupReview)
                    .where(
                        ImportedSignupReview.organization_id == org_id,
                        ImportedSignupReview.status == SignupReviewStatus.OPEN.value,
                    )
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            )
            .scalars()
            .all()
        )
        if not rows:
            return 0
        tz = await resolve_scheduling_timezone(self.db, org_id)
        matched = await self.match(
            org_id, [self._as_signup(r, tz) for r in rows], tz, include_shifts=True
        )
        for row in rows:
            entry = matched.get(row.id)
            if entry is None:
                continue
            await self.back(row, entry)
        await self.db.flush()
        return len(matched)

    async def reopen_unbacked(self, organization_id: str) -> int:
        """Open again every sign-up whose backing record is gone, once an
        import of hours has been undone. The caller commits."""
        org_id = str(organization_id)
        models: Dict[str, Any] = {
            ImportedRecordKind.SHIFT_ATTENDANCE.value: ShiftAttendance,
            ImportedRecordKind.EXTERNAL_SHIFT_HOURS.value: ExternalShiftHours,
            ImportedRecordKind.ADMIN_HOURS_ENTRY.value: AdminHoursEntry,
            ImportedRecordKind.TRAINING_RECORD.value: TrainingRecord,
        }
        rows = (
            (
                await self.db.execute(
                    select(ImportedSignupReview)
                    .where(
                        ImportedSignupReview.organization_id == org_id,
                        ImportedSignupReview.status == SignupReviewStatus.MATCHED.value,
                    )
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            )
            .scalars()
            .all()
        )
        reopened = 0
        for kind, model in models.items():
            mine = [r for r in rows if r.matched_kind == kind]
            standing: Set[str] = set()
            for ids in _chunks(str(r.matched_record_id) for r in mine):
                found = await self.db.execute(select(model.id).where(model.id.in_(ids)))
                standing.update(str(i) for i in found.scalars().all())
            for row in mine:
                if str(row.matched_record_id) in standing:
                    continue
                row.status = SignupReviewStatus.OPEN.value
                row.matched_kind = None
                row.matched_record_id = None
                if row.event_rsvp_id:
                    await self._set_checked_in(org_id, row.event_rsvp_id, None)
                reopened += 1
        await self.db.flush()
        return reopened

    # ------------------------------------------------------------------
    # Undoing the roster
    # ------------------------------------------------------------------

    async def settled_record_ids(self, record: HistoricalImport) -> Set[str]:
        """The seats and check-ins officers have answered for: undo keeps them
        as an officer's work, however soon after the import the answer came."""
        rows = await self.db.execute(
            select(
                ImportedSignupReview.shift_assignment_id,
                ImportedSignupReview.event_rsvp_id,
            ).where(
                ImportedSignupReview.organization_id == record.organization_id,
                ImportedSignupReview.historical_import_id == record.id,
                ImportedSignupReview.status.in_(SETTLED),
            )
        )
        return {str(rid) for pair in rows.all() for rid in pair if rid}

    async def forget(self, record: HistoricalImport, kept: Set[str]) -> None:
        """Drop the undone roster's questions. One whose seat stays keeps its
        row, as does a question about a member an officer said covered, and an
        officer's answer is never dropped here."""
        rows = await self.db.execute(
            select(
                ImportedSignupReview.id,
                ImportedSignupReview.seat_key,
                ImportedSignupReview.shift_assignment_id,
                ImportedSignupReview.event_rsvp_id,
            ).where(
                ImportedSignupReview.organization_id == record.organization_id,
                ImportedSignupReview.historical_import_id == record.id,
                or_(
                    ImportedSignupReview.status == SignupReviewStatus.OPEN.value,
                    ImportedSignupReview.status == SignupReviewStatus.MATCHED.value,
                    ImportedSignupReview.status == SignupReviewStatus.DISMISSED.value,
                ),
            )
        )
        gone = [
            str(rid)
            for rid, key, seat_id, rsvp_id in rows.all()
            if not key.startswith(COVER_KEY)
            and str(seat_id) not in kept
            and str(rsvp_id) not in kept
        ]
        for ids in _chunks(gone):
            await self.db.execute(
                delete(ImportedSignupReview)
                .where(
                    ImportedSignupReview.organization_id == record.organization_id,
                    ImportedSignupReview.id.in_(ids),
                )
                .execution_options(synchronize_session=False)
            )
