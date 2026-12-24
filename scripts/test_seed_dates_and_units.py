"""Demo records land on dates, hours and units that make sense.

Several fixtures were written with one day of the year, or one kind of shift,
in mind. Seeded early in January the admin hours were dated later that month,
which the API refuses. A night shift's runs were dispatched the next morning.
The aerial ladder's annual test was filed on the ambulance. Each case below
runs one seeding step against a small stand-in for the API and reads what it
wrote.
"""

from __future__ import annotations

import contextlib
import sys
import unittest
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from unittest import mock

SCREENSHOTS = Path(__file__).resolve().parent / "screenshots"


def _load_seeder():
    # The seeder imports its sibling bootstrap_demo by bare name, so its
    # directory has to be importable first.
    sys.path.insert(0, str(SCREENSHOTS))
    import seed_demo_data

    return seed_demo_data


seed = _load_seeder()


class RecordingApi:
    """Answers GETs by longest matching path prefix and records every write."""

    def __init__(self, gets: dict[str, object]) -> None:
        self.gets = gets
        self.writes: list[tuple[str, str, dict]] = []

    def get(self, path: str):
        matches = [prefix for prefix in self.gets if path.startswith(prefix)]
        return self.gets[max(matches, key=len)] if matches else []

    def _write(self, verb: str, path: str, payload: dict) -> dict:
        self.writes.append((verb, path, payload))
        return {"id": f"new-{len(self.writes)}", "status": "pending", **payload}

    def post(self, path: str, payload: dict | None = None):
        return self._write("POST", path, payload or {})

    def put(self, path: str, payload: dict):
        return self._write("PUT", path, payload)

    def patch(self, path: str, payload: dict):
        return self._write("PATCH", path, payload)

    def payloads(self, verb: str, path: str) -> list[dict]:
        return [p for v, where, p in self.writes if v == verb and where == path]


def _seeder(gets: dict[str, object]):
    api = RecordingApi(gets)
    seeder = seed.Seeder(api, "http://127.0.0.1:3001")
    # Members sign in for the entries they raise; the same stand-in answers.
    seeder.member_session = lambda *_args: api
    return seeder, api


def _on(day: date):
    """Seed as if today were `day`, at noon in the department's time zone."""
    now = datetime.combine(day, time(12), tzinfo=seed.ORG_TIMEZONE)
    return mock.patch.multiple(seed, TODAY=day, NOW=now.astimezone(timezone.utc))


def _shift(shift_id: str, day: date, start_hour: int, hours: int = 12) -> dict:
    start = datetime.combine(day, time(start_hour), tzinfo=seed.ORG_TIMEZONE)
    return {
        "id": shift_id,
        "shift_date": str(day),
        "start_time": start.astimezone(timezone.utc).isoformat(),
        "end_time": (start + timedelta(hours=hours))
        .astimezone(timezone.utc)
        .isoformat(),
    }


class TestAdminHoursInEarlyJanuary(unittest.TestCase):
    def _entries(self, step: str, today: date) -> list[dict]:
        names = {name for name, *_ in seed.Seeder.ADMIN_HOURS_ENTRIES} | {
            name for name, *_ in seed.Seeder.MEMBER_HOURS
        }
        users = [{"id": f"u-{n}", "username": f"member{n}"} for n in range(20)]
        users.append({"id": "demo", "username": seed.DEMO_MEMBER_USERNAME})
        with _on(today):
            seeder, api = _seeder(
                {
                    "/admin-hours/categories": [
                        {"id": f"c-{name}", "name": name} for name in names
                    ],
                    "/users?": users,
                    "/compliance/config": {},
                }
            )
            getattr(seeder, step)()
        return api.payloads("POST", "/admin-hours/entries")

    def test_no_entry_is_dated_after_today(self):
        for step, expected in (
            ("seed_admin_hours_entries", len(seed.Seeder.ADMIN_HOURS_ENTRIES)),
            ("seed_member_admin_hours", len(seed.Seeder.MEMBER_HOURS)),
        ):
            for today in (date(2027, 1, 1), date(2027, 1, 5), date(2027, 2, 10)):
                with self.subTest(step=step, today=today):
                    entries = self._entries(step, today)
                    assert len(entries) == expected
                    midnight = datetime.combine(
                        today, time(0), tzinfo=seed.ORG_TIMEZONE
                    )
                    late = [
                        e["clock_out_at"]
                        for e in entries
                        if datetime.fromisoformat(e["clock_out_at"]) > midnight
                    ]
                    assert late == []

    def test_the_demo_members_entries_are_on_different_days(self):
        # Two entries at one time on one day overlap, which the API refuses.
        entries = self._entries("seed_member_admin_hours", date(2027, 1, 2))
        days = {e["clock_in_at"][:10] for e in entries}
        assert len(days) == len(seed.Seeder.MEMBER_HOURS)


class TestCallsFallInsideTheirShift(unittest.TestCase):
    def _assert_inside(self, shift: dict, calls: list[dict]) -> None:
        for call in calls:
            assert (
                datetime.fromisoformat(shift["start_time"])
                <= datetime.fromisoformat(call["dispatched_at"])
                < datetime.fromisoformat(call["cleared_at"])
                <= datetime.fromisoformat(shift["end_time"])
            ), call

    def test_a_night_shift_runs_its_calls_at_night(self):
        night = _shift("night", date(2027, 1, 4), 19)
        with _on(date(2027, 1, 6)):
            seeder, api = _seeder({"/scheduling/shifts?": [night]})
            seeder.seed_shift_calls()

        calls = api.payloads("POST", "/scheduling/shifts/night/calls")
        assert len(calls) == 1
        self._assert_inside(night, calls)

    def test_an_incident_number_carries_the_shifts_year(self):
        day = _shift("day", date(2027, 1, 4), 7)
        with _on(date(2027, 1, 6)):
            seeder, api = _seeder({"/scheduling/shifts?": [day]})
            seeder.seed_shift_calls()

        (call,) = api.payloads("POST", "/scheduling/shifts/day/calls")
        assert call["incident_number"] == "2027-1200"

    def test_a_trainees_calls_are_on_the_shift_they_rode(self):
        night = _shift("night", date(2027, 1, 4), 19)
        seeder, api = _seeder({"/scheduling/shifts/night": night})
        api.gets["/scheduling/shifts/night/calls"] = []

        seeder._name_on_run_log("night", "trainee", count=3)

        calls = api.payloads("POST", "/scheduling/shifts/night/calls")
        assert len(calls) == 3
        self._assert_inside(night, calls)


class TestCountsOnlyForShiftsThatHaveEnded(unittest.TestCase):
    def test_a_shift_still_to_come_has_run_no_calls(self):
        today = date(2027, 3, 10)
        shifts = [
            _shift("ended", today - timedelta(days=1), 7),
            _shift("running", today, 7),
            _shift("ahead", today + timedelta(days=3), 7),
        ]
        with _on(today):
            seeder, api = _seeder({"/scheduling/shifts?": shifts})
            # Every shift would be given calls, so none is skipped as quiet.
            with mock.patch.object(seeder, "COUNT_ONLY_RUNS", [{"ems": 1}]):
                seeder._record_count_only_calls()

        assert [path for _verb, path, _payload in api.writes] == [
            "/scheduling/shifts/ended/closeout/calls"
        ]


class TestTheFleet(unittest.TestCase):
    FLEET = [
        {"id": unit, "unit_number": unit, "name": name, "make": make, "model": model}
        for unit, name, _year, make, model, _kind in seed.APPARATUS
    ]

    def test_the_aerial_ladder_test_is_filed_on_the_ladder(self):
        seeder, api = _seeder(
            {"/apparatus/maintenance-types": [{"id": "t", "name": "General Repair"}]}
        )
        # The API's order is not promised, so the unit is not found by position.
        seeder.seed_apparatus_activity(list(reversed(self.FLEET)))

        units = {
            p["description"]: p["apparatus_id"]
            for p in api.payloads("POST", "/apparatus/maintenance")
        }
        assert units["Aerial ladder annual certification"] == "L-4"
        assert units["Annual pump service and flow test"] == "E-1"

    def test_the_medic_asks_for_a_first_level_driver(self):
        seeder, api = _seeder({f"/apparatus/{r['id']}": r for r in self.FLEET})
        seeder._require_evoc_on_apparatus(
            self.FLEET, {n: {"id": f"evoc-{n}"} for n in (1, 2, 3)}
        )

        assert api.payloads("PATCH", "/apparatus/M-3") == [
            {"required_evoc_level_id": "evoc-1"}
        ]


class TestReviewPeriods(unittest.TestCase):
    def test_a_period_covers_the_year_it_is_named_for(self):
        with _on(date(2027, 2, 1)):
            seeder, api = _seeder(
                {
                    "/auth/me": {"id": "admin"},
                    "/evaluations/templates": [
                        {"id": "t", "name": seed.Seeder.EVALUATION_TEMPLATE}
                    ],
                }
            )
            # Only the periods are of interest: the reviews need a whole
            # department, which test_seed_backlog_02_evaluations.py has.
            with (
                mock.patch.object(seeder, "_user_id", side_effect=InterruptedError),
                contextlib.suppress(InterruptedError),
            ):
                seeder.seed_backlog_02_evaluations()

        periods = api.payloads("POST", "/evaluations/periods")
        assert [(p["name"], p["start_date"], p["end_date"]) for p in periods] == [
            ("2025", "2025-01-01", "2025-12-31"),
            ("2026", "2026-01-01", "2026-12-31"),
        ]


class TestComplianceAttestations(unittest.TestCase):
    def _periods(self, today: date) -> list[tuple[int, int]]:
        with _on(today):
            seeder, api = _seeder({})
            seeder._seed_compliance_attestations()
        return [
            (p["period_year"], p["period_quarter"])
            for p in api.payloads("POST", "/compliance/attestations")
        ]

    def test_only_quarters_that_have_ended_are_attested(self):
        # The API refuses a quarter that has not started, and an officer signs
        # off on one once it is over.
        assert self._periods(date(2027, 1, 10)) == [(2026, 3), (2026, 4)]
        assert self._periods(date(2027, 4, 1)) == [(2026, 4), (2027, 1)]
        assert self._periods(date(2026, 12, 23)) == [(2026, 2), (2026, 3)]


class TestTheDemoDepartmentIsInvented(unittest.TestCase):
    def test_no_exercise_names_a_real_department(self):
        # The guides ask for invented names, never a real fire department.
        seeder, api = _seeder({})
        seeder._seed_multi_agency_exercises()

        exercises = api.payloads("POST", "/training/multi-agency")
        assert len(exercises) == 2
        for real in ("Falls Church", "Arlington", "Fairfax"):
            assert real not in str(exercises)
        assert all("Oakville Fire Department" in str(e) for e in exercises)


class TestTheGrantTimeline(unittest.TestCase):
    def test_a_timeline_ending_in_an_award_is_on_the_awarded_grant(self):
        seeder, api = _seeder({})
        with mock.patch.object(seed, "sleep"):
            seeder._seed_grant_notes(
                [
                    {"id": "submitted", "applicationStatus": "submitted"},
                    {"id": "awarded", "applicationStatus": "awarded"},
                ]
            )

        assert {path for _verb, path, _payload in api.writes} == {
            "/grants/applications/awarded/notes"
        }


if __name__ == "__main__":
    unittest.main()
