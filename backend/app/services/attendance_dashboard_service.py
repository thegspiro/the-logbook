"""
Attendance Dashboard Service

Provides a secretary/leadership view of member attendance status,
meeting attendance percentages, waivers, and voting eligibility.
"""

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.event_audience import INCLUDE_RESTRICTED, not_from_restricted_event
from app.models.meeting import (
    AttendanceRecordedVia,
    Meeting,
    MeetingAttendee,
    attendance_counts,
)
from app.models.user import (
    ACTIVE_ACCOUNT_STATUSES,
    MemberLeaveOfAbsence,
    Organization,
    User,
)
from app.services.election_defaults import _defaults_for_kind
from app.services.election_service import ElectionService
from app.services.member_service_history_service import MemberServiceHistoryService
from app.services.membership_tier_service import (
    MembershipTierService,
    attendance_window,
    tally_attendance,
)
from app.services.voter_rules import is_attendance_reason
from app.utils.org_scoping import assert_in_org
from app.utils.org_timezone import scheduling_timezone, today_in


class AttendanceDashboardService:
    """Generates attendance dashboard data for secretary/leadership."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_dashboard(
        self,
        organization_id: UUID | str,
        period_months: int = 12,
        meeting_type: Optional[str] = None,
    ) -> Dict:
        """
        Generate the secretary's attendance dashboard.

        Returns per-member:
        - attendance_pct, meetings_attended, meetings_waived, total_meetings
        - membership_tier, voting_eligible, voting_blocked_reason
        """
        org_id = str(organization_id)

        # Load org for tier config
        org_result = await self.db.execute(
            select(Organization).where(Organization.id == org_id)
        )
        org = org_result.scalar_one_or_none()
        tier_config = (org.settings or {}).get("membership_tiers", {}) if org else {}
        tiers = tier_config.get("tiers", [])

        # Load active members
        member_result = await self.db.execute(
            select(User)
            .where(User.organization_id == org_id)
            .where(User.status.in_(ACTIVE_ACCOUNT_STATUSES))
            .where(User.deleted_at.is_(None))
            .order_by(User.last_name, User.first_name)
        )
        members = list(member_result.scalars().all())

        # Each member is judged on their own window (see attendance_window);
        # this fetch spans the widest of them, the plain look-back, and is
        # narrowed per member below.
        today = today_in(scheduling_timezone(org))
        cutoff, _ = attendance_window(None, [], period_months, today)

        # Fetch actual meetings (need dates for leave-of-absence cross-reference)
        meeting_query = select(Meeting).where(
            Meeting.organization_id == org_id,
            Meeting.meeting_date >= cutoff,
            Meeting.meeting_date <= today,
            attendance_counts(),
            # The voting check leaves restricted meetings out, so the
            # dashboard beside it does too (owner decision, 2026-12-19).
            not_from_restricted_event(Meeting.event_id),
        )
        if meeting_type:
            meeting_query = meeting_query.where(Meeting.meeting_type == meeting_type)
        # Counts only, so the rest are read whoever opens the dashboard: the
        # figures must match the voting check.
        meeting_result = await self.db.execute(
            meeting_query.execution_options(**{INCLUDE_RESTRICTED: True})
        )
        meetings = list(meeting_result.scalars().all())
        total_meetings = len(meetings)
        meeting_id_dates = [(m.id, m.meeting_date) for m in meetings]

        # Get all attendance records for the period
        meeting_ids = [m.id for m in meetings]

        att_result = (
            await self.db.execute(
                select(MeetingAttendee)
                .where(
                    MeetingAttendee.meeting_id.in_(meeting_ids),
                    MeetingAttendee.organization_id == org_id,
                )
                .execution_options(**{INCLUDE_RESTRICTED: True})
            )
            if meeting_ids
            else None
        )
        all_attendance = list(att_result.scalars().all()) if att_result else []

        # Fetch active leaves of absence for all org members
        leave_result = await self.db.execute(
            select(MemberLeaveOfAbsence).where(
                MemberLeaveOfAbsence.organization_id == org_id,
                MemberLeaveOfAbsence.active.is_(True),
            )
        )
        all_leaves = list(leave_result.scalars().all())
        leaves_by_user: Dict[str, List] = {}
        for leave in all_leaves:
            uid = str(leave.user_id)
            leaves_by_user.setdefault(uid, []).append(leave)

        stints_by_user = await MemberServiceHistoryService(self.db).periods_by_user(
            org_id, [m.id for m in members]
        )

        # Index attendance by user_id
        attendance_by_user: Dict[str, List[MeetingAttendee]] = {}
        for att in all_attendance:
            uid = str(att.user_id)
            if uid not in attendance_by_user:
                attendance_by_user[uid] = []
            attendance_by_user[uid].append(att)

        gate = ElectionService(self.db)
        regular_rules = _defaults_for_kind(
            (org.settings or {}) if org else {}, "regular"
        ).rules.model_dump()

        rows: List[Dict[str, Any]] = []
        voting_eligible_count = 0
        below_threshold_count = 0
        for member in members:
            uid = str(member.id)
            records = attendance_by_user.get(uid, [])

            tally = tally_attendance(
                meeting_id_dates,
                attendance_window(
                    member, stints_by_user.get(uid, []), period_months, today
                ),
                waived_ids={r.meeting_id for r in records if r.waiver_reason},
                # Waived or not: a member who was present attended
                # (check-in wins, reconciled in tally_attendance).
                present_ids={r.meeting_id for r in records if r.present},
                leaves=leaves_by_user.get(uid, []),
            )
            eligible_meetings = len(tally.eligible)
            attended = len(tally.attended)
            absent = eligible_meetings - attended
            pct = tally.pct

            # Tier and voting info
            tier_def = MembershipTierService.tier_for_member(tiers, member)
            member_tier_id = (
                tier_def.get("id") if tier_def else member.membership_type or "active"
            )
            # Whether the member could vote under the department's regular
            # business meeting rules, judged by the gate the ballot send
            # applies rather than re-derived from the tier ladder, so this
            # column cannot disagree with a ballot (pitfall #29). Those rules
            # carry their own look-back; the period chosen above only decides
            # which meetings this screen counts.
            voting_blocked_reason = await gate.voting_reason_under_rules(
                member, org_id, regular_rules, org
            )
            voting_eligible = voting_blocked_reason is None
            voting_eligible_count += int(voting_eligible)
            below_threshold_count += int(is_attendance_reason(voting_blocked_reason))

            rows.append(
                {
                    "user_id": uid,
                    "name": member.display_name,
                    "membership_tier": member_tier_id,
                    "tier_name": (
                        tier_def.get("name", member_tier_id)
                        if tier_def
                        else member_tier_id
                    ),
                    "hire_date": (
                        member.hire_date.isoformat() if member.hire_date else None
                    ),
                    "attendance_pct": pct,
                    "meetings_attended": attended,
                    "meetings_waived": len(tally.waived),
                    "meetings_on_leave": len(tally.on_leave),
                    "meetings_absent": max(0, absent),
                    "total_meetings": len(tally.in_window),
                    "eligible_meetings": eligible_meetings,
                    "voting_eligible": voting_eligible,
                    "voting_blocked_reason": voting_blocked_reason,
                }
            )

        # Summary
        avg_attendance = (
            round(sum(r["attendance_pct"] for r in rows) / len(rows), 1)
            if rows
            else 0.0
        )

        return {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "period_months": period_months,
            "meeting_type_filter": meeting_type,
            "total_meetings_in_period": total_meetings,
            "members": rows,
            "summary": {
                "total_members": len(rows),
                "avg_attendance_pct": avg_attendance,
                "voting_eligible_count": voting_eligible_count,
                "voting_blocked_by_attendance": below_threshold_count,
            },
        }

    async def grant_waiver(
        self,
        meeting_id: str,
        user_id: str,
        organization_id: str,
        granted_by: str,
        reason: str,
    ) -> Optional[Dict]:
        """
        Grant a meeting attendance waiver to a member.
        A meeting they missed then does not count against their attendance
        percentage; one they were present at still counts as attended.
        """
        # The current endpoint caller already re-fetches both Meeting and
        # User scoped to the org before calling this, but that validation
        # must not be an unenforced contract the service merely trusts —
        # a future caller that skips it would create a cross-org
        # MeetingAttendee row (pitfall 14c).
        await assert_in_org(
            self.db, Meeting, meeting_id, organization_id, label="Meeting"
        )
        await assert_in_org(self.db, User, user_id, organization_id, label="User")

        # The meeting row is the parent both grant paths lock (this one and an
        # approved member request, attendance_waiver_service), so the one
        # (meeting, member) row is found by whichever comes second rather
        # than inserted twice against the unique index (pitfall #27).
        await self.db.execute(
            select(Meeting.id)
            .where(Meeting.id == meeting_id, Meeting.organization_id == organization_id)
            .with_for_update()
        )
        # Find or create the attendance record (org-scoped)
        result = await self.db.execute(
            select(MeetingAttendee)
            .where(
                MeetingAttendee.meeting_id == meeting_id,
                MeetingAttendee.user_id == user_id,
                MeetingAttendee.organization_id == organization_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        attendee = result.scalar_one_or_none()
        granted_at = datetime.now(timezone.utc)

        if not attendee:
            # Create a record with waiver
            attendee = MeetingAttendee(
                organization_id=organization_id,
                meeting_id=meeting_id,
                user_id=user_id,
                present=False,
                excused=True,
                waiver_reason=reason,
                waiver_granted_by=granted_by,
                waiver_granted_at=granted_at,
                recorded_by=granted_by,
                recorded_via=AttendanceRecordedVia.WAIVER,
            )
            self.db.add(attendee)
        else:
            # present is left alone: a member who attended still counts as
            # attending (check-in wins). The Secretary's words replace any
            # standard text an approved request wrote, so the waiver is now
            # theirs rather than the request's.
            attendee.excused = True
            attendee.waiver_reason = reason
            attendee.waiver_granted_by = granted_by
            attendee.waiver_granted_at = granted_at
            attendee.waiver_request_id = None

        await self.db.commit()

        return {
            "attendee_id": str(attendee.id),
            "meeting_id": meeting_id,
            "user_id": user_id,
            "waiver_reason": reason,
            "waiver_granted_by": granted_by,
            "waiver_granted_at": granted_at.isoformat(),
        }

    async def list_waivers(
        self,
        meeting_id: str,
        organization_id: str,
    ) -> List[Dict]:
        """List all waivers for a meeting.

        ``superseded_by`` says why a waiver counts for nothing: the member was
        there (``attended``) or on leave (``on_leave``). Asked of
        ``tally_attendance``, so the list cannot say "waived" of a member the
        dashboard counts as present (MM7-9, pitfall #29).
        """
        result = await self.db.execute(
            select(MeetingAttendee).where(
                MeetingAttendee.meeting_id == meeting_id,
                MeetingAttendee.organization_id == organization_id,
                MeetingAttendee.waiver_reason.isnot(None),
            )
        )
        waivers = list(result.scalars().all())
        if not waivers:
            return []
        superseded = await self._superseded_waivers(
            meeting_id, organization_id, waivers
        )

        # Get user names (org-scoped: w.user_id/w.waiver_granted_by come off
        # an already org-filtered MeetingAttendee row, but a name lookup is
        # cheap insurance against a future write path that skips that check)
        waiver_list = []
        for w in waivers:
            user_result = await self.db.execute(
                select(User).where(
                    User.id == w.user_id, User.organization_id == organization_id
                )
            )
            user = user_result.scalar_one_or_none()

            grantor_result = (
                await self.db.execute(
                    select(User).where(
                        User.id == w.waiver_granted_by,
                        User.organization_id == organization_id,
                    )
                )
                if w.waiver_granted_by
                else None
            )
            grantor = grantor_result.scalar_one_or_none() if grantor_result else None

            waiver_list.append(
                {
                    "attendee_id": str(w.id),
                    "user_id": str(w.user_id),
                    "member_name": user.display_name if user else "Unknown",
                    "waiver_reason": w.waiver_reason,
                    "superseded_by": superseded.get(str(w.user_id)),
                    "granted_by": (
                        str(w.waiver_granted_by) if w.waiver_granted_by else None
                    ),
                    "granted_by_name": grantor.display_name if grantor else None,
                    "granted_at": (
                        w.waiver_granted_at.isoformat() if w.waiver_granted_at else None
                    ),
                }
            )

        return waiver_list

    async def _superseded_waivers(
        self,
        meeting_id: str,
        organization_id: str,
        waivers: List[MeetingAttendee],
    ) -> Dict[str, str]:
        """What the tally counts instead of each waiver it does not count."""
        # The endpoint resolved the meeting for this caller already.
        held_on = await self.db.scalar(
            select(Meeting.meeting_date).where(
                Meeting.id == meeting_id, Meeting.organization_id == organization_id
            )
        )
        if held_on is None:
            return {}
        leaves: Dict[str, List[MemberLeaveOfAbsence]] = {}
        for leave in (
            await self.db.execute(
                select(MemberLeaveOfAbsence).where(
                    MemberLeaveOfAbsence.organization_id == organization_id,
                    MemberLeaveOfAbsence.active.is_(True),
                    MemberLeaveOfAbsence.user_id.in_([str(w.user_id) for w in waivers]),
                )
            )
        ).scalars():
            leaves.setdefault(str(leave.user_id), []).append(leave)

        outcome: Dict[str, str] = {}
        for waiver in waivers:
            member_id = str(waiver.user_id)
            tally = tally_attendance(
                [(meeting_id, held_on)],
                (held_on, held_on),
                waived_ids={meeting_id},
                present_ids={meeting_id} if waiver.present else set(),
                leaves=leaves.get(member_id, []),
            )
            if tally.on_leave:
                outcome[member_id] = "on_leave"
            elif tally.attended:
                outcome[member_id] = "attended"
        return outcome
