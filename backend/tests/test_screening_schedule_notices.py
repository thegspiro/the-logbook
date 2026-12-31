"""The "your screening is scheduled" email (owner decision 2026-12-02).

An officer recording a member's screening as scheduled for a date that has not
passed — or moving it to a new date — emails the member the date, the office
from the information page and a link to that page. Sent once per record and
date however often the save is retried (pitfall #36), never copied, never
written to message history, and naming no result.
"""

import json
import os
import uuid
from contextlib import contextmanager
from datetime import date, time, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from loguru import logger
from sqlalchemy import func, select, text

from app.api.v1.endpoints import medical_screening as ep
from app.models.audit import AuditLog
from app.models.email_template import EmailTemplate, EmailTemplateType
from app.models.medical_screening import (
    ScreeningInfoPage,
    ScreeningRecord,
    ScreeningRequirement,
    ScreeningScheduleNotice,
    ScreeningStatus,
    ScreeningType,
)
from app.schemas.medical_screening import (
    MyAppointmentSet,
    MyScreeningComplete,
    ScreeningRecordCreate,
    ScreeningRecordUpdate,
)
from app.services.screening_schedule_notice_service import (
    NoticeOutcome,
    ScheduleState,
    ScreeningScheduleNotices,
    schedule_notice_due,
)

# Fixed so every comparison below is exact; the org's timezone is UTC.
TODAY = date(2026, 12, 2)


def _uid() -> str:
    return str(uuid.uuid4())


def _record(**overrides) -> ScreeningRecord:
    fields = dict(
        id=_uid(),
        organization_id=_uid(),
        user_id=_uid(),
        screening_type=ScreeningType.PHYSICAL_EXAM,
        status=ScreeningStatus.SCHEDULED,
        scheduled_date=TODAY + timedelta(days=10),
    )
    fields.update(overrides)
    return ScreeningRecord(**fields)


@pytest.mark.unit
class TestWhenTheConfirmationIsDue:
    def test_a_new_scheduled_record_is_due(self):
        assert schedule_notice_due(_record(), None, TODAY) is True

    def test_today_counts_as_upcoming(self):
        assert schedule_notice_due(_record(scheduled_date=TODAY), None, TODAY) is True

    def test_a_past_appointment_recorded_afterwards_is_not(self):
        record = _record(scheduled_date=TODAY - timedelta(days=1))
        assert schedule_notice_due(record, None, TODAY) is False

    @pytest.mark.parametrize(
        "status",
        [ScreeningStatus.COMPLETED, ScreeningStatus.PASSED, ScreeningStatus.WAIVED],
    )
    def test_only_a_scheduled_status_is(self, status):
        assert schedule_notice_due(_record(status=status), None, TODAY) is False

    def test_a_record_without_a_date_is_not(self):
        assert schedule_notice_due(_record(scheduled_date=None), None, TODAY) is False

    def test_a_prospect_record_is_due(self):
        # Owner decision 2026-12-05: applicants are emailed too, with a private
        # link to the page. Until then this asserted the opposite.
        record = _record(user_id=None, prospect_id=_uid())
        assert schedule_notice_due(record, None, TODAY) is True

    def test_a_record_for_nobody_is_not(self):
        record = _record(user_id=None, prospect_id=None)
        assert schedule_notice_due(record, None, TODAY) is False

    def test_an_edit_that_leaves_status_and_date_alone_is_not(self):
        record = _record()
        before = ScheduleState("scheduled", record.scheduled_date)
        assert schedule_notice_due(record, before, TODAY) is False

    def test_a_new_date_is(self):
        record = _record()
        before = ScheduleState("scheduled", TODAY + timedelta(days=3))
        assert schedule_notice_due(record, before, TODAY) is True

    def test_changing_to_scheduled_is(self):
        record = _record()
        before = ScheduleState("pending_review", record.scheduled_date)
        assert schedule_notice_due(record, before, TODAY) is True


# --- Against the database ---------------------------------------------------


@pytest.fixture
def mailer(monkeypatch):
    send_email = AsyncMock(return_value=(1, 0))
    monkeypatch.setattr(
        "app.services.screening_schedule_notice_service.EmailService",
        lambda org: SimpleNamespace(send_email=send_email),
    )
    monkeypatch.setattr(
        "app.services.screening_schedule_notice_service.org_today",
        lambda org: TODAY,
    )
    return send_email


async def _org(db) -> str:
    org_id = _uid()
    settings = {"modules": {"medical_screening": True, "_user_configured": True}}
    await db.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, 'Dept', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {"id": org_id, "slug": f"sn-{org_id[:8]}", "settings": json.dumps(settings)},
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


async def _scene(db, member_kwargs=None, page=None, **record_kwargs):
    org_id = await _org(db)
    member_id = await _member(db, org_id, **(member_kwargs or {}))
    requirement = ScreeningRequirement(
        id=_uid(),
        organization_id=org_id,
        name="Annual Physical",
        screening_type=ScreeningType.PHYSICAL_EXAM,
        frequency_months=12,
    )
    db.add(requirement)
    if page is not None:
        db.add(ScreeningInfoPage(id=_uid(), organization_id=org_id, **page))
    await db.flush()
    fields = dict(
        id=_uid(),
        organization_id=org_id,
        requirement_id=requirement.id,
        user_id=member_id,
        screening_type=ScreeningType.PHYSICAL_EXAM,
        status=ScreeningStatus.SCHEDULED,
        scheduled_date=TODAY + timedelta(days=10),
        notes="Hypertension follow-up",
        result_summary="Prior BP 150/95",
    )
    fields.update(record_kwargs)
    record = ScreeningRecord(**fields)
    db.add(record)
    # Committed (a savepoint release under the test fixture) so a notice's own
    # claim handling cannot take the setup with it.
    await db.commit()
    return record


async def _notices(db, record_id) -> int:
    """Confirmations sent. A row with no ``sent_at`` is one held back."""
    return (
        await db.execute(
            select(func.count())
            .select_from(ScreeningScheduleNotice)
            .where(
                ScreeningScheduleNotice.screening_record_id == record_id,
                ScreeningScheduleNotice.sent_at.is_not(None),
            )
        )
    ).scalar_one()


@pytest.mark.integration
class TestTheConfirmation:
    async def test_a_new_scheduled_record_emails_the_member_once(
        self, db_session, mailer
    ):
        record = await _scene(db_session)
        notices = ScreeningScheduleNotices(db_session)

        assert await notices.notify(record) is NoticeOutcome.SENT
        mailer.assert_awaited_once()
        kwargs = mailer.await_args.kwargs
        assert kwargs["to_emails"] == [f"m-{str(record.user_id)[:8]}@test.com"]
        assert await _notices(db_session, record.id) == 1

    async def test_a_retried_save_sends_nothing_more(self, db_session, mailer):
        """Pitfall #36: the same save delivered twice is one email."""
        record = await _scene(db_session)
        notices = ScreeningScheduleNotices(db_session)

        assert await notices.notify(record) is NoticeOutcome.SENT
        assert await notices.notify(record) is NoticeOutcome.ALREADY_SENT
        assert mailer.await_count == 1
        assert await _notices(db_session, record.id) == 1

    async def test_rescheduling_confirms_the_new_date(self, db_session, mailer):
        record = await _scene(db_session)
        notices = ScreeningScheduleNotices(db_session)
        await notices.notify(record)

        before = ScheduleState.of(record)
        record.scheduled_date = TODAY + timedelta(days=20)
        await db_session.commit()

        assert await notices.notify(record, before) is NoticeOutcome.SENT
        assert mailer.await_count == 2
        # Only the date last confirmed is kept, so a move back to the first
        # date is confirmed again.
        assert await _notices(db_session, record.id) == 1

    async def test_moving_back_to_an_earlier_date_confirms_it_again(
        self, db_session, mailer
    ):
        """A -> B -> A: the member's last email said B, so A must go again."""
        first = TODAY + timedelta(days=10)
        record = await _scene(db_session, scheduled_date=first)
        notices = ScreeningScheduleNotices(db_session)
        await notices.notify(record)

        for on in (TODAY + timedelta(days=20), first):
            before = ScheduleState.of(record)
            record.scheduled_date = on
            await db_session.commit()
            assert await notices.notify(record, before) is NoticeOutcome.SENT

        assert mailer.await_count == 3
        assert await _notices(db_session, record.id) == 1

    async def test_leaving_scheduled_then_returning_on_the_same_date_confirms_it_again(
        self, db_session, mailer
    ):
        record = await _scene(db_session)
        notices = ScreeningScheduleNotices(db_session)
        await notices.notify(record)

        before = ScheduleState.of(record)
        record.status = ScreeningStatus.WAIVED
        await db_session.commit()
        assert await notices.notify(record, before) is NoticeOutcome.NOT_DUE
        assert await _notices(db_session, record.id) == 0

        before = ScheduleState.of(record)
        record.status = ScreeningStatus.SCHEDULED
        await db_session.commit()
        assert await notices.notify(record, before) is NoticeOutcome.SENT
        assert mailer.await_count == 2

    async def test_an_error_before_the_claim_keeps_an_earlier_confirmation(
        self, db_session, mailer, monkeypatch
    ):
        """Only a claim this call made may be released on an error."""
        record = await _scene(db_session)
        notices = ScreeningScheduleNotices(db_session)
        assert await notices.notify(record) is NoticeOutcome.SENT

        async def _broken(self, record):
            raise RuntimeError("lookup failed")

        monkeypatch.setattr(ScreeningScheduleNotices, "_screening_name", _broken)
        due_again = ScheduleState(
            status="pending", scheduled_date=record.scheduled_date
        )

        assert await notices.notify(record, due_again) is NoticeOutcome.FAILED
        assert await _notices(db_session, record.id) == 1
        assert record.scheduled_date == TODAY + timedelta(days=10)

    async def test_editing_notes_on_a_scheduled_record_sends_nothing(
        self, db_session, mailer
    ):
        record = await _scene(db_session)
        await ScreeningScheduleNotices(db_session).notify(record)
        mailer.reset_mock()
        before = ScheduleState.of(record)
        record.notes = "Bring glasses"
        await db_session.commit()

        result = await ScreeningScheduleNotices(db_session).notify(record, before)

        assert result is NoticeOutcome.NOT_DUE
        mailer.assert_not_awaited()

    async def test_the_email_names_the_requirement_and_date_and_no_result(
        self, db_session, mailer
    ):
        record = await _scene(db_session)

        await ScreeningScheduleNotices(db_session).notify(record)

        kwargs = mailer.await_args.kwargs
        assert "Annual Physical" in kwargs["html_body"]
        assert "December 12, 2026" in kwargs["html_body"]
        assert "/medical-screening/info" in kwargs["html_body"]
        for body in (kwargs["html_body"], kwargs["text_body"], kwargs["subject"]):
            assert "Hypertension" not in body
            assert "150/95" not in body
        assert "Annual Physical" not in kwargs["subject"]

    async def test_it_is_never_copied_nor_written_to_history(self, db_session, mailer):
        record = await _scene(db_session)
        db_session.add(
            EmailTemplate(
                id=_uid(),
                organization_id=record.organization_id,
                template_type=EmailTemplateType.SCREENING_SCHEDULED,
                name="Medical Screening Scheduled",
                subject="Scheduled",
                html_body="<p>{{screening_name}}</p>",
                is_active=True,
                default_cc=["chief@test.com"],
                default_bcc=["clerk@test.com"],
            )
        )
        await db_session.commit()

        await ScreeningScheduleNotices(db_session).notify(record)

        kwargs = mailer.await_args.kwargs
        assert "db" not in kwargs
        assert not kwargs.get("cc_emails")
        assert not kwargs.get("bcc_emails")

    async def test_the_office_from_the_information_page_is_included_escaped(
        self, db_session, mailer
    ):
        record = await _scene(
            db_session,
            page={
                "office_name": "Northside <Occupational> Health",
                "address_line1": "250 Hospital Drive",
                "city": "Anytown",
                "state": "CA",
                "zip_code": "90210",
                "phone": "555-0100",
            },
        )

        await ScreeningScheduleNotices(db_session).notify(record)

        kwargs = mailer.await_args.kwargs
        assert "Northside &lt;Occupational&gt; Health" in kwargs["html_body"]
        assert "<Occupational>" not in kwargs["html_body"]
        assert "Anytown, CA 90210" in kwargs["text_body"]
        assert "555-0100" in kwargs["text_body"]

    async def test_a_member_who_muted_training_reminders_is_not_emailed(
        self, db_session, mailer
    ):
        record = await _scene(
            db_session,
            member_kwargs={"prefs": {"email_kinds": {"training_reminders": False}}},
        )

        result = await ScreeningScheduleNotices(db_session).notify(record)

        assert result is NoticeOutcome.OPTED_OUT
        mailer.assert_not_awaited()
        assert await _notices(db_session, record.id) == 0

    async def test_a_departed_member_is_not_emailed(self, db_session, mailer):
        record = await _scene(db_session, member_kwargs={"status": "deceased"})

        result = await ScreeningScheduleNotices(db_session).notify(record)

        assert result is NoticeOutcome.NO_MEMBER
        mailer.assert_not_awaited()

    async def test_a_switched_off_template_sends_nothing(self, db_session, mailer):
        record = await _scene(db_session)
        db_session.add(
            EmailTemplate(
                id=_uid(),
                organization_id=record.organization_id,
                template_type=EmailTemplateType.SCREENING_SCHEDULED,
                name="Medical Screening Scheduled",
                subject="Scheduled",
                html_body="<p>x</p>",
                is_active=False,
            )
        )
        await db_session.commit()

        result = await ScreeningScheduleNotices(db_session).notify(record)

        assert result is NoticeOutcome.SWITCHED_OFF
        mailer.assert_not_awaited()

    async def test_a_failed_send_releases_the_claim_so_a_later_save_retries(
        self, db_session, mailer
    ):
        record = await _scene(db_session)
        notices = ScreeningScheduleNotices(db_session)
        mailer.return_value = (0, 1)

        assert await notices.notify(record) is NoticeOutcome.FAILED
        assert await _notices(db_session, record.id) == 0
        # The record stays readable: the endpoint builds its response from it.
        assert record.scheduled_date == TODAY + timedelta(days=10)

        mailer.return_value = (1, 0)
        assert await notices.notify(record) is NoticeOutcome.SENT
        assert await _notices(db_session, record.id) == 1

    async def test_an_error_while_sending_never_raises(self, db_session, mailer):
        record = await _scene(db_session)
        mailer.side_effect = RuntimeError("smtp down")

        result = await ScreeningScheduleNotices(db_session).notify(record)

        assert result is NoticeOutcome.FAILED
        assert await _notices(db_session, record.id) == 0

    async def test_an_error_while_sending_is_logged_by_record_not_by_its_text(
        self, db_session, mailer
    ):
        """Pitfall #33: an exception's text can carry the address it refused."""
        record = await _scene(db_session)
        mailer.side_effect = RuntimeError("refused <jordan.avery@test.com>")

        with _error_lines() as lines:
            await ScreeningScheduleNotices(db_session).notify(record)

        logged = "".join(lines)
        assert str(record.id) in logged
        assert "RuntimeError" in logged
        assert "jordan.avery@test.com" not in logged

    async def test_a_failed_forget_is_logged_by_record_not_by_its_text(
        self, db_session, mailer
    ):
        record = await _scene(db_session)
        record.status = ScreeningStatus.WAIVED
        notices = ScreeningScheduleNotices(db_session)
        notices._forget = AsyncMock(
            side_effect=RuntimeError("row for <jordan.avery@test.com>")
        )

        with _error_lines() as lines:
            await notices.withheld(record)

        logged = "".join(lines)
        assert str(record.id) in logged
        assert "RuntimeError" in logged
        assert "jordan.avery@test.com" not in logged


@contextmanager
def _error_lines():
    lines: list[str] = []
    sink = logger.add(lambda m: lines.append(str(m)), level="ERROR")
    try:
        yield lines
    finally:
        logger.remove(sink)


def _officer(org_id, user_id):
    grants = ["medical_screening.manage"]
    return SimpleNamespace(
        id=user_id,
        organization_id=org_id,
        username="officer",
        positions=[SimpleNamespace(permissions=grants)],
        roles=[SimpleNamespace(permissions=grants)],
        rank=None,
    )


@pytest.mark.integration
class TestTheRecordEndpointsSendIt:
    """The hook itself: create and update call the notifier after commit."""

    async def test_creating_a_scheduled_record_emails_the_member(
        self, db_session, mailer
    ):
        org_id = await _org(db_session)
        officer_id = await _member(db_session, org_id)
        member_id = await _member(db_session, org_id)
        await db_session.commit()

        await ep.create_record(
            data=ScreeningRecordCreate(
                user_id=member_id,
                screening_type="physical_exam",
                status="scheduled",
                scheduled_date=TODAY + timedelta(days=7),
            ),
            db=db_session,
            current_user=_officer(org_id, officer_id),
        )

        mailer.assert_awaited_once()
        assert mailer.await_args.kwargs["to_emails"] == [f"m-{member_id[:8]}@test.com"]

    async def test_an_update_moving_the_date_sends_and_a_notes_edit_does_not(
        self, db_session, mailer
    ):
        record = await _scene(db_session)
        await ScreeningScheduleNotices(db_session).notify(record)
        mailer.reset_mock()
        officer_id = await _member(db_session, str(record.organization_id))
        await db_session.commit()
        officer = _officer(str(record.organization_id), officer_id)

        await ep.update_record(
            record_id=str(record.id),
            data=ScreeningRecordUpdate(notes="Bring glasses"),
            db=db_session,
            current_user=officer,
        )
        mailer.assert_not_awaited()

        await ep.update_record(
            record_id=str(record.id),
            data=ScreeningRecordUpdate(scheduled_date=TODAY + timedelta(days=30)),
            db=db_session,
            current_user=officer,
        )
        mailer.assert_awaited_once()

    async def test_creating_with_notify_member_off_emails_nobody(
        self, db_session, mailer
    ):
        """An appointment the member booked themselves needs no confirmation."""
        org_id = await _org(db_session)
        officer_id = await _member(db_session, org_id)
        member_id = await _member(db_session, org_id)
        await db_session.commit()

        record = await ep.create_record(
            data=ScreeningRecordCreate(
                user_id=member_id,
                screening_type="physical_exam",
                status="scheduled",
                scheduled_date=TODAY + timedelta(days=7),
                notify_member=False,
            ),
            db=db_session,
            current_user=_officer(org_id, officer_id),
        )

        mailer.assert_not_awaited()
        assert record.scheduled_date == TODAY + timedelta(days=7)

    async def test_moving_the_date_with_notify_member_off_emails_nobody(
        self, db_session, mailer
    ):
        record = await _scene(db_session)
        officer_id = await _member(db_session, str(record.organization_id))
        await db_session.commit()

        updated = await ep.update_record(
            record_id=str(record.id),
            data=ScreeningRecordUpdate(
                scheduled_date=TODAY + timedelta(days=30), notify_member=False
            ),
            db=db_session,
            current_user=_officer(str(record.organization_id), officer_id),
        )

        mailer.assert_not_awaited()
        assert updated.scheduled_date == TODAY + timedelta(days=30)


def _self(record):
    return SimpleNamespace(
        id=str(record.user_id),
        organization_id=str(record.organization_id),
        username="member",
        positions=[],
        roles=[],
        rank=None,
    )


@pytest.mark.integration
class TestAMoveWithoutTheEmailForgetsTheOldConfirmation:
    """A save that moves the appointment without emailing leaves no stale row.

    MS2-23 keeps only the date last confirmed so that A -> B -> A emails A
    again. A move that skips the email (an officer's notify box unticked, a
    member's own booking with "email me" off, a member marking it done) must
    drop the old row too, or the move back finds it and reports
    already-sent while the member's last word was a different date.
    """

    async def test_an_officer_move_with_notify_off_then_back(self, db_session, mailer):
        first = TODAY + timedelta(days=400)
        record = await _scene(db_session, scheduled_date=first)
        assert await ScreeningScheduleNotices(db_session).notify(record) is (
            NoticeOutcome.SENT
        )
        officer_id = await _member(db_session, str(record.organization_id))
        await db_session.commit()
        officer = _officer(str(record.organization_id), officer_id)

        await ep.update_record(
            record_id=str(record.id),
            data=ScreeningRecordUpdate(
                scheduled_date=first + timedelta(days=4), notify_member=False
            ),
            db=db_session,
            current_user=officer,
        )
        assert await _notices(db_session, record.id) == 0

        await ep.update_record(
            record_id=str(record.id),
            data=ScreeningRecordUpdate(scheduled_date=first),
            db=db_session,
            current_user=officer,
        )
        assert mailer.await_count == 2

    async def test_a_members_own_move_without_the_email_then_back(
        self, db_session, mailer
    ):
        first = TODAY + timedelta(days=400)
        record = await _scene(db_session, scheduled_date=first)
        assert await ScreeningScheduleNotices(db_session).notify(record) is (
            NoticeOutcome.SENT
        )

        await ep.set_my_appointment(
            str(record.requirement_id),
            MyAppointmentSet(scheduled_date=first + timedelta(days=4), notify=False),
            db=db_session,
            current_user=_self(record),
        )
        assert await _notices(db_session, record.id) == 0

        officer_id = await _member(db_session, str(record.organization_id))
        await db_session.commit()
        await ep.update_record(
            record_id=str(record.id),
            data=ScreeningRecordUpdate(scheduled_date=first),
            db=db_session,
            current_user=_officer(str(record.organization_id), officer_id),
        )
        assert mailer.await_count == 2

    async def test_marking_it_done_forgets_the_confirmation(self, db_session, mailer):
        # The department's real date: marking done refuses a future visit.
        on = date.today()
        record = await _scene(db_session, scheduled_date=on)
        assert await ScreeningScheduleNotices(db_session).notify(record) is (
            NoticeOutcome.SENT
        )

        await ep.complete_my_screening(
            str(record.requirement_id),
            MyScreeningComplete(completed_date=on),
            db=db_session,
            current_user=_self(record),
        )

        assert await _notices(db_session, record.id) == 0

    async def test_an_edit_that_leaves_the_appointment_alone_keeps_it(
        self, db_session, mailer
    ):
        record = await _scene(db_session)
        assert await ScreeningScheduleNotices(db_session).notify(record) is (
            NoticeOutcome.SENT
        )
        officer_id = await _member(db_session, str(record.organization_id))
        await db_session.commit()

        await ep.update_record(
            record_id=str(record.id),
            data=ScreeningRecordUpdate(notes="Bring glasses", notify_member=False),
            db=db_session,
            current_user=_officer(str(record.organization_id), officer_id),
        )

        assert await _notices(db_session, record.id) == 1


@pytest.mark.integration
class TestAPlainSaveRetriesAnEmailThatNeverWent:
    """Owner decision 2026-12-22: a re-save retries while no notice row exists."""

    async def _edit_notes(self, db, record, **changes):
        officer_id = await _member(db, str(record.organization_id))
        await db.commit()
        await ep.update_record(
            record_id=str(record.id),
            data=ScreeningRecordUpdate(notes="Bring glasses", **changes),
            db=db,
            current_user=_officer(str(record.organization_id), officer_id),
        )

    async def test_after_a_failed_send(self, db_session, mailer):
        record = await _scene(db_session)
        mailer.return_value = (0, 1)
        assert await ScreeningScheduleNotices(db_session).notify(record) is (
            NoticeOutcome.FAILED
        )
        mailer.reset_mock()
        mailer.return_value = (1, 0)

        await self._edit_notes(db_session, record)
        await self._edit_notes(db_session, record)

        mailer.assert_awaited_once()
        assert await _notices(db_session, record.id) == 1

    async def test_not_for_an_appointment_already_past(self, db_session, mailer):
        record = await _scene(db_session, scheduled_date=TODAY - timedelta(days=1))

        await self._edit_notes(db_session, record)

        mailer.assert_not_awaited()

    async def test_not_where_the_officer_held_the_email_back(self, db_session, mailer):
        record = await _scene(db_session)
        await self._edit_notes(
            db_session,
            record,
            scheduled_date=TODAY + timedelta(days=30),
            notify_member=False,
        )

        await self._edit_notes(db_session, record)

        mailer.assert_not_awaited()

    async def test_a_held_back_email_is_not_counted_as_sent(self, db_session, mailer):
        """The day-before reminder skips a member emailed since; this one was not."""
        record = await _scene(db_session)
        await ScreeningScheduleNotices(db_session).withheld(record)

        sent_at = (
            await db_session.execute(
                select(ScreeningScheduleNotice.sent_at).where(
                    ScreeningScheduleNotice.screening_record_id == record.id
                )
            )
        ).scalar_one()
        assert sent_at is None


@pytest.mark.integration
class TestResend:
    """Owner decision 2026-12-22: send the notice and its link again."""

    async def _resend(self, db, record, org_id=None):
        org_id = org_id or str(record.organization_id)
        officer_id = await _member(db, org_id)
        await db.commit()
        await ep.resend_schedule_notice(
            record_id=str(record.id),
            db=db,
            current_user=_officer(org_id, officer_id),
        )
        return officer_id

    async def test_it_emails_the_same_appointment_again(self, db_session, mailer):
        record = await _scene(db_session)
        await ScreeningScheduleNotices(db_session).notify(record)
        on = record.scheduled_date

        officer_id = await self._resend(db_session, record)

        assert mailer.await_count == 2
        first, second = (call.kwargs for call in mailer.await_args_list)
        assert second["to_emails"] == first["to_emails"]
        assert second["html_body"] == first["html_body"]
        assert record.scheduled_date == on
        assert await _notices(db_session, record.id) == 1
        (event,) = (
            (
                await db_session.execute(
                    select(AuditLog).where(AuditLog.user_id == officer_id)
                )
            )
            .scalars()
            .all()
        )
        assert event.event_type == "medical_screening.schedule_notice_resent"
        assert event.event_data["record_id"] == str(record.id)

    async def test_an_email_held_back_can_be_sent(self, db_session, mailer):
        record = await _scene(db_session)
        await ScreeningScheduleNotices(db_session).withheld(record)

        await self._resend(db_session, record)

        mailer.assert_awaited_once()
        assert await _notices(db_session, record.id) == 1

    async def test_a_failed_resend_says_so_and_keeps_the_first_row(
        self, db_session, mailer
    ):
        record = await _scene(db_session)
        await ScreeningScheduleNotices(db_session).notify(record)
        mailer.return_value = (0, 1)

        with pytest.raises(HTTPException) as refused:
            await self._resend(db_session, record)

        assert refused.value.status_code == 502
        assert await _notices(db_session, record.id) == 1

    @pytest.mark.parametrize(
        "fields",
        [
            {"scheduled_date": TODAY - timedelta(days=1)},
            {"status": ScreeningStatus.PASSED},
        ],
    )
    async def test_a_past_or_finished_screening_is_refused(
        self, db_session, mailer, fields
    ):
        record = await _scene(db_session, **fields)

        with pytest.raises(HTTPException) as refused:
            await self._resend(db_session, record)

        assert refused.value.status_code == 409
        mailer.assert_not_awaited()

    async def test_a_member_who_muted_these_emails_is_named_as_the_reason(
        self, db_session, mailer
    ):
        record = await _scene(
            db_session, member_kwargs={"prefs": {"training_reminders": False}}
        )

        with pytest.raises(HTTPException) as refused:
            await self._resend(db_session, record)

        assert refused.value.status_code == 409
        assert "turned these emails off" in refused.value.detail
        mailer.assert_not_awaited()

    async def test_another_departments_record_is_not_found(self, db_session, mailer):
        record = await _scene(db_session)
        other = await _org(db_session)

        with pytest.raises(HTTPException) as refused:
            await self._resend(db_session, record, org_id=other)

        assert refused.value.status_code == 404
        mailer.assert_not_awaited()


@pytest.mark.unit
class TestATimeMakesItDueAgain:
    def test_a_new_time_on_the_same_day_is_due(self):
        record = _record(scheduled_time=time(9, 30))
        before = ScheduleState("scheduled", record.scheduled_date, time(8, 0))
        assert schedule_notice_due(record, before, TODAY) is True

    def test_the_same_time_is_not(self):
        record = _record(scheduled_time=time(9, 30))
        before = ScheduleState("scheduled", record.scheduled_date, time(9, 30))
        assert schedule_notice_due(record, before, TODAY) is False


@pytest.fixture
def invite_capture(mailer):
    """What the confirmation attached, read while the send is in progress.

    The invite is written to a temporary file for the length of the send and
    removed afterwards, so it has to be read inside the call.
    """
    seen = {}

    async def send(**kwargs):
        paths = kwargs.get("attachment_paths") or []
        seen["paths"] = list(paths)
        seen["bodies"] = [open(path, encoding="utf-8").read() for path in paths]
        return (1, 0)

    mailer.side_effect = send
    return seen


@pytest.mark.integration
class TestTheAppointmentTimeAndInvite:
    async def test_the_email_gives_the_time_and_attaches_a_timed_invite(
        self, db_session, mailer, invite_capture
    ):
        record = await _scene(
            db_session,
            scheduled_time=time(9, 30),
            page={"office_name": "Northside Health"},
        )

        assert await ScreeningScheduleNotices(db_session).notify(record) is (
            NoticeOutcome.SENT
        )

        kwargs = mailer.await_args.kwargs
        assert "December 12, 2026 at 9:30 AM" in kwargs["text_body"]
        assert kwargs["subject"].endswith("December 12, 2026 at 9:30 AM")
        assert [os.path.basename(p) for p in invite_capture["paths"]] == [
            "appointment.ics"
        ]
        ics = invite_capture["bodies"][0].replace("\r\n ", "")
        # The test organization's zone is UTC, so the wall clock is UTC too.
        assert "DTSTART:20261212T093000Z" in ics
        assert "LOCATION:Northside Health" in ics
        # Calendars are shared; the event never names the screening.
        assert "Annual Physical" not in ics
        assert "SUMMARY:Medical appointment" in ics

    async def test_without_a_time_the_invite_is_all_day(
        self, db_session, mailer, invite_capture
    ):
        record = await _scene(db_session)

        await ScreeningScheduleNotices(db_session).notify(record)

        assert "DTSTART;VALUE=DATE:20261212" in invite_capture["bodies"][0]
        assert "at " not in mailer.await_args.kwargs["subject"]

    async def test_the_invite_file_is_gone_after_the_send(
        self, db_session, mailer, invite_capture
    ):
        record = await _scene(db_session)

        await ScreeningScheduleNotices(db_session).notify(record)

        assert invite_capture["paths"]
        assert not any(os.path.exists(path) for path in invite_capture["paths"])

    async def test_moving_only_the_time_confirms_again(
        self, db_session, mailer, invite_capture
    ):
        record = await _scene(db_session, scheduled_time=time(9, 30))
        notices = ScreeningScheduleNotices(db_session)
        await notices.notify(record)

        before = ScheduleState.of(record)
        record.scheduled_time = time(13, 0)
        await db_session.commit()

        assert await notices.notify(record, before) is NoticeOutcome.SENT
        assert mailer.await_count == 2
        assert "DTSTART:20261212T130000Z" in invite_capture["bodies"][0]
        # The record keeps only the row for the appointment last confirmed.
        assert await _notices(db_session, record.id) == 1

    async def test_a_retry_at_the_same_time_sends_nothing_more(
        self, db_session, mailer, invite_capture
    ):
        record = await _scene(db_session, scheduled_time=time(9, 30))
        notices = ScreeningScheduleNotices(db_session)

        assert await notices.notify(record) is NoticeOutcome.SENT
        assert await notices.notify(record) is NoticeOutcome.ALREADY_SENT
        assert mailer.await_count == 1


@pytest.mark.integration
class TestATimeNeedsADate:
    async def test_creating_a_time_without_a_date_is_refused(self):
        with pytest.raises(ValueError, match="scheduled date"):
            ScreeningRecordCreate(
                user_id=_uid(),
                screening_type="physical_exam",
                scheduled_time=time(9, 30),
            )

    async def test_clearing_the_date_but_not_the_time_is_refused(
        self, db_session, mailer
    ):
        record = await _scene(db_session, scheduled_time=time(9, 30))
        officer_id = await _member(db_session, str(record.organization_id))
        await db_session.commit()

        with pytest.raises(HTTPException) as refused:
            await ep.update_record(
                record_id=str(record.id),
                data=ScreeningRecordUpdate(scheduled_date=None),
                db=db_session,
                current_user=_officer(str(record.organization_id), officer_id),
            )
        assert refused.value.status_code == 400
