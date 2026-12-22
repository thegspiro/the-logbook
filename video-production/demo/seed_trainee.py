#!/usr/bin/env python3
"""Fill a demo department with one driver candidate's autumn, for guide 09-06.

"A Trainee's Journey" follows Jamie Ortiz from the last class of a driver
program to the driver's seat, and is filmed from API answers recorded once and
replayed on every render (lib/replay.ts). This makes the department those
answers come from. Everyone here is invented. A render needs none of it.

To record the answers again, when a screen in the guide starts asking for
something new or the capture takes a different path:

1. Bring up a throwaway database, a backend on port 3001 and the frontend's dev
   server, and run bootstrap_demo.py, as scripts/screenshots/README.md says.
   The story runs from September to December and everything in it is done on
   the day it happened, so start the backend under libfaketime with
   FAKETIME_TIMESTAMP_FILE set to a file that holds "+0s", FAKETIME_NO_CACHE=1,
   and VIDEO_BACKEND_CLOCK naming the same file in the shell used below.
2. Run this with no arguments. It needs the backend's packages and DB_*
   settings, and SCREENSHOT_ADMIN_PASSWORD. Dump the database then: the
   capture changes it, so a second try starts from the dump.
3. Run the capture with VIDEO_RECORD_API=1 and VIDEO_DRY_RUN=1, which writes
   api.json and the stills without needing the narration. Between scenes it
   calls this again, through VIDEO_BACKEND_PYTHON, to do what happens off
   camera and to move the backend's clock to the next scene's day:

    python3 video-production/demo/seed_trainee.py --scene saturdays --at 2026-12-05T10
"""

import argparse
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "screenshots"))

from seed_demo_data import Api, items, pick  # noqa: E402

TZ = ZoneInfo("America/New_York")
YEAR = 2026

TRAINEE = "jortiz"
TRAINER = "cmorgan"
CAPTAIN = "rcastillo"
TRAINING_OFFICER = "awhitfield"
#: first, last, username, rank, position
MEMBERS = [
    ("Jamie", "Ortiz", TRAINEE, "firefighter", None),
    ("Casey", "Morgan", TRAINER, "engineer", None),
    ("Robin", "Castillo", CAPTAIN, "captain", None),
    ("Avery", "Whitfield", TRAINING_OFFICER, "firefighter", "training_officer"),
    ("Sam", "Okafor", "sokafor", "firefighter", None),
    ("Lee", "Nakamura", "lnakamura", "firefighter", None),
    ("Riley", "Thompson", "rthompson", "firefighter", None),
]
CLASSES = [
    ("Driver/Operator Class 1: Vehicle Dynamics", 10, 3),
    ("Driver/Operator Class 2: Road Laws and Response", 10, 10),
    ("Driver/Operator Class 3: Pump Theory", 10, 17),
    ("Driver/Operator Class 4: Hydraulics", 10, 24),
]
#: The written exam, taken online: question, choices, the right one.
EXAM = [
    (
        "Before backing the engine at a scene, what comes first?",
        ("Post a spotter where you can see them", "Sound the horn once", "Back up slowly"),
    ),
    (
        "You lose sight of your spotter while backing. What do you do?",
        ("Stop until you can see them again", "Slow down", "Ask over the radio"),
    ),
    (
        "What is a pump tested against each year?",
        ("Its rated capacity", "The nearest hydrant", "The length of the hose bed"),
    ),
    (
        "Water flows through 200 feet of hose. What does a longer line add?",
        ("More friction loss", "Less friction loss", "Nothing"),
    ),
    (
        "When may the engine move with a member standing on it?",
        ("Never", "Below ten miles an hour", "Inside the station"),
    ),
]
SATURDAYS = [(11, 7), (11, 14), (11, 21), (11, 28), (12, 12)]
CREW = [
    (CAPTAIN, "officer"),
    (TRAINER, "driver"),
    ("sokafor", "firefighter"),
]
#: Holds the other firefighter's seat on the last Saturday, when nobody is training.
FOURTH = ("lnakamura", "firefighter")
#: Engine 2 has four seats and no more, so a trainee uses one of the crew's.
SEATS = ["officer", "driver", "firefighter", "firefighter"]
#: The training shifts after the first, which is on camera: day, calls by type,
#: rating, what the captain wrote.
LATER_SHIFTS = [
    (14, {"ems": 2, "alarm": 1}, 4, "Called every intersection out loud."),
    (21, {"ems": 2}, 4, "Took the pump panel through a full drill."),
    (28, {"fire": 1, "ems": 2}, 5, "Knew the next step before being asked, all shift."),
]
PROGRAM = {
    "program": {
        "name": "Driver/Operator Program",
        "description": "Classes first, then supervised shifts beside a driver trainer.",
        "code": "DO-1",
        "target_position": "driver",
        "structure_type": "phases",
        "time_limit_days": 180,
    },
    "phases": [
        {
            "phase_number": 1,
            "name": "Classroom",
            "description": "Four classes and the written exam.",
            "requirements": [
                {
                    "name": "Driver/Operator Classes",
                    "description": "Four Saturday classes of four hours each.",
                    "requirement_type": "hours",
                    "required_hours": 16,
                },
                {
                    "name": "Written Exam",
                    "description": "Road laws, pump theory and hydraulics.",
                    "requirement_type": "knowledge_test",
                    "passing_score": 80,
                },
            ],
        },
        {
            "phase_number": 2,
            "name": "Training Shifts",
            "description": "Ride the training seat beside a driver trainer.",
            "requires_manual_advancement": True,
            "requirements": [
                {
                    "name": "Training Shifts Completed",
                    "description": "Four shifts with a driver trainer at the wheel.",
                    "requirement_type": "shifts",
                    "required_shifts": 4,
                },
                {
                    "name": "Emergency Responses",
                    "description": "Ten calls run on those shifts.",
                    "requirement_type": "calls",
                    "required_calls": 10,
                },
            ],
        },
        {
            "phase_number": 3,
            "name": "Final Sign-Off",
            "description": "The road test, signed by a training officer.",
            "requirements": [
                {
                    "name": "Road Test",
                    "description": "Road course, backing and pump operation.",
                    "requirement_type": "skills_evaluation",
                }
            ],
        },
    ],
}


def at(month: int, day: int, hour: int, minute: int = 0) -> datetime:
    return datetime(YEAR, month, day, hour, minute, tzinfo=TZ)


def iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat()


def set_clock(moment: datetime) -> None:
    """Move the backend to `moment`. libfaketime reads the file on every call."""
    offset = round(moment.timestamp() - time.time())
    Path(os.environ["VIDEO_BACKEND_CLOCK"]).write_text(
        f"{offset:+d}s\n", encoding="utf-8"
    )


def skip_password_change() -> None:
    """An account an administrator makes must choose its own password at first
    sign-in, which is not what this video is about."""
    import pymysql

    with pymysql.connect(
        host=os.environ["DB_HOST"],
        port=int(os.environ.get("DB_PORT", "3306")),
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        database=os.environ["DB_NAME"],
        autocommit=True,
    ) as connection, connection.cursor() as cursor:
        cursor.execute("UPDATE users SET must_change_password = 0")


class Seeder:
    def __init__(self, base_url: str) -> None:
        self.base_url = base_url
        self.users: dict[str, str] = {}
        self.ids: dict[str, str] = {}

    def sign_in(self, username: str) -> Api:
        """A fresh session: moving the clock ends the one before."""
        api = Api(self.base_url)
        api.login_as(username, os.environ["SCREENSHOT_ADMIN_PASSWORD"])
        return api

    def department(self) -> None:
        set_clock(at(9, 14, 9))
        chief = self.sign_in("chief")
        roles = {p["slug"]: p["id"] for p in items(chief.get("/roles"), "roles")}
        for index, (first, last, username, rank, position) in enumerate(MEMBERS):
            row = chief.post(
                "/users",
                {
                    "username": username,
                    "email": f"{username}@oakvillefd.example.org",
                    "first_name": first,
                    "last_name": last,
                    "membership_number": f"{index + 101}",
                    "rank": rank,
                    "hire_date": f"{2014 + index}-03-14",
                    "send_welcome_email": False,
                    "password": os.environ["SCREENSHOT_ADMIN_PASSWORD"],
                    "role_ids": [roles["member"]]
                    + ([roles[position]] if position else []),
                },
            )
            self.users[username] = str(pick(row, "id"))
        skip_password_change()
        chief.call(
            "PUT",
            f"/users/{self.users[TRAINER]}/qualifications/driver_trainer",
            {"granted_on": f"{YEAR - 1}-05-02"},
        )
        settings = chief.get("/scheduling/settings")
        # The captain types how many calls the shift ran, at close-out.
        tracking = {**(settings.get("call_tracking") or {}), "mode": "count_only"}
        chief.call(
            "PUT", "/scheduling/settings", {**settings, "call_tracking": tracking}
        )
        # This department has a training officer read each report before it counts.
        chief.call(
            "PUT", "/training/module-config/config", {"report_review_required": True}
        )
        station = items(chief.get("/locations"), "locations")[0]
        types = {
            str(pick(t, "code")): t["id"]
            for t in items(chief.get("/apparatus/types"), "types")
        }
        statuses = items(chief.get("/apparatus/statuses"), "statuses")
        engine = chief.post(
            "/apparatus",
            {
                "unitNumber": "E-2",
                "name": "Engine 2",
                "apparatusTypeId": types["engine"],
                "statusId": next(
                    s["id"] for s in statuses if "in_service" in str(pick(s, "code"))
                ),
                "year": 2021,
                "make": "Pierce",
                "model": "Enforcer",
                "primaryStationId": station["id"],
                "seatingCapacity": len(SEATS),
                "minStaffing": 4,
            },
        )
        self.ids["engine"] = str(pick(engine, "id"))

    def program(self) -> None:
        set_clock(at(9, 21, 10))
        officer = self.sign_in(TRAINING_OFFICER)
        program = officer.post("/training/programs/programs/build", PROGRAM)
        program_id = self.ids["program"] = str(pick(program, "id"))
        for username in (TRAINEE, "rthompson"):
            officer.post(
                "/training/programs/enrollments",
                {"user_id": self.users[username], "program_id": program_id},
            )
        rows = officer.get(f"/training/programs/programs/{program_id}/requirements")
        classes = next(
            r for r in rows if r["requirement"]["name"] == "Driver/Operator Classes"
        )
        for title, month, day in CLASSES:
            officer.post(
                "/training/sessions",
                {
                    "title": title,
                    "course_name": title,
                    "location": "Station 1 Training Room",
                    "start_datetime": iso(at(month, day, 9)),
                    "end_datetime": iso(at(month, day, 13)),
                    "require_checkout": False,
                    "training_type": "continuing_education",
                    "credit_hours": 4,
                    "instructor": "Casey Morgan",
                    "program_id": program_id,
                    "phase_id": classes["phase_id"],
                    "requirement_id": classes["requirement_id"],
                },
            )
        self.exam(officer, rows)

    def exam(self, officer: Api, rows: list) -> None:
        """The knowledge test whose score completes the Written Exam."""
        test = officer.post(
            "/training/knowledge-tests",
            {
                "name": "Driver/Operator Written Exam",
                "description": "Road laws, pump theory and hydraulics.",
                "requirement_ids": [
                    next(
                        r["requirement_id"]
                        for r in rows
                        if r["requirement"]["name"] == "Written Exam"
                    )
                ],
                "passing_score": 80,
                "time_limit_minutes": 30,
                "shuffle_questions": False,
            },
        )
        for order, (prompt, choices) in enumerate(EXAM):
            officer.post(
                f"/training/knowledge-tests/{test['id']}/questions",
                {
                    "prompt": prompt,
                    "question_type": "single_choice",
                    "sort_order": order,
                    # The right answer is not always the first on the page.
                    "options": [
                        {"text": text, "correct": text == choices[0]}
                        for text in choices[order % 3 :] + choices[: order % 3]
                    ],
                },
            )
        officer.call(
            "PATCH", f"/training/knowledge-tests/{test['id']}", {"status": "published"}
        )

    def classes(self) -> None:
        """The first three are finalized; the fourth is, on camera."""
        for index, (title, month, day) in enumerate(CLASSES):
            set_clock(at(month, day, 9))
            officer = self.sign_in(TRAINING_OFFICER)
            event = next(
                e
                for e in items(officer.get("/events?limit=100"), "events")
                if e["title"] == title
            )
            for username in (TRAINEE, "rthompson"):
                officer.post(
                    f"/events/{event['id']}/check-in", {"user_id": self.users[username]}
                )
            set_clock(at(month, day, 13, 10))
            if index < 3:
                officer = self.sign_in(TRAINING_OFFICER)
                officer.post(f"/events/{event['id']}/finalize-attendance", {})

    def shifts(self) -> None:
        """Engine 2's Saturdays: four to train on, and one to drive.

        Casey drives the first four, which leave a firefighter's seat open for
        a trainee to use. The last has its driver's seat open, for whoever has
        earned it by then.
        """
        captain = self.sign_in(CAPTAIN)
        for month, day in SATURDAYS:
            shift = captain.post(
                "/scheduling/shifts",
                {
                    "shift_date": f"{YEAR}-{month:02d}-{day:02d}",
                    "start_time": iso(at(month, day, 7)),
                    "end_time": iso(at(month, day, 19)),
                    "apparatus_id": self.ids["engine"],
                    "shift_officer_id": self.users[CAPTAIN],
                    "positions": [
                        {"position": seat, "required": True}
                        for seat in SEATS
                    ],
                    "min_staffing": 4,
                },
            )
            last = (month, day) == SATURDAYS[-1]
            for username, seat in CREW + ([FOURTH] if last else []):
                # Making the captain the shift officer seated them already.
                if username == CAPTAIN:
                    continue
                if username == TRAINER and last:
                    continue
                captain.post(
                    f"/scheduling/shifts/{shift['id']}/assignments",
                    {"user_id": self.users[username], "position": seat},
                )

    def shift_on(self, api: Api, month: int, day: int) -> str:
        date = f"{YEAR}-{month:02d}-{day:02d}"
        rows = api.get(f"/scheduling/shifts?start_date={date}&end_date={date}")
        return str(pick(items(rows, "shifts")[0], "id"))

    def duty(self, month: int, day: int) -> str:
        """The crew and the trainee check in at seven and out at seven."""
        shift = ""
        for hour, verb in ((7, "check-in"), (19, "check-out")):
            # A minute past, so a rounded offset cannot read as 6:59.
            set_clock(at(month, day, hour, 1))
            for username in [name for name, _ in CREW] + [TRAINEE]:
                member = self.sign_in(username)
                shift = shift or self.shift_on(member, month, day)
                member.post(f"/scheduling/shifts/{shift}/{verb}", {})
        return shift

    def first_shift(self) -> None:
        """The day of the shift the video closes out."""
        self.duty(*SATURDAYS[0])

    def saturdays(self) -> None:
        """The other three training shifts, worked and approved like the first."""
        set_clock(at(11, 9, 19))
        captain, trainee = self.sign_in(CAPTAIN), self.sign_in(TRAINEE)
        for day, *_ in LATER_SHIFTS:
            shift = self.shift_on(captain, 11, day)
            captain.call(
                "PUT",
                f"/scheduling/shifts/{shift}/training-seats",
                {
                    "positions": [
                        {"position": "driver", "in_place_of": "firefighter"}
                    ]
                },
            )
            trainee.post(
                f"/scheduling/shifts/{shift}/signup", {"position": "training:driver"}
            )
        for day, calls, rating, narrative in LATER_SHIFTS:
            shift = self.duty(11, day)
            captain = self.sign_in(CAPTAIN)
            captain.post(
                f"/scheduling/shifts/{shift}/finalize",
                {
                    "reported_call_count": sum(calls.values()),
                    "reported_call_types": calls,
                },
            )
            draft = captain.get("/training/shift-reports/drafts")[0]
            captain.call(
                "PUT",
                f"/training/shift-reports/{draft['id']}",
                {
                    "performance_rating": rating,
                    "officer_narrative": narrative,
                    "review_status": "approved",
                },
            )
            self.sign_in(TRAINING_OFFICER).post(
                f"/training/shift-reports/{draft['id']}/review",
                {"review_status": "approved"},
            )

    def department_and_story(self) -> None:
        """Everything up to the first scene."""
        self.department()
        self.program()
        self.classes()
        self.shifts()


#: What some scenes need done before them. The rest only move the clock.
SCENES = {
    "start": Seeder.department_and_story,
    "first-shift": Seeder.first_shift,
    "saturdays": Seeder.saturdays,
}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://127.0.0.1:3001")
    parser.add_argument("--scene", choices=SCENES)
    parser.add_argument(
        "--at",
        type=datetime.fromisoformat,
        help="then leave the backend's clock here, in New York time",
    )
    args = parser.parse_args()
    seeder = Seeder(args.base_url)
    if args.scene or not args.at:
        SCENES[args.scene or "start"](seeder)
    if args.at:
        set_clock(args.at.replace(tzinfo=TZ))


if __name__ == "__main__":
    main()
