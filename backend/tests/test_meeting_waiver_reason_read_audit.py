"""Reading another member's meeting attendance waiver reason is audited.

The Secretary types the reason when granting a meeting waiver, and the grant's
own audit event keeps it off the payload because it may be medical. The owner
decision of 2026-11-30 logs reading another member's waiver reason, as leave
reads and waiver request reads already are (HIPAA §164.312(b)). Both places a
meeting waiver reason is shown -- the meeting's waiver list and the election
attendance drill-down -- write one access event naming the attendance records
read, never the text. A Secretary reading only their own waiver is not logged.
"""

import json
import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.api.v1.endpoints.elections import get_member_meetings
from app.api.v1.endpoints.meetings import list_attendance_waivers
from app.models.audit import AuditLog
from app.models.election import Election, ElectionStatus
from app.models.meeting import Meeting, MeetingAttendee, MeetingType
from app.models.user import Organization, User, UserStatus
from app.utils.org_timezone import org_today

pytestmark = pytest.mark.integration

REASON = "Knee surgery"
EVENT = "meeting_attendance_waivers_read"


async def _org(db):
    org = Organization(
        name="Waiver Read FD", slug=f"wread-{uuid.uuid4().hex[:8]}", settings={}
    )
    db.add(org)
    await db.flush()
    return org


async def _member(db, org, tag):
    user = User(
        organization_id=org.id,
        username=f"{tag}-{uuid.uuid4().hex[:8]}",
        email=f"{tag}-{uuid.uuid4().hex[:8]}@example.org",
        first_name=tag.capitalize(),
        last_name="Member",
        hire_date=date(2010, 1, 1),
        status=UserStatus.ACTIVE,
    )
    db.add(user)
    await db.flush()
    return user


async def _meeting(db, org, day):
    meeting = Meeting(
        organization_id=org.id,
        title=f"Meeting {day}",
        meeting_date=day,
        meeting_type=MeetingType.BUSINESS,
    )
    db.add(meeting)
    await db.flush()
    return meeting


async def _waive(db, org, member, meeting, granted_by):
    attendee = MeetingAttendee(
        organization_id=org.id,
        meeting_id=meeting.id,
        user_id=member.id,
        present=False,
        excused=True,
        waiver_reason=REASON,
        waiver_granted_by=granted_by.id,
        waiver_granted_at=datetime.now(timezone.utc),
        recorded_via="waiver",
    )
    db.add(attendee)
    await db.flush()
    return attendee


async def _reads(db):
    rows = (
        (await db.execute(select(AuditLog).where(AuditLog.event_type == EVENT)))
        .scalars()
        .all()
    )
    return [
        (
            row.user_id,
            (
                json.loads(row.event_data)
                if isinstance(row.event_data, str)
                else row.event_data
            ),
        )
        for row in rows
    ]


@pytest.fixture
async def dept(db_session):
    org = await _org(db_session)
    secretary = await _member(db_session, org, "secretary")
    member = await _member(db_session, org, "member")
    meeting = await _meeting(db_session, org, org_today(org) - timedelta(days=7))
    return {
        "db": db_session,
        "org": org,
        "secretary": secretary,
        "member": member,
        "meeting": meeting,
    }


async def test_the_meetings_waiver_list_is_logged(dept):
    db = dept["db"]
    attendee = await _waive(
        db, dept["org"], dept["member"], dept["meeting"], dept["secretary"]
    )

    out = await list_attendance_waivers(
        meeting_id=dept["meeting"].id, db=db, current_user=dept["secretary"]
    )

    assert [w["waiver_reason"] for w in out] == [REASON]
    ((who, data),) = await _reads(db)
    assert who == str(dept["secretary"].id)
    assert data["attendee_ids"] == [str(attendee.id)]
    assert data["meeting_id"] == str(dept["meeting"].id)
    assert REASON not in json.dumps(data)


async def test_the_secretarys_own_waiver_is_not_logged(dept):
    db = dept["db"]
    await _waive(db, dept["org"], dept["secretary"], dept["meeting"], dept["member"])

    await list_attendance_waivers(
        meeting_id=dept["meeting"].id, db=db, current_user=dept["secretary"]
    )

    assert await _reads(db) == []


async def test_the_election_attendance_drill_down_is_logged(dept):
    db = dept["db"]
    attendee = await _waive(
        db, dept["org"], dept["member"], dept["meeting"], dept["secretary"]
    )
    now = datetime.now(timezone.utc)
    election = Election(
        organization_id=dept["org"].id,
        title="Officers 2027",
        positions=["Chief"],
        start_date=now + timedelta(days=1),
        end_date=now + timedelta(days=2),
        status=ElectionStatus.DRAFT,
        created_by=dept["secretary"].id,
        voter_anonymity_salt=uuid.uuid4().hex,
    )
    db.add(election)
    await db.flush()

    response = await get_member_meetings(
        election_id=election.id,
        user_id=dept["member"].id,
        start=None,
        end=None,
        meeting_type=[],
        db=db,
        current_user=dept["secretary"],
    )

    assert [m.waiver_reason for m in response.meetings] == [REASON]
    ((who, data),) = await _reads(db)
    assert who == str(dept["secretary"].id)
    assert data["member_id"] == str(dept["member"].id)
    assert data["meeting_ids"] == [str(attendee.meeting_id)]
    assert REASON not in json.dumps(data)
