"""The public event-request status page is rate limited per address.

Its feedback and cancel routes already were; the page itself, which looks a
request up by the status token in the link, was not (pass 7's open list,
EV2-43). The token is long, so this is defence in depth against scripted
lookups rather than a fix for a guessable credential. The page has its own
counter, so reading it does not spend the allowance the cancel and feedback
routes share.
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


def _client(ip: str):
    from fastapi import FastAPI
    from httpx import ASGITransport, AsyncClient

    from app.api.v1.endpoints.event_requests import router
    from app.core.database import get_db

    app = FastAPI()
    app.include_router(router)
    db = MagicMock()
    # Every lookup finds nothing: an unknown token answers 404.
    missing = MagicMock()
    missing.scalar_one_or_none.return_value = None
    db.execute = AsyncMock(return_value=missing)
    app.dependency_overrides[get_db] = lambda: db
    return (
        AsyncClient(
            transport=ASGITransport(
                app=app, raise_app_exceptions=False, client=(ip, 40000)
            ),
            base_url="http://test",
        ),
        db,
    )


async def test_scripted_status_lookups_are_refused_from_one_address(limiter):
    client, db = _client("203.0.113.71")
    async with client:
        answers = [
            (await client.get(f"/event-requests/status/guess-{n}")).status_code
            for n in range(100)
        ]

    assert answers[0] == 404
    assert 429 in answers
    refused_from = answers.index(429)
    # Refused before the database is read.
    assert db.execute.await_count == refused_from
    assert set(answers[refused_from:]) == {429}


async def test_another_address_is_not_held_up(limiter):
    busy, _ = _client("203.0.113.72")
    async with busy:
        for n in range(100):
            await busy.get(f"/event-requests/status/guess-{n}")

    other, _ = _client("203.0.113.73")
    async with other:
        response = await other.get("/event-requests/status/mine")

    assert response.status_code == 404
