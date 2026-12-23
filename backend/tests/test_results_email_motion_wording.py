"""The close report reads an Approve/Deny item as a motion, not a race.

``_build_results_tables`` labelled every winning row "Elected", so a motion
that carried printed "Approve — ELECTED" and one that failed printed
"Deny — ELECTED". The results screen marks the row with the most votes
"Winner", and the minutes record a motion as Passed or Failed; the report now
does the same. Whether the motion passed is the Approve row's ``is_winner``,
the rule the membership package sync applies (ELEC2-13).

DB mocked; no MySQL.
"""

from unittest.mock import MagicMock
from uuid import uuid4

import pytest

from app.schemas.election import CandidateResult, ElectionResults, PositionResults
from app.services.election_service import ElectionService

pytestmark = pytest.mark.unit


def _row(name, votes, pct, *, winner=False, tied=False):
    return CandidateResult(
        candidate_id=uuid4(),
        candidate_name=name,
        position="motion_1",
        vote_count=votes,
        percentage=pct,
        is_winner=winner,
        is_tied=tied,
    )


def _results(rows, vote_type="approval", tie_policy="co_winners"):
    return ElectionResults(
        election_id=uuid4(),
        election_title="Bylaw Vote",
        status="closed",
        total_votes=sum(r.vote_count for r in rows),
        total_eligible_voters=20,
        voter_turnout_percentage=50.0,
        results_by_position=[
            PositionResults(
                position="motion_1",
                label="Adopt the bylaw amendment",
                ballot_item_id="motion_1",
                vote_type=vote_type,
                total_votes=sum(r.vote_count for r in rows),
                candidates=rows,
                is_tie=any(r.is_tied for r in rows),
            )
        ],
        overall_results=[],
        tie_policy=tie_policy,
    )


def _tables(results):
    return ElectionService(MagicMock())._build_results_tables(results)


class TestMotionWording:
    def test_carried_motion_reads_passed_not_elected(self):
        html_out, text_out = _tables(
            _results([_row("Approve", 7, 70.0, winner=True), _row("Deny", 3, 30.0)])
        )
        assert "Elected" not in html_out
        assert "ELECTED" not in text_out
        assert "Motion passed" in html_out
        assert "  Motion passed" in text_out.splitlines()
        assert "Approve — 7 votes (70%) — WINNER" in text_out

    def test_defeated_motion_reads_failed(self):
        html_out, text_out = _tables(
            _results([_row("Deny", 6, 60.0, winner=True), _row("Approve", 4, 40.0)])
        )
        assert "Elected" not in html_out
        assert "ELECTED" not in text_out
        assert "Motion failed" in html_out
        assert "  Motion failed" in text_out.splitlines()
        assert "Motion passed" not in text_out

    def test_motion_short_of_its_bar_reads_failed(self):
        """A supermajority Approve can lead and still not carry."""
        _html, text_out = _tables(
            _results([_row("Approve", 6, 60.0), _row("Deny", 4, 40.0)])
        )
        assert "  Motion failed" in text_out.splitlines()

    @pytest.mark.parametrize("policy", ["runoff", "revote", "chair_decides"])
    def test_a_tied_motion_fails_whatever_the_tie_policy(self, policy):
        _html, text_out = _tables(
            _results(
                [
                    _row("Approve", 5, 50.0, tied=True),
                    _row("Deny", 5, 50.0, tied=True),
                ],
                tie_policy=policy,
            )
        )
        assert "  Motion failed" in text_out.splitlines()
        assert "Tie — the motion fails; a tied question does not carry" in text_out
        assert "resolved by" not in text_out

    def test_candidate_race_still_reads_elected(self):
        _html, text_out = _tables(
            _results(
                [_row("Jane Doe", 7, 70.0, winner=True), _row("Sam Roe", 3, 30.0)],
                vote_type="candidate_selection",
            )
        )
        assert "Jane Doe — 7 votes (70%) — ELECTED" in text_out
        assert "Motion" not in text_out


class TestTheShareIsPrintedAsShown:
    """The report printed each share to one decimal, so a share cut to 66.99
    (136 of 203) read 67.0% beside a motion that failed a 67% bar. It now
    prints the two-decimal share the results screen shows."""

    def test_a_share_just_under_the_bar_is_not_rounded_onto_it(self):
        html_out, text_out = _tables(
            _results([_row("Deny", 67, 33.0, winner=True), _row("Approve", 136, 66.99)])
        )
        assert "66.99%" in html_out
        assert "Approve — 136 votes (66.99%)" in text_out
        assert "67.0%" not in html_out + text_out
