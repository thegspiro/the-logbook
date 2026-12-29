#!/usr/bin/env python3
"""Fill a demo department with a year of physicals, for Script 21.

The Physicals Coordinator series is filmed from recorded API answers (see
lib/replay.ts), and this is the department those answers come from. Run it
only to record them again, against a database that
scripts/screenshots/bootstrap_demo.py has just set up:

    python3 video-production/demo/seed_physicals.py --base-url http://localhost:3001

Forty-five members, forty-one of them current, because that is the answer the
coordinator gives the chief in Episode 9. Everyone, every clinic and every
result here is invented. Applicants would be counted on the compliance page,
so they are added only for Episode 10:

    python3 video-production/demo/seed_physicals.py --applicants
"""

import argparse
import os
import sys
from datetime import date, datetime, time, timedelta
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "screenshots"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from seed_demo_data import Api, items, pick  # noqa: E402
from seed_outreach import TODAY, TZ, database, iso  # noqa: E402

COORDINATOR = "mellis"
CLINIC = "Oakville Occupational Health"

#: first name, last name, rank, position beside Member.
MEMBERS = [
    ("Morgan", "Ellis", "firefighter", "physicals_coordinator"),
    ("Priya", "Nair", "firefighter", "physicals_coordinator"),
    ("Helen", "Marsh", "fire_chief", None),
    ("Alex", "Moreno", None, "treasurer"),
    ("Luis", "Ortega", "captain", "scheduling_officer"),
    ("Nadia", "Brandt", None, "membership_coordinator"),
    ("Robin", "Keane", None, "it_manager"),
    ("Jordan", "Pike", "firefighter", None),
    ("Sam", "Reyes", "lieutenant", None),
    ("Carla", "Mendes", "firefighter", None),
    ("Ben", "Harlow", "firefighter", None),
    ("Owen", "Tate", "firefighter", None),
    ("Theo", "Lindqvist", "engineer", None),
    ("Hugo", "Silva", "firefighter", None),
    ("Grace", "Tanaka", "captain", None),
    ("Devon", "Park", "firefighter", None),
    ("Frank", "Dubois", "firefighter", None),
    ("Erin", "Walsh", "firefighter", None),
    ("Dana", "Okafor", "engineer", None),
    ("Alice", "Novak", "firefighter", None),
    ("Marcus", "Webb", "firefighter", None),
    ("Joanna", "Pruitt", "firefighter", None),
    ("Renee", "Castellanos", "firefighter", None),
    ("Isaac", "Boone", "firefighter", None),
    ("Lena", "Fischer", "firefighter", None),
    ("Omar", "Haddad", "lieutenant", None),
    ("Tessa", "Quinn", "firefighter", None),
    ("Victor", "Almeida", "engineer", None),
    ("Wendy", "Cho", "firefighter", None),
    ("Aaron", "Stokes", "firefighter", None),
    ("Bianca", "Rossi", "firefighter", None),
    ("Caleb", "Turner", "firefighter", None),
    ("Dora", "Finch", "firefighter", None),
    ("Eli", "Navarro", "firefighter", None),
    ("Fiona", "Gallagher", "firefighter", None),
    ("Gabe", "Whitlock", "firefighter", None),
    ("Hannah", "Osei", "firefighter", None),
    ("Ivan", "Petrov", "engineer", None),
    ("Julia", "Kerr", "firefighter", None),
    ("Kofi", "Mensah", "firefighter", None),
    ("Leah", "Sandoval", "firefighter", None),
    ("Miles", "Bennett", "firefighter", None),
    ("Nora", "Lindgren", "firefighter", None),
    ("Oscar", "Delgado", "firefighter", None),
]

#: Days until these members' physicals run out; everybody else has months.
RUNS_OUT_IN = {
    # Past due, inside the thirty-day grace period, so still current.
    "gtanaka": -9,
    "ewalsh": 5,
    "hsilva": 12,
    "sreyes": 19,
    "dpark": 22,
    "jpike": 26,
    "mellis": 33,
    "fdubois": 41,
    "anovak": 48,
    "mwebb": 57,
}
#: Long past the grace period.
LAPSED = {"cmendes": -48}
#: The visit is on file, but nobody linked it to the requirement.
UNLINKED = "bharlow"
#: Nothing on file at all.
NOTHING = "otate"
#: The hearing test has no grace period, so a week late is late.
HEARING_LATE = "tlindqvist"
#: Went before the last one ran out and marked it done, so it waits on the
#: doctor and they stay current.
SELF_RECORDED = ("mellis", "dpark")


def username(first: str, last: str) -> str:
    return f"{first[0]}{last}".lower()


def years_before(day: date) -> date:
    """The visit a year before `day`; Feb 29 falls back a day."""
    try:
        return day.replace(year=day.year - 1)
    except ValueError:
        return day.replace(year=day.year - 1, day=28)


def weekday(day: date) -> date:
    """`day`, or the Monday after it: clinics book no weekend visits."""
    return day + timedelta(days=max(0, 7 - day.weekday()) if day.weekday() > 4 else 0)


def blank_form(title: str) -> bytes:
    """A one-page PDF with a title and empty lines to fill in."""
    text = f"BT /F1 20 Tf 72 720 Td ({title}) Tj ET\n" + "".join(
        f"72 {y} m 540 {y} l S\n" for y in range(660, 200, -40)
    )
    objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
        "/Resources << /Font << /F1 5 0 R >> >> >>",
        f"<< /Length {len(text)} >>\nstream\n{text}endstream",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out, offsets = "%PDF-1.4\n", []
    for number, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n{body}\nendobj\n"
    table = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n"
    out += "".join(f"{offset:010d} 00000 n \n" for offset in offsets)
    out += f"trailer << /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{table}\n%%EOF\n"
    return out.encode("latin-1")


class Seeder:
    def __init__(self, api: Api, base_url: str) -> None:
        self.admin = api
        self.base_url = base_url
        self.users: dict[str, str] = {}

    def as_member(self, name: str) -> Api:
        api = Api(self.base_url)
        api.login_as(name, os.environ["SCREENSHOT_ADMIN_PASSWORD"])
        return api

    # -- the department ----------------------------------------------------

    def modules_and_people(self) -> None:
        flags = (
            pick(
                self.admin.get("/organization/modules"),
                "module_settings",
                "moduleSettings",
            )
            or {}
        )
        self.admin.patch(
            "/organization/modules",
            {
                k: True
                for k, v in flags.items()
                if isinstance(v, bool) and k != "testing"
            },
        )
        positions = {
            p["slug"]: p["id"] for p in items(self.admin.get("/roles"), "roles")
        }
        for index, (first, last, rank, position) in enumerate(MEMBERS):
            name = username(first, last)
            row = self.admin.post(
                "/users",
                {
                    "username": name,
                    "email": f"{name}@oakvillefd.example.org",
                    "first_name": first,
                    "last_name": last,
                    "membership_number": f"{index + 101}",
                    "phone": f"(203) 555-01{index + 10}",
                    "rank": rank,
                    "hire_date": str(date(2010 + index % 13, 1 + index % 12, 14)),
                    "send_welcome_email": False,
                    "password": os.environ["SCREENSHOT_ADMIN_PASSWORD"],
                    "role_ids": [positions["member"]]
                    + ([positions[position]] if position else []),
                },
            )
            self.users[name] = str(pick(row, "id"))
        self.users["chief"] = str(pick(self.admin.get("/auth/me"), "id"))
        with database() as connection, connection.cursor() as cursor:
            # An account an administrator makes must choose its own password at
            # first sign-in, which is not what these videos are about.
            cursor.execute("UPDATE users SET must_change_password = 0")

    def requirements(self) -> None:
        self.coordinator = self.as_member(COORDINATOR)
        self.physical = str(
            pick(
                self.coordinator.post(
                    "/medical-screening/requirements",
                    {
                        "name": "Annual Physical",
                        "screening_type": "physical_exam",
                        "frequency_months": 12,
                        "grace_period_days": 30,
                        "required_for_duty": True,
                    },
                ),
                "id",
            )
        )
        self.coordinator.post(
            "/medical-screening/standards/nfpa_1582/adopt",
            {
                "components": [
                    {"key": "nfpa1582.hearing", "required_for_duty": False},
                ]
            },
        )
        self.hearing = next(
            str(r["id"])
            for r in items(
                self.coordinator.get("/medical-screening/requirements"), "requirements"
            )
            if r["name"].startswith("Hearing")
        )

    def info_page(self) -> None:
        self.coordinator.put(
            "/medical-screening/info",
            {
                "office_name": CLINIC,
                "address_line1": "250 Station Road",
                "city": "Oakville",
                "state": "CT",
                "zip_code": "06779",
                "phone": "(203) 555-0177",
                "hours": "Monday to Friday, 7:30 AM to 3:30 PM",
                "content_format": "html",
                "scheduling_instructions": (
                    "<p>Call the clinic and say you are with the Oakville Fire Department. "
                    "Then set your date on this page.</p>"
                ),
                "preparation_instructions": (
                    "<ul><li>Bring your driver&#39;s license.</li><li>Bring your glasses.</li>"
                    "<li>Do not eat for eight hours before the visit.</li></ul>"
                ),
                "faq_entries": [
                    {
                        "question": "How long does it take?",
                        "answer": "<p>About ninety minutes.</p>",
                    },
                    {
                        "question": "Who pays for it?",
                        "answer": "<p>The department does. The clinic bills us.</p>",
                    },
                ],
            },
        )
        # The department's folders, Medical Screening among them, are made when
        # the first document is filed without choosing one.
        self.admin.post_file(
            "/documents/upload",
            {"name": "Station map"},
            "station-map.pdf",
            blank_form("Station map"),
            "application/pdf",
        )
        folder = next(
            f
            for f in items(self.admin.get("/documents/folders?limit=100"), "folders")
            if pick(f, "slug") == "medical-screening"
            or pick(f, "name") == "Medical Screening"
        )
        for name in ("Health history form", "Release of results form"):
            self.admin.post_file(
                "/documents/upload",
                {"name": name, "folder_id": str(pick(folder, "id"))},
                f"{name.lower().replace(' ', '-')}.pdf",
                blank_form(name),
                "application/pdf",
            )

    # -- a year of visits --------------------------------------------------

    def record(self, name: str, api: Api | None = None, **fields) -> None:
        (api or self.coordinator).post(
            "/medical-screening/records",
            {
                "user_id": self.users[name],
                "screening_type": "physical_exam",
                "notify_member": False,
                **fields,
            },
        )

    def visit(self, name: str, requirement: str, runs_out: date, **fields) -> None:
        self.record(
            name,
            **{
                "requirement_id": requirement,
                "status": "passed",
                "completed_date": str(years_before(runs_out)),
                "expiration_date": str(runs_out),
                "provider_name": CLINIC,
                "result_summary": "Cleared for full duty.",
                **fields,
            },
        )

    def visits(self) -> None:
        in_days = {**RUNS_OUT_IN, **LAPSED}
        settled = [n for n in self.users if n not in in_days]
        for index, name in enumerate(settled):
            in_days[name] = 75 + index * 7
        # Entered in the order the visits happened, so the newest is on top.
        for name in sorted(self.users, key=lambda n: in_days[n]):
            runs_out = TODAY + timedelta(days=in_days[name])
            hearing = (
                TODAY - timedelta(days=7)
                if name == HEARING_LATE
                else TODAY + timedelta(days=90 + in_days[name] % 200)
            )
            self.visit(
                name,
                self.hearing,
                hearing,
                screening_type="vision_hearing",
                result_summary="Within limits.",
            )
            if name == NOTHING:
                continue
            if name == UNLINKED:
                self.visit(name, self.physical, runs_out, requirement_id=None)
            else:
                self.visit(name, self.physical, runs_out)

    def appointments(self) -> None:
        for name in SELF_RECORDED:
            done = TODAY - timedelta(days=6 if name == COORDINATOR else 3)
            self.as_member(name).post(
                f"/medical-screening/my/screenings/{self.physical}/complete",
                {"completed_date": str(done)},
            )
        # Been, and waiting for the clinic's letter. Two for Episode 8, and
        # the third is the one still being read at the lab.
        for name, days_ago, at in (
            ("ewalsh", 4, "13:00"),
            ("fdubois", 2, "10:00"),
            ("sreyes", 1, "09:30"),
        ):
            self.record(
                name,
                requirement_id=self.physical,
                status="scheduled",
                scheduled_date=str(TODAY - timedelta(days=days_ago)),
                scheduled_time=at,
            )

    # -- what the other offices need ---------------------------------------

    def schedule(self) -> None:
        engine = self.admin.post(
            "/scheduling/apparatus",
            {
                "unit_number": "E-1",
                "name": "Engine 1",
                "apparatus_type": "engine",
                "min_staffing": 4,
                "positions": ["officer", "driver", "firefighter", "firefighter"],
            },
        )
        crews = {
            3: ("lortega", "dokafor", "jpruitt", None),
            5: ("sreyes", "valmeida", "rcastellanos", "cmendes"),
            8: ("gtanaka", "ipetrov", "iboone", "bharlow"),
            11: ("ohaddad", "dokafor", "lfischer", "otate"),
        }
        for days, crew in crews.items():
            day = TODAY + timedelta(days=days)
            start = datetime.combine(day, time(7), tzinfo=TZ)
            shift = self.admin.post(
                "/scheduling/shifts",
                {
                    "shift_date": str(day),
                    "start_time": iso(start),
                    "end_time": iso(start + timedelta(hours=12)),
                    "apparatus_id": str(pick(engine, "id")),
                    "min_staffing": 4,
                    "positions": ["officer", "driver", "firefighter", "firefighter"],
                    "shift_officer_id": self.users[crew[0] or ""],
                },
            )
            for name, seat in zip(crew[1:], ("driver", "firefighter", "firefighter")):
                if name:
                    self.admin.post(
                        f"/scheduling/shifts/{pick(shift, 'id')}/assignments",
                        {"user_id": self.users[name], "position": seat},
                    )

    def budget(self) -> None:
        first = TODAY.year if TODAY.month >= 7 else TODAY.year - 1
        year = self.admin.post(
            "/finance/fiscal-years",
            {
                "name": f"FY {first + 1}",
                "start_date": iso(datetime(first, 7, 1, tzinfo=TZ)),
                "end_date": iso(datetime(first + 1, 6, 30, tzinfo=TZ)),
            },
        )
        category = self.admin.post(
            "/finance/budget-categories",
            {
                "name": "Member physicals",
                "description": "The clinic's bills for department physicals.",
            },
        )
        self.admin.post(
            "/finance/budgets",
            {
                "fiscal_year_id": str(pick(year, "id")),
                "category_id": str(pick(category, "id")),
                "amount_budgeted": 9000,
            },
        )
        self.admin.put(
            "/finance/settings/screening-costs",
            {"budgetCategoryId": str(pick(category, "id"))},
        )
        # A year starts only once the board has adopted its budget.
        path = f"/finance/fiscal-years/{pick(year, 'id')}"
        for step, body in (
            ("planning-stage", {"stage": "leadership_review"}),
            ("planning-stage", {"stage": "board_review"}),
            (
                "adopt",
                {
                    "adopted_on": str(date(first, 7, 1)),
                    "adoption_reference": "July business meeting, motion to adopt",
                },
            ),
            ("activate", {}),
        ):
            self.admin.post(f"{path}/{step}", body)

    def pipeline(self) -> None:
        stages = [
            ("Application Received", "form_submission", {}),
            (
                "Medical Screening",
                "medical_screening",
                {
                    "required_screenings": ["physical_exam"],
                    "require_all_passed": True,
                    "auto_advance": True,
                },
            ),
            ("Membership Vote", "manual_approval", {}),
        ]
        self.admin.post(
            "/prospective-members/pipelines",
            {
                "name": "New Members",
                "description": "From application to the first night at the station.",
                "is_default": True,
                "is_active": True,
                "steps": [
                    {
                        "name": name,
                        "step_type": kind,
                        "config": config,
                        "is_first_step": order == 0,
                        "is_final_step": order == len(stages) - 1,
                        "sort_order": order,
                        "required": True,
                    }
                    for order, (name, kind, config) in enumerate(stages)
                ],
            },
        )

    # -- Episode 10 only ---------------------------------------------------

    def applicants(self) -> None:
        pipeline = next(
            p
            for p in items(
                self.admin.get("/prospective-members/pipelines"), "pipelines"
            )
            if p["name"] == "New Members"
        )
        for first, last, stage in (
            ("Riley", "Donovan", 1),
            ("Quentin", "Abara", 1),
            ("Mei", "Sorensen", 0),
        ):
            row = self.admin.post(
                "/prospective-members/prospects",
                {
                    "first_name": first,
                    "last_name": last,
                    "email": f"{first}.{last}@example.org".lower(),
                    "phone": "(203) 555-0163",
                    "desired_membership_type": "active",
                    "pipeline_id": str(pipeline["id"]),
                },
            )
            for _ in range(stage):
                self.admin.post(
                    f"/prospective-members/prospects/{pick(row, 'id')}/advance"
                )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base-url", default="http://localhost:3001")
    parser.add_argument(
        "--applicants", action="store_true", help="add Episode 10's applicants only"
    )
    args = parser.parse_args()
    api = Api(args.base_url)
    api.login()
    seeder = Seeder(api, args.base_url)
    steps = (
        (seeder.applicants,)
        if args.applicants
        else (
            seeder.modules_and_people,
            seeder.requirements,
            seeder.info_page,
            seeder.visits,
            seeder.appointments,
            seeder.schedule,
            seeder.budget,
            seeder.pipeline,
        )
    )
    for step in steps:
        print(f"==> {step.__name__}", flush=True)
        step()


if __name__ == "__main__":
    main()
