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
