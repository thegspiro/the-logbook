"""
Tests for the public Salesforce inbound webhook
(app/api/public/salesforce_webhook.py).

Covers the record-count cap: a validly-signed request still originates from
an external system, and with no per-record limit, one oversized signed
payload can drive an unbounded number of DB round-trips inside the 30/min
rate-limit budget. Also covers the signed timestamp: a captured delivery must
stop verifying once it is older than the tolerance, so it cannot be replayed
after the Redis dedup window expires. DB mocked; no MySQL.
"""

import hashlib
import hmac
import json
import time
from typing import Optional
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException

from app.api.public.salesforce_webhook import (
    MAX_RECORDS_PER_WEBHOOK,
    SIGNATURE_TOLERANCE_SECONDS,
    salesforce_inbound_webhook,
)
from app.utils.webhook_replay import WEBHOOK_DEDUP_TTL_SECONDS

_SECRET = "shhh-webhook-secret"


def _signed_request(payload: dict, signed_at: Optional[int] = None):
    body = json.dumps(payload).encode("utf-8")
    ts = str(int(time.time()) if signed_at is None else signed_at)
    signature = (
        "sha256="
        + hmac.new(
            _SECRET.encode(), f"{ts}.".encode() + body, hashlib.sha256
        ).hexdigest()
    )

    request = MagicMock()
    request.body = AsyncMock(return_value=body)
    request.json = AsyncMock(return_value=payload)
    request.headers = {
        "X-Salesforce-Signature": signature,
        "X-Salesforce-Timestamp": ts,
    }
    return request


def _stub_sync(monkeypatch, db):
    """Stub everything after the dedup check; return the sync service mock."""
    sync_service = MagicMock()
    sync_service.inbound_enabled = True
    sync_service.parse_inbound_contact = MagicMock(side_effect=lambda rec: rec)
    sync_service.sync_inbound_contacts = AsyncMock(
        return_value={"updated": 1, "unchanged": 0, "unmatched": 0, "failed": 0}
    )
    monkeypatch.setattr(
        "app.api.public.salesforce_webhook.SalesforceSyncService",
        MagicMock(return_value=sync_service),
    )
    monkeypatch.setattr(
        "app.api.public.salesforce_webhook.SalesforceService", MagicMock()
    )
    monkeypatch.setattr(
        "app.api.public.salesforce_webhook.build_salesforce_credentials",
        MagicMock(),
    )
    monkeypatch.setattr(
        "app.api.public.salesforce_webhook.log_audit_event", AsyncMock()
    )
    monkeypatch.setattr(
        "app.api.public.salesforce_webhook.is_duplicate_webhook",
        AsyncMock(return_value=False),
    )
    db.commit = AsyncMock()
    return sync_service


_CONTACT_PAYLOAD = {
    "sobject": "Contact",
    "action": "updated",
    "records": [{"Id": "003A", "Phone": "555-0100"}],
}


def _db_with_integration():
    integration = MagicMock()
    integration.id = "int-1"
    integration.organization_id = "org-1"
    integration.get_secret = MagicMock(return_value=_SECRET)

    result = MagicMock()
    result.scalar_one_or_none = MagicMock(return_value=integration)
    db = MagicMock()
    db.execute = AsyncMock(return_value=result)
    return db, integration


class TestRecordCountCap:
    async def test_rejects_payload_over_the_cap(self):
        db, _ = _db_with_integration()
        payload = {
            "sobject": "Contact",
            "action": "updated",
            "records": [{"Id": str(i)} for i in range(MAX_RECORDS_PER_WEBHOOK + 1)],
        }
        request = _signed_request(payload)

        with pytest.raises(HTTPException) as exc:
            await salesforce_inbound_webhook("int-1", request, db=db, _rl=None)

        assert exc.value.status_code == 422
        assert str(MAX_RECORDS_PER_WEBHOOK) in exc.value.detail

    async def test_over_cap_payload_is_not_fingerprinted_as_seen(self, monkeypatch):
        # Regression (Codex review, PR #1806): is_duplicate_webhook marks a
        # delivery "seen" via SET NX the moment it's called. If a rejected
        # (over-cap) request were fingerprinted anyway, an identical retry
        # of that same oversized payload would hit the duplicate branch and
        # get 200 -- which stops the provider from retrying -- even though
        # the batch was never actually processed. The cap must be checked
        # BEFORE the delivery is marked as seen.
        db, _ = _db_with_integration()
        payload = {
            "sobject": "Contact",
            "action": "updated",
            "records": [{"Id": str(i)} for i in range(MAX_RECORDS_PER_WEBHOOK + 1)],
        }
        request = _signed_request(payload)

        dup_check = AsyncMock(return_value=False)
        monkeypatch.setattr(
            "app.api.public.salesforce_webhook.is_duplicate_webhook", dup_check
        )

        with pytest.raises(HTTPException) as exc:
            await salesforce_inbound_webhook("int-1", request, db=db, _rl=None)

        assert exc.value.status_code == 422
        dup_check.assert_not_awaited()

    async def test_at_the_cap_passes_the_check(self, monkeypatch):
        # Exactly at the cap must not be rejected by the cap check itself
        # (it may still fail later for unrelated reasons, which is fine --
        # this test only proves the boundary is inclusive).
        db, _ = _db_with_integration()
        payload = {
            "sobject": "Contact",
            "action": "updated",
            "records": [{"Id": str(i)} for i in range(MAX_RECORDS_PER_WEBHOOK)],
        }
        request = _signed_request(payload)

        monkeypatch.setattr(
            "app.api.public.salesforce_webhook.is_duplicate_webhook",
            AsyncMock(return_value=False),
        )

        sync_service = MagicMock()
        sync_service.inbound_enabled = True
        sync_service.parse_inbound_contact = MagicMock(side_effect=lambda rec: rec)
        sync_service.sync_inbound_contacts = AsyncMock(
            return_value={"updated": 0, "unchanged": 0, "unmatched": 0, "failed": 0}
        )
        monkeypatch.setattr(
            "app.api.public.salesforce_webhook.SalesforceSyncService",
            MagicMock(return_value=sync_service),
        )
        monkeypatch.setattr(
            "app.api.public.salesforce_webhook.SalesforceService", MagicMock()
        )
        monkeypatch.setattr(
            "app.api.public.salesforce_webhook.build_salesforce_credentials",
            MagicMock(),
        )
        monkeypatch.setattr(
            "app.api.public.salesforce_webhook.log_audit_event", AsyncMock()
        )
        db.commit = AsyncMock()

        result = await salesforce_inbound_webhook("int-1", request, db=db, _rl=None)

        assert result["received"] == MAX_RECORDS_PER_WEBHOOK


class TestSignedTimestamp:
    async def test_fresh_signed_delivery_is_applied(self, monkeypatch):
        db, _ = _db_with_integration()
        sync_service = _stub_sync(monkeypatch, db)

        result = await salesforce_inbound_webhook(
            "int-1", _signed_request(_CONTACT_PAYLOAD), db=db, _rl=None
        )

        assert result["updated"] == 1
        sync_service.sync_inbound_contacts.assert_awaited_once()

    async def test_replay_after_dedup_window_is_rejected(self, monkeypatch):
        # The finding: a captured signed delivery replayed 11 minutes later,
        # after the 10-minute dedup key expired (simulated by the dedup check
        # answering "not seen"), must not reach the member update.
        db, _ = _db_with_integration()
        sync_service = _stub_sync(monkeypatch, db)
        captured_at = int(time.time()) - 11 * 60

        with pytest.raises(HTTPException) as exc:
            await salesforce_inbound_webhook(
                "int-1",
                _signed_request(_CONTACT_PAYLOAD, signed_at=captured_at),
                db=db,
                _rl=None,
            )

        assert exc.value.status_code == 401
        sync_service.sync_inbound_contacts.assert_not_awaited()

    async def test_far_future_timestamp_is_rejected(self, monkeypatch):
        db, _ = _db_with_integration()
        sync_service = _stub_sync(monkeypatch, db)
        future = int(time.time()) + SIGNATURE_TOLERANCE_SECONDS + 60

        with pytest.raises(HTTPException) as exc:
            await salesforce_inbound_webhook(
                "int-1",
                _signed_request(_CONTACT_PAYLOAD, signed_at=future),
                db=db,
                _rl=None,
            )

        assert exc.value.status_code == 401
        sync_service.sync_inbound_contacts.assert_not_awaited()

    @pytest.mark.parametrize("bad_ts", ["", "abc", "-5", "1.5", "9" * 400, "9" * 5000])
    async def test_missing_or_malformed_timestamp_is_rejected(
        self, monkeypatch, bad_ts
    ):
        db, _ = _db_with_integration()
        sync_service = _stub_sync(monkeypatch, db)
        request = _signed_request(_CONTACT_PAYLOAD)
        request.headers["X-Salesforce-Timestamp"] = bad_ts

        with pytest.raises(HTTPException) as exc:
            await salesforce_inbound_webhook("int-1", request, db=db, _rl=None)

        assert exc.value.status_code == 401
        sync_service.sync_inbound_contacts.assert_not_awaited()

    async def test_body_only_signature_is_rejected(self, monkeypatch):
        # A signature over the body alone (the old scheme) carries no
        # timestamp, so it would stay valid forever; it must not verify.
        db, _ = _db_with_integration()
        sync_service = _stub_sync(monkeypatch, db)
        request = _signed_request(_CONTACT_PAYLOAD)
        body = json.dumps(_CONTACT_PAYLOAD).encode("utf-8")
        request.headers["X-Salesforce-Signature"] = (
            "sha256=" + hmac.new(_SECRET.encode(), body, hashlib.sha256).hexdigest()
        )

        with pytest.raises(HTTPException) as exc:
            await salesforce_inbound_webhook("int-1", request, db=db, _rl=None)

        assert exc.value.status_code == 401
        sync_service.sync_inbound_contacts.assert_not_awaited()

    async def test_moving_the_timestamp_breaks_the_signature(self, monkeypatch):
        # Re-stamping a captured delivery with a fresh timestamp must fail:
        # the timestamp is inside the HMAC input.
        db, _ = _db_with_integration()
        sync_service = _stub_sync(monkeypatch, db)
        request = _signed_request(
            _CONTACT_PAYLOAD, signed_at=int(time.time()) - 11 * 60
        )
        request.headers["X-Salesforce-Timestamp"] = str(int(time.time()))

        with pytest.raises(HTTPException) as exc:
            await salesforce_inbound_webhook("int-1", request, db=db, _rl=None)

        assert exc.value.status_code == 401
        sync_service.sync_inbound_contacts.assert_not_awaited()

    def test_dedup_ttl_outlasts_the_accepted_timestamp_span(self):
        # A timestamp up to the tolerance in the future stays valid for twice
        # the tolerance after receipt; the dedup key must live at least that
        # long or a replay inside the window slips through.
        assert WEBHOOK_DEDUP_TTL_SECONDS >= 2 * SIGNATURE_TOLERANCE_SECONDS


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-v"]))
