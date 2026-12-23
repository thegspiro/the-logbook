"""The public event-request status page is rate limited per address.

Its feedback and cancel routes already were; the page itself, which looks a
request up by the status token in the link, was not (pass 7's open list,
EV2-43). The token is long, so this is defence in depth against scripted
lookups rather than a fix for a guessable credential. The page has its own
counter, so reading it does not spend the allowance the cancel and feedback
routes share.

A guess must not cost a requester holding a real link their own page. Every
visitor behind a reverse proxy the deployment does not trust shares one
address, and so does everyone behind one NAT; a single per-address counter
spent before the token was checked let one caller lock all of them out.
"""

from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.core import security_middleware
from app.core.security_middleware import RateLimiter
from app.models.event_request import EventRequest, EventRequestStatus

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


VALID_TOKEN = "the-requesters-own-link"


def _found_request():
    when = datetime(2026, 12, 1, tzinfo=timezone.utc)
    return SimpleNamespace(
        organization_id="org-1",
        contact_name="Pat Requester",
        contact_email=None,
        outreach_type="station_tour",
        status=EventRequestStatus.SUBMITTED,
        date_flexibility="flexible",
        preferred_date_start=None,
        preferred_date_end=None,
        preferred_timeframe=None,
        created_at=when,
        updated_at=when,
        event_date=None,
        event_id=None,
        decline_reason=None,
    )


def _client(ip: str, monkeypatch=None):
    from fastapi import FastAPI
    from httpx import ASGITransport, AsyncClient

    from app.api.v1.endpoints import event_requests
    from app.api.v1.endpoints.event_requests import router
    from app.core.database import get_db

    if monkeypatch is not None:
        monkeypatch.setattr(
            event_requests.OutreachFeedbackService,
            "status_flags",
            AsyncMock(return_value=(False, False)),
        )

    app = FastAPI()
    app.include_router(router)
    db = MagicMock()
    valid_hash = EventRequest.hash_status_token(VALID_TOKEN)

    async def execute(statement):
        # Only VALID_TOKEN's hash finds a request; anything else, including
        # the organization lookup, finds nothing.
        result = MagicMock()
        found = valid_hash in statement.compile().params.values()
        result.scalar_one_or_none.return_value = _found_request() if found else None
        return result

    db.execute = AsyncMock(side_effect=execute)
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


async def test_guesses_from_a_shared_proxy_address_do_not_lock_out_a_real_link(
    limiter, monkeypatch
):
    # No TRUSTED_PROXY_IPS: every visitor arrives as the proxy's address,
    # whatever X-Forwarded-For says.
    monkeypatch.setattr(security_middleware.settings, "TRUSTED_PROXY_IPS", "")
    client, _ = _client("10.0.0.2", monkeypatch)
    async with client:
        for n in range(100):
            await client.get(
                f"/event-requests/status/guess-{n}",
                headers={"X-Forwarded-For": "198.51.100.9"},
            )
        response = await client.get(
            f"/event-requests/status/{VALID_TOKEN}",
            headers={"X-Forwarded-For": "198.51.100.10"},
        )

    assert response.status_code == 200
    assert response.json()["contact_name"] == "Pat Requester"


async def test_misses_do_not_spend_the_allowance_a_real_link_uses(limiter, monkeypatch):
    client, _ = _client("203.0.113.74", monkeypatch)
    async with client:
        misses = [
            (await client.get(f"/event-requests/status/guess-{n}")).status_code
            for n in range(40)
        ]
        reloads = [
            (await client.get(f"/event-requests/status/{VALID_TOKEN}")).status_code
            for _ in range(30)
        ]
        another_miss = await client.get("/event-requests/status/guess-again")

    assert 429 in misses
    assert set(reloads) == {200}
    assert another_miss.status_code == 429


async def test_a_real_link_reloaded_without_pause_is_still_limited(
    limiter, monkeypatch
):
    client, _ = _client("203.0.113.75", monkeypatch)
    async with client:
        answers = [
            (await client.get(f"/event-requests/status/{VALID_TOKEN}")).status_code
            for _ in range(31)
        ]

    assert set(answers[:30]) == {200}
    assert answers[30] == 429


async def test_guesses_past_the_address_ceiling_never_reach_the_database(limiter):
    # Every miss after the 30th is refused, but each one was still looked up
    # first; a ceiling per address, checked before the lookup, bounds that.
    client, db = _client("203.0.113.76")
    async with client:
        answers = [
            (await client.get(f"/event-requests/status/guess-{n}")).status_code
            for n in range(400)
        ]

    assert set(answers[300:]) == {429}
    assert db.execute.await_count == 300


async def test_a_guess_leaves_no_per_link_counter_behind(limiter):
    # The per-link counter is keyed on the token's hash. Made before the
    # lookup, it was one new counter for every distinct guess.
    client, _ = _client("203.0.113.77")
    async with client:
        for n in range(50):
            await client.get(f"/event-requests/status/guess-{n}")

    assert not [k for k in limiter._keys if k.startswith("event_request_status:")]
