"""Deciders are warned before a waiver request closes undecided.

Owner decision, 2026-12-15: the people a new request is sent to get a
friendly list two days before a pending request's last open day, and another
on the day itself, one email and one in-app notice per decider, from 08:00 on
the department's clock. A request waiting on the member to confirm a moved
session is left out, as is one made inside the window it would be listed in.
A second run, or a later one the same day, lists nothing again (pitfall #36).
"""

from datetime import date, time, timedelta
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select

from app.models.attendance_waiver import (
    AttendanceWaiverClosingReminder,
    AttendanceWaiverRequest,
    AttendanceWaiverStatus,
)
from app.models.notification import NotificationLog
from app.services import attendance_waiver_service as engine
from app.services.attendance_waiver_closing_reminders import (
    CLOSING_REMINDER_CATEGORY,
    STAGE_TODAY,
    STAGE_TWO_DAYS,
    AttendanceWaiverClosingReminders,
    _Listing,
    closing_day,
    closing_notice,
    stage_for,
    warning_day,
)
from app.services.attendance_waiver_email_service import SERIES_LISTING_MAX_CHARS
from app.services.attendance_waiver_service import AttendanceWaiverService
from tests.waiver_request_support import (
    assign,
    load,
    make_member,
    make_org,
    make_position,
    make_requirement,
    make_session,
    set_policy,
    utc,
)

NEW_YORK = ZoneInfo("America/New_York")
SUBMITTED = utc(2026, 11, 13, 15)
# 18:00 on 20 November in New York; its request closes at the end of the
# 27th (EST, UTC-5), so the 27th is its last open day.
DRILL = utc(2026, 11, 20, 23)
CLOSES = utc(2026, 11, 28, 5)
LAST_DAY = date(2026, 11, 27)
# 08:00 in New York on the 25th, two days before the last day, and on it.
TWO_DAYS_BEFORE = utc(2026, 11, 25, 13)
ON_THE_DAY = utc(2026, 11, 27, 13)


@pytest.mark.unit
class TestWhichWarning:
    def test_the_last_open_day_is_the_day_the_request_closes_at_the_end_of(self):
        assert closing_day(CLOSES, NEW_YORK) == LAST_DAY

    def test_the_morning_cutoff_is_read_on_the_local_clock(self):
        # Daylight saving ends at 02:00 on 1 November 2026 in New York. A
        # request closing at 08:30 EST that morning closes before the first
        # list could reach anyone, so its last warning is due on the 31st.
        # Subtracting nine hours from the UTC instant lands at 00:30 EDT on
        # the 1st and got this wrong.
        assert warning_day(utc(2026, 11, 1, 13, 30), NEW_YORK) == date(2026, 10, 31)
        # Midnight and an afternoon close keep their own day.
        assert warning_day(CLOSES, NEW_YORK) == LAST_DAY
        assert warning_day(utc(2026, 11, 29, 21), NEW_YORK) == date(2026, 11, 29)

    def test_on_the_last_day(self):
        assert stage_for(LAST_DAY, LAST_DAY, date(2026, 11, 13)) == STAGE_TODAY

    def test_two_days_before_and_the_day_after_that(self):
        for today in (date(2026, 11, 25), date(2026, 11, 26)):
            assert stage_for(today, LAST_DAY, date(2026, 11, 13)) == STAGE_TWO_DAYS

    def test_nothing_earlier(self):
        assert stage_for(date(2026, 11, 24), LAST_DAY, date(2026, 11, 13)) is None

    def test_nothing_for_a_request_made_inside_the_window(self):
        # Its deciders were just sent the request itself.
        assert stage_for(date(2026, 11, 26), LAST_DAY, date(2026, 11, 25)) is None
        assert stage_for(LAST_DAY, LAST_DAY, LAST_DAY) is None
        # Made before the closing day, it is still warned about on that day.
        assert stage_for(LAST_DAY, LAST_DAY, date(2026, 11, 26)) == STAGE_TODAY


@pytest.mark.unit
class TestTheWording:
    def _request(self, user_id, title, day):
        return SimpleNamespace(
            user_id=user_id,
            event_title_snapshot=title,
            session_date=day,
            reason="Knee surgery",
            category="Medical",
        )

    def test_one_request_closing_today(self):
        listing = _Listing(decider=SimpleNamespace())
        listing.today[None].append(
            self._request("m1", "Company Drill", date(2026, 11, 20))
        )

        subject, sentences = closing_notice(listing, {"m1": "Sam Member"})

        assert subject == "A waiver request closes today"
        assert sentences == [
            "A friendly reminder: this request to be excused is still waiting "
            "for a decision.",
            'Closing at the end of today: Sam Member, "Company Drill" on '
            "November 20, 2026.",
            "A request nobody decides by then closes, and its session counts "
            "as missed. Each is approved or denied on its own in the Logbook.",
        ]

    def test_several_on_different_days_and_never_the_reason(self):
        listing = _Listing(decider=SimpleNamespace())
        listing.today[None].append(
            self._request("m1", "Company Drill", date(2026, 11, 20))
        )
        listing.later[(date(2026, 11, 29), None)].append(
            self._request("m2", "Pump Drill", date(2026, 11, 22))
        )

        subject, sentences = closing_notice(
            listing, {"m1": "Sam Member", "m2": "Alex Member"}
        )

        assert subject == "Waiver requests close soon"
        assert sentences[2] == (
            "Closing at the end of Sunday, November 29, 2026: Alex Member, "
            '"Pump Drill" on November 22, 2026.'
        )
        text = " ".join(sentences)
        assert "Knee" not in text
        assert "Medical" not in text

    def test_a_request_that_closes_before_midnight_says_when(self):
        # A session running over several days closes seven days after it
        # ends, at that hour, not at the end of the day: "the end of" would
        # send a decider to it after it had closed.
        listing = _Listing(decider=SimpleNamespace())
        listing.today[time(17, 0)].append(
            self._request("m1", "Company Drill", date(2026, 11, 20))
        )
        listing.later[(date(2026, 11, 29), time(9, 30))].append(
            self._request("m2", "Pump Drill", date(2026, 11, 22))
        )

        _, sentences = closing_notice(
            listing, {"m1": "Sam Member", "m2": "Alex Member"}
        )

        assert sentences[1] == (
            'Closing at 5:00 PM today: Sam Member, "Company Drill" on '
            "November 20, 2026."
        )
        assert sentences[2] == (
            "Closing at 9:30 AM on Sunday, November 29, 2026: Alex Member, "
            '"Pump Drill" on November 22, 2026.'
        )

    def test_a_long_list_is_cut_short_and_counts_the_rest(self):
        # The in-app row is a TEXT column: a list longer than it failed the
        # commit, lost every decider's notice and left the claims behind.
        listing = _Listing(decider=SimpleNamespace())
        for n in range(250):
            listing.later[(date(2026, 11, 29), None)].append(
                self._request(f"m{n}", "T" * 255, date(2026, 11, 22))
            )

        _, sentences = closing_notice(listing, {})

        text = " ".join(sentences)
        assert len(text.encode()) < 65_535
        assert len(text) <= SERIES_LISTING_MAX_CHARS + 600
        shown = text.count('"' + "T" * 255 + '"')
        assert 0 < shown < 250
        assert f"And {250 - shown} more, listed in the Logbook." in text


@pytest.mark.unit
class TestTheScheduledTask:
    def test_it_is_registered_and_runs_hourly(self):
        from app.services import scheduled_tasks

        name = "attendance_waiver_closing_reminders"
        assert name in scheduled_tasks.SCHEDULE
        assert (
            scheduled_tasks.TASK_RUNNERS[name]
            is scheduled_tasks.run_attendance_waiver_closing_reminders
        )
        assert scheduled_tasks.TASK_INTERVALS_SECONDS[name] == 3600


@pytest.fixture
def clock(monkeypatch):
    """Requests are made at ``SUBMITTED`` unless a test moves the clock."""
    state = {"now": SUBMITTED}
    monkeypatch.setattr(engine, "_now", lambda: state["now"])
    return state


@pytest.fixture
def outbox(monkeypatch):
    sent = []

    class FakeEmailService:
        def __init__(self, organization=None):
            self.organization = organization

        async def send_email(self, **kwargs):
            sent.append(SimpleNamespace(**kwargs))
            return True

    import app.services.email_service as email_service

    monkeypatch.setattr(email_service, "EmailService", FakeEmailService)
    return sent


@pytest.fixture
async def dept(db_session, clock):
    org_id = await make_org(db_session)
    officer_pos = await make_position(db_session, org_id, "Training Officer")
    member = await make_member(db_session, org_id, "Sam")
    other = await make_member(db_session, org_id, "Alex")
    officer = await make_member(db_session, org_id, "Tina")
    await assign(db_session, officer, officer_pos)
    await set_policy(
        db_session,
        org_id,
        approver_position_ids=[officer_pos],
        deadline="7d_after_end",
    )
    requirement = await make_requirement(db_session, org_id)
    drill = await make_session(db_session, org_id, DRILL, link=[requirement])
    await db_session.flush()
    return SimpleNamespace(
        org=org_id,
        member=await load(db_session, member),
        other=await load(db_session, other),
        officer=await load(db_session, officer),
        drill=drill,
        requirement=requirement,
    )


async def _submit(db, dept, who=None):
    return await AttendanceWaiverService(db).submit(
        dept.org, who or dept.member, dept.drill, None, "Knee surgery"
    )


async def _sweep(db, dept, now):
    return await AttendanceWaiverClosingReminders(db).sweep(
        now=now, organization_ids=[dept.org]
    )


async def _warnings(db, dept):
    return list(
        (
            await db.execute(
                select(NotificationLog)
                .where(
                    NotificationLog.organization_id == dept.org,
                    NotificationLog.recipient_id == str(dept.officer.id),
                    NotificationLog.category == CLOSING_REMINDER_CATEGORY,
                )
                .order_by(NotificationLog.created_at)
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )


def _to_officer(outbox, dept):
    return [m for m in outbox if m.to_emails == [dept.officer.email]]


@pytest.mark.integration
class TestTheSweep:
    async def test_two_days_before_the_decider_gets_one_list(
        self, db_session, dept, outbox
    ):
        await _submit(db_session, dept)
        outbox.clear()

        result = await _sweep(db_session, dept, TWO_DAYS_BEFORE)

        assert result["requests_listed"] == 1
        assert result["deciders_warned"] == 1
        (notice,) = await _warnings(db_session, dept)
        assert notice.subject == "A waiver request closes soon"
        assert (
            'Closing at the end of Friday, November 27, 2026: Sam Member, "Company '
            'Drill" on November 20, 2026.'
        ) in notice.message
        assert notice.action_url == "/attendance-waivers"
        (email,) = _to_officer(outbox, dept)
        assert email.subject == "A waiver request closes soon"
        assert "Friday, November 27, 2026" in email.text_body
        assert "Knee surgery" not in email.text_body

    async def test_nothing_before_eight_in_the_morning(self, db_session, dept, outbox):
        await _submit(db_session, dept)
        outbox.clear()

        result = await _sweep(db_session, dept, TWO_DAYS_BEFORE - timedelta(minutes=1))

        assert result["requests_listed"] == 0
        assert await _warnings(db_session, dept) == []
        assert _to_officer(outbox, dept) == []

    async def test_a_second_run_and_the_next_day_list_nothing_again(
        self, db_session, dept, outbox
    ):
        await _submit(db_session, dept)
        await _sweep(db_session, dept, TWO_DAYS_BEFORE)
        outbox.clear()

        again = await _sweep(db_session, dept, TWO_DAYS_BEFORE + timedelta(hours=1))
        next_day = await _sweep(db_session, dept, TWO_DAYS_BEFORE + timedelta(days=1))

        assert again["requests_listed"] == next_day["requests_listed"] == 0
        assert len(await _warnings(db_session, dept)) == 1
        assert _to_officer(outbox, dept) == []
        claims = (
            (await db_session.execute(select(AttendanceWaiverClosingReminder)))
            .scalars()
            .all()
        )
        assert [(c.stage, c.sent_at is not None) for c in claims] == [
            (STAGE_TWO_DAYS, True)
        ]

    async def test_on_the_last_day_the_decider_is_warned_again(
        self, db_session, dept, outbox
    ):
        await _submit(db_session, dept)
        await _sweep(db_session, dept, TWO_DAYS_BEFORE)
        outbox.clear()

        result = await _sweep(db_session, dept, ON_THE_DAY)

        assert result["requests_listed"] == 1
        # Both rows can carry the same created_at second, so pick by subject.
        (today,) = [
            n
            for n in await _warnings(db_session, dept)
            if n.subject == "A waiver request closes today"
        ]
        assert 'Closing at the end of today: Sam Member, "Company Drill"' in (
            today.message
        )
        assert len(_to_officer(outbox, dept)) == 1

    async def test_requests_closing_together_share_one_list(
        self, db_session, dept, outbox
    ):
        await _submit(db_session, dept)
        await _submit(db_session, dept, dept.other)
        outbox.clear()

        result = await _sweep(db_session, dept, ON_THE_DAY)

        assert result["requests_listed"] == 2
        assert result["deciders_warned"] == 1
        (notice,) = await _warnings(db_session, dept)
        assert notice.subject == "Waiver requests close today"
        assert "Alex Member" in notice.message
        assert "Sam Member" in notice.message
        assert len(_to_officer(outbox, dept)) == 1

    async def test_a_decided_request_is_not_listed(self, db_session, dept, outbox):
        request = await _submit(db_session, dept)
        await AttendanceWaiverService(db_session).approve(
            dept.org, dept.officer, request.id
        )

        result = await _sweep(db_session, dept, TWO_DAYS_BEFORE)

        assert result["requests_listed"] == 0
        assert await _warnings(db_session, dept) == []

    async def test_a_request_waiting_on_the_member_is_not_listed(
        self, db_session, dept, outbox
    ):
        # Nobody can decide it until the member confirms the moved session.
        request = await _submit(db_session, dept)
        request.reconfirm_requested_at = SUBMITTED
        await db_session.commit()

        result = await _sweep(db_session, dept, ON_THE_DAY)

        assert result["requests_listed"] == 0
        assert await _warnings(db_session, dept) == []

    async def test_a_request_made_inside_the_window_waits_for_the_last_day(
        self, db_session, dept, outbox, clock
    ):
        clock["now"] = utc(2026, 11, 25, 20)
        request = await _submit(db_session, dept)
        assert request.status == AttendanceWaiverStatus.PENDING

        early = await _sweep(db_session, dept, utc(2026, 11, 26, 13))
        late = await _sweep(db_session, dept, ON_THE_DAY)

        assert early["requests_listed"] == 0
        assert late["requests_listed"] == 1

    async def test_a_moved_session_is_warned_about_for_its_new_closing_day(
        self, db_session, dept, outbox
    ):
        request = await _submit(db_session, dept)
        await _sweep(db_session, dept, TWO_DAYS_BEFORE)
        # The session moved a week later and the member confirmed it: the
        # request now closes a week later, and its deciders are owed both
        # warnings again for that day.
        stored = await db_session.get(AttendanceWaiverRequest, str(request.id))
        stored.session_date = stored.session_date + timedelta(days=7)
        await db_session.commit()
        outbox.clear()

        result = await _sweep(db_session, dept, TWO_DAYS_BEFORE + timedelta(days=7))

        assert result["requests_listed"] == 1
        (email,) = _to_officer(outbox, dept)
        assert "Friday, December 4, 2026" in email.text_body

    async def test_a_session_over_several_days_closes_at_its_hour(
        self, db_session, dept, outbox
    ):
        # Ends 16:00 on the 22nd in New York; seven days later, at 16:00 on
        # the 29th, is later than the end of the 27th, so that is when its
        # request closes.
        long_one = await make_session(
            db_session, dept.org, DRILL, hours=46, link=[dept.requirement]
        )
        await db_session.flush()
        await AttendanceWaiverService(db_session).submit(
            dept.org, dept.member, long_one, None, "Knee surgery"
        )
        outbox.clear()

        await _sweep(db_session, dept, ON_THE_DAY)

        (notice,) = await _warnings(db_session, dept)
        assert (
            "Closing at 4:00 PM on Sunday, November 29, 2026: Sam Member"
            in notice.message
        )

    async def test_a_request_closing_before_the_morning_list_is_warned_the_day_before(
        self, db_session, dept, outbox
    ):
        # An overnight session ending 06:00 on the 21st in New York closes at
        # 06:00 on the 28th, before any list could go out that day, so both
        # warnings move a day earlier.
        overnight = await make_session(
            db_session, dept.org, DRILL, hours=12, link=[dept.requirement]
        )
        await db_session.flush()
        await AttendanceWaiverService(db_session).submit(
            dept.org, dept.member, overnight, None, "Knee surgery"
        )

        two_days = await _sweep(db_session, dept, TWO_DAYS_BEFORE)
        last = await _sweep(db_session, dept, ON_THE_DAY)

        assert two_days["requests_listed"] == 1
        assert last["requests_listed"] == 1
        stages = (
            (
                await db_session.execute(
                    select(AttendanceWaiverClosingReminder.stage).where(
                        AttendanceWaiverClosingReminder.organization_id == dept.org
                    )
                )
            )
            .scalars()
            .all()
        )
        assert sorted(stages) == [STAGE_TODAY, STAGE_TWO_DAYS]
        final = [
            n
            for n in await _warnings(db_session, dept)
            if "6:00 AM on Saturday, November 28, 2026" in n.message
        ]
        assert len(final) == 2

    async def test_nothing_once_the_request_has_closed(self, db_session, dept, outbox):
        await _submit(db_session, dept)

        result = await _sweep(db_session, dept, CLOSES)

        assert result["requests_listed"] == 0
