#!/usr/bin/env python3
"""Fill a demo department with messages, forms and email, for Script 26.

The Communications series is filmed from recorded API answers (see
lib/replay.ts), and this is the department those answers come from. Run it only
to record them again, against a database that scripts/screenshots/bootstrap_demo.py
has just set up:

    python3 video-production/demo/seed_communications.py

Email must be on and pointed at a local mail catcher that refuses anything for
BAD_ADDRESS, never at a real server: the failed email in Episodes 3 and 10 is a
real refusal, and the history page shows what the catcher said.

Everyone and everything here is invented. What the API can do it does, the way
each person would. The direct SQL moves timestamps into the past, fills in link
clicks nobody made and clears notices about the setup itself. It uses the same
DB_* environment variables the backend does.
"""

import argparse
import json
import os
import sys
import time
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "screenshots"))

from seed_demo_data import Api, items, pick  # noqa: E402

TZ = ZoneInfo("America/New_York")
TODAY = datetime.now(TZ).date()

#: The ones filmed, and what each is signed in as.
CHIEF = "chief"
OFFICER = "mlindgren"
SECRETARY = "obarrett"
MEMBER = "bharlow"
#: Their address is misspelt, so the mail catcher turns their email away.
BAD_ADDRESS = "tcole"

#: first name, last name, username, rank, position. With the administrator
#: bootstrap_demo.py makes, 38 people, the number Episode 3 counts.
MEMBERS = [
    ("Maya", "Lindgren", OFFICER, "firefighter", "communications_officer"),
    ("Owen", "Barrett", SECRETARY, "firefighter", "secretary"),
    ("Ben", "Harlow", MEMBER, "firefighter", None),
    ("Tyler", "Cole", BAD_ADDRESS, "firefighter", None),
    ("Luis", "Ortega", "lortega", "firefighter", "quartermaster"),
    ("Grace", "Tanaka", "gtanaka", "captain", "compliance_officer"),
    ("Sam", "Reyes", "sreyes", "lieutenant", None),
    ("Marcus", "Webb", "mwebb", "deputy_chief", "deputy_chief"),
    ("Irene", "Castell", "icastell", "firefighter", "president"),
    ("Theo", "Lindqvist", "tlindqvist", "engineer", "treasurer"),
    ("Alice", "Novak", "anovak", "firefighter", None),
    ("Devon", "Park", "dpark", "firefighter", None),
    ("Priya", "Raman", "praman", "firefighter", None),
    ("Carla", "Mendes", "cmendes", "firefighter", None),
    ("Erin", "Walsh", "ewalsh", "firefighter", None),
    ("Frank", "Dubois", "fdubois", "firefighter", None),
    ("Hugo", "Silva", "hsilva", "firefighter", None),
    ("Joanna", "Pruitt", "jpruitt", "firefighter", None),
    ("Kofi", "Mensah", "kmensah", "firefighter", None),
    ("Leah", "Goldman", "lgoldman", "firefighter", None),
    ("Miles", "Avery", "mavery", "engineer", None),
    ("Nadia", "Farouk", "nfarouk", "firefighter", None),
    ("Oscar", "Lund", "olund", "firefighter", None),
    ("Paige", "Turner", "pturner", "firefighter", None),
    ("Quinn", "Delaney", "qdelaney", "firefighter", None),
    ("Rosa", "Iglesias", "riglesias", "lieutenant", None),
    ("Stefan", "Kowalski", "skowalski", "firefighter", None),
    ("Tara", "Boone", "tboone", "firefighter", None),
    ("Umar", "Siddiqui", "usiddiqui", "firefighter", None),
    ("Vera", "Petrov", "vpetrov", "firefighter", None),
    ("Wes", "Calloway", "wcalloway", "engineer", None),
    ("Ximena", "Duarte", "xduarte", "firefighter", None),
    ("Yusuf", "Demir", "ydemir", "firefighter", None),
    ("Zoe", "Marsh", "zmarsh", "firefighter", None),
    ("Aaron", "Fielding", "afielding", "firefighter", None),
    ("Bianca", "Rossi", "brossi", "firefighter", None),
    ("Colin", "Strand", "cstrand", "firefighter", None),
]

#: Who switched shift notices off (Episode 5 lists four), and one other choice.
NO_SHIFT_NOTICES = ["dpark", "hsilva", "pturner", "wcalloway"]
NO_STORE_NEWS = ["anovak", "dpark"]
TEXTS_OK = [MEMBER, "anovak", "sreyes", "gtanaka", "mwebb", "kmensah", OFFICER]

#: Photo use: these said no, and these have never answered. Everybody else agreed.
PHOTO_NO = ["fdubois", "vpetrov", "skowalski"]
PHOTO_UNASKED = ["cstrand", "brossi", "afielding", "zmarsh", BAD_ADDRESS]

#: The message that must be acknowledged: two people never opened it, and one
#: opened it and stopped there.
UNOPENED = [BAD_ADDRESS, "cstrand"]
READ_ONLY = ["wcalloway"]

YES_NO = [{"value": "yes", "label": "Yes"}, {"value": "no", "label": "No"}]
NIGHTS = [
    {"value": "weeknight", "label": "A weeknight"},
    {"value": "saturday", "label": "Saturday morning"},
]
TOPICS = [
    {"value": "pumps", "label": "Pump operations"},
    {"value": "search", "label": "Search and rescue"},
    {"value": "ems", "label": "EMS skills"},
    {"value": "extrication", "label": "Vehicle extrication"},
]
#: Thirty answers: twenty-seven of them for a weeknight, nine in ten.
SURVEY = [("saturday" if n in (4, 13, 22) else "weeknight", n % 11) for n in range(30)]
WISHES = {
    0: "More time on the drill ground, less time in the classroom",
    3: "A night drill with the lights off",
    8: "Bring the hospital staff in for the EMS nights",
    14: "Start on time and finish on time",
    19: "Practice with the new hose loads",
    26: "Let newer members run the pump",
}

#: People who filled in the public membership form, newest last.
APPLICANTS = [
    ("Jordan", "Ellis", "current_member"),
    ("Casey", "Morgan", "website"),
    ("Riley", "Bennett", "community_event"),
    ("Avery", "Chen", "friend_or_family"),
    ("Taylor", "Brooks", "social_media"),
    ("Morgan", "Hayes", "website"),
    ("Jamie", "Foster", "current_member"),
    ("Drew", "Sullivan", "community_event"),
    ("Alexis", "Ramirez", "website"),
    ("Cameron", "Price", "social_media"),
    ("Skyler", "Nguyen", "friend_or_family"),
    ("Peyton", "Ward", "website"),
    ("Reese", "Coleman", "current_member"),
    ("Dakota", "Hughes", "social_media"),
    ("Emerson", "Clarke", "community_event"),
    ("Sawyer", "Grant", "website"),
]

SCBA_TITLE = "New SCBA fill procedure"

MESSAGES = [
    {
        "title": "Uniform order closes Friday",
        "body": "Put your order in the store by Friday at 5 PM. The next one is in March.",
        "days_ago": 9,
    },
    {
        "title": SCBA_TITLE,
        "body": (
            "From today, every cylinder is filled by two people: one at the "
            "panel and one at the gauge. Nobody fills alone. Press Acknowledge "
            "when you have read this."
        ),
        "priority": "important",
        "requires_acknowledgment": True,
        "days_ago": 3,
    },
    {
        "title": "Bay two door is broken",
        "body": "Use bay one or bay three until the part comes in.",
        "is_pinned": True,
        "is_persistent": True,
        "days_ago": 24,
    },
]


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


def check_database() -> None:
    """Stop before the first API write if the direct updates could not follow."""
    needed = ("DB_HOST", "DB_USER", "DB_PASSWORD", "DB_NAME")
    missing = [name for name in needed if name not in os.environ]
    if missing:
        raise SystemExit(
            f"export {', '.join(missing)} first: the backend's own .env is not read"
        )
    database().close()


def at(days: int, hour: int, minute: int = 0) -> str:
    """A department-time moment `days` from today, as the UTC the API takes."""
    local = datetime.combine(TODAY + timedelta(days=days), datetime.min.time(), TZ)
    moment = local.replace(hour=hour, minute=minute).astimezone(timezone.utc)
    return moment.isoformat().replace("+00:00", "Z")


class Seeder:
    def __init__(self, base_url: str) -> None:
        self.base_url = base_url
        self.api = Api(base_url)
        # Not Api.login(), which turns on two-step sign-in: a recording signs in
        # with a password alone.
        self.api.login_as(CHIEF, os.environ["SCREENSHOT_ADMIN_PASSWORD"])
        self.users: dict[str, str] = {}
        self.sessions: dict[str, Api] = {}

    def as_(self, username: str) -> Api:
        """A session signed in as this person, made once."""
        if username == CHIEF:
            return self.api
        if username not in self.sessions:
            api = Api(self.base_url)
            api.login_as(username, os.environ["SCREENSHOT_ADMIN_PASSWORD"])
            self.sessions[username] = api
        return self.sessions[username]

    def sql(self, statement: str, *values: object) -> None:
        with database() as connection, connection.cursor() as cursor:
            cursor.execute(statement, values)

    # -- the department ------------------------------------------------------

    def people(self) -> None:
        flags = self.api.get("/organization/modules")["module_settings"]
        self.api.patch(
            "/organization/modules",
            {key: True for key in flags if key != "testing"},
        )
        self.positions = {
            p["slug"]: str(p["id"]) for p in items(self.api.get("/roles"), "roles")
        }
        for index, (first, last, username, rank, position) in enumerate(MEMBERS):
            row = self.api.post(
                "/users",
                {
                    "username": username,
                    "email": f"{username}@oakvillefd.example.org",
                    "first_name": first,
                    "last_name": last,
                    "membership_number": f"{index + 101}",
                    "mobile": f"(703) 555-01{index + 50:02d}"[:14],
                    "rank": rank,
                    "hire_date": str(date(2010 + index % 14, 1 + index % 12, 14)),
                    "send_welcome_email": False,
                    "password": os.environ["SCREENSHOT_ADMIN_PASSWORD"],
                    "role_ids": [self.positions["member"]]
                    + ([self.positions[position]] if position else []),
                },
            )
            self.users[username] = str(pick(row, "id"))
        me = self.api.get("/auth/me")
        self.users[CHIEF] = str(pick(me, "id") or pick(me.get("user") or {}, "id"))
        self.api.post(
            f"/users/{self.users[CHIEF]}/roles/{self.positions['fire_chief']}", {}
        )
        # An account an administrator makes must choose its own password at
        # first sign-in, which is not what these videos are about.
        self.sql("UPDATE users SET must_change_password = 0")

    def email(self) -> None:
        """The department's own mail account, as the Email page shows it."""
        self.api.patch(
            "/organization/settings/email",
            {
                "enabled": True,
                "platform": "selfhosted",
                "smtp_host": os.environ["SMTP_HOST"],
                "smtp_port": int(os.environ["SMTP_PORT"]),
                "smtp_user": "notices@oakvillefd.example.org",
                "smtp_password": os.environ["SMTP_PASSWORD"],
                "smtp_encryption": "tls",
                "from_email": "notices@oakvillefd.example.org",
                "from_name": "Oakville Fire Department",
            },
        )
        # The first visit writes the department's copies of every template, so
        # make it here: a recording should open a list that already exists.
        self.api.get("/email-templates")

    def choices(self) -> None:
        """What each member said about emails, texts and photos."""
        for username, user_id in self.users.items():
            kinds = {}
            if username in NO_SHIFT_NOTICES:
                kinds["shift_notices"] = False
            if username in NO_STORE_NEWS:
                kinds["store_announcements"] = False
            if kinds:
                self.as_(username).patch(
                    f"/users/{user_id}/contact-info",
                    {"notification_preferences": {"email_kinds": kinds}},
                )
            if username in TEXTS_OK:
                self.consent(username, "sms_notifications", True)
            if username not in PHOTO_UNASKED:
                self.consent(username, "photo_use", username not in PHOTO_NO)

    def consent(self, username: str, kind: str, granted: bool) -> None:
        self.as_(username).call(
            "PUT", f"/users/me/consents/{kind}?granted={str(granted).lower()}", {}
        )

    # -- what The Logbook sends by itself -------------------------------------

    def activity(self) -> None:
        """A drill, a shift and a certification, so each sends its own notice."""
        drill = self.api.post(
            "/events",
            {
                "title": "Winter Drill Night",
                "description": "Ladders and forcible entry.",
                "event_type": "training",
                "location": "Station 1 drill ground",
                "start_datetime": at(1, 19),
                "end_datetime": at(1, 21),
                "requires_rsvp": True,
                "rsvp_deadline": at(1, 12),
                "send_reminders": True,
                "reminder_schedule": [48],
            },
        )
        for username in (MEMBER, "anovak", "sreyes", "gtanaka", CHIEF, BAD_ADDRESS):
            self.as_(username).post(
                f"/events/{pick(drill, 'id')}/rsvp", {"status": "going"}
            )
        self.api.post("/scheduled/run-task?task=event_reminders", {})
        for days in (4, 6):
            shift = self.api.post(
                "/scheduling/shifts",
                {
                    "shift_date": str(TODAY + timedelta(days=days)),
                    "start_time": at(days, 18),
                    "end_time": at(days + 1, 6),
                    "positions": [
                        {"position": "firefighter", "required": True} for _ in range(4)
                    ],
                },
            )
            for username in (MEMBER, "ewalsh", "kmensah", BAD_ADDRESS):
                self.api.post(
                    f"/scheduling/shifts/{pick(shift, 'id')}/assignments",
                    {"user_id": self.users[username], "position": "firefighter"},
                )
        for username, name, days in (
            (MEMBER, "EMT-Basic", 58),
            ("anovak", "CPR for the Professional Rescuer", 29),
            ("ydemir", "EMT-Basic", -3),
        ):
            self.api.post(
                "/training/records",
                {
                    "user_id": self.users[username],
                    "course_name": name,
                    "training_type": "certification",
                    "status": "completed",
                    "completion_date": str(TODAY + timedelta(days=days - 730)),
                    "expiration_date": str(TODAY + timedelta(days=days)),
                    "hours_completed": 24,
                },
            )
        # Off until a training officer turns them on, which Episode 1 says.
        self.api.call(
            "PUT",
            "/training/certifications/alert-settings",
            {"enabled": True, "cc_chief_on_escalation": True},
        )
        self.api.post("/scheduled/run-task?task=cert_expiration_alerts", {})

    # -- department messages ---------------------------------------------------

    def messages(self) -> None:
        for message in MESSAGES:
            fields = {k: v for k, v in message.items() if k != "days_ago"}
            row = self.api.post("/messages", {"target_type": "all", **fields})
            message_id = str(pick(row, "id"))
            if message["title"] == SCBA_TITLE:
                self.scba = message_id
            for username in self.users:
                # A message is not delivered to whoever wrote it.
                if username == CHIEF:
                    continue
                acknowledged = False
                if message["title"] == SCBA_TITLE:
                    if username in UNOPENED:
                        continue
                    acknowledged = username not in READ_ONLY
                elif username in (MEMBER, "cstrand") or username == BAD_ADDRESS:
                    continue
                self.as_(username).post(f"/messages/{message_id}/read", {})
                if acknowledged:
                    self.as_(username).post(f"/messages/{message_id}/acknowledge", {})
            self.move_back(message_id, message)

    def wait_for_email(self, title: str) -> None:
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            with database() as connection, connection.cursor() as cursor:
                cursor.execute(
                    "SELECT COUNT(*) FROM message_history WHERE subject LIKE %s"
                    " AND status = 'failed'",
                    (f"%{title}",),
                )
                if cursor.fetchone()[0]:
                    return
            time.sleep(0.5)
        raise SystemExit(f"the refused email for {title!r} never came back")

    def move_back(self, message_id: str, message: dict) -> None:
        """Post a message at ten in the morning, `days_ago` days ago.

        Its email goes out after the post is answered, so wait for that first:
        the refused address would otherwise be written down after tidy() ran.
        """
        self.wait_for_email(message["title"])
        posted = datetime.now(timezone.utc) - datetime.fromisoformat(
            at(-message["days_ago"], 10)
        )
        minutes = int(posted.total_seconds() // 60)
        for table, column, key in (
            ("department_messages", "created_at", "id"),
            ("department_message_recipients", "created_at", "message_id"),
            ("department_message_recipients", "read_at", "message_id"),
            ("department_message_recipients", "acknowledged_at", "message_id"),
            ("department_message_reads", "read_at", "message_id"),
            ("department_message_reads", "acknowledged_at", "message_id"),
        ):
            self.sql(
                f"UPDATE {table} SET {column} = {column} - INTERVAL %s MINUTE"
                f" WHERE {key} = %s",
                minutes,
                message_id,
            )
        for table, column in (
            ("message_history", "sent_at"),
            ("notification_logs", "sent_at"),
            ("notification_logs", "created_at"),
        ):
            self.sql(
                f"UPDATE {table} SET {column} = {column} - INTERVAL %s MINUTE"
                " WHERE subject LIKE %s",
                minutes,
                f"%{message['title']}",
            )

    # -- forms -----------------------------------------------------------------

    def forms(self) -> None:
        secretary = self.as_(SECRETARY)
        survey = secretary.post(
            "/forms",
            {
                "name": "Training Night Survey",
                "description": "Two minutes to help us plan next year.",
                "category": "Administration",
                "fields": [
                    {
                        "label": "When should we train?",
                        "field_type": "select",
                        "required": True,
                        "options": NIGHTS,
                        "sort_order": 0,
                    },
                    {
                        "label": "What should we train on next?",
                        "field_type": "select",
                        "required": True,
                        "options": TOPICS,
                        "sort_order": 1,
                    },
                    {
                        "label": "Anything else?",
                        "field_type": "textarea",
                        "sort_order": 2,
                    },
                ],
            },
        )
        survey_id = str(pick(survey, "id"))
        self.publish(survey_id)
        night, topic, other = [str(pick(f, "id")) for f in items(survey, "fields")]
        for n, (username, (when, pick_topic)) in enumerate(
            zip([u for u in self.users if u not in UNOPENED], SURVEY)
        ):
            what = TOPICS[min(pick_topic // 3, 3)]["value"]
            answers = {night: when, topic: what}
            if n in WISHES:
                answers[other] = WISHES[n]
            self.as_(username).post(f"/forms/{survey_id}/submit", {"data": answers})
        self.spread("form_submissions", "submitted_at", "form_id", survey_id, 6, 12)

        self.pipeline()
        join = self.membership_form(secretary)
        join_id = str(pick(join, "id"))
        by_label = {pick(f, "label"): str(pick(f, "id")) for f in items(join, "fields")}
        self.api.patch(
            f"/forms/{join_id}", {"is_public": True, "require_authentication": False}
        )
        self.publish(join_id)
        slug = pick(self.api.get(f"/forms/{join_id}"), "public_slug", "publicSlug")
        visitor = Api(self.base_url)
        visitor.api = visitor.public_api
        for n, (first, last, heard) in enumerate(APPLICANTS):
            answers = {
                "First Name": first,
                "Last Name": last,
                "Email Address": f"{first}.{last}@example.com".lower(),
                "Phone Number": f"(703) 555-01{n + 10}",
                "Membership Type": "regular",
                "Previous Fire/EMS Experience": "yes" if n % 4 == 1 else "no",
                "Why are you interested in joining?": (
                    "I grew up two streets from the station and want to help."
                    if n % 2
                    else "I want to give back to the town and learn new skills."
                ),
                "How did you hear about us?": heard,
                "Availability": "weekday_evenings" if n % 3 else "weekends",
            }
            if answers["Previous Fire/EMS Experience"] == "yes":
                answers["Experience Details"] = (
                    "Two years as a volunteer in the next county."
                )
            visitor.post(
                f"/forms/{slug}/submit",
                {"data": {by_label[k]: v for k, v in answers.items()}},
            )
        self.spread("form_submissions", "submitted_at", "form_id", join_id, 0, 21)

        # An old one still open, which Episode 16 closes.
        pancake = secretary.post(
            "/forms",
            {
                "name": "Pancake Breakfast Helpers",
                "description": "Who can cook, and who can clean up.",
                "category": "Administration",
                "fields": [
                    {
                        "label": "Can you cook?",
                        "field_type": "radio",
                        "required": True,
                        "options": YES_NO,
                    }
                ],
            },
        )
        self.publish(str(pick(pancake, "id")))
        self.sql(
            "UPDATE forms SET created_at = created_at - INTERVAL 60 DAY,"
            " published_at = published_at - INTERVAL 60 DAY WHERE id = %s",
            str(pick(pancake, "id")),
        )

    def publish(self, form_id: str) -> None:
        self.api.post(f"/forms/{form_id}/publish", {})

    def pipeline(self) -> None:
        self.api.post(
            "/prospective-members/pipelines",
            {
                "name": "New Members",
                "is_default": True,
                "is_active": True,
                "steps": [
                    {
                        "name": name,
                        "step_type": "manual_approval",
                        "is_first_step": order == 0,
                        "is_final_step": order == 2,
                        "sort_order": order,
                        "required": True,
                    }
                    for order, name in enumerate(
                        ("Application received", "Interview", "Vote")
                    )
                ],
            },
        )

    def membership_form(self, api: Api) -> dict:
        """The Membership Interest starter, with its hand-off to the pipeline."""
        text = "text"
        rows = [
            ("First Name", text, True, None, "first_name"),
            ("Last Name", text, True, None, "last_name"),
            ("Email Address", "email", True, None, "email"),
            ("Phone Number", "phone", True, None, "phone"),
            (
                "Membership Type",
                "select",
                False,
                [
                    {"value": "regular", "label": "Regular Member"},
                    {"value": "administrative", "label": "Administrative Member"},
                ],
                "desired_membership_type",
            ),
            ("Previous Fire/EMS Experience", "radio", True, YES_NO, None),
            ("Experience Details", "textarea", False, None, None),
            (
                "Why are you interested in joining?",
                "textarea",
                True,
                None,
                "interest_reason",
            ),
            (
                "How did you hear about us?",
                "select",
                False,
                [
                    {"value": "website", "label": "Our website"},
                    {"value": "social_media", "label": "Social media"},
                    {"value": "current_member", "label": "A current member"},
                    {"value": "friend_or_family", "label": "Friend or family"},
                    {"value": "community_event", "label": "A community event"},
                ],
                "referral_source",
            ),
            (
                "Availability",
                "select",
                True,
                [
                    {"value": "weekdays", "label": "Weekdays"},
                    {"value": "weekday_evenings", "label": "Weekday evenings"},
                    {"value": "weekends", "label": "Weekends"},
                ],
                None,
            ),
        ]
        form = api.post(
            "/forms",
            {
                "name": "Membership Interest Form",
                "description": "Tell us a little about yourself, and we will call you.",
                "category": "Administration",
                "fields": [
                    {
                        "label": label,
                        "field_type": kind,
                        "required": required,
                        "sort_order": order,
                        **({"options": options} if options else {}),
                    }
                    for order, (label, kind, required, options, _) in enumerate(rows)
                ],
            },
        )
        ids = {pick(f, "label"): str(pick(f, "id")) for f in items(form, "fields")}
        api.post(
            f"/forms/{pick(form, 'id')}/integrations",
            {
                "target_module": "membership",
                "integration_type": "membership_interest",
                "field_mappings": {
                    ids[label]: target for label, _, _, _, target in rows if target
                },
            },
        )
        return form

    def spread(
        self, table: str, column: str, key: str, value: str, first: int, last: int
    ) -> None:
        """Date rows from `last` days ago down to `first`, in the order made."""
        with database() as connection, connection.cursor() as cursor:
            cursor.execute(
                f"SELECT id FROM {table} WHERE {key} = %s ORDER BY {column}, id",
                (value,),
            )
            ids = [row[0] for row in cursor.fetchall()]
            for n, row_id in enumerate(ids):
                back = last - (last - first) * n / max(len(ids) - 1, 1)
                cursor.execute(
                    f"UPDATE {table} SET {column} = {column} - INTERVAL %s MINUTE"
                    " WHERE id = %s",
                    (int(back * 1440) + (len(ids) - n) * 7, row_id),
                )

    # -- suggestion boxes and links ----------------------------------------------

    def suggestions(self) -> None:
        box = self.as_(OFFICER).post(
            "/suggestions/admin/boxes",
            {
                "name": "Training ideas",
                "description": (
                    "Drills you want to run. Read by the Secretary and nobody else."
                ),
                "anonymity_mode": "allowed",
                "follow_up_enabled": True,
                "reviewer_position_ids": [self.positions["secretary"]],
                "reviewer_member_ids": [],
            },
        )
        for username, title, details, anonymous in (
            (
                "jpruitt",
                "Run a drill after dark",
                "Most of our calls on the bypass are at night, and we only drill "
                "in daylight. Could we do one with scene lights?",
                "true",
            ),
            (
                "kmensah",
                "Open the gym before six",
                "A few of us work early. An hour before the day shift would help.",
                "false",
            ),
        ):
            self.as_(username).post_multipart(
                f"/suggestions/boxes/{pick(box, 'id')}/submissions",
                {"title": title, "details": details, "anonymous": anonymous},
                [],
            )

        self.sql("UPDATE suggestions SET created_at = created_at - INTERVAL 40 HOUR")

    def links(self) -> None:
        officer = self.as_(OFFICER)
        for code, title, target, clicks in (
            ("boot-drive", "Boot drive flyer", "https://example.org/oakville/boot", 64),
            ("join-us", "Join us, on social media", "https://example.org/join", 27),
        ):
            row = officer.post(
                "/links", {"destination_url": target, "title": title, "code": code}
            )
            link_id = str(pick(row, "id"))
            hosts = [None, None, "facebook.com", None, "instagram.com", "nextdoor.com"]
            with database() as connection, connection.cursor() as cursor:
                cursor.execute(
                    "SELECT organization_id FROM short_links WHERE id = %s", (link_id,)
                )
                organization = cursor.fetchone()[0]
                for n in range(clicks):
                    # Busiest a week ago, when the flyer went up.
                    days = 7 - (n % 7) if n % 3 else 8 + n % 5
                    cursor.execute(
                        "INSERT INTO short_link_clicks (id, organization_id, link_id,"
                        " clicked_at, referrer_host, device_type, browser, os,"
                        " visitor_hash) VALUES (%s, %s, %s, UTC_TIMESTAMP()"
                        " - INTERVAL %s HOUR, %s, %s, %s, %s, %s)",
                        (
                            str(uuid.uuid4()),
                            organization,
                            link_id,
                            days * 24 + n % 9,
                            hosts[n % 6],
                            "mobile" if n % 4 else "desktop",
                            "Safari" if n % 3 else "Chrome",
                            "iOS" if n % 3 else "Android",
                            f"visitor-{n % (clicks - 6)}",
                        ),
                    )
                cursor.execute(
                    "UPDATE short_links SET click_count = %s,"
                    " created_at = created_at - INTERVAL 14 DAY,"
                    " last_clicked_at = UTC_TIMESTAMP() - INTERVAL 1 DAY WHERE id = %s",
                    (clicks, link_id),
                )

    # -- the public website, and a photo for it -----------------------------------

    def website(self) -> None:
        """A website set up but not published, and an open house photo to clear."""
        self.api.call(
            "PUT",
            "/public-site/settings",
            {
                "emergency_notice": "In an emergency, call 911.",
                "welcome_text": (
                    "We are a volunteer fire department serving Oakville around"
                    " the clock."
                ),
                "about_text": "Thirty-eight members, two stations and one town.",
                "show_about": True,
                "show_contact": True,
                "show_phone": True,
                "show_address": True,
                "show_events": True,
                "show_history": True,
            },
        )
        self.api.post(
            "/public-site/posts",
            {
                "title": "Thank you for a full open house",
                "body": "More than two hundred of you came by Station 1. Thank you.",
                "status": "published",
            },
        )
        self.sql(
            "UPDATE public_site_posts SET published_at = published_at"
            " - INTERVAL 64 DAY, created_at = created_at - INTERVAL 64 DAY"
        )
        self.api.post(
            "/events",
            {
                "title": "Free smoke alarm checks",
                "description": "We come to you, test your alarms and leave new batteries.",
                "event_type": "public_education",
                "location": "Oakville Community Center",
                "start_datetime": at(18, 10),
                "end_datetime": at(18, 13),
            },
        )
        self.api.call(
            "PUT",
            "/history/public-settings",
            {"photos": True, "today": True, "timeline": True},
        )
        shown = (MEMBER, "ewalsh", sorted(PHOTO_NO)[0], sorted(PHOTO_UNASKED)[0])
        people = [
            self.api.post(f"/history/people/from-member/{self.users[name]}", {})
            for name in shown
        ]
        self.api.post_file(
            "/history/media",
            {
                "catalogue": json.dumps(
                    {
                        "title": "Open house at Station 1",
                        "description": "The crew with Engine 1.",
                        "taken_date": str(TODAY - timedelta(days=66)),
                        "taken_date_precision": "day",
                        "tag_member_ids": [str(pick(row, "id")) for row in people],
                    }
                )
            },
            "open-house.jpg",
            (Path(__file__).parent / "open-house.jpg").read_bytes(),
            "image/jpeg",
        )

    # -- the last touches ----------------------------------------------------------

    def tidy(self) -> None:
        """Drop notices about the setup, and give the history some past."""
        self.sql(
            "DELETE FROM notification_logs WHERE subject LIKE '%%two-factor%%'"
            " OR message LIKE '%%two-factor%%'"
        )
        self.sql("DELETE FROM message_history WHERE subject LIKE '%%wo-factor%%'")
        # The refused address has used up its retries; one other is still trying.
        self.sql(
            "UPDATE department_message_deliveries SET status = 'failed',"
            " attempt_count = 4, next_attempt_at = NULL"
            " WHERE recipient_id = %s AND channel = 'email'",
            self.users[BAD_ADDRESS],
        )
        self.sql(
            "UPDATE department_message_deliveries SET status = 'retrying',"
            " error = 'email reported not sent', delivered_at = NULL,"
            " next_attempt_at = UTC_TIMESTAMP() + INTERVAL 7 DAY"
            " WHERE recipient_id = %s AND channel = 'email' AND message_id = %s",
            self.users["cstrand"],
            self.scba,
        )
        # An email counts for a position only while somebody held it, so the
        # positions have to be older than the emails below.
        self.sql(
            "UPDATE member_position_terms SET started_at = started_at - INTERVAL 2 YEAR"
        )
        self.sql(
            "UPDATE user_positions SET assigned_at = assigned_at - INTERVAL 2 YEAR"
        )
        # What went out in the three weeks before this afternoon.
        with database() as connection, connection.cursor() as cursor:
            cursor.execute("SHOW COLUMNS FROM message_history")
            columns = [row[0] for row in cursor.fetchall()]
            kept = ", ".join(c for c in columns if c not in ("id", "sent_at"))
            for days in (6, 13, 20):
                cursor.execute(
                    f"INSERT INTO message_history (id, sent_at, {kept})"
                    f" SELECT UUID(), sent_at - INTERVAL %s DAY, {kept}"
                    " FROM message_history WHERE template_type IN"
                    " ('event_reminder', 'cert_expiration', 'cert_expiration_escalation')"
                    " AND sent_at > UTC_TIMESTAMP() - INTERVAL 1 DAY",
                    (days,),
                )
            # Each earlier reminder was for that week's own drill, the next day.
            # UTC plus 19 hours is Eastern time (UTC minus 5) plus a day.
            cursor.execute(
                "UPDATE message_history SET subject ="
                " CONCAT('Reminder: Weekly Drill — ',"
                " DATE_FORMAT(sent_at + INTERVAL 19 HOUR, '%M %e, %Y'),"
                " ' at 07:00 PM')"
                " WHERE template_type = 'event_reminder'"
                " AND sent_at < UTC_TIMESTAMP() - INTERVAL 1 DAY"
            )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base-url", default="http://127.0.0.1:3001")
    args = parser.parse_args()
    check_database()
    seeder = Seeder(args.base_url)
    for step in (
        seeder.people,
        seeder.email,
        seeder.choices,
        seeder.activity,
        seeder.messages,
        seeder.forms,
        seeder.suggestions,
        seeder.links,
        seeder.website,
        seeder.tidy,
    ):
        print(f"==> {step.__name__}", flush=True)
        step()


if __name__ == "__main__":
    main()
