"""Give the real end date in the series ending email, on unedited rows

The **Recurring Series Ending Soon** reminder goes out once for any series
ending within 180 days, but its default always said the series ends "in
approximately 6 months". It now says "ends on" and the date.

A department's templates are rows in ``email_templates``, created the first
time an administrator opens the Email Templates screen, so a changed default
does not reach a department that already has them.

**What this rewrites: only rows nobody edited.** A row of this type is updated
when its subject and both bodies are exactly the previous default. A row a
department edited is left alone in every column. The subject is matched, and
does not change.

**Frozen copies.** Both the previous and the new default are written out in
full: a migration has to match and write what it did the day it ran, and the
service's defaults are free to change in a later release.

``tests/test_series_end_wording_migration.py`` runs this against an unedited
row, an edited row and another type's row (pitfall #35).

Idempotent: a second run finds no row still holding the previous default.

**Downgrade** puts the previous default back on every row that holds the new
one exactly. A row edited after the upgrade is left alone.

Revision ID: c7d25e8f1a36
Revises: 87d438b7c5da
Create Date: 2026-12-27 19:20:00.000000
"""

from typing import Dict, Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c7d25e8f1a36"
down_revision: Union[str, None] = "87d438b7c5da"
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
        # Locked, so an edit saved while this runs waits and is kept: in a rolling
        # deploy the old release still takes edits.
        .with_for_update()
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


# The default as it shipped before this revision.
PREVIOUS: Dict[str, Dict[str, str]] = {
    "series_end_reminder": {
        "subject": "Recurring Series Ending Soon: {{event_title}} — Ends {{series_end_date}}",
        "html_body": '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{series_end_date}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Recurring Series Ending Soon</h1>\n        <p>{{series_end_date}}</p>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{recipient_name}}, this is a reminder that the following recurring event series is scheduled to end in approximately <strong>6 months</strong>.</p>\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" width="50%"><p class="fact-label">Series ends</p><p class="fact-value">{{series_end_date}}</p></td><td class="fact" width="50%"><p class="fact-label">Remaining occurrences</p><p class="fact-value">{{remaining_occurrences}}</p></td></tr>\n            <tr><td class="fact" colspan="2"><p class="fact-label">Event</p><p class="fact-value">{{event_title}}</p></td></tr>\n            <tr><td class="fact" colspan="2"><p class="fact-label">Pattern</p><p class="fact-value">{{recurrence_pattern}}</p></td></tr>\n        </table>\n        <p>If you would like to extend or modify this series, please update the event before the series end date.</p>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{event_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">View Event</a></td></tr></table>\n        <p class="action-link">Or open this link: {{event_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "Recurring Series Ending Soon\n\nHello {{recipient_name}},\n\nThis is a reminder that the following recurring event series is scheduled to end in approximately 6 months:\n\nEvent: {{event_title}}\nPattern: {{recurrence_pattern}}\nSeries Ends: {{series_end_date}}\nRemaining Occurrences: {{remaining_occurrences}}\n\nIf you would like to extend or modify this series, please update the event before the series end date.\n\nView event: {{event_url}}\n\n{{footer_text}}",
    }
}

# The default this release ships.
CURRENT: Dict[str, Dict[str, str]] = {
    "series_end_reminder": {
        "subject": "Recurring Series Ending Soon: {{event_title}} — Ends {{series_end_date}}",
        "html_body": '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{series_end_date}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Recurring Series Ending Soon</h1>\n        <p>{{series_end_date}}</p>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{recipient_name}}, this is a reminder that the following recurring event series ends on {{series_end_date}}.</p>\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" width="50%"><p class="fact-label">Series ends</p><p class="fact-value">{{series_end_date}}</p></td><td class="fact" width="50%"><p class="fact-label">Remaining occurrences</p><p class="fact-value">{{remaining_occurrences}}</p></td></tr>\n            <tr><td class="fact" colspan="2"><p class="fact-label">Event</p><p class="fact-value">{{event_title}}</p></td></tr>\n            <tr><td class="fact" colspan="2"><p class="fact-label">Pattern</p><p class="fact-value">{{recurrence_pattern}}</p></td></tr>\n        </table>\n        <p>If you would like to extend or modify this series, please update the event before the series end date.</p>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{event_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">View Event</a></td></tr></table>\n        <p class="action-link">Or open this link: {{event_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "Recurring Series Ending Soon\n\nHello {{recipient_name}},\n\nThis is a reminder that the following recurring event series ends on {{series_end_date}}:\n\nEvent: {{event_title}}\nPattern: {{recurrence_pattern}}\nSeries Ends: {{series_end_date}}\nRemaining Occurrences: {{remaining_occurrences}}\n\nIf you would like to extend or modify this series, please update the event before the series end date.\n\nView event: {{event_url}}\n\n{{footer_text}}",
    }
}
