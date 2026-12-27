"""
Email Template Service

Manages CRUD operations for email templates and renders them with context variables.
"""

import re
import uuid
from datetime import datetime, time, timedelta, timezone
from html.parser import HTMLParser
from typing import Any, Callable, Dict, List, Optional, Set, Tuple
from urllib.parse import urlsplit

from loguru import logger
from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings as app_settings
from app.core.constants import (
    OFFICE_CATALOG,
    OFFICE_VARIABLE_NAMES,
    ORG_SETTINGS_OFFICER_KEY,
)
from app.models.email_template import (
    EmailTemplate,
    EmailTemplateBackup,
    EmailTemplateType,
    MessageHistory,
)
from app.services import email_footers as _footers
from app.services import email_templates_attendance_waivers as _waiver_templates
from app.services import email_templates_elections as _election_templates
from app.services import email_templates_evaluations as _evaluation_templates
from app.services import email_templates_leave as _leave_templates
from app.services import email_templates_leave_workflow as _leave_workflow_templates
from app.services import email_templates_medical_screening as _screening_templates
from app.services import email_templates_minutes as _minutes_templates
from app.services import email_templates_outreach as _outreach_templates
from app.services import email_templates_program_progress as _program_templates
from app.services import email_templates_recruitment_pause as _pause_templates
from app.services import email_templates_storefront as _storefront_templates
from app.services import email_templates_training_approval as _approval_templates
from app.services.branding_service import email_logo_src
from app.services.email_theme import (  # noqa: F401  (re-exported: many services import DEFAULT_CSS from here)
    ACCENT_AMBER,
    ACCENT_BLUE,
    ACCENT_GREEN,
    ACCENT_INDIGO,
    ACCENT_RED,
    ACCENT_SLATE,
    ACCENT_VIOLET,
    DEFAULT_CSS,
    DEFAULT_LAYOUT,
    TABLE_STYLE,
    TD_STYLE,
    TFOOT_STYLE,
    TH_STYLE,
    WRAP_STYLE,
    action,
    build_email_document,
    build_logo_block,
    build_logo_cell,
    build_shell,
    callout,
    colourway_context,
    colourway_for,
    countdown_tile,
    date_tile,
    fact,
    facts,
    summary_facts,
    title_and_message,
    with_message,
    with_subline,
)
from app.services.shift_wording import DUTY
from app.utils.model_updates import apply_updates
from app.utils.org_locks import FIRST_USE_DEFAULTS, lock_organization_scope
from app.utils.org_timezone import ZONED_DATE_TIME_FORMAT

# Organization columns that reach templates unchanged, as
# {column: variable}. Driving the injection from a map rather than a run of
# hand-written setdefaults is what lets the catalogue test assert that every
# column on the model has been *decided about* — see
# ORGANIZATION_FIELDS_WITHOUT_VARIABLES for the other half of that ledger.
ORGANIZATION_FIELD_VARIABLES: Dict[str, str] = {
    "name": "organization_name",
    "description": "organization_description",
    "phone": "organization_phone",
    "fax": "organization_fax",
    "email": "organization_email",
    "website": "organization_website",
    "county": "organization_county",
    "founded_year": "organization_founded_year",
    "tax_id": "organization_tax_id",
    "fdid": "organization_fdid",
    "state_id": "organization_state_id",
    "department_id": "organization_department_id",
    "logo": "organization_logo",
}

# Every other column on Organization, with the reason it is not a template
# variable. A column in neither map is one nobody has ruled on, which the
# catalogue test reports rather than letting it sit unnoticed.
ORGANIZATION_FIELDS_WITHOUT_VARIABLES: Dict[str, str] = {
    "id": "internal key",
    "slug": "internal key, and it appears in URLs rather than in prose",
    "short_name": (
        "an abbreviation for compact lists such as My Hours; an email names "
        "the department in full through organization_name"
    ),
    "type": "legacy duplicate of organization_type",
    "organization_type": "surfaced in readable form as organization_type_label",
    "identifier_type": "selects which identifier organization_identifier carries",
    "timezone": "send sites format times before they reach a template",
    "settings": "configuration, not content",
    "active": "operational flag",
    "created_at": "bookkeeping",
    "updated_at": "bookkeeping",
    "mailing_address_line1": "composed into organization_mailing_address",
    "mailing_address_line2": "composed into organization_mailing_address",
    "mailing_city": "composed into organization_mailing_address",
    "mailing_state": "composed into organization_mailing_address",
    "mailing_zip": "composed into organization_mailing_address",
    "mailing_country": "composed into organization_mailing_address",
    "physical_address_same": "decides whether the physical address is composed",
    "physical_address_line1": "composed into organization_physical_address",
    "physical_address_line2": "composed into organization_physical_address",
    "physical_city": "composed into organization_physical_address",
    "physical_state": "composed into organization_physical_address",
    "physical_zip": "composed into organization_physical_address",
    "physical_country": "composed into organization_physical_address",
    "reorder_vendor_required": "purchasing policy switch, not letterhead content",
    "reorder_po_required": "purchasing policy switch, not letterhead content",
}

_ORGANIZATION_TYPE_LABELS: Dict[str, str] = {
    "fire_department": "Fire Department",
    "ems_only": "EMS",
    "fire_ems_combined": "Fire & EMS",
}

# The three identifiers a department may keep, and what to call the one it
# nominated. A footer saying "FDID 12345" has to name the right scheme.
_IDENTIFIER_LABELS: Dict[str, str] = {
    "fdid": "FDID",
    "state_id": "State ID",
    "department_id": "Department ID",
}

# Variables available to ALL template types (injected automatically)
GLOBAL_VARIABLES: List[Dict[str, str]] = [
    {"name": "organization_name", "description": "Organization name"},
    {
        "name": "organization_description",
        "description": "The department's description, from Organization Settings",
    },
    {
        "name": "organization_type_label",
        "description": "Fire Department, EMS, or Fire & EMS",
    },
    {
        "name": "organization_logo",
        "description": "Organization logo URL (use in an <img> tag)",
    },
    {
        "name": "organization_mailing_address",
        "description": "Full mailing address (multi-line)",
    },
    {
        "name": "organization_physical_address",
        "description": "Full physical/station address (multi-line)",
    },
    {"name": "organization_phone", "description": "Organization phone number"},
    {"name": "organization_fax", "description": "Organization fax number"},
    {"name": "organization_email", "description": "Organization email address"},
    {"name": "organization_website", "description": "Organization website URL"},
    {"name": "organization_county", "description": "County the department serves"},
    {
        "name": "organization_founded_year",
        "description": "Year founded, e.g. for a 'Serving since 1923' line",
    },
    {
        "name": "organization_tax_id",
        "description": (
            "EIN. A 501(c)(3) asking for money is expected to state this on "
            "the message that asks."
        ),
    },
    {
        "name": "organization_identifier",
        "description": (
            "Whichever of FDID / state ID / department ID the department "
            "nominated as its own in Organization Settings"
        ),
    },
    {
        "name": "organization_identifier_label",
        "description": "What that identifier is called — FDID, State ID, Department ID",
    },
    {"name": "organization_fdid", "description": "Fire Department ID (NFIRS)"},
    {
        "name": "organization_state_id",
        "description": "State license or certification number",
    },
    {"name": "organization_department_id", "description": "Internal department ID"},
    {
        "name": "login_url",
        "description": "URL to the application login page",
    },
    {
        "name": "footer_html",
        "description": (
            "The closing block, from the footer this template is set to use. "
            "Edit the wording once under Footers instead of in every template."
        ),
    },
    {
        "name": "footer_text",
        "description": "Plain-text version of the footer block",
    },
]


# Variables ``build_context`` produces itself rather than taking from a
# caller. Send sites never pass them and sample contexts do not carry them,
# so anything checking "is every variable in this body supplied?" has to
# discount these.
RENDERER_INJECTED_VARIABLES: frozenset = frozenset(
    {
        "organization_logo_img",
        "organization_logo_cell",
        "organization_logo_block",
        # The colourway. Filled from the template's own columns rather than
        # by a caller, which is the whole point of them being columns.
        "header_accent",
        "chip_tint",
        "status_chip",
        "status_chip_cell",
        "status_line",
        "content_class",
        "footer_html",
        "footer_text",
    }
)


def get_variables_for_type(
    template_type: Any,
) -> List[Dict[str, str]]:
    """Return the canonical variable list for a given template type.

    Combines ``GLOBAL_VARIABLES`` with the type-specific entries in
    ``TEMPLATE_VARIABLES``.  Accepts either a string or an
    ``EmailTemplateType`` enum value.
    """
    key = template_type.value if hasattr(template_type, "value") else str(template_type)
    return GLOBAL_VARIABLES + TEMPLATE_VARIABLES.get(key, [])


# Variable definitions per template type
TEMPLATE_VARIABLES: Dict[str, List[Dict[str, str]]] = {
    "welcome": [
        {
            "name": "first_name",
            "description": "Recipient's first name (preferred name if set)",
        },
        {"name": "last_name", "description": "Recipient's last name"},
        {
            "name": "full_name",
            "description": "Recipient's full name (preferred name if set)",
        },
        {"name": "username", "description": "Login username"},
        {"name": "temp_password", "description": "Temporary password"},
    ],
    "password_reset": [
        {
            "name": "first_name",
            "description": "Recipient's first name (preferred name if set)",
        },
        {"name": "reset_url", "description": "Password reset link"},
        {"name": "expiry_minutes", "description": "Minutes until link expires"},
    ],
    "inventory_change": [
        {
            "name": "first_name",
            "description": "Member's first name (preferred name if set)",
        },
        {"name": "change_date", "description": "Date the changes occurred"},
        {
            "name": "items_issued_html",
            "description": "HTML list of items issued/assigned",
        },
        {"name": "items_returned_html", "description": "HTML list of items returned"},
        {
            "name": "items_removed_html",
            "description": "HTML list of items retired/removed from the member",
        },
        {
            "name": "items_issued_text",
            "description": "Plain-text list of items issued/assigned",
        },
        {
            "name": "items_returned_text",
            "description": "Plain-text list of items returned",
        },
        {
            "name": "items_removed_text",
            "description": "Plain-text list of items retired/removed from the member",
        },
    ],
    "member_dropped": [
        {"name": "member_name", "description": "Full name of the dropped member"},
        {
            "name": "drop_type_display",
            "description": "Type of separation (Voluntary/Involuntary)",
        },
        {"name": "reason", "description": "Reason for the status change"},
        {"name": "effective_date", "description": "Date the drop takes effect"},
        {"name": "return_deadline", "description": "Deadline to return all property"},
        {"name": "item_count", "description": "Number of outstanding items"},
        {
            "name": "total_value",
            "description": "Total dollar value of outstanding items",
        },
        {
            "name": "items_list_html",
            "description": "HTML table of outstanding items with name, serial #, asset tag, condition, and value",
        },
        {
            "name": "items_list_text",
            "description": "Plain-text list of outstanding items with details",
        },
        {
            "name": "performed_by_name",
            "description": "Name of the officer who performed the drop",
        },
        {"name": "performed_by_title", "description": "Title/rank of the officer"},
    ],
    "event_reminder": [
        {"name": "recipient_name", "description": "Recipient's display name"},
        {"name": "event_title", "description": "Title of the event"},
        {"name": "event_type", "description": "Type of event (e.g. Business Meeting)"},
        {"name": "event_start", "description": "Event start date and time"},
        {"name": "event_end", "description": "Event end time"},
        {"name": "event_month", "description": "Month of the start, e.g. Oct"},
        {"name": "event_day", "description": "Day of the month of the start, e.g. 14"},
        {"name": "location_name", "description": "Event location name"},
        {"name": "location_details", "description": "Additional location details"},
        {"name": "event_url", "description": "Link to view the event"},
    ],
    "series_end_reminder": [
        {"name": "recipient_name", "description": "Recipient's display name"},
        {"name": "event_title", "description": "Title of the recurring event series"},
        {
            "name": "recurrence_pattern",
            "description": "Recurrence pattern (e.g. Weekly, Monthly)",
        },
        {"name": "series_end_date", "description": "Date the recurring series ends"},
        {
            "name": "remaining_occurrences",
            "description": "Number of remaining occurrences",
        },
        {"name": "event_url", "description": "Link to view the parent event"},
    ],
    "event_waitlist_promotion": [
        {"name": "recipient_name", "description": "Promoted member's display name"},
        {"name": "event_title", "description": "Title of the event"},
        {"name": "event_start", "description": "Event start date and time"},
        {"name": "location_name", "description": "Event location name"},
        {"name": "event_url", "description": "Link to view the event"},
    ],
    "event_cancellation": [
        {"name": "recipient_name", "description": "Recipient's display name"},
        {"name": "event_title", "description": "Title of the cancelled event"},
        {"name": "event_date", "description": "Original event date"},
        {"name": "reason", "description": "Reason for cancellation"},
    ],
    "training_approval": [
        {"name": "course_name", "description": "Name of the training course"},
        {"name": "event_title", "description": "Title of the training event"},
        {"name": "event_date", "description": "Date/time of the training event"},
        {"name": "attendee_count", "description": "Number of attendees to approve"},
        {"name": "approval_deadline", "description": "Deadline for approval"},
        {"name": "submitter_name", "description": "Name of the person who submitted"},
        {"name": "approval_url", "description": "Link to the approval page"},
    ],
    "ballot_notification": [
        {"name": "recipient_name", "description": "Recipient's display name"},
        {"name": "election_title", "description": "Title of the election/ballot"},
        {
            "name": "meeting_date",
            "description": "Date of the meeting, blank when the election has none",
        },
        {
            "name": "meeting_date_html",
            "description": (
                "The meeting date as a fact, omitted entirely when the "
                "election has no meeting"
            ),
        },
        {
            "name": "meeting_date_text",
            "description": (
                "A plain-text 'Meeting Date:' line starting on a new line, "
                "omitted entirely when the election has no meeting"
            ),
        },
        {"name": "custom_message", "description": "Custom message from secretary"},
        {
            "name": "custom_message_html",
            "description": (
                "The secretary's message as a paragraph, omitted entirely when "
                "no message was written"
            ),
        },
        {"name": "ballot_url", "description": "Link to the voting page"},
        {"name": "voting_opens", "description": "Date and time voting opens"},
        {"name": "voting_closes", "description": "Date and time voting closes"},
        {
            "name": "positions",
            "description": "Positions being voted on (comma-separated)",
        },
        {
            "name": "ballot_items_html",
            "description": "HTML list of ballot items the voter is eligible for",
        },
        {
            "name": "ballot_items_text",
            "description": "Plain-text list of ballot items the voter is eligible for",
        },
        {
            "name": "admin_contact_name",
            "description": "Election administrator's name",
        },
        {
            "name": "admin_contact_email",
            "description": "Election administrator's email address",
        },
        {
            "name": "ballot_link_notice_html",
            "description": (
                "The card under the ballot saying whose ballot the link opens: "
                "the voter's own, or the delegating member's when their proxy "
                "holder is copied, naming both"
            ),
        },
        {
            "name": "ballot_link_notice_text",
            "description": "The same notice as one plain-text line",
        },
    ],
    "cert_expiration": [
        {"name": "recipient_name", "description": "Recipient's display name"},
        {"name": "cert_name", "description": "Name of the certification"},
        {"name": "expiration_date", "description": "Expiration date of the cert"},
        {"name": "days_remaining", "description": "Days until expiration"},
        {
            "name": "days_unit",
            "description": "'day' when one day remains, otherwise 'days'",
        },
        {
            "name": "expires_when",
            "description": "When it expires: 'today', 'tomorrow' or 'in N days'",
        },
        {"name": "renewal_url", "description": "Link to training/certification page"},
    ],
    "post_event_validation": [
        {"name": "recipient_name", "description": "Event creator's name"},
        {"name": "event_title", "description": "Title of the event"},
        {"name": "event_date", "description": "Date of the event"},
        {"name": "attendee_count", "description": "Number of attendees recorded"},
        {"name": "validation_url", "description": "Link to validate attendance"},
    ],
    "post_shift_validation": [
        {"name": "recipient_name", "description": "Shift officer's name"},
        {"name": "shift_date", "description": "Date of the shift"},
        {"name": "shift_name", "description": "Name/label of the shift"},
        {"name": "attendee_count", "description": "Number of members on shift"},
        {"name": "validation_url", "description": "Link to validate attendance"},
    ],
    "property_return_reminder": [
        {"name": "member_name", "description": "Member's full name"},
        {"name": "item_count", "description": "Number of outstanding items"},
        {"name": "total_value", "description": "Total value of outstanding items"},
        {
            "name": "items_list_html",
            "description": "HTML table of outstanding items with name, serial #, asset tag, and value",
        },
        {
            "name": "items_list_text",
            "description": "Plain-text list of outstanding items with details",
        },
        {"name": "days_since_drop", "description": "Days since membership was dropped"},
        {"name": "return_deadline", "description": "Deadline for returning property"},
    ],
    "inactivity_warning": [
        {"name": "coordinator_name", "description": "Pipeline coordinator's name"},
        {"name": "prospect_name", "description": "Prospective member's name"},
        {"name": "days_inactive", "description": "Number of days inactive"},
        {
            "name": "timeout_days",
            "description": "Configured inactivity timeout threshold in days",
        },
        {"name": "pipeline_stage", "description": "Current pipeline stage"},
        {"name": "prospect_url", "description": "Link to prospect profile"},
    ],
    "election_rollback": [
        {"name": "recipient_name", "description": "Recipient's display name"},
        {"name": "election_title", "description": "Title of the election"},
        {"name": "performer_name", "description": "Name of the person who rolled back"},
        {"name": "reason", "description": "Reason for the rollback"},
        {"name": "previous_stage", "description": "Stage the election was in"},
        {"name": "current_stage", "description": "Stage it was rolled back to"},
        {"name": "action_time", "description": "When it was rolled back"},
        {
            "name": "tokens_invalidated",
            "description": "Number of issued ballot links the rollback invalidated",
        },
        {
            "name": "ballots_must_be_resent",
            "description": "Yes/No: whether ballots must be sent again",
        },
        {
            "name": "rollback_effect",
            "description": "What the rollback did to votes and ballot links",
        },
    ],
    "election_deleted": [
        {"name": "recipient_name", "description": "Recipient's display name"},
        {"name": "election_title", "description": "Title of the deleted election"},
        {"name": "performer_name", "description": "Name of the person who deleted it"},
        {"name": "reason", "description": "Reason for deletion"},
        {"name": "election_status", "description": "Stage it was in when deleted"},
        {"name": "vote_count", "description": "Votes cast at the time of deletion"},
        {"name": "action_time", "description": "When it was deleted"},
    ],
    "election_report": [
        {"name": "recipient_name", "description": "Recipient's display name"},
        {"name": "election_title", "description": "Title of the election"},
        {"name": "election_type", "description": "Type of election"},
        {"name": "start_date", "description": "Voting start date"},
        {"name": "end_date", "description": "Voting end date"},
        {"name": "closed_at", "description": "When the election actually closed"},
        {
            "name": "closed_by",
            "description": "Officer who closed the election, or 'Automatic close'",
        },
        {"name": "total_eligible_voters", "description": "Number of eligible voters"},
        {"name": "total_votes_cast", "description": "Number of votes cast"},
        {
            "name": "voter_turnout_percentage",
            "description": "Voter turnout as a percentage",
        },
        {"name": "quorum_status", "description": "Whether quorum was met"},
        {"name": "quorum_detail", "description": "Quorum requirement details"},
        {
            "name": "results_html",
            "description": "HTML table of election results by position",
        },
        {
            "name": "results_text",
            "description": "Plain-text election results by position",
        },
        {
            "name": "ballot_recipients_html",
            "description": "HTML list of members who received ballots",
        },
        {
            "name": "ballot_recipients_text",
            "description": "Plain-text list of members who received ballots",
        },
        {
            "name": "ballot_recipients_count",
            "description": "Number of members listed as having received ballots",
        },
        {
            "name": "skipped_voters_html",
            "description": "HTML table of members who did not receive ballots with reasons",
        },
        {
            "name": "skipped_voters_text",
            "description": "Plain-text list of members who did not receive ballots with reasons",
        },
        {
            "name": "skipped_voters_count",
            "description": "Number of members the ballot send skipped",
        },
    ],
    "member_archived": [
        {"name": "member_name", "description": "Archived member's full name"},
        {"name": "previous_status", "description": "Member's status before archival"},
    ],
    "event_request_status": [
        {"name": "contact_name", "description": "Requester's name"},
        {"name": "status_label", "description": "New request status"},
        {
            "name": "details_html",
            "description": (
                "Panel listing the scheduled date and decline reason, showing "
                "only the ones that are set"
            ),
        },
        {
            "name": "details_text",
            "description": "Plain-text version of the details panel",
        },
        {
            "name": "message_html",
            "description": "The coordinator's message as a paragraph, empty if none",
        },
        {"name": "event_date", "description": "Scheduled event date (if set)"},
        {"name": "decline_reason", "description": "Reason for decline (if applicable)"},
        {"name": "message", "description": "Additional message from coordinator"},
        {
            "name": "closing",
            "description": (
                "The closing line: a thank-you for having the department when "
                "the request is completed, otherwise a thank-you for the request"
            ),
        },
    ],
    "event_request_status_link": [
        {"name": "contact_name", "description": "Requester's name"},
        {
            "name": "outreach_type",
            "description": "What was requested, e.g. Station Tour",
        },
        {"name": "status_url", "description": "Link to the request's status page"},
        {
            "name": "event_date",
            "description": "Scheduled date in the department's timezone, empty if none",
        },
        {"name": "message", "description": "The organizer's note, as written"},
        {
            "name": "message_html",
            "description": "The organizer's note as a paragraph, empty if none",
        },
        {
            "name": "message_text",
            "description": "The organizer's note followed by a blank line, empty if none",
        },
    ],
    "it_password_notification": [
        {
            "name": "user_name",
            "description": "Name of the user who requested the reset",
        },
        {"name": "user_email", "description": "Email of the user"},
        {"name": "request_time", "description": "Time the request was made"},
        {"name": "ip_address", "description": "IP address of the request"},
    ],
    "duplicate_application": [
        {"name": "applicant_name", "description": "Applicant's full name"},
        {
            "name": "original_date",
            "description": "Date the original application was received",
        },
    ],
    "application_withdrawn": [
        {"name": "applicant_name", "description": "Applicant's full name"},
        {
            "name": "withdrawal_date",
            "description": "Date the applicant withdrew, in the department's timezone",
        },
    ],
    "application_step_completed": [
        {"name": "first_name", "description": "Applicant's first name"},
        {"name": "applicant_name", "description": "Applicant's full name"},
        {"name": "step_name", "description": "Name of the completed pipeline stage"},
    ],
    "application_going_inactive": [
        {"name": "first_name", "description": "Applicant's first name"},
        {"name": "applicant_name", "description": "Applicant's full name"},
        {
            "name": "days_inactive",
            "description": "Days since the application last moved",
        },
        {
            "name": "inactive_date",
            "description": (
                "Date the application will be marked inactive, in the "
                "department's timezone"
            ),
        },
    ],
    "application_status_link": [
        {"name": "first_name", "description": "Applicant's first name"},
        {"name": "applicant_name", "description": "Applicant's full name"},
        {"name": "status_url", "description": "Link to the application status page"},
        {
            "name": "custom_message",
            "description": "The stage's custom message, as written",
        },
        {
            "name": "custom_message_html",
            "description": (
                "The stage's custom message as a paragraph, omitted entirely "
                "when the stage has none"
            ),
        },
        {
            "name": "custom_message_text",
            "description": (
                "The stage's custom message followed by a blank line, omitted "
                "entirely when the stage has none (for the plain-text body)"
            ),
        },
    ],
    "application_follow_up_form": [
        {"name": "first_name", "description": "Applicant's first name"},
        {"name": "applicant_name", "description": "Applicant's full name"},
        {"name": "form_name", "description": "Name of the follow-up form"},
        {
            "name": "form_url",
            "description": "The applicant's personal link to the form",
        },
        {
            "name": "custom_message",
            "description": "The stage's custom message, as written",
        },
        {
            "name": "custom_message_html",
            "description": (
                "The stage's custom message as a paragraph, omitted entirely "
                "when the stage has none"
            ),
        },
        {
            "name": "custom_message_text",
            "description": (
                "The stage's custom message followed by a blank line, omitted "
                "entirely when the stage has none (for the plain-text body)"
            ),
        },
    ],
    "application_contact_changed": [
        {"name": "first_name", "description": "Applicant's first name"},
        {"name": "applicant_name", "description": "Applicant's full name"},
        {
            "name": "changed_details",
            "description": (
                'What changed, in words ("email address"). Never the new value'
            ),
        },
    ],
    "application_follow_up_reminder": [
        {"name": "first_name", "description": "Applicant's first name"},
        {"name": "applicant_name", "description": "Applicant's full name"},
        {"name": "form_name", "description": "Name of the follow-up form"},
        {
            "name": "form_url",
            "description": "The applicant's personal link to the form",
        },
        {
            "name": "reminder_number",
            "description": "Which reminder this is: 1, 2 or 3",
        },
        {
            "name": "draft_note_html",
            "description": (
                "A paragraph saying their answers so far are saved, omitted "
                "entirely when they have saved none"
            ),
        },
        {
            "name": "draft_note_text",
            "description": (
                "The same note followed by a blank line, omitted entirely when "
                "they have saved none (for the plain-text body)"
            ),
        },
    ],
    "application_follow_up_submitted": [
        {"name": "recipient_name", "description": "Coordinator's display name"},
        {"name": "applicant_name", "description": "Applicant's full name"},
        {"name": "form_name", "description": "Name of the follow-up form"},
        {"name": "stage_name", "description": "The stage that sent the form"},
        {
            "name": "applicant_url",
            "description": "Link to the applicant in the pipeline",
        },
        {
            "name": "contact_note_html",
            "description": (
                "A paragraph saying the applicant changed their email or phone, "
                "omitted entirely when they did not"
            ),
        },
        {
            "name": "contact_note_text",
            "description": (
                "The same note followed by a blank line, omitted entirely when "
                "they did not (for the plain-text body)"
            ),
        },
    ],
    "application_assigned": [
        {"name": "recipient_name", "description": "Assigned member's name"},
        {"name": "applicant_name", "description": "Applicant's full name"},
        {
            "name": "role_label",
            "description": 'What they were assigned as ("case manager", "interviewer")',
        },
        {"name": "assigned_by_name", "description": "Who made the assignment"},
        {
            "name": "applicant_url",
            "description": "Link to the applicant on the member's My Applicants page",
        },
    ],
    "application_needs_attention": [
        {"name": "recipient_name", "description": "Case manager's name"},
        {"name": "applicant_name", "description": "Applicant's full name"},
        {
            "name": "event_summary",
            "description": (
                "What happened, as a sentence ending in a full stop: "
                '"Alex Johnson submitted their follow-up form."'
            ),
        },
        {
            "name": "applicant_url",
            "description": "Link to the applicant on the member's My Applicants page",
        },
    ],
    "application_interview_requested": [
        {"name": "recipient_name", "description": "Interviewer's name"},
        {"name": "applicant_name", "description": "Applicant's full name"},
        {"name": "stage_name", "description": "The interview stage reached"},
        {
            "name": "interview_url",
            "description": "Link to the applicant's Interview page",
        },
    ],
    "shift_evaluation_preceptor_link": [
        {"name": "member_name", "description": "The evaluated member's name"},
        {"name": "shift_date", "description": "The date of the shift"},
        {
            "name": "unit_label",
            "description": "The outside agency and unit the shift was on",
        },
        {
            "name": "evaluation_url",
            "description": "The no-login link to the evaluation form",
        },
        {"name": "expires_on", "description": "When the link stops working"},
    ],
    "suggestion_submitted": [
        {"name": "recipient_name", "description": "Reviewer's display name"},
        {"name": "box_name", "description": "Name of the suggestion box"},
        {
            "name": "suggestion_url",
            "description": "Link to the submission in the Review tab",
        },
    ],
    "external_course_match": [
        {"name": "recipient_name", "description": "Training officer's name"},
        {
            "name": "provider_name",
            "description": "The training provider the courses came from",
        },
        {
            "name": "course_count",
            "description": "How many new courses the email lists",
        },
        {
            "name": "courses_html",
            "description": (
                "Each new course with its provider Course ID, the library "
                "course it looks like, and how many members completed it"
            ),
        },
        {
            "name": "courses_text",
            "description": "Plain-text version of the course list",
        },
        {
            "name": "mappings_url",
            "description": "Link to the integrations screen, where courses are mapped",
        },
    ],
    "training_record_voided": [
        {"name": "member_name", "description": "The member whose record was voided"},
        {"name": "course_name", "description": "The training the record was for"},
        {"name": "officer_name", "description": "The officer who voided it"},
        {"name": "void_reason", "description": "The officer's reason for the void"},
        {
            "name": "details_html",
            "description": "Panel with the record's date and hours",
        },
        {
            "name": "details_text",
            "description": "Plain-text version of the details panel",
        },
        {"name": "training_url", "description": "Link to My Training"},
    ],
    "training_record_changed": [
        {"name": "member_name", "description": "The member whose record changed"},
        {"name": "course_name", "description": "The training the record is for"},
        {"name": "officer_name", "description": "The officer who edited it"},
        {
            "name": "details_html",
            "description": "Panel listing each changed value, before and after",
        },
        {
            "name": "details_text",
            "description": "Plain-text version of the changes panel",
        },
        {
            "name": "notes_html",
            "description": "The officer's note as a paragraph, empty if none",
        },
        {
            "name": "change_note",
            "description": "The officer's note as plain text, empty if none",
        },
        {"name": "training_url", "description": "Link to My Training"},
    ],
    "equipment_request_update": [
        {"name": "member_name", "description": "Requesting member's name"},
        {"name": "item_name", "description": "The item the member asked for"},
        {
            "name": "status_label",
            "description": "What happened, in lower case: approved, declined or issued",
        },
        {
            "name": "status_message",
            "description": "One sentence saying what happened and what comes next",
        },
        {
            "name": "details_html",
            "description": (
                "Panel listing the size, quantity and how it was issued, "
                "showing only the ones that apply"
            ),
        },
        {
            "name": "details_text",
            "description": "Plain-text version of the details panel",
        },
        {
            "name": "notes_html",
            "description": "The quartermaster's note as a paragraph, empty if none",
        },
        {
            "name": "review_notes",
            "description": "The quartermaster's note as plain text, empty if none",
        },
        {"name": "requests_url", "description": "Link to My Equipment"},
    ],
    "inventory_request_submitted": [
        {"name": "recipient_name", "description": "The quartermaster's name"},
        {"name": "member_name", "description": "The member who sent the request"},
        {
            "name": "request_label",
            "description": 'What was sent: "gear request" or "return notice"',
        },
        {"name": "item_name", "description": "The item asked for or coming back"},
        {
            "name": "request_message",
            "description": "One sentence saying who wants what",
        },
        {
            "name": "next_step",
            "description": "One sentence saying what the quartermaster does next",
        },
        {
            "name": "details_html",
            "description": (
                "Panel listing the size, quantity, how long it is needed and "
                "priority, or the condition of returning gear, showing only "
                "the ones that apply"
            ),
        },
        {
            "name": "details_text",
            "description": "Plain-text version of the details panel",
        },
        {
            "name": "requests_url",
            "description": "Link to Gear Requests or Return Requests",
        },
    ],
    "ballot_eligibility_summary": [
        {"name": "recipient_name", "description": "Recipient's display name"},
        {"name": "election_title", "description": "Title of the election"},
        {"name": "sent_count", "description": "Number of ballots sent"},
        {
            "name": "skipped_count",
            "description": "Number of members skipped as ineligible",
        },
        {
            "name": "total_checked_in",
            "description": "Number of members checked in at the meeting",
        },
        {
            "name": "recipients_html",
            "description": "HTML list of members who received ballots",
        },
        {
            "name": "recipients_text",
            "description": "Plain-text list of members who received ballots",
        },
        {
            "name": "skipped_voters_html",
            "description": "HTML table of skipped members with the reason for each",
        },
        {
            "name": "skipped_voters_text",
            "description": "Plain-text list of skipped members with the reason for each",
        },
    ],
    "shift_assignment": [
        {"name": "recipient_name", "description": "Assigned member's name"},
        {"name": "position", "description": "Position the member is filling"},
        {"name": "shift_date", "description": "Date of the shift"},
        {"name": "shift_start", "description": "Shift start time, department timezone"},
        {
            "name": "checklist_html",
            "description": (
                "Equipment checklists due at the start of this shift, omitted "
                "entirely when the apparatus has none"
            ),
        },
        {"name": "checklist_text", "description": "Plain-text checklist list"},
        {"name": "shift_url", "description": "Link to the shift in the schedule"},
    ],
    "shift_decline": [
        {"name": "member_name", "description": "Member who declined or was removed"},
        {
            "name": "action",
            "description": "What happened — 'declined' or 'was removed from'",
        },
        {"name": "position", "description": "Position now open"},
        {"name": "shift_date", "description": "Date of the shift"},
        {"name": "shift_url", "description": "Link to the shift in the schedule"},
    ],
    "shift_reminder": [
        {"name": "recipient_name", "description": "Member's first name"},
        {"name": "position", "description": "Position the member is filling"},
        {"name": "shift_date", "description": "Date of the shift"},
        {"name": "shift_start", "description": "Shift start time, department timezone"},
        {
            "name": "time_range",
            "description": "Shift start and end times, department timezone",
        },
        {"name": "apparatus_name", "description": "Apparatus assigned, if any"},
        {
            "name": "apparatus_html",
            "description": "Apparatus line, omitted entirely when the shift has none",
        },
        {"name": "apparatus_text", "description": "Plain-text apparatus line"},
        {"name": "roster_html", "description": "Table of the crew on this shift"},
        {"name": "roster_text", "description": "Plain-text crew list"},
        {
            "name": "checklist_html",
            "description": "Start-of-shift equipment checklists to complete",
        },
        {"name": "checklist_text", "description": "Plain-text checklist list"},
        {"name": "arrival_url", "description": "Link to mark arrival at the station"},
    ],
}

# Sample context data for previewing each template type.
# Used by the preview endpoint to substitute realistic placeholder values.
# Shared organization fields are merged from _SAMPLE_ORG_CONTEXT.
_SAMPLE_ORG_CONTEXT: Dict[str, str] = {
    "organization_name": "Sample Fire Department",
    "organization_description": "Serving Anytown and the surrounding county since 1923.",
    "organization_type_label": "Fire & EMS",
    "organization_logo": "https://example.com/logo.png",
    "organization_mailing_address": "100 Main Street\nAnytown, CA 90210",
    "organization_physical_address": "100 Main Street\nAnytown, CA 90210",
    "organization_phone": "(555) 555-1234",
    "organization_fax": "(555) 555-1235",
    "organization_email": "info@samplefd.org",
    "organization_website": "https://www.samplefd.org",
    "organization_county": "Sample County",
    "organization_founded_year": "1923",
    "organization_tax_id": "12-3456789",
    "organization_identifier": "12345",
    "organization_identifier_label": "FDID",
    "organization_fdid": "12345",
    "organization_state_id": "CA-FD-0042",
    "organization_department_id": "SFD-01",
    "login_url": "https://example.com/login",
}

# Placeholder officeholders so a preview shows a plausible signature block
# before the department has filled in its Officers screen.  Live values
# overwrite these in the preview endpoint for every office that is actually
# assigned, so a configured department previews its real signatures.
_SAMPLE_OFFICER_NAMES: Dict[str, str] = {
    "chief": "Robert Hayes",
    "deputy_chief": "Alan Pierce",
    "assistant_chief": "Maria Delgado",
    "safety_officer": "Karen Boyle",
    "training_officer": "Daniel Ruiz",
    "president": "Susan Whitfield",
    "vice_president": "Marcus Bell",
    "secretary": "Elena Novak",
    "assistant_secretary": "Priya Raman",
    "treasurer": "Thomas Grady",
    "quartermaster": "Wesley Kim",
    "compliance_officer": "Janet Okafor",
}

for _office in OFFICE_CATALOG:
    _key = str(_office["key"])
    _name = _SAMPLE_OFFICER_NAMES.get(_key, f"Sample {_office['label']}")
    _SAMPLE_ORG_CONTEXT[f"{_key}_name"] = _name
    _SAMPLE_ORG_CONTEXT[f"{_key}_title"] = str(_office["default_title"])
    _SAMPLE_ORG_CONTEXT[f"{_key}_email"] = f"{_key.replace('_', '')}@samplefd.org"
    _SAMPLE_ORG_CONTEXT[f"{_key}_phone"] = "(555) 555-1234"

# For a test send that must not carry the department's own officers. A template
# type with no sample data would otherwise be filled from the live directory.
SAMPLE_OFFICE_CONTEXT: Dict[str, str] = {
    key: value
    for key, value in _SAMPLE_ORG_CONTEXT.items()
    if key in OFFICE_VARIABLE_NAMES
}


def _sample(*dicts: Dict[str, str]) -> Dict[str, str]:
    """Merge sample org context with type-specific fields."""
    merged = dict(_SAMPLE_ORG_CONTEXT)
    for d in dicts:
        merged.update(d)
    return merged


# The storefront's notices keep their variable catalogue, sample data and
# default bodies in their own module — ten more entries inline here would
# bury the rest.
TEMPLATE_VARIABLES.update(_storefront_templates.TEMPLATE_VARIABLES)
TEMPLATE_VARIABLES.update(_evaluation_templates.TEMPLATE_VARIABLES)
TEMPLATE_VARIABLES.update(_waiver_templates.TEMPLATE_VARIABLES)
TEMPLATE_VARIABLES.update(_election_templates.TEMPLATE_VARIABLES)
TEMPLATE_VARIABLES.update(_minutes_templates.TEMPLATE_VARIABLES)
TEMPLATE_VARIABLES.update(_leave_templates.TEMPLATE_VARIABLES)
TEMPLATE_VARIABLES.update(_leave_workflow_templates.TEMPLATE_VARIABLES)
TEMPLATE_VARIABLES.update(_outreach_templates.TEMPLATE_VARIABLES)

# The four shift emails are also sent about a community outreach signup sheet,
# which is an event to the people on it (owner decision, 2026-12-07). These
# variables carry the wording, so one template serves both; the values come
# from ``ShiftWording.template_context``.
_SHIFT_WORDING_VARIABLES: List[Dict[str, str]] = [
    {
        "name": "shift_noun",
        "description": "'shift', or 'event' on a community outreach sheet",
    },
    {
        "name": "shift_noun_title",
        "description": "'Shift' or 'Event', for a title or a button",
    },
    {
        "name": "shift_officer_label",
        "description": "'shift officer', or 'event lead' on an outreach sheet",
    },
    {
        "name": "arrival_place",
        "description": "'the station', or 'the event' on an outreach sheet",
    },
    {
        "name": "event_html",
        "description": (
            "A line naming the event an outreach sheet staffs, omitted "
            "entirely on a duty shift"
        ),
    },
    {"name": "event_text", "description": "Plain-text event line"},
]
for _shift_template in (
    "shift_assignment",
    "shift_decline",
    "shift_reminder",
    "post_shift_validation",
):
    TEMPLATE_VARIABLES[_shift_template] = (
        TEMPLATE_VARIABLES[_shift_template] + _SHIFT_WORDING_VARIABLES
    )
TEMPLATE_VARIABLES.update(_approval_templates.TEMPLATE_VARIABLES)
TEMPLATE_VARIABLES.update(_program_templates.TEMPLATE_VARIABLES)
TEMPLATE_VARIABLES.update(_screening_templates.TEMPLATE_VARIABLES)
TEMPLATE_VARIABLES.update(_pause_templates.TEMPLATE_VARIABLES)

SAMPLE_CONTEXT: Dict[str, Dict[str, str]] = {
    "welcome": _sample(
        {
            "first_name": "John",
            "last_name": "Doe",
            "full_name": "John Doe",
            "username": "jdoe",
            "temp_password": "TempPass123!",
        }
    ),
    "password_reset": _sample(
        {
            "first_name": "John",
            "reset_url": "https://example.com/reset-password?token=sample-token",
            "expiry_minutes": "30",
        }
    ),
    "event_reminder": _sample(
        {
            "recipient_name": "John Doe",
            "event_title": "Monthly Business Meeting",
            "event_type": "Business Meeting",
            "event_start": "March 15, 2026 at 07:00 PM",
            "event_end": "09:00 PM",
            "event_month": "Mar",
            "event_day": "15",
            "location_name": "Main Station \u2014 Meeting Room A",
            "location_details": "123 Main St, Anytown, USA",
            "event_url": "https://example.com/events/123",
        }
    ),
    "series_end_reminder": _sample(
        {
            "recipient_name": "John Doe",
            "event_title": "Weekly Officers Meeting",
            "recurrence_pattern": "Weekly",
            "series_end_date": "September 15, 2026",
            "remaining_occurrences": "26",
            "event_url": "https://example.com/events/456",
        }
    ),
    "event_waitlist_promotion": _sample(
        {
            "recipient_name": "John Doe",
            "event_title": "Hose Advancement Drill",
            "event_start": "March 15, 2026 at 07:00 PM",
            "location_name": "Main Station \u2014 Training Bay",
            "event_url": "https://example.com/events/123",
        }
    ),
    "event_cancellation": _sample(
        {
            "recipient_name": "John Doe",
            "event_title": "Monthly Business Meeting",
            "event_date": "March 15, 2026",
            "reason": "Inclement weather",
        }
    ),
    "training_approval": _sample(
        {
            "course_name": "Hazardous Materials Awareness",
            "event_title": "HazMat Refresher Training",
            "event_date": "March 20, 2026 at 09:00 AM",
            "attendee_count": "12",
            "approval_deadline": "March 27, 2026 at 09:00 AM",
            "submitter_name": "Jane Smith",
            "approval_url": "https://example.com/training/approve/123",
        }
    ),
    "ballot_notification": _sample(
        {
            "recipient_name": "John Doe",
            "election_title": "Captain Election 2026",
            "meeting_date": "April 1, 2026 at 07:00 PM EDT",
            "meeting_date_html": facts(
                [[fact("Meeting date", "April 1, 2026 at 07:00 PM EDT")]]
            ),
            "meeting_date_text": "\nMeeting Date: April 1, 2026 at 07:00 PM EDT",
            "custom_message": "Please review the candidates before voting.",
            "custom_message_html": (
                "<p>Please review the candidates before voting.</p>"
            ),
            "ballot_url": "https://example.com/ballot#token=sample-token",
            "voting_opens": "March 28, 2026 at 08:00 AM EDT",
            "voting_closes": "April 1, 2026 at 05:00 PM EDT",
            "positions": "Captain, Lieutenant",
            "ballot_items_html": (
                "<ul>"
                "<li><strong>Captain</strong> — Officer Election (candidate selection)</li>"
                "<li><strong>Lieutenant</strong> — Officer Election (candidate selection)</li>"
                "</ul>"
            ),
            "ballot_items_text": (
                "  - Captain — Officer Election (candidate selection)\n"
                "  - Lieutenant — Officer Election (candidate selection)"
            ),
            "admin_contact_name": "FCVFD Secretary",
            "admin_contact_email": "secretary@samplefd.org",
            "ballot_link_notice_html": (
                '    <div class="callout-info"><p class="callout-title-info">'
                "This link is yours alone</p>"
                '<p class="callout-text-info">It opens your ballot. Don\'t '
                "forward this email: anyone with the link can vote as you."
                "</p></div>"
            ),
            "ballot_link_notice_text": "(This link opens your ballot.)",
        }
    ),
    "member_dropped": _sample(
        {
            "member_name": "John Doe",
            "drop_type_display": "Voluntary Separation",
            "reason": "Relocation",
            "effective_date": "March 31, 2026",
            "return_deadline": "April 14, 2026",
            "item_count": "5",
            "total_value": "2,450.00",
            "items_list_html": (
                f'<table style="{TABLE_STYLE}">'
                "<thead><tr>"
                f'<th style="{TH_STYLE}text-align:left;">Item</th>'
                f'<th style="{TH_STYLE}text-align:right;width:1%;white-space:nowrap;">Value</th>'
                "</tr></thead><tbody>"
                f'<tr><td style="{TD_STYLE}{WRAP_STYLE}">'
                f'{with_subline("Turnout Coat (Size L)", "Condition: Good<br>S/N TC-2024-0456<br>Tag TCOAT-012")}</td>'
                f'<td style="{TD_STYLE}text-align:right;white-space:nowrap;">$850.00</td></tr>'
                f'<tr><td style="{TD_STYLE}{WRAP_STYLE}">'
                f'{with_subline("Turnout Pants (Size L)", "Condition: Good<br>S/N TP-2024-0789<br>Tag TPANT-012")}</td>'
                f'<td style="{TD_STYLE}text-align:right;white-space:nowrap;">$650.00</td></tr>'
                f'<tr><td style="{TD_STYLE}{WRAP_STYLE}">'
                f'{with_subline("Helmet (Black)", "Condition: Excellent<br>S/N HLM-2024-0089<br>Tag HLM-089")}</td>'
                f'<td style="{TD_STYLE}text-align:right;white-space:nowrap;">$450.00</td></tr>'
                f'<tr><td style="{TD_STYLE}{WRAP_STYLE}">'
                f'{with_subline("SCBA Mask", "Condition: Fair<br>S/N SCBA-2023-0234<br>Tag SCBA-234")}</td>'
                f'<td style="{TD_STYLE}text-align:right;white-space:nowrap;">$350.00</td></tr>'
                f'<tr><td style="{TD_STYLE}{WRAP_STYLE}">'
                f'{with_subline("Radio (Portable)", "Condition: Good<br>S/N RAD-2024-0567<br>Tag RAD-567")}</td>'
                f'<td style="{TD_STYLE}text-align:right;white-space:nowrap;">$150.00</td></tr>'
                "</tbody>"
                "<tfoot><tr>"
                f'<td colspan="1" style="{TFOOT_STYLE}text-align:right;">Total Outstanding Value:</td>'
                f'<td style="{TFOOT_STYLE}text-align:right;white-space:nowrap;">$2,450.00</td>'
                "</tr></tfoot></table>"
            ),
            "items_list_text": (
                "Outstanding Items:\n"
                "  1. Turnout Coat (Size L) — Serial: TC-2024-0456 — Asset Tag: TCOAT-012 — Condition: Good — $850.00\n"
                "  2. Turnout Pants (Size L) — Serial: TP-2024-0789 — Asset Tag: TPANT-012 — Condition: Good — $650.00\n"
                "  3. Helmet (Black) — Serial: HLM-2024-0089 — Asset Tag: HLM-089 — Condition: Excellent — $450.00\n"
                "  4. SCBA Mask — Serial: SCBA-2023-0234 — Asset Tag: SCBA-234 — Condition: Fair — $350.00\n"
                "  5. Radio (Portable) — Serial: RAD-2024-0567 — Asset Tag: RAD-567 — Condition: Good — $150.00\n"
                "\n"
                "Total Outstanding Value: $2,450.00"
            ),
            "performed_by_name": "Chief Robert Johnson",
            "performed_by_title": "Chief",
        }
    ),
    "inventory_change": _sample(
        {
            "first_name": "John",
            "change_date": "March 1, 2026",
            "items_issued_html": (
                "<h3>Items Issued</h3>"
                "<ul><li>Turnout Coat (Size L) \u2014 Serial #TC-2024-0456</li>"
                "<li>Helmet (Black) \u2014 Serial #HLM-2024-0089</li></ul>"
            ),
            "items_returned_html": (
                "<h3>Items Returned</h3>"
                "<ul><li>Old Turnout Coat (Size L) \u2014 Serial #TC-2020-0123</li></ul>"
            ),
            "items_removed_html": (
                "<h3>Items Removed from Your Inventory</h3>"
                "<ul><li>Damaged Helmet \u2014 Serial #HLM-2019-0007 "
                "<em>(Retired / Removed)</em></li></ul>"
            ),
            "items_issued_text": (
                "Items Issued:\n"
                "- Turnout Coat (Size L) \u2014 Serial #TC-2024-0456\n"
                "- Helmet (Black) \u2014 Serial #HLM-2024-0089"
            ),
            "items_returned_text": (
                "Items Returned:\n"
                "- Old Turnout Coat (Size L) \u2014 Serial #TC-2020-0123"
            ),
            "items_removed_text": (
                "Items Removed from Your Inventory:\n"
                "- Damaged Helmet \u2014 Serial #HLM-2019-0007 (Retired / Removed)"
            ),
        }
    ),
    "cert_expiration": _sample(
        {
            "recipient_name": "John Doe",
            "cert_name": "EMT-Basic Certification",
            "expiration_date": "April 15, 2026",
            "days_remaining": "45",
            "days_unit": "days",
            "expires_when": "in 45 days",
            "renewal_url": "https://example.com/training/certifications",
        }
    ),
    "post_event_validation": _sample(
        {
            "recipient_name": "Jane Smith",
            "event_title": "Monthly Business Meeting",
            "event_date": "March 15, 2026",
            "attendee_count": "24",
            "validation_url": "https://example.com/events/123/validate",
        }
    ),
    "post_shift_validation": _sample(
        {
            **DUTY.template_context(),
            "recipient_name": "Capt. Mike Davis",
            "shift_date": "March 14, 2026",
            "shift_name": "Engine 1 \u2014 Night Shift",
            "attendee_count": "6",
            "validation_url": "https://example.com/scheduling/shifts/456/validate",
        }
    ),
    "property_return_reminder": _sample(
        {
            "member_name": "John Doe",
            "item_count": "3",
            "total_value": "1,200.00",
            "items_list_html": (
                f'<table style="{TABLE_STYLE}">'
                "<thead><tr>"
                f'<th style="{TH_STYLE}text-align:left;">Item</th>'
                f'<th style="{TH_STYLE}text-align:right;width:1%;white-space:nowrap;">Value</th>'
                "</tr></thead><tbody>"
                f'<tr><td style="{TD_STYLE}{WRAP_STYLE}">'
                f'{with_subline("Turnout Coat (Size L)", "S/N TC-2024-0456<br>Tag TCOAT-012")}</td>'
                f'<td style="{TD_STYLE}text-align:right;white-space:nowrap;">$500.00</td></tr>'
                f'<tr><td style="{TD_STYLE}{WRAP_STYLE}">'
                f'{with_subline("Helmet (Black)", "S/N HLM-2024-0089<br>Tag HLM-089")}</td>'
                f'<td style="{TD_STYLE}text-align:right;white-space:nowrap;">$450.00</td></tr>'
                f'<tr><td style="{TD_STYLE}{WRAP_STYLE}">'
                f'{with_subline("Radio (Portable)", "S/N RAD-2024-0567<br>Tag RAD-567")}</td>'
                f'<td style="{TD_STYLE}text-align:right;white-space:nowrap;">$250.00</td></tr>'
                "</tbody>"
                "<tfoot><tr>"
                f'<td colspan="1" style="{TFOOT_STYLE}text-align:right;">Total Outstanding Value:</td>'
                f'<td style="{TFOOT_STYLE}text-align:right;white-space:nowrap;">$1,200.00</td>'
                "</tr></tfoot></table>"
            ),
            "items_list_text": (
                "Outstanding Items:\n"
                "  1. Turnout Coat (Size L) — Serial: TC-2024-0456 — Asset Tag: TCOAT-012 — $500.00\n"
                "  2. Helmet (Black) — Serial: HLM-2024-0089 — Asset Tag: HLM-089 — $450.00\n"
                "  3. Radio (Portable) — Serial: RAD-2024-0567 — Asset Tag: RAD-567 — $250.00\n"
                "\n"
                "Total Outstanding Value: $1,200.00"
            ),
            "days_since_drop": "30",
            "return_deadline": "April 30, 2026",
        }
    ),
    "inactivity_warning": _sample(
        {
            "coordinator_name": "Jane Smith",
            "prospect_name": "Alex Johnson",
            "days_inactive": "21",
            "timeout_days": "30",
            "pipeline_stage": "Application Review",
            "prospect_url": "https://example.com/prospective-members/789",
        }
    ),
    "election_rollback": _sample(
        {
            "recipient_name": "Lt. Jane Smith",
            "election_title": "Captain Election 2026",
            "performer_name": "Secretary Robert Johnson",
            "reason": "Ballots were distributed to ineligible members",
            "previous_stage": "Open",
            "current_stage": "Draft",
            "action_time": "March 30, 2026 at 02:15 PM",
            "tokens_invalidated": "0",
            "ballots_must_be_resent": "No",
            "rollback_effect": (
                "All recorded votes remain counted; this rollback discarded "
                "none. No issued ballot links were invalidated, so ballots do "
                "not need to be sent again."
            ),
        }
    ),
    "election_deleted": _sample(
        {
            "recipient_name": "Lt. Jane Smith",
            "election_title": "Captain Election 2026",
            "performer_name": "Secretary Robert Johnson",
            "reason": "Election created in error — new election will be scheduled",
            "election_status": "Open",
            "vote_count": "14",
            "action_time": "March 30, 2026 at 02:15 PM",
        }
    ),
    "election_report": _sample(
        {
            "recipient_name": "Secretary Robert Johnson",
            "election_title": "Captain Election 2026",
            "election_type": "Officer Election",
            "start_date": "March 28, 2026 at 08:00 AM",
            "end_date": "April 1, 2026 at 05:00 PM",
            "closed_at": "April 1, 2026 at 05:00 PM",
            "closed_by": "Secretary Robert Johnson",
            "total_eligible_voters": "45",
            "total_votes_cast": "38",
            "voter_turnout_percentage": "84.4",
            "quorum_status": "Quorum Met",
            "quorum_detail": "Quorum requires 50% turnout. Actual: 84.4% (38/45).",
            "results_html": (
                f'<table style="{TABLE_STYLE}">'
                f'<tr><th style="{TH_STYLE}text-align:left;">Candidate</th>'
                f'<th style="{TH_STYLE}text-align:center;">Votes</th>'
                f'<th style="{TH_STYLE}text-align:center;">Result</th></tr>'
                f'<tr><td colspan="3" style="{TD_STYLE}{WRAP_STYLE}'
                f'background-color:#f8fafc;font-weight:600;">Captain</td></tr>'
                f'<tr><td style="{TD_STYLE}{WRAP_STYLE}">John Smith</td>'
                f'<td style="{TD_STYLE}text-align:center;white-space:nowrap;">'
                f'{with_subline("22", "57.9%")}</td>'
                f'<td style="{TD_STYLE}text-align:center;">\u2705 Elected</td></tr>'
                f'<tr><td style="{TD_STYLE}{WRAP_STYLE}">Jane Doe</td>'
                f'<td style="{TD_STYLE}text-align:center;white-space:nowrap;">'
                f'{with_subline("16", "42.1%")}</td>'
                f'<td style="{TD_STYLE}text-align:center;">&mdash;</td></tr>'
                "</table>"
            ),
            "results_text": (
                "Position: Captain\n"
                "  John Smith — 22 votes (57.9%) — ELECTED\n"
                "  Jane Doe — 16 votes (42.1%)"
            ),
            "ballot_recipients_html": (
                "<ul>"
                "<li>John Smith (jsmith@example.com)</li>"
                "<li>Jane Doe (jdoe@example.com)</li>"
                "<li>Mike Wilson (mwilson@example.com)</li>"
                "<li>... and 35 others</li>"
                "</ul>"
            ),
            "ballot_recipients_text": (
                "  - John Smith (jsmith@example.com)\n"
                "  - Jane Doe (jdoe@example.com)\n"
                "  - Mike Wilson (mwilson@example.com)\n"
                "  ... and 35 others"
            ),
            "ballot_recipients_count": "38",
            "skipped_voters_count": "2",
            "skipped_voters_html": (
                f'<table style="{TABLE_STYLE}">'
                f'<tr><th style="{TH_STYLE}text-align:left;">Member</th>'
                f'<th style="{TH_STYLE}text-align:left;">Reason</th></tr>'
                f'<tr><td style="{TD_STYLE}">Tom Brown</td>'
                f'<td style="{TD_STYLE}">Membership tier &#39;Social&#39; is not eligible to vote</td></tr>'
                f'<tr><td style="{TD_STYLE}">Sarah Lee</td>'
                f'<td style="{TD_STYLE}">Not checked in as present at the meeting</td></tr>'
                "</table>"
            ),
            "skipped_voters_text": (
                "  - Tom Brown: Membership tier 'Social' is not eligible to vote\n"
                "  - Sarah Lee: Not checked in as present at the meeting"
            ),
        }
    ),
    "member_archived": _sample(
        {
            "member_name": "John Doe",
            "previous_status": "Dropped",
        }
    ),
    "event_request_status_link": _sample(
        {
            "contact_name": "John Doe",
            "outreach_type": "Station Tour",
            "status_url": "https://example.com/event-request/status/sample-token",
            "event_date": "April 15, 2026 at 06:00 PM",
            "message": "We look forward to seeing your group.",
            "message_html": "<p>We look forward to seeing your group.</p>",
            "message_text": "We look forward to seeing your group.\n\n",
        }
    ),
    "event_request_status": _sample(
        {
            "contact_name": "John Doe",
            "status_label": "Scheduled",
            "event_date": "April 15, 2026 at 06:00 PM",
            "decline_reason": "",
            "message": "Your event has been approved and added to the calendar.",
            "details_html": (
                '<div class="details">'
                "<p><strong>Scheduled Date:</strong> April 15, 2026 at 06:00 PM</p>"
                "</div>"
            ),
            "details_text": "Scheduled Date: April 15, 2026 at 06:00 PM",
            "message_html": (
                '<p style="white-space:pre-line;">Your event has been approved '
                "and added to the calendar.</p>"
            ),
            "closing": "Thank you for your request.",
        }
    ),
    "it_password_notification": _sample(
        {
            "user_name": "John Doe",
            "user_email": "jdoe@example.com",
            "request_time": "March 1, 2026 at 02:30 PM",
            "ip_address": "192.168.1.100",
        }
    ),
    "duplicate_application": _sample(
        {
            "applicant_name": "Alex Johnson",
            "original_date": "February 15, 2026",
        }
    ),
    "application_withdrawn": _sample(
        {
            "applicant_name": "Alex Johnson",
            "withdrawal_date": "March 3, 2026",
        }
    ),
    "application_step_completed": _sample(
        {
            "first_name": "Alex",
            "applicant_name": "Alex Johnson",
            "step_name": "Background Check",
        }
    ),
    "application_going_inactive": _sample(
        {
            "first_name": "Alex",
            "applicant_name": "Alex Johnson",
            "days_inactive": "75",
            "inactive_date": "March 30, 2026",
        }
    ),
    "application_status_link": _sample(
        {
            "first_name": "Alex",
            "applicant_name": "Alex Johnson",
            "status_url": "https://example.com/application-status/sample-token",
            "custom_message": "Your interview will be scheduled next.",
            "custom_message_html": "<p>Your interview will be scheduled next.</p>",
            "custom_message_text": "Your interview will be scheduled next.\n\n",
        }
    ),
    "application_follow_up_form": _sample(
        {
            "first_name": "Alex",
            "applicant_name": "Alex Johnson",
            "form_name": "Background Questionnaire",
            "form_url": "https://example.com/application-form/sample-token",
            "custom_message": "Please complete this before your interview.",
            "custom_message_html": (
                "<p>Please complete this before your interview.</p>"
            ),
            "custom_message_text": "Please complete this before your interview.\n\n",
        }
    ),
    "application_contact_changed": _sample(
        {
            "first_name": "Alex",
            "applicant_name": "Alex Johnson",
            "changed_details": "email address",
        }
    ),
    "application_follow_up_reminder": _sample(
        {
            "first_name": "Alex",
            "applicant_name": "Alex Johnson",
            "form_name": "Background Questionnaire",
            "form_url": "https://example.com/application-form/sample-token",
            "reminder_number": "1",
            "draft_note_html": (
                "<p>The answers you have saved so far are still there.</p>"
            ),
            "draft_note_text": (
                "The answers you have saved so far are still there.\n\n"
            ),
        }
    ),
    "application_follow_up_submitted": _sample(
        {
            "recipient_name": "Captain Maria Lopez",
            "applicant_name": "Alex Johnson",
            "form_name": "Background Questionnaire",
            "stage_name": "Background Questionnaire",
            "applicant_url": "https://example.org/prospective-members?applicant=sample",
            "contact_note_html": (
                "<p><strong>The applicant changed their contact details.</strong>"
                " Check them on the applicant's page.</p>"
            ),
            "contact_note_text": (
                "The applicant changed their contact details. Check them on "
                "the applicant's page.\n\n"
            ),
        }
    ),
    "application_assigned": _sample(
        {
            "recipient_name": "Captain Maria Lopez",
            "applicant_name": "Alex Johnson",
            "role_label": "interviewer",
            "assigned_by_name": "Sam Reed",
            "applicant_url": (
                "https://example.org/prospective-members/my-applicants?applicant=sample"
            ),
        }
    ),
    "application_needs_attention": _sample(
        {
            "recipient_name": "Captain Maria Lopez",
            "applicant_name": "Alex Johnson",
            "event_summary": (
                "Alex Johnson has reached the Board Interview stage, which "
                "needs interviews."
            ),
            "applicant_url": (
                "https://example.org/prospective-members/my-applicants?applicant=sample"
            ),
        }
    ),
    "application_interview_requested": _sample(
        {
            "recipient_name": "Captain Maria Lopez",
            "applicant_name": "Alex Johnson",
            "stage_name": "Board Interview",
            "interview_url": (
                "https://example.org/prospective-members/sample/interview"
            ),
        }
    ),
    "shift_evaluation_preceptor_link": _sample(
        {
            "member_name": "Terry Jones",
            "shift_date": "November 10, 2026",
            "unit_label": "ACFD Medic 101",
            "evaluation_url": "https://example.org/shift-evaluation/sample",
            "expires_on": "November 17, 2026 at 07:00 PM",
        }
    ),
    "suggestion_submitted": _sample(
        {
            "recipient_name": "Captain Maria Lopez",
            "box_name": "Compliance",
            "suggestion_url": "https://example.org/suggestions?tab=review&id=sample",
        }
    ),
    "external_course_match": _sample(
        {
            "recipient_name": "Captain Maria Lopez",
            "provider_name": "Target Solutions",
            "course_count": "1",
            "courses_html": (
                '<table class="facts" role="presentation" cellpadding="0" '
                'cellspacing="0"><tr><td class="fact" colspan="2">'
                '<p class="fact-label">CAPCE HIPAA Awareness (4123987)</p>'
                '<p class="fact-value">Looks like HIPAA Awareness '
                "&middot; 3 members completed it</p></td></tr></table>"
            ),
            "courses_text": (
                "- CAPCE HIPAA Awareness (4123987): looks like HIPAA Awareness;"
                " 3 members completed it"
            ),
            "mappings_url": (
                "https://example.org/training/admin?page=setup&tab=integrations"
            ),
        }
    ),
    "training_record_voided": _sample(
        {
            "member_name": "John Doe",
            "course_name": "HIPAA Privacy & Security Awareness",
            "officer_name": "Captain Maria Lopez",
            "void_reason": (
                "The course was completed by someone other than the member."
            ),
            "details_html": (
                '<table class="facts" role="presentation" cellpadding="0" '
                'cellspacing="0"><tr><td class="fact">'
                '<p class="fact-label">Completed</p>'
                '<p class="fact-value">March 04, 2026</p></td>'
                '<td class="fact"><p class="fact-label">Hours</p>'
                '<p class="fact-value">1</p></td></tr></table>'
            ),
            "details_text": "Completed: March 04, 2026\nHours: 1",
            "training_url": "https://example.org/training/my-training",
        }
    ),
    "training_record_changed": _sample(
        {
            "member_name": "John Doe",
            "course_name": "Hazmat Operations Refresher",
            "officer_name": "Captain Maria Lopez",
            "details_html": (
                '<table class="facts" role="presentation" cellpadding="0" '
                'cellspacing="0"><tr><td class="fact" colspan="2">'
                '<p class="fact-label">Hours</p>'
                '<p class="fact-value">8 &rarr; 4</p></td></tr></table>'
            ),
            "details_text": "Hours: 8 -> 4",
            "notes_html": (
                '<p style="white-space:pre-line;"><strong>From the training '
                "officer:</strong> The provider credits this course at 4 "
                "hours.</p>"
            ),
            "change_note": (
                "From the training officer: The provider credits this course "
                "at 4 hours."
            ),
            "training_url": "https://example.org/training/my-training",
        }
    ),
    "equipment_request_update": _sample(
        {
            "member_name": "John Doe",
            "item_name": "Short Sleeve",
            "status_label": "declined",
            "status_message": (
                "The quartermaster declined your request for Short Sleeve."
            ),
            "details_html": (
                '<table class="facts" role="presentation" cellpadding="0" '
                'cellspacing="0"><tr><td class="fact" colspan="2">'
                '<p class="fact-label">Size</p>'
                '<p class="fact-value">XS</p></td></tr></table>'
            ),
            "details_text": "Size: XS",
            "notes_html": (
                '<p style="white-space:pre-line;"><strong>From the '
                "quartermaster:</strong> We don't carry XS; one is on order "
                "for next month.</p>"
            ),
            "review_notes": (
                "From the quartermaster: We don't carry XS; one is on order "
                "for next month."
            ),
            "requests_url": "https://example.org/inventory/my-equipment",
        }
    ),
    "inventory_request_submitted": _sample(
        {
            "recipient_name": "Jane Smith",
            "member_name": "John Doe",
            "request_label": "gear request",
            "item_name": "Short Sleeve",
            "request_message": "John Doe asked for Short Sleeve.",
            "next_step": "Approve or deny it under Gear Requests.",
            "details_html": (
                '<table class="facts" role="presentation" cellpadding="0" '
                'cellspacing="0"><tr><td class="fact" colspan="2">'
                '<p class="fact-label">Size</p>'
                '<p class="fact-value">XS</p></td></tr></table>'
            ),
            "details_text": "Size: XS",
            "requests_url": "https://example.org/inventory/admin/requests",
        }
    ),
    "ballot_eligibility_summary": _sample(
        {
            "recipient_name": "Secretary Robert Johnson",
            "election_title": "Captain Election 2026",
            "sent_count": "38",
            "skipped_count": "7",
            "total_checked_in": "41",
            "recipients_html": (
                "<ul>"
                "<li>John Smith (jsmith@example.com)</li>"
                "<li>Jane Doe (jdoe@example.com)</li>"
                "<li>Mike Wilson (mwilson@example.com)</li>"
                "<li>... and 35 others</li>"
                "</ul>"
            ),
            "recipients_text": (
                "  - John Smith (jsmith@example.com)\n"
                "  - Jane Doe (jdoe@example.com)\n"
                "  - Mike Wilson (mwilson@example.com)\n"
                "  ... and 35 others"
            ),
            "skipped_voters_html": (
                f'<table style="{TABLE_STYLE}">'
                f'<tr><th style="{TH_STYLE}text-align:left;">Member</th>'
                f'<th style="{TH_STYLE}text-align:left;">Reason</th></tr>'
                f'<tr><td style="{TD_STYLE}">Tom Brown</td>'
                f'<td style="{TD_STYLE}">Membership tier &#39;Social&#39; is not eligible to vote</td></tr>'
                f'<tr><td style="{TD_STYLE}">Sarah Lee</td>'
                f'<td style="{TD_STYLE}">Not checked in as present at the meeting</td></tr>'
                "</table>"
            ),
            "skipped_voters_text": (
                "  - Tom Brown: Membership tier 'Social' is not eligible to vote\n"
                "  - Sarah Lee: Not checked in as present at the meeting"
            ),
        }
    ),
    "shift_assignment": _sample(
        {
            **DUTY.template_context(),
            "recipient_name": "John Doe",
            "position": "Driver",
            "shift_date": "March 18, 2026",
            "shift_start": "06:00",
            "checklist_html": (
                "<p><strong>Equipment checklists to complete:</strong></p>"
                "<ul><li>Engine 1 Start-of-Shift Check</li></ul>"
            ),
            "checklist_text": (
                "Equipment checklists to complete: Engine 1 Start-of-Shift Check"
            ),
            "shift_url": "https://example.com/scheduling?shift=456",
        }
    ),
    "shift_decline": _sample(
        {
            **DUTY.template_context(),
            "member_name": "John Doe",
            "action": "declined",
            "position": "Driver",
            "shift_date": "March 18, 2026",
            "shift_url": "https://example.com/scheduling?shift=456",
        }
    ),
    "shift_reminder": _sample(
        {
            **DUTY.template_context(),
            "recipient_name": "John",
            "position": "Driver",
            "shift_date": "Mar 18, 2026",
            "shift_start": "06:00",
            "time_range": "06:00 – 18:00",
            "apparatus_name": "Engine 1",
            "apparatus_html": "<p><strong>Apparatus:</strong> Engine 1</p>",
            "apparatus_text": "Apparatus: Engine 1",
            "roster_html": (
                "<p><strong>Crew roster:</strong></p>"
                f'<table style="{TABLE_STYLE}">'
                f'<tr><td style="{TD_STYLE}">John Doe</td>'
                f'<td style="{TD_STYLE}">Driver</td></tr>'
                f'<tr><td style="{TD_STYLE}">Jane Smith</td>'
                f'<td style="{TD_STYLE}">Officer</td></tr>'
                "</table>"
            ),
            "roster_text": "Crew: John Doe (Driver), Jane Smith (Officer)",
            "checklist_html": (
                "<p><strong>Start-of-shift checklists to complete:</strong></p>"
                "<ul><li>Engine 1 Start-of-Shift Check</li></ul>"
            ),
            "checklist_text": (
                "Start-of-shift checklists: Engine 1 Start-of-Shift Check"
            ),
            "arrival_url": "https://example.com/scheduling/checkin?shift=456",
        }
    ),
}

# Storefront samples merge in with organization fields, the same as every
# entry above — the preview would otherwise show a bare {{organization_name}}.
SAMPLE_CONTEXT.update(
    {key: _sample(value) for key, value in _storefront_templates.SAMPLE_CONTEXT.items()}
)
SAMPLE_CONTEXT.update(
    {key: _sample(value) for key, value in _evaluation_templates.SAMPLE_CONTEXT.items()}
)
SAMPLE_CONTEXT.update(
    {key: _sample(value) for key, value in _waiver_templates.SAMPLE_CONTEXT.items()}
)
SAMPLE_CONTEXT.update(
    {key: _sample(value) for key, value in _election_templates.SAMPLE_CONTEXT.items()}
)
SAMPLE_CONTEXT.update(
    {key: _sample(value) for key, value in _minutes_templates.SAMPLE_CONTEXT.items()}
)
SAMPLE_CONTEXT.update(
    {key: _sample(value) for key, value in _leave_templates.SAMPLE_CONTEXT.items()}
)
SAMPLE_CONTEXT.update(
    {
        key: _sample(value)
        for key, value in _leave_workflow_templates.SAMPLE_CONTEXT.items()
    }
)
SAMPLE_CONTEXT.update(
    {key: _sample(value) for key, value in _outreach_templates.SAMPLE_CONTEXT.items()}
)
SAMPLE_CONTEXT.update(
    {key: _sample(value) for key, value in _program_templates.SAMPLE_CONTEXT.items()}
)
SAMPLE_CONTEXT.update(
    {key: _sample(value) for key, value in _approval_templates.SAMPLE_CONTEXT.items()}
)
SAMPLE_CONTEXT.update(
    {key: _sample(value) for key, value in _screening_templates.SAMPLE_CONTEXT.items()}
)
SAMPLE_CONTEXT.update(
    {key: _sample(value) for key, value in _pause_templates.SAMPLE_CONTEXT.items()}
)

# The sample links' placeholder host. Only the host is replaced: each path is
# the one the real sender builds (``/events/{id}``, ``/training/approve/…``),
# so a test link lands on the right screen of this deployment.
# Matched wherever a link starts, not only at the start of a value: the
# waiver request's buttons and plain-text links carry two links each inside
# markup or prose. The lookbehind keeps it from matching inside a longer URL.
_SAMPLE_LINK_HOST = re.compile(r"(?<![\w./:@-])https://example\.(?:com|org)(?=/|$)")


# Who a test email is addressed to, per template type: {variable: form}.
#
# A test goes to the admin who sent it, so the fields naming *the recipient*
# carry that admin's name — the greeting reads "Hello Jordan", as the real
# notice would for them. Only those fields: in several notices a name belongs
# to someone else (the member a notice is *about*, the submitter, the
# customer on an admin copy), and renaming those would describe a notice that
# cannot exist. Each entry follows the variable the default template greets,
# and the form (first / last / full / username) follows what the real sender
# passes: shift reminders and election alerts greet by first name.
# "first" and "full" use the name the member goes by (preferred name), as the
# everyday senders do; election notices and the storefront's billing name
# carry the legal name, so they map to "legal_first" / "legal_full".
# test_email_live_sample_context asserts every greeting variable is listed.
TEST_RECIPIENT_FIELDS: Dict[str, Dict[str, str]] = {
    "welcome": {
        "first_name": "first",
        "last_name": "last",
        "full_name": "full",
        "username": "username",
    },
    "password_reset": {"first_name": "first"},
    "event_cancellation": {"recipient_name": "full"},
    "event_reminder": {"recipient_name": "full"},
    "event_waitlist_promotion": {"recipient_name": "full"},
    "series_end_reminder": {"recipient_name": "full"},
    "ballot_notification": {"recipient_name": "legal_full"},
    "election_report": {"recipient_name": "legal_full"},
    "ballot_eligibility_summary": {"recipient_name": "legal_full"},
    "member_dropped": {"member_name": "full"},
    "inventory_change": {"first_name": "first"},
    "cert_expiration": {"recipient_name": "full"},
    "post_event_validation": {"recipient_name": "full"},
    "post_shift_validation": {"recipient_name": "full"},
    "property_return_reminder": {"member_name": "full"},
    "inactivity_warning": {"coordinator_name": "full"},
    "election_rollback": {"recipient_name": "legal_first"},
    "election_deleted": {"recipient_name": "legal_first"},
    "event_request_status": {"contact_name": "full"},
    "event_request_status_link": {"contact_name": "full"},
    "duplicate_application": {"applicant_name": "full"},
    "application_withdrawn": {"applicant_name": "full"},
    "application_step_completed": {"first_name": "first", "applicant_name": "full"},
    "application_status_link": {"first_name": "first", "applicant_name": "full"},
    "application_going_inactive": {"first_name": "first", "applicant_name": "full"},
    "application_follow_up_form": {"first_name": "first", "applicant_name": "full"},
    "application_contact_changed": {"first_name": "first", "applicant_name": "full"},
    "application_follow_up_reminder": {
        "first_name": "first",
        "applicant_name": "full",
    },
    "application_follow_up_submitted": {
        "recipient_name": "full",
        "applicant_name": "full",
    },
    "application_assigned": {
        "recipient_name": "full",
        "applicant_name": "full",
        "assigned_by_name": "full",
    },
    "application_needs_attention": {
        "recipient_name": "full",
        "applicant_name": "full",
    },
    "application_interview_requested": {
        "recipient_name": "full",
        "applicant_name": "full",
    },
    "suggestion_submitted": {"recipient_name": "full"},
    "equipment_request_update": {"member_name": "full"},
    "inventory_request_submitted": {"recipient_name": "full"},
    "external_course_match": {"recipient_name": "full"},
    "training_record_voided": {"member_name": "full"},
    "training_record_changed": {"member_name": "full"},
    "shift_assignment": {"recipient_name": "full"},
    "shift_reminder": {"recipient_name": "first"},
    "storefront_order_confirmation": {
        "first_name": "legal_first",
        "customer_name": "legal_full",
    },
}
TEST_RECIPIENT_FIELDS.update(_evaluation_templates.TEST_RECIPIENT_FIELDS)
TEST_RECIPIENT_FIELDS.update(_waiver_templates.TEST_RECIPIENT_FIELDS)
TEST_RECIPIENT_FIELDS.update(_election_templates.TEST_RECIPIENT_FIELDS)
TEST_RECIPIENT_FIELDS.update(_leave_templates.TEST_RECIPIENT_FIELDS)
TEST_RECIPIENT_FIELDS.update(_leave_workflow_templates.TEST_RECIPIENT_FIELDS)
TEST_RECIPIENT_FIELDS.update(_outreach_templates.TEST_RECIPIENT_FIELDS)
TEST_RECIPIENT_FIELDS.update(_approval_templates.TEST_RECIPIENT_FIELDS)
TEST_RECIPIENT_FIELDS.update(_program_templates.TEST_RECIPIENT_FIELDS)
TEST_RECIPIENT_FIELDS.update(_screening_templates.TEST_RECIPIENT_FIELDS)
TEST_RECIPIENT_FIELDS.update(_pause_templates.TEST_RECIPIENT_FIELDS)

_DATE_TIME = "%B %d, %Y at %I:%M %p"
_DATE = "%B %d, %Y"


def _strf(pattern: str) -> Callable[[datetime], str]:
    return lambda moment: moment.strftime(pattern)


def _day_of_month(moment: datetime) -> str:
    # As send_event_reminder formats event_day: no leading zero.
    return str(moment.day)


# The dates a test email shows, per template type:
# {variable: (days from today, local time of day or None for "now", format)}.
#
# The samples were fixed strings — "March 15, 2026 at 07:00 PM" — so a test
# sent in September reminded the admin of an event six months gone. These put
# each date where the real notice would (an event ahead, a completed action
# behind), on the department's own calendar and in the format the real sender
# uses. Times of day are wall-clock in the department's timezone.
TEST_SAMPLE_DATES: Dict[
    str, Dict[str, Tuple[int, Optional[time], Callable[[datetime], str]]]
] = {
    "event_reminder": {
        "event_start": (1, time(19, 0), _strf(_DATE_TIME)),
        "event_end": (1, time(21, 0), _strf("%I:%M %p")),
        "event_month": (1, time(19, 0), _strf("%b")),
        "event_day": (1, time(19, 0), _day_of_month),
    },
    "series_end_reminder": {"series_end_date": (14, None, _strf(_DATE))},
    "shift_evaluation_preceptor_link": {
        "shift_date": (-1, None, _strf(_DATE)),
        "expires_on": (6, time(19, 0), _strf(_DATE_TIME)),
    },
    "event_cancellation": {"event_date": (3, None, _strf(_DATE))},
    "event_waitlist_promotion": {"event_start": (2, time(19, 0), _strf(_DATE_TIME))},
    "training_approval": {
        "event_date": (-2, time(9, 0), _strf(_DATE_TIME)),
        "approval_deadline": (5, time(9, 0), _strf(_DATE_TIME)),
    },
    "ballot_notification": {
        "voting_opens": (1, time(8, 0), _strf(ZONED_DATE_TIME_FORMAT)),
        "voting_closes": (4, time(17, 0), _strf(ZONED_DATE_TIME_FORMAT)),
        "meeting_date": (4, time(19, 0), _strf(ZONED_DATE_TIME_FORMAT)),
        "meeting_date_html": (
            4,
            time(19, 0),
            lambda moment: facts(
                [[fact("Meeting date", moment.strftime(ZONED_DATE_TIME_FORMAT))]]
            ),
        ),
        "meeting_date_text": (
            4,
            time(19, 0),
            lambda moment: "\nMeeting Date: " + moment.strftime(ZONED_DATE_TIME_FORMAT),
        ),
    },
    "member_dropped": {
        "effective_date": (0, None, _strf(_DATE)),
        "return_deadline": (14, None, _strf(_DATE)),
    },
    "inventory_change": {"change_date": (0, None, _strf(_DATE))},
    "cert_expiration": {"expiration_date": (30, None, _strf(_DATE))},
    "post_event_validation": {"event_date": (-1, None, _strf(_DATE))},
    "post_shift_validation": {"shift_date": (-1, None, _strf(_DATE))},
    "property_return_reminder": {"return_deadline": (7, None, _strf(_DATE))},
    "election_rollback": {"action_time": (0, None, _strf(_DATE_TIME))},
    "election_deleted": {"action_time": (0, None, _strf(_DATE_TIME))},
    "election_report": {
        "start_date": (-4, time(8, 0), _strf(_DATE_TIME)),
        "end_date": (0, time(17, 0), _strf(_DATE_TIME)),
        "closed_at": (0, time(17, 0), _strf(_DATE_TIME)),
    },
    "event_request_status": {"event_date": (21, time(18, 0), _strf(_DATE_TIME))},
    "event_request_status_link": {"event_date": (21, time(18, 0), _strf(_DATE_TIME))},
    "it_password_notification": {"request_time": (0, None, _strf(_DATE_TIME))},
    "duplicate_application": {"original_date": (-30, None, _strf(_DATE))},
    "application_withdrawn": {"withdrawal_date": (0, None, _strf(_DATE))},
    "application_going_inactive": {"inactive_date": (15, None, _strf(_DATE))},
    # The assignment and decline notices print the ISO date
    # (SchedulingService: shift.shift_date.isoformat()), so the test does too.
    "shift_assignment": {
        "shift_date": (3, None, _strf("%Y-%m-%d")),
        "shift_start": (3, time(6, 0), _strf("%H:%M")),
    },
    "shift_decline": {"shift_date": (3, None, _strf("%Y-%m-%d"))},
    "shift_reminder": {
        "shift_date": (1, None, _strf("%b %d, %Y")),
        "shift_start": (1, time(6, 0), _strf("%H:%M")),
    },
}
TEST_SAMPLE_DATES.update(
    {
        key: {"due_date": (days, None, _strf(_DATE))}
        for key, days in _evaluation_templates.SAMPLE_DUE_DAYS.items()
    }
)
TEST_SAMPLE_DATES.update(
    {
        key: {"session_date": (days, None, _strf(_DATE))}
        for key, days in _waiver_templates.SAMPLE_SESSION_DAYS.items()
    }
)
# Nominations close a week out and the vote is a week after that, as a
# department typically schedules them.
TEST_SAMPLE_DATES.update(
    {
        "election_nominations_open": {
            "nominations_close": (7, time(19, 0), _strf(_DATE_TIME)),
        },
        "election_nominated": {"respond_by": (7, time(19, 0), _strf(_DATE_TIME))},
        "pre_meeting_package": {
            "voting_opens": (14, time(19, 0), _strf(_DATE_TIME)),
            "voting_closes": (14, time(21, 0), _strf(_DATE_TIME)),
        },
    }
)
TEST_SAMPLE_DATES.update(
    {
        key: {name: (days, None, _strf(_DATE)) for name, days in fields.items()}
        for key, fields in _leave_templates.SAMPLE_LEAVE_DAYS.items()
    }
)
TEST_SAMPLE_DATES.update(
    {
        key: {name: (days, None, _strf(_DATE)) for name, days in fields.items()}
        for key, fields in _leave_workflow_templates.SAMPLE_DAYS.items()
    }
)
TEST_SAMPLE_DATES.update(
    {
        key: {name: (days, None, _strf(_DATE)) for name, days in fields.items()}
        for key, fields in _outreach_templates.SAMPLE_DAYS.items()
    }
)
TEST_SAMPLE_DATES.update(
    {
        key: {name: (days, None, _strf(_DATE)) for name, days in fields.items()}
        for key, fields in _approval_templates.SAMPLE_DAYS.items()
    }
)
TEST_SAMPLE_DATES.update(
    {
        key: {name: (days, None, _strf(_DATE)) for name, days in fields.items()}
        for key, fields in _screening_templates.SAMPLE_DAYS.items()
    }
)
TEST_SAMPLE_DATES.update(
    {
        key: {name: (days, None, _strf(_DATE)) for name, days in fields.items()}
        for key, fields in _pause_templates.SAMPLE_DAYS.items()
    }
)


# Dates that sit inside a prose value rather than a variable of their own:
# {template type: {variable: days from today}}. The sample's one date in that
# value is replaced, in the sample's own format (``_DATE``).
TEST_SAMPLE_PROSE_DATES: Dict[str, Dict[str, int]] = {
    # Each window fragment and its plain-text twin carry the same date.
    "storefront_window_open": {"window_extra_html": 14, "window_extra_text": 14},
    "storefront_window_closing": {"window_extra_html": 2, "window_extra_text": 2},
    "storefront_window_closed": {"window_extra_html": 30, "window_extra_text": 30},
    "storefront_vendor_order_placed": {
        "window_extra_html": 30,
        "window_extra_text": 30,
    },
    # The completion date of the record that was voided.
    "training_record_voided": {"details_html": -30, "details_text": -30},
    **_leave_workflow_templates.SAMPLE_PROSE_DAYS,
    **_pause_templates.SAMPLE_PROSE_DAYS,
    **_screening_templates.SAMPLE_PROSE_DAYS,
    # The waiver notices' summary quotes the session's date.
    **{
        key: {"summary": days}
        for key, days in _waiver_templates.SAMPLE_SESSION_DAYS.items()
    },
}

_PROSE_DATE = re.compile(
    r"(?:January|February|March|April|May|June|July|August|September|October"
    r"|November|December) \d{2}, \d{4}"
)


def _recipient_forms(recipient: Any) -> Dict[str, str]:
    first = str(getattr(recipient, "first_name", None) or "").strip()
    last = str(getattr(recipient, "last_name", None) or "").strip()
    preferred = str(getattr(recipient, "preferred_name", None) or "").strip()
    given = preferred or first
    return {
        "first": given,
        "last": last,
        # Built here rather than from User.full_name / display_name, which
        # render a missing half as the word "None".
        "full": " ".join(part for part in (given, last) if part),
        "legal_first": first,
        "legal_full": " ".join(part for part in (first, last) if part),
        "username": str(getattr(recipient, "username", None) or "").strip(),
    }


def _sample_dates(
    template_type: str,
    organization: Optional[Any],
    now: Optional[datetime] = None,
) -> Dict[str, str]:
    """The template's sample dates, placed relative to today in the org's zone."""
    from app.utils.org_timezone import scheduling_timezone

    zone = scheduling_timezone(organization)
    local_now = (now or datetime.now(timezone.utc)).astimezone(zone)
    dates: Dict[str, str] = {}
    for key, (days, clock, render) in TEST_SAMPLE_DATES.get(template_type, {}).items():
        if clock is None:
            moment = local_now + timedelta(days=days)
        else:
            day = local_now.date() + timedelta(days=days)
            moment = datetime.combine(day, clock, tzinfo=zone)
        dates[key] = render(moment)
    return dates


def _prose_dates(
    template_type: str,
    sample: Dict[str, str],
    organization: Optional[Any],
    now: Optional[datetime] = None,
) -> Dict[str, str]:
    """``TEST_SAMPLE_PROSE_DATES``: the sample value with its date moved."""
    from app.utils.org_timezone import scheduling_timezone

    today = (
        (now or datetime.now(timezone.utc))
        .astimezone(scheduling_timezone(organization))
        .date()
    )
    moved: Dict[str, str] = {}
    for key, days in TEST_SAMPLE_PROSE_DATES.get(template_type, {}).items():
        text = sample.get(key)
        if isinstance(text, str):
            date_text = (today + timedelta(days=days)).strftime(_DATE)
            moved[key] = _PROSE_DATE.sub(date_text, text, count=1)
    return moved


def live_sample_context(
    template_type: str,
    organization: Optional[Any] = None,
    recipient: Optional[Any] = None,
    now: Optional[datetime] = None,
) -> Dict[str, str]:
    """Sample values for a preview or test send, with everything real made real.

    ``SAMPLE_CONTEXT`` stands in for the parts of a notice no test has — an
    event, a token, the other people a notice mentions. Several parts of it
    stood in for things that do exist, and a test email is only useful if it
    shows those as a member would receive them:

    * **Links** pointed at example.com. They now use ``FRONTEND_URL``, the base
      every real sender builds its links from, keeping the sample path.
    * **The department's own details** were Sample Fire Department's, and
      because ``build_context`` only ever fills a key the caller left out,
      they also won over the organization's real phone, address and website.
      With an organization they are dropped, so ``build_context`` supplies the
      live values — including a blank where the department has none, which is
      what its members would see.
    * **The recipient** is the admin the test goes to (``recipient``), in the
      fields ``TEST_RECIPIENT_FIELDS`` names; a name that is blank on their
      account keeps the sample one rather than greeting nobody.
    * **Dates** are placed relative to today on the department's calendar
      (``TEST_SAMPLE_DATES``, and ``TEST_SAMPLE_PROSE_DATES`` for one written
      into prose), not fixed to a day that has long passed. A sample date
      quoted inside another value is replaced there too.
    """
    base = (app_settings.FRONTEND_URL or "").strip().rstrip("/")
    sample = SAMPLE_CONTEXT.get(template_type, {})
    context: Dict[str, str] = {}
    for key, value in sample.items():
        if organization is not None and key.startswith("organization_"):
            continue
        if base and isinstance(value, str):
            value = _SAMPLE_LINK_HOST.sub(base, value)
        context[key] = value

    if recipient is not None:
        forms = _recipient_forms(recipient)
        for key, form in TEST_RECIPIENT_FIELDS.get(template_type, {}).items():
            if key in context and forms[form]:
                context[key] = forms[form]

    context.update(_prose_dates(template_type, sample, organization, now))

    for key, value in _sample_dates(template_type, organization, now).items():
        old = sample.get(key)
        context[key] = value
        # A long sample date also appears inside prose ("Scheduled Date: …").
        # Short ones ("Mar", "06:00") are too likely to match something else.
        if isinstance(old, str) and len(old) > 8:
            for other, text in context.items():
                if other != key and isinstance(text, str) and old in text:
                    context[other] = text.replace(old, value)
    return context


# Default welcome email HTML body
DEFAULT_WELCOME_HTML = build_shell(
    "Your account is ready",
    """        <p>Hello {{first_name}},</p>
        <p>Your account has been created for <strong>{{organization_name}}</strong>. You can now log in and access the system.</p>
"""
    + facts(
        [
            [fact("Username", "{{username}}", mono=True)],
            [fact("Temporary password", "{{temp_password}}", mono=True)],
        ],
        panel=True,
    )
    + action("{{login_url}}", "Log In Now"),
    # Green rather than the red it shipped with: red is kept for official
    # notices (property return, archival), and a welcome is not one.
    accent=ACCENT_GREEN,
    chip="Account ready",
    tab_note="Welcome aboard",
    after=callout(
        "warning",
        "Change your password",
        "For security, please set a new password after your first login.",
    ),
)

DEFAULT_WELCOME_TEXT = """Welcome to {{organization_name}}

Hello {{first_name}},

Your account has been created for {{organization_name}}. You can now log in and access the system.

Username: {{username}}
Temporary Password: {{temp_password}}

For security, please change your password after your first login.

Log in at: {{login_url}}

{{footer_text}}"""

DEFAULT_WELCOME_SUBJECT = "Welcome to {{organization_name}} — Your Account is Ready"

# Default password reset email
DEFAULT_PASSWORD_RESET_HTML = build_shell(
    "Reset your password",
    """        <p>Hello {{first_name}},</p>
        <p>We received a request to reset your password for <strong>{{organization_name}}</strong>. This link expires in <strong>{{expiry_minutes}} minutes</strong>.</p>
""" + action("{{reset_url}}", "Reset Password"),
    accent=ACCENT_SLATE,
    chip="Security",
    tab_note="Link expires in {{expiry_minutes}} min",
    after=callout(
        "neutral",
        "Didn't ask for this?",
        "You can safely ignore this email. Your password will not be changed.",
    ),
)

DEFAULT_PASSWORD_RESET_TEXT = """Password Reset Request

Hello {{first_name}},

We received a request to reset your password for {{organization_name}}.

Click the link below to set a new password. This link will expire in {{expiry_minutes}} minutes.

Reset your password: {{reset_url}}

If you did not request a password reset, you can safely ignore this email. Your password will not be changed.

{{footer_text}}"""

DEFAULT_PASSWORD_RESET_SUBJECT = "Password Reset — {{organization_name}}"

# Default member dropped / property return email template
DEFAULT_MEMBER_DROPPED_HTML = build_shell(
    "Department Property Return Notice",
    """        <p>Dear {{member_name}},</p>
        <p>
            This message serves as formal notice that your membership status with
            <strong>{{organization_name}}</strong> has been changed to
            <strong>{{drop_type_display}}</strong> effective <strong>{{effective_date}}</strong>.
        </p>
        <p><strong>Reason:</strong> {{reason}}</p>
"""
    + facts([[fact("Outstanding items", "{{item_count}}")]])
    + """        {{items_list_html}}
        <p>
            In accordance with department policy, all department-issued property must be
            returned in its current condition by the deadline above. Please contact the
            department administration to arrange return of these items.
        </p>
        <p>
            Respectfully,<br/>
            {{performed_by_name}}<br/>
            {{performed_by_title}}<br/>
            {{organization_name}}
        </p>
        <p class="fineprint">A copy of this notice has been placed in your member file.</p>""",
    accent=ACCENT_RED,
    chip="Property return",
    tab_note="Due {{return_deadline}}",
    summary=summary_facts(
        [
            fact("Return deadline", "{{return_deadline}}"),
            fact("Total assessed value", "${{total_value}}"),
        ],
        emphasis=0,
    ),
)

DEFAULT_MEMBER_DROPPED_TEXT = """Department Property Return Notice

Dear {{member_name}},

Your membership status with {{organization_name}} has been changed to {{drop_type_display}} effective {{effective_date}}.

Reason: {{reason}}

Outstanding Items: {{item_count}}
Total Assessed Value: ${{total_value}}
Return Deadline: {{return_deadline}}

{{items_list_text}}

In accordance with department policy, all department-issued property must be returned in its current condition by the deadline above.

Please contact the department administration to arrange return of these items.

Respectfully,
{{performed_by_name}}
{{performed_by_title}}
{{organization_name}}

A copy of this notice has been placed in your member file.

{{footer_text}}"""

# Default inventory change notification email
DEFAULT_INVENTORY_CHANGE_HTML = build_shell(
    "Inventory Change Confirmation",
    """        <p>Hello {{first_name}},</p>
        <p>
            This message is to confirm recent changes to the department property
            assigned to you as of <strong>{{change_date}}</strong>.
        </p>
        {{items_issued_html}}
        {{items_returned_html}}
        {{items_removed_html}}
        <div class="alert">
            <p>All items listed above remain the property of
            <strong>{{organization_name}}</strong>. Members are responsible for the
            care, maintenance, and safekeeping of all department-issued property.
            Any lost, stolen, or damaged items must be reported to the Quartermaster
            immediately.</p>
        </div>
        <p>If you believe there is an error in this notice, please contact the
        Quartermaster or department administration at your earliest convenience.</p>
        <p>Thank you,<br/>{{organization_name}}</p>""",
    accent=ACCENT_RED,
    chip="Property update",
)

DEFAULT_INVENTORY_CHANGE_TEXT = """Inventory Change Confirmation — {{organization_name}}

Hello {{first_name}},

This message is to confirm recent changes to the department property
assigned to you as of {{change_date}}.

{{items_issued_text}}

{{items_returned_text}}

{{items_removed_text}}

IMPORTANT REMINDER: All items listed above remain the property of
{{organization_name}}. Members are responsible for the care, maintenance,
and safekeeping of all department-issued property. Any lost, stolen, or
damaged items must be reported to the Quartermaster immediately.

If you believe there is an error in this notice, please contact the
Quartermaster or department administration at your earliest convenience.

Thank you,
{{organization_name}}

{{footer_text}}"""

DEFAULT_INVENTORY_CHANGE_SUBJECT = "Inventory Update — {{organization_name}}"

# Default certification expiration alert email
DEFAULT_CERT_EXPIRATION_HTML = build_shell(
    "{{cert_name}} expires {{expiration_date}}",
    """        <p>Hello {{recipient_name}}, this is a reminder that your certification is approaching its expiration date.</p>
"""
    + facts(
        [
            [
                fact("Certification", "{{cert_name}}"),
                fact("Expiration date", "{{expiration_date}}"),
            ],
        ]
    )
    + action("{{renewal_url}}", "View Certifications"),
    accent=ACCENT_AMBER,
    chip="Action required",
    # expires_when / days_unit rather than "{{days_remaining}} days": the
    # reminder goes out on a certificate's last day and the day before, and
    # "0 days left" / "1 days" is what the code-built email was fixed to stop
    # saying before this template was ever sent.
    tab_note="Expires {{expires_when}}",
    subtitle="Renew to stay compliant for calls and drills",
    # The subtitle is advice, not the news; the inbox preview leads with
    # the countdown instead.
    preheader="{{cert_name}} expires {{expires_when}}",
    lead=countdown_tile("{{days_remaining}}", "{{days_unit}}"),
)

DEFAULT_CERT_EXPIRATION_TEXT = """Certification Expiration Notice

Hello {{recipient_name}},

This is a reminder that your certification is approaching its expiration date:

Certification: {{cert_name}}
Expiration Date: {{expiration_date}} ({{expires_when}})

Please take action to renew this certification before it expires.

View your certifications: {{renewal_url}}

{{footer_text}}"""

DEFAULT_CERT_EXPIRATION_SUBJECT = (
    "Certification Expiring: {{cert_name}} — {{organization_name}}"
)

# Default post-event validation email
DEFAULT_POST_EVENT_VALIDATION_HTML = build_shell(
    "Please Validate Attendance",
    """        <p>Hello {{recipient_name}}, the following event has ended and needs attendance validation.</p>
"""
    + facts(
        [
            [fact("Event", "{{event_title}}")],
            [
                fact("Date", "{{event_date}}"),
                fact("Recorded attendees", "{{attendee_count}}"),
            ],
        ]
    )
    + """        <p>Please review and validate the attendance records at your earliest convenience.</p>
"""
    + action("{{validation_url}}", "Validate Attendance"),
    accent=ACCENT_BLUE,
    chip="Action required",
)

DEFAULT_POST_EVENT_VALIDATION_TEXT = """Please Validate Attendance

Hello {{recipient_name}},

The following event has ended and needs attendance validation:

Event: {{event_title}}
Date: {{event_date}}
Recorded Attendees: {{attendee_count}}

Please review and validate the attendance records.

Validate attendance: {{validation_url}}

{{footer_text}}"""

DEFAULT_POST_EVENT_VALIDATION_SUBJECT = "Attendance Validation Needed: {{event_title}}"

# Default post-shift validation email
DEFAULT_POST_SHIFT_VALIDATION_HTML = build_shell(
    "{{shift_noun_title}} Attendance Validation",
    """        <p>Hello {{recipient_name}}, the following {{shift_noun}} has ended and needs attendance validation.</p>
"""
    + facts(
        [
            [fact("{{shift_noun_title}}", "{{shift_name}}")],
            [
                fact("Date", "{{shift_date}}"),
                fact("Members on {{shift_noun}}", "{{attendee_count}}"),
            ],
        ]
    )
    + """        <p>Please review and confirm the {{shift_noun}} attendance.</p>
"""
    + action("{{validation_url}}", "Validate {{shift_noun_title}}"),
    accent=ACCENT_GREEN,
    chip="Action required",
)

DEFAULT_POST_SHIFT_VALIDATION_TEXT = """{{shift_noun_title}} Attendance Validation

Hello {{recipient_name}},

The following {{shift_noun}} has ended and needs attendance validation:

{{shift_noun_title}}: {{shift_name}}
Date: {{shift_date}}
Members on {{shift_noun_title}}: {{attendee_count}}

Please review and confirm the {{shift_noun}} attendance.

Validate {{shift_noun}}: {{validation_url}}

{{footer_text}}"""

DEFAULT_POST_SHIFT_VALIDATION_SUBJECT = (
    "{{shift_noun_title}} Validation Needed: {{shift_name}} — {{shift_date}}"
)

# Default property return reminder email
DEFAULT_PROPERTY_RETURN_REMINDER_HTML = build_shell(
    "Property Return Reminder",
    """        <p>Dear {{member_name}},</p>
        <p>This is a reminder that you still have outstanding department property that needs to be returned.</p>
"""
    + facts(
        [
            [
                fact("Outstanding items", "{{item_count}}"),
                fact("Days since separation", "{{days_since_drop}}"),
            ],
        ]
    )
    + """        {{items_list_html}}
        <p>Please contact the department administration to arrange return of these items as soon as possible.</p>""",
    accent=ACCENT_RED,
    chip="Reminder",
    tab_note="Due {{return_deadline}}",
    summary=summary_facts(
        [
            fact("Return deadline", "{{return_deadline}}"),
            fact("Total assessed value", "${{total_value}}"),
        ],
        emphasis=0,
    ),
)

DEFAULT_PROPERTY_RETURN_REMINDER_TEXT = """Property Return Reminder

Dear {{member_name}},

This is a reminder that you still have outstanding department property that needs to be returned.

Outstanding Items: {{item_count}}
Total Assessed Value: ${{total_value}}
Days Since Separation: {{days_since_drop}}
Return Deadline: {{return_deadline}}

{{items_list_text}}

Please contact the department administration to arrange return of these items.

{{footer_text}}"""

DEFAULT_PROPERTY_RETURN_REMINDER_SUBJECT = (
    "Property Return Reminder — {{organization_name}}"
)

# Default inactivity warning email
DEFAULT_INACTIVITY_WARNING_HTML = build_shell(
    "Prospective Member Inactivity Alert",
    """        <p>Hello {{coordinator_name}}, a prospective member in your pipeline has been inactive and may need attention.</p>
"""
    + facts(
        [
            [fact("Prospect", "{{prospect_name}}")],
            [fact("Current stage", "{{pipeline_stage}}")],
            [
                fact("Days inactive", "{{days_inactive}} days"),
                fact("Timeout threshold", "{{timeout_days}} days"),
            ],
        ]
    )
    + """        <p>Please review their progress and take appropriate action.</p>
"""
    + action("{{prospect_url}}", "View Prospect"),
    accent=ACCENT_AMBER,
    chip="Needs attention",
)

DEFAULT_INACTIVITY_WARNING_TEXT = """Prospective Member Inactivity Alert

Hello {{coordinator_name}},

A prospective member in your pipeline has been inactive and may need attention:

Prospect: {{prospect_name}}
Current Stage: {{pipeline_stage}}
Days Inactive: {{days_inactive}} days
Timeout Threshold: {{timeout_days}} days

Please review their progress and take appropriate action.

View prospect: {{prospect_url}}

{{footer_text}}"""

DEFAULT_INACTIVITY_WARNING_SUBJECT = (
    "Inactivity Alert: {{prospect_name}} — {{organization_name}}"
)

# Default election rollback alert email
DEFAULT_ELECTION_ROLLBACK_HTML = build_shell(
    "Election Rolled Back",
    """        <p>Hello {{recipient_name}}, an election has been rolled back to a previous stage.</p>
"""
    + facts(
        [
            [fact("Election", "{{election_title}}")],
            [
                fact("Moved from", "{{previous_stage}}"),
                fact("Moved to", "{{current_stage}}"),
            ],
            [
                fact("Rolled back by", "{{performer_name}}"),
                fact("When", "{{action_time}}"),
            ],
            [fact("Reason", "{{reason}}")],
            [
                fact("Ballot links invalidated", "{{tokens_invalidated}}"),
                fact("Ballots must be resent", "{{ballots_must_be_resent}}"),
            ],
        ]
    )
    + """        <p>This rollback has been logged in the election's audit trail. Please review the election details and coordinate with your team as needed.</p>
        <p>If you have questions, please contact {{performer_name}}.</p>""",
    accent=ACCENT_INDIGO,
    chip="Rolled back",
    tab_note="{{previous_stage}} → {{current_stage}}",
    # The sentence is filled per transition by the sender: a rollback never
    # discards a vote on any path, and only a zero-vote reopen that had to
    # mint a new anonymity salt kills the issued ballot links. A fixed
    # "votes no longer count" line here was false on every path (W50-37).
    after=callout(
        "warning",
        "What this rollback changed",
        "{{rollback_effect}}",
    ),
)

DEFAULT_ELECTION_ROLLBACK_TEXT = """Election Rolled Back

Hello {{recipient_name}},

An election has been rolled back to a previous stage:

Election: {{election_title}}
Moved from: {{previous_stage}}
Moved to: {{current_stage}}
Rolled back by: {{performer_name}}
When: {{action_time}}
Reason: {{reason}}
Ballot links invalidated: {{tokens_invalidated}}
Ballots must be resent: {{ballots_must_be_resent}}

{{rollback_effect}}

This rollback has been logged in the election's audit trail. Please review the
election details and coordinate with your team as needed. If you have
questions, please contact {{performer_name}}.

{{footer_text}}"""

DEFAULT_ELECTION_ROLLBACK_SUBJECT = "ALERT: Election Rolled Back — {{election_title}}"

# Default election deleted alert email
DEFAULT_ELECTION_DELETED_HTML = build_shell(
    "Election Deleted",
    """        <p>Hello {{recipient_name}}, an election has been permanently deleted.</p>
"""
    + facts(
        [
            [fact("Election", "{{election_title}}")],
            [
                fact("Stage when deleted", "{{election_status}}"),
                fact("Votes at deletion", "{{vote_count}}"),
            ],
            [
                fact("Deleted by", "{{performer_name}}"),
                fact("When", "{{action_time}}"),
            ],
            [fact("Reason", "{{reason}}")],
        ]
    )
    + """        <p>This deletion has been logged in the audit trail with critical severity. Please review it and coordinate with your team immediately if it was not authorized.</p>
        <p>If you have questions, please contact {{performer_name}}.</p>""",
    accent=ACCENT_INDIGO,
    chip="Deleted",
    tab_note="Critical",
    after=callout(
        "critical",
        "This cannot be undone",
        "All associated ballots and results have been removed.",
    ),
)

DEFAULT_ELECTION_DELETED_TEXT = """Election Deleted

Hello {{recipient_name}},

An election has been permanently deleted:

Election: {{election_title}}
Stage when deleted: {{election_status}}
Votes at deletion: {{vote_count}}
Deleted by: {{performer_name}}
When: {{action_time}}
Reason: {{reason}}

All associated ballots and results have been removed. This cannot be undone.

This deletion has been logged in the audit trail with critical severity.
Please review it and coordinate with your team immediately if it was not
authorized. If you have questions, please contact {{performer_name}}.

{{footer_text}}"""

DEFAULT_ELECTION_DELETED_SUBJECT = "CRITICAL: Election Deleted — {{election_title}}"

# Default member archived notification email
DEFAULT_MEMBER_ARCHIVED_HTML = build_shell(
    "Member Archived",
    """        <p><strong>{{member_name}}</strong> has been automatically archived.</p>
        <p>All department property has been returned. Previous status: <strong>{{previous_status}}</strong>.</p>
        <p>The member's profile remains accessible for legal requests or future reactivation.</p>""",
    accent=ACCENT_RED,
    chip="Member archived",
)

DEFAULT_MEMBER_ARCHIVED_TEXT = """Member Archived: {{member_name}}

All department property has been returned. Previous status: {{previous_status}}.

The member's profile remains accessible for legal requests or future reactivation.

{{footer_text}}"""

DEFAULT_MEMBER_ARCHIVED_SUBJECT = (
    "Member Archived: {{member_name}} — {{organization_name}}"
)

# Default event request status update email.
#
# This one goes to a member of the public, and most status changes carry only
# some of the optional fields — a scheduled request has a date and no decline
# reason, a declined one the reverse. The panel and the coordinator's note are
# therefore injected pre-built so an absent value leaves nothing behind; the
# earlier body labelled all three unconditionally and mailed "Reason:" followed
# by empty space to whoever asked the department to come to their block party.
DEFAULT_EVENT_REQUEST_STATUS_HTML = build_shell(
    "Event Request Update",
    """        <p>Hello {{contact_name}},</p>
        <p>Your event request has been updated to: <strong>{{status_label}}</strong>.</p>
        {{details_html}}
        {{message_html}}
        <p>{{closing}}</p>""",
    accent=ACCENT_BLUE,
    chip="Request update",
)

DEFAULT_EVENT_REQUEST_STATUS_TEXT = """Event Request Update

Hello {{contact_name}},

Your event request has been updated to: {{status_label}}.

{{details_text}}
{{message}}

{{closing}}

{{footer_text}}"""

DEFAULT_EVENT_REQUEST_STATUS_SUBJECT = "Event Request Update — {{status_label}}"

# Sent by an organizer, when they choose, with the requester's private status
# link (owner decision, 2026-12-12). Never automatic: an organizer may be
# deliberately keeping a group at arm's length (see "Outreach Requests — Two
# Deliberate Choices" in docs/KNOWN_LIMITATIONS.md).
DEFAULT_EVENT_REQUEST_STATUS_LINK_HTML = build_shell(
    "Follow Your Event Request",
    """        <p>Hello {{contact_name}},</p>
        {{message_html}}
        <p>You can follow your {{outreach_type}} request with the department
        online, and cancel it there if your plans change.</p>
""" + action("{{status_url}}", "View Your Request"),
    accent=ACCENT_BLUE,
    chip="Request update",
)

DEFAULT_EVENT_REQUEST_STATUS_LINK_TEXT = """Follow Your Event Request

Hello {{contact_name}},

{{message_text}}You can follow your {{outreach_type}} request with the
department online, and cancel it there if your plans change:
{{status_url}}

{{footer_text}}"""

DEFAULT_EVENT_REQUEST_STATUS_LINK_SUBJECT = "Your {{outreach_type}} request"

# Default IT password reset notification email
DEFAULT_IT_PASSWORD_NOTIFICATION_HTML = build_shell(
    "IT Notice: Password Reset Requested",
    """        <p>A password reset has been requested for the following user.</p>
"""
    + facts(
        [
            [fact("User", "{{user_name}}")],
            [fact("Email", "{{user_email}}")],
            [
                fact("Requested at", "{{request_time}}"),
                fact("IP address", "{{ip_address}}"),
            ],
        ]
    )
    + """        <p>This is an informational notice. No action is required unless the request appears suspicious.</p>""",
    accent=ACCENT_SLATE,
    chip="Security",
)

DEFAULT_IT_PASSWORD_NOTIFICATION_TEXT = """IT Notice: Password Reset Requested

A password reset has been requested for the following user:

User: {{user_name}}
Email: {{user_email}}
Requested at: {{request_time}}
IP Address: {{ip_address}}

This is an informational notice. No action is required unless the request appears suspicious.

{{footer_text}}"""

DEFAULT_IT_PASSWORD_NOTIFICATION_SUBJECT = (
    "[IT Notice] Password Reset Requested — {{organization_name}}"
)

# Default duplicate application notification email
DEFAULT_DUPLICATE_APPLICATION_HTML = build_shell(
    "Application Already on File",
    """        <p>Hello {{applicant_name}},</p>
        <p>Thank you for your interest in joining {{organization_name}}.</p>
        <p>Our records show that we already have an application on file for
        this email address, originally received on <strong>{{original_date}}</strong>.
        A duplicate application has not been created.</p>
        <p>If you believe this is an error, or if you have questions about the
        status of your application, please contact us directly.</p>""",
    accent=ACCENT_RED,
    chip="Already on file",
)

DEFAULT_DUPLICATE_APPLICATION_TEXT = """Application Already on File

Hello {{applicant_name}},

Thank you for your interest in joining {{organization_name}}.

Our records show that we already have an application on file for this
email address, originally received on {{original_date}}. A duplicate
application has not been created.

If you believe this is an error, or if you have questions about the
status of your application, please contact us directly.

{{footer_text}}"""

DEFAULT_DUPLICATE_APPLICATION_SUBJECT = (
    "Application Already on File — {{organization_name}}"
)

# Default application-withdrawn confirmation email
DEFAULT_APPLICATION_WITHDRAWN_HTML = build_shell(
    "Application Withdrawn",
    """        <p>Hello {{applicant_name}},</p>
        <p>This confirms that you withdrew your application to join
        {{organization_name}} on <strong>{{withdrawal_date}}</strong>. Our
        membership coordinators have been told, and your application is now
        closed.</p>
        <p>Thank you for your interest in the department. If you withdrew by
        mistake, or would like to apply again in the future, please contact us
        directly.</p>""",
    accent=ACCENT_SLATE,
    chip="Withdrawn",
)

DEFAULT_APPLICATION_WITHDRAWN_TEXT = """Application Withdrawn

Hello {{applicant_name}},

This confirms that you withdrew your application to join
{{organization_name}} on {{withdrawal_date}}. Our membership coordinators
have been told, and your application is now closed.

Thank you for your interest in the department. If you withdrew by mistake,
or would like to apply again in the future, please contact us directly.

{{footer_text}}"""

DEFAULT_APPLICATION_WITHDRAWN_SUBJECT = (
    "Your application has been withdrawn — {{organization_name}}"
)

# Sent to an applicant when a stage marked "notify the applicant on
# completion" is completed. The wording is what the pipeline sent when this
# email was built in code, so a department that never edits it sees no change.
DEFAULT_APPLICATION_STEP_COMPLETED_HTML = build_shell(
    "{{step_name}} Complete",
    """        <p>Hi {{first_name}},</p>
        <p>We're writing to let you know that the <strong>{{step_name}}</strong>
        step of your membership application has been completed.</p>
        <p>We'll be in touch with next steps soon.</p>""",
    accent=ACCENT_BLUE,
    chip="Application update",
)

DEFAULT_APPLICATION_STEP_COMPLETED_TEXT = """{{step_name}} Complete

Hi {{first_name}},

The {{step_name}} step of your membership application has been completed.

We'll be in touch with next steps soon.

{{footer_text}}"""

DEFAULT_APPLICATION_STEP_COMPLETED_SUBJECT = (
    "Application Update — {{step_name}} Complete"
)

# Sent by an "Enable Status Page" stage with the applicant's private status
# link. The stage stays open when this email cannot be sent, so a coordinator
# can see the applicant never received the link.
DEFAULT_APPLICATION_STATUS_LINK_HTML = build_shell(
    "Track Your Membership Application",
    """        <p>Hi {{first_name}},</p>
        {{custom_message_html}}
        <p>You can now follow the progress of your membership application
        online.</p>
""" + action("{{status_url}}", "Track Your Application"),
    accent=ACCENT_BLUE,
    chip="Application update",
)

DEFAULT_APPLICATION_STATUS_LINK_TEXT = """Track Your Membership Application

Hi {{first_name}},

{{custom_message_text}}You can now follow the progress of your membership
application online: {{status_url}}

{{footer_text}}"""

DEFAULT_APPLICATION_STATUS_LINK_SUBJECT = "Track Your Membership Application"

# Sent to an applicant whose application has not moved for long enough that
# the pipeline's inactivity timeout is approaching, when the pipeline's
# "Notify the applicant" box is ticked. Says a date rather than a count of
# days, so the last day never reads "in 1 days".
DEFAULT_APPLICATION_GOING_INACTIVE_HTML = build_shell(
    "Is Your Application Still Active?",
    """        <p>Hi {{first_name}},</p>
        <p>Your membership application with {{organization_name}} has not
        moved in {{days_inactive}} days. If we don't hear from you, it will be
        marked inactive on <strong>{{inactive_date}}</strong>.</p>
        <p>If you are still interested in joining, please get in touch with
        our membership coordinator before then.</p>""",
    accent=ACCENT_AMBER,
    chip="Application update",
)

DEFAULT_APPLICATION_GOING_INACTIVE_TEXT = """Is Your Application Still Active?

Hi {{first_name}},

Your membership application with {{organization_name}} has not moved in
{{days_inactive}} days. If we don't hear from you, it will be marked inactive
on {{inactive_date}}.

If you are still interested in joining, please get in touch with our
membership coordinator before then.

{{footer_text}}"""

DEFAULT_APPLICATION_GOING_INACTIVE_SUBJECT = (
    "Your application with {{organization_name}} is going inactive"
)

# Sent by a Follow-up Form stage with the applicant's personal link to the
# form. The link works until the form is submitted, so the email says nothing
# about it expiring.
DEFAULT_APPLICATION_FOLLOW_UP_FORM_HTML = build_shell(
    "A Form for Your Membership Application",
    """        <p>Hi {{first_name}},</p>
        {{custom_message_html}}
        <p>The next step in your membership application with
        {{organization_name}} is a short form: <strong>{{form_name}}</strong>.
        We have filled in what we already know, so please check it and correct
        anything that has changed. Your answers are saved as you go, so you can
        finish it later.</p>
""" + action("{{form_url}}", "Open the Form"),
    accent=ACCENT_BLUE,
    chip="Application update",
)

DEFAULT_APPLICATION_FOLLOW_UP_FORM_TEXT = """A Form for Your Membership Application

Hi {{first_name}},

{{custom_message_text}}The next step in your membership application with
{{organization_name}} is a short form: {{form_name}}. We have filled in what
we already know, so please check it and correct anything that has changed.
Your answers are saved as you go, so you can finish it later.

Open the form: {{form_url}}

{{footer_text}}"""

DEFAULT_APPLICATION_FOLLOW_UP_FORM_SUBJECT = (
    "{{form_name}}: the next step in your application"
)

# Sent to the address an applicant's application used to have, after a
# follow-up form changed it. It names what changed
# and never the new value: if somebody else changed it, this is how the real
# applicant finds out, and it must not hand the impostor's details to them or
# the impostor's address to anyone reading the old mailbox.
DEFAULT_APPLICATION_CONTACT_CHANGED_HTML = build_shell(
    "Your Contact Details Were Changed",
    """        <p>Hi {{first_name}},</p>
        <p>The {{changed_details}} on your membership application with
        {{organization_name}} was just changed through a follow-up form.</p>
        <p>If you made this change, there is nothing more to do. If you did
        not, please contact the department right away.</p>""",
    accent=ACCENT_AMBER,
    chip="Application update",
)

DEFAULT_APPLICATION_CONTACT_CHANGED_TEXT = """Your Contact Details Were Changed

Hi {{first_name}},

The {{changed_details}} on your membership application with
{{organization_name}} was just changed through a follow-up form.

If you made this change, there is nothing more to do. If you did not, please
contact the department right away.

{{footer_text}}"""

DEFAULT_APPLICATION_CONTACT_CHANGED_SUBJECT = (
    "The contact details on your application were changed"
)

# Sent every seven days, up to three times, while a follow-up form is
# unsubmitted. Carries the same link as the first email: the link does not
# change, so a reminder is never a reason to distrust the earlier one.
DEFAULT_APPLICATION_FOLLOW_UP_REMINDER_HTML = build_shell(
    "A Reminder About Your Form",
    """        <p>Hi {{first_name}},</p>
        <p>This is a reminder that <strong>{{form_name}}</strong> is still
        waiting for you as part of your membership application with
        {{organization_name}}.</p>
        {{draft_note_html}}
""" + action("{{form_url}}", "Open the Form"),
    accent=ACCENT_BLUE,
    chip="Application update",
)

DEFAULT_APPLICATION_FOLLOW_UP_REMINDER_TEXT = """A Reminder About Your Form

Hi {{first_name}},

This is a reminder that {{form_name}} is still waiting for you as part of your
membership application with {{organization_name}}.

{{draft_note_text}}Open the form: {{form_url}}

{{footer_text}}"""

DEFAULT_APPLICATION_FOLLOW_UP_REMINDER_SUBJECT = "Reminder: {{form_name}}"

# Sent to the membership coordinators when an applicant submits a follow-up
# form. Carries a link only, never the answers: an email cannot be taken back,
# and the answers can include sensitive ones. An administrator editing this
# template should keep it that way.
DEFAULT_APPLICATION_FOLLOW_UP_SUBMITTED_HTML = build_shell(
    "Follow-up Form Submitted",
    """        <p>Hello {{recipient_name}},</p>
        <p>{{applicant_name}} submitted <strong>{{form_name}}</strong> for the
        {{stage_name}} stage of their membership application.</p>
        {{contact_note_html}}
        <p>Open the applicant in the Logbook to read their answers.</p>
""" + action("{{applicant_url}}", "View Applicant"),
    accent=ACCENT_BLUE,
    chip="Membership pipeline",
)

DEFAULT_APPLICATION_FOLLOW_UP_SUBMITTED_TEXT = """Follow-up Form Submitted

Hello {{recipient_name}},

{{applicant_name}} submitted {{form_name}} for the {{stage_name}} stage of
their membership application.

{{contact_note_text}}Open the applicant in the Logbook to read their answers.

View applicant: {{applicant_url}}

{{footer_text}}"""

DEFAULT_APPLICATION_FOLLOW_UP_SUBMITTED_SUBJECT = (
    "{{applicant_name}} submitted {{form_name}}"
)

# Sent to a member assigned to an applicant as case manager or interviewer.
# The assignment is what lets them see the applicant at all, so this email is
# how a member with no other pipeline access learns there is something to do.
# It names the applicant and links to them, and carries nothing from the file.
DEFAULT_APPLICATION_ASSIGNED_HTML = build_shell(
    "You Have Been Assigned an Applicant",
    """        <p>Hello {{recipient_name}},</p>
        <p>{{assigned_by_name}} assigned you as <strong>{{role_label}}</strong>
        for {{applicant_name}}, who is applying for membership.</p>
        <p>You can see their application from My Applicants in the Logbook.</p>
""" + action("{{applicant_url}}", "Open My Applicants"),
    accent=ACCENT_BLUE,
    chip="Membership pipeline",
)

DEFAULT_APPLICATION_ASSIGNED_TEXT = """You Have Been Assigned an Applicant

Hello {{recipient_name}},

{{assigned_by_name}} assigned you as {{role_label}} for {{applicant_name}}, who
is applying for membership. You can see their application from My Applicants
in the Logbook.

Open My Applicants: {{applicant_url}}

{{footer_text}}"""

DEFAULT_APPLICATION_ASSIGNED_SUBJECT = (
    "You are now {{role_label}} for {{applicant_name}}"
)

# Sent to an applicant's case managers when the applicant needs them: a
# follow-up form came in, the applicant withdrew, or they reached a stage that
# waits on interviews or sign-offs. Coordinators get their own notices for
# these; a case manager need not be a coordinator, and is told here. Like the
# assignment email it carries a link and a one-line summary, never anything
# from the file.
DEFAULT_APPLICATION_NEEDS_ATTENTION_HTML = build_shell(
    "An Applicant Needs Your Attention",
    """        <p>Hello {{recipient_name}},</p>
        <p>{{event_summary}}</p>
        <p>You are {{applicant_name}}'s case manager. You can see their
        application from My Applicants in the Logbook.</p>
""" + action("{{applicant_url}}", "Open My Applicants"),
    accent=ACCENT_BLUE,
    chip="Membership pipeline",
)

DEFAULT_APPLICATION_NEEDS_ATTENTION_TEXT = """An Applicant Needs Your Attention

Hello {{recipient_name}},

{{event_summary}}

You are {{applicant_name}}'s case manager. You can see their application from
My Applicants in the Logbook.

Open My Applicants: {{applicant_url}}

{{footer_text}}"""

DEFAULT_APPLICATION_NEEDS_ATTENTION_SUBJECT = "{{applicant_name}} needs your attention"

# Sent to an applicant's assigned interviewers when the applicant reaches an
# Interview Requirement stage, so the people being asked to interview hear of
# it directly. Links to the applicant's Interview page and carries nothing from
# the file.
DEFAULT_APPLICATION_INTERVIEW_REQUESTED_HTML = build_shell(
    "An Interview Is Requested",
    """        <p>Hello {{recipient_name}},</p>
        <p>{{applicant_name}} has reached the {{stage_name}} stage of their
        application, and you are one of their interviewers.</p>
        <p>When you have interviewed them, record it on their Interview page in
        the Logbook.</p>
""" + action("{{interview_url}}", "Open the Interview page"),
    accent=ACCENT_BLUE,
    chip="Membership pipeline",
)

DEFAULT_APPLICATION_INTERVIEW_REQUESTED_TEXT = """An Interview Is Requested

Hello {{recipient_name}},

{{applicant_name}} has reached the {{stage_name}} stage of their application,
and you are one of their interviewers.

When you have interviewed them, record it on their Interview page in the
Logbook.

Open the Interview page: {{interview_url}}

{{footer_text}}"""

DEFAULT_APPLICATION_INTERVIEW_REQUESTED_SUBJECT = (
    "Interview requested: {{applicant_name}}"
)

# Sent to an outside agency's preceptor so they can fill out a member's shift
# evaluation without an account. The link is the only credential, and the
# email carries the member's name, the shift and the unit and nothing else
# from the member's record.
DEFAULT_SHIFT_EVALUATION_PRECEPTOR_LINK_HTML = build_shell(
    "Shift Evaluation Requested",
    """        <p>Hello,</p>
        <p>{{organization_name}} asks you to evaluate {{member_name}} for the
        shift on {{shift_date}} on {{unit_label}}.</p>
        <p>The link opens the evaluation form. No account is needed. It can be
        submitted once and works until {{expires_on}}.</p>
""" + action("{{evaluation_url}}", "Open the evaluation"),
    accent=ACCENT_BLUE,
    chip="Training",
)

DEFAULT_SHIFT_EVALUATION_PRECEPTOR_LINK_TEXT = """Shift Evaluation Requested

Hello,

{{organization_name}} asks you to evaluate {{member_name}} for the shift on
{{shift_date}} on {{unit_label}}.

The link opens the evaluation form. No account is needed. It can be submitted
once and works until {{expires_on}}.

Open the evaluation: {{evaluation_url}}

{{footer_text}}"""

DEFAULT_SHIFT_EVALUATION_PRECEPTOR_LINK_SUBJECT = "Shift evaluation for {{member_name}}"

# Sent to a box's reviewers when a submission arrives. Deliberately carries no
# submission content: a complaint copied into mailboxes is out of the
# department's control for good, so the text stays in the application. An
# administrator editing this template should keep it that way.
DEFAULT_SUGGESTION_SUBMITTED_HTML = build_shell(
    "New Suggestion Box Submission",
    """        <p>Hello {{recipient_name}},</p>
        <p>A new submission was received in the <strong>{{box_name}}</strong>
        suggestion box, which you review.</p>
        <p>Open it in the Logbook to read it and set its status.</p>
""" + action("{{suggestion_url}}", "Review Submission"),
    accent=ACCENT_BLUE,
    chip="Suggestion box",
)

DEFAULT_SUGGESTION_SUBMITTED_TEXT = """New Suggestion Box Submission

Hello {{recipient_name}},

A new submission was received in the {{box_name}} suggestion box, which you
review. Open it in the Logbook to read it and set its status.

Review it: {{suggestion_url}}

{{footer_text}}"""

DEFAULT_SUGGESTION_SUBMITTED_SUBJECT = "New submission in the {{box_name}} box"

# Sent to a member when the quartermaster approves, declines or issues their
# equipment request. The facts panel and the quartermaster's note are built by
# the sender, so a request with no size or no note leaves nothing behind
# rather than a label followed by empty space.
DEFAULT_EQUIPMENT_REQUEST_UPDATE_HTML = build_shell(
    "Equipment Request Update",
    """        <p>Hello {{member_name}},</p>
        <p>{{status_message}}</p>
        {{details_html}}
        {{notes_html}}
""" + action("{{requests_url}}", "View My Requests"),
    accent=ACCENT_BLUE,
    chip="Equipment request",
)

DEFAULT_EQUIPMENT_REQUEST_UPDATE_TEXT = """Equipment Request Update

Hello {{member_name}},

{{status_message}}

{{details_text}}
{{review_notes}}

View your requests: {{requests_url}}

{{footer_text}}"""

DEFAULT_EQUIPMENT_REQUEST_UPDATE_SUBJECT = (
    "Your equipment request was {{status_label}}: {{item_name}}"
)

# Sent to the quartermaster when a member asks for gear or says some is coming
# back. The member's own words (a reason, a note) are left out by the sender.
DEFAULT_INVENTORY_REQUEST_SUBMITTED_HTML = build_shell(
    "New Inventory Request",
    """        <p>Hello {{recipient_name}},</p>
        <p>{{request_message}}</p>
        {{details_html}}
        <p>{{next_step}}</p>
""" + action("{{requests_url}}", "Open the Request List"),
    accent=ACCENT_BLUE,
    chip="Inventory request",
)

DEFAULT_INVENTORY_REQUEST_SUBMITTED_TEXT = """New Inventory Request

Hello {{recipient_name}},

{{request_message}}

{{details_text}}

{{next_step}}

Open the request list: {{requests_url}}

{{footer_text}}"""

DEFAULT_INVENTORY_REQUEST_SUBMITTED_SUBJECT = (
    "New {{request_label}} from {{member_name}}: {{item_name}}"
)

# Sent to training officers when a sync or upload brings in a provider course
# that looks like one already in the library — typically a new version of a
# course a requirement depends on. Until it is mapped, members who took the
# new version read as not current, so the email says what to map and where.
DEFAULT_EXTERNAL_COURSE_MATCH_HTML = build_shell(
    "New Course Version to Map",
    """        <p>Hello {{recipient_name}},</p>
        <p>New courses from {{provider_name}} to review: {{course_count}}.
        Each looks like a course already in your library. Members who
        completed it are not credited toward the library course until it is
        mapped.</p>
        {{courses_html}}
        <p>Mapping a course credits the members who already completed it.</p>
""" + action("{{mappings_url}}", "Map Courses"),
    accent=ACCENT_BLUE,
    chip="Training",
)

DEFAULT_EXTERNAL_COURSE_MATCH_TEXT = """New Course Version to Map

Hello {{recipient_name}},

New courses from {{provider_name}} to review: {{course_count}}. Each looks
like a course already in your library. Members who completed it are not
credited toward the library course until it is mapped.

{{courses_text}}

Mapping a course credits the members who already completed it.

Map courses: {{mappings_url}}

{{footer_text}}"""

DEFAULT_EXTERNAL_COURSE_MATCH_SUBJECT = "New {{provider_name}} course version to map"

# Sent to a member when an officer voids one of their training records — a
# completion entered in error, or one the member cheated on. The record stays
# in their history marked voided; the email says why, because a member who
# only sees credit disappear has no way to question it.
DEFAULT_TRAINING_RECORD_VOIDED_HTML = build_shell(
    "Training Record Voided",
    """        <p>Hello {{member_name}},</p>
        <p>{{officer_name}} voided your training record for {{course_name}}.
        It no longer counts toward your hours or requirements, and it stays
        in your training history marked as voided.</p>
        {{details_html}}
        <p style="white-space:pre-line;"><strong>Reason:</strong> {{void_reason}}</p>
        <p>If you think this is a mistake, contact your training officer.</p>
""" + action("{{training_url}}", "View My Training"),
    accent=ACCENT_AMBER,
    chip="Training",
)

DEFAULT_TRAINING_RECORD_VOIDED_TEXT = """Training Record Voided

Hello {{member_name}},

{{officer_name}} voided your training record for {{course_name}}. It no longer
counts toward your hours or requirements, and it stays in your training
history marked as voided.

{{details_text}}

Reason: {{void_reason}}

If you think this is a mistake, contact your training officer.

View your training: {{training_url}}

{{footer_text}}"""

DEFAULT_TRAINING_RECORD_VOIDED_SUBJECT = "Training record voided: {{course_name}}"

# Sent to a member when an officer edits one of their training records, with
# each changed value before and after — the same notice a self-reported
# submission approved with changes gives.
DEFAULT_TRAINING_RECORD_CHANGED_HTML = build_shell(
    "Training Record Updated",
    """        <p>Hello {{member_name}},</p>
        <p>{{officer_name}} updated your training record for {{course_name}}.</p>
        {{details_html}}
        {{notes_html}}
""" + action("{{training_url}}", "View My Training"),
    accent=ACCENT_BLUE,
    chip="Training",
)

DEFAULT_TRAINING_RECORD_CHANGED_TEXT = """Training Record Updated

Hello {{member_name}},

{{officer_name}} updated your training record for {{course_name}}.

{{details_text}}
{{change_note}}

View your training: {{training_url}}

{{footer_text}}"""

DEFAULT_TRAINING_RECORD_CHANGED_SUBJECT = "Training record updated: {{course_name}}"

# Default ballot notification email
DEFAULT_BALLOT_NOTIFICATION_HTML = build_shell(
    "{{election_title}}",
    """        <p>Hello {{recipient_name}}, a ballot is now available for your review and vote.</p>
"""
    + facts(
        [
            [
                fact("Voting opens", "{{voting_opens}}"),
                fact("Voting closes", "{{voting_closes}}"),
            ],
        ]
    )
    + """{{meeting_date_html}}
        <h2>Your ballot items</h2>
        {{ballot_items_html}}
        {{custom_message_html}}
"""
    + action("{{ballot_url}}", "Vote Now")
    + """        <p>If you have any questions, please contact your election administrator:<br/>
        <strong>{{admin_contact_name}}</strong> ({{admin_contact_email}})</p>""",
    accent=ACCENT_INDIGO,
    chip="Ballot open",
    subtitle="Voting closes {{voting_closes}}",
    tab_note="Closes {{voting_closes}}",
    # The card under the body is filled by the sender: the voter's own
    # "This link is yours alone", or, when the ballot is Cc'd to a proxy
    # holder, a notice naming both members, because the holder's copy must
    # not tell them the link is someone else's alone (W50-23).
    after="{{ballot_link_notice_html}}",
)

# The link opens a ballot page keyed by its token; it never creates a
# session, so it must not be described as signing anyone in (W50-68).
BALLOT_LINK_OWN_NOTICE_HTML = callout(
    "info",
    "This link is yours alone",
    "It opens your ballot. Don't forward this email: "
    "anyone with the link can vote as you.",
)
BALLOT_LINK_OWN_NOTICE_TEXT = "(This link opens your ballot.)"

DEFAULT_BALLOT_NOTIFICATION_TEXT = """Ballot Available: {{election_title}}

Hello {{recipient_name}},

A ballot is now available for your review and vote.

Election: {{election_title}}
Voting Opens: {{voting_opens}}
Voting Closes: {{voting_closes}}{{meeting_date_text}}

Your Ballot Items:
{{ballot_items_text}}

{{custom_message}}

Vote here: {{ballot_url}}
{{ballot_link_notice_text}}

If you have any questions, please contact your election administrator:
{{admin_contact_name}} ({{admin_contact_email}})

{{footer_text}}"""

DEFAULT_BALLOT_NOTIFICATION_SUBJECT = "Ballot Available: {{election_title}}"

# Default election report email
DEFAULT_ELECTION_REPORT_HTML = build_shell(
    "Election Report",
    """        <p>Hello {{recipient_name}}, the following election has been closed. Below is the official report.</p>
"""
    + facts(
        [
            [fact("Election", "{{election_title}}")],
            [fact("Type", "{{election_type}}")],
            [fact("Voting period", "{{start_date}} &mdash; {{end_date}}")],
            [fact("Closed", "{{closed_at}} by {{closed_by}}")],
        ]
    )
    + """        <h2>Turnout &amp; quorum</h2>
"""
    + facts(
        [
            [
                fact("Eligible voters", "{{total_eligible_voters}}"),
                fact("Votes cast", "{{total_votes_cast}}"),
            ],
            [
                fact("Turnout", "{{voter_turnout_percentage}}%"),
                fact("Quorum", "{{quorum_status}}"),
            ],
        ]
    )
    + """        <p>{{quorum_detail}}</p>
        <h2>Results</h2>
        {{results_html}}
        <h2>Ballot recipients ({{ballot_recipients_count}})</h2>
        {{ballot_recipients_html}}
        <h2>Members who did not receive ballots ({{skipped_voters_count}})</h2>
        <p>Members the ballot send skipped, with the reason recorded at the time:</p>
        {{skipped_voters_html}}""",
    accent=ACCENT_INDIGO,
    chip="Official report",
    subtitle="{{election_title}}",
    layout="digest",
)

DEFAULT_ELECTION_REPORT_TEXT = """Election Report — {{election_title}}

Hello {{recipient_name}},

The following election has been closed. Below is the official report.

Election: {{election_title}}
Type: {{election_type}}
Voting Period: {{start_date}} — {{end_date}}
Closed: {{closed_at}} by {{closed_by}}

TURNOUT & QUORUM
Eligible Voters: {{total_eligible_voters}}
Votes Cast: {{total_votes_cast}}
Turnout: {{voter_turnout_percentage}}%
Quorum: {{quorum_status}}
{{quorum_detail}}

RESULTS
{{results_text}}

BALLOT RECIPIENTS ({{ballot_recipients_count}})
{{ballot_recipients_text}}

MEMBERS WHO DID NOT RECEIVE BALLOTS ({{skipped_voters_count}})
{{skipped_voters_text}}

{{footer_text}}"""

DEFAULT_ELECTION_REPORT_SUBJECT = (
    "Election Report: {{election_title}} — {{organization_name}}"
)

# Default ballot eligibility summary email (sent to secretary after ballot dispatch)
DEFAULT_BALLOT_ELIGIBILITY_SUMMARY_HTML = build_shell(
    "Ballot Eligibility Summary",
    """        <p>Hello {{recipient_name}}, ballot emails for <strong>{{election_title}}</strong> have been sent. Below is a summary of member eligibility.</p>
"""
    + facts(
        [
            [
                fact("Ballots sent", "{{sent_count}}"),
                fact("Members skipped", "{{skipped_count}}"),
            ],
            [fact("Total checked in", "{{total_checked_in}}")],
        ]
    )
    + """        <h2>Members who received ballots ({{sent_count}})</h2>
        {{recipients_html}}
        <h2>Members who did not receive ballots ({{skipped_count}})</h2>
        <div class="alert">
            <p>These members were skipped because they did not meet the eligibility
            requirements for any ballot item. The specific reason for each is listed below.</p>
        </div>
        {{skipped_voters_html}}
        <h2>What you can do</h2>
        <ul>
            <li><strong>Voter overrides:</strong> if a skipped member should be allowed to vote, use the Voter Override feature on the election page to grant them an exception.</li>
            <li><strong>Check in members:</strong> if a member was skipped due to attendance, check them in on the Meeting Attendance panel and resend ballots.</li>
            <li><strong>Review tier settings:</strong> if a membership tier is incorrectly marked as ineligible, update it in Members &gt; Settings &gt; Membership Tiers.</li>
        </ul>""",
    accent=ACCENT_INDIGO,
    chip="Eligibility summary",
    subtitle="{{election_title}}",
    layout="digest",
)

DEFAULT_BALLOT_ELIGIBILITY_SUMMARY_TEXT = """Ballot Eligibility Summary — {{election_title}}

Hello {{recipient_name}},

Ballot emails for "{{election_title}}" have been sent. Below is a summary of member eligibility.

Ballots Sent: {{sent_count}}
Members Skipped: {{skipped_count}}
Total Checked In: {{total_checked_in}}

MEMBERS WHO RECEIVED BALLOTS ({{sent_count}})
{{recipients_text}}

MEMBERS WHO DID NOT RECEIVE BALLOTS ({{skipped_count}})
{{skipped_voters_text}}

WHAT YOU CAN DO
- Voter Overrides: If a skipped member should be allowed to vote, use the Voter Override feature on the election page.
- Check-In Members: If a member was skipped due to attendance, check them in on the Meeting Attendance panel and resend ballots.
- Review Tier Settings: If a membership tier is incorrectly marked as ineligible, update it in Members > Settings > Membership Tiers.

{{footer_text}}"""

DEFAULT_BALLOT_ELIGIBILITY_SUMMARY_SUBJECT = (
    "Ballot Eligibility Summary: {{election_title}} — {{organization_name}}"
)

# Default event cancellation email
DEFAULT_EVENT_CANCELLATION_HTML = build_shell(
    "Event Cancelled",
    """        <p>Hello {{recipient_name}}, the following event has been cancelled.</p>
"""
    + facts(
        [
            [fact("Event", "{{event_title}}")],
            [fact("Original date", "{{event_date}}")],
            [fact("Reason", "{{reason}}")],
        ]
    )
    + """        <p>Please update your calendar accordingly. If you have questions, contact your department leadership.</p>""",
    accent=ACCENT_BLUE,
    chip="Cancelled",
)

DEFAULT_EVENT_CANCELLATION_TEXT = """Event Cancelled

Hello {{recipient_name}},

The following event has been cancelled:

Event: {{event_title}}
Original Date: {{event_date}}
Reason: {{reason}}

Please update your calendar accordingly.

{{footer_text}}"""

DEFAULT_EVENT_CANCELLATION_SUBJECT = (
    "Event Cancelled: {{event_title}} — {{organization_name}}"
)

# Sent to a member promoted off an event's waitlist (W19-1). Email is the
# channel of record (CLAUDE.md pitfall 18): the bell entry alone left a member
# who reads only their inbox unaware they now hold a seat.
DEFAULT_EVENT_WAITLIST_PROMOTION_HTML = build_shell(
    "You're off the waitlist",
    """        <p>Hello {{recipient_name}}, a spot opened up and you have been moved off the waitlist. You are now confirmed as going.</p>
"""
    + facts(
        [
            [fact("Event", "{{event_title}}")],
            [fact("When", "{{event_start}}")],
            [fact("Where", "{{location_name}}")],
        ]
    )
    + """        <p>If you can no longer attend, change your RSVP so the seat goes to the next member in line.</p>
"""
    + action("{{event_url}}", "View Event"),
    accent=ACCENT_BLUE,
    chip="Confirmed",
)

DEFAULT_EVENT_WAITLIST_PROMOTION_TEXT = """You're Off the Waitlist

Hello {{recipient_name}},

A spot opened up and you have been moved off the waitlist. You are now
confirmed as going.

Event: {{event_title}}
When: {{event_start}}
Where: {{location_name}}

If you can no longer attend, change your RSVP so the seat goes to the next
member in line.

View the event: {{event_url}}

{{footer_text}}"""

DEFAULT_EVENT_WAITLIST_PROMOTION_SUBJECT = "You're off the waitlist: {{event_title}}"

# Default event reminder email
DEFAULT_EVENT_REMINDER_HTML = build_shell(
    "{{event_title}}",
    """        <p>Hello {{recipient_name}}, this is a reminder about an upcoming event.</p>
"""
    + facts(
        [
            [fact("Start", "{{event_start}}"), fact("End", "{{event_end}}")],
            [fact("Location", "{{location_name}}<br/>{{location_details}}")],
            [fact("Type", "{{event_type}}")],
        ]
    )
    + action("{{event_url}}", "View Event"),
    accent=ACCENT_BLUE,
    chip="Reminder",
    subtitle="{{event_start}}",
    # The calendar page a member recognises before reading a word. The
    # month and day arrive as their own variables: event_start is one
    # pre-formatted string, and splitting it would depend on its format.
    lead=date_tile("{{event_month}}", "{{event_day}}"),
)

DEFAULT_EVENT_REMINDER_TEXT = """Event Reminder

Hello {{recipient_name}},

This is a reminder about an upcoming event:

Event: {{event_title}}
Type: {{event_type}}
Start: {{event_start}}
End: {{event_end}}
Location: {{location_name}}
{{location_details}}

View event: {{event_url}}

{{footer_text}}"""

DEFAULT_EVENT_REMINDER_SUBJECT = "Reminder: {{event_title}} — {{event_start}}"

# Default series end reminder email
DEFAULT_SERIES_END_REMINDER_HTML = build_shell(
    "Recurring Series Ending Soon",
    """        <p>Hello {{recipient_name}}, this is a reminder that the following recurring event series is scheduled to end in approximately <strong>6 months</strong>.</p>
"""
    + facts(
        [
            [
                fact("Series ends", "{{series_end_date}}"),
                fact("Remaining occurrences", "{{remaining_occurrences}}"),
            ],
            [fact("Event", "{{event_title}}")],
            [fact("Pattern", "{{recurrence_pattern}}")],
        ]
    )
    + """        <p>If you would like to extend or modify this series, please update the event before the series end date.</p>
"""
    + action("{{event_url}}", "View Event"),
    accent=ACCENT_BLUE,
    chip="Ending soon",
    subtitle="{{series_end_date}}",
)

DEFAULT_SERIES_END_REMINDER_TEXT = """Recurring Series Ending Soon

Hello {{recipient_name}},

This is a reminder that the following recurring event series is scheduled to end in approximately 6 months:

Event: {{event_title}}
Pattern: {{recurrence_pattern}}
Series Ends: {{series_end_date}}
Remaining Occurrences: {{remaining_occurrences}}

If you would like to extend or modify this series, please update the event before the series end date.

View event: {{event_url}}

{{footer_text}}"""

DEFAULT_SERIES_END_REMINDER_SUBJECT = (
    "Recurring Series Ending Soon: {{event_title}} — Ends {{series_end_date}}"
)

# Default training approval email
DEFAULT_TRAINING_APPROVAL_HTML = build_shell(
    "Training Approval Needed",
    """        <p>Hello, a training event has been submitted and requires your approval.</p>
"""
    + facts(
        [
            [fact("Approval deadline", "{{approval_deadline}}")],
            [fact("Course", "{{course_name}}")],
            [fact("Event", "{{event_title}}")],
            [fact("Date", "{{event_date}}"), fact("Attendees", "{{attendee_count}}")],
            [fact("Submitted by", "{{submitter_name}}")],
        ]
    )
    + action("{{approval_url}}", "Review &amp; Approve"),
    accent=ACCENT_AMBER,
    chip="Approval needed",
    subtitle="Due {{approval_deadline}}",
    tab_note="Due {{approval_deadline}}",
)

DEFAULT_TRAINING_APPROVAL_TEXT = """Training Approval Needed

A training event has been submitted and requires your approval:

Course: {{course_name}}
Event: {{event_title}}
Date: {{event_date}}
Attendees: {{attendee_count}}
Submitted by: {{submitter_name}}
Approval Deadline: {{approval_deadline}}

Review and approve: {{approval_url}}

{{footer_text}}"""

DEFAULT_TRAINING_APPROVAL_SUBJECT = (
    "Training Approval Needed: {{course_name}} — {{event_date}}"
)

# Shift notices. Departments send these more often than anything else in the
# catalogue, and until these defaults existed the wording lived in
# SchedulingService and run_shift_reminders with no way to change it — the
# template type was already in the enum and already had a home in the Email
# Templates screen, so the row was simply never created.
#
# {{checklist_names}} and {{hours_until}} may arrive empty (no apparatus
# checklist configured, no reminder offset), so both sit on their own line
# rather than inside a labelled panel row where an empty value would leave a
# dangling "Checklists:".
DEFAULT_SHIFT_ASSIGNMENT_HTML = build_shell(
    "New {{shift_noun}} assignment",
    """        <p>Hello {{recipient_name}}, you have been assigned to an upcoming {{shift_noun}}.</p>
        {{event_html}}
"""
    + facts(
        [
            [fact("Date", "{{shift_date}}"), fact("Starts", "{{shift_start}}")],
            [fact("Position", "{{position}}")],
        ]
    )
    + """        {{checklist_html}}
        <p>Please confirm or decline this assignment so the {{shift_officer_label}} knows
        whether the position is covered.</p>
"""
    + action("{{shift_url}}", "View {{shift_noun_title}}"),
    accent=ACCENT_GREEN,
    chip="Assignment",
    subtitle="{{shift_date}}",
    tab_note="Please respond",
)

DEFAULT_SHIFT_ASSIGNMENT_TEXT = """New {{shift_noun_title}} Assignment

Hello {{recipient_name}},

You have been assigned to an upcoming {{shift_noun}}:

{{event_text}}
Position: {{position}}
Date: {{shift_date}}
Starts: {{shift_start}}

{{checklist_text}}

Please confirm or decline this assignment so the {{shift_officer_label}} knows whether
the position is covered.

View {{shift_noun}}: {{shift_url}}

{{footer_text}}"""

DEFAULT_SHIFT_ASSIGNMENT_SUBJECT = (
    "{{shift_noun_title}} Assignment: {{position}} on {{shift_date}}"
)

DEFAULT_SHIFT_DECLINE_HTML = build_shell(
    "{{shift_noun_title}} Coverage Needed",
    """        <p><strong>{{member_name}}</strong> {{action}} the following position. It is now open.</p>
        {{event_html}}
"""
    + facts(
        [
            [fact("Date", "{{shift_date}}"), fact("Position", "{{position}}")],
        ]
    )
    + """        <p>Please assign a replacement so the {{shift_noun}} is not left short.</p>
"""
    + action("{{shift_url}}", "Open the Schedule"),
    accent=ACCENT_AMBER,
    chip="Coverage needed",
    subtitle="{{shift_date}}",
)

DEFAULT_SHIFT_DECLINE_TEXT = """{{shift_noun_title}} Coverage Needed

{{member_name}} {{action}} the following position. It is now open:

{{event_text}}
Position: {{position}}
Date: {{shift_date}}

Please assign a replacement so the {{shift_noun}} is not left short.

Open the schedule: {{shift_url}}

{{footer_text}}"""

DEFAULT_SHIFT_DECLINE_SUBJECT = (
    "{{shift_noun_title}} Coverage Needed: {{position}} on {{shift_date}}"
)

DEFAULT_SHIFT_REMINDER_HTML = build_shell(
    "Start-of-{{shift_noun_title}} Reminder",
    """        <p>Hello {{recipient_name}}, your upcoming {{shift_noun}} briefing is below. Please arrive on time and mark
        your arrival when you get to {{arrival_place}}.</p>
        {{event_html}}
"""
    + facts(
        [
            [fact("Date", "{{shift_date}}"), fact("Time", "{{time_range}}")],
            [fact("Your position", "{{position}}")],
        ]
    )
    + """        {{apparatus_html}}
        {{roster_html}}
        {{checklist_html}}
"""
    + action("{{arrival_url}}", "Mark Arrival"),
    accent=ACCENT_GREEN,
    chip="Shift briefing",
    subtitle="{{shift_date}} at {{shift_start}}",
)

DEFAULT_SHIFT_REMINDER_TEXT = """Start-of-{{shift_noun_title}} Reminder

Hello {{recipient_name}},

Your upcoming {{shift_noun}} briefing is below. Please arrive on time and mark your
arrival when you get to {{arrival_place}}.

{{event_text}}
Date: {{shift_date}}
Time: {{time_range}}
Your position: {{position}}
{{apparatus_text}}
{{roster_text}}
{{checklist_text}}

Mark arrival: {{arrival_url}}

{{footer_text}}"""

DEFAULT_SHIFT_REMINDER_SUBJECT = (
    "{{shift_noun_title}} Reminder — {{shift_date}} at {{shift_start}}"
)

# The one roster sent to the addresses a department copies on shift
# reminders (Start-of-Shift Reminders in the scheduling settings). It is not a stored
# template: the copy used to be a CC on every member's own reminder, so a
# copied chief received one email per crew member for each shift (owner
# decision 2026-12-16, SCH2-99).
DEFAULT_SHIFT_REMINDER_COPY_HTML = build_shell(
    "{{shift_noun_title}} Roster",
    """        <p>The crew for the upcoming {{shift_noun}} is below.</p>
        {{event_html}}
"""
    + facts([[fact("Date", "{{shift_date}}"), fact("Time", "{{time_range}}")]])
    + """        {{apparatus_html}}
        {{roster_html}}
        {{checklist_html}}
""",
    accent=ACCENT_GREEN,
    chip="Shift briefing",
    subtitle="{{shift_date}} at {{shift_start}}",
)

DEFAULT_SHIFT_REMINDER_COPY_TEXT = """{{shift_noun_title}} Roster

The crew for the upcoming {{shift_noun}} is below.

{{event_text}}
Date: {{shift_date}}
Time: {{time_range}}
{{apparatus_text}}
{{roster_text}}
{{checklist_text}}

{{footer_text}}"""

DEFAULT_SHIFT_REMINDER_COPY_SUBJECT = (
    "{{shift_noun_title}} Roster — {{shift_date}} at {{shift_start}}"
)


def _condition_label(condition: Any) -> str:
    """ "Out Of Service" for the stored ``out_of_service``."""
    return str(condition).replace("_", " ").title()


def build_items_list_html(
    items: List[Dict[str, Any]],
    total_value: float,
    include_condition: bool = False,
) -> str:
    """Build an HTML table of outstanding items for email templates.

    Args:
        items: List of item dicts with keys: name, serial_number, asset_tag,
               value, and optionally condition.
        total_value: Pre-computed total value of all items.
        include_condition: Whether to show each item's condition.

    Returns:
        An HTML ``<table>`` string ready for insertion into email templates.
    """
    import html as _h

    # Two columns, Item and Value. Everything else about an item — its
    # condition, serial number and asset tag — is a grey line under the name:
    # as columns of their own they ran the table past a phone-width card, and
    # even a Condition column alone took so much width for its header that the
    # item name broke mid-word on a small phone.
    cols = ["Item", "Value"]
    header_cells = (
        f'<th style="{TH_STYLE}text-align:left;">Item</th>'
        f'<th style="{TH_STYLE}text-align:right;width:1%;white-space:nowrap;">'
        "Value</th>"
    )
    rows = ""
    for item in items:
        details = []
        if include_condition:
            cond = item.get("condition", "unknown")
            details.append(f"Condition: {_h.escape(_condition_label(cond))}")
        # One identifier per line: joined on one line they wrapped at every
        # hyphen of a serial number, and a serial is read as one value.
        details.extend(
            f"{label} {_h.escape(str(value))}"
            for label, value in (
                ("S/N", item.get("serial_number")),
                ("Tag", item.get("asset_tag")),
            )
            # Callers pass "-" or None for a missing identifier; neither is
            # worth a line under the name.
            if value and str(value).strip() not in ("", "-")
        )
        rows += (
            f'<tr><td style="{TD_STYLE}{WRAP_STYLE}">'
            f'{with_subline(_h.escape(str(item.get("name", ""))), "<br>".join(details))}'
            "</td>"
            f'<td style="{TD_STYLE}text-align:right;white-space:nowrap;">'
            f'${item.get("value", 0):,.2f}</td></tr>'
        )

    col_count = len(cols)
    return (
        f'<table style="{TABLE_STYLE}">'
        f"<thead><tr>{header_cells}</tr></thead>"
        f"<tbody>{rows}</tbody>"
        f'<tfoot><tr><td colspan="{col_count - 1}" style="{TFOOT_STYLE}text-align:right;">Total Outstanding Value:</td>'
        f'<td style="{TFOOT_STYLE}text-align:right;white-space:nowrap;">${total_value:,.2f}</td>'
        "</tr></tfoot></table>"
    )


def build_items_list_text(
    items: List[Dict[str, Any]],
    total_value: float,
    include_condition: bool = False,
) -> str:
    """Build a plain-text list of outstanding items for email templates.

    Args:
        items: List of item dicts with keys: name, serial_number, asset_tag,
               value, and optionally condition.
        total_value: Pre-computed total value of all items.
        include_condition: Whether to include condition info.

    Returns:
        A plain-text string listing all items.
    """
    lines = ["Outstanding Items:"]
    for idx, item in enumerate(items, 1):
        parts = [
            f'  {idx}. {item.get("name", "Unknown")}',
            f'Serial: {item.get("serial_number", "-")}',
            f'Asset Tag: {item.get("asset_tag", "-")}',
        ]
        if include_condition:
            parts.append(
                f'Condition: {_condition_label(item.get("condition", "unknown"))}'
            )
        parts.append(f'${item.get("value", 0):,.2f}')
        lines.append(" \u2014 ".join(parts))
    lines.append("")
    lines.append(f"Total Outstanding Value: ${total_value:,.2f}")
    return "\n".join(lines)


_FOOTER_HTML_TOKEN = re.compile(r"\{\{\s*footer_html\s*\}\}")
_FOOTER_TEXT_TOKEN = re.compile(r"\{\{\s*footer_text\s*\}\}")
# The tail of the shell build_shell writes: the card's closing </div>, then
# Outlook's conditional table close. A legacy shell body that lost its
# {{footer_html}} line still ends this way, and the footer belongs inside it.
_CARD_TAIL = re.compile(
    r"</div>\s*(?:<!--\[if mso\]>.*?<!\[endif\]-->\s*)?\Z", re.DOTALL | re.IGNORECASE
)


def _append_footer_html(html_body: str, footer_html: str) -> str:
    """Close a body that never asked for its footer with the chosen one.

    The owner's decision on the "Closes with" selector: it always takes
    effect. A body without ``{{footer_html}}`` — customised, or seeded before
    the footer library — used to mail with no footer at all, whatever the
    selector said. The footer goes inside the card when the body ends with
    the shell's card, and after the body otherwise.
    """
    if not footer_html.strip():
        return html_body
    tail = _CARD_TAIL.search(html_body)
    if tail:
        return (
            html_body[: tail.start()] + footer_html + "\n" + html_body[tail.start() :]
        )
    return html_body.rstrip() + "\n" + footer_html


# Context keys for render()'s appendix. Underscored so an admin's template
# cannot collide with them by naming a variable it expects to be blank.
_APPENDIX_HTML_VAR = "_appendix_html"
_APPENDIX_TEXT_VAR = "_appendix_text"


def _insert_appendix_token(
    body: str,
    var_name: str,
    footer_token: re.Pattern[str],
    card_tail: Optional[re.Pattern[str]],
) -> str:
    """Place ``{{var_name}}`` where a caller's appendix belongs in ``body``.

    Before the footer token when the body asks for its footer; otherwise
    before the shell card's closing tail, which is where render() will put
    the footer; otherwise at the end.
    """
    token = "{{" + var_name + "}}"
    match = footer_token.search(body)
    if match is None and card_tail is not None:
        match = card_tail.search(body)
    if match is None:
        return body.rstrip() + "\n" + token
    return body[: match.start()] + token + "\n" + body[match.start() :]


# Emails a department cannot switch off. Each carries something its
# recipient cannot get any other way: a way back into an account, login
# details, a ballot link, an applicant's private status link (whose pipeline
# stage stays open until it is sent). Every other type, once switched off,
# is not sent at all.
ALWAYS_SENT_TYPES: frozenset = frozenset(
    {
        EmailTemplateType.PASSWORD_RESET,
        EmailTemplateType.IT_PASSWORD_NOTIFICATION,
        EmailTemplateType.WELCOME,
        EmailTemplateType.BALLOT_NOTIFICATION,
        EmailTemplateType.APPLICATION_STATUS_LINK,
        # Sent only when an organizer presses Email status link, so switching
        # it off would leave the button doing nothing.
        EmailTemplateType.EVENT_REQUEST_STATUS_LINK,
        # The form link and the old-address notice: the first is the only way
        # the applicant reaches the form, the second the only warning of an
        # address taken over through a forwarded link.
        EmailTemplateType.APPLICATION_FOLLOW_UP_FORM,
        EmailTemplateType.APPLICATION_CONTACT_CHANGED,
    }
)


# Emails that carry a link built for one record at send time — an applicant's
# or a requester's private status page. Their saved text must keep that link
# (status_link_template_problems).
STATUS_LINK_TYPES: frozenset = frozenset(
    {
        EmailTemplateType.APPLICATION_STATUS_LINK,
        EmailTemplateType.EVENT_REQUEST_STATUS_LINK,
    }
)

# Emails whose content is built by the sender that owns them. Scheduled by
# hand there is nothing to build it from, so the email would go out with an
# empty link or an empty list; the scheduler refuses them.
#
# SEC (ADV3-1): the credential emails are here for a second reason. A request
# to schedule one carries its own variable values, so a settings officer could
# send a genuine password-reset or ballot email whose link was theirs, while
# editing those templates needs full control and a fresh step-up.
NEVER_SCHEDULED_TYPES: frozenset = (
    ALWAYS_SENT_TYPES
    | STATUS_LINK_TYPES
    | {
        # The daily digest's member list is built by its own scheduled task.
        EmailTemplateType.MEDICAL_CLEARANCE_DIGEST,
        # The member, item and link come from the request being announced.
        EmailTemplateType.INVENTORY_REQUEST_SUBMITTED,
    }
)


_STATUS_URL_VARIABLE = re.compile(r"\{\{\s*status_url\s*\}\}")


class TemplateFieldsRefusedError(ValueError):
    """A template save refused field by field.

    ``fields`` maps each refused request field to what to tell the editor,
    so the endpoint can answer the 422 the editor places on those fields and
    resends the save without — the rest of the edit still saves.
    """

    def __init__(self, fields: dict[str, str]):
        super().__init__(" ".join(fields.values()))
        self.fields = fields


_DIGEST_LIST_VARIABLE = re.compile(r"\{\{\s*members_(?:html|text)\s*\}\}")


def digest_subject_problems(subject: Optional[str]) -> dict[str, str]:
    """Why a medical clearance digest subject cannot be saved, by field.

    The member list names members who are not medically cleared. The subject
    is written to the application log on every send, outside the medical
    screening permission, so the list belongs in the message only.
    """
    if subject and _DIGEST_LIST_VARIABLE.search(subject):
        return {
            "subject": (
                "Keep the member list out of the subject; put it in the message."
            )
        }
    return {}


def status_link_template_problems(
    subject: Optional[str], html_body: Optional[str], text_body: Optional[str]
) -> dict[str, str]:
    """Why a status-link template cannot be saved as given, by field.

    The email exists to deliver one record's private link, so the link must
    be in the message a recipient reads — the HTML body, and the plain-text
    body when there is one — and not in the subject, which the sent-email
    history shows to readers who should not hold it. Checked when the
    template is saved, so a department learns at the editor rather than when
    an organizer's send is refused.
    """
    problems: dict[str, str] = {}
    if subject and _STATUS_URL_VARIABLE.search(subject):
        problems["subject"] = (
            "Keep {{status_url}} out of the subject; put it in the message."
        )
    if not html_body or not _STATUS_URL_VARIABLE.search(html_body):
        problems["html_body"] = "The message must include the link, {{status_url}}."
    if text_body and not _STATUS_URL_VARIABLE.search(text_body):
        problems["text_body"] = (
            "The plain-text message must include the link, {{status_url}}."
        )
    return problems


def is_never_scheduled(template_type: Any) -> bool:
    try:
        return EmailTemplateType(getattr(template_type, "value", template_type)) in (
            NEVER_SCHEDULED_TYPES
        )
    except ValueError:
        return False


def is_always_sent(template_type: Any) -> bool:
    try:
        return EmailTemplateType(getattr(template_type, "value", template_type)) in (
            ALWAYS_SENT_TYPES
        )
    except ValueError:
        return False


# Templates that name a member's medical screening, or (the clearance digest)
# which members are not medically cleared. A department's default CC would
# hand that to whoever holds the post it names, so these are mailed to the
# addressee alone, and the editor refuses copies on them rather than storing
# addresses nothing would read (pitfall #19).
RECIPIENT_ONLY_TYPES: frozenset = frozenset(
    {
        EmailTemplateType.SCREENING_SCHEDULED,
        EmailTemplateType.SCREENING_APPOINTMENT_REMINDER,
        EmailTemplateType.SCREENING_APPOINTMENT_DAY_OF,
        EmailTemplateType.SCREENING_EXPIRY_REMINDER,
        EmailTemplateType.MEDICAL_CLEARANCE_DIGEST,
    }
)


def is_medical_template(template_type: Any) -> bool:
    """Whether ``template_type`` names a member's medical screening.

    The same set as ``RECIPIENT_ONLY_TYPES``. Editing one needs
    ``medical_screening.view``, and its HTML may link only where the
    credential templates may (owner decision, 2026-12-15).
    """
    try:
        resolved = EmailTemplateType(getattr(template_type, "value", template_type))
    except ValueError:
        return False
    return resolved in RECIPIENT_ONLY_TYPES


def is_never_copied(template_type: Any) -> bool:
    """Whether the editor should offer no CC/BCC for ``template_type``.

    True for the credential templates and the medical ones. Not the same
    question as ``template_copies_apply``: the attendance-waiver types refuse
    the send layer's copies but mail their own, so their CC fields are live.
    """
    try:
        resolved = EmailTemplateType(getattr(template_type, "value", template_type))
    except ValueError:
        return False
    return resolved in ALWAYS_SENT_TYPES or resolved in RECIPIENT_ONLY_TYPES


# Templates a department's default CC, BCC and CC positions never reach
# (defect D1, owner decision 2026-11-10). Three reasons, all about what a copy
# would hand to somebody else:
#
# * The credential-carrying templates (``ALWAYS_SENT_TYPES``): the welcome
#   email's temporary password, a password reset or IT reset link, a ballot
#   link (a copy is a second vote), and an applicant's private status and
#   follow-up links. There is no MFA or sign-in-code template; those go out
#   from ``security_notifications`` under types no template row carries.
# * The attendance-waiver templates, which send their copies themselves: an
#   approver's email carries Approve and Deny buttons and a copy must not, so
#   ``AttendanceWaiverEmails`` mails each copy separately, without them.
# * The medical templates (``RECIPIENT_ONLY_TYPES``), which name a member's
#   screening.
#
# ``CUSTOM`` is not here because it is excluded more fundamentally: many
# custom templates share the type, so "the template" is not one row.
NO_TEMPLATE_COPY_TYPES: frozenset = (
    ALWAYS_SENT_TYPES
    | RECIPIENT_ONLY_TYPES
    | frozenset(
        {
            EmailTemplateType.SESSION_WAIVER_REQUESTED,
            EmailTemplateType.SESSION_WAIVER_DECIDED,
            EmailTemplateType.SESSION_WAIVER_WITHDRAWN,
            EmailTemplateType.MEETING_WAIVER_REQUESTED,
            EmailTemplateType.MEETING_WAIVER_DECIDED,
            EmailTemplateType.MEETING_WAIVER_WITHDRAWN,
        }
    )
)


def _unique_addresses(addresses: List[str]) -> List[str]:
    """``addresses`` trimmed, blanks dropped, first spelling of each kept."""
    seen: set = set()
    out: List[str] = []
    for address in addresses:
        cleaned = str(address or "").strip()
        if cleaned and cleaned.casefold() not in seen:
            seen.add(cleaned.casefold())
            out.append(cleaned)
    return out


def template_copies_apply(template_type: Any) -> bool:
    """Whether a send of ``template_type`` takes its template's default copies.

    Only a type that names exactly one stored template does: not ``CUSTOM``,
    not a sender's own label (``"department_message"``), and nothing in
    ``NO_TEMPLATE_COPY_TYPES``.
    """
    try:
        resolved = EmailTemplateType(getattr(template_type, "value", template_type))
    except ValueError:
        return False
    return resolved != EmailTemplateType.CUSTOM and (
        resolved not in NO_TEMPLATE_COPY_TYPES
    )


# Attributes whose value a mail client fetches or follows. A credential
# template that loads or links anything outside the department's own app is
# how a rewritten body carries a temporary password or a reset token off-site:
# `<img src="https://elsewhere/?p={{temp_password}}">` reports it the moment the
# email is opened, from the department's own sender.
_URL_ATTRIBUTES = frozenset(
    {
        "href",
        "src",
        "srcset",
        "background",
        "action",
        "formaction",
        "poster",
        "data",
        "xlink:href",
        "cite",
        "longdesc",
        "lowsrc",
        "dynsrc",
        "ping",
    }
)
_LONE_PLACEHOLDER = re.compile(r"^\s*\{\{\s*\w+\s*\}\}\s*$")
_CSS_URL = re.compile(r"url\s*\(\s*['\"]?([^'\")]*)", re.IGNORECASE)
_CSS_IMPORT = re.compile(r"@import", re.IGNORECASE)
# Any absolute or protocol-relative URL anywhere in CSS, not only inside
# url(): image-set() and some @font-face forms take a bare quoted string.
_CSS_ABSOLUTE_URL = re.compile(r"(?:[a-z][a-z0-9+.-]*:)?//[^\s'\")]+", re.IGNORECASE)


def _own_hosts() -> frozenset:
    host = urlsplit(app_settings.FRONTEND_URL or "").hostname
    return frozenset({host.lower()}) if host else frozenset()


def _link_is_allowed(value: str, own_hosts: frozenset) -> bool:
    value = value.strip()
    if not value or value.startswith("#") or _LONE_PLACEHOLDER.match(value):
        return True
    # A placeholder spliced into any larger URL is the exfiltration shape,
    # whichever host it points at: only a placeholder standing alone (the
    # shipped defaults' `href="{{reset_url}}"`) is a link the system built.
    if "{{" in value:
        return False
    lowered = value.lower()
    if lowered.startswith(("mailto:", "tel:")):
        return True
    parts = urlsplit(value)
    if parts.scheme in ("http", "https") and parts.hostname:
        return parts.hostname.lower() in own_hosts
    return False


# Raw (unescaped) variables that may sit inside a tag: a colour hex or a class
# name, which carry no quote or angle bracket. Every other raw variable is
# markup with quotes in it, and inside a tag it would close the attribute it
# sits in once rendered, turning text the editor wrote after it into live
# markup that no check of the saved template saw.
_RAW_VARIABLES_SAFE_IN_A_TAG = frozenset(
    {"header_accent", "chip_tint", "content_class"}
)
_PLACEHOLDER_NAME = re.compile(r"\{\{\s*(\w+)\s*\}\}")


def _raw_markup_variables(text: str) -> List[str]:
    return [
        name
        for name in _PLACEHOLDER_NAME.findall(text)
        if name in EmailTemplateService._RAW_HTML_VARIABLES
        and name not in _RAW_VARIABLES_SAFE_IN_A_TAG
    ]


class _LinkCollector(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.links: List[str] = []
        self.css: List[str] = []
        self.raw_in_tag: List[str] = []
        self._in_style = False

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]):
        self._in_style = tag == "style"
        for name, value in attrs:
            self.raw_in_tag.extend(_raw_markup_variables(name))
            if value is None:
                continue
            self.raw_in_tag.extend(_raw_markup_variables(value))
            if name in _URL_ATTRIBUTES:
                if name == "srcset":
                    # "url 2x, url 3x": every candidate's URL is a fetch.
                    self.links.extend(
                        entry.split()[0] for entry in value.split(",") if entry.split()
                    )
                elif name == "ping":
                    # A space-separated list of URLs, each pinged on click.
                    self.links.extend(value.split())
                else:
                    self.links.append(value)
            elif name == "style":
                self.css.append(value)

    def handle_endtag(self, tag: str) -> None:
        if tag == "style":
            self._in_style = False

    def handle_comment(self, data: str) -> None:
        # Outlook renders the body of an `<!--[if mso]>...<![endif]-->`
        # conditional comment as markup, so it is held to the same policy.
        # The shipped templates' own conditionals are bare table wrappers and
        # carry no link.
        nested = _LinkCollector()
        nested.feed(data)
        nested.close()
        self.links.extend(nested.links)
        self.css.extend(nested.css)
        self.raw_in_tag.extend(nested.raw_in_tag)

    def handle_data(self, data: str) -> None:
        if self._in_style:
            self.css.append(data)


def protected_template_link_problems(html_body: Optional[str]) -> List[str]:
    """Links and fetches in a credential or medical template's HTML that are
    refused.

    Applies to ``ALWAYS_SENT_TYPES``, which carry a temporary password, a
    reset or ballot token, or an applicant's private link, and to the medical
    templates (``is_medical_template``), which name members' screening. Allowed: a lone
    placeholder (``{{reset_url}}``), a link to the app's own host
    (``FRONTEND_URL``), ``mailto:``/``tel:`` and in-page anchors. Everything
    else — a remote image, a stylesheet, a link to another site, a placeholder
    inside a larger URL, a markup-carrying raw variable inside a tag — is
    returned so the save can be refused with the reason, rather than silently
    stripped and saved as something the editor did not write.
    """
    if not html_body:
        return []
    collector = _LinkCollector()
    collector.feed(html_body)
    collector.close()
    own_hosts = _own_hosts()
    problems = [
        link for link in collector.links if not _link_is_allowed(link, own_hosts)
    ]
    for css in collector.css:
        # A CSS escape spells a word without its letters (`u\72l(` is
        # `url(`), which no pattern match can follow; the shipped templates
        # use none, so a credential template may not either.
        if "\\" in css:
            problems.append("CSS escape (\\)")
        if _CSS_IMPORT.search(css):
            problems.append("@import")
        problems.extend(
            url
            for url in _CSS_ABSOLUTE_URL.findall(css)
            if not _link_is_allowed(url, own_hosts)
        )
        problems.extend(
            url for url in _CSS_URL.findall(css) if not _link_is_allowed(url, own_hosts)
        )
    problems.extend(
        f"{{{{{name}}}}} inside a tag" for name in sorted(set(collector.raw_in_tag))
    )
    return problems


class EmailTemplateService:
    """Service for managing and rendering email templates"""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_template(
        self,
        organization_id: str,
        template_type: EmailTemplateType,
        active_only: bool = True,
    ) -> Optional[EmailTemplate]:
        """Get a specific template by type for an organization"""
        conditions = [
            EmailTemplate.organization_id == organization_id,
            EmailTemplate.template_type == template_type,
        ]
        if active_only:
            conditions.append(EmailTemplate.is_active == True)  # noqa: E712

        result = await self.db.execute(
            select(EmailTemplate)
            .where(and_(*conditions))
            .options(selectinload(EmailTemplate.attachments))
            .limit(1)
        )
        email_template: Optional[EmailTemplate] = result.scalar_one_or_none()
        return email_template

    async def template_copy_recipients(
        self, organization_id: str, template_type: Any
    ) -> Tuple[List[str], List[str]]:
        """The CC and BCC addresses a send of ``template_type`` copies.

        The stored template's ``default_cc``, then the email of every current
        member holding one of its ``default_cc_position_ids`` (resolved now,
        so a CC follows whoever holds the post), and its ``default_bcc``.
        Both lists are de-duplicated, ignoring case, in that order. Empty for
        a type ``template_copies_apply`` rules out, and for a department with
        no stored row: the code defaults copy nobody.
        """
        if not organization_id or not template_copies_apply(template_type):
            return [], []
        return await self.stored_copy_recipients(
            str(organization_id),
            EmailTemplateType(getattr(template_type, "value", template_type)),
        )

    async def stored_copy_recipients(
        self, organization_id: str, template_type: EmailTemplateType
    ) -> Tuple[List[str], List[str]]:
        """The stored template's CC and BCC, whatever ``template_type`` is.

        ``template_copy_recipients`` is the send layer's rule; this is for a
        sender that mails copies itself (``AttendanceWaiverEmails``), whose
        types that rule excludes so a copy is never a CC on the original.
        """
        template = await self.get_template(str(organization_id), template_type)
        if template is None:
            return [], []
        cc = list(template.default_cc or [])
        position_ids = [str(p) for p in (template.default_cc_position_ids or []) if p]
        if position_ids:
            cc.extend(
                await self.position_holder_emails(str(organization_id), position_ids)
            )
        return _unique_addresses(cc), _unique_addresses(template.default_bcc or [])

    async def position_holder_emails(
        self, organization_id: str, position_ids: List[str]
    ) -> List[str]:
        """Emails of current members holding any of ``position_ids``.

        Both the positions and the members are confined to the organization,
        so a stored id from elsewhere copies nobody (pitfall #14).
        """
        from app.models.user import (
            ACTIVE_ACCOUNT_STATUSES,
            Position,
            User,
        )
        from app.utils.held_positions import member_holds_position

        rows = await self.db.execute(
            select(User.email)
            .join(Position, member_holds_position())
            .where(
                Position.id.in_(position_ids),
                Position.organization_id == str(organization_id),
                User.organization_id == str(organization_id),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
            .order_by(User.last_name, User.first_name)
        )
        return [email for (email,) in rows.all() if email]

    async def is_switched_off(
        self, organization_id: str, template_type: EmailTemplateType
    ) -> bool:
        """Whether the department switched this email off, so it is not sent.

        Only a stored row can be off: a department that never opened the
        Email Templates screen has none, and its emails go out on the code
        defaults as they always did. Custom templates are chosen by id, not
        by type, so the type-wide answer does not apply to them.
        """
        if template_type == EmailTemplateType.CUSTOM or is_always_sent(template_type):
            return False
        result = await self.db.execute(
            select(EmailTemplate.is_active).where(
                EmailTemplate.organization_id == str(organization_id),
                EmailTemplate.template_type == template_type,
            )
        )
        states = list(result.scalars().all())
        return bool(states) and not any(states)

    async def list_templates(self, organization_id: str) -> List[EmailTemplate]:
        """List all templates for an organization.

        Also refreshes the ``available_variables`` column on each template
        so the API always returns the current code-defined variable list.
        """
        result = await self.db.execute(
            select(EmailTemplate)
            .where(EmailTemplate.organization_id == str(organization_id))
            .options(selectinload(EmailTemplate.attachments))
            .order_by(EmailTemplate.template_type, EmailTemplate.name)
        )
        templates = list(result.scalars().all())

        # Sync available_variables with current code definitions
        dirty_templates: list[EmailTemplate] = []
        for tmpl in templates:
            canonical = get_variables_for_type(tmpl.template_type)
            if tmpl.available_variables != canonical:
                tmpl.available_variables = canonical
                dirty_templates.append(tmpl)
        if dirty_templates:
            await self.db.flush()
            # Refresh dirty objects so updated_at (onupdate=func.now()) is
            # eagerly loaded — prevents MissingGreenlet during serialization.
            for tmpl in dirty_templates:
                await self.db.refresh(tmpl, ["updated_at"])

        return templates

    @classmethod
    def _colourway_defaults(cls, template_type: Any) -> Dict[str, Any]:
        """The accent and chip a type ships with, or an empty mapping.

        Empty for CUSTOM — the blank slate an admin creates by hand. Its body
        is whatever they wrote, so there is no colourway to assume and
        assuming one would paint a rule across markup that never asked for
        it.
        """
        defn = next(
            (d for d in cls._DEFAULT_TEMPLATE_DEFS if d["type"] == template_type),
            None,
        )
        if not defn:
            return {}
        return {
            "accent": defn.get("accent"),
            "chip": defn.get("chip", ""),
            "layout": defn.get("layout", DEFAULT_LAYOUT),
        }

    def default_for(self, template_type: Any) -> Optional[Dict[str, Any]]:
        """The registered default definition for a type, or ``None``.

        One lookup, so ``reset_to_default`` and the customised check cannot
        disagree about what "the default" is — which they would eventually,
        because the answer to "has this been edited?" is only meaningful if
        it is measured against the same constant Reset would restore.
        """
        return next(
            (d for d in self._DEFAULT_TEMPLATE_DEFS if d["type"] == template_type),
            None,
        )

    @classmethod
    def _default_definition(cls, template_type: EmailTemplateType) -> Dict[str, Any]:
        """The registered default for a type a sender renders; raises if none.

        A sender asking for a type with no default is a wiring mistake, and an
        empty body sent in its place would hide it.
        """
        defn = next(
            (d for d in cls._DEFAULT_TEMPLATE_DEFS if d["type"] == template_type),
            None,
        )
        if defn is None:
            raise ValueError(f"no default template for {template_type!r}")
        return defn

    def is_customized(self, template: EmailTemplate) -> bool:
        """Has a department changed anything Reset would put back?

        Compares the fields ``reset_to_default`` restores, not just the body:
        a notice whose subject line was reworded is edited, and telling an
        admin otherwise sends them looking for the change somewhere else.

        A type with no registered default — ``CUSTOM``, the blank slate an
        admin creates by hand — is customised by definition: there is nothing
        it could be a copy of.

        The colourway columns are deliberately *not* part of this. Recolouring
        a notice leaves every word of it as shipped, and calling that "Edited"
        would send an admin looking through the body for a change that is not
        in there. Reset still restores the colour, because Reset means "what
        we ship" — the two questions are different.
        """
        defn = self.default_for(template.template_type)
        if not defn:
            return True
        return (
            template.subject != defn["subject"]
            or template.html_body != defn["html"]
            or (template.text_body or "") != (defn["text"] or "")
            or (template.footer_key or None) != defn.get("footer")
        )

    async def sent_counts(self, organization_id: str) -> Dict[str, int]:
        """How many messages this organization has sent per template type.

        One grouped query for the whole list rather than a count per row:
        the catalogue is past three dozen entries, so per-row would be three
        dozen round trips to render one sidebar.

        Keyed on ``template_type`` because that is what ``MessageHistory``
        records — it stores a snapshot of the send, not a foreign key to a
        template row that may since have been reset or deleted.
        """
        result = await self.db.execute(
            select(MessageHistory.template_type, func.count(MessageHistory.id))
            .where(
                MessageHistory.organization_id == str(organization_id),
                MessageHistory.template_type.is_not(None),
            )
            .group_by(MessageHistory.template_type)
        )
        # The query excludes NULL template types; the filter only narrows the type.
        return {row[0]: row[1] for row in result.all() if row[0] is not None}

    async def create_template(
        self,
        organization_id: str,
        template_type: EmailTemplateType,
        name: str,
        subject: str,
        html_body: str,
        text_body: Optional[str] = None,
        css_styles: Optional[str] = None,
        description: Optional[str] = None,
        allow_attachments: bool = False,
        created_by: Optional[str] = None,
        footer_key: Optional[str] = None,
        header_accent: Optional[str] = None,
        status_chip: Optional[str] = None,
        layout: Optional[str] = None,
    ) -> EmailTemplate:
        """Create a new email template"""
        template = EmailTemplate(
            id=str(uuid.uuid4()),
            organization_id=organization_id,
            template_type=template_type,
            name=name,
            footer_key=footer_key,
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            # Always NULL: every email renders with the built-in stylesheet
            # (see render()). The parameter stays so existing callers and API
            # clients that still send one are not refused; what they send is
            # not kept.
            css_styles=None,
            # The colourway the body was built with. Stored rather than left
            # NULL so the accent swatches have something to show as selected,
            # and so an admin recolouring one notice does not have to
            # discover what the other thirty-four are set to.
            header_accent=header_accent,
            status_chip=status_chip,
            layout=layout,
            description=description,
            allow_attachments=allow_attachments,
            available_variables=GLOBAL_VARIABLES
            + TEMPLATE_VARIABLES.get(template_type.value, []),
            created_by=created_by,
            updated_by=created_by,
        )
        self.db.add(template)
        await self.db.flush()
        # Refresh server-computed timestamps (server_default / onupdate)
        # to prevent MissingGreenlet when serializing in async mode.
        await self.db.refresh(template, attribute_names=["created_at", "updated_at"])
        logger.info(
            "Template created id={} type={} org={} by={}",
            template.id,
            template_type,
            organization_id,
            created_by,
        )
        return template

    async def update_template(
        self,
        template_id: str,
        organization_id: str,
        updated_by: Optional[str] = None,
        **fields,
    ) -> Optional[EmailTemplate]:
        """Update an existing email template"""
        result = await self.db.execute(
            select(EmailTemplate)
            .where(
                EmailTemplate.id == template_id,
                EmailTemplate.organization_id == organization_id,
            )
            .options(selectinload(EmailTemplate.attachments))
        )
        template: Optional[EmailTemplate] = result.scalar_one_or_none()
        if not template:
            return None
        if fields.get("is_active") is False and is_always_sent(template.template_type):
            raise ValueError(
                "This email cannot be switched off: its recipient has no "
                "other way to receive what it carries"
            )
        if template.template_type in RECIPIENT_ONLY_TYPES and any(
            fields.get(key)
            for key in ("default_cc", "default_bcc", "default_cc_position_ids")
        ):
            raise ValueError(
                "This email names a member's medical screening, so it is sent "
                "to the member alone and cannot be copied to anyone"
            )
        if template.template_type in STATUS_LINK_TYPES and (
            {"subject", "html_body", "text_body"} & set(fields)
        ):
            problems = status_link_template_problems(
                fields.get("subject", template.subject),
                fields.get("html_body", template.html_body),
                fields.get("text_body", template.text_body),
            )
            if problems:
                raise TemplateFieldsRefusedError(problems)
        # Field by field, and every field at once: the editor resends a refused
        # save once without the fields named, so the rest of the edit saves.
        medical_problems: dict[str, str] = {}
        if (
            template.template_type == EmailTemplateType.MEDICAL_CLEARANCE_DIGEST
            and "subject" in fields
        ):
            medical_problems.update(digest_subject_problems(fields["subject"]))
        if "html_body" in fields and is_medical_template(template.template_type):
            refused = protected_template_link_problems(fields["html_body"])
            if refused:
                medical_problems["html_body"] = (
                    "This email names members' medical screening, so it may only "
                    "link to this system's own address, a placeholder on its "
                    "own, mailto: or tel:. Remove: "
                    + ", ".join(sorted(set(refused))[:5])
                )
        if medical_problems:
            raise TemplateFieldsRefusedError(medical_problems)
        if "html_body" in fields and is_always_sent(template.template_type):
            refused = protected_template_link_problems(fields["html_body"])
            if refused:
                raise ValueError(
                    "This email carries a password, token or private link, so it "
                    "may only link to this system's own address, a placeholder "
                    "on its own, mailto: or tel:. Remove: "
                    + ", ".join(sorted(set(refused))[:5])
                )

        # An allowlist, not a skip list: `fields` arrives as **kwargs, so a
        # caller could otherwise name `id` or `organization_id` and move a
        # template between departments.
        allowed_fields = {
            "name",
            "subject",
            "html_body",
            "text_body",
            # css_styles is deliberately absent: a per-template stylesheet is
            # no longer honoured, so accepting one would store a setting
            # nothing reads (Pitfall #19).
            "description",
            "is_active",
            "allow_attachments",
            "default_cc",
            "default_bcc",
            "default_cc_position_ids",
            "footer_key",
            "header_accent",
            "status_chip",
            "layout",
        }
        if fields.get("default_cc_position_ids"):
            # A stored id from another department would copy nobody, but it
            # must not be stored either (pitfall #14c).
            from app.models.user import Position
            from app.utils.org_scoping import assert_all_in_org

            await assert_all_in_org(
                self.db,
                Position,
                fields["default_cc_position_ids"],
                str(organization_id),
                label="CC position",
            )
        # apply_updates, not `if value is not None`. That guard collapses
        # "the caller did not mention this field" and "the caller sent an
        # explicit null to clear it" into one case, so emptying the CC box
        # was acknowledged with a 200 while the old address kept receiving
        # every copy. The endpoint pairs this with exclude_unset, so a key
        # that reaches here at all is one the client actually sent.
        writes = {k: v for k, v in fields.items() if k in allowed_fields}
        apply_updates(template, writes)

        # An update naming no field writes nothing, so it must not take the
        # last edit from the member whose wording is still there.
        if writes:
            template.updated_by = updated_by
        await self.db.flush()
        # Refresh server-computed updated_at to avoid MissingGreenlet on
        # async lazy-load when Pydantic serializes the response.
        await self.db.refresh(template, attribute_names=["updated_at"])
        logger.info(
            "Template updated id={} fields=[{}] org={} by={}",
            template_id,
            ",".join(
                sorted(
                    k
                    for k, v in fields.items()
                    if v is not None and k in allowed_fields
                )
            ),
            organization_id,
            updated_by,
        )
        return template

    async def reset_to_default(
        self,
        template_id: str,
        organization_id: str,
        updated_by: Optional[str] = None,
    ) -> Optional[EmailTemplate]:
        """Reset a template to its built-in default content.

        Looks up the template's type in ``_DEFAULT_TEMPLATE_DEFS`` and
        restores the subject, HTML body, text body, and CSS to the
        system defaults.  Returns ``None`` if the template is not found
        or its type has no registered default.
        """
        result = await self.db.execute(
            select(EmailTemplate)
            .where(
                EmailTemplate.id == template_id,
                EmailTemplate.organization_id == organization_id,
            )
            .options(selectinload(EmailTemplate.attachments))
        )
        template: Optional[EmailTemplate] = result.scalar_one_or_none()
        if not template:
            return None

        ttype = template.template_type
        defn = next(
            (d for d in self._DEFAULT_TEMPLATE_DEFS if d["type"] == ttype),
            None,
        )
        if not defn:
            return None

        template.subject = defn["subject"]
        template.html_body = defn["html"]
        template.text_body = defn["text"]
        # See create_template: NULL means "track the built-in stylesheet".
        template.css_styles = None
        # The footer choice is part of the default, not a separate preference:
        # the shipped body for a public notice assumes the public footer.
        template.footer_key = defn.get("footer")
        # Same for the colourway. Reset means "what we ship", and a body
        # restored to the default with the admin's old accent still on the
        # row would render the shipped markup in a colour the shipped design
        # never used.
        template.header_accent = defn.get("accent")
        template.status_chip = defn.get("chip")
        template.layout = defn.get("layout")
        template.updated_by = updated_by
        await self.db.flush()
        await self.db.refresh(template, attribute_names=["updated_at"])

        logger.info(
            "Template reset to default id={} type={} org={} by={}",
            template_id,
            ttype,
            organization_id,
            updated_by,
        )
        return template

    async def list_backups(
        self, template_id: str, organization_id: str
    ) -> Optional[List[Dict[str, Any]]]:
        """The saved earlier versions of one template, newest first.

        ``None`` when the template is not this organization's (or does not
        exist), so the endpoint answers 404 rather than an empty list that
        would confirm the id belongs to someone.

        Each entry carries the backup as saved and the draft Restore loads
        into the editor: the backed-up subject and plain text, and the
        backed-up title and message placed inside the template type's
        current default body. The old header, colours and stylesheet are not
        carried over; they are the design every email has left.
        """
        result = await self.db.execute(
            select(EmailTemplate).where(
                EmailTemplate.id == str(template_id),
                EmailTemplate.organization_id == str(organization_id),
            )
        )
        template = result.scalar_one_or_none()
        if template is None:
            return None

        backups = await self.db.execute(
            select(EmailTemplateBackup)
            .where(
                EmailTemplateBackup.template_id == template.id,
                EmailTemplateBackup.organization_id == str(organization_id),
            )
            .order_by(EmailTemplateBackup.created_at.desc())
        )
        defn = self.default_for(template.template_type)
        entries = []
        for backup in backups.scalars().all():
            title, message = title_and_message(backup.html_body or "")
            shell = defn["html"] if defn is not None else template.html_body
            try:
                restored_html = with_message(shell, title, message)
            except ValueError:
                # A custom template written by hand has no shell to put the
                # message back into; its message is the whole body.
                restored_html = message
            entries.append(
                {
                    "id": backup.id,
                    "template_id": backup.template_id,
                    "reason": backup.reason,
                    "created_at": backup.created_at,
                    "subject": backup.subject,
                    "html_body": backup.html_body,
                    "text_body": backup.text_body,
                    "restored_subject": backup.subject or template.subject,
                    "restored_html_body": restored_html,
                    "restored_text_body": backup.text_body,
                }
            )
        return entries

    async def delete_template(self, template_id: str, organization_id: str) -> bool:
        """Delete an email template"""
        result = await self.db.execute(
            select(EmailTemplate).where(
                EmailTemplate.id == template_id,
                EmailTemplate.organization_id == organization_id,
            )
        )
        template = result.scalar_one_or_none()
        if not template:
            return False

        logger.info(
            "Template deleted id={} type={} org={}",
            template_id,
            template.template_type,
            organization_id,
        )
        await self.db.delete(template)
        await self.db.flush()
        return True

    def render(
        self,
        template: EmailTemplate,
        context: Dict[str, Any],
        organization: Optional[Any] = None,
        appendix_html: Optional[str] = None,
        appendix_text: Optional[str] = None,
    ) -> Tuple[str, str, Optional[str]]:
        """
        Render a template with the given context variables.

        Returns (subject, html_body, text_body) with variables replaced.
        Variables use {{variable_name}} syntax.
        CSS styles are injected into the HTML wrapper.

        If ``organization`` is provided, ``organization_name``,
        ``organization_logo``, ``organization_logo_img``,
        ``organization_mailing_address``, ``organization_physical_address``,
        ``organization_phone``, and ``organization_email`` are auto-injected
        into the context (without overwriting values already supplied by the
        caller).

        ``appendix_html`` / ``appendix_text`` are caller-built content placed
        after the template's own body and ahead of its footer — inside the
        card when the body is the shell. The HTML must already be escaped.
        It is substituted as a variable value rather than spliced into the
        template source, so ``{{...}}`` typed inside it is never expanded.
        """
        ctx = self.build_context(
            context,
            organization,
            footer_key=getattr(template, "footer_key", None),
            template=template,
        )
        raw_html = template.html_body or ""
        raw_text = template.text_body
        if appendix_html:
            ctx[_APPENDIX_HTML_VAR] = appendix_html
            raw_html = _insert_appendix_token(
                raw_html, _APPENDIX_HTML_VAR, _FOOTER_HTML_TOKEN, _CARD_TAIL
            )
        # A template with no text body is sent HTML-only; an appendix alone
        # would make a text alternative missing the template's own message.
        if appendix_text and raw_text:
            ctx[_APPENDIX_TEXT_VAR] = appendix_text
            raw_text = _insert_appendix_token(
                raw_text, _APPENDIX_TEXT_VAR, _FOOTER_TEXT_TOKEN, None
            )

        # The subject becomes the SMTP Subject: header and the text body the
        # text/plain alternative — neither is markup, so neither is escaped.
        # Only html_body is.
        subject = self._replace_variables(template.subject, ctx, escape_html=False)
        html_body = self._replace_variables(raw_html, ctx)
        # A footer names its department, so with no organization to resolve
        # it against there is nothing honest to append.
        append_footer = organization is not None
        if append_footer and not _FOOTER_HTML_TOKEN.search(template.html_body or ""):
            html_body = _append_footer_html(html_body, str(ctx.get("footer_html", "")))
        text_body = None
        if raw_text:
            text_body = self._replace_variables(raw_text, ctx, escape_html=False)
            footer_text = str(ctx.get("footer_text", "")).strip()
            if (
                append_footer
                and footer_text
                and not _FOOTER_TEXT_TOKEN.search(raw_text)
            ):
                text_body = text_body.rstrip() + "\n\n" + footer_text

        # Always the built-in stylesheet. A template's own css_styles is not
        # consulted: every email is in the one house design, and the stored
        # bodies are written against its classes.
        full_html = build_email_document(subject, html_body, DEFAULT_CSS)

        return subject, full_html, text_body

    @classmethod
    def build_context(
        cls,
        context: Dict[str, Any],
        organization: Optional[Any] = None,
        footer_key: Optional[str] = None,
        template: Optional[Any] = None,
    ) -> Dict[str, Any]:
        """Add the variables every template may use to a caller's context.

        Split out of :meth:`render` because the code-default fallback in
        ``EmailService._render_with_fallback`` needs exactly the same set. It
        did not have it, so a department that had never opened the Email
        Templates screen — and therefore had no template rows, because that
        screen is what creates them — received footers reading a literal
        ``{{organization_phone}} | {{organization_email}}``.

        Caller-supplied values always win; every key here is a ``setdefault``.
        """
        ctx = dict(context)
        # The shift templates take their wording from these. A render that
        # supplies none of them is about a duty shift, so it reads as one
        # rather than printing a literal "{{shift_noun}}".
        for _name, _value in DUTY.template_context().items():
            ctx.setdefault(_name, _value)
        if organization:
            for column, variable in ORGANIZATION_FIELD_VARIABLES.items():
                value = getattr(organization, column, None)
                ctx.setdefault(variable, "" if value is None else str(value))

            # The department nominated one of its three identifiers as the one
            # it goes by; a footer reading "FDID 12345" has to name the right
            # scheme, so the label travels with the value.
            identifier_type = getattr(organization, "identifier_type", None)
            identifier_key = getattr(identifier_type, "value", identifier_type) or ""
            ctx.setdefault(
                "organization_identifier",
                str(getattr(organization, str(identifier_key), None) or ""),
            )
            ctx.setdefault(
                "organization_identifier_label",
                _IDENTIFIER_LABELS.get(str(identifier_key), ""),
            )

            org_type = getattr(organization, "organization_type", None)
            org_type_key = getattr(org_type, "value", org_type) or ""
            ctx.setdefault(
                "organization_type_label",
                _ORGANIZATION_TYPE_LABELS.get(str(org_type_key), ""),
            )

            # Build formatted mailing address
            ctx.setdefault(
                "organization_mailing_address",
                cls._format_address(
                    getattr(organization, "mailing_address_line1", None),
                    getattr(organization, "mailing_address_line2", None),
                    getattr(organization, "mailing_city", None),
                    getattr(organization, "mailing_state", None),
                    getattr(organization, "mailing_zip", None),
                    getattr(organization, "mailing_country", None),
                ),
            )
            # Build formatted physical address (falls back to mailing if same)
            if getattr(organization, "physical_address_same", True):
                ctx.setdefault(
                    "organization_physical_address",
                    ctx.get("organization_mailing_address", ""),
                )
            else:
                ctx.setdefault(
                    "organization_physical_address",
                    cls._format_address(
                        getattr(organization, "physical_address_line1", None),
                        getattr(organization, "physical_address_line2", None),
                        getattr(organization, "physical_city", None),
                        getattr(organization, "physical_state", None),
                        getattr(organization, "physical_zip", None),
                        getattr(organization, "physical_country", None),
                    ),
                )
            # Office signature variables ({{president_name}}, {{chief_title}},
            # ...). These come from the flat directory that OfficerService
            # keeps on the organization row precisely so this synchronous
            # render path needs no extra query — every send site already
            # passes the organization. Unknown keys are filtered out so a
            # hand-edited settings blob cannot inject arbitrary variables.
            org_settings = getattr(organization, "settings", None) or {}
            if isinstance(org_settings, dict):
                directory = org_settings.get(ORG_SETTINGS_OFFICER_KEY) or {}
                if isinstance(directory, dict):
                    for var_name, var_value in directory.items():
                        if var_name in OFFICE_VARIABLE_NAMES:
                            ctx.setdefault(var_name, var_value or "")

        # login_url: always available regardless of organization
        frontend_url = getattr(app_settings, "FRONTEND_URL", "") or ""
        ctx.setdefault("login_url", f"{frontend_url}/login" if frontend_url else "")

        # Build a ready-to-use <img> tag so templates can just insert it.
        # An uploaded logo is a base64 data URI, which would embed the whole
        # image and push the message past Gmail's 102 KB clipping threshold;
        # email_logo_src swaps it for the address this deployment serves it
        # from, or empties it when there is no public address to use.
        logo_val = email_logo_src(ctx.get("organization_logo", ""))
        if logo_val:
            import html as _h

            org_name = ctx.get("organization_name", "Organization")
            # No class on the <img>: it sits inside <div class="logo">, and the
            # inliner would otherwise copy that div's centring and padding onto
            # the image as well.
            ctx.setdefault(
                "organization_logo_img",
                f'<img src="{_h.escape(str(logo_val))}" alt="{_h.escape(str(org_name))}" style="max-height:72px;max-width:200px;" />',
            )
        else:
            ctx.setdefault("organization_logo_img", "")

        # The 1b header lockup takes the whole cell, not the bare <img>: with
        # no logo the cell has to disappear, and a template cannot express
        # that — {{name}} substitution has no conditionals, so a <td> written
        # into the shell around an empty variable mails as an empty bordered
        # box. Both variables stay populated: a department that customised its
        # body before 1b is still using {{organization_logo_img}}.
        ctx.setdefault(
            "organization_logo_cell",
            build_logo_cell(str(logo_val or ""), str(ctx.get("organization_name", ""))),
        )
        # The current shell's centred masthead logo. The cell above stays for
        # bodies written against the previous shell, which carry
        # {{organization_logo_cell}} in their stored markup.
        ctx.setdefault(
            "organization_logo_block",
            build_logo_block(
                str(logo_val or ""), str(ctx.get("organization_name", ""))
            ),
        )

        # The colourway, for the {{header_accent}} / {{chip_tint}} /
        # {{status_chip}} tokens build_shell leaves in a body. Taken from the
        # template's own columns, falling back to the colourway its type
        # ships with, so a row written before those columns existed still
        # renders — and one an admin has recoloured renders their choice.
        #
        # A body with literal hexes has no tokens to fill and is unaffected
        # either way, which is what makes this safe to apply unconditionally.
        colourway: Dict[str, Any] = {}
        if template is not None:
            defaults = cls._colourway_defaults(getattr(template, "template_type", None))
            accent = getattr(template, "header_accent", None) or defaults.get("accent")
            chip = getattr(template, "status_chip", None)
            if chip is None:
                chip = defaults.get("chip", "")
            layout = getattr(template, "layout", None) or defaults.get(
                "layout", DEFAULT_LAYOUT
            )
            if accent:
                colourway = colourway_context(accent, chip, layout)
        for key, value in colourway.items():
            ctx.setdefault(key, value)

        # Last, because the footer's own text is resolved against everything
        # above it. Rendering is a single substitution pass, so a
        # {{organization_name}} left inside an already-substituted
        # {{footer_html}} would mail as those literal braces.
        footer = _footers.resolve(organization, footer_key)
        ctx.setdefault("footer_html", _footers.render_html(footer, ctx))
        ctx.setdefault("footer_text", _footers.render_text(footer, ctx))

        return ctx

    @classmethod
    def render_static(
        cls,
        template: EmailTemplate,
        context: Dict[str, Any],
        organization: Optional[Any] = None,
        appendix_html: Optional[str] = None,
        appendix_text: Optional[str] = None,
    ) -> Tuple[str, str, Optional[str]]:
        """Render a template without requiring a DB session.

        Identical to :meth:`render` but usable without instantiating the
        service (no ``db`` parameter needed).  Useful when the template
        has already been loaded and only rendering is required.
        """
        # Create a lightweight instance — render() does not use self.db
        instance = cls.__new__(cls)
        return instance.render(
            template,
            context,
            organization=organization,
            appendix_html=appendix_html,
            appendix_text=appendix_text,
        )

    @classmethod
    def render_default(
        cls,
        template_type: EmailTemplateType,
        context: Dict[str, Any],
        organization: Optional[Any] = None,
        appendix_html: Optional[str] = None,
        appendix_text: Optional[str] = None,
    ) -> Tuple[str, str, Optional[str]]:
        """Render a type's shipped default, for a department with no stored row.

        Goes through :meth:`render` on an unsaved row built from the default
        definition, so the fallback fills exactly what a stored template's
        render fills — the colourway, the logo, the footer, and the same
        escaping. Senders used to substitute the context into the default
        body with their own ``re.sub`` loops, which filled only the caller's
        variables: every token the shell leaves for the renderer (the tab's
        ``{{status_chip}}``, ``{{header_accent}}``, ``{{footer_html}}``) was
        mailed literally, to exactly the departments that had never opened
        the Email Templates screen.
        """
        defn = next(
            (d for d in cls._DEFAULT_TEMPLATE_DEFS if d["type"] == template_type),
            None,
        )
        if defn is None:
            raise ValueError(f"no default template for {template_type!r}")
        template = EmailTemplate(
            template_type=defn["type"],
            subject=defn["subject"],
            html_body=defn["html"],
            text_body=defn["text"],
            css_styles=None,
            footer_key=defn.get("footer"),
        )
        return cls.render_static(
            template,
            context,
            organization=organization,
            appendix_html=appendix_html,
            appendix_text=appendix_text,
        )

    async def render_stored_or_default(
        self,
        organization: Any,
        template_type: EmailTemplateType,
        context: Dict[str, Any],
        appendix_html: Optional[str] = None,
        appendix_text: Optional[str] = None,
    ) -> Tuple[str, str, Optional[str]]:
        """The department's switched-on template for this type, or the default.

        For senders that render outside ``EmailService``. Whether the email
        should go out at all is :meth:`is_switched_off`, asked first.
        """
        template = (
            await self.get_template(str(organization.id), template_type)
            if organization is not None
            else None
        )
        if template is not None:
            return self.render(
                template,
                context,
                organization=organization,
                appendix_html=appendix_html,
                appendix_text=appendix_text,
            )
        return self.render_default(
            template_type,
            context,
            organization=organization,
            appendix_html=appendix_html,
            appendix_text=appendix_text,
        )

    #: Country omitted from a formatted address when it is this one. A US
    #: department's own mail does not say "USA" under every address, and the
    #: column defaults to it, so printing it unconditionally would add a line
    #: of noise to every footer that shows an address.
    _IMPLIED_COUNTRY = "USA"

    @classmethod
    def _format_address(
        cls,
        line1: Optional[str],
        line2: Optional[str],
        city: Optional[str],
        state: Optional[str],
        zip_code: Optional[str],
        country: Optional[str] = None,
    ) -> str:
        """Format address fields into a multi-line string."""
        parts: List[str] = []
        if line1:
            parts.append(line1)
        if line2:
            parts.append(line2)
        city_state = ", ".join(filter(None, [city, state]))
        if city_state and zip_code:
            city_state += f" {zip_code}"
        if city_state:
            parts.append(city_state)
        if country and country.strip().upper() != cls._IMPLIED_COUNTRY:
            parts.append(country.strip())
        return "\n".join(parts)

    # Variable names whose values contain pre-rendered, system-generated
    # HTML (e.g. item tables, logo <img> tags).  These are built by
    # trusted backend code and must NOT be HTML-escaped during rendering.
    _RAW_HTML_VARIABLES: set = (
        {
            # render()'s appendix: built and escaped by the caller.
            _APPENDIX_HTML_VAR,
            "items_list_html",
            # Fixed sentences the follow-up senders build; they never carry a
            # value from a person.
            "draft_note_html",
            "contact_note_html",
            "items_issued_html",
            "items_returned_html",
            "items_removed_html",
            "organization_logo_img",
            "organization_logo_cell",
            "organization_logo_block",
            # Hexes going into style attributes. Escaping a "#" is a no-op, but
            # listing them keeps the set honest about what is markup-bearing.
            "header_accent",
            "chip_tint",
            # The chip cell is markup, not text — it is built by
            # colourway_context, which escapes the chip's own wording. The
            # status line is built the same way.
            "status_chip_cell",
            "status_line",
            "content_class",
            "ballot_items_html",
            "results_html",
            "ballot_recipients_html",
            "recipients_html",
            "skipped_voters_html",
            "custom_message_html",
            "meeting_date_html",
            "ballot_link_notice_html",
            "footer_html",
            "details_html",
            # Built by external_course_mapping._course_lines, which escapes every
            # course name and id it inserts.
            "courses_html",
            "message_html",
            "notes_html",
            "apparatus_html",
            "roster_html",
            "checklist_html",
            # Built by ShiftWording.template_context, which escapes the title.
            "event_html",
        }
        | _storefront_templates.RAW_HTML_VARIABLES
        | _waiver_templates.RAW_HTML_VARIABLES
        | _election_templates.RAW_HTML_VARIABLES
        | _minutes_templates.RAW_HTML_VARIABLES
        | _leave_workflow_templates.RAW_HTML_VARIABLES
        | _outreach_templates.RAW_HTML_VARIABLES
        | _approval_templates.RAW_HTML_VARIABLES
        | _program_templates.RAW_HTML_VARIABLES
        | _screening_templates.RAW_HTML_VARIABLES
    )

    @classmethod
    def markup_variables_in(cls, context: Dict[str, Any]) -> List[str]:
        """The names in *context* whose values are inserted without escaping.

        Only application code may supply those, so a context that arrived in
        a request must name none of them.
        """
        return sorted(cls._RAW_HTML_VARIABLES & {str(name) for name in context})

    def _replace_variables(
        self, text: str, context: Dict[str, Any], escape_html: bool = True
    ) -> str:
        """Replace {{variable_name}} placeholders with context values.

        When rendering into HTML, values are HTML-escaped to prevent injection
        of malicious HTML/JS through user-controlled template variables (e.g.
        election titles, custom messages, recipient names).

        Variables listed in ``_RAW_HTML_VARIABLES`` are inserted without
        escaping because they contain system-generated HTML (item tables,
        logo images, etc.) that is already safe.

        ``escape_html=False`` is for the two destinations that are **not**
        HTML — the ``Subject:`` header and the ``text/plain`` alternative.
        Escaping there is not merely unnecessary, it corrupts the output: a
        member named O'Brien reads as ``O&#x27;Brien`` and an organization
        called "Falls Church Fire & Rescue" as ``…Fire &amp; Rescue``. There is
        no injection risk to trade off, because neither destination is parsed
        as markup.
        """
        import html as _html

        def replacer(match):
            var_name = match.group(1).strip()
            if var_name not in context:
                return ""
            value = str(context[var_name])
            if not escape_html or var_name in self._RAW_HTML_VARIABLES:
                return value
            return _html.escape(value)

        return re.sub(r"\{\{(\s*\w+\s*)\}\}", replacer, text)

    # Registry of default template definitions, keyed by EmailTemplateType.
    # Used by ensure_default_templates() to create missing templates in a
    # single data-driven loop instead of 20+ copy-pasted blocks.
    _DEFAULT_TEMPLATE_DEFS: List[Dict[str, Any]] = [
        {
            "type": EmailTemplateType.WELCOME,
            "name": "Welcome Email",
            "subject": DEFAULT_WELCOME_SUBJECT,
            "html": DEFAULT_WELCOME_HTML,
            "text": DEFAULT_WELCOME_TEXT,
            "description": "Sent to new members when their account is created. Includes login credentials.",
            "attachments": True,
        },
        {
            "type": EmailTemplateType.PASSWORD_RESET,
            "name": "Password Reset",
            "subject": DEFAULT_PASSWORD_RESET_SUBJECT,
            "html": DEFAULT_PASSWORD_RESET_HTML,
            "text": DEFAULT_PASSWORD_RESET_TEXT,
            "description": "Sent when a member requests a password reset. Only used with local authentication.",
        },
        {
            "type": EmailTemplateType.EVENT_CANCELLATION,
            "name": "Event Cancellation",
            "subject": DEFAULT_EVENT_CANCELLATION_SUBJECT,
            "html": DEFAULT_EVENT_CANCELLATION_HTML,
            "text": DEFAULT_EVENT_CANCELLATION_TEXT,
            "description": (
                "Sent to attendees when an event is cancelled. "
                "Includes the event name, original date, and cancellation reason."
            ),
        },
        {
            "type": EmailTemplateType.EVENT_REMINDER,
            "name": "Event Reminder",
            "subject": DEFAULT_EVENT_REMINDER_SUBJECT,
            "html": DEFAULT_EVENT_REMINDER_HTML,
            "text": DEFAULT_EVENT_REMINDER_TEXT,
            "description": (
                "Sent to attendees as a reminder before an upcoming event. "
                "Includes event details, time, and location."
            ),
        },
        {
            "type": EmailTemplateType.EVENT_WAITLIST_PROMOTION,
            "name": "Off the Waitlist",
            "subject": DEFAULT_EVENT_WAITLIST_PROMOTION_SUBJECT,
            "html": DEFAULT_EVENT_WAITLIST_PROMOTION_HTML,
            "text": DEFAULT_EVENT_WAITLIST_PROMOTION_TEXT,
            "description": (
                "Sent to a member when a spot opens on an event they were "
                "waitlisted for and they are moved to Going. Members can turn "
                "it off under Off the waitlist."
            ),
        },
        {
            "type": EmailTemplateType.SERIES_END_REMINDER,
            "name": "Series End Reminder",
            "subject": DEFAULT_SERIES_END_REMINDER_SUBJECT,
            "html": DEFAULT_SERIES_END_REMINDER_HTML,
            "text": DEFAULT_SERIES_END_REMINDER_TEXT,
            "description": (
                "Sent to event officers 6 months before a recurring event "
                "series is scheduled to end. Includes series details and "
                "remaining occurrences."
            ),
        },
        {
            "type": EmailTemplateType.TRAINING_APPROVAL,
            "name": "Training Approval Request",
            "subject": DEFAULT_TRAINING_APPROVAL_SUBJECT,
            "html": DEFAULT_TRAINING_APPROVAL_HTML,
            "text": DEFAULT_TRAINING_APPROVAL_TEXT,
            "description": (
                "Sent to approvers when a training event is submitted for approval. "
                "Includes course details, attendee count, and approval deadline."
            ),
        },
        {
            "type": EmailTemplateType.BALLOT_NOTIFICATION,
            "name": "Ballot Notification",
            "subject": DEFAULT_BALLOT_NOTIFICATION_SUBJECT,
            "html": DEFAULT_BALLOT_NOTIFICATION_HTML,
            "text": DEFAULT_BALLOT_NOTIFICATION_TEXT,
            "description": (
                "Sent to eligible voters when a ballot is available. "
                "Includes the election title, meeting date, and a link to vote."
            ),
        },
        {
            "type": EmailTemplateType.ELECTION_REPORT,
            "footer": "official",
            "name": "Election Report",
            "subject": DEFAULT_ELECTION_REPORT_SUBJECT,
            "html": DEFAULT_ELECTION_REPORT_HTML,
            "text": DEFAULT_ELECTION_REPORT_TEXT,
            "description": (
                "Sent to the secretary when an election is closed. "
                "Includes election results, ballot recipients, and "
                "reasons why members did not receive ballots."
            ),
        },
        {
            "type": EmailTemplateType.BALLOT_ELIGIBILITY_SUMMARY,
            "footer": "official",
            "name": "Ballot Eligibility Summary",
            "subject": DEFAULT_BALLOT_ELIGIBILITY_SUMMARY_SUBJECT,
            "html": DEFAULT_BALLOT_ELIGIBILITY_SUMMARY_HTML,
            "text": DEFAULT_BALLOT_ELIGIBILITY_SUMMARY_TEXT,
            "description": (
                "Sent to the secretary after ballot emails are dispatched. "
                "Lists who received ballots and who was skipped with reasons."
            ),
        },
        {
            "type": EmailTemplateType.MEMBER_DROPPED,
            "footer": "official",
            "name": "Member Dropped \u2014 Property Return Notice",
            "subject": "Notice of Department Property Return \u2014 {{organization_name}}",
            "html": DEFAULT_MEMBER_DROPPED_HTML,
            "text": DEFAULT_MEMBER_DROPPED_TEXT,
            "description": (
                "Sent to a member when their status changes to dropped. "
                "Includes the reason for separation and a notice to return all department property. "
                "The quartermaster and the chief are copied on it."
            ),
            "attachments": True,
        },
        {
            "type": EmailTemplateType.INVENTORY_CHANGE,
            "name": "Inventory Change Confirmation",
            "subject": DEFAULT_INVENTORY_CHANGE_SUBJECT,
            "html": DEFAULT_INVENTORY_CHANGE_HTML,
            "text": DEFAULT_INVENTORY_CHANGE_TEXT,
            "description": (
                "Sent to a member approximately one hour after inventory changes "
                "(items issued, assigned, returned, etc.). Multiple changes within "
                "the window are consolidated into a single email. Offsetting actions "
                "(e.g. issue + return of the same item) are netted out."
            ),
        },
        {
            "type": EmailTemplateType.CERT_EXPIRATION,
            "name": "Certification Expiration Alert",
            "subject": DEFAULT_CERT_EXPIRATION_SUBJECT,
            "html": DEFAULT_CERT_EXPIRATION_HTML,
            "text": DEFAULT_CERT_EXPIRATION_TEXT,
            "description": (
                "Sent to members when a certification is approaching its expiration date. "
                "Tiered alerts are sent at 90, 60, 30, and 7 days before expiry."
            ),
        },
        {
            "type": EmailTemplateType.POST_EVENT_VALIDATION,
            "name": "Post-Event Attendance Validation",
            "subject": DEFAULT_POST_EVENT_VALIDATION_SUBJECT,
            "html": DEFAULT_POST_EVENT_VALIDATION_HTML,
            "text": DEFAULT_POST_EVENT_VALIDATION_TEXT,
            "description": (
                "Sent to the event creator after an event ends, asking them to "
                "review and validate the attendance records."
            ),
        },
        {
            "type": EmailTemplateType.POST_SHIFT_VALIDATION,
            "name": "Post-Shift Attendance Validation",
            "subject": DEFAULT_POST_SHIFT_VALIDATION_SUBJECT,
            "html": DEFAULT_POST_SHIFT_VALIDATION_HTML,
            "text": DEFAULT_POST_SHIFT_VALIDATION_TEXT,
            "description": (
                "Sent to the shift officer after a shift ends, asking them to "
                "review and confirm the shift attendance."
            ),
        },
        {
            "type": EmailTemplateType.PROPERTY_RETURN_REMINDER,
            "footer": "official",
            "name": "Property Return Reminder",
            "subject": DEFAULT_PROPERTY_RETURN_REMINDER_SUBJECT,
            "html": DEFAULT_PROPERTY_RETURN_REMINDER_HTML,
            "text": DEFAULT_PROPERTY_RETURN_REMINDER_TEXT,
            "description": (
                "Sent to dropped members as a follow-up reminder to return "
                "department property. Sent at 30 and 90 days after separation."
            ),
        },
        {
            "type": EmailTemplateType.INACTIVITY_WARNING,
            "name": "Prospect Inactivity Warning",
            "subject": DEFAULT_INACTIVITY_WARNING_SUBJECT,
            "html": DEFAULT_INACTIVITY_WARNING_HTML,
            "text": DEFAULT_INACTIVITY_WARNING_TEXT,
            "description": (
                "Sent to pipeline coordinators when a prospective member has "
                "been inactive for an extended period."
            ),
        },
        {
            "type": EmailTemplateType.ELECTION_ROLLBACK,
            "name": "Election Rollback Alert",
            "subject": DEFAULT_ELECTION_ROLLBACK_SUBJECT,
            "html": DEFAULT_ELECTION_ROLLBACK_HTML,
            "text": DEFAULT_ELECTION_ROLLBACK_TEXT,
            "description": (
                "Sent to department leadership when an election is rolled "
                "back to a previous stage. Includes the reason and who performed it."
            ),
        },
        {
            "type": EmailTemplateType.ELECTION_DELETED,
            "footer": "official",
            "name": "Election Deleted Alert",
            "subject": DEFAULT_ELECTION_DELETED_SUBJECT,
            "html": DEFAULT_ELECTION_DELETED_HTML,
            "text": DEFAULT_ELECTION_DELETED_TEXT,
            "description": (
                "Sent to department leadership when an election is permanently "
                "deleted. All ballots and results are removed."
            ),
        },
        {
            "type": EmailTemplateType.MEMBER_ARCHIVED,
            "name": "Member Archived Notification",
            "subject": DEFAULT_MEMBER_ARCHIVED_SUBJECT,
            "html": DEFAULT_MEMBER_ARCHIVED_HTML,
            "text": DEFAULT_MEMBER_ARCHIVED_TEXT,
            "description": (
                "Sent to admins when a dropped member is automatically archived "
                "after all department property has been returned."
            ),
        },
        {
            "type": EmailTemplateType.EVENT_REQUEST_STATUS,
            "footer": "public",
            "name": "Event Request Status Update",
            "subject": DEFAULT_EVENT_REQUEST_STATUS_SUBJECT,
            "html": DEFAULT_EVENT_REQUEST_STATUS_HTML,
            "text": DEFAULT_EVENT_REQUEST_STATUS_TEXT,
            "description": (
                "Sent to the event requester and/or assigned coordinator when "
                "an event request status changes (e.g. submitted, scheduled, declined)."
            ),
        },
        {
            "type": EmailTemplateType.EVENT_REQUEST_STATUS_LINK,
            "footer": "public",
            "name": "Event Request Status Link",
            "subject": DEFAULT_EVENT_REQUEST_STATUS_LINK_SUBJECT,
            "html": DEFAULT_EVENT_REQUEST_STATUS_LINK_HTML,
            "text": DEFAULT_EVENT_REQUEST_STATUS_LINK_TEXT,
            "description": (
                "Sent to an event requester when an organizer chooses to email "
                "them the private link to follow their request online."
            ),
        },
        {
            "type": EmailTemplateType.IT_PASSWORD_NOTIFICATION,
            "name": "IT Password Reset Notice",
            "subject": DEFAULT_IT_PASSWORD_NOTIFICATION_SUBJECT,
            "html": DEFAULT_IT_PASSWORD_NOTIFICATION_HTML,
            "text": DEFAULT_IT_PASSWORD_NOTIFICATION_TEXT,
            "description": (
                "Sent to the IT team contacts when a user requests a password "
                "reset. Informational only \u2014 includes the user's name, email, "
                "and request IP address."
            ),
        },
        {
            "type": EmailTemplateType.DUPLICATE_APPLICATION,
            "footer": "public",
            "name": "Duplicate Application Notice",
            "subject": DEFAULT_DUPLICATE_APPLICATION_SUBJECT,
            "html": DEFAULT_DUPLICATE_APPLICATION_HTML,
            "text": DEFAULT_DUPLICATE_APPLICATION_TEXT,
            "description": (
                "Sent to the applicant when a duplicate membership application "
                "is detected for the same email address. The department is "
                "BCC'd automatically."
            ),
        },
        {
            "type": EmailTemplateType.APPLICATION_WITHDRAWN,
            "footer": "public",
            "name": "Application Withdrawn",
            "subject": DEFAULT_APPLICATION_WITHDRAWN_SUBJECT,
            "html": DEFAULT_APPLICATION_WITHDRAWN_HTML,
            "text": DEFAULT_APPLICATION_WITHDRAWN_TEXT,
            "description": (
                "Sent to an applicant who withdraws their own application "
                "from their application status page, confirming it is closed."
            ),
        },
        {
            "type": EmailTemplateType.APPLICATION_STEP_COMPLETED,
            "footer": "public",
            "name": "Application Step Completed",
            "subject": DEFAULT_APPLICATION_STEP_COMPLETED_SUBJECT,
            "html": DEFAULT_APPLICATION_STEP_COMPLETED_HTML,
            "text": DEFAULT_APPLICATION_STEP_COMPLETED_TEXT,
            "description": (
                "Sent to an applicant when a pipeline stage set to notify "
                "them on completion is completed."
            ),
        },
        {
            "type": EmailTemplateType.APPLICATION_GOING_INACTIVE,
            "footer": "public",
            "name": "Application Going Inactive",
            "subject": DEFAULT_APPLICATION_GOING_INACTIVE_SUBJECT,
            "html": DEFAULT_APPLICATION_GOING_INACTIVE_HTML,
            "text": DEFAULT_APPLICATION_GOING_INACTIVE_TEXT,
            "description": (
                "Sent to an applicant whose application is approaching the "
                "pipeline's inactivity timeout, when the pipeline is set to "
                "notify the applicant."
            ),
        },
        {
            "type": EmailTemplateType.APPLICATION_STATUS_LINK,
            "footer": "public",
            "name": "Application Status Link",
            "subject": DEFAULT_APPLICATION_STATUS_LINK_SUBJECT,
            "html": DEFAULT_APPLICATION_STATUS_LINK_HTML,
            "text": DEFAULT_APPLICATION_STATUS_LINK_TEXT,
            "description": (
                "Sent to an applicant by an Enable Status Page stage, with "
                "the private link to follow their application online."
            ),
        },
        {
            "type": EmailTemplateType.APPLICATION_FOLLOW_UP_FORM,
            "footer": "public",
            "name": "Application Follow-up Form",
            "subject": DEFAULT_APPLICATION_FOLLOW_UP_FORM_SUBJECT,
            "html": DEFAULT_APPLICATION_FOLLOW_UP_FORM_HTML,
            "text": DEFAULT_APPLICATION_FOLLOW_UP_FORM_TEXT,
            "description": (
                "Sent to an applicant by a Follow-up Form stage, with their "
                "personal link to the form."
            ),
        },
        {
            "type": EmailTemplateType.APPLICATION_CONTACT_CHANGED,
            "footer": "public",
            "name": "Application Contact Details Changed",
            "subject": DEFAULT_APPLICATION_CONTACT_CHANGED_SUBJECT,
            "html": DEFAULT_APPLICATION_CONTACT_CHANGED_HTML,
            "text": DEFAULT_APPLICATION_CONTACT_CHANGED_TEXT,
            "description": (
                "Sent to an applicant's previous email address when a "
                "follow-up form changes it."
            ),
        },
        {
            "type": EmailTemplateType.APPLICATION_FOLLOW_UP_REMINDER,
            "footer": "public",
            "name": "Application Follow-up Form Reminder",
            "subject": DEFAULT_APPLICATION_FOLLOW_UP_REMINDER_SUBJECT,
            "html": DEFAULT_APPLICATION_FOLLOW_UP_REMINDER_HTML,
            "text": DEFAULT_APPLICATION_FOLLOW_UP_REMINDER_TEXT,
            "description": (
                "Sent to an applicant every seven days, up to three times, "
                "while a follow-up form is unsubmitted."
            ),
        },
        {
            "type": EmailTemplateType.APPLICATION_FOLLOW_UP_SUBMITTED,
            "name": "Application Follow-up Form Submitted",
            "subject": DEFAULT_APPLICATION_FOLLOW_UP_SUBMITTED_SUBJECT,
            "html": DEFAULT_APPLICATION_FOLLOW_UP_SUBMITTED_HTML,
            "text": DEFAULT_APPLICATION_FOLLOW_UP_SUBMITTED_TEXT,
            "description": (
                "Sent to the membership coordinators when an applicant "
                "submits a follow-up form. Carries a link only, never the "
                "answers."
            ),
        },
        {
            "type": EmailTemplateType.APPLICATION_ASSIGNED,
            "name": "Applicant Assigned",
            "subject": DEFAULT_APPLICATION_ASSIGNED_SUBJECT,
            "html": DEFAULT_APPLICATION_ASSIGNED_HTML,
            "text": DEFAULT_APPLICATION_ASSIGNED_TEXT,
            "description": (
                "Sent to a member assigned to an applicant as case manager or "
                "interviewer, with a link to their My Applicants page."
            ),
        },
        {
            "type": EmailTemplateType.APPLICATION_NEEDS_ATTENTION,
            "name": "Applicant Needs Your Attention",
            "subject": DEFAULT_APPLICATION_NEEDS_ATTENTION_SUBJECT,
            "html": DEFAULT_APPLICATION_NEEDS_ATTENTION_HTML,
            "text": DEFAULT_APPLICATION_NEEDS_ATTENTION_TEXT,
            "description": (
                "Sent to an applicant's case managers when the applicant "
                "submits a follow-up form, withdraws, or reaches an interview "
                "or sign-off stage. Carries a link only."
            ),
        },
        {
            "type": EmailTemplateType.APPLICATION_INTERVIEW_REQUESTED,
            "name": "Interview Requested",
            "subject": DEFAULT_APPLICATION_INTERVIEW_REQUESTED_SUBJECT,
            "html": DEFAULT_APPLICATION_INTERVIEW_REQUESTED_HTML,
            "text": DEFAULT_APPLICATION_INTERVIEW_REQUESTED_TEXT,
            "description": (
                "Sent to an applicant's assigned interviewers when the "
                "applicant reaches an Interview Requirement stage, with a link "
                "to the Interview page."
            ),
        },
        {
            "type": EmailTemplateType.SHIFT_EVALUATION_PRECEPTOR_LINK,
            "name": "Shift Evaluation Preceptor Link",
            "subject": DEFAULT_SHIFT_EVALUATION_PRECEPTOR_LINK_SUBJECT,
            "html": DEFAULT_SHIFT_EVALUATION_PRECEPTOR_LINK_HTML,
            "text": DEFAULT_SHIFT_EVALUATION_PRECEPTOR_LINK_TEXT,
            "description": (
                "Sent to an outside agency's preceptor with the no-login link "
                "to a member's shift evaluation."
            ),
        },
        {
            "type": EmailTemplateType.SUGGESTION_SUBMITTED,
            "name": "Suggestion Submitted",
            "subject": DEFAULT_SUGGESTION_SUBMITTED_SUBJECT,
            "html": DEFAULT_SUGGESTION_SUBMITTED_HTML,
            "text": DEFAULT_SUGGESTION_SUBMITTED_TEXT,
            "description": (
                "Sent to each reviewer of a suggestion box when a member "
                "submits to it. Carries a link only, never the submission."
            ),
        },
        {
            "type": EmailTemplateType.EQUIPMENT_REQUEST_UPDATE,
            "name": "Equipment Request Update",
            "subject": DEFAULT_EQUIPMENT_REQUEST_UPDATE_SUBJECT,
            "html": DEFAULT_EQUIPMENT_REQUEST_UPDATE_HTML,
            "text": DEFAULT_EQUIPMENT_REQUEST_UPDATE_TEXT,
            "description": (
                "Sent to a member when the quartermaster approves, declines "
                "or issues their equipment request, with the quartermaster's "
                "note if one was left."
            ),
        },
        {
            "type": EmailTemplateType.INVENTORY_REQUEST_SUBMITTED,
            "name": "Inventory Request Submitted",
            "subject": DEFAULT_INVENTORY_REQUEST_SUBMITTED_SUBJECT,
            "html": DEFAULT_INVENTORY_REQUEST_SUBMITTED_HTML,
            "text": DEFAULT_INVENTORY_REQUEST_SUBMITTED_TEXT,
            "description": (
                "Sent to the quartermaster when a member asks for gear or "
                "gives notice that they are returning some."
            ),
        },
        {
            "type": EmailTemplateType.EXTERNAL_COURSE_MATCH,
            "name": "New Course Version to Map",
            "subject": DEFAULT_EXTERNAL_COURSE_MATCH_SUBJECT,
            "html": DEFAULT_EXTERNAL_COURSE_MATCH_HTML,
            "text": DEFAULT_EXTERNAL_COURSE_MATCH_TEXT,
            "description": (
                "Sent to training officers when a training provider sends a "
                "course that looks like one already in the library, so it can "
                "be mapped and members who completed it credited."
            ),
        },
        {
            "type": EmailTemplateType.TRAINING_RECORD_VOIDED,
            "name": "Training Record Voided",
            "subject": DEFAULT_TRAINING_RECORD_VOIDED_SUBJECT,
            "html": DEFAULT_TRAINING_RECORD_VOIDED_HTML,
            "text": DEFAULT_TRAINING_RECORD_VOIDED_TEXT,
            "description": (
                "Sent to a member when a training officer voids one of their "
                "training records, with the officer's reason."
            ),
        },
        {
            "type": EmailTemplateType.TRAINING_RECORD_CHANGED,
            "name": "Training Record Updated",
            "subject": DEFAULT_TRAINING_RECORD_CHANGED_SUBJECT,
            "html": DEFAULT_TRAINING_RECORD_CHANGED_HTML,
            "text": DEFAULT_TRAINING_RECORD_CHANGED_TEXT,
            "description": (
                "Sent to a member when a training officer edits one of their "
                "training records, listing each value that changed."
            ),
        },
        {
            "type": EmailTemplateType.SHIFT_ASSIGNMENT,
            "name": "Shift Assignment",
            "subject": DEFAULT_SHIFT_ASSIGNMENT_SUBJECT,
            "html": DEFAULT_SHIFT_ASSIGNMENT_HTML,
            "text": DEFAULT_SHIFT_ASSIGNMENT_TEXT,
            "description": (
                "Sent to a member when they are assigned to a shift. Only sent "
                "when email is enabled for Shift Assignment Alerts in Scheduling "
                "Administration → Settings → Notifications."
            ),
        },
        {
            "type": EmailTemplateType.SHIFT_DECLINE,
            "name": "Shift Coverage Needed",
            "subject": DEFAULT_SHIFT_DECLINE_SUBJECT,
            "html": DEFAULT_SHIFT_DECLINE_HTML,
            "text": DEFAULT_SHIFT_DECLINE_TEXT,
            "description": (
                "Sent to the shift officer and the notified roles when a member "
                "declines or is removed from a shift, leaving the position open."
            ),
        },
        {
            "type": EmailTemplateType.SHIFT_REMINDER,
            "name": "Shift Reminder",
            "subject": DEFAULT_SHIFT_REMINDER_SUBJECT,
            "html": DEFAULT_SHIFT_REMINDER_HTML,
            "text": DEFAULT_SHIFT_REMINDER_TEXT,
            "description": (
                "Sent to members ahead of a shift they are assigned to, on the "
                "lead times set for Start-of-Shift Reminders in Scheduling "
                "Administration → Settings → Notifications."
            ),
        },
        # The storefront's ten live in their own module; see
        # email_templates_storefront.py for why they need raw-HTML
        # variables where other templates need none.
        *_storefront_templates.DEFAULT_TEMPLATE_DEFS,
        # Performance evaluations' four notices; see
        # email_templates_evaluations.py.
        *_evaluation_templates.DEFAULT_TEMPLATE_DEFS,
        # Attendance waiver requests, for training sessions and business
        # meetings; see email_templates_attendance_waivers.py.
        *_waiver_templates.DEFAULT_TEMPLATE_DEFS,
        # Election notices and the pre-meeting package; see
        # email_templates_elections.py.
        *_election_templates.DEFAULT_TEMPLATE_DEFS,
        # Minutes circulation and the action-item notices; see
        # email_templates_minutes.py.
        *_minutes_templates.DEFAULT_TEMPLATE_DEFS,
        # A member's leave of absence recorded, changed or removed; see
        # email_templates_leave.py.
        *_leave_templates.DEFAULT_TEMPLATE_DEFS,
        # Leave reminders, the open-ended digest and leave requests; see
        # email_templates_leave_workflow.py.
        *_leave_workflow_templates.DEFAULT_TEMPLATE_DEFS,
        # The guest headcount reminder after an outreach event; see
        # email_templates_outreach.py.
        *_outreach_templates.DEFAULT_TEMPLATE_DEFS,
        # The sign-off reminder for a training session still awaiting
        # approval; see email_templates_training_approval.py.
        *_approval_templates.DEFAULT_TEMPLATE_DEFS,
        # A completed program requirement reopened by a correction; see
        # email_templates_program_progress.py.
        *_program_templates.DEFAULT_TEMPLATE_DEFS,
        # A member's medical screening scheduled; see
        # email_templates_medical_screening.py.
        *_screening_templates.DEFAULT_TEMPLATE_DEFS,
        *_pause_templates.DEFAULT_TEMPLATE_DEFS,
    ]

    # Stamp each definition with the colourway build_shell recorded for its
    # body, rather than restating an accent beside markup that already
    # carries one. A definition whose body this module did not build (there
    # are none today, and CUSTOM has no body at all) simply has no colourway,
    # and nothing is stamped on the row.
    for _defn in _DEFAULT_TEMPLATE_DEFS:
        _defn.update(colourway_for(_defn["html"]))
    del _defn

    @classmethod
    def _missing_defaults(cls, stored: Set[str]) -> List[Dict[str, Any]]:
        return [
            defn
            for defn in cls._DEFAULT_TEMPLATE_DEFS
            if defn["type"].value not in stored
        ]

    async def _stored_types(
        self, organization_id: str, *, lock: bool = False
    ) -> Set[str]:
        """The wire values of the types this department has a template for."""
        query = select(EmailTemplate.template_type).where(
            EmailTemplate.organization_id == str(organization_id)
        )
        if lock:
            query = query.with_for_update()
        return {t.value for t in (await self.db.execute(query)).scalars().all()}

    async def ensure_default_templates(
        self,
        organization_id: str,
        created_by: Optional[str] = None,
    ) -> List[EmailTemplate]:
        """
        Ensure default templates exist for an organization.
        Creates any missing default templates. Idempotent.

        Two first visits at once both find the same templates missing, and
        the second insert fails on the unique key. The missing ones are
        created under the department's lock, after looking again for what
        another request created while this one waited.
        """
        created: List[EmailTemplate] = []
        if not self._missing_defaults(await self._stored_types(organization_id)):
            return created
        await lock_organization_scope(self.db, organization_id, FIRST_USE_DEFAULTS)
        stored = await self._stored_types(organization_id, lock=True)

        for defn in self._missing_defaults(stored):
            template = await self.create_template(
                organization_id=organization_id,
                template_type=defn["type"],
                name=defn["name"],
                subject=defn["subject"],
                html_body=defn["html"],
                text_body=defn["text"],
                description=defn.get("description"),
                allow_attachments=defn.get("attachments", False),
                created_by=created_by,
                footer_key=defn.get("footer"),
                header_accent=defn.get("accent"),
                status_chip=defn.get("chip"),
                layout=defn.get("layout"),
            )
            created.append(template)

        return created
