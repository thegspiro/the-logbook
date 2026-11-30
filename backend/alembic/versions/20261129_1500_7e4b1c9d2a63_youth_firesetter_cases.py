"""Juvenile firesetter intervention: cases, sessions, a seeded position, a grant.

Owner decisions of 2026-11-29.

* Two new tables: ``youth_firesetter_cases`` (the child's first name, the
  guardian's contact and the notes encrypted at rest) and
  ``youth_firesetter_sessions``. Nothing existing is altered, so there are no
  rows to settle (pitfall #35).
* A seeded ``youth_firesetter_interventionist`` office for every organization
  that does not already have a position under that slug, carrying a copy of
  the baseline ``member`` permissions plus ``youth_firesetter.manage``. Nobody
  is assigned to it: the department chooses who holds it.
* ``youth_firesetter.manage`` granted to every stored system ``fire_chief``
  position (the registry alone reaches only departments onboarded later,
  pitfall #23). A position the department created itself is left alone.

The baseline list, the slugs and the position's wording are inlined rather
than imported (pitfall #20). Every step is guarded and idempotent: the tables
are created only when missing (pitfall #26), a position is inserted only where
none has the slug, and a grant is added only where absent.

The downgrade revokes the grant from every stored position (system or not: no
position could hold a permission that did not exist before this revision),
removes the seeded position only where nobody holds it, and drops both tables.
The cases themselves are lost by a downgrade.

Revision ID: 7e4b1c9d2a63
Revises: 7c3e9a51b2d4
Create Date: 2026-11-29 15:00:00.000000
"""

import json
from typing import Sequence, Union
from uuid import uuid4

import sqlalchemy as sa
from alembic import op

revision: str = "7e4b1c9d2a63"
down_revision: Union[str, Sequence[str], None] = "7c3e9a51b2d4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_PERMISSION = "youth_firesetter.manage"
_SLUGS = frozenset({"fire_chief"})

_POSITION_SLUG = "youth_firesetter_interventionist"
_POSITION_NAME = "Youth Firesetter Interventionist"
_POSITION_DESCRIPTION = (
    "Trained members who work juvenile firesetter intervention referrals"
)

# The baseline `member` permissions as of this revision (pitfall #20).
_BASELINE_PERMISSIONS = [
    "members.view",
    "organization.view",
    "training.view",
    "scheduling.view",
    "scheduling.swap",
    "inventory.check_submit",
    "inventory.view",
    "storefront.view",
    "storefront.order",
    "meetings.view",
    "elections.view",
    "events.view",
    "apparatus_events.signup",
    "forms.view",
    "minutes.view",
    "documents.view",
    "locations.view",
    "finance.request",
]

CASES = "youth_firesetter_cases"
SESSIONS = "youth_firesetter_sessions"


def _has_table(table: str) -> bool:
    return table in sa.inspect(op.get_bind()).get_table_names()


def _create_tables() -> None:
    if not _has_table(CASES):
        op.create_table(
            CASES,
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "organization_id",
                sa.String(36),
                sa.ForeignKey("organizations.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("referred_on", sa.Date(), nullable=False),
            sa.Column("referral_source", sa.String(30), nullable=False),
            sa.Column("child_first_name", sa.Text(), nullable=True),
            sa.Column("child_age", sa.Integer(), nullable=True),
            sa.Column("guardian_name", sa.Text(), nullable=True),
            sa.Column("guardian_phone", sa.Text(), nullable=True),
            sa.Column("guardian_email", sa.Text(), nullable=True),
            sa.Column("notes", sa.Text(), nullable=True),
            sa.Column(
                "referred_on_to", sa.String(30), nullable=False, server_default="none"
            ),
            sa.Column("status", sa.String(10), nullable=False, server_default="open"),
            sa.Column("closed_on", sa.Date(), nullable=True),
            sa.Column("outcome", sa.String(30), nullable=True),
            sa.Column("details_cleared_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column(
                "created_by",
                sa.String(36),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.Column(
                "updated_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.CheckConstraint(
                "child_age IS NULL OR (child_age >= 0 AND child_age <= 17)",
                name="ck_youth_firesetter_cases_child_age",
            ),
        )
        op.create_index(
            "ix_youth_firesetter_cases_org_referred",
            CASES,
            ["organization_id", "referred_on"],
        )
        op.create_index(
            "ix_youth_firesetter_cases_org_closed",
            CASES,
            ["organization_id", "closed_on"],
        )
    if not _has_table(SESSIONS):
        op.create_table(
            SESSIONS,
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "organization_id",
                sa.String(36),
                sa.ForeignKey("organizations.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "case_id",
                sa.String(36),
                sa.ForeignKey(f"{CASES}.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("held_on", sa.Date(), nullable=False),
            sa.Column("minutes", sa.Integer(), nullable=True),
            sa.Column(
                "delivered_by",
                sa.String(36),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.CheckConstraint(
                "minutes IS NULL OR (minutes >= 0 AND minutes <= 1440)",
                name="ck_youth_firesetter_sessions_minutes",
            ),
        )
        op.create_index("ix_youth_firesetter_sessions_case", SESSIONS, ["case_id"])
        op.create_index(
            "ix_youth_firesetter_sessions_org_held",
            SESSIONS,
            ["organization_id", "held_on"],
        )


def _load_permissions(raw):
    """Normalize JSON values returned by different database drivers."""
    if isinstance(raw, str):
        raw = json.loads(raw or "[]")
    return list(raw or [])


def _rewrite(bind, mutate, *, system_only: bool) -> None:
    query = "SELECT id, slug, permissions FROM positions"
    params = {}
    if system_only:
        query += " WHERE is_system = :is_system"
        params["is_system"] = True
    for row in bind.execute(sa.text(query), params).fetchall():
        current = _load_permissions(row.permissions)
        updated = mutate(row.slug, current)
        if updated == current:
            continue
        bind.execute(
            sa.text("UPDATE positions SET permissions = :permissions WHERE id = :id"),
            {"permissions": json.dumps(updated), "id": row.id},
        )


def _grant(slug, permissions):
    if slug in _SLUGS and _PERMISSION not in permissions:
        return permissions + [_PERMISSION]
    return permissions


def _revoke(_slug, permissions):
    return [p for p in permissions if p != _PERMISSION]


def _seed_position(bind) -> None:
    if not _has_table("organizations"):
        return
    columns = {c["name"] for c in sa.inspect(bind).get_columns("positions")}
    org_ids = [row[0] for row in bind.execute(sa.text("SELECT id FROM organizations"))]
    having = {
        row[0]
        for row in bind.execute(
            sa.text("SELECT organization_id FROM positions WHERE slug = :slug"),
            {"slug": _POSITION_SLUG},
        )
    }
    fields = ["id", "organization_id", "name", "slug", "description", "permissions"]
    fields += ["is_system", "priority"]
    if "kind" in columns:
        fields.append("kind")
    insert = sa.text(
        f"INSERT INTO positions ({', '.join(fields)}) "
        f"VALUES ({', '.join(':' + f for f in fields)})"
    )
    for org_id in org_ids:
        if org_id in having:
            continue
        values = {
            "id": str(uuid4()),
            "organization_id": org_id,
            "name": _POSITION_NAME,
            "slug": _POSITION_SLUG,
            "description": _POSITION_DESCRIPTION,
            "permissions": json.dumps(_BASELINE_PERMISSIONS + [_PERMISSION]),
            "is_system": True,
            "priority": 55,
            "kind": "office",
        }
        bind.execute(insert, {f: values[f] for f in fields})


def upgrade() -> None:
    _create_tables()
    if _has_table("positions"):
        bind = op.get_bind()
        _seed_position(bind)
        _rewrite(bind, _grant, system_only=True)


def downgrade() -> None:
    if _has_table("positions"):
        bind = op.get_bind()
        _rewrite(bind, _revoke, system_only=False)
        held_filter = (
            "AND id NOT IN (SELECT position_id FROM user_positions)"
            if _has_table("user_positions")
            else ""
        )
        bind.execute(
            sa.text(
                f"DELETE FROM positions WHERE is_system = :is_system AND slug = :slug "
                f"{held_filter}"
            ),
            {"is_system": True, "slug": _POSITION_SLUG},
        )
    for table in (SESSIONS, CASES):
        op.execute(f"DROP TABLE IF EXISTS {table}")
