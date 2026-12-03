"""Microsoft 365 settings can be saved without re-typing the client ID.

The client ID is stored encrypted (INT2-16), so the settings form can never
show it and sends it blank. The schema required it, so every settings save on
a connected directory was refused with 422. It is now optional on a save,
where an omitted key keeps the stored one, and still required to connect.
"""

import pytest
from pydantic import ValidationError

from app.api.v1.endpoints.integrations import _missing_required_fields
from app.models.integration import Integration
from app.schemas.integration import Microsoft365Config

pytestmark = [pytest.mark.unit]

TENANT = "11111111-2222-3333-4444-555555555555"
CLIENT = "66666666-7777-8888-9999-000000000000"


def _settings(**extra):
    return {"tenant_id": TENANT, "domain": "dept.example.org", **extra}


def test_a_save_without_the_client_id_validates():
    config = Microsoft365Config(**_settings())

    assert "client_id" not in config.model_dump(exclude_unset=True)


def test_a_client_id_that_is_given_is_still_checked():
    with pytest.raises(ValidationError):
        Microsoft365Config(**_settings(client_id="not-a-guid"))
    assert Microsoft365Config(**_settings(client_id=CLIENT)).client_id == CLIENT


def _directory() -> Integration:
    return Integration(
        organization_id="org-1",
        integration_type="microsoft-365",
        name="Microsoft 365",
        config=_settings(),
    )


def test_connecting_still_needs_a_client_id():
    assert "client_id" in _missing_required_fields(_directory(), _settings())


def test_a_stored_client_id_satisfies_the_connect_check():
    directory = _directory()
    directory.set_secret("client_id", CLIENT)

    assert "client_id" not in _missing_required_fields(directory, _settings())
