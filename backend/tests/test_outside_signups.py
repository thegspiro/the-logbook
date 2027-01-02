"""Sign-ups from another application, against the database.

What only the database can show: answers land on the department's own matching
events, once however often a pull runs (pitfall #36), and an answer already
given in The Logbook is never changed.
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints import outside_signups as endpoints
from app.models.event import Event, EventRSVP, RSVPStatus
from app.models.outside_database import OutsideDatabasePull, OutsideEventLink
from app.schemas.outside_database import NightlyUpdate
from app.schemas.outside_signups import (
    EventDecision,
    SignupsMapping,
    SignupsPullSave,
)
from app.services import outside_signups_service as module
from app.services.integration_services.outside_database import OutsideDatabaseError
from app.services.scheduled_tasks import run_outside_database_pull
from tests.test_historical_import import _add_org, _add_user, _uid
from tests.test_outside_hours import _connected, _count

pytestmark = pytest.mark.integration


def _evening(days: int) -> datetime:
    """19:00 UTC, some days ahead: far from midnight in any US timezone."""
    day = datetime.now(timezone.utc) + timedelta(days=days)
    return day.replace(hour=19, minute=0, second=0, microsecond=0)


def _there(key: str, title: str, start: datetime) -> dict[str, Any]:
    return {"key": key, "title": title, "start": start.replace(tzinfo=None)}


def _signup(row_id: int, event: str, number: str, answer: str = "yes") -> dict:
    return {
        "id": row_id,
        "event": event,
        "membership_number": number,
        "answer": answer,
    }


class _OtherServer:
    def __init__(self) -> None:
        self.events = [
            _there("7", "Pancake Breakfast", _evening(10)),
            _there("8", "Hose Testing", _evening(12)),
            _there("1", "Open House", _evening(-20)),
        ]
        self.signups = [
            _signup(1, "7", "101"),
            _signup(2, "7", "102", "no"),
            _signup(3, "8", "101"),
            _signup(4, "1", "101"),
        ]
        self.failure: str | None = None

    async def rows(self, table: str, *_args: Any, **_kwargs: Any) -> Any:
        cells = self.events if table == "events" else self.signups
        return [dict(row) for row in cells], frozenset()

    @asynccontextmanager
    async def open(self, _conn: Any) -> AsyncIterator["_OtherServer"]:
        if self.failure:
            raise OutsideDatabaseError(self.failure)
        yield self


@pytest.fixture
def server():
    other = _OtherServer()
    with (
        patch.object(endpoints, "open_outside_database", other.open),
        patch.object(module, "open_outside_database", other.open),
    ):
        yield other


def _save(**changes: Any) -> SignupsPullSave:
    return SignupsPullSave(
        source_system="Old App",
        mapping=SignupsMapping(
            **{
                "table": "signups",
                "id_column": "id",
                "event_column": "event_id",
                "event_table": "events",
                "event_key": "id",
                "event_title_column": "title",
                "event_start_column": "starts_at",
                "times_in": "utc",
                "membership_number": "badge",
                "answer_column": "answer",
                "answers": {"yes": "going", "no": "not_going", "draft": "ignore"},
                **changes,
            }
        ),
    )


async def _add_event(
    db: AsyncSession, org: str, title: str, start: datetime, **changes: Any
) -> str:
    event = Event(
        **{
            "id": _uid(),
            "organization_id": org,
            "title": title,
            "event_type": "social",
            "start_datetime": start,
            "end_datetime": start + timedelta(hours=2),
            "requires_rsvp": True,
            "allowed_rsvp_statuses": ["going", "not_going", "maybe"],
            **changes,
        }
    )
    db.add(event)
    await db.commit()
    return str(event.id)


async def _ready(db: AsyncSession) -> tuple[str, SimpleNamespace, str]:
    """Connected and set up, with our breakfast matching theirs."""
    org, user = await _connected(db)
    breakfast = await _add_event(
        db, org, "Annual Pancake Breakfast", _evening(10) + timedelta(minutes=30)
    )
    await endpoints.save_outside_signups(_save(), db=db, current_user=user)
    return org, user, breakfast


async def _answers(db: AsyncSession, event_id: str) -> list[str]:
    found = await db.execute(
        select(EventRSVP.status).where(EventRSVP.event_id == event_id)
    )
    return sorted(RSVPStatus(status).value for status in found.scalars())


async def _view(db: AsyncSession, user: SimpleNamespace) -> Any:
    pull = (await endpoints.get_outside_signups(db=db, current_user=user)).pull
    assert pull is not None
    return pull


async def _pull(db: AsyncSession, user: SimpleNamespace) -> Any:
    return (await endpoints.pull_outside_signups(db=db, current_user=user)).counts


@pytest.mark.usefixtures("server")
class TestPullingByHand:
    async def test_a_preview_stores_nothing(self, db_session):
        org, user = await _connected(db_session)
        event_id = await _add_event(db_session, org, "Pancake Breakfast", _evening(10))
        found = await endpoints.preview_outside_signups(
            _save(), db=db_session, current_user=user
        )
        assert (found.counts.events, found.counts.events_linked) == (2, 1)
        assert found.counts.events_undecided == 1
        assert found.counts.new_signups == 2
        assert [(e.title, e.status, e.signups) for e in found.events] == [
            ("Pancake Breakfast", "linked", 2),
            ("Hose Testing", "undecided", 1),
        ]
        for model in (OutsideDatabasePull, OutsideEventLink):
            assert await _count(db_session, model, org) == 0
        assert await _answers(db_session, event_id) == []

    async def test_answers_land_on_the_matching_event_once(self, db_session):
        _, user, breakfast = await _ready(db_session)
        assert (await _pull(db_session, user)).new_signups == 2
        assert await _answers(db_session, breakfast) == ["going", "not_going"]
        again = await _pull(db_session, user)
        assert (again.new_signups, again.known_signups) == (0, 2)
        assert await _answers(db_session, breakfast) == ["going", "not_going"]
        assert (await _view(db_session, user)).locked

    async def test_an_event_a_person_chooses_is_filled_at_the_next_pull(
        self, db_session
    ):
        org, user, _ = await _ready(db_session)
        drill = await _add_event(db_session, org, "Company Drill", _evening(12))
        await _pull(db_session, user)
        assert await _answers(db_session, drill) == []
        state = await endpoints.decide_outside_event(
            EventDecision(source_event_id="8", event_id=drill),
            db=db_session,
            current_user=user,
        )
        assert state.pull is not None
        assert [e.decided for e in state.pull.events] == [False, True]
        assert (await _pull(db_session, user)).new_signups == 1
        assert await _answers(db_session, drill) == ["going"]

    async def test_a_left_out_event_stays_out(self, db_session):
        org, user, breakfast = await _ready(db_session)
        await _pull(db_session, user)
        await endpoints.decide_outside_event(
            EventDecision(source_event_id="8", left_out=True),
            db=db_session,
            current_user=user,
        )
        later = await _add_event(db_session, org, "Hose Testing", _evening(12))
        counts = await _pull(db_session, user)
        assert counts.events_undecided == 0
        assert await _answers(db_session, later) == []
        assert len(await _answers(db_session, breakfast)) == 2

    async def test_an_answer_given_here_is_never_changed(self, db_session):
        org, user, breakfast = await _ready(db_session)
        members = await module.ShiftHistoryImportService(db_session).member_directory(
            org
        )
        ours = {m.membership_number: m.id for m in members}
        for number in ("101", "102"):
            db_session.add(
                EventRSVP(
                    id=_uid(),
                    organization_id=org,
                    event_id=breakfast,
                    user_id=ours[number],
                    status=RSVPStatus.NOT_GOING,
                )
            )
        await db_session.commit()
        counts = await _pull(db_session, user)
        assert (counts.answer_differs, counts.already_here) == (1, 1)
        assert counts.new_signups == 0
        assert await _answers(db_session, breakfast) == ["not_going", "not_going"]

    async def test_what_it_cannot_record_is_named(self, db_session, server):
        _, user, breakfast = await _ready(db_session)
        server.signups += [
            _signup(5, "7", "999"),
            _signup(6, "7", "101", "perhaps"),
            _signup(7, "7", "101", "draft"),
        ]
        event = await db_session.get(Event, breakfast)
        event.rsvp_deadline = datetime.now(timezone.utc) - timedelta(days=1)
        await db_session.commit()
        counts = await _pull(db_session, user)
        assert counts.unknown_members == ["999"]
        assert counts.new_answers == {"perhaps": 1}
        assert counts.ignored == 1
        assert sum(counts.refused.values()) == 2
        assert "deadline" in next(iter(counts.refused)).lower()
        assert await _answers(db_session, breakfast) == []

    async def test_a_changed_or_withdrawn_signup_is_counted_not_written(
        self, db_session, server
    ):
        _, user, breakfast = await _ready(db_session)
        await _pull(db_session, user)
        server.signups[0]["answer"] = "no"
        del server.signups[1]
        counts = await _pull(db_session, user)
        assert (counts.changed, counts.missing) == (1, 1)
        assert await _answers(db_session, breakfast) == ["going", "not_going"]

    async def test_a_restricted_event_is_never_offered(self, db_session):
        org, user, _ = await _ready(db_session)
        private = await _add_event(
            db_session, org, "Hose Testing", _evening(12), is_restricted=True
        )
        await _pull(db_session, user)
        view = await _view(db_session, user)
        assert private not in {choice.id for choice in view.event_choices}
        assert view.events[1].status == "undecided"
        with pytest.raises(HTTPException, match="upcoming events"):
            await endpoints.decide_outside_event(
                EventDecision(source_event_id="8", event_id=private),
                db=db_session,
                current_user=user,
            )

    async def test_another_department_is_kept_apart(self, db_session):
        _, user, breakfast = await _ready(db_session)
        await _pull(db_session, user)
        other = await _add_org(db_session, "Other FD")
        who = SimpleNamespace(
            id=await _add_user(db_session, other, "Zed", "Zee", "1"),
            organization_id=other,
        )
        theirs = await _add_event(db_session, other, "Hose Testing", _evening(12))
        state = await endpoints.get_outside_signups(db=db_session, current_user=who)
        assert state.pull is None
        for decider, event_id in ((who, breakfast), (user, theirs)):
            with pytest.raises(HTTPException):
                await endpoints.decide_outside_event(
                    EventDecision(source_event_id="8", event_id=event_id),
                    db=db_session,
                    current_user=decider,
                )


class TestNightly:
    async def _on(self, db: AsyncSession) -> tuple[SimpleNamespace, str]:
        _, user, breakfast = await _ready(db)
        with pytest.raises(HTTPException, match="once yourself"):
            await endpoints.set_outside_signups_nightly(
                NightlyUpdate(nightly=True), db=db, current_user=user
            )
        await _pull(db, user)
        state = await endpoints.set_outside_signups_nightly(
            NightlyUpdate(nightly=True), db=db, current_user=user
        )
        assert state.pull is not None
        assert state.pull.nightly
        return user, breakfast

    async def test_new_signups_come_over_once(self, db_session, server):
        user, breakfast = await self._on(db_session)
        org = user.organization_id
        await _add_user(db_session, org, "New", "Person", "103")
        await db_session.commit()
        server.signups.append(_signup(9, "7", "103"))
        result = await run_outside_database_pull(db_session)
        assert (result["signups_recorded"], result["departments_pulled"]) == (1, 1)
        twice = await run_outside_database_pull(db_session)
        assert twice["signups_recorded"] == 0
        assert await _answers(db_session, breakfast) == [
            "going",
            "going",
            "not_going",
        ]

    async def test_a_server_that_does_not_answer_is_reported(self, db_session, server):
        user, _ = await self._on(db_session)
        server.failure = "Nothing answered at db.example.org port 3306."
        result = await run_outside_database_pull(db_session)
        assert result["departments_failed"] == 1
        assert "Nothing answered" in (await _view(db_session, user)).last_error
