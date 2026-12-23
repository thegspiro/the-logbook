"""Election tally rules the count got wrong (app-review B5 pass 7).

Each case is a worked example that produced the wrong outcome on the code
before this change; the docstrings give the votes and what was declared.

DB mocked; no MySQL.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.schemas.election import CandidateResult, ElectionResults, PositionResults
from app.services.election_service import ElectionService, share_percentage

pytestmark = pytest.mark.unit


def _candidate(name, position="Chief"):
    return SimpleNamespace(id=str(uuid4()), name=name, position=position)


def _election(**overrides):
    fields = dict(
        voting_method="simple_majority",
        victory_condition="most_votes",
        victory_percentage=None,
        victory_threshold=None,
        seats_per_position=1,
        max_votes_per_position=1,
        tie_policy="co_winners",
        ballot_items=None,
        anonymous_voting=False,
    )
    fields.update(overrides)
    return SimpleNamespace(**fields)


def _vote(candidate, voter, position="Chief", rank=None):
    return SimpleNamespace(
        id=str(uuid4()),
        candidate_id=candidate.id,
        position=position,
        voter_hash=voter,
        voter_id=None,
        vote_rank=rank,
        paper_ballot_id=None,
        is_manual=False,
        manual_batch_id=None,
    )


def _service():
    return ElectionService(MagicMock())


def _winners(results):
    return {r.candidate_name for r in results if r.is_winner}


class TestOneSeatDeclaresAtMostOneWinner:
    """ELEC2-10: a one-seat race marked every candidate over the bar a winner.

    Only multi-seat races went through ``_declare_seat_winners``, which caps
    the winners at the seat count and applies the tie policy."""

    async def test_approval_majority_crowns_only_the_top_qualifier(self):
        """8 voters approve A, 7 approve B: both cleared a majority, and both
        were declared elected to one seat."""
        a, b, c = _candidate("A"), _candidate("B"), _candidate("C")
        votes = []
        for i in range(10):
            if i < 8:
                votes.append(_vote(a, f"v{i}"))
            if i < 7:
                votes.append(_vote(b, f"v{i}"))
            if i < 2:
                votes.append(_vote(c, f"v{i}"))
        election = _election(
            voting_method="approval",
            victory_condition="majority",
            max_votes_per_position=3,
        )

        results = await _service()._calculate_candidate_results(
            [a, b, c], votes, election, total_eligible=10
        )

        assert _winners(results) == {"A"}

    async def test_vote_threshold_crowns_only_the_top_qualifier(self):
        """A threshold of 3 votes: A 5, B 4 — both met it, both were elected."""
        a, b = _candidate("A"), _candidate("B")
        votes = [_vote(a, f"a{i}") for i in range(5)] + [
            _vote(b, f"b{i}") for i in range(4)
        ]
        election = _election(victory_condition="threshold", victory_threshold=3)

        results = await _service()._calculate_candidate_results(
            [a, b], votes, election, total_eligible=9
        )

        assert _winners(results) == {"A"}

    async def test_qualifiers_tied_for_the_seat_follow_the_tie_policy(self):
        """Two qualifiers level on the one seat are a tie, not two winners."""
        a, b = _candidate("A"), _candidate("B")
        votes = [_vote(a, f"a{i}") for i in range(4)] + [
            _vote(b, f"b{i}") for i in range(4)
        ]
        election = _election(
            victory_condition="threshold", victory_threshold=3, tie_policy="runoff"
        )

        results = await _service()._calculate_candidate_results(
            [a, b], votes, election, total_eligible=8
        )

        assert _winners(results) == set()
        assert {r.candidate_name for r in results if r.is_tied} == {"A", "B"}


class TestAMotionIsNeverCountedByInstantRunoff:
    """ELEC2-11: ``contest_is_ranked`` says an Approve/Deny item is never
    ranked, and the tally checked only the voting method, so a motion inside
    a ranked-choice election went through instant runoff — its tie broken by
    candidate id, its own victory condition ignored."""

    MOTION = {"id": "m1", "position": "m1", "vote_type": "approval", "title": "Bylaw"}

    def _options(self):
        return _candidate("Approve", "m1"), _candidate("Deny", "m1")

    async def test_an_even_split_is_a_tie_not_carried(self):
        approve, deny = self._options()
        votes = [_vote(approve, f"y{i}", "m1") for i in range(5)] + [
            _vote(deny, f"n{i}", "m1") for i in range(5)
        ]
        election = _election(voting_method="ranked_choice", tie_policy="runoff")

        results = await _service()._calculate_candidate_results(
            [approve, deny], votes, election, total_eligible=10, item=self.MOTION
        )

        assert _winners(results) == set()
        assert all(r.is_tied for r in results)

    async def test_the_motions_own_supermajority_applies(self):
        """Approve 6, Deny 4 is 60%: a 67% motion fails."""
        approve, deny = self._options()
        votes = [_vote(approve, f"y{i}", "m1") for i in range(6)] + [
            _vote(deny, f"n{i}", "m1") for i in range(4)
        ]
        election = _election(voting_method="ranked_choice")
        item = dict(
            self.MOTION, victory_condition="supermajority", victory_percentage=67
        )

        results = await _service()._calculate_candidate_results(
            [approve, deny], votes, election, total_eligible=10, item=item
        )

        assert _winners(results) == set()


class TestMergedWriteInsKeepTheirPaperBallot:
    """ELEC2-12: the copy made for a merged write-in's vote dropped
    ``paper_ballot_id``, and the instant-runoff count groups ranked paper
    ballots by it, so every row of a sheet carrying a merged write-in became a
    ballot of its own and its lower rankings counted as first choices."""

    def test_the_remapped_vote_keeps_every_field_the_count_reads(self):
        target, variant = _candidate("Smith"), _candidate("Smyth")
        vote = _vote(variant, None, rank=1)
        vote.paper_ballot_id = "sheet-7"
        vote.is_manual = True
        vote.manual_batch_id = "batch-1"

        (remapped,) = ElectionService._remap_merged_votes(
            [vote], {variant.id: target.id}
        )

        assert remapped.candidate_id == target.id
        assert remapped.paper_ballot_id == "sheet-7"
        assert remapped.vote_rank == 1
        assert remapped.manual_batch_id == "batch-1"

    def test_a_merged_sheet_still_counts_as_one_ballot(self):
        """7 sheets: 3x Smyth>King (Smyth a write-in merged into Smith),
        1x Jones>King, 3x King>Jones. No round is tied, so the count does not
        depend on how a tie is broken: Jones goes out first and King wins 4
        to 3. Split apart, the Smith sheets' King rankings counted as first
        choices and inflated King's count."""
        smith, smyth = _candidate("Smith"), _candidate("Smyth")
        jones, king = _candidate("Jones"), _candidate("King")

        def sheet(n, first, second):
            rows = []
            for rank, cand in ((1, first), (2, second)):
                row = _vote(cand, None, rank=rank)
                row.paper_ballot_id = f"sheet-{n}"
                row.is_manual = True
                rows.append(row)
            return rows

        votes = []
        for n in range(3):
            votes += sheet(n, smyth, king)
        votes += sheet(3, jones, king)
        for n in range(4, 7):
            votes += sheet(n, king, jones)
        remapped = ElectionService._remap_merged_votes(votes, {smyth.id: smith.id})

        results = _service()._calculate_ranked_choice_results(
            [smith, jones, king], remapped, _election(), 7
        )

        by_name = {r.candidate_name: r.vote_count for r in results}
        assert by_name["King"] == 4
        assert by_name["Smith"] == 3


class TestOneBallotApprovesAPersonOnce:
    """ELEC2-48: two entries for one person, merged. A ballot that picked both
    gave the kept entry two votes."""

    async def test_a_ballot_that_picked_both_entries_counts_once(self):
        casey, again, dana = (_candidate(n) for n in ("Casey", "Casey", "Dana"))
        votes = [
            _vote(casey, "v1"),
            _vote(again, "v1"),
            _vote(again, "v2"),
            _vote(dana, "v2"),
            _vote(dana, "v3"),
        ]
        remapped = ElectionService._remap_merged_votes(votes, {again.id: casey.id})

        results = await _service()._calculate_candidate_results(
            [casey, dana], remapped, _election(voting_method="approval"), 3
        )

        assert {r.candidate_name: r.vote_count for r in results} == {
            "Casey": 2,
            "Dana": 2,
        }

    def test_paper_votes_name_no_ballot_so_each_is_kept(self):
        casey, again = _candidate("Casey"), _candidate("Casey")
        remapped = ElectionService._remap_merged_votes(
            [_vote(casey, None), _vote(again, None)], {again.id: casey.id}
        )

        assert [v.candidate_id for v in remapped] == [casey.id, casey.id]


class TestPackageStatusFollowsTheResult:
    """ELEC2-13: the membership-package status was decided by its own
    ``approve > deny`` count, ignoring the item's victory condition, quorum
    and write-in merges. A 67% membership vote at 6 to 4 was reported failed
    on the results screen and set the prospect's package to elected."""

    def _results(self, approve_wins: bool) -> ElectionResults:
        return ElectionResults(
            election_id=uuid4(),
            election_title="Membership",
            status="closed",
            total_votes=10,
            total_eligible_voters=10,
            voter_turnout_percentage=100.0,
            results_by_position=[
                PositionResults(
                    position="m1",
                    total_votes=10,
                    candidates=[
                        CandidateResult(
                            candidate_id=uuid4(),
                            candidate_name="Approve",
                            position="m1",
                            vote_count=6,
                            percentage=60.0,
                            is_winner=approve_wins,
                        ),
                        CandidateResult(
                            candidate_id=uuid4(),
                            candidate_name="Deny",
                            position="m1",
                            vote_count=4,
                            percentage=40.0,
                            is_winner=False,
                        ),
                    ],
                )
            ],
            overall_results=[],
        )

    async def _sync(self, approve_wins: bool):
        package = SimpleNamespace(
            id="pkg-1", prospect_id="p-1", status="on_ballot", election_id="e-1"
        )
        db = MagicMock()
        packages = MagicMock()
        packages.scalars.return_value.all.return_value = [package]
        db.execute = AsyncMock(return_value=packages)
        db.commit = AsyncMock()
        service = ElectionService(db)
        service.get_election_results = AsyncMock(
            return_value=self._results(approve_wins)
        )
        service._audit = AsyncMock()
        election = SimpleNamespace(
            id="e-1",
            ballot_items=[
                {
                    "id": "m1",
                    "position": "m1",
                    "type": "membership_approval",
                    "prospect_package_id": "pkg-1",
                    "vote_type": "approval",
                }
            ],
        )
        await service._sync_package_statuses(election, "org-1")
        return package

    async def test_a_vote_the_results_call_failed_does_not_elect(self):
        package = await self._sync(approve_wins=False)

        assert package.status == "not_elected"

    async def test_a_vote_the_results_call_carried_elects(self):
        package = await self._sync(approve_wins=True)

        assert package.status == "elected"


class TestAPercentageBarIsComparedOnTheCount:
    """A percentage bar was compared with the percentage rounded to two
    decimals, so a share just under the bar rounded up onto it and won.
    136 of 203 is 66.995%: short of a 67% bar. The share is now cut to two
    decimals, so the figure shown (66.99) and the outcome agree, as the owner
    rule that bars are judged on the figure shown requires."""

    @staticmethod
    def _race(yes: int, no: int):
        a, b = _candidate("Yes"), _candidate("No")
        yes_votes = [_vote(a, f"y{i}") for i in range(yes)]
        no_votes = [_vote(b, f"n{i}") for i in range(no)]
        return [a, b], yes_votes + no_votes

    @pytest.mark.parametrize(
        "condition",
        [{"victory_condition": "supermajority"}, {"victory_condition": "threshold"}],
    )
    async def test_a_share_that_rounds_onto_the_bar_does_not_clear_it(self, condition):
        candidates, votes = self._race(136, 67)
        election = _election(victory_percentage=67, **condition)

        results = await _service()._calculate_candidate_results(
            candidates, votes, election, total_eligible=203
        )

        assert next(r for r in results if r.candidate_name == "Yes").percentage == 66.99
        assert _winners(results) == set()

    @pytest.mark.parametrize(
        "condition",
        [{"victory_condition": "supermajority"}, {"victory_condition": "threshold"}],
    )
    async def test_a_share_exactly_on_the_bar_clears_it(self, condition):
        candidates, votes = self._race(67, 33)
        election = _election(victory_percentage=67, **condition)

        results = await _service()._calculate_candidate_results(
            candidates, votes, election, total_eligible=100
        )

        assert _winners(results) == {"Yes"}

    @pytest.mark.parametrize(
        ("votes", "total", "shown"),
        [(136, 203, 66.99), (2, 3, 66.66), (67, 100, 67.0), (1, 1, 100.0), (0, 0, 0.0)],
    )
    def test_the_share_shown_is_cut_not_rounded(self, votes, total, shown):
        assert share_percentage(votes, total) == shown


class TestTwoThirdsIsAnExactFraction:
    """A two-thirds vote is votes x 3 >= cast x 2. No whole percentage
    expresses it: 67% fails 2 of 3 (66.7%), and 66% passes 65 of 99 (65.66%,
    short of two-thirds). The ``two_thirds`` condition compares the fraction
    itself (owner decision 2026-12-14)."""

    @staticmethod
    def _race(yes: int, no: int):
        a, b = _candidate("Yes"), _candidate("No")
        yes_votes = [_vote(a, f"y{i}") for i in range(yes)]
        no_votes = [_vote(b, f"n{i}") for i in range(no)]
        return [a, b], yes_votes + no_votes

    @pytest.mark.parametrize(("yes", "no"), [(2, 1), (4, 2), (66, 33), (10, 5)])
    async def test_exactly_two_thirds_carries(self, yes, no):
        candidates, votes = self._race(yes, no)
        election = _election(victory_condition="two_thirds")

        results = await _service()._calculate_candidate_results(
            candidates, votes, election, total_eligible=yes + no
        )

        assert _winners(results) == {"Yes"}

    @pytest.mark.parametrize(("yes", "no"), [(65, 34), (1, 1), (5, 3), (133, 67)])
    async def test_short_of_two_thirds_does_not_carry(self, yes, no):
        candidates, votes = self._race(yes, no)
        election = _election(victory_condition="two_thirds")

        results = await _service()._calculate_candidate_results(
            candidates, votes, election, total_eligible=yes + no
        )

        assert _winners(results) == set()

    async def test_no_votes_elects_no_one(self):
        candidates, votes = self._race(0, 0)
        election = _election(victory_condition="two_thirds")

        results = await _service()._calculate_candidate_results(
            candidates, votes, election, total_eligible=10
        )

        assert _winners(results) == set()

    async def test_a_ballot_item_can_require_two_thirds(self):
        candidates, votes = self._race(2, 1)
        election = _election(victory_condition="most_votes")
        item = {
            "id": "bylaws",
            "vote_type": "approval",
            "victory_condition": "two_thirds",
        }

        results = await _service()._calculate_candidate_results(
            candidates, votes, election, total_eligible=3, item=item
        )
        assert _winners(results) == {"Yes"}

        candidates, votes = self._race(3, 2)
        results = await _service()._calculate_candidate_results(
            candidates, votes, election, total_eligible=5, item=item
        )
        assert _winners(results) == set()


class TestTwoThirdsIsAcceptedOnTheWritePath:
    def test_an_election_can_require_two_thirds(self):
        from datetime import datetime, timedelta, timezone

        from app.schemas.election import ElectionCreate

        start = datetime(2026, 12, 20, 12, tzinfo=timezone.utc)
        election = ElectionCreate(
            title="Bylaws",
            start_date=start,
            end_date=start + timedelta(hours=2),
            victory_condition="two_thirds",
        )
        assert election.victory_condition == "two_thirds"

    def test_a_ballot_item_can_require_two_thirds_without_a_percentage(self):
        from app.schemas.election import BallotItemInput

        item = BallotItemInput(
            id="bylaws",
            type="general_vote",
            title="Amend Article IV",
            vote_type="approval",
            victory_condition="two_thirds",
        )
        assert item.victory_condition == "two_thirds"
        assert item.victory_percentage is None


class TestRankedChoiceTieForLastPlace:
    """A=4, B=3, C=3 first choices. C's voters rank B second and B's voters
    rank A second. Eliminating C elects B; eliminating B elects A. The count
    used to drop whichever tied candidate had the lowest id, so the winner
    followed a random id alone. The department chooses the rule (owner
    decisions 2026-12-14 and 2026-12-15): earlier rounds then a fixed draw
    (the default), drop every tied candidate, or stop for a runoff."""

    @staticmethod
    def _race():
        a = SimpleNamespace(
            id="00000000-0000-4000-8000-000000000003", name="A", position="Chief"
        )
        b = SimpleNamespace(
            id="00000000-0000-4000-8000-000000000002", name="B", position="Chief"
        )
        # The lowest id: the old count always dropped C and elected B.
        c = SimpleNamespace(
            id="00000000-0000-4000-8000-000000000001", name="C", position="Chief"
        )
        votes = []
        for i in range(4):
            votes.append(_vote(a, f"a{i}", rank=1))
        for i in range(3):
            votes += [_vote(b, f"b{i}", rank=1), _vote(a, f"b{i}", rank=2)]
        for i in range(3):
            votes += [_vote(c, f"c{i}", rank=1), _vote(b, f"c{i}", rank=2)]
        return [a, b, c], votes

    async def test_eliminate_all_drops_every_tied_candidate_together(self):
        candidates, votes = self._race()
        election = _election(
            voting_method="ranked_choice", rcv_last_place_tie="eliminate_all"
        )

        results = await _service()._calculate_candidate_results(
            candidates, votes, election, total_eligible=10
        )

        assert _winners(results) == {"A"}
        assert not any(r.is_tied for r in results)

    async def test_earlier_rounds_is_the_default(self):
        # The rule the count used before the department could choose
        # (#5255): no earlier round separates B and C, so the fixed draw
        # drops the lower id, C, and C's voters elect B.
        candidates, votes = self._race()
        election = _election(voting_method="ranked_choice")

        results = await _service()._calculate_candidate_results(
            candidates, votes, election, total_eligible=10
        )

        assert _winners(results) == {"B"}

    async def test_earlier_rounds_named_explicitly_matches_the_default(self):
        candidates, votes = self._race()
        election = _election(
            voting_method="ranked_choice", rcv_last_place_tie="earlier_rounds"
        )

        results = await _service()._calculate_candidate_results(
            candidates, votes, election, total_eligible=10
        )

        assert _winners(results) == {"B"}
        assert not any(r.tied_for_last for r in results)

    async def test_runoff_stops_the_count_and_names_the_tie(self):
        candidates, votes = self._race()
        # co_winners must not seat candidates tied for last.
        election = _election(
            voting_method="ranked_choice",
            rcv_last_place_tie="runoff",
            tie_policy="co_winners",
        )

        results = await _service()._calculate_candidate_results(
            candidates, votes, election, total_eligible=10
        )

        assert _winners(results) == set()
        by_name = {r.candidate_name: r for r in results}
        assert {n for n, r in by_name.items() if r.tied_for_last} == {"B", "C"}
        assert {n for n, r in by_name.items() if r.is_tied} == {"B", "C"}
        assert [by_name[n].vote_count for n in "ABC"] == [4, 3, 3]

    async def test_everyone_level_is_a_tie_for_the_seat(self):
        a, b, c = (_candidate(n) for n in "ABC")
        votes = []
        for cand in (a, b, c):
            votes += [_vote(cand, f"{cand.name}{i}", rank=1) for i in range(3)]
        election = _election(
            voting_method="ranked_choice",
            rcv_last_place_tie="eliminate_all",
            tie_policy="runoff",
        )

        results = await _service()._calculate_candidate_results(
            [a, b, c], votes, election, total_eligible=9
        )

        assert _winners(results) == set()
        assert all(r.is_tied and not r.tied_for_last for r in results)

    async def test_nominees_left_off_the_ballot_do_not_stop_the_count(self):
        # Closing nominations leaves pending nominees off the ballot but
        # in the candidate table. Two of them level at zero are not a tie
        # anybody could have ranked: the count goes on, C's voters move to
        # A, and A wins 6-3.
        a, b, c = (_candidate(n) for n in "ABC")
        pending = [
            SimpleNamespace(
                id=str(uuid4()),
                name=f"Pending {n}",
                position="Chief",
                accepted=False,
                is_write_in=False,
            )
            for n in (1, 2)
        ]
        votes = [_vote(a, f"a{i}", rank=1) for i in range(4)]
        votes += [_vote(b, f"b{i}", rank=1) for i in range(3)]
        for i in range(2):
            votes += [_vote(c, f"c{i}", rank=1), _vote(a, f"c{i}", rank=2)]
        election = _election(voting_method="ranked_choice", rcv_last_place_tie="runoff")

        results = await _service()._calculate_candidate_results(
            [a, b, c, *pending], votes, election, total_eligible=9
        )

        assert _winners(results) == {"A"}
        assert not any(r.is_tied or r.tied_for_last for r in results)

    async def test_votes_merged_onto_a_pending_nominee_still_count(self):
        # An officer can merge write-ins into a nomination that was still
        # pending; the results pass has already remapped those ballots to
        # it. A candidate holding ballots is in the field whatever its
        # nomination status: 3 for Bob beat 2 for Alice.
        alice = _candidate("Alice")
        bob = SimpleNamespace(
            id=str(uuid4()),
            name="Bob",
            position="Chief",
            accepted=False,
            is_write_in=False,
        )
        votes = [_vote(bob, f"w{i}", rank=1) for i in range(3)]
        votes += [_vote(alice, f"a{i}", rank=1) for i in range(2)]
        election = _election(voting_method="ranked_choice")

        results = await _service()._calculate_candidate_results(
            [alice, bob], votes, election, total_eligible=5
        )

        assert _winners(results) == {"Bob"}
        assert {r.candidate_name: r.vote_count for r in results} == {
            "Alice": 2,
            "Bob": 3,
        }

    def test_the_close_report_says_tie_for_last_place(self):
        from app.services.election_service import ElectionService

        line = ElectionService._tie_outcome_line(
            "co_winners", runoff_created=True, last_place=True
        )
        assert line.startswith("Tie for last place")
        assert "co-winners" not in line
