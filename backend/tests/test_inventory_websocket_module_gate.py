"""The inventory socket enforces the module switch itself.

The router-level module gate stands aside for WebSocket handshakes (it cannot
resolve a session from one without a ``Request``), so ``inventory_websocket``
checks the flag after it has authenticated the caller. A department that has
switched Inventory off must not keep receiving inventory change events, and
the refusal must use a close code the client treats as final — 4003, which
``useInventoryWebSocket`` does not retry. A caller without inventory.manage is
refused the same way: the stream names which member holds which item.
"""

from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.api.v1.endpoints import inventory

pytestmark = pytest.mark.unit

ORG = "org-a"
MODULE = "app.api.v1.endpoints.inventory"
CAP_REACHED = 4999


@asynccontextmanager
async def _fake_session():
    yield SimpleNamespace()


def _connect(
    enabled_modules,
    permissions=("inventory.manage",),
    *,
    url="/inventory/ws",
    cookies=(("access_token", "t"),),
):
    """Open the socket with auth and origin stubbed; return (close code, manager)."""
    user = SimpleNamespace(
        organization_id=ORG,
        rank=None,
        positions=[SimpleNamespace(permissions=list(permissions))],
        roles=[],
    )
    api = FastAPI()
    api.include_router(inventory.router, prefix="/inventory")
    manager = MagicMock()

    async def decline(websocket, org_id):
        # Stands in for the org's connection cap: the real connect() closes
        # the socket itself when it declines, and the handler then returns.
        await websocket.close(code=CAP_REACHED)
        return False

    manager.connect = AsyncMock(side_effect=decline)
    lookup = AsyncMock(return_value=user)
    with patch(f"{MODULE}.is_websocket_origin_allowed", return_value=True), patch(
        "app.core.database.async_session_factory", new=_fake_session
    ), patch(
        "app.services.auth_service.AuthService.get_user_from_token",
        new=lookup,
    ), patch(
        f"{MODULE}.OrganizationService.get_enabled_modules",
        new=AsyncMock(return_value=SimpleNamespace(enabled_modules=enabled_modules)),
    ), patch(
        f"{MODULE}.ws_manager", new=manager
    ):
        with TestClient(api, cookies=dict(cookies)) as client:
            with client.websocket_connect(url) as sock:
                with pytest.raises(WebSocketDisconnect) as closed:
                    sock.receive_text()
    manager.lookup = lookup
    return closed.value.code, manager


def test_a_disabled_module_closes_the_socket_with_a_final_code():
    code, manager = _connect(["members", "events"])

    assert code == 4003
    manager.connect.assert_not_awaited()


def test_an_enabled_module_registers_the_socket():
    # Reaching the manager at all is what shows the module check passed.
    code, manager = _connect(["members", "inventory"])

    assert code == CAP_REACHED
    manager.connect.assert_awaited_once()


def test_a_member_without_inventory_manage_is_refused():
    # The stream names who is issued which item; reading another member's
    # gear is inventory.manage only (INV-9).
    code, manager = _connect(["members", "inventory"], permissions=["inventory.view"])

    assert code == 4003
    manager.connect.assert_not_awaited()


def test_a_token_in_the_query_string_is_not_accepted():
    # A bearer token in a URL lands in proxy and access logs; only the
    # httpOnly cookie authenticates the socket.
    code, manager = _connect(
        ["members", "inventory"], url="/inventory/ws?token=t", cookies=()
    )

    assert code == 4001
    manager.lookup.assert_not_awaited()
    manager.connect.assert_not_awaited()


def test_an_ordinary_session_in_a_station_browser_is_refused():
    with patch(
        "app.services.station_service.StationService.for_device",
        new=AsyncMock(side_effect=lambda secret: secret == "s" or None),
    ):
        cookies = (("access_token", "t"), ("station_device", "s"))
        code, manager = _connect(["inventory"], cookies=cookies)

    assert code == 4001
    manager.connect.assert_not_awaited()
