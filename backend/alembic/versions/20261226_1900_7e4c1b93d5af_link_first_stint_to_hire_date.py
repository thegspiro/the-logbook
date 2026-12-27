"""A member's first service stint starts on their hire date

Owner decision 2026-12-26: the first stint and the hire date are one date. A
stint with a NULL ``start_date`` starts on the hire date, and until now the
Service History editor could save a first stint with a date of its own, so the
two could disagree.

For each member with stints on record, the earliest one becomes the stint that
starts on the hire date (``start_date`` NULL) and ``users.hire_date`` becomes
its start. The stint's date wins over the hire date because an officer entered
it, stint by stint, and credited service is counted from it: no member's length
of service changes. A stint that was linked to the hire date but is not the
earliest is given the date it had. A member whose linked stint has no hire date
behind it is left alone, since where that stint starts is not known.

The hire dates replaced here are not kept, so the downgrade changes nothing:
the rows it would meet read the same under the earlier release.

Revision ID: 7e4c1b93d5af
Revises: 6ed5ac5705eb
Create Date: 2026-12-26 19:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "7e4c1b93d5af"
down_revision: Union[str, None] = "6ed5ac5705eb"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

periods = sa.table(
    "member_service_periods",
    sa.column("id", sa.String),
    sa.column("user_id", sa.String),
    sa.column("start_date", sa.Date),
)
users = sa.table("users", sa.column("id", sa.String), sa.column("hire_date", sa.Date))


def upgrade() -> None:
    bind = op.get_bind()
    tables = set(sa.inspect(bind).get_table_names())
    if not {"member_service_periods", "users"} <= tables:
        return

    by_user: dict = {}
    for row in bind.execute(
        sa.select(
            periods.c.id, periods.c.user_id, periods.c.start_date, users.c.hire_date
        )
        .join_from(periods, users, users.c.id == periods.c.user_id)
        .order_by(periods.c.id)
    ):
        by_user.setdefault(row.user_id, []).append(row)

    for user_id, rows in by_user.items():
        hire_date = rows[0].hire_date
        if hire_date is None and any(r.start_date is None for r in rows):
            continue
        first = min(rows, key=lambda r: r.start_date or hire_date)
        first_start = first.start_date or hire_date
        for row in rows:
            wanted = None if row is first else (row.start_date or hire_date)
            if row.start_date != wanted:
                bind.execute(
                    periods.update()
                    .where(periods.c.id == row.id)
                    .values(start_date=wanted)
                )
        if first_start != hire_date:
            bind.execute(
                users.update()
                .where(users.c.id == user_id)
                .values(hire_date=first_start)
            )


def downgrade() -> None:
    """Nothing to reverse: see the module docstring."""
