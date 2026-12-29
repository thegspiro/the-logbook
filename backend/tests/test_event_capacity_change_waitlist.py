"""Raising or removing an event's capacity moves its waitlist
(app review B17 pass 10, EV2-78).

``update_event`` and ``update_future_events`` wrote a new ``max_attendees``
and stopped. Members stayed waitlisted beside the seats the change had just
opened, and on an event whose cap was removed they stayed waitlisted for
good: ``promote_from_waitlist`` returned at once for an event with no cap.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from zoneinfo import ZoneInfo

import pytest

from app.models.event import RSVPStatus
from app.schemas.event import EventUpdate
from app.services import event_service
from app.services.event_service import EventService
from tests.signup_lock_support import without_signup_lock

_no_signup_lock = without_signup_lock("event_service")

pytestmark = pytest.mark.unit


@pytest.fixture(autouse=True)
def _no_record_folder(monkeypatch):
    """A retitled event renames its document folder; these mocks have none.

    ``test_record_folder_names.py`` covers the rename against real rows.
    """
    monkeypatch.setattr("app.services.event_service.rename_record_folder", AsyncMock())


def _one(value):
    return MagicMock(scalar_one_or_none=MagicMock(return_value=value))


def _event(max_attendees):
    start = datetime.now(timezone.utc) + timedelta(days=7)
    return SimpleNamespace(
        id="e1",
        title="Awards night",
        organization_id="org-1",
        is_cancelled=False,
        is_draft=False,
        allow_guests=True,
        is_restricted=False,
        custom_fields={},
        attendance_finalized_at=None,
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
        location_id=None,
        rsvp_deadline=None,
        max_attendees=max_attendees,
        updated_by=None,
        updated_at=None,
    )


def _waiting(guest_count=0):
    return SimpleNamespace(
        id="r1",
        user_id="u1",
        status=RSVPStatus.WAITLISTED,
        guest_count=guest_count,
        updated_at=None,
    )


def _db(results):
    db = MagicMock()
    db.get = AsyncMock(return_value=None)
    db.execute = AsyncMock(side_effect=results)
    db.add = MagicMock()
    db.flush = AsyncMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    return db


class TestPromotionOnAnEventWithNoCap:
    async def test_the_member_at_the_head_of_the_queue_is_admitted(self, monkeypatch):
        monkeypatch.setattr(event_service, "NotificationsService", MagicMock())
        waiting = _waiting(guest_count=3)
        service = EventService(_db([_one(_event(None)), _one(waiting)]))
        service._email_waitlist_promotion = AsyncMock()

        promoted = await service.promote_from_waitlist("e1", "org-1")

        assert promoted is waiting
        assert waiting.status == RSVPStatus.GOING

    async def test_nobody_waiting_means_nothing_to_do(self):
        service = EventService(_db([_one(_event(None)), _one(None)]))

        assert await service.promote_from_waitlist("e1", "org-1") is None


class TestAdmitFromWaitlist:
    @staticmethod
    def _service(waiting, promotions):
        db = MagicMock()
        db.get = AsyncMock(return_value=None)
        db.execute = AsyncMock(
            return_value=MagicMock(scalar_one=MagicMock(return_value=waiting))
        )
        service = EventService(db)
        service.promote_from_waitlist = AsyncMock(side_effect=promotions)
        return service

    async def test_promotes_until_the_queue_stops_moving(self):
        service = self._service(5, [_waiting(), _waiting(), None])

        assert await service.admit_from_waitlist("e1", "org-1") == 2
        assert service.promote_from_waitlist.await_count == 3

    async def test_never_promotes_more_often_than_members_were_waiting(self):
        """Each promotion takes one member off the waitlist, so the number
        waiting bounds the loop; a promotion that kept answering yes could
        not turn one save into an endless one."""
        service = self._service(2, lambda *_, **__: _waiting())

        assert await service.admit_from_waitlist("e1", "org-1") == 2
        assert service.promote_from_waitlist.await_count == 2

    async def test_an_empty_waitlist_is_not_touched(self):
        service = self._service(0, [])

        assert await service.admit_from_waitlist("e1", "org-1") == 0
        service.promote_from_waitlist.assert_not_awaited()


@pytest.fixture
def quiet_update(monkeypatch):
    """update_event with everything but the capacity change stubbed out."""
    monkeypatch.setattr(
        event_service,
        "LocationService",
        MagicMock(return_value=MagicMock(lock_room_bookings=AsyncMock())),
    )

    def build(event):
        reread = MagicMock(scalar_one=MagicMock(return_value=event))
        service = EventService(_db([_one(event), reread]))
        service._refuse_orphaning_check_ins = AsyncMock()
        service.event_credits_training = MagicMock(return_value=False)
        service._follow_training_changes = AsyncMock(return_value=None)
        service._follow_event_length = AsyncMock()
        service._reconfirm_waiver_requests_if_moved = AsyncMock(return_value=[])
        service._move_own_staffing = AsyncMock()
        service._send_waiver_notices = AsyncMock()
        service._retry_moved_sheet_waitlists = AsyncMock()
        service.admit_from_waitlist = AsyncMock(return_value=0)
        return service

    return build


class TestUpdateEventMovesTheWaitlist:
    @pytest.mark.parametrize("new_cap", [20, None])
    async def test_a_raised_or_removed_cap_admits_the_waitlist(
        self, quiet_update, new_cap
    ):
        service = quiet_update(_event(10))

        await service.update_event(
            "e1", "org-1", EventUpdate(max_attendees=new_cap), "editor"
        )

        service.db.commit.assert_awaited()
        service.admit_from_waitlist.assert_awaited_once_with("e1", "org-1")

    @pytest.mark.parametrize(
        ("old_cap", "payload"),
        [
            (10, {"max_attendees": 10}),
            (10, {"max_attendees": 5}),
            (10, {"title": "Awards dinner"}),
            (None, {"max_attendees": 10}),
        ],
    )
    async def test_a_save_that_opens_no_seat_leaves_the_waitlist_alone(
        self, quiet_update, old_cap, payload
    ):
        service = quiet_update(_event(old_cap))

        await service.update_event("e1", "org-1", EventUpdate(**payload), "editor")

        service.admit_from_waitlist.assert_not_awaited()

    async def test_allowing_guests_again_admits_the_parties_held_for_them(
        self, quiet_update
    ):
        event = _event(10)
        event.allow_guests = False
        service = quiet_update(event)

        await service.update_event(
            "e1", "org-1", EventUpdate(allow_guests=True), "editor"
        )

        service.admit_from_waitlist.assert_awaited_once_with("e1", "org-1")

    async def test_the_event_is_reread_with_its_room_after_admission(
        self, quiet_update
    ):
        """A promotion re-reads the event row with populate_existing and no
        relationships, which unloads location_obj on the object the endpoint
        then serializes. The save hands back a re-read that loads it."""
        service = quiet_update(_event(10))

        await service.update_event(
            "e1", "org-1", EventUpdate(max_attendees=20), "editor"
        )

        reread = service.db.execute.await_args_list[1].args[0]
        loaded = {
            str(element) for option in reread._with_options for element in option.path
        }
        assert "Event.location_obj" in loaded

    async def test_a_draft_s_waitlist_waits_for_it_to_be_published(self, quiet_update):
        draft = _event(10)
        draft.is_draft = True
        service = quiet_update(draft)

        await service.update_event(
            "e1", "org-1", EventUpdate(max_attendees=20), "editor"
        )

        service.admit_from_waitlist.assert_not_awaited()

    async def test_an_event_that_has_ended_admits_nobody(self, quiet_update):
        over = _event(10)
        over.start_datetime = datetime.now(timezone.utc) - timedelta(hours=5)
        over.end_datetime = datetime.now(timezone.utc) - timedelta(hours=3)
        service = quiet_update(over)

        await service.update_event(
            "e1", "org-1", EventUpdate(max_attendees=20), "editor"
        )

        service.admit_from_waitlist.assert_not_awaited()


class TestSeriesEditMovesEachWaitlist:
    async def test_only_occurrences_whose_cap_opened_are_admitted(self):
        anchor, later = _event(10), _event(10)
        later.id = "e2"
        already_open = _event(None)
        already_open.id = "e3"
        draft = _event(10)
        draft.id, draft.is_draft = "e4", True
        occurrences = [anchor, later, already_open, draft]
        for occurrence in occurrences:
            occurrence.recurrence_parent_id = None
            occurrence.event_type = "social"
        series = MagicMock()
        series.scalars.return_value.all.return_value = occurrences
        service = EventService(_db([_one(anchor), series]))
        service.event_credits_training = MagicMock(return_value=False)
        service._follow_training_changes = AsyncMock(return_value=None)
        service._reconfirm_waiver_requests_if_moved = AsyncMock(return_value=[])
        service._reverse_pipeline_after_commit = AsyncMock()
        service._send_waiver_notices = AsyncMock()
        service._retry_moved_sheet_waitlists = AsyncMock()
        service.admit_from_waitlist = AsyncMock(return_value=0)

        updated = await service.update_future_events(
            "e1", "org-1", EventUpdate(max_attendees=20), "editor"
        )

        assert updated == 4
        assert [call.args for call in service.admit_from_waitlist.await_args_list] == [
            ("e1", "org-1"),
            ("e2", "org-1"),
        ]

    async def test_allowing_guests_again_reaches_each_occurrence(self):
        occurrences = [_event(10), _event(10)]
        occurrences[1].id = "e2"
        for occurrence in occurrences:
            occurrence.allow_guests = False
            occurrence.recurrence_parent_id = None
            occurrence.event_type = "social"
        series = MagicMock()
        series.scalars.return_value.all.return_value = occurrences
        service = EventService(_db([_one(occurrences[0]), series]))
        service.event_credits_training = MagicMock(return_value=False)
        service._follow_training_changes = AsyncMock(return_value=None)
        service._reconfirm_waiver_requests_if_moved = AsyncMock(return_value=[])
        service._reverse_pipeline_after_commit = AsyncMock()
        service._send_waiver_notices = AsyncMock()
        service._retry_moved_sheet_waitlists = AsyncMock()
        service.admit_from_waitlist = AsyncMock(return_value=0)

        await service.update_future_events(
            "e1", "org-1", EventUpdate(allow_guests=True), "editor"
        )

        assert [
            call.args[0] for call in service.admit_from_waitlist.await_args_list
        ] == [
            "e1",
            "e2",
        ]


class TestSeriesEditJudgesAnOccurrenceAtItsNewTime:
    """A save that moves a series and raises its cap decides who can still be
    admitted from where each occurrence ends up, not from where it was."""

    @pytest.fixture
    def moving_series(self, monkeypatch):
        monkeypatch.setattr(
            event_service,
            "resolve_scheduling_timezone",
            AsyncMock(return_value=ZoneInfo("UTC")),
        )
        monkeypatch.setattr(
            event_service.LocationService, "lock_room_bookings", AsyncMock()
        )

        def build(start):
            occurrence = _event(10)
            occurrence.start_datetime = start
            occurrence.end_datetime = start + timedelta(hours=2)
            occurrence.recurrence_parent_id = None
            occurrence.event_type = "social"
            occurrence.rsvp_deadline = None
            series = MagicMock()
            series.scalars.return_value.all.return_value = [occurrence]
            service = EventService(_db([_one(occurrence), series]))
            service.event_credits_training = MagicMock(return_value=False)
            service._follow_training_changes = AsyncMock(return_value=None)
            service._reconfirm_waiver_requests_if_moved = AsyncMock(return_value=[])
            service._reverse_pipeline_after_commit = AsyncMock()
            service._send_waiver_notices = AsyncMock()
            service._retry_moved_sheet_waitlists = AsyncMock()
            service._count_stranded_check_ins = AsyncMock(return_value=0)
            service._refuse_series_room_clashes = AsyncMock()
            service._move_own_staffing = AsyncMock()
            service._follow_event_length = AsyncMock()
            service.admit_from_waitlist = AsyncMock(return_value=0)
            return service, occurrence

        return build

    async def test_an_ended_occurrence_moved_into_the_future_admits_its_waitlist(
        self, moving_series
    ):
        was = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(days=1)
        service, occurrence = moving_series(was)
        new_start = was + timedelta(days=3)

        await service.update_future_events(
            "e1",
            "org-1",
            EventUpdate(
                max_attendees=20,
                start_datetime=new_start,
                end_datetime=new_start + timedelta(hours=2),
            ),
            "editor",
        )

        assert occurrence.start_datetime == new_start
        service.admit_from_waitlist.assert_awaited_once_with("e1", "org-1")

    async def test_an_occurrence_moved_into_the_past_admits_nobody(self, moving_series):
        was = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(hours=1)
        service, occurrence = moving_series(was)
        new_start = was - timedelta(days=1)

        await service.update_future_events(
            "e1",
            "org-1",
            EventUpdate(
                max_attendees=20,
                start_datetime=new_start,
                end_datetime=new_start + timedelta(hours=2),
            ),
            "editor",
        )

        assert occurrence.start_datetime == new_start
        service.admit_from_waitlist.assert_not_awaited()
