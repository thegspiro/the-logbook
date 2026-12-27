"""The refusal a Chief or President reads when nobody can decide their request.

When the policy names the requester themselves as the alternate, the
alternate cannot decide their own request (``_officer_route``), and the
refusal must not claim that no alternate is named.
"""

from unittest.mock import AsyncMock

import pytest

from app.schemas.attendance_waiver import AttendanceWaiverPolicy
from app.services.attendance_waiver_service import (
    AttendanceWaiverService,
    _DeciderPool,
)

pytestmark = pytest.mark.unit

CHIEF = "chief-1"
OTHER = "member-2"


async def _refusal(alternate, self_excusing=frozenset()):
    service = AttendanceWaiverService(AsyncMock())
    pool = _DeciderPool(
        configured=set(),
        fallback=set(),
        chiefs={CHIEF},
        presidents=set(),
        alternate=alternate,
        self_excusing=set(self_excusing),
    )
    service._pool = AsyncMock(return_value=pool)
    return await service._no_decider_refusal("org-1", CHIEF, AttendanceWaiverPolicy())


async def test_no_alternate_named():
    refusal = await _refusal(None)
    assert refusal == (
        "No one can decide this request: your department has no President "
        "and no alternate is named in the waiver settings. Ask an officer "
        "to name one."
    )


async def test_the_requester_is_the_named_alternate():
    refusal = await _refusal(CHIEF)
    assert refusal == (
        "No one can decide this request: your department has no President, "
        "and the alternate named in the waiver settings is you, who cannot "
        "decide your own request. Ask an officer to name someone else."
    )


async def test_another_alternate_decides():
    assert await _refusal(OTHER) is None


async def test_an_office_that_decides_its_own_is_never_refused():
    """Owner decision 2026-12-26: the Chief on a training session, the
    President on a business meeting."""
    assert await _refusal(None, self_excusing={CHIEF}) is None
    assert await _refusal(CHIEF, self_excusing={CHIEF}) is None
