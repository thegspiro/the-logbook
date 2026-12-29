"""Clearance to staff: the holds table and the permission to confirm one

* ``staffing_holds``: one row per reason a member is not cleared to staff,
  with who confirmed and ended it. ``open_key`` is unique and NULL once a hold
  closes, so a member has one open hold per reason and cause.
* ``members.confirm_clearance`` on the seeded Chief, Deputy Chief and
  Assistant Chief positions (owner decision 2026-12-27). ``DEFAULT_POSITIONS``
  grants it, which only reaches departments onboarded after this deploy
  (CLAUDE.md pitfall #23), so the stored rows take it here.

**Direction: adding, gated on the grant's own absence.** The permission did
not exist before this revision, so its absence says nothing about a
department's choice. Only ``is_system`` rows are touched.

Idempotent: an existing table is kept, and a row already holding the grant
keeps it once. No existing member is held, so nobody's clearance changes.

Downgrade takes the grant back off the same rows and drops the table. Every
hold and its history is lost, and a member who was not cleared reads as
cleared: back up first.

Revision ID: a5d17c3e9f42
Revises: b6e1a94d7c30
Create Date: 2026-12-27 17:00:00.000000

"""

import json
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "a5d17c3e9f42"
down_revision: Union[str, None] = "b6e1a94d7c30"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

HOLDS = "staffing_holds"
POSITIONS = "positions"
REASONS = ("in_training", "out_of_compliance", "officer_decision")
STATES = ("proposed", "in_effect", "dismissed", "ended")

_PERMISSION = "members.confirm_clearance"
# Frozen at this revision, not imported: a migration must keep targeting the
# rows it was written for after the registry moves on.
_SLUGS = ("fire_chief", "deputy_chief", "assistant_chief")
# Keyed by slug: the shape the snapshot tests of earlier grant migrations read
# to learn what this revision adds after them.
_GRANTS = {slug: (_PERMISSION,) for slug in _SLUGS}


def _has_table(table: str) -> bool:
    return sa.inspect(op.get_bind()).has_table(table)


def _rewrite_positions(add: bool) -> None:
    if not _has_table(POSITIONS):
        return
    bind = op.get_bind()
    for slug in _SLUGS:
        rows = bind.execute(
            sa.text(
                f"SELECT id, permissions FROM {POSITIONS} "
                "WHERE slug = :slug AND is_system = :is_system"
            ),
            {"slug": slug, "is_system": True},
        ).fetchall()
        for row in rows:
            raw = row.permissions
            held = list((json.loads(raw) if isinstance(raw, str) else raw) or [])
            if add == (_PERMISSION in held):
                continue
            updated = (
                held + [_PERMISSION]
                if add
                else [item for item in held if item != _PERMISSION]
            )
            bind.execute(
                sa.text(
                    f"UPDATE {POSITIONS} SET permissions = :permissions WHERE id = :id"
                ),
                {"permissions": json.dumps(updated), "id": row.id},
            )


def _member_fk(name: str) -> sa.Column:
    return sa.Column(
        name,
        sa.String(36),
        sa.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )


def upgrade() -> None:
    if not _has_table(HOLDS):
        op.create_table(
            HOLDS,
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "organization_id",
                sa.String(36),
                sa.ForeignKey("organizations.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "user_id",
                sa.String(36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("reason", sa.Enum(*REASONS), nullable=False),
            sa.Column("state", sa.Enum(*STATES), nullable=False),
            sa.Column("cause", sa.String(64), nullable=False, server_default=""),
            sa.Column("open_key", sa.String(128), nullable=True, unique=True),
            sa.Column("note", sa.Text(), nullable=True),
            sa.Column("end_note", sa.Text(), nullable=True),
            sa.Column("warned_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("grace_ends_on", sa.Date(), nullable=True),
            sa.Column("effective_at", sa.DateTime(timezone=True), nullable=True),
            _member_fk("confirmed_by"),
            sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
            _member_fk("ended_by"),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            ),
            sa.Index(
                "idx_staffing_holds_org_user_state",
                "organization_id",
                "user_id",
                "state",
            ),
        )
    _rewrite_positions(add=True)


def downgrade() -> None:
    _rewrite_positions(add=False)
    op.execute(f"DROP TABLE IF EXISTS {HOLDS}")
