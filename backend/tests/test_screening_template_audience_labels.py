"""The templates screen's labels name who the screening emails reach.

The scheduling confirmation goes to applicants as well as members
(``ScreeningScheduleNotices`` sends it to an open prospect at the address on
their application), so a description or variable hint that says only
"member" tells an officer editing the wording that applicants never see it.
"""

import pytest

from app.models.email_template import EmailTemplateType
from app.services.email_templates_medical_screening import (
    DEFAULT_TEMPLATE_DEFS,
    TEMPLATE_VARIABLES,
)

pytestmark = pytest.mark.unit


def _definition(template_type: EmailTemplateType) -> dict:
    return next(d for d in DEFAULT_TEMPLATE_DEFS if d["type"] == template_type)


def test_the_scheduling_confirmation_says_applicants_receive_it():
    description = _definition(EmailTemplateType.SCREENING_SCHEDULED)["description"]
    assert "member or applicant" in description
    assert "private physicals page" in description


def test_the_recipient_hint_names_applicants_too():
    hints = {
        v["name"]: v["description"]
        for v in TEMPLATE_VARIABLES[EmailTemplateType.SCREENING_SCHEDULED.value]
    }
    assert hints["recipient_name"] == "The member or applicant"
    assert hints["info_url"] == (
        "Link to the physicals information page, or an applicant's private page"
    )
