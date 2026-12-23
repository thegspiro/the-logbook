"""Pushes every in-app notification to its member's devices once it is saved.

Most senders add their ``NotificationLog`` rows straight to a session, and only
those that went through ``NotificationsService.log_notification`` reached a
lock screen (NOTIF2-14; owner decision 2026-12-16: every source pushes). The
rows are collected as they are inserted and queued when the transaction that
holds them commits, so a sender needs to do nothing and a notice that was
rolled back is never pushed.

A sender that queues its own push, for example to show other text on the lock
screen, sets ``sends_own_push`` on the row.
"""

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, List, Optional

from loguru import logger
from sqlalchemy import event
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.orm import Session, SessionTransaction, object_session

from app.models.notification import NotificationChannel, NotificationLog

_PENDING = "notification_pushes"


@dataclass(frozen=True)
class _Notice:
    """The row's values, read at insert: after a commit it may be expired."""

    row: NotificationLog
    organization_id: str
    user_id: str
    title: str
    body: str
    url: Optional[str]
    tag: str


def _expired(expires_at: Optional[datetime]) -> bool:
    if expires_at is None:
        return False
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    return expires_at <= datetime.now(timezone.utc)


def _collect(_mapper: Any, _connection: Any, row: NotificationLog) -> None:
    if (
        row.channel != NotificationChannel.IN_APP
        or not row.recipient_id
        or not row.organization_id
        or row.read
        or row.sends_own_push
        or _expired(row.expires_at)
    ):
        return
    session = object_session(row)
    if session is None:
        return
    session.info.setdefault(_PENDING, []).append(
        _Notice(
            row=row,
            organization_id=str(row.organization_id),
            user_id=str(row.recipient_id),
            title=row.subject or "The Logbook",
            body=row.message or "",
            url=row.action_url,
            tag=row.category or "logbook",
        )
    )


def _queue(session: Session) -> None:
    # Also fires when a savepoint is released, which saves nothing yet.
    if session.in_nested_transaction():
        return
    notices: List[_Notice] = session.info.pop(_PENDING, [])
    if not notices:
        return
    try:
        from app.services.push_dispatch import schedule_push
        from app.services.push_service import PushService

        if not PushService.is_configured():
            return
        for notice in notices:
            # A savepoint rolled back since the insert took its rows with it.
            if not sa_inspect(notice.row).persistent:
                continue
            schedule_push(
                organization_id=notice.organization_id,
                user_id=notice.user_id,
                title=notice.title,
                body=notice.body,
                url=notice.url,
                tag=notice.tag,
            )
    except Exception as exc:
        # The rows are committed; a push that cannot be queued must not fail
        # the action behind them.
        logger.warning("Web push queueing failed: {}", type(exc).__name__)


def _discard(session: Session, previous: SessionTransaction) -> None:
    if not previous.nested:
        session.info.pop(_PENDING, None)


def register() -> None:
    """Attach the listeners. Safe to call more than once."""
    if event.contains(NotificationLog, "after_insert", _collect):
        return
    event.listen(NotificationLog, "after_insert", _collect)
    event.listen(Session, "after_commit", _queue)
    event.listen(Session, "after_soft_rollback", _discard)
