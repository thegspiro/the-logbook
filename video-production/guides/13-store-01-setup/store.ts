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
