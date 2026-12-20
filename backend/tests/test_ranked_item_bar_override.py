"""A ranked-choice race is decided by instant runoff, so a bar set on it
would be ignored.

A candidate ballot item could carry its own victory condition (a 67%
supermajority, say) while its race was counted by instant runoff, which
never reads one: the runoff elects whoever holds a majority of the ballots
still in the count, and the printed ballot promised a bar nobody applied.
Such a combination is refused when the election is saved, the same way a
multi-seat ranked race is.
"""

import json
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.elections import update_election
from app.schemas.election import (
    ElectionCreate,
    ElectionUpdate,
    ranked_item_override_error,
)
from tests.clock_support import reread_each_test
from tests.test_election_voting_flow import TestElectionSetup


def _clock() -> dict[str, Any]:
    return {"NOW": datetime.now(timezone.utc)}


(NOW,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


def _race(**overrides):
    item = {
        "id": "chief",
        "type": "officer_election",
        "title": "Chief",
        "position": "Chief",
        "vote_type": "candidate_selection",
    }
    item.update(overrides)
    return item


BAR = {"victory_condition": "supermajority", "victory_percentage": 67}


@pytest.mark.unit
class TestRule:
    def test_a_bar_on_a_ranked_race_is_refused(self):
        assert "instant runoff" in ranked_item_override_error(
            "ranked_choice", [_race(**BAR)]
        )

    def test_a_race_overridden_to_ranked_counts_too(self):
        assert "instant runoff" in ranked_item_override_error(
            "simple_majority", [_race(voting_method="ranked_choice", **BAR)]
        )

    def test_a_race_overridden_away_from_ranked_may_set_a_bar(self):
        assert (
            ranked_item_override_error(
                "ranked_choice", [_race(voting_method="simple_majority", **BAR)]
            )
            is None
        )

    def test_a_yes_no_item_is_never_ranked(self):
        item = _race(type="general_vote", vote_type="approval", **BAR)
        assert ranked_item_override_error("ranked_choice", [item]) is None

    def test_no_bar_no_error(self):
        assert ranked_item_override_error("ranked_choice", [_race()]) is None

    # The election's own bar is inherited by every race that sets none, and
    # instant runoff ignores it just the same (Codex security finding on
    # #5276): a ranked race under a two-thirds election elected a candidate
    # on a bare majority of continuing ballots.
    @pytest.mark.parametrize("bar", ["two_thirds", "supermajority", "threshold"])
    def test_an_inherited_bar_on_a_ranked_race_is_refused(self, bar):
        assert "instant runoff" in ranked_item_override_error(
            "ranked_choice", [_race()], victory_condition=bar
        )

    def test_an_inherited_bar_on_a_positions_only_ranked_election_is_refused(self):
        assert "instant runoff" in ranked_item_override_error(
            "ranked_choice", [], victory_condition="two_thirds"
        )

    def test_an_inherited_bar_reaches_a_race_overridden_to_ranked(self):
        assert "instant runoff" in ranked_item_override_error(
            "simple_majority",
            [_race(voting_method="ranked_choice")],
            victory_condition="two_thirds",
        )

    @pytest.mark.parametrize("bar", ["most_votes", "majority", None])
    def test_majority_and_plurality_suit_instant_runoff(self, bar):
        assert (
            ranked_item_override_error(
                "ranked_choice", [_race()], victory_condition=bar
            )
            is None
        )

    def test_an_election_bar_is_fine_when_no_race_is_ranked(self):
        assert (
            ranked_item_override_error(
                "ranked_choice",
                [_race(voting_method="simple_majority")],
                victory_condition="two_thirds",
            )
            is None
        )

    def test_an_approve_deny_only_ballot_keeps_its_inherited_bar(self):
        item = _race(type="general_vote", vote_type="approval")
        assert (
            ranked_item_override_error(
                "ranked_choice", [item], victory_condition="two_thirds"
            )
            is None
        )

    def test_an_unlinked_ranked_position_inherits_the_bar(self):
        # The tally counts a plain position with no ballot item of its own by
        # the election's method, so Treasurer goes to instant runoff even
        # though the Chief item is counted by simple majority.
        assert "instant runoff" in ranked_item_override_error(
            "ranked_choice",
            [_race(voting_method="simple_majority")],
            victory_condition="two_thirds",
            positions=["Chief", "Treasurer"],
        )

    def test_a_position_its_item_counts_another_way_keeps_the_bar(self):
        assert (
            ranked_item_override_error(
                "ranked_choice",
                [_race(voting_method="simple_majority")],
                victory_condition="two_thirds",
                positions=["Chief"],
            )
            is None
        )

    def test_a_position_an_approve_deny_item_holds_is_never_ranked(self):
        item = _race(type="general_vote", vote_type="approval")
        assert (
            ranked_item_override_error(
                "ranked_choice",
                [item],
                victory_condition="two_thirds",
                positions=["Chief"],
            )
            is None
        )

    def test_create_refuses_an_unlinked_ranked_position(self):
        with pytest.raises(ValidationError, match="instant runoff"):
            ElectionCreate(
                title="Officers",
                start_date=NOW + timedelta(days=1),
                end_date=NOW + timedelta(days=2),
                voting_method="ranked_choice",
                victory_condition="two_thirds",
                positions=["Chief", "Treasurer"],
                ballot_items=[_race(voting_method="simple_majority")],
            )

    def test_create_refuses_an_inherited_bar(self):
        with pytest.raises(ValidationError, match="instant runoff"):
            ElectionCreate(
                title="Officers",
                start_date=NOW + timedelta(days=1),
                end_date=NOW + timedelta(days=2),
                voting_method="ranked_choice",
                victory_condition="two_thirds",
                positions=["Chief"],
            )

    def test_create_refuses_it(self):
        with pytest.raises(ValidationError, match="instant runoff"):
            ElectionCreate(
                title="Officers",
                start_date=NOW + timedelta(days=1),
                end_date=NOW + timedelta(days=2),
                voting_method="ranked_choice",
                ballot_items=[_race(**BAR)],
            )


@pytest.mark.integration
class TestUpdate(TestElectionSetup):
    async def test_switching_a_race_with_a_bar_to_ranked_is_refused(
        self, db_session: AsyncSession, setup_election
    ):
        data = setup_election
        await db_session.execute(
            text(
                "UPDATE elections SET status = 'draft', ballot_items = :items "
                "WHERE id = :id"
            ),
            {
                "id": data["election_id"],
                "items": json.dumps([_race(**BAR)]),
            },
        )
        user = SimpleNamespace(
            id=uuid.UUID(data["user1_id"]),
            organization_id=uuid.UUID(data["org_id"]),
        )
        with pytest.raises(HTTPException) as refused:
            await update_election(
                uuid.UUID(data["election_id"]),
                ElectionUpdate(voting_method="ranked_choice"),
                db=db_session,
                current_user=user,
            )
        assert refused.value.status_code == 400
        assert "instant runoff" in refused.value.detail

    async def test_raising_a_ranked_election_bar_to_two_thirds_is_refused(
        self, db_session: AsyncSession, setup_election
    ):
        data = setup_election
        await db_session.execute(
            text(
                "UPDATE elections SET status = 'draft', ballot_items = :items, "
                "voting_method = 'ranked_choice', victory_condition = 'majority' "
                "WHERE id = :id"
            ),
            {"id": data["election_id"], "items": json.dumps([_race()])},
        )
        user = SimpleNamespace(
            id=uuid.UUID(data["user1_id"]),
            organization_id=uuid.UUID(data["org_id"]),
        )
        with pytest.raises(HTTPException) as refused:
            await update_election(
                uuid.UUID(data["election_id"]),
                ElectionUpdate(victory_condition="two_thirds"),
                db=db_session,
                current_user=user,
            )
        assert refused.value.status_code == 400
        assert "instant runoff" in refused.value.detail

    async def test_adding_an_unlinked_ranked_position_is_refused(
        self, db_session: AsyncSession, setup_election
    ):
        data = setup_election
        await db_session.execute(
            text(
                "UPDATE elections SET status = 'draft', ballot_items = :items, "
                "positions = :positions, voting_method = 'ranked_choice', "
                "victory_condition = 'two_thirds' WHERE id = :id"
            ),
            {
                "id": data["election_id"],
                "items": json.dumps([_race(voting_method="simple_majority")]),
                "positions": json.dumps(["Chief"]),
            },
        )
        user = SimpleNamespace(
            id=uuid.UUID(data["user1_id"]),
            organization_id=uuid.UUID(data["org_id"]),
        )
        with pytest.raises(HTTPException) as refused:
            await update_election(
                uuid.UUID(data["election_id"]),
                ElectionUpdate(positions=["Chief", "Treasurer"]),
                db=db_session,
                current_user=user,
            )
        assert refused.value.status_code == 400
        assert "instant runoff" in refused.value.detail
