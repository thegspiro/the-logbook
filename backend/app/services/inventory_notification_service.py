"""
Inventory Notification Service

Handles queuing inventory change events and processing them into
consolidated email notifications.  The delayed-send approach means
offsetting actions (e.g. issue a shirt, then return it within the
delay window) are netted out so members aren't confused by redundant
messages.
"""

from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

# Give up on a queued notification after this many failed delivery attempts.
# Prevents persistent SMTP failures (expired creds, blocked sender) from
# producing a forever-growing pile of retried records and log noise.
_MAX_DELIVERY_ATTEMPTS = 5

from app.core.utils import generate_uuid
from app.models.email_template import EmailTemplateType
from app.models.inventory import (
    InventoryActionType,
    InventoryItem,
    InventoryNotificationQueue,
)
from app.models.user import Organization, User
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.email_service import EmailService
from app.services.email_template_service import EmailTemplateService
from app.utils.org_timezone import format_in_org_timezone

# Pairs of actions that cancel each other out for the same item
_NETTING_PAIRS = {
    InventoryActionType.ASSIGNED: InventoryActionType.UNASSIGNED,
    InventoryActionType.UNASSIGNED: InventoryActionType.ASSIGNED,
    InventoryActionType.ISSUED: InventoryActionType.RETURNED,
    InventoryActionType.RETURNED: InventoryActionType.ISSUED,
    InventoryActionType.CHECKED_OUT: InventoryActionType.CHECKED_IN,
    InventoryActionType.CHECKED_IN: InventoryActionType.CHECKED_OUT,
}

# Actions that represent an item going TO the member
_OUTGOING_ACTIONS = {
    InventoryActionType.ASSIGNED,
    InventoryActionType.ISSUED,
    InventoryActionType.CHECKED_OUT,
}

# Human-readable labels
_ACTION_LABELS = {
    InventoryActionType.ASSIGNED: "Permanently Assigned",
    InventoryActionType.UNASSIGNED: "Returned (Unassigned)",
    InventoryActionType.ISSUED: "Issued",
    InventoryActionType.RETURNED: "Returned",
    InventoryActionType.CHECKED_OUT: "Checked Out",
    InventoryActionType.CHECKED_IN: "Checked In",
    InventoryActionType.RETIRED: "Retired / Removed",
}


class InventoryNotificationService:
    """Service for queuing and processing inventory change notifications."""

    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------------------------------------------
    # Queue an event
    # ------------------------------------------------------------------

    async def queue_notification(
        self,
        organization_id: str,
        user_id: str,
        action_type: InventoryActionType,
        item: InventoryItem,
        quantity: int = 1,
        performed_by: Optional[str] = None,
    ) -> None:
        """
        Add an inventory change event to the notification queue.
        Called by the inventory service after every successful mutation.
        """
        record = InventoryNotificationQueue(
            id=generate_uuid(),
            organization_id=organization_id,
            user_id=user_id,
            action_type=action_type,
            item_id=item.id,
            item_name=item.name,
            item_serial_number=item.serial_number,
            item_asset_tag=item.asset_tag,
            quantity=quantity,
            performed_by=performed_by,
            processed=False,
        )
        self.db.add(record)
        # Don't commit here — let the calling service's commit capture this

    # ------------------------------------------------------------------
    # Process the queue (called by scheduled task)
    # ------------------------------------------------------------------

    async def process_pending_notifications(
        self,
        delay_minutes: int = 60,
    ) -> Dict[str, Any]:
        """
        Find all unprocessed queue records older than *delay_minutes*,
        consolidate per member, net out cancelling pairs, and send one
        email per member.

        Returns a summary dict suitable for the scheduled-task response.
        """
        cutoff = datetime.now(timezone.utc) - timedelta(minutes=delay_minutes)

        # Fetch pending records older than the cutoff
        result = await self.db.execute(
            select(InventoryNotificationQueue)
            .where(
                InventoryNotificationQueue.processed == False,  # noqa: E712
                InventoryNotificationQueue.created_at <= cutoff,
            )
            .order_by(
                InventoryNotificationQueue.organization_id,
                InventoryNotificationQueue.user_id,
                InventoryNotificationQueue.created_at,
            )
        )
        records = list(result.scalars().all())

        if not records:
            return {
                "task": "inventory_notifications",
                "emails_sent": 0,
                "records_processed": 0,
            }

        # Group by (org_id, user_id)
        grouped: Dict[tuple, List[InventoryNotificationQueue]] = defaultdict(list)
        for rec in records:
            grouped[(rec.organization_id, rec.user_id)].append(rec)

        emails_sent = 0
        records_processed = 0
        # Set once any group's rollback fires. await self.db.rollback()
        # expires every persistent object in the session, not just the
        # failed group's — so every later group's pre-fetched
        # InventoryNotificationQueue rows (grouped from `records` above) are
        # expired, and reading one of their attributes (rec.action_type,
        # rec.quantity, ...) triggers an implicit reload AsyncSession cannot
        # do outside the greenlet bridge, raising MissingGreenlet and
        # aborting every remaining group (Codex review, PR #1915).
        needs_refresh = False

        for (org_id, member_id), member_records in grouped.items():
            try:
                if needs_refresh:
                    for rec in member_records:
                        await self.db.refresh(rec)
                net_items = self._net_actions(member_records)

                # If everything netted out, mark processed and skip email
                if not net_items:
                    for rec in member_records:
                        rec.processed = True
                        rec.processed_at = datetime.now(timezone.utc)
                    records_processed += len(member_records)
                    await self.db.commit()
                    continue

                # Load user + org for email
                user = await self._get_user(member_id)
                org = await self._get_organization(org_id)

                # A member who turned these emails off is treated like one with
                # no address: the queued rows are consumed, so the digest does
                # not wait for them to change their mind. A department that
                # switched the template off is treated the same way, so
                # switching it back on does not mail a backlog of old changes.
                wants_email = (
                    user is not None
                    and bool(user.email)
                    and member_receives_email(
                        user.notification_preferences,
                        EmailKind.INVENTORY_UPDATES,
                        department_required_kinds(org),
                    )
                    and not await EmailTemplateService(self.db).is_switched_off(
                        org_id, EmailTemplateType.INVENTORY_CHANGE
                    )
                )
                if user is None or not wants_email:
                    if not user or not user.email:
                        logger.warning(
                            f"No email for user {member_id}, "
                            "skipping inventory notification"
                        )
                    for rec in member_records:
                        rec.processed = True
                        rec.processed_at = datetime.now(timezone.utc)
                    records_processed += len(member_records)
                    await self.db.commit()
                    continue

                # Build email content. Retirements get their own bucket so a
                # member isn't told a written-off item was "returned".
                issued_items = [
                    n for n in net_items if n["action_type"] in _OUTGOING_ACTIONS
                ]
                removed_items = [
                    n
                    for n in net_items
                    if n["action_type"] == InventoryActionType.RETIRED
                ]
                returned_items = [
                    n
                    for n in net_items
                    if n["action_type"] not in _OUTGOING_ACTIONS
                    and n["action_type"] != InventoryActionType.RETIRED
                ]

                items_issued_html = self._build_item_list_html(
                    issued_items, "Items Issued / Assigned"
                )
                items_returned_html = self._build_item_list_html(
                    returned_items, "Items Returned"
                )
                items_removed_html = self._build_item_list_html(
                    removed_items, "Items Removed from Your Inventory"
                )
                items_issued_text = self._build_item_list_text(
                    issued_items, "Items Issued / Assigned"
                )
                items_returned_text = self._build_item_list_text(
                    returned_items, "Items Returned"
                )
                items_removed_text = self._build_item_list_text(
                    removed_items, "Items Removed from Your Inventory"
                )

                context = {
                    "first_name": user.preferred_name or user.first_name or "Member",
                    "organization_name": org.name if org else "Your Department",
                    "change_date": format_in_org_timezone(
                        datetime.now(timezone.utc), org, "%B %d, %Y"
                    ),
                    "items_issued_html": items_issued_html,
                    "items_returned_html": items_returned_html,
                    "items_removed_html": items_removed_html,
                    "items_issued_text": items_issued_text,
                    "items_returned_text": items_returned_text,
                    "items_removed_text": items_removed_text,
                }

                sent = await self._send_notification_email(user, org, context)
                now = datetime.now(timezone.utc)
                if sent:
                    emails_sent += 1
                    # Mark all records as processed only on successful send
                    for rec in member_records:
                        rec.processed = True
                        rec.processed_at = now
                    records_processed += len(member_records)
                else:
                    # Email failed. Bump the attempt counter on every record so
                    # a chronically failing destination eventually stops looping.
                    max_attempts = (
                        max((rec.attempt_count or 0) for rec in member_records) + 1
                    )
                    for rec in member_records:
                        rec.attempt_count = (rec.attempt_count or 0) + 1
                        rec.last_attempt_at = now
                    if max_attempts >= _MAX_DELIVERY_ATTEMPTS:
                        # Exhausted retries — give up and mark processed so the
                        # next scheduled run doesn't pick these up again.
                        for rec in member_records:
                            rec.processed = True
                            rec.processed_at = now
                        records_processed += len(member_records)
                        logger.error(
                            f"Inventory notification for user {member_id} "
                            f"abandoned after {max_attempts} failed delivery "
                            f"attempts; check SMTP credentials"
                        )
                    else:
                        logger.warning(
                            f"Email send failed for user {member_id} "
                            f"(attempt {max_attempts}/{_MAX_DELIVERY_ATTEMPTS}); "
                            "will retry on next run"
                        )

                # Commit this member's unit of work before moving to the next.
                # Members share one session (grouped by org/member, not
                # per-org), so leaving this batched until a single trailing
                # commit meant a later member's failure could roll back every
                # earlier member's already-processed records too (CRON2-31-1).
                await self.db.commit()

            except Exception as e:
                logger.error(
                    f"Failed to process inventory notifications for user {member_id}: {e}"
                )
                # Roll back this member's failed unit of work. Since every
                # earlier member's work was already committed above, this
                # only discards the current, failed unit — it cannot poison
                # or lose any other member's processed records.
                await self.db.rollback()
                needs_refresh = True

        logger.info(
            f"Inventory notifications: {emails_sent} emails sent, {records_processed} records processed"
        )
        return {
            "task": "inventory_notifications",
            "emails_sent": emails_sent,
            "records_processed": records_processed,
        }

    # ------------------------------------------------------------------
    # Netting logic
    # ------------------------------------------------------------------

    def _net_actions(
        self, records: List[InventoryNotificationQueue]
    ) -> List[Dict[str, Any]]:
        """
        Net out offsetting actions for the same item_id.

        For quantity-based actions (issued/returned), quantities are
        subtracted.  For binary actions (assigned/unassigned,
        checked_out/checked_in) the actions cancel fully.

        Returns a list of dicts representing only the net changes.
        """
        # Accumulate per item_id: {action_type: total_quantity}
        per_item: Dict[str, Dict[InventoryActionType, int]] = defaultdict(
            lambda: defaultdict(int)
        )
        # Keep item metadata keyed by item_id
        item_meta: Dict[str, Dict[str, Any]] = {}

        for rec in records:
            key = rec.item_id or rec.item_name  # fallback if item was deleted
            per_item[key][rec.action_type] += rec.quantity
            # Store latest metadata
            item_meta[key] = {
                "item_id": rec.item_id,
                "item_name": rec.item_name,
                "item_serial_number": rec.item_serial_number,
                "item_asset_tag": rec.item_asset_tag,
            }

        net_items = []

        for item_key, actions in per_item.items():
            meta = item_meta[item_key]

            # Net offsetting pairs
            for action, opposite in _NETTING_PAIRS.items():
                if action in actions and opposite in actions:
                    net_qty = min(actions[action], actions[opposite])
                    actions[action] -= net_qty
                    actions[opposite] -= net_qty

            # Emit only non-zero net actions
            for action_type, qty in actions.items():
                if qty > 0:
                    net_items.append(
                        {
                            "action_type": action_type,
                            "quantity": qty,
                            **meta,
                        }
                    )

        return net_items

    # ------------------------------------------------------------------
    # Email rendering helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _format_item_parts(item: Dict[str, Any]) -> tuple:
        """Extract common display parts for a notification line item."""
        identifier = item.get("item_serial_number") or item.get("item_asset_tag") or ""
        qty_str = f" (x{item['quantity']})" if item["quantity"] > 1 else ""
        label = _ACTION_LABELS.get(item["action_type"], str(item["action_type"]))
        id_display = f" — {identifier}" if identifier else ""
        return item["item_name"], id_display, qty_str, label

    def _build_item_list_html(self, items: List[Dict[str, Any]], heading: str) -> str:
        if not items:
            return ""

        import html as _html

        rows = ""
        for item in items:
            name, id_display, qty_str, label = self._format_item_parts(item)
            # Escape member-supplied fields (item name + identifier) to prevent
            # HTML injection in the rendered email. qty_str and label are
            # derived from numeric/enum values and are safe.
            safe_name = _html.escape(str(name))
            safe_id = _html.escape(id_display)
            rows += (
                f"<li><strong>{safe_name}</strong>{safe_id}{qty_str} "
                f"<em>({label})</em></li>\n"
            )

        return f"""<h3 style="margin-top: 20px;">{_html.escape(heading)}</h3>
<ul style="margin: 8px 0; padding-left: 20px;">
{rows}</ul>"""

    def _build_item_list_text(self, items: List[Dict[str, Any]], heading: str) -> str:
        if not items:
            return ""

        lines = [f"{heading}:", ""]
        for item in items:
            name, id_display, qty_str, label = self._format_item_parts(item)
            lines.append(f"  - {name}{id_display}{qty_str} ({label})")

        return "\n".join(lines)

    # ------------------------------------------------------------------
    # Email sending
    # ------------------------------------------------------------------

    async def _send_notification_email(
        self,
        user: User,
        org: Optional[Organization],
        context: Dict[str, Any],
    ) -> bool:
        """Render and send the inventory change email."""
        subject = None
        html_body = None
        text_body = None

        # Try loading the admin-configured template
        if org:
            try:
                template_service = EmailTemplateService(self.db)
                template = await template_service.get_template(
                    str(org.id), EmailTemplateType.INVENTORY_CHANGE
                )
                if template:
                    subject, html_body, text_body = template_service.render(
                        template, context, organization=org
                    )
            except Exception as e:
                logger.warning(f"Failed to load inventory change email template: {e}")

        # Fallback to the shipped default, rendered the same way a stored
        # template is, so the shell's colourway and footer are filled too.
        # ``html_body`` is only ever set alongside a non-empty subject; the
        # second test states that for the type checker.
        if not subject or html_body is None:
            subject, html_body, text_body = EmailTemplateService.render_default(
                EmailTemplateType.INVENTORY_CHANGE, context, organization=org
            )

        # Send
        email_service = EmailService(organization=org)
        success, _ = await email_service.send_email(
            to_emails=[user.email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=self.db,
            template_type=EmailTemplateType.INVENTORY_CHANGE.value,
            # Copies were never added to this notice; logging it is not a
            # reason to start.
            apply_template_copies=False,
        )
        return success > 0

    # ------------------------------------------------------------------
    # Data loaders
    # ------------------------------------------------------------------

    async def _get_user(self, user_id: str) -> Optional[User]:
        result = await self.db.execute(select(User).where(User.id == user_id))
        user: Optional[User] = result.scalar_one_or_none()
        return user

    async def _get_organization(self, org_id: str) -> Optional[Organization]:
        result = await self.db.execute(
            select(Organization).where(Organization.id == org_id)
        )
        organization: Optional[Organization] = result.scalar_one_or_none()
        return organization
