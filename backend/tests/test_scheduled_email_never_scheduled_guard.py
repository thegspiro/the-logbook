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
