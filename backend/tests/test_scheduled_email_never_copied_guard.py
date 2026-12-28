"""MSG2-37: `POST /email-templates/schedule` must refuse CC/BCC on a
template type that is never copied.

`EmailTemplateService.update_template` already refuses to store a default
CC/BCC/CC-position list on a `RECIPIENT_ONLY_TYPES` or `ALWAYS_SENT_TYPES`
template (a medical screening notice, a password reset, a welcome email
carrying a temporary password, a ballot link) — those templates say "sent to
its recipient alone and cannot be copied to anyone". But the schedule
endpoint took `cc_emails`/`bcc_emails` typed directly on the one-off request
and never consulted that rule at all, so the same PHI/credential leak the
editor refuses was still reachable by scheduling the email instead of
editing the template's default copies.

Each test was seen to fail (no HTTPException, a 201-shaped `ScheduledEmail`
row carrying the CC/BCC) before the `is_never_copied` guard was added to
`schedule_email`.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.api.v1.endpoints import email_templates as email_templates_ep
from app.core.utils import generate_uuid
from app.models.email_template import EmailTemplate, EmailTemplateType, ScheduledEmail
from app.schemas.email_template import ScheduledEmailCreate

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
        to_emails=["member@example.com"],
        context={},
        scheduled_at=datetime.now(timezone.utc) + timedelta(hours=1),
    )
    fields.update(overrides)
    return ScheduledEmailCreate(**fields)


class TestNeverCopiedTypesRefuseCcAndBcc:
    async def test_a_recipient_only_medical_type_refuses_cc(self, db_session, officer):
        with pytest.raises(HTTPException) as exc_info:
            await email_templates_ep.schedule_email(
                _body(
                    EmailTemplateType.SCREENING_SCHEDULED,
                    cc_emails=["chief@example.com"],
                ),
                db=db_session,
                current_user=officer,
            )

        assert exc_info.value.status_code == 400
        assert "cannot be copied" in exc_info.value.detail
        assert (
            await db_session.execute(select(ScheduledEmail))
        ).scalars().first() is None

    async def test_a_credential_type_refuses_bcc(self, db_session, officer):
        # Refused outright, copies or not: see
        # test_scheduled_email_never_scheduled_guard.py.
        with pytest.raises(HTTPException) as exc_info:
            await email_templates_ep.schedule_email(
                _body(
                    EmailTemplateType.WELCOME,
                    bcc_emails=["admin@example.com"],
                ),
                db=db_session,
                current_user=officer,
            )

        assert exc_info.value.status_code == 400
        assert "cannot be scheduled" in exc_info.value.detail

    async def test_the_same_recipient_only_type_with_no_copies_still_schedules(
        self, db_session, officer
    ):
        scheduled = await email_templates_ep.schedule_email(
            _body(EmailTemplateType.SCREENING_SCHEDULED),
            db=db_session,
            current_user=officer,
        )

        assert scheduled.id
        assert scheduled.cc_emails is None
        assert scheduled.bcc_emails is None

    async def test_an_ordinary_custom_template_may_still_be_copied(
        self, db_session, officer
    ):
        scheduled = await email_templates_ep.schedule_email(
            _body(
                EmailTemplateType.CUSTOM,
                cc_emails=["chief@example.com"],
                bcc_emails=["records@example.com"],
            ),
            db=db_session,
            current_user=officer,
        )

        assert scheduled.cc_emails == ["chief@example.com"]
        assert scheduled.bcc_emails == ["records@example.com"]

    async def test_a_recipient_only_template_id_refuses_cc_even_under_a_copyable_declared_type(
        self, db_session, officer
    ):
        """Devin review on #5031: the send task (``scheduled_tasks.py``)
        prefers ``template_id`` over the declared ``template_type`` whenever
        both are given, so it is the *resolved* template's own type — not
        the one named on the request — that actually renders and sends. A
        request naming a copyable ``template_type`` (so the guard above
        would wave it through) alongside a ``template_id`` that resolves to
        a recipient-only template must still be refused, or the medical
        template's content goes out carrying the attacker-typed CC.

        Seen to fail (no HTTPException, the CC accepted) before this guard
        checked ``resolved_template_type`` instead of the bare declared
        ``ttype``.
        """
        org_id, _ = officer.organization_id, officer.id
        template_id = generate_uuid()
        db_session.add(
            EmailTemplate(
                id=template_id,
                organization_id=org_id,
                template_type=EmailTemplateType.SCREENING_SCHEDULED,
                name="Medical Screening Scheduled",
                subject="Scheduled",
                html_body="<p>{{screening_name}}</p>",
                is_active=True,
            )
        )
        await db_session.commit()

        with pytest.raises(HTTPException) as exc_info:
            await email_templates_ep.schedule_email(
                _body(
                    EmailTemplateType.CUSTOM,
                    template_id=template_id,
                    cc_emails=["chief@example.com"],
                ),
                db=db_session,
                current_user=officer,
            )

        assert exc_info.value.status_code == 400
        assert "cannot be copied" in exc_info.value.detail
        assert (
            await db_session.execute(select(ScheduledEmail))
        ).scalars().first() is None

    async def test_an_invalid_template_id_is_rejected(self, db_session, officer):
        with pytest.raises(HTTPException) as exc_info:
            await email_templates_ep.schedule_email(
                _body(EmailTemplateType.CUSTOM, template_id=generate_uuid()),
                db=db_session,
                current_user=officer,
            )

        assert exc_info.value.status_code == 400
        assert exc_info.value.detail == "Invalid email template"
