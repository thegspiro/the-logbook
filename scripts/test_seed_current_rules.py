"""The demo data keeps to rules the app gained after the seeder was written.

Seeding an empty database was refused step after step: a pass mark on a sheet
with no scored step, email alerts with nobody to send them to, stock changes
without their resend key, a firefighter named to the Officer seat, an exchange
approved before the other member had accepted it, and paper ballots outnumbering
a roll that the membership tiers had cut to a handful of voters.

Each case runs the real step against a stand-in that refuses what the app does.
"""

from __future__ import annotations

import sys
import unittest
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

NOT_ELIGIBLE = (
    "Unable to create shift. The member cannot be named shift officer: they are "
    "not eligible for the Officer seat."
)


class RecordingApi:
    """Answers GETs by longest matching path prefix and records every write."""

    def __init__(self, gets: dict[str, object] | None = None) -> None:
        self.gets = gets or {}
        self.writes: list[tuple[str, str, dict]] = []

    def get(self, path: str):
        matches = [prefix for prefix in self.gets if path.startswith(prefix)]
        return self.gets[max(matches, key=len)] if matches else []

    def post(self, path: str, payload: dict | None = None):
        self.writes.append(("POST", path, payload or {}))
        return {"id": f"new-{len(self.writes)}", **(payload or {})}

    def put(self, path: str, payload: dict):
        self.writes.append(("PUT", path, payload))
        return payload

    def patch(self, path: str, payload: dict):
        self.writes.append(("PATCH", path, payload))
        return payload

    def payloads(self, path: str) -> list[dict]:
        return [p for verb, where, p in self.writes if verb == "POST" and where == path]


def seeder(api: object):
    return seed.Seeder(api, "http://127.0.0.1:3001")


class TheVoterRoll(unittest.TestCase):
    def test_the_open_roll_replaces_the_membership_tier_rules(self) -> None:
        # Null reads as "no rules", but leaves each tier's own attendance rule
        # in force. Only a version 2 set stands in for the tiers.
        assert seed.OPEN_ROLL["eligibility_rules"] == {"version": 2, "types": {}}


class StockChanges(unittest.TestCase):
    def test_each_supply_lot_carries_a_key_of_its_own(self) -> None:
        api = RecordingApi()
        name = next(n for n, lots in seed.Seeder.SUPPLY_LOTS.items() if len(lots) > 1)

        seeder(api)._seed_lots_for(name, "item")

        keys = [
            p.get("idempotency_key") for p in api.payloads("/inventory/items/item/lots")
        ]
        assert len(keys) > 1
        assert all(keys)
        assert len(set(keys)) == len(keys)

    def test_every_stock_change_in_the_seeder_sends_a_key(self) -> None:
        source = (SCREENSHOTS / "seed_demo_data.py").read_text(encoding="utf-8")
        calls = [
            part[:120]
            for ending in ('/lots",\n', '/issue",\n')
            for part in source.split(ending)[1:]
        ]

        assert len(calls) == 5
        for call in calls:
            assert '"idempotency_key": stock_change_key()' in call


class SkillSheets(unittest.TestCase):
    def test_only_a_sheet_with_a_scored_step_has_a_pass_mark(self) -> None:
        api = RecordingApi()
        step = seeder(api)

        # Tops up sheets already on file, of which an empty database has none.
        with mock.patch.object(step, "_backfill_missing_criteria"):
            with mock.patch.object(step, "_hydrated_templates", return_value=[]):
                step.seed_skills_testing()

        sheets = api.payloads("/training/skills-testing/templates")
        assert len(sheets) > 1
        for sheet in sheets:
            scored = any(
                step["type"] == "score"
                for section in sheet["sections"]
                for step in section["criteria"]
            )
            with self.subTest(sheet["name"]):
                assert sheet["passing_percentage"] == (70 if scored else None)


class Forms(unittest.TestCase):
    def test_a_form_that_emails_on_submission_names_somebody(self) -> None:
        api = RecordingApi()

        seeder(api).seed_forms()

        notifying = [f for f in api.payloads("/forms") if f.get("notify_on_submission")]
        assert notifying
        for form in notifying:
            assert form.get("notification_emails") == [seed.DEMO_ADMIN_EMAIL]


class ShiftOfficers(unittest.TestCase):
    class Api(RecordingApi):
        """Lets only ``lieutenant`` lead a shift."""

        refusal = NOT_ELIGIBLE

        def post(self, path: str, payload: dict | None = None):
            if (payload or {}).get("shift_officer_id") not in (None, "lieutenant"):
                raise seed.ApiError("POST", path, 400, self.refusal)
            return super().post(path, payload)

    def test_a_member_whose_rank_may_not_lead_is_passed_over(self) -> None:
        api = self.Api()

        shift, officer = seeder(api)._post_shift_with_officer(
            {"notes": "n"}, ["firefighter", "lieutenant", "captain"]
        )

        assert officer == "lieutenant"
        assert shift["shift_officer_id"] == "lieutenant"
        assert len(api.payloads("/scheduling/shifts")) == 1

    def test_with_nobody_to_lead_it_the_seat_is_left_open(self) -> None:
        api = self.Api()

        _shift, officer = seeder(api)._post_shift_with_officer({"notes": "n"}, ["emt"])

        assert officer is None
        assert api.payloads("/scheduling/shifts") == [{"notes": "n"}]

    def test_any_other_refusal_still_fails_the_step(self) -> None:
        api = self.Api()
        api.refusal = "end_time must be after start_time"

        try:
            seeder(api)._post_shift_with_officer({"notes": "n"}, ["emt"])
        except seed.ApiError as exc:
            detail = exc.detail
        else:
            detail = "nothing was raised"
        assert detail == api.refusal


class CrewSeats(unittest.TestCase):
    class Api(RecordingApi):
        """Clears only ``engineer`` to drive."""

        refusal = "The member is no longer eligible for the driver position"

        def post(self, path: str, payload: dict | None = None):
            body = payload or {}
            if body.get("position") == "driver" and body["user_id"] != "engineer":
                raise seed.ApiError("POST", path, 400, self.refusal)
            return super().post(path, payload)

    def test_a_seat_goes_to_the_first_member_cleared_for_it(self) -> None:
        api = self.Api()

        seated = seeder(api)._seat_crew(
            "s", ["driver", "firefighter"], ["emt", "engineer", "rookie"]
        )

        assert seated == ["engineer", "emt"]
        assert api.payloads("/scheduling/shifts/s/assignments") == [
            {"user_id": "engineer", "position": "driver"},
            {"user_id": "emt", "position": "firefighter"},
        ]

    def test_a_seat_nobody_is_cleared_for_stays_open(self) -> None:
        api = self.Api()

        seated = seeder(api)._seat_crew("s", ["driver", "firefighter"], ["emt"])

        assert seated == ["emt"]

    def test_any_other_refusal_still_fails_the_step(self) -> None:
        api = self.Api()
        api.refusal = "position is not a valid value"

        try:
            seeder(api)._seat_crew("s", ["driver"], ["emt"])
        except seed.ApiError as exc:
            detail = exc.detail
        else:
            detail = "nothing was raised"
        assert detail == api.refusal


class StarterLots(unittest.TestCase):
    def test_a_lot_is_emptied_before_it_is_deleted(self) -> None:
        class Api(RecordingApi):
            def patch(self, path: str, payload: dict):
                self.writes.append(("PATCH", path, payload))
                return payload

            def delete(self, path: str) -> None:
                self.writes.append(("DELETE", path, {}))

        api = Api()

        seeder(api)._drop_starter_lot({"id": "lot", "quantity": 1})

        assert api.writes == [
            (
                "PATCH",
                "/medical-supplies/lots/lot",
                {"quantity": 0, "expected_quantity": 1},
            ),
            ("DELETE", "/medical-supplies/lots/lot", {}),
        ]


class ShiftExchanges(unittest.TestCase):
    def test_the_named_member_accepts_before_an_officer_approves(self) -> None:
        step = seeder(None)
        names = (step.SECOND_MEMBER_USERNAME, "partner")
        api = RecordingApi(
            {"/users": [{"id": f"u-{name}", "username": name} for name in names]}
        )
        far = str(seed.TODAY + seed.timedelta(days=30))
        api.gets["/scheduling/my-shifts"] = [{"id": "mine", "shift_date": far}]
        api.gets["/scheduling/shifts/mine/exchange-candidates"] = [
            {"shift_id": "theirs", "user_id": "u-partner", "shift_date": far}
        ]
        step = seeder(api)
        sessions: list[str] = []

        def member_session(_url: str, user_id: str, _username: str) -> RecordingApi:
            sessions.append(user_id)
            return api

        with mock.patch.object(step, "member_session", member_session):
            step._seed_member_exchanges()

        answers = [w for w in api.writes if w[1].endswith(("/respond", "/review"))]
        assert [(path.rsplit("/", 1)[1], body) for _verb, path, body in answers] == [
            ("respond", {"accept": True}),
            (
                "review",
                {"status": "approved", "reviewer_notes": "Both seats covered."},
            ),
        ]
        assert "u-partner" in sessions

    def test_the_pending_exchange_is_accepted_and_spares_the_second_member(
        self,
    ) -> None:
        step = seeder(None)
        names = (
            step.SECOND_MEMBER_USERNAME,
            step.EXCHANGE_REQUESTER_USERNAME,
            "partner",
        )
        far = str(seed.TODAY + seed.timedelta(days=30))
        api = RecordingApi(
            {
                "/users": [{"id": f"u-{name}", "username": name} for name in names],
                # The second member's exchange is already on file, so only the
                # pending one is raised.
                "/scheduling/swap-requests": [
                    {
                        "id": "old",
                        "requesting_user_id": f"u-{step.SECOND_MEMBER_USERNAME}",
                    }
                ],
                "/scheduling/my-shifts": [{"id": "mine", "shift_date": far}],
                "/scheduling/shifts/mine/exchange-candidates": [
                    {
                        "shift_id": "hers",
                        "user_id": f"u-{step.SECOND_MEMBER_USERNAME}",
                        "shift_date": far,
                    },
                    {"shift_id": "theirs", "user_id": "u-partner", "shift_date": far},
                ],
            }
        )
        step = seeder(api)
        sessions: list[str] = []

        def member_session(_url: str, user_id: str, _username: str) -> RecordingApi:
            sessions.append(user_id)
            return api

        with mock.patch.object(step, "member_session", member_session):
            step._seed_member_exchanges()

        raised = api.payloads("/scheduling/swap-requests")
        assert [body["target_user_id"] for body in raised] == ["u-partner"]
        assert sessions[-1] == "u-partner"
        assert [
            body for _verb, path, body in api.writes if path.endswith("/respond")
        ] == [{"accept": True}]


class OutreachHistory(unittest.TestCase):
    def test_a_later_run_keeps_the_crew_on_the_day_the_event_was_held(self) -> None:
        # The app refuses attendance on any day but the event's own.
        now = seed.datetime(2026, 12, 24, 12, tzinfo=seed.timezone.utc)
        held_on = "2026-09-30T15:00:00Z"
        api = RecordingApi(
            {
                "/auth/me": {"id": "u-admin", "organization_id": "org"},
                "/users": [{"id": "u-crew", "username": "crew"}],
                "/events?": [
                    {
                        "id": "assembly",
                        "title": "Fire prevention assembly",
                        "start_datetime": held_on,
                    }
                ],
            }
        )
        history = [{"title": "Fire prevention assembly", "crew": 1, "at": 0.82}]

        with (
            mock.patch.object(seed, "NOW", now),
            mock.patch.object(seed.Seeder, "OUTREACH_HISTORY", history),
        ):
            seeder(api).seed_outreach_history()

        times = [body for _v, path, body in api.writes if path.endswith("/override")]
        assert [
            (
                seed.parse_iso(body["override_check_in_at"]),
                seed.parse_iso(body["override_check_out_at"]),
            )
            for body in times
        ] == [
            (
                seed.parse_iso(held_on),
                seed.parse_iso(held_on) + seed.timedelta(hours=1),
            )
        ]


class CancelledShifts(unittest.TestCase):
    """The app takes neither attendance nor a call count on a cancelled shift."""

    SHIFTS = [
        {
            "id": shift_id,
            "shift_date": "2020-01-01",
            "start_time": "2020-01-01T12:00:00Z",
            "end_time": "2020-01-02T00:00:00Z",
            "cancelled_at": cancelled_at,
        }
        for shift_id, cancelled_at in [
            ("cancelled", "2019-12-31T00:00:00Z"),
            ("worked", None),
        ]
    ]

    def test_nobody_is_checked_in_to_one(self) -> None:
        api = RecordingApi(
            {
                f"/scheduling/shifts/{shift['id']}/assignments": [{"user_id": "u-crew"}]
                for shift in self.SHIFTS
            }
        )

        seeder(api)._seed_shift_attendance(self.SHIFTS)

        assert [path for _verb, path, _body in api.writes] == [
            "/scheduling/shifts/worked/attendance"
        ]

    def test_no_calls_are_counted_against_one(self) -> None:
        api = RecordingApi({"/scheduling/shifts?": self.SHIFTS})
        runs = [{"fire": 1}]

        with mock.patch.object(seed.Seeder, "COUNT_ONLY_RUNS", runs):
            seeder(api)._record_count_only_calls()

        assert [path for _verb, path, _body in api.writes] == [
            "/scheduling/shifts/worked/closeout/calls"
        ]


if __name__ == "__main__":
    unittest.main()
