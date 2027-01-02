"""
Event Request Pipeline Service

Shared pipeline logic for the public outreach event request pipeline.

Both intake paths — the JSON endpoint at ``POST /event-requests/public`` and a
public Form carrying the ``EVENT_REQUEST`` integration — land here, so a
department gets the same lead-time gate, the same auto-assignment and the same
acknowledgement email whichever route the requester took. They did not before:
the forms path (the one the department's own "Generate public request form"
button produces) created the row and stopped, so nobody was assigned and
nobody — requester or coordinator — was told a request had arrived.
"""

import copy
import html as _html
from datetime import date, datetime, timedelta, timezone
from typing import Any, Collection, Iterable, Optional, Union

from loguru import logger
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import list_within_detail_limit
from app.models.event import Event
from app.models.event_request import (
    EventRequest,
    EventRequestActivity,
    EventRequestEmailTemplate,
    EventRequestStatus,
)
from app.models.user import Organization, User
from app.schemas.base import MAX_EVENT_DURATION_MINUTES
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.member_audience import AudienceFilter, resolve_audience
from app.utils.member_names import format_display_name
from app.utils.outreach_roles import (
    MAX_TOTAL_SEATS,
    normalize_staffing_roles,
    required_seats,
    role_label,
)
from app.utils.volunteer_setup import (
    arrival_if_earlier,
    owner_setup_minutes,
    volunteer_arrival,
)

STATUS_LABELS = {
    "submitted": "Submitted",
    "in_progress": "In Progress",
    "scheduled": "Scheduled",
    "postponed": "Postponed",
    "completed": "Completed",
    "declined": "Declined",
    "cancelled": "Cancelled",
}

EMAIL_NOT_SENT = "The email could not be sent. Try again shortly."


def request_status_closing(status_value: str, org_name: str) -> str:
    """The last line of the Event Request Status email (owner decision,
    2026-12-12): a completed request is thanked for having the department —
    the email a requester gets once the visit is over is the thank-you, rather
    than a second email beside it — and every other status thanks them for the
    request."""
    if status_value == "completed":
        return (
            f"Thank you for having {org_name}. We hope everyone enjoyed the "
            "visit, and we would be glad to come back."
        )
    return "Thank you for your request."


def _event_settings_defaults() -> dict:
    """Read the events-module defaults.

    Imported inside the function on purpose: the constant lives in the events
    endpoint module, and a module-level import here would make a service depend
    on an API module at import time.
    """
    from app.api.v1.endpoints.events import EVENT_SETTINGS_DEFAULTS

    return EVENT_SETTINGS_DEFAULTS


# Nested settings maps that must be merged key-by-key rather than replaced.
# A department that saved its email triggers before a new one existed has a
# stored map missing that key, and a shallow merge hands back exactly what was
# stored — so every trigger added later reads as "not configured" and its
# sender does nothing. That is the same shape as pitfall #19: absence has to
# mean "current behaviour", not "off".
#
# `tasks` is deliberately NOT in here. It is a list the department orders and
# prunes itself, so a stored one replaces the default outright — merging would
# resurrect a checklist step somebody deleted.
_MERGED_PIPELINE_MAPS = ("email_triggers",)


def get_pipeline_settings(org: Optional[Organization]) -> dict:
    """Read pipeline settings from an organization, falling back to defaults."""
    defaults = _event_settings_defaults()["request_pipeline"]
    if org is None:
        return dict(defaults)
    settings = (org.settings or {}).get("events", {})
    stored = settings.get("request_pipeline", {})
    merged = {**defaults, **stored}

    for key in _MERGED_PIPELINE_MAPS:
        default_map = defaults.get(key)
        stored_map = stored.get(key)
        if isinstance(default_map, dict) and isinstance(stored_map, dict):
            # One level deeper as well: an existing `days_before_event` entry
            # predates `notify_requester`, and without it the reminder task
            # runs, ledgers the send, and delivers nothing.
            combined = {**default_map}
            for name, value in stored_map.items():
                base = combined.get(name)
                combined[name] = (
                    {**base, **value}
                    if isinstance(base, dict) and isinstance(value, dict)
                    else value
                )
            merged[key] = combined

    return merged


def event_duration_minutes(org: Optional[Organization]) -> int:
    """The department's default event length, for a date given without an end.

    ``events.defaults.default_duration_minutes`` is the setting the events
    module already owns for exactly this question, so the request pipeline
    reads it rather than inventing a second answer (CLAUDE.md pitfall #29).

    Read defensively: the settings blob is free-form JSON, and a bad value here
    would otherwise take down every attempt to schedule a request rather than
    the one setting somebody typed wrong.
    """
    fallback = int(_event_settings_defaults()["defaults"]["default_duration_minutes"])
    if org is None:
        return fallback
    stored = ((org.settings or {}).get("events", {}) or {}).get("defaults", {})
    if not isinstance(stored, dict):
        return fallback
    try:
        minutes = int(stored.get("default_duration_minutes", fallback))
    except (TypeError, ValueError):
        return fallback
    # Bounded above as well as below. `resolve_confirmed_end` feeds this into
    # `timedelta(minutes=...)`, which raises OverflowError for a large enough
    # value — a 500 on every attempt to schedule or postpone a request with no
    # explicit end time. `EventDefaultsUpdate` now refuses such a value at the
    # boundary, but this reader still has to cope with one an older build
    # already stored, which is the same reason the rest of this function reads
    # defensively.
    if minutes <= 0 or minutes > MAX_EVENT_DURATION_MINUTES:
        return fallback
    return minutes


def public_daily_limit(pipeline: dict) -> int:
    """The department's ceiling for public event requests in a day.

    Read defensively for the same reason `get_outreach_types` is:
    ``RequestPipelineUpdate.public_daily_limit`` is ``Optional[int]`` and
    ``update_event_settings`` dumps with ``exclude_unset``, so an explicit
    ``null`` in a PATCH body is persisted and ``pipeline.get(key, 50)`` hands
    that ``None`` straight back. ``int(None)`` then raises inside the cap check
    — a 500 on the JSON endpoint, and on the forms path a submission that looks
    accepted while no request is created.

    A value that is not a usable positive integer means "nothing sensible is
    configured", which is what the shipped default is for.
    """
    default = int(_event_settings_defaults()["request_pipeline"]["public_daily_limit"])
    try:
        limit = int(pipeline.get("public_daily_limit", default))
    except (TypeError, ValueError):
        return default
    return limit if limit > 0 else default


def get_outreach_types(org: Optional[Organization]) -> list[dict[str, str]]:
    """Read outreach event types from an organization, falling back to defaults.

    Read defensively, because the stored value is free-form JSON that an
    administrator can shape (pitfall #19). ``EventSettingsUpdate`` declares
    ``outreach_event_types`` optional and ``update_event_settings`` dumps with
    ``exclude_unset``, so an explicit ``null`` in the PATCH body is written
    through as ``None`` — and ``settings.get(key, defaults)`` hands that ``None``
    back, because the key is present. Every caller then iterates it: the
    intake normalizer, the label lookup, the public ``/types/labels`` endpoint
    and ``schedule_request``'s title builder would all raise ``TypeError``,
    which is a 500 on two public surfaces.

    A non-list stored value means "nothing usable is configured", which is what
    the defaults are for. Entries that are not ``{"value": ..., "label": ...}``
    dicts are dropped rather than allowed to break the caller that reads them.
    """
    defaults = _event_settings_defaults()["outreach_event_types"]
    if org is None:
        return list(defaults)
    settings = (org.settings or {}).get("events", {})
    if not isinstance(settings, dict):
        return list(defaults)
    stored = settings.get("outreach_event_types", defaults)
    if not isinstance(stored, list):
        return list(defaults)
    # An explicitly empty list is a configuration, not an absence: the
    # department offers no outreach types, and the settings screen says so.
    # Substituting the defaults here would make `/types/labels`, intake
    # normalization and the form generator all behave as though five types
    # were configured while the screen showed none. Only a *malformed* value
    # falls back.
    return [t for t in stored if isinstance(t, dict) and t.get("value")]


def configured_task_ids(org: Optional[Organization]) -> set[str]:
    """The set of pipeline task ids this department has configured."""
    tasks = get_pipeline_settings(org).get("tasks", []) or []
    return {str(t.get("id")) for t in tasks if isinstance(t, dict) and t.get("id")}


# Owner decision, 2026-11-22: these default pipeline tasks tick themselves from
# the request's own state, and untick when that state is undone. They are read,
# never stored, so a postponement or a volunteer dropping out shows at once and
# requests filed before the rule read correctly with no backfill. A department
# that renamed one keeps the id and the behaviour; one that deleted it never
# shows it. Plan Content and Prepare Equipment have no such state and stay
# manual.
AUTOMATIC_TASK_HINTS = {
    "review_request": "Ticks itself once work on the request starts.",
    "assign_coordinator": "Ticks itself while a coordinator is assigned.",
    "confirm_date": "Ticks itself once the event is scheduled.",
    "arrange_volunteers": "Ticks itself when every volunteer seat is filled.",
}


def automatic_task_states(
    event_request: EventRequest, staffing: Optional[tuple[int, int]]
) -> dict[str, bool]:
    """Task id -> done, for each task the request's state decides right now.

    ``staffing`` is the request's ``(filled, total)`` from
    ``staffing_counts_by_request``, the count the board shows, or None when it
    has no live signup sheet. Without a sheet with seats on it there is nothing
    to measure volunteers against, so Arrange Volunteers stays a manual tick
    for a department that arranges them another way.
    """
    status = event_request.status
    states = {
        "review_request": status != EventRequestStatus.SUBMITTED,
        "assign_coordinator": event_request.assigned_to is not None,
        "confirm_date": status
        in (EventRequestStatus.SCHEDULED, EventRequestStatus.COMPLETED),
    }
    if staffing is not None and staffing[1] > 0:
        filled, total = staffing
        states["arrange_volunteers"] = filled >= total
    return states


def effective_task_completions(
    event_request: EventRequest, staffing: Optional[tuple[int, int]]
) -> dict[str, Any]:
    """The checklist every reader shows: stored ticks, with the automatic ones
    replaced by what the request's state decides.

    An automatic task's stored tick, including one a coordinator made by hand
    before the rule existed, is overridden either way, so the checklist cannot
    say a postponed request's date is confirmed.
    """
    completions: dict[str, Any] = copy.deepcopy(event_request.task_completions or {})
    for task_id, done in automatic_task_states(event_request, staffing).items():
        if done:
            completions[task_id] = {"completed": True, "automatic": True}
        else:
            completions.pop(task_id, None)
    return completions


# The fixed vocabularies the requester's preference fields may hold. Unlike
# ``outreach_event_types`` and ``outreach_roles`` these are NOT per-department
# configurable: the model's comments, the generated form's <select> options and
# every reader in the admin board and the public status page are all written
# against these exact values, so a value outside them renders as a raw slug the
# coordinator has to decode.
DATE_FLEXIBILITIES = ("specific_dates", "general_timeframe", "flexible")
VENUE_PREFERENCES = ("their_location", "our_station", "either")
TIMES_OF_DAY = ("morning", "afternoon", "evening", "flexible")

# app/models/event_request.EventRequest.outreach_type is String(100). A longer
# value reaches MySQL as a DataError and surfaces to a member of the public as
# a 500 on a form they filled in correctly.
OUTREACH_TYPE_MAX_LENGTH = 100


# EventRequestCreate bounds audience_size at 1..10000; the forms path maps a
# free-text answer straight onto the column, so it needs the same bounds to
# store the same shape.
AUDIENCE_SIZE_MIN = 1
AUDIENCE_SIZE_MAX = 10000


# Column widths on app/models/event_request.EventRequest. The forms path maps
# free text straight onto these, and the generated form leaves its text fields
# at FormsService.MAX_TEXT_LENGTH (5000), so nothing between a member of the
# public and MySQL enforces them.
TEXT_FIELD_LIMITS = {
    "contact_name": 255,
    "contact_email": 255,
    "contact_phone": 50,
    "organization_name": 255,
    "outreach_type": OUTREACH_TYPE_MAX_LENGTH,
    "age_group": 100,
    "preferred_timeframe": 500,
}


def clamp_text_fields(data: dict) -> dict:
    """Trim mapped free text to what the columns can hold.

    An over-long value is a `DataError` at flush time, which the forms path
    reports as a failed integration — *after* the daily-allowance INCR has been
    spent. One 256-character `contact_name` submitted repeatedly could exhaust
    a department's whole day without storing a single request, which is the
    same defect the audience-size parse had and the same reason it moved above
    the counter.

    Truncating rather than refusing keeps the enquiry: a name that is too long
    for the column is still a name, and the coordinator can read the rest of
    the request. Only the mapped keys present are touched.
    """
    clamped = dict(data)
    for field, limit in TEXT_FIELD_LIMITS.items():
        value = clamped.get(field)
        if isinstance(value, str) and len(value) > limit:
            clamped[field] = value[:limit]
    return clamped


def parse_audience_size(value: Any) -> Optional[int]:
    """Read a requester's attendance estimate, or None when it is not a number.

    The generated public form asks this as a TEXT field, so the answer is
    whatever somebody typed. An unparseable one costs this field and nothing
    else: the coordinator still gets the request, and the requester's own words
    survive in ``description``.
    """
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    try:
        size = int(text)
    except ValueError:
        try:
            size = int(float(text))
        except (ValueError, OverflowError):
            # OverflowError as well as ValueError: "1e309", "inf" and
            # "Infinity" are all things a member of the public can type into a
            # text box, and `float()` accepts every one of them before
            # `int(inf)` raises — with a different exception type. Uncaught it
            # escaped this parser's lenient contract and failed the whole
            # integration, losing the enquiry over the one field this is
            # supposed to be able to give up on. (`float("nan")` raises
            # ValueError from `int()`, so it was already covered.)
            return None
    if size < AUDIENCE_SIZE_MIN:
        return None
    return min(size, AUDIENCE_SIZE_MAX)


def _clamp_choice(value: Any, allowed: tuple[str, ...], default: str) -> str:
    """Settle a preference field onto one of its known values."""
    text = str(value).strip().lower() if value is not None else ""
    return text if text in allowed else default


def normalize_request_preferences(
    org: Optional[Organization],
    data: dict,
    form_outreach_types: Optional[Iterable[str]] = None,
) -> dict:
    """Settle a requester's answers onto the pipeline's canonical shapes.

    Applied on **every** write path (CLAUDE.md pitfall #20): the JSON endpoint
    validates against ``EventRequestCreate``, but the forms path maps whatever
    a department typed into its own form options straight onto the model, so
    without a shared write-side authority the two intakes store different
    vocabularies for the same four questions and every reader has to tell them
    apart.

    Returns a new dict with ``outreach_type``, ``date_flexibility``,
    ``venue_preference`` and ``preferred_time_of_day`` settled. Nothing is
    dropped and nothing raises — a public submission is never worth losing over
    a preference field, and the description the requester actually wrote is the
    part the coordinator reads.
    """
    settled = dict(data)

    outreach_type = str(settled.get("outreach_type") or "").strip()
    configured = {t["value"] for t in get_outreach_types(org)}
    # A published form keeps the options it was generated with, so a department
    # that retires or renames a type leaves a live form still offering the old
    # value — and a requester who picks it has answered the question the
    # department asked. `form_outreach_types` is that form's own `<select>`
    # vocabulary, which `submit_form` has already validated the answer against,
    # so it is bounded rather than free text. Preserving it matches the
    # accompanying migration, which leaves historical `outreach_type` values
    # alone for this same retired-type case; rewriting it here would tell the
    # coordinator "Other" about a request that named a real event.
    if form_outreach_types:
        configured |= {str(v) for v in form_outreach_types if v}
    if outreach_type not in configured:
        # Falling back rather than storing the unknown value keeps the board's
        # type filter and the acknowledgement email's subject meaningful. The
        # requester's own words survive in `description`.
        outreach_type = "other"
    settled["outreach_type"] = outreach_type[:OUTREACH_TYPE_MAX_LENGTH]

    flexibility = _clamp_choice(
        settled.get("date_flexibility"), DATE_FLEXIBILITIES, "flexible"
    )
    # "I have specific dates" with no date is not a specific request, and
    # calling it one defeats `lead_time_error`, which only measures a request
    # that names a date: claiming specific_dates and omitting the date walked
    # straight past the department's minimum notice. Downgrading rather than
    # refusing keeps a real enquiry — a requester who picked the option and
    # then left the picker alone is asking the department to suggest a date,
    # which is exactly what general_timeframe means.
    # Either bound counts as a named date. The generated form asks for
    # "Earliest Date" and "Latest Date" and requires neither, so a requester who
    # fills only the latter has still named a date the department has to work
    # to — downgrading that to general_timeframe both contradicts the
    # `preferred_date_end` the row keeps and skips the lead-time gate, which
    # `lead_time_error` only applies to a specific_dates request.
    if flexibility == "specific_dates" and not (
        settled.get("preferred_date_start") or settled.get("preferred_date_end")
    ):
        flexibility = "general_timeframe"
    settled["date_flexibility"] = flexibility

    settled["venue_preference"] = _clamp_choice(
        settled.get("venue_preference"), VENUE_PREFERENCES, "their_location"
    )
    settled["preferred_time_of_day"] = _clamp_choice(
        settled.get("preferred_time_of_day"), TIMES_OF_DAY, "flexible"
    )
    return settled


def lead_time_error(
    pipeline: dict,
    date_flexibility: Optional[str],
    preferred_date_start: Optional[date],
    *,
    today: date,
    preferred_date_end: Optional[date] = None,
) -> Optional[str]:
    """Reject a request whose earliest requested date is inside the lead time.

    ``min_lead_time_days`` is the department's answer to "how much notice do we
    need?". It shipped as a stored setting with a slider on the settings screen
    and no code that read it, so a school could ask for a truck on Friday and
    the pipeline accepted it as readily as one asking six months out
    (see CLAUDE.md pitfall #19).

    Only a request that names a date can be too soon: ``general_timeframe`` and
    ``flexible`` requesters are asking the department to pick, so there is
    nothing to measure against and nothing to refuse.

    The requested dates are calendar dates, measured against ``today`` on the
    department's calendar (``org_today``), which every caller must pass: the
    server's date is UTC, already tomorrow for a US department each evening.
    A datetime is still accepted and read as its own calendar date.
    """
    try:
        min_days = int(pipeline.get("min_lead_time_days") or 0)
    except (TypeError, ValueError):
        return None
    if min_days <= 0:
        return None
    # The earliest date the requester named. A latest-only range is still a
    # named date — "it has to happen by Friday" is a harder constraint than an
    # earliest date of Friday, not a softer one — and measuring only the start
    # let a latest acceptable date of tomorrow walk past a two-week minimum.
    requested = preferred_date_start or preferred_date_end
    if date_flexibility != "specific_dates" or requested is None:
        return None

    if isinstance(requested, datetime):
        requested = requested.date()
    if requested >= today + timedelta(days=min_days):
        return None

    day_word = "day" if min_days == 1 else "days"
    return (
        f"We need at least {min_days} {day_word} notice for this kind of "
        f"request. Please choose a later date, or tell us you are flexible "
        f"and we will suggest one."
    )


async def get_user_name(db: AsyncSession, user_id: str) -> Optional[str]:
    """Look up a user's display name."""
    result = await db.execute(
        select(User.first_name, User.last_name, User.preferred_name).where(
            User.id == user_id
        )
    )
    row = result.first()
    if row:
        return format_display_name(row[0], row[1], row[2])
    return None


async def user_names_by_id(
    db: AsyncSession, organization_id: str, user_ids: Iterable[Optional[str]]
) -> dict[str, str]:
    """Display names for many members in one query, formatted as ``get_user_name`` does.

    The requests list named each assignee with its own query, one per row.
    Scoped to the organization: an assignee is validated as in-org when
    assigned, so this changes no name, but a by-id read on client-reachable
    ids belongs inside the tenant (CLAUDE.md pitfall #14).
    """
    ids = sorted({str(i) for i in user_ids if i})
    if not ids:
        return {}
    rows = await db.execute(
        select(User.id, User.first_name, User.last_name, User.preferred_name).where(
            User.id.in_(ids), User.organization_id == str(organization_id)
        )
    )
    return {
        str(user_id): format_display_name(first, last, preferred)
        for user_id, first, last, preferred in rows.all()
    }


async def apply_default_assignee(
    db: AsyncSession, event_request: EventRequest, pipeline: dict
) -> Optional[str]:
    """Auto-assign the department's default coordinator and log the action.

    Returns the assigned user id, or None when the department has not named a
    default coordinator. The caller is expected to have flushed the request so
    the activity row has an id to point at.
    """
    default_assignee: Optional[str] = pipeline.get("default_assignee_id")
    if not default_assignee:
        return None
    if not await db.scalar(
        select(User.id).where(
            User.id == default_assignee,
            User.organization_id == str(event_request.organization_id),
            User.is_active,
        )
    ):
        # The coordinator left the department: their account is now former
        # (archived, deceased, dropped, suspended), deleted, or belongs to
        # another organization. Leave the request unassigned rather than
        # pointing it at somebody who is no longer there — an unassigned
        # request is visible in the queue, one assigned to a departed member
        # is not.
        logger.warning(
            "Default event-request coordinator {} is not a current member of "
            "org {}; leaving request unassigned",
            default_assignee,
            event_request.organization_id,
        )
        return None

    event_request.assigned_to = default_assignee
    assignee_name = await get_user_name(db, default_assignee)
    db.add(
        EventRequestActivity(
            request_id=event_request.id,
            action="auto_assigned",
            notes=f"Auto-assigned to {assignee_name or 'default coordinator'}",
            details={"assigned_to": default_assignee},
        )
    )
    return default_assignee


async def feedback_link(
    db: AsyncSession, event_request: EventRequest, org: Optional[Organization]
) -> Optional[str]:
    """The status page link that asks for feedback, on a Completed request's
    email, while the department has a feedback form and none has been sent.

    The link is the requester's status link, whose token is the credential,
    as the status page already is; it goes only to the requester's address.
    """
    from app.services.outreach_feedback_service import OutreachFeedbackService

    if org is None or event_request.status != EventRequestStatus.COMPLETED:
        return None
    if not event_request.status_token:
        return None
    offered, _sent = await OutreachFeedbackService(db).status_flags(event_request, org)
    if not offered:
        return None
    return status_page_url(event_request)


def status_page_url(event_request: EventRequest) -> Optional[str]:
    """The requester's private status page, or ``None`` without a token.

    The token is the credential, so this goes only to the requester.
    """
    from app.core.config import settings as app_settings

    token = event_request.status_token
    if not token:
        return None
    base = (app_settings.FRONTEND_URL or "").rstrip("/")
    return f"{base}/event-request/status/{token}"


async def send_status_link(
    db: AsyncSession,
    event_request: EventRequest,
    org: Optional[Organization],
    actor: User,
    message: Optional[str] = None,
) -> datetime:
    """Email the requester their status link, because an organizer chose to.

    Owner decision, 2026-12-12: nothing sends the link on its own — an
    organizer may be keeping a group at arm's length — but one who decides to
    share it can, from the request page. Each send is recorded on the request
    and in its activity. Raises ``ValueError`` with the reason it cannot be
    sent; the caller commits.
    """
    from app.services.email_service import EmailService

    if not event_request.contact_email:
        raise ValueError(
            "This request has no email address. Copy the status link and "
            "share it another way."
        )
    url = status_page_url(event_request)
    if not url:
        raise ValueError("This request has no status page.")

    sent = await EmailService(organization=org).send_event_request_status_link_email(
        to_email=event_request.contact_email,
        contact_name=event_request.contact_name or "",
        outreach_type=outreach_type_label(org, event_request.outreach_type),
        status_url=url,
        event_date=(
            format_local_when(event_request.event_date, org)
            if event_request.event_date
            else ""
        ),
        message=message or "",
        db=db,
        organization_id=str(event_request.organization_id),
    )
    if not sent:
        raise ValueError(EMAIL_NOT_SENT)

    sent_at = datetime.now(timezone.utc)
    event_request.status_link_sent_at = sent_at
    db.add(
        EventRequestActivity(
            request_id=event_request.id,
            action="status_link_sent",
            notes="Emailed the requester their status link",
            performed_by=str(actor.id),
        )
    )
    return sent_at


def render_request_template(
    template: Any,
    event_request: EventRequest,
    org: Optional[Organization],
    feedback_url: Optional[str] = None,
    message: str = "",
) -> tuple[str, str, Optional[str]]:
    """Fill a department's email template for one request.

    Returns ``(subject, html_body, text_body)``. Shared by the manual send and
    the scheduled reminder so a template renders identically either way.

    The body a department writes is the message, not the whole email: it is
    always wrapped in the same shell as every other notice (masthead, accent
    tab, title card, footer), with the subject as its title and the public
    footer, since the recipient is a member of the public.

    * ``{{organization_logo_img}}`` fills with nothing. Bodies written before
      the shell put the logo at the top themselves, and the masthead now
      carries it; filling it would print the logo twice.
    * A body written as a complete HTML page is taken apart first
      (``email_theme.page_content``): only what was inside ``<body>`` is kept, and the
      page's own ``<head>`` and ``<style>`` are dropped, so every request
      email is in the house design and no document is nested in another.
    * ``{{feedback_url}}`` is the status-page link that asks for feedback, and
      ``{{feedback_link}}`` a sentence inviting it with that link. Both are
      empty unless the caller passes ``feedback_url`` — which it does only
      while ``feedback_link`` offers one (a Completed request, a feedback form
      set, nothing sent yet) — so a department can put them in any template
      and they vanish where they do not apply. Without them, a department's
      own Completed email never carried the survey the built-in one links to.
    * ``{{decline_reason}}`` and ``{{message}}`` are the coordinator's words the
      built-in email carries: why a request was declined, and the note on a
      postponement. Each is empty where it does not apply.
    """
    from app.services.email_service import wrap_email_body
    from app.services.email_theme import ACCENT_BLUE, page_content

    body = page_content(template.body_html or "")

    context = {
        "contact_name": event_request.contact_name,
        "outreach_type": outreach_type_label(org, event_request.outreach_type),
        "organization_name": event_request.organization_name or "",
        "organization_logo_img": "",
        "event_date": (
            format_local_when(event_request.event_date, org)
            if event_request.event_date
            else "TBD"
        ),
    }

    context["feedback_url"] = feedback_url or ""
    context["decline_reason"] = event_request.decline_reason or ""
    context["message"] = message

    subject = template.subject
    text = template.body_text
    for key, value in context.items():
        # EV-7: coerce to str before replace/escape — a None base-context value
        # would otherwise raise TypeError -> 500.
        safe_value = "" if value is None else str(value)
        subject = subject.replace(f"{{{{{key}}}}}", safe_value)
        body = body.replace(f"{{{{{key}}}}}", _html.escape(safe_value))
        if text:
            text = text.replace(f"{{{{{key}}}}}", safe_value)
    # Assembled here rather than escaped as a value: it is markup the
    # department did not write, around a link whose only variable part (the
    # URL) is escaped.
    body = body.replace(
        "{{feedback_link}}",
        (
            (
                "<p>How did it go? We would be glad to hear: "
                f'<a href="{_html.escape(feedback_url)}">share your feedback</a>.</p>'
            )
            if feedback_url
            else ""
        ),
    )
    subject = subject.replace("{{feedback_link}}", feedback_url or "")
    if text:
        text = text.replace(
            "{{feedback_link}}",
            (
                f"How did it go? Share your feedback: {feedback_url}"
                if feedback_url
                else ""
            ),
        )
    # The colourway of the built-in request-status notice, so every email a
    # requester receives from the department looks like one series.
    body = wrap_email_body(
        org,
        subject,
        body,
        header_color=ACCENT_BLUE,
        chip="Request update",
        footer_key="public",
    )
    return subject, body, text


async def _load_current_assignee(
    db: AsyncSession, assigned_to: str, organization_id: str
) -> Optional[User]:
    """The request's coordinator, if they are a current member of this
    department.

    A coordinator who has left keeps the assignment, and a new public request
    carries the requester's name and contact details, so it must not reach
    their inbox (pitfall #32). The organization filter is pitfall #14.
    """
    result = await db.execute(
        select(User).where(
            User.id == str(assigned_to),
            User.organization_id == str(organization_id),
            User.is_active,
        )
    )
    return result.scalar_one_or_none()


# The triggers that hand a coordinator a request they did not have.
_ASSIGNMENT_TRIGGERS = ("on_submitted", "on_assigned")


def _assignee_wording(
    trigger_key: str, status_label: str, extra_context: Optional[dict]
) -> tuple[str, str, str]:
    """``(subject heading, first sentence, closing)`` of a coordinator's email.

    Only an assignment is new to them; every other trigger is news about a
    request they already have.
    """
    if trigger_key in _ASSIGNMENT_TRIGGERS:
        return (
            "New Event Request Assigned",
            "A new event request has been assigned to you:",
            "Please review and begin processing this request. ",
        )
    if trigger_key == "days_before_event":
        return (
            "Outreach Event Coming Up",
            "An outreach event you coordinate is coming up:",
            "",
        )
    note = (extra_context or {}).get("message") or ""
    return (
        f"Event Request {status_label}",
        f"An event request you coordinate is now {status_label.lower()}"
        + (f" ({note}):" if note else ":"),
        "",
    )


async def _attached_template(
    db: AsyncSession, organization_id: str, trigger_key: str
) -> Optional[EventRequestEmailTemplate]:
    """The department's own message for a status trigger, or None.

    A trigger sends one email, so when several active templates name it the
    newest wins. ``days_before_event`` is not looked up here: which of its
    templates applies depends on the day offset, and only the reminder task
    knows that.
    """
    if trigger_key == "days_before_event":
        return None
    template: Optional[EventRequestEmailTemplate] = await db.scalar(
        select(EventRequestEmailTemplate)
        .where(
            EventRequestEmailTemplate.organization_id == organization_id,
            EventRequestEmailTemplate.trigger == trigger_key,
            EventRequestEmailTemplate.is_active.is_(True),
        )
        .order_by(
            EventRequestEmailTemplate.created_at.desc(),
            EventRequestEmailTemplate.id.desc(),
        )
        .limit(1)
    )
    return template


async def send_request_notification(
    db: AsyncSession,
    event_request: EventRequest,
    trigger_key: str,
    org: Organization,
    extra_context: Optional[dict] = None,
    template: Any = None,
    skip_requester: bool = False,
    tell_assignee: bool = False,
) -> bool:
    """
    Send email notification based on pipeline trigger settings.

    Reads trigger config from org settings, sends to requester and/or assignee
    as configured. A department's own EventRequestEmailTemplate attached to the
    trigger is sent as itself in place of the generic status email. It is looked
    up here, so every caller honours it; ``template`` is for the reminder task,
    which picks one by day offset.

    The requester is skipped when the request holds no email (a phone request
    a coordinator entered) or when ``skip_requester`` is set — a coordinator
    entering a request can decline the acknowledgement because they have just
    told the caller everything it says. The coordinator's own copy still goes.

    ``tell_assignee`` emails the coordinator whatever the trigger's
    ``notify_assignee`` says, for a change the coordinator did not make: the
    requester withdrawing.

    Returns True when the configured work completed — including "the trigger is
    switched off, so there was nothing to send". Returns False when delivery
    raised or every email attempted was refused (``send_email`` counts a
    failure rather than raising), which is what lets the scheduled reminder
    tell a real send apart from a failed one before it writes its ledger entry:
    a failure recorded as a send retires that reminder permanently.
    """
    try:
        from app.services.email_service import EmailService
        from app.services.notifications_service import NotificationsService

        pipeline = get_pipeline_settings(org)
        triggers = pipeline.get("email_triggers", {})
        trigger_config = triggers.get(trigger_key, {})

        if not trigger_config.get("enabled", False):
            return True

        email_service = EmailService(organization=org)
        notifications_service = NotificationsService(db)

        status_value = (
            event_request.status.value
            if hasattr(event_request.status, "value")
            else str(event_request.status)
        )
        status_label = STATUS_LABELS.get(status_value, status_value)
        attempted = 0
        delivered = 0

        # Notify the requester
        if (
            trigger_config.get("notify_requester", False)
            and not skip_requester
            and event_request.contact_email
        ):
            from app.models.email_template import EmailTemplateType
            from app.services.email_template_service import (
                DEFAULT_EVENT_REQUEST_STATUS_HTML,
                DEFAULT_EVENT_REQUEST_STATUS_SUBJECT,
                DEFAULT_EVENT_REQUEST_STATUS_TEXT,
            )

            org_name = org.name if org else "Department"
            event_date = (
                format_local_when(event_request.event_date, org)
                if event_request.event_date
                else ""
            )
            decline_reason = event_request.decline_reason or ""
            message = extra_context.get("message", "") if extra_context else ""

            # Build the optional blocks here rather than labelling them in the
            # template: a scheduled request has a date and no decline reason,
            # a declined one the reverse, and the recipient is a member of the
            # public who should not receive a bare "Reason:" with nothing after
            # it. Escaped at the point of assembly — every value below is
            # either department-entered or public-supplied.
            detail_rows = []
            detail_lines = []
            if event_date:
                detail_rows.append(
                    f"<p><strong>Scheduled Date:</strong> {_html.escape(event_date)}</p>"
                )
                detail_lines.append(f"Scheduled Date: {event_date}")
            if decline_reason:
                detail_rows.append(
                    f"<p><strong>Reason:</strong> {_html.escape(decline_reason)}</p>"
                )
                detail_lines.append(f"Reason: {decline_reason}")
            feedback_url = await feedback_link(db, event_request, org)
            if feedback_url:
                detail_rows.append(
                    "<p>How did it go? We would be glad to hear: "
                    f'<a href="{_html.escape(feedback_url)}">share your feedback</a>.'
                    "</p>"
                )
                detail_lines.append(
                    f"How did it go? Share your feedback: {feedback_url}"
                )

            context = {
                "contact_name": event_request.contact_name or "",
                "status_label": status_label,
                "event_date": event_date,
                "decline_reason": decline_reason,
                "message": message,
                "details_html": (
                    f'<div class="details">{"".join(detail_rows)}</div>'
                    if detail_rows
                    else ""
                ),
                "details_text": "\n".join(detail_lines),
                "message_html": (
                    f'<p style="white-space:pre-line;">{_html.escape(message)}</p>'
                    if message
                    else ""
                ),
                "closing": request_status_closing(status_value, org_name),
                "organization_name": org_name,
            }

            if template is None:
                template = await _attached_template(db, str(org.id), trigger_key)

            if template is not None:
                # The department attached this template to the trigger, so it
                # is the message — subject and HTML body included. Pouring only
                # its body_text into the generic status email discarded
                # everything an administrator actually wrote.
                rendered: Optional[tuple[str, str, Optional[str]]] = (
                    render_request_template(
                        template,
                        event_request,
                        org,
                        feedback_url=feedback_url,
                        message=message,
                    )
                )
            else:
                # _render_with_fallback loads the department's template and
                # falls back to the built-in default, escaping each destination
                # the way it needs. Hand-rolling that here previously fed each
                # value to re.sub as a replacement string, so a backslash in a
                # public contact name was read as a group reference. A
                # switched-off Event Request Status template sends nothing; a
                # template attached to the trigger above is its own choice.
                rendered = await email_service._render_unless_switched_off(
                    template_type=EmailTemplateType.EVENT_REQUEST_STATUS,
                    context=context,
                    db=db,
                    organization_id=str(org.id) if org else None,
                    default_subject=DEFAULT_EVENT_REQUEST_STATUS_SUBJECT,
                    default_html=DEFAULT_EVENT_REQUEST_STATUS_HTML,
                    default_text=DEFAULT_EVENT_REQUEST_STATUS_TEXT,
                )

            if rendered is not None:
                subject, html_body, text_body = rendered
                attempted += 1
                sent, _failed = await email_service.send_email(
                    to_emails=[event_request.contact_email],
                    subject=subject,
                    html_body=html_body,
                    text_body=text_body,
                    db=db,
                    template_type=EmailTemplateType.EVENT_REQUEST_STATUS.value,
                )
                delivered += sent

        # Notify the assigned coordinator
        if (
            tell_assignee or trigger_config.get("notify_assignee", False)
        ) and event_request.assigned_to:
            assignee = await _load_current_assignee(
                db, event_request.assigned_to, org.id
            )
            if (
                assignee
                and assignee.email
                and member_receives_email(
                    assignee.notification_preferences,
                    EmailKind.EVENT_DUTIES,
                    department_required_kinds(org),
                )
            ):
                from app.core.config import settings
                from app.services.email_service import build_email_logo_html

                outreach_label = outreach_type_label(org, event_request.outreach_type)
                e_assignee = _html.escape(
                    assignee.preferred_name or assignee.first_name or ""
                )
                e_contact = _html.escape(event_request.contact_name or "")
                e_outreach = _html.escape(outreach_label)
                e_org_name = _html.escape(event_request.organization_name or "N/A")
                _logo = build_email_logo_html(org)
                heading, lead, closing = _assignee_wording(
                    trigger_key, status_label, extra_context
                )
                subject = f"{heading} — {outreach_label}"
                e_when = (
                    _html.escape(format_local_when(event_request.event_date, org))
                    if event_request.event_date
                    else ""
                )
                when_row = f"<li><strong>Date:</strong> {e_when}</li>" if e_when else ""
                request_url = _html.escape(
                    f"{(settings.FRONTEND_URL or '').rstrip('/')}"
                    f"/events/admin/requests/{event_request.id}"
                )
                body = f"""<div style="font-family:Arial,sans-serif;max-width:600px;">
{_logo}
<p>Hello {e_assignee},</p>
<p>{_html.escape(lead)}</p>
<ul>
<li><strong>Contact:</strong> {e_contact}</li>
<li><strong>Type:</strong> {e_outreach}</li>
<li><strong>Organization:</strong> {e_org_name}</li>
{when_row}
</ul>
<p>{closing}<a href="{request_url}">Open the request</a>.</p>
</div>"""

                attempted += 1
                sent, _failed = await email_service.send_email(
                    to_emails=[assignee.email],
                    subject=subject,
                    html_body=body,
                    db=db,
                    template_type="event_request_assigned",
                )
                delivered += sent

                # Only NotificationLog's own columns: an unknown key is a
                # TypeError that log_notification swallows with a rollback, so
                # the notice went unrecorded and every object the caller held
                # was expired under it.
                await notifications_service.log_notification(
                    organization_id=org.id,
                    log_data={
                        "recipient_id": assignee.id,
                        "channel": "email",
                        "category": "events",
                        "subject": subject,
                        "message": (
                            f"New event request from {event_request.contact_name}"
                            if trigger_key in _ASSIGNMENT_TRIGGERS
                            else f"{heading}: {event_request.contact_name}"
                        ),
                    },
                )
        return attempted == 0 or delivered > 0
    except Exception as e:
        # A failed notification must not roll back an event request the public
        # already submitted — but swallowing it without a trace meant nobody
        # could tell "no assignee was notified" from "no request came in".
        logger.warning(
            "Event request notification ({}) failed for org {}: {}",
            trigger_key,
            getattr(org, "id", None),
            e,
        )
        return False


# ============================================
# Volunteer staffing — the tie-in to the shift schedule
# ============================================

# One entry per seat, the canonical stored shape for a positions column
# (CLAUDE.md pitfall #20). Every outreach seat is a plain `volunteer`: an
# open-to-all shift returns exactly the positions it defines as eligible, so a
# member signing up is not gated behind an operational rank they do not need to
# run a station tour, and capacity, coverage and the calendar read the sheet as
# the ordinary open shift it is.
#
# What the seat is *for* — tour guide, educator, facilitator — is not stored
# here. It lives on `event_requests.staffing_roles` (what the day needs) and
# `shift_assignments.outreach_role` (what one member took), because
# `shift_assignments.position` is a MySQL ENUM whose labels are rewritten to
# the ShiftPosition values at every startup.
OUTREACH_SEAT_POSITION = "volunteer"
# Distinguishes an outreach signup sheet from a duty shift at a glance on the
# calendar. Amber, matching the outreach badge on the requests board.
_OUTREACH_SHIFT_COLOR = "#b45309"


def get_outreach_roles(org: Optional[Organization]) -> list[dict[str, str]]:
    """Read the department's outreach role vocabulary, falling back to defaults."""
    defaults = _event_settings_defaults()["outreach_roles"]
    if org is None:
        return list(defaults)
    settings = (org.settings or {}).get("events", {})
    items: list[dict[str, str]] = settings.get("outreach_roles", defaults)
    return items


def outreach_role_label(org: Optional[Organization], role: Optional[str]) -> str:
    """The department's label for a role, or a humanized fallback."""
    return role_label(get_outreach_roles(org), role)


def outreach_timezone(org: Optional[Organization]):
    """The timezone an outreach sheet's calendar date is read in."""
    return _org_timezone(org)


def _org_timezone(org: Optional[Organization]):
    """The organization's tzinfo, falling back to UTC."""
    from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

    name = getattr(org, "timezone", None) or "UTC"
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return timezone.utc


def format_local_when(value: datetime, org: Optional[Organization]) -> str:
    """An event request's date as the department reads it, for an email body."""
    aware = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    return aware.astimezone(_org_timezone(org)).strftime("%B %d, %Y at %I:%M %p")


def outreach_type_label(org: Optional[Organization], outreach_type: str) -> str:
    """The department's own label for an outreach type, or a humanized fallback."""
    for entry in get_outreach_types(org):
        if isinstance(entry, dict) and entry.get("value") == outreach_type:
            return str(entry.get("label") or outreach_type)
    return outreach_type.replace("_", " ").title()


def build_staffing_positions(seat_count: int) -> list[dict]:
    """Build the canonical seat list backing an outreach signup sheet."""
    return [
        {"position": OUTREACH_SEAT_POSITION, "required": True}
        for _ in range(seat_count)
    ]


def validate_staffing_roles(
    org: Optional[Organization], roles: Any
) -> list[dict[str, Any]]:
    """Normalize requested staffing roles and check them against the department's.

    Raises ``ValueError`` for a role the department has not configured: a
    sheet asking for a "Puppeteer" nobody can select is a seat that never
    fills, and silently dropping it would understate what the day needs.
    """
    normalized = normalize_staffing_roles(roles)
    if not normalized:
        raise ValueError("Name at least one role you need help with.")

    known = {entry["value"] for entry in get_outreach_roles(org) if entry.get("value")}
    unknown = sorted({entry["role"] for entry in normalized} - known)
    if unknown:
        raise ValueError(
            list_within_detail_limit("Unknown outreach role(s): ", unknown)
        )

    seats = sum(entry["count"] for entry in normalized)
    if seats > MAX_TOTAL_SEATS:
        raise ValueError(f"A signup sheet holds at most {MAX_TOTAL_SEATS} people.")
    return normalized


async def set_required_seats(
    db: AsyncSession,
    owner: Union[EventRequest, Event],
    org: Optional[Organization],
    required: dict[str, int],
) -> list[dict[str, Any]]:
    """Change how many of each role an open signup sheet requires.

    ``owner`` is the request or event the sheet belongs to, with its row
    already locked by the caller: this reads the roles and writes them back.
    Only what the day requires changes. The seats stay, and so does everyone
    in them. Returns the stored roles (the caller commits).

    Raises ``ValueError`` with no sheet open, for a role the sheet does not
    ask for, and for more people than the role has seats.
    """
    if await get_live_staffing_shift(db, owner) is None:
        raise ValueError("Volunteer signups are not open.")
    roles = normalize_staffing_roles(owner.staffing_roles)
    labels = get_outreach_roles(org)
    unknown = sorted(set(required) - {entry["role"] for entry in roles})
    if unknown:
        raise ValueError(
            list_within_detail_limit(
                "Not on this signup sheet: ",
                [role_label(labels, name) for name in unknown],
            )
        )
    for entry in roles:
        wanted = required.get(entry["role"])
        if wanted is None:
            continue
        if wanted > entry["count"]:
            raise ValueError(
                f"{role_label(labels, entry['role'])} has {entry['count']} "
                f"seats, so {wanted} cannot be required."
            )
        entry["essential"] = wanted > 0
        entry["required"] = wanted
    owner.staffing_roles = normalize_staffing_roles(roles)
    return owner.staffing_roles


async def create_outreach_shift(
    db: AsyncSession,
    organization_id: str,
    org: Optional[Organization],
    start: datetime,
    end: Optional[datetime],
    roles: list[dict[str, Any]],
    note_lines: list[str],
    actor_id: str,
    setup_minutes: Optional[int] = None,
):
    """Create the shift members sign up on to staff an outreach event.

    Shared by a request's sheet and an event's own (owner decision,
    2026-11-20), so the two are the same kind of shift to every reader. The
    shift is ``open_to_all_members`` so the eligibility service returns its
    seats to every member — an outreach event is staffed by whoever can come,
    not by operational rank — and self-signup capacity is what caps it at the
    number of seats requested. It gets one plain ``volunteer`` seat per person;
    the caller stores ``roles`` to say which seat is which job.

    ``start`` and ``end`` are the event's own; the sheet starts
    ``setup_minutes`` earlier, when its volunteers are asked to arrive
    (owner decision, 2026-12-17).

    Returns ``(shift, error)``.
    """
    from app.services.scheduling_service import SchedulingService

    seat_count = sum(entry["count"] for entry in roles)
    tz = _org_timezone(org)
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    end = end or (start + timedelta(hours=2))
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    start = volunteer_arrival(start, setup_minutes)

    shift, error = await SchedulingService(db).create_shift(
        organization_id,
        {
            # Stored as the calendar date in the department's own timezone: an
            # evening event stamped from a UTC date lands on the following day
            # on the schedule for every negative-offset department.
            "shift_date": start.astimezone(tz).date(),
            "start_time": start,
            "end_time": end,
            "positions": build_staffing_positions(seat_count),
            "min_staffing": seat_count,
            "open_to_all_members": True,
            "is_outreach": True,
            "color": _OUTREACH_SHIFT_COLOR,
            "notes": "\n".join(note_lines),
        },
        actor_id,
    )
    if error or shift is None:
        return None, error or "Unable to create the volunteer signup shift."
    return shift, None


async def open_staffing_shift(
    db: AsyncSession,
    event_request: EventRequest,
    org: Optional[Organization],
    staffing_roles: Any,
    actor_id: str,
    notes: Optional[str] = None,
):
    """Create the shift members sign up on to cover a scheduled request.

    Returns ``(shift, error)``. ``staffing_roles`` says what the day needs by
    job ("2 tour guides, 1 educator"); it is stored on the request.
    """
    if not event_request.event_date:
        return None, "Confirm a date before opening volunteer signups."

    try:
        roles = validate_staffing_roles(org, staffing_roles)
    except ValueError as e:
        return None, str(e)
    seat_count = sum(entry["count"] for entry in roles)

    label = outreach_type_label(org, event_request.outreach_type)
    who = event_request.organization_name or event_request.contact_name
    note_lines = [f"Community outreach: {label} for {who}."]
    note_lines.append("Roles needed: " + describe_roles(org, roles))
    if notes:
        note_lines.append(notes)
    if event_request.venue_address:
        note_lines.append(f"Location: {event_request.venue_address}")

    shift, error = await create_outreach_shift(
        db,
        event_request.organization_id,
        org,
        event_request.event_date,
        event_request.event_end_date,
        roles,
        note_lines,
        actor_id,
        setup_minutes=owner_setup_minutes(event_request),
    )
    if error or shift is None:
        return None, error

    event_request.staffing_shift_id = shift.id
    event_request.staffing_roles = roles
    db.add(
        EventRequestActivity(
            request_id=event_request.id,
            action="staffing_opened",
            notes=f"Opened volunteer signups — {describe_roles(org, roles)}",
            details={
                "shift_id": shift.id,
                "staffing_roles": roles,
                "seat_count": seat_count,
            },
            performed_by=actor_id,
        )
    )
    return shift, None


def describe_roles(org: Optional[Organization], roles: Any) -> str:
    """Render staffing needs for a human: "2 x Tour Guide, 1 x Educator"."""
    labels = get_outreach_roles(org)
    return ", ".join(
        f"{entry['count']} x {role_label(labels, entry['role'])}"
        for entry in normalize_staffing_roles(roles)
    )


async def outreach_sheet_titles(
    db: AsyncSession,
    org: Optional[Organization],
    organization_id: str,
    shift_ids: Iterable[str],
) -> dict[str, str]:
    """What each outreach signup sheet is for, by shift id.

    A station tour is not a duty crew, so the schedule heads its sheet with
    the event (owner decision, 2026-11-24). A sheet a request opened is named
    by the event the request became once it has one, and until then by what
    was asked for and by whom, the same words its notes carry. A sheet an
    event opened directly is named by that event. Shared by the shift list and
    a member's own assignments so both name a sheet the same way (pitfall #29).
    """
    ids = [str(shift_id) for shift_id in shift_ids]
    if not ids:
        return {}
    titles: dict[str, str] = {}

    event_rows = await db.execute(
        select(Event.staffing_shift_id, Event.title).where(
            Event.staffing_shift_id.in_(ids),
            Event.organization_id == str(organization_id),
        )
    )
    for sheet_id, title in event_rows.all():
        titles[str(sheet_id)] = title

    request_rows = await db.execute(
        select(
            EventRequest.staffing_shift_id,
            EventRequest.event_id,
            EventRequest.outreach_type,
            EventRequest.organization_name,
            EventRequest.contact_name,
        ).where(
            EventRequest.staffing_shift_id.in_(ids),
            EventRequest.organization_id == str(organization_id),
        )
    )
    requests = request_rows.all()
    event_ids = [str(row.event_id) for row in requests if row.event_id]
    event_titles: dict[str, str] = {}
    if event_ids:
        title_rows = await db.execute(
            select(Event.id, Event.title).where(
                Event.id.in_(event_ids),
                Event.organization_id == str(organization_id),
            )
        )
        event_titles = {str(event_id): title for event_id, title in title_rows.all()}
    for row in requests:
        label = outreach_type_label(org, row.outreach_type)
        who = row.organization_name or row.contact_name
        titles[str(row.staffing_shift_id)] = (
            event_titles.get(str(row.event_id)) or f"{label} for {who}"
        )
    return titles


def released_seat_statuses() -> list[Any]:
    """Assignment statuses that no longer hold a seat on a signup sheet."""
    return _released_seat_statuses()


def _released_seat_statuses() -> list[Any]:
    """Assignment statuses that no longer hold a seat on a signup sheet.

    Shared by the sheet read (``get_staffing_state``), the seat claim and the
    requests list's summary, so a filled count means the same thing on every
    screen that shows one (CLAUDE.md pitfall #29).
    """
    from app.models.training import AssignmentStatus

    return [AssignmentStatus.CANCELLED, AssignmentStatus.DECLINED]


async def get_staffing_state(
    db: AsyncSession,
    event_request: Union[EventRequest, Event],
    org: Optional[Organization] = None,
) -> dict[str, Any]:
    """Who has signed up to cover this request, and which roles are still open.

    ``event_request`` is whichever owns the sheet: a request, or an outreach
    event that opened one directly. Both carry ``staffing_shift_id`` and
    ``staffing_roles``; only a request records a volunteer call.
    """
    from app.models.training import ShiftAssignment

    empty: dict[str, Any] = {
        "shift_id": None,
        "shift_date": None,
        "slots_total": 0,
        "essential_total": 0,
        "essential_filled": 0,
        "slots_filled": 0,
        "roles": [],
        "volunteers": [],
        "volunteer_call_sent_at": getattr(
            event_request, "volunteer_call_sent_at", None
        ),
    }
    if not event_request.staffing_shift_id:
        return empty

    # A cancelled sheet is reported as absent, the same rule
    # `open_request_staffing` and `sync_staffing_shift_date` apply. The read has
    # to agree with them or the write is unreachable: `EventRequestsTab` offers
    # "Open Signups" only while `shift_id` is null and otherwise renders the
    # sheet, so a non-null id for a cancelled shift left the coordinator looking
    # at a stood-down sheet with no way to open a replacement.
    #
    # A deleted shift answers "no sheet" for the same reason — the FK is SET
    # NULL so it is only reachable in-flight, but answering beats raising at the
    # coordinator.
    shift = await get_live_staffing_shift(db, event_request)
    if shift is None:
        return empty

    rows = await db.execute(
        select(ShiftAssignment, User)
        .join(User, User.id == ShiftAssignment.user_id)
        .where(
            ShiftAssignment.shift_id == shift.id,
            ShiftAssignment.organization_id == str(event_request.organization_id),
            ShiftAssignment.assignment_status.notin_(_released_seat_statuses()),
        )
        .order_by(ShiftAssignment.created_at)
    )

    configured = get_outreach_roles(org)
    volunteers = []
    filled_by_role: dict[str, int] = {}
    for assignment, member in rows.all():
        position = assignment.position
        status_value = assignment.assignment_status
        role = assignment.outreach_role
        if role:
            filled_by_role[role] = filled_by_role.get(role, 0) + 1
        volunteers.append(
            {
                "user_id": assignment.user_id,
                "member_name": member.display_name,
                "position": getattr(position, "value", str(position)),
                "outreach_role": role,
                "outreach_role_label": role_label(configured, role),
                "status": getattr(status_value, "value", str(status_value)),
                "assigned_at": assignment.created_at,
            }
        )

    needed = normalize_staffing_roles(event_request.staffing_roles)
    roles = [
        {
            "role": entry["role"],
            "label": role_label(configured, entry["role"]),
            "total": entry["count"],
            "filled": min(filled_by_role.get(entry["role"], 0), entry["count"]),
            "remaining": max(entry["count"] - filled_by_role.get(entry["role"], 0), 0),
            "essential": entry["essential"],
            "required": required_seats(entry),
        }
        for entry in needed
    ]
    # A role somebody holds that the sheet no longer asks for — the composition
    # was edited, or the role was dropped from settings after they signed up.
    # Reported with a total of zero rather than hidden, so the coordinator can
    # see the person is still coming and doing something.
    for role_value, count in filled_by_role.items():
        if any(entry["role"] == role_value for entry in needed):
            continue
        roles.append(
            {
                "role": role_value,
                "label": role_label(configured, role_value),
                "total": 0,
                "filled": count,
                "remaining": 0,
                # Not asked for, so nothing the day depends on.
                "essential": False,
                "required": 0,
            }
        )

    positions = shift.positions if isinstance(shift.positions, list) else []
    return {
        "shift_id": shift.id,
        "shift_date": shift.start_time,
        "slots_total": len(positions),
        "slots_filled": len(volunteers),
        # Seats the day cannot run without (owner decision, 2026-11-23): it is
        # staffed when these two match, whatever the rest hold. A role that
        # can run short counts only the part of it that is required.
        "essential_total": sum(r["required"] for r in roles),
        "essential_filled": sum(min(r["filled"], r["required"]) for r in roles),
        "roles": roles,
        "volunteers": volunteers,
        "volunteer_call_sent_at": getattr(
            event_request, "volunteer_call_sent_at", None
        ),
    }


async def staffing_counts_by_request(
    db: AsyncSession,
    organization_id: str,
    requests: Iterable[Union[EventRequest, Event]],
) -> dict[str, tuple[int, int]]:
    """``(filled, total)`` seats on each request's live signup sheet.

    Keyed by the owner's id, so it answers as well for an outreach event that
    opened a sheet directly (both carry ``staffing_shift_id``); the Outreach
    Overview passes a mix of the two.

    The requests list shows "4 of 6 signed up" on every scheduled row, and
    calling ``get_staffing_state`` once per row would cost two queries a row.
    This answers for the whole list in two, under the same rules: a cancelled
    or missing sheet is no sheet (``get_live_staffing_shift``), the total is the
    sheet's seat count, and filled counts the assignments still holding a seat.
    A request with no live sheet is absent from the result.
    """
    from app.models.training import Shift, ShiftAssignment, ShiftStatus

    shift_to_request = {
        str(r.staffing_shift_id): str(r.id) for r in requests if r.staffing_shift_id
    }
    if not shift_to_request:
        return {}

    shifts = (
        await db.execute(
            select(Shift.id, Shift.positions).where(
                Shift.id.in_(list(shift_to_request)),
                Shift.organization_id == str(organization_id),
                Shift.status != ShiftStatus.CANCELLED,
            )
        )
    ).all()
    if not shifts:
        return {}

    live_ids = [str(shift_id) for shift_id, _ in shifts]
    filled_rows = await db.execute(
        select(ShiftAssignment.shift_id, func.count())
        .where(
            ShiftAssignment.shift_id.in_(live_ids),
            ShiftAssignment.organization_id == str(organization_id),
            ShiftAssignment.assignment_status.notin_(_released_seat_statuses()),
        )
        .group_by(ShiftAssignment.shift_id)
    )
    filled = {str(shift_id): int(count) for shift_id, count in filled_rows.all()}

    counts: dict[str, tuple[int, int]] = {}
    for shift_id, positions in shifts:
        total = len(positions) if isinstance(positions, list) else 0
        counts[shift_to_request[str(shift_id)]] = (filled.get(str(shift_id), 0), total)
    return counts


async def short_notice_request_ids(
    db: AsyncSession, request_ids: Iterable[str]
) -> set[str]:
    """The requests intake flagged as arriving inside the department's lead time.

    A form submission naming a date sooner than ``min_lead_time_days`` is
    accepted and flagged rather than refused, and the flag is the
    ``lead_time_warning`` activity row intake writes. Reading that row reports
    what intake decided; recomputing ``lead_time_error`` here would move the
    badge on old requests every time the department changed its lead time.
    """
    ids = [str(i) for i in request_ids]
    if not ids:
        return set()
    rows = await db.execute(
        select(EventRequestActivity.request_id)
        .where(
            EventRequestActivity.request_id.in_(ids),
            EventRequestActivity.action == "lead_time_warning",
        )
        .distinct()
    )
    return {str(request_id) for (request_id,) in rows.all()}


async def volunteer_call_recipients(
    db: AsyncSession,
    org: Optional[Organization],
    organization_id: str,
    audience: AudienceFilter,
) -> tuple[list[str], int]:
    """Who a call for help goes to: ``(emails, skipped_opted_out)``.

    Raises ``ValueError`` when the department has volunteer calls turned off
    (the ``volunteer_call`` email trigger) or nobody is left to email. Shared
    by a request's call and an event's own sheet's call.
    """
    pipeline = get_pipeline_settings(org)
    trigger = (pipeline.get("email_triggers", {}) or {}).get("volunteer_call", {})
    if not trigger.get("enabled", True):
        raise ValueError("Volunteer call emails are turned off for this department.")
    resolved = await resolve_audience(db, org, organization_id, audience)
    if not resolved.emails:
        raise ValueError("No members are available to email about this event.")
    return list(resolved.emails), resolved.skipped_opted_out


async def email_volunteer_call(
    org: Optional[Organization],
    recipients: list[str],
    *,
    label: str,
    requester: Optional[str],
    start: datetime,
    detail_rows: list[tuple[str, str]],
    sheet_open: bool,
    message: Optional[str],
    db: AsyncSession,
    setup_minutes: Optional[int] = None,
) -> int:
    """Email a call for help on an outreach event to ``recipients``.

    Shared by a request's call (``send_volunteer_call``) and an event's own
    sheet (``event_staffing_service.send_event_volunteer_call``), so both say
    the same thing the same way. Every email names what and when; a request
    also names who it is ``requester`` for, and ``detail_rows`` follow. With
    a volunteer setup time, the email also says when volunteers arrive: "When"
    is the time the public was given, which is not when the member is needed.

    Email only, deliberately. This is a routine call for help a member acts on
    during the week, not one of the alerts in ``SmsAlert`` — see CLAUDE.md
    pitfall #18. It is also additive: it does not replace the coordinator's
    own conversations, it gives everyone the same details at once.

    Returns how many were sent. Raises ``ValueError`` when none was, so a
    caller cannot record or report a call nobody received.
    """
    from app.core.config import settings
    from app.services.email_service import EmailService, wrap_email_body

    tz = _org_timezone(org)
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    when = start.astimezone(tz).strftime("%A, %B %d, %Y at %I:%M %p")
    rows = [("What", label)]
    if requester:
        rows.append(("For", requester))
    rows.append(("When", when))
    arrival = arrival_if_earlier(start, setup_minutes)
    if arrival is not None:
        local_arrival = arrival.astimezone(tz)
        # The day as well when setting up starts the evening before.
        arrival_format = (
            "%I:%M %p"
            if local_arrival.date() == start.astimezone(tz).date()
            else "%A, %B %d at %I:%M %p"
        )
        rows.append(("Volunteers arrive", local_arrival.strftime(arrival_format)))
    rows += detail_rows
    signup_url = f"{settings.FRONTEND_URL}/scheduling?tab=open-shifts"

    details_html = "".join(
        f"<p><strong>{_html.escape(k)}:</strong> {_html.escape(v)}</p>" for k, v in rows
    )
    note_html = (
        f'<p style="white-space:pre-line;">{_html.escape(message)}</p>'
        if message
        else ""
    )
    # A member cannot sign up for a sheet that was never opened, so say what to
    # do instead of pointing them at an Open Shifts tab with nothing on it.
    action_html = (
        f'<p style="text-align:center;">'
        f'<a href="{_html.escape(signup_url)}" class="button" role="link">'
        f"Sign Up on the Schedule</a></p>"
        if sheet_open
        else (
            "<p>Reply to this email or contact the coordinator if you can help "
            "— signups will open on the schedule shortly.</p>"
        )
    )

    subject = f"Can you help? {label} — {when}"
    html_body = wrap_email_body(
        org,
        "We need help covering an outreach event",
        f"<p>The department has committed to the following community event and "
        f"is looking for members to cover it.</p>"
        f"{details_html}{note_html}{action_html}",
    )
    text_lines = [
        "The department has committed to a community event and needs help "
        "covering it.",
        "",
    ]
    text_lines += [f"{k}: {v}" for k, v in rows]
    if message:
        text_lines += ["", message]
    if sheet_open:
        text_lines += ["", f"Sign up on the schedule: {signup_url}"]
    else:
        text_lines += [
            "",
            "Contact the coordinator if you can help — signups will open on "
            "the schedule shortly.",
        ]

    email_service = EmailService(organization=org)
    sent, _failed = await email_service.send_email(
        to_emails=recipients,
        subject=subject,
        html_body=html_body,
        text_body="\n".join(text_lines),
        db=db,
        template_type="event_request_volunteer_call",
    )
    if not sent:
        raise ValueError(EMAIL_NOT_SENT)
    return sent


def volunteer_call_message(sent: int, chosen: int) -> str:
    """What the officer who sent a volunteer call is told about it."""
    message = (
        f"Volunteer call emailed to {sent} {'member' if sent == 1 else 'members'}."
    )
    if chosen > sent:
        message += f" {chosen - sent} could not be sent."
    return message


async def roles_still_needed(
    db: AsyncSession,
    owner: Union[EventRequest, Event],
    org: Optional[Organization],
) -> str:
    """The unfilled roles on a sheet, rendered for an email.

    ``owner`` is a request or an event with its own sheet. With no sheet open
    yet, the roles asked for; once every seat is taken, empty — a call for
    help that lists nothing still needed reads as a mistake.
    """
    if not owner.staffing_shift_id:
        return describe_roles(org, owner.staffing_roles)
    state = await get_staffing_state(db, owner, org)
    labels = get_outreach_roles(org)
    return ", ".join(
        f"{entry['remaining']} x {role_label(labels, entry['role'])}"
        for entry in state["roles"]
        if entry["remaining"] > 0
    )


async def send_volunteer_call(
    db: AsyncSession,
    event_request: EventRequest,
    org: Optional[Organization],
    actor: User,
    message: Optional[str] = None,
    audience: Optional[AudienceFilter] = None,
) -> dict[str, Any]:
    """Email the membership asking who can help cover a scheduled request."""
    if not event_request.event_date:
        raise ValueError("Confirm a date before asking the membership for help.")
    end = event_request.event_end_date or event_request.event_date
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    if end <= datetime.now(timezone.utc):
        raise ValueError("This event has already happened.")
    audience = audience or AudienceFilter()
    recipients, skipped = await volunteer_call_recipients(
        db, org, str(event_request.organization_id), audience
    )

    # What we are asking of them, in the words a member can picture themselves
    # doing. "We need two people" tells them nothing; "2 x Tour Guide, 1 x
    # Educator" tells them whether it is a job they can do.
    detail_rows: list[tuple[str, str]] = []
    # A sheet a postponement stood down keeps its link but takes no signups, so
    # it is no sheet here, as everywhere else that reads it.
    sheet_open = await get_live_staffing_shift(db, event_request) is not None
    still_needed = (
        await roles_still_needed(db, event_request, org)
        if sheet_open
        else describe_roles(org, event_request.staffing_roles)
    )
    if still_needed:
        detail_rows.append(("Roles needed", still_needed))
    if event_request.venue_address:
        detail_rows.append(("Where", event_request.venue_address))
    if event_request.audience_size:
        detail_rows.append(("Expected attendance", str(event_request.audience_size)))
    if event_request.age_group:
        detail_rows.append(("Audience", event_request.age_group))

    sent = await email_volunteer_call(
        org,
        recipients,
        label=outreach_type_label(org, event_request.outreach_type),
        requester=event_request.organization_name or event_request.contact_name,
        start=event_request.event_date,
        detail_rows=detail_rows,
        sheet_open=sheet_open,
        message=message,
        db=db,
        setup_minutes=owner_setup_minutes(event_request),
    )

    sent_at = datetime.now(timezone.utc)
    event_request.volunteer_call_sent_at = sent_at
    db.add(
        EventRequestActivity(
            request_id=event_request.id,
            action="volunteer_call_sent",
            notes=f"Emailed {sent} {'member' if sent == 1 else 'members'} asking for help",
            details={
                "recipients": sent,
                "skipped_opted_out": skipped,
                **audience.as_record(),
            },
            performed_by=str(actor.id),
        )
    )
    return {
        "message": volunteer_call_message(sent, len(recipients)),
        "recipients": sent,
        "skipped_opted_out": skipped,
        "volunteer_call_sent_at": sent_at,
    }


async def _lock_sheet_roles(
    db: AsyncSession, shift: Any, organization_id: str
) -> list[dict[str, Any]]:
    """The roles a signup sheet asks for, with its owner row locked.

    FOR UPDATE: a seat count and the write that follows it are a
    read-then-write. Two members claiming the last Educator seat at the
    same time both read "0 taken" and both get in, which overfills that role
    and — because the shift's generic capacity is shared across roles — can
    leave another role with no seat left to fill. Serializing on the request
    row makes the pair atomic; every claim for one sheet contends on one row.
    """
    owner: Union[EventRequest, Event, None] = await db.scalar(
        select(EventRequest)
        .where(
            EventRequest.staffing_shift_id == str(shift.id),
            EventRequest.organization_id == str(organization_id),
        )
        .with_for_update()
    )
    if owner is None:
        # A sheet an outreach event opened directly, with no request behind it
        # (owner decision, 2026-11-20). Locked the same way, on its event row.
        owner = await db.scalar(
            select(Event)
            .where(
                Event.staffing_shift_id == str(shift.id),
                Event.organization_id == str(organization_id),
            )
            .with_for_update()
        )
    return normalize_staffing_roles(owner.staffing_roles if owner else None)


async def _role_seats_taken(
    db: AsyncSession, shift: Any, organization_id: str, role: str
) -> int:
    """How many live seats one role holds on a sheet, read under a lock."""
    from app.models.training import ShiftAssignment

    return (
        await db.execute(
            select(func.count())
            .select_from(ShiftAssignment)
            .where(
                ShiftAssignment.shift_id == str(shift.id),
                ShiftAssignment.organization_id == str(organization_id),
                ShiftAssignment.outreach_role == role,
                ShiftAssignment.assignment_status.notin_(_released_seat_statuses()),
            )
            # Locking read. The owner row lock serializes the decision but
            # leaves this transaction's REPEATABLE READ snapshot in place, so
            # a plain count would still report the seats as they stood before
            # the volunteer who beat us to one committed.
            .with_for_update()
        )
    ).scalar() or 0


async def _role_has_waiters(
    db: AsyncSession, shift: Any, organization_id: str, role: str
) -> bool:
    """Whether anyone is on the waiting list for one role of a sheet."""
    from app.models.training import ShiftWaitlistEntry

    found = await db.scalar(
        select(ShiftWaitlistEntry.id)
        .where(
            ShiftWaitlistEntry.shift_id == str(shift.id),
            ShiftWaitlistEntry.organization_id == str(organization_id),
            ShiftWaitlistEntry.outreach_role == role,
        )
        .limit(1)
        # Locking read, for the reason the seat count is one: the owner lock
        # serializes the decision, the snapshot would still be stale.
        .with_for_update()
    )
    return found is not None


async def resolve_outreach_signup_role(
    db: AsyncSession,
    shift: Any,
    requested_role: Optional[str],
    organization_id: str,
    ahead_of_waitlist: bool = False,
) -> str:
    """Check a member's chosen role against the sheet, or explain why not.

    A seat in a role members are waiting for belongs to the first in line
    (2026-12-12): a freed seat is visible on the board from the moment the
    change commits, a moment before the waiting list is seated, and a tap in
    that moment would otherwise take it. ``ahead_of_waitlist`` is for the two
    callers that are not jumping the line: the waiting list seating its own
    members, and an officer assigning somebody by hand.

    Raises ``ValueError`` — the caller turns it into a 400. The role is
    required on an outreach shift and validated against the *request's*
    staffing needs rather than the department's whole vocabulary: the sheet
    asked for two tour guides and an educator, and a member taking a fourth
    seat as something nobody asked for leaves a real role unfilled.
    """
    needed = await _lock_sheet_roles(db, shift, organization_id)
    if not needed:
        # A sheet opened before roles existed, or whose request has since been
        # unlinked. Those seats are plain volunteer seats and the generic
        # capacity check already covers them.
        return ""

    org = await db.scalar(
        select(Organization).where(Organization.id == str(organization_id))
    )
    wanted = {entry["role"]: entry["count"] for entry in needed}
    labels = get_outreach_roles(org)

    if not requested_role:
        raise ValueError(
            list_within_detail_limit(
                "Choose what you would like to do: ",
                [role_label(labels, name) for name in wanted],
                ".",
            )
        )
    if requested_role not in wanted:
        raise ValueError(
            f"{role_label(labels, requested_role)} is not one of the roles "
            f"needed for this event."
        )

    taken = await _role_seats_taken(db, shift, organization_id, requested_role)
    if taken >= wanted[requested_role]:
        raise ValueError(
            f"The last {role_label(labels, requested_role)} seat was just claimed."
        )
    if not ahead_of_waitlist and await _role_has_waiters(
        db, shift, organization_id, requested_role
    ):
        raise ValueError(
            f"Members are waiting for a {role_label(labels, requested_role)} "
            f"seat, so this one goes to the first in line. Join the waiting "
            f"list to be next."
        )
    return requested_role


async def resolve_outreach_waitlist_role(
    db: AsyncSession,
    shift: Any,
    requested_role: Optional[str],
    organization_id: str,
) -> str:
    """Check the role a member wants to wait for, or explain why not.

    The mirror of ``resolve_outreach_signup_role``, under the same lock and
    from the same reads: a role can be waited for exactly when it cannot be
    signed up for, because its seats are taken or because members are already
    waiting for it. Raises ``ValueError``.
    """
    needed = await _lock_sheet_roles(db, shift, organization_id)
    if not needed:
        raise ValueError("This signup sheet has no roles, so it has no waiting list.")
    org = await db.scalar(
        select(Organization).where(Organization.id == str(organization_id))
    )
    wanted = {entry["role"]: entry["count"] for entry in needed}
    labels = get_outreach_roles(org)
    if not requested_role:
        raise ValueError(
            list_within_detail_limit(
                "Choose the role to wait for: ",
                [role_label(labels, name) for name in wanted],
                ".",
            )
        )
    if requested_role not in wanted:
        raise ValueError(
            f"{role_label(labels, requested_role)} is not one of the roles "
            f"needed for this event."
        )
    taken = await _role_seats_taken(db, shift, organization_id, requested_role)
    if taken < wanted[requested_role] and not await _role_has_waiters(
        db, shift, organization_id, requested_role
    ):
        raise ValueError(
            f"A {role_label(labels, requested_role)} seat is open. Sign up for "
            f"it instead of waiting."
        )
    return requested_role


async def sync_staffing_shift_cancelled(
    db: AsyncSession,
    event_request: EventRequest,
    actor_id: Optional[str],
    reason: Optional[str] = None,
    *,
    told_by_event: Collection[str] = (),
) -> None:
    """Cancel the signup sheet when its request is called off.

    ``told_by_event`` is what ``sync_calendar_event_cancelled`` returned for
    the same request: the volunteers the event's cancellation notice told,
    who are not told again here. Everyone else on the sheet is.

    Without this the shift stays on the schedule at its original time and keeps
    taking signups, so members can turn out for an event that no longer exists.
    ``cancel_shift`` also cancels the existing assignments and tells the crew,
    which is the part that matters to somebody who already volunteered.

    Never raises into the caller: the request has already been cancelled, and
    failing that write to report a scheduling problem would leave the pipeline
    in a worse state than the stale shift does.
    """
    if not event_request.staffing_shift_id:
        return
    from app.services.scheduling_service import SchedulingService

    try:
        _shift, error = await SchedulingService(db).cancel_shift(
            event_request.staffing_shift_id,
            event_request.organization_id,
            cancelled_by_user_id=actor_id,
            reason=reason or "The outreach event this covered was cancelled.",
            told_by_event=told_by_event,
            standing_down_for_event=True,
        )
        if error:
            logger.warning(
                "Could not cancel staffing shift {} for request {}: {}",
                event_request.staffing_shift_id,
                event_request.id,
                error,
            )
            return
        db.add(
            EventRequestActivity(
                request_id=event_request.id,
                action="staffing_cancelled",
                notes="Cancelled the volunteer signup sheet and told the crew",
                details={"shift_id": event_request.staffing_shift_id},
                performed_by=actor_id,
            )
        )
    except Exception as e:
        logger.warning(
            "Could not cancel staffing shift {} for request {}: {}",
            event_request.staffing_shift_id,
            event_request.id,
            e,
        )


#: Where a session keeps the signup sheets an event or request moved with it,
#: until the move has committed and their waiting lists can be tried.
_MOVED_SHEETS_KEY = "signup_sheets_moved_with_their_event"


def note_sheet_moved(db: AsyncSession, shift: Any, old_date: Any) -> None:
    """Remember that a sheet was carried to its event's new time.

    The sheet is moved inside the event's or request's own transaction, and a
    waiting list can only be tried against committed seats, so the retry is
    owed until that commit. Kept on the session, which every path that moves a
    sheet shares with the one that commits it, rather than handed back through
    each of them. An entry whose transaction rolled back is harmless: trying a
    line seats nobody who could not be seated anyway.
    """
    info = getattr(db, "info", None)
    if isinstance(info, dict):
        info.setdefault(_MOVED_SHEETS_KEY, []).append(
            (str(shift.id), str(shift.organization_id), old_date, shift.shift_date)
        )


async def retry_waitlists_of_moved_sheets(db: AsyncSession) -> None:
    """Try the waiting lists a committed event move may have unblocked.

    Owner decision, 2026-12-12. A member in line who holds an overlapping
    shift is passed over and keeps their place. Moving the event carries its
    sheet to a time where that overlap may be gone, and frees the old time for
    members waiting on other sheets near it, yet no seat changed, so nothing
    else tries either line. Called after the commit of every path that moves a
    sheet with its event. Never raises into the caller: the move stands
    whether or not anybody could be seated.
    """
    # isinstance: a test's stand-in session has no real ``info``.
    info = getattr(db, "info", None)
    moved = info.pop(_MOVED_SHEETS_KEY, []) if isinstance(info, dict) else []
    if not moved:
        return
    from app.services.scheduling_service import SchedulingService

    for shift_id, organization_id, old_date, new_date in moved:
        try:
            service = SchedulingService(db)
            await service._promote_sheet_waitlist(shift_id, organization_id)
            await service._promote_nearby_waitlists(
                shift_id, organization_id, near_dates=[old_date, new_date]
            )
        except Exception as e:
            logger.warning(
                "Could not try the waiting lists after moving sheet {}: {}",
                shift_id,
                e,
            )


async def sheet_owner_times(
    db: AsyncSession, shift_id: str, organization_id: str
) -> Optional[tuple[str, datetime, Optional[datetime]]]:
    """What a signup sheet's time follows, and the time that gives it.

    The start returned is the sheet's: the owner's start less its volunteer
    setup time, which is when the sheet's volunteers are asked to arrive.

    ``("event", start, end)`` when the sheet staffs a calendar event, its own
    or the one its request was scheduled as: the event is what a seat is
    recorded as an RSVP to, so its time is the one the sheet must match. A
    request's calendar entry can be edited on its own, which leaves the
    request's date behind; the entry still wins, so a sheet left behind by
    such an edit can be brought onto it. ``("event request", start, end)``
    for a request not yet on the calendar, the times
    ``sync_staffing_shift_date`` writes. None for a sheet tied to neither, or
    to a request with no confirmed date and no calendar entry.
    """
    request = await db.scalar(
        select(EventRequest).where(
            EventRequest.staffing_shift_id == str(shift_id),
            EventRequest.organization_id == str(organization_id),
        )
    )
    event = None
    if request is not None and request.event_id:
        event = await db.scalar(
            select(Event).where(
                Event.id == str(request.event_id),
                Event.organization_id == str(organization_id),
            )
        )
    if request is not None and event is None:
        if not request.event_date:
            return None
        start = request.event_date
        if start.tzinfo is None:
            start = start.replace(tzinfo=timezone.utc)
        end = request.event_end_date or (start + timedelta(hours=2))
        if end.tzinfo is None:
            end = end.replace(tzinfo=timezone.utc)
        return (
            "event request",
            volunteer_arrival(start, owner_setup_minutes(request)),
            end,
        )
    if event is None:
        event = await db.scalar(
            select(Event).where(
                Event.staffing_shift_id == str(shift_id),
                Event.organization_id == str(organization_id),
            )
        )
    if event is None:
        return None
    start = event.start_datetime
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    end = event.end_datetime
    if end is not None and end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    return "event", volunteer_arrival(start, owner_setup_minutes(event)), end


async def get_live_staffing_shift(
    db: AsyncSession, event_request: Union[EventRequest, Event]
) -> Optional[Any]:
    """The signup sheet this request is linked to, when it is still standing.

    A **cancelled** sheet is reported as absent, for the same reason
    ``schedule_request`` treats a cancelled calendar entry as absent: its
    assignments were cancelled and the crew told, and members can no longer see
    or join it. Reporting it as present is what tied a rescheduled request to a
    sheet nobody could sign up for — ``sync_staffing_shift_date`` moved the
    cancelled shift's dates without restoring its status, and
    ``open_request_staffing`` then refused to open a replacement because the
    link was non-null.
    """
    if not event_request.staffing_shift_id:
        return None
    from app.models.training import Shift, ShiftStatus

    shift = await db.scalar(
        select(Shift).where(
            Shift.id == event_request.staffing_shift_id,
            Shift.organization_id == str(event_request.organization_id),
        )
    )
    if shift is None or shift.status == ShiftStatus.CANCELLED:
        return None
    return shift


async def sync_staffing_shift_date(
    db: AsyncSession,
    event_request: EventRequest,
    org: Optional[Organization],
    actor_id: Optional[str],
) -> None:
    """Move the signup sheet when its request's confirmed date changes.

    A postponed-and-rescheduled request whose shift stayed put is worse than no
    sheet at all: the crew that signed up is booked for the old time and the new
    one has nobody. Members keep their seats — the event moved, not the roster.

    A sheet that was stood down is left alone: moving a cancelled shift's dates
    would not bring it or its assignments back, and the coordinator opens a
    fresh one instead.
    """
    if not event_request.staffing_shift_id or not event_request.event_date:
        return

    try:
        shift = await get_live_staffing_shift(db, event_request)
        if shift is None or shift.is_finalized:
            return

        tz = _org_timezone(org)
        start = event_request.event_date
        if start.tzinfo is None:
            start = start.replace(tzinfo=timezone.utc)
        end = event_request.event_end_date or (start + timedelta(hours=2))
        if end.tzinfo is None:
            end = end.replace(tzinfo=timezone.utc)
        # The sheet starts when its volunteers arrive to set up.
        start = volunteer_arrival(start, owner_setup_minutes(event_request))

        if shift.start_time == start and shift.end_time == end:
            return

        old_date = shift.shift_date
        shift.shift_date = start.astimezone(tz).date()
        shift.start_time = start
        shift.end_time = end
        note_sheet_moved(db, shift, old_date)
        db.add(
            EventRequestActivity(
                request_id=event_request.id,
                action="staffing_rescheduled",
                notes="Moved the volunteer signup sheet to the new date",
                details={
                    "shift_id": event_request.staffing_shift_id,
                    "start_time": start.isoformat(),
                },
                performed_by=actor_id,
            )
        )
    except Exception as e:
        logger.warning(
            "Could not move staffing shift {} for request {}: {}",
            event_request.staffing_shift_id,
            event_request.id,
            e,
        )


class RequestBusyError(ValueError):
    """A calendar edit met its request locked by another transaction.

    A ``ValueError`` so the event endpoints report it as they report every
    other refused edit.
    """


class RequestMoveNotAllowedError(PermissionError):
    """A calendar edit would move a request its editor may not reschedule.

    Rescheduling a request needs ``events.manage``. A training manager is
    admitted to edit a Training event without it, and an event a request was
    scheduled onto can be re-typed to Training, so an edit of that event must
    not carry the request and its signup sheet along (owner decision,
    2026-12-18). A ``PermissionError`` so the event endpoints answer 403.
    """


async def follow_calendar_event(
    db: AsyncSession,
    event: Event,
    actor_id: Optional[str],
    may_move_request: bool = True,
) -> None:
    """Carry an edit of a request's calendar entry back to the request.

    Owner decision, 2026-12-17: the calendar entry, the request's confirmed
    date and the volunteer signup sheet move together, whichever of them the
    coordinator edits. Rescheduling from the request already moved the entry
    and the sheet; an edit made on the calendar left the request and its
    sheet on the old time, and the sheet could then only be brought back by
    hand. Called inside the event's own transaction, after its fields are
    set. The request takes the entry's start, end and volunteer setup time,
    and ``sync_staffing_shift_date`` moves the sheet, where members keep
    their seats.

    The requester is not emailed from here: a calendar edit is an internal
    correction, and the coordinator tells the requester from the request.

    The request is locked with SKIP LOCKED, never waited for. The request's
    own endpoints lock the request first and the event second; this path
    holds the event and wants the request, the opposite order, so waiting
    here could leave the two waiting on each other. A request another
    transaction holds is being scheduled, postponed or having its signup
    sheet opened right now, from dates this edit is about to change, so the
    edit is refused with ``RequestBusyError`` and nothing it wrote is kept
    (the caller's transaction rolls back). A lock this transaction already
    holds, as when the request's own endpoint moves its entry, is not skipped.

    With ``may_move_request`` false (an editor without ``events.manage``), an
    edit that would change the request's date or setup time is refused with
    ``RequestMoveNotAllowedError`` and nothing it wrote is kept. An edit that
    leaves them as they are goes through.

    Apart from those two refusals it never raises into the caller, as
    ``move_event_staffing`` does not: the event edit itself must not fail
    over the request it came from.
    """
    request_id = await db.scalar(
        select(EventRequest.id)
        .where(
            EventRequest.event_id == str(event.id),
            EventRequest.organization_id == str(event.organization_id),
        )
        .order_by(EventRequest.created_at, EventRequest.id)
        .limit(1)
    )
    if request_id is None:
        return
    request = await db.scalar(
        select(EventRequest)
        .where(
            EventRequest.id == request_id,
            EventRequest.organization_id == str(event.organization_id),
        )
        .with_for_update(skip_locked=True)
    )
    if request is None:
        raise RequestBusyError(
            "The request this event came from is being changed right now. "
            "Try again in a moment."
        )
    try:

        def _aware(value: Optional[datetime]) -> Optional[datetime]:
            if value is not None and value.tzinfo is None:
                return value.replace(tzinfo=timezone.utc)
            return value

        start = _aware(event.start_datetime)
        end = _aware(event.end_datetime)
        if start is None:
            return
        # NULL, not 0, for none: the request stores what the event does.
        setup = owner_setup_minutes(event) or None
        moved = _aware(request.event_date) != start or (
            _aware(request.event_end_date) != end
        )
        setup_changed = owner_setup_minutes(request) != (setup or 0)
        if (moved or setup_changed) and not may_move_request:
            # Judged by what the edit changes, not by what it restates: the
            # form re-sends the times, and a title fix moves nothing.
            raise RequestMoveNotAllowedError(
                "This event came from a public request, so its date, time "
                "and volunteer setup time are changed by an event manager."
            )
        if moved or setup_changed:
            request.event_date = start
            request.event_end_date = end
            request.volunteer_setup_minutes = setup
            db.add(
                EventRequestActivity(
                    request_id=request.id,
                    action="rescheduled_from_calendar",
                    notes=(
                        "The calendar entry was changed; the confirmed date "
                        "and volunteer setup time follow it"
                    ),
                    details={
                        "event_id": str(event.id),
                        "event_date": start.isoformat(),
                        "event_end_date": end.isoformat() if end else None,
                        "volunteer_setup_minutes": setup or 0,
                    },
                    performed_by=actor_id,
                )
            )
        # Always: it writes nothing when the sheet is already on this time,
        # and brings back a sheet an earlier calendar edit left behind. The
        # department is read only now, so an event with no request behind it
        # (nearly every event) costs the one lookup above.
        if not request.staffing_shift_id:
            return
        org = await db.scalar(
            select(Organization).where(Organization.id == str(event.organization_id))
        )
        await sync_staffing_shift_date(db, request, org, actor_id)
    except RequestMoveNotAllowedError:
        raise
    except Exception as e:
        logger.warning(
            "Could not carry the edit of event {} back to its request: {}",
            getattr(event, "id", None),
            e,
        )


# ============================================
# Calendar event — the tie-in to the events module
# ============================================


async def get_linked_calendar_event(
    db: AsyncSession, event_request: EventRequest
) -> Optional[Any]:
    """The calendar Event this request is linked to, if there is one.

    Returned whatever its state; a caller that needs a *live* entry checks
    ``is_cancelled`` itself, because "there is no entry" and "the entry was
    stood down" lead to different decisions at every call site.

    Org-scoped even though the id was stored by this pipeline: a request row
    edited by any other path must not be able to reach another department's
    event through the link (CLAUDE.md pitfall #14a).
    """
    if not event_request.event_id:
        return None

    return await db.scalar(
        select(Event).where(
            Event.id == str(event_request.event_id),
            Event.organization_id == str(event_request.organization_id),
        )
    )


def resolve_confirmed_end(
    start: datetime,
    explicit_end: Optional[datetime],
    existing_event: Optional[Any],
    org: Optional[Organization],
) -> datetime:
    """The confirmed end for a date the coordinator just set.

    Four surfaces read a request's end — the calendar entry, the volunteer
    signup sheet, the reminder emails and the public status page — and three of
    them have their own fallback when the request carries none:
    ``open_staffing_shift`` and ``sync_staffing_shift_date`` assume two hours,
    ``sync_calendar_event_date`` preserves the linked event's own span. Left to
    themselves they answer differently for the same outreach event, so every
    path that sets a confirmed date resolves the end **here** and stores it,
    making the request the one authority (CLAUDE.md pitfall #29).

    Precedence: what the coordinator typed, then the length the linked calendar
    entry already had, then the department's default event length.
    """
    if explicit_end:
        return explicit_end
    if existing_event is not None and not getattr(
        existing_event, "is_cancelled", False
    ):
        span = existing_event.end_datetime - existing_event.start_datetime
        if span > timedelta(0):
            moment: datetime = start + span
            return moment
    return start + timedelta(minutes=event_duration_minutes(org))


async def sync_calendar_event_date(
    db: AsyncSession,
    event_request: EventRequest,
    actor_id: Optional[str],
    location_id: Optional[str] = None,
) -> Optional[str]:
    """Move the calendar event when its request's confirmed date changes.

    ``schedule_request`` puts the outreach event on the department calendar and
    nothing moved it afterwards, so a request postponed and rescheduled left the
    crew reading the old date off the calendar while the pipeline, the requester's
    email and the staffing shift all carried the new one. The calendar is the
    surface most members actually look at, which makes it the worst of the four
    to leave stale.

    Never raises into the caller, for the same reason ``sync_staffing_shift_date``
    does not: the request has already been rescheduled, and failing that write to
    report a calendar problem leaves the pipeline in a worse state than the stale
    entry does.

    **Returns a reason string when the move was refused for a reason the
    coordinator can act on**, and ``None`` when it moved or there was nothing to
    move. ``EventService.update_event`` raises ``ValueError`` for a room
    double-booking and for a finalized event — decisions, not faults — and
    swallowing those as a log line is what let a postponement commit a new date,
    move the signup sheet, and report success while the calendar stayed where it
    was. An infrastructure failure is still only logged; a caller that can turn a
    refusal into a 409 should.
    """
    if not event_request.event_id or not event_request.event_date:
        return None
    from uuid import UUID

    from app.schemas.event import EventUpdate
    from app.services.event_service import EventService

    try:
        event = await get_linked_calendar_event(db, event_request)
        if event is None or event.is_cancelled:
            return None

        start = event_request.event_date
        if start.tzinfo is None:
            start = start.replace(tzinfo=timezone.utc)
        end = event_request.event_end_date
        if end is None:
            # The coordinator set this entry's length once; moving it to another
            # date is not a reason to change it. `EventUpdate` refuses an end at
            # or before the start, so a degenerate stored window (which the
            # pre-2026-09-09 create path could produce) falls back to the
            # shipped default length rather than failing the move — the
            # organization is not loaded on this path, and a fallback for a
            # window that should not exist does not justify a query for it.
            span = event.end_datetime - event.start_datetime
            if span <= timedelta(0):
                span = timedelta(minutes=event_duration_minutes(None))
            end = start + span
        if end.tzinfo is None:
            end = end.replace(tzinfo=timezone.utc)

        # A room the coordinator picked on this save counts as a change even
        # when the times did not move: `schedule_request` stores the new
        # `event_location_id` on the request before reaching here, so returning
        # early would leave the request and its activity row naming one room
        # and the calendar entry still sitting in the old one.
        room_move = bool(location_id) and str(
            getattr(event, "location_id", None) or ""
        ) != str(location_id)
        # The volunteer setup time goes with the date (owner decision,
        # 2026-12-17): the request and its entry say the same arrival time.
        # Left out, a setup time set while rescheduling stayed on the request
        # alone, and the entry's old one was then copied back over it.
        setup = owner_setup_minutes(event_request) or None
        setup_change = owner_setup_minutes(event) != (setup or 0)
        if (
            event.start_datetime == start
            and event.end_datetime == end
            and not room_move
            and not setup_change
        ):
            return None

        # Built before the try below, not inside it: argument evaluation
        # counts as being in the block, so a malformed id would raise the same
        # ValueError the room-conflict handler is looking for and be reported
        # to the coordinator as a conflict they could act on.
        event_uuid = UUID(str(event_request.event_id))
        org_uuid = UUID(str(event_request.organization_id))
        actor_uuid = UUID(actor_id) if actor_id else None
        update_fields: dict = {"start_datetime": start, "end_datetime": end}
        # Omitted rather than sent as None when the caller named no room: an
        # update payload's absent key means "leave this alone" (CLAUDE.md
        # pitfall #1), and a postponement must not clear the room the entry
        # already had.
        if location_id:
            update_fields["location_id"] = str(location_id)
        if setup_change:
            update_fields["volunteer_setup_minutes"] = setup
        try:
            await EventService(db).update_event(
                event_id=event_uuid,
                organization_id=org_uuid,
                event_data=EventUpdate(**update_fields),
                updated_by=actor_uuid,
            )
        except ValueError as refusal:
            # Scoped to this call on purpose. A blanket `except ValueError`
            # around the whole body would also catch, say, a malformed id from
            # `UUID(...)` and report an internal fault to the coordinator as a
            # room conflict they could act on.
            logger.info(
                "Calendar event {} refused the move for request {}: {}",
                event_request.event_id,
                event_request.id,
                refusal,
            )
            return str(refusal)
        db.add(
            EventRequestActivity(
                request_id=event_request.id,
                action="calendar_event_rescheduled",
                notes=(
                    "Moved the calendar event to the new room"
                    if room_move and event.start_datetime == start
                    else "Moved the calendar event to the new date"
                ),
                details={
                    "event_id": str(event_request.event_id),
                    "start_datetime": start.isoformat(),
                    "location_id": str(location_id) if location_id else None,
                },
                performed_by=actor_id,
            )
        )
        return None
    except Exception as e:
        logger.warning(
            "Could not move calendar event {} for request {}: {}",
            event_request.event_id,
            event_request.id,
            e,
        )
        return None


async def sync_calendar_event_cancelled(
    db: AsyncSession,
    event_request: EventRequest,
    actor_id: Optional[str],
    reason: Optional[str] = None,
) -> list[str]:
    """Cancel the calendar event when its request is called off or loses its date.

    Declining, cancelling, or postponing to a date TBD already stands the
    staffing shift down; the calendar entry stayed, so the department kept an
    outreach event on its schedule for something nobody was running. The link is
    deliberately left in place afterwards — a coordinator asking "what happened
    to that school visit" is served by the cancelled event and its reason, not by
    a dangling reference to nothing.

    Returns the members the event's cancellation notice told, for the signup
    sheet's own notice to leave out; empty when the event was not cancelled
    here. Run before ``sync_staffing_shift_cancelled`` for that reason.

    Never raises into the caller, matching ``sync_staffing_shift_cancelled``.
    """
    if not event_request.event_id:
        return []
    from uuid import UUID

    from app.services.event_service import EventService

    try:
        event = await get_linked_calendar_event(db, event_request)
        if event is None or event.is_cancelled:
            return []

        events = EventService(db)
        await events.cancel_event(
            event_id=UUID(str(event_request.event_id)),
            organization_id=UUID(str(event_request.organization_id)),
            reason=reason or "The outreach event this covered was cancelled.",
            send_notifications=True,
            actor_id=actor_id,
        )
        db.add(
            EventRequestActivity(
                request_id=event_request.id,
                action="calendar_event_cancelled",
                notes="Cancelled the calendar event",
                details={"event_id": str(event_request.event_id)},
                performed_by=actor_id,
            )
        )
        return list(events.cancellation_told)
    except Exception as e:
        # An event whose attendance is already finalized refuses cancellation —
        # it happened and credited hours. Leaving it standing is correct there.
        logger.warning(
            "Could not cancel calendar event {} for request {}: {}",
            event_request.event_id,
            event_request.id,
            e,
        )
        return []


async def complete_request_for_finalized_event(
    db: AsyncSession, event: Any, actor_id: Optional[str]
) -> None:
    """Close the request an outreach event came from once its attendance is final.

    Owner decision, 2026-11-20: finalizing an event's attendance is what
    closes the outreach request it was scheduled from, so the coordinator does
    not have to come back and press Mark completed. Only a request still
    *scheduled* moves — one already completed, cancelled or postponed is left
    as its coordinator set it — so running this again changes nothing
    (pitfall #36). The requester is told as for a manual completion. Commits;
    the caller runs it after the finalize is durable and absorbs a failure.
    """
    request = await db.scalar(
        select(EventRequest)
        .where(
            EventRequest.event_id == str(event.id),
            EventRequest.organization_id == str(event.organization_id),
            EventRequest.status == EventRequestStatus.SCHEDULED,
        )
        .with_for_update()
    )
    if request is None:
        return
    request.status = EventRequestStatus.COMPLETED
    db.add(
        EventRequestActivity(
            request_id=request.id,
            action="status_changed_to_completed",
            old_status=EventRequestStatus.SCHEDULED.value,
            new_status=EventRequestStatus.COMPLETED.value,
            notes="Completed when the event's attendance was finalized",
            performed_by=str(actor_id) if actor_id else None,
        )
    )
    await db.commit()
    org = await db.scalar(
        select(Organization).where(Organization.id == str(event.organization_id))
    )
    if org is not None:
        await send_request_notification(db, request, "on_completed", org)
