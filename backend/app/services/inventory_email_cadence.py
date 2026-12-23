"""When a standing inventory problem is worth another email.

The low-stock list went out every morning until everything on it had been
reordered, and a member holding overdue gear was emailed every day until it
came back. Owner decision 2026-12-22: say it when something changes, then
remind at a slower pace.

What was last sent is kept on the email-channel ``NotificationLog`` row that
records the send, so a restart, which runs the day's tasks again, sends
nothing twice.
"""

from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.inventory import CheckOutRecord
from app.models.notification import NotificationChannel, NotificationLog

LOW_STOCK_LOG_CATEGORY = "inventory_low_stock"
# The hour of slack absorbs a run starting a little earlier than last week's.
LOW_STOCK_SUMMARY_GAP = timedelta(days=7) - timedelta(hours=1)

# Days from one overdue email to the next: the first, then every one after.
OVERDUE_FIRST_GAP_DAYS = 3
OVERDUE_REPEAT_GAP_DAYS = 7
# Longer than any gap above, so a row outside it is always due anyway.
_OVERDUE_LOOKBACK = timedelta(days=30)

# Keys in NotificationLog.notification_metadata.
_AUDIENCE = "audience"
_ITEM_IDS = "item_ids"
_LOANS = "loans"
_REMINDER = "reminder"


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _listed(log: NotificationLog, key: str) -> Set[str]:
    stored = (log.notification_metadata or {}).get(key)
    return {str(entry) for entry in stored} if isinstance(stored, list) else set()


async def last_low_stock_send(
    db: AsyncSession, organization_id: str, audience: str
) -> Optional[NotificationLog]:
    """The record of the last low-stock notice sent to one audience."""
    rows = await db.execute(
        select(NotificationLog)
        .where(
            NotificationLog.organization_id == organization_id,
            NotificationLog.channel == NotificationChannel.EMAIL,
            NotificationLog.category == LOW_STOCK_LOG_CATEGORY,
            NotificationLog.notification_metadata[_AUDIENCE].as_string() == audience,
        )
        .order_by(NotificationLog.sent_at.desc())
        .limit(1)
    )
    return next(iter(rows.scalars()), None)


def low_stock_news(
    last: Optional[NotificationLog], low_ids: Set[str], now: datetime
) -> Tuple[bool, Set[str]]:
    """Whether to send now, and which items are low that were not last time.

    Forgets the items that have been restocked since, on the record itself, so
    one that runs low again next month is news again.
    """
    if last is None:
        return bool(low_ids), set()
    known = _listed(last, _ITEM_IDS)
    if known - low_ids:
        last.notification_metadata = {
            **(last.notification_metadata or {}),
            _ITEM_IDS: sorted(known & low_ids),
        }
    new = low_ids - known
    summary_due = now - _utc(last.sent_at) >= LOW_STOCK_SUMMARY_GAP
    return bool(low_ids) and (bool(new) or summary_due), new


def low_stock_record(
    organization_id: str,
    audience: str,
    low_ids: Set[str],
    subject: str,
    now: datetime,
) -> NotificationLog:
    return NotificationLog(
        organization_id=organization_id,
        channel=NotificationChannel.EMAIL,
        category=LOW_STOCK_LOG_CATEGORY,
        subject=subject,
        sent_at=now,
        delivered=True,
        notification_metadata={_AUDIENCE: audience, _ITEM_IDS: sorted(low_ids)},
    )


def loan_keys(checkouts: Iterable[CheckOutRecord]) -> List[str]:
    """Each loan with its due date, so an extended one that lapses is new."""
    return sorted(
        f"{c.id}:{c.expected_return_at.isoformat() if c.expected_return_at else ''}"
        for c in checkouts
    )


async def last_overdue_sends(
    db: AsyncSession, organization_id: str, category: str, now: datetime
) -> Dict[str, NotificationLog]:
    """Each member's most recent overdue-equipment email."""
    rows = await db.execute(
        select(NotificationLog)
        .where(
            NotificationLog.organization_id == organization_id,
            NotificationLog.channel == NotificationChannel.EMAIL,
            NotificationLog.category == category,
            NotificationLog.sent_at >= now - _OVERDUE_LOOKBACK,
        )
        .order_by(NotificationLog.sent_at)
    )
    return {str(r.recipient_id): r for r in rows.scalars() if r.recipient_id}


def overdue_reminder_number(
    last: Optional[NotificationLog], loans: List[str], today: date, tz: ZoneInfo
) -> Optional[int]:
    """Which reminder is due today, counting from 1, or None.

    A loan newly overdue is told on the day and starts the count again.
    """
    if last is None:
        return 1
    days = (today - _utc(last.sent_at).astimezone(tz).date()).days
    if days < 1:
        return None
    if set(loans) - _listed(last, _LOANS):
        return 1
    stored = (last.notification_metadata or {}).get(_REMINDER)
    number = stored if isinstance(stored, int) else 1
    gap = OVERDUE_FIRST_GAP_DAYS if number == 1 else OVERDUE_REPEAT_GAP_DAYS
    return number + 1 if days >= gap else None


def overdue_metadata(loans: List[str], number: int) -> Dict[str, Any]:
    return {_LOANS: loans, _REMINDER: number}
