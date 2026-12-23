"""Let one dues schedule bill each member once per period

Owner decision 2026-12-23: a quarterly or monthly schedule is billed again
each period, once per member per period. ``uq_member_dues_schedule_user``
(2d48f7a99f89) allowed one record per member and schedule for good, so it is
replaced by a key that includes the new ``member_dues.billing_period``.

**Rows already stored (pitfall #35).** Each gets the period its own due date
falls in, on its department's calendar and at its schedule's frequency. The
key being replaced already held one row per member and schedule, so no two rows
can share a period and nothing is merged or deleted.

**Downgrade.** The old key cannot hold a member billed for two periods of one
schedule. If any is stored the downgrade stops and says how many: which of a
member's bills to drop is not a migration's decision.

Guarded on existence (pitfall #26) and safe to run twice.

Revision ID: 5b7e19c4d2a8
Revises: 1c4857b759ad
Create Date: 2026-12-23 15:00:00.000000

"""

from datetime import date, datetime, timezone
from typing import Sequence, Union
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import sqlalchemy as sa
from alembic import op

revision: str = "5b7e19c4d2a8"
down_revision: Union[str, None] = "1c4857b759ad"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "member_dues"
COLUMN = "billing_period"
OLD_KEY = "uq_member_dues_schedule_user"
NEW_KEY = "uq_member_dues_schedule_user_period"


def _has_table() -> bool:
    return sa.inspect(op.get_bind()).has_table(TABLE)


def _has_column() -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(TABLE)
    return COLUMN in {c["name"] for c in columns}


def _has_unique(name: str) -> bool:
    inspector = sa.inspect(op.get_bind())
    names = {c["name"] for c in inspector.get_unique_constraints(TABLE)}
    names |= {i["name"] for i in inspector.get_indexes(TABLE) if i.get("unique")}
    return name in names


def _period(day: date, frequency: str) -> str:
    """Frozen copy of ``dues_periods.period_key`` as it stood on this day."""
    if frequency == "monthly":
        return f"{day.year:04d}-{day.month:02d}"
    if frequency == "quarterly":
        return f"{day.year:04d}-Q{(day.month - 1) // 3 + 1}"
    if frequency == "semi_annual":
        return f"{day.year:04d}-H{1 if day.month <= 6 else 2}"
    return f"{day.year:04d}"


def _zone(name: Union[str, None]) -> ZoneInfo:
    try:
        return ZoneInfo(name or "America/New_York")
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("America/New_York")


def _backfill() -> None:
    bind = op.get_bind()
    rows = bind.execute(
        sa.text(
            "SELECT d.id, d.due_date, s.frequency, o.timezone "
            "FROM member_dues d "
            "JOIN dues_schedules s ON s.id = d.dues_schedule_id "
            "JOIN organizations o ON o.id = d.organization_id "
            "WHERE d.billing_period IS NULL"
        ).columns(due_date=sa.DateTime())
    ).all()
    for row in rows:
        due: datetime = row.due_date
        local = due.replace(tzinfo=timezone.utc).astimezone(_zone(row.timezone))
        bind.execute(
            sa.text("UPDATE member_dues SET billing_period = :p WHERE id = :id"),
            {"p": _period(local.date(), row.frequency), "id": row.id},
        )


def upgrade() -> None:
    if not _has_table():
        return
    if not _has_column():
        op.add_column(TABLE, sa.Column(COLUMN, sa.String(10), nullable=True))
    _backfill()
    op.alter_column(TABLE, COLUMN, existing_type=sa.String(10), nullable=False)
    if not _has_unique(NEW_KEY):
        op.create_unique_constraint(
            NEW_KEY, TABLE, ["dues_schedule_id", "user_id", COLUMN]
        )
    if _has_unique(OLD_KEY):
        op.drop_constraint(OLD_KEY, TABLE, type_="unique")


def downgrade() -> None:
    if not _has_table():
        return
    if not _has_unique(OLD_KEY):
        repeated = (
            op.get_bind()
            .execute(
                sa.text(
                    "SELECT COUNT(*) FROM (SELECT 1 AS n FROM member_dues "
                    "GROUP BY dues_schedule_id, user_id HAVING COUNT(*) > 1) r"
                )
            )
            .scalar()
        )
        if repeated:
            raise RuntimeError(
                f"{repeated} member(s) hold dues for more than one period of a "
                "schedule, which the previous version cannot store. Settle "
                "those records before downgrading."
            )
        op.create_unique_constraint(OLD_KEY, TABLE, ["dues_schedule_id", "user_id"])
    if _has_unique(NEW_KEY):
        op.drop_constraint(NEW_KEY, TABLE, type_="unique")
    if _has_column():
        op.drop_column(TABLE, COLUMN)
