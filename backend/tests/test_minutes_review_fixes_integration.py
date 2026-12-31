"""Minutes and meetings: what the screens say, held to what is stored.

Each test is a defect the full review of this area found, run through the real
router and schema.
"""

from datetime import date, datetime, timedelta, timezone
from typing import Any
from unittest.mock import patch
from uuid import UUID

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import meetings as meetings_endpoints
from app.core.database import get_db
from app.models.document import Document
from app.models.event import Event
from app.models.meeting import Meeting, MeetingActionItem, MeetingStatus, MeetingType
from app.models.minute import MeetingMinutes, Motion
from app.services.meetings_service import MeetingsService
from app.services.minute_service import MinuteService
from tests.minutes_support import (
    _approve,
    _client,
    _create,
    _fill_required_sections,
    _user,
    _World,
    build_world,
)

pytestmark = [pytest.mark.integration]


@pytest.fixture
async def world(db_session: AsyncSession) -> _World:
    return await build_world(db_session)


async def _meetings_client(world: _World) -> AsyncClient:
    user = await _user(
        world.db, world.org_id, "Clerk", ["meetings.view", "meetings.manage"]
    )
    app = FastAPI()
    app.include_router(meetings_endpoints.router, prefix="/meetings")
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = lambda: world.db
    return AsyncClient(
        transport=ASGITransport(app=app, raise_app_exceptions=False),
        base_url="http://test",
    )


async def _meeting(world: _World, when: date, **extra: Any) -> Meeting:
    meeting = Meeting(
        organization_id=world.org_id,
        title="Monthly meeting",
        meeting_type=MeetingType.BUSINESS,
        meeting_date=when,
        status=MeetingStatus.DRAFT,
        created_by=str(world.secretary.id),
        **extra,
    )
    world.db.add(meeting)
    await world.db.flush()
    return meeting


def _next_month(day: date) -> date:
    return (day.replace(day=1) + timedelta(days=32)).replace(day=1)


class TestThisMonth:
    async def test_a_meeting_scheduled_for_next_month_is_not_this_months(self, world):
        today = datetime.now(timezone.utc).date()
        await _meeting(world, today.replace(day=1))
        await _meeting(world, _next_month(today))

        summary = await MeetingsService(world.db).get_summary(world.org_id)
        assert summary["total_meetings"] == 2
        assert summary["meetings_this_month"] == 1

    async def test_minutes_are_counted_by_the_departments_calendar(self, world):
        await world.db.execute(
            text("UPDATE organizations SET timezone = :tz WHERE id = :id"),
            {"tz": "America/New_York", "id": world.org_id},
        )
        today = datetime.now(timezone.utc).date()
        # 02:00 UTC on the 2nd is still the evening of the 1st in New York;
        # 02:00 UTC on the 1st of next month is this month's last evening.
        first = datetime(today.year, today.month, 2, 2, tzinfo=timezone.utc)
        upcoming = _next_month(today)
        last = datetime(upcoming.year, upcoming.month, 1, 2, tzinfo=timezone.utc)
        await _create(world, when=first)
        await _create(world, when=last)
        await _create(world, when=last + timedelta(days=3))

        # The clock is this month's middle, whatever day the suite runs on.
        middle = datetime(today.year, today.month, 15, 12, tzinfo=timezone.utc)

        class _Clock(datetime):
            @classmethod
            def now(cls, tz=None):
                return middle.astimezone(tz) if tz else middle

        with patch("app.services.minute_service.datetime", _Clock):
            stats = await MinuteService(world.db).get_stats(world.org_id)
        assert stats["this_month"] == 2


class TestMeetingActionItems:
    async def _item(self, world, meeting, description, due=None, owner=None):
        item = MeetingActionItem(
            organization_id=world.org_id,
            meeting_id=meeting.id,
            description=description,
            due_date=due,
            assigned_to=owner,
        )
        world.db.add(item)
        await world.db.flush()
        return item

    async def test_items_with_no_due_date_are_listed_after_the_dated_ones(self, world):
        meeting = await _meeting(world, date(2026, 10, 1))
        await self._item(world, meeting, "Some day")
        await self._item(world, meeting, "Late", date(2026, 10, 2))
        await self._item(world, meeting, "Later", date(2026, 12, 2))

        items = await MeetingsService(world.db).get_open_action_items(world.org_id)
        assert [i.description for i in items] == ["Late", "Later", "Some day"]

    async def test_a_departed_member_cannot_be_given_one(self, world):
        meeting = await _meeting(world, date(2026, 10, 1))
        await world.db.execute(
            text("UPDATE users SET status = 'deceased' WHERE id = :id"),
            {"id": world.assignee.id},
        )
        service = MeetingsService(world.db)
        item, error = await service.create_action_item(
            UUID(meeting.id),
            world.org_id,
            {"description": "Order hose", "assigned_to": world.assignee.id},
        )
        assert item is None
        assert error == "Invalid assignee: choose an active member"

    async def test_an_item_whose_owner_has_left_can_still_be_closed(self, world):
        meeting = await _meeting(world, date(2026, 10, 1))
        owner = str(world.assignee.id)
        item = await self._item(world, meeting, "Order hose", owner=owner)
        await world.db.execute(
            text("UPDATE users SET status = 'deceased' WHERE id = :id"), {"id": owner}
        )
        saved, error = await MeetingsService(world.db).update_action_item(
            UUID(item.id), world.org_id, {"status": "completed", "assigned_to": owner}
        )
        assert error is None
        assert saved.completed_at is not None

    async def test_text_longer_than_the_column_is_refused_by_name(self, world):
        meeting = await _meeting(world, date(2026, 10, 1))
        async with await _meetings_client(world) as c:
            resp = await c.post(
                f"/meetings/{meeting.id}/action-items",
                json={"description": "é" * 40_000},
            )
        assert resp.status_code == 422, resp.text
        assert "too long to store" in resp.text


class TestMeetingFilters:
    async def test_a_status_that_does_not_exist_is_refused_not_ignored(self, world):
        await _meeting(world, date(2026, 10, 1))
        async with await _meetings_client(world) as c:
            wrong = await c.get("/meetings", params={"status": "aproved"})
            right = await c.get("/meetings", params={"status": "approved"})
        assert wrong.status_code == 422
        assert right.json()["total"] == 0


class TestInlineMotions:
    async def test_a_motion_sent_with_the_minutes_keeps_its_section(self, world):
        created = await _create(
            world,
            sections=[{"key": "hose", "title": "Hose", "content": "x", "order": 0}],
            motions=[
                {
                    "motion_text": "Buy hose",
                    "section_key": "hose",
                    "status": "passed",
                }
            ],
        )
        (motion,) = created["motions"]
        assert motion["section_key"] == "hose"

    @pytest.mark.parametrize(
        "extra",
        [
            {"status": "pending"},
            {"section_key": "no_such_section"},
            {"acceptance": "as_submitted"},
        ],
    )
    async def test_what_the_motion_form_refuses_is_refused_here_too(self, world, extra):
        payload = {
            "title": "Monthly meeting",
            "meeting_date": "2026-10-01T19:00:00Z",
            "motions": [{"motion_text": "Buy hose", **extra}],
        }
        async with _client(world.db, world.secretary) as c:
            resp = await c.post("/minutes", json=payload)
        assert resp.status_code == 400, resp.text
        rows = await world.db.execute(select(Motion.id))
        assert rows.all() == []


class TestSections:
    async def test_two_sections_cannot_share_a_key(self, world):
        created = await _create(world)
        sections = [
            {"key": "notes", "title": "Notes", "content": "A", "order": 0},
            {"key": "notes", "title": "Notes", "content": "B", "order": 1},
        ]
        async with _client(world.db, world.secretary) as c:
            resp = await c.put(f"/minutes/{created['id']}", json={"sections": sections})
        assert resp.status_code == 422, resp.text

    async def test_an_outline_keeps_what_was_recorded_about_a_section(self, world):
        created = await _create(world)
        row = await world.db.get(MeetingMinutes, created["id"])
        key = row.sections[0]["key"]
        row.sections = [
            {
                **section,
                **(
                    {"presenter": "Chief Lee", "not_taken_up": True}
                    if section["key"] == key
                    else {}
                ),
            }
            for section in row.sections
        ]
        await world.db.flush()
        async with _client(world.db, world.secretary) as c:
            outline = await c.post(
                "/minutes/templates",
                json={
                    "name": "Short",
                    "meeting_type": "business",
                    "sections": [{"key": key, "title": "First", "order": 0}],
                },
            )
            assert outline.status_code == 201, outline.text
            resp = await c.post(
                f"/minutes/{created['id']}/apply-outline",
                json={"template_id": outline.json()["id"]},
            )
        assert resp.status_code == 200, resp.text
        kept = next(s for s in resp.json()["sections"] if s["key"] == key)
        assert kept["presenter"] == "Chief Lee"
        assert kept["not_taken_up"] is True


class TestFindingMinutes:
    async def _circulated(self, world) -> dict[str, Any]:
        created = await _create(world, title="October meeting")
        await _fill_required_sections(world, created["id"])
        async with _client(world.db, world.secretary) as c:
            resp = await c.post(f"/minutes/{created['id']}/submit")
        assert resp.status_code == 200, resp.text
        return created

    async def test_a_members_status_filter_is_applied(self, world):
        await self._circulated(world)
        adopted = await _create(world, title="September meeting")
        await _approve(world, adopted["id"])

        async with _client(world.db, world.member) as c:
            every = (await c.get("/minutes")).json()
            only = (await c.get("/minutes?status_filter=approved")).json()
            draft = (await c.get("/minutes?status_filter=draft")).json()
        assert {m["title"] for m in every} == {"October meeting", "September meeting"}
        assert [m["title"] for m in only] == ["September meeting"]
        assert draft == []

    async def test_the_list_and_the_search_read_the_sections(self, world):
        await _create(
            world,
            sections=[
                {
                    "key": "hose",
                    "title": "Equipment",
                    "content": "The Halligan is missing.",
                    "order": 0,
                }
            ],
        )
        async with _client(world.db, world.secretary) as c:
            listed = (await c.get("/minutes?search=halligan")).json()
            keyed = (await c.get("/minutes?search=content")).json()
            found = (await c.get("/minutes/search?q=halligan")).json()
        assert len(listed) == 1
        assert keyed == []
        assert found[0]["match_field"] == "Equipment"
        assert "Halligan" in found[0]["snippet"]

    async def test_the_archive_says_when_more_minutes_matched(self, world):
        for n in range(3):
            await _create(world, title=f"Pump committee {n}")
        async with _client(world.db, world.secretary) as c:
            two = (await c.get("/minutes/archive-search?q=pump&limit=2")).json()
            all_ = (await c.get("/minutes/archive-search?q=pump&limit=3")).json()
        assert (len(two["hits"]), two["more"]) == (2, True)
        assert (len(all_["hits"]), all_["more"]) == (3, False)


class TestQuorumSettings:
    async def test_circulated_minutes_keep_their_quorum_rule(self, world):
        created = await TestFindingMinutes()._circulated(world)
        async with _client(world.db, world.secretary) as c:
            resp = await c.patch(
                f"/minutes/{created['id']}/quorum-config",
                params={"quorum_type": "count", "quorum_threshold": 5},
            )
        assert resp.status_code == 400, resp.text
        assert "Recall them" in resp.json()["detail"]


class TestLibraryCopy:
    async def test_a_long_title_is_shortened_for_the_library(self, world):
        title = "Annual meeting of the whole department " * 7 + "end"
        assert 255 < len(title) <= 300
        created = await _create(
            world,
            title=title,
            # 9 PM on the 1st in New York.
            when=datetime(2026, 10, 2, 1, 0, tzinfo=timezone.utc),
        )
        await world.db.execute(
            text("UPDATE organizations SET timezone = :tz WHERE id = :id"),
            {"tz": "America/New_York", "id": world.org_id},
        )
        await _approve(world, created["id"])
        async with _client(world.db, world.secretary) as c:
            resp = await c.post(f"/minutes/{created['id']}/publish")
        assert resp.status_code == 200, resp.text
        document = (
            await world.db.execute(
                select(Document).where(Document.source_id == created["id"])
            )
        ).scalar_one()
        assert document.name.endswith("…")
        assert len(document.name) <= 255
        assert title.strip() in document.content_html
        assert document.description == "Meeting minutes from 2026-10-01"


class TestCarryForward:
    async def test_a_restricted_meetings_items_stay_out_of_open_minutes(self, world):
        event = Event(
            organization_id=world.org_id,
            title="Closed hearing",
            event_type="business_meeting",
            start_datetime=datetime(2026, 9, 1, 19, tzinfo=timezone.utc),
            end_datetime=datetime(2026, 9, 1, 20, tzinfo=timezone.utc),
            is_restricted=True,
        )
        world.db.add(event)
        await world.db.flush()
        september = datetime(2026, 9, 1, 19, tzinfo=timezone.utc)
        closed = await _create(
            world, when=september, items=[{"description": "Interview the member"}]
        )
        await _approve(world, closed["id"])
        row = await world.db.get(MeetingMinutes, closed["id"])
        row.event_id = event.id
        opened = await _create(
            world, when=september, items=[{"description": "Order hose"}]
        )
        await _approve(world, opened["id"])
        await world.db.flush()

        target = await _create(world)
        async with _client(world.db, world.secretary) as c:
            resp = await c.get(f"/minutes/{target['id']}/open-action-items")
        assert resp.status_code == 200, resp.text
        assert [i["description"] for i in resp.json()] == ["Order hose"]
