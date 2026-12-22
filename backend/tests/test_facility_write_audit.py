"""Every facility write leaves an audit row (owner decision 2026-12-16, FAC2-49).

The router has about sixty write routes. The first test reads them off the
source, so a new one that records nothing fails here the day it is added.
"""

import ast
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.api.v1.endpoints import facilities
from app.schemas.facilities import FacilityUtilityAccountUpdate

pytestmark = pytest.mark.unit

WRITES = {"post", "put", "patch", "delete"}
AUDITS = {"log_audit_event", "_audit_write"}


def _write_handlers() -> list[ast.AsyncFunctionDef]:
    tree = ast.parse(Path(facilities.__file__).read_text())
    return [
        node
        for node in tree.body
        if isinstance(node, ast.AsyncFunctionDef)
        and any(
            isinstance(d, ast.Call)
            and isinstance(d.func, ast.Attribute)
            and d.func.attr in WRITES
            for d in node.decorator_list
        )
    ]


def _calls(node: ast.AST) -> set[str]:
    return {
        n.func.id
        for n in ast.walk(node)
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
    }


def test_every_write_route_records_an_audit_row():
    handlers = _write_handlers()
    assert len(handlers) > 50
    silent = [h.name for h in handlers if not _calls(h) & AUDITS]
    assert silent == []


async def test_an_edit_names_the_fields_and_never_their_values(monkeypatch):
    account_id = str(uuid4())
    account = SimpleNamespace(id=account_id, facility_id="facility-1")
    service = MagicMock()
    service.update_utility_account = AsyncMock(return_value=account)
    monkeypatch.setattr(facilities, "FacilitiesService", lambda _db: service)
    audit = AsyncMock()
    monkeypatch.setattr(facilities, "log_audit_event", audit)
    db = MagicMock()
    db.refresh = AsyncMock()

    await facilities.update_facility_utility_account(
        account_id,
        FacilityUtilityAccountUpdate(account_number="ACCT-998877"),
        db=db,
        current_user=SimpleNamespace(
            id="user-1", username="chief", organization_id="org-1"
        ),
    )

    kwargs = audit.await_args.kwargs
    assert kwargs["event_type"] == "facilities.utility_account_updated"
    assert kwargs["user_id"] == "user-1"
    assert kwargs["event_data"]["record_id"] == account_id
    assert kwargs["event_data"]["fields_changed"] == ["account_number"]
    assert "998877" not in json.dumps(kwargs["event_data"])
