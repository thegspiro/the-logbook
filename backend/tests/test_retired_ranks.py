"""A retired rank is given to nobody new and is unchanged for its holders.

Owner decision, 2026-12-23: the ranks screen can retire a rank. It leaves the
rank pickers, and the members who already hold it keep it: their rank still
reads by its name, still opens the seats it opened, and does not stop an
officer saving the rest of their profile.
"""

import uuid

import pytest
from fastapi import HTTPException
from sqlalchemy import text

from app.api.v1.endpoints.users import _canonical_rank_or_400
from app.models.membership_pipeline import ProspectiveMember, ProspectStatus
from app.models.user import User
from app.services.document_provenance import preparer_label
from app.services.inventory_service import InventoryService
from app.services.membership_pipeline_service import MembershipPipelineService
from app.services.operational_rank_service import (
    OperationalRankService,
    rank_retired_message,
)
from app.services.reports_service import ReportsService
from app.services.scheduling_service import SchedulingService
from app.services.shift_eligibility_service import ShiftEligibilityService

pytestmark = [pytest.mark.integration]


async def _department(db):
    """A department whose Commodore rank is retired, and one member holding it."""
    org_id, member_id = str(uuid.uuid4()), str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, "
            "timezone) VALUES (:id, 'Retired Ranks', 'fire_department', :slug, "
            "'America/New_York')"
        ),
        {"id": org_id, "slug": f"rr-{org_id[:8]}"},
    )
    for order, (code, name, active) in enumerate(
        [("commodore", "Fleet Commodore", False), ("captain", "Captain", True)]
    ):
        await db.execute(
            text(
                "INSERT INTO operational_ranks (id, organization_id, rank_code, "
                "display_name, sort_order, is_active, eligible_positions) VALUES "
                "(:id, :org, :code, :name, :order, :active, '[\"officer\"]')"
            ),
            {
                "id": str(uuid.uuid4()),
                "org": org_id,
                "code": code,
                "name": name,
                "order": order,
                "active": active,
            },
        )
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status, `rank`) VALUES (:id, :org, "
            ":name, 'Dana', 'Reyes', :email, 'x', 'active', 'commodore')"
        ),
        {
            "id": member_id,
            "org": org_id,
            "name": f"rr-{member_id[:8]}",
            "email": f"{member_id[:8]}@example.org",
        },
    )
    await db.flush()
    member = await db.get(User, member_id)
    return org_id, member


async def test_a_retired_rank_is_not_given_to_a_member(db_session):
    org_id, _ = await _department(db_session)

    with pytest.raises(HTTPException) as exc:
        await _canonical_rank_or_400("Commodore", org_id, db_session)

    assert exc.value.status_code == 400
    assert exc.value.detail == rank_retired_message("commodore")


async def test_nor_to_a_member_who_holds_another_rank(db_session):
    org_id, _ = await _department(db_session)

    with pytest.raises(HTTPException):
        await _canonical_rank_or_400(
            "commodore", org_id, db_session, held_rank="captain"
        )


async def test_its_holder_can_be_saved_with_it(db_session):
    org_id, member = await _department(db_session)

    saved = await _canonical_rank_or_400(
        "commodore", org_id, db_session, held_rank=member.rank
    )

    assert saved == "commodore"


async def test_a_setup_account_is_not_given_it(db_session):
    org_id, _ = await _department(db_session)
    service = OperationalRankService(db_session)

    assert await service.resolve_configured_rank_code(org_id, "commodore") is None
    assert await service.resolve_configured_rank_code(org_id, "captain") == "captain"


async def test_its_holder_is_not_reported_as_having_an_unknown_rank(db_session):
    org_id, _ = await _department(db_session)

    assert await OperationalRankService(db_session).validate_ranks(org_id) == []


async def test_its_holder_keeps_the_seats_it_opens(db_session):
    org_id, member = await _department(db_session)
    service = ShiftEligibilityService(db_session)

    assert await service.get_eligible_positions(member, org_id) == ["officer"]
    roster = await service.get_position_roster(org_id, "officer")
    assert [
        (m["user_id"], m["sources"], m["rank_display_name"]) for m in roster["members"]
    ] == [
        (
            str(member.id),
            [{"type": "rank", "label": "Fleet Commodore"}],
            "Fleet Commodore",
        )
    ]


async def test_its_holder_is_still_named_by_it(db_session):
    org_id, member = await _department(db_session)

    assert (await preparer_label(db_session, member)) == "Dana Reyes, Fleet Commodore"
    ranks = await ReportsService(db_session)._get_rank_display_map(org_id)
    assert ranks["commodore"] == "Fleet Commodore"
    crew = await SchedulingService(db_session)._current_member_entries(org_id)
    assert crew[str(member.id)]["rank_display_name"] == "Fleet Commodore"


async def test_the_impact_planner_offers_it_only_while_a_member_holds_it(db_session):
    org_id, member = await _department(db_session)
    service = InventoryService(db_session)

    held = (await service.get_impact_planner_options(org_id))["ranks"]
    member.rank = "captain"
    await db_session.flush()
    unheld = (await service.get_impact_planner_options(org_id))["ranks"]

    assert held == [
        {"value": "commodore", "label": "Fleet Commodore"},
        {"value": "captain", "label": "Captain"},
    ]
    assert unheld == [{"value": "captain", "label": "Captain"}]


async def test_converting_an_applicant_says_the_rank_is_retired(db_session):
    org_id, _ = await _department(db_session)
    prospect = ProspectiveMember(
        organization_id=org_id,
        first_name="Sam",
        last_name="Ortiz",
        email="sam.ortiz@example.org",
        status=ProspectStatus.ACTIVE,
    )
    db_session.add(prospect)
    await db_session.flush()

    result = await MembershipPipelineService(db_session).transfer_to_membership(
        prospect_id=prospect.id,
        organization_id=org_id,
        transferred_by=None,
        username="sortiz",
        rank="commodore",
    )

    assert result["success"] is False
    assert result["message"] == rank_retired_message("commodore")
