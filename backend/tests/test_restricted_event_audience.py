"""Restricted events are seen only by their audience (owner decisions, 2026-12-19).

The audience is the event's positions (live: whoever holds one now), members
added to a date by name, minus members removed from it, plus the organizers
and anyone holding ``events.manage``. Everyone else gets nothing: the event is
absent from the list and a request for it by id is a 404. Public and outbound
readers never carry one.
"""

import json
import uuid
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import BackgroundTasks, HTTPException
from sqlalchemy import bindparam, select, text
from sqlalchemy.orm import selectinload

from app.api.v1.endpoints import events as ep
from app.core.event_audience import (
    PRIVATE_MEETING_TITLE,
    reset_event_viewer,
    set_event_viewer,
)
from app.models.event import AudienceEntryKind, Event, EventAudienceEntry
from app.schemas.event import EventCreate, EventUpdate
from app.services.event_service import EventService
from app.services.location_service import LocationService
from app.services.public_events import upcoming_public_events

pytestmark = pytest.mark.integration

BOARD_MEETING = "Board of Directors"
OPEN_DRILL = "Hose drill"


def _uid() -> str:
    return str(uuid.uuid4())


@contextmanager
def as_viewer(caller):
    token = set_event_viewer(caller)
    try:
        yield
    finally:
        reset_event_viewer(token)


@asynccontextmanager
async def _statements(db_session):
    """The SQL the session sends while the block runs, lower-cased."""
    from sqlalchemy import event as sa_event

    sent: list[str] = []

    def record(conn, cursor, statement, *_):
        sent.append(" ".join(statement.split()).lower())

    conn = (await db_session.connection()).sync_connection
    sa_event.listen(conn, "before_cursor_execute", record)
    try:
        yield sent
    finally:
        sa_event.remove(conn, "before_cursor_execute", record)


def _locked_audience_read(sent):
    return any(
        "from event_audience_entries" in s
        and ("lock in share mode" in s or "for share" in s)
        for s in sent
    )


def _caller(org_id, user_id, permissions=("events.view",)):
    return SimpleNamespace(
        id=user_id,
        username="caller",
        organization_id=org_id,
        rank=None,
        positions=[SimpleNamespace(permissions=list(permissions))],
        roles=[],
    )


async def _insert_user(db, org_id, name):
    user_id = _uid()
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :org, :un, :fn, 'Test', :em, 'hashed', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"u{user_id[:8]}",
            "fn": name,
            "em": f"{user_id[:8]}@test.com",
        },
    )
    return user_id


async def _insert_position(db, org_id, name):
    position_id = _uid()
    await db.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, permissions) "
            "VALUES (:id, :org, :name, :slug, '[]')"
        ),
        {
            "id": position_id,
            "org": org_id,
            "name": name,
            "slug": f"p-{position_id[:8]}",
        },
    )
    return position_id


async def _hold(db, user_id, position_id):
    await db.execute(
        text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
        {"u": user_id, "p": position_id},
    )


def _event_payload(title, start, **extra):
    return EventCreate(
        title=title,
        event_type="business_meeting",
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
        **extra,
    )


@pytest.fixture
async def department(db_session):
    org_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Audience FD', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"aud-{org_id[:8]}"},
    )
    people = {
        name: await _insert_user(db_session, org_id, name)
        for name in (
            "trustee",
            "recused",
            "guest",
            "organizer",
            "manager",
            "outsider",
        )
    }
    board = await _insert_position(db_session, org_id, "Trustee")
    other = await _insert_position(db_session, org_id, "Assistant Chief")
    await _hold(db_session, people["trustee"], board)
    await _hold(db_session, people["recused"], board)
    await _hold(db_session, people["outsider"], other)

    start = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(days=7)
    service = EventService(db_session)
    restricted = await service.create_event(
        _event_payload(
            BOARD_MEETING,
            start,
            is_restricted=True,
            organizer_id=uuid.UUID(people["organizer"]),
            audience_position_ids=[uuid.UUID(board)],
            audience_added_member_ids=[uuid.UUID(people["guest"])],
            audience_removed_member_ids=[uuid.UUID(people["recused"])],
        ),
        org_id,
        people["manager"],
        defer_commit=True,
    )
    await service.create_event(
        _event_payload(OPEN_DRILL, start + timedelta(days=1)),
        org_id,
        people["manager"],
        defer_commit=True,
    )
    return SimpleNamespace(
        org_id=org_id,
        people=people,
        board=board,
        other=other,
        restricted_id=str(restricted.id),
        start=start,
    )


async def _titles(db_session, caller):
    with as_viewer(caller):
        items = await ep.list_events(
            event_type=None,
            custom_category=None,
            exclude_event_types=None,
            start_after=None,
            start_before=None,
            end_after=None,
            end_before=None,
            include_cancelled=False,
            include_drafts=False,
            mandatory_only=False,
            skip=0,
            limit=100,
            db=db_session,
            current_user=caller,
        )
    return sorted(i.title for i in items)


async def _get(db_session, caller, event_id):
    with as_viewer(caller):
        return await ep.get_event(
            uuid.UUID(event_id), db=db_session, current_user=caller
        )


class TestWhoSeesIt:
    @pytest.mark.parametrize("who", ["trustee", "guest", "organizer"])
    async def test_the_audience_sees_it(self, db_session, department, who):
        caller = _caller(department.org_id, department.people[who])

        assert await _titles(db_session, caller) == [BOARD_MEETING, OPEN_DRILL]
        detail = await _get(db_session, caller, department.restricted_id)
        assert detail.title == BOARD_MEETING
        assert detail.is_restricted is True

    async def test_an_events_manager_sees_it(self, db_session, department):
        caller = _caller(
            department.org_id, department.people["manager"], ["events.manage"]
        )

        assert await _titles(db_session, caller) == [BOARD_MEETING, OPEN_DRILL]

    @pytest.mark.parametrize("who", ["outsider", "recused"])
    async def test_everyone_else_finds_nothing(self, db_session, department, who):
        caller = _caller(department.org_id, department.people[who])

        assert await _titles(db_session, caller) == [OPEN_DRILL]
        with pytest.raises(HTTPException) as exc:
            await _get(db_session, caller, department.restricted_id)
        assert exc.value.status_code == 404

    async def test_a_new_holder_gains_it_and_a_former_one_loses_it(
        self, db_session, department
    ):
        newcomer = _caller(department.org_id, department.people["outsider"])
        leaving = _caller(department.org_id, department.people["trustee"])

        await _hold(db_session, department.people["outsider"], department.board)
        await db_session.execute(
            text("DELETE FROM user_positions WHERE user_id = :u AND position_id = :p"),
            {"u": department.people["trustee"], "p": department.board},
        )

        assert BOARD_MEETING in await _titles(db_session, newcomer)
        assert BOARD_MEETING not in await _titles(db_session, leaving)

    @pytest.mark.parametrize(
        ("who", "permissions"),
        [("organizer", ["events.view"]), ("manager", ["events.manage"])],
    )
    async def test_whoever_runs_it_gets_the_audience_in_the_detail(
        self, db_session, department, who, permissions
    ):
        caller = _caller(department.org_id, department.people[who], permissions)

        detail = await _get(db_session, caller, department.restricted_id)

        assert [str(i) for i in detail.audience_position_ids] == [department.board]
        assert [str(i) for i in detail.audience_added_member_ids] == [
            department.people["guest"]
        ]
        assert [str(i) for i in detail.audience_removed_member_ids] == [
            department.people["recused"]
        ]

    @pytest.mark.parametrize("who", ["trustee", "guest"])
    async def test_an_invited_member_is_not_told_who_else_was_or_was_not(
        self, db_session, department, who
    ):
        caller = _caller(department.org_id, department.people[who])

        detail = await _get(db_session, caller, department.restricted_id)

        assert detail.is_restricted is True
        assert detail.audience_position_ids == []
        assert detail.audience_added_member_ids == []
        assert detail.audience_removed_member_ids == []


class TestSavingTheAudience:
    async def test_an_edit_replaces_only_the_lists_it_sends(
        self, db_session, department
    ):
        await EventService(db_session).update_event(
            department.restricted_id,
            department.org_id,
            EventUpdate(audience_position_ids=[uuid.UUID(department.other)]),
            department.people["manager"],
            defer_commit=True,
        )

        rows = (
            await db_session.execute(
                select(EventAudienceEntry.kind).where(
                    EventAudienceEntry.event_id == department.restricted_id
                )
            )
        ).scalars()
        assert sorted(rows) == sorted(
            [
                AudienceEntryKind.POSITION.value,
                AudienceEntryKind.MEMBER_ADDED.value,
                AudienceEntryKind.MEMBER_REMOVED.value,
            ]
        )
        outsider = _caller(department.org_id, department.people["outsider"])
        assert BOARD_MEETING in await _titles(db_session, outsider)

    async def test_adding_a_recused_member_lifts_the_recusal(
        self, db_session, department
    ):
        await EventService(db_session).update_event(
            department.restricted_id,
            department.org_id,
            EventUpdate(
                audience_added_member_ids=[uuid.UUID(department.people["recused"])]
            ),
            department.people["manager"],
            defer_commit=True,
        )

        recused = _caller(department.org_id, department.people["recused"])
        assert BOARD_MEETING in await _titles(db_session, recused)
        removed = (
            await db_session.execute(
                select(EventAudienceEntry.user_id).where(
                    EventAudienceEntry.event_id == department.restricted_id,
                    EventAudienceEntry.kind == AudienceEntryKind.MEMBER_REMOVED.value,
                )
            )
        ).scalars()
        assert list(removed) == []

    async def test_another_departments_position_is_refused(
        self, db_session, department
    ):
        foreign_org = _uid()
        await db_session.execute(
            text(
                "INSERT INTO organizations (id, name, organization_type, slug, "
                "timezone) VALUES (:id, 'Other FD', 'fire_department', :slug, 'UTC')"
            ),
            {"id": foreign_org, "slug": f"oth-{foreign_org[:8]}"},
        )
        foreign = await _insert_position(db_session, foreign_org, "Trustee")

        with pytest.raises(ValueError, match="Invalid position"):
            await EventService(db_session).create_event(
                _event_payload(
                    "Leaky",
                    department.start,
                    is_restricted=True,
                    audience_position_ids=[uuid.UUID(foreign)],
                ),
                department.org_id,
                department.people["manager"],
                defer_commit=True,
            )

    async def test_a_virtual_meeting_books_no_room(self, db_session, department):
        with pytest.raises(ValueError, match="does not book a room"):
            await EventService(db_session).create_event(
                _event_payload(
                    "Zoom board",
                    department.start,
                    attendance_mode="virtual",
                    location="Room 2",
                ),
                department.org_id,
                department.people["manager"],
                defer_commit=True,
            )

    async def test_an_in_person_event_keeps_no_link(self, db_session, department):
        event = await EventService(db_session).create_event(
            _event_payload(
                "Plain",
                department.start,
                virtual_meeting_url="https://meet.example.org/abc",
            ),
            department.org_id,
            department.people["manager"],
            defer_commit=True,
        )

        assert event.virtual_meeting_url is None

    async def test_a_duplicate_keeps_positions_but_not_named_members(
        self, db_session, department
    ):
        copy = await EventService(db_session).duplicate_event(
            department.restricted_id, department.org_id, department.people["manager"]
        )

        rows = (
            await db_session.execute(
                select(EventAudienceEntry.kind, EventAudienceEntry.position_id).where(
                    EventAudienceEntry.event_id == str(copy.id)
                )
            )
        ).all()
        assert copy.is_restricted is True
        assert [tuple(r) for r in rows] == [
            (AudienceEntryKind.POSITION.value, department.board)
        ]


class TestSeries:
    async def test_every_occurrence_carries_the_audience(self, db_session, department):
        events, error = await EventService(db_session).create_recurring_event(
            {
                "title": "Monthly board",
                "event_type": "business_meeting",
                "start_datetime": department.start,
                "end_datetime": department.start + timedelta(hours=2),
                "recurrence_pattern": "weekly",
                "recurrence_end_date": department.start + timedelta(days=20),
                "is_restricted": True,
                "audience_position_ids": [uuid.UUID(department.board)],
            },
            department.org_id,
            department.people["manager"],
        )

        assert error is None
        assert len(events) == 3
        counts = (
            await db_session.execute(
                text(
                    "SELECT COUNT(*) FROM event_audience_entries "
                    "WHERE event_id IN :ids AND position_id = :p"
                ).bindparams(bindparam("ids", expanding=True)),
                {"ids": [str(e.id) for e in events], "p": department.board},
            )
        ).scalar()
        assert counts == 3
        outsider = _caller(department.org_id, department.people["outsider"])
        assert "Monthly board" not in await _titles(db_session, outsider)

    async def test_a_series_cannot_go_virtual_while_a_later_date_has_a_room(
        self, db_session, department
    ):
        service = EventService(db_session)
        events, error = await service.create_recurring_event(
            {
                "title": "Board",
                "event_type": "business_meeting",
                "start_datetime": department.start,
                "end_datetime": department.start + timedelta(hours=2),
                "recurrence_pattern": "weekly",
                "recurrence_end_date": department.start + timedelta(days=14),
            },
            department.org_id,
            department.people["manager"],
        )
        assert error is None
        await db_session.execute(
            text("UPDATE events SET location = 'Room 2' WHERE id = :id"),
            {"id": str(events[-1].id)},
        )

        with pytest.raises(ValueError, match="does not book a room"):
            await service.update_future_events(
                events[0].id,
                department.org_id,
                EventUpdate(attendance_mode="virtual"),
                department.people["manager"],
            )

    async def test_a_rolling_series_grows_with_its_positions_only(
        self, db_session, department
    ):
        from app.services.scheduled_tasks import run_rolling_recurrence_extend

        events, error = await EventService(db_session).create_recurring_event(
            {
                "title": "Weekly board",
                "event_type": "business_meeting",
                "start_datetime": department.start,
                "end_datetime": department.start + timedelta(hours=2),
                "recurrence_pattern": "weekly",
                "recurrence_end_date": department.start + timedelta(days=14),
                "is_restricted": True,
                "audience_position_ids": [uuid.UUID(department.board)],
                "audience_added_member_ids": [uuid.UUID(department.people["guest"])],
            },
            department.org_id,
            department.people["manager"],
        )
        assert error is None
        parent_id = str(events[0].id)
        await db_session.execute(
            text("UPDATE events SET rolling_recurrence = 1 WHERE id = :id"),
            {"id": parent_id},
        )

        await run_rolling_recurrence_extend(db_session)

        grown = (
            (
                await db_session.execute(
                    select(Event)
                    .where(Event.recurrence_parent_id == parent_id)
                    .where(Event.id.not_in([str(e.id) for e in events]))
                )
            )
            .scalars()
            .all()
        )
        assert grown
        assert {e.is_restricted for e in grown} == {True}
        kinds = (
            await db_session.execute(
                select(EventAudienceEntry.kind, EventAudienceEntry.position_id).where(
                    EventAudienceEntry.event_id == str(grown[0].id)
                )
            )
        ).all()
        assert [tuple(k) for k in kinds] == [
            (AudienceEntryKind.POSITION.value, department.board)
        ]


class TestNeverLeavesTheDepartment:
    async def test_not_on_the_public_calendar(self, db_session, department):
        await db_session.execute(
            text(
                "UPDATE events SET event_type = 'public_education' "
                "WHERE organization_id = :org"
            ),
            {"org": department.org_id},
        )

        titles = [
            e.title for e in await upcoming_public_events(db_session, department.org_id)
        ]

        assert titles == [OPEN_DRILL]

    async def test_a_room_conflict_names_it_only_to_a_manager(
        self, db_session, department
    ):
        location_id = _uid()
        await db_session.execute(
            text(
                "INSERT INTO locations (id, organization_id, name) "
                "VALUES (:id, :org, 'Board room')"
            ),
            {"id": location_id, "org": department.org_id},
        )
        await db_session.execute(
            text("UPDATE events SET location_id = :loc WHERE id = :id"),
            {"loc": location_id, "id": department.restricted_id},
        )
        service = EventService(db_session)
        clash = _event_payload(
            "Clashing class", department.start, location_id=uuid.UUID(location_id)
        )

        with as_viewer(_caller(department.org_id, department.people["outsider"])):
            with pytest.raises(ValueError, match="already booked") as outsider_error:
                await service.create_event(
                    clash, department.org_id, department.people["outsider"]
                )
        with as_viewer(
            _caller(department.org_id, department.people["manager"], ["events.manage"])
        ):
            with pytest.raises(ValueError, match="already booked") as manager_error:
                await service.create_event(
                    clash, department.org_id, department.people["manager"]
                )

        assert PRIVATE_MEETING_TITLE in str(outsider_error.value)
        assert BOARD_MEETING not in str(outsider_error.value)
        assert BOARD_MEETING in str(manager_error.value)

    async def test_not_on_the_room_tablet(self, db_session, department):
        location_id = _uid()
        await db_session.execute(
            text(
                "INSERT INTO locations (id, organization_id, name) "
                "VALUES (:id, :org, 'Board room')"
            ),
            {"id": location_id, "org": department.org_id},
        )
        now = datetime.now(timezone.utc).replace(microsecond=0)
        await db_session.execute(
            text(
                "UPDATE events SET location_id = :loc, start_datetime = :s, "
                "end_datetime = :e WHERE organization_id = :org"
            ),
            {
                "loc": location_id,
                "s": now - timedelta(minutes=10),
                "e": now + timedelta(hours=1),
                "org": department.org_id,
            },
        )

        current = await LocationService(
            db_session
        ).get_current_events_in_check_in_window(
            location_id=uuid.UUID(location_id), organization_id=department.org_id
        )

        assert [e.title for e in current] == [OPEN_DRILL]

    async def test_code_with_no_viewer_is_not_filtered(self, db_session, department):
        rows = (
            await db_session.execute(
                select(Event.title).where(Event.organization_id == department.org_id)
            )
        ).scalars()

        assert sorted(rows) == [BOARD_MEETING, OPEN_DRILL]


class TestNoticesReachTheAudienceAlone:
    """Reminders and notices run with no viewer, so each sender narrows its
    own list (owner decision 2026-12-19: reminders only to the audience)."""

    AUDIENCE = ("trustee", "guest", "organizer")

    def _names(self, department, ids):
        by_id = {v: k for k, v in department.people.items()}
        return sorted(by_id[str(i)] for i in ids if str(i) in by_id)

    async def test_send_reminders_names_only_the_audience(self, db_session, department):
        ids, error = await EventService(db_session).send_event_reminders(
            uuid.UUID(department.restricted_id), department.org_id, "all"
        )

        assert error is None
        assert self._names(department, ids) == sorted(self.AUDIENCE)

    async def test_an_organizer_notice_reaches_only_the_audience(
        self, db_session, department
    ):
        count, _ = await EventService(db_session).send_event_notification(
            uuid.UUID(department.restricted_id),
            department.org_id,
            "announcement",
            target="all",
        )

        assert count == len(self.AUDIENCE)

    async def test_a_change_notice_skips_an_answer_from_outside(
        self, db_session, department
    ):
        service = EventService(db_session)
        event, _ = await service.get_event(
            uuid.UUID(department.restricted_id), department.org_id
        )
        everyone = list(department.people.values())

        kept = await service.current_member_ids(
            everyone, department.org_id, event=event
        )

        assert self._names(department, kept) == sorted(self.AUDIENCE)

    async def test_the_scheduled_reminder_reaches_only_the_audience(
        self, db_session, department
    ):
        from unittest.mock import AsyncMock, patch

        from app.models.notification import NotificationLog
        from app.services import scheduled_tasks
        from app.services.email_service import EmailService

        soon = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(hours=2)
        await EventService(db_session).create_event(
            _event_payload(
                "Board work session",
                soon,
                is_restricted=True,
                organizer_id=uuid.UUID(department.people["organizer"]),
                audience_position_ids=[uuid.UUID(department.board)],
                audience_added_member_ids=[uuid.UUID(department.people["guest"])],
                audience_removed_member_ids=[uuid.UUID(department.people["recused"])],
                send_reminders=True,
                reminder_schedule=[3],
                reminder_target="all",
            ),
            department.org_id,
            department.people["manager"],
        )

        with patch.object(
            EmailService, "send_event_reminder", AsyncMock(return_value=True)
        ):
            await scheduled_tasks.run_event_reminders(db_session)

        reminded = (
            await db_session.execute(
                select(NotificationLog.recipient_id).where(
                    NotificationLog.organization_id == department.org_id
                )
            )
        ).scalars()
        assert self._names(department, set(reminded)) == sorted(self.AUDIENCE)

    async def test_an_open_event_is_not_narrowed(self, db_session, department):
        service = EventService(db_session)
        drill = (
            await db_session.execute(
                select(Event).where(
                    Event.organization_id == department.org_id,
                    Event.title == OPEN_DRILL,
                )
            )
        ).scalar_one()

        ids, error = await service.send_event_reminders(
            uuid.UUID(str(drill.id)), department.org_id, "all"
        )

        assert error is None
        assert len(self._names(department, ids)) == len(department.people)


class TestASeriesWithNoModeKeepsNoLink:
    async def test_the_default_mode_drops_the_link(self, db_session, department):
        events, error = await EventService(db_session).create_recurring_event(
            {
                "title": "Weekly standup",
                "event_type": "business_meeting",
                "start_datetime": department.start,
                "end_datetime": department.start + timedelta(hours=1),
                "recurrence_pattern": "weekly",
                "recurrence_end_date": department.start + timedelta(days=13),
                "virtual_meeting_url": "https://meet.example.com/standup",
            },
            department.org_id,
            department.people["manager"],
        )

        assert error is None
        assert events
        assert {e.attendance_mode for e in events} == {"in_person"}
        assert {e.virtual_meeting_url for e in events} == {None}


class TestATrainingSessionFollowsItsEvent:
    async def test_an_outsider_gets_no_session_for_a_restricted_event(
        self, db_session, department
    ):
        from app.models.training import TrainingSession, TrainingType
        from app.services.training_session_service import TrainingSessionService

        db_session.add(
            TrainingSession(
                organization_id=department.org_id,
                event_id=department.restricted_id,
                course_name="Board orientation",
                training_type=TrainingType.CONTINUING_EDUCATION,
                credit_hours=1.0,
            )
        )
        await db_session.flush()
        service = TrainingSessionService(db_session)
        outsider = _caller(department.org_id, department.people["outsider"])
        trustee = _caller(department.org_id, department.people["trustee"])

        with as_viewer(outsider):
            hidden = await service.get_session_by_event(
                department.restricted_id, department.org_id
            )
        with as_viewer(trustee):
            shown = await service.get_session_by_event(
                department.restricted_id, department.org_id
            )

        assert hidden is None
        assert shown is not None


class TestAttendanceCreditOutlivesTheAudience:
    """A member who attended a restricted meeting and then left its audience
    keeps the credit, and sees the meeting in their own history (owner
    decision, 2026-12-19). Anyone else outside the audience sees only
    "Private meeting"."""

    async def _attended_three(self, db_session):
        from tests.test_event_count_requirement_service import (
            OUTREACH,
            _at,
            _event,
            _member,
            _org,
            _profile,
            _progress,
            _rsvp,
        )

        org = await _org(db_session)
        member = await _member(db_session, org)
        await _profile(db_session, org, [OUTREACH])
        for day in (1, 2, 3):
            meeting = await _event(
                db_session,
                org,
                _at(2, day),
                title=f"{BOARD_MEETING} {day}",
                is_restricted=True,
            )
            await _rsvp(db_session, org, meeting, member, checked_in=True)
        return org, member, _progress

    async def test_the_member_keeps_the_count_and_the_titles(self, db_session):
        org, member, _progress = await self._attended_three(db_session)

        with as_viewer(_caller(org.id, member.id)):
            [progress] = await _progress(db_session, org, member)

        assert progress.attended_count == 3
        assert progress.status == "met"
        assert {e.title for e in progress.events} == {
            f"{BOARD_MEETING} {day}" for day in (1, 2, 3)
        }

    async def test_an_officer_outside_it_sees_the_count_not_the_titles(
        self, db_session
    ):
        from tests.test_event_count_requirement_service import _member

        org, member, _progress = await self._attended_three(db_session)
        officer = await _member(db_session, org)

        with as_viewer(_caller(org.id, officer.id)):
            [progress] = await _progress(db_session, org, member)

        assert progress.attended_count == 3
        assert {e.title for e in progress.events} == {PRIVATE_MEETING_TITLE}


class TestNoVolunteerSheetOnARestrictedEvent:
    """A signup sheet is a shift every member sees, with the event's title,
    time and place in its notes."""

    async def test_a_restricted_event_cannot_plan_signups(self, db_session, department):
        with pytest.raises(ValueError, match="volunteer signups"):
            await EventService(db_session).create_event(
                EventCreate(
                    title="Board open house",
                    event_type="public_education",
                    start_datetime=department.start,
                    end_datetime=department.start + timedelta(hours=2),
                    is_restricted=True,
                    staffing_roles=[{"role": "greeter", "count": 2}],
                ),
                department.org_id,
                department.people["manager"],
                defer_commit=True,
            )

    async def test_a_restricted_event_cannot_open_signups(self, db_session, department):
        from app.services.event_staffing_service import open_event_staffing

        event = await EventService(db_session).create_event(
            EventCreate(
                title="Board open house",
                event_type="public_education",
                start_datetime=department.start,
                end_datetime=department.start + timedelta(hours=2),
                is_restricted=True,
            ),
            department.org_id,
            department.people["manager"],
            defer_commit=True,
        )

        error = await open_event_staffing(
            db_session,
            event,
            None,
            [{"role": "greeter", "count": 2}],
            department.people["manager"],
        )

        assert error is not None
        assert "volunteer signups" in error

    async def test_an_event_with_an_open_sheet_cannot_be_restricted(
        self, db_session, department
    ):
        from app.services.event_staffing_service import open_event_staffing

        service = EventService(db_session)
        fair = await service.create_event(
            EventCreate(
                title="Fair booth",
                event_type="public_education",
                start_datetime=department.start,
                end_datetime=department.start + timedelta(hours=2),
            ),
            department.org_id,
            department.people["manager"],
            defer_commit=True,
        )
        assert (
            await open_event_staffing(
                db_session,
                fair,
                None,
                [{"role": "greeter", "count": 2}],
                department.people["manager"],
            )
            is None
        )

        with pytest.raises(ValueError, match="volunteer signups"):
            await service.update_event(
                uuid.UUID(str(fair.id)),
                department.org_id,
                EventUpdate(is_restricted=True),
                department.people["manager"],
            )


class TestALocationAnotherEventHoldsIsKept:
    async def test_a_room_only_a_restricted_event_uses_is_deactivated(
        self, db_session, department
    ):
        from app.models.location import Location

        room = Location(
            organization_id=department.org_id, name="Board room", is_active=True
        )
        db_session.add(room)
        await db_session.flush()
        await db_session.execute(
            text("UPDATE events SET location_id = :room WHERE id = :id"),
            {"room": str(room.id), "id": department.restricted_id},
        )
        outsider = _caller(department.org_id, department.people["outsider"])

        with as_viewer(outsider):
            deleted = await LocationService(db_session).remove_location(room)

        assert deleted is False
        assert room.is_active is False


class TestLinkedMeetingRecordsFollowTheEvent:
    """A meeting record or minutes linked to a restricted event carry its
    title, agenda and attendees, and are read without going through it."""

    async def test_only_the_audience_finds_them(self, db_session, department):
        from datetime import date

        from app.models.meeting import Meeting, MeetingType
        from app.models.minute import MeetingMinutes

        record = Meeting(
            organization_id=department.org_id,
            title=BOARD_MEETING,
            meeting_type=MeetingType.BUSINESS,
            meeting_date=date(2026, 12, 1),
            event_id=department.restricted_id,
        )
        db_session.add(record)
        await db_session.flush()
        by_event = MeetingMinutes(
            organization_id=department.org_id,
            title=f"{BOARD_MEETING} minutes",
            meeting_date=department.start,
            event_id=department.restricted_id,
        )
        by_record = MeetingMinutes(
            organization_id=department.org_id,
            title=f"{BOARD_MEETING} notes",
            meeting_date=department.start,
            meeting_id=record.id,
        )
        db_session.add_all([by_event, by_record])
        await db_session.flush()

        async def found(who):
            caller = _caller(department.org_id, department.people[who])
            with as_viewer(caller):
                meetings = (
                    await db_session.execute(
                        select(Meeting.title).where(
                            Meeting.organization_id == department.org_id
                        )
                    )
                ).scalars()
                minutes = (
                    await db_session.execute(
                        select(MeetingMinutes.title).where(
                            MeetingMinutes.organization_id == department.org_id
                        )
                    )
                ).scalars()
                return sorted([*meetings, *minutes])

        assert await found("outsider") == []
        assert await found("trustee") == sorted(
            [BOARD_MEETING, f"{BOARD_MEETING} minutes", f"{BOARD_MEETING} notes"]
        )


async def _board_minutes(db_session, department):
    """A meeting record on the restricted event, minutes linked only to the
    record, and minutes of an open meeting."""
    from datetime import date

    from app.models.meeting import Meeting, MeetingType
    from app.models.minute import MeetingMinutes

    record = Meeting(
        organization_id=department.org_id,
        title=BOARD_MEETING,
        meeting_type=MeetingType.BUSINESS,
        meeting_date=date(2026, 12, 1),
        event_id=department.restricted_id,
    )
    db_session.add(record)
    await db_session.flush()
    board = MeetingMinutes(
        organization_id=department.org_id,
        title=f"{BOARD_MEETING} notes",
        meeting_date=department.start,
        meeting_id=record.id,
        submitted_by=department.people["manager"],
    )
    drill = MeetingMinutes(
        organization_id=department.org_id,
        title=f"{OPEN_DRILL} notes",
        meeting_date=department.start,
    )
    db_session.add_all([board, drill])
    await db_session.flush()
    return SimpleNamespace(record=record, board=board, drill=drill)


class TestWhatHangsOffARestrictedMeeting:
    """Rows read on their own that carry a restricted meeting's deliberation."""

    async def test_its_action_items_are_hidden(self, db_session, department):
        from app.models.meeting import MeetingActionItem
        from app.services.meetings_service import MeetingsService

        linked = await _board_minutes(db_session, department)
        db_session.add(
            MeetingActionItem(
                organization_id=department.org_id,
                meeting_id=linked.record.id,
                description="Review the chief's contract",
            )
        )
        await db_session.flush()

        async def open_items(who, permissions=("events.view",)):
            caller = _caller(department.org_id, department.people[who], permissions)
            with as_viewer(caller):
                items = await MeetingsService(db_session).get_open_action_items(
                    department.org_id
                )
            return [i.description for i in items]

        assert await open_items("outsider", ["meetings.manage"]) == []
        assert await open_items("trustee") == ["Review the chief's contract"]

    async def test_its_library_copy_is_hidden(self, db_session, department):
        from app.core.event_audience import MINUTES_SOURCE
        from app.models.document import Document

        linked = await _board_minutes(db_session, department)
        db_session.add(
            Document(
                organization_id=department.org_id,
                name=linked.board.title,
                source_type=MINUTES_SOURCE,
                source_id=linked.board.id,
            )
        )
        await db_session.flush()

        async def names(who):
            caller = _caller(department.org_id, department.people[who])
            with as_viewer(caller):
                return (
                    (
                        await db_session.execute(
                            select(Document.name).where(
                                Document.organization_id == department.org_id
                            )
                        )
                    )
                    .scalars()
                    .all()
                )

        assert await names("outsider") == []
        assert await names("trustee") == [linked.board.title]

    async def test_its_public_copy_is_never_served(self, db_session, department):
        from app.core.event_audience import public_minutes_clause
        from app.models.minute import MinutesPublicCopy

        linked = await _board_minutes(db_session, department)
        for minutes in (linked.board, linked.drill):
            db_session.add(
                MinutesPublicCopy(
                    organization_id=department.org_id,
                    minutes_id=minutes.id,
                    title=minutes.title,
                    meeting_type="business",
                    content={},
                    posted_at=department.start,
                )
            )
        await db_session.flush()

        served = (
            (
                await db_session.execute(
                    select(MinutesPublicCopy.title).where(
                        MinutesPublicCopy.organization_id == department.org_id,
                        public_minutes_clause(MinutesPublicCopy.minutes_id),
                    )
                )
            )
            .scalars()
            .all()
        )

        assert served == [f"{OPEN_DRILL} notes"]

    async def test_its_minutes_cannot_be_published(self, db_session, department):
        from app.models.user import User
        from app.services.event_audience_service import MINUTES_PUBLISH_REFUSAL
        from app.services.minutes_publishing_service import MinutesPublishingService

        linked = await _board_minutes(db_session, department)
        manager = await db_session.get(User, department.people["manager"])

        with pytest.raises(ValueError, match=MINUTES_PUBLISH_REFUSAL):
            await MinutesPublishingService(db_session).publish(
                linked.board, department.org_id, manager
            )

    async def test_circulation_mail_reaches_the_audience_alone(
        self, db_session, department
    ):
        from unittest.mock import AsyncMock, patch

        from app.services.email_service import EmailService
        from app.services.minutes_notifications import notify_minutes_circulated

        linked = await _board_minutes(db_session, department)
        sent_to = []

        async def _send(self, to_emails, **_kwargs):
            sent_to.extend(to_emails)
            return 1, 0

        with (
            patch.object(
                EmailService,
                "render_notice",
                AsyncMock(return_value=("s", "<p>h</p>", "t")),
            ),
            patch.object(EmailService, "send_email", _send),
        ):
            await notify_minutes_circulated(db_session, linked.board)

        expected = {
            f"{department.people[who][:8]}@test.com"
            for who in ("trustee", "guest", "organizer")
        }
        assert set(sent_to) == expected


async def _publish_to(db_session, department, target):
    await db_session.execute(
        text("UPDATE events SET minutes_publish_target = :t WHERE id = :id"),
        {"t": target, "id": department.restricted_id},
    )


class TestThePublishTargetOpensOnlyThePublishedCopy:
    """A private meeting chooses where its final minutes publish (owner
    decision, 2026-12-19). The published copy opens there; the minutes
    themselves stay with the audience."""

    async def _library_copy(self, db_session, department, minutes):
        from app.core.event_audience import MINUTES_SOURCE
        from app.models.document import Document

        db_session.add(
            Document(
                organization_id=department.org_id,
                name=minutes.title,
                source_type=MINUTES_SOURCE,
                source_id=minutes.id,
            )
        )
        await db_session.flush()

    async def _seen_by_outsider(self, db_session, department, model, column):
        caller = _caller(department.org_id, department.people["outsider"])
        with as_viewer(caller):
            return (
                (
                    await db_session.execute(
                        select(column).where(model.organization_id == department.org_id)
                    )
                )
                .scalars()
                .all()
            )

    @pytest.mark.parametrize(
        ("target", "opened"),
        [("none", False), ("library", True), ("public", False), ("both", True)],
    )
    async def test_the_library_copy_opens_only_to_the_library(
        self, db_session, department, target, opened
    ):
        from app.models.document import Document

        linked = await _board_minutes(db_session, department)
        await self._library_copy(db_session, department, linked.board)
        await _publish_to(db_session, department, target)

        names = await self._seen_by_outsider(
            db_session, department, Document, Document.name
        )

        assert names == ([linked.board.title] if opened else [])

    async def test_the_minutes_themselves_stay_with_the_audience(
        self, db_session, department
    ):
        from app.models.minute import MeetingMinutes

        linked = await _board_minutes(db_session, department)
        await self._library_copy(db_session, department, linked.board)
        await _publish_to(db_session, department, "both")

        titles = await self._seen_by_outsider(
            db_session, department, MeetingMinutes, MeetingMinutes.title
        )

        assert titles == [f"{OPEN_DRILL} notes"]

    async def test_a_copy_whose_minutes_are_gone_stays_hidden(
        self, db_session, department
    ):
        from app.core.event_audience import MINUTES_SOURCE
        from app.models.document import Document

        await _publish_to(db_session, department, "both")
        db_session.add(
            Document(
                organization_id=department.org_id,
                name="Orphaned copy",
                source_type=MINUTES_SOURCE,
                source_id=_uid(),
            )
        )
        await db_session.flush()

        names = await self._seen_by_outsider(
            db_session, department, Document, Document.name
        )

        assert names == []

    @pytest.mark.parametrize(
        ("target", "served"),
        [("none", False), ("library", False), ("public", True), ("both", True)],
    )
    async def test_the_public_page_serves_only_a_public_target(
        self, db_session, department, target, served
    ):
        from unittest.mock import AsyncMock, patch

        from app.models.minute import MinutesPublicCopy
        from app.services.minutes_publishing_service import MinutesPublishingService
        from app.utils.minutes_settings import MinutesPublishingSettings

        linked = await _board_minutes(db_session, department)
        for minutes in (linked.board, linked.drill):
            db_session.add(
                MinutesPublicCopy(
                    organization_id=department.org_id,
                    minutes_id=minutes.id,
                    title=minutes.title,
                    meeting_type="business",
                    content={},
                    posted_at=department.start,
                )
            )
        await db_session.flush()
        await _publish_to(db_session, department, target)

        public_on = MinutesPublishingSettings(
            public_posting=True, executive_library=False, executive_public=False
        )
        with patch(
            "app.services.minutes_publishing_service.load_minutes_publishing_settings",
            AsyncMock(return_value=public_on),
        ):
            copies, _ = await MinutesPublishingService(db_session).list_public(
                department.org_id
            )

        expected = [linked.board.title] if served else []
        assert sorted(c.title for c in copies) == sorted(
            [*expected, f"{OPEN_DRILL} notes"]
        )

    @pytest.mark.parametrize(
        ("target", "posted"),
        [("library", False), ("public", True), ("both", True)],
    )
    async def test_publishing_posts_the_public_copy_only_where_chosen(
        self, db_session, department, target, posted
    ):
        from unittest.mock import AsyncMock, patch

        from app.models.user import User
        from app.services.minutes_publishing_service import MinutesPublishingService
        from app.utils.minutes_settings import MinutesPublishingSettings

        linked = await _board_minutes(db_session, department)
        await _publish_to(db_session, department, target)
        manager = await db_session.get(User, department.people["manager"])
        service = MinutesPublishingService(db_session)
        post = AsyncMock(return_value=SimpleNamespace(id="copy"))
        public_on = MinutesPublishingSettings(
            public_posting=True, executive_library=False, executive_public=False
        )
        module = "app.services.minutes_publishing_service"
        with (
            patch(
                f"{module}.load_minutes_publishing_settings",
                AsyncMock(return_value=public_on),
            ),
            patch(
                f"{module}.DocumentService.publish_minutes",
                AsyncMock(return_value=SimpleNamespace(id="doc")),
            ),
            patch(
                f"{module}.DocumentService._current_revision_version",
                AsyncMock(return_value=1),
            ),
            patch.object(service, "_post_public", post),
        ):
            outcome = await service.publish(linked.board, department.org_id, manager)

        assert outcome.public_allowed is posted
        assert post.await_count == (1 if posted else 0)

    async def test_two_meetings_publish_only_where_both_do(
        self, db_session, department
    ):
        from app.core.event_audience import publish_places

        library = SimpleNamespace(minutes_publish_target="library")
        both = SimpleNamespace(minutes_publish_target="both")
        public = SimpleNamespace(minutes_publish_target="public")

        assert publish_places([library, both]) == {"library"}
        assert publish_places([library, public]) == frozenset()

    async def test_the_status_says_where_the_meeting_publishes(
        self, db_session, department
    ):
        from app.services.minutes_publishing_service import MinutesPublishingService

        linked = await _board_minutes(db_session, department)
        service = MinutesPublishingService(db_session)

        await _publish_to(db_session, department, "none")
        kept = await service.status(linked.board, department.org_id)
        await _publish_to(db_session, department, "both")
        opened = await service.status(linked.board, department.org_id)
        other = await service.status(linked.drill, department.org_id)

        assert (kept["library_allowed"], kept["private_meeting_places"]) == (
            False,
            [],
        )
        assert opened["library_allowed"] is True
        assert opened["private_meeting_places"] == ["library", "public"]
        assert other["private_meeting_places"] is None

    async def test_only_an_events_manager_changes_where_it_publishes(
        self, db_session, department
    ):
        from app.services.event_service import AUDIENCE_CHANGE_REFUSAL

        service = EventService(db_session)
        service.may_change_audience = False

        with pytest.raises(ValueError, match=AUDIENCE_CHANGE_REFUSAL):
            await service.update_event(
                department.restricted_id,
                department.org_id,
                EventUpdate(minutes_publish_target="public"),
                department.people["manager"],
                defer_commit=True,
            )

    async def test_an_events_manager_saves_where_it_publishes(
        self, db_session, department
    ):
        saved = await EventService(db_session).update_event(
            department.restricted_id,
            department.org_id,
            EventUpdate(minutes_publish_target="library"),
            department.people["manager"],
            defer_commit=True,
        )

        assert saved is not None
        assert saved.minutes_publish_target == "library"

    async def test_the_files_the_copy_lists_open_with_it(self, db_session, department):
        from unittest.mock import AsyncMock, patch

        from app.api.v1.endpoints import documents as documents_ep
        from app.core.event_audience import MINUTES_SOURCE
        from app.models.document import Document
        from app.models.minute import MinutesAttachment
        from app.models.user import User

        linked = await _board_minutes(db_session, department)
        copy = Document(
            organization_id=department.org_id,
            name=linked.board.title,
            source_type=MINUTES_SOURCE,
            source_id=linked.board.id,
        )
        db_session.add(copy)
        await db_session.flush()
        linked.board.published_document_id = copy.id
        db_session.add(
            MinutesAttachment(
                organization_id=department.org_id,
                minutes_id=linked.board.id,
                title="Budget",
                original_name="budget.pdf",
                file_path="minutes/budget.pdf",
                mime_type="application/pdf",
                file_size=1,
                sha256="0" * 64,
                published_at=department.start,
            )
        )
        await db_session.flush()
        await _publish_to(db_session, department, "library")
        outsider = await db_session.get(User, department.people["outsider"])

        with (
            patch.object(
                documents_ep.DocumentsService,
                "can_access_document",
                AsyncMock(return_value=True),
            ),
            as_viewer(_caller(department.org_id, department.people["outsider"])),
        ):
            files = await documents_ep.list_published_minutes_attachments(
                uuid.UUID(copy.id), db=db_session, current_user=outsider
            )

        assert [f.title for f in files] == ["Budget"]

    async def test_an_unknown_target_is_refused(self):
        from pydantic import ValidationError

        with pytest.raises(ValidationError, match="minutes_publish_target"):
            EventUpdate(minutes_publish_target="everyone")


class TestTheEventFolderFollowsTheEvent:
    async def test_its_folder_and_files_are_hidden(self, db_session, department):
        from app.models.document import Document, DocumentFolder
        from app.services.documents_service import DocumentsService

        folder = await DocumentsService(db_session).ensure_event_folder(
            department.org_id, department.restricted_id, BOARD_MEETING
        )
        db_session.add(
            Document(
                organization_id=department.org_id,
                name="Budget draft",
                folder_id=folder.id,
            )
        )
        await db_session.flush()

        async def seen(who):
            caller = _caller(department.org_id, department.people[who])
            with as_viewer(caller):
                folders = (
                    (
                        await db_session.execute(
                            select(DocumentFolder.id).where(
                                DocumentFolder.id == folder.id
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
                documents = (
                    (
                        await db_session.execute(
                            select(Document.name)
                            .join(
                                DocumentFolder, DocumentFolder.id == Document.folder_id
                            )
                            .where(Document.organization_id == department.org_id)
                        )
                    )
                    .scalars()
                    .all()
                )
                # Read alone, as get_document_by_id reads it.
                alone = (
                    (
                        await db_session.execute(
                            select(Document.name).where(
                                Document.organization_id == department.org_id
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
            return len(folders), documents, alone

        assert await seen("outsider") == (0, [], [])
        assert await seen("trustee") == (1, ["Budget draft"], ["Budget draft"])


async def _restricted_event(db_session, department):
    from app.core.event_audience import INCLUDE_RESTRICTED

    return (
        await db_session.execute(
            select(Event)
            .where(Event.id == department.restricted_id)
            .execution_options(**{INCLUDE_RESTRICTED: True})
        )
    ).scalar_one()


async def _waiver_request(db_session, department, who="trustee"):
    from app.models.attendance_waiver import (
        AttendanceWaiverRequest,
        AttendanceWaiverWorkflow,
    )

    request = AttendanceWaiverRequest(
        organization_id=department.org_id,
        user_id=department.people[who],
        workflow=AttendanceWaiverWorkflow.BUSINESS_MEETING,
        event_id=department.restricted_id,
        event_title_snapshot=BOARD_MEETING,
        event_start_snapshot=department.start,
        session_date=department.start.date(),
        submitted_at=department.start - timedelta(days=1),
    )
    db_session.add(request)
    await db_session.flush()
    return request


class TestWaiversStayWithTheAudience:
    async def test_a_restricted_meeting_takes_no_requests(self, db_session, department):
        from app.models.user import User
        from app.schemas.attendance_waiver import AttendanceWaiverPolicy
        from app.services.attendance_waiver_service import (
            MEETING_WORKFLOW,
            AttendanceWaiverService,
        )

        event = await _restricted_event(db_session, department)
        member = await db_session.get(User, department.people["trustee"])

        assessment = await AttendanceWaiverService(
            db_session, MEETING_WORKFLOW
        )._assess(
            department.org_id, member, event, AttendanceWaiverPolicy(enabled=True)
        )

        assert (assessment.allowed, assessment.refusal_code) == (False, "restricted")

    async def test_a_request_filed_before_is_hidden_outside_the_audience(
        self, db_session, department
    ):
        from app.models.attendance_waiver import AttendanceWaiverRequest

        await _waiver_request(db_session, department)

        async def seen(who):
            caller = _caller(department.org_id, department.people[who])
            with as_viewer(caller):
                return (
                    (
                        await db_session.execute(
                            select(AttendanceWaiverRequest.event_title_snapshot).where(
                                AttendanceWaiverRequest.organization_id
                                == department.org_id
                            )
                        )
                    )
                    .scalars()
                    .all()
                )

        assert await seen("outsider") == []
        assert await seen("guest") == [BOARD_MEETING]

    async def test_its_deciders_are_narrowed_to_the_audience(
        self, db_session, department
    ):
        from app.services.attendance_waiver_service import (
            MEETING_WORKFLOW,
            AttendanceWaiverService,
        )

        request = await _waiver_request(db_session, department)
        people = department.people

        kept = await AttendanceWaiverService(
            db_session, MEETING_WORKFLOW
        ).within_audience(
            department.org_id, request, [people["outsider"], people["guest"]]
        )

        assert kept == {people["guest"]}


class TestRestrictedTrainingStaysOutOfSalesforce:
    async def test_a_record_from_a_restricted_event_is_not_pushed(
        self, db_session, department
    ):
        from app.models.training import TrainingRecord
        from app.services.integration_services.salesforce_sync_service import (
            push_org_to_salesforce,
        )

        for event_id, name in (
            (department.restricted_id, BOARD_MEETING),
            (None, "CPR"),
        ):
            db_session.add(
                TrainingRecord(
                    organization_id=department.org_id,
                    user_id=department.people["trustee"],
                    course_name=name,
                    training_type="continuing_education",
                    source_event_id=event_id,
                    completion_date=department.start.date(),
                    hours_completed=1,
                )
            )
        await db_session.flush()
        pushed = []

        class _Sync:
            async def sync_all_training_to_salesforce(self, records):
                pushed.extend(r["course_name"] for r in records)
                return {}

        await push_org_to_salesforce(
            db_session, _Sync(), department.org_id, ["training"]
        )

        assert pushed == ["CPR"]


class TestApplicantsNeverMeetARestrictedMeeting:
    async def test_the_status_page_and_auto_link_skip_it(self, db_session, department):
        from app.services.membership_pipeline_service import (
            MembershipPipelineService,
        )

        event = await MembershipPipelineService(
            db_session
        )._next_event_for_meeting_config(
            department.org_id, {"linked_event_type": "business_meeting"}
        )

        assert event is not None
        assert event.title == OPEN_DRILL

    async def test_a_stage_email_skips_it(self, db_session, department):
        from app.services.membership_pipeline_service import (
            MembershipPipelineService,
        )

        details = await MembershipPipelineService(db_session)._fetch_meeting_details(
            department.org_id,
            event_type="business_meeting",
            event_id=department.restricted_id,
            html=False,
        )

        assert details[:1] == [OPEN_DRILL]


class TestActionItemMailStaysWithTheAudience:
    async def test_an_assignee_outside_the_audience_is_not_emailed(
        self, db_session, department
    ):
        from unittest.mock import AsyncMock, patch

        from app.services.email_service import EmailService
        from app.services.minutes_notifications import notify_action_item_assignees

        linked = await _board_minutes(db_session, department)
        items = [
            SimpleNamespace(
                id=_uid(),
                assignee_id=department.people[who],
                assignment_emailed_to=None,
                description=who,
                due_date=None,
            )
            for who in ("trustee", "outsider")
        ]
        sent_to = []

        async def _send(self, to_emails, **_kwargs):
            sent_to.extend(to_emails)
            return 1, 0

        with (
            patch.object(
                EmailService,
                "render_notice",
                AsyncMock(return_value=("s", "<p>h</p>", "t")),
            ),
            patch.object(EmailService, "send_email", _send),
        ):
            await notify_action_item_assignees(db_session, linked.board, items)

        assert sent_to == [f"{department.people['trustee'][:8]}@test.com"]


async def _training_officers(db_session, department, *who):
    position_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, permissions) "
            "VALUES (:id, :org, 'Training Officer', 'training_officer', '[]')"
        ),
        {"id": position_id, "org": department.org_id},
    )
    for name in who:
        await _hold(db_session, department.people[name], position_id)


class TestTrainingApprovalMailStaysWithTheAudience:
    async def test_the_request_skips_officers_outside_the_audience(
        self, db_session, department
    ):
        from unittest.mock import AsyncMock, patch

        from app.services.email_service import EmailService
        from app.services.training_session_service import TrainingSessionService

        await _training_officers(db_session, department, "trustee", "outsider")
        event = await _restricted_event(db_session, department)
        send = AsyncMock()

        with patch.object(EmailService, "send_training_approval_request", send):
            await TrainingSessionService(db_session)._notify_training_officers(
                organization_id=department.org_id,
                event_title=event.title,
                event_start=event.start_datetime,
                course_name=BOARD_MEETING,
                approval_token="t",
                attendee_count=1,
                approval_deadline=department.start,
                finalized_by=department.people["manager"],
                event=event,
            )

        assert send.await_args.kwargs["to_emails"] == [
            f"{department.people['trustee'][:8]}@test.com"
        ]

    async def test_the_scheduled_reminder_skips_them_too(self, db_session, department):
        from unittest.mock import patch

        from app.models.training import (
            ApprovalStatus,
            TrainingApproval,
            TrainingSession,
        )
        from app.models.user import Organization
        from app.services import training_approval_reminders as reminders

        await _training_officers(db_session, department, "trustee", "outsider")
        session = TrainingSession(
            organization_id=department.org_id,
            event_id=department.restricted_id,
            course_name=BOARD_MEETING,
            training_type="continuing_education",
            credit_hours=1,
        )
        db_session.add(session)
        await db_session.flush()
        now = department.start + timedelta(days=10)
        db_session.add(
            TrainingApproval(
                organization_id=department.org_id,
                training_session_id=session.id,
                event_id=department.restricted_id,
                approval_token=_uid(),
                status=ApprovalStatus.PENDING,
                token_expires_at=now + timedelta(days=30),
                approval_deadline=now + timedelta(days=30),
                attendee_data=[{"user_id": department.people["trustee"]}],
                created_at=now - timedelta(days=8),
            )
        )
        await db_session.flush()
        organization = await db_session.get(Organization, department.org_id)
        told = []

        async def _send(_db, _org, _svc, officers, _item):
            told.extend(str(o.id) for o in officers)
            return len(officers)

        with patch.object(reminders, "_send", _send):
            counts = await reminders.send_approval_reminders(
                db_session, organization, now=now
            )
        assert counts.approvals == 1

        assert told == [department.people["trustee"]]


class TestSeatRequestMailStaysWithTheAudience:
    async def test_a_member_outside_the_audience_is_not_told(
        self, db_session, department
    ):
        from unittest.mock import AsyncMock, patch

        from app.services import apparatus_seat_request_notices as notices
        from app.services.apparatus_event_service import RequestDecision

        decisions = [
            RequestDecision(
                request_id=_uid(),
                event_id=department.restricted_id,
                user_id=department.people[who],
                seat_name="Driver",
                status="declined",
                note=None,
            )
            for who in ("trustee", "outsider")
        ]
        send = AsyncMock()

        with patch.object(notices, "_send", send):
            sent = await notices._tell_members(
                db_session, None, department.org_id, decisions, frozenset()
            )

        assert sent == 1
        assert send.await_args.args[1] == (
            f"{department.people['trustee'][:8]}@test.com"
        )

    async def test_a_creator_outside_the_audience_is_not_asked(
        self, db_session, department, monkeypatch
    ):
        from app.models.user import User
        from app.services import apparatus_seat_request_notices as notices

        event = await _restricted_event(db_session, department)

        loaded = (
            await db_session.execute(
                select(User)
                .where(
                    User.id.in_([department.people[w] for w in ("outsider", "trustee")])
                )
                .options(selectinload(User.positions))
            )
        ).scalars()
        people = {str(u.id): u for u in loaded}
        # As if both held apparatus_events.manage and the creator fallback
        # named them; only the one in the audience is asked.
        monkeypatch.setattr(
            notices, "answerers", lambda _event, _people: list(people.values())
        )

        told = await notices._answerers_in_audience(db_session, event, {})

        assert {str(u.id) for u in told} == {department.people["trustee"]}


class TestAttendanceRequestsSkipOfficesOutsideTheAudience:
    async def test_a_fallback_office_outside_it_is_not_asked(
        self, db_session, department
    ):
        from app.services.event_organizer_service import (
            FALLBACK_POSITIONS_SETTING,
            EventOrganizerService,
        )

        await db_session.execute(
            text("UPDATE organizations SET settings = :s WHERE id = :id"),
            {
                "s": json.dumps(
                    {
                        "events": {
                            FALLBACK_POSITIONS_SETTING: {
                                "business_meeting": department.other
                            }
                        }
                    }
                ),
                "id": department.org_id,
            },
        )
        event = await _restricted_event(db_session, department)
        # No organizer, so the request falls to the configured office. Detached
        # first, so the change is never written.
        db_session.expunge(event)
        event.organizer_id = None

        asked = await EventOrganizerService(db_session).attendance_request_recipients(
            event
        )

        assert department.people["outsider"] not in {str(u.id) for u in asked}


class TestNotPushedToSalesforce:
    async def test_the_scheduled_push_leaves_it_out(self, db_session, department):
        from app.services.integration_services.salesforce_sync_service import (
            push_org_to_salesforce,
        )

        pushed = []

        class _Sync:
            async def sync_all_events_to_salesforce(self, events):
                pushed.extend(event["title"] for event in events)
                return {}

        await push_org_to_salesforce(db_session, _Sync(), department.org_id, ["events"])

        assert pushed == [OPEN_DRILL]


async def _crewed_board_meeting(db_session, department, seated=()):
    """An engine planned onto the restricted meeting, one general seat per
    name in *seated* plus one left open."""
    from app.models.apparatus import Apparatus, ApparatusStatus, ApparatusType
    from app.models.apparatus_event import (
        EventApparatusPlan,
        EventApparatusSeat,
        EventApparatusUnit,
    )

    org = department.org_id
    unit_type = ApparatusType(organization_id=org, name="Engine", code="ENG")
    status = ApparatusStatus(
        organization_id=org, name="In Service", code="IS", is_available=True
    )
    db_session.add_all([unit_type, status])
    await db_session.flush()
    engine = Apparatus(
        organization_id=org,
        unit_number="E1",
        apparatus_type_id=unit_type.id,
        status_id=status.id,
    )
    db_session.add(engine)
    await db_session.flush()
    plan = EventApparatusPlan(
        organization_id=org,
        event_id=department.restricted_id,
        series_id=_uid(),
        allow_self_signup=True,
    )
    db_session.add(plan)
    await db_session.flush()
    unit = EventApparatusUnit(
        organization_id=org,
        plan_id=plan.id,
        event_id=department.restricted_id,
        apparatus_id=engine.id,
        sort_order=0,
    )
    db_session.add(unit)
    await db_session.flush()
    seats = [
        EventApparatusSeat(
            organization_id=org,
            event_id=department.restricted_id,
            unit_id=unit.id,
            name=f"Seat {index + 1}",
            seat_type="general",
            sort_order=index,
            user_id=department.people[who] if who else None,
        )
        for index, who in enumerate([*seated, None])
    ]
    db_session.add_all(seats)
    await db_session.flush()
    return SimpleNamespace(engine=engine, plan=plan, open_seat=seats[-1])


class TestApparatusOnARestrictedEventIsStillBooked:
    async def test_the_conflict_is_reported_without_its_name(
        self, db_session, department
    ):
        from app.schemas.apparatus_event import NightSpec
        from app.services.apparatus_event_service import ApparatusEventService

        crew = await _crewed_board_meeting(db_session, department)
        await db_session.refresh(crew.engine, ["status_record"])
        night = NightSpec(
            start_datetime=department.start,
            end_datetime=department.start + timedelta(hours=1),
        )
        outsider = _caller(department.org_id, department.people["outsider"])

        with as_viewer(outsider):
            conflicts = await ApparatusEventService(db_session).find_conflicts(
                department.org_id, {str(crew.engine.id): crew.engine}, [night]
            )

        assert [c.conflicting_title for c in conflicts] == [PRIVATE_MEETING_TITLE]
        assert BOARD_MEETING not in conflicts[0].reason


class TestApparatusMailStaysWithTheAudience:
    async def test_a_seat_call_never_advertises_a_restricted_night(
        self, db_session, department
    ):
        from app.services.apparatus_seat_call_service import ApparatusSeatCallService

        crew = await _crewed_board_meeting(db_session, department)
        manager = _caller(
            department.org_id, department.people["manager"], ["events.manage"]
        )

        with as_viewer(manager):
            nights = await ApparatusSeatCallService(db_session).open_nights(
                crew.plan.series_id, department.org_id
            )

        assert nights == []

    async def test_a_crew_message_skips_a_seat_outside_the_audience(
        self, db_session, department
    ):
        from app.services.apparatus_crew_message_service import (
            ApparatusCrewMessageService,
        )

        await _crewed_board_meeting(
            db_session, department, seated=("trustee", "outsider")
        )
        manager = _caller(
            department.org_id, department.people["manager"], ["events.manage"]
        )

        with as_viewer(manager):
            count = await ApparatusCrewMessageService(db_session).crew_count(
                department.restricted_id, department.org_id
            )

        assert count == 1

    async def test_a_member_outside_the_audience_is_not_seated(
        self, db_session, department
    ):
        from app.models.user import User
        from app.services.apparatus_event_service import ApparatusEventService
        from app.services.event_audience_service import NOT_IN_AUDIENCE

        crew = await _crewed_board_meeting(db_session, department)
        actor = await db_session.get(User, department.people["manager"])
        manager = _caller(
            department.org_id, department.people["manager"], ["events.manage"]
        )

        with as_viewer(manager), pytest.raises(ValueError, match=NOT_IN_AUDIENCE):
            await ApparatusEventService(db_session).assign_seat(
                department.restricted_id,
                str(crew.open_seat.id),
                department.people["outsider"],
                department.org_id,
                actor,
            )


class TestTheWaitlistServesOnlyTheAudience:
    async def test_a_former_member_of_the_audience_is_passed_over(
        self, db_session, department
    ):
        from app.models.event import EventRSVP, RSVPStatus

        await db_session.execute(
            text("UPDATE events SET max_attendees = 1 WHERE id = :id"),
            {"id": department.restricted_id},
        )
        earlier = datetime.now(timezone.utc) - timedelta(hours=2)
        for who, minutes in (("outsider", 0), ("trustee", 30)):
            db_session.add(
                EventRSVP(
                    organization_id=department.org_id,
                    event_id=department.restricted_id,
                    user_id=department.people[who],
                    status=RSVPStatus.WAITLISTED,
                    responded_at=earlier + timedelta(minutes=minutes),
                )
            )
        await db_session.flush()

        promoted = await EventService(db_session).promote_from_waitlist(
            department.restricted_id, department.org_id
        )

        assert promoted is not None
        assert str(promoted.user_id) == department.people["trustee"]


async def _board_hours(db_session, department):
    from app.models.admin_hours import (
        AdminHoursCategory,
        AdminHoursEntry,
        AdminHoursEntryMethod,
        AdminHoursEntryStatus,
    )

    category = AdminHoursCategory(organization_id=department.org_id, name="Meetings")
    db_session.add(category)
    await db_session.flush()
    for event_id, title in (
        (department.restricted_id, BOARD_MEETING),
        (None, OPEN_DRILL),
    ):
        db_session.add(
            AdminHoursEntry(
                organization_id=department.org_id,
                user_id=department.people["trustee"],
                category_id=category.id,
                clock_in_at=department.start,
                clock_out_at=department.start + timedelta(hours=1),
                duration_minutes=60,
                description=title,
                entry_method=AdminHoursEntryMethod.MANUAL,
                status=AdminHoursEntryStatus.APPROVED,
                source_event_id=event_id,
            )
        )
    await db_session.flush()


class TestAdminHoursHideRestrictedTitles:
    async def test_the_hours_list_masks_the_meeting_title(self, db_session, department):
        from app.core.event_audience import PRIVATE_MEETING_TITLE
        from app.services.admin_hours_service import AdminHoursService

        await _board_hours(db_session, department)
        outsider = _caller(
            department.org_id, department.people["outsider"], ["admin_hours.manage"]
        )
        with as_viewer(outsider):
            entries, total = await AdminHoursService(db_session).list_all_entries(
                department.org_id
            )

        assert total == 2
        assert sorted(e["description"] for e in entries) == sorted(
            [PRIVATE_MEETING_TITLE, OPEN_DRILL]
        )

    async def test_the_audience_reads_the_title(self, db_session, department):
        from app.services.admin_hours_service import AdminHoursService

        await _board_hours(db_session, department)
        trustee = _caller(
            department.org_id, department.people["trustee"], ["admin_hours.manage"]
        )
        with as_viewer(trustee):
            entries, _ = await AdminHoursService(db_session).list_all_entries(
                department.org_id
            )

        assert sorted(e["description"] for e in entries) == sorted(
            [BOARD_MEETING, OPEN_DRILL]
        )

    async def test_the_csv_masks_the_meeting_title(self, db_session, department):
        from app.core.event_audience import PRIVATE_MEETING_TITLE
        from app.services.admin_hours_service import AdminHoursService

        await _board_hours(db_session, department)
        outsider = _caller(
            department.org_id, department.people["outsider"], ["admin_hours.manage"]
        )
        with as_viewer(outsider):
            chunks = await AdminHoursService(db_session).stream_entries_csv(
                department.org_id
            )
            text = "".join([chunk async for chunk in chunks])

        assert BOARD_MEETING not in text
        assert PRIVATE_MEETING_TITLE in text
        assert OPEN_DRILL in text

    async def test_a_member_taken_out_of_the_audience_still_sees_their_own_hours(
        self, db_session, department
    ):
        from app.services.admin_hours_service import AdminHoursService

        await _board_hours(db_session, department)
        trustee = department.people["trustee"]
        db_session.add(
            EventAudienceEntry(
                organization_id=department.org_id,
                event_id=department.restricted_id,
                kind=AudienceEntryKind.MEMBER_REMOVED.value,
                user_id=trustee,
            )
        )
        await db_session.flush()

        caller = _caller(department.org_id, trustee, ["admin_hours.manage"])
        service = AdminHoursService(db_session)
        with as_viewer(caller):
            mine, _ = await service.list_my_entries(trustee, department.org_id)
            everyone, _ = await service.list_all_entries(department.org_id)

        for entries in (mine, everyone):
            (board,) = [e for e in entries if e["source_event_id"]]
            assert board["description"] == BOARD_MEETING
            assert board["source_event_name"] == BOARD_MEETING


class TestHeldSessionsIgnoreWhoIsReading:
    async def test_an_outsider_counts_the_same_held_sessions(
        self, db_session, department
    ):
        from app.models.training import (
            RequirementFrequency,
            RequirementSource,
            RequirementType,
            TrainingRequirement,
            TrainingSession,
            TrainingSessionRequirement,
            TrainingType,
        )
        from app.services.training_compliance import load_held_sessions

        requirement = TrainingRequirement(
            organization_id=department.org_id,
            name="Board orientation sessions",
            requirement_type=RequirementType.SESSION_ATTENDANCE,
            source=RequirementSource.DEPARTMENT,
            frequency=RequirementFrequency.ANNUAL,
            required_attendance_pct=100,
        )
        session = TrainingSession(
            organization_id=department.org_id,
            event_id=department.restricted_id,
            course_name="Board orientation",
            training_type=TrainingType.CONTINUING_EDUCATION,
            credit_hours=1.0,
            is_finalized=True,
        )
        db_session.add_all([requirement, session])
        await db_session.flush()
        db_session.add(
            TrainingSessionRequirement(
                organization_id=department.org_id,
                session_id=session.id,
                requirement_id=requirement.id,
            )
        )
        await db_session.flush()

        outsider = _caller(department.org_id, department.people["outsider"])
        with as_viewer(outsider):
            held = await load_held_sessions(
                db_session, department.org_id, [requirement]
            )

        assert [s.event_id for s in held[str(requirement.id)]] == [
            str(department.restricted_id)
        ]


async def _due_items(db_session, department):
    """Open items due tomorrow, for the trustee and the outsider, on the
    restricted meeting's record and on its adopted minutes."""
    from app.models.meeting import ActionItemStatus, MeetingActionItem
    from app.models.minute import ActionItem, MinutesStatus

    linked = await _board_minutes(db_session, department)
    linked.board.status = MinutesStatus.APPROVED.value
    tomorrow = datetime.now(timezone.utc).date() + timedelta(days=1)
    for who in ("trustee", "outsider"):
        db_session.add(
            MeetingActionItem(
                meeting_id=linked.record.id,
                organization_id=department.org_id,
                description=f"Record item for {who}",
                assigned_to=department.people[who],
                due_date=tomorrow,
                status=ActionItemStatus.OPEN.value,
            )
        )
        db_session.add(
            ActionItem(
                minutes_id=linked.board.id,
                description=f"Minutes item for {who}",
                assignee_id=department.people[who],
                due_date=datetime.combine(tomorrow, datetime.min.time(), timezone.utc),
            )
        )
    await db_session.flush()


async def _organization(db_session, department):
    from app.models.user import Organization

    return (
        await db_session.execute(
            select(Organization).where(Organization.id == department.org_id)
        )
    ).scalar_one()


class TestScheduledActionItemRemindersStayWithTheAudience:
    async def test_the_bell_rings_only_inside_the_audience(
        self, db_session, department
    ):
        from unittest.mock import AsyncMock, patch

        from app.models.notification import NotificationLog
        from app.services.scheduled_tasks import run_action_item_reminders

        await _due_items(db_session, department)
        trustee, outsider = (
            department.people["trustee"],
            department.people["outsider"],
        )
        with patch(
            "app.services.email_service.EmailService.send_email",
            AsyncMock(return_value=(1, [])),
        ):
            await run_action_item_reminders(db_session)

        rows = (
            (
                await db_session.execute(
                    select(NotificationLog.recipient_id).where(
                        NotificationLog.organization_id == department.org_id
                    )
                )
            )
            .scalars()
            .all()
        )
        assert sorted(rows) == [trustee, trustee]
        assert outsider not in rows

    async def test_the_minutes_reminder_skips_the_outsider(
        self, db_session, department
    ):
        from unittest.mock import AsyncMock, patch

        from app.services.email_service import EmailService
        from app.services.minutes_reminder_service import MinutesReminderService

        await _due_items(db_session, department)
        organization = await _organization(db_session, department)
        sent_to = []

        async def _send(self, to_emails, **_kwargs):
            sent_to.extend(to_emails)
            return 1, []

        with (
            patch.object(
                EmailService,
                "render_notice",
                AsyncMock(return_value=("s", "<p>h</p>", "t")),
            ),
            patch.object(EmailService, "send_email", _send),
        ):
            await MinutesReminderService(db_session).send_assignee_reminders(
                organization
            )

        assert sent_to == [f"{department.people['trustee'][:8]}@test.com"]

    async def test_the_open_items_digest_leaves_restricted_items_out(
        self, db_session, department
    ):
        from unittest.mock import AsyncMock, patch

        from app.models.minute import ActionItem, MeetingMinutes, MinutesStatus
        from app.models.user import User
        from app.services.email_service import EmailService
        from app.services.minutes_reminder_service import MinutesReminderService

        await _due_items(db_session, department)
        drill = MeetingMinutes(
            organization_id=department.org_id,
            title=f"{OPEN_DRILL} minutes",
            meeting_date=department.start,
            status=MinutesStatus.APPROVED.value,
        )
        db_session.add(drill)
        await db_session.flush()
        db_session.add(ActionItem(minutes_id=drill.id, description="Coil the hose"))
        await db_session.flush()
        organization = await _organization(db_session, department)
        outsider = await db_session.get(User, department.people["outsider"])
        render = AsyncMock(return_value=None)

        with (
            patch.object(
                MinutesReminderService,
                "_minutes_managers",
                AsyncMock(return_value=[outsider]),
            ),
            patch.object(EmailService, "render_notice", render),
        ):
            await MinutesReminderService(db_session).send_open_items_digest(
                organization
            )

        context = render.await_args.args[1]
        assert context["open_count"] == "1"
        assert "Coil the hose" in context["open_items_text"]
        assert "Minutes item" not in context["open_items_text"]


class TestDeletingKeepsTheRestriction:
    async def test_a_meeting_with_records_is_not_deleted(self, db_session, department):
        from app.services.event_audience_service import ORPHANING_REFUSAL

        await _board_minutes(db_session, department)

        with pytest.raises(ValueError, match="private meeting") as refused:
            await EventService(db_session).delete_event(
                department.restricted_id, department.org_id
            )
        assert str(refused.value) == ORPHANING_REFUSAL

    async def test_a_meeting_with_a_folder_is_not_deleted(self, db_session, department):
        from app.models.document import DocumentFolder

        db_session.add(
            DocumentFolder(
                organization_id=department.org_id,
                name=BOARD_MEETING,
                slug=f"event-{department.restricted_id}",
            )
        )
        await db_session.flush()

        with pytest.raises(ValueError, match="private meeting"):
            await EventService(db_session).delete_event(
                department.restricted_id, department.org_id
            )

    async def test_a_bare_restricted_meeting_still_deletes(
        self, db_session, department
    ):
        assert await EventService(db_session).delete_event(
            department.restricted_id, department.org_id
        )


class TestTheAuditLogHidesPrivateTitles:
    """``audit.view`` is held apart from ``events.manage``, so an entry about a
    private meeting may not name it, whoever wrote the entry."""

    async def test_event_meeting_and_minutes_titles(self, db_session, department):
        from app.core.event_audience import PRIVATE_MEETING_TITLE, audit_title

        event = await _restricted_event(db_session, department)
        linked = await _board_minutes(db_session, department)
        manager = _caller(
            department.org_id, department.people["manager"], ["events.manage"]
        )

        with as_viewer(manager):
            titles = [
                await audit_title(db_session, record)
                for record in (event, linked.record, linked.board, linked.drill)
            ]

        assert titles == [PRIVATE_MEETING_TITLE] * 3 + [f"{OPEN_DRILL} notes"]

    async def test_a_writer_outside_the_audience_still_masks_it(
        self, db_session, department
    ):
        from app.core.event_audience import PRIVATE_MEETING_TITLE, audit_title

        linked = await _board_minutes(db_session, department)

        with as_viewer(_caller(department.org_id, department.people["outsider"])):
            assert await audit_title(db_session, linked.board) == PRIVATE_MEETING_TITLE

    async def test_an_edit_writes_the_masked_title(self, db_session, department):
        manager = _caller(
            department.org_id, department.people["manager"], ["events.manage"]
        )

        with as_viewer(manager), patch.object(
            ep, "log_audit_event", new=AsyncMock()
        ) as audit:
            await ep.update_event(
                uuid.UUID(department.restricted_id),
                EventUpdate(description="Agenda to follow"),
                BackgroundTasks(),
                db=db_session,
                current_user=manager,
            )

        written = [
            c.kwargs["event_data"]
            for c in audit.await_args_list
            if c.kwargs["event_type"] == "event_updated"
        ]
        assert [w["title"] for w in written] == ["Private meeting"]


class TestDutyRemindersSkipACreatorOutsideTheAudience:
    @pytest.mark.parametrize(("creator", "told"), [("outsider", 0), ("trustee", 1)])
    async def test_the_creator_fallback(self, db_session, department, creator, told):
        from app.services.event_organizer_service import EventOrganizerService

        event = await _restricted_event(db_session, department)
        # No organizer or alternate, so the duty falls to the creator.
        # Detached first, so the change is never written.
        db_session.expunge(event)
        event.organizer_id = None
        event.alternate_organizer_id = None
        event.created_by = department.people[creator]

        told_ids = [
            str(u.id)
            for u in await EventOrganizerService(db_session).organizer_duty_recipients(
                event
            )
        ]

        assert told_ids == [department.people[creator]] * told


class TestDeletingKeepsWaiverRequestsPrivate:
    async def test_a_meeting_with_a_waiver_request_is_not_deleted(
        self, db_session, department
    ):
        await _waiver_request(db_session, department)

        with pytest.raises(ValueError, match="waiver requests"):
            await EventService(db_session).delete_event(
                department.restricted_id, department.org_id
            )


class TestVotingAttendanceLeavesRestrictedMeetingsOut:
    """Restricted meetings stay out of every voting-attendance count, held and
    attended alike (owner decision, 2026-12-19), whoever is reading."""

    async def test_the_board_meeting_counts_for_no_reader(self, db_session, department):
        from app.models.meeting import Meeting, MeetingAttendee, MeetingType
        from app.services.membership_tier_service import MembershipTierService

        linked = await _board_minutes(db_session, department)
        # An open meeting the trustee missed. Counting the board meeting they
        # attended would lift them from 0% to 50%.
        db_session.add(
            Meeting(
                organization_id=department.org_id,
                title=OPEN_DRILL,
                meeting_type=MeetingType.BUSINESS,
                meeting_date=linked.record.meeting_date,
            )
        )
        db_session.add(
            MeetingAttendee(
                organization_id=department.org_id,
                meeting_id=linked.record.id,
                user_id=department.people["trustee"],
                present=True,
            )
        )
        await db_session.flush()
        service = MembershipTierService(db_session)

        unseen = await service.get_meeting_attendance_pct(
            department.people["trustee"], department.org_id
        )
        outsider = _caller(department.org_id, department.people["outsider"])
        with as_viewer(outsider):
            read_by_outsider = await service.get_meeting_attendance_pct(
                department.people["trustee"], department.org_id
            )

        assert unseen == 0.0
        assert read_by_outsider == unseen

    async def test_a_department_with_only_board_meetings_held_none(
        self, db_session, department
    ):
        from app.models.meeting import MeetingAttendee
        from app.services.membership_tier_service import MembershipTierService

        linked = await _board_minutes(db_session, department)
        db_session.add(
            MeetingAttendee(
                organization_id=department.org_id,
                meeting_id=linked.record.id,
                user_id=department.people["outsider"],
                present=False,
            )
        )
        await db_session.flush()

        # No meeting held counts as full attendance, so missing the board
        # meeting does not take an outsider's vote away.
        assert (
            await MembershipTierService(db_session).get_meeting_attendance_pct(
                department.people["outsider"], department.org_id
            )
            == 100.0
        )


class TestCohortClassesFollowTheirEvent:
    async def test_an_outsider_sees_a_busy_block(self, db_session, department):
        from app.api.v1.endpoints import course_cohorts as cohort_endpoints
        from app.core.event_audience import PRIVATE_MEETING_TITLE
        from app.models.training import (
            CohortClassStatus,
            CohortStatus,
            CourseCohort,
            CourseCohortClass,
        )
        from app.services.course_cohort_service import CourseCohortService

        start = department.start
        board_class = CourseCohortClass(
            id=_uid(),
            organization_id=department.org_id,
            cohort_id=_uid(),
            sequence=1,
            title=BOARD_MEETING,
            description="Budget",
            instructor="Chair",
            scheduled_start=start,
            scheduled_end=start + timedelta(hours=1),
            event_id=department.restricted_id,
            status=CohortClassStatus.SCHEDULED,
            counts_toward_certification=True,
            created_at=start,
        )
        service = CourseCohortService(db_session)
        # Never added to the session: the detail only reads its fields.
        cohort = CourseCohort(
            id=_uid(),
            organization_id=department.org_id,
            course_id=_uid(),
            name="Board track",
            start_date=start.date(),
            status=CohortStatus.SCHEDULED,
            requires_rsvp=True,
            auto_create_records=True,
            date_roll_policy="none",
            created_at=start,
        )

        async def _detail(*_args, **_kwargs):
            return {"cohort": cohort, "classes": [{"row": board_class}], "members": []}

        service.get_cohort_detail = _detail
        built = {}
        for who in ("outsider", "trustee"):
            with as_viewer(_caller(department.org_id, department.people[who])):
                detail = await cohort_endpoints._build_detail(
                    service, cohort.id, department.org_id
                )
            built[who] = detail.classes[0]

        assert built["outsider"].title == PRIVATE_MEETING_TITLE
        assert built["outsider"].description is None
        assert built["outsider"].event_id is None
        assert built["trustee"].title == BOARD_MEETING


class TestAdminHoursReviewKeepsTheTitleHidden:
    async def _pending(self, db_session, department):
        from app.models.admin_hours import (
            AdminHoursCategory,
            AdminHoursEntry,
            AdminHoursEntryMethod,
            AdminHoursEntryStatus,
        )

        category = AdminHoursCategory(organization_id=department.org_id, name="Mtg")
        db_session.add(category)
        await db_session.flush()
        # An edit re-checks the times, which must be in the past.
        held = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(days=2)
        entry = AdminHoursEntry(
            organization_id=department.org_id,
            user_id=department.people["trustee"],
            category_id=category.id,
            clock_in_at=held,
            clock_out_at=held + timedelta(hours=1),
            duration_minutes=60,
            description=BOARD_MEETING,
            entry_method=AdminHoursEntryMethod.MANUAL,
            status=AdminHoursEntryStatus.PENDING,
            source_event_id=department.restricted_id,
        )
        db_session.add(entry)
        await db_session.flush()
        return entry

    async def test_an_outsider_editing_cannot_overwrite_the_title(
        self, db_session, department
    ):
        from app.core.event_audience import PRIVATE_MEETING_TITLE
        from app.services.admin_hours_service import AdminHoursService

        entry = await self._pending(db_session, department)
        service = AdminHoursService(db_session)
        outsider = _caller(
            department.org_id, department.people["outsider"], ["admin_hours.manage"]
        )
        with as_viewer(outsider):
            assert await service.masks_description(entry)
            await service.edit_pending_entry(
                entry_id=entry.id,
                organization_id=department.org_id,
                admin_id=department.people["outsider"],
                description=PRIVATE_MEETING_TITLE,
            )

        assert entry.description == BOARD_MEETING

    async def test_the_audience_sees_and_edits_it(self, db_session, department):
        from app.services.admin_hours_service import AdminHoursService

        entry = await self._pending(db_session, department)
        service = AdminHoursService(db_session)
        trustee = _caller(
            department.org_id, department.people["trustee"], ["admin_hours.manage"]
        )
        with as_viewer(trustee):
            assert not await service.masks_description(entry)
            await service.edit_pending_entry(
                entry_id=entry.id,
                organization_id=department.org_id,
                admin_id=department.people["trustee"],
                description="Board meeting, budget",
            )

        assert entry.description == "Board meeting, budget"


class TestPetitionDecisionsStayWithTheAudience:
    @pytest.mark.parametrize(("who", "told"), [("outsider", 0), ("trustee", 1)])
    async def test_the_petitioner_is_told_only_inside_it(
        self, db_session, department, who, told
    ):
        from unittest.mock import AsyncMock, patch

        from app.models.event import AttendancePetitionStatus, EventAttendancePetition
        from app.models.notification import NotificationLog
        from app.models.user import User
        from app.services.event_attendance_petition_service import (
            EventAttendancePetitionService,
        )

        petition = EventAttendancePetition(
            organization_id=department.org_id,
            event_id=department.restricted_id,
            user_id=department.people[who],
            status=AttendancePetitionStatus.REJECTED,
            reason="Phone died",
        )
        db_session.add(petition)
        await db_session.flush()
        event = await _restricted_event(db_session, department)
        reviewer = await db_session.get(User, department.people["organizer"])

        with patch(
            "app.services.email_service.EmailService.send_email",
            AsyncMock(return_value=(1, [])),
        ):
            await EventAttendancePetitionService(db_session)._after_decision(
                event, petition, reviewer, None, None
            )
        await db_session.flush()

        notices = (
            await db_session.execute(
                select(NotificationLog.id).where(
                    NotificationLog.recipient_id == department.people[who]
                )
            )
        ).all()
        assert len(notices) == told


class TestEvaluationAttendanceIgnoresWhoIsReading:
    """An evaluation snapshot is stored and shown to every reviewer, so the
    person refreshing it must not change what it says. Its general meeting
    figure leaves restricted meetings out, as the voting check does."""

    async def test_meeting_attendance(self, db_session, department):
        from app.models.meeting import Meeting, MeetingAttendee, MeetingType
        from app.services.evaluation_data_service import (
            Coverage,
            EvaluationDataService,
        )

        linked = await _board_minutes(db_session, department)
        db_session.add(
            Meeting(
                organization_id=department.org_id,
                title=OPEN_DRILL,
                meeting_type=MeetingType.BUSINESS,
                meeting_date=linked.record.meeting_date,
            )
        )
        db_session.add(
            MeetingAttendee(
                organization_id=department.org_id,
                meeting_id=linked.record.id,
                user_id=department.people["trustee"],
                present=True,
            )
        )
        await db_session.flush()
        day = linked.record.meeting_date
        coverage = Coverage(start=day, end=day, excluded=())
        member = SimpleNamespace(id=department.people["trustee"])
        service = EvaluationDataService(db_session)

        unseen = await service._meeting_attendance(department.org_id, member, coverage)
        outsider = _caller(department.org_id, department.people["outsider"])
        with as_viewer(outsider):
            read_by_outsider = await service._meeting_attendance(
                department.org_id, member, coverage
            )

        assert unseen["attended"] == 0
        assert unseen["held"] == 1
        assert read_by_outsider == unseen

    async def test_attended_events(self, db_session, department):
        from zoneinfo import ZoneInfo

        from app.models.event import EventRSVP, RSVPStatus
        from app.services.evaluation_data_service import (
            Coverage,
            EvaluationDataService,
        )

        db_session.add(
            EventRSVP(
                organization_id=department.org_id,
                event_id=department.restricted_id,
                user_id=department.people["trustee"],
                status=RSVPStatus.GOING,
                checked_in=True,
            )
        )
        await db_session.flush()
        day = department.start.date()
        coverage = Coverage(start=day, end=day + timedelta(days=2), excluded=())
        member = SimpleNamespace(id=department.people["trustee"])
        service = EvaluationDataService(db_session)
        tz = ZoneInfo("UTC")

        unseen = await service._attended_events(department.org_id, member, coverage, tz)
        outsider = _caller(department.org_id, department.people["outsider"])
        with as_viewer(outsider):
            read_by_outsider = await service._attended_events(
                department.org_id, member, coverage, tz
            )

        assert [eid for eid, _ in unseen] == [department.restricted_id]
        assert read_by_outsider == unseen


class TestMissedClassesFollowTheirEvent:
    async def test_an_outsider_sees_a_busy_block(
        self, db_session, department, monkeypatch
    ):
        from app.api.v1.endpoints import course_cohorts as cohort_endpoints
        from app.core.event_audience import PRIVATE_MEETING_TITLE
        from app.models.training import CohortClassStatus, CourseCohortClass
        from app.services.course_cohort_service import CourseCohortService

        start = department.start
        board_class = CourseCohortClass(
            id=_uid(),
            organization_id=department.org_id,
            cohort_id=_uid(),
            sequence=1,
            title=BOARD_MEETING,
            scheduled_start=start,
            scheduled_end=start + timedelta(hours=1),
            event_id=department.restricted_id,
            status=CohortClassStatus.SCHEDULED,
            counts_toward_certification=True,
            created_at=start,
        )

        async def _missed(*_args, **_kwargs):
            return [{"cohort_class": board_class, "pending": True}]

        monkeypatch.setattr(CourseCohortService, "list_missed_classes", _missed)
        titles = {}
        for who in ("outsider", "trustee"):
            caller = _caller(department.org_id, department.people[who])
            with as_viewer(caller):
                listed = await cohort_endpoints.list_missed_classes(
                    uuid.UUID(_uid()),
                    uuid.UUID(department.people["guest"]),
                    db=db_session,
                    current_user=caller,
                )
            titles[who] = listed[0].title

        assert titles == {"outsider": PRIVATE_MEETING_TITLE, "trustee": BOARD_MEETING}


class TestOfficerAttendanceScreensIgnoreWhoIsReading:
    """The secretary's dashboard and the election attendance page show the
    voting check's figures: restricted meetings left out, whoever opens them."""

    async def _attended_board_meeting(self, db_session, department):
        from app.models.meeting import Meeting, MeetingAttendee, MeetingType

        linked = await _board_minutes(db_session, department)
        db_session.add(
            Meeting(
                organization_id=department.org_id,
                title=OPEN_DRILL,
                meeting_type=MeetingType.BUSINESS,
                meeting_date=linked.record.meeting_date,
            )
        )
        db_session.add(
            MeetingAttendee(
                organization_id=department.org_id,
                meeting_id=linked.record.id,
                user_id=department.people["trustee"],
                present=True,
            )
        )
        await db_session.flush()
        return linked.record

    async def test_the_attendance_dashboard(self, db_session, department):
        from app.services.attendance_dashboard_service import (
            AttendanceDashboardService,
        )

        await self._attended_board_meeting(db_session, department)
        service = AttendanceDashboardService(db_session)

        def trustee_row(dashboard):
            (row,) = [
                r
                for r in dashboard["members"]
                if r["user_id"] == department.people["trustee"]
            ]
            return row["meetings_attended"], row["total_meetings"]

        unseen = trustee_row(await service.get_dashboard(department.org_id))
        with as_viewer(_caller(department.org_id, department.people["outsider"])):
            read_by_outsider = trustee_row(
                await service.get_dashboard(department.org_id)
            )

        assert unseen == (0, 1)
        assert read_by_outsider == unseen

    async def test_a_members_meeting_list_leaves_it_out(self, db_session, department):
        from datetime import date

        from app.models.user import User
        from app.services.election_attendance_service import (
            ElectionAttendanceService,
        )

        record = await self._attended_board_meeting(db_session, department)
        member = await db_session.get(User, department.people["trustee"])
        service = ElectionAttendanceService(db_session)

        async def read():
            listed = await service.member_meetings(
                member,
                department.org_id,
                date(2026, 1, 1),
                record.meeting_date,
                None,
            )
            return sorted(r["title"] for r in listed["meetings"])

        unseen = await read()
        with as_viewer(_caller(department.org_id, department.people["outsider"])):
            read_by_outsider = await read()

        assert unseen == [OPEN_DRILL]
        assert read_by_outsider == unseen


class TestOnlyEventManagersChangeTheAudience:
    """A training manager admitted to edit a Training event without
    events.manage may not open a private meeting, or change who it is for."""

    def _service(self, db_session):
        service = EventService(db_session)
        service.may_change_audience = False
        return service

    @pytest.mark.parametrize(
        "change",
        [
            {"is_restricted": False},
            {"audience_position_ids": []},
            {"audience_removed_member_ids": []},
        ],
    )
    async def test_a_change_is_refused(self, db_session, department, change):
        from app.services.event_service import AUDIENCE_CHANGE_REFUSAL

        with pytest.raises(ValueError, match=AUDIENCE_CHANGE_REFUSAL):
            await self._service(db_session).update_event(
                department.restricted_id,
                department.org_id,
                EventUpdate(**change),
                department.people["manager"],
                defer_commit=True,
            )

    async def test_the_form_restating_what_is_stored_is_saved(
        self, db_session, department
    ):
        people = department.people
        saved = await self._service(db_session).update_event(
            department.restricted_id,
            department.org_id,
            EventUpdate(
                title="Board meeting (moved)",
                is_restricted=True,
                audience_position_ids=[uuid.UUID(department.board)],
                audience_added_member_ids=[uuid.UUID(people["guest"])],
                audience_removed_member_ids=[uuid.UUID(people["recused"])],
            ),
            people["manager"],
            defer_commit=True,
        )

        assert saved is not None
        assert saved.title == "Board meeting (moved)"

    async def test_the_stored_lists_are_read_under_lock(self, db_session, department):
        # An events manager's change committed after this transaction's first
        # read is missing from its snapshot; a restatement compared with the
        # snapshot would pass and put the old lists back (pitfall #27).
        people = department.people
        async with _statements(db_session) as sent:
            await self._service(db_session).update_event(
                department.restricted_id,
                department.org_id,
                EventUpdate(
                    audience_position_ids=[uuid.UUID(department.board)],
                    audience_added_member_ids=[uuid.UUID(people["guest"])],
                    audience_removed_member_ids=[uuid.UUID(people["recused"])],
                ),
                people["manager"],
                defer_commit=True,
            )

        assert _locked_audience_read(sent)


class TestSeriesEditsReachEveryDate:
    async def test_an_edit_that_would_skip_a_private_date_is_refused(
        self, db_session, department
    ):
        service = EventService(db_session)
        events, error = await service.create_recurring_event(
            {
                "title": "Weekly drill",
                "event_type": "business_meeting",
                "start_datetime": department.start,
                "end_datetime": department.start + timedelta(hours=2),
                "recurrence_pattern": "weekly",
                "recurrence_end_date": department.start + timedelta(days=14),
            },
            department.org_id,
            department.people["manager"],
        )
        assert error is None
        assert len(events) == 3
        await db_session.execute(
            text("UPDATE events SET is_restricted = 1 WHERE id = :id"),
            {"id": str(events[1].id)},
        )

        with as_viewer(_caller(department.org_id, department.people["outsider"])):
            with pytest.raises(PermissionError, match="dates you cannot see"):
                await service.update_future_events(
                    events[0].id,
                    department.org_id,
                    EventUpdate(description="Bring gloves"),
                    department.people["outsider"],
                )

    async def test_the_private_dates_are_read_under_lock(self, db_session, department):
        # A date made private after the editor's first read is still public
        # in the transaction's snapshot, so the check reads each date's
        # audience with a locking read, as it stands now (pitfall #27).
        service = EventService(db_session)
        events, error = await service.create_recurring_event(
            {
                "title": "Weekly drill",
                "event_type": "business_meeting",
                "start_datetime": department.start,
                "end_datetime": department.start + timedelta(hours=2),
                "recurrence_pattern": "weekly",
                "recurrence_end_date": department.start + timedelta(days=14),
            },
            department.org_id,
            department.people["manager"],
        )
        assert error is None
        await db_session.execute(
            text("UPDATE events SET is_restricted = 1 WHERE id = :id"),
            {"id": str(events[1].id)},
        )
        db_session.add(
            EventAudienceEntry(
                organization_id=department.org_id,
                event_id=str(events[1].id),
                kind=AudienceEntryKind.MEMBER_ADDED.value,
                user_id=department.people["outsider"],
            )
        )
        await db_session.flush()

        async with _statements(db_session) as sent:
            with as_viewer(_caller(department.org_id, department.people["outsider"])):
                await service.update_future_events(
                    events[0].id,
                    department.org_id,
                    EventUpdate(description="Bring gloves"),
                    department.people["outsider"],
                )

        assert _locked_audience_read(sent)


class TestCohortChangesReachThePrivateEvent:
    def _board_class(self, department):
        from app.models.training import CohortClassStatus, CourseCohortClass

        start = department.start
        return CourseCohortClass(
            id=_uid(),
            organization_id=department.org_id,
            cohort_id=_uid(),
            sequence=1,
            title=BOARD_MEETING,
            scheduled_start=start,
            scheduled_end=start + timedelta(hours=1),
            event_id=department.restricted_id,
            status=CohortClassStatus.SCHEDULED,
            counts_toward_certification=True,
            created_at=start,
        )

    @pytest.mark.parametrize("change", ["reschedule", "cancel"])
    async def test_an_outsider_is_refused_before_anything_changes(
        self, db_session, department, monkeypatch, change
    ):
        from app.schemas.course_cohort import CohortClassReschedule
        from app.services.course_cohort_service import (
            PRIVATE_CLASS_REFUSAL,
            CourseCohortService,
        )

        board_class = self._board_class(department)

        async def _get(*_args, **_kwargs):
            return board_class

        monkeypatch.setattr(CourseCohortService, "_get_cohort_class", _get)
        service = CourseCohortService(db_session)
        later = department.start + timedelta(days=1)
        outsider = department.people["outsider"]

        if change == "reschedule":
            attempt = service.reschedule_class(
                board_class.id,
                CohortClassReschedule(
                    scheduled_start=later,
                    scheduled_end=later + timedelta(hours=1),
                ),
                department.org_id,
                outsider,
            )
        else:
            attempt = service.cancel_class(
                board_class.id, "Snow", department.org_id, outsider
            )
        with as_viewer(_caller(department.org_id, outsider)):
            with pytest.raises(ValueError, match=PRIVATE_CLASS_REFUSAL):
                await attempt

        assert board_class.scheduled_start == department.start
        assert board_class.cancellation_reason is None

    async def test_a_private_class_has_no_make_up(
        self, db_session, department, monkeypatch
    ):
        from app.schemas.course_cohort import CohortMakeupCreate
        from app.services.course_cohort_service import (
            PRIVATE_MAKEUP_REFUSAL,
            CourseCohortService,
        )

        board_class = self._board_class(department)
        board_class.class_course_id = _uid()

        async def _cohort(*_args, **_kwargs):
            return SimpleNamespace(id=board_class.cohort_id)

        async def _missed(*_args, **_kwargs):
            return (
                SimpleNamespace(user_id=department.people["guest"]),
                board_class,
                None,
            )

        async def _never(*_args, **_kwargs):
            raise AssertionError("no make-up class may be written")

        monkeypatch.setattr(CourseCohortService, "get_cohort", _cohort)
        monkeypatch.setattr(CourseCohortService, "_missed_class_for_decision", _missed)
        monkeypatch.setattr(CourseCohortService, "_insert_ad_hoc_class", _never)
        later = department.start + timedelta(days=3)

        with pytest.raises(ValueError, match=PRIVATE_MAKEUP_REFUSAL):
            await CourseCohortService(db_session).schedule_makeup_class(
                uuid.UUID(board_class.cohort_id),
                uuid.UUID(department.people["guest"]),
                uuid.UUID(board_class.id),
                CohortMakeupCreate(
                    scheduled_start=later, scheduled_end=later + timedelta(hours=1)
                ),
                department.org_id,
                department.people["manager"],
            )


class TestApplicantsStayOffPrivateMeetings:
    async def _open_event_with_applicant(self, db_session, department):
        from app.models.membership_pipeline import (
            ProspectEventLink,
            ProspectiveMember,
            ProspectStatus,
        )

        drill = (
            await db_session.execute(
                select(Event).where(
                    Event.organization_id == department.org_id,
                    Event.title == OPEN_DRILL,
                )
            )
        ).scalar_one()
        prospect = ProspectiveMember(
            id=_uid(),
            organization_id=department.org_id,
            first_name="Pat",
            last_name="Applicant",
            email=f"{_uid()[:10]}@applicant.test",
            status=ProspectStatus.ACTIVE,
        )
        db_session.add(prospect)
        await db_session.flush()
        db_session.add(
            ProspectEventLink(
                prospect_id=prospect.id,
                event_id=drill.id,
                notes=f"Checked in at {OPEN_DRILL} by staff",
            )
        )
        await db_session.flush()
        return drill

    async def test_an_event_an_applicant_attended_cannot_be_made_private(
        self, db_session, department
    ):
        from app.services.event_audience_service import APPLICANT_LINKS_REFUSAL

        drill = await self._open_event_with_applicant(db_session, department)

        with pytest.raises(ValueError, match="Prospective members are linked"):
            await EventService(db_session).update_event(
                drill.id,
                department.org_id,
                EventUpdate(is_restricted=True),
                department.people["manager"],
                defer_commit=True,
            )
        assert APPLICANT_LINKS_REFUSAL.startswith("Prospective members are linked")

    async def test_the_applicant_links_are_read_under_lock(
        self, db_session, department
    ):
        drill = (
            await db_session.execute(
                select(Event).where(
                    Event.organization_id == department.org_id,
                    Event.title == OPEN_DRILL,
                )
            )
        ).scalar_one()

        async with _statements(db_session) as sent:
            await EventService(db_session).update_event(
                drill.id,
                department.org_id,
                EventUpdate(is_restricted=True),
                department.people["manager"],
                defer_commit=True,
            )

        assert any(
            "from prospect_event_links" in s
            and ("lock in share mode" in s or "for share" in s)
            for s in sent
        )

    async def test_a_guest_signing_in_to_a_private_meeting_opens_no_applicant(
        self, db_session, department
    ):
        from app.models.membership_pipeline import ProspectiveMember
        from app.services.guest_check_in_service import GuestCheckInService

        event = await _restricted_event(db_session, department)
        event.allow_guest_check_in = True
        event.guest_check_in_creates_prospect = True
        await db_session.flush()

        attendee, error, created, _ = await GuestCheckInService(
            db_session
        ).check_in_guest(
            event, department.org_id, "Pat", "Guest", email="pat@guest.test"
        )

        assert error is None
        assert attendee is not None
        assert created is False
        assert (
            await db_session.execute(
                select(ProspectiveMember.id).where(
                    ProspectiveMember.organization_id == department.org_id
                )
            )
        ).first() is None


class TestAnalyticsKeepToTheAudience:
    """Check-in analytics name the event and who scanned in."""

    async def _scans(self, db_session, department):
        from app.models.analytics import AnalyticsEvent

        for event_id in (department.restricted_id, None):
            db_session.add(
                AnalyticsEvent(
                    organization_id=department.org_id,
                    event_type="check_in_success",
                    event_id=event_id,
                    user_id=department.people["trustee"],
                )
            )
        await db_session.flush()

    async def _exported(self, db_session, department, who):
        from app.api.v1.endpoints.analytics import export_analytics

        caller = _caller(department.org_id, department.people[who], ["analytics.view"])
        with as_viewer(caller):
            result = await export_analytics(
                event_id=None, db=db_session, current_user=caller
            )
        return sorted(str(e["event_id"]) for e in result["events"])

    async def test_an_outsider_exports_no_rows_for_the_meeting(
        self, db_session, department
    ):
        await self._scans(db_session, department)
        assert await self._exported(db_session, department, "outsider") == ["None"]

    async def test_the_audience_exports_them(self, db_session, department):
        await self._scans(db_session, department)
        assert await self._exported(db_session, department, "trustee") == sorted(
            ["None", department.restricted_id]
        )


class TestMinutesOfTwoPrivateMeetings:
    """Minutes can name one event and a meeting record of another; a sender
    with no viewer must keep to the members of both audiences."""

    async def _minutes(self, db_session, department):
        from datetime import date

        from app.models.meeting import Meeting, MeetingType
        from app.models.minute import MeetingMinutes

        officers = await EventService(db_session).create_event(
            _event_payload(
                "Officers' meeting",
                department.start + timedelta(days=2),
                is_restricted=True,
                audience_position_ids=[uuid.UUID(department.other)],
                audience_added_member_ids=[uuid.UUID(department.people["trustee"])],
            ),
            department.org_id,
            department.people["manager"],
            defer_commit=True,
        )
        record = Meeting(
            organization_id=department.org_id,
            title="Officers' meeting",
            meeting_type=MeetingType.BUSINESS,
            meeting_date=date(2026, 12, 1),
            event_id=str(officers.id),
        )
        db_session.add(record)
        await db_session.flush()
        minutes = MeetingMinutes(
            organization_id=department.org_id,
            title="Joint notes",
            meeting_date=department.start,
            event_id=department.restricted_id,
            meeting_id=record.id,
        )
        db_session.add(minutes)
        await db_session.flush()
        return minutes

    async def test_a_scheduled_check_needs_both_audiences(self, db_session, department):
        from app.services.event_audience_service import AudienceCheck

        minutes = await self._minutes(db_session, department)
        check = AudienceCheck(db_session)
        # The trustee is in both; the guest only in the board's; the
        # outsider only in the officers'.
        assert await check.minutes(minutes, department.people["trustee"])
        assert not await check.minutes(minutes, department.people["guest"])
        assert not await check.minutes(minutes, department.people["outsider"])

    async def test_assignee_mail_keeps_to_both_audiences(self, db_session, department):
        from app.services.minutes_notifications import _within_audience

        minutes = await self._minutes(db_session, department)
        members = [
            SimpleNamespace(id=department.people[who])
            for who in ("trustee", "guest", "outsider")
        ]
        kept = await _within_audience(db_session, minutes, members)
        assert [str(m.id) for m in kept] == [department.people["trustee"]]


class TestOnlyTheAudienceHoldsSeats:
    """A member who left the audience cannot open the meeting to give their
    seat back, so their Going answer no longer takes a place."""

    async def _full_with_an_outsider(self, db_session, department):
        from app.models.event import EventRSVP, RSVPStatus

        await db_session.execute(
            text("UPDATE events SET max_attendees = 1 WHERE id = :id"),
            {"id": department.restricted_id},
        )
        db_session.add(
            EventRSVP(
                organization_id=department.org_id,
                event_id=department.restricted_id,
                user_id=department.people["outsider"],
                status=RSVPStatus.GOING,
            )
        )
        await db_session.flush()

    async def test_a_member_of_the_audience_gets_the_seat(self, db_session, department):
        from app.models.event import RSVPStatus
        from app.schemas.event import RSVPCreate

        await self._full_with_an_outsider(db_session, department)
        rsvp, error = await EventService(db_session).create_or_update_rsvp(
            department.restricted_id,
            department.people["trustee"],
            RSVPCreate(status="going"),
            department.org_id,
        )

        assert error is None
        assert rsvp.status == RSVPStatus.GOING

    async def test_the_seat_count_reads_the_audience_under_lock(
        self, db_session, department
    ):
        from app.schemas.event import RSVPCreate

        # The count's own lock does not reach its nested audience checks: a
        # member put back in the audience since this transaction's first read
        # would be left out of the count, and a second member let in.
        await self._full_with_an_outsider(db_session, department)
        async with _statements(db_session) as sent:
            await EventService(db_session).create_or_update_rsvp(
                department.restricted_id,
                department.people["trustee"],
                RSVPCreate(status="going"),
                department.org_id,
            )

        counts = [s for s in sent if s.startswith("select coalesce(sum(")]
        assert counts
        assert all(
            "from event_audience_entries" in s
            and s.count("lock in share mode") + s.count("for share") >= 3
            for s in counts
        )

    async def test_each_answer_is_checked_against_its_own_member(
        self, db_session, department
    ):
        from app.models.event import EventRSVP, RSVPStatus

        await db_session.execute(
            text("UPDATE events SET max_attendees = 4 WHERE id = :id"),
            {"id": department.restricted_id},
        )
        # Trustee (by position), guest (added), outsider (not in it) and
        # the recused trustee (removed): two of the four hold seats.
        for who in ("trustee", "guest", "outsider", "recused"):
            db_session.add(
                EventRSVP(
                    organization_id=department.org_id,
                    event_id=department.restricted_id,
                    user_id=department.people[who],
                    status=RSVPStatus.GOING,
                )
            )
        await db_session.flush()

        stats = await EventService(db_session).get_event_stats(
            uuid.UUID(department.restricted_id), department.org_id
        )

        assert stats.capacity_percentage == 50

    async def test_the_stats_count_only_audience_seats(self, db_session, department):
        await self._full_with_an_outsider(db_session, department)
        stats = await EventService(db_session).get_event_stats(
            uuid.UUID(department.restricted_id), department.org_id
        )

        assert stats.capacity_percentage == 0


class TestRestrictedTrainingKeepsItsCourseName:
    async def test_a_rename_reaches_the_session_after_restricting(
        self, db_session, department
    ):
        from app.models.training import TrainingSession, TrainingType

        service = EventService(db_session)
        drill = await service.create_event(
            EventCreate(
                title="Drill",
                event_type="training",
                start_datetime=department.start + timedelta(days=3),
                end_datetime=department.start + timedelta(days=3, hours=2),
            ),
            department.org_id,
            department.people["manager"],
            defer_commit=True,
        )
        db_session.add(
            TrainingSession(
                organization_id=department.org_id,
                event_id=str(drill.id),
                course_name="Drill",
                training_type=TrainingType.CONTINUING_EDUCATION,
                credit_hours=2,
                created_by=department.people["manager"],
            )
        )
        await db_session.flush()

        editor = _caller(department.org_id, department.people["organizer"])
        with as_viewer(editor):
            await service.update_event(
                drill.id,
                department.org_id,
                EventUpdate(
                    title="Board Drill",
                    is_restricted=True,
                    audience_position_ids=[uuid.UUID(department.board)],
                ),
                department.people["organizer"],
                defer_commit=True,
            )

        name = (
            await db_session.execute(
                select(TrainingSession.course_name).where(
                    TrainingSession.event_id == str(drill.id)
                )
            )
        ).scalar_one()
        assert name == "Board Drill"


class TestResponsesCarryTheAudience:
    async def test_a_new_series_reports_its_audience(self, db_session, department):
        from app.core.event_audience import audience_fields

        events, error = await EventService(db_session).create_recurring_event(
            {
                "title": "Monthly board",
                "event_type": "business_meeting",
                "start_datetime": department.start,
                "end_datetime": department.start + timedelta(hours=2),
                "recurrence_pattern": "weekly",
                "recurrence_end_date": department.start + timedelta(days=20),
                "is_restricted": True,
                "audience_position_ids": [uuid.UUID(department.board)],
            },
            department.org_id,
            department.people["manager"],
        )

        assert error is None
        with as_viewer(
            _caller(department.org_id, department.people["manager"], ["events.manage"])
        ):
            reported = [audience_fields(e).get("audience_position_ids") for e in events]
        assert reported == [[department.board]] * len(events)

    async def test_an_edit_that_admits_from_the_waitlist_reports_its_audience(
        self, db_session, department
    ):
        from app.core.event_audience import audience_fields
        from app.models.event import EventRSVP, RSVPStatus

        await db_session.execute(
            text("UPDATE events SET max_attendees = 1 WHERE id = :id"),
            {"id": department.restricted_id},
        )
        for who, status in (
            ("trustee", RSVPStatus.GOING),
            ("guest", RSVPStatus.WAITLISTED),
        ):
            db_session.add(
                EventRSVP(
                    organization_id=department.org_id,
                    event_id=department.restricted_id,
                    user_id=department.people[who],
                    status=status,
                )
            )
        await db_session.flush()

        event = await EventService(db_session).update_event(
            department.restricted_id,
            department.org_id,
            EventUpdate(max_attendees=2),
            department.people["manager"],
        )

        with as_viewer(
            _caller(department.org_id, department.people["manager"], ["events.manage"])
        ):
            reported = audience_fields(event)
        assert reported["audience_position_ids"] == [department.board]

    async def test_it_is_built_after_the_signed_in_row_expired(
        self, db_session, department
    ):
        """A failed notice rolls the session back before the response, and
        reading an expired member's positions then is a server error."""
        from app.models.user import User

        caller = await db_session.scalar(
            select(User)
            .where(User.id == department.people["organizer"])
            .options(selectinload(User.positions))
        )
        event, *_ = await EventService(db_session).get_event(
            uuid.UUID(department.restricted_id), department.org_id
        )

        with as_viewer(caller):
            db_session.expire(caller)
            response = ep._build_event_response(event)

        assert [str(i) for i in response.audience_position_ids] == [department.board]


class TestAudienceEditsMoveSeats:
    async def _going(self, db_session, department, cap, answers):
        from app.models.event import EventRSVP

        await db_session.execute(
            text("UPDATE events SET max_attendees = :cap WHERE id = :id"),
            {"cap": cap, "id": department.restricted_id},
        )
        earlier = datetime.now(timezone.utc) - timedelta(hours=2)
        for minutes, (who, status, *extra) in enumerate(answers):
            db_session.add(
                EventRSVP(
                    organization_id=department.org_id,
                    event_id=department.restricted_id,
                    user_id=department.people[who],
                    status=status,
                    responded_at=earlier + timedelta(minutes=minutes),
                    **(extra[0] if extra else {}),
                )
            )
        await db_session.flush()

    async def _statuses(self, db_session, department):
        from app.models.event import EventRSVP

        rows = (
            await db_session.execute(
                select(EventRSVP.user_id, EventRSVP.status)
                .where(EventRSVP.event_id == department.restricted_id)
                .execution_options(populate_existing=True)
            )
        ).all()
        names = {v: k for k, v in department.people.items()}
        return {names[str(u)]: getattr(s, "value", s) for u, s in rows}

    async def test_a_member_brought_back_waits_when_the_seat_was_taken(
        self, db_session, department
    ):
        from app.models.event import RSVPStatus

        # The recused trustee answered first, then lost the seat to the
        # trustee when they were taken out of the meeting.
        await self._going(
            db_session,
            department,
            1,
            [("recused", RSVPStatus.GOING), ("trustee", RSVPStatus.GOING)],
        )

        await EventService(db_session).update_event(
            department.restricted_id,
            department.org_id,
            EventUpdate(audience_removed_member_ids=[]),
            department.people["manager"],
        )

        assert await self._statuses(db_session, department) == {
            "recused": "waitlisted",
            "trustee": "going",
        }

    async def test_a_volunteer_brought_back_keeps_their_answer(
        self, db_session, department
    ):
        from app.models.event import EventRSVP, RSVPStatus

        # A volunteer takes no seat, so making room never means sending
        # one to the waiting list, nor restamping their answer.
        await self._going(
            db_session,
            department,
            1,
            [
                ("guest", RSVPStatus.WAITLISTED, {"guest_count": 2}),
                ("trustee", RSVPStatus.GOING),
                ("outsider", RSVPStatus.GOING),
                ("recused", RSVPStatus.GOING, {"is_volunteer": True}),
            ],
        )

        await EventService(db_session).update_event(
            department.restricted_id,
            department.org_id,
            EventUpdate(
                audience_added_member_ids=[
                    uuid.UUID(department.people["guest"]),
                    uuid.UUID(department.people["outsider"]),
                ],
                audience_removed_member_ids=[],
            ),
            department.people["manager"],
        )

        assert await self._statuses(db_session, department) == {
            "guest": "waitlisted",
            "trustee": "going",
            "outsider": "waitlisted",
            "recused": "going",
        }
        answered = (
            await db_session.execute(
                select(EventRSVP.responded_at).where(
                    EventRSVP.event_id == department.restricted_id,
                    EventRSVP.user_id == department.people["recused"],
                )
            )
        ).scalar_one()
        assert answered.replace(tzinfo=None) < datetime.now(timezone.utc).replace(
            tzinfo=None
        ) - timedelta(hours=1)

    async def test_taking_a_member_out_admits_the_next_in_line(
        self, db_session, department
    ):
        from app.models.event import RSVPStatus

        await self._going(
            db_session,
            department,
            1,
            [("trustee", RSVPStatus.GOING), ("guest", RSVPStatus.WAITLISTED)],
        )

        await EventService(db_session).update_event(
            department.restricted_id,
            department.org_id,
            EventUpdate(
                audience_removed_member_ids=[
                    uuid.UUID(department.people["recused"]),
                    uuid.UUID(department.people["trustee"]),
                ]
            ),
            department.people["manager"],
        )

        assert await self._statuses(db_session, department) == {
            "trustee": "going",
            "guest": "going",
        }

    async def test_someone_outside_the_audience_cannot_say_they_are_coming(
        self, db_session, department
    ):
        from app.schemas.event import RSVPCreate
        from app.services.event_service import OUTSIDE_AUDIENCE_RSVP

        rsvp, error = await EventService(db_session).create_or_update_rsvp(
            department.restricted_id,
            department.people["manager"],
            RSVPCreate(status="going"),
            department.org_id,
        )

        assert rsvp is None
        assert error == OUTSIDE_AUDIENCE_RSVP

    @pytest.mark.parametrize("answer", ["not_going", "maybe"])
    async def test_someone_outside_the_audience_gives_no_other_answer_either(
        self, db_session, department, answer
    ):
        from app.models.event import EventRSVP
        from app.schemas.event import RSVPCreate
        from app.services.event_service import OUTSIDE_AUDIENCE_RSVP

        rsvp, error = await EventService(db_session).create_or_update_rsvp(
            department.restricted_id,
            department.people["manager"],
            RSVPCreate(status=answer),
            department.org_id,
        )

        assert (rsvp, error) == (None, OUTSIDE_AUDIENCE_RSVP)
        assert (
            await db_session.scalar(
                select(EventRSVP.id).where(
                    EventRSVP.event_id == department.restricted_id,
                    EventRSVP.user_id == department.people["manager"],
                )
            )
        ) is None

    async def test_the_audience_may_still_say_they_are_not_coming(
        self, db_session, department
    ):
        from app.schemas.event import RSVPCreate

        rsvp, error = await EventService(db_session).create_or_update_rsvp(
            department.restricted_id,
            department.people["trustee"],
            RSVPCreate(status="not_going"),
            department.org_id,
        )

        assert error is None
        assert getattr(rsvp.status, "value", rsvp.status) == "not_going"

    async def test_who_may_answer_is_read_under_lock(self, db_session, department):
        from app.schemas.event import RSVPCreate

        async with _statements(db_session) as sent:
            await EventService(db_session).create_or_update_rsvp(
                department.restricted_id,
                department.people["manager"],
                RSVPCreate(status="going"),
                department.org_id,
            )

        assert any(
            s.startswith("select event_audience_entries.kind")
            and ("lock in share mode" in s or "for share" in s)
            for s in sent
        )

    async def test_a_closed_roster_is_left_as_it_is(self, db_session, department):
        from app.models.event import RSVPStatus

        await self._going(
            db_session,
            department,
            1,
            [("recused", RSVPStatus.GOING), ("trustee", RSVPStatus.GOING)],
        )
        await db_session.execute(
            text("UPDATE events SET attendance_finalized_at = NOW() WHERE id = :id"),
            {"id": department.restricted_id},
        )

        await EventService(db_session).update_event(
            department.restricted_id,
            department.org_id,
            EventUpdate(audience_removed_member_ids=[]),
            department.people["manager"],
        )

        assert await self._statuses(db_session, department) == {
            "recused": "going",
            "trustee": "going",
        }

    async def test_a_member_already_checked_in_stays_going(
        self, db_session, department
    ):
        from app.models.event import RSVPStatus

        await self._going(
            db_session,
            department,
            1,
            [("recused", RSVPStatus.GOING), ("trustee", RSVPStatus.GOING)],
        )
        await db_session.execute(
            text(
                "UPDATE event_rsvps SET checked_in = 1 "
                "WHERE event_id = :e AND user_id = :u"
            ),
            {"e": department.restricted_id, "u": department.people["recused"]},
        )

        await EventService(db_session).update_event(
            department.restricted_id,
            department.org_id,
            EventUpdate(audience_removed_member_ids=[]),
            department.people["manager"],
        )

        assert (await self._statuses(db_session, department))["recused"] == "going"

    async def test_a_party_too_big_for_the_new_cap_does_not_hold_up_a_smaller_one(
        self, db_session, department
    ):
        from app.models.event import RSVPStatus

        await self._going(
            db_session,
            department,
            4,
            [("recused", RSVPStatus.GOING), ("outsider", RSVPStatus.GOING)],
        )
        await db_session.execute(
            text(
                "UPDATE event_rsvps SET guest_count = 2 "
                "WHERE event_id = :e AND user_id = :u"
            ),
            {"e": department.restricted_id, "u": department.people["recused"]},
        )

        await EventService(db_session).update_event(
            department.restricted_id,
            department.org_id,
            EventUpdate(
                max_attendees=2,
                audience_removed_member_ids=[],
                audience_added_member_ids=[
                    uuid.UUID(department.people["guest"]),
                    uuid.UUID(department.people["outsider"]),
                ],
            ),
            department.people["manager"],
        )

        assert await self._statuses(db_session, department) == {
            "recused": "waitlisted",
            "outsider": "going",
        }

    async def test_a_member_sent_to_the_waitlist_queues_behind_those_waiting(
        self, db_session, department
    ):
        from app.models.event import RSVPStatus

        # Original answers, oldest first: the recused trustee's party of
        # three, the outsider, the guest (already waiting), the trustee.
        await self._going(
            db_session,
            department,
            4,
            [
                ("recused", RSVPStatus.GOING),
                ("outsider", RSVPStatus.GOING),
                ("guest", RSVPStatus.WAITLISTED),
                ("trustee", RSVPStatus.GOING),
            ],
        )
        await db_session.execute(
            text(
                "UPDATE event_rsvps SET guest_count = 2 "
                "WHERE event_id = :e AND user_id = :u"
            ),
            {"e": department.restricted_id, "u": department.people["recused"]},
        )

        await EventService(db_session).update_event(
            department.restricted_id,
            department.org_id,
            EventUpdate(
                max_attendees=2,
                audience_removed_member_ids=[],
                audience_added_member_ids=[
                    uuid.UUID(department.people["guest"]),
                    uuid.UUID(department.people["outsider"]),
                ],
            ),
            department.people["manager"],
        )

        assert await self._statuses(db_session, department) == {
            "recused": "waitlisted",
            "outsider": "waitlisted",
            "guest": "going",
            "trustee": "going",
        }

    async def test_handing_over_the_meeting_settles_seats(self, db_session, department):
        from app.models.event import RSVPStatus
        from app.models.user import User
        from app.services.event_organizer_service import EventOrganizerService

        await self._going(
            db_session,
            department,
            1,
            [("recused", RSVPStatus.GOING), ("trustee", RSVPStatus.GOING)],
        )
        actor = await db_session.get(User, department.people["organizer"])

        await EventOrganizerService(db_session).transfer(
            department.restricted_id,
            actor,
            department.people["recused"],
            None,
            "this",
        )

        assert await self._statuses(db_session, department) == {
            "recused": "waitlisted",
            "trustee": "going",
        }

    async def _hand_over_as_the_organizer(self, db_session, department, to="guest"):
        from app.models.user import User
        from app.services.event_organizer_service import EventOrganizerService

        actor = await db_session.get(User, department.people["organizer"])
        with as_viewer(_caller(department.org_id, department.people["organizer"])):
            await EventOrganizerService(db_session).transfer(
                department.restricted_id,
                actor,
                department.people[to],
                None,
                "this",
            )

    async def test_a_handover_that_frees_a_seat_admits_the_next_in_line(
        self, db_session, department
    ):
        from app.models.event import RSVPStatus

        await self._going(
            db_session,
            department,
            1,
            [("organizer", RSVPStatus.GOING), ("trustee", RSVPStatus.WAITLISTED)],
        )

        await self._hand_over_as_the_organizer(db_session, department)

        assert (await self._statuses(db_session, department))["trustee"] == "going"

    async def test_a_handover_counts_the_new_organizers_seat(
        self, db_session, department
    ):
        from app.models.event import RSVPStatus

        # The outgoing organizer can no longer open the meeting once it is
        # handed over, but the seat count is a fact about the room, not
        # about who is asking: the new organizer, invited only by the role,
        # still takes one of the two seats.
        await self._going(
            db_session,
            department,
            2,
            [
                ("organizer", RSVPStatus.GOING),
                ("outsider", RSVPStatus.GOING),
                ("trustee", RSVPStatus.WAITLISTED),
                ("guest", RSVPStatus.WAITLISTED),
            ],
        )

        await self._hand_over_as_the_organizer(db_session, department, to="outsider")

        statuses = await self._statuses(db_session, department)
        assert (statuses["trustee"], statuses["guest"]) == ("going", "waitlisted")

    async def test_a_cancelled_meeting_confirms_nobody(self, db_session, department):
        from app.models.event import RSVPStatus

        await self._going(
            db_session,
            department,
            1,
            [("organizer", RSVPStatus.GOING), ("trustee", RSVPStatus.WAITLISTED)],
        )
        await db_session.execute(
            text("UPDATE events SET is_cancelled = 1 WHERE id = :id"),
            {"id": department.restricted_id},
        )

        await self._hand_over_as_the_organizer(db_session, department)

        assert (await self._statuses(db_session, department))["trustee"] == "waitlisted"

    async def _give_the_outsider_the_board_seat(self, db_session, department):

        from app.models.user import Position, User

        outsider = (
            await db_session.execute(
                select(User)
                .where(User.id == department.people["outsider"])
                .options(selectinload(User.positions))
            )
        ).scalar_one()
        outsider.positions.append(await db_session.get(Position, department.board))
        await db_session.flush()
        await EventService(db_session).settle_seats_after_position_changes()

    async def _take_the_trustees_board_seat(self, db_session, department):

        from app.models.user import User

        trustee = (
            await db_session.execute(
                select(User)
                .where(User.id == department.people["trustee"])
                .options(selectinload(User.positions))
            )
        ).scalar_one()
        trustee.positions = [
            p for p in trustee.positions if str(p.id) != department.board
        ]
        await db_session.flush()

    async def test_giving_up_a_position_admits_the_next_in_line(
        self, db_session, department
    ):
        from app.models.event import RSVPStatus

        await self._going(
            db_session,
            department,
            1,
            [("trustee", RSVPStatus.GOING), ("guest", RSVPStatus.WAITLISTED)],
        )

        await self._take_the_trustees_board_seat(db_session, department)
        admitted = await EventService(db_session).settle_seats_after_position_changes()

        assert admitted == 1
        assert (await self._statuses(db_session, department))["guest"] == "going"

    async def test_a_position_change_locks_nothing_at_its_flush(
        self, db_session, department
    ):

        from app.models.event import RSVPStatus
        from app.models.user import Position, User

        # A role edit holds the administrator check's locks on member rows by
        # the time it flushes; a meeting or RSVP lock taken there would invert
        # an RSVP's meeting-then-profile order. Seats are settled after the
        # commit instead.
        await self._going(
            db_session,
            department,
            1,
            [("trustee", RSVPStatus.GOING), ("outsider", RSVPStatus.GOING)],
        )
        users = {
            u.id: u
            for u in (
                await db_session.execute(
                    select(User)
                    .where(
                        User.id.in_(
                            [
                                department.people["trustee"],
                                department.people["outsider"],
                            ]
                        )
                    )
                    .options(selectinload(User.positions))
                )
            ).scalars()
        }
        board = await db_session.get(Position, department.board)

        async with _statements(db_session) as sent:
            users[department.people["outsider"]].positions.append(board)
            trustee = users[department.people["trustee"]]
            trustee.positions = [p for p in trustee.positions if p.id != board.id]
            await db_session.flush()

        assert not [s for s in sent if "for update" in s or "share mode" in s]

    async def test_settling_locks_the_meeting_before_its_answers(
        self, db_session, department
    ):

        from app.models.event import RSVPStatus
        from app.models.user import Position, User

        await self._going(
            db_session,
            department,
            1,
            [("outsider", RSVPStatus.GOING), ("trustee", RSVPStatus.GOING)],
        )
        outsider = (
            await db_session.execute(
                select(User)
                .where(User.id == department.people["outsider"])
                .options(selectinload(User.positions))
            )
        ).scalar_one()
        outsider.positions.append(await db_session.get(Position, department.board))
        await db_session.flush()

        async with _statements(db_session) as sent:
            await EventService(db_session).settle_seats_after_position_changes()

        locked = [s for s in sent if s.endswith("for update")]
        assert locked
        assert locked[0].startswith("select events.")
        assert "lock in share mode" in locked[1] or "for share" in locked[1]

    async def test_giving_up_a_position_frees_nothing_without_a_seat(
        self, db_session, department
    ):
        from app.models.event import RSVPStatus

        await self._going(
            db_session,
            department,
            1,
            [("guest", RSVPStatus.GOING), ("trustee", RSVPStatus.WAITLISTED)],
        )

        await self._take_the_trustees_board_seat(db_session, department)

        assert await EventService(db_session).settle_seats_after_position_changes() == 0

    async def test_taking_up_a_position_waits_when_the_seat_was_taken(
        self, db_session, department
    ):
        from app.models.event import RSVPStatus

        await self._going(
            db_session,
            department,
            1,
            [("outsider", RSVPStatus.GOING), ("trustee", RSVPStatus.GOING)],
        )

        await self._give_the_outsider_the_board_seat(db_session, department)

        assert await self._statuses(db_session, department) == {
            "outsider": "waitlisted",
            "trustee": "going",
        }

    async def test_taking_up_a_position_leaves_a_volunteer_going(
        self, db_session, department
    ):
        from app.models.event import RSVPStatus

        # The meeting is already over its cap; a volunteer joining the
        # audience takes no seat, so sending them to wait frees nothing.
        await self._going(
            db_session,
            department,
            1,
            [
                ("trustee", RSVPStatus.GOING),
                ("guest", RSVPStatus.GOING),
                ("outsider", RSVPStatus.GOING, {"is_volunteer": True}),
            ],
        )

        await self._give_the_outsider_the_board_seat(db_session, department)

        assert (await self._statuses(db_session, department))["outsider"] == "going"

    async def test_taking_up_a_position_waits_on_a_draft_too(
        self, db_session, department
    ):
        from app.models.event import RSVPStatus

        # Publishing a draft does not recount the roster, so a seat that
        # comes back while the meeting is a draft is settled then.
        await self._going(
            db_session,
            department,
            1,
            [("outsider", RSVPStatus.GOING), ("trustee", RSVPStatus.GOING)],
        )
        await db_session.execute(
            text("UPDATE events SET is_draft = 1 WHERE id = :id"),
            {"id": department.restricted_id},
        )

        await self._give_the_outsider_the_board_seat(db_session, department)

        assert await self._statuses(db_session, department) == {
            "outsider": "waitlisted",
            "trustee": "going",
        }

    async def test_taking_up_a_position_keeps_a_seat_that_fits(
        self, db_session, department
    ):
        from app.models.event import RSVPStatus

        await self._going(
            db_session,
            department,
            2,
            [("outsider", RSVPStatus.GOING), ("trustee", RSVPStatus.GOING)],
        )

        await self._give_the_outsider_the_board_seat(db_session, department)

        assert await self._statuses(db_session, department) == {
            "outsider": "going",
            "trustee": "going",
        }

    async def test_swapping_one_invited_position_for_another_is_still_settled(
        self, db_session, department
    ):

        from app.models.event import AudienceEntryKind, EventAudienceEntry, RSVPStatus
        from app.models.user import Position, User

        # The flush reads whether an answer held a seat from the request's
        # first snapshot, which can predate another transaction filling the
        # seat. Here the meeting is over its cap when the trustee trades one
        # invited position for another; settling must still count them.
        db_session.add(
            EventAudienceEntry(
                organization_id=department.org_id,
                event_id=department.restricted_id,
                kind=AudienceEntryKind.POSITION.value,
                position_id=department.other,
            )
        )
        await self._going(
            db_session,
            department,
            1,
            [("guest", RSVPStatus.GOING), ("trustee", RSVPStatus.GOING)],
        )
        trustee = (
            await db_session.execute(
                select(User)
                .where(User.id == department.people["trustee"])
                .options(selectinload(User.positions))
            )
        ).scalar_one()
        trustee.positions = [
            p for p in trustee.positions if str(p.id) != department.board
        ] + [await db_session.get(Position, department.other)]
        await db_session.flush()
        await EventService(db_session).settle_seats_after_position_changes()

        statuses = await self._statuses(db_session, department)
        assert statuses["guest"] == "going"
        assert statuses["trustee"] == "waitlisted"

    async def test_taking_up_a_position_finds_meetings_invited_since(
        self, db_session, department
    ):

        from app.models.event import AudienceEntryKind, EventAudienceEntry, RSVPStatus
        from app.models.user import Position, User

        # An edit inviting the position can commit after the grant's first
        # read; the grant's flush would not see it, so the meetings are found
        # when the seats are settled.
        await self._going(
            db_session,
            department,
            1,
            [("outsider", RSVPStatus.GOING), ("trustee", RSVPStatus.GOING)],
        )
        outsider = (
            await db_session.execute(
                select(User)
                .where(User.id == department.people["outsider"])
                .options(selectinload(User.positions))
            )
        ).scalar_one()
        clerk = await _insert_position(db_session, department.org_id, "Clerk")
        outsider.positions.append(await db_session.get(Position, clerk))
        await db_session.flush()
        db_session.add(
            EventAudienceEntry(
                organization_id=department.org_id,
                event_id=department.restricted_id,
                kind=AudienceEntryKind.POSITION.value,
                position_id=clerk,
            )
        )
        await db_session.flush()

        await EventService(db_session).settle_seats_after_position_changes()

        assert await self._statuses(db_session, department) == {
            "outsider": "waitlisted",
            "trustee": "going",
        }

    async def test_an_audience_edit_counts_party_sizes_changed_since_loading(
        self, db_session, department
    ):
        from app.models.event import EventRSVP, RSVPStatus

        # The recused trustee answered first; the trustee's party grew to two
        # after this request had loaded the answers.
        await self._going(
            db_session,
            department,
            2,
            [("recused", RSVPStatus.GOING), ("trustee", RSVPStatus.GOING)],
        )
        loaded = (
            await db_session.execute(
                select(EventRSVP).where(EventRSVP.event_id == department.restricted_id)
            )
        ).scalars()
        assert [r.guest_count or 0 for r in loaded] == [0, 0]
        await db_session.execute(
            text(
                "UPDATE event_rsvps SET guest_count = 1 "
                "WHERE event_id = :id AND user_id = :who"
            ),
            {"id": department.restricted_id, "who": department.people["trustee"]},
        )

        await EventService(db_session).update_event(
            department.restricted_id,
            department.org_id,
            EventUpdate(audience_removed_member_ids=[]),
            department.people["manager"],
        )

        assert await self._statuses(db_session, department) == {
            "recused": "waitlisted",
            "trustee": "going",
        }

    async def test_a_position_for_a_member_already_counted_moves_nobody(
        self, db_session, department
    ):

        from app.models.event import RSVPStatus
        from app.models.user import Position, User

        # The cap was lowered under two confirmed members; the guest, invited
        # by name, then takes up the invited position. Their seat counted all
        # along, so nothing came back to settle.
        await self._going(
            db_session,
            department,
            1,
            [("trustee", RSVPStatus.GOING), ("guest", RSVPStatus.GOING)],
        )
        guest = (
            await db_session.execute(
                select(User)
                .where(User.id == department.people["guest"])
                .options(selectinload(User.positions))
            )
        ).scalar_one()
        guest.positions.append(await db_session.get(Position, department.board))
        await db_session.flush()
        await EventService(db_session).settle_seats_after_position_changes()

        assert await self._statuses(db_session, department) == {
            "trustee": "going",
            "guest": "going",
        }

    async def test_deleting_an_invited_position_admits_the_next_in_line(
        self, db_session, department
    ):
        from unittest.mock import AsyncMock, patch

        from app.models.event import AudienceEntryKind, EventAudienceEntry, RSVPStatus
        from app.services.role_service import role_service

        clerk = await _insert_position(db_session, department.org_id, "Clerk")
        await _hold(db_session, department.people["outsider"], clerk)
        db_session.add(
            EventAudienceEntry(
                organization_id=department.org_id,
                event_id=department.restricted_id,
                kind=AudienceEntryKind.POSITION.value,
                position_id=clerk,
            )
        )
        await self._going(
            db_session,
            department,
            1,
            [("outsider", RSVPStatus.GOING), ("guest", RSVPStatus.WAITLISTED)],
        )

        # The administrator check is not what this is about, and the fixture
        # has no member holding members.manage.
        with patch(
            "app.services.role_service.assert_role_change_retains_administrator",
            AsyncMock(),
        ):
            await role_service.delete_role(
                db_session, clerk, department.org_id, department.people["manager"]
            )

        assert (await self._statuses(db_session, department))["guest"] == "going"

    async def test_a_departure_settles_a_meeting_whose_invitation_went_since(
        self, db_session, department
    ):
        from sqlalchemy import delete

        from app.models.event import AudienceEntryKind, EventAudienceEntry, RSVPStatus
        from app.models.user import User

        # The outsider holds the seat through the clerk position and gives it
        # up; an edit then drops the clerk invitation before the seats are
        # settled. The meeting the change reached is still settled.
        clerk = await _insert_position(db_session, department.org_id, "Clerk")
        await _hold(db_session, department.people["outsider"], clerk)
        db_session.add(
            EventAudienceEntry(
                organization_id=department.org_id,
                event_id=department.restricted_id,
                kind=AudienceEntryKind.POSITION.value,
                position_id=clerk,
            )
        )
        await self._going(
            db_session,
            department,
            1,
            [("outsider", RSVPStatus.GOING), ("guest", RSVPStatus.WAITLISTED)],
        )
        outsider = (
            await db_session.execute(
                select(User)
                .where(User.id == department.people["outsider"])
                .options(selectinload(User.positions))
            )
        ).scalar_one()
        outsider.positions = [p for p in outsider.positions if str(p.id) != clerk]
        await db_session.flush()
        await db_session.execute(
            delete(EventAudienceEntry).where(EventAudienceEntry.position_id == clerk)
        )

        await EventService(db_session).settle_seats_after_position_changes()

        assert (await self._statuses(db_session, department))["guest"] == "going"

    async def test_promotion_reads_the_audience_under_lock(
        self, db_session, department
    ):
        from app.models.event import RSVPStatus

        await self._going(db_session, department, 1, [("guest", RSVPStatus.WAITLISTED)])

        async with _statements(db_session) as sent:
            await EventService(db_session).promote_from_waitlist(
                department.restricted_id, department.org_id, include_restricted=True
            )

        # The audience list itself, not only the seat count's checks.
        assert any(
            s.startswith("select event_audience_entries.kind")
            and ("lock in share mode" in s or "for share" in s)
            for s in sent
        )

    async def _end_the_meeting(self, db_session, department):
        now = datetime.now(timezone.utc)
        await db_session.execute(
            text(
                "UPDATE events SET start_datetime = :start, end_datetime = :end "
                "WHERE id = :id"
            ),
            {
                "start": now - timedelta(hours=3),
                "end": now - timedelta(hours=1),
                "id": department.restricted_id,
            },
        )

    async def test_a_returning_seat_at_a_meeting_that_has_ended_stays(
        self, db_session, department
    ):

        from app.models.event import RSVPStatus
        from app.models.user import Position, User

        # The change reached the meeting before it ended; by the time the
        # seats are settled it is over, and nobody is sent to wait.
        await self._going(
            db_session,
            department,
            1,
            [("outsider", RSVPStatus.GOING), ("trustee", RSVPStatus.GOING)],
        )
        outsider = (
            await db_session.execute(
                select(User)
                .where(User.id == department.people["outsider"])
                .options(selectinload(User.positions))
            )
        ).scalar_one()
        outsider.positions.append(await db_session.get(Position, department.board))
        await db_session.flush()
        await self._end_the_meeting(db_session, department)

        await EventService(db_session).settle_seats_after_position_changes()

        assert (await self._statuses(db_session, department))["outsider"] == "going"

    async def test_a_freed_seat_at_a_meeting_that_has_ended_admits_nobody(
        self, db_session, department
    ):
        from app.models.event import RSVPStatus

        await self._going(
            db_session,
            department,
            1,
            [("trustee", RSVPStatus.GOING), ("guest", RSVPStatus.WAITLISTED)],
        )
        await self._take_the_trustees_board_seat(db_session, department)
        await self._end_the_meeting(db_session, department)

        assert await EventService(db_session).settle_seats_after_position_changes() == 0
        assert (await self._statuses(db_session, department))["guest"] == "waitlisted"

    async def test_deleting_a_position_locks_its_meetings_first(
        self, db_session, department
    ):
        from unittest.mock import AsyncMock, patch

        from app.models.event import AudienceEntryKind, EventAudienceEntry
        from app.services.role_service import role_service

        clerk = await _insert_position(db_session, department.org_id, "Clerk")
        db_session.add(
            EventAudienceEntry(
                organization_id=department.org_id,
                event_id=department.restricted_id,
                kind=AudienceEntryKind.POSITION.value,
                position_id=clerk,
            )
        )
        await db_session.flush()

        with patch(
            "app.services.role_service.assert_role_change_retains_administrator",
            AsyncMock(),
        ):
            async with _statements(db_session) as sent:
                await role_service.delete_role(
                    db_session, clerk, department.org_id, department.people["manager"]
                )

        locked = [s for s in sent if "for update" in s or "share mode" in s]
        assert locked
        assert locked[0].startswith("select events.")
        deleting = next(i for i, s in enumerate(sent) if s.startswith("delete"))
        assert sent.index(locked[0]) < deleting


class TestOutsidersSeeABusyBlock:
    """Outsiders see only that the room is taken (owner decision, 2026-12-19):
    start, end and room, never the title, organizer or id. A virtual meeting
    books no room and shows them nothing."""

    async def _in_room(self, db_session, department, **columns):
        location_id = _uid()
        await db_session.execute(
            text(
                "INSERT INTO locations (id, organization_id, name) "
                "VALUES (:id, :org, 'Board room')"
            ),
            {"id": location_id, "org": department.org_id},
        )
        sets = ", ".join(f"{k} = :{k}" for k in ("location_id", *columns))
        await db_session.execute(
            text(f"UPDATE events SET {sets} WHERE id = :id"),
            {"location_id": location_id, **columns, "id": department.restricted_id},
        )
        db_session.expire_all()

    async def _blocks(self, db_session, department, who, permissions=("events.view",)):
        caller = _caller(department.org_id, department.people[who], permissions)
        with as_viewer(caller):
            return await ep.list_busy_blocks(
                start=department.start - timedelta(days=1),
                end=department.start + timedelta(days=2),
                db=db_session,
                current_user=caller,
            )

    async def test_an_outsider_sees_time_and_room_only(self, db_session, department):
        await self._in_room(db_session, department)

        blocks = await self._blocks(db_session, department, "outsider")

        assert [b.model_dump() for b in blocks] == [
            {
                "start_datetime": department.start,
                "end_datetime": department.start + timedelta(hours=2),
                "location_name": "Board room",
            }
        ]

    async def test_a_member_removed_from_the_date_sees_the_block(
        self, db_session, department
    ):
        await self._in_room(db_session, department)

        assert len(await self._blocks(db_session, department, "recused")) == 1

    @pytest.mark.parametrize("who", ["trustee", "guest", "organizer"])
    async def test_the_audience_sees_the_meeting_not_a_block(
        self, db_session, department, who
    ):
        await self._in_room(db_session, department)

        assert await self._blocks(db_session, department, who) == []

    async def test_an_events_manager_sees_the_meeting_not_a_block(
        self, db_session, department
    ):
        await self._in_room(db_session, department)

        assert (
            await self._blocks(db_session, department, "manager", ["events.manage"])
            == []
        )

    async def test_a_virtual_meeting_shows_nothing(self, db_session, department):
        await self._in_room(db_session, department)
        await db_session.execute(
            text(
                "UPDATE events SET attendance_mode = 'virtual', location_id = NULL "
                "WHERE id = :id"
            ),
            {"id": department.restricted_id},
        )

        assert await self._blocks(db_session, department, "outsider") == []

    async def test_a_meeting_with_no_room_booked_shows_nothing(
        self, db_session, department
    ):
        await db_session.execute(
            text("UPDATE events SET location = 'Chief''s office' WHERE id = :id"),
            {"id": department.restricted_id},
        )

        assert await self._blocks(db_session, department, "outsider") == []

    @pytest.mark.parametrize("column", ["is_cancelled", "is_draft"])
    async def test_a_cancelled_or_draft_meeting_holds_no_room(
        self, db_session, department, column
    ):
        await self._in_room(db_session, department, **{column: True})

        assert await self._blocks(db_session, department, "outsider") == []

    async def test_another_departments_meeting_is_not_shown(
        self, db_session, department
    ):
        await self._in_room(db_session, department)
        stranger = _caller(_uid(), department.people["outsider"])
        with as_viewer(stranger):
            blocks = await ep.list_busy_blocks(
                start=department.start - timedelta(days=1),
                end=department.start + timedelta(days=2),
                db=db_session,
                current_user=stranger,
            )

        assert blocks == []

    async def test_a_range_over_93_days_is_refused(self, db_session, department):
        caller = _caller(department.org_id, department.people["outsider"])
        with as_viewer(caller), pytest.raises(HTTPException) as refused:
            await ep.list_busy_blocks(
                start=department.start,
                end=department.start + timedelta(days=94),
                db=db_session,
                current_user=caller,
            )

        assert refused.value.status_code == 400


class TestMandatoryCountsOnlyAgainstTheAudience:
    """A restricted mandatory meeting counts only against its audience (owner
    decision, 2026-12-19): nobody outside it is told they missed it, an events
    manager who could open it included."""

    async def _held_and_missed(self, db_session, department):
        held = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(days=3)
        await db_session.execute(
            text(
                "UPDATE events SET is_mandatory = 1, start_datetime = :s, "
                "end_datetime = :e WHERE id = :id"
            ),
            {"s": held, "e": held + timedelta(hours=2), "id": department.restricted_id},
        )
        db_session.expire_all()

    async def _missed(self, db_session, department, who, permissions):
        caller = _caller(department.org_id, department.people[who], permissions)
        with as_viewer(caller):
            rows = await EventService(db_session).list_missed_mandatory_events(
                department.org_id,
                department.people[who],
                since=datetime.now(timezone.utc) - timedelta(days=30),
            )
        return [str(row["event"].id) for row in rows]

    @pytest.mark.parametrize("who", ["trustee", "guest"])
    async def test_the_audience_missed_it(self, db_session, department, who):
        await self._held_and_missed(db_session, department)

        assert await self._missed(db_session, department, who, ["events.view"]) == [
            department.restricted_id
        ]

    async def test_an_events_manager_outside_it_did_not(self, db_session, department):
        await self._held_and_missed(db_session, department)

        assert (
            await self._missed(db_session, department, "manager", ["events.manage"])
            == []
        )

    @pytest.mark.parametrize("who", ["outsider", "recused"])
    async def test_a_member_outside_it_did_not(self, db_session, department, who):
        await self._held_and_missed(db_session, department)

        assert await self._missed(db_session, department, who, ["events.view"]) == []


class TestTrainingRecordsHideAPrivateMeetingsName:
    """Training credit from a restricted meeting counts for everyone, but a
    reader outside its audience sees "Private meeting" where the record copied
    the meeting's name. The member's own record always keeps it, and the
    stored name is never changed by the mask."""

    async def _credit(self, db_session, department):
        from app.models.training import TrainingRecord, TrainingStatus, TrainingType

        records = []
        for event_id, name in (
            (department.restricted_id, BOARD_MEETING),
            (None, OPEN_DRILL),
        ):
            record = TrainingRecord(
                organization_id=department.org_id,
                user_id=department.people["trustee"],
                course_name=name,
                course_code="BRD-1" if event_id else None,
                instructor="Chair",
                notes="Budget",
                training_type=TrainingType.CONTINUING_EDUCATION,
                status=TrainingStatus.COMPLETED,
                hours_completed=1.0,
                source_event_id=event_id,
            )
            db_session.add(record)
            records.append(record)
        await db_session.flush()
        return records

    async def _listed(self, db_session, department, who, permissions):
        from fastapi import Response

        from app.api.v1.endpoints import training as training_ep

        caller = _caller(department.org_id, department.people[who], permissions)
        with as_viewer(caller):
            rows = await training_ep.list_records(
                Response(),
                user_id=uuid.UUID(department.people["trustee"]),
                status=None,
                start_date=None,
                end_date=None,
                skip=0,
                limit=100,
                db=db_session,
                current_user=caller,
            )
        return {r.source_event_id is not None: r for r in rows}

    async def test_an_officer_outside_the_audience_sees_the_mask(
        self, db_session, department
    ):
        await self._credit(db_session, department)

        rows = await self._listed(
            db_session, department, "outsider", ["training.manage"]
        )

        assert rows[True].course_name == PRIVATE_MEETING_TITLE
        assert rows[True].course_code is None
        assert rows[True].instructor is None
        assert rows[True].notes is None
        assert rows[True].hours_completed == 1.0
        assert rows[False].course_name == OPEN_DRILL

    async def test_the_audience_and_the_member_see_the_name(
        self, db_session, department
    ):
        await self._credit(db_session, department)
        # The trustee is removed from the date: their own record still
        # carries the meeting's name.
        db_session.add(
            EventAudienceEntry(
                organization_id=department.org_id,
                event_id=department.restricted_id,
                kind=AudienceEntryKind.MEMBER_REMOVED.value,
                user_id=department.people["trustee"],
            )
        )
        await db_session.flush()

        by_organizer = await self._listed(
            db_session, department, "organizer", ["training.manage"]
        )
        by_member = await self._listed(
            db_session, department, "trustee", ["events.view"]
        )

        assert by_organizer[True].course_name == BOARD_MEETING
        assert by_member[True].course_name == BOARD_MEETING

    async def test_an_edit_through_the_mask_keeps_the_stored_name(
        self, db_session, department
    ):
        from fastapi import BackgroundTasks

        from app.api.v1.endpoints import training as training_ep
        from app.schemas.training import TrainingRecordUpdate

        board, _ = await self._credit(db_session, department)
        caller = _caller(
            department.org_id, department.people["outsider"], ["training.manage"]
        )
        with as_viewer(caller):
            saved = await training_ep.update_record(
                uuid.UUID(board.id),
                TrainingRecordUpdate(
                    course_name=PRIVATE_MEETING_TITLE,
                    instructor=None,
                    notes=None,
                    hours_completed=2.0,
                ),
                BackgroundTasks(),
                reason=None,
                db=db_session,
                current_user=caller,
            )

        await db_session.refresh(board)
        assert board.course_name == BOARD_MEETING
        assert board.instructor == "Chair"
        assert board.notes == "Budget"
        assert board.hours_completed == 2.0
        assert saved.course_name == PRIVATE_MEETING_TITLE

    async def test_the_training_summary_report_files_it_under_the_mask(
        self, db_session, department
    ):
        from app.services.reports_service import ReportsService

        board, drill = await self._credit(db_session, department)
        for record in (board, drill):
            record.completion_date = department.start.date() - timedelta(days=30)
        await db_session.flush()
        report = {}
        for who in ("outsider", "trustee"):
            caller = _caller(
                department.org_id, department.people[who], ["reports.view"]
            )
            with as_viewer(caller):
                built = await ReportsService(db_session)._generate_training_summary(
                    uuid.UUID(department.org_id)
                )
            report[who] = sorted(c["course_name"] for c in built["course_breakdown"])

        assert report["outsider"] == sorted([OPEN_DRILL, PRIVATE_MEETING_TITLE])
        # Records with no library course share one line, named after the
        # first of them; the audience's line is never the mask.
        assert PRIVATE_MEETING_TITLE not in report["trustee"]

    async def test_the_incomplete_records_list_shows_the_mask(
        self, db_session, department
    ):
        from app.services.compliance_officer_service import RecordCompletenessService

        board, _ = await self._credit(db_session, department)
        board.instructor = None
        await db_session.flush()
        caller = _caller(
            department.org_id, department.people["outsider"], ["training.manage"]
        )
        with as_viewer(caller):
            listed = await RecordCompletenessService(db_session).get_incomplete_records(
                department.org_id
            )

        assert [r["course_name"] for r in listed if r["id"] == board.id] == [
            PRIVATE_MEETING_TITLE
        ]


async def _outside_flags(db_session, caller):
    with as_viewer(caller):
        items = await ep.list_events(
            event_type=None,
            custom_category=None,
            exclude_event_types=None,
            start_after=None,
            start_before=None,
            end_after=None,
            end_before=None,
            include_cancelled=False,
            include_drafts=False,
            mandatory_only=False,
            skip=0,
            limit=100,
            db=db_session,
            current_user=caller,
        )
    return {i.title: i.user_outside_audience for i in items}


class TestScreensKnowWhoAnswersTheRsvp:
    async def test_a_manager_outside_the_audience_is_told_on_the_list(
        self, db_session, department
    ):
        manager = _caller(
            department.org_id, department.people["manager"], ["events.manage"]
        )

        assert await _outside_flags(db_session, manager) == {
            BOARD_MEETING: True,
            OPEN_DRILL: False,
        }

    @pytest.mark.parametrize("who", ["trustee", "guest", "organizer"])
    async def test_the_audience_is_not(self, db_session, department, who):
        caller = _caller(department.org_id, department.people[who])

        assert await _outside_flags(db_session, caller) == {
            BOARD_MEETING: False,
            OPEN_DRILL: False,
        }

    async def test_a_manager_who_is_also_in_the_audience_is_not(
        self, db_session, department
    ):
        trustee = _caller(
            department.org_id, department.people["trustee"], ["events.manage"]
        )

        assert (await _outside_flags(db_session, trustee))[BOARD_MEETING] is False

    @pytest.mark.parametrize(
        ("who", "outside"), [("manager", True), ("trustee", False)]
    )
    async def test_the_event_page_says_the_same(
        self, db_session, department, who, outside
    ):
        caller = _caller(
            department.org_id, department.people[who], ["events.view", "events.manage"]
        )

        event = await _get(db_session, caller, department.restricted_id)

        assert event.user_outside_audience is outside
