"""Merge 2 migration heads on main

Written by scripts/rejoin_migration_heads.py. These heads each saw a single
head in their own branch's CI run, and all of them landed on ``main``:

- ``7d2f9a41c6e3`` ("Record each "Message crew" send for an apparatus night")
- ``a27f674ca8d2`` ("Carry the 2026-12-13 template review's wording onto unedited rows")

``alembic upgrade head`` fails until they are rejoined. Nothing is created
here. Each revision already ran its own DDL; Alembic runs each revision exactly
once no matter how many merge paths reach it.

The revision id is derived from the heads, so any other merge of exactly these
heads is this same file and cannot fork the chain again.

Revision ID: d2161cb618c1
Revises: 7d2f9a41c6e3, a27f674ca8d2
"""

from typing import Sequence, Union

# revision identifiers, used by Alembic.
revision: str = "d2161cb618c1"
# Keep the tuple on one line: the repository's lightweight migration-chain
# validators intentionally parse revision metadata one physical line at a time.
# fmt: off
down_revision: Union[str, Sequence[str], None] = ("7d2f9a41c6e3", "a27f674ca8d2")
# fmt: on
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """No-op: a merge revision only reconciles the revision graph."""


def downgrade() -> None:
    """No-op: splitting the graph back into separate heads needs no DDL."""
