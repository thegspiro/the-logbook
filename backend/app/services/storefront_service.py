"""
Storefront Service

Business logic for the optional department storefront that lives alongside the
inventory (logistics) module: catalog products, time-boxed order windows,
member orders, out-of-band payment reconciliation, and the order-update
timeline that drives member email.

Money handling: every price is recomputed server-side from the catalog at order
time. The client never supplies a price — it names products, variants, and
quantities only.
"""

import csv
import re
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import (
    Any,
    AsyncIterator,
    Collection,
    Dict,
    Iterable,
    List,
    Optional,
    Sequence,
    Set,
    Tuple,
)

from loguru import logger
from sqlalchemy import case, delete, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.security import email_fingerprints
from app.core.utils import generate_uuid, list_within_detail_limit
from app.models.integration import Integration
from app.models.inventory import InventoryItem
from app.models.notification import NotificationChannel
from app.models.storefront import (
    StoreFulfillmentMethod,
    StoreOrder,
    StoreOrderEvent,
    StoreOrderEventType,
    StoreOrderItem,
    StoreOrderStatus,
    StoreOrderWindow,
    StorePaymentEvent,
    StorePaymentEventStatus,
    StorePaymentMethod,
    StorePaymentPolicy,
    StorePaymentStatus,
    StoreProduct,
    StoreProductImage,
    StoreProductStatus,
    StoreProductVariant,
    StoreSettings,
    StoreWindowProduct,
    StoreWindowStatus,
)
from app.models.user import Organization, User
from app.services.clearance_policy import ClearanceActivity
from app.services.integration_services.paypal_service import redact_payer
from app.services.notifications_service import NotificationsService
from app.services.separation_of_duties import assert_different_person
from app.services.staffing_clearance_service import StaffingClearanceService
from app.services.storefront_notification_service import (
    StorefrontNotificationService,
    payment_method_label,
)
from app.utils.csv_export import SafeCsvChunks, collect_csv
from app.utils.document_locks import ReferenceRowBusy, read_referencing_rows_nowait
from app.utils.embroidery import (
    normalize_personalization_method,
    normalize_thread_color,
    personalization_verb,
    thread_color_hex,
    thread_color_label,
    uses_thread_color,
)
from app.utils.model_updates import apply_updates
from app.utils.org_scoping import assert_in_org
from app.utils.org_timezone import (
    resolve_org_today,
    resolve_scheduling_timezone,
    to_local,
)
from app.utils.size_order import size_sort_key, sort_by_size
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern
from app.utils.storefront_payments import (
    NOTHING_OWED_STATUSES,
    PayPalAccount,
    amount_owed,
    build_payment_option,
    build_payment_options,
    format_money,
)

_CENTS = Decimal("0.01")

# Rows pulled per round trip when streaming a full export. Large enough
# that a typical window is one query, small enough not to hold a whole
# department's order history in memory at once.
_EXPORT_PAGE_SIZE = 200


def _past_closing_time(window: StoreOrderWindow, now: datetime) -> bool:
    """Whether a window set to close itself has reached its closing time.

    The lifecycle job closes such a window, but only every 15 minutes, so the
    time is checked wherever ordering is offered as well (W67b-15). A window
    with ``auto_close`` off is closed by an officer, and until then its
    closing time is only what members were told.
    """
    closes_at = _as_aware(window.closes_at)
    return bool(window.auto_close and closes_at and closes_at <= now)


# The orders a vendor order moves to ORDERED. Anything later is already past
# that step, and a cancelled order was never on the sheet.
_BEFORE_VENDOR_ORDER_STATUSES = (
    StoreOrderStatus.SUBMITTED,
    StoreOrderStatus.AWAITING_PAYMENT,
    StoreOrderStatus.PAID,
)
# What recording a vendor order may set or empty on the window.
VENDOR_DETAIL_FIELDS = ("vendor_name", "vendor_reference", "expected_delivery_date")
_DASHBOARD_ACTIVITY_LIMIT = 100

# Order numbers are allocated as ORD-YYYY-NNNN. Matching a payment reference
# looks for that exact shape rather than any digit run, so a payer typing their
# phone number into the note cannot accidentally name an order.
_ORDER_NUMBER_RE = re.compile(r"ORD-\d{4}-\d{4,}")

# Inbound payments that still need somebody to look at them. MATCHED is in the
# list on purpose: it means the money is attributable but nothing has been
# applied yet, which is exactly the queue an administrator works through.
# The transitions a payment policy can block. Everything else — messaging the
# member, moving back to awaiting payment, cancelling — runs under every rule.
_PAYMENT_GATED_STATUSES = (
    StoreOrderStatus.ORDERED,
    StoreOrderStatus.READY_FOR_PICKUP,
    StoreOrderStatus.FULFILLED,
)

# Under BEFORE_VENDOR_ORDER the goods were never bought, so neither claim can
# be made about them. Under BEFORE_PICKUP they exist and are on the shelf.
_NO_GOODS_STATUSES = (StoreOrderStatus.ORDERED, StoreOrderStatus.READY_FOR_PICKUP)

# Where a new store starts. Cash alone, because it is the only method that
# works with nothing configured — ticking Venmo before entering a handle would
# show the quartermaster a method that is switched on and does nothing.
_DEFAULT_PAYMENT_METHODS = (StorePaymentMethod.CASH.value,)

_UNRESOLVED_PAYMENT_STATUSES = (
    StorePaymentEventStatus.UNMATCHED,
    StorePaymentEventStatus.AMBIGUOUS,
    StorePaymentEventStatus.MATCHED,
)

# Orders in these states are no longer claiming stock or counting against a
# member's per-product limit.
_INACTIVE_ORDER_STATUSES = (StoreOrderStatus.CANCELLED,)


def cancelled_with_money_criteria() -> Tuple[Any, ...]:
    """Cancelled orders still holding a recorded payment: money to give back.

    One definition for the admin hub's count and the order list it links to.
    """
    return (
        StoreOrder.status == StoreOrderStatus.CANCELLED,
        StoreOrder.amount_paid > 0,
    )


# Fulfillment states from which an order can still be edited or cancelled by
# the member who placed it.
_MEMBER_CANCELLABLE_STATUSES = (
    StoreOrderStatus.SUBMITTED,
    StoreOrderStatus.AWAITING_PAYMENT,
)

# Where each status sits in an order's life, for telling a forward move from a
# backward one. Cancelled is absent: it is not a stage, and it is reached only
# through cancel_order.
_STATUS_STAGE = {
    StoreOrderStatus.SUBMITTED: 0,
    StoreOrderStatus.AWAITING_PAYMENT: 1,
    StoreOrderStatus.PAID: 2,
    StoreOrderStatus.ORDERED: 3,
    StoreOrderStatus.READY_FOR_PICKUP: 4,
    StoreOrderStatus.FULFILLED: 5,
}

# Owner decision (W67b-4, 2026-11-14): staff may step an order backwards only
# to correct a fulfilment mistake, between these three. The earlier stages
# describe money, and the payment ledger, not a status pick, decides those.
_FULFILMENT_STAGES = (
    StoreOrderStatus.ORDERED,
    StoreOrderStatus.READY_FOR_PICKUP,
    StoreOrderStatus.FULFILLED,
)

_STATUS_LABELS = {
    StoreOrderStatus.SUBMITTED: "Submitted",
    StoreOrderStatus.AWAITING_PAYMENT: "Awaiting payment",
    StoreOrderStatus.PAID: "Paid",
    StoreOrderStatus.ORDERED: "Ordered from vendor",
    StoreOrderStatus.READY_FOR_PICKUP: "Ready for pickup",
    StoreOrderStatus.FULFILLED: "Fulfilled",
    StoreOrderStatus.CANCELLED: "Cancelled",
}

# Owner decision (W67b-18, 2026-11-17): a shipped order goes through the same
# statuses as one collected at the station, but "Ready for pickup" tells a
# member who chose shipping to come in. Only the wording changes; the status
# values, transitions and stored data are the same for both.
_SHIPPED_STATUS_LABELS = {
    StoreOrderStatus.READY_FOR_PICKUP: "Ready to ship",
    StoreOrderStatus.FULFILLED: "Shipped",
}


def _status_label(status: StoreOrderStatus, order: Optional["StoreOrder"]) -> str:
    """What ``status`` is called for this order: shipping wording when it ships.

    The frontend's ``orderStatusLabel`` mirrors this for the screens.
    """
    if order is not None and order.fulfillment_method == StoreFulfillmentMethod.SHIP:
        shipped = _SHIPPED_STATUS_LABELS.get(status)
        if shipped:
            return shipped
    return _STATUS_LABELS.get(status, status.value)


def _status_transition_error(
    order: "StoreOrder", current: StoreOrderStatus, target: StoreOrderStatus
) -> Optional[str]:
    """Why ``order`` may not move from ``current`` to ``target``, or None.

    Cancelled and an unchanged status are settled by the caller before this
    is asked.
    """
    target_label = _status_label(target, order)
    if target in (
        StoreOrderStatus.SUBMITTED,
        StoreOrderStatus.AWAITING_PAYMENT,
    ) and _is_settled(order):
        return (
            f"This order is already settled, so it cannot be marked "
            f"{target_label.lower()}"
        )
    backward = _STATUS_STAGE[target] < _STATUS_STAGE[current]
    if backward and not (
        current in _FULFILMENT_STAGES and target in _FULFILMENT_STAGES
    ):
        return (
            f"An order cannot move back from {_status_label(current, order).lower()} "
            f"to {target_label.lower()}. Its payment stages follow the payments "
            "recorded against it."
        )
    return None


def _option_below_zero(
    product_name: str,
    base_price: Any,
    options: Iterable[Tuple[Optional[str], Any]],
) -> Optional[str]:
    """Why one of a product's options would cost less than nothing, or None.

    An option may lower the price (a youth size), but a line below zero
    subtracts from the order, and an order totalling zero or less is created
    already paid (W67b-6).
    """
    base = _money(base_price)
    for label, delta in options:
        price = _money(base + _money(delta))
        if price < 0:
            return (
                f"'{product_name}' would be priced below zero for "
                f"'{label}': {base} with {_money(delta)} comes to {price}. "
                "An option can lower the price, but not below zero."
            )
    return None


def _money(value: Any) -> Decimal:
    """Coerce to a 2-decimal Decimal; None becomes 0.00.

    A half cent rounds up, as sales tax does and as the checkout preview
    (``computeCartTotals``) does. Decimal's own default rounds half to even,
    which charged 0.10 tax on a cart the preview had shown at 0.11.
    """
    return Decimal(value or 0).quantize(_CENTS, rounding=ROUND_HALF_UP)


def _units_by_id(units: Iterable[Tuple[Optional[str], int]]) -> Dict[str, int]:
    """Units per catalog row, leaving out lines with no row and none to move."""
    totals: Dict[str, int] = {}
    for row_id, quantity in units:
        if row_id and quantity:
            totals[row_id] = totals.get(row_id, 0) + int(quantity)
    return totals


def _payment_gate_error(
    order: StoreOrder,
    status: StoreOrderStatus,
    policy: StorePaymentPolicy,
) -> Optional[str]:
    """Why this unpaid order may not advance to ``status``, or None.

    Two transitions are gated, and each maps to one half of the rule the
    department chose:

    * ORDERED and READY_FOR_PICKUP — only under BEFORE_VENDOR_ORDER, where
      the item was held out of the purchase order and so does not exist.
      Neither claim can be made about goods nobody bought, and "ready for
      pickup" is worse than merely inaccurate: it emails the member to come
      and collect something that was never ordered.
    * FULFILLED — under both gated policies. Handing the goods over is the
      last irreversible step from the member's side.

    Callers check :data:`_PAYMENT_GATED_STATUSES` first, so this is only asked
    about the transitions that can be blocked.
    """
    if policy == StorePaymentPolicy.NONE:
        return None

    balance = _money(Decimal(order.total or 0) - Decimal(order.amount_paid or 0))
    owed = f"Order {order.order_number} still owes {balance}."
    fix = "Record the payment, or waive the balance, first."

    if status in _NO_GOODS_STATUSES:
        if policy != StorePaymentPolicy.BEFORE_VENDOR_ORDER:
            return None
        claim = (
            "marked ordered"
            if status == StoreOrderStatus.ORDERED
            else f"marked {_status_label(status, order).lower()}"
        )
        return (
            f"{owed} This store holds unpaid orders out of the vendor order, "
            f"so nothing was bought for it and it cannot be {claim}. {fix}"
        )

    return (
        f"{owed} This store requires payment before pickup, so it cannot be "
        f"handed over. {fix}"
    )


def _sorted_by_product_and_size(
    rows: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Order tally rows by product, then size smallest-to-largest.

    The grouping query orders by ``variant_label`` because that is all SQL can
    do with free text, and on sizes that reads L, M, S, XL — the quartermaster
    counts a purchase order against it, so the sequence has to match a size
    chart. Ties (and non-size labels) keep the query's alphabetical order.
    """
    return [
        row
        for _, row in sorted(
            enumerate(rows),
            key=lambda pair: (
                pair[1].get("product_name") or "",
                size_sort_key(pair[1].get("variant_label"), pair[0]),
                pair[1].get("personalization_text") or "",
            ),
        )
    ]


def _with_reason(fact: str, reason: Optional[str]) -> str:
    """What happened, then the reason typed for it, if one was."""
    typed = (reason or "").strip()
    return f"{fact} Reason: {typed}" if typed else fact


def _settled_clause(settled: bool):
    """The SQL twin of :func:`_is_settled`, for filtering rollups."""
    is_settled = or_(
        StoreOrder.payment_status.in_(
            [StorePaymentStatus.PAID, StorePaymentStatus.WAIVED]
        ),
        (StoreOrder.total - StoreOrder.amount_paid) <= 0,
    )
    return is_settled if settled else ~is_settled


def _is_settled(order: StoreOrder) -> bool:
    """True when nothing more is owed on this order."""
    if order.payment_status in (StorePaymentStatus.PAID, StorePaymentStatus.WAIVED):
        return True
    return _money(Decimal(order.total or 0) - Decimal(order.amount_paid or 0)) <= 0


def _as_enum(enum_cls, value, default, label):
    """Coerce a caller-supplied value to its enum member.

    Callers legitimately pass either form: the API hands over Pydantic-parsed
    enums, while scripts, importers and tests naturally pass the wire strings.
    Both are accepted, but only one is stored — a bare string survives on the
    instance (the session does not expire on commit) and blows up later on a
    `.value` access far from where it was set.
    """
    if value is None or value == "":
        return default
    if isinstance(value, enum_cls):
        return value
    try:
        return enum_cls(str(value).lower())
    except ValueError:
        raise ValueError(f"Unknown {label}: {value}")


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _as_aware(value: Optional[datetime]) -> Optional[datetime]:
    """MySQL DATETIME comes back naive; compare it as UTC, not local."""
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


async def load_connected_paypal_account(
    db: AsyncSession, organization_id: str
) -> Optional[PayPalAccount]:
    """The connected PayPal integration's PayPal.Me link and email.

    None when the department's PayPal integration is not connected. A
    connected one with neither field filled in still returns an account;
    ``store_paypal_account`` is what decides to fall back.
    """
    result = await db.execute(
        select(Integration).where(
            Integration.organization_id == str(organization_id),
            Integration.integration_type == "paypal",
            Integration.status == "connected",
            Integration.enabled.is_(True),
        )
    )
    integration = result.scalars().first()
    if integration is None:
        return None
    config = integration.config or {}
    link = config.get("paypal_me_url")
    email = config.get("account_email")
    return PayPalAccount(
        paypal_me_url=link if isinstance(link, str) and link else None,
        email=email if isinstance(email, str) and email else None,
    )


class StorefrontService:
    """Service for the department storefront."""

    _NUMBER_ALLOC_ATTEMPTS = 5

    def __init__(self, db: AsyncSession):
        self.db = db
        self.notifications = StorefrontNotificationService(db)
        self.in_app_notifications = NotificationsService(db)
        # The connected PayPal integration's link and email, per department,
        # loaded by get_settings. Every path that builds a Pay button loads
        # the settings first, so reading it here costs one query a request
        # rather than a new argument on two dozen call sites. Shared with the
        # notification service, which renders the same buttons in email.
        self.connected_paypal: Dict[str, Optional[PayPalAccount]] = {}
        # Set by create_order when it answered a repeated checkout with the
        # order already placed, so the caller does not record a second one.
        self.answered_repeat = False
        self.notifications.connected_paypal = self.connected_paypal

    # ==================================================================
    # Settings
    # ==================================================================

    async def _currency(self, organization_id: str) -> str:
        """The store's currency, read without seeding a settings row.

        Asked while an order is locked: ``get_settings`` commits when it
        creates the row, which would drop that lock mid-write.
        """
        currency = await self.db.scalar(
            select(StoreSettings.currency).where(
                StoreSettings.organization_id == str(organization_id)
            )
        )
        return str(currency or "USD")

    async def get_settings(self, organization_id: str) -> StoreSettings:
        """Fetch the org's store settings, creating defaults on first use.

        Also loads the connected PayPal account the Pay button may use; see
        ``connected_paypal``.
        """
        settings = await self._settings_row(organization_id)
        self.connected_paypal[str(organization_id)] = (
            await load_connected_paypal_account(self.db, str(organization_id))
        )
        return settings

    def paypal_account_for(self, settings: StoreSettings) -> Optional[PayPalAccount]:
        """The connected account loaded with *settings*, if any."""
        return self.connected_paypal.get(str(settings.organization_id))

    async def _settings_row(self, organization_id: str) -> StoreSettings:
        """The settings row, created with defaults on first use."""
        result = await self.db.execute(
            select(StoreSettings).where(
                StoreSettings.organization_id == str(organization_id)
            )
        )
        settings: Optional[StoreSettings] = result.scalar_one_or_none()
        if settings:
            return settings

        settings = StoreSettings(
            id=generate_uuid(),
            organization_id=str(organization_id),
            is_enabled=False,
            store_name="Department Store",
            currency="USD",
            accepted_payment_methods=list(_DEFAULT_PAYMENT_METHODS),
            tax_rate=Decimal("0"),
        )
        self.db.add(settings)
        try:
            await self.db.commit()
        except IntegrityError:
            # Two concurrent first-time reads both tried to seed the row; the
            # unique org constraint arbitrates and the loser re-reads.
            await self.db.rollback()
            result = await self.db.execute(
                select(StoreSettings).where(
                    StoreSettings.organization_id == str(organization_id)
                )
            )
            existing: Optional[StoreSettings] = result.scalar_one_or_none()
            if existing is None:
                raise
            return existing
        await self.db.refresh(settings)
        return settings

    async def update_settings(
        self, organization_id: str, data: Dict[str, Any]
    ) -> StoreSettings:
        """Apply a partial settings update.

        `data` is an ``exclude_unset`` dump, so a null here is the treasurer
        clearing a field (a stale Venmo handle, a mailing address) — it is
        written through, not skipped.
        """
        settings = await self.get_settings(organization_id)
        normalized = dict(data)

        if "accepted_payment_methods" in normalized:
            raw = normalized["accepted_payment_methods"] or []
            chosen = [m.value if hasattr(m, "value") else str(m) for m in raw]
            # A store has to accept something, and cash is the one method that
            # needs no setup to work. Un-ticking everything therefore lands
            # back here rather than leaving a store nobody can pay.
            normalized["accepted_payment_methods"] = chosen or list(
                _DEFAULT_PAYMENT_METHODS
            )

        if "notify_emails" in normalized:
            raw_emails = normalized["notify_emails"] or []
            normalized["notify_emails"] = [
                str(e).strip() for e in raw_emails if str(e).strip()
            ]

        if (
            {"allow_pickup", "allow_shipping"} & normalized.keys()
            and not normalized.get("allow_pickup", settings.allow_pickup)
            and not normalized.get("allow_shipping", settings.allow_shipping)
        ):
            raise ValueError(
                "Turn on pickup or shipping. With both off, members have no way "
                "to receive an order, so checkout refuses every one."
            )

        apply_updates(settings, normalized)
        await self.db.commit()
        await self.db.refresh(settings)
        return settings

    # ==================================================================
    # Products
    # ==================================================================

    async def list_products(
        self,
        organization_id: str,
        status: Optional[str] = None,
        search: Optional[str] = None,
        include_archived: bool = False,
    ) -> List[StoreProduct]:
        query = (
            select(StoreProduct)
            .options(selectinload(StoreProduct.variants))
            .where(StoreProduct.organization_id == str(organization_id))
        )
        if status:
            query = query.where(StoreProduct.status == status)
        elif not include_archived:
            query = query.where(StoreProduct.status != StoreProductStatus.ARCHIVED)
        if search:
            # Escape LIKE wildcards: an unescaped "%" in a member's search
            # string matches the whole catalog instead of nothing.
            pattern = like_pattern(search)
            query = query.where(
                or_(
                    StoreProduct.name.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    StoreProduct.sku.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    StoreProduct.category.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                )
            )
        query = query.order_by(StoreProduct.sort_order, StoreProduct.name)
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_product(
        self, product_id: str, organization_id: str, reload: bool = False
    ) -> Optional[StoreProduct]:
        """Fetch one product with its variants.

        ``reload`` is for the re-read after a write: without it a product the
        session already holds keeps the variants it was loaded with, so a
        variant the write just added would be missing from the response.
        """
        query = (
            select(StoreProduct)
            .options(selectinload(StoreProduct.variants))
            .where(
                StoreProduct.id == str(product_id),
                StoreProduct.organization_id == str(organization_id),
            )
        )
        if reload:
            query = query.execution_options(populate_existing=True)
        result = await self.db.execute(query)
        store_product: Optional[StoreProduct] = result.scalar_one_or_none()
        return store_product

    async def create_product(
        self, organization_id: str, data: Dict[str, Any], created_by: Optional[str]
    ) -> StoreProduct:
        variants = data.pop("variants", []) or []
        below_zero = _option_below_zero(
            data.get("name") or "This product",
            data.get("price"),
            (
                (variant.get("label"), variant.get("price_delta"))
                for variant in variants
                if variant.get("is_active", True)
            ),
        )
        if below_zero:
            raise ValueError(below_zero)
        inventory_item_id = data.get("inventory_item_id")
        if inventory_item_id:
            await assert_in_org(
                self.db,
                InventoryItem,
                inventory_item_id,
                organization_id,
                label="inventory item",
            )

        product = StoreProduct(
            id=generate_uuid(),
            organization_id=str(organization_id),
            created_by=created_by,
            **{k: v for k, v in data.items() if hasattr(StoreProduct, k)},
        )
        self.db.add(product)
        await self.db.flush()

        for index, variant in enumerate(self._ordered_variants(variants)):
            self.db.add(self._build_variant(product, variant, default_sort=index))

        try:
            await self.db.commit()
        except IntegrityError as exc:
            await self.db.rollback()
            raise ValueError(self._integrity_message(exc)) from exc
        refreshed = await self.get_product(product.id, organization_id, reload=True)
        return refreshed or product

    async def update_product(
        self, product_id: str, organization_id: str, data: Dict[str, Any]
    ) -> StoreProduct:
        product = await self.get_product(product_id, organization_id)
        if not product:
            raise ValueError("Product not found")

        variants = data.pop("variants", None)
        # Checked against what the product will be after this update: a lower
        # base price can take an existing option below zero as surely as a
        # new option can.
        offered = (
            any(v.get("is_active", True) for v in variants)
            if variants is not None
            else any(v.is_active for v in product.variants)
        )
        if data.get("requires_variant", product.requires_variant) and not offered:
            raise ValueError(
                "A product that requires a variant must define at least one variant"
            )
        if data.get(
            "personalization_required", product.personalization_required
        ) and not data.get("personalization_enabled", product.personalization_enabled):
            raise ValueError(
                "Personalization must be enabled before it can be required"
            )
        options: Iterable[Tuple[Optional[str], Any]] = (
            (
                (v.get("label"), v.get("price_delta"))
                for v in variants
                if v.get("is_active", True)
            )
            if variants is not None
            else ((v.label, v.price_delta) for v in product.variants if v.is_active)
        )
        below_zero = _option_below_zero(
            data.get("name") or product.name,
            data["price"] if data.get("price") is not None else product.price,
            options,
        )
        if below_zero:
            raise ValueError(below_zero)
        if data.get("inventory_item_id"):
            await assert_in_org(
                self.db,
                InventoryItem,
                data["inventory_item_id"],
                organization_id,
                label="inventory item",
            )

        apply_updates(product, data)

        if variants is not None:
            await self._replace_variants(product, variants)

        try:
            await self.db.commit()
        except IntegrityError as exc:
            await self.db.rollback()
            raise ValueError(self._integrity_message(exc)) from exc
        refreshed = await self.get_product(product_id, organization_id, reload=True)
        return refreshed or product

    async def archive_product(self, product_id: str, organization_id: str) -> None:
        """Archive rather than delete: past orders still reference the row."""
        product = await self.get_product(product_id, organization_id)
        if not product:
            raise ValueError("Product not found")
        product.status = StoreProductStatus.ARCHIVED
        await self.db.commit()

    def _build_variant(
        self, product: StoreProduct, data: Dict[str, Any], default_sort: int = 0
    ) -> StoreProductVariant:
        return StoreProductVariant(
            id=generate_uuid(),
            organization_id=product.organization_id,
            product_id=product.id,
            label=data.get("label"),
            sku=data.get("sku"),
            price_delta=_money(data.get("price_delta")),
            stock_quantity=data.get("stock_quantity"),
            is_active=data.get("is_active", True),
            # Server-owned, like the update path: ``_ordered_variants`` has
            # already put the list in size order, so ``default_sort`` is the
            # canonical index. Honouring a client ``sort_order`` here undid
            # that — the form always submits its own row indices, so creating
            # [S, M, L, XS] stored XS last and duplicated an index.
            sort_order=default_sort,
        )

    @staticmethod
    def _ordered_variants(
        variants: Sequence[Dict[str, Any]],
    ) -> List[Dict[str, Any]]:
        """Put an incoming variant list in smallest-to-largest size order.

        Ordering is settled here, on the write, so ``sort_order`` in the
        database is canonical and every reader — the member's size chips, the
        admin form, the vendor purchase order — gets the same sequence without
        re-deriving it. The client's own row order is deliberately ignored:
        sizes are added to a product over time, and appending 2XL after XL
        happens to work while appending XS does not.

        Labels that are not sizes (colors, fits) keep their entered order.
        """
        ordered: List[Dict[str, Any]] = sort_by_size(
            list(variants), lambda payload: payload.get("label")
        )
        return ordered

    async def _replace_variants(
        self, product: StoreProduct, variants: Sequence[Dict[str, Any]]
    ) -> None:
        """Upsert the supplied variants; deactivate the ones left out.

        Variants are never hard-deleted here — an order line references the
        variant id, and dropping the row would blank the size on a receipt.
        """
        existing = {variant.id: variant for variant in product.variants}
        # A size taken off the item keeps its row, and the label is unique per
        # product, so adding that size again means bringing the row back.
        removed = {v.label: v for v in product.variants if not v.is_active}
        seen: set = set()

        for index, payload in enumerate(self._ordered_variants(variants)):
            variant_id = payload.get("id")
            current = (
                existing.get(variant_id)
                if variant_id
                else removed.get(str(payload.get("label")))
            )
            if current is not None:
                current.label = payload.get("label", current.label)
                current.sku = payload.get("sku")
                current.price_delta = _money(payload.get("price_delta"))
                # Left out means left alone. Orders move this count between
                # the form opening and its save, so an editor who did not
                # touch it must not write back the figure they were shown.
                if "stock_quantity" in payload:
                    current.stock_quantity = payload["stock_quantity"]
                current.is_active = payload.get("is_active", True)
                # Server-owned: ``_ordered_variants`` has already put the list
                # in size order, so the client's row index is not consulted.
                current.sort_order = index
                seen.add(current.id)
            else:
                new_variant = self._build_variant(product, payload, default_sort=index)
                self.db.add(new_variant)
                seen.add(new_variant.id)

        for variant_id, variant in existing.items():
            if variant_id not in seen:
                variant.is_active = False

    @staticmethod
    def _integrity_message(exc: IntegrityError) -> str:
        detail = str(getattr(exc, "orig", exc))
        if "org_sku" in detail:
            return "Another product already uses that SKU"
        if "product_label" in detail:
            return "Variant labels must be unique within a product"
        if "window_product" in detail:
            return "That product is already offered in this window"
        return "The change conflicts with an existing record"

    # ==================================================================
    # Product photos
    # ==================================================================

    async def products_with_images(
        self, organization_id: str, product_ids: Sequence[str]
    ) -> set:
        """Ids of products that have an uploaded photo.

        Selects only the id column: the whole point of the separate table is
        that listing a catalog never pulls image bytes through the ORM.
        """
        ids = [str(pid) for pid in product_ids if pid]
        if not ids:
            return set()
        result = await self.db.execute(
            select(StoreProductImage.product_id).where(
                StoreProductImage.product_id.in_(ids),
                StoreProductImage.organization_id == str(organization_id),
            )
        )
        return set(result.scalars().all())

    @staticmethod
    def resolve_image_url(product: StoreProduct, has_image: bool) -> Optional[str]:
        """The URL a client should render for this product.

        An uploaded photo wins over an externally-hosted ``image_url``. The
        ``v=`` cache-buster is the row's update time, so replacing the photo
        invalidates whatever the browser cached without a no-store header.
        """
        if has_image:
            updated = _as_aware(product.updated_at)
            version = int(updated.timestamp()) if updated else 0
            return f"/api/v1/store/products/{product.id}/image?v={version}"
        image_url: Optional[str] = product.image_url
        return image_url

    async def get_product_image(
        self, product_id: str, organization_id: str
    ) -> Optional[StoreProductImage]:
        """Fetch the stored photo bytes for one product, org-scoped."""
        result = await self.db.execute(
            select(StoreProductImage).where(
                StoreProductImage.product_id == str(product_id),
                StoreProductImage.organization_id == str(organization_id),
            )
        )
        store_product_image: Optional[StoreProductImage] = result.scalar_one_or_none()
        return store_product_image

    async def set_product_image(
        self,
        product_id: str,
        organization_id: str,
        data: bytes,
        content_type: str,
        uploaded_by: Optional[str],
    ) -> StoreProductImage:
        """Store (or replace) a product photo."""
        product = await self.get_product(product_id, organization_id)
        if not product:
            raise ValueError("Product not found")

        existing = await self.get_product_image(product_id, organization_id)
        if existing is not None:
            existing.data = data
            existing.content_type = content_type
            existing.byte_size = len(data)
            existing.uploaded_by = uploaded_by
            image = existing
        else:
            image = StoreProductImage(
                id=generate_uuid(),
                organization_id=str(organization_id),
                product_id=product.id,
                data=data,
                content_type=content_type,
                byte_size=len(data),
                uploaded_by=uploaded_by,
            )
            self.db.add(image)

        # Touch the product so resolve_image_url's cache-buster advances and
        # clients stop serving the previous photo from cache.
        product.updated_at = _utcnow()
        await self.db.commit()
        await self.db.refresh(image)
        return image

    async def delete_product_image(self, product_id: str, organization_id: str) -> None:
        """Remove a product photo, falling back to any external image_url."""
        image = await self.get_product_image(product_id, organization_id)
        if image is None:
            return
        await self.db.delete(image)
        product = await self.get_product(product_id, organization_id)
        if product is not None:
            product.updated_at = _utcnow()
        await self.db.commit()

    # ==================================================================
    # Order windows
    # ==================================================================

    async def list_windows(
        self, organization_id: str, status: Optional[str] = None
    ) -> List[StoreOrderWindow]:
        query = (
            select(StoreOrderWindow)
            .options(
                selectinload(StoreOrderWindow.offerings).selectinload(
                    StoreWindowProduct.product
                )
            )
            .where(StoreOrderWindow.organization_id == str(organization_id))
        )
        if status:
            query = query.where(StoreOrderWindow.status == status)
        query = query.order_by(StoreOrderWindow.created_at.desc())
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_window(
        self, window_id: str, organization_id: str, reload: bool = False
    ) -> Optional[StoreOrderWindow]:
        """Fetch one window with its offerings and their products.

        ``reload`` is for the re-read after a write: ``_replace_offerings``
        deletes and inserts by query, so without it a window the session
        already holds would return the offerings it had just replaced.
        """
        query = (
            select(StoreOrderWindow)
            .options(
                selectinload(StoreOrderWindow.offerings).selectinload(
                    StoreWindowProduct.product
                )
            )
            .where(
                StoreOrderWindow.id == str(window_id),
                StoreOrderWindow.organization_id == str(organization_id),
            )
        )
        if reload:
            query = query.execution_options(populate_existing=True)
        result = await self.db.execute(query)
        store_order_window: Optional[StoreOrderWindow] = result.scalar_one_or_none()
        return store_order_window

    async def create_window(
        self, organization_id: str, data: Dict[str, Any], created_by: Optional[str]
    ) -> StoreOrderWindow:
        offerings = data.pop("offerings", []) or []
        window = StoreOrderWindow(
            id=generate_uuid(),
            organization_id=str(organization_id),
            created_by=created_by,
            status=(
                StoreWindowStatus.SCHEDULED
                if data.get("opens_at")
                else StoreWindowStatus.DRAFT
            ),
            **{k: v for k, v in data.items() if hasattr(StoreOrderWindow, k)},
        )
        self.db.add(window)
        await self.db.flush()
        await self._replace_offerings(window, offerings, organization_id)
        try:
            await self.db.commit()
        except IntegrityError as exc:
            await self.db.rollback()
            raise ValueError(self._integrity_message(exc)) from exc
        refreshed = await self.get_window(window.id, organization_id, reload=True)
        return refreshed or window

    async def update_window(
        self, window_id: str, organization_id: str, data: Dict[str, Any]
    ) -> StoreOrderWindow:
        window = await self.get_window(window_id, organization_id)
        if not window:
            raise ValueError("Order window not found")

        offerings = data.pop("offerings", None)
        apply_updates(window, data)

        # The opening time is what schedules a window, as create_window
        # decides it. Set on a draft later, it left the window a draft the
        # lifecycle job never looks at, so it never opened (W67b-16). Only
        # the two not-yet-open states move; an open or closed window keeps
        # its status whatever is edited.
        if "opens_at" in data:
            if window.status == StoreWindowStatus.DRAFT and window.opens_at:
                window.status = StoreWindowStatus.SCHEDULED
            elif window.status == StoreWindowStatus.SCHEDULED and not window.opens_at:
                window.status = StoreWindowStatus.DRAFT

        opens_at = _as_aware(window.opens_at)
        closes_at = _as_aware(window.closes_at)
        if opens_at and closes_at and closes_at <= opens_at:
            raise ValueError("Window close time must be after the open time")

        if offerings is not None:
            await self._replace_offerings(window, offerings, organization_id)

        try:
            await self.db.commit()
        except IntegrityError as exc:
            await self.db.rollback()
            raise ValueError(self._integrity_message(exc)) from exc
        refreshed = await self.get_window(window_id, organization_id, reload=True)
        return refreshed or window

    async def _replace_offerings(
        self,
        window: StoreOrderWindow,
        offerings: Sequence[Dict[str, Any]],
        organization_id: str,
    ) -> None:
        # Every offering is checked before the old ones are deleted, so a
        # refused save leaves the window's offerings as they were.
        for payload in offerings:
            product_id = payload.get("product_id")
            await assert_in_org(
                self.db, StoreProduct, product_id, organization_id, label="product"
            )
            if payload.get("price_override") is None:
                continue
            # assert_in_org has already refused a missing or unknown id.
            product = await self.get_product(str(product_id), organization_id)
            if product is None:
                continue
            below_zero = _option_below_zero(
                product.name,
                payload["price_override"],
                ((v.label, v.price_delta) for v in product.variants if v.is_active),
            )
            if below_zero:
                raise ValueError(below_zero)

        # Delete by query rather than iterating window.offerings: on a window
        # that was just flushed the collection is unloaded, and touching it
        # under asyncio raises MissingGreenlet instead of lazy-loading.
        await self.db.execute(
            delete(StoreWindowProduct).where(
                StoreWindowProduct.window_id == window.id,
                StoreWindowProduct.organization_id == str(organization_id),
            )
        )
        await self.db.flush()

        for index, payload in enumerate(offerings):
            product_id = payload.get("product_id")
            self.db.add(
                StoreWindowProduct(
                    id=generate_uuid(),
                    organization_id=str(organization_id),
                    window_id=window.id,
                    product_id=product_id,
                    price_override=(
                        _money(payload["price_override"])
                        if payload.get("price_override") is not None
                        else None
                    ),
                    quantity_limit=payload.get("quantity_limit"),
                    max_per_member=payload.get("max_per_member"),
                    sort_order=payload.get("sort_order") or index,
                )
            )

    async def open_window(
        self,
        window_id: str,
        organization_id: str,
        notify_members: bool = True,
        message: Optional[str] = None,
    ) -> StoreOrderWindow:
        # Locked, so a double click, or a person opening it as the scheduled
        # job does, announces the window to the membership once.
        window = await self._lock_window(window_id, organization_id)
        if not window:
            raise ValueError("Order window not found")
        if window.status == StoreWindowStatus.OPEN:
            # Nothing changes; the commit only releases the locks.
            await self.db.commit()
            return window
        if window.status in (StoreWindowStatus.FULFILLED, StoreWindowStatus.CANCELLED):
            raise ValueError("A fulfilled or cancelled window cannot be reopened")
        # Opened past its closing time, the lifecycle job would close it again
        # within 15 minutes: members got "ordering is open" and then "ordering
        # has closed" (W67b-16).
        if _past_closing_time(window, _utcnow()):
            raise ValueError(
                "This window's closing time has passed. Move the closing time "
                "later, or turn off closing automatically, before opening it."
            )

        window.status = StoreWindowStatus.OPEN
        window.opened_at = _utcnow()
        window.closed_at = None
        window.close_notice_sent_at = None
        window.closing_reminder_sent_at = None
        await self.db.commit()
        await self.db.refresh(window)

        settings = await self.get_settings(organization_id)
        # Checkout refuses every order while the store is switched off, so
        # "now taking orders" would send members to a closed page.
        if (
            notify_members
            and window.notify_on_open
            and settings.send_window_opened
            and settings.is_enabled
        ):
            sent = await self.notifications.send_window_opened(
                window, settings, message=message
            )
            if sent:
                window.open_notice_sent_at = _utcnow()
                await self.db.commit()
        refreshed = await self.get_window(window_id, organization_id, reload=True)
        return refreshed or window

    async def record_vendor_order(
        self,
        window_id: str,
        organization_id: str,
        actor_id: Optional[str],
        vendor_name: Optional[str] = None,
        vendor_reference: Optional[str] = None,
        expected_delivery_date: Optional[date] = None,
        advance_orders: bool = True,
        notify_members: bool = True,
        message: Optional[str] = None,
        clear: Collection[str] = (),
    ) -> Dict[str, Any]:
        """Log that the bulk order has gone to the vendor, and move the orders.

        This is the step between "ordering closed" and "come pick it up", and
        it is the one members chase. Recording it does three things at once so
        the quartermaster is not left doing them separately and forgetting the
        third: it stamps who the order went to and when, it advances the paid
        orders to ORDERED, and it tells the members it went.

        Orders the payment policy holds back are skipped rather than advanced —
        they were not on the sheet the vendor received, so saying they were
        ordered would be a lie the member later discovers at pickup.

        ``clear`` names the vendor details to empty: ``None`` for one of them
        means it was not mentioned.
        """
        window = await self.get_window(window_id, organization_id)
        if not window:
            raise ValueError("Order window not found")
        if window.status in (StoreWindowStatus.DRAFT, StoreWindowStatus.SCHEDULED):
            raise ValueError("Open the window before recording a vendor order")
        if window.status == StoreWindowStatus.CANCELLED:
            raise ValueError("A cancelled window has nothing to order")

        if vendor_name is not None:
            window.vendor_name = vendor_name.strip() or None
        if vendor_reference is not None:
            window.vendor_reference = vendor_reference.strip() or None
        if expected_delivery_date is not None:
            window.expected_delivery_date = expected_delivery_date
        for field in clear:
            if field not in VENDOR_DETAIL_FIELDS:
                raise ValueError(f"{field} cannot be cleared here")
            setattr(window, field, None)
        # Recording again corrects the vendor details or orders the late
        # payers. Whether this is the first recording decides who is emailed
        # below, so a re-run does not tell everyone a second time (W67b-13).
        first_recording = window.vendor_ordered_at is None
        if first_recording:
            window.vendor_ordered_at = _utcnow()
            window.vendor_ordered_by = actor_id
        await self.db.commit()
        await self.db.refresh(window)

        skipped: List[Dict[str, str]] = []
        advanced_ids: List[str] = []
        if advance_orders:
            # Every order in the window, not one page of them, and only those
            # not yet with the vendor: an order already Ready or Fulfilled is
            # past this step, and moving it back would tell its member the
            # goods they were told to collect are on order again (W67b-13).
            pending = await self.db.execute(
                select(StoreOrder.id)
                .where(
                    StoreOrder.window_id == str(window.id),
                    StoreOrder.organization_id == str(organization_id),
                    StoreOrder.status.in_(_BEFORE_VENDOR_ORDER_STATUSES),
                )
                .order_by(StoreOrder.created_at)
            )
            candidate_ids = [str(order_id) for order_id in pending.scalars().all()]
            result = await self.bulk_update_status(
                organization_id,
                candidate_ids,
                StoreOrderStatus.ORDERED,
                actor_id,
                notify_members=False,
            )
            skipped = result["errors"]
            refused = {error["order_id"] for error in skipped}
            advanced_ids = [i for i in candidate_ids if i not in refused]
            # A re-run that sends more orders to the vendor is a new order
            # date; one that only corrects the details is not.
            window = await self.get_window(window_id, organization_id, reload=True)
            if window is None:
                raise ValueError("Order window not found")
            if advanced_ids and not first_recording:
                window.vendor_ordered_at = _utcnow()
                window.vendor_ordered_by = actor_id
                await self.db.commit()

        notified = 0
        settings = await self.get_settings(organization_id)
        if notify_members and settings.send_vendor_order_updates:
            # The orders this call advanced are what decides a re-run: their
            # members have not been told, everyone else in the window has. On
            # the first recording, members whose orders were already marked
            # Ordered by hand are told as well. Under pay-before-vendor-order
            # an unpaid order was held out of the purchase order, so its member
            # is not told it was placed (W67b-11).
            recipients = set(await self._customer_emails(advanced_ids, organization_id))
            if first_recording:
                recipients.update(
                    await self._window_customer_emails(
                        window.id,
                        organization_id,
                        settled_only=(
                            settings.payment_policy
                            == StorePaymentPolicy.BEFORE_VENDOR_ORDER
                        ),
                    )
                )
            if recipients:
                notified = await self.notifications.send_vendor_order_placed(
                    window, settings, sorted(recipients), message=message
                )

        # Advancing commits once per order, which expires the window. The
        # response reads its offerings, and a lazy load there raises
        # MissingGreenlet: the recording succeeded, and the officer was shown
        # a 500 that invited recording it again.
        window = (
            await self.get_window(window_id, organization_id, reload=True) or window
        )
        return {
            "window": window,
            "advanced": len(advanced_ids),
            "skipped": skipped,
            "notified": notified,
        }

    async def close_window(
        self,
        window_id: str,
        organization_id: str,
        notify_members: bool = True,
        message: Optional[str] = None,
        closed_by: Optional[str] = None,
    ) -> StoreOrderWindow:
        # Locked for the reason open_window is.
        window = await self._lock_window(window_id, organization_id)
        if not window:
            raise ValueError("Order window not found")
        if window.status == StoreWindowStatus.CLOSED:
            await self.db.commit()
            return window
        if window.status in (StoreWindowStatus.FULFILLED, StoreWindowStatus.CANCELLED):
            raise ValueError("That window is already finished")

        window.status = StoreWindowStatus.CLOSED
        window.closed_at = _utcnow()
        window.closed_by = closed_by
        await self.db.commit()
        await self.db.refresh(window)

        settings = await self.get_settings(organization_id)
        if notify_members and settings.send_window_closed:
            recipients = await self._window_customer_emails(window_id, organization_id)
            if recipients:
                sent = await self.notifications.send_window_closed(
                    window, settings, recipients, message=message
                )
                if sent:
                    window.close_notice_sent_at = _utcnow()
                    await self.db.commit()
        refreshed = await self.get_window(window_id, organization_id, reload=True)
        return refreshed or window

    _WINDOW_CANCEL_REASON = "The order window was cancelled"

    async def _lock_window(
        self, window_id: str, organization_id: str
    ) -> Optional[StoreOrderWindow]:
        """Lock a window the way checkout does, and re-read it under the lock.

        Store settings first, then the window: the order `_price_lines` takes
        them in, so a change to the window and a checkout into it serialize
        instead of deadlocking, and whichever runs second sees what the first
        committed.
        """
        await self.db.execute(
            select(StoreSettings.id)
            .where(StoreSettings.organization_id == str(organization_id))
            .with_for_update()
        )
        result = await self.db.execute(
            select(StoreOrderWindow)
            .where(
                StoreOrderWindow.id == str(window_id),
                StoreOrderWindow.organization_id == str(organization_id),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        window: Optional[StoreOrderWindow] = result.scalar_one_or_none()
        return window

    async def cancel_window(
        self, window_id: str, organization_id: str, actor_id: Optional[str]
    ) -> StoreOrderWindow:
        """Cancel a window and, with it, every order still open in it.

        Owner decision (W67b-12, 2026-11-21). A cancelled window's orders used
        to stay open, so payment reminders kept chasing members for goods that
        would never be ordered. Each open order now gets its date, reason,
        timeline entry and cancellation notice, as cancel_order gives one.

        Refused while any of those orders has money recorded or a payment report
        waiting: cancelling leaves amount_paid alone, and a whole window of
        cancelled orders still holding money is W67b-2 in bulk. Staff refund or
        settle those first; the refusal names them.

        Safe to run twice: a cancelled window is returned as it is. The window
        and its orders are cancelled in one transaction, under the same locks
        checkout takes, so a run cannot stop part way, a checkout cannot slip an
        order in, and a payment cannot land on an order after the check.
        """
        window = await self._lock_window(window_id, organization_id)
        if not window:
            raise ValueError("Order window not found")
        if window.status == StoreWindowStatus.CANCELLED:
            again = await self.get_window(window_id, organization_id, reload=True)
            return again or window
        if window.status == StoreWindowStatus.FULFILLED:
            raise ValueError("A fulfilled window cannot be cancelled")

        # Locking reads: record_payment and report_payment lock an order row
        # before they change it, so a payment either commits before this read
        # (and the check below sees it) or waits and then finds the order
        # cancelled. The whole window is cancelled in this one transaction for
        # the same reason; committing order by order released the locks part
        # way through.
        result = await self.db.execute(
            select(StoreOrder)
            .where(
                StoreOrder.window_id == str(window_id),
                StoreOrder.organization_id == str(organization_id),
                StoreOrder.status.notin_(
                    [StoreOrderStatus.CANCELLED, StoreOrderStatus.FULFILLED]
                ),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        open_orders = list(result.scalars().all())
        holding_money = sorted(
            order.order_number
            for order in open_orders
            if _money(order.amount_paid) > 0
            or order.payment_status == StorePaymentStatus.PENDING_VERIFICATION
        )
        if holding_money:
            raise ValueError(
                list_within_detail_limit(
                    "These orders have money recorded or a payment report " "waiting: ",
                    holding_money,
                    ". Refund or settle them before cancelling the window.",
                )
            )

        order_ids = [str(order.id) for order in open_orders]
        for order in open_orders:
            self._mark_order_cancelled(
                order, organization_id, actor_id, self._WINDOW_CANCEL_REASON
            )
        await self._restock_orders(organization_id, order_ids)
        window.status = StoreWindowStatus.CANCELLED
        window.cancelled_at = _utcnow()
        await self.db.commit()

        # Notices go out only after the cancellations are committed, so no
        # member is told about a cancellation that then rolled back. A crash
        # part way through the sends leaves some members unemailed rather than
        # emailing anyone twice; their orders show the cancellation either way.
        await self._send_cancellation_notices(
            order_ids, organization_id, self._WINDOW_CANCEL_REASON
        )
        refreshed = await self.get_window(window_id, organization_id, reload=True)
        return refreshed or window

    async def fulfill_window(
        self, window_id: str, organization_id: str
    ) -> StoreOrderWindow:
        """Mark a window as fully distributed.

        Owner decision (W67b-12, 2026-11-21): only a closed window, and only
        once every order in it is fulfilled or cancelled. It could be marked
        from any state before, an open one included, which skipped the close
        and its notice and called a window done while members waited.
        """
        window = await self.get_window(window_id, organization_id)
        if not window:
            raise ValueError("Order window not found")
        if window.status == StoreWindowStatus.FULFILLED:
            return window
        if window.status != StoreWindowStatus.CLOSED:
            raise ValueError("Only a closed window can be marked fulfilled")
        outstanding = await self.db.scalar(
            select(func.count(StoreOrder.id)).where(
                StoreOrder.window_id == str(window_id),
                StoreOrder.organization_id == str(organization_id),
                StoreOrder.status.notin_(
                    [StoreOrderStatus.CANCELLED, StoreOrderStatus.FULFILLED]
                ),
            )
        )
        if outstanding:
            noun = "order is" if outstanding == 1 else "orders are"
            raise ValueError(
                f"{outstanding} {noun} not fulfilled or cancelled yet. Finish or "
                "cancel them before marking the window fulfilled."
            )
        window.status = StoreWindowStatus.FULFILLED
        await self.db.commit()
        await self.db.refresh(window)
        return window

    async def delete_window(self, window_id: str, organization_id: str) -> None:
        # Under checkout's locks, and the check is a locking (current) read: a
        # checkout that took the lock first has committed its order by the
        # time this reads, and one that arrives later finds the window gone.
        window = await self._lock_window(window_id, organization_id)
        if not window:
            raise ValueError("Order window not found")
        has_order = await self.db.scalar(
            select(StoreOrder.id)
            .where(
                StoreOrder.window_id == str(window_id),
                StoreOrder.organization_id == str(organization_id),
            )
            .limit(1)
            .with_for_update()
        )
        if has_order:
            raise ValueError(
                "This window already has orders — cancel it instead of deleting"
            )
        await self.db.delete(window)
        await self.db.commit()

    async def _customer_emails(
        self, order_ids: Sequence[str], organization_id: str
    ) -> List[str]:
        """The addresses on these orders, one each."""
        if not order_ids:
            return []
        result = await self.db.execute(
            select(StoreOrder.customer_email).where(
                StoreOrder.id.in_([str(order_id) for order_id in order_ids]),
                StoreOrder.organization_id == str(organization_id),
                StoreOrder.customer_email.isnot(None),
            )
        )
        return sorted({email for email in result.scalars().all() if email})

    async def _window_customer_emails(
        self, window_id: str, organization_id: str, settled_only: bool = False
    ) -> List[str]:
        """The members with a live order in this window, one address each.

        ``settled_only`` keeps only orders with nothing owed, decided by
        ``_is_settled`` -- the same rule that holds an unpaid order out of the
        vendor order, so the two cannot disagree about who was ordered for.
        """
        result = await self.db.execute(
            select(StoreOrder).where(
                StoreOrder.window_id == str(window_id),
                StoreOrder.organization_id == str(organization_id),
                StoreOrder.status != StoreOrderStatus.CANCELLED,
                StoreOrder.customer_email.isnot(None),
            )
        )
        return sorted(
            {
                order.customer_email
                for order in result.scalars().all()
                if order.customer_email and (not settled_only or _is_settled(order))
            }
        )

    # ==================================================================
    # Shopper view
    # ==================================================================

    async def get_open_windows(
        self, organization_id: str, taking_orders: bool = False
    ) -> List[StoreOrderWindow]:
        # Eager-loads the offerings the same way list_windows/get_window do.
        # The admin dashboard renders the open window through the full window
        # payload, which reads window.offerings — a lazy load there raises
        # MissingGreenlet under async SQLAlchemy and 500s the whole page, so a
        # department only saw it once it had a window open.
        result = await self.db.execute(
            select(StoreOrderWindow)
            # Offerings and their products are eager-loaded for the same reason
            # list_windows and get_window do it: the endpoint layer serializes a
            # window through _window_payload, which reads window.offerings and
            # each offering.product.name. Under asyncio a lazy load there raises
            # MissingGreenlet rather than emitting a query, so the store
            # administrator's landing page answered 500 whenever a window was
            # actually open -- that is, whenever the store was in use.
            .options(
                selectinload(StoreOrderWindow.offerings).selectinload(
                    StoreWindowProduct.product
                )
            )
            .where(
                StoreOrderWindow.organization_id == str(organization_id),
                StoreOrderWindow.status == StoreWindowStatus.OPEN,
            )
            .order_by(StoreOrderWindow.closes_at.is_(None), StoreOrderWindow.closes_at)
        )
        windows = list(result.scalars().all())
        if taking_orders:
            # The admin dashboard keeps showing a window until it is closed;
            # members are not offered one whose closing time has passed.
            now = _utcnow()
            windows = [w for w in windows if not _past_closing_time(w, now)]
        return windows

    async def get_storefront(
        self,
        organization_id: str,
        user_id: Optional[str] = None,
        window_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Assemble everything the member-facing store needs in one payload."""
        settings = await self.get_settings(organization_id)
        open_windows = await self.get_open_windows(organization_id, taking_orders=True)

        window: Optional[StoreOrderWindow] = None
        if window_id:
            window = next((w for w in open_windows if w.id == str(window_id)), None)
            if window is None:
                raise ValueError("That order window is not open")
        elif open_windows:
            window = open_windows[0]

        products: List[Dict[str, Any]] = []
        if window is not None and settings.is_enabled:
            products = await self._build_offers(organization_id, window, user_id)

        return {
            "settings": settings,
            "window": window,
            "other_open_windows": [
                w for w in open_windows if window and w.id != window.id
            ],
            "products": products,
        }

    async def _build_offers(
        self,
        organization_id: str,
        window: StoreOrderWindow,
        user_id: Optional[str],
    ) -> List[Dict[str, Any]]:
        """Resolve which products a window offers, at what price and limit."""
        offering_result = await self.db.execute(
            select(StoreWindowProduct).where(
                StoreWindowProduct.window_id == window.id,
                StoreWindowProduct.organization_id == str(organization_id),
            )
        )
        offerings = {o.product_id: o for o in offering_result.scalars().all()}

        product_query = (
            select(StoreProduct)
            .options(selectinload(StoreProduct.variants))
            .where(
                StoreProduct.organization_id == str(organization_id),
                StoreProduct.status == StoreProductStatus.ACTIVE,
            )
        )
        if not window.include_all_products:
            if not offerings:
                return []
            product_query = product_query.where(StoreProduct.id.in_(offerings.keys()))
        product_result = await self.db.execute(
            product_query.order_by(StoreProduct.sort_order, StoreProduct.name)
        )
        products = list(product_result.scalars().all())
        if not products:
            return []

        window_totals = await self._ordered_quantities(window.id, organization_id)
        member_totals = (
            await self._ordered_quantities(window.id, organization_id, user_id=user_id)
            if user_id
            else {}
        )
        products_with_images = await self.products_with_images(
            organization_id, [product.id for product in products]
        )

        offers: List[Dict[str, Any]] = []
        for product in products:
            offering = offerings.get(product.id)
            price = _money(
                offering.price_override
                if offering is not None and offering.price_override is not None
                else product.price
            )
            max_per_member = (
                offering.max_per_member
                if offering is not None and offering.max_per_member is not None
                else product.max_per_member
            )

            available = self._remaining_units(
                product=product,
                offering=offering,
                window_totals=window_totals,
                member_totals=member_totals,
                max_per_member=max_per_member,
            )
            # The same caps without the member's own allowance. ``available``
            # folds that in, and the storefront read every low figure as stock:
            # an untracked item with a limit of 2 per member read "Only 2 left"
            # in every size, and a member who had ordered their 2 was told it
            # was sold out (W67).
            stock_available = self._remaining_units(
                product=product,
                offering=offering,
                window_totals=window_totals,
                member_totals=member_totals,
                max_per_member=None,
            )

            variants = []
            for variant in product.variants:
                if not variant.is_active:
                    continue
                variant_remaining = self._variant_remaining(variant, available)
                variants.append(
                    {
                        "id": variant.id,
                        "label": variant.label,
                        "price": _money(price + _money(variant.price_delta)),
                        "available_quantity": variant_remaining,
                        "stock_available": self._variant_remaining(
                            variant, stock_available
                        ),
                        "is_available": variant_remaining is None
                        or variant_remaining > 0,
                    }
                )

            if product.requires_variant and not variants:
                continue

            offers.append(
                {
                    "id": product.id,
                    "name": product.name,
                    "description": product.description,
                    "image_url": self.resolve_image_url(
                        product, product.id in products_with_images
                    ),
                    "category": product.category,
                    "price": price,
                    "is_taxable": product.is_taxable,
                    "requires_variant": product.requires_variant,
                    "max_per_member": max_per_member,
                    "personalization_enabled": product.personalization_enabled,
                    "personalization_required": product.personalization_required,
                    "personalization_label": product.personalization_label,
                    "personalization_max_length": (
                        product.personalization_max_length or 30
                    ),
                    "personalization_price": _money(product.personalization_price),
                    "personalization_thread_color": normalize_thread_color(
                        product.personalization_thread_color
                    ),
                    "personalization_thread_color_hex": thread_color_hex(
                        product.personalization_thread_color
                    ),
                    "personalization_method": normalize_personalization_method(
                        product.personalization_method
                    ),
                    "available_quantity": available,
                    "stock_available": stock_available,
                    # Each option's own figure already folds in the product's
                    # caps, so an item sold by size is available exactly when
                    # one of its sizes is.
                    "is_available": (
                        any(v["is_available"] for v in variants)
                        if product.requires_variant
                        else available is None or available > 0
                    ),
                    "variants": variants,
                }
            )
        return offers

    def _remaining_units(
        self,
        product: StoreProduct,
        offering: Optional[StoreWindowProduct],
        window_totals: Dict[Tuple[Optional[str], Optional[str]], int],
        member_totals: Dict[Tuple[Optional[str], Optional[str]], int],
        max_per_member: Optional[int],
    ) -> Optional[int]:
        """Tightest of stock / window cap / per-member cap; None means unlimited.

        ``stock_quantity`` is units on hand and an order has already lowered it
        (`_take_stock`), so nothing ordered is taken off it again here. The two
        limits below are a window's own, and do count that window's orders.
        """
        caps: List[int] = []

        product_ordered = sum(
            qty for (pid, _vid), qty in window_totals.items() if pid == product.id
        )
        if product.track_stock and product.stock_quantity is not None:
            caps.append(max(product.stock_quantity, 0))
        if offering is not None and offering.quantity_limit is not None:
            caps.append(max(offering.quantity_limit - product_ordered, 0))
        if max_per_member is not None:
            already = sum(
                qty for (pid, _vid), qty in member_totals.items() if pid == product.id
            )
            caps.append(max(max_per_member - already, 0))

        return min(caps) if caps else None

    def _variant_remaining(
        self,
        variant: StoreProductVariant,
        product_remaining: Optional[int],
    ) -> Optional[int]:
        if variant.stock_quantity is None:
            return product_remaining
        remaining: int = max(variant.stock_quantity, 0)
        if product_remaining is None:
            return remaining
        return min(remaining, product_remaining)

    async def _ordered_quantities(
        self,
        window_id: str,
        organization_id: str,
        user_id: Optional[str] = None,
        for_update: bool = False,
    ) -> Dict[Tuple[Optional[str], Optional[str]], int]:
        """Units already claimed in a window, keyed by (product_id, variant_id).

        ``for_update`` makes the tally a locking read, and only the order-placing
        path asks for it — browsing the store must not take write locks on the
        rows it is merely counting.

        Locking the product row in ``_lock_products`` serializes the decision but
        does **not** refresh the caller's REPEATABLE READ snapshot, and by the
        time ``create_order`` gets here it has already read the settings row, so
        the snapshot predates the lock. A plain SELECT would then answer from
        before the order that beat us committed: the loser of the race counts a
        stale tally, sees the last unit as free, and the cap is exceeded by
        however many members tapped at once (CLAUDE.md pitfall #27).
        """
        query = (
            select(
                StoreOrderItem.product_id,
                StoreOrderItem.variant_id,
                func.sum(StoreOrderItem.quantity),
            )
            .join(StoreOrder, StoreOrder.id == StoreOrderItem.order_id)
            .where(
                StoreOrder.window_id == str(window_id),
                StoreOrder.organization_id == str(organization_id),
                StoreOrder.status.notin_(_INACTIVE_ORDER_STATUSES),
            )
            .group_by(StoreOrderItem.product_id, StoreOrderItem.variant_id)
        )
        if user_id:
            query = query.where(StoreOrder.user_id == str(user_id))
        if for_update:
            query = query.with_for_update()

        result = await self.db.execute(query)
        return {
            (product_id, variant_id): int(total or 0)
            for product_id, variant_id, total in result.all()
        }

    # ==================================================================
    # Orders
    # ==================================================================

    async def _generate_order_number(
        self, organization_id: str, offset: int = 0
    ) -> str:
        """Allocate ORD-YYYY-NNNN from the max existing suffix for the org.

        MAX (not count) so a deleted order never causes a number to repeat;
        ``offset`` lets the retry allocator step past a number a concurrent
        transaction just took, which REPEATABLE READ would otherwise hide.

        The year is the department's: on a US department's New Year's Eve the
        server's UTC clock has already moved to the next year.
        """
        year = (await resolve_org_today(self.db, organization_id)).year
        prefix = f"ORD-{year}-"
        result = await self.db.execute(
            select(StoreOrder.order_number).where(
                StoreOrder.organization_id == str(organization_id),
                StoreOrder.order_number.like(f"{prefix}%", escape=LIKE_ESCAPE_CHAR),
            )
        )
        highest = 0
        for number in result.scalars().all():
            suffix = (number or "").rsplit("-", 1)[-1]
            if suffix.isdigit():
                highest = max(highest, int(suffix))
        return f"{prefix}{highest + 1 + offset:04d}"

    async def _flush_with_unique_number(
        self, order: StoreOrder, organization_id: str
    ) -> None:
        """Assign an order number and flush, retrying on collision.

        Each retry runs inside a SAVEPOINT so a collision never poisons the
        caller's outer transaction.
        """
        for attempt in range(self._NUMBER_ALLOC_ATTEMPTS):
            order.order_number = await self._generate_order_number(
                organization_id, offset=attempt
            )
            nested = await self.db.begin_nested()
            try:
                self.db.add(order)
                await self.db.flush()
                await nested.commit()
                return
            except IntegrityError as exc:
                await nested.rollback()
                if "org_number" not in str(getattr(exc, "orig", exc)):
                    raise
                logger.warning(
                    "Store order number collision on {} (attempt {}), retrying",
                    order.order_number,
                    attempt + 1,
                )
        raise ValueError(
            "Could not allocate a unique order number after "
            f"{self._NUMBER_ALLOC_ATTEMPTS} attempts; please retry"
        )

    async def create_order(
        self,
        organization_id: str,
        user: User,
        data: Dict[str, Any],
    ) -> StoreOrder:
        """Place a member order against an open window.

        ``client_request_id`` makes a resend safe: the browser repeats it when
        no answer came back, and a repeat returns the order already placed. It
        is looked up before anything else, because the first attempt passed
        every check below and may have changed their answers by taking the last
        unit.
        """
        client_request_id = data.get("client_request_id") or None
        self.answered_repeat = False
        if client_request_id:
            placed = await self._order_for_request(
                organization_id, str(user.id), client_request_id
            )
            if placed is not None:
                self.answered_repeat = True
                return placed

        stopped = await StaffingClearanceService(self.db).refusal(
            organization_id, user, ClearanceActivity.STORE_ORDERS
        )
        if stopped:
            raise ValueError(stopped)

        settings = await self.get_settings(organization_id)
        if not settings.is_enabled:
            raise ValueError("The store is not currently open")

        open_windows = await self.get_open_windows(organization_id, taking_orders=True)
        if not open_windows:
            raise ValueError("There is no open order window")

        requested_window_id = data.get("window_id")
        if requested_window_id:
            window = next(
                (w for w in open_windows if w.id == str(requested_window_id)), None
            )
            if window is None:
                raise ValueError("That order window is not open")
        else:
            window = open_windows[0]

        # Normalized at the boundary rather than stored as given. Comparisons
        # below work on either form because these are (str, Enum), so an
        # un-coerced string would pass validation and then fail much later on
        # a `.value` access — the session keeps what was assigned
        # (expire_on_commit is off), so the mismatch outlives the write.
        fulfillment = _as_enum(
            StoreFulfillmentMethod,
            data.get("fulfillment_method"),
            StoreFulfillmentMethod.PICKUP,
            "delivery option",
        )
        if (
            fulfillment == StoreFulfillmentMethod.SHIP and not settings.allow_shipping
        ) or (
            fulfillment == StoreFulfillmentMethod.PICKUP and not settings.allow_pickup
        ):
            raise ValueError("That delivery option is not offered by this store")

        payment_method = _as_enum(
            StorePaymentMethod, data.get("payment_method"), None, "payment method"
        )
        accepted = settings.accepted_payment_methods or []
        if payment_method is not None:
            if accepted and payment_method.value not in accepted:
                raise ValueError("That payment method is not accepted by this store")

        lines = await self._price_lines(
            organization_id, window, data.get("items") or [], str(user.id)
        )

        subtotal = _money(sum(line["line_total"] for line in lines))
        tax_base = _money(
            sum(line["line_total"] for line in lines if line["is_taxable"])
        )
        tax_amount = _money(tax_base * Decimal(settings.tax_rate or 0))
        shipping = (
            _money(settings.shipping_flat_rate)
            if fulfillment == StoreFulfillmentMethod.SHIP
            and settings.shipping_flat_rate is not None
            else Decimal("0.00")
        )
        total = _money(subtotal + tax_amount + shipping)

        order = StoreOrder(
            id=generate_uuid(),
            organization_id=str(organization_id),
            window_id=window.id,
            user_id=str(user.id),
            customer_name=user.full_name or user.email or "Member",
            customer_email=user.email,
            customer_phone=user.phone,
            status=(
                StoreOrderStatus.AWAITING_PAYMENT
                if total > 0
                else StoreOrderStatus.PAID
            ),
            payment_status=(
                StorePaymentStatus.UNPAID if total > 0 else StorePaymentStatus.PAID
            ),
            payment_method=payment_method,
            subtotal=subtotal,
            tax_amount=tax_amount,
            shipping_amount=shipping,
            discount_amount=Decimal("0.00"),
            total=total,
            amount_paid=Decimal("0.00"),
            fulfillment_method=fulfillment,
            # Kept only for an order that ships. A member who typed an address
            # and then chose pickup still sent it, and a home address was
            # stored on an order with no use for it (W67b-9).
            shipping_address=(
                data.get("shipping_address")
                if fulfillment == StoreFulfillmentMethod.SHIP
                else None
            ),
            member_notes=data.get("member_notes"),
            client_request_id=client_request_id,
            submitted_at=_utcnow(),
        )
        if total <= 0:
            order.paid_at = _utcnow()

        await self._flush_with_unique_number(order, organization_id)

        counted_products, counted_variants = await self._move_stock(
            organization_id,
            _units_by_id((line["product_id"], line["quantity"]) for line in lines),
            _units_by_id((line["variant_id"], line["quantity"]) for line in lines),
            direction=-1,
        )
        for line in lines:
            self.db.add(
                StoreOrderItem(
                    id=generate_uuid(),
                    organization_id=str(organization_id),
                    order_id=order.id,
                    product_id=line["product_id"],
                    variant_id=line["variant_id"],
                    product_name=line["product_name"],
                    variant_label=line["variant_label"],
                    sku=line["sku"],
                    personalization_text=line["personalization_text"],
                    personalization_thread_color=line["personalization_thread_color"],
                    personalization_method=line["personalization_method"],
                    unit_price=line["unit_price"],
                    quantity=line["quantity"],
                    product_stock_taken=(
                        line["quantity"]
                        if line["product_id"] in counted_products
                        else 0
                    ),
                    variant_stock_taken=(
                        line["quantity"]
                        if line["variant_id"] in counted_variants
                        else 0
                    ),
                    line_total=line["line_total"],
                )
            )

        self.db.add(
            StoreOrderEvent(
                id=generate_uuid(),
                organization_id=str(organization_id),
                order_id=order.id,
                event_type=StoreOrderEventType.CREATED,
                to_status=order.status.value,
                message="Order submitted",
                is_member_visible=True,
                created_by=str(user.id),
            )
        )
        await self.db.commit()

        full_order = await self.get_order(order.id, organization_id, reload=True)
        if full_order is None:
            return order

        organization = await self._get_organization(organization_id)
        if settings.send_order_confirmation:
            await self.notifications.send_order_confirmation(
                full_order, settings, organization
            )
        if settings.notify_admins_on_order:
            await self.notifications.send_admin_new_order(
                full_order, settings, organization
            )
        return full_order

    async def _order_for_request(
        self, organization_id: str, user_id: str, client_request_id: str
    ) -> Optional[StoreOrder]:
        """The order the member already placed under this key, if any.

        Takes the settings row first, the lock every checkout holds until it
        commits, so an attempt still being saved is waited for. The lookup is a
        locking read because the request's snapshot is older than that order.
        """
        await self.db.execute(
            select(StoreSettings.id)
            .where(StoreSettings.organization_id == str(organization_id))
            .with_for_update()
        )
        order_id = await self.db.scalar(
            select(StoreOrder.id)
            .where(
                StoreOrder.organization_id == str(organization_id),
                StoreOrder.user_id == str(user_id),
                StoreOrder.client_request_id == client_request_id,
            )
            .with_for_update()
        )
        if order_id is None:
            return None
        # Nothing is written; this releases the locks and ends the old
        # snapshot, which would not show the order or its lines.
        await self.db.commit()
        return await self.get_order(order_id, organization_id, reload=True)

    async def _move_stock(
        self,
        organization_id: str,
        per_product: Dict[str, int],
        per_variant: Dict[str, int],
        direction: int,
    ) -> Tuple[Set[str], Set[str]]:
        """Take ordered units off the shelf, or put a cancelled order's back.

        ``stock_quantity`` is units on hand across every window (owner
        decision, W67b-1), so an order lowers it and a cancellation raises it.
        Only counts being kept are moved: a product with stock tracking off, or
        an option with no count, has no figure to correct. Rows are locked
        products first, then options, each in id order, as checkout locks them.

        Returns the ids of the products and of the options whose count moved.
        """
        moved_products: Set[str] = set()
        moved_variants: Set[str] = set()
        if per_product:
            products = await self.db.scalars(
                select(StoreProduct)
                .where(
                    StoreProduct.id.in_(per_product),
                    StoreProduct.organization_id == str(organization_id),
                )
                .order_by(StoreProduct.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            for product in products.all():
                if product.track_stock and product.stock_quantity is not None:
                    product.stock_quantity = max(
                        product.stock_quantity + direction * per_product[product.id], 0
                    )
                    moved_products.add(product.id)
        if per_variant:
            variants = await self.db.scalars(
                select(StoreProductVariant)
                .where(
                    StoreProductVariant.id.in_(per_variant),
                    StoreProductVariant.organization_id == str(organization_id),
                )
                .order_by(StoreProductVariant.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            for variant in variants.all():
                if variant.stock_quantity is not None:
                    variant.stock_quantity = max(
                        variant.stock_quantity + direction * per_variant[variant.id], 0
                    )
                    moved_variants.add(variant.id)
        return moved_products, moved_variants

    async def _restock_orders(
        self, organization_id: str, order_ids: Sequence[str]
    ) -> None:
        """Put back on the shelf what these orders took off it.

        Not every ordered unit: an order placed while a product or an option
        kept no count took nothing from it, and counting started since then
        never missed those units.
        """
        if not order_ids:
            return
        result = await self.db.execute(
            select(
                StoreOrderItem.product_id,
                StoreOrderItem.variant_id,
                StoreOrderItem.product_stock_taken,
                StoreOrderItem.variant_stock_taken,
            ).where(
                StoreOrderItem.order_id.in_([str(oid) for oid in order_ids]),
                StoreOrderItem.organization_id == str(organization_id),
            )
            # A locking read, as the orders were: a checkout that committed
            # while this waited for the window is newer than the snapshot a
            # plain read answers from, and its units would stay off the shelf.
            .with_for_update()
        )
        rows = result.all()
        await self._move_stock(
            organization_id,
            _units_by_id((pid, taken) for pid, _, taken, _ in rows),
            _units_by_id((vid, taken) for _, vid, _, taken in rows),
            direction=1,
        )

    async def _lock_products(
        self, product_ids: Sequence[str], organization_id: str
    ) -> None:
        """Take a row lock on each product being ordered.

        Availability is a read-then-write: we count what has already been
        ordered, then insert. Without a lock two members submitting at the
        same moment both see the last unit as free and both get it. Locking
        the product row serializes concurrent orders for that product, so the
        second submission's count includes the first. Ids are locked in a
        stable order because two carts holding the same pair of products in
        opposite orders would otherwise deadlock.
        """
        ordered_ids = sorted({str(pid).lower() for pid in product_ids if pid})
        if not ordered_ids:
            return
        await self.db.execute(
            select(StoreProduct.id)
            .where(
                StoreProduct.id.in_(ordered_ids),
                StoreProduct.organization_id == str(organization_id),
            )
            .order_by(StoreProduct.id)
            .with_for_update()
        )

    @staticmethod
    def _normalize_personalization(
        product: StoreProduct, raw: Optional[str]
    ) -> Optional[str]:
        """Validate and clean the per-line personalization text.

        Returns ``None`` when the product does not offer personalization, so a
        client cannot smuggle arbitrary text onto a line the department never
        agreed to customize.
        """
        text = (raw or "").strip()
        if not product.personalization_enabled:
            return None
        if not text:
            if product.personalization_required:
                label = product.personalization_label or "personalization"
                raise ValueError(f"'{product.name}' requires {label}")
            return None
        limit = product.personalization_max_length or 30
        if len(text) > limit:
            raise ValueError(
                f"Personalization for '{product.name}' is limited to "
                f"{limit} characters"
            )
        return text

    async def _price_lines(
        self,
        organization_id: str,
        window: StoreOrderWindow,
        items: Sequence[Dict[str, Any]],
        user_id: str,
    ) -> List[Dict[str, Any]]:
        """Validate the cart and price every line from the catalog."""
        if not items:
            raise ValueError("An order must contain at least one item")

        offering_result = await self.db.execute(
            select(StoreWindowProduct).where(
                StoreWindowProduct.window_id == window.id,
                StoreWindowProduct.organization_id == str(organization_id),
            )
        )
        offerings = {o.product_id: o for o in offering_result.scalars().all()}

        # Serialize the whole decision on the ORGANISATION before anything else.
        #
        # This is the "lock the parent, not the rows being counted" half of
        # CLAUDE.md pitfall #27, and it is what makes the locking tallies below
        # safe rather than merely correct. Those tallies are range reads over an
        # order window that is usually empty when it opens, so under InnoDB they
        # take next-key/**gap** locks over that empty range. Gap locks do not
        # conflict with each other, so two transactions can hold the same gap
        # and then block each other's INSERT on the insertion-intention lock it
        # needs — a guaranteed deadlock, which InnoDB resolves by killing one
        # member's order with a 1213.
        #
        # It took two rounds of review to get the granularity right, and both
        # were measured against a real database rather than argued:
        #
        #   * Locking nothing but the products: two members ordering *different*
        #     products sail past `_lock_products` (disjoint rows) and collide in
        #     the gap. 5 disjoint-cart rounds -> 2 deadlocks. (Codex P2.)
        #   * Locking the window row: fixes that, and still deadlocks *across*
        #     windows. `store_orders` is indexed on (organization_id, window_id),
        #     so two open windows with empty/sparse ranges share one gap while
        #     their parent rows are different and therefore uncontended — and the
        #     store genuinely supports several open windows at once, which is what
        #     `other_open_windows` on the storefront payload is for.
        #     4 cross-window rounds -> 1 deadlock. (Codex P3.)
        #
        # The organisation is the narrowest parent that covers every gap the
        # tallies can touch, because every one of those ranges is org-scoped.
        # `store_settings` is the natural row for it: exactly one per
        # organisation (unique constraint), and `create_order` has already
        # called `get_settings()` before reaching here, so it always exists.
        #
        # The cost is that order placement serializes per organisation rather
        # than per window. For a department storefront that is nothing, and it is
        # what the capacity check needs anyway — a tally that another order can
        # invalidate mid-decision is the bug this whole block exists to prevent.
        #
        # Lock order is organisation -> window -> products -> tallies on every
        # path through here, so these cannot invert against each other.
        await self.db.execute(
            select(StoreSettings.id)
            .where(StoreSettings.organization_id == str(organization_id))
            .with_for_update()
        )
        # The window's status is read again under its lock. `create_order`
        # chose the window from a read taken before any lock, so a window that
        # was cancelled or deleted while this order waited would otherwise
        # take the order anyway: cancel_window and delete_window take the same
        # two locks, in the same order, before they change the window.
        locked_status = await self.db.scalar(
            select(StoreOrderWindow.status)
            .where(StoreOrderWindow.id == window.id)
            .with_for_update()
        )
        if locked_status != StoreWindowStatus.OPEN:
            raise ValueError("That order window is not open")

        # Then the products, then count: the counts below must not be able to
        # change under a concurrent order between here and the insert.
        await self._lock_products(
            [item["product_id"] for item in items], organization_id
        )

        window_totals = await self._ordered_quantities(
            window.id, organization_id, for_update=True
        )
        member_totals = await self._ordered_quantities(
            window.id, organization_id, user_id=user_id, for_update=True
        )

        # Collapse duplicate cart lines so per-product limits see the true ask.
        # Personalization is part of the key: two shirts with different names
        # are different goods and must stay separate lines.
        merged: Dict[Tuple[str, Optional[str], Optional[str]], int] = {}
        for item in items:
            product_id = str(item["product_id"]).lower()
            variant_id = item.get("variant_id")
            key = (
                product_id,
                str(variant_id).lower() if variant_id is not None else None,
                (item.get("personalization_text") or "").strip() or None,
            )
            merged[key] = merged.get(key, 0) + int(item["quantity"])

        lines: List[Dict[str, Any]] = []
        requested_per_product: Dict[str, int] = {}
        requested_per_variant: Dict[Tuple[str, str], int] = {}
        for (product_id, variant_id, _text), quantity in merged.items():
            requested_per_product[product_id] = (
                requested_per_product.get(product_id, 0) + quantity
            )
            if variant_id is not None:
                variant_key = (product_id, str(variant_id))
                requested_per_variant[variant_key] = (
                    requested_per_variant.get(variant_key, 0) + quantity
                )

        # One query for the whole cart, not one per line. Everything from the
        # organisation lock above to the insert is a critical section that now
        # spans the whole organisation rather than a single window, and the
        # request schema bounds only the *minimum* line count
        # (`items: List[StoreOrderItemInput] = Field(..., min_length=1)`) — so a
        # per-line round trip lets one large cart hold every other member's
        # checkout in the department behind it. Same predicate `_lock_products`
        # already uses: org-scoped, ids lowercased, so this resolves exactly the
        # rows that were just locked. Raised as a security finding on PR #2470.
        product_result = await self.db.execute(
            select(StoreProduct)
            .options(selectinload(StoreProduct.variants))
            .where(
                StoreProduct.id.in_({product_id for product_id, _v, _t in merged}),
                StoreProduct.organization_id == str(organization_id),
            )
            # Locking reads, both of them: stock is read here and lowered by
            # `_take_stock`, and a plain SELECT would answer from a snapshot
            # older than the order this one waited behind (pitfall #27).
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        await self.db.execute(
            select(StoreProductVariant)
            .where(
                StoreProductVariant.product_id.in_(
                    {product_id for product_id, _v, _t in merged}
                ),
                StoreProductVariant.organization_id == str(organization_id),
            )
            .order_by(StoreProductVariant.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        products_by_id = {
            product.id.lower(): product for product in product_result.scalars().all()
        }

        for (product_id, variant_id, personalization), quantity in merged.items():
            product = products_by_id.get(product_id)
            if product is None or product.status != StoreProductStatus.ACTIVE:
                raise ValueError("One of the items is no longer available")

            offering = offerings.get(product.id)
            if not window.include_all_products and offering is None:
                raise ValueError(f"'{product.name}' is not offered in this window")

            variant: Optional[StoreProductVariant] = None
            if variant_id:
                variant = next(
                    (
                        v
                        for v in product.variants
                        if v.id == str(variant_id) and v.is_active
                    ),
                    None,
                )
                if variant is None:
                    raise ValueError(f"Selected option for '{product.name}' is invalid")
            elif product.requires_variant:
                raise ValueError(f"Choose an option for '{product.name}'")

            price = _money(
                offering.price_override
                if offering is not None and offering.price_override is not None
                else product.price
            )
            unit_price = _money(price + _money(variant.price_delta if variant else 0))
            # The guard that cannot be bypassed: a price saved before the
            # save-time checks existed, or a later base-price change, still
            # meets it here (W67b-6).
            if unit_price < 0:
                label = f" ({variant.label})" if variant else ""
                raise ValueError(
                    f"'{product.name}{label}' is priced below zero. Ask the "
                    "quartermaster to correct its price."
                )

            personalization_text = self._normalize_personalization(
                product, personalization
            )
            if personalization_text:
                unit_price = _money(unit_price + _money(product.personalization_price))

            max_per_member = (
                offering.max_per_member
                if offering is not None and offering.max_per_member is not None
                else product.max_per_member
            )
            remaining = self._remaining_units(
                product=product,
                offering=offering,
                window_totals=window_totals,
                member_totals=member_totals,
                max_per_member=max_per_member,
            )
            # The cap applies to the product as a whole, so compare it against
            # the combined ask across every variant of that product in the cart.
            if remaining is not None and requested_per_product[product.id] > remaining:
                stock_remaining = self._remaining_units(
                    product=product,
                    offering=offering,
                    window_totals=window_totals,
                    member_totals=member_totals,
                    max_per_member=None,
                )
                # Name the limit that binds. "Only 2 remain available" for a
                # member at their per-member limit read as the item selling
                # out, when anybody else could still order it (W67).
                if max_per_member is not None and (
                    stock_remaining is None or stock_remaining > remaining
                ):
                    if remaining == 0:
                        raise ValueError(
                            f"You have already ordered the most allowed of "
                            f"'{product.name}' in this window "
                            f"({max_per_member} per member)"
                        )
                    raise ValueError(
                        f"You can order {remaining} more of '{product.name}' "
                        f"in this window ({max_per_member} per member)"
                    )
                raise ValueError(
                    f"Only {remaining} of '{product.name}' remain available"
                )

            if variant is not None and variant.stock_quantity is not None:
                variant_remaining = self._variant_remaining(variant, None)
                variant_requested = requested_per_variant[(product.id, variant.id)]
                if (
                    variant_remaining is not None
                    and variant_requested > variant_remaining
                ):
                    raise ValueError(
                        f"Only {variant_remaining} of "
                        f"'{product.name} — {variant.label}' remain available"
                    )

            lines.append(
                {
                    "product_id": product.id,
                    "variant_id": variant.id if variant else None,
                    "product_name": product.name,
                    "variant_label": variant.label if variant else None,
                    "sku": (variant.sku if variant and variant.sku else product.sku),
                    "personalization_text": personalization_text,
                    # Frozen with the line: the quartermaster may switch this
                    # product to a different thread next season, and the vendor
                    # sheet for an order placed today must not change with it.
                    "personalization_thread_color": (
                        normalize_thread_color(
                            product.personalization_thread_color
                        ).value
                        # Engraving has no thread. Carrying one anyway is what
                        # put "Gold" on the vendor sheet for a challenge coin.
                        if personalization_text
                        and uses_thread_color(product.personalization_method)
                        else None
                    ),
                    "personalization_method": (
                        normalize_personalization_method(
                            product.personalization_method
                        ).value
                        if personalization_text
                        else None
                    ),
                    "unit_price": unit_price,
                    "quantity": quantity,
                    "line_total": _money(unit_price * quantity),
                    "is_taxable": product.is_taxable,
                }
            )
        return lines

    async def get_order(
        self,
        order_id: str,
        organization_id: str,
        user_id: Optional[str] = None,
        for_update: bool = False,
        reload: bool = False,
    ) -> Optional[StoreOrder]:
        """Fetch one order, always org-scoped; ``user_id`` narrows to the owner.

        ``for_update`` locks the order row and re-reads it past the session's
        identity map, for a read-modify-write on its money columns (SF-9).

        ``reload`` re-reads past the identity map without the lock, for the
        read after a write: a write adds its timeline event by ``order_id``,
        so an order the session already holds would otherwise come back
        without the event just written.
        """
        query = (
            select(StoreOrder)
            .options(
                selectinload(StoreOrder.items),
                selectinload(StoreOrder.events).selectinload(StoreOrderEvent.author),
                selectinload(StoreOrder.window),
            )
            .where(
                StoreOrder.id == str(order_id),
                StoreOrder.organization_id == str(organization_id),
            )
        )
        if user_id:
            query = query.where(StoreOrder.user_id == str(user_id))
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        elif reload:
            query = query.execution_options(populate_existing=True)
        result = await self.db.execute(query)
        store_order: Optional[StoreOrder] = result.scalar_one_or_none()
        return store_order

    async def list_orders(
        self,
        organization_id: str,
        window_id: Optional[str] = None,
        status: Optional[str] = None,
        payment_status: Optional[str] = None,
        payment_method: Optional[str] = None,
        user_id: Optional[str] = None,
        search: Optional[str] = None,
        submitted_within_hours: Optional[int] = None,
        open_only: bool = False,
        exclude_cancelled: bool = False,
        cancelled_with_money: bool = False,
        page: int = 1,
        page_size: int = 25,
    ) -> Tuple[List[StoreOrder], int]:
        filters = [StoreOrder.organization_id == str(organization_id)]
        if window_id:
            filters.append(StoreOrder.window_id == str(window_id))
        if status:
            filters.append(StoreOrder.status == status)
        if payment_status:
            filters.append(StoreOrder.payment_status == payment_status)
        if payment_method:
            # "Who paid by Zelle?" is the reconciliation question this answers:
            # every app settles separately, so the quartermaster works one
            # payout at a time.
            filters.append(StoreOrder.payment_method == payment_method)
        if user_id:
            filters.append(StoreOrder.user_id == str(user_id))
        if submitted_within_hours is not None:
            filters.append(
                StoreOrder.submitted_at
                >= _utcnow() - timedelta(hours=int(submitted_within_hours))
            )
        if open_only:
            filters.append(
                StoreOrder.status.notin_(
                    [StoreOrderStatus.FULFILLED, StoreOrderStatus.CANCELLED]
                )
            )
        if exclude_cancelled:
            # Narrower than `open_only`, and deliberately so. The admin hub's
            # pending-verification queue excludes cancelled orders — cancelling
            # leaves `payment_status` untouched, so the flag survives for ever
            # on work that can no longer be done — but it still counts a
            # fulfilled one, which a department whose payment policy allows
            # handing over before the money settles can have. `open_only` would
            # hide those, leaving the linked list short of its own headline.
            filters.append(StoreOrder.status != StoreOrderStatus.CANCELLED)
        if cancelled_with_money:
            filters.extend(cancelled_with_money_criteria())
        if search:
            pattern = like_pattern(search)
            filters.append(
                or_(
                    StoreOrder.order_number.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    StoreOrder.customer_name.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    # Encrypted at rest: only a complete address matches.
                    StoreOrder.customer_email_hash.in_(email_fingerprints(search)),
                )
            )

        total = await self.db.scalar(select(func.count(StoreOrder.id)).where(*filters))
        page = max(page, 1)
        page_size = max(min(page_size, 200), 1)
        result = await self.db.execute(
            select(StoreOrder)
            .options(
                selectinload(StoreOrder.items),
                selectinload(StoreOrder.events).selectinload(StoreOrderEvent.author),
                selectinload(StoreOrder.window),
            )
            .where(*filters)
            .order_by(StoreOrder.submitted_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
        return list(result.scalars().all()), int(total or 0)

    async def update_order_status(
        self,
        order_id: str,
        organization_id: str,
        status: StoreOrderStatus,
        actor_id: Optional[str],
        message: Optional[str] = None,
        notify_member: bool = True,
    ) -> StoreOrder:
        status = StoreOrderStatus(status)
        # A cancellation through this route used to set the status alone,
        # skipping the cancel date, the reason and the cancellation notice
        # (W67b-4). The route still accepts it, so the bulk endpoint and
        # existing callers keep working, but the cancel itself is cancel_order's.
        if status == StoreOrderStatus.CANCELLED:
            return await self.cancel_order(
                order_id,
                organization_id,
                actor_id,
                reason=message,
                notify_member=notify_member,
            )

        # Locked whatever the target. A move to PAID settles amount_paid below
        # (SF8-04-2), and any other move decided from an unlocked read could
        # land on top of a cancellation that committed meanwhile, bringing a
        # cancelled order back to life.
        order = await self.get_order(order_id, organization_id, for_update=True)
        if not order:
            raise ValueError("Order not found")
        if order.status == StoreOrderStatus.CANCELLED:
            raise ValueError("A cancelled order cannot be advanced")

        current = StoreOrderStatus(order.status)
        if status == current:
            # Nothing changes, so nothing is recorded and nobody is emailed a
            # second time. The commit only releases the row lock.
            await self.db.commit()
            return order

        refused = _status_transition_error(order, current, status)
        if refused:
            raise ValueError(refused)

        if status in _PAYMENT_GATED_STATUSES and not _is_settled(order):
            settings = await self.get_settings(organization_id)
            blocked = _payment_gate_error(order, status, settings.payment_policy)
            if blocked:
                raise ValueError(blocked)

        settles_payment = (
            status == StoreOrderStatus.PAID
            and order.payment_status
            not in (
                StorePaymentStatus.PAID,
                StorePaymentStatus.WAIVED,
            )
        )
        if settles_payment:
            # SoD (same control as mark_order_paid/record_payment/
            # waive_order_payment, SF-6): this branch settles the ledger the
            # same way those three do, and is reachable independently of them
            # through a plain status update -- POST /orders/{order_id}/status
            # and its bulk sibling both call this method directly -- so it
            # needs the same guard, checked before any mutation.
            assert_different_person(
                actor_id,
                order.user_id,
                action="mark paid via a status update on",
                record="order",
            )

        previous = order.status
        order.status = status
        if current == StoreOrderStatus.FULFILLED:
            # A correction out of Fulfilled: the order was not in fact handed
            # over, so nothing may go on saying it was.
            order.fulfilled_at = None
            order.fulfilled_by = None
            for item in order.items:
                item.fulfilled_quantity = 0
        if status == StoreOrderStatus.FULFILLED:
            order.fulfilled_at = _utcnow()
            order.fulfilled_by = actor_id
            for item in order.items:
                item.fulfilled_quantity = item.quantity
        elif settles_payment:
            # Marking an order "paid" from the fulfillment side means the money
            # landed; keep the payment ledger consistent with it.
            settled = _money(
                Decimal(order.total or 0) - Decimal(order.amount_paid or 0)
            )
            order.payment_status = StorePaymentStatus.PAID
            order.amount_paid = _money(order.total)
            order.paid_at = _utcnow()
            order.payment_verified_by = actor_id
            self.db.add(
                StoreOrderEvent(
                    id=generate_uuid(),
                    organization_id=str(organization_id),
                    order_id=order.id,
                    event_type=StoreOrderEventType.PAYMENT_RECORDED,
                    message=(
                        "Payment of "
                        f"{format_money(settled, await self._currency(organization_id))}"
                        " recorded"
                    ),
                    is_member_visible=True,
                    created_by=actor_id,
                )
            )

        label = _status_label(status, order)
        self.db.add(
            StoreOrderEvent(
                id=generate_uuid(),
                organization_id=str(organization_id),
                order_id=order.id,
                event_type=StoreOrderEventType.STATUS_CHANGED,
                from_status=previous.value if previous else None,
                to_status=status.value,
                message=message or f"Status changed to {label}",
                is_member_visible=True,
                notified=False,
                created_by=actor_id,
            )
        )
        await self.db.commit()

        refreshed = await self.get_order(order_id, organization_id, reload=True)
        if refreshed and notify_member:
            settings = await self.get_settings(organization_id)
            if settings.send_status_updates:
                await self.notifications.send_order_update(
                    refreshed,
                    message or f"Your order is now: {label}.",
                    settings,
                    status_label=label,
                )
        return refreshed or order

    async def record_payment(
        self,
        order_id: str,
        organization_id: str,
        amount: Optional[Decimal],
        actor_id: Optional[str],
        payment_method: Optional[StorePaymentMethod] = None,
        reference: Optional[str] = None,
        mark_paid: bool = True,
        notify_member: bool = True,
        allow_overpayment: bool = False,
    ) -> StoreOrder:
        """Record money the department has actually confirmed receiving.

        ``amount=None`` settles whatever balance remains, read under the lock.

        An explicit amount above the balance is refused unless
        ``allow_overpayment`` (owner decision, W67b-7, 2026-11-15): a figure
        staff type is checked, but a PayPal capture being applied records what
        actually arrived, and the excess shows as owed back to the member.

        A read-modify-write on ``amount_paid``, so the order row is locked
        first (SF-9, pitfall 27): the PayPal webhook's auto-apply landing while
        a treasurer works the same order would otherwise both read one
        balance, and the second write would drop the first payment. Every path
        that does not raise ends its transaction, so the lock is never held
        past this call; a caller that catches the ValueError and carries on
        must roll back to release it.
        """
        order = await self.get_order(order_id, organization_id, for_update=True)
        if not order:
            raise ValueError("Order not found")
        if order.status == StoreOrderStatus.CANCELLED:
            raise ValueError("A cancelled order cannot take a payment")
        if order.payment_status == StorePaymentStatus.WAIVED:
            raise ValueError("A waived order cannot take a payment")
        # SoD (same control as mark_order_paid/waive_order_payment/refund_order):
        # this is the shared engine those three delegate to, and it is also
        # reachable directly via POST /orders/{order_id}/payments, so the
        # check belongs here rather than only on the mark-paid wrapper --
        # calling this method directly must not be a way around it. No-ops
        # for the reconciliation path, which passes actor_id=None.
        assert_different_person(
            actor_id, order.user_id, action="record a payment on", record="order"
        )

        if amount is None:
            if _is_settled(order):
                # Settled by someone else between the caller's check and the
                # lock. Nothing to write; end the transaction to drop the lock.
                await self.db.commit()
                return order
            amount = Decimal(order.total or 0) - Decimal(order.amount_paid or 0)
        applied = _money(amount)
        currency = await self._currency(organization_id)
        if applied <= 0:
            raise ValueError("Payment amount must be greater than zero")
        if not allow_overpayment:
            owed = _money(Decimal(order.total or 0) - Decimal(order.amount_paid or 0))
            if owed <= 0:
                raise ValueError("This order is already paid in full")
            if applied > owed:
                raise ValueError(
                    f"That is more than the {format_money(owed, currency)} still "
                    f"owed on this order. Record {format_money(owed, currency)}, and return the rest to the member."
                )

        order.amount_paid = _money(Decimal(order.amount_paid or 0) + applied)
        if payment_method is not None:
            order.payment_method = payment_method
        if reference:
            order.payment_reference = reference

        balance = _money(Decimal(order.total or 0) - Decimal(order.amount_paid or 0))
        if balance <= 0:
            order.payment_status = StorePaymentStatus.PAID
            order.paid_at = _utcnow()
            order.payment_verified_by = actor_id
            if mark_paid and order.status in (
                StoreOrderStatus.SUBMITTED,
                StoreOrderStatus.AWAITING_PAYMENT,
            ):
                order.status = StoreOrderStatus.PAID
        else:
            order.payment_status = StorePaymentStatus.PARTIAL

        self.db.add(
            StoreOrderEvent(
                id=generate_uuid(),
                organization_id=str(organization_id),
                order_id=order.id,
                event_type=StoreOrderEventType.PAYMENT_RECORDED,
                message=f"Payment of {format_money(applied, currency)} recorded",
                is_member_visible=True,
                created_by=actor_id,
            )
        )
        await self.db.commit()

        refreshed = await self.get_order(order_id, organization_id, reload=True)
        if refreshed and notify_member:
            settings = await self.get_settings(organization_id)
            if settings.send_payment_receipts:
                await self.notifications.send_payment_received(
                    refreshed, settings, amount=applied
                )
        return refreshed or order

    async def mark_order_paid(
        self,
        order_id: str,
        organization_id: str,
        actor_id: Optional[str],
        payment_method: Optional[StorePaymentMethod] = None,
        reference: Optional[str] = None,
        notify_member: bool = True,
    ) -> StoreOrder:
        """Settle an order's whole remaining balance in one step.

        The common case by far: money arrived out-of-band (a Venmo transfer, a
        cash handoff at drill) for exactly the amount owed, and whoever is
        working the orders just needs to say so. Typing the amount in adds a
        chance to fat-finger it, so this reads the balance off the order.
        """
        order = await self.get_order(order_id, organization_id)
        if not order:
            raise ValueError("Order not found")
        if order.status == StoreOrderStatus.CANCELLED:
            raise ValueError("A cancelled order cannot take a payment")
        # SoD: a manager must not settle their own order (the storefront
        # equivalent of the finance/admin-hours approve-your-own control). The
        # reconciliation path passes actor_id=None and is exempt.
        assert_different_person(
            actor_id, order.user_id, action="mark paid", record="order"
        )

        if _is_settled(order):
            # Already settled (or waived) — not an error, just nothing to do,
            # so a bulk run over a mixed selection doesn't fail on it.
            return order

        # The balance is read again under the order lock, not here: two
        # settlements computing it from one unlocked read would each pay it.
        return await self.record_payment(
            order_id,
            organization_id,
            None,
            actor_id,
            payment_method=payment_method or order.payment_method,
            reference=reference,
            mark_paid=True,
            notify_member=notify_member,
        )

    async def waive_order_payment(
        self,
        order_id: str,
        organization_id: str,
        actor_id: Optional[str],
        reason: Optional[str] = None,
        notify_member: bool = True,
    ) -> StoreOrder:
        """Comp an order — the department is not collecting on it.

        Distinct from recording a payment: no money moved, so ``amount_paid``
        stays where it is and the sales rollup still reports the order's value
        as uncollected rather than inventing revenue.
        """
        # Locked so the settled check below sees a payment that committed
        # after the caller loaded the order, not the state it was shown.
        order = await self.get_order(order_id, organization_id, for_update=True)
        if not order:
            raise ValueError("Order not found")
        if order.status == StoreOrderStatus.CANCELLED:
            raise ValueError("A cancelled order cannot be waived")
        # SoD: a manager must not waive the balance on their own order.
        assert_different_person(actor_id, order.user_id, action="waive", record="order")
        # SF8-04-3: waiving a paid order would leave the money it collected
        # beside a WAIVED status, and the sales rollup reads the status, so the
        # collected amount would be reported as uncollected. A paid order is
        # refunded instead. Refused rather than skipped, so a stale tab learns
        # why nothing changed.
        if order.payment_status == StorePaymentStatus.WAIVED:
            raise ValueError("This order's payment is already waived")
        if _is_settled(order):
            raise ValueError(
                "This order is already paid. Refund it instead of waiving it."
            )

        order.payment_status = StorePaymentStatus.WAIVED
        order.paid_at = _utcnow()
        order.payment_verified_by = actor_id
        if order.status in (
            StoreOrderStatus.SUBMITTED,
            StoreOrderStatus.AWAITING_PAYMENT,
        ):
            order.status = StoreOrderStatus.PAID

        self.db.add(
            StoreOrderEvent(
                id=generate_uuid(),
                organization_id=str(organization_id),
                order_id=order.id,
                event_type=StoreOrderEventType.PAYMENT_RECORDED,
                message=_with_reason("Payment waived by the department.", reason),
                is_member_visible=True,
                created_by=actor_id,
            )
        )
        await self.db.commit()

        refreshed = await self.get_order(order_id, organization_id, reload=True)
        if refreshed and notify_member:
            settings = await self.get_settings(organization_id)
            if settings.send_payment_receipts:
                await self.notifications.send_order_update(
                    refreshed,
                    _with_reason("No payment is due on this order.", reason),
                    settings,
                )
        return refreshed or order

    async def bulk_mark_paid(
        self,
        organization_id: str,
        order_ids: Sequence[str],
        actor_id: Optional[str],
        payment_method: Optional[StorePaymentMethod] = None,
        reference: Optional[str] = None,
        notify_members: bool = True,
    ) -> Dict[str, Any]:
        """Settle many orders at once — reconciling a payout statement.

        Orders that already carry no balance are counted as skipped rather
        than failing the run, so a treasurer can select a whole window
        without first weeding out the ones already handled.
        """
        updated = 0
        skipped = 0
        errors: List[Dict[str, str]] = []
        for order_id in order_ids:
            try:
                before = await self.get_order(order_id, organization_id)
                if before is None:
                    raise ValueError("Order not found")
                if _is_settled(before):
                    skipped += 1
                    continue
                await self.mark_order_paid(
                    order_id,
                    organization_id,
                    actor_id,
                    payment_method=payment_method,
                    reference=reference,
                    notify_member=notify_members,
                )
                updated += 1
            except ValueError as exc:
                # record_payment may have locked the order before refusing it;
                # nothing was written, so rolling back only releases that lock
                # rather than carrying it into the next order (SF-9).
                await self.db.rollback()
                skipped += 1
                errors.append({"order_id": str(order_id), "error": str(exc)})
        return {"updated": updated, "skipped": skipped, "errors": errors}

    async def report_payment(
        self,
        order_id: str,
        organization_id: str,
        user_id: str,
        payment_method: StorePaymentMethod,
        reference: Optional[str] = None,
        note: Optional[str] = None,
    ) -> StoreOrder:
        """A member declaring they sent payment; an admin still has to verify.

        This deliberately does NOT move ``amount_paid`` — nothing self-reported
        is allowed to settle the ledger.

        The order row is locked, so a report and a window cancellation cannot
        pass each other: whichever waits re-reads what the other committed.
        """
        order = await self.get_order(
            order_id, organization_id, user_id=user_id, for_update=True
        )
        if not order:
            raise ValueError("Order not found")
        if order.status == StoreOrderStatus.CANCELLED:
            raise ValueError("This order was cancelled")
        if order.payment_status in (StorePaymentStatus.PAID, StorePaymentStatus.WAIVED):
            return order

        settings = await self.get_settings(organization_id)
        accepted = settings.accepted_payment_methods or []
        # build_payment_instructions deliberately keeps showing an order's
        # ORIGINAL method even after the store stops accepting it (the member
        # still owes the balance and needs somewhere to send it). Rejecting
        # that same method here would leave the member unable to report the
        # payment the instructions told them to make — so the order's own
        # stored method is grandfathered in; every other non-accepted method
        # is still rejected.
        is_grandfathered = (
            order.payment_method is not None and payment_method == order.payment_method
        )
        if accepted and payment_method.value not in accepted and not is_grandfathered:
            raise ValueError("That payment method is not accepted by this store")

        order.payment_method = payment_method
        order.payment_reference = reference
        order.payment_reported_at = _utcnow()
        order.payment_status = StorePaymentStatus.PENDING_VERIFICATION

        self.db.add(
            StoreOrderEvent(
                id=generate_uuid(),
                organization_id=str(organization_id),
                order_id=order.id,
                event_type=StoreOrderEventType.PAYMENT_REPORTED,
                message=(
                    note
                    or "Member reported payment via "
                    f"{payment_method_label(payment_method)}"
                ),
                is_member_visible=True,
                created_by=str(user_id),
            )
        )
        await self.db.commit()

        refreshed = await self.get_order(order_id, organization_id, reload=True)
        if refreshed and settings.notify_admins_on_order:
            await self.notifications.send_admin_new_order(
                refreshed, settings, payment_reported=True
            )
        return refreshed or order

    async def reject_payment_report(
        self,
        order_id: str,
        organization_id: str,
        actor_id: Optional[str],
        reason: Optional[str] = None,
        notify_member: bool = True,
    ) -> StoreOrder:
        """Turn down a member's "I've sent payment" that never arrived (W67b-14).

        Only a report could be verified before, so an order whose money never
        came stayed pending for good: reminders skip pending orders, and the
        member could not change the payment method while a report waited.
        This returns the order to what the ledger says is owed. ``amount_paid``
        is untouched, because a report never moved it.
        """
        # Locked like the settlement paths: verifying the same report at the
        # same moment would otherwise be overwritten with "unpaid".
        order = await self.get_order(order_id, organization_id, for_update=True)
        if not order:
            raise ValueError("Order not found")
        if order.payment_status != StorePaymentStatus.PENDING_VERIFICATION:
            await self.db.rollback()
            raise ValueError("This order has no payment report waiting to be verified")

        order.payment_status = (
            StorePaymentStatus.PARTIAL
            if _money(order.amount_paid) > 0
            else StorePaymentStatus.UNPAID
        )
        # Both described the payment the member reported; left in place they
        # would read as a reference for money the department never received.
        order.payment_reported_at = None
        order.payment_reference = None

        message = (
            "The payment you reported could not be verified, so the balance is "
            "still owed."
        )
        detail = (reason or "").strip()
        if detail:
            message = f"{message} {detail}"
        self.db.add(
            StoreOrderEvent(
                id=generate_uuid(),
                organization_id=str(organization_id),
                order_id=order.id,
                event_type=StoreOrderEventType.MESSAGE,
                message=message,
                is_member_visible=True,
                created_by=actor_id,
            )
        )
        await self.db.commit()

        refreshed = await self.get_order(order_id, organization_id, reload=True)
        if refreshed and notify_member:
            # Not behind a notification switch, like a typed message: an
            # officer decided this about one member's money, and the member
            # otherwise believes they have paid.
            settings = await self.get_settings(organization_id)
            await self.notifications.send_order_update(
                refreshed, message, settings, status_label="Payment not verified"
            )
        return refreshed or order

    async def update_member_payment_method(
        self,
        order_id: str,
        organization_id: str,
        user_id: str,
        payment_method: StorePaymentMethod,
    ) -> StoreOrder:
        """Let a member change the planned method before payment is verified."""
        order = await self.get_order(order_id, organization_id, user_id=user_id)
        if not order:
            raise ValueError("Order not found")
        if order.status == StoreOrderStatus.CANCELLED:
            raise ValueError("This order was cancelled")
        if order.payment_status in (StorePaymentStatus.PAID, StorePaymentStatus.WAIVED):
            raise ValueError(
                "The payment method cannot be changed after the order is settled"
            )
        # A pending report ties payment_reference / payment_reported_at to the
        # method it was reported against; swapping the method now would leave
        # those describing a payment that no longer matches the order.
        if order.payment_status == StorePaymentStatus.PENDING_VERIFICATION:
            raise ValueError(
                "A reported payment is awaiting verification. Wait for it to "
                "be verified, or ask the store staff to mark it not received, "
                "before changing the payment method"
            )

        settings = await self.get_settings(organization_id)
        accepted = settings.accepted_payment_methods or []
        method = _as_enum(StorePaymentMethod, payment_method, None, "payment method")
        if accepted and method.value not in accepted:
            raise ValueError("That payment method is not accepted by this store")

        order.payment_method = method
        await self.db.commit()
        refreshed = await self.get_order(
            order_id, organization_id, user_id=user_id, reload=True
        )
        return refreshed or order

    async def refund_order(
        self,
        order_id: str,
        organization_id: str,
        actor_id: Optional[str],
        amount: Optional[Decimal] = None,
        reason: Optional[str] = None,
        notify_member: bool = True,
    ) -> StoreOrder:
        """Refund some or all of an order's recorded payment.

        A read-modify-write on ``amount_paid``, so the order is locked first
        (SF-9, pitfall 27) — without it, a settlement committing between this
        read and this write is overwritten the instant this write's blocked
        UPDATE finally lands, computed from a balance that predates it.
        """
        order = await self.get_order(order_id, organization_id, for_update=True)
        if not order:
            raise ValueError("Order not found")
        # SoD: a manager must not refund their own order.
        assert_different_person(
            actor_id, order.user_id, action="refund", record="order"
        )
        paid = _money(order.amount_paid)
        if paid <= 0:
            raise ValueError("There is nothing to refund on this order")

        refunded = _money(amount) if amount is not None else paid
        if refunded > paid:
            raise ValueError("Refund cannot exceed the amount paid")

        refunded_text = format_money(refunded, await self._currency(organization_id))

        order.amount_paid = _money(paid - refunded)
        # What is left decides the status. Refunding only an overpayment's
        # excess leaves the order paid in full, and it used to read part-paid
        # (W67b-7). A waived order stays waived while anything is left.
        if order.amount_paid <= 0:
            order.payment_status = StorePaymentStatus.REFUNDED
        elif order.payment_status == StorePaymentStatus.WAIVED:
            pass
        elif order.amount_paid >= _money(order.total):
            order.payment_status = StorePaymentStatus.PAID
        else:
            order.payment_status = StorePaymentStatus.PARTIAL

        self.db.add(
            StoreOrderEvent(
                id=generate_uuid(),
                organization_id=str(organization_id),
                order_id=order.id,
                event_type=StoreOrderEventType.REFUNDED,
                message=_with_reason(f"Refund of {refunded_text} recorded.", reason),
                is_member_visible=True,
                created_by=actor_id,
            )
        )
        await self.db.commit()

        refreshed = await self.get_order(order_id, organization_id, reload=True)
        if refreshed and notify_member:
            settings = await self.get_settings(organization_id)
            if settings.send_payment_receipts:
                await self.notifications.send_order_update(
                    refreshed,
                    _with_reason(
                        f"A refund of {refunded_text} has been recorded.", reason
                    ),
                    settings,
                )
        return refreshed or order

    async def cancel_order(
        self,
        order_id: str,
        organization_id: str,
        actor_id: Optional[str],
        reason: Optional[str] = None,
        notify_member: bool = True,
        user_id: Optional[str] = None,
    ) -> StoreOrder:
        """Cancel an order. ``user_id`` restricts this to the member's own order.

        A member may not cancel once money is recorded or reported (owner
        decision, W67b-2): cancelling leaves ``amount_paid`` alone, so the
        money would leave every collected and outstanding total with nobody
        told. Staff still can, and are the ones who refund it.
        """
        # Locked in checkout's order, settings before the order and the order
        # before its products: a payment or a second cancel arriving at the
        # same moment is seen here or waits, so stock goes back once.
        await self.db.execute(
            select(StoreSettings.id)
            .where(StoreSettings.organization_id == str(organization_id))
            .with_for_update()
        )
        order = await self.get_order(
            order_id, organization_id, user_id=user_id, for_update=True
        )
        if not order:
            raise ValueError("Order not found")
        if order.status == StoreOrderStatus.CANCELLED:
            # Nothing changes; the commit only releases the locks.
            await self.db.commit()
            return order
        if user_id and order.status not in _MEMBER_CANCELLABLE_STATUSES:
            raise ValueError(
                "This order is already being fulfilled — contact the "
                "quartermaster to cancel it"
            )
        if user_id and await self._money_is_in(order):
            raise ValueError(
                "A payment has been recorded or reported on this order, so it "
                "cannot be cancelled here. Contact the quartermaster, who can "
                "cancel it and arrange a refund."
            )

        # Units already handed over are with the member. If they come back, the
        # quartermaster adds them to the count.
        handed_over = order.status == StoreOrderStatus.FULFILLED
        self._mark_order_cancelled(order, organization_id, actor_id, reason)
        if not handed_over:
            await self._restock_orders(organization_id, [order.id])
        await self.db.commit()

        refreshed = await self.get_order(order_id, organization_id, reload=True)
        if refreshed and notify_member:
            await self._send_cancellation_notices([order_id], organization_id, reason)
        if refreshed and user_id:
            await self.notifications.send_admin_order_cancelled(
                refreshed, await self.get_settings(organization_id)
            )
        return refreshed or order

    async def _money_is_in(self, order: StoreOrder) -> bool:
        """Whether money for this order is recorded, or said to be on its way.

        Said by the member (a payment report waiting to be checked) or by the
        provider (a capture matched to the order that nobody has settled).

        The caller holds the order's lock. The provider's rows are read with a
        lock too, so a capture matched while this waited for the order is seen.
        Settling one locks the payment first and then the order, the other way
        round, so this never waits for a payment row: one that is locked is
        being settled now, which is an answer already.
        """
        if (
            _money(order.amount_paid) > 0
            or order.payment_status == StorePaymentStatus.PENDING_VERIFICATION
        ):
            return True
        try:
            waiting = await read_referencing_rows_nowait(
                self.db,
                select(StorePaymentEvent.status).where(
                    StorePaymentEvent.organization_id == order.organization_id,
                    StorePaymentEvent.matched_order_id == order.id,
                ),
                "A payment on this order is being recorded right now.",
                exclusive=False,
            )
        except ReferenceRowBusy:
            return True
        return any(status in _UNRESOLVED_PAYMENT_STATUSES for (status,) in waiting)

    def _mark_order_cancelled(
        self,
        order: StoreOrder,
        organization_id: str,
        actor_id: Optional[str],
        reason: Optional[str],
    ) -> None:
        """Set an order cancelled and add its timeline entry; the caller commits."""
        order.status = StoreOrderStatus.CANCELLED
        order.cancelled_at = _utcnow()
        order.cancellation_reason = reason
        # The same checkout sent after a cancel is a new order, so it must not
        # be answered with this one.
        order.client_request_id = None
        self.db.add(
            StoreOrderEvent(
                id=generate_uuid(),
                organization_id=str(organization_id),
                order_id=order.id,
                event_type=StoreOrderEventType.CANCELLED,
                to_status=StoreOrderStatus.CANCELLED.value,
                message=reason or "Order cancelled",
                is_member_visible=True,
                created_by=actor_id,
            )
        )

    async def _send_cancellation_notices(
        self, order_ids: Sequence[str], organization_id: str, reason: Optional[str]
    ) -> None:
        """Tell each member their order was cancelled, after the commit."""
        if not order_ids:
            return
        settings = await self.get_settings(organization_id)
        # A cancellation is a status change, and rides the same switch.
        if not settings.send_status_updates:
            return
        for order_id in order_ids:
            order = await self.get_order(order_id, organization_id, reload=True)
            if order:
                await self.notifications.send_order_cancelled(order, reason, settings)

    async def add_order_message(
        self,
        order_id: str,
        organization_id: str,
        actor_id: Optional[str],
        message: str,
        is_member_visible: bool = True,
        notify_member: bool = True,
        notify_email: bool = True,
        notify_in_app: bool = True,
    ) -> StoreOrder:
        order = await self.get_order(order_id, organization_id)
        if not order:
            raise ValueError("Order not found")

        self.db.add(
            StoreOrderEvent(
                id=generate_uuid(),
                organization_id=str(organization_id),
                order_id=order.id,
                event_type=(
                    StoreOrderEventType.MESSAGE
                    if is_member_visible
                    else StoreOrderEventType.NOTE
                ),
                message=message,
                is_member_visible=is_member_visible,
                created_by=actor_id,
            )
        )
        await self.db.commit()

        refreshed = await self.get_order(order_id, organization_id, reload=True)
        if refreshed and is_member_visible and notify_member:
            # Deliberately not behind a notification switch: this is a message
            # a quartermaster typed to one member and asked to send. The
            # switches govern the notices the module raises on its own.
            settings = await self.get_settings(organization_id)
            if notify_in_app and refreshed.user_id:
                _, notification_error = (
                    await self.in_app_notifications.log_notification(
                        organization_id,
                        {
                            "recipient_id": refreshed.user_id,
                            "channel": NotificationChannel.IN_APP,
                            "subject": f"{settings.store_name}: order update",
                            "message": f"Order {refreshed.order_number}: {message}",
                            "category": "storefront",
                            "action_url": "/store/orders",
                            "notification_metadata": {
                                "order_id": refreshed.id,
                                "order_number": refreshed.order_number,
                            },
                        },
                    )
                )
                if notification_error:
                    logger.error(
                        "Could not create in-app notification for store order {}: {}",
                        refreshed.id,
                        notification_error,
                    )
            if notify_email:
                await self.notifications.send_order_update(refreshed, message, settings)
        return refreshed or order

    async def set_admin_notes(
        self, order_id: str, organization_id: str, notes: Optional[str]
    ) -> StoreOrder:
        order = await self.get_order(order_id, organization_id)
        if not order:
            raise ValueError("Order not found")
        order.admin_notes = notes
        await self.db.commit()
        refreshed = await self.get_order(order_id, organization_id, reload=True)
        return refreshed or order

    async def bulk_update_status(
        self,
        organization_id: str,
        order_ids: Sequence[str],
        status: StoreOrderStatus,
        actor_id: Optional[str],
        message: Optional[str] = None,
        notify_members: bool = True,
    ) -> Dict[str, Any]:
        updated = 0
        skipped = 0
        errors: List[Dict[str, str]] = []
        for order_id in order_ids:
            try:
                await self.update_order_status(
                    order_id,
                    organization_id,
                    status,
                    actor_id,
                    message=message,
                    notify_member=notify_members,
                )
                updated += 1
            except ValueError as exc:
                # The order is locked before it can be refused, and nothing
                # has been written, so ending the transaction only releases
                # that lock rather than carrying it into the next order (as
                # bulk_mark_paid). A rollback would also expire every loaded
                # object, and callers go on to use theirs, so every move but
                # PAID commits instead.
                if status == StoreOrderStatus.PAID:
                    await self.db.rollback()
                elif status != StoreOrderStatus.CANCELLED:
                    await self.db.commit()
                skipped += 1
                errors.append({"order_id": str(order_id), "error": str(exc)})
        return {"updated": updated, "skipped": skipped, "errors": errors}

    # ==================================================================
    # External payment reconciliation
    # ==================================================================

    async def _get_order_by_number(
        self, order_number: str, organization_id: str
    ) -> Optional[StoreOrder]:
        """Fetch one order by its number, org-scoped, ignoring case."""
        result = await self.db.execute(
            select(StoreOrder).where(
                StoreOrder.organization_id == str(organization_id),
                StoreOrder.order_number == order_number.upper(),
            )
        )
        found = result.scalar_one_or_none()
        if found is None:
            return None
        return await self.get_order(found.id, organization_id)

    async def find_order_by_reference(
        self, organization_id: str, *references: Optional[str]
    ) -> Optional[StoreOrder]:
        """Locate an order from whatever reference a payment carried.

        Matching is on the order number only, and only when it appears as a
        recognisable token. Fuzzy matching on payer name or amount was
        considered and rejected: applying money to the wrong member's order is
        worse than leaving it for a human, and two members can easily owe the
        same amount in the same window.
        """
        candidates: List[str] = []
        for reference in references:
            if not reference:
                continue
            candidates.extend(_ORDER_NUMBER_RE.findall(str(reference).upper()))
        if not candidates:
            return None

        result = await self.db.execute(
            select(StoreOrder)
            .options(selectinload(StoreOrder.items), selectinload(StoreOrder.window))
            .where(
                StoreOrder.organization_id == str(organization_id),
                StoreOrder.order_number.in_(candidates),
            )
            .limit(2)
        )
        orders = list(result.scalars().all())
        # More than one hit means the reference named several orders; that is
        # not something to guess at.
        return orders[0] if len(orders) == 1 else None

    async def record_external_payment(
        self,
        organization_id: str,
        provider: str,
        capture: Dict[str, Any],
        raw_payload: Optional[Dict[str, Any]] = None,
        auto_apply: bool = True,
    ) -> StorePaymentEvent:
        """Record a payment a provider reports receiving, and try to match it.

        Always writes a row, whatever the outcome. A payment that cannot be
        matched is the case that most needs to reach a person: the money has
        left the member's account, so silently discarding the notification
        would leave them chasing an order that still says unpaid.
        """
        external_id = str(capture.get("capture_id") or capture.get("event_id") or "")
        if not external_id:
            raise ValueError("Payment notification carried no identifier")

        existing = await self.db.execute(
            select(StorePaymentEvent).where(
                StorePaymentEvent.organization_id == str(organization_id),
                StorePaymentEvent.provider == provider,
                StorePaymentEvent.external_id == external_id,
            )
        )
        already: Optional[StorePaymentEvent] = existing.scalar_one_or_none()
        if already is not None:
            # Providers retry until they get a 2xx, so redelivery is normal
            # traffic rather than an error. An applied row is only
            # acknowledged. One that was recorded and never applied — the
            # first delivery failed between the two commits — is applied now.
            if auto_apply and already.status == StorePaymentEventStatus.MATCHED:
                return await self._apply_redelivered_event(already.id, organization_id)
            return already

        amount = _money(capture.get("amount"))
        reference = (
            capture.get("invoice_id") or capture.get("custom_id") or capture.get("note")
        )

        event = StorePaymentEvent(
            id=generate_uuid(),
            organization_id=str(organization_id),
            provider=provider,
            external_id=external_id,
            event_id=capture.get("event_id"),
            amount=amount,
            currency=(capture.get("currency") or "USD")[:3],
            payer_name=capture.get("payer_name"),
            payer_email=capture.get("payer_email"),
            reference=(str(reference)[:255] if reference else None),
            raw_payload=redact_payer(raw_payload),
            status=StorePaymentEventStatus.UNMATCHED,
        )

        order = await self.find_order_by_reference(
            organization_id,
            capture.get("invoice_id"),
            capture.get("custom_id"),
            capture.get("note"),
        )

        if order is not None:
            # Locked and read again before the match is written: a member
            # cancelling holds this lock while checking for payments, so either
            # the match is there to be seen or the order is already cancelled.
            order = await self.get_order(order.id, organization_id, for_update=True)

        if order is None:
            event.note = "No order number found in the payment reference."
        else:
            event.matched_order_id = order.id
            store_currency = (
                (await self.get_settings(organization_id)).currency or "USD"
            ).upper()
            balance = _money(
                Decimal(order.total or 0) - Decimal(order.amount_paid or 0)
            )
            if order.status == StoreOrderStatus.CANCELLED:
                event.status = StorePaymentEventStatus.AMBIGUOUS
                event.note = f"Order {order.order_number} is cancelled."
            elif order.payment_status == StorePaymentStatus.WAIVED:
                event.status = StorePaymentEventStatus.AMBIGUOUS
                event.note = f"Payment on order {order.order_number} was waived."
            elif (event.currency or "USD").upper() != store_currency:
                # A capture whose currency differs from the store currency must
                # never auto-settle: the numeric amount can equal the balance
                # while being worth materially more or less (StoreOrder has no
                # currency column to catch it downstream). Route to a human.
                event.status = StorePaymentEventStatus.AMBIGUOUS
                event.note = (
                    f"Payment currency {event.currency} does not match the store "
                    f"currency {store_currency} on order {order.order_number}."
                )
            elif balance <= 0:
                event.status = StorePaymentEventStatus.AMBIGUOUS
                event.note = f"Order {order.order_number} already has no balance due."
            elif amount != balance:
                # A short or over payment is a conversation with the member,
                # not something to resolve by guessing which way to round.
                event.status = StorePaymentEventStatus.AMBIGUOUS
                event.note = (
                    f"Amount {amount} does not match the {balance} balance on "
                    f"order {order.order_number}."
                )
            elif not auto_apply:
                event.status = StorePaymentEventStatus.MATCHED
                event.note = "Automatic application is turned off for this integration."
            else:
                event.status = StorePaymentEventStatus.MATCHED

        self.db.add(event)
        try:
            await self.db.commit()
        except IntegrityError:
            # The webhook and the reconciliation backfill can record the same
            # capture at the same moment; the (org, provider, external_id)
            # unique key lets exactly one of them in. The other is the
            # redelivery case above, arriving late — answer with the row that
            # won rather than an error, and never apply it a second time.
            await self.db.rollback()
            existing = await self.db.execute(
                select(StorePaymentEvent).where(
                    StorePaymentEvent.organization_id == str(organization_id),
                    StorePaymentEvent.provider == provider,
                    StorePaymentEvent.external_id == external_id,
                )
            )
            winner: Optional[StorePaymentEvent] = existing.scalar_one_or_none()
            if winner is None:
                raise
            return winner
        await self.db.refresh(event)

        if event.status == StorePaymentEventStatus.MATCHED and auto_apply and order:
            return await self.apply_payment_event(
                event.id, organization_id, actor_id=None
            )
        return event

    async def _apply_redelivered_event(
        self, event_id: str, organization_id: str
    ) -> StorePaymentEvent:
        """Settle a matched payment whose first delivery stopped short.

        Time has passed since it was matched, so the order is asked again:
        staff may have settled it by hand meanwhile, and applying the capture
        on top would record the same money twice. A payment that no longer
        fits is left for a person, with the reason. Both rows are locked in
        ``apply_payment_event``'s order and stay locked until it commits.
        """
        event = await self.get_payment_event(event_id, organization_id, for_update=True)
        if event is None:
            raise ValueError("Payment not found")
        if event.status != StorePaymentEventStatus.MATCHED:
            await self.db.commit()
            return event
        order = (
            await self.get_order(
                event.matched_order_id, organization_id, for_update=True
            )
            if event.matched_order_id
            else None
        )
        if (
            order is not None
            and order.status != StoreOrderStatus.CANCELLED
            and order.payment_status != StorePaymentStatus.WAIVED
            and _money(Decimal(order.total or 0) - Decimal(order.amount_paid or 0))
            == _money(event.amount)
        ):
            return await self.apply_payment_event(
                event_id, organization_id, actor_id=None
            )
        event.status = StorePaymentEventStatus.AMBIGUOUS
        event.note = (
            "The order changed after this payment was matched to it. Check what "
            "is owed before applying it."
        )
        await self.db.commit()
        refreshed = await self.get_payment_event(event_id, organization_id)
        return refreshed or event

    async def apply_payment_event(
        self,
        event_id: str,
        organization_id: str,
        actor_id: Optional[str],
        order_id: Optional[str] = None,
    ) -> StorePaymentEvent:
        """Settle the matched order from a recorded payment.

        ``order_id`` lets an administrator attach an unmatched payment to the
        order it belongs to — the manual half of reconciliation.

        The event row is locked and marked applied in the same commit that
        records the payment, so two applications of one event (a double
        click, or an administrator racing the webhook's auto-apply) cannot
        both read it unapplied and pay the order twice (SF-9). Lock order is
        event, then order; nothing locks them the other way round.
        """
        event = await self.get_payment_event(event_id, organization_id, for_update=True)
        if event is None:
            raise ValueError("Payment not found")
        if event.status == StorePaymentEventStatus.APPLIED:
            return event

        typed = (order_id or "").strip()
        target_id = typed or event.matched_order_id
        if not target_id:
            raise ValueError("Choose an order to apply this payment to")

        order = await self.get_order(target_id, organization_id)
        if order is None and typed:
            # An administrator types the order number, the only name an order
            # has on any screen; the internal id is accepted for API callers.
            order = await self._get_order_by_number(typed, organization_id)
        if order is None:
            raise ValueError("Order not found")

        # Automatic matching leaves such a payment for a person; applying the
        # bare number here would credit 45 EUR as 45 of the store's currency.
        paid_in = (event.currency or "USD").upper()
        store_currency = await self._currency(organization_id)
        if paid_in != store_currency.upper():
            raise ValueError(
                f"This payment is in {paid_in} and the store charges in "
                f"{store_currency}. Record what it was worth on the order itself, "
                "then dismiss this payment."
            )

        # Pending until record_payment commits, which writes these with the
        # payment or, if it refuses, leaves them for the caller's rollback.
        event.matched_order_id = order.id
        event.status = StorePaymentEventStatus.APPLIED
        event.resolved_at = _utcnow()
        event.resolved_by = actor_id
        event.note = f"Applied to order {order.order_number}."

        await self.record_payment(
            order.id,
            organization_id,
            _money(event.amount),
            actor_id,
            payment_method=(
                StorePaymentMethod.PAYPAL
                if event.provider == "paypal"
                else order.payment_method
            ),
            reference=event.external_id,
            mark_paid=True,
            notify_member=True,
            # The capture is money that has already arrived, so it is recorded
            # as it was; an excess shows as owed back to the member (W67b-7).
            allow_overpayment=True,
        )
        # Re-read rather than refresh: the caller serializes the matched order
        # alongside the event, and refresh() would leave that relationship
        # expired for a lazy load asyncio cannot service.
        refreshed = await self.get_payment_event(event.id, organization_id)
        return refreshed or event

    async def ignore_payment_event(
        self,
        event_id: str,
        organization_id: str,
        actor_id: Optional[str],
        reason: Optional[str] = None,
    ) -> StorePaymentEvent:
        """Dismiss a payment that does not belong to any store order."""
        # Locked like apply_payment_event: an application committing after an
        # unlocked read would be overwritten as dismissed, and the same
        # capture could then be applied a second time.
        event = await self.get_payment_event(event_id, organization_id, for_update=True)
        if event is None:
            raise ValueError("Payment not found")
        if event.status == StorePaymentEventStatus.APPLIED:
            raise ValueError("An applied payment cannot be dismissed")

        event.status = StorePaymentEventStatus.IGNORED
        event.resolved_at = _utcnow()
        event.resolved_by = actor_id
        if reason:
            event.note = reason
        await self.db.commit()
        refreshed = await self.get_payment_event(event.id, organization_id)
        return refreshed or event

    async def get_payment_event(
        self, event_id: str, organization_id: str, for_update: bool = False
    ) -> Optional[StorePaymentEvent]:
        query = (
            select(StorePaymentEvent)
            .options(selectinload(StorePaymentEvent.matched_order))
            .where(
                StorePaymentEvent.id == str(event_id),
                StorePaymentEvent.organization_id == str(organization_id),
            )
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        result = await self.db.execute(query)
        store_payment_event: Optional[StorePaymentEvent] = result.scalar_one_or_none()
        return store_payment_event

    async def count_unresolved_payment_events(self, organization_id: str) -> int:
        """How many inbound payments still need somebody to look at them."""
        result = await self.db.execute(
            select(func.count(StorePaymentEvent.id)).where(
                StorePaymentEvent.organization_id == str(organization_id),
                StorePaymentEvent.status.in_(_UNRESOLVED_PAYMENT_STATUSES),
            )
        )
        return int(result.scalar() or 0)

    async def list_payment_events(
        self,
        organization_id: str,
        status: Optional[str] = None,
        unresolved_only: bool = False,
        limit: int = 100,
    ) -> List[StorePaymentEvent]:
        filters = [StorePaymentEvent.organization_id == str(organization_id)]
        if status:
            try:
                wanted = StorePaymentEventStatus(str(status).lower())
            except ValueError:
                raise ValueError(f"Unknown payment status: {status}")
            filters.append(StorePaymentEvent.status == wanted)
        elif unresolved_only:
            filters.append(StorePaymentEvent.status.in_(_UNRESOLVED_PAYMENT_STATUSES))
        result = await self.db.execute(
            select(StorePaymentEvent)
            .options(selectinload(StorePaymentEvent.matched_order))
            .where(*filters)
            .order_by(StorePaymentEvent.received_at.desc())
            .limit(max(min(limit, 500), 1))
        )
        return list(result.scalars().all())

    # ==================================================================
    # Reporting
    # ==================================================================

    async def _order_rollup(
        self,
        organization_id: str,
        window_ids: Optional[Sequence[str]] = None,
    ) -> Dict[Optional[str], Dict[str, Any]]:
        """Money and order counters per window, computed in SQL.

        Aggregating in the database rather than loading orders and summing in
        Python is not just faster: the previous page-and-sum approach silently
        stopped at the first page, so a window with more orders than the page
        size reported a short tally, a wrong outstanding balance, and sent the
        department to the vendor with the wrong quantities.

        ``window_ids`` of ``None`` rolls up every window (plus orphaned orders
        under the ``None`` key); an empty sequence returns ``{}``.
        """
        if window_ids is not None and len(window_ids) == 0:
            return {}

        paid = Decimal("0")
        filters = [
            StoreOrder.organization_id == str(organization_id),
            StoreOrder.status != StoreOrderStatus.CANCELLED,
        ]
        if window_ids is not None:
            filters.append(StoreOrder.window_id.in_([str(w) for w in window_ids]))

        balance = case(
            (StoreOrder.payment_status.in_(NOTHING_OWED_STATUSES), paid),
            else_=StoreOrder.total - StoreOrder.amount_paid,
        )
        result = await self.db.execute(
            select(
                StoreOrder.window_id,
                func.count(StoreOrder.id),
                func.count(func.distinct(StoreOrder.user_id)),
                func.coalesce(func.sum(StoreOrder.total), paid),
                func.coalesce(func.sum(StoreOrder.amount_paid), paid),
                func.coalesce(func.sum(case((balance > 0, balance), else_=paid)), paid),
                func.sum(
                    case(
                        (
                            StoreOrder.payment_status.in_(
                                [
                                    StorePaymentStatus.UNPAID,
                                    StorePaymentStatus.PARTIAL,
                                ]
                            ),
                            1,
                        ),
                        else_=0,
                    )
                ),
                func.sum(
                    case(
                        (
                            StoreOrder.payment_status
                            == StorePaymentStatus.PENDING_VERIFICATION,
                            1,
                        ),
                        else_=0,
                    )
                ),
                func.sum(
                    case(
                        (
                            StoreOrder.status == StoreOrderStatus.READY_FOR_PICKUP,
                            1,
                        ),
                        else_=0,
                    )
                ),
                func.sum(
                    case(
                        (
                            StoreOrder.status.notin_(
                                [
                                    StoreOrderStatus.FULFILLED,
                                    StoreOrderStatus.CANCELLED,
                                ]
                            ),
                            1,
                        ),
                        else_=0,
                    )
                ),
                # What the vendor sheet leaves out under pay-before-vendor-
                # order. Not the unpaid count: a reported payment nobody has
                # verified, or a refunded order, is held back as well.
                func.sum(case((_settled_clause(False), 1), else_=0)),
            )
            .where(*filters)
            .group_by(StoreOrder.window_id)
        )

        rollups: Dict[Optional[str], Dict[str, Any]] = {}
        for row in result.all():
            (
                window_id,
                order_count,
                member_count,
                gross,
                collected,
                outstanding,
                unpaid,
                pending,
                ready,
                open_count,
                unsettled,
            ) = row
            rollups[window_id] = {
                "order_count": int(order_count or 0),
                "member_count": int(member_count or 0),
                "gross_sales": _money(gross),
                "collected": _money(collected),
                "outstanding": _money(outstanding),
                "unpaid_order_count": int(unpaid or 0),
                "pending_verification_count": int(pending or 0),
                "ready_for_pickup_count": int(ready or 0),
                "open_order_count": int(open_count or 0),
                "unsettled_order_count": int(unsettled or 0),
            }
        return rollups

    @staticmethod
    def _empty_rollup() -> Dict[str, Any]:
        return {
            "order_count": 0,
            "member_count": 0,
            "gross_sales": Decimal("0.00"),
            "collected": Decimal("0.00"),
            "outstanding": Decimal("0.00"),
            "unpaid_order_count": 0,
            "pending_verification_count": 0,
            "ready_for_pickup_count": 0,
            "open_order_count": 0,
            "unsettled_order_count": 0,
        }

    async def _window_size_totals(
        self,
        window_id: str,
        organization_id: str,
        settled_only: Optional[bool] = None,
    ) -> List[Dict[str, Any]]:
        """How many of each size to buy — the purchase order itself.

        Deliberately ignores personalization, which is what separates this from
        ``_window_tallies``. On a personalized product every line carries a
        different name, so the per-name sheet degenerates into one row per
        order and answering "how many larges?" means adding them up by hand —
        the spreadsheet this module exists to replace. The two views answer
        different questions: this one is what the vendor gets ordered, the
        other is what they embroider on it.
        """
        result = await self.db.execute(
            select(
                StoreOrderItem.product_id,
                StoreOrderItem.product_name,
                StoreOrderItem.variant_label,
                StoreOrderItem.sku,
                func.sum(StoreOrderItem.quantity),
                func.coalesce(func.sum(StoreOrderItem.line_total), Decimal("0")),
            )
            .join(StoreOrder, StoreOrder.id == StoreOrderItem.order_id)
            .where(
                StoreOrder.window_id == str(window_id),
                StoreOrder.organization_id == str(organization_id),
                StoreOrder.status != StoreOrderStatus.CANCELLED,
                *(() if settled_only is None else (_settled_clause(settled_only),)),
            )
            .group_by(
                StoreOrderItem.product_id,
                StoreOrderItem.product_name,
                StoreOrderItem.variant_label,
                StoreOrderItem.sku,
            )
            .order_by(StoreOrderItem.product_name, StoreOrderItem.variant_label)
        )
        rows = [
            {
                "product_id": product_id,
                "product_name": product_name,
                "variant_label": variant_label,
                "sku": sku,
                "quantity": int(quantity or 0),
                "line_total": _money(line_total),
            }
            for (
                product_id,
                product_name,
                variant_label,
                sku,
                quantity,
                line_total,
            ) in result.all()
        ]
        # SQL can only order the labels alphabetically, which on sizes reads
        # L, M, S, XL. Re-order in Python so the sheet the quartermaster
        # counts against runs smallest-to-largest.
        return _sorted_by_product_and_size(rows)

    async def _window_tallies(
        self,
        window_id: str,
        organization_id: str,
        settled_only: Optional[bool] = None,
    ) -> List[Dict[str, Any]]:
        """The vendor purchase-order sheet for a window, grouped in SQL.

        Personalized lines are grouped separately from plain ones: the vendor
        needs one row per distinct name to embroider, not a merged count.
        """
        result = await self.db.execute(
            select(
                StoreOrderItem.product_id,
                StoreOrderItem.product_name,
                StoreOrderItem.variant_label,
                StoreOrderItem.sku,
                StoreOrderItem.personalization_text,
                StoreOrderItem.personalization_thread_color,
                StoreOrderItem.personalization_method,
                func.sum(StoreOrderItem.quantity),
                func.max(StoreOrderItem.unit_price),
                func.coalesce(func.sum(StoreOrderItem.line_total), Decimal("0")),
            )
            .join(StoreOrder, StoreOrder.id == StoreOrderItem.order_id)
            .where(
                StoreOrder.window_id == str(window_id),
                StoreOrder.organization_id == str(organization_id),
                StoreOrder.status != StoreOrderStatus.CANCELLED,
                *(() if settled_only is None else (_settled_clause(settled_only),)),
            )
            .group_by(
                StoreOrderItem.product_id,
                StoreOrderItem.product_name,
                StoreOrderItem.variant_label,
                StoreOrderItem.sku,
                StoreOrderItem.personalization_text,
                StoreOrderItem.personalization_thread_color,
                StoreOrderItem.personalization_method,
            )
            .order_by(
                StoreOrderItem.product_name,
                StoreOrderItem.variant_label,
                StoreOrderItem.personalization_text,
            )
        )
        rows = [
            {
                "product_id": product_id,
                "product_name": product_name,
                "variant_label": variant_label,
                "sku": sku,
                "personalization_text": personalization_text,
                "personalization_thread_color": (
                    normalize_thread_color(thread_color)
                    # An engraved line has no thread to name, and naming one
                    # sends the vendor an instruction they cannot follow.
                    if personalization_text and uses_thread_color(method)
                    else None
                ),
                "personalization_method": (
                    normalize_personalization_method(method)
                    if personalization_text
                    else None
                ),
                "quantity": int(quantity or 0),
                "unit_price": _money(unit_price),
                "line_total": _money(line_total),
            }
            for (
                product_id,
                product_name,
                variant_label,
                sku,
                personalization_text,
                thread_color,
                method,
                quantity,
                unit_price,
                line_total,
            ) in result.all()
        ]
        return _sorted_by_product_and_size(rows)

    async def get_window_summary(
        self, window_id: str, organization_id: str
    ) -> Dict[str, Any]:
        window = await self.get_window(window_id, organization_id)
        if not window:
            raise ValueError("Order window not found")

        rollups = await self._order_rollup(organization_id, [window_id])
        rollup = rollups.get(window.id, self._empty_rollup())
        settings = await self.get_settings(organization_id)
        holds_unpaid = settings.payment_policy == StorePaymentPolicy.BEFORE_VENDOR_ORDER
        settled_only = True if holds_unpaid else None

        return {
            "window_id": window.id,
            "window_name": window.name,
            "status": window.status,
            "order_count": rollup["order_count"],
            "member_count": rollup["member_count"],
            "gross_sales": rollup["gross_sales"],
            "collected": rollup["collected"],
            "outstanding": rollup["outstanding"],
            "unpaid_order_count": rollup["unpaid_order_count"],
            "pending_verification_count": rollup["pending_verification_count"],
            "payment_policy": settings.payment_policy,
            # Under BEFORE_VENDOR_ORDER the purchase order covers only settled
            # orders, and the rest are reported separately rather than dropped:
            # the quartermaster still has to see who is being left out, and
            # chase them, before the order goes in.
            "size_totals": await self._window_size_totals(
                window.id, organization_id, settled_only=settled_only
            ),
            "held_totals": (
                await self._window_size_totals(
                    window.id, organization_id, settled_only=False
                )
                if holds_unpaid
                else []
            ),
            "held_order_count": (
                rollup["unsettled_order_count"] if holds_unpaid else 0
            ),
            "tallies": await self._window_tallies(
                window.id, organization_id, settled_only=settled_only
            ),
        }

    async def get_window_rollups(
        self, organization_id: str, window_ids: Sequence[str]
    ) -> Dict[str, Dict[str, Any]]:
        """Counters for many windows (the admin windows list).

        ``has_orders`` counts cancelled orders too, which the rollup leaves
        out: it is what decides whether a window may still be deleted.
        """
        rollups = await self._order_rollup(organization_id, window_ids)
        with_orders: set[str] = set()
        if window_ids:
            result = await self.db.execute(
                select(StoreOrder.window_id)
                .where(
                    StoreOrder.organization_id == str(organization_id),
                    StoreOrder.window_id.in_([str(w) for w in window_ids]),
                )
                .distinct()
            )
            with_orders = {str(w) for w in result.scalars().all()}
        return {
            str(window_id): {
                **rollups.get(str(window_id), self._empty_rollup()),
                "has_orders": str(window_id) in with_orders,
            }
            for window_id in window_ids
        }

    async def get_dashboard(self, organization_id: str) -> Dict[str, Any]:
        now = _utcnow()
        settings = await self.get_settings(organization_id)
        open_windows = await self.get_open_windows(organization_id)
        active_window = open_windows[0] if open_windows else None

        org_totals = await self._order_rollup(organization_id)
        combined = self._empty_rollup()
        for rollup in org_totals.values():
            for key in (
                "order_count",
                "unpaid_order_count",
                "pending_verification_count",
                "ready_for_pickup_count",
                "open_order_count",
            ):
                combined[key] += rollup[key]
            combined["outstanding"] = _money(
                combined["outstanding"] + rollup["outstanding"]
            )

        active_window_rollup = self._empty_rollup()
        if active_window is not None:
            active_window_rollup = org_totals.get(
                active_window.id, self._empty_rollup()
            )
        collected = active_window_rollup["collected"]

        product_count = await self.db.scalar(
            select(func.count(StoreProduct.id)).where(
                StoreProduct.organization_id == str(organization_id),
                StoreProduct.status == StoreProductStatus.ACTIVE,
            )
        )

        # "New" is deliberately time-based rather than tied to SUBMITTED.
        # Paid and unpaid checkouts immediately enter different workflow
        # statuses, so counting SUBMITTED would report zero for most stores.
        new_order_count = await self.db.scalar(
            select(func.count(StoreOrder.id)).where(
                StoreOrder.organization_id == str(organization_id),
                StoreOrder.submitted_at >= now - timedelta(hours=24),
            )
        )

        status_rows = await self.db.execute(
            select(StoreOrder.status, func.count(StoreOrder.id))
            .where(StoreOrder.organization_id == str(organization_id))
            .group_by(StoreOrder.status)
        )
        status_counts = {status.value: 0 for status in StoreOrderStatus}
        for status, count in status_rows.all():
            status_counts[status.value if hasattr(status, "value") else str(status)] = (
                int(count or 0)
            )

        activity_rows = await self.db.execute(
            select(StoreOrderEvent, StoreOrder.order_number, StoreOrder.customer_name)
            .join(StoreOrder, StoreOrder.id == StoreOrderEvent.order_id)
            .options(selectinload(StoreOrderEvent.author))
            .where(
                StoreOrder.organization_id == str(organization_id),
                StoreOrderEvent.created_at >= now - timedelta(days=7),
            )
            .order_by(StoreOrderEvent.created_at.desc())
            .limit(_DASHBOARD_ACTIVITY_LIMIT)
        )
        recent_activity = [
            {
                "id": event.id,
                "order_id": event.order_id,
                "order_number": order_number,
                "customer_name": customer_name,
                "event_type": event.event_type,
                "from_status": event.from_status,
                "to_status": event.to_status,
                "message": event.message,
                "author_name": event.author.display_name if event.author else None,
                "created_at": event.created_at,
            }
            for event, order_number, customer_name in activity_rows.all()
        ]

        recent_orders, _ = await self.list_orders(organization_id, page=1, page_size=10)

        return {
            "is_enabled": settings.is_enabled,
            "active_window": active_window,
            "active_window_rollup": active_window_rollup,
            "new_order_count": int(new_order_count or 0),
            "open_order_count": combined["open_order_count"],
            "awaiting_payment_count": combined["unpaid_order_count"],
            "pending_verification_count": combined["pending_verification_count"],
            "ready_for_pickup_count": combined["ready_for_pickup_count"],
            "outstanding_balance": combined["outstanding"],
            "collected_this_window": collected,
            "active_product_count": int(product_count or 0),
            "status_counts": status_counts,
            "recent_activity": recent_activity,
            "recent_orders": recent_orders,
        }

    async def export_orders_csv(
        self,
        organization_id: str,
        window_id: Optional[str] = None,
        status: Optional[str] = None,
    ) -> str:
        """The order export as one string (see ``stream_orders_csv``)."""
        return await collect_csv(
            await self.stream_orders_csv(
                organization_id, window_id=window_id, status=status
            )
        )

    async def stream_orders_csv(
        self,
        organization_id: str,
        **filters: Any,
    ) -> AsyncIterator[str]:
        """Order export for the vendor purchase order / treasurer hand-off.

        Written with SafeCsvWriter — member names and notes are free text and
        would otherwise execute as formulas when opened in Excel/Sheets.

        Pages through the whole result set rather than taking the first page:
        an export that silently stopped at the page size would send the
        department to the vendor with the wrong quantities. Each page is
        written and handed to the response before the next is read (AH-16),
        so memory is bounded by the page, not the window.

        ``filters`` are ``list_orders``'s, so the file holds the orders the
        screen is showing.

        Every order is included, unpaid ones too, because this doubles as the
        treasurer's record. Under a policy that holds unpaid orders back, the
        "Held From Vendor Order" column marks the ones the on-screen tally
        excluded — without it a quartermaster could mail this sheet to the
        vendor and undo the very rule they set.
        """
        settings = await self.get_settings(organization_id)
        holds_unpaid = settings.payment_policy == StorePaymentPolicy.BEFORE_VENDOR_ORDER
        # Submitted times in the department's zone, labelled with it, like the
        # other exports -- a treasurer reconciling against the week's orders
        # reads local time.
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        return self._order_csv_chunks(organization_id, filters, holds_unpaid, tz)

    async def _order_csv_chunks(
        self,
        organization_id: str,
        filters: Dict[str, Any],
        holds_unpaid: bool,
        tz,
    ) -> AsyncIterator[str]:
        writer = SafeCsvChunks(quoting=csv.QUOTE_MINIMAL)
        writer.writerow(
            [
                "Order Number",
                "Submitted",
                "Member",
                "Email",
                "Item",
                "Option",
                "Personalization",
                "Method",
                "Thread Color",
                "SKU",
                "Quantity",
                "Unit Price",
                "Line Total",
                "Order Total",
                "Amount Paid",
                "Balance Due",
                "Order Status",
                "Payment Status",
                "Held From Vendor Order",
                "Payment Method",
                "Payment Reference",
                "Fulfillment",
                "Member Notes",
            ]
        )
        yield writer.drain()

        fetched = 0
        page = 1
        while True:
            batch, total = await self.list_orders(
                organization_id,
                **filters,
                page=page,
                page_size=_EXPORT_PAGE_SIZE,
            )
            for order in batch:
                balance = _money(amount_owed(order))
                submitted = _as_aware(order.submitted_at)
                for item in order.items:
                    writer.writerow(
                        [
                            order.order_number,
                            (
                                to_local(submitted, tz).strftime("%Y-%m-%d %H:%M %Z")
                                if submitted
                                else ""
                            ),
                            order.customer_name,
                            order.customer_email or "",
                            item.product_name,
                            item.variant_label or "",
                            item.personalization_text or "",
                            (
                                personalization_verb(item.personalization_method)
                                if item.personalization_text
                                else ""
                            ),
                            (
                                thread_color_label(item.personalization_thread_color)
                                if item.personalization_text
                                and uses_thread_color(item.personalization_method)
                                else ""
                            ),
                            item.sku or "",
                            item.quantity,
                            f"{_money(item.unit_price)}",
                            f"{_money(item.line_total)}",
                            f"{_money(order.total)}",
                            f"{_money(order.amount_paid)}",
                            f"{balance}",
                            order.status.value if order.status else "",
                            order.payment_status.value if order.payment_status else "",
                            (
                                "yes"
                                if holds_unpaid and not _is_settled(order)
                                else "no"
                            ),
                            order.payment_method.value if order.payment_method else "",
                            order.payment_reference or "",
                            (
                                order.fulfillment_method.value
                                if order.fulfillment_method
                                else ""
                            ),
                            order.member_notes or "",
                        ]
                    )
            yield writer.drain()
            fetched += len(batch)
            if fetched >= total or not batch:
                break
            page += 1

    # ==================================================================
    # Payment instructions
    # ==================================================================

    def build_payment_options(
        self, settings: StoreSettings, balance: Decimal, reference: str
    ) -> List[Dict[str, Any]]:
        """Every configured way to settle, in the order the department listed."""
        return build_payment_options(
            settings, balance, reference, self.paypal_account_for(settings)
        )

    def build_payment_instructions(
        self, order: StoreOrder, settings: StoreSettings
    ) -> Optional[Dict[str, Any]]:
        """Where the member should send the balance, with a prefilled link."""
        balance = _money(amount_owed(order))
        if _is_settled(order) or balance <= 0:
            return None

        method = order.payment_method
        options = self.build_payment_options(settings, balance, order.order_number)
        # The method chosen at checkout leads, but the rest stay available —
        # see build_payment_options.
        chosen = next(
            (o for o in options if method and o["method"] == method.value), None
        )
        if chosen is not None:
            options = [chosen] + [o for o in options if o is not chosen]
        elif method is not None:
            # The department may have stopped accepting this method since the
            # order was placed. The member still owes the balance and still
            # needs somewhere to send it, so their own method is rebuilt even
            # though it is no longer offered to new orders.
            chosen = build_payment_option(
                method,
                settings,
                balance,
                order.order_number,
                self.paypal_account_for(settings),
            )
            if chosen is not None:
                options = [chosen] + options

        payload: Dict[str, Any] = {
            "method": (
                chosen["method"] if chosen else (method.value if method else None)
            ),
            "label": chosen["label"] if chosen else None,
            "payment_url": chosen["payment_url"] if chosen else None,
            "handle": chosen["handle"] if chosen else None,
            # The note for every order. A method's own text travels with its
            # option, and repeating it here printed it twice on the order.
            "instructions": settings.payment_instructions,
            "reference": order.order_number,
            "amount_due": balance,
            "options": options,
        }
        return payload

    # ==================================================================
    # Scheduled maintenance
    # ==================================================================

    async def _get_organization(self, organization_id: str) -> Optional[Organization]:
        result = await self.db.execute(
            select(Organization).where(Organization.id == str(organization_id))
        )
        organization: Optional[Organization] = result.scalar_one_or_none()
        return organization

    async def run_window_lifecycle(self, organization_id: str) -> int:
        """Open/close windows that have reached their scheduled time.

        Returns the number of state transitions and reminders performed.
        """
        settings = await self.get_settings(organization_id)
        now = _utcnow()
        actions = 0

        result = await self.db.execute(
            select(StoreOrderWindow).where(
                StoreOrderWindow.organization_id == str(organization_id),
                StoreOrderWindow.status.in_(
                    [
                        StoreWindowStatus.SCHEDULED,
                        StoreWindowStatus.OPEN,
                    ]
                ),
            )
        )
        windows = list(result.scalars().all())

        for window in windows:
            opens_at = _as_aware(window.opens_at)
            closes_at = _as_aware(window.closes_at)

            if (
                window.status == StoreWindowStatus.SCHEDULED
                and window.auto_open
                and opens_at
                and opens_at <= now
                # A window whose whole period passed without opening (the job
                # was down) stays scheduled for an officer to reschedule,
                # rather than opening and closing in the same run.
                and not _past_closing_time(window, now)
            ):
                await self.open_window(
                    window.id, organization_id, notify_members=window.notify_on_open
                )
                actions += 1
                continue

            if window.status != StoreWindowStatus.OPEN:
                continue

            if window.auto_close and closes_at and closes_at <= now:
                await self.close_window(window.id, organization_id, notify_members=True)
                actions += 1
                continue

            if (
                closes_at
                and settings.is_enabled
                and settings.send_window_closing_reminder
                and not window.closing_reminder_sent_at
                and settings.window_reminder_hours
                and now
                >= closes_at - timedelta(hours=int(settings.window_reminder_hours))
            ):
                sent = await self.notifications.send_window_closing_soon(
                    window, settings
                )
                window.closing_reminder_sent_at = now
                await self.db.commit()
                if sent:
                    actions += 1

        return actions

    async def run_payment_reminders(self, organization_id: str) -> int:
        """Nudge members whose orders still carry a balance."""
        settings = await self.get_settings(organization_id)
        if not settings.send_payment_reminders:
            return 0

        cutoff = _utcnow() - timedelta(days=int(settings.payment_reminder_days or 3))
        # Orders in a cancelled window are skipped: a window cancelled before
        # W67b-12 left its orders open, and nobody should be chased for goods
        # that will never be ordered.
        cancelled_windows = select(StoreOrderWindow.id).where(
            StoreOrderWindow.organization_id == str(organization_id),
            StoreOrderWindow.status == StoreWindowStatus.CANCELLED,
        )
        result = await self.db.execute(
            select(StoreOrder)
            .options(selectinload(StoreOrder.items))
            .where(
                StoreOrder.organization_id == str(organization_id),
                # An order whose window was deleted has no window_id, and a
                # bare NOT IN drops NULLs, so it is kept explicitly.
                or_(
                    StoreOrder.window_id.is_(None),
                    StoreOrder.window_id.notin_(cancelled_windows),
                ),
                StoreOrder.status.notin_(
                    [StoreOrderStatus.CANCELLED, StoreOrderStatus.FULFILLED]
                ),
                StoreOrder.payment_status.in_(
                    [StorePaymentStatus.UNPAID, StorePaymentStatus.PARTIAL]
                ),
                StoreOrder.submitted_at <= cutoff,
                StoreOrder.payment_reminder_sent_at.is_(None),
                StoreOrder.customer_email.isnot(None),
            )
            .limit(200)
        )
        orders = list(result.scalars().all())
        if not orders:
            return 0

        organization = await self._get_organization(organization_id)
        sent_count = 0
        for order in orders:
            if _money(order.total) <= _money(order.amount_paid):
                continue
            sent = await self.notifications.send_payment_reminder(
                order, settings, organization
            )
            # Only a reminder that went out uses up the order's one reminder;
            # a mail outage on the day would otherwise silence it for good.
            if sent:
                order.payment_reminder_sent_at = _utcnow()
                sent_count += 1
        await self.db.commit()
        return sent_count
