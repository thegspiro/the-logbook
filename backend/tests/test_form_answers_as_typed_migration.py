"""The migration that unescapes stored form answers, run against rows.

CI migrates an empty database, so this is the only place the rewrite meets
data. It runs the migration's own ``upgrade``/``downgrade`` against scratch
tables, so it cannot disturb the tables other tests share.
"""

import importlib.util
import json
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

from app.core.config import settings
from app.core.encrypted_types import EncryptedJSON, EncryptedText
from app.core.security import encrypt_data

pytestmark = pytest.mark.integration

_VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
_MATCHES = sorted(_VERSIONS.glob("*_store_form_answers_as_typed.py"))
assert len(_MATCHES) == 1, f"expected exactly one migration, found {_MATCHES}"

SUBMISSIONS = "zz_typed_submissions"
REQUESTS = "zz_typed_requests"


def _run(engine, direction: str) -> None:
    spec = importlib.util.spec_from_file_location("typed_answers", _MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module._SUBMISSIONS, module._REQUESTS = SUBMISSIONS, REQUESTS
    # Two rows a page, so the paging is walked too.
    module._BATCH = 2
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(module, direction)()
        conn.commit()


@pytest.fixture
def engine():
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    metadata = sa.MetaData()
    sa.Table(
        SUBMISSIONS,
        metadata,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("data", sa.JSON(), nullable=False),
        sa.Column("sensitive_data", sa.Text()),
        sa.Column("submitter_name", sa.String(255)),
        sa.Column("submitter_email", sa.Text()),
    )
    sa.Table(
        REQUESTS,
        metadata,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("contact_name", sa.String(255), nullable=False),
        sa.Column("contact_phone", sa.Text()),
        sa.Column("description", sa.Text()),
        sa.Column("form_submission_id", sa.String(36)),
    )
    metadata.drop_all(engine)
    metadata.create_all(engine)
    try:
        yield engine
    finally:
        metadata.drop_all(engine)
        engine.dispose()


def _submission(engine, row_id, **values) -> None:
    row = {
        "id": row_id,
        "data": {},
        "sensitive_data": None,
        "submitter_name": None,
        "submitter_email": None,
        **values,
    }
    row["data"] = json.dumps(row["data"])
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                f"INSERT INTO {SUBMISSIONS} VALUES (:id, :data, :sensitive_data, "
                ":submitter_name, :submitter_email)"
            ),
            row,
        )


def _request(engine, row_id, **values) -> None:
    row = {
        "id": row_id,
        "contact_name": "",
        "contact_phone": None,
        "description": None,
        "form_submission_id": None,
        **values,
    }
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                f"INSERT INTO {REQUESTS} VALUES (:id, :contact_name, "
                ":contact_phone, :description, :form_submission_id)"
            ),
            row,
        )


def _raw(engine, table, row_id):
    with engine.connect() as conn:
        return (
            conn.execute(
                sa.text(f"SELECT * FROM {table} WHERE id = :id"), {"id": row_id}
            )
            .mappings()
            .one()
        )


def _answers(engine, row_id):
    return json.loads(_raw(engine, SUBMISSIONS, row_id)["data"])


def test_every_page_of_answers_becomes_what_was_typed(engine):
    for n in range(5):
        _submission(engine, f"s{n}", data={"q": f"O&#x27;Brien &amp; Sons {n}"})

    _run(engine, "upgrade")

    assert [_answers(engine, f"s{n}") for n in range(5)] == [
        {"q": f"O'Brien & Sons {n}"} for n in range(5)
    ]


def test_an_answer_that_was_typed_as_an_entity_keeps_it(engine):
    _submission(engine, "s1", data={"q": "&amp;lt;b&amp;gt;"})
    _run(engine, "upgrade")
    assert _answers(engine, "s1") == {"q": "&lt;b&gt;"}


def test_encrypted_values_stay_encrypted(engine):
    _submission(
        engine,
        "s1",
        sensitive_data=encrypt_data(json.dumps({"q": "Smith &amp; Sons"})),
        submitter_name="Pat O&#x27;Brien",
        submitter_email=encrypt_data("o&#x27;brien@example.org"),
    )

    _run(engine, "upgrade")

    row = _raw(engine, SUBMISSIONS, "s1")
    assert row["sensitive_data"].startswith("$gcm2$")
    assert EncryptedJSON().process_result_value(row["sensitive_data"], None) == {
        "q": "Smith & Sons"
    }
    assert row["submitter_name"] == "Pat O'Brien"
    assert row["submitter_email"].startswith("$gcm2$")
    assert (
        EncryptedText().process_result_value(row["submitter_email"], None)
        == "o'brien@example.org"
    )


def test_a_value_with_nothing_to_change_is_not_written(engine):
    sealed = encrypt_data(json.dumps({"q": "plain"}))
    _submission(engine, "s1", data={"q": "plain", "n": None}, sensitive_data=sealed)
    before = _raw(engine, SUBMISSIONS, "s1")
    _run(engine, "upgrade")
    assert _raw(engine, SUBMISSIONS, "s1") == before


def test_only_event_requests_that_came_from_a_form_are_changed(engine):
    text = "Bring the &quot;big&quot; truck"
    phone = encrypt_data("555 &amp; 556")
    _request(
        engine,
        "r1",
        contact_name="O&#x27;Neil",
        contact_phone=phone,
        description=text,
        form_submission_id="s1",
    )
    _request(engine, "r2", contact_name="A &amp; B", description=text)

    _run(engine, "upgrade")

    changed = _raw(engine, REQUESTS, "r1")
    assert changed["contact_name"] == "O'Neil"
    assert changed["description"] == 'Bring the "big" truck'
    assert (
        EncryptedText().process_result_value(changed["contact_phone"], None)
        == "555 & 556"
    )
    untouched = _raw(engine, REQUESTS, "r2")
    assert (untouched["contact_name"], untouched["description"]) == ("A &amp; B", text)


def test_the_downgrade_escapes_them_again(engine):
    stored = {"q": "O&#x27;Brien &amp; &lt;Sons&gt;"}
    _submission(engine, "s1", data=stored)
    _run(engine, "upgrade")
    # Sixty ampersands fit the column typed and not escaped.
    with engine.begin() as conn:
        conn.execute(
            sa.text(f"UPDATE {SUBMISSIONS} SET submitter_name = :n"), {"n": "&" * 60}
        )

    _run(engine, "downgrade")

    assert _answers(engine, "s1") == stored
    assert _raw(engine, SUBMISSIONS, "s1")["submitter_name"] == "&" * 60
