"""iCalendar lines are folded at 75 octets (app review B26, PP8-2).

RFC 5545 3.1: "Lines of text SHOULD NOT be longer than 75 octets, excluding
the line break", and a longer one is folded by a CRLF followed by a single
space, which a reader removes before parsing. The feeds wrote every property
on one line however long, so an event description of a few paragraphs became
a line of thousands of octets. Most calendar clients accept that; strict ones
(and some mail gateways handling the next-meeting attachment) truncate or
reject it.

Folding is by octet, not character, and never splits a multi-byte UTF-8
sequence: a reader that decodes each physical line would otherwise see an
invalid byte sequence.
"""

from datetime import datetime, timezone

import pytest

from app.services.integration_services.ical_service import generate_ical_feed

pytestmark = pytest.mark.unit

_LIMIT = 75

_START = datetime(2026, 12, 10, 18, 0, tzinfo=timezone.utc)
_END = datetime(2026, 12, 10, 20, 0, tzinfo=timezone.utc)


def _feed(description: str, title: str = "Open house") -> str:
    return generate_ical_feed(
        [
            {
                "id": "00000000-0000-0000-0000-000000000001",
                "title": title,
                "description": description,
                "start_time": _START,
                "end_time": _END,
            }
        ],
        org_name="Test FD",
    )


def _unfold(feed: str) -> list[str]:
    return feed.replace("\r\n ", "").split("\r\n")


@pytest.mark.parametrize(
    "description",
    [
        "Bring the family. " * 40,
        "Café, crêpes et sécurité incendie; " * 20,
        "火災予防の日 " * 60,
        "\U0001f692 engine tour " * 30,
        "x" * 75,
        "x" * 1000,
    ],
)
def test_no_line_is_longer_than_75_octets(description):
    for line in _feed(description).split("\r\n"):
        assert len(line.encode("utf-8")) <= _LIMIT, line


@pytest.mark.parametrize(
    "description",
    [
        "Café, crêpes et sécurité incendie; " * 20,
        "火災予防の日 " * 60,
        "\U0001f692 engine tour " * 30,
    ],
)
def test_a_fold_never_splits_a_character(description):
    for line in _feed(description).split("\r\n"):
        # Each physical line on its own is valid UTF-8.
        line.encode("utf-8").decode("utf-8", errors="strict")
    folded = _feed(description).encode("utf-8")
    for physical in folded.split(b"\r\n"):
        physical.decode("utf-8", errors="strict")


def test_unfolding_gives_back_the_property_unchanged():
    description = "Bring the family, and a friend; " * 30
    unfolded = _unfold(_feed(description))
    expected = "DESCRIPTION:" + description.replace(",", "\\,").replace(";", "\\;")
    assert expected in unfolded


def test_a_continuation_line_starts_with_one_space():
    lines = _feed("y" * 400).split("\r\n")
    start = next(i for i, line in enumerate(lines) if line.startswith("DESCRIPTION:"))
    assert len(lines[start].encode("utf-8")) == _LIMIT
    continuation = lines[start + 1]
    assert continuation.startswith(" ")
    assert not continuation.startswith("  ")


def test_a_short_line_is_not_folded():
    feed = _feed("Short.")
    assert "\r\nDESCRIPTION:Short.\r\n" in feed
    assert "\r\n " not in feed


def test_a_line_of_exactly_75_octets_is_not_folded():
    # "SUMMARY:" is 8 octets, so a 67-octet title makes a 75-octet line.
    feed = _feed("Short.", title="t" * 67)
    assert "\r\nSUMMARY:" + "t" * 67 + "\r\n" in feed
    assert "\r\n " not in feed
