"""
Department Messaging Service

Business logic for internal department messages/announcements.
Handles creation, targeting, delivery, and read tracking.
"""

from datetime import datetime, timezone
from typing import AbstractSet, Any, Dict, List, Mapping, Optional, Set, Tuple

from sqlalchemy import and_, desc, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.utils import generate_uuid, safe_error_detail
from app.models.notification import (
    DepartmentMessage,
    DepartmentMessageDelivery,
    DepartmentMessageRecipient,
    MessagePriority,
    MessageTargetType,
    NotificationChannel,
    NotificationLog,
)
from app.models.user import Role, User, UserStatus
from app.services.message_delivery_service import (
    ACK_SETTLED_REASON,
    MESSAGE_CATEGORY,
    THROTTLED_REASON,
    UNREACHABLE_REASON,
    ack_email_channel,
    ack_request_subject,
    ack_request_text,
)
from app.utils.held_positions import held_position_ids, rank_position_ids
from app.utils.member_names import format_display_name
from app.utils.membership import MemberStatus, ladder_status
from app.utils.model_updates import reject_null_for_required
from app.utils.sql_results import rows_affected
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

# Statuses spelled the same on the account and on the membership ladder (see
# the module docstring of app/models/user.py). A department means the ladder
# when it targets "probationary members" or "retired members". A retired one is a
# Life member with the Retired mark, whose account stays active. A new member is
# added at ladder status probationary with an active account, so matching the
# account status alone missed every probie added the usual way. The account
# status still counts, so a member an admin set to probationary through
# "Change status" keeps receiving these messages.
LADDER_TARGETABLE_STATUSES = frozenset(
    {MemberStatus.PROBATIONARY, MemberStatus.RETIRED}
)


def _as_utc(value: Optional[datetime]) -> Optional[datetime]:
    """Return a timezone-aware UTC datetime, treating naive values as UTC."""
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _validate_expiry(
    expires_at: Optional[datetime], scheduled_at: Optional[datetime], now: datetime
) -> None:
    """Validate an expiry against the message's effective publication time."""
    if expires_at is None:
        return
    if scheduled_at is not None:
        if expires_at <= scheduled_at:
            raise ValueError("The expiry time must be later than the scheduled time")
    elif expires_at <= now:
        raise ValueError("The expiry time must be in the future")


# Reasons the delivery code itself writes, shown as they are. Anything else
# is an exception's text from a provider or driver, which can carry hostnames
# and internals, so the report says only that the send did not go through.
_PLAIN_DELIVERY_REASONS = frozenset(
    {
        THROTTLED_REASON,
        UNREACHABLE_REASON,
        ACK_SETTLED_REASON,
        "email reported not sent",
        "sms reported 0 sent",
        "Message is no longer active; delivery abandoned",
        "Recipient is no longer in the message audience",
    }
)


def _delivery_state(delivery: DepartmentMessageDelivery) -> Dict[str, Any]:
    """One channel's delivery outcome for the acknowledgment report (MSG-12)."""
    next_attempt_at = _as_utc(delivery.next_attempt_at)
    delivered_at = _as_utc(delivery.delivered_at)
    error = delivery.error
    if error and error not in _PLAIN_DELIVERY_REASONS:
        error = "The provider refused the message or could not be reached"
    return {
        "status": delivery.status,
        "attempts": delivery.attempt_count or 1,
        "next_attempt_at": next_attempt_at.isoformat() if next_attempt_at else None,
        "delivered_at": delivered_at.isoformat() if delivered_at else None,
        "error": error,
    }


async def release_role_from_messages(
    db: AsyncSession, organization_id: str, role_id: str, role_name: Optional[str]
) -> int:
    """Take a role about to be deleted out of every message that targets it.

    Called by RoleService.delete_role, in its transaction. Left behind, the id
    reaches nobody — no member can hold a deleted role — and the message's
    next edit re-sends it and is refused as targeting a role outside the
    organization. The role's name goes too: legacy rows target by name, and a
    role later created under the same name must not inherit this audience.
    Returns how many messages were changed.
    """
    gone = {str(role_id)}
    if role_name:
        gone.add(role_name)
    messages = (
        (
            await db.execute(
                select(DepartmentMessage)
                .where(
                    DepartmentMessage.organization_id == str(organization_id),
                    DepartmentMessage.target_roles.is_not(None),
                )
                .with_for_update()
            )
        )
        .scalars()
        .all()
    )
    changed = 0
    for message in messages:
        current = message.target_roles or []
        kept = [r for r in current if str(r) not in gone]
        if len(kept) != len(current):
            # A new list rather than an in-place edit: a plain JSON column does
            # not notice a mutated list (CLAUDE.md pitfall #12).
            message.target_roles = kept
            changed += 1
    return changed


def _stored_audience(message: DepartmentMessage) -> tuple:
    """A message's audience as stored, in a form two snapshots compare on."""
    target_type = getattr(message, "target_type", None)
    return (
        getattr(target_type, "value", target_type),
        tuple(sorted(getattr(message, "target_roles", None) or [])),
        tuple(sorted(getattr(message, "target_statuses", None) or [])),
        tuple(sorted(getattr(message, "target_member_ids", None) or [])),
    )


class AudienceError(ValueError):
    """A message audience refused by ``_validate_targeting``.

    Carries the request field at fault so the endpoint can answer with a field
    error, and the edit form can save the rest of the edit while flagging the
    audience, rather than refusing a title fix over recipients who are gone.
    """

    def __init__(self, message: str, field: str):
        super().__init__(message)
        self.field = field


class AudienceRefusal(str):
    """``update_message``'s error text for a refused audience, with its field."""

    field: str

    def __new__(cls, message: str, field: str) -> "AudienceRefusal":
        refusal = super().__new__(cls, message)
        refusal.field = field
        return refusal


class MessagingService:
    """Service for department internal messaging"""

    def __init__(self, db: AsyncSession):
        self.db = db

    # ============================================
    # Message CRUD
    # ============================================

    async def create_message(
        self,
        organization_id: str,
        posted_by: str,
        title: str,
        body: str,
        priority: str = "normal",
        target_type: str = "all",
        target_roles: Optional[List[str]] = None,
        target_statuses: Optional[List[str]] = None,
        target_member_ids: Optional[List[str]] = None,
        is_pinned: bool = False,
        is_persistent: bool = False,
        requires_acknowledgment: bool = False,
        expires_at: Optional[datetime] = None,
        scheduled_at: Optional[datetime] = None,
    ) -> Tuple[Optional[DepartmentMessage], Optional[str]]:
        """Create a new department message.

        Only a *future* scheduled_at defers the message; a missing or past value
        means "publish now" and is stored as NULL, so callers can treat
        scheduled_at is None as "live immediately".
        """
        try:
            await self._validate_targeting(
                organization_id,
                target_type,
                target_member_ids,
                target_roles,
                target_statuses,
                posted_by,
            )
            target_roles, target_statuses, target_member_ids = self._audience_for_type(
                target_type, target_roles, target_statuses, target_member_ids
            )
            now = datetime.now(timezone.utc)
            scheduled_at = _as_utc(scheduled_at)
            expires_at = _as_utc(expires_at)
            effective_scheduled = (
                scheduled_at if (scheduled_at and scheduled_at > now) else None
            )
            _validate_expiry(expires_at, effective_scheduled, now)
            message = DepartmentMessage(
                id=generate_uuid(),
                organization_id=organization_id,
                title=title,
                body=body,
                priority=MessagePriority(priority),
                target_type=MessageTargetType(target_type),
                target_roles=target_roles,
                target_statuses=target_statuses,
                target_member_ids=target_member_ids,
                is_pinned=is_pinned,
                is_active=True,
                is_persistent=is_persistent,
                requires_acknowledgment=requires_acknowledgment,
                posted_by=posted_by,
                expires_at=expires_at,
                scheduled_at=effective_scheduled,
            )
            self.db.add(message)
            if effective_scheduled is None:
                await self.materialize_recipients(message)
            await self.db.commit()
            await self.db.refresh(message)
            return message, None
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

    async def get_messages(
        self,
        organization_id: str,
        include_inactive: bool = False,
        include_deleted: bool = False,
        search: Optional[str] = None,
        priority: Optional[str] = None,
        skip: int = 0,
        limit: int = 50,
    ) -> Tuple[List[DepartmentMessage], int]:
        """Get all messages for admin management.

        Soft-deleted messages (deleted_at set) are hidden by default so a
        "deleted" message does not reappear in the admin list, while its
        read/acknowledgment records are preserved in the database. Supports a
        title/body search and a priority filter, applied to both the page and
        its total count.
        """

        def _apply_filters(q):
            if not include_inactive:
                q = q.where(DepartmentMessage.is_active.is_(True))
            if not include_deleted:
                q = q.where(DepartmentMessage.deleted_at.is_(None))
            if search and search.strip():
                pattern = like_pattern(search.strip())
                q = q.where(
                    or_(
                        DepartmentMessage.title.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                        DepartmentMessage.body.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    )
                )
            if priority:
                q = q.where(DepartmentMessage.priority == MessagePriority(priority))
            return q

        query = _apply_filters(
            select(DepartmentMessage).where(
                DepartmentMessage.organization_id == organization_id
            )
        )
        count_q = _apply_filters(
            select(func.count(DepartmentMessage.id)).where(
                DepartmentMessage.organization_id == organization_id
            )
        )

        total_result = await self.db.execute(count_q)
        total = total_result.scalar() or 0

        query = (
            query.order_by(
                desc(DepartmentMessage.is_pinned),
                desc(DepartmentMessage.created_at),
                desc(DepartmentMessage.id),
            )
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(query)
        messages = list(result.scalars().all())
        return messages, total

    async def get_message_by_id(
        self, message_id: str, organization_id: str
    ) -> Optional[DepartmentMessage]:
        """Get a single message by ID"""
        result = await self.db.execute(
            select(DepartmentMessage).where(
                DepartmentMessage.id == message_id,
                DepartmentMessage.organization_id == organization_id,
            )
        )
        department_message: Optional[DepartmentMessage] = result.scalar_one_or_none()
        return department_message

    async def update_message(
        self, message_id: str, organization_id: str, updates: Dict[str, Any]
    ) -> Tuple[Optional[DepartmentMessage], Optional[str]]:
        """Update a message.

        Rescheduling is only allowed for a message that is still pending
        (scheduled_at in the future). A message whose scheduled_at is NULL has
        already been published/escalated, and moving it back to a future time
        would make the publish task escalate it a second time, so that is
        rejected.

        ``ask_again`` in *updates* is the editor's request that everyone
        acknowledge the message afresh (MSG2-16); it is not a field of the
        message. Without it an acknowledgment survives any edit.
        """
        try:
            updates = dict(updates)
            ask_again = bool(updates.pop("ask_again", False))
            message = await self.get_message_by_id(message_id, organization_id)
            if not message or message.deleted_at is not None:
                return None, "Message not found"

            now = datetime.now(timezone.utc)
            was_pending = _as_utc(message.scheduled_at) is not None
            if "scheduled_at" in updates:
                updates["scheduled_at"] = _as_utc(updates["scheduled_at"])
            if "expires_at" in updates:
                updates["expires_at"] = _as_utc(updates["expires_at"])

            new_sched = updates.get("scheduled_at")
            if new_sched is not None and message.scheduled_at is None:
                if new_sched > now:
                    return (
                        None,
                        "Cannot reschedule a message that has already been "
                        "published",
                    )
                # A past/current value here would leave scheduled_at non-null
                # on an already-published message, making the next publish
                # sweep (run_publish_scheduled_messages) treat it as newly
                # due and deliver it a second time. Collapse it the same way
                # create_message does, so this is a no-op rather than a
                # re-trigger.
                updates["scheduled_at"] = None

            effective_schedule = (
                updates.get("scheduled_at")
                if "scheduled_at" in updates
                else _as_utc(message.scheduled_at)
            )
            effective_expiry = (
                updates.get("expires_at")
                if "expires_at" in updates
                else _as_utc(getattr(message, "expires_at", None))
            )
            if {"expires_at", "scheduled_at"}.intersection(updates):
                _validate_expiry(effective_expiry, effective_schedule, now)

            audience_fields = {
                "target_type",
                "target_member_ids",
                "target_roles",
                "target_statuses",
            }
            # Publishing a pending message now materializes its recipients, so
            # its stored audience is checked even when the edit leaves it
            # alone: a member deleted since it was scheduled could otherwise
            # leave it published to nobody, reported as a success.
            publishing = (
                was_pending
                and "scheduled_at" in updates
                and updates["scheduled_at"] is None
            )
            # True when the request repeats the stored audience and the only
            # change is dropping ids whose rows are gone. That is cleanup, not
            # an author's audience edit, so it must not re-resolve recipients
            # against today's roster: doing so revoked the inbox rows of
            # members still selected but on leave, over a title fix.
            cleanup_only = False
            if audience_fields.intersection(updates) or publishing:
                effective_target_type = updates.get("target_type", message.target_type)
                effective_member_ids = updates.get(
                    "target_member_ids", message.target_member_ids
                )
                effective_roles = updates.get("target_roles", message.target_roles)
                effective_statuses = updates.get(
                    "target_statuses", message.target_statuses
                )
                requested = self._audience_for_type(
                    effective_target_type,
                    effective_roles,
                    effective_statuses,
                    effective_member_ids,
                )
                requested_type = getattr(
                    effective_target_type, "value", effective_target_type
                )
                cleanup_only = (
                    requested_type,
                    *(tuple(sorted(part or [])) for part in requested),
                ) == _stored_audience(message)
                effective_member_ids, effective_roles = (
                    await self._drop_vanished_stored_targets(
                        organization_id,
                        message,
                        effective_target_type,
                        effective_member_ids,
                        effective_roles,
                    )
                )
                await self._validate_targeting(
                    organization_id,
                    effective_target_type,
                    effective_member_ids,
                    effective_roles,
                    effective_statuses,
                    message.posted_by,
                )
                roles, statuses, member_ids = self._audience_for_type(
                    effective_target_type,
                    effective_roles,
                    effective_statuses,
                    effective_member_ids,
                )
                updates.update(
                    target_roles=roles,
                    target_statuses=statuses,
                    target_member_ids=member_ids,
                )

            expiry_before = _as_utc(message.expires_at)
            allowed_fields = {
                "title",
                "body",
                "priority",
                "target_type",
                "target_roles",
                "target_statuses",
                "target_member_ids",
                "is_pinned",
                "is_active",
                "is_persistent",
                "requires_acknowledgment",
                "expires_at",
                "scheduled_at",
            }
            reject_null_for_required(
                message, {k: v for k, v in updates.items() if k in allowed_fields}
            )
            audience_before = _stored_audience(message)
            acknowledgment_was_required = bool(message.requires_acknowledgment)
            for key, value in updates.items():
                if key in allowed_fields:
                    if key == "priority":
                        value = MessagePriority(value)
                    elif key == "target_type":
                        value = MessageTargetType(value)
                    setattr(message, key, value)

            if not message.is_active:
                await self._withdraw_bell_notices(message)
            elif _as_utc(message.expires_at) != expiry_before:
                await self._move_bell_expiry(message, expiry_before)

            # The stored audience, compared — not the keys present. The edit
            # form sends every targeting field on every save, so a typo fix on
            # a published message re-resolved its audience against today's
            # roster: newcomers were added and emailed, departed members lost
            # an unread row (MSG2-10).
            audience_changed = (
                _stored_audience(message) != audience_before and not cleanup_only
            )
            published_by_update = was_pending and message.scheduled_at is None
            newly_targeted: Set[str] = set()
            if published_by_update:
                await self.materialize_recipients(message)
            elif audience_changed and message.scheduled_at is None:
                newly_targeted = await self.reconcile_recipients(message)
            elif cleanup_only and message.scheduled_at is None:
                # Only the dropped ids lose their rows; everyone still
                # selected keeps theirs, whatever today's roster says.
                dropped = set(audience_before[3]) - set(_stored_audience(message)[3])
                await self._retire_recipients(message, dropped)

            if ask_again and not message.requires_acknowledgment:
                raise ValueError(
                    "Members can only be asked again when the message requires "
                    "acknowledgment"
                )
            ack_requested = (
                bool(message.requires_acknowledgment)
                and (ask_again or not acknowledgment_was_required)
                and not was_pending
                and self._is_live(message, now)
            )
            if ask_again and not was_pending and not ack_requested:
                raise ValueError(
                    "This message is no longer shown to members, so they cannot "
                    "be asked to acknowledge it again"
                )
            if ack_requested:
                await self._request_acknowledgment(
                    message, afresh=ask_again, being_told=newly_targeted
                )
            message._ack_requested = ack_requested

            # The endpoint uses these transient flags to enqueue the same
            # channel fan-out as a scheduler publication without persisting
            # extra state. `_newly_targeted` is the narrower case: the message
            # was already published, and only the members just added to its
            # audience still need telling.
            message._published_by_update = published_by_update
            message._newly_targeted = newly_targeted

            await self.db.commit()
            await self.db.refresh(message)
            return message, None
        except AudienceError as e:
            await self.db.rollback()
            return None, AudienceRefusal(str(e), e.field)
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

    @staticmethod
    def _is_live(message: DepartmentMessage, now: datetime) -> bool:
        expires_at = _as_utc(message.expires_at)
        return (
            bool(message.is_active)
            and message.deleted_at is None
            and message.scheduled_at is None
            and (expires_at is None or expires_at > now)
        )

    async def _request_acknowledgment(
        self, message: DepartmentMessage, *, afresh: bool, being_told: Set[str]
    ) -> None:
        """Tell the audience a published message needs acknowledging (MSG2-16).

        ``afresh`` sets aside every acknowledgment already given, keeping it as
        ``previous_acknowledged_at``; otherwise members who have acknowledged
        owe nothing and are not told. ``being_told`` are members this edit just
        added, who get the message itself.

        The bell notice and each email's delivery row are written in the edit's
        own transaction, so a request cannot be saved without them. The emails
        go out after the response, or from the retry task if that never runs.
        """
        result = await self.db.execute(
            select(DepartmentMessageRecipient)
            .where(
                DepartmentMessageRecipient.message_id == message.id,
                DepartmentMessageRecipient.organization_id
                == str(message.organization_id),
            )
            .with_for_update()
        )
        owing = []
        for row in result.scalars().all():
            if afresh and row.acknowledged_at is not None:
                # From a member taken out of the audience too: should they come
                # back, the acknowledgment was of the earlier wording.
                row.previous_acknowledged_at = row.acknowledged_at
                row.acknowledged_at = None
            if row.revoked_at is not None or row.acknowledged_at is not None:
                continue
            row.cleared_at = None
            if str(row.user_id) not in being_told:
                owing.append(str(row.user_id))

        message.ack_requests = (message.ack_requests or 0) + 1
        channel = ack_email_channel(message.ack_requests)
        # Whole seconds: the column rounds, and a time rounded up would not be
        # due yet when the emails go out moments from now.
        now = datetime.now(timezone.utc).replace(microsecond=0)
        # The audience's rows can outlive an account's active days.
        targeted = {
            str(user.id)
            for user in await self._targeted_users(
                message, str(message.organization_id)
            )
        }
        for user_id in owing:
            if user_id not in targeted:
                continue
            self.db.add(
                NotificationLog(
                    id=generate_uuid(),
                    organization_id=str(message.organization_id),
                    recipient_id=user_id,
                    channel=NotificationChannel.IN_APP,
                    category=MESSAGE_CATEGORY,
                    subject=ack_request_subject(message.title),
                    message=ack_request_text(afresh),
                    action_url=f"/messages/{message.id}",
                    delivered=True,
                    expires_at=message.expires_at,
                    notification_metadata={
                        "message_id": message.id,
                        "priority": message.priority.value,
                        "requires_acknowledgment": True,
                    },
                )
            )
            self.db.add(
                DepartmentMessageDelivery(
                    id=generate_uuid(),
                    message_id=message.id,
                    recipient_id=user_id,
                    channel=channel,
                    # Due now, with no attempt made: the sender claims it as it
                    # would a retry.
                    status="retrying",
                    attempt_count=0,
                    next_attempt_at=now,
                    idempotency_key=(
                        f"department-message:{message.id}:{user_id}:{channel}"
                    ),
                )
            )

    async def sync_standing_audience(self, message: DepartmentMessage) -> Set[str]:
        """Bring a standing notice's audience in line with today's roster.

        A message kept in the inbox after it is read follows the roster
        (MSG2-14): a member who joins receives it and one who leaves stops
        owing it. Any other message keeps the audience it was published to.
        Returns the members added, for the caller to notify.
        """
        if not message.is_persistent or not self._is_live(
            message, datetime.now(timezone.utc)
        ):
            return set()
        return await self.reconcile_recipients(message)

    async def clear_message(
        self, message_id: str, user_id: str, organization_id: str
    ) -> Tuple[bool, Optional[str]]:
        """Take a standing message off this member's own dashboard (MSG2-14)."""
        try:
            message = await self._visible_message_or_none(
                message_id, user_id, organization_id
            )
            if not message:
                return False, "Message not found"
            record = (
                await self.db.execute(
                    select(DepartmentMessageRecipient)
                    .where(
                        DepartmentMessageRecipient.message_id == message_id,
                        DepartmentMessageRecipient.user_id == user_id,
                        DepartmentMessageRecipient.organization_id == organization_id,
                    )
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            ).scalar_one_or_none()
            if record is None:
                return False, "Message not found"
            if message.requires_acknowledgment and record.acknowledged_at is None:
                return False, "Acknowledge this message before you clear it"
            now = datetime.now(timezone.utc)
            if record.cleared_at is None:
                record.cleared_at = now
            if record.read_at is None:
                record.read_at = now
            await self._mark_message_notification_read(
                message_id, user_id, organization_id
            )
            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, safe_error_detail(e)

    async def delete_message(
        self, message_id: str, organization_id: str
    ) -> Tuple[bool, Optional[str]]:
        """Soft-delete a message.

        Sets deleted_at and deactivates the message instead of issuing a hard
        DELETE. A hard delete would cascade-remove the DepartmentMessageRecipient
        rows, destroying the record of who read/acknowledged the message — which
        is treated as compliance evidence. Soft delete keeps that history intact.
        """
        try:
            message = await self.get_message_by_id(message_id, organization_id)
            if not message or message.deleted_at is not None:
                return False, "Message not found"
            message.deleted_at = datetime.now(timezone.utc)
            message.is_active = False
            await self._withdraw_bell_notices(message)
            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, safe_error_detail(e)

    # ============================================
    # Inbox — Messages for the Current User
    # ============================================

    async def get_inbox(
        self,
        organization_id: str,
        user_id: str,
        include_read: bool = True,
        skip: int = 0,
        limit: int = 20,
    ) -> List[Dict[str, Any]]:
        """
        Get messages visible to the current user based on targeting rules.
        Returns messages enriched with read/acknowledged status.
        """
        now = datetime.now(timezone.utc)

        query = (
            select(DepartmentMessage, DepartmentMessageRecipient)
            .join(
                DepartmentMessageRecipient,
                DepartmentMessageRecipient.message_id == DepartmentMessage.id,
            )
            .where(
                DepartmentMessageRecipient.organization_id == organization_id,
                DepartmentMessageRecipient.user_id == user_id,
                # A row kept only as a receipt after the author narrowed the
                # audience is evidence, not access.
                DepartmentMessageRecipient.revoked_at.is_(None),
                DepartmentMessage.organization_id == organization_id,
                DepartmentMessage.is_active.is_(True),
                DepartmentMessage.deleted_at.is_(None),
            )
        )
        # Exclude expired
        query = query.where(
            or_(
                DepartmentMessage.expires_at.is_(None),
                DepartmentMessage.expires_at > now,
            )
        )
        # Exclude messages scheduled to publish in the future
        query = query.where(
            or_(
                DepartmentMessage.scheduled_at.is_(None),
                DepartmentMessage.scheduled_at <= now,
            )
        )
        if not include_read:
            query = query.where(
                or_(
                    # Until this member clears it from their own dashboard.
                    and_(
                        DepartmentMessage.is_persistent.is_(True),
                        DepartmentMessageRecipient.cleared_at.is_(None),
                    ),
                    and_(
                        DepartmentMessage.requires_acknowledgment.is_(True),
                        DepartmentMessageRecipient.acknowledged_at.is_(None),
                    ),
                    and_(
                        DepartmentMessage.requires_acknowledgment.is_(False),
                        DepartmentMessageRecipient.read_at.is_(None),
                    ),
                )
            )
        query = (
            query.order_by(
                desc(DepartmentMessage.is_pinned),
                desc(DepartmentMessage.is_persistent),
                desc(DepartmentMessageRecipient.created_at),
                desc(DepartmentMessage.id),
            )
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        enriched = [
            self._inbox_entry(msg, recipient) for msg, recipient in result.all()
        ]

        await self._attach_author_names(enriched, organization_id)

        return enriched

    async def get_inbox_message(
        self, organization_id: str, user_id: str, message_id: str
    ) -> Optional[Dict[str, Any]]:
        """Get a single inbox message, or None when it is not the caller's.

        Backs the member-facing message detail screen. Visibility runs through
        the same fail-closed gate as read/acknowledge, so a member cannot open
        a message by id that the inbox list would not have shown them.
        """
        message = await self._visible_message_or_none(
            message_id, user_id, organization_id
        )
        if not message:
            return None

        read_result = await self.db.execute(
            select(DepartmentMessageRecipient).where(
                DepartmentMessageRecipient.message_id == message.id,
                DepartmentMessageRecipient.user_id == user_id,
                DepartmentMessageRecipient.organization_id == organization_id,
            )
        )
        entry = self._inbox_entry(message, read_result.scalar_one_or_none())
        await self._attach_author_names([entry], organization_id)
        return entry

    @staticmethod
    def _inbox_entry(
        msg: DepartmentMessage, read_record: Optional[DepartmentMessageRecipient]
    ) -> Dict[str, Any]:
        """Shape one message + the caller's read record into an inbox entry.

        ``created_at`` is when the message reached this member, which their
        recipient row records. A message written on the 1st and scheduled for
        the 20th is news on the 20th.

        author_name is left None for _attach_author_names to fill, so callers
        resolve author names in one query rather than per message.
        """
        received_at = (read_record and read_record.created_at) or msg.created_at
        return {
            "id": msg.id,
            "title": msg.title,
            "body": msg.body,
            "priority": (
                msg.priority.value
                if hasattr(msg.priority, "value")
                else str(msg.priority)
            ),
            "target_type": (
                msg.target_type.value
                if hasattr(msg.target_type, "value")
                else str(msg.target_type)
            ),
            "is_pinned": msg.is_pinned,
            "is_persistent": msg.is_persistent,
            "requires_acknowledgment": msg.requires_acknowledgment,
            "posted_by": msg.posted_by,
            "author_name": None,
            "created_at": received_at.isoformat() if received_at else None,
            "expires_at": (msg.expires_at.isoformat() if msg.expires_at else None),
            "is_read": bool(read_record and read_record.read_at is not None),
            "read_at": (
                read_record.read_at.isoformat()
                if read_record and read_record.read_at
                else None
            ),
            "is_acknowledged": (
                read_record.acknowledged_at is not None if read_record else False
            ),
            "acknowledged_at": (
                read_record.acknowledged_at.isoformat()
                if read_record and read_record.acknowledged_at
                else None
            ),
        }

    async def _attach_author_names(
        self, entries: List[Dict[str, Any]], organization_id: str
    ) -> None:
        """Fill author_name on inbox entries in place, in a single query."""
        author_ids = list({m["posted_by"] for m in entries if m["posted_by"]})
        if not author_ids:
            return
        authors_result = await self.db.execute(
            select(User.id, User.first_name, User.last_name, User.preferred_name).where(
                User.id.in_(author_ids),
                User.organization_id == organization_id,
            )
        )
        author_map = {
            row.id: (
                format_display_name(row.first_name, row.last_name, row.preferred_name)
                or "Unknown"
            )
            for row in authors_result.all()
        }
        for m in entries:
            if m["posted_by"]:
                m["author_name"] = author_map.get(m["posted_by"], "Unknown")

    async def get_unread_count(self, organization_id: str, user_id: str) -> int:
        """Get count of unresolved (pending) messages for a user.

        Loads only the id + targeting/flag columns needed to evaluate
        visibility — never the message body — so the dashboard badge stays
        cheap. A message counts as pending until it is acknowledged (when it
        requires acknowledgment) or otherwise read, so a message that requires
        acknowledgment is not cleared from the count merely by being opened.
        """
        now = datetime.now(timezone.utc)
        query = (
            select(func.count(DepartmentMessageRecipient.id))
            .join(
                DepartmentMessage,
                DepartmentMessage.id == DepartmentMessageRecipient.message_id,
            )
            .where(
                DepartmentMessageRecipient.organization_id == organization_id,
                DepartmentMessageRecipient.user_id == user_id,
                DepartmentMessageRecipient.revoked_at.is_(None),
                DepartmentMessage.organization_id == organization_id,
                DepartmentMessage.is_active.is_(True),
                DepartmentMessage.deleted_at.is_(None),
            )
            .where(
                or_(
                    DepartmentMessage.expires_at.is_(None),
                    DepartmentMessage.expires_at > now,
                )
            )
            .where(
                or_(
                    DepartmentMessage.scheduled_at.is_(None),
                    DepartmentMessage.scheduled_at <= now,
                )
            )
            .where(
                or_(
                    and_(
                        DepartmentMessage.requires_acknowledgment.is_(True),
                        DepartmentMessageRecipient.acknowledged_at.is_(None),
                    ),
                    and_(
                        DepartmentMessage.requires_acknowledgment.is_(False),
                        DepartmentMessageRecipient.read_at.is_(None),
                    ),
                )
            )
        )
        result = await self.db.execute(query)
        return result.scalar() or 0

    async def materialize_recipients(self, message: DepartmentMessage) -> int:
        """Persist the audience at publish time so inbox reads are pure SQL."""
        users = await self._targeted_users(message, str(message.organization_id))
        for user in users:
            self.db.add(
                DepartmentMessageRecipient(
                    id=generate_uuid(),
                    message_id=message.id,
                    user_id=str(user.id),
                    organization_id=str(message.organization_id),
                )
            )
        return len(users)

    @staticmethod
    def _has_receipt(row: DepartmentMessageRecipient) -> bool:
        return (
            row.read_at is not None
            or row.acknowledged_at is not None
            or row.previous_acknowledged_at is not None
        )

    async def _retire_recipients(
        self, message: DepartmentMessage, user_ids: Set[str]
    ) -> None:
        """Take the message away from ``user_ids``, keeping receipts as evidence.

        The same rule ``reconcile_recipients`` applies to a member dropped from
        the audience: a row with no read or acknowledgment is deleted, and one
        with a receipt is revoked, so it stops counting as owed or granting
        access without losing the record.
        """
        if not user_ids:
            return
        result = await self.db.execute(
            select(DepartmentMessageRecipient).where(
                DepartmentMessageRecipient.message_id == message.id,
                DepartmentMessageRecipient.organization_id
                == str(message.organization_id),
                DepartmentMessageRecipient.user_id.in_(sorted(user_ids)),
            )
        )
        await self._withdraw_bell_notices(message, user_ids)
        now = datetime.now(timezone.utc)
        for row in result.scalars().all():
            if not self._has_receipt(row):
                await self.db.delete(row)
            elif row.revoked_at is None:
                row.revoked_at = now

    async def reconcile_recipients(self, message: DepartmentMessage) -> Set[str]:
        """Rebuild a live audience while retaining resolution for members kept.

        Returns the ids added by this pass. Widening a published message's
        audience used to add the rows and stop there: no email, no bell, no
        SMS. The newly-targeted members then showed in the acknowledgment
        report as owing an acknowledgment, and counted against
        ``total_targeted``, for a notice that had never reached them by the
        channel of record — visible only if they happened to open the in-app
        inbox. The caller uses this to deliver to exactly those members.
        """
        users = await self._targeted_users(message, str(message.organization_id))
        targeted = {str(user.id) for user in users}
        result = await self.db.execute(
            select(DepartmentMessageRecipient).where(
                DepartmentMessageRecipient.message_id == message.id,
                DepartmentMessageRecipient.organization_id
                == str(message.organization_id),
            )
        )
        existing = {str(row.user_id): row for row in result.scalars().all()}
        added = targeted - existing.keys()
        now = datetime.now(timezone.utc)
        for user_id in added:
            self.db.add(
                DepartmentMessageRecipient(
                    id=generate_uuid(),
                    message_id=message.id,
                    user_id=user_id,
                    organization_id=str(message.organization_id),
                )
            )
        removed = existing.keys() - targeted
        if removed:
            await self._withdraw_bell_notices(message, removed)
        for user_id in removed:
            row = existing[user_id]
            # A receipt is evidence. read_at/acknowledged_at live on this row
            # and nowhere else, so deleting it destroys the only record that a
            # member read — and possibly formally acknowledged — this message.
            # That record is exactly what a department needs to produce later,
            # and it is lost without anyone acting on the message at all:
            # _targeted_users filters on User.is_active, so a member simply
            # going on leave drops out of the audience and takes their
            # acknowledgment with them. Prune only rows that carry nothing.
            if not self._has_receipt(row):
                await self.db.delete(row)
            elif row.revoked_at is None:
                # Keeping the row kept their access with it: every visibility
                # query authorizes on the row's existence alone. An author who
                # narrows a published audience means to take the message away,
                # so the retained row becomes evidence and stops being a grant.
                row.revoked_at = now
        for user_id in targeted & existing.keys():
            # Back in the audience — restore the access the revocation took,
            # without re-notifying: they were already told the first time.
            if existing[user_id].revoked_at is not None:
                existing[user_id].revoked_at = None
        return added

    @staticmethod
    def _user_targeting_context(
        user,
        rank_positions: Mapping[str, str],
    ) -> Tuple[List[str], List[str], str, Optional[str]]:
        """Extract the (role_ids, role_names, status, member_status) a user is
        matched on."""
        role_ids = sorted(held_position_ids(user, rank_positions))
        role_names = [r.name for r in user.roles]
        status = (
            user.status.value if hasattr(user.status, "value") else str(user.status)
        )
        return role_ids, role_names, status, ladder_status(user)

    def _is_targeted(
        self,
        message: DepartmentMessage,
        user_id: str,
        user_role_ids: List[str],
        user_role_names: List[str],
        user_status: str,
        member_status: Optional[str] = None,
    ) -> bool:
        """Check if a message targets the given user.

        Status targeting matches the account status, and for the statuses in
        ``LADDER_TARGETABLE_STATUSES`` the membership-ladder status as well.

        Role targeting matches on role *id* (rename-safe). A role-name fallback
        is retained so messages authored before role-id targeting — or entries
        that could not be backfilled because the role was since deleted — still
        reach the right members.
        """
        tt = (
            message.target_type.value
            if hasattr(message.target_type, "value")
            else str(message.target_type)
        )

        if tt == "all":
            return True
        elif tt == "roles":
            target_roles = message.target_roles or []
            return any(rid in target_roles for rid in user_role_ids) or any(
                rname in target_roles for rname in user_role_names
            )
        elif tt == "statuses":
            target_statuses = message.target_statuses or []
            if user_status in target_statuses:
                return True
            return (
                member_status in LADDER_TARGETABLE_STATUSES
                and member_status in target_statuses
            )
        elif tt == "members":
            target_ids = message.target_member_ids or []
            return user_id in target_ids
        return False

    # ============================================
    # Read / Acknowledge Tracking
    # ============================================

    async def _mark_message_notification_read(
        self, message_id: str, user_id: str, organization_id: str
    ) -> bool:
        """Apply the department-message receipt to its in-app notification.

        ``metadata.message_id`` is the delivery service's existing link between
        the two records.  Keep all recipient and tenant predicates here so a
        receipt can never affect another member's notification.
        """
        now = datetime.now(timezone.utc)
        result = await self.db.execute(
            update(NotificationLog)
            .where(
                NotificationLog.organization_id == organization_id,
                NotificationLog.recipient_id == user_id,
                NotificationLog.channel == NotificationChannel.IN_APP,
                NotificationLog.category == "department_message",
                NotificationLog.read.is_(False),
                NotificationLog.notification_metadata["message_id"].as_string()
                == message_id,
            )
            .values(read=True, read_at=now)
        )
        return bool(rows_affected(result))

    @staticmethod
    def _bell_notices_of(message: DepartmentMessage) -> Tuple[Any, ...]:
        """The in-app notices delivery wrote for ``message``, as conditions."""
        return (
            NotificationLog.organization_id == str(message.organization_id),
            NotificationLog.channel == NotificationChannel.IN_APP,
            NotificationLog.category == "department_message",
            NotificationLog.notification_metadata["message_id"].as_string()
            == str(message.id),
        )

    async def _withdraw_bell_notices(
        self,
        message: DepartmentMessage,
        user_ids: Optional[AbstractSet[str]] = None,
    ) -> None:
        """Take ``message`` out of the bell, for everyone or for ``user_ids``.

        The bell repeats the message's whole text, so leaving it there kept a
        withdrawn message readable under a link that no longer opened. The
        rows are expired rather than deleted: they are the send log.
        """
        # Whole seconds, as archive_related_notifications: MySQL rounds a
        # fraction up, which left the notice live for up to half a second.
        now = datetime.now(timezone.utc).replace(microsecond=0)
        query = update(NotificationLog).where(
            *self._bell_notices_of(message),
            or_(
                NotificationLog.expires_at.is_(None),
                NotificationLog.expires_at > now,
            ),
        )
        if user_ids is not None:
            query = query.where(NotificationLog.recipient_id.in_(sorted(user_ids)))
        await self.db.execute(
            query.values(
                expires_at=now,
                read=True,
                read_at=func.coalesce(NotificationLog.read_at, now),
            ).execution_options(synchronize_session=False)
        )

    async def _move_bell_expiry(
        self, message: DepartmentMessage, previous: Optional[datetime]
    ) -> None:
        """Expire the bell notices when the message now does.

        Only rows still on the message's previous expiry: a notice withdrawn
        from a member dropped from the audience stays withdrawn.
        """
        await self.db.execute(
            update(NotificationLog)
            .where(
                *self._bell_notices_of(message),
                (
                    NotificationLog.expires_at.is_(None)
                    if previous is None
                    else NotificationLog.expires_at == previous
                ),
            )
            .values(expires_at=message.expires_at)
            .execution_options(synchronize_session=False)
        )

    async def _visible_message_or_none(
        self, message_id: str, user_id: str, organization_id: str
    ) -> Optional[DepartmentMessage]:
        """Return a currently live message only when targeted to the caller.

        Read/acknowledge records are compliance evidence, so inactive, expired,
        scheduled, deleted, cross-org, revoked, and untargeted messages all
        fail closed.
        """
        now = datetime.now(timezone.utc)
        message_result = await self.db.execute(
            select(DepartmentMessage)
            .join(
                DepartmentMessageRecipient,
                DepartmentMessageRecipient.message_id == DepartmentMessage.id,
            )
            .where(
                DepartmentMessageRecipient.organization_id == organization_id,
                DepartmentMessageRecipient.user_id == user_id,
                DepartmentMessageRecipient.revoked_at.is_(None),
                DepartmentMessage.id == message_id,
                DepartmentMessage.organization_id == organization_id,
                DepartmentMessage.is_active.is_(True),
                DepartmentMessage.deleted_at.is_(None),
                or_(
                    DepartmentMessage.expires_at.is_(None),
                    DepartmentMessage.expires_at > now,
                ),
                or_(
                    DepartmentMessage.scheduled_at.is_(None),
                    DepartmentMessage.scheduled_at <= now,
                ),
            )
        )
        message: Optional[DepartmentMessage] = message_result.scalar_one_or_none()
        if not message:
            return None
        return message

    async def mark_as_read(
        self, message_id: str, user_id: str, organization_id: str
    ) -> Tuple[bool, Optional[str]]:
        """Mark a message as read by the current user"""
        try:
            if not await self._visible_message_or_none(
                message_id, user_id, organization_id
            ):
                return False, "Message not found"

            existing = await self.db.execute(
                select(DepartmentMessageRecipient).where(
                    DepartmentMessageRecipient.message_id == message_id,
                    DepartmentMessageRecipient.user_id == user_id,
                    DepartmentMessageRecipient.organization_id == organization_id,
                )
            )
            record = existing.scalar_one_or_none()
            if not record:
                return False, "Message not found"
            already_read = record.read_at is not None
            if not already_read:
                record.read_at = datetime.now(timezone.utc)
            notification_changed = await self._mark_message_notification_read(
                message_id, user_id, organization_id
            )
            if already_read and not notification_changed:
                return True, None
            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, safe_error_detail(e)

    async def acknowledge_message(
        self, message_id: str, user_id: str, organization_id: str
    ) -> Tuple[bool, Optional[str], bool]:
        """Acknowledge a message (also marks as read)"""
        try:
            message = await self._visible_message_or_none(
                message_id, user_id, organization_id
            )
            if not message:
                return False, "Message not found", False
            if not message.requires_acknowledgment:
                return False, "Message does not require acknowledgment", False

            now = datetime.now(timezone.utc)
            claimed = await self.db.execute(
                update(DepartmentMessageRecipient)
                .where(
                    DepartmentMessageRecipient.message_id == message_id,
                    DepartmentMessageRecipient.user_id == user_id,
                    DepartmentMessageRecipient.organization_id == organization_id,
                    DepartmentMessageRecipient.acknowledged_at.is_(None),
                )
                .values(
                    read_at=func.coalesce(DepartmentMessageRecipient.read_at, now),
                    acknowledged_at=now,
                )
            )
            newly_acknowledged = bool(rows_affected(claimed))
            notification_changed = await self._mark_message_notification_read(
                message_id, user_id, organization_id
            )
            if not newly_acknowledged and not notification_changed:
                return True, None, False
            await self.db.commit()

            return True, None, newly_acknowledged
        except Exception as e:
            await self.db.rollback()
            return False, safe_error_detail(e), False

    async def _validate_targeting(
        self,
        organization_id: str,
        target_type: str,
        target_member_ids: Optional[List[str]],
        target_roles: Optional[List[str]],
        target_statuses: Optional[List[str]],
        posted_by: Optional[str] = None,
    ) -> None:
        """Reject invalid or empty audiences before persisting a message.

        Delivery is already org-safe — ``_targeted_users`` only ever matches
        same-org users, so a foreign id reaches nobody — so this is data hygiene
        / defense-in-depth: it stops a raw API caller from persisting an empty
        audience, foreign/garbage member or role ids, or invalid member statuses.
        Role entries may be a role id or (rename-safe) role name, matching
        ``_is_targeted``. Updates call this only when an audience field changes,
        and drop stored entries whose row has since gone before calling it
        (``_drop_vanished_stored_targets``), so an edit is not refused over a
        role or member deleted after the message was written.
        """
        target = (
            target_type.value if hasattr(target_type, "value") else str(target_type)
        )
        if target == "all":
            return
        if target == "members":
            if not target_member_ids:
                raise AudienceError(
                    "At least one target member is required", "target_member_ids"
                )
            if posted_by and {str(m) for m in target_member_ids} == {str(posted_by)}:
                # The author is left out of the audience, so this reaches no one.
                raise AudienceError(
                    "A message is not sent to its author. Select someone else.",
                    "target_member_ids",
                )
            valid_members = await self._existing_member_ids(
                organization_id, target_member_ids
            )
            if any(str(m) not in valid_members for m in target_member_ids):
                raise AudienceError(
                    "One or more target members are not in your organization",
                    "target_member_ids",
                )
            return
        if target == "roles":
            if not target_roles:
                raise AudienceError(
                    "At least one target role is required", "target_roles"
                )
            valid_roles = await self._existing_role_keys(organization_id)
            if any(str(r) not in valid_roles for r in target_roles):
                raise AudienceError(
                    "One or more target roles are not in your organization",
                    "target_roles",
                )
            return
        if target == "statuses":
            if not target_statuses:
                raise AudienceError(
                    "At least one target status is required", "target_statuses"
                )
            valid_statuses = {status.value for status in UserStatus}
            if any(str(status) not in valid_statuses for status in target_statuses):
                raise AudienceError(
                    "One or more target statuses are invalid", "target_statuses"
                )
            return
        raise ValueError("Invalid message target type")

    async def _existing_member_ids(
        self, organization_id: str, member_ids: List[str]
    ) -> Set[str]:
        """Which of ``member_ids`` are undeleted members of this organization.

        A soft-deleted account is never delivered to (``_targeted_users``), so
        counting it here let an audience of nobody but deleted accounts pass
        the "at least one member" check and save a message no one receives.
        """
        result = await self.db.execute(
            select(User.id).where(
                User.organization_id == organization_id,
                User.id.in_([str(m) for m in member_ids]),
                User.deleted_at.is_(None),
            )
        )
        return {str(r) for r in result.scalars().all()}

    async def _existing_role_keys(self, organization_id: str) -> Set[str]:
        """Every id and name a role entry of this organization may carry."""
        result = await self.db.execute(
            select(Role.id, Role.name).where(Role.organization_id == organization_id)
        )
        keys: Set[str] = set()
        for row in result.all():
            keys.add(str(row.id))
            if row.name:
                keys.add(row.name)
        return keys

    async def _drop_vanished_stored_targets(
        self,
        organization_id: str,
        message: DepartmentMessage,
        target_type: Any,
        member_ids: Optional[List[str]],
        roles: Optional[List[str]],
    ) -> Tuple[Optional[List[str]], Optional[List[str]]]:
        """Drop audience entries the message already held whose row is gone.

        A role deleted or a member hard-deleted after the message was written
        leaves its id stored here, and the edit form sends the stored list
        back. Validating it as if newly chosen refused every later save — even
        a title fix — over an entry the editor never touched and cannot see.
        Only entries already on the message are forgiven: an id the caller is
        adding still has to exist, so this cannot be used to plant one.
        """
        target = target_type.value if hasattr(target_type, "value") else target_type
        if target == "members" and member_ids:
            stored = {str(m) for m in message.target_member_ids or []}
            if stored:
                existing = await self._existing_member_ids(organization_id, member_ids)
                member_ids = [
                    m for m in member_ids if str(m) in existing or str(m) not in stored
                ]
        if target == "roles" and roles:
            stored = {str(r) for r in message.target_roles or []}
            if stored:
                existing = await self._existing_role_keys(organization_id)
                roles = [r for r in roles if str(r) in existing or str(r) not in stored]
        return member_ids, roles

    @staticmethod
    def _audience_for_type(
        target_type: str,
        target_roles: Optional[List[str]],
        target_statuses: Optional[List[str]],
        target_member_ids: Optional[List[str]],
    ) -> Tuple[Optional[List[str]], Optional[List[str]], Optional[List[str]]]:
        """Clear audience lists that do not apply to the selected target type."""
        target = (
            target_type.value if hasattr(target_type, "value") else str(target_type)
        )
        return (
            target_roles if target == "roles" else None,
            target_statuses if target == "statuses" else None,
            target_member_ids if target == "members" else None,
        )

    async def _targeted_users(
        self, message: DepartmentMessage, organization_id: str
    ) -> List[User]:
        """Resolve the concrete set of users a message is targeted at.

        Loads the org's active users (with roles) once and reuses _is_targeted
        so delivery, reports, and the stats denominator agree exactly with what
        the inbox delivers. Deleted or inactive accounts must not receive
        external message delivery, and the author is not in their own audience
        (MSG2-15). Bounded by org size, so an in-Python filter is acceptable for
        this admin-only, low-frequency path.
        """
        users_result = await self.db.execute(
            select(User)
            .options(selectinload(User.roles))
            .where(
                User.organization_id == organization_id,
                User.is_active,
            )
        )
        users = users_result.scalars().all()
        rank_positions = await rank_position_ids(self.db, organization_id)
        targeted = []
        for u in users:
            if message.posted_by and str(u.id) == str(message.posted_by):
                continue
            role_ids, role_names, status, member_status = self._user_targeting_context(
                u, rank_positions
            )
            if self._is_targeted(
                message, str(u.id), role_ids, role_names, status, member_status
            ):
                targeted.append(u)
        return targeted

    async def get_message_stats(
        self, message_id: str, organization_id: str
    ) -> Dict[str, Any]:
        """Get read/acknowledge stats for a message (admin view).

        Includes total_targeted (the audience denominator) so read/ack counts
        can be read as a completion rate rather than a bare number.
        """
        message = await self.get_message_by_id(message_id, organization_id)
        if not message:
            return {"error": "Message not found"}

        # All three describe the *live* audience, so a revoked row is out of
        # every one of them. A member removed from the audience cannot
        # acknowledge — the read/acknowledge gate refuses them — so counting
        # them in the denominator reports an obligation nobody can discharge,
        # and the ratio stops describing who the message is actually for.
        read_count = await self.db.execute(
            select(func.count(DepartmentMessageRecipient.id)).where(
                DepartmentMessageRecipient.message_id == message_id,
                DepartmentMessageRecipient.organization_id == organization_id,
                DepartmentMessageRecipient.revoked_at.is_(None),
                DepartmentMessageRecipient.read_at.isnot(None),
            )
        )
        ack_count = await self.db.execute(
            select(func.count(DepartmentMessageRecipient.id)).where(
                DepartmentMessageRecipient.message_id == message_id,
                DepartmentMessageRecipient.organization_id == organization_id,
                DepartmentMessageRecipient.revoked_at.is_(None),
                DepartmentMessageRecipient.acknowledged_at.isnot(None),
            )
        )
        targeted_count = await self.db.execute(
            select(func.count(DepartmentMessageRecipient.id)).where(
                DepartmentMessageRecipient.message_id == message_id,
                DepartmentMessageRecipient.organization_id == organization_id,
                DepartmentMessageRecipient.revoked_at.is_(None),
            )
        )

        return {
            "message_id": message_id,
            "total_targeted": targeted_count.scalar() or 0,
            "total_reads": read_count.scalar() or 0,
            "total_acknowledged": ack_count.scalar() or 0,
        }

    async def get_acknowledgment_report(
        self, message_id: str, organization_id: str
    ) -> Optional[Dict[str, Any]]:
        """Per-recipient read/acknowledgment breakdown for a message.

        Answers "who has (not) acknowledged this?" — the report leadership
        needs for acknowledgment-required notices (e.g. an SOP change). Returns
        None when the message does not exist in the org.
        """
        message = await self.get_message_by_id(message_id, organization_id)
        if not message:
            return None

        recipient_result = await self.db.execute(
            select(User, DepartmentMessageRecipient)
            .join(
                DepartmentMessageRecipient,
                DepartmentMessageRecipient.user_id == User.id,
            )
            .where(
                DepartmentMessageRecipient.message_id == message_id,
                DepartmentMessageRecipient.organization_id == organization_id,
            )
        )
        targeted_rows = recipient_result.all()

        # Each member's email/SMS delivery, so a send that ran out of retries
        # shows as failed on this list instead of only in a log (MSG-12).
        delivery_result = await self.db.execute(
            select(DepartmentMessageDelivery).where(
                DepartmentMessageDelivery.message_id == message_id
            )
        )
        deliveries = {
            (str(d.recipient_id), d.channel): _delivery_state(d)
            for d in delivery_result.scalars().all()
        }
        # Where members were asked to acknowledge, the email that matters is
        # the latest request, for those it was sent to.
        ack_channel = ack_email_channel(message.ack_requests or 0)

        recipients = []
        total_read = 0
        total_acknowledged = 0
        total_targeted = 0
        for u, record in targeted_rows:
            # Kept in the list and out of the totals. The row is the only
            # record that this member read — and possibly acknowledged — the
            # notice, which is exactly what a department has to produce later;
            # but they are no longer in the audience and can no longer act, so
            # counting them would report an obligation nobody can discharge.
            removed = record.revoked_at is not None
            is_read = record.read_at is not None
            is_acknowledged = bool(record and record.acknowledged_at is not None)
            if not removed:
                total_targeted += 1
                if is_read:
                    total_read += 1
                if is_acknowledged:
                    total_acknowledged += 1
            recipients.append(
                {
                    "removed_from_audience": removed,
                    "user_id": str(u.id),
                    "name": u.display_name or (u.username or "Unknown"),
                    "status": getattr(u.status, "value", u.status),
                    "is_read": is_read,
                    "read_at": (
                        record.read_at.isoformat()
                        if record and record.read_at
                        else None
                    ),
                    "is_acknowledged": is_acknowledged,
                    "acknowledged_at": (
                        record.acknowledged_at.isoformat()
                        if record and record.acknowledged_at
                        else None
                    ),
                    "previous_acknowledged_at": (
                        record.previous_acknowledged_at.isoformat()
                        if record.previous_acknowledged_at
                        else None
                    ),
                    "email_delivery": deliveries.get(
                        (str(u.id), ack_channel), deliveries.get((str(u.id), "email"))
                    ),
                    "sms_delivery": deliveries.get((str(u.id), "sms")),
                }
            )

        # Surface the members who still owe an acknowledgment/read first, and
        # the ones no longer in the audience last: an unacknowledged revoked
        # row is not an outstanding obligation, and sorting it to the top
        # reads as one.
        recipients.sort(
            key=lambda r: (
                r["removed_from_audience"],
                r["is_acknowledged"],
                r["is_read"],
                r["name"],
            )
        )

        return {
            "message_id": message_id,
            "requires_acknowledgment": message.requires_acknowledgment,
            "total_targeted": total_targeted,
            "total_read": total_read,
            "total_acknowledged": total_acknowledged,
            "recipients": recipients,
        }

    async def get_available_roles(self, organization_id: str) -> List[Dict[str, str]]:
        """Get list of roles for targeting dropdown.

        Includes the role id, which is what role-targeted messages store (the
        id is stable across renames, unlike the name).
        """
        result = await self.db.execute(
            select(Role.id, Role.name, Role.slug)
            .where(Role.organization_id == organization_id)
            .order_by(Role.priority.desc())
        )
        return [{"id": r.id, "name": r.name, "slug": r.slug} for r in result.all()]
