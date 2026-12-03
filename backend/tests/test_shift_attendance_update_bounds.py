"""
App review B19 pass 7: an attendance edit stores a duration a shift can have.

``PATCH /scheduling/attendance/{id}`` bounded ``duration_minutes`` only by the
32-bit range, so ``-600`` was stored and then subtracted from every hours total
it fed. It is now 0 to 48 hours, the ceiling close-out's manual hours use.
"""

import pytest
from pydantic import ValidationError

from app.schemas.scheduling import ShiftAttendanceUpdate

pytestmark = pytest.mark.unit


@pytest.mark.parametrize("minutes", [-600, -1, 48 * 60 + 1])
def test_a_duration_no_shift_can_have_is_refused(minutes):
    with pytest.raises(ValidationError):
        ShiftAttendanceUpdate(duration_minutes=minutes)


@pytest.mark.parametrize("minutes", [0, 720, 48 * 60])
def test_a_real_duration_is_accepted(minutes):
    assert ShiftAttendanceUpdate(duration_minutes=minutes).duration_minutes == minutes


def test_clearing_the_duration_is_still_allowed():
    assert ShiftAttendanceUpdate(duration_minutes=None).duration_minutes is None
