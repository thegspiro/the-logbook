"""Scheduled jobs, leave and admin hours found wrong in the full review.

Each test states what a member or officer was told or credited, and failed
before the fix beside it (2026-12-23).
"""

import json
import uuid
from datetime import date, datetime, time, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select, text

from app.models.admin_hours import AdminHoursCategory, EventHourMapping
from app.models.email_template import EmailTemplate, EmailTemplateType
from app.models.event import Event
from app.models.leave_request import (
    LeaveDecisionRule,
    LeaveRequest,
    LeaveRequestStatus,
)
from app.models.notification import NotificationLog
from app.models.training import ShiftCompletionReport, TrainingWaiver
from app.models.user import MemberLeaveOfAbsence, Organization
from app.services import leave_workflow_notices as notices
from app.services import scheduled_tasks as tasks
from app.services.admin_hours_service import AdminHoursService
from app.services.leave_request_service import rule_sentence
from app.services.member_leave_service import MemberLeaveService
from tests.test_shift_scheduled_tasks import (
    _insert_attendance,
    _insert_org,
    _insert_shift,
    _insert_user,
)


def _uid() -> str:
    return str(uuid.uuid4())


async def _bells(db, user_id, category=None):
    query = select(NotificationLog).where(NotificationLog.recipient_id == user_id)
    if category:
        query = query.where(NotificationLog.category == category)
    return list((await db.execute(query)).scalars().all())


async def _report(db, org_id, officer, trainee, *, created_days, **fields):
    report = ShiftCompletionReport(
        id=_uid(),
        organization_id=org_id,
        officer_id=officer,
        trainee_id=trainee,
        shift_date=date.today() - timedelta(days=created_days),
        hours_on_shift=12,
        trainee_acknowledged=False,
        **fields,
    )
    db.add(report)
    await db.flush()
    report.created_at = datetime.now(timezone.utc) - timedelta(days=created_days)
    await db.flush()
    return report


def _email(result=(1, 0)):
    return patch(
        "app.services.email_service.EmailService.send_email",
        AsyncMock(return_value=result),
    )


@pytest.mark.unit
class TestWording:
    @pytest.mark.parametrize(
        ("days", "phrase"),
        [
            (-1, "overdue"),
            (0, "due today"),
            (1, "due tomorrow"),
            (3, "due in 3 days"),
        ],
    )
    def test_an_action_item_says_when_it_is_due(self, days, phrase):
        assert tasks._due_phrase(days) == phrase

    @pytest.mark.parametrize(
        ("minutes", "phrase"),
        [(1, "in 1 minute"), (119, "in 2 hours"), (47 * 60, "in 2 days")],
    )
    def test_time_to_an_event_is_the_nearest_unit(self, minutes, phrase):
        now = datetime(2026, 6, 1, 12, tzinfo=timezone.utc)
        assert (
            tasks._format_relative_time(now + timedelta(minutes=minutes), now) == phrase
        )

    @pytest.mark.parametrize("rule", list(LeaveDecisionRule))
    def test_one_approver_is_not_described_as_a_vote(self, rule):
        assert rule_sentence(rule, 1) == "The one approver decides it."

    def test_the_run_log_counts_what_the_per_department_jobs_report(self):
        assert tasks.result_activity_total({"task": "x", "total": 4}) == 4


@pytest.mark.integration
class TestTraineeReportFollowUp:
    async def test_the_wait_starts_when_the_report_was_approved(self, db_session):
        """A report reviewed after ten days was chased the next morning."""
        org_id = await _insert_org(db_session)
        officer = await _insert_user(db_session, org_id=org_id)
        trainee = await _insert_user(db_session, org_id=org_id)
        await _report(
            db_session,
            org_id,
            officer,
            trainee,
            created_days=10,
            review_status="approved",
            reviewed_at=datetime.now(timezone.utc) - timedelta(days=1),
        )
        with _email():
            await tasks.run_trainee_report_escalation(db_session)
        assert await _bells(db_session, trainee) == []

    async def test_a_trainee_who_has_left_is_not_chased(self, db_session):
        org_id = await _insert_org(db_session)
        officer = await _insert_user(db_session, org_id=org_id)
        trainee = await _insert_user(db_session, org_id=org_id, status="inactive")
        await _report(
            db_session,
            org_id,
            officer,
            trainee,
            created_days=10,
            review_status="approved",
        )
        with _email() as send:
            await tasks.run_trainee_report_escalation(db_session)
        assert send.await_count == 0
        assert await _bells(db_session, officer) == []

    async def test_the_officer_is_told_how_long_it_has_waited(self, db_session):
        org_id = await _insert_org(db_session)
        officer = await _insert_user(db_session, org_id=org_id)
        trainee = await _insert_user(db_session, org_id=org_id)
        await _report(
            db_session,
            org_id,
            officer,
            trainee,
            created_days=10,
            review_status="approved",
        )
        with _email():
            await tasks.run_trainee_report_escalation(db_session)
        [bell] = await _bells(db_session, officer)
        assert "you filed" not in bell.message
        assert "waiting at least 7 days" in bell.message


@pytest.mark.integration
class TestEndOfShiftSummary:
    async def _worked(self, db, org_id, user_id):
        shift_id, _, _ = await _insert_shift(
            db,
            org_id=org_id,
            start_offset_minutes=-13 * 60,
            is_finalized=True,
        )
        await _insert_attendance(db, shift_id=shift_id, user_id=user_id)
        return shift_id

    async def test_a_draft_report_is_not_announced(self, db_session):
        """Close-out drafts a report for each trainee, and the summary asked
        them to acknowledge one they could not open."""
        org_id = await _insert_org(db_session)
        officer = await _insert_user(db_session, org_id=org_id)
        trainee = await _insert_user(db_session, org_id=org_id)
        shift_id = await self._worked(db_session, org_id, trainee)
        await _report(
            db_session,
            org_id,
            officer,
            trainee,
            created_days=0,
            review_status="draft",
            shift_id=shift_id,
        )
        with _email():
            await tasks.run_end_of_shift_summary(db_session)
        [bell] = await _bells(db_session, trainee, "shift_summary")
        assert "completion report" not in bell.message

    async def test_an_outreach_email_says_the_time_is_not_shift_hours(self, db_session):
        org_id = await _insert_org(db_session)
        member = await _insert_user(db_session, org_id=org_id)
        shift_id = await self._worked(db_session, org_id, member)
        await db_session.execute(
            text("UPDATE shifts SET is_outreach = 1 WHERE id = :id"), {"id": shift_id}
        )
        with (
            _email() as send,
            patch(
                "app.services.email_service.EmailService.can_send",
                new=True,
            ),
        ):
            await tasks.run_end_of_shift_summary(db_session)
        body = send.await_args.kwargs
        for part in (body["html_body"], body["text_body"]):
            assert "These are not shift hours" in part
            assert "Calls" not in part


@pytest.mark.integration
class TestEventReminderWindow:
    async def test_a_week_ahead_reminder_goes_out_on_its_day(self, db_session):
        """It is due at the reminder time seven days before, which for a late
        event is more than 168 hours ahead, so it waited for the event's own
        hour."""
        org_id = await _insert_org(
            db_session,
            settings_json=json.dumps(
                {"events": {"defaults": {"default_reminder_time": "00:00"}}}
            ),
        )
        await db_session.execute(
            text("UPDATE organizations SET timezone = 'UTC' WHERE id = :id"),
            {"id": org_id},
        )
        member = await _insert_user(db_session, org_id=org_id)
        day = datetime.now(timezone.utc).date() + timedelta(days=7)
        start = datetime.combine(day, time(23, 59, 59), tzinfo=timezone.utc)
        event = Event(
            id=_uid(),
            organization_id=org_id,
            title="Banquet",
            event_type="social",
            start_datetime=start,
            end_datetime=start + timedelta(hours=1),
            send_reminders=True,
            reminder_schedule=[168],
            reminder_target="all",
            created_by=member,
        )
        db_session.add(event)
        await db_session.commit()
        with _email():
            await tasks.run_event_reminders(db_session)
        await db_session.refresh(event)
        assert (event.custom_fields or {}).get("reminders_sent") == [168]


@pytest.mark.integration
class TestSeriesEndReminder:
    async def _series(self, db, title="Drill"):
        org_id = await _insert_org(db)
        owner = await _insert_user(db, org_id=org_id)
        start = datetime.now(timezone.utc) + timedelta(days=5)
        db.add(
            Event(
                id=_uid(),
                organization_id=org_id,
                title=title,
                event_type="training",
                start_datetime=start,
                end_datetime=start + timedelta(hours=2),
                is_recurring=True,
                recurrence_pattern="weekly",
                recurrence_end_date=start + timedelta(days=60),
                created_by=owner,
            )
        )
        await db.commit()
        return org_id, owner

    async def test_a_switched_off_email_is_not_sent(self, db_session):
        """Switching the template off sent the built-in wording instead."""
        org_id, owner = await self._series(db_session)
        db_session.add(
            EmailTemplate(
                id=_uid(),
                organization_id=org_id,
                template_type=EmailTemplateType.SERIES_END_REMINDER,
                name="Series ending",
                subject="s",
                html_body="h",
                is_active=False,
            )
        )
        await db_session.commit()
        with _email() as send:
            await tasks.run_series_end_reminders(db_session)
        assert send.await_count == 0
        assert len(await _bells(db_session, owner)) == 1

    async def test_the_title_is_escaped_in_the_built_in_email(self, db_session):
        await self._series(db_session, title="<b>Drill</b>")
        with _email() as send:
            await tasks.run_series_end_reminders(db_session)
        assert "<b>Drill</b>" not in send.await_args.kwargs["html_body"]
        assert "&lt;b&gt;Drill" in send.await_args.kwargs["html_body"]


@pytest.mark.integration
class TestAutoCheckout:
    async def test_a_failure_reaches_the_error_monitor(self, db_session):
        org_id = await _insert_org(db_session)
        await _insert_shift(
            db_session, org_id=org_id, start_offset_minutes=-60, duration_minutes=59
        )
        await db_session.commit()
        with (
            patch.object(db_session, "commit", AsyncMock(side_effect=OSError("down"))),
            patch.object(tasks, "persist_task_error_log", AsyncMock()) as logged,
        ):
            await tasks.run_shift_auto_checkout(db_session)
        assert org_id in [call.args[0] for call in logged.await_args_list]


@pytest.mark.integration
class TestLeave:
    async def _leave(self, db, org_id, user_id, **fields):
        return await MemberLeaveService(db).create_leave(
            organization_id=org_id,
            user_id=user_id,
            start_date=date(2027, 1, 1),
            end_date=date(2027, 3, 31),
            **fields,
        )

    async def test_the_waiver_follows_a_corrected_type_and_reason(self, db_session):
        """The waiver kept the reason the officer had corrected."""
        org_id = await _insert_org(db_session)
        member = await _insert_user(db_session, org_id=org_id)
        leave = await self._leave(
            db_session, org_id, member, leave_type="medical", reason="Knee surgery"
        )
        await MemberLeaveService(db_session).update_leave(
            org_id, str(leave.id), leave_type="personal", reason=None
        )
        waiver = await db_session.get(TrainingWaiver, leave.linked_training_waiver_id)
        assert waiver.waiver_type.value == "personal"
        assert waiver.reason == "Auto-created from leave of absence"

    async def test_an_ended_leave_does_not_gain_a_waiver(self, db_session):
        org_id = await _insert_org(db_session)
        member = await _insert_user(db_session, org_id=org_id)
        leave = await self._leave(
            db_session,
            org_id,
            member,
            leave_type="personal",
            exempt_from_training_waiver=True,
        )
        service = MemberLeaveService(db_session)
        await service.update_leave(org_id, str(leave.id), active=False)
        await service.update_leave(
            org_id, str(leave.id), exempt_from_training_waiver=False
        )
        waivers = await db_session.execute(
            select(TrainingWaiver).where(TrainingWaiver.user_id == member)
        )
        assert waivers.scalars().all() == []

    async def _open_leave(self, db, org_id, user_id, end=None):
        db.add(
            MemberLeaveOfAbsence(
                id=_uid(),
                organization_id=org_id,
                user_id=user_id,
                leave_type="personal",
                start_date=date(2026, 1, 1),
                end_date=end,
                active=True,
            )
        )
        await db.flush()

    async def test_the_digest_leaves_out_members_who_have_gone(self, db_session):
        org_id = await _insert_org(db_session)
        gone = await _insert_user(
            db_session, org_id=org_id, status="dropped_voluntary", first_name="Gone"
        )
        away = await _insert_user(
            db_session, org_id=org_id, status="leave", first_name="Away"
        )
        for user_id in (gone, away):
            await self._open_leave(db_session, org_id, user_id)
        org = await db_session.get(Organization, org_id)
        officer = type("Officer", (), {"id": "o", "display_name": "O"})()
        with (
            patch.object(notices, "_officers", AsyncMock(return_value=[officer])),
            patch.object(notices, "_send", AsyncMock(return_value=True)) as send,
        ):
            await notices.send_open_ended_leave_digest(db_session, org)
        listed = send.await_args.args[5]["leaves_text"]
        assert "Away" in listed
        assert "Gone" not in listed

    async def test_a_member_on_leave_is_reminded_it_is_ending(self, db_session):
        """Their account says On Leave, and the reminder skipped it."""
        org_id = await _insert_org(db_session)
        away = await _insert_user(db_session, org_id=org_id, status="leave")
        await self._open_leave(
            db_session, org_id, away, end=date.today() + timedelta(days=3)
        )
        org = await db_session.get(Organization, org_id)
        with patch.object(notices, "_send", AsyncMock(return_value=True)) as send:
            await notices.send_leave_ending_reminders(db_session, org)
        assert [str(call.args[2].id) for call in send.await_args_list] == [away]

    async def test_a_request_made_in_the_evening_is_counted_from_that_day(
        self, db_session
    ):
        """9 PM in New York is the next day in UTC, so a wait read a day short."""
        org_id = await _insert_org(db_session)
        member = await _insert_user(db_session, org_id=org_id)
        request = LeaveRequest(
            id=_uid(),
            organization_id=org_id,
            user_id=member,
            leave_type="personal",
            start_date=date(2027, 3, 1),
            end_date=date(2027, 3, 31),
            status=LeaveRequestStatus.PENDING,
            decision_rule=LeaveDecisionRule.ANY,
        )
        db_session.add(request)
        await db_session.flush()
        request.created_at = datetime(2027, 1, 5, 2, 0, tzinfo=timezone.utc)
        await db_session.flush()
        org = await db_session.get(Organization, org_id)
        with (
            patch.object(
                notices, "resolve_org_today", AsyncMock(return_value=date(2027, 1, 7))
            ),
            patch.object(
                notices.LeaveRequestService,
                "waiting_on_ids",
                AsyncMock(return_value=set()),
            ) as asked,
        ):
            await notices.send_request_reminders(db_session, org)
        assert asked.await_count == 1


@pytest.mark.integration
class TestAdminHours:
    async def test_a_mapping_to_a_switched_off_category_is_not_in_effect(
        self, db_session
    ):
        org_id = await _insert_org(db_session)
        category = AdminHoursCategory(
            id=_uid(), organization_id=org_id, name="Outreach", is_active=False
        )
        db_session.add(category)
        await db_session.flush()
        db_session.add(
            EventHourMapping(
                id=_uid(),
                organization_id=org_id,
                event_type="public_education",
                admin_hours_category_id=category.id,
                percentage=100,
            )
        )
        await db_session.flush()
        [mapping] = await AdminHoursService(db_session).list_event_hour_mappings(org_id)
        assert mapping["in_effect"] is False
        assert "switched off" in mapping["not_in_effect_reason"]

    async def test_rows_at_one_time_are_paged_without_repeats(self, db_session):
        org_id = await _insert_org(db_session)
        with patch.object(db_session, "execute", AsyncMock()) as execute:
            execute.return_value.scalar = lambda: 0
            execute.return_value.all = lambda: []
            service = AdminHoursService(db_session)
            await service.list_my_entries("u", org_id)
            await service.list_all_entries(org_id)
        ordered = [
            str(call.args[0]).split("ORDER BY")[1].split("LIMIT")[0]
            for call in execute.await_args_list
            if "ORDER BY" in str(call.args[0])
        ]
        assert len(ordered) == 2
        assert all("admin_hours_entries.id" in clause for clause in ordered)
