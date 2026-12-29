#!/usr/bin/env python3
"""Set up, and move along, the applicant followed in Script 24.

The Membership Coordinator video follows one applicant from the public form to
the membership vote. It is filmed from recorded API answers (see
lib/replay.ts), and this makes the department they come from. Run it only to
record the video again, against a database that
scripts/screenshots/bootstrap_demo.py has just set up:

    python3 video-production/demo/seed_membership.py seed

The other stages are run by the capture itself, between shots: they do what
happens away from the coordinator's desk (a meeting is held, an officer files
an interview, the members vote) and move the application back in time, so the
weeks between one stage and the next are there on screen.

Then run the capture with VIDEO_RECORD_API=1 and VIDEO_DRY_RUN=1, which writes
api.json beside it. Email must be on, with SMTP_HOST pointing at a local mail
catcher and never at a real server: the welcome email on screen is
lib/membership-mail.json, copied from there with its link's address replaced by
an example one. Record a few minutes before seven in the evening: Maya signs in
at a meeting that starts at seven, on the recording's own clock. If you
fake that clock, fake the database server's too, or the board counts her days
in a stage wrongly.

Everyone here is invented. What the API can do it does; the direct SQL only
moves timestamps into the past and places the applicants in the background of
the board. It uses the same DB_* environment variables the backend does.
"""

import argparse
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "screenshots"))

from seed_demo_data import Api, items, pick  # noqa: E402

TZ = ZoneInfo("America/New_York")
NOW = datetime.now(TZ)

COORDINATOR = "nwhitfield"
SECRETARY = "skim"
CHIEF = "rdelgado"
PRESIDENT = "hbrandt"
VOTER = "anovak"

#: First name, last name, username, rank, position.
MEMBERS = [
    ("Nora", "Whitfield", COORDINATOR, "firefighter", "membership_coordinator"),
    ("Sarah", "Kim", SECRETARY, "firefighter", "secretary"),
    ("Rosa", "Delgado", CHIEF, "fire_chief", "fire_chief"),
    ("Henry", "Brandt", PRESIDENT, "firefighter", "president"),
    ("Marcus", "Webb", "mwebb", "captain", None),
    ("Alice", "Novak", VOTER, "firefighter", None),
    ("Theo", "Lindqvist", "tlindqvist", "engineer", None),
    ("Ben", "Harlow", "bharlow", "firefighter", None),
    ("Carla", "Mendes", "cmendes", "firefighter", None),
    ("Devon", "Park", "dpark", "firefighter", None),
    ("Erin", "Walsh", "ewalsh", "firefighter", None),
    ("Frank", "Dubois", "fdubois", "firefighter", None),
    ("Grace", "Tanaka", "gtanaka", "lieutenant", None),
    ("Hugo", "Silva", "hsilva", "firefighter", None),
]

APPLICANT = "maya.brooks@example.org"
FORM_SLUG = "0ac5111eb00c"
STATUS_LINK = "demo-status-link-1"
#: As long as a real one, which is all the page checks before looking it up.
GUEST_LINK = "guest-guest-guest-guest-guest-guest-guest-1"
PIPELINE = "New Member Pipeline"
FORM = "Membership Interest Form"
MEETING = "New Member Outreach"
ELECTION = "Membership Vote: New Applicants"

#: Name, email, stage index, days on that stage. Only ever seen on the board.
OTHERS = [
    ("Luis", "Ortega", "luis.ortega@example.org", 2, 3),
    ("Priya", "Shah", "priya.shah@example.org", 2, 9),
    ("Sam", "Okafor", "sam.okafor@example.org", 3, 6),
    ("Tess", "Moreau", "tess.moreau@example.org", 3, 12),
    ("Owen", "Fitch", "owen.fitch@example.org", 4, 4),
    ("Janelle", "Price", "janelle.price@example.org", 4, 2),
]

YES_NO = [{"value": "yes", "label": "Yes"}, {"value": "no", "label": "No"}]


def stages(form_id: str) -> list[dict[str, Any]]:
    return [
        {
            "name": "Application",
            "step_type": "form_submission",
            "description": "The applicant fills in the membership interest form.",
            "config": {"form_id": form_id, "form_name": FORM, "auto_advance": True},
        },
        {
            "name": "Welcome Email",
            "step_type": "automated_email",
            "description": "Thanks the applicant and tells them what comes next.",
            "config": {
                "email_subject": "Thank you for applying to Oakville Fire Department",
                "include_welcome": True,
                "welcome_message": (
                    "Thank you for your interest in joining us. Your application is "
                    "in, and our Membership Coordinator will be with you at every "
                    "step. The first one is to come and meet us."
                ),
                "include_faq_link": False,
                "include_next_meeting": True,
                "next_meeting_event_type": "recruitment",
                "include_status_tracker": True,
            },
        },
        {
            "name": "New Member Outreach",
            "step_type": "meeting",
            "description": "Come to an outreach meeting and meet the members.",
            "config": {
                "meeting_type": "informational",
                "linked_event_type": "recruitment",
                "auto_advance": True,
            },
        },
        {
            "name": "Paperwork",
            "step_type": "document_upload",
            "description": "Photo ID and a completed background check.",
            "config": {
                "required_document_types": ["Photo ID", "Background Check"],
                "applicant_document_types": ["Photo ID"],
                "allow_multiple": True,
                "auto_advance": False,
            },
        },
        {
            "name": "Interview",
            "step_type": "interview_requirement",
            "description": "Two members interview the applicant.",
            "config": {"required_count": 2, "auto_advance": False},
        },
        {
            "name": "Officer Sign-off",
            "step_type": "multi_approval",
            "description": "The Chief and the President each approve.",
            "config": {
                "required_approvers": ["chief", "president"],
                "require_notes": False,
                "approval_order": "any",
            },
        },
        {
            "name": "Membership Vote",
            "step_type": "election_vote",
            "description": "The members vote at a business meeting.",
            "config": {
                "voting_method": "simple_majority",
                "victory_condition": "majority",
                "eligible_voter_roles": [],
                "anonymous_voting": True,
            },
        },
    ]


def iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat()


def evening(days: int) -> datetime:
    """Seven in the evening, `days` from today."""
    return (NOW + timedelta(days=days)).replace(
        hour=19, minute=0, second=0, microsecond=0
    )


def database():
    import pymysql

    return pymysql.connect(
        host=os.environ["DB_HOST"],
        port=int(os.environ.get("DB_PORT", "3306")),
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        database=os.environ["DB_NAME"],
        autocommit=True,
    )


class Story:
    def __init__(self, base_url: str) -> None:
        self.base_url = base_url

    def signed_in(self, username: str) -> Api:
        api = Api(self.base_url)
        api.login_as(username, os.environ["SCREENSHOT_ADMIN_PASSWORD"])
        return api

    # -- the department ----------------------------------------------------

    def seed(self) -> None:
        admin = Api(self.base_url)
        admin.login()
        # A first sign-in here also turns on two-factor sign-in, and the server
        # holds the organization row until that notice's email has gone out.
        time.sleep(3)
        current = admin.get("/organization/modules")
        flags = pick(current, "module_settings", "moduleSettings") or {}
        admin.patch(
            "/organization/modules",
            {
                k: True
                for k, v in flags.items()
                if isinstance(v, bool) and k != "testing"
            },
        )
        positions = {p["slug"]: p["id"] for p in items(admin.get("/roles"), "roles")}
        for index, (first, last, username, rank, position) in enumerate(MEMBERS):
            admin.post(
                "/users",
                {
                    "username": username,
                    "email": f"{username}@oakvillefd.example.org",
                    "first_name": first,
                    "last_name": last,
                    "membership_number": f"{index + 101}",
                    "rank": rank,
                    "member_class": "operational",
                    "member_status": "regular",
                    "hire_date": f"{2009 + index}-04-14",
                    "send_welcome_email": False,
                    "password": os.environ["SCREENSHOT_ADMIN_PASSWORD"],
                    "role_ids": [positions["member"]]
                    + ([positions[position]] if position else []),
                },
            )
        with database() as connection, connection.cursor() as cursor:
            # An account an administrator makes must choose its own password at
            # first sign-in, which is not what this video is about.
            cursor.execute("UPDATE users SET must_change_password = 0")

        admin.post(
            "/events",
            {
                "title": MEETING,
                "description": "Meet the members and see the station.",
                "event_type": "recruitment",
                "location": "Station 1, Training Room",
                "start_datetime": iso(evening(7)),
                "end_datetime": iso(evening(7) + timedelta(hours=2)),
                "is_draft": False,
                "allow_guest_check_in": True,
                "guest_check_in_creates_prospect": True,
            },
        )
        # Each officer's first sign-in tells them to set up two-factor sign-in,
        # which would sit on their dashboard for the whole video.
        for officer in (COORDINATOR, SECRETARY, CHIEF, PRESIDENT):
            self.signed_in(officer)
        time.sleep(2)
        with database() as connection, connection.cursor() as cursor:
            cursor.execute(
                "DELETE FROM notification_logs WHERE subject LIKE 'Two-factor%'"
            )

        form = self._form(admin)
        self._pipeline(admin, str(pick(form, "id")))

    def _form(self, admin: Api) -> dict[str, Any]:
        """The Membership Interest Form starter template, trimmed to one screen."""
        fields = [
            ("First Name", "text", True, "half", None),
            ("Last Name", "text", True, "half", None),
            ("Email Address", "email", True, "half", None),
            ("Phone Number", "phone", True, "half", None),
            ("Previous Fire/EMS Experience", "radio", True, "full", YES_NO),
            ("Why are you interested in joining?", "textarea", True, "full", None),
        ]
        form = admin.post(
            "/forms",
            {
                "name": FORM,
                "description": (
                    "Thinking of joining Oakville Fire Department? Tell us a little "
                    "about yourself. No experience needed."
                ),
                "category": "administration",
                "is_public": True,
                "require_authentication": False,
                "integration_type": "membership_interest",
                "fields": [
                    {
                        "label": label,
                        "field_type": kind,
                        "required": required,
                        "width": width,
                        "sort_order": order,
                        **({"options": options} if options else {}),
                    }
                    for order, (label, kind, required, width, options) in enumerate(
                        fields
                    )
                ],
            },
        )
        published = admin.post(f"/forms/{pick(form, 'id')}/publish", {})
        with database() as connection, connection.cursor() as cursor:
            # Always the same address, so the capture can open it.
            cursor.execute(
                "UPDATE forms SET public_slug = %s WHERE id = %s",
                (FORM_SLUG, str(pick(form, "id"))),
            )
        return published

    def _pipeline(self, admin: Api, form_id: str) -> None:
        steps = stages(form_id)
        pipeline = admin.post(
            "/prospective-members/pipelines",
            {
                "name": PIPELINE,
                "description": "From the interest form to the membership vote.",
                "is_default": True,
                "is_active": True,
                "public_status_enabled": True,
                "steps": [
                    {
                        **step,
                        "sort_order": order,
                        "is_first_step": order == 0,
                        "is_final_step": order == len(steps) - 1,
                        "required": True,
                        "public_visible": True,
                    }
                    for order, step in enumerate(steps)
                ],
            },
        )
        pipeline_id = str(pick(pipeline, "id"))
        ordered = sorted(
            items(
                admin.get(f"/prospective-members/pipelines/{pipeline_id}/steps"),
                "steps",
            ),
            key=lambda s: s["sort_order"],
        )
        with database() as connection, connection.cursor() as cursor:
            for first, last, email, stage, days in OTHERS:
                row = admin.post(
                    "/prospective-members/prospects",
                    {
                        "first_name": first,
                        "last_name": last,
                        "email": email,
                        "desired_membership_type": "regular",
                        "pipeline_id": pipeline_id,
                    },
                )
                prospect_id = str(pick(row, "id"))
                step_id = str(ordered[stage]["id"])
                cursor.execute(
                    "UPDATE prospective_members SET current_step_id = %s WHERE id = %s",
                    (step_id, prospect_id),
                )
                cursor.execute(
                    "UPDATE prospect_step_progress p JOIN membership_pipeline_steps s "
                    "ON s.id = p.step_id SET p.status = "
                    "IF(s.sort_order < %s, 'completed', 'in_progress'), "
                    "p.completed_at = IF(s.sort_order < %s, UTC_TIMESTAMP(), NULL) "
                    "WHERE p.prospect_id = %s AND s.sort_order <= %s",
                    (stage, stage, prospect_id, stage),
                )
                self._age(cursor, prospect_id, timedelta(days=days))

    # -- time --------------------------------------------------------------

    @staticmethod
    def _age(cursor: Any, prospect_id: str, by: timedelta) -> None:
        """Move everything recorded about one applicant `by` into the past."""
        cursor.execute(
            "SELECT c.table_name, c.column_name FROM information_schema.columns c "
            "WHERE c.table_schema = DATABASE() AND c.data_type = 'datetime' AND "
            "(c.table_name = 'prospective_members' OR EXISTS (SELECT 1 FROM "
            "information_schema.columns k WHERE k.table_schema = c.table_schema AND "
            "k.table_name = c.table_name AND k.column_name = 'prospect_id'))"
        )
        columns: dict[str, list[str]] = {}
        for table, column in cursor.fetchall():
            # The status link lapses 30 days after it was last opened.
            if column != "status_token_created_at":
                columns.setdefault(table, []).append(column)
        for table, names in columns.items():
            key = "id" if table == "prospective_members" else "prospect_id"
            sets = ", ".join(
                f"`{n}` = `{n}` - INTERVAL {int(by.total_seconds())} SECOND"
                for n in names
            )
            cursor.execute(
                f"UPDATE `{table}` SET {sets} WHERE `{key}` = %s", (prospect_id,)
            )

    @staticmethod
    def _age_meeting(cursor: Any, by: timedelta) -> None:
        cursor.execute(
            "UPDATE events SET start_datetime = start_datetime - INTERVAL %s SECOND, "
            "end_datetime = end_datetime - INTERVAL %s SECOND, "
            "actual_end_time = actual_end_time - INTERVAL %s SECOND WHERE title = %s",
            (*[int(by.total_seconds())] * 3, MEETING),
        )

    def pass_days(self, days: int, *, meeting: bool = True) -> None:
        with database() as connection, connection.cursor() as cursor:
            self._age(cursor, self.applicant(), timedelta(days=days))
            if meeting:
                self._age_meeting(cursor, timedelta(days=days))

    def applicant(self) -> str:
        found = items(
            self.signed_in(COORDINATOR).get(
                f"/prospective-members/prospects?limit=5&search={APPLICANT}"
            ),
            "prospects",
        )
        return str(pick(next(p for p in found if p["email"] == APPLICANT), "id"))

    def stages_ahead_start_now(self) -> None:
        """Date the stages still ahead from today.

        A stage's "entered" date is its progress row's creation, and every row
        is made with the applicant. Without this each stage in Maya's history
        reads as entered on the day she applied.
        """
        with database() as connection, connection.cursor() as cursor:
            cursor.execute(
                "UPDATE prospect_step_progress SET created_at = UTC_TIMESTAMP() "
                "WHERE status = 'pending' AND prospect_id = %s",
                (self.applicant(),),
            )

    # -- what happens away from the coordinator's desk -----------------------

    def plain_status_link(self) -> None:
        """Let a readable link open Maya's status page, as the real one does.

        Only the hash is matched. The real link would sit in the recording,
        where it reads as a leaked secret to the repository's scan.
        """
        with database() as connection, connection.cursor() as cursor:
            cursor.execute(
                "UPDATE prospective_members SET status_token_hash = SHA2(%s, 256) "
                "WHERE id = %s",
                (STATUS_LINK, self.applicant()),
            )

    def meeting_night(self) -> None:
        """A week on, the night of the meeting, with its guest code at the door."""
        prospect_id = self.applicant()
        secretary = self.signed_in(SECRETARY)
        event_id = self.meeting_id(secretary)
        with database() as connection, connection.cursor() as cursor:
            self._age(cursor, prospect_id, timedelta(days=7))
            cursor.execute(
                "UPDATE events SET start_datetime = %s, end_datetime = %s WHERE id = %s",
                (
                    evening(0).astimezone(timezone.utc).replace(tzinfo=None),
                    (evening(0) + timedelta(hours=2))
                    .astimezone(timezone.utc)
                    .replace(tzinfo=None),
                    event_id,
                ),
            )
        secretary.post(f"/events/{event_id}/guest-check-in-link", {})
        with database() as connection, connection.cursor() as cursor:
            # The real link is a live credential; this one is readable. The app
            # looks a link up only by its hash, so the two change together.
            cursor.execute(
                "UPDATE events SET guest_check_in_token = %s,"
                " guest_check_in_token_hash = SHA2(%s, 256) WHERE id = %s",
                (GUEST_LINK, GUEST_LINK, event_id),
            )

    def morning_after(self) -> None:
        self.pass_days(1)

    def meeting_id(self, api: Api) -> str:
        events = items(api.get("/events?limit=100"), "events")
        return str(pick(next(e for e in events if e["title"] == MEETING), "id"))

    def meeting_finalized(self) -> None:
        secretary = self.signed_in(SECRETARY)
        secretary.post(f"/events/{self.meeting_id(secretary)}/finalize-attendance", {})

    def paperwork_due(self) -> None:
        self.pass_days(12)

    def first_interview(self) -> None:
        """A week on: Captain Webb has interviewed her already."""
        self.pass_days(7)
        captain = self.signed_in("mwebb")
        captain.post(
            f"/prospective-members/prospects/{self.applicant()}/interviews",
            {
                "interviewer_role": "Captain",
                "notes": (
                    "Asked good questions about the training schedule. Works "
                    "nearby and can make Tuesday drills."
                ),
                "recommendation": "recommend",
                "recommendation_notes": "Would be glad to have her on my crew.",
            },
        )

    def president_signs(self) -> None:
        president = self.signed_in(PRESIDENT)
        waiting = president.get("/prospective-members/my-sign-offs")
        item = next(i for i in waiting if i["last_name"] == "Brooks")
        president.post(
            f"/prospective-members/prospects/{item['prospect_id']}/approve-step",
            {"step_id": item["step_id"], "role": item["roles_to_sign"][0]["role"]},
        )

    def before_the_vote(self) -> None:
        """Nine days on: the secretary has a draft ballot for tonight's meeting."""
        self.pass_days(9)
        self.signed_in(SECRETARY).post(
            "/elections",
            {
                "title": ELECTION,
                "description": "Membership votes for the monthly business meeting.",
                "election_type": "general",
                "ballot_items": [],
                "start_date": iso(NOW + timedelta(hours=1)),
                "end_date": iso(NOW + timedelta(hours=5)),
                "anonymous_voting": True,
                "allow_write_ins": False,
                "results_visible_immediately": False,
                "voting_method": "simple_majority",
                "victory_condition": "majority",
                "quorum_type": "none",
            },
        )

    def election_id(self, api: Api) -> str:
        elections = items(api.get("/elections?limit=100"), "elections")
        return str(pick(next(e for e in elections if e["title"] == ELECTION), "id"))

    def voting_opens(self) -> None:
        secretary = self.signed_in(SECRETARY)
        election_id = self.election_id(secretary)
        members = items(secretary.get("/users?limit=100"), "users")
        for member in members:
            if pick(member, "username") in {m[2] for m in MEMBERS}:
                secretary.post(
                    f"/elections/{election_id}/attendees",
                    {"user_id": str(pick(member, "id"))},
                )
        secretary.post(f"/elections/{election_id}/open", {})

    def members_vote(self) -> None:
        """Everyone but the member filmed, then the secretary closes the vote."""
        secretary = self.signed_in(SECRETARY)
        election_id = self.election_id(secretary)
        election = secretary.get(f"/elections/{election_id}")
        item = election["ballot_items"][0]
        for index, member in enumerate(m for m in MEMBERS if m[2] != VOTER):
            self.signed_in(member[2]).post(
                f"/elections/{election_id}/ballot",
                {
                    "votes": [
                        {
                            "ballot_item_id": item["id"],
                            "choice": "deny" if index == 9 else "approve",
                        }
                    ]
                },
            )
        secretary.post(f"/elections/{election_id}/close", {})


def main() -> None:
    names = [
        "seed",
        "plain_status_link",
        "meeting_night",
        "morning_after",
        "meeting_finalized",
        "paperwork_due",
        "first_interview",
        "president_signs",
        "before_the_vote",
        "voting_opens",
        "members_vote",
    ]
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("stage", choices=names)
    parser.add_argument("--base-url", default="http://localhost:3001")
    args = parser.parse_args()
    story = Story(args.base_url)
    result = getattr(story, args.stage)()
    if args.stage not in ("seed", "members_vote"):
        story.stages_ahead_start_now()
    if result is not None:
        print(json.dumps(result, default=str))


if __name__ == "__main__":
    main()
