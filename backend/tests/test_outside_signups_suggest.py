"""The guess at where another application keeps its event sign-ups."""

import pytest

from app.services.integration_services.outside_database import ForeignKey
from app.services.outside_signups_suggest import suggest_signups_mapping
from tests.test_outside_hours_mapping import MEMBERS, _table

pytestmark = pytest.mark.unit

EVENTS = _table(
    "events",
    ("id", "int"),
    ("title", "varchar"),
    ("starts_at", "datetime"),
    ("ends_at", "datetime"),
)


def test_declared_links():
    signups = _table(
        "event_signups",
        ("id", "int"),
        ("what", "int"),
        ("who", "int"),
        ("answer", "varchar"),
    )
    guess = suggest_signups_mapping(
        [EVENTS, MEMBERS, signups],
        [
            ForeignKey("event_signups", "what", "events", "id"),
            ForeignKey("event_signups", "who", "members", "id"),
        ],
    )
    assert guess is not None
    assert {key: guess[key] for key in guess if guess[key] is not None} == {
        **{
            "table": "event_signups",
            "id_column": "id",
            "event_column": "what",
            "event_table": "events",
            "event_key": "id",
            "event_title_column": "title",
            "event_start_column": "starts_at",
            "link_column": "who",
            "member_table": "members",
            "member_key": "id",
            "answer_column": "answer",
        },
        **{
            key: guess[key]
            for key in ("membership_number", "first_name", "last_name", "email")
            if guess[key]
        },
    }
    assert guess["membership_number"] == "badge"


def test_the_sign_up_table_wins_over_another_that_names_events():
    photos = _table("EventPhotos", ("id", "int"), ("eventId", "int"), ("userId", "int"))
    rsvps = _table("Rsvps", ("id", "int"), ("eventId", "int"), ("memberId", "int"))
    guess = suggest_signups_mapping([EVENTS, MEMBERS, photos, rsvps], [])
    assert guess is not None
    assert (guess["table"], guess["event_column"], guess["link_column"]) == (
        "Rsvps",
        "eventId",
        "memberId",
    )
    assert guess["answer_column"] is None


def test_nothing_like_sign_ups():
    assert suggest_signups_mapping([EVENTS, MEMBERS], []) is None
