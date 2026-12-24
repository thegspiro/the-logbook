"""A webhook delivery The Logbook failed to process is processed when resent.

The delivery is marked as seen before the work starts, so two copies arriving
together act once. When the work then failed, the mark stayed: the provider's
retry was answered "duplicate" with a 200, the provider stopped, and the signed
document or finished meeting never reached the applicant's record.
"""

import hashlib
import hmac
import json
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException

from app.api.public import integrations_webhook, salesforce_webhook
from app.core.cache import cache_manager

pytestmark = pytest.mark.unit

SECRET = "shared-webhook-secret"


class FakeRedis:
    def __init__(self):
        self.keys = {}

    async def set(self, key, value, nx=False, ex=None):
        if nx and key in self.keys:
            return None
        self.keys[key] = value
        return True

    async def delete(self, key):
        self.keys.pop(key, None)


@pytest.fixture(autouse=True)
def redis(monkeypatch):
    fake = FakeRedis()
    monkeypatch.setattr(cache_manager, "redis_client", fake)
    monkeypatch.setattr(type(cache_manager), "is_connected", True, raising=False)
    monkeypatch.setattr(cache_manager, "is_connected", True, raising=False)
    for module in (integrations_webhook, salesforce_webhook):
        monkeypatch.setattr(module, "log_audit_event", AsyncMock())
        monkeypatch.setattr(module, "get_client_ip", lambda _request: "192.0.2.1")
    monkeypatch.setattr(integrations_webhook, "_rate_limit_webhook", AsyncMock())
    return fake


def _db():
    integration = SimpleNamespace(
        id="int-1",
        organization_id="org-1",
        config={"sync_direction": "pull"},
        get_secret=lambda key: SECRET if key == "webhook_secret" else None,
    )
    result = MagicMock()
    result.scalar_one_or_none.return_value = integration
    db = MagicMock()
    db.execute = AsyncMock(return_value=result)
    db.commit = AsyncMock()
    return db


def _request(payload):
    body = json.dumps(payload).encode()
    ts = str(int(time.time()))

    def sign(data):
        return hmac.new(SECRET.encode(), data, hashlib.sha256).hexdigest()

    return SimpleNamespace(
        body=AsyncMock(return_value=body),
        json=AsyncMock(return_value=payload),
        headers={
            "X-Documenso-Secret": SECRET,
            "X-Cal-Signature-256": sign(body),
            "X-Salesforce-Timestamp": ts,
            "X-Salesforce-Signature": f"sha256={sign(ts.encode() + b'.' + body)}",
        },
    )


SIGNED = {
    "event": "DOCUMENT_COMPLETED",
    "payload": {
        "id": 7,
        "templateId": 3,
        "title": "Waiver",
        "recipients": [{"email": "jo@x.org"}],
    },
}
MEETING = {
    "triggerEvent": "MEETING_ENDED",
    "payload": {
        "uid": "b1",
        "type": "interview",
        "attendees": [{"email": "jo@x.org"}],
    },
}


@pytest.mark.parametrize(
    ("endpoint", "payload"),
    [
        (integrations_webhook.documenso_inbound_webhook, SIGNED),
        (integrations_webhook.calcom_inbound_webhook, MEETING),
    ],
    ids=["documenso", "calcom"],
)
async def test_an_applicant_advances_on_the_retry(monkeypatch, endpoint, payload):
    advance = AsyncMock(
        side_effect=[RuntimeError("database gone"), {"prospect_id": "p1"}]
    )
    monkeypatch.setattr(
        integrations_webhook.MembershipPipelineService,
        "complete_current_step_for_integration_event",
        advance,
    )

    with pytest.raises(RuntimeError):
        await endpoint("int-1", _request(payload), db=_db())
    retried = await endpoint("int-1", _request(payload), db=_db())
    third = await endpoint("int-1", _request(payload), db=_db())

    assert retried["advanced"] is True
    # A delivery that did work is still refused the next time.
    assert third["advanced"] is False
    assert advance.await_count == 2


async def test_a_salesforce_change_is_applied_on_the_retry(monkeypatch):
    apply = AsyncMock(
        side_effect=[
            RuntimeError("database gone"),
            {"updated": 1, "unchanged": 0, "unmatched": 0, "failed": 0},
        ]
    )
    monkeypatch.setattr(
        salesforce_webhook.SalesforceSyncService, "sync_inbound_contacts", apply
    )
    payload = {"sobject": "Contact", "action": "updated", "records": [{"Id": "1"}]}
    request = _request(payload)

    with pytest.raises(RuntimeError):
        await salesforce_webhook.salesforce_inbound_webhook(
            "int-1", request, db=_db(), _rl=None
        )
    retried = await salesforce_webhook.salesforce_inbound_webhook(
        "int-1", request, db=_db(), _rl=None
    )

    assert retried["updated"] == 1
    assert retried["detail"] == "1 member updated, 0 unmatched."


@pytest.mark.parametrize(
    "payload",
    [
        [{"Id": "1"}],
        "Contact",
        {"sobject": "Contact", "records": "abc"},
        {"sobject": "Contact", "records": ["abc"]},
        {"sobject": ["Contact"], "records": [{"Id": "1"}]},
        {"sobject": "Contact", "records": [{"Id": "1", "Email": 5}], "action": {}},
    ],
)
async def test_a_malformed_salesforce_body_is_refused_not_an_error(redis, payload):
    with pytest.raises(HTTPException) as refused:
        await salesforce_webhook.salesforce_inbound_webhook(
            "int-1", _request(payload), db=_db(), _rl=None
        )

    assert refused.value.status_code in (400, 422)
    assert redis.keys == {}


async def test_a_body_that_is_not_an_object_is_not_remembered(redis):
    with pytest.raises(HTTPException):
        await integrations_webhook.documenso_inbound_webhook(
            "int-1", _request([1]), db=_db()
        )

    assert redis.keys == {}
