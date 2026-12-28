"""
Property Return Reminder Service

Checks for dropped members who still have outstanding inventory items
past the 30-day and 90-day marks, and sends reminder notifications.

Runs daily as the ``property_return_reminders`` scheduled task, and on demand
through ``POST /users/property-return-reminders/process``. Each run sends a
member at most one reminder: the latest threshold they have passed, if it has
not been sent already.

The 30 and 90 days count from the drop's effective date -- the day the member
left, which an officer may have entered weeks after the fact -- not from when
the drop was recorded (``effective_separation_at``).
"""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from html import escape
from typing import Any, Dict, List, Optional, Sequence, Tuple
from zoneinfo import ZoneInfo

from loguru import logger
from sqlalchemy import ColumnElement, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.constants import ADMIN_NOTIFY_ROLE_SLUGS
from app.models.inventory import (
    CheckOutRecord,
    DepartureClearance,
    ItemAssignment,
    ItemIssuance,
    PropertyReturnReminder,
)
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User, UserStatus
from app.services.departure_clearance_service import settled_clearance_sources
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.member_service_history_service import (
    MemberServiceHistoryService,
    effective_separation_at,
)
from app.utils.counted import counted
from app.utils.held_positions import holds_any_position
from app.utils.item_value import unit_value
from app.utils.org_timezone import scheduling_timezone

# Reminder thresholds in days
REMINDER_THRESHOLDS: List[Dict[str, Any]] = [
    {"days": 30, "type": "30_day", "label": "30-Day"},
    {"days": 90, "type": "90_day", "label": "90-Day"},
]

# A reminder whose email failed is tried again on each run for this many days
# after the first attempt. Bounded so a mailbox that refuses everything is not
# written to every morning until the next reminder is due.
MEMBER_EMAIL_RETRY_DAYS = 7

# The return period a drop uses when no other is given, for a former member
# whose drop opened no departure clearance.
DEFAULT_RETURN_DAYS = 14


def latest_due_threshold(days_since_drop: int) -> Optional[Dict[str, Any]]:
    """The last reminder threshold a member ``days_since_drop`` days out has
    reached, or None before the first one."""
    due = [t for t in REMINDER_THRESHOLDS if days_since_drop >= t["days"]]
    return max(due, key=lambda t: t["days"]) if due else None


def dropped_at(member: User) -> datetime:
    """When ``member`` was dropped, as an aware UTC datetime.

    Both queries that feed this select only members whose
    ``status_changed_at`` is set, so a None here means the query changed, not
    that the data is odd -- fail loudly rather than date a drop to some default.
    """
    changed_at = member.status_changed_at
    if changed_at is None:
        raise ValueError(f"Dropped member {member.id} has no status_changed_at")
    if changed_at.tzinfo is None:
        changed_at = changed_at.replace(tzinfo=timezone.utc)
    return changed_at


class PropertyReturnReminderService:
    """Finds dropped members with overdue property and sends reminders."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def _effective_drops(
        self,
        organization_id: str,
        members: Sequence[User],
        org: Optional[Organization],
    ) -> Dict[str, datetime]:
        """Each dropped member's effective drop moment, keyed by member id.

        One query for every member's stints rather than one per member: the
        daily run walks the organization's whole dropped roster.
        """
        stints = await MemberServiceHistoryService(self.db).periods_by_user(
            organization_id, [str(m.id) for m in members]
        )
        tz = scheduling_timezone(org)
        return {
            str(m.id): effective_separation_at(
                dropped_at(m),
                stints.get(str(m.id), []),
                UserStatus(m.status),
                tz,
            )
            for m in members
        }

    @staticmethod
    def _to_local(dt: datetime, tz_name: str) -> datetime:
        """Convert a UTC datetime to the organization's local timezone."""
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        # A malformed stored org.timezone must not abort the whole reminder run
        # (process_reminders has no surrounding guard) — fall back like the
        # scheduled runners do.
        try:
            tz = ZoneInfo(tz_name or "America/New_York")
        except Exception:
            tz = ZoneInfo("America/New_York")
        return dt.astimezone(tz)

    async def process_reminders(
        self,
        organization_id: str,
    ) -> Dict[str, Any]:
        """
        Scan all dropped members in the organization and send any
        due reminders that haven't been sent yet.

        Returns a summary of what was processed.
        """
        now = datetime.now(timezone.utc)
        results: List[Dict[str, Any]] = []

        # Find all dropped members with a recorded drop date
        dropped_result = await self.db.execute(
            select(User).where(
                User.organization_id == organization_id,
                User.status.in_(
                    [UserStatus.DROPPED_VOLUNTARY, UserStatus.DROPPED_INVOLUNTARY]
                ),
                User.status_changed_at.isnot(None),
                User.deleted_at.is_(None),
            )
        )
        dropped_members = dropped_result.scalars().all()

        # Load organization for email and timezone
        org_result = await self.db.execute(
            select(Organization).where(Organization.id == str(organization_id))
        )
        org = org_result.scalar_one_or_none()
        org_name = org.name if org else "Department"
        org_tz = org.timezone if org and org.timezone else "America/New_York"
        drops = await self._effective_drops(organization_id, dropped_members, org)

        for member in dropped_members:
            dropped_on = drops[str(member.id)]
            days_since_drop = (now - dropped_on).days

            # Only the latest threshold the member has passed is considered. A
            # threshold the member has already gone past is superseded, never
            # sent late: this runs daily, and a member dropped 200 days ago
            # (the backlog when the schedule was first switched on) must get
            # one 90-day reminder, not a 30-day and a 90-day on the same
            # morning. Nothing needs recording for the superseded one -- once a
            # later threshold is due, an earlier one is never looked at again.
            threshold = latest_due_threshold(days_since_drop)
            if threshold is None:
                continue

            # Check if this reminder was already sent
            existing = await self.db.execute(
                select(PropertyReturnReminder).where(
                    PropertyReturnReminder.user_id == str(member.id),
                    PropertyReturnReminder.organization_id == organization_id,
                    PropertyReturnReminder.reminder_type == threshold["type"],
                )
            )
            earlier = existing.scalar_one_or_none()
            if earlier is not None and not self._may_retry_member(earlier, now):
                continue  # Already sent

            # Not what a clearance wrote off or waived: the department has
            # already said it does not want those back.
            items_info = await self._get_outstanding_items(
                str(member.id), organization_id, include_settled=False
            )
            if items_info["count"] == 0:
                continue  # Nothing to remind about

            if earlier is not None:
                sent = await self._retry_member_email(
                    earlier,
                    member=member,
                    org=org,
                    org_name=org_name,
                    org_tz=org_tz,
                    organization_id=organization_id,
                    threshold=threshold,
                    days_since_drop=days_since_drop,
                    items_info=items_info,
                    dropped_on=dropped_on,
                )
                if sent is not None:
                    results.append(sent)
                continue

            # Generate and send the reminder
            reminder_result = await self._send_reminder(
                member=member,
                org=org,
                org_name=org_name,
                org_tz=org_tz,
                organization_id=organization_id,
                threshold=threshold,
                days_since_drop=days_since_drop,
                items_info=items_info,
                dropped_on=dropped_on,
            )
            results.append(reminder_result)

        return {
            "organization_id": organization_id,
            "processed_at": now.isoformat(),
            "dropped_members_checked": len(dropped_members),
            "reminders_sent": sum(1 for r in results if r["member_email_sent"]),
            # The officers were told of these; the member was not reached.
            "members_not_emailed": sum(
                1 for r in results if not r["member_email_sent"]
            ),
            "details": results,
        }

    async def get_overdue_returns(
        self,
        organization_id: str,
    ) -> List[Dict[str, Any]]:
        """
        Get a list of all dropped members who still have outstanding
        inventory items, with days-since-drop and item details.
        """
        now = datetime.now(timezone.utc)

        # Load organization for timezone
        org_result = await self.db.execute(
            select(Organization).where(Organization.id == str(organization_id))
        )
        org = org_result.scalar_one_or_none()
        org_tz = org.timezone if org and org.timezone else "America/New_York"

        dropped_result = await self.db.execute(
            select(User)
            .where(
                User.organization_id == organization_id,
                User.status.in_(
                    [UserStatus.DROPPED_VOLUNTARY, UserStatus.DROPPED_INVOLUNTARY]
                ),
                User.status_changed_at.isnot(None),
                User.deleted_at.is_(None),
            )
            .order_by(User.status_changed_at.asc())
        )
        dropped_members = dropped_result.scalars().all()
        drops = await self._effective_drops(organization_id, dropped_members, org)

        overdue_list = []
        # Oldest effective drop first. The query's status_changed_at order is
        # the recording order, which a back-dated drop does not follow.
        for member in sorted(dropped_members, key=lambda m: drops[str(m.id)]):
            items_info = await self._get_outstanding_items(
                str(member.id), organization_id
            )
            if items_info["count"] == 0:
                continue

            dropped_on = drops[str(member.id)]
            days_since_drop = (now - dropped_on).days

            # Check which reminders have been sent
            reminder_result = await self.db.execute(
                select(PropertyReturnReminder).where(
                    PropertyReturnReminder.user_id == str(member.id),
                    PropertyReturnReminder.organization_id == organization_id,
                )
            )
            reminders = reminder_result.scalars().all()

            local_drop_date = self._to_local(dropped_on, org_tz)
            overdue_list.append(
                {
                    "user_id": str(member.id),
                    "member_name": member.display_name,
                    "email": member.email,
                    "status": member.status.value if member.status else None,
                    "dropped_date": local_drop_date.strftime("%Y-%m-%d"),
                    "days_since_drop": days_since_drop,
                    "items_outstanding": items_info["count"],
                    "total_value": float(items_info["total_value"]),
                    "items": items_info["items"],
                    "reminders_sent": [
                        r.reminder_type for r in reminders if r.sent_to_member
                    ],
                    # Recorded, and the officers told, but nothing reached the
                    # member: no address, the template switched off, or a
                    # failed send.
                    "reminders_not_emailed": [
                        r.reminder_type for r in reminders if not r.sent_to_member
                    ],
                }
            )

        return overdue_list

    # ------------------------------------------------------------------
    # Private helpers
    # ------------------------------------------------------------------

    async def _get_outstanding_items(
        self,
        user_id: str,
        organization_id: str,
        *,
        include_settled: bool = True,
    ) -> Dict[str, Any]:
        """Get count and value of items still assigned/checked out to a member.

        The staff list keeps items a clearance settled, because the item itself
        still has to be updated; the member's own reminders leave them out.
        """
        assignment_filter: list[ColumnElement[bool]] = []
        checkout_filter: list[ColumnElement[bool]] = []
        issuance_filter: list[ColumnElement[bool]] = []
        if not include_settled:
            assignment_filter.append(
                ItemAssignment.id.not_in(
                    settled_clearance_sources(user_id, organization_id, "assignment")
                )
            )
            checkout_filter.append(
                CheckOutRecord.id.not_in(
                    settled_clearance_sources(user_id, organization_id, "checkout")
                )
            )
            issuance_filter.append(
                ItemIssuance.id.not_in(
                    settled_clearance_sources(user_id, organization_id, "issuance")
                )
            )

        # Active assignments
        assign_result = await self.db.execute(
            select(ItemAssignment)
            .where(
                ItemAssignment.organization_id == organization_id,
                ItemAssignment.user_id == user_id,
                ItemAssignment.is_active == True,  # noqa: E712
                *assignment_filter,
            )
            .options(selectinload(ItemAssignment.item))
        )
        assignments = assign_result.scalars().all()

        # Active checkouts
        checkout_result = await self.db.execute(
            select(CheckOutRecord)
            .where(
                CheckOutRecord.organization_id == organization_id,
                CheckOutRecord.user_id == user_id,
                CheckOutRecord.is_returned == False,  # noqa: E712
                *checkout_filter,
            )
            .options(selectinload(CheckOutRecord.item))
        )
        checkouts = checkout_result.scalars().all()

        # Units issued from a pool and not returned, such as uniform pieces.
        # The return letter, the departure clearance and auto-archiving all
        # count them, so a member holding only these is reminded too.
        issuance_result = await self.db.execute(
            select(ItemIssuance)
            .where(
                ItemIssuance.organization_id == organization_id,
                ItemIssuance.user_id == user_id,
                ItemIssuance.is_returned.is_(False),
                *issuance_filter,
            )
            .options(selectinload(ItemIssuance.item))
        )
        issuances = issuance_result.scalars().all()

        items = []
        # Accumulate as Decimal — this total is persisted to the Numeric
        # total_value_outstanding column and shown to the member as the value of
        # overdue property, so float accumulation drift must not reach it (the
        # FIN-7 / LIFE-1 money class). Per-item output values stay float for the
        # existing JSON shape.
        total_value = Decimal("0")

        for a in assignments:
            val = unit_value(a.item) or Decimal("0")
            total_value += val
            items.append(
                {
                    "name": a.item.name,
                    "serial_number": a.item.serial_number or "-",
                    "asset_tag": a.item.asset_tag or "-",
                    "value": float(val),
                    "type": "assigned",
                }
            )

        for c in checkouts:
            val = unit_value(c.item) or Decimal("0")
            total_value += val
            items.append(
                {
                    "name": c.item.name,
                    "serial_number": c.item.serial_number or "-",
                    "asset_tag": c.item.asset_tag or "-",
                    "value": float(val),
                    "type": "checked_out",
                }
            )

        for issued in issuances:
            quantity = issued.quantity_issued or 1
            val = (unit_value(issued.item) or Decimal("0")) * quantity
            total_value += val
            name = issued.item.name
            items.append(
                {
                    "name": f"{name} (x{quantity})" if quantity > 1 else name,
                    "serial_number": "-",
                    "asset_tag": issued.item.asset_tag or "-",
                    "value": float(val),
                    "type": "issued",
                }
            )

        return {"count": len(items), "total_value": total_value, "items": items}

    async def _return_deadline(
        self, member_id: str, organization_id: str, dropped_on: datetime
    ) -> datetime:
        """The deadline the member was given in the letter sent when they left.

        The drop's departure clearance holds it. Without one, the period a drop
        uses by default is counted from the drop.
        """
        deadline: Optional[datetime] = await self.db.scalar(
            select(DepartureClearance.return_deadline)
            .where(
                DepartureClearance.organization_id == organization_id,
                DepartureClearance.user_id == member_id,
                DepartureClearance.return_deadline.is_not(None),
                # A member who left before, came back and left again has an
                # older clearance with a deadline of its own.
                DepartureClearance.return_deadline >= dropped_on,
            )
            .order_by(DepartureClearance.initiated_at.desc())
            .limit(1)
        )
        return deadline or dropped_on + timedelta(days=DEFAULT_RETURN_DAYS)

    @staticmethod
    def _may_retry_member(reminder: PropertyReturnReminder, now: datetime) -> bool:
        """Whether a recorded reminder never reached the member and still may."""
        if reminder.sent_to_member or reminder.sent_at is None:
            return False
        first_try = reminder.sent_at
        if first_try.tzinfo is None:
            first_try = first_try.replace(tzinfo=timezone.utc)
        return now - first_try <= timedelta(days=MEMBER_EMAIL_RETRY_DAYS)

    async def _retry_member_email(
        self, reminder: PropertyReturnReminder, **details: Any
    ) -> Optional[Dict[str, Any]]:
        """Send a reminder the member never got; the officers know already."""
        sent, _why_not = await self._email_member(**details)
        if not sent:
            return None
        reminder.sent_to_member = True
        await self.db.commit()
        member: User = details["member"]
        items_info: Dict[str, Any] = details["items_info"]
        return {
            "user_id": str(member.id),
            "member_name": member.display_name,
            "reminder_type": reminder.reminder_type,
            "days_since_drop": details["days_since_drop"],
            "items_outstanding": items_info["count"],
            "total_value": float(items_info["total_value"]),
            "member_email_sent": True,
            "admin_email_sent": False,
        }

    async def _email_member(
        self,
        member: User,
        org: Optional[Organization],
        org_name: str,
        org_tz: str,
        organization_id: str,
        threshold: Dict[str, Any],
        days_since_drop: int,
        items_info: Dict[str, Any],
        dropped_on: datetime,
    ) -> Tuple[bool, str]:
        """Email the member their reminder.

        Returns whether it was sent and, when it was not, why.
        """
        from app.services.email_template_service import (
            build_items_list_html,
            build_items_list_text,
        )

        items = items_info.get("items", [])
        total_val = items_info.get("total_value", 0.0)
        items_html = build_items_list_html(items, total_val)
        items_text = build_items_list_text(items, total_val)

        deadline = await self._return_deadline(
            str(member.id), organization_id, dropped_on
        )
        return_deadline_display = self._to_local(deadline, org_tz).strftime("%B %d, %Y")

        context = {
            "member_name": member.display_name,
            "organization_name": org_name,
            "item_count": str(items_info["count"]),
            "total_value": f"{total_val:,.2f}",
            "items_list_html": items_html,
            "items_list_text": items_text,
            "days_since_drop": str(days_since_drop),
            "return_deadline": return_deadline_display,
        }

        subject: Optional[str] = None
        html_body: Optional[str] = None
        text_body: Optional[str] = None

        # Try loading the admin-configured template
        try:
            from app.models.email_template import EmailTemplateType
            from app.services.email_template_service import EmailTemplateService

            tmpl_svc = EmailTemplateService(self.db)
            template = await tmpl_svc.get_template(
                organization_id, EmailTemplateType.PROPERTY_RETURN_REMINDER
            )
            if template:
                subject, html_body, text_body = tmpl_svc.render(
                    template, context, organization=org
                )
        except Exception as tmpl_err:
            logger.warning(
                f"Failed to load property_return_reminder template, using default: {tmpl_err}"
            )

        # Fall back to the shipped default, rendered the same way a stored
        # template is — which also escapes the member's name, as the
        # template path always did.
        if not subject or html_body is None:
            from app.models.email_template import EmailTemplateType
            from app.services.email_template_service import EmailTemplateService

            subject, html_body, text_body = EmailTemplateService.render_default(
                EmailTemplateType.PROPERTY_RETURN_REMINDER, context, organization=org
            )

        if not member.email:
            return False, "no email address is on file"
        # The department may have switched the template off. The officers'
        # summary still goes out and says so.
        if await EmailTemplateService(self.db).is_switched_off(
            organization_id, EmailTemplateType.PROPERTY_RETURN_REMINDER
        ):
            return False, "this email is turned off in Email Templates"
        try:
            from app.services.email_service import EmailService

            success, _ = await EmailService(org).send_email(
                to_emails=[member.email],
                subject=subject,
                html_body=html_body,
                text_body=text_body,
                db=self.db,
                template_type=EmailTemplateType.PROPERTY_RETURN_REMINDER.value,
                # The member's notice is sent without the template's copies, as
                # it always was: the officers get the summary instead.
                apply_template_copies=False,
            )
        except Exception as e:
            logger.error(
                "Failed to send the {} property return reminder to member {}: {}",
                threshold["type"],
                member.id,
                e,
            )
            success = 0
        return (True, "") if success > 0 else (False, "the email could not be sent")

    async def _send_reminder(
        self,
        member: User,
        org: Optional[Organization],
        org_name: str,
        org_tz: str,
        organization_id: str,
        threshold: Dict[str, Any],
        days_since_drop: int,
        items_info: Dict[str, Any],
        dropped_on: Optional[datetime] = None,
    ) -> Dict[str, Any]:
        """Email the member and the officers, and record the reminder.

        ``dropped_on`` is the effective drop moment the caller counted
        ``days_since_drop`` from; without it the recording is used.
        """
        reminder_label = threshold["label"]
        reminder_type = threshold["type"]
        dropped_on = dropped_on or dropped_at(member)
        drop_date_display = self._to_local(dropped_on, org_tz).strftime("%B %d, %Y")
        drop_type_display = (
            member.status.value.replace("_", " ").title()
            if member.status
            else "Dropped"
        )

        member_sent, why_not = await self._email_member(
            member=member,
            org=org,
            org_name=org_name,
            org_tz=org_tz,
            organization_id=organization_id,
            threshold=threshold,
            days_since_drop=days_since_drop,
            items_info=items_info,
            dropped_on=dropped_on,
        )

        # Send summary to admin/quartermaster
        admin_sent = False
        admin_subject = (
            f"{reminder_label} Overdue Property: {member.display_name} — "
            f"{items_info['count']} items (${items_info['total_value']:,.2f})"
        )
        admin_html = (
            f"<p><strong>{reminder_label} property return reminder</strong> "
            f"{'was sent to' if member_sent else 'was not sent to'} "
            f"<strong>{escape(member.display_name)}</strong> ({escape(member.email or 'no email')})"
            f"{'' if member_sent else ': ' + why_not}.</p>"
            f"<p>Separation: {escape(drop_date_display)} ({escape(drop_type_display)})<br/>"
            f"Days Since Drop: {days_since_drop}<br/>"
            f"Items Outstanding: {items_info['count']}<br/>"
            f"Total Value: ${items_info['total_value']:,.2f}</p>"
            f"<p>Member email sent: {'Yes' if member_sent else 'No'}</p>"
        )
        # Find admin users to notify
        admin_result = await self.db.execute(
            select(User)
            .where(
                User.organization_id == organization_id,
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
            .options(selectinload(User.roles))
        )
        admins = admin_result.scalars().all()
        notified = [u for u in admins if holds_any_position(u, ADMIN_NOTIFY_ROLE_SLUGS)]
        admin_emails = [
            u.email
            for u in notified
            if u.email
            and member_receives_email(
                u.notification_preferences,
                EmailKind.MEMBERSHIP_ADMIN,
                department_required_kinds(org),
            )
        ]

        # A bell entry for every officer above, emailed or not; committed with
        # the reminder record below, which is also what stops a rerun.
        from app.services.officer_alert_copies import add_in_app_copies

        await add_in_app_copies(
            self.db,
            organization_id=str(organization_id),
            recipient_ids=[str(u.id) for u in notified],
            category="property_return",
            subject=admin_subject[:500],
            message=(
                f"{reminder_label} property return reminder for "
                f"{member.display_name}: {counted(items_info['count'], 'item')} "
                f"outstanding (${items_info['total_value']:,.2f})."
                + ("" if member_sent else f" The member was not emailed: {why_not}.")
            ),
            action_url=f"/members/{member.id}",
            metadata={"user_id": str(member.id), "reminder_type": reminder_type},
        )

        if admin_emails:
            try:
                from app.services.email_service import EmailService

                email_svc = EmailService(org)
                success, _ = await email_svc.send_email(
                    to_emails=admin_emails,
                    subject=admin_subject,
                    html_body=admin_html,
                    text_body=f"{reminder_label} overdue property: {member.display_name} - {items_info['count']} items (${items_info['total_value']:,.2f})",
                    db=self.db,
                    template_type="property_return_officer_summary",
                )
                admin_sent = success > 0
            except Exception as e:
                logger.error(f"Failed to send {reminder_type} admin notification: {e}")

        # Record the reminder
        from app.core.utils import generate_uuid

        reminder = PropertyReturnReminder(
            id=generate_uuid(),
            organization_id=organization_id,
            user_id=str(member.id),
            reminder_type=reminder_type,
            items_outstanding=items_info["count"],
            total_value_outstanding=items_info["total_value"],
            sent_to_member=member_sent,
            sent_to_admin=admin_sent,
        )
        self.db.add(reminder)
        await self.db.commit()

        result = {
            "user_id": str(member.id),
            "member_name": member.display_name,
            "reminder_type": reminder_type,
            "days_since_drop": days_since_drop,
            "items_outstanding": items_info["count"],
            "total_value": float(items_info["total_value"]),
            "member_email_sent": member_sent,
            "admin_email_sent": admin_sent,
        }
        logger.info(f"Sent {reminder_type} property return reminder: {result}")
        return result
