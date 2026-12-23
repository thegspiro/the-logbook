"""
Tests for the member leave-of-absence service
(app/services/member_leave_service.py).

Covers the auto-linked training-waiver lifecycle on create/update/deactivate.
Which months a leave excuses is ``training_waiver_service.month_waivers``,
tested in ``test_training_waiver_periods.py``. The DB session is mocked, so no
MySQL is needed.
"""

from datetime import date
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services.member_leave_service import MemberLeaveService


@pytest.fixture(autouse=True)
def _audit(monkeypatch):
    """The linked waiver's audit entries (since 2026-11-30) are checked
    against a real database in test_leave_linked_waiver_audit.py; here the
    session is a mock, so the call is stood in for and recorded."""
    monkeypatch.setattr(
        "app.services.member_leave_service.log_audit_event", AsyncMock()
    )


class TestCreateLeave:
    def _service(self):
        db = MagicMock()
        db.add = MagicMock()
        db.commit = AsyncMock()
        db.refresh = AsyncMock()
        # create_leave verifies the member belongs to the caller's org (XC-1)
        # before writing; resolve that lookup to "member found".
        member_check = MagicMock()
        member_check.scalar_one_or_none.return_value = "u1"
        db.execute = AsyncMock(return_value=member_check)
        return MemberLeaveService(db), db

    async def test_creates_linked_waiver_by_default(self):
        service, db = self._service()
        leave = await service.create_leave(
            organization_id="org",
            user_id="u1",
            start_date=date(2026, 6, 1),
            end_date=date(2026, 8, 31),
            leave_type="medical",
            reason="Surgery recovery",
            granted_by="admin",
        )
        # Two adds: the waiver first, then the leave, linked together.
        assert db.add.call_count == 2
        waiver = db.add.call_args_list[0].args[0]
        assert leave.linked_training_waiver_id == str(waiver.id)
        assert waiver.user_id == "u1"
        assert "Surgery recovery" in waiver.reason
        assert waiver.active is True

    async def test_exempt_skips_waiver(self):
        service, db = self._service()
        leave = await service.create_leave(
            organization_id="org",
            user_id="u1",
            start_date=date(2026, 6, 1),
            exempt_from_training_waiver=True,
        )
        assert db.add.call_count == 1  # only the leave
        assert leave.linked_training_waiver_id is None

    async def test_unknown_leave_type_falls_back_to_other(self):
        service, _ = self._service()
        leave = await service.create_leave(
            organization_id="org",
            user_id="u1",
            start_date=date(2026, 6, 1),
            leave_type="sabbatical-on-mars",
            exempt_from_training_waiver=True,
        )
        assert leave.leave_type.value == "other"


class TestUpdateLeaveWaiverSync:
    def _service(self, leave, waiver=None):
        db = MagicMock()
        # First execute: get_leave; later executes: waiver lookups.
        results = [MagicMock(scalar_one_or_none=MagicMock(return_value=leave))]
        if waiver is not None:
            results.append(MagicMock(scalar_one_or_none=MagicMock(return_value=waiver)))
        db.execute = AsyncMock(side_effect=results)
        db.add = MagicMock()
        db.commit = AsyncMock()
        db.refresh = AsyncMock()
        return MemberLeaveService(db), db

    def _existing_leave(self, **kw):
        from app.models.user import LeaveType

        return SimpleNamespace(
            id="leave-1",
            user_id="u1",
            organization_id="org",
            leave_type=LeaveType.OTHER,
            reason="r",
            start_date=date(2026, 6, 1),
            end_date=date(2026, 8, 31),
            granted_by=None,
            active=True,
            exempt_from_training_waiver=kw.get("exempt", False),
            linked_training_waiver_id=kw.get("waiver_id"),
            updated_at=None,
        )

    async def test_becoming_exempt_deactivates_linked_waiver(self):
        waiver = SimpleNamespace(
            id="waiver-1", user_id="u1", active=True, updated_at=None
        )
        leave = self._existing_leave(exempt=False, waiver_id="w-1")
        service, _ = self._service(leave, waiver)

        updated = await service.update_leave(
            "org", "leave-1", exempt_from_training_waiver=True
        )
        assert updated is leave
        assert waiver.active is False
        assert leave.linked_training_waiver_id is None

    async def test_clearing_exempt_creates_linked_waiver(self):
        leave = self._existing_leave(exempt=True, waiver_id=None)
        service, db = self._service(leave)

        await service.update_leave("org", "leave-1", exempt_from_training_waiver=False)
        assert db.add.call_count == 1  # the new waiver
        assert leave.linked_training_waiver_id is not None

    async def test_date_change_syncs_to_linked_waiver(self):
        waiver = SimpleNamespace(
            id="waiver-1",
            user_id="u1",
            start_date=date(2026, 6, 1),
            end_date=date(2026, 8, 31),
            updated_at=None,
        )
        leave = self._existing_leave(exempt=False, waiver_id="w-1")
        service, _ = self._service(leave, waiver)

        await service.update_leave("org", "leave-1", end_date=date(2026, 9, 30))
        assert leave.end_date == date(2026, 9, 30)
        assert waiver.end_date == date(2026, 9, 30)

    async def test_patching_inactive_deactivates_linked_waiver(self):
        """PATCH active=false must end the waiver the leave created, in the
        same commit -- as the DELETE route's deactivate_leave already does."""
        waiver = SimpleNamespace(
            id="waiver-1", user_id="u1", active=True, updated_at=None
        )
        leave = self._existing_leave(exempt=False, waiver_id="w-1")
        service, db = self._service(leave, waiver)

        await service.update_leave("org", "leave-1", active=False)

        assert leave.active is False
        assert waiver.active is False
        db.commit.assert_awaited_once()

    async def test_patching_active_again_restores_linked_waiver(self):
        waiver = SimpleNamespace(
            id="waiver-1", user_id="u1", active=False, updated_at=None
        )
        leave = self._existing_leave(exempt=False, waiver_id="w-1")
        leave.active = False
        service, _ = self._service(leave, waiver)

        await service.update_leave("org", "leave-1", active=True)

        assert leave.active is True
        assert waiver.active is True

    async def test_an_unchanged_active_flag_leaves_the_waiver_alone(self):
        leave = self._existing_leave(exempt=False, waiver_id="w-1")
        service, db = self._service(leave)

        # Not the reason: the waiver carries that, so changing it does look the
        # waiver up.
        await service.update_leave("org", "leave-1", active=True)

        # Only get_leave ran: no waiver lookup at all.
        assert db.execute.await_count == 1

    async def test_unknown_leave_returns_none(self):
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=None))
        )
        service = MemberLeaveService(db)
        assert await service.update_leave("org", "nope", reason="x") is None


class TestDeactivateLeave:
    async def test_deactivates_leave_and_linked_waiver(self):
        waiver = SimpleNamespace(
            id="waiver-1", user_id="u1", active=True, updated_at=None
        )
        leave = SimpleNamespace(
            active=True, linked_training_waiver_id="w-1", updated_at=None
        )
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[
                MagicMock(scalar_one_or_none=MagicMock(return_value=leave)),
                MagicMock(scalar_one_or_none=MagicMock(return_value=waiver)),
            ]
        )
        db.commit = AsyncMock()
        service = MemberLeaveService(db)

        assert await service.deactivate_leave("org", "leave-1") is True
        assert leave.active is False
        assert waiver.active is False

    async def test_unknown_leave_returns_false(self):
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=None))
        )
        assert await MemberLeaveService(db).deactivate_leave("org", "x") is False


class TestBatchedLeaveLookup:
    async def test_empty_user_list_short_circuits(self):
        db = MagicMock()
        db.execute = AsyncMock()
        result = await MemberLeaveService(db).get_active_leaves_for_users(
            "org", [], date(2026, 1, 1), date(2026, 12, 31)
        )
        assert result == {}
        db.execute.assert_not_awaited()
