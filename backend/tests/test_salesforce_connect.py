"""Connecting Salesforce, and keeping its refresh token.

The connect flow is started by a POST and finished by a callback that checks
what the calendar sign-ins check: the attempt belongs to one administrator,
works once, and is refused if that administrator may no longer manage
integrations. A Connected App with refresh-token rotation on replaces the
refresh token at every use, so each new one is stored as it arrives.
"""

import json
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.requests import Request

from app.api.v1.endpoints import integrations as integrations_ep
from app.api.v1.endpoints import salesforce_sync as sf_ep
from app.core.config import settings
from app.models.integration import Integration
from app.services.integration_services import salesforce_oauth_service as oauth
from app.services.integration_services import salesforce_service
from app.services.integration_services.calendar_oauth_common import PENDING_SECRET
from app.services.integration_services.salesforce_service import SalesforceService
from app.services.integration_services.salesforce_token_store import (
    SalesforceTokenStore,
)

INSTANCE_URL = "https://acme.my.salesforce.com"


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "GET",
            "scheme": "https",
            "server": ("logbook.test", 443),
            "path": "/",
            "headers": [(b"host", b"logbook.test")],
            "client": ("203.0.113.9", 1234),
            "query_string": b"",
        }
    )


def _client_factory(handler):
    return lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler))


async def _org(db) -> str:
    org_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Salesforce Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"sf-{org_id[:8]}"},
    )
    return org_id


async def _admin(db, org_id: str) -> SimpleNamespace:
    user_id = str(uuid.uuid4())
    position_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) VALUES (:id, :org, :un, "
            "'Ida', 'Admin', :em, 'x', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"sf-{user_id[:8]}",
            "em": f"sf-{user_id[:8]}@test.com",
        },
    )
    await db.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, permissions) "
            "VALUES (:id, :org, 'Integrations Admin', :slug, :perms)"
        ),
        {
            "id": position_id,
            "org": org_id,
            "slug": f"p-{position_id[:8]}",
            "perms": json.dumps(["integrations.manage"]),
        },
    )
    await db.execute(
        text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
        {"u": user_id, "p": position_id},
    )
    return SimpleNamespace(id=user_id, organization_id=org_id)


async def _salesforce(db, org_id: str, **secrets: str) -> Integration:
    row = Integration(
        organization_id=org_id,
        integration_type="salesforce",
        name="Salesforce",
        category="CRM",
        status="available",
        enabled=False,
        config={"instance_url": INSTANCE_URL},
    )
    for key, value in secrets.items():
        row.set_secret(key, value)
    db.add(row)
    await db.flush()
    return row


async def _start(db, admin) -> tuple[dict[str, str], str]:
    resp = await sf_ep.start_salesforce_connect(_request(), db=db, current_user=admin)
    url = json.loads(bytes(resp.body))["authorization_url"]
    cookie = resp.headers["set-cookie"]
    assert "HttpOnly" in cookie
    assert "Path=/api/v1/integrations/salesforce/" in cookie
    query = {k: v[0] for k, v in parse_qs(urlparse(url).query).items()}
    return query, cookie.split(";")[0].split("=", 1)[1]


async def _callback(db, state, nonce, *, code="auth-code", error=None) -> str:
    resp = await sf_ep.salesforce_oauth_callback(
        _request(), code=code, state=state, error=error, sf_nonce=nonce, db=db
    )
    assert resp.status_code == 302
    location: str = resp.headers["location"]
    return location


@pytest.fixture
def salesforce():
    """Salesforce's token endpoint, faked, with a deployment Connected App."""
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(
            200,
            json={
                "access_token": "fresh-access",
                "refresh_token": "fresh-refresh",
                "instance_url": INSTANCE_URL,
            },
        )

    audit = AsyncMock()
    with (
        patch.object(settings, "SALESFORCE_CLIENT_ID", "deploy-id"),
        patch.object(settings, "SALESFORCE_CLIENT_SECRET", "deploy-secret"),
        patch.object(settings, "SALESFORCE_OAUTH_REDIRECT_URI", None),
        patch.object(settings, "FRONTEND_URL", "https://logbook.test"),
        # Salesforce does not publish calendars, so this switch is not its.
        patch.object(settings, "CALENDAR_SYNC_ENABLED", False),
        patch.object(
            oauth,
            "create_integration_client",
            _client_factory(handler),
        ),
        patch.object(sf_ep, "log_audit_event", audit),
    ):
        yield SimpleNamespace(seen=seen, audit=audit)


@pytest.mark.integration
class TestConnect:
    async def test_connects_and_names_the_administrator(self, db_session, salesforce):
        org_id = await _org(db_session)
        admin = await _admin(db_session, org_id)
        row = await _salesforce(db_session, org_id)
        query, nonce = await _start(db_session, admin)
        pending = json.loads(row.get_secret(PENDING_SECRET))
        assert pending["user_id"] == admin.id
        assert query["code_challenge_method"] == "S256"

        location = await _callback(db_session, query["state"], nonce)

        assert location == "https://logbook.test/integrations?salesforce=connected"
        await db_session.refresh(row)
        assert row.status == "connected"
        assert row.enabled is True
        assert row.get_secret("refresh_token") == "fresh-refresh"
        assert row.get_secret("access_token") == "fresh-access"
        assert row.get_secret(PENDING_SECRET) is None
        form = parse_qs(salesforce.seen[0].content.decode())
        assert form["code"] == ["auth-code"]
        assert form["code_verifier"] == [pending["code_verifier"]]
        assert form["redirect_uri"] == [
            "https://logbook.test/api/v1/integrations/salesforce/oauth/callback"
        ]
        assert salesforce.audit.await_args.args[1] == "salesforce.oauth.connected"
        assert salesforce.audit.await_args.kwargs["user_id"] == admin.id
        assert salesforce.audit.await_args.kwargs["organization_id"] == org_id

    async def test_a_state_works_once(self, db_session, salesforce):
        org_id = await _org(db_session)
        admin = await _admin(db_session, org_id)
        await _salesforce(db_session, org_id)
        query, nonce = await _start(db_session, admin)
        await _callback(db_session, query["state"], nonce)

        replay = await _callback(db_session, query["state"], nonce)

        assert replay.endswith("salesforce_error=invalid_state")
        assert len(salesforce.seen) == 1

    async def test_the_nonce_cookie_must_match(self, db_session, salesforce):
        org_id = await _org(db_session)
        admin = await _admin(db_session, org_id)
        row = await _salesforce(db_session, org_id)
        query, _ = await _start(db_session, admin)
        for cookie in (None, "other-browser"):
            location = await _callback(db_session, query["state"], cookie)
            assert location.endswith("salesforce_error=invalid_state")
        assert row.status == "available"
        assert salesforce.seen == []

    async def test_an_administrator_who_lost_access_cannot_finish(
        self, db_session, salesforce
    ):
        org_id = await _org(db_session)
        admin = await _admin(db_session, org_id)
        row = await _salesforce(db_session, org_id)
        query, nonce = await _start(db_session, admin)
        await db_session.execute(
            text("DELETE FROM user_positions WHERE user_id = :u"), {"u": admin.id}
        )

        location = await _callback(db_session, query["state"], nonce)

        assert location.endswith("salesforce_error=not_authorized")
        assert row.get_secret("refresh_token") is None
        assert salesforce.seen == []

    async def test_declining_consent_returns_to_the_screen(
        self, db_session, salesforce
    ):
        org_id = await _org(db_session)
        admin = await _admin(db_session, org_id)
        row = await _salesforce(db_session, org_id)
        query, nonce = await _start(db_session, admin)

        location = await _callback(
            db_session, query["state"], nonce, code=None, error="access_denied"
        )

        assert location.endswith("salesforce_error=access_denied")
        # Declined is spent: the same state cannot be completed afterwards.
        assert row.get_secret(PENDING_SECRET) is None

    async def test_a_department_without_the_card_gets_a_404(
        self, db_session, salesforce
    ):
        org_id = await _org(db_session)
        admin = await _admin(db_session, org_id)
        with pytest.raises(HTTPException) as excinfo:
            await _start(db_session, admin)
        assert excinfo.value.status_code == 404

    @pytest.mark.parametrize(
        "missing", ["SALESFORCE_CLIENT_ID", "SALESFORCE_CLIENT_SECRET"]
    )
    async def test_no_connected_app_is_refused_in_words(
        self, db_session, salesforce, missing
    ):
        org_id = await _org(db_session)
        admin = await _admin(db_session, org_id)
        row = await _salesforce(db_session, org_id)
        with patch.object(settings, missing, None):
            with pytest.raises(HTTPException) as excinfo:
                await _start(db_session, admin)
        assert excinfo.value.status_code == 400
        assert "Connected App" in excinfo.value.detail
        assert row.get_secret(PENDING_SECRET) is None


# ============================================
# Refresh-token rotation
# ============================================


class _RotatingSalesforce:
    """A token endpoint that accepts each refresh token once."""

    def __init__(self, valid: str):
        self.valid = valid
        self.used: list[str] = []
        self.before_answer = None

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        token = parse_qs(request.content.decode())["refresh_token"][0]
        self.used.append(token)
        if self.before_answer is not None:
            await self.before_answer()
        if token != self.valid:
            return httpx.Response(400, json={"error": "invalid_grant"})
        self.valid = f"{token}+"
        return httpx.Response(
            200, json={"access_token": f"access-{token}", "refresh_token": self.valid}
        )


def _use(handler):
    return patch.object(
        salesforce_service,
        "create_integration_client",
        _client_factory(handler),
    )


def _client(row: Integration, store: SalesforceTokenStore, loaded: str = "r1"):
    return SalesforceService(
        {
            "instance_url": INSTANCE_URL,
            "client_id": "id",
            "client_secret": "secret",
            "refresh_token": loaded,
        },
        token_store=store,
    )


@pytest.mark.integration
class TestRefreshTokenRotation:
    @pytest.fixture
    async def connected(self, db_session):
        org_id = await _org(db_session)
        row = await _salesforce(db_session, org_id, refresh_token="r1", client_id="own")
        await db_session.commit()
        connection = await db_session.connection()
        store = SalesforceTokenStore(
            org_id,
            str(row.id),
            session_factory=lambda: AsyncSession(
                bind=connection,
                join_transaction_mode="create_savepoint",
                expire_on_commit=False,
            ),
        )
        return row, store

    async def test_a_rotated_token_is_stored_and_used_next_time(
        self, db_session, connected
    ):
        row, store = connected
        provider = _RotatingSalesforce("r1")
        with _use(provider):
            assert await _client(row, store)._refresh_access_token() == "access-r1"
            await db_session.refresh(row)
            assert row.get_secret("refresh_token") == "r1+"
            # The rest of the connection's secrets are kept.
            assert row.get_secret("client_id") == "own"
            # A client still holding the first token picks up the stored one.
            assert await _client(row, store)._refresh_access_token() == "access-r1+"
        assert provider.used == ["r1", "r1+"]

    async def test_a_token_replaced_during_the_request_is_retried_once(
        self, db_session, connected
    ):
        row, store = connected
        provider = _RotatingSalesforce("other-run")

        async def another_run_rotates():
            provider.before_answer = None
            assert await store.replace("r1", "other-run")

        provider.before_answer = another_run_rotates
        with _use(provider):
            token = await _client(row, store)._refresh_access_token()
        assert token == "access-other-run"
        assert provider.used == ["r1", "other-run"]
        assert await store.current() == "other-run+"

    async def test_a_disconnect_during_the_request_is_not_undone(
        self, db_session, connected
    ):
        row, store = connected
        provider = _RotatingSalesforce("r1")

        async def disconnect():
            row.clear_secret("refresh_token")
            await db_session.commit()

        provider.before_answer = disconnect
        with _use(provider):
            await _client(row, store)._refresh_access_token()
        await db_session.refresh(row)
        assert row.get_secret("refresh_token") is None

    async def test_starting_a_sign_in_keeps_a_token_rotated_meanwhile(
        self, db_session, connected, salesforce
    ):
        row, store = connected
        # This session still holds the row as it was before the rotation.
        assert await store.replace("r1", "r2")
        assert row.get_secret("refresh_token") == "r1"
        admin = await _admin(db_session, row.organization_id)
        await _start(db_session, admin)
        assert await store.current() == "r2"

    async def test_finishing_a_sign_in_keeps_settings_saved_meanwhile(
        self, db_session, connected, salesforce
    ):
        row, store = connected
        admin = await _admin(db_session, row.organization_id)
        query, nonce = await _start(db_session, admin)
        exchange = oauth.exchange_code_for_tokens

        async def saved_during_exchange(*args, **kwargs):
            async with store._session_factory() as other:
                saved = await other.get(Integration, row.id)
                saved.set_secret("webhook_secret", "new-secret")
                await other.commit()
            return await exchange(*args, **kwargs)

        with patch.object(oauth, "exchange_code_for_tokens", saved_during_exchange):
            assert "salesforce=connected" in await _callback(
                db_session, query["state"], nonce
            )
        await db_session.refresh(row)
        assert row.get_secret("webhook_secret") == "new-secret"
        assert row.get_secret("refresh_token") == "fresh-refresh"

    @pytest.mark.parametrize("change", ["client_id", "environment"])
    async def test_a_grant_is_not_stored_beside_another_connected_app(
        self, db_session, connected, salesforce, change
    ):
        row, store = connected
        admin = await _admin(db_session, row.organization_id)
        query, nonce = await _start(db_session, admin)
        await db_session.commit()
        exchange = oauth.exchange_code_for_tokens

        async def app_changed_during_exchange(*args, **kwargs):
            tokens = await exchange(*args, **kwargs)
            async with store._session_factory() as other:
                saved = await other.get(Integration, row.id)
                if change == "client_id":
                    saved.set_secret("client_id", "another-app")
                else:
                    saved.config = {**saved.config, "environment": "sandbox"}
                await other.commit()
            return tokens

        with patch.object(
            oauth, "exchange_code_for_tokens", app_changed_during_exchange
        ):
            location = await _callback(db_session, query["state"], nonce)
        assert "salesforce_error=settings_changed" in location
        assert await store.current() == "r1"

    async def test_saving_settings_keeps_a_token_rotated_meanwhile(
        self, db_session, connected
    ):
        row, store = connected
        assert await store.replace("r1", "r2")
        admin = await _admin(db_session, row.organization_id)
        # Its safety check looks the host up, which a test cannot.
        with patch.object(integrations_ep, "_validate_urls_in_config"):
            await integrations_ep.update_integration(
                str(row.id),
                _request(),
                body=integrations_ep.IntegrationUpdateRequest(
                    config={"instance_url": INSTANCE_URL}
                ),
                db=db_session,
                current_user=admin,
                _stepup=admin,
            )
        assert await store.current() == "r2"

    async def test_a_removed_token_stops_the_run(self, db_session, connected):
        row, store = connected
        row.clear_secret("refresh_token")
        await db_session.commit()
        provider = _RotatingSalesforce("r1")
        with _use(provider), pytest.raises(Exception, match="disconnected"):
            await _client(row, store)._refresh_access_token()
        assert provider.used == []

    async def test_the_store_is_scoped_to_its_department(self, db_session, connected):
        row, store = connected
        other = SalesforceTokenStore(
            await _org(db_session), str(row.id), session_factory=store._session_factory
        )
        assert await other.current() is None
        assert await other.replace("r1", "stolen") is False
        assert await store.current() == "r1"


@pytest.mark.unit
async def test_a_connection_without_rotation_keeps_its_token():
    store = SimpleNamespace(current=AsyncMock(return_value="r1"), replace=AsyncMock())

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"access_token": "a"})

    with _use(handler):
        assert await _client(None, store)._refresh_access_token() == "a"
    store.replace.assert_not_awaited()


@pytest.mark.unit
async def test_a_refused_token_that_is_still_the_stored_one_is_not_retried():
    store = SimpleNamespace(current=AsyncMock(return_value="r1"), replace=AsyncMock())
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(400, json={"error": "invalid_grant"})

    with _use(handler), pytest.raises(Exception, match="verify your Connected App"):
        await _client(None, store)._refresh_access_token()
    assert len(calls) == 1


@pytest.mark.unit
async def test_connection_test_uses_the_servers_connected_app():
    """A department on the deployment's Connected App has no client ID of its
    own; Test connection read only the department's and refused."""
    from app.services.integration_services import test_integration_connection

    row = Integration(
        id="int-1",
        organization_id="org-1",
        integration_type="salesforce",
        config={"instance_url": INSTANCE_URL},
    )
    row.set_secret("refresh_token", "r1")
    built = {}

    class _Fake:
        def __init__(self, creds, *, token_store):
            built.update(creds, store=token_store)

        async def test_connection(self):
            return "ok"

    with (
        patch.object(settings, "SALESFORCE_CLIENT_ID", "deploy-id"),
        patch.object(settings, "SALESFORCE_CLIENT_SECRET", "deploy-secret"),
        patch.object(salesforce_service, "SalesforceService", _Fake),
    ):
        assert await test_integration_connection(row) == "ok"
    assert built["client_id"] == "deploy-id"
    assert isinstance(built["store"], SalesforceTokenStore)
