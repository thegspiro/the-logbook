"""
Default Email Templates — Medical Screening

- **Screening Scheduled** — to the member when an officer records their
  medical screening as scheduled for a date that has not passed, or moves it
  to a new date. Points the member at the department's physicals information
  page, where the office, what to bring and the forms to fill in are posted.
  Sent by ``ScreeningScheduleNotices``; see ``screening_schedule_notice_service``.
- **Screening Appointment Reminder** — to the member, or the applicant still
  in the pipeline, the day before a screening they are scheduled for, in the
  department's timezone. Sent by
  the daily ``medical_screening_appointment_reminders`` task; see
  ``screening_appointment_reminder_service``.
- **Screening Due Reminder** — to the member 90, 60, 30 and 7 days before a
  screening falls due. Built in code until 2026-12-05; the default keeps that
  wording and subject, and now points at the information page rather than
  the dashboard. Sent by ``ScreeningReminderService``.
- **Medical Clearance Digest** — each morning, to everyone who holds
  ``medical_screening.view``: the members seated in medical-gated seats over
  the next 14 days who will not be cleared on the day of their shift. Names
  the member, the date and the seat; never the requirement. Sent by
  ``MedicalClearanceDigestService``.

What it may say is narrower than most notices, because a screening is PHI:
the requirement's name and the date, never a result, status or note. The
subject names neither the member nor the screening, since subjects reach mail
previews and logs. Neither is ever copied to anyone (``RECIPIENT_ONLY_TYPES`` in
``email_template_service``).
"""

import html
from datetime import date, time
from typing import Any, Dict, List, Mapping, Optional, Tuple

from app.models.email_template import EmailTemplateType
from app.services.email_theme import (
    ACCENT_AMBER,
    ACCENT_BLUE,
    action,
    build_shell,
    fact,
    facts,
)
from app.utils.positions import POSITION_LABELS

_CHIP = "Medical screening"

# ``office_details_html`` is built here, from escaped values, by
# ``office_details`` below; ``members_html`` by
# ``medical_clearance_digest_service`` the same way. Neither carries a value
# unescaped.
RAW_HTML_VARIABLES: set[str] = {"office_details_html", "members_html"}

SCHEDULED_SUBJECT = "Your appointment is scheduled for {{scheduled_date}}"

SCHEDULED_HTML = build_shell(
    "Your Screening Is Scheduled",
    """        <p>Hello {{recipient_name}},</p>
        <p>Your <strong>{{screening_name}}</strong> has been scheduled for
        <strong>{{scheduled_date}}</strong>.</p>
"""
    + facts([[fact("Date", "{{scheduled_date}}")]])
    + """{{office_details_html}}
        <p>The information page has the forms to bring, how to prepare and
        answers to common questions. If the date does not work for you,
        contact your department's medical officer.</p>
"""
    + action("{{info_url}}", "Open the Information Page"),
    accent=ACCENT_BLUE,
    chip=_CHIP,
)

SCHEDULED_TEXT = """Your Screening Is Scheduled

Hello {{recipient_name}},

Your {{screening_name}} has been scheduled for {{scheduled_date}}.
{{office_details_text}}
The information page has the forms to bring, how to prepare and answers to
common questions. If the date does not work for you, contact your
department's medical officer.

Information page: {{info_url}}

{{footer_text}}"""


def time_label(at: Optional[time]) -> str:
    """``9:30 AM`` for an appointment time, ``""`` for none."""
    if at is None:
        return ""
    return at.strftime("%I:%M %p").lstrip("0")


def appointment_when(on: date, at: Optional[time]) -> str:
    """The ``scheduled_date`` variable: the date, and the time when set.

    The time rides in the same variable so a template a department saved
    before times existed shows it without being edited.
    """
    day = on.strftime("%B %d, %Y")
    return f"{day} at {time_label(at)}" if at is not None else day


def _address_lines(page: Mapping[str, Optional[str]]) -> List[str]:
    lines = [page.get("address_line1") or "", page.get("address_line2") or ""]
    city_state = ", ".join(filter(None, [page.get("city"), page.get("state")]))
    if city_state and page.get("zip_code"):
        city_state += f" {page.get('zip_code')}"
    lines.append(city_state)
    return [line.strip() for line in lines if line and line.strip()]


def office_variables(page: Optional[Mapping[str, Optional[str]]]) -> Dict[str, str]:
    """The office fields as single-line template variables, blank when unset."""
    page = page or {}
    return {
        "office_name": (page.get("office_name") or "").strip(),
        "office_address": ", ".join(_address_lines(page)),
        "office_phone": (page.get("phone") or "").strip(),
        "office_hours": (page.get("hours") or "").strip(),
    }


def office_details(page: Optional[Mapping[str, Optional[str]]]) -> Tuple[str, str]:
    """The "where" block for the default body, as ``(html, text)``.

    Empty strings when the department has posted no office, so the default
    body reads cleanly before the information page is filled in. Every value
    is escaped here, which is what lets ``office_details_html`` be a raw
    variable.
    """
    page = page or {}
    variables = office_variables(page)
    rows: List[List[tuple]] = []
    text_lines: List[str] = []
    where = [variables["office_name"], *_address_lines(page)]
    where = [line for line in where if line]
    if where:
        rows.append([fact("Where", "<br>".join(html.escape(line) for line in where))])
        text_lines.append("Where: " + ", ".join(where))
    contact: List[tuple] = []
    if variables["office_phone"]:
        contact.append(fact("Phone", html.escape(variables["office_phone"])))
        text_lines.append(f"Phone: {variables['office_phone']}")
    if variables["office_hours"]:
        contact.append(
            fact(
                "Hours",
                html.escape(variables["office_hours"]).replace("\n", "<br>"),
            )
        )
        text_lines.append(f"Hours: {variables['office_hours']}")
    if contact:
        rows.append(contact)
    if not rows:
        return "", ""
    return facts(rows), "\n" + "\n".join(text_lines) + "\n"


APPOINTMENT_SUBJECT = "Reminder: your appointment is tomorrow"

APPOINTMENT_HTML = build_shell(
    "Your Screening Is Tomorrow",
    """        <p>Hello {{recipient_name}},</p>
        <p>A reminder that your <strong>{{screening_name}}</strong> is
        scheduled for tomorrow, <strong>{{scheduled_date}}</strong>.</p>
"""
    + facts([[fact("Date", "{{scheduled_date}}")]])
    + """{{office_details_html}}
        <p>Check the information page for the forms to bring and how to
        prepare. If you cannot make it, contact your department's medical
        officer.</p>
"""
    + action("{{info_url}}", "Open the Information Page"),
    accent=ACCENT_BLUE,
    chip=_CHIP,
)

APPOINTMENT_TEXT = """Your Screening Is Tomorrow

Hello {{recipient_name}},

A reminder that your {{screening_name}} is scheduled for tomorrow,
{{scheduled_date}}.
{{office_details_text}}
Check the information page for the forms to bring and how to prepare. If you
cannot make it, contact your department's medical officer.

Information page: {{info_url}}

{{footer_text}}"""


# The morning of the appointment, for one booked after the day-before run
# (owner, 2026-12-07). Same variables and the same care as the day-before one.
DAY_OF_SUBJECT = "Reminder: your appointment is today"

DAY_OF_HTML = build_shell(
    "Your Screening Is Today",
    """        <p>Hello {{recipient_name}},</p>
        <p>A reminder that your <strong>{{screening_name}}</strong> is
        scheduled for today, <strong>{{scheduled_date}}</strong>.</p>
"""
    + facts([[fact("Date", "{{scheduled_date}}")]])
    + """{{office_details_html}}
        <p>Check the information page for the forms to bring and how to
        prepare. If you cannot make it, contact your department's medical
        officer.</p>
"""
    + action("{{info_url}}", "Open the Information Page"),
    accent=ACCENT_BLUE,
    chip=_CHIP,
)

DAY_OF_TEXT = """Your Screening Is Today

Hello {{recipient_name}},

A reminder that your {{screening_name}} is scheduled for today,
{{scheduled_date}}.
{{office_details_text}}
Check the information page for the forms to bring and how to prepare. If you
cannot make it, contact your department's medical officer.

Information page: {{info_url}}

{{footer_text}}"""


# The subject the reminder has always had; screening_reminder_service exports
# it as SUBJECT. It names no screening, for the reason in the module docstring.
REMINDER_SUBJECT = "A medical screening is due soon"

REMINDER_HTML = build_shell(
    "Medical Screening Due",
    """        <p>Hello {{recipient_name}},</p>
        <p>Your <strong>{{screening_name}}</strong> is due on
        <strong>{{due_date}}</strong> ({{due_when}}). Please arrange it before
        then so you stay compliant.</p>
"""
    + facts([[fact("Due", "{{due_date}}")]])
    + """{{office_details_html}}
        <p>The information page says where to go, how to book and what to
        bring. Your department's medical officer can help with anything it
        does not answer.</p>
"""
    + action("{{info_url}}", "Open the Information Page"),
    accent=ACCENT_AMBER,
    chip=_CHIP,
)

REMINDER_TEXT = """Medical Screening Due

Hello {{recipient_name}},

Your {{screening_name}} is due on {{due_date}} ({{due_when}}). Please arrange
it before then so you stay compliant.
{{office_details_text}}
The information page says where to go, how to book and what to bring. Your
department's medical officer can help with anything it does not answer.

Information page: {{info_url}}

{{footer_text}}"""

# The digest's subject names no member: subjects reach mail previews and logs.
DIGEST_SUBJECT = "Scheduled members who need medical clearance ({{member_count}})"

DIGEST_HTML = build_shell(
    "Medical Clearance for Upcoming Shifts",
    """        <p>Hello {{recipient_name}},</p>
        <p>These members are scheduled in seats the department requires
        medical clearance for, over the next {{window_days}} days, and will not
        be cleared on the day of their shift.</p>
        {{members_html}}
        <p>Bring their screenings up to date before then, or ask the scheduler
        to move them. This list goes only to members who can view medical
        screening.</p>
""" + action("{{screening_url}}", "Open Medical Screening"),
    accent=ACCENT_AMBER,
    chip=_CHIP,
)

DIGEST_TEXT = """Medical Clearance for Upcoming Shifts

Hello {{recipient_name}},

These members are scheduled in seats the department requires medical clearance
for, over the next {{window_days}} days, and will not be cleared on the day of
their shift.

{{members_text}}

Bring their screenings up to date before then, or ask the scheduler to move
them. This list goes only to members who can view medical screening.

Medical screening: {{screening_url}}

{{footer_text}}"""

# ----------------------------------------------------------------------
# Editor catalogue and samples
# ----------------------------------------------------------------------

_T = EmailTemplateType

TEMPLATE_VARIABLES: Dict[str, List[Dict[str, str]]] = {
    _T.SCREENING_SCHEDULED.value: [
        {"name": "recipient_name", "description": "The member or applicant"},
        {
            "name": "screening_name",
            "description": "The screening requirement, e.g. Annual Physical",
        },
        {
            "name": "scheduled_date",
            "description": "The appointment date, with its time when one is set",
        },
        {
            "name": "scheduled_time",
            "description": "The appointment time on its own; empty if none is set",
        },
        {"name": "office_name", "description": "Office from the information page"},
        {"name": "office_address", "description": "Office address, on one line"},
        {"name": "office_phone", "description": "Office phone number"},
        {"name": "office_hours", "description": "Office hours"},
        {
            "name": "office_details_html",
            "description": "Office, address, phone and hours as a block; empty if none posted",
        },
        {
            "name": "office_details_text",
            "description": "The same block for the plain-text version",
        },
        {
            "name": "info_url",
            "description": (
                "Link to the physicals information page, or an applicant's "
                "private page"
            ),
        },
    ],
    _T.SCREENING_EXPIRY_REMINDER.value: [
        {"name": "recipient_name", "description": "The member"},
        {
            "name": "screening_name",
            "description": "The screening requirement, e.g. Annual Physical",
        },
        {"name": "due_date", "description": "When the screening falls due"},
        {"name": "due_when", "description": "How far off that is, e.g. in 30 days"},
        {"name": "office_name", "description": "Office from the information page"},
        {"name": "office_address", "description": "Office address, on one line"},
        {"name": "office_phone", "description": "Office phone number"},
        {"name": "office_hours", "description": "Office hours"},
        {
            "name": "office_details_html",
            "description": "Office, address, phone and hours as a block; empty if none posted",
        },
        {
            "name": "office_details_text",
            "description": "The same block for the plain-text version",
        },
        {"name": "info_url", "description": "Link to the physicals information page"},
    ],
}

# Same variables as the confirmation: both describe one appointment.
TEMPLATE_VARIABLES[_T.MEDICAL_CLEARANCE_DIGEST.value] = [
    {"name": "recipient_name", "description": "The member receiving the digest"},
    {"name": "member_count", "description": "How many members are listed"},
    {"name": "window_days", "description": "How many days ahead the list looks"},
    {
        "name": "members_html",
        "description": "Each member listed with the date and seat of their shift",
    },
    {"name": "members_text", "description": "Plain-text version of the list"},
    {"name": "screening_url", "description": "Link to the medical screening page"},
]

TEMPLATE_VARIABLES[_T.SCREENING_APPOINTMENT_REMINDER.value] = TEMPLATE_VARIABLES[
    _T.SCREENING_SCHEDULED.value
]
TEMPLATE_VARIABLES[_T.SCREENING_APPOINTMENT_DAY_OF.value] = TEMPLATE_VARIABLES[
    _T.SCREENING_SCHEDULED.value
]

_SAMPLE_PAGE = {
    "office_name": "Northside Occupational Health",
    "address_line1": "250 Hospital Drive, Suite 4",
    "city": "Anytown",
    "state": "CA",
    "zip_code": "90210",
    "phone": "(555) 010-2000",
    "hours": "Mon-Fri 7:30 AM - 3:30 PM",
}
_SAMPLE_HTML, _SAMPLE_TEXT = office_details(_SAMPLE_PAGE)

SAMPLE_CONTEXT: Dict[str, Dict[str, str]] = {
    _T.SCREENING_SCHEDULED.value: {
        "recipient_name": "Alex",
        "screening_name": "Annual Physical",
        "scheduled_date": "January 12, 2027 at 9:30 AM",
        "scheduled_time": "9:30 AM",
        **office_variables(_SAMPLE_PAGE),
        "office_details_html": _SAMPLE_HTML,
        "office_details_text": _SAMPLE_TEXT,
        "info_url": "https://example.org/medical-screening/info",
    },
    _T.SCREENING_EXPIRY_REMINDER.value: {
        "recipient_name": "Alex",
        "screening_name": "Annual Physical",
        "due_date": "January 12, 2027",
        "due_when": "in 30 days",
        **office_variables(_SAMPLE_PAGE),
        "office_details_html": _SAMPLE_HTML,
        "office_details_text": _SAMPLE_TEXT,
        "info_url": "https://example.org/medical-screening/info",
    },
}
# The seat is printed under the label the real digest uses, so the preview an
# officer checks names it the way the email in their inbox will.
_SAMPLE_SEAT = f"January 12, 2027 &middot; {POSITION_LABELS['driver']}"
SAMPLE_CONTEXT[_T.MEDICAL_CLEARANCE_DIGEST.value] = {
    "recipient_name": "Captain Maria Lopez",
    "member_count": "1",
    "window_days": "14",
    "members_html": facts([[fact("Alex Johnson", _SAMPLE_SEAT)]]),
    "members_text": f"- Alex Johnson, January 12, 2027, {POSITION_LABELS['driver']}",
    "screening_url": "https://example.org/medical-screening?tab=compliance",
}
SAMPLE_CONTEXT[_T.SCREENING_APPOINTMENT_REMINDER.value] = dict(
    SAMPLE_CONTEXT[_T.SCREENING_SCHEDULED.value]
)
SAMPLE_CONTEXT[_T.SCREENING_APPOINTMENT_DAY_OF.value] = dict(
    SAMPLE_CONTEXT[_T.SCREENING_SCHEDULED.value]
)

# The test send greets the admin it goes to.
TEST_RECIPIENT_FIELDS: Dict[str, Dict[str, str]] = {
    _T.SCREENING_SCHEDULED.value: {"recipient_name": "first"},
    _T.SCREENING_APPOINTMENT_REMINDER.value: {"recipient_name": "first"},
    _T.SCREENING_APPOINTMENT_DAY_OF.value: {"recipient_name": "first"},
    _T.SCREENING_EXPIRY_REMINDER.value: {"recipient_name": "first"},
    _T.MEDICAL_CLEARANCE_DIGEST.value: {"recipient_name": "full"},
}

# Days from today a test send places the appointment at: two weeks out.
SAMPLE_DAYS: Dict[str, Dict[str, int]] = {
    _T.SCREENING_SCHEDULED.value: {"scheduled_date": 14},
    # Tomorrow, as the real reminder is.
    _T.SCREENING_APPOINTMENT_REMINDER.value: {"scheduled_date": 1},
    # Today, as the real day-of reminder is.
    _T.SCREENING_APPOINTMENT_DAY_OF.value: {"scheduled_date": 0},
    # Thirty days out, one of the real reminder's tiers.
    _T.SCREENING_EXPIRY_REMINDER.value: {"due_date": 30},
}

# Dates quoted inside the digest's list: the sample shift is a week after the
# test send, inside the digest's 14-day window.
SAMPLE_PROSE_DAYS: Dict[str, Dict[str, int]] = {
    _T.MEDICAL_CLEARANCE_DIGEST.value: {"members_html": 7, "members_text": 7},
}

DEFAULT_TEMPLATE_DEFS: List[Dict[str, Any]] = [
    {
        "type": _T.SCREENING_SCHEDULED,
        "name": "Medical Screening Scheduled",
        "subject": SCHEDULED_SUBJECT,
        "html": SCHEDULED_HTML,
        "text": SCHEDULED_TEXT,
        "description": (
            "Sent to a member or applicant when an officer schedules their "
            "medical screening, or moves it to a new date. Links to the "
            "physicals information page; an applicant's links to their "
            "private physicals page. Names the screening and the date only, "
            "and is never copied to anyone."
        ),
    },
    {
        "type": _T.SCREENING_APPOINTMENT_REMINDER,
        "name": "Medical Screening Appointment Reminder",
        "subject": APPOINTMENT_SUBJECT,
        "html": APPOINTMENT_HTML,
        "text": APPOINTMENT_TEXT,
        "description": (
            "Sent to a member or applicant the day before a medical screening "
            "they are scheduled for; an applicant's links to their private "
            "physicals page. Skipped when the confirmation went out in the last "
            "24 hours, which leaves it to the day-of reminder. Names the "
            "screening and the date only, and is never copied to anyone."
        ),
    },
    {
        "type": _T.SCREENING_APPOINTMENT_DAY_OF,
        "name": "Medical Screening Day-Of Reminder",
        "subject": DAY_OF_SUBJECT,
        "html": DAY_OF_HTML,
        "text": DAY_OF_TEXT,
        "description": (
            "Sent the morning of a medical screening that did not get its "
            "day-before reminder, usually because it was booked after that "
            "day's run. Skipped when it was booked that same day or its time "
            "has already passed. Names the screening and the date only, and "
            "is never copied to anyone."
        ),
    },
    {
        "type": _T.SCREENING_EXPIRY_REMINDER,
        "name": "Medical Screening Due Reminder",
        "subject": REMINDER_SUBJECT,
        "html": REMINDER_HTML,
        "text": REMINDER_TEXT,
        "description": (
            "Sent to a member 90, 60, 30 and 7 days before a medical screening "
            "falls due (only the most urgent tier reached). Links to the "
            "physicals information page. Names the screening and the date "
            "only, and is never copied to anyone."
        ),
    },
    {
        "type": _T.MEDICAL_CLEARANCE_DIGEST,
        "name": "Medical Clearance Digest",
        "subject": DIGEST_SUBJECT,
        "html": DIGEST_HTML,
        "text": DIGEST_TEXT,
        "description": (
            "Sent each morning to everyone who can view medical screening, "
            "when members seated in seats that need medical clearance over "
            "the next 14 days will not be cleared on the day of their shift. "
            "Names the member, the date and the seat, never the requirement, "
            "and is never copied to anyone."
        ),
    },
]
