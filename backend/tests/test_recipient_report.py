"""The counting rules of the recipient report, without a database."""

from datetime import datetime, timedelta, timezone

import pytest

from app.services.recipient_report_service import (
    MAX_SUBJECTS_PER_MESSAGE,
    UNTYPED_KEY,
    Delivery,
    Term,
    build_recipient_report,
    is_sensitive_message,
    shows_subjects,
)

pytestmark = [pytest.mark.unit]

UNTIL = datetime(2026, 12, 11, 12, 0, tzinfo=timezone.utc)
SINCE = UNTIL - timedelta(days=30)
NAMES = {"chief": "Rosa Alvarez", "deputy": "Mo Okafor", "ff": "Sam Whit"}


def _at(days_ago: float) -> datetime:
    return UNTIL - timedelta(days=days_ago)


def _term(user_id, position, started_days_ago, ended_days_ago=None, deleted=False):
    return Term(
        user_id=user_id,
        position_key=f"deleted:{position}" if deleted else f"pos-{position}",
        position_id=None if deleted else f"pos-{position}",
        position_name=position,
        started_at=_at(started_days_ago),
        ended_at=None if ended_days_ago is None else _at(ended_days_ago),
    )


def _report(deliveries, terms=(), labels=None, channel="email"):
    return build_recipient_report(
        channel=channel,
        days=30,
        max_days=90,
        since=SINCE,
        until=UNTIL,
        deliveries=deliveries,
        member_names=NAMES,
        terms=terms,
        labels=labels or {},
    )


def _message(report, key):
    return next(m for m in report["messages"] if m["key"] == key)


def _position(report, name):
    return next(p for p in report["positions"] if p["name"] == name)


def test_messages_are_counted_per_member_and_ordered_by_volume():
    report = _report(
        [
            Delivery("shift_decline", "chief", _at(3)),
            Delivery("shift_decline", "chief", _at(1)),
            Delivery("shift_decline", "deputy", _at(2)),
            Delivery("event_reminder", "ff", _at(5)),
        ],
        labels={"shift_decline": "Shift Decline Notice"},
    )

    assert [m["key"] for m in report["messages"]] == [
        "shift_decline",
        "event_reminder",
    ]
    decline = _message(report, "shift_decline")
    assert decline["label"] == "Shift Decline Notice"
    assert decline["total"] == 3
    assert decline["member_count"] == 2
    assert decline["last_sent_at"] == _at(1)
    assert [(r["name"], r["count"]) for r in decline["recipients"]] == [
        ("Rosa Alvarez", 2),
        ("Mo Okafor", 1),
    ]
    assert decline["recipients"][0]["last_sent_at"] == _at(1)
    assert _message(report, "event_reminder")["label"] == "Event reminder"
    assert report["total"] == 4
    assert report["member_count"] == 3


def test_an_outside_address_is_counted_and_never_listed():
    report = _report(
        [
            Delivery("storefront_receipt", None, _at(2)),
            Delivery("storefront_receipt", None, _at(1)),
            Delivery("storefront_receipt", "ff", _at(1)),
        ]
    )

    receipt = _message(report, "storefront_receipt")
    assert receipt["total"] == 3
    assert receipt["non_member_count"] == 2
    assert [r["user_id"] for r in receipt["recipients"]] == ["ff"]
    assert report["non_member_count"] == 2
    assert report["member_count"] == 1


@pytest.mark.parametrize(
    "key",
    [
        "evaluation_overdue",
        "screening_scheduled",
        "medical_screening",
        "leave_request_denied",
        "leave_request",
        "open_ended_leave_digest",
        "shift_evaluation_preceptor_link",
        "attendance_waiver_request",
        "attendance_waiver_decline_reminder",
        "training_waiver_update",
        "session_waiver_decided",
        "meeting_waiver_requested",
        "staffing_clearance",
    ],
)
def test_a_sensitive_message_is_counted_but_names_nobody(key):
    assert is_sensitive_message(key)
    report = _report(
        [
            Delivery(key, "chief", _at(2), subject="Evaluation for Sam Whit"),
            Delivery(key, "ff", _at(1), subject="Evaluation for Sam Whit"),
        ],
        terms=[_term("chief", "Chief", 400)],
    )

    message = _message(report, key)
    assert message["sensitive"] is True
    assert message["total"] == 2
    assert message["recipients"] == []
    assert message["positions"] == []
    assert message["subjects"] == []
    assert report["hidden_count"] == 2
    # Still part of the department's total, and of how many members were reached.
    assert report["total"] == 2
    assert report["member_count"] == 2
    # Under one holder, a position's count would name the member after all.
    chief = _position(report, "Chief")
    assert chief["total"] == 0
    assert chief["messages"] == []


@pytest.mark.parametrize(
    "key", ["shift_decline", "event_reminder", "member_dropped", "history_clearance"]
)
def test_an_ordinary_message_is_not_sensitive(key):
    assert not is_sensitive_message(key)


def test_a_position_is_credited_only_while_the_member_held_it():
    # The deputy was Chief until ten days ago; Rosa has been Chief since.
    terms = [
        _term("deputy", "Chief", 400, ended_days_ago=10),
        _term("chief", "Chief", 10),
        _term("deputy", "Deputy Chief", 10),
    ]
    report = _report(
        [
            Delivery("shift_decline", "deputy", _at(20)),
            Delivery("shift_decline", "deputy", _at(15)),
            Delivery("shift_decline", "deputy", _at(5)),
            Delivery("shift_decline", "chief", _at(5)),
            # Sent before Rosa held any position.
            Delivery("shift_decline", "chief", _at(25)),
        ],
        terms=terms,
    )

    chief = _position(report, "Chief")
    assert chief["total"] == 3
    assert chief["holders"] == [{"user_id": "chief", "name": "Rosa Alvarez"}]
    assert chief["members"] == [
        {"user_id": "deputy", "name": "Mo Okafor", "count": 2, "current": False},
        {"user_id": "chief", "name": "Rosa Alvarez", "count": 1, "current": True},
    ]
    assert [(m["key"], m["count"]) for m in chief["messages"]] == [("shift_decline", 3)]
    assert chief["messages"][0]["last_sent_at"] == _at(5)
    assert _position(report, "Deputy Chief")["total"] == 1

    decline = _message(report, "shift_decline")
    assert [(p["name"], p["count"]) for p in decline["positions"]] == [
        ("Chief", 3),
        ("Deputy Chief", 1),
    ]
    # The member list shows the positions held today, not at the time.
    by_user = {r["user_id"]: r["positions"] for r in decline["recipients"]}
    assert by_user == {"deputy": ["Deputy Chief"], "chief": ["Chief"]}


def test_a_held_position_that_received_nothing_is_still_listed():
    report = _report(
        [Delivery("event_reminder", "ff", _at(1))],
        terms=[_term("chief", "Chief", 400)],
    )

    chief = _position(report, "Chief")
    assert chief["total"] == 0
    assert chief["holders"] == [{"user_id": "chief", "name": "Rosa Alvarez"}]


def test_a_deleted_position_keeps_its_name_and_has_no_holders():
    report = _report(
        [Delivery("shift_decline", "ff", _at(20))],
        terms=[_term("ff", "Safety Officer", 400, ended_days_ago=10, deleted=True)],
    )

    safety = _position(report, "Safety Officer")
    assert safety["position_id"] is None
    assert safety["holders"] == []
    assert safety["total"] == 1


def test_untyped_sends_get_a_row_named_for_the_channel():
    email = _report([Delivery(UNTYPED_KEY, "ff", _at(1))])
    in_app = _report([Delivery(UNTYPED_KEY, "ff", _at(1))], channel="in_app")

    assert _message(email, UNTYPED_KEY)["label"] == "Other emails (no template)"
    assert _message(in_app, UNTYPED_KEY)["label"] == "Other notifications (no category)"


def test_subjects_are_listed_by_count_and_cut_off():
    deliveries = [
        Delivery("shift_reminder", "ff", _at(1), subject="Shift tomorrow"),
        Delivery("shift_reminder", "chief", _at(1), subject="Shift tomorrow"),
    ] + [
        Delivery("shift_reminder", "ff", _at(2), subject=f"Shift on day {n:02d}")
        for n in range(MAX_SUBJECTS_PER_MESSAGE + 5)
    ]
    report = _report(deliveries, channel="in_app")

    subjects = _message(report, "shift_reminder")["subjects"]
    assert len(subjects) == MAX_SUBJECTS_PER_MESSAGE
    assert subjects[0] == {"subject": "Shift tomorrow", "count": 2}


def test_a_member_row_that_no_longer_exists_reads_as_a_former_member():
    report = _report([Delivery("shift_decline", "gone", _at(1))])

    assert _message(report, "shift_decline")["recipients"][0]["name"] == "Former member"


def test_nothing_sent_is_an_empty_report():
    report = _report([])

    assert report["total"] == 0
    assert report["messages"] == []
    assert report["positions"] == []


@pytest.mark.parametrize(
    "key",
    [
        # Each of these writes a member's name or a record's own text into
        # its subject.
        "action_items",
        "member_archived",
        "prospect_inactivity",
        "training_submission",
        "election_nomination",
        "pledge_reminder",
        # A category nobody has decided on, and a notification with none.
        "a_category_added_next_year",
        UNTYPED_KEY,
    ],
)
def test_subjects_are_hidden_unless_the_category_is_known_to_be_safe(key):
    assert not shows_subjects(key)
    report = _report(
        [
            Delivery(key, "chief", _at(2), subject="Member archived: Sam Whit"),
            Delivery(key, "ff", _at(1), subject="Member archived: Sam Whit"),
        ],
        terms=[_term("chief", "Chief", 400)],
        channel="in_app",
    )

    message = _message(report, key)
    assert message["subjects"] == []
    assert message["subjects_hidden"] is True
    # Only the subject lines go: the tab still says who gets the message.
    assert message["sensitive"] is False
    assert [r["user_id"] for r in message["recipients"]] == ["chief", "ff"]
    assert [p["name"] for p in message["positions"]] == ["Chief"]
    assert report["hidden_count"] == 0
    assert _position(report, "Chief")["total"] == 1


def test_a_safe_category_lists_its_subjects():
    assert shows_subjects("shift_decline")
    report = _report(
        [Delivery("shift_decline", "ff", _at(1), subject="Shift Coverage Needed")],
        channel="in_app",
    )

    message = _message(report, "shift_decline")
    assert message["subjects"] == [{"subject": "Shift Coverage Needed", "count": 1}]
    assert message["subjects_hidden"] is False


def test_an_email_row_never_claims_hidden_subjects():
    # The email view lists no subject lines at all, so there is nothing to
    # report as held back.
    report = _report([Delivery("member_archived", "ff", _at(1))])

    assert _message(report, "member_archived")["subjects_hidden"] is False


def test_a_sensitive_message_does_not_also_report_hidden_subjects():
    report = _report(
        [Delivery("leave_request", "ff", _at(1), subject="Leave request")],
        channel="in_app",
    )

    message = _message(report, "leave_request")
    assert message["sensitive"] is True
    assert message["subjects_hidden"] is False


@pytest.mark.parametrize(
    "key",
    [
        "attendance_request",
        "attendance_request_update",
        "department_message",
        "event_headcount",
        "event_reminder",
        "event_transfer",
        "event_unfilled_roles",
        "event_validation",
        "events",
        "series_end_reminder",
    ],
)
def test_an_event_or_department_message_title_is_listed(key):
    # Owner decision, 2026-12-22: a title somebody typed for an event or a
    # department message is shown.
    assert shows_subjects(key)
    report = _report(
        [Delivery(key, "ff", _at(1), subject="Reminder: Live burn drill")],
        channel="in_app",
    )

    message = _message(report, key)
    assert message["subjects"] == [{"subject": "Reminder: Live burn drill", "count": 1}]
    assert message["subjects_hidden"] is False
