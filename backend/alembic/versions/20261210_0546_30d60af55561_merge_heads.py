"""merge heads

Revision ID: 30d60af55561
Revises: 45cdfe858df7, 585c20727398
Create Date: 2026-12-10 05:46:14.305535

"""

from typing import Sequence, Union

# revision identifiers, used by Alembic.
revision: str = "30d60af55561"
down_revision: Union[str, None] = ("45cdfe858df7", "585c20727398")
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
