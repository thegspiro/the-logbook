"""
Tests for inventory barcode generation (app/services/inventory_service.py).

Barcodes use one scheme everywhere: a per-organization sequential number,
``<prefix><zero-padded number>`` (default ``INV-000001``). The prefix and
counter live in ``organization.settings["barcode"]``; ``_next_sequential_barcode``
locks the org row, formats the next number, skips any already-taken value, and
advances the counter. The DB session is mocked, so the suite needs no MySQL.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

from app.services.inventory_service import InventoryService, _format_sequential_barcode


class TestFormatSequentialBarcode:
    def test_zero_pads_to_six_digits(self):
        assert _format_sequential_barcode("INV-", 1) == "INV-000001"
        assert _format_sequential_barcode("INV-", 42) == "INV-000042"

    def test_grows_past_six_digits(self):
        assert _format_sequential_barcode("INV-", 1234567) == "INV-1234567"

    def test_honours_a_custom_prefix(self):
        assert _format_sequential_barcode("FCFD-", 7) == "FCFD-000007"


class TestNextSequentialBarcode:
    def _service(self, org, *exists_results):
        """Build a service whose execute() returns the org (FOR UPDATE) and
        whose scalar() calls answer the existence checks."""
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=SimpleNamespace(scalar_one_or_none=lambda: org)
        )
        db.scalar = AsyncMock(side_effect=exists_results)
        db.flush = AsyncMock()
        return InventoryService(db), db

    async def test_first_barcode_for_a_fresh_org(self):
        org = SimpleNamespace(settings={})
        service, db = self._service(org, None)  # number 1 is free
        code = await service._next_sequential_barcode(uuid4())
        assert code == "INV-000001"
        # Counter advanced and persisted on the org settings.
        assert org.settings["barcode"]["next_number"] == 2
        assert org.settings["barcode"]["prefix"] == "INV-"
        db.flush.assert_awaited()

    async def test_continues_from_stored_counter(self):
        org = SimpleNamespace(
            settings={"barcode": {"prefix": "INV-", "next_number": 50}}
        )
        service, _ = self._service(org, None)
        code = await service._next_sequential_barcode(uuid4())
        assert code == "INV-000050"
        assert org.settings["barcode"]["next_number"] == 51

    async def test_skips_a_number_already_in_use(self):
        org = SimpleNamespace(settings={"barcode": {"next_number": 5}})
        # 5 is taken, 6 is free.
        service, db = self._service(org, "taken-item-id", None)
        code = await service._next_sequential_barcode(uuid4())
        assert code == "INV-000006"
        assert org.settings["barcode"]["next_number"] == 7

    async def test_honours_a_configured_custom_prefix(self):
        org = SimpleNamespace(
            settings={"barcode": {"prefix": "FCFD-", "next_number": 1}}
        )
        service, _ = self._service(org, None)
        code = await service._next_sequential_barcode(uuid4())
        assert code == "FCFD-000001"

    async def test_locks_the_org_row_for_update(self):
        captured = []
        org = SimpleNamespace(settings={})

        async def execute(stmt, *a, **k):
            captured.append(str(stmt))
            return SimpleNamespace(scalar_one_or_none=lambda: org)

        db = MagicMock()
        db.execute = AsyncMock(side_effect=execute)
        db.scalar = AsyncMock(return_value=None)
        db.flush = AsyncMock()
        service = InventoryService(db)
        await service._next_sequential_barcode(uuid4())
        assert "FOR UPDATE" in captured[0].upper()

    async def test_raises_when_org_missing(self):
        service, _ = self._service(None)
        try:
            await service._next_sequential_barcode(uuid4())
            raised = False
        except ValueError:
            raised = True
        assert raised


class TestPrintableLabelBarcode:
    async def test_replaces_unencodable_barcode_with_scannable_canonical_value(self):
        item_id = uuid4()
        item = SimpleNamespace(
            id=str(item_id),
            organization_id=uuid4(),
            name="Legacy item",
            barcode="INV-12火",
            asset_tag=None,
            serial_number=None,
        )
        db = MagicMock()
        db.commit = AsyncMock()
        service = InventoryService(db)
        service.get_item_by_id = AsyncMock(return_value=item)
        service._next_sequential_barcode = AsyncMock(return_value="INV-000123")

        specs, auto_populated = await service.build_label_specs(
            [item_id], item.organization_id
        )

        assert specs[0].barcode_value == "INV-000123"
        assert item.barcode == "INV-000123"
        assert auto_populated == 1
        db.commit.assert_awaited_once()
