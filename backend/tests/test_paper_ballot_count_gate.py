"""A bar is not cleared on paper ballots nobody has counted.

In an approval or multi-seat contest the share a candidate needs is taken
over ballots, not marks, and a paper batch holds only marks: without the
officer's count of sheets the tally estimates the ballots from the largest
candidate tally, a lower bound. Graded over a lower bound a candidate's
share is overstated, so a majority, two-thirds or percentage bar could be
awarded that the box did not give (owner decision: require the ballot
count). Until every paper batch in the contest carries its count, nobody
clears such a bar; most_votes and a vote-count threshold are unaffected.

DB mocked; no MySQL.
"""

import uuid
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from pypdf import PdfReader

from app.schemas.election import CandidateResult, ElectionResults, PositionResults
from app.services.election_service import ElectionService
from app.utils.certified_results_pdf import render_certified_results_pdf

pytestmark = pytest.mark.unit

_IDS: dict = {}


def _id(name: str) -> str:
    return _IDS.setdefault(name, str(uuid.uuid4()))


def _election(**overrides):
    base = dict(
        seats_per_position=1,
        max_votes_per_position=3,
        voting_method="approval",
        victory_condition="majority",
        victory_percentage=None,
        victory_threshold=None,
        tie_policy="co_winners",
        ballot_items=[],
    )
    base.update(overrides)
    return SimpleNamespace(**base)


def _candidates(*names):
    return [SimpleNamespace(id=_id(n), name=n, position="Board") for n in names]


def _paper(batch="b1", **counts):
    """Paper marks: one row per mark, no voter identity."""
    return [
        SimpleNamespace(
            candidate_id=_id(name),
            position="Board",
            voter_hash=None,
            voter_id=None,
            is_manual=True,
            manual_batch_id=batch,
            paper_ballot_id=None,
        )
        for name, n in counts.items()
        for _ in range(n)
    ]


async def _winners(election, votes, recorded=None):
    service = ElectionService(db=None)
    results = await service._calculate_candidate_results(
        _candidates("Alex", "Blair"),
        votes,
        election,
        total_eligible=40,
        recorded_ballots=recorded,
    )
    return {r.candidate_name for r in results if r.is_winner}


# Ten sheets in the box: Alex marked on 6, Blair on 5. Uncounted, the tally
# estimates 6 ballots and grades Alex at 100% and Blair at 83%.
BOX = dict(Alex=6, Blair=5)


async def test_no_majority_on_an_uncounted_paper_batch():
    assert await _winners(_election(), _paper(**BOX)) == set()


async def test_the_count_entered_decides_it():
    assert await _winners(_election(), _paper(**BOX), {"b1": 10}) == {"Alex"}


async def test_one_uncounted_batch_among_counted_ones_still_holds_it():
    votes = _paper("b1", **BOX) + _paper("b2", Alex=1)
    assert await _winners(_election(), votes, {"b1": 10}) == set()


@pytest.mark.parametrize(
    "rule",
    [
        dict(victory_condition="two_thirds"),
        dict(victory_condition="supermajority", victory_percentage=60),
        dict(victory_condition="threshold", victory_percentage=50),
    ],
)
async def test_every_share_bar_waits(rule):
    assert await _winners(_election(**rule), _paper(**BOX)) == set()


async def test_most_votes_needs_no_count():
    election = _election(victory_condition="most_votes")
    assert await _winners(election, _paper(**BOX)) == {"Alex"}


async def test_a_vote_count_threshold_needs_no_count():
    election = _election(victory_condition="threshold", victory_threshold=5)
    assert await _winners(election, _paper(**BOX)) == {"Alex"}


async def test_a_single_choice_race_is_unaffected():
    """One mark per sheet: the marks are the ballots, nothing is estimated."""
    election = _election(voting_method="simple_majority", max_votes_per_position=1)
    assert await _winners(election, _paper(Alex=6, Blair=4)) == {"Alex"}


async def test_the_contest_reports_why_it_has_no_winner():
    service = ElectionService(db=None)
    assert service._contest_awaits_ballot_count(_election(), None, _paper(**BOX), {})
    assert not service._contest_awaits_ballot_count(
        _election(), None, _paper(**BOX), {"b1": 10}
    )


def _report_results(vote_type="candidate_selection"):
    rows = [
        CandidateResult(
            candidate_id=uuid.uuid4(),
            candidate_name=name,
            position="Board",
            vote_count=n,
            percentage=0.0,
            is_winner=False,
        )
        for name, n in (("Approve", 6), ("Deny", 5))
    ]
    return ElectionResults(
        election_id=uuid.uuid4(),
        election_title="Meeting",
        status="closed",
        total_votes=11,
        total_eligible_voters=40,
        voter_turnout_percentage=15.0,
        results_by_position=[
            PositionResults(
                position="Board",
                vote_type=vote_type,
                total_votes=11,
                candidates=rows,
                awaiting_ballot_count=True,
            )
        ],
        overall_results=[],
        tie_policy="co_winners",
    )


def test_close_report_says_the_count_is_missing():
    svc = ElectionService(MagicMock())
    html_table, text_table = svc._build_results_tables(_report_results("approval"))
    assert "paper ballots cast" in text_table
    assert "Motion failed" not in text_table
    assert "paper ballots cast" in html_table


def test_certified_pdf_says_the_count_is_missing():
    pdf = render_certified_results_pdf(
        {
            "election": {
                "title": "Meeting",
                "closed_display": "2026-12-16 21:00",
                "closed_by_display": "Alice Anderson",
                "tie_policy": "co_winners",
            },
            "results": _report_results().model_dump(mode="json"),
            "stats": {"electronic_votes": 0, "manual_votes": 11},
            "batches": [],
        },
        {"org_name": "Test FD", "generated_at": "today"},
    )
    reader = PdfReader(BytesIO(pdf.getvalue()))
    flat = " ".join(" ".join(p.extract_text() for p in reader.pages).split())
    assert "paper ballots cast" in flat
