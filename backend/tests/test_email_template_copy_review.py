"""Wording the 2026-12-13 template review found wrong or stale.

Each test names a sentence a department's members actually read and pins the
fact it states, so the wording can change but not drift back to the error.

No DB: the template definitions are module-level data.
"""

import pytest

from app.models.email_template import EmailTemplateType
from app.services import email_templates_leave_workflow as leave_templates
from app.services.email_template_service import (
    SAMPLE_CONTEXT,
    EmailTemplateService,
)

pytestmark = pytest.mark.unit

_DEFS = {d["type"]: d for d in EmailTemplateService._DEFAULT_TEMPLATE_DEFS}

_MEETING_WAIVERS = (
    EmailTemplateType.MEETING_WAIVER_REQUESTED,
    EmailTemplateType.MEETING_WAIVER_DECIDED,
    EmailTemplateType.MEETING_WAIVER_WITHDRAWN,
)
_TRAINING_WAIVERS = (
    EmailTemplateType.SESSION_WAIVER_REQUESTED,
    EmailTemplateType.SESSION_WAIVER_DECIDED,
    EmailTemplateType.SESSION_WAIVER_WITHDRAWN,
)


@pytest.mark.parametrize("template_type", _MEETING_WAIVERS)
def test_meeting_waiver_labels_the_meeting_as_a_meeting(template_type):
    defn = _DEFS[template_type]
    assert "Meeting: {{session_title}}" in defn["text"]
    assert "Session:" not in defn["text"]
    assert ">Meeting<" in defn["html"]
    assert ">Session<" not in defn["html"]


@pytest.mark.parametrize("template_type", _TRAINING_WAIVERS)
def test_training_waiver_keeps_the_session_label(template_type):
    defn = _DEFS[template_type]
    assert "Session: {{session_title}}" in defn["text"]
    assert ">Session<" in defn["html"]


@pytest.mark.parametrize("template_type", _MEETING_WAIVERS)
def test_meeting_waiver_description_does_not_call_the_workflow_unbuilt(template_type):
    # The meeting workflow is live (/meetings/waiver-requests), so a
    # description saying these are "not sent until" it exists tells an admin
    # that editing them is pointless.
    assert "not sent until" not in _DEFS[template_type]["description"].lower()


def test_ballot_summary_points_at_where_membership_tiers_are_set():
    defn = _DEFS[EmailTemplateType.BALLOT_ELIGIBILITY_SUMMARY]
    for body in (defn["text"], defn["html"].replace("&gt;", ">")):
        assert "Members > Settings > Membership Tiers" in body
        assert "Organization Settings > Membership Tiers" not in body


def _render(template: str, context: dict) -> str:
    service = EmailTemplateService.__new__(EmailTemplateService)
    return service._replace_variables(template, context, escape_html=False)


def test_cover_named_reads_well_when_the_approver_names_their_own_cover():
    context = {
        **SAMPLE_CONTEXT[EmailTemplateType.LEAVE_COVER_NAMED.value],
        "approver_name": "Captain Maria Lopez",
        "set_by_name": "Captain Maria Lopez",
    }
    text = " ".join(_render(leave_templates.COVER_NAMED_TEXT, context).split())
    assert "Captain Maria Lopez named you" not in text
    assert "in Captain Maria Lopez's place while they are away." in text
    assert "Captain Maria Lopez set this up." in text


def test_cover_cleared_reads_well_when_the_approver_clears_their_own_cover():
    context = {
        **SAMPLE_CONTEXT[EmailTemplateType.LEAVE_COVER_CLEARED.value],
        "approver_name": "Captain Maria Lopez",
        "cleared_by_name": "Captain Maria Lopez",
    }
    text = " ".join(_render(leave_templates.COVER_CLEARED_TEXT, context).split())
    assert "Captain Maria Lopez cleared your cover for Captain Maria Lopez" not in text
    assert "was cleared by Captain Maria Lopez." in text
