"""Stand in for the clearance lookup where a test scripts its session.

Those tests hand each query a prepared answer in order, so one more read
anywhere shifts every answer after it. What clearance itself does to a seat is
tested against a real database in ``test_not_cleared_shift_paths.py``.
"""

import pytest

from app.services.scheduling_service import SchedulingService
from app.services.staffing_clearance_service import (
    Clearance,
    StaffingClearanceService,
)


@pytest.fixture
def _everyone_cleared(monkeypatch):
    async def on_days(self, organization_id, user, days, *, holds_on=None, lock=False):
        return {day: Clearance(applies=True) for day in days}

    async def for_members(self, organization_id, users, day):
        return {str(user.id): Clearance(applies=True) for user in users}

    async def cleared_today(self, organization_id, users):
        return {}

    monkeypatch.setattr(StaffingClearanceService, "cleared_today", cleared_today)
    monkeypatch.setattr(StaffingClearanceService, "on_days", on_days)
    monkeypatch.setattr(StaffingClearanceService, "for_members", for_members)

    async def no_refusal(self, *args, **kwargs):
        return None

    monkeypatch.setattr(SchedulingService, "_clearance_refusal", no_refusal)
