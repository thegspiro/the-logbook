"""The unauthenticated public event calendar is rate limited per address.

``GET /events/public-calendar`` answers anyone who names a department with a
database query, and was the one public events route with no limit before that
work (app review B17 pass 9, EV2-65). The public website that lists the same
events already allows 240 requests a minute per address; this route serves an
integrator's portal, so it gets the same order of allowance.
"""

from unittest.mock import AsyncMock, MagicMock

import pytest

from app.core import security_middleware
from app.core.security_middleware import RateLimiter

pytestmark = pytest.mark.unit


@pytest.fixture
def limiter(monkeypatch):
    """A fresh in-memory limiter with Redis disconnected."""
    from app.core.cache import cache_manager

    fresh = RateLimiter()
    monkeypatch.setattr(security_middleware, "rate_limiter", fresh)
    monkeypatch.setattr(cache_manager, "_connected", False)
    monkeypatch.setattr(security_middleware.settings, "RATE_LIMIT_ENABLED", True)
    return fresh


def _client(ip: str, monkeypatch):
    from fastapi import FastAPI
    from httpx import ASGITransport, AsyncClient

    from app.api.v1.endpoints import events
    from app.core.database import get_db

    lookup = AsyncMock(return_value=[])
    monkeypatch.setattr(events, "upcoming_public_events", lookup)
    app = FastAPI()
    app.include_router(events.router, prefix="/events")
    app.dependency_overrides[get_db] = lambda: MagicMock()
    client = AsyncClient(
        transport=ASGITransport(app=app, raise_app_exceptions=False, client=(ip, 1)),
        base_url="http://test",
    )
    return client, lookup


async def test_scripted_calendar_reads_are_refused_from_one_address(
    limiter, monkeypatch
):
    client, lookup = _client("203.0.113.81", monkeypatch)
    async with client:
        answers = [
            (
                await client.get("/events/public-calendar?organization_id=org-1")
            ).status_code
            for _ in range(300)
        ]

    assert answers[0] == 200
    assert 429 in answers
    refused_from = answers.index(429)
    assert set(answers[refused_from:]) == {429}
    # Refused before the database is asked.
    assert lookup.await_count == refused_from


async def test_another_address_is_not_held_up(limiter, monkeypatch):
    busy, _ = _client("203.0.113.82", monkeypatch)
    async with busy:
        for _ in range(300):
            await busy.get("/events/public-calendar?organization_id=org-1")

    other, _ = _client("203.0.113.83", monkeypatch)
    async with other:
        response = await other.get("/events/public-calendar?organization_id=org-1")

    assert response.status_code == 200
