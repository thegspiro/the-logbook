"""Deleting a maintenance record or a component note leaves an audit row
(owner decision 2026-12-16, AP2-50): the row is gone for good, so this is the
only trace of who removed it."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException

from app.api.v1.endpoints import apparatus

pytestmark = pytest.mark.unit

USER = SimpleNamespace(id="user-1", username="chief", organization_id="org-1")


@pytest.fixture
def audit(monkeypatch) -> AsyncMock:
    mock = AsyncMock()
    monkeypatch.setattr(apparatus, "log_audit_event", mock)
    return mock


def _service(monkeypatch, **methods) -> None:
    monkeypatch.setattr(apparatus, "ApparatusService", lambda _db: MagicMock(**methods))


async def test_a_deleted_maintenance_record_is_recorded(monkeypatch, audit):
    _service(monkeypatch, delete_maintenance_record=AsyncMock(return_value=True))
    db = MagicMock(scalar=AsyncMock(return_value="apparatus-1"))

    await apparatus.delete_maintenance_record("record-1", db=db, current_user=USER)

    kwargs = audit.await_args.kwargs
    assert kwargs["event_type"] == "apparatus_maintenance_record_deleted"
    assert kwargs["user_id"] == "user-1"
    assert kwargs["event_data"] == {
        "record_id": "record-1",
        "apparatus_id": "apparatus-1",
    }


async def test_a_deleted_component_note_is_recorded(monkeypatch, audit):
    _service(monkeypatch, delete_component_note=AsyncMock(return_value=True))
    found = MagicMock()
    found.one_or_none.return_value = SimpleNamespace(
        apparatus_id="apparatus-1", component_id="pump-1"
    )
    db = MagicMock(execute=AsyncMock(return_value=found))

    await apparatus.delete_component_note("note-1", db=db, current_user=USER)

    kwargs = audit.await_args.kwargs
    assert kwargs["event_type"] == "apparatus_component_note_deleted"
    assert kwargs["event_data"] == {
        "note_id": "note-1",
        "apparatus_id": "apparatus-1",
        "component_id": "pump-1",
    }


async def test_deleting_what_is_not_there_records_nothing(monkeypatch, audit):
    _service(
        monkeypatch,
        delete_maintenance_record=AsyncMock(return_value=False),
        delete_component_note=AsyncMock(return_value=False),
    )
    found = MagicMock()
    found.one_or_none.return_value = None
    db = MagicMock(
        scalar=AsyncMock(return_value=None), execute=AsyncMock(return_value=found)
    )

    for delete in (
        apparatus.delete_maintenance_record,
        apparatus.delete_component_note,
    ):
        with pytest.raises(HTTPException) as refused:
            await delete("gone", db=db, current_user=USER)
        assert refused.value.status_code == 404

    audit.assert_not_awaited()
