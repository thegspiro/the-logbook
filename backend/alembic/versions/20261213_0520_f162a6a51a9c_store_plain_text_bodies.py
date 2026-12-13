"""Give unedited store email templates a plain-text body that says it all.

Revision ID: f162a6a51a9c
Revises: d2161cb618c1
Create Date: 2026-12-13 05:20:00

The ten store notices' plain-text bodies were one sentence each. A payment
reminder's read "Order ORD-2026-0042 has a balance of $53.00." with no items,
no way to pay and no link, and a window notice gave neither its closing time
nor where to collect. A member whose mail client shows the text part, or whose
phone previews it, got only that. The defaults now lay out the same parts as
the HTML, through ``_text`` twins of the computed ``_html`` variables (see
``email_templates_storefront``).

A department's templates are rows in ``email_templates``, created the first
time an administrator opens the Email Templates screen, so a changed default
does not reach a department that already has them.

**What this rewrites: only text bodies nobody edited.** A row of one of the
ten types gets the new ``text_body`` when its stored one is exactly the
previous default. The subject and HTML body are not touched; neither changed.
A text body a department edited is left alone, and keeps sending what they
wrote.

**Frozen copies.** Both the previous and the new text are written out in
full: a migration has to match and write what it did the day it ran, and the
service's defaults are free to change in a later release.

**Existing rows** are the whole point (pitfall #35), and
``tests/test_store_plain_text_migration.py`` runs this against an unedited
row, an edited row and another type's row.

Idempotent: a second run finds no row still holding the previous text.

**Downgrade** puts the previous text back on every row that holds the new one
exactly. A row edited after the upgrade is left alone.
"""

from typing import Dict, Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f162a6a51a9c"
down_revision: Union[str, None] = "d2161cb618c1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TEMPLATES = "email_templates"


def _has_table(bind) -> bool:
    return TEMPLATES in sa.inspect(bind).get_table_names()


def _templates() -> sa.Table:
    return sa.table(
        TEMPLATES,
        sa.column("id", sa.String),
        sa.column("template_type", sa.String),
        sa.column("text_body", sa.Text),
    )


def _same(stored, default: str) -> bool:
    """Equal, whichever line ending the database handed the text back with."""
    return (stored or "").replace("\r\n", "\n") == default


def _swap(source: Dict[str, str], target: Dict[str, str]) -> int:
    """Move every row whose text body is ``source`` exactly onto ``target``."""
    bind = op.get_bind()
    # Not every installation has the table when this runs: CI migrates an
    # empty database, and a table create_all builds later is built with the
    # current defaults (pitfall #26).
    if not _has_table(bind):
        return 0
    table = _templates()
    changed = 0
    rows = bind.execute(
        sa.select(table.c.id, table.c.template_type, table.c.text_body).where(
            table.c.template_type.in_(sorted(source))
        )
    ).fetchall()
    for row in rows:
        before = source.get(str(row.template_type))
        after = target.get(str(row.template_type))
        if before is None or after is None or not _same(row.text_body, before):
            continue
        bind.execute(
            sa.update(table).where(table.c.id == row.id).values(text_body=after)
        )
        changed += 1
    return changed


def upgrade() -> None:
    _swap(PREVIOUS, CURRENT)


def downgrade() -> None:
    _swap(CURRENT, PREVIOUS)


# The plain-text defaults as they shipped before this revision.
PREVIOUS: Dict[str, str] = {
    "storefront_new_order_admin": "{{customer_name}} placed order {{order_number}} for {{order_total}}.\n\n{{footer_text}}",
    "storefront_order_cancelled": "Order {{order_number}} was cancelled.\n\n{{footer_text}}",
    "storefront_order_confirmation": "Hi {{first_name}},\n\nThanks for your order from the {{store_name}}.\nOrder {{order_number}} received. Total {{order_total}}.\n\n{{footer_text}}",
    "storefront_order_update": "Order {{order_number}}: {{update_message}}\n\n{{footer_text}}",
    "storefront_payment_received": "Payment received for order {{order_number}}.\n\n{{footer_text}}",
    "storefront_payment_reminder": "Order {{order_number}} has a balance of {{balance_due}}.\n\n{{footer_text}}",
    "storefront_vendor_order_placed": "The {{window_name}} order has been placed with the vendor.\n\n{{footer_text}}",
    "storefront_window_closed": "The {{window_name}} order window has closed.\n\n{{footer_text}}",
    "storefront_window_closing": "The {{window_name}} order window closes soon.\n\n{{footer_text}}",
    "storefront_window_open": "Store orders are open for {{window_name}}.\n\n{{footer_text}}",
}

# The plain-text defaults this release ships.
CURRENT: Dict[str, str] = {
    "storefront_new_order_admin": "{{customer_name}} placed order {{order_number}}.\n\n{{items_table_text}}\n\n{{member_notes_text}}\n\n{{footer_text}}",
    "storefront_order_cancelled": "Your order {{order_number}} has been cancelled.\n\n{{cancellation_reason_text}}\n\n{{refund_notice_text}}\n\n{{footer_text}}",
    "storefront_order_confirmation": "Hi {{first_name}},\n\nThanks for your order from the {{store_name}}. Your order number is\n{{order_number}}.\n\n{{items_table_text}}\n\n{{payment_block_text}}\n\n{{receipt_footer_text}}\n\n{{footer_text}}",
    "storefront_order_update": "Update on your order {{order_number}}{{status_label_suffix}}.\n\n{{update_message}}\n\n{{payment_block_text}}\n\n{{footer_text}}",
    "storefront_payment_received": "{{payment_summary_text}}\n\n{{balance_notice_text}}\n\n{{footer_text}}",
    "storefront_payment_reminder": "Your order {{order_number}} still has a balance of {{balance_due}}.\n\n{{items_table_text}}\n\n{{payment_block_text}}\n\n{{footer_text}}",
    "storefront_vendor_order_placed": "Your order has been placed with the vendor.\n\n{{window_name}} — {{store_name}}\n\n{{window_description_text}}\n\n{{window_extra_text}}\n\n{{pickup_instructions_text}}\n\n{{footer_text}}",
    "storefront_window_closed": "Ordering has closed and the department is placing the order.\n\n{{window_name}} — {{store_name}}\n\n{{window_description_text}}\n\n{{window_extra_text}}\n\n{{pickup_instructions_text}}\n\n{{footer_text}}",
    "storefront_window_closing": "Last call — the store order window closes soon.\n\n{{window_name}} — {{store_name}}\n\n{{window_description_text}}\n\n{{window_extra_text}}\n\n{{pickup_instructions_text}}\n\n{{footer_text}}",
    "storefront_window_open": "The department store is now taking orders.\n\n{{window_name}} — {{store_name}}\n\n{{window_description_text}}\n\n{{window_extra_text}}\n\n{{pickup_instructions_text}}\n\n{{footer_text}}",
}
