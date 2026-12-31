"""
Unit tests for Google and Microsoft OAuth (DB-light).

Covers the security-critical, network-independent logic:
- is_configured() gating
- build_authorization_url() params (Google `hd` hint; Microsoft tenant scoping)
- resolve_user() account-mapping policy (link-existing-only, domain allowlist,
  active check, subject/provider conflict guard)

The token exchange and ID-token signature verification call out to the provider
and are intentionally not unit-tested here.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from urllib.parse import parse_qs, urlparse

import pytest

from app.core.config import settings
from app.services import oauth_service
from app.services.oauth_service import GoogleOAuthService, MicrosoftOAuthService


@pytest.fixture(autouse=True)
def _google_settings(monkeypatch):
    monkeypatch.setattr(settings, "GOOGLE_OAUTH_ENABLED", True)
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "cid.apps.googleusercontent.com")
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_SECRET", "secret")
    monkeypatch.setattr(
        settings,
        "GOOGLE_REDIRECT_URI",
        "https://app.example.org/api/v1/auth/oauth/google/callback",
    )
    monkeypatch.setattr(settings, "GOOGLE_ALLOWED_DOMAINS", "")


def _db_returning(user, provider="google"):
    """Build a mock AsyncSession whose scalar_one_or_none yields *user*.

    Two execute() calls happen in resolve_user: the org lookup and the user
    lookup. The org uses *provider*; we only assert on the user resolution.
    """
    org_result = MagicMock()
    org_result.scalar_one_or_none.return_value = SimpleNamespace(
        id="org-1", settings={"auth": {"provider": provider}}
    )
    user_result = MagicMock()
    user_result.scalar_one_or_none.return_value = user
    db = MagicMock()
    db.execute = AsyncMock(side_effect=[org_result, user_result])
    db.commit = AsyncMock()
    return db


@pytest.fixture(autouse=True)
def _no_second_factor(monkeypatch):
    """These members have none, so a link is stored at once."""
    monkeypatch.setattr(
        oauth_service, "has_second_factor", AsyncMock(return_value=False)
    )


def _user(**kw):
    defaults = dict(
        id="u1",
        username="alice",
        email="alice@dept.org",
        is_active=True,
        oauth_subject=None,
        oauth_provider=None,
        organization_id="org-1",
    )
    defaults.update(kw)
    return SimpleNamespace(**defaults)


# --- is_configured -------------------------------------------------------


def test_is_configured_true_when_complete():
    assert GoogleOAuthService.is_configured() is True


def test_is_configured_false_when_disabled(monkeypatch):
    monkeypatch.setattr(settings, "GOOGLE_OAUTH_ENABLED", False)
    assert GoogleOAuthService.is_configured() is False


def test_is_configured_false_without_redirect(monkeypatch):
    monkeypatch.setattr(settings, "GOOGLE_REDIRECT_URI", None)
    assert GoogleOAuthService.is_configured() is False


# --- build_authorization_url --------------------------------------------


def test_authorization_url_params():
    q = parse_qs(urlparse(GoogleOAuthService.build_authorization_url("xyz")).query)
    assert q["state"] == ["xyz"]
    assert q["scope"] == ["openid email profile"]
    assert q["response_type"] == ["code"]
    assert "hd" not in q  # no domain restriction configured


def test_authorization_url_single_domain_hint(monkeypatch):
    monkeypatch.setattr(settings, "GOOGLE_ALLOWED_DOMAINS", "dept.org")
    q = parse_qs(urlparse(GoogleOAuthService.build_authorization_url("s")).query)
    assert q["hd"] == ["dept.org"]


def test_authorization_url_no_hint_when_multiple_domains(monkeypatch):
    monkeypatch.setattr(settings, "GOOGLE_ALLOWED_DOMAINS", "a.org,b.org")
    q = parse_qs(urlparse(GoogleOAuthService.build_authorization_url("s")).query)
    assert "hd" not in q


# --- resolve_user --------------------------------------------------------


async def test_resolve_user_links_existing_active_user():
    user = _user()
    svc = GoogleOAuthService(_db_returning(user))
    resolved, reason = await svc.resolve_user(
        {"email": "alice@dept.org", "email_verified": True, "sub": "g-123"}
    )
    assert resolved is user
    assert reason is None
    # Subject bound on first login.
    assert user.oauth_subject == "g-123"
    assert user.oauth_provider == "google"


async def test_resolve_user_rejects_unverified_email():
    svc = GoogleOAuthService(_db_returning(_user()))
    resolved, reason = await svc.resolve_user(
        {"email": "alice@dept.org", "email_verified": False}
    )
    assert resolved is None
    assert reason == "unverified_email"


async def test_resolve_user_enforces_domain_allowlist(monkeypatch):
    monkeypatch.setattr(settings, "GOOGLE_ALLOWED_DOMAINS", "dept.org")
    svc = GoogleOAuthService(_db_returning(_user(email="x@gmail.com")))
    resolved, reason = await svc.resolve_user(
        {"email": "x@gmail.com", "email_verified": True, "sub": "s"}
    )
    assert resolved is None
    assert reason == "domain_not_allowed"


async def test_resolve_user_no_active_organization():
    # A deactivated (or absent) organization must fail closed: no org filter
    # should ever be dropped, and the user lookup must not run at all.
    org_result = MagicMock()
    org_result.scalar_one_or_none.return_value = None
    db = MagicMock()
    db.execute = AsyncMock(return_value=org_result)

    svc = GoogleOAuthService(db)
    resolved, reason = await svc.resolve_user(
        {"email": "alice@dept.org", "email_verified": True, "sub": "g-123"}
    )
    assert resolved is None
    assert reason == "no_account"
    assert db.execute.await_count == 1

    org_query = str(db.execute.await_args_list[0].args[0])
    assert "organizations.active IS true" in org_query


async def test_resolve_user_no_local_account():
    svc = GoogleOAuthService(_db_returning(None))
    resolved, reason = await svc.resolve_user(
        {"email": "ghost@dept.org", "email_verified": True, "sub": "s"}
    )
    assert resolved is None
    assert reason == "no_account"


async def test_resolve_user_inactive():
    svc = GoogleOAuthService(_db_returning(_user(is_active=False)))
    resolved, reason = await svc.resolve_user(
        {"email": "alice@dept.org", "email_verified": True, "sub": "s"}
    )
    assert resolved is None
    assert reason == "inactive"


@pytest.mark.parametrize(
    ("status", "code"),
    [("suspended", "suspended"), ("dropped_voluntary", "membership_ended")],
)
async def test_resolve_user_says_why_the_account_is_closed(status, code, monkeypatch):
    monkeypatch.setattr(
        "app.services.oauth_service.may_sign_in", AsyncMock(return_value=False)
    )
    svc = GoogleOAuthService(_db_returning(_user(is_active=False, status=status)))
    resolved, reason = await svc.resolve_user(
        {"email": "alice@dept.org", "email_verified": True, "sub": "s"}
    )
    assert resolved is None
    assert reason == code


async def test_resolve_user_subject_conflict():
    svc = GoogleOAuthService(_db_returning(_user(oauth_subject="OLD")))
    resolved, reason = await svc.resolve_user(
        {"email": "alice@dept.org", "email_verified": True, "sub": "NEW"}
    )
    assert resolved is None
    assert reason == "account_conflict"


# =========================================================================
# Microsoft / Azure AD
# =========================================================================

_TENANT = "11111111-2222-3333-4444-555555555555"


@pytest.fixture
def _ms_settings(monkeypatch):
    monkeypatch.setattr(settings, "AZURE_AD_ENABLED", True)
    monkeypatch.setattr(settings, "AZURE_AD_TENANT_ID", _TENANT)
    monkeypatch.setattr(settings, "AZURE_AD_CLIENT_ID", "ms-client-id")
    monkeypatch.setattr(settings, "AZURE_AD_CLIENT_SECRET", "ms-secret")
    monkeypatch.setattr(
        settings,
        "AZURE_AD_REDIRECT_URI",
        "https://app.example.org/api/v1/auth/oauth/microsoft/callback",
    )
    monkeypatch.setattr(settings, "AZURE_AD_ALLOWED_DOMAINS", "")


@pytest.mark.usefixtures("_ms_settings")
def test_ms_is_configured_true_when_complete():
    assert MicrosoftOAuthService.is_configured() is True


@pytest.mark.usefixtures("_ms_settings")
def test_ms_is_configured_false_without_tenant(monkeypatch):
    monkeypatch.setattr(settings, "AZURE_AD_TENANT_ID", None)
    assert MicrosoftOAuthService.is_configured() is False


@pytest.mark.usefixtures("_ms_settings")
def test_ms_authorization_url_is_tenant_scoped():
    url = MicrosoftOAuthService.build_authorization_url("st")
    assert url.startswith(f"https://login.microsoftonline.com/{_TENANT}/")
    q = parse_qs(urlparse(url).query)
    assert q["state"] == ["st"]
    assert q["scope"] == ["openid email profile"]
    assert q["response_mode"] == ["query"]


@pytest.mark.usefixtures("_ms_settings")
async def test_ms_resolve_user_uses_email_claim():
    user = _user()
    svc = MicrosoftOAuthService(_db_returning(user, "microsoft"))
    resolved, reason = await svc.resolve_user(
        {"email": "alice@dept.org", "sub": "ms-1"}
    )
    assert resolved is user
    assert reason is None
    assert user.oauth_provider == "microsoft"
    assert user.oauth_subject == "ms-1"


@pytest.mark.usefixtures("_ms_settings")
async def test_ms_resolve_user_falls_back_to_preferred_username():
    user = _user()
    svc = MicrosoftOAuthService(_db_returning(user, "microsoft"))
    resolved, reason = await svc.resolve_user(
        {"preferred_username": "alice@dept.org", "sub": "ms-1"}
    )
    assert resolved is user
    assert reason is None


@pytest.mark.usefixtures("_ms_settings")
async def test_ms_resolve_user_requires_some_email():
    svc = MicrosoftOAuthService(_db_returning(_user(), "microsoft"))
    resolved, reason = await svc.resolve_user({"sub": "ms-1"})
    assert resolved is None
    assert reason == "no_email"


@pytest.mark.usefixtures("_ms_settings")
async def test_ms_resolve_user_enforces_domain_allowlist(monkeypatch):
    monkeypatch.setattr(settings, "AZURE_AD_ALLOWED_DOMAINS", "dept.org")
    svc = MicrosoftOAuthService(
        _db_returning(_user(email="x@outlook.com"), "microsoft")
    )
    resolved, reason = await svc.resolve_user({"email": "x@outlook.com", "sub": "ms-1"})
    assert resolved is None
    assert reason == "domain_not_allowed"


@pytest.mark.usefixtures("_ms_settings")
async def test_ms_resolve_user_conflicts_with_other_provider():
    # Linked to Google, in a department now on Microsoft: the link moves only
    # to an account that names itself.
    user = _user(oauth_provider="google", oauth_subject="g-sub")
    svc = MicrosoftOAuthService(_db_returning(user, "microsoft"))
    resolved, reason = await svc.resolve_user({"email": "alice@dept.org"})
    assert resolved is None
    assert reason == "account_conflict"


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-v"]))


class TestTokenChecksRunOffTheEventLoop:
    """Verifying an ID token downloads the provider's signing keys with a
    blocking client. On the event loop, a slow answer from Google or Microsoft
    would hold every other request in the process."""

    @pytest.mark.parametrize(
        "service_class", [GoogleOAuthService, MicrosoftOAuthService]
    )
    async def test_verification_runs_in_a_worker_thread(
        self, monkeypatch, service_class
    ):
        import threading

        ran_on: list[int] = []

        def verify(_token):
            ran_on.append(threading.get_ident())
            return {"sub": "s-1"}

        response = MagicMock(status_code=200)
        response.json.return_value = {"id_token": "token"}
        client = MagicMock()
        client.__aenter__ = AsyncMock(return_value=client)
        client.__aexit__ = AsyncMock(return_value=False)
        client.post = AsyncMock(return_value=response)
        monkeypatch.setattr(
            "app.services.oauth_service.httpx.AsyncClient", lambda **_kw: client
        )
        monkeypatch.setattr(service_class, "_verify_id_token", staticmethod(verify))

        claims = await service_class(MagicMock()).exchange_code_for_idinfo("code")

        assert claims == {"sub": "s-1"}
        assert ran_on != [threading.get_ident()]
