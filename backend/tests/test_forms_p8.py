"""App review B13 pass 8: the forms backend.

- A submission reached through another form's URL: ``get``, ``reprocess``
  and ``delete`` looked the submission up by id and organization only, so
  ``/forms/A/submissions/<one of B's>`` acted on B's submission and audited
  it under form A.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.models.forms import FieldType, FormSubmission
from tests.test_forms_submission_pipeline_integration import _form, _org_and_members


async def _two_forms_and_a_submission(db):
    org_id, (member,) = await _org_and_members(db)
    form_a, _ = await _form(
        db, org_id, [{"label": "Name", "field_type": FieldType.TEXT}]
    )
    form_b, (name_b,) = await _form(
        db, org_id, [{"label": "Name", "field_type": FieldType.TEXT}]
    )
    submission = FormSubmission(
        organization_id=org_id,
        form_id=form_b.id,
        submitted_by=member,
        data={name_b.id: "Pat"},
    )
    db.add(submission)
    await db.commit()
    user = SimpleNamespace(id=member, username="officer", organization_id=org_id)
    return form_a, form_b, submission, user


@pytest.fixture
def _no_sensitive_view():
    """The viewer may not see sensitive answers; the reveal is not the point."""
    from app.api.v1.endpoints import forms as endpoints

    with patch.object(endpoints, "user_has_permission", return_value=False):
        yield


@pytest.mark.integration
@pytest.mark.usefixtures("_no_sensitive_view")
class TestASubmissionBelongsToTheFormInItsUrl:
    async def test_get_through_another_form_is_not_found(self, db_session):
        from app.api.v1.endpoints import forms as endpoints

        form_a, _, submission, user = await _two_forms_and_a_submission(db_session)

        with pytest.raises(HTTPException) as exc:
            await endpoints.get_submission(
                form_id=uuid.UUID(form_a.id),
                submission_id=uuid.UUID(submission.id),
                db=db_session,
                current_user=user,
            )

        assert exc.value.status_code == 404

    async def test_delete_through_another_form_is_refused_and_keeps_it(
        self, db_session
    ):
        from app.api.v1.endpoints import forms as endpoints

        form_a, _, submission, user = await _two_forms_and_a_submission(db_session)
        submission_id = submission.id
        audit = AsyncMock()

        with patch.object(endpoints, "log_audit_event", audit):
            with pytest.raises(HTTPException) as exc:
                await endpoints.delete_submission(
                    form_id=uuid.UUID(form_a.id),
                    submission_id=uuid.UUID(submission_id),
                    db=db_session,
                    current_user=user,
                )

        assert exc.value.status_code == 400
        audit.assert_not_awaited()
        kept = await db_session.scalar(
            select(FormSubmission.id).where(FormSubmission.id == submission_id)
        )
        assert kept == submission_id

    async def test_reprocess_through_another_form_is_refused(self, db_session):
        from app.api.v1.endpoints import forms as endpoints

        form_a, _, submission, user = await _two_forms_and_a_submission(db_session)
        audit = AsyncMock()

        with patch.object(endpoints, "log_audit_event", audit):
            with pytest.raises(HTTPException) as exc:
                await endpoints.reprocess_submission_integrations(
                    form_id=uuid.UUID(form_a.id),
                    submission_id=uuid.UUID(submission.id),
                    db=db_session,
                    current_user=user,
                )

        assert exc.value.status_code == 400
        audit.assert_not_awaited()

    async def test_its_own_form_still_finds_it(self, db_session):
        from app.api.v1.endpoints import forms as endpoints

        _, form_b, submission, user = await _two_forms_and_a_submission(db_session)

        response = await endpoints.get_submission(
            form_id=uuid.UUID(form_b.id),
            submission_id=uuid.UUID(submission.id),
            db=db_session,
            current_user=user,
        )

        assert str(response.id) == submission.id
        assert str(response.form_id) == form_b.id
