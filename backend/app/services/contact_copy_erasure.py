"""An erased member's name and contact details in store orders and sent emails.

Both hold their own copy, taken when the order was placed or the email sent,
so scrubbing the users row leaves them naming and reaching the member.

* **Store orders** are the department's sales record. The order number, items,
  amounts, dates, statuses and payment references stay; the member's name
  reads :data:`~app.services.instructor_erasure.FORMER_MEMBER`, and their
  email, phone, delivery address, personalization and the free text written on
  the order go. So do the payer's name and email, and the provider's raw
  message, on the payments matched to those orders.
* **The sent-email log** keeps that an email went out, when, and whether it was
  delivered. The member's addresses go from its recipients, and their full
  name from its subjects.

Run it before the users row is scrubbed or deleted: the names and addresses
come from it, and a delete clears ``store_orders.user_id``.
"""

import json
import re
from dataclasses import dataclass
from typing import List, Optional

from sqlalchemy import func, null, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import email_fingerprints
from app.models.email_template import MessageHistory
from app.models.storefront import (
    StoreOrder,
    StoreOrderEvent,
    StoreOrderEventType,
    StoreOrderItem,
    StorePaymentEvent,
)
from app.models.user import User
from app.services.instructor_erasure import FORMER_MEMBER
from app.services.notification_erasure import (
    bounded_length,
    member_name_forms,
    name_pattern,
)
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

ADDRESS_REMOVED = "(address removed)"

# Timeline entries whose text a person typed about or to the member. The
# others say what happened to the money or the order.
_TYPED_EVENTS = (
    StoreOrderEventType.MESSAGE,
    StoreOrderEventType.NOTE,
    StoreOrderEventType.PAYMENT_REPORTED,
    StoreOrderEventType.CANCELLED,
)
_BATCH = 500


@dataclass
class ContactCopyErasure:
    orders: int = 0
    payments: int = 0
    emails: int = 0


async def erase_member_contact_copies(
    db: AsyncSession, user: User, organization_id: str
) -> ContactCopyErasure:
    """Scrub *user* from their store orders and the sent-email log. Never
    commits."""
    org_id = str(organization_id)
    forms = member_name_forms(user)
    names = name_pattern(forms) if forms else None
    erasure = ContactCopyErasure()
    await _erase_orders(db, str(user.id), org_id, names, erasure)
    erasure.emails = await _erase_sent_emails(db, user, org_id, forms, names)
    return erasure


def _without_name(
    text: Optional[str], names: "Optional[re.Pattern[str]]", limit: Optional[int] = None
) -> Optional[str]:
    if not text or names is None:
        return text
    # "Former member" is longer than most names, and strict mode refuses a
    # value past its column's length.
    return names.sub(FORMER_MEMBER, text)[:limit]


async def _erase_orders(
    db: AsyncSession,
    user_id: str,
    org_id: str,
    names: "Optional[re.Pattern[str]]",
    erasure: ContactCopyErasure,
) -> None:
    orders = (
        (
            await db.execute(
                select(StoreOrder)
                .where(
                    StoreOrder.organization_id == org_id,
                    StoreOrder.user_id == user_id,
                )
                .with_for_update()
            )
        )
        .scalars()
        .all()
    )
    if not orders:
        return
    for order in orders:
        order.customer_name = FORMER_MEMBER
        order.customer_email = None
        order.customer_phone = None
        order.shipping_address = None
        order.member_notes = None
        order.admin_notes = None
        order.cancellation_reason = None
        order.payment_reference = _without_name(order.payment_reference, names, 200)
    erasure.orders = len(orders)
    order_ids = [str(order.id) for order in orders]

    await db.execute(
        update(StoreOrderItem)
        .where(StoreOrderItem.order_id.in_(order_ids))
        .values(personalization_text=None)
    )
    events = (
        await db.execute(
            select(StoreOrderEvent).where(
                StoreOrderEvent.organization_id == org_id,
                StoreOrderEvent.order_id.in_(order_ids),
                StoreOrderEvent.message.is_not(None),
            )
        )
    ).scalars()
    for event in events:
        event.message = (
            None
            if event.event_type in _TYPED_EVENTS
            else _without_name(event.message, names)
        )

    payments = (
        await db.execute(
            select(StorePaymentEvent)
            .where(
                StorePaymentEvent.organization_id == org_id,
                StorePaymentEvent.matched_order_id.in_(order_ids),
            )
            .with_for_update()
        )
    ).scalars()
    for payment in payments:
        payment.payer_name = None
        payment.payer_email = None
        # null() is SQL NULL; None on a JSON column stores the value `null`.
        payment.raw_payload = null()
        payment.reference = _without_name(payment.reference, names, 255)
        payment.note = _without_name(payment.note, names)
        erasure.payments += 1


async def _erase_sent_emails(
    db: AsyncSession,
    user: User,
    org_id: str,
    forms: List[str],
    names: "Optional[re.Pattern[str]]",
) -> int:
    addresses = {
        address.strip().lower()
        for address in (user.email, user.personal_email)
        if address and address.strip()
    }
    prints = {fp for address in addresses for fp in email_fingerprints(address)}

    # Recipients are encrypted, so a To address is found by its fingerprint.
    # A copied address has none, and is found by reading the copy lists.
    found = [
        func.json_contains(MessageHistory.recipient_fingerprints, json.dumps(fp)) == 1
        for fp in prints
    ] + [
        MessageHistory.subject.ilike(like_pattern(form), escape=LIKE_ESCAPE_CHAR)
        for form in forms
    ]
    in_org = MessageHistory.organization_id == org_id
    ids: set[str] = set()
    if found:
        ids.update(
            (await db.execute(select(MessageHistory.id).where(in_org, or_(*found))))
            .scalars()
            .all()
        )
    if addresses:
        copied = await db.execute(
            select(
                MessageHistory.id, MessageHistory.cc_emails, MessageHistory.bcc_emails
            ).where(
                in_org,
                or_(
                    MessageHistory.cc_emails.is_not(None),
                    MessageHistory.bcc_emails.is_not(None),
                ),
            )
        )
        ids.update(
            row.id
            for row in copied
            if any(
                str(address).strip().lower() in addresses
                for address in [*(row.cc_emails or []), *(row.bcc_emails or [])]
            )
        )

    address_pattern = (
        re.compile(
            r"(?<![\w.+-])(?:"
            + "|".join(re.escape(a) for a in sorted(addresses))
            + r")(?![\w-]|\.\w)",
            re.IGNORECASE,
        )
        if addresses
        else None
    )

    def without_address(copies: Optional[List[str]]) -> Optional[List[str]]:
        if not copies:
            return copies
        return [
            ADDRESS_REMOVED if str(a).strip().lower() in addresses else a
            for a in copies
        ]

    subject_length = bounded_length(MessageHistory.subject)
    ordered = sorted(ids)
    scrubbed = 0
    for start in range(0, len(ordered), _BATCH):
        rows = (
            await db.execute(
                select(MessageHistory).where(
                    in_org, MessageHistory.id.in_(ordered[start : start + _BATCH])
                )
            )
        ).scalars()
        for row in rows:
            before = (
                row.to_email,
                row.recipient_fingerprints,
                row.cc_emails,
                row.bcc_emails,
                row.subject,
            )
            if address_pattern is not None:
                row.to_email = address_pattern.sub(ADDRESS_REMOVED, row.to_email)
            row.recipient_fingerprints = [
                fp for fp in row.recipient_fingerprints or [] if fp not in prints
            ]
            row.cc_emails = without_address(row.cc_emails)
            row.bcc_emails = without_address(row.bcc_emails)
            row.subject = _without_name(row.subject, names, subject_length) or ""
            # LIKE also finds a longer name that starts with this one.
            if before != (
                row.to_email,
                row.recipient_fingerprints,
                row.cc_emails,
                row.bcc_emails,
                row.subject,
            ):
                scrubbed += 1
    return scrubbed
