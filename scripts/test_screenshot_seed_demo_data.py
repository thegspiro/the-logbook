"""Regression checks for demo data used in screenshot captures."""

import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

with patch.object(sys, "path", [str(Path(__file__).parent / "screenshots"), *sys.path]):
    from screenshots.seed_demo_data import Seeder


class PlatoonRosterTest(unittest.TestCase):
    def test_seeding_keeps_existing_coverage_gap(self):
        for status in ("time_off", "on_leave"):
            with self.subTest(status=status):
                api = Mock()
                api.get.return_value = {
                    "platoon_roster": [
                        {"status": "assigned"},
                        {"status": "available"},
                        {"status": status},
                    ]
                }
                seeder = Seeder(api, "http://localhost:3001")

                seeder._open_two_platoon_seats({"id": "platoon-a-shift"})

                api.get.assert_called_once_with("/scheduling/shifts/platoon-a-shift")
                api.delete.assert_not_called()
                api.post.assert_not_called()


class MembersOnASecondRunTest(unittest.TestCase):
    """The roster handed to later steps is the current members only.

    A later step archives four former members (the anonymize and rejoin shots
    need them). On the first run they do not exist yet when the roster is
    read; on every run after they do, and steps that sign members in, seat
    them on shifts or make them operators then failed on the first archived
    name: "Account is inactive", "Only current members can be added".
    """

    def test_archived_members_are_left_out(self):
        from screenshots import seed_demo_data

        existing = [
            {"id": f"id-{username}", "username": username, "rank": rank}
            for _, _, username, rank in seed_demo_data.MEMBERS
        ]
        for member in existing:
            if member["username"] in seed_demo_data.MEMBER_PROMOTIONS:
                member["rank"] = seed_demo_data.MEMBER_PROMOTIONS[member["username"]]
            if member["username"] in seed_demo_data.ADMINISTRATIVE_USERNAMES:
                member["rank"] = None
            member["status"] = "active"
        existing.append(
            {
                "id": "id-former",
                "username": "harold.pruitt.539bb6",
                "status": "archived",
            }
        )
        api = Mock()
        api.get.return_value = {"users": existing}
        seeder = Seeder(api, "http://localhost:3001")

        with (
            patch.object(seeder, "_fill_in_the_administrator"),
            patch.object(seeder, "_enable_two_factor_for_one_member"),
        ):
            members = seeder.seed_members()

        usernames = [m["username"] for m in members]
        assert "harold.pruitt.539bb6" not in usernames
        assert sorted(usernames) == sorted(u for _, _, u, _ in seed_demo_data.MEMBERS)
        api.post.assert_not_called()


class MonthlyMeetingFixtureTest(unittest.TestCase):
    def test_expired_seed_is_restored_to_upcoming_list(self):
        manifest = Path(__file__).resolve().parent / "screenshots" / "manifest.mjs"
        subprocess.run(
            [
                "node",
                "--input-type=module",
                "-e",
                """
import assert from "node:assert/strict";
const { SHOTS } = await import(process.argv[1]);
const shot = SHOTS.find(({ id }) => id === "04-151-postponed-event-card");
const now = Date.now();
let handler;
await shot.beforeNavigate({ route: (_, callback) => { handler = callback; } });
const unrelated = { title: "Other event" };
const stale = {
  title: "Monthly Business Meeting", start_datetime: "2020-01-01T18:00:00Z",
  end_datetime: "2020-01-01T20:00:00Z", rsvp_deadline: "2019-12-31T18:00:00Z",
  check_in_opens_at: "2020-01-01T17:30:00Z", check_in_closes_at: "2020-01-01T21:00:00Z",
  created_at: "2019-12-01T12:00:00Z", actual_start_time: null,
};
const response = (data) => ({ ok: () => true, json: async () => data });
await handler({
  request: () => ({
    method: () => "GET",
    url: () => "http://localhost/api/v1/events?end_after=2026-12-06T00:00:00Z",
  }),
  fetch: async (options) => {
    if (!options) return response([unrelated]);
    assert.equal(new URL(options.url).searchParams.get("event_type"), "business_meeting");
    assert.equal(new URL(options.url).searchParams.has("end_after"), false);
    return response([stale]);
  },
  fulfill: ({ json: [first, meeting] }) => {
    assert.deepEqual(first, unrelated);
    assert.ok(Date.parse(meeting.rsvp_deadline) > now);
    assert.ok(Date.parse(meeting.start_datetime) > Date.parse(meeting.rsvp_deadline));
    assert.ok(Date.parse(meeting.end_datetime) > Date.parse(meeting.start_datetime));
    assert.ok(Date.parse(meeting.postponed_from_start) < Date.parse(meeting.start_datetime));
    const offset = Date.parse(meeting.start_datetime) - Date.parse(stale.start_datetime);
    for (const field of ["end_datetime", "rsvp_deadline", "check_in_opens_at",
      "check_in_closes_at", "created_at"]) {
      assert.equal(Date.parse(meeting[field]) - Date.parse(stale[field]), offset);
    }
    assert.ok(Date.parse(meeting.check_in_opens_at) > now);
    assert.equal(meeting.actual_start_time, null);
  },
});
""",
                manifest.as_uri(),
            ],
            check=True,
        )


class KnowledgeTestFixtureTest(unittest.TestCase):
    def test_standard_seed_prepares_knowledge_tests_for_capture(self):
        seeder = Seeder(Mock(), "http://localhost:3001")
        members = [
            {"id": "member", "username": "another-member"},
            {"id": "reviewer", "username": seeder.SECOND_MEMBER_USERNAME},
        ]

        def run_fixture_step(label, seed):
            if label == "members":
                return members
            if label == "guide 02 knowledge tests":
                return seed()
            return None

        with (
            patch.object(seeder, "step", side_effect=run_fixture_step),
            patch("screenshots.seed_demo_data.seed_knowledge_tests") as seed_tests,
        ):
            assert seeder.run() == 0

        seed_tests.assert_called_once_with(seeder, "reviewer")


class SharedToolCheckoutTest(unittest.TestCase):
    """The loans the checkouts page and shot 05-82 picture.

    The backend refuses a checkout whose return date is not in the future
    (``CheckOutCreate``), so the loan meant to be overdue cannot be posted
    already late. It is posted due a few minutes ahead instead, and is overdue
    by the time anything is captured: the backend decides overdue when it is
    read, by comparing the due date with the current time.
    """

    def _posted_checkouts(self):
        from datetime import datetime, timezone

        from screenshots import seed_demo_data

        api = Mock()
        api.get.return_value = {"checkouts": []}
        seeder = Seeder(api, "http://localhost:3001")
        # The demo member is not first on the real roster, and the on-time
        # loan goes to the first member: keep that order here.
        members = [
            {"id": "id-other", "username": "other"},
            {"id": "id-member", "username": seed_demo_data.DEMO_MEMBER_USERNAME},
        ]
        assignable = [
            {"id": "id-tic", "name": "Thermal Imaging Camera", "status": "available"},
            {"id": "id-gas", "name": "Gas Meter", "status": "available"},
        ]
        before = datetime.now(timezone.utc)
        reserved = seeder._check_out_shared_tools(members, assignable)
        self.borrowers = {
            call.args[1]["item_id"]: call.args[1]["user_id"]
            for call in api.post.call_args_list
        }
        posted = {
            call.args[1]["item_id"]: datetime.fromisoformat(
                call.args[1]["expected_return_at"]
            )
            for call in api.post.call_args_list
            if call.args[0] == "/inventory/checkout"
        }
        return before, reserved, posted

    def test_every_return_date_is_in_the_future(self):
        before, reserved, posted = self._posted_checkouts()
        assert set(posted) == {"id-tic", "id-gas"}
        assert reserved == {"id-tic", "id-gas"}
        for item_id, due in posted.items():
            assert due > before, f"{item_id} is due {due}, before {before}"

    def test_the_overdue_loan_falls_due_within_minutes(self):
        from datetime import timedelta

        before, _, posted = self._posted_checkouts()
        assert posted["id-gas"] - before <= timedelta(minutes=10)
        # The on-time loan stays days away, so the Active tab keeps one row.
        assert posted["id-tic"] - before > timedelta(days=5)

    def test_the_overdue_loan_is_the_demo_members(self):
        # "My Equipment" shows the late badge from the member's own side.
        self._posted_checkouts()
        assert self.borrowers["id-gas"] == "id-member"
        assert self.borrowers["id-tic"] != "id-member"
