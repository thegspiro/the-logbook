"""A key-rotation drain must not undo an edit saved while it runs.

Both drain scripts read every row of a table and then write each one back.
The application stays up during the drain (docs/KEY_ROTATION.md), so a
member's edit can land between the two. Writing back by id alone would put
the old value back under the new key, and a second run would see it as
rotated and never recover the edit. Each write therefore names the value it
read, and a value that changed is left for the next run.
"""

import importlib.util
from pathlib import Path

import pytest
from sqlalchemy import text

pytestmark = pytest.mark.integration

_SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
_TABLE = "rotation_concurrent_edit_scratch"


def _script(name: str):
    spec = importlib.util.spec_from_file_location(name, _SCRIPTS / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class _EditDuringRun:
    """The session the drain sees. Once the drain has read the table, an
    editor's changes are written before the drain's first write."""

    def __init__(self, db, edits):
        self._db = db
        self._edits = edits

    async def execute(self, statement, params=None):
        result = await self._db.execute(statement, params or {})
        if self._edits and str(statement).lstrip().upper().startswith("SELECT"):
            for row_id, value in self._edits:
                await self._db.execute(
                    text(f"UPDATE {_TABLE} SET notes = :v WHERE id = :id"),
                    {"v": value, "id": row_id},
                )
            self._edits = []
        return result


@pytest.fixture
async def scratch(db_session):
    # A temporary table does not end the test's transaction, as CREATE TABLE
    # would on MySQL, and disappears with the connection.
    await db_session.execute(
        text(f"CREATE TEMPORARY TABLE {_TABLE} (id VARCHAR(8) PRIMARY KEY, notes TEXT)")
    )
    await db_session.execute(
        text(
            f"INSERT INTO {_TABLE} (id, notes) VALUES "
            "('kept', 'OLD-kept'), ('edited', 'OLD-edited'), ('cleared', 'OLD-cleared')"
        )
    )
    yield db_session
    await db_session.execute(text(f"DROP TEMPORARY TABLE IF EXISTS {_TABLE}"))


async def _notes(db) -> dict[str, object]:
    rows = await db.execute(text(f"SELECT id, notes FROM {_TABLE}"))
    return dict(rows.all())


_EDITS = [("edited", "Moved in 1992"), ("cleared", None)]
_AFTER = {"kept": "NEW-OLD-kept", "edited": "Moved in 1992", "cleared": None}


async def test_the_rotation_drain_keeps_an_edit_made_while_it_ran(scratch, monkeypatch):
    module = _script("rotate_encryption_key")
    monkeypatch.setattr(module, "_PLAIN_COLUMNS", [(_TABLE, "id", ["notes"])])

    def rotate(value, stats):
        if value is None or not str(value).startswith("OLD-"):
            return None
        stats["rotated"] += 1
        return f"NEW-{value}"

    monkeypatch.setattr(module, "_rotate_value", rotate)
    stats = {"current": 0, "rotated": 0, "unreadable": 0, "changed_during_run": 0}
    await module._rotate_plain_columns(_EditDuringRun(scratch, _EDITS), stats, True)
    assert await _notes(scratch) == _AFTER
    assert stats["changed_during_run"] == 2


async def test_the_aes_gcm_migration_keeps_an_edit_made_while_it_ran(
    scratch, monkeypatch
):
    module = _script("reencrypt_to_aesgcm")
    monkeypatch.setattr(module, "_PLAIN_COLUMNS", [(_TABLE, "id", ["notes"])])
    monkeypatch.setattr(
        module,
        "_needs_migration",
        lambda raw: raw is not None and str(raw).startswith("OLD-"),
    )
    monkeypatch.setattr(module, "_reencrypt", lambda raw: f"NEW-{raw}")
    scanned, migrated = await module._migrate_plain(
        _EditDuringRun(scratch, _EDITS), True
    )
    assert await _notes(scratch) == _AFTER
    assert (scanned, migrated) == (3, 1)
