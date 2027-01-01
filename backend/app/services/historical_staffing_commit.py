"""
Historical staffing: writing the roster.

``historical_staffing_plan`` decides what each event and seat becomes; this
service resolves the members, shows what a commit would write, lets the
reviewer assign members to unfilled seats, and writes:

* a **shift** fills the department's existing shift for that date and unit
  where there is one (the hours import made most of them), or a new one. Each
  seat becomes that member's crew seat on it. A member the hours import
  already put on the shift keeps that assignment, re-seated in the seat the
  roster names. No hours or attendance are written: the roster is who was
  scheduled, and the hours file credited the time. A seat on a shift still to
  come is left open when its member is not cleared to staff or is on leave
  that day, and stays the officers' to fill: see ``left_open`` in the results.
* an **event** becomes a calendar event. An attendance seat is a sign-up: it
  checks its member in only when recorded time backs it, or when the reviewer
  has said the sheet is itself the attendance record. Role seats go on the
  event's outreach signup sheet in that role. An upcoming event is written as
  scheduled, with nobody checked in.

The roster and the hours file share no id, so each seat is also paired with
the hours entry of the same member whose time it overlaps most
(``historical_hours_match``). A shift seat goes onto that entry's shift, so the
member's history shows the seat beside the hours and the calls. An event seat
writes its title there only when the title is a crew seat (owner decision
2026-11-21). A position the commit changes on an existing seat is recorded in
the import's results, so undoing the step puts it back.

A past seat with no shift hours is compared with the member's other recorded
time, and one nothing backs is listed for officers to settle
(``imported_signup_service``; owner decisions, 2026-12-28).

Every record is entered in the ``imported_source_records`` ledger under the
import's source system, so a second commit writes nothing twice (pitfall #36).
"""

import copy
import html
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any, Collection, Dict, List, Mapping, Optional, Sequence, Tuple
from zoneinfo import ZoneInfo

from loguru import logger
from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid
from app.models.event import Event, EventRSVP, EventType, RSVPStatus
from app.models.historical_import import (
    HistoricalImport,
    ImportedRecordKind,
    ImportedSignupReview,
    ImportedSourceRecord,
    SignupReviewKind,
)
from app.models.training import (
    AssignmentStatus,
    Shift,
    ShiftAssignment,
    ShiftAttendance,
    ShiftStatus,
)
from app.services import historical_hours_match as hours_match
from app.services import historical_staffing_engine as engine
from app.services import historical_staffing_mapping as mapping_rules
from app.services import historical_staffing_plan as plan_rules
from app.services import imported_signup_match as signup_match
from app.services import shift_history_import_engine as shift_engine
from app.services.historical_import_service import (
    HistoricalImportNotReady,
    HistoricalImportService,
    _member_views,
)
from app.services.historical_staffing_service import HistoricalStaffingService
from app.services.imported_gathering import events_the_hours_made, gathering_type
from app.services.imported_signup_service import (
    PAIRED_HOURS,
    FlaggedSeat,
    ImportedSignupService,
    recorded_shift_time,
)
from app.services.staffing_clearance_service import StaffingClearanceService
from app.utils.counted import counted

_LEDGER_CHUNK = 1_000
_FLUSH_EVERY = 200
# An outreach seat's crew position; the role says what the member did.
_OUTREACH_SEAT = "volunteer"
_TITLE_MAX = 200
# How many sign-ups and hours entries that pair with nothing the preview names;
# the counts are always whole.
_MATCH_EXAMPLES = 25
LEFTOVERS_SIGNUPS = "signups"
LEFTOVERS_HOURS = "hours"
LEFTOVER_KINDS = (LEFTOVERS_SIGNUPS, LEFTOVERS_HOURS)
_LOCATION_MAX = 300
_LOOKUP_CHUNK = 500


@dataclass
class _Backing:
    """What the roster's past seats have behind them besides shift hours."""

    # Seat key to the class, office work or outside shift that backs it.
    other_time: Dict[str, signup_match.TimeEntry] = field(default_factory=dict)
    # (event key, member) of everyone something backs, so a member listed
    # twice at one event is confirmed by either listing.
    people: set[Tuple[str, str]] = field(default_factory=set)
    # Seats nothing backs that an officer has to settle, one per member and
    # event: (event, seat, member).
    to_review: List[Tuple[plan_rules.PlannedEvent, plan_rules.PlannedSeat, str]] = (
        field(default_factory=list)
    )


# In the stored results for later commits, never in an answer: see
# ``_shown_result``.
_LEFT_OPEN = "left_open"
_KEPT_BACK = frozenset({PAIRED_HOURS, _LEFT_OPEN})


def _open_seat_key(planned: plan_rules.PlannedEvent, user_id: str) -> str:
    """A roster shift's seat by event and member. Not the seat's own key: that
    can be a line number, which is another seat once the file is replaced."""
    shift_key = plan_rules.ledger_id(plan_rules.SHIFT_PREFIX, planned.event.key)
    return f"{shift_key}|{user_id}"


class HistoricalStaffingCommitService:
    def __init__(self, db: AsyncSession):
        self.db = db
        self.imports = HistoricalImportService(db)
        self.staffing = HistoricalStaffingService(db)
        self.signups = ImportedSignupService(db)
        #: The event answers the commit under way has written.
        self._answers: set[str] = set()
        #: The hours imports' meeting and drill events, by type and date.
        self._gatherings: Dict[EventType, Dict[date, str]] = {}

    # ------------------------------------------------------------------
    # Planning
    # ------------------------------------------------------------------

    async def _plan(
        self, record: HistoricalImport
    ) -> Tuple[plan_rules.Plan, mapping_rules.Decisions, date]:
        joined = await self.staffing._joined(record)
        decisions = mapping_rules.Decisions.from_stored(record.staffing_settings)
        now = datetime.now(ZoneInfo(record.timezone)).replace(tzinfo=None)
        units = await self.staffing.unit_names(record.organization_id)
        plan = plan_rules.build_plan(
            joined,
            decisions,
            decisions.seat_members,
            [name for _, name in units],
            now,
            include_unstaffed=decisions.include_unstaffed,
        )
        return plan, decisions, now.date()

    async def _resolve_members(
        self, record: HistoricalImport, plan: plan_rules.Plan
    ) -> Dict[str, shift_engine.MemberResolution]:
        """Who each filled seat names, once per distinct member, by the same
        decisions the import's other steps use."""
        directory = await self.imports.shift_imports.member_directory(
            record.organization_id
        )
        saved = await self.imports.shift_imports.saved_member_mappings(
            record.organization_id
        )
        decisions = (
            record.member_mappings if isinstance(record.member_mappings, dict) else {}
        )
        resolutions: Dict[str, shift_engine.MemberResolution] = {}
        for planned in plan.events:
            for seat in planned.seats:
                if seat.assigned_user_id:
                    continue
                identity = shift_engine.identity_from_values(seat.seat.member)
                resolution = resolutions.get(identity.key)
                if resolution is None:
                    mapping = decisions.get(identity.key, saved.get(identity.key))
                    resolution = shift_engine.resolve_member(
                        identity, directory, mapping
                    )
                    resolutions[identity.key] = resolution
                resolution.row_ids.append(str(seat.seat.line_number))
        return resolutions

    async def preview(self, organization_id: str, import_id: str) -> Dict[str, Any]:
        """What a commit would write, what it leaves out and why, and the
        members still to decide."""
        record = await self.imports.get(organization_id, import_id)
        plan, decisions, _ = await self._plan(record)
        resolutions = await self._resolve_members(record, plan)
        members = _member_views(resolutions)
        undecided = [r for r in resolutions.values() if r.ref is None]
        counts = plan.counts()
        view, backing = await self._hours_match_view(record, plan, resolutions)
        if not decisions.signups_are_attendance:
            member_of = self._preview_member_of(resolutions)
            confirmed = sum(
                1
                for p in plan.events
                if p.kind == mapping_rules.EVENT and not p.upcoming
                for s in p.seats
                if s.attendance and (p.event.key, member_of(s) or "") in backing.people
            )
            counts["unconfirmed_signups"] = counts["check_ins"] - confirmed
            counts["check_ins"] = confirmed
        return {
            "counts": counts,
            "hours_match": view,
            "skipped": dict(plan.skipped),
            "unfilled_seats": len(plan.unfilled),
            "include_unstaffed": decisions.include_unstaffed,
            "signups_are_attendance": decisions.signups_are_attendance,
            "members": members,
            "member_options": await self.imports._member_options(
                record.organization_id
            ),
            "can_commit": bool(plan.events) and not undecided,
            "result": self._shown_result(record),
        }

    @staticmethod
    def _shown_result(record: HistoricalImport) -> Optional[Dict[str, Any]]:
        """What the last commit wrote, without what only a later commit reads:
        the hours it paired, one id for each of thousands of seats, and who was
        left off a shift, because whoever imports may not see who is not
        cleared or on leave. The count of those seats is shown."""
        result = (record.results or {}).get("staffing")
        if not isinstance(result, dict):
            return None
        return {k: v for k, v in result.items() if k not in _KEPT_BACK}

    @staticmethod
    def _preview_member_of(
        resolutions: Mapping[str, shift_engine.MemberResolution],
    ) -> Any:
        """Who a seat names before the commit: a member the commit would
        create has no hours yet, so pairs with nothing."""

        def member_of(seat: plan_rules.PlannedSeat) -> Optional[str]:
            if seat.assigned_user_id:
                return seat.assigned_user_id
            identity = shift_engine.identity_from_values(seat.seat.member)
            resolution = resolutions.get(identity.key)
            ref = resolution.ref if resolution is not None else None
            return ref if ref and not ref.startswith("new:") else None

        return member_of

    async def _hours_match_view(
        self,
        record: HistoricalImport,
        plan: plan_rules.Plan,
        resolutions: Mapping[str, shift_engine.MemberResolution],
    ) -> Tuple[Dict[str, Any], _Backing]:
        """How the roster pairs with the hours already imported, and the first
        of each side that pairs with nothing, for the reviewer to check. The
        full lists are :meth:`leftovers_view`."""
        member_of = self._preview_member_of(resolutions)
        pairing, event_of, backing = await self._pair_with_hours(
            record, plan, member_of
        )
        decisions = mapping_rules.Decisions.from_stored(record.staffing_settings)
        reviewed = set(decisions.reviewed)
        directory = {
            m.id: m.display_name
            for m in await self.imports.shift_imports.member_directory(
                record.organization_id, include_removed=True
            )
        }
        seats = {
            plan_rules.seat_ledger_id(seat.seat): seat
            for planned in plan.events
            for seat in planned.seats
        }
        missing: List[Dict[str, Any]] = []
        for key in pairing.unmatched_signups[:_MATCH_EXAMPLES]:
            planned = event_of[key]
            seat = seats[key]
            user_id = member_of(seat)
            missing.append(
                {
                    "date": (
                        planned.event.day.isoformat() if planned.event.day else None
                    ),
                    "activity": html.unescape(planned.event.activity),
                    "title": seat.seat.title,
                    "member": directory.get(user_id or "", ""),
                }
            )
        unclaimed = [
            {
                "date": e.day.isoformat() if e.day else None,
                "start": e.start.isoformat(),
                "end": e.end.isoformat(),
                "member": directory.get(e.user_id, ""),
            }
            for e in pairing.unmatched_hours[:_MATCH_EXAMPLES]
        ]
        view = {
            "matched": len(pairing.matched),
            "backed_by_other_time": len(backing.other_time),
            "to_review": len(backing.to_review),
            "paired_by_reviewer": len(pairing.pinned),
            "signups_without_hours": len(pairing.unmatched_signups),
            "hours_without_signup": len(pairing.unmatched_hours),
            "signups_reviewed": sum(
                1
                for key in pairing.unmatched_signups
                if mapping_rules.SIGNUP_LEFTOVER + key in reviewed
            ),
            "hours_reviewed": sum(
                1
                for e in pairing.unmatched_hours
                if mapping_rules.HOURS_LEFTOVER + e.attendance_id in reviewed
            ),
            "signups_without_hours_examples": missing,
            "hours_without_signup_examples": unclaimed,
        }
        return view, backing

    async def leftovers_view(
        self,
        organization_id: str,
        import_id: str,
        *,
        kind: str,
        member_id: Optional[str] = None,
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
        show_resolved: bool = False,
        offset: int = 0,
        limit: int = 50,
    ) -> Dict[str, Any]:
        """Every seat that pairs with no hours (``kind="signups"``), or every
        hours entry on the roster's days that pairs with no seat
        (``kind="hours"``), oldest first (owner decisions, 2026-11-26).

        A seat lists the same member's unpaired hours within a day of it, to
        pair by hand. ``show_resolved`` adds what the reviewer has already
        dealt with: seats they paired, and leftovers marked reviewed.
        """
        if kind not in LEFTOVER_KINDS:
            raise ValueError("Choose seats or hours.")
        record = await self.imports.get(organization_id, import_id)
        rows = await self._leftover_rows(
            record,
            kind=kind,
            member_id=member_id,
            date_from=date_from,
            date_to=date_to,
            show_resolved=show_resolved,
        )
        members = sorted(
            {(r["member_id"], r["member"]) for r in rows if r["member_id"]},
            key=lambda m: (m[1].casefold(), m[0]),
        )
        return {
            "kind": kind,
            "items": rows[offset : offset + limit],
            "total": len(rows),
            "members": [{"id": mid, "name": name} for mid, name in members],
        }

    async def review_shown_leftovers(
        self,
        organization_id: str,
        import_id: str,
        *,
        kind: str,
        member_id: Optional[str] = None,
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
    ) -> int:
        """Mark reviewed every open leftover the list shows for these filters,
        and return how many were marked.

        A roster can leave hundreds of seats unpaired, most of them settled
        by one look at a member or a month, so marking them one row at a
        time was the slow part of the review. The rows are the list's own
        (``_leftover_rows``), so the button marks exactly what the reviewer
        was looking at, across every page. Run twice, the second marks none.
        """
        if kind not in LEFTOVER_KINDS:
            raise ValueError("Choose seats or hours.")
        record = await self.imports.get(organization_id, import_id, for_update=True)
        rows = await self._leftover_rows(
            record,
            kind=kind,
            member_id=member_id,
            date_from=date_from,
            date_to=date_to,
            show_resolved=False,
        )
        prefix = (
            mapping_rules.SIGNUP_LEFTOVER
            if kind == LEFTOVERS_SIGNUPS
            else mapping_rules.HOURS_LEFTOVER
        )
        decisions = mapping_rules.Decisions.from_stored(record.staffing_settings)
        marks = set(decisions.reviewed)
        added = {prefix + row["key"] for row in rows} - marks
        if not added:
            return 0
        decisions.reviewed = sorted(marks | added)
        record.staffing_settings = decisions.to_stored()
        await self.db.commit()
        return len(added)

    async def _leftover_rows(
        self,
        record: Any,
        *,
        kind: str,
        member_id: Optional[str],
        date_from: Optional[date],
        date_to: Optional[date],
        show_resolved: bool,
    ) -> List[Dict[str, Any]]:
        """The leftovers of one kind the filters select, oldest first."""
        plan, _, _ = await self._plan(record)
        resolutions = await self._resolve_members(record, plan)
        member_of = self._preview_member_of(resolutions)
        pairing, event_of, _ = await self._pair_with_hours(record, plan, member_of)
        decisions = mapping_rules.Decisions.from_stored(record.staffing_settings)
        reviewed = set(decisions.reviewed)
        directory = {
            m.id: m.display_name
            for m in await self.imports.shift_imports.member_directory(
                record.organization_id, include_removed=True
            )
        }

        def _in_range(day: Optional[date]) -> bool:
            if day is None:
                return date_from is None and date_to is None
            return (date_from is None or day >= date_from) and (
                date_to is None or day <= date_to
            )

        def _entry(e: hours_match.HoursEntry) -> Dict[str, Any]:
            return {
                "attendance_id": e.attendance_id,
                "date": e.day,
                "start": e.start,
                "end": e.end,
            }

        rows: List[Dict[str, Any]] = []
        if kind == LEFTOVERS_SIGNUPS:
            seats = {
                plan_rules.seat_ledger_id(seat.seat): seat
                for planned in plan.events
                for seat in planned.seats
            }
            open_hours: Dict[str, List[hours_match.HoursEntry]] = {}
            for e in pairing.unmatched_hours:
                open_hours.setdefault(e.user_id, []).append(e)
            keys = list(pairing.unmatched_signups)
            if show_resolved:
                keys += sorted(pairing.pinned)
            for key in keys:
                planned = event_of[key]
                day = planned.event.day
                user_id = member_of(seats[key]) or ""
                state = (
                    "paired"
                    if key in pairing.pinned
                    else (
                        "reviewed"
                        if mapping_rules.SIGNUP_LEFTOVER + key in reviewed
                        else "open"
                    )
                )
                if (state != "open" and not show_resolved) or not _in_range(day):
                    continue
                if member_id and user_id != member_id:
                    continue
                candidates = [
                    _entry(e)
                    for e in open_hours.get(user_id, [])
                    if day is not None
                    and e.day is not None
                    and abs((e.day - day).days) <= 1
                ]
                paired = pairing.matched.get(key) if state == "paired" else None
                rows.append(
                    {
                        "key": key,
                        "state": state,
                        "date": day,
                        "activity": html.unescape(planned.event.activity),
                        "title": seats[key].seat.title,
                        "member_id": user_id,
                        "member": directory.get(user_id, ""),
                        "paired_with": _entry(paired) if paired else None,
                        "candidates": candidates,
                    }
                )
        else:
            for e in pairing.unmatched_hours:
                state = (
                    "reviewed"
                    if mapping_rules.HOURS_LEFTOVER + e.attendance_id in reviewed
                    else "open"
                )
                if (state != "open" and not show_resolved) or not _in_range(e.day):
                    continue
                if member_id and e.user_id != member_id:
                    continue
                rows.append(
                    {
                        "key": e.attendance_id,
                        "state": state,
                        **_entry(e),
                        "member_id": e.user_id,
                        "member": directory.get(e.user_id, ""),
                    }
                )
        rows.sort(key=lambda r: (r["date"] or date.min, r["member"], r["key"]))
        return rows

    async def update_leftovers(
        self,
        organization_id: str,
        import_id: str,
        pairs: Mapping[str, Optional[str]],
        reviewed: Mapping[str, bool],
    ) -> None:
        """Pair seats with hours entries by hand, unpair them (``None``), and
        mark leftovers reviewed or not.

        A pair must join a seat and an hours entry of the same member, both
        still on the roster's side of the pairing: seating someone on another
        member's hours would put them on a shift they did not work. Pairing a
        seat clears any reviewed mark on it and on the entry it took.
        """
        record = await self.imports.get(organization_id, import_id, for_update=True)
        plan, _, _ = await self._plan(record)
        resolutions = await self._resolve_members(record, plan)
        member_of = self._preview_member_of(resolutions)
        signups, entries, days, _ = await self._pairing_inputs(record, plan, member_of)
        decisions = mapping_rules.Decisions.from_stored(record.staffing_settings)
        signup_by_key = {s.key: s for s in signups}
        entry_by_id = {e.attendance_id: e for e in entries}
        marks = set(decisions.reviewed)

        for key, attendance_id in pairs.items():
            signup = signup_by_key.get(key)
            if signup is None:
                raise ValueError("That seat is not on this roster.")
            if attendance_id is None:
                decisions.hours_pairs.pop(key, None)
                continue
            entry = entry_by_id.get(str(attendance_id))
            if entry is None or entry.day not in days:
                raise ValueError("That hours entry is not on this roster's days.")
            if entry.user_id != signup.user_id:
                raise ValueError("A seat pairs only with its own member's hours.")
            # One entry backs one seat: a second pin on it moves it here.
            for other, taken in list(decisions.hours_pairs.items()):
                if taken == entry.attendance_id and other != key:
                    decisions.hours_pairs.pop(other)
            decisions.hours_pairs[key] = entry.attendance_id
            marks.discard(mapping_rules.SIGNUP_LEFTOVER + key)
            marks.discard(mapping_rules.HOURS_LEFTOVER + entry.attendance_id)

        for mark, value in reviewed.items():
            if mark.startswith(mapping_rules.SIGNUP_LEFTOVER):
                known = mark[len(mapping_rules.SIGNUP_LEFTOVER) :] in signup_by_key
            elif mark.startswith(mapping_rules.HOURS_LEFTOVER):
                known = mark[len(mapping_rules.HOURS_LEFTOVER) :] in entry_by_id
            else:
                raise ValueError("A leftover is named signup:<seat> or hours:<entry>.")
            if value and not known:
                raise ValueError("That leftover is not on this roster.")
            if value:
                marks.add(mark)
            else:
                marks.discard(mark)

        decisions.reviewed = sorted(marks)
        record.staffing_settings = decisions.to_stored()
        await self.db.commit()

    # ------------------------------------------------------------------
    # Reviewer's choices
    # ------------------------------------------------------------------

    async def set_options(
        self,
        organization_id: str,
        import_id: str,
        *,
        include_unstaffed: Optional[bool] = None,
        signups_are_attendance: Optional[bool] = None,
    ) -> None:
        """Change the options given; one left out stays as it was."""
        record = await self.imports.get(organization_id, import_id, for_update=True)
        decisions = mapping_rules.Decisions.from_stored(record.staffing_settings)
        if include_unstaffed is not None:
            decisions.include_unstaffed = include_unstaffed
        if signups_are_attendance is not None:
            decisions.signups_are_attendance = signups_are_attendance
        record.staffing_settings = decisions.to_stored()
        await self.db.commit()

    async def update_members(
        self,
        organization_id: str,
        import_id: str,
        members: Mapping[str, Optional[Mapping[str, Any]]],
    ) -> None:
        """Who a member the roster names is; shared with the import's other
        steps, so a decision made here holds there too."""
        record = await self.imports.get(organization_id, import_id, for_update=True)
        await self.imports.update_member_mappings(record, members)

    async def unfilled_view(
        self,
        organization_id: str,
        import_id: str,
        *,
        offset: int = 0,
        limit: int = 50,
    ) -> Dict[str, Any]:
        """The unfilled seats the import would write if someone held them,
        newest first, each with the member assigned to it, if any."""
        record = await self.imports.get(organization_id, import_id)
        plan, decisions, _ = await self._plan(record)
        seats, roles, _ = await self.staffing.vocabulary(record.organization_id)
        labels = {c.value: c.label for c in seats + roles}
        labels[mapping_rules.ATTENDANCE] = "Attendance"
        ordered = sorted(
            plan.unfilled,
            key=lambda item: (item[0].day or date.min, item[1].line_number),
            reverse=True,
        )
        return {
            "items": [
                {
                    "line_number": seat.line_number,
                    "date": event.day,
                    "activity": html.unescape(event.activity),
                    "title": seat.title,
                    "maps_to": labels.get(value, value),
                    "required": seat.required,
                    "assigned_user_id": decisions.seat_members.get(
                        str(seat.line_number)
                    ),
                }
                for event, seat, value in ordered[offset : offset + limit]
            ],
            "total": len(ordered),
            # Of the seats listed: an assignment outlives a change that
            # leaves its seat out of the import.
            "assigned": sum(
                1
                for _, seat, _ in ordered
                if decisions.seat_members.get(str(seat.line_number))
            ),
            "member_options": await self.imports._member_options(
                record.organization_id
            ),
        }

    async def assign_unfilled(
        self,
        organization_id: str,
        import_id: str,
        assignments: Mapping[str, Optional[str]],
    ) -> None:
        """Assign members to unfilled seats by line; a null leaves the seat
        empty again, so it is skipped."""
        record = await self.imports.get(organization_id, import_id, for_update=True)
        directory = {
            m.id
            for m in await self.imports.shift_imports.member_directory(
                record.organization_id
            )
        }
        decisions = mapping_rules.Decisions.from_stored(record.staffing_settings)
        for line, user_id in assignments.items():
            if not str(line).isdigit():
                raise ValueError("A seat is named by its line number.")
            if not user_id:
                decisions.seat_members.pop(str(line), None)
                continue
            # Only a member of this department (pitfall #14c).
            if user_id not in directory:
                raise ValueError("Choose a member of this department.")
            decisions.seat_members[str(line)] = str(user_id)
        record.staffing_settings = decisions.to_stored()
        await self.db.commit()

    # ------------------------------------------------------------------
    # Writing
    # ------------------------------------------------------------------

    async def _ledger(
        self, record: HistoricalImport, source_ids: Sequence[str]
    ) -> Dict[str, str]:
        found: Dict[str, str] = {}
        unique = list(dict.fromkeys(source_ids))
        for start in range(0, len(unique), _LEDGER_CHUNK):
            chunk = unique[start : start + _LEDGER_CHUNK]
            rows = await self.db.execute(
                select(
                    ImportedSourceRecord.source_id, ImportedSourceRecord.record_id
                ).where(
                    ImportedSourceRecord.organization_id == record.organization_id,
                    ImportedSourceRecord.source_system == record.source_system,
                    ImportedSourceRecord.source_id.in_(chunk),
                )
            )
            found.update({sid: rid for sid, rid in rows.all()})
        return found

    def _enter(
        self,
        record: HistoricalImport,
        ledger: Dict[str, str],
        source_id: str,
        kind: ImportedRecordKind,
        record_id: str,
    ) -> None:
        ledger[source_id] = record_id
        self.db.add(
            ImportedSourceRecord(
                id=generate_uuid(),
                organization_id=record.organization_id,
                source_system=record.source_system,
                source_id=source_id,
                record_kind=kind.value,
                record_id=record_id,
                historical_import_id=record.id,
            )
        )

    @staticmethod
    def _span(event: engine.StaffingEvent, tz: ZoneInfo) -> Tuple[datetime, datetime]:
        """The event's start and end in UTC (see ``StaffingEvent.span``)."""
        start, end = event.span()
        return (
            start.replace(tzinfo=tz).astimezone(timezone.utc),
            end.replace(tzinfo=tz).astimezone(timezone.utc),
        )

    async def _shifts_by_day(
        self, organization_id: str, days: Sequence[date]
    ) -> Dict[Tuple[date, str], List[Shift]]:
        """The department's duty shifts on these dates, by date and unit."""
        found: Dict[Tuple[date, str], List[Shift]] = defaultdict(list)
        if not days:
            return found
        rows = await self.db.execute(
            select(Shift).where(
                Shift.organization_id == str(organization_id),
                Shift.shift_date >= min(days),
                Shift.shift_date <= max(days),
                Shift.is_outreach.is_(False),
                Shift.apparatus_id.isnot(None),
            )
        )
        wanted = set(days)
        for shift in rows.scalars().all():
            if shift.shift_date in wanted:
                found[(shift.shift_date, str(shift.apparatus_id))].append(shift)
        return found

    async def _assignments(self, shift_id: str) -> Dict[str, ShiftAssignment]:
        rows = await self.db.execute(
            select(ShiftAssignment).where(ShiftAssignment.shift_id == shift_id)
        )
        return {str(a.user_id): a for a in rows.scalars().all()}

    async def _kept_off_upcoming(
        self,
        organization_id: str,
        plan: plan_rules.Plan,
        member_of: Any,
        existing_shifts: Mapping[Tuple[date, str], Sequence[Shift]],
        ledger: Mapping[str, str],
    ) -> set[Tuple[str, date]]:
        """The (member, day) seats on shifts still to come that clearance or
        leave leaves open. A past shift is a record of who was there, which a
        hold placed since does not change."""
        seats: set[Tuple[str, date]] = set()
        shift_ids: set[str] = set()
        for planned in plan.events:
            day = planned.event.day
            if planned.kind != mapping_rules.SHIFT or not planned.upcoming or not day:
                continue
            for seat in planned.seats:
                user_id = member_of(seat)
                if user_id and plan_rules.seat_ledger_id(seat.seat) not in ledger:
                    seats.add((str(user_id), day))
            written = ledger.get(
                plan_rules.ledger_id(plan_rules.SHIFT_PREFIX, planned.event.key)
            )
            if written:
                shift_ids.add(written)
            shift_ids |= {
                str(shift.id)
                for (shift_day, _), shifts in existing_shifts.items()
                if shift_day == day
                for shift in shifts
            }
        if not seats:
            return set()
        if shift_ids:
            # Before the members, the order every other seating path uses.
            await self.db.execute(
                select(Shift.id)
                .where(
                    Shift.id.in_(sorted(shift_ids)),
                    Shift.organization_id == organization_id,
                )
                .order_by(Shift.id)
                .with_for_update()
            )
        return await StaffingClearanceService(self.db).kept_off_crew(
            organization_id, seats
        )

    # ------------------------------------------------------------------
    # Pairing the roster with the hours
    # ------------------------------------------------------------------

    async def _hours_entries(
        self, organization_id: str, start: datetime, end: datetime
    ) -> List[hours_match.HoursEntry]:
        """Every member's attendance on the department's duty shifts that
        starts within this span: the hours side of the pairing."""
        rows = await self.db.execute(
            self.signups.current(
                select(
                    ShiftAttendance.id,
                    ShiftAttendance.shift_id,
                    ShiftAttendance.user_id,
                    ShiftAttendance.checked_in_at,
                    ShiftAttendance.checked_out_at,
                    ShiftAttendance.duration_minutes,
                    Shift.shift_date,
                )
                .join(Shift, Shift.id == ShiftAttendance.shift_id)
                .where(
                    Shift.organization_id == str(organization_id),
                    Shift.is_outreach.is_(False),
                    ShiftAttendance.checked_in_at.isnot(None),
                    ShiftAttendance.checked_in_at >= start,
                    ShiftAttendance.checked_in_at < end,
                ),
                ShiftAttendance,
            )
        )
        entries: List[hours_match.HoursEntry] = []
        for att_id, shift_id, user_id, clock_in, clock_out, minutes, day in rows:
            if clock_in is None:
                continue
            began = _aware(clock_in)
            if clock_out is not None:
                ended = _aware(clock_out)
            elif minutes:
                ended = began + timedelta(minutes=int(minutes))
            else:
                continue
            if ended <= began:
                continue
            entries.append(
                hours_match.HoursEntry(
                    attendance_id=str(att_id),
                    shift_id=str(shift_id),
                    user_id=str(user_id),
                    start=began,
                    end=ended,
                    day=day,
                    unplaced=hours_match.unplaced_time(began, ended, minutes),
                )
            )
        return entries

    @staticmethod
    def _seats_left_open(record: HistoricalImport) -> set[str]:
        """The seats earlier commits left open, by ``_open_seat_key``."""
        staffing = (record.results or {}).get("staffing") or {}
        return set(staffing.get(_LEFT_OPEN) or [])

    async def _pairing_inputs(
        self,
        record: HistoricalImport,
        plan: plan_rules.Plan,
        member_of: Any,
    ) -> Tuple[
        List[hours_match.SignUp],
        List[hours_match.HoursEntry],
        set[date],
        Dict[str, plan_rules.PlannedEvent],
    ]:
        """Both sides of the pairing: every dated seat whose member is known,
        that member's hours around the roster's span, the days the roster
        covers, and each sign-up's event by seat key. A seat left open for
        clearance or leave is no sign-up: nobody was put in it, so it may not
        take hours another sign-up fits."""
        left_open = self._seats_left_open(record)
        tz = ZoneInfo(record.timezone)
        signups: List[hours_match.SignUp] = []
        event_of: Dict[str, plan_rules.PlannedEvent] = {}
        spans: List[Tuple[datetime, datetime]] = []
        days: set[date] = set()
        for planned in plan.events:
            if planned.event.day is None or planned.upcoming:
                continue
            days.add(planned.event.day)
            start, end = self._span(planned.event, tz)
            spans.append((start, end))
            for seat in planned.seats:
                user_id = member_of(seat)
                if not user_id or (
                    planned.kind == mapping_rules.SHIFT
                    and _open_seat_key(planned, user_id) in left_open
                ):
                    continue
                key = plan_rules.seat_ledger_id(seat.seat)
                signups.append(
                    hours_match.SignUp(
                        key,
                        user_id,
                        start,
                        end,
                        timed=planned.event.start is not None,
                    )
                )
                event_of[key] = planned
        if not spans:
            return signups, [], days, event_of
        # A day either side: an hours entry clocked in before the roster's
        # start, or an overnight that ran past its last day, still counts.
        window_start = min(s for s, _ in spans) - timedelta(days=1)
        window_end = max(e for _, e in spans) + timedelta(days=1)
        entries = await self._hours_entries(
            record.organization_id, window_start, window_end
        )
        return signups, entries, days, event_of

    async def _pair_with_hours(
        self,
        record: HistoricalImport,
        plan: plan_rules.Plan,
        member_of: Any,
    ) -> Tuple[hours_match.HoursMatch, Dict[str, plan_rules.PlannedEvent], _Backing]:
        """Pair every dated seat whose member is known with that member's
        hours, the reviewer's own pairs first, then weigh what is left against
        their other recorded time. Returns the pairing, each sign-up's event
        by seat key, and that second look. The pairing's unmatched sign-ups
        are those nothing backs."""
        signups, entries, days, event_of = await self._pairing_inputs(
            record, plan, member_of
        )
        decisions = mapping_rules.Decisions.from_stored(record.staffing_settings)
        pins, barred = await self._held_hours(record, signups, decisions)
        usable = [e for e in entries if e.attendance_id not in barred]
        whose = {(e.attendance_id, e.user_id) for e in usable}
        user_of = {s.key: s.user_id for s in signups}
        # A pair whose hours are gone chooses nothing: its sign-up is weighed,
        # or passed over, like any other.
        chosen = {
            key: attendance_id
            for key, attendance_id in {**pins, **decisions.hours_pairs}.items()
            if (attendance_id, user_of.get(key)) in whose
        }
        # A sign-up an officer has answered keeps that answer whatever is
        # found, so it must not use up time another one could be backed by.
        answered = await self.signups.answered_keys(record, by_officers=True)
        # Nor must one that other time has answered already take shift hours as
        # well. ``_other_backing`` gives it back what it has.
        backed = {
            key
            for (kind, _), (source, key) in (
                await self.signups.held(record.organization_id)
            ).items()
            if source == record.source_system
            and kind != ImportedRecordKind.SHIFT_ATTENDANCE.value
        }
        event_ids = await self._event_ids(record, event_of)
        # Nor one at an event that no recorded time can check the member in to:
        # the hours would answer nothing and be kept from a sign-up they fit.
        closed = await self.signups.shut_out_seats(
            [
                ImportedSignupReview(
                    id=s.key,
                    organization_id=record.organization_id,
                    event_id=event_ids[s.key],
                    user_id=s.user_id,
                    starts_at=s.start,
                    ends_at=s.end,
                    has_times=s.timed,
                )
                for s in signups
                if s.key in event_ids and s.key not in chosen
            ]
        )
        passed_over = answered | backed | closed
        pairing = hours_match.match(
            [s for s in signups if s.key in chosen or s.key not in passed_over],
            usable,
            chosen,
        )
        pairing.unmatched_signups += [
            s.key
            for s in signups
            if s.key in backed | (closed - answered) and s.key not in chosen
        ]
        pairing.pinned &= set(decisions.hours_pairs)
        # Only a day the roster covers can be missing a sign-up; the window's
        # margin would otherwise count the days either side of it.
        pairing.unmatched_hours = [e for e in pairing.unmatched_hours if e.day in days]
        backing = await self._other_backing(
            record,
            plan,
            member_of,
            decisions,
            pairing,
            signups,
            event_of,
            event_ids,
            closed - backed,
        )
        return pairing, event_of, backing

    async def _event_ids(
        self,
        record: HistoricalImport,
        event_of: Mapping[str, plan_rules.PlannedEvent],
    ) -> Dict[str, str]:
        """The calendar event each event sign-up is at, by seat key, where the
        roster has written one."""
        wanted = {
            key: plan_rules.ledger_id(plan_rules.EVENT_PREFIX, p.event.key)
            for key, p in event_of.items()
            if p.kind == mapping_rules.EVENT
        }
        ledger = await self._ledger(record, sorted(set(wanted.values())))
        return {key: ledger[ref] for key, ref in wanted.items() if ref in ledger}

    async def _held_hours(
        self,
        record: HistoricalImport,
        signups: Sequence[hours_match.SignUp],
        decisions: mapping_rules.Decisions,
    ) -> Tuple[Dict[str, str], set[str]]:
        """Shift hours that already back a sign-up, listed or paired by
        another roster: those that stay with this roster's own seat, and those
        no other seat may take. The reviewer may still move hours between this
        roster's seats."""
        keys = {s.key for s in signups}
        chosen = set(decisions.hours_pairs.values())
        pins: Dict[str, str] = {}
        barred: set[str] = set()
        held = await self.signups.paired_by_rosters(
            record.organization_id, besides=str(record.id)
        )
        for (kind, record_id), seat in (
            await self.signups.held(record.organization_id)
        ).items():
            if kind == ImportedRecordKind.SHIFT_ATTENDANCE.value:
                held[record_id] = seat
        for record_id, (source, key) in held.items():
            if source != record.source_system:
                barred.add(record_id)
            elif record_id in chosen:
                continue
            elif key in keys and key not in decisions.hours_pairs:
                pins[key] = record_id
            else:
                barred.add(record_id)
        # Time an officer recorded answers the seat they recorded it for, and
        # is not the reviewer's to move.
        recorded = await self.signups.recorded_by_officers(record.organization_id)
        for record_id, (source, key) in recorded.items():
            if (
                source == record.source_system
                and key in keys
                and decisions.hours_pairs.get(key, record_id) == record_id
                and (record_id not in chosen or key in decisions.hours_pairs)
            ):
                pins[key] = record_id
            else:
                barred.add(record_id)
        return pins, barred

    async def _other_backing(
        self,
        record: HistoricalImport,
        plan: plan_rules.Plan,
        member_of: Any,
        decisions: mapping_rules.Decisions,
        pairing: hours_match.HoursMatch,
        signups: Sequence[hours_match.SignUp],
        event_of: Mapping[str, plan_rules.PlannedEvent],
        event_ids: Mapping[str, str],
        closed: Collection[str],
    ) -> _Backing:
        tz = ZoneInfo(record.timezone)
        by_key = {s.key: s for s in signups}
        opened: List[signup_match.OpenSignup] = []
        for key in pairing.unmatched_signups:
            if key in closed:
                continue
            planned, signup = event_of[key], by_key[key]
            opened.append(
                signup_match.OpenSignup(
                    key=key,
                    user_id=signup.user_id,
                    kind=(
                        SignupReviewKind.SHIFT
                        if planned.kind == mapping_rules.SHIFT
                        else SignupReviewKind.EVENT
                    ),
                    start=signup.start,
                    end=signup.end,
                    day=planned.event.day or signup.start.astimezone(tz).date(),
                    has_times=planned.event.start is not None,
                    event_id=event_ids.get(key),
                )
            )
        # Shift hours the overlap rule left over still answer a sign-up that
        # gives only a date.
        spare = [self._as_time_entry(e, tz) for e in pairing.unmatched_hours]
        backing = _Backing(
            other_time=await self.signups.match(
                record.organization_id, opened, tz, extra=spare, roster=record
            )
        )
        answered = await self.signups.answered_keys(record)
        settled = set(backing.other_time) | answered
        pairing.unmatched_signups = [
            key for key in pairing.unmatched_signups if key not in settled
        ]
        used = {
            e.record_id
            for e in backing.other_time.values()
            if e.kind == ImportedRecordKind.SHIFT_ATTENDANCE
        }
        pairing.unmatched_hours = [
            e for e in pairing.unmatched_hours if e.attendance_id not in used
        ]
        for key in [*pairing.matched, *backing.other_time]:
            backing.people.add((event_of[key].event.key, by_key[key].user_id))

        reviewed = set(decisions.reviewed)
        unbacked = set(pairing.unmatched_signups)
        asked: set[Tuple[str, str]] = set()
        for planned in plan.events:
            if planned.kind == mapping_rules.EVENT and decisions.signups_are_attendance:
                continue
            for seat in planned.seats:
                key = plan_rules.seat_ledger_id(seat.seat)
                if key not in unbacked or mapping_rules.SIGNUP_LEFTOVER + key in (
                    reviewed
                ):
                    continue
                person = (planned.event.key, str(member_of(seat)))
                if person in backing.people or person in asked:
                    continue
                asked.add(person)
                backing.to_review.append((planned, seat, person[1]))
        return backing

    async def _flag_unbacked(
        self,
        record: HistoricalImport,
        plan: plan_rules.Plan,
        ledger: Mapping[str, str],
        member_of: Any,
        decisions: mapping_rules.Decisions,
        backing: _Backing,
        matches: Mapping[str, hours_match.HoursEntry],
        written_before: Collection[str],
    ) -> int:
        """List the seats officers must settle, and keep the ones other time
        backs so undoing that time opens them again. An event sign-up shift
        hours back is kept for the same reason; a shift's own hours are on the
        shift itself. Returns how many are open.

        A seat is listed only while what the roster wrote for it is still
        there. One whose member already has attendance on that shift, or was
        checked in at the event by an earlier commit or an officer, is not
        missing anything.
        """
        tz = ZoneInfo(record.timezone)
        org_id = record.organization_id
        wanted = [*backing.to_review]
        for planned in plan.events:
            if planned.kind == mapping_rules.EVENT and decisions.signups_are_attendance:
                continue
            # Shift hours already show this member was there, whatever becomes
            # of the other time that backs a second seat of theirs.
            shown = {
                str(member_of(seat))
                for seat in planned.seats
                if plan_rules.seat_ledger_id(seat.seat) in matches
            }
            for seat in planned.seats:
                key = plan_rules.seat_ledger_id(seat.seat)
                if key in backing.other_time and str(member_of(seat)) not in shown:
                    wanted.append((planned, seat, str(member_of(seat))))
                elif key in matches and planned.kind == mapping_rules.EVENT:
                    wanted.append((planned, seat, str(member_of(seat))))
        written = [
            ledger.get(plan_rules.seat_ledger_id(seat.seat)) for _, seat, _ in wanted
        ]
        written_ids = sorted({w for w in written if w})
        event_ids = sorted(
            {
                ledger[key]
                for p, _, _ in wanted
                if (key := plan_rules.ledger_id(plan_rules.EVENT_PREFIX, p.event.key))
                in ledger
            }
        )
        seats_there: set[str] = set()
        attended: set[str] = set()
        rsvps_there: Dict[str, bool] = {}
        events_there: set[str] = set()
        # Events before their answers, as an officer correcting one locks them.
        for start in range(0, len(event_ids), _LOOKUP_CHUNK):
            events = await self.db.execute(
                self.signups.current(
                    select(Event.id).where(
                        Event.organization_id == org_id,
                        Event.id.in_(event_ids[start : start + _LOOKUP_CHUNK]),
                    )
                )
            )
            events_there.update(str(e) for e in events.scalars().all())
        for start in range(0, len(written_ids), _LOOKUP_CHUNK):
            chunk = written_ids[start : start + _LOOKUP_CHUNK]
            found = await self.db.execute(
                self.signups.current(
                    select(ShiftAssignment.id, ShiftAttendance.id)
                    .outerjoin(
                        ShiftAttendance,
                        (ShiftAttendance.shift_id == ShiftAssignment.shift_id)
                        & (ShiftAttendance.user_id == ShiftAssignment.user_id)
                        & and_(*recorded_shift_time()),
                    )
                    .where(
                        ShiftAssignment.organization_id == org_id,
                        ShiftAssignment.id.in_(chunk),
                    )
                )
            )
            for seat_id, attendance_id in found.all():
                seats_there.add(str(seat_id))
                if attendance_id is not None:
                    attended.add(str(seat_id))
            answers = await self.db.execute(
                self.signups.current(
                    select(EventRSVP.id, EventRSVP.checked_in).where(
                        EventRSVP.organization_id == org_id, EventRSVP.id.in_(chunk)
                    )
                )
            )
            rsvps_there.update({str(rid): bool(here) for rid, here in answers.all()})

        answers_now = {
            **{key: self._as_time_entry(entry, tz) for key, entry in matches.items()},
            **backing.other_time,
        }
        flagged: List[FlaggedSeat] = []
        for (planned, seat, user_id), record_id in zip(wanted, written):
            if record_id is None or planned.event.day is None:
                continue
            key = plan_rules.seat_ledger_id(seat.seat)
            is_shift = planned.kind == mapping_rules.SHIFT
            event_id: Optional[str] = None
            if is_shift:
                if record_id not in seats_there or record_id in attended:
                    continue
            else:
                event_id = ledger.get(
                    plan_rules.ledger_id(plan_rules.EVENT_PREFIX, planned.event.key)
                )
                if event_id not in events_there:
                    continue
                if seat.attendance:
                    if record_id not in rsvps_there:
                        continue
                    # A check-in from before this commit came from the sheet
                    # itself or an officer. No recorded time is behind it, so
                    # none may take it away.
                    if rsvps_there[record_id] and (
                        key in written_before or key not in answers_now
                    ):
                        continue
                elif record_id not in seats_there:
                    continue
            began, ended = self._span(planned.event, tz)
            flagged.append(
                FlaggedSeat(
                    signup=signup_match.OpenSignup(
                        key=key,
                        user_id=user_id,
                        kind=(
                            SignupReviewKind.SHIFT
                            if is_shift
                            else SignupReviewKind.EVENT
                        ),
                        start=began,
                        end=ended,
                        day=planned.event.day,
                        has_times=planned.event.start is not None,
                        event_id=event_id,
                    ),
                    activity=html.unescape(planned.event.activity),
                    title=seat.seat.title,
                    shift_assignment_id=(
                        record_id if is_shift or not seat.attendance else None
                    ),
                    event_id=event_id,
                    event_rsvp_id=(
                        record_id if not is_shift and seat.attendance else None
                    ),
                    checked_in=rsvps_there.get(record_id, False),
                )
            )
        return await self.signups.flag(record, flagged, answers_now, self._answers)

    @staticmethod
    def _as_time_entry(
        entry: hours_match.HoursEntry, tz: ZoneInfo
    ) -> signup_match.TimeEntry:
        return signup_match.TimeEntry(
            kind=ImportedRecordKind.SHIFT_ATTENDANCE,
            record_id=entry.attendance_id,
            user_id=entry.user_id,
            day=entry.start.astimezone(tz).date(),
            start=entry.start,
            end=entry.end,
            unplaced=entry.unplaced,
        )

    async def _department_seats(self, organization_id: str) -> List[str]:
        units = await self.imports.shift_imports._own_units(organization_id)
        return sorted({seat for unit in units for seat in unit.seats})

    @staticmethod
    def _reseat(
        assignment: ShiftAssignment,
        value: str,
        reseated: Dict[str, Dict[str, Optional[str]]],
        counts: Dict[str, int],
    ) -> None:
        """Put an existing seat in the roster's position, remembering the one
        it had so an undo can put that back."""
        current = getattr(assignment.position, "value", assignment.position)
        if current == value:
            counts["already_on_shift"] += 1
            return
        entry = reseated.setdefault(str(assignment.id), {"from": current})
        entry["to"] = value
        assignment.position = value
        counts["seats_updated"] += 1

    async def _place_on_hours(
        self,
        record: HistoricalImport,
        entry: hours_match.HoursEntry,
        user_id: str,
        value: Optional[str],
        ledger: Dict[str, str],
        ledger_key: str,
        committed_by: str,
        now: datetime,
        note: str,
        held_by_shift: Dict[str, Dict[str, ShiftAssignment]],
        reseated: Dict[str, Dict[str, Optional[str]]],
        counts: Dict[str, int],
    ) -> None:
        """Seat the member on the shift their hours were credited to. With no
        ``value`` the pairing is only counted: the sign-up named no crew
        seat."""
        counts["seats_matched_to_hours"] += 1
        if value is None:
            counts["matched_role_not_a_seat"] += 1
            return
        held = held_by_shift.get(entry.shift_id)
        if held is None:
            held = await self._assignments(entry.shift_id)
            held_by_shift[entry.shift_id] = held
        assignment = held.get(user_id)
        if assignment is None:
            assignment = ShiftAssignment(
                id=generate_uuid(),
                organization_id=record.organization_id,
                shift_id=entry.shift_id,
                user_id=user_id,
                position=value,
                assignment_status=AssignmentStatus.CONFIRMED,
                assigned_by=str(committed_by),
                confirmed_at=now,
                notes=note,
            )
            self.db.add(assignment)
            held[user_id] = assignment
            counts["seats_added"] += 1
        else:
            self._reseat(assignment, value, reseated, counts)
        self._enter(
            record,
            ledger,
            ledger_key,
            ImportedRecordKind.SHIFT_ASSIGNMENT,
            assignment.id,
        )

    async def commit(
        self, organization_id: str, import_id: str, committed_by: str
    ) -> Dict[str, int]:
        """Write the roster. Safe to run again: anything in the ledger is
        found, not written twice."""
        record = await self.imports.get(organization_id, import_id, for_update=True)
        plan, decisions, _ = await self._plan(record)
        if not plan.events:
            raise HistoricalImportNotReady(
                "Nothing to write yet: decide which activities are shifts or "
                "events and what their seat titles mean."
            )
        resolutions = await self._resolve_members(record, plan)
        unresolved = [r for r in resolutions.values() if r.ref is None]
        if unresolved:
            raise HistoricalImportNotReady(
                f"{counted(len(unresolved), 'member in the roster still needs', 'members in the roster still need')} a decision."
            )

        org_id = record.organization_id
        tz = ZoneInfo(record.timezone)
        now = datetime.now(timezone.utc)
        note = f"Imported from {record.source_filename} ({record.source_system})"
        counts: Dict[str, int] = defaultdict(int)
        _, user_by_key = await self.imports._settle_members(
            record, list(resolutions.values()), now, counts
        )
        members = {
            m.id for m in await self.imports.shift_imports.member_directory(org_id)
        }

        source_ids: List[str] = []
        for planned in plan.events:
            key = planned.event.key
            source_ids += [
                plan_rules.ledger_id(plan_rules.EVENT_PREFIX, key),
                plan_rules.ledger_id(plan_rules.SHIFT_PREFIX, key),
                plan_rules.ledger_id(plan_rules.SHEET_PREFIX, key),
            ]
            source_ids += [plan_rules.seat_ledger_id(s.seat) for s in planned.seats]
        ledger = await self._ledger(record, source_ids)
        written_before = frozenset(ledger)

        units = await self.staffing.unit_names(org_id)
        shift_days = sorted(
            {
                p.event.day
                for p in plan.events
                if p.kind == mapping_rules.SHIFT and p.event.day is not None
            }
        )
        existing_shifts = await self._shifts_by_day(org_id, shift_days)

        def member_of(seat: plan_rules.PlannedSeat) -> Optional[str]:
            if seat.assigned_user_id:
                return seat.assigned_user_id
            identity = shift_engine.identity_from_values(seat.seat.member)
            return user_by_key.get(identity.key)

        await self.signups.lock_matching(org_id)
        self._answers = set()
        self._gatherings = await events_the_hours_made(
            self.db, org_id, record.source_system, tz
        )
        pairing, _, backing = await self._pair_with_hours(record, plan, member_of)
        confirmed = None if decisions.signups_are_attendance else backing.people
        department_seats = await self._department_seats(org_id)
        kept_off = await self._kept_off_upcoming(
            org_id, plan, member_of, existing_shifts, ledger
        )
        held_by_shift: Dict[str, Dict[str, ShiftAssignment]] = {}
        # Positions changed on seats that were already there, kept across a
        # second commit so the first position recorded is the one restored.
        previous = (record.results or {}).get("staffing") or {}
        reseated: Dict[str, Dict[str, Optional[str]]] = copy.deepcopy(
            previous.get("reseated") or {}
        )
        # Who was kept off which roster shift for clearance or leave. A later
        # commit keeps them off too: an officer may have filled the seat
        # since, and once the shift is over the member was still never on it.
        left_open = self._seats_left_open(record)

        for index, planned in enumerate(plan.events):
            start, end = self._span(planned.event, tz)
            if planned.kind == mapping_rules.SHIFT:
                await self._write_shift(
                    record,
                    planned,
                    start,
                    end,
                    units,
                    existing_shifts,
                    ledger,
                    member_of,
                    members,
                    committed_by,
                    now,
                    note,
                    counts,
                    pairing.matched,
                    held_by_shift,
                    reseated,
                    kept_off,
                    left_open,
                )
            else:
                await self._write_event(
                    record,
                    planned,
                    start,
                    end,
                    ledger,
                    member_of,
                    members,
                    committed_by,
                    now,
                    note,
                    counts,
                    pairing.matched,
                    department_seats,
                    held_by_shift,
                    reseated,
                    confirmed,
                )
            if index % _FLUSH_EVERY == _FLUSH_EVERY - 1:
                await self.imports._flush_ledgered()
        await self.imports._flush_ledgered()

        counts["signups_to_review"] = await self._flag_unbacked(
            record,
            plan,
            ledger,
            member_of,
            decisions,
            backing,
            pairing.matched,
            written_before,
        )
        # Hours a listed sign-up holds are found there, and are free again once
        # it lets them go.
        listed = await self.signups.held(org_id)
        paired = {
            e.attendance_id: key
            for key, e in pairing.matched.items()
            if (ImportedRecordKind.SHIFT_ATTENDANCE.value, e.attendance_id)
            not in listed
        }
        counts["signups_backed_by_other_time"] = len(backing.other_time)
        counts["signups_without_hours"] = len(pairing.unmatched_signups)
        counts["hours_without_signup"] = len(pairing.unmatched_hours)
        results = copy.deepcopy(record.results or {})
        results["staffing"] = {
            **dict(counts),
            "reseated": reseated,
            _LEFT_OPEN: sorted(left_open),
            PAIRED_HOURS: paired,
            "committed_at": now.isoformat(),
            "committed_by": str(committed_by),
        }
        record.results = results
        await self.db.commit()
        logger.info(
            "Historical import {} wrote the staffing roster for org {}",
            record.id,
            org_id,
        )
        return dict(counts)

    async def _write_shift(
        self,
        record: HistoricalImport,
        planned: plan_rules.PlannedEvent,
        start: datetime,
        end: datetime,
        units: Sequence[Tuple[str, str]],
        existing_shifts: Dict[Tuple[date, str], List[Shift]],
        ledger: Dict[str, str],
        member_of: Any,
        members: set,
        committed_by: str,
        now: datetime,
        note: str,
        counts: Dict[str, int],
        matches: Mapping[str, hours_match.HoursEntry],
        held_by_shift: Dict[str, Dict[str, ShiftAssignment]],
        reseated: Dict[str, Dict[str, Optional[str]]],
        kept_off: set[Tuple[str, date]],
        left_open: set[str],
    ) -> None:
        event = planned.event
        org_id = record.organization_id
        shift_key = plan_rules.ledger_id(plan_rules.SHIFT_PREFIX, event.key)
        paired = {
            key: matches[key]
            for key in (plan_rules.seat_ledger_id(s.seat) for s in planned.seats)
            if key in matches
        }
        # Seats with nowhere to go but a roster shift: no hours entry of
        # their own. When every seat paired, no roster shift is needed.
        unpaired = [
            s
            for s in planned.seats
            if plan_rules.seat_ledger_id(s.seat) not in paired
            and plan_rules.seat_ledger_id(s.seat) not in ledger
        ]
        shift: Optional[Shift] = None
        if shift_key in ledger:
            shift = await self.db.get(Shift, ledger[shift_key])
            if shift is None or shift.organization_id != org_id:
                # Deleted since the last commit: left deleted. A seat paired
                # with hours goes on the shift those are on, so it is still
                # written below.
                shift = None
                counts["shifts_deleted_since"] += 1
        else:
            unit_ids = plan_rules.unit_ids_of(event.activity, units)
            apparatus_id = unit_ids[0] if unit_ids else None
            candidates = (
                [
                    found
                    for unit_id in unit_ids
                    for found in existing_shifts.get((event.day, unit_id), [])
                ]
                if event.day
                else []
            )
            if candidates:
                # The hours import's shift for this date and unit; of several,
                # the one starting nearest the roster's start.
                shift = min(
                    candidates,
                    key=lambda s: abs((_aware(s.start_time) - start).total_seconds()),
                )
                counts["shifts_filled"] += 1
                if len(candidates) > 1:
                    counts["shifts_matched_nearest"] += 1
            elif paired and unpaired:
                # No shift for this date and unit, but the crew's hours were
                # credited to one: the seats with no hours of their own join
                # the shift most of the crew worked.
                tally = Counter(e.shift_id for e in paired.values())
                best = min(tally, key=lambda sid: (-tally[sid], sid))
                shift = await self.db.get(Shift, best)
                counts["shifts_filled_by_hours"] += 1
            elif not unpaired:
                shift = None
            else:
                shift = Shift(
                    id=generate_uuid(),
                    organization_id=org_id,
                    shift_date=event.day,
                    start_time=start,
                    end_time=end,
                    apparatus_id=apparatus_id,
                    status=ShiftStatus.SCHEDULED,
                    duty_type=(
                        shift_engine.DUTY_ON_CALL
                        if plan_rules.is_on_call(event.activity)
                        else shift_engine.DUTY_IN_STATION
                    ),
                    notes=f"{html.unescape(event.activity)}. {note}",
                    positions=[
                        {"position": s.value, "required": s.seat.required}
                        for s in planned.seats
                    ],
                    is_finalized=not planned.upcoming,
                    finalized_at=None if planned.upcoming else now,
                    finalized_by=None if planned.upcoming else str(committed_by),
                    created_by=str(committed_by),
                )
                self.db.add(shift)
                await self.db.flush()
                counts["shifts_created"] += 1
            if shift is not None:
                self._enter(
                    record, ledger, shift_key, ImportedRecordKind.SHIFT, shift.id
                )

        for seat in planned.seats:
            seat_key = plan_rules.seat_ledger_id(seat.seat)
            if seat_key in ledger:
                counts["already_imported"] += 1
                continue
            user_id = member_of(seat)
            if not user_id or user_id not in members:
                counts["member_missing"] += 1
                continue
            kept_key = _open_seat_key(planned, user_id)
            if kept_key in left_open or (
                planned.upcoming and (user_id, event.day) in kept_off
            ):
                left_open.add(kept_key)
                counts["seats_left_open_not_cleared"] += 1
                continue
            entry = paired.get(seat_key)
            if entry is not None:
                # Seated where the hours were credited, beside the calls.
                await self._place_on_hours(
                    record,
                    entry,
                    user_id,
                    seat.value,
                    ledger,
                    seat_key,
                    committed_by,
                    now,
                    note,
                    held_by_shift,
                    reseated,
                    counts,
                )
                continue
            if shift is None:
                # The deleted shift counted above was this seat's only place.
                continue
            held = held_by_shift.get(str(shift.id))
            if held is None:
                held = await self._assignments(shift.id)
                held_by_shift[str(shift.id)] = held
            assignment = held.get(user_id)
            if assignment is not None:
                # On the shift already (the hours import put them there):
                # re-seated in the seat the roster names.
                self._reseat(assignment, seat.value, reseated, counts)
            else:
                assignment = ShiftAssignment(
                    id=generate_uuid(),
                    organization_id=org_id,
                    shift_id=shift.id,
                    user_id=user_id,
                    position=seat.value,
                    assignment_status=(
                        AssignmentStatus.ASSIGNED
                        if planned.upcoming
                        else AssignmentStatus.CONFIRMED
                    ),
                    assigned_by=str(committed_by),
                    confirmed_at=None if planned.upcoming else now,
                    notes=note,
                )
                self.db.add(assignment)
                held[user_id] = assignment
                counts["seats_added"] += 1
            self._enter(
                record,
                ledger,
                seat_key,
                ImportedRecordKind.SHIFT_ASSIGNMENT,
                assignment.id,
            )

    async def _write_event(
        self,
        record: HistoricalImport,
        planned: plan_rules.PlannedEvent,
        start: datetime,
        end: datetime,
        ledger: Dict[str, str],
        member_of: Any,
        members: set,
        committed_by: str,
        now: datetime,
        note: str,
        counts: Dict[str, int],
        matches: Mapping[str, hours_match.HoursEntry],
        department_seats: Sequence[str],
        held_by_shift: Dict[str, Dict[str, ShiftAssignment]],
        reseated: Dict[str, Dict[str, Optional[str]]],
        confirmed: Optional[set[Tuple[str, str]]],
    ) -> None:
        event = planned.event
        org_id = record.organization_id
        event_key = plan_rules.ledger_id(plan_rules.EVENT_PREFIX, event.key)
        calendar: Optional[Event] = None
        if event_key in ledger:
            # An event restricted since is not found by an importer outside its
            # audience, who may not add anybody to it.
            calendar = await self.db.get(Event, ledger[event_key])
            if calendar is None or calendar.organization_id != org_id:
                # Left deleted, with its check-ins and outreach sheet. The
                # hours its members logged are on duty shifts of their own,
                # and are still paired below.
                calendar = None
                counts["events_deleted_since"] += 1
        else:
            title = html.unescape(event.activity).strip() or "Imported event"
            gathering = gathering_type(title)
            # Taken, not only read: a second activity that day is another event.
            held = (
                self._gatherings.get(gathering, {}).pop(event.day, None)
                if gathering and event.day
                else None
            )
            calendar = await self.db.get(Event, held) if held else None
            if calendar is not None:
                counts["events_already_on_calendar"] += 1
                self._enter(
                    record, ledger, event_key, ImportedRecordKind.EVENT, calendar.id
                )
            else:
                location = html.unescape(event.location).strip()
                calendar = Event(
                    id=generate_uuid(),
                    organization_id=org_id,
                    title=title[:_TITLE_MAX],
                    description=note,
                    event_type=gathering or EventType.OTHER,
                    location=location[:_LOCATION_MAX] or None,
                    start_datetime=start,
                    end_datetime=end,
                    requires_rsvp=False,
                    send_reminders=False,
                    created_by=str(committed_by),
                    # One time for both: a later close is then an officer's.
                    created_at=now,
                    attendance_finalized_at=None if planned.upcoming else now,
                    attendance_finalized_by=(
                        None if planned.upcoming else str(committed_by)
                    ),
                )
                self.db.add(calendar)
                await self.db.flush()
                counts["events_created"] += 1
                if planned.upcoming:
                    counts["upcoming_events_created"] += 1
                self._enter(
                    record, ledger, event_key, ImportedRecordKind.EVENT, calendar.id
                )

        attendance = [s for s in planned.seats if s.attendance]
        roles = [s for s in planned.seats if not s.attendance]
        if calendar is not None and attendance:
            await self._check_in(
                record,
                calendar,
                attendance,
                start,
                ledger,
                member_of,
                members,
                planned.upcoming,
                now,
                counts,
                (
                    None
                    if confirmed is None
                    else {user for key, user in confirmed if key == event.key}
                ),
            )
        if calendar is not None and roles:
            await self._sheet(
                record,
                planned,
                calendar.title,
                roles,
                start,
                end,
                ledger,
                member_of,
                members,
                committed_by,
                now,
                note,
                counts,
            )

        # The hours the members recorded for this event sit on a duty shift
        # of their own. A seat whose title is a crew seat takes that position
        # there; a role that is not a seat (an educator, a tour guide) pairs
        # without changing it.
        for seat in planned.seats:
            entry = matches.get(plan_rules.seat_ledger_id(seat.seat))
            if entry is None:
                continue
            hours_key = plan_rules.hours_seat_ledger_id(seat.seat)
            if hours_key in ledger:
                continue
            user_id = member_of(seat)
            if not user_id or user_id not in members:
                continue
            if seat.attendance:
                # Checked in, not seated: paired, and nothing to write.
                counts["seats_matched_to_hours"] += 1
                continue
            value = hours_match.crew_seat_for(seat.seat.title, department_seats)
            await self._place_on_hours(
                record,
                entry,
                user_id,
                value,
                ledger,
                hours_key,
                committed_by,
                now,
                note,
                held_by_shift,
                reseated,
                counts,
            )

    async def _check_in(
        self,
        record: HistoricalImport,
        calendar: Event,
        seats: Sequence[plan_rules.PlannedSeat],
        start: datetime,
        ledger: Dict[str, str],
        member_of: Any,
        members: set,
        upcoming: bool,
        now: datetime,
        counts: Dict[str, int],
        confirmed: Optional[set[str]],
    ) -> None:
        """Write the event's attendance seats. ``confirmed`` is the members
        recorded time backs, who alone are checked in; None checks everyone
        in, for a sheet that is itself the attendance record."""
        rows = await self.db.execute(
            select(EventRSVP).where(EventRSVP.event_id == calendar.id)
        )
        existing = {str(r.user_id): r for r in rows.scalars().all()}
        for seat in seats:
            seat_key = plan_rules.seat_ledger_id(seat.seat)
            if seat_key in ledger:
                counts["already_imported"] += 1
                continue
            user_id = member_of(seat)
            if not user_id or user_id not in members:
                counts["member_missing"] += 1
                continue
            rsvp = existing.get(user_id)
            present = not upcoming and (confirmed is None or user_id in confirmed)
            if rsvp is None:
                rsvp = EventRSVP(
                    id=generate_uuid(),
                    organization_id=record.organization_id,
                    event_id=calendar.id,
                    user_id=user_id,
                    status=RSVPStatus.GOING,
                    responded_at=now,
                    checked_in=present,
                    checked_in_at=start if present else None,
                )
                self.db.add(rsvp)
                self._answers.add(rsvp.id)
                existing[user_id] = rsvp
                if upcoming:
                    counts["rsvps"] += 1
                else:
                    counts["check_ins" if present else "unconfirmed_signups"] += 1
            else:
                counts["already_checked_in"] += 1
            self._enter(
                record, ledger, seat_key, ImportedRecordKind.EVENT_RSVP, rsvp.id
            )

    async def _sheet(
        self,
        record: HistoricalImport,
        planned: plan_rules.PlannedEvent,
        title: str,
        seats: Sequence[plan_rules.PlannedSeat],
        start: datetime,
        end: datetime,
        ledger: Dict[str, str],
        member_of: Any,
        members: set,
        committed_by: str,
        now: datetime,
        note: str,
        counts: Dict[str, int],
    ) -> None:
        org_id = record.organization_id
        sheet_key = plan_rules.ledger_id(plan_rules.SHEET_PREFIX, planned.event.key)
        sheet: Optional[Shift] = None
        if sheet_key in ledger:
            sheet = await self.db.get(Shift, ledger[sheet_key])
            if sheet is None or sheet.organization_id != org_id:
                counts["sheets_deleted_since"] += 1
                return
        else:
            sheet = Shift(
                id=generate_uuid(),
                organization_id=org_id,
                shift_date=planned.event.day,
                start_time=start,
                end_time=end,
                status=ShiftStatus.SCHEDULED,
                is_outreach=True,
                notes=f"{title}. {note}",
                is_finalized=not planned.upcoming,
                finalized_at=None if planned.upcoming else now,
                finalized_by=None if planned.upcoming else str(committed_by),
                created_by=str(committed_by),
            )
            self.db.add(sheet)
            await self.db.flush()
            counts["sheets_created"] += 1
            self._enter(record, ledger, sheet_key, ImportedRecordKind.SHIFT, sheet.id)

        held = await self._assignments(sheet.id)
        for seat in seats:
            seat_key = plan_rules.seat_ledger_id(seat.seat)
            if seat_key in ledger:
                counts["already_imported"] += 1
                continue
            user_id = member_of(seat)
            if not user_id or user_id not in members:
                counts["member_missing"] += 1
                continue
            assignment = held.get(user_id)
            if assignment is None:
                assignment = ShiftAssignment(
                    id=generate_uuid(),
                    organization_id=org_id,
                    shift_id=sheet.id,
                    user_id=user_id,
                    position=_OUTREACH_SEAT,
                    outreach_role=seat.value,
                    assignment_status=(
                        AssignmentStatus.ASSIGNED
                        if planned.upcoming
                        else AssignmentStatus.CONFIRMED
                    ),
                    assigned_by=str(committed_by),
                    confirmed_at=None if planned.upcoming else now,
                    notes=note,
                )
                self.db.add(assignment)
                held[user_id] = assignment
                counts["outreach_seats"] += 1
            else:
                # One sheet seat per member: a second role for the same person
                # at one event keeps the first.
                counts["already_on_sheet"] += 1
            self._enter(
                record,
                ledger,
                seat_key,
                ImportedRecordKind.SHIFT_ASSIGNMENT,
                assignment.id,
            )


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
