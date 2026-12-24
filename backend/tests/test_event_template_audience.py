"""A template carries what makes a restricted meeting.

Owner decision, 2026-12-19: templates and recurring series carry the
restriction. A template keeps the positions invited, never individual
members (an added or left-out member belongs to one date), and it is held to
the rules an event made from it is: its positions belong to the department,
a restricted meeting plans no signup sheet, and a virtual one books no room.
"""

import uuid
from collections.abc import AsyncGenerator
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import events as endpoints
from app.core.database import get_db
from app.models.event import EventTemplate
from app.models.user import User
from app.services.event_audience_service import SIGNUPS_REFUSAL

pytestmark = pytest.mark.integration

LINK = "https://meet.example.org/board"


class _Bench:
    def __init__(self, db: AsyncSession, client: AsyncClient, user: User, org_id: str):
        self.db = db
        self.client = client
        self.user = user
        self.org_id = org_id

    async def _reset(self) -> None:
        self.db.expire_all()
        await self.db.refresh(self.user)
        await self.db.refresh(self.user, ["positions"])

    async def org(self) -> str:
        org_id = str(uuid.uuid4())
        await self.db.execute(
            text(
                "INSERT INTO organizations (id, name, organization_type, slug, "
                "timezone) VALUES (:id, 'Other FD', 'fire_department', :slug, 'UTC')"
            ),
            {"id": org_id, "slug": f"ta-{org_id[:8]}"},
        )
        await self.db.commit()
        await self._reset()
        return org_id

    async def position(self, org_id: str | None = None) -> str:
        position_id = str(uuid.uuid4())
        await self.db.execute(
            text(
                "INSERT INTO positions (id, organization_id, name, slug, "
                "permissions) VALUES (:id, :org, 'Trustee', :slug, '[]')"
            ),
            {
                "id": position_id,
                "org": org_id or self.org_id,
                "slug": f"trustee-{position_id[:8]}",
            },
        )
        await self.db.commit()
        await self._reset()
        return position_id

    async def location(self) -> str:
        location_id = str(uuid.uuid4())
        await self.db.execute(
            text(
                "INSERT INTO locations (id, organization_id, name) "
                "VALUES (:id, :org, 'Board Room')"
            ),
            {"id": location_id, "org": self.org_id},
        )
        await self.db.commit()
        await self._reset()
        return location_id

    async def stored(self, template_id: str) -> EventTemplate:
        await self._reset()
        row = await self.db.get(EventTemplate, template_id)
        assert row is not None
        await self.db.refresh(row)
        return row

    async def count(self) -> int:
        result = await self.db.execute(
            text("SELECT COUNT(*) FROM event_templates WHERE organization_id = :o"),
            {"o": self.org_id},
        )
        return int(result.scalar() or 0)

    async def create(self, **body: Any):
        response = await self.client.post(
            "/events/templates",
            json={"name": "Board meeting", "event_type": "business_meeting", **body},
        )
        await self._reset()
        return response

    async def patch(self, template_id: str, body: dict):
        response = await self.client.patch(
            f"/events/templates/{template_id}", json=body
        )
        await self._reset()
        return response


@pytest.fixture
async def bench(db_session: AsyncSession) -> AsyncGenerator[_Bench]:
    org_id = str(uuid.uuid4())
    user_id = str(uuid.uuid4())
    position_id = str(uuid.uuid4())
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Audience Bench', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"ta-bench-{org_id[:8]}"},
    )
    await db_session.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :org, :un, 'Bench', 'Officer', :em, 'hashed', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"ta-bench-{user_id[:8]}",
            "em": f"ta-bench-{user_id[:8]}@test.example",
        },
    )
    await db_session.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, permissions) "
            "VALUES (:id, :org, 'Events Officer', 'events_officer', "
            '\'["events.manage", "events.view"]\')'
        ),
        {"id": position_id, "org": org_id},
    )
    await db_session.execute(
        text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
        {"u": user_id, "p": position_id},
    )
    await db_session.commit()
    user = await db_session.get(User, user_id)
    assert user is not None
    await db_session.refresh(user, ["positions"])

    async def get_session_like() -> AsyncGenerator[AsyncSession]:
        try:
            yield db_session
            await db_session.commit()
        except Exception:
            await db_session.rollback()
            raise

    app = FastAPI()
    app.include_router(endpoints.router, prefix="/events")
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = get_session_like
    async with AsyncClient(
        transport=ASGITransport(app=app, raise_app_exceptions=False),
        base_url="http://test",
    ) as client:
        yield _Bench(db_session, client, user, org_id)


class TestCreatingATemplate:
    async def test_a_restricted_virtual_template_keeps_its_positions_and_link(
        self, bench: _Bench
    ) -> None:
        trustee = await bench.position()
        response = await bench.create(
            is_restricted=True,
            audience_position_ids=[trustee, trustee],
            attendance_mode="virtual",
            virtual_meeting_url=LINK,
        )
        assert response.status_code == 201, response.text
        body = response.json()
        assert body["is_restricted"] is True
        assert body["audience_position_ids"] == [trustee]
        assert body["attendance_mode"] == "virtual"
        assert body["virtual_meeting_url"] == LINK
        row = await bench.stored(body["id"])
        assert row.audience_position_ids == [trustee]

    async def test_an_existing_shape_template_reads_as_open_and_in_person(
        self, bench: _Bench
    ) -> None:
        response = await bench.create()
        assert response.status_code == 201, response.text
        body = response.json()
        assert body["is_restricted"] is False
        assert body["audience_position_ids"] == []
        assert body["attendance_mode"] == "in_person"
        assert body["virtual_meeting_url"] is None

    async def test_another_departments_position_is_refused(self, bench: _Bench) -> None:
        other = await bench.position(await bench.org())
        response = await bench.create(is_restricted=True, audience_position_ids=[other])
        assert response.status_code == 400, response.text
        assert response.json()["detail"] == "Invalid position"
        assert await bench.count() == 0

    async def test_an_open_template_keeps_no_positions(self, bench: _Bench) -> None:
        trustee = await bench.position()
        response = await bench.create(audience_position_ids=[trustee])
        assert response.status_code == 201, response.text
        assert response.json()["audience_position_ids"] == []
        row = await bench.stored(response.json()["id"])
        assert row.audience_position_ids is None

    async def test_a_restricted_template_plans_no_signup_sheet(
        self, bench: _Bench
    ) -> None:
        response = await bench.create(
            event_type="public_education",
            is_restricted=True,
            staffing_roles=[{"role": "greeter", "count": 2}],
        )
        assert response.status_code == 400, response.text
        assert response.json()["detail"] == SIGNUPS_REFUSAL
        assert await bench.count() == 0

    async def test_a_virtual_template_books_no_room(self, bench: _Bench) -> None:
        room = await bench.location()
        response = await bench.create(
            attendance_mode="virtual", default_location_id=room
        )
        assert response.status_code == 400, response.text
        assert "does not book a room" in response.json()["detail"]

    async def test_an_in_person_template_keeps_no_link(self, bench: _Bench) -> None:
        response = await bench.create(virtual_meeting_url=LINK)
        assert response.status_code == 201, response.text
        assert response.json()["virtual_meeting_url"] is None

    async def test_a_link_must_be_https(self, bench: _Bench) -> None:
        response = await bench.create(
            attendance_mode="hybrid", virtual_meeting_url="http://meet.example.org"
        )
        assert response.status_code == 422, response.text


class TestReadingATemplate:
    async def test_a_removed_position_is_left_out_of_the_template(
        self, bench: _Bench
    ) -> None:
        trustee = await bench.position()
        secretary = await bench.position()
        created = await bench.create(
            is_restricted=True, audience_position_ids=[trustee, secretary]
        )
        template_id = created.json()["id"]
        await bench.db.execute(
            text("DELETE FROM positions WHERE id = :p"), {"p": secretary}
        )
        await bench.db.commit()
        await bench._reset()

        one = await bench.client.get(f"/events/templates/{template_id}")
        assert one.status_code == 200, one.text
        assert one.json()["audience_position_ids"] == [trustee]
        listed = await bench.client.get("/events/templates")
        assert listed.status_code == 200, listed.text
        row = next(t for t in listed.json() if t["id"] == template_id)
        assert row["audience_position_ids"] == [trustee]
        # A save that leaves the positions alone still succeeds.
        renamed = await bench.patch(template_id, {"name": "Trustees"})
        assert renamed.status_code == 200, renamed.text
        assert renamed.json()["audience_position_ids"] == [trustee]

    async def _template_with_a_removed_position(self, bench: _Bench) -> tuple:
        trustee = await bench.position()
        secretary = await bench.position()
        created = await bench.create(
            is_restricted=True, audience_position_ids=[trustee, secretary]
        )
        template_id = created.json()["id"]
        await bench.db.execute(
            text("DELETE FROM positions WHERE id = :p"), {"p": secretary}
        )
        await bench.db.commit()
        await bench._reset()
        return template_id, trustee

    async def test_saving_the_shown_positions_writes_them(self, bench: _Bench) -> None:
        template_id, trustee = await self._template_with_a_removed_position(bench)
        response = await bench.patch(template_id, {"audience_position_ids": [trustee]})
        assert response.status_code == 200, response.text
        assert response.json()["audience_position_ids"] == [trustee]
        assert (await bench.stored(template_id)).audience_position_ids == [trustee]

    async def test_opening_it_clears_the_removed_position_too(
        self, bench: _Bench
    ) -> None:
        template_id, trustee = await self._template_with_a_removed_position(bench)
        await bench.db.execute(
            text("DELETE FROM positions WHERE id = :p"), {"p": trustee}
        )
        await bench.db.commit()
        await bench._reset()
        response = await bench.patch(template_id, {"is_restricted": False})
        assert response.status_code == 200, response.text
        assert (await bench.stored(template_id)).audience_position_ids is None


class TestEditingATemplate:
    async def test_opening_a_template_clears_its_positions(self, bench: _Bench) -> None:
        trustee = await bench.position()
        created = await bench.create(
            is_restricted=True, audience_position_ids=[trustee]
        )
        template_id = created.json()["id"]
        response = await bench.patch(template_id, {"is_restricted": False})
        assert response.status_code == 200, response.text
        assert response.json()["audience_position_ids"] == []
        assert (await bench.stored(template_id)).audience_position_ids is None

    async def test_positions_sent_alone_to_an_open_template_are_not_kept(
        self, bench: _Bench
    ) -> None:
        trustee = await bench.position()
        created = await bench.create()
        template_id = created.json()["id"]
        response = await bench.patch(template_id, {"audience_position_ids": [trustee]})
        assert response.status_code == 200, response.text
        assert response.json()["audience_position_ids"] == []
        assert (await bench.stored(template_id)).audience_position_ids is None

    async def test_a_rename_keeps_the_audience(self, bench: _Bench) -> None:
        trustee = await bench.position()
        created = await bench.create(
            is_restricted=True, audience_position_ids=[trustee]
        )
        template_id = created.json()["id"]
        response = await bench.patch(template_id, {"name": "Trustees"})
        assert response.status_code == 200, response.text
        assert response.json()["audience_position_ids"] == [trustee]

    async def test_restricting_a_template_with_a_signup_sheet_is_refused(
        self, bench: _Bench
    ) -> None:
        created = await bench.create(
            event_type="public_education",
            staffing_roles=[{"role": "greeter", "count": 2}],
        )
        assert created.status_code == 201, created.text
        response = await bench.patch(created.json()["id"], {"is_restricted": True})
        assert response.status_code == 400, response.text
        assert response.json()["detail"] == SIGNUPS_REFUSAL

    async def test_going_virtual_with_the_room_still_set_is_refused(
        self, bench: _Bench
    ) -> None:
        room = await bench.location()
        created = await bench.create(default_location_id=room)
        assert created.status_code == 201, created.text
        response = await bench.patch(
            created.json()["id"], {"attendance_mode": "virtual"}
        )
        assert response.status_code == 400, response.text
        cleared = await bench.patch(
            created.json()["id"],
            {"attendance_mode": "virtual", "default_location_id": None},
        )
        assert cleared.status_code == 200, cleared.text

    async def test_going_in_person_drops_the_link(self, bench: _Bench) -> None:
        created = await bench.create(attendance_mode="hybrid", virtual_meeting_url=LINK)
        template_id = created.json()["id"]
        response = await bench.patch(template_id, {"attendance_mode": "in_person"})
        assert response.status_code == 200, response.text
        assert response.json()["virtual_meeting_url"] is None
        assert (await bench.stored(template_id)).virtual_meeting_url is None

    async def test_the_attendance_mode_cannot_be_cleared(self, bench: _Bench) -> None:
        created = await bench.create()
        response = await bench.patch(created.json()["id"], {"attendance_mode": None})
        assert response.status_code == 400, response.text


class TestWhereItsMinutesPublish:
    """The template carries where a private meeting's final minutes publish,
    so every meeting made from it opens with the department's choice."""

    async def test_a_new_template_keeps_them_with_the_audience(
        self, bench: _Bench
    ) -> None:
        response = await bench.create(is_restricted=True)
        assert response.status_code == 201, response.text
        assert response.json()["minutes_publish_target"] == "none"

    async def test_the_choice_is_kept_and_can_change(self, bench: _Bench) -> None:
        created = await bench.create(is_restricted=True, minutes_publish_target="both")
        assert created.status_code == 201, created.text
        assert created.json()["minutes_publish_target"] == "both"
        template_id = created.json()["id"]

        response = await bench.patch(template_id, {"minutes_publish_target": "library"})

        assert response.status_code == 200, response.text
        assert (await bench.stored(template_id)).minutes_publish_target == "library"

    async def test_it_cannot_be_cleared(self, bench: _Bench) -> None:
        created = await bench.create(is_restricted=True)
        response = await bench.patch(
            created.json()["id"], {"minutes_publish_target": None}
        )
        assert response.status_code == 400, response.text

    async def test_an_unknown_place_is_refused(self, bench: _Bench) -> None:
        response = await bench.create(minutes_publish_target="everyone")
        assert response.status_code == 422, response.text


# The event settings a template left out until 2026-12-24: an event made from
# it opened without them. Same bench, unrelated to the audience above.
SETTINGS = {
    "custom_category": "open_house",
    "is_mandatory": True,
    "mandatory_membership_types": ["probationary", "active"],
    "allowed_rsvp_statuses": ["going", "maybe"],
    "allow_guest_check_in": True,
    "guest_check_in_creates_prospect": True,
}


class TestCreatingWithEventSettings:
    async def test_keeps_every_setting(self, bench: _Bench) -> None:
        response = await bench.create(**SETTINGS)
        assert response.status_code == 201, response.text
        template_id = response.json()["id"]
        read = (await bench.client.get(f"/events/templates/{template_id}")).json()
        assert {key: read[key] for key in SETTINGS} == SETTINGS

    async def test_a_template_without_them_reads_as_before(self, bench: _Bench) -> None:
        body = (await bench.create()).json()
        assert body["custom_category"] is None
        assert body["mandatory_membership_types"] is None
        assert body["allowed_rsvp_statuses"] is None
        assert body["allow_guest_check_in"] is False
        assert body["guest_check_in_creates_prospect"] is False

    async def test_an_optional_template_keeps_no_member_types(
        self, bench: _Bench
    ) -> None:
        body = (await bench.create(mandatory_membership_types=["active"])).json()
        assert body["mandatory_membership_types"] is None

    async def test_no_pipeline_follow_up_without_guest_sign_in(
        self, bench: _Bench
    ) -> None:
        body = (await bench.create(guest_check_in_creates_prospect=True)).json()
        assert body["guest_check_in_creates_prospect"] is False

    async def test_blank_and_empty_values_store_nothing(self, bench: _Bench) -> None:
        response = await bench.create(
            custom_category="  ",
            is_mandatory=True,
            mandatory_membership_types=[],
            allowed_rsvp_statuses=[],
        )
        assert response.status_code == 201, response.text
        row = await bench.stored(response.json()["id"])
        assert row.custom_category is None
        assert row.mandatory_membership_types is None
        assert row.allowed_rsvp_statuses is None

    async def test_an_answer_no_member_can_pick_is_refused(self, bench: _Bench) -> None:
        response = await bench.create(allowed_rsvp_statuses=["going", "waitlisted"])
        assert response.status_code == 422, response.text
        assert await bench.count() == 0


class TestEditingEventSettings:
    async def _saved(self, bench: _Bench) -> str:
        return (await bench.create(**SETTINGS)).json()["id"]

    async def test_a_rename_leaves_them_alone(self, bench: _Bench) -> None:
        template_id = await self._saved(bench)
        body = (await bench.patch(template_id, {"name": "Renamed"})).json()
        assert {key: body[key] for key in SETTINGS} == SETTINGS

    async def test_null_clears_the_optional_ones(self, bench: _Bench) -> None:
        template_id = await self._saved(bench)
        cleared = {
            "custom_category": None,
            "mandatory_membership_types": None,
            "allowed_rsvp_statuses": None,
        }
        response = await bench.patch(template_id, cleared)
        assert response.status_code == 200, response.text
        body = response.json()
        assert {key: body[key] for key in cleared} == cleared
        assert body["is_mandatory"] is True

    async def test_no_longer_mandatory_drops_the_member_types(
        self, bench: _Bench
    ) -> None:
        template_id = await self._saved(bench)
        response = await bench.patch(template_id, {"is_mandatory": False})
        assert response.json()["mandatory_membership_types"] is None
        # Mandatory again is mandatory for everyone, not for the old types.
        response = await bench.patch(template_id, {"is_mandatory": True})
        assert response.json()["mandatory_membership_types"] is None

    async def test_guest_sign_in_off_drops_the_pipeline_follow_up(
        self, bench: _Bench
    ) -> None:
        template_id = await self._saved(bench)
        response = await bench.patch(template_id, {"allow_guest_check_in": False})
        assert response.json()["guest_check_in_creates_prospect"] is False

    async def test_a_switch_cannot_be_cleared(self, bench: _Bench) -> None:
        template_id = await self._saved(bench)
        response = await bench.patch(template_id, {"allow_guest_check_in": None})
        assert response.status_code == 400, response.text
