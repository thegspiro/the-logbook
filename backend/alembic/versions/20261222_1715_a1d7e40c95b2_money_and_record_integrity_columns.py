"""Money and record integrity: the columns eight owner decisions need.

Revision ID: a1d7e40c95b2
Revises: 58196fa56cd7
Create Date: 2026-12-22 17:15:00.000000

Eight recorded owner decisions (``docs/KNOWN_LIMITATIONS.md``), in one
revision because each is a few columns and none depends on another:

* **NOTIF2-12** ``training_records.escalation_in_app_sent_at`` and
  ``escalation_email_attempts`` -- the in-app half of an expired-certification
  escalation goes out once, and its email stops after three retries.
* **MSG2-24** ``scheduled_emails.status`` gains ``sending``, committed before
  the send so an interrupted one is never sent twice.
* **RPT2-62** ``saved_reports.retry_recipients``, ``retry_run_date``,
  ``retry_count`` and ``next_retry_at`` -- who a scheduled report did not
  reach, and when to try them again.
* **MM6-20** ``meeting_minutes.quorum_override_*`` -- the reason, author and
  time of a quorum result set by hand.
* **FIN2-7** ``approval_step_records.superseded_at`` and
  ``purchase_requests.reapproval_from_amount`` -- the approval a request had
  before a payment came to more than 10% over it.
* **INV2-13** ``inventory_stock_requests`` -- one row per client key, unique,
  so a resent delivery, pool issue, return or kit issue moves stock once.
* **EC2-24** ``equipment_check_template_revisions`` and
  ``shift_equipment_checks.template_revision`` -- the questions of each
  published checklist version, and the version a check answered.
* **W67b-1** ``store_order_items.product_stock_taken`` and
  ``variant_stock_taken`` -- the units checkout took off each count, which a
  cancellation puts back. Zero is right for the orders already placed: until
  this release an order took nothing off the count.

**Existing rows.** Every added column is nullable or has a server default of
zero, so no row is left holding an implicit value (CLAUDE.md pitfall #35). The
version of every checklist published today is copied into the new table: a
crew holding one open during the upgrade could otherwise not file it after the
next edit.

**Two foreign keys are dropped.** A check filed against an earlier version of
its checklist can answer a question an officer has since deleted, so
``shift_equipment_check_items.template_item_id`` and
``shift_equipment_check_seals.template_compartment_id`` keep the id without a
constraint. Their indexes stay.

**Why each step is guarded.** Most of these tables are built by
``create_all()`` only on CI's empty database (pitfall #26), which then builds
them from models that already declare all of this. Each step is also guarded on
its own result, so a re-run changes nothing.

**Downgrade** drops the columns and tables, sets a ``sending`` email to
``failed`` (whether it went out is not known, and ``pending`` would send it
again), and clears the ids of deleted questions before restoring the foreign
keys. An approval superseded by FIN2-7 counts again afterwards, because the
older schema cannot say that it was replaced.
"""

import json
import uuid
from datetime import date, datetime
from typing import Any, Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a1d7e40c95b2"
down_revision: Union[str, None] = "58196fa56cd7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TRAINING_RECORDS = "training_records"
SCHEDULED_EMAILS = "scheduled_emails"
SAVED_REPORTS = "saved_reports"
MEETING_MINUTES = "meeting_minutes"
APPROVAL_STEPS = "approval_step_records"
PURCHASE_REQUESTS = "purchase_requests"
STOCK_REQUESTS = "inventory_stock_requests"
CHECK_TEMPLATES = "equipment_check_templates"
CHECK_COMPARTMENTS = "check_template_compartments"
CHECK_ITEMS = "check_template_items"
CHECK_REVISIONS = "equipment_check_template_revisions"
CHECKS = "shift_equipment_checks"
CHECK_RESULTS = "shift_equipment_check_items"
CHECK_SEALS = "shift_equipment_check_seals"
STORE_ORDER_ITEMS = "store_order_items"
ORGANIZATIONS = "organizations"
USERS = "users"

OVERRIDE_BY_FK = "fk_meeting_minutes_quorum_override_by_users"
RESULT_ITEM_FK = "fk_shift_equipment_check_items_template_item_id_check_te_099c"
SEAL_COMPARTMENT_FK = "fk_shift_equipment_check_seals_template_compartment_id_c_b276"

_EMAIL_STATUSES = ("pending", "sent", "failed", "cancelled")
_WITH_SENDING = ("pending", "sending", "sent", "failed", "cancelled")


def _added_columns() -> dict[str, list[sa.Column]]:
    """Built on each call: a Column belongs to one ALTER and cannot be reused."""
    return {
        TRAINING_RECORDS: [
            sa.Column(
                "escalation_in_app_sent_at", sa.DateTime(timezone=True), nullable=True
            ),
            sa.Column(
                "escalation_email_attempts",
                sa.Integer(),
                nullable=False,
                server_default="0",
            ),
        ],
        SAVED_REPORTS: [
            sa.Column("retry_recipients", sa.Text(), nullable=True),
            sa.Column("retry_run_date", sa.Date(), nullable=True),
            sa.Column("retry_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("next_retry_at", sa.DateTime(timezone=True), nullable=True),
        ],
        MEETING_MINUTES: [
            sa.Column("quorum_override_reason", sa.String(500), nullable=True),
            sa.Column("quorum_override_by", sa.String(36), nullable=True),
            sa.Column("quorum_override_by_name", sa.String(200), nullable=True),
            sa.Column("quorum_override_at", sa.DateTime(timezone=True), nullable=True),
        ],
        APPROVAL_STEPS: [
            sa.Column("superseded_at", sa.DateTime(timezone=True), nullable=True),
        ],
        PURCHASE_REQUESTS: [
            sa.Column("reapproval_from_amount", sa.Numeric(12, 2), nullable=True),
        ],
        CHECKS: [
            sa.Column("template_revision", sa.Integer(), nullable=True),
        ],
        STORE_ORDER_ITEMS: [
            sa.Column(name, sa.Integer(), nullable=False, server_default="0")
            for name in ("product_stock_taken", "variant_stock_taken")
        ],
    }


def _unconstrained_ids() -> tuple[tuple[str, str, str, str], ...]:
    """(table, column, table it named, foreign key) for the two dropped keys."""
    return (
        (CHECK_RESULTS, "template_item_id", CHECK_ITEMS, RESULT_ITEM_FK),
        (
            CHECK_SEALS,
            "template_compartment_id",
            CHECK_COMPARTMENTS,
            SEAL_COMPARTMENT_FK,
        ),
    )


def _inspector() -> sa.Inspector:
    return sa.inspect(op.get_bind())


def _has_table(table: str) -> bool:
    return table in _inspector().get_table_names()


def _columns(table: str) -> dict[str, Any]:
    return {column["name"]: column for column in _inspector().get_columns(table)}


def _foreign_keys_on(table: str, column: str) -> list[str]:
    """Looked up, not assumed: MySQL names an unnamed key itself, so an older
    install's differs from the name the models give."""
    return [
        fk["name"]
        for fk in _inspector().get_foreign_keys(table)
        if fk["constrained_columns"] == [column] and fk["name"]
    ]


def _email_statuses() -> tuple[str, ...]:
    status_type = _columns(SCHEDULED_EMAILS)["status"]["type"]
    return tuple(getattr(status_type, "enums", ()) or ())


def _set_email_statuses(old: tuple[str, ...], new: tuple[str, ...]) -> None:
    op.alter_column(
        SCHEDULED_EMAILS,
        "status",
        existing_type=sa.Enum(*old, name="scheduledemailstatus"),
        type_=sa.Enum(*new, name="scheduledemailstatus"),
        existing_nullable=False,
        existing_server_default="pending",
    )


def _plain(value: Any) -> Any:
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    return value


def _rows(sql: str, **params: Any) -> list[dict[str, Any]]:
    result = op.get_bind().execute(sa.text(sql), params)
    return [{k: _plain(v) for k, v in row.items()} for row in result.mappings()]


# The columns the check form's response reads, frozen as they are today.
_COMPARTMENT_FIELDS = (
    "id, template_id, name, description, sort_order, image_url, is_header, "
    "container_type, is_sealed, is_inline, parent_compartment_id"
)
_ITEM_FIELDS = (
    "id, compartment_id, name, description, sort_order, check_type, is_required, "
    "required_quantity, expected_quantity, critical_minimum_quantity, count_unit, "
    "min_level, level_unit, serial_number, lot_number, image_url, equipment_id, "
    "inventory_item_id, has_expiration, expiration_date, expiration_warning_days"
)


def _published_content(template: dict[str, Any]) -> dict[str, Any]:
    positions = template["assigned_positions"]
    if isinstance(positions, (str, bytes)):
        template["assigned_positions"] = json.loads(positions)
    compartments = _rows(
        f"SELECT {_COMPARTMENT_FIELDS} FROM {CHECK_COMPARTMENTS} "
        "WHERE template_id = :id ORDER BY sort_order",
        id=template["id"],
    )
    for compartment in compartments:
        compartment["items"] = _rows(
            f"SELECT {_ITEM_FIELDS} FROM {CHECK_ITEMS} "
            "WHERE compartment_id = :id ORDER BY sort_order",
            id=compartment["id"],
        )
        for item in compartment["items"]:
            # A linked line takes its unit from the catalog when it is read.
            item["unit_of_measure"] = item["count_unit"]
    return {**template, "compartments": compartments}


def _keep_published_versions() -> None:
    if not (
        _has_table(CHECK_TEMPLATES)
        and _has_table(CHECK_COMPARTMENTS)
        and _has_table(CHECK_ITEMS)
    ):
        return
    templates = _rows(
        "SELECT t.id, t.organization_id, t.apparatus_id, t.apparatus_type, t.name, "
        "t.description, t.check_timing, t.template_type, t.assigned_positions, "
        "t.is_active, t.sort_order, t.content_revision "
        f"FROM {CHECK_TEMPLATES} t WHERE t.is_active = 1 AND NOT EXISTS ("
        f"SELECT 1 FROM {CHECK_REVISIONS} r WHERE r.template_id = t.id "
        "AND r.content_revision = t.content_revision)"
    )
    for template in templates:
        op.get_bind().execute(
            sa.text(
                f"INSERT INTO {CHECK_REVISIONS} "
                "(id, organization_id, template_id, content_revision, content) "
                "VALUES (:id, :org, :template, :revision, :content)"
            ),
            {
                "id": str(uuid.uuid4()),
                "org": template["organization_id"],
                "template": template["id"],
                "revision": template["content_revision"],
                "content": json.dumps(_published_content(template)),
            },
        )


def _upgrade_checklists() -> None:
    if _has_table(CHECK_TEMPLATES) and _has_table(ORGANIZATIONS):
        if not _has_table(CHECK_REVISIONS):
            op.create_table(
                CHECK_REVISIONS,
                sa.Column("id", sa.String(36), primary_key=True),
                sa.Column(
                    "organization_id",
                    sa.String(36),
                    sa.ForeignKey(f"{ORGANIZATIONS}.id", ondelete="CASCADE"),
                    nullable=False,
                ),
                sa.Column(
                    "template_id",
                    sa.String(36),
                    sa.ForeignKey(f"{CHECK_TEMPLATES}.id", ondelete="CASCADE"),
                    nullable=False,
                ),
                sa.Column("content_revision", sa.Integer(), nullable=False),
                sa.Column("content", sa.JSON(), nullable=False),
                sa.Column(
                    "created_at",
                    sa.DateTime(timezone=True),
                    server_default=sa.func.now(),
                ),
                sa.UniqueConstraint(
                    "template_id",
                    "content_revision",
                    name="uq_equipment_check_template_revision",
                ),
                sa.Index("idx_equip_check_revision_org", "organization_id"),
            )
        _keep_published_versions()
    for table, column, _, _ in _unconstrained_ids():
        if _has_table(table):
            for name in _foreign_keys_on(table, column):
                op.drop_constraint(name, table, type_="foreignkey")


def upgrade() -> None:
    for table, columns in _added_columns().items():
        if not _has_table(table):
            continue
        present = _columns(table)
        for column in columns:
            if column.name not in present:
                op.add_column(table, column)

    if _has_table(MEETING_MINUTES) and not _foreign_keys_on(
        MEETING_MINUTES, "quorum_override_by"
    ):
        op.create_foreign_key(
            OVERRIDE_BY_FK,
            MEETING_MINUTES,
            USERS,
            ["quorum_override_by"],
            ["id"],
            ondelete="SET NULL",
        )

    if _has_table(SCHEDULED_EMAILS) and "sending" not in _email_statuses():
        _set_email_statuses(_EMAIL_STATUSES, _WITH_SENDING)

    if _has_table(ORGANIZATIONS) and not _has_table(STOCK_REQUESTS):
        op.create_table(
            STOCK_REQUESTS,
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "organization_id",
                sa.String(36),
                sa.ForeignKey(f"{ORGANIZATIONS}.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("kind", sa.String(20), nullable=False),
            sa.Column("idempotency_key", sa.String(100), nullable=False),
            sa.Column("target_id", sa.String(36), nullable=True),
            sa.Column("result_ids", sa.JSON(), nullable=True),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.UniqueConstraint(
                "organization_id",
                "kind",
                "idempotency_key",
                name="uq_inventory_stock_request_key",
            ),
        )

    _upgrade_checklists()


def downgrade() -> None:
    for table, column, referred, name in _unconstrained_ids():
        if not _has_table(table) or _foreign_keys_on(table, column):
            continue
        op.get_bind().execute(
            sa.text(
                f"UPDATE {table} SET {column} = NULL WHERE {column} IS NOT NULL "
                f"AND {column} NOT IN (SELECT id FROM {referred})"
            )
        )
        op.create_foreign_key(
            name, table, referred, [column], ["id"], ondelete="SET NULL"
        )
    op.execute(f"DROP TABLE IF EXISTS {CHECK_REVISIONS}")
    op.execute(f"DROP TABLE IF EXISTS {STOCK_REQUESTS}")

    if _has_table(SCHEDULED_EMAILS) and "sending" in _email_statuses():
        op.get_bind().execute(
            sa.text(
                f"UPDATE {SCHEDULED_EMAILS} SET status = 'failed', error_message = "
                "'Interrupted while sending; it may have been delivered' "
                "WHERE status = 'sending'"
            )
        )
        _set_email_statuses(_WITH_SENDING, _EMAIL_STATUSES)

    if _has_table(MEETING_MINUTES):
        for name in _foreign_keys_on(MEETING_MINUTES, "quorum_override_by"):
            op.drop_constraint(name, MEETING_MINUTES, type_="foreignkey")
    for table, columns in _added_columns().items():
        if not _has_table(table):
            continue
        present = _columns(table)
        for column in columns:
            if column.name in present:
                op.drop_column(table, column.name)
