"""What scripts/rotate_encryption_key.py says once the fields are done.

Stored files are encrypted under the same key and moved by another command,
so the script must never say on its own that the old key can go: a department
that removed it would lose every file still under it.
"""

import importlib.util
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from unittest.mock import AsyncMock

import pytest

pytestmark = pytest.mark.unit

_SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "rotate_encryption_key.py"


def _load():
    spec = importlib.util.spec_from_file_location("rotate_encryption_key", _SCRIPT)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def run(monkeypatch):
    module = _load()

    @asynccontextmanager
    async def session():
        yield AsyncMock()

    monkeypatch.setattr(module, "async_session_factory", session)
    monkeypatch.setattr(module.database_manager, "connect", AsyncMock())
    monkeypatch.setattr(module.database_manager, "disconnect", AsyncMock())
    monkeypatch.setattr(sys, "argv", ["rotate_encryption_key.py", "--commit"])
    for name in (
        "_rotate_fingerprints",
        "_rotate_backup_codes",
        "_rotate_org_settings",
    ):
        monkeypatch.setattr(module, name, AsyncMock())

    async def with_stats(**counts):
        async def fill(_session, stats, _commit):
            stats.update(counts)

        monkeypatch.setattr(module, "_rotate_plain_columns", fill)
        return await module.main()

    return with_stats


async def test_a_drained_run_sends_the_operator_to_the_files_first(run, capsys):
    assert await run(current=4) == 0
    out = capsys.readouterr().out
    assert "encrypt_uploads.py --rewrap --apply" in out
    assert "legacy keys can be removed" not in out


async def test_a_run_with_rows_left_as_edited_is_not_drained(run, capsys):
    assert await run(current=4, changed_during_run=1) == 0
    out = capsys.readouterr().out
    assert "run again" in out
    assert "drained" not in out


@pytest.mark.parametrize("value", ["", " ", "\n\t "])
def test_a_blank_value_is_not_reported_as_unreadable(value):
    """Migrations leave blank text unencrypted, so no key could ever open it."""
    stats = {"current": 0, "rotated": 0, "unreadable": 0}
    assert _load()._rotate_value(value, stats) is None
    assert stats == {"current": 0, "rotated": 0, "unreadable": 0}
