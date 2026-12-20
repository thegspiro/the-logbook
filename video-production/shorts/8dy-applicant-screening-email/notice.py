#!/usr/bin/env python3
"""The Medical Screening Scheduled email an applicant gets, as the backend renders it.

Run once by the 8DY capture. Prints one JSON object, ``{subject, html_body,
text_body}``: the shipped default of ``screening_scheduled`` rendered by
``EmailTemplateService.render_default`` with the context
``ScreeningScheduleNotices._notify`` builds for an applicant's record, then
finished as ``EmailService`` finishes every message (the department's
light/dark choice, the default, and the CSS inliner).

The context is built from the same helpers the sender calls:
``appointment_when`` and ``time_label`` for the date, ``office_variables`` and
``office_details`` for the office on the physicals page, the applicant's first
name, and the requirement's name. The one value not computed is ``info_url``:
the sender signs a real token with ``screening_info_links.page_url``; the
capture passes the decoy origin and a code that is plainly not one, so no link
on screen can open anything.

argv: the department's name and zone, the applicant's first name, the
requirement's name, the appointment date (YYYY-MM-DD) and time (HH:MM), the
link the button carries, and the physicals page's office fields as JSON.
"""

import json
import sys
from datetime import date, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


def main(
    org_name: str,
    zone: str,
    first_name: str,
    screening_name: str,
    on: str,
    at: str,
    info_url: str,
    office_json: str,
) -> None:
    from app.models.email_template import EmailTemplateType
    from app.models.user import Organization
    from app.services import email_templates_medical_screening as templates
    from app.services.email_service import inline_email_css
    from app.services.email_template_service import EmailTemplateService
    from app.services.email_theme import apply_email_appearance, read_email_appearance

    office = json.loads(office_json)
    scheduled_on = date.fromisoformat(on)
    scheduled_at = time.fromisoformat(at)
    org = Organization(id="org-1", name=org_name, timezone=zone)

    details_html, details_text = templates.office_details(office)
    context = {
        "recipient_name": first_name,
        "screening_name": screening_name,
        "scheduled_date": templates.appointment_when(scheduled_on, scheduled_at),
        "scheduled_time": templates.time_label(scheduled_at),
        **templates.office_variables(office),
        "office_details_html": details_html,
        "office_details_text": details_text,
        "info_url": info_url,
    }
    subject, html_body, text_body = EmailTemplateService.render_default(
        EmailTemplateType.SCREENING_SCHEDULED, context, organization=org
    )
    html_body = inline_email_css(
        apply_email_appearance(html_body, read_email_appearance(org))
    )
    print(
        json.dumps({"subject": subject, "html_body": html_body, "text_body": text_body})
    )


if __name__ == "__main__":
    main(*sys.argv[1:9])
