"""
Confirming the attendance of meetings held before The Logbook.

Voting eligibility can depend on meetings attended, and a new installation has
none on record. The historical import makes past meetings from another system's
export, and a secretary can enter one from its minutes; either way the meeting
waits as ``pending`` and counts for nothing until the secretary has compared it
with the department's own records (owner decisions, 2026-12-28).

- **confirm** writes the whole roll at once -- present, excused with a reason,
  everyone else absent -- and locks it.
- **reopen** unlocks a confirmed meeting, with a reason. It stops counting until
  it is confirmed again.
- **dismiss** keeps the record but says it was not a meeting; **restore** undoes
  that. Nothing is deleted, so a wrong click costs nothing, and a later run of
  the import still finds the date taken.

A confirmed meeting is judged exactly as one held live:
``models.meeting.attendance_counts`` is the only place that reads the state.
"""

from dataclasses import dataclass
from datetime import date, datetime, timezone
from types import SimpleNamespace
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple
from uuid import UUID

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid
from app.models.meeting import (
    AttendanceRecordedVia,
    AttendanceReview,
    Meeting,
    MeetingAttendee,
    MeetingStatus,
    MeetingType,
)
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User
from app.services.attendance_waiver_service import MEETING_SPEC
from app.services.member_service_history_service import MemberServiceHistoryService
from app.services.membership_tier_service import current_stint_start
from app.utils.held_positions import holds_any_position
from app.utils.minutes_names import NamedMember, match_names
from app.utils.org_timezone import resolve_org_today
from app.utils.separation_of_duties import is_own_grant

NOT_FOUND = "Past meeting not found"


class PastMeetingNotFound(LookupError):
    """No past meeting of that id in the caller's department."""


@dataclass(frozen=True)
class ConfirmOutcome:
    """What a confirmation wrote, for the audit trail."""

    present: int
    excused: int
    absent: int
    changed: int
    own_attendance: str


def may_excuse_self(user: User) -> bool:
    """The office that approves meeting excusals may excuse itself; nobody
    else may (owner decision, 2026-12-26)."""
    return holds_any_position(user, MEETING_SPEC.self_excusing_slugs)


def _type_label(meeting_type: MeetingType) -> str:
    return f"{meeting_type.value.replace('_', ' ').title()} Meeting"


class PastMeetingService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------------------------------------------
    # Reads
    # ------------------------------------------------------------------

    async def pending_count(self, organization_id: UUID | str) -> int:
        return (await self.counts(organization_id))[AttendanceReview.PENDING]

    async def counts(self, organization_id: UUID | str) -> Dict[str, int]:
        rows = await self.db.execute(
            select(Meeting.attendance_review, func.count(Meeting.id))
            .where(
                Meeting.organization_id == str(organization_id),
                Meeting.attendance_review.isnot(None),
            )
            .group_by(Meeting.attendance_review)
        )
        found = {str(state): int(count) for state, count in rows.all()}
        return {
            state: found.get(state, 0)
            for state in (
                AttendanceReview.PENDING,
                AttendanceReview.CONFIRMED,
                AttendanceReview.DISMISSED,
            )
        }

    async def list_meetings(
        self,
        organization_id: UUID | str,
        state: str,
        *,
        offset: int = 0,
        limit: int = 100,
    ) -> Dict[str, Any]:
        org_id = str(organization_id)
        counts = await self.counts(org_id)
        result = await self.db.execute(
            select(Meeting)
            .where(
                Meeting.organization_id == org_id, Meeting.attendance_review == state
            )
            .order_by(Meeting.meeting_date.desc(), Meeting.id.desc())
            .offset(offset)
            .limit(limit)
        )
        meetings = list(result.scalars().all())
        return {
            "meetings": await self._summaries(org_id, meetings),
            "total": counts.get(state, 0),
            "counts": counts,
        }

    async def _summaries(
        self, org_id: str, meetings: Sequence[Meeting]
    ) -> List[Dict[str, Any]]:
        if not meetings:
            return []
        rows = await self.db.execute(
            select(
                MeetingAttendee.meeting_id,
                func.sum(case((MeetingAttendee.present.is_(True), 1), else_=0)),
                func.count(MeetingAttendee.id),
                func.sum(
                    case(
                        (
                            MeetingAttendee.recorded_via
                            == AttendanceRecordedVia.HISTORICAL_IMPORT,
                            1,
                        ),
                        else_=0,
                    )
                ),
            )
            .where(
                MeetingAttendee.organization_id == org_id,
                MeetingAttendee.meeting_id.in_([str(m.id) for m in meetings]),
            )
            .group_by(MeetingAttendee.meeting_id)
        )
        tallies = {
            str(meeting_id): (int(present or 0), int(total), int(imported or 0))
            for meeting_id, present, total, imported in rows.all()
        }
        confirmer_ids = {
            str(m.attendance_confirmed_by)
            for m in meetings
            if m.attendance_confirmed_by
        }
        names: Dict[str, str] = {}
        if confirmer_ids:
            people = await self.db.execute(
                select(User).where(
                    User.organization_id == org_id, User.id.in_(confirmer_ids)
                )
            )
            names = {str(u.id): u.display_name for u in people.scalars().all()}
        summaries = []
        for m in meetings:
            present, total, imported = tallies.get(str(m.id), (0, 0, 0))
            confirmed = m.attendance_review == AttendanceReview.CONFIRMED
            summaries.append(
                {
                    "id": str(m.id),
                    "title": m.title,
                    "meeting_type": MeetingType(m.meeting_type).value,
                    "meeting_date": m.meeting_date,
                    "state": m.attendance_review,
                    "present": present,
                    "recorded": total,
                    "imported": imported > 0,
                    "confirmed_by_name": (
                        names.get(str(m.attendance_confirmed_by)) if confirmed else None
                    ),
                    "confirmed_at": m.attendance_confirmed_at if confirmed else None,
                }
            )
        return summaries

    async def _get(
        self, meeting_id: UUID | str, org_id: str, *, lock: bool = False
    ) -> Meeting:
        query = select(Meeting).where(
            Meeting.id == str(meeting_id),
            Meeting.organization_id == org_id,
            Meeting.attendance_review.isnot(None),
        )
        if lock:
            # The state decides what may be written, so it is read under the
            # row's lock: two secretaries confirming at once are one after the
            # other, and the second is refused (pitfall #27).
            query = query.with_for_update().execution_options(populate_existing=True)
        meeting = (await self.db.execute(query)).scalar_one_or_none()
        if meeting is None:
            raise PastMeetingNotFound(NOT_FOUND)
        return meeting

    async def _records(
        self, org_id: str, meeting_id: str, *, lock: bool = False
    ) -> Dict[str, MeetingAttendee]:
        query = select(MeetingAttendee).where(
            MeetingAttendee.organization_id == org_id,
            MeetingAttendee.meeting_id == meeting_id,
        )
        if lock:
            query = query.with_for_update().execution_options(populate_existing=True)
        result = await self.db.execute(query)
        return {str(r.user_id): r for r in result.scalars().all()}

    async def _roll(
        self, org_id: str, meeting: Meeting, recorded: Sequence[str]
    ) -> List[Tuple[User, bool]]:
        """Who can be on the meeting's roll, and whether each joined after it.

        Every current member, and anyone already recorded on the meeting who
        has since left. A current member who joined later is included: a wrong
        join date is a likelier explanation for finding them in the minutes
        than a mistake in the minutes.
        """
        result = await self.db.execute(
            select(User)
            .where(
                User.organization_id == org_id,
                User.deleted_at.is_(None),
                (
                    User.status.in_(ACTIVE_ACCOUNT_STATUSES)
                    | User.id.in_(list(recorded) or [""])
                ),
            )
            .order_by(User.last_name, User.first_name, User.id)
        )
        members = list(result.scalars().all())
        periods = await MemberServiceHistoryService(self.db).periods_by_user(
            org_id, [str(m.id) for m in members]
        )
        roll = []
        for member in members:
            joined = current_stint_start(
                SimpleNamespace(hire_date=member.hire_date),
                periods.get(str(member.id), []),
            )
            roll.append((member, joined is not None and joined > meeting.meeting_date))
        return roll

    async def detail(self, meeting_id: UUID | str, reader: User) -> Dict[str, Any]:
        org_id = str(reader.organization_id)
        meeting = await self._get(meeting_id, org_id)
        records = await self._records(org_id, str(meeting.id))
        (summary,) = await self._summaries(org_id, [meeting])
        members = []
        for member, joined_after in await self._roll(org_id, meeting, list(records)):
            record = records.get(str(member.id))
            present = bool(record and record.present)
            # Present wins over a waiver, as the voting tally reads it.
            reason = (
                record.waiver_reason if record is not None and not present else None
            )
            members.append(
                {
                    "user_id": str(member.id),
                    "name": member.display_name,
                    "present": present,
                    "excused": reason is not None,
                    "excused_reason": reason,
                    "joined_after": joined_after,
                    # Said of a present member too: confirm() keeps the
                    # request's excusal if they are unticked.
                    "excused_by_request": bool(
                        record
                        and record.waiver_request_id
                        and record.waiver_reason is not None
                    ),
                }
            )
        return {
            **summary,
            "members": members,
            "may_excuse_self": may_excuse_self(reader),
            "approved": meeting.status == MeetingStatus.APPROVED,
        }

    async def match(
        self, meeting_id: UUID | str, organization_id: UUID | str, text: str
    ) -> List[Dict[str, Any]]:
        """The members a pasted roll names. Writes nothing."""
        org_id = str(organization_id)
        meeting = await self._get(meeting_id, org_id)
        records = await self._records(org_id, str(meeting.id))
        members = [m for m, _ in await self._roll(org_id, meeting, list(records))]
        people = {
            str(m.id): {"user_id": str(m.id), "name": m.display_name} for m in members
        }
        found = match_names(
            text,
            [
                NamedMember(
                    str(m.id),
                    m.first_name or "",
                    m.last_name or "",
                    m.preferred_name or "",
                    m.middle_name or "",
                )
                for m in members
            ],
        )
        return [
            {
                "text": name.text,
                "match": people[name.user_id] if name.user_id else None,
                "candidates": [people[i] for i in name.candidate_ids],
            }
            for name in found
        ]

    # ------------------------------------------------------------------
    # Writes
    # ------------------------------------------------------------------

    async def create(
        self,
        organization_id: UUID | str,
        created_by: UUID | str,
        meeting_date: date,
        meeting_type: MeetingType,
        title: Optional[str],
    ) -> Meeting:
        """A past meeting the import missed, waiting to be confirmed."""
        org_id = str(organization_id)
        if meeting_date > await resolve_org_today(self.db, org_id):
            raise ValueError("A past meeting cannot be dated in the future")
        # The department's row, as the import's commit locks it: the date
        # check and the insert must not interleave with another's, or every
        # member would be charged twice for one meeting (pitfall #27).
        await self.db.execute(
            select(Organization.id).where(Organization.id == org_id).with_for_update()
        )
        clash = (
            await self.db.execute(
                select(Meeting.id)
                .where(
                    Meeting.organization_id == org_id,
                    Meeting.meeting_type == meeting_type,
                    Meeting.meeting_date == meeting_date,
                )
                .limit(1)
                .with_for_update()
            )
        ).scalar_one_or_none()
        if clash is not None:
            raise ValueError(
                f"A {meeting_type.value.replace('_', ' ')} meeting on that date is "
                "already on record. Look for it in this list, including under Not "
                "meetings, or on the Minutes page."
            )
        meeting = Meeting(
            id=generate_uuid(),
            organization_id=org_id,
            title=title or _type_label(meeting_type),
            meeting_type=meeting_type,
            meeting_date=meeting_date,
            status=MeetingStatus.DRAFT,
            attendance_review=AttendanceReview.PENDING,
            created_by=str(created_by),
        )
        self.db.add(meeting)
        await self.db.commit()
        return meeting

    async def confirm(
        self,
        meeting_id: UUID | str,
        confirmer: User,
        present_ids: Set[str],
        excused: Dict[str, str],
    ) -> ConfirmOutcome:
        """Write the whole roll and lock it.

        A row that already says what the secretary confirmed keeps its source,
        so the member's record still shows it came from the import; a row that
        changes is recorded as the secretary's own entry.
        """
        org_id = str(confirmer.organization_id)
        confirmer_id = str(confirmer.id)
        meeting = await self._get(meeting_id, org_id, lock=True)
        if meeting.attendance_review != AttendanceReview.PENDING:
            raise ValueError(
                "This meeting's attendance is already confirmed"
                if meeting.attendance_review == AttendanceReview.CONFIRMED
                else "This was marked as not a meeting. Restore it first."
            )
        records = await self._records(org_id, str(meeting.id), lock=True)
        roll = await self._roll(org_id, meeting, list(records))
        known = {str(m.id) for m, _ in roll}
        if (present_ids | set(excused)) - known:
            raise ValueError("Someone on this list is not a member of the department")

        own = records.get(confirmer_id)
        if (
            any(is_own_grant(confirmer_id, uid) for uid in excused)
            and not may_excuse_self(confirmer)
            and (own is None or own.waiver_reason != excused[confirmer_id])
        ):
            raise ValueError(
                "You cannot excuse yourself from a meeting. Have another officer "
                "record it."
            )

        now = datetime.now(timezone.utc)
        changed = 0
        written = {"present": 0, "excused": 0, "absent": 0}
        own_attendance = "not recorded"
        for member, joined_after in roll:
            uid = str(member.id)
            record = records.get(uid)
            is_present = uid in present_ids
            reason = excused.get(uid)
            if record is not None and record.waiver_request_id and not is_present:
                # The department approved this excusal; it is withdrawn through
                # the request, not by leaving it off a list.
                reason = record.waiver_reason
            if record is None:
                if not is_present and reason is None and joined_after:
                    continue
                record = MeetingAttendee(
                    id=generate_uuid(),
                    organization_id=org_id,
                    meeting_id=str(meeting.id),
                    user_id=uid,
                    present=is_present,
                    excused=False,
                    recorded_by=confirmer_id,
                    recorded_via=AttendanceRecordedVia.MANUAL,
                )
                self.db.add(record)
                changed += 1
            elif (
                bool(record.present) != is_present or record.waiver_reason != reason
            ) and not (is_present and record.present):
                record.present = is_present
                record.recorded_by = confirmer_id
                record.recorded_via = AttendanceRecordedVia.MANUAL
                changed += 1
            if is_present:
                # A waiver on a meeting they attended counts for nothing; an
                # approved request's stays, since it is that request's record.
                if not record.waiver_request_id:
                    _set_waiver(record, None, confirmer_id, now)
                outcome = "present"
            else:
                _set_waiver(record, reason, confirmer_id, now)
                outcome = "excused" if reason else "absent"
            written[outcome] += 1
            if uid == confirmer_id:
                own_attendance = outcome

        meeting.attendance_review = AttendanceReview.CONFIRMED
        meeting.attendance_confirmed_by = confirmer_id
        meeting.attendance_confirmed_at = now
        await self.db.commit()
        return ConfirmOutcome(
            present=written["present"],
            excused=written["excused"],
            absent=written["absent"],
            changed=changed,
            own_attendance=own_attendance,
        )

    async def reopen(self, meeting_id: UUID | str, organization_id: UUID | str) -> None:
        meeting = await self._get(meeting_id, str(organization_id), lock=True)
        if meeting.attendance_review != AttendanceReview.CONFIRMED:
            raise ValueError("Only a confirmed meeting can be reopened")
        if meeting.status == MeetingStatus.APPROVED:
            raise ValueError(
                "This meeting is approved. Reopen it from the Minutes page, which "
                "reopens its attendance too."
            )
        meeting.attendance_review = AttendanceReview.PENDING
        await self.db.commit()

    async def set_dismissed(
        self, meeting_id: UUID | str, organization_id: UUID | str, dismissed: bool
    ) -> None:
        """Mark a pending meeting as not a meeting, or put it back."""
        meeting = await self._get(meeting_id, str(organization_id), lock=True)
        expected, new = (
            (AttendanceReview.PENDING, AttendanceReview.DISMISSED)
            if dismissed
            else (AttendanceReview.DISMISSED, AttendanceReview.PENDING)
        )
        if meeting.attendance_review != expected:
            raise ValueError(
                "Only a meeting waiting to be confirmed can be marked as not a meeting"
                if dismissed
                else "This meeting is already on the list"
            )
        # Only setting one aside: a meeting set aside and approved since has to
        # be able to come back, or its attendance could never be confirmed.
        if dismissed and meeting.status == MeetingStatus.APPROVED:
            raise ValueError("This meeting is approved, so it was a meeting")
        meeting.attendance_review = new
        await self.db.commit()


def _set_waiver(
    record: MeetingAttendee, reason: Optional[str], by: str, at: datetime
) -> None:
    """Make the row's waiver ``reason``, leaving an unchanged one's grantor."""
    record.excused = reason is not None
    if record.waiver_reason == reason:
        return
    record.waiver_reason = reason
    record.waiver_granted_by = by if reason is not None else None
    record.waiver_granted_at = at if reason is not None else None
