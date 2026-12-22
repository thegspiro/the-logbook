"""Encrypt the generic webhook's address

A generic webhook's address was kept in ``integrations.config``, the public
half of an integration's settings, so the integrations screen returned it in
full to everyone holding ``integrations.manage``. Such an address often carries
the receiving system's token. It now lives in ``encrypted_config`` with the
signing secret, as a Slack, Discord or Teams address does (owner decision
2026-12-16, INT2-43).

There is no column change: each generic webhook row that has an address in
``config`` gets it moved into ``encrypted_config``. A row with none is left
alone, so running this twice changes nothing. An address already held in
``encrypted_config`` is the one deliveries use, so it is kept and the copy in
``config`` is dropped.

A row whose existing ``encrypted_config`` cannot be decrypted is skipped with a
warning: its signing secret was already unreadable, and one webhook must not
stop the backend starting. The address stays where it was, deliveries go on
using it, and the API masks it until an administrator enters it again.

When there is an address to move ``ENCRYPTION_KEY`` must be set, as it must be
for the backend to start.

The downgrade puts each address back into ``config``.

Revision ID: 9e4c27a1f6d3
Revises: b3f19c7de204
Create Date: 2026-12-22 21:00:00.000000

"""

import json
import logging
from typing import Any, Optional, Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "9e4c27a1f6d3"
down_revision: Union[str, None] = "b3f19c7de204"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

logger = logging.getLogger("alembic.runtime.migration")

_TABLE = "integrations"


def _rows() -> list[tuple[str, dict[str, Any], Optional[str]]]:
    conn = op.get_bind()
    if _TABLE not in sa.inspect(conn).get_table_names():
        return []
    rows = []
    for row_id, config, encrypted in conn.execute(
        sa.text(
            f"SELECT id, config, encrypted_config FROM {_TABLE} "
            "WHERE integration_type = 'generic-webhook'"
        )
    ).fetchall():
        parsed = json.loads(config) if isinstance(config, (str, bytes)) else config
        rows.append((row_id, parsed if isinstance(parsed, dict) else {}, encrypted))
    return rows


def _secrets(row_id: str, encrypted: Optional[str]) -> Optional[dict[str, Any]]:
    """The row's secrets, or None when they cannot be read."""
    from app.core.security import decrypt_data

    if not encrypted:
        return {}
    try:
        secrets = json.loads(decrypt_data(encrypted))
    except Exception as exc:
        logger.warning(
            "Integration %s: encrypted settings cannot be read (%s); left as it is",
            row_id,
            type(exc).__name__,
        )
        return None
    return secrets if isinstance(secrets, dict) else None


def _store(row_id: str, config: dict[str, Any], secrets: dict[str, Any]) -> None:
    from app.core.security import encrypt_data

    op.get_bind().execute(
        sa.text(
            f"UPDATE {_TABLE} SET config = :config, encrypted_config = :secrets "
            "WHERE id = :id"
        ),
        {
            "config": json.dumps(config),
            "secrets": encrypt_data(json.dumps(secrets)) if secrets else None,
            "id": row_id,
        },
    )


def _require_key() -> None:
    from app.core.config import settings

    if not settings.ENCRYPTION_KEY:
        raise RuntimeError(
            "ENCRYPTION_KEY must be set to encrypt generic webhook addresses; "
            "refusing to write ciphertext that cannot be read back."
        )


def upgrade() -> None:
    for row_id, config, encrypted in _rows():
        if "url" not in config:
            continue
        _require_key()
        secrets = _secrets(row_id, encrypted)
        if secrets is None:
            continue
        address = config.pop("url")
        if isinstance(address, str) and address.strip() and not secrets.get("url"):
            secrets["url"] = address
        _store(row_id, config, secrets)


def downgrade() -> None:
    for row_id, config, encrypted in _rows():
        secrets = _secrets(row_id, encrypted)
        if not secrets or "url" not in secrets:
            continue
        config["url"] = secrets.pop("url")
        _store(row_id, config, secrets)
