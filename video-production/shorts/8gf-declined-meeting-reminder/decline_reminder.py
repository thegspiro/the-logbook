#!/usr/bin/env python3
"""The reminder a member gets for a business meeting they declined, as sent.

Run once by the 8GF capture. Prints one JSON object built by the backend's own
code:

* ``early`` — what ``AttendanceWaiverDeclineReminders._remind`` does 25 hours
  before the deadline: nothing (the window is the last 24 hours).
* ``notice`` — the in-app row ``_remind`` writes inside the window: subject,
  message, category and action_url.
* ``email`` — the message it sends through ``send_waiver_email``: the
  meeting workflow's decline-reminder kind (Event reminders), the "Waiver
  Reminder" heading and the "Ask to Be Excused" button to the meeting's page.
* ``kind`` — the email kind it was sent under.
* ``choices`` — ``/users/me/email-choices`` as ``get_my_email_choices``
  builds it for a member with no management permission whose department
  requires none of the optional emails.

``_remind`` runs unchanged. What it reads is answered by stand-ins: the
member and the department from a session that records what is added to it,
and the engine's eligibility answer (allowed, the deadline the policy gives,
one of three waivers used). ``EmailService.send_email`` is replaced by a
stand-in that finishes the document as the real one does (the department's
light/dark choice, then the CSS inliner) and keeps it instead of sending it.

The button's link is ``FRONTEND_URL`` plus the meeting's page; the capture
passes the ``.invalid`` decoy origin, so no link on screen can open anything.

argv: one JSON object — link, org_name, zone, now, deadline (ISO, UTC),
session_date, event_id, title, member {id, email}.
"""

import asyncio
import json
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


class _Result:
    def __init__(self, value):
        self.value = value

    def scalar_one_or_none(self):
        return self.value


class _Session:
    """Answers _remind's reads (the member, the department) and keeps its adds."""

    def __init__(self, member, org, user_model, org_model):
        self.member = member
        self.org = org
        self.user_model = user_model
        self.org_model = org_model
        self.added = []

    async def execute(self, statement):
        descriptions = getattr(statement, "column_descriptions", None)
        entities = [d.get("entity") for d in descriptions or []]
        if entities == [self.user_model]:
            return _Result(self.member)
        if entities == [self.org_model]:
            return _Result(self.org)
        # The UPDATE that stamps sent_at.
        return _Result(None)

    def add(self, row):
        self.added.append(row)

    async def commit(self):
        pass

    async def rollback(self):
        pass


async def build(args):
    from app.core.config import settings

    settings.FRONTEND_URL = args["link"]

    from app.models.notification import NotificationLog
    from app.models.user import Organization, User
    from app.schemas.attendance_waiver import AttendanceWaiverPolicy
    from app.services.attendance_waiver_decline_reminders import (
        AttendanceWaiverDeclineReminders,
    )
    from app.services.attendance_waiver_service import (
        MEETING_SPEC,
        MEETING_WORKFLOW,
        Eligibility,
    )
    from app.services.email_policy import (
        EMAIL_POLICIES,
        EmailAudience,
        department_required_kinds,
        is_required,
        member_choice,
    )
    from app.services.email_service import EmailService, inline_email_css

    org = Organization(id="org-1", name=args["org_name"], timezone=args["zone"])
    member = SimpleNamespace(
        id=args["member"]["id"],
        email=args["member"]["email"],
        notification_preferences=None,
    )
    deadline = datetime.fromisoformat(args["deadline"])
    now = datetime.fromisoformat(args["now"])
    eligibility = Eligibility(
        event_id=args["event_id"],
        allowed=True,
        policy=AttendanceWaiverPolicy(enabled=True, cap=3),
        deadline=deadline,
        session_date=date.fromisoformat(args["session_date"]),
        cap_used=1,
        cap_remaining=2,
    )

    class _Engine:
        spec = MEETING_SPEC
        workflow = MEETING_WORKFLOW

        async def eligibility(self, _org_id, _member, _event_id):
            return eligibility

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

    async def remind(at):
        session = _Session(member, org, User, Organization)
        sweep = AttendanceWaiverDeclineReminders(session)
        sent = await sweep._remind(
            _Engine(), "org-1", args["event_id"], member.id, args["title"], at
        )
        return sent, session.added

    early, early_rows = await remind(deadline - timedelta(hours=25))
    if early or early_rows or kept:
        raise SystemExit("a reminder went out 25 hours before the deadline")
    sent, rows = await remind(now)
    if not sent or len(kept) != 1:
        raise SystemExit("no reminder went out inside the window")
    [notice] = [r for r in rows if isinstance(r, NotificationLog)]

    required = department_required_kinds(org)
    choices = {
        "email_notifications": True,
        "choices": [
            {
                "key": kind.value,
                "label": policy.label,
                "audience": policy.audience.value,
                "includes": list(policy.includes),
                "enabled": member_choice({}, kind),
            }
            for kind, policy in EMAIL_POLICIES.items()
            if not is_required(kind, required)
            and policy.audience is not EmailAudience.OFFICERS
        ],
        "always_sent": [
            policy.label
            for kind, policy in EMAIL_POLICIES.items()
            if is_required(kind, required)
            and policy.audience is not EmailAudience.OFFICERS
        ],
    }
    return {
        "early": early,
        "notice": {
            "subject": notice.subject,
            "message": notice.message,
            "category": notice.category,
            "action_url": notice.action_url,
        },
        "email": kept[0],
        "kind": MEETING_SPEC.decline_reminder_email_kind.value,
        "choices": choices,
    }


if __name__ == "__main__":
    print(json.dumps(asyncio.run(build(json.loads(sys.argv[1])))))
