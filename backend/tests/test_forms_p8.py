"""App review B13 pass 8: the forms backend.

- A submission reached through another form's URL: ``get``, ``reprocess``
  and ``delete`` looked the submission up by id and organization only, so
  ``/forms/A/submissions/<one of B's>`` acted on B's submission and audited
  it under form A.
- Two fields added at once took the same position: ``add_field`` placed a
  new field after the highest position in ``form.fields``, read without a
  lock, so both requests read the same highest one (pitfall #27).
- Date, time and date-and-time answers were stored as sent, so "next
  Tuesday" or 30 February was kept and shown as nothing or Invalid Date.
- An option value holding a comma, or two options sharing a value, broke
  checkbox and multi-select answers, which are stored comma-joined. Refused
  on write; a field already saved that way can still be saved as it is.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.dialects import mysql

from app.models.forms import FieldType, FormSubmission
from app.services.forms_service import FormsService
from tests.test_forms_submission_pipeline_integration import _form, _org_and_members

# What a real Form always carries, and the field paths read to decide whether
# the form is on its link (a draft with Public Access off is not).
OFF_ITS_LINK = {"status": "draft", "is_public": False}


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


def _sql(statement) -> str:
    return str(statement.compile(dialect=mysql.dialect()))


@pytest.mark.unit
class TestAnAddedFieldTakesTheNextFreePosition:
    async def test_the_position_comes_from_a_locked_read_not_the_loaded_form(self):
        # The form was loaded with two fields; another request has since added
        # one at position 5 and committed. Only a locking read sees it.
        form = SimpleNamespace(
            id="form-1",
            fields=[
                SimpleNamespace(id="f0", sort_order=0, field_type="text"),
                SimpleNamespace(id="f1", sort_order=1, field_type="text"),
            ],
            integrations=[],
            **OFF_ITS_LINK,
        )
        db = MagicMock()
        executed: list[str] = []
        scalars: list[str] = []

        async def execute(statement, *args, **kwargs):
            executed.append(_sql(statement))
            return MagicMock()

        async def scalar(statement, *args, **kwargs):
            scalars.append(_sql(statement))
            return 5

        db.execute = execute
        db.scalar = scalar
        db.flush = AsyncMock()
        db.commit = AsyncMock()
        db.refresh = AsyncMock()
        added: list = []
        db.add = added.append
        service = FormsService(db)
        service.get_form_by_id = AsyncMock(return_value=form)
        service._refresh_integration_mappings = AsyncMock()

        field, error = await service.add_field(
            "form-1", "org-1", {"label": "Station", "field_type": "text"}
        )

        assert error is None
        assert field.sort_order == 6
        assert any(
            "FROM forms" in sql and sql.rstrip().endswith("FOR UPDATE")
            for sql in executed
        )
        assert any(
            "max(form_fields.sort_order)" in sql and sql.rstrip().endswith("FOR UPDATE")
            for sql in scalars
        )

    async def test_a_position_the_admin_chose_is_kept(self):
        form = SimpleNamespace(id="form-1", fields=[], integrations=[], **OFF_ITS_LINK)
        db = MagicMock()
        db.execute = AsyncMock()
        db.scalar = AsyncMock(return_value=9)
        db.flush = AsyncMock()
        db.commit = AsyncMock()
        db.refresh = AsyncMock()
        service = FormsService(db)
        service.get_form_by_id = AsyncMock(return_value=form)
        service._refresh_integration_mappings = AsyncMock()

        field, error = await service.add_field(
            "form-1",
            "org-1",
            {"label": "Station", "field_type": "text", "sort_order": 2},
        )

        assert error is None
        assert field.sort_order == 2


def _typed(field_type: str):
    return SimpleNamespace(
        id="f1",
        label="When",
        field_type=field_type,
        max_length=None,
        min_length=None,
        min_value=None,
        max_value=None,
        options=None,
        validation_pattern=None,
        condition_field_id=None,
        condition_operator=None,
        condition_value=None,
    )


@pytest.mark.unit
class TestDateAndTimeAnswers:
    @pytest.mark.parametrize(
        ("field_type", "answer"),
        [
            ("date", "2026-12-05"),
            ("date", "2028-02-29"),
            ("time", "09:15"),
            ("time", "23:45:30"),
            ("datetime", "2026-12-05T09:15"),
            ("datetime", "2026-12-05 09:15:30"),
        ],
    )
    def test_what_the_pickers_send_is_kept(self, field_type, answer):
        data, error = FormsService._sanitize_submission_data(
            {"f1": answer}, [_typed(field_type)]
        )

        assert error is None
        assert data == {"f1": answer}

    @pytest.mark.parametrize(
        ("field_type", "answer", "message"),
        [
            ("date", "next Tuesday", "Invalid date for 'When'"),
            ("date", "12/05/2026", "Invalid date for 'When'"),
            ("date", "2026-02-30", "Invalid date for 'When'"),
            ("date", "20261205", "Invalid date for 'When'"),
            ("time", "25:00", "Invalid time for 'When'"),
            ("time", "9am", "Invalid time for 'When'"),
            ("datetime", "2026-12-05", "Invalid date and time for 'When'"),
            ("datetime", "2026-12-05T09:15Z", "Invalid date and time for 'When'"),
            ("datetime", "2026-13-05T09:15", "Invalid date and time for 'When'"),
        ],
    )
    def test_anything_else_is_refused(self, field_type, answer, message):
        data, error = FormsService._sanitize_submission_data(
            {"f1": answer}, [_typed(field_type)]
        )

        assert data == {}
        assert error == message

    def test_an_unanswered_optional_date_is_still_allowed(self):
        data, error = FormsService._sanitize_submission_data(
            {"f1": ""}, [_typed("date")]
        )

        assert error is None
        assert data == {"f1": ""}


def _options(*values: str) -> list[dict]:
    return [{"value": v, "label": v.title()} for v in values]


def _service_for_a_form(form, stored_field=None):
    db = MagicMock()
    lookup = MagicMock()
    lookup.scalar_one_or_none.return_value = stored_field
    db.execute = AsyncMock(return_value=lookup)
    db.scalar = AsyncMock(return_value=None)
    db.flush = AsyncMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    db.rollback = AsyncMock()
    service = FormsService(db)
    service.get_form_by_id = AsyncMock(return_value=form)
    service._refresh_integration_mappings = AsyncMock()
    return service


@pytest.mark.unit
class TestOptionValues:
    @pytest.mark.parametrize("field_type", ["checkbox", "multiselect"])
    async def test_a_comma_in_a_multi_answer_option_is_refused(self, field_type):
        service = _service_for_a_form(
            SimpleNamespace(id="form-1", fields=[], **OFF_ITS_LINK)
        )

        field, error = await service.add_field(
            "form-1",
            "org-1",
            {
                "label": "Shifts",
                "field_type": field_type,
                "options": _options("days", "nights, weekends"),
            },
        )

        assert field is None
        assert "contains a comma" in error
        service.db.commit.assert_not_awaited()

    async def test_a_comma_in_a_single_answer_option_is_kept(self):
        service = _service_for_a_form(
            SimpleNamespace(id="form-1", fields=[], **OFF_ITS_LINK)
        )

        field, error = await service.add_field(
            "form-1",
            "org-1",
            {
                "label": "Station",
                "field_type": "select",
                "options": _options("1", "Station 2, North"),
            },
        )

        assert error is None
        assert field.options[1]["value"] == "Station 2, North"

    async def test_two_options_sharing_a_value_are_refused(self):
        service = _service_for_a_form(
            SimpleNamespace(id="form-1", fields=[], **OFF_ITS_LINK)
        )

        field, error = await service.add_field(
            "form-1",
            "org-1",
            {
                "label": "Station",
                "field_type": "radio",
                "options": [
                    {"value": "s1", "label": "Station 1"},
                    {"value": "s1", "label": "Station One"},
                ],
            },
        )

        assert field is None
        assert error.startswith("Two options share the value 's1'")

    async def test_a_new_form_with_such_a_field_is_refused(self):
        db = MagicMock()
        db.add = MagicMock()
        db.flush = AsyncMock()
        db.commit = AsyncMock()
        db.refresh = AsyncMock()
        db.execute = AsyncMock()
        db.rollback = AsyncMock()

        form, error = await FormsService(db).create_form(
            "org-1",
            {
                "name": "Availability",
                "fields": [
                    {
                        "label": "Shifts",
                        "field_type": "checkbox",
                        "options": _options("a,b"),
                    }
                ],
            },
            created_by="u-1",
        )

        assert form is None
        assert "contains a comma" in error
        db.add.assert_not_called()

    async def test_a_field_saved_that_way_can_still_be_edited(self):
        stored = SimpleNamespace(
            id="f1",
            form_id="form-1",
            field_type="checkbox",
            options=_options("days", "nights, weekends"),
            condition_field_id=None,
            condition_operator=None,
            is_sensitive=False,
            applicant_field=None,
            label="Shifts",
        )
        service = _service_for_a_form(
            SimpleNamespace(id="form-1", fields=[stored], **OFF_ITS_LINK), stored
        )

        field, error = await service.update_field(
            "f1",
            "form-1",
            "org-1",
            {"label": "Shifts you can work", "options": stored.options},
        )

        assert error is None
        assert field.label == "Shifts you can work"

    async def test_a_new_comma_on_an_existing_field_is_refused(self):
        stored = SimpleNamespace(
            id="f1",
            form_id="form-1",
            field_type="checkbox",
            options=_options("days"),
            condition_field_id=None,
            condition_operator=None,
            is_sensitive=False,
            applicant_field=None,
            label="Shifts",
        )
        service = _service_for_a_form(
            SimpleNamespace(id="form-1", fields=[stored], **OFF_ITS_LINK), stored
        )

        field, error = await service.update_field(
            "f1",
            "form-1",
            "org-1",
            {"options": _options("days", "nights, weekends")},
        )

        assert field is None
        assert "contains a comma" in error
        service.db.commit.assert_not_awaited()

    async def test_turning_a_dropdown_with_a_comma_into_checkboxes_is_refused(self):
        stored = SimpleNamespace(
            id="f1",
            form_id="form-1",
            field_type="select",
            options=_options("Station 2, North"),
            condition_field_id=None,
            condition_operator=None,
            is_sensitive=False,
            applicant_field=None,
            label="Station",
        )
        service = _service_for_a_form(
            SimpleNamespace(id="form-1", fields=[stored], **OFF_ITS_LINK), stored
        )

        field, error = await service.update_field(
            "f1", "form-1", "org-1", {"field_type": "checkbox"}
        )

        assert field is None
        assert "contains a comma" in error
