"""
Notifications Service

Business logic for notification management including rules,
sending, logging, and preferences.
"""

import json
import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Sequence, Tuple
from uuid import UUID

from sqlalchemy import (
    ColumnElement,
    false,
    func,
    literal,
    or_,
    select,
    union_all,
    update,
)
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import safe_error_detail
from app.models.email_template import MessageHistory, MessageHistoryStatus
from app.models.notification import (
    NotificationCategory,
    NotificationChannel,
    NotificationLog,
    NotificationRule,
)
from app.models.user import User
from app.schemas.notifications import NotificationLogResponse
from app.services.staffing_clearance_notices import not_a_clearance_message
from app.utils.cursor_pagination import (
    keyset_before,
    pinned_keyset_before,
    trim_to_page,
)
from app.utils.member_names import format_display_name
from app.utils.model_updates import apply_updates
from app.utils.org_timezone import (
    local_day_start_utc,
    resolve_scheduling_timezone,
    today_in,
)
from app.utils.sql_results import rows_affected
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

logger = logging.getLogger(__name__)

# How long a failed delivery stays on the operations dashboard (owner decision
# 2026-12-23). Nothing records that one was dealt with, so it leaves with age;
# the Send Log keeps it.
FAILED_DELIVERY_DAYS = 30


def recent_failures(days: int = FAILED_DELIVERY_DAYS) -> List[ColumnElement[bool]]:
    """Deliveries that recorded an error within the last ``days`` days."""
    return [
        NotificationLog.error.is_not(None),
        NotificationLog.sent_at >= _days_ago(days),
    ]


def _days_ago(days: int) -> datetime:
    return datetime.now(timezone.utc) - timedelta(days=days)


def _email_delivery(
    message: MessageHistory, member_id: str, member: Optional[User]
) -> NotificationLogResponse:
    """One Message History row, as its recipient's Send Log shows it.

    Only the reader's own part of the send. A message can go to the whole
    roster, so the other addresses, the copy lists and the stored error, which
    counts the other recipients, are not passed on. Nor is the address it was
    sent to: the row does not say which of them was this member's.
    """
    failed = member_id in (message.failed_user_ids or [])
    name = (
        format_display_name(member.first_name, member.last_name, member.preferred_name)
        if member
        else None
    )
    return NotificationLogResponse(
        id=UUID(message.id),
        organization_id=UUID(message.organization_id),
        recipient_id=UUID(member_id),
        recipient_name=name or None,
        channel=NotificationChannel.EMAIL.value,
        subject=message.subject,
        sent_at=message.sent_at,
        delivered=not failed,
        # Nothing tracks whether an email was opened, so it is never "unread".
        read=True,
        error="The email could not be delivered" if failed else None,
        created_at=message.sent_at,
    )


class NotificationsService:
    """Service for notification management"""

    def __init__(self, db: AsyncSession):
        self.db = db

    # ============================================
    # Rule Management
    # ============================================

    async def create_rule(
        self,
        organization_id: UUID | str,
        rule_data: Dict[str, Any],
        created_by: UUID | str,
    ) -> Tuple[Optional[NotificationRule], Optional[str]]:
        """Create a new notification rule"""
        try:
            rule = NotificationRule(
                organization_id=organization_id, created_by=created_by, **rule_data
            )
            self.db.add(rule)
            await self.db.commit()
            await self.db.refresh(rule)
            return rule, None
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

    async def get_rules(
        self,
        organization_id: UUID | str,
        category: Optional[str] = None,
        enabled: Optional[bool] = None,
        search: Optional[str] = None,
    ) -> List[NotificationRule]:
        """Get notification rules with optional filtering"""
        query = select(NotificationRule).where(
            NotificationRule.organization_id == str(organization_id)
        )

        if category:
            try:
                cat_enum = NotificationCategory(category)
                query = query.where(NotificationRule.category == cat_enum)
            except ValueError:
                pass

        if enabled is not None:
            query = query.where(NotificationRule.enabled == enabled)

        if search:
            search_term = like_pattern(search)
            query = query.where(
                or_(
                    NotificationRule.name.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
                    NotificationRule.description.ilike(
                        search_term, escape=LIKE_ESCAPE_CHAR
                    ),
                )
            )

        query = query.order_by(NotificationRule.name)
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_rule_by_id(
        self, rule_id: UUID, organization_id: UUID | str
    ) -> Optional[NotificationRule]:
        """Get a notification rule by ID"""
        result = await self.db.execute(
            select(NotificationRule)
            .where(NotificationRule.id == str(rule_id))
            .where(NotificationRule.organization_id == str(organization_id))
        )
        notification_rule: Optional[NotificationRule] = result.scalar_one_or_none()
        return notification_rule

    async def update_rule(
        self, rule_id: UUID, organization_id: UUID | str, update_data: Dict[str, Any]
    ) -> Tuple[Optional[NotificationRule], Optional[str]]:
        """Update a notification rule"""
        try:
            rule = await self.get_rule_by_id(rule_id, organization_id)
            if not rule:
                return None, "Notification rule not found"

            apply_updates(rule, update_data, skip={"id", "organization_id"})

            await self.db.commit()
            await self.db.refresh(rule)
            return rule, None
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

    async def delete_rule(
        self, rule_id: UUID, organization_id: UUID | str
    ) -> Tuple[bool, Optional[str]]:
        """Delete a notification rule"""
        try:
            rule = await self.get_rule_by_id(rule_id, organization_id)
            if not rule:
                return False, "Notification rule not found"

            await self.db.delete(rule)
            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, safe_error_detail(e)

    async def toggle_rule(
        self, rule_id: UUID, organization_id: UUID | str, enabled: bool
    ) -> Tuple[Optional[NotificationRule], Optional[str]]:
        """Toggle a notification rule on/off"""
        return await self.update_rule(rule_id, organization_id, {"enabled": enabled})

    # ============================================
    # Notification Log
    # ============================================

    async def log_notification(
        self,
        organization_id: UUID | str,
        log_data: Dict[str, Any],
        *,
        push_text: Optional[Tuple[str, str]] = None,
    ) -> Tuple[Optional[NotificationLog], Optional[str]]:
        """Log a sent notification.

        In-app notifications are additionally pushed to the recipient's
        registered devices. Hooking in here rather than at each of the dozen
        call sites means every existing notification source (events, training,
        maintenance, elections, ...) reaches a phone with no further changes.

        ``push_text`` is the (title, body) a device shows in place of the
        subject and message, for a notification whose detail does not belong
        on a lock screen (NOTIF2-22). The in-app row always carries the detail.
        """
        # The insert runs in a SAVEPOINT. Callers notify mid-request while the
        # session still holds their own work — an audit row, the event they
        # just saved — and rolling the whole session back for a failed bell
        # row discarded that work and expired every loaded object, so the
        # email sent next failed on an expired event (NOTIF2-17). Entering the
        # savepoint flushes the caller's pending rows outside it.
        try:
            async with self.db.begin_nested():
                log = NotificationLog(organization_id=organization_id, **log_data)
                log.sends_own_push = True  # _maybe_push below
                self.db.add(log)
        except Exception as e:
            return None, safe_error_detail(e)
        try:
            await self.db.commit()
            await self.db.refresh(log)
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

        await self._maybe_push(organization_id, log, push_text)
        return log, None

    async def _maybe_push(
        self,
        organization_id: UUID | str,
        log: NotificationLog,
        push_text: Optional[Tuple[str, str]] = None,
    ) -> None:
        """Best-effort web push for an in-app notification.

        Deliberately runs after the log row is committed and swallows all
        errors: the notification is already durably recorded, and a push
        service outage must not fail the action that produced it.

        Queued rather than sent: callers log one notification per recipient,
        and waiting on each member's devices in turn held the request that
        caused them — see app/services/push_dispatch.py.
        """
        if log.channel != NotificationChannel.IN_APP or not log.recipient_id:
            return
        try:
            from app.services.push_dispatch import schedule_push
            from app.services.push_service import PushService

            if not PushService.is_configured():
                return
            title, body = push_text or (
                log.subject or "The Logbook",
                log.message or "",
            )
            schedule_push(
                organization_id=str(organization_id),
                user_id=str(log.recipient_id),
                title=title,
                body=body,
                url=log.action_url,
                tag=log.category or "logbook",
            )
        except Exception:
            logger.exception("Web push dispatch failed for notification %s", log.id)

    async def get_logs(
        self,
        organization_id: UUID | str,
        channel: Optional[str] = None,
        recipient_id: Optional[UUID | str] = None,
        skip: int = 0,
        limit: int = 100,
        cursor: Optional[str] = None,
        failed_only: bool = False,
        days: Optional[int] = None,
        hide_clearance: bool = False,
    ) -> Tuple[Sequence[NotificationLog | NotificationLogResponse], int, Optional[str]]:
        """Get notification logs, by cursor when given and by offset otherwise.

        ``recipient_id`` narrows the result to one member's own deliveries,
        and is answered by :meth:`_member_deliveries`, which takes their email
        from Message History. The organization-wide view stays on
        ``notification_logs`` alone: the department's email history is gated
        on settings permissions, not on ``notifications.manage``.

        A ``cursor`` supersedes ``skip``: the two answer different questions
        ("rows after this one" against "rows 50-99 of the current answer") and
        honouring both at once would apply the offset within the keyset page.
        ``skip`` stays supported because it is the published contract, and
        because the caller of a first page has no cursor to pass.

        ``failed_only`` keeps the rows carrying a delivery error, and ``days``
        those sent within that many days. The operations dashboard's
        Notification failures tile counts by both (``recent_failures``), so
        the list that tile opens holds exactly what it counted.

        ``hide_clearance`` leaves staffing clearance messages out of the
        organization-wide view, for a viewer who may not read that history.

        Raises :class:`~app.utils.cursor_pagination.InvalidCursor` for a cursor
        this application did not issue.
        """
        channel_enum: Optional[NotificationChannel] = None
        if channel:
            try:
                channel_enum = NotificationChannel(channel)
            except ValueError:
                pass

        if recipient_id is not None:
            return await self._member_deliveries(
                str(organization_id),
                str(recipient_id),
                channel=channel_enum,
                skip=skip,
                limit=limit,
                cursor=cursor,
                failed_only=failed_only,
                days=days,
            )

        query = select(NotificationLog).where(
            NotificationLog.organization_id == str(organization_id)
        )
        if hide_clearance:
            query = query.where(not_a_clearance_message(NotificationLog.category))

        if failed_only:
            query = query.where(NotificationLog.error.is_not(None))
        if days is not None:
            query = query.where(NotificationLog.sent_at >= _days_ago(days))

        if channel_enum is not None:
            query = query.where(NotificationLog.channel == channel_enum)

        # Counted before the keyset predicate narrows the query: the total
        # describes the whole filtered list, not the tail after the cursor.
        count_query = select(func.count()).select_from(query.subquery())
        total_result = await self.db.execute(count_query)
        total = total_result.scalar() or 0

        # `is not None`, not truthiness: `?cursor=` arrives as an empty string,
        # which the codec classifies as invalid. Falling through to the offset
        # branch would answer 200 with the first page to a caller that believed
        # it was continuing, quietly duplicating rows.
        if cursor is not None:
            query = query.where(
                keyset_before(NotificationLog.sent_at, NotificationLog.id, cursor)
            )
        else:
            query = query.offset(skip)

        # One row beyond the page: its presence is what proves another page
        # exists. A page that is merely full proves nothing.
        query = query.order_by(
            NotificationLog.sent_at.desc(), NotificationLog.id.desc()
        ).limit(limit + 1)
        result = await self.db.execute(query)
        logs, next_cursor = trim_to_page(list(result.scalars().all()), limit)

        return logs, total, next_cursor

    async def _member_deliveries(
        self,
        organization_id: str,
        member_id: str,
        *,
        channel: Optional[NotificationChannel],
        skip: int,
        limit: int,
        cursor: Optional[str],
        failed_only: bool,
        days: Optional[int] = None,
    ) -> Tuple[Sequence[NotificationLog | NotificationLogResponse], int, Optional[str]]:
        """Everything sent to one member, newest first, on every channel.

        Email comes from ``message_history``, which every send writes to.
        A few scheduled reminders also keep an email-channel row in
        ``notification_logs`` so they do not repeat themselves; those are left
        out here, or each such email would be listed twice.

        The two tables are paged as one list by a UNION of their sort keys, so
        the cursor means the same thing whichever table a row came from.
        """
        notices = select(
            literal("notice").label("source"),
            NotificationLog.id.label("id"),
            NotificationLog.sent_at.label("sent_at"),
        ).where(
            NotificationLog.organization_id == organization_id,
            NotificationLog.recipient_id == member_id,
            NotificationLog.channel != NotificationChannel.EMAIL,
        )
        emails = select(
            literal("email").label("source"),
            MessageHistory.id.label("id"),
            MessageHistory.sent_at.label("sent_at"),
        ).where(
            MessageHistory.organization_id == organization_id,
            func.json_contains(MessageHistory.recipient_user_ids, json.dumps(member_id))
            == 1,
        )
        if channel is not None:
            notices = notices.where(NotificationLog.channel == channel)
            if channel != NotificationChannel.EMAIL:
                emails = emails.where(false())
        if failed_only:
            notices = notices.where(NotificationLog.error.is_not(None))
            emails = emails.where(
                func.json_contains(
                    MessageHistory.failed_user_ids, json.dumps(member_id)
                )
                == 1
            )

        if days is not None:
            since = _days_ago(days)
            notices = notices.where(NotificationLog.sent_at >= since)
            emails = emails.where(MessageHistory.sent_at >= since)

        keys = union_all(notices, emails).subquery()
        total = (
            await self.db.execute(select(func.count()).select_from(keys))
        ).scalar() or 0

        query = select(keys.c.source, keys.c.id, keys.c.sent_at)
        # `is not None`, not truthiness: see get_logs.
        if cursor is not None:
            query = query.where(keyset_before(keys.c.sent_at, keys.c.id, cursor))
        else:
            query = query.offset(skip)
        result = await self.db.execute(
            query.order_by(keys.c.sent_at.desc(), keys.c.id.desc()).limit(limit + 1)
        )
        page, next_cursor = trim_to_page(list(result.all()), limit)

        notice_ids = [row.id for row in page if row.source == "notice"]
        email_ids = [row.id for row in page if row.source == "email"]
        found: Dict[str, NotificationLog | NotificationLogResponse] = {}
        if notice_ids:
            notice_rows = await self.db.execute(
                select(NotificationLog).where(
                    NotificationLog.organization_id == organization_id,
                    NotificationLog.id.in_(notice_ids),
                )
            )
            found.update({log.id: log for log in notice_rows.scalars().all()})
        if email_ids:
            member = (
                await self.db.execute(
                    select(User).where(
                        User.organization_id == organization_id, User.id == member_id
                    )
                )
            ).scalar_one_or_none()
            email_rows = await self.db.execute(
                select(MessageHistory).where(
                    MessageHistory.organization_id == organization_id,
                    MessageHistory.id.in_(email_ids),
                )
            )
            found.update(
                {
                    message.id: _email_delivery(message, member_id, member)
                    for message in email_rows.scalars().all()
                }
            )
        return [found[row.id] for row in page if row.id in found], total, next_cursor

    async def get_user_notifications(
        self,
        organization_id: UUID | str,
        user_id: UUID | str,
        include_expired: bool = False,
        include_read: bool = True,
        skip: int = 0,
        limit: int = 50,
        cursor: Optional[str] = None,
    ) -> Tuple[List[NotificationLog], int, Optional[str]]:
        """Get in-app notifications for a specific user.

        Active view (include_expired=False): hides notifications past their
        expires_at timestamp. History view (include_expired=True): returns all.

        Paginates by cursor when one is given and by offset otherwise, on the
        same terms as :meth:`get_logs` — the inbox grows at the front for the
        same reason the send log does, so its Load more had the same skipped-row
        problem. Pinned notifications come first across every page, not only the
        one the browser holds (NOTIF2-15).
        """
        query = (
            select(NotificationLog)
            .where(NotificationLog.organization_id == str(organization_id))
            .where(NotificationLog.recipient_id == str(user_id))
            .where(NotificationLog.channel == NotificationChannel.IN_APP)
        )

        if not include_expired:
            now = datetime.now(timezone.utc)
            query = query.where(
                or_(
                    NotificationLog.expires_at.is_(None),
                    NotificationLog.expires_at > now,
                )
            )

        if not include_read:
            query = query.where(NotificationLog.read.is_(False))

        count_query = select(func.count()).select_from(query.subquery())
        total_result = await self.db.execute(count_query)
        total = total_result.scalar() or 0

        # `is not None`, not truthiness: `?cursor=` arrives as an empty string,
        # which the codec classifies as invalid. Falling through to the offset
        # branch would answer 200 with the first page to a caller that believed
        # it was continuing, quietly duplicating rows.
        if cursor is not None:
            query = query.where(
                pinned_keyset_before(
                    NotificationLog.pinned,
                    NotificationLog.sent_at,
                    NotificationLog.id,
                    cursor,
                )
            )
        else:
            query = query.offset(skip)

        # One row beyond the page: its presence is what proves another page
        # exists. A page that is merely full proves nothing.
        query = query.order_by(
            NotificationLog.pinned.desc(),
            NotificationLog.sent_at.desc(),
            NotificationLog.id.desc(),
        ).limit(limit + 1)
        result = await self.db.execute(query)
        logs, next_cursor = trim_to_page(
            list(result.scalars().all()), limit, pinned_first=True
        )

        return logs, total, next_cursor

    async def get_user_unread_count(
        self,
        organization_id: UUID | str,
        user_id: UUID | str,
    ) -> int:
        """Get count of unread, non-expired in-app notifications for a user."""
        now = datetime.now(timezone.utc)
        result = await self.db.execute(
            select(func.count(NotificationLog.id))
            .where(NotificationLog.organization_id == str(organization_id))
            .where(NotificationLog.recipient_id == str(user_id))
            .where(NotificationLog.channel == NotificationChannel.IN_APP)
            .where(NotificationLog.read.is_(False))
            .where(
                or_(
                    NotificationLog.expires_at.is_(None),
                    NotificationLog.expires_at > now,
                )
            )
        )
        return result.scalar() or 0

    def _stackable_unread_filters(
        self, organization_id: UUID | str, user_id: UUID | str
    ):
        """Rows the inbox folds into a per-category stack.

        Pinned rows are excluded on purpose: a pin is the member asking for one
        notification to stay in front of them, so it renders on its own and a
        stack's "mark all read" must not clear it. Uncategorized rows have
        nothing to stack on. Both the count and the write use this one
        definition so a stack's badge and its button cannot disagree.
        """
        now = datetime.now(timezone.utc)
        return (
            NotificationLog.organization_id == str(organization_id),
            NotificationLog.recipient_id == str(user_id),
            NotificationLog.channel == NotificationChannel.IN_APP,
            NotificationLog.read.is_(False),
            NotificationLog.category.is_not(None),
            or_(NotificationLog.pinned.is_(False), NotificationLog.pinned.is_(None)),
            or_(
                NotificationLog.expires_at.is_(None),
                NotificationLog.expires_at > now,
            ),
        )

    async def get_user_unread_counts_by_category(
        self, organization_id: UUID | str, user_id: UUID | str
    ) -> Dict[str, int]:
        """Count a user's unread, unpinned, non-expired in-app rows per category.

        The inbox loads one page at a time, so a stack counted from the loaded
        rows alone would under-report whenever the rest of a category sits on
        a later page.
        """
        result = await self.db.execute(
            select(NotificationLog.category, func.count(NotificationLog.id))
            .where(*self._stackable_unread_filters(organization_id, user_id))
            .group_by(NotificationLog.category)
        )
        return {category: count for category, count in result.all() if category}

    async def mark_user_category_read(
        self, organization_id: UUID | str, user_id: UUID | str, category: str
    ) -> int:
        """Mark a user's stackable unread rows in one category as read.

        Returns the number of rows marked, which the client subtracts from its
        unread badge — including rows on inbox pages it has not loaded yet.
        """
        result = await self.db.execute(
            update(NotificationLog)
            .where(*self._stackable_unread_filters(organization_id, user_id))
            .where(NotificationLog.category == category)
            .values(read=True, read_at=datetime.now(timezone.utc))
            .execution_options(synchronize_session=False)
        )
        await self.db.commit()
        return rows_affected(result) or 0

    async def archive_related_notifications(
        self,
        organization_id: UUID | str,
        category: str,
        resource_key: str,
        resource_id: UUID | str,
        *,
        commit: bool = True,
    ) -> int:
        """Archive in-app prompts whose related action has been completed.

        Action-producing notifications already carry resource identifiers in
        their metadata.  Keeping the lookup here gives completion endpoints a
        common, idempotent way to remove stale prompts without coupling the
        notification table to every resource table in the application.

        ``commit=False`` leaves the archival in the caller's transaction, for
        a caller that is midway through a larger write it commits itself.
        """
        # Whole seconds: ``expires_at`` is DATETIME with no fractional part,
        # and MySQL 8 *rounds* the fraction where MariaDB truncates it. From
        # x.5s on, MySQL stored the next second, so the archived prompt still
        # read as unexpired (``expires_at > now``) for up to half a second.
        now = datetime.now(timezone.utc).replace(microsecond=0)
        try:
            # The session is shared with the caller, which may hold staged but
            # uncommitted work (e.g. a just-flushed audit record). Run the
            # archival inside a SAVEPOINT so a failure rolls back only the
            # archival — a session-level rollback() here would silently
            # discard the caller's staged work as well.
            async with self.db.begin_nested():
                result = await self.db.execute(
                    update(NotificationLog)
                    .where(NotificationLog.organization_id == str(organization_id))
                    .where(NotificationLog.channel == NotificationChannel.IN_APP)
                    .where(NotificationLog.category == category)
                    .where(
                        or_(
                            NotificationLog.expires_at.is_(None),
                            NotificationLog.expires_at > now,
                        )
                    )
                    .where(
                        NotificationLog.notification_metadata[resource_key].as_string()
                        == str(resource_id)
                    )
                    .values(
                        expires_at=now,
                        read=True,
                        read_at=func.coalesce(NotificationLog.read_at, now),
                    )
                )
                matched = rows_affected(result) or 0
        except Exception:
            logger.exception(
                "Failed to archive %s notification for %s=%s",
                category,
                resource_key,
                resource_id,
            )
            return 0
        if matched > 0 and commit:
            try:
                await self.db.commit()
            except Exception:
                logger.exception(
                    "Failed to commit archival of %s notification for %s=%s",
                    category,
                    resource_key,
                    resource_id,
                )
                # A failed commit has already lost the transaction; rollback
                # only resets the session so the caller can keep using it.
                await self.db.rollback()
                return 0
        return matched

    async def mark_all_user_notifications_read(
        self, organization_id: UUID | str, user_id: UUID | str
    ) -> int:
        """Mark all unread in-app notifications as read for a user.

        Returns the number of notifications marked as read.
        """
        result = await self.db.execute(
            update(NotificationLog)
            .where(NotificationLog.organization_id == str(organization_id))
            .where(NotificationLog.recipient_id == str(user_id))
            .where(NotificationLog.channel == NotificationChannel.IN_APP)
            .where(NotificationLog.read.is_(False))
            .values(read=True, read_at=datetime.now(timezone.utc))
            .execution_options(synchronize_session=False)
        )
        await self.db.commit()
        return rows_affected(result) or 0

    async def mark_all_logs_read(
        self,
        organization_id: UUID | str,
        recipient_id: Optional[UUID | str] = None,
        *,
        hide_clearance: bool = False,
    ) -> int:
        """Mark unread notification logs as read.

        ``recipient_id`` restricts the write to that member's own logs, which
        is what the Send Log's "Mark all as read" does — it must clear exactly
        the rows the tab showed. Omitting it keeps the org-wide sweep, gated
        on ``notifications.manage``, less the rows ``hide_clearance`` left out
        of the list (see :meth:`get_logs`).

        Unlike :meth:`mark_all_user_notifications_read` this covers every
        channel, not just in-app: an email row carries a ``read`` flag too and
        would otherwise stay unread behind a button that claimed to clear it.

        Returns the number of logs marked as read.
        """
        # One UPDATE: the org-wide sweep can match every row the department
        # has ever sent, which is not a set to load into the session.
        statement = (
            update(NotificationLog)
            .where(NotificationLog.organization_id == str(organization_id))
            .where(NotificationLog.read.is_(False))
        )
        if recipient_id is not None:
            statement = statement.where(
                NotificationLog.recipient_id == str(recipient_id)
            )
        elif hide_clearance:
            statement = statement.where(
                not_a_clearance_message(NotificationLog.category)
            )
        result = await self.db.execute(
            statement.values(
                read=True, read_at=datetime.now(timezone.utc)
            ).execution_options(synchronize_session=False)
        )
        await self.db.commit()
        return rows_affected(result) or 0

    async def mark_as_read(
        self,
        log_id: UUID,
        organization_id: UUID | str,
        user_id: UUID | str | None = None,
    ) -> Tuple[Optional[NotificationLog], Optional[str]]:
        """Mark a notification as read.

        When ``user_id`` is provided the lookup is additionally scoped to the
        owning recipient. The self-service ``/my/`` route passes it to prevent
        an IDOR where any authenticated member could mark another member's
        notification as read by guessing its log_id. The privileged
        org-management route omits it (org-wide scope).
        """
        try:
            query = (
                select(NotificationLog)
                .where(NotificationLog.id == str(log_id))
                .where(NotificationLog.organization_id == str(organization_id))
            )
            if user_id is not None:
                query = query.where(NotificationLog.recipient_id == str(user_id))
            result = await self.db.execute(query)
            log = result.scalar_one_or_none()
            if not log:
                return None, "Notification not found"

            log.read = True
            log.read_at = datetime.now(timezone.utc)

            await self.db.commit()
            await self.db.refresh(log)
            return log, None
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

    async def toggle_pin(
        self,
        log_id: UUID,
        organization_id: UUID | str,
        user_id: UUID | str,
        pinned: bool,
    ) -> Tuple[Optional[NotificationLog], Optional[str]]:
        """Pin or unpin a notification for the current user."""
        try:
            result = await self.db.execute(
                select(NotificationLog)
                .where(NotificationLog.id == str(log_id))
                .where(NotificationLog.organization_id == str(organization_id))
                .where(NotificationLog.recipient_id == str(user_id))
                .where(NotificationLog.channel == NotificationChannel.IN_APP)
            )
            log = result.scalar_one_or_none()
            if not log:
                return None, "Notification not found"

            log.pinned = pinned
            await self.db.commit()
            await self.db.refresh(log)
            return log, None
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

    # ============================================
    # Summary & Reporting
    # ============================================

    async def get_summary(self, organization_id: UUID | str) -> Dict[str, Any]:
        """Get notifications summary statistics"""
        # Total rules
        total_result = await self.db.execute(
            select(func.count(NotificationRule.id)).where(
                NotificationRule.organization_id == str(organization_id)
            )
        )
        total_rules = total_result.scalar() or 0

        # Active rules
        active_result = await self.db.execute(
            select(func.count(NotificationRule.id))
            .where(NotificationRule.organization_id == str(organization_id))
            .where(NotificationRule.enabled.is_(True))
        )
        active_rules = active_result.scalar() or 0

        # Emails sent this month
        # The month is the department's: bounded at its local midnight, not
        # UTC's, so the first evening's sends are not filed under last month.
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        month_start = local_day_start_utc(today_in(tz).replace(day=1), tz)
        email_result = await self.db.execute(
            select(func.sum(MessageHistory.recipient_count))
            .where(MessageHistory.organization_id == str(organization_id))
            .where(MessageHistory.status == MessageHistoryStatus.SENT)
            .where(MessageHistory.sent_at >= month_start)
        )
        emails_this_month = int(email_result.scalar() or 0)

        # Everything else this month. The screen adds the two together, so an
        # email's own row in the notification log must not be counted again.
        total_notif_result = await self.db.execute(
            select(func.count(NotificationLog.id))
            .where(NotificationLog.organization_id == str(organization_id))
            .where(NotificationLog.channel != NotificationChannel.EMAIL)
            .where(NotificationLog.sent_at >= month_start)
        )
        notifications_this_month = total_notif_result.scalar() or 0

        return {
            "total_rules": total_rules,
            "active_rules": active_rules,
            "emails_sent_this_month": emails_this_month,
            "notifications_sent_this_month": notifications_this_month,
        }
