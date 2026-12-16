"""Knowledge tests: banks, topics, scenarios, draw rules, review and retakes

Expands the online knowledge-test tables into a general assessment engine:

- ``knowledge_topic_categories`` and ``knowledge_question_banks`` (new): a
  department's topic labels and its standalone, reusable question banks.
- ``knowledge_test_scenarios`` (new): question groups drawn as one block.
- ``knowledge_test_bank_links``, ``knowledge_test_requirement_links`` and
  ``knowledge_test_draw_rules`` (new): which banks a test draws from, which
  requirements it credits, and its random-draw quotas.
- ``knowledge_test_attempt_requirements``, ``knowledge_test_retake_unlocks``
  and ``knowledge_test_evidence`` (new): the requirements an attempt counts
  toward, officers' retake unlocks, and files members upload as answers.
- ``knowledge_test_evidence_reservations`` (new): bytes an upload holds
  against the evidence budgets while its file is stored.
- ``knowledge_test_questions``: ``test_id`` becomes nullable (a bank question
  has ``bank_id`` instead; a check constraint requires exactly one), plus
  topic, scenario, type settings (``config``), image, scoring mode and lock.
- ``knowledge_tests``: scoring mode and retake settings.
- ``knowledge_test_attempts``: attempt number, per-question results and the
  reviewing officer.

**Existing rows.** Every existing question keeps its ``test_id`` and has no
``bank_id``, so it satisfies the new check constraint. Each test's single
``requirement_id`` is copied into ``knowledge_test_requirement_links`` and
each attempt's into ``knowledge_test_attempt_requirements``, then both columns
are dropped; a requirement that no longer exists was already NULL there
(``ON DELETE SET NULL``) and is not copied. ``attempt_number`` is numbered
from each member's attempts at each test in ``started_at`` order. New columns
are nullable or carry a server default, so no row is left holding an implicit
default.

**Downgrade** restores ``requirement_id`` on both tables from the first link
of each (a test linked to several requirements keeps one), deletes every
bank-owned question (the old schema cannot hold a question without a test),
drops the new columns and tables, and with them topics, banks, scenarios,
draw rules, unlocks, per-question results and the evidence rows (the files
stay on disk for the orphan sweep). Questions of the new types and
attempts awaiting review stay, but the previous release cannot grade them.

Revision ID: 7523f55d879b
Revises: 952e0f6eb47e
Create Date: 2026-12-16 03:51:00

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "7523f55d879b"
down_revision: Union[str, None] = "952e0f6eb47e"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TESTS = "knowledge_tests"
QUESTIONS = "knowledge_test_questions"
ATTEMPTS = "knowledge_test_attempts"
CATEGORIES = "knowledge_topic_categories"
BANKS = "knowledge_question_banks"
SCENARIOS = "knowledge_test_scenarios"
BANK_LINKS = "knowledge_test_bank_links"
REQUIREMENT_LINKS = "knowledge_test_requirement_links"
DRAW_RULES = "knowledge_test_draw_rules"
ATTEMPT_REQUIREMENTS = "knowledge_test_attempt_requirements"
UNLOCKS = "knowledge_test_retake_unlocks"
EVIDENCE = "knowledge_test_evidence"
RESERVATIONS = "knowledge_test_evidence_reservations"

# The models name both checks "one_owner"; the naming convention prefixes it.
QUESTION_OWNER_CHECK = "ck_knowledge_test_questions_one_owner"


def _inspector() -> sa.Inspector:
    return sa.inspect(op.get_bind())


def _has_table(table: str) -> bool:
    return _inspector().has_table(table)


def _columns(table: str) -> set[str]:
    if not _has_table(table):
        return set()
    return {c["name"] for c in _inspector().get_columns(table)}


def _indexes(table: str) -> set[str]:
    if not _has_table(table):
        return set()
    return {i["name"] for i in _inspector().get_indexes(table)}


def _checks(table: str) -> set[str]:
    if not _has_table(table):
        return set()
    return {c["name"] for c in _inspector().get_check_constraints(table) if c["name"]}


def _drop_fks_on(table: str, column: str) -> None:
    """Drop the foreign keys on ``column``; their names are generated."""
    for fk in _inspector().get_foreign_keys(table):
        if fk["name"] and column in fk["constrained_columns"]:
            op.drop_constraint(fk["name"], table, type_="foreignkey")


def _timestamps(updated: bool = True) -> list:
    cols = [
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now()
        )
    ]
    if updated:
        cols.append(
            sa.Column(
                "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()
            )
        )
    return cols


def _org() -> list:
    return [
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "organization_id",
            sa.String(36),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        ),
    ]


def _create_tables() -> None:
    if not _has_table(CATEGORIES):
        op.create_table(
            CATEGORIES,
            *_org(),
            sa.Column("name", sa.String(100), nullable=False),
            sa.Column("description", sa.Text(), nullable=True),
            sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
            *_timestamps(),
            sa.UniqueConstraint(
                "organization_id", "name", name="uq_knowledge_topic_name"
            ),
        )
    if not _has_table(BANKS):
        op.create_table(
            BANKS,
            *_org(),
            sa.Column("name", sa.String(255), nullable=False),
            sa.Column("description", sa.Text(), nullable=True),
            sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column(
                "created_by",
                sa.String(36),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            *_timestamps(),
        )
    if not _has_table(SCENARIOS):
        op.create_table(
            SCENARIOS,
            *_org(),
            sa.Column(
                "test_id",
                sa.String(36),
                sa.ForeignKey(f"{TESTS}.id", ondelete="CASCADE"),
                nullable=True,
                index=True,
            ),
            sa.Column(
                "bank_id",
                sa.String(36),
                sa.ForeignKey(f"{BANKS}.id", ondelete="CASCADE"),
                nullable=True,
                index=True,
            ),
            sa.Column("title", sa.String(255), nullable=False),
            sa.Column("narrative", sa.Text(), nullable=True),
            sa.Column("image_url", sa.String(2000), nullable=True),
            sa.Column(
                "category_id",
                sa.String(36),
                sa.ForeignKey(f"{CATEGORIES}.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "locked_progression",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            ),
            sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
            *_timestamps(),
            sa.CheckConstraint(
                "(test_id IS NULL) <> (bank_id IS NULL)",
                name="one_owner",
            ),
        )
    if not _has_table(BANK_LINKS):
        op.create_table(
            BANK_LINKS,
            *_org(),
            sa.Column(
                "test_id",
                sa.String(36),
                sa.ForeignKey(f"{TESTS}.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "bank_id",
                sa.String(36),
                sa.ForeignKey(f"{BANKS}.id", ondelete="CASCADE"),
                nullable=False,
                index=True,
            ),
            sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
            *_timestamps(updated=False),
            sa.UniqueConstraint("test_id", "bank_id", name="uq_knowledge_test_bank"),
        )
    if not _has_table(REQUIREMENT_LINKS):
        op.create_table(
            REQUIREMENT_LINKS,
            *_org(),
            sa.Column(
                "test_id",
                sa.String(36),
                sa.ForeignKey(f"{TESTS}.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "requirement_id",
                sa.String(36),
                sa.ForeignKey("training_requirements.id", ondelete="CASCADE"),
                nullable=False,
                index=True,
            ),
            sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
            *_timestamps(updated=False),
            sa.UniqueConstraint(
                "test_id", "requirement_id", name="uq_knowledge_test_requirement"
            ),
        )
    if not _has_table(DRAW_RULES):
        op.create_table(
            DRAW_RULES,
            *_org(),
            sa.Column(
                "test_id",
                sa.String(36),
                sa.ForeignKey(f"{TESTS}.id", ondelete="CASCADE"),
                nullable=False,
                index=True,
            ),
            sa.Column(
                "bank_id",
                sa.String(36),
                sa.ForeignKey(f"{BANKS}.id", ondelete="CASCADE"),
                nullable=True,
            ),
            sa.Column(
                "category_id",
                sa.String(36),
                sa.ForeignKey(f"{CATEGORIES}.id", ondelete="CASCADE"),
                nullable=True,
            ),
            sa.Column("question_type", sa.String(20), nullable=True),
            sa.Column("count", sa.Integer(), nullable=False),
            sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
            *_timestamps(updated=False),
        )
    if not _has_table(ATTEMPT_REQUIREMENTS):
        op.create_table(
            ATTEMPT_REQUIREMENTS,
            *_org(),
            sa.Column(
                "attempt_id",
                sa.String(36),
                sa.ForeignKey(f"{ATTEMPTS}.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "requirement_id",
                sa.String(36),
                sa.ForeignKey("training_requirements.id", ondelete="CASCADE"),
                nullable=False,
                index=True,
            ),
            sa.Column("passing_score", sa.Float(), nullable=True),
            sa.UniqueConstraint(
                "attempt_id", "requirement_id", name="uq_knowledge_attempt_requirement"
            ),
        )
    if not _has_table(UNLOCKS):
        op.create_table(
            UNLOCKS,
            *_org(),
            sa.Column(
                "test_id",
                sa.String(36),
                sa.ForeignKey(f"{TESTS}.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "user_id",
                sa.String(36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "unlocked_by",
                sa.String(36),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("note", sa.String(500), nullable=True),
            sa.Column(
                "used_by_attempt_id",
                sa.String(36),
                sa.ForeignKey(f"{ATTEMPTS}.id", ondelete="SET NULL"),
                nullable=True,
            ),
            *_timestamps(updated=False),
            sa.Index("idx_knowledge_unlock_test_user", "test_id", "user_id"),
        )
    if not _has_table(EVIDENCE):
        op.create_table(
            EVIDENCE,
            *_org(),
            sa.Column(
                "attempt_id",
                sa.String(36),
                sa.ForeignKey(f"{ATTEMPTS}.id", ondelete="CASCADE"),
                nullable=False,
                index=True,
            ),
            sa.Column("question_id", sa.String(36), nullable=False),
            sa.Column(
                "user_id",
                sa.String(36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("file_path", sa.String(500), nullable=False),
            sa.Column("file_name", sa.String(255), nullable=False),
            sa.Column("content_type", sa.String(100), nullable=False),
            sa.Column("file_size", sa.Integer(), nullable=False),
            *_timestamps(updated=False),
        )
    if not _has_table(RESERVATIONS):
        op.create_table(
            RESERVATIONS,
            *_org(),
            sa.Column(
                "attempt_id",
                sa.String(36),
                sa.ForeignKey(f"{ATTEMPTS}.id", ondelete="CASCADE"),
                nullable=False,
                index=True,
            ),
            sa.Column("file_size", sa.Integer(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )


def _upgrade_tests() -> None:
    present = _columns(TESTS)
    additions = [
        sa.Column(
            "scoring_mode",
            sa.String(20),
            nullable=False,
            server_default="all_or_nothing",
        ),
        sa.Column(
            "retake_fresh_draw", sa.Boolean(), nullable=False, server_default="1"
        ),
        sa.Column("retake_cooldown_hours", sa.Integer(), nullable=True),
        sa.Column(
            "retake_requires_unlock", sa.Boolean(), nullable=False, server_default="0"
        ),
    ]
    for column in additions:
        if column.name not in present:
            op.add_column(TESTS, column)


def _upgrade_questions() -> None:
    present = _columns(QUESTIONS)
    if "test_id" in present:
        op.alter_column(
            QUESTIONS, "test_id", existing_type=sa.String(36), nullable=True
        )
    fk_columns = {
        "bank_id": (BANKS, "CASCADE"),
        "category_id": (CATEGORIES, "SET NULL"),
        "scenario_id": (SCENARIOS, "SET NULL"),
    }
    for name, (target, ondelete) in fk_columns.items():
        if name not in present:
            op.add_column(QUESTIONS, sa.Column(name, sa.String(36), nullable=True))
            op.create_foreign_key(
                None,
                QUESTIONS,
                target,
                [name],
                ["id"],
                ondelete=ondelete,
            )
        index = f"ix_{QUESTIONS}_{name}"
        if index not in _indexes(QUESTIONS):
            op.create_index(index, QUESTIONS, [name])
    plain = [
        sa.Column(
            "scenario_position", sa.Integer(), nullable=False, server_default="0"
        ),
        sa.Column("config", sa.JSON(), nullable=True),
        sa.Column("image_url", sa.String(2000), nullable=True),
        sa.Column("scoring_mode", sa.String(20), nullable=True),
        sa.Column(
            "locked_progression", sa.Boolean(), nullable=False, server_default="0"
        ),
    ]
    for column in plain:
        if column.name not in present:
            op.add_column(QUESTIONS, column)
    if QUESTION_OWNER_CHECK not in _checks(QUESTIONS):
        op.create_check_constraint(
            "one_owner", QUESTIONS, "(test_id IS NULL) <> (bank_id IS NULL)"
        )


def _upgrade_attempts() -> None:
    present = _columns(ATTEMPTS)
    if "attempt_number" not in present:
        op.add_column(
            ATTEMPTS,
            sa.Column(
                "attempt_number", sa.Integer(), nullable=False, server_default="1"
            ),
        )
        _number_attempts()
    if "question_results" not in present:
        op.add_column(ATTEMPTS, sa.Column("question_results", sa.JSON(), nullable=True))
    if "reviewed_by" not in present:
        op.add_column(ATTEMPTS, sa.Column("reviewed_by", sa.String(36), nullable=True))
        op.create_foreign_key(
            None,
            ATTEMPTS,
            "users",
            ["reviewed_by"],
            ["id"],
            ondelete="SET NULL",
        )
    if "reviewed_at" not in present:
        op.add_column(
            ATTEMPTS,
            sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        )
    if "idx_knowledge_attempt_org_status" not in _indexes(ATTEMPTS):
        op.create_index(
            "idx_knowledge_attempt_org_status",
            ATTEMPTS,
            ["organization_id", "status"],
        )


def _number_attempts() -> None:
    bind = op.get_bind()
    rows = bind.execute(
        sa.text(
            f"SELECT id, test_id, user_id FROM {ATTEMPTS} "
            "ORDER BY test_id, user_id, started_at, id"
        )
    ).all()
    seen: dict[tuple[str, str], int] = {}
    for attempt_id, test_id, user_id in rows:
        number = seen.get((test_id, user_id), 0) + 1
        seen[(test_id, user_id)] = number
        if number > 1:
            bind.execute(
                sa.text(f"UPDATE {ATTEMPTS} SET attempt_number = :n WHERE id = :id"),
                {"n": number, "id": attempt_id},
            )


def _move_requirement_links() -> None:
    """Copy each single ``requirement_id`` into its link table, then drop it."""
    bind = op.get_bind()
    if "requirement_id" in _columns(TESTS):
        bind.execute(
            sa.text(
                f"INSERT INTO {REQUIREMENT_LINKS} "
                "(id, organization_id, test_id, requirement_id) "
                "SELECT UUID(), t.organization_id, t.id, t.requirement_id "
                f"FROM {TESTS} t WHERE t.requirement_id IS NOT NULL "
                "AND NOT EXISTS (SELECT 1 FROM "
                f"{REQUIREMENT_LINKS} l WHERE l.test_id = t.id "
                "AND l.requirement_id = t.requirement_id)"
            )
        )
        _drop_fks_on(TESTS, "requirement_id")
        op.drop_column(TESTS, "requirement_id")
    if "requirement_id" in _columns(ATTEMPTS):
        bind.execute(
            sa.text(
                f"INSERT INTO {ATTEMPT_REQUIREMENTS} "
                "(id, organization_id, attempt_id, requirement_id, passing_score) "
                "SELECT UUID(), a.organization_id, a.id, a.requirement_id, "
                "a.passing_score "
                f"FROM {ATTEMPTS} a WHERE a.requirement_id IS NOT NULL "
                "AND NOT EXISTS (SELECT 1 FROM "
                f"{ATTEMPT_REQUIREMENTS} l WHERE l.attempt_id = a.id "
                "AND l.requirement_id = a.requirement_id)"
            )
        )
        _drop_fks_on(ATTEMPTS, "requirement_id")
        op.drop_column(ATTEMPTS, "requirement_id")


def upgrade() -> None:
    # Created by 7c2e9a41b6d3; a database without them is one whose
    # create_all will build every table here from the models.
    if not (_has_table(TESTS) and _has_table(QUESTIONS) and _has_table(ATTEMPTS)):
        return
    _create_tables()
    _upgrade_tests()
    _upgrade_questions()
    _upgrade_attempts()
    _move_requirement_links()


def _restore_requirement_columns() -> None:
    bind = op.get_bind()
    if "requirement_id" not in _columns(TESTS):
        op.add_column(TESTS, sa.Column("requirement_id", sa.String(36), nullable=True))
        op.create_foreign_key(
            None,
            TESTS,
            "training_requirements",
            ["requirement_id"],
            ["id"],
            ondelete="SET NULL",
        )
        if _has_table(REQUIREMENT_LINKS):
            bind.execute(
                sa.text(
                    f"UPDATE {TESTS} t SET requirement_id = (SELECT "
                    f"l.requirement_id FROM {REQUIREMENT_LINKS} l "
                    "WHERE l.test_id = t.id "
                    "ORDER BY l.sort_order, l.requirement_id LIMIT 1)"
                )
            )
    if "requirement_id" not in _columns(ATTEMPTS):
        op.add_column(
            ATTEMPTS, sa.Column("requirement_id", sa.String(36), nullable=True)
        )
        op.create_foreign_key(
            None,
            ATTEMPTS,
            "training_requirements",
            ["requirement_id"],
            ["id"],
            ondelete="SET NULL",
        )
        if _has_table(ATTEMPT_REQUIREMENTS):
            bind.execute(
                sa.text(
                    f"UPDATE {ATTEMPTS} a SET requirement_id = (SELECT "
                    f"MIN(l.requirement_id) FROM {ATTEMPT_REQUIREMENTS} l "
                    "WHERE l.attempt_id = a.id)"
                )
            )


def downgrade() -> None:
    if not (_has_table(TESTS) and _has_table(QUESTIONS) and _has_table(ATTEMPTS)):
        return
    _restore_requirement_columns()

    present = _columns(ATTEMPTS)
    if "idx_knowledge_attempt_org_status" in _indexes(ATTEMPTS):
        op.drop_index("idx_knowledge_attempt_org_status", table_name=ATTEMPTS)
    if "reviewed_by" in present:
        _drop_fks_on(ATTEMPTS, "reviewed_by")
    for name in ("reviewed_at", "reviewed_by", "question_results", "attempt_number"):
        if name in present:
            op.drop_column(ATTEMPTS, name)

    present = _columns(QUESTIONS)
    if QUESTION_OWNER_CHECK in _checks(QUESTIONS):
        op.drop_constraint(op.f(QUESTION_OWNER_CHECK), QUESTIONS, type_="check")
    if "bank_id" in present:
        op.execute(f"DELETE FROM {QUESTIONS} WHERE test_id IS NULL")
    for name in ("bank_id", "category_id", "scenario_id"):
        if name in present:
            _drop_fks_on(QUESTIONS, name)
            index = f"ix_{QUESTIONS}_{name}"
            if index in _indexes(QUESTIONS):
                op.drop_index(index, table_name=QUESTIONS)
            op.drop_column(QUESTIONS, name)
    for name in (
        "scenario_position",
        "config",
        "image_url",
        "scoring_mode",
        "locked_progression",
    ):
        if name in present:
            op.drop_column(QUESTIONS, name)
    if "test_id" in present:
        op.alter_column(
            QUESTIONS, "test_id", existing_type=sa.String(36), nullable=False
        )

    present = _columns(TESTS)
    for name in (
        "scoring_mode",
        "retake_fresh_draw",
        "retake_cooldown_hours",
        "retake_requires_unlock",
    ):
        if name in present:
            op.drop_column(TESTS, name)

    for table in (
        RESERVATIONS,
        EVIDENCE,
        UNLOCKS,
        ATTEMPT_REQUIREMENTS,
        DRAW_RULES,
        REQUIREMENT_LINKS,
        BANK_LINKS,
        SCENARIOS,
        BANKS,
        CATEGORIES,
    ):
        op.execute(f"DROP TABLE IF EXISTS {table}")
