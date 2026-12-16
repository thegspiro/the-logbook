"""Merge 2 migration heads on main

Written by scripts/rejoin_migration_heads.py. These heads each saw a single
head in their own branch's CI run, and all of them landed on ``main``:

- ``dc537c0b4489`` ("Store settings: keep the sales-tax rate to a thousandth of a percent")
- ``ff74d198ae14`` ("Medical clearance digest: a daily list for medical screening viewers")

``alembic upgrade head`` fails until they are rejoined. Nothing is created
here. Each revision already ran its own DDL; Alembic runs each revision exactly
once no matter how many merge paths reach it.

The revision id is derived from the heads, so any other merge of exactly these
heads is this same file and cannot fork the chain again.

Revision ID: 2a8162d2a25c
Revises: dc537c0b4489, ff74d198ae14
"""

from typing import Sequence, Union

# revision identifiers, used by Alembic.
revision: str = "2a8162d2a25c"
# Keep the tuple on one line: the repository's lightweight migration-chain
# validators intentionally parse revision metadata one physical line at a time.
# fmt: off
down_revision: Union[str, Sequence[str], None] = ("dc537c0b4489", "ff74d198ae14")
# fmt: on
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """No-op: a merge revision only reconciles the revision graph."""


def downgrade() -> None:
    """No-op: splitting the graph back into separate heads needs no DDL."""
