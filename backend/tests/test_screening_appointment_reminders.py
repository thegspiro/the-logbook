"""The reminders for a scheduled medical screening (owner, 2026-12-05).

A member whose screening is scheduled for tomorrow, in the department's
timezone, is emailed once per appointment date (pitfall #36), unless the
confirmation went out in the last 24 hours. One that missed that reminder is
emailed on the morning instead (owner, 2026-12-07). So is an applicant still in the
pipeline (owner, 2026-12-07), at their application address and with their
private physicals link. Never copied, never written to
message history, and naming no result.
"""

import json
import uuid
from datetime import date, datetime, time, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from loguru import logger
from sqlalchemy import func, select, text

from app.models.email_template import EmailTemplate, EmailTemplateType
from app.models.medical_screening import (
    ScreeningAppointmentReminderSend,
    ScreeningInfoPage,
    ScreeningRecord,
    ScreeningRequirement,
    ScreeningScheduleNotice,
    ScreeningStatus,
    ScreeningType,
)
from app.models.membership_pipeline import ProspectiveMember, ProspectStatus
from app.services.scheduled_tasks import TASK_INTERVALS_SECONDS, TASK_RUNNERS
from app.services.screening_appointment_reminder_service import (
    ScreeningAppointmentReminderService,
)

pytestmark = [pytest.mark.integration]

# Fixed so every comparison below is exact; the org's timezone is UTC.
TODAY = date(2026, 12, 5)
TOMORROW = TODAY + timedelta(days=1)
#: When the daily run fires: 06:20 on the department's clock.
RUN_AT = datetime.combine(TODAY, time(6, 20), tzinfo=timezone.utc)


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
def mailer(monkeypatch):
    send_email = AsyncMock(return_value=(1, 0))
    module = "app.services.screening_appointment_reminder_service"
    monkeypatch.setattr(
        f"{module}.EmailService", lambda org: SimpleNamespace(send_email=send_email)
    )
    monkeypatch.setattr(f"{module}.org_today", lambda org: TODAY)
    monkeypatch.setattr(f"{module}._org_now", lambda org: RUN_AT)
    return send_email


def _run_on(monkeypatch, day: date) -> None:
    """Move the department's calendar to ``day``, at the run's 06:20."""
    module = "app.services.screening_appointment_reminder_service"
    monkeypatch.setattr(f"{module}.org_today", lambda org: day)
    monkeypatch.setattr(
        f"{module}._org_now",
        lambda org: datetime.combine(day, time(6, 20), tzinfo=timezone.utc),
    )


async def _org(db, module_on: bool = True, tz: str = "UTC") -> str:
    org_id = _uid()
    settings = {"modules": {"medical_screening": module_on, "_user_configured": True}}
    await db.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, 'Dept', 'fire_department', :slug, :tz, :settings)"
        ),
        {
            "id": org_id,
            "slug": f"ar-{org_id[:8]}",
            "tz": tz,
            "settings": json.dumps(settings),
        },
    )
    return org_id


async def _member(db, org_id, status="active", prefs=None) -> str:
    member_id = _uid()
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status, notification_preferences) "
            "VALUES (:id, :org, :un, 'Jordan', 'Avery', :em, 'x', :status, :prefs)"
        ),
        {
            "id": member_id,
            "org": org_id,
            "un": f"m-{member_id[:8]}",
            "em": f"m-{member_id[:8]}@test.com",
            "status": status,
            "prefs": json.dumps(prefs) if prefs is not None else None,
        },
    )
    return member_id


async def _scene(
    db,
    on: date = TOMORROW,
    status: ScreeningStatus = ScreeningStatus.SCHEDULED,
    module_on: bool = True,
    member_kwargs=None,
    scheduled_time=None,
    tz: str = "UTC",
):
    org_id = await _org(db, module_on=module_on, tz=tz)
    member_id = await _member(db, org_id, **(member_kwargs or {}))
    requirement = ScreeningRequirement(
        id=_uid(),
        organization_id=org_id,
        name="Annual Physical",
        screening_type=ScreeningType.PHYSICAL_EXAM,
        frequency_months=12,
    )
    db.add(requirement)
    await db.flush()
    record = ScreeningRecord(
        id=_uid(),
        organization_id=org_id,
        requirement_id=requirement.id,
        user_id=member_id,
        screening_type=ScreeningType.PHYSICAL_EXAM,
        status=status,
        scheduled_date=on,
        scheduled_time=scheduled_time,
        notes="Hypertension follow-up",
    )
    db.add(record)
    # Committed (a savepoint release under the test fixture) so a reminder's
    # own rollback cannot take the setup with it.
    await db.commit()
    return SimpleNamespace(org_id=org_id, member_id=member_id, record_id=record.id)


async def _sends(db, record_id) -> int:
    return (
        await db.execute(
            select(func.count())
            .select_from(ScreeningAppointmentReminderSend)
            .where(ScreeningAppointmentReminderSend.screening_record_id == record_id)
        )
    ).scalar_one()


@pytest.mark.integration
class TestWhoIsReminded:
    async def test_tomorrows_scheduled_screening_is_reminded_once(
        self, db_session, mailer
    ):
        scene = await _scene(db_session)
        service = ScreeningAppointmentReminderService(db_session)

        first = await service.process_reminders(scene.org_id)
        second = await service.process_reminders(scene.org_id)

        assert first["reminders_sent"] == 1
        assert second["reminders_sent"] == 0
        assert mailer.await_count == 1
        assert await _sends(db_session, scene.record_id) == 1

    # Today is the day-of reminder's, below (owner, 2026-12-07).
    @pytest.mark.parametrize("days", [-1, 2, 7])
    async def test_only_tomorrow_is_reminded(self, db_session, mailer, days):
        scene = await _scene(db_session, on=TODAY + timedelta(days=days))

        await ScreeningAppointmentReminderService(db_session).process_reminders(
            scene.org_id
        )

        mailer.assert_not_awaited()

    async def test_a_screening_no_longer_scheduled_is_not(self, db_session, mailer):
        scene = await _scene(db_session, status=ScreeningStatus.COMPLETED)

        await ScreeningAppointmentReminderService(db_session).process_reminders(
            scene.org_id
        )

        mailer.assert_not_awaited()

    async def test_nothing_goes_out_with_the_module_off(self, db_session, mailer):
        scene = await _scene(db_session, module_on=False)

        await ScreeningAppointmentReminderService(db_session).process_reminders(
            scene.org_id
        )

        mailer.assert_not_awaited()

    async def test_a_member_who_muted_training_reminders_is_not_emailed(
        self, db_session, mailer
    ):
        scene = await _scene(
            db_session,
            member_kwargs={"prefs": {"email_kinds": {"training_reminders": False}}},
        )

        counts = await ScreeningAppointmentReminderService(
            db_session
        ).process_reminders(scene.org_id)

        mailer.assert_not_awaited()
        assert counts["skipped_opted_out"] == 1

    async def test_a_departed_member_is_not_emailed(self, db_session, mailer):
        scene = await _scene(db_session, member_kwargs={"status": "deceased"})

        await ScreeningAppointmentReminderService(db_session).process_reminders(
            scene.org_id
        )

        mailer.assert_not_awaited()

    async def test_a_life_member_marked_retired_is_not_emailed(
        self, db_session, mailer
    ):
        scene = await _scene(db_session)
        await db_session.execute(
            text("UPDATE users SET retired_on = :day WHERE id = :id"),
            {"day": date.today(), "id": scene.member_id},
        )
        await ScreeningAppointmentReminderService(db_session).process_reminders(
            scene.org_id
        )

        mailer.assert_not_awaited()

    async def test_a_confirmation_in_the_last_day_makes_it_redundant(
        self, db_session, mailer
    ):
        scene = await _scene(db_session)
        db_session.add(
            ScreeningScheduleNotice(
                organization_id=scene.org_id,
                screening_record_id=scene.record_id,
                scheduled_date=TOMORROW,
                sent_at=datetime.now(timezone.utc) - timedelta(hours=3),
            )
        )
        await db_session.commit()

        counts = await ScreeningAppointmentReminderService(
            db_session
        ).process_reminders(scene.org_id)

        mailer.assert_not_awaited()
        assert counts["skipped_recently_confirmed"] == 1

    async def test_an_older_confirmation_does_not(self, db_session, mailer):
        scene = await _scene(db_session)
        db_session.add(
            ScreeningScheduleNotice(
                organization_id=scene.org_id,
                screening_record_id=scene.record_id,
                scheduled_date=TOMORROW,
                sent_at=datetime.now(timezone.utc) - timedelta(days=10),
            )
        )
        await db_session.commit()

        await ScreeningAppointmentReminderService(db_session).process_reminders(
            scene.org_id
        )

        mailer.assert_awaited_once()

    async def test_a_switched_off_template_sends_nothing(self, db_session, mailer):
        scene = await _scene(db_session)
        db_session.add(_template(scene.org_id, is_active=False))
        await db_session.commit()

        await ScreeningAppointmentReminderService(db_session).process_reminders(
            scene.org_id
        )

        mailer.assert_not_awaited()
        assert await _sends(db_session, scene.record_id) == 0

    async def test_a_failed_send_is_retried_by_a_later_run(self, db_session, mailer):
        scene = await _scene(db_session)
        service = ScreeningAppointmentReminderService(db_session)
        mailer.return_value = (0, 1)

        failed = await service.process_reminders(scene.org_id)
        assert failed["errors"] == 1
        assert await _sends(db_session, scene.record_id) == 0

        mailer.return_value = (1, 0)
        retried = await service.process_reminders(scene.org_id)
        assert retried["reminders_sent"] == 1

    async def test_a_raised_send_is_logged_by_record_not_by_its_text(
        self, db_session, mailer
    ):
        """Pitfall #33: an exception's text can carry the address it refused."""
        scene = await _scene(db_session)
        mailer.side_effect = RuntimeError("refused <jordan.avery@test.com>")
        lines: list[str] = []
        sink = logger.add(lambda m: lines.append(str(m)), level="ERROR")
        try:
            counts = await ScreeningAppointmentReminderService(
                db_session
            ).process_reminders(scene.org_id)
        finally:
            logger.remove(sink)

        assert counts["errors"] == 1
        logged = "".join(lines)
        assert str(scene.record_id) in logged
        assert "RuntimeError" in logged
        assert "jordan.avery@test.com" not in logged


@pytest.mark.integration
class TestOnTheDay:
    """An appointment that missed its day-before reminder (owner, 2026-12-07)."""

    async def test_one_booked_after_yesterdays_run_is_reminded_that_morning(
        self, db_session, mailer
    ):
        scene = await _scene(db_session, on=TODAY)
        service = ScreeningAppointmentReminderService(db_session)

        first = await service.process_reminders(scene.org_id)
        second = await service.process_reminders(scene.org_id)

        assert first["day_of_sent"] == 1
        assert first["reminders_sent"] == 1
        assert second["reminders_sent"] == 0
        assert mailer.await_count == 1
        kwargs = mailer.await_args.kwargs
        assert kwargs["subject"] == "Reminder: your appointment is today"
        assert "Annual Physical" in kwargs["text_body"]
        assert "December 05, 2026" in kwargs["text_body"]
        assert "Hypertension" not in kwargs["text_body"]
        assert "db" not in kwargs
        assert not kwargs.get("cc_emails")
        assert not kwargs.get("bcc_emails")

    async def test_one_reminded_the_day_before_is_not_reminded_again(
        self, db_session, mailer, monkeypatch
    ):
        scene = await _scene(db_session, on=TOMORROW)
        service = ScreeningAppointmentReminderService(db_session)
        await service.process_reminders(scene.org_id)
        assert mailer.await_count == 1

        _run_on(monkeypatch, TOMORROW)
        on_the_day = await service.process_reminders(scene.org_id)

        assert on_the_day["reminders_sent"] == 0
        assert mailer.await_count == 1
        assert await _sends(db_session, scene.record_id) == 1

    async def test_a_confirmation_yesterday_still_gets_the_morning_reminder(
        self, db_session, mailer
    ):
        scene = await _scene(db_session, on=TODAY)
        db_session.add(
            ScreeningScheduleNotice(
                organization_id=scene.org_id,
                screening_record_id=scene.record_id,
                scheduled_date=TODAY,
                sent_at=datetime.combine(
                    TODAY - timedelta(days=1), time(14, 0), tzinfo=timezone.utc
                ),
            )
        )
        await db_session.commit()

        counts = await ScreeningAppointmentReminderService(
            db_session
        ).process_reminders(scene.org_id)

        assert counts["day_of_sent"] == 1

    async def test_an_evening_confirmation_is_yesterday_on_the_departments_clock(
        self, db_session, mailer
    ):
        """9 p.m. in New York is 02:00 UTC the next day: still yesterday there.

        The cutoff is the department's midnight, which is 05:00 UTC in
        December. Bound as a zoned value it would reach MySQL as 00:00 UTC
        and swallow this confirmation.
        """
        scene = await _scene(db_session, on=TODAY, tz="America/New_York")
        db_session.add(
            ScreeningScheduleNotice(
                organization_id=scene.org_id,
                screening_record_id=scene.record_id,
                scheduled_date=TODAY,
                sent_at=datetime.combine(TODAY, time(2, 0), tzinfo=timezone.utc),
            )
        )
        await db_session.commit()

        counts = await ScreeningAppointmentReminderService(
            db_session
        ).process_reminders(scene.org_id)

        assert counts["skipped_recently_confirmed"] == 0
        assert counts["day_of_sent"] == 1

    async def test_one_booked_this_morning_has_its_confirmation_instead(
        self, db_session, mailer
    ):
        scene = await _scene(db_session, on=TODAY)
        db_session.add(
            ScreeningScheduleNotice(
                organization_id=scene.org_id,
                screening_record_id=scene.record_id,
                scheduled_date=TODAY,
                sent_at=datetime.combine(TODAY, time(5, 0), tzinfo=timezone.utc),
            )
        )
        await db_session.commit()

        counts = await ScreeningAppointmentReminderService(
            db_session
        ).process_reminders(scene.org_id)

        mailer.assert_not_awaited()
        assert counts["skipped_recently_confirmed"] == 1

    async def test_an_appointment_already_under_way_is_not_reminded(
        self, db_session, mailer
    ):
        scene = await _scene(db_session, on=TODAY, scheduled_time=time(6, 0))

        counts = await ScreeningAppointmentReminderService(
            db_session
        ).process_reminders(scene.org_id)

        mailer.assert_not_awaited()
        assert counts["skipped_already_passed"] == 1
        assert await _sends(db_session, scene.record_id) == 0

    async def test_a_later_appointment_is_reminded_with_its_time(
        self, db_session, mailer
    ):
        scene = await _scene(db_session, on=TODAY, scheduled_time=time(9, 30))

        await ScreeningAppointmentReminderService(db_session).process_reminders(
            scene.org_id
        )

        assert "December 05, 2026 at 9:30 AM" in mailer.await_args.kwargs["text_body"]

    async def test_switching_it_off_leaves_the_day_before_reminder_on(
        self, db_session, mailer
    ):
        scene = await _scene(db_session, on=TODAY)
        tomorrow = await _scene(db_session, on=TOMORROW)
        for org_id in (scene.org_id, tomorrow.org_id):
            db_session.add(
                _template(
                    org_id,
                    template_type=EmailTemplateType.SCREENING_APPOINTMENT_DAY_OF,
                    is_active=False,
                )
            )
        await db_session.commit()
        service = ScreeningAppointmentReminderService(db_session)

        today_counts = await service.process_reminders(scene.org_id)
        tomorrow_counts = await service.process_reminders(tomorrow.org_id)

        assert today_counts["reminders_sent"] == 0
        assert await _sends(db_session, scene.record_id) == 0
        assert tomorrow_counts["reminders_sent"] == 1


@pytest.mark.integration
async def _applicant_scene(
    db,
    prospect_status: ProspectStatus = ProspectStatus.ACTIVE,
    carried_to_member: bool = False,
):
    """An applicant's screening scheduled for tomorrow.

    ``carried_to_member`` gives the record the new member's id beside the
    applicant's, as the transfer to membership does.
    """
    org_id = await _org(db)
    applicant = ProspectiveMember(
        id=_uid(),
        organization_id=org_id,
        first_name="Pat",
        last_name="Applicant",
        email="pat@applicant.test",
        status=prospect_status,
    )
    db.add(applicant)
    member_id = await _member(db, org_id) if carried_to_member else None
    record = ScreeningRecord(
        id=_uid(),
        organization_id=org_id,
        prospect_id=applicant.id,
        user_id=member_id,
        screening_type=ScreeningType.PHYSICAL_EXAM,
        status=ScreeningStatus.SCHEDULED,
        scheduled_date=TOMORROW,
    )
    db.add(record)
    await db.commit()
    return SimpleNamespace(
        org_id=org_id,
        applicant_id=applicant.id,
        member_id=member_id,
        record_id=record.id,
    )


class TestRunsInTheDepartmentsMorning:
    """The built-in loop starts a task when the backend starts, then every
    interval after; a once-a-day run fired at whatever hour the container came
    up, so the day-of reminder reached a morning appointment only if the
    backend happened to start before it. The task checks hourly and sends only
    in the department's morning."""

    async def test_an_afternoon_run_sends_nothing(
        self, db_session, mailer, monkeypatch
    ):
        scene = await _scene(db_session, on=TODAY)
        monkeypatch.setattr(
            "app.services.screening_appointment_reminder_service._org_now",
            lambda org: datetime.combine(TODAY, time(15, 0), tzinfo=timezone.utc),
        )

        counts = await ScreeningAppointmentReminderService(
            db_session
        ).process_reminders(scene.org_id)

        assert counts["reminders_sent"] == 0
        mailer.assert_not_awaited()

    async def test_the_first_morning_run_sends_it(
        self, db_session, mailer, monkeypatch
    ):
        scene = await _scene(db_session, on=TODAY)
        monkeypatch.setattr(
            "app.services.screening_appointment_reminder_service._org_now",
            lambda org: datetime.combine(TODAY, time(6, 0), tzinfo=timezone.utc),
        )

        counts = await ScreeningAppointmentReminderService(
            db_session
        ).process_reminders(scene.org_id)

        assert counts["day_of_sent"] == 1

    def test_it_is_checked_every_hour(self):
        assert TASK_INTERVALS_SECONDS["medical_screening_appointment_reminders"] == 3600


class TestApplicants:
    async def test_an_applicant_is_reminded_with_their_private_link(
        self, db_session, mailer
    ):
        scene = await _applicant_scene(db_session)

        counts = await ScreeningAppointmentReminderService(
            db_session
        ).process_reminders(scene.org_id)

        assert counts["reminders_sent"] == 1
        kwargs = mailer.await_args.kwargs
        assert kwargs["to_emails"] == ["pat@applicant.test"]
        assert "Hello Pat," in kwargs["text_body"]
        assert "/physicals/" in kwargs["html_body"]
        # The members' page needs a sign-in an applicant does not have.
        assert "/medical-screening/info" not in kwargs["html_body"]
        assert await _sends(db_session, scene.record_id) == 1

    @pytest.mark.parametrize(
        "status",
        [
            ProspectStatus.WITHDRAWN,
            ProspectStatus.REJECTED,
            ProspectStatus.INACTIVE,
            ProspectStatus.TRANSFERRED,
        ],
    )
    async def test_an_applicant_who_left_the_pipeline_is_not(
        self, db_session, mailer, status
    ):
        scene = await _applicant_scene(db_session, prospect_status=status)

        counts = await ScreeningAppointmentReminderService(
            db_session
        ).process_reminders(scene.org_id)

        mailer.assert_not_awaited()
        assert counts["reminders_sent"] == 0
        assert await _sends(db_session, scene.record_id) == 0

    async def test_a_record_carried_to_membership_reminds_the_member(
        self, db_session, mailer
    ):
        scene = await _applicant_scene(
            db_session,
            prospect_status=ProspectStatus.TRANSFERRED,
            carried_to_member=True,
        )

        await ScreeningAppointmentReminderService(db_session).process_reminders(
            scene.org_id
        )

        kwargs = mailer.await_args.kwargs
        assert kwargs["to_emails"] == [f"m-{scene.member_id[:8]}@test.com"]
        assert "/medical-screening/info" in kwargs["html_body"]


class TestTheEmail:
    async def test_names_the_requirement_and_date_and_nothing_clinical(
        self, db_session, mailer
    ):
        scene = await _scene(db_session)
        db_session.add(
            ScreeningInfoPage(
                id=_uid(), organization_id=scene.org_id, office_name="Northside Health"
            )
        )
        await db_session.commit()

        await ScreeningAppointmentReminderService(db_session).process_reminders(
            scene.org_id
        )

        kwargs = mailer.await_args.kwargs
        assert kwargs["subject"] == "Reminder: your appointment is tomorrow"
        assert "Annual Physical" in kwargs["text_body"]
        assert "December 06, 2026" in kwargs["text_body"]
        assert "Northside Health" in kwargs["text_body"]
        assert "/medical-screening/info" in kwargs["html_body"]
        for body in (kwargs["html_body"], kwargs["text_body"], kwargs["subject"]):
            assert "Hypertension" not in body
        assert "Annual Physical" not in kwargs["subject"]

    async def test_gives_the_appointment_time_when_one_is_set(self, db_session, mailer):
        scene = await _scene(db_session, scheduled_time=time(9, 30))

        await ScreeningAppointmentReminderService(db_session).process_reminders(
            scene.org_id
        )

        assert "December 06, 2026 at 9:30 AM" in mailer.await_args.kwargs["text_body"]

    async def test_is_never_copied_nor_written_to_history(self, db_session, mailer):
        scene = await _scene(db_session)
        db_session.add(
            _template(
                scene.org_id,
                default_cc=["chief@test.com"],
                default_bcc=["clerk@test.com"],
            )
        )
        await db_session.commit()

        await ScreeningAppointmentReminderService(db_session).process_reminders(
            scene.org_id
        )

        kwargs = mailer.await_args.kwargs
        assert "db" not in kwargs
        assert not kwargs.get("cc_emails")
        assert not kwargs.get("bcc_emails")


def _template(org_id: str, **fields) -> EmailTemplate:
    values = {
        "id": _uid(),
        "organization_id": org_id,
        "template_type": EmailTemplateType.SCREENING_APPOINTMENT_REMINDER,
        "name": "Medical Screening Appointment Reminder",
        "subject": "Tomorrow",
        "html_body": "<p>{{screening_name}}</p>",
        "is_active": True,
    }
    values.update(fields)
    return EmailTemplate(**values)


def test_the_task_is_registered():
    assert "medical_screening_appointment_reminders" in TASK_RUNNERS
