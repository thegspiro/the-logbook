/**
 * Shared data for the Department Store guides (Script 13). Every name,
 * handle and number is invented. Handles are deliberately unlikely names so
 * they do not belong to a real account, and every address on screen uses an
 * RFC 2606 domain.
 */

export const PERMISSIONS = ['storefront.manage', 'storefront.view', 'storefront.order', 'members.view'];

export const ADMIN_PATH = '/inventory/admin/store';

export const VENMO = 'OakvilleFD-Demo-Store';
export const CASHTAG = 'OakvilleDemoStore';
export const ZELLE = 'store@oakvillefd.example.org';
export const PAYEE = 'Oakville Fire Department';

/** A store just switched on: cash only, every notice on, not yet live. */
export const settings = (extra: Record<string, unknown> = {}) => ({
  id: 'store-settings-1',
  organizationId: 'org-1',
  isEnabled: false,
  storeName: 'Department Store',
  tagline: null,
  description: null,
  currency: 'USD',
  showOpenOrderBanner: true,
  acceptedPaymentMethods: ['cash'],
  paymentPolicy: 'none',
  venmoHandle: null,
  paypalMeUrl: null,
  paypalEmail: null,
  paypalUseConnected: false,
  connectedPaypal: null,
  cashAppCashtag: null,
  zelleHandle: null,
  zelleInstructions: null,
  checkPayableTo: null,
  checkMailingAddress: null,
  cashInstructions: 'Hand it to the quartermaster at drill.',
  payrollDeductionInstructions: null,
  otherPaymentInstructions: null,
  paymentInstructions: null,
  taxRate: '0.0600',
  shippingFlatRate: null,
  allowPickup: true,
  allowShipping: false,
  pickupLocation: 'Station 1 office',
  notifyEmails: [],
  notifyAdminsOnOrder: true,
  sendOrderConfirmation: true,
  sendStatusUpdates: true,
  sendPaymentReminders: true,
  sendPaymentReceipts: true,
  sendWindowOpened: true,
  sendWindowClosingReminder: true,
  sendWindowClosed: true,
  sendVendorOrderUpdates: true,
  paymentReminderDays: 3,
  windowReminderHours: 48,
  termsText: null,
  receiptFooter: null,
  ...extra,
});

/** The dashboard of a store with nothing sold yet. */
export const emptyDashboard = {
  isEnabled: false,
  activeWindow: null,
  newOrderCount: 0,
  openOrderCount: 0,
  awaitingPaymentCount: 0,
  pendingVerificationCount: 0,
  readyForPickupCount: 0,
  outstandingBalance: '0.00',
  collectedThisWindow: '0.00',
  activeProductCount: 0,
  statusCounts: {},
  recentActivity: [],
  recentOrders: [],
};

const button = (label: string, colour: string) =>
  `<a href="#" style="display:inline-block;margin:4px 6px 4px 0;padding:10px 16px;border-radius:6px;background:${colour};color:#fff;font-weight:600;text-decoration:none">${label}</a>`;

/**
 * The order-confirmation email as the preview endpoint renders it: the
 * department's header, the order table and one pay control per method the
 * store accepts and has filled in. The pay buttons link nowhere.
 */
/** The headline-metric picker at the foot of Store Settings. The demo
 * department has no storefront rows, so the real endpoint has nothing to
 * offer and the picker would show its load error on camera. */
export const metricSettings = {
  moduleKey: 'storefront',
  options: [
    {
      key: 'open_orders',
      label: 'Open orders',
      description: 'Member orders that are neither fulfilled nor cancelled',
      value: '0',
      unavailableReason: null,
      fixed: false,
    },
    {
      key: 'awaiting_payment',
      label: 'Awaiting payment',
      description: 'Orders with money still owed on them',
      value: '0',
      unavailableReason: null,
      fixed: false,
    },
    {
      key: 'outstanding_balance',
      label: 'Outstanding',
      description: 'What members still owe across unsettled orders',
      value: '$0.00',
      unavailableReason: null,
      fixed: false,
    },
    {
      key: 'needs_attention',
      label: 'Needs attention',
      description: 'Items waiting on someone',
      value: '0',
      unavailableReason: null,
      fixed: true,
    },
  ],
  selected: ['open_orders', 'awaiting_payment', 'outstanding_balance'],
  appliesToEveryone: true,
  isPersonal: false,
  departmentDefault: ['open_orders', 'awaiting_payment', 'outstanding_balance'],
  builtInDefault: ['open_orders', 'awaiting_payment', 'outstanding_balance'],
};

export const confirmationEmail = `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
<div style="max-width:600px;margin:0 auto;background:#fff">
<div style="background:#991b1b;color:#fff;padding:18px 24px;font-size:20px;font-weight:700">Oakville Fire Department</div>
<div style="padding:24px">
<h1 style="font-size:20px;margin:0 0 8px">We've got your order</h1>
<p style="margin:0 0 16px">Thanks, Alex. Order <strong>ORD-2027-0042</strong> is in for the Fall Apparel window.</p>
<table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:16px">
<tr style="background:#f8fafc"><th style="text-align:left;padding:8px">Item</th><th style="text-align:left;padding:8px">Size</th><th style="text-align:right;padding:8px">Price</th></tr>
<tr><td style="padding:8px;border-top:1px solid #e2e8f0">Department Job Shirt — GARCIA</td><td style="padding:8px;border-top:1px solid #e2e8f0">XL</td><td style="padding:8px;border-top:1px solid #e2e8f0;text-align:right">$53.00</td></tr>
<tr><td colspan="2" style="padding:8px;text-align:right">Tax</td><td style="padding:8px;text-align:right">$3.18</td></tr>
<tr><td colspan="2" style="padding:8px;text-align:right;font-weight:700">Total due</td><td style="padding:8px;text-align:right;font-weight:700">$56.18</td></tr>
</table>
<h2 style="font-size:16px;margin:0 0 8px">How to pay</h2>
<p style="margin:0 0 8px">Include <strong>ORD-2027-0042</strong> as the reference on your payment.</p>
<div>${button('Pay $56.18 with Venmo', '#1d4ed8')}${button('Pay with Cash App', '#166534')}</div>
<p style="margin:12px 0 4px">Zelle: ${ZELLE}</p>
<p style="margin:0 0 4px">Check: payable to ${PAYEE}</p>
<p style="margin:0 0 16px">Cash: hand it to the quartermaster at drill.</p>
<p style="font-size:12px;color:#475569;margin:0">The Logbook never takes payments. Your money goes straight to the department.</p>
</div></div></body></html>`;

export const GOLD = '#c8a02c';

export const variant = (productId: string, label: string, index: number, delta = '0.00') => ({
  id: `${productId}-v${index}`,
  productId,
  label,
  sku: null,
  priceDelta: delta,
  stockQuantity: null,
  isActive: true,
  sortOrder: index,
});

/** A catalog item as `/store/products` returns it. */
export const product = (id: string, name: string, price: string, extra: Record<string, unknown> = {}) => ({
  id,
  organizationId: 'org-1',
  name,
  sku: null as string | null,
  description: null as string | null,
  imageUrl: null as string | null,
  category: 'Apparel',
  inventoryItemId: null,
  price,
  cost: null as string | null,
  isTaxable: true,
  status: 'active',
  maxPerMember: null,
  trackStock: false,
  stockQuantity: null,
  requiresVariant: false,
  personalizationEnabled: false,
  personalizationRequired: false,
  personalizationLabel: null,
  personalizationMaxLength: 30,
  personalizationPrice: '0.00',
  personalizationThreadColor: 'gold',
  personalizationThreadColorHex: GOLD,
  personalizationMethod: 'embroidery',
  sortOrder: 0,
  internalNotes: null,
  hasImage: false,
  variants: [] as ReturnType<typeof variant>[],
  ...extra,
});

export type Product = ReturnType<typeof product>;

/** The same item as a member sees it in an open window. */
export const offer = (item: Product) => ({
  id: item.id,
  name: item.name,
  description: item.description,
  imageUrl: item.imageUrl,
  category: item.category,
  price: item.price,
  isTaxable: item.isTaxable,
  requiresVariant: item.requiresVariant,
  maxPerMember: item.maxPerMember,
  personalizationEnabled: item.personalizationEnabled,
  personalizationRequired: item.personalizationRequired,
  personalizationLabel: item.personalizationLabel,
  personalizationMaxLength: item.personalizationMaxLength,
  personalizationPrice: item.personalizationPrice,
  personalizationThreadColor: item.personalizationThreadColor,
  personalizationThreadColorHex: item.personalizationThreadColorHex,
  personalizationMethod: item.personalizationMethod,
  availableQuantity: null,
  stockAvailable: null,
  isAvailable: true,
  variants: item.variants.map((v) => ({
    id: v.id,
    label: v.label,
    price: (Number(item.price) + Number(v.priceDelta)).toFixed(2),
    availableQuantity: null,
    stockAvailable: null,
    isAvailable: true,
  })),
});

export const FALL_WINDOW = {
  id: 'win-fall27',
  name: 'Fall Apparel 2027',
  description: 'Job shirts, hoodies and coins. One vendor order when it closes.',
  opensAt: '2027-09-07T13:00:00Z',
  closesAt: '2027-09-21T04:59:00Z',
  expectedDeliveryDate: '2027-10-26',
  pickupInstructions: 'Pick up at the Station 1 office on drill night.',
};

/** What `/store/storefront` returns once the store is set up and a window is open. */
export const storefront = (products: Product[], extra: Record<string, unknown> = {}) => ({
  isEnabled: true,
  storeName: 'Department Store',
  tagline: 'Gear for the Oakville Fire Department',
  description: null,
  currency: 'USD',
  showOpenOrderBanner: true,
  termsText: null,
  allowPickup: true,
  allowShipping: true,
  pickupLocation: 'Station 1 office',
  shippingFlatRate: '9.00',
  taxRate: '0.0600',
  acceptedPaymentMethods: ['venmo', 'cash_app', 'zelle', 'check', 'cash'],
  paymentMethods: [
    { method: 'venmo', label: 'Venmo', handle: `@${VENMO}`, instructions: null },
    { method: 'cash_app', label: 'Cash App', handle: `$${CASHTAG}`, instructions: null },
    { method: 'zelle', label: 'Zelle', handle: ZELLE, instructions: null },
    { method: 'check', label: 'Check', handle: PAYEE, instructions: null },
    { method: 'cash', label: 'Cash', handle: null, instructions: 'Hand it to the quartermaster at drill.' },
  ],
  paymentInstructions: null,
  paymentPolicy: 'before_pickup',
  sendsOrderConfirmation: true,
  window: FALL_WINDOW,
  otherOpenWindows: [] as Record<string, unknown>[],
  products: products.map(offer),
  ...extra,
});

/**
 * A pay option as the backend builds it. The links point at an `.invalid`
 * host so nothing on screen leads anywhere real; the videos never follow them.
 */
export const payOption = (
  method: string,
  label: string,
  handle: string | null,
  prefillsReference: boolean,
  link = true
) => ({
  method,
  label,
  handle,
  paymentUrl: link ? `https://pay.example.invalid/${method}` : null,
  instructions: null as string | null,
  prefillsReference,
});

export const PAY_OPTIONS = [
  payOption('venmo', 'Venmo', `@${VENMO}`, true),
  payOption('cash_app', 'Cash App', `$${CASHTAG}`, false),
  payOption('zelle', 'Zelle', ZELLE, false, false),
  payOption('check', 'Check', PAYEE, false, false),
  { ...payOption('cash', 'Cash', null, false, false), instructions: 'Hand it to the quartermaster at drill.' },
];

export interface LineSpec {
  product: string;
  size?: string;
  name?: string;
  price: string;
  quantity?: number;
}

/** An order as the store API returns it; the money is worked out from the lines. */
export const order = (
  id: string,
  number: string,
  customer: string,
  lines: LineSpec[],
  extra: Record<string, unknown> = {}
) => {
  const subtotal = lines.reduce((sum, l) => sum + Number(l.price) * (l.quantity ?? 1), 0);
  const tax = Math.round(subtotal * 6) / 100;
  const total = subtotal + tax;
  const paid = Number((extra.amountPaid as string | undefined) ?? 0);
  const method = (extra.paymentMethod as string | undefined) ?? 'venmo';
  const lead = PAY_OPTIONS.find((o) => o.method === method) ?? PAY_OPTIONS[0];
  return {
    id,
    organizationId: 'org-1',
    windowId: FALL_WINDOW.id,
    windowName: FALL_WINDOW.name,
    userId: `u-${id}`,
    orderNumber: number,
    customerName: customer,
    customerEmail: `${customer.split(' ')[0]?.toLowerCase() ?? 'member'}@example.org`,
    customerPhone: null,
    status: 'awaiting_payment',
    paymentStatus: paid >= total ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
    paymentMethod: method,
    subtotal: subtotal.toFixed(2),
    taxAmount: tax.toFixed(2),
    shippingAmount: '0.00',
    discountAmount: '0.00',
    total: total.toFixed(2),
    amountPaid: paid.toFixed(2),
    balanceDue: Math.max(total - paid, 0).toFixed(2),
    overpaidAmount: null,
    paymentReference: null as string | null,
    paymentReportedAt: null as string | null,
    paidAt: null as string | null,
    fulfillmentMethod: 'pickup',
    shippingAddress: null,
    memberNotes: null,
    adminNotes: null,
    submittedAt: '2027-09-14T00:45:00Z',
    cancelledAt: null as string | null,
    cancellationReason: null as string | null,
    fulfilledAt: null,
    items: lines.map((l, i) => ({
      id: `${id}-line-${i}`,
      productId: null,
      variantId: null,
      productName: l.product,
      variantLabel: l.size ?? null,
      sku: null,
      personalizationText: l.name ?? null,
      personalizationThreadColor: l.name ? 'gold' : null,
      personalizationThreadColorHex: l.name ? GOLD : null,
      personalizationMethod: l.name ? 'embroidery' : null,
      unitPrice: l.price,
      quantity: l.quantity ?? 1,
      lineTotal: (Number(l.price) * (l.quantity ?? 1)).toFixed(2),
      fulfilledQuantity: 0,
    })),
    events: [] as Record<string, unknown>[],
    paymentInstructions: {
      method,
      label: lead?.label,
      paymentUrl: lead?.paymentUrl ?? null,
      handle: lead?.handle ?? null,
      instructions: null,
      reference: number,
      amountDue: Math.max(total - paid, 0).toFixed(2),
      options: [lead, ...PAY_OPTIONS.filter((o) => o.method !== method)],
    },
    createdAt: '2027-09-14T00:45:00Z',
    updatedAt: '2027-09-14T00:45:00Z',
    ...extra,
  };
};

export type Order = ReturnType<typeof order>;
