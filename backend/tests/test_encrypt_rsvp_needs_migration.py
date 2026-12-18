"""The migration that encrypts RSVP dietary and accessibility answers, run
against a real database with rows already in it.

CI migrates an empty database, so this is the only place the column change and
the backfill meet data. It runs the migration's own ``upgrade``/``downgrade``
through a real Alembic context against a scratch table, so it cannot disturb
the table other tests share.
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

from app.core.config import settings
from app.core.encrypted_types import EncryptedText
from app.core.security import encrypt_data

pytestmark = pytest.mark.integration

_VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
_MATCHES = sorted(_VERSIONS.glob("*_encrypt_rsvp_dietary_and_accessibility_.py"))
assert len(_MATCHES) == 1, f"expected exactly one migration, found {_MATCHES}"

TABLE = "zz_enc_rsvps"
DIETARY = "Coeliac — no gluten, Ñ, 日本"
ACCESS = "Wheelchair user; needs step-free entry"
LONGEST = "x" * 500


def _run(engine, direction: str) -> None:
    spec = importlib.util.spec_from_file_location("encrypt_rsvp_needs", _MATCHES[0])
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
        sa.Column("dietary_restrictions", sa.String(500), nullable=True),
        sa.Column("accessibility_needs", sa.String(500), nullable=True),
    )
    metadata.drop_all(engine)
    metadata.create_all(engine)
    try:
        yield engine
    finally:
        with engine.begin() as conn:
            conn.execute(sa.text(f"DROP TABLE IF EXISTS {TABLE}"))
        engine.dispose()


def _seed(engine) -> None:
    rows = [
        {"id": "r1", "d": DIETARY, "a": ACCESS},
        {"id": "r2", "d": None, "a": None},
        {"id": "r3", "d": "", "a": "   "},
        {"id": "r4", "d": LONGEST, "a": None},
    ]
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                f"INSERT INTO {TABLE} (id, dietary_restrictions, "
                "accessibility_needs) VALUES (:id, :d, :a)"
            ),
            rows,
        )


def _raw(engine, row_id: str):
    with engine.connect() as conn:
        return conn.execute(
            sa.text(
                f"SELECT dietary_restrictions, accessibility_needs FROM {TABLE} "
                "WHERE id = :id"
            ),
            {"id": row_id},
        ).one()


def _is_text(engine, column: str) -> bool:
    columns = {c["name"]: c["type"] for c in sa.inspect(engine).get_columns(TABLE)}
    return isinstance(columns[column], sa.Text)


def _read(raw: str) -> str:
    return EncryptedText().process_result_value(raw, None)


class TestUpgradeWithRows:
    def test_answers_become_ciphertext_and_read_back_unchanged(self, engine):
        _seed(engine)

        _run(engine, "upgrade")

        dietary, access = _raw(engine, "r1")
        assert dietary.startswith("$gcm2$")
        assert access.startswith("$gcm2$")
        assert "Coeliac" not in dietary
        assert "Wheelchair" not in access
        assert _read(dietary) == DIETARY
        assert _read(access) == ACCESS

    def test_a_full_length_answer_fits_once_encrypted(self, engine):
        """Its ciphertext is longer than the old VARCHAR(500) could hold."""
        _seed(engine)

        _run(engine, "upgrade")

        raw = _raw(engine, "r4")[0]
        assert len(raw) > 500
        assert _read(raw) == LONGEST
        assert _is_text(engine, "dietary_restrictions")
        assert _is_text(engine, "accessibility_needs")

    def test_null_empty_and_blank_values_are_left_exactly_as_they_were(self, engine):
        _seed(engine)

        _run(engine, "upgrade")

        assert tuple(_raw(engine, "r2")) == (None, None)
        assert tuple(_raw(engine, "r3")) == ("", "   ")

    def test_running_it_twice_does_not_encrypt_twice(self, engine):
        _seed(engine)
        _run(engine, "upgrade")
        first = tuple(_raw(engine, "r1"))

        _run(engine, "upgrade")

        assert tuple(_raw(engine, "r1")) == first

    def test_an_answer_the_application_already_encrypted_is_left_alone(self, engine):
        _seed(engine)
        _run(engine, "upgrade")
        written = encrypt_data("Written by the application")
        with engine.begin() as conn:
            conn.execute(
                sa.text(f"UPDATE {TABLE} SET accessibility_needs = :v WHERE id = 'r2'"),
                {"v": written},
            )

        _run(engine, "upgrade")

        assert _raw(engine, "r2")[1] == written

    @pytest.mark.parametrize(
        "typed", ["$gcm2$Ramp", "$gcm1$Ramp", "$gcm2$" + "QUJD" * 20]
    )
    def test_an_answer_that_only_looks_like_ciphertext_is_encrypted(
        self, engine, typed
    ):
        """A member could type the prefix. Left alone it would fail to read."""
        _seed(engine)
        with engine.begin() as conn:
            conn.execute(
                sa.text(f"UPDATE {TABLE} SET accessibility_needs = :v WHERE id = 'r2'"),
                {"v": typed},
            )

        _run(engine, "upgrade")

        raw = _raw(engine, "r2")[1]
        assert raw != typed
        assert _read(raw) == typed

        _run(engine, "downgrade")

        assert _raw(engine, "r2")[1] == typed

    def test_an_empty_table_needs_no_key(self, engine, monkeypatch):
        monkeypatch.setattr(settings, "ENCRYPTION_KEY", "")

        _run(engine, "upgrade")

        assert _is_text(engine, "dietary_restrictions")

    def test_rows_without_a_key_stop_the_upgrade_and_change_nothing(
        self, engine, monkeypatch
    ):
        _seed(engine)
        monkeypatch.setattr(settings, "ENCRYPTION_KEY", "")

        with pytest.raises(RuntimeError, match="ENCRYPTION_KEY"):
            _run(engine, "upgrade")

        assert tuple(_raw(engine, "r1")) == (DIETARY, ACCESS)
        assert not _is_text(engine, "dietary_restrictions")
        assert not _is_text(engine, "accessibility_needs")

    def test_a_database_without_the_table_is_skipped(self, engine):
        with engine.begin() as conn:
            conn.execute(sa.text(f"DROP TABLE {TABLE}"))

        _run(engine, "upgrade")
        _run(engine, "downgrade")


class TestDowngrade:
    def test_values_round_trip_back_to_plaintext_in_the_narrow_column(self, engine):
        _seed(engine)
        _run(engine, "upgrade")

        _run(engine, "downgrade")

        assert tuple(_raw(engine, "r1")) == (DIETARY, ACCESS)
        assert _raw(engine, "r4")[0] == LONGEST
        assert tuple(_raw(engine, "r2")) == (None, None)
        assert tuple(_raw(engine, "r3")) == ("", "   ")
        assert not _is_text(engine, "dietary_restrictions")
        assert not _is_text(engine, "accessibility_needs")

    def test_downgrading_plaintext_leaves_it_alone(self, engine):
        _seed(engine)

        _run(engine, "downgrade")

        assert tuple(_raw(engine, "r1")) == (DIETARY, ACCESS)

    def test_an_answer_the_key_cannot_open_stops_the_downgrade_and_changes_nothing(
        self, engine
    ):
        """As with the wrong ENCRYPTION_KEY: the short ciphertext would fit the
        narrow column, and the previous release would show it as the answer."""
        _seed(engine)
        _run(engine, "upgrade")
        before = tuple(_raw(engine, "r1"))
        sealed_elsewhere = "$gcm2$" + "QUJD" * 20
        with engine.begin() as conn:
            conn.execute(
                sa.text(f"UPDATE {TABLE} SET accessibility_needs = :v WHERE id = 'r2'"),
                {"v": sealed_elsewhere},
            )

        with pytest.raises(RuntimeError, match="cannot be decrypted"):
            _run(engine, "downgrade")

        assert tuple(_raw(engine, "r1")) == before
        assert _raw(engine, "r2")[1] == sealed_elsewhere
        assert _is_text(engine, "dietary_restrictions")
        assert _is_text(engine, "accessibility_needs")
