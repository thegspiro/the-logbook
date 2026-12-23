"""A submission caught by the honeypot is answered as a person's is (app
review B26, PP8-3).

The public form's hidden ``hp_website`` field catches bots. Its whole point is
that the bot cannot tell it was caught: ``FormsService.submit_public_form``
stores nothing and returns "success to not tip off the bot". The route then
built that fake success differently from a real one:

- ``form_name`` was the literal "Form", where a real reply carries the form's
  own name;
- while recruitment is paused and applications are kept on file, a person is
  told their application is kept on file and the bot was told "Thank you for
  your submission!";
- while recruitment is closed, a person gets a 409 with the department's
  message and the bot got a 201.

Each difference tells whoever wrote the bot which field is the trap.
"""

from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select

from app.api.public.forms import submit_public_form
from app.core.cache import cache_manager
from app.core.config import settings
from app.models.forms import (
    FieldType,
    Form,
    FormField,
    FormStatus,
    FormSubmission,
    IntegrationType,
)
from app.models.membership_pipeline import ProspectiveMember
from app.schemas.forms import PublicFormSubmissionCreate
from app.services.forms_service import FormsService
from app.services.recruitment_pause_service import (
    DEFAULT_PAUSE_MESSAGES,
    HELD_SUBMISSION_MESSAGE,
)
from tests.test_recruitment_pause import _org, _pause, _pipeline, _request, _uid

pytestmark = [pytest.mark.integration]

_FORM_NAME = "Join the department"


async def _application_form(db, org_id) -> str:
    form = Form(
        id=_uid(),
        organization_id=org_id,
        name=_FORM_NAME,
        status=FormStatus.PUBLISHED,
        is_public=True,
        require_authentication=False,
        integration_type=IntegrationType.MEMBERSHIP_INTEREST,
    )
    db.add(form)
    for order, (label, kind) in enumerate(
        [
            ("First Name", FieldType.TEXT),
            ("Last Name", FieldType.TEXT),
            ("Email", FieldType.EMAIL),
        ]
    ):
        db.add(
            FormField(
                id=_uid(),
                form_id=form.id,
                label=label,
                field_type=kind,
                required=True,
                sort_order=order,
            )
        )
    await db.commit()
    return form.public_slug


async def _submit(db, slug, *, honeypot: str | None):
    form = await FormsService(db).get_form_by_slug(slug)
    values = {"First Name": "Alex", "Last Name": "Johnson", "Email": "a@example.com"}
    answers = {str(f.id): values[f.label] for f in form.fields}
    return await submit_public_form(
        slug=slug,
        # Built from the wire's own key: the field is aliased "website".
        submission=PublicFormSubmissionCreate.model_validate(
            {"data": answers, "website": honeypot}
        ),
        request=_request(),
        db=db,
        current_user=None,
    )


async def _stored(db, org_id) -> tuple[int, int]:
    submissions = await db.scalar(
        select(func.count())
        .select_from(FormSubmission)
        .where(FormSubmission.organization_id == org_id)
    )
    prospects = await db.scalar(
        select(func.count())
        .select_from(ProspectiveMember)
        .where(ProspectiveMember.organization_id == org_id)
    )
    return submissions, prospects


async def test_an_open_form_answers_the_bot_with_the_forms_own_name(db_session):
    org_id = await _org(db_session)
    await _pipeline(db_session, org_id)
    slug = await _application_form(db_session, org_id)

    caught = await _submit(db_session, slug, honeypot="http://spam.example")

    assert caught.form_name == _FORM_NAME
    assert caught.message == "Thank you for your submission!"
    assert await _stored(db_session, org_id) == (0, 0)


async def test_kept_on_file_answers_the_bot_as_a_person(db_session):
    org_id = await _org(db_session)
    pipeline_id = await _pipeline(db_session, org_id)
    await _pause(db_session, pipeline_id, org_id)
    slug = await _application_form(db_session, org_id)

    caught = await _submit(db_session, slug, honeypot="http://spam.example")

    assert caught.form_name == _FORM_NAME
    assert caught.message == HELD_SUBMISSION_MESSAGE
    assert await _stored(db_session, org_id) == (0, 0)


async def test_closed_refuses_the_bot_as_it_refuses_a_person(db_session):
    org_id = await _org(db_session)
    pipeline_id = await _pipeline(db_session, org_id)
    await _pause(db_session, pipeline_id, org_id, mode="closed")
    slug = await _application_form(db_session, org_id)

    with pytest.raises(HTTPException) as refused:
        await _submit(db_session, slug, honeypot="http://spam.example")

    assert refused.value.status_code == 409
    assert refused.value.detail == DEFAULT_PAUSE_MESSAGES["closed"]
    assert await _stored(db_session, org_id) == (0, 0)


@pytest.mark.parametrize(("used", "refused"), [("4", False), ("5", True)])
async def test_at_the_days_limit_the_bot_is_refused_without_spending(
    db_session, used, refused
):
    """FORM2-59: the count is read, never raised, so bots cannot use up the
    day's submissions for people."""
    org_id = await _org(db_session)
    await _pipeline(db_session, org_id)
    slug = await _application_form(db_session, org_id)
    redis = AsyncMock()
    redis.get.return_value = used
    with (
        patch.object(cache_manager, "redis_client", redis),
        patch.object(cache_manager, "_connected", True),
        patch.object(settings, "PUBLIC_FORM_DAILY_LIMIT", 5),
    ):
        if refused:
            with pytest.raises(HTTPException) as caught:
                await _submit(db_session, slug, honeypot="http://spam.example")
            assert caught.value.status_code == 429
            assert caught.value.detail == FormsService.PUBLIC_DAILY_CAP_ERROR
        else:
            reply = await _submit(db_session, slug, honeypot="http://spam.example")
            assert reply.form_name == _FORM_NAME
    assert not [c for c in redis.incr.await_args_list if "daily_cap" in str(c)]
    assert await _stored(db_session, org_id) == (0, 0)
