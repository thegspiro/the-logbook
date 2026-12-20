"""An item that commits before a later item fails is not sent again."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from sqlalchemy.exc import OperationalError

from app.models.event import Event, RSVPStatus
from app.models.training import Shift, ShiftAttendance, ShiftCall
from app.models.user import Organization, User
from app.services import scheduled_tasks as st
from app.services.email_service import EmailService
from app.services.email_template_service import EmailTemplateService
from app.services.notification_rules import NotificationRuleResolver


@pytest.mark.parametrize(
    ("runner", "marker_field"),
    [
        (st.run_event_reminders, "custom_fields"),
        (st.run_post_shift_validation, "activities"),
        (st.run_end_of_shift_summary, "activities"),
    ],
)
async def test_later_db_failure_does_not_resend_a_committed_reminder(
    monkeypatch, runner, marker_field
):
    org = SimpleNamespace(id="org", settings={}, timezone="UTC")
    now = datetime.now(timezone.utc)
    users = [
        SimpleNamespace(
            id=f"user-{i}",
            display_name=f"Member {i}",
            first_name=f"Member {i}",
            preferred_name=None,
            email=f"member{i}@example.test",
            notification_preferences={},
            is_active=True,
        )
        for i in range(2)
    ]
    if runner is st.run_event_reminders:
        items = [
            SimpleNamespace(
                id=f"event-{user.id}",
                title=f"Event for {user.id}",
                reminder_target="going",
                reminder_schedule=[1],
                is_restricted=False,
                custom_fields={},
                start_datetime=now + timedelta(minutes=30),
                end_datetime=now + timedelta(minutes=60),
                event_type="social",
                location=None,
                location_obj=None,
                location_details=None,
                rsvps=[SimpleNamespace(user_id=user.id, status=RSVPStatus.GOING)],
            )
            for user in users
        ]
    else:
        items = [
            SimpleNamespace(
                id=f"shift-{user.id}",
                organization_id=org.id,
                activities={},
                shift_officer_id=user.id,
                apparatus_id=None,
                shift_date=now.date(),
                start_time=now - timedelta(hours=1),
                end_time=now - timedelta(minutes=30),
                is_finalized=runner is st.run_end_of_shift_summary,
                platoon="",
            )
            for user in users
        ]

    def execute(statement):
        column = statement.column_descriptions[0]
        model = column["entity"]
        ids = next(
            (
                value
                for value in statement.compile().params.values()
                if isinstance(value, list)
            ),
            [],
        )
        rows = []
        if model is Organization:
            rows = [org]
        elif model in (Event, Shift):
            rows = items
        elif model is User:
            rows = [user for user in users if user.id in ids]
        elif model is ShiftAttendance and column["expr"] is ShiftAttendance:
            shift_id = next(iter(statement.compile().params.values()))
            shift = next(item for item in items if item.id == shift_id)
            rows = [
                SimpleNamespace(user_id=shift.shift_officer_id, duration_minutes=30)
            ]
        elif model is ShiftCall:
            rows = [([user.id for user in users], "EMS")]
        result = MagicMock()
        result.scalars.return_value.all.return_value = rows
        result.all.return_value = rows
        return result

    # Model the transaction boundary: a failing marker write also rolls back
    # any earlier marker that was not separately committed.
    committed = [{}, {}]
    fail_next_second_write = True

    def commit():
        nonlocal fail_next_second_write
        pending = [getattr(item, marker_field) for item in items]
        if fail_next_second_write and pending[1] != committed[1]:
            fail_next_second_write = False
            raise OperationalError(
                "UPDATE delivery marker", {}, RuntimeError("write failed")
            )
        committed[:] = pending

    def rollback():
        for item, marker in zip(items, committed, strict=True):
            setattr(item, marker_field, marker)

    db = MagicMock()
    db.execute = AsyncMock(side_effect=execute)
    db.commit = AsyncMock(side_effect=commit)
    db.rollback = AsyncMock(side_effect=rollback)
    error_log = AsyncMock(return_value=True)
    event_send = AsyncMock(return_value=True)
    shift_send = AsyncMock(return_value=(1, 0))
    monkeypatch.setattr(st, "persist_task_error_log", error_log)
    monkeypatch.setattr(EmailService, "send_event_reminder", event_send)
    monkeypatch.setattr(EmailService, "send_email", shift_send)
    monkeypatch.setattr(EmailService, "can_send", True)
    monkeypatch.setattr(
        NotificationRuleResolver,
        "resolve",
        AsyncMock(return_value=SimpleNamespace(enabled=True, config=None)),
    )
    monkeypatch.setattr(
        EmailTemplateService, "is_switched_off", AsyncMock(return_value=False)
    )
    monkeypatch.setattr(
        EmailTemplateService,
        "render_stored_or_default",
        AsyncMock(return_value=("Validate", "<p>Validate</p>", "Validate")),
    )

    first_result = await runner(db)
    error_log.assert_awaited_once()
    db.rollback.assert_awaited_once()
    retry_result = await runner(db)

    if runner is st.run_event_reminders:
        recipients = [call.kwargs["to_email"] for call in event_send.await_args_list]
    else:
        recipients = [
            call.kwargs["to_emails"][0] for call in shift_send.await_args_list
        ]
    assert recipients == [users[0].email, users[1].email, users[1].email]
    assert first_result["total_emails_sent"] == retry_result["total_emails_sent"] == 1
