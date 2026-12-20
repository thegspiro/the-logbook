#!/usr/bin/env python3
"""The email a member gets when their request to be excused from a business
meeting closes undecided.

Run once by the 8GG capture. Prints one JSON object, ``email``: the subject,
HTML and text of the message, built by the backend's own code.

The wording is ``expiry_notice`` in ``attendance_waiver_expiry.py``, the
sentence the sweep also writes to the member's in-app notice. The message is
the one ``AttendanceWaiverExpiry._email`` sends through ``_email_notice``:
``send_waiver_email`` with the meeting workflow's record-changes email kind,
``member_action_url`` and the "View Request" button. ``EmailService.send_email``
is replaced by a stand-in that finishes the document as the real one does (the
department's light/dark choice, then the CSS inliner) and keeps it instead of
sending it, and the department is read from a stand-in session instead of the
database.

The button's link is ``FRONTEND_URL`` plus the meeting's page; the capture
passes the ``.invalid`` decoy origin as ``FRONTEND_URL``, so no link on
screen can open anything.

argv: FRONTEND_URL, the department's name and zone, the member's email, the
event's id and title, and the meeting date (YYYY-MM-DD).
"""

import asyncio
import json
import sys
from datetime import date
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


class _Result:
    def __init__(self, value):
        self.value = value

    def scalar_one_or_none(self):
        return self.value


class _Session:
    """Answers send_waiver_email's one read, the department."""

    def __init__(self, org):
        self.org = org

    async def execute(self, _statement):
        return _Result(self.org)


async def build(link, org_name, zone, email, event_id, title, on):
    from app.core.config import settings

    settings.FRONTEND_URL = link

    from app.models.user import Organization
    from app.services import attendance_waiver_service as engine
    from app.services.attendance_waiver_expiry import expiry_notice
    from app.services.email_service import EmailService, inline_email_css

    org = Organization(id="org-1", name=org_name, timezone=zone)
    request = SimpleNamespace(
        id="mwr-8gg-0001",
        workflow=engine.MEETING_WORKFLOW,
        event_id=event_id,
        event_title_snapshot=title,
        session_date=date.fromisoformat(on),
    )
    member = SimpleNamespace(email=email, notification_preferences=None)
    kept = {}

    async def keep(self, to_emails, subject, html_body, text_body=None, **_):
        kept.update(
            to=to_emails,
            subject=subject,
            html_body=inline_email_css(self._with_appearance(html_body)),
            text_body=text_body,
        )
        return 1, 0

    EmailService.send_email = keep
    subject, sentence = expiry_notice(request)
    sent = await engine.send_waiver_email(
        _Session(org),
        "org-1",
        [member],
        engine.SPECS[request.workflow].member_record_email_kind,
        subject,
        [sentence],
        engine.member_action_url(request),
        "View Request",
    )
    if not sent:
        raise SystemExit("send_waiver_email sent nothing")
    return {"email": kept, "notice": {"subject": subject, "message": sentence}}


if __name__ == "__main__":
    print(json.dumps(asyncio.run(build(*sys.argv[1:8]))))
