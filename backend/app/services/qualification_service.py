"""The qualification vocabulary, and which shift seats each one unlocks.

Ranks answer "where does this member sit in the chain of command". These
answer "what is this member trained to do". Keeping them apart is what lets a
Captain also be a Paramedic, and lets an EMS-only agency staff its medic unit
from members who will never be firefighters.

Each qualification names the shift positions it clears a member for, in the
same vocabulary ``operational_ranks.eligible_positions`` uses and
``ShiftPosition`` speaks — because a seat a qualification unlocks has to be a
seat the signup API can name. ``tests/test_qualification_service.py`` asserts
that, so this list cannot drift out of the seat vocabulary the way the
apparatus editor's did (#1833).
"""

import re
from calendar import monthrange
from datetime import date, datetime, timezone
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Set, Tuple

from sqlalchemy import and_, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.qualification import MemberQualification, OrganizationQualification
from app.utils.org_timezone import resolve_org_today
from app.utils.positions import (
    CANONICAL_POSITIONS,
    canonical_position,
    training_seat_base,
)

# code -> (label, shift positions it clears the holder for)
#
# Firefighter II clears the same seat as Firefighter I: it is a deeper
# certification, not a different job, and no seat in the scheduling vocabulary
# distinguishes them. It is listed separately because departments track and
# require it separately, and because a member may hold I without II.
QUALIFICATIONS: Dict[str, Dict[str, Any]] = {
    "firefighter_i": {
        "label": "Firefighter I",
        "positions": ["firefighter"],
    },
    "firefighter_ii": {
        "label": "Firefighter II",
        "positions": ["firefighter"],
    },
    "driver_operator": {
        "label": "Driver / Operator",
        "positions": ["driver"],
    },
    "emt": {
        "label": "EMT",
        "positions": ["ems"],
    },
    "aemt": {
        "label": "Advanced EMT",
        "positions": ["ems"],
    },
    "officer_in_charge": {
        "label": "Officer in Charge",
        # A member cleared to lead a crew without holding an officer rank --
        # the department's acting-officer or AIC clearance, granted from the
        # profile with an expiry like any other card. The three seats are
        # ``OFFICER_SEATS`` in the shift eligibility service, which imports
        # this module and so cannot be imported here;
        # ``tests/test_qualification_service.py`` pins the two equal.
        "positions": ["officer", "captain", "lieutenant"],
    },
    "paramedic": {
        "label": "Paramedic",
        # A paramedic can staff the medic unit and, holding the higher
        # credential, anything an EMT can.
        #
        # ``paramedic`` is listed explicitly because the medic seat is a real
        # seat now, not a synonym for ``ems``. Without it the seat would exist
        # and nothing would clear anybody for it -- the unfillable-seat failure
        # of #1833, which this module's own test guards in the forward
        # direction only (every granted seat is nameable, but not every seat is
        # grantable).
        "positions": ["ems", "paramedic"],
    },
    # The two trainer designations (owner decision, 2026-12-10). A trainer is
    # the qualified member in the real seat while a trainee rides the training
    # seat beside it, there to take over if something goes wrong. The card
    # includes the seat itself -- a driver trainer is a driver -- the way
    # Paramedic includes what EMT clears, so a trainer needs only the one card.
    "driver_trainer": {
        "label": "Driver Trainer",
        "positions": ["driver"],
    },
    "officer_trainer": {
        "label": "Officer Trainer",
        # ``OFFICER_SEATS``, as for ``officer_in_charge`` above.
        "positions": ["officer", "captain", "lieutenant"],
    },
}

# seat -> the qualification a member must hold to be that seat's trainer,
# for a department that has not chosen its own.
#
# Keyed by the seat a training seat is opened for (``training:<seat>``). A
# department names the card for any seat under Scheduling Settings (owner
# decision, 2026-12-11); these two are what it starts with. What applies to a
# department is ``load_trainer_cards``, never this table read directly.
TRAINER_QUALIFICATIONS: Dict[str, str] = {
    "driver": "driver_trainer",
    "officer": "officer_trainer",
}


def trainer_qualification(seat: Any) -> Optional[str]:
    """The default trainer card for ``seat``, or None when it has none."""
    return TRAINER_QUALIFICATIONS.get(str(seat or "").strip().casefold())


# What every department-defined code starts with, and no built-in code does
# (``tests/test_qualification_service.py`` pins the second half). The prefix is
# what lets a code be told apart without a query: a schema validator can let
# one through for the service to look up, and a built-in added later can never
# collide with a code a department already stores.
DEPARTMENT_CODE_PREFIX = "dept_"
_DEPARTMENT_CODE = re.compile(r"^dept_[a-z0-9]+(?:_[a-z0-9]+)*$")
# ``member_qualifications.qualification_code`` and
# ``organization_qualifications.code`` are both String(50).
MAX_QUALIFICATION_CODE_LENGTH = 50


def is_department_code(code: Any) -> bool:
    """Whether ``code`` has the shape of a department-defined qualification.

    Shape only: whether this department defined it is a question for
    ``department_qualification_labels``.
    """
    return (
        isinstance(code, str)
        and len(code) <= MAX_QUALIFICATION_CODE_LENGTH
        and bool(_DEPARTMENT_CODE.match(code))
    )


def qualification_label(
    code: str, department_labels: Optional[Mapping[str, str]] = None
) -> str:
    """Human-readable name for a code, or the code itself if unknown.

    ``department_labels`` is ``department_qualification_labels`` for the
    member's department; without it one of the department's own reads as its
    code.
    """
    entry = QUALIFICATIONS.get(code)
    if entry:
        return str(entry["label"])
    if department_labels and code in department_labels:
        return department_labels[code]
    return code


def known_qualification_codes(
    codes: Any, department_codes: Iterable[str] = ()
) -> List[str]:
    """``codes`` settled to the one stored shape: known codes, unique, sorted.

    The canonical form of a custom seat's ``qualifications`` list in
    ``scheduling_module_configs.custom_positions`` (CLAUDE.md Pitfall #20).
    Used on the write (after the schema has refused an unknown code outright)
    and on every read, where a code that has since left ``QUALIFICATIONS`` —
    or a value that is not a list at all — is dropped rather than raised,
    because the readers are the eligibility check and the settings screen,
    and neither should fail on one stale entry.

    ``department_codes`` are the department's own, known alongside the
    built-in ones. A caller that passes none keeps built-in codes only.
    """
    if not isinstance(codes, (list, tuple, set, frozenset)):
        return []
    known = set(QUALIFICATIONS) | set(department_codes)
    return sorted(
        {
            str(code).strip()
            for code in codes
            if isinstance(code, str) and str(code).strip() in known
        }
    )


def department_codes_listed(custom_positions: Any) -> Set[str]:
    """Every department-shaped code the Position Names entries list.

    Shape only, like ``is_department_code``. Over the stored column it is what
    to look up; over ``load_custom_positions`` (already settled against the
    department's definitions) it is the department's codes in use.
    """
    listed: Set[str] = set()
    for entry in custom_positions if isinstance(custom_positions, list) else []:
        if not isinstance(entry, dict):
            continue
        codes = entry.get("qualifications")
        if not isinstance(codes, (list, tuple, set, frozenset)):
            continue
        listed.update(
            code.strip()
            for code in codes
            if isinstance(code, str) and is_department_code(code.strip())
        )
    return listed


async def department_qualification_labels(
    db: AsyncSession,
    organization_id: Any,
    codes: Optional[Iterable[str]] = None,
    lock: bool = False,
) -> Dict[str, str]:
    """code -> name for the qualifications this department defined.

    ``codes`` narrows the answer to those codes, and an empty one answers
    without a query -- the common case, a department that has defined none.

    ``lock`` takes a shared lock on the rows read, held to the end of the
    caller's transaction. A write that is about to store one of these codes
    (a grant, a seat's list) asks for it so that deleting the qualification
    waits for that write and then finds it, instead of both succeeding and
    leaving a stored code nobody defined.
    """
    wanted: Optional[Set[str]] = None
    if codes is not None:
        wanted = {code for code in codes if is_department_code(code)}
        if not wanted:
            return {}
    query = select(OrganizationQualification.code, OrganizationQualification.label)
    query = query.where(
        OrganizationQualification.organization_id == str(organization_id)
    )
    if wanted is not None:
        query = query.where(OrganizationQualification.code.in_(sorted(wanted)))
    if lock:
        query = query.with_for_update(read=True)
    result = await db.execute(query)
    return {str(code): str(label) for code, label in result.all()}


def is_built_in_seat(seat: Any) -> bool:
    """Whether ``seat`` names one of the system's seats, in any spelling.

    Position Names stores whatever value it is sent, and nothing stops an
    entry from being given a built-in seat's value ("officer", "EMT"), or a
    training seat's (``training:driver``). Such an entry is not a seat the
    department created, whatever list it is stored in.
    """
    name = str(seat or "").strip()
    if not name:
        return False
    if training_seat_base(name) is not None:
        return True
    return canonical_position(name) in CANONICAL_POSITIONS


def custom_qualification_seats(
    custom_positions: Any, department_codes: Iterable[str] = ()
) -> Dict[str, Set[str]]:
    """code -> the department's own seats that qualification confers.

    Read from the department's Position Names (``custom_positions``), where
    each custom seat lists the certifications that clear a member for it
    (SCHED-CUSTOM-SEAT owner decision, 2026-11-01). The seat is the entry's own
    value, so a mapping can only ever name a seat this department defined —
    another department's seat is not in this column.

    An entry saved before the field existed carries no ``qualifications`` key,
    which means "no certification confers it" — the behaviour it had.

    ``department_codes`` are the department's own qualifications, which a
    custom seat may list beside the built-in ones. This is the only place one
    of them reaches a seat, and the seat is always the department's: a
    built-in seat has no entry here to list it in.

    An entry that borrows a built-in seat's value (``is_built_in_seat``)
    confers nothing, for any code (owner decision, 2026-12-11). Ticking EMT
    for an entry valued "officer" would otherwise clear every EMT for the
    officer's seat, and with it for everything that asks "could this member
    be a shift officer". Saving such an entry is refused
    (``CustomPositionSchema``); this is for one already stored.
    """
    mapping: Dict[str, Set[str]] = {}
    department = set(department_codes)
    if not isinstance(custom_positions, list):
        return mapping
    for entry in custom_positions:
        if not isinstance(entry, dict):
            continue
        seat = str(entry.get("value") or "").strip()
        if not seat:
            continue
        if is_built_in_seat(seat):
            continue
        for code in known_qualification_codes(entry.get("qualifications"), department):
            mapping.setdefault(code, set()).add(seat)
    return mapping


def positions_for_qualifications(
    codes: Sequence[str],
    custom_seats: Optional[Mapping[str, Iterable[str]]] = None,
) -> Set[str]:
    """Union of the shift seats these qualifications clear a member for.

    ``custom_seats`` is ``custom_qualification_seats`` for the member's
    department: the seats of its own that it mapped a certification to, on
    top of the built-in seats ``QUALIFICATIONS`` names. Every eligibility
    answer that reads qualifications goes through here, so a mapping reaches
    signup, officer assignment, the bulk answer and the position roster alike.

    An unrecognised code clears nothing rather than raising: the column is a
    string so a department's own future qualification can live there, and one
    the seat map has no entry for simply grants no seats.
    """
    granted: Set[str] = set()
    for code in codes:
        entry = QUALIFICATIONS.get(code)
        if entry:
            granted.update(entry["positions"])
        if custom_seats:
            granted.update(custom_seats.get(code, ()))
    return granted


class QualificationSourceChanged(Exception):
    """The card is no longer the kind the caller said it was removing."""


class QualificationCardChanged(Exception):
    """The card was added or removed since the caller looked at it."""


class QualificationWithdrawn(ValueError):
    """A write that may not bring a withdrawn card back met one."""

    def __init__(self, qualification_code: str):
        super().__init__(
            f"'{qualification_code}' was withdrawn from this member by an "
            "officer. Restore it on the member's profile first."
        )


class QualificationService:
    """Reads and writes the qualifications a member holds."""

    def __init__(self, db: AsyncSession):
        self.db = db

    @staticmethod
    def _current_on(as_of: date):
        """Filter for rows in force on ``as_of`` — both ends of the window.

        A NULL ``expires_on`` never lapses and a NULL ``granted_on`` has always
        been in force, so both nulls mean "no bound at that end" rather than
        "unknown".

        ``granted_on`` matters as much as the expiry and is easier to forget.
        A department recording a member's upcoming Paramedic certification with
        a future start date would otherwise have that member clear the medic
        seat *today*, before they are certified — and a shift in the past would
        show them as qualified for a night they had not yet earned. Asked as of
        the day the member would work, not as of today, which is the rule EVOC
        certifications already follow for drivers.
        """
        in_window = or_(
            and_(
                or_(
                    MemberQualification.granted_on.is_(None),
                    MemberQualification.granted_on <= as_of,
                ),
                or_(
                    MemberQualification.expires_on.is_(None),
                    MemberQualification.expires_on >= as_of,
                ),
            ),
            # The window completed training supports, on a card an officer
            # entered. Either window in force is enough.
            and_(
                MemberQualification.training_supported.is_(True),
                or_(
                    MemberQualification.training_granted_on.is_(None),
                    MemberQualification.training_granted_on <= as_of,
                ),
                or_(
                    MemberQualification.training_expires_on.is_(None),
                    MemberQualification.training_expires_on >= as_of,
                ),
            ),
        )
        # A card an officer withdrew counts on no date, whatever its windows.
        return and_(MemberQualification.withdrawn_at.is_(None), in_window)

    @staticmethod
    def windows_of(
        row: MemberQualification,
    ) -> List[Tuple[str, Optional[date], Optional[date]]]:
        """The windows one card is in force for: the one on the card, and the
        one completed training supports when the card was entered by hand.
        The shape ``codes_in_force`` reads. A withdrawn card has none."""
        if row.withdrawn_at is not None:
            return []
        windows = [(str(row.qualification_code), row.granted_on, row.expires_on)]
        if row.training_supported:
            windows.append(
                (
                    str(row.qualification_code),
                    row.training_granted_on,
                    row.training_expires_on,
                )
            )
        return windows

    async def get_member_codes(
        self,
        user_id: str,
        organization_id: str,
        as_of: Optional[date] = None,
    ) -> List[str]:
        """Qualification codes this member holds and has not let lapse."""
        result = await self.db.execute(
            select(MemberQualification.qualification_code).where(
                MemberQualification.user_id == user_id,
                MemberQualification.organization_id == organization_id,
                self._current_on(
                    as_of or await resolve_org_today(self.db, organization_id)
                ),
            )
        )
        return [code for (code,) in result.all()]

    async def get_member_code_windows(
        self,
        user_id: str,
        organization_id: str,
    ) -> List[Tuple[str, Optional[date], Optional[date]]]:
        """Every code the member holds, with the window it is in force for.

        ``get_member_codes`` answers for one date, so a caller asking about a
        range of dates pays one query per date. The bulk shift-eligibility
        pass asks about every distinct shift date on the page — a year of
        generated shifts is ~365 sequential round trips for one list request.
        Returning the bounds instead lets that caller settle each date in
        Python off a single statement; a NULL at either end means unbounded,
        exactly as ``_current_on`` reads it.
        """
        result = await self.db.execute(
            select(
                MemberQualification.qualification_code,
                MemberQualification.granted_on,
                MemberQualification.expires_on,
                MemberQualification.training_supported,
                MemberQualification.training_granted_on,
                MemberQualification.training_expires_on,
            ).where(
                MemberQualification.user_id == user_id,
                MemberQualification.organization_id == organization_id,
                MemberQualification.withdrawn_at.is_(None),
            )
        )
        # A hand-entered card that training also supports has two windows,
        # and is returned once for each. The code is in force while either is.
        windows: List[Tuple[str, Optional[date], Optional[date]]] = []
        for code, granted, expires, supported, t_granted, t_expires in result.all():
            windows.append((code, granted, expires))
            if supported:
                windows.append((code, t_granted, t_expires))
        return windows

    @staticmethod
    def codes_in_force(
        windows: List[Tuple[str, Optional[date], Optional[date]]],
        as_of: date,
    ) -> List[str]:
        """The subset of ``get_member_code_windows`` in force on ``as_of``.

        The Python mirror of ``_current_on``. Kept beside it so the two cannot
        drift: a member with a Paramedic card starting next month must not
        clear the medic seat today by either route.
        """
        held: List[str] = []
        for code, granted, expires in windows:
            if (
                (granted is None or granted <= as_of)
                and (expires is None or expires >= as_of)
                and code not in held
            ):
                held.append(code)
        return held

    async def get_current_by_member(
        self,
        organization_id: str,
        as_of: Optional[date] = None,
    ) -> Dict[str, List[Dict[str, Any]]]:
        """user_id -> current qualifications, for the whole organization.

        The bulk form, so a roster screen or a day panel resolves every member
        in one statement rather than one per member.

        Carries ``expires_on`` as well as the code, because a qualification is
        the one eligibility source that lapses on its own. Rank, held positions
        and completed programs all persist until somebody edits a record; a
        card stops counting on a date nobody has to act on. A roster that
        reports only *that* a member is cleared hides the medic whose card runs
        out in three weeks until the day the roster silently shortens.
        """
        on = as_of or await resolve_org_today(self.db, organization_id)
        result = await self.db.execute(
            select(
                MemberQualification.user_id,
                MemberQualification.qualification_code,
                MemberQualification.expires_on,
                MemberQualification.granted_on,
                MemberQualification.training_supported,
                MemberQualification.training_granted_on,
                MemberQualification.training_expires_on,
            ).where(
                MemberQualification.organization_id == organization_id,
                self._current_on(on),
            )
        )
        # No per-code deduplication: ``uq_member_qualification`` allows one row
        # per member per qualification, and ``grant`` renews by updating that
        # row rather than adding a second, so there is nothing to collapse.
        by_user: Dict[str, List[Dict[str, Any]]] = {}
        for (
            user_id,
            code,
            expires,
            granted,
            supported,
            t_granted,
            t_expires,
        ) in result.all():
            windows = [(granted, expires)]
            if supported:
                windows.append((t_granted, t_expires))
            by_user.setdefault(str(user_id), []).append(
                {"code": code, "expires_on": self.lapses_on(windows, on)}
            )
        return by_user

    @staticmethod
    def lapses_on(
        windows: Iterable[Tuple[Optional[date], Optional[date]]], as_of: date
    ) -> Optional[date]:
        """
        When a card in force on ``as_of`` stops counting, or None if it never
        does.

        A card has up to two windows, an officer's and training's. The answer
        starts from the ones in force that day and runs on through any that
        take over before the cover ends or the day after it does -- an
        officer's dates beginning on the 10th extend a completion that lapses
        on the 15th. A window that begins after a day with no cover is a
        later card, not this one's end, and is left out. Found in review: the
        evaluation read only the windows in force that day and called a card
        expiring soon that the member holds without a break.
        """
        spans = list(windows)
        latest: Optional[date] = None
        reach = as_of
        extended = True
        while extended:
            extended = False
            for granted, expires in spans:
                if granted is not None and granted > reach:
                    continue
                if expires is None:
                    return None
                if expires >= as_of and (latest is None or expires > latest):
                    latest = expires
                    # ``date.max`` has no day after it.
                    reach = (
                        expires
                        if expires == date.max
                        else date.fromordinal(expires.toordinal() + 1)
                    )
                    extended = True
        return latest

    async def list_for_member(
        self,
        user_id: str,
        organization_id: str,
    ) -> List[MemberQualification]:
        """Every qualification on record, lapsed ones included.

        The expiry filter belongs on eligibility questions, not on this one: an
        officer looking at a member's record needs to see the EMT card that
        expired last month, which is exactly the thing to act on.
        """
        result = await self.db.execute(
            select(MemberQualification)
            .where(
                MemberQualification.user_id == user_id,
                MemberQualification.organization_id == organization_id,
            )
            .order_by(MemberQualification.qualification_code)
        )
        return list(result.scalars().all())

    #: Stamped on a grant this service derived from a training record, so a
    #: later correction can tell those apart from one an officer entered by
    #: hand. Recomputation only ever removes its own.
    RECORD_SOURCED_NOTE = "Granted from a completed training record."

    @staticmethod
    def _course_expiry(completion, months):
        """When a certification completed on ``completion`` lapses.

        Calendar-month arithmetic, clamped to the length of the landing month
        so a 31st completion on a 24-month cycle does not roll into the next
        month.
        """
        if not completion or not months:
            return None
        month = completion.month - 1 + months
        year = completion.year + month // 12
        month = month % 12 + 1
        return date(year, month, min(completion.day, monthrange(year, month)[1]))

    @staticmethod
    def _covered_from(
        spans: List[Tuple[Optional[date], Optional[date]]], end: Optional[date]
    ) -> Optional[date]:
        """Where the unbroken run of completions ending at ``end`` begins.

        ``spans`` are (completed, lapses) per supporting record, ``end`` the
        furthest lapse among them (None: never). A renewal taken while the
        earlier completion was still good extends the same run, so the card
        has been in force since the earlier one. Found in review: taking the
        latest completion as the start said the member did not hold the card
        on days the earlier completion covered, and an evaluation for an
        earlier period left it out. A completion separated from the run by a
        gap is not part of it; one window cannot say "except for March".
        """
        dated = [(start, lapse) for start, lapse in spans if start is not None]
        anchors = [
            start
            for start, lapse in dated
            if (lapse is None if end is None else lapse == end)
        ]
        if not anchors:
            return max((start for start, _lapse in dated), default=None)
        begins = min(anchors)
        grew = True
        while grew:
            grew = False
            for start, lapse in dated:
                if start < begins and (lapse is None or lapse >= begins):
                    begins = start
                    grew = True
        return begins

    async def sync_from_training_record(
        self,
        record: Any,
    ) -> Optional[MemberQualification]:
        """Recompute the qualification this record's course confers.

        The writer half of this table. A training officer records the class
        that actually happened; the course already knows what it certifies and
        the record already knows when it was completed and when it expires. So
        the qualification follows from the record rather than being entered a
        second time -- the second entry is the one that gets forgotten, leaving
        a member certified on paper and unqualified in the scheduler.

        A **recompute**, not a one-way grant, because records are corrected. An
        officer who marks a completion failed, cancels it or voids it has said
        the member is not certified, and a grant left standing would keep
        clearing them for an EMT, medic, driver or firefighter seat on the
        strength of a record that no longer says so. So the answer is derived
        from every record that still supports the code, and when none does the
        grant is removed.

        Only grants this service made are removed -- they carry
        ``RECORD_SOURCED_NOTE``. A qualification an officer entered by hand
        says something the records do not know about (a card from a previous
        department, a state reciprocity), and a correction to an unrelated
        record must not silently delete it.

        ``passed is False`` disqualifies a record however its status reads. The
        two are independent columns and the historical-import path defaults
        every row to COMPLETED, so a CSV that records a failure would otherwise
        certify the member for a safety-critical seat.
        """
        record_id = getattr(record, "id", None)
        return await self.settle(
            str(record.organization_id),
            str(record.user_id),
            getattr(record, "course_id", None),
            record_ids=[str(record_id)] if record_id else (),
            conferred=getattr(record, "granted_qualification", None),
        )

    async def settle(
        self,
        organization_id: str,
        user_id: str,
        course_id: Optional[str],
        *,
        record_ids: Sequence[str] = (),
        conferred: Optional[str] = None,
    ) -> Optional[MemberQualification]:
        """Settle a member's cards after their records on ``course_id`` changed.

        ``record_ids`` are the records that were just completed on the course
        or moved onto it. They alone can take the course's qualification for
        the first time. Every other code is only reconciled against the
        completions already standing behind it: a card that has just lost
        its support must not be rescued by a completion that predates its
        course's decision to certify. Found in review -- unmapping a
        provider course stamped whatever unstamped completion the member had
        on any course that certified the same code today, and the card
        stayed.

        ``conferred`` is a code a changed record is known to have earned.
        """
        from app.models.training import TrainingCourse

        organization_id = str(organization_id)
        user_id = str(user_id)

        # What a record has already conferred comes first, and stands
        # whatever its course certifies today. Otherwise voiding a completion
        # after its course was pointed elsewhere would find nothing to
        # recompute and leave the card it earned in place. The stamp counts
        # only while the record is still on the course that conferred it.
        codes: List[str] = []
        if conferred:
            # Counted or not, it is recomputed: a record since moved off the
            # course that conferred it no longer supports the card.
            codes.append(str(conferred))
        # A record taken off its course by a path that ran no sync (a
        # provider course unmapped, a bulk edit) still names what it earned.
        # Those cards are settled here, in the write that forgets the stamp;
        # afterwards nothing would say which card had lost its support.
        for stale in await self._clear_stale_stamps(organization_id, user_id):
            if stale not in codes:
                codes.append(stale)
        if course_id:
            # Whatever the member's records on this course have conferred,
            # standing or not. A caller that voids a completion and names
            # only the member and the course (an attendee removed from a
            # class) has not said what the completion earned, and once the
            # course certifies something else nothing above would find it.
            from app.models.training import TrainingRecord

            earned = await self.db.execute(
                select(TrainingRecord.granted_qualification)
                .where(
                    TrainingRecord.user_id == user_id,
                    TrainingRecord.organization_id == organization_id,
                    TrainingRecord.course_id == str(course_id),
                    TrainingRecord.granted_qualification.isnot(None),
                )
                .distinct()
            )
            for code in sorted(str(code) for (code,) in earned.all() if code):
                if code not in codes:
                    codes.append(code)
        current: Optional[str] = None
        if course_id:
            result = await self.db.execute(
                select(TrainingCourse.grants_qualification).where(
                    TrainingCourse.id == str(course_id),
                    TrainingCourse.organization_id == organization_id,
                )
            )
            certifies = result.scalar_one_or_none()
            if certifies:
                current = str(certifies)
                if current not in codes:
                    codes.append(current)

        granted: Optional[MemberQualification] = None
        for code in codes:
            held = await self.recompute(
                organization_id,
                user_id,
                code,
                stamp_record_ids=record_ids if code == current else (),
                stamp_course_id=str(course_id) if code == current else None,
            )
            granted = granted or held
        return granted

    async def settle_course_change(self, organization_id: str, course_id: str) -> None:
        """Mark what is already completed on a course as having earned
        nothing, as the course begins to certify a qualification.

        Changing what a course certifies is prospective. A completion from
        before the change is settled here -- the course is written beside an
        empty code -- so that saving it again later, to correct its hours
        say, does not read as a new completion and hand out the card. Found
        in review: it did.

        Only completions that count are marked. One that failed or was never
        finished, and is corrected afterwards, completes under the course as
        it is then.
        """
        from app.models.training import TrainingRecord, TrainingStatus

        await self.db.execute(
            update(TrainingRecord)
            .where(
                TrainingRecord.organization_id == str(organization_id),
                TrainingRecord.course_id == str(course_id),
                TrainingRecord.status == TrainingStatus.COMPLETED,
                or_(
                    TrainingRecord.passed.is_(None),
                    TrainingRecord.passed.is_(True),
                ),
                TrainingRecord.granted_qualification.is_(None),
                or_(
                    TrainingRecord.granted_by_course_id.is_(None),
                    TrainingRecord.granted_by_course_id != TrainingRecord.course_id,
                ),
            )
            .values(
                granted_by_course_id=TrainingRecord.course_id,
                updated_at=TrainingRecord.updated_at,
            )
            .execution_options(synchronize_session=False)
        )

    async def _clear_stale_stamps(
        self, organization_id: str, user_id: str
    ) -> List[str]:
        """Forget what a member's records conferred on a course they have
        since left, and say which qualifications those were.

        Such a stamp already counts for nothing. Left in place it would count
        again if the record were put back on that course, for whatever the
        course certified the first time and not what it certifies now. The
        codes are returned for the caller to recompute: each has just lost a
        completion that may have been its only support.

        The read locks the rows it finds, so it sees a stamp another
        transaction has just committed and the clear below removes exactly
        what was read.
        """
        from app.models.training import TrainingRecord

        # A stamp with a code, or the bare course a completion was settled
        # under with nothing earned (``settle_course_change``). The second
        # says nothing to recompute, but left behind it would still read
        # "already settled" if the record came back to that course -- found
        # in review: a provider course unmapped and mapped again granted
        # nothing.
        stale = (
            TrainingRecord.user_id == str(user_id),
            TrainingRecord.organization_id == str(organization_id),
            or_(
                and_(
                    TrainingRecord.granted_qualification.isnot(None),
                    or_(
                        TrainingRecord.course_id.is_(None),
                        TrainingRecord.granted_by_course_id.is_(None),
                        TrainingRecord.granted_by_course_id != TrainingRecord.course_id,
                    ),
                ),
                and_(
                    TrainingRecord.granted_by_course_id.isnot(None),
                    or_(
                        TrainingRecord.course_id.is_(None),
                        TrainingRecord.granted_by_course_id != TrainingRecord.course_id,
                    ),
                ),
            ),
        )
        found = await self.db.execute(
            select(TrainingRecord.granted_qualification).where(*stale).with_for_update()
        )
        rows = found.all()
        if not rows:
            return []
        codes = sorted({str(code) for (code,) in rows if code})
        await self.db.execute(
            update(TrainingRecord)
            .where(*stale)
            .values(
                granted_qualification=None,
                granted_by_course_id=None,
                granted_expiration_months=None,
                updated_at=TrainingRecord.updated_at,
            )
            .execution_options(synchronize_session=False)
        )
        return codes

    async def recompute(
        self,
        organization_id: str,
        user_id: str,
        code: str,
        *,
        stamp_record_ids: Sequence[str] = (),
        stamp_course_id: Optional[str] = None,
        restore: bool = False,
    ) -> Optional[MemberQualification]:
        """Settle one member's record-sourced grant of ``code`` from the
        completions that support it. See ``sync_from_training_record``.

        ``restore`` lifts an officer's withdrawal on the way: done here, once
        the card is locked, so that bringing a card back takes its locks in
        the order every other settle does -- definition, records, card.

        Only ``stamp_record_ids``, while they sit on ``stamp_course_id``, can
        take the code for the first time. Without them this is a
        reconciliation: it reads the stamps that are there and writes none."""
        from app.models.training import TrainingCourse, TrainingRecord, TrainingStatus

        organization_id = str(organization_id)
        user_id = str(user_id)
        if code not in QUALIFICATIONS:
            # One of the department's own, while the department still defines
            # it. Read with the lock ``grant`` asks for, so the definition
            # cannot be deleted between here and the row written below.
            defined = await department_qualification_labels(
                self.db, organization_id, [code], lock=True
            )
            if code not in defined:
                return None

        counts = (
            TrainingRecord.user_id == user_id,
            TrainingRecord.organization_id == organization_id,
            TrainingRecord.status == TrainingStatus.COMPLETED,
            or_(
                TrainingRecord.passed.is_(None),
                TrainingRecord.passed.is_(True),
            ),
        )
        # A completion named by the caller, on the course it was just
        # completed on or moved to, takes the code once: unstamped, or stamped
        # while it sat on another course. From then on the record says what
        # it conferred, and a later change to the course neither adds to it
        # nor takes it away. Nothing else is stamped here -- an older
        # completion on a course that has since begun certifying this code
        # earned nothing, and must not start counting because some other
        # record of the member's was touched.
        #
        # The course's cycle is taken with the stamp, and kept current on the
        # records already stamped for as long as their course still certifies
        # this code, so a corrected cycle reaches the cards already earned
        # and another qualification's cycle never does.
        #
        # ``updated_at`` is held where it was. The undo of a course link and
        # of an import read a later one as an officer's edit and leave the
        # record alone, and this is nobody's edit.
        cycle = (
            select(TrainingCourse.expiration_months)
            .where(TrainingCourse.id == TrainingRecord.course_id)
            .scalar_subquery()
        )
        certifying = select(TrainingCourse.id).where(
            TrainingCourse.organization_id == organization_id,
            TrainingCourse.grants_qualification == code,
        )
        takes_it = [
            and_(
                TrainingRecord.granted_qualification == code,
                TrainingRecord.granted_by_course_id == TrainingRecord.course_id,
            )
        ]
        if stamp_record_ids and stamp_course_id:
            takes_it.append(
                and_(
                    TrainingRecord.id.in_([str(i) for i in stamp_record_ids]),
                    TrainingRecord.course_id == str(stamp_course_id),
                    # Not yet settled on this course. A record the course
                    # has already settled -- with a code, or with nothing
                    # (``settle_course_change``) -- is past earning.
                    or_(
                        TrainingRecord.granted_by_course_id.is_(None),
                        TrainingRecord.granted_by_course_id != TrainingRecord.course_id,
                    ),
                )
            )
        await self.db.execute(
            update(TrainingRecord)
            .where(
                *counts,
                TrainingRecord.course_id.in_(certifying),
                or_(*takes_it),
            )
            .values(
                granted_qualification=code,
                granted_by_course_id=TrainingRecord.course_id,
                granted_expiration_months=cycle,
                updated_at=TrainingRecord.updated_at,
            )
            .execution_options(synchronize_session=False)
        )

        # Every record still standing behind this code, across every course
        # that conferred it -- a member may hold EMT from either of two
        # courses, and voiding one must not revoke what the other supports.
        supporting = await self.db.execute(
            select(
                TrainingRecord.completion_date,
                TrainingRecord.expiration_date,
                TrainingRecord.granted_expiration_months,
            )
            .join(TrainingCourse, TrainingRecord.course_id == TrainingCourse.id)
            .where(
                *counts,
                TrainingCourse.organization_id == organization_id,
                TrainingRecord.granted_qualification == code,
                TrainingRecord.granted_by_course_id == TrainingRecord.course_id,
            )
            # Locking reads, here and for the card below. A plain read
            # answers from this transaction's snapshot, so a card or a
            # completion another request committed a moment ago would be
            # missed, and the card left standing with nothing behind it. The
            # order is the stamp write's: records first, then the card.
            .with_for_update(read=True)
        )
        # A completion with no date of its own, on a course that renews,
        # has no validity window that can be worked out: there is nothing to
        # count the cycle from. It supports nothing until someone dates it.
        # Found in review -- it used to read as a card that never lapses,
        # which a provider row with a blank completion date then conferred.
        rows = [
            (completion, expiry, months)
            for completion, expiry, months in supporting.all()
            if expiry or completion or not months
        ]

        existing = await self.db.execute(
            select(MemberQualification)
            .where(
                MemberQualification.user_id == user_id,
                MemberQualification.organization_id == organization_id,
                MemberQualification.qualification_code == code,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        held = existing.scalar_one_or_none()
        if restore and held is not None and held.withdrawn_at is not None:
            held.withdrawn_at = None
            held.withdrawn_by = None
            held.withdrawn_reason = None
            await self.db.flush()

        if not rows:
            # Nothing supports it any more. Remove only what this service
            # granted; an officer's own entry is theirs to withdraw, and
            # keeps the dates they gave it.
            if held is not None and held.withdrawn_at is not None:
                # Withdrawn by an officer. The card is that decision, and it
                # outlasts the records: deleted here, the member's next
                # completion would hand the qualification back unasked.
                return None
            if held is not None and held.notes == self.RECORD_SOURCED_NOTE:
                await self.db.delete(held)
                await self.db.flush()
            elif held is not None and held.training_supported:
                held.training_supported = False
                held.training_granted_on = None
                held.training_expires_on = None
                await self.db.flush()
            return None

        # The furthest-out expiry wins, and a record with no expiry at all
        # means the credential does not lapse. An expiry the record does not
        # carry is derived from the course's own cycle: only the create paths
        # populate expiration_date, so a record PATCHed to completed would
        # otherwise confer a permanent card.
        best_expiry = None
        never_expires = False
        spans: List[Tuple[Optional[date], Optional[date]]] = []
        for completion, expiry, months in rows:
            resolved = expiry or self._course_expiry(completion, months)
            if resolved is None:
                never_expires = True
            elif best_expiry is None or resolved > best_expiry:
                best_expiry = resolved
            spans.append((completion, resolved))

        expires_on = None if never_expires else best_expiry
        best_completion = self._covered_from(spans, expires_on)
        if held is not None and held.notes != self.RECORD_SOURCED_NOTE:
            # An officer's own entry. Its note and its dates are theirs and
            # are not written here: what training supports goes beside them,
            # and the member is qualified while either window is in force.
            # Found in review, twice -- written over the officer's dates, an
            # older completion shortened a verified card, and a later one
            # lengthened it past anything that still stood once the
            # completion was voided.
            held.training_supported = True
            held.training_granted_on = best_completion
            held.training_expires_on = expires_on
            await self.db.flush()
            return held

        return await self.grant(
            user_id=user_id,
            organization_id=organization_id,
            qualification_code=code,
            granted_on=best_completion,
            expires_on=expires_on,
            notes=self.RECORD_SOURCED_NOTE,
        )

    async def _require_known(self, organization_id: str, qualification_code: str):
        """Refuse a code that is neither built in nor this department's own.

        One of the department's own is read under a shared lock, so the
        definition cannot be deleted between this check and the grant.
        """
        if qualification_code in QUALIFICATIONS:
            return
        defined = await department_qualification_labels(
            self.db, organization_id, [qualification_code], lock=True
        )
        if qualification_code not in defined:
            raise ValueError(
                f"Unknown qualification '{qualification_code}'. "
                f"Known: {', '.join(sorted(QUALIFICATIONS))}, "
                "and the qualifications this department has defined."
            )

    async def grant(
        self,
        user_id: str,
        organization_id: str,
        qualification_code: str,
        granted_on: Optional[date] = None,
        expires_on: Optional[date] = None,
        notes: Optional[str] = None,
    ) -> MemberQualification:
        """Record or renew a qualification.

        Renewal updates the row that is there rather than adding a second, so
        "does this member hold X" never has to choose between rows. The unique
        constraint enforces it at the database too.
        """
        await self._require_known(organization_id, qualification_code)

        result = await self.db.execute(
            select(MemberQualification).where(
                MemberQualification.user_id == user_id,
                MemberQualification.organization_id == organization_id,
                MemberQualification.qualification_code == qualification_code,
            )
        )
        existing: Optional[MemberQualification] = result.scalar_one_or_none()

        if existing:
            existing.granted_on = granted_on
            existing.expires_on = expires_on
            existing.notes = notes
            await self.db.flush()
            return existing

        record = MemberQualification(
            organization_id=organization_id,
            user_id=user_id,
            qualification_code=qualification_code,
            granted_on=granted_on,
            expires_on=expires_on,
            notes=notes,
        )
        self.db.add(record)
        await self.db.flush()
        return record

    @classmethod
    def is_record_sourced(cls, row: MemberQualification) -> bool:
        """Whether this grant was derived from a training record.

        Only such grants are removed when the supporting records are voided;
        see ``sync_from_training_record``.
        """
        return bool(row.notes == cls.RECORD_SOURCED_NOTE)

    async def grant_manual(
        self,
        user_id: str,
        organization_id: str,
        qualification_code: str,
        granted_on: Optional[date] = None,
        expires_on: Optional[date] = None,
        notes: Optional[str] = None,
        *,
        restore_withdrawn: bool = True,
        card_expected: Optional[bool] = None,
    ) -> MemberQualification:
        """Record a qualification an officer entered directly (QUAL-1).

        ``card_expected`` is for a caller that has told someone what this
        write will be -- the CSV import's preview says "Add" or "Replace
        dates". True means a card must already be there, False that none may
        be, and ``QualificationCardChanged`` is raised when the card this
        write meets is the other case. None, the default, writes either way.

        An officer entering a card they withdrew brings it back, which is what
        saving it on the profile means. A caller that is not one officer
        looking at one card -- the CSV import -- passes
        ``restore_withdrawn=False`` and gets ``QualificationWithdrawn``
        instead: a bulk update must not quietly undo a withdrawal.

        The profile panel and the CSV import both write through here. The row
        is always the officer's afterwards: notes equal to
        ``RECORD_SOURCED_NOTE`` are dropped, because that marker is what lets a
        record correction delete a grant, and an entry an officer made — a
        licence held before the department used this system — must survive a
        voided training record. Editing a record-derived grant here therefore
        converts it into a direct entry, which is what an officer correcting it
        by hand means.
        """
        if granted_on and expires_on and expires_on < granted_on:
            raise ValueError("The expiry date cannot be before the granted date")
        cleaned = (notes or "").strip() or None
        if cleaned == self.RECORD_SOURCED_NOTE:
            cleaned = None
        # The definition before the card. Deleting a department's
        # qualification locks the definition and then reads its cards; taking
        # the card first here let the two wait on each other, and the
        # database ended one of them. Found in review.
        await self._require_known(organization_id, qualification_code)
        # The card is locked only when there is one. A locking read that
        # finds nothing locks the gap in the index instead, two officers'
        # first grants can each hold that gap, and each insert then waits on
        # the other until one is rolled back. Found in review.
        card_id = await self._card_id(user_id, organization_id, qualification_code)
        if card_expected is not None and (card_id is not None) != card_expected:
            raise QualificationCardChanged()
        if card_id is not None and await self._reads_withdrawn(
            card_id, organization_id
        ):
            if not restore_withdrawn:
                raise QualificationWithdrawn(qualification_code)
            # Brought back before the card is locked here, because settling
            # it locks the member's records first and the card second, as a
            # training save does. Found in review: with the card locked first
            # the two waited on each other and the database ended one. What
            # is left is a card training supports, on today's records, or no
            # card at all -- either is what the rest of this handles.
            await self.recompute(
                organization_id, user_id, qualification_code, restore=True
            )
        existing: Optional[MemberQualification] = None
        if card_id is not None:
            existing = await self._locked_card(MemberQualification.id == card_id)
        if existing is None:
            if card_expected:
                # Removed between the read and the lock.
                raise QualificationCardChanged()
            record = MemberQualification(
                organization_id=organization_id,
                user_id=user_id,
                qualification_code=qualification_code,
                granted_on=granted_on,
                expires_on=expires_on,
                notes=cleaned,
            )
            try:
                async with self.db.begin_nested():
                    self.db.add(record)
                    await self.db.flush()
                return record
            except IntegrityError:
                if card_expected is False:
                    # Found in review: an import whose preview said "Add"
                    # met a card an officer saved while it was running, and
                    # replaced that officer's dates and notes with the
                    # file's while reporting an addition.
                    raise QualificationCardChanged() from None
                # The card was created after this transaction's snapshot --
                # a completion granting it while the officer's save was under
                # way -- so the read above could not see it and the insert
                # met the one-card constraint. Found in review: the save
                # failed. The card exists now, so it can be locked by member
                # and code without locking a gap, and the officer's dates go
                # beside training's like any other edit.
                existing = await self._locked_card(
                    MemberQualification.user_id == user_id,
                    MemberQualification.organization_id == organization_id,
                    MemberQualification.qualification_code == qualification_code,
                )
                if existing is None:
                    raise
        # Withdrawn since this transaction's snapshot: the read above could
        # not see it, so the card was not settled first.
        withdrawn_unseen = existing.withdrawn_at is not None
        if withdrawn_unseen and not restore_withdrawn:
            raise QualificationWithdrawn(qualification_code)
        if self.is_record_sourced(existing) and not withdrawn_unseen:
            # The dates on the card were training's. They move beside the
            # officer's, so the completions behind them go on counting and
            # can still be taken back.
            existing.training_supported = True
            existing.training_granted_on = existing.granted_on
            existing.training_expires_on = existing.expires_on
        elif withdrawn_unseen:
            # Its dates may have outlasted every record behind them, and the
            # records cannot be locked from here without inverting the
            # order. The card comes back on the officer's dates alone; the
            # next save of one of the member's records puts training's
            # beside them.
            existing.training_supported = False
            existing.training_granted_on = None
            existing.training_expires_on = None
        existing.granted_on = granted_on
        existing.expires_on = expires_on
        existing.notes = cleaned
        # An officer entering the card is an officer bringing it back.
        existing.withdrawn_at = None
        existing.withdrawn_by = None
        existing.withdrawn_reason = None
        await self.db.flush()
        return existing

    async def _reads_withdrawn(self, card_id: str, organization_id: str) -> bool:
        """Whether the card is withdrawn, as this transaction sees it."""
        found = await self.db.execute(
            select(MemberQualification.withdrawn_at).where(
                MemberQualification.id == card_id,
                MemberQualification.organization_id == organization_id,
            )
        )
        return found.scalar_one_or_none() is not None

    async def _card_id(
        self, user_id: str, organization_id: str, qualification_code: str
    ) -> Optional[str]:
        """The member's card for this code, as this transaction sees it."""
        found = await self.db.execute(
            select(MemberQualification.id).where(
                MemberQualification.user_id == user_id,
                MemberQualification.organization_id == organization_id,
                MemberQualification.qualification_code == qualification_code,
            )
        )
        card_id: Optional[str] = found.scalar_one_or_none()
        return card_id

    async def _locked_card(self, *where: Any) -> Optional[MemberQualification]:
        """
        One card, locked and read past this transaction's snapshot: a sync
        that is changing or clearing training's dates on it finishes first,
        and what the caller then moves is what that sync left.
        """
        found = await self.db.execute(
            select(MemberQualification)
            .where(*where)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        card: Optional[MemberQualification] = found.scalar_one_or_none()
        return card

    async def revoke(
        self,
        user_id: str,
        organization_id: str,
        qualification_code: str,
        *,
        expected_source: Optional[str] = None,
        withdrawn_by: Optional[str] = None,
        reason: Optional[str] = None,
    ) -> bool:
        """
        Remove a qualification. Returns whether there was one to remove.

        An officer's own entry is deleted. A card completed training earned
        is withdrawn instead (owner decision, 2026-12-12): it stays on
        record, counts for nothing, and only an officer brings it back --
        ``restore``, or entering the card by hand. ``withdrawn_by`` and
        ``reason`` are kept on it. A card already withdrawn raises
        ``QualificationSourceChanged``: there is nothing more to remove, and
        the caller was looking at something else.

        ``expected_source`` is what the caller was looking at when it asked:
        ``manual`` or ``training_record``. Removing an officer's entry can
        leave the same card standing as one training supports, so a request
        sent twice -- a retry after a lost response -- would otherwise take
        the officer's entry the first time and training's the second. Found
        in review. A card that is no longer the kind named raises
        ``QualificationSourceChanged`` and is left alone.
        """
        # Locked and read afresh, for the same reason as in ``grant_manual``.
        # Found in review: a void clearing training's dates could commit
        # between an unlocked read here and the write, and the stale dates
        # were then copied onto the card that survives.
        result = await self.db.execute(
            select(MemberQualification)
            .where(
                MemberQualification.user_id == user_id,
                MemberQualification.organization_id == organization_id,
                MemberQualification.qualification_code == qualification_code,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        record = result.scalar_one_or_none()
        if not record:
            return False
        if record.withdrawn_at is not None:
            raise QualificationSourceChanged(qualification_code)
        if expected_source is not None:
            source = "training_record" if self.is_record_sourced(record) else "manual"
            if source != expected_source:
                raise QualificationSourceChanged(qualification_code)
        if self.is_record_sourced(record):
            record.withdrawn_at = datetime.now(timezone.utc)
            record.withdrawn_by = withdrawn_by
            record.withdrawn_reason = (reason or "").strip() or None
            await self.db.flush()
            return True
        if record.training_supported and not self.is_record_sourced(record):
            # The officer's entry goes. What completed training supports is
            # not theirs to remove from here -- it follows the records -- so
            # the card stays as one that came from training.
            record.granted_on = record.training_granted_on
            record.expires_on = record.training_expires_on
            record.notes = self.RECORD_SOURCED_NOTE
            record.training_supported = False
            record.training_granted_on = None
            record.training_expires_on = None
            await self.db.flush()
            return True
        await self.db.delete(record)
        await self.db.flush()
        return True

    async def restore(
        self,
        user_id: str,
        organization_id: str,
        qualification_code: str,
    ) -> Optional[MemberQualification]:
        """
        Bring back a card an officer withdrew. Returns the card training
        supports, or None when nothing is left of it.

        The card counts again on what the member's completions support now:
        its dates are settled afresh, and where every record behind it has
        gone since the withdrawal there is no card to restore, so it is
        removed. A card that is not withdrawn is only settled, which makes a
        repeated request harmless.
        """
        # No lock is taken here first. ``recompute`` locks the member's
        # records and then the card, lifts the withdrawal once it holds the
        # card, and settles it -- the order a training save uses. Found in
        # review: locking the card first let a restore and a training save
        # wait on each other.
        return await self.recompute(
            organization_id, user_id, qualification_code, restore=True
        )
