"""App review B12 pass 8: generic webhook retries and the Salesforce connect.

- A generic webhook is retried up to three times on a timeout or a non-2xx
  answer, but nothing told the receiver the attempts were the same delivery.
  A timed-out attempt the receiver did process is followed by a retry it
  processes again (pitfall #36). Each delivery now carries one id, repeated
  on its retries.
- "Connect with Salesforce" is a top-level navigation to the authorize
  endpoint. When the department had no Salesforce row or no Connected App,
  the endpoint answered a JSON error, which left the administrator on a raw
  JSON page instead of back on the integrations screen.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.responses import RedirectResponse

from app.api.v1.endpoints import salesforce_sync
from app.services.integration_services import webhook_service

pytestmark = [pytest.mark.unit]


def _client(*status_codes: int):
    client = AsyncMock()
    client.post = AsyncMock(
        side_effect=[SimpleNamespace(status_code=s, text="") for s in status_codes]
    )
    cm = AsyncMock()
    cm.__aenter__ = AsyncMock(return_value=client)
    cm.__aexit__ = AsyncMock(return_value=False)
    return cm, client


def _delivery_ids(client) -> list[str]:
    return [
        call.kwargs["headers"]["X-Webhook-Delivery"]
        for call in client.post.call_args_list
    ]


@pytest.fixture
def _no_wait():
    with (
        patch.object(webhook_service, "assert_outbound_url_safe"),
        patch("asyncio.sleep", AsyncMock()),
    ):
        yield


@pytest.mark.usefixtures("_no_wait")
async def test_a_retried_webhook_repeats_one_delivery_id():
    cm, client = _client(500, 502, 200)
    with patch.object(webhook_service, "create_integration_client", return_value=cm):
        assert await webhook_service.send_webhook(
            "https://hooks.example.com/x", "event.created", {"id": "e1"}
        )

    ids = _delivery_ids(client)
    assert len(ids) == 3
    assert len(set(ids)) == 1
    assert str(uuid.UUID(ids[0])) == ids[0]


@pytest.mark.usefixtures("_no_wait")
async def test_two_deliveries_carry_different_ids():
    first, first_client = _client(200)
    second, second_client = _client(200)
    with patch.object(
        webhook_service, "create_integration_client", side_effect=[first, second]
    ):
        await webhook_service.send_webhook("https://h.example.com/x", "a", {})
        await webhook_service.send_webhook("https://h.example.com/x", "a", {})

    assert _delivery_ids(first_client) != _delivery_ids(second_client)


def _request():
    return SimpleNamespace(base_url="https://logbook.example.org/")


def _admin():
    return SimpleNamespace(id="u1", organization_id="org-1")


async def test_authorize_without_a_salesforce_row_returns_to_the_screen():
    with patch.object(
        salesforce_sync,
        "_get_salesforce_integration_any_status",
        AsyncMock(return_value=None),
    ):
        response = await salesforce_sync.salesforce_oauth_authorize(
            _request(), db=MagicMock(), current_user=_admin()
        )

    assert isinstance(response, RedirectResponse)
    assert response.status_code == 302
    assert response.headers["location"].endswith(
        "/integrations?salesforce_error=integration_not_found"
    )


async def test_authorize_without_a_connected_app_returns_to_the_screen():
    with (
        patch.object(
            salesforce_sync,
            "_get_salesforce_integration_any_status",
            AsyncMock(return_value=SimpleNamespace(id="i1")),
        ),
        patch.object(
            salesforce_sync, "get_client_credentials", return_value=(None, None)
        ),
    ):
        response = await salesforce_sync.salesforce_oauth_authorize(
            _request(), db=MagicMock(), current_user=_admin()
        )

    assert isinstance(response, RedirectResponse)
    assert response.status_code == 302
    assert response.headers["location"].endswith(
        "/integrations?salesforce_error=not_configured"
    )


async def test_authorize_when_the_url_cannot_be_built_returns_to_the_screen():
    with (
        patch.object(
            salesforce_sync,
            "_get_salesforce_integration_any_status",
            AsyncMock(return_value=SimpleNamespace(id="i1")),
        ),
        patch.object(
            salesforce_sync, "get_client_credentials", return_value=("cid", "sec")
        ),
        patch.object(
            salesforce_sync,
            "build_authorization_url",
            side_effect=salesforce_sync.SalesforceOAuthError("missing_client_id"),
        ),
    ):
        response = await salesforce_sync.salesforce_oauth_authorize(
            _request(), db=MagicMock(), current_user=_admin()
        )

    assert isinstance(response, RedirectResponse)
    assert response.headers["location"].endswith(
        "/integrations?salesforce_error=not_configured"
    )
