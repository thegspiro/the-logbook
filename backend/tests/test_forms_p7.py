"""App review B13 pass 7: integration mappings, the delete guard, and the
validation pattern.

- Adding, renaming or deleting a field rebuilt an integration's
  ``field_mappings`` from the built-in label maps alone, so mappings an admin
  had set by hand were thrown away and every later submission failed
  "missing required mapping(s)".
- ``delete_form`` refused to delete a form a pipeline step uses only when the
  step names it under ``form_id``; a Follow-up Form stage names it under
  ``follow_up_form_id``, so its emailed links were left pointing at nothing.
- The validation pattern matched from the start of the answer only, where the
  browser's ``pattern`` must match the whole of it, and a pattern that would
  not compile was saved and then never applied.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from pydantic import ValidationError

from app.models.forms import IntegrationType
from app.schemas.forms import FormFieldCreate, FormFieldUpdate
from app.services.forms_service import FormsService
from tests.test_forms_service import _text_field

pytestmark = [pytest.mark.unit]


def _field(field_id: str, label: str):
    return SimpleNamespace(id=field_id, label=label, field_type="text")


async def test_a_field_change_keeps_the_mappings_an_admin_set():
    integration = SimpleNamespace(
        is_active=True,
        integration_type=IntegrationType.EQUIPMENT_ASSIGNMENT,
        field_mappings={"recipient": "member_id", "gear": "item_id"},
    )
    form = SimpleNamespace(id="form-1", integrations=[integration])
    fields = [
        _field("recipient", "Recipient"),
        _field("gear", "Gear"),
        _field("notes", "Notes"),
    ]
    db = MagicMock()
    result = MagicMock()
    result.scalars.return_value.all.return_value = fields
    db.execute = AsyncMock(return_value=result)

    await FormsService(db)._refresh_integration_mappings(form)

    assert integration.field_mappings["recipient"] == "member_id"
    assert integration.field_mappings["gear"] == "item_id"


async def test_two_stored_mappings_to_one_target_both_survive():
    # Mutually exclusive branches can both feed member_id; submission reads
    # whichever is answered, so a field change must keep both.
    integration = SimpleNamespace(
        is_active=True,
        integration_type=IntegrationType.EQUIPMENT_ASSIGNMENT,
        field_mappings={"self": "member_id", "other": "member_id", "gear": "item_id"},
    )
    form = SimpleNamespace(id="form-1", integrations=[integration])
    db = MagicMock()
    result = MagicMock()
    result.scalars.return_value.all.return_value = [
        _field("self", "Assign to me"),
        _field("other", "Assign to a member"),
        _field("gear", "Gear"),
        _field("notes", "Notes"),
    ]
    db.execute = AsyncMock(return_value=result)

    await FormsService(db)._refresh_integration_mappings(form)

    assert integration.field_mappings["self"] == "member_id"
    assert integration.field_mappings["other"] == "member_id"


async def test_a_mapping_to_a_deleted_field_is_dropped():
    integration = SimpleNamespace(
        is_active=True,
        integration_type=IntegrationType.EQUIPMENT_ASSIGNMENT,
        field_mappings={"recipient": "member_id", "gone": "item_id"},
    )
    form = SimpleNamespace(id="form-1", integrations=[integration])
    db = MagicMock()
    result = MagicMock()
    result.scalars.return_value.all.return_value = [
        _field("recipient", "Recipient"),
        _field("item", "Item"),
    ]
    db.execute = AsyncMock(return_value=result)

    await FormsService(db)._refresh_integration_mappings(form)

    # The hand-set mapping stays; the deleted field's target is filled from
    # the label map instead.
    assert integration.field_mappings == {"recipient": "member_id", "item": "item_id"}


async def test_deleting_a_follow_up_stages_form_is_refused():
    service = FormsService(MagicMock())
    service.get_form_by_id = AsyncMock(return_value=SimpleNamespace(id="form-1"))
    statements: list[str] = []
    refused = MagicMock()
    refused.all.return_value = [SimpleNamespace(id="step-1", name="Follow-up")]

    async def execute(statement, *args, **kwargs):
        compiled = statement.compile()
        statements.append(f"{compiled} {compiled.params}")
        return refused

    service.db.execute = execute

    _, error = await service.delete_form("form-1", "org-1")

    assert error
    assert "follow_up_form_id" in statements[0]


async def test_the_pattern_must_match_the_whole_answer():
    field = _text_field(id="zip", label="ZIP", validation_pattern=r"\d{5}")

    _, error = await FormsService.sanitize_submission({"zip": "12345abc"}, [field])

    assert error == "Value for 'ZIP' does not match the required format"


async def test_a_whole_match_is_accepted():
    field = _text_field(id="zip", label="ZIP", validation_pattern=r"\d{5}")

    sanitized, error = await FormsService.sanitize_submission({"zip": "12345"}, [field])

    assert error is None
    assert sanitized == {"zip": "12345"}


@pytest.mark.parametrize("schema", [FormFieldCreate, FormFieldUpdate])
def test_a_pattern_that_will_not_compile_is_refused(schema):
    with pytest.raises(ValidationError):
        schema(label="ZIP", field_type="text", validation_pattern="(")


# The duplicate-application path logged the applicant's email address, twice
# (pitfall #33); the prospect's id says which application it was.
async def test_a_duplicate_application_logs_the_prospect_id_not_the_email():
    from io import StringIO

    from loguru import logger

    from app.services.membership_pipeline_service import MembershipPipelineService

    existing = SimpleNamespace(id="prospect-7", email="applicant@example.org")
    service = MembershipPipelineService(MagicMock())
    service._find_active_prospect_by_email = AsyncMock(return_value=existing)
    service._notify_duplicate_application = AsyncMock()
    output = StringIO()
    sink = logger.add(output, format="{message}")
    try:
        result = await service.create_prospect(
            "org-1", {"email": "applicant@example.org", "first_name": "A"}
        )
    finally:
        logger.remove(sink)

    assert result is existing
    assert "prospect-7" in output.getvalue()
    assert "applicant@example.org" not in output.getvalue()


async def test_a_failed_duplicate_notice_logs_the_prospect_id_not_the_email():
    from io import StringIO

    from loguru import logger

    from app.services.membership_pipeline_service import MembershipPipelineService

    existing = SimpleNamespace(id="prospect-7", email="applicant@example.org")
    db = MagicMock()
    db.execute = AsyncMock(side_effect=RuntimeError("db down"))
    output = StringIO()
    sink = logger.add(output, format="{message}")
    try:
        await MembershipPipelineService(db)._notify_duplicate_application(
            existing, "org-1"
        )
    finally:
        logger.remove(sink)

    assert "prospect-7" in output.getvalue()
    assert "applicant@example.org" not in output.getvalue()


@pytest.mark.parametrize("schema", [FormFieldCreate, FormFieldUpdate])
def test_an_oversized_repetition_is_refused_not_an_error(schema):
    # re.compile raises OverflowError, not re.error, for this one.
    with pytest.raises(ValidationError):
        schema(label="ZIP", field_type="text", validation_pattern="a{4294967296}")
