"""App review B3 pass 7: inventory routes that let raw errors through.

* INV2-20: ``?status=`` on the write-off list was a free string, so an unknown
  value raised ``ValueError`` in the service and answered 500.
* INV2-21: a transfer that failed unexpectedly returned ``str(exc)`` as its
  409 detail, which can carry the driver's SQL.
* INV2-22: the CSV import echoed ``create_item``'s ``str(e)`` into each row's
  error, where the medical import already sanitizes the same thing.
"""

import io
import uuid
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException
from fastapi.openapi.utils import get_openapi
from starlette.datastructures import UploadFile

from app.api.v1.endpoints import inventory as inventory_endpoints
from app.api.v1.endpoints.inventory import import_items_csv, transfer_inventory_item
from app.schemas.inventory import InventoryTransferRequest
from app.services.inventory_service import InventoryService

LEAK = (
    "(pymysql.err.DataError) (1406, \"Data too long for column 'model'\") "
    "[SQL: INSERT INTO inventory_items (id, organization_id) VALUES (%s, %s)]"
)


def _user():
    user = MagicMock()
    user.id = str(uuid.uuid4())
    user.organization_id = str(uuid.uuid4())
    return user


@pytest.mark.unit
class TestWriteOffStatusFilter:
    def test_the_status_filter_names_its_values(self):
        route = next(
            r
            for r in inventory_endpoints.router.routes
            if getattr(r, "path", "") == "/write-offs"
            and "GET" in getattr(r, "methods", set())
        )
        schema = get_openapi(title="t", version="1", routes=[route])
        params = schema["paths"]["/write-offs"]["get"]["parameters"]
        status_param = next(p for p in params if p["name"] == "status")
        options = status_param["schema"]["anyOf"]
        ref = next(o["$ref"] for o in options if "$ref" in o)
        enum = schema["components"]["schemas"][ref.rsplit("/", 1)[-1]]["enum"]
        assert sorted(enum) == ["approved", "denied", "pending"]


@pytest.mark.unit
class TestTransferErrorDetail:
    async def test_an_unexpected_failure_does_not_return_its_sql(self, monkeypatch):
        monkeypatch.setattr(
            InventoryService,
            "transfer_item_holding",
            AsyncMock(return_value=(None, LEAK)),
        )
        request = InventoryTransferRequest.model_validate(
            {
                "item_id": str(uuid.uuid4()),
                "current_record_id": str(uuid.uuid4()),
                "current_holder_id": str(uuid.uuid4()),
                "new_holder_id": str(uuid.uuid4()),
                "holding_type": "assignment",
                "return_condition": "good",
                "transfer_reason": "Shift change",
                "immediate": True,
            }
        )

        with pytest.raises(HTTPException) as caught:
            await transfer_inventory_item(
                request=request, db=MagicMock(), current_user=_user()
            )

        assert caught.value.status_code == 409
        assert "SQL" not in caught.value.detail
        assert "pymysql" not in caught.value.detail

    async def test_a_plain_refusal_is_still_shown(self, monkeypatch):
        monkeypatch.setattr(
            InventoryService,
            "transfer_item_holding",
            AsyncMock(return_value=(None, "Holding changed; rescan the item")),
        )
        request = InventoryTransferRequest.model_validate(
            {
                "item_id": str(uuid.uuid4()),
                "current_record_id": str(uuid.uuid4()),
                "current_holder_id": str(uuid.uuid4()),
                "new_holder_id": str(uuid.uuid4()),
                "holding_type": "assignment",
                "return_condition": "good",
                "transfer_reason": "Shift change",
                "immediate": True,
            }
        )

        with pytest.raises(HTTPException) as caught:
            await transfer_inventory_item(
                request=request, db=MagicMock(), current_user=_user()
            )

        assert caught.value.detail == "Holding changed; rescan the item"


@pytest.mark.integration
class TestImportRowErrorDetail:
    async def test_a_database_error_is_not_echoed_into_the_row(
        self, db_session, setup_org_and_admin, monkeypatch
    ):
        monkeypatch.setattr(
            inventory_endpoints, "_publish_inventory_event", AsyncMock()
        )
        monkeypatch.setattr(
            InventoryService, "create_item", AsyncMock(return_value=(None, LEAK))
        )
        org_id, admin_id = setup_org_and_admin
        user = MagicMock()
        user.id = admin_id
        user.organization_id = org_id
        upload = UploadFile(
            file=io.BytesIO(b"Name,Tracking Type,Quantity\nHelmet,individual,1\n"),
            filename="inventory.csv",
        )

        result = await import_items_csv(file=upload, db=db_session, current_user=user)

        assert result["failed"] == 1
        error = result["errors"][0]["error"]
        assert "SQL" not in error
        assert "pymysql" not in error
