"""Department message delivery / escalation.

When a department message is posted it is, by itself, only visible to members
who happen to open the app. This service fans a posted message out across the
channels members actually watch:

* an in-app notification (bell inbox) for every targeted member;
* an email to every targeted member — always;
* an SMS when the message is urgent and the member cleared both SMS opt-in
  gates (see ``notification_channels``).

**Email is the channel of record and is deliberately unconditional.** It is not
gated by consent and not gated by the member's notification preferences: a
member must not be able to opt out of the record that they were told something,
or the department loses its answer to "I never got that update". SMS, by
contrast, is an opt-in addition on top of that email — US TCPA requires express
consent for text messaging, and consent that is collected but never checked is
worse than none, because the UI represents to the member that their choice took
effect.

That pairing is the invariant to preserve if this is ever changed: SMS may be
suppressed for a member, but the same message always reaches them by email.

An urgent department message is the only notification in the application
allowed to escalate to SMS; ``notification_channels.SmsAlert`` holds that list
and the recipient filter that enforces it.

The fan-out is dispatched to FastAPI ``BackgroundTasks`` so the HTTP response
returns immediately, and runs on its own database session (the request's
session is closed by then). It is fire-and-forget: a delivery failure must never
undo or block the message that was already created.
"""

import html as _html
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import List, Optional, Set, Union

from loguru import logger
from sqlalchemy import and_
from sqlalchemy import inspect as sa_inspect
from sqlalchemy import or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid
from app.models.notification import (
    DepartmentMessage,
    DepartmentMessageDelivery,
    DepartmentMessageRecipient,
    NotificationLog,
)
from app.models.user import Organization, User

# Free-form NotificationLog category (matches how other features tag theirs,
# e.g. "security", "scheduling").
MESSAGE_CATEGORY = "department_message"

# SMS bodies are billed per segment, so keep the escalation text short.
_SMS_MAX_LEN = 300

# Per-org escalation throttle. Caps how many email/SMS *broadcasts* an
# organization can fire within the window, so a runaway loop or a compromised
# admin account can't blast the whole department (SMS especially costs money).
# The limiter fails open: if Redis is unavailable, urgent alerts still go out —
# dropping a real safety notification is worse than an occasional over-send.
# How long a claim may sit unresolved before another worker may take it
# over. A claim is written and committed before the send, so a worker that
# dies in between leaves a row nothing revisits — and the unique idempotency
# key then makes every later attempt skip that member, on the channel of
# record. Generous next to the longest legitimate send (a 300-member batch
# paces at 0.25s per message, so ~2 minutes) because the cost of being wrong
# is asymmetric: reclaiming too eagerly sends somebody a second copy,
# reclaiming too late is indistinguishable from never.
_STALE_CLAIM_AFTER = timedelta(minutes=30)

_ESCALATION_WINDOW_SECONDS = 3600
_EMAIL_ESCALATION_LIMIT = 30
_SMS_ESCALATION_LIMIT = 10

# MSG-12, the owner's decision: a failed or throttled send is retried up to
# five times, 5, 10, 20, 40 and 80 minutes after the attempt before it, then
# recorded as failed for good. A throttled attempt counts as an attempt, so a
# department stuck at its hourly cap gives up after the same ~2.5 hours.
MAX_DELIVERY_RETRIES = 5
_RETRY_BASE_DELAY = timedelta(minutes=5)
THROTTLED_REASON = "Held back by the department's hourly sending limit"
UNREACHABLE_REASON = "The member can no longer be reached this way"
ACK_SETTLED_REASON = "Not sent: this acknowledgment is no longer needed"

# A request to acknowledge a message that had already gone out (MSG2-16) is an
# email of its own, so it has delivery rows of its own: one channel name per
# request, since a member has one row per message and channel.
_ACK_EMAIL_PREFIX = "ack_email_"
_SUBJECT_MAX_LEN = 500


def ack_email_channel(request_number: int) -> str:
    return f"{_ACK_EMAIL_PREFIX}{request_number}"


def is_ack_channel(channel: str) -> bool:
    return channel.startswith(_ACK_EMAIL_PREFIX)


def ack_request_subject(title: str) -> str:
    return f"Please acknowledge: {title}"[:_SUBJECT_MAX_LEN]


def ack_request_text(afresh: bool) -> str:
    if afresh:
        return (
            "This message has been updated. Please read it again and "
            "acknowledge it, even if you acknowledged it before."
        )
    return "This message now needs your acknowledgment."


def retry_delay(attempt_count: int) -> Optional[timedelta]:
    """Wait before the next attempt after ``attempt_count`` attempts, or None
    once the retries are spent."""
    if attempt_count > MAX_DELIVERY_RETRIES:
        return None
    delay: timedelta = _RETRY_BASE_DELAY * (2 ** (attempt_count - 1))
    return delay


def _as_utc(value: Optional[datetime]) -> Optional[datetime]:
    """MySQL hands back naive datetimes that are already UTC."""
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def _retry_is_due(attempt: DepartmentMessageDelivery, now: datetime) -> bool:
    due = _as_utc(attempt.next_attempt_at)
    return attempt.status == "retrying" and due is not None and due <= now


def _priority_value(message: DepartmentMessage) -> str:
    return (
        message.priority.value
        if hasattr(message.priority, "value")
        else str(message.priority)
    )


def _text_to_html(text: str) -> str:
    """Escape plain-text message body and preserve line breaks for email."""
    return _html.escape(text or "").replace("\n", "<br>")


@dataclass(frozen=True)
class _MessageFacts:
    """Everything the channels need from the message, as plain values.

    Read once, before any channel runs. Each channel rolls back on failure and
    a rollback expires every instance in the session, so a later channel
    reading `message.title` off the ORM object issued a lazy refresh from a
    sync context and raised MissingGreenlet — inside its own `except
    Exception` handler, which logged it as a delivery failure. Email is the
    channel of record, so an in-app failure silently took the email with it.
    """

    id: str
    organization_id: str
    title: str
    body: str
    expires_at: Optional[datetime]
    priority: str
    requires_acknowledgment: bool


@dataclass(frozen=True)
class _RecipientFacts:
    """One recipient, as plain values. Same reason as _MessageFacts."""

    id: str
    email: Optional[str]


class MessageDeliveryService:
    """Fan a posted department message out to in-app / email / SMS channels."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def _reload(self, instance: Optional[object]) -> None:
        """Read *instance* again if a rollback has expired it.

        `_claim_delivery` rolls the session back when a member's key is
        already taken, and a rollback expires every instance in the session.
        The message and the recipients travel as plain values for that
        reason. The organization and the claim rows cannot: EmailService takes
        an Organization, and a claim row is written to again. Anything read
        off them after a claim is reloaded first, in async code, so the read
        is not a lazy load from a sync attribute access (MissingGreenlet).
        """
        if instance is None:
            return
        state = sa_inspect(instance, raiseerr=False)
        if state is None or not state.expired:
            return
        await self.db.refresh(instance)

    async def _claim_delivery(
        self, message_id: str, user_id: str, channel: str
    ) -> Optional[DepartmentMessageDelivery]:
        """Atomically reserve an external channel send for one recipient.

        Takes ids rather than ORM instances: the rollback below expires every
        instance in the session, so the caller's next loop iteration read of
        `user.id` would raise MissingGreenlet.
        """
        key = f"department-message:{message_id}:{user_id}:{channel}"
        attempt = DepartmentMessageDelivery(
            id=generate_uuid(),
            message_id=message_id,
            recipient_id=user_id,
            channel=channel,
            status="pending",
            idempotency_key=key,
        )
        try:
            self.db.add(attempt)
            await self.db.commit()
            return attempt
        except IntegrityError:
            # A concurrent worker (or a retry after success) owns this key.
            await self.db.rollback()
            return await self._reclaim_stale_delivery(key)

    async def _reclaim_stale_delivery(
        self, key: str
    ) -> Optional[DepartmentMessageDelivery]:
        """Take over a claim whose worker never came back.

        Only a *pending* row older than ``_STALE_CLAIM_AFTER`` is reclaimable.
        A delivered one is done, and a failed one carries a recorded outcome
        that a retry would overwrite without being asked to.

        The row is locked and re-stamped inside one transaction, so two
        workers scanning the same abandoned claim cannot both take it: the
        second blocks, then re-reads an ``attempted_at`` the first has just
        refreshed and finds nothing stale.
        """
        result = await self.db.execute(
            select(DepartmentMessageDelivery)
            .where(DepartmentMessageDelivery.idempotency_key == key)
            .with_for_update()
        )
        attempt: Optional[DepartmentMessageDelivery] = result.scalar_one_or_none()
        now = datetime.now(timezone.utc)
        if attempt is not None and _retry_is_due(attempt, now):
            # A failed or throttled attempt whose wait is over (MSG-12): this
            # send is its next attempt.
            attempt.status = "pending"
            # 0 for an acknowledgment request, whose row is written before its
            # first attempt rather than by it.
            attempt.attempt_count = (
                1 if attempt.attempt_count is None else attempt.attempt_count
            ) + 1
            attempt.attempted_at = now
            attempt.next_attempt_at = None
            await self.db.commit()
            return attempt

        cutoff = now - _STALE_CLAIM_AFTER
        attempted_at = _as_utc(getattr(attempt, "attempted_at", None))
        if (
            attempt is None
            or attempt.status != "pending"
            or attempted_at is None
            or attempted_at > cutoff
        ):
            # Releases the lock either way; nothing was changed.
            await self.db.rollback()
            return None

        attempt.attempted_at = now
        await self.db.commit()
        logger.info(
            "Reclaimed an abandoned delivery claim ({}) for message {}",
            attempt.channel,
            attempt.message_id,
        )
        return attempt

    async def _finish_delivery(
        self,
        attempt: DepartmentMessageDelivery,
        error: Optional[Union[Exception, str]] = None,
    ) -> None:
        """Record the outcome. ``error`` may be an exception or a plain reason.

        A reason string is how a provider that *reports* failure instead of
        raising gets recorded — ``EmailService.send_email`` returns
        ``(sent, failed)`` and ``SMSService.send_bulk_sms`` returns a count, so
        a disabled provider or a rejected recipient comes back as a value, not
        an exception. Marking those "delivered" is not a cosmetic audit error:
        the idempotency key then suppresses every later retry, so the member
        never receives the message and the row says they did. Email is the
        channel of record (see the module docstring), which is exactly the
        channel this would silently drop.
        """
        now = datetime.now(timezone.utc)
        if error:
            # A later member's claim may have rolled the session back since
            # this one was taken, which expires it; attempt_count is read
            # below, and reading an expired row from here is a lazy load.
            await self._reload(attempt)
            # Retried on the owner's schedule (MSG-12) until the retries are
            # spent; only then is the failure final.
            delay = retry_delay(attempt.attempt_count or 1)
            attempt.status = "failed" if delay is None else "retrying"
            attempt.next_attempt_at = None if delay is None else now + delay
            attempt.error = str(error)
            attempt.delivered_at = None
        else:
            attempt.status = "delivered"
            attempt.next_attempt_at = None
            attempt.error = None
            attempt.delivered_at = now
        await self.db.commit()

    async def _escalation_throttled(
        self, channel: str, limit: int, organization_id: str
    ) -> bool:
        """Count one broadcast against the hourly cap, and say if it is over.

        Called only with members claimed and about to be sent to: the check
        itself spends a slot, so a retry with nobody to reach must not run it
        (MSG2-12).
        """
        from app.core.security import is_rate_limited

        return await is_rate_limited(
            f"deptmsg_{channel}:{organization_id}",
            limit,
            _ESCALATION_WINDOW_SECONDS,
            fail_closed=False,
        )

    async def _retire_unreachable(
        self, message_id: str, channel: str, user_ids: List[str]
    ) -> None:
        """Give up on deliveries whose channel no longer applies to the member.

        The address or number was removed, consent withdrawn, or texting turned
        off. The senders skip such a member, so their row would stay due and be
        picked up again by every pass of the retry task (MSG2-12).
        """
        if not user_ids:
            return
        await self.db.execute(
            update(DepartmentMessageDelivery)
            .where(
                DepartmentMessageDelivery.message_id == message_id,
                DepartmentMessageDelivery.channel == channel,
                DepartmentMessageDelivery.recipient_id.in_(user_ids),
                or_(
                    DepartmentMessageDelivery.status == "retrying",
                    and_(
                        DepartmentMessageDelivery.status == "pending",
                        DepartmentMessageDelivery.attempted_at
                        < datetime.now(timezone.utc) - _STALE_CLAIM_AFTER,
                    ),
                ),
            )
            .values(status="failed", next_attempt_at=None, error=UNREACHABLE_REASON)
        )
        await self.db.commit()

    async def deliver(
        self,
        message: DepartmentMessage,
        only_user_ids: Optional[Set[str]] = None,
    ) -> None:
        """Deliver ``message`` to its targeted audience across channels.

        ``only_user_ids`` narrows the fan-out to those members — used when an
        already-published message's audience is widened, so the people just
        added are told without the original audience being notified twice.

        Never raises — the whole fan-out is guarded so that one message that
        errors (bad data, a transient DB/query failure) can't propagate out and
        halt a batch of other messages being published, and each channel is
        additionally best-effort so a failure in one doesn't suppress the rest.
        """
        try:
            expires_at = getattr(message, "expires_at", None)
            if expires_at is not None:
                if expires_at.tzinfo is None:
                    expires_at = expires_at.replace(tzinfo=timezone.utc)
                else:
                    expires_at = expires_at.astimezone(timezone.utc)
                if expires_at <= datetime.now(timezone.utc):
                    logger.info("Skipping expired department message {}", message.id)
                    return

            # Reuse the exact targeting the inbox uses so escalation and in-app
            # visibility never disagree about who the audience is.
            from app.services.messaging_service import MessagingService

            recipients = await MessagingService(self.db)._targeted_users(
                message, str(message.organization_id)
            )
            if only_user_ids is not None:
                recipients = [u for u in recipients if str(u.id) in only_user_ids]
            if not recipients:
                return

            priority = _priority_value(message)
            is_urgent = priority == "urgent"

            org_result = await self.db.execute(
                select(Organization).where(
                    Organization.id == str(message.organization_id)
                )
            )
            org = org_result.scalar_one_or_none()

            # Everything the channels need, read while the instances are
            # guaranteed live. Each channel rolls back on failure, and a
            # rollback expires every instance in the session — so a later
            # channel reading these off the ORM objects raised MissingGreenlet
            # inside its own swallowing handler, which recorded it as a
            # delivery failure rather than the bug it was.
            facts = _MessageFacts(
                id=str(message.id),
                organization_id=str(message.organization_id),
                title=message.title,
                body=message.body,
                expires_at=message.expires_at,
                priority=priority,
                requires_acknowledgment=bool(message.requires_acknowledgment),
            )
            people = [_RecipientFacts(id=str(u.id), email=u.email) for u in recipients]
            recipient_ids = [p.id for p in people]

            await self._create_in_app(facts, people)

            # Unconditional: email is the channel of record (see module
            # docstring). It must run before the SMS branch so that a member
            # whose SMS is suppressed for want of consent has already been
            # reached by email.
            await self._send_email(facts, people, org)

            if is_urgent:
                # Re-read the rows: email ran first and may have rolled back,
                # and resolve_sms_recipients reads consent and preferences off
                # live instances. deliver() owns this sequencing, so the
                # channel itself stays a plain function of what it is given.
                fresh = await self.db.execute(
                    select(User).where(User.id.in_(recipient_ids))
                )
                await self._send_sms(facts, list(fresh.scalars().all()), org)
            else:
                # No longer urgent, so a text still waiting to retry is not due.
                await self._retire_unreachable(facts.id, "sms", recipient_ids)
        except Exception as e:
            # The type, not the text: an exception's text can carry a
            # member's address (pitfall #33).
            logger.warning(
                "Department message delivery failed for {}: {}",
                getattr(message, "id", "?"),
                type(e).__name__,
            )

    async def deliver_ack_requests(
        self,
        message: DepartmentMessage,
        only_user_ids: Optional[Set[str]] = None,
    ) -> None:
        """Email the members whose acknowledgment request is waiting to go out.

        ``MessagingService`` wrote a due delivery row for each when the request
        was made, so this reads who to send to from those rows and a second run
        finds nothing due. A request a later one replaced, or that the member
        has since answered, is closed without being sent. Never raises, for the
        same reason ``deliver`` does not.
        """
        message_id = str(message.id)
        try:
            channel = ack_email_channel(message.ack_requests or 0)
            waiting = (
                DepartmentMessageDelivery.message_id == message_id,
                DepartmentMessageDelivery.channel.startswith(
                    _ACK_EMAIL_PREFIX, autoescape=True
                ),
                DepartmentMessageDelivery.status.in_(("retrying", "pending")),
            )
            owing: Set[str] = set()
            if message.requires_acknowledgment:
                result = await self.db.execute(
                    select(DepartmentMessageRecipient.user_id).where(
                        DepartmentMessageRecipient.message_id == message_id,
                        DepartmentMessageRecipient.organization_id
                        == str(message.organization_id),
                        DepartmentMessageRecipient.revoked_at.is_(None),
                        DepartmentMessageRecipient.acknowledged_at.is_(None),
                    )
                )
                owing = {str(user_id) for user_id in result.scalars()}
            await self.db.execute(
                update(DepartmentMessageDelivery)
                .where(
                    *waiting,
                    or_(
                        DepartmentMessageDelivery.channel != channel,
                        DepartmentMessageDelivery.recipient_id.not_in(sorted(owing)),
                    ),
                )
                .values(status="failed", next_attempt_at=None, error=ACK_SETTLED_REASON)
            )
            result = await self.db.execute(
                select(DepartmentMessageDelivery.recipient_id).where(
                    *waiting, DepartmentMessageDelivery.channel == channel
                )
            )
            to_send = {str(user_id) for user_id in result.scalars()}
            await self.db.commit()
            if only_user_ids is not None:
                to_send &= only_user_ids
            if not to_send:
                return

            from app.services.messaging_service import MessagingService

            people = [
                _RecipientFacts(id=str(user.id), email=user.email)
                for user in await MessagingService(self.db)._targeted_users(
                    message, str(message.organization_id)
                )
                if str(user.id) in to_send
            ]
            org = await self.db.scalar(
                select(Organization).where(
                    Organization.id == str(message.organization_id)
                )
            )
            afresh = bool(
                await self.db.scalar(
                    select(DepartmentMessageRecipient.id)
                    .where(
                        DepartmentMessageRecipient.message_id == message_id,
                        DepartmentMessageRecipient.previous_acknowledged_at.is_not(
                            None
                        ),
                    )
                    .limit(1)
                )
            )
            facts = _MessageFacts(
                id=message_id,
                organization_id=str(message.organization_id),
                title=ack_request_subject(message.title),
                body=(
                    f"{ack_request_text(afresh)}\n\nOpen the message in The "
                    f"Logbook to acknowledge it.\n\n{message.body}"
                ),
                expires_at=message.expires_at,
                priority=_priority_value(message),
                requires_acknowledgment=True,
            )
            await self._send_email(facts, people, org, channel=channel)
        except Exception as e:
            logger.warning(
                "Acknowledgment requests failed for message {}: {}",
                message_id,
                type(e).__name__,
            )

    async def _create_in_app(
        self, message: _MessageFacts, recipients: List[_RecipientFacts]
    ) -> None:
        """Write one in-app NotificationLog per recipient in a single commit."""
        try:
            priority = message.priority
            for user in recipients:
                try:
                    async with self.db.begin_nested():
                        self.db.add(
                            NotificationLog(
                                id=generate_uuid(),
                                organization_id=message.organization_id,
                                recipient_id=user.id,
                                department_message_id=message.id,
                                channel="in_app",
                                category=MESSAGE_CATEGORY,
                                subject=message.title,
                                message=message.body,
                                # Take the member straight to the communication.
                                action_url=f"/messages/{message.id}",
                                delivered=True,
                                expires_at=message.expires_at,
                                notification_metadata={
                                    "message_id": message.id,
                                    "priority": priority,
                                    "requires_acknowledgment": (
                                        message.requires_acknowledgment
                                    ),
                                },
                            )
                        )
                        await self.db.flush()
                except IntegrityError:
                    # The unique (message, recipient, channel) key means the
                    # other worker already created this member's notification.
                    continue
            await self.db.commit()
        except Exception as e:  # pragma: no cover - defensive
            await self.db.rollback()
            logger.warning("Department message in-app fan-out failed: {}", e)

    async def _send_email(
        self,
        message: _MessageFacts,
        recipients: List[_RecipientFacts],
        org: Optional[Organization],
        channel: str = "email",
    ) -> None:
        """Email ``recipients``, claiming each under ``channel``: the message
        itself, or one of its acknowledgment requests."""
        try:
            # Deliberately NOT filtered by the email_notifications preference
            # or by consent: this is the record-of-notice channel, so a member
            # cannot opt out of being told. Channel preferences still govern
            # SMS and the in-app inbox.
            email_recipients = [u for u in recipients if u.email]
            await self._retire_unreachable(
                message.id, channel, [u.id for u in recipients if not u.email]
            )
            if not email_recipients:
                return

            from app.services.email_service import EmailService, wrap_email_body

            # Claim every recipient first, then send once. A claim per member
            # is what makes a delivery auditable and retryable, but doing the
            # *send* per member too routed each one down EmailService's
            # single-message path: one SMTP connect/quit per person, with none
            # of the batch path's RSET, 0.25s pacing or reconnect-and-retry.
            # Against a relay that caps connections per interval, a 300-member
            # department starts getting refused partway through and the back
            # half is never emailed — on the channel of record. Claims stay
            # per member; the connection is shared.
            claimed = []
            addresses: List[str] = []
            for user in email_recipients:
                attempt = await self._claim_delivery(message.id, user.id, channel)
                if attempt is not None and user.email:
                    claimed.append((user, attempt))
                    addresses.append(user.email)
            if not claimed:
                return

            if await self._escalation_throttled(
                "email", _EMAIL_ESCALATION_LIMIT, message.organization_id
            ):
                for _, attempt in claimed:
                    await self._finish_delivery(attempt, THROTTLED_REASON)
                logger.warning(
                    "Email escalation throttled for org {} (message {}); "
                    "{} delivery(ies) queued for retry",
                    message.organization_id,
                    message.id,
                    len(claimed),
                )
                return

            # Built after the claims, on an organization read again: the body
            # and the send both read it, and a claim above may have rolled
            # back (see _reload).
            await self._reload(org)
            priority = message.priority
            # Red banner for urgent, amber for the rest, matching the in-app
            # priority styling.
            header_color = "#dc2626" if priority == "urgent" else ""
            subject = message.title
            if priority != "normal":
                subject = f"[{priority.upper()}] {message.title}"
            html_body = wrap_email_body(
                org,
                message.title,
                f"<p>{_text_to_html(message.body)}</p>",
                header_color=header_color,
            )
            email_svc = EmailService(organization=org)

            outcomes: List[bool] = []
            try:
                await email_svc.send_email(
                    to_emails=addresses,
                    subject=subject,
                    html_body=html_body,
                    db=self.db,
                    template_type=MESSAGE_CATEGORY,
                    results_out=outcomes,
                )
            except Exception as exc:
                # The batch never ran. Every claim is an unsent email, and
                # saying so is what leaves them retryable.
                for _, attempt in claimed:
                    await self._finish_delivery(attempt, exc)
                logger.warning("Department message email send failed: {}", exc)
                return

            for index, (user, attempt) in enumerate(claimed):
                # A short results list means the send returned fewer answers
                # than addresses; treat the unanswered as unsent rather than
                # marking them delivered on no evidence.
                delivered = outcomes[index] if index < len(outcomes) else False
                if delivered:
                    await self._finish_delivery(attempt)
                else:
                    await self._finish_delivery(attempt, "email reported not sent")
                    logger.warning("Department message email not sent to {}", user.id)
        except Exception as e:  # pragma: no cover - defensive
            logger.warning("Department message email escalation failed: {}", e)

    async def _send_sms(
        self,
        message: _MessageFacts,
        recipients: List[User],
        org: Optional[Organization],
    ) -> None:
        try:
            if not recipients:
                return
            # Twilio configuration, TCPA consent (fails closed — a member who
            # was never asked counts as having refused) and the member's own
            # sms_notifications preference are all applied here. Everyone
            # dropped has already received this message by email (see
            # deliver()), which is the invariant that makes the filter safe.
            from app.services.notification_channels import (
                SmsAlert,
                resolve_sms_targets,
            )

            # Read before anything below can expire the rows.
            recipient_ids = [str(user.id) for user in recipients]
            # Pairs, not bare numbers: a number does not identify a member, and
            # rebuilding the pairing here by matching on the number attributed
            # the delivery row to whichever recipient came first in this list
            # rather than the one who actually cleared the consent gates.
            targets = await resolve_sms_targets(
                self.db, recipients, SmsAlert.URGENT_DEPARTMENT_MESSAGE
            )
            reachable = {user_id for user_id, _ in targets}
            await self._retire_unreachable(
                message.id,
                "sms",
                [user_id for user_id in recipient_ids if user_id not in reachable],
            )

            claimed = []
            for user_id, number in targets:
                attempt = await self._claim_delivery(message.id, user_id, "sms")
                if attempt is not None:
                    claimed.append((user_id, number, attempt))
            if not claimed:
                return

            if await self._escalation_throttled(
                "sms", _SMS_ESCALATION_LIMIT, message.organization_id
            ):
                for _, _, attempt in claimed:
                    await self._finish_delivery(attempt, THROTTLED_REASON)
                logger.warning(
                    "SMS escalation throttled for org {} (message {}); "
                    "{} delivery(ies) queued for retry",
                    message.organization_id,
                    message.id,
                    len(claimed),
                )
                return

            # The email step or a claim may have rolled back (see _reload).
            await self._reload(org)
            org_name = (org.name if org and org.name else "Department").strip()
            body = f"{org_name} URGENT: {message.title}"
            if len(body) > _SMS_MAX_LEN:
                body = body[: _SMS_MAX_LEN - 1].rstrip() + "…"

            from app.services.sms_service import SMSService

            sms = SMSService()
            for user_id, number, attempt in claimed:
                try:
                    if await sms.send_bulk_sms([number], body):
                        await self._finish_delivery(attempt)
                    else:
                        await self._finish_delivery(attempt, "sms reported 0 sent")
                        logger.warning("Department message SMS not sent to {}", user_id)
                except Exception as exc:
                    await self._finish_delivery(attempt, exc)
                    logger.warning("Department message SMS send failed: {}", exc)
        except Exception as e:  # pragma: no cover - defensive
            logger.warning("Department message SMS escalation failed: {}", e)


async def deliver_department_message(
    message_id: str,
    organization_id: str,
    only_user_ids: Optional[Set[str]] = None,
    ack_requests: bool = False,
) -> None:
    """Background-task entrypoint: load the message on a fresh session and

    deliver it, or with ``ack_requests`` its waiting acknowledgment requests. Runs after the HTTP response, so it must open its own session
    rather than reuse the request's. Never raises.
    """
    from app.core.database import database_manager

    try:
        async for session in database_manager.get_session():
            # Only deliver a message that is still live — an admin may have
            # deleted or deactivated it between the POST and this background run.
            result = await session.execute(
                select(DepartmentMessage).where(
                    DepartmentMessage.id == str(message_id),
                    DepartmentMessage.organization_id == str(organization_id),
                    DepartmentMessage.is_active.is_(True),
                    DepartmentMessage.deleted_at.is_(None),
                )
            )
            message = result.scalar_one_or_none()
            if message is None:
                return
            service = MessageDeliveryService(session)
            if ack_requests:
                await service.deliver_ack_requests(message, only_user_ids)
            else:
                await service.deliver(message, only_user_ids)
    except Exception as e:  # pragma: no cover - defensive
        logger.warning("Department message delivery task failed: {}", e)
