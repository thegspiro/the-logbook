"""Chat notification dispatch.

Fans a domain event (a new calendar event, shift, or training record) out to a
department's enabled chat integrations — Slack, Discord, or Microsoft Teams —
using each platform's existing formatter + sender. Delivery is best-effort and
never raises into the caller: a failing webhook must not break the create.

Callers pass a plain ``payload`` dict describing the entity; each platform's
formatter reads the fields it needs (title/event_type/start_time/location for
events, type/start/end/crew for shifts, etc.), so callers don't need to know
platform-specific shapes.
"""

from datetime import datetime
from typing import Any

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.integration import Integration
from app.models.user import Organization
from app.schemas.integration import WEBHOOK_EVENT_TYPES
from app.services.community_engagement_service import event_type_label
from app.services.integration_health import record_integration_run
from app.utils.org_timezone import ZONED_DATE_TIME_FORMAT, format_in_org_timezone

# integration_type values that are chat/messaging platforms.
MESSAGING_TYPES = ("slack", "discord", "microsoft-teams")

# Stored when a platform refused a message without raising — its sender
# returns False and logs; the response body is never kept.
_NOT_ACCEPTED = "The platform did not accept the message."

# Non-empty Discord content per kind (Discord rejects a fully empty message).
_DISCORD_CONTENT = {
    "event": "📅 New event",
    "shift": "🚒 Shift update",
    "training": "🎓 Training recorded",
}


# Payload fields that carry a stored UTC timestamp as ISO text.
_TIME_FIELDS = ("start_time", "end_time")


def localize_chat_times(
    payload: dict[str, Any], organization: Organization | None
) -> dict[str, Any]:
    """A copy of ``payload`` as people read it: times on the department's wall
    clock, and the event type by its name rather than its stored value.

    Callers pass ISO text because the same payload goes on to the generic
    webhook, whose receiver is a program. A chat message is read by people and
    has no browser to localize it, so it is rendered the way an emailed time is,
    with the zone's abbreviation because a reader may be elsewhere. The caller's
    dict is not changed. A value that is not a timestamp ("TBD") is left as is.
    """
    localized = dict(payload)
    if localized.get("event_type"):
        localized["event_type"] = event_type_label(localized["event_type"])
    for key in _TIME_FIELDS:
        value = localized.get(key)
        if not isinstance(value, str) or not value:
            continue
        try:
            moment = datetime.fromisoformat(value)
        except ValueError:
            continue
        localized[key] = format_in_org_timezone(
            moment, organization, ZONED_DATE_TIME_FORMAT
        )
    return localized


async def _organization(db: AsyncSession, organization_id: str) -> Organization | None:
    """The department, for its timezone; None (the default zone) if unreadable."""
    try:
        return await db.get(Organization, str(organization_id))
    except Exception as exc:
        logger.warning(
            "Could not load organization {} for chat times: {}",
            organization_id,
            type(exc).__name__,
        )
        return None


def _webhook_url(integration: Integration) -> str:
    return integration.get_secret("webhook_url") or (integration.config or {}).get(
        "webhook_url", ""
    )


async def send_integration_notification(
    integration: Integration, kind: str, payload: dict[str, Any]
) -> bool:
    """Format ``payload`` for ``kind`` and send it to one chat integration.

    ``kind`` is ``"event"``, ``"shift"``, or ``"training"``. Returns True only
    when the platform webhook accepted the message.
    """
    itype = integration.integration_type
    if itype not in MESSAGING_TYPES:
        return False
    webhook_url = _webhook_url(integration)
    if not webhook_url:
        return False

    if itype == "discord":
        from app.services.integration_services.discord_service import (
            format_event_embed,
            format_shift_embed,
            format_training_embed,
            send_discord_notification,
        )

        formatter = {
            "event": format_event_embed,
            "shift": format_shift_embed,
            "training": format_training_embed,
        }.get(kind)
        if formatter is None:
            return False
        return await send_discord_notification(
            webhook_url,
            content=_DISCORD_CONTENT.get(kind, "The Logbook"),
            embeds=[formatter(payload)],
        )

    if itype == "slack":
        from app.services.integration_services.slack_service import (
            format_event_notification,
            format_shift_notification,
            format_training_notification,
            send_slack_notification,
        )

        formatter = {
            "event": format_event_notification,
            "shift": format_shift_notification,
            "training": format_training_notification,
        }.get(kind)
        if formatter is None:
            return False
        msg = formatter(payload)
        return await send_slack_notification(
            webhook_url, msg.get("text", ""), msg.get("blocks")
        )

    if itype == "microsoft-teams":
        from app.services.integration_services.teams_service import (
            format_event_card,
            format_shift_card,
            format_training_card,
            send_teams_notification,
        )

        formatter = {
            "event": format_event_card,
            "shift": format_shift_card,
            "training": format_training_card,
        }.get(kind)
        if formatter is None:
            return False
        card = formatter(payload)
        return await send_teams_notification(
            webhook_url, card.get("title", "The Logbook"), card.get("message", "")
        )

    return False


async def send_integration_summary(
    integration: Integration, title: str, message: str
) -> bool:
    """Send a plain title+message summary to one chat integration.

    Used for BULK operations (e.g. "12 shifts published") where a per-entity
    card per item would be spam. Returns True on delivery.
    """
    itype = integration.integration_type
    if itype not in MESSAGING_TYPES:
        return False
    webhook_url = _webhook_url(integration)
    if not webhook_url:
        return False

    if itype == "discord":
        from app.services.integration_services.discord_service import (
            send_discord_notification,
        )

        return await send_discord_notification(
            webhook_url, content=f"**{title}**\n{message}"
        )

    if itype == "slack":
        from app.services.integration_services.slack_service import (
            send_slack_notification,
        )

        return await send_slack_notification(webhook_url, f"{title}\n{message}")

    if itype == "microsoft-teams":
        from app.services.integration_services.teams_service import (
            send_teams_notification,
        )

        return await send_teams_notification(webhook_url, title=title, message=message)

    return False


async def _enabled_messaging_integrations(
    db: AsyncSession, organization_id: str
) -> list[Integration]:
    """Load an org's enabled Slack/Discord/Teams integrations. Never raises."""
    try:
        result = await db.execute(
            select(Integration).where(
                Integration.organization_id == str(organization_id),
                Integration.enabled.is_(True),
                Integration.integration_type.in_(MESSAGING_TYPES),
            )
        )
        return list(result.scalars().all())
    except Exception as exc:
        logger.warning("Could not load messaging integrations: {}", exc)
        return []


async def dispatch_chat_notifications(
    db: AsyncSession,
    organization_id: str,
    kind: str,
    payload: dict[str, Any],
) -> int:
    """Send a per-entity chat notification to every enabled messaging integration.

    Returns the number of successful deliveries. Never raises — each integration
    is attempted independently and failures are logged, so one broken webhook
    doesn't suppress the others or bubble up into the request that triggered it.
    """
    sent = 0
    integrations = await _enabled_messaging_integrations(db, organization_id)
    if not integrations:
        return 0
    chat_payload = payload
    if any(payload.get(key) for key in _TIME_FIELDS):
        chat_payload = localize_chat_times(
            payload, await _organization(db, organization_id)
        )
    for integration in integrations:
        delivered = False
        error: Exception | str = _NOT_ACCEPTED
        try:
            delivered = await send_integration_notification(
                integration, kind, chat_payload
            )
        except Exception as exc:
            error = exc
            logger.warning(
                "Chat notification to {} failed: {}", integration.integration_type, exc
            )
        if delivered:
            sent += 1
        await record_integration_run(
            db,
            integration,
            operation="chat_notification",
            trigger="event",
            success=delivered,
            error=None if delivered else error,
        )
    return sent


async def dispatch_chat_summary(
    db: AsyncSession,
    organization_id: str,
    title: str,
    message: str,
) -> int:
    """Send a single summary line to every enabled messaging integration.

    The batch-safe counterpart to dispatch_chat_notifications: used for bulk
    creates so a hundred generated shifts produce one message, not a hundred.
    """
    sent = 0
    for integration in await _enabled_messaging_integrations(db, organization_id):
        delivered = False
        error: Exception | str = _NOT_ACCEPTED
        try:
            delivered = await send_integration_summary(integration, title, message)
        except Exception as exc:
            error = exc
            logger.warning(
                "Chat summary to {} failed: {}", integration.integration_type, exc
            )
        if delivered:
            sent += 1
        await record_integration_run(
            db,
            integration,
            operation="chat_notification",
            trigger="event",
            success=delivered,
            error=None if delivered else error,
        )
    return sent


async def dispatch_generic_webhooks(
    db: AsyncSession,
    organization_id: str,
    kind: str,
    payload: dict[str, Any],
) -> int:
    """Send ``kind`` to the department's enabled Generic Webhook, if it wants it.

    The webhook's ``event_types`` setting picks which events it is sent; an
    empty list means all of them, so a webhook connected before the setting
    existed starts receiving every event rather than none. Returns how many
    deliveries were accepted. Never raises.
    """
    from app.services.integration_services.webhook_service import send_webhook

    event_type = WEBHOOK_EVENT_TYPES.get(kind)
    if event_type is None:
        return 0
    try:
        integrations = list(
            (
                await db.execute(
                    select(Integration).where(
                        Integration.organization_id == str(organization_id),
                        Integration.enabled.is_(True),
                        Integration.integration_type == "generic-webhook",
                    )
                )
            )
            .scalars()
            .all()
        )
    except Exception as exc:
        logger.warning("Could not load generic webhooks: {}", exc)
        return 0

    sent = 0
    for integration in integrations:
        config = integration.config or {}
        chosen = [
            e
            for e in (config.get("event_types") or [])
            if e in WEBHOOK_EVENT_TYPES.values()
        ]
        if chosen and event_type not in chosen:
            continue
        url = integration.get_secret("url") or config.get("url", "")
        if not url:
            continue
        delivered = False
        error: Exception | str = _NOT_ACCEPTED
        try:
            delivered = await send_webhook(
                url,
                event_type,
                payload,
                secret=integration.get_secret("secret") or None,
            )
        except Exception as exc:
            error = exc
            logger.warning("Generic webhook delivery failed: {}", exc)
        if delivered:
            sent += 1
        await record_integration_run(
            db,
            integration,
            operation="webhook_delivery",
            trigger="event",
            success=delivered,
            error=None if delivered else error,
        )
    return sent


async def notify_entity_created(
    organization_id: str, kind: str, payload: dict[str, Any]
) -> None:
    """Background-task entrypoint for a per-entity chat and webhook notification.

    Intended for ``BackgroundTasks.add_task`` so it runs AFTER the HTTP response.
    It therefore must NOT reuse the request-scoped DB session (already closed by
    then) — it opens its own. Fully self-contained and never raises.
    """
    from app.core.database import async_session_factory

    try:
        async with async_session_factory() as db:
            await dispatch_chat_notifications(db, organization_id, kind, payload)
            await dispatch_generic_webhooks(db, organization_id, kind, payload)
            # Persists the delivery outcomes recorded on each integration.
            await db.commit()
    except Exception as exc:
        logger.warning("Background chat notification failed: {}", exc)


async def notify_summary(organization_id: str, title: str, message: str) -> None:
    """Background-task entrypoint for a bulk-operation summary notification.

    Same self-contained, own-session, never-raises contract as
    ``notify_entity_created``.
    """
    from app.core.database import async_session_factory

    try:
        async with async_session_factory() as db:
            await dispatch_chat_summary(db, organization_id, title, message)
            await db.commit()
    except Exception as exc:
        logger.warning("Background chat summary failed: {}", exc)
