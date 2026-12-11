"""App review B13 pass 9: the forms backend.

- A submission the honeypot catches was answered 201 before its answers were
  read, so one with a required answer missing got a success where a person's
  got a 400. Comparing the two replies still told a bot's author which field
  is the trap, the leak PP8-3 closed for the form's name and the pause states.
- Publishing or archiving through ``POST /publish`` and ``POST /archive`` wrote
  no audit row, while the same change through ``PATCH`` wrote ``form_updated``.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException

from app.api.public.forms import submit_public_form
from app.schemas.forms import PublicFormSubmissionCreate
from app.services.forms_service import FormsService
from tests.test_public_form_honeypot_reply import (
    _application_form,
    _pipeline,
    _stored,
)
from tests.test_recruitment_pause import _org, _request


async def _submit_without_last_name(db, slug, *, honeypot):
    form = await FormsService(db).get_form_by_slug(slug)
    values = {"First Name": "Alex", "Email": "a@example.com"}
    answers = {str(f.id): values[f.label] for f in form.fields if f.label in values}
    return await submit_public_form(
        slug=slug,
        submission=PublicFormSubmissionCreate.model_validate(
            {"data": answers, "website": honeypot}
        ),
        request=_request(),
        db=db,
        current_user=None,
    )


@pytest.mark.integration
class TestTheHoneypotIsAnsweredAfterTheAnswersAreRead:
    async def test_a_missing_required_answer_is_refused_alike(self, db_session):
        org_id = await _org(db_session)
        await _pipeline(db_session, org_id)
        slug = await _application_form(db_session, org_id)

        with pytest.raises(HTTPException) as person:
            await _submit_without_last_name(db_session, slug, honeypot=None)
        with pytest.raises(HTTPException) as caught:
            await _submit_without_last_name(
                db_session, slug, honeypot="http://spam.example"
            )

        assert caught.value.status_code == person.value.status_code == 400
        assert caught.value.detail == person.value.detail
        assert await _stored(db_session, org_id) == (0, 0)


@pytest.mark.unit
class TestPublishAndArchiveAreAudited:
    @pytest.mark.parametrize(
        ("endpoint_name", "service_method", "event_type"),
        [
            ("publish_form", "publish_form", "form_published"),
            ("archive_form", "archive_form", "form_archived"),
        ],
    )
    async def test_the_status_change_writes_an_audit_row(
        self, endpoint_name, service_method, event_type
    ):
        from app.api.v1.endpoints import forms as endpoints

        form_id = uuid.uuid4()
        form = SimpleNamespace(id=str(form_id))
        user = SimpleNamespace(
            id=uuid.uuid4(), username="officer", organization_id=uuid.uuid4()
        )
        audit = AsyncMock()
        with (
            patch.object(
                FormsService, service_method, AsyncMock(return_value=(form, None))
            ),
            patch.object(endpoints, "log_audit_event", audit),
        ):
            result = await getattr(endpoints, endpoint_name)(
                form_id=form_id, db=AsyncMock(), current_user=user
            )

        assert result is form
        audit.assert_awaited_once()
        kwargs = audit.await_args.kwargs
        assert kwargs["event_type"] == event_type
        assert kwargs["event_data"] == {"form_id": str(form_id)}
        assert kwargs["user_id"] == str(user.id)

    @pytest.mark.parametrize("endpoint_name", ["publish_form", "archive_form"])
    async def test_a_refused_change_writes_none(self, endpoint_name):
        from app.api.v1.endpoints import forms as endpoints

        user = SimpleNamespace(
            id=uuid.uuid4(), username="officer", organization_id=uuid.uuid4()
        )
        audit = AsyncMock()
        with (
            patch.object(
                FormsService,
                endpoint_name,
                AsyncMock(return_value=(None, "Form not found")),
            ),
            patch.object(endpoints, "log_audit_event", audit),
        ):
            with pytest.raises(HTTPException):
                await getattr(endpoints, endpoint_name)(
                    form_id=uuid.uuid4(), db=AsyncMock(), current_user=user
                )

        audit.assert_not_awaited()
