#!/usr/bin/env python3
"""Collect the emails Script 21 shows, as the application sends them.

Run with the backend's Python and environment, straight after
seed_physicals.py and before the database is dumped back, because it books
appointments and marks seats of its own:

    python video-production/demo/mail_physicals.py --inbox /tmp/film/mail

``--inbox`` is the directory a local mail catcher writes each message to, one
file each. The scheduled emails are sent by the services that send them every
morning, told that it is the morning in question. Writes
lib/physicals-mail.json, and prints the applicant's private link, which the
recording of Episode 10 takes from VIDEO_PRIVATE_LINK.
"""

import argparse
import asyncio
import json
import os
import re
import sys
import time as clock
from datetime import datetime, time, timedelta
from email import message_from_bytes, policy
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(REPO / "backend"))
sys.path.insert(0, str(HERE))

from seed_physicals import (  # noqa: E402
    COORDINATOR,
    TODAY,
    TZ,
    Api,
    items,
    pick,
    weekday,
)

BOOKED_ON = weekday(TODAY + timedelta(days=16))


def newest(inbox: Path, to: str, about: str) -> dict[str, str]:
    """The last message sent to `to` whose subject mentions `about`."""
    deadline = clock.monotonic() + 20
    while clock.monotonic() < deadline:
        for path in sorted(inbox.glob("*.eml"), reverse=True):
            message = message_from_bytes(path.read_bytes(), policy=policy.default)
            subject = str(message["subject"])
            if to in str(message["to"]) and about.lower() in subject.lower():
                html = message.get_body(("html",))
                if html is None:
                    raise SystemExit(f"{subject!r} has no HTML part")
                attached = [part.get_filename() for part in message.iter_attachments()]
                return {
                    "from": str(message["from"]).split("<")[0].strip().strip('"'),
                    "subject": subject,
                    "html": html.get_content(),
                    **({"attachment": attached[0]} if attached and attached[0] else {}),
                }
        clock.sleep(0.5)
    raise SystemExit(f"no email to {to} about {about!r} in {inbox}")


async def morning_run(org_id: str) -> None:
    """The four emails the daily tasks send, each on its own morning."""
    from app.core.database import async_session_factory, database_manager
    from app.models.user import Organization
    from app.services import medical_clearance_digest_service as digest
    from app.services import screening_appointment_reminder_service as appointments
    from app.services import screening_awaiting_reminders as awaiting
    from app.services import screening_reminder_service as due

    await database_manager.connect()
    day_before = BOOKED_ON - timedelta(days=1)
    async with async_session_factory() as db:
        print(await due.ScreeningReminderService(db).process_reminders(org_id))
    async with async_session_factory() as db:
        print(await digest.MedicalClearanceDigestService(db).send_digest(org_id))
    with (
        patch.object(appointments, "org_today", return_value=day_before),
        patch.object(
            appointments,
            "_org_now",
            return_value=datetime.combine(day_before, time(8), tzinfo=TZ),
        ),
        # The confirmation went out a moment ago, not sixteen days ago.
        patch.object(appointments, "RECENT_CONFIRMATION", timedelta(0)),
    ):
        async with async_session_factory() as db:
            service = appointments.ScreeningAppointmentReminderService(db)
            print(await service.process_reminders(org_id))
    async with async_session_factory() as db:
        org = await db.get(Organization, org_id)
        if org is None:
            raise SystemExit("the demo department is gone")
        # A month on, with nobody's answer recorded.
        month_on = TODAY + timedelta(days=30)
        print(await awaiting.send_awaiting_reminders(db, org, month_on))
    await database_manager.disconnect()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base-url", default="http://localhost:3001")
    parser.add_argument("--inbox", type=Path, required=True)
    args = parser.parse_args()

    api = Api(args.base_url)
    api.login_as(COORDINATOR, os.environ["SCREENSHOT_ADMIN_PASSWORD"])
    admin = Api(args.base_url)
    admin.login()
    org_id = str(pick(admin.get("/auth/me"), "organization_id"))
    subjects = api.get("/medical-screening/subjects")
    physical = next(
        r["id"]
        for r in items(api.get("/medical-screening/requirements"), "requirements")
        if r["name"] == "Annual Physical"
    )

    def book(kind: str, name: str) -> None:
        subject = next(s for s in subjects[f"{kind}s"] if s["name"] == name)
        api.post(
            "/medical-screening/records",
            {
                "user_id" if kind == "member" else "prospect_id": subject["id"],
                "requirement_id": physical,
                "screening_type": "physical_exam",
                "status": "scheduled",
                "scheduled_date": str(BOOKED_ON),
                "scheduled_time": "09:30",
            },
        )

    book("member", "Hugo Silva")
    book("prospect", "Riley Donovan")
    settings = admin.get("/scheduling/shift-settings")["settings"]
    settings["medicalClearancePositions"] = ["driver", "firefighter"]
    settings["medicalClearanceEnforcement"] = "block"
    admin.put("/scheduling/shift-settings", settings)
    asyncio.run(morning_run(org_id))

    member = "hsilva@oakvillefd.example.org"
    mails = {
        "confirmation": newest(args.inbox, member, "scheduled"),
        "tomorrow": newest(args.inbox, member, "tomorrow"),
        "due": newest(args.inbox, "jpike@oakvillefd.example.org", "due"),
        "digest": newest(args.inbox, "mellis@oakvillefd.example.org", "clear"),
        "waiting": newest(args.inbox, "mellis@oakvillefd.example.org", "waiting"),
        "applicant": newest(args.inbox, "riley.donovan@example.org", "scheduled"),
    }
    # The applicant's link is signed; a readable stand-in goes in the repository.
    link = re.search(r"/physicals/([\w.-]+)", mails["applicant"]["html"])
    if link is None:
        raise SystemExit("the applicant's email carries no private link")
    mails["applicant"]["html"] = mails["applicant"]["html"].replace(
        link[1], "demo-applicant-link"
    )
    out = REPO / "video-production" / "lib" / "physicals-mail.json"
    out.write_text(json.dumps(mails, indent=1, ensure_ascii=False) + "\n")
    for key, mail in mails.items():
        print(f"{key}: {mail['subject']}")
    print(f"booked on {BOOKED_ON}")
    print(f"VIDEO_PRIVATE_LINK={link[1]}")


if __name__ == "__main__":
    main()
