#!/usr/bin/env python3
"""Fill a demo department with a year of community outreach, for Script 20.

The Community Outreach series is filmed from recorded API answers (see
lib/replay.ts), and this is the department those answers come from. Run it
only to record them again, against a database that
scripts/screenshots/bootstrap_demo.py has just set up:

    python3 video-production/demo/seed_outreach.py --base-url http://localhost:3001

Everyone and everything here is invented. What the API can do it does, the way
a coordinator would; the few direct SQL updates only move timestamps into the
past, which the API rightly refuses to do. They use the same DB_* environment
variables the backend does.
"""

import argparse
import os
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "screenshots"))

from seed_demo_data import Api, items, pick  # noqa: E402

TZ = ZoneInfo("America/New_York")
TODAY = datetime.now(TZ).date()
YEAR = TODAY.year

#: The last day of the finished work below. All of it has to be over by TODAY:
#: the app takes no turnout for an event that has not happened.
LAST_FINISHED = (12, 12)

#: The one filmed as the Community Outreach Manager, and the others who appear.
MANAGER = "rcastellanos"
MEMBERS = [
    ("Renee", "Castellanos", MANAGER, "firefighter", "public_outreach"),
    ("Marcus", "Webb", "mwebb", "firefighter", "community_outreach_team"),
    ("Joanna", "Pruitt", "jpruitt", "firefighter", "community_outreach_team"),
    ("Theo", "Lindqvist", "tlindqvist", "engineer", None),
    ("Dana", "Okafor", "dokafor", "engineer", None),
    ("Sam", "Reyes", "sreyes", "lieutenant", None),
    ("Alice", "Novak", "anovak", "firefighter", None),
    ("Ben", "Harlow", "bharlow", "firefighter", None),
    ("Carla", "Mendes", "cmendes", "firefighter", None),
    ("Devon", "Park", "dpark", "firefighter", None),
    ("Erin", "Walsh", "ewalsh", "firefighter", None),
    ("Frank", "Dubois", "fdubois", "firefighter", None),
    ("Grace", "Tanaka", "gtanaka", "captain", "forms_administrator"),
    ("Hugo", "Silva", "hsilva", "firefighter", None),
]

ROLE_PRESETS = {
    "fire_safety_demo": [
        ("educator", 2, True),
        ("demonstrator", 1, True),
        ("greeter", 1, False),
    ],
    "cpr_first_aid": [("educator", 2, True)],
}


def at(day: date, hour: int, minute: int = 0) -> datetime:
    return datetime(day.year, day.month, day.day, hour, minute, tzinfo=TZ)


def earlier_this_year(month: int, day: int, today: date = TODAY) -> date:
    """The day this year that finished work is dated, always before `today`.

    From mid-December on it is the day asked for. Before that the same year of
    work is drawn closer together, in the same order, into the days so far.
    """
    first = date(today.year, 1, 1)
    asked = date(today.year, month, day)
    last = date(today.year, *LAST_FINISHED)
    yesterday = today - timedelta(days=1)
    if yesterday >= last:
        return asked
    if (yesterday - first).days < 60:
        raise SystemExit(
            "The demo year needs at least two months behind it: run this in March or later."
        )
    share = (yesterday - first).days / (last - first).days
    return first + timedelta(days=int((asked - first).days * share))


def iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat()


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


def naive(value: datetime) -> datetime:
    """UTC without its offset, as the backend's columns hold it."""
    return value.astimezone(timezone.utc).replace(tzinfo=None)


class Seeder:
    def __init__(self, api: Api, base_url: str) -> None:
        self.api = api
        self.base_url = base_url
        self.users: dict[str, str] = {}
        self.org_id = str(pick(api.get("/auth/me"), "organization_id"))
        # When each request arrived and when its last step happened, applied at
        # the end; the API only knows how to say "now".
        self.received: dict[str, datetime] = {}
        self.finished: dict[str, datetime] = {}

    # -- the department ----------------------------------------------------

    def modules_and_people(self) -> None:
        current = self.api.get("/organization/modules")
        flags = pick(current, "module_settings", "moduleSettings") or {}
        self.api.patch(
            "/organization/modules",
            {
                k: True
                for k, v in flags.items()
                if isinstance(v, bool) and k != "testing"
            },
        )
        # No built-in position looks after Forms alone, so this department has one.
        self.api.post(
            "/roles",
            {
                "name": "Forms Administrator",
                "description": "Builds and publishes the department's forms.",
                "permissions": [
                    "members.view",
                    "events.view",
                    "forms.view",
                    "forms.manage",
                ],
            },
        )
        positions = {p["slug"]: p["id"] for p in items(self.api.get("/roles"), "roles")}
        for index, (first, last, username, rank, position) in enumerate(MEMBERS):
            roles = [positions["member"]] + ([positions[position]] if position else [])
            row = self.api.post(
                "/users",
                {
                    "username": username,
                    "email": f"{username}@oakvillefd.example.org",
                    "first_name": first,
                    "last_name": last,
                    "membership_number": f"{index + 101}",
                    "phone": f"(203) 555-01{index + 10}",
                    "rank": rank,
                    "hire_date": str(date(2012 + index % 11, 1 + index % 12, 14)),
                    "send_welcome_email": False,
                    "password": os.environ["SCREENSHOT_ADMIN_PASSWORD"],
                    "role_ids": roles,
                },
            )
            self.users[username] = str(pick(row, "id"))

    def become_the_coordinator(self) -> None:
        """Do the outreach work as the manager, whose name the history shows."""
        with database() as connection, connection.cursor() as cursor:
            # An account an administrator makes must choose its own password at
            # first sign-in, which is not what these videos are about.
            cursor.execute("UPDATE users SET must_change_password = 0")
            # The prevention log's ZIP codes are Oakville, Connecticut's.
            cursor.execute(
                "UPDATE organizations SET mailing_state = 'CT', mailing_zip = '06779',"
                " phone = '(203) 555-0142'"
            )
        self.api = Api(self.base_url)
        self.api.login_as(MANAGER, os.environ["SCREENSHOT_ADMIN_PASSWORD"])

    def places_and_apparatus(self) -> None:
        station = items(self.api.get("/locations"), "locations")[0]
        self.station_id = str(pick(station, "id"))
        self.rooms = {}
        for name, room, capacity in (
            ("Training Room", "101", 40),
            ("Apparatus Bay", "102", 120),
        ):
            row = self.api.post(
                "/locations",
                {
                    "name": name,
                    "room_number": room,
                    "capacity": capacity,
                    "is_active": True,
                },
            )
            self.rooms[name] = str(pick(row, "id"))
        types = {
            str(pick(t, "code")): t["id"]
            for t in items(self.api.get("/apparatus/types"), "types")
        }
        statuses = items(self.api.get("/apparatus/statuses"), "statuses")
        in_service = next(s for s in statuses if "in_service" in str(pick(s, "code")))
        levels = {
            pick(v, "level_number", "levelNumber"): v["id"]
            for v in items(self.api.get("/apparatus/evoc-levels"), "levels")
        }
        self.apparatus = {}
        for unit, name, code, year, make, model, level in (
            ("E-1", "Engine 1", "engine", 2021, "Pierce", "Enforcer", 2),
            ("L-4", "Ladder 4", "ladder", 2019, "Seagrave", "Aerialscope", 3),
            ("U-1", "Utility 1", "utility", 2017, "Chevrolet", "Silverado 2500", 1),
        ):
            row = self.api.post(
                "/apparatus",
                {
                    "unitNumber": unit,
                    "name": name,
                    "apparatusTypeId": types[code],
                    "statusId": in_service["id"],
                    "year": year,
                    "make": make,
                    "model": model,
                    "primaryStationId": self.station_id,
                    "requiredEvocLevelId": levels[level],
                    "seatingCapacity": 6,
                    "minStaffing": 3,
                },
            )
            self.apparatus[unit] = str(pick(row, "id"))
        for username in ("tlindqvist", "dokafor"):
            for unit in self.apparatus:
                self.api.post(
                    "/apparatus/operators",
                    {
                        "apparatus_id": self.apparatus[unit],
                        "user_id": self.users[username],
                        "is_certified": True,
                        "certification_date": str(TODAY - timedelta(days=300)),
                        "certification_expiration": str(TODAY + timedelta(days=400)),
                        "license_verified": True,
                        "is_active": True,
                        "evoc_level_id": levels[3],
                    },
                )

    def settings(self) -> None:
        events = self.api.get("/events/settings")
        self.api.patch(
            "/events/settings",
            {
                "request_pipeline": {"accept_public_requests": True},
                "outreach_event_types": [
                    (
                        {
                            **kind,
                            "default_roles": [
                                {"role": r, "count": c, "essential": e}
                                for r, c, e in ROLE_PRESETS[kind["value"]]
                            ],
                        }
                        if kind["value"] in ROLE_PRESETS
                        else kind
                    )
                    for kind in events["outreach_event_types"]
                ],
            },
        )
        self.api.post(
            "/event-requests/email-templates",
            {
                "name": "A few questions before we visit",
                "subject": "A few questions about your visit",
                "body_html": (
                    "<p>Hello {{contact_name}},</p><p>Thank you for asking us to visit. Before we "
                    "set a date, how many children will be there, and is there room outside for a "
                    "fire engine to park?</p><p>Thank you,<br>Oakville Fire Department</p>"
                ),
            },
        )
        self.api.post("/events/settings/feedback-forms/starter", {})

    # -- requests ----------------------------------------------------------

    def request(
        self,
        days_ago: int,
        status: str = "submitted",
        owner: str | None = None,
        **fields,
    ) -> str:
        row = self.api.post(
            f"/event-requests/public?organization_id={self.org_id}",
            {"date_flexibility": "flexible", **fields},
        )
        request_id = str(pick(row, "request_id"))
        self.received[request_id] = self.ago(days_ago)
        if owner:
            self.api.patch(
                f"/event-requests/{request_id}/assign",
                {"assigned_to": self.users[owner]},
            )
        if status != "submitted":
            self.api.patch(
                f"/event-requests/{request_id}/status", {"status": "in_progress"}
            )
        return request_id

    @staticmethod
    def ago(days: int) -> datetime:
        return at(TODAY - timedelta(days=days), 9, 20)

    def comment(self, request_id: str, message: str) -> None:
        self.api.post(f"/event-requests/{request_id}/comments", {"message": message})

    def schedule(
        self,
        request_id: str,
        start: datetime,
        hours: float,
        location: str | None = None,
    ) -> str:
        self.api.patch(
            f"/event-requests/{request_id}/schedule",
            {
                "event_date": iso(start),
                "event_end_date": iso(start + timedelta(hours=hours)),
                "volunteer_setup_minutes": 30,
                "location_id": location,
                "create_calendar_event": True,
            },
        )
        return str(self.api.get(f"/event-requests/{request_id}")["event_id"])

    def open_requests(self) -> None:
        self.request(
            4,
            contact_name="Elena Ruiz",
            contact_email="eruiz@maplegrove.example.org",
            contact_phone="(203) 555-0141",
            organization_name="Maple Grove Elementary",
            outreach_type="fire_safety_demo",
            description=(
                "Our third grade is learning about community helpers. Could someone come and "
                "talk to the children about smoke alarms and what to do in a fire?"
            ),
            audience_size=24,
            age_group="Elementary",
            preferred_timeframe="Any morning in late January",
            date_flexibility="general_timeframe",
        )
        self.request(
            0,
            contact_name="Owen Pratt",
            contact_email="opratt@pack212.example.org",
            organization_name="Cub Scout Pack 212",
            outreach_type="station_tour",
            description="Eighteen Cub Scouts and their parents would love to see the station.",
            audience_size=18,
        )
        preschool = self.request(
            9,
            "in_progress",
            MANAGER,
            contact_name="Priya Anand",
            contact_email="panand@hollisstreet.example.org",
            contact_phone="(203) 555-0158",
            organization_name="Hollis Street School",
            outreach_type="fire_safety_demo",
            description="We would like a fire safety visit for our two second-grade classes.",
            audience_size=46,
            age_group="Elementary",
        )
        self.comment(
            preschool,
            "Called Priya. Friday, January 22 at 10:00 works for both classes. They can park us in the bus lane.",
        )
        ymca = self.request(
            6,
            "in_progress",
            "jpruitt",
            contact_name="Walter Finch",
            contact_email="wfinch@garden-club.example.org",
            organization_name="Oakville Garden Club",
            outreach_type="cpr_first_aid",
            description="A hands-only CPR evening for our members, about twenty people.",
            audience_size=20,
        )
        self.comment(ymca, "Walter is checking which evenings the hall is free.")
        library = self.request(
            20,
            "in_progress",
            MANAGER,
            contact_name="Nadia Brandt",
            contact_email="nbrandt@oakvillelibrary.example.org",
            organization_name="Oakville Community Library",
            outreach_type="fire_safety_demo",
            description="A fire safety story hour for families on a weekend morning.",
            audience_size=40,
        )
        # Five seats, three filled, one essential open. The calendar in episode 1
        # shows a day that needs people, a full day and a draft, so this Saturday,
        # the coat drive's Monday and the draft's Wednesday can never be one day.
        day = self.next_weekday(TODAY + timedelta(days=2), 5)
        event = self.schedule(library, at(day, 10), 1.5)
        self.open_sheet(
            f"/event-requests/{library}/staffing",
            [("educator", 2, True), ("demonstrator", 1, True), ("greeter", 2, False)],
        )
        self.volunteer(
            event,
            [("mwebb", "educator"), ("anovak", "educator"), ("bharlow", "greeter")],
        )
        fairview = self.request(
            17,
            "in_progress",
            MANAGER,
            contact_name="Colin Mercer",
            contact_email="cmercer@fairviewschool.example.org",
            contact_phone="(203) 555-0166",
            organization_name="Fairview School",
            outreach_type="fire_safety_demo",
            description="A visit for our third graders. They would be thrilled to see an engine.",
            audience_size=24,
            age_group="Elementary",
        )
        self.schedule(
            fairview, at(self.next_weekday(TODAY + timedelta(days=21), 3), 10), 1.5
        )
        rotary = self.request(
            30,
            "in_progress",
            "mwebb",
            contact_name="Helen Osgood",
            contact_email="hosgood@seniorcenter.example.org",
            organization_name="Oakville Senior Center",
            outreach_type="other",
            description="A talk about kitchen fires for our lunch group.",
            audience_size=35,
        )
        self.api.patch(
            f"/event-requests/{rotary}/postpone",
            {"reason": "The dining room floor is being replaced."},
        )
        declined = self.request(
            40,
            contact_name="Troy Bellamy",
            contact_email="tbellamy@bellamyautos.example.org",
            organization_name="Bellamy Autos",
            outreach_type="other",
            description="Could we have the ladder truck at our dealership's grand opening sale?",
        )
        self.api.patch(
            f"/event-requests/{declined}/status",
            {
                "status": "declined",
                "decline_reason": "We can't send apparatus to a sales event. We'd love to do a CPR class for your staff.",
            },
        )

    @staticmethod
    def next_weekday(day: date, weekday: int) -> date:
        return day + timedelta(days=(weekday - day.weekday()) % 7)

    def open_sheet(self, path: str, roles) -> None:
        self.api.post(
            path,
            {"roles": [{"role": r, "count": c, "essential": e} for r, c, e in roles]},
        )

    def volunteer(self, event_id: str, people) -> None:
        shift_id = pick(self.api.get(f"/events/{event_id}/staffing"), "shift_id")
        for username, role in people:
            self.api.post(
                f"/scheduling/shifts/{shift_id}/assignments",
                {"user_id": self.users[username], "outreach_role": role},
            )

    # -- events ------------------------------------------------------------

    def event(
        self,
        title: str,
        start: datetime,
        hours: float,
        kind: str = "public_education",
        **extra,
    ) -> str:
        row = self.api.post(
            "/events",
            {
                "title": title,
                "event_type": kind,
                "start_datetime": iso(start),
                "end_datetime": iso(start + timedelta(hours=hours)),
                "requires_rsvp": False,
                "is_mandatory": False,
                "send_reminders": False,
                "is_draft": False,
                **extra,
            },
        )
        return str(pick(row, "id"))

    def upcoming(self) -> None:
        coats = self.event(
            "Winter coat drive",
            at(self.next_weekday(TODAY + timedelta(days=2), 0), 17),
            3,
            "fundraiser",
            location="Apparatus Bay",
        )
        self.open_sheet(
            f"/events/{coats}/staffing",
            [("greeter", 2, True), ("setup_teardown", 1, False)],
        )
        self.volunteer(
            coats,
            [
                ("cmendes", "greeter"),
                ("dpark", "greeter"),
                ("ewalsh", "setup_teardown"),
            ],
        )
        self.event(
            "New Year home safety night",
            at(self.next_weekday(TODAY + timedelta(days=2), 2), 18),
            2,
            location="Training Room",
            is_draft=True,
        )
        template = self.api.post(
            "/apparatus-events/templates",
            {
                "name": "Engine at the winter market",
                "event_type": "public_education",
                "default_start_time": "17:00",
                "duration_minutes": 180,
                "location": "Town Green",
                "evoc_mode": "enforce",
                "units": [
                    {
                        "apparatus_id": self.apparatus["E-1"],
                        "seats": [
                            {
                                "name": "Driver",
                                "seat_type": "driver",
                                "count": 1,
                                "is_essential": True,
                            },
                            {
                                "name": "Crew",
                                "seat_type": "general",
                                "count": 2,
                                "is_essential": True,
                            },
                        ],
                    }
                ],
            },
        )
        first = self.next_weekday(TODAY + timedelta(days=8), 4)
        nights = self.api.post(
            f"/apparatus-events/templates/{pick(template, 'id')}/schedule",
            {
                "title": "Engine at the winter market",
                "nights": [
                    {
                        "start_datetime": iso(at(first + timedelta(days=7 * n), 17)),
                        "end_datetime": iso(at(first + timedelta(days=7 * n), 20)),
                        "location": "Town Green",
                    }
                    for n in range(3)
                ],
            },
        )
        for event_id, crew in zip(
            pick(nights, "event_ids"),
            (("tlindqvist", "anovak", "hsilva"), ("dokafor", "bharlow"), ()),
        ):
            board = self.api.get(f"/apparatus-events/events/{event_id}")
            seats = [s for unit in board["units"] for s in unit["seats"]]
            for seat, username in zip(seats, crew):
                self.api.put(
                    f"/apparatus-events/events/{event_id}/seats/{seat['id']}/assignment",
                    {"user_id": self.users[username]},
                )

    #: day-of-year fraction, title, type, crew, headcount, write-up, materials
    HISTORY = [
        ((1, 24), "Hands-only CPR class", "public_education", 2, 26, None, []),
        ((2, 21), "Pancake breakfast", "fundraiser", 6, 210, None, []),
        (
            (3, 14),
            "Smoke alarm install day",
            "public_education",
            5,
            64,
            None,
            [("Smoke alarms", 88)],
        ),
        ((4, 18), "Car seat check", "public_education", 3, 41, None, []),
        (
            (5, 22),
            "Touch-a-truck morning",
            "public_education",
            5,
            185,
            None,
            [("Junior firefighter helmets", 160)],
        ),
        (
            (6, 20),
            "Senior center safety talk",
            "public_education",
            2,
            37,
            None,
            [("Night lights", 35)],
        ),
        ((8, 4), "Block party on Alder Street", "public_education", 4, 130, None, []),
        ((9, 12), "Stop the Bleed class", "public_education", 2, 22, None, []),
        (
            (10, 10),
            "Open house",
            "public_education",
            9,
            312,
            "Our best turnout yet. The kitchen fire demonstration drew the biggest crowd. Next year: a second "
            "greeter at the bay door, and start the car seat check an hour earlier.",
            [("Coloring books", 200), ("Junior firefighter helmets", 180)],
        ),
        (
            (11, 7),
            "Smoke alarm install day, east side",
            "public_education",
            4,
            52,
            None,
            [("Smoke alarms", 71)],
        ),
    ]

    def history(self) -> None:
        crew_pool = [u for _f, _l, u, _r, _p in MEMBERS if u != MANAGER]
        self.past: dict[str, str] = {}
        for (month, day), title, kind, crew, headcount, note, materials in self.HISTORY:
            start = at(earlier_this_year(month, day), 10)
            event_id = self.event(
                title,
                start,
                3,
                kind,
                location="Off-site" if title != "Open house" else "Station 1",
            )
            self.past[title] = event_id
            self.attend(event_id, [MANAGER, *crew_pool[: crew - 1]], start, 3)
            self.api.put(
                f"/events/{event_id}/guest-headcount", {"guest_headcount": headcount}
            )
            self.api.put(
                f"/events/{event_id}/outreach-closeout",
                {
                    "outcome_note": note or f"Went well. {headcount} people came.",
                    "apparatus_ids": [self.apparatus["E-1"]],
                    "materials": [{"item": i, "quantity": q} for i, q in materials],
                    "photos": "consented",
                },
            )
            self.api.post(f"/events/{event_id}/finalize-attendance", {})

    def attend(self, event_id: str, usernames, start: datetime, hours: float) -> None:
        for username in usernames:
            user_id = self.users[username]
            self.api.post(
                f"/events/{event_id}/add-attendee",
                {"user_id": user_id, "status": "going", "checked_in": False},
            )
            self.api.patch(
                f"/events/{event_id}/rsvps/{user_id}/override",
                {
                    "override_check_in_at": iso(start),
                    "override_check_out_at": iso(start + timedelta(hours=hours)),
                },
            )

    #: contact, organization, type, when, audience, headcount, days taken, feedback
    VISITS = [
        (
            "Lena Brooks",
            "Bright Start Daycare",
            "station_tour",
            (3, 27),
            20,
            22,
            (5, "Every child got to sit in the engine.", None),
        ),
        (
            "Janet Ortiz",
            "Oakville Elementary",
            "fire_safety_demo",
            (10, 6),
            120,
            118,
            (4, "The escape plan game was a hit with every grade.", None),
        ),
        (
            "Dale Holt",
            "Holt Hardware",
            "cpr_first_aid",
            (10, 21),
            15,
            14,
            (5, "Clear, friendly, and on time.", None),
        ),
        (
            "Marion Feld",
            "Birchwood School",
            "fire_safety_demo",
            (12, 9),
            30,
            28,
            (
                2,
                "The children loved the engine.",
                "You arrived twenty minutes late, and the ones at the back could not hear.",
            ),
        ),
    ]

    def visits(self) -> None:
        for (
            contact,
            org,
            kind,
            (month, day),
            size,
            came,
            (rating, good, better),
        ) in self.VISITS:
            when = earlier_this_year(month, day)
            request_id = self.request(
                (TODAY - when).days + 24,
                "in_progress",
                MANAGER,
                contact_name=contact,
                contact_email=f"{contact.split()[0].lower()}@{org.split()[0].lower()}.example.org",
                contact_phone="(203) 555-0177",
                organization_name=org,
                outreach_type=kind,
                description="We would love a visit from the department.",
                audience_size=size,
            )
            start = at(when, 10)
            title = {
                "station_tour": "Station Tour",
                "fire_safety_demo": "Fire Safety Demo",
                "cpr_first_aid": "CPR Class",
            }[kind]
            event_id = self.event(f"{title} — {org}", start, 1.5, location=org)
            self.api.patch(
                f"/event-requests/{request_id}/status",
                {"status": "scheduled", "event_id": event_id},
            )
            self.attend(event_id, [MANAGER, "mwebb", "jpruitt"], start, 1.5)
            self.api.put(
                f"/events/{event_id}/guest-headcount", {"guest_headcount": came}
            )
            self.api.post(f"/events/{event_id}/finalize-attendance", {})
            token = self.api.get(f"/event-requests/{request_id}")["status_token"]
            form = self.api.get(f"/event-requests/status/{token}/feedback")
            answers = {}
            for field in form["fields"]:
                label = field["label"].lower()
                if "go?" in label:
                    answers[field["id"]] = str(rating)
                elif "well" in label:
                    answers[field["id"]] = good
                elif "better" in label and better:
                    answers[field["id"]] = better
            self.api.post(f"/event-requests/status/{token}/feedback", {"data": answers})
            self.finished[request_id] = start + timedelta(hours=26)

    def to_close_out(self) -> None:
        """The visit episode 10 closes out: over, attended, nothing recorded."""
        day = TODAY - timedelta(days=2)
        request_id = self.request(
            33,
            "in_progress",
            MANAGER,
            contact_name="Simone Achebe",
            contact_email="sachebe@littleacorns.example.org",
            organization_name="Little Acorns Preschool",
            outreach_type="station_tour",
            description="A station tour for our four- and five-year-olds.",
            audience_size=20,
        )
        start = at(day, 10)
        event_id = self.event(
            "Station Tour — Little Acorns Preschool",
            start,
            1.5,
            location_id=self.rooms["Apparatus Bay"],
        )
        self.api.patch(
            f"/event-requests/{request_id}/status",
            {"status": "scheduled", "event_id": event_id},
        )
        self.attend(event_id, [MANAGER, "mwebb", "cmendes", "tlindqvist"], start, 1.5)

    # -- prevention work and goals ----------------------------------------

    #: (month, day), type code, counts by measure code, ZIP, members
    CRR = [
        (
            (1, 12),
            "smoke_alarm_install",
            {"alarms_installed": 14, "homes": 6},
            "06779",
            ("mwebb", "jpruitt"),
        ),
        ((1, 24), "hands_only_cpr", {"people_trained": 26}, "06779", ()),
        (
            (2, 9),
            "co_alarm_install",
            {"alarms_installed": 9, "homes": 9},
            "06795",
            ("mwebb",),
        ),
        (
            (3, 14),
            "smoke_alarm_install",
            {"alarms_installed": 88, "homes": 31},
            "06779",
            ("jpruitt", "anovak"),
        ),
        (
            (4, 18),
            "car_seat_inspection",
            {"seats_inspected": 34, "seats_installed": 21},
            "06795",
            ("cmendes",),
        ),
        ((5, 5), "home_safety_survey", {"homes_surveyed": 12}, "06787", ("mwebb",)),
        ((6, 20), "fall_prevention", {"people_reached": 37}, "06779", ("jpruitt",)),
        (
            (7, 16),
            "smoke_alarm_install",
            {"alarms_installed": 19, "homes": 8},
            "06708",
            ("mwebb", "dpark"),
        ),
        ((9, 12), "stop_the_bleed", {"people_trained": 22}, "06795", ()),
        (
            (10, 6),
            "school_program",
            {"students_reached": 118, "classes": 5},
            "06779",
            ("anovak",),
        ),
        ((10, 10), "extinguisher_training", {"people_trained": 74}, "06779", ()),
        (
            (11, 7),
            "smoke_alarm_install",
            {"alarms_installed": 71, "homes": 27},
            "06708",
            ("jpruitt", "bharlow"),
        ),
        ((11, 19), "home_safety_survey", {"homes_surveyed": 9}, "06795", ("mwebb",)),
        (
            (12, 3),
            "smoke_alarm_install",
            {"alarms_installed": 11, "homes": 5},
            "06787",
            ("mwebb", "ewalsh"),
        ),
        ((12, 12), "fall_prevention", {"people_reached": 16}, "06779", ("jpruitt",)),
    ]

    def prevention(self) -> None:
        catalogue = self.api.get("/crr/catalogue")
        types = {t["code"]: t for t in catalogue["activity_types"]}
        for (month, day), code, counts, zip_code, people in self.CRR:
            kind = types[code]
            measures = {m["code"]: m["id"] for m in kind["measures"]}
            self.api.post(
                "/crr/activities",
                {
                    "activity_type_id": kind["id"],
                    "occurred_at": iso(at(earlier_this_year(month, day), 14)),
                    "counts": {measures[c]: n for c, n in counts.items()},
                    "zip_code": zip_code,
                    "members": {self.users[u]: 120 for u in people},
                },
            )
        for metric, target in (("events_held", 18), ("people_reached", 1200)):
            self.api.post(
                "/outreach-goals",
                {"year": YEAR, "target": target, "outreach_metric": metric},
            )

    def apply_backdates(self) -> None:
        with database() as connection, connection.cursor() as cursor:
            # Attendance entered today for events held all year reads as this
            # week's sign-ups; date each sign-up at its event instead.
            cursor.execute(
                "UPDATE event_rsvps r JOIN events e ON e.id = r.event_id "
                "SET r.responded_at = e.start_datetime WHERE e.start_datetime < UTC_TIMESTAMP()"
            )
            # A date in the past cannot be scheduled through the API.
            cursor.execute(
                "UPDATE event_requests r JOIN events e ON e.id = r.event_id "
                "SET r.event_date = e.start_datetime, r.event_end_date = e.end_datetime "
                "WHERE r.event_date IS NULL"
            )
            for request_id, received in self.received.items():
                cursor.execute(
                    "UPDATE event_requests SET created_at = %s WHERE id = %s",
                    (naive(received), request_id),
                )
                until = self.finished.get(
                    request_id, datetime.now(timezone.utc) - timedelta(hours=3)
                )
                cursor.execute(
                    "UPDATE event_request_feedback SET submitted_at = %s WHERE request_id = %s",
                    (naive(until), request_id),
                )
                # The steps keep their order, spread from arrival to the last one.
                cursor.execute(
                    "SELECT id FROM event_request_activity WHERE request_id = %s "
                    "ORDER BY old_status IS NOT NULL OR action <> 'submitted', created_at",
                    (request_id,),
                )
                steps = [row[0] for row in cursor.fetchall()]
                gap = min(
                    (until - received) / max(len(steps) - 1, 1),
                    timedelta(days=5, hours=3),
                )
                for index, step in enumerate(steps):
                    cursor.execute(
                        "UPDATE event_request_activity SET created_at = %s WHERE id = %s",
                        (naive(received + gap * index), step),
                    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base-url", default="http://localhost:3001")
    base_url = parser.parse_args().base_url
    api = Api(base_url)
    api.login()
    seeder = Seeder(api, base_url)
    for step in (
        seeder.modules_and_people,
        seeder.places_and_apparatus,
        seeder.settings,
        seeder.become_the_coordinator,
        seeder.open_requests,
        seeder.upcoming,
        seeder.history,
        seeder.visits,
        seeder.to_close_out,
        seeder.prevention,
        seeder.apply_backdates,
    ):
        print(f"==> {step.__name__}", flush=True)
        step()


if __name__ == "__main__":
    main()
