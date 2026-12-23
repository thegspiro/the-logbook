"""Admin hours (app-review B15 pass 8).

- A date filter given with an offset is compared in UTC, not by its wall
  clock (the MySQL driver drops the offset).
- Retiring a category through PATCH is refused while a member is clocked in
  to it, as DELETE already was.
- An officer force-ending a session past its category's limit gets what the
  sweep and the member's own clock-out give: capped at the limit.
- A rejection reason of only spaces is refused.
- An attendance correction to no credit removes the credit an earlier
  finalize wrote.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.api.v1.endpoints.admin_hours import _parse_optional_date
from app.models.admin_hours import (
    AdminHoursCategory,
    AdminHoursEntry,
    AdminHoursEntryMethod,
    AdminHoursEntryStatus,
    EventHourMapping,
)
from app.models.event import Event, EventRSVP, EventType
from app.models.user import Organization, User, UserStatus
from app.services.admin_hours_service import AdminHoursService
from app.services.event_service import EventService


async def _org(db):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Pass8 Hours FD",
        slug=f"ah8-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
        settings={},
    )
    db.add(org)
    await db.flush()
    return org


async def _member(db, org):
    tag = uuid.uuid4().hex[:10]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"m-{tag}",
        email=f"{tag}@ah8.test",
        first_name="P",
        last_name="M",
        password_hash="x",
        status=UserStatus.ACTIVE,
    )
    db.add(user)
    await db.flush()
    return user


async def _category(db, org, **fields):
    category = AdminHoursCategory(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name=f"Cat {uuid.uuid4().hex[:6]}",
        is_active=True,
        **fields,
    )
    db.add(category)
    await db.flush()
    return category


async def _entry(db, org, user, category, hours_ago, **fields):
    entry = AdminHoursEntry(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        user_id=user.id,
        category_id=category.id,
        clock_in_at=datetime.now(timezone.utc) - timedelta(hours=hours_ago),
        **fields,
    )
    db.add(entry)
    await db.flush()
    return entry


@pytest.mark.unit
class TestDateFilterOffset:
    def test_an_offset_is_converted_to_utc(self):
        parsed = _parse_optional_date("2026-12-01T00:00:00-05:00", "start_date")

        assert parsed == datetime(2026, 12, 1, 5, 0, tzinfo=timezone.utc)
        # The driver binds the wall-clock fields, so they must be UTC's.
        assert parsed is not None
        assert (parsed.hour, parsed.utcoffset()) == (5, timedelta(0))

    def test_a_naive_value_is_left_as_utc(self):
        assert _parse_optional_date("2026-12-01T00:00:00", "start_date") == (
            datetime(2026, 12, 1, 0, 0)
        )


@pytest.mark.integration
class TestRetiringThroughPatch:
    async def test_is_refused_while_a_member_is_clocked_in(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        category = await _category(db_session, org, max_hours_per_session=12.0)
        await _entry(
            db_session,
            org,
            member,
            category,
            hours_ago=1,
            entry_method=AdminHoursEntryMethod.QR_SCAN,
            status=AdminHoursEntryStatus.ACTIVE,
        )

        with pytest.raises(ValueError, match="active clock-in sessions"):
            await AdminHoursService(db_session).update_category(
                category.id, org.id, member.id, is_active=False
            )

    async def test_is_allowed_with_nobody_clocked_in(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        category = await _category(db_session, org, max_hours_per_session=12.0)

        out = await AdminHoursService(db_session).update_category(
            category.id, org.id, member.id, is_active=False
        )

        assert out.is_active is False


@pytest.mark.integration
class TestForceClockOutPastTheLimit:
    async def test_is_capped_at_the_limit(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        officer = await _member(db_session, org)
        category = await _category(
            db_session, org, require_approval=False, max_hours_per_session=1.0
        )
        session = await _entry(
            db_session,
            org,
            member,
            category,
            hours_ago=30,
            entry_method=AdminHoursEntryMethod.QR_SCAN,
            status=AdminHoursEntryStatus.ACTIVE,
        )

        out = await AdminHoursService(db_session).admin_force_clock_out(
            session.id, org.id, officer.id
        )

        assert out.status == AdminHoursEntryStatus.PENDING
        assert out.duration_minutes == 60
        assert out.system_note == "Auto-closed: exceeded 1.0h session limit"
        assert out.description is None

    async def test_within_the_limit_runs_to_now(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        officer = await _member(db_session, org)
        category = await _category(
            db_session, org, require_approval=False, max_hours_per_session=12.0
        )
        session = await _entry(
            db_session,
            org,
            member,
            category,
            hours_ago=2,
            entry_method=AdminHoursEntryMethod.QR_SCAN,
            status=AdminHoursEntryStatus.ACTIVE,
        )

        out = await AdminHoursService(db_session).admin_force_clock_out(
            session.id, org.id, officer.id
        )

        assert out.status == AdminHoursEntryStatus.PENDING
        assert 119 <= out.duration_minutes <= 121
        assert out.system_note == "Session ended by admin"
        assert out.description is None


@pytest.mark.integration
class TestBlankRejectionReason:
    async def test_spaces_are_refused(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        officer = await _member(db_session, org)
        category = await _category(db_session, org)
        now = datetime.now(timezone.utc)
        entry = await _entry(
            db_session,
            org,
            member,
            category,
            hours_ago=3,
            clock_out_at=now - timedelta(hours=2),
            duration_minutes=60,
            entry_method=AdminHoursEntryMethod.MANUAL,
            status=AdminHoursEntryStatus.PENDING,
        )

        with pytest.raises(ValueError, match="Rejection reason is required"):
            await AdminHoursService(db_session).approve_or_reject(
                entry.id, org.id, officer.id, "reject", rejection_reason="   "
            )

    async def test_a_reason_is_stored_trimmed(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        officer = await _member(db_session, org)
        category = await _category(db_session, org)
        now = datetime.now(timezone.utc)
        entry = await _entry(
            db_session,
            org,
            member,
            category,
            hours_ago=3,
            clock_out_at=now - timedelta(hours=2),
            duration_minutes=60,
            entry_method=AdminHoursEntryMethod.MANUAL,
            status=AdminHoursEntryStatus.PENDING,
        )

        out = await AdminHoursService(db_session).approve_or_reject(
            entry.id, org.id, officer.id, "reject", rejection_reason="  wrong day  "
        )

        assert out.rejection_reason == "wrong day"


@pytest.mark.integration
class TestCorrectionToNoCredit:
    async def test_removes_the_earlier_credit(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        category = await _category(db_session, org, require_approval=False)
        now = datetime.now(timezone.utc)
        start = now - timedelta(days=1)
        event = Event(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            title="Outreach",
            event_type=EventType.PUBLIC_EDUCATION,
            start_datetime=start,
            end_datetime=start + timedelta(hours=2),
        )
        db_session.add(event)
        await db_session.flush()
        rsvp = EventRSVP(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            event_id=event.id,
            user_id=member.id,
            checked_in=True,
            checked_in_at=start,
            attendance_duration_minutes=120,
        )
        db_session.add(rsvp)
        db_session.add(
            EventHourMapping(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                event_type="public_education",
                admin_hours_category_id=category.id,
                percentage=100,
                is_active=True,
            )
        )
        await db_session.flush()
        events = EventService(db_session)
        effective_end = start + timedelta(hours=2)
        assert await events.credit_admin_hours_for_rsvp(event, rsvp, effective_end)

        # An officer corrects the attendance to no credit, and the event is
        # finalized again.
        rsvp.override_duration_minutes = 0
        await db_session.flush()
        await events.credit_admin_hours_for_rsvp(event, rsvp, effective_end)
        await db_session.flush()

        left = (
            (
                await db_session.execute(
                    select(AdminHoursEntry).where(
                        AdminHoursEntry.source_rsvp_id == rsvp.id
                    )
                )
            )
            .scalars()
            .all()
        )
        assert left == []

    async def test_keeps_an_entry_taken_over_by_hand(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        category = await _category(db_session, org, require_approval=False)
        now = datetime.now(timezone.utc)
        start = now - timedelta(days=1)
        event = Event(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            title="Outreach",
            event_type=EventType.PUBLIC_EDUCATION,
            start_datetime=start,
            end_datetime=start + timedelta(hours=2),
        )
        db_session.add(event)
        await db_session.flush()
        rsvp = EventRSVP(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            event_id=event.id,
            user_id=member.id,
            checked_in=True,
            checked_in_at=start,
            override_duration_minutes=0,
        )
        db_session.add(rsvp)
        await db_session.flush()
        manual = await _entry(
            db_session,
            org,
            member,
            category,
            hours_ago=24,
            clock_out_at=start + timedelta(hours=1),
            duration_minutes=60,
            entry_method=AdminHoursEntryMethod.MANUAL,
            status=AdminHoursEntryStatus.PENDING,
            source_rsvp_id=rsvp.id,
        )

        await EventService(db_session).credit_admin_hours_for_rsvp(
            event, rsvp, start + timedelta(hours=2)
        )
        await db_session.flush()

        kept = await db_session.get(AdminHoursEntry, manual.id)
        assert kept is not None
