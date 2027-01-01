"""Tell the Historian when a rank or an office changes hands

Three tables:

- ``member_rank_terms``: a dated history of each member's rank, kept as
  ``member_position_terms`` keeps one of offices and committees.
- ``history_tracked_positions``: which of them the Historian follows.
- ``history_term_reviews``: which changes they have been told of and answered.

``historical_member_period_titles.rank_term_id`` links a rank on a record to the
term it stands for, as ``position_term_id`` does an office. An existing entry has
no link and is matched by its name.

**Existing rows are settled here (CLAUDE.md pitfall #35).** Every member who
holds a rank gets one open term with no start: nothing on file says when the
rank was given, and an invented date would be offered to the Historian as
fact. A re-run opens nothing twice. The other two tables start empty and are
filled as they are first needed.

The downgrade drops the three tables and the link, and the rank history and the
answers with them.
Nothing else refers to them, so the previous release runs against the
downgraded database; take a backup (``scripts/backup.sh``) first.

Revision ID: c3a86e19f4d2
Revises: 5b3e9c7d1f48
Create Date: 2026-12-31 22:30:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c3a86e19f4d2"
down_revision: Union[str, None] = "5b3e9c7d1f48"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

RANK_TERMS = "member_rank_terms"
TRACKED = "history_tracked_positions"
REVIEWS = "history_term_reviews"
TITLES = "historical_member_period_titles"
TITLES_FK = "fk_history_period_titles_rank_term"
USERS = "users"
RANKS = "operational_ranks"
ORGANIZATIONS = "organizations"
POSITIONS = "positions"
POSITION_TERMS = "member_position_terms"

# A copy: the model's own is free to change.
_OPEN_MARKER_EXPRESSION = "CASE WHEN ended_at IS NULL THEN 1 ELSE NULL END"


def _tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _moment(name: str, nullable: bool = True) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=nullable)


def _made() -> sa.Column:
    return sa.Column(
        "created_at",
        sa.DateTime(timezone=True),
        server_default=sa.func.now(),
        nullable=False,
    )


def _key(name: str, nullable: bool = True) -> sa.Column:
    return sa.Column(name, sa.String(36), nullable=nullable)


def _fk(table: str, column: str, target: str, ondelete: str) -> sa.Constraint:
    return sa.ForeignKeyConstraint(
        [column],
        [f"{target}.id"],
        name=f"fk_{table}_{column}_{target}",
        ondelete=ondelete,
    )


def _title_link() -> tuple[bool, bool]:
    """Whether record titles have the rank link's column, and its key."""
    inspector = sa.inspect(op.get_bind())
    return (
        "rank_term_id" in {c["name"] for c in inspector.get_columns(TITLES)},
        TITLES_FK in {k["name"] for k in inspector.get_foreign_keys(TITLES)},
    )


def upgrade() -> None:
    tables = _tables()
    if not {USERS, RANKS, ORGANIZATIONS, POSITIONS, POSITION_TERMS} <= tables:
        # Nothing to refer to yet: create_all builds the tables from the models.
        return
    if RANK_TERMS not in tables:
        op.create_table(
            RANK_TERMS,
            _key("id", nullable=False),
            _key("organization_id", nullable=False),
            _key("user_id", nullable=False),
            sa.Column("rank_code", sa.String(100), nullable=False),
            sa.Column("rank_name", sa.String(200), nullable=False),
            _moment("started_at"),
            _moment("ended_at"),
            sa.Column(
                "open_marker",
                sa.Integer(),
                sa.Computed(_OPEN_MARKER_EXPRESSION, persisted=True),
            ),
            sa.PrimaryKeyConstraint("id", name=f"pk_{RANK_TERMS}"),
            _fk(RANK_TERMS, "organization_id", ORGANIZATIONS, "CASCADE"),
            _fk(RANK_TERMS, "user_id", USERS, "CASCADE"),
            sa.UniqueConstraint(
                "user_id", "open_marker", name="uq_member_rank_terms_open"
            ),
            sa.CheckConstraint(
                "ended_at IS NULL OR started_at IS NULL OR ended_at >= started_at",
                name="date_order",
            ),
        )
        op.create_index(
            "ix_member_rank_terms_org_user", RANK_TERMS, ["organization_id", "user_id"]
        )
    op.execute(f"""
        INSERT INTO {RANK_TERMS}
            (id, organization_id, user_id, rank_code, rank_name)
        SELECT UUID(), u.organization_id, u.id, TRIM(u.`rank`),
               COALESCE(
                   (SELECT MAX(r.display_name) FROM {RANKS} r
                    WHERE r.organization_id = u.organization_id
                      AND r.rank_code = u.`rank`),
                   REPLACE(TRIM(u.`rank`), '_', ' '))
        FROM {USERS} u
        WHERE u.organization_id IS NOT NULL
          AND TRIM(COALESCE(u.`rank`, '')) <> ''
          AND NOT EXISTS (
              SELECT 1 FROM {RANK_TERMS} t
              WHERE t.user_id = u.id AND t.ended_at IS NULL)
        """)
    if TITLES in tables:
        has_column, has_key = _title_link()
        if not has_column:
            op.add_column(TITLES, _key("rank_term_id"))
        if not has_key:
            op.create_foreign_key(
                TITLES_FK,
                TITLES,
                RANK_TERMS,
                ["rank_term_id"],
                ["id"],
                ondelete="SET NULL",
            )
    if TRACKED not in tables:
        op.create_table(
            TRACKED,
            _key("id", nullable=False),
            _key("organization_id", nullable=False),
            _key("position_id"),
            sa.Column("rank_code", sa.String(100), nullable=True),
            sa.Column("is_tracked", sa.Boolean(), nullable=False),
            _moment("tracked_since", nullable=False),
            _made(),
            sa.PrimaryKeyConstraint("id", name=f"pk_{TRACKED}"),
            _fk(TRACKED, "organization_id", ORGANIZATIONS, "CASCADE"),
            _fk(TRACKED, "position_id", POSITIONS, "CASCADE"),
            sa.UniqueConstraint("position_id", name="uq_history_tracked_position"),
            sa.UniqueConstraint(
                "organization_id", "rank_code", name="uq_history_tracked_rank"
            ),
        )
    if REVIEWS not in tables:
        op.create_table(
            REVIEWS,
            _key("id", nullable=False),
            _key("organization_id", nullable=False),
            _key("position_term_id"),
            _key("rank_term_id"),
            _moment("start_notified_at"),
            _moment("end_notified_at"),
            _moment("start_settled_at"),
            _moment("end_settled_at"),
            _key("settled_by"),
            _moment("followed_since"),
            _made(),
            sa.PrimaryKeyConstraint("id", name=f"pk_{REVIEWS}"),
            _fk(REVIEWS, "organization_id", ORGANIZATIONS, "CASCADE"),
            _fk(REVIEWS, "position_term_id", POSITION_TERMS, "CASCADE"),
            _fk(REVIEWS, "rank_term_id", RANK_TERMS, "CASCADE"),
            _fk(REVIEWS, "settled_by", USERS, "SET NULL"),
            sa.UniqueConstraint(
                "position_term_id", name="uq_history_review_position_term"
            ),
            sa.UniqueConstraint("rank_term_id", name="uq_history_review_rank_term"),
        )
        op.create_index("ix_history_term_reviews_org", REVIEWS, ["organization_id"])


def downgrade() -> None:
    if TITLES in _tables():
        has_column, has_key = _title_link()
        if has_key:
            op.drop_constraint(TITLES_FK, TITLES, type_="foreignkey")
        if has_column:
            op.drop_column(TITLES, "rank_term_id")
    for table in (REVIEWS, TRACKED, RANK_TERMS):
        op.execute(f"DROP TABLE IF EXISTS `{table}`")
