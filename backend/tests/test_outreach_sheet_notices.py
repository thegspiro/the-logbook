"""What is sent about a community outreach signup sheet says "event".

Owner decisions, 2026-12-07. Pinned:

* the wording for a duty shift is the text those messages always carried;
* an outreach sheet is named by its event;
* a volunteer is not told twice: one the event has already reminded gets no
  sheet reminder, and one the event's cancellation notice is telling gets no
  sheet cancellation notice;
* everyone else on the sheet still gets both, worded as an event. That is a
  volunteer who signed up after the event's last reminder, a sheet cancelled
  from Scheduling while its event stands (told their seat is cancelled, not
  the event), an event cancelled without
  notices, and a sheet whose request has no event yet;
* a reminder for times the event has since moved off does not count;
* a volunteer who signs up after the sheet's reminder went out is reminded
  on the next run, once, and nobody already reminded is messaged again
  (owner decisions, 2026-12-14);
* a volunteer who signs up within an hour of the start is not reminded;
* the addresses copied on reminders get the full roster again when a
  volunteer joins after their last copy, last-hour volunteers included,
  and are not told when one leaves (owner decisions, 2026-12-18);
* a duty shift is still reminded once, whoever is on it at the time;
* a duty shift's reminder, cancellation and assignment notices are unchanged;
* a signup on a sheet is confirmed by role and event;
* the end summary reports the sheet's recorded time and does not promise it
  as credit, which the event decides;
* the shift email templates read "event", name it and name an event lead on
  a sheet, and read as before on a duty shift.
"""

import json
import re
import uuid
from datetime import timedelta
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.event import Event, EventRSVP, EventType, RSVPStatus
from app.models.event_request import EventRequest, EventRequestStatus
from app.models.notification import NotificationChannel, NotificationLog
from app.models.training import Shift
from app.services import email_template_service as templates
from app.services.email_service import EmailService
from app.services.event_request_service import (
    sync_calendar_event_cancelled,
    sync_staffing_shift_cancelled,
)
from app.services.event_service import EventService
from app.services.scheduled_tasks import run_end_of_shift_summary, run_shift_reminders
from app.services.scheduling_service import SchedulingService
from app.services.shift_wording import DUTY, ShiftWording, shift_wording
from tests.test_shift_scheduled_tasks import (
    _insert_assignment,
    _insert_attendance,
    _insert_org,
    _insert_shift,
    _insert_user,
)

TITLE = "Station Tour for Lincoln Elementary"
TOUR = ShiftWording(
    noun="event",
    noun_title="Event",
    officer="event lead",
    arrival_place="the event",
    title=TITLE,
)


def _render(template: str, wording: ShiftWording) -> str:
    context = wording.template_context()
    return re.sub(
        r"\{\{\s*(\w+)\s*\}\}",
        lambda match: str(context.get(match.group(1), match.group(0))),
        template,
    )


@pytest.mark.unit
class TestTheWords:
    def test_a_duty_shift_keeps_the_words_it_had(self):
        assert DUTY.dated("Dec 05") == "the Dec 05 shift"
        assert DUTY.yours_on("Dec 05") == "Your shift on Dec 05"
        assert DUTY.yours("Dec 05") == "your Dec 05 shift"
        assert (DUTY.swap, DUTY.swap_title, DUTY.offer) == (
            "shift swap",
            "Shift Swap",
            "shift offer",
        )
        assert DUTY.is_outreach is False

    def test_an_outreach_sheet_is_named_by_its_event(self):
        assert TOUR.dated("Dec 05") == f"{TITLE} on Dec 05"
        assert TOUR.yours_on("Dec 05") == f"{TITLE} on Dec 05"
        assert TOUR.yours("Dec 05") == f"your seat at {TITLE} on Dec 05"
        assert (TOUR.swap, TOUR.swap_title, TOUR.offer) == (
            "swap",
            "Swap",
            "seat offer",
        )

    def test_the_event_line_is_escaped_and_absent_on_a_duty_shift(self):
        risky = ShiftWording("event", "Event", "event lead", "the event", "Tour <b>")
        assert risky.template_context()["event_html"] == (
            "<p><strong>Event:</strong> Tour &lt;b&gt;</p>"
        )
        assert DUTY.template_context()["event_html"] == ""
        assert DUTY.template_context()["event_text"] == ""


@pytest.mark.unit
class TestTheEmailTemplates:
    def test_an_assignment_on_a_sheet_reads_as_an_event(self):
        body = _render(templates.DEFAULT_SHIFT_ASSIGNMENT_TEXT, TOUR)
        assert "New Event Assignment" in body
        assert "assigned to an upcoming event" in body
        assert f"Event: {TITLE}" in body
        assert "so the event lead knows" in body
        assert "shift" not in body.replace("{{shift_", "").lower()

    def test_an_assignment_on_a_duty_shift_reads_as_before(self):
        body = _render(templates.DEFAULT_SHIFT_ASSIGNMENT_TEXT, DUTY)
        assert "New Shift Assignment" in body
        assert "assigned to an upcoming shift" in body
        assert "so the shift officer knows" in body
        assert "Event:" not in body

    @pytest.mark.parametrize(
        ("subject", "expected"),
        [
            ("DEFAULT_SHIFT_ASSIGNMENT_SUBJECT", "Event Assignment: "),
            ("DEFAULT_SHIFT_DECLINE_SUBJECT", "Event Coverage Needed: "),
            ("DEFAULT_SHIFT_REMINDER_SUBJECT", "Event Reminder — "),
            ("DEFAULT_POST_SHIFT_VALIDATION_SUBJECT", "Event Validation Needed: "),
        ],
    )
    def test_each_subject_names_an_event(self, subject, expected):
        assert _render(getattr(templates, subject), TOUR).startswith(expected)

    def test_a_render_given_no_wording_reads_as_a_duty_shift(self):
        context = templates.EmailTemplateService.build_context({})
        assert context["shift_noun"] == "shift"
        assert context["shift_officer_label"] == "shift officer"


async def _signed_up(
    db: AsyncSession, shift_id: str, user_id: str, *, minutes_before_start: int
) -> None:
    """Date a seat to when it was taken, relative to the sheet's start."""
    await db.execute(
        text(
            "UPDATE shift_assignments a JOIN shifts s ON s.id = a.shift_id "
            "SET a.created_at = s.start_time - INTERVAL :minutes MINUTE "
            "WHERE a.shift_id = :shift AND a.user_id = :user"
        ),
        {"minutes": minutes_before_start, "shift": shift_id, "user": user_id},
    )


async def _sheet(db: AsyncSession, org_id: str, *, with_event: bool) -> tuple[str, str]:
    """An outreach sheet starting in 30 minutes with one volunteer on it,
    who signed up the day before."""
    user_id = await _insert_user(db, org_id=org_id)
    shift_id, start, end = await _insert_shift(
        db, org_id=org_id, start_offset_minutes=30, duration_minutes=60
    )
    await db.execute(
        text("UPDATE shifts SET is_outreach = 1 WHERE id = :id"), {"id": shift_id}
    )
    if with_event:
        db.add(
            Event(
                id=str(uuid.uuid4()),
                organization_id=org_id,
                title=TITLE,
                event_type=EventType.PUBLIC_EDUCATION,
                start_datetime=start,
                end_datetime=end,
                created_by=user_id,
                staffing_shift_id=shift_id,
            )
        )
    else:
        db.add(
            EventRequest(
                organization_id=org_id,
                contact_name="Pat Rivera",
                contact_email="pat@example.test",
                organization_name="Lincoln Elementary",
                outreach_type="station_tour",
                description="Second grade visit",
                status=EventRequestStatus.SCHEDULED,
                event_date=start,
                staffing_shift_id=shift_id,
            )
        )
    await _insert_assignment(
        db, org_id=org_id, shift_id=shift_id, user_id=user_id, position="volunteer"
    )
    await _signed_up(db, shift_id, user_id, minutes_before_start=24 * 60)
    await db.flush()
    return shift_id, user_id


async def _duty_shift(db: AsyncSession, org_id: str) -> tuple[str, str]:
    user_id = await _insert_user(db, org_id=org_id)
    shift_id, _, _ = await _insert_shift(db, org_id=org_id, start_offset_minutes=30)
    await _insert_assignment(db, org_id=org_id, shift_id=shift_id, user_id=user_id)
    await db.flush()
    return shift_id, user_id


async def _notices(
    db: AsyncSession, org_id: str, category: str
) -> list[NotificationLog]:
    rows = await db.execute(
        select(NotificationLog).where(
            NotificationLog.organization_id == org_id,
            NotificationLog.category == category,
        )
    )
    return list(rows.scalars().all())


async def _row(db: AsyncSession, shift_id: str) -> Shift:
    shift = await db.scalar(select(Shift).where(Shift.id == shift_id))
    assert shift is not None
    return shift


@pytest.mark.integration
class TestWhichWordingAShiftGets:
    async def test_a_duty_shift(self, db_session: AsyncSession):
        org_id = await _insert_org(db_session)
        shift_id, _ = await _duty_shift(db_session, org_id)

        assert await shift_wording(db_session, await _row(db_session, shift_id)) is DUTY

    async def test_a_sheet_whose_event_exists(self, db_session: AsyncSession):
        org_id = await _insert_org(db_session)
        shift_id, _ = await _sheet(db_session, org_id, with_event=True)

        wording = await shift_wording(db_session, await _row(db_session, shift_id))

        assert (wording.title, wording.noun) == (TITLE, "event")

    async def test_a_sheet_whose_request_has_no_event_yet(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, _ = await _sheet(db_session, org_id, with_event=False)

        wording = await shift_wording(db_session, await _row(db_session, shift_id))

        assert wording.title == TITLE


async def _sheet_event(db: AsyncSession, shift_id: str) -> Event:
    event = await db.scalar(select(Event).where(Event.staffing_shift_id == shift_id))
    assert event is not None
    return event


async def _event_reminded(
    db: AsyncSession, org_id: str, event: Event, user_id: str, *, moved: bool = False
) -> None:
    """The bell entry ``run_event_reminders`` leaves for one member."""
    expires_at = event.end_datetime + timedelta(hours=24)
    if moved:
        # Sent while the event still ended a week earlier.
        expires_at -= timedelta(days=7)
    db.add(
        NotificationLog(
            organization_id=org_id,
            recipient_id=user_id,
            channel=NotificationChannel.IN_APP,
            category="event_reminder",
            subject=f"Reminder: {event.title}",
            message="Starts soon.",
            action_url=f"/events/{event.id}",
            expires_at=expires_at,
            delivered=True,
        )
    )
    await db.flush()


async def _second_volunteer(db: AsyncSession, org_id: str, shift_id: str) -> str:
    """A volunteer who took a seat 90 minutes before the sheet starts."""
    user_id = await _insert_user(db, org_id=org_id, username_prefix="late")
    await _insert_assignment(
        db, org_id=org_id, shift_id=shift_id, user_id=user_id, position="volunteer"
    )
    await _signed_up(db, shift_id, user_id, minutes_before_start=90)
    await db.flush()
    return user_id


CHIEF = "chief@example.org"


async def _copy_the_chief(db: AsyncSession, org_id: str) -> None:
    await db.execute(
        text("UPDATE organizations SET settings = :settings WHERE id = :id"),
        {
            "id": org_id,
            "settings": json.dumps({"shift_reminders": {"cc_emails": [CHIEF]}}),
        },
    )


def _copies(send: AsyncMock) -> list[dict]:
    return [c.kwargs for c in send.await_args_list if c.kwargs["to_emails"] == [CHIEF]]


async def _last_name(db: AsyncSession, user_id: str) -> str:
    name = await db.scalar(
        text("SELECT last_name FROM users WHERE id = :id"), {"id": user_id}
    )
    assert name
    return str(name)


@pytest.mark.integration
class TestTheReminder:
    async def test_a_volunteer_the_event_reminded_is_not_reminded_again(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, user_id = await _sheet(db_session, org_id, with_event=True)
        event = await _sheet_event(db_session, shift_id)
        await _event_reminded(db_session, org_id, event, user_id)

        await run_shift_reminders(db_session)

        assert await _notices(db_session, org_id, "shift_reminder") == []

    async def test_a_volunteer_due_early_to_set_up_is_still_reminded_by_the_sheet(
        self, db_session: AsyncSession
    ):
        # The event's reminder gives the public start. A volunteer asked to
        # arrive earlier hears that time only from the sheet's reminder.
        org_id = await _insert_org(db_session)
        shift_id, user_id = await _sheet(db_session, org_id, with_event=True)
        event = await _sheet_event(db_session, shift_id)
        event.volunteer_setup_minutes = 30
        # The sheet starts at the arrival time, half an hour before the event.
        event.start_datetime += timedelta(minutes=30)
        event.end_datetime += timedelta(minutes=30)
        await _event_reminded(db_session, org_id, event, user_id)

        await run_shift_reminders(db_session)

        (notice,) = await _notices(db_session, org_id, "shift_reminder")
        assert str(notice.recipient_id) == user_id
        # It says when to arrive and when the event starts, and never that
        # the event starts at the arrival time.
        first_line = notice.message.splitlines()[0]
        assert ": volunteers arrive at " in first_line
        assert " to set up. The event starts at " in first_line
        assert " starts at " not in first_line.split(". The event")[0]

    async def test_a_volunteer_the_event_never_reminded_is_reminded_by_the_sheet(
        self, db_session: AsyncSession
    ):
        # An event set to send no reminders, or a signup after its last one.
        org_id = await _insert_org(db_session)
        await _sheet(db_session, org_id, with_event=True)

        await run_shift_reminders(db_session)

        (notice,) = await _notices(db_session, org_id, "shift_reminder")
        assert notice.subject.startswith("Event Reminder — ")
        assert notice.message.startswith(f"{TITLE} on ")

    async def test_only_the_volunteers_the_event_missed_are_reminded(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, early = await _sheet(db_session, org_id, with_event=True)
        late = await _second_volunteer(db_session, org_id, shift_id)
        event = await _sheet_event(db_session, shift_id)
        await _event_reminded(db_session, org_id, event, early)

        await run_shift_reminders(db_session)

        notices = await _notices(db_session, org_id, "shift_reminder")
        assert [str(notice.recipient_id) for notice in notices] == [late]

    async def test_a_sheet_nobody_needed_reminding_on_is_looked_at_again(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, early = await _sheet(db_session, org_id, with_event=True)
        event = await _sheet_event(db_session, shift_id)
        await _event_reminded(db_session, org_id, event, early)
        await run_shift_reminders(db_session)

        late = await _second_volunteer(db_session, org_id, shift_id)
        await run_shift_reminders(db_session)

        notices = await _notices(db_session, org_id, "shift_reminder")
        assert [str(notice.recipient_id) for notice in notices] == [late]

    async def test_a_volunteer_who_joins_after_the_sheets_reminder_is_reminded(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, early = await _sheet(db_session, org_id, with_event=False)
        await run_shift_reminders(db_session)
        assert (await _row(db_session, shift_id)).activities["start_reminder_sent"]

        late = await _second_volunteer(db_session, org_id, shift_id)
        await run_shift_reminders(db_session)

        notices = await _notices(db_session, org_id, "shift_reminder")
        # The newcomer is reminded; the volunteer told on the first run is
        # not messaged a second time.
        assert sorted(str(notice.recipient_id) for notice in notices) == sorted(
            [early, late]
        )
        (theirs,) = [n for n in notices if str(n.recipient_id) == late]
        assert theirs.subject.startswith("Event Reminder — ")

    async def test_a_late_volunteer_is_reminded_once_however_often_the_job_runs(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, _ = await _sheet(db_session, org_id, with_event=False)
        await run_shift_reminders(db_session)
        await _second_volunteer(db_session, org_id, shift_id)

        await run_shift_reminders(db_session)
        await run_shift_reminders(db_session)

        assert len(await _notices(db_session, org_id, "shift_reminder")) == 2

    async def test_a_volunteer_who_joins_in_the_last_hour_is_not_reminded(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, early = await _sheet(db_session, org_id, with_event=False)
        await run_shift_reminders(db_session)

        late = await _second_volunteer(db_session, org_id, shift_id)
        await _signed_up(db_session, shift_id, late, minutes_before_start=59)
        await run_shift_reminders(db_session)

        notices = await _notices(db_session, org_id, "shift_reminder")
        assert [str(notice.recipient_id) for notice in notices] == [early]

    async def test_a_volunteer_who_joined_over_an_hour_ahead_is_reminded_by_a_late_run(
        self, db_session: AsyncSession
    ):
        # The cut-off is when the seat was taken, not when the job runs: the
        # sheet here starts in 30 minutes.
        org_id = await _insert_org(db_session)
        shift_id, _ = await _sheet(db_session, org_id, with_event=False)
        await run_shift_reminders(db_session)

        late = await _second_volunteer(db_session, org_id, shift_id)
        await _signed_up(db_session, shift_id, late, minutes_before_start=61)
        await run_shift_reminders(db_session)

        notices = await _notices(db_session, org_id, "shift_reminder")
        assert late in [str(notice.recipient_id) for notice in notices]

    async def test_a_first_reminder_also_skips_a_last_hour_signup(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, user_id = await _sheet(db_session, org_id, with_event=False)
        await _signed_up(db_session, shift_id, user_id, minutes_before_start=45)

        await run_shift_reminders(db_session)

        assert await _notices(db_session, org_id, "shift_reminder") == []

    async def test_a_last_hour_signup_is_reminded_where_confirmations_are_off(
        self, db_session: AsyncSession
    ):
        # The cut-off assumes the signup confirmation told them. With
        # assignment notices switched off nothing did.
        org_id = await _insert_org(db_session)
        await db_session.execute(
            text("UPDATE organizations SET settings = :settings WHERE id = :id"),
            {
                "id": org_id,
                "settings": json.dumps(
                    {"scheduling_assignment": {"notify_on_assignment": False}}
                ),
            },
        )
        shift_id, user_id = await _sheet(db_session, org_id, with_event=False)
        await _signed_up(db_session, shift_id, user_id, minutes_before_start=45)

        await run_shift_reminders(db_session)

        (notice,) = await _notices(db_session, org_id, "shift_reminder")
        assert str(notice.recipient_id) == user_id

    async def test_a_late_volunteer_the_event_reminded_is_not_reminded_by_the_sheet(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, early = await _sheet(db_session, org_id, with_event=True)
        await run_shift_reminders(db_session)
        late = await _second_volunteer(db_session, org_id, shift_id)
        event = await _sheet_event(db_session, shift_id)
        await _event_reminded(db_session, org_id, event, late)

        await run_shift_reminders(db_session)

        notices = await _notices(db_session, org_id, "shift_reminder")
        assert [str(notice.recipient_id) for notice in notices] == [early]

    async def test_the_copied_address_gets_the_full_roster_again_for_a_late_volunteer(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        await _copy_the_chief(db_session, org_id)
        shift_id, early = await _sheet(db_session, org_id, with_event=False)

        send = AsyncMock(return_value=(1, 0))
        with patch.object(EmailService, "send_email", send):
            await run_shift_reminders(db_session)
            late = await _second_volunteer(db_session, org_id, shift_id)
            await run_shift_reminders(db_session)
            # Nobody has joined since: a third run sends the copy nothing.
            await run_shift_reminders(db_session)

        copies = _copies(send)
        assert len(copies) == 2
        for user_id in (early, late):
            assert await _last_name(db_session, user_id) in copies[1]["html_body"]
        # Two volunteers, one reminder each, beside the two copies.
        assert len(send.await_args_list) == 4

    async def test_the_copied_address_hears_of_a_last_hour_volunteer(
        self, db_session: AsyncSession
    ):
        # The volunteer gets no reminder; the copy still gets the headcount.
        org_id = await _insert_org(db_session)
        await _copy_the_chief(db_session, org_id)
        shift_id, _ = await _sheet(db_session, org_id, with_event=False)

        send = AsyncMock(return_value=(1, 0))
        with patch.object(EmailService, "send_email", send):
            await run_shift_reminders(db_session)
            late = await _second_volunteer(db_session, org_id, shift_id)
            await _signed_up(db_session, shift_id, late, minutes_before_start=40)
            await run_shift_reminders(db_session)
            await run_shift_reminders(db_session)

        copies = _copies(send)
        assert len(copies) == 2
        assert await _last_name(db_session, late) in copies[1]["html_body"]
        # One reminder, to the first volunteer, and none to the late one.
        assert len(send.await_args_list) == 3
        assert len(await _notices(db_session, org_id, "shift_reminder")) == 1

    async def test_the_copied_address_is_not_told_when_a_volunteer_leaves(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        await _copy_the_chief(db_session, org_id)
        shift_id, _ = await _sheet(db_session, org_id, with_event=False)
        late = await _second_volunteer(db_session, org_id, shift_id)

        send = AsyncMock(return_value=(1, 0))
        with patch.object(EmailService, "send_email", send):
            await run_shift_reminders(db_session)
            await db_session.execute(
                text(
                    "UPDATE shift_assignments SET assignment_status = 'cancelled' "
                    "WHERE shift_id = :shift AND user_id = :user"
                ),
                {"shift": shift_id, "user": late},
            )
            await run_shift_reminders(db_session)

        assert len(_copies(send)) == 1

    async def test_a_duty_shifts_copy_is_sent_once(self, db_session: AsyncSession):
        org_id = await _insert_org(db_session)
        await _copy_the_chief(db_session, org_id)
        shift_id, _ = await _duty_shift(db_session, org_id)

        send = AsyncMock(return_value=(1, 0))
        with patch.object(EmailService, "send_email", send):
            await run_shift_reminders(db_session)
            late = await _insert_user(db_session, org_id=org_id)
            await _insert_assignment(
                db_session, org_id=org_id, shift_id=shift_id, user_id=late
            )
            await run_shift_reminders(db_session)

        assert len(_copies(send)) == 1

    async def test_a_late_addition_to_a_duty_shift_is_not_reminded(
        self, db_session: AsyncSession
    ):
        # Unchanged: a duty shift is reminded once, whoever is on it then.
        org_id = await _insert_org(db_session)
        shift_id, early = await _duty_shift(db_session, org_id)
        await run_shift_reminders(db_session)

        late = await _insert_user(db_session, org_id=org_id, username_prefix="late")
        await _insert_assignment(
            db_session, org_id=org_id, shift_id=shift_id, user_id=late
        )
        await run_shift_reminders(db_session)

        notices = await _notices(db_session, org_id, "shift_reminder")
        assert [str(notice.recipient_id) for notice in notices] == [early]

    async def test_a_duty_shift_ignores_the_last_hour_cut_off(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, user_id = await _duty_shift(db_session, org_id)
        await _signed_up(db_session, shift_id, user_id, minutes_before_start=10)

        await run_shift_reminders(db_session)

        (notice,) = await _notices(db_session, org_id, "shift_reminder")
        assert str(notice.recipient_id) == user_id

    async def test_a_reminder_for_the_events_old_times_does_not_count(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, user_id = await _sheet(db_session, org_id, with_event=True)
        event = await _sheet_event(db_session, shift_id)
        await _event_reminded(db_session, org_id, event, user_id, moved=True)

        await run_shift_reminders(db_session)

        (notice,) = await _notices(db_session, org_id, "shift_reminder")
        assert str(notice.recipient_id) == user_id

    async def test_a_sheet_with_no_event_is_reminded_as_an_event(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        await _sheet(db_session, org_id, with_event=False)

        await run_shift_reminders(db_session)

        (notice,) = await _notices(db_session, org_id, "shift_reminder")
        assert notice.subject.startswith("Event Reminder — ")
        assert notice.message.startswith(f"{TITLE} on ")
        assert "shift" not in notice.message.lower()

    async def test_a_duty_shift_is_reminded_as_before(self, db_session: AsyncSession):
        org_id = await _insert_org(db_session)
        await _duty_shift(db_session, org_id)

        await run_shift_reminders(db_session)

        (notice,) = await _notices(db_session, org_id, "shift_reminder")
        assert notice.subject.startswith("Shift Reminder — ")
        assert notice.message.startswith("Your shift on ")


async def _going(db: AsyncSession, org_id: str, event: Event, user_id: str) -> None:
    db.add(
        EventRSVP(
            organization_id=org_id,
            event_id=event.id,
            user_id=user_id,
            status=RSVPStatus.GOING,
            is_volunteer=True,
        )
    )
    await db.flush()


@pytest.mark.integration
class TestTheCancellation:
    async def test_a_sheet_cancelled_from_scheduling_tells_its_volunteers(
        self, db_session: AsyncSession
    ):
        # The event stands, so nothing else tells them their seat is gone.
        org_id = await _insert_org(db_session)
        shift_id, user_id = await _sheet(db_session, org_id, with_event=True)

        _shift, error = await SchedulingService(db_session).cancel_shift(
            shift_id, org_id, reason="Rained out"
        )

        assert error is None
        (notice,) = await _notices(db_session, org_id, "shift_cancelled")
        assert str(notice.recipient_id) == user_id
        # Only the sheet went. Telling them the event is off would be false.
        event = await _sheet_event(db_session, shift_id)
        assert event.is_cancelled is not True
        assert notice.subject == "Volunteer Seat Cancelled"
        assert notice.message.startswith(f"Your seat at {TITLE} on ")
        assert notice.message.endswith(
            "has been cancelled. The event itself is still on the calendar. "
            "Reason: Rained out"
        )

    async def test_a_cancelled_event_tells_each_volunteer_once(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, going = await _sheet(db_session, org_id, with_event=True)
        # On the sheet, but with no RSVP for the event's notice to reach.
        unanswered = await _second_volunteer(db_session, org_id, shift_id)
        event = await _sheet_event(db_session, shift_id)
        await _going(db_session, org_id, event, going)

        await EventService(db_session).cancel_event(
            event.id, org_id, "Rained out", send_notifications=True
        )

        by_event = await _notices(db_session, org_id, "event_cancellation")
        by_sheet = await _notices(db_session, org_id, "shift_cancelled")
        assert [str(notice.recipient_id) for notice in by_event] == [going]
        assert [str(notice.recipient_id) for notice in by_sheet] == [unanswered]

    async def test_an_event_cancelled_without_notices_still_tells_the_sheet(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, going = await _sheet(db_session, org_id, with_event=True)
        event = await _sheet_event(db_session, shift_id)
        await _going(db_session, org_id, event, going)

        await EventService(db_session).cancel_event(
            event.id, org_id, "Rained out", send_notifications=False
        )

        assert await _notices(db_session, org_id, "event_cancellation") == []
        (notice,) = await _notices(db_session, org_id, "shift_cancelled")
        assert str(notice.recipient_id) == going
        assert notice.subject == "Event Cancelled"
        assert "still on the calendar" not in notice.message

    async def test_a_cancelled_request_tells_each_volunteer_once(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, going = await _sheet(db_session, org_id, with_event=False)
        unanswered = await _second_volunteer(db_session, org_id, shift_id)
        request = await db_session.scalar(
            select(EventRequest).where(EventRequest.staffing_shift_id == shift_id)
        )
        assert request is not None
        shift = await _row(db_session, shift_id)
        event = Event(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            title=TITLE,
            event_type=EventType.PUBLIC_EDUCATION,
            start_datetime=shift.start_time,
            end_datetime=shift.end_time,
            created_by=going,
        )
        db_session.add(event)
        await db_session.flush()
        request.event_id = event.id
        await _going(db_session, org_id, event, going)

        told = await sync_calendar_event_cancelled(db_session, request, None)
        await sync_staffing_shift_cancelled(
            db_session, request, None, told_by_event=told
        )

        by_event = await _notices(db_session, org_id, "event_cancellation")
        by_sheet = await _notices(db_session, org_id, "shift_cancelled")
        assert told == [going]
        assert [str(notice.recipient_id) for notice in by_event] == [going]
        assert [str(notice.recipient_id) for notice in by_sheet] == [unanswered]

    async def test_a_sheet_with_no_event_is_cancelled_as_an_event(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, _ = await _sheet(db_session, org_id, with_event=False)

        _shift, error = await SchedulingService(db_session).cancel_shift(
            shift_id, org_id, reason="Rained out"
        )

        assert error is None
        (notice,) = await _notices(db_session, org_id, "shift_cancelled")
        assert notice.subject == "Event Cancelled"
        assert notice.message.startswith(f"{TITLE} on ")
        assert notice.message.endswith("has been cancelled. Reason: Rained out")

    async def test_a_duty_shift_is_cancelled_as_before(self, db_session: AsyncSession):
        org_id = await _insert_org(db_session)
        shift_id, _ = await _duty_shift(db_session, org_id)

        _shift, error = await SchedulingService(db_session).cancel_shift(
            shift_id, org_id
        )

        assert error is None
        (notice,) = await _notices(db_session, org_id, "shift_cancelled")
        assert notice.subject == "Shift Cancelled"
        assert notice.message.startswith("Your shift on ")


@pytest.mark.integration
class TestTheSignupConfirmation:
    async def test_a_volunteer_is_told_their_role_and_event(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, user_id = await _sheet(db_session, org_id, with_event=True)

        await SchedulingService(db_session)._notify_shift_assignment(
            shift_id, user_id, "volunteer", org_id, outreach_role="tour_guide"
        )
        await db_session.flush()

        (notice,) = await _notices(db_session, org_id, "shift_assignment")
        assert notice.subject == "New Event Assignment"
        assert notice.message.startswith(
            f"You are signed up as Tour Guide for {TITLE} on "
        )

    async def test_a_duty_assignment_reads_as_before(self, db_session: AsyncSession):
        org_id = await _insert_org(db_session)
        shift_id, user_id = await _duty_shift(db_session, org_id)

        await SchedulingService(db_session)._notify_shift_assignment(
            shift_id, user_id, "firefighter", org_id
        )
        await db_session.flush()

        (notice,) = await _notices(db_session, org_id, "shift_assignment")
        assert notice.subject == "New Shift Assignment"
        assert notice.message.startswith(
            "You have been assigned to the Firefighter position on the "
        )
        assert " shift (starts " in notice.message


@pytest.mark.integration
class TestTheEndSummary:
    async def test_a_sheets_summary_reports_recorded_time_and_promises_no_credit(
        self, db_session: AsyncSession
    ):
        # The sheet records from check-in; the event credits from its
        # scheduled start, and only where its type maps to a category.
        org_id = await _insert_org(db_session)
        user_id = await _insert_user(db_session, org_id=org_id)
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=-3 * 60,
            duration_minutes=120,
            is_finalized=True,
        )
        await db_session.execute(
            text("UPDATE shifts SET is_outreach = 1 WHERE id = :id"), {"id": shift_id}
        )
        await _insert_attendance(
            db_session, shift_id=shift_id, user_id=user_id, duration_minutes=150
        )
        await db_session.flush()

        await run_end_of_shift_summary(db_session)

        (notice,) = await _notices(db_session, org_id, "shift_summary")
        assert notice.subject.startswith("Event Summary — ")
        assert "Time recorded on the signup sheet: 2.5 hours." in notice.message
        assert "may differ from this figure" in notice.message
        assert "counts as" not in notice.message
        assert "Calls responded" not in notice.message
