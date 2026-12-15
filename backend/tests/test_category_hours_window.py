"""The category-hours breakdown opens its two-year window on Feb 29.

``today.replace(year=today.year - 2)`` raised ValueError on a leap day, so the
breakdown answered 500 for every member on Feb 29.
"""

from datetime import date
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.api.v1.endpoints import training

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    ("today", "window_start"),
    [(date(2028, 2, 29), date(2026, 2, 28)), (date(2026, 12, 15), date(2024, 12, 15))],
)
async def test_the_window_opens_two_years_back(monkeypatch, today, window_start):
    monkeypatch.setattr(training, "_require_self_or_training_officer", AsyncMock())
    monkeypatch.setattr(training, "resolve_org_today", AsyncMock(return_value=today))
    member = MagicMock(scalar_one_or_none=MagicMock(return_value=SimpleNamespace()))
    no_records = MagicMock()
    no_records.scalars.return_value.all.return_value = []
    db = MagicMock()
    db.execute = AsyncMock(side_effect=[member, no_records, no_records])

    result = await training.get_category_hour_breakdown(
        uuid4(), db, SimpleNamespace(id="u1", organization_id="org-1")
    )

    assert result["window_start"] == window_start.isoformat()
    assert result["categories"] == []
