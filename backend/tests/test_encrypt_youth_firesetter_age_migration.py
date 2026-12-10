"""The migration that encrypts a youth firesetter case's child age, run against
a real database with rows already in it.

CI migrates an empty database, so this is the only place the backfill meets
data (pitfall #35). It runs the migration's own ``upgrade``/``downgrade``
through a real Alembic context against a scratch table that mimics the old
column (``INTEGER`` with its 0-17 check) rather than against
``youth_firesetter_cases``, so it cannot disturb the tables other tests share.
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

from app.core.config import settings
from app.core.encrypted_types import EncryptedInteger

pytestmark = pytest.mark.integration

_VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
_MATCHES = sorted(_VERSIONS.glob("*_encrypt_youth_firesetter_child_age.py"))
assert len(_MATCHES) == 1, f"expected exactly one migration, found {_MATCHES}"

TABLE = "zz_enc_yfs_cases"
# As the naming convention stores it: the table name, then the declared name.
CHECK = "ck_zz_enc_yfs_cases_ck_zz_enc_yfs_cases_child_age"


def _module():
    spec = importlib.util.spec_from_file_location("encrypt_yfs_age", _MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module._TABLE = TABLE
    module._CHECK = CHECK
    return module


def _run(engine, direction: str) -> None:
    module = _module()
    with engine.connect() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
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
        sa.Column("child_age", sa.Integer()),
        sa.CheckConstraint(
            "child_age IS NULL OR (child_age >= 0 AND child_age <= 17)", name=CHECK
        ),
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
    with engine.begin() as conn:
        conn.execute(
            sa.text(f"INSERT INTO {TABLE} (id, child_age) VALUES (:id, :age)"),
            [
                {"id": "c1", "age": 9},
                {"id": "c2", "age": None},
                {"id": "c3", "age": 0},
                {"id": "c4", "age": 17},
            ],
        )


def _raw(engine, row_id: str):
    with engine.connect() as conn:
        return conn.execute(
            sa.text(f"SELECT child_age FROM {TABLE} WHERE id = :id"), {"id": row_id}
        ).scalar_one()


def _checks(engine) -> set:
    return {c.get("name") for c in sa.inspect(engine).get_check_constraints(TABLE)}


class TestUpgradeWithRows:
    def test_every_age_becomes_ciphertext_and_reads_back_unchanged(self, engine):
        _seed(engine)

        _run(engine, "upgrade")

        for row_id, age in [("c1", 9), ("c3", 0), ("c4", 17)]:
            raw = _raw(engine, row_id)
            assert raw.startswith("$gcm2$"), row_id
            assert EncryptedInteger().process_result_value(raw, None) == age
        assert _raw(engine, "c2") is None

    def test_one_and_two_digit_ages_encrypt_to_the_same_length(self, engine):
        _seed(engine)

        _run(engine, "upgrade")

        assert len(_raw(engine, "c1")) == len(_raw(engine, "c4"))
        assert len(_raw(engine, "c1")) == len(
            EncryptedInteger().process_bind_param(12, None)
        )

    def test_an_age_changed_after_it_was_read_is_not_overwritten(self, engine):
        """An old backend still serving can save an age mid-backfill."""
        _seed(engine)
        with engine.begin() as conn:
            conn.execute(sa.text(f"ALTER TABLE {TABLE} DROP CONSTRAINT {CHECK}"))
            conn.execute(sa.text(f"ALTER TABLE {TABLE} MODIFY child_age TEXT"))
        module = _module()
        with engine.connect() as conn:
            ctx = MigrationContext.configure(conn)
            with Operations.context(ctx):

                def convert(value):
                    if value != "9":
                        return None
                    # The caseworker's save lands between the read and the write.
                    conn.execute(
                        sa.text(f"UPDATE {TABLE} SET child_age = 10 WHERE id = 'c1'")
                    )
                    return "replaced"

                module._rewrite(convert)
            conn.commit()

        assert str(_raw(engine, "c1")) == "10"

    def test_the_numeric_check_is_dropped(self, engine):
        _seed(engine)

        _run(engine, "upgrade")

        assert _checks(engine) == set()

    def test_the_check_is_found_by_its_column_whatever_its_name(self, engine):
        with engine.begin() as conn:
            conn.execute(sa.text(f"ALTER TABLE {TABLE} DROP CONSTRAINT {CHECK}"))
            conn.execute(
                sa.text(
                    f"ALTER TABLE {TABLE} ADD CONSTRAINT some_other_name "
                    "CHECK (child_age IS NULL OR child_age <= 17)"
                )
            )
        _seed(engine)

        _run(engine, "upgrade")

        assert _checks(engine) == set()
        with engine.begin() as conn:
            conn.execute(
                sa.text(f"UPDATE {TABLE} SET child_age = :v WHERE id = 'c2'"),
                {"v": EncryptedInteger().process_bind_param(4, None)},
            )

    def test_running_it_twice_does_not_encrypt_twice(self, engine):
        _seed(engine)
        _run(engine, "upgrade")
        first = _raw(engine, "c1")

        _run(engine, "upgrade")

        assert _raw(engine, "c1") == first

    def test_a_row_written_by_the_application_is_left_alone(self, engine):
        _seed(engine)
        _run(engine, "upgrade")
        written = EncryptedInteger().process_bind_param(12, None)
        with engine.begin() as conn:
            conn.execute(
                sa.text(f"UPDATE {TABLE} SET child_age = :v WHERE id = 'c2'"),
                {"v": written},
            )

        _run(engine, "upgrade")

        assert _raw(engine, "c2") == written

    def test_an_empty_table_needs_no_key(self, engine, monkeypatch):
        monkeypatch.setattr(settings, "ENCRYPTION_KEY", "")

        _run(engine, "upgrade")

        assert _checks(engine) == set()

    def test_rows_without_a_key_stop_the_upgrade(self, engine, monkeypatch):
        _seed(engine)
        monkeypatch.setattr(settings, "ENCRYPTION_KEY", "")

        with pytest.raises(RuntimeError, match="ENCRYPTION_KEY"):
            _run(engine, "upgrade")

    def test_a_missing_table_is_skipped(self, engine):
        with engine.begin() as conn:
            conn.execute(sa.text(f"DROP TABLE {TABLE}"))

        _run(engine, "upgrade")


class TestDowngrade:
    def test_restores_the_integers_and_the_check(self, engine):
        _seed(engine)
        _run(engine, "upgrade")

        _run(engine, "downgrade")

        assert [_raw(engine, i) for i in ("c1", "c2", "c3", "c4")] == [9, None, 0, 17]
        assert _checks(engine) == {CHECK}

    def test_refuses_an_age_it_cannot_restore(self, engine):
        _seed(engine)
        _run(engine, "upgrade")
        with engine.begin() as conn:
            conn.execute(
                sa.text(f"UPDATE {TABLE} SET child_age = :v WHERE id = 'c2'"),
                {"v": "not a number"},
            )

        with pytest.raises(RuntimeError, match="not a whole number"):
            _run(engine, "downgrade")
