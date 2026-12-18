"""
LOC-4 (pass 2): the kiosk's current-events selection must apply the canonical
per-event check-in window (EventService._get_check_in_window), not a hardcoded
1-hour lead — otherwise a STRICT or early-FLEXIBLE event shows an active check-in
QR up to an hour before its window actually opens (the LOC-1 drift, one layer
down).
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.api.public.display import get_public_location_display
from app.models.event import CheckInWindowType, Event
from app.models.location import Location
from app.services.location_service import LocationService


def _now() -> datetime:
    # Read per event, not frozen at import: the service reads the clock when
    # the test runs, and a STRICT event 30 minutes out opens once a slow suite
    # has spent that long between collection and this module.
    return datetime.now(timezone.utc)


def _event(eid, window_type, start_offset_min, **kw):
    now = _now()
    return SimpleNamespace(
        id=eid,
        check_in_window_type=window_type,
        check_in_minutes_before=kw.get("minutes_before"),
        check_in_minutes_after=kw.get("minutes_after"),
        start_datetime=now + timedelta(minutes=start_offset_min),
        end_datetime=now + timedelta(minutes=start_offset_min + 120),
        actual_start_time=kw.get("actual_start_time"),
        actual_end_time=None,
    )


class TestKioskCheckInWindow:
    async def test_only_events_whose_window_is_open_are_returned(self):
        # FLEXIBLE started 10 min ago -> window (30 min before) is open now.
        open_event = _event("open", CheckInWindowType.FLEXIBLE, -10)
        # STRICT starting in 30 min -> window opens at start, not open yet, even
        # though the old 1-hour prefilter would have surfaced it as "active".
        early_strict = _event("early", CheckInWindowType.STRICT, 30)

        result = MagicMock()
        result.scalars.return_value.all.return_value = [open_event, early_strict]
        db = MagicMock()
        db.execute = AsyncMock(return_value=result)

        events = await LocationService(db).get_current_events_in_check_in_window(
            "loc-1", "org-1"
        )

        ids = [e.id for e in events]
        assert ids == ["open"]  # the not-yet-open STRICT event is filtered out

    async def test_prefilter_horizon_covers_max_flexible_lead(self):
        # FLEXIBLE opening check-in 4h early (check_in_minutes_before validates
        # up to 1440 = 24h). Its window is open now, so it must be returned —
        # and the SQL prefilter must not have excluded it in the first place:
        # the old now+1h horizon dropped any event opening check-in more than
        # an hour early from the candidate set, making it check-in-open via
        # direct check-in but invisible on the kiosk until T-60.
        early_flexible = _event(
            "early-flex", CheckInWindowType.FLEXIBLE, 180, minutes_before=240
        )
        # FLEXIBLE starting in 3h with the default lead (60 min) — inside the
        # widened horizon but its window is not open yet, so the canonical
        # per-event window filter must still drop it.
        not_open_yet = _event("not-open", CheckInWindowType.FLEXIBLE, 180)

        issued_after = _now()
        result = MagicMock()
        result.scalars.return_value.all.return_value = [early_flexible, not_open_yet]
        db = MagicMock()
        db.execute = AsyncMock(return_value=result)

        events = await LocationService(db).get_current_events_in_check_in_window(
            "loc-1", "org-1"
        )

        assert [e.id for e in events] == ["early-flex"]

        # Inspect the query actually issued: its start_datetime horizon must
        # cover the maximum configurable lead (~24h), not just 1h.
        query = db.execute.await_args.args[0]
        params = query.compile().params
        horizons = [
            value
            for key, value in params.items()
            if key.startswith("start_datetime") and isinstance(value, datetime)
        ]
        assert horizons, "expected a start_datetime bound param in the prefilter"
        assert all(h >= issued_after + timedelta(hours=23) for h in horizons)

    async def test_prefilter_excludes_draft_events(self):
        result = MagicMock()
        result.scalars.return_value.all.return_value = []
        db = MagicMock()
        db.execute = AsyncMock(return_value=result)

        await LocationService(db).get_current_events_in_check_in_window(
            "loc-1", "org-1"
        )

        query = db.execute.await_args.args[0]
        where_clause = str(query.whereclause)
        assert "events.is_draft IS false" in where_clause


@pytest.mark.integration
async def test_kiosk_keeps_window_events_through_their_post_end_allowance(
    db_session, setup_org_and_admin
):
    org_id, _ = setup_org_and_admin
    room = Location(
        organization_id=org_id, name="Training Room", display_code="KIOSKTEST"
    )
    db_session.add(room)
    await db_session.flush()
    now = _now()
    ended = now - timedelta(minutes=10)
    cases = [
        ("Scheduled end", CheckInWindowType.WINDOW, ended, None, 20),
        (
            "Early actual end",
            CheckInWindowType.WINDOW,
            ended,
            ended - timedelta(minutes=5),
            20,
        ),
        ("Default allowance", CheckInWindowType.WINDOW, ended, None, None),
        ("Allowance expired", CheckInWindowType.WINDOW, ended, None, 5),
        ("Zero allowance", CheckInWindowType.WINDOW, ended, None, 0),
        ("Flexible ended", CheckInWindowType.FLEXIBLE, ended, None, 20),
        ("Strict ended", CheckInWindowType.STRICT, ended, ended, 20),
    ]
    for title, mode, end, actual_end, allowance in cases:
        db_session.add(
            Event(
                organization_id=org_id,
                location_id=room.id,
                title=title,
                start_datetime=end - timedelta(hours=1),
                end_datetime=end,
                actual_end_time=actual_end,
                check_in_window_type=mode,
                check_in_minutes_after=allowance,
            )
        )
    await db_session.flush()

    display = await get_public_location_display("KIOSKTEST", db_session)

    assert {event["event_name"] for event in display.current_events} == {
        "Scheduled end",
        "Early actual end",
        "Default allowance",
    }
    assert all(event["can_check_in"] for event in display.current_events)


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-v"]))
