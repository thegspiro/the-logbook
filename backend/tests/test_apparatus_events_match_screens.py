"""What the apparatus event screens and emails say, against what is stored."""

from datetime import timedelta
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.event import Event
from app.schemas.apparatus_event import NightPlanUpdate
from app.services.apparatus_event_service import ApparatusEventService
from app.services.apparatus_seat_call_service import ApparatusSeatCallService
from app.services.member_audience import AudienceFilter
from tests.clock_support import reread_each_test
from tests.test_apparatus_event_service import (
    _clock,
    _night,
    _scheduled,
    _world,
)

pytestmark = pytest.mark.integration

# The imported helpers read FUTURE from their own module.
_reread_service_clock = reread_each_test("tests.test_apparatus_event_service", _clock)

SEND = "app.services.email_service.EmailService.send_email"


async def _change(db: AsyncSession, event_id: str, **values) -> Event:
    event = await db.get(Event, event_id)
    assert event is not None
    for field, value in values.items():
        setattr(event, field, value)
    await db.flush()
    return event


class TestAnEventLongerThanADay:
    """A two-day festival is a valid event, and an engine can crew it."""

    async def test_a_crew_can_be_checked_against_it(self, db_session):
        w = await _world(db_session)
        template, _series, (_night_id, other) = await _scheduled(
            w, db_session, nights=[_night(0), _night(20)]
        )
        festival = await _change(db_session, other)
        await _change(
            db_session, other, end_datetime=festival.start_datetime + timedelta(days=2)
        )

        conflicts = await ApparatusEventService(db_session).check_attach_conflicts(
            other, template.id, w.org.id
        )

        assert conflicts == []

    async def test_its_crew_can_still_be_edited(self, db_session):
        w = await _world(db_session)
        _t, _series, (event_id,) = await _scheduled(w, db_session)
        event = await _change(db_session, event_id)
        await _change(
            db_session, event_id, end_datetime=event.start_datetime + timedelta(days=2)
        )
        service = ApparatusEventService(db_session)
        plan = await service.get_plan(event_id, w.org.id)
        assert plan is not None

        conflicts = await service.update_night_plan(
            event_id,
            NightPlanUpdate(
                evoc_mode=plan.evoc_mode,
                allow_self_signup=False,
                show_on_schedule=plan.show_on_schedule,
                units=[
                    {
                        "id": unit.id,
                        "apparatus_id": unit.apparatus_id,
                        "seats": [
                            {"id": s.id, "name": s.name, "seat_type": s.seat_type}
                            for s in unit.seats
                        ],
                    }
                    for unit in plan.units
                ],
            ),
            w.org.id,
        )

        assert conflicts == []


class TestTheOpenSeatEmail:
    async def _text(self, db, w, event_id) -> str:
        send = AsyncMock(return_value=(1, 0))
        with patch(SEND, send):
            await ApparatusSeatCallService(db).send(
                event_id,
                w.org,
                w.org.id,
                w.coordinator.id,
                AudienceFilter(),
                None,
                "https://logbook.example",
            )
        kwargs = send.await_args.kwargs
        for phrase in ("the first to sign up gets it", "Ask for a seat"):
            assert (phrase in kwargs["html_body"]) == (phrase in kwargs["text_body"])
        return kwargs["text_body"]

    async def test_leaves_out_a_night_members_cannot_open(self, db_session):
        w = await _world(db_session)
        _t, series_id, (draft, published) = await _scheduled(
            w, db_session, nights=[_night(0), _night(2)]
        )
        await _change(db_session, draft, is_draft=True)

        nights = await ApparatusSeatCallService(db_session).open_nights(
            series_id, w.org.id
        )

        assert [n.event_id for n in nights] == [published]

    async def test_promises_the_seat_only_where_signing_up_takes_it(self, db_session):
        w = await _world(db_session)
        _t, _series, (takes,) = await _scheduled(w, db_session)
        _t, _series, (asks,) = await _scheduled(
            w, db_session, nights=[_night(5)], require_signup_approval=True
        )

        first_come = await self._text(db_session, w, takes)
        by_approval = await self._text(db_session, w, asks)

        assert "the first to sign up gets it" in first_come
        assert "Take a seat:" in first_come
        assert "the first to sign up gets it" not in by_approval
        assert "the coordinator answers each request" in by_approval
        assert "Ask for a seat:" in by_approval
        assert "Take a seat:" not in by_approval


class TestTheNightLists:
    async def test_a_cancelled_night_moves_to_past_at_once(self, db_session):
        w = await _world(db_session)
        _t, _series, (called_off, going) = await _scheduled(
            w, db_session, nights=[_night(0), _night(2)]
        )
        await _change(db_session, called_off, is_cancelled=True)
        service = ApparatusEventService(db_session)

        listed = {
            scope: [r["event_id"] for r in await service.list_nights(w.org.id, scope)]
            for scope in ("upcoming", "needs_confirmation", "past")
        }

        assert listed == {
            "upcoming": [going],
            "needs_confirmation": [],
            "past": [called_off],
        }

    async def test_a_run_lists_its_drafts_to_the_coordinator_only(self, db_session):
        w = await _world(db_session)
        _t, series_id, (draft, published) = await _scheduled(
            w, db_session, nights=[_night(0), _night(2)]
        )
        await _change(db_session, draft, is_draft=True)
        service = ApparatusEventService(db_session)

        member = await service.series_nights(w.org.id, series_id, include_drafts=False)
        coordinator = await service.series_nights(
            w.org.id, series_id, include_drafts=True
        )

        assert [row[0] for row in member] == [published]
        assert [row[0] for row in coordinator] == [draft, published]
