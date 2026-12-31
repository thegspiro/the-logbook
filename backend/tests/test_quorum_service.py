"""
Tests for the quorum service (app/services/quorum_service.py).

Covers config resolution (per-meeting override vs org default vs disabled),
count- and percentage-based quorum, and the ceil-rounding rule for percentage
thresholds — a threshold is a floor that must be met or exceeded, so the
required head-count rounds UP, never to nearest (a supermajority must not pass
below its threshold). DB mocked; no MySQL.
"""

from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services.quorum_service import QuorumService


def _one(obj):
    return MagicMock(scalar_one_or_none=MagicMock(return_value=obj))


def _scalar(value):
    return MagicMock(scalar=MagicMock(return_value=value))


def _minutes(**kw):
    return SimpleNamespace(
        id=kw.get("id", "min-1"),
        organization_id=kw.get("organization_id", "org-1"),
        quorum_type=kw.get("quorum_type"),
        quorum_threshold=kw.get("quorum_threshold"),
        attendees=kw.get("attendees", []),
        quorum_met=kw.get("quorum_met"),
        quorum_count=kw.get("quorum_count"),
        quorum_required=kw.get("quorum_required"),
        quorum_basis=kw.get("quorum_basis"),
        quorum_override_reason=kw.get("quorum_override_reason"),
        status=kw.get("status", "draft"),
        meeting_date=datetime(2026, 3, 1, tzinfo=timezone.utc),
    )


# A department that has chosen nothing. Every calculation reads the settings,
# for who counts toward quorum, even when the meeting overrides the threshold.
_ORG = SimpleNamespace(settings={})


def _attendees(present, absent=0):
    return [{"present": True}] * present + [{"present": False}] * absent


def _db(side_effect):
    db = MagicMock()
    db.execute = AsyncMock(side_effect=side_effect)
    # Nobody here is retired; test_member_retirement.py counts those.
    db.scalars = AsyncMock(return_value=[])
    db.commit = AsyncMock()
    return db


class TestConfigResolution:
    async def test_meeting_not_found(self):
        db = _db([_one(None)])
        out = await QuorumService(db).calculate_quorum("min-x", "org-1")
        assert out == (False, 0, 0, "Meeting not found")
        db.commit.assert_not_awaited()

    async def test_quorum_disabled_passes_through(self):
        # No per-meeting override and org config disabled -> always "met".
        minutes = _minutes(attendees=_attendees(0))
        org = SimpleNamespace(settings={"quorum_config": {"enabled": False}})
        out = await QuorumService(_db([_one(minutes), _one(org)])).calculate_quorum(
            "min-1", "org-1"
        )
        assert out == (True, 0, 0, "Quorum checking not enabled")

    async def test_missing_org_returns_disabled(self):
        minutes = _minutes(attendees=_attendees(3))
        out = await QuorumService(_db([_one(minutes), _one(None)])).calculate_quorum(
            "min-1", "org-1"
        )
        assert out[0] is True
        assert out[3] == "Quorum checking not enabled"


class TestQuorumRecalcLocking:
    """Pitfall #27: two check-ins recalculating quorum for the same meeting
    at nearly the same instant must not each read a stale attendee list and
    overwrite the other's quorum_met/quorum_count. The minutes fetch is
    locked."""

    async def test_minutes_fetch_is_locked(self):
        minutes = _minutes(
            quorum_type="count", quorum_threshold=2, attendees=_attendees(2)
        )
        db = _db([_one(minutes), _one(_ORG)])

        await QuorumService(db).calculate_quorum("min-1", "org-1")

        stmt = db.execute.await_args_list[0].args[0]
        assert "FOR UPDATE" in str(stmt)

    async def test_minutes_fetch_repopulates_an_already_loaded_instance(self):
        """The lock alone is not enough on a session that already holds this
        row. set_meeting_quorum_config loads and commits this same
        MeetingMinutes instance before calling here; with
        expire_on_commit=False it stays in the session's identity map, and a
        re-SELECT for a row already in the identity map does not copy the new
        row's columns onto the cached Python object unless the query opts
        into populate_existing -- the lock is acquired at the SQL level, but
        `minutes.attendees` would still read the pre-lock value. Same
        requirement as membership_pipeline_service.py's
        `execution_options(populate_existing=True)`."""
        minutes = _minutes(
            quorum_type="count", quorum_threshold=2, attendees=_attendees(2)
        )
        db = _db([_one(minutes), _one(_ORG)])

        await QuorumService(db).calculate_quorum("min-1", "org-1")

        stmt = db.execute.await_args_list[0].args[0]
        assert stmt.get_execution_options().get("populate_existing") is True


class TestCountQuorum:
    async def test_count_override_met(self):
        minutes = _minutes(
            quorum_type="count", quorum_threshold=5, attendees=_attendees(5)
        )
        db = _db([_one(minutes), _one(_ORG)])
        met, present, required, _ = await QuorumService(db).calculate_quorum(
            "min-1", "org-1"
        )
        assert (met, present, required) == (True, 5, 5)
        assert minutes.quorum_met is True
        assert minutes.quorum_count == 5
        db.commit.assert_awaited()

    async def test_count_override_not_met(self):
        minutes = _minutes(
            quorum_type="count", quorum_threshold=8, attendees=_attendees(5, absent=2)
        )
        met, present, required, _ = await QuorumService(
            _db([_one(minutes), _one(_ORG)])
        ).calculate_quorum("min-1", "org-1")
        assert (met, present, required) == (False, 5, 8)

    async def test_a_fractional_count_rounds_up(self):
        """MM6-10: "count" truncated its threshold, so 2.5 members needed 2
        and 0.5 needed nobody. A head-count bar is met or exceeded, like the
        percentage one, so it rounds up and never falls below one."""
        for threshold, expected in ((2.5, 3), (0.5, 1), (3.0, 3)):
            minutes = _minutes(
                quorum_type="count", quorum_threshold=threshold, attendees=_attendees(2)
            )
            _, _, required, _ = await QuorumService(
                _db([_one(minutes), _one(_ORG)])
            ).calculate_quorum("min-1", "org-1")
            assert required == expected, threshold


class TestApprovedMinutesAreNotRecalculated:
    """MM-17: approved minutes keep the quorum result they were ratified
    with; reading quorum must not rewrite it from today's figures."""

    async def test_stored_result_is_reported_and_not_written(self):
        minutes = _minutes(
            status="approved",
            quorum_type="count",
            quorum_threshold=8,
            attendees=_attendees(5),
            quorum_met=True,
            quorum_count=9,
        )
        db = _db([_one(minutes), _one(_ORG)])
        met, present, required, _ = await QuorumService(db).calculate_quorum(
            "min-1", "org-1"
        )
        assert (met, present, required) == (True, 9, 8)
        assert minutes.quorum_met is True
        assert minutes.quorum_count == 9
        db.commit.assert_not_awaited()

    async def test_approved_without_a_stored_result_is_not_written_either(self):
        minutes = _minutes(
            status="approved",
            quorum_type="count",
            quorum_threshold=5,
            attendees=_attendees(5),
        )
        db = _db([_one(minutes), _one(_ORG)])
        met, present, _, _ = await QuorumService(db).calculate_quorum("min-1", "org-1")
        assert (met, present) == (True, 5)
        assert minutes.quorum_met is None
        db.commit.assert_not_awaited()


class TestApprovedMinutesKeepTheirBar:
    """The bar an approved meeting was graded against is the one recorded with
    its result, not one rebuilt from today's roster: a department that has
    grown since would otherwise show "met" beside a bar the meeting missed."""

    async def test_stored_bar_is_reported_not_recomputed(self):
        minutes = _minutes(
            status="approved",
            quorum_type="percentage",
            quorum_threshold=50.0,
            attendees=_attendees(20),
            quorum_met=True,
            quorum_count=20,
            quorum_required=20,
            quorum_basis="50% of 40 active members = 20 required",
        )
        # Today the department has 60 active members, so a recomputed bar
        # would be 30 and the description would name 60.
        db = _db([_one(minutes), _one(_ORG), _scalar(60)])
        met, present, required, description = await QuorumService(db).calculate_quorum(
            "min-1", "org-1"
        )
        assert (met, present, required) == (True, 20, 20)
        assert description == "50% of 40 active members = 20 required"
        db.commit.assert_not_awaited()

    async def test_a_recalculation_records_the_bar(self):
        minutes = _minutes(
            quorum_type="percentage", quorum_threshold=50.0, attendees=_attendees(5)
        )
        db = _db([_one(minutes), _one(_ORG), _scalar(10)])
        await QuorumService(db).calculate_quorum("min-1", "org-1")
        assert minutes.quorum_required == 5
        assert minutes.quorum_basis == "50% of 10 active members = 5 required"

    async def test_a_bar_of_one_member_is_singular(self):
        minutes = _minutes(
            quorum_type="count", quorum_threshold=1.0, attendees=_attendees(1)
        )
        db = _db([_one(minutes), _one(_ORG)])
        await QuorumService(db).calculate_quorum("min-1", "org-1")
        assert minutes.quorum_basis == "1 member required"


class TestDisabledQuorumIsRecorded:
    """A recalculation with quorum checking off replaces an earlier result, so
    minutes approved afterwards do not report a bar the department dropped.
    It is recorded as "not checked", never as a pass: the minutes page and
    the printed minutes show any stored result as a statement of fact."""

    async def test_disabled_result_replaces_an_earlier_one(self):
        minutes = _minutes(
            attendees=_attendees(3),
            quorum_met=False,
            quorum_count=3,
            quorum_required=5,
            quorum_basis="5 members required",
        )
        db = _db([_one(minutes), _one(_ORG)])
        out = await QuorumService(db).calculate_quorum("min-1", "org-1")

        assert out == (True, 0, 0, "Quorum checking not enabled")
        assert minutes.quorum_met is None
        assert minutes.quorum_count is None
        assert minutes.quorum_required is None
        assert minutes.quorum_basis == "Quorum checking not enabled"
        db.commit.assert_awaited()

    async def test_approved_minutes_report_the_recorded_disabled_result(self):
        # Quorum checking was off when these were approved. Turning it on
        # since does not grade them: the department's settings are not read.
        minutes = _minutes(
            status="approved",
            attendees=_attendees(3),
            quorum_met=None,
            quorum_count=None,
            quorum_required=None,
            quorum_basis="Quorum checking not enabled",
        )
        enabled = SimpleNamespace(
            settings={
                "quorum_config": {"enabled": True, "type": "count", "threshold": 5}
            }
        )
        db = _db([_one(minutes), _one(enabled)])
        out = await QuorumService(db).calculate_quorum("min-1", "org-1")

        assert out == (True, 0, 0, "Quorum checking not enabled")
        assert minutes.quorum_met is None
        db.commit.assert_not_awaited()


class TestPercentageQuorum:
    def _db_for_percent(self, minutes, active):
        # Per-meeting percentage override: minutes lookup, the department's
        # settings (who counts), then active count.
        return _db([_one(minutes), _one(_ORG), _scalar(active)])

    async def test_simple_majority_even(self):
        # 50% of 10 = 5.0 exactly -> required 5 (epsilon must not push to 6).
        minutes = _minutes(
            quorum_type="percentage", quorum_threshold=50.0, attendees=_attendees(5)
        )
        met, present, required, _ = await QuorumService(
            self._db_for_percent(minutes, 10)
        ).calculate_quorum("min-1", "org-1")
        assert (met, present, required) == (True, 5, 5)

    async def test_supermajority_rounds_up_not_nearest(self):
        # 67% of 9 = 6.03 -> required 7 (ceil), NOT 6 (round). 6/9 = 66.7% < 67%.
        minutes = _minutes(
            quorum_type="percentage",
            quorum_threshold=67.0,
            attendees=_attendees(6, absent=3),
        )
        met, present, required, _ = await QuorumService(
            self._db_for_percent(minutes, 9)
        ).calculate_quorum("min-1", "org-1")
        assert required == 7
        assert met is False

    async def test_small_fraction_rounds_up(self):
        # 21% of 10 = 2.1 -> required 3, not 2 (2 would be only 20%).
        minutes = _minutes(
            quorum_type="percentage", quorum_threshold=21.0, attendees=_attendees(2)
        )
        _, _, required, _ = await QuorumService(
            self._db_for_percent(minutes, 10)
        ).calculate_quorum("min-1", "org-1")
        assert required == 3

    async def test_required_is_at_least_one(self):
        # Tiny percentage of a small body still requires a present body.
        minutes = _minutes(
            quorum_type="percentage", quorum_threshold=1.0, attendees=_attendees(1)
        )
        _, _, required, _ = await QuorumService(
            self._db_for_percent(minutes, 1)
        ).calculate_quorum("min-1", "org-1")
        assert required == 1

    async def test_percentage_from_org_default(self):
        # No per-meeting override -> org default config drives it.
        minutes = _minutes(attendees=_attendees(6))
        org = SimpleNamespace(
            settings={
                "quorum_config": {
                    "enabled": True,
                    "type": "percentage",
                    "threshold": 50.0,
                }
            }
        )
        db = _db([_one(minutes), _one(org), _scalar(10)])
        met, present, required, _ = await QuorumService(db).calculate_quorum(
            "min-1", "org-1"
        )
        assert (met, present, required) == (True, 6, 5)


class TestWhoCounts:
    """Owner decision 2026-11-01: the department chooses who counts."""

    _ROLL = [
        {"status": "present"},
        {"status": "late"},
        {"status": "left_early"},
        {"status": "proxy"},
        {"status": "guest"},
    ]

    async def _count(self, settings):
        minutes = _minutes(
            quorum_type="count", quorum_threshold=3, attendees=self._ROLL
        )
        db = _db([_one(minutes), _one(SimpleNamespace(settings=settings))])
        return await QuorumService(db).calculate_quorum("min-1", "org-1")

    async def test_unset_counts_everyone_in_the_room(self):
        met, present, _, description = await self._count({})
        assert (met, present) == (True, 3)
        assert description == "3 members required"

    async def test_the_department_rule_is_applied_and_described(self):
        settings = {
            "minutes": {"quorum_counts_left_early": False, "proxy_attendance": True}
        }
        met, present, _, description = await self._count(settings)
        assert (met, present) == (True, 3)
        assert description == (
            "3 members required "
            "(members who left early not counted; proxies counted)"
        )

        settings = {"minutes": {"quorum_counts_left_early": False}}
        met, present, _, _ = await self._count(settings)
        assert (met, present) == (False, 2)


class TestUpdateOnCheckin:
    async def test_returns_status_dict(self):
        minutes = _minutes(
            quorum_type="count", quorum_threshold=3, attendees=_attendees(4)
        )
        out = await QuorumService(
            _db([_one(minutes), _one(_ORG)])
        ).update_quorum_on_checkin("min-1", "org-1")
        assert out == {
            "quorum_met": True,
            "present_count": 4,
            "required_count": 3,
            "description": "3 members required",
        }


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-v"]))
