"""Member offboarding paths that a second actor or a second click could corrupt.

Application review A6, pass 6:

- LIFE-8: resolving a departure-clearance line as returned unassigned the item
  from whoever held it *now*. A helmet taken back through the inventory
  screens and reissued was silently unassigned when the departed member's old
  clearance line was later marked returned, instead of reconciling the original
  assignment recorded on that line.
- LIFE-9: opening a clearance checked for an open one and then inserted, with
  no lock, so two requests arriving together opened two clearances for one
  member.
- LIFE-10: reactivating an archived member checked the status and then opened
  a new service stint, with no lock, so a double-click recorded two open
  stints and the member's length of service counted twice.

The two races cannot be produced on one connection, so their tests assert the
mechanism instead: the member row is read ``FOR UPDATE`` before the decision,
and the existence check is itself a locking read (CLAUDE.md pitfall #27).
"""

import uuid
from contextlib import contextmanager
from decimal import Decimal

import pytest
from sqlalchemy import event, select, text
from sqlalchemy.orm.attributes import set_committed_value

from app.core.database import database_manager
from app.models.inventory import ClearanceLineDisposition, InventoryItem, ItemCondition
from app.services.departure_clearance_service import DepartureClearanceService
from app.services.inventory_service import InventoryService
from app.services.member_archive_service import reactivate_member

pytestmark = pytest.mark.integration


async def _org(db):
    org_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Lifecycle FD', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"life-{org_id[:8]}"},
    )
    return org_id


async def _member(db, org_id, status="active"):
    user_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, last_name, "
            "email, password_hash, status) VALUES (:id, :org, :un, 'Pat', 'Lee', "
            ":em, 'hashed', :status)"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"m{user_id[:8]}",
            "em": f"m{user_id[:8]}@test.example",
            "status": status,
        },
    )
    await db.flush()
    return user_id


@contextmanager
def _captured_sql(db):
    statements: list[str] = []

    def record(conn, cursor, statement, parameters, context, executemany):
        statements.append(" ".join(statement.split()))

    engine = db.bind.sync_engine
    event.listen(engine, "before_cursor_execute", record)
    try:
        yield statements
    finally:
        event.remove(engine, "before_cursor_execute", record)


class TestAClearanceLineOnlyReturnsWhatTheMemberHolds:
    @pytest.mark.parametrize("reissue_to_same_member", [False, True])
    async def test_marking_returned_leaves_new_assignment_alone(
        self, db_session, reissue_to_same_member
    ):
        org_id = await _org(db_session)
        departing = await _member(db_session, org_id, status="dropped_voluntary")
        quartermaster = await _member(db_session, org_id)
        clearance_officer = await _member(db_session, org_id)
        new_holder = departing if reissue_to_same_member else quartermaster
        inventory = InventoryService(db_session)
        item, _ = await inventory.create_item(
            organization_id=uuid.UUID(org_id),
            item_data={
                "name": "Helmet",
                "serial_number": "HELMET-001",
                "condition": "good",
                "status": "available",
            },
            created_by=uuid.UUID(departing),
        )
        original, err = await inventory.assign_item_to_user(
            item_id=uuid.UUID(item.id),
            user_id=uuid.UUID(departing),
            organization_id=uuid.UUID(org_id),
            assigned_by=uuid.UUID(departing),
        )
        assert err is None
        clearances = DepartureClearanceService(db_session)
        clearance, err = await clearances.initiate_clearance(
            user_id=departing,
            organization_id=org_id,
            initiated_by=quartermaster,
        )
        assert err is None
        line_id = clearance.line_items[0].id
        assert str(clearance.line_items[0].source_id) == str(original.id)

        ok, err = await inventory.unassign_item(
            item_id=uuid.UUID(item.id),
            organization_id=uuid.UUID(org_id),
            returned_by=uuid.UUID(quartermaster),
            return_condition=ItemCondition.GOOD,
            return_notes="Returned at the inventory desk",
        )
        assert ok, err
        await db_session.refresh(original)
        returned_date = original.returned_date
        assert returned_date is not None
        replacement, err = await inventory.assign_item_to_user(
            item_id=uuid.UUID(item.id),
            user_id=uuid.UUID(new_holder),
            organization_id=uuid.UUID(org_id),
            assigned_by=uuid.UUID(quartermaster),
        )
        assert err is None

        line, err = await clearances.resolve_line_item(
            clearance_item_id=str(line_id),
            clearance_id=str(clearance.id),
            organization_id=org_id,
            resolved_by=clearance_officer,
            disposition="returned_damaged",
            resolution_notes="Reconciled on departure clearance",
        )

        assert err is None
        assert line.disposition == ClearanceLineDisposition.RETURNED_DAMAGED
        assert str(line.resolved_by) == clearance_officer
        await db_session.refresh(original)
        await db_session.refresh(replacement)
        assert not original.is_active
        assert original.returned_date == returned_date
        assert str(original.returned_by) == quartermaster
        assert original.return_condition == ItemCondition.GOOD
        assert original.return_notes == "Returned at the inventory desk"
        assert replacement.is_active
        assert replacement.returned_date is None
        assert replacement.returned_by is None
        holder = (
            await db_session.execute(
                select(InventoryItem.assigned_to_user_id)
                .where(InventoryItem.id == item.id)
                .execution_options(populate_existing=True)
            )
        ).scalar_one()
        assert str(holder) == new_holder


class TestResolvingAClearanceLineIsSerialized:
    async def test_second_officer_cannot_overwrite_first_resolution(self, db_session):
        org_id = await _org(db_session)
        member = await _member(db_session, org_id)
        first_officer = await _member(db_session, org_id)
        second_officer = await _member(db_session, org_id)
        inventory = InventoryService(db_session)
        item, err = await inventory.create_item(
            organization_id=uuid.UUID(org_id),
            item_data={"name": "Helmet", "condition": "good", "status": "available"},
            created_by=uuid.UUID(first_officer),
        )
        assert err is None
        _, err = await inventory.assign_item_to_user(
            item_id=uuid.UUID(item.id),
            user_id=uuid.UUID(member),
            organization_id=uuid.UUID(org_id),
            assigned_by=uuid.UUID(first_officer),
        )
        assert err is None
        clearances = DepartureClearanceService(db_session)
        clearance, err = await clearances.initiate_clearance(
            user_id=member,
            organization_id=org_id,
            initiated_by=first_officer,
        )
        assert err is None
        line_id = str(clearance.line_items[0].id)

        with _captured_sql(db_session) as statements:
            first, err = await clearances.resolve_line_item(
                clearance_item_id=line_id,
                clearance_id=str(clearance.id),
                organization_id=org_id,
                resolved_by=first_officer,
                disposition="returned",
                return_condition="good",
                resolution_notes="First officer received the helmet",
            )
        assert err is None
        resolved_at = first.resolved_at

        # Recreate an identity-map entry loaded by the second officer before
        # the first committed, without making a pending write back to MySQL.
        set_committed_value(first, "disposition", ClearanceLineDisposition.PENDING)
        second, err = await clearances.resolve_line_item(
            clearance_item_id=line_id,
            clearance_id=str(clearance.id),
            organization_id=org_id,
            resolved_by=second_officer,
            disposition="returned_damaged",
            return_condition="damaged",
            resolution_notes="Second officer's notes",
        )
        assert second is None
        assert err == "Item already resolved as 'returned'"
        await db_session.refresh(first)
        assert first.disposition == ClearanceLineDisposition.RETURNED
        assert first.return_condition == ItemCondition.GOOD
        assert first.resolved_at == resolved_at
        assert str(first.resolved_by) == first_officer
        assert first.resolution_notes == "First officer received the helmet"

        line_lock = next(
            i
            for i, sql in enumerate(statements)
            if sql.startswith("SELECT")
            and "FROM departure_clearance_items" in sql
            and sql.endswith("FOR UPDATE")
        )
        line_update = next(
            i
            for i, sql in enumerate(statements)
            if sql.startswith("UPDATE departure_clearance_items")
        )
        commit = next(
            i for i, sql in enumerate(statements) if sql.startswith("RELEASE SAVEPOINT")
        )
        assert line_lock < line_update < commit

    @pytest.mark.usefixtures("_initialize_database")
    async def test_resolving_different_lines_counts_both_returns(self):
        sessions = database_manager.session_factory
        async with sessions() as setup:
            org_id = await _org(setup)
            await setup.commit()

        try:
            async with sessions() as setup:
                member = await _member(setup, org_id)
                first_officer = await _member(setup, org_id)
                second_officer = await _member(setup, org_id)
                inventory = InventoryService(setup)
                for name, value in [("Helmet", "25.00"), ("Coat", "75.00")]:
                    item, err = await inventory.create_item(
                        organization_id=uuid.UUID(org_id),
                        item_data={"name": name, "current_value": Decimal(value)},
                        created_by=uuid.UUID(first_officer),
                    )
                    assert err is None
                    _, err = await inventory.assign_item_to_user(
                        item_id=uuid.UUID(item.id),
                        user_id=uuid.UUID(member),
                        organization_id=uuid.UUID(org_id),
                        assigned_by=uuid.UUID(first_officer),
                    )
                    assert err is None
                clearance, err = await DepartureClearanceService(
                    setup
                ).initiate_clearance(
                    user_id=member,
                    organization_id=org_id,
                    initiated_by=first_officer,
                )
                assert err is None
                clearance_id = clearance.id

            async with sessions() as earlier_reader, sessions() as first_resolver:
                second = DepartureClearanceService(earlier_reader)
                # Start the second officer's snapshot before the first returns gear.
                stale = await second.get_clearance(clearance_id, org_id)
                assert stale.items_outstanding == 2
                assert stale.value_outstanding == Decimal("100.00")
                line_ids = {line.item_name: line.id for line in stale.line_items}
                _, err = await DepartureClearanceService(
                    first_resolver
                ).resolve_line_item(
                    line_ids["Helmet"], clearance_id, org_id, first_officer, "returned"
                )
                assert err is None

                _, err = await second.resolve_line_item(
                    line_ids["Coat"], clearance_id, org_id, second_officer, "returned"
                )
                assert err is None

            async with sessions() as verify:
                final = await DepartureClearanceService(verify).get_clearance(
                    clearance_id, org_id
                )
                assert final.items_outstanding == 0
                assert final.items_cleared == 2
                assert final.value_outstanding == Decimal("0.00")
        finally:
            async with sessions() as cleanup:
                for table in (
                    "inventory_notification_queue",
                    "departure_clearances",
                    "inventory_items",
                    "users",
                ):
                    await cleanup.execute(
                        text(f"DELETE FROM {table} WHERE organization_id = :org"),
                        {"org": org_id},
                    )
                await cleanup.execute(
                    text("DELETE FROM organizations WHERE id = :org"), {"org": org_id}
                )
                await cleanup.commit()


class TestOpeningAClearanceIsSerializedPerMember:
    async def test_the_member_is_locked_and_the_open_check_is_a_locking_read(
        self, db_session
    ):
        org_id = await _org(db_session)
        departing = await _member(db_session, org_id, status="dropped_voluntary")
        officer = await _member(db_session, org_id)

        with _captured_sql(db_session) as statements:
            clearance, err = await DepartureClearanceService(
                db_session
            ).initiate_clearance(
                user_id=departing,
                organization_id=org_id,
                initiated_by=officer,
            )
        assert err is None
        assert clearance is not None

        locked_member = [
            s
            for s in statements
            if s.startswith("SELECT") and "FROM users" in s and s.endswith("FOR UPDATE")
        ]
        open_check = [
            s
            for s in statements
            if s.startswith("SELECT")
            and "FROM departure_clearances" in s
            and "WHERE" in s
            and "status IN" in s
        ]
        assert locked_member, "the departing member's row is not locked"
        assert open_check, "no open-clearance check was issued"
        assert all(s.endswith("FOR UPDATE") for s in open_check)


class TestReactivationIsSerializedPerMember:
    async def test_the_member_is_read_for_update_before_the_status_check(
        self, db_session
    ):
        org_id = await _org(db_session)
        member = await _member(db_session, org_id, status="archived")
        officer = await _member(db_session, org_id)

        with _captured_sql(db_session) as statements:
            await reactivate_member(
                db_session,
                user_id=member,
                organization_id=org_id,
                reactivated_by=officer,
            )

        member_reads = [
            s for s in statements if s.startswith("SELECT") and "FROM users" in s
        ]
        assert member_reads, "reactivation read no member row"
        assert member_reads[0].endswith("FOR UPDATE")
