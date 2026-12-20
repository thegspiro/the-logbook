#!/usr/bin/env python3
"""The daily notice of donor names waiting for review, as the backend sends it.

Run once by the 8EI capture. Drives the backend's own
``grant_reminder_notifications._public_name_notices`` three times, on three
mornings, for one department with two fundraising managers, and prints one
JSON object:

* ``first`` — the morning the names arrive: what each manager is sent (the
  subject, and the document as ``EmailService.send_email`` finishes it, with
  the department's light/dark choice and the CSS inliner, and the plain-text
  body), and how many emails went out.
* ``unchanged`` — the next morning, nothing new: how many emails went out.
* ``new_gift`` — the morning after that, one more gift waiting: how many went
  out, and the subject they carried.
* ``log`` — what the sent-log holds after the first morning, per manager: the
  gifts it covered, so the capture can check no donor name is in it.

What is not the backend's code: the database. ``waiting_names`` is replaced
by the campaigns given on argv, in the shape it returns, and the session is a
stand-in that keeps the ``NotificationLog`` rows the service adds and answers
the service's own sent-log query from them, so the second and third mornings
are decided by ``_names_told`` reading what the first recorded. The mailer is
the real ``send_email`` up to its transport: the stand-in finishes the
document exactly as it does and accepts every recipient. The second manager
has Grants and fundraising reminders switched off, and ``_who_receive``
leaves them out.

argv: ``notice``, FRONTEND_URL, the department's name and zone, and the
waiting campaigns as JSON: ``[{"campaign_id", "campaign_name", "gifts":
[[gift id, name], ...]}, ...]``, followed by one more gift as JSON
``[campaign_id, gift id, name]`` for the third morning.

Or ``decision`` and a request body as JSON: the body the Approve button sent
is read by the backend's own ``CampaignPublicNameDecision``, the model
``PUT /grants/campaigns/{id}/public-names/{donation_id}`` takes, and what it
accepted is printed (or its errors, with ``ok`` false).
"""

import asyncio
import json
import sys
from datetime import date
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


class _Result:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return list(self._rows)


class _Session:
    """Keeps what the service adds; answers its sent-log read from that."""

    def __init__(self):
        self.added = []

    def add(self, row):
        self.added.append(row)

    async def execute(self, _statement):
        # The only query the notice makes (``_names_told``): recipient and
        # metadata of this department's email-channel rows in the names
        # category. Every row here is that.
        return _Result(
            (row.recipient_id, row.notification_metadata) for row in self.added
        )


def main(link: str, org_name: str, zone: str, campaigns_json: str, extra_json: str):
    from app.core.config import settings

    settings.FRONTEND_URL = link

    from app.models.user import Organization
    from app.services import campaign_public_names
    from app.services import grant_reminder_notifications as notices
    from app.services.email_service import EmailService, inline_email_css

    campaigns = json.loads(campaigns_json)
    org = Organization(id="org-1", name=org_name, timezone=zone, settings={})
    managers = [
        SimpleNamespace(
            id="user-castillo",
            email="robin.castillo@example.com",
            notification_preferences=None,
        ),
        SimpleNamespace(
            id="user-nguyen",
            email="dana.nguyen@example.com",
            notification_preferences={"email_kinds": {"fundraising_duties": False}},
        ),
    ]

    sent = []

    async def deliver(self, to_emails, subject, html_body, text_body=None, **kw):
        # send_email's own finishing, then a transport that accepts everyone.
        finished = inline_email_css(self._with_appearance(html_body))
        sent.append(
            {
                "to": list(to_emails),
                "subject": subject,
                "html": finished,
                "text": text_body,
            }
        )
        results = kw.get("results_out")
        if results is not None:
            results.extend([True] * len(to_emails))
        return len(to_emails), 0

    async def waiting(_db, organization_id):
        assert organization_id == "org-1"
        return [{**c, "gifts": [tuple(g) for g in c["gifts"]]} for c in campaigns]

    EmailService.send_email = deliver
    campaign_public_names.waiting_names = waiting
    db = _Session()

    async def morning(day: date):
        before = len(sent)
        count = await notices._public_name_notices(db, org, day, managers)
        return count, sent[before:]

    async def run():
        first_count, first = await morning(date(2026, 12, 14))
        log = [
            {"recipient": row.recipient_id, "metadata": row.notification_metadata}
            for row in db.added
        ]
        unchanged_count, _ = await morning(date(2026, 12, 15))
        extra = json.loads(extra_json)
        for c in campaigns:
            if c["campaign_id"] == extra[0]:
                c["gifts"].append([extra[1], extra[2]])
        new_count, new = await morning(date(2026, 12, 16))
        return {
            "first": {"count": first_count, "emails": first},
            "unchanged": {"count": unchanged_count},
            "new_gift": {
                "count": new_count,
                "subjects": [m["subject"] for m in new],
                "to": [m["to"] for m in new],
            },
            "log": log,
        }

    print(json.dumps(asyncio.run(run())))


def decision(body_json: str) -> None:
    from pydantic import ValidationError

    from app.schemas.grant import CampaignPublicNameDecision

    try:
        parsed = CampaignPublicNameDecision.model_validate(json.loads(body_json))
    except ValidationError as error:
        print(json.dumps({"ok": False, "errors": [e["msg"] for e in error.errors()]}))
        return
    print(json.dumps({"ok": True, "fields": parsed.model_dump()}))


if __name__ == "__main__":
    if sys.argv[1] == "decision":
        decision(sys.argv[2])
    else:
        main(*sys.argv[2:7])
