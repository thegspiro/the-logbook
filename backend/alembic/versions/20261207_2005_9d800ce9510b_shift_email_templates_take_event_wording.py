"""Give unedited shift email templates the wording variables.

Revision ID: 9d800ce9510b
Revises: face10790cf7
Create Date: 2026-12-07 20:05:47

Owner decisions, 2026-12-07. The four shift emails (assignment, coverage
needed, reminder, attendance validation) are also sent about a community
outreach signup sheet, which is an event to the people on it. Their defaults
now take their wording from variables (``{{shift_noun}}``,
``{{shift_noun_title}}``, ``{{shift_officer_label}}``, ``{{arrival_place}}``,
``{{event_html}}``, ``{{event_text}}``), so one template serves a duty shift
and an outreach sheet. Rendered for a duty shift, the new text is the old
text.

A department's templates are rows in ``email_templates``, created the first
time an administrator opens the Email Templates screen, so a changed default
does not reach a department that already has them.

**What this rewrites: only rows nobody edited.** A row of one of the four
types is updated when its subject and both bodies are exactly the previous
default (which has not changed since revision ``15c5bc7700aa`` reset every
row to it). A row a department edited is left alone, in every column, and
keeps saying "shift" on an outreach sheet until they change it. The owner
chose that over overwriting their wording.

**Frozen copies.** Both the previous and the new defaults are written out in
full: a migration has to match and write what it did the day it ran, and the
service's defaults are free to change in a later release.

**Existing rows** are the whole point (pitfall #35), and
``tests/test_shift_template_wording_migration.py`` runs this against an
unedited row, an edited row and another type's row.

Idempotent: a second run finds no row still holding the previous default.

**Downgrade** puts the previous default back on every row that holds the new
one exactly. A row edited after the upgrade is left alone. It cannot tell a
row this upgrade rewrote from one an administrator reset to the new default
afterwards, so both go back; the two are the same text, and the previous
release renders the previous default correctly.
"""

from typing import Dict, Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "9d800ce9510b"
down_revision: Union[str, None] = "face10790cf7"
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
    "post_shift_validation": {
        "subject": "Shift Validation Needed: {{shift_name}} — {{shift_date}}",
        "html_body": '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{shift_name}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Shift Attendance Validation</h1>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{recipient_name}}, the following shift has ended and needs attendance validation.</p>\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" colspan="2"><p class="fact-label">Shift</p><p class="fact-value">{{shift_name}}</p></td></tr>\n            <tr><td class="fact" width="50%"><p class="fact-label">Date</p><p class="fact-value">{{shift_date}}</p></td><td class="fact" width="50%"><p class="fact-label">Members on shift</p><p class="fact-value">{{attendee_count}}</p></td></tr>\n        </table>\n        <p>Please review and confirm the shift attendance.</p>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{validation_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">Validate Shift</a></td></tr></table>\n        <p class="action-link">Or open this link: {{validation_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "Shift Attendance Validation\n\nHello {{recipient_name}},\n\nThe following shift has ended and needs attendance validation:\n\nShift: {{shift_name}}\nDate: {{shift_date}}\nMembers on Shift: {{attendee_count}}\n\nPlease review and confirm the shift attendance.\n\nValidate shift: {{validation_url}}\n\n{{footer_text}}",
    },
    "shift_assignment": {
        "subject": "Shift Assignment: {{position}} on {{shift_date}}",
        "html_body": '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{shift_date}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td><td class="tab-note">Please respond</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>New shift assignment</h1>\n        <p>{{shift_date}}</p>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{recipient_name}}, you have been assigned to an upcoming shift.</p>\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" width="50%"><p class="fact-label">Date</p><p class="fact-value">{{shift_date}}</p></td><td class="fact" width="50%"><p class="fact-label">Starts</p><p class="fact-value">{{shift_start}}</p></td></tr>\n            <tr><td class="fact" colspan="2"><p class="fact-label">Position</p><p class="fact-value">{{position}}</p></td></tr>\n        </table>\n        {{checklist_html}}\n        <p>Please confirm or decline this assignment so the shift officer knows\n        whether the position is covered.</p>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{shift_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">View Shift</a></td></tr></table>\n        <p class="action-link">Or open this link: {{shift_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "New Shift Assignment\n\nHello {{recipient_name}},\n\nYou have been assigned to an upcoming shift:\n\nPosition: {{position}}\nDate: {{shift_date}}\nStarts: {{shift_start}}\n\n{{checklist_text}}\n\nPlease confirm or decline this assignment so the shift officer knows whether\nthe position is covered.\n\nView shift: {{shift_url}}\n\n{{footer_text}}",
    },
    "shift_decline": {
        "subject": "Shift Coverage Needed: {{position}} on {{shift_date}}",
        "html_body": '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{shift_date}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Shift Coverage Needed</h1>\n        <p>{{shift_date}}</p>\n    </div>\n    <div class="{{content_class}}">\n        <p><strong>{{member_name}}</strong> {{action}} the following position. It is now open.</p>\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" width="50%"><p class="fact-label">Date</p><p class="fact-value">{{shift_date}}</p></td><td class="fact" width="50%"><p class="fact-label">Position</p><p class="fact-value">{{position}}</p></td></tr>\n        </table>\n        <p>Please assign a replacement so the shift is not left short.</p>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{shift_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">Open the Schedule</a></td></tr></table>\n        <p class="action-link">Or open this link: {{shift_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "Shift Coverage Needed\n\n{{member_name}} {{action}} the following position. It is now open:\n\nPosition: {{position}}\nDate: {{shift_date}}\n\nPlease assign a replacement so the shift is not left short.\n\nOpen the schedule: {{shift_url}}\n\n{{footer_text}}",
    },
    "shift_reminder": {
        "subject": "Shift Reminder — {{shift_date}} at {{shift_start}}",
        "html_body": '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{shift_date}} at {{shift_start}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Start-of-Shift Reminder</h1>\n        <p>{{shift_date}} at {{shift_start}}</p>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{recipient_name}}, your upcoming shift briefing is below. Please arrive on time and mark\n        your arrival when you get to the station.</p>\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" width="50%"><p class="fact-label">Date</p><p class="fact-value">{{shift_date}}</p></td><td class="fact" width="50%"><p class="fact-label">Time</p><p class="fact-value">{{time_range}}</p></td></tr>\n            <tr><td class="fact" colspan="2"><p class="fact-label">Your position</p><p class="fact-value">{{position}}</p></td></tr>\n        </table>\n        {{apparatus_html}}\n        {{roster_html}}\n        {{checklist_html}}\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{arrival_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">Mark Arrival</a></td></tr></table>\n        <p class="action-link">Or open this link: {{arrival_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "Start-of-Shift Reminder\n\nHello {{recipient_name}},\n\nYour upcoming shift briefing is below. Please arrive on time and mark your\narrival when you get to the station.\n\nDate: {{shift_date}}\nTime: {{time_range}}\nYour position: {{position}}\n{{apparatus_text}}\n{{roster_text}}\n{{checklist_text}}\n\nMark arrival: {{arrival_url}}\n\n{{footer_text}}",
    },
}

CURRENT: Dict[str, Dict[str, str]] = {
    "post_shift_validation": {
        "subject": "{{shift_noun_title}} Validation Needed: {{shift_name}} — {{shift_date}}",
        "html_body": '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{shift_name}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>{{shift_noun_title}} Attendance Validation</h1>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{recipient_name}}, the following {{shift_noun}} has ended and needs attendance validation.</p>\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" colspan="2"><p class="fact-label">{{shift_noun_title}}</p><p class="fact-value">{{shift_name}}</p></td></tr>\n            <tr><td class="fact" width="50%"><p class="fact-label">Date</p><p class="fact-value">{{shift_date}}</p></td><td class="fact" width="50%"><p class="fact-label">Members on {{shift_noun}}</p><p class="fact-value">{{attendee_count}}</p></td></tr>\n        </table>\n        <p>Please review and confirm the {{shift_noun}} attendance.</p>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{validation_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">Validate {{shift_noun_title}}</a></td></tr></table>\n        <p class="action-link">Or open this link: {{validation_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "{{shift_noun_title}} Attendance Validation\n\nHello {{recipient_name}},\n\nThe following {{shift_noun}} has ended and needs attendance validation:\n\n{{shift_noun_title}}: {{shift_name}}\nDate: {{shift_date}}\nMembers on {{shift_noun_title}}: {{attendee_count}}\n\nPlease review and confirm the {{shift_noun}} attendance.\n\nValidate {{shift_noun}}: {{validation_url}}\n\n{{footer_text}}",
    },
    "shift_assignment": {
        "subject": "{{shift_noun_title}} Assignment: {{position}} on {{shift_date}}",
        "html_body": '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{shift_date}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td><td class="tab-note">Please respond</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>New {{shift_noun}} assignment</h1>\n        <p>{{shift_date}}</p>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{recipient_name}}, you have been assigned to an upcoming {{shift_noun}}.</p>\n        {{event_html}}\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" width="50%"><p class="fact-label">Date</p><p class="fact-value">{{shift_date}}</p></td><td class="fact" width="50%"><p class="fact-label">Starts</p><p class="fact-value">{{shift_start}}</p></td></tr>\n            <tr><td class="fact" colspan="2"><p class="fact-label">Position</p><p class="fact-value">{{position}}</p></td></tr>\n        </table>\n        {{checklist_html}}\n        <p>Please confirm or decline this assignment so the {{shift_officer_label}} knows\n        whether the position is covered.</p>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{shift_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">View {{shift_noun_title}}</a></td></tr></table>\n        <p class="action-link">Or open this link: {{shift_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "New {{shift_noun_title}} Assignment\n\nHello {{recipient_name}},\n\nYou have been assigned to an upcoming {{shift_noun}}:\n\n{{event_text}}\nPosition: {{position}}\nDate: {{shift_date}}\nStarts: {{shift_start}}\n\n{{checklist_text}}\n\nPlease confirm or decline this assignment so the {{shift_officer_label}} knows whether\nthe position is covered.\n\nView {{shift_noun}}: {{shift_url}}\n\n{{footer_text}}",
    },
    "shift_decline": {
        "subject": "{{shift_noun_title}} Coverage Needed: {{position}} on {{shift_date}}",
        "html_body": '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{shift_date}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>{{shift_noun_title}} Coverage Needed</h1>\n        <p>{{shift_date}}</p>\n    </div>\n    <div class="{{content_class}}">\n        <p><strong>{{member_name}}</strong> {{action}} the following position. It is now open.</p>\n        {{event_html}}\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" width="50%"><p class="fact-label">Date</p><p class="fact-value">{{shift_date}}</p></td><td class="fact" width="50%"><p class="fact-label">Position</p><p class="fact-value">{{position}}</p></td></tr>\n        </table>\n        <p>Please assign a replacement so the {{shift_noun}} is not left short.</p>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{shift_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">Open the Schedule</a></td></tr></table>\n        <p class="action-link">Or open this link: {{shift_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "{{shift_noun_title}} Coverage Needed\n\n{{member_name}} {{action}} the following position. It is now open:\n\n{{event_text}}\nPosition: {{position}}\nDate: {{shift_date}}\n\nPlease assign a replacement so the {{shift_noun}} is not left short.\n\nOpen the schedule: {{shift_url}}\n\n{{footer_text}}",
    },
    "shift_reminder": {
        "subject": "{{shift_noun_title}} Reminder — {{shift_date}} at {{shift_start}}",
        "html_body": '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{shift_date}} at {{shift_start}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Start-of-{{shift_noun_title}} Reminder</h1>\n        <p>{{shift_date}} at {{shift_start}}</p>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{recipient_name}}, your upcoming {{shift_noun}} briefing is below. Please arrive on time and mark\n        your arrival when you get to {{arrival_place}}.</p>\n        {{event_html}}\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" width="50%"><p class="fact-label">Date</p><p class="fact-value">{{shift_date}}</p></td><td class="fact" width="50%"><p class="fact-label">Time</p><p class="fact-value">{{time_range}}</p></td></tr>\n            <tr><td class="fact" colspan="2"><p class="fact-label">Your position</p><p class="fact-value">{{position}}</p></td></tr>\n        </table>\n        {{apparatus_html}}\n        {{roster_html}}\n        {{checklist_html}}\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{arrival_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">Mark Arrival</a></td></tr></table>\n        <p class="action-link">Or open this link: {{arrival_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "Start-of-{{shift_noun_title}} Reminder\n\nHello {{recipient_name}},\n\nYour upcoming {{shift_noun}} briefing is below. Please arrive on time and mark your\narrival when you get to {{arrival_place}}.\n\n{{event_text}}\nDate: {{shift_date}}\nTime: {{time_range}}\nYour position: {{position}}\n{{apparatus_text}}\n{{roster_text}}\n{{checklist_text}}\n\nMark arrival: {{arrival_url}}\n\n{{footer_text}}",
    },
}
