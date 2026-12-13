"""
Default Email Templates — Community Outreach

- **Outreach Close-out Reminder** (stored as ``guest_headcount_reminder``) —
  a set number of days after an outreach event ends, one day by default, while
  its guest headcount or its close-out ("How it went") is still unrecorded, to
  whichever of its organizer, alternate or creator holds ``events.manage`` and
  to the Community Outreach Managers, saying what is still to record. Sent
  once per event; see ``guest_headcount_reminder_service``.
- **Outreach Roles Still Open** — a set number of days before an outreach
  event, three by default, while its volunteer signup sheet still has open
  roles, to the same people, naming the roles. Sent once per event; see
  ``outreach_unfilled_roles_service``.
- **Requester Feedback Received** — when a requester answers the feedback
  form on a completed request's status page, to the request's coordinator, or
  failing that the default coordinator, or failing both every member who
  manages events. One per response; see ``outreach_feedback_notice_service``.
- **Requester Feedback Reminder** — to a requester who has not answered the
  feedback form, three days after their request was completed, once. Goes to
  a member of the public, so it carries the public footer; see
  ``outreach_feedback_reminder_service``.

The Outreach Impact report counts an event's audience from that
headcount, so a count that never gets entered leaves the event on the
requester's estimate, or on nothing at all.
"""

from typing import Any, Dict, List

from app.models.email_template import EmailTemplateType
from app.services.email_theme import ACCENT_BLUE, action, build_shell, fact, facts

_CHIP = "Community outreach"

# Every value here is plain text, escaped when it is rendered.
RAW_HTML_VARIABLES: set[str] = set()

HEADCOUNT_REMINDER_SUBJECT = "Close out {{event_title}}"

HEADCOUNT_REMINDER_HTML = build_shell(
    "Close Out the Outreach Event",
    """        <p>Hello {{recipient_name}},</p>
        <p>{{event_title}} has ended, and part of its record is still
        missing.</p>
"""
    + facts(
        [
            [fact("Event", "{{event_title}}"), fact("Date", "{{event_date}}")],
            [fact("Still to record", "{{still_missing}}")],
        ]
    )
    + """        <p>Record it on the event page. The Outreach Impact report counts the
        event's audience from the guest headcount, and totals what was handed
        out from the close-out.</p>
"""
    + action("{{event_url}}", "Close Out the Event"),
    accent=ACCENT_BLUE,
    chip=_CHIP,
)

HEADCOUNT_REMINDER_TEXT = """Close Out the Outreach Event

Hello {{recipient_name}},

{{event_title}} has ended, and part of its record is still missing.

Event: {{event_title}}
Date: {{event_date}}
Still to record: {{still_missing}}

Record it on the event page. The Outreach Impact report counts the event's
audience from the guest headcount, and totals what was handed out from the
close-out.

Close out the event: {{event_url}}

{{footer_text}}"""

UNFILLED_ROLES_SUBJECT = "{{event_title}} still needs volunteers"

UNFILLED_ROLES_HTML = build_shell(
    "Volunteer Roles Still Open",
    """        <p>Hello {{recipient_name}},</p>
        <p>{{event_title}} is coming up, and its volunteer signup sheet still
        has open roles.</p>
"""
    + facts(
        [
            [fact("Event", "{{event_title}}"), fact("Date", "{{event_date}}")],
            [fact("Still needed", "{{roles_needed}}")],
        ]
    )
    + """        <p>From the event page you can email the membership for help, or
        assign someone to an open seat.</p>
"""
    + action("{{event_url}}", "Open the Event"),
    accent=ACCENT_BLUE,
    chip=_CHIP,
)

UNFILLED_ROLES_TEXT = """Volunteer Roles Still Open

Hello {{recipient_name}},

{{event_title}} is coming up, and its volunteer signup sheet still has open
roles.

Event: {{event_title}}
Date: {{event_date}}
Still needed: {{roles_needed}}

From the event page you can email the membership for help, or assign someone
to an open seat.

Open the event: {{event_url}}

{{footer_text}}"""

FEEDBACK_RECEIVED_SUBJECT = "{{low_rating_prefix}}Feedback from {{requester_name}}"

FEEDBACK_RECEIVED_HTML = build_shell(
    "Requester Feedback",
    """        <p>Hello {{recipient_name}},</p>
        <p>{{requester_name}} sent feedback on their {{outreach_type}}
        request.</p>
"""
    + facts(
        [
            [fact("Request", "{{request_title}}"), fact("Visit", "{{visit_date}}")],
            [fact("Rating", "{{rating_text}}")],
        ]
    )
    + """        <p>Their answers are on the request page. Each requester can send
        feedback once, so this is their final word on the visit.</p>
"""
    + action("{{request_url}}", "Read the Feedback"),
    accent=ACCENT_BLUE,
    chip=_CHIP,
)

FEEDBACK_RECEIVED_TEXT = """Requester Feedback

Hello {{recipient_name}},

{{requester_name}} sent feedback on their {{outreach_type}} request.

Request: {{request_title}}
Visit: {{visit_date}}
Rating: {{rating_text}}

Their answers are on the request page. Each requester can send feedback
once, so this is their final word on the visit.

Read the feedback: {{request_url}}

{{footer_text}}"""

FEEDBACK_REMINDER_SUBJECT = "How did the {{outreach_type}} go?"

FEEDBACK_REMINDER_HTML = build_shell(
    "We Would Like Your Feedback",
    """        <p>Hello {{requester_name}},</p>
        <p>Thank you again for inviting {{organization_name}}. If you have a
        couple of minutes, we would like to hear how it went.</p>
"""
    + facts([[fact("Request", "{{request_title}}"), fact("Visit", "{{visit_date}}")]])
    + """        <p>Your answers go straight to the department and help us plan the
        next visit. This is the only reminder we will send.</p>
"""
    + action("{{feedback_url}}", "Share Your Feedback"),
    accent=ACCENT_BLUE,
    chip="Request update",
)

FEEDBACK_REMINDER_TEXT = """We Would Like Your Feedback

Hello {{requester_name}},

Thank you again for inviting {{organization_name}}. If you have a couple of
minutes, we would like to hear how it went.

Request: {{request_title}}
Visit: {{visit_date}}

Your answers go straight to the department and help us plan the next visit.
This is the only reminder we will send.

Share your feedback: {{feedback_url}}

{{footer_text}}"""

# ----------------------------------------------------------------------
# Editor catalogue and samples
# ----------------------------------------------------------------------

_T = EmailTemplateType

TEMPLATE_VARIABLES: Dict[str, List[Dict[str, str]]] = {
    _T.GUEST_HEADCOUNT_REMINDER.value: [
        {"name": "recipient_name", "description": "The officer it is sent to"},
        {"name": "event_title", "description": "The outreach event's title"},
        {"name": "event_date", "description": "The day the event started"},
        {
            "name": "still_missing",
            "description": (
                'What is still to record: "The guest headcount", "How it '
                'went", or both'
            ),
        },
        {"name": "event_url", "description": "Link to the event page"},
    ],
    _T.OUTREACH_UNFILLED_ROLES.value: [
        {"name": "recipient_name", "description": "The officer it is sent to"},
        {"name": "event_title", "description": "The outreach event's title"},
        {"name": "event_date", "description": "The day the event starts"},
        {
            "name": "roles_needed",
            "description": 'The open roles, as "2 x Educator, 1 x Greeter"',
        },
        {"name": "event_url", "description": "Link to the event page"},
    ],
    _T.OUTREACH_FEEDBACK_RECEIVED.value: [
        {"name": "recipient_name", "description": "The officer it is sent to"},
        {"name": "requester_name", "description": "Who sent the feedback"},
        {
            "name": "request_title",
            "description": "The requesting organization, or the requester",
        },
        {"name": "outreach_type", "description": "What was requested"},
        {"name": "visit_date", "description": "The day of the visit"},
        {
            "name": "rating_text",
            "description": 'The rating, as "4 out of 5", or "No rating given"',
        },
        {
            "name": "low_rating_prefix",
            "description": '"Low rating: " when the rating is in the bottom '
            "three-fifths of the scale, otherwise empty",
        },
        {"name": "request_url", "description": "Link to the request page"},
    ],
    _T.OUTREACH_FEEDBACK_REMINDER.value: [
        {"name": "requester_name", "description": "The requester it is sent to"},
        {
            "name": "request_title",
            "description": "The requesting organization, or the requester",
        },
        {"name": "outreach_type", "description": "What was requested"},
        {"name": "visit_date", "description": "The day of the visit"},
        {
            "name": "feedback_url",
            "description": "The requester's status page, where the feedback form is",
        },
    ],
}

SAMPLE_CONTEXT: Dict[str, Dict[str, str]] = {
    _T.GUEST_HEADCOUNT_REMINDER.value: {
        "recipient_name": "Captain Maria Lopez",
        "event_title": "Station 2 Open House",
        "event_date": "October 12, 2026",
        "still_missing": "The guest headcount and how it went",
        "event_url": "https://example.org/events/sample",
    },
    _T.OUTREACH_UNFILLED_ROLES.value: {
        "recipient_name": "Captain Maria Lopez",
        "event_title": "Station 2 Open House",
        "event_date": "October 15, 2026",
        "roles_needed": "2 x Educator, 1 x Greeter",
        "event_url": "https://example.org/events/sample",
    },
    _T.OUTREACH_FEEDBACK_RECEIVED.value: {
        "recipient_name": "Captain Maria Lopez",
        "requester_name": "Priya Natarajan",
        "request_title": "Willow Creek Preschool",
        "outreach_type": "Station Tour",
        "visit_date": "October 12, 2026",
        "rating_text": "3 out of 5",
        "low_rating_prefix": "Low rating: ",
        "request_url": "https://example.org/events/admin/requests/sample",
    },
    _T.OUTREACH_FEEDBACK_REMINDER.value: {
        "requester_name": "Priya Natarajan",
        "request_title": "Willow Creek Preschool",
        "outreach_type": "Station Tour",
        "visit_date": "October 12, 2026",
        "feedback_url": "https://example.org/event-request/status/sample",
    },
}

# The test send greets the admin it goes to.
TEST_RECIPIENT_FIELDS: Dict[str, Dict[str, str]] = {
    _T.GUEST_HEADCOUNT_REMINDER.value: {"recipient_name": "full"},
    _T.OUTREACH_UNFILLED_ROLES.value: {"recipient_name": "full"},
    _T.OUTREACH_FEEDBACK_RECEIVED.value: {"recipient_name": "full"},
    # The requester's name, on a test send, is the admin's: they are who reads
    # it.
    _T.OUTREACH_FEEDBACK_REMINDER.value: {"requester_name": "full"},
}

# Days from today a test send places a date at: the headcount reminder's event
# yesterday, as the real reminder does, and the feedback's visit a few days
# back, about when a requester answers or is reminded to.
SAMPLE_DAYS: Dict[str, Dict[str, int]] = {
    _T.GUEST_HEADCOUNT_REMINDER.value: {"event_date": -1},
    _T.OUTREACH_UNFILLED_ROLES.value: {"event_date": 3},
    _T.OUTREACH_FEEDBACK_RECEIVED.value: {"visit_date": -3},
    _T.OUTREACH_FEEDBACK_REMINDER.value: {"visit_date": -4},
}

DEFAULT_TEMPLATE_DEFS: List[Dict[str, Any]] = [
    {
        "type": _T.GUEST_HEADCOUNT_REMINDER,
        "name": "Outreach Close-out Reminder",
        "subject": HEADCOUNT_REMINDER_SUBJECT,
        "html": HEADCOUNT_REMINDER_HTML,
        "text": HEADCOUNT_REMINDER_TEXT,
        "description": (
            "Sent once, a set number of days after an outreach event ends "
            "(Event settings), while its guest headcount or close-out is "
            "still unrecorded, to its organizers who manage events and the "
            "Community Outreach Managers."
        ),
    },
    {
        "type": _T.OUTREACH_UNFILLED_ROLES,
        "name": "Outreach Roles Still Open",
        "subject": UNFILLED_ROLES_SUBJECT,
        "html": UNFILLED_ROLES_HTML,
        "text": UNFILLED_ROLES_TEXT,
        "description": (
            "Sent once, a set number of days before an outreach event "
            "(Event settings), while its volunteer signup sheet still has "
            "open roles, to its organizers who manage events and the "
            "Community Outreach Managers."
        ),
    },
    {
        "type": _T.OUTREACH_FEEDBACK_RECEIVED,
        "name": "Requester Feedback Received",
        "subject": FEEDBACK_RECEIVED_SUBJECT,
        "html": FEEDBACK_RECEIVED_HTML,
        "text": FEEDBACK_RECEIVED_TEXT,
        "description": (
            "Sent when a requester answers the feedback form on a completed "
            "outreach request, to its coordinator, or failing that the default "
            "coordinator, or failing both every member who manages events."
        ),
    },
    {
        "type": _T.OUTREACH_FEEDBACK_REMINDER,
        "name": "Requester Feedback Reminder",
        "subject": FEEDBACK_REMINDER_SUBJECT,
        "html": FEEDBACK_REMINDER_HTML,
        "text": FEEDBACK_REMINDER_TEXT,
        "footer": "public",
        "description": (
            "Sent once to an outreach requester who has not answered the "
            "feedback form, three days after their request was completed."
        ),
    },
]
