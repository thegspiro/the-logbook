"""The Authentication settings page chooses a provider; the server holds its
credentials.

The page used to have Client ID and Client Secret boxes that no sign-in read.
It now reports whether the server's environment is set up for each provider,
and saves the provider alone, which must not erase what those boxes stored.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.api.v1.endpoints import organizations as endpoint
from app.core.config import settings
from app.models.user import Organization
from app.schemas.organization import AuthSettings
from app.services.organization_service import OrganizationService

pytestmark = pytest.mark.unit

GOOGLE = {
    "GOOGLE_OAUTH_ENABLED": True,
    "GOOGLE_CLIENT_ID": "id",
    "GOOGLE_CLIENT_SECRET": "secret",
    "GOOGLE_REDIRECT_URI": "https://logbook.example.org/cb",
}


@pytest.fixture
def _only_google(monkeypatch):
    for name, value in GOOGLE.items():
        monkeypatch.setattr(settings, name, value)
    monkeypatch.setattr(settings, "AZURE_AD_ENABLED", False)
    monkeypatch.setattr(settings, "AUTHENTIK_ENABLED", False)


@pytest.mark.usefixtures("_only_google")
class TestServerStatus:
    async def test_reports_each_provider_without_its_credentials(self):
        status = await endpoint.get_auth_server_status(current_user=MagicMock())
        assert status.model_dump() == {
            "google": True,
            "microsoft": False,
            "authentik": False,
        }

    @pytest.mark.parametrize("missing", list(GOOGLE))
    async def test_one_missing_setting_is_not_set_up(self, monkeypatch, missing):
        monkeypatch.setattr(settings, missing, None)
        status = await endpoint.get_auth_server_status(current_user=MagicMock())
        assert status.google is False


class TestSavingTheProvider:
    async def _save(self, stored, payload):
        org = Organization(id="org-1", name="Dept", settings={"auth": stored})
        db = MagicMock(commit=AsyncMock(), refresh=AsyncMock(), flush=AsyncMock())
        db.execute = AsyncMock(return_value=MagicMock())
        user = SimpleNamespace(id="u-1", username="chief", organization_id="org-1")
        with (
            patch.object(
                OrganizationService, "get_organization", AsyncMock(return_value=org)
            ),
            patch.object(endpoint, "log_audit_event", AsyncMock()) as audit,
        ):
            response = await endpoint.update_auth_settings(
                auth_settings=payload, db=db, current_user=user, _stepup=user
            )
        return org.settings["auth"], response, audit

    async def test_saving_the_provider_alone_keeps_stored_credentials(self):
        stored = {
            "provider": "google",
            "google_client_id": "dept-client",
            "google_client_secret": "enc:abc",
        }
        saved, response, audit = await self._save(
            stored, AuthSettings(provider="local")
        )
        assert saved["provider"] == "local"
        assert saved["google_client_id"] == "dept-client"
        assert saved["google_client_secret"] == "enc:abc"
        assert response.provider == "local"
        assert response.google_client_secret != "enc:abc"
        assert audit.await_args.kwargs["event_data"]["auth_provider"] == "local"
