"""
Salesforce Inbound Webhook Endpoint

Public (unauthenticated) endpoint that Salesforce can POST to via
Outbound Messages or Platform Events.  Requests are verified using
HMAC-SHA256 signatures with the per-integration webhook secret.

Security:
- Rate limited per IP (30 requests/minute, 60-second sliding window; no
  additional lockout is applied beyond the window — see _rate_limit_webhook)
- HMAC-SHA256 signature over ``"{X-Salesforce-Timestamp}." + body``; a
  timestamp more than ``SIGNATURE_TOLERANCE_SECONDS`` from now is refused, so
  a captured delivery cannot be replayed once the dedup window has passed
- Payload size capped by `RequestSizeLimitMiddleware` (ASGI, applies
  regardless of whether nginx is in front of this deployment) and, when
  nginx is present, by its own `client_max_body_size` as well — not a
  FastAPI/Uvicorn default, which imposes no such limit on its own
- Integration ID validated against the database
- All inbound payloads are audit-logged
"""

import hashlib
import hmac
import time
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, status
from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.security_middleware import get_client_ip, public_rate_limit
from app.models.integration import Integration
from app.services.integration_services.salesforce_service import SalesforceService
from app.services.integration_services.salesforce_sync_service import (
    SalesforceSyncService,
    build_salesforce_credentials,
)
from app.services.integration_services.salesforce_token_store import (
    SalesforceTokenStore,
)
from app.utils.constant_time import text_equals
from app.utils.webhook_replay import forget_webhook_on_failure, is_duplicate_webhook

router = APIRouter(
    prefix="/public/v1/webhooks/salesforce",
    tags=["public-salesforce-webhook"],
)

# A validly-signed request still comes from an external system; cap the
# batch so a single request (rate-limited at 30/min, not per-record) can't
# drive an unbounded number of DB round-trips per record.
MAX_RECORDS_PER_WEBHOOK = 500

# The signature alone proves authenticity, not freshness. Binding a timestamp
# into it bounds how long a captured delivery stays valid. The dedup TTL
# (WEBHOOK_DEDUP_TTL_SECONDS) must outlast the whole accepted span -- a
# timestamp up to the tolerance in the future stays valid for twice the
# tolerance after receipt -- so a replay inside the window is still caught
# while Redis is up; test_salesforce_webhook.py holds that invariant.
SIGNATURE_TOLERANCE_SECONDS = 5 * 60


async def _rate_limit_webhook(request: Request) -> None:
    """Rate limit inbound webhooks: 30/minute per IP, 60-second sliding
    window. No `lockout_seconds` is passed, so a request that hits the
    limit resumes as soon as its own timestamp ages out of the window —
    there is no additional lockout beyond it. (`public_rate_limit`'s
    `lockout_seconds` only ever reaches its in-memory fallback path in the
    first place; the Redis-backed sliding-window check it prefers has no
    lockout concept at all, so a real distributed lockout isn't a one-line
    kwarg addition here — see docs/security-review/INT-27-integrations.md.)
    """
    client_ip = get_client_ip(request)
    is_limited, reason = await public_rate_limit(
        f"sf_webhook:{client_ip}", max_requests=30, window_seconds=60
    )
    if is_limited:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=reason or "Rate limit exceeded",
        )


def _verify_signature(
    body: bytes,
    secret: str,
    provided_signature: str,
    timestamp: str,
    now: Optional[float] = None,
) -> bool:
    """Verify the HMAC-SHA256 signature from Salesforce.

    The sender signs ``"{timestamp}." + body`` with the webhook secret, where
    *timestamp* is Unix seconds sent in ``X-Salesforce-Timestamp``. False for
    a missing or non-integer timestamp, one outside the tolerance, or a
    mismatch.
    """
    # The length cap keeps int()/float arithmetic from raising (500) on a
    # header of hundreds of digits; 12 digits reaches year 33658.
    if (
        not timestamp
        or len(timestamp) > 12
        or not timestamp.isascii()
        or not timestamp.isdigit()
    ):
        return False
    current = time.time() if now is None else now
    if abs(current - int(timestamp)) > SIGNATURE_TOLERANCE_SECONDS:
        return False
    expected = hmac.new(
        secret.encode("utf-8"), f"{timestamp}.".encode() + body, hashlib.sha256
    ).hexdigest()
    return text_equals(f"sha256={expected}", provided_signature)


@router.post("/{integration_id}")
async def salesforce_inbound_webhook(
    integration_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    _rl: None = Depends(_rate_limit_webhook),
):
    """Receive an inbound webhook from Salesforce.

    Salesforce sends a JSON payload containing one or more sObject records.
    The endpoint verifies the HMAC signature, parses the payload, and
    routes to the appropriate handler based on the sObject type.

    Expected payload shape (configurable in Salesforce):
    {
        "sobject": "Contact",
        "action": "created" | "updated" | "deleted",
        "records": [ { ... Salesforce field values ... } ]
    }
    """
    # Load the integration
    result = await db.execute(
        select(Integration).where(
            Integration.id == integration_id,
            Integration.integration_type == "salesforce",
            Integration.enabled.is_(True),
        )
    )
    integration = result.scalar_one_or_none()
    if not integration:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Integration not found",
        )

    body = await request.body()

    # HMAC verification is mandatory: this is a public, unauthenticated,
    # data-mutating endpoint. An integration with no webhook_secret configured
    # must NOT accept unsigned payloads — otherwise anyone who learns the
    # integration_id UUID could inject records. Reject rather than skip.
    webhook_secret = integration.get_secret("webhook_secret")
    if not webhook_secret:
        logger.warning(
            "Salesforce webhook rejected: no webhook_secret configured for "
            "integration {}",
            integration_id,
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Webhook signature verification is not configured",
        )

    sig_header = request.headers.get("X-Salesforce-Signature", "")
    ts_header = request.headers.get("X-Salesforce-Timestamp", "")
    if not sig_header or not _verify_signature(
        body, webhook_secret, sig_header, ts_header
    ):
        logger.warning(
            "Salesforce webhook signature mismatch for integration {}",
            integration_id,
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid signature",
        )

    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid JSON payload",
        )

    if not isinstance(payload, dict):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Payload must be a JSON object",
        )

    sobject = payload.get("sobject", "")
    action = payload.get("action", "")
    records = payload.get("records", [])

    if not sobject or not records:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Payload must include 'sobject' and 'records'",
        )

    if (
        not isinstance(sobject, str)
        or not isinstance(action, str)
        or not isinstance(records, list)
        or not all(isinstance(record, dict) for record in records)
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                "'sobject' and 'action' must be text and 'records' a list of objects"
            ),
        )

    if len(records) > MAX_RECORDS_PER_WEBHOOK:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Maximum {MAX_RECORDS_PER_WEBHOOK} records per webhook request",
        )

    # Replay protection: a captured, validly-signed request must not be
    # reprocessed. Ack duplicates with 200 so the provider stops retrying.
    # Deliberately AFTER shape validation above: marking a delivery "seen"
    # before it's known-valid would let a rejected (400/422) request poison
    # the fingerprint, so a provider's identical retry of the same rejected
    # payload gets treated as an already-handled duplicate (200) instead of
    # being validated and rejected again -- silently dropping it forever
    # once the provider stops retrying on that 200.
    scope = f"salesforce:{integration_id}"
    if await is_duplicate_webhook(scope, body):
        logger.info(
            "Ignoring duplicate Salesforce webhook for integration {}",
            integration_id,
        )
        return {"status": "ignored", "reason": "duplicate"}

    # Build sync service
    creds = build_salesforce_credentials(integration)
    sf_service = SalesforceService(
        creds, token_store=SalesforceTokenStore.for_integration(integration)
    )
    sync_service = SalesforceSyncService(db, sf_service, integration)

    # Only Contact create/update events map to a Logbook user update. We never
    # act on 'deleted' — removing a member because a Salesforce Contact was
    # deleted would be destructive and is out of scope for inbound sync.
    if sobject != "Contact":
        logger.info("Ignoring unsupported inbound sObject type: {}", sobject)
        detail = f"sObject '{sobject}' is not handled by inbound sync."
        counts = {"updated": 0, "unchanged": 0, "unmatched": 0, "failed": 0}
    elif action == "deleted":
        logger.info(
            "Ignoring Salesforce Contact deletion for integration {} "
            "(inbound deletes are not applied).",
            integration_id,
        )
        detail = "Contact deletions are not applied to Logbook members."
        counts = {"updated": 0, "unchanged": 0, "unmatched": 0, "failed": 0}
    elif not sync_service.inbound_enabled:
        # Push-only org: parse to validate the payload, but do not write.
        logger.info(
            "Salesforce webhook for integration {} ignored: sync direction "
            "is push-only.",
            integration_id,
        )
        detail = "Sync direction is push-only; inbound changes were not applied."
        counts = {"updated": 0, "unchanged": 0, "unmatched": 0, "failed": 0}
    else:
        parsed = [sync_service.parse_inbound_contact(rec) for rec in records]
        async with forget_webhook_on_failure(scope, body):
            counts = await sync_service.sync_inbound_contacts(parsed)
            await db.commit()
        updated = counts["updated"]
        detail = (
            f"{updated} member{'' if updated == 1 else 's'} updated, "
            f"{counts['unmatched']} unmatched."
        )

    persisted = counts["updated"]

    # Audit log
    await log_audit_event(
        db,
        "salesforce.webhook.received",
        "integrations",
        "info",
        {
            "integration_id": integration_id,
            "organization_id": integration.organization_id,
            "sobject": sobject,
            "action": action,
            "record_count": len(records),
            "persisted": persisted,
            **counts,
            "source_ip": get_client_ip(request),
        },
        # No acting user to infer it from: without this the record is
        # missing from the department's own audit views (same fix as
        # zeffy_webhook.py's own log_audit_event call).
        organization_id=str(integration.organization_id),
    )

    return {
        "success": True,
        "received": len(records),
        "persisted": persisted,
        "detail": detail,
        "sobject": sobject,
        "action": action,
        **counts,
    }
