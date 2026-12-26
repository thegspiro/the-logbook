"""Migration a91c5e7d2b48 deletes the sign-in credentials nothing read.

Run against real rows: the migration deletes data, and CI's empty database
cannot show which data (CLAUDE.md pitfall #35).
"""

import importlib.util
import json
from pathlib import Path
from unittest.mock import patch

import pytest
import sqlalchemy as sa
from sqlalchemy.dialects import mysql

pytestmark = pytest.mark.unit

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261226_0730_a91c5e7d2b48_remove_unused_sign_in_credentials.py"
)

UNUSED = {
    "google_client_id": "id",
    "google_client_secret": "enc:a",
    "microsoft_tenant_id": "tenant",
    "microsoft_client_id": "id",
    "microsoft_client_secret": "enc:b",
    "authentik_url": "https://sso.example.org",
    "authentik_client_id": "id",
    "authentik_client_secret": None,
}
EMAIL = {"platform": "microsoft", "microsoft_client_secret": "enc:in-use"}


def _load():
    spec = importlib.util.spec_from_file_location("_auth_creds_probe", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def bind():
    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        yield connection
    engine.dispose()


def _store(bind, *documents):
    bind.execute(sa.text("CREATE TABLE organizations (id TEXT, settings TEXT)"))
    for index, document in enumerate(documents):
        bind.execute(
            sa.text("INSERT INTO organizations VALUES (:id, :settings)"),
            {"id": str(index), "settings": document},
        )


def _upgrade(bind):
    module = _load()
    with patch.object(module.op, "get_bind", return_value=bind):
        module.upgrade()


def _stored(bind):
    rows = bind.execute(sa.text("SELECT settings FROM organizations ORDER BY id"))
    return [row[0] for row in rows]


def test_only_the_unused_credentials_are_deleted(bind):
    _store(
        bind,
        json.dumps(
            {
                "auth": {"provider": "google", **UNUSED},
                "email_service": EMAIL,
                "modules": {"events": True},
            }
        ),
    )
    _upgrade(bind)
    # The email section's Microsoft secret has the same name and is in use.
    assert json.loads(_stored(bind)[0]) == {
        "auth": {"provider": "google"},
        "email_service": EMAIL,
        "modules": {"events": True},
    }


def test_rows_without_the_credentials_are_left_byte_for_byte(bind):
    documents = [
        '{"auth":   {"provider": "local"}}',
        '{"modules": {}}',
        '{"auth": null}',
        "",
        None,
    ]
    _store(bind, *documents)
    _upgrade(bind)
    assert _stored(bind) == documents


def test_a_second_run_changes_nothing(bind):
    _store(bind, json.dumps({"auth": {"provider": "google", **UNUSED}}))
    _upgrade(bind)
    once = _stored(bind)
    _upgrade(bind)
    assert _stored(bind) == once


def test_a_database_without_the_table_is_skipped(bind):
    _upgrade(bind)


def test_rows_are_locked_while_they_are_rewritten(bind):
    # A settings save during a rolling upgrade must wait, not be overwritten.
    # SQLite has no row locks, so the statement is checked as MySQL gets it.
    _store(bind, json.dumps({"auth": {"provider": "google", **UNUSED}}))
    selects = []

    @sa.event.listens_for(bind, "before_execute")
    def record(connection, statement, multiparams, params, options):
        if isinstance(statement, sa.Select):
            selects.append(str(statement.compile(dialect=mysql.dialect())))

    _upgrade(bind)
    assert len(selects) == 1
    assert selects[0].endswith("FOR UPDATE")
