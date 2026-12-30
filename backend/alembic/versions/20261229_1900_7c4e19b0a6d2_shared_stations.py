"""Add shared stations and their sign-in codes

A station is a department-owned screen that members sign in to with their
phone. Adds ``stations``, ``station_codes`` and ``station_return_points``, and
``sessions.station_id``, which marks a session opened at one.

Additive. The column is nullable and existing sessions keep NULL, which is an
ordinary session. The downgrade ends every session open at a station first:
without the column it would carry on as an ordinary one, able to reach
everything the member can, on a shared screen.

Revision ID: 7c4e19b0a6d2
Revises: 7be2c94d1f60
Create Date: 2026-12-29 19:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "7c4e19b0a6d2"
down_revision: Union[str, None] = "7be2c94d1f60"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_SESSION_FK = "fk_sessions_station_id"
_SESSION_INDEX = "ix_sessions_station_id"


def _tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _session_columns() -> set[str]:
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns("sessions")}


def _reference(column: str, target: str, ondelete: str, nullable: bool) -> sa.Column:
    return sa.Column(
        column,
        sa.String(36),
        sa.ForeignKey(f"{target}.id", ondelete=ondelete),
        nullable=nullable,
    )


def _timestamp(column: str) -> sa.Column:
    return sa.Column(
        column,
        sa.DateTime(timezone=True),
        nullable=False,
        server_default=sa.func.now(),
    )


def upgrade() -> None:
    tables = _tables()
    # The parents exist on every real database; an empty one builds these
    # tables from the models instead.
    if not {"organizations", "users", "locations"} <= tables:
        return

    if "stations" not in tables:
        op.create_table(
            "stations",
            sa.Column("id", sa.String(36), primary_key=True),
            _reference("organization_id", "organizations", "CASCADE", False),
            sa.Column("name", sa.String(100), nullable=False),
            sa.Column("areas", sa.JSON(), nullable=False),
            _reference("location_id", "locations", "SET NULL", True),
            sa.Column("device_secret_hash", sa.String(64), nullable=True, unique=True),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default="1"),
            _reference("created_by", "users", "SET NULL", True),
            _timestamp("created_at"),
            _timestamp("updated_at"),
            sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
            sa.UniqueConstraint("organization_id", "name", name="uq_stations_org_name"),
        )
        for column in ("organization_id", "location_id", "created_by"):
            op.create_index(f"ix_stations_{column}", "stations", [column])

    if "station_codes" not in tables:
        op.create_table(
            "station_codes",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("kind", sa.String(20), nullable=False),
            sa.Column("code_hash", sa.String(64), nullable=False, unique=True),
            sa.Column("status", sa.String(20), nullable=False),
            _reference("station_id", "stations", "CASCADE", True),
            sa.Column("holder_hash", sa.String(64), nullable=True),
            sa.Column("collector_hash", sa.String(64), nullable=True),
            _reference("user_id", "users", "CASCADE", True),
            sa.Column("proof_method", sa.String(20), nullable=True),
            sa.Column("sign_in_provider", sa.String(50), nullable=True),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            _timestamp("created_at"),
        )
        for column in ("station_id", "user_id", "expires_at"):
            op.create_index(f"ix_station_codes_{column}", "station_codes", [column])

    if "station_return_points" not in tables:
        op.create_table(
            "station_return_points",
            sa.Column("id", sa.String(36), primary_key=True),
            _reference("station_id", "stations", "CASCADE", False),
            _reference("user_id", "users", "CASCADE", False),
            sa.Column("path", sa.String(500), nullable=False),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint(
                "station_id", "user_id", name="uq_station_return_point_station_user"
            ),
        )
        op.create_index(
            "ix_station_return_points_user_id", "station_return_points", ["user_id"]
        )

    if "sessions" in tables and "station_id" not in _session_columns():
        op.add_column("sessions", sa.Column("station_id", sa.String(36), nullable=True))
        op.create_index(_SESSION_INDEX, "sessions", ["station_id"])
        op.create_foreign_key(
            _SESSION_FK,
            "sessions",
            "stations",
            ["station_id"],
            ["id"],
            ondelete="CASCADE",
        )


def downgrade() -> None:
    tables = _tables()
    if "sessions" in tables and "station_id" in _session_columns():
        op.execute(sa.text("DELETE FROM sessions WHERE station_id IS NOT NULL"))
        # Named by whichever built the column: this migration or the models.
        for fk in sa.inspect(op.get_bind()).get_foreign_keys("sessions"):
            if fk["constrained_columns"] == ["station_id"] and fk["name"]:
                op.drop_constraint(fk["name"], "sessions", type_="foreignkey")
        op.drop_index(_SESSION_INDEX, table_name="sessions")
        op.drop_column("sessions", "station_id")
    op.execute(sa.text("DROP TABLE IF EXISTS station_return_points"))
    op.execute(sa.text("DROP TABLE IF EXISTS station_codes"))
    op.execute(sa.text("DROP TABLE IF EXISTS stations"))
