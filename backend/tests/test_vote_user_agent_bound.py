"""A vote's recorded User-Agent fits its column (app review B24, CI2-7).

``Vote.user_agent`` is ``String(500)`` and every ballot path stores the
browser's header as sent. Under MySQL's strict ``sql_mode`` (the default) a
longer header fails the insert with 1406 "Data too long", so the member's
ballot was refused with a 500 and not recorded. The header is audit context,
not the ballot, so the model keeps what fits.
"""

import pytest

from app.models.election import Vote

pytestmark = pytest.mark.unit

WIDTH = Vote.__table__.c.user_agent.type.length


def test_the_column_is_bounded():
    assert WIDTH == 500


def test_a_longer_header_is_cut_to_the_column():
    vote = Vote(user_agent="a" * (WIDTH + 100))
    assert vote.user_agent == "a" * WIDTH


def test_a_header_that_fits_is_kept_whole():
    header = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"
    assert Vote(user_agent=header).user_agent == header


def test_assignment_after_construction_is_cut_too():
    vote = Vote()
    vote.user_agent = "b" * (WIDTH + 1)
    assert vote.user_agent == "b" * WIDTH


def test_no_header_stays_none():
    assert Vote(user_agent=None).user_agent is None
