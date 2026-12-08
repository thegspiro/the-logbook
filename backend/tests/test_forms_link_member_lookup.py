"""A required Member Lookup question cannot be put on a form's link.

The link (``/f/<slug>``) never shows a Member Lookup: it would list the
department's members to whoever holds the link. A form is on its link only
while it is both published and public, so a form with a *required* lookup was
a dead end there: the person filling it in never saw the question, and the
integration that reads the answer (an equipment assignment's member) got none.

Owner decision, 2026-12-07: keep the question off the link, and refuse the
changes that would put such a form there. A form already in that state keeps
working as it did, and can still be edited.
"""

import pytest

from app.models.forms import FieldType, Form, FormField, FormStatus
from app.services.forms_service import FormsService
from tests.test_forms_submission_pipeline_integration import _org_and_members

pytestmark = [pytest.mark.integration]

LOOKUP = {
    "label": "Assigned Member",
    "field_type": FieldType.MEMBER_LOOKUP,
    "required": True,
}
NAME = {"label": "Item", "field_type": FieldType.TEXT, "required": True}


async def _form(db, org_id, fields, *, status, is_public):
    form = Form(
        organization_id=org_id,
        name="Equipment assignment",
        status=status,
        is_public=is_public,
        allow_multiple_submissions=True,
    )
    db.add(form)
    await db.flush()
    stored = []
    for index, spec in enumerate(fields):
        field = FormField(form_id=form.id, sort_order=index, **spec)
        db.add(field)
        stored.append(field)
    await db.commit()
    return form.id, [f.id for f in stored]


async def _state(db, form_id):
    form = await db.get(Form, form_id, populate_existing=True)
    return form.status, form.is_public


class TestPuttingAFormOnItsLink:
    async def test_publishing_a_public_form_with_a_required_lookup_is_refused(
        self, db_session
    ):
        org_id, _ = await _org_and_members(db_session)
        form_id, _ = await _form(
            db_session, org_id, [NAME, LOOKUP], status=FormStatus.DRAFT, is_public=True
        )

        form, error = await FormsService(db_session).publish_form(form_id, org_id)

        assert form is None
        assert error == (
            'The question "Assigned Member" is a required Member Lookup, which '
            "the form's link does not show. Make it optional, or turn off "
            "Public Access and fill this form in from Preview & Submit."
        )
        assert await _state(db_session, form_id) == (FormStatus.DRAFT, True)

    async def test_turning_the_link_on_for_a_published_form_is_refused(
        self, db_session
    ):
        org_id, _ = await _org_and_members(db_session)
        form_id, _ = await _form(
            db_session,
            org_id,
            [NAME, LOOKUP],
            status=FormStatus.PUBLISHED,
            is_public=False,
        )

        form, error = await FormsService(db_session).update_form(
            form_id, org_id, {"is_public": True}
        )

        assert form is None
        assert error is not None
        assert '"Assigned Member"' in error
        assert await _state(db_session, form_id) == (FormStatus.PUBLISHED, False)

    async def test_a_form_kept_off_the_link_publishes(self, db_session):
        """The Equipment Assignment template's case: staff fill it in from
        Preview & Submit, where the lookup works."""
        org_id, _ = await _org_and_members(db_session)
        form_id, _ = await _form(
            db_session, org_id, [NAME, LOOKUP], status=FormStatus.DRAFT, is_public=False
        )

        form, error = await FormsService(db_session).publish_form(form_id, org_id)

        assert error is None
        assert form is not None
        assert form.status == FormStatus.PUBLISHED

    async def test_an_optional_lookup_does_not_stop_the_link(self, db_session):
        org_id, _ = await _org_and_members(db_session)
        form_id, _ = await _form(
            db_session,
            org_id,
            [NAME, {**LOOKUP, "required": False}],
            status=FormStatus.DRAFT,
            is_public=True,
        )

        form, error = await FormsService(db_session).publish_form(form_id, org_id)

        assert error is None
        assert form is not None
        assert form.status == FormStatus.PUBLISHED


class TestChangingAFormThatIsOnItsLink:
    async def test_adding_a_required_lookup_is_refused(self, db_session):
        org_id, _ = await _org_and_members(db_session)
        form_id, _ = await _form(
            db_session, org_id, [NAME], status=FormStatus.PUBLISHED, is_public=True
        )

        field, error = await FormsService(db_session).add_field(
            form_id,
            org_id,
            {
                "label": "Assigned Member",
                "field_type": "member_lookup",
                "required": True,
            },
        )

        assert field is None
        assert error is not None
        assert '"Assigned Member"' in error

    async def test_adding_an_optional_lookup_is_allowed(self, db_session):
        org_id, _ = await _org_and_members(db_session)
        form_id, _ = await _form(
            db_session, org_id, [NAME], status=FormStatus.PUBLISHED, is_public=True
        )

        field, error = await FormsService(db_session).add_field(
            form_id,
            org_id,
            {"label": "Referred by", "field_type": "member_lookup", "required": False},
        )

        assert error is None
        assert field is not None

    async def test_making_a_lookup_required_is_refused(self, db_session):
        org_id, _ = await _org_and_members(db_session)
        form_id, (_, lookup_id) = await _form(
            db_session,
            org_id,
            [NAME, {**LOOKUP, "required": False}],
            status=FormStatus.PUBLISHED,
            is_public=True,
        )

        field, error = await FormsService(db_session).update_field(
            lookup_id, form_id, org_id, {"required": True}
        )

        assert field is None
        assert error is not None
        assert '"Assigned Member"' in error

    async def test_turning_a_required_question_into_a_lookup_is_refused(
        self, db_session
    ):
        org_id, _ = await _org_and_members(db_session)
        form_id, (name_id,) = await _form(
            db_session, org_id, [NAME], status=FormStatus.PUBLISHED, is_public=True
        )

        field, error = await FormsService(db_session).update_field(
            name_id, form_id, org_id, {"field_type": "member_lookup"}
        )

        assert field is None
        assert error is not None
        assert '"Item"' in error

    async def test_a_form_already_in_that_state_can_still_be_edited(self, db_session):
        """Existing forms are not broken by the rule: only the changes that
        would create the state are refused."""
        org_id, _ = await _org_and_members(db_session)
        form_id, (name_id, lookup_id) = await _form(
            db_session,
            org_id,
            [NAME, LOOKUP],
            status=FormStatus.PUBLISHED,
            is_public=True,
        )
        service = FormsService(db_session)

        form, error = await service.update_form(
            form_id, org_id, {"name": "Gear assignment"}
        )
        assert error is None
        assert form is not None
        assert form.name == "Gear assignment"

        field, error = await service.update_field(
            name_id, form_id, org_id, {"label": "Item issued"}
        )
        assert error is None
        assert field is not None

        field, error = await service.update_field(
            lookup_id, form_id, org_id, {"help_text": "Who is it for?"}
        )
        assert error is None
        assert field is not None
