"""A meeting or drill two imports both describe is on the calendar once.

The staffing roster and the hours file can each hold the same business meeting
or company drill, and so can an events CSV. Each step added its own event, so
the calendar showed the meeting twice. These pin, whichever step runs first,
that one event is left, that every past one is still made, and that undoing
one step never takes away what the other wrote.
"""

from datetime import datetime, time, timedelta, timezone

import pytest
from sqlalchemy import select

from app.models.event import Event, EventRSVP, EventType
from app.models.meeting import Meeting
from app.models.training import (
    TrainingRecord,
    TrainingSession,
    TrainingStatus,
    TrainingType,
)
from app.models.user import User
from app.services import historical_staffing_mapping as m
from app.services.event_service import EventService
from app.services.historical_import_undo import HistoricalImportUndoService
from app.services.historical_staffing_commit import HistoricalStaffingCommitService
from app.services.historical_staffing_service import HistoricalStaffingService
from app.services.imported_gathering import gathering_type
from tests import test_historical_import_meetings as meetings
from tests.test_historical_import_drills import _drill_world
from tests.test_historical_import_meetings import _meeting_world

SEATS = "\n".join(
    [
        "EventID,PositionID,Title,VID,Name",
        "1,1,Attendee,101,Alice Ng",
        "1,2,Attendee,102,Bob Diaz",
    ]
)


@pytest.mark.unit
class TestWhatANameSays:
    @pytest.mark.parametrize(
        "name",
        [
            "Business Meeting",
            "Monthly Business Meeting",
            "Company Meeting",
            "Regular Monthly Meeting",
            "Business Mtg.",
        ],
    )
    def test_a_business_meeting(self, name):
        assert gathering_type(name) == EventType.BUSINESS_MEETING

    @pytest.mark.parametrize("name", ["Company Drill", "Drill", "Weekly Drill Night"])
    def test_a_company_drill(self, name):
        assert gathering_type(name) == EventType.TRAINING

    @pytest.mark.parametrize(
        "name",
        [
            "",
            "Meeting with the architect",
            "Officers Meeting",
            "Elementary School Fire Drill",
            "Birthday Party",
        ],
    )
    def test_any_other_event_is_left_as_it_was(self, name):
        assert gathering_type(name) is None


async def _events(db, org):
    return list(
        (
            await db.execute(
                select(Event)
                .where(Event.organization_id == org)
                .order_by(Event.start_datetime)
            )
        )
        .scalars()
        .all()
    )


async def _write_roster(db, org, admin, import_id, day, activity, times="1930,2100"):
    staffing = HistoricalStaffingService(db)
    await staffing.upload(org, import_id, "seats", "s.csv", SEATS, admin)
    await staffing.upload(
        org,
        import_id,
        "events",
        "e.csv",
        f"EventID,eDate,StartTime,EndTime,Location,Activity\n"
        f"1,{day.isoformat()},{times},Hall,{activity}",
        admin,
    )
    await staffing.update_decisions(
        org, import_id, m.ACTIVITIES, {m.activity_key(activity): m.EVENT}
    )
    await staffing.update_decisions(
        org, import_id, m.EVENT_TITLES, {"attendee": m.ATTENDANCE}
    )
    return await HistoricalStaffingCommitService(db).commit(org, import_id, admin)


async def _undo(db, service, org, import_id, step, admin):
    record = await service.get(org, import_id, for_update=True)
    counts = await HistoricalImportUndoService(db).undo(record, step, admin)
    await db.commit()
    return counts


@pytest.mark.integration
class TestABusinessMeeting:
    @pytest.mark.parametrize("roster_first", [True, False])
    # A roster with no times places its event at midnight; the date still
    # says it is the same meeting.
    @pytest.mark.parametrize("times", ["1930,2100", ","])
    async def test_it_is_on_the_calendar_once(self, db_session, roster_first, times):
        service, org, admin, record, *_ = await _meeting_world(db_session)
        day = meetings.JAN
        if roster_first:
            written = await _write_roster(
                db_session, org, admin, record.id, day, "Business Meeting", times
            )
            assert written["events_created"] == 1
        made = await service.commit_meetings(org, record.id, admin)
        if not roster_first:
            written = await _write_roster(
                db_session, org, admin, record.id, day, "Business Meeting", times
            )
            assert "events_created" not in written
            assert written["events_already_on_calendar"] == 1

        # January, February and April: every meeting the hours file holds.
        assert made["meetings_created"] == 3
        events = await _events(db_session, org)
        assert [e.event_type for e in events] == [EventType.BUSINESS_MEETING] * 3
        records = (
            await db_session.execute(
                select(Meeting.meeting_date, Meeting.event_id).where(
                    Meeting.organization_id == org
                )
            )
        ).all()
        assert {e.id for e in events} == {event_id for _, event_id in records}
        # The roster's sign-ups are on the meeting's own event.
        signed_up = (
            await db_session.execute(
                select(EventRSVP.event_id).where(EventRSVP.organization_id == org)
            )
        ).scalars()
        assert set(signed_up) == {dict(records)[day]}

    @pytest.mark.parametrize("roster_first", [True, False])
    async def test_undoing_the_meetings_leaves_the_rosters_event(
        self, db_session, roster_first
    ):
        service, org, admin, record, *_ = await _meeting_world(db_session)
        if not roster_first:
            await service.commit_meetings(org, record.id, admin)
        await _write_roster(
            db_session, org, admin, record.id, meetings.JAN, "Business Meeting"
        )
        if roster_first:
            await service.commit_meetings(org, record.id, admin)

        counts = await _undo(db_session, service, org, record.id, "meetings", admin)

        assert (counts["removed"], counts["kept"]) == (3, 0)
        assert len(await _events(db_session, org)) == 1
        assert (
            len(
                (
                    await db_session.execute(
                        select(EventRSVP.id).where(EventRSVP.organization_id == org)
                    )
                ).all()
            )
            == 2
        )

        # Making them again uses that event again.
        await service.commit_meetings(org, record.id, admin)
        assert len(await _events(db_session, org)) == 3

    async def test_undoing_the_roster_leaves_the_meetings_event(self, db_session):
        service, org, admin, record, *_ = await _meeting_world(db_session)
        await _write_roster(
            db_session, org, admin, record.id, meetings.JAN, "Business Meeting"
        )
        await service.commit_meetings(org, record.id, admin)

        await _undo(db_session, service, org, record.id, "staffing", admin)

        linked = (
            await db_session.execute(
                select(Meeting.event_id).where(Meeting.organization_id == org)
            )
        ).scalars()
        assert set(linked) == {e.id for e in await _events(db_session, org)}

    async def test_a_meeting_from_an_events_csv_is_used_and_survives_undo(
        self, db_session
    ):
        service, org, admin, record, *_ = await _meeting_world(db_session)
        rows = [
            {
                "title": "February session",
                "event_type": "business_meeting",
                "start_datetime": f"{meetings.FEB.isoformat()} 19:00",
                "end_datetime": f"{meetings.FEB.isoformat()} 21:00",
            }
        ]
        count, errors = await EventService(db_session).import_events_from_csv(
            rows, org, admin
        )
        assert (count, errors) == (1, [])

        await service.commit_meetings(org, record.id, admin)
        assert [e.title for e in await _events(db_session, org)] == [
            "Business Meeting",
            "February session",
            "Business Meeting",
        ]

        await _undo(db_session, service, org, record.id, "meetings", admin)
        assert [e.title for e in await _events(db_session, org)] == ["February session"]

    async def test_a_live_meeting_the_hours_step_used_takes_no_roster_sign_ups(
        self, db_session
    ):
        service, org, admin, record, *_ = await _meeting_world(db_session)
        starts = datetime.combine(meetings.JAN, time(20), timezone.utc)
        live = Event(
            organization_id=org,
            title="Business Meeting",
            event_type=EventType.BUSINESS_MEETING,
            start_datetime=starts,
            end_datetime=starts + timedelta(hours=2),
            created_by=admin,
            created_at=starts,
        )
        db_session.add(live)
        await db_session.commit()
        live_id = live.id
        await service.commit_meetings(org, record.id, admin)
        assert len(await _events(db_session, org)) == 3

        written = await _write_roster(
            db_session, org, admin, record.id, meetings.JAN, "Business Meeting"
        )

        assert written["events_created"] == 1
        assert (
            await db_session.execute(
                select(EventRSVP.id).where(EventRSVP.event_id == live_id)
            )
        ).first() is None

    async def test_an_activity_decided_later_is_an_event_of_its_own(self, db_session):
        service, org, admin, record, *_ = await _meeting_world(db_session)
        await service.commit_meetings(org, record.id, admin)
        staffing = HistoricalStaffingService(db_session)
        day = meetings.JAN.isoformat()
        await staffing.upload(
            org,
            record.id,
            "seats",
            "s.csv",
            f"{SEATS}\n2,3,Attendee,103,Cara Lee",
            admin,
        )
        await staffing.upload(
            org,
            record.id,
            "events",
            "e.csv",
            "EventID,eDate,StartTime,EndTime,Location,Activity\n"
            f"1,{day},1930,2100,Hall,Business Meeting\n"
            f"2,{day},1800,1900,Hall,Department Meeting",
            admin,
        )
        await staffing.update_decisions(
            org, record.id, m.EVENT_TITLES, {"attendee": m.ATTENDANCE}
        )
        roster = HistoricalStaffingCommitService(db_session)
        for activity, expected in (("Business Meeting", 3), ("Department Meeting", 4)):
            await staffing.update_decisions(
                org, record.id, m.ACTIVITIES, {m.activity_key(activity): m.EVENT}
            )
            await roster.commit(org, record.id, admin)
            assert len(await _events(db_session, org)) == expected


@pytest.mark.integration
class TestACompanyDrill:
    async def _drills(self, db, service, org, admin, record, requirement):
        await service.commit_training(org, record.id, admin)
        await service.update_training_settings(
            await service.get(org, record.id),
            {"drill_requirement_ids": [requirement.id]},
        )
        return await service.commit_drills(org, record.id, admin)

    @pytest.mark.parametrize("roster_first", [True, False])
    async def test_it_is_on_the_calendar_once_and_undo_keeps_the_rosters(
        self, db_session, roster_first
    ):
        service, org, admin, record, active, _ = await _drill_world(db_session)
        day = datetime(2016, 5, 2, tzinfo=timezone.utc).date()
        if not roster_first:
            await self._drills(db_session, service, org, admin, record, active)
        await _write_roster(db_session, org, admin, record.id, day, "Company Drill")
        if roster_first:
            counts = await self._drills(db_session, service, org, admin, record, active)
            assert counts == {
                "sessions_created": 1,
                "sessions_relinked": 0,
                "records_attached": 3,
            }

        (event,) = await _events(db_session, org)
        assert event.event_type == EventType.TRAINING
        session = (
            await db_session.execute(
                select(TrainingSession).where(TrainingSession.organization_id == org)
            )
        ).scalar_one()
        assert session.event_id == event.id

        counts = await _undo(db_session, service, org, record.id, "drills", admin)

        assert counts["removed"] == 1
        assert [e.id for e in await _events(db_session, org)] == [event.id]
        assert (
            await db_session.execute(
                select(TrainingSession.id).where(TrainingSession.organization_id == org)
            )
        ).first() is None

    async def test_a_live_drills_own_records_are_left_alone(self, db_session):
        service, org, admin, record, active, _ = await _drill_world(db_session)
        starts = datetime(2016, 5, 2, 23, tzinfo=timezone.utc)
        live = Event(
            organization_id=org,
            title="Company Drill",
            event_type=EventType.TRAINING,
            start_datetime=starts,
            end_datetime=starts + timedelta(hours=2),
            created_by=admin,
            created_at=starts,
        )
        db_session.add(live)
        await db_session.flush()
        # Closing the live drill gave Alice her record already.
        alice = (
            await db_session.execute(
                select(User.id).where(
                    User.organization_id == org, User.membership_number == "101"
                )
            )
        ).scalar_one()
        own = TrainingRecord(
            organization_id=org,
            user_id=alice,
            course_name="Company Drill",
            training_type=TrainingType.CONTINUING_EDUCATION,
            completion_date=starts.date(),
            hours_completed=2,
            credit_hours=2,
            status=TrainingStatus.COMPLETED,
            source_event_id=live.id,
        )
        db_session.add(own)
        await db_session.commit()
        live_id, own_id = live.id, own.id

        async def attached():
            rows = await db_session.execute(
                select(TrainingRecord.id).where(
                    TrainingRecord.source_event_id == live_id
                )
            )
            return set(rows.scalars().all())

        counts = await self._drills(db_session, service, org, admin, record, active)
        # Bob and Cara; Alice has one for this drill.
        assert counts["records_attached"] == 2
        assert len(await attached()) == 3

        await _undo(db_session, service, org, record.id, "drills", admin)

        assert await attached() == {own_id}
        assert [e.id for e in await _events(db_session, org)] == [live_id]


@pytest.mark.integration
class TestUploadingAnEventsFileAgain:
    async def test_only_the_missing_rows_are_added(self, db_session):
        _, org, admin, *_ = await _meeting_world(db_session)
        service = EventService(db_session)

        def row(title, location="Hall"):
            return {
                "title": title,
                "event_type": "public_education",
                "start_datetime": "2015-05-02 10:00",
                "end_datetime": "2015-05-02 12:00",
                "location": location,
            }

        assert await service.import_events_from_csv(
            [row("Open House"), row("Open House", "")], org, admin
        ) == (2, [])
        count, errors = await service.import_events_from_csv(
            [row("Open House"), row("Open House", ""), row("Car Seat Check")],
            org,
            admin,
        )

        assert count == 1
        assert errors == [
            {"row": 2, "error": "This event is already on the calendar"},
            {"row": 3, "error": "This event is already on the calendar"},
        ]
        assert sorted(e.title for e in await _events(db_session, org)) == [
            "Car Seat Check",
            "Open House",
            "Open House",
        ]

        for event in await _events(db_session, org):
            event.is_cancelled = event.title == "Car Seat Check"
        await db_session.commit()
        assert await service.import_events_from_csv(
            [row("Car Seat Check")], org, admin
        ) == (1, [])
