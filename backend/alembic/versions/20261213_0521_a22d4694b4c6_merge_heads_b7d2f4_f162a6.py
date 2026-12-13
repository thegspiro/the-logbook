"""Merge 2 migration heads on main

Written by scripts/rejoin_migration_heads.py. These heads each saw a single
head in their own branch's CI run, and all of them landed on ``main``:

- ``b7d2f4a91c35`` ("Narrow the Community Outreach Manager's assignment grant to signup sheets")
- ``f162a6a51a9c`` ("Give unedited store email templates a plain-text body that says it all")

``alembic upgrade head`` fails until they are rejoined. Nothing is created
here. Each revision already ran its own DDL; Alembic runs each revision exactly
once no matter how many merge paths reach it.

The revision id is derived from the heads, so any other merge of exactly these
heads is this same file and cannot fork the chain again.

Revision ID: a22d4694b4c6
Revises: b7d2f4a91c35, f162a6a51a9c
"""

from typing import Sequence, Union

# revision identifiers, used by Alembic.
revision: str = "a22d4694b4c6"
# Keep the tuple on one line: the repository's lightweight migration-chain
# validators intentionally parse revision metadata one physical line at a time.
# fmt: off
down_revision: Union[str, Sequence[str], None] = ("b7d2f4a91c35", "f162a6a51a9c")
# fmt: on
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """No-op: a merge revision only reconciles the revision graph."""


def downgrade() -> None:
    """No-op: splitting the graph back into separate heads needs no DDL."""
