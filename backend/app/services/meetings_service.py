"""
Meeting Minutes Service

Business logic for meeting minutes including meetings,
attendees, action items, and approval workflows.
"""

from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from uuid import UUID

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.document import Document
from app.models.meeting import (
    ActionItemStatus,
    AttendanceRecordedVia,
    AttendanceReview,
    Meeting,
    MeetingActionItem,
    MeetingAttendee,
    MeetingStatus,
    MeetingType,
    unlock_review_on_reopen,
)
from app.models.minute import MeetingMinutes, MinutesStatus
from app.models.user import User
from app.services.agenda_document_access import openable_document_ids
from app.utils.agenda_items import normalize_agenda_items
from app.utils.member_names import format_display_name
from app.utils.model_updates import apply_updates
from app.utils.org_scoping import assert_in_org
from app.utils.org_timezone import (
    local_date,
    resolve_org_today,
    resolve_scheduling_timezone,
    to_local,
    today_in,
)
from app.utils.sql_ordering import nulls_last_asc
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

APPROVED_MEETING_DELETE_REFUSAL = (
    "An approved meeting cannot be deleted. Its attendance is part of the "
    "department's record and counts toward membership tier eligibility."
)

CONFIRMED_MEETING_DELETE_REFUSAL = (
    "This meeting's attendance was confirmed and counts toward voting, so it "
    "cannot be deleted. If it was not a meeting, reopen its attendance under "
    "Elections and mark it Not a meeting."
)

CONFIRMED_ATTENDANCE_LOCKED = (
    "This meeting's attendance is confirmed, so it is locked. Reopen it with a "
    "reason under Elections to correct it."
)

APPROVED_ATTENDANCE_LOCKED = (
    "This meeting is approved, so its attendance is locked. Reopen it with a "
    "reason to correct the attendance, then approve it again."
)


class MeetingDeleteRefusedError(Exception):
    """A meeting that may not be deleted. Answered 409 by the endpoint."""


def member_visible_meeting():
    """The meetings a member without meetings.manage or minutes.manage may read.

    The same rule the Minutes API applies (MM-24): approved, and not an
    executive session. A draft's notes are unratified, and an executive
    session's are the disciplinary and personnel deliberations it was closed
    to hold.
    """
    return and_(
        Meeting.status == MeetingStatus.APPROVED,
        Meeting.meeting_type != MeetingType.EXECUTIVE,
    )


class MeetingsService:
    """Service for meeting minutes management"""

    def __init__(self, db: AsyncSession):
        self.db = db

    # ============================================
    # Meeting Management
    # ============================================

    async def settle_agenda_items(
        self,
        items: Optional[List[Dict[str, Any]]],
        organization_id: UUID | str,
        user: User,
        existing: Optional[List[Dict[str, Any]]] = None,
    ) -> Optional[List[Dict[str, Any]]]:
        """The agenda items to store, with every linked document verified.

        A document link is a client-supplied id (XC-1): it must be in the
        caller's organization, and in a folder the caller could open
        themselves. The stored name comes from the document, never from the
        request. Reads narrow the links again per viewer
        (``agenda_document_access``), because the name is returned to everyone
        who can read the meeting or the minutes.

        On an update, *existing* is the agenda as stored. A viewer is shown only
        the linked documents they could open themselves, so the editor they
        save from may be missing some; those are kept, not silently unlinked.
        Only a document the editor could see and chose to remove is removed.
        """
        if items is None:
            return None
        from app.services.documents_service import DocumentsService

        documents = DocumentsService(self.db)
        settled = normalize_agenda_items(items)
        for item in settled:
            linked = []
            for ref in item["documents"]:
                row = (
                    await self.db.execute(
                        select(Document).where(
                            Document.id == str(ref["id"]),
                            Document.organization_id == str(organization_id),
                        )
                    )
                ).scalar_one_or_none()
                if row is None or not await documents.can_access_document(
                    row, organization_id, user
                ):
                    raise ValueError(
                        f"You can only link documents you can open "
                        f"(agenda item '{item['title']}')"
                    )
                linked.append({"id": row.id, "name": row.name})
            item["documents"] = linked
        if existing:
            await self._keep_hidden_documents(settled, existing, organization_id, user)
        return settled

    async def _keep_hidden_documents(
        self,
        settled: List[Dict[str, Any]],
        existing: List[Dict[str, Any]],
        organization_id: UUID | str,
        user: User,
    ) -> None:
        """Re-attach stored links the editor could not have seen to their items."""
        before = {
            item["key"]: item["documents"] for item in normalize_agenda_items(existing)
        }
        stored_ids = {ref["id"] for refs in before.values() for ref in refs}
        visible = await openable_document_ids(
            self.db, organization_id, user, stored_ids
        )
        for item in settled:
            have = {ref["id"] for ref in item["documents"]}
            for ref in before.get(item["key"], []):
                if ref["id"] not in visible and ref["id"] not in have:
                    item["documents"].append(dict(ref))

    async def _check_assignee(
        self, assigned_to: Any, organization_id: UUID | str
    ) -> None:
        """An action item goes to an active member of this department, the rule
        minutes action items follow (W52-6). One query does the org check (XC-1)
        and the active check, and the error does not say which failed."""
        if not assigned_to:
            return
        found = await self.db.execute(
            select(User.id).where(
                User.id == str(assigned_to),
                User.organization_id == str(organization_id),
                User.is_active,
            )
        )
        if found.scalar_one_or_none() is None:
            raise ValueError("Invalid assignee: choose an active member")

    async def create_meeting(
        self,
        organization_id: UUID | str,
        meeting_data: Dict[str, Any],
        created_by: UUID | str,
    ) -> Tuple[Optional[Meeting], Optional[str]]:
        """Create a new meeting with optional attendees and action items"""
        try:
            attendees_data = meeting_data.pop("attendees", None) or []
            action_items_data = meeting_data.pop("action_items", None) or []

            meeting = Meeting(
                organization_id=organization_id, created_by=created_by, **meeting_data
            )
            self.db.add(meeting)
            await self.db.flush()

            # Add attendees. MM-4 (XC-1): the dedicated add_attendee endpoint
            # verifies the user is in-org, but this bulk-create path spread the
            # client dict unvalidated — validate here too so a foreign user_id
            # can't be attached as an attendee.
            for att_data in attendees_data:
                if isinstance(att_data, dict):
                    await assert_in_org(
                        self.db,
                        User,
                        att_data.get("user_id"),
                        organization_id,
                        allow_none=True,
                        label="attendee",
                    )
                    attendee = MeetingAttendee(
                        organization_id=organization_id,
                        meeting_id=meeting.id,
                        **att_data,
                        recorded_by=str(created_by),
                        recorded_via=AttendanceRecordedVia.MANUAL,
                    )
                    self.db.add(attendee)

            # Add action items. MM-4 (XC-1): validate the client-supplied
            # assignee before storing it.
            for item_data in action_items_data:
                if isinstance(item_data, dict):
                    await self._check_assignee(
                        item_data.get("assigned_to"), organization_id
                    )
                    action_item = MeetingActionItem(
                        meeting_id=meeting.id,
                        organization_id=organization_id,
                        **item_data,
                    )
                    self.db.add(action_item)

            await self.db.commit()
            await self.db.refresh(meeting)

            # Reload with relationships
            result = await self.db.execute(
                select(Meeting)
                .where(Meeting.id == meeting.id)
                .options(
                    selectinload(Meeting.attendees),
                    selectinload(Meeting.action_items),
                )
            )
            return result.scalar_one(), None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def get_meetings(
        self,
        organization_id: UUID | str,
        meeting_type: Optional[str] = None,
        status: Optional[str] = None,
        search: Optional[str] = None,
        from_date: Optional[date] = None,
        skip: int = 0,
        limit: int = 100,
        member_visible_only: bool = False,
    ) -> Tuple[List[Meeting], int]:
        """Get meetings with filtering and pagination"""
        query = select(Meeting).where(Meeting.organization_id == str(organization_id))
        if member_visible_only:
            query = query.where(member_visible_meeting())

        if from_date:
            query = query.where(Meeting.meeting_date >= from_date)

        if meeting_type:
            try:
                type_enum = MeetingType(meeting_type)
                query = query.where(Meeting.meeting_type == type_enum)
            except ValueError:
                pass

        if status:
            try:
                status_enum = MeetingStatus(status)
                query = query.where(Meeting.status == status_enum)
            except ValueError:
                pass

        if search:
            search_term = like_pattern(search)
            query = query.where(
                or_(
                    Meeting.title.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
                    Meeting.notes.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
                    Meeting.agenda.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
                )
            )

        # Count
        count_query = select(func.count()).select_from(query.subquery())
        total_result = await self.db.execute(count_query)
        total = total_result.scalar() or 0

        # Paginated results
        # The id breaks ties between meetings on one day, so an offset page
        # never repeats or skips one.
        query = (
            query.order_by(Meeting.meeting_date.desc(), Meeting.id.desc())
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(query)
        meetings = list(result.scalars().all())

        return meetings, total

    async def attach_creator_names(
        self, organization_id: UUID | str, meetings: List[Meeting]
    ) -> None:
        """Populate MeetingResponse.creator_name, in place (BXC-2).

        The response declares `creator_name` and MinutesPage renders
        "Created by {creator_name}", but the Meeting row only has the
        `created_by` id — so without this the attribution never appears. One
        org-scoped batch query; sets a non-mapped instance attribute Pydantic
        reads via from_attributes. A missing/out-of-org id yields None.
        """
        if not meetings:
            return
        user_ids = {m.created_by for m in meetings if m.created_by}
        names: dict = {}
        if user_ids:
            rows = await self.db.execute(
                select(
                    User.id, User.first_name, User.last_name, User.preferred_name
                ).where(
                    User.id.in_(user_ids),
                    User.organization_id == str(organization_id),
                )
            )
            names = {
                uid: format_display_name(first, last, preferred)
                for uid, first, last, preferred in rows.all()
            }
        for m in meetings:
            m.creator_name = names.get(m.created_by) if m.created_by else None

    async def attach_child_counts(self, meetings: List[Meeting]) -> None:
        """Populate MeetingResponse.attendee_count / action_item_count.

        Same shape of gap as `creator_name` above: the list response declares
        both counts and MinutesPage renders "N attendees · N action items",
        but the list query never loads the children — so every card read
        "0 attendees   0 action items" over a meeting whose detail view showed
        eight of one and two of the other. Two grouped counts rather than
        loading the rows, since only the totals are rendered here.
        """
        if not meetings:
            return
        meeting_ids = [m.id for m in meetings]
        counts: dict[str, dict[str, int]] = {
            str(mid): {"attendees": 0, "action_items": 0} for mid in meeting_ids
        }
        for model, key in (
            (MeetingAttendee, "attendees"),
            (MeetingActionItem, "action_items"),
        ):
            rows = await self.db.execute(
                select(model.meeting_id, func.count())
                .where(model.meeting_id.in_(meeting_ids))
                .group_by(model.meeting_id)
            )
            for meeting_id, count in rows.all():
                counts.setdefault(str(meeting_id), {"attendees": 0, "action_items": 0})[
                    key
                ] = count
        for m in meetings:
            row = counts.get(str(m.id), {})
            m.attendee_count = row.get("attendees", 0)
            m.action_item_count = row.get("action_items", 0)

    async def get_meeting_by_id(
        self,
        meeting_id: UUID,
        organization_id: UUID | str,
        member_visible_only: bool = False,
    ) -> Optional[Meeting]:
        """Get a meeting by ID with attendees and action items"""
        query = (
            select(Meeting)
            .where(Meeting.id == str(meeting_id))
            .where(Meeting.organization_id == str(organization_id))
            .options(
                selectinload(Meeting.attendees),
                selectinload(Meeting.action_items),
            )
        )
        if member_visible_only:
            query = query.where(member_visible_meeting())
        result = await self.db.execute(query)
        meeting: Optional[Meeting] = result.scalar_one_or_none()
        return meeting

    async def update_meeting(
        self, meeting_id: UUID, organization_id: UUID | str, update_data: Dict[str, Any]
    ) -> Tuple[Optional[Meeting], Optional[str]]:
        """Update a meeting"""
        try:
            meeting = await self.get_meeting_by_id(meeting_id, organization_id)
            if not meeting:
                return None, "Meeting not found"

            # MM-9: approval is recorded only by approve_meeting, which stamps
            # approved_by/approved_at and requires PENDING_APPROVAL first. A
            # plain edit flipping status to approved would mark the record
            # ratified with no approver and no timestamp. Re-sending the
            # current status on an already-approved meeting is not a
            # transition, so it is allowed.
            if (
                update_data.get("status") == MeetingStatus.APPROVED.value
                and meeting.status != MeetingStatus.APPROVED
            ):
                return None, (
                    "A meeting cannot be marked approved by editing it; submit it "
                    "for approval and use Approve instead"
                )

            # MM6-15: nor can an edit take a meeting out of approved. Its
            # attendance is the settled record the delete guard protects, and
            # an edit to draft would keep the approval stamps and then let the
            # meeting, with that attendance, be deleted.
            if (
                meeting.status == MeetingStatus.APPROVED
                and "status" in update_data
                and update_data["status"] != MeetingStatus.APPROVED.value
            ):
                return None, (
                    "An approved meeting cannot be moved back by editing it; its "
                    "attendance is the settled record"
                )

            apply_updates(meeting, update_data, skip={"organization_id", "id"})

            await self.db.commit()
            await self.db.refresh(meeting)
            return meeting, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def delete_meeting(
        self, meeting_id: UUID, organization_id: UUID | str
    ) -> Tuple[bool, Optional[str]]:
        """Delete a meeting and all its attendees/action items.

        An approved meeting is refused with ``MeetingDeleteRefusedError``, and
        so is one reopened for a correction, which keeps its approval stamp.
        Its attendees cascade away with it, and attendance counts toward
        membership tier eligibility (``membership_tier_service``); once the
        minutes are approved that attendance is the settled record, so
        deleting the meeting would quietly cost members credit they earned.
        Meetings have no active/archived flag to fall back on, so this is a
        refusal rather than a deactivation.
        """
        # Judged under the row's lock: a confirmation saved in the meantime
        # must refuse the delete, not vanish with it (pitfall #27).
        if await self._lock_meeting(meeting_id, organization_id) is None:
            return False, "Meeting not found"
        meeting = await self.get_meeting_by_id(meeting_id, organization_id)
        if not meeting:
            return False, "Meeting not found"
        if meeting.status == MeetingStatus.APPROVED or meeting.approved_at:
            raise MeetingDeleteRefusedError(APPROVED_MEETING_DELETE_REFUSAL)
        if meeting.attendance_confirmed_at:
            raise MeetingDeleteRefusedError(CONFIRMED_MEETING_DELETE_REFUSAL)
        try:
            await self.db.delete(meeting)
            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, str(e)

    async def approve_meeting(
        self, meeting_id: UUID, organization_id: UUID | str, approved_by: UUID | str
    ) -> Tuple[Optional[Meeting], Optional[str]]:
        """Approve meeting minutes"""
        try:
            meeting = await self.get_meeting_by_id(meeting_id, organization_id)
            if not meeting:
                return None, "Meeting not found"

            # MM-9 (owner decision): approval stays a single-actor action, but
            # only from PENDING_APPROVAL, so a draft is submitted before it is
            # approved and an approved record is not re-stamped.
            if meeting.status != MeetingStatus.PENDING_APPROVAL:
                if meeting.status == MeetingStatus.APPROVED:
                    return None, "This meeting is already approved"
                return None, (
                    "Only a meeting pending approval can be approved; submit it "
                    "for approval first"
                )

            meeting.status = MeetingStatus.APPROVED
            meeting.approved_by = str(approved_by)
            meeting.approved_at = datetime.now(timezone.utc)

            await self.db.commit()
            await self.db.refresh(meeting)
            return meeting, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def reopen_meeting(
        self, meeting_id: UUID, organization_id: UUID | str
    ) -> Tuple[Optional[Meeting], Optional[Dict[str, Any]], Optional[str]]:
        """Return an approved meeting to pending approval for a correction.

        MM6-19: attendance on an approved meeting is locked, and this is how a
        wrong roll is put right. The approval stamp is kept until the meeting
        is approved again, because it is what still refuses a delete: the
        attendance the approval settled must not go with the meeting while a
        correction is under way.

        Returns the meeting, the approval it had (for the audit trail) and an
        error.
        """
        meeting = await self._lock_meeting(meeting_id, organization_id)
        if not meeting:
            return None, None, "Meeting not found"
        if meeting.status != MeetingStatus.APPROVED:
            return None, None, "Only an approved meeting can be reopened"

        approved_minutes = await self.db.execute(
            select(MeetingMinutes.id)
            .where(
                MeetingMinutes.meeting_id == str(meeting.id),
                MeetingMinutes.organization_id == str(organization_id),
                MeetingMinutes.status == MinutesStatus.APPROVED,
            )
            .limit(1)
        )
        if approved_minutes.scalar_one_or_none() is not None:
            return (
                None,
                None,
                "This meeting was approved with its minutes. Reopen the minutes "
                "instead, which reopens the meeting with them.",
            )

        prior = {
            "previous_approved_by": meeting.approved_by,
            "previous_approved_at": (
                meeting.approved_at.isoformat() if meeting.approved_at else None
            ),
        }
        meeting.status = MeetingStatus.PENDING_APPROVAL
        unlock_review_on_reopen(meeting)
        await self.db.commit()
        await self.db.refresh(meeting)
        return meeting, prior, None

    async def _lock_meeting(
        self, meeting_id: UUID | str, organization_id: UUID | str
    ) -> Optional[Meeting]:
        """The meeting, read under a row lock.

        An attendance edit is allowed by the meeting's status, so it must not
        be judged on a status an approval is replacing at the same moment
        (CLAUDE.md pitfall #27).
        """
        result = await self.db.execute(
            select(Meeting)
            .where(Meeting.id == str(meeting_id))
            .where(Meeting.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    # ============================================
    # Attendee Management
    # ============================================

    async def add_attendee(
        self,
        meeting_id: UUID,
        organization_id: UUID | str,
        attendee_data: Dict[str, Any],
        recorded_by: Optional[UUID | str] = None,
    ) -> Tuple[Optional[MeetingAttendee], Optional[str]]:
        """Add an attendee to a meeting, recording ``recorded_by`` as the
        secretary who entered it. Refused on an approved meeting (MM6-19)."""
        try:
            meeting = await self._lock_meeting(meeting_id, organization_id)
            if not meeting:
                return None, "Meeting not found"
            if meeting.status == MeetingStatus.APPROVED:
                return None, APPROVED_ATTENDANCE_LOCKED
            if meeting.attendance_review == AttendanceReview.CONFIRMED:
                return None, CONFIRMED_ATTENDANCE_LOCKED

            # Verify the attendee belongs to the same organization
            attendee_user_id = attendee_data.get("user_id")
            if attendee_user_id is None:
                return None, "user_id is required"
            user_result = await self.db.execute(
                select(User)
                .where(User.id == str(attendee_user_id))
                .where(User.organization_id == str(organization_id))
            )
            if user_result.scalar_one_or_none() is None:
                return None, "User not found in organization"

            already = await self.db.execute(
                select(MeetingAttendee.id).where(
                    MeetingAttendee.meeting_id == str(meeting_id),
                    MeetingAttendee.user_id == str(attendee_user_id),
                    MeetingAttendee.organization_id == str(organization_id),
                )
            )
            if already.scalar_one_or_none() is not None:
                return None, "This member is already an attendee of this meeting"

            attendee = MeetingAttendee(
                organization_id=organization_id,
                meeting_id=meeting_id,
                **attendee_data,
                recorded_by=str(recorded_by) if recorded_by else None,
                recorded_via=AttendanceRecordedVia.MANUAL,
            )
            self.db.add(attendee)
            await self.db.commit()
            await self.db.refresh(attendee)
            return attendee, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def remove_attendee(
        self, meeting_id: UUID, attendee_id: UUID, organization_id: UUID | str
    ) -> Tuple[bool, Optional[str]]:
        """Remove an attendee from a meeting that is not approved (MM6-19)"""
        try:
            meeting = await self._lock_meeting(meeting_id, organization_id)
            if not meeting:
                return False, "Attendee not found"
            if meeting.status == MeetingStatus.APPROVED:
                return False, APPROVED_ATTENDANCE_LOCKED
            if meeting.attendance_review == AttendanceReview.CONFIRMED:
                return False, CONFIRMED_ATTENDANCE_LOCKED
            result = await self.db.execute(
                select(MeetingAttendee)
                .where(MeetingAttendee.id == str(attendee_id))
                .where(MeetingAttendee.meeting_id == str(meeting_id))
                .where(MeetingAttendee.organization_id == str(organization_id))
            )
            attendee = result.scalar_one_or_none()
            if not attendee:
                return False, "Attendee not found"
            # An approved meeting waiver request is made effective only by
            # this row; deleting it would charge the meeting as unexcused
            # while the request still reads approved and counts toward the
            # member's cap, and no path restores it.
            if attendee.waiver_request_id:
                return False, (
                    "This member is excused by an approved waiver request, and "
                    "this row is what records it, so it cannot be removed."
                )

            await self.db.delete(attendee)
            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, str(e)

    # ============================================
    # Action Item Management
    # ============================================

    async def create_action_item(
        self, meeting_id: UUID, organization_id: UUID | str, item_data: Dict[str, Any]
    ) -> Tuple[Optional[MeetingActionItem], Optional[str]]:
        """Create an action item for a meeting"""
        try:
            meeting = await self.get_meeting_by_id(meeting_id, organization_id)
            if not meeting:
                return None, "Meeting not found"

            # MM-4 (XC-1): validate the client-supplied assignee is in-org.
            await self._check_assignee(item_data.get("assigned_to"), organization_id)

            action_item = MeetingActionItem(
                meeting_id=meeting_id, organization_id=organization_id, **item_data
            )
            self.db.add(action_item)
            await self.db.commit()
            await self.db.refresh(action_item)
            return action_item, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def update_action_item(
        self, item_id: UUID, organization_id: UUID | str, update_data: Dict[str, Any]
    ) -> Tuple[Optional[MeetingActionItem], Optional[str]]:
        """Update an action item"""
        try:
            result = await self.db.execute(
                select(MeetingActionItem)
                .where(MeetingActionItem.id == str(item_id))
                .where(MeetingActionItem.organization_id == str(organization_id))
            )
            item = result.scalar_one_or_none()
            if not item:
                return None, "Action item not found"

            # MM-4 (XC-1): a reassigned owner must be in-org, same as
            # create_action_item already requires. Keeping the current owner is
            # not re-checked, so an item whose owner has since left can still
            # be edited and closed.
            new_owner = update_data.get("assigned_to")
            if new_owner and str(new_owner) != str(item.assigned_to or ""):
                await self._check_assignee(new_owner, organization_id)

            # Handle status changes
            if "status" in update_data:
                new_status = update_data["status"]
                if (
                    new_status == ActionItemStatus.COMPLETED.value
                    and item.status != ActionItemStatus.COMPLETED
                ):
                    item.completed_at = datetime.now(timezone.utc)
                elif new_status != ActionItemStatus.COMPLETED.value:
                    # A reopened item is no longer complete (MM6-17).
                    item.completed_at = None

            apply_updates(
                item, update_data, skip={"organization_id", "id", "meeting_id"}
            )

            await self.db.commit()
            await self.db.refresh(item)
            return item, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def delete_action_item(
        self, item_id: UUID, organization_id: UUID | str
    ) -> Tuple[bool, Optional[str]]:
        """Delete an action item"""
        try:
            result = await self.db.execute(
                select(MeetingActionItem)
                .where(MeetingActionItem.id == str(item_id))
                .where(MeetingActionItem.organization_id == str(organization_id))
            )
            item = result.scalar_one_or_none()
            if not item:
                return False, "Action item not found"

            await self.db.delete(item)
            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, str(e)

    async def get_open_action_items(
        self,
        organization_id: UUID | str,
        assigned_to: Optional[UUID] = None,
        member_visible_only: bool = False,
    ) -> List[MeetingActionItem]:
        """Get all open action items for the organization"""
        query = (
            select(MeetingActionItem)
            .where(MeetingActionItem.organization_id == str(organization_id))
            .where(
                MeetingActionItem.status.in_(
                    [ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS]
                )
            )
        )

        if assigned_to:
            query = query.where(MeetingActionItem.assigned_to == str(assigned_to))

        if member_visible_only:
            # An item's description and completion notes are drawn from the
            # meeting's deliberation, so it is visible only where the meeting is.
            query = query.join(
                Meeting, Meeting.id == MeetingActionItem.meeting_id
            ).where(member_visible_meeting())

        # Undated last: MySQL sorts NULL first, which put them above the overdue.
        query = query.order_by(
            *nulls_last_asc(MeetingActionItem.due_date), MeetingActionItem.id
        )
        result = await self.db.execute(query)
        return list(result.scalars().all())

    # ============================================
    # Summary & Reporting
    # ============================================

    async def get_summary(
        self, organization_id: UUID | str, member_visible_only: bool = False
    ) -> Dict[str, Any]:
        """Get meetings summary statistics

        ``member_visible_only`` counts only what the caller's list shows, so
        the tiles beside a member's list do not count draft and executive
        meetings, or their action items, that the list withholds.
        """
        meeting_scope = [Meeting.organization_id == str(organization_id)]
        item_scope = [MeetingActionItem.organization_id == str(organization_id)]
        if member_visible_only:
            meeting_scope.append(member_visible_meeting())
            item_scope.append(
                MeetingActionItem.meeting_id.in_(
                    select(Meeting.id).where(*meeting_scope)
                )
            )

        # Total meetings
        total_result = await self.db.execute(
            select(func.count(Meeting.id)).where(*meeting_scope)
        )
        total_meetings = total_result.scalar() or 0

        # Meetings this month -- meeting_date is the department's own date. Both
        # ends: a meeting already on the calendar for next month is not this one.
        first_of_month = (await resolve_org_today(self.db, organization_id)).replace(
            day=1
        )
        first_of_next_month = (first_of_month + timedelta(days=32)).replace(day=1)
        month_result = await self.db.execute(
            select(func.count(Meeting.id))
            .where(*meeting_scope)
            .where(Meeting.meeting_date >= first_of_month)
            .where(Meeting.meeting_date < first_of_next_month)
        )
        meetings_this_month = month_result.scalar() or 0

        # Open action items
        open_result = await self.db.execute(
            select(func.count(MeetingActionItem.id))
            .where(*item_scope)
            .where(
                MeetingActionItem.status.in_(
                    [ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS]
                )
            )
        )
        open_action_items = open_result.scalar() or 0

        # Pending approval
        pending_result = await self.db.execute(
            select(func.count(Meeting.id))
            .where(*meeting_scope)
            .where(Meeting.status == MeetingStatus.PENDING_APPROVAL)
        )
        pending_approval = pending_result.scalar() or 0

        return {
            "total_meetings": total_meetings,
            "meetings_this_month": meetings_this_month,
            "open_action_items": open_action_items,
            "pending_approval": pending_approval,
        }

    # ============================================
    # Cross-module Bridges
    # ============================================

    async def create_from_event(
        self, event_id: UUID, organization_id: UUID | str, created_by: UUID | str
    ) -> Tuple[Optional[Meeting], Optional[str]]:
        """
        Create a Meeting record from a completed Event (type: business_meeting).
        Bridges Event check-in attendance → Meeting attendance.
        Pre-populates attendees from EventRSVP check-in data.
        """
        from app.core.utils import generate_uuid
        from app.models.event import Event, EventRSVP, RSVPStatus

        # Local: the waiver engine reaches the meetings models, notifications
        # and the permission helpers, which a module-level import here would
        # load with every meetings import.
        from app.services.attendance_waiver_service import carry_over_meeting_waivers

        # Get the event, locked: two coordinators bridging the same event at
        # nearly the same instant would otherwise both read "no meeting yet"
        # below and both insert one (Pitfall #27 — a TOCTOU race on the
        # uniqueness check, not a capacity check, but the same shape). The
        # lock serializes them on the event row.
        result = await self.db.execute(
            select(Event)
            .where(
                Event.id == str(event_id),
                Event.organization_id == str(organization_id),
            )
            .with_for_update()
        )
        event = result.scalar_one_or_none()
        if not event:
            return None, "Event not found"

        # Check if meeting already exists for this event. This must ALSO be a
        # locking read, not just the Event fetch above: under REPEATABLE READ,
        # a plain SELECT answers from the snapshot taken at the transaction's
        # first *consistent* read, and a locking read doesn't reliably start
        # that snapshot — an earlier query elsewhere in the same session (e.g.
        # get_current_user resolving the caller) may already have established
        # it before this method even runs. Relying on "the Event fetch is
        # first" is not safe; the existence check has to lock too.
        existing = await self.db.execute(
            select(Meeting)
            .where(
                Meeting.event_id == str(event_id),
                Meeting.organization_id == str(organization_id),
            )
            .with_for_update()
        )
        if existing.scalar_one_or_none():
            return None, "Meeting already exists for this event"

        # An event's times are stored UTC; a meeting's date and times are the
        # department's wall clock, as the meeting form enters them. Copied
        # across unconverted, a 7 PM Eastern meeting read 11 PM, and one at
        # 8 PM or later landed on the next day.
        tz = await resolve_scheduling_timezone(self.db, organization_id)

        def _wall_time(value: Optional[datetime]) -> Optional[time]:
            return to_local(value, tz).time() if value else None

        try:
            meeting = Meeting(
                id=generate_uuid(),
                organization_id=str(organization_id),
                title=event.title,
                meeting_type=MeetingType.BUSINESS,
                meeting_date=(
                    local_date(event.start_datetime, tz)
                    if event.start_datetime
                    else today_in(tz)
                ),
                start_time=_wall_time(event.actual_start_time or event.start_datetime),
                end_time=_wall_time(event.actual_end_time or event.end_datetime),
                location=event.location,
                location_id=event.location_id,
                event_id=str(event_id),
                status=MeetingStatus.DRAFT,
                created_by=str(created_by),
            )
            self.db.add(meeting)
            await self.db.flush()

            # Import attendees from EventRSVP check-ins. One row per member:
            # meeting_attendees is unique on (meeting, member), so a second
            # RSVP row for a member is folded into the first, a check-in on
            # either counting.
            rsvps_result = await self.db.execute(
                select(EventRSVP).where(
                    EventRSVP.event_id == str(event_id),
                    EventRSVP.organization_id == str(organization_id),
                )
            )
            attendees: Dict[str, MeetingAttendee] = {}
            for rsvp in rsvps_result.scalars().all():
                checked_in = bool(rsvp.checked_in)
                excused = (
                    not checked_in and rsvp.status == RSVPStatus.NOT_GOING
                    if hasattr(rsvp.status, "value")
                    else False
                )
                checked_in_at = rsvp.checked_in_at if checked_in else None
                existing_attendee = attendees.get(str(rsvp.user_id))
                if existing_attendee is not None:
                    # The earliest check-in is the one the record keeps.
                    if checked_in and (
                        existing_attendee.checked_in_at is None
                        or (
                            checked_in_at is not None
                            and checked_in_at < existing_attendee.checked_in_at
                        )
                    ):
                        existing_attendee.checked_in_at = checked_in_at
                        existing_attendee.recorded_via = (
                            AttendanceRecordedVia.EVENT_CHECK_IN
                        )
                    existing_attendee.present = existing_attendee.present or checked_in
                    existing_attendee.excused = not existing_attendee.present and (
                        existing_attendee.excused or excused
                    )
                    continue
                attendee = MeetingAttendee(
                    id=generate_uuid(),
                    organization_id=str(organization_id),
                    meeting_id=meeting.id,
                    user_id=rsvp.user_id,
                    present=checked_in,
                    excused=excused,
                    checked_in_at=checked_in_at,
                    recorded_by=str(created_by),
                    recorded_via=(
                        AttendanceRecordedVia.EVENT_CHECK_IN
                        if checked_in
                        else AttendanceRecordedVia.EVENT_RSVP
                    ),
                )
                attendees[str(rsvp.user_id)] = attendee
                self.db.add(attendee)

            # Members whose request to be excused was approved before this
            # record existed: their waiver comes across now, inside the lock
            # on the event an approval also takes (attendance_waiver_service).
            await carry_over_meeting_waivers(
                self.db,
                str(organization_id),
                str(event_id),
                str(meeting.id),
                attendees,
            )

            await self.db.commit()
            await self.db.refresh(meeting)
            return meeting, None

        except Exception as e:
            await self.db.rollback()
            return None, str(e)
