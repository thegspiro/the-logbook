"""Wording the 2026-12-13 template review found wrong or stale.

Each test names a sentence a department's members actually read and pins the
fact it states, so the wording can change but not drift back to the error.

No DB: the template definitions are module-level data.
"""

import re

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


@pytest.mark.parametrize("template_type", sorted(_DEFS, key=lambda t: t.value))
def test_no_default_hedges_a_plural(template_type):
    """ "1 item(s)" is how a form talks. A count reads right for one and for
    many when it stands beside its label instead."""
    defn = _DEFS[template_type]
    for part in ("subject", "html", "text"):
        assert not re.search(r"\w\((?:s|es|ies)\)", defn[part]), part


@pytest.mark.parametrize(
    "template_type",
    [
        EmailTemplateType.MEMBER_DROPPED,
        EmailTemplateType.PROPERTY_RETURN_REMINDER,
    ],
)
def test_property_notices_give_the_number_of_items(template_type):
    defn = _DEFS[template_type]
    assert "Outstanding Items: {{item_count}}\n" in defn["text"]
    assert ">{{item_count}}<" in defn["html"]


def test_course_and_leave_notices_still_give_their_counts():
    course = _DEFS[EmailTemplateType.EXTERNAL_COURSE_MATCH]
    leave = _DEFS[EmailTemplateType.OPEN_ENDED_LEAVE_DIGEST]
    for part in ("html", "text"):
        assert "{{course_count}}." in course[part]
        assert "{{leave_count}}." in leave[part]


def test_the_series_end_reminder_gives_the_date_not_a_guess():
    """It goes out for any series ending within 180 days, so one set up in May
    to end in July was told "approximately 6 months"."""
    defn = _DEFS[EmailTemplateType.SERIES_END_REMINDER]
    for part in ("html", "text"):
        assert "6 months" not in defn[part], part
        assert "ends on {{series_end_date}}" in defn[part], part
