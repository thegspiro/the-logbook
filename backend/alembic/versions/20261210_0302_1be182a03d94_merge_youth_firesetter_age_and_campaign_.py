"""merge youth firesetter age and campaign slug heads

Two pull requests branched off ``bb4e71b335a0`` and merged within the same
hour without seeing each other, leaving the chain with two heads:

* The youth firesetter child-age encryption added ``585c20727398``.
* The donation public name added ``d80173a8e14e``, and the campaign pages
  chained ``45cdfe858df7`` onto it.

Alembic refuses ``upgrade head`` while more than one head exists, so this
stops migrations running at all, and the backend migrates itself on startup.

Nothing is created here — every column already came from one side or the
other, the two sides touch different tables, and Alembic runs each revision
exactly once regardless of how many merge paths reach it.

Revision ID: 1be182a03d94
Revises: 585c20727398, 45cdfe858df7
Create Date: 2026-12-10 03:02:00.000000

"""

from typing import Sequence, Union

# revision identifiers, used by Alembic.
revision: str = "1be182a03d94"
down_revision: Union[str, Sequence[str], None] = ("585c20727398", "45cdfe858df7")
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """No-op: a merge revision only reconciles the revision graph."""


def downgrade() -> None:
    """No-op: splitting the graph back into two heads needs no DDL."""
