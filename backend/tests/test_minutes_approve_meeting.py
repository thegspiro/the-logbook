"""W51-9: approving minutes approves the meeting they record.

Nothing moved a meeting record's status, so every meeting read "Draft" beside
approved, published minutes and stayed deletable after its attendance became
the settled record that membership tiers count.
"""

import uuid
from datetime import date, datetime, timezone

import pytest

from app.models.meeting import Meeting, MeetingStatus, MeetingType
from app.models.minute import MeetingMinutes, MinutesStatus
from app.models.user import Organization, User
from app.schemas.minute import ActionItemCreate
from app.services.meetings_service import MeetingDeleteRefusedError, MeetingsService
from app.services.minute_service import MinuteService

pytestmark = pytest.mark.integration


async def _org(db):
    org = Organization(name="Badge FD", slug=f"badge-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    return org


async def _user(db, org, first):
    user = User(
        organization_id=org.id,
        username=f"{first.lower()}-{uuid.uuid4().hex[:8]}",
        email=f"{first.lower()}-{uuid.uuid4().hex[:8]}@example.org",
        first_name=first,
        last_name="Member",
    )
    db.add(user)
    await db.flush()
    return user


async def _meeting(db, org, **extra):
    meeting = Meeting(
        organization_id=org.id,
        title="October business meeting",
        meeting_type=MeetingType.BUSINESS,
        meeting_date=date(2026, 10, 1),
        **extra,
    )
    db.add(meeting)
    await db.flush()
    return meeting


async def _minutes(db, org, meeting_id=None):
    minutes = MeetingMinutes(
        organization_id=org.id,
        title="October business meeting",
        meeting_date=datetime(2026, 10, 1, 19, 0, tzinfo=timezone.utc),
        status=MinutesStatus.DRAFT,
        meeting_id=meeting_id,
    )
    db.add(minutes)
    await db.flush()
    return minutes


async def _submit_and_approve(db, org, minutes, secretary, chief):
    service = MinuteService(db)
    await service.submit_for_approval(minutes.id, org.id, secretary.id)
    return await service.approve_minutes(minutes.id, org.id, chief.id)


async def test_approving_minutes_approves_their_meeting(db_session):
    org = await _org(db_session)
    secretary = await _user(db_session, org, "Sam")
    chief = await _user(db_session, org, "Pat")
    meeting = await _meeting(db_session, org)
    minutes = await _minutes(db_session, org, meeting.id)

    approved = await _submit_and_approve(db_session, org, minutes, secretary, chief)

    await db_session.refresh(meeting)
    assert meeting.status == MeetingStatus.APPROVED
    assert meeting.approved_by == chief.id
    assert approved is not None
    assert meeting.approved_at is not None
    assert meeting.approved_at.replace(tzinfo=None) == approved.approved_at.replace(
        tzinfo=None
    )

    # The point of the status: the settled attendance cannot be deleted.
    with pytest.raises(MeetingDeleteRefusedError):
        await MeetingsService(db_session).delete_meeting(meeting.id, org.id)


async def test_an_already_approved_meeting_keeps_its_original_stamp(db_session):
    org = await _org(db_session)
    secretary = await _user(db_session, org, "Sam")
    chief = await _user(db_session, org, "Pat")
    original = datetime(2026, 10, 2, 12, 0, tzinfo=timezone.utc)
    meeting = await _meeting(
        db_session,
        org,
        status=MeetingStatus.APPROVED,
        approved_by=secretary.id,
        approved_at=original,
    )
    minutes = await _minutes(db_session, org, meeting.id)

    await _submit_and_approve(db_session, org, minutes, secretary, chief)

    await db_session.refresh(meeting)
    assert meeting.approved_by == secretary.id
    assert meeting.approved_at.replace(tzinfo=None) == original.replace(tzinfo=None)


async def test_minutes_with_no_meeting_still_approve(db_session):
    org = await _org(db_session)
    secretary = await _user(db_session, org, "Sam")
    chief = await _user(db_session, org, "Pat")
    minutes = await _minutes(db_session, org)

    approved = await _submit_and_approve(db_session, org, minutes, secretary, chief)

    assert approved is not None
    assert approved.status == MinutesStatus.APPROVED


async def test_another_departments_meeting_is_left_alone(db_session):
    org = await _org(db_session)
    other = await _org(db_session)
    secretary = await _user(db_session, org, "Sam")
    chief = await _user(db_session, org, "Pat")
    foreign = await _meeting(db_session, other)
    # A link written before the org check existed must not reach across.
    minutes = await _minutes(db_session, org, foreign.id)

    await _submit_and_approve(db_session, org, minutes, secretary, chief)

    await db_session.refresh(foreign)
    assert foreign.status == MeetingStatus.DRAFT
    assert foreign.approved_by is None


class TestApprovedAttendanceIsLocked:
    """MM6-18 and MM6-19: a correction to an approved record is a reopen."""

    async def test_attendance_on_approved_minutes_changes_only_after_a_reopen(
        self, db_session
    ):
        org = await _org(db_session)
        secretary = await _user(db_session, org, "Sam")
        chief = await _user(db_session, org, "Pat")
        late = await _user(db_session, org, "Lee")
        meeting = await _meeting(db_session, org)
        minutes = await _minutes(db_session, org, meeting.id)
        meetings = MeetingsService(db_session)
        present, error = await meetings.add_attendee(
            meeting.id, org.id, {"user_id": chief.id, "present": True}
        )
        assert error is None
        await _submit_and_approve(db_session, org, minutes, secretary, chief)

        _, error = await meetings.add_attendee(
            meeting.id, org.id, {"user_id": late.id, "present": True}
        )
        assert "attendance is locked" in error
        removed, error = await meetings.remove_attendee(meeting.id, present.id, org.id)
        assert not removed
        assert "attendance is locked" in error
        # Its approval belongs to the minutes, so that is what is reopened.
        _, _, error = await meetings.reopen_meeting(meeting.id, org.id)
        assert "Reopen the minutes" in error

        await MinuteService(db_session).reopen_minutes(
            minutes.id, org.id, secretary.id, "Lee was left off the roll"
        )
        added, error = await meetings.add_attendee(
            meeting.id, org.id, {"user_id": late.id, "present": True}
        )
        assert error is None
        assert added.user_id == late.id
        # The attendance being corrected still cannot go with the meeting.
        with pytest.raises(MeetingDeleteRefusedError):
            await meetings.delete_meeting(meeting.id, org.id)

        await _submit_and_approve(db_session, org, minutes, secretary, chief)
        _, error = await meetings.add_attendee(
            meeting.id, org.id, {"user_id": secretary.id, "present": True}
        )
        assert "attendance is locked" in error

    async def test_a_meeting_approved_on_its_own_can_be_reopened(self, db_session):
        org = await _org(db_session)
        chief = await _user(db_session, org, "Pat")
        meeting = await _meeting(
            db_session,
            org,
            status=MeetingStatus.APPROVED,
            approved_by=chief.id,
            approved_at=datetime(2026, 10, 2, 12, 0, tzinfo=timezone.utc),
        )
        meetings = MeetingsService(db_session)

        reopened, prior, error = await meetings.reopen_meeting(meeting.id, org.id)

        assert error is None
        assert reopened.status == MeetingStatus.PENDING_APPROVAL
        assert prior["previous_approved_by"] == chief.id
        _, error = await meetings.add_attendee(
            meeting.id, org.id, {"user_id": chief.id, "present": True}
        )
        assert error is None
        _, _, error = await meetings.reopen_meeting(meeting.id, org.id)
        assert error == "Only an approved meeting can be reopened"

    async def test_another_departments_meeting_is_not_reopened(self, db_session):
        org = await _org(db_session)
        other = await _org(db_session)
        foreign = await _meeting(db_session, other, status=MeetingStatus.APPROVED)

        _, _, error = await MeetingsService(db_session).reopen_meeting(
            foreign.id, org.id
        )

        assert error == "Meeting not found"
        assert foreign.status == MeetingStatus.APPROVED

    async def test_no_action_item_is_added_to_approved_minutes(self, db_session):
        org = await _org(db_session)
        secretary = await _user(db_session, org, "Sam")
        chief = await _user(db_session, org, "Pat")
        minutes = await _minutes(db_session, org)
        await _submit_and_approve(db_session, org, minutes, secretary, chief)
        service = MinuteService(db_session)
        item = ActionItemCreate(description="Order hose")

        with pytest.raises(ValueError, match="Reopen them to add an action item"):
            await service.add_action_item(minutes.id, org.id, item)

        await service.reopen_minutes(
            minutes.id, org.id, secretary.id, "An item was missed"
        )
        added = await service.add_action_item(minutes.id, org.id, item)
        assert added.description == "Order hose"
