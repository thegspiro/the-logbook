#!/usr/bin/env python3
"""Write a sample Medical Clearance Digest email to stdout without sending it.

The digest is built by a daily task and goes only to members who can view
medical screening, so no screen previews it. This renders the shipped
template through the sender's own list builder, with sample members: the
demo department marks no seat as needing clearance, so its own digest would
list nobody. ``email-shots.mjs`` then photographs the file at phone width.
"""

import html
import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))


def render() -> str:
    from app.core.config import settings
    from app.models.user import Organization
    from app.services.branding_service import email_logo_src
    from app.services.email_template_service import EmailTemplateService
    from app.services.medical_clearance_digest_service import (SCREENING_PATH,
                                                               TEMPLATE,
                                                               WINDOW_DAYS,
                                                               Uncleared,
                                                               render_members)

    org = Organization(
        id="demo-org", name="Oakville Fire Department", timezone="America/New_York"
    )
    today = date.today()
    listed = [
        Uncleared(today + timedelta(days=2), "Marcus Bell", "Firefighter"),
        Uncleared(today + timedelta(days=5), "Esme Caldwell", "Officer"),
        Uncleared(today + timedelta(days=9), "Jonah Whitfield", "Firefighter"),
    ]
    members_html, members_text = render_members(listed)
    context = {
        "recipient_name": "Dana Ruiz",
        "member_count": str(len(listed)),
        "window_days": str(WINDOW_DAYS),
        "members_html": members_html,
        "members_text": members_text,
        "screening_url": f"{settings.FRONTEND_URL}{SCREENING_PATH}",
        "organization_logo": email_logo_src(None),
    }
    subject, preview, _text = EmailTemplateService.render_default(
        TEMPLATE, context, organization=org
    )
    # The same subject bar the waiver reminder sample carries, so the picture
    # reads as a received message and shows the subject line.
    envelope = (
        '<div style="background:#fff;color:#202124;padding:16px;'
        'font:16px system-ui;border-bottom:1px solid #ddd">'
        f"<strong>{html.escape(subject)}</strong></div>"
    )
    body_start = preview.index(">", preview.index("<body")) + 1
    return preview[:body_start] + envelope + preview[body_start:]


if __name__ == "__main__":
    print(render())
