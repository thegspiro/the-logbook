"""
Refusing a provider sign-in: the provider must be the one the department uses,
and a refusal is written to the audit trail (AUTH-36, AUTH-37).

Choosing another sign-in method in Settings only removed the button. While the
server still held the old provider's credentials, its address went on signing
members in, without the department's password rules. And a refused provider
sign-in left no audit event, though a refused password does.
"""

import uuid
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import select
from starlette.requests import Request

from app.api.v1.endpoints import auth as auth_ep
from app.models.audit import AuditLog
from app.models.user import Organization, User, UserStatus
from app.services import oauth_service

pytestmark = [pytest.mark.integration]

SERVICES = {
    "google": (oauth_service.GoogleOAuthService, auth_ep.oauth_google_callback),
    "microsoft": (
        oauth_service.MicrosoftOAuthService,
        auth_ep.oauth_microsoft_callback,
    ),
    "authentik": (
        oauth_service.AuthentikOAuthService,
        auth_ep.oauth_authentik_callback,
    ),
}


@pytest.fixture(autouse=True)
def _no_domain_limits(monkeypatch):
    for name in (
        "GOOGLE_ALLOWED_DOMAINS",
        "AZURE_AD_ALLOWED_DOMAINS",
        "AUTHENTIK_ALLOWED_DOMAINS",
    ):
        monkeypatch.setattr(oauth_service.settings, name, "")


async def _seed(db, provider, **member):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Refusal Dept",
        slug=f"refusal-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
        active=True,
        settings={"auth": {"provider": provider}},
    )
    db.add(org)
    await db.flush()
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"refusal-{uuid.uuid4().hex[:8]}",
        first_name="Pat",
        last_name="Member",
        email=f"pat-{uuid.uuid4().hex[:8]}@dept.example",
        **member,
    )
    db.add(user)
    await db.commit()
    return org, user


async def _come_back(db, monkeypatch, provider, email, subject="sub-1") -> str:
    """The provider hands a verified member back; where the browser goes next."""
    service, callback = SERVICES[provider]
    monkeypatch.setattr(service, "is_configured", staticmethod(lambda: True))
    monkeypatch.setattr(
        service,
        "exchange_code_for_idinfo",
        AsyncMock(
            return_value={"email": email, "email_verified": True, "sub": subject}
        ),
    )
    request = Request(
        {
            "type": "http",
            "method": "GET",
            "path": f"/api/v1/auth/oauth/{provider}/callback",
            "query_string": b"",
            "headers": [],
            "client": ("203.0.113.9", 51234),
        }
    )
    response = await callback(
        request=request,
        code="code",
        state="state",
        error=None,
        oauth_state_cookie="state",
        db=db,
    )
    return response.headers["location"]


async def _refusals(db) -> list[AuditLog]:
    await db.rollback()  # what was not committed is not on the record
    rows = await db.execute(
        select(AuditLog)
        .where(AuditLog.event_type == "login_failed")
        .where(AuditLog.ip_address == "203.0.113.9")
    )
    return list(rows.scalars().all())


@pytest.mark.parametrize("provider", list(SERVICES))
async def test_a_provider_the_department_does_not_use_signs_nobody_in(
    db_session, monkeypatch, provider
):
    _, user = await _seed(db_session, "local")

    location = await _come_back(db_session, monkeypatch, provider, user.email)

    assert location.endswith("error=provider_off")
    assert user.oauth_provider is None


async def test_the_provider_it_does_use_still_signs_members_in(db_session, monkeypatch):
    _, user = await _seed(db_session, "google")

    location = await _come_back(db_session, monkeypatch, "google", user.email)

    assert "error=" not in location


async def test_a_switched_off_provider_does_not_say_who_is_a_member(
    db_session, monkeypatch
):
    await _seed(db_session, "local")

    location = await _come_back(db_session, monkeypatch, "google", "x@nowhere.example")

    assert location.endswith("error=provider_off")


@pytest.mark.parametrize("provider", list(SERVICES))
@pytest.mark.parametrize(
    ("status", "code"),
    [
        (UserStatus.ARCHIVED, "membership_ended"),
        (UserStatus.SUSPENDED, "suspended"),
        (UserStatus.DECEASED, "inactive"),
    ],
)
async def test_a_member_refused_by_status_is_named_on_the_record(
    db_session, monkeypatch, provider, status, code
):
    org, user = await _seed(db_session, provider, status=status)
    user_id = str(user.id)
    email = user.email
    before = len(await _refusals(db_session))

    location = await _come_back(db_session, monkeypatch, provider, email)

    assert location.endswith(f"error={code}")
    rows = await _refusals(db_session)
    assert len(rows) == before + 1
    row = max(rows, key=lambda r: r.id)
    assert str(row.user_id) == user_id
    assert row.event_data["reason"] == code
    assert row.event_data["stage"] == provider
    assert email not in str(row.event_data)


async def test_an_address_with_no_member_is_recorded_without_the_address(
    db_session, monkeypatch
):
    await _seed(db_session, "google")
    before = len(await _refusals(db_session))

    await _come_back(db_session, monkeypatch, "google", "stranger@nowhere.example")

    rows = await _refusals(db_session)
    assert len(rows) == before + 1
    row = max(rows, key=lambda r: r.id)
    assert row.user_id is None
    assert row.event_data["reason"] == "no_account"
    assert "stranger" not in str(row.event_data)
