import { test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8BK — "You'll Hear Back About Your Gear Request".
 *
 * On a phone: My Issued Gear → Request Equipment for a pair of gloves in a
 * size the department does not stock, the quartermaster's Gear Requests →
 * Review → Decline with a note, the bell notice the decline sends, and the
 * note on the member's own request under My Requests.
 *
 * One request record is shared by every mock, so the review the quartermaster
 * submits is what the bell and My Requests then report. The bell notice is
 * worded as `equipment_request_notifications.build_notice` words a decline:
 * subject "Your equipment request was declined: <item>", and the message
 * followed by "Note: <note>".
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const daysAgo = (d: number) => hoursAgo(d * 24);

const ITEM = 'Structural Firefighting Gloves';
const NOTE = 'We don’t stock XS. A pair is on order and should be in by the 20th; I’ll text you when it lands.';
const REQUESTER = `${TEST_USER.first_name} ${TEST_USER.last_name}`;

const CATALOG = {
  categories: [
    { id: 'cat-ppe', name: 'PPE' },
    { id: 'cat-uniform', name: 'Uniform' },
  ],
  products: [
    {
      key: 'p-gloves',
      name: ITEM,
      category_id: 'cat-ppe',
      category_name: 'PPE',
      tracking_type: 'pool',
      has_sizes: true,
      size_field: 'gloves',
      member_size: 'XS',
      suggested_size: null,
      total_available: 14,
      variants: [
        { item_id: 'i-glove-s', size: 'S', size_label: 'S', available: 3 },
        { item_id: 'i-glove-m', size: 'M', size_label: 'M', available: 5 },
        { item_id: 'i-glove-l', size: 'L', size_label: 'L', available: 4 },
        { item_id: 'i-glove-xl', size: 'XL', size_label: 'XL', available: 2 },
      ],
    },
    {
      key: 'p-hood',
      name: 'Particulate Hood',
      category_id: 'cat-ppe',
      category_name: 'PPE',
      tracking_type: 'pool',
      has_sizes: false,
      total_available: 9,
      variants: [{ item_id: 'i-hood', available: 9 }],
    },
    {
      key: 'p-tshirt',
      name: 'Station T-Shirt',
      category_id: 'cat-uniform',
      category_name: 'Uniform',
      tracking_type: 'pool',
      has_sizes: true,
      size_field: 'shirt',
      member_size: 'S',
      suggested_size: 'S',
      total_available: 22,
      variants: [
        { item_id: 'i-tee-s', size: 'S', size_label: 'S', available: 6 },
        { item_id: 'i-tee-m', size: 'M', size_label: 'M', available: 8 },
        { item_id: 'i-tee-l', size: 'L', size_label: 'L', available: 8 },
      ],
    },
  ],
};

const INVENTORY = {
  permanent_assignments: [
    {
      assignment_id: 'a-1',
      item_id: 'g-coat',
      item_name: 'Turnout Coat',
      serial_number: 'TC-2291',
      condition: 'good',
      assigned_date: daysAgo(400),
      category_name: 'PPE',
    },
    {
      assignment_id: 'a-2',
      item_id: 'g-helmet',
      item_name: 'Structural Helmet',
      asset_tag: 'HLM-0417',
      condition: 'good',
      assigned_date: daysAgo(400),
      category_name: 'PPE',
    },
  ],
  active_checkouts: [],
  issued_items: [
    {
      issuance_id: 'iss-1',
      item_id: 'i-tee-s',
      item_name: 'Station T-Shirt',
      quantity_issued: 2,
      issued_at: daysAgo(90),
      size: 'S',
      category_name: 'Uniform',
    },
  ],
};

// An older request, settled long ago, so the list is not a single row.
const EARLIER = {
  id: 'req-earlier',
  requester_id: TEST_USER.id,
  requester_name: REQUESTER,
  item_name: 'Station T-Shirt',
  category_name: 'Uniform',
  quantity: 2,
  request_type: 'new_issue',
  requested_duration: 'ongoing',
  requested_size: 'S',
  priority: 'normal',
  status: 'fulfilled',
  fulfillment_type: 'issuance',
  created_at: daysAgo(92),
  updated_at: daysAgo(90),
};

let request: Record<string, unknown> | null = null;

function requests(status: string | null): Record<string, unknown>[] {
  const all = [...(request ? [request] : []), EARLIER];
  return status ? all.filter((r) => r.status === status) : all;
}

function notices() {
  if (request?.status !== 'denied') return [];
  return [
    {
      id: 'n-gear',
      subject: `Your equipment request was declined: ${ITEM}`,
      message: `The quartermaster declined your request for ${ITEM}. Note: ${NOTE}`,
      category: 'inventory',
      read: false,
      pinned: false,
      sent_at: hoursAgo(0.05),
      created_at: hoursAgo(0.05),
      action_url: '/inventory/my-equipment',
    },
  ];
}

async function mockGear(page: Page) {
  await page.route('**/api/v1/inventory/users/*/inventory**', (route) => json(route, INVENTORY));
  await page.route('**/api/v1/inventory/return-requests**', (route) => json(route, []));
  await page.route('**/api/v1/inventory/requestable-catalog**', (route) => json(route, CATALOG));
  await page.route(
    (url) => url.pathname === '/api/v1/inventory/requests',
    async (route) => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON() as Record<string, unknown>;
        request = {
          id: 'req-gloves',
          requester_id: TEST_USER.id,
          requester_name: REQUESTER,
          item_name: body.item_name,
          item_id: body.item_id,
          category_id: body.category_id,
          category_name: 'PPE',
          quantity: body.quantity ?? 1,
          request_type: 'new_issue',
          requested_duration: body.requested_duration,
          requested_size: body.requested_size,
          priority: 'normal',
          reason: body.reason,
          status: 'pending',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        return json(route, { id: 'req-gloves', item_name: body.item_name, status: 'pending', message: 'ok' }, 201);
      }
      const status = new URL(req.url()).searchParams.get('status');
      const list = requests(status);
      return json(route, { requests: list, total: list.length, skip: 0, limit: 25 });
    }
  );
  await page.route('**/api/v1/inventory/requests/*/review', async (route) => {
    const body = route.request().postDataJSON() as { status: string; review_notes?: string };
    if (request) {
      request = {
        ...request,
        status: body.status,
        review_notes: body.review_notes,
        reviewer_name: 'Lt. Sam Ortiz',
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
    }
    return json(route, { id: 'req-gloves', status: body.status, message: 'ok' });
  });
  await page.route('**/api/v1/notifications/my?**', (route) => {
    const logs = notices();
    return json(route, { logs, total: logs.length, skip: 0, limit: 10 });
  });
  await page.route('**/api/v1/notifications/my/unread-count**', (route) =>
    json(route, { unread_count: notices().length })
  );
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) =>
    json(route, { categories: notices().length ? { inventory: 1 } : {} })
  );
}

async function goInApp(page: Page, path: string) {
  // An in-app navigation, as a link would make; page.goto reloads the app
  // and flashes its loading screen.
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE });

test('capture 8bk-gear-request', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  // The quartermaster's half needs inventory.manage; one account plays both
  // sides, which the mocks cannot tell apart anyway.
  await signIn(page, { permissions: ['inventory.view', 'inventory.manage'] });
  await mockGear(page);
  await page.goto('/inventory/my-equipment');
  await settle(page);

  const main = page.getByRole('main');
  const seen = (loc: Locator) => loc.locator('visible=true').first();

  await recordShots(page, '8bk-gear-request', async (shot) => {
    await shot('hook', async () => {
      await seen(main.getByText('Turnout Coat')).waitFor();
      await page.waitForTimeout(600);
    });
    await shot('ask', async () => {
      await tap(page, seen(main.getByRole('button', { name: 'Request Equipment' })));
      const dialog = page.getByRole('dialog');
      await tap(page, dialog.getByRole('button', { name: new RegExp(ITEM) }));
      const xs = dialog.getByRole('button', { name: /^XS,/ });
      await xs.waitFor();
      for (let attempt = 0; attempt < 3 && (await xs.getAttribute('aria-pressed')) !== 'true'; attempt += 1) {
        await tap(page, xs);
        await page.waitForTimeout(500);
      }
      const reason = dialog.getByLabel('Reason');
      await reason.scrollIntoViewIfNeeded();
      await reason.pressSequentially('Mine are torn at the palm.', { delay: 35 });
      await page.waitForTimeout(400);
      await tap(page, dialog.getByRole('button', { name: 'Submit Request' }));
      await page.getByText('Request sent to the quartermaster for review').waitFor();
      await page.waitForTimeout(900);
    });
    await shot('review', async () => {
      await goInApp(page, '/inventory/admin/requests');
      await tap(page, seen(main.getByRole('button', { name: new RegExp(`^Review ${ITEM}`) })));
      const notes = page.getByLabel('Review Notes (optional)');
      await notes.waitFor();
      await notes.scrollIntoViewIfNeeded();
      await notes.pressSequentially(NOTE, { delay: 12 });
      await page.waitForTimeout(400);
      await tap(page, page.getByRole('button', { name: 'Decline', exact: true }));
      await page.getByText('Request declined').waitFor();
      await page.waitForTimeout(600);
    });
    await shot('bell', async () => {
      await goInApp(page, '/notifications?tab=inbox');
      const notice = seen(main.getByRole('button', { name: new RegExp(`^Your equipment request was declined`) }));
      for (let attempt = 0; attempt < 3 && (await notice.getAttribute('aria-expanded')) !== 'true'; attempt += 1) {
        await tap(page, notice);
        await page.waitForTimeout(700);
      }
      await centre(page, seen(main.getByText(/^The quartermaster declined your request/)));
    });
    await shot('requests', async () => {
      await goInApp(page, '/inventory/my-equipment');
      await tap(page, seen(main.getByRole('button', { name: 'My Requests' })));
      await centre(page, seen(main.getByText(/^Quartermaster: /)));
    });
    await shot('outro', async () => {
      await page.waitForTimeout(400);
    });
  });
});
