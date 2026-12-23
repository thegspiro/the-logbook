"""Store form answers as typed, not HTML-escaped

Every form answer was HTML-escaped when it was stored, so "O'Brien" was kept
and shown as ``O&#x27;Brien`` in the submissions list, the CSV export and the
results charts. Answers are now stored as typed and escaped where they are
shown (owner decision FORM2-5). This rewrites what is already stored:

- ``form_submissions.data`` and the encrypted ``sensitive_data``: every text
  answer.
- ``form_submissions.submitter_name`` and ``submitter_email``, escaped by the
  same code.
- the ``event_requests`` text a form submission was copied into. Requests that
  did not come from a form were never escaped and are not touched.

Each value was escaped exactly once, so unescaping once gives back what was
typed. The whole rewrite runs in one transaction, so a failure leaves every row
as it was and the migration can be run again.

``ENCRYPTION_KEY`` must be set when there is an encrypted value to rewrite, as
it must be for the backend to start. An empty database needs no key.

The downgrade escapes the same values again. A value whose escaped form no
longer fits its column is left as it is rather than cut short.

Revision ID: c91b7e3a5d20
Revises: e84d2f6b7a35
Create Date: 2026-12-22 19:00:00.000000

"""

import html
import json
from typing import Any, Callable, Optional, Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "c91b7e3a5d20"
down_revision: Union[str, None] = "e84d2f6b7a35"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Frozen on purpose: a migration must keep transforming rows the way it did the
# day it ran, so it does not import the application's prefix constant.
_CIPHERTEXT_PREFIXES = ("$gcm1$", "$gcm2$")

# Column -> the longest value it holds, or None for TEXT.
_SUBMISSION_TEXT = {"submitter_name": 255, "submitter_email": None}
_REQUEST_TEXT = {
    "contact_name": 255,
    "contact_email": None,
    "contact_phone": None,
    "organization_name": 255,
    "description": None,
    "preferred_timeframe": 500,
    "age_group": 100,
    "venue_address": None,
    "special_requests": None,
}
_BATCH = 500
_SUBMISSIONS = "form_submissions"
_REQUESTS = "event_requests"


def _columns(table: str) -> set[str]:
    inspector = sa.inspect(op.get_bind())
    if table not in inspector.get_table_names():
        return set()
    return {c["name"] for c in inspector.get_columns(table)}


def _answers(value: Any, convert: Callable[[str], str]) -> Any:
    if not isinstance(value, dict):
        return value
    return {k: convert(v) if isinstance(v, str) else v for k, v in value.items()}


def _through_encryption(value: str, change: Callable[[str], str]) -> str:
    """*value* changed, and encrypted again only if it was encrypted."""
    if not value.startswith(_CIPHERTEXT_PREFIXES):
        return change(value)
    from app.core.security import decrypt_data, encrypt_data

    plain = decrypt_data(value)
    changed = change(plain)
    # Encrypting twice gives two different texts, so an unchanged value is
    # returned as it was rather than rewritten.
    return value if changed == plain else encrypt_data(changed)


def _rewrite(convert: Callable[[str], str]) -> None:
    def json_text(text: str) -> str:
        return json.dumps(_answers(json.loads(text), convert))

    def text_change(limit: Optional[int]) -> Callable[[str], str]:
        def change(text: str) -> str:
            changed = convert(text)
            return text if limit and len(changed) > limit else changed

        return change

    submissions: dict[str, Callable[[str], str]] = {
        "data": json_text,
        "sensitive_data": json_text,
        **{c: text_change(n) for c, n in _SUBMISSION_TEXT.items()},
    }
    requests = {c: text_change(n) for c, n in _REQUEST_TEXT.items()}
    _rewrite_table(_SUBMISSIONS, submissions)
    _rewrite_table(_REQUESTS, requests, "form_submission_id IS NOT NULL")


def _rewrite_table(
    table: str, changes: dict[str, Callable[[str], str]], only: str = "1 = 1"
) -> None:
    present = _columns(table)
    columns = [c for c in changes if c in present]
    if not columns:
        return
    conn = op.get_bind()
    last_id = ""
    while True:
        rows = conn.execute(
            sa.text(
                f"SELECT id, {', '.join(columns)} FROM {table} "
                f"WHERE id > :last_id AND {only} ORDER BY id LIMIT {_BATCH}"
            ),
            {"last_id": last_id},
        ).fetchall()
        if not rows:
            return
        for row in rows:
            updates: dict[str, str] = {}
            for column, value in zip(columns, row[1:]):
                if not value:
                    continue
                stored = value if isinstance(value, str) else json.dumps(value)
                changed = _through_encryption(stored, changes[column])
                if column == "data":
                    # Compared as answers: MySQL spaces its JSON text its own way.
                    if json.loads(changed) == json.loads(stored):
                        continue
                elif changed == stored:
                    continue
                updates[column] = changed
            if updates:
                assignments = ", ".join(f"{c} = :{c}" for c in updates)
                conn.execute(
                    sa.text(f"UPDATE {table} SET {assignments} WHERE id = :id"),
                    {**updates, "id": row[0]},
                )
        last_id = rows[-1][0]


def upgrade() -> None:
    _rewrite(html.unescape)


def downgrade() -> None:
    _rewrite(html.escape)
