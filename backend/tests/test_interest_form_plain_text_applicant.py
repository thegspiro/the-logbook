"""
An interest-form applicant's record holds the plain text they typed.

``FormsService`` stores each answer as typed (FORM2-5), and the interest-form
mapping copies it onto the applicant unchanged, so "O'Brien" is not
``O&#x27;Brien`` on the pipeline screens and text that looks like an HTML
entity is not turned into the character it names. React escapes it when it
renders. DB mocked; no MySQL.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest

from app.services.forms_service import FormsService
from app.services.membership_pipeline_service import MembershipPipelineService

pytestmark = pytest.mark.unit


def _field(label, field_type="text"):
    return SimpleNamespace(id=str(uuid4()), label=label, field_type=field_type)


async def test_the_applicant_record_gets_the_text_the_applicant_typed():
    fields = [
        _field("First Name"),
        _field("Last Name"),
        _field("Email", "email"),
        _field("Why are you interested", "textarea"),
    ]
    typed = {
        "first_name": "O'Brien",
        "last_name": "Smith & Jones",
        "email": "o'brien@example.com",
        "interest_reason": 'I\'d like to "help" <now> &amp; later',
    }
    data = {
        fields[0].id: typed["first_name"],
        fields[1].id: typed["last_name"],
        fields[2].id: typed["email"],
        fields[3].id: typed["interest_reason"],
    }
    submission = SimpleNamespace(
        id=str(uuid4()), form_id=str(uuid4()), organization_id=str(uuid4()), data=data
    )
    form = SimpleNamespace(id=submission.form_id, fields=fields)

    no_existing = MagicMock()
    no_existing.scalars.return_value.first.return_value = None
    db = MagicMock()
    db.execute = AsyncMock(return_value=no_existing)

    captured = {}

    async def create_prospect(self, organization_id, data, created_by=None, **_):
        captured.update(data)
        return SimpleNamespace(id=str(uuid4()), form_submission_id=submission.id)

    with (
        patch.object(
            FormsService, "_resolve_pipeline_for_form", AsyncMock(return_value=None)
        ),
        patch.object(FormsService, "_complete_form_submission_step", AsyncMock()),
        patch.object(MembershipPipelineService, "create_prospect", create_prospect),
    ):
        result = await FormsService(db)._process_membership_interest(
            submission, integration=None, form=form
        )

    assert result["success"] is True, result
    for key, value in typed.items():
        assert captured[key] == value
