"""Business meetings from a historical import.

Pins the rules agreed with the department (2026-12-15):

  * meeting rows are found by a yes/no column or, failing one, by the
    department's meeting schedule (second Monday, 8 to 9 PM by default);
  * only dates within the look-back (24 months unless the officer goes further,
    owner decision 2026-12-31), and only dates at least three
    members logged (adjustable), become meetings;
  * each becomes a past Business Meeting event paired with a draft meeting
    record; the members on its rows are present, and every other current
    member whose stint had begun by that date is listed absent;
  * the meetings wait for a secretary to confirm them before they count toward
    voting attendance (owner decision, 2026-12-28, replacing "at once"), and
    running the step again creates nothing twice.

Dates are built from the day the test runs (pitfall #40): the attendance rule
reads the real clock, so fixed dates would age out of its window.
"""

from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Dict
from zoneinfo import ZoneInfo

import pytest
from dateutil.relativedelta import relativedelta
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import event as sa_event
from sqlalchemy import select, text

from app.api.v1.endpoints.historical_import import (
    commit_meetings,
    get_meeting_preview,
    update_meeting_settings,
)
from app.models.event import Event, EventType
from app.models.historical_import import ImportedRecordKind, ImportedSourceRecord
from app.models.meeting import (
    AttendanceReview,
    Meeting,
    MeetingAttendee,
    MeetingStatus,
    MeetingType,
)
from app.models.user import Organization, User
from app.schemas.historical_import import MeetingPreview, MeetingSettingsUpdate
from app.services import historical_import_engine as engine
from app.services.historical_import_service import (
    HistoricalImportNotFound,
    HistoricalImportNotReady,
    HistoricalImportService,
)
from app.services.historical_import_undo import (
    STEP_MEETINGS,
    HistoricalImportUndoService,
)
from app.services.membership_tier_service import MembershipTierService
from app.utils.edit_window import as_utc
from app.utils.org_timezone import today_in
from tests.clock_support import reread_each_test
from tests.test_historical_import import _add_org, _add_user, _world


def _meeting_day(today: date, months_ago: int) -> date:
    month = today - relativedelta(months=months_ago)
    return engine.nth_weekday(month.year, month.month, 0, 2)


def _clock() -> Dict[str, Any]:
    today = date.today()
    return {
        "TODAY": today,
        "JAN": _meeting_day(today, 5),
        "FEB": _meeting_day(today, 4),
        "MAR": _meeting_day(today, 3),
        "APR": _meeting_day(today, 2),
        "OLD": _meeting_day(today, 30),
    }


TODAY, JAN, FEB, MAR, APR, OLD = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


def _column_csv() -> str:
    def row(vid: str, day: date, flag: str = "1", uid: str = "") -> str:
        return f"{vid},{day.isoformat()},1930,2100,1.5,{flag},{uid or vid + day.isoformat()}"

    return "\n".join(
        [
            "VID,Date,Start,End,Admin,BusinessMeeting,UniqueID",
            row("101", JAN),
            row("102", JAN),
            row("103", JAN),
            # Dan logged admin time that evening, not the meeting.
            row("104", JAN, flag="0"),
            row("101", FEB),
            row("101", FEB, uid="dup"),
            row("102", FEB),
            row("103", FEB),
            # Two members: too few to be a meeting held.
            row("101", MAR),
            row("102", MAR),
            # A member the department does not have is skipped and counted.
            row("101", APR),
            row("102", APR),
            row("104", APR),
            row("999", APR),
            # Older than 24 months.
            row("101", OLD),
            row("102", OLD),
            row("103", OLD),
        ]
    )


async def _set_hire(db, user_id: str, hired: date) -> None:
    await db.execute(
        text("UPDATE users SET hire_date = :d WHERE id = :id"),
        {"d": hired, "id": user_id},
    )


async def _meeting_world(db_session, csv: str = ""):
    org, admin = await _world(db_session)
    cara = await _add_user(db_session, org, "Cara", "Lee", "103")
    dan = await _add_user(db_session, org, "Dan", "Ruiz", "104")
    # Hired between the February and April meetings.
    await _set_hire(db_session, dan, MAR)
    await db_session.commit()
    service = HistoricalImportService(db_session)
    record = await service.create(
        org, admin, "hours.csv", csv or _column_csv(), "FCVFD Hours DB", None
    )
    return service, org, admin, record, cara, dan


async def _user_id(db, org: str, number: str) -> str:
    return (
        await db.execute(
            text(
                "SELECT id FROM users WHERE organization_id = :o "
                "AND membership_number = :n"
            ),
            {"o": org, "n": number},
        )
    ).scalar_one()


async def _meetings(db, org: str):
    result = await db.execute(
        select(Meeting)
        .where(Meeting.organization_id == org)
        .order_by(Meeting.meeting_date)
    )
    return list(result.scalars().all())


async def _attendance(db, meeting_id: str) -> Dict[str, bool]:
    result = await db.execute(
        select(MeetingAttendee.user_id, MeetingAttendee.present).where(
            MeetingAttendee.meeting_id == meeting_id
        )
    )
    return {str(u): bool(p) for u, p in result.all()}


@pytest.mark.integration
class TestMeetingPreview:
    async def test_column_mode_counts_dates_members_and_skips(self, db_session):
        service, org, _, record, _, _ = await _meeting_world(db_session)

        preview = await service.meeting_preview(
            await service.get(org, record.id), today=TODAY
        )

        assert preview["settings"]["mode"] == "column"
        assert preview["settings"]["column"] == "BusinessMeeting"
        assert preview["meeting_dates"] == 4
        assert preview["qualifying_dates"] == 3
        assert (preview["first_date"], preview["last_date"]) == (JAN, APR)
        assert preview["short_dates"] == [{"date": MAR, "members": 2}]
        assert preview["skipped_rows"] == 1
        assert [d["date"] for d in preview["dates"]] == [APR, FEB, JAN]
        attended = {m["name"]: m["attended"] for m in preview["members"]}
        assert attended == {
            "Alice Ng": 3,
            "Bob Diaz": 3,
            "Cara Lee": 2,
            "Dan Ruiz": 1,
        }
        assert preview["can_commit"] is True
        assert preview["meetings_created"] == 0

    async def test_the_minimum_can_be_lowered(self, db_session):
        service, org, _, record, _, _ = await _meeting_world(db_session)

        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True), {"min_members": 2}
        )
        preview = await service.meeting_preview(
            await service.get(org, record.id), today=TODAY
        )

        assert preview["qualifying_dates"] == 4
        assert preview["short_dates"] == []

    async def test_an_import_not_told_otherwise_reads_24_months(self, db_session):
        service, org, _, record, _, _ = await _meeting_world(db_session)

        preview = await service.meeting_preview(
            await service.get(org, record.id), today=TODAY
        )

        assert preview["settings"]["lookback_months"] == 24
        assert OLD not in [d["date"] for d in preview["dates"]]

    @pytest.mark.parametrize("months", [36, 0])
    async def test_going_further_back_brings_in_older_dates(self, db_session, months):
        service, org, _, record, _, _ = await _meeting_world(db_session)

        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True),
            {"lookback_months": months},
        )
        preview = await service.meeting_preview(
            await service.get(org, record.id), today=TODAY
        )

        assert preview["settings"]["lookback_months"] == months
        assert [d["date"] for d in preview["dates"]] == [APR, FEB, JAN, OLD]
        assert preview["first_date"] == OLD

    async def test_the_whole_file_leaves_out_a_mistyped_year(self, db_session):
        rows = ["VID,Date,Start,End,Admin,BusinessMeeting,UniqueID"]
        for day in ("0001-01-01", "0024-03-11", "2009-03-09"):
            rows += [f"{v},{day},1930,2100,1.5,1,{v}{day}" for v in (101, 102, 103)]
        service, org, _, record, _, _ = await _meeting_world(
            db_session, "\n".join(rows)
        )
        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True), {"lookback_months": 0}
        )

        preview = await service.meeting_preview(
            await service.get(org, record.id), today=TODAY
        )

        assert [d["date"] for d in preview["dates"]] == [date(2009, 3, 9)]

    async def test_an_unknown_column_is_refused(self, db_session):
        service, org, _, record, _, _ = await _meeting_world(db_session)

        with pytest.raises(ValueError, match="not a column in the file"):
            await service.update_meeting_settings(
                await service.get(org, record.id, for_update=True), {"column": "Nope"}
            )

    async def test_schedule_mode_reads_the_evening(self, db_session):
        evening = _meeting_day(TODAY, 2)
        csv = "\n".join(
            [
                "VID,Date,Start,End,Shift,Admin,Training,UniqueID",
                f"101,{evening},1930,2115,1.75,,,s1",
                f"102,{evening},2000,2100,1.0,,,s2",
                # No times: counted, because it is administrative time.
                f"103,{evening},,,,1.0,,s3",
                # A day shift that evening's date is not the meeting.
                f"104,{evening},0800,1600,8.0,,,s4",
                # Training with no times says nothing about the evening.
                f"1,{evening},,,,,2.0,s5",
                # The Monday before is not the second Monday.
                f"101,{evening - timedelta(days=7)},2000,2100,,1.0,,s6",
                f"102,{evening - timedelta(days=7)},2000,2100,,1.0,,s7",
                f"103,{evening - timedelta(days=7)},2000,2100,,1.0,,s8",
            ]
        )
        service, org, _, record, _, _ = await _meeting_world(db_session, csv)

        preview = await service.meeting_preview(
            await service.get(org, record.id), today=TODAY
        )

        assert preview["settings"]["mode"] == "schedule"
        assert [(d["date"], d["members"]) for d in preview["dates"]] == [(evening, 3)]
        assert {m["name"] for m in preview["members"]} == {
            "Alice Ng",
            "Bob Diaz",
            "Cara Lee",
        }

    async def test_another_department_cannot_read_it(self, db_session):
        service, _, _, record, _, _ = await _meeting_world(db_session)
        other = await _add_org(db_session, "Other FD")

        with pytest.raises(HistoricalImportNotFound):
            await service.get(other, record.id)
        with pytest.raises(HistoricalImportNotFound):
            await service.commit_meetings(other, record.id, "x", today=TODAY)


@pytest.mark.integration
class TestMeetingCommit:
    async def test_commit_writes_events_meetings_and_attendance(self, db_session):
        service, org, admin, record, cara, dan = await _meeting_world(db_session)
        alice = await _user_id(db_session, org, "101")
        bob = await _user_id(db_session, org, "102")

        counts = await service.commit_meetings(org, record.id, admin, today=TODAY)

        assert counts["meetings_created"] == 3
        meetings = await _meetings(db_session, org)
        assert [m.meeting_date for m in meetings] == [JAN, FEB, APR]
        for meeting in meetings:
            assert meeting.meeting_type == MeetingType.BUSINESS
            assert meeting.status == MeetingStatus.DRAFT
            event = await db_session.get(Event, meeting.event_id)
            assert event is not None
            assert event.organization_id == org
            assert event.event_type == EventType.BUSINESS_MEETING

        jan, feb, apr = meetings
        # Dan was hired after January: not listed, so not charged with it.
        assert await _attendance(db_session, jan.id) == {
            alice: True,
            bob: True,
            cara: True,
            admin: False,
        }
        assert await _attendance(db_session, apr.id) == {
            alice: True,
            bob: True,
            dan: True,
            cara: False,
            admin: False,
        }
        vias = (
            await db_session.execute(
                select(MeetingAttendee.recorded_via).where(
                    MeetingAttendee.meeting_id == feb.id
                )
            )
        ).scalars()
        assert set(vias) == {"historical_import"}

    async def test_a_second_commit_creates_nothing(self, db_session):
        service, org, admin, record, _, _ = await _meeting_world(db_session)
        await service.commit_meetings(org, record.id, admin, today=TODAY)

        counts = await service.commit_meetings(org, record.id, admin, today=TODAY)

        assert counts["meetings_created"] == 0
        assert len(await _meetings(db_session, org)) == 3
        ledger = (
            await db_session.execute(
                select(ImportedSourceRecord.record_kind).where(
                    ImportedSourceRecord.organization_id == org
                )
            )
        ).scalars()
        kinds = list(ledger)
        assert kinds.count(ImportedRecordKind.MEETING.value) == 3
        # The event is reached through its meeting, as a drill's is through
        # its session: an EVENT entry would be the staffing roster's to undo.
        assert kinds.count(ImportedRecordKind.EVENT.value) == 0

    async def test_a_deleted_meeting_is_not_recreated(self, db_session):
        service, org, admin, record, _, _ = await _meeting_world(db_session)
        await service.commit_meetings(org, record.id, admin, today=TODAY)
        first = (await _meetings(db_session, org))[0]
        await db_session.delete(first)
        await db_session.commit()

        counts = await service.commit_meetings(org, record.id, admin, today=TODAY)

        assert counts["meetings_created"] == 0
        assert len(await _meetings(db_session, org)) == 2

    async def test_a_schedule_edit_does_not_recreate_a_deleted_meeting(
        self, db_session
    ):
        evening = _meeting_day(TODAY, 2)
        csv = "\n".join(
            [
                "VID,Date,Start,End,Admin,UniqueID",
                *(f"{vid},{evening},2000,2100,1.0,{vid}" for vid in ("101", "102")),
                f"103,{evening},2000,2100,1.0,103",
            ]
        )
        service, org, admin, record, _, _ = await _meeting_world(db_session, csv)
        await service.commit_meetings(org, record.id, admin, today=TODAY)
        (first,) = await _meetings(db_session, org)
        await db_session.delete(first)
        await db_session.commit()

        # The same rows still overlap a window begun a quarter hour later.
        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True),
            {"start": time(20, 15)},
        )
        preview = await service.meeting_preview(
            await service.get(org, record.id), today=TODAY
        )

        assert [d["date"] for d in preview["dates"]] == [evening]
        assert preview["can_commit"] is False
        assert await _meetings(db_session, org) == []

    @pytest.mark.parametrize(
        ("first", "then"),
        [
            ({"mode": "schedule"}, {"mode": "column", "column": "BusinessMeeting"}),
            ({"mode": "column", "column": "BusinessMeeting"}, {"mode": "schedule"}),
        ],
        ids=["schedule-then-column", "column-then-schedule"],
    )
    async def test_a_mode_switch_does_not_recreate_a_deleted_meeting(
        self, db_session, first, then
    ):
        # Flagged rows begun before the 20:00 window, which they overlap: the
        # two modes find the same members on the same evening.
        evening = _meeting_day(TODAY, 2)
        csv = "\n".join(
            [
                "VID,Date,Start,End,Admin,BusinessMeeting,UniqueID",
                *(
                    f"{vid},{evening},1930,2100,1.5,1,{vid}"
                    for vid in ("101", "102", "103")
                ),
            ]
        )
        service, org, admin, record, _, _ = await _meeting_world(db_session, csv)
        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True), first
        )
        await service.commit_meetings(org, record.id, admin, today=TODAY)
        (made,) = await _meetings(db_session, org)
        await db_session.delete(made)
        await db_session.commit()

        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True), then
        )
        preview = await service.meeting_preview(
            await service.get(org, record.id), today=TODAY
        )

        assert [d["date"] for d in preview["dates"]] == [evening]
        assert preview["can_commit"] is False
        assert await _meetings(db_session, org) == []

    async def test_an_extra_schedule_row_does_not_recreate_a_deleted_meeting(
        self, db_session
    ):
        # Schedule mode also reads Dan's unflagged 19:00 row, so its earliest
        # start is not the 19:30 the column-mode meeting was keyed on.
        evening = _meeting_day(TODAY, 2)
        csv = "\n".join(
            [
                "VID,Date,Start,End,Admin,BusinessMeeting,UniqueID",
                *(
                    f"{vid},{evening},1930,2100,1.5,1,{vid}"
                    for vid in ("101", "102", "103")
                ),
                f"104,{evening},1900,2100,2,0,104",
            ]
        )
        service, org, admin, record, _, _ = await _meeting_world(db_session, csv)
        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True),
            {"mode": "column", "column": "BusinessMeeting"},
        )
        await service.commit_meetings(org, record.id, admin, today=TODAY)
        (made,) = await _meetings(db_session, org)
        await db_session.delete(made)
        await db_session.commit()

        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True), {"mode": "schedule"}
        )
        preview = await service.meeting_preview(
            await service.get(org, record.id), today=TODAY
        )

        assert [(d["date"], d["members"]) for d in preview["dates"]] == [(evening, 4)]
        assert preview["can_commit"] is False

    async def test_an_older_meeting_is_made_and_waits_to_be_confirmed(self, db_session):
        service, org, admin, record, cara, dan = await _meeting_world(db_session)
        await service.commit_meetings(org, record.id, admin, today=TODAY)
        before = {m.id for m in await _meetings(db_session, org)}

        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True), {"lookback_months": 0}
        )
        counts = await service.commit_meetings(org, record.id, admin, today=TODAY)

        assert counts["meetings_created"] == 1
        (older,) = [m for m in await _meetings(db_session, org) if m.id not in before]
        assert older.meeting_date == OLD
        assert older.attendance_review == AttendanceReview.PENDING
        event = await db_session.get(Event, older.event_id)
        assert event.event_type == EventType.BUSINESS_MEETING
        attendance = await _attendance(db_session, older.id)
        assert attendance[cara] is True
        # Dan joined years later, so they are not listed absent.
        assert dan not in attendance

    async def test_nothing_qualifying_is_refused(self, db_session):
        service, org, admin, record, _, _ = await _meeting_world(db_session)
        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True), {"min_members": 50}
        )

        with pytest.raises(HistoricalImportNotReady):
            await service.commit_meetings(org, record.id, admin, today=TODAY)

    async def test_voting_attendance_reads_the_history(self, db_session):
        service, org, admin, record, cara, _ = await _meeting_world(db_session)
        tiers = MembershipTierService(db_session)
        assert await tiers.get_meeting_attendance_pct(cara, org, 24) == 100.0

        await service.commit_meetings(org, record.id, admin, today=TODAY)

        # Two of three, as the rule reports it (one decimal place).
        # Imported, but nobody has compared it with the minutes yet.
        assert await tiers.get_meeting_attendance_pct(cara, org, 24) == 100.0
        assert await tiers.get_meeting_attendance_pct(admin, org, 24) == 100.0

        for meeting in await _meetings(db_session, org):
            assert meeting.attendance_review == AttendanceReview.PENDING
            meeting.attendance_review = AttendanceReview.CONFIRMED
        await db_session.flush()

        assert await tiers.get_meeting_attendance_pct(cara, org, 24) == 66.7
        assert await tiers.get_meeting_attendance_pct(admin, org, 24) == 0.0


@pytest.mark.unit
class TestMeetingSettingsSchema:
    @pytest.mark.parametrize(
        "payload",
        [
            {"week": 7},
            {"weekday": 9},
            {"mode": "monthly"},
            {"start": "21:00", "end": "20:00"},
            {"min_members": 0},
            {"min_members": 51},
            {"lookback_months": 1},
            {"lookback_months": -24},
        ],
    )
    def test_out_of_range_values_are_refused(self, payload):
        with pytest.raises(ValidationError):
            MeetingSettingsUpdate(**payload)

    def test_last_week_and_times_are_accepted(self):
        update = MeetingSettingsUpdate(week=-1, start="19:30", end="21:00")
        assert update.model_dump(exclude_unset=True) == {
            "week": -1,
            "start": engine.time(19, 30),
            "end": engine.time(21),
        }


@pytest.mark.integration
class TestMeetingEndpoints:
    async def test_settings_round_trip_through_the_preview(self, db_session):
        _, org, admin, record, _, _ = await _meeting_world(db_session)
        user = await db_session.get(User, admin)

        view = await update_meeting_settings(
            import_id=record.id,
            payload=MeetingSettingsUpdate(mode="schedule", week=3, weekday=1),
            db=db_session,
            current_user=user,
        )

        assert (view["settings"]["mode"], view["settings"]["week"]) == ("schedule", 3)
        assert view["settings"]["weekday"] == 1
        again = await get_meeting_preview(
            import_id=record.id, offset=0, limit=100, db=db_session, current_user=user
        )
        assert again["settings"]["week"] == 3

    async def test_a_column_not_in_the_file_is_a_bad_request(self, db_session):
        _, org, admin, record, _, _ = await _meeting_world(db_session)
        user = await db_session.get(User, admin)

        with pytest.raises(HTTPException) as refused:
            await update_meeting_settings(
                import_id=record.id,
                payload=MeetingSettingsUpdate(column="Nope"),
                db=db_session,
                current_user=user,
            )

        assert refused.value.status_code == 400

    async def test_commit_reports_its_result(self, db_session):
        _, org, admin, record, _, _ = await _meeting_world(db_session)
        user = await db_session.get(User, admin)

        view = await commit_meetings(
            import_id=record.id, db=db_session, current_user=user
        )

        assert view["result"] is not None
        assert view["result"]["meetings_created"] == 3
        assert "snapshots" not in view["result"]
        assert view["meetings_created"] == 3
        # And the shape is what the response model accepts.
        MeetingPreview.model_validate(view)


@pytest.mark.integration
class TestReviewFixes:
    async def test_a_date_with_a_meeting_on_record_is_left_alone(self, db_session):
        service, org, admin, record, _, _ = await _meeting_world(db_session)
        db_session.add(
            Meeting(
                organization_id=org,
                title="Business Meeting",
                meeting_type=MeetingType.BUSINESS,
                meeting_date=JAN,
                status=MeetingStatus.APPROVED,
                created_by=admin,
            )
        )
        await db_session.commit()

        preview = await service.meeting_preview(
            await service.get(org, record.id), today=TODAY
        )
        counts = await service.commit_meetings(org, record.id, admin, today=TODAY)

        assert preview["already_held_dates"] == [JAN]
        assert MeetingPreview.model_validate(preview).already_held_dates == [JAN]
        assert preview["qualifying_dates"] == 2
        assert counts["meetings_created"] == 2
        assert [m.meeting_date for m in await _meetings(db_session, org)] == [
            JAN,
            FEB,
            APR,
        ]

    async def test_with_nothing_new_it_cannot_commit_and_keeps_its_result(
        self, db_session
    ):
        service, org, admin, record, _, _ = await _meeting_world(db_session)
        await service.commit_meetings(org, record.id, admin, today=TODAY)
        await service.commit_meetings(org, record.id, admin, today=TODAY)

        preview = await service.meeting_preview(
            await service.get(org, record.id), today=TODAY
        )

        assert preview["can_commit"] is False
        assert preview["result"]["meetings_created"] == 3


@pytest.mark.integration
class TestSecondReviewFixes:
    async def test_a_window_ending_before_it_starts_is_refused(self, db_session):
        service, org, _, record, _, _ = await _meeting_world(db_session)
        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True), {"mode": "schedule"}
        )

        # 22:00 against the saved 21:00 end: storing it would quietly keep
        # the 20:00 default instead of the start the screen shows.
        with pytest.raises(ValueError, match="end after it starts"):
            await service.update_meeting_settings(
                await service.get(org, record.id, for_update=True),
                {"start": time(22, 0)},
            )
        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True),
            {"start": time(22, 0), "end": time(23, 0)},
        )

        settings = service.meeting_settings(await service.get(org, record.id))
        assert (settings.start, settings.end) == (time(22, 0), time(23, 0))

    async def test_a_flagged_row_without_hours_is_still_attendance(self, db_session):
        csv = "\n".join(
            [
                "VID,Date,Start,End,Admin,BusinessMeeting,UniqueID",
                f"101,{JAN},1930,2100,1.5,1,a",
                f"102,{JAN},1930,2100,1.5,1,b",
                f"104,{JAN},1930,2100,1.5,1,c",
                # Cara was there; her row carries the flag and no hours.
                f"103,{JAN},1930,2100,,1,d",
            ]
        )
        service, org, admin, record, cara, _ = await _meeting_world(db_session, csv)

        await service.commit_meetings(org, record.id, admin, today=TODAY)

        (meeting,) = await _meetings(db_session, org)
        assert (await _attendance(db_session, meeting.id))[cara] is True

    async def test_a_meeting_past_midnight_ends_the_next_day(self, db_session):
        csv = "\n".join(
            [
                "VID,Date,Start,End,Admin,BusinessMeeting,UniqueID",
                f"101,{JAN},2330,0100,1.5,1,a",
                f"102,{JAN},2330,0100,1.5,1,b",
                f"103,{JAN},2330,0045,1.25,1,c",
            ]
        )
        service, org, admin, record, _, _ = await _meeting_world(db_session, csv)

        await service.commit_meetings(org, record.id, admin, today=TODAY)

        (meeting,) = await _meetings(db_session, org)
        assert (meeting.start_time, meeting.end_time) == (time(23, 30), time(1, 0))
        event = await db_session.get(Event, meeting.event_id)
        assert event is not None
        length = as_utc(event.end_datetime) - as_utc(event.start_datetime)
        assert length == timedelta(hours=1, minutes=30)

    async def test_the_commit_serializes_on_the_department(self, db_session):
        """Two imports from different systems lock different import rows, so
        the department's row is what keeps them from both making a meeting
        on one date; the held-date read must be a locking read to see the
        other's commit (pitfall #27)."""
        service, org, admin, record, _, _ = await _meeting_world(db_session)
        statements: list = []

        def capture(conn, cursor, statement, *args):
            statements.append(" ".join(statement.split()))

        sync_conn = (await db_session.connection()).sync_connection
        sa_event.listen(sync_conn, "before_cursor_execute", capture)
        try:
            await service.commit_meetings(org, record.id, admin, today=TODAY)
        finally:
            sa_event.remove(sync_conn, "before_cursor_execute", capture)

        locked_org = next(
            (
                i
                for i, s in enumerate(statements)
                if s.startswith("SELECT")
                and "FROM organizations" in s
                and "FOR UPDATE" in s
            ),
            None,
        )
        held = next(
            (
                i
                for i, s in enumerate(statements)
                if s.startswith("SELECT") and "FROM meetings" in s
            ),
            None,
        )
        assert locked_org is not None, "the department's row was not locked"
        assert held is not None
        assert locked_org < held
        assert "FOR UPDATE" in statements[held]

    async def test_an_end_only_row_does_not_stretch_the_event(self, db_session):
        csv = "\n".join(
            [
                "VID,Date,Start,End,Admin,BusinessMeeting,UniqueID",
                f"101,{JAN},2000,2100,1,1,a",
                f"102,{JAN},2000,2100,1,1,b",
                # No start to pair it with: it says nothing about the evening.
                f"103,{JAN},,1945,1,1,c",
            ]
        )
        service, org, admin, record, _, _ = await _meeting_world(db_session, csv)

        await service.commit_meetings(org, record.id, admin, today=TODAY)

        (meeting,) = await _meetings(db_session, org)
        assert (meeting.start_time, meeting.end_time) == (time(20, 0), time(21, 0))
        event = await db_session.get(Event, meeting.event_id)
        assert event is not None
        length = as_utc(event.end_datetime) - as_utc(event.start_datetime)
        assert length == timedelta(hours=1)

    async def test_an_event_spanning_into_the_next_day_ends_on_it(self, db_session):
        csv = "\n".join(
            [
                "VID,Date,Start,End,Admin,BusinessMeeting,UniqueID",
                f"101,{JAN},0700,1900,12,1,a",
                # "3200" is 08:00 the next morning, later on the clock than
                # the 07:00 start but a day after it.
                f"102,{JAN},1800,3200,14,1,b",
                f"103,{JAN},2000,2100,1,1,c",
            ]
        )
        service, org, admin, record, _, _ = await _meeting_world(db_session, csv)

        await service.commit_meetings(org, record.id, admin, today=TODAY)

        (meeting,) = await _meetings(db_session, org)
        event = await db_session.get(Event, meeting.event_id)
        assert event is not None
        length = as_utc(event.end_datetime) - as_utc(event.start_datetime)
        assert length == timedelta(hours=25)


@pytest.mark.integration
class TestDepartmentTimezone:
    """A file read in another timezone still dates its meetings the way the
    department does: the meeting record carries the department's wall clock,
    as ``MeetingsService.create_from_event`` gives it."""

    CSV_HEADER = "VID,Date,Start,End,Admin,BusinessMeeting,UniqueID"

    async def _utc_file(self, db_session, rows=None):
        # 00:30 to 02:00 UTC is 19:30 to 21:00 Eastern, the evening before.
        rows = rows or [
            f"{vid},{JAN},0030,0200,1.5,1,{vid}" for vid in ("101", "102", "103")
        ]
        service, org, admin, record, _, self.dan = await _meeting_world(
            db_session, "\n".join([self.CSV_HEADER, *rows])
        )
        organization = await db_session.get(Organization, org)
        assert organization is not None
        organization.timezone = "America/New_York"
        record.timezone = "UTC"
        await db_session.commit()
        return service, org, admin, record

    async def test_the_meeting_reads_the_department_clock(self, db_session):
        service, org, admin, record = await self._utc_file(db_session)

        await service.commit_meetings(org, record.id, admin, today=TODAY)

        # JAN can fall in summer or winter, so the Eastern clock is computed.
        eastern = ZoneInfo("America/New_York")
        starts = datetime.combine(JAN, time(0, 30), timezone.utc).astimezone(eastern)
        ends = datetime.combine(JAN, time(2, 0), timezone.utc).astimezone(eastern)
        (meeting,) = await _meetings(db_session, org)
        assert meeting.meeting_date == JAN - timedelta(days=1) == starts.date()
        assert (meeting.start_time, meeting.end_time) == (
            starts.time(),
            ends.time(),
        )

    async def test_a_meeting_on_the_department_date_is_left_alone(self, db_session):
        service, org, admin, record = await self._utc_file(db_session)
        db_session.add(
            Meeting(
                organization_id=org,
                title="Business Meeting",
                meeting_type=MeetingType.BUSINESS,
                meeting_date=JAN - timedelta(days=1),
                status=MeetingStatus.DRAFT,
                created_by=admin,
            )
        )
        await db_session.commit()

        preview = await service.meeting_preview(record, today=TODAY)
        assert preview["already_held_dates"] == [JAN - timedelta(days=1)]
        with pytest.raises(HistoricalImportNotReady):
            await service.commit_meetings(org, record.id, admin, today=TODAY)
        assert len(await _meetings(db_session, org)) == 1

    async def test_two_file_dates_on_one_department_date_are_one_meeting(
        self, db_session
    ):
        # 23:45 UTC the day before and 00:15 UTC on JAN are the same Eastern
        # evening. Two members logged each side: short apart, held together.
        before = JAN - timedelta(days=1)
        rows = [
            f"101,{before},2345,0100,1.25,1,a",
            f"102,{before},2345,0100,1.25,1,b",
            f"103,{JAN},0015,0130,1.25,1,c",
            f"104,{JAN},0015,0130,1.25,1,d",
        ]
        service, org, admin, record = await self._utc_file(db_session, rows)

        preview = await service.meeting_preview(record, today=TODAY)
        assert preview["qualifying_dates"] == 1
        assert [d["date"] for d in preview["dates"]] == [before]
        await service.commit_meetings(org, record.id, admin, today=TODAY)

        eastern = ZoneInfo("America/New_York")
        starts = datetime.combine(before, time(23, 45), timezone.utc)
        ends = datetime.combine(JAN, time(1, 30), timezone.utc)
        (meeting,) = await _meetings(db_session, org)
        assert meeting.meeting_date == before
        assert (meeting.start_time, meeting.end_time) == (
            starts.astimezone(eastern).time(),
            ends.astimezone(eastern).time(),
        )
        attendance = await _attendance(db_session, meeting.id)
        assert sum(attendance.values()) == 4
        event = await db_session.get(Event, meeting.event_id)
        assert event is not None
        assert (as_utc(event.start_datetime), as_utc(event.end_datetime)) == (
            starts,
            ends,
        )

    async def test_absences_are_read_on_the_department_date(self, db_session):
        service, org, admin, record = await self._utc_file(db_session)
        # Dan joined on JAN: after the meeting, which was the evening before.
        await _set_hire(db_session, self.dan, JAN)
        await db_session.commit()

        await service.commit_meetings(org, record.id, admin, today=TODAY)

        (meeting,) = await _meetings(db_session, org)
        assert self.dan not in await _attendance(db_session, meeting.id)

    async def test_one_file_date_holding_two_evenings_splits_them(self, db_session):
        # JAN's 00:15 UTC row is the Eastern evening before; its 23:45 UTC
        # row is JAN's own. Neither evening had three members.
        before = JAN - timedelta(days=1)
        rows = [
            f"101,{before},2345,0100,1.25,1,a",
            f"102,{JAN},0015,0130,1.25,1,b",
            f"103,{JAN},2345,0100,1.25,1,c",
        ]
        service, org, admin, record = await self._utc_file(db_session, rows)

        preview = await service.meeting_preview(record, today=TODAY)

        assert preview["qualifying_dates"] == 0
        assert sorted((d["date"], d["members"]) for d in preview["short_dates"]) == [
            (before, 2),
            (JAN, 1),
        ]

    async def test_an_untimed_row_joins_the_evening_its_file_date_names(
        self, db_session
    ):
        # Two rows on JAN started at 00:30 UTC, the Eastern evening before;
        # the third logged hours and the flag but no clock.
        rows = [
            f"101,{JAN},0030,0200,1.5,1,a",
            f"102,{JAN},0030,0200,1.5,1,b",
            f"103,{JAN},,,1.5,1,c",
        ]
        service, org, admin, record = await self._utc_file(db_session, rows)

        await service.commit_meetings(org, record.id, admin, today=TODAY)

        (meeting,) = await _meetings(db_session, org)
        assert meeting.meeting_date == JAN - timedelta(days=1)
        assert sum((await _attendance(db_session, meeting.id)).values()) == 3

    async def test_an_untimed_row_is_matched_by_the_date_the_file_wrote(
        self, db_session
    ):
        # Under one file date: two rows at 00:30 UTC, the Eastern evening
        # before, and two written "2500", 20:00 Eastern that evening. The row
        # with no clock has two evenings to choose from, so the schedule's
        # window on its date decides; a start rolled past 24:00 does not move
        # its row's peers to the next file date.
        rows = [
            f"101,{JAN},0030,0130,1,1,a",
            f"102,{JAN},0030,0130,1,1,b",
            f"103,{JAN},2500,2600,1,1,c",
            f"104,{JAN},2500,2600,1,1,d",
            f"101,{JAN},,,1,1,e",
        ]
        service, _, _, record = await self._utc_file(db_session, rows)

        preview = await service.meeting_preview(record, today=TODAY)

        assert [(d["date"], d["members"]) for d in preview["dates"]] == [(JAN, 3)]

    async def test_the_look_back_allows_the_widest_timezone_gap(self, db_session):
        # 23:30 in UTC-12 is 01:30 two dates later in UTC+14: a file date
        # two days before the window opens is the window's first day.
        first = TODAY - relativedelta(months=engine.DEFAULT_MEETING_LOOKBACK_MONTHS)
        written = first - timedelta(days=2)
        rows = [
            f"{vid},{written},2330,2359,0.5,1,{vid}" for vid in ("101", "102", "103")
        ]
        service, org, _, record = await self._utc_file(db_session, rows)
        organization = await db_session.get(Organization, org)
        assert organization is not None
        organization.timezone = "Pacific/Kiritimati"
        record.timezone = "Etc/GMT+12"
        await db_session.commit()

        preview = await service.meeting_preview(record, today=TODAY)

        assert [(d["date"], d["members"]) for d in preview["dates"]] == [(first, 3)]

    async def test_today_is_the_department_date(self, db_session):
        # 26 hours apart, so the two calendars never share a date.
        service, org, _, record = await self._utc_file(db_session)
        organization = await db_session.get(Organization, org)
        assert organization is not None
        organization.timezone = "Pacific/Kiritimati"
        record.timezone = "Etc/GMT+12"
        await db_session.commit()

        today = await service._meeting_today(record, None)

        assert today == today_in(ZoneInfo("Pacific/Kiritimati"))
        assert await service._meeting_today(record, TODAY) == TODAY

    async def test_a_schedule_meeting_does_not_hide_the_other_evening(self, db_session):
        # One UTC date, two Eastern evenings: 00:30 UTC is the evening
        # before, 20:00 UTC (the schedule's window) is that afternoon. The
        # schedule makes the second; the flag column then finds the first
        # too, and it is not the meeting the schedule made.
        rows = [
            f"101,{JAN},0030,0200,1.5,1,a",
            f"102,{JAN},0030,0200,1.5,1,b",
            f"103,{JAN},2000,2100,1,1,c",
            f"104,{JAN},2000,2100,1,1,d",
        ]
        service, org, admin, record = await self._utc_file(db_session, rows)
        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True),
            {"mode": "schedule", "min_members": 2},
        )
        await service.commit_meetings(org, record.id, admin, today=TODAY)
        assert [m.meeting_date for m in await _meetings(db_session, org)] == [JAN]

        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True),
            {"mode": "column", "column": "BusinessMeeting"},
        )
        counts = await service.commit_meetings(org, record.id, admin, today=TODAY)

        assert counts["meetings_created"] == 1
        assert [m.meeting_date for m in await _meetings(db_session, org)] == [
            JAN - timedelta(days=1),
            JAN,
        ]

    async def test_a_long_shift_does_not_tie_two_evenings_together(self, db_session):
        # Shifts from 00:30 to 21:00 UTC: column mode dates them by their
        # start, the Eastern evening before; the schedule reads them at its
        # 20:00 UTC window, that afternoon. Those are two meetings, and the
        # first one made does not stand for the second.
        rows = [f"{vid},{JAN},0030,2100,20.5,1,{vid}" for vid in ("101", "102", "103")]
        service, org, admin, record = await self._utc_file(db_session, rows)
        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True),
            {"mode": "column", "column": "BusinessMeeting"},
        )
        await service.commit_meetings(org, record.id, admin, today=TODAY)

        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True), {"mode": "schedule"}
        )
        counts = await service.commit_meetings(org, record.id, admin, today=TODAY)

        assert counts["meetings_created"] == 1
        assert [m.meeting_date for m in await _meetings(db_session, org)] == [
            JAN - timedelta(days=1),
            JAN,
        ]

    async def test_a_window_across_midnight_keeps_its_rows_starts(self, db_session):
        # A window from 23:30 Eastern on the evening before JAN, and rows
        # begun inside it after Eastern midnight: column mode dates them JAN,
        # the schedule dates the window the day before. One meeting.
        eastern = ZoneInfo("America/New_York")
        opens = datetime.combine(
            JAN - timedelta(days=1), time(23, 30), eastern
        ).astimezone(timezone.utc)
        assert opens.date() == JAN
        begun = opens + timedelta(minutes=35)
        rows = [
            f"{vid},{JAN},{begun:%H%M},{opens + timedelta(hours=1):%H%M},0.5,1,{vid}"
            for vid in ("101", "102", "103")
        ]
        service, org, admin, record = await self._utc_file(db_session, rows)
        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True),
            {"mode": "column", "column": "BusinessMeeting"},
        )
        await service.commit_meetings(org, record.id, admin, today=TODAY)
        assert [m.meeting_date for m in await _meetings(db_session, org)] == [JAN]

        await service.update_meeting_settings(
            await service.get(org, record.id, for_update=True),
            {
                "mode": "schedule",
                "start": opens.time(),
                "end": (opens + timedelta(hours=1)).time(),
            },
        )
        preview = await service.meeting_preview(record, today=TODAY)

        assert preview["can_commit"] is False

    async def test_a_new_department_timezone_does_not_make_the_meeting_twice(
        self, db_session
    ):
        # 05:30 UTC is JAN in New York and the evening before in Honolulu.
        rows = [f"{vid},{JAN},0530,0630,1,1,{vid}" for vid in ("101", "102", "103")]
        service, org, admin, record = await self._utc_file(db_session, rows)
        await service.commit_meetings(org, record.id, admin, today=TODAY)
        organization = await db_session.get(Organization, org)
        assert organization is not None
        organization.timezone = "Pacific/Honolulu"
        await db_session.commit()

        preview = await service.meeting_preview(record, today=TODAY)

        assert preview["can_commit"] is False
        assert len(await _meetings(db_session, org)) == 1

    async def test_the_look_back_is_read_on_the_department_date(self, db_session):
        # On the file's first day in the window, 00:30 UTC is the Eastern
        # evening before it, which is outside the 24 months.
        first = TODAY - relativedelta(months=engine.DEFAULT_MEETING_LOOKBACK_MONTHS)
        rows = [f"{vid},{first},0030,0200,1.5,1,{vid}" for vid in ("101", "102", "103")]
        service, org, admin, record = await self._utc_file(db_session, rows)

        preview = await service.meeting_preview(record, today=TODAY)

        assert (preview["qualifying_dates"], preview["short_dates"]) == (0, [])


@pytest.mark.integration
async def test_undo_judges_each_meeting_under_its_lock(db_session):
    """A confirmation saved while the undo is planned must be seen by it, or
    the undo deletes the roll a secretary has just confirmed (pitfall #27).
    The preview decides nothing and takes no lock."""
    service, org, admin, record, _, _ = await _meeting_world(db_session)
    await service.commit_meetings(org, record.id, admin, today=TODAY)
    record = await service.get(org, record.id, for_update=True)
    undo = HistoricalImportUndoService(db_session)
    reads: list[str] = []

    def capture(conn, cursor, statement, *args):
        flat = " ".join(statement.split())
        if flat.startswith("SELECT") and "FROM meetings" in flat:
            reads.append(flat)

    sync_conn = (await db_session.connection()).sync_connection
    sa_event.listen(sync_conn, "before_cursor_execute", capture)
    try:
        await undo.plan(record, STEP_MEETINGS)
        assert "FOR UPDATE" not in reads[0]
        reads.clear()
        await undo.undo(record, STEP_MEETINGS, admin)
    finally:
        sa_event.remove(sync_conn, "before_cursor_execute", capture)

    assert "FOR UPDATE" in reads[0]
    assert await _meetings(db_session, org) == []
