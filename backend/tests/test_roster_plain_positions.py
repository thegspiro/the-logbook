"""The eligibility roster counts the plain positions no ballot item claims.

Both ballots show such a position as a race of its own, and the send mails a
member eligible only for one. The roster counted only the stored items, so
that member read "will not receive a ballot", and the roll frozen from the
roster at open left them off, after which the send skipped them as off the
roll: a member entitled to vote for Treasurer never got a ballot.
"""

import secrets
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.election_service import ElectionService, position_item_id

pytestmark = pytest.mark.integration

# An item only members checked in at the meeting may vote on. Nobody here is
# checked in, so the Treasurer race is the member's only eligible contest.
ATTENDANCE_ITEM = (
    '[{"id": "item-bylaw", "type": "general_vote", "title": "Bylaw change", '
    '"vote_type": "approval", "eligible_voter_types": ["all"], '
    '"require_attendance": true}]'
)


@pytest.fixture
async def mixed_election(db_session: AsyncSession):
    org_id = str(uuid.uuid4())
    election_id = str(uuid.uuid4())
    member_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc)

    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, "
            "timezone) VALUES (:id, 'Plain FD', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"plain-{org_id[:8]}"},
    )
    await db_session.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) VALUES "
            "(:id, :org, :un, 'Robin', 'Vale', :em, 'hashed', 'active')"
        ),
        {
            "id": member_id,
            "org": org_id,
            "un": f"plain-{member_id[:8]}",
            "em": f"plain-{member_id[:8]}@example.com",
        },
    )
    await db_session.execute(
        text(
            "INSERT INTO elections (id, organization_id, title, election_type, "
            "positions, ballot_items, start_date, end_date, status, "
            "anonymous_voting, allow_write_ins, max_votes_per_position, "
            "voting_method, victory_condition, voter_anonymity_salt, "
            "quorum_type, created_by, email_sent, results_visible_immediately, "
            "enable_runoffs, runoff_type, max_runoff_rounds, is_runoff, "
            "runoff_round, created_at, updated_at) VALUES "
            "(:id, :org, 'Annual 2026', 'officer', '[\"Treasurer\"]', :items, "
            ":start, :end, 'draft', 1, 0, 1, 'simple_majority', 'most_votes', "
            ":salt, 'none', :creator, 0, 0, 0, 'top_two', 3, 0, 0, NOW(), NOW())"
        ),
        {
            "id": election_id,
            "org": org_id,
            "items": ATTENDANCE_ITEM,
            "start": now + timedelta(days=1),
            "end": now + timedelta(days=2),
            "salt": secrets.token_hex(32),
            "creator": member_id,
        },
    )
    await db_session.flush()
    return {"org_id": org_id, "election_id": election_id, "member_id": member_id}


async def test_a_member_eligible_only_for_a_plain_position_gets_a_ballot(
    db_session: AsyncSession, mixed_election
):
    roster = await ElectionService(db_session).get_eligibility_roster(
        uuid.UUID(mixed_election["election_id"]),
        uuid.UUID(mixed_election["org_id"]),
    )
    member = roster["roster"][0]

    assert member["user_id"] == mixed_election["member_id"]
    assert member["will_receive_ballot"] is True
    assert member["ineligibility_reason"] is None
    assert member["eligible_item_count"] == 1
    assert member["total_item_count"] == 2
    races = {i["ballot_item_title"]: i for i in member["item_eligibility"]}
    assert races["Bylaw change"]["eligible"] is False
    assert races["Treasurer"]["eligible"] is True
    assert races["Treasurer"]["ballot_item_id"] == position_item_id("Treasurer")
