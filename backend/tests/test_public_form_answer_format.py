"""The pages with no sign-in are sent each question's validation pattern.

They check an answer against it before the form is sent (owner decision
2026-12-28). The server's own check on submit is unchanged.
"""

import uuid

import pytest

from app.models.forms import FormField
from app.schemas.forms import PublicFormFieldResponse
from app.schemas.membership_pipeline import PublicFollowUpFormField

pytestmark = pytest.mark.unit


def _field(pattern: str | None) -> FormField:
    return FormField(
        id=str(uuid.uuid4()),
        label="ZIP code",
        field_type="text",
        required=False,
        validation_pattern=pattern,
        sort_order=0,
        width="full",
        is_sensitive=False,
    )


@pytest.mark.parametrize("schema", [PublicFormFieldResponse, PublicFollowUpFormField])
@pytest.mark.parametrize("pattern", [r"\d{5}", None])
def test_a_public_question_carries_its_validation_pattern(schema, pattern):
    served = schema.model_validate(_field(pattern)).model_dump()

    assert served["validation_pattern"] == pattern
