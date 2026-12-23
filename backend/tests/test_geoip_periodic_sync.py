"""Every worker re-reads the blocked countries on a schedule.

A country blocked on one worker reached the others only as a Redis message. A
worker that missed it, because Redis was restarting or was never configured,
went on admitting that country until it restarted, while the Blocked Countries
screen listed it as blocked.
"""

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from app.core import geoip_sync

pytestmark = pytest.mark.unit


async def test_the_rules_are_re_read_without_a_message():
    listener = geoip_sync.GeoIPInvalidationListener()
    waits = AsyncMock(side_effect=[None, asyncio.CancelledError()])

    with (
        patch.object(listener, "_wait_for_message", waits),
        patch.object(listener, "_refresh", AsyncMock()) as refresh,
        patch.object(geoip_sync, "GEOIP_REFRESH_SECONDS", 0.0),
    ):
        with pytest.raises(asyncio.CancelledError):
            await listener._listen()

    refresh.assert_awaited_once()


async def test_an_exception_message_does_not_put_off_the_re_read():
    listener = geoip_sync.GeoIPInvalidationListener()
    message = {"data": geoip_sync.IP_EXCEPTION_INVALIDATION}
    waits = AsyncMock(side_effect=[message, asyncio.CancelledError()])

    with (
        patch.object(listener, "_wait_for_message", waits),
        patch.object(listener, "_refresh", AsyncMock()) as refresh,
        patch.object(geoip_sync, "GEOIP_REFRESH_SECONDS", 0.0),
    ):
        with pytest.raises(asyncio.CancelledError):
            await listener._listen()

    refresh.assert_awaited_once()


async def test_the_listener_runs_without_redis():
    listener = geoip_sync.GeoIPInvalidationListener()

    with patch.object(geoip_sync, "cache_manager", SimpleNamespace(is_connected=False)):
        await listener.start()
        assert listener._task is not None
        await listener.stop()
