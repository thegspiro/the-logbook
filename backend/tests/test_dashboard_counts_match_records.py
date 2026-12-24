"""Dashboard and administration-hub figures against the records they describe.

Each test here writes rows a screen should, or should not, count and reads the
figure back through the code that serves it: a cancelled shift is not one of
today's, a draft event is not upcoming, and a queue that could not be read is
unknown rather than empty.
"""

import uuid
from datetime import date, datetime, time, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.dashboard import (
    get_community_engagement,
    get_operations_dashboard,
)
from app.models.event import Event, EventRSVP, EventType, RSVPStatus
from app.models.grant import GrantOpportunity
from app.models.training import Shift, ShiftStatus
from app.models.user import Organization, Position, User, UserStatus
from app.services import admin_hub_service
from app.services.admin_hub_service import (
    ATTENTION_METRIC_KEY,
    MODULE_REGISTRY,
    UNKNOWN_VALUE,
    AdminHubService,
    MetricContext,
)
from app.services.community_engagement_service import CommunityEngagementService
from app.services.dashboard_widget_service import DashboardWidgetService

pytestmark = [pytest.mark.integration]

ZONE = "America/New_York"


async def _department(
    db: AsyncSession, permissions: list[str], timezone_name: str = ZONE
) -> tuple[Organization, User]:
    handle = uuid.uuid4().hex[:10]
    org = Organization(
        id=str(uuid.uuid4()),
        name="Figures Department",
        slug=f"figures-{handle}",
        timezone=timezone_name,
    )
    db.add(org)
    await db.flush()
    position = Position(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name=f"Role {handle}",
        slug=f"role-{handle}",
        permissions=permissions,
    )
    db.add(position)
    await db.flush()
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"officer-{handle}",
        email=f"{handle}@figures.test",
        first_name="Test",
        last_name="Officer",
        password_hash="x",
        status=UserStatus.ACTIVE,
    )
    user.positions = [position]
    db.add(user)
    await db.flush()
    return org, user


async def _event(
    db: AsyncSession, org: Organization, start: datetime, **columns: Any
) -> Event:
    event = Event(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        start_datetime=start,
        end_datetime=start + timedelta(hours=1),
        **{
            "title": "Open house",
            "event_type": EventType.PUBLIC_EDUCATION,
            "is_draft": False,
            "is_cancelled": False,
            **columns,
        },
    )
    db.add(event)
    await db.flush()
    return event


async def _going(
    db: AsyncSession, event: Event, user: User, checked_in: bool = False
) -> None:
    db.add(
        EventRSVP(
            id=str(uuid.uuid4()),
            organization_id=event.organization_id,
            event_id=event.id,
            user_id=user.id,
            status=RSVPStatus.GOING,
            checked_in=checked_in,
        )
    )
    await db.flush()


async def _context(db: AsyncSession, user: User) -> MetricContext:
    return await AdminHubService(db)._context(user)


async def _metric(db: AsyncSession, user: User, key: str) -> tuple[str, str]:
    metric = next(m for m in MODULE_REGISTRY["events"].metrics if m.key == key)
    return await metric.resolve(await _context(db, user))


async def _queue(db: AsyncSession, user: User, module: str) -> dict[str, Any]:
    items = await MODULE_REGISTRY[module].attention(await _context(db, user))
    return {item.key: item for item in items}


class TestEventsHub:
    async def test_draft_events_are_not_scheduled(self, db_session):
        org, user = await _department(db_session, ["events.manage"])
        soon = datetime.now(timezone.utc) + timedelta(days=3)
        for draft in (False, True):
            await _event(
                db_session,
                org,
                soon,
                event_type=EventType.TRAINING,
                requires_rsvp=True,
                is_draft=draft,
            )

        assert (await _metric(db_session, user, "upcoming_events"))[0] == "1"
        assert (await _metric(db_session, user, "training_events"))[0] == "1"
        queue = await _queue(db_session, user, "events")
        assert queue["events_without_rsvps"].count == 1

    async def test_a_cancelled_event_does_not_lower_the_attendance_rate(
        self, db_session
    ):
        org, user = await _department(db_session, ["events.manage"])
        past = datetime.now(timezone.utc) - timedelta(days=4)
        await _going(db_session, await _event(db_session, org, past), user, True)
        called_off = await _event(db_session, org, past, is_cancelled=True)
        await _going(db_session, called_off, user)

        value, context = await _metric(db_session, user, "attendance_rate")

        assert (value, context) == ("100%", "1 of 1, last 90 days")

    async def test_an_event_this_evening_starts_today(self, db_session, monkeypatch):
        """Eight in the evening in New York is already tomorrow in UTC."""
        org, user = await _department(db_session, ["events.manage"])
        local_day = date(2026, 12, 9)
        evening = datetime.combine(local_day, time(20, 0), ZoneInfo(ZONE))
        frozen = datetime.combine(local_day, time(9, 0), ZoneInfo(ZONE))

        # type(datetime), not type: the Clock Shift workflow replaces datetime
        # with a class that has a metaclass of its own, and a subclass's
        # metaclass must derive from it.
        class _AnyDatetime(type(datetime)):
            def __instancecheck__(cls, value):
                return isinstance(value, datetime)

        class _Clock(datetime, metaclass=_AnyDatetime):
            @classmethod
            def now(cls, tz=None):
                return frozen.astimezone(tz)

        monkeypatch.setattr(admin_hub_service, "datetime", _Clock)
        await _event(
            db_session, org, evening.astimezone(timezone.utc), requires_rsvp=True
        )

        queue = await _queue(db_session, user, "events")

        assert queue["events_without_rsvps"].detail == "soonest starts today"


class TestAQueueThatCannotBeRead:
    async def test_is_reported_as_unknown_not_as_nothing_waiting(
        self, db_session, monkeypatch
    ):
        _, user = await _department(db_session, ["events.manage"])

        async def broken(_ctx):
            raise RuntimeError("query failed")

        monkeypatch.setattr(MODULE_REGISTRY["events"], "attention", broken)

        summary = await AdminHubService(db_session).get_summary("events", user)

        card = next(m for m in summary.metrics if m.key == ATTENTION_METRIC_KEY)
        assert card.value == UNKNOWN_VALUE
        assert card.context == "could not be calculated"


class TestOperationsShifts:
    async def test_cancelled_shifts_are_not_counted(self, db_session, monkeypatch):
        org, user = await _department(
            db_session, ["scheduling.manage", "scheduling.view"]
        )
        today = datetime.now(ZoneInfo(ZONE)).date()
        start = datetime.combine(today, time(12, 0), ZoneInfo(ZONE))
        for status in (ShiftStatus.SCHEDULED, ShiftStatus.CANCELLED):
            db_session.add(
                Shift(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    shift_date=today,
                    start_time=start.astimezone(timezone.utc),
                    status=status,
                )
            )
        await db_session.flush()

        board = await get_operations_dashboard(db_session, user)

        counts = {
            item.key: item.count for section in board.sections for item in section.items
        }
        assert counts["today_shifts"] == 1
        assert counts["unassigned_shift_officers"] == 1


class TestGrantDeadlines:
    @pytest.mark.parametrize("period", ["month", "quarter", "year", "rolling_30"])
    async def test_counts_the_thirty_days_the_card_names(self, db_session, period):
        org, _ = await _department(db_session, [])
        today = datetime.now(ZoneInfo(ZONE)).date()
        for offset in (-1, 0, 12, 30, 31):
            db_session.add(
                GrantOpportunity(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    name=f"Grant {offset}",
                    agency="Test agency",
                    deadline_date=today + timedelta(days=offset),
                    is_active=True,
                )
            )
        await db_session.flush()

        block = await DashboardWidgetService(db_session).fundraising(
            str(org.id), period
        )

        assert block["grant_deadlines_30_days"] == 3


class TestOutreachDrafts:
    async def test_a_draft_is_not_a_public_event(self, db_session):
        """The pulse card and the Outreach Impact tab it opens agree."""
        org, user = await _department(db_session, ["events.manage"])
        now = datetime.now(timezone.utc)
        for draft in (False, True):
            await _event(db_session, org, now - timedelta(minutes=1), is_draft=draft)
            await _event(db_session, org, now + timedelta(days=60), is_draft=draft)

        pulse = await DashboardWidgetService(db_session).community(
            str(org.id), "rolling_30"
        )
        held = await CommunityEngagementService(db_session).events(str(org.id), "all")
        report = await get_community_engagement(
            period="all", db=db_session, current_user=user
        )

        assert pulse["public_events"] == 1
        assert len(held) == 1
        assert report.total_public_events == 2
        assert report.upcoming_public_events == 1
        assert report.upcoming_events == 1
