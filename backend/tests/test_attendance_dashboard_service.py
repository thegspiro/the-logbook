"""
Tests for the attendance dashboard service
(app/services/attendance_dashboard_service.py).

Covers the per-member attendance math (attended / waived / on-leave /
eligible / percentage), the permanent-leave (end_date=None) regression that
previously raised TypeError and crashed the whole dashboard, the voting
column's use of the ballot gate, and the waiver grant/list paths. DB mocked; no MySQL.
"""

from datetime import date, datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services.attendance_dashboard_service import AttendanceDashboardService


@pytest.fixture(autouse=True)
def _fixed_today(monkeypatch):
    # Attendance windows end at the department's today; pin it so the 2026
    # meeting dates below stay inside the twelve-month look-back.
    monkeypatch.setattr(
        "app.services.attendance_dashboard_service.today_in",
        lambda _tz: date(2026, 9, 1),
    )


@pytest.fixture(autouse=True)
def voting_gate(monkeypatch):
    """The ballot gate the Voting column reports, stubbed: these tests are
    about the dashboard, and the gate makes queries the mocked session does
    not script. Defaults to "may vote"."""
    gate = AsyncMock(return_value=None)
    monkeypatch.setattr(
        "app.services.attendance_dashboard_service.ElectionService."
        "voting_reason_under_rules",
        lambda self, *args, **kwargs: gate(*args, **kwargs),
    )
    return gate


def _one(obj):
    return MagicMock(scalar_one_or_none=MagicMock(return_value=obj))


def _scalars(items):
    r = MagicMock()
    r.scalars.return_value.all.return_value = items
    return r


def _org(tiers=None):
    settings = {"membership_tiers": {"tiers": tiers or []}}
    return SimpleNamespace(id="org-1", settings=settings)


def _member(uid="u1", membership_type="active", member_status=None):
    return SimpleNamespace(
        id=uid,
        full_name="Jane Smith",
        display_name="Jane Smith",
        membership_type=membership_type,
        member_status=member_status,
        hire_date=None,
        last_name="Smith",
        first_name="Jane",
    )


def _meeting(mid, d, mtype="business"):
    return SimpleNamespace(
        id=mid, meeting_date=d, meeting_type=mtype, organization_id="org-1"
    )


def _att(uid, mid, present=False, waiver_reason=None):
    return SimpleNamespace(
        id=f"att-{uid}-{mid}",
        user_id=uid,
        meeting_id=mid,
        present=present,
        waiver_reason=waiver_reason,
    )


def _leave(uid, start, end):
    return SimpleNamespace(user_id=uid, start_date=start, end_date=end)


def _dash_db(org, members, meetings, attendance, leaves, stints=()):
    # Mirrors get_dashboard's execute order: org, members, meetings,
    # attendance (only if meetings), leaves, service stints (only if members).
    seq = [_one(org), _scalars(members), _scalars(meetings)]
    if meetings:
        seq.append(_scalars(attendance))
    seq.append(_scalars(leaves))
    if members:
        seq.append(_scalars(stints))
    db = MagicMock()
    db.execute = AsyncMock(side_effect=seq)
    return db


class TestDashboardMath:
    async def test_basic_percentage_and_counts(self):
        meetings = [_meeting("m1", date(2026, 1, 1)), _meeting("m2", date(2026, 2, 1))]
        attendance = [_att("u1", "m1", present=True), _att("u1", "m2", present=False)]
        db = _dash_db(_org(), [_member()], meetings, attendance, [])
        out = await AttendanceDashboardService(db).get_dashboard("org-1")
        row = out["members"][0]
        assert row["total_meetings"] == 2
        assert row["meetings_attended"] == 1
        assert row["eligible_meetings"] == 2
        assert row["attendance_pct"] == 50.0
        assert row["meetings_absent"] == 1

    async def test_waiver_excluded_from_denominator(self):
        meetings = [_meeting("m1", date(2026, 1, 1)), _meeting("m2", date(2026, 2, 1))]
        attendance = [
            _att("u1", "m1", present=True),
            _att("u1", "m2", waiver_reason="sick"),
        ]
        db = _dash_db(_org(), [_member()], meetings, attendance, [])
        row = (await AttendanceDashboardService(db).get_dashboard("org-1"))["members"][
            0
        ]
        assert row["meetings_waived"] == 1
        assert row["eligible_meetings"] == 1
        assert row["attendance_pct"] == 100.0

    async def test_no_meetings_defaults_to_100(self):
        db = _dash_db(_org(), [_member()], [], [], [])
        row = (await AttendanceDashboardService(db).get_dashboard("org-1"))["members"][
            0
        ]
        assert row["attendance_pct"] == 100.0
        assert row["total_meetings"] == 0

    async def test_waived_and_on_leave_meeting_excluded_only_once(self):
        # m1 is both waived AND inside the leave. Subtracting waived and
        # on-leave separately removed it twice, shrinking the denominator and
        # inflating the percentage (the old code returned 100.0 here, not 50.0).
        meetings = [
            _meeting("m1", date(2026, 6, 1)),
            _meeting("m2", date(2026, 7, 1)),
            _meeting("m3", date(2026, 8, 1)),
        ]
        attendance = [
            _att("u1", "m1", waiver_reason="sick"),
            _att("u1", "m2", present=True),
        ]
        leaves = [_leave("u1", date(2026, 6, 1), date(2026, 6, 30))]  # covers m1
        db = _dash_db(_org(), [_member()], meetings, attendance, leaves)
        row = (await AttendanceDashboardService(db).get_dashboard("org-1"))["members"][
            0
        ]
        # excluded = {m1}; eligible = {m2, m3}; attended within eligible = {m2}.
        assert row["eligible_meetings"] == 2
        assert row["attendance_pct"] == 50.0

    async def test_attendance_during_leave_cannot_exceed_100(self):
        # Present at a meeting that fell during the leave must not count in the
        # numerator while it is excluded from the denominator (old code: 200%).
        meetings = [_meeting("m1", date(2026, 6, 1)), _meeting("m2", date(2026, 7, 1))]
        attendance = [
            _att("u1", "m1", present=True),
            _att("u1", "m2", present=True),
        ]
        leaves = [_leave("u1", date(2026, 6, 1), date(2026, 6, 30))]  # covers m1
        db = _dash_db(_org(), [_member()], meetings, attendance, leaves)
        row = (await AttendanceDashboardService(db).get_dashboard("org-1"))["members"][
            0
        ]
        assert row["eligible_meetings"] == 1
        assert row["attendance_pct"] == 100.0


class TestLeaveOfAbsence:
    async def test_permanent_leave_does_not_crash(self):
        # Regression: end_date=None previously raised TypeError (date <= None).
        meetings = [_meeting("m1", date(2026, 6, 1)), _meeting("m2", date(2026, 1, 1))]
        leaves = [_leave("u1", date(2026, 5, 1), None)]  # open-ended
        db = _dash_db(_org(), [_member()], meetings, [], leaves)
        row = (await AttendanceDashboardService(db).get_dashboard("org-1"))["members"][
            0
        ]
        # June meeting falls inside the open-ended leave; January does not.
        assert row["meetings_on_leave"] == 1
        assert row["eligible_meetings"] == 1

    async def test_bounded_leave_excludes_in_range_meetings(self):
        meetings = [_meeting("m1", date(2026, 6, 1)), _meeting("m2", date(2026, 1, 1))]
        leaves = [_leave("u1", date(2026, 5, 1), date(2026, 7, 1))]
        db = _dash_db(_org(), [_member()], meetings, [], leaves)
        row = (await AttendanceDashboardService(db).get_dashboard("org-1"))["members"][
            0
        ]
        assert row["meetings_on_leave"] == 1


class TestVotingEligibility:
    """The Voting column reports the gate the ballot send applies, under the
    department's regular business meeting rules (pitfall #29); it no longer
    reads the tier ladder itself. That gate's own behaviour is covered in
    test_voter_type_rules.py."""

    async def test_reports_the_ballot_gate_answer(self, voting_gate):
        voting_gate.return_value = "Probationary members may not vote"
        db = _dash_db(_org(), [_member()], [], [], [])
        row = (await AttendanceDashboardService(db).get_dashboard("org-1"))["members"][
            0
        ]
        assert row["voting_eligible"] is False
        assert row["voting_blocked_reason"] == "Probationary members may not vote"

    async def test_the_gate_is_given_the_regular_rules_with_the_tiers_folded_in(
        self, voting_gate
    ):
        tiers = [{"id": "probationary", "benefits": {"voting_eligible": False}}]
        member = _member(membership_type="probationary")
        db = _dash_db(_org(tiers), [member], [], [], [])
        await AttendanceDashboardService(db).get_dashboard("org-1")
        judged, organization_id, rules, _org_arg = voting_gate.call_args.args
        assert judged is member
        assert organization_id == "org-1"
        assert rules["version"] == 2
        assert rules["types"]["probationary"]["may_vote"] is False

    async def test_summary_counts_members_held_back_by_attendance(self, voting_gate):
        voting_gate.side_effect = [
            "Attended 1 of the last 2 meetings; 2 required to vote",
            "Probationary members may not vote",
            None,
        ]
        members = [_member("u1"), _member("u2"), _member("u3")]
        db = _dash_db(_org(), members, [], [], [])
        out = await AttendanceDashboardService(db).get_dashboard("org-1")
        assert out["summary"]["voting_eligible_count"] == 1
        assert out["summary"]["voting_blocked_by_attendance"] == 1

    async def test_tier_is_found_by_status_for_an_administrative_member(self):
        # An administrative Life member's legacy value is "administrative";
        # the tier column must still name the Life tier.
        tiers = [{"id": "life", "name": "Life Member"}]
        member = _member(membership_type="administrative", member_status="life")
        db = _dash_db(_org(tiers), [member], [], [], [])
        row = (await AttendanceDashboardService(db).get_dashboard("org-1"))["members"][
            0
        ]
        assert row["membership_tier"] == "life"
        assert row["tier_name"] == "Life Member"

    async def test_summary_aggregates(self):
        meetings = [_meeting("m1", date(2026, 1, 1))]
        attendance = [_att("u1", "m1", present=True)]
        db = _dash_db(_org(), [_member()], meetings, attendance, [])
        out = await AttendanceDashboardService(db).get_dashboard("org-1")
        assert out["summary"]["total_members"] == 1
        assert out["summary"]["avg_attendance_pct"] == 100.0
        assert out["summary"]["voting_eligible_count"] == 1


class TestWaivers:
    async def test_grant_creates_record_when_absent(self):
        db = MagicMock()
        # assert_in_org(Meeting), assert_in_org(User), the meeting row lock,
        # then the existing-attendee lookup (no existing attendee).
        db.execute = AsyncMock(
            side_effect=[_one("m1"), _one("u1"), _one("m1"), _one(None)]
        )
        db.add = MagicMock()
        db.commit = AsyncMock()
        out = await AttendanceDashboardService(db).grant_waiver(
            "m1", "u1", "org-1", "admin", "Out of town"
        )
        assert out["waiver_reason"] == "Out of town"
        db.add.assert_called_once()
        db.commit.assert_awaited()

    async def test_grant_updates_existing_record(self):
        existing = SimpleNamespace(
            id="att1",
            excused=False,
            waiver_reason=None,
            waiver_granted_by=None,
            waiver_granted_at=None,
            waiver_request_id="req-1",
            present=True,
        )
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[_one("m1"), _one("u1"), _one("m1"), _one(existing)]
        )
        db.add = MagicMock()
        db.commit = AsyncMock()
        await AttendanceDashboardService(db).grant_waiver(
            "m1", "u1", "org-1", "admin", "Sick"
        )
        assert existing.waiver_reason == "Sick"
        assert existing.excused is True
        # The Secretary's words now stand for the waiver, not the request's
        # standard text; and a member who attended still attended.
        assert existing.waiver_request_id is None
        assert existing.present is True
        db.add.assert_not_called()

    async def test_grant_rejects_meeting_outside_org(self):
        db = MagicMock()
        db.execute = AsyncMock(return_value=_one(None))  # Meeting not in org
        db.add = MagicMock()
        db.commit = AsyncMock()
        with pytest.raises(ValueError, match="Meeting"):
            await AttendanceDashboardService(db).grant_waiver(
                "m1", "u1", "org-1", "admin", "Out of town"
            )
        db.add.assert_not_called()
        db.commit.assert_not_awaited()

    @pytest.mark.parametrize(
        ("present", "on_leave", "expected"),
        [
            (False, False, None),
            (True, False, "attended"),
            (False, True, "on_leave"),
            (True, True, "on_leave"),
        ],
    )
    async def test_a_waiver_the_tally_does_not_count_says_why(
        self, present, on_leave, expected
    ):
        held_on = date(2026, 1, 12)
        waiver = SimpleNamespace(
            id="att1",
            user_id="u1",
            present=present,
            waiver_reason="Sick",
            waiver_granted_by=None,
            waiver_granted_at=None,
        )
        leaves = [_leave("u1", held_on, None)] if on_leave else []
        db = MagicMock()
        db.scalar = AsyncMock(return_value=held_on)
        db.execute = AsyncMock(
            side_effect=[
                _scalars([waiver]),
                MagicMock(scalars=MagicMock(return_value=leaves)),
                _one(SimpleNamespace(display_name="Jane Smith")),
            ]
        )

        (row,) = await AttendanceDashboardService(db).list_waivers("m1", "org-1")

        assert row["superseded_by"] == expected

    async def test_list_waivers_resolves_names(self):
        waiver = SimpleNamespace(
            id="att1",
            user_id="u1",
            waiver_reason="Sick",
            waiver_granted_by="admin",
            waiver_granted_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
        )
        # The waiver list is an everyday screen: members appear under the
        # name they go by, not their legal first name.
        member = SimpleNamespace(full_name="Jane Smith", display_name="Janie Smith")
        grantor = SimpleNamespace(full_name="Robert Admin", display_name="Bob Admin")
        db = MagicMock()
        db.scalar = AsyncMock(return_value=None)
        db.execute = AsyncMock(
            side_effect=[_scalars([waiver]), _one(member), _one(grantor)]
        )
        out = await AttendanceDashboardService(db).list_waivers("m1", "org-1")
        assert out[0]["member_name"] == "Janie Smith"
        assert out[0]["granted_by_name"] == "Bob Admin"

    async def test_list_waivers_scopes_member_and_grantor_lookup_to_org(self):
        """w.user_id/w.waiver_granted_by come off an already org-scoped
        MeetingAttendee row today, but the name lookup must not rely on
        that being the only guard — a future write path that skips it
        would otherwise leak a cross-org member's name (pitfall 14a)."""
        waiver = SimpleNamespace(
            id="att1",
            user_id="u1",
            waiver_reason="Sick",
            waiver_granted_by="admin",
            waiver_granted_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
        )
        member = SimpleNamespace(full_name="Jane Smith", display_name="Jane Smith")
        grantor = SimpleNamespace(full_name="Bob Admin", display_name="Bob Admin")
        captured = []

        async def _execute(stmt):
            # The column list of a `select(User)` always mentions
            # "organization_id" (it's a mapped column) even with no such
            # filter — so check the WHERE clause specifically, not the
            # whole compiled statement.
            where_sql = str(
                stmt.whereclause.compile(compile_kwargs={"literal_binds": True})
            )
            captured.append(where_sql)
            if len(captured) == 1:
                return _scalars([waiver])
            if len(captured) == 2:
                return _one(member)
            return _one(grantor)

        db = MagicMock()
        db.scalar = AsyncMock(return_value=None)
        db.execute = _execute

        await AttendanceDashboardService(db).list_waivers("m1", "org-1")

        member_query, grantor_query = captured[1], captured[2]
        assert "organization_id" in member_query
        assert "organization_id" in grantor_query


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-v"]))
