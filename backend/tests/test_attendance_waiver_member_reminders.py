"""Members are reminded of requests waiting on them, and a request's last
day is escalated to the department's officers.

Owner decisions of 2026-12-15, on the closing-reminder sweep of #5283:

* A member whose pending request waits on them (an officer's open question,
  or a moved session to confirm) gets the deciders' schedule: a reminder two
  days before the request's last open day and another on the day, in-app and
  by email, from 08:00 on the department's clock. One notice per member per
  workflow, listing their requests. A question asked inside the window is not
  repeated two days before; the member was just sent it.
* On a request's last day, while nobody has decided it, the Chief is told
  (training), or the Chief and the President (business meetings). Not when
  the request is the Chief's or the President's own, and never twice to an
  officer the request already reaches as a decider.

A second run sends nothing again (pitfall #36).
"""

from datetime import date, timedelta
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select, update

from app.models.attendance_waiver import AttendanceWaiverClosingReminder
from app.models.event import Event
from app.models.notification import NotificationLog
from app.services import attendance_waiver_service as engine
from app.services import scheduled_tasks
from app.services.attendance_waiver_closing_reminders import (
    CLOSING_REMINDER_CATEGORY,
    ESCALATION_CATEGORY,
    MEMBER_REMINDER_CATEGORY,
    STAGE_ESCALATION,
    STAGE_MEMBER_TODAY,
    STAGE_MEMBER_TWO_DAYS,
    AttendanceWaiverClosingReminders,
    _Listing,
    escalation_notice,
    member_notice,
)
from app.services.attendance_waiver_service import (
    MEETING_WORKFLOW,
    AttendanceWaiverService,
)
from tests.waiver_request_support import (
    assign,
    load,
    make_meeting_event,
    make_member,
    make_org,
    make_position,
    make_requirement,
    make_session,
    own_session_factory,
    set_meeting_policy,
    set_policy,
    utc,
)

NEW_YORK = ZoneInfo("America/New_York")
SUBMITTED = utc(2026, 11, 13, 15)
ASKED = utc(2026, 11, 14, 15)
# 18:00 on 20 November in New York; the request's last open day is the 27th.
DRILL = utc(2026, 11, 20, 23)
LAST_DAY = date(2026, 11, 27)
TWO_DAYS_BEFORE = utc(2026, 11, 25, 13)
ON_THE_DAY = utc(2026, 11, 27, 13)


def _req(user_id, title, day, *, question=False, moved=False):
    return SimpleNamespace(
        user_id=user_id,
        event_title_snapshot=title,
        session_date=day,
        info_requested_at=ASKED if question else None,
        reconfirm_requested_at=ASKED if moved else None,
        reason="Knee surgery",
        category="Medical",
    )


@pytest.mark.unit
class TestTheMemberWording:
    def test_a_question_closing_today(self):
        subject, sentences = member_notice(
            [
                (
                    _req("m1", "Company Drill", date(2026, 11, 20), question=True),
                    None,
                    None,
                )
            ],
            "session",
        )

        assert subject == "Your waiver request closes today"
        assert sentences == [
            "A friendly reminder: your request to be excused is waiting on you.",
            '"Company Drill" on November 20, 2026: an officer asked you a '
            "question. Answer it by the end of today.",
            "A request still waiting then closes, and its session counts as " "missed.",
        ]

    def test_a_moved_session_and_a_question_on_later_days(self):
        subject, sentences = member_notice(
            [
                (
                    _req("m1", "Company Drill", date(2026, 11, 20), moved=True),
                    date(2026, 11, 27),
                    None,
                ),
                (
                    _req("m1", "Pump Drill", date(2026, 11, 22), question=True),
                    date(2026, 11, 29),
                    None,
                ),
            ],
            "meeting",
        )

        assert subject == "Your waiver requests close soon"
        assert sentences[0] == (
            "A friendly reminder: your requests to be excused are waiting on you."
        )
        assert sentences[1] == (
            '"Company Drill" on November 20, 2026 moved: confirm you still need '
            "to be excused, or withdraw the request, by the end of Friday, "
            "November 27, 2026."
        )
        assert sentences[2].startswith('"Pump Drill" on November 22, 2026: an officer')
        assert sentences[3].endswith("its meeting counts as missed.")
        assert "Knee surgery" not in " ".join(sentences)
        assert "Medical" not in " ".join(sentences)


@pytest.mark.unit
class TestTheEscalationWording:
    def test_it_says_who_is_told_and_why(self):
        listing = _Listing(decider=SimpleNamespace())
        listing.today[None].append(_req("m1", "Company Drill", date(2026, 11, 20)))

        subject, sentences = escalation_notice(listing, {"m1": "Sam Member"}, "Chief")

        assert subject == "A waiver request closes today undecided"
        assert sentences[0] == (
            "Nobody has decided this request to be excused, and it closes soon. "
            "You are told as Chief, who may decide it."
        )
        assert 'Closing at the end of today: Sam Member, "Company Drill"' in (
            sentences[1]
        )

    def test_several_for_the_chief_or_president(self):
        listing = _Listing(decider=SimpleNamespace())
        listing.today[None].append(_req("m1", "Business Meeting", date(2026, 11, 20)))
        listing.today[None].append(_req("m2", "Business Meeting", date(2026, 11, 20)))

        subject, sentences = escalation_notice(
            listing, {"m1": "Sam", "m2": "Alex"}, "Chief or President"
        )

        assert subject == "Waiver requests close today undecided"
        assert sentences[0] == (
            "Nobody has decided these requests to be excused, and they close "
            "soon. You are told as Chief or President, who may decide them."
        )


@pytest.fixture
def _escalation_session(db_session, monkeypatch):
    """Filing escalates in a session of its own; here, one on the test's
    connection, so it sees the rows the test wrote."""
    monkeypatch.setattr(
        engine, "async_session_factory", own_session_factory(db_session)
    )


@pytest.fixture
def clock(monkeypatch):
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
async def dept(db_session, clock, _escalation_session):
    """A training officer as the chosen approver, a Chief, a President, two
    members; one drill and one business meeting on the same evening, the
    Secretary deciding meeting requests."""
    org_id = await make_org(db_session)
    officer_pos = await make_position(db_session, org_id, "Training Officer")
    chief_pos = await make_position(db_session, org_id, "Chief", slug="fire_chief")
    president_pos = await make_position(
        db_session, org_id, "President", slug="president"
    )
    secretary_pos = await make_position(db_session, org_id, "Secretary")
    ids = {
        name: await make_member(db_session, org_id, name.title())
        for name in ("sam", "alex", "tina", "chief", "pres", "sec")
    }
    await assign(db_session, ids["tina"], officer_pos)
    await assign(db_session, ids["chief"], chief_pos)
    await assign(db_session, ids["pres"], president_pos)
    await assign(db_session, ids["sec"], secretary_pos)
    await set_policy(
        db_session,
        org_id,
        approver_position_ids=[officer_pos],
        deadline="7d_after_end",
    )
    await set_meeting_policy(
        db_session,
        org_id,
        approver_position_ids=[secretary_pos],
        deadline="7d_after_end",
    )
    requirement = await make_requirement(db_session, org_id)
    drill = await make_session(db_session, org_id, DRILL, link=[requirement])
    meeting = await make_meeting_event(db_session, org_id, DRILL)
    await db_session.flush()
    users = {name: await load(db_session, i) for name, i in ids.items()}
    return SimpleNamespace(
        org=org_id, drill=drill, meeting=meeting, requirement=requirement, **users
    )


async def _submit(db, dept, who):
    return await AttendanceWaiverService(db).submit(
        dept.org, who, dept.drill, None, "Knee surgery"
    )


async def _ask(db, dept, request, clock):
    clock["now"] = ASKED
    await AttendanceWaiverService(db).request_info(
        dept.org, dept.tina, request.id, "Which surgery?"
    )


async def _settle(db, dept, now):
    return await AttendanceWaiverClosingReminders(db).escalate_settled(
        now=now, organization_ids=[dept.org]
    )


async def _withdraw(db, dept, who, request, clock, now):
    clock["now"] = now
    await AttendanceWaiverService(db).withdraw(dept.org, who, request.id)


async def _sweep(db, dept, now):
    return await AttendanceWaiverClosingReminders(db).sweep(
        now=now, organization_ids=[dept.org]
    )


async def _notices(db, dept, who, category):
    return list(
        (
            await db.execute(
                select(NotificationLog)
                .where(
                    NotificationLog.organization_id == dept.org,
                    NotificationLog.recipient_id == str(who.id),
                    NotificationLog.category == category,
                )
                .order_by(NotificationLog.created_at)
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )


def _to(outbox, who):
    return [m for m in outbox if m.to_emails == [who.email]]


@pytest.mark.integration
class TestTheMemberReminder:
    async def test_an_open_question_is_recalled_two_days_before_and_on_the_day(
        self, db_session, dept, outbox, clock
    ):
        request = await _submit(db_session, dept, dept.sam)
        await _ask(db_session, dept, request, clock)
        outbox.clear()

        early = await _sweep(db_session, dept, TWO_DAYS_BEFORE)
        again = await _sweep(db_session, dept, TWO_DAYS_BEFORE + timedelta(hours=1))
        late = await _sweep(db_session, dept, ON_THE_DAY)

        assert early["members_reminded"] == 1
        assert again["members_reminded"] == 0
        assert late["members_reminded"] == 1
        notices = await _notices(db_session, dept, dept.sam, MEMBER_REMINDER_CATEGORY)
        assert sorted(n.subject for n in notices) == [
            "Your waiver request closes soon",
            "Your waiver request closes today",
        ]
        assert all(n.action_url == "/training/my-training" for n in notices)
        assert "an officer asked you a question" in notices[0].message
        assert "Which surgery?" not in notices[0].message
        emails = _to(outbox, dept.sam)
        assert len(emails) == 2
        assert all("Which surgery?" not in e.text_body for e in emails)
        stages = (
            (
                await db_session.execute(
                    select(AttendanceWaiverClosingReminder.stage).where(
                        AttendanceWaiverClosingReminder.request_id == str(request.id)
                    )
                )
            )
            .scalars()
            .all()
        )
        assert STAGE_MEMBER_TWO_DAYS in stages
        assert STAGE_MEMBER_TODAY in stages

    async def test_an_answered_question_is_not_recalled(
        self, db_session, dept, outbox, clock
    ):
        request = await _submit(db_session, dept, dept.sam)
        await _ask(db_session, dept, request, clock)
        await AttendanceWaiverService(db_session).respond(
            dept.org, dept.sam, request.id, "The left knee."
        )

        result = await _sweep(db_session, dept, ON_THE_DAY)

        assert result["members_reminded"] == 0
        assert (
            await _notices(db_session, dept, dept.sam, MEMBER_REMINDER_CATEGORY) == []
        )

    async def test_a_request_nobody_asked_about_is_not_the_members(
        self, db_session, dept, outbox
    ):
        await _submit(db_session, dept, dept.sam)

        result = await _sweep(db_session, dept, ON_THE_DAY)

        assert result["members_reminded"] == 0

    async def test_a_moved_session_asks_the_member_to_confirm(
        self, db_session, dept, outbox
    ):
        request = await _submit(db_session, dept, dept.sam)
        request.reconfirm_requested_at = ASKED
        await db_session.commit()
        outbox.clear()

        result = await _sweep(db_session, dept, ON_THE_DAY)

        assert result["members_reminded"] == 1
        (notice,) = await _notices(db_session, dept, dept.sam, MEMBER_REMINDER_CATEGORY)
        assert "moved: confirm you still need to be excused" in notice.message
        assert len(_to(outbox, dept.sam)) == 1

    async def test_a_question_asked_inside_the_window_waits_for_the_last_day(
        self, db_session, dept, outbox, clock
    ):
        request = await _submit(db_session, dept, dept.sam)
        clock["now"] = utc(2026, 11, 25, 20)
        await AttendanceWaiverService(db_session).request_info(
            dept.org, dept.tina, request.id, "Which surgery?"
        )

        early = await _sweep(db_session, dept, utc(2026, 11, 26, 13))
        late = await _sweep(db_session, dept, ON_THE_DAY)

        assert early["members_reminded"] == 0
        assert late["members_reminded"] == 1

    async def test_a_members_requests_closing_together_share_one_notice(
        self, db_session, dept, outbox, clock
    ):
        first = await _submit(db_session, dept, dept.sam)
        second_drill = await make_session(
            db_session,
            dept.org,
            DRILL + timedelta(hours=1),
            title="Pump Drill",
            link=[dept.requirement],
        )
        await db_session.flush()
        second = await AttendanceWaiverService(db_session).submit(
            dept.org, dept.sam, second_drill, None, "Knee surgery"
        )
        await _ask(db_session, dept, first, clock)
        await AttendanceWaiverService(db_session).request_info(
            dept.org, dept.tina, second.id, "And this one?"
        )
        outbox.clear()

        result = await _sweep(db_session, dept, ON_THE_DAY)

        assert result["members_reminded"] == 1
        (notice,) = await _notices(db_session, dept, dept.sam, MEMBER_REMINDER_CATEGORY)
        assert notice.subject == "Your waiver requests close today"
        assert "Company Drill" in notice.message
        assert "Pump Drill" in notice.message
        assert len(_to(outbox, dept.sam)) == 1

    async def test_a_meeting_request_leads_to_the_meeting(
        self, db_session, dept, outbox, clock
    ):
        service = AttendanceWaiverService(db_session, MEETING_WORKFLOW)
        request = await service.submit(dept.org, dept.sam, dept.meeting, None, None)
        clock["now"] = ASKED
        await service.request_info(dept.org, dept.sec, request.id, "Why?")

        result = await _sweep(db_session, dept, ON_THE_DAY)

        assert result["members_reminded"] == 1
        (notice,) = await _notices(db_session, dept, dept.sam, MEMBER_REMINDER_CATEGORY)
        assert notice.action_url == f"/events/{dept.meeting}"
        assert "its meeting counts as missed" in notice.message


@pytest.mark.integration
class TestTheLastDayEscalation:
    async def test_the_chief_is_told_on_the_last_day_only(
        self, db_session, dept, outbox
    ):
        await _submit(db_session, dept, dept.sam)
        outbox.clear()

        early = await _sweep(db_session, dept, TWO_DAYS_BEFORE)
        late = await _sweep(db_session, dept, ON_THE_DAY)
        again = await _sweep(db_session, dept, ON_THE_DAY + timedelta(hours=1))

        assert early["officers_escalated"] == 0
        assert late["officers_escalated"] == 1
        assert again["officers_escalated"] == 0
        (notice,) = await _notices(db_session, dept, dept.chief, ESCALATION_CATEGORY)
        assert notice.subject == "A waiver request closes today undecided"
        assert "You are told as Chief" in notice.message
        assert 'Sam Member, "Company Drill"' in notice.message
        assert notice.action_url == "/attendance-waivers"
        assert len(_to(outbox, dept.chief)) == 1
        # Training: the President is not told, and the officer the request
        # reaches gets the ordinary list, not this.
        assert await _notices(db_session, dept, dept.pres, ESCALATION_CATEGORY) == []
        assert await _notices(db_session, dept, dept.tina, ESCALATION_CATEGORY) == []
        assert (
            len(await _notices(db_session, dept, dept.tina, CLOSING_REMINDER_CATEGORY))
            == 2
        )

    async def test_a_session_restricted_after_filing_is_not_escalated_outside_it(
        self, db_session, dept, outbox
    ):
        # A Chief outside a restricted meeting's audience must not be told its
        # title by the last-day escalation, which reads no viewer.
        await _submit(db_session, dept, dept.sam)
        await db_session.execute(
            update(Event).where(Event.id == str(dept.drill)).values(is_restricted=True)
        )
        await db_session.flush()
        outbox.clear()

        late = await _sweep(db_session, dept, ON_THE_DAY)

        assert late["officers_escalated"] == 0
        assert await _notices(db_session, dept, dept.chief, ESCALATION_CATEGORY) == []
        assert _to(outbox, dept.chief) == []

    async def test_the_chiefs_own_request_is_not_escalated(
        self, db_session, dept, outbox
    ):
        # Routed to the President, who gets the ordinary list.
        await _submit(db_session, dept, dept.chief)

        result = await _sweep(db_session, dept, ON_THE_DAY)

        assert result["officers_escalated"] == 0
        assert await _notices(db_session, dept, dept.chief, ESCALATION_CATEGORY) == []
        assert await _notices(db_session, dept, dept.pres, ESCALATION_CATEGORY) == []

    async def test_a_chief_who_already_decides_it_is_not_told_twice(
        self, db_session, dept, outbox
    ):
        # With no chosen positions training requests fall to the Chief, who
        # gets the ordinary list and nothing more.
        await set_policy(db_session, dept.org, deadline="7d_after_end")
        await _submit(db_session, dept, dept.sam)

        result = await _sweep(db_session, dept, ON_THE_DAY)

        assert result["officers_escalated"] == 0
        assert (
            len(await _notices(db_session, dept, dept.chief, CLOSING_REMINDER_CATEGORY))
            == 1
        )
        assert await _notices(db_session, dept, dept.chief, ESCALATION_CATEGORY) == []

    async def test_a_meeting_request_goes_to_the_chief_and_the_president(
        self, db_session, dept, outbox
    ):
        service = AttendanceWaiverService(db_session, MEETING_WORKFLOW)
        await service.submit(dept.org, dept.sam, dept.meeting, None, None)

        result = await _sweep(db_session, dept, ON_THE_DAY)

        assert result["officers_escalated"] == 2
        for officer in (dept.chief, dept.pres):
            (notice,) = await _notices(db_session, dept, officer, ESCALATION_CATEGORY)
            assert "You are told as Chief or President" in notice.message
            assert notice.action_url == "/meetings/waiver-requests"

    async def test_the_presidents_own_meeting_request_is_not_escalated(
        self, db_session, dept, outbox
    ):
        service = AttendanceWaiverService(db_session, MEETING_WORKFLOW)
        await service.submit(dept.org, dept.pres, dept.meeting, None, None)

        result = await _sweep(db_session, dept, ON_THE_DAY)

        assert result["officers_escalated"] == 0

    async def test_a_request_made_on_its_last_day_is_still_escalated(
        self, db_session, dept, outbox, clock
    ):
        # Owner decision 2026-12-16: the deciders were just sent the request
        # and get no list, but the Chief is still told, once.
        clock["now"] = ON_THE_DAY - timedelta(hours=1)
        await _submit(db_session, dept, dept.sam)

        first = await _sweep(db_session, dept, ON_THE_DAY)
        again = await _sweep(db_session, dept, ON_THE_DAY + timedelta(hours=1))

        # Pending for an hour, so settled: the sweep sends it, once.
        assert first["officers_escalated"] == 1
        assert first["deciders_warned"] == 0
        assert again["officers_escalated"] == 0
        (notice,) = await _notices(db_session, dept, dept.chief, ESCALATION_CATEGORY)
        assert notice.subject == "A waiver request closes today undecided"
        assert len(_to(outbox, dept.chief)) == 1
        assert (
            await _notices(db_session, dept, dept.tina, CLOSING_REMINDER_CATEGORY) == []
        )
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
        assert stages == [STAGE_ESCALATION]

    async def test_a_meeting_request_made_on_its_last_day_reaches_both(
        self, db_session, dept, outbox, clock
    ):
        clock["now"] = ON_THE_DAY - timedelta(hours=1)
        service = AttendanceWaiverService(db_session, MEETING_WORKFLOW)
        await service.submit(dept.org, dept.sam, dept.meeting, None, None)

        result = await _sweep(db_session, dept, ON_THE_DAY)

        assert result["officers_escalated"] == 2
        for officer in (dept.chief, dept.pres):
            assert (
                len(await _notices(db_session, dept, officer, ESCALATION_CATEGORY)) == 1
            )
        assert (
            await _notices(db_session, dept, dept.sec, CLOSING_REMINDER_CATEGORY) == []
        )

    async def test_a_request_made_two_days_out_is_not_escalated_early(
        self, db_session, dept, outbox, clock
    ):
        clock["now"] = TWO_DAYS_BEFORE - timedelta(hours=1)
        await _submit(db_session, dept, dept.sam)

        result = await _sweep(db_session, dept, TWO_DAYS_BEFORE)

        assert result["officers_escalated"] == 0
        assert result["requests_listed"] == 0

    async def test_an_early_closing_request_made_that_morning_is_escalated(
        self, db_session, dept, outbox, clock
    ):
        # An overnight drill ending 09:00 on 21 November in New York closes
        # at 09:00 on the 28th, so its warnings move to the 27th. A request
        # first made at 07:00 on the 28th was not there then; the 08:40
        # sweep, still before it closes, escalates it.
        overnight = await make_session(
            db_session,
            dept.org,
            DRILL,
            hours=15,
            link=[dept.requirement],
            title="Night Drill",
        )
        await db_session.flush()
        clock["now"] = utc(2026, 11, 28, 12)
        await AttendanceWaiverService(db_session).submit(
            dept.org, dept.sam, overnight, None, "Knee surgery"
        )

        first = await _sweep(db_session, dept, utc(2026, 11, 28, 13, 40))
        again = await _sweep(db_session, dept, utc(2026, 11, 28, 13, 50))

        assert first["officers_escalated"] == 1
        assert first["deciders_warned"] == 0
        assert again["officers_escalated"] == 0
        (notice,) = await _notices(db_session, dept, dept.chief, ESCALATION_CATEGORY)
        assert '"Night Drill"' in notice.message


@pytest.mark.integration
class TestTheEscalationAtFiling:
    """Owner decisions 2026-12-16 and 2026-12-20: a request made on or after
    its warning day is escalated at any hour, five minutes after it is filed
    (``escalate_settled``, every minute), so one made after the last sweep
    before it closes still reaches the Chief. The sweep's claim keeps it to
    one notice."""

    async def test_a_request_made_in_its_last_hour_is_escalated_before_it_closes(
        self, db_session, dept, outbox, clock
    ):
        # A drill ending 23:55 on 20 November in New York can be asked about
        # until 23:55 on the 27th and closes at midnight. Made at 23:45, after
        # the last sweep at 23:40, it settles at 23:50.
        late = await make_session(
            db_session,
            dept.org,
            utc(2026, 11, 21, 2, 55),
            link=[dept.requirement],
            title="Late Drill",
        )
        await db_session.flush()
        clock["now"] = utc(2026, 11, 28, 4, 45)
        await AttendanceWaiverService(db_session).submit(
            dept.org, dept.sam, late, None, "Knee surgery"
        )
        await _settle(db_session, dept, utc(2026, 11, 28, 4, 50))

        (notice,) = await _notices(db_session, dept, dept.chief, ESCALATION_CATEGORY)
        assert notice.subject == "A waiver request closes today undecided"
        assert '"Late Drill"' in notice.message
        assert len(_to(outbox, dept.chief)) == 1
        later = await _sweep(db_session, dept, utc(2026, 11, 28, 4, 55))
        assert later["officers_escalated"] == 0

    async def test_it_goes_out_at_any_hour(self, db_session, dept, outbox, clock):
        # 03:00 on the last day, hours before the morning sweep; the sweep
        # then finds it claimed and says nothing more.
        clock["now"] = utc(2026, 11, 27, 8)
        await _submit(db_session, dept, dept.sam)
        await _settle(db_session, dept, utc(2026, 11, 27, 8, 5))

        assert (
            len(await _notices(db_session, dept, dept.chief, ESCALATION_CATEGORY)) == 1
        )
        morning = await _sweep(db_session, dept, ON_THE_DAY)
        assert morning["officers_escalated"] == 0
        assert len(_to(outbox, dept.chief)) == 1

    async def test_a_request_made_before_its_last_day_is_left_to_the_sweep(
        self, db_session, dept, outbox, clock
    ):
        clock["now"] = utc(2026, 11, 26, 15)
        await _submit(db_session, dept, dept.sam)

        assert await _notices(db_session, dept, dept.chief, ESCALATION_CATEGORY) == []

    async def test_the_chiefs_own_request_is_not_escalated_when_filed(
        self, db_session, dept, outbox, clock
    ):
        clock["now"] = utc(2026, 11, 27, 8)
        await _submit(db_session, dept, dept.chief)

        assert await _notices(db_session, dept, dept.pres, ESCALATION_CATEGORY) == []

    async def test_a_meeting_request_reaches_the_chief_and_the_president(
        self, db_session, dept, outbox, clock
    ):
        clock["now"] = utc(2026, 11, 27, 8)
        service = AttendanceWaiverService(db_session, MEETING_WORKFLOW)
        await service.submit(dept.org, dept.sam, dept.meeting, None, None)
        await _settle(db_session, dept, utc(2026, 11, 27, 8, 5))

        for officer in (dept.chief, dept.pres):
            assert (
                len(await _notices(db_session, dept, officer, ESCALATION_CATEGORY)) == 1
            )

    async def test_a_series_escalates_only_the_session_closing_now(
        self, db_session, dept, outbox, clock
    ):
        later = await make_session(
            db_session,
            dept.org,
            DRILL + timedelta(days=7),
            link=[dept.requirement],
        )
        await db_session.execute(
            update(Event)
            .where(Event.id.in_([dept.drill, later]))
            .values(recurrence_parent_id=dept.drill)
        )
        await db_session.flush()
        clock["now"] = utc(2026, 11, 27, 8)
        await AttendanceWaiverService(db_session).submit_series(
            dept.org, dept.sam, [dept.drill, later], None, "Knee surgery"
        )
        await _settle(db_session, dept, utc(2026, 11, 27, 8, 5))

        (notice,) = await _notices(db_session, dept, dept.chief, ESCALATION_CATEGORY)
        assert "November 20" in notice.message
        assert "November 27" not in notice.message

    @pytest.mark.parametrize("sessions", [1, 2], ids=["one", "series"])
    async def test_the_filing_holds_no_transaction_while_it_escalates(
        self, db_session, dept, outbox, clock, monkeypatch, sessions
    ):
        """The escalation takes a second connection from the same pool; a
        filing still holding its own while it waits for one can stall every
        filing once the pool is full (review of #5392)."""
        opened = own_session_factory(db_session)
        held = []

        def factory():
            held.append(db_session.in_transaction())
            return opened()

        monkeypatch.setattr(engine, "async_session_factory", factory)
        later = await make_session(
            db_session,
            dept.org,
            DRILL + timedelta(days=7),
            link=[dept.requirement],
        )
        clock["now"] = utc(2026, 11, 27, 8)
        service = AttendanceWaiverService(db_session)
        if sessions == 1:
            await service.submit(dept.org, dept.sam, dept.drill, None, "Knee")
        else:
            await db_session.execute(
                update(Event)
                .where(Event.id.in_([dept.drill, later]))
                .values(recurrence_parent_id=dept.drill)
            )
            await db_session.commit()
            await service.submit_series(
                dept.org, dept.sam, [dept.drill, later], None, "Knee"
            )

        assert held == [False]

    async def test_a_failed_escalation_does_not_fail_the_filing(
        self, db_session, dept, outbox, clock, monkeypatch
    ):
        async def broken(self, *args, **kwargs):
            raise RuntimeError("mail relay down")

        monkeypatch.setattr(AttendanceWaiverClosingReminders, "escalate_new", broken)
        clock["now"] = utc(2026, 11, 27, 8)

        request = await _submit(db_session, dept, dept.sam)

        assert request.status.value == "pending"
        assert await _notices(db_session, dept, dept.chief, ESCALATION_CATEGORY) == []
        # The sweep still escalates it later the same day.
        morning = await _sweep(db_session, dept, ON_THE_DAY)
        assert morning["officers_escalated"] == 1


@pytest.mark.integration
class TestTheFiveMinuteWait:
    """Owner decision 2026-12-20: a request made on or after its warning day
    is escalated once it has stayed pending for five minutes. A member who
    withdraws and asks again restarts the wait rather than alerting the Chief
    each time; once an alert has gone out, a request made after it waits its
    own five minutes and is told again."""

    async def test_it_waits_five_minutes_after_filing(
        self, db_session, dept, outbox, clock
    ):
        clock["now"] = utc(2026, 11, 27, 8)
        await _submit(db_session, dept, dept.sam)

        assert await _notices(db_session, dept, dept.chief, ESCALATION_CATEGORY) == []
        early = await _settle(db_session, dept, utc(2026, 11, 27, 8, 4))
        settled = await _settle(db_session, dept, utc(2026, 11, 27, 8, 5))
        again = await _settle(db_session, dept, utc(2026, 11, 27, 8, 6))

        assert early["officers_escalated"] == 0
        assert settled["officers_escalated"] == 1
        assert again["officers_escalated"] == 0
        assert len(_to(outbox, dept.chief)) == 1

    async def test_withdrawing_and_asking_again_restarts_the_wait(
        self, db_session, dept, outbox, clock
    ):
        clock["now"] = utc(2026, 11, 27, 8)
        first = await _submit(db_session, dept, dept.sam)
        await _withdraw(
            db_session, dept, dept.sam, first, clock, utc(2026, 11, 27, 8, 2)
        )
        clock["now"] = utc(2026, 11, 27, 8, 3)
        await _submit(db_session, dept, dept.sam)

        # Five minutes after the first filing, the second has had three.
        waiting = await _settle(db_session, dept, utc(2026, 11, 27, 8, 6))
        settled = await _settle(db_session, dept, utc(2026, 11, 27, 8, 8))

        assert waiting["officers_escalated"] == 0
        assert settled["officers_escalated"] == 1
        (notice,) = await _notices(db_session, dept, dept.chief, ESCALATION_CATEGORY)
        assert len(_to(outbox, dept.chief)) == 1

    async def test_a_request_withdrawn_inside_the_wait_is_never_mentioned(
        self, db_session, dept, outbox, clock
    ):
        clock["now"] = utc(2026, 11, 27, 8)
        request = await _submit(db_session, dept, dept.sam)
        await _withdraw(
            db_session, dept, dept.sam, request, clock, utc(2026, 11, 27, 8, 4)
        )

        result = await _settle(db_session, dept, utc(2026, 11, 27, 8, 10))
        morning = await _sweep(db_session, dept, ON_THE_DAY)

        assert result["officers_escalated"] == 0
        assert morning["officers_escalated"] == 0
        assert _to(outbox, dept.chief) == []

    async def test_asking_again_after_the_alert_waits_and_alerts_again(
        self, db_session, dept, outbox, clock
    ):
        clock["now"] = utc(2026, 11, 27, 8)
        first = await _submit(db_session, dept, dept.sam)
        await _settle(db_session, dept, utc(2026, 11, 27, 8, 5))
        await _withdraw(
            db_session, dept, dept.sam, first, clock, utc(2026, 11, 27, 8, 10)
        )
        clock["now"] = utc(2026, 11, 27, 8, 11)
        await _submit(db_session, dept, dept.sam)

        waiting = await _settle(db_session, dept, utc(2026, 11, 27, 8, 15))
        settled = await _settle(db_session, dept, utc(2026, 11, 27, 8, 16))

        assert waiting["officers_escalated"] == 0
        assert settled["officers_escalated"] == 1
        assert len(_to(outbox, dept.chief)) == 2

    async def test_the_hourly_sweep_waits_too(self, db_session, dept, outbox, clock):
        clock["now"] = ON_THE_DAY - timedelta(minutes=2)
        await _submit(db_session, dept, dept.sam)

        swept = await _sweep(db_session, dept, ON_THE_DAY)
        settled = await _settle(db_session, dept, ON_THE_DAY + timedelta(minutes=3))

        assert swept["officers_escalated"] == 0
        assert settled["officers_escalated"] == 1

    async def test_a_request_closing_inside_the_wait_is_told_when_filed(
        self, db_session, dept, outbox, clock
    ):
        # A drill ending 23:58 on 20 November in New York can be asked about
        # until 23:58 on the 27th and closes at midnight: made at 23:57, five
        # minutes would tell the Chief after it closed.
        late = await make_session(
            db_session,
            dept.org,
            utc(2026, 11, 21, 2, 58),
            link=[dept.requirement],
            title="Late Drill",
        )
        await db_session.flush()
        clock["now"] = utc(2026, 11, 28, 4, 57)
        await AttendanceWaiverService(db_session).submit(
            dept.org, dept.sam, late, None, "Knee surgery"
        )

        (notice,) = await _notices(db_session, dept, dept.chief, ESCALATION_CATEGORY)
        assert '"Late Drill"' in notice.message
        later = await _settle(db_session, dept, utc(2026, 11, 28, 4, 58))
        assert later["officers_escalated"] == 0

    async def test_a_request_settling_just_before_it_closes_is_told_when_filed(
        self, db_session, dept, outbox, clock
    ):
        # Made at 04:54:30 it settles at 04:59:30, between the minute ticks:
        # the 04:59 tick is too early and by 05:00 it has closed. Waiting
        # would tell nobody.
        late = await make_session(
            db_session,
            dept.org,
            utc(2026, 11, 21, 2, 58),
            link=[dept.requirement],
            title="Late Drill",
        )
        await db_session.flush()
        clock["now"] = utc(2026, 11, 28, 4, 54) + timedelta(seconds=30)
        await AttendanceWaiverService(db_session).submit(
            dept.org, dept.sam, late, None, "Knee surgery"
        )

        (notice,) = await _notices(db_session, dept, dept.chief, ESCALATION_CATEGORY)
        assert '"Late Drill"' in notice.message
        before = await _settle(db_session, dept, utc(2026, 11, 28, 4, 59))
        after = await _settle(db_session, dept, utc(2026, 11, 28, 5, 0))
        assert before["officers_escalated"] == 0
        assert after["officers_escalated"] == 0

    async def test_a_request_with_a_tick_left_after_it_settles_still_waits(
        self, db_session, dept, outbox, clock
    ):
        late = await make_session(
            db_session,
            dept.org,
            utc(2026, 11, 21, 2, 58),
            link=[dept.requirement],
            title="Late Drill",
        )
        await db_session.flush()
        clock["now"] = utc(2026, 11, 28, 4, 52)
        await AttendanceWaiverService(db_session).submit(
            dept.org, dept.sam, late, None, "Knee surgery"
        )

        assert not await _notices(db_session, dept, dept.chief, ESCALATION_CATEGORY)
        waiting = await _settle(db_session, dept, utc(2026, 11, 28, 4, 56))
        settled = await _settle(db_session, dept, utc(2026, 11, 28, 4, 57))
        assert waiting["officers_escalated"] == 0
        assert settled["officers_escalated"] == 1


@pytest.mark.unit
class TestTheEscalationSchedule:
    def test_runs_every_minute(self):
        name = "attendance_waiver_escalations"
        assert scheduled_tasks.SCHEDULE[name]["cron"] == "* * * * *"
        assert (
            scheduled_tasks.TASK_RUNNERS[name]
            is scheduled_tasks.run_attendance_waiver_escalations
        )
        assert scheduled_tasks.TASK_INTERVALS_SECONDS[name] == 60
