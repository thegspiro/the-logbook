#!/usr/bin/env python3
"""Fill a demo department with tests and test results, for the testing guides.

The Knowledge and Skills Tests series (Script 27) is filmed from recorded API
answers (see lib/replay.ts), and this is the department those answers come
from. Run it only to record them again, against a database that
scripts/screenshots/bootstrap_demo.py has just set up, one stage after another,
keeping a dump of the database after each:

    python3 video-production/demo/seed_testing.py --stage people
    python3 video-production/demo/seed_testing.py --stage ladders
    python3 video-production/demo/seed_testing.py --stage written
    python3 video-production/demo/seed_testing.py --stage scba
    python3 video-production/demo/seed_testing.py --stage finished

"people" is where the two videos about making a test begin. "ladders" holds the
finished ladder test and skill sheet, for the start-to-finish video, and
"written" is the same once the recruit has passed it, for the phone video.
"scba" is the morning of Test Day, and "finished" is the department on Audit
Day.

Everyone and everything here is invented. What the API can do it does; the
direct SQL updates only move timestamps into the past, which the API rightly
refuses to do. They use the same DB_* environment variables the backend does.
"""

import argparse
import os
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "screenshots"))

from seed_demo_data import Api, items, pick  # noqa: E402

TODAY = datetime.now(ZoneInfo("America/New_York")).date()

OFFICER = "rcastillo"
RECRUIT = "tmarsh"
EXAMINER = "wbrennan"
CHIEF = "chief"

#: first name, last name, username, rank, position, years of service
MEMBERS = [
    ("Renee", "Castillo", OFFICER, "captain", "training_officer", 14),
    ("Theo", "Marsh", RECRUIT, "firefighter", None, 0),
    ("Walt", "Brennan", EXAMINER, "engineer", None, 16),
    ("Imani", "Cole", "icole", "lieutenant", None, 11),
    ("Grace", "Tanaka", "gtanaka", "firefighter", None, 6),
    ("Ben", "Harlow", "bharlow", "firefighter", None, 5),
    ("Alice", "Novak", "anovak", "firefighter", None, 3),
]

CATEGORIES = [
    ("Fire Suppression", "FIRE", "#B91C1C"),
    ("Emergency Medical", "EMS", "#1D4ED8"),
    ("Driver/Operator", "DRIVER", "#0E7490"),
]

#: name, code, type, hours, category, months it lasts, qualification it grants
COURSES = [
    ("CPR / BLS Provider", "BLS", "certification", 4, "Emergency Medical", 24, None),
    ("Firefighter I", "FF1", "certification", 160, "Fire Suppression", None, None),
    (
        "Pump Operations",
        "PUMP",
        "certification",
        40,
        "Driver/Operator",
        36,
        "driver_operator",
    ),
    (
        "Company Drill",
        "DRILL",
        "continuing_education",
        3,
        "Fire Suppression",
        None,
        None,
    ),
]

PROGRAM = "Recruit Firefighter Program"
WRITTEN_LADDERS = "Ladders Written Test"
LADDER_RAISE = "24-Foot Ladder Raise"
WRITTEN_SCBA = "SCBA Written Test"
SCBA_DONNING = "SCBA Donning"
PUMP_SHEET = "Engine 1 Pump Panel"

PHASES = [
    (
        "Ground Ladders",
        [
            {
                "name": WRITTEN_LADDERS,
                "requirement_type": "knowledge_test",
                "passing_score": 80,
                "max_attempts": 3,
            },
            {"name": LADDER_RAISE, "requirement_type": "skills_evaluation"},
        ],
    ),
    (
        "Breathing Apparatus",
        [
            {
                "name": WRITTEN_SCBA,
                "requirement_type": "knowledge_test",
                "passing_score": 80,
                "max_attempts": 3,
            },
            {"name": SCBA_DONNING, "requirement_type": "skills_evaluation"},
        ],
    ),
    (
        "Live Fire",
        [
            {
                "name": "Live Fire Training",
                "requirement_type": "hours",
                "required_hours": 16,
            }
        ],
    ),
]


def options(*choices: str) -> list[dict]:
    """The first choice is the right one; members see them shuffled."""
    return [{"text": text, "correct": n == 0} for n, text in enumerate(choices)]


def true_false(answer: bool) -> list[dict]:
    return [
        {"text": "True", "correct": answer},
        {"text": "False", "correct": not answer},
    ]


#: The ladder bank. The first two are the ones Episode 1 writes on camera.
LADDER_QUESTIONS = [
    {
        "question_type": "single_choice",
        "prompt": "What climbing angle do you set a ground ladder to?",
        "options": options("About 75 degrees", "About 60 degrees", "About 45 degrees"),
        "explanation": "Close to 75 degrees: a quarter of the working height out from the wall.",
    },
    {
        "question_type": "ordering",
        "prompt": "Put the steps of a ladder raise in order.",
        "points": 4,
        "config": {
            "items": [
                {"id": "wires", "text": "Check overhead for wires"},
                {"id": "vertical", "text": "Raise it to vertical"},
                {"id": "fly", "text": "Extend the fly and lock it"},
                {"id": "lower", "text": "Lower it into the building"},
            ]
        },
    },
    {
        "question_type": "numeric",
        "prompt": "Your ladder reaches 20 feet up the wall. How far from the wall do you set the butt?",
        "config": {"answer": 5, "tolerance": 0.5, "unit": "ft"},
        "explanation": "A quarter of the working height: 20 divided by 4 is 5 feet.",
    },
    {
        "question_type": "true_false",
        "prompt": "You look for overhead wires before you raise any ladder.",
        "options": true_false(True),
    },
    {
        "question_type": "multiple_choice",
        "prompt": "Which two keep a ladder from slipping while somebody climbs?",
        "options": [
            {"text": "A firefighter heeling it", "correct": True},
            {"text": "Tying it off", "correct": True},
            {"text": "Leaving the fly unlocked", "correct": False},
            {"text": "Setting it flatter", "correct": False},
        ],
    },
    {
        "question_type": "single_choice",
        "prompt": "Who gives the commands during a two-person raise?",
        "options": options(
            "The firefighter at the heel", "Whoever is taller", "Nobody, it is silent"
        ),
    },
]

#: The question that belongs to this test alone, and needs an officer.
LADDER_WRITTEN_ANSWER = {
    "question_type": "open_ended",
    "prompt": "You are laddering a second-floor window for a rescue. Where do you put the tip, and why?",
    "points": 4,
    "config": {
        "max_length": 600,
        "rubric": "2 points: tip at or just below the sill.\n2 points: says why. The window stays clear, so a victim can come straight out onto the ladder.",
    },
}

SCBA_QUESTIONS = [
    {
        "question_type": "single_choice",
        "prompt": "Your low-air alarm sounds inside. What do you do first?",
        "options": options(
            "Tell your partner and head out together",
            "Finish the room you are in",
            "Take off the mask to save air",
        ),
    },
    {
        "question_type": "true_false",
        "prompt": "You check the cylinder gauge before you put the pack on.",
        "options": true_false(True),
    },
    {
        "question_type": "matching",
        "prompt": "Match each part to what it does.",
        "points": 3,
        "config": {
            "premises": [
                {"id": "regulator", "text": "Regulator"},
                {"id": "pass", "text": "PASS device"},
                {"id": "gauge", "text": "Shoulder gauge"},
            ],
            "responses": [
                {"id": "feeds", "text": "Feeds air to the mask"},
                {"id": "sounds", "text": "Sounds if you stop moving"},
                {"id": "shows", "text": "Shows how much air is left"},
            ],
            "pairs": {"regulator": "feeds", "pass": "sounds", "gauge": "shows"},
        },
    },
    {
        "question_type": "single_choice",
        "prompt": "How do you know the mask is sealed?",
        "options": options(
            "Cover the opening, breathe in, and it pulls to your face",
            "It feels tight",
            "You can hear air",
        ),
    },
]


def passfail(label: str, critical: bool = False) -> dict:
    return {"label": label, "type": "pass_fail", "required": critical}


def score(label: str, points: int, passing: int | None = None) -> dict:
    step = {"label": label, "type": "score", "max_score": points}
    if passing is not None:
        step |= {"passing_score": passing, "required": True}
    return step


LADDER_SHEET = [
    (
        "Before the raise",
        [
            {
                "label": "Read to the candidate",
                "type": "statement",
                "statement_text": "Raise this 24-foot ladder to the second-floor window, with your partner heeling. Tell me what you are checking as you go.",
            },
            passfail("Checks overhead for wires", True),
            {
                "label": "Checks the ladder",
                "type": "checklist",
                "checklist_items": ["Rungs", "Halyard", "Pawls"],
            },
        ],
    ),
    (
        "The raise",
        [
            score("Keeps control of the ladder", 5, 3),
            score("Gives clear commands", 5),
            passfail("Locks the fly before lowering in", True),
            {
                "label": "Ladder in place",
                "type": "time_limit",
                "time_limit_seconds": 90,
            },
        ],
    ),
    (
        "Ready to climb",
        [
            score("Sets the climbing angle", 5),
            passfail("Ladder is heeled or tied off", True),
        ],
    ),
]

DONNING_SHEET = [
    (
        "Checks",
        [
            passfail("Checks the cylinder gauge", True),
            score("Straps and mask ready", 5),
        ],
    ),
    (
        "Donning",
        [
            score("Pack on and straps tight", 5),
            passfail("Mask sealed, no skin showing", True),
            {
                "label": "On air",
                "type": "time_limit",
                "time_limit_seconds": 60,
                "required": True,
            },
        ],
    ),
]

PUMP_SHEET_SECTIONS = [
    (
        "At the hydrant",
        [
            passfail("Chocks the wheels", True),
            score("Makes the hydrant connection", 10, 7),
        ],
    ),
    (
        "At the panel",
        [
            passfail("Engages the pump", True),
            score("Holds the target pressure", 10, 7),
            score("Watches the gauges throughout", 10),
        ],
    ),
]


def ago(days: int) -> date:
    return TODAY - timedelta(days=days)


def check_database() -> None:
    """Stop before the first API write if the direct updates could not follow."""
    needed = ("DB_HOST", "DB_USER", "DB_PASSWORD", "DB_NAME")
    missing = [name for name in needed if name not in os.environ]
    if missing:
        raise SystemExit(
            f"export {', '.join(missing)} first: the backend's own .env is not read"
        )
    database().close()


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


class Seeder:
    def __init__(self, base_url: str) -> None:
        self.base_url = base_url
        self.api = Api(base_url)
        self.users: dict[str, str] = {}

    def sign_in(self, username: str) -> Api:
        api = Api(self.base_url)
        api.login_as(username, os.environ["SCREENSHOT_ADMIN_PASSWORD"])
        return api

    def find_people(self) -> None:
        self.api.login()
        self.users = {
            u["username"]: str(u["id"])
            for u in items(self.api.get("/users?limit=200"), "users")
        }
        self.officer = self.sign_in(OFFICER)

    # -- stage one: people, the program and a year of training --------------

    def people(self) -> None:
        self.api.login()
        flags = self.api.get("/organization/modules")["module_settings"]
        self.api.patch(
            "/organization/modules", {key: True for key in flags if key != "testing"}
        )
        positions = {p["slug"]: p["id"] for p in items(self.api.get("/roles"), "roles")}
        for index, (first, last, username, rank, position, years) in enumerate(MEMBERS):
            self.api.post(
                "/users",
                {
                    "username": username,
                    "email": f"{username}@oakvillefd.example.org",
                    "first_name": first,
                    "last_name": last,
                    "membership_number": f"{index + 101}",
                    "phone": f"(203) 555-01{index + 10}",
                    "rank": rank,
                    "hire_date": str(ago(years * 365 + 45)),
                    "send_welcome_email": False,
                    "password": os.environ["SCREENSHOT_ADMIN_PASSWORD"],
                    "role_ids": [positions["member"]]
                    + ([positions[position]] if position else []),
                },
            )
        with database() as connection, connection.cursor() as cursor:
            # An account an administrator makes must choose its own password at
            # first sign-in, which is not what these videos are about.
            cursor.execute("UPDATE users SET must_change_password = 0")

    def courses(self) -> None:
        kinds = {
            name: self.officer.post(
                "/training/categories", {"name": name, "code": code, "color": color}
            )["id"]
            for name, code, color in CATEGORIES
        }
        self.catalog = {}
        for name, code, kind, hours, category, months, grants in COURSES:
            self.catalog[name] = self.api.post(
                "/training/courses",
                {
                    "name": name,
                    "code": code,
                    "training_type": kind,
                    "duration_hours": hours,
                    "credit_hours": hours,
                    "category_ids": [kinds[category]],
                    "expiration_months": months,
                    "grants_qualification": grants,
                },
            )
        for name, kind, frequency, extra in (
            ("Annual Training Hours", "hours", "annual", {"required_hours": 24}),
            (
                "CPR Card",
                "certification",
                "biannual",
                {"required_courses": [str(self.catalog["CPR / BLS Provider"]["id"])]},
            ),
        ):
            self.officer.post(
                "/training/requirements",
                {
                    "name": name,
                    "requirement_type": kind,
                    "frequency": frequency,
                    "applies_to_all": True,
                    "source": "department",
                    **extra,
                },
            )

    def record(self, who: str, course: str, days: int, **extra) -> dict:
        about = self.catalog[course]
        months = about.get("expiration_months")
        done = ago(days)
        # Nobody may enter their own training, the training officer included.
        by = self.api if who == OFFICER else self.officer
        return by.post(
            "/training/records",
            {
                "user_id": self.users[who],
                "course_id": about["id"],
                "course_name": course,
                "course_code": about["code"],
                "training_type": about["training_type"],
                "completion_date": str(done),
                "expiration_date": (
                    str(done + timedelta(days=round(months * 30.44)))
                    if months
                    else None
                ),
                "hours_completed": about["credit_hours"],
                "credit_hours": about["credit_hours"],
                "status": "completed",
                "passed": True,
                "instructor": "Capt. Renee Castillo",
                "location": "Oakville Training Room",
                **extra,
            },
        )

    def history(self) -> None:
        """A year of drills for everybody, and the cards they hold."""
        # The administrator bootstrap_demo.py made is on the roster too.
        for n, username in enumerate([m[2] for m in MEMBERS] + [CHIEF]):
            if username == RECRUIT:
                self.record(username, "CPR / BLS Provider", 20)
                self.record(username, "Company Drill", 13)
                continue
            for month in range(1, 12):
                # One member has fallen behind, as somebody always has.
                if username == "bharlow" and month < 6:
                    continue
                self.record(username, "Company Drill", month * 30 + n)
            self.record(
                username,
                "CPR / BLS Provider",
                690 if username == "bharlow" else 150 + n * 31,
                certification_number=f"BLS-{40210 + n * 37}",
                issuing_agency="Tri-County Safety Council",
            )
        self.record(
            EXAMINER,
            "Pump Operations",
            410,
            certification_number="DO-7731",
            issuing_agency="State Fire Academy",
            instructor="Instructor D. Whitlock",
            location="State Fire Academy",
            score=92,
            passing_score=70,
        )

    def program(self) -> None:
        built = self.officer.post(
            "/training/programs/programs/build",
            {
                "program": {
                    "name": PROGRAM,
                    "code": "RECRUIT",
                    "description": "From the first ladder to the first live fire.",
                    "structure_type": "phases",
                    "time_limit_days": 365,
                },
                "phases": [
                    {
                        "phase_number": number,
                        "name": name,
                        "requirements": [
                            {"frequency": "one_time", "sort_order": order, **needed}
                            for order, needed in enumerate(requirements)
                        ],
                    }
                    for number, (name, requirements) in enumerate(PHASES, start=1)
                ],
            },
        )
        self.officer.post(
            "/training/programs/enrollments",
            {"program_id": pick(built, "id"), "user_id": self.users[RECRUIT]},
        )

    def driver_sheet(self) -> None:
        """The older skill sheet, and the tests run from it over the year."""
        sheet = self.sheet(PUMP_SHEET, "Driver/Operator", PUMP_SHEET_SECTIONS, 80)
        for who, days, marks, seconds in (
            (EXAMINER, 300, (9, 8, 9), 402),
            ("icole", 262, (8, 9, 8), 431),
            ("gtanaka", 190, (7, 6, 7), 512),
            ("gtanaka", 169, (9, 8, 8), 447),
            (EXAMINER, 38, (10, 9, 9), 371),
        ):
            test = self.run(self.officer, sheet, who, marks, seconds)
            with database() as connection, connection.cursor() as cursor:
                for column in (
                    "created_at",
                    "started_at",
                    "completed_at",
                    "validated_at",
                    "updated_at",
                ):
                    cursor.execute(
                        f"UPDATE skill_tests SET {column} = {column} - INTERVAL %s DAY"
                        " WHERE id = %s",
                        (days, test["id"]),
                    )

    # -- tests and sheets -----------------------------------------------------

    def requirement(self, name: str) -> str:
        return next(
            str(r["id"])
            for r in self.officer.get("/training/programs/requirements")
            if r["name"] == name
        )

    def sheet(self, name, category, sections, passing, requirement=None, limit=None):
        made = self.officer.post(
            "/training/skills-testing/templates",
            {
                "name": name,
                "category": category,
                "passing_percentage": passing,
                "requirement_id": requirement,
                "time_limit_seconds": limit,
                "sections": [
                    {
                        "name": title,
                        "sort_order": order,
                        "criteria": [
                            {"sort_order": place, **step}
                            for place, step in enumerate(steps)
                        ],
                    }
                    for order, (title, steps) in enumerate(sections)
                ],
            },
        )
        return self.officer.post(
            f"/training/skills-testing/templates/{made['id']}/publish"
        )

    def run(self, examiner: Api, sheet: dict, who: str, marks, seconds: int) -> dict:
        """Score a whole sheet: every step passed, and the points given."""
        points = iter(marks)
        path = "/training/skills-testing/tests"
        test = examiner.post(
            path, {"template_id": sheet["id"], "candidate_id": self.users[who]}
        )
        detail = examiner.get(f"{path}/{test['id']}")
        results = []
        for number, section in enumerate(detail["template_sections"]):
            scored = []
            for place, step in enumerate(section["criteria"]):
                mark: dict = {
                    "criterion_id": f"criterion-{number}-{place}",
                    "criterion_label": step["label"],
                }
                if step["type"] == "score":
                    got = next(points)
                    mark |= {
                        "score": got,
                        "passed": got >= (step.get("passing_score") or 0),
                    }
                elif step["type"] == "time_limit":
                    mark |= {"time_seconds": 48, "passed": True}
                elif step["type"] == "checklist":
                    mark |= {
                        "checklist_completed": [True] * len(step["checklist_items"]),
                        "passed": True,
                    }
                else:
                    mark |= {"passed": True}
                scored.append(mark)
            results.append(
                {
                    "section_id": f"section-{number}",
                    "section_name": section["name"],
                    "criteria_results": scored,
                }
            )
        examiner.put(
            f"{path}/{test['id']}",
            {
                "status": "in_progress",
                "section_results": results,
                "elapsed_seconds": seconds,
            },
        )
        return examiner.post(f"{path}/{test['id']}/complete")

    def ladder_bank(self) -> None:
        library = "/training/knowledge-test-library"
        topic = self.officer.post(f"{library}/categories", {"name": "Ladders"})
        bank = self.officer.post(
            f"{library}/banks",
            {
                "name": "Ground Ladders",
                "description": "Every ladder question we have, for any test.",
            },
        )
        for order, question in enumerate(LADDER_QUESTIONS):
            self.officer.post(
                f"{library}/banks/{bank['id']}/questions",
                {"sort_order": order, "category_id": topic["id"], **question},
            )
        test = self.officer.post(
            "/training/knowledge-tests",
            {
                "name": WRITTEN_LADDERS,
                "instructions": "Closed book. Take your time.",
                "scoring_mode": "partial",
                "show_correct_answers": True,
                "time_limit_minutes": 20,
                "requirement_ids": [self.requirement(WRITTEN_LADDERS)],
                "bank_ids": [bank["id"]],
                "draw_rules": [
                    {"count": 1, "question_type": "open_ended"},
                    {"count": 4, "bank_id": bank["id"]},
                ],
                "retake_cooldown_hours": 24,
            },
        )
        path = f"/training/knowledge-tests/{test['id']}"
        self.officer.post(f"{path}/questions", LADDER_WRITTEN_ANSWER)
        self.officer.patch(path, {"status": "published"})

    def ladder_sheet(self) -> None:
        self.sheet(
            LADDER_RAISE,
            "Fire Suppression",
            LADDER_SHEET,
            80,
            self.requirement(LADDER_RAISE),
            300,
        )

    # -- stages three and four: the written test, and the morning of Test Day --

    def named(self, path: str, name: str) -> dict:
        return next(row for row in self.officer.get(path) if row["name"] == name)

    def sit(self, name: str, answer) -> None:
        """The recruit takes a test, answering each question with `answer`."""
        recruit = self.sign_in(RECRUIT)
        test = self.named("/training/knowledge-tests", name)
        attempt = recruit.post(f"/training/knowledge-tests/{test['id']}/attempts")
        path = f"/training/knowledge-tests/attempts/{attempt['id']}"
        recruit.put(
            f"{path}/answers",
            {"answers": {q["id"]: answer(q) for q in attempt["questions"]}},
        )
        done = recruit.post(f"{path}/submit")
        if done["status"] == "pending_review":
            waiting = self.officer.get(path)
            self.officer.post(
                f"{path}/review",
                {
                    "grades": {
                        q["id"]: {
                            "points_awarded": 4,
                            "feedback": "Right, and well put.",
                        }
                        for q in waiting["review"]
                        if q["question_type"] == "open_ended"
                    },
                    "finalize": True,
                },
            )

    @staticmethod
    def key(bank: list[dict]):
        """Answer a delivered question from the list it was written in."""

        def answer(q: dict):
            source = next(b for b in bank if b["prompt"] == q["prompt"])
            kind = q["question_type"]
            if kind == "ordering":
                return [i["id"] for i in source["config"]["items"]]
            if kind == "matching":
                return source["config"]["pairs"]
            if kind == "numeric":
                return source["config"]["answer"]
            if kind == "open_ended":
                return (
                    "At the sill, so the window is clear and they can come out onto it."
                )
            right = {o["text"] for o in source["options"] if o["correct"]}
            return [o["id"] for o in q["options"] if o["text"] in right]

        return answer

    def ladders_written(self) -> None:
        self.sit(WRITTEN_LADDERS, self.key([*LADDER_QUESTIONS, LADDER_WRITTEN_ANSWER]))

    def ladders_raised(self) -> None:
        sheet = self.named("/training/skills-testing/templates", LADDER_RAISE)
        self.run(self.officer, sheet, RECRUIT, (4, 5, 5), 212)

    def scba(self) -> None:
        test = self.officer.post(
            "/training/knowledge-tests",
            {
                "name": WRITTEN_SCBA,
                "scoring_mode": "partial",
                "shuffle_questions": False,
                "show_correct_answers": True,
                "requirement_ids": [self.requirement(WRITTEN_SCBA)],
            },
        )
        path = f"/training/knowledge-tests/{test['id']}"
        for order, question in enumerate(SCBA_QUESTIONS):
            self.officer.post(f"{path}/questions", {"sort_order": order, **question})
        self.officer.patch(path, {"status": "published"})
        self.sheet(
            SCBA_DONNING,
            "Fire Suppression",
            DONNING_SHEET,
            80,
            self.requirement(SCBA_DONNING),
        )

    # -- stage five: Audit Day ------------------------------------------------

    def scba_done(self) -> None:
        self.sit(WRITTEN_SCBA, self.key(SCBA_QUESTIONS))
        sheet = self.named("/training/skills-testing/templates", SCBA_DONNING)
        self.run(self.officer, sheet, RECRUIT, (5, 4), 71)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base-url", default="http://localhost:3001")
    parser.add_argument(
        "--stage",
        choices=["people", "ladders", "written", "scba", "finished"],
        required=True,
    )
    args = parser.parse_args()
    check_database()
    seeder = Seeder(args.base_url)
    stages = {
        "people": (
            seeder.people,
            seeder.find_people,
            seeder.courses,
            seeder.history,
            seeder.program,
            seeder.driver_sheet,
        ),
        "ladders": (seeder.find_people, seeder.ladder_bank, seeder.ladder_sheet),
        "written": (seeder.find_people, seeder.ladders_written),
        "scba": (seeder.find_people, seeder.ladders_raised, seeder.scba),
        "finished": (seeder.find_people, seeder.scba_done),
    }
    for step in stages[args.stage]:
        print(f"==> {step.__name__}", flush=True)
        step()


if __name__ == "__main__":
    main()
