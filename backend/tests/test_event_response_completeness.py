"""`_build_event_response` must name every field `EventResponse` declares.

The builder lists its arguments by hand rather than validating from the ORM
object, so a field it forgets is not an error — Pydantic fills the schema
default and the endpoint answers 200. For a boolean that default is ``False``,
which reads as "the feature is off" rather than as "nobody asked".

That is how guest check-in came to be unreachable: the column stored ``1``, the
read returned ``false``, the edit form loaded the false into its checkbox, and
saving any other change on that form wrote the false back. The feature switched
itself off, and every layer reported success.

An invariant test rather than a per-field one, because the pattern cannot
report its own omissions — the next field added to the schema has exactly the
same failure mode.
"""

import ast
from pathlib import Path

import pytest

from app.schemas.event import EventResponse

pytestmark = [pytest.mark.unit]

ENDPOINT = (
    Path(__file__).resolve().parents[1]
    / "app"
    / "api"
    / "v1"
    / "endpoints"
    / "events.py"
)

# Supplied by callers through **extra_fields, not from the Event row: these are
# per-request aggregates and per-user state, which the builder has no way to
# know. Anything else absent from the call is an omission.
CALLER_SUPPLIED = {
    "rsvp_count",
    "going_count",
    "maybe_count",
    "not_going_count",
    "user_rsvp_status",
    # Resolved from a separate user lookup on the detail endpoint only, which
    # is the one screen that names who closed the event. Its default of None
    # is the honest value everywhere else, including the rows backfilled from
    # the pre-column marker, which recorded no actor at all.
    "attendance_finalized_by_name",
    # Resolved by the same detail-endpoint lookup, and additionally gated on
    # the caller holding events.manage: most members have no reason to be told
    # who organized an event, so its default of None is the right value both on
    # every other response and for a caller who may not see it.
    "created_by_name",
    # Waitlist standing and the caller's own RSVP: per-user, not per-event, so
    # there is no Event column for the builder to read. Computed on the detail
    # endpoint from the already eager-loaded rsvps and passed in. Their default
    # of None is correct on every other response, where no single caller is
    # implied.
    "waitlist_count",
    "user_waitlist_position",
    "user_rsvp",
    # Seats taken, aggregated from the eager-loaded rsvps on the detail
    # endpoint. Like the counts above it is not an Event column.
    "occupied_seats",
    "user_waitlist_exceeds_capacity",
    "user_waitlist_held_for_guests",
    # The organizer pair's names and whether this caller may decide requests
    # and hand the event over: per-caller, resolved on the detail endpoint.
    # The ids themselves are columns and are passed by the builder.
    "organizer_name",
    "alternate_organizer_name",
    "can_manage_organizers",
    # And whether this caller may see and decide its attendance requests,
    # which adds a fallback holder a request was sent to: the same per-caller
    # resolution, detail endpoint only.
    "can_review_attendance_requests",
    # The attendance tools are decided by the same per-caller rule (events.manage,
    # training.manage on a Training event, or the organizer pair) on the
    # detail endpoint; False is the honest default everywhere else.
    "attendance_access",
    "can_correct_attendance_times",
    # Edit/close and reopen rights: events.manage / events.reopen_attendance,
    # or training.manage on a Training event. Per caller, detail endpoint only.
    "can_edit_event",
    "can_reopen_attendance",
    # Whether this caller may record a guest headcount: events.manage on an
    # outreach event that has started (guest_headcount_offered). Per caller,
    # detail endpoint only; False is the honest default elsewhere.
    "can_record_guest_headcount",
    # Whether this caller may see and open the event's volunteer signup sheet:
    # events.manage on an outreach event that is not cancelled. Per caller,
    # detail endpoint only; False is the honest default elsewhere.
    "can_staff_event",
    # Whether this caller may record CRR activities against the event:
    # crr.record or events.manage on an outreach event that is not cancelled.
    # Per caller, detail endpoint only; False is the honest default elsewhere.
    "can_record_crr",
    # The live signup sheet as this caller sees it: its roles and their own
    # seat (member_signup_sheet). Per caller, detail endpoint only; None is the
    # honest default elsewhere, where no single member is implied.
    "volunteer_signup",
    # The rest of the list card's derived fields, per caller: whether this
    # member checked in (their own RSVP row), what the event would credit (the
    # org's hour mappings) and whether the attendee list will answer them (the
    # org's roster setting and their permission). Computed on the detail
    # endpoint only; the defaults (False / None) are the honest answer on
    # create and update responses, which no member reads to check in.
    # Whether a session-attendance requirement counts this event: a lookup in
    # training_session_requirements, not an Event column. Resolved on the
    # detail endpoint (and per page on the lists); create and update responses
    # are acknowledgements the screens refetch the detail after.
    "counts_toward_attendance",
    "user_attended",
    # Whether this member has also checked out: read off their own RSVP row
    # alongside user_attended, detail endpoint only.
    "user_checked_out",
    "credited_hours",
    "hour_category_label",
    "can_view_attendees",
    # Whether this caller is on leave for the event (event_leave, owner
    # decision 2026-12-01): per caller, detail endpoint and lists only; False
    # is the honest default on create and update responses.
    "user_on_leave",
    # Whether this caller sees a private meeting from outside its audience,
    # so answers no RSVP on it: per caller, detail endpoint and lists only;
    # False is the honest default on create and update responses, which the
    # screens refetch the detail after.
    "user_outside_audience",
    # This caller's seat on the crew signup for the event's apparatus, looked
    # up per member. Detail endpoint only; None is the honest default on the
    # create and update responses, which imply no one member.
    "user_crew_seat",
}


def _builder_kwargs() -> set[str]:
    tree = ast.parse(ENDPOINT.read_text())
    fn = next(
        node
        for node in ast.walk(tree)
        if isinstance(node, ast.FunctionDef) and node.name == "_build_event_response"
    )
    call = next(
        node
        for node in ast.walk(fn)
        if isinstance(node, ast.Call)
        and getattr(node.func, "id", None) == "EventResponse"
    )
    return {kw.arg for kw in call.keywords if kw.arg}


def test_every_response_field_is_passed_explicitly():
    missing = set(EventResponse.model_fields) - _builder_kwargs() - CALLER_SUPPLIED
    assert not missing, (
        "_build_event_response does not pass these EventResponse fields, so they "
        f"silently fall back to their schema defaults: {sorted(missing)}"
    )


def test_the_guest_check_in_flags_are_among_them():
    """Named separately because they are the two that went wrong."""
    passed = _builder_kwargs()
    assert "allow_guest_check_in" in passed
    assert "guest_check_in_creates_prospect" in passed


def test_caller_supplied_names_still_exist_on_the_schema():
    """Keeps the allowlist honest if a field is renamed or dropped."""
    unknown = CALLER_SUPPLIED - set(EventResponse.model_fields)
    assert (
        not unknown
    ), f"CALLER_SUPPLIED names fields EventResponse no longer has: {sorted(unknown)}"
