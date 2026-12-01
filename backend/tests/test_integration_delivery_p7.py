"""App review B12 pass 7: chat delivery status, the webhook log, and the
calendar connection test's refreshed tokens.

- Teams Workflows triggers answer 202 and Discord answers 200 under
  ``?wait=true``; only 200 and only 204 counted, so a delivered message was
  reported failed and counted against the integration's health.
- A failed generic webhook logged its full URL four times per event, and
  these URLs often carry a token in the path (pitfall #33).
- The calendar connection test refreshes an expired access token and then
  threw the service away, so the new token (and a rotated refresh token)
  was never stored.
"""

from io import StringIO
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from loguru import logger

from app.services import integration_services
from app.services.integration_services import (
    discord_service,
    teams_service,
    webhook_service,
)
from app.services.integration_services.calendar_common import CalendarTokens

pytestmark = [pytest.mark.unit]


def _client(status_code: int, text: str = ""):
    client = AsyncMock()
    client.post = AsyncMock(
        return_value=SimpleNamespace(status_code=status_code, text=text)
    )
    cm = AsyncMock()
    cm.__aenter__ = AsyncMock(return_value=client)
    cm.__aexit__ = AsyncMock(return_value=False)
    return cm


@pytest.fixture
def _safe_urls():
    with (
        patch.object(teams_service, "assert_outbound_url_safe"),
        patch.object(discord_service, "assert_outbound_url_safe"),
        patch.object(webhook_service, "assert_outbound_url_safe"),
    ):
        yield


@pytest.mark.usefixtures("_safe_urls")
async def test_a_workflows_202_is_a_delivered_teams_message():
    with patch.object(
        teams_service, "create_integration_client", return_value=_client(202)
    ):
        assert await teams_service.send_teams_notification(
            "https://example.com/teams", "Title", "Body"
        )


@pytest.mark.usefixtures("_safe_urls")
async def test_a_discord_200_under_wait_true_is_delivered():
    with patch.object(
        discord_service, "create_integration_client", return_value=_client(200)
    ):
        assert await discord_service.send_discord_notification(
            "https://example.com/discord?wait=true", "Body"
        )


@pytest.mark.usefixtures("_safe_urls")
async def test_a_refused_chat_message_is_still_a_failure():
    with patch.object(
        teams_service, "create_integration_client", return_value=_client(400)
    ):
        assert not await teams_service.send_teams_notification(
            "https://example.com/teams", "Title", "Body"
        )


@pytest.mark.usefixtures("_safe_urls")
async def test_a_failed_webhook_logs_the_host_not_the_tokened_path():
    secret = "hooks/AbCdEf123SECRET"
    url = f"https://hooks.example.com/{secret}"
    output = StringIO()
    sink_id = logger.add(output, format="{message}")
    try:
        with (
            patch.object(
                webhook_service, "create_integration_client", return_value=_client(500)
            ),
            patch.object(webhook_service, "MAX_RETRIES", 1),
        ):
            assert not await webhook_service.send_webhook(url, "event.created", {})
    finally:
        logger.remove(sink_id)

    assert "hooks.example.com" in output.getvalue()
    assert secret not in output.getvalue()


async def test_the_calendar_connection_test_keeps_tokens_it_refreshed():
    refreshed = CalendarTokens(
        access_token="new-access",
        refresh_token="rotated-refresh",
        expires_at=None,
        rotated=True,
    )
    service = SimpleNamespace(
        tokens=refreshed, test_connection=AsyncMock(return_value="Connected")
    )
    integration = SimpleNamespace(
        integration_type="google-calendar",
        config={},
        set_secret=lambda *a: secrets.append(a),
        get_secret=lambda _key: None,
        clear_secret=lambda _key: None,
    )
    secrets: list[tuple] = []

    with patch(
        "app.services.calendar_sync_service.default_service_factory",
        return_value=service,
    ):
        assert (
            await integration_services.test_integration_connection(integration)
            == "Connected"
        )

    assert ("access_token", "new-access") in secrets
    assert ("refresh_token", "rotated-refresh") in secrets
