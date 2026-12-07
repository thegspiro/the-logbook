"""What is sent about a community outreach signup sheet says "event".

Owner decisions, 2026-12-07. Pinned:

* the wording for a duty shift is the text those messages always carried;
* an outreach sheet is named by its event, and knows whether that event
  exists yet;
* a sheet whose event exists sends no shift reminder and no shift
  cancellation notice, because the event sends both to the same volunteers;
* a sheet whose request has no event yet still sends them, worded as an
  event;
* a duty shift's reminder, cancellation and assignment notices are unchanged;
* a signup on a sheet is confirmed by role and event;
* the shift email templates read "event", name it and name an event lead on
  a sheet, and read as before on a duty shift.
"""

import re
import uuid

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.event import Event, EventType
from app.models.event_request import EventRequest, EventRequestStatus
from app.models.notification import NotificationLog
from app.models.training import Shift
from app.services import email_template_service as templates
from app.services.scheduled_tasks import run_shift_reminders
from app.services.scheduling_service import SchedulingService
from app.services.shift_wording import DUTY, ShiftWording, shift_wording
from tests.test_shift_scheduled_tasks import (
    _insert_assignment,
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
    has_event=True,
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


async def _sheet(db: AsyncSession, org_id: str, *, with_event: bool) -> tuple[str, str]:
    """An outreach sheet starting in 30 minutes with one volunteer on it."""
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

        assert (wording.title, wording.has_event, wording.noun) == (
            TITLE,
            True,
            "event",
        )

    async def test_a_sheet_whose_request_has_no_event_yet(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, _ = await _sheet(db_session, org_id, with_event=False)

        wording = await shift_wording(db_session, await _row(db_session, shift_id))

        assert (wording.title, wording.has_event) == (TITLE, False)


@pytest.mark.integration
class TestTheReminder:
    async def test_a_sheet_with_an_event_leaves_it_to_the_event(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        await _sheet(db_session, org_id, with_event=True)

        await run_shift_reminders(db_session)

        assert await _notices(db_session, org_id, "shift_reminder") == []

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


@pytest.mark.integration
class TestTheCancellation:
    async def test_a_sheet_with_an_event_leaves_it_to_the_event(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        shift_id, _ = await _sheet(db_session, org_id, with_event=True)

        _shift, error = await SchedulingService(db_session).cancel_shift(
            shift_id, org_id, reason="Rained out"
        )

        assert error is None
        assert await _notices(db_session, org_id, "shift_cancelled") == []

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
