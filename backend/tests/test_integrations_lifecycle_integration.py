"""Connect and disconnect keep an integration's status honest.

Two ways the status could be made to say something untrue, both driven over
HTTP against the real schema because the status code and the stored row are what
is under test:

* ``disconnect`` writes ``status="available"``. On a ``coming_soon`` row that
  turned an unreleased integration into one ``connect`` accepts, bypassing the
  gate ``connect`` applies.
* A chat or webhook integration connected with a blank destination was stored as
  connected and enabled although every send fails with "No webhook URL
  configured". A blank secret means "keep the stored one" on an update, so the
  schemas accept it; on a first connect there is nothing stored to keep.

Each refusal is paired with the accepted control, so a guard that refused every
request would not pass this file.
"""

import uuid

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import integrations as endpoints
from app.core.database import get_db
from app.models.audit import AuditLog
from app.models.integration import CalendarSyncMapping, Integration
from app.models.user import User
from app.schemas.integration import SECRET_CONFIG_KEYS

pytestmark = [pytest.mark.integration]

_DESTINATIONS = [
    ("slack", "webhook_url", "https://hooks.slack.com/services/T0/B0/x"),
    ("discord", "webhook_url", "https://discord.com/api/webhooks/1/x"),
    ("microsoft-teams", "webhook_url", "https://example.webhook.office.com/x"),
    ("generic-webhook", "url", "https://example.org/hook"),
]


@pytest.fixture
async def user(db_session: AsyncSession) -> User:
    org_id = str(uuid.uuid4())
    user_id = str(uuid.uuid4())
    position_id = str(uuid.uuid4())
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Integration Bench', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"integration-bench-{org_id[:8]}"},
    )
    await db_session.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :org, :un, 'Bench', 'Admin', :em, 'hashed', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"bench-{user_id[:8]}",
            "em": f"bench-{user_id[:8]}@test.example",
        },
    )
    await db_session.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, permissions) "
            "VALUES (:id, :org, 'IT Manager', 'it_manager', "
            "'[\"integrations.manage\"]')"
        ),
        {"id": position_id, "org": org_id},
    )
    await db_session.execute(
        text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
        {"u": user_id, "p": position_id},
    )
    await endpoints.ensure_catalog(db_session, org_id)
    member = await db_session.get(User, user_id)
    assert member is not None
    await db_session.refresh(member, ["positions"])
    return member


@pytest.fixture(autouse=True)
def _skip_dns(monkeypatch: pytest.MonkeyPatch) -> None:
    # The SSRF check resolves the host; the sandbox has no resolver and these
    # tests are about status handling, not about which hosts are public.
    monkeypatch.setattr(endpoints, "validate_integration_url", lambda url: url)


def _client(db_session: AsyncSession, member: User) -> AsyncClient:
    app = FastAPI()
    app.include_router(endpoints.router, prefix="/integrations")
    app.dependency_overrides[get_current_user] = lambda: member
    app.dependency_overrides[get_db] = lambda: db_session
    return AsyncClient(
        transport=ASGITransport(app=app, raise_app_exceptions=False),
        base_url="http://test",
    )


async def _row(db_session: AsyncSession, member: User, itype: str) -> Integration:
    row = (
        await db_session.execute(
            select(Integration).where(
                Integration.organization_id == member.organization_id,
                Integration.integration_type == itype,
            )
        )
    ).scalar_one()
    return row


class TestComingSoonStaysComingSoon:
    async def test_disconnect_refuses_and_leaves_the_status(
        self, db_session: AsyncSession, user: User
    ) -> None:
        zapier = await _row(db_session, user, "zapier")
        assert zapier.status == "coming_soon"
        async with _client(db_session, user) as client:
            response = await client.post(f"/integrations/{zapier.id}/disconnect")
        assert response.status_code == 400
        await db_session.refresh(zapier)
        assert zapier.status == "coming_soon"

    async def test_connect_is_still_refused_after_a_disconnect_attempt(
        self, db_session: AsyncSession, user: User
    ) -> None:
        zapier = await _row(db_session, user, "zapier")
        async with _client(db_session, user) as client:
            await client.post(f"/integrations/{zapier.id}/disconnect")
            response = await client.post(
                f"/integrations/{zapier.id}/connect", json={"config": {}}
            )
        assert response.status_code == 400
        await db_session.refresh(zapier)
        assert zapier.status == "coming_soon"
        assert zapier.enabled is False

    async def test_a_released_integration_still_disconnects(
        self, db_session: AsyncSession, user: User
    ) -> None:
        ical = await _row(db_session, user, "ical")
        async with _client(db_session, user) as client:
            connected = await client.post(
                f"/integrations/{ical.id}/connect", json={"config": {}}
            )
            response = await client.post(f"/integrations/{ical.id}/disconnect")
        assert connected.status_code == 200
        assert response.status_code == 200
        await db_session.refresh(ical)
        assert ical.status == "available"
        assert ical.enabled is False


class TestConnectNeedsADestination:
    @pytest.mark.parametrize(("itype", "key", "url"), _DESTINATIONS)
    @pytest.mark.parametrize("blank", ["", "   "])
    async def test_a_blank_destination_is_refused_on_first_connect(
        self,
        db_session: AsyncSession,
        user: User,
        itype: str,
        key: str,
        url: str,
        blank: str,
    ) -> None:
        row = await _row(db_session, user, itype)
        async with _client(db_session, user) as client:
            response = await client.post(
                f"/integrations/{row.id}/connect", json={"config": {key: blank}}
            )
        assert response.status_code == 422
        await db_session.refresh(row)
        assert row.status == "available"
        assert row.enabled is False

    @pytest.mark.parametrize(("itype", "key", "url"), _DESTINATIONS)
    async def test_a_destination_connects(
        self, db_session: AsyncSession, user: User, itype: str, key: str, url: str
    ) -> None:
        row = await _row(db_session, user, itype)
        async with _client(db_session, user) as client:
            response = await client.post(
                f"/integrations/{row.id}/connect", json={"config": {key: url}}
            )
        assert response.status_code == 200
        await db_session.refresh(row)
        assert row.status == "connected"
        assert row.enabled is True

    @pytest.mark.parametrize(("itype", "key", "url"), _DESTINATIONS)
    async def test_a_reconnect_keeps_the_stored_destination(
        self, db_session: AsyncSession, user: User, itype: str, key: str, url: str
    ) -> None:
        row = await _row(db_session, user, itype)
        async with _client(db_session, user) as client:
            first = await client.post(
                f"/integrations/{row.id}/connect", json={"config": {key: url}}
            )
            gone = await client.post(f"/integrations/{row.id}/disconnect")
            # A secret is kept by sending it blank; the generic webhook's URL is
            # public config, where a blank is the value, so it is left out.
            keep = {key: ""} if key in SECRET_CONFIG_KEYS else {}
            again = await client.post(
                f"/integrations/{row.id}/connect", json={"config": keep}
            )
        assert (first.status_code, gone.status_code, again.status_code) == (
            200,
            200,
            200,
        )
        await db_session.refresh(row)
        assert row.status == "connected"
        stored = row.get_secret(key) or (row.config or {}).get(key)
        assert stored == url

    async def test_a_blank_on_a_connected_integration_still_means_keep(
        self, db_session: AsyncSession, user: User
    ) -> None:
        row = await _row(db_session, user, "slack")
        url = "https://hooks.slack.com/services/T0/B0/x"
        async with _client(db_session, user) as client:
            await client.post(
                f"/integrations/{row.id}/connect", json={"config": {"webhook_url": url}}
            )
            response = await client.patch(
                f"/integrations/{row.id}",
                json={"config": {"webhook_url": ""}},
            )
        assert response.status_code == 200
        await db_session.refresh(row)
        assert row.get_secret("webhook_url") == url

    async def test_an_integration_without_a_destination_still_connects(
        self, db_session: AsyncSession, user: User
    ) -> None:
        row = await _row(db_session, user, "ical")
        async with _client(db_session, user) as client:
            response = await client.post(
                f"/integrations/{row.id}/connect", json={"config": {}}
            )
        assert response.status_code == 200

    async def test_the_generic_webhook_url_is_encrypted_and_never_returned(
        self, db_session: AsyncSession, user: User
    ) -> None:
        """INT2-43: a blank address on save keeps the saved one."""
        row = await _row(db_session, user, "generic-webhook")
        async with _client(db_session, user) as client:
            connected = await client.post(
                f"/integrations/{row.id}/connect",
                json={"config": {"url": "https://example.org/hook"}},
            )
            blank = await client.patch(
                f"/integrations/{row.id}", json={"config": {"url": ""}}
            )
            other = await client.patch(
                f"/integrations/{row.id}",
                json={"config": {"event_types": ["shift.created"]}},
            )
            listed = await client.get("/integrations")
        for response in (connected, blank, other, listed):
            assert response.status_code == 200
            assert "example.org/hook" not in response.text
        await db_session.refresh(row)
        assert "url" not in (row.config or {})
        assert (row.config or {})["event_types"] == ["shift.created"]
        assert row.get_secret("url") == "https://example.org/hook"

    async def test_an_address_the_migration_could_not_move_is_masked(
        self, db_session: AsyncSession, user: User
    ) -> None:
        row = await _row(db_session, user, "generic-webhook")
        row.config = {"url": "https://example.org/hook"}
        await db_session.commit()
        async with _client(db_session, user) as client:
            listed = await client.get("/integrations")
        assert listed.status_code == 200
        assert "example.org/hook" not in listed.text

    async def test_an_address_the_migration_could_not_move_can_be_kept_or_replaced(
        self, db_session: AsyncSession, user: User
    ) -> None:
        row = await _row(db_session, user, "generic-webhook")
        row.config = {"url": "https://example.org/hook"}
        row.encrypted_config = "unreadable"
        row.status = "connected"
        row.enabled = True
        await db_session.commit()
        async with _client(db_session, user) as client:
            events = await client.patch(
                f"/integrations/{row.id}",
                json={"config": {"url": "", "event_types": ["shift.created"]}},
            )
            assert events.status_code == 200, events.text
            await db_session.refresh(row)
            assert row.config == {
                "url": "https://example.org/hook",
                "event_types": ["shift.created"],
            }
            assert row.encrypted_config == "unreadable"

            replaced = await client.patch(
                f"/integrations/{row.id}",
                json={"config": {"url": "https://example.org/new"}},
            )
        assert replaced.status_code == 200, replaced.text
        await db_session.refresh(row)
        assert row.config == {"event_types": ["shift.created"]}
        assert row.get_secret("url") == "https://example.org/new"


class TestLifecycleAuditRowsCarryTheCaller:
    """The connect, update and disconnect rows say where the change came from.

    The audit trail's IP and browser columns were empty on these three rows
    (W75), so a reviewer could not tell an administrator's change from one made
    elsewhere with the same account.
    """

    async def test_each_row_records_the_ip_and_user_agent(
        self, db_session: AsyncSession, user: User
    ) -> None:
        ical = await _row(db_session, user, "ical")
        headers = {"user-agent": "W75-bench/1.0"}
        async with _client(db_session, user) as client:
            connected = await client.post(
                f"/integrations/{ical.id}/connect",
                json={"config": {}},
                headers=headers,
            )
            updated = await client.patch(
                f"/integrations/{ical.id}", json={"config": {}}, headers=headers
            )
            disconnected = await client.post(
                f"/integrations/{ical.id}/disconnect", headers=headers
            )
        assert connected.status_code == 200
        assert updated.status_code == 200
        assert disconnected.status_code == 200

        rows = (
            (
                await db_session.execute(
                    select(AuditLog).where(
                        AuditLog.organization_id == user.organization_id,
                        AuditLog.event_type.in_(
                            [
                                "integration.connected",
                                "integration.updated",
                                "integration.disconnected",
                            ]
                        ),
                    )
                )
            )
            .scalars()
            .all()
        )
        by_type = {row.event_type: row for row in rows}
        assert set(by_type) == {
            "integration.connected",
            "integration.updated",
            "integration.disconnected",
        }
        for event_type, row in by_type.items():
            # httpx's ASGI transport presents the peer as 127.0.0.1.
            assert row.ip_address == "127.0.0.1", event_type
            assert row.user_agent == "W75-bench/1.0", event_type


class TestTheCardAndTheStoredSettings:
    async def test_the_card_counts_the_removals_still_pending(
        self, db_session: AsyncSession, user: User
    ) -> None:
        """INT2-41: a cancelled event's copy that could not be removed yet."""
        row = await _row(db_session, user, "google-calendar")
        other = await _row(db_session, user, "outlook")
        for status, content_hash, external_id in (
            ("pending", None, "evt-1"),
            ("failed", None, "evt-2"),
            ("synced", None, "evt-3"),
            ("pending", "h", "evt-4"),
            ("pending", None, None),
        ):
            db_session.add(
                CalendarSyncMapping(
                    organization_id=user.organization_id,
                    integration_id=row.id,
                    event_id=str(uuid.uuid4()),
                    external_event_id=external_id,
                    external_calendar_id="cal",
                    content_hash=content_hash,
                    status=status,
                )
            )
        await db_session.commit()

        async with _client(db_session, user) as client:
            listed = (await client.get("/integrations")).json()
            single = (await client.get(f"/integrations/{row.id}")).json()

        counts = {i["id"]: i["removals_pending"] for i in listed}
        assert counts[row.id] == 2
        assert counts[other.id] == 0
        assert single["removals_pending"] == 2

    @pytest.mark.parametrize(
        ("integration_type", "stored", "change", "kept"),
        [
            (
                "slack",
                {"channel": "#ops", "event_types": ["event"]},
                {"webhook_url": "https://hooks.slack.com/services/T0/B0/y"},
                {},
            ),
            (
                "generic-webhook",
                {"event_types": ["training.recorded", "event.created"]},
                {"url": "https://example.org/other"},
                {"event_types": ["event.created"]},
            ),
        ],
    )
    async def test_settings_saved_before_a_field_was_retired_can_still_be_changed(
        self,
        db_session: AsyncSession,
        user: User,
        integration_type,
        stored,
        change,
        kept,
    ) -> None:
        row = await _row(db_session, user, integration_type)
        first = {
            "slack": {"webhook_url": "https://hooks.slack.com/services/T0/B0/x"},
            "generic-webhook": {"url": "https://example.org/hook"},
        }[integration_type]
        async with _client(db_session, user) as client:
            await client.post(f"/integrations/{row.id}/connect", json={"config": first})
            await db_session.refresh(row)
            row.config = {**(row.config or {}), **stored}
            await db_session.commit()

            response = await client.patch(
                f"/integrations/{row.id}", json={"config": change}
            )

        assert response.status_code == 200, response.text
        for key, value in kept.items():
            assert response.json()["config"][key] == value
