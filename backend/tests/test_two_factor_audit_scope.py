"""Two-factor and passkey changes appear in the department's audit log.

These events put the member and department inside ``event_data`` only, so the
row's own ``user_id`` and ``organization_id`` columns stayed NULL. The audit
log lists rows by ``organization_id``, so an administrator looking for who
turned two-factor off found nothing. Each test drives the real endpoint and
reads the result back through the endpoint the audit log screen calls.
"""

import inspect
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pyotp
import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.api.v1.endpoints import auth as auth_ep
from app.api.v1.endpoints.audit_logs import list_audit_logs
from app.api.v1.endpoints.audit_logs import router as audit_logs_router
from app.core.database import get_db
from app.models.audit import AuditLog
from app.models.user import Organization, User
from app.schemas.auth import MFAPolicy, MFAVerify
from app.services import mfa_service, passkey_service
from tests.fake_request import FAKE_IP, FAKE_USER_AGENT, fake_request

pytestmark = pytest.mark.integration


async def _member(db, **overrides) -> User:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Two-Factor Audit Department",
        slug=f"mfa-audit-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db.add(org)
    await db.flush()
    user_id = str(uuid.uuid4())
    user = User(
        id=user_id,
        organization_id=org.id,
        username=f"mfa-{user_id[:8]}",
        email=f"mfa-{user_id[:8]}@example.org",
        first_name="Pat",
        last_name="Key",
        password_hash="hashed",
        status="active",
        **overrides,
    )
    db.add(user)
    await db.flush()
    return user


def _reader(organization_id: str) -> SimpleNamespace:
    """An administrator holding ``audit.view`` and nothing else."""
    return SimpleNamespace(
        id=str(uuid.uuid4()),
        username="auditor",
        organization_id=organization_id,
        positions=[SimpleNamespace(permissions=["audit.view"])],
        rank=None,
    )


async def _listed(db, organization_id: str, event_type: str) -> list[dict]:
    # Sent as a request, so FastAPI fills in every query default.
    app = FastAPI()
    app.include_router(audit_logs_router, prefix="/audit-logs")
    guard = inspect.signature(list_audit_logs).parameters["current_user"].default
    app.dependency_overrides[guard.dependency] = lambda: _reader(organization_id)
    app.dependency_overrides[get_db] = lambda: db
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        response = await client.get("/audit-logs", params={"event_type": event_type})
    assert response.status_code == 200, response.text
    return response.json()["logs"]


async def _assert_listed_once(db, user: User, event_type: str) -> dict:
    rows = await _listed(db, str(user.organization_id), event_type)
    assert [(r["user_id"], r["username"], r["ip_address"]) for r in rows] == [
        (str(user.id), user.username, FAKE_IP)
    ]
    stored = await db.scalar(select(AuditLog).where(AuditLog.id == rows[0]["id"]))
    assert stored.user_agent == FAKE_USER_AGENT
    # Another department's administrator must not gain the row either.
    assert await _listed(db, str(uuid.uuid4()), event_type) == []
    return rows[0]


@pytest.fixture(autouse=True)
def _no_emails_or_step_up():
    with (
        patch.object(auth_ep, "notify_security_event", new=AsyncMock()),
        patch.object(auth_ep, "ensure_stepup", new=AsyncMock()),
    ):
        yield


async def test_turning_two_factor_on_is_listed(db_session):
    secret = mfa_service.generate_secret()
    user = await _member(db_session, mfa_enabled=False, mfa_secret=secret)

    await auth_ep.mfa_verify_setup(
        data=MFAVerify(code=pyotp.TOTP(secret).now()),
        background_tasks=MagicMock(),
        request=fake_request(),
        current_user=user,
        access_token_cookie=None,
        db=db_session,
        idempotency_key=None,
    )

    await _assert_listed_once(db_session, user, "mfa_enabled")


async def test_turning_two_factor_off_is_listed(db_session):
    secret = mfa_service.generate_secret()
    user = await _member(db_session, mfa_enabled=True, mfa_secret=secret)

    await auth_ep.mfa_disable(
        data=MFAVerify(code=pyotp.TOTP(secret).now()),
        request=fake_request(),
        background_tasks=MagicMock(),
        current_user=user,
        db=db_session,
    )

    await _assert_listed_once(db_session, user, "mfa_disabled")


async def test_new_recovery_codes_are_listed(db_session):
    secret = mfa_service.generate_secret()
    user = await _member(db_session, mfa_enabled=True, mfa_secret=secret)

    await auth_ep.mfa_regenerate_recovery_codes(
        data=MFAVerify(code=pyotp.TOTP(secret).now()),
        request=fake_request(),
        background_tasks=MagicMock(),
        current_user=user,
        db=db_session,
        idempotency_key=None,
    )

    await _assert_listed_once(db_session, user, "mfa_recovery_codes_regenerated")


async def test_new_recovery_codes_from_a_passkey_are_listed(db_session):
    user = await _member(db_session)

    with patch.object(passkey_service, "has_passkey", new=AsyncMock(return_value=True)):
        await auth_ep.passkey_regenerate_recovery_codes(
            request=fake_request(),
            background_tasks=MagicMock(),
            current_user=user,
            access_token_cookie=None,
            db=db_session,
        )

    row = await _assert_listed_once(db_session, user, "mfa_recovery_codes_regenerated")
    assert row["event_data"]["method"] == "passkey"


async def test_adding_and_removing_a_passkey_are_listed(db_session):
    from app.core.config import settings
    from app.schemas.auth import PasskeyRegisterRequest
    from tests.test_passkeys import SITE, SoftAuthenticator

    user = await _member(db_session)
    with patch.object(settings, "FRONTEND_URL", SITE):
        rp = passkey_service.relying_party()
        device = SoftAuthenticator(rp.rp_id, rp.origin)
        options = await passkey_service.registration_options(db_session, user, rp)
        added = await auth_ep.passkey_register(
            data=PasskeyRegisterRequest(
                name="Phone", credential=device.create(options)
            ),
            request=fake_request(),
            background_tasks=MagicMock(),
            current_user=user,
            access_token_cookie=None,
            db=db_session,
        )
        await auth_ep.passkey_delete(
            passkey_id=uuid.UUID(added.passkey.id),
            request=fake_request(),
            background_tasks=MagicMock(),
            current_user=user,
            access_token_cookie=None,
            db=db_session,
        )

    for event_type in ("passkey_registered", "passkey_removed"):
        row = await _assert_listed_once(db_session, user, event_type)
        assert row["event_data"]["passkey_id"] == added.passkey.id


async def test_changing_the_two_factor_policy_is_listed(db_session):
    user = await _member(db_session)

    await auth_ep.set_mfa_policy(
        data=MFAPolicy(mfa_required=True),
        request=fake_request(),
        current_user=user,
        db=db_session,
        _stepup=user,
    )

    row = await _assert_listed_once(db_session, user, "mfa_policy_updated")
    assert row["event_data"]["mfa_required"] is True
