"""A form that assigns equipment is for signed-in members only (owner decision
2026-12-16, FORM2-9): the integration hands out department property without an
inventory permission, so who asked for it has to be known."""

import pytest
from sqlalchemy import func, select

from app.models.forms import (
    FieldType,
    FormIntegration,
    FormSubmission,
    IntegrationTarget,
    IntegrationType,
)
from app.models.inventory import ItemAssignment
from app.services.forms_service import (
    EQUIPMENT_FORM_SIGN_IN_ERROR,
    FormsService,
    needs_sign_in,
)
from tests.test_forms_submission_pipeline_integration import _form, _org_and_members

pytestmark = pytest.mark.integration

FIELDS = [
    {"label": "Member", "field_type": FieldType.TEXT},
    {"label": "Item", "field_type": FieldType.TEXT},
]


async def _equipment_form(db, **kw):
    org_id, (member,) = await _org_and_members(db)
    form, fields = await _form(
        db, org_id, FIELDS, is_public=True, require_authentication=False, **kw
    )
    form_id = form.id
    # Reloaded as the endpoints load it, with its integrations.
    db.expire_all()
    form = await FormsService(db).get_form_by_id(form_id, org_id)
    return org_id, member, form, fields


async def test_adding_the_integration_turns_sign_in_on(db_session):
    org_id, _member, form, (member_field, item_field) = await _equipment_form(
        db_session
    )
    assert not needs_sign_in(form)

    integration, error = await FormsService(db_session).add_integration(
        form.id,
        org_id,
        {
            "target_module": IntegrationTarget.INVENTORY.value,
            "integration_type": IntegrationType.EQUIPMENT_ASSIGNMENT.value,
            "field_mappings": {
                member_field.id: "member_id",
                item_field.id: "item_id",
            },
        },
    )

    assert error is None
    assert integration is not None
    await db_session.refresh(form)
    assert form.require_authentication is True


async def test_sign_in_cannot_be_turned_off_again(db_session):
    org_id, _member, form, _fields = await _equipment_form(
        db_session, integration_type=IntegrationType.EQUIPMENT_ASSIGNMENT.value
    )

    updated, error = await FormsService(db_session).update_form(
        form.id, org_id, {"require_authentication": False}
    )

    assert updated is None
    assert error == EQUIPMENT_FORM_SIGN_IN_ERROR


async def test_one_saved_before_the_rule_still_asks_for_sign_in(db_session):
    """The stored setting says no sign-in; the link asks for it anyway."""
    _org_id, _member, form, (member_field, item_field) = await _equipment_form(
        db_session, integration_type=IntegrationType.EQUIPMENT_ASSIGNMENT.value
    )
    assert form.require_authentication is False
    assert needs_sign_in(form)

    submission, error = await FormsService(db_session).submit_public_form(
        form.public_slug,
        {member_field.id: "x", item_field.id: "y"},
        enforce_daily_cap=False,
    )

    assert submission is None
    assert error == "Authentication is required to submit this form"


async def test_reprocessing_an_anonymous_submission_assigns_nothing(db_session):
    org_id, member, form, (member_field, item_field) = await _equipment_form(db_session)
    integration = FormIntegration(
        form_id=form.id,
        organization_id=org_id,
        field_mappings={member_field.id: "member_id", item_field.id: "item_id"},
    )
    submission = FormSubmission(
        organization_id=org_id,
        form_id=form.id,
        data={member_field.id: member, item_field.id: "item"},
        submitted_by=None,
    )

    result = await FormsService(db_session)._process_equipment_assignment(
        submission, integration, form
    )

    assert result == {"success": False, "error": EQUIPMENT_FORM_SIGN_IN_ERROR}
    assigned = await db_session.scalar(
        select(func.count())
        .select_from(ItemAssignment)
        .where(ItemAssignment.user_id == member)
    )
    assert assigned == 0
