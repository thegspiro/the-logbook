"""
What the rank list says an officer may give.

``GET /operational-ranks`` offered every rank, and giving one that grants more
than the caller holds is refused *and* reported as an escalation attempt, so an
officer following the screen raised security alerts. The list now carries the
server's own answer, read from the same stored permissions.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from app.api.dependencies import PaginationParams
from app.api.v1.endpoints import operational_ranks as ranks_endpoint
from app.api.v1.endpoints import users as users_endpoint
from app.models.operational_rank import OperationalRank
from app.models.user import Organization, Position


@pytest.mark.integration
async def test_can_assign_is_what_giving_the_rank_would_decide(db_session, monkeypatch):
    monkeypatch.setattr(
        users_endpoint, "report_privilege_escalation_attempt", AsyncMock()
    )
    org = Organization(
        id=str(uuid.uuid4()),
        name="Ceiling Department",
        slug=f"ceiling-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    codes = ["fire_chief", "captain", "firefighter", "battalion_chief"]
    for order, code in enumerate(codes):
        db_session.add(
            OperationalRank(
                organization_id=org.id,
                rank_code=code,
                display_name=code.replace("_", " ").title(),
                sort_order=order,
            )
        )
    # The department's own lists, which differ from the registry's: captain
    # grants something the officer holds, firefighter something they do not.
    stored = {"captain": ["events.view"], "firefighter": ["finance.manage"]}
    for slug, permissions in stored.items():
        db_session.add(
            Position(
                organization_id=org.id,
                name=slug.title(),
                slug=slug,
                permissions=permissions,
                is_system=True,
                priority=10,
            )
        )
    await db_session.flush()
    held = SimpleNamespace(slug="clerk", permissions=["events.view", "members.manage"])
    officer = SimpleNamespace(
        id=str(uuid.uuid4()),
        username="officer",
        organization_id=org.id,
        rank=None,
        status="active",
        positions=[held],
        roles=[held],
    )

    listed = await ranks_endpoint.list_ranks(
        is_active=None,
        pagination=PaginationParams(skip=0, limit=100),
        db=db_session,
        current_user=officer,
    )
    offered = {rank.rank_code: rank.can_assign for rank in listed}

    decided = {}
    for code in codes:
        try:
            await users_endpoint._enforce_rank_grant_ceiling(
                officer, code, db_session, None
            )
            decided[code] = True
        except HTTPException:
            decided[code] = False
    assert (
        offered
        == decided
        == {
            "fire_chief": False,
            "captain": True,
            "firefighter": False,
            "battalion_chief": True,
        }
    )
