"""A limit counted per account wherever it is used from.

``check_rate_limit(account=...)`` counts per account *at an address*, which is
right for sign-in from a shared station address. For an action a signed-in
member takes that sends something (the monthly training email preview), a
member on several networks at once — station Wi-Fi, a phone, a VPN — got the
full allowance on each. ``across_addresses=True`` counts the account once,
whatever address it comes from. Callers that do not ask keep the per-address
bucket.
"""

from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.core import security_middleware
from app.core.security_middleware import RateLimiter, check_rate_limit

pytestmark = pytest.mark.unit


def _from(ip: str):
    return SimpleNamespace(ip=ip)


@pytest.fixture
def _in_memory(monkeypatch):
    from app.core.cache import cache_manager

    monkeypatch.setattr(security_middleware, "rate_limiter", RateLimiter())
    monkeypatch.setattr(cache_manager, "_connected", False)
    monkeypatch.setattr(security_middleware, "get_client_ip", lambda r: r.ip)


@pytest.fixture
def redis_keys(monkeypatch):
    """Redis connected, recording the key each check counts against."""
    from app.core import security
    from app.core.cache import cache_manager

    counts: dict[str, int] = {}

    async def fake_is_rate_limited(key, limit, window_seconds, **_kwargs):
        counts[key] = counts.get(key, 0) + 1
        return counts[key] > limit

    monkeypatch.setattr(cache_manager, "_connected", True)
    monkeypatch.setattr(cache_manager, "redis_client", object())
    monkeypatch.setattr(security, "is_rate_limited", fake_is_rate_limited)
    monkeypatch.setattr(security_middleware, "get_client_ip", lambda r: r.ip)
    return counts


async def _spend(ip: str, *, account="m1", across=True):
    await check_rate_limit(
        _from(ip),
        max_requests=2,
        window_seconds=3600,
        lockout_seconds=0,
        scope="test_scope",
        account=account,
        across_addresses=across,
    )


@pytest.mark.usefixtures("_in_memory")
class TestInMemory:
    async def test_a_second_address_does_not_bring_a_fresh_allowance(self):
        await _spend("10.0.0.1")
        await _spend("10.0.0.2")
        with pytest.raises(HTTPException) as refused:
            await _spend("10.0.0.3")
        assert refused.value.status_code == 429

    async def test_another_member_is_counted_separately(self):
        await _spend("10.0.0.1")
        await _spend("10.0.0.2")
        await _spend("10.0.0.1", account="m2")

    async def test_without_it_each_address_is_still_its_own_bucket(self):
        for ip in ("10.0.0.1", "10.0.0.1", "10.0.0.2", "10.0.0.2"):
            await _spend(ip, across=False)


class TestRedis:
    async def test_one_key_for_the_account_whatever_the_address(self, redis_keys):
        await _spend("10.0.0.1")
        await _spend("2001:db8::1")
        with pytest.raises(HTTPException):
            await _spend("10.0.0.3")
        assert list(redis_keys) == ["auth:test_scope:*#m1"]

    async def test_no_address_reaches_the_key(self, redis_keys):
        await _spend("10.0.0.1")
        assert not any("10.0.0.1" in key for key in redis_keys)


@pytest.mark.usefixtures("_in_memory")
async def test_it_needs_an_account():
    with pytest.raises(ValueError, match="needs an account"):
        await _spend("10.0.0.1", account=None)
