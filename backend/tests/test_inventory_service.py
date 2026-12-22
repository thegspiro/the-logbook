"""
Inventory Service Unit Tests

Tests for InventoryService business logic using mocked database sessions.

Covers:
  - State-validation logic (_validate_item_state)
  - Category requirement enforcement (_validate_category_requirements)
  - Create item validation paths (state, category, serial, negative pool qty)
  - Create / update / rename categories
  - Serial number uniqueness checks
  - Update item validation paths (not found, invalid state, negative pool qty)
  - Retire item precondition checks (assigned, checked-out, pool issuances)
  - Checkout / check-in item logic
  - Assign / unassign availability checks
  - Pool issuance stock validation
  - Status transition matrix
"""

from datetime import date
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import UUID, uuid4

import pytest

from app.models.inventory import (
    InventoryItem,
    InventoryNfcScan,
    InventoryNfcScanAction,
    ItemCondition,
    ItemStatus,
    TrackingType,
)
from app.services.inventory_service import InventoryService

# ============================================
# Fixtures
# ============================================


class _SavepointCM:
    """Stand-in for db.begin_nested()'s async savepoint context manager."""

    async def __aenter__(self):
        return None

    async def __aexit__(self, *exc):
        return False  # don't suppress — errors propagate to the caller


@pytest.fixture
def mock_db():
    """Create a mock async database session."""
    db = AsyncMock()
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.rollback = AsyncMock()
    db.refresh = AsyncMock()
    db.execute = AsyncMock()
    # log_audit_event() opens a savepoint. Left as an AsyncMock, begin_nested()
    # returns a coroutine that is never awaited, surfacing as a RuntimeWarning
    # from audit.py at collection time.
    db.begin_nested = MagicMock(side_effect=lambda: _SavepointCM())
    return db


@pytest.fixture
def service(mock_db):
    """Create an InventoryService with a mocked db."""
    svc = InventoryService(mock_db)
    # Sequential barcode assignment hits the DB (locks the org row, reads the
    # per-org counter); it has its own dedicated tests in test_inventory_barcode.py.
    # Stub it here so create_item tests don't exercise it through the generic mock.
    svc._next_sequential_barcode = AsyncMock(return_value="INV-000001")
    return svc


@pytest.fixture
def org_id():
    return str(uuid4())


@pytest.fixture
def user_id():
    return str(uuid4())


# ============================================
# State Validation Tests
# ============================================


class TestValidateItemState:
    """Tests for _validate_item_state static method."""

    def test_valid_available_good(self):
        result = InventoryService._validate_item_state(
            ItemStatus.AVAILABLE, ItemCondition.GOOD
        )
        assert result is None

    def test_valid_assigned_excellent(self):
        result = InventoryService._validate_item_state(
            ItemStatus.ASSIGNED, ItemCondition.EXCELLENT, assigned_to_user_id="user-123"
        )
        assert result is None

    def test_retired_requires_retired_condition(self):
        result = InventoryService._validate_item_state(
            ItemStatus.RETIRED, ItemCondition.GOOD
        )
        assert result is not None
        assert "retired" in result.lower()

    def test_retired_with_retired_condition_is_valid(self):
        result = InventoryService._validate_item_state(
            ItemStatus.RETIRED, ItemCondition.RETIRED
        )
        assert result is None

    def test_assigned_requires_user(self):
        result = InventoryService._validate_item_state(
            ItemStatus.ASSIGNED, ItemCondition.GOOD, assigned_to_user_id=None
        )
        assert result is not None
        assert "assigned user" in result.lower() or "requires" in result.lower()

    def test_assigned_with_user_is_valid(self):
        result = InventoryService._validate_item_state(
            ItemStatus.ASSIGNED, ItemCondition.GOOD, assigned_to_user_id="user-123"
        )
        assert result is None

    def test_checked_out_any_condition(self):
        """Checked-out items accept any non-retired condition."""
        result = InventoryService._validate_item_state(
            ItemStatus.CHECKED_OUT, ItemCondition.FAIR
        )
        assert result is None

    def test_in_maintenance_any_condition(self):
        result = InventoryService._validate_item_state(
            ItemStatus.IN_MAINTENANCE, ItemCondition.DAMAGED
        )
        assert result is None

    def test_lost_any_condition(self):
        result = InventoryService._validate_item_state(
            ItemStatus.LOST, ItemCondition.POOR
        )
        assert result is None


# ============================================
# Category Requirement Validation Tests
# ============================================


class TestStateInvariantRepair:
    """The pair rule arrived as a write-time validator after rows carrying the
    forbidden combinations already existed, and several write paths kept
    producing more. These cover the two halves that make it hold."""

    def test_retired_condition_maps_to_retired_status(self):
        """Omitting RETIRED from the mapping produced AVAILABLE + retired —
        a pair _VALID_STATE_COMBOS itself rejects."""
        assert (
            InventoryService._status_from_condition(ItemCondition.RETIRED)
            == ItemStatus.RETIRED
        )

    def test_unsafe_conditions_map_to_maintenance(self):
        for cond in (
            ItemCondition.POOR,
            ItemCondition.DAMAGED,
            ItemCondition.OUT_OF_SERVICE,
        ):
            assert (
                InventoryService._status_from_condition(cond)
                == ItemStatus.IN_MAINTENANCE
            ), cond

    def test_enforce_quarantines_an_unsafe_available_item(self):
        item = _make_item(status=ItemStatus.AVAILABLE, condition=ItemCondition.DAMAGED)
        InventoryService._enforce_state_invariant(item)
        assert item.status == ItemStatus.IN_MAINTENANCE
        assert item.condition == ItemCondition.DAMAGED

    def test_completing_work_keeps_a_retired_item_retired(self):
        item = _make_item(
            status=ItemStatus.RETIRED, condition=ItemCondition.RETIRED, active=False
        )

        InventoryService._apply_completion_to_item(
            item,
            maintenance_type="cleaning",
            completed=None,
            next_due_date=None,
            passed=None,
            condition_after=ItemCondition.GOOD,
        )

        assert item.status == ItemStatus.RETIRED
        assert item.condition == ItemCondition.RETIRED
        assert item.active is False

    @pytest.mark.parametrize("passed", [True, False])
    def test_retired_inspection_updates_dates_without_changing_retirement(self, passed):
        item = _make_item(
            status=ItemStatus.RETIRED,
            condition=ItemCondition.RETIRED,
            active=False,
            last_inspection_date=date(2026, 1, 1),
            next_inspection_due=date(2026, 1, 31),
            inspection_interval_days=30,
        )

        InventoryService._apply_completion_to_item(
            item,
            maintenance_type="inspection",
            completed=date(2026, 2, 1),
            next_due_date=None,
            passed=passed,
            condition_after=ItemCondition.GOOD,
        )

        assert item.last_inspection_date == date(2026, 2, 1)
        assert item.next_inspection_due == date(2026, 3, 3)
        assert item.status == ItemStatus.RETIRED
        assert item.condition == ItemCondition.RETIRED
        assert item.active is False

    def test_enforce_leaves_a_legal_pair_alone(self):
        item = _make_item(status=ItemStatus.AVAILABLE, condition=ItemCondition.GOOD)
        InventoryService._enforce_state_invariant(item)
        assert item.status == ItemStatus.AVAILABLE

    def test_enforce_leaves_issued_gear_assigned(self):
        """ASSIGNED is only invalid when nobody holds the item.

        The helper defaults assigned_to_user_id to None, so passing the item's
        status and condition alone made every assigned item fail the
        "requires an assigned user" rule. Completing a maintenance record on
        gear that is out with a member then rewrote its status to AVAILABLE
        while the assignment stayed on the row — the turnout coat is listed as
        ready to issue and is on somebody's back.
        """
        item = _make_item(
            status=ItemStatus.ASSIGNED,
            condition=ItemCondition.GOOD,
            assigned_to_user_id=str(uuid4()),
        )
        InventoryService._enforce_state_invariant(item)
        assert item.status == ItemStatus.ASSIGNED

    def test_enforce_still_rescues_an_assigned_item_with_no_holder(self):
        """The rule is not disabled, only given the assignee it asks about."""
        item = _make_item(
            status=ItemStatus.ASSIGNED,
            condition=ItemCondition.GOOD,
            assigned_to_user_id=None,
        )
        InventoryService._enforce_state_invariant(item)
        assert item.status == ItemStatus.AVAILABLE

    def test_combination_check_can_be_skipped_but_the_user_rule_cannot(self):
        """check_combination=False is for an update that touches neither field.
        The assigned-user rule is about the resulting state, so it still runs."""
        assert (
            InventoryService._validate_item_state(
                ItemStatus.AVAILABLE,
                ItemCondition.DAMAGED,
                check_combination=False,
            )
            is None
        )
        assert InventoryService._validate_item_state(
            ItemStatus.ASSIGNED,
            ItemCondition.GOOD,
            assigned_to_user_id=None,
            check_combination=False,
        )


class TestValidateCategoryRequirements:

    @pytest.mark.asyncio
    async def test_no_category_id_passes(self, service):
        """Items without a category skip validation."""
        result = await service._validate_category_requirements(
            {"name": "Test"}, "org-123"
        )
        assert result is None

    @pytest.mark.asyncio
    async def test_category_not_found_rejected(self, service):
        """An unresolvable (out-of-org) category_id fails closed (XC-1)."""
        service.get_category_by_id = AsyncMock(return_value=None)
        result = await service._validate_category_requirements(
            {"name": "Test", "category_id": str(uuid4())}, "org-123"
        )
        assert result == "Invalid category"

    @pytest.mark.asyncio
    async def test_requires_serial_number_fails_when_missing(self, service):
        """Category requiring serial number rejects items without one."""
        mock_category = MagicMock()
        mock_category.name = "Radios"
        mock_category.requires_serial_number = True
        mock_category.requires_maintenance = False
        service.get_category_by_id = AsyncMock(return_value=mock_category)

        result = await service._validate_category_requirements(
            {"name": "Test Radio", "category_id": str(uuid4())}, "org-123"
        )
        assert result is not None
        assert "serial number" in result.lower()

    @pytest.mark.asyncio
    async def test_requires_serial_number_passes_when_present(self, service):
        mock_category = MagicMock()
        mock_category.name = "Radios"
        mock_category.requires_serial_number = True
        mock_category.requires_maintenance = False
        service.get_category_by_id = AsyncMock(return_value=mock_category)

        result = await service._validate_category_requirements(
            {
                "name": "Test Radio",
                "category_id": str(uuid4()),
                "serial_number": "SN-001",
            },
            "org-123",
        )
        assert result is None

    @pytest.mark.asyncio
    async def test_requires_maintenance_fails_when_no_interval(self, service):
        mock_category = MagicMock()
        mock_category.name = "SCBA"
        mock_category.requires_serial_number = False
        mock_category.requires_maintenance = True
        service.get_category_by_id = AsyncMock(return_value=mock_category)

        result = await service._validate_category_requirements(
            {"name": "SCBA Tank", "category_id": str(uuid4())}, "org-123"
        )
        assert result is not None
        assert "inspection interval" in result.lower()

    @pytest.mark.asyncio
    async def test_requires_maintenance_passes_with_interval(self, service):
        mock_category = MagicMock()
        mock_category.name = "SCBA"
        mock_category.requires_serial_number = False
        mock_category.requires_maintenance = True
        service.get_category_by_id = AsyncMock(return_value=mock_category)

        result = await service._validate_category_requirements(
            {
                "name": "SCBA Tank",
                "category_id": str(uuid4()),
                "inspection_interval_days": 90,
            },
            "org-123",
        )
        assert result is None


# ============================================
# Create Item Tests
# ============================================


class TestCreateItem:

    @pytest.mark.asyncio
    async def test_create_item_success(self, service, mock_db, org_id, user_id):
        """Successfully creating a basic item."""
        service._validate_category_requirements = AsyncMock(return_value=None)
        service._check_serial_number_unique = AsyncMock(return_value=None)

        item, error = await service.create_item(
            organization_id=org_id,
            item_data={
                "name": "Halligan Bar",
                "status": "available",
                "condition": "good",
                "tracking_type": "individual",
            },
            created_by=user_id,
        )
        assert error is None
        # The item, then its creation sighting (owner decision W44-2,
        # 2026-11-01: a new item starts as seen).
        added = [c.args[0] for c in mock_db.add.call_args_list]
        assert [type(a) for a in added] == [InventoryItem, InventoryNfcScan]
        assert added[0].name == "Halligan Bar"
        assert added[1].action == InventoryNfcScanAction.CREATED
        assert added[1].scanned_by == str(user_id)
        mock_db.commit.assert_called_once()

    @pytest.mark.asyncio
    async def test_create_pool_item_accepts_zero_quantity(
        self, service, org_id, user_id
    ):
        """A pool item may be created with nothing on hand.

        This is the shape the checklist builder posts when a crew adds a
        catalog row from an equipment-check position: the row records that the
        item exists, not that any of it is in the stock room.
        """
        service._validate_category_requirements = AsyncMock(return_value=None)

        item, error = await service.create_item(
            organization_id=org_id,
            item_data={
                "name": "Gloves",
                "tracking_type": "pool",
                "quantity": 0,
                "status": "available",
                "condition": "good",
            },
            created_by=user_id,
        )
        assert error is None
        assert item is not None

    @pytest.mark.asyncio
    async def test_create_pool_item_rejects_negative_quantity(
        self, service, org_id, user_id
    ):
        """Zero is a real stock level; a negative one is incoherent."""
        service._validate_category_requirements = AsyncMock(return_value=None)

        item, error = await service.create_item(
            organization_id=org_id,
            item_data={
                "name": "Gloves",
                "tracking_type": "pool",
                "quantity": -1,
                "status": "available",
                "condition": "good",
            },
            created_by=user_id,
        )
        assert item is None
        assert "negative" in error.lower()

    @pytest.mark.asyncio
    async def test_create_item_duplicate_serial_rejected(
        self, service, org_id, user_id
    ):
        """Items with duplicate serial numbers within the org are rejected."""
        service._validate_category_requirements = AsyncMock(return_value=None)
        service._check_serial_number_unique = AsyncMock(
            return_value="Serial number 'SN-001' is already in use"
        )

        item, error = await service.create_item(
            organization_id=org_id,
            item_data={
                "name": "Radio",
                "serial_number": "SN-001",
                "status": "available",
                "condition": "good",
            },
            created_by=user_id,
        )
        assert error is not None
        assert "serial number" in error.lower()

    @pytest.mark.asyncio
    async def test_create_item_invalid_state_rejected(self, service, org_id, user_id):
        """Items with invalid status/condition combos are rejected."""
        service._validate_category_requirements = AsyncMock(return_value=None)
        service._check_serial_number_unique = AsyncMock(return_value=None)

        item, error = await service.create_item(
            organization_id=org_id,
            item_data={
                "name": "Broken Ladder",
                "status": "retired",
                "condition": "good",  # Invalid: retired requires retired condition
            },
            created_by=user_id,
        )
        assert error is not None
        assert "retired" in error.lower() or "invalid" in error.lower()

    @pytest.mark.asyncio
    async def test_create_item_category_validation_fails(
        self, service, org_id, user_id
    ):
        """When category requirements fail, creation is rejected."""
        service._validate_category_requirements = AsyncMock(
            return_value="Category 'Radios' requires a serial number"
        )

        item, error = await service.create_item(
            organization_id=org_id,
            item_data={
                "name": "Radio",
                "category_id": str(uuid4()),
                "status": "available",
                "condition": "good",
            },
            created_by=user_id,
        )
        assert error is not None
        assert "serial number" in error.lower()

    @pytest.mark.asyncio
    async def test_create_item_db_exception_rolls_back(
        self, service, mock_db, org_id, user_id
    ):
        """Database exceptions cause rollback and return error."""
        service._validate_category_requirements = AsyncMock(return_value=None)
        service._check_serial_number_unique = AsyncMock(return_value=None)
        mock_db.commit = AsyncMock(side_effect=Exception("DB connection lost"))

        item, error = await service.create_item(
            organization_id=org_id,
            item_data={
                "name": "Test Item",
                "status": "available",
                "condition": "good",
            },
            created_by=user_id,
        )
        assert error is not None
        assert "DB connection lost" in error
        mock_db.rollback.assert_called_once()


# ============================================
# Create Category Tests
# ============================================


class TestCreateCategory:

    @pytest.fixture(autouse=True)
    def _no_siblings(self, mock_db):
        """create_category now reads the parent's active children for a name
        clash (owner decision 2026-11-01); here there are none. The name rule
        itself is tested against a database in test_inventory_input_rules.py."""
        mock_db.execute.return_value = MagicMock(all=MagicMock(return_value=[]))

    @pytest.mark.asyncio
    async def test_create_category_success(self, service, mock_db, org_id, user_id):
        """Successfully creating a category."""
        category, error = await service.create_category(
            organization_id=org_id,
            category_data={
                "name": "PPE",
                "item_type": "ppe",
                "requires_serial_number": False,
                "requires_maintenance": True,
            },
            created_by=user_id,
        )
        assert error is None
        mock_db.add.assert_called_once()
        mock_db.commit.assert_called_once()

    @pytest.mark.asyncio
    async def test_create_category_renames_metadata(
        self, service, mock_db, org_id, user_id
    ):
        """Metadata key is renamed to extra_data to avoid SQLAlchemy conflict."""
        category, error = await service.create_category(
            organization_id=org_id,
            category_data={
                "name": "Tools",
                "item_type": "tool",
                "metadata": {"custom_field": "value"},
            },
            created_by=user_id,
        )
        assert error is None

    @pytest.mark.asyncio
    async def test_create_category_db_error(self, service, mock_db, org_id, user_id):
        """Database exception returns error and rolls back."""
        mock_db.commit = AsyncMock(side_effect=Exception("Unique constraint"))

        category, error = await service.create_category(
            organization_id=org_id,
            category_data={"name": "Duplicate", "item_type": "other"},
            created_by=user_id,
        )
        assert error is not None
        assert "Unique constraint" in error
        mock_db.rollback.assert_called_once()


# ============================================
# Update Category Tests
# ============================================


class TestUpdateCategory:

    @pytest.mark.asyncio
    async def test_update_category_not_found(self, service, org_id):
        """Updating a non-existent category returns error."""
        service.get_category_by_id = AsyncMock(return_value=None)

        category, error = await service.update_category(
            category_id=str(uuid4()),
            organization_id=org_id,
            update_data={"name": "Updated"},
        )
        assert category is None
        assert error == "Category not found"

    @pytest.mark.asyncio
    async def test_update_category_success(self, service, mock_db, org_id):
        """Successfully updating a category."""
        mock_category = MagicMock()
        mock_category.name = "Old Name"
        service.get_category_by_id = AsyncMock(return_value=mock_category)
        # A rename now checks the siblings for the new name; there are none.
        mock_db.execute.return_value = MagicMock(all=MagicMock(return_value=[]))

        category, error = await service.update_category(
            category_id=str(uuid4()),
            organization_id=org_id,
            update_data={"name": "New Name"},
        )
        assert error is None
        assert mock_category.name == "New Name"

    @pytest.mark.asyncio
    async def test_update_category_rejects_null_name(self, service, org_id):
        """update_category now routes through apply_updates instead of a
        blind setattr loop: an explicit null against name (NOT NULL) is
        caught and returned as a clean error string, not an unhandled
        IntegrityError at commit."""
        from app.models.inventory import InventoryCategory

        category = InventoryCategory(
            id=str(uuid4()), organization_id=org_id, name="Airway", item_type="medical"
        )
        service.get_category_by_id = AsyncMock(return_value=category)

        result, error = await service.update_category(
            category_id=category.id,
            organization_id=org_id,
            update_data={"name": None},
        )
        assert result is None
        assert error is not None
        assert "cannot be cleared" in error.lower()


class TestGetCategoriesDefaultLimit:
    """None of get_categories' three real callers (the medical and gear
    category pickers, and the CSV-import name lookup) pass skip/limit —
    each treats the result as the organization's complete category set,
    with no pagination UI anywhere that could reach a later page. A
    200-row default silently dropped every category past it. The default
    must stay well above any realistic department's category count."""

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_default_limit_is_not_the_old_200_cap(self, service, mock_db, org_id):
        captured = []

        async def cap(stmt, *a, **k):
            captured.append(stmt)
            result = MagicMock()
            result.scalars.return_value.all.return_value = []
            return result

        mock_db.execute = AsyncMock(side_effect=cap)

        await service.get_categories(organization_id=org_id)

        sql = str(captured[0].compile(compile_kwargs={"literal_binds": True}))
        assert "LIMIT 200" not in sql
        assert "LIMIT 5000" in sql


class TestCategoryInDomainForUpdate:
    """category_in_domain defaults to a plain read -- every caller besides
    retire_item's post-lock domain re-check is a stateless preflight with
    nothing of its own to lock. for_update=True is the one opt-in that
    makes it a locking read (Pitfall #27), needed because locking the item
    row does not lock a separate category row, and an earlier plain read
    in the same transaction (the caller's own preflight) already opened
    the REPEATABLE READ snapshot a plain read here would otherwise still
    answer from."""

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_default_is_a_plain_read(self, service, mock_db, org_id):
        captured = []

        async def cap(stmt, *a, **k):
            captured.append(stmt)
            return "cat-1"

        mock_db.scalar = AsyncMock(side_effect=cap)

        await service.category_in_domain("cat-1", org_id, ["medical"])

        sql = str(captured[0].compile(compile_kwargs={"literal_binds": True}))
        assert "FOR UPDATE" not in sql

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_for_update_true_is_a_locking_read(self, service, mock_db, org_id):
        captured = []

        async def cap(stmt, *a, **k):
            captured.append(stmt)
            return "cat-1"

        mock_db.scalar = AsyncMock(side_effect=cap)

        await service.category_in_domain("cat-1", org_id, ["medical"], for_update=True)

        sql = str(captured[0].compile(compile_kwargs={"literal_binds": True}))
        assert "FOR UPDATE" in sql


class TestSerialNumberUniqueness:

    @pytest.mark.asyncio
    async def test_empty_serial_number_passes(self, service):
        """Empty serial numbers bypass the uniqueness check."""
        result = await service._check_serial_number_unique("", "org-123")
        assert result is None

    @pytest.mark.asyncio
    async def test_unique_serial_passes(self, service, mock_db):
        """A unique serial number returns None (valid)."""
        mock_result = MagicMock()
        mock_result.scalar.return_value = 0
        mock_db.execute.return_value = mock_result

        result = await service._check_serial_number_unique("SN-UNIQUE", "org-123")
        assert result is None

    @pytest.mark.asyncio
    async def test_duplicate_serial_fails(self, service, mock_db):
        """A duplicate serial number returns an error string."""
        mock_result = MagicMock()
        mock_result.scalar.return_value = 1
        mock_db.execute.return_value = mock_result

        result = await service._check_serial_number_unique("SN-DUPE", "org-123")
        assert result is not None
        assert "already in use" in result.lower()


# ============================================
# Helper: mock InventoryItem
# ============================================


def _make_item(**overrides) -> MagicMock:
    """Build a MagicMock that mimics an InventoryItem with sensible defaults."""
    defaults = {
        "id": str(uuid4()),
        "organization_id": str(uuid4()),
        "name": "Test Item",
        "status": ItemStatus.AVAILABLE,
        "condition": ItemCondition.GOOD,
        "active": True,
        "tracking_type": TrackingType.INDIVIDUAL,
        "quantity": 1,
        "quantity_issued": 0,
        "assigned_to_user_id": None,
        "assigned_date": None,
        "serial_number": None,
        "inspection_interval_days": None,
        "storage_location": None,
        "status_notes": None,
        "category_id": None,
    }
    defaults.update(overrides)
    item = MagicMock()
    for k, v in defaults.items():
        setattr(item, k, v)
    return item


# ============================================
# Update Item Validation Tests
# ============================================


class TestUpdateItem:

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_update_item_not_found(self, service, mock_db):
        """update_item should return error when item does not exist."""
        service.get_item_by_id = AsyncMock(return_value=None)
        service._get_item_locked = AsyncMock(return_value=None)

        result, err = await service.update_item(
            item_id=uuid4(),
            organization_id=uuid4(),
            update_data={"name": "New Name"},
        )
        assert result is None
        assert "not found" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_update_item_invalid_state_change(self, service, mock_db):
        """update_item should reject invalid status/condition combo."""
        item = _make_item(status=ItemStatus.AVAILABLE, condition=ItemCondition.GOOD)
        service.get_item_by_id = AsyncMock(return_value=item)
        service._get_item_locked = AsyncMock(return_value=item)

        result, err = await service.update_item(
            item_id=UUID(item.id),
            organization_id=UUID(item.organization_id),
            update_data={"status": "retired", "condition": "good"},
        )
        assert result is None
        assert err is not None

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_update_item_allows_an_unrelated_edit_on_a_legacy_pair(
        self, service, mock_db
    ):
        """A row stored with a combination that predates the pair rule must stay
        editable. Applying the rule to the resulting state of every partial
        update made a storage-location change fail with "Invalid state" naming
        two fields the edit never touched."""
        item = _make_item(status=ItemStatus.AVAILABLE, condition=ItemCondition.DAMAGED)
        service.get_item_by_id = AsyncMock(return_value=item)
        service._get_item_locked = AsyncMock(return_value=item)
        service._assert_item_fks_in_org = AsyncMock()

        result, err = await service.update_item(
            item_id=UUID(item.id),
            organization_id=UUID(item.organization_id),
            update_data={"name": "Relocated spare"},
        )
        assert err is None
        assert result is item

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_update_item_still_rejects_moving_into_an_invalid_pair(
        self, service, mock_db
    ):
        """Skipping the rule for an unchanged pair must not let a caller
        deliberately write one."""
        item = _make_item(status=ItemStatus.AVAILABLE, condition=ItemCondition.GOOD)
        service.get_item_by_id = AsyncMock(return_value=item)
        service._get_item_locked = AsyncMock(return_value=item)
        service._assert_item_fks_in_org = AsyncMock()

        result, err = await service.update_item(
            item_id=UUID(item.id),
            organization_id=UUID(item.organization_id),
            update_data={"condition": "damaged"},
        )
        assert result is None
        assert "Invalid state" in err

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_update_pool_item_negative_quantity(self, service, mock_db):
        """update_item should reject negative quantity for pool items."""
        item = _make_item(tracking_type=TrackingType.POOL, quantity=10)
        service._get_item_locked = AsyncMock(return_value=item)

        result, err = await service.update_item(
            item_id=UUID(item.id),
            organization_id=UUID(item.organization_id),
            update_data={"quantity": -5},
        )
        assert result is None
        assert "negative" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_update_item_success(self, service, mock_db):
        """update_item should succeed with valid data."""
        item = _make_item()
        service.get_item_by_id = AsyncMock(return_value=item)

        result, err = await service.update_item(
            item_id=UUID(item.id),
            organization_id=UUID(item.organization_id),
            update_data={"name": "Updated Name", "storage_location": "Bay 2"},
        )
        assert err is None
        assert item.name == "Updated Name"
        assert item.storage_location == "Bay 2"
        mock_db.commit.assert_awaited_once()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_update_item_duplicate_serial_rejected(self, service, mock_db):
        """update_item should reject changing to a duplicate serial number."""
        item = _make_item(serial_number="SN-OLD")
        service.get_item_by_id = AsyncMock(return_value=item)
        service._check_serial_number_unique = AsyncMock(
            return_value="Serial number 'SN-DUP' is already in use"
        )

        result, err = await service.update_item(
            item_id=UUID(item.id),
            organization_id=UUID(item.organization_id),
            update_data={"serial_number": "SN-DUP"},
        )
        assert result is None
        assert "already in use" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_update_item_rejects_null_name(self, service, org_id):
        """update_item now routes through apply_updates instead of a blind
        setattr loop: an explicit null against name (NOT NULL) is caught and
        returned as a clean error string, not an unhandled IntegrityError at
        commit."""
        from app.models.inventory import InventoryItem

        item = InventoryItem(id=str(uuid4()), organization_id=org_id, name="Gauze 4x4")
        service.get_item_by_id = AsyncMock(return_value=item)

        result, err = await service.update_item(
            item_id=UUID(item.id),
            organization_id=UUID(item.organization_id),
            update_data={"name": None},
        )
        assert result is None
        assert "cannot be cleared" in err.lower()


class TestUpdateItemRejectsActive:
    """update_item accepts `active` on its own schema, with no route
    dedicated to changing it through a plain edit. A first attempt gated a
    clearing attempt on the same checks retire_item runs (assignment,
    checkout, pool issuance), directly in this unlocked method — a Codex
    review caught three gaps that check alone could not close: it ran
    against a read this method does not lock, so a concurrent
    assign/checkout could still land between the check and this call's own
    commit; a caller could clear `active` while leaving `status` at
    AVAILABLE, which assign_item_to_user/checkout_item gate on rather than
    `active` — letting the "deactivated" item be handed out again
    immediately; and a caller could skip `active` entirely and send a
    `status`/`condition` pair of RETIRED directly, which passes
    `_validate_item_state` with none of retire_item's checks. retire_item
    already closes all three, atomically, with its own audit trail, so
    update_item now rejects `active` and a RETIRED `status`/`condition`
    outright rather than trying to replicate that contract inline."""

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_rejects_clearing_active(self, service, mock_db):
        item = _make_item(active=True, assigned_to_user_id=None)
        service.get_item_by_id = AsyncMock(return_value=item)

        result, err = await service.update_item(
            item_id=UUID(item.id),
            organization_id=UUID(item.organization_id),
            update_data={"active": False},
        )
        assert result is None
        assert "retire" in err.lower()
        assert item.active is True
        mock_db.commit.assert_not_awaited()
        mock_db.execute.assert_not_awaited()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_rejects_setting_active_even_when_nothing_would_block_retiring(
        self, service, mock_db
    ):
        """Not conditional on assignment/checkout state — active is not a
        field this method accepts at all, whichever direction it moves."""
        item = _make_item(active=True, assigned_to_user_id=None)
        service.get_item_by_id = AsyncMock(return_value=item)

        result, err = await service.update_item(
            item_id=UUID(item.id),
            organization_id=UUID(item.organization_id),
            update_data={"active": False, "notes": "trying anyway"},
        )
        assert result is None
        assert item.active is True
        mock_db.commit.assert_not_awaited()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_rejects_reactivating_too(self, service, mock_db):
        item = _make_item(active=False, assigned_to_user_id=None)
        service.get_item_by_id = AsyncMock(return_value=item)

        result, err = await service.update_item(
            item_id=UUID(item.id),
            organization_id=UUID(item.organization_id),
            update_data={"active": True},
        )
        assert result is None
        assert item.active is False
        mock_db.commit.assert_not_awaited()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_unrelated_fields_are_unaffected(self, service, mock_db):
        """The rejection is scoped to `active` specifically — an update
        that never mentions it is unaffected."""
        item = _make_item(active=True)
        service.get_item_by_id = AsyncMock(return_value=item)

        result, err = await service.update_item(
            item_id=UUID(item.id),
            organization_id=UUID(item.organization_id),
            update_data={"name": "Relabeled"},
        )
        assert err is None
        assert result is item
        assert item.name == "Relabeled"
        mock_db.commit.assert_awaited_once()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_rejects_the_retired_status_condition_pair_even_without_active(
        self, service, mock_db
    ):
        """Skipping `active` and sending status/condition RETIRED directly
        passes _validate_item_state on its own — RETIRED has no
        assigned-user rule blocking it — so that pair must be rejected the
        same way `active` is, or it bypasses the whole guard."""
        item = _make_item(
            active=True,
            assigned_to_user_id=str(uuid4()),
            status=ItemStatus.AVAILABLE,
            condition=ItemCondition.GOOD,
        )
        service._get_item_locked = AsyncMock(return_value=item)

        result, err = await service.update_item(
            item_id=UUID(item.id),
            organization_id=UUID(item.organization_id),
            update_data={"status": "retired", "condition": "retired"},
        )
        assert result is None
        assert "retire" in err.lower()
        assert item.status == ItemStatus.AVAILABLE
        assert item.active is True
        mock_db.commit.assert_not_awaited()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_rejects_retired_condition_alone(self, service, mock_db):
        item = _make_item(active=True, assigned_to_user_id=None)
        service._get_item_locked = AsyncMock(return_value=item)

        result, err = await service.update_item(
            item_id=UUID(item.id),
            organization_id=UUID(item.organization_id),
            update_data={"condition": "retired"},
        )
        assert result is None
        mock_db.commit.assert_not_awaited()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_a_non_retired_status_change_is_still_allowed(self, service, mock_db):
        """The rejection targets RETIRED specifically — an ordinary status
        change (e.g. to in_maintenance) is unaffected."""
        item = _make_item(
            active=True,
            assigned_to_user_id=None,
            status=ItemStatus.AVAILABLE,
            condition=ItemCondition.DAMAGED,
        )
        service._get_item_locked = AsyncMock(return_value=item)

        result, err = await service.update_item(
            item_id=UUID(item.id),
            organization_id=UUID(item.organization_id),
            update_data={"status": "in_maintenance"},
        )
        assert err is None
        assert item.status == ItemStatus.IN_MAINTENANCE
        mock_db.commit.assert_awaited_once()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_rejects_reopening_a_retired_items_status(self, service, mock_db):
        """A caller could omit `active` and `status`/`condition: retired`
        entirely and instead PATCH an already-retired item to
        {"status": "available", "condition": "good"} -- neither destination
        value is RETIRED, so the reject condition above lets it through.
        Since `active` isn't touched, that leaves active=false while making
        status distributable again: assign_item_to_user/checkout_item gate
        on status, not active. Nothing in this codebase reactivates a
        retired item, so this must be refused too."""
        item = _make_item(
            active=False,
            status=ItemStatus.RETIRED,
            condition=ItemCondition.RETIRED,
        )
        service._get_item_locked = AsyncMock(return_value=item)

        result, err = await service.update_item(
            item_id=UUID(item.id),
            organization_id=UUID(item.organization_id),
            update_data={"status": "available", "condition": "good"},
        )
        assert result is None
        assert "retired" in (err or "").lower()
        mock_db.commit.assert_not_awaited()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_a_retired_items_unrelated_fields_stay_editable(
        self, service, mock_db
    ):
        """The reopening guard targets status/condition specifically --
        renaming or otherwise annotating an already-retired item (for
        record-keeping) is unaffected."""
        item = _make_item(
            active=False, status=ItemStatus.RETIRED, condition=ItemCondition.RETIRED
        )
        service.get_item_by_id = AsyncMock(return_value=item)

        result, err = await service.update_item(
            item_id=UUID(item.id),
            organization_id=UUID(item.organization_id),
            update_data={"name": "Renamed after retirement"},
        )
        assert err is None
        assert item.name == "Renamed after retirement"
        mock_db.commit.assert_awaited_once()


# ============================================
# Update Lot Tests
# ============================================


class TestUpdateLot:
    """update_lot now routes through apply_updates instead of a blind
    setattr loop guarded only by hasattr — an explicit null against
    quantity (NOT NULL) previously reached commit() unguarded (no
    try/except anywhere in this method) and raised an unhandled
    IntegrityError; it must now raise a clean ValueError instead."""

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_update_lot_rejects_null_quantity(self, service, org_id):
        from app.models.inventory import InventoryLot

        lot = InventoryLot(
            id=str(uuid4()),
            organization_id=org_id,
            inventory_item_id=str(uuid4()),
            quantity=10,
        )
        service._get_lot = AsyncMock(return_value=lot)
        service.get_lot_locked = AsyncMock(return_value=lot)

        with pytest.raises(ValueError, match="cannot be cleared"):
            await service.update_lot(
                lot_id=lot.id,
                organization_id=org_id,
                data={"quantity": None},
            )

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_update_lot_success(self, service, mock_db, org_id):
        from app.models.inventory import InventoryLot

        lot = InventoryLot(
            id=str(uuid4()),
            organization_id=org_id,
            inventory_item_id=str(uuid4()),
            quantity=10,
        )
        service._get_lot = AsyncMock(return_value=lot)
        service.get_lot_locked = AsyncMock(return_value=lot)

        updated = await service.update_lot(
            lot_id=lot.id,
            organization_id=org_id,
            data={
                "quantity": 25,
                "expected_quantity": 10,
                "lot_number": "LOT-2",
            },
        )
        assert updated is lot
        assert lot.quantity == 25
        assert lot.lot_number == "LOT-2"
        mock_db.commit.assert_awaited_once()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_update_lot_missing_returns_none(self, service, org_id):
        service._get_lot = AsyncMock(return_value=None)

        result = await service.update_lot(
            lot_id="nope", organization_id=org_id, data={"quantity": 5}
        )
        assert result is None


# ============================================
# Retire Item Tests
# ============================================


class TestRetireItem:

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_retire_item_not_found(self, service, mock_db):
        """retire_item should return error if item does not exist."""
        service._get_item_locked = AsyncMock(return_value=None)

        success, err = await service.retire_item(uuid4(), uuid4())
        assert success is False
        assert "not found" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_retire_item_blocked_when_assigned(self, service, mock_db):
        """retire_item should block if item is currently assigned to a user."""
        item = _make_item(assigned_to_user_id=str(uuid4()))
        service._get_item_locked = AsyncMock(return_value=item)

        success, err = await service.retire_item(
            UUID(item.id), UUID(item.organization_id)
        )
        assert success is False
        assert "assigned" in err.lower() or "unassign" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_retire_item_blocked_when_checked_out(self, service, mock_db):
        """retire_item should block if item has active checkouts."""
        item = _make_item(assigned_to_user_id=None)
        service._get_item_locked = AsyncMock(return_value=item)

        # db.execute returns count=1 for active checkouts
        mock_result = MagicMock()
        mock_result.scalar.return_value = 1
        mock_db.execute = AsyncMock(return_value=mock_result)

        success, err = await service.retire_item(
            UUID(item.id), UUID(item.organization_id)
        )
        assert success is False
        assert "checkout" in err.lower() or "check" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_retire_pool_item_blocked_with_unreturned_issuances(
        self, service, mock_db
    ):
        """retire_item should block a POOL item that has unreturned issuances."""
        item = _make_item(assigned_to_user_id=None, tracking_type=TrackingType.POOL)
        service._get_item_locked = AsyncMock(return_value=item)

        # First execute: active checkouts = 0; second: active issuances = 1
        co_result = MagicMock()
        co_result.scalar.return_value = 0
        iss_result = MagicMock()
        iss_result.scalar.return_value = 1
        mock_db.execute = AsyncMock(side_effect=[co_result, iss_result])

        success, err = await service.retire_item(
            UUID(item.id), UUID(item.organization_id)
        )
        assert success is False
        assert "issuance" in err.lower() or "pool" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_retire_blocked_by_a_pool_issuance_even_after_tracking_type_changed(
        self, service, mock_db
    ):
        """tracking_type is editable through the generic update_item PATCH
        with no check against outstanding holdings -- a caller could switch
        a pool item to individual specifically to dodge the pool-issuance
        check, then retire it over units still checked out to a member. An
        ItemIssuance row must block retirement regardless of the item's
        *current* tracking_type."""
        item = _make_item(
            assigned_to_user_id=None, tracking_type=TrackingType.INDIVIDUAL
        )
        service._get_item_locked = AsyncMock(return_value=item)

        # First execute: active checkouts = 0; second: active issuances = 1
        co_result = MagicMock()
        co_result.scalar.return_value = 0
        iss_result = MagicMock()
        iss_result.scalar.return_value = 1
        mock_db.execute = AsyncMock(side_effect=[co_result, iss_result])

        success, err = await service.retire_item(
            UUID(item.id), UUID(item.organization_id)
        )
        assert success is False
        assert "issuance" in err.lower() or "pool" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_retire_item_success(self, service, mock_db):
        """retire_item should succeed and update status/condition/active."""
        item = _make_item(
            assigned_to_user_id=None, tracking_type=TrackingType.INDIVIDUAL
        )
        service._get_item_locked = AsyncMock(return_value=item)

        # active checkouts count = 0
        mock_result = MagicMock()
        mock_result.scalar.return_value = 0
        mock_db.execute = AsyncMock(return_value=mock_result)

        with patch("app.core.audit.log_audit_event", new_callable=AsyncMock):
            success, err = await service.retire_item(
                UUID(item.id), UUID(item.organization_id), notes="End of life"
            )

        assert success is True
        assert err is None
        assert item.status == ItemStatus.RETIRED
        assert item.condition == ItemCondition.RETIRED
        assert item.active is False
        assert item.status_notes == "End of life"
        mock_db.commit.assert_awaited_once()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_retire_item_db_exception_rolls_back(self, service, mock_db):
        """retire_item should rollback on database error."""
        item = _make_item(assigned_to_user_id=None)
        service._get_item_locked = AsyncMock(return_value=item)

        # active checkouts count = 0
        mock_result = MagicMock()
        mock_result.scalar.return_value = 0
        mock_db.execute = AsyncMock(return_value=mock_result)
        mock_db.commit = AsyncMock(side_effect=Exception("DB error"))

        with patch("app.core.audit.log_audit_event", new_callable=AsyncMock):
            success, err = await service.retire_item(
                UUID(item.id), UUID(item.organization_id)
            )

        assert success is False
        assert "DB error" in err
        mock_db.rollback.assert_awaited_once()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_retire_item_rechecks_domain_under_the_lock(self, service, mock_db):
        """A domain-scoped caller (e.g. medical_supplies.py's
        retire_medical_item, holding only inventory.manage_medical) can
        pass required_item_types to re-validate domain membership against
        the *locked* item -- closing a race where a concurrent
        reclassification lands between that caller's own preflight check
        and this method acquiring the lock."""
        item = _make_item(assigned_to_user_id=None, category_id="cat-gear")
        service._get_item_locked = AsyncMock(return_value=item)
        service.category_in_domain = AsyncMock(return_value=False)

        success, err = await service.retire_item(
            UUID(item.id),
            UUID(item.organization_id),
            required_item_types=["medical"],
        )

        assert success is False
        assert "not found" in err.lower()
        service.category_in_domain.assert_awaited_once_with(
            "cat-gear", str(item.organization_id), ["medical"], for_update=True
        )
        mock_db.commit.assert_not_awaited()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_retire_item_proceeds_when_domain_check_passes(
        self, service, mock_db
    ):
        item = _make_item(assigned_to_user_id=None, category_id="cat-medical")
        service._get_item_locked = AsyncMock(return_value=item)
        service.category_in_domain = AsyncMock(return_value=True)

        mock_result = MagicMock()
        mock_result.scalar.return_value = 0
        mock_db.execute = AsyncMock(return_value=mock_result)

        with patch("app.core.audit.log_audit_event", new_callable=AsyncMock):
            success, err = await service.retire_item(
                UUID(item.id),
                UUID(item.organization_id),
                required_item_types=["medical"],
            )

        assert success is True
        assert err is None

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_retire_item_skips_the_domain_check_by_default(
        self, service, mock_db
    ):
        """The general inventory.py retire route passes no
        required_item_types -- it must not pay for or trip a check
        medical_supplies.py's route alone needs."""
        item = _make_item(assigned_to_user_id=None)
        service._get_item_locked = AsyncMock(return_value=item)
        service.category_in_domain = AsyncMock(return_value=False)

        mock_result = MagicMock()
        mock_result.scalar.return_value = 0
        mock_db.execute = AsyncMock(return_value=mock_result)

        with patch("app.core.audit.log_audit_event", new_callable=AsyncMock):
            success, err = await service.retire_item(
                UUID(item.id), UUID(item.organization_id)
            )

        assert success is True
        assert err is None
        service.category_in_domain.assert_not_awaited()


# ============================================
# Checkout Item Tests
# ============================================


class TestCheckoutItem:

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_checkout_item_not_found(self, service, mock_db):
        """checkout_item should return error if item does not exist."""
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = None
        mock_db.execute = AsyncMock(return_value=mock_result)

        checkout, err = await service.checkout_item(
            item_id=uuid4(),
            user_id=uuid4(),
            organization_id=uuid4(),
            checked_out_by=uuid4(),
        )
        assert checkout is None
        assert "not found" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_checkout_item_not_available(self, service, mock_db):
        """checkout_item should reject items that are not AVAILABLE."""
        item = _make_item(status=ItemStatus.CHECKED_OUT)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute = AsyncMock(return_value=mock_result)

        checkout, err = await service.checkout_item(
            item_id=UUID(item.id),
            user_id=uuid4(),
            organization_id=UUID(item.organization_id),
            checked_out_by=uuid4(),
        )
        assert checkout is None
        assert "not available" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_checkout_item_success(self, service, mock_db):
        """checkout_item should succeed for an AVAILABLE item."""
        item = _make_item(status=ItemStatus.AVAILABLE, condition=ItemCondition.GOOD)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute = AsyncMock(return_value=mock_result)

        with patch.object(
            service, "_queue_inventory_notification", new_callable=AsyncMock
        ):
            checkout, err = await service.checkout_item(
                item_id=UUID(item.id),
                user_id=uuid4(),
                organization_id=UUID(item.organization_id),
                checked_out_by=uuid4(),
            )
        assert err is None
        assert item.status == ItemStatus.CHECKED_OUT
        mock_db.add.assert_called_once()
        mock_db.commit.assert_awaited_once()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_checkout_assigned_item_rejected(self, service, mock_db):
        """checkout_item should reject items with ASSIGNED status."""
        item = _make_item(status=ItemStatus.ASSIGNED)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute = AsyncMock(return_value=mock_result)

        checkout, err = await service.checkout_item(
            item_id=UUID(item.id),
            user_id=uuid4(),
            organization_id=UUID(item.organization_id),
            checked_out_by=uuid4(),
        )
        assert checkout is None
        assert "not available" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_checkout_in_maintenance_rejected(self, service, mock_db):
        """checkout_item should reject items in IN_MAINTENANCE status."""
        item = _make_item(status=ItemStatus.IN_MAINTENANCE)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute = AsyncMock(return_value=mock_result)

        checkout, err = await service.checkout_item(
            item_id=UUID(item.id),
            user_id=uuid4(),
            organization_id=UUID(item.organization_id),
            checked_out_by=uuid4(),
        )
        assert checkout is None
        assert "not available" in err.lower()


# ============================================
# Check-in Item Tests
# ============================================


class TestCheckinItem:

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_checkin_record_not_found(self, service, mock_db):
        """checkin_item should return error if checkout record not found."""
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = None
        mock_db.execute = AsyncMock(return_value=mock_result)

        success, err = await service.checkin_item(
            checkout_id=uuid4(),
            organization_id=uuid4(),
            checked_in_by=uuid4(),
            return_condition=ItemCondition.GOOD,
        )
        assert success is False
        assert "not found" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_checkin_already_returned(self, service, mock_db):
        """checkin_item should reject if item was already checked in."""
        checkout_record = MagicMock()
        checkout_record.is_returned = True
        checkout_record.item_id = str(uuid4())

        # checkin_item locks the item before locking/re-reading the checkout
        # row itself (matching review_return_request/transfer_item_holding/
        # unassign_item's order -- see test_inventory_return_locking.py), so
        # the first db.execute is an unlocked peek at item_id only, and the
        # second is the locked re-read that returns the full record.
        peek_result = MagicMock()
        peek_result.scalar_one_or_none.return_value = checkout_record.item_id
        locked_result = MagicMock()
        locked_result.scalar_one_or_none.return_value = checkout_record
        mock_db.execute = AsyncMock(side_effect=[peek_result, locked_result])
        service._get_item_locked = AsyncMock(return_value=_make_item())
        # No open return notice on this item (W39-5's notice lock).
        service._lock_open_return_notices = AsyncMock(return_value=[])

        success, err = await service.checkin_item(
            checkout_id=uuid4(),
            organization_id=uuid4(),
            checked_in_by=uuid4(),
            return_condition=ItemCondition.GOOD,
        )
        assert success is False
        assert "already" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_checkin_success(self, service, mock_db):
        """checkin_item should update checkout record and item status."""
        checkout_record = MagicMock()
        checkout_record.is_returned = False
        checkout_record.item_id = str(uuid4())
        checkout_record.user_id = str(uuid4())

        item = _make_item(status=ItemStatus.CHECKED_OUT)

        # checkin_item locks the item before locking/re-reading the checkout
        # row itself (matching review_return_request/transfer_item_holding/
        # unassign_item's order -- see test_inventory_return_locking.py), so
        # the first db.execute is an unlocked peek at item_id only, and the
        # second is the locked re-read that returns the full record.
        peek_result = MagicMock()
        peek_result.scalar_one_or_none.return_value = checkout_record.item_id
        co_result = MagicMock()
        co_result.scalar_one_or_none.return_value = checkout_record

        service._get_item_locked = AsyncMock(return_value=item)
        # No open return notice on this item (W39-5's notice lock).
        service._lock_open_return_notices = AsyncMock(return_value=[])
        mock_db.execute = AsyncMock(side_effect=[peek_result, co_result])

        with patch.object(
            service, "_queue_inventory_notification", new_callable=AsyncMock
        ):
            success, err = await service.checkin_item(
                checkout_id=uuid4(),
                organization_id=uuid4(),
                checked_in_by=uuid4(),
                return_condition=ItemCondition.GOOD,
            )
        assert err is None
        assert item.status == ItemStatus.AVAILABLE
        assert item.condition == ItemCondition.GOOD
        assert checkout_record.is_returned is True


# ============================================
# Assign / Unassign Item Tests
# ============================================


class TestAssignItem:

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_assign_item_not_found(self, service, mock_db):
        """assign_item_to_user should return error if item does not exist."""
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = None
        mock_db.execute = AsyncMock(return_value=mock_result)

        assignment, err = await service.assign_item_to_user(
            item_id=uuid4(),
            user_id=uuid4(),
            organization_id=uuid4(),
            assigned_by=uuid4(),
        )
        assert assignment is None
        assert "not found" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_assign_item_not_available(self, service, mock_db):
        """assign_item_to_user should reject items not in AVAILABLE or ASSIGNED status."""
        item = _make_item(status=ItemStatus.IN_MAINTENANCE)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute = AsyncMock(return_value=mock_result)

        assignment, err = await service.assign_item_to_user(
            item_id=UUID(item.id),
            user_id=uuid4(),
            organization_id=UUID(item.organization_id),
            assigned_by=uuid4(),
        )
        assert assignment is None
        assert "not available" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_assign_retired_item_rejected(self, service, mock_db):
        """Cannot assign a RETIRED item."""
        item = _make_item(status=ItemStatus.RETIRED, condition=ItemCondition.RETIRED)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute = AsyncMock(return_value=mock_result)

        assignment, err = await service.assign_item_to_user(
            item_id=UUID(item.id),
            user_id=uuid4(),
            organization_id=UUID(item.organization_id),
            assigned_by=uuid4(),
        )
        assert assignment is None
        assert "not available" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_assign_checked_out_item_rejected(self, service, mock_db):
        """Cannot assign a CHECKED_OUT item."""
        item = _make_item(status=ItemStatus.CHECKED_OUT)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute = AsyncMock(return_value=mock_result)

        assignment, err = await service.assign_item_to_user(
            item_id=UUID(item.id),
            user_id=uuid4(),
            organization_id=UUID(item.organization_id),
            assigned_by=uuid4(),
        )
        assert assignment is None
        assert "not available" in err.lower()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_assign_item_success(self, service, mock_db):
        """assign_item_to_user should succeed for an AVAILABLE item."""
        user_id = uuid4()
        item = _make_item(status=ItemStatus.AVAILABLE, assigned_to_user_id=None)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute = AsyncMock(return_value=mock_result)

        with patch.object(
            service, "_queue_inventory_notification", new_callable=AsyncMock
        ):
            assignment, err = await service.assign_item_to_user(
                item_id=UUID(item.id),
                user_id=user_id,
                organization_id=UUID(item.organization_id),
                assigned_by=uuid4(),
                reason="New member issue",
            )
        assert err is None
        assert item.status == ItemStatus.ASSIGNED
        assert item.assigned_to_user_id == str(user_id)
        mock_db.add.assert_called_once()
        mock_db.commit.assert_awaited_once()

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_reassign_already_assigned_item_is_refused(self, service, mock_db):
        """An ALREADY_ASSIGNED item is refused, not silently re-homed.

        This used to unassign the current holder and assign onward in one
        step, which closed a custody record without anyone confirming the
        item had actually come back. Reassignment is a chain-of-custody
        transfer now: `transfer_item_holding` closes the old record and opens
        its successor atomically, with a return condition recorded. So the
        plain assign path refuses, and — the part worth asserting — it does
        not reach `unassign_item` on the way.
        """
        old_user = uuid4()
        new_user = uuid4()
        item = _make_item(
            status=ItemStatus.ASSIGNED,
            assigned_to_user_id=str(old_user),
        )
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute = AsyncMock(return_value=mock_result)

        service.unassign_item = AsyncMock(return_value=(True, None))

        with patch.object(
            service, "_queue_inventory_notification", new_callable=AsyncMock
        ):
            assignment, err = await service.assign_item_to_user(
                item_id=UUID(item.id),
                user_id=new_user,
                organization_id=UUID(item.organization_id),
                assigned_by=uuid4(),
            )
        assert assignment is None
        assert err is not None
        assert "not available" in err
        service.unassign_item.assert_not_awaited()
        assert item.assigned_to_user_id == str(old_user)


# ============================================
# Pool Issuance Validation Tests
# ============================================


class TestPoolIssuanceValidation:

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_create_pool_item_zero_quantity_allowed(
        self, service, mock_db, org_id, user_id
    ):
        """Pool item with quantity=0 is an out-of-stock catalog row, not an error."""
        service._validate_category_requirements = AsyncMock(return_value=None)

        item, err = await service.create_item(
            organization_id=org_id,
            item_data={
                "name": "Gloves",
                "tracking_type": "pool",
                "quantity": 0,
                "condition": "good",
                "status": "available",
            },
            created_by=user_id,
        )
        assert err is None
        assert item is not None

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_create_pool_item_positive_quantity_accepted(
        self, service, mock_db, org_id, user_id
    ):
        """Pool item with quantity >= 1 should be accepted."""
        service._validate_category_requirements = AsyncMock(return_value=None)
        service._check_serial_number_unique = AsyncMock(return_value=None)

        item, err = await service.create_item(
            organization_id=org_id,
            item_data={
                "name": "N95 Masks",
                "tracking_type": "pool",
                "quantity": 100,
                "condition": "good",
                "status": "available",
            },
            created_by=user_id,
        )
        assert err is None
        added = [c.args[0] for c in mock_db.add.call_args_list]
        # The item, then its creation sighting (W44-2).
        assert [type(a) for a in added] == [InventoryItem, InventoryNfcScan]
        assert added[0].quantity == 100


# ============================================
# Status Transition Matrix Tests
# ============================================


class TestStatusTransitionMatrix:
    """Verify the full matrix of status/condition combinations."""

    @pytest.mark.unit
    def test_retired_only_accepts_retired_condition(self):
        """RETIRED status should only accept RETIRED condition."""
        for cond in ItemCondition:
            err = InventoryService._validate_item_state(ItemStatus.RETIRED, cond)
            if cond == ItemCondition.RETIRED:
                assert err is None, f"RETIRED + {cond} should be valid"
            else:
                assert err is not None, f"RETIRED + {cond} should be invalid"

    @pytest.mark.unit
    def test_non_retired_non_available_statuses_accept_standard_conditions(self):
        """Statuses other than RETIRED/AVAILABLE should accept any standard condition."""
        other_statuses = [
            ItemStatus.CHECKED_OUT,
            ItemStatus.IN_MAINTENANCE,
            ItemStatus.LOST,
            ItemStatus.STOLEN,
        ]
        standard = [
            ItemCondition.EXCELLENT,
            ItemCondition.GOOD,
            ItemCondition.FAIR,
            ItemCondition.POOR,
            ItemCondition.DAMAGED,
            ItemCondition.OUT_OF_SERVICE,
        ]
        for st in other_statuses:
            for cond in standard:
                err = InventoryService._validate_item_state(st, cond)
                assert err is None, f"{st} + {cond} should be valid but got: {err}"

    @pytest.mark.unit
    def test_available_requires_safe_condition(self):
        """AVAILABLE must reject POOR/DAMAGED/OUT_OF_SERVICE -- an unsafe item
        must not become distributable (assign/checkout/issue all gate on
        status == AVAILABLE)."""
        safe = {ItemCondition.EXCELLENT, ItemCondition.GOOD, ItemCondition.FAIR}
        for cond in ItemCondition:
            err = InventoryService._validate_item_state(ItemStatus.AVAILABLE, cond)
            if cond in safe:
                assert err is None, f"AVAILABLE + {cond} should be valid but got: {err}"
            else:
                assert err is not None, f"AVAILABLE + {cond} should be invalid"

    @pytest.mark.unit
    def test_assigned_status_always_requires_user(self):
        """ASSIGNED status without user should always fail, regardless of condition."""
        for cond in [ItemCondition.EXCELLENT, ItemCondition.GOOD, ItemCondition.FAIR]:
            err = InventoryService._validate_item_state(
                ItemStatus.ASSIGNED, cond, assigned_to_user_id=None
            )
            assert err is not None
            assert "user" in err.lower() or "assigned" in err.lower()

    @pytest.mark.unit
    def test_assigned_status_with_user_passes(self):
        """ASSIGNED status with user should pass for standard conditions."""
        for cond in [ItemCondition.EXCELLENT, ItemCondition.GOOD, ItemCondition.FAIR]:
            err = InventoryService._validate_item_state(
                ItemStatus.ASSIGNED, cond, assigned_to_user_id=str(uuid4())
            )
            assert err is None


# ============================================
# Member Org-Validation Tests (INV2-1)
# ============================================


def _scalar(value) -> MagicMock:
    r = MagicMock()
    r.scalar_one_or_none.return_value = value
    return r


class TestMemberOrgValidation:
    """assign / checkout / issue must reject a client user_id that isn't in-org.

    A foreign user_id is surfaced by name through the assignment / checkout /
    issuance / charge listings (which format the record's eager-loaded `user`),
    so storing one is a cross-tenant PII leak, not just a dangling reference.
    The member lookup (is_in_org) runs after the item is confirmed and returns
    nothing for an out-of-org id -> "Member not found".
    """

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_assign_rejects_foreign_user(self, service, mock_db, org_id):
        item = _make_item()
        # execute #1: item lock -> found. #2: is_in_org member lookup -> none.
        mock_db.execute = AsyncMock(side_effect=[_scalar(item), _scalar(None)])
        assignment, err = await service.assign_item_to_user(
            item_id=uuid4(),
            user_id=uuid4(),
            organization_id=org_id,
            assigned_by=uuid4(),
        )
        assert assignment is None
        assert err == "Member not found"

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_checkout_rejects_foreign_user(self, service, mock_db, org_id):
        item = _make_item(status=ItemStatus.AVAILABLE)
        mock_db.execute = AsyncMock(side_effect=[_scalar(item), _scalar(None)])
        checkout, err = await service.checkout_item(
            item_id=uuid4(),
            user_id=uuid4(),
            organization_id=org_id,
            checked_out_by=uuid4(),
        )
        assert checkout is None
        assert err == "Member not found"

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_issue_from_pool_rejects_foreign_user(self, service, mock_db, org_id):
        item = _make_item(tracking_type=TrackingType.POOL)
        mock_db.execute = AsyncMock(side_effect=[_scalar(item), _scalar(None)])
        result, err = await service.issue_from_pool(
            item_id=uuid4(), user_id=uuid4(), organization_id=org_id, issued_by=uuid4()
        )
        assert result is None
        assert err == "Member not found"

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_issue_kit_rejects_foreign_user(self, service, mock_db, org_id):
        # Kit resolved via a patched helper, so the only execute is is_in_org.
        mock_db.execute = AsyncMock(side_effect=[_scalar(None)])
        with patch.object(
            service, "get_equipment_kit_by_id", new_callable=AsyncMock
        ) as mock_kit:
            mock_kit.return_value = MagicMock()
            result, err = await service.issue_kit_to_member(
                kit_id=uuid4(),
                user_id=uuid4(),
                organization_id=org_id,
                issued_by=uuid4(),
            )
        assert result == 0
        assert err == "Member not found"

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_item_check_precedes_member_check(self, service, mock_db, org_id):
        # A missing item short-circuits before the member lookup — only the item
        # lock executes, so is_in_org is never reached.
        mock_db.execute = AsyncMock(side_effect=[_scalar(None)])
        assignment, err = await service.assign_item_to_user(
            item_id=uuid4(),
            user_id=uuid4(),
            organization_id=org_id,
            assigned_by=uuid4(),
        )
        assert assignment is None
        assert err == "Item not found"
        assert mock_db.execute.await_count == 1


# ============================================
# User Inventory (dashboard) Tests
# ============================================


class TestGetUserInventory:
    """get_user_inventory shapes the dashboard's personal-equipment payload."""

    def _assignment(self, stock_quantity):
        item = SimpleNamespace(
            id="item-1",
            name="Structure Helmet",
            serial_number="SN-001",
            asset_tag=None,
            condition=ItemCondition.GOOD,
            category=SimpleNamespace(name="PPE"),
            quantity=stock_quantity,
        )
        return SimpleNamespace(
            id="assign-1", item=item, assigned_date="2026-08-01T00:00:00Z"
        )

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_permanent_assignment_reports_one_unit_not_stock(
        self, service, org_id, user_id
    ):
        # PR #1456: the payload used a.item.quantity — the catalog's on-hand
        # stock — so a single assignment of an item with 50 units in stock
        # displayed as 50 on the dashboard. ItemAssignment has no
        # per-assignment quantity column; each assignment is one unit.
        service.get_user_assignments = AsyncMock(
            return_value=[self._assignment(stock_quantity=50)]
        )
        service.get_active_checkouts = AsyncMock(return_value=[])
        service.get_user_issuances = AsyncMock(return_value=[])

        result = await service.get_user_inventory(user_id, org_id)

        assert len(result["permanent_assignments"]) == 1
        assert result["permanent_assignments"][0]["quantity"] == 1

    @pytest.mark.unit
    @pytest.mark.asyncio
    async def test_pool_issuance_keeps_its_issued_quantity(
        self, service, org_id, user_id
    ):
        # Pool issuances carry a real per-record quantity — that one must keep
        # flowing through unchanged.
        item = SimpleNamespace(
            id="item-2", name="Dept T-Shirt", size="M", quantity=20, category=None
        )
        issuance = SimpleNamespace(
            id="iss-1", item=item, quantity_issued=3, issued_at="2026-08-01T00:00:00Z"
        )
        service.get_user_assignments = AsyncMock(return_value=[])
        service.get_active_checkouts = AsyncMock(return_value=[])
        service.get_user_issuances = AsyncMock(return_value=[issuance])

        result = await service.get_user_inventory(user_id, org_id)

        assert result["issued_items"][0]["quantity_issued"] == 3


@pytest.mark.unit
class TestFirstIso:
    """The timeline falls back to created_at; a row with no timestamp is corrupt."""

    def test_uses_the_first_moment_that_is_set(self):
        from datetime import date

        from app.services.inventory_service import _first_iso

        assert _first_iso(None, date(2026, 1, 2), date(2026, 3, 4)) == "2026-01-02"

    def test_raises_when_nothing_is_set(self):
        from app.services.inventory_service import _first_iso

        with pytest.raises(ValueError, match="no timestamp"):
            _first_iso(None, None)
