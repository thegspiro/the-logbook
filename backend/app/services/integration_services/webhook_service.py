"""
Generic Outbound Webhook Service

Sends HTTP POST webhooks to arbitrary URLs when app events occur.
Includes HMAC-SHA256 signature for payload verification.
"""

import hashlib
import hmac
import json
import time
import uuid
from typing import Any
from urllib.parse import urlsplit

from loguru import logger

from app.core.logging import protect_webhook_url
from app.services.integration_services.base import create_integration_client
from app.utils.constant_time import text_equals
from app.utils.url_validator import assert_outbound_url_safe

# Retry config
MAX_RETRIES = 3
BACKOFF_SECONDS = [1, 2, 4]


def _sign_payload(payload_bytes: bytes, secret: str) -> str:
    """Generate HMAC-SHA256 signature for a webhook payload."""
    return hmac.new(
        secret.encode("utf-8"),
        payload_bytes,
        hashlib.sha256,
    ).hexdigest()


def verify_hmac_signature(body: bytes, secret: str, provided_signature: str) -> bool:
    """Constant-time verify an HMAC-SHA256 hex signature over the raw body.

    Accepts both bare hex digests and scheme-prefixed forms (e.g. the
    ``sha256=`` prefix some providers use). Returns False on any missing input
    so an unconfigured secret can never accidentally authenticate a request.
    """
    if not secret or not provided_signature:
        return False
    expected = hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()
    provided = provided_signature.strip()
    if "=" in provided:
        provided = provided.split("=", 1)[1]
    return text_equals(expected, provided)


def verify_shared_secret(provided: str, expected: str) -> bool:
    """Constant-time compare a shared secret presented in a header/param.

    Used by providers (e.g. Documenso) that authenticate webhooks by echoing a
    pre-shared secret rather than signing the body.
    """
    if not expected or not provided:
        return False
    return text_equals(provided, expected)


async def send_webhook(
    url: str,
    event_type: str,
    payload: dict[str, Any],
    secret: str | None = None,
) -> bool:
    """
    Send an outbound webhook with optional HMAC signature.

    Args:
        url: Destination URL.
        event_type: Event type string (e.g. "event.created").
        payload: JSON-serializable payload.
        secret: Optional HMAC secret for X-Webhook-Signature header.

    Returns:
        True if the webhook was delivered (2xx response).
    """
    body = json.dumps(
        {
            "event_type": event_type,
            "timestamp": int(time.time()),
            "data": payload,
        },
        default=str,
    ).encode("utf-8")

    headers: dict[str, str] = {
        "Content-Type": "application/json",
        "X-Webhook-Event": event_type,
        # One id per delivery, repeated on each retry below: an attempt that
        # timed out may still have been processed, and this is what lets the
        # receiver recognise the retry as the same delivery (pitfall #36).
        "X-Webhook-Delivery": str(uuid.uuid4()),
        "User-Agent": "TheLogbook-Webhook/1.0",
    }
    if secret:
        headers["X-Webhook-Signature"] = f"sha256={_sign_payload(body, secret)}"

    # SSRF: re-validate the destination at send time (defends against
    # DNS-rebinding since validation happened at config-save time). Fail closed.
    try:
        assert_outbound_url_safe(url)
    except ValueError as exc:
        logger.warning(
            "Blocked outbound webhook to unsafe URL on {}: {}",
            urlsplit(url).hostname or "unknown host",
            type(exc).__name__,
        )
        return False

    # The host only: a generic webhook's path often carries its token
    # (Zapier, Make, n8n), and a failure logs up to four lines (pitfall #33).
    host = urlsplit(url).hostname or "unknown host"
    protect_webhook_url(url)
    for attempt in range(MAX_RETRIES):
        try:
            async with create_integration_client() as client:
                response = await client.post(url, content=body, headers=headers)
                if 200 <= response.status_code < 300:
                    return True
                logger.warning(
                    "Webhook to {} returned {} (attempt {}/{})",
                    host,
                    response.status_code,
                    attempt + 1,
                    MAX_RETRIES,
                )
        except Exception:
            logger.opt(exception=True).warning(
                "Webhook to {} failed (attempt {}/{})",
                host,
                attempt + 1,
                MAX_RETRIES,
            )
        if attempt < MAX_RETRIES - 1:
            import asyncio

            await asyncio.sleep(BACKOFF_SECONDS[attempt])

    logger.error("Webhook to {} failed after {} attempts", host, MAX_RETRIES)
    return False


async def send_test_webhook(url: str, secret: str | None = None) -> str:
    """Send a test webhook to verify the URL."""
    success = await send_webhook(
        url,
        event_type="test.ping",
        payload={"message": "The Logbook webhook test"},
        secret=secret,
    )
    if success:
        return "Test webhook delivered successfully"
    raise Exception("Webhook delivery failed — check the URL")
