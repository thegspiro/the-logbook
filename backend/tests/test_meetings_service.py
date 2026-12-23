"""
Tests for the meetings service (app/services/meetings_service.py).

Focus on the Event->Meeting attendance bridge (create_from_event, including
the RSVP present/excused mapping and the duplicate guard), attendee
management (org membership check), action-item completion stamping, and
meeting approval. DB mocked; no MySQL.
"""

from datetime import date, datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from zoneinfo import ZoneInfo

import pytest

from app.models.event import RSVPStatus
from app.models.meeting import ActionItemStatus, MeetingStatus
from app.services.meetings_service import MeetingsService


@pytest.fixture(autouse=True)
def _utc_department(monkeypatch):
    """The bridge reads the department's zone to turn an event's UTC times
    into the meeting's wall clock; answer UTC so the fixtures below read as
    written. The conversion itself is pinned in test_org_local_today."""
    monkeypatch.setattr(
        "app.services.meetings_service.resolve_scheduling_timezone",
        AsyncMock(return_value=ZoneInfo("UTC")),
    )
    monkeypatch.setattr(
        "app.services.meetings_service.resolve_org_today",
        AsyncMock(return_value=date.today()),
    )


def _one(obj):
    return MagicMock(scalar_one_or_none=MagicMock(return_value=obj))


def _scalars(items):
    r = MagicMock()
    r.scalars.return_value.all.return_value = items
    return r


def _db(side_effect):
    db = MagicMock()
    db.execute = AsyncMock(side_effect=side_effect)
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.flush = AsyncMock()
    db.refresh = AsyncMock()
    db.delete = AsyncMock()
    db.rollback = AsyncMock()
    return db


def _event():
    return SimpleNamespace(
        title="Monthly Business Meeting",
        start_datetime=datetime(2026, 6, 1, 19, 0, tzinfo=timezone.utc),
        end_datetime=datetime(2026, 6, 1, 21, 0, tzinfo=timezone.utc),
        actual_start_time=None,
        actual_end_time=None,
        location="Station 1",
        location_id=None,
    )


CHECK_IN = datetime(2026, 6, 1, 18, 55, tzinfo=timezone.utc)


def _rsvp(user_id, checked_in, status, checked_in_at=None):
    # checked_in_at as an EventRSVP row carries it: set with the check-in.
    return SimpleNamespace(
        user_id=user_id,
        checked_in=checked_in,
        status=status,
        checked_in_at=(
            checked_in_at if checked_in_at else (CHECK_IN if checked_in else None)
        ),
    )


class TestCreateFromEvent:
    async def test_event_not_found(self):
        db = _db([_one(None)])
        meeting, err = await MeetingsService(db).create_from_event("e1", "org-1", "u1")
        assert meeting is None
        assert err == "Event not found"

    async def test_duplicate_meeting_rejected(self):
        db = _db([_one(_event()), _one(SimpleNamespace(id="existing"))])
        meeting, err = await MeetingsService(db).create_from_event("e1", "org-1", "u1")
        assert meeting is None
        assert "already exists" in err

    async def test_bridges_event_and_maps_rsvps(self):
        rsvps = [
            _rsvp("u1", True, RSVPStatus.GOING),  # present, not excused
            _rsvp("u2", False, RSVPStatus.NOT_GOING),  # absent, excused
            _rsvp("u3", False, RSVPStatus.GOING),  # absent, not excused
        ]
        # The event, the existing-meeting check, the RSVPs, then the approved
        # waiver requests carried over (none).
        db = _db([_one(_event()), _one(None), _scalars(rsvps), _scalars([])])
        meeting, err = await MeetingsService(db).create_from_event("e1", "org-1", "u1")
        assert err is None

        added = [c.args[0] for c in db.add.call_args_list]
        created_meeting = added[0]
        assert created_meeting.title == "Monthly Business Meeting"
        assert created_meeting.meeting_date == datetime(2026, 6, 1).date()
        assert created_meeting.status == MeetingStatus.DRAFT

        attendees = {a.user_id: a for a in added[1:]}
        assert attendees["u1"].present is True
        assert attendees["u1"].excused is False
        assert attendees["u2"].present is False
        assert attendees["u2"].excused is True
        assert attendees["u3"].present is False
        assert attendees["u3"].excused is False

        # Where each record came from: the import, by the member who ran it,
        # with the check-in moment only where there was a check-in.
        assert attendees["u1"].checked_in_at == CHECK_IN
        assert attendees["u1"].recorded_via == "event_check_in"
        assert attendees["u2"].checked_in_at is None
        assert attendees["u2"].recorded_via == "event_rsvp"
        assert {a.recorded_by for a in attendees.values()} == {"u1"}

    async def test_a_second_rsvp_keeps_the_earliest_check_in(self):
        later = datetime(2026, 6, 1, 19, 30, tzinfo=timezone.utc)
        rsvps = [
            _rsvp("u1", False, RSVPStatus.GOING),
            _rsvp("u1", True, RSVPStatus.GOING, checked_in_at=later),
            _rsvp("u1", True, RSVPStatus.GOING),  # CHECK_IN, earlier
        ]
        db = _db([_one(_event()), _one(None), _scalars(rsvps), _scalars([])])
        _, err = await MeetingsService(db).create_from_event("e1", "org-1", "sec")
        assert err is None
        [attendee] = [c.args[0] for c in db.add.call_args_list][1:]
        assert attendee.present is True
        assert attendee.checked_in_at == CHECK_IN
        assert attendee.recorded_via == "event_check_in"


class TestCreateFromEventLocking:
    """Pitfall #27 (TOCTOU shape): two coordinators bridging the same event
    concurrently must not both pass the "no meeting yet" check and both
    insert one. Both the event fetch and the meeting existence check must be
    locking reads — locking only the event fetch isn't sufficient, since an
    earlier query elsewhere in the same session can already have established
    the REPEATABLE READ snapshot before this method runs, leaving a plain
    existence-check SELECT free to answer from a stale snapshot."""

    async def test_event_fetch_and_existence_check_are_both_locked(self):
        captured = []

        async def execute(stmt, *_a, **_kw):
            captured.append(stmt)
            if len(captured) == 1:
                return _one(_event())
            if len(captured) == 2:
                return _one(None)
            return _scalars([])

        db = MagicMock()
        db.execute = execute
        db.add = MagicMock()
        db.commit = AsyncMock()
        db.flush = AsyncMock()
        db.refresh = AsyncMock()

        meeting, err = await MeetingsService(db).create_from_event("e1", "org-1", "u1")

        assert err is None
        assert len(captured) >= 2
        assert "FOR UPDATE" in str(captured[0])
        assert "events" in str(captured[0]).lower()
        assert "FOR UPDATE" in str(captured[1])
        assert "meetings" in str(captured[1]).lower()


class TestAddAttendee:
    async def test_meeting_not_found(self):
        db = _db([_one(None)])
        ok, err = await MeetingsService(db).add_attendee(
            "m1", "org-1", {"user_id": "u1"}
        )
        assert ok is None
        assert err == "Meeting not found"

    async def test_user_id_required(self):
        db = _db([_one(SimpleNamespace(id="m1", status=MeetingStatus.DRAFT))])
        ok, err = await MeetingsService(db).add_attendee("m1", "org-1", {})
        assert err == "user_id is required"

    async def test_user_not_in_org(self):
        db = _db(
            [_one(SimpleNamespace(id="m1", status=MeetingStatus.DRAFT)), _one(None)]
        )
        ok, err = await MeetingsService(db).add_attendee(
            "m1", "org-1", {"user_id": "u1"}
        )
        assert err == "User not found in organization"

    async def test_success(self):
        # The meeting, the member, then the duplicate check (no row yet).
        db = _db(
            [
                _one(SimpleNamespace(id="m1", status=MeetingStatus.DRAFT)),
                _one(SimpleNamespace(id="u1")),
                _one(None),
            ]
        )
        attendee, err = await MeetingsService(db).add_attendee(
            "m1", "org-1", {"user_id": "u1", "present": True}
        )
        assert err is None
        assert attendee.user_id == "u1"
        db.commit.assert_awaited()

    async def test_a_member_already_on_the_meeting_is_refused(self):
        """meeting_attendees is unique on (meeting, member): a second row is
        refused with a sentence rather than an IntegrityError."""
        db = _db(
            [
                _one(SimpleNamespace(id="m1", status=MeetingStatus.DRAFT)),
                _one(SimpleNamespace(id="u1")),
                _one("att-1"),
            ]
        )
        attendee, err = await MeetingsService(db).add_attendee(
            "m1", "org-1", {"user_id": "u1"}
        )
        assert attendee is None
        assert err == "This member is already an attendee of this meeting"
        db.add.assert_not_called()


class TestRemoveAttendee:
    async def test_not_found(self):
        meeting = SimpleNamespace(id="m1", status=MeetingStatus.DRAFT)
        db = _db([_one(meeting), _one(None)])
        ok, err = await MeetingsService(db).remove_attendee("m1", "a1", "org-1")
        assert ok is False
        assert err == "Attendee not found"

    async def test_success(self):
        db = _db(
            [
                _one(SimpleNamespace(id="m1", status=MeetingStatus.DRAFT)),
                _one(SimpleNamespace(id="a1", waiver_request_id=None)),
            ]
        )
        ok, err = await MeetingsService(db).remove_attendee("m1", "a1", "org-1")
        assert ok is True
        db.delete.assert_awaited()


class TestApproveMeeting:
    async def test_not_found(self):
        db = _db([_one(None)])
        meeting, err = await MeetingsService(db).approve_meeting("m1", "org-1", "admin")
        assert meeting is None
        assert err == "Meeting not found"

    async def test_sets_approval_fields(self):
        m = SimpleNamespace(
            id="m1",
            status=MeetingStatus.PENDING_APPROVAL,
            approved_by=None,
            approved_at=None,
        )
        db = _db([_one(m)])
        meeting, err = await MeetingsService(db).approve_meeting("m1", "org-1", "admin")
        assert err is None
        assert m.status == MeetingStatus.APPROVED
        assert m.approved_by == "admin"
        assert m.approved_at is not None

    async def test_draft_cannot_be_approved(self):
        """MM-9: a draft must be submitted (PENDING_APPROVAL) first."""
        m = SimpleNamespace(
            id="m1", status=MeetingStatus.DRAFT, approved_by=None, approved_at=None
        )
        db = _db([_one(m)])
        meeting, err = await MeetingsService(db).approve_meeting("m1", "org-1", "admin")
        assert meeting is None
        assert "pending approval" in err.lower()
        assert m.status == MeetingStatus.DRAFT
        assert m.approved_by is None
        db.commit.assert_not_awaited()

    async def test_approved_meeting_is_not_restamped(self):
        stamped = datetime(2026, 1, 1, tzinfo=timezone.utc)
        m = SimpleNamespace(
            id="m1",
            status=MeetingStatus.APPROVED,
            approved_by="first",
            approved_at=stamped,
        )
        db = _db([_one(m)])
        meeting, err = await MeetingsService(db).approve_meeting(
            "m1", "org-1", "second"
        )
        assert meeting is None
        assert "already approved" in err.lower()
        assert m.approved_by == "first"
        assert m.approved_at == stamped


class TestUpdateMeeting:
    async def test_not_found(self):
        db = _db([_one(None)])
        meeting, err = await MeetingsService(db).update_meeting("m1", "org-1", {})
        assert meeting is None
        assert err == "Meeting not found"

    async def test_rejects_null_title(self):
        """update_meeting now routes through apply_updates instead of a
        blind setattr loop: an explicit null against title (NOT NULL)
        must raise a clean error, not an unhandled IntegrityError at
        commit."""
        from app.models.meeting import Meeting

        meeting = Meeting(
            id="m1", organization_id="org-1", title="Old Title", meeting_type="business"
        )
        db = _db([_one(meeting)])

        result, err = await MeetingsService(db).update_meeting(
            "m1", "org-1", {"title": None}
        )
        assert result is None
        assert "cannot be cleared" in err.lower()

    async def test_patch_cannot_move_a_meeting_into_approved(self):
        """MM-9: status=approved via PATCH would record an approval with no
        approver or timestamp; only approve_meeting may make it."""
        from app.models.meeting import Meeting

        meeting = Meeting(
            id="m1",
            organization_id="org-1",
            title="T",
            status=MeetingStatus.PENDING_APPROVAL,
        )
        db = _db([_one(meeting)])

        result, err = await MeetingsService(db).update_meeting(
            "m1", "org-1", {"status": "approved", "notes": "x"}
        )
        assert result is None
        assert "approve" in err.lower()
        assert meeting.status == MeetingStatus.PENDING_APPROVAL
        assert meeting.notes is None
        db.commit.assert_not_awaited()

    async def test_patch_cannot_move_an_approved_meeting_out_of_approved(self):
        """MM6-15: the mirror of MM-9. PATCH {"status": "draft"} un-approved a
        meeting and kept its approval stamps, and an approved meeting's
        attendance is the settled record: the delete guard then let it, and
        the membership-tier credit with it, be deleted."""
        from datetime import datetime, timezone

        from app.models.meeting import Meeting

        meeting = Meeting(
            id="m1",
            organization_id="org-1",
            title="T",
            status=MeetingStatus.APPROVED,
            approved_by="u-1",
            approved_at=datetime(2026, 10, 1, tzinfo=timezone.utc),
        )
        db = _db([_one(meeting)])

        result, err = await MeetingsService(db).update_meeting(
            "m1", "org-1", {"status": "draft"}
        )
        assert result is None
        assert "approved" in err.lower()
        assert meeting.status == MeetingStatus.APPROVED
        db.commit.assert_not_awaited()

    async def test_patch_can_submit_for_approval(self):
        from app.models.meeting import Meeting

        meeting = Meeting(
            id="m1", organization_id="org-1", title="T", status=MeetingStatus.DRAFT
        )
        db = _db([_one(meeting)])

        result, err = await MeetingsService(db).update_meeting(
            "m1", "org-1", {"status": "pending_approval"}
        )
        assert err is None
        assert result.status == "pending_approval"

    async def test_patch_resending_approved_on_approved_meeting_is_allowed(self):
        from app.models.meeting import Meeting

        meeting = Meeting(
            id="m1", organization_id="org-1", title="T", status=MeetingStatus.APPROVED
        )
        db = _db([_one(meeting)])

        result, err = await MeetingsService(db).update_meeting(
            "m1", "org-1", {"status": "approved", "location": "Hall"}
        )
        assert err is None
        assert result.location == "Hall"

    async def test_clears_a_nullable_field(self):
        from app.models.meeting import Meeting

        meeting = Meeting(
            id="m1", organization_id="org-1", title="Old Title", notes="stale notes"
        )
        db = _db([_one(meeting)])

        result, err = await MeetingsService(db).update_meeting(
            "m1", "org-1", {"notes": None}
        )
        assert err is None
        assert result.notes is None


class TestUpdateActionItem:
    async def test_not_found(self):
        db = _db([_one(None)])
        item, err = await MeetingsService(db).update_action_item("i1", "org-1", {})
        assert item is None
        assert err == "Action item not found"

    async def test_reassigning_to_a_foreign_user_is_rejected(self):
        """MM-4 (XC-1): update_action_item now validates a reassigned
        `assigned_to`, matching create_action_item's existing check."""
        from app.models.meeting import MeetingActionItem

        item = MeetingActionItem(
            id="i1", organization_id="org-1", description="Do the thing"
        )
        db = _db([_one(item), _one(None)])  # item fetch, then is_in_org's User query

        result, err = await MeetingsService(db).update_action_item(
            "i1", "org-1", {"assigned_to": "u-other-org"}
        )
        assert result is None
        assert "invalid" in err.lower()

    async def test_rejects_null_description(self):
        from app.models.meeting import MeetingActionItem

        item = MeetingActionItem(
            id="i1", organization_id="org-1", description="Do the thing"
        )
        db = _db([_one(item)])

        result, err = await MeetingsService(db).update_action_item(
            "i1", "org-1", {"description": None}
        )
        assert result is None
        assert "cannot be cleared" in err.lower()

    async def test_completing_stamps_completed_at(self):
        item = SimpleNamespace(id="i1", status=ActionItemStatus.OPEN, completed_at=None)
        db = _db([_one(item)])
        out, err = await MeetingsService(db).update_action_item(
            "i1", "org-1", {"status": ActionItemStatus.COMPLETED.value}
        )
        assert err is None
        assert out.completed_at is not None
        assert out.status == ActionItemStatus.COMPLETED.value

    async def test_reopening_clears_completed_at(self):
        """MM6-17: reopening a completed meeting action item kept its
        completion time, so the item read as open and completed at once. The
        minutes action items already clear it."""
        from datetime import datetime, timezone

        item = SimpleNamespace(
            id="i1",
            status=ActionItemStatus.COMPLETED,
            completed_at=datetime(2026, 10, 1, tzinfo=timezone.utc),
        )
        db = _db([_one(item)])
        out, err = await MeetingsService(db).update_action_item(
            "i1", "org-1", {"status": ActionItemStatus.OPEN.value}
        )
        assert err is None
        assert out.completed_at is None

    async def test_non_status_update_does_not_stamp(self):
        item = SimpleNamespace(
            id="i1", status=ActionItemStatus.OPEN, completed_at=None, title="old"
        )
        db = _db([_one(item)])
        out, _ = await MeetingsService(db).update_action_item(
            "i1", "org-1", {"title": "new"}
        )
        assert out.title == "new"
        assert out.completed_at is None


class TestAttachCreatorNames:
    """BXC-2: MeetingResponse.creator_name is declared and rendered ("Created by
    …") but the ORM row only has created_by — populate it org-scoped."""

    async def test_populates_creator_name(self):
        m1 = SimpleNamespace(created_by="u1", creator_name=None)
        m2 = SimpleNamespace(created_by="u2", creator_name=None)
        rows = MagicMock()
        rows.all.return_value = [("u1", "Dana", "Reyes", None)]  # u2 out-of-org
        db = _db([rows])
        await MeetingsService(db).attach_creator_names("org-1", [m1, m2])
        assert m1.creator_name == "Dana Reyes"
        assert m2.creator_name is None

    async def test_empty_list_makes_no_query(self):
        db = _db([])
        await MeetingsService(db).attach_creator_names("org-1", [])
        db.execute.assert_not_awaited()


class TestAttachChildCounts:
    """Same gap as creator_name: the list response declares attendee_count and
    action_item_count, and the cards render them, but the list query loads no
    children — so every card read "0 attendees   0 action items" over a
    meeting whose detail showed eight and two."""

    async def test_populates_both_counts(self):
        m1 = SimpleNamespace(id="m1", attendee_count=0, action_item_count=0)
        m2 = SimpleNamespace(id="m2", attendee_count=0, action_item_count=0)
        attendees = MagicMock()
        attendees.all.return_value = [("m1", 8)]
        actions = MagicMock()
        actions.all.return_value = [("m1", 2)]
        db = _db([attendees, actions])

        await MeetingsService(db).attach_child_counts([m1, m2])

        assert (m1.attendee_count, m1.action_item_count) == (8, 2)
        # A meeting with no children keeps zeroes rather than going None.
        assert (m2.attendee_count, m2.action_item_count) == (0, 0)

    async def test_empty_list_makes_no_query(self):
        db = _db([])
        await MeetingsService(db).attach_child_counts([])
        db.execute.assert_not_awaited()


if __name__ == "__main__":  # pragma: no cover
    import pytest

    raise SystemExit(pytest.main([__file__, "-v"]))
