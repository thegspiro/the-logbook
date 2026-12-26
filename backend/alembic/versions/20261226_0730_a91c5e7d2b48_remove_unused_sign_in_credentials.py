"""Remove the sign-in credentials no sign-in ever read.

Revision ID: a91c5e7d2b48
Revises: c4e8a1d7f253
Create Date: 2026-12-26 07:30:00.000000

Settings > Authentication used to ask for each provider's client ID, secret
and server address and store them in the ``auth`` section of
``organizations.settings``. Google, Microsoft and Authentik sign-in only ever
used the server's environment settings, so the stored copies did nothing, and
the boxes were removed on 2026-12-24. The owner decided on 2026-12-26 to delete
what they had saved.

Only the named keys of ``auth`` go. The chosen provider, and the email and file
storage sections, some of whose keys have the same names and are in use, are
left alone. A row without the keys is not written, so a re-run changes nothing.

**This cannot be undone.** Nothing reads the deleted values, so there is
nothing for ``downgrade()`` to restore.
"""

import json
from typing import Any, Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "a91c5e7d2b48"
down_revision: Union[str, None] = "c4e8a1d7f253"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_UNUSED_KEYS = (
    "google_client_id",
    "google_client_secret",
    "microsoft_tenant_id",
    "microsoft_client_id",
    "microsoft_client_secret",
    "authentik_url",
    "authentik_client_id",
    "authentik_client_secret",
)


def _load(raw: Any) -> Any:
    """The stored JSON as Python; drivers hand it back as text or decoded."""
    if isinstance(raw, (bytes, bytearray)):
        raw = raw.decode("utf-8")
    if isinstance(raw, str):
        return json.loads(raw) if raw.strip() else None
    return raw


def upgrade() -> None:
    bind = op.get_bind()
    if "organizations" not in sa.inspect(bind).get_table_names():
        return

    # Locked until the migration commits: in a rolling upgrade the previous
    # release still serves requests, and a settings save landing between this
    # read and the write below would be overwritten with the older copy.
    organizations = sa.table("organizations", sa.column("id"), sa.column("settings"))
    rows = bind.execute(
        sa.select(organizations.c.id, organizations.c.settings)
        .where(organizations.c.settings.is_not(None))
        .with_for_update()
    ).fetchall()
    for org_id, raw in rows:
        settings = _load(raw)
        auth = settings.get("auth") if isinstance(settings, dict) else None
        if not isinstance(auth, dict) or not any(k in auth for k in _UNUSED_KEYS):
            continue
        settings["auth"] = {k: v for k, v in auth.items() if k not in _UNUSED_KEYS}
        bind.execute(
            sa.text("UPDATE organizations SET settings = :settings WHERE id = :id"),
            {"settings": json.dumps(settings), "id": org_id},
        )


def downgrade() -> None:
    # Irreversible by the owner's decision (see the module docstring). The
    # previous release reads a row without these keys as "not filled in".
    pass
