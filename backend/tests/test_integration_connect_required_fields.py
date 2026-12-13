"""Connecting an integration needs its required settings, from the request
or from what was stored before.

Workflow review W73: ``_validate_config`` checks only a non-empty body, so
``POST /integrations/{id}/connect`` with no config left Slack "connected"
and enabled with no webhook URL. A reconnect after a disconnect still sends
nothing, since disconnecting keeps the settings, and must keep working.
"""

from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from starlette.requests import Request

from app.api.v1.endpoints.integrations import (
    _CREDENTIALS_REQUIRED_TO_CONNECT,
    _field_label,
    connect_integration,
)
from app.models.integration import Integration
from app.schemas.integration import (
    INTEGRATION_CONFIG_SCHEMAS,
    IntegrationConnectRequest,
)

pytestmark = [pytest.mark.integration]


def _request():
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/v1/integrations/x/connect",
            "headers": [],
            "client": ("203.0.113.7", 40000),
            "query_string": b"",
        }
    )


async def _slack(db, org_id, *, webhook_secret=None):
    row = Integration(
        organization_id=org_id,
        integration_type="slack",
        name="Slack",
        category="Messaging",
        status="available",
        config={},
        enabled=False,
    )
    if webhook_secret:
        row.set_secret("webhook_url", webhook_secret)
    db.add(row)
    await db.flush()
    return row


async def test_connecting_without_the_webhook_is_refused(
    db_session, setup_org_and_admin
):
    org_id, admin_id = setup_org_and_admin
    row = await _slack(db_session, org_id)

    with pytest.raises(HTTPException) as refused:
        await connect_integration(
            row.id,
            request=_request(),
            body=IntegrationConnectRequest(config={}),
            db=db_session,
            current_user=SimpleNamespace(organization_id=org_id, id=admin_id),
        )

    assert refused.value.status_code == 400
    assert refused.value.detail == "Slack needs: Webhook URL"
    assert row.status == "available"


async def test_reconnecting_with_the_stored_webhook_still_works(
    db_session, setup_org_and_admin
):
    org_id, admin_id = setup_org_and_admin
    row = await _slack(
        db_session, org_id, webhook_secret="https://hooks.slack.com/services/T/B/X"
    )

    connected = await connect_integration(
        row.id,
        request=_request(),
        body=IntegrationConnectRequest(config={}),
        db=db_session,
        current_user=SimpleNamespace(organization_id=org_id, id=admin_id),
    )

    assert connected["status"] == "connected"


# INT2-3, owner decision 2026-10-27: these four showed connected and enabled
# with no credential until test-connection failed. Their schemas default each
# credential to "", so the schema's own required fields do not catch them.
_CREDENTIALS = {
    "paypal": ("PayPal", {}, ("client_id", "client_secret")),
    "documenso": ("Documenso", {}, ("api_token",)),
    "calcom": ("Cal.com", {}, ("api_key",)),
    "salesforce": (
        "Salesforce",
        {"instance_url": "https://fd.my.salesforce.com"},
        ("client_id", "client_secret"),
    ),
}

# The refusal names each field the way the connect form labels it, so an
# officer can find the box. The settings key means nothing on that screen.
_REFUSALS = {
    "paypal": "PayPal needs: Client ID, Client Secret",
    "documenso": "Documenso needs: API Token",
    "calcom": "Cal.com needs: API Key",
    "salesforce": "Salesforce needs: Connected App Client ID, Client Secret",
}


async def _integration(db, org_id, integration_type, *, secrets=None):
    name = _CREDENTIALS[integration_type][0]
    row = Integration(
        organization_id=org_id,
        integration_type=integration_type,
        name=name,
        category="Finance",
        status="available",
        config={},
        enabled=False,
    )
    for key, value in (secrets or {}).items():
        row.set_secret(key, value)
    db.add(row)
    await db.flush()
    return row


@pytest.mark.parametrize("integration_type", sorted(_CREDENTIALS))
@pytest.mark.parametrize("blank", [False, True], ids=["omitted", "blank"])
async def test_connecting_without_the_credential_is_refused(
    db_session, setup_org_and_admin, integration_type, blank
):
    org_id, admin_id = setup_org_and_admin
    _, base, credentials = _CREDENTIALS[integration_type]
    row = await _integration(db_session, org_id, integration_type)
    config = {**base, **({name: "" for name in credentials} if blank else {})}

    with pytest.raises(HTTPException) as refused:
        await connect_integration(
            row.id,
            request=_request(),
            body=IntegrationConnectRequest(config=config),
            db=db_session,
            current_user=SimpleNamespace(organization_id=org_id, id=admin_id),
        )

    assert refused.value.status_code == 400
    assert refused.value.detail == _REFUSALS[integration_type]
    assert (row.status, row.enabled) == ("available", False)


async def test_a_stored_credential_lets_it_reconnect(db_session, setup_org_and_admin):
    org_id, admin_id = setup_org_and_admin
    row = await _integration(
        db_session, org_id, "calcom", secrets={"api_key": "cal_live_abc"}
    )

    connected = await connect_integration(
        row.id,
        request=_request(),
        body=IntegrationConnectRequest(config={}),
        db=db_session,
        current_user=SimpleNamespace(organization_id=org_id, id=admin_id),
    )

    assert connected["status"] == "connected"


def test_every_field_a_refusal_can_name_has_a_label():
    """A setting added to a schema as required, or to the connect list, must
    get a label too, or the refusal falls back to the raw settings key."""
    named = {
        (integration_type, name)
        for integration_type, schema in INTEGRATION_CONFIG_SCHEMAS.items()
        for name, field in schema.model_fields.items()
        if field.is_required()
    } | {
        (integration_type, name)
        for integration_type, names in _CREDENTIALS_REQUIRED_TO_CONNECT.items()
        for name in names
    }
    unlabelled = sorted(
        (integration_type, name)
        for integration_type, name in named
        if _field_label(integration_type, name) == name
    )
    assert unlabelled == []
