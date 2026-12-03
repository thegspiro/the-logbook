"""A member's dietary and accessibility needs (owner decisions 2026-12-02).

* Only an event with ``ask_dietary_restrictions`` takes a dietary answer;
  one sent to any other event is dropped, not refused.
* The needs a member sends on their RSVP are kept on their profile, so the
  next RSVP starts filled in; a blank clears the saved value, and an RSVP
  that does not send a field leaves it alone.
* ``/users/me/event-needs`` reads and replaces them, for the member only.
"""

from datetime import timedelta
from types import SimpleNamespace

import pytest
from pydantic import ValidationError
from sqlalchemy import select, update

from app.api.v1.endpoints.users import get_my_event_needs, set_my_event_needs
from app.models.event import Event, EventRSVP
from app.models.user import User
from app.schemas.event import RSVPCreate
from app.schemas.user import EventNeeds
from app.services.event_service import EventService
from tests.waiver_request_support import load, make_member, make_org, make_session
from tests.waiver_request_support import utc as _utc

pytestmark = pytest.mark.integration

START = _utc(2030, 6, 1, 23)


@pytest.fixture
async def dept(db_session):
    org = await make_org(db_session)
    member = await make_member(db_session, org, "Pat")
    neighbour_org = await make_org(db_session)
    neighbour = await make_member(db_session, neighbour_org, "Pat")
    drill = await make_session(db_session, org, START)
    banquet = await make_session(
        db_session, org, START + timedelta(days=1), title="Banquet"
    )
    await db_session.execute(
        update(Event).where(Event.id == banquet).values(ask_dietary_restrictions=True)
    )
    await db_session.flush()
    return SimpleNamespace(
        org=org, member=member, neighbour=neighbour, drill=drill, banquet=banquet
    )


async def _rsvp(db, dept, event_id, **fields):
    rsvp, error = await EventService(db).create_or_update_rsvp(
        event_id=event_id,
        user_id=dept.member,
        rsvp_data=RSVPCreate(status="going", **fields),
        organization_id=dept.org,
    )
    assert error is None, error
    return rsvp


async def _saved(db, user_id):
    user = (
        await db.execute(
            select(User)
            .where(User.id == user_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    return user.event_dietary_restrictions, user.event_accessibility_needs


class TestTheDietarySwitch:
    async def test_an_event_that_does_not_ask_drops_the_answer(self, db_session, dept):
        rsvp = await _rsvp(
            db_session,
            dept,
            dept.drill,
            dietary_restrictions="Vegetarian",
            accessibility_needs="Ramp access",
        )

        assert rsvp.dietary_restrictions is None
        assert rsvp.accessibility_needs == "Ramp access"
        assert await _saved(db_session, dept.member) == (None, "Ramp access")

    async def test_an_event_that_asks_keeps_it(self, db_session, dept):
        rsvp = await _rsvp(
            db_session, dept, dept.banquet, dietary_restrictions="Vegetarian"
        )

        assert rsvp.dietary_restrictions == "Vegetarian"
        assert (await _saved(db_session, dept.member))[0] == "Vegetarian"


class TestTheProfileCopy:
    async def test_a_blank_clears_and_an_omitted_field_is_left_alone(
        self, db_session, dept
    ):
        await _rsvp(
            db_session,
            dept,
            dept.banquet,
            dietary_restrictions="Vegetarian",
            accessibility_needs="Ramp access",
        )

        await _rsvp(db_session, dept, dept.banquet, accessibility_needs="  ")

        assert await _saved(db_session, dept.member) == ("Vegetarian", None)
        row = (
            await db_session.execute(
                select(EventRSVP).where(
                    EventRSVP.event_id == dept.banquet,
                    EventRSVP.user_id == dept.member,
                )
            )
        ).scalar_one()
        assert row.dietary_restrictions == "Vegetarian"

    async def test_nobody_else_is_touched(self, db_session, dept):
        await _rsvp(db_session, dept, dept.drill, accessibility_needs="Ramp access")

        assert await _saved(db_session, dept.neighbour) == (None, None)


class TestTheEndpoints:
    async def test_read_and_replace_the_members_own(self, db_session, dept):
        member = await load(db_session, dept.member)

        saved = await set_my_event_needs(
            EventNeeds(dietary_restrictions=" Gluten free ", accessibility_needs=""),
            current_user=member,
            db=db_session,
        )
        read = await get_my_event_needs(current_user=member)

        assert saved == read == EventNeeds(dietary_restrictions="Gluten free")
        assert await _saved(db_session, dept.member) == ("Gluten free", None)
        assert await _saved(db_session, dept.neighbour) == (None, None)

    async def test_the_body_takes_only_the_two_fields(self):
        with pytest.raises(ValidationError, match="Extra inputs are not permitted"):
            EventNeeds.model_validate({"user_id": "someone-else"})
