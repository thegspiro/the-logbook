"""A key-rotation drain must not undo an edit saved while it runs.

Both drain scripts read every row of a table and then write each one back.
The application stays up during the drain (docs/KEY_ROTATION.md), so a
member's edit can land between the two. Writing back by id alone would put
the old value back under the new key, and a second run would see it as
rotated and never recover the edit. Each write therefore checks the row still
holds what was read, and a row that changed is left for the next run. That
covers the single-value columns, the MFA backup-code lists and the
organization settings.
"""

import importlib.util
import json
import uuid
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
    editor's changes (SQL and parameters) are written before the drain's
    first write."""

    def __init__(self, db, edits):
        self._db = db
        self._edits = edits

    async def execute(self, statement, params=None):
        result = await self._db.execute(statement, params or {})
        if self._edits and str(statement).lstrip().upper().startswith("SELECT"):
            for sql, values in self._edits:
                await self._db.execute(text(sql), values)
            self._edits = []
        return result


def _note_edit(row_id, value):
    return (
        f"UPDATE {_TABLE} SET notes = :v WHERE id = :id",
        {"v": value, "id": row_id},
    )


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


_EDITS = [_note_edit("edited", "Moved in 1992"), _note_edit("cleared", None)]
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


# ----------------------------------------------------------------------
# The JSON columns: a member's backup codes and the organization settings
# ----------------------------------------------------------------------

_SETTINGS = {"email": {"smtp_password": "enc:OLD-secret"}}
_TYPED_ANEW = {"email": {"smtp_password": "enc:typed-anew"}, "added": True}


@pytest.fixture
async def json_rows(db_session):
    """Two organizations and two members whose ciphertext needs rotating;
    one of each is edited while the drain runs."""
    ids = {name: str(uuid.uuid4()) for name in ("org_kept", "org_edited")}
    for name, org_id in ids.items():
        await db_session.execute(
            text(
                "INSERT INTO organizations (id, name, organization_type, slug, "
                "timezone, settings) VALUES (:id, :name, 'fire_department', "
                ":slug, 'UTC', :settings)"
            ),
            {
                "id": org_id,
                "name": f"Rotate {name} {org_id[:8]}",
                "slug": f"rot-{org_id[:8]}",
                "settings": json.dumps(_SETTINGS),
            },
        )
    for name in ("user_kept", "user_edited"):
        user_id = str(uuid.uuid4())
        ids[name] = user_id
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, email_hash, password_hash, status, "
                "mfa_backup_codes) VALUES (:id, :org, :un, 'Test', 'Member', "
                ":em, :fp, 'hashed', 'active', :codes)"
            ),
            {
                "id": user_id,
                "org": ids["org_kept"],
                "un": f"rot-{user_id[:8]}",
                "em": f"{user_id[:8]}@example.org",
                "fp": f"fp-{user_id}",
                "codes": json.dumps(["OLD-one", "OLD-two"]),
            },
        )
    await db_session.flush()
    return ids


def _json_edits(ids):
    return [
        (
            "UPDATE users SET mfa_backup_codes = :v WHERE id = :id",
            {"v": json.dumps(["regenerated"]), "id": ids["user_edited"]},
        ),
        (
            "UPDATE organizations SET settings = :v WHERE id = :id",
            {"v": json.dumps(_TYPED_ANEW), "id": ids["org_edited"]},
        ),
    ]


async def _json_value(db, table, column, row_id):
    raw = (
        await db.execute(
            text(f"SELECT {column} FROM {table} WHERE id = :id"), {"id": row_id}
        )
    ).scalar_one()
    return json.loads(raw) if isinstance(raw, str) else raw


async def _assert_edits_kept(db, ids):
    codes = "mfa_backup_codes"
    assert await _json_value(db, "users", codes, ids["user_kept"]) == [
        "NEW-OLD-one",
        "NEW-OLD-two",
    ]
    assert await _json_value(db, "users", codes, ids["user_edited"]) == ["regenerated"]
    assert await _json_value(db, "organizations", "settings", ids["org_kept"]) == {
        "email": {"smtp_password": "enc:NEW-OLD-secret"}
    }
    assert (
        await _json_value(db, "organizations", "settings", ids["org_edited"])
        == _TYPED_ANEW
    )


async def test_the_rotation_drain_keeps_json_edits_made_while_it_ran(
    db_session, json_rows, monkeypatch
):
    module = _script("rotate_encryption_key")

    def rotate(value, stats):
        if not str(value).startswith("OLD-"):
            return None
        stats["rotated"] += 1
        return f"NEW-{value}"

    monkeypatch.setattr(module, "_rotate_value", rotate)
    stats = {"current": 0, "rotated": 0, "unreadable": 0, "changed_during_run": 0}
    await module._rotate_backup_codes(
        _EditDuringRun(db_session, _json_edits(json_rows)[:1]), stats, True
    )
    await module._rotate_org_settings(
        _EditDuringRun(db_session, _json_edits(json_rows)[1:]), stats, True
    )
    await _assert_edits_kept(db_session, json_rows)
    assert stats["changed_during_run"] == 2


async def test_the_aes_gcm_migration_keeps_json_edits_made_while_it_ran(
    db_session, json_rows, monkeypatch
):
    module = _script("reencrypt_to_aesgcm")
    monkeypatch.setattr(
        module, "_needs_migration", lambda raw: str(raw).startswith("OLD-")
    )
    monkeypatch.setattr(module, "_reencrypt", lambda raw: f"NEW-{raw}")
    await module._migrate_mfa_backup_codes(
        _EditDuringRun(db_session, _json_edits(json_rows)[:1]), True
    )
    await module._migrate_org_settings(
        _EditDuringRun(db_session, _json_edits(json_rows)[1:]), True
    )
    await _assert_edits_kept(db_session, json_rows)
