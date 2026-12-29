"""AH2-2: what the system did to a session is kept apart from the description
its member can edit, and a member who changes a timed session's times is shown
to the reviewer as having done so."""

import csv
import io
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app.models.admin_hours import (
    AdminHoursCategory,
    AdminHoursEntry,
    AdminHoursEntryMethod,
    AdminHoursEntryStatus,
)
from app.models.user import Organization, User, UserStatus
from app.services.admin_hours_service import AdminHoursService

pytestmark = pytest.mark.integration


@pytest.fixture
async def member(db_session):
    org = Organization(name="Marks FD", slug=f"ahm-{uuid.uuid4().hex[:8]}")
    db_session.add(org)
    await db_session.flush()
    tag = uuid.uuid4().hex[:10]
    user = User(
        organization_id=org.id,
        username=f"m-{tag}",
        email=f"{tag}@marks.test",
        first_name="Pat",
        last_name="Member",
        password_hash="x",
        status=UserStatus.ACTIVE,
    )
    db_session.add(user)
    await db_session.flush()
    return user


async def _closed(db, member, method=AdminHoursEntryMethod.QR_SCAN):
    """A session forgotten for a day and closed at its two-hour limit."""
    category = AdminHoursCategory(
        organization_id=member.organization_id,
        name=f"Filing {uuid.uuid4().hex[:6]}",
        is_active=True,
        max_hours_per_session=2.0,
    )
    db.add(category)
    await db.flush()
    start = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(hours=26)
    entry = AdminHoursEntry(
        organization_id=member.organization_id,
        user_id=member.id,
        category_id=category.id,
        clock_in_at=start,
        description="Sorting the files",
        entry_method=method,
        status=AdminHoursEntryStatus.ACTIVE,
    )
    db.add(entry)
    await db.flush()
    await AdminHoursService(db).clock_out(entry.id, member.id, member.organization_id)
    return entry


async def _edit(db, member, entry, **changes):
    edited, _ = await AdminHoursService(db).edit_own_entry(
        entry.id, member.organization_id, member.id, **changes
    )
    return edited


async def _as_reviewed(db, member):
    entries, _ = await AdminHoursService(db).list_all_entries(
        organization_id=member.organization_id
    )
    return entries[0]


async def test_the_member_cannot_erase_or_hide_what_happened(db_session, member):
    entry = await _closed(db_session, member)
    assert entry.description == "Sorting the files"

    await _edit(
        db_session,
        member,
        entry,
        clock_out_at=entry.clock_in_at + timedelta(hours=20),
        description="",
    )

    shown = await _as_reviewed(db_session, member)
    assert shown["duration_minutes"] == 1200
    assert shown["description"] is None
    assert shown["system_note"] == "Auto-closed: exceeded 2.0h session limit"
    assert shown["times_changed_by_member"] is True


async def test_a_new_description_alone_is_not_a_time_change(db_session, member):
    entry = await _closed(db_session, member)

    await _edit(
        db_session,
        member,
        entry,
        clock_in_at=entry.clock_in_at,
        clock_out_at=entry.clock_out_at,
        description="Sorting and scanning",
    )

    assert (await _as_reviewed(db_session, member))["times_changed_by_member"] is False


async def test_putting_the_times_back_does_not_clear_the_mark(db_session, member):
    entry = await _closed(db_session, member)
    end = entry.clock_out_at

    await _edit(db_session, member, entry, clock_out_at=end + timedelta(hours=1))
    await _edit(db_session, member, entry, clock_out_at=end)

    assert (await _as_reviewed(db_session, member))["times_changed_by_member"] is True


async def test_an_entry_typed_in_by_hand_has_nothing_to_mark(db_session, member):
    entry = await _closed(db_session, member, AdminHoursEntryMethod.MANUAL)

    await _edit(
        db_session,
        member,
        entry,
        clock_out_at=entry.clock_in_at + timedelta(hours=1),
    )

    assert (await _as_reviewed(db_session, member))["times_changed_by_member"] is False


async def test_an_officers_correction_is_not_the_members(db_session, member):
    entry = await _closed(db_session, member)

    await AdminHoursService(db_session).edit_pending_entry(
        entry.id,
        member.organization_id,
        member.id,
        clock_out_at=entry.clock_in_at + timedelta(hours=1),
    )

    assert (await _as_reviewed(db_session, member))["times_changed_by_member"] is False


async def test_the_export_carries_both(db_session, member):
    entry = await _closed(db_session, member)
    await _edit(
        db_session, member, entry, clock_out_at=entry.clock_in_at + timedelta(hours=3)
    )

    text = await AdminHoursService(db_session).export_entries_csv(
        organization_id=member.organization_id
    )

    (row,) = csv.DictReader(io.StringIO(text))
    assert row["Description"] == "Sorting the files"
    assert row["System Note"] == "Auto-closed: exceeded 2.0h session limit"
    assert row["Times Changed By Member"] == "Yes"


@pytest.mark.parametrize("moved", [False, True])
async def test_changing_filler_times_makes_them_real(db_session, member, moved):
    """Saving the form without touching the times says nothing about them."""
    entry = await _closed(db_session, member, AdminHoursEntryMethod.IMPORT)
    entry.times_assumed = True
    await db_session.flush()
    start, end = entry.clock_in_at, entry.clock_out_at
    if moved:
        start += timedelta(minutes=30)

    edited = await _edit(db_session, member, entry, clock_in_at=start, clock_out_at=end)

    assert edited.times_assumed is (not moved)
