"""An outreach event can be created with its volunteer signup sheet.

Owner request, 2026-12-11. Driven against real rows. Pinned:

* a published outreach event created with roles opens its sheet in the same
  request, and a draft keeps the roles and opens the sheet when published;
* roles are settled before the event row exists, so an event that is not
  outreach, or names a role the department does not have, is not created;
* a duplicate carries the source's roles and none of its sheet, and opens a
  sheet of its own when published;
* publishing does not bring back a sheet that was opened and stood down;
* a template stores roles for outreach types only, in the canonical shape;
* a starter template is added with the roles the department still has;
* the events list counts open seats only where a member can still sign up.

Review findings on the pull request (2026-12-11), each pinned here:

* a sheet that cannot open does not fail the publish that tried to open it;
* unticking Save as Draft on Edit Event opens the sheet as Publish does;
* two openers overlapping leave one sheet on the schedule;
* the list offers no seat once the member signup deadline has passed;
* a starter is not added twice.
"""

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import BackgroundTasks, HTTPException
from sqlalchemy import func, select

from app.api.v1.endpoints.events import (
    add_event_template_starter,
    create_event,
    get_event_staffing_sheet,
    list_event_template_starters,
    open_event_staffing_sheet,
    publish_event,
    update_event,
)
from app.models.event import Event, EventTemplate, EventType
from app.models.training import Shift, ShiftStatus
from app.models.user import Organization, User, UserStatus
from app.schemas.event import EventCreate, EventUpdate
from app.schemas.event_request import EventRequestStaffingCreate
from app.services import event_staffing_service
from app.services.event_service import EventService
from app.services.event_staffing_service import (
    open_event_staffing,
    open_volunteer_seats,
)
from app.services.scheduling_service import SchedulingService
from tests.clock_support import reread_each_test

pytestmark = pytest.mark.integration


def _clock() -> dict[str, Any]:
    """Read as each test starts (tests/clock_support.py), not at import."""
    start = (datetime.now(timezone.utc) + timedelta(days=20)).replace(
        hour=15, minute=0, second=0, microsecond=0
    )
    return {"START": start}


(START,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)

EDUCATORS_AND_A_GREETER = [
    {"role": "educator", "count": 2},
    {"role": "greeter", "count": 1, "essential": False},
]
SETTLED = [
    {"role": "educator", "count": 2, "essential": True},
    {"role": "greeter", "count": 1, "essential": False},
]


async def _dept(db, settings=None):
    org = Organization(
        name="Planned Staffing FD",
        slug=f"planned-{uuid.uuid4().hex[:10]}",
        timezone="America/Chicago",
        settings=settings or {},
    )
    db.add(org)
    await db.flush()
    officer = User(
        organization_id=org.id,
        username=f"officer-{org.id[:8]}",
        email=f"officer-{org.id[:8]}@example.test",
        first_name="Casey",
        last_name="Morgan",
        status=UserStatus.ACTIVE,
    )
    db.add(officer)
    await db.flush()
    return org, officer


async def _member(db, org, name):
    member = User(
        organization_id=org.id,
        username=f"{name}-{org.id[:8]}",
        email=f"{name}-{org.id[:8]}@example.test",
        first_name=name.title(),
        last_name="Reyes",
        status=UserStatus.ACTIVE,
    )
    db.add(member)
    await db.flush()
    return member


def _payload(**overrides) -> EventCreate:
    data: dict[str, Any] = {
        "title": "Station Tour for Troop 12",
        "event_type": "public_education",
        "start_datetime": START,
        "end_datetime": START + timedelta(hours=1),
        "staffing_roles": EDUCATORS_AND_A_GREETER,
    }
    data.update(overrides)
    return EventCreate(**data)


def _quiet():
    """The endpoint's audit log and chat announcement, neither under test."""
    return (
        patch(
            "app.api.v1.endpoints.events.log_audit_event",
            AsyncMock(return_value=None),
        ),
        patch("app.api.v1.endpoints.events._announce_new_event"),
    )


async def _create(db, officer, **overrides):
    audit, announce = _quiet()
    with audit, announce:
        return await create_event(
            event_data=_payload(**overrides),
            background_tasks=BackgroundTasks(),
            db=db,
            current_user=officer,
        )


async def _publish(db, officer, event_id):
    audit, announce = _quiet()
    with audit, announce:
        return await publish_event(
            event_id=uuid.UUID(str(event_id)),
            background_tasks=BackgroundTasks(),
            db=db,
            current_user=officer,
        )


async def _edit(db, officer, event_id, **changes):
    """PATCH /events/{id} as an events manager; who may edit is not under test."""
    audit, announce = _quiet()
    admitted = patch(
        "app.api.v1.endpoints.events._authorize_event_admin",
        AsyncMock(return_value="events.manage"),
    )
    with audit, announce, admitted:
        return await update_event(
            background_tasks=BackgroundTasks(),
            event_id=uuid.UUID(str(event_id)),
            event_data=EventUpdate(**changes),
            db=db,
            current_user=officer,
        )


async def _live_shifts(db, org) -> int:
    return await db.scalar(
        select(func.count(Shift.id)).where(
            Shift.organization_id == org.id,
            Shift.is_outreach.is_(True),
            Shift.status != ShiftStatus.CANCELLED,
        )
    )


ONLY_EDUCATORS = {
    "events": {"outreach_roles": [{"value": "educator", "label": "Educator"}]}
}


async def _row(db, event_id) -> Event:
    event = await db.scalar(
        select(Event)
        .where(Event.id == str(event_id))
        .execution_options(populate_existing=True)
    )
    assert event is not None
    return event


async def _staffing(db, officer, event_id):
    return await get_event_staffing_sheet(
        event_id=uuid.UUID(str(event_id)), db=db, current_user=officer
    )


async def _events_named(db, org, title) -> int:
    return await db.scalar(
        select(func.count(Event.id)).where(
            Event.organization_id == org.id, Event.title == title
        )
    )


class TestSignupsOpenedOnADraft:
    """EV2-38: signups may be opened for a draft, and nobody sees them until
    the event is published: a sheet is a shift, which the schedule shows."""

    async def _open(self, db, officer, event_id, **body):
        audit, _announce = _quiet()
        with audit:
            return await open_event_staffing_sheet(
                event_id,
                EventRequestStaffingCreate(**body),
                db=db,
                current_user=officer,
            )

    async def test_the_roles_wait_and_no_shift_reaches_the_schedule(self, db_session):
        org, officer = await _dept(db_session)
        created = await _create(db_session, officer, is_draft=True, staffing_roles=None)

        state = await self._open(
            db_session, officer, created.id, roles=EDUCATORS_AND_A_GREETER
        )

        assert state["shift_id"] is None
        assert state["planned_roles"] == SETTLED
        shifts = select(func.count(Shift.id)).where(Shift.organization_id == org.id)
        assert not await db_session.scalar(shifts)

    async def test_publishing_opens_the_sheet(self, db_session):
        _org, officer = await _dept(db_session)
        created = await _create(db_session, officer, is_draft=True, staffing_roles=None)
        await self._open(db_session, officer, created.id, roles=EDUCATORS_AND_A_GREETER)

        audit, announce = _quiet()
        with audit, announce:
            await publish_event(
                created.id, BackgroundTasks(), db=db_session, current_user=officer
            )

        event = await db_session.get(Event, str(created.id), populate_existing=True)
        assert event.staffing_shift_id is not None

    async def test_a_note_is_not_silently_dropped(self, db_session):
        _org, officer = await _dept(db_session)
        created = await _create(db_session, officer, is_draft=True, staffing_roles=None)

        with pytest.raises(HTTPException) as refused:
            await self._open(
                db_session,
                officer,
                created.id,
                roles=EDUCATORS_AND_A_GREETER,
                notes="Park behind the station",
            )

        assert refused.value.status_code == 400
        assert "Add the note" in refused.value.detail


class TestCreatingWithASheet:
    async def test_a_published_event_opens_its_sheet_at_once(self, db_session):
        org, officer = await _dept(db_session)

        created = await _create(db_session, officer)

        event = await _row(db_session, created.id)
        assert event.staffing_roles == SETTLED
        shift = await db_session.scalar(
            select(Shift).where(Shift.id == event.staffing_shift_id)
        )
        assert shift is not None
        assert shift.is_outreach is True
        assert len(shift.positions) == 3
        state = await _staffing(db_session, officer, created.id)
        assert state["shift_id"] == shift.id
        assert state["slots_total"] == 3
        assert state["planned_roles"] == []

    async def test_a_draft_keeps_the_roles_and_opens_on_publish(self, db_session):
        org, officer = await _dept(db_session)

        created = await _create(db_session, officer, is_draft=True)

        event = await _row(db_session, created.id)
        assert event.staffing_shift_id is None
        state = await _staffing(db_session, officer, created.id)
        assert state["shift_id"] is None
        assert state["planned_roles"] == SETTLED

        await _publish(db_session, officer, created.id)

        event = await _row(db_session, created.id)
        assert event.is_draft is False
        assert event.staffing_shift_id is not None
        state = await _staffing(db_session, officer, created.id)
        assert state["slots_total"] == 3
        assert state["planned_roles"] == []

    async def test_an_event_without_roles_opens_nothing(self, db_session):
        org, officer = await _dept(db_session)

        created = await _create(db_session, officer, staffing_roles=None)

        event = await _row(db_session, created.id)
        assert event.staffing_roles is None
        assert event.staffing_shift_id is None

    @pytest.mark.parametrize(
        ("overrides", "message"),
        [
            (
                {"event_type": "business_meeting"},
                "Only an outreach or recruitment event",
            ),
            (
                {"staffing_roles": [{"role": "puppeteer", "count": 1}]},
                "Unknown outreach role",
            ),
            (
                {
                    "staffing_roles": [
                        {"role": "educator", "count": 30},
                        {"role": "greeter", "count": 30},
                    ]
                },
                "at most 50 people",
            ),
        ],
    )
    async def test_roles_that_cannot_open_a_sheet_refuse_the_create(
        self, db_session, overrides, message
    ):
        from fastapi import HTTPException

        org, officer = await _dept(db_session)
        title = f"Refused {uuid.uuid4().hex[:8]}"

        with pytest.raises(HTTPException) as exc:
            await _create(db_session, officer, title=title, **overrides)

        assert exc.value.status_code == 400
        assert message in exc.value.detail
        assert await _events_named(db_session, org, title) == 0


class TestADuplicate:
    async def test_it_carries_the_roles_and_opens_its_own_sheet(self, db_session):
        org, officer = await _dept(db_session)
        created = await _create(db_session, officer)
        source = await _row(db_session, created.id)

        copy = await EventService(db_session).duplicate_event(
            uuid.UUID(source.id), org.id, officer.id
        )

        assert copy is not None
        assert copy.is_draft is True
        assert copy.staffing_roles == SETTLED
        assert copy.staffing_shift_id is None

        await _publish(db_session, officer, copy.id)

        published = await _row(db_session, copy.id)
        assert published.staffing_shift_id is not None
        assert published.staffing_shift_id != source.staffing_shift_id


class TestPublishing:
    async def test_a_stood_down_sheet_is_not_reopened(self, db_session):
        org, officer = await _dept(db_session)
        created = await _create(db_session, officer, is_draft=True)
        event = await _row(db_session, created.id)
        # A sheet opened on the draft by hand, then cancelled: the id stays
        # on the event and names a cancelled shift.
        cancelled, error = await SchedulingService(db_session).create_shift(
            org.id,
            {
                "shift_date": START.date(),
                "start_time": START,
                "end_time": START + timedelta(hours=1),
                "is_outreach": True,
            },
            officer.id,
        )
        assert error is None, error
        cancelled.status = ShiftStatus.CANCELLED
        event.staffing_shift_id = cancelled.id
        await db_session.flush()

        await _publish(db_session, officer, created.id)

        event = await _row(db_session, created.id)
        assert event.staffing_shift_id == cancelled.id
        state = await _staffing(db_session, officer, created.id)
        assert state["shift_id"] is None

    async def test_a_sheet_that_cannot_open_does_not_fail_the_publish(self, db_session):
        # The refusal rolls the session back, which expires the signed-in
        # user; the endpoint read it afterwards and answered 500 for an event
        # it had already published.
        org, officer = await _dept(db_session)
        created = await _create(db_session, officer, is_draft=True)
        org.settings = ONLY_EDUCATORS  # Greeter removed since the draft
        await db_session.flush()

        published = await _publish(db_session, officer, created.id)
        await db_session.refresh(org)

        assert published.is_draft is False
        event = await _row(db_session, created.id)
        assert event.is_draft is False
        assert event.staffing_shift_id is None
        assert event.staffing_roles == SETTLED
        assert await _live_shifts(db_session, org) == 0

    async def test_unticking_save_as_draft_on_edit_opens_the_sheet(self, db_session):
        org, officer = await _dept(db_session)
        created = await _create(db_session, officer, is_draft=True)

        edited = await _edit(db_session, officer, created.id, is_draft=False)

        assert edited.is_draft is False
        event = await _row(db_session, created.id)
        assert event.staffing_shift_id is not None
        assert await _live_shifts(db_session, org) == 1
        state = await _staffing(db_session, officer, created.id)
        assert state["slots_total"] == 3

    async def test_an_edit_that_keeps_the_draft_opens_nothing(self, db_session):
        org, officer = await _dept(db_session)
        created = await _create(db_session, officer, is_draft=True)

        await _edit(db_session, officer, created.id, title="Station Tour, moved")

        event = await _row(db_session, created.id)
        assert event.is_draft is True
        assert event.staffing_shift_id is None

    async def test_an_edit_of_a_published_event_leaves_a_held_back_sheet(
        self, db_session
    ):
        # Published, with roles waiting because the sheet could not open. The
        # edit form sends is_draft=False on every save; that is not a publish.
        org, officer = await _dept(db_session)
        created = await _create(db_session, officer, is_draft=True)
        org.settings = ONLY_EDUCATORS
        await db_session.flush()
        await _publish(db_session, officer, created.id)
        await db_session.refresh(org)
        org.settings = {}
        await db_session.flush()

        await _edit(db_session, officer, created.id, is_draft=False, title="Renamed")

        event = await _row(db_session, created.id)
        assert event.title == "Renamed"
        assert event.staffing_shift_id is None
        assert await _live_shifts(db_session, org) == 0

    async def test_an_edit_that_cannot_open_the_sheet_still_tells_the_attendees(
        self, db_session
    ):
        # The members to tell were kept as RSVP rows, which the failed open's
        # rollback expired: the edit answered 500 with the event already
        # moved and published, and nobody was told.
        from app.models.event import EventRSVP, RSVPStatus

        org, officer = await _dept(db_session)
        created = await _create(db_session, officer, is_draft=True)
        member = await _member(db_session, org, "jordan")
        db_session.add(
            EventRSVP(
                organization_id=org.id,
                event_id=str(created.id),
                user_id=member.id,
                status=RSVPStatus.GOING,
            )
        )
        org.settings = ONLY_EDUCATORS
        await db_session.flush()
        member_id = member.id

        with patch.object(
            EventService, "email_event_change", AsyncMock(return_value=None)
        ) as emailed:
            edited = await _edit(
                db_session,
                officer,
                created.id,
                is_draft=False,
                start_datetime=START + timedelta(hours=1),
                end_datetime=START + timedelta(hours=2),
            )

        assert edited.is_draft is False
        emailed.assert_awaited_once()
        assert emailed.await_args.args[1] == [member_id]
        event = await _row(db_session, created.id)
        assert event.staffing_shift_id is None
        assert event.staffing_roles == SETTLED


class TestTwoOpenersAtOnce:
    async def test_the_one_that_finds_a_sheet_linked_withdraws_its_own(
        self, db_session, monkeypatch
    ):
        # create_shift commits, releasing the event lock before the link is
        # saved, so a second opener can create a sheet in that gap. Played
        # here in one session: while this opener's shift is being made, the
        # other opener's sheet is linked to the event.
        org, officer = await _dept(db_session)
        created = await _create(db_session, officer, staffing_roles=None)
        event = await _row(db_session, created.id)
        make_shift = event_staffing_service.create_outreach_shift
        winner: dict[str, str] = {}

        async def and_meanwhile(db, *args, **kwargs):
            theirs, error = await make_shift(db, *args, **kwargs)
            assert error is None, error
            ours, error = await make_shift(db, *args, **kwargs)
            assert error is None, error
            winner["id"] = str(theirs.id)
            row = await _row(db, created.id)
            row.staffing_shift_id = winner["id"]
            row.staffing_roles = SETTLED
            await db.commit()
            return ours, None

        monkeypatch.setattr(
            event_staffing_service, "create_outreach_shift", and_meanwhile
        )

        error = await open_event_staffing(
            db_session, event, org, EDUCATORS_AND_A_GREETER, str(officer.id)
        )

        assert error == "Volunteer signups are already open for this event."
        event = await _row(db_session, created.id)
        assert event.staffing_shift_id == winner["id"]
        assert await _live_shifts(db_session, org) == 1

    async def test_an_opener_alone_keeps_its_sheet(self, db_session):
        org, officer = await _dept(db_session)
        created = await _create(db_session, officer, staffing_roles=None)
        event = await _row(db_session, created.id)

        error = await open_event_staffing(
            db_session, event, org, EDUCATORS_AND_A_GREETER, str(officer.id)
        )

        assert error is None
        assert event.staffing_shift_id is not None
        assert await _live_shifts(db_session, org) == 1


class TestTemplateRoles:
    async def _create(self, db, org, officer, **data):
        payload = {"name": "Station Tour", "event_type": "public_education"}
        payload.update(data)
        return await EventService(db).create_template(payload, org.id, officer.id)

    async def test_an_outreach_template_stores_the_canonical_roles(self, db_session):
        org, officer = await _dept(db_session)

        template = await self._create(
            db_session, org, officer, staffing_roles=EDUCATORS_AND_A_GREETER
        )

        assert template.staffing_roles == SETTLED

    @pytest.mark.parametrize(
        ("data", "message"),
        [
            (
                {
                    "event_type": "business_meeting",
                    "staffing_roles": EDUCATORS_AND_A_GREETER,
                },
                "Only an outreach or recruitment event",
            ),
            (
                {"staffing_roles": [{"role": "puppeteer", "count": 1}]},
                "Unknown outreach role",
            ),
        ],
    )
    async def test_roles_a_sheet_could_not_hold_are_refused(
        self, db_session, data, message
    ):
        org, officer = await _dept(db_session)

        with pytest.raises(ValueError, match=message):
            await self._create(db_session, org, officer, **data)

    async def test_moving_off_an_outreach_type_clears_the_roles(self, db_session):
        org, officer = await _dept(db_session)
        template = await self._create(
            db_session, org, officer, staffing_roles=EDUCATORS_AND_A_GREETER
        )

        updated = await EventService(db_session).update_template(
            uuid.UUID(template.id), org.id, {"event_type": "business_meeting"}
        )

        assert updated is not None
        assert updated.staffing_roles is None

    @pytest.mark.parametrize("cleared", [None, []])
    async def test_null_or_an_empty_list_clears_the_roles(self, db_session, cleared):
        org, officer = await _dept(db_session)
        template = await self._create(
            db_session, org, officer, staffing_roles=EDUCATORS_AND_A_GREETER
        )

        updated = await EventService(db_session).update_template(
            uuid.UUID(template.id), org.id, {"staffing_roles": cleared}
        )

        assert updated is not None
        assert updated.staffing_roles is None

    async def test_an_edit_that_names_no_roles_leaves_them(self, db_session):
        org, officer = await _dept(db_session)
        template = await self._create(
            db_session, org, officer, staffing_roles=EDUCATORS_AND_A_GREETER
        )

        updated = await EventService(db_session).update_template(
            uuid.UUID(template.id), org.id, {"name": "Station Tour (weekday)"}
        )

        assert updated is not None
        assert updated.staffing_roles == SETTLED


def _starter(rows, key):
    return next(row for row in rows if row["key"] == key)


class TestStarterTemplates:
    async def test_adding_a_starter_makes_an_ordinary_template(self, db_session):
        org, officer = await _dept(db_session)

        before = await list_event_template_starters(db=db_session, current_user=officer)
        added = await add_event_template_starter(
            starter_key="station_tour", db=db_session, current_user=officer
        )
        after = await list_event_template_starters(db=db_session, current_user=officer)

        template = await db_session.scalar(
            select(EventTemplate).where(EventTemplate.id == str(added.id))
        )
        assert template is not None
        assert template.organization_id == org.id
        assert template.name == "Station Tour"
        assert template.event_type == EventType.PUBLIC_EDUCATION
        assert template.default_duration_minutes == 60
        assert template.staffing_roles == [
            {"role": "tour_guide", "count": 2, "essential": True},
            {"role": "greeter", "count": 1, "essential": False},
        ]
        assert _starter(before, "station_tour")["already_added"] is False
        assert _starter(after, "station_tour")["already_added"] is True

    async def test_a_role_the_department_removed_is_left_out(self, db_session):
        org, officer = await _dept(
            db_session,
            settings={
                "events": {
                    "outreach_roles": [{"value": "tour_guide", "label": "Tour Guide"}]
                }
            },
        )

        listed = await list_event_template_starters(db=db_session, current_user=officer)
        added = await add_event_template_starter(
            starter_key="station_tour", db=db_session, current_user=officer
        )

        assert _starter(listed, "station_tour")["unavailable_roles"] == ["Greeter"]
        assert added.staffing_roles is not None
        assert [(r.role, r.count) for r in added.staffing_roles] == [("tour_guide", 2)]

    async def test_a_starter_already_in_the_templates_is_not_added_twice(
        self, db_session
    ):
        from fastapi import HTTPException

        org, officer = await _dept(db_session)
        added = await add_event_template_starter(
            starter_key="station_tour", db=db_session, current_user=officer
        )

        with pytest.raises(HTTPException) as exc:
            await add_event_template_starter(
                starter_key="station_tour", db=db_session, current_user=officer
            )

        assert exc.value.status_code == 409
        assert exc.value.detail == "Station Tour is already in your templates."

        # Deactivated, the starter is offered again and can be added again.
        template = await db_session.scalar(
            select(EventTemplate).where(EventTemplate.id == str(added.id))
        )
        template.is_active = False
        await db_session.flush()
        again = await add_event_template_starter(
            starter_key="station_tour", db=db_session, current_user=officer
        )
        assert str(again.id) != str(added.id)

    async def test_an_unknown_starter_is_a_404(self, db_session):
        from fastapi import HTTPException

        org, officer = await _dept(db_session)

        with pytest.raises(HTTPException) as exc:
            await add_event_template_starter(
                starter_key="bake_sale", db=db_session, current_user=officer
            )

        assert exc.value.status_code == 404


class TestOpenSeatsOnTheList:
    async def _seat(self, db, org, shift_id, user, role):
        assignment, error = await SchedulingService(db).create_assignment(
            org.id,
            shift_id,
            {"user_id": user.id, "position": "volunteer", "outreach_role": role},
            user.id,
        )
        assert error is None, error

    async def test_it_counts_the_seats_nobody_holds(self, db_session):
        org, officer = await _dept(db_session)
        created = await _create(db_session, officer)
        event = await _row(db_session, created.id)
        member = await _member(db_session, org, "jordan")
        await self._seat(db_session, org, event.staffing_shift_id, member, "educator")

        seats = await open_volunteer_seats(db_session, org.id, [event])

        assert seats == {event.id: 2}

    async def test_a_full_sheet_is_left_out(self, db_session):
        org, officer = await _dept(db_session)
        created = await _create(
            db_session, officer, staffing_roles=[{"role": "educator", "count": 1}]
        )
        event = await _row(db_session, created.id)
        member = await _member(db_session, org, "jordan")
        await self._seat(db_session, org, event.staffing_shift_id, member, "educator")

        assert await open_volunteer_seats(db_session, org.id, [event]) == {}

    @pytest.mark.parametrize("state", ["draft", "cancelled", "over", "no_sheet"])
    async def test_an_event_nobody_can_sign_up_for_is_left_out(self, db_session, state):
        org, officer = await _dept(db_session)
        created = await _create(
            db_session,
            officer,
            staffing_roles=None if state == "no_sheet" else EDUCATORS_AND_A_GREETER,
        )
        event = await _row(db_session, created.id)
        if state == "draft":
            event.is_draft = True
        elif state == "cancelled":
            event.is_cancelled = True
        elif state == "over":
            event.start_datetime = datetime.now(timezone.utc) - timedelta(hours=3)
            event.end_datetime = datetime.now(timezone.utc) - timedelta(hours=2)
        await db_session.flush()

        assert await open_volunteer_seats(db_session, org.id, [event]) == {}

    async def _under_way(self, db, event_id) -> tuple[Event, Shift]:
        """An event that started a quarter of an hour ago, and its sheet."""
        event = await _row(db, event_id)
        shift = await db.scalar(
            select(Shift).where(Shift.id == event.staffing_shift_id)
        )
        began = datetime.now(timezone.utc) - timedelta(minutes=15)
        event.start_datetime = shift.start_time = began
        event.end_datetime = shift.end_time = began + timedelta(hours=1)
        await db.flush()
        return event, shift

    async def test_a_sheet_past_the_member_deadline_is_left_out(self, db_session):
        # The event has not ended, but a member signing up is refused once
        # its sheet has started; the badge must not offer that seat.
        org, officer = await _dept(db_session)
        created = await _create(db_session, officer)
        event, _shift = await self._under_way(db_session, created.id)

        assert await open_volunteer_seats(db_session, org.id, [event]) == {}

    async def test_a_sheet_reopened_for_late_signup_is_counted(self, db_session):
        org, officer = await _dept(db_session)
        created = await _create(db_session, officer)
        event, shift = await self._under_way(db_session, created.id)
        shift.late_signup_until = datetime.now(timezone.utc) + timedelta(minutes=20)
        await db_session.flush()

        assert await open_volunteer_seats(db_session, org.id, [event]) == {event.id: 3}
