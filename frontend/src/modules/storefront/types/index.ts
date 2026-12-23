/**
 * Storefront Module Types
 *
 * Mirrors the backend `app/schemas/storefront.py` response shapes. Backend
 * responses use `alias_generator=to_camel`, so every field here is camelCase.
 */

export const StoreProductStatus = {
  DRAFT: 'draft',
  ACTIVE: 'active',
  ARCHIVED: 'archived',
} as const;
export type StoreProductStatus = (typeof StoreProductStatus)[keyof typeof StoreProductStatus];

export const StoreWindowStatus = {
  DRAFT: 'draft',
  SCHEDULED: 'scheduled',
  OPEN: 'open',
  CLOSED: 'closed',
  FULFILLED: 'fulfilled',
  CANCELLED: 'cancelled',
} as const;
export type StoreWindowStatus = (typeof StoreWindowStatus)[keyof typeof StoreWindowStatus];

export const StoreOrderStatus = {
  SUBMITTED: 'submitted',
  AWAITING_PAYMENT: 'awaiting_payment',
  PAID: 'paid',
  ORDERED: 'ordered',
  READY_FOR_PICKUP: 'ready_for_pickup',
  FULFILLED: 'fulfilled',
  CANCELLED: 'cancelled',
} as const;
export type StoreOrderStatus = (typeof StoreOrderStatus)[keyof typeof StoreOrderStatus];

export const StorePaymentStatus = {
  UNPAID: 'unpaid',
  PENDING_VERIFICATION: 'pending_verification',
  PARTIAL: 'partial',
  PAID: 'paid',
  REFUNDED: 'refunded',
  WAIVED: 'waived',
} as const;
export type StorePaymentStatus = (typeof StorePaymentStatus)[keyof typeof StorePaymentStatus];

export const StorePaymentMethod = {
  VENMO: 'venmo',
  PAYPAL: 'paypal',
  CASH_APP: 'cash_app',
  ZELLE: 'zelle',
  CASH: 'cash',
  CHECK: 'check',
  PAYROLL_DEDUCTION: 'payroll_deduction',
  OTHER: 'other',
} as const;
export type StorePaymentMethod = (typeof StorePaymentMethod)[keyof typeof StorePaymentMethod];

/** When an unpaid order is allowed to move forward. */
export const StorePaymentPolicy = {
  NONE: 'none',
  BEFORE_PICKUP: 'before_pickup',
  BEFORE_VENDOR_ORDER: 'before_vendor_order',
} as const;
export type StorePaymentPolicy = (typeof StorePaymentPolicy)[keyof typeof StorePaymentPolicy];

/** What each rule does to an unpaid order, as a side-by-side comparison. The
 *  quartermaster picks this before building a catalog, so the consequences
 *  have to be legible without reading the manual. */
export interface PaymentPolicyOption {
  value: StorePaymentPolicy;
  label: string;
  summary: string;
  /** Does their item get ordered from the vendor? */
  vendorOrder: string;
  /** Can they collect it? */
  pickup: string;
  /** The department this suits. */
  suits: string;
}

export const PAYMENT_POLICY_OPTIONS: PaymentPolicyOption[] = [
  {
    value: 'none',
    label: 'No payment gate',
    summary: 'Nothing is held up. You chase the money separately.',
    vendorOrder: 'Ordered',
    pickup: 'Can collect',
    suits: 'Departments that trust members to settle up and would rather not block anyone.',
  },
  {
    value: 'before_pickup',
    label: 'Payment required before pickup',
    summary: 'Their item is ordered, but it stays on your shelf until they pay.',
    vendorOrder: 'Ordered',
    pickup: 'Held until paid',
    suits: 'Departments willing to front the cost, but not to hand over goods unpaid.',
  },
  {
    value: 'before_vendor_order',
    label: 'Payment required before the vendor order',
    summary: 'They are held out of the vendor order — no payment, no item.',
    vendorOrder: 'Not ordered',
    pickup: 'Held until paid',
    suits: "Departments that won't float the cost of an item a member may never pay for.",
  },
];

export const StoreFulfillmentMethod = {
  PICKUP: 'pickup',
  SHIP: 'ship',
} as const;
export type StoreFulfillmentMethod = (typeof StoreFulfillmentMethod)[keyof typeof StoreFulfillmentMethod];

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  venmo: 'Venmo',
  paypal: 'PayPal',
  cash_app: 'Cash App',
  zelle: 'Zelle',
  cash: 'Cash',
  check: 'Check',
  payroll_deduction: 'Payroll deduction',
  other: 'Other',
};

export const ORDER_STATUS_LABELS: Record<string, string> = {
  submitted: 'Submitted',
  awaiting_payment: 'Awaiting payment',
  paid: 'Paid',
  ordered: 'Ordered from vendor',
  ready_for_pickup: 'Ready for pickup',
  fulfilled: 'Fulfilled',
  cancelled: 'Cancelled',
};

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  unpaid: 'Unpaid',
  pending_verification: 'Reported — needs verification',
  partial: 'Partially paid',
  paid: 'Paid',
  refunded: 'Refunded',
  waived: 'Waived',
};

export const WINDOW_STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  open: 'Open',
  closed: 'Closed',
  fulfilled: 'Fulfilled',
  cancelled: 'Cancelled',
};

export const ORDER_STATUS_BADGES: Record<string, string> = {
  submitted: 'bg-blue-500/10 text-blue-900 dark:text-blue-300 border border-blue-500/30',
  awaiting_payment: 'bg-amber-500/10 text-amber-900 dark:text-amber-300 border border-amber-500/30',
  paid: 'bg-green-500/10 text-green-900 dark:text-green-300 border border-green-500/30',
  ordered: 'bg-purple-500/10 text-purple-900 dark:text-purple-300 border border-purple-500/30',
  ready_for_pickup: 'bg-teal-500/10 text-teal-900 dark:text-teal-300 border border-teal-500/30',
  fulfilled: 'bg-theme-surface-secondary text-theme-text-muted border border-theme-surface-border',
  cancelled: 'bg-red-500/10 text-red-900 dark:text-red-300 border border-red-500/30',
};

export const PAYMENT_STATUS_BADGES: Record<string, string> = {
  unpaid: 'bg-red-500/10 text-red-900 dark:text-red-300 border border-red-500/30',
  pending_verification: 'bg-amber-500/10 text-amber-900 dark:text-amber-300 border border-amber-500/30',
  partial: 'bg-amber-500/10 text-amber-900 dark:text-amber-300 border border-amber-500/30',
  paid: 'bg-green-500/10 text-green-900 dark:text-green-300 border border-green-500/30',
  refunded: 'bg-theme-surface-secondary text-theme-text-muted border border-theme-surface-border',
  waived: 'bg-theme-surface-secondary text-theme-text-muted border border-theme-surface-border',
};

export const WINDOW_STATUS_BADGES: Record<string, string> = {
  draft: 'bg-theme-surface-secondary text-theme-text-muted border border-theme-surface-border',
  scheduled: 'bg-blue-500/10 text-blue-900 dark:text-blue-300 border border-blue-500/30',
  open: 'bg-green-500/10 text-green-900 dark:text-green-300 border border-green-500/30',
  closed: 'bg-amber-500/10 text-amber-900 dark:text-amber-300 border border-amber-500/30',
  fulfilled: 'bg-theme-surface-secondary text-theme-text-muted border border-theme-surface-border',
  cancelled: 'bg-red-500/10 text-red-900 dark:text-red-300 border border-red-500/30',
};

export interface ConnectedPayPalAccount {
  paypalMeUrl?: string | null;
  accountEmail?: string | null;
}

export interface StoreSettings {
  id: string;
  organizationId: string;
  isEnabled: boolean;
  storeName: string;
  tagline?: string | null;
  description?: string | null;
  currency: string;
  showOpenOrderBanner: boolean;
  acceptedPaymentMethods: string[];
  paymentPolicy: StorePaymentPolicy;
  venmoHandle?: string | null;
  paypalMeUrl?: string | null;
  paypalEmail?: string | null;
  /** True: the PayPal button uses the connected PayPal integration's link and email. */
  paypalUseConnected: boolean;
  /** The connected PayPal integration's link and email; null when PayPal is not connected. */
  connectedPaypal?: ConnectedPayPalAccount | null;
  cashAppCashtag?: string | null;
  zelleHandle?: string | null;
  zelleInstructions?: string | null;
  checkPayableTo?: string | null;
  checkMailingAddress?: string | null;
  cashInstructions?: string | null;
  payrollDeductionInstructions?: string | null;
  otherPaymentInstructions?: string | null;
  paymentInstructions?: string | null;
  taxRate: string;
  shippingFlatRate?: string | null;
  allowPickup: boolean;
  allowShipping: boolean;
  pickupLocation?: string | null;
  notifyEmails: string[];
  notifyAdminsOnOrder: boolean;
  sendOrderConfirmation: boolean;
  sendStatusUpdates: boolean;
  sendPaymentReminders: boolean;
  sendPaymentReceipts: boolean;
  sendWindowOpened: boolean;
  sendWindowClosingReminder: boolean;
  sendWindowClosed: boolean;
  sendVendorOrderUpdates: boolean;
  paymentReminderDays: number;
  windowReminderHours: number;
  termsText?: string | null;
  receiptFooter?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

/** One storefront notice rendered for the settings screen. */
export interface StoreNotificationPreview {
  notice: string;
  label: string;
  /** The StoreSettings field that governs this notice. */
  setting: string;
  audience: string;
  /** Other emails the same switch turns off. */
  alsoGoverns: string[];
  enabled: boolean;
  subject: string;
  htmlBody: string;
  textBody: string;
}

/** Result of mailing a storefront notice to your own address. */
export interface StoreNotificationTest {
  notice: string;
  label: string;
  sentTo: string;
  delivered: boolean;
  detail: string;
}

export interface StoreSettingsUpdate {
  isEnabled?: boolean;
  storeName?: string;
  tagline?: string | null;
  description?: string | null;
  showOpenOrderBanner?: boolean;
  acceptedPaymentMethods?: string[];
  paymentPolicy?: StorePaymentPolicy | null;
  venmoHandle?: string | null;
  paypalMeUrl?: string | null;
  paypalEmail?: string | null;
  paypalUseConnected?: boolean;
  cashAppCashtag?: string | null;
  zelleHandle?: string | null;
  zelleInstructions?: string | null;
  checkPayableTo?: string | null;
  checkMailingAddress?: string | null;
  cashInstructions?: string | null;
  payrollDeductionInstructions?: string | null;
  otherPaymentInstructions?: string | null;
  paymentInstructions?: string | null;
  taxRate?: number;
  shippingFlatRate?: number | null;
  allowPickup?: boolean;
  allowShipping?: boolean;
  pickupLocation?: string | null;
  notifyEmails?: string[];
  notifyAdminsOnOrder?: boolean;
  sendOrderConfirmation?: boolean;
  sendStatusUpdates?: boolean;
  sendPaymentReminders?: boolean;
  sendPaymentReceipts?: boolean;
  sendWindowOpened?: boolean;
  sendWindowClosingReminder?: boolean;
  sendWindowClosed?: boolean;
  sendVendorOrderUpdates?: boolean;
  paymentReminderDays?: number;
  windowReminderHours?: number;
  termsText?: string | null;
  receiptFooter?: string | null;
}

export interface StoreProductVariant {
  id: string;
  productId: string;
  label: string;
  sku?: string | null;
  priceDelta: string;
  stockQuantity?: number | null;
  isActive: boolean;
  sortOrder: number;
}

export interface StoreProductVariantInput {
  id?: string | undefined;
  label: string;
  sku?: string | undefined;
  priceDelta: number;
  /** Units on hand; null for not counted, left out to leave the count alone. */
  stockQuantity?: number | null | undefined;
  isActive: boolean;
  sortOrder: number;
}

export interface StoreProduct {
  id: string;
  organizationId: string;
  name: string;
  sku?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  category?: string | null;
  inventoryItemId?: string | null;
  price: string;
  cost?: string | null;
  isTaxable: boolean;
  status: StoreProductStatus;
  maxPerMember?: number | null;
  trackStock: boolean;
  stockQuantity?: number | null;
  requiresVariant: boolean;
  personalizationEnabled: boolean;
  personalizationRequired: boolean;
  personalizationLabel?: string | null;
  personalizationMaxLength: number;
  personalizationPrice: string;
  personalizationThreadColor: EmbroideryThreadColor;
  personalizationThreadColorHex: string;
  personalizationMethod: PersonalizationMethod;
  sortOrder: number;
  internalNotes?: string | null;
  hasImage: boolean;
  variants: StoreProductVariant[];
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface StoreProductInput {
  name: string;
  sku?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  category?: string | null;
  price: number;
  cost?: number | null;
  isTaxable: boolean;
  status: StoreProductStatus;
  maxPerMember?: number | null;
  trackStock: boolean;
  stockQuantity?: number | null;
  requiresVariant: boolean;
  personalizationEnabled: boolean;
  personalizationRequired: boolean;
  personalizationLabel?: string | null;
  personalizationMaxLength: number;
  personalizationPrice: number;
  personalizationThreadColor: EmbroideryThreadColor;
  personalizationMethod: PersonalizationMethod;
  sortOrder: number;
  internalNotes?: string | null;
  variants: StoreProductVariantInput[];
}

export interface StoreWindowOffering {
  id: string;
  productId: string;
  productName?: string | null;
  priceOverride?: string | null;
  quantityLimit?: number | null;
  maxPerMember?: number | null;
  sortOrder: number;
}

export interface StoreOrderWindow {
  id: string;
  organizationId: string;
  name: string;
  description?: string | null;
  status: StoreWindowStatus;
  opensAt?: string | null;
  closesAt?: string | null;
  autoOpen: boolean;
  autoClose: boolean;
  expectedDeliveryDate?: string | null;
  vendorName?: string | null;
  vendorReference?: string | null;
  vendorOrderedAt?: string | null;
  pickupInstructions?: string | null;
  includeAllProducts: boolean;
  notifyOnOpen: boolean;
  openedAt?: string | null;
  closedAt?: string | null;
  cancelledAt?: string | null;
  notes?: string | null;
  orderCount: number;
  /** Any order at all, cancelled ones included; set on the windows list only. */
  hasOrders: boolean;
  totalSales: string;
  outstandingBalance: string;
  offerings: StoreWindowOffering[];
  createdAt?: string | null;
  updatedAt?: string | null;
}

/**
 * Optional fields accept `null` because the update endpoint dumps with
 * `exclude_unset`: an omitted key keeps the stored value, so an edit that
 * clears a field has to send an explicit `null`.
 */
export interface StoreOrderWindowInput {
  name: string;
  description?: string | null | undefined;
  opensAt?: string | null | undefined;
  closesAt?: string | null | undefined;
  autoOpen: boolean;
  autoClose: boolean;
  expectedDeliveryDate?: string | null | undefined;
  pickupInstructions?: string | null | undefined;
  includeAllProducts: boolean;
  notifyOnOpen: boolean;
  notes?: string | null | undefined;
}

export interface StorefrontVariantOption {
  id: string;
  label: string;
  price: string;
  availableQuantity?: number | null;
  /** Stock or window cap left, without the member's own allowance; null = unlimited. */
  stockAvailable?: number | null;
  isAvailable: boolean;
}

export interface StorefrontProductOffer {
  id: string;
  name: string;
  description?: string | null;
  imageUrl?: string | null;
  category?: string | null;
  price: string;
  isTaxable: boolean;
  requiresVariant: boolean;
  maxPerMember?: number | null;
  personalizationEnabled: boolean;
  personalizationRequired: boolean;
  personalizationLabel?: string | null;
  personalizationMaxLength: number;
  personalizationPrice: string;
  personalizationThreadColor: EmbroideryThreadColor;
  /** Resolved server-side so the member's preview and the vendor sheet agree. */
  personalizationThreadColorHex: string;
  personalizationMethod: PersonalizationMethod;
  availableQuantity?: number | null;
  /** As on StorefrontVariantOption: stock and window cap only. */
  stockAvailable?: number | null;
  isAvailable: boolean;
  variants: StorefrontVariantOption[];
}

export interface StorefrontWindowSummary {
  id: string;
  name: string;
  description?: string | null;
  /** Drives the "how much of the window is gone" progress bar. Null on a
   *  window a quartermaster opened by hand rather than on a schedule. */
  opensAt?: string | null;
  closesAt?: string | null;
  expectedDeliveryDate?: string | null;
  pickupInstructions?: string | null;
}

/** One accepted payment method as the checkout screen shows it. Carries no
 *  payment URL: before an order exists there is no amount and no order number
 *  to prefill, and a $0 unreferenced link is worse than none. */
export interface StorefrontPaymentMethodInfo {
  method: string;
  label: string;
  handle?: string | null;
  instructions?: string | null;
}

export interface Storefront {
  isEnabled: boolean;
  storeName: string;
  tagline?: string | null;
  description?: string | null;
  currency: string;
  showOpenOrderBanner: boolean;
  termsText?: string | null;
  allowPickup: boolean;
  allowShipping: boolean;
  pickupLocation?: string | null;
  shippingFlatRate?: string | null;
  taxRate: string;
  acceptedPaymentMethods: string[];
  /** The same methods with their handles, for the checkout screen. */
  paymentMethods: StorefrontPaymentMethodInfo[];
  paymentInstructions?: string | null;
  /** Decides the "what happens after I submit" line at checkout. */
  paymentPolicy: StorePaymentPolicy;
  /** False when the department has turned order-confirmation emails off, so
   *  checkout must not promise the payment handle will arrive by email. */
  sendsOrderConfirmation: boolean;
  window?: StorefrontWindowSummary | null;
  otherOpenWindows: StorefrontWindowSummary[];
  products: StorefrontProductOffer[];
}

export interface StoreOrderItem {
  id: string;
  productId?: string | null;
  variantId?: string | null;
  productName: string;
  variantLabel?: string | null;
  sku?: string | null;
  personalizationText?: string | null;
  /** Frozen at order time — the product may be switched to another thread later. */
  personalizationThreadColor?: EmbroideryThreadColor | null;
  personalizationThreadColorHex?: string | null;
  personalizationMethod?: PersonalizationMethod | null;
  unitPrice: string;
  quantity: number;
  lineTotal: string;
  fulfilledQuantity: number;
}

export interface StoreOrderEvent {
  id: string;
  eventType: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  message?: string | null;
  isMemberVisible: boolean;
  authorName?: string | null;
  createdAt?: string | null;
}

/** One configured way to settle an order. */
export interface StorePaymentOption {
  method: string;
  label: string;
  handle?: string | null;
  /** Null for methods with nothing to open — Zelle, cash, check. */
  paymentUrl?: string | null;
  instructions?: string | null;
  /** True when the link carries the order number, so the member does not
   *  have to type it into the payment app themselves. */
  prefillsReference: boolean;
}

export interface StorePaymentInstructions {
  method?: string | null;
  label?: string | null;
  paymentUrl?: string | null;
  handle?: string | null;
  instructions?: string | null;
  reference?: string | null;
  amountDue: string;
  /** Every method the department accepts and has configured, the one chosen
   *  at checkout first. The member is not locked into that choice. */
  options?: StorePaymentOption[];
}

export interface StoreOrder {
  id: string;
  organizationId: string;
  windowId?: string | null;
  windowName?: string | null;
  userId?: string | null;
  orderNumber: string;
  customerName: string;
  customerEmail?: string | null;
  customerPhone?: string | null;
  status: StoreOrderStatus;
  paymentStatus: StorePaymentStatus;
  paymentMethod?: StorePaymentMethod | null;
  subtotal: string;
  taxAmount: string;
  shippingAmount: string;
  discountAmount: string;
  total: string;
  amountPaid: string;
  balanceDue: string;
  /** Recorded beyond the total and owed back to the member (W67b-7). */
  overpaidAmount?: string;
  paymentReference?: string | null;
  paymentReportedAt?: string | null;
  paidAt?: string | null;
  fulfillmentMethod: StoreFulfillmentMethod;
  shippingAddress?: string | null;
  memberNotes?: string | null;
  adminNotes?: string | null;
  submittedAt?: string | null;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  fulfilledAt?: string | null;
  items: StoreOrderItem[];
  events: StoreOrderEvent[];
  paymentInstructions?: StorePaymentInstructions | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface StoreOrderListResponse {
  items: StoreOrder[];
  total: number;
  page: number;
  pageSize: number;
}

export interface StoreWindowProductTally {
  productId?: string | null;
  productName: string;
  variantLabel?: string | null;
  sku?: string | null;
  personalizationText?: string | null;
  personalizationThreadColor?: EmbroideryThreadColor | null;
  personalizationMethod?: PersonalizationMethod | null;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
}

/** One line of the vendor purchase order — merged across members, so a
 *  personalized item still answers "how many larges?". */
export interface StoreWindowSizeTotal {
  productId?: string | null;
  productName: string;
  variantLabel?: string | null;
  sku?: string | null;
  quantity: number;
  lineTotal: string;
}

/** Outcome of logging a bulk order with the vendor. */
export interface StoreVendorOrderResult {
  window: StoreOrderWindow;
  advanced: number;
  /** Orders the payment rule held back — not on the vendor's sheet, so not
   *  marked ordered either. */
  skipped: { order_id: string; error: string }[];
  notified: number;
}

export interface StoreWindowSummary {
  windowId: string;
  windowName: string;
  status: StoreWindowStatus;
  orderCount: number;
  memberCount: number;
  grossSales: string;
  collected: string;
  outstanding: string;
  unpaidOrderCount: number;
  pendingVerificationCount: number;
  paymentPolicy: StorePaymentPolicy;
  sizeTotals: StoreWindowSizeTotal[];
  /** Held out of the vendor order because they are unpaid. Empty unless the
   *  policy requires payment before the vendor order. */
  heldTotals: StoreWindowSizeTotal[];
  heldOrderCount: number;
  tallies: StoreWindowProductTally[];
}

export interface StoreDashboard {
  isEnabled: boolean;
  activeWindow?: StoreOrderWindow | null;
  newOrderCount: number;
  openOrderCount: number;
  awaitingPaymentCount: number;
  pendingVerificationCount: number;
  readyForPickupCount: number;
  outstandingBalance: string;
  collectedThisWindow: string;
  activeProductCount: number;
  statusCounts: Record<string, number>;
  recentActivity: StoreDashboardActivity[];
  recentOrders: StoreOrder[];
}

export interface StoreDashboardActivity {
  id: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  eventType: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  message?: string | null;
  authorName?: string | null;
  createdAt: string;
}

export interface StorePermissions {
  can_view: boolean;
  can_order: boolean;
  can_manage: boolean;
}

/** How a product's personalization is applied to the goods.
 *
 *  Mirrors `PersonalizationMethod` in `backend/app/utils/embroidery.py`.
 *  Cloth is stitched and carries a thread colour; metal is cut and carries
 *  none — so this decides whether the thread colour means anything at all.
 */
export const PersonalizationMethod = {
  EMBROIDERY: 'embroidery',
  ENGRAVING: 'engraving',
} as const;
export type PersonalizationMethod = (typeof PersonalizationMethod)[keyof typeof PersonalizationMethod];

/** Label, material hint and default member prompt per method, in offer order. */
export const PERSONALIZATION_METHODS: ReadonlyArray<{
  value: PersonalizationMethod;
  label: string;
  hint: string;
  prompt: string;
}> = [
  {
    value: PersonalizationMethod.EMBROIDERY,
    label: 'Embroidered',
    hint: 'Stitched into cloth — shirts, polos, caps',
    prompt: 'Add name embroidery',
  },
  {
    value: PersonalizationMethod.ENGRAVING,
    label: 'Engraved',
    hint: 'Cut into metal — coins, badges, plaques',
    prompt: 'Add name engraving',
  },
];

/** What a product that never chose a method is treated as. */
export const DEFAULT_PERSONALIZATION_METHOD: PersonalizationMethod = PersonalizationMethod.EMBROIDERY;

/** True when the method involves thread — the one place that decides. */
export const usesThreadColor = (method: PersonalizationMethod | null | undefined): boolean =>
  (method ?? DEFAULT_PERSONALIZATION_METHOD) === PersonalizationMethod.EMBROIDERY;

/** The member-facing prompt for a method, when the product names none. */
export const personalizationPrompt = (method: PersonalizationMethod | null | undefined): string =>
  PERSONALIZATION_METHODS.find((m) => m.value === (method ?? DEFAULT_PERSONALIZATION_METHOD))?.prompt ??
  'Add name embroidery';

/** Thread colors a personalized store product can be embroidered in.
 *
 *  Mirrors `EmbroideryThreadColor` in `backend/app/utils/embroidery.py`, which
 *  validates the value and is the authority on the list. The hexes here drive
 *  the admin swatch picker only — everything a member sees renders from the
 *  `personalizationThreadColorHex` the API resolves server-side, so a preview
 *  can never disagree with what the vendor is told to stitch.
 */
export const EmbroideryThreadColor = {
  GOLD: 'gold',
  WHITE: 'white',
  BLACK: 'black',
  SILVER: 'silver',
  NAVY: 'navy',
  ROYAL_BLUE: 'royal_blue',
  RED: 'red',
  MAROON: 'maroon',
  FOREST_GREEN: 'forest_green',
  ORANGE: 'orange',
} as const;
export type EmbroideryThreadColor = (typeof EmbroideryThreadColor)[keyof typeof EmbroideryThreadColor];

/** Display name and swatch hex per thread color, in the order they are offered. */
export const EMBROIDERY_THREAD_COLORS: ReadonlyArray<{
  value: EmbroideryThreadColor;
  label: string;
  hex: string;
}> = [
  { value: EmbroideryThreadColor.GOLD, label: 'Gold', hex: '#c8a02c' },
  { value: EmbroideryThreadColor.WHITE, label: 'White', hex: '#f5f5f4' },
  { value: EmbroideryThreadColor.BLACK, label: 'Black', hex: '#1c1917' },
  { value: EmbroideryThreadColor.SILVER, label: 'Silver', hex: '#c0c4c8' },
  { value: EmbroideryThreadColor.NAVY, label: 'Navy', hex: '#1e3a5f' },
  { value: EmbroideryThreadColor.ROYAL_BLUE, label: 'Royal Blue', hex: '#2456a6' },
  { value: EmbroideryThreadColor.RED, label: 'Red', hex: '#b02020' },
  { value: EmbroideryThreadColor.MAROON, label: 'Maroon', hex: '#6d1f2c' },
  { value: EmbroideryThreadColor.FOREST_GREEN, label: 'Forest Green', hex: '#1f4d2e' },
  { value: EmbroideryThreadColor.ORANGE, label: 'Orange', hex: '#c2570f' },
];

/** The color a product that never chose one is embroidered in. */
export const DEFAULT_EMBROIDERY_THREAD_COLOR: EmbroideryThreadColor = EmbroideryThreadColor.GOLD;

/** Swatch hex for the default thread, for rendering before the API answers. */
export const DEFAULT_EMBROIDERY_THREAD_COLOR_HEX =
  EMBROIDERY_THREAD_COLORS.find((c) => c.value === DEFAULT_EMBROIDERY_THREAD_COLOR)?.hex ?? '#c8a02c';

/** A line in the member's local (unsubmitted) cart. */
export interface CartLine {
  productId: string;
  variantId?: string | undefined;
  productName: string;
  variantLabel?: string | undefined;
  /** Free text to embroider/engrave. Part of the line identity: two shirts
   *  with different names are different goods, never merged into one line. */
  personalizationText?: string | undefined;
  /** How the text is applied, so an engraved coin is not called embroidered. */
  personalizationMethod?: PersonalizationMethod | undefined;
  unitPrice: number;
  quantity: number;
  isTaxable: boolean;
}

/** How an externally-reported payment was reconciled against store orders. */
export const StorePaymentEventStatus = {
  APPLIED: 'applied',
  MATCHED: 'matched',
  UNMATCHED: 'unmatched',
  AMBIGUOUS: 'ambiguous',
  IGNORED: 'ignored',
  DUPLICATE: 'duplicate',
} as const;
export type StorePaymentEventStatus = (typeof StorePaymentEventStatus)[keyof typeof StorePaymentEventStatus];

/** One payment a connected provider reported receiving. */
export interface StorePaymentEvent {
  id: string;
  provider: string;
  externalId: string;
  amount: string;
  currency: string;
  payerName?: string | null;
  payerEmail?: string | null;
  reference?: string | null;
  status: StorePaymentEventStatus;
  note?: string | null;
  matchedOrderId?: string | null;
  matchedOrderNumber?: string | null;
  matchedOrderMember?: string | null;
  matchedOrderBalance?: string | null;
  receivedAt?: string | null;
  resolvedAt?: string | null;
}

export interface StorePaymentEventList {
  items: StorePaymentEvent[];
  unresolvedCount: number;
}
