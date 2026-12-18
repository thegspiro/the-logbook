"""A voter override lets the member vote on every item, at vote time too.

The roster, the preview, the emailed ballot and its token all treat an
override as admitting the member to every ballot item and position, past
their voter types and attendance rules. ``check_voter_eligibility`` skipped
the tier and election-wide rules for an override but still applied an
item's voter types and attendance, and a position's voter types, so the
member the roster promised a ballot was refused in the app.
"""

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.models.election import Election, ElectionStatus
from app.services.election_service import ElectionService

pytestmark = pytest.mark.unit

USER_ID = str(uuid.uuid4())


def _result(value=None, rows=None):
    result = MagicMock()
    result.scalar_one_or_none.return_value = value
    result.scalars.return_value.all.return_value = rows or []
    return result


def _election(**ballot):
    now = datetime.now(timezone.utc)
    return Election(
        id=str(uuid.uuid4()),
        organization_id=str(uuid.uuid4()),
        title="Annual",
        status=ElectionStatus.OPEN,
        start_date=now - timedelta(hours=1),
        end_date=now + timedelta(hours=1),
        voter_overrides=[{"user_id": USER_ID, "reason": "joined at the meeting"}],
        eligible_voters=None,
        eligible_roster_snapshot=None,
        voting_method="simple_majority",
        max_votes_per_position=1,
        **ballot,
    )


async def _check(election, position):
    member = SimpleNamespace(
        id=USER_ID, membership_type="probationary", roles=[], status="active"
    )
    db = MagicMock()
    db.execute = AsyncMock(
        side_effect=[_result(election), _result(member), _result(None), _result()]
    )
    return await ElectionService(db).check_voter_eligibility(
        USER_ID, uuid.UUID(election.id), election.organization_id, position
    )


async def test_an_override_votes_on_an_item_outside_its_voter_types():
    election = _election(
        positions=[],
        ballot_items=[
            {
                "id": "item_3_camera",
                "type": "general_vote",
                "title": "Purchase a thermal imaging camera",
                "vote_type": "approval",
                "eligible_voter_types": ["regular", "life"],
                "require_attendance": True,
            }
        ],
    )
    verdict = await _check(election, "item_3_camera")
    assert verdict.is_eligible is True, verdict.reason


async def test_an_override_votes_for_a_position_outside_its_voter_types():
    election = _election(
        positions=["Treasurer"],
        ballot_items=[],
        position_eligibility={"Treasurer": {"voter_types": ["life"]}},
    )
    verdict = await _check(election, "Treasurer")
    assert verdict.is_eligible is True, verdict.reason
