"""Columns for truck stock, admin hours and decline reminders

Revision ID: c4e8b1f7a620
Revises: f3a8d15c7e42
Create Date: 2026-12-23 01:00:00.000000

Owner decisions of December 2026 that need somewhere to be stored:

- ``check_item_truck_stock.lots_recorded`` (EC2-38): the checklist's own lot
  and date stop standing in for a truck's once a lot has been recorded there.
  Set for every truck position that has a lot aboard now.
- ``check_item_deployed_lots.inventory_item_id`` (EC2-39): the catalog item the
  units are, so a recall finds them after their position is linked elsewhere.
  Filled from the shelf lot they were drawn from, or else from the position's
  link today.
- ``equipment_check_templates.published_items`` (EC2-41): each line as last
  published, which the supply views read while the checklist is being edited.
  Filled for every checklist in use. One already in draft stays off those
  views, as it is today, until it is published.
- ``admin_hours_entries.system_note`` and ``times_changed_by_member`` (AH2-2).
  Notes already written into a description stay there: nothing marks where a
  member's words end and the note begins.
- ``attendance_waiver_decline_reminders.deadline_at`` (MM7-10), which joins the
  unique key so a moved session is reminded about again. Reminders already
  sent are given the session's deadline as it is now, so the upgrade itself
  sends nobody a second one.

The upgrade deletes nothing. Each step runs only where it is missing, and each
fill touches only rows without a value, so a run that stopped part way can be
repeated.

The downgrade drops the columns. The old reminder key allows one row per member
and session, so where a session moved and was reminded about twice it keeps the
row for the latest deadline.
"""

import json
from datetime import timedelta
from typing import Any, Dict, Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c4e8b1f7a620"
down_revision: Union[str, None] = "f3a8d15c7e42"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TEMPLATES = "equipment_check_templates"
COMPARTMENTS = "check_template_compartments"
ITEMS = "check_template_items"
TRUCK_STOCK = "check_item_truck_stock"
LOTS = "check_item_deployed_lots"
SHELF_LOTS = "inventory_lots"
CATALOG = "inventory_items"
HOURS = "admin_hours_entries"
REMINDERS = "attendance_waiver_decline_reminders"
EVENTS = "events"
ORGANIZATIONS = "organizations"

LOT_ITEM_INDEX = "ix_check_item_deployed_lots_inventory_item_id"
LOT_ITEM_KEY = "fk_check_item_deployed_lots_inventory_item"
OLD_REMINDER_KEY = "uq_attendance_waiver_decline_reminders_session_member"
NEW_REMINDER_KEY = "uq_attendance_waiver_decline_reminders_member_deadline"

# The code's own lists on the day this was written. Copied, not imported, so
# this step goes on doing what it did then.
_PUBLISHED_FIELDS = (
    "name",
    "check_type",
    "inventory_item_id",
    "required_quantity",
    "expected_quantity",
    "critical_minimum_quantity",
    "has_expiration",
)
_POLICY_AT = {
    "training_session": ("training", "session_waiver_policy"),
    "business_meeting": ("meetings", "waiver_policy"),
}
_AFTER_END = {
    "24h_after_end": timedelta(hours=24),
    "7d_after_end": timedelta(days=7),
}


def _has_table(name: str) -> bool:
    return sa.inspect(op.get_bind()).has_table(name)


def _has_column(table: str, column: str) -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(table)
    return any(c["name"] == column for c in columns)


def _unique_keys(table: str) -> set[str]:
    keys = sa.inspect(op.get_bind()).get_unique_constraints(table)
    return {str(k["name"]) for k in keys}


def _add_column(table: str, column: sa.Column) -> None:
    if not _has_column(table, column.name):
        op.add_column(table, column)


def _add_lots_recorded() -> None:
    if not _has_table(TRUCK_STOCK):
        return
    _add_column(
        TRUCK_STOCK,
        sa.Column("lots_recorded", sa.Boolean(), nullable=False, server_default="0"),
    )
    if _has_table(LOTS):
        op.execute(
            sa.text(
                f"UPDATE {TRUCK_STOCK} s SET s.lots_recorded = 1 WHERE EXISTS "
                f"(SELECT 1 FROM {LOTS} l WHERE l.truck_stock_id = s.id)"
            )
        )


def _add_lot_catalog_item() -> None:
    if not all(_has_table(t) for t in (LOTS, ITEMS, CATALOG, SHELF_LOTS)):
        return
    if not _has_column(LOTS, "inventory_item_id"):
        op.add_column(LOTS, sa.Column("inventory_item_id", sa.String(36)))
        op.create_index(LOT_ITEM_INDEX, LOTS, ["inventory_item_id"])
        op.create_foreign_key(
            LOT_ITEM_KEY,
            LOTS,
            CATALOG,
            ["inventory_item_id"],
            ["id"],
            ondelete="SET NULL",
        )
    op.execute(
        sa.text(
            f"UPDATE {LOTS} l JOIN {ITEMS} i ON i.id = l.template_item_id "
            f"LEFT JOIN {SHELF_LOTS} s ON s.id = l.inventory_lot_id "
            "SET l.inventory_item_id = "
            "COALESCE(s.inventory_item_id, i.inventory_item_id) "
            "WHERE l.inventory_item_id IS NULL"
        )
    )


def _add_published_items() -> None:
    if not all(_has_table(t) for t in (TEMPLATES, COMPARTMENTS, ITEMS)):
        return
    _add_column(TEMPLATES, sa.Column("published_items", sa.JSON(), nullable=True))
    bind = op.get_bind()
    in_use = bind.execute(
        sa.text(
            f"SELECT id FROM {TEMPLATES} "
            "WHERE is_active = 1 AND published_items IS NULL"
        )
    ).scalars()
    columns = ", ".join(f"i.{field}" for field in _PUBLISHED_FIELDS)
    for template_id in in_use.all():
        lines: Dict[str, Dict[str, Any]] = {}
        for row in bind.execute(
            sa.text(
                f"SELECT i.id, {columns} FROM {ITEMS} i "
                f"JOIN {COMPARTMENTS} c ON c.id = i.compartment_id "
                "WHERE c.template_id = :template_id"
            ),
            {"template_id": template_id},
        ).mappings():
            line = {field: row[field] for field in _PUBLISHED_FIELDS}
            line["has_expiration"] = bool(line["has_expiration"])
            lines[str(row["id"])] = line
        bind.execute(
            sa.text(f"UPDATE {TEMPLATES} SET published_items = :lines WHERE id = :id"),
            {"lines": json.dumps(lines), "id": template_id},
        )


def _add_hours_marks() -> None:
    if not _has_table(HOURS):
        return
    _add_column(HOURS, sa.Column("system_note", sa.Text(), nullable=True))
    _add_column(
        HOURS,
        sa.Column(
            "times_changed_by_member",
            sa.Boolean(),
            nullable=False,
            server_default="0",
        ),
    )


def _deadline_preset(settings: Any, workflow: str) -> str:
    """The deadline the department chose; anything unreadable is the default."""
    if isinstance(settings, (str, bytes)):
        settings = json.loads(settings)
    for key in _POLICY_AT.get(workflow, ()):
        settings = settings.get(key) if isinstance(settings, dict) else None
    preset = settings.get("deadline") if isinstance(settings, dict) else None
    return str(preset or "")


def _add_reminder_deadline() -> None:
    if not all(_has_table(t) for t in (REMINDERS, EVENTS, ORGANIZATIONS)):
        return
    _add_column(
        REMINDERS, sa.Column("deadline_at", sa.DateTime(timezone=True), nullable=True)
    )
    bind = op.get_bind()
    unset = bind.execute(
        sa.text(
            "SELECT r.id, r.workflow, e.start_datetime, e.end_datetime, o.settings "
            f"FROM {REMINDERS} r JOIN {EVENTS} e ON e.id = r.event_id "
            f"JOIN {ORGANIZATIONS} o ON o.id = r.organization_id "
            "WHERE r.deadline_at IS NULL"
        )
    ).all()
    for row in unset:
        offset = _AFTER_END.get(_deadline_preset(row.settings, row.workflow))
        deadline = row.end_datetime + offset if offset else row.start_datetime
        bind.execute(
            sa.text(f"UPDATE {REMINDERS} SET deadline_at = :at WHERE id = :id"),
            {"at": deadline, "id": row.id},
        )
    op.alter_column(
        REMINDERS,
        "deadline_at",
        existing_type=sa.DateTime(timezone=True),
        nullable=False,
    )
    # The new key first: the event foreign key leans on whichever is there.
    keys = _unique_keys(REMINDERS)
    if NEW_REMINDER_KEY not in keys:
        op.create_unique_constraint(
            NEW_REMINDER_KEY,
            REMINDERS,
            ["event_id", "user_id", "workflow", "deadline_at"],
        )
    if OLD_REMINDER_KEY in keys:
        op.drop_constraint(OLD_REMINDER_KEY, REMINDERS, type_="unique")


def upgrade() -> None:
    _add_lots_recorded()
    _add_lot_catalog_item()
    _add_published_items()
    _add_hours_marks()
    _add_reminder_deadline()


def _drop_column(table: str, column: str) -> None:
    if _has_table(table) and _has_column(table, column):
        op.drop_column(table, column)


def downgrade() -> None:
    if _has_table(REMINDERS) and _has_column(REMINDERS, "deadline_at"):
        op.execute(
            sa.text(
                f"DELETE older FROM {REMINDERS} older JOIN {REMINDERS} newer "
                "ON newer.event_id = older.event_id "
                "AND newer.user_id = older.user_id "
                "AND newer.workflow = older.workflow "
                "AND newer.deadline_at > older.deadline_at"
            )
        )
        keys = _unique_keys(REMINDERS)
        if OLD_REMINDER_KEY not in keys:
            op.create_unique_constraint(
                OLD_REMINDER_KEY, REMINDERS, ["event_id", "user_id", "workflow"]
            )
        if NEW_REMINDER_KEY in keys:
            op.drop_constraint(NEW_REMINDER_KEY, REMINDERS, type_="unique")
        op.drop_column(REMINDERS, "deadline_at")
    _drop_column(HOURS, "times_changed_by_member")
    _drop_column(HOURS, "system_note")
    _drop_column(TEMPLATES, "published_items")
    if _has_table(LOTS) and _has_column(LOTS, "inventory_item_id"):
        # Looked up rather than named: a database create_all built carries the
        # name MySQL gave the key.
        for key in sa.inspect(op.get_bind()).get_foreign_keys(LOTS):
            if key["constrained_columns"] == ["inventory_item_id"] and key["name"]:
                op.drop_constraint(key["name"], LOTS, type_="foreignkey")
        op.drop_index(LOT_ITEM_INDEX, table_name=LOTS)
        op.drop_column(LOTS, "inventory_item_id")
    _drop_column(TRUCK_STOCK, "lots_recorded")
