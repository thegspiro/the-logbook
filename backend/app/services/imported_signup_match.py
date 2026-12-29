"""
Imported sign-ups against every other kind of recorded time.

``historical_hours_match`` pairs the roster with shift attendance, and seats
the member on the shift their hours are on. What it leaves over may still have
been worked: the member logged the time as a class, as administrative work or
with another agency (owner decision, 2026-12-28). This decides which of the
leftovers such an entry backs. Nothing is seated by it: it settles only that
the sign-up was kept.

Pure functions only; ``imported_signup_service`` loads both sides and writes.
"""

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Dict, List, Optional, Sequence, Set, Tuple

from app.models.historical_import import ImportedRecordKind, SignupReviewKind
from app.services.historical_hours_match import MIN_OVERLAP, overlap

#: Time on a shift, as opposed to a class or office work done during one.
_SHIFT_TIME = frozenset(
    {
        ImportedRecordKind.SHIFT_ATTENDANCE,
        ImportedRecordKind.EXTERNAL_SHIFT_HOURS,
    }
)


@dataclass(frozen=True)
class OpenSignup:
    """A sign-up no shift hours were paired with."""

    key: str
    user_id: str
    kind: SignupReviewKind
    start: datetime
    end: datetime
    #: The day it started on, by the department's clock.
    day: date
    #: False when the roster gave only a date: ``start`` and ``end`` are then
    #: fillers, and the day alone is compared.
    has_times: bool = True
    #: Set on a sign-up flagged earlier: only time recorded since can answer
    #: it, because everything older was weighed when it was flagged.
    flagged_at: Optional[datetime] = None
    #: The event it is for, once the import has written one.
    event_id: Optional[str] = None


@dataclass(frozen=True)
class TimeEntry:
    """One recorded stretch of time; ``start`` is None when only its day is
    known."""

    kind: ImportedRecordKind
    record_id: str
    user_id: str
    day: date
    start: Optional[datetime] = None
    end: Optional[datetime] = None
    recorded_at: Optional[datetime] = None
    #: The outreach activity it was credited from. The department may split one
    #: activity over several entries, each showing the whole of its time.
    activity: Optional[str] = None
    #: How much of the span was not worked, when its hours are fewer
    #: (``historical_hours_match.unplaced_time``).
    unplaced: timedelta = timedelta(0)
    #: The event whose attendance credited it.
    event_id: Optional[str] = None

    @property
    def ref(self) -> Tuple[str, str]:
        return (self.kind.value, self.record_id)

    @property
    def stretch(self) -> Tuple[str, str, str]:
        """The time itself, the same for every entry it was credited as."""
        return (self.user_id, self.kind.value, self.activity or self.record_id)


def shared_time(signup: OpenSignup, entry: TimeEntry) -> Optional[timedelta]:
    """How strongly the entry backs the sign-up, or None when it does not.

    Two timed spans must share ``MIN_OVERLAP``, whichever part of the entry's
    span its hours were. A class or office work must
    also cover at least half of a *shift* sign-up: a two-hour class during a
    twelve-hour shift is a different thing from the shift, and must not hide
    that the shift was never recorded. With no times to compare, the same day
    counts, except that a class or office work never answers for a shift that
    way. Such a pairing scores zero, so a timed one always wins.

    Credit an event gave never answers a sign-up for that event: it comes from
    the check-in this is deciding, and would outlive the hours behind it.
    """
    if entry.user_id != signup.user_id:
        return None
    if entry.event_id is not None and entry.event_id == signup.event_id:
        return None
    if (
        signup.flagged_at is not None
        and entry.recorded_at is not None
        and entry.recorded_at < signup.flagged_at
    ):
        return None
    other_work = signup.kind == SignupReviewKind.SHIFT and entry.kind not in _SHIFT_TIME
    if signup.has_times and entry.start is not None and entry.end is not None:
        shared = (
            overlap(signup.start, signup.end, entry.start, entry.end) - entry.unplaced
        )
        if shared < MIN_OVERLAP:
            return None
        if other_work and shared * 2 < signup.end - signup.start:
            return None
        return shared
    if other_work or entry.day != signup.day:
        return None
    return timedelta(0)


def match(
    signups: Sequence[OpenSignup], entries: Sequence[TimeEntry]
) -> Dict[str, TimeEntry]:
    """Sign-up key to the entry that backs it, one to one, largest overlap
    first. Ties fall to the earlier sign-up and then the entry's own id, so a
    second run settles the same way."""
    by_user: Dict[str, List[TimeEntry]] = {}
    for entry in entries:
        by_user.setdefault(entry.user_id, []).append(entry)
    candidates: List[Tuple[timedelta, OpenSignup, TimeEntry]] = []
    for signup in signups:
        for entry in by_user.get(signup.user_id, ()):
            shared = shared_time(signup, entry)
            if shared is not None:
                candidates.append((shared, signup, entry))
    candidates.sort(key=lambda c: (-c[0], c[1].start, c[1].key, c[2].ref))
    matched: Dict[str, TimeEntry] = {}
    taken: Set[Tuple[str, str, str]] = set()
    for _, signup, entry in candidates:
        if signup.key not in matched and entry.stretch not in taken:
            matched[signup.key] = entry
            taken.add(entry.stretch)
    return matched
