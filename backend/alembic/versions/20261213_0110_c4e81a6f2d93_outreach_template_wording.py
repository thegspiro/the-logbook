"""Carry unedited outreach email templates to their 2026-12-12 wording.

Revision ID: c4e81a6f2d93
Revises: a7d3e95c1f42
Create Date: 2026-12-13 01:00:00

Owner decisions, 2026-12-12. Two shipped defaults changed:

* **Event Request Status** ends on ``{{closing}}`` rather than a fixed "Thank
  you for your request." A completed request's email is the department's
  thank-you to the requester ("Thank you for having ..."), instead of a second
  email beside it; every other status keeps the old line.
* **Guest Headcount Reminder** becomes the outreach close-out reminder. It
  asks for whichever of the guest headcount and "How it went" is still
  missing (``{{still_missing}}``), so its subject and both bodies changed.

A department's templates are rows in ``email_templates``, created the first
time an administrator opens the Email Templates screen, so a changed default
does not reach a department that already has them.

**What this rewrites: only rows nobody edited.** A row of either type is
updated when its subject and both bodies are exactly the previous default. A
row a department edited is left alone, in every column. An edited close-out
reminder keeps its own wording and is still sent; ``{{still_missing}}`` is
simply absent from it until the department adds it.

**Frozen copies.** Both the previous and the new defaults are written out in
full: a migration has to match and write what it did the day it ran, and the
service's defaults are free to change in a later release.

**Existing rows** are the whole point (pitfall #35), and
``tests/test_outreach_template_wording_migration.py`` runs this against an
unedited row, an edited row and another type's row.

Idempotent: a second run finds no row still holding the previous default.

**Downgrade** puts the previous default back on every row that holds the new
one exactly. A row edited after the upgrade is left alone. It cannot tell a
row this upgrade rewrote from one an administrator reset to the new default
afterwards, so both go back; the previous release renders the previous
default correctly.
"""

from typing import Dict, Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c4e81a6f2d93"
down_revision: Union[str, None] = "a7d3e95c1f42"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TEMPLATES = "email_templates"
COLUMNS = ("subject", "html_body", "text_body")


def _has_table(bind) -> bool:
    return TEMPLATES in sa.inspect(bind).get_table_names()


def _templates() -> sa.Table:
    return sa.table(
        TEMPLATES,
        sa.column("id", sa.String),
        sa.column("template_type", sa.String),
        sa.column("subject", sa.Text),
        sa.column("html_body", sa.Text),
        sa.column("text_body", sa.Text),
    )


def _same(stored, default: str) -> bool:
    """Equal, whichever line ending the database handed the text back with."""
    return (stored or "").replace("\r\n", "\n") == default


def _swap(source: Dict[str, Dict[str, str]], target: Dict[str, Dict[str, str]]) -> int:
    """Move every row that holds ``source`` exactly onto ``target``."""
    bind = op.get_bind()
    # Not every installation has the table when this runs: CI migrates an
    # empty database, and a table create_all builds later is built with the
    # current defaults (pitfall #26).
    if not _has_table(bind):
        return 0
    table = _templates()
    changed = 0
    rows = bind.execute(
        sa.select(
            table.c.id,
            table.c.template_type,
            table.c.subject,
            table.c.html_body,
            table.c.text_body,
        ).where(table.c.template_type.in_(sorted(source)))
    ).fetchall()
    for row in rows:
        before = source.get(str(row.template_type))
        after = target.get(str(row.template_type))
        if before is None or after is None:
            continue
        if not all(_same(getattr(row, column), before[column]) for column in COLUMNS):
            continue
        bind.execute(
            sa.update(table)
            .where(table.c.id == row.id)
            .values({column: after[column] for column in COLUMNS})
        )
        changed += 1
    return changed


def upgrade() -> None:
    _swap(PREVIOUS, CURRENT)


def downgrade() -> None:
    _swap(CURRENT, PREVIOUS)


PREVIOUS: Dict[str, Dict[str, str]] = {
    "event_request_status": {
        "subject": "Event Request Update — {{status_label}}",
        "html_body": '<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Event Request Update</h1>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{contact_name}},</p>\n        <p>Your event request has been updated to: <strong>{{status_label}}</strong>.</p>\n        {{details_html}}\n        {{message_html}}\n        <p>Thank you for your request.</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "Event Request Update\n\nHello {{contact_name}},\n\nYour event request has been updated to: {{status_label}}.\n\n{{details_text}}\n{{message}}\n\nThank you for your request.\n\n{{footer_text}}",
    },
    "guest_headcount_reminder": {
        "subject": "How many people came to {{event_title}}?",
        "html_body": '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{event_title}} · {{event_date}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Record the Guest Headcount</h1>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{recipient_name}},</p>\n        <p>{{event_title}} has ended, and no guest headcount has been recorded\n        for it yet.</p>\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" width="50%"><p class="fact-label">Event</p><p class="fact-value">{{event_title}}</p></td><td class="fact" width="50%"><p class="fact-label">Date</p><p class="fact-value">{{event_date}}</p></td></tr>\n        </table>\n        <p>Enter how many people attended on the event page. The Outreach\n        Impact report counts the event\'s audience from that number, rather\n        than from the requester\'s estimate.</p>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{event_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">Record the Headcount</a></td></tr></table>\n        <p class="action-link">Or open this link: {{event_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "Record the Guest Headcount\n\nHello {{recipient_name}},\n\n{{event_title}} has ended, and no guest headcount has been recorded for it yet.\n\nEvent: {{event_title}}\nDate: {{event_date}}\n\nEnter how many people attended on the event page. The Outreach Impact\nreport counts the event's audience from that number, rather than from the\nrequester's estimate.\n\nRecord the headcount: {{event_url}}\n\n{{footer_text}}",
    },
}

CURRENT: Dict[str, Dict[str, str]] = {
    "event_request_status": {
        "subject": "Event Request Update — {{status_label}}",
        "html_body": '<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Event Request Update</h1>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{contact_name}},</p>\n        <p>Your event request has been updated to: <strong>{{status_label}}</strong>.</p>\n        {{details_html}}\n        {{message_html}}\n        <p>{{closing}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "Event Request Update\n\nHello {{contact_name}},\n\nYour event request has been updated to: {{status_label}}.\n\n{{details_text}}\n{{message}}\n\n{{closing}}\n\n{{footer_text}}",
    },
    "guest_headcount_reminder": {
        "subject": "Close out {{event_title}}",
        "html_body": '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{event_title}} · {{event_date}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Close Out the Outreach Event</h1>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{recipient_name}},</p>\n        <p>{{event_title}} has ended, and part of its record is still\n        missing.</p>\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" width="50%"><p class="fact-label">Event</p><p class="fact-value">{{event_title}}</p></td><td class="fact" width="50%"><p class="fact-label">Date</p><p class="fact-value">{{event_date}}</p></td></tr>\n            <tr><td class="fact" colspan="2"><p class="fact-label">Still to record</p><p class="fact-value">{{still_missing}}</p></td></tr>\n        </table>\n        <p>Record it on the event page. The Outreach Impact report counts the\n        event\'s audience from the guest headcount, and totals what was handed\n        out from the close-out.</p>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{event_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">Close Out the Event</a></td></tr></table>\n        <p class="action-link">Or open this link: {{event_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "Close Out the Outreach Event\n\nHello {{recipient_name}},\n\n{{event_title}} has ended, and part of its record is still missing.\n\nEvent: {{event_title}}\nDate: {{event_date}}\nStill to record: {{still_missing}}\n\nRecord it on the event page. The Outreach Impact report counts the event's\naudience from the guest headcount, and totals what was handed out from the\nclose-out.\n\nClose out the event: {{event_url}}\n\n{{footer_text}}",
    },
}
