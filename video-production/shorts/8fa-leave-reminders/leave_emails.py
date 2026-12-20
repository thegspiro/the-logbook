#!/usr/bin/env python3
"""The leave-ending reminder and the open-ended digest, as the backend sends them.

Run once by the 8FA capture. Prints one JSON object with every email the two
daily tasks send, built by the backend's own code:

* ``reminders`` — what ``send_leave_ending_reminders`` sends for one leave
  ending within the department's window: the member's Leave Ending Reminder
  (its ``resume_note`` measured by ``month_waivers`` under the department's
  leave month rule) and, with officers copied, each officer's Leave Ending
  (Officers) notice.
* ``digest`` — what ``send_open_ended_leave_digest`` sends the officers: the
  leaves with no end date that began six or more months before today.

The tasks run unchanged. What they read from the database is answered by
stand-ins: the department's leave settings (through the real
``settings_from``, so the stored section is read as the app reads it), the
department's today, its leave month rule, the officers who can record leave,
and a session that answers the leave and member queries. That session does
not apply the queries' date filters (the reminder window, the six-month
cutoff), so the capture chooses dates that pass them and asserts it does. The
send claims are always granted. ``EmailService.send_email`` is replaced by a stand-in that
finishes the document as the real one does (the department's light/dark
choice, then the CSS inliner) and keeps it instead of sending it.

Every link is ``FRONTEND_URL`` plus a page; the capture passes the
``.invalid`` decoy origin, so no link on screen can open anything.

argv: one JSON object — link, org_name, zone, today, rule, settings (the
stored leave section), member {id, name, email}, leave {start, end},
officer {id, name, email}, open_ended [{name, start}].
"""

import asyncio
import json
import sys
from datetime import date
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


class _Scalars:
    def __init__(self, rows):
        self.rows = rows

    def all(self):
        return list(self.rows)

    def first(self):
        return self.rows[0] if self.rows else None


class _Result:
    def __init__(self, rows):
        self.rows = rows

    def scalars(self):
        return _Scalars(self.rows)

    def scalar_one_or_none(self):
        return self.rows[0] if self.rows else None

    def all(self):
        return list(self.rows)


class _Session:
    """Answers the two tasks' queries by the entities they select."""

    def __init__(self, leaves, members, leave_model, user_model):
        self.leaves = leaves
        self.members = members
        self.leave_model = leave_model
        self.user_model = user_model

    async def execute(self, statement):
        entities = [d.get("entity") for d in statement.column_descriptions]
        if entities == [self.leave_model, self.user_model]:
            # The digest: each open-ended leave with its member.
            return _Result(
                [
                    (leave, self.members[leave.user_id])
                    for leave in self.leaves
                    if leave.end_date is None
                ]
            )
        if entities == [self.leave_model]:
            # The reminder: leaves with an end date in the window.
            return _Result([leave for leave in self.leaves if leave.end_date])
        if entities == [self.user_model]:
            return _Result([m for m in self.members.values() if not m.is_officer])
        # The Email Templates screen's rows: none, so the code defaults go out.
        return _Result([])


def _person(raw, officer=False):
    return SimpleNamespace(
        id=raw["id"],
        display_name=raw["name"],
        username=raw["id"],
        email=raw["email"],
        notification_preferences=None,
        is_active=True,
        is_officer=officer,
    )


async def build(args):
    from app.core.config import settings

    settings.FRONTEND_URL = args["link"]

    from app.models.user import MemberLeaveOfAbsence, Organization, User
    from app.schemas.leave_of_absence import settings_from
    from app.services import leave_workflow_notices as notices
    from app.services.email_service import EmailService, inline_email_css

    org = Organization(id="org-1", name=args["org_name"], timezone=args["zone"])
    today = date.fromisoformat(args["today"])
    member = _person(args["member"])
    officer = _person(args["officer"], officer=True)
    members = {member.id: member}
    leaves = [
        SimpleNamespace(
            id="loa-8fa-return",
            user_id=member.id,
            start_date=date.fromisoformat(args["leave"]["start"]),
            end_date=date.fromisoformat(args["leave"]["end"]),
            exempt_from_training_waiver=False,
        )
    ]
    for n, entry in enumerate(args["open_ended"]):
        person = _person(
            {
                "id": f"u-open-{n}",
                "name": entry["name"],
                "email": f"open{n}@example.com",
            }
        )
        members[person.id] = person
        leaves.append(
            SimpleNamespace(
                id=f"loa-8fa-open-{n}",
                user_id=person.id,
                start_date=date.fromisoformat(entry["start"]),
                end_date=None,
                exempt_from_training_waiver=False,
            )
        )

    stored = settings_from(args["settings"])

    class _Settings:
        def __init__(self, _db):
            pass

        async def get_settings(self, _org_id):
            return stored

    async def _today(_db, _org_id):
        return today

    async def _rule(_db, _org_id):
        return args["rule"]

    async def _claim(_db, _org_id, _kind, _key):
        return SimpleNamespace()

    async def _release(_db, _claim):
        raise SystemExit("a claim was released: nothing could be sent")

    async def _officers(_db, _org_id, exclude=()):
        return [o for o in [officer] if str(o.id) not in {str(x) for x in exclude}]

    notices.LeaveRequestService = _Settings
    notices.resolve_org_today = _today
    notices.get_leave_month_rule = _rule
    notices._claim = _claim
    notices._release = _release
    notices._officers = _officers

    kept = []

    async def keep(self, to_emails, subject, html_body, text_body=None, **_):
        kept.append(
            {
                "to": to_emails,
                "subject": subject,
                "html_body": inline_email_css(self._with_appearance(html_body)),
                "text_body": text_body,
            }
        )
        return 1, 0

    EmailService.send_email = keep
    session = _Session(leaves, members, MemberLeaveOfAbsence, User)

    reminded = await notices.send_leave_ending_reminders(session, org)
    reminders = list(kept)
    kept.clear()
    digested = await notices.send_open_ended_leave_digest(session, org)
    return {
        "reminded": reminded,
        "reminders": reminders,
        "digested": digested,
        "digest": list(kept),
    }


if __name__ == "__main__":
    print(json.dumps(asyncio.run(build(json.loads(sys.argv[1])))))
