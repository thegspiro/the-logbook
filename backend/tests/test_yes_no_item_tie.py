"""A tied Yes/No item does not carry, whatever the tie policy.

``co_winners`` seats every candidate tied for a seat, which is right for an
officer race and wrong for a question: Approve and Deny tied both came back
``is_winner``, and ``_sync_package_statuses`` read the winning Approve row as
an elected applicant. An even split on a motion fails. Reachable once a
membership vote stage's "Most Votes" rule reaches its ballot item.

DB mocked; no MySQL.
"""

from io import BytesIO
from types import SimpleNamespace
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from pypdf import PdfReader

from app.schemas.election import CandidateResult, ElectionResults, PositionResults
from app.services.election_service import ElectionService
from app.utils.certified_results_pdf import render_certified_results_pdf

pytestmark = pytest.mark.unit


def _candidate(name):
    return SimpleNamespace(id=str(uuid4()), name=name, position="item-1")


def _election():
    return SimpleNamespace(
        voting_method="simple_majority",
        victory_condition="most_votes",
        anonymous_voting=False,
        victory_percentage=None,
        victory_threshold=None,
        tie_policy="co_winners",
        seats_per_position=1,
    )


def _votes(*pairs):
    return [
        SimpleNamespace(
            candidate_id=cand.id, voter_hash=str(uuid4()), voter_id=str(uuid4())
        )
        for cand, count in pairs
        for _ in range(count)
    ]


async def _tally(candidates, votes, item):
    svc = ElectionService(MagicMock())
    return await svc._calculate_candidate_results(
        candidates, votes, _election(), total_eligible=len(votes), item=item
    )


YES_NO_ITEM = {"id": "item-1", "vote_type": "approval", "victory_condition": None}


async def test_a_tied_yes_no_item_elects_nobody():
    approve, deny = _candidate("Approve"), _candidate("Deny")
    results = await _tally(
        [approve, deny], _votes((approve, 3), (deny, 3)), YES_NO_ITEM
    )
    assert [r.is_winner for r in results] == [False, False]
    assert all(r.is_tied for r in results)


async def test_an_untied_yes_no_item_still_carries():
    approve, deny = _candidate("Approve"), _candidate("Deny")
    results = await _tally(
        [approve, deny], _votes((approve, 4), (deny, 3)), YES_NO_ITEM
    )
    winners = [r.candidate_name for r in results if r.is_winner]
    assert winners == ["Approve"]


async def test_a_tied_candidate_race_still_seats_co_winners():
    a, b = _candidate("A"), _candidate("B")
    results = await _tally([a, b], _votes((a, 2), (b, 2)), None)
    assert all(r.is_winner for r in results)


# --- The close report and certified PDF say the question failed ------------


def _row(name):
    return CandidateResult(
        candidate_id=uuid4(),
        candidate_name=name,
        position="item-1",
        vote_count=3,
        percentage=50.0,
        is_winner=False,
        is_tied=True,
    )


def _tied_motion_results():
    rows = [_row("Approve"), _row("Deny")]
    return ElectionResults(
        election_id=uuid4(),
        election_title="Membership Vote",
        status="closed",
        total_votes=6,
        total_eligible_voters=10,
        voter_turnout_percentage=60.0,
        results_by_position=[
            PositionResults(
                position="item-1",
                label="Approve Pat Quinn for Regular Membership",
                ballot_item_id="item-1",
                vote_type="approval",
                total_votes=6,
                candidates=rows,
                is_tie=True,
            )
        ],
        overall_results=[],
        tie_policy="co_winners",
    )


def test_close_report_says_a_tied_motion_failed():
    svc = ElectionService(MagicMock())
    html_table, text_table = svc._build_results_tables(_tied_motion_results())
    assert "co-winners" not in text_table
    assert "Tie — the motion fails" in text_table
    assert "Motion failed" in text_table
    assert "Motion failed" in html_table


@pytest.mark.parametrize("policy", ["co_winners", "runoff", "revote", "chair_decides"])
def test_certified_pdf_says_a_tied_motion_failed(policy):
    results = _tied_motion_results().model_dump(mode="json")
    pdf = render_certified_results_pdf(
        {
            "election": {
                "title": "Membership Vote",
                "closed_display": "2026-12-16 21:00",
                "closed_by_display": "Alice Anderson",
                "tie_policy": policy,
            },
            "results": results,
            "stats": {"electronic_votes": 6, "manual_votes": 0},
            "batches": [],
        },
        {"org_name": "Test FD", "generated_at": "today"},
    )
    reader = PdfReader(BytesIO(pdf.getvalue()))
    text = "\n".join(p.extract_text() for p in reader.pages)
    flat = " ".join(text.split())
    assert "declared winners" not in flat
    assert "the motion fails" in flat
    assert "UNRESOLVED TIE" not in flat


async def test_a_tie_on_a_bar_both_answers_clear_elects_nobody():
    """A 50% supermajority set on the item: 3-3 clears the bar for both
    answers, and the seat declaration's co-winners would pass the motion."""
    approve, deny = _candidate("Approve"), _candidate("Deny")
    item = {
        "id": "item-1",
        "vote_type": "approval",
        "victory_condition": "supermajority",
        "victory_percentage": 50,
    }
    results = await _tally([approve, deny], _votes((approve, 3), (deny, 3)), item)
    assert not any(r.is_winner for r in results)
    assert all(r.is_tied for r in results)


def _advisory(results):
    results.quorum_met = False
    return results


def test_close_report_leaves_an_advisory_tie_unresolved():
    svc = ElectionService(MagicMock())
    html_table, text_table = svc._build_results_tables(
        _advisory(_tied_motion_results())
    )
    assert "quorum was not met" in text_table
    assert "the motion fails" not in text_table
    assert "Motion failed" not in text_table
    assert "Motion failed" not in html_table


def test_certified_pdf_leaves_an_advisory_tie_unresolved():
    results = _advisory(_tied_motion_results()).model_dump(mode="json")
    pdf = render_certified_results_pdf(
        {
            "election": {
                "title": "Membership Vote",
                "closed_display": "2026-12-16 21:00",
                "closed_by_display": "Alice Anderson",
                "tie_policy": "co_winners",
            },
            "results": results,
            "stats": {"electronic_votes": 6, "manual_votes": 0},
            "batches": [],
        },
        {"org_name": "Test FD", "generated_at": "today"},
    )
    reader = PdfReader(BytesIO(pdf.getvalue()))
    flat = " ".join(" ".join(p.extract_text() for p in reader.pages).split())
    assert "the motion fails" not in flat
    assert "quorum was not met" in flat


def test_an_advisory_candidate_tie_names_no_runoff():
    """A failed quorum never leads to a runoff (ELEC2-20)."""
    line = ElectionService._tie_outcome_line(
        "runoff", runoff_created=False, quorum_failed=True
    )
    assert "quorum was not met" in line
    assert "runoff" not in line
