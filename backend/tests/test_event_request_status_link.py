"""An organizer emails a requester the link to follow their request.

Owner decision, 2026-12-12: the status link is never sent on its own — an
organizer may be keeping a group at arm's length — but an organizer who
decides to share it can email it from the request page. Pinned here, against
real rows:

* the email goes to the requester alone, carries their private status link,
  their name and what they asked for, and the organizer's note when given;
* the send is recorded on the request and in its activity;
* a department's edited template is the one sent;
* a request with no email address is refused, and nothing is sent;
* the endpoint is org-scoped, so another department's request is not found.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.api.v1.endpoints import email_templates as templates_ep
from app.api.v1.endpoints.event_requests import email_request_status_link
from app.models.email_template import EmailTemplate, EmailTemplateType
from app.models.event_request import (
    EventRequest,
    EventRequestActivity,
    EventRequestStatus,
)
from app.models.user import Organization, User, UserStatus
from app.schemas.email_template import EmailTemplateUpdate
from app.schemas.event_request import EventRequestStatusLinkSend
from app.services.email_service import EmailService
from app.services.email_template_service import EmailTemplateService

pytestmark = pytest.mark.integration


async def _dept(db):
    org = Organization(
        name="Status Link FD",
        slug=f"status-link-{uuid.uuid4().hex[:10]}",
        timezone="America/Chicago",
        settings={},
    )
    db.add(org)
    await db.flush()
    officer = User(
        organization_id=org.id,
        username=f"officer-{org.id[:8]}",
        email=f"officer-{org.id[:8]}@example.test",
        first_name="Casey",
        last_name="Morgan",
        status=UserStatus.ACTIVE,
    )
    db.add(officer)
    await db.flush()
    return org, officer


async def _request(db, org, **overrides):
    values = {
        "organization_id": org.id,
        "contact_name": "Pat Rivera",
        "contact_email": "pat@example.test",
        "outreach_type": "station_tour",
        "description": "A tour for a Cub Scout den.",
        "status": EventRequestStatus.IN_PROGRESS,
    }
    values.update(overrides)
    request = EventRequest(**values)
    db.add(request)
    await db.flush()
    return request


async def _send(db, request, officer, message=None):
    sender = AsyncMock(return_value=(1, 0))
    with patch.object(EmailService, "send_email", sender):
        result = await email_request_status_link(
            request_id=request.id,
            data=EventRequestStatusLinkSend(message=message),
            db=db,
            current_user=officer,
        )
    return result, sender


class TestEmailingTheStatusLink:
    async def test_it_emails_the_requester_their_link(self, db_session):
        org, officer = await _dept(db_session)
        request = await _request(db_session, org)

        result, sender = await _send(
            db_session, request, officer, message="We look forward to it."
        )

        sender.assert_awaited_once()
        sent = sender.await_args.kwargs
        assert sent["to_emails"] == ["pat@example.test"]
        assert sent["template_type"] == "event_request_status_link"
        link = f"/event-request/status/{request.status_token}"
        assert link in sent["html_body"]
        assert link in sent["text_body"]
        assert "Pat Rivera" in sent["text_body"]
        assert "Station Tour" in sent["text_body"]
        assert "We look forward to it." in sent["text_body"]
        assert result.status_link_sent_at is not None

    async def test_the_send_is_recorded(self, db_session):
        org, officer = await _dept(db_session)
        request = await _request(db_session, org)

        result, _sender = await _send(db_session, request, officer)

        await db_session.refresh(request)
        assert request.status_link_sent_at is not None
        activity = (
            await db_session.execute(
                select(EventRequestActivity).where(
                    EventRequestActivity.request_id == request.id,
                    EventRequestActivity.action == "status_link_sent",
                )
            )
        ).scalar_one()
        assert activity.performed_by == officer.id

    async def test_a_departments_edited_template_is_the_one_sent(self, db_session):
        org, officer = await _dept(db_session)
        await EmailTemplateService(db_session).ensure_default_templates(org.id)
        template = (
            await db_session.execute(
                select(EmailTemplate).where(
                    EmailTemplate.organization_id == org.id,
                    EmailTemplate.template_type
                    == EmailTemplateType.EVENT_REQUEST_STATUS_LINK,
                )
            )
        ).scalar_one()
        template.subject = "Track your {{outreach_type}} with Station 1"
        await db_session.flush()
        request = await _request(db_session, org)

        _result, sender = await _send(db_session, request, officer)

        assert sender.await_args.kwargs["subject"] == (
            "Track your Station Tour with Station 1"
        )

    async def _edit(self, db, org, **fields):
        await EmailTemplateService(db).ensure_default_templates(org.id)
        template = (
            await db.execute(
                select(EmailTemplate).where(
                    EmailTemplate.organization_id == org.id,
                    EmailTemplate.template_type
                    == EmailTemplateType.EVENT_REQUEST_STATUS_LINK,
                )
            )
        ).scalar_one()
        for name, value in fields.items():
            setattr(template, name, value)
        await db.flush()

    @pytest.mark.parametrize("body", ["html_body", "text_body"])
    async def test_a_template_edited_to_drop_the_link_is_refused(
        self, db_session, body
    ):
        org, officer = await _dept(db_session)
        await self._edit(db_session, org, **{body: "Hello {{contact_name}}."})
        request = await _request(db_session, org)

        with pytest.raises(HTTPException) as refused:
            await _send(db_session, request, officer)

        assert refused.value.status_code == 400
        assert "no longer includes the link" in refused.value.detail
        await db_session.refresh(request)
        assert request.status_link_sent_at is None

    async def test_a_link_in_the_subject_is_refused(self, db_session):
        # The sent-email history shows subjects to readers who should not
        # hold a requester's bearer link.
        org, officer = await _dept(db_session)
        await self._edit(db_session, org, subject="Your link: {{status_url}}")
        request = await _request(db_session, org)

        with pytest.raises(HTTPException) as refused:
            await _send(db_session, request, officer)

        assert refused.value.status_code == 400
        assert "subject" in refused.value.detail
        await db_session.refresh(request)
        assert request.status_link_sent_at is None

    async def test_a_request_with_no_email_is_refused(self, db_session):
        org, officer = await _dept(db_session)
        request = await _request(
            db_session, org, contact_email=None, contact_phone="703-555-0142"
        )

        with pytest.raises(HTTPException) as refused:
            await _send(db_session, request, officer)

        assert refused.value.status_code == 400
        assert "no email address" in refused.value.detail
        await db_session.refresh(request)
        assert request.status_link_sent_at is None

    async def test_another_departments_request_is_not_found(self, db_session):
        org, _officer = await _dept(db_session)
        _other_org, other_officer = await _dept(db_session)
        request = await _request(db_session, org)

        with pytest.raises(HTTPException) as missing:
            await _send(db_session, request, other_officer)

        assert missing.value.status_code == 404


class TestSavingTheStatusLinkTemplate:
    """A department learns at the editor, not at an organizer's send, that its
    status-link template has lost the link (Devin review on #5193)."""

    async def _template(self, db, org, template_type):
        await EmailTemplateService(db).ensure_default_templates(org.id)
        return (
            await db.execute(
                select(EmailTemplate).where(
                    EmailTemplate.organization_id == org.id,
                    EmailTemplate.template_type == template_type,
                )
            )
        ).scalar_one()

    @pytest.mark.parametrize(
        "template_type",
        [
            EmailTemplateType.EVENT_REQUEST_STATUS_LINK,
            EmailTemplateType.APPLICATION_STATUS_LINK,
        ],
    )
    @pytest.mark.parametrize(
        ("fields", "reason"),
        [
            ({"text_body": "Thanks for contacting us."}, "plain-text message"),
            ({"html_body": "<p>Thanks for contacting us.</p>"}, "must include"),
            ({"subject": "Your link: {{ status_url }}"}, "subject"),
        ],
    )
    async def test_an_edit_that_loses_the_link_is_refused(
        self, db_session, template_type, fields, reason
    ):
        org, officer = await _dept(db_session)
        template = await self._template(db_session, org, template_type)

        with pytest.raises(ValueError, match=reason):
            await EmailTemplateService(db_session).update_template(
                template.id, org.id, updated_by=officer.id, **fields
            )

    @pytest.mark.parametrize(
        ("fields", "refused_field"),
        [
            ({"text_body": "Thanks for contacting us."}, "text_body"),
            ({"html_body": "<p>Thanks for contacting us.</p>"}, "html_body"),
            ({"subject": "Your link: {{ status_url }}"}, "subject"),
        ],
    )
    async def test_the_editor_is_told_which_field_lost_the_link(
        self, db_session, fields, refused_field
    ):
        # The editor saves what it can and resends without a field a 422
        # names; a 400 with a sentence gave it nothing to place, so the whole
        # save failed and the member was not told which box to fix.
        org, officer = await _dept(db_session)
        template = await self._template(
            db_session, org, EmailTemplateType.EVENT_REQUEST_STATUS_LINK
        )

        with (
            patch.object(templates_ep, "user_has_permission", return_value=True),
            patch.object(templates_ep, "ensure_stepup", AsyncMock()),
            patch.object(templates_ep, "log_audit_event", AsyncMock()),
            pytest.raises(HTTPException) as refused,
        ):
            await templates_ep.update_email_template(
                str(template.id),
                EmailTemplateUpdate.model_validate(fields),
                SimpleNamespace(headers={}),
                access_token=None,
                db=db_session,
                current_user=officer,
            )

        assert refused.value.status_code == 422
        assert [entry["field"] for entry in refused.value.detail] == [refused_field]
        assert "{{status_url}}" in refused.value.detail[0]["message"]

    async def test_an_update_that_writes_nothing_does_not_claim_an_editor(
        self, db_session
    ):
        # The editor once resent {} after its only change was refused, and
        # the service recorded that member as the last to edit wording they
        # never changed (Devin review on #5193).
        org, officer = await _dept(db_session)
        template = await self._template(
            db_session, org, EmailTemplateType.EVENT_REQUEST_STATUS_LINK
        )
        template.updated_by = officer.id
        await db_session.flush()
        other = User(
            organization_id=org.id,
            username=f"other-{org.id[:8]}",
            email=f"other-{org.id[:8]}@example.test",
            first_name="Lee",
            last_name="Park",
            status=UserStatus.ACTIVE,
        )
        db_session.add(other)
        await db_session.flush()

        saved = await EmailTemplateService(db_session).update_template(
            template.id, org.id, updated_by=other.id
        )

        assert saved.updated_by == officer.id

    async def test_an_edit_that_keeps_the_link_saves(self, db_session):
        org, officer = await _dept(db_session)
        template = await self._template(
            db_session, org, EmailTemplateType.EVENT_REQUEST_STATUS_LINK
        )

        saved = await EmailTemplateService(db_session).update_template(
            template.id,
            org.id,
            updated_by=officer.id,
            subject="Follow your request with Station 1",
            text_body="Follow it here: {{status_url}}",
        )

        assert saved.subject == "Follow your request with Station 1"
