"""
Default Email Templates — Leave Reminders, Digest and Requests

- **Leave Ending Reminder** — to the member, the department's chosen number
  of days before their leave ends, saying when their requirements resume.
- **Leave Ending (Officers)** — the same date to the officers who manage
  leave, when the department copies them.
- **Open-Ended Leave Digest** — once a month to the officers who manage
  leave, listing leaves with no end date that began six or more months ago,
  so none is forgotten. Not sent when there are none.
- **Leave Request Submitted** — to each member who may decide a request,
  with the dates, whether a reason was given, and the department's rule.
- **Leave Request Denied** — to the member, with who decided and their note.
  An approval is told by the Leave of Absence Notice instead, which already
  carries the dates and what the leave does to the member's training.

**Neither a leave's reason nor its type is in any of them**, for the reason
``email_templates_leave`` gives: both are often medical, and email leaves the
department's control once it is sent.
"""

from typing import Any, Dict, List

from app.models.email_template import EmailTemplateType
from app.services.email_theme import (
    ACCENT_AMBER,
    ACCENT_BLUE,
    ACCENT_SLATE,
    action,
    build_shell,
    fact,
    facts,
)

_CHIP = "Leave of absence"

# Filled by the sender with markup it builds and escapes; must render unescaped.
RAW_HTML_VARIABLES = {"leaves_html"}

# ----------------------------------------------------------------------
# Leave ending — to the member
# ----------------------------------------------------------------------

ENDING_SUBJECT = "Your leave of absence ends {{end_date}}"

ENDING_HTML = build_shell(
    "Your Leave Is Ending",
    """        <p>Hello {{member_name}},</p>
        <p>Your leave of absence ends on {{end_date}}.</p>
"""
    + facts([[fact("Leave ends", "{{end_date}}")]], panel=True)
    + """        <p>{{resume_note}}</p>
        <p>If your leave needs to be extended, speak to the officer who
        manages leave before it ends.</p>
"""
    + action("{{training_url}}", "Open My Training"),
    accent=ACCENT_BLUE,
    chip=_CHIP,
)

ENDING_TEXT = """Your Leave Is Ending

Hello {{member_name}},

Your leave of absence ends on {{end_date}}.

{{resume_note}}

If your leave needs to be extended, speak to the officer who manages leave
before it ends.

My Training: {{training_url}}

{{footer_text}}"""

# ----------------------------------------------------------------------
# Leave ending — to the officers
# ----------------------------------------------------------------------

ENDING_OFFICER_SUBJECT = "Leave ending: {{member_name}}, {{end_date}}"

ENDING_OFFICER_HTML = build_shell(
    "A Member's Leave Is Ending",
    """        <p>Hello {{recipient_name}},</p>
        <p>{{member_name}}'s leave of absence ends on {{end_date}}. Their
        training requirements apply again after that, and they can be
        scheduled for shifts.</p>
"""
    + facts(
        [[fact("Member", "{{member_name}}"), fact("Leave ends", "{{end_date}}")]],
        panel=True,
    )
    + action("{{leaves_url}}", "Open leaves and waivers"),
    accent=ACCENT_SLATE,
    chip=_CHIP,
)

ENDING_OFFICER_TEXT = """A Member's Leave Is Ending

Hello {{recipient_name}},

{{member_name}}'s leave of absence ends on {{end_date}}. Their training
requirements apply again after that, and they can be scheduled for shifts.

Leaves and waivers: {{leaves_url}}

{{footer_text}}"""

# ----------------------------------------------------------------------
# Open-ended leave digest — to the officers
# ----------------------------------------------------------------------

DIGEST_SUBJECT = "Open-ended leaves to review ({{leave_count}})"

DIGEST_HTML = build_shell(
    "Leaves With No End Date",
    """        <p>Hello {{recipient_name}},</p>
        <p>Leaves of absence with no end date that began six or more months
        ago: {{leave_count}}. Each one keeps excusing the member's training
        requirements until it is given an end date or removed.</p>
        {{leaves_html}}
        <p>If a member has returned, give their leave an end date.</p>
""" + action("{{leaves_url}}", "Open leaves and waivers"),
    accent=ACCENT_AMBER,
    chip=_CHIP,
)

DIGEST_TEXT = """Leaves With No End Date

Hello {{recipient_name}},

Leaves of absence with no end date that began six or more months ago:
{{leave_count}}. Each one keeps excusing the member's training requirements
until it is given an end date or removed.

{{leaves_text}}

If a member has returned, give their leave an end date.

Leaves and waivers: {{leaves_url}}

{{footer_text}}"""

# ----------------------------------------------------------------------
# Leave request submitted — to the approvers
# ----------------------------------------------------------------------

REQUESTED_SUBJECT = "Leave request: {{member_name}}"

REQUESTED_HTML = build_shell(
    "A Leave Request Needs a Decision",
    """        <p>Hello {{recipient_name}},</p>
        <p>{{member_name}} asked for a leave of absence.</p>
"""
    + facts(
        [
            [fact("From", "{{start_date}}"), fact("To", "{{end_date}}")],
            [fact("Reason provided", "{{reason_provided}}")],
        ],
        panel=True,
    )
    + """        <p>{{rule_sentence}}</p>
        <p>Any reason the member gave is not in this email. Open the request
        in the Logbook to read it and decide.</p>
"""
    + action("{{request_url}}", "Open the request"),
    accent=ACCENT_BLUE,
    chip=_CHIP,
)

REQUESTED_TEXT = """A Leave Request Needs a Decision

Hello {{recipient_name}},

{{member_name}} asked for a leave of absence.

From: {{start_date}}
To: {{end_date}}
Reason provided: {{reason_provided}}

{{rule_sentence}}

Any reason the member gave is not in this email. Open the request in the
Logbook to read it and decide.

Open the request: {{request_url}}

{{footer_text}}"""

# ----------------------------------------------------------------------
# Leave request denied — to the member
# ----------------------------------------------------------------------

DENIED_SUBJECT = "Your leave request was denied"

DENIED_HTML = build_shell(
    "Your Leave Request Was Denied",
    """        <p>Hello {{member_name}},</p>
        <p>Your request for a leave of absence was denied.</p>
"""
    + facts(
        [
            [fact("From", "{{start_date}}"), fact("To", "{{end_date}}")],
            [fact("Decided by", "{{decided_by}}")],
            [fact("Note", "{{decision_note}}")],
        ],
        panel=True,
    )
    + """        <p>Your training requirements are unchanged. Speak to the officer
        who manages leave if you have questions.</p>
"""
    + action("{{request_url}}", "Open your requests"),
    accent=ACCENT_SLATE,
    chip=_CHIP,
)

DENIED_TEXT = """Your Leave Request Was Denied

Hello {{member_name}},

Your request for a leave of absence was denied.

From: {{start_date}}
To: {{end_date}}
Decided by: {{decided_by}}
Note: {{decision_note}}

Your training requirements are unchanged. Speak to the officer who manages
leave if you have questions.

Your requests: {{request_url}}

{{footer_text}}"""

# ----------------------------------------------------------------------
# Editor catalogue and samples
# ----------------------------------------------------------------------

_T = EmailTemplateType

TEMPLATE_VARIABLES: Dict[str, List[Dict[str, str]]] = {
    _T.LEAVE_ENDING_REMINDER.value: [
        {"name": "member_name", "description": "The member whose leave it is"},
        {"name": "end_date", "description": "The leave's last day"},
        {
            "name": "resume_note",
            "description": (
                "When the member's training requirements apply again, by the "
                "department's rule for a partly covered month"
            ),
        },
        {"name": "training_url", "description": "Link to My Training"},
    ],
    _T.LEAVE_ENDING_OFFICER_NOTICE.value: [
        {"name": "recipient_name", "description": "The officer it is sent to"},
        {"name": "member_name", "description": "The member whose leave it is"},
        {"name": "end_date", "description": "The leave's last day"},
        {"name": "leaves_url", "description": "Link to Leaves & Waivers"},
    ],
    _T.OPEN_ENDED_LEAVE_DIGEST.value: [
        {"name": "recipient_name", "description": "The officer it is sent to"},
        {"name": "leave_count", "description": "How many leaves are listed"},
        {
            "name": "leaves_html",
            "description": "Table of each member and the date their leave began",
        },
        {"name": "leaves_text", "description": "Plain-text version of the list"},
        {"name": "leaves_url", "description": "Link to Leaves & Waivers"},
    ],
    _T.LEAVE_REQUEST_SUBMITTED.value: [
        {"name": "recipient_name", "description": "The approver it is sent to"},
        {"name": "member_name", "description": "The member who asked"},
        {"name": "start_date", "description": "The first day asked for"},
        {"name": "end_date", "description": 'The last day, or "No end date"'},
        {
            "name": "reason_provided",
            "description": (
                'Whether the member gave a reason: "Yes" or "No". The reason '
                "itself is never emailed."
            ),
        },
        {
            "name": "rule_sentence",
            "description": "How the department's approvers decide it",
        },
        {"name": "request_url", "description": "Link to the request"},
    ],
    _T.LEAVE_REQUEST_DENIED.value: [
        {"name": "member_name", "description": "The member who asked"},
        {"name": "start_date", "description": "The first day asked for"},
        {"name": "end_date", "description": 'The last day, or "No end date"'},
        {"name": "decided_by", "description": "Who decided"},
        {"name": "decision_note", "description": 'The decider\'s note, or "None"'},
        {"name": "request_url", "description": "Link to the member's requests"},
    ],
}

_SAMPLE_TABLE = (
    '<table class="facts" role="presentation" cellpadding="0" cellspacing="0">'
    '<tr><td class="fact"><p class="fact-label">Alex Johnson</p>'
    '<p class="fact-value">Since March 03, 2026</p></td></tr></table>'
)

SAMPLE_CONTEXT: Dict[str, Dict[str, str]] = {
    _T.LEAVE_ENDING_REMINDER.value: {
        "member_name": "Alex Johnson",
        "end_date": "January 31, 2027",
        "resume_note": (
            "Your training requirements apply again from February 2027. Any "
            "day of leave excuses the whole month, so January is still "
            "excused."
        ),
        "training_url": "https://example.org/training/my-training",
    },
    _T.LEAVE_ENDING_OFFICER_NOTICE.value: {
        "recipient_name": "Captain Maria Lopez",
        "member_name": "Alex Johnson",
        "end_date": "January 31, 2027",
        "leaves_url": "https://example.org/members/admin/waivers",
    },
    _T.OPEN_ENDED_LEAVE_DIGEST.value: {
        "recipient_name": "Captain Maria Lopez",
        "leave_count": "1",
        "leaves_html": _SAMPLE_TABLE,
        "leaves_text": "- Alex Johnson, since March 03, 2026",
        "leaves_url": "https://example.org/members/admin/waivers",
    },
    _T.LEAVE_REQUEST_SUBMITTED.value: {
        "recipient_name": "Captain Maria Lopez",
        "member_name": "Alex Johnson",
        "start_date": "December 01, 2026",
        "end_date": "February 28, 2027",
        "reason_provided": "Yes",
        "rule_sentence": (
            "It is approved once 3 of the 5 approvers approve it, and denied "
            "once that can no longer happen."
        ),
        "request_url": "https://example.org/members/leave-requests",
    },
    _T.LEAVE_REQUEST_DENIED.value: {
        "member_name": "Alex Johnson",
        "start_date": "December 01, 2026",
        "end_date": "February 28, 2027",
        "decided_by": "Captain Maria Lopez",
        "decision_note": "We need you through the holiday coverage period.",
        "request_url": "https://example.org/members/leave-requests",
    },
}

# The test send greets the admin it goes to.
TEST_RECIPIENT_FIELDS: Dict[str, Dict[str, str]] = {
    _T.LEAVE_ENDING_REMINDER.value: {"member_name": "full"},
    _T.LEAVE_ENDING_OFFICER_NOTICE.value: {"recipient_name": "full"},
    _T.OPEN_ENDED_LEAVE_DIGEST.value: {"recipient_name": "full"},
    _T.LEAVE_REQUEST_SUBMITTED.value: {"recipient_name": "full"},
    _T.LEAVE_REQUEST_DENIED.value: {"member_name": "full"},
}

# Days from today a test send places each date at.
SAMPLE_DAYS: Dict[str, Dict[str, int]] = {
    _T.LEAVE_ENDING_REMINDER.value: {"end_date": 7},
    _T.LEAVE_ENDING_OFFICER_NOTICE.value: {"end_date": 7},
    _T.LEAVE_REQUEST_SUBMITTED.value: {"start_date": 14, "end_date": 90},
    _T.LEAVE_REQUEST_DENIED.value: {"start_date": 14, "end_date": 90},
}

# Dates quoted inside the digest's list: the sample leave began about eight
# months before the test send.
SAMPLE_PROSE_DAYS: Dict[str, Dict[str, int]] = {
    _T.OPEN_ENDED_LEAVE_DIGEST.value: {"leaves_html": -250, "leaves_text": -250},
}

DEFAULTS: Dict[str, tuple] = {
    _T.LEAVE_ENDING_REMINDER.value: (ENDING_SUBJECT, ENDING_HTML, ENDING_TEXT),
    _T.LEAVE_ENDING_OFFICER_NOTICE.value: (
        ENDING_OFFICER_SUBJECT,
        ENDING_OFFICER_HTML,
        ENDING_OFFICER_TEXT,
    ),
    _T.OPEN_ENDED_LEAVE_DIGEST.value: (DIGEST_SUBJECT, DIGEST_HTML, DIGEST_TEXT),
    _T.LEAVE_REQUEST_SUBMITTED.value: (
        REQUESTED_SUBJECT,
        REQUESTED_HTML,
        REQUESTED_TEXT,
    ),
    _T.LEAVE_REQUEST_DENIED.value: (DENIED_SUBJECT, DENIED_HTML, DENIED_TEXT),
}

DEFAULT_TEMPLATE_DEFS: List[Dict[str, Any]] = [
    {
        "type": _T.LEAVE_ENDING_REMINDER,
        "name": "Leave Ending Reminder",
        "subject": ENDING_SUBJECT,
        "html": ENDING_HTML,
        "text": ENDING_TEXT,
        "description": (
            "Sent to a member before their leave of absence ends, as many days "
            "ahead as Members > Settings > Leave sets, saying when their "
            "training requirements apply again."
        ),
    },
    {
        "type": _T.LEAVE_ENDING_OFFICER_NOTICE,
        "name": "Leave Ending (Officers)",
        "subject": ENDING_OFFICER_SUBJECT,
        "html": ENDING_OFFICER_HTML,
        "text": ENDING_OFFICER_TEXT,
        "description": (
            "Sent to the officers who manage leave when a member's leave is "
            "about to end, if Members > Settings > Leave copies them."
        ),
    },
    {
        "type": _T.OPEN_ENDED_LEAVE_DIGEST,
        "name": "Open-Ended Leave Digest",
        "subject": DIGEST_SUBJECT,
        "html": DIGEST_HTML,
        "text": DIGEST_TEXT,
        "description": (
            "Sent on the 1st of each month to the officers who manage leave, "
            "listing leaves with no end date that began six or more months "
            "ago. Not sent when there are none."
        ),
    },
    {
        "type": _T.LEAVE_REQUEST_SUBMITTED,
        "name": "Leave Request Submitted",
        "subject": REQUESTED_SUBJECT,
        "html": REQUESTED_HTML,
        "text": REQUESTED_TEXT,
        "description": (
            "Sent to each member who may decide a leave request when a member "
            "asks for leave. Never includes the reason or the type of leave."
        ),
    },
    {
        "type": _T.LEAVE_REQUEST_DENIED,
        "name": "Leave Request Denied",
        "subject": DENIED_SUBJECT,
        "html": DENIED_HTML,
        "text": DENIED_TEXT,
        "description": (
            "Sent to a member when their leave request is denied. An approved "
            "request is told by the Leave of Absence Notice."
        ),
    },
]


# ----------------------------------------------------------------------
# The request conversation and the undecided-request reminder (2026-11-16)
#
# Neither a question nor an answer is ever in an email: either can be as
# personal as the reason. Each notice says only that something waits, and the
# reader opens the request in the Logbook to read it.
# ----------------------------------------------------------------------

FOR_MEMBER_SUBJECT = "Your leave request needs your answer"

FOR_MEMBER_HTML = build_shell(
    "Your Leave Request Needs Your Answer",
    """        <p>Hello {{member_name}},</p>
        <p>{{summary}}</p>
"""
    + facts(
        [[fact("From", "{{start_date}}"), fact("To", "{{end_date}}")]],
        panel=True,
    )
    + """        <p>The approvers cannot decide your request until you answer.</p>
"""
    + action("{{request_url}}", "Open your request"),
    accent=ACCENT_AMBER,
    chip=_CHIP,
)

FOR_MEMBER_TEXT = """Your Leave Request Needs Your Answer

Hello {{member_name}},

{{summary}}

From: {{start_date}}
To: {{end_date}}

The approvers cannot decide your request until you answer.

Open your request: {{request_url}}

{{footer_text}}"""

UPDATE_SUBJECT = "Leave request: {{member_name}}"

UPDATE_HTML = build_shell(
    "A Leave Request Was Updated",
    """        <p>Hello {{recipient_name}},</p>
        <p>{{summary}}</p>
""" + action("{{request_url}}", "Open the request"),
    accent=ACCENT_BLUE,
    chip=_CHIP,
)

UPDATE_TEXT = """A Leave Request Was Updated

Hello {{recipient_name}},

{{summary}}

Open the request: {{request_url}}

{{footer_text}}"""

REMINDER_SUBJECT = "Waiting on your decision: leave request from {{member_name}}"

REMINDER_HTML = build_shell(
    "A Leave Request Is Waiting on You",
    """        <p>Hello {{recipient_name}},</p>
        <p>{{member_name}}'s request for a leave of absence has waited
        {{waiting_days}} days, and you have not decided it yet.</p>
"""
    + facts(
        [[fact("From", "{{start_date}}"), fact("To", "{{end_date}}")]],
        panel=True,
    )
    + """        <p>{{rule_sentence}}</p>
"""
    + action("{{request_url}}", "Open the request"),
    accent=ACCENT_AMBER,
    chip=_CHIP,
)

REMINDER_TEXT = """A Leave Request Is Waiting on You

Hello {{recipient_name}},

{{member_name}}'s request for a leave of absence has waited {{waiting_days}}
days, and you have not decided it yet.

From: {{start_date}}
To: {{end_date}}

{{rule_sentence}}

Open the request: {{request_url}}

{{footer_text}}"""

TEMPLATE_VARIABLES.update(
    {
        _T.LEAVE_REQUEST_FOR_MEMBER.value: [
            {"name": "member_name", "description": "The member who asked"},
            {
                "name": "summary",
                "description": (
                    "What waits on the member: an approver's question, or "
                    "changed dates to accept or decline. Never the question "
                    "itself."
                ),
            },
            {"name": "start_date", "description": "The first day in question"},
            {"name": "end_date", "description": 'The last day, or "No end date"'},
            {"name": "request_url", "description": "Link to the member's requests"},
        ],
        _T.LEAVE_REQUEST_UPDATE.value: [
            {"name": "recipient_name", "description": "The approver it is sent to"},
            {"name": "member_name", "description": "The member who asked"},
            {
                "name": "summary",
                "description": (
                    "What changed: the member answered a question, or accepted "
                    "or declined changed dates. Never the answer itself."
                ),
            },
            {"name": "request_url", "description": "Link to the request"},
        ],
        _T.LEAVE_REQUEST_REMINDER.value: [
            {"name": "recipient_name", "description": "The approver it is sent to"},
            {"name": "member_name", "description": "The member who asked"},
            {"name": "waiting_days", "description": "Days since the request was made"},
            {"name": "start_date", "description": "The first day asked for"},
            {"name": "end_date", "description": 'The last day, or "No end date"'},
            {
                "name": "rule_sentence",
                "description": "How the department's approvers decide it",
            },
            {"name": "request_url", "description": "Link to the request"},
        ],
    }
)

SAMPLE_CONTEXT.update(
    {
        _T.LEAVE_REQUEST_FOR_MEMBER.value: {
            "member_name": "Alex Johnson",
            "summary": (
                "Captain Maria Lopez asked you a question about your request "
                "for leave. Open the request to read it and answer."
            ),
            "start_date": "December 01, 2026",
            "end_date": "February 28, 2027",
            "request_url": "https://example.org/members/leave-requests",
        },
        _T.LEAVE_REQUEST_UPDATE.value: {
            "recipient_name": "Captain Maria Lopez",
            "member_name": "Alex Johnson",
            "summary": (
                "Alex Johnson answered the question on their request for leave. "
                "Voting can resume."
            ),
            "request_url": "https://example.org/members/leave-requests",
        },
        _T.LEAVE_REQUEST_REMINDER.value: {
            "recipient_name": "Captain Maria Lopez",
            "member_name": "Alex Johnson",
            "waiting_days": "3",
            "start_date": "December 01, 2026",
            "end_date": "February 28, 2027",
            "rule_sentence": (
                "It is approved once 3 of the 5 approvers approve it, and "
                "denied once that can no longer happen."
            ),
            "request_url": "https://example.org/members/leave-requests",
        },
    }
)

TEST_RECIPIENT_FIELDS.update(
    {
        _T.LEAVE_REQUEST_FOR_MEMBER.value: {"member_name": "full"},
        _T.LEAVE_REQUEST_UPDATE.value: {"recipient_name": "full"},
        _T.LEAVE_REQUEST_REMINDER.value: {"recipient_name": "full"},
    }
)

SAMPLE_DAYS.update(
    {
        _T.LEAVE_REQUEST_FOR_MEMBER.value: {"start_date": 14, "end_date": 90},
        _T.LEAVE_REQUEST_REMINDER.value: {"start_date": 14, "end_date": 90},
    }
)

DEFAULTS.update(
    {
        _T.LEAVE_REQUEST_FOR_MEMBER.value: (
            FOR_MEMBER_SUBJECT,
            FOR_MEMBER_HTML,
            FOR_MEMBER_TEXT,
        ),
        _T.LEAVE_REQUEST_UPDATE.value: (UPDATE_SUBJECT, UPDATE_HTML, UPDATE_TEXT),
        _T.LEAVE_REQUEST_REMINDER.value: (
            REMINDER_SUBJECT,
            REMINDER_HTML,
            REMINDER_TEXT,
        ),
    }
)

DEFAULT_TEMPLATE_DEFS.extend(
    [
        {
            "type": _T.LEAVE_REQUEST_FOR_MEMBER,
            "name": "Leave Request: Answer Needed",
            "subject": FOR_MEMBER_SUBJECT,
            "html": FOR_MEMBER_HTML,
            "text": FOR_MEMBER_TEXT,
            "description": (
                "Sent to a member when an approver asks a question about their "
                "leave request, or approves it with different dates for them "
                "to accept or decline. Never includes the question."
            ),
        },
        {
            "type": _T.LEAVE_REQUEST_UPDATE,
            "name": "Leave Request Updated",
            "subject": UPDATE_SUBJECT,
            "html": UPDATE_HTML,
            "text": UPDATE_TEXT,
            "description": (
                "Sent to the approvers when the member answers a question, or "
                "accepts or declines changed dates. Never includes the answer."
            ),
        },
        {
            "type": _T.LEAVE_REQUEST_REMINDER,
            "name": "Leave Request Reminder",
            "subject": REMINDER_SUBJECT,
            "html": REMINDER_HTML,
            "text": REMINDER_TEXT,
            "description": (
                "Sent to approvers who have not decided a leave request three "
                "days after it was made, then weekly while it waits."
            ),
        },
    ]
)


# ----------------------------------------------------------------------
# A request left waiting, and a member ending their own leave (2026-11-17)
#
# Neither carries a leave's reason or type, nor any question or answer.
# ----------------------------------------------------------------------

ESCALATION_SUBJECT = (
    "Leave request undecided after {{waiting_days}} days: {{member_name}}"
)

ESCALATION_HTML = build_shell(
    "A Leave Request Has Not Been Decided",
    """        <p>Hello {{recipient_name}},</p>
        <p>{{member_name}}'s request for a leave of absence has waited
        {{waiting_days}} days without a decision.</p>
"""
    + facts(
        [[fact("From", "{{start_date}}"), fact("To", "{{end_date}}")]],
        panel=True,
    )
    + """        <p>{{waiting_on}}</p>
        <p>You are told once, because the department asks that a request
        waiting this long reach you.</p>
"""
    + action("{{request_url}}", "Open the request"),
    accent=ACCENT_AMBER,
    chip=_CHIP,
)

ESCALATION_TEXT = """A Leave Request Has Not Been Decided

Hello {{recipient_name}},

{{member_name}}'s request for a leave of absence has waited {{waiting_days}}
days without a decision.

From: {{start_date}}
To: {{end_date}}

{{waiting_on}}

You are told once, because the department asks that a request waiting this
long reach you.

Open the request: {{request_url}}

{{footer_text}}"""

ENDED_EARLY_SUBJECT = "{{member_name}} ended their leave early"

ENDED_EARLY_HTML = build_shell(
    "A Member Ended Their Leave Early",
    """        <p>Hello {{recipient_name}},</p>
        <p>{{member_name}} set the end of their own leave of absence. Their
        first day back is {{first_day_back}}.</p>
"""
    + facts(
        [
            [fact("Leave began", "{{start_date}}")],
            [
                fact("Was to end", "{{previous_end_date}}"),
                fact("Now ends", "{{end_date}}"),
            ],
        ],
        panel=True,
    )
    + """        <p>Their training requirements follow the new date. If it is
        wrong, change the leave in Members.</p>
"""
    + action("{{leaves_url}}", "Open leaves of absence"),
    accent=ACCENT_BLUE,
    chip=_CHIP,
)

ENDED_EARLY_TEXT = """A Member Ended Their Leave Early

Hello {{recipient_name}},

{{member_name}} set the end of their own leave of absence. Their first day
back is {{first_day_back}}.

Leave began: {{start_date}}
Was to end: {{previous_end_date}}
Now ends: {{end_date}}

Their training requirements follow the new date. If it is wrong, change the
leave in Members.

Open leaves of absence: {{leaves_url}}

{{footer_text}}"""

TEMPLATE_VARIABLES.update(
    {
        _T.LEAVE_REQUEST_ESCALATION.value: [
            {"name": "recipient_name", "description": "The officer it is sent to"},
            {"name": "member_name", "description": "The member who asked"},
            {"name": "waiting_days", "description": "Days since the request was made"},
            {"name": "start_date", "description": "The first day asked for"},
            {"name": "end_date", "description": 'The last day, or "No end date"'},
            {
                "name": "waiting_on",
                "description": (
                    "Who the request waits on: the approvers yet to decide, or "
                    "the member owing an answer"
                ),
            },
            {"name": "request_url", "description": "Link to the request"},
        ],
        _T.LEAVE_ENDED_EARLY.value: [
            {"name": "recipient_name", "description": "The officer it is sent to"},
            {"name": "member_name", "description": "The member on leave"},
            {"name": "start_date", "description": "The leave's first day"},
            {
                "name": "previous_end_date",
                "description": 'The last day before the change, or "No end date"',
            },
            {"name": "end_date", "description": "The leave's last day now"},
            {"name": "first_day_back", "description": "The member's first day back"},
            {"name": "leaves_url", "description": "Link to leaves of absence"},
        ],
    }
)

SAMPLE_CONTEXT.update(
    {
        _T.LEAVE_REQUEST_ESCALATION.value: {
            "recipient_name": "Chief Dana Reyes",
            "member_name": "Alex Johnson",
            "waiting_days": "21",
            "start_date": "December 01, 2026",
            "end_date": "February 28, 2027",
            "waiting_on": (
                "It is waiting on Captain Maria Lopez and Lieutenant Sam Park "
                "to decide."
            ),
            "request_url": "https://example.org/members/leave-requests",
        },
        _T.LEAVE_ENDED_EARLY.value: {
            "recipient_name": "Captain Maria Lopez",
            "member_name": "Alex Johnson",
            "start_date": "December 01, 2026",
            "previous_end_date": "February 28, 2027",
            "end_date": "January 17, 2027",
            "first_day_back": "January 18, 2027",
            "leaves_url": "https://example.org/members/admin/waivers",
        },
    }
)

TEST_RECIPIENT_FIELDS.update(
    {
        _T.LEAVE_REQUEST_ESCALATION.value: {"recipient_name": "full"},
        _T.LEAVE_ENDED_EARLY.value: {"recipient_name": "full"},
    }
)

SAMPLE_DAYS.update(
    {
        _T.LEAVE_REQUEST_ESCALATION.value: {"start_date": 14, "end_date": 90},
        _T.LEAVE_ENDED_EARLY.value: {
            "start_date": -30,
            "previous_end_date": 60,
            "end_date": 10,
            "first_day_back": 11,
        },
    }
)

DEFAULTS.update(
    {
        _T.LEAVE_REQUEST_ESCALATION.value: (
            ESCALATION_SUBJECT,
            ESCALATION_HTML,
            ESCALATION_TEXT,
        ),
        _T.LEAVE_ENDED_EARLY.value: (
            ENDED_EARLY_SUBJECT,
            ENDED_EARLY_HTML,
            ENDED_EARLY_TEXT,
        ),
    }
)

DEFAULT_TEMPLATE_DEFS.extend(
    [
        {
            "type": _T.LEAVE_REQUEST_ESCALATION,
            "name": "Leave Request Escalation",
            "subject": ESCALATION_SUBJECT,
            "html": ESCALATION_HTML,
            "text": ESCALATION_TEXT,
            "description": (
                "Sent once to the Chief, or else to the officers who manage "
                "leave, when a leave request is still undecided after the "
                "department's chosen number of days."
            ),
        },
        {
            "type": _T.LEAVE_ENDED_EARLY,
            "name": "Leave Ended Early",
            "subject": ENDED_EARLY_SUBJECT,
            "html": ENDED_EARLY_HTML,
            "text": ENDED_EARLY_TEXT,
            "description": (
                "Sent to the officers who manage leave when a member sets the "
                "end of their own leave of absence from Leave Requests."
            ),
        },
    ]
)

# ----------------------------------------------------------------------
# An approver's stand-in (2026-11-22): named, cleared, and ended. Sent to the
# stand-in only. None carries any request, reason or type.
#
# The approver usually names or clears their own cover, so a sentence led by
# the person who did it read "Captain Lopez named you to decide leave requests
# in Captain Lopez's place". The stand-in's new duty leads instead, and who
# set it up follows as its own short sentence.
# ----------------------------------------------------------------------

COVER_NAMED_SUBJECT = "You are covering leave requests for {{approver_name}}"

COVER_NAMED_HTML = build_shell(
    "You Are Covering Leave Requests",
    """        <p>Hello {{recipient_name}},</p>
        <p>You have been named to decide leave requests in
        {{approver_name}}'s place while they are away. {{set_by_name}} set
        this up.</p>
"""
    + facts(
        [[fact("From", "{{start_date}}"), fact("To", "{{end_date}}")]],
        panel=True,
    )
    + """        <p>While the cover runs you vote on the requests
        {{approver_name}} would decide, and you get their reminders. A vote
        you cast keeps counting after the cover ends.</p>
"""
    + action("{{requests_url}}", "Open leave requests"),
    accent=ACCENT_BLUE,
    chip=_CHIP,
)

COVER_NAMED_TEXT = """You Are Covering Leave Requests

Hello {{recipient_name}},

You have been named to decide leave requests in {{approver_name}}'s place
while they are away. {{set_by_name}} set this up.

From: {{start_date}}
To: {{end_date}}

While the cover runs you vote on the requests {{approver_name}} would decide,
and you get their reminders. A vote you cast keeps counting after the cover
ends.

Open leave requests: {{requests_url}}

{{footer_text}}"""

COVER_CLEARED_SUBJECT = "Your cover for {{approver_name}} was cleared"

COVER_CLEARED_HTML = build_shell(
    "Your Cover Was Cleared",
    """        <p>Hello {{recipient_name}},</p>
        <p>Your cover for {{approver_name}}, which was to run from
        {{start_date}} to {{end_date}}, was cleared by {{cleared_by_name}}.</p>
        <p>You no longer decide leave requests in their place. Votes you
        already cast keep counting.</p>
""" + action("{{requests_url}}", "Open leave requests"),
    accent=ACCENT_BLUE,
    chip=_CHIP,
)

COVER_CLEARED_TEXT = """Your Cover Was Cleared

Hello {{recipient_name}},

Your cover for {{approver_name}}, which was to run from {{start_date}} to
{{end_date}}, was cleared by {{cleared_by_name}}.

You no longer decide leave requests in their place. Votes you already cast
keep counting.

Open leave requests: {{requests_url}}

{{footer_text}}"""

COVER_ENDED_SUBJECT = "Your cover for {{approver_name}} has ended"

COVER_ENDED_HTML = build_shell(
    "Your Cover Has Ended",
    """        <p>Hello {{recipient_name}},</p>
        <p>Your cover for {{approver_name}} ended on {{end_date}}.
        {{approver_name}} decides their leave requests again.</p>
        <p>Votes you cast while covering keep counting.</p>
""" + action("{{requests_url}}", "Open leave requests"),
    accent=ACCENT_BLUE,
    chip=_CHIP,
)

COVER_ENDED_TEXT = """Your Cover Has Ended

Hello {{recipient_name}},

Your cover for {{approver_name}} ended on {{end_date}}. {{approver_name}}
decides their leave requests again.

Votes you cast while covering keep counting.

Open leave requests: {{requests_url}}

{{footer_text}}"""

_COVER_BASE_VARIABLES = [
    {"name": "recipient_name", "description": "The stand-in it is sent to"},
    {"name": "approver_name", "description": "The approver being covered"},
    {"name": "start_date", "description": "The cover's first day"},
    {"name": "end_date", "description": "The cover's last day"},
    {"name": "requests_url", "description": "Link to Leave Requests"},
]

TEMPLATE_VARIABLES.update(
    {
        _T.LEAVE_COVER_NAMED.value: _COVER_BASE_VARIABLES
        + [{"name": "set_by_name", "description": "Who named the stand-in"}],
        _T.LEAVE_COVER_CLEARED.value: _COVER_BASE_VARIABLES
        + [{"name": "cleared_by_name", "description": "Who cleared the cover"}],
        _T.LEAVE_COVER_ENDED.value: list(_COVER_BASE_VARIABLES),
    }
)

_COVER_SAMPLE = {
    "recipient_name": "Lieutenant Sam Park",
    "approver_name": "Captain Maria Lopez",
    "start_date": "December 01, 2026",
    "end_date": "December 14, 2026",
    "requests_url": "https://example.org/members/leave-requests",
}

SAMPLE_CONTEXT.update(
    {
        _T.LEAVE_COVER_NAMED.value: {
            **_COVER_SAMPLE,
            "set_by_name": "Captain Maria Lopez",
        },
        _T.LEAVE_COVER_CLEARED.value: {
            **_COVER_SAMPLE,
            "cleared_by_name": "Captain Maria Lopez",
        },
        _T.LEAVE_COVER_ENDED.value: dict(_COVER_SAMPLE),
    }
)

TEST_RECIPIENT_FIELDS.update(
    {
        _T.LEAVE_COVER_NAMED.value: {"recipient_name": "full"},
        _T.LEAVE_COVER_CLEARED.value: {"recipient_name": "full"},
        _T.LEAVE_COVER_ENDED.value: {"recipient_name": "full"},
    }
)

SAMPLE_DAYS.update(
    {
        _T.LEAVE_COVER_NAMED.value: {"start_date": 7, "end_date": 21},
        _T.LEAVE_COVER_CLEARED.value: {"start_date": 7, "end_date": 21},
        _T.LEAVE_COVER_ENDED.value: {"start_date": -15, "end_date": -1},
    }
)

DEFAULTS.update(
    {
        _T.LEAVE_COVER_NAMED.value: (
            COVER_NAMED_SUBJECT,
            COVER_NAMED_HTML,
            COVER_NAMED_TEXT,
        ),
        _T.LEAVE_COVER_CLEARED.value: (
            COVER_CLEARED_SUBJECT,
            COVER_CLEARED_HTML,
            COVER_CLEARED_TEXT,
        ),
        _T.LEAVE_COVER_ENDED.value: (
            COVER_ENDED_SUBJECT,
            COVER_ENDED_HTML,
            COVER_ENDED_TEXT,
        ),
    }
)

DEFAULT_TEMPLATE_DEFS.extend(
    [
        {
            "type": _T.LEAVE_COVER_NAMED,
            "name": "Leave Cover: Stand-in Named",
            "subject": COVER_NAMED_SUBJECT,
            "html": COVER_NAMED_HTML,
            "text": COVER_NAMED_TEXT,
            "description": (
                "Sent to an officer when they are named to decide leave "
                "requests in an approver's place for a period."
            ),
        },
        {
            "type": _T.LEAVE_COVER_CLEARED,
            "name": "Leave Cover: Cleared",
            "subject": COVER_CLEARED_SUBJECT,
            "html": COVER_CLEARED_HTML,
            "text": COVER_CLEARED_TEXT,
            "description": (
                "Sent to the stand-in when an approver's cover is cleared "
                "before it ends."
            ),
        },
        {
            "type": _T.LEAVE_COVER_ENDED,
            "name": "Leave Cover: Ended",
            "subject": COVER_ENDED_SUBJECT,
            "html": COVER_ENDED_HTML,
            "text": COVER_ENDED_TEXT,
            "description": (
                "Sent to the stand-in the day after an approver's cover ends."
            ),
        },
    ]
)
