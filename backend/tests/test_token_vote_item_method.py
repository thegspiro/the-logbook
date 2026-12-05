"""A ballot item's voting-method override governs the emailed single-vote
route's rank check, as it does the in-app ballot's (ELEC-37).

``cast_vote_with_token`` checked ``vote_rank`` against the election's own
method, so an item overridden to ranked choice in a simple-majority election
refused every ranked vote, and an item overridden to simple majority in a
ranked-choice election demanded a rank. ``_validate_vote_limits`` — the
in-app and proxy route — resolved the item's override and accepted both.
"""

import json
import secrets
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.election_service import ElectionService

pytestmark = [pytest.mark.integration]


def _uid() -> str:
    return str(uuid.uuid4())


async def _setup(db_session: AsyncSession, election_method: str, item_method: str):
    org_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Item Method FD', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"im-{org_id[:8]}"},
    )
    member_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO users "
            "(id, organization_id, username, first_name, last_name, "
            "email, password_hash, status, membership_type) "
            "VALUES (:id, :org, :un, 'Item', 'Voter', :em, 'hashed', "
            "'active', 'active')"
        ),
        {
            "id": member_id,
            "org": org_id,
            "un": f"im-{member_id[:8]}",
            "em": f"im-{member_id[:8]}@test.com",
        },
    )
    election_id = _uid()
    candidate_id = _uid()
    second_candidate_id = _uid()
    salt = secrets.token_hex(32)
    now = datetime.now(timezone.utc)
    items = [
        {
            "id": "board_seat",
            "type": "officer_election",
            "title": "Board Seat",
            "position": "board_seat",
            "voting_method": item_method,
            "eligible_voter_types": ["all"],
        }
    ]
    await db_session.execute(
        text(
            "INSERT INTO elections "
            "(id, organization_id, title, election_type, positions, "
            "ballot_items, start_date, end_date, "
            "status, anonymous_voting, allow_write_ins, "
            "max_votes_per_position, voting_method, victory_condition, "
            "voter_anonymity_salt, quorum_type, created_by, email_sent, "
            "results_visible_immediately, enable_runoffs, runoff_type, "
            "max_runoff_rounds, is_runoff, runoff_round, created_at, "
            "updated_at) "
            "VALUES (:id, :org, 'Item Method Election', 'general', "
            "'[]', :items, :start, :end, 'open', 1, 0, "
            "1, :method, 'most_votes', :salt, 'none', "
            ":creator, 0, 0, 0, 'top_two', 3, 0, 0, NOW(), NOW())"
        ),
        {
            "id": election_id,
            "org": org_id,
            "items": json.dumps(items),
            "start": now - timedelta(days=1),
            "end": now + timedelta(days=1),
            "method": election_method,
            "salt": salt,
            "creator": member_id,
        },
    )
    await db_session.execute(
        text(
            "INSERT INTO candidates "
            "(id, election_id, name, position, accepted, is_write_in, "
            "display_order, nomination_date, created_at, updated_at) "
            "VALUES (:id, :eid, 'Board Candidate', 'board_seat', 1, 0, 0, "
            "NOW(), NOW(), NOW())"
        ),
        {"id": candidate_id, "eid": election_id},
    )
    await db_session.execute(
        text(
            "INSERT INTO candidates "
            "(id, election_id, name, position, accepted, is_write_in, "
            "display_order, nomination_date, created_at, updated_at) "
            "VALUES (:id, :eid, 'Second Candidate', 'board_seat', 1, 0, 1, "
            "NOW(), NOW(), NOW())"
        ),
        {"id": second_candidate_id, "eid": election_id},
    )
    await db_session.flush()

    svc = ElectionService(db_session)
    _token, raw = await svc._generate_voting_token(
        user_id=uuid.UUID(member_id),
        election_id=uuid.UUID(election_id),
        organization_id=uuid.UUID(org_id),
        election_end_date=now + timedelta(days=1),
        anonymity_salt=salt,
        eligible_item_ids=["board_seat"],
    )
    await db_session.flush()
    return svc, raw, candidate_id, second_candidate_id


class TestTokenVoteHonoursItemMethod:
    async def test_ranked_item_in_simple_majority_election_takes_a_rank(
        self, db_session: AsyncSession
    ):
        svc, raw, candidate_id, _second = await _setup(
            db_session, "simple_majority", "ranked_choice"
        )
        vote, error = await svc.cast_vote_with_token(
            token=raw,
            candidate_id=uuid.UUID(candidate_id),
            position="board_seat",
            vote_rank=1,
        )
        assert error is None
        assert vote is not None
        assert vote.vote_rank == 1

    async def test_simple_item_in_ranked_election_needs_no_rank(
        self, db_session: AsyncSession
    ):
        svc, raw, candidate_id, _second = await _setup(
            db_session, "ranked_choice", "simple_majority"
        )
        vote, error = await svc.cast_vote_with_token(
            token=raw,
            candidate_id=uuid.UUID(candidate_id),
            position="board_seat",
        )
        assert error is None
        assert vote is not None
        assert vote.vote_rank is None

    async def test_simple_item_in_ranked_election_refuses_a_rank(
        self, db_session: AsyncSession
    ):
        svc, raw, candidate_id, _second = await _setup(
            db_session, "ranked_choice", "simple_majority"
        )
        vote, error = await svc.cast_vote_with_token(
            token=raw,
            candidate_id=uuid.UUID(candidate_id),
            position="board_seat",
            vote_rank=1,
        )
        assert vote is None
        assert error == "vote_rank is not applicable for this voting method"

    async def test_ranked_item_takes_a_second_rank(self, db_session: AsyncSession):
        """The first rank covers the item's position; the token must stay
        live for the next rank, as it does when the election itself is
        ranked."""
        svc, raw, first, second = await _setup(
            db_session, "simple_majority", "ranked_choice"
        )
        vote1, error1 = await svc.cast_vote_with_token(
            token=raw,
            candidate_id=uuid.UUID(first),
            position="board_seat",
            vote_rank=1,
        )
        assert error1 is None
        vote2, error2 = await svc.cast_vote_with_token(
            token=raw,
            candidate_id=uuid.UUID(second),
            position="board_seat",
            vote_rank=2,
        )
        assert error2 is None
        assert vote2 is not None
        assert vote2.vote_rank == 2
