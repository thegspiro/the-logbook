#!/usr/bin/env python3
"""The screening due reminder, as the backend has it and sends it.

Run once by the 8FE capture. Prints one JSON object:

* ``template`` — the shipped default of ``screening_expiry_reminder`` (name,
  description, subject, bodies, colourway and variables) from
  ``DEFAULT_TEMPLATE_DEFS``, for the Email Templates list and editor.
* ``email`` — the reminder a member gets: the context
  ``ScreeningReminderService._context`` builds for one screening falling due
  in ``days_until`` days, rendered by ``EmailTemplateService.render_default``
  (a department with no stored row, as ``render_stored_or_default`` falls
  back to), then finished as ``EmailService`` finishes every message (the
  department's light/dark choice, the default, and the CSS inliner).
* ``tiers`` — the tiers ``_tiers_reached`` gives for ``days_until``, and the
  one sent (the most urgent), so the capture can assert what it narrates.

The Physicals link is ``FRONTEND_URL`` plus the service's own
``INFO_PAGE_PATH``; the capture passes the ``.invalid`` decoy origin as
``FRONTEND_URL``, so no link on screen can open anything.

argv: FRONTEND_URL, the department's name and zone, the member's first name,
the requirement's name, the due date (YYYY-MM-DD), the days until it, and the
physicals page's office fields as JSON.
"""

import json
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


def main(
    link: str,
    org_name: str,
    zone: str,
    first_name: str,
    screening_name: str,
    due: str,
    days_until: str,
    office_json: str,
) -> None:
    from app.core.config import settings

    settings.FRONTEND_URL = link

    from app.models.user import Organization
    from app.services import screening_reminder_service as reminders
    from app.services.email_service import inline_email_css
    from app.services.email_template_service import (
        EmailTemplateService,
        get_variables_for_type,
    )
    from app.services.email_theme import apply_email_appearance, read_email_appearance

    kind = reminders.TEMPLATE
    defn = next(
        d for d in EmailTemplateService._DEFAULT_TEMPLATE_DEFS if d["type"] == kind
    )
    colourway = EmailTemplateService._colourway_defaults(kind)
    org = Organization(id="org-1", name=org_name, timezone=zone)
    item = reminders._Due(
        record_id="rec-1",
        requirement_name=screening_name,
        due=date.fromisoformat(due),
        member_email="member@example.com",
        member_name=first_name,
        receives_email=True,
        already_warned=False,
    )
    days = int(days_until)
    # Without a session: _context reads nothing from it.
    service = reminders.ScreeningReminderService.__new__(
        reminders.ScreeningReminderService
    )
    context = service._context(item, days, json.loads(office_json))
    subject, html_body, text_body = EmailTemplateService.render_default(
        kind, context, organization=org
    )
    html_body = inline_email_css(
        apply_email_appearance(html_body, read_email_appearance(org))
    )
    reached = reminders._tiers_reached(days)
    print(
        json.dumps(
            {
                "template": {
                    "template_type": kind.value,
                    "name": defn["name"],
                    "description": defn["description"],
                    "subject": defn["subject"],
                    "html_body": defn["html"],
                    "text_body": defn["text"],
                    "footer_key": defn.get("footer"),
                    "header_accent": colourway["accent"],
                    "status_chip": colourway["chip"],
                    "layout": colourway["layout"],
                    "available_variables": get_variables_for_type(kind),
                },
                "tiers": {
                    "all": list(reminders.REMINDER_TIERS),
                    "reached": reached,
                    "sent": min(reached) if reached else None,
                },
                "email": {
                    "subject": subject,
                    "html_body": html_body,
                    "text_body": text_body,
                },
            }
        )
    )


if __name__ == "__main__":
    main(*sys.argv[1:9])
