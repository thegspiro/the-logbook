"""
Tests for event reminder recipient selection
(app/services/event_service.py :: send_event_reminders).

Covers the event guards (missing / cancelled) and the two audiences:
"all" active members, and "non_respondents" (active members minus anyone
who already has an RSVP). DB mocked; no MySQL.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

from app.models.event import RSVPStatus
from app.services.event_service import EventService


def _one(obj):
    return MagicMock(scalar_one_or_none=MagicMock(return_value=obj))


def _rows(rows):
    return MagicMock(all=MagicMock(return_value=rows))


def _db(side_effect):
    db = MagicMock()
    db.get = AsyncMock(return_value=None)
    db.execute = AsyncMock(side_effect=side_effect)
    return db


def _event(cancelled=False):
    # is_draft and is_restricted as every event has them: reminders are
    # refused for a draft and narrowed to a restricted event's audience. The
    # id, type and start are what the on-leave rule reads (event_leave); a
    # social event is never "on leave", so these tests make no leave query.
    return SimpleNamespace(
        id="e1",
        event_type="social",
        start_datetime=None,
        end_datetime=datetime.now(timezone.utc) + timedelta(hours=2),
        actual_end_time=None,
        is_cancelled=cancelled,
        is_draft=False,
        is_restricted=False,
    )


class TestSendEventReminders:
    async def test_event_not_found(self):
        ids, err = await EventService(_db([_one(None)])).send_event_reminders(
            "e1", "org-1"
        )
        assert ids == []
        assert err == "Event not found"

    async def test_cancelled_event(self):
        ids, err = await EventService(
            _db([_one(_event(cancelled=True))])
        ).send_event_reminders("e1", "org-1")
        assert ids == []
        assert "cancelled" in err

    async def test_all_members(self):
        db = _db([_one(_event()), _rows([("u1",), ("u2",), ("u3",)]), _rows([])])
        ids, err = await EventService(db).send_event_reminders(
            "e1", "org-1", reminder_type="all"
        )
        assert err is None
        assert ids == ["u1", "u2", "u3"]

    async def test_all_members_leaves_out_those_not_going(self):
        db = _db(
            [
                _one(_event()),
                _rows([("u1",), ("u2",), ("u3",)]),
                _rows([("u1", RSVPStatus.GOING), ("u2", RSVPStatus.NOT_GOING)]),
            ]
        )
        ids, _ = await EventService(db).send_event_reminders(
            "e1", "org-1", reminder_type="all"
        )
        assert ids == ["u1", "u3"]

    async def test_non_respondents_excludes_rsvped(self):
        db = _db(
            [
                _one(_event()),
                _rows([("u1",), ("u2",), ("u3",)]),  # all active members
                _rows([("u2",)]),  # u2 already RSVP'd
            ]
        )
        ids, err = await EventService(db).send_event_reminders(
            "e1", "org-1", reminder_type="non_respondents"
        )
        assert err is None
        assert ids == ["u1", "u3"]

    async def test_non_respondents_default_type(self):
        # Default reminder_type is "non_respondents".
        db = _db([_one(_event()), _rows([("u1",), ("u2",)]), _rows([("u1",)])])
        ids, _ = await EventService(db).send_event_reminders("e1", "org-1")
        assert ids == ["u2"]

    async def test_non_respondents_all_responded(self):
        db = _db([_one(_event()), _rows([("u1",)]), _rows([("u1",)])])
        ids, err = await EventService(db).send_event_reminders("e1", "org-1")
        assert ids == []
        assert err is None


if __name__ == "__main__":  # pragma: no cover
    import pytest

    raise SystemExit(pytest.main([__file__, "-v"]))
