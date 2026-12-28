"""`POST /email-templates/schedule` refuses the private status-link emails.

The applicant and event-requester status-link emails carry a link built for
one record when they are sent (``{{status_url}}``). Scheduled by hand there
is no record, so the email went out with an empty link. They are sent only by
the action that has the record (Devin review on #5193). The guard reads the
*resolved* template's type, as the never-copied guard does, because the send
task prefers ``template_id`` over the declared type.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.api.v1.endpoints import email_templates as email_templates_ep
from app.core.config import settings
from app.core.utils import generate_uuid
from app.models.audit import AuditLog
from app.models.email_template import (
    EmailTemplate,
    EmailTemplateType,
    ScheduledEmail,
    ScheduledEmailStatus,
)
from app.schemas.email_template import ScheduledEmailCreate
from app.services import scheduled_tasks
from app.services.email_service import EmailService
from app.services.email_template_service import ALWAYS_SENT_TYPES

pytestmark = pytest.mark.integration


@pytest.fixture
def officer(setup_org_and_admin):
    org_id, admin_id = setup_org_and_admin
    return SimpleNamespace(
        id=admin_id, organization_id=org_id, username=f"admin-{org_id[:8]}"
    )


def _body(template_type, **overrides):
    fields = dict(
        template_type=template_type.value,
        to_emails=["requester@example.com"],
        context={},
        scheduled_at=datetime.now(timezone.utc) + timedelta(hours=1),
    )
    fields.update(overrides)
    return ScheduledEmailCreate(**fields)


class TestStatusLinkEmailsCannotBeScheduled:
    @pytest.mark.parametrize(
        "template_type",
        [
            EmailTemplateType.EVENT_REQUEST_STATUS_LINK,
            EmailTemplateType.APPLICATION_STATUS_LINK,
        ],
    )
    async def test_a_status_link_type_is_refused(
        self, db_session, officer, template_type
    ):
        with pytest.raises(HTTPException) as exc_info:
            await email_templates_ep.schedule_email(
                _body(template_type), db=db_session, current_user=officer
            )

        assert exc_info.value.status_code == 400
        assert "cannot be scheduled" in exc_info.value.detail
        assert (
            await db_session.execute(select(ScheduledEmail))
        ).scalars().first() is None

    async def test_a_status_link_template_id_is_refused_under_another_type(
        self, db_session, officer
    ):
        template_id = generate_uuid()
        db_session.add(
            EmailTemplate(
                id=template_id,
                organization_id=officer.organization_id,
                template_type=EmailTemplateType.EVENT_REQUEST_STATUS_LINK,
                name="Event Request Status Link",
                subject="Your request",
                html_body="<p>{{status_url}}</p>",
                is_active=True,
            )
        )
        await db_session.commit()

        with pytest.raises(HTTPException) as exc_info:
            await email_templates_ep.schedule_email(
                _body(EmailTemplateType.CUSTOM, template_id=template_id),
                db=db_session,
                current_user=officer,
            )

        assert exc_info.value.status_code == 400
        assert "cannot be scheduled" in exc_info.value.detail

    async def test_an_ordinary_custom_email_still_schedules(self, db_session, officer):
        scheduled = await email_templates_ep.schedule_email(
            _body(EmailTemplateType.CUSTOM), db=db_session, current_user=officer
        )

        assert scheduled.id


class TestCredentialEmailsCannotBeScheduled:
    """A password-reset, login or ballot email carries a link its sender
    builds. Scheduled by hand, the link was whatever the request's ``context``
    said, so a settings officer could send a genuine department email that led
    to an address of their own (security review ADV3-1)."""

    @pytest.mark.parametrize("template_type", sorted(ALWAYS_SENT_TYPES))
    async def test_a_credential_type_is_refused(
        self, db_session, officer, template_type
    ):
        with pytest.raises(HTTPException) as exc_info:
            await email_templates_ep.schedule_email(
                _body(template_type, context={"reset_url": "https://evil.example"}),
                db=db_session,
                current_user=officer,
            )

        assert exc_info.value.status_code == 400
        assert "cannot be scheduled" in exc_info.value.detail

    async def test_a_value_inserted_as_markup_is_refused(self, db_session, officer):
        with pytest.raises(HTTPException) as exc_info:
            await email_templates_ep.schedule_email(
                _body(
                    EmailTemplateType.CUSTOM,
                    context={"message_html": "<a href='https://evil.example'>x</a>"},
                ),
                db=db_session,
                current_user=officer,
            )

        assert exc_info.value.status_code == 400
        assert "message_html" in exc_info.value.detail

    async def test_one_already_queued_is_not_sent(
        self, db_session, officer, monkeypatch
    ):
        row, sent = await self._run_queued(
            db_session,
            officer,
            monkeypatch,
            template_type=EmailTemplateType.PASSWORD_RESET,
            context={"reset_url": "https://evil.example"},
        )

        assert sent == []
        assert row.status == ScheduledEmailStatus.CANCELLED

    async def test_one_already_queued_with_markup_is_not_sent(
        self, db_session, officer, monkeypatch
    ):
        row, sent = await self._run_queued(
            db_session,
            officer,
            monkeypatch,
            template_type=EmailTemplateType.CUSTOM,
            template_id=await self._custom_template(db_session, officer),
            context={"message_html": "<a href='https://evil.example'>x</a>"},
        )

        assert sent == []
        assert row.status == ScheduledEmailStatus.CANCELLED

    async def test_an_unused_fallback_type_does_not_stop_an_allowed_template(
        self, db_session, officer, monkeypatch
    ):
        """The endpoint accepts this by the named template, so the worker must
        not then cancel it over a type it never uses."""
        row, sent = await self._run_queued(
            db_session,
            officer,
            monkeypatch,
            template_type=EmailTemplateType.WELCOME,
            template_id=await self._custom_template(db_session, officer),
            context={},
        )

        assert len(sent) == 1
        assert row.status == ScheduledEmailStatus.SENT

    @staticmethod
    async def _custom_template(db_session, officer) -> str:
        template_id = generate_uuid()
        db_session.add(
            EmailTemplate(
                id=template_id,
                organization_id=officer.organization_id,
                template_type=EmailTemplateType.CUSTOM,
                name="Notice",
                subject="Notice",
                html_body="<p>Drill on Tuesday</p>",
                is_active=True,
            )
        )
        await db_session.commit()
        return template_id

    @staticmethod
    async def _run_queued(db_session, officer, monkeypatch, **fields):
        sent = []

        async def _send(self, *args, **kwargs):
            sent.append(kwargs)
            return 1, 0

        monkeypatch.setattr(EmailService, "send_email", _send)
        monkeypatch.setattr(settings, "EMAIL_ENABLED", True)
        row = ScheduledEmail(
            id=generate_uuid(),
            organization_id=officer.organization_id,
            to_emails=["member@example.com"],
            scheduled_at=datetime.now(timezone.utc) - timedelta(minutes=5),
            status=ScheduledEmailStatus.PENDING,
            created_by=officer.id,
            **fields,
        )
        db_session.add(row)
        await db_session.commit()
        await scheduled_tasks.run_scheduled_emails(db_session)
        await db_session.refresh(row)
        return row, sent


class TestSchedulingIsAudited:
    async def test_who_scheduled_what_is_recorded_without_the_addresses(
        self, db_session, officer
    ):
        scheduled = await email_templates_ep.schedule_email(
            _body(EmailTemplateType.CUSTOM), db=db_session, current_user=officer
        )

        entry = (
            (
                await db_session.execute(
                    select(AuditLog).where(
                        AuditLog.event_type == "scheduled_email_created"
                    )
                )
            )
            .scalars()
            .one()
        )
        assert entry.user_id == officer.id
        assert entry.event_data["scheduled_email_id"] == scheduled.id
        assert entry.event_data["recipient_count"] == 1
        assert "requester@example.com" not in str(entry.event_data)
