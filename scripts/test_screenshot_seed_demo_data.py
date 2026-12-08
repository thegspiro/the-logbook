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
