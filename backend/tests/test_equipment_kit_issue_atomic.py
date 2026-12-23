"""A kit is issued whole or not at all (app review B3 pass 9, INV2-38).

Each line used to go through ``issue_from_pool`` or ``assign_item_to_user``,
which commit on their own, so a required line failing part-way through left
the earlier lines issued behind a 400. A retry then issued them a second time.
"""

import uuid

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.inventory import InventoryItem, ItemIssuance
from app.services.inventory_service import InventoryService

pytestmark = [pytest.mark.integration]


@pytest.fixture
async def org_and_member(db_session: AsyncSession):
    org_id = str(uuid.uuid4())
    user_id = str(uuid.uuid4())
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Kit Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"kit-{org_id[:8]}"},
    )
    await db_session.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :org, :un, 'Sam', 'Ortiz', :em, 'hashed', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"sam{user_id[:6]}",
            "em": f"sam{user_id[:6]}@test.com",
        },
    )
    await db_session.flush()
    return org_id, user_id


async def _pool_item(svc: InventoryService, org_id: str, user_id: str, name, qty):
    item, err = await svc.create_item(
        organization_id=uuid.UUID(org_id),
        item_data={
            "name": name,
            "condition": "good",
            "tracking_type": "pool",
            "quantity": qty,
        },
        created_by=uuid.UUID(user_id),
    )
    assert err is None
    assert item is not None
    return item


async def _kit(svc, org_id, user_id, lines):
    kit, err = await svc.create_equipment_kit(
        organization_id=uuid.UUID(org_id),
        data={
            "name": "Recruit Kit",
            "line_items": [
                {
                    "item_id": item.id,
                    "item_name": item.name,
                    "quantity": qty,
                    "optional": optional,
                }
                for item, qty, optional in lines
            ],
        },
        created_by=uuid.UUID(user_id),
    )
    assert err is None
    assert kit is not None
    return kit


async def _issued(db: AsyncSession, user_id: str) -> list[str]:
    rows = await db.execute(
        select(ItemIssuance.item_id).where(ItemIssuance.user_id == user_id)
    )
    return list(rows.scalars().all())


async def _on_hand(db: AsyncSession, item_id: str) -> int:
    row = await db.execute(
        select(InventoryItem.quantity)
        .where(InventoryItem.id == item_id)
        .execution_options(populate_existing=True)
    )
    return row.scalar_one()


class TestKitIssueIsAllOrNothing:

    async def test_a_failing_required_line_issues_nothing(
        self, db_session, org_and_member
    ):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        # Two lines drawing six each from a pool of ten: whichever line runs
        # second fails, so the test does not depend on the order the kit's
        # lines load in (the relationship has no order_by).
        polo = await _pool_item(svc, org_id, user_id, "Polo", 10)
        kit = await _kit(svc, org_id, user_id, [(polo, 6, False), (polo, 6, False)])
        # The rollback expires every loaded object, so read the ids first.
        polo_id, kit_id = polo.id, kit.id

        issued, err = await svc.issue_kit_to_member(
            kit_id=uuid.UUID(kit_id),
            user_id=uuid.UUID(user_id),
            organization_id=uuid.UUID(org_id),
            issued_by=uuid.UUID(user_id),
        )

        assert issued == 0
        assert err is not None
        assert "Insufficient stock" in err
        assert await _issued(db_session, user_id) == []
        assert await _on_hand(db_session, polo_id) == 10

    async def test_a_failing_optional_line_is_skipped_and_the_rest_issued(
        self, db_session, org_and_member
    ):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        polo = await _pool_item(svc, org_id, user_id, "Polo", 10)
        boots = await _pool_item(svc, org_id, user_id, "Boots", 0)
        kit = await _kit(svc, org_id, user_id, [(polo, 3, False), (boots, 1, True)])

        issued, err = await svc.issue_kit_to_member(
            kit_id=uuid.UUID(kit.id),
            user_id=uuid.UUID(user_id),
            organization_id=uuid.UUID(org_id),
            issued_by=uuid.UUID(user_id),
        )

        assert err is None
        assert issued == 1
        assert await _issued(db_session, user_id) == [polo.id]
        assert await _on_hand(db_session, polo.id) == 7
        assert await _on_hand(db_session, boots.id) == 0

    async def test_an_optional_line_that_could_not_go_out_is_named(
        self, db_session, org_and_member
    ):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        gloves = await _pool_item(svc, org_id, user_id, "Gloves", 5)
        hood = await _pool_item(svc, org_id, user_id, "Hood", 0)
        kit = await _kit(svc, org_id, user_id, [(gloves, 1, False), (hood, 1, True)])

        left_out: list[str] = []
        issued, err = await svc.issue_kit_to_member(
            kit_id=uuid.UUID(kit.id),
            user_id=uuid.UUID(user_id),
            organization_id=uuid.UUID(org_id),
            issued_by=uuid.UUID(user_id),
            left_out=left_out,
        )

        assert err is None
        assert issued == 1
        assert left_out == ["Hood"]

    async def test_only_an_optional_line_can_be_skipped(
        self, db_session, org_and_member
    ):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        gloves = await _pool_item(svc, org_id, user_id, "Gloves", 5)
        hood = await _pool_item(svc, org_id, user_id, "Hood", 5)
        kit = await _kit(svc, org_id, user_id, [(gloves, 1, False), (hood, 1, True)])
        stored = await svc.get_equipment_kit_by_id(uuid.UUID(kit.id), org_id)
        assert stored is not None
        required, optional = (
            next(li.id for li in stored.line_items if li.item_name == name)
            for name in ("Gloves", "Hood")
        )

        async def issue(skipped):
            return await svc.issue_kit_to_member(
                kit_id=uuid.UUID(kit.id),
                user_id=uuid.UUID(user_id),
                organization_id=uuid.UUID(org_id),
                issued_by=uuid.UUID(user_id),
                skipped_lines=skipped,
            )

        gloves_id = gloves.id
        refused, err = await issue({required})
        assert refused == 0
        assert err == "Only an optional line of this kit can be left out"

        _, err = await issue({optional})
        assert err is None
        assert await _issued(db_session, user_id) == [gloves_id]
