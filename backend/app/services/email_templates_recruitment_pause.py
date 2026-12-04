"""
Default Email Templates — Recruitment Pause

- **Application Received While Recruitment Is Paused** — to an applicant
  whose application arrived while the pipeline was paused in "hold" mode. It
  takes the place of the pipeline's own stage emails, which do not go out
  until recruitment re-opens.
- **Recruitment Re-opened** — to every applicant the pause was holding, when
  recruitment re-opens and their application starts moving.

Both are sent by ``RecruitmentPauseService``. A department that wants no email
at one of these moments switches that template off.
"""

from typing import Any, Dict, List

from app.models.email_template import EmailTemplateType
from app.services.email_theme import ACCENT_GREEN, ACCENT_SLATE, build_shell

PAUSED_SUBJECT = "We received your application — {{organization_name}}"

PAUSED_HTML = build_shell(
    "Application Received",
    """        <p>Hello {{first_name}},</p>
        <p>Thank you for applying to join {{organization_name}}. We received
        your application on <strong>{{received_date}}</strong>.</p>
        <p>We are not processing new applications at the moment, so yours
        will be kept on file. {{reopening_note}}</p>
        <p>We will email you when recruitment re-opens. You do not need to
        apply again.</p>""",
    accent=ACCENT_SLATE,
    chip="Recruitment paused",
)

PAUSED_TEXT = """Application Received

Hello {{first_name}},

Thank you for applying to join {{organization_name}}. We received your
application on {{received_date}}.

We are not processing new applications at the moment, so yours will be kept
on file. {{reopening_note}}

We will email you when recruitment re-opens. You do not need to apply again.

{{footer_text}}"""

REOPENED_SUBJECT = "Recruitment has re-opened — {{organization_name}}"

REOPENED_HTML = build_shell(
    "Recruitment Has Re-opened",
    """        <p>Hello {{first_name}},</p>
        <p>{{organization_name}} has re-opened recruitment, and the
        application we were holding for you is moving forward again. You do
        not need to apply again.</p>
        <p>We will be in touch about the next step. If you are no longer
        interested in joining, please let us know.</p>""",
    accent=ACCENT_GREEN,
    chip="Recruitment open",
)

REOPENED_TEXT = """Recruitment Has Re-opened

Hello {{first_name}},

{{organization_name}} has re-opened recruitment, and the application we were
holding for you is moving forward again. You do not need to apply again.

We will be in touch about the next step. If you are no longer interested in
joining, please let us know.

{{footer_text}}"""


def reopening_note(reopen_date: str) -> str:
    """The sentence naming the planned re-opening date, or nothing.

    A pause need not have a date, and a default body that said "on ." would be
    worse than one that says nothing.
    """
    if not reopen_date:
        return ""
    return f"We expect to re-open recruitment on {reopen_date}."


# ----------------------------------------------------------------------
# Editor catalogue and samples
# ----------------------------------------------------------------------

_T = EmailTemplateType

_APPLICANT = [
    {"name": "first_name", "description": "Applicant's first name"},
    {"name": "applicant_name", "description": "Applicant's full name"},
]

TEMPLATE_VARIABLES: Dict[str, List[Dict[str, str]]] = {
    _T.APPLICATION_RECRUITMENT_PAUSED.value: [
        *_APPLICANT,
        {
            "name": "received_date",
            "description": "Date the application arrived, in the department's timezone",
        },
        {
            "name": "reopen_date",
            "description": "Planned re-opening date; empty when the pause has none",
        },
        {
            "name": "reopening_note",
            "description": "A sentence naming the re-opening date; empty when the pause has none",
        },
    ],
    _T.APPLICATION_RECRUITMENT_REOPENED.value: [*_APPLICANT],
}

SAMPLE_CONTEXT: Dict[str, Dict[str, str]] = {
    _T.APPLICATION_RECRUITMENT_PAUSED.value: {
        "first_name": "Alex",
        "applicant_name": "Alex Johnson",
        "received_date": "March 3, 2026",
        "reopen_date": "June 1, 2026",
        "reopening_note": reopening_note("June 1, 2026"),
    },
    _T.APPLICATION_RECRUITMENT_REOPENED.value: {
        "first_name": "Alex",
        "applicant_name": "Alex Johnson",
    },
}

# The test send greets the admin it goes to.
TEST_RECIPIENT_FIELDS: Dict[str, Dict[str, str]] = {
    _T.APPLICATION_RECRUITMENT_PAUSED.value: {
        "first_name": "first",
        "applicant_name": "full",
    },
    _T.APPLICATION_RECRUITMENT_REOPENED.value: {
        "first_name": "first",
        "applicant_name": "full",
    },
}

# Days from today a test send places each date at: received today, re-opening
# in two months.
SAMPLE_DAYS: Dict[str, Dict[str, int]] = {
    _T.APPLICATION_RECRUITMENT_PAUSED.value: {"received_date": 0, "reopen_date": 60},
}

# The re-opening sentence quotes the same date as ``reopen_date``.
SAMPLE_PROSE_DAYS: Dict[str, Dict[str, int]] = {
    _T.APPLICATION_RECRUITMENT_PAUSED.value: {"reopening_note": 60},
}

DEFAULT_TEMPLATE_DEFS: List[Dict[str, Any]] = [
    {
        "type": _T.APPLICATION_RECRUITMENT_PAUSED,
        "footer": "public",
        "name": "Application Received While Recruitment Is Paused",
        "subject": PAUSED_SUBJECT,
        "html": PAUSED_HTML,
        "text": PAUSED_TEXT,
        "description": (
            "Sent to an applicant whose application arrives while recruitment "
            "is paused and applications are being kept on file. It replaces "
            "the pipeline's own emails until recruitment re-opens. Switch it "
            "off to send nothing."
        ),
    },
    {
        "type": _T.APPLICATION_RECRUITMENT_REOPENED,
        "footer": "public",
        "name": "Recruitment Re-opened",
        "subject": REOPENED_SUBJECT,
        "html": REOPENED_HTML,
        "text": REOPENED_TEXT,
        "description": (
            "Sent when recruitment re-opens to every applicant the pause was "
            "holding: those who applied during it and, where the pause froze "
            "them, those already in the pipeline. Switch it off to re-open "
            "without an email."
        ),
    },
]
