#!/usr/bin/env python3
"""The day-of screening reminder, as the backend has it and sends it.

Run once by the 8EG capture. Prints one JSON object:

* ``template`` — the shipped default of ``screening_appointment_day_of``
  (name, description, subject, bodies, colourway and variables) from
  ``DEFAULT_TEMPLATE_DEFS``, for the Email Templates list and editor.
* ``email`` — the reminder a member gets: the context
  ``ScreeningAppointmentReminderService._context`` builds for one appointment
  today, rendered by ``EmailTemplateService.render_default`` (a department
  with no stored row, as ``render_stored_or_default`` falls back to), then
  finished as ``EmailService`` finishes every message (the department's
  light/dark choice, the default, and the CSS inliner).
* ``day_before`` — the shipped default of ``screening_appointment_reminder``
  (``TEMPLATE``), the day-before sibling the capture opens last to show it is
  still on.

The members' Physicals link is ``FRONTEND_URL`` plus the service's own
``INFO_PAGE_PATH``; the capture passes the ``.invalid`` decoy origin as
``FRONTEND_URL``, so no link on screen can open anything.

argv: FRONTEND_URL, the department's name and zone, the member's first name,
the requirement's name, the appointment date (YYYY-MM-DD) and time (HH:MM),
and the physicals page's office fields as JSON.
"""

import json
import sys
from datetime import date, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


def main(
    link: str,
    org_name: str,
    zone: str,
    first_name: str,
    screening_name: str,
    on: str,
    at: str,
    office_json: str,
) -> None:
    from app.core.config import settings

    settings.FRONTEND_URL = link

    from app.models.user import Organization
    from app.services import screening_appointment_reminder_service as reminders
    from app.services.email_service import inline_email_css
    from app.services.email_template_service import (
        EmailTemplateService,
        get_variables_for_type,
    )
    from app.services.email_theme import apply_email_appearance, read_email_appearance

    def shipped(kind):
        defn = next(
            d for d in EmailTemplateService._DEFAULT_TEMPLATE_DEFS if d["type"] == kind
        )
        colourway = EmailTemplateService._colourway_defaults(kind)
        return {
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
        }

    kind = reminders.DAY_OF_TEMPLATE
    org = Organization(id="org-1", name=org_name, timezone=zone)
    item = reminders._Due(
        record_id="rec-1",
        screening_name=screening_name,
        member_email="member@example.com",
        member_name=first_name,
        receives_email=True,
        info_url=f"{settings.FRONTEND_URL}{reminders.INFO_PAGE_PATH}",
        scheduled_time=time.fromisoformat(at),
    )
    # Without a session: _context reads nothing from it.
    service = reminders.ScreeningAppointmentReminderService.__new__(
        reminders.ScreeningAppointmentReminderService
    )
    context = service._context(item, date.fromisoformat(on), json.loads(office_json))
    subject, html_body, text_body = EmailTemplateService.render_default(
        kind, context, organization=org
    )
    html_body = inline_email_css(
        apply_email_appearance(html_body, read_email_appearance(org))
    )
    print(
        json.dumps(
            {
                "template": shipped(kind),
                "day_before": shipped(reminders.TEMPLATE),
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
