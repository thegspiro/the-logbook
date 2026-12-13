"""
The email template preview's member picker fills only the recipient's fields.

A preview with a member picked used to stamp that member into every name
variable, so the evaluation reminder greeted Terry and also listed Terry as
the member being evaluated, while its sentence named the sample member. The
evaluator read as the one being evaluated.
"""

from types import SimpleNamespace

import pytest

from app.api.v1.endpoints.email_templates import _preview_member_context
from app.models.email_template import EmailTemplateType
from app.services.email_template_service import SAMPLE_CONTEXT

pytestmark = pytest.mark.unit

TERRY = SimpleNamespace(
    first_name="John",
    last_name="Bingham",
    preferred_name="Terry",
    username="tbingham",
    email="terry@example.org",
)

EVALUATION_STEP_TYPES = [
    EmailTemplateType.EVALUATION_STEP_WAITING.value,
    EmailTemplateType.EVALUATION_DEADLINE_REMINDER.value,
    EmailTemplateType.EVALUATION_OVERDUE.value,
]


@pytest.mark.parametrize("template_type", EVALUATION_STEP_TYPES)
def test_evaluation_preview_greets_the_member_but_keeps_who_is_evaluated(
    template_type,
):
    values = _preview_member_context(template_type, TERRY, None)

    assert values == {"recipient_name": "Terry Bingham"}
    assert SAMPLE_CONTEXT[template_type]["member_name"] == "Alex Johnson"


def test_a_notice_about_the_member_still_names_them():
    # Here the member is the person the notice is about and its greeting.
    values = _preview_member_context("member_dropped", TERRY, None)

    assert values == {"member_name": "Terry Bingham"}


def test_a_type_with_no_recipient_fields_fills_every_name():
    values = _preview_member_context("it_password_notification", TERRY, None)

    assert values["user_name"] == "Terry Bingham"
    assert values["member_name"] == "Terry Bingham"
    assert values["first_name"] == "Terry"
    assert values["user_email"] == "terry@example.org"
