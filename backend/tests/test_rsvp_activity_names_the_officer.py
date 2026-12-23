"""RSVP Activity shows an answer an officer set, and who set it.

The screen has always had a "by <name>" for it, but adding a member, changing
their answer or checking them in wrote no history row: the feed went on
showing the member's last own answer while the roster above it said another.

Also: an RSVP to a whole series reports the dates that refused it. They were
skipped without a word, so a member was told only how many had worked.
"""

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest

from app.api.v1.endpoints import events as endpoints
from app.models.event import Event, EventRSVP, EventType, RSVPHistory, RSVPStatus
from app.models.user import Organization, User
from app.schemas.event import RSVPCreate, RSVPOverride
from app.services.event_service import EventService

pytestmark = pytest.mark.integration


def _id() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def scene(db_session: Any) -> dict[str, Any]:
    org = Organization(name="Activity", slug=f"activity-{uuid.uuid4().hex[:8]}")
    db_session.add(org)
    await db_session.flush()
    people = {}
    for name in ("Member", "Officer"):
        people[name] = User(
            id=_id(),
            organization_id=org.id,
            username=f"{name}-{uuid.uuid4().hex[:8]}",
            email=f"{uuid.uuid4().hex[:8]}@example.org",
            first_name=name,
            last_name="Person",
            positions=[],
        )
    db_session.add_all(people.values())
    await db_session.flush()
    return {"org": org, "member": people["Member"], "officer": people["Officer"]}


async def _event(db_session: Any, org: Any, starts_in: timedelta, **values: Any) -> Any:
    start = datetime.now(timezone.utc) + starts_in
    event = Event(
        id=_id(),
        organization_id=org.id,
        title="Drill",
        event_type=EventType.BUSINESS_MEETING,
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
        requires_rsvp=True,
        **values,
    )
    db_session.add(event)
    await db_session.flush()
    return event


async def _activity(db_session: Any, scene: Any, event: Any) -> list[tuple[Any, ...]]:
    items = await EventService(db_session).get_rsvp_history(event.id, scene["org"].id)
    return [(i["old_status"], i["new_status"], i["changed_by"]) for i in items]


class TestAnOfficersChange:
    async def test_adding_a_member_is_shown_with_the_officers_name(
        self, db_session: Any, scene: Any
    ) -> None:
        event = await _event(db_session, scene["org"], timedelta(days=2))
        _, error = await EventService(db_session).manager_add_attendee(
            event.id, scene["member"].id, scene["org"].id, scene["officer"].id
        )

        assert error is None
        assert await _activity(db_session, scene, event) == [
            (None, "going", scene["officer"].id)
        ]

    async def test_changing_an_answer_is_shown_and_repeating_it_is_not(
        self, db_session: Any, scene: Any
    ) -> None:
        event = await _event(db_session, scene["org"], timedelta(days=2))
        db_session.add(
            EventRSVP(
                organization_id=scene["org"].id,
                event_id=event.id,
                user_id=scene["member"].id,
                status=RSVPStatus.MAYBE,
                guest_count=0,
            )
        )
        await db_session.flush()
        service = EventService(db_session)
        for _ in range(2):
            await service.manager_add_attendee(
                event.id,
                scene["member"].id,
                scene["org"].id,
                scene["officer"].id,
                status="not_going",
            )

        assert await _activity(db_session, scene, event) == [
            ("maybe", "not_going", scene["officer"].id)
        ]

    async def test_a_check_in_that_makes_the_member_going(
        self, db_session: Any, scene: Any
    ) -> None:
        event = await _event(db_session, scene["org"], timedelta(minutes=-5))
        rsvp, error = await EventService(db_session).check_in_attendee(
            event.id,
            scene["member"].id,
            scene["org"].id,
            manager_id=scene["officer"].id,
        )

        assert error is None
        assert rsvp is not None
        assert await _activity(db_session, scene, event) == [
            (None, "going", scene["officer"].id)
        ]

    async def test_recording_a_member_who_was_there(
        self, db_session: Any, scene: Any
    ) -> None:
        # "Add a member" with the times they were there, after the event.
        event = await _event(db_session, scene["org"], timedelta(hours=-4))
        _, error = await EventService(db_session).override_rsvp_attendance(
            event.id,
            scene["member"].id,
            scene["org"].id,
            scene["officer"].id,
            RSVPOverride(
                add_member=True,
                override_check_in_at=event.start_datetime,
                override_check_out_at=event.end_datetime,
            ),
        )

        assert error is None
        assert await _activity(db_session, scene, event) == [
            (None, "going", scene["officer"].id)
        ]

    async def test_changes_in_one_second_keep_one_order(
        self, db_session: Any, scene: Any
    ) -> None:
        event = await _event(db_session, scene["org"], timedelta(days=2))
        rsvp = EventRSVP(
            organization_id=scene["org"].id,
            event_id=event.id,
            user_id=scene["member"].id,
            status=RSVPStatus.GOING,
            guest_count=0,
        )
        db_session.add(rsvp)
        await db_session.flush()
        moment = datetime(2026, 3, 4, 12, tzinfo=timezone.utc)
        rows = [
            RSVPHistory(
                id=_id(),
                rsvp_id=rsvp.id,
                event_id=event.id,
                user_id=scene["member"].id,
                new_status="going",
                changed_at=moment,
            )
            for _ in range(10)
        ]
        db_session.add_all(rows)
        await db_session.flush()

        items = await EventService(db_session).get_rsvp_history(
            event.id, scene["org"].id
        )

        assert [i["id"] for i in items] == sorted((r.id for r in rows), reverse=True)


async def test_a_series_answer_reports_the_dates_that_refused(
    db_session: Any, scene: Any
) -> None:
    first = await _event(db_session, scene["org"], timedelta(days=2), is_recurring=True)
    await _event(
        db_session,
        scene["org"],
        timedelta(days=9),
        recurrence_parent_id=first.id,
        rsvp_deadline=datetime.now(timezone.utc) - timedelta(days=1),
    )

    answer = await endpoints.rsvp_to_series(
        uuid.UUID(first.id),
        RSVPCreate(status="going"),
        override=False,
        db=db_session,
        current_user=scene["member"],
    )

    assert (answer.rsvp_count, answer.skipped_count) == (1, 1)
