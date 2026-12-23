"""The migration that encrypts generic webhook addresses, run against rows.

CI migrates an empty database, so this is the only place the move meets data.
It runs the migration's own ``upgrade``/``downgrade`` through a real Alembic
context against a scratch table.
"""

import importlib.util
import json
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

from app.core.config import settings
from app.core.security import decrypt_data, encrypt_data

pytestmark = pytest.mark.integration

_VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
_MATCHES = sorted(_VERSIONS.glob("*_encrypt_generic_webhook_address.py"))
assert len(_MATCHES) == 1, f"expected exactly one migration, found {_MATCHES}"

TABLE = "zz_enc_integrations"
ADDRESS = "https://hooks.example.org/in/tok_5e3f"


def _run(engine, direction: str) -> None:
    spec = importlib.util.spec_from_file_location("encrypt_address", _MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module._TABLE = TABLE
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(module, direction)()
        conn.commit()


@pytest.fixture
def engine():
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    metadata = sa.MetaData()
    sa.Table(
        TABLE,
        metadata,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("integration_type", sa.String(50), nullable=False),
        sa.Column("config", sa.JSON()),
        sa.Column("encrypted_config", sa.Text()),
    )
    metadata.drop_all(engine)
    metadata.create_all(engine)
    try:
        yield engine
    finally:
        metadata.drop_all(engine)
        engine.dispose()


def _add(engine, row_id, config, secrets=None, kind="generic-webhook") -> None:
    if isinstance(secrets, dict):
        secrets = encrypt_data(json.dumps(secrets))
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                f"INSERT INTO {TABLE} (id, integration_type, config, "
                "encrypted_config) VALUES (:id, :kind, :config, :secrets)"
            ),
            {
                "id": row_id,
                "kind": kind,
                "config": None if config is None else json.dumps(config),
                "secrets": secrets,
            },
        )


def _raw(engine, row_id):
    with engine.connect() as conn:
        config, secrets = conn.execute(
            sa.text(f"SELECT config, encrypted_config FROM {TABLE} WHERE id = :id"),
            {"id": row_id},
        ).one()
    if isinstance(config, (str, bytes)):
        config = json.loads(config)
    return config, secrets


def _read(engine, row_id):
    config, secrets = _raw(engine, row_id)
    return config, json.loads(decrypt_data(secrets)) if secrets else {}


class TestUpgradeWithRows:
    def test_the_address_moves_beside_the_signing_secret(self, engine):
        _add(
            engine,
            "w1",
            {"url": ADDRESS, "event_types": ["shift.created"]},
            {"secret": "sign-me"},
        )

        _run(engine, "upgrade")

        config, secrets = _read(engine, "w1")
        assert config == {"event_types": ["shift.created"]}
        assert secrets == {"secret": "sign-me", "url": ADDRESS}
        assert "tok_5e3f" not in _raw(engine, "w1")[1]

    def test_an_unsigned_webhook_gets_its_first_encrypted_settings(self, engine):
        _add(engine, "w1", {"url": ADDRESS})

        _run(engine, "upgrade")

        assert _read(engine, "w1") == ({}, {"url": ADDRESS})

    def test_the_address_deliveries_already_use_wins(self, engine):
        _add(engine, "w1", {"url": "https://old.example.org"}, {"url": ADDRESS})

        _run(engine, "upgrade")

        assert _read(engine, "w1") == ({}, {"url": ADDRESS})

    @pytest.mark.parametrize("config", [None, {}, {"event_types": []}])
    def test_a_webhook_with_no_address_is_left_alone(self, engine, config):
        _add(engine, "w1", config)

        _run(engine, "upgrade")

        assert _raw(engine, "w1") == (config, None)

    def test_a_blank_address_is_dropped_and_nothing_is_encrypted(self, engine):
        _add(engine, "w1", {"url": " ", "event_types": []})

        _run(engine, "upgrade")

        assert _raw(engine, "w1") == ({"event_types": []}, None)

    def test_another_integration_is_left_alone(self, engine):
        _add(engine, "o1", {"url": ADDRESS}, kind="csv-import")

        _run(engine, "upgrade")

        assert _raw(engine, "o1") == ({"url": ADDRESS}, None)

    def test_running_it_twice_changes_nothing_more(self, engine):
        _add(engine, "w1", {"url": ADDRESS})
        _run(engine, "upgrade")
        first = _raw(engine, "w1")

        _run(engine, "upgrade")

        assert _raw(engine, "w1") == first

    def test_unreadable_settings_are_kept_and_the_rest_still_move(self, engine):
        """One webhook nobody can decrypt must not stop the backend starting."""
        _add(engine, "a1", {"url": ADDRESS}, "$gcm2$not-ciphertext")
        _add(engine, "w1", {"url": ADDRESS})

        _run(engine, "upgrade")

        assert _raw(engine, "a1") == ({"url": ADDRESS}, "$gcm2$not-ciphertext")
        assert _read(engine, "w1") == ({}, {"url": ADDRESS})

    def test_an_address_without_a_key_stops_the_upgrade(self, engine, monkeypatch):
        _add(engine, "w1", {"url": ADDRESS})
        monkeypatch.setattr(settings, "ENCRYPTION_KEY", "")

        with pytest.raises(RuntimeError, match="ENCRYPTION_KEY"):
            _run(engine, "upgrade")

        assert _raw(engine, "w1") == ({"url": ADDRESS}, None)

    def test_an_empty_table_needs_no_key(self, engine, monkeypatch):
        monkeypatch.setattr(settings, "ENCRYPTION_KEY", "")

        _run(engine, "upgrade")

    def test_a_missing_table_is_skipped(self, engine):
        with engine.begin() as conn:
            conn.execute(sa.text(f"DROP TABLE {TABLE}"))

        _run(engine, "upgrade")


class TestDowngrade:
    def test_the_address_goes_back_where_it_was(self, engine):
        _add(engine, "w1", {"url": ADDRESS, "event_types": []}, {"secret": "s"})
        _add(engine, "w2", {"url": ADDRESS})
        _run(engine, "upgrade")

        _run(engine, "downgrade")

        assert _read(engine, "w1") == (
            {"url": ADDRESS, "event_types": []},
            {"secret": "s"},
        )
        assert _raw(engine, "w2") == ({"url": ADDRESS}, None)
