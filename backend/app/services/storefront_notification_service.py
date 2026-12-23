"""
Storefront Notification Service

Builds and sends the storefront's outbound email: order confirmations, order
updates, payment reminders and receipts, and the order-window announcements
(open / closing soon / closed).

Every notice is editable in Communications → Email Templates. Each ``send_*``
below builds two things: the message as this module has always composed it
(inline HTML through ``wrap_email_body``), and a *context* of variables. If the
organization has a template row for that notice, the template is rendered
against the context and the coded message is unused; otherwise the coded
message goes out. A department that never opens that screen therefore receives
exactly what it received before templates existed.

The context carries computed parts as ready-made HTML — ``items_table_html``,
``payment_block_html`` and friends, registered in ``_RAW_HTML_VARIABLES``.
That is the same arrangement property return reminders use for
``items_list_html``: the template system substitutes ``{{name}}`` and has no
loops, so a table of order lines cannot be expressed in a template body and is
injected into one instead. See ``email_templates_storefront`` for the default
bodies and the full variable list.

Settings still carry the wording that is per-department rather than per-notice:
``payment_instructions``, ``receipt_footer``, the window's
``pickup_instructions``, and the free-text message each announcement accepts.

Whether a notice goes out at all is decided by the caller, not here. Every
method below is switched by exactly one ``StoreSettings`` flag, checked in
``StorefrontService``:

===========================  =================================================
Notice                       Switch
===========================  =================================================
send_order_confirmation      ``send_order_confirmation``
send_admin_new_order         ``notify_admins_on_order``
send_order_update (status)   ``send_status_updates``
send_order_cancelled         ``send_status_updates``
send_order_update (waive,    ``send_payment_receipts``
refund)
send_payment_received        ``send_payment_receipts``
send_payment_reminder        ``send_payment_reminders``
send_window_opened           ``send_window_opened`` (+ the window's own
                             ``notify_on_open``)
send_window_closing_soon     ``send_window_closing_reminder``
send_window_closed           ``send_window_closed``
send_vendor_order_placed     ``send_vendor_order_updates``
===========================  =================================================

The one exception is ``send_order_update`` raised by ``add_order_message``,
which is a message a quartermaster typed and asked to send rather than a notice
the module raised on its own.
"""

import html as _html
from decimal import Decimal
from typing import Any, Dict, List, Optional, Tuple

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.constants import ADMIN_NOTIFY_ROLE_SLUGS
from app.core.security import email_fingerprints
from app.models.email_template import EmailTemplate, EmailTemplateType
from app.models.storefront import (
    StoreOrder,
    StoreOrderWindow,
    StorePaymentMethod,
    StoreSettings,
)
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.email_service import EmailService, wrap_email_body
from app.services.email_template_service import EmailTemplateService
from app.services.email_templates_storefront import (
    render_default_text,
    tidy_text,
    with_text_variables,
)
from app.services.email_theme import (
    ACCENT_AMBER,
    ACCENT_BLUE,
    ACCENT_GREEN,
    ACCENT_RED,
    ACCENT_VIOLET,
    TABLE_STYLE,
    TD_STYLE,
    TFOOT_STYLE,
    TH_STYLE,
)
from app.utils.org_timezone import format_in_org_timezone
from app.utils.storefront_payments import (
    PayPalAccount,
    amount_owed,
    build_payment_options,
    format_money,
)

# Header banner colour by notice kind. Aliased rather than re-declared so a
# coded fallback and its default template cannot drift apart.
_HEADER_BLUE = ACCENT_BLUE

# Not an EmailTemplateType: this notice has no editable template, so it always
# takes the coded body. The value still names it in Message History.
ADMIN_ORDER_CANCELLED = "storefront_order_cancelled_admin"

# Which member email choice governs each notice. Notices absent here are
# receipts for the member's own order (EmailKind.STORE_RECEIPTS), which are
# required and so need no lookup.
_EMAIL_KIND_BY_TEMPLATE: Dict[str, EmailKind] = {
    "storefront_payment_reminder": EmailKind.STORE_BALANCE,
    "storefront_window_open": EmailKind.STORE_ANNOUNCEMENTS,
    "storefront_window_closing": EmailKind.STORE_ANNOUNCEMENTS,
    "storefront_window_closed": EmailKind.STORE_ANNOUNCEMENTS,
    "storefront_vendor_order_placed": EmailKind.STORE_ANNOUNCEMENTS,
    "storefront_new_order_admin": EmailKind.MEMBERSHIP_ADMIN,
    ADMIN_ORDER_CANCELLED: EmailKind.MEMBERSHIP_ADMIN,
}
_HEADER_GREEN = ACCENT_GREEN
_HEADER_AMBER = ACCENT_AMBER
_HEADER_RED = ACCENT_RED


# Keyed by StorePaymentMethod, a str enum, so a raw stored string looks up too.
_METHOD_LABELS: Dict[str, str] = {
    StorePaymentMethod.VENMO: "Venmo",
    StorePaymentMethod.PAYPAL: "PayPal",
    StorePaymentMethod.CASH_APP: "Cash App",
    StorePaymentMethod.ZELLE: "Zelle",
    StorePaymentMethod.CASH: "Cash",
    StorePaymentMethod.CHECK: "Check",
    StorePaymentMethod.PAYROLL_DEDUCTION: "Payroll deduction",
    StorePaymentMethod.OTHER: "Other",
}


def payment_method_label(method: Any) -> str:
    """A payment method as the store screens name it."""
    raw = getattr(method, "value", method)
    return _METHOD_LABELS.get(raw, str(raw))


def _cell(content: str, align: str = "left", bold: bool = False) -> str:
    weight = "font-weight:600;" if bold else ""
    return f'<td style="{TD_STYLE}text-align:{align};{weight}">{content}</td>'


class StorefrontNotificationService:
    """Sends the storefront's member- and admin-facing email."""

    def __init__(
        self, db: AsyncSession, capture: Optional[List[Dict[str, Any]]] = None
    ):
        """*capture* diverts composed messages into a list instead of sending.

        This is how the settings screen previews a notice. Rendering the
        preview through the real ``send_*`` method — rather than a parallel
        "what it would look like" builder — is the point: a preview that is
        assembled separately drifts from the email, and a quartermaster who
        approved the preview would be approving something else.
        """
        self.db = db
        # Filled by the owning StorefrontService's get_settings; see
        # StorefrontService.connected_paypal. Empty means the store's own
        # PayPal link and email, which is also the fallback.
        self.connected_paypal: Dict[str, Optional[PayPalAccount]] = {}
        self._capture = capture
        self._templates: Dict[Tuple[str, str], Optional[EmailTemplate]] = {}
        self._switched_off_cache: Dict[Tuple[str, str], bool] = {}

    # ------------------------------------------------------------------
    # Recipients
    # ------------------------------------------------------------------

    async def _get_organization(self, organization_id: str) -> Optional[Organization]:
        result = await self.db.execute(
            select(Organization).where(Organization.id == str(organization_id))
        )
        organization: Optional[Organization] = result.scalar_one_or_none()
        return organization

    async def get_member_recipients(self, organization_id: str) -> List[str]:
        """Every active member of the org with an email address."""
        result = await self.db.execute(
            select(User.email).where(
                User.organization_id == str(organization_id),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
                User.email.isnot(None),
            )
        )
        return [email for email in result.scalars().all() if email]

    async def get_admin_recipients(
        self, organization_id: str, settings: Optional[StoreSettings]
    ) -> List[str]:
        """Store managers plus any extra addresses configured in settings.

        Admin-ness is a *position* slug, not a column on User — a member can
        hold several positions — so the roles relationship is eager-loaded and
        matched against the shared ADMIN_NOTIFY_ROLE_SLUGS list. Scoped to
        ``ACTIVE_ACCOUNT_STATUSES`` like its sibling ``get_member_recipients``
        and ``get_admin_user_ids`` above/below it — a retired or dropped
        quartermaster who still carries the position (nothing revokes it on
        a status change) must not keep receiving every new order's customer
        name, email and shipping address by mail indefinitely (CLAUDE.md
        Pitfall #32).
        """
        result = await self.db.execute(
            select(User)
            .where(
                User.organization_id == str(organization_id),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.email.isnot(None),
                User.deleted_at.is_(None),
            )
            .options(selectinload(User.roles))
        )
        recipients = set()
        for user in result.scalars().all():
            if not user.email:
                continue
            slugs = [role.slug for role in (user.roles or [])]
            if any(slug in slugs for slug in ADMIN_NOTIFY_ROLE_SLUGS):
                recipients.add(user.email)
        for extra in (settings.notify_emails if settings else None) or []:
            if isinstance(extra, str) and extra.strip():
                recipients.add(extra.strip())
        return sorted(recipients)

    # ------------------------------------------------------------------
    # Shared body fragments
    # ------------------------------------------------------------------

    def _items_table(self, order: StoreOrder, currency: str) -> str:
        rows = ""
        for item in order.items:
            name = _html.escape(item.product_name or "")
            if item.variant_label:
                name += (
                    '<br><span style="color:#6b7280;font-size:12px;">'
                    f"{_html.escape(item.variant_label)}</span>"
                )
            if item.personalization_text:
                # Member-entered text rendered into HTML email — escape it.
                name += (
                    '<br><span style="color:#6b7280;font-size:12px;">'
                    f"&ldquo;{_html.escape(item.personalization_text)}&rdquo;</span>"
                )
            rows += (
                "<tr>"
                + _cell(name)
                + _cell(str(item.quantity), align="center")
                + _cell(format_money(item.unit_price, currency), align="right")
                + _cell(format_money(item.line_total, currency), align="right")
                + "</tr>"
            )

        totals = ""
        if Decimal(order.tax_amount or 0) > 0:
            totals += (
                '<tr><td colspan="3" style="padding:4px 12px;text-align:right;">Tax</td>'
                f'<td style="padding:4px 12px;text-align:right;">'
                f"{format_money(order.tax_amount, currency)}</td></tr>"
            )
        if Decimal(order.shipping_amount or 0) > 0:
            totals += (
                '<tr><td colspan="3" style="padding:4px 12px;text-align:right;">'
                "Shipping</td>"
                f'<td style="padding:4px 12px;text-align:right;">'
                f"{format_money(order.shipping_amount, currency)}</td></tr>"
            )
        if Decimal(order.discount_amount or 0) > 0:
            totals += (
                '<tr><td colspan="3" style="padding:4px 12px;text-align:right;">'
                "Discount</td>"
                f'<td style="padding:4px 12px;text-align:right;">'
                f"-{format_money(order.discount_amount, currency)}</td></tr>"
            )
        totals += (
            f'<tr><td colspan="3" style="{TFOOT_STYLE}text-align:right;">Total</td>'
            f'<td style="{TFOOT_STYLE}text-align:right;">'
            f"{format_money(order.total, currency)}</td></tr>"
        )

        return (
            f'<table style="{TABLE_STYLE}">'
            "<thead><tr>"
            f'<th style="{TH_STYLE}text-align:left;">Item</th>'
            f'<th style="{TH_STYLE}text-align:center;">Qty</th>'
            f'<th style="{TH_STYLE}text-align:right;">Price</th>'
            f'<th style="{TH_STYLE}text-align:right;">Total</th>'
            f"</tr></thead><tbody>{rows}{totals}</tbody></table>"
        )

    def _payment_block(
        self,
        order: StoreOrder,
        settings: Optional[StoreSettings],
        currency: str,
    ) -> str:
        """Render 'how to pay' with a button per configured payment app.

        Every accepted method is offered, not only the one picked at checkout:
        the member is reading this on a phone that may or may not have the app
        they chose, and the money only has to arrive.
        """
        balance = amount_owed(order)
        if balance <= 0 or not settings:
            return ""

        options = build_payment_options(
            settings,
            balance,
            order.order_number,
            self.connected_paypal.get(str(settings.organization_id)),
        )
        lines: List[str] = [
            f"<p><strong>Balance due: {format_money(balance, currency)}</strong></p>"
        ]

        chosen = order.payment_method
        if chosen:
            options.sort(key=lambda o: o["method"] != chosen.value)

        buttons: List[str] = []
        for option in options:
            detail = self._payment_option_detail(option, order.order_number)
            if detail:
                lines.append(detail)
            url = option.get("payment_url")
            if url:
                buttons.append(
                    f'<a href="{_html.escape(url, quote=True)}" '
                    f'style="display:inline-block;background:{ACCENT_VIOLET};'
                    "color:#ffffff;padding:10px 18px;border-radius:6px;"
                    'text-decoration:none;font-weight:600;margin:0 8px 8px 0;">'
                    f"Pay with {_html.escape(option['label'])}</a>"
                )

        if buttons:
            lines.append(f"<p>{''.join(buttons)}</p>")

        if settings.payment_instructions:
            lines.append(
                '<p class="fineprint" style="white-space:pre-line;">'
                f"{_html.escape(settings.payment_instructions)}</p>"
            )

        # The panel, not loose paragraphs: the balance and the pay buttons are
        # the one thing in a store email the member has to act on, and the
        # shell's .details treatment is what marks that out. Left bare they
        # read as more of the receipt.
        return (
            f'<div class="details" style="border-left-color: {ACCENT_VIOLET};">'
            + "".join(lines)
            + "</div>"
        )

    def _payment_option_detail(
        self, option: Dict[str, Any], reference: str
    ) -> Optional[str]:
        """One line telling the member where to send it and what to reference."""
        label = _html.escape(option["label"])
        handle = option.get("handle")
        parts: List[str] = []

        if handle:
            sentence = (
                f"Send payment on {label} to <strong>{_html.escape(handle)}</strong>"
            )
            # Only ask the member to type the order number when the link will
            # not carry it for them.
            if not option.get("prefills_reference"):
                sentence += f" and reference <strong>{_html.escape(reference)}</strong>"
            parts.append(f"<p>{sentence}.</p>")

        instructions = option.get("instructions")
        if instructions:
            parts.append(
                '<p style="white-space:pre-line;">' f"{_html.escape(instructions)}</p>"
            )
        return "".join(parts) or None

    def _order_context(
        self, order: StoreOrder, settings: Optional[StoreSettings], currency: str
    ) -> Dict[str, Any]:
        """The variables every order notice's template can use.

        Computed parts arrive as ready-made HTML (see
        ``email_templates_storefront``) because the template system has no
        loops: an item table cannot be expressed in ``{{variable}}`` syntax.
        """
        balance = amount_owed(order)
        store_name = (settings.store_name if settings else None) or "Department Store"
        return {
            "order_number": order.order_number or "",
            "customer_name": order.customer_name or "",
            "first_name": (order.customer_name or "").split(" ")[0],
            "store_name": store_name,
            "order_total": format_money(order.total, currency),
            "balance_due": format_money(balance, currency),
            "items_table_html": self._items_table(order, currency),
            "payment_block_html": self._payment_block(order, settings, currency),
        }

    def _window_context(
        self, window: StoreOrderWindow, settings: Optional[StoreSettings], extra: str
    ) -> Dict[str, Any]:
        """The variables every window notice's template can use."""
        store_name = (settings.store_name if settings else None) or "Department Store"
        description = ""
        if window.description:
            description = (
                '<p style="white-space:pre-line;">'
                f"{_html.escape(window.description)}</p>"
            )
        pickup = ""
        if window.pickup_instructions:
            pickup = (
                '<p style="white-space:pre-line;color:#6b7280;">'
                f"{_html.escape(window.pickup_instructions)}</p>"
            )
        return {
            "window_name": window.name or "",
            "store_name": store_name,
            "window_description_html": description,
            "window_extra_html": extra,
            "pickup_instructions_html": pickup,
        }

    # ------------------------------------------------------------------
    # Delivery
    # ------------------------------------------------------------------

    async def _load_template(
        self, organization_id: Optional[str], template_type: str
    ) -> Optional[EmailTemplate]:
        """The org's edited version of this notice, if it has one.

        Cached per service instance: a payment-reminder run walks up to 200
        orders, and each would otherwise re-read the same row.

        The cache key includes the organization. Today every caller builds one
        service per org, so the id alone would do — but a cache that is only
        correct because of how it happens to be called is one refactor away
        from serving org A's wording to org B's members.
        """
        if not organization_id:
            return None
        key = (str(organization_id), template_type)
        if key in self._templates:
            return self._templates[key]

        template: Optional[EmailTemplate] = None
        try:
            # The notice keys double as EmailTemplateType values; anything the
            # enum does not know has no template and takes the coded body.
            enum_type = EmailTemplateType(template_type)
            service = EmailTemplateService(self.db)
            template = await service.get_template(organization_id, enum_type)
        except ValueError:
            self._templates[key] = None
            return None
        except Exception as exc:
            # A template that will not load must not stop the notice: the
            # coded body below is a complete email on its own.
            logger.warning(
                f"Storefront template '{template_type}' failed to load, "
                f"using the built-in body: {exc}"
            )
        self._templates[key] = template
        return template

    async def _switched_off(
        self, organization: Optional[Organization], template_type: str
    ) -> bool:
        """Whether the department switched this notice off.

        Not consulted by the preview, which shows what the notice says
        whether or not it is currently sent.
        """
        if organization is None:
            return False
        try:
            enum_type = EmailTemplateType(template_type)
        except ValueError:
            return False
        key = (str(organization.id), template_type)
        if key in self._switched_off_cache:
            return self._switched_off_cache[key]
        try:
            switched_off = await EmailTemplateService(self.db).is_switched_off(
                str(organization.id), enum_type
            )
        except Exception as exc:
            # Fails open, as a template that will not load does above.
            logger.warning(
                "Storefront notice {} switch could not be read; sending: {}",
                template_type,
                exc,
            )
            return False
        self._switched_off_cache[key] = switched_off
        return switched_off

    async def _send(
        self,
        organization: Optional[Organization],
        recipients: List[str],
        subject: str,
        title: str,
        body_html: str,
        template_type: str,
        context: Optional[Dict[str, Any]] = None,
        header_color: str = _HEADER_BLUE,
        bcc: bool = False,
        text_fallback: str = "",
    ) -> int:
        """Compose one notice and send it; returns successful send count.

        *subject*, *title* and *body_html* are the built-in message. If the
        organization has edited this notice in Email Templates, that template
        is rendered against *context* instead and these become the fallback —
        so a department that has never opened that screen receives exactly
        what this module has always sent.

        The plain-text part is the default template's text body filled from
        the same *context* in both cases, unless an edited template carries a
        text body of its own; see ``email_templates_storefront`` for the
        ``_text`` variables that make it a full copy of the HTML. A notice with
        no template of its own supplies *text_fallback* instead.
        """
        addresses = [address for address in recipients if address]
        if not addresses:
            return 0

        filled = with_text_variables(context or {})
        template = await self._load_template(
            str(organization.id) if organization else None, template_type
        )
        # build_context supplies the department's footer and contact details,
        # which the HTML closes with too; without it the coded text ended on
        # an empty {{footer_text}}. The edited template's footer choice goes
        # with it, so an HTML part using the Public footer is not paired with
        # a text part using the department default.
        text_body = (
            render_default_text(
                template_type,
                EmailTemplateService.build_context(
                    filled,
                    organization,
                    footer_key=getattr(template, "footer_key", None),
                    template=template,
                ),
            )
            or text_fallback
        )
        if template is not None:
            rendered_subject, html_body, rendered_text = (
                EmailTemplateService.render_static(
                    template, filled, organization=organization
                )
            )
            subject = rendered_subject or subject
            if rendered_text and rendered_text.strip():
                text_body = tidy_text(rendered_text)
        else:
            html_body = wrap_email_body(
                organization, title, body_html, header_color=header_color
            )

        if self._capture is None:
            if await self._switched_off(organization, template_type):
                logger.info(
                    "Storefront notice {} not sent: switched off in org {}",
                    template_type,
                    organization.id if organization else None,
                )
                return 0
            addresses = await self._drop_opted_out(
                organization, addresses, template_type
            )
            if not addresses:
                return 0
        else:
            self._capture.append(
                {
                    "subject": subject,
                    "title": title,
                    "html_body": html_body,
                    "text_body": text_body,
                    "template_type": template_type,
                    "templated": template is not None,
                    "bcc": bcc,
                }
            )
            return len(addresses)
        try:
            email_service = EmailService(organization=organization)
            if bcc:
                # Send store-wide announcements individually: BCC hides its
                # recipients, but the address in To remains visible to them.
                success = 0
                for address in addresses:
                    sent, _ = await email_service.send_email(
                        to_emails=[address],
                        subject=subject,
                        html_body=html_body,
                        text_body=text_body,
                        db=self.db,
                        template_type=template_type,
                    )
                    success += sent
            else:
                success, _ = await email_service.send_email(
                    to_emails=addresses,
                    subject=subject,
                    html_body=html_body,
                    text_body=text_body,
                    db=self.db,
                    template_type=template_type,
                )
            return success
        except Exception as exc:
            # A failed notice must never roll back the order it describes.
            logger.error(f"Storefront notification '{template_type}' failed: {exc}")
            return 0

    async def _drop_opted_out(
        self,
        organization: Optional[Organization],
        addresses: List[str],
        template_type: str,
    ) -> List[str]:
        """Remove members who turned this notice's kind of email off.

        Recipients arrive as addresses, so they are matched back to members
        of the organization. An address belonging to no member — an extra
        address an administrator configured for new-order notices — is kept:
        nobody chose to stop it.
        """
        kind = _EMAIL_KIND_BY_TEMPLATE.get(template_type)
        if kind is None or organization is None:
            return addresses
        department_required = department_required_kinds(organization)
        if kind in department_required:
            return addresses
        try:
            result = await self.db.execute(
                select(User.email, User.notification_preferences).where(
                    User.organization_id == str(organization.id),
                    User.email_hash.in_(
                        [fp for a in addresses for fp in email_fingerprints(a)]
                    ),
                )
            )
            rows = result.all()
        except Exception as exc:
            # Like a template that will not load: the notice still goes out.
            # Sending to a member who opted out is the lesser failure than
            # every member missing an ordering window.
            logger.warning(
                f"Storefront '{template_type}' could not read email choices, "
                f"sending to every recipient: {exc}"
            )
            return addresses
        opted_out = {
            (email or "").lower()
            for email, prefs in rows
            if not member_receives_email(prefs, kind, department_required)
        }
        return [a for a in addresses if a.lower() not in opted_out]

    # ------------------------------------------------------------------
    # Order notices
    # ------------------------------------------------------------------

    async def send_order_confirmation(
        self,
        order: StoreOrder,
        settings: Optional[StoreSettings],
        organization: Optional[Organization] = None,
    ) -> int:
        """Receipt + payment instructions, sent when an order is submitted."""
        if not order.customer_email:
            return 0
        org = organization or await self._get_organization(order.organization_id)
        currency = (settings.currency if settings else None) or "USD"
        store_name = (settings.store_name if settings else None) or "Department Store"

        receipt_footer = ""
        if settings and settings.receipt_footer:
            receipt_footer = (
                '<p style="color:#6b7280;white-space:pre-line;">'
                f"{_html.escape(settings.receipt_footer)}</p>"
            )

        body = (
            f"<p>Hi {_html.escape((order.customer_name or '').split(' ')[0])},</p>"
            f"<p>Thanks for your order from the {_html.escape(store_name)}. "
            f"Your order number is <strong>{_html.escape(order.order_number)}</strong>."
            "</p>"
            f"{self._items_table(order, currency)}"
            f"{self._payment_block(order, settings, currency)}"
            f"{receipt_footer}"
        )

        context = self._order_context(order, settings, currency)
        context["receipt_footer_html"] = receipt_footer

        return await self._send(
            org,
            [order.customer_email],
            f"Order {order.order_number} received",
            "Order Confirmation",
            body,
            "storefront_order_confirmation",
            context=context,
        )

    async def get_admin_user_ids(self, organization_id: str) -> List[str]:
        """The store managers themselves, email address or not."""
        result = await self.db.execute(
            select(User)
            .where(
                User.organization_id == str(organization_id),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
            .options(selectinload(User.roles))
        )
        return sorted(
            str(user.id)
            for user in result.scalars().all()
            if any(role.slug in ADMIN_NOTIFY_ROLE_SLUGS for role in (user.roles or []))
        )

    async def send_admin_new_order(
        self,
        order: StoreOrder,
        settings: Optional[StoreSettings],
        organization: Optional[Organization] = None,
        recipients: Optional[List[str]] = None,
        payment_reported: bool = False,
    ) -> int:
        """Heads-up to the quartermaster that an order landed.

        ``payment_reported`` is the second send, when the member says they have
        paid: the same notice with that said in it, because somebody now has to
        check the money arrived.

        Every store manager also gets a bell entry, whatever their email
        choices; the email is optional and was this notice's only copy. Keyed
        on the order, so the re-send when a member reports a payment refreshes
        an unread entry rather than adding a second one.
        """
        if self._capture is None:
            from app.services.officer_alert_copies import add_in_app_copies

            await add_in_app_copies(
                self.db,
                organization_id=str(order.organization_id),
                recipient_ids=await self.get_admin_user_ids(order.organization_id),
                category="storefront_admin",
                subject=(
                    f"Payment reported on store order {order.order_number}"
                    if payment_reported
                    else f"New store order {order.order_number}"
                ),
                message=(
                    f"{order.customer_name or 'A member'} "
                    + (
                        "reported a payment on order "
                        if payment_reported
                        else "placed order "
                    )
                    + f"{order.order_number}."
                ),
                action_url="/inventory/admin/store?tab=orders",
                metadata={"order_id": str(order.id)},
                replace_unread=True,
                dedupe_key=str(order.id),
            )
            await self.db.commit()
        if recipients is None:
            recipients = await self.get_admin_recipients(
                order.organization_id, settings
            )
        if not recipients:
            return 0
        org = organization or await self._get_organization(order.organization_id)
        currency = (settings.currency if settings else None) or "USD"

        member_notes = ""
        if payment_reported:
            method = payment_method_label(order.payment_method)
            reference = (
                f" (reference {_html.escape(order.payment_reference)})"
                if order.payment_reference
                else ""
            )
            member_notes = (
                f"<p><strong>{_html.escape(order.customer_name or 'The member')} "
                f"reported a payment by {_html.escape(method)}{reference}.</strong> "
                "Check that it arrived, then record it on the order.</p>"
            )
        if order.member_notes:
            member_notes += (
                "<p><strong>Member notes:</strong><br>"
                f'<span style="white-space:pre-line;">'
                f"{_html.escape(order.member_notes)}</span></p>"
            )

        body = (
            f"<p><strong>{_html.escape(order.customer_name or '')}</strong> placed "
            f"order <strong>{_html.escape(order.order_number)}</strong>.</p>"
            f"{self._items_table(order, currency)}"
            f"{member_notes}"
        )

        context = self._order_context(order, settings, currency)
        context["member_notes_html"] = member_notes

        return await self._send(
            org,
            recipients,
            f"New store order {order.order_number}",
            "New Store Order",
            body,
            "storefront_new_order_admin",
            context=context,
        )

    async def send_admin_order_cancelled(
        self, order: StoreOrder, settings: Optional[StoreSettings]
    ) -> int:
        """Tell the store managers a member cancelled their own order.

        Not behind ``notify_admins_on_order``: that switch is about new orders
        coming in, and a member's cancellation changes what staff are about to
        buy or hand over (owner decision, W67b-2).
        """
        summary = (
            f"{order.customer_name or 'A member'} cancelled order "
            f"{order.order_number}."
        )
        if self._capture is None:
            from app.services.officer_alert_copies import add_in_app_copies

            await add_in_app_copies(
                self.db,
                organization_id=str(order.organization_id),
                recipient_ids=await self.get_admin_user_ids(order.organization_id),
                category="storefront_admin",
                subject=f"Store order {order.order_number} cancelled",
                message=summary,
                action_url="/inventory/admin/store?tab=orders",
                metadata={"order_id": str(order.id)},
                dedupe_key=f"{order.id}:cancelled",
            )
            await self.db.commit()
        recipients = await self.get_admin_recipients(order.organization_id, settings)
        if not recipients:
            return 0
        currency = (settings.currency if settings else None) or "USD"
        reason_html = ""
        if order.cancellation_reason:
            reason_html = (
                "<p><strong>Reason:</strong><br>"
                f'<span style="white-space:pre-line;">'
                f"{_html.escape(order.cancellation_reason)}</span></p>"
            )
        return await self._send(
            await self._get_organization(order.organization_id),
            recipients,
            f"Store order {order.order_number} cancelled by the member",
            "Store Order Cancelled",
            f"<p>{_html.escape(summary)}</p>"
            f"{self._items_table(order, currency)}{reason_html}",
            ADMIN_ORDER_CANCELLED,
            context=self._order_context(order, settings, currency),
            header_color=_HEADER_RED,
            text_fallback="\n\n".join(
                part
                for part in (
                    summary,
                    (
                        f"Reason: {order.cancellation_reason}"
                        if order.cancellation_reason
                        else ""
                    ),
                )
                if part
            ),
        )

    async def send_order_update(
        self,
        order: StoreOrder,
        message: str,
        settings: Optional[StoreSettings],
        organization: Optional[Organization] = None,
        status_label: Optional[str] = None,
    ) -> int:
        """A status change or a note the department wants the member to see."""
        if not order.customer_email:
            return 0
        org = organization or await self._get_organization(order.organization_id)
        currency = (settings.currency if settings else None) or "USD"

        body = (
            f"<p>Update on your order "
            f"<strong>{_html.escape(order.order_number)}</strong>"
            + (f" — {_html.escape(status_label)}" if status_label else "")
            + ".</p>"
            f'<p style="white-space:pre-line;">{_html.escape(message)}</p>'
        )
        balance = amount_owed(order)
        if balance > 0:
            body += self._payment_block(order, settings, currency)

        subject = f"Order {order.order_number} update"
        if status_label:
            subject = f"Order {order.order_number}: {status_label}"

        context = self._order_context(order, settings, currency)
        context.update(
            {
                "update_message": message,
                "status_label_suffix": f" — {status_label}" if status_label else "",
                "status_subject_suffix": (
                    f": {status_label}" if status_label else " update"
                ),
                # A settled order is not asked to pay again, so the block is
                # empty rather than absent — a template referencing it renders
                # nothing instead of a stray {{placeholder}}.
                "payment_block_html": (
                    self._payment_block(order, settings, currency)
                    if balance > 0
                    else ""
                ),
            }
        )

        return await self._send(
            org,
            [order.customer_email],
            subject,
            "Order Update",
            body,
            "storefront_order_update",
            context=context,
        )

    async def send_payment_reminder(
        self,
        order: StoreOrder,
        settings: Optional[StoreSettings],
        organization: Optional[Organization] = None,
    ) -> int:
        """Nudge for an order that is still carrying a balance."""
        if not order.customer_email:
            return 0
        org = organization or await self._get_organization(order.organization_id)
        currency = (settings.currency if settings else None) or "USD"
        balance = amount_owed(order)

        body = (
            f"<p>Your order <strong>{_html.escape(order.order_number)}</strong> "
            f"still has a balance of <strong>{format_money(balance, currency)}</strong>.</p>"
            f"{self._items_table(order, currency)}"
            f"{self._payment_block(order, settings, currency)}"
        )

        return await self._send(
            org,
            [order.customer_email],
            f"Payment reminder — order {order.order_number}",
            "Payment Reminder",
            body,
            "storefront_payment_reminder",
            context=self._order_context(order, settings, currency),
            header_color=_HEADER_AMBER,
        )

    async def send_payment_received(
        self,
        order: StoreOrder,
        settings: Optional[StoreSettings],
        organization: Optional[Organization] = None,
        amount: Optional[Decimal] = None,
    ) -> int:
        """Receipt for a payment a quartermaster verified."""
        if not order.customer_email:
            return 0
        org = organization or await self._get_organization(order.organization_id)
        currency = (settings.currency if settings else None) or "USD"
        balance = amount_owed(order)

        method_label = _METHOD_LABELS.get(order.payment_method or "", "")
        summary = (
            "<p>We received "
            f"<strong>{format_money(amount if amount is not None else order.amount_paid, currency)}</strong>"
            + (f" via {_html.escape(method_label)}" if method_label else "")
            + f" for order <strong>{_html.escape(order.order_number)}</strong>.</p>"
        )
        if balance > 0:
            balance_notice = (
                "<p>Remaining balance: "
                f"<strong>{format_money(balance, currency)}</strong>.</p>"
                f"{self._payment_block(order, settings, currency)}"
            )
        else:
            balance_notice = "<p>Your order is paid in full. Thank you!</p>"

        context = self._order_context(order, settings, currency)
        context.update(
            {
                "payment_summary_html": summary,
                "balance_notice_html": balance_notice,
            }
        )

        return await self._send(
            org,
            [order.customer_email],
            f"Payment received — order {order.order_number}",
            "Payment Received",
            summary + balance_notice,
            "storefront_payment_received",
            context=context,
            header_color=_HEADER_GREEN,
        )

    async def send_order_cancelled(
        self,
        order: StoreOrder,
        reason: Optional[str],
        settings: Optional[StoreSettings],
        organization: Optional[Organization] = None,
    ) -> int:
        """Notice that an order was cancelled."""
        if not order.customer_email:
            return 0
        org = organization or await self._get_organization(order.organization_id)
        currency = (settings.currency if settings else None) or "USD"

        reason_html = ""
        if reason:
            reason_html = f'<p style="white-space:pre-line;">{_html.escape(reason)}</p>'
        refund_html = ""
        if Decimal(order.amount_paid or 0) > 0:
            refund_html = (
                "<p>A refund of the amount already paid will be arranged by the "
                "department.</p>"
            )

        body = (
            f"<p>Your order <strong>{_html.escape(order.order_number)}</strong> "
            "has been cancelled.</p>"
            f"{reason_html}{refund_html}"
        )

        context = self._order_context(order, settings, currency)
        context.update(
            {
                "cancellation_reason_html": reason_html,
                "refund_notice_html": refund_html,
            }
        )

        return await self._send(
            org,
            [order.customer_email],
            f"Order {order.order_number} cancelled",
            "Order Cancelled",
            body,
            # Its own type since the move into Email Templates: sharing the
            # order-update row would mean rewording one and silently changing
            # the other.
            "storefront_order_cancelled",
            context=context,
            header_color=_HEADER_RED,
        )

    # ------------------------------------------------------------------
    # Window notices
    # ------------------------------------------------------------------

    def _window_body(
        self,
        window: StoreOrderWindow,
        settings: Optional[StoreSettings],
        lead: str,
        extra: Optional[str] = None,
    ) -> str:
        store_name = (settings.store_name if settings else None) or "Department Store"
        body = f"<p>{lead}</p>"
        body += (
            f"<p><strong>{_html.escape(window.name)}</strong> — "
            f"{_html.escape(store_name)}</p>"
        )
        if window.description:
            body += (
                '<p style="white-space:pre-line;">'
                f"{_html.escape(window.description)}</p>"
            )
        if extra:
            body += extra
        if window.pickup_instructions:
            body += (
                '<p style="white-space:pre-line;color:#6b7280;">'
                f"{_html.escape(window.pickup_instructions)}</p>"
            )
        return body

    async def send_window_opened(
        self,
        window: StoreOrderWindow,
        settings: Optional[StoreSettings],
        organization: Optional[Organization] = None,
        message: Optional[str] = None,
        recipients: Optional[List[str]] = None,
    ) -> int:
        """Announce that ordering is open."""
        org = organization or await self._get_organization(window.organization_id)
        to = (
            recipients
            if recipients is not None
            else await self.get_member_recipients(window.organization_id)
        )
        extra = ""
        if window.closes_at:
            extra += (
                "<p>Orders close "
                f"<strong>{format_in_org_timezone(window.closes_at, org)}"
                "</strong>.</p>"
            )
        if message:
            extra += f'<p style="white-space:pre-line;">{_html.escape(message)}</p>'

        body = self._window_body(
            window, settings, "The department store is now taking orders.", extra
        )
        return await self._send(
            org,
            to,
            f"Store orders are open — {window.name}",
            "Ordering Is Open",
            body,
            "storefront_window_open",
            context=self._window_context(window, settings, extra),
            header_color=_HEADER_GREEN,
            bcc=True,
        )

    async def send_window_closing_soon(
        self,
        window: StoreOrderWindow,
        settings: Optional[StoreSettings],
        organization: Optional[Organization] = None,
        recipients: Optional[List[str]] = None,
    ) -> int:
        """Last-call reminder ahead of the window's close time."""
        org = organization or await self._get_organization(window.organization_id)
        to = (
            recipients
            if recipients is not None
            else await self.get_member_recipients(window.organization_id)
        )
        extra = ""
        if window.closes_at:
            extra += (
                "<p>Ordering closes "
                f"<strong>{format_in_org_timezone(window.closes_at, org)}"
                "</strong>.</p>"
            )
        body = self._window_body(
            window, settings, "Last call — the store order window closes soon.", extra
        )
        return await self._send(
            org,
            to,
            f"Last call — {window.name} closes soon",
            "Order Window Closing",
            body,
            "storefront_window_closing",
            context=self._window_context(window, settings, extra),
            header_color=_HEADER_AMBER,
            bcc=True,
        )

    async def send_window_closed(
        self,
        window: StoreOrderWindow,
        settings: Optional[StoreSettings],
        recipients: List[str],
        organization: Optional[Organization] = None,
        message: Optional[str] = None,
    ) -> int:
        """Tell everyone who ordered that the window is closed and what's next."""
        org = organization or await self._get_organization(window.organization_id)
        extra = ""
        if window.expected_delivery_date:
            extra += (
                "<p>Expected delivery: "
                f'<strong>{window.expected_delivery_date.strftime("%B %d, %Y")}'
                "</strong>.</p>"
            )
        if message:
            extra += f'<p style="white-space:pre-line;">{_html.escape(message)}</p>'

        body = self._window_body(
            window,
            settings,
            "Ordering has closed and the department is placing the order.",
            extra,
        )
        return await self._send(
            org,
            recipients,
            f"Ordering closed — {window.name}",
            "Order Window Closed",
            body,
            "storefront_window_closed",
            context=self._window_context(window, settings, extra),
            bcc=True,
        )

    async def send_vendor_order_placed(
        self,
        window: StoreOrderWindow,
        settings: Optional[StoreSettings],
        recipients: List[str],
        organization: Optional[Organization] = None,
        message: Optional[str] = None,
    ) -> int:
        """Tell everyone who ordered that the bulk order is now with the vendor.

        This is the update members actually chase. Between "ordering closed"
        and "come pick it up" there can be six quiet weeks, and without a note
        the quartermaster fields the same question a dozen times.
        """
        org = organization or await self._get_organization(window.organization_id)
        extra = ""
        if window.vendor_name:
            extra += f"<p>Ordered from <strong>{_html.escape(window.vendor_name)}</strong>.</p>"
        if window.expected_delivery_date:
            extra += (
                "<p>Expected delivery: "
                f'<strong>{window.expected_delivery_date.strftime("%B %d, %Y")}'
                "</strong>. We will let you know when it arrives.</p>"
            )
        else:
            extra += "<p>We will let you know as soon as it arrives.</p>"
        if message:
            extra += f'<p style="white-space:pre-line;">{_html.escape(message)}</p>'

        body = self._window_body(
            window,
            settings,
            "Your order has been placed with the vendor.",
            extra,
        )
        return await self._send(
            org,
            recipients,
            f"Order placed with the vendor — {window.name}",
            "Order Placed",
            body,
            "storefront_vendor_order_placed",
            context=self._window_context(window, settings, extra),
            bcc=True,
        )

    async def summarize(self, sent: int, kind: str) -> Dict[str, Any]:
        """Small helper so callers can log a consistent result shape."""
        return {"notification": kind, "sent": sent}
