#!/usr/bin/env python3
"""Fill a demo department with its past, for the historian's guides.

The Historian's Guide (Script 18) is filmed from recorded API answers (see
lib/replay.ts), and this is the department those answers come from. Run it only
to record them again, against a database that
scripts/screenshots/bootstrap_demo.py has just set up, one stage after another,
keeping a dump of the database after each:

    python3 video-production/demo/seed_history.py --stage people
    python3 video-production/demo/seed_history.py --stage lists
    python3 video-production/demo/seed_history.py --stage papers
    python3 video-production/demo/seed_history.py --stage archive

"people" is a department that has just switched History on, for Episode 2.
"lists" has its lists set up and a handful of records, for Episode 3. "papers"
adds the people, photographs and papers, for Episode 9, and "archive" the
trucks, stations, events and articles, for every other episode. The backend's
uploads folder only ever gains files, so one copy of it serves every dump.

The pictures are drawn first, by lib/history-art.cjs. Everyone and everything
here is invented. The Mill Street fire is dated today in 1962, so that Today in
history has something to show: record every episode on the day the archive was
seeded. Uploads need a malware scanner the backend can reach.

The one direct SQL update lets the new accounts keep the password they were
given. It uses the same DB_* environment variables the backend does.
"""

import argparse
import json
import os
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "screenshots"))

from seed_demo_data import Api, items, pick  # noqa: E402

TODAY = datetime.now(ZoneInfo("America/New_York")).date()

HISTORIAN = "jabernathy"
CHIEF = "gbanks"
PRESIDENT = "ovega"
ADMINISTRATOR = "pshah"
MEMBER = "cferris"
LIFE_MEMBER = "snovak"
#: Left before History was switched on, so nothing started a record for them.
LEFT_EARLIER = "mkeane"
#: Left while it was on, so each has a draft marked "Added when they left".
LEFT_LATELY = ("pwhitaker", "lostrowski")

#: first name, last name, username, badge, rank, position, hired
MEMBERS = [
    ("June", "Abernathy", HISTORIAN, "88", "firefighter", "historian", 1994),
    ("Gloria", "Banks", CHIEF, "131", "fire_chief", "fire_chief", 1996),
    ("Omar", "Vega", PRESIDENT, "142", "firefighter", "president", 2001),
    ("Priya", "Shah", ADMINISTRATOR, "177", "firefighter", "it_manager", 2012),
    ("Cody", "Ferris", MEMBER, "203", "firefighter", None, 2021),
    ("Stan", "Novak", LIFE_MEMBER, "31", "firefighter", None, 1961),
    ("Martin", "Keane", LEFT_EARLIER, "96", "lieutenant", None, 1988),
    ("Paul", "Whitaker", LEFT_LATELY[0], "118", "captain", None, 1991),
    ("Lena", "Ostrowski", LEFT_LATELY[1], "164", "firefighter", None, 2008),
]

SOURCES = ("Hollis family", "Oakville Public Library", "Company secretary's files")

#: The fire happened on this day, whatever day the archive is seeded.
FIRE_DAY = TODAY.replace(year=1962)

#: The clearance list Episode 2 sets up on camera.
CLEARANCE = (("Chief's review", "fire_chief"), ("President's review", "president"))


def year(value: int | None) -> str | None:
    return f"{value}-01-01" if value else None


#: name, badge, served from and to, titles as (name, from, to), biography, level
PEOPLE = [
    (
        "Joseph Kettering",
        "1",
        1919,
        1949,
        [("Chief", 1928, 1946)],
        "A blacksmith by trade, Joe Kettering helped found the company in 1919 "
        "and kept its first pumper running for twenty years.",
        "public",
    ),
    (
        "Everett Lang",
        "14",
        1921,
        1938,
        [("Foreman", 1926, 1938)],
        "Drove the 1924 pumper. Neighbors set their clocks by his Saturday drills.",
        "members",
    ),
    (
        "Walter Amsel",
        "6",
        1923,
        1955,
        [("Chief", 1946, 1954)],
        "Chief when the Church Street station was built.",
        "public",
    ),
    (
        "Lester Pruett",
        "11",
        1938,
        1964,
        [("Secretary", 1940, 1961)],
        "Kept the company's minutes for twenty-one years, in ink, and never "
        "missed a meeting.",
        "members",
    ),
    (
        "Amos Tidwell",
        "9",
        1941,
        1960,
        [("President", 1944, 1956)],
        "President through the years the company outgrew its first firehouse.",
        "members",
    ),
    ("Hal Dempsey", "17", 1944, 1963, [], None, "members"),
    ("Otis Finch", "19", 1947, 1969, [], None, "draft"),
    (
        "Harold Voss",
        "22",
        1948,
        1966,
        [("Chief", 1954, 1964)],
        "Brought in the first two-way radios.",
        "members",
    ),
    (
        "Frank Marchetti",
        "27",
        1955,
        1983,
        [("Chief", 1969, 1980)],
        "Ran the ladder company before he ran the department.",
        "members",
    ),
    ("Edwin Sorrell", "29", 1956, 1974, [("Lieutenant", 1968, 1974)], None, "draft"),
    (
        "Evelyn Prior",
        "71",
        1978,
        2004,
        [("Captain", 1989, 2004)],
        "The company's first woman to make captain.",
        "public",
    ),
    ("Daniel Hollis", "46", 1969, 1996, [("Captain", 1981, 1996)], None, "members"),
]

#: The two already on the Honor Roll, with the exact day each was lost.
FALLEN = [
    (
        "Thomas Bell",
        "12",
        1922,
        "1931-11-07",
        "Tom Bell was a carpenter. He built the company's first trophy case.",
        "Lost in the fire at the Example Mill.",
    ),
    (
        "Carl Winslow",
        "25",
        1951,
        "1957-02-16",
        "Carl Winslow taught half the town's children to swim.",
        "Fell ill at the scene of a barn fire.",
    ),
]

HOLLIS_BIOGRAPHY = (
    "Everyone called him Skip. He ran the hardware store on Church Street, "
    "and he never missed a drill. He led the company at the Mill Street fire."
)

#: file, title, year, place, source, people in it, level
PHOTOS = [
    (
        "first-crew",
        "Engine 1 and its crew",
        1926,
        "First firehouse, Mill Street",
        "Oakville Public Library",
        ["Joseph Kettering"],
        "public",
    ),
    (
        "first-station",
        "The first firehouse",
        1921,
        "Mill Street",
        "Oakville Public Library",
        ["Joseph Kettering"],
        "public",
    ),
    (
        "station-crew",
        "The company at Church Street",
        1954,
        "Church Street station",
        "Hollis family",
        ["Raymond Hollis", "Walter Amsel"],
        "members",
    ),
    (
        "mill-street-fire",
        "Mill Street lumber yard fire",
        1962,
        "Mill Street",
        "Hollis family",
        ["Raymond Hollis"],
        "members",
    ),
    (
        "chief-portrait",
        "Chief Raymond Hollis",
        1964,
        "Church Street station",
        "Hollis family",
        ["Raymond Hollis"],
        "draft",
    ),
]

#: Past members on the old roster only; Episode 4 imports them from a CSV.
ROSTER_FIRST = (
    "Albert Arthur Bernard Clarence Clifford Earl Edgar Elmer Ernest Floyd Fred "
    "George Gilbert Harry Henry Herbert Howard Hugh Irving Jack James Leonard "
    "Lloyd Louis Marvin Melvin Milton Norman Oscar Ralph Roy Russell Sidney "
    "Stanley Theodore Vernon Victor Warren Wilbur Willis"
).split()
ROSTER_LAST = (
    "Ackley Barlow Benton Carver Colby Dawes Easton Farrow Garner Hadley Ingram "
    "Jessup Kirby Lockett Mercer Norwood Osgood Paxton Quimby Radcliff Sexton "
    "Thorne Upton Varney Wexler Yates Alcott Birch Crowell Denton Ellery Fenwick "
    "Goddard Hobart Irwin Judson Keating Landry Marsden Nesbit"
).split()
ROSTER_SIZE = 120


def roster() -> list[list[str]]:
    """The old roster in the template's columns, as somebody once typed it.

    The first four rows are the ones the Review page has something to say about:
    a past member it knows, a member with an account, a name that could be
    either of two people, and a title spelled the old way.
    """
    rows = [
        ["Raymond", "", "Hollis", "", "", "14", "c. 1952", "1971", "Chief"],
        ["Omar", "", "Vega", "", "", "142", "June 2001", "present", ""],
        ["D", "", "Hollis", "", "", "", "1969", "1996", "Captain"],
        ["Hal", "", "Dempsey", "", "", "17", "1944", "1963", "Asst. Chief"],
    ]
    for n in range(ROSTER_SIZE - len(rows)):
        joined = 1921 + (n * 7) % 58
        rows.append(
            [
                ROSTER_FIRST[(n * 3) % len(ROSTER_FIRST)],
                "",
                ROSTER_LAST[(n * 7 + n // len(ROSTER_LAST)) % len(ROSTER_LAST)],
                "",
                "",
                str(210 + n),
                f"c. {joined}" if n % 9 == 0 else str(joined),
                "" if n % 11 == 0 else str(joined + 4 + (n * 5) % 24),
                "Fire Warden" if n == 6 else "",
            ]
        )
    return [row + [""] * 4 for row in rows]


def check_database() -> None:
    """Stop before the first API write if the direct update could not follow."""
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
        self.historian = self.sign_in(HISTORIAN)

    def named(self, path: str, name: str) -> str:
        """The id of the list entry called `name`."""
        return next(
            row["id"] for row in self.historian.get(path) if row["name"] == name
        )

    # -- stage one: today's members, and History switched on -----------------

    def people(self) -> None:
        self.api.login()
        positions = {p["slug"]: p["id"] for p in items(self.api.get("/roles"), "roles")}
        for first, last, username, badge, rank, position, hired in MEMBERS:
            self.api.post(
                "/users",
                {
                    "username": username,
                    "email": f"{username}@oakvillefd.example.org",
                    "first_name": first,
                    "last_name": last,
                    "membership_number": badge,
                    "rank": rank,
                    "hire_date": f"{hired}-05-01",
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

    def leave(self, username: str, days: int) -> None:
        self.api.patch(
            f"/users/{self.users[username]}/status",
            {
                "new_status": "dropped_voluntary",
                "reason": "Retired",
                "separation_date": str(TODAY - timedelta(days=days)),
                "send_property_return_email": False,
            },
        )

    def switch_history_on(self) -> None:
        self.leave(LEFT_EARLIER, 400)
        self.api.patch("/organization/modules", {"history": True})

    # -- stage two: the lists, and the first few records ---------------------

    def titles(self) -> None:
        have = {t["name"]: t["id"] for t in self.historian.get("/history/titles")}
        for name in ("Foreman", "Fire Warden", "Chief", "Assistant Chief"):
            if name not in have:
                made = self.historian.post("/history/titles", {"name": name})
                have[name] = made["id"]
        self.historian.patch(
            f"/history/titles/{have['Chief']}", {"show_on_timeline": True}
        )
        for name in SOURCES:
            self.historian.post("/history/sources", {"name": name})

    def person(self, name: str, badge: str, served, titles, story, level, **more):
        first, last = name.split(" ", 1)
        made = self.historian.post(
            "/history/people",
            {
                "first_name": first,
                "last_name": last,
                "badge_number": badge,
                "biography": story,
                **more,
            },
        )
        start, end = served
        self.historian.put(
            f"/history/people/{made['id']}/periods",
            {
                "expected_revision_number": made["revision_number"],
                "edit_kind": "minor",
                "periods": [
                    {
                        "start_date": year(start),
                        "end_date": year(end),
                        "titles": [
                            {
                                "title_id": self.named("/history/titles", title),
                                "held_from_date": year(since),
                                "held_to_date": year(until),
                            }
                            for title, since, until in titles
                        ],
                    }
                ],
            },
        )
        self.publish("people", made["id"], level)
        return made["id"]

    def publish(self, kind: str, record: str, level: str) -> None:
        if level == "draft":
            return
        for step in ("members", "public")[: 1 if level == "members" else 2]:
            self.historian.post(f"/history/{kind}/{record}/publish", {"level": step})

    def founders(self) -> None:
        for name, badge, start, end, titles, story, level in PEOPLE[:4]:
            self.person(name, badge, (start, end), titles, story, level)

    # -- stage three: everybody else, the photographs and the papers ----------

    def past_members(self) -> None:
        for name, badge, start, end, titles, story, level in PEOPLE[4:]:
            self.person(name, badge, (start, end), titles, story, level)
        self.person(
            "Raymond Hollis",
            "14",
            (1952, 1971),
            [("Assistant Chief", 1960, 1964), ("Chief", 1964, 1969)],
            HOLLIS_BIOGRAPHY,
            "members",
            nickname="Skip",
            verification_sources=(
                "Company roster, 1952. Minutes of January 1964. "
                "Talk with his son Daniel."
            ),
        )
        for name, badge, start, died, story, how in FALLEN:
            self.person(
                name,
                badge,
                (start, int(died[:4])),
                [],
                story,
                "members",
                is_memorial=True,
                is_line_of_duty_death=True,
                death_date=died,
                death_date_precision="day",
                death_date_visibility="public",
                death_circumstances=how,
                death_circumstances_visibility="members",
            )
        self.historian.post(
            f"/history/people/from-member/{self.users[LIFE_MEMBER]}", {}
        )

    def person_id(self, name: str) -> str:
        # A nickname is shown between the two: Raymond "Skip" Hollis.
        first, last = name.split()
        found = self.historian.get(f"/history/people?search={last}&limit=50")
        return next(
            p["id"]
            for p in items(found, "items")
            if p["display_name"].startswith(first) and p["display_name"].endswith(last)
        )

    def upload(self, kind: str, name: str, about: dict) -> dict:
        path = self.art / name
        return self.historian.post_file(
            f"/history/{kind}",
            {"catalogue": json.dumps(about)},
            name,
            path.read_bytes(),
            "application/pdf" if path.suffix == ".pdf" else "image/jpeg",
        )

    def photographs(self) -> None:
        folder = tempfile.mkdtemp(prefix="history-art-")
        self.art = Path(folder)
        subprocess.run(
            ["node", str(REPO / "video-production/lib/history-art.cjs"), folder],
            check=True,
            env={**os.environ, "HISTORY_FIRE_DAY": f"{FIRE_DAY}T12:00:00"},
        )
        for name, title, taken, place, source, who, level in PHOTOS:
            exact = name == "mill-street-fire"
            made = self.upload(
                "media",
                f"{name}.jpg",
                {
                    "title": title,
                    "taken_date": str(FIRE_DAY) if exact else year(taken),
                    "taken_date_precision": "day" if exact else "year",
                    "place": place,
                    "source_id": self.named("/history/sources", source),
                },
            )
            self.historian.put(
                f"/history/media/{made['id']}/tags",
                {"member_ids": [self.person_id(person) for person in who]},
            )
            self.publish("media", made["id"], level)
        printed = FIRE_DAY + timedelta(days=1)
        clipping = self.upload(
            "documents",
            "gazette-1962.jpg",
            {
                "title": "Fire Levels Mill Street Lumber Yard",
                "description": "Front page of the Oakville Example Gazette.",
                "taken_date": str(printed),
                "taken_date_precision": "day",
                "author": "Oakville Example Gazette",
                "source_id": self.named("/history/sources", "Hollis family"),
                "document_type_id": next(
                    row["id"]
                    for row in self.historian.get("/history/document-types")
                    if "clipping" in row["name"].lower()
                ),
                "transcription": (
                    "Flames that could be seen for miles destroyed the lumber "
                    "yard on Mill Street last night. Nobody was hurt."
                ),
            },
        )
        self.publish("documents", clipping["id"], "members")

    def fleet(self) -> None:
        """The two engines the department runs today."""
        kinds = items(self.api.get("/apparatus/types"), "types")
        states = items(self.api.get("/apparatus/statuses"), "statuses")
        engine = next(k for k in kinds if "engine" in str(k["name"]).lower())
        running = next(s for s in states if "in service" in str(s["name"]).lower())
        for unit, name, built, make, model in (
            ("E-1", "Engine 1", 2004, "Example Motors", "Guardian"),
            ("E-3", "Engine 3", 2019, "Example Motors", "Guardian II"),
        ):
            self.api.post(
                "/apparatus",
                {
                    "unitNumber": unit,
                    "name": name,
                    "apparatusTypeId": pick(engine, "id"),
                    "statusId": pick(running, "id"),
                    "year": built,
                    "make": make,
                    "model": model,
                    "inServiceDate": f"{built}-05-01",
                    "pumpCapacityGpm": 1500,
                    "tankCapacityGallons": 750,
                },
            )

    # -- stage four: trucks, stations, events and the stories ----------------

    def media_id(self, title: str) -> str:
        return next(
            m["id"]
            for m in items(self.historian.get("/history/media?limit=100"), "items")
            if m["title"] == title
        )

    def trucks_and_stations(self) -> None:
        kind = next(
            t["id"]
            for t in self.historian.get("/history/apparatus-types")
            if "engine" in t["name"].lower() or "pumper" in t["name"].lower()
        )
        self.truck = {}
        for name, built, since, until, fate, numbers, level in (
            (
                "1924 pumper",
                1924,
                1924,
                1951,
                "sold",
                [("Engine 1", 1924, 1938), ("Engine 3", 1938, 1951)],
                "public",
            ),
            (
                "1951 pumper",
                1951,
                1951,
                1979,
                "preserved",
                [("Engine 3", 1951, 1979)],
                "members",
            ),
            ("1958 ladder truck", 1958, 1958, 1986, "sold", [], "members"),
        ):
            made = self.historian.post(
                "/history/apparatus",
                {
                    "name": name,
                    "apparatus_type_id": kind if "pumper" in name else None,
                    "year": built,
                    "make": "Example Motors",
                    "in_service_date": year(since),
                    "in_service_precision": "year",
                    "out_of_service_date": year(until),
                    "out_of_service_precision": "year",
                    "disposition": fate,
                    "designations": [
                        {
                            "designation": number,
                            "start_date": year(first),
                            "end_date": year(last),
                        }
                        for number, first, last in numbers
                    ],
                },
            )
            self.truck[name] = made["id"]
            self.publish("apparatus", made["id"], level)
        self.station = {}
        for name, opened, closed, fate, now, address, level in (
            (
                "First firehouse",
                1921,
                1950,
                "repurposed",
                "A bakery",
                "18 Mill Street",
                "public",
            ),
            (
                "Church Street station",
                1950,
                None,
                "in_use",
                None,
                "40 Church Street",
                "public",
            ),
        ):
            made = self.historian.post(
                "/history/stations",
                {
                    "name": name,
                    "address": address,
                    "opened_date": year(opened),
                    "opened_precision": "year",
                    "closed_date": year(closed),
                    "closed_precision": "year",
                    "fate": fate,
                    "current_use": now,
                },
            )
            self.station[name] = made["id"]
            self.publish("stations", made["id"], level)
        for title, truck in (
            ("Engine 1 and its crew", "1924 pumper"),
            ("Mill Street lumber yard fire", "1951 pumper"),
        ):
            self.historian.put(
                f"/history/media/{self.media_id(title)}/apparatus",
                {"apparatus_ids": [self.truck[truck]]},
            )

    def big_days(self) -> None:
        clipping = items(self.historian.get("/history/documents"), "items")[0]["id"]
        for title, when, precision, about, links, level in (
            (
                "The company is founded",
                "1919-04-12",
                "day",
                "Twelve men met in the blacksmith's shop and signed the first roll.",
                {
                    "members": [
                        {
                            "member_id": self.person_id("Joseph Kettering"),
                            "role": "founding member",
                        }
                    ]
                },
                "public",
            ),
            (
                "Mill Street lumber yard fire",
                str(FIRE_DAY),
                "day",
                "The biggest fire in the town's history. Forty volunteers kept it "
                "from the houses on Church Street, and nobody was hurt.",
                {
                    "members": [
                        {
                            "member_id": self.person_id("Raymond Hollis"),
                            "role": "commanded",
                        }
                    ],
                    "apparatus_ids": [self.truck["1951 pumper"]],
                    "media_ids": [self.media_id("Mill Street lumber yard fire")],
                    "document_ids": [clipping],
                },
                "public",
            ),
            (
                "Fiftieth anniversary parade",
                "1969-06-01",
                "month",
                "Eleven departments marched.",
                {},
                "members",
            ),
        ):
            made = self.historian.post(
                "/history/events",
                {
                    "title": title,
                    "description": about,
                    "start_date": when,
                    "start_precision": precision,
                    "place": "Oakville",
                    **links,
                },
            )
            self.publish("events", made["id"], level)

    def stories(self) -> None:
        photo = self.media_id("The first firehouse")
        self.article = self.historian.post(
            "/history/articles",
            {
                "title": "The Bakery on Mill Street",
                "subtitle": "It used to be a firehouse",
                "summary": "Look up when you buy your bread. The bell tower is ours.",
                "cover_media_id": photo,
                "blocks": [
                    {
                        "kind": "text",
                        "html": "<p>The brick building at 18 Mill Street smells of "
                        "bread now. For twenty-nine years it smelled of wet hose.</p>"
                        "<p>The company built it in 1921 with its own hands, and the "
                        "doors were made wide enough for a pumper it did not own yet."
                        "</p>",
                    },
                    {
                        "kind": "photo",
                        "media_id": photo,
                        "caption": "Opening day, 1921",
                        "size": "half",
                    },
                    {
                        "kind": "text",
                        "html": "<p>When the Church Street station opened in 1950, a "
                        "baker bought the old one. The bell is still up there.</p>",
                    },
                ],
                "station_ids": [self.station["First firehouse"]],
                "citations": ["Oakville Public Library, photograph collection"],
            },
        )["id"]
        self.publish("articles", self.article, "members")

    def clearance(self) -> None:
        """The clearance list, and one record the Chief has sent back."""
        slots = {p["slug"]: p["id"] for p in items(self.api.get("/roles"), "roles")}
        self.historian.put(
            "/history/clearance/steps",
            {
                "steps": [
                    {"name": name, "position_id": slots[position]}
                    for name, position in CLEARANCE
                ]
            },
        )
        asked = self.historian.post(
            "/history/clearance/requests",
            {
                "record_type": "article",
                "record_id": self.article,
                "purpose": "public",
            },
        )
        self.sign_in(CHIEF).post(
            f"/history/clearance/requests/{asked['id']}/decide",
            {
                "decision": "returned",
                "note": "The baker's family would like to read this first.",
            },
        )

    def goodbyes(self) -> None:
        for days, username in zip((74, 31), LEFT_LATELY, strict=True):
            self.leave(username, days)
        self.sign_in(LIFE_MEMBER).put("/users/me/consents/photo_use?granted=false", {})


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base-url", default="http://localhost:3001")
    parser.add_argument(
        "--stage", choices=["people", "lists", "papers", "archive"], required=True
    )
    args = parser.parse_args()
    check_database()
    seeder = Seeder(args.base_url)
    stages = {
        "people": (seeder.people, seeder.find_people, seeder.switch_history_on),
        "lists": (seeder.find_people, seeder.titles, seeder.founders),
        "papers": (
            seeder.find_people,
            seeder.past_members,
            seeder.photographs,
            seeder.fleet,
        ),
        "archive": (
            seeder.find_people,
            seeder.trucks_and_stations,
            seeder.big_days,
            seeder.stories,
            seeder.clearance,
            seeder.goodbyes,
        ),
    }
    for step in stages[args.stage]:
        print(f"==> {step.__name__}", flush=True)
        step()


if __name__ == "__main__":
    main()
