"""
Imported sign-ups nothing recorded backs: keeping the officers' list.

The staffing roster commit flags what it could not back with recorded time
(``flag``). Importing more hours afterwards settles what those hours answer
(``recheck``), and undoing an import of hours opens again what they had
answered (``reopen_unbacked``). Time an officer approves or restores is weighed
the same way (``recheck_records``). What an officer decides is
``signup_review_service``; nothing here changes a row an officer has settled.
"""

from dataclasses import dataclass, replace
from datetime import date, datetime, time, timedelta, timezone
from typing import (
    Any,
    Collection,
    Dict,
    Iterable,
    Iterator,
    List,
    Mapping,
    Optional,
    Sequence,
    Set,
    Tuple,
    Union,
)
from zoneinfo import ZoneInfo

from sqlalchemy import Select, and_, delete, exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import SessionTransaction
from sqlalchemy.orm.attributes import flag_modified

from app.core.event_audience import INCLUDE_RESTRICTED
from app.models.admin_hours import (
    AdminHoursEntry,
    AdminHoursEntryMethod,
    AdminHoursEntryStatus,
)
from app.models.event import Event, EventRSVP, RSVPStatus
from app.models.external_shift_hours import (
    ExternalShiftHours,
    ExternalShiftHoursStatus,
)
from app.models.historical_import import (
    HistoricalImport,
    ImportedRecordKind,
    ImportedSignupReview,
    ImportedSourceRecord,
    SignupReviewKind,
    SignupReviewStatus,
)
from app.models.training import (
    CohortMissedClass,
    Shift,
    ShiftAssignment,
    ShiftAttendance,
    TrainingRecord,
    TrainingStatus,
    TrainingSubmission,
)
from app.models.user import User
from app.services import imported_signup_match as signup_match
from app.services.historical_hours_match import unplaced_time
from app.services.historical_staffing_mapping import Decisions
from app.utils.edit_window import as_utc, changed_since
from app.utils.org_locks import SIGNUP_MATCHING, lock_organization_scope
from app.utils.org_timezone import (
    local_date,
    local_day_start_utc,
    resolve_scheduling_timezone,
)
from app.utils.volunteer_setup import credited_from

_CHUNK = 500
# An overnight entry can start the day before the sign-up it backs.
_MARGIN = timedelta(days=2)
#: Where a roster commit keeps, in its results, the shift attendance it paired
#: and the seat each went to.
PAIRED_HOURS = "paired_hours"


def closed_since_import(closed: Optional[datetime], made: Optional[datetime]) -> bool:
    """Whether an imported event's attendance was closed by an officer after
    the import, which closes the past events it makes itself, at the time it
    gives as their creation. Changing it then
    takes ``events.reopen_attendance``, as for any event."""
    closed, made = as_utc(closed), as_utc(made)
    return bool(closed and made and closed > made)


def attendance_is_settled(
    closed: Optional[datetime],
    made: Optional[datetime],
    postponed: Optional[datetime],
    cancelled: Optional[bool],
) -> bool:
    """Whether recorded time may no longer change who is checked in: an
    officer has closed the event since the import, or said it was not held then
    by postponing or cancelling it, which took back its attendance."""
    return postponed is not None or bool(cancelled) or closed_since_import(closed, made)


def moved_since_import(
    row: ImportedSignupReview,
    start: Optional[datetime],
    end: Optional[datetime],
    tz: ZoneInfo,
) -> bool:
    """Whether the event now runs at a time the sign-up was not for: an officer
    moved it in the event editor, which leaves no postponement behind. What was
    recorded on the old date is not attendance on the new one. A sign-up with
    only a date holds filler times from its midnight, so any hours that day are
    still the ones it was for."""
    begins, ends = as_utc(start), as_utc(end)
    signed_from, signed_to = as_utc(row.starts_at), as_utc(row.ends_at)
    if not (begins and ends and signed_from and signed_to):
        return False
    if not row.has_times:
        # To the next midnight on the department's clock: a day the clocks
        # change on is not 24 hours long.
        next_day = local_date(signed_from, tz) + timedelta(days=1)
        signed_to = max(signed_to, local_day_start_utc(next_day, tz))
    return begins >= signed_to or ends <= signed_from


# Recorded time checks members in at events, which only officers may do. So time
# a member entered for themselves counts only once somebody else has reviewed
# it, whatever the department asks for before the hours themselves count. An
# import is an officer's own statement and needs no further review.


def _vouched_outside_hours() -> List[Any]:
    entry = ExternalShiftHours
    return [
        entry.status == ExternalShiftHoursStatus.COUNTED.value,
        entry.vouched_for.is_(True),
    ]


def _vouched_admin_hours() -> List[Any]:
    entry = AdminHoursEntry
    return [
        entry.status == AdminHoursEntryStatus.APPROVED,
        or_(
            and_(
                entry.entry_method == AdminHoursEntryMethod.IMPORT,
                entry.times_changed_by_member.is_(False),
            ),
            # Null, so never true, when the department's settings approved it
            # with no reviewer. Outreach credit is the same: any member who may
            # record outreach can log it for another.
            entry.approved_by != entry.user_id,
        ),
    ]


def _vouched_training() -> List[Any]:
    record = TrainingRecord
    self_reported = (
        select(TrainingSubmission.id)
        .where(
            TrainingSubmission.organization_id == record.organization_id,
            TrainingSubmission.training_record_id == record.id,
            or_(
                TrainingSubmission.reviewed_by.is_(None),
                TrainingSubmission.reviewed_by == TrainingSubmission.submitted_by,
            ),
        )
        .correlate(record)
        .exists()
    )
    submitted = (
        select(TrainingSubmission.id)
        .where(
            TrainingSubmission.organization_id == record.organization_id,
            TrainingSubmission.training_record_id == record.id,
        )
        .correlate(record)
        .exists()
    )
    # A training officer can bring in a learning system's report that names
    # themselves. A submission keeps its member as the creator and is judged by
    # its review; an event's credit rests on its attendance.
    brought_in_by_another = or_(
        record.created_by.is_(None),
        record.created_by != record.user_id,
        record.source_event_id.isnot(None),
        submitted,
    )
    # Credit for a class held before the member joined its cohort: they
    # covered the material some other way, so the class's date says nothing
    # about where they were.
    missed = (
        select(CohortMissedClass.id)
        .where(
            CohortMissedClass.organization_id == record.organization_id,
            CohortMissedClass.training_record_id == record.id,
        )
        .correlate(record)
        .exists()
    )
    return [
        record.status == TrainingStatus.COMPLETED,
        record.voided_at.is_(None),
        ~self_reported,
        brought_in_by_another,
        ~missed,
    ]


def recorded_shift_time() -> List[Any]:
    """An attendance row with neither a time nor hours is a place on the
    shift, or one an officer cleared; its date alone does not say anybody was
    there. Nor does one corrected down to no time at all."""
    came, left = ShiftAttendance.checked_in_at, ShiftAttendance.checked_out_at
    return [
        or_(
            came.isnot(None),
            left.isnot(None),
            ShiftAttendance.duration_minutes > 0,
        ),
        or_(came.is_(None), left.is_(None), left > came),
    ]


def measured_shift_time() -> List[Any]:
    """``recorded_shift_time`` that says how long. A check-in or check-out
    alone puts somebody on the shift, and is not hours that could answer for
    anything else that day."""
    return [
        *recorded_shift_time(),
        or_(
            ShiftAttendance.duration_minutes > 0,
            and_(
                ShiftAttendance.checked_in_at.isnot(None),
                ShiftAttendance.checked_out_at.isnot(None),
            ),
        ),
    ]


def answer_untouched(rsvp: EventRSVP) -> bool:
    """Whether an event answer matching wrote is still as it wrote it. The time
    of change alone would miss an edit made right after."""
    made = as_utc(rsvp.responded_at)
    return (
        made is not None
        and not changed_since(rsvp.updated_at, made)
        and rsvp.status == RSVPStatus.GOING
        and rsvp.checked_out_at is None
        # Written when an officer closes the event's attendance.
        and rsvp.attendance_duration_minutes is None
        and rsvp.override_check_in_at is None
        and rsvp.override_check_out_at is None
        and rsvp.override_duration_minutes is None
    )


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
    #: The member is already checked in at the event.
    checked_in: bool = False


class ImportedSignupService:
    def __init__(self, db: AsyncSession):
        self.db = db
        self._matching_in: Optional[SessionTransaction] = None
        self._zones: Dict[str, ZoneInfo] = {}

    @property
    def _matching(self) -> bool:
        """Whether matching is held now. Bound to the transaction, whose
        commit lets go of the lock: a preview built after one only reads."""
        held = self._matching_in
        return held is not None and held is self.db.sync_session.get_transaction()

    async def lock_matching(self, organization_id: str) -> None:
        """Hold the department's matching until this transaction ends. One
        entry answers one sign-up, so whoever picks entries does it alone, and
        from here on reads what is already taken as it now stands rather than
        as it stood when the transaction began (pitfall #27)."""
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        self._matching_in = self.db.sync_session.get_transaction()

    def current[*Ts](self, query: Select[*Ts], of: Any = None) -> Select[*Ts]:
        """The query as a locking read once matching is held. ``of`` names the
        one table to lock where others are only joined. Whoever changes a row
        read here and weighs sign-ups again must take the matching lock before
        that row, or the two deadlock.

        Either way it sees restricted events: what a sign-up rests on does not
        depend on whether the officer whose work set this off is invited."""
        query = query.execution_options(**{INCLUDE_RESTRICTED: True})
        return query.with_for_update(of=of) if self._matching else query

    # ------------------------------------------------------------------
    # Recorded time
    # ------------------------------------------------------------------

    @staticmethod
    def _credit_began(row: Any) -> Optional[datetime]:
        """When the time an event credited began, by the rule that credited it
        (``EventService._credited_check_in_time``), with one difference: an
        officer can check somebody in after the event, and then the check-in
        does not say when they came."""
        stated = as_utc(row.override_check_in_at)
        if stated is not None:
            return stated
        counted_from = credited_from(row, row)
        arrived, closes = as_utc(row.checked_in_at), as_utc(row.closes_at)
        if counted_from and arrived and closes and counted_from < arrived < closes:
            return arrived
        return counted_from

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
            activity: Optional[str] = None,
            minutes: Optional[int] = None,
            event_id: Optional[str] = None,
        ) -> None:
            start, end = as_utc(start), as_utc(end)
            if start is not None:
                day = local_date(start, tz)
            if day is None:
                return
            timed = start is not None and end is not None
            if start is not None and end is not None and end <= start:
                # A correction down to nothing is no time at all, which is not
                # the same as a day whose times were never written down.
                return
            found.append(
                signup_match.TimeEntry(
                    kind=kind,
                    record_id=str(record_id),
                    user_id=str(user_id),
                    day=day,
                    start=start if timed else None,
                    end=end if timed else None,
                    recorded_at=as_utc(recorded_at),
                    activity=activity,
                    unplaced=(
                        unplaced_time(start, end, minutes)
                        if start and end
                        else timedelta(0)
                    ),
                    event_id=event_id,
                )
            )

        for users in _chunks(user_ids):
            if self._matching:
                # Members before their hours, as logging hours locks them.
                await self.db.execute(
                    select(User.id)
                    .where(User.organization_id == org_id, User.id.in_(users))
                    .order_by(User.id)
                    .with_for_update(read=True)
                )
            external = await self.db.execute(
                self.current(
                    select(
                        ExternalShiftHours.id,
                        ExternalShiftHours.user_id,
                        ExternalShiftHours.start_at,
                        ExternalShiftHours.end_at,
                        ExternalShiftHours.shift_date,
                        ExternalShiftHours.created_at,
                        # An import can credit less than the times span.
                        ExternalShiftHours.duration_minutes,
                    ).where(
                        ExternalShiftHours.organization_id == org_id,
                        ExternalShiftHours.user_id.in_(users),
                        *_vouched_outside_hours(),
                        ExternalShiftHours.shift_date.between(first, last),
                    ),
                    ExternalShiftHours,
                )
            )
            for rid, who, start, end, on, made, credited in external.all():
                add(
                    ImportedRecordKind.EXTERNAL_SHIFT_HOURS,
                    rid,
                    who,
                    start,
                    end,
                    on,
                    made,
                    minutes=credited,
                )

            admin = await self.db.execute(
                self.current(
                    select(
                        AdminHoursEntry.id,
                        AdminHoursEntry.user_id,
                        AdminHoursEntry.clock_in_at,
                        AdminHoursEntry.clock_out_at,
                        AdminHoursEntry.created_at,
                        AdminHoursEntry.source_crr_activity_id,
                        AdminHoursEntry.duration_minutes,
                        AdminHoursEntry.entry_method,
                    ).where(
                        AdminHoursEntry.organization_id == org_id,
                        AdminHoursEntry.user_id.in_(users),
                        *_vouched_admin_hours(),
                        AdminHoursEntry.entry_method
                        != AdminHoursEntryMethod.EVENT_ATTENDANCE,
                        AdminHoursEntry.clock_in_at.between(low, high),
                    ),
                    AdminHoursEntry,
                )
            )
            for office in admin.all():
                came, went = as_utc(office.clock_in_at), as_utc(office.clock_out_at)
                on_day: Optional[date] = None
                if (
                    office.entry_method == AdminHoursEntryMethod.IMPORT
                    and came is not None
                    and came.astimezone(tz).time() == time(0)
                ):
                    # The import writes a row with no clock times from midnight
                    # (``historical_import_engine.entry_span``), so only its
                    # day is known. One longer than a day sums a period, and
                    # says nothing of any day in it.
                    if (office.duration_minutes or 0) > 24 * 60:
                        continue
                    on_day = came.astimezone(tz).date()
                    came = went = None
                add(
                    ImportedRecordKind.ADMIN_HOURS_ENTRY,
                    office.id,
                    office.user_id,
                    came,
                    went,
                    on_day,
                    office.created_at,
                    office.source_crr_activity_id,
                    # Outreach split over several entries gives each only its
                    # share of the hours, though the whole span was worked.
                    minutes=(
                        None
                        if office.source_crr_activity_id
                        else office.duration_minutes
                    ),
                )

            training = await self.db.execute(
                self.current(
                    select(
                        TrainingRecord.id,
                        TrainingRecord.user_id,
                        TrainingRecord.completion_date,
                        TrainingRecord.start_time,
                        TrainingRecord.hours_completed,
                        TrainingRecord.created_at,
                        # Named as on the event and its answer: ``credited_from``
                        # reads them from the row.
                        Event.start_datetime,
                        Event.actual_start_time,
                        Event.volunteer_setup_minutes,
                        func.coalesce(Event.actual_end_time, Event.end_datetime).label(
                            "closes_at"
                        ),
                        EventRSVP.is_volunteer,
                        EventRSVP.checked_in,
                        EventRSVP.checked_in_at,
                        EventRSVP.override_check_in_at,
                        TrainingRecord.source_event_id,
                    )
                    # Credit an event gave carries no clock times of its own.
                    .outerjoin(
                        Event,
                        and_(
                            Event.id == TrainingRecord.source_event_id,
                            Event.organization_id == org_id,
                        ),
                    )
                    .outerjoin(
                        EventRSVP,
                        and_(
                            EventRSVP.event_id == Event.id,
                            EventRSVP.user_id == TrainingRecord.user_id,
                        ),
                    )
                    .where(
                        TrainingRecord.organization_id == org_id,
                        TrainingRecord.user_id.in_(users),
                        *_vouched_training(),
                        # A record of no hours is valid, and shows no time spent.
                        TrainingRecord.hours_completed > 0,
                        TrainingRecord.completion_date.between(first, last),
                    ),
                    TrainingRecord,
                )
            )
            for credit in training.all():
                rid, user_id, day = credit[:3]
                began, hours, saved = credit[3:6]
                started: Optional[datetime] = None
                if day is not None and began is not None:
                    started = datetime.combine(day, began, tzinfo=tz).astimezone(
                        timezone.utc
                    )
                elif (
                    # Only attendance at the event says the time was spent
                    # there. An imported class is filed under a drill whose
                    # start the import may have had to assume.
                    credit.checked_in
                    and (opens := as_utc(credit.start_datetime))
                    # A record whose date an officer has corrected no longer
                    # happened when the event did, and is compared by its day.
                    and local_date(opens, tz) == day
                ):
                    started = self._credit_began(credit)
                ended = started + timedelta(hours=float(hours)) if started else None
                add(
                    ImportedRecordKind.TRAINING_RECORD,
                    rid,
                    user_id,
                    started,
                    ended,
                    day,
                    saved,
                    event_id=credit.source_event_id,
                )

            if include_shifts:
                shifts = await self.db.execute(
                    self.current(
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
                            *measured_shift_time(),
                            Shift.shift_date.between(first, last),
                        ),
                        ShiftAttendance,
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
                        minutes=minutes,
                    )
        return found

    async def held(
        self, organization_id: str
    ) -> Dict[Tuple[str, str], Tuple[str, str]]:
        """Records already backing a listed sign-up, each with the source
        system and seat it backs: one entry backs one sign-up."""
        rows = await self.db.execute(
            self.current(
                select(
                    ImportedSignupReview.matched_kind,
                    ImportedSignupReview.matched_record_id,
                    ImportedSignupReview.source_system,
                    ImportedSignupReview.seat_key,
                ).where(
                    ImportedSignupReview.organization_id == str(organization_id),
                    ImportedSignupReview.matched_record_id.isnot(None),
                )
            )
        )
        return {
            (str(kind), str(rid)): (str(source), str(key))
            for kind, rid, source, key in rows.all()
        }

    async def recorded_by_officers(
        self, organization_id: str
    ) -> Dict[str, Tuple[str, str]]:
        """Shift attendance an officer recorded to settle a sign-up, each with
        the source system and seat it settles."""
        rows = await self.db.execute(
            self.current(
                select(
                    ImportedSignupReview.created_time_id,
                    ImportedSignupReview.source_system,
                    ImportedSignupReview.seat_key,
                ).where(
                    ImportedSignupReview.organization_id == str(organization_id),
                    ImportedSignupReview.kind == SignupReviewKind.SHIFT.value,
                    ImportedSignupReview.created_time_id.isnot(None),
                )
            )
        )
        return {
            str(record_id): (str(source), str(key))
            for record_id, source, key in rows.all()
        }

    async def paired_by_rosters(
        self, organization_id: str, *, besides: Optional[str] = None
    ) -> Dict[str, Tuple[str, str]]:
        """Shift attendance roster commits paired with a seat they do not
        list, each with the source system and seat. ``besides`` leaves out one
        import, whose own pairing is being worked out again. A seat imported
        twice is paired by both imports and written by one, so undoing that
        one frees the hours for both, and so does deleting the seat it wrote."""
        query = select(
            HistoricalImport.source_system,
            HistoricalImport.results["staffing"][PAIRED_HOURS],
        ).where(HistoricalImport.organization_id == str(organization_id))
        if besides is not None:
            query = query.where(HistoricalImport.id != str(besides))
        rows = await self.db.execute(
            self.current(query.order_by(HistoricalImport.created_at))
        )
        found = {
            str(record_id): (str(source), str(key))
            for source, paired in rows.all()
            if isinstance(paired, dict)
            for record_id, key in paired.items()
        }
        written: Set[Tuple[str, str]] = set()
        deleted: Set[Tuple[str, str]] = set()
        for keys in _chunks(key for _, key in found.values()):
            entered = select(
                ImportedSourceRecord.source_system, ImportedSourceRecord.source_id
            ).where(
                ImportedSourceRecord.organization_id == str(organization_id),
                ImportedSourceRecord.source_id.in_(keys),
            )
            ledger = await self.db.execute(self.current(entered))
            written.update((str(source), str(key)) for source, key in ledger.all())
            # The ledger keeps a deleted seat's line, so that no later commit
            # writes the seat again. Not a locking read: deleting a seat locks
            # its shift first. A seat and its line are saved together, so one
            # written since this snapshot shows neither here, and stands.
            gone = await self.db.execute(
                entered.where(
                    *(
                        ~exists().where(
                            seat.id == ImportedSourceRecord.record_id,
                            seat.organization_id == str(organization_id),
                        )
                        for seat in (ShiftAssignment, EventRSVP)
                    )
                )
            )
            deleted.update((str(source), str(key)) for source, key in gone.all())
        return {rid: seat for rid, seat in found.items() if seat in written - deleted}

    async def _taken_attendance(self, organization_id: str) -> Set[str]:
        """Shift attendance that answers a seat without ``held`` knowing: what
        a roster commit paired with a seat of its own, which is not listed,
        and what an officer recorded to settle one that is."""
        paired = await self.paired_by_rosters(organization_id)
        recorded = await self.recorded_by_officers(organization_id)
        return paired.keys() | recorded.keys()

    async def answered_keys(
        self, roster: HistoricalImport, *, by_officers: bool = False
    ) -> Set[str]:
        """The roster's seats that are listed and no longer open: hours
        imported since, or an officer, answered them. ``by_officers`` leaves
        out the ones hours answered."""
        unanswered = [SignupReviewStatus.OPEN.value]
        if by_officers:
            unanswered.append(SignupReviewStatus.MATCHED.value)
        rows = await self.db.execute(
            self.current(
                select(ImportedSignupReview.seat_key).where(
                    ImportedSignupReview.organization_id == roster.organization_id,
                    ImportedSignupReview.source_system == roster.source_system,
                    ImportedSignupReview.status.notin_(unanswered),
                )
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
        only: Optional[Collection[str]] = None,
    ) -> Dict[str, signup_match.TimeEntry]:
        """Which of these sign-ups other recorded time backs. A ``roster``
        matched again keeps the time its seats were already given, so a seat
        added since cannot take it and leave both counted. ``only`` weighs just
        the records with these ids."""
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
        usable = [*entries, *extra]
        if include_shifts:
            taken = await self._taken_attendance(organization_id)
            usable = [
                e
                for e in usable
                if e.kind != ImportedRecordKind.SHIFT_ATTENDANCE
                or e.record_id not in taken
            ]
        held = await self.held(organization_id)
        by_ref = {e.ref: e for e in usable}
        backed: Dict[str, signup_match.TimeEntry] = {}
        if roster is not None:
            mine = {
                key: ref
                for ref, (source, key) in held.items()
                if source == roster.source_system
            }
            for signup in signups:
                entry = by_ref.get(mine.get(signup.key, ("", "")))
                if entry is not None and entry.user_id == signup.user_id:
                    backed[signup.key] = entry
        spent = {e.stretch for ref, e in by_ref.items() if ref in held}
        fresh = signup_match.match(
            [s for s in signups if s.key not in backed],
            [
                e
                for e in usable
                if e.ref not in held
                and e.stretch not in spent
                and (only is None or e.record_id in only)
            ],
        )
        return {**backed, **fresh}

    # ------------------------------------------------------------------
    # Writing the list
    # ------------------------------------------------------------------

    async def flag(
        self,
        record: HistoricalImport,
        seats: Sequence[FlaggedSeat],
        matched: Dict[str, signup_match.TimeEntry],
        answers: Collection[str] = (),
    ) -> int:
        """List the seats, open or already backed, and return how many this
        adds as open. A seat an earlier commit listed is not listed twice
        (pitfall #36); if it is still open and ``matched`` now answers it,
        because the reviewer has paired it since, it is settled. One the
        reviewer has paired with different time lets go of what it had, and one
        whose time they have moved to another seat is open again. ``answers``
        are the event answers this commit wrote itself."""
        listed: Set[str] = set()
        claimed = {entry.ref: key for key, entry in matched.items()}
        opened = 0
        let_go: List[ImportedSignupReview] = []
        ours: Dict[Tuple[str, str], str] = {}
        for ids in _chunks(answers):
            here = await self.db.execute(
                self.current(
                    select(EventRSVP.event_id, EventRSVP.user_id, EventRSVP.id).where(
                        EventRSVP.organization_id == record.organization_id,
                        EventRSVP.id.in_(ids),
                        EventRSVP.checked_in.is_(True),
                    )
                )
            )
            ours.update({(str(e), str(u)): str(rid) for e, u, rid in here.all()})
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
            ref = (str(row.matched_kind), str(row.matched_record_id))
            backing = matched.get(row.seat_key)
            if row.status == SignupReviewStatus.MATCHED.value and (
                backing.ref != ref if backing else ref in claimed
            ):
                await self._release(row)
                if not (backing and await self.back(row, backing)):
                    let_go.append(row)
                    opened += 1
            elif backing and row.status == SignupReviewStatus.OPEN.value:
                await self.back(row, backing)
            # The check-in may be this commit's own, written with another seat.
            if row.status == SignupReviewStatus.MATCHED.value and row.event_id:
                row.created_time_id = row.created_time_id or ours.get(
                    (str(row.event_id), str(row.user_id))
                )
        for seat in seats:
            signup = seat.signup
            if signup.key in listed:
                continue
            entry = matched.get(signup.key)
            row = ImportedSignupReview(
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
                created_time_id=(
                    ours.get((str(seat.event_id), signup.user_id)) if entry else None
                ),
            )
            self.db.add(row)
            opened += entry is None
            # The roster checks in the attendance seats it writes. A role is
            # only a seat on the event's sheet, and a seat written earlier was
            # left alone, so theirs is written here.
            if entry and seat.event_id and not seat.checked_in:
                if not await self._attendance_closed(row):
                    await self._check_in(row)
                elif not await self._checked_in(row):
                    row.status = SignupReviewStatus.OPEN.value
                    row.matched_kind = row.matched_record_id = None
                    opened += 1
        await self.db.flush()
        for row in let_go:
            await self._check_out(row)
        await self.db.flush()
        return opened

    async def moved(
        self,
        row: ImportedSignupReview,
        start: Optional[datetime],
        end: Optional[datetime],
    ) -> bool:
        """``moved_since_import`` on the department's calendar."""
        org_id = str(row.organization_id)
        if org_id not in self._zones:
            self._zones[org_id] = await resolve_scheduling_timezone(self.db, org_id)
        return moved_since_import(row, start, end, self._zones[org_id])

    async def _attendance_closed(
        self, row: ImportedSignupReview, *, clearing: bool = False
    ) -> bool:
        """Whether an officer has closed the event's attendance since the
        import, called it off or moved it, so that nothing here may change it.
        ``clearing`` a check-in is still right on a cancelled event, which
        keeps the ones it had."""
        if not row.event_id:
            return False
        event = (
            await self.db.execute(
                select(
                    Event.attendance_finalized_at,
                    Event.created_at,
                    Event.postponed_at,
                    Event.is_cancelled,
                    Event.start_datetime,
                    Event.end_datetime,
                )
                .where(
                    Event.id == row.event_id,
                    Event.organization_id == row.organization_id,
                )
                .with_for_update()
                .execution_options(**{INCLUDE_RESTRICTED: True})
            )
        ).first()
        if event is None:
            return False
        closed, made, postponed, cancelled, start, end = event
        return attendance_is_settled(
            closed, made, postponed, cancelled and not clearing
        ) or (not clearing and await self.moved(row, start, end))

    async def back(
        self, row: ImportedSignupReview, entry: signup_match.TimeEntry
    ) -> bool:
        """Settle an open sign-up with the recorded time that answers it. One
        at an event an officer has closed since stays open if settling it would
        check the member in there."""
        closed = await self._attendance_closed(row)
        if closed and not await self._checked_in(row):
            return False
        row.status = SignupReviewStatus.MATCHED.value
        row.matched_kind = entry.kind.value
        row.matched_record_id = entry.record_id
        if not closed:
            await self._check_in(row)
        return True

    async def _checked_in(self, row: ImportedSignupReview) -> bool:
        """Whether the member is checked in at the event. A locking read: the
        event may have been closed after this transaction took its snapshot,
        and a plain read would answer from before that."""
        present = await self.db.scalar(
            select(EventRSVP.checked_in)
            .where(
                EventRSVP.organization_id == row.organization_id,
                EventRSVP.event_id == row.event_id,
                EventRSVP.user_id == row.user_id,
            )
            .with_for_update()
        )
        return bool(present)

    async def shut_out_seats(self, rows: Sequence[ImportedSignupReview]) -> Set[str]:
        """Which of these no recorded time can settle: an officer has closed,
        moved or called off the event since the import, without the member
        checked in. A first sort of a whole list; ``back`` decides each one
        under the lock."""
        org_ids = {r.organization_id for r in rows}
        about: Dict[str, List[ImportedSignupReview]] = {}
        for r in rows:
            if r.event_id:
                about.setdefault(str(r.event_id), []).append(r)
        event_ids = about.keys()
        #: The reviews at an event nothing may change, by their event.
        closed: Dict[str, Set[str]] = {}
        present: Set[Tuple[str, str]] = set()
        for ids in _chunks(event_ids):
            events = await self.db.execute(
                self.current(
                    select(
                        Event.id,
                        Event.attendance_finalized_at,
                        Event.created_at,
                        Event.postponed_at,
                        Event.is_cancelled,
                        Event.start_datetime,
                        Event.end_datetime,
                    ).where(Event.organization_id.in_(org_ids), Event.id.in_(ids))
                )
            )
            for event_id, shut, made, postponed, off, start, end in events.all():
                settled = attendance_is_settled(shut, made, postponed, off)
                barred = {
                    str(r.id)
                    for r in about[str(event_id)]
                    if settled or await self.moved(r, start, end)
                }
                if barred:
                    closed[str(event_id)] = barred
        for ids in _chunks(closed):
            here = await self.db.execute(
                self.current(
                    select(EventRSVP.event_id, EventRSVP.user_id).where(
                        EventRSVP.organization_id.in_(org_ids),
                        EventRSVP.event_id.in_(ids),
                        EventRSVP.checked_in.is_(True),
                    )
                )
            )
            present.update((str(e), str(u)) for e, u in here.all())
        return {
            str(r.id)
            for r in rows
            if str(r.id) in closed.get(str(r.event_id), ())
            and (str(r.event_id), str(r.user_id)) not in present
        }

    async def unback(self, row: ImportedSignupReview) -> None:
        """Ask again: the time that answered this sign-up no longer does."""
        await self._release(row)
        await self._check_out(row)

    async def hold_role(
        self, organization_id: str, seat_id: str
    ) -> List[ImportedSignupReview]:
        """The matched sign-ups behind a role on an event's sheet, for a caller
        about to delete the seat: they go with it, so each is given to
        ``unback`` first, or nothing could ever take back the check-in. Called
        before the shift is locked. Nothing is locked for any other seat."""
        about = and_(
            ImportedSignupReview.organization_id == str(organization_id),
            ImportedSignupReview.shift_assignment_id == str(seat_id),
            ImportedSignupReview.event_id.isnot(None),
        )
        # Asked without a lock, which is safe: the question is written with the
        # import, long before anything can match it.
        if not await self.db.scalar(
            select(ImportedSignupReview.id).where(about).limit(1)
        ):
            return []
        await self.lock_matching(str(organization_id))
        rows = await self.db.scalars(
            select(ImportedSignupReview)
            .where(
                about, ImportedSignupReview.status == SignupReviewStatus.MATCHED.value
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        held = list(rows.all())
        for row in held:
            await self._attendance_closed(row)  # For its lock on the event.
        return held

    async def _release(self, row: ImportedSignupReview) -> None:
        """Let go of the time that answered this sign-up, and leave the check-in
        for now. Clearing it deletes the hours the event credited, approval and
        all, so a caller that may have other time for the member looks for that
        first and calls ``_check_out`` only for a sign-up nothing answers."""
        row.status = SignupReviewStatus.OPEN.value
        row.matched_kind = None
        row.matched_record_id = None
        await self.db.flush()

    # Both find the member's answer by event, not by the review's own seat: a
    # member can hold a role and a place at one event and is asked about once.
    # ``updated_at`` is held where it was, because it is how undo tells an
    # officer's edit from an import's own write.

    async def _check_in(self, row: ImportedSignupReview) -> None:
        if not row.event_id:
            return
        await self.db.flush()
        answer = await self.db.scalar(
            select(EventRSVP)
            .where(
                EventRSVP.organization_id == row.organization_id,
                EventRSVP.event_id == row.event_id,
                EventRSVP.user_id == row.user_id,
            )
            # Sees an answer saved since this transaction's snapshot, which a
            # second one would collide with.
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if answer is None:
            if row.shift_assignment_id is None:
                return
            # A role on the event's sheet and no answer of their own: crew,
            # not audience, as when an officer records the time.
            rsvp = EventRSVP(
                organization_id=row.organization_id,
                event_id=row.event_id,
                user_id=row.user_id,
                status=RSVPStatus.GOING,
                is_volunteer=True,
                responded_at=datetime.now(timezone.utc),
                checked_in=True,
                checked_in_at=row.starts_at,
            )
            self.db.add(rsvp)
            await self.db.flush()
            row.created_seat_id = row.created_time_id = str(rsvp.id)
            return
        if answer.checked_in:
            return
        row.created_time_id = str(answer.id)
        # Deferred: event_service imports admin_hours_service, which imports
        # this module.
        from app.services.event_service import mark_present

        # The caller holds this event's row lock, but the seats are counted
        # against its limit as it is now, not as the snapshot has it.
        event = await self.db.scalar(
            select(Event)
            .where(
                Event.id == row.event_id,
                Event.organization_id == row.organization_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True, **{INCLUDE_RESTRICTED: True})
        )
        earlier = RSVPStatus(answer.status)
        await mark_present(self.db, event, answer, earlier)
        if answer.is_volunteer and earlier != RSVPStatus.GOING:
            # Not kept for crew there, because a postponement leaves their role
            # alone. Taking this check-in back has to return what it replaced.
            answer.answer_before_check_in = earlier.value
        answer.checked_in = True
        answer.checked_in_at = row.starts_at
        await self._save_unmarked(answer)

    async def _save_unmarked(self, answer: EventRSVP) -> None:
        """Save an answer with its ``updated_at`` where it was."""
        flag_modified(answer, "updated_at")
        await self.db.flush()

    async def other_match(
        self, row: ImportedSignupReview
    ) -> Optional[ImportedSignupReview]:
        """A sign-up of the same member at the same event that recorded time
        still answers, for a caller whose own no longer rests on any."""
        found: Optional[ImportedSignupReview] = await self.db.scalar(
            select(ImportedSignupReview)
            .where(
                ImportedSignupReview.organization_id == row.organization_id,
                ImportedSignupReview.event_id == row.event_id,
                ImportedSignupReview.user_id == row.user_id,
                ImportedSignupReview.status == SignupReviewStatus.MATCHED.value,
            )
            .limit(1)
            # Another request may have opened it while this one waited its turn.
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return found

    async def hand_over_recorded(
        self,
        row: ImportedSignupReview,
        still: ImportedSignupReview,
        answer: EventRSVP,
    ) -> None:
        """An officer has taken back the time they recorded for ``row``: leave
        the member checked in for ``still``, which recorded time answers, and
        make the check-in that one's to take back. The caller has cleared what
        the officer entered, and not saved it."""
        still.created_time_id = still.created_time_id or str(answer.id)
        if row.created_seat_id:
            still.created_seat_id = still.created_seat_id or row.created_seat_id
        if (
            answer.is_volunteer
            and row.previous_status
            and row.previous_status != RSVPStatus.GOING.value
        ):
            # As ``_check_in`` keeps it for crew, whose answer ``mark_present``
            # leaves alone.
            answer.answer_before_check_in = row.previous_status
        answer.checked_in_at = still.starts_at
        await self._save_unmarked(answer)

    async def _check_out(self, row: ImportedSignupReview) -> None:
        """Clear the check-in matching this sign-up wrote, never one an officer
        or the event itself recorded, and not while other time still backs it."""
        wrote, row.created_time_id = row.created_time_id, None
        if not row.event_id or await self._attendance_closed(row, clearing=True):
            return
        still = await self.other_match(row)
        if still is not None:
            still.created_time_id = still.created_time_id or wrote
            if row.created_seat_id:
                still.created_seat_id = still.created_seat_id or row.created_seat_id
                row.created_seat_id = None
            # The check-in is the other sign-up's now, and is recognized later
            # by its start.
            answer = await self._written_check_in(row, still.created_time_id)
            if answer is not None and still.starts_at != row.starts_at:
                answer.checked_in_at = still.starts_at
                await self._save_unmarked(answer)
            return
        if row.created_seat_id and await self._remove_answer(row):
            return
        answer = await self._written_check_in(row, wrote)
        if answer is None:
            return
        await self._withdraw_credit(answer)
        from app.services.event_service import restore_earlier_answer

        before = answer.answer_before_check_in
        restore_earlier_answer(answer)
        if answer.is_volunteer and before is not None:
            answer.status = RSVPStatus(before)
        answer.checked_in = False
        answer.checked_in_at = None
        await self._save_unmarked(answer)

    async def _written_check_in(
        self, row: ImportedSignupReview, answer_id: Optional[str]
    ) -> Optional[EventRSVP]:
        """The answer matching checked in at this sign-up's start, unless
        somebody has changed the attendance since."""
        if answer_id is None:
            return None
        answer: Optional[EventRSVP] = await self.db.scalar(
            select(EventRSVP)
            .where(
                EventRSVP.id == answer_id,
                EventRSVP.organization_id == row.organization_id,
                EventRSVP.event_id == row.event_id,
                EventRSVP.user_id == row.user_id,
                EventRSVP.checked_in_at == row.starts_at,
                EventRSVP.checked_out_at.is_(None),
                # Written when an officer closes the event's attendance.
                EventRSVP.attendance_duration_minutes.is_(None),
                EventRSVP.override_check_in_at.is_(None),
                EventRSVP.override_check_out_at.is_(None),
                EventRSVP.override_duration_minutes.is_(None),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return answer

    async def _remove_answer(self, row: ImportedSignupReview) -> bool:
        """Delete the answer ``_check_in`` made for a role, unless somebody has
        changed it since or another sign-up is about it."""
        rsvp = await self.db.scalar(
            select(EventRSVP)
            .where(
                EventRSVP.id == row.created_seat_id,
                EventRSVP.organization_id == row.organization_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        row.created_seat_id = None
        if rsvp is None:
            return True
        if not answer_untouched(rsvp):
            return False
        about = await self.db.scalar(
            select(ImportedSignupReview.id)
            .where(
                ImportedSignupReview.organization_id == row.organization_id,
                ImportedSignupReview.event_rsvp_id == str(rsvp.id),
            )
            .limit(1)
            .with_for_update()
        )
        if about is not None:
            return False
        await self._withdraw_credit(rsvp, deleting=True)
        await self.db.delete(rsvp)
        await self.db.flush()
        return True

    async def _withdraw_credit(
        self, answer: EventRSVP, *, deleting: bool = False
    ) -> None:
        """Take back the hours the event credited this check-in, if an officer
        finalized and then reopened it: finalizing again credits only whoever
        is still checked in, and would leave them standing. Hours a supervisor
        approved go back to them for review (owner decision 2026-12-16, EV2-7),
        unless ``deleting`` the answer they came from."""
        # Deferred: admin_hours_service imports this module.
        from app.services.admin_hours_service import AdminHoursService

        hours = AdminHoursService(self.db)
        rsvp_id, org_id = str(answer.id), str(answer.organization_id)
        if deleting:
            await hours.delete_event_attendance_entries(rsvp_id, org_id)
        else:
            await hours.withdraw_unearned_event_entries(org_id, rsvp_id=rsvp_id)

    async def written_answers(self, record: HistoricalImport) -> Dict[str, str]:
        """The event answers matching wrote for this roster's roles, each with
        the role's seat: undo takes one back with its seat. One for a member an
        officer said covered is that officer's work, and stays."""
        rows = await self.db.execute(
            self.current(
                select(
                    ImportedSignupReview.created_seat_id,
                    ImportedSignupReview.shift_assignment_id,
                ).where(
                    ImportedSignupReview.organization_id == record.organization_id,
                    ImportedSignupReview.historical_import_id == record.id,
                    ImportedSignupReview.status == SignupReviewStatus.MATCHED.value,
                    ImportedSignupReview.created_seat_id.isnot(None),
                    ImportedSignupReview.seat_key.notlike(f"{COVER_KEY}%"),
                )
            )
        )
        return {str(rsvp_id): str(seat_id) for rsvp_id, seat_id in rows.all()}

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
            event_id=row.event_id,
        )

    async def recheck(self, organization_id: str) -> int:
        """Settle open sign-ups that time recorded since they were flagged
        backs, and return how many. The caller commits."""
        return await self._recheck(str(organization_id))

    async def recheck_records(
        self, organization_id: str, records: Mapping[str, str]
    ) -> int:
        """Settle open sign-ups these records answer, now that an officer has
        approved or restored them, and return how many.

        ``records`` maps each record's id to its member. When it was entered
        does not matter: it could not have counted before now. The caller
        commits.
        """
        if not records:
            return 0
        await self.db.flush()
        return await self._recheck(str(organization_id), records)

    async def _recheck(
        self, org_id: str, records: Optional[Mapping[str, str]] = None
    ) -> int:
        await self.lock_matching(org_id)
        query = select(ImportedSignupReview).where(
            ImportedSignupReview.organization_id == org_id,
            ImportedSignupReview.status == SignupReviewStatus.OPEN.value,
        )
        if records is not None:
            query = query.where(
                ImportedSignupReview.user_id.in_(sorted(set(records.values())))
            )
        rows = (
            (
                await self.db.execute(
                    query.with_for_update().execution_options(populate_existing=True)
                )
            )
            .scalars()
            .all()
        )
        # One nothing can settle must not take time another could be settled by.
        shut_out = await self.shut_out_seats(rows)
        rows = [r for r in rows if r.id not in shut_out]
        if not rows:
            return 0
        tz = await resolve_scheduling_timezone(self.db, org_id)
        signups = [self._as_signup(r, tz) for r in rows]
        if records is not None:
            signups = [replace(s, flagged_at=None) for s in signups]
        matched = await self.match(
            org_id,
            signups,
            tz,
            include_shifts=True,
            only=None if records is None else records.keys(),
        )
        settled = 0
        for row in rows:
            entry = matched.get(row.id)
            if entry is not None:
                settled += await self.back(row, entry)
        await self.db.flush()
        return settled

    async def answer_from_records(self, row: ImportedSignupReview) -> None:
        """Settle one open sign-up with any recorded time that answers it,
        however long ago that was entered. The caller commits."""
        await self.db.flush()
        await self.lock_matching(row.organization_id)
        # A row just written has not read back the times the database set.
        await self.db.refresh(row, ["created_at"])
        tz = await resolve_scheduling_timezone(self.db, row.organization_id)
        found = await self.match(
            row.organization_id,
            [replace(self._as_signup(row, tz), flagged_at=None)],
            tz,
            include_shifts=True,
        )
        if row.id in found:
            await self.back(row, found[row.id])

    async def record_changed(
        self, organization_id: str, record_id: str, user_id: str
    ) -> None:
        """Weigh a record again after its date, times or standing were edited:
        what it answered before, then what it may answer now. The caller
        commits."""
        await self.records_changed(organization_id, {record_id: user_id})

    async def records_changed(
        self, organization_id: str, records: Mapping[str, str]
    ) -> None:
        """``record_changed`` for several, each record's id to its member."""
        if not records:
            return
        await self.reopen_unbacked(organization_id, records.keys(), changed=True)
        await self.recheck_records(organization_id, records)

    async def _standing(self, kind: str, record_ids: Iterable[str]) -> Set[str]:
        """Which of these records still count as recorded time, by the same
        rules ``time_entries`` reads them with."""
        model: Any
        counts: List[Any] = []
        if kind == ImportedRecordKind.SHIFT_ATTENDANCE.value:
            model = ShiftAttendance
            counts = measured_shift_time()
        elif kind == ImportedRecordKind.EXTERNAL_SHIFT_HOURS.value:
            model = ExternalShiftHours
            counts = _vouched_outside_hours()
        elif kind == ImportedRecordKind.ADMIN_HOURS_ENTRY.value:
            model = AdminHoursEntry
            counts = _vouched_admin_hours()
        else:
            model = TrainingRecord
            counts = _vouched_training()
        standing: Set[str] = set()
        for ids in _chunks(record_ids):
            found = await self.db.execute(
                self.current(select(model.id).where(model.id.in_(ids), *counts))
            )
            standing.update(str(i) for i in found.scalars().all())
        return standing

    async def on_their_own_shift(
        self, rows: Sequence[ImportedSignupReview]
    ) -> Set[str]:
        """Which of these are matched to the member's attendance on the very
        shift they signed up for. Being there answers it, with or without the
        hours that answering for something else would take."""
        there: Set[str] = set()
        for ids in _chunks(
            r.id
            for r in rows
            if r.kind == SignupReviewKind.SHIFT.value
            and r.matched_kind == ImportedRecordKind.SHIFT_ATTENDANCE.value
        ):
            found = await self.db.scalars(
                self.current(
                    select(ImportedSignupReview.id)
                    .join(
                        ShiftAssignment,
                        ShiftAssignment.id == ImportedSignupReview.shift_assignment_id,
                    )
                    .join(
                        ShiftAttendance,
                        and_(
                            ShiftAttendance.id
                            == ImportedSignupReview.matched_record_id,
                            ShiftAttendance.shift_id == ShiftAssignment.shift_id,
                            ShiftAttendance.user_id == ImportedSignupReview.user_id,
                        ),
                    )
                    .where(ImportedSignupReview.id.in_(ids), *recorded_shift_time()),
                    of=ShiftAttendance,
                )
            )
            there.update(str(i) for i in found.all())
        return there

    async def _paired_by_hand(self, rows: Sequence[ImportedSignupReview]) -> Set[str]:
        """Which of these an importer paired with that very record. They did
        so whatever its times said, so a correction to them changes nothing."""
        rosters = {str(r.historical_import_id) for r in rows if r.historical_import_id}
        pairs: Dict[str, Dict[str, str]] = {}
        for ids in _chunks(rosters):
            found = await self.db.execute(
                self.current(
                    select(
                        HistoricalImport.id, HistoricalImport.staffing_settings
                    ).where(
                        HistoricalImport.organization_id.in_(
                            {r.organization_id for r in rows}
                        ),
                        HistoricalImport.id.in_(ids),
                    )
                )
            )
            for roster_id, settings in found.all():
                pairs[str(roster_id)] = Decisions.from_stored(settings).hours_pairs
        return {
            r.id
            for r in rows
            if pairs.get(str(r.historical_import_id), {}).get(r.seat_key)
            == str(r.matched_record_id)
        }

    async def reopen_unbacked(
        self,
        organization_id: str,
        record_id: Union[str, Collection[str], None] = None,
        *,
        changed: bool = False,
    ) -> int:
        """Open again every sign-up whose backing record is gone or no longer
        counts, unless other recorded time answers it, and return how many.

        Called when an import of hours is undone, and with ``record_id`` when
        one record, or several, is voided, rejected or deleted. ``changed`` says the record
        still counts but is not what was matched. The caller commits.
        """
        org_id = str(organization_id)
        await self.db.flush()
        await self.lock_matching(org_id)
        query = select(ImportedSignupReview).where(
            ImportedSignupReview.organization_id == org_id,
            ImportedSignupReview.status == SignupReviewStatus.MATCHED.value,
        )
        if record_id is not None:
            ids = [record_id] if isinstance(record_id, str) else sorted(record_id)
            query = query.where(ImportedSignupReview.matched_record_id.in_(ids))
        rows = (
            (
                await self.db.execute(
                    query.with_for_update().execution_options(populate_existing=True)
                )
            )
            .scalars()
            .all()
        )
        lost: List[ImportedSignupReview] = []
        for kind in sorted({str(r.matched_kind) for r in rows}):
            mine = [r for r in rows if r.matched_kind == kind]
            standing = await self._standing(
                kind, [str(r.matched_record_id) for r in mine]
            )
            by_hand = await self._paired_by_hand(mine) if changed else set()
            there = await self.on_their_own_shift(mine)
            lost += [
                r
                for r in mine
                if r.id not in there
                and (
                    str(r.matched_record_id) not in standing
                    or (changed and r.id not in by_hand)
                )
            ]
        if not lost:
            return 0
        for row in lost:
            await self._release(row)
        tz = await resolve_scheduling_timezone(self.db, org_id)
        # Time older than the question was weighed when it was first asked, but
        # may have lost to the record that has just gone.
        shut_out = await self.shut_out_seats(lost)
        found = await self.match(
            org_id,
            [
                replace(self._as_signup(r, tz), flagged_at=None)
                for r in lost
                if r.id not in shut_out
            ],
            tz,
            include_shifts=True,
        )
        unanswered = [
            row
            for row in lost
            if row.id not in found or not await self.back(row, found[row.id])
        ]
        await self.db.flush()
        for row in unanswered:
            await self._check_out(row)
        await self.db.flush()
        return len(unanswered)

    # ------------------------------------------------------------------
    # Undoing the roster
    # ------------------------------------------------------------------

    async def settled_record_ids(self, record: HistoricalImport) -> Set[str]:
        """The seats, check-ins and events officers have answered for: undo
        keeps them as an officer's work, however soon after the import the
        answer came. The event is kept with a role on its sheet too, since the
        answer goes when its event does."""
        rows = await self.db.execute(
            self.current(
                select(
                    ImportedSignupReview.shift_assignment_id,
                    ImportedSignupReview.event_rsvp_id,
                    ImportedSignupReview.event_id,
                ).where(
                    ImportedSignupReview.organization_id == record.organization_id,
                    ImportedSignupReview.historical_import_id == record.id,
                    ImportedSignupReview.status.in_(SETTLED),
                )
            )
        )
        return {str(rid) for found in rows.all() for rid in found if rid}

    async def forget(self, record: HistoricalImport, kept: Set[str]) -> None:
        """Drop the undone roster's questions. One whose seat stays keeps its
        row, as does a question about a member an officer said covered, and an
        officer's answer is never dropped here. A seat that was there before
        this roster stays too, without the check-in matching gave it."""
        rows = await self.db.execute(
            self.current(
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
                        ImportedSignupReview.status
                        == SignupReviewStatus.DISMISSED.value,
                    ),
                )
            )
        )
        gone = [
            str(rid)
            for rid, key, seat_id, rsvp_id in rows.all()
            if not key.startswith(COVER_KEY)
            and str(seat_id) not in kept
            and str(rsvp_id) not in kept
        ]
        matched: List[ImportedSignupReview] = []
        for ids in _chunks(gone):
            found = await self.db.scalars(
                select(ImportedSignupReview)
                .where(
                    ImportedSignupReview.organization_id == record.organization_id,
                    ImportedSignupReview.id.in_(ids),
                    ImportedSignupReview.status == SignupReviewStatus.MATCHED.value,
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            matched.extend(found.all())
        # All of them let go first, or a check-in two of them share is handed
        # to the one about to be deleted, and stays.
        for row in matched:
            await self._release(row)
        for row in matched:
            # What matching wrote, and so has to take back.
            if row.created_time_id or row.created_seat_id:
                await self._check_out(row)
        await self.db.flush()
        for ids in _chunks(gone):
            await self.db.execute(
                delete(ImportedSignupReview)
                .where(
                    ImportedSignupReview.organization_id == record.organization_id,
                    ImportedSignupReview.id.in_(ids),
                )
                .execution_options(synchronize_session=False)
            )
