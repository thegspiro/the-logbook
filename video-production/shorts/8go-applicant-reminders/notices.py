#!/usr/bin/env python3
"""The follow-up form reminders and the coordinator notice, as the backend
decides and sends them.

Run once by the 8GO capture. Reads JSON on stdin and prints one JSON object.

Rosa Delgado's Gear Sizing link went out sixteen days ago and she saved a
draft two days after it. The reminders are not scheduled by this script: it
asks the backend's own ``FollowUpFormService.reminder_due`` about a run of
moments, then runs the real ``_remind_one`` (the per-request half of the
hourly ``prospect_follow_up_reminders`` task) at the two moments the first
and second reminders fall due. A stand-in session hands it the request, the
applicant, the stage, the form and the department; ``EmailService.send_email``
is replaced, so nothing is sent and the message is kept. After the second
reminder the request is described by ``FollowUpFormService.describe``, the
same row ``GET /prospects/{id}/follow-up-forms`` serves the drawer.

Mateo Alvarez then submits Applicant Details Confirmation, having changed his
mobile number. ``_notify_coordinators_of_submission`` runs over four members:
the Membership Coordinator, an Assistant Membership Coordinator who turned
off Membership and store administration emails, a second assistant, and a
chief who can manage prospective members but holds neither position. Who it
emails, and what, is the backend's answer.

Both shipped templates (name, description, bodies, colourway, variables) are
printed for the Email Templates list. Every message is finished as
``EmailService`` finishes it: the department's light/dark choice and the CSS
inliner. ``FRONTEND_URL`` is the ``.invalid`` decoy origin the capture passes.

stdin: {origin, org_name, zone, today (YYYY-MM-DD in the zone), token, ids}
"""

import asyncio
import json
import sys
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


class _Result:
    def __init__(self, value):
        self._value = value

    def scalar_one_or_none(self):
        return self._value

    def scalars(self):
        return self

    def all(self):
        return list(self._value or [])


class _Session:
    """Answers the service's reads in the order it makes them."""

    def __init__(self, executes, gets):
        self._executes = list(executes)
        self._gets = gets
        self.added = []

    async def execute(self, statement):
        # The email service asks whether the department switched the template
        # off and whether it stored its own wording: a department with no
        # stored row, so the shipped default is sent.
        if "email_templates" in str(statement):
            return _Result(None)
        if not self._executes:
            raise AssertionError("an unexpected read")
        return _Result(self._executes.pop(0))

    async def get(self, model, key):
        return self._gets.get((model.__name__, str(key)))

    def add(self, row):
        self.added.append(row)

    async def commit(self):
        return None

    async def rollback(self):
        return None


def _iso(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


async def main(spec: dict) -> dict:
    from app.core.config import settings

    settings.FRONTEND_URL = spec["origin"]

    from types import SimpleNamespace

    from app.models.email_template import EmailTemplateType
    from app.models.forms import Form, FormStatus
    from app.models.membership_pipeline import (
        MembershipPipelineStep,
        PipelineStepType,
        ProspectFormRequest,
        ProspectiveMember,
        ProspectStatus,
    )
    from app.models.user import Organization
    from app.services import follow_up_form_service as follow_up
    from app.services.email_service import EmailService, inline_email_css
    from app.services.email_template_service import (
        EmailTemplateService,
        get_variables_for_type,
    )

    zone = ZoneInfo(spec["zone"])
    today = date.fromisoformat(spec["today"])
    ids = spec["ids"]

    def local(days: int, hour: int, minute: int = 0) -> datetime:
        return datetime.combine(today + timedelta(days=days), time(hour, minute), zone)

    sent: list = []

    async def capture(self, to_emails, subject, html_body, text_body=None, **_):
        sent.append(
            {
                "to": list(to_emails),
                "subject": subject,
                "html_body": inline_email_css(self._with_appearance(html_body)),
                "text_body": text_body,
                "template_type": _.get("template_type"),
            }
        )
        return len(to_emails), 0

    EmailService.send_email = capture

    org = Organization(id="org-1", name=spec["org_name"], timezone=spec["zone"])

    # ---- Reminders --------------------------------------------------------
    form = Form(
        id=ids["gear_form"],
        organization_id="org-1",
        name="Gear Sizing",
        status=FormStatus.PUBLISHED,
    )
    step = MembershipPipelineStep(
        id=ids["gear_step"],
        pipeline_id=ids["pipeline"],
        name="Gear Sizing",
        step_type=PipelineStepType.FOLLOW_UP_FORM,
        config={"follow_up_form_id": ids["gear_form"], "auto_advance": True},
    )
    rosa = ProspectiveMember(
        id=ids["rosa"],
        organization_id="org-1",
        pipeline_id=ids["pipeline"],
        first_name="Rosa",
        last_name="Delgado",
        email="rosa.delgado@example.com",
        status=ProspectStatus.ACTIVE,
        current_step_id=ids["gear_step"],
    )
    link_sent = local(-16, 19, 41)
    draft = local(-14, 20, 5)
    request = ProspectFormRequest(
        id=ids["gear_request"],
        organization_id="org-1",
        prospect_id=ids["rosa"],
        step_id=ids["gear_step"],
        form_id=ids["gear_form"],
        token=spec["token"],
        first_sent_at=link_sent,
        last_sent_at=link_sent,
        draft_saved_at=draft,
        reminder_count=0,
        last_reminder_at=None,
        submitted_at=None,
        contact_changed=False,
    )

    def due(at: datetime) -> bool:
        return follow_up.FollowUpFormService.reminder_due(request, at)

    async def run_one(at: datetime):
        db = _Session(
            [request, rosa, form],
            {
                ("MembershipPipelineStep", ids["gear_step"]): step,
                ("Organization", "org-1"): org,
            },
        )
        outcome = await follow_up.FollowUpFormService(db)._remind_one(
            ids["gear_request"], "org-1", at, at.astimezone(timezone.utc)
        )
        return outcome, [getattr(row, "action", None) for row in db.added]

    checks = {
        # Seven calendar days from the draft, not from the link email.
        "first_after_link_only": due(local(-9, 10)),
        "first_six_days_after_draft": due(local(-8, 10)),
        "first_before_nine": due(local(-7, 8, 30)),
        "first_after_eight_pm": due(local(-7, 20, 15)),
    }
    first_at = local(-7, 9, 4)
    checks["first_due"] = due(first_at)
    first = await run_one(first_at)
    checks["first_sent"] = first[0]
    checks["first_logged"] = first[1]
    checks["count_after_first"] = request.reminder_count
    # The same hour again: nothing is due, so nothing is sent twice.
    checks["first_again"] = (await run_one(local(-7, 10, 4)))[0]
    checks["second_six_days_on"] = due(local(-1, 19, 0))
    checks["second_before_nine"] = due(local(0, 8, 59))
    second_at = local(0, 9, 4)
    second = await run_one(second_at)
    checks["second_sent"] = second[0]
    checks["count_after_second"] = request.reminder_count
    # Three at most: a request already reminded three times is never due.
    request.reminder_count = 3
    checks["fourth_ever"] = due(local(14, 10))
    request.reminder_count = 2
    reminders = list(sent)
    row = follow_up.FollowUpFormService.describe(request, "Gear Sizing", "Gear Sizing")
    row = {
        key: (_iso(value) if isinstance(value, datetime) else value)
        for key, value in row.items()
    }
    sent.clear()

    # ---- The coordinator notice -------------------------------------------
    def position(slug: str, permissions):
        return SimpleNamespace(slug=slug, permissions=list(permissions))

    manage = ["prospective_members.manage", "prospective_members.view_all"]
    members = [
        SimpleNamespace(
            id="u-coordinator",
            email="jamie.carver@example.com",
            full_name="Jamie Carver",
            positions=[position("membership_coordinator", manage)],
            notification_preferences=None,
        ),
        SimpleNamespace(
            id="u-assistant-off",
            email="sam.okafor@example.com",
            full_name="Sam Okafor",
            positions=[position("assistant_membership_coordinator", manage)],
            notification_preferences={"email_kinds": {"membership_admin": False}},
        ),
        SimpleNamespace(
            id="u-assistant",
            email="lena.moritz@example.com",
            full_name="Lena Moritz",
            positions=[position("assistant_membership_coordinator", manage)],
            notification_preferences=None,
        ),
        SimpleNamespace(
            id="u-chief",
            email="dana.whitfield@example.com",
            full_name="Dana Whitfield",
            positions=[position("fire_chief", manage)],
            notification_preferences=None,
        ),
    ]
    mateo = SimpleNamespace(
        id=ids["mateo"], organization_id="org-1", full_name="Mateo Alvarez"
    )
    details_step = SimpleNamespace(id="step-details", name="Confirm Your Details")
    details_form = SimpleNamespace(
        id="form-details", name="Applicant Details Confirmation"
    )
    details_request = SimpleNamespace(id="req-details")
    db = _Session([members], {("Organization", "org-1"): org})
    told = await follow_up.FollowUpFormService(db)._notify_coordinators_of_submission(
        mateo, details_step, details_form, details_request, True
    )
    notices = list(sent)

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

    return {
        "checks": checks,
        "reminders": reminders,
        "row": row,
        "notices": notices,
        "told": told,
        "notice_logged": [getattr(r, "action", None) for r in db.added],
        "templates": [
            shipped(EmailTemplateType.APPLICATION_FOLLOW_UP_REMINDER),
            shipped(EmailTemplateType.APPLICATION_FOLLOW_UP_SUBMITTED),
        ],
        "constants": {
            "interval_days": follow_up.REMINDER_INTERVAL_DAYS,
            "max": follow_up.MAX_REMINDERS,
            "hours": list(follow_up.REMINDER_HOURS),
        },
    }


if __name__ == "__main__":
    print(json.dumps(asyncio.run(main(json.load(sys.stdin)))))
