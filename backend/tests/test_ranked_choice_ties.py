"""
A ranked-choice race whose last two candidates finish level is a tie.

Instant runoff eliminated one of them by sorting candidate ids, so the seat
went to whichever id sorted last and the result read 10-0 for a 5-5 race.
The election's ``tie_policy`` governed every other kind of race and not this
one. A race with no ballots at all elected a candidate the same way.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from app.services.election_service import ElectionService

pytestmark = pytest.mark.unit

# Ids chosen so the low one sorts first: the old count always eliminated it.
ALICE = "00000000-0000-0000-0000-00000000000a"
BOB = "ffffffff-0000-0000-0000-00000000000b"
CAROL = "77777777-0000-0000-0000-00000000000c"


def _ballots(rankings, copies):
    votes = []
    for _ in range(copies):
        ballot = str(uuid.uuid4())
        votes += [
            SimpleNamespace(
                id=str(uuid.uuid4()),
                candidate_id=cid,
                voter_hash=None,
                voter_id=None,
                vote_rank=rank,
                paper_ballot_id=ballot,
                position="Chief",
            )
            for rank, cid in enumerate(rankings, start=1)
        ]
    return votes


def _count(votes, tie_policy=None, names=None):
    names = names or {"Alice": ALICE, "Bob": BOB}
    candidates = [
        SimpleNamespace(id=cid, name=name, position="Chief")
        for name, cid in names.items()
    ]
    election = SimpleNamespace(tie_policy=tie_policy)
    results = ElectionService(MagicMock())._calculate_ranked_choice_results(
        candidates, votes, election, 20
    )
    return {r.candidate_name: (r.vote_count, r.is_winner, r.is_tied) for r in results}


class TestFinalRoundTie:
    def test_a_level_final_round_is_reported_as_a_tie(self):
        votes = _ballots([ALICE, BOB], 5) + _ballots([BOB, ALICE], 5)
        assert _count(votes, "runoff") == {
            "Alice": (5, False, True),
            "Bob": (5, False, True),
        }

    def test_co_winners_seats_both_tied_candidates(self):
        votes = _ballots([ALICE], 5) + _ballots([BOB], 5)
        assert _count(votes, "co_winners") == {
            "Alice": (5, True, True),
            "Bob": (5, True, True),
        }

    def test_an_election_with_no_tie_policy_set_uses_co_winners(self):
        votes = _ballots([ALICE], 4) + _ballots([BOB], 4)
        counted = _count(votes)
        assert counted["Alice"][1:] == (True, True)
        assert counted["Bob"][1:] == (True, True)

    def test_a_tie_reached_after_an_elimination_is_still_a_tie(self):
        votes = (
            _ballots([ALICE], 4)
            + _ballots([BOB], 3)
            + _ballots([CAROL, BOB], 1)
            + _ballots([CAROL], 1)
        )
        counted = _count(
            votes, "chair_decides", {"Alice": ALICE, "Bob": BOB, "Carol": CAROL}
        )
        assert counted["Alice"] == (4, False, True)
        assert counted["Bob"] == (4, False, True)
        assert counted["Carol"] == (0, False, False)

    def test_a_decided_race_is_not_flagged(self):
        votes = _ballots([ALICE, BOB], 6) + _ballots([BOB, ALICE], 4)
        assert _count(votes, "runoff") == {
            "Alice": (6, True, False),
            "Bob": (4, False, False),
        }


class TestNoBallots:
    def test_a_race_with_no_ballots_elects_nobody(self):
        counted = _count([], "co_winners")
        assert not any(winner for _, winner, _ in counted.values())

    def test_an_unopposed_candidate_with_no_ballots_is_not_elected(self):
        counted = _count([], "co_winners", {"Alice": ALICE})
        assert counted == {"Alice": (0, False, False)}

    def test_an_unopposed_candidate_with_ballots_is_elected(self):
        counted = _count(_ballots([ALICE], 3), "runoff", {"Alice": ALICE})
        assert counted == {"Alice": (3, True, False)}
