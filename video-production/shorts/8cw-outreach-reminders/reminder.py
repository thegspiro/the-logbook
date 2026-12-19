#!/usr/bin/env python3
"""The Outreach Roles Still Open template and its preview, as the backend has them.

Run once by the 8CW capture. Prints one JSON object:

* ``template`` — the shipped default (subject, bodies, description, colourway
  and variables) from ``DEFAULT_TEMPLATE_DEFS``, for the Email Templates list.
* ``preview`` — what ``POST /email-templates/{id}/preview`` answers for that
  template: ``live_sample_context`` for the signed-in officer, rendered by
  ``EmailTemplateService.render`` with the organization, through the
  department's light/dark choice (the default) and the CSS inliner, the steps
  ``preview_email_template`` takes. The endpoint's database lookups (the
  department's next real record, its officeholders) add nothing this
  template uses.
* ``closeout`` — the shipped name and description of the other outreach
  reminder, the Outreach Close-out Reminder, listed beside it.

argv: the link base the preview's button carries (FRONTEND_URL), the
department's name and zone, and the officer's first and last name.
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


def main(link: str, org_name: str, zone: str, first: str, last: str) -> None:
    from types import SimpleNamespace

    from app.core.config import settings

    # Before the sample context is built: it rewrites the sample's links onto
    # this base, as a department's own FRONTEND_URL.
    settings.FRONTEND_URL = link

    from app.models.email_template import EmailTemplate, EmailTemplateType
    from app.models.user import Organization
    from app.services import email_theme
    from app.services.email_service import inline_email_css
    from app.services.email_template_service import (
        EmailTemplateService,
        get_variables_for_type,
        live_sample_context,
    )

    kind = EmailTemplateType.OUTREACH_UNFILLED_ROLES
    defn = next(
        d for d in EmailTemplateService._DEFAULT_TEMPLATE_DEFS if d["type"] == kind
    )
    closeout = next(
        d
        for d in EmailTemplateService._DEFAULT_TEMPLATE_DEFS
        if d["type"] == EmailTemplateType.GUEST_HEADCOUNT_REMINDER
    )
    colourway = EmailTemplateService._colourway_defaults(kind)
    org = Organization(id="org-1", name=org_name, timezone=zone)
    officer = SimpleNamespace(
        first_name=first, last_name=last, preferred_name=None, username="officer"
    )

    context = live_sample_context(kind.value, org, recipient=officer)
    context["organization_name"] = org_name
    context["organization_logo"] = ""
    row = EmailTemplate(
        template_type=kind,
        subject=defn["subject"],
        html_body=defn["html"],
        text_body=defn["text"],
        footer_key=defn.get("footer"),
        header_accent=colourway["accent"],
        status_chip=colourway["chip"],
        layout=colourway["layout"],
    )
    subject, html_body, text_body = EmailTemplateService.render_static(
        row, context, organization=org
    )
    html_body = email_theme.apply_email_appearance(
        html_body, email_theme.read_email_appearance(org)
    )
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
                "closeout": {
                    "name": closeout["name"],
                    "description": closeout["description"],
                },
                "preview": {
                    "subject": subject,
                    "html_body": inline_email_css(html_body),
                    "text_body": text_body,
                },
            }
        )
    )


if __name__ == "__main__":
    main(*sys.argv[1:6])
