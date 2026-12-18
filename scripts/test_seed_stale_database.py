"""The demo seeder re-runs on a database seeded weeks ago.

A demo database outlives the day it was seeded, and three clocks run out on
it: a privileged member's two-factor grace period (14 days), the storefront
order window (18 days), and nothing at all in the case of the roster's order,
which simply differs between databases. Each case below failed or blocked a
step of a seed run made against a database first seeded on 2026-11-29.
"""

from __future__ import annotations

import sys
import unittest
from datetime import timedelta
from pathlib import Path

SCREENSHOTS = Path(__file__).resolve().parent / "screenshots"


def _load_seeder():
    # The seeder imports its sibling bootstrap_demo by bare name, so its
    # directory has to be importable first.
    sys.path.insert(0, str(SCREENSHOTS))
    import seed_demo_data

    return seed_demo_data


seed = _load_seeder()


class RecordingApi:
    """Answers GETs from a table and records every write."""

    def __init__(self, gets: dict) -> None:
        self.gets = gets
        self.writes: list[tuple[str, str, dict]] = []

    def get(self, path: str):
        assert path in self.gets, path
        return self.gets[path]

    def post(self, path: str, payload: dict):
        self.writes.append(("POST", path, payload))
        return {}

    def put(self, path: str, payload: dict):
        self.writes.append(("PUT", path, payload))
        return {}

    def patch(self, path: str, payload: dict):
        self.writes.append(("PATCH", path, payload))
        return {}


class TestPrivilegedMembersPastTheirGracePeriod(unittest.TestCase):
    def setUp(self) -> None:
        self.addCleanup(seed.MFA_LOCKED_OUT_USERNAMES.clear)

    def test_the_deputy_chief_is_enrolled_so_the_member_loops_can_sign_in(self):
        assert "mbell" in seed.ENROLLED_MEMBER_USERNAMES

    def test_enrolment_runs_before_the_first_step_that_signs_in_as_members(self):
        order: list[str] = []
        seeder = seed.Seeder(RecordingApi({}), "http://127.0.0.1:3001")
        seeder.step = lambda label, fn: order.append(label)
        seeder.run()
        assert order.index("capture member two-factor") < order.index("event rsvps")
        assert order.index("two-factor grace period") < order.index("event rsvps")

    def _check(self, me: dict) -> seed.Seeder:
        seeder = seed.Seeder(
            RecordingApi(
                {
                    "/users?limit=200": {
                        "users": [{"id": "u-1", "username": seed.MFA_GRACE_USERNAME}]
                    }
                }
            ),
            "http://127.0.0.1:3001",
        )
        seeder.member_session = lambda base_url, user_id, username: RecordingApi(
            {"/auth/me": me}
        )
        seeder.check_mfa_grace_member()
        return seeder

    def test_a_lapsed_grace_member_is_reported_and_left_out_of_the_loops(self):
        seeder = self._check({"mfa_enrollment_required": True})
        members = [{"username": seed.MFA_GRACE_USERNAME}, {"username": "aosei"}]
        assert seed.password_login_members(members) == [{"username": "aosei"}]
        assert len(seeder.blocked) == 1
        assert "00-35" in seeder.blocked[0]

    def test_a_grace_member_still_in_their_period_stays_in_the_loops(self):
        seeder = self._check(
            {"mfa_enrollment_required": False, "mfa_grace_ends_at": "2026-12-30"}
        )
        members = [{"username": seed.MFA_GRACE_USERNAME}]
        assert seed.password_login_members(members) == members
        assert seeder.blocked == []


class TestAnEmptyAttendanceRowIsGivenItsTimes(unittest.TestCase):
    def test_the_existing_row_is_updated_and_the_others_are_created(self):
        day = seed.TODAY - timedelta(days=20)
        shift = {
            "id": "s-1",
            "shift_date": str(day),
            "start_time": f"{day}T00:00:00+00:00",
            "end_time": f"{day}T12:00:00+00:00",
        }
        api = RecordingApi(
            {
                "/scheduling/shifts/s-1/attendance": {
                    "attendance": [
                        {"id": "a-1", "user_id": "u-1", "checked_in_at": None}
                    ]
                },
                "/scheduling/shifts/s-1/assignments": {
                    "assignments": [{"user_id": "u-1"}, {"user_id": "u-2"}]
                },
            }
        )
        seeder = seed.Seeder(api, "http://127.0.0.1:3001")
        seeder._seed_shift_attendance([shift])
        assert [(method, path) for method, path, _ in api.writes] == [
            ("PATCH", "/scheduling/attendance/a-1"),
            ("POST", "/scheduling/shifts/s-1/attendance"),
        ]
        assert set(api.writes[0][2]) == {"checked_in_at", "checked_out_at"}
        assert api.writes[1][2]["user_id"] == "u-2"
        assert seeder.blocked == []


class TestAnOrderWindowPastItsClosingTimeIsReopened(unittest.TestCase):
    def _open(self, closes_at: str) -> list[tuple[str, str]]:
        api = RecordingApi({})
        seeder = seed.Seeder(api, "http://127.0.0.1:3001")
        seeder._open_store_window(
            [{"id": "w-1", "name": "Fall", "status": "closed", "closesAt": closes_at}],
            "Fall",
        )
        assert seeder.blocked == []
        return [(method, path) for method, path, _ in api.writes]

    def test_the_closing_time_is_moved_later_before_the_window_is_opened(self):
        assert self._open(seed.iso(seed.NOW - timedelta(days=1))) == [
            ("PUT", "/store/windows/w-1"),
            ("POST", "/store/windows/w-1/open"),
        ]

    def test_a_window_still_inside_its_dates_is_only_opened(self):
        assert self._open(seed.iso(seed.NOW + timedelta(days=5))) == [
            ("POST", "/store/windows/w-1/open"),
        ]


class TestTheComplianceStatesFindAMemberWithoutRecords(unittest.TestCase):
    def test_a_later_candidate_is_used_when_the_first_three_have_records(self):
        taken = ["ytanaka", "mbell", "smarchetti"]
        api = RecordingApi(
            {
                "/medical-screening/requirements": {
                    "requirements": [
                        {"id": "r-1", "screening_type": "physical_exam"},
                        {"id": "r-2", "screening_type": "fitness_assessment"},
                    ]
                },
                "/medical-screening/records": {
                    "records": [
                        {"user_id": f"id-{name}", "result_summary": "Cleared."}
                        for name in taken
                    ]
                },
                "/users?limit=200": {
                    "users": [
                        {"id": f"id-{name}", "username": name}
                        for name in [*taken, "jwhitfield"]
                    ]
                },
            }
        )
        seeder = seed.Seeder(api, "http://127.0.0.1:3001")
        seeder.seed_backlog_13_compliance_states()
        assert seeder.blocked == []
        assert [payload["user_id"] for _, _, payload in api.writes] == [
            "id-jwhitfield",
            "id-jwhitfield",
        ]
        assert [payload["status"] for _, _, payload in api.writes] == [
            "passed",
            "waived",
        ]


if __name__ == "__main__":
    unittest.main()
