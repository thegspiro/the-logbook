"""Two small rules in the security core.

* A request counts once in the shared rate limit window, even when two arrive
  in the same clock tick.
* An address on the department's own network is not an external destination,
  whether it is written as IPv4 or IPv6.
"""

from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.core.security import is_rate_limited
from app.services.security_monitoring import SecurityMonitoringService

pytestmark = pytest.mark.unit


async def test_two_requests_in_one_clock_tick_are_counted_apart():
    pipe = MagicMock()
    pipe.execute = AsyncMock(return_value=[0, 0, 1, True])
    manager = MagicMock(is_connected=True)
    manager.redis_client.pipeline.return_value = pipe

    with (
        patch("app.core.cache.cache_manager", manager),
        patch("time.time", return_value=1_700_000_000.0),
    ):
        await is_rate_limited("probe", 5, 60)
        await is_rate_limited("probe", 5, 60)

    first, second = (call.args[1] for call in pipe.zadd.call_args_list)
    assert set(first) != set(second)
    assert list(first.values()) == list(second.values()) == [1_700_000_000.0]


@pytest.mark.parametrize(
    ("destination", "external"),
    [
        ("10.1.2.3:8443/share", False),
        ("https://192.168.1.5/files", False),
        ("localhost:3000", False),
        ("::1", False),
        ("http://[::1]:3000/x", False),
        ("https://[fd12:3456::7]/files", False),
        ("fe80::1", False),
        ("::ffff:10.0.0.5", False),
        ("8.8.8.8", True),
        ("https://[2606:4700::1111]/x", True),
        ("https://user@files.example.com:443/x", True),
        ("", True),
    ],
)
def test_the_departments_own_network_is_not_external(destination, external):
    service = SecurityMonitoringService()
    assert service._is_external_destination(destination) is external
