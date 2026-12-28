"""The two migrations behind security review ADV-03, run with rows present.

CI migrates an empty database, so this is the only place the column changes and
the backfills meet data. Each migration runs through a real Alembic context
against scratch tables, so nothing other tests share is disturbed.
"""

import hashlib
import importlib.util
import json
from pathlib import Path
from unittest.mock import patch

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from sqlalchemy.dialects import mysql

from app.core.config import settings
from app.core.security import decrypt_data, encrypt_data

pytestmark = pytest.mark.integration

_VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
TOKENS = "zz_adv3_tokens"
NOTES = "zz_adv3_notes"
TEXT = "Let go after the March incident. Ñ, 日本"
ANSWERS = {"q1": 4, "q2": "Needs work on radio discipline — Ñ"}


def _module(slug: str):
    matches = sorted(_VERSIONS.glob(f"*_{slug}.py"))
    assert len(matches) == 1, matches
    spec = importlib.util.spec_from_file_location(slug, matches[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _run(engine, module, direction: str) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(module, direction)()
        conn.commit()


def _rows(engine, table: str) -> dict:
    with engine.connect() as conn:
        rows = conn.execute(sa.text(f"SELECT * FROM {table}")).mappings().all()
    return {row["id"]: dict(row) for row in rows}


def _type(engine, table: str, column: str):
    return next(
        c["type"] for c in sa.inspect(engine).get_columns(table) if c["name"] == column
    )


@pytest.fixture
def engine():
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)

    def drop():
        with engine.begin() as conn:
            for table in (TOKENS, NOTES):
                conn.execute(sa.text(f"DROP TABLE IF EXISTS {table}"))

    drop()
    metadata = sa.MetaData()
    sa.Table(
        TOKENS,
        metadata,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("feed", sa.String(64), nullable=True, index=True),
    )
    sa.Table(
        NOTES,
        metadata,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("figures", sa.JSON(), nullable=True),
        sa.Column("answers", sa.JSON(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
    )
    metadata.create_all(engine)
    try:
        yield engine
    finally:
        drop()
        engine.dispose()


@pytest.fixture
def tokens_migration():
    module = _module("hash_approval_feed_and_guest_tokens")
    module._TOKENS = (
        module._Token(TOKENS, "feed", 64, f"ix_{TOKENS}_feed", False),
        module._Token("zz_adv3_never_built", "feed", 64, "ix_never", True),
    )
    return module


@pytest.fixture
def notes_migration():
    module = _module("encrypt_evaluations_and_member_notes")
    module._BATCH = 2
    module._COLUMNS = (
        module._Column(NOTES, "figures", json=True),
        module._Column(NOTES, "answers", json=True, nullable=False),
        module._Column(NOTES, "reason"),
        module._Column("zz_adv3_never_built", "reason"),
    )
    return module


def _seed_tokens(engine) -> None:
    with engine.begin() as conn:
        conn.execute(
            sa.text(f"INSERT INTO {TOKENS} (id, feed) VALUES (:id, :feed)"),
            [
                {"id": "a", "feed": "live-token-a"},
                {"id": "b", "feed": None},
                {"id": "c", "feed": "live-token-c"},
                {"id": "d", "feed": "live-token-a"},
            ],
        )


def _seed_notes(engine) -> None:
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                f"INSERT INTO {NOTES} (id, figures, answers, reason) "
                "VALUES (:id, :figures, :answers, :reason)"
            ),
            [
                {"id": "a", "figures": "null", "answers": "{}", "reason": TEXT},
                {
                    "id": "b",
                    "figures": json.dumps({"values": {"hours": 12.5}}),
                    "answers": json.dumps(ANSWERS),
                    "reason": "$gcm2$ typed by a person",
                },
                {"id": "c", "figures": None, "answers": "{}", "reason": "  "},
                {"id": "d", "figures": None, "answers": "{}", "reason": None},
                {"id": "e", "figures": None, "answers": "{}", "reason": "last"},
            ],
        )


class TestLinkTokens:
    def test_the_token_is_encrypted_and_found_by_its_hash(
        self, engine, tokens_migration
    ):
        _seed_tokens(engine)

        _run(engine, tokens_migration, "upgrade")

        rows = _rows(engine, TOKENS)
        assert decrypt_data(rows["a"]["feed"]) == "live-token-a"
        assert rows["a"]["feed"] != "live-token-a"
        assert rows["a"]["feed_hash"] == hashlib.sha256(b"live-token-a").hexdigest()
        assert decrypt_data(rows["c"]["feed"]) == "live-token-c"
        assert (rows["b"]["feed"], rows["b"]["feed_hash"]) == (None, None)
        indexes = sa.inspect(engine).get_indexes(TOKENS)
        assert [(i["column_names"], bool(i["unique"])) for i in indexes] == [
            (["feed_hash"], True)
        ]

    def test_a_shared_token_stays_with_the_first_row_only(
        self, engine, tokens_migration
    ):
        """The feed column was never unique, so the new unique hash must not
        stop the upgrade on a repeat."""
        _seed_tokens(engine)

        _run(engine, tokens_migration, "upgrade")

        repeat = _rows(engine, TOKENS)["d"]
        assert (repeat["feed"], repeat["feed_hash"]) == (None, None)

    def test_a_second_run_changes_nothing(self, engine, tokens_migration):
        _seed_tokens(engine)
        _run(engine, tokens_migration, "upgrade")
        first = _rows(engine, TOKENS)

        _run(engine, tokens_migration, "upgrade")

        assert _rows(engine, TOKENS) == first

    def test_the_downgrade_gives_the_tokens_back(self, engine, tokens_migration):
        _seed_tokens(engine)
        _run(engine, tokens_migration, "upgrade")

        _run(engine, tokens_migration, "downgrade")

        rows = _rows(engine, TOKENS)
        assert rows["a"] == {"id": "a", "feed": "live-token-a"}
        assert rows["c"] == {"id": "c", "feed": "live-token-c"}
        assert isinstance(_type(engine, TOKENS, "feed"), sa.String)
        assert _type(engine, TOKENS, "feed").length == 64
        assert [i["name"] for i in sa.inspect(engine).get_indexes(TOKENS)] == [
            f"ix_{TOKENS}_feed"
        ]

    def test_without_a_key_nothing_changes(self, engine, tokens_migration):
        _seed_tokens(engine)

        with (
            patch.object(settings, "ENCRYPTION_KEY", ""),
            pytest.raises(RuntimeError, match="Nothing was changed"),
        ):
            _run(engine, tokens_migration, "upgrade")

        assert _rows(engine, TOKENS)["a"] == {"id": "a", "feed": "live-token-a"}

    def test_a_retry_with_another_key_stops(self, engine, tokens_migration):
        """MySQL keeps what an interrupted upgrade did. Hashing its ciphertext
        as if it were the token would break every link already sent."""
        _seed_tokens(engine)
        _run(engine, tokens_migration, "upgrade")
        before = _rows(engine, TOKENS)

        with (
            patch("app.core.security.decrypt_data", side_effect=ValueError),
            pytest.raises(RuntimeError, match="Nothing was changed"),
        ):
            _run(engine, tokens_migration, "upgrade")

        assert _rows(engine, TOKENS) == before


class TestNotes:
    def test_a_note_near_the_old_limit_still_fits(self, engine, notes_migration):
        note = "x" * 60_000
        with engine.begin() as conn:
            conn.execute(
                sa.text(
                    f"INSERT INTO {NOTES} (id, answers, reason) VALUES ('z', '{{}}', :r)"
                ),
                {"r": note},
            )

        _run(engine, notes_migration, "upgrade")
        assert decrypt_data(_rows(engine, NOTES)["z"]["reason"]) == note

        _run(engine, notes_migration, "downgrade")
        assert _rows(engine, NOTES)["z"]["reason"] == note
        assert not isinstance(_type(engine, NOTES, "reason"), mysql.MEDIUMTEXT)

    def test_a_note_too_long_to_go_back_stops_the_downgrade(
        self, engine, notes_migration
    ):
        _run(engine, notes_migration, "upgrade")
        with engine.begin() as conn:
            conn.execute(
                sa.text(
                    f"INSERT INTO {NOTES} (id, answers, reason) VALUES ('z', :a, :r)"
                ),
                {"a": encrypt_data("{}"), "r": encrypt_data("x" * 70_000)},
            )
        before = _rows(engine, NOTES)

        with pytest.raises(RuntimeError, match="Nothing was changed"):
            _run(engine, notes_migration, "downgrade")

        assert _rows(engine, NOTES) == before

    def test_a_retry_with_another_key_stops(self, engine, notes_migration):
        _seed_notes(engine)
        _run(engine, notes_migration, "upgrade")
        before = _rows(engine, NOTES)

        with (
            patch("app.core.security.decrypt_data", side_effect=ValueError),
            pytest.raises(RuntimeError, match="Nothing was changed"),
        ):
            _run(engine, notes_migration, "upgrade")

        assert _rows(engine, NOTES) == before

    def test_every_value_is_encrypted_and_reads_back(self, engine, notes_migration):
        _seed_notes(engine)

        _run(engine, notes_migration, "upgrade")

        rows = _rows(engine, NOTES)
        assert decrypt_data(rows["a"]["reason"]) == TEXT
        assert decrypt_data(rows["e"]["reason"]) == "last"
        assert json.loads(decrypt_data(rows["b"]["answers"])) == ANSWERS
        assert json.loads(decrypt_data(rows["b"]["figures"])) == {
            "values": {"hours": 12.5}
        }
        assert rows["a"]["figures"] is None
        assert (rows["c"]["reason"], rows["d"]["reason"]) == ("  ", None)

    def test_text_that_only_looks_encrypted_is_encrypted(self, engine, notes_migration):
        _seed_notes(engine)

        _run(engine, notes_migration, "upgrade")

        assert (
            decrypt_data(_rows(engine, NOTES)["b"]["reason"])
            == "$gcm2$ typed by a person"
        )

    def test_the_answers_can_be_long(self, engine, notes_migration):
        """JSON had no 64 KB limit, so its replacement must not have one."""
        _run(engine, notes_migration, "upgrade")
        long_answer = encrypt_data(json.dumps({"q": "x" * 200_000}))

        with engine.begin() as conn:
            conn.execute(
                sa.text(f"INSERT INTO {NOTES} (id, answers) VALUES ('z', :a)"),
                {"a": long_answer},
            )

        assert _rows(engine, NOTES)["z"]["answers"] == long_answer

    def test_a_second_run_changes_nothing(self, engine, notes_migration):
        _seed_notes(engine)
        _run(engine, notes_migration, "upgrade")
        first = _rows(engine, NOTES)

        _run(engine, notes_migration, "upgrade")

        assert _rows(engine, NOTES) == first

    def test_the_downgrade_gives_every_value_back(self, engine, notes_migration):
        _seed_notes(engine)
        _run(engine, notes_migration, "upgrade")

        _run(engine, notes_migration, "downgrade")

        rows = _rows(engine, NOTES)
        assert rows["a"]["reason"] == TEXT
        assert rows["b"]["reason"] == "$gcm2$ typed by a person"
        assert json.loads(rows["b"]["answers"]) == ANSWERS
        assert json.loads(rows["b"]["figures"]) == {"values": {"hours": 12.5}}

    def test_with_the_wrong_key_the_downgrade_changes_nothing(
        self, engine, notes_migration
    ):
        _seed_notes(engine)
        _run(engine, notes_migration, "upgrade")
        before = _rows(engine, NOTES)

        with (
            patch("app.core.security.decrypt_data", side_effect=ValueError),
            pytest.raises(RuntimeError, match="Nothing was changed"),
        ):
            _run(engine, notes_migration, "downgrade")

        assert _rows(engine, NOTES) == before
