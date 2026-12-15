"""
Integration tests for the event lifecycle.

Covers:
  - Event CRUD (create, read, update, list, delete, duplicate, publish)
  - RSVP lifecycle (create, update, list, waitlisting)
  - Attendance tracking (check-in, manager add, finalize)
  - Full end-to-end lifecycle (draft -> publish -> RSVP -> check-in -> finalize)
"""

import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.events import get_event
from app.models.event import EventRSVP, RSVPStatus
from app.schemas.event import EventCreate, EventUpdate, RSVPCreate
from app.services import file_storage_service
from app.services.event_service import EventService
from tests.waiver_request_support import load

pytestmark = [pytest.mark.integration]


# ── Helpers ──────────────────────────────────────────────────────────


def _uid() -> str:
    return str(uuid.uuid4())


def _future_start() -> datetime:
    """Return a start datetime 24 hours from now (UTC)."""
    return datetime.now(timezone.utc) + timedelta(hours=24)


def _future_end() -> datetime:
    """Return an end datetime 26 hours from now (UTC)."""
    return datetime.now(timezone.utc) + timedelta(hours=26)


def _make_event_create(
    title: str = "Test Event",
    event_type: str = "business_meeting",
    is_draft: bool = False,
    requires_rsvp: bool = False,
    max_attendees: int | None = None,
    **overrides,
) -> EventCreate:
    """Build an EventCreate schema with sensible defaults."""
    start = overrides.pop("start_datetime", _future_start())
    end = overrides.pop("end_datetime", _future_end())

    rsvp_deadline = None
    if requires_rsvp:
        rsvp_deadline = overrides.pop("rsvp_deadline", start - timedelta(hours=1))

    return EventCreate(
        title=title,
        event_type=event_type,
        start_datetime=start,
        end_datetime=end,
        is_draft=is_draft,
        requires_rsvp=requires_rsvp,
        rsvp_deadline=rsvp_deadline,
        max_attendees=max_attendees,
        **overrides,
    )


@pytest.fixture
async def setup_org_and_users(db_session: AsyncSession):
    """Create a minimal organization and two users for event tests."""
    org_id = _uid()
    user_id = _uid()
    user2_id = _uid()

    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, :name, :otype, :slug, :tz)"
        ),
        {
            "id": org_id,
            "name": "Test Dept",
            "otype": "fire_department",
            "slug": f"test-{org_id[:8]}",
            "tz": "UTC",
        },
    )
    for uid, uname, fn, ln in [
        (user_id, "jsmith", "John", "Smith"),
        (user2_id, "jdoe", "Jane", "Doe"),
    ]:
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) "
                "VALUES (:id, :org, :un, :fn, :ln, :em, :pw, 'active')"
            ),
            {
                "id": uid,
                "org": org_id,
                "un": uname,
                "fn": fn,
                "ln": ln,
                "em": f"{uname}@test.com",
                "pw": "hashed",
            },
        )
    await db_session.flush()
    return org_id, user_id, user2_id


# ── Event CRUD Tests ────────────────────────────────────────────────


class TestEventCRUD:

    async def test_create_event(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = EventService(db_session)

        event_data = _make_event_create(
            title="Monthly Meeting",
            event_type="business_meeting",
            description="All-hands meeting",
            location="Station 1",
        )

        event = await svc.create_event(
            event_data=event_data,
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        assert event is not None
        assert event.title == "Monthly Meeting"
        assert event.event_type.value == "business_meeting"
        assert event.description == "All-hands meeting"
        assert event.location == "Station 1"
        assert event.organization_id == org_id
        assert event.created_by == user_id
        assert event.is_cancelled is False

    async def test_list_events_by_type(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = EventService(db_session)

        await svc.create_event(
            event_data=_make_event_create(
                title="Meeting", event_type="business_meeting"
            ),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )
        await svc.create_event(
            event_data=_make_event_create(title="Drill", event_type="training"),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        meetings = await svc.list_events(
            organization_id=uuid.UUID(org_id),
            event_type="business_meeting",
        )
        assert len(meetings) == 1
        assert meetings[0]["event"].title == "Meeting"

        trainings = await svc.list_events(
            organization_id=uuid.UUID(org_id),
            event_type="training",
        )
        assert len(trainings) == 1
        assert trainings[0]["event"].title == "Drill"

    async def test_update_event(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = EventService(db_session)

        event = await svc.create_event(
            event_data=_make_event_create(title="Original Title"),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        updated = await svc.update_event(
            event_id=uuid.UUID(event.id),
            organization_id=uuid.UUID(org_id),
            event_data=EventUpdate(
                title="Updated Title",
                description="New description",
                location="Conference Room B",
            ),
            updated_by=uuid.UUID(user_id),
        )

        assert updated is not None
        assert updated.title == "Updated Title"
        assert updated.description == "New description"
        assert updated.location == "Conference Room B"

    async def test_publish_draft_event(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = EventService(db_session)

        event = await svc.create_event(
            event_data=_make_event_create(title="Draft Event", is_draft=True),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )
        assert event.is_draft is True

        published = await svc.publish_event(
            event_id=uuid.UUID(event.id),
            organization_id=uuid.UUID(org_id),
        )
        assert published is not None
        assert published.is_draft is False

    async def test_delete_event(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = EventService(db_session)

        event = await svc.create_event(
            event_data=_make_event_create(title="To Delete"),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        deleted = await svc.delete_event(
            event_id=uuid.UUID(event.id),
            organization_id=uuid.UUID(org_id),
        )
        assert deleted is True

        events = await svc.list_events(organization_id=uuid.UUID(org_id))
        assert all(e["event"].id != event.id for e in events)

    async def test_duplicate_event(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = EventService(db_session)

        # The real attachment shape the upload endpoint writes, under this
        # org's own subtree. The fixture used to carry an invented
        # {"name", "url"} pair with no file_path — a shape nothing in the app
        # writes and nothing reads (both the download endpoint and the
        # frontend's EventAttachment type require file_path), and one the
        # EV-17 org-scoping guard now refuses on the way in.
        attachment = {
            "id": "a1b2c3d4",
            "file_name": "agenda.pdf",
            "file_path": os.path.join(
                file_storage_service.UPLOADS_ROOT,
                org_id,
                "event-attachments",
                "11111111-1111-1111-1111-111111111111",
                "a1b2c3d4.pdf",
            ),
        }

        original = await svc.create_event(
            event_data=_make_event_create(
                title="Original Event",
                event_type="social",
                description="Party",
                location="Firehouse",
                allow_guests=True,
                reminder_schedule=[168, 24, 1],
                reminder_target="all",
                check_in_window_type="window",
                check_in_minutes_before=45,
                check_in_minutes_after=20,
                require_checkout=True,
                allow_guest_check_in=True,
                guest_check_in_creates_prospect=True,
                custom_category="Community",
                custom_fields={
                    "dress_code": "uniform",
                    "reminders_sent": [24],
                    "validation_notification_sent": True,
                },
                attachments=[attachment],
            ),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        duplicate = await svc.duplicate_event(
            event_id=uuid.UUID(original.id),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        assert duplicate is not None
        assert duplicate.id != original.id
        assert duplicate.title == original.title
        assert duplicate.event_type == original.event_type
        assert duplicate.description == original.description
        assert duplicate.location == original.location
        assert duplicate.allow_guests is True
        assert duplicate.reminder_schedule == [168, 24, 1]
        assert duplicate.reminder_target == "all"
        assert duplicate.check_in_window_type == original.check_in_window_type
        assert duplicate.check_in_minutes_before == 45
        assert duplicate.check_in_minutes_after == 20
        assert duplicate.require_checkout is True
        assert duplicate.allow_guest_check_in is True
        assert duplicate.guest_check_in_creates_prospect is True
        assert duplicate.custom_category == "Community"
        assert duplicate.custom_fields == {"dress_code": "uniform"}
        assert duplicate.attachments == [attachment]
        assert duplicate.is_cancelled is False


# ── RSVP Tests ──────────────────────────────────────────────────────


class TestEventRSVP:

    async def test_create_rsvp_going(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = EventService(db_session)

        event = await svc.create_event(
            event_data=_make_event_create(
                title="RSVP Event",
                requires_rsvp=True,
            ),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        rsvp, err = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(status="going"),
            organization_id=uuid.UUID(org_id),
        )

        assert err is None
        assert rsvp is not None
        assert rsvp.status.value == "going"
        assert rsvp.event_id == event.id
        assert rsvp.user_id == user_id

    async def test_update_rsvp_status(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = EventService(db_session)

        event = await svc.create_event(
            event_data=_make_event_create(
                title="RSVP Update Event",
                requires_rsvp=True,
            ),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        rsvp, err = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(status="going"),
            organization_id=uuid.UUID(org_id),
        )
        assert err is None
        assert rsvp.status.value == "going"

        updated_rsvp, err = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(status="not_going"),
            organization_id=uuid.UUID(org_id),
        )
        assert err is None
        assert updated_rsvp is not None
        assert updated_rsvp.status.value == "not_going"

    async def test_update_preserves_omitted_accommodation_fields(
        self, db_session, setup_org_and_users
    ):
        """An edit that doesn't touch dietary/accessibility must not wipe them.

        The RSVP modal can't show their current value back to the member (PHI,
        and the event detail response is cacheable), so it always resubmits
        them blank/omitted. Before this fix, the update path applied a full
        `model_dump()` over the existing row, so any unrelated edit (here,
        guest_count) silently deleted real accommodation data.
        """
        org_id, user_id, _ = setup_org_and_users
        svc = EventService(db_session)

        event = await svc.create_event(
            event_data=_make_event_create(
                title="Accommodation Event",
                requires_rsvp=True,
                allow_guests=True,
                # Since 2026-12-02 only an event that asks keeps a dietary
                # answer; this test is about an edit preserving one.
                ask_dietary_restrictions=True,
            ),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        rsvp, err = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(
                status="going",
                dietary_restrictions="peanut allergy",
                accessibility_needs="wheelchair access",
            ),
            organization_id=uuid.UUID(org_id),
        )
        assert err is None
        assert rsvp.dietary_restrictions == "peanut allergy"
        assert rsvp.accessibility_needs == "wheelchair access"

        # Simulates the modal resubmitting after the member only changed
        # guest_count — dietary_restrictions/accessibility_needs are not set
        # on this RSVPCreate, so they must be left alone rather than reset to
        # their None default.
        updated_rsvp, err = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(status="going", guest_count=1),
            organization_id=uuid.UUID(org_id),
        )
        assert err is None
        assert updated_rsvp.guest_count == 1
        assert updated_rsvp.dietary_restrictions == "peanut allergy"
        assert updated_rsvp.accessibility_needs == "wheelchair access"

        # An explicit empty string IS a real edit and must clear the field —
        # exclude_unset only protects a field the client never mentioned.
        cleared_rsvp, err = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(status="going", dietary_restrictions=""),
            organization_id=uuid.UUID(org_id),
        )
        assert err is None
        assert cleared_rsvp.dietary_restrictions == ""
        assert cleared_rsvp.accessibility_needs == "wheelchair access"

    async def test_partial_update_uses_the_stored_guest_count_for_capacity(
        self, db_session, setup_org_and_users
    ):
        """Omitting guest_count on an update must not evade capacity checks.

        EV-21's exclude_unset=True fix means an omitted guest_count now
        genuinely leaves the stored value alone rather than resetting it to
        0 — correct for the DB write, but every guest/capacity check
        (allow_guests, party size, the waitlist decision) originally kept
        reading the raw, still-zero-defaulting `rsvp_data.guest_count`
        instead of what would actually end up on the row (EV-25, found by
        Codex reviewing EV-21). A waitlisted three-seat party resubmitting
        `{"status": "going"}` — omitting guest_count entirely — would
        therefore be evaluated as a one-seat party and wrongly promoted,
        while the row silently kept its real three-seat guest_count,
        oversubscribing the event.
        """
        org_id, user_id, user2_id = setup_org_and_users
        svc = EventService(db_session)

        event = await svc.create_event(
            event_data=_make_event_create(
                title="Tight Capacity Event",
                requires_rsvp=True,
                allow_guests=True,
                max_attendees=5,
            ),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        # Fills 3 of 5 seats, leaving room for a 2-seat party but not a 3-seat one.
        _, err = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(status="going", guest_count=2),
            organization_id=uuid.UUID(org_id),
        )
        assert err is None

        # A third user's 3-seat party (self + 2 guests) doesn't fit the
        # remaining 2 seats, so it is correctly auto-waitlisted.
        waitlisted_rsvp, err = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user2_id),
            rsvp_data=RSVPCreate(status="going", guest_count=2),
            organization_id=uuid.UUID(org_id),
        )
        assert err is None
        assert waitlisted_rsvp.status.value == "waitlisted"
        assert waitlisted_rsvp.guest_count == 2

        # The member resubmits without touching guest_count at all — exactly
        # the shape the RSVP modal never sends (it always includes
        # guest_count), but a bare API client could. The stored party is
        # still 3 seats; it must not be promoted into the 2-seat gap.
        resubmitted_rsvp, err = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user2_id),
            rsvp_data=RSVPCreate(status="going"),
            organization_id=uuid.UUID(org_id),
        )
        assert err is None
        assert resubmitted_rsvp.status.value == "waitlisted"
        # The real party size survives the partial update untouched.
        assert resubmitted_rsvp.guest_count == 2

    async def test_multiple_rsvps(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = EventService(db_session)

        event = await svc.create_event(
            event_data=_make_event_create(
                title="Multi-RSVP Event",
                requires_rsvp=True,
            ),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        rsvp1, err1 = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(status="going"),
            organization_id=uuid.UUID(org_id),
        )
        assert err1 is None

        rsvp2, err2 = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user2_id),
            rsvp_data=RSVPCreate(status="going"),
            organization_id=uuid.UUID(org_id),
        )
        assert err2 is None

        rsvps = await svc.list_event_rsvps(
            event_id=uuid.UUID(event.id),
            organization_id=uuid.UUID(org_id),
        )
        assert len(rsvps) == 2

    async def test_rsvp_listing_reports_the_credited_check_in(
        self, db_session, setup_org_and_users
    ):
        """The Edit Times dialog pre-fills what the backend credits.

        An override is never clamped to the scheduled start, so a dialog that
        pre-filled the raw early tap turned an unchanged save into forty
        credited minutes in the parking lot.
        """
        from app.api.v1.endpoints.events import _build_rsvp_response

        org_id, user_id, _user2_id = setup_org_and_users
        svc = EventService(db_session)
        event = await svc.create_event(
            event_data=_make_event_create(title="Early Tap Drill"),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )
        rsvp, err = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(status="going"),
            organization_id=uuid.UUID(org_id),
        )
        assert err is None
        start = event.start_datetime.replace(tzinfo=timezone.utc)
        rsvp.checked_in = True
        rsvp.checked_in_at = start - timedelta(minutes=40)
        await db_session.flush()
        # A fresh request: nothing from the setup is left in the session.
        db_session.expunge_all()

        rsvps = await svc.list_event_rsvps(
            event_id=uuid.UUID(event.id),
            organization_id=uuid.UUID(org_id),
        )
        listed = rsvps[0]
        response = _build_rsvp_response(listed, user=listed.user, event=listed.event)

        assert response.credited_check_in_at is not None
        assert response.credited_check_in_at.replace(tzinfo=timezone.utc) == start
        assert response.checked_in_at.replace(tzinfo=timezone.utc) == start - (
            timedelta(minutes=40)
        )

    async def test_rsvp_listing_reports_a_one_time_correction_as_credited(
        self, db_session, setup_org_and_users
    ):
        """A correction to one time stores no minutes; the roster reports the
        minutes finalize will credit, not the tapped duration it corrected."""
        from app.api.v1.endpoints.events import _build_rsvp_response

        org_id, user_id, _user2_id = setup_org_and_users
        svc = EventService(db_session)
        event = await svc.create_event(
            event_data=_make_event_create(title="Corrected Check-out Drill"),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )
        rsvp, err = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(status="going"),
            organization_id=uuid.UUID(org_id),
        )
        assert err is None
        start = event.start_datetime.replace(tzinfo=timezone.utc)
        rsvp.checked_in = True
        rsvp.checked_in_at = start
        rsvp.checked_out_at = start + timedelta(minutes=90)
        rsvp.attendance_duration_minutes = 90
        rsvp.override_check_out_at = start + timedelta(minutes=60)
        await db_session.flush()
        db_session.expunge_all()

        rsvps = await svc.list_event_rsvps(
            event_id=uuid.UUID(event.id),
            organization_id=uuid.UUID(org_id),
        )
        listed = rsvps[0]
        response = _build_rsvp_response(listed, user=listed.user, event=listed.event)

        assert response.override_duration_minutes is None
        assert response.attendance_duration_minutes == 90
        assert response.credited_duration_minutes == 60

    async def test_rsvp_waitlist_when_full(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = EventService(db_session)

        event = await svc.create_event(
            event_data=_make_event_create(
                title="Limited Event",
                requires_rsvp=True,
                max_attendees=1,
            ),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        rsvp1, err1 = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(status="going"),
            organization_id=uuid.UUID(org_id),
        )
        assert err1 is None
        assert rsvp1.status.value == "going"

        rsvp2, err2 = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user2_id),
            rsvp_data=RSVPCreate(status="going"),
            organization_id=uuid.UUID(org_id),
        )
        assert err2 is None
        assert rsvp2.status.value == "waitlisted"

    async def test_automatic_promotion_appears_in_rsvp_history(
        self, db_session, setup_org_and_users
    ):
        """W19-3: a decline that frees a seat promotes the waitlisted member,
        and RSVP Activity shows that move as automatic rather than as the
        member's own change."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = EventService(db_session)
        event = await svc.create_event(
            event_data=_make_event_create(
                title="One Seat", requires_rsvp=True, max_attendees=1
            ),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )
        for uid in (user_id, user2_id):
            await svc.create_or_update_rsvp(
                event_id=uuid.UUID(event.id),
                user_id=uuid.UUID(uid),
                rsvp_data=RSVPCreate(status="going"),
                organization_id=uuid.UUID(org_id),
            )
        await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(status="not_going"),
            organization_id=uuid.UUID(org_id),
        )

        history = await svc.get_rsvp_history(
            event_id=uuid.UUID(event.id), organization_id=uuid.UUID(org_id)
        )
        promoted = [
            h
            for h in history
            if h["user_id"] == user2_id and h["old_status"] == "waitlisted"
        ]
        assert len(promoted) == 1
        assert promoted[0]["new_status"] == "going"
        assert promoted[0]["is_automatic"] is True
        assert promoted[0]["changed_by"] is None
        assert all(not h["is_automatic"] for h in history if h is not promoted[0])

    async def test_resubmitting_a_waitlisted_rsvp_cannot_jump_the_queue(
        self, db_session, setup_org_and_users
    ):
        """EV-24: editing an already-waitlisted RSVP (e.g. its notes) must not
        promote it ahead of an earlier-queued party, even when its own smaller
        party happens to fit the current gap.

        Reproduces the exact scenario from the finding: two seats are free,
        the head of the queue needs three (too big to fit yet), and a member
        further back with a one-person party resubmits without changing
        anything. Before the fix, the bare capacity check let the smaller
        party through because it only asked "does *my* party fit" — never
        "is anyone ahead of me". promote_from_waitlist itself never does
        this (it always fetches the earliest fitting row first), so this
        write path has to honor the same order.
        """
        org_id, user_id, user2_id = setup_org_and_users
        user3_id = _uid()
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) "
                "VALUES (:id, :org, :un, :fn, :ln, :em, :pw, 'active')"
            ),
            {
                "id": user3_id,
                "org": org_id,
                "un": "bwilson",
                "fn": "Bob",
                "ln": "Wilson",
                "em": "bwilson@test.com",
                "pw": "hashed",
            },
        )
        await db_session.flush()

        svc = EventService(db_session)
        event = await svc.create_event(
            event_data=_make_event_create(
                title="Contested Waitlist Event",
                requires_rsvp=True,
                max_attendees=3,
                allow_guests=True,
            ),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        # user1 takes the whole roster with a party of three.
        rsvp1, err1 = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(status="going", guest_count=2),
            organization_id=uuid.UUID(org_id),
        )
        assert err1 is None
        assert rsvp1.status.value == "going"

        # user2 (the eventual head of the queue) also needs three seats and
        # is waitlisted -- queued first.
        rsvp2, err2 = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user2_id),
            rsvp_data=RSVPCreate(status="going", guest_count=2),
            organization_id=uuid.UUID(org_id),
        )
        assert err2 is None
        assert rsvp2.status.value == "waitlisted"

        # user3 asks for a single seat while the roster is still full and is
        # waitlisted too -- queued second, behind user2.
        rsvp3, err3 = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user3_id),
            rsvp_data=RSVPCreate(status="going"),
            organization_id=uuid.UUID(org_id),
        )
        assert err3 is None
        assert rsvp3.status.value == "waitlisted"

        # Force the two waitlisted rows' queue order deterministically, since
        # both were inserted within the same test and MySQL's clock
        # resolution should not be what this test depends on.
        await db_session.execute(
            text(
                "UPDATE event_rsvps SET responded_at = :ts "
                "WHERE user_id = :uid AND event_id = :eid"
            ),
            {
                "ts": datetime.now(timezone.utc) - timedelta(minutes=10),
                "uid": user2_id,
                "eid": event.id,
            },
        )
        await db_session.execute(
            text(
                "UPDATE event_rsvps SET responded_at = :ts "
                "WHERE user_id = :uid AND event_id = :eid"
            ),
            {
                "ts": datetime.now(timezone.utc) - timedelta(minutes=5),
                "uid": user3_id,
                "eid": event.id,
            },
        )
        await db_session.flush()

        # user1 shrinks their own party down to one, freeing two seats. This
        # triggers the automatic promotion loop, which correctly refuses to
        # promote user2 (still too big for a two-seat gap) and leaves both
        # waitlisted -- exactly the "two seats free" precondition the finding
        # describes.
        rsvp1_again, err1b = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(status="going", guest_count=0),
            organization_id=uuid.UUID(org_id),
        )
        assert err1b is None
        assert rsvp1_again.status.value == "going"

        # user2 must still be waitlisted -- promotion correctly skipped them,
        # since a party of three does not fit a two-seat gap.
        rsvp2_check = await db_session.execute(
            text(
                "SELECT status FROM event_rsvps WHERE user_id = :uid AND event_id = :eid"
            ),
            {"uid": user2_id, "eid": event.id},
        )
        assert rsvp2_check.scalar_one() == "waitlisted"

        # user3 resubmits their own already-waitlisted RSVP without changing
        # anything meaningful. Their one-seat party fits the two-seat gap on
        # its own, but user2 is still queued ahead of them and is
        # ever-admissible (three fits the event's own cap of three) -- so
        # this must NOT be promoted to "going" out of turn.
        rsvp3_again, err3b = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user3_id),
            rsvp_data=RSVPCreate(status="going"),
            organization_id=uuid.UUID(org_id),
        )
        assert err3b is None
        assert rsvp3_again.status.value == "waitlisted"

    async def test_tied_responded_at_uses_id_as_a_consistent_tiebreaker(
        self, db_session, setup_org_and_users
    ):
        """Codex review of PR #2451 (EV-24 follow-up): production MySQL
        stores responded_at as a second-precision DATETIME, so two RSVPs
        queued within the same second tie on that column alone -- routine,
        not a rare edge case (the test above sidesteps it by assigning
        distinct timestamps on purpose). Before this fix, the admission
        guard's bare "<" comparison found neither tied row "earlier" than
        the other, so a tied row could resubmit and jump the queue
        regardless of which one promote_from_waitlist would actually
        promote first. The fix adds `id` as a second, deterministic sort key
        everywhere responded_at is compared or ordered, so a tie resolves
        the same way in the guard and in promotion.
        """
        org_id, user_id, user2_id = setup_org_and_users
        user3_id = _uid()
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) "
                "VALUES (:id, :org, :un, :fn, :ln, :em, :pw, 'active')"
            ),
            {
                "id": user3_id,
                "org": org_id,
                "un": "ctied",
                "fn": "Casey",
                "ln": "Tied",
                "em": "ctied@test.com",
                "pw": "hashed",
            },
        )
        await db_session.flush()

        svc = EventService(db_session)
        event = await svc.create_event(
            event_data=_make_event_create(
                title="Tied Waitlist Event",
                requires_rsvp=True,
                max_attendees=3,
                allow_guests=True,
            ),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        # user1 takes the whole roster with a party of three.
        rsvp1, err1 = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(status="going", guest_count=2),
            organization_id=uuid.UUID(org_id),
        )
        assert err1 is None
        assert rsvp1.status.value == "going"

        # user2 and user3 both RSVP while the roster is full and are both
        # waitlisted.
        rsvp2, err2 = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user2_id),
            rsvp_data=RSVPCreate(status="going"),
            organization_id=uuid.UUID(org_id),
        )
        assert err2 is None
        assert rsvp2.status.value == "waitlisted"

        rsvp3, err3 = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user3_id),
            rsvp_data=RSVPCreate(status="going"),
            organization_id=uuid.UUID(org_id),
        )
        assert err3 is None
        assert rsvp3.status.value == "waitlisted"

        # Tie the two waitlisted rows' responded_at exactly, and assign the
        # "needs three seats, doesn't fit a two-seat gap" party to whichever
        # id sorts first. id order is a random UUID, not creation order, so
        # the pairing has to be read back from the actual rows rather than
        # assumed.
        # microsecond=0: the column is a second-precision DATETIME, so MySQL
        # truncates on storage. A later query re-fetches this same row by id
        # only (not full entities) and so reads the truncated DB value
        # directly -- if the in-memory tied_at still carried microseconds it
        # would compare as strictly *greater* than the truncated stored
        # value, an artificial inequality that has nothing to do with the
        # tiebreaker this test means to exercise.
        tied_at = (datetime.now(timezone.utc) - timedelta(minutes=10)).replace(
            microsecond=0
        )
        order = await db_session.execute(
            text(
                "SELECT user_id FROM event_rsvps "
                "WHERE event_id = :eid AND user_id IN (:u2, :u3) ORDER BY id ASC"
            ),
            {"eid": event.id, "u2": user2_id, "u3": user3_id},
        )
        ahead_user_id, behind_user_id = [row[0] for row in order.fetchall()]
        ahead_rsvp = rsvp2 if str(rsvp2.user_id) == ahead_user_id else rsvp3
        behind_rsvp_row = rsvp3 if ahead_rsvp is rsvp2 else rsvp2

        # Both guest_count and responded_at are set through the already-
        # loaded ORM objects, never raw SQL: both create_or_update_rsvp's own
        # later re-fetch and promote_from_waitlist re-read inside this same
        # transaction, and a raw UPDATE would leave these objects' cached
        # attributes stale in the session's identity map (the same gotcha
        # get_shift_by_id's populate_existing works around) -- silently
        # comparing against each row's original, pre-tie creation timestamp
        # instead of the tie this test means to set up.
        ahead_rsvp.guest_count = 2
        ahead_rsvp.responded_at = tied_at
        behind_rsvp_row.guest_count = 0
        behind_rsvp_row.responded_at = tied_at
        await db_session.flush()

        # user1 shrinks their own party down to one, freeing two seats --
        # same precondition as the distinct-timestamp test above, but now
        # the two waitlisted rows are exactly tied.
        rsvp1_again, err1b = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(status="going", guest_count=0),
            organization_id=uuid.UUID(org_id),
        )
        assert err1b is None
        assert rsvp1_again.status.value == "going"

        # The tiebroken-ahead (id-first) row still needs three seats and
        # does not fit a two-seat gap, so automatic promotion correctly
        # skips it and it stays waitlisted.
        ahead_check = await db_session.execute(
            text(
                "SELECT status FROM event_rsvps "
                "WHERE user_id = :uid AND event_id = :eid"
            ),
            {"uid": ahead_user_id, "eid": event.id},
        )
        assert ahead_check.scalar_one() == "waitlisted"

        # The tiebroken-behind row resubmits its own already-waitlisted RSVP
        # unchanged. Its own one-seat party fits the two-seat gap, but the
        # tiebroken-ahead row is -- by the same tiebreaker -- still queued
        # ahead of it and is ever-admissible (three fits the event's own cap
        # of three). Before the fix, the bare "<" on a tied timestamp found
        # no row "earlier" than the resubmission, so this slipped through;
        # it must not.
        behind_rsvp, behind_err = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(behind_user_id),
            rsvp_data=RSVPCreate(status="going"),
            organization_id=uuid.UUID(org_id),
        )
        assert behind_err is None
        assert behind_rsvp.status.value == "waitlisted"


# ── Attendance Tests ────────────────────────────────────────────────


class TestEventAttendance:

    async def test_event_detail_distinguishes_check_in_and_checkout(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, other_id = setup_org_and_users
        event = await EventService(db_session).create_event(
            event_data=_make_event_create(),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )
        now = datetime.now(timezone.utc)
        rsvp = EventRSVP(
            organization_id=org_id,
            event_id=event.id,
            user_id=user_id,
            status=RSVPStatus.GOING,
            checked_in=False,
            override_check_out_at=now,
        )
        db_session.add(rsvp)
        await db_session.flush()

        member = await load(db_session, user_id)
        other = await load(db_session, other_id)
        event_id = uuid.UUID(event.id)
        checkout_only = await get_event(event_id, db=db_session, current_user=member)
        assert checkout_only.user_attended is False
        assert checkout_only.user_checked_out is False

        rsvp.override_check_out_at = None
        rsvp.checked_in = True
        rsvp.checked_in_at = now
        await db_session.flush()

        checked_in = await get_event(event_id, db=db_session, current_user=member)
        assert checked_in.user_attended is True
        assert checked_in.user_checked_out is False

        rsvp.checked_out_at = now + timedelta(minutes=30)
        await db_session.flush()

        checked_out = await get_event(event_id, db=db_session, current_user=member)
        assert checked_out.user_attended is True
        assert checked_out.user_checked_out is True
        assert (
            await get_event(event_id, db=db_session, current_user=other)
        ).user_checked_out is False

    async def test_check_in_attendee(self, db_session, setup_org_and_users):
        """RSVP then check in within the check-in window."""
        org_id, user_id, _ = setup_org_and_users
        svc = EventService(db_session)

        # Create event that starts NOW so the check-in window is open
        now = datetime.now(timezone.utc)
        event = await svc.create_event(
            event_data=_make_event_create(
                title="Check-In Event",
                requires_rsvp=True,
                start_datetime=now - timedelta(minutes=5),
                end_datetime=now + timedelta(hours=2),
                rsvp_deadline=now - timedelta(minutes=10),
                check_in_window_type="flexible",
            ),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        # RSVP first -- deadline already passed, so insert directly via SQL
        await db_session.execute(
            text(
                "INSERT INTO event_rsvps "
                "(id, organization_id, event_id, user_id, status, guest_count, checked_in) "
                "VALUES (:id, :org, :eid, :uid, 'going', 0, 0)"
            ),
            {
                "id": _uid(),
                "org": org_id,
                "eid": event.id,
                "uid": user_id,
            },
        )
        await db_session.flush()

        checked_in, err = await svc.check_in_attendee(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            organization_id=uuid.UUID(org_id),
        )

        assert err is None
        assert checked_in is not None
        assert checked_in.checked_in is True
        assert checked_in.checked_in_at is not None

    async def test_manager_add_attendee(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = EventService(db_session)

        event = await svc.create_event(
            event_data=_make_event_create(title="Manager Add Event"),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        rsvp, err = await svc.manager_add_attendee(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user2_id),
            organization_id=uuid.UUID(org_id),
            manager_id=uuid.UUID(user_id),
            status="going",
            checked_in=True,
        )

        assert err is None
        assert rsvp is not None
        assert rsvp.user_id == user2_id
        assert rsvp.status.value == "going"
        assert rsvp.checked_in is True

    async def test_finalize_event_attendance(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = EventService(db_session)

        now = datetime.now(timezone.utc)
        event = await svc.create_event(
            event_data=_make_event_create(
                title="Finalize Event",
                start_datetime=now - timedelta(hours=3),
                end_datetime=now - timedelta(hours=1),
            ),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        # Manager adds two attendees as checked in
        await svc.manager_add_attendee(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            organization_id=uuid.UUID(org_id),
            manager_id=uuid.UUID(user_id),
            status="going",
            checked_in=True,
        )
        await svc.manager_add_attendee(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user2_id),
            organization_id=uuid.UUID(org_id),
            manager_id=uuid.UUID(user_id),
            status="going",
            checked_in=True,
        )

        updated_count, err = await svc.finalize_event_attendance(
            event_id=uuid.UUID(event.id),
            organization_id=uuid.UUID(org_id),
        )

        assert err is None
        assert updated_count == 2

    async def test_cannot_check_in_cancelled_event(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, _ = setup_org_and_users
        svc = EventService(db_session)

        event = await svc.create_event(
            event_data=_make_event_create(title="Cancel Me"),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )

        await svc.cancel_event(
            event_id=uuid.UUID(event.id),
            organization_id=uuid.UUID(org_id),
            reason="Test cancellation reason for this event",
        )

        rsvp, err = await svc.check_in_attendee(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            organization_id=uuid.UUID(org_id),
        )

        assert rsvp is None
        assert err is not None
        assert "cancelled" in err.lower()


# ── Full Lifecycle Test ─────────────────────────────────────────────


class TestEventLifecycleFlow:

    async def test_full_event_lifecycle(self, db_session, setup_org_and_users):
        """
        End-to-end: draft -> publish -> RSVP -> check-in -> finalize.
        """
        org_id, user_id, user2_id = setup_org_and_users
        svc = EventService(db_session)

        # 1. Create as draft
        now = datetime.now(timezone.utc)
        event = await svc.create_event(
            event_data=_make_event_create(
                title="Lifecycle Event",
                event_type="business_meeting",
                is_draft=True,
                requires_rsvp=True,
                # start is 20 min out: the RSVP deadline can precede start
                # while staying in the future, and the flexible check-in
                # window (start - 30 min) is already open.
                start_datetime=now + timedelta(minutes=20),
                end_datetime=now + timedelta(hours=2),
                rsvp_deadline=now + timedelta(minutes=10),
                check_in_window_type="flexible",
            ),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
        )
        assert event.is_draft is True

        # Draft should not appear in default listing
        default_list = await svc.list_events(organization_id=uuid.UUID(org_id))
        assert all(e["event"].id != event.id for e in default_list)

        # 2. Publish
        published = await svc.publish_event(
            event_id=uuid.UUID(event.id),
            organization_id=uuid.UUID(org_id),
        )
        assert published.is_draft is False

        # Published event should appear in default listing
        published_list = await svc.list_events(organization_id=uuid.UUID(org_id))
        assert any(e["event"].id == event.id for e in published_list)

        # 3. RSVP
        rsvp1, err = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            rsvp_data=RSVPCreate(status="going"),
            organization_id=uuid.UUID(org_id),
        )
        assert err is None
        assert rsvp1.status.value == "going"

        rsvp2, err = await svc.create_or_update_rsvp(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user2_id),
            rsvp_data=RSVPCreate(status="going"),
            organization_id=uuid.UUID(org_id),
        )
        assert err is None

        # 4. Check-in (flexible window opens 30 minutes before start)
        checked_in, err = await svc.check_in_attendee(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user_id),
            organization_id=uuid.UUID(org_id),
        )
        assert err is None
        assert checked_in.checked_in is True

        checked_in2, err = await svc.check_in_attendee(
            event_id=uuid.UUID(event.id),
            user_id=uuid.UUID(user2_id),
            organization_id=uuid.UUID(org_id),
        )
        assert err is None
        assert checked_in2.checked_in is True

        # 5. Verify stats
        stats = await svc.get_event_stats(
            event_id=uuid.UUID(event.id),
            organization_id=uuid.UUID(org_id),
        )
        assert stats is not None
        assert stats.going_count == 2
        assert stats.checked_in_count == 2

        # 6. Record actual end time (triggers finalize)
        event_after, err = await svc.record_actual_times(
            event_id=uuid.UUID(event.id),
            organization_id=uuid.UUID(org_id),
            actual_start_time=now - timedelta(minutes=5),
            actual_end_time=now + timedelta(hours=1),
        )
        assert err is None
        assert event_after.actual_end_time is not None
