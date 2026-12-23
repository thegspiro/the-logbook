"""The election count, checked against a second count written separately.

Random races with a fixed seed are counted twice: by the service, and by the
plain restatement of docs/CALCULATIONS.md below, which shares no code with it
and works in whole numbers and exact fractions. Any difference in winners,
ties or final counts fails.
"""

import random
import uuid
from fractions import Fraction
from types import SimpleNamespace
from typing import Dict, List, Optional, Sequence, Set, Tuple

import pytest

from app.schemas.election import CandidateResult
from app.services.election_service import ElectionService, share_percentage

pytestmark = pytest.mark.unit

SEED = 20261222


def _reference_irv(
    field: Sequence[str], ballots: Sequence[Tuple[str, ...]], rule: str
) -> Tuple[Optional[str], Set[str], Set[str], Dict[str, int]]:
    """(winner, tied for the seat, tied for last, final round counts)."""
    standing = set(field)
    rounds: List[Dict[str, int]] = []
    while True:
        counts = {c: 0 for c in standing}
        for ballot in ballots:
            top = next((c for c in ballot if c in standing), None)
            if top is not None:
                counts[top] += 1
        if not ballots:
            return None, set(), set(), counts
        over_half = [
            c for c in standing if Fraction(counts[c]) > Fraction(len(ballots), 2)
        ]
        if over_half:
            return over_half[0], set(), set(), counts
        if len(standing) == 1:
            return next(iter(standing)), set(), set(), counts
        rounds.append(counts)
        low = min(counts.values())
        if low == max(counts.values()):
            return None, set(standing), set(), counts
        last = sorted(c for c in standing if counts[c] == low)
        if len(last) > 1 and rule == "runoff":
            return None, set(), set(last), counts
        if len(last) > 1 and rule == "eliminate_all":
            standing -= set(last)
            continue
        for earlier in reversed(rounds[:-1]):
            fewest = min(earlier[c] for c in last)
            last = [c for c in last if earlier[c] == fewest]
            if len(last) == 1:
                break
        standing.discard(min(last))


def _reference_seats(
    counts: Dict[str, int],
    condition: str,
    seats: int,
    percentage: Optional[int],
    vote_threshold: Optional[int],
    total: int,
    tie_policy: str,
) -> Tuple[Set[str], Set[str]]:
    """(winners, tied) for a plurality or approval race."""

    def qualifies(votes: int) -> bool:
        if condition == "majority":
            return Fraction(votes) > Fraction(total, 2)
        if condition == "supermajority":
            return total > 0 and Fraction(votes, total) >= Fraction(
                percentage or 67, 100
            )
        if condition == "two_thirds":
            return total > 0 and votes > 0 and Fraction(votes, total) >= Fraction(2, 3)
        if condition == "threshold":
            if vote_threshold:
                return votes >= vote_threshold
            if percentage:
                return total > 0 and Fraction(votes, total) >= Fraction(percentage, 100)
            return False
        return votes > 0

    qualified = {c: v for c, v in counts.items() if qualifies(v)}
    if len(qualified) <= seats:
        return set(qualified), set()
    winners: Set[str] = set()
    tied: Set[str] = set()
    for level in sorted(set(qualified.values()), reverse=True):
        group = {c for c, v in qualified.items() if v == level}
        if len(winners) + len(group) <= seats:
            winners |= group
            if len(winners) == seats:
                break
            continue
        tied = group
        if tie_policy == "co_winners":
            winners |= group
        break
    return winners, tied


class TestRankedChoiceAgainstTheReference:
    @pytest.mark.parametrize("rule", ["earlier_rounds", "eliminate_all", "runoff"])
    @pytest.mark.parametrize("tie_policy", ["co_winners", "runoff"])
    def test_random_races(self, rule, tie_policy):
        rng = random.Random(f"{SEED}-{rule}-{tie_policy}")
        service = ElectionService.__new__(ElectionService)
        for case in range(1500):
            field = sorted(
                {
                    str(uuid.UUID(int=rng.getrandbits(128)))
                    for _ in range(rng.randint(1, 6))
                }
            )
            candidates = [
                SimpleNamespace(
                    id=cid, name=cid, position="Chief", accepted=True, is_write_in=False
                )
                for cid in field
            ]
            ballots = []
            votes = []
            # Small electorates, so ties and exhausted ballots are common.
            for voter in range(rng.randint(0, 12)):
                ranking = tuple(rng.sample(field, rng.randint(1, len(field))))
                ballots.append(ranking)
                for rank, cid in enumerate(ranking, start=1):
                    votes.append(
                        SimpleNamespace(
                            id=f"v{voter}-{rank}",
                            voter_hash=f"h{voter}",
                            voter_id=None,
                            paper_ballot_id=None,
                            candidate_id=cid,
                            vote_rank=rank,
                        )
                    )
            rng.shuffle(votes)
            election = SimpleNamespace(tie_policy=tie_policy, rcv_last_place_tie=rule)

            results = service._calculate_ranked_choice_results(
                candidates, votes, election, len(ballots)
            )
            winner, tied, tied_last, counts = _reference_irv(field, ballots, rule)

            context = (case, field, ballots)
            want_winners = {winner} if winner else set()
            if tie_policy == "co_winners":
                want_winners |= tied
            assert {
                str(r.candidate_id) for r in results if r.is_winner
            } == want_winners, context
            assert {
                str(r.candidate_id) for r in results if r.is_tied
            } == tied | tied_last, context
            assert {
                str(r.candidate_id) for r in results if r.tied_for_last
            } == tied_last, context
            counted = sum(counts.values())
            for r in results:
                assert r.vote_count == counts.get(str(r.candidate_id), 0), context
                want_share = (
                    float(Fraction(r.vote_count * 10000 // counted, 100))
                    if counted
                    else 0.0
                )
                assert r.percentage == want_share, context


class TestSeatsAgainstTheReference:
    @pytest.mark.parametrize(
        "condition",
        ["most_votes", "majority", "supermajority", "two_thirds", "threshold"],
    )
    def test_random_races(self, condition):
        rng = random.Random(f"{SEED}-{condition}")
        for case in range(4000):
            names = [
                str(uuid.UUID(int=rng.getrandbits(128)))
                for _ in range(rng.randint(1, 7))
            ]
            counts = {name: rng.randint(0, 9) for name in names}
            # Approval and multi-seat races count ballots, not marks, so the
            # total can exceed any one count without equalling their sum.
            total = rng.choice(
                [sum(counts.values()), max(counts.values()) + rng.randint(0, 6)]
            )
            seats = rng.randint(1, 3)
            percentage = rng.choice([None, 50, 60, 66, 67, 75])
            vote_threshold = rng.choice([None, None, 1, 3, 5])
            tie_policy = rng.choice(["co_winners", "runoff", "chair_decides"])
            election = SimpleNamespace(
                tie_policy=tie_policy, victory_threshold=vote_threshold
            )
            results = sorted(
                (
                    CandidateResult(
                        candidate_id=name,
                        candidate_name=name,
                        vote_count=votes,
                        percentage=share_percentage(votes, total),
                        is_winner=False,
                    )
                    for name, votes in counts.items()
                ),
                key=lambda r: r.vote_count,
                reverse=True,
            )

            ElectionService._declare_seat_winners(
                results, election, condition, seats, percentage, total
            )
            winners, tied = _reference_seats(
                counts, condition, seats, percentage, vote_threshold, total, tie_policy
            )

            context = (
                case,
                counts,
                total,
                seats,
                percentage,
                vote_threshold,
                tie_policy,
            )
            assert {
                str(r.candidate_id) for r in results if r.is_winner
            } == winners, context
            assert {str(r.candidate_id) for r in results if r.is_tied} == tied, context


class TestShareShownAgreesWithTheBar:
    def test_a_whole_number_bar_is_met_by_the_share_shown_exactly_when_by_count(self):
        # Owner rule 2026-12-12: the bar compares the figure shown.
        for total in range(1, 400):
            for votes in range(0, total + 1):
                shown = share_percentage(votes, total)
                for bar in (50, 60, 66, 67, 75):
                    assert (shown >= bar) == (
                        Fraction(votes, total) >= Fraction(bar, 100)
                    )
