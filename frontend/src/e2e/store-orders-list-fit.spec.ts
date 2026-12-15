import { expect, test } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';
import { TABLE_FIT_VIEWPORTS } from './tableFit';

// An order row on the store's admin Orders tab holds a checkbox, the order
// number and member, two status badges, Mark paid and Manage. On a phone the
// badges and buttons kept their row and squeezed the order line to ~80px, so
// "ORD-2027-0045" broke over three lines and the date over six.
const ORDER_NUMBER = 'ORD-2026-0045';

const order = {
  id: 'o45',
  organizationId: 'org1',
  orderNumber: ORDER_NUMBER,
  customerName: 'Riley Chen',
  windowName: 'Fall 2026 Order Window',
  status: 'ready_for_pickup',
  paymentStatus: 'unpaid',
  paymentMethod: 'venmo',
  subtotal: '42.40',
  taxAmount: '0.00',
  shippingAmount: '0.00',
  discountAmount: '0.00',
  total: '42.40',
  amountPaid: '0.00',
  balanceDue: '42.40',
  fulfillmentMethod: 'pickup',
  submittedAt: '2026-09-15T12:10:00Z',
  items: [],
  events: [],
};

test.describe('Store admin order rows keep the order line readable', () => {
  for (const viewport of [{ name: 'iPhone 390x844', width: 390, height: 844 }, ...TABLE_FIT_VIEWPORTS]) {
    test(`/inventory/admin/store?tab=orders — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await signIn(page, { permissions: [...TEST_USER.permissions, 'storefront.view', 'storefront.manage'] });
      await page.route('**/api/v1/store/windows**', (route) => route.fulfill(json([])));
      await page.route(
        (url) => url.pathname === '/api/v1/store/orders',
        (route) => route.fulfill(json({ items: [order], total: 1, page: 1, pageSize: 25 }))
      );
      await page.goto('/inventory/admin/store?tab=orders');

      const manage = page.getByRole('button', { name: `Manage ${ORDER_NUMBER}` });
      await expect(manage).toBeVisible();
      const row = page.locator('li').filter({ has: manage });

      // Each line box an order number's characters land on gives the range
      // its own rect; one distinct top means it was not broken.
      const lines = await row.evaluate((li, number) => {
        const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = (node.textContent ?? '').indexOf(number);
          if (at < 0) continue;
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + number.length);
          return new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size;
        }
        return 0;
      }, ORDER_NUMBER);
      expect(lines, `lines "${ORDER_NUMBER}" is broken over`).toBe(1);
    });
  }
});
