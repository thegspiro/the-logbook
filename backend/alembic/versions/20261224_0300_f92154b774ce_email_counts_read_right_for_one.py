"""Let four default emails' counts read right for one, on unedited rows

Four default email templates hedged a plural, so a member with one thing to
return read "1 item(s)":

* **Member Dropped** and **Property Return Reminder**: the "Outstanding items"
  figure is now the number alone, since its label already names the items.
* **External Course Match**: "sent 1 course(s) the Logbook has not seen" is
  now "New courses from ... to review: 1."
* **Open-ended Leave Digest**: "1 leave(s) of absence have no end date" is now
  "Leaves of absence with no end date that began six or more months ago: 1."

A department's templates are rows in ``email_templates``, created the first
time an administrator opens the Email Templates screen, so a changed default
does not reach a department that already has them.

**What this rewrites: only rows nobody edited.** A row of one of these four
types is updated when its subject and both bodies are exactly the previous
default. A row a department edited is left alone in every column. Subjects are
matched, and do not change.

**Frozen copies.** Both the previous and the new defaults are written out in
full: a migration has to match and write what it did the day it ran, and the
service's defaults are free to change in a later release.

``tests/test_email_count_wording_migration.py`` runs this against unedited
rows, an edited row and another type's row (pitfall #35).

Idempotent: a second run finds no row still holding the previous default.

**Downgrade** puts the previous default back on every row that holds the new
one exactly. A row edited after the upgrade is left alone.

Revision ID: f92154b774ce
Revises: 4d9b2e7c61f8
Create Date: 2026-12-24 03:00:00.000000
"""

from typing import Dict, Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f92154b774ce"
down_revision: Union[str, None] = "4d9b2e7c61f8"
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


# The defaults as they shipped before this revision.
PREVIOUS: Dict[str, Dict[str, str]] = {
    "external_course_match": {
        "subject": "New {{provider_name}} course version to map",
        "html_body": '<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>New Course Version to Map</h1>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{recipient_name}},</p>\n        <p>{{provider_name}} sent {{course_count}} course(s) the Logbook has not\n        seen before that look like courses already in your library. Members\n        who completed them are not credited toward the library course until\n        each one is mapped.</p>\n        {{courses_html}}\n        <p>Mapping a course credits the members who already completed it.</p>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{mappings_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">Map Courses</a></td></tr></table>\n        <p class="action-link">Or open this link: {{mappings_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "New Course Version to Map\n\nHello {{recipient_name}},\n\n{{provider_name}} sent {{course_count}} course(s) the Logbook has not seen\nbefore that look like courses already in your library. Members who completed\nthem are not credited toward the library course until each one is mapped.\n\n{{courses_text}}\n\nMapping a course credits the members who already completed it.\n\nMap courses: {{mappings_url}}\n\n{{footer_text}}",
    },
    "member_dropped": {
        "subject": "Notice of Department Property Return — {{organization_name}}",
        "html_body": '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{return_deadline}} · ${{total_value}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td><td class="tab-note">Due {{return_deadline}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Department Property Return Notice</h1>\n        <table class="summary-facts" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="summary-fact" width="50%"><p class="summary-fact-label">Return deadline</p><p class="summary-fact-value" style="color: {{header_accent}};">{{return_deadline}}</p></td><td class="summary-gap">&nbsp;</td><td class="summary-fact" width="50%"><p class="summary-fact-label">Total assessed value</p><p class="summary-fact-value">${{total_value}}</p></td></tr></table>\n    </div>\n    <div class="{{content_class}}">\n        <p>Dear {{member_name}},</p>\n        <p>\n            This message serves as formal notice that your membership status with\n            <strong>{{organization_name}}</strong> has been changed to\n            <strong>{{drop_type_display}}</strong> effective <strong>{{effective_date}}</strong>.\n        </p>\n        <p><strong>Reason:</strong> {{reason}}</p>\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" colspan="2"><p class="fact-label">Outstanding items</p><p class="fact-value">{{item_count}} item(s)</p></td></tr>\n        </table>\n        {{items_list_html}}\n        <p>\n            In accordance with department policy, all department-issued property must be\n            returned in its current condition by the deadline above. Please contact the\n            department administration to arrange return of these items.\n        </p>\n        <p>\n            Respectfully,<br/>\n            {{performed_by_name}}<br/>\n            {{performed_by_title}}<br/>\n            {{organization_name}}\n        </p>\n        <p class="fineprint">A copy of this notice has been placed in your member file.</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "Department Property Return Notice\n\nDear {{member_name}},\n\nYour membership status with {{organization_name}} has been changed to {{drop_type_display}} effective {{effective_date}}.\n\nReason: {{reason}}\n\nOutstanding Items: {{item_count}} item(s)\nTotal Assessed Value: ${{total_value}}\nReturn Deadline: {{return_deadline}}\n\n{{items_list_text}}\n\nIn accordance with department policy, all department-issued property must be returned in its current condition by the deadline above.\n\nPlease contact the department administration to arrange return of these items.\n\nRespectfully,\n{{performed_by_name}}\n{{performed_by_title}}\n{{organization_name}}\n\nA copy of this notice has been placed in your member file.\n\n{{footer_text}}",
    },
    "open_ended_leave_digest": {
        "subject": "Open-ended leaves to review ({{leave_count}})",
        "html_body": '<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Leaves With No End Date</h1>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{recipient_name}},</p>\n        <p>{{leave_count}} leave(s) of absence have no end date and began six\n        or more months ago. Each one keeps excusing the member\'s training\n        requirements until it is given an end date or removed.</p>\n        {{leaves_html}}\n        <p>If a member has returned, give their leave an end date.</p>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{leaves_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">Open leaves and waivers</a></td></tr></table>\n        <p class="action-link">Or open this link: {{leaves_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "Leaves With No End Date\n\nHello {{recipient_name}},\n\n{{leave_count}} leave(s) of absence have no end date and began six or more\nmonths ago. Each one keeps excusing the member's training requirements until\nit is given an end date or removed.\n\n{{leaves_text}}\n\nIf a member has returned, give their leave an end date.\n\nLeaves and waivers: {{leaves_url}}\n\n{{footer_text}}",
    },
    "property_return_reminder": {
        "subject": "Property Return Reminder — {{organization_name}}",
        "html_body": '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{return_deadline}} · ${{total_value}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td><td class="tab-note">Due {{return_deadline}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Property Return Reminder</h1>\n        <table class="summary-facts" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="summary-fact" width="50%"><p class="summary-fact-label">Return deadline</p><p class="summary-fact-value" style="color: {{header_accent}};">{{return_deadline}}</p></td><td class="summary-gap">&nbsp;</td><td class="summary-fact" width="50%"><p class="summary-fact-label">Total assessed value</p><p class="summary-fact-value">${{total_value}}</p></td></tr></table>\n    </div>\n    <div class="{{content_class}}">\n        <p>Dear {{member_name}},</p>\n        <p>This is a reminder that you still have outstanding department property that needs to be returned.</p>\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" width="50%"><p class="fact-label">Outstanding items</p><p class="fact-value">{{item_count}} item(s)</p></td><td class="fact" width="50%"><p class="fact-label">Days since separation</p><p class="fact-value">{{days_since_drop}}</p></td></tr>\n        </table>\n        {{items_list_html}}\n        <p>Please contact the department administration to arrange return of these items as soon as possible.</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "Property Return Reminder\n\nDear {{member_name}},\n\nThis is a reminder that you still have outstanding department property that needs to be returned.\n\nOutstanding Items: {{item_count}} item(s)\nTotal Assessed Value: ${{total_value}}\nDays Since Separation: {{days_since_drop}}\nReturn Deadline: {{return_deadline}}\n\n{{items_list_text}}\n\nPlease contact the department administration to arrange return of these items.\n\n{{footer_text}}",
    },
}

# The defaults this release ships.
CURRENT: Dict[str, Dict[str, str]] = {
    "external_course_match": {
        "subject": "New {{provider_name}} course version to map",
        "html_body": '<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>New Course Version to Map</h1>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{recipient_name}},</p>\n        <p>New courses from {{provider_name}} to review: {{course_count}}.\n        Each looks like a course already in your library. Members who\n        completed it are not credited toward the library course until it is\n        mapped.</p>\n        {{courses_html}}\n        <p>Mapping a course credits the members who already completed it.</p>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{mappings_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">Map Courses</a></td></tr></table>\n        <p class="action-link">Or open this link: {{mappings_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "New Course Version to Map\n\nHello {{recipient_name}},\n\nNew courses from {{provider_name}} to review: {{course_count}}. Each looks\nlike a course already in your library. Members who completed it are not\ncredited toward the library course until it is mapped.\n\n{{courses_text}}\n\nMapping a course credits the members who already completed it.\n\nMap courses: {{mappings_url}}\n\n{{footer_text}}",
    },
    "member_dropped": {
        "subject": "Notice of Department Property Return — {{organization_name}}",
        "html_body": '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{return_deadline}} · ${{total_value}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td><td class="tab-note">Due {{return_deadline}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Department Property Return Notice</h1>\n        <table class="summary-facts" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="summary-fact" width="50%"><p class="summary-fact-label">Return deadline</p><p class="summary-fact-value" style="color: {{header_accent}};">{{return_deadline}}</p></td><td class="summary-gap">&nbsp;</td><td class="summary-fact" width="50%"><p class="summary-fact-label">Total assessed value</p><p class="summary-fact-value">${{total_value}}</p></td></tr></table>\n    </div>\n    <div class="{{content_class}}">\n        <p>Dear {{member_name}},</p>\n        <p>\n            This message serves as formal notice that your membership status with\n            <strong>{{organization_name}}</strong> has been changed to\n            <strong>{{drop_type_display}}</strong> effective <strong>{{effective_date}}</strong>.\n        </p>\n        <p><strong>Reason:</strong> {{reason}}</p>\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" colspan="2"><p class="fact-label">Outstanding items</p><p class="fact-value">{{item_count}}</p></td></tr>\n        </table>\n        {{items_list_html}}\n        <p>\n            In accordance with department policy, all department-issued property must be\n            returned in its current condition by the deadline above. Please contact the\n            department administration to arrange return of these items.\n        </p>\n        <p>\n            Respectfully,<br/>\n            {{performed_by_name}}<br/>\n            {{performed_by_title}}<br/>\n            {{organization_name}}\n        </p>\n        <p class="fineprint">A copy of this notice has been placed in your member file.</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "Department Property Return Notice\n\nDear {{member_name}},\n\nYour membership status with {{organization_name}} has been changed to {{drop_type_display}} effective {{effective_date}}.\n\nReason: {{reason}}\n\nOutstanding Items: {{item_count}}\nTotal Assessed Value: ${{total_value}}\nReturn Deadline: {{return_deadline}}\n\n{{items_list_text}}\n\nIn accordance with department policy, all department-issued property must be returned in its current condition by the deadline above.\n\nPlease contact the department administration to arrange return of these items.\n\nRespectfully,\n{{performed_by_name}}\n{{performed_by_title}}\n{{organization_name}}\n\nA copy of this notice has been placed in your member file.\n\n{{footer_text}}",
    },
    "open_ended_leave_digest": {
        "subject": "Open-ended leaves to review ({{leave_count}})",
        "html_body": '<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Leaves With No End Date</h1>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{recipient_name}},</p>\n        <p>Leaves of absence with no end date that began six or more months\n        ago: {{leave_count}}. Each one keeps excusing the member\'s training\n        requirements until it is given an end date or removed.</p>\n        {{leaves_html}}\n        <p>If a member has returned, give their leave an end date.</p>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{leaves_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">Open leaves and waivers</a></td></tr></table>\n        <p class="action-link">Or open this link: {{leaves_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "Leaves With No End Date\n\nHello {{recipient_name}},\n\nLeaves of absence with no end date that began six or more months ago:\n{{leave_count}}. Each one keeps excusing the member's training requirements\nuntil it is given an end date or removed.\n\n{{leaves_text}}\n\nIf a member has returned, give their leave an end date.\n\nLeaves and waivers: {{leaves_url}}\n\n{{footer_text}}",
    },
    "property_return_reminder": {
        "subject": "Property Return Reminder — {{organization_name}}",
        "html_body": '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{return_deadline}} · ${{total_value}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td><td class="tab-note">Due {{return_deadline}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Property Return Reminder</h1>\n        <table class="summary-facts" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="summary-fact" width="50%"><p class="summary-fact-label">Return deadline</p><p class="summary-fact-value" style="color: {{header_accent}};">{{return_deadline}}</p></td><td class="summary-gap">&nbsp;</td><td class="summary-fact" width="50%"><p class="summary-fact-label">Total assessed value</p><p class="summary-fact-value">${{total_value}}</p></td></tr></table>\n    </div>\n    <div class="{{content_class}}">\n        <p>Dear {{member_name}},</p>\n        <p>This is a reminder that you still have outstanding department property that needs to be returned.</p>\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" width="50%"><p class="fact-label">Outstanding items</p><p class="fact-value">{{item_count}}</p></td><td class="fact" width="50%"><p class="fact-label">Days since separation</p><p class="fact-value">{{days_since_drop}}</p></td></tr>\n        </table>\n        {{items_list_html}}\n        <p>Please contact the department administration to arrange return of these items as soon as possible.</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
        "text_body": "Property Return Reminder\n\nDear {{member_name}},\n\nThis is a reminder that you still have outstanding department property that needs to be returned.\n\nOutstanding Items: {{item_count}}\nTotal Assessed Value: ${{total_value}}\nDays Since Separation: {{days_since_drop}}\nReturn Deadline: {{return_deadline}}\n\n{{items_list_text}}\n\nPlease contact the department administration to arrange return of these items.\n\n{{footer_text}}",
    },
}
