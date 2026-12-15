"""Business meetings from a historical import.

Pins the rules agreed with the department (2026-12-15):

  * meeting rows are found by a yes/no column or, failing one, by the
    department's meeting schedule (second Monday, 8 to 9 PM by default);
  * only dates within the last 24 months, and only dates at least three
    members logged (adjustable), become meetings;
  * each becomes a past Business Meeting event paired with a draft meeting
    record; the members on its rows are present, and every other current
    member whose stint had begun by that date is listed absent;
  * the meetings count toward voting attendance at once, and running the step
    again creates nothing twice.

Dates are built from the day the test runs (pitfall #40): the attendance rule
reads the real clock, so fixed dates would age out of its window.
"""

from datetime import date, timedelta
from typing import Any, Dict

import pytest
from dateutil.relativedelta import relativedelta
from sqlalchemy import select, text

from app.models.event import Event, EventType
from app.models.historical_import import ImportedRecordKind, ImportedSourceRecord
from app.models.meeting import Meeting, MeetingAttendee, MeetingStatus, MeetingType
from app.services import historical_import_engine as engine
from app.services.historical_import_service import (
    HistoricalImportNotFound,
    HistoricalImportNotReady,
    HistoricalImportService,
)
from app.services.membership_tier_service import MembershipTierService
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
        assert await tiers.get_meeting_attendance_pct(cara, org, 24) == 66.7
        assert await tiers.get_meeting_attendance_pct(admin, org, 24) == 0.0
