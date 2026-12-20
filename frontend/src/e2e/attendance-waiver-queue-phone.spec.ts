import { expect, test } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';

/**
 * The waiver-request queue's rows, on a phone.
 *
 * A row holds the member's name, the session and when they asked, then its
 * badges and a chevron. The badges sat beside the text in a row that could
 * not wrap, so a request with "Waiting on member" or "Session moved: member
 * to confirm" beside "Pending" squeezed the text to a word or two a line.
 * jsdom does no layout, so this is checked in a browser.
 */

const BASE = '/api/v1/training/waivers/requests';
const STAMP = '2026-12-10T15:00:00Z';

const request = {
  id: 'twr-phone-1',
  organization_id: 'org-1',
  workflow: 'training_session',
  event_id: 'evt-ladder',
  event_title: 'Ladder Operations Drill',
  event_start: '2026-12-22T23:00:00Z',
  session_date: '2026-12-22',
  user_id: 'user-riley',
  member_name: 'Riley Okafor',
  series_batch_id: null,
  category: 'Work',
  reason: 'Working a double that night.',
  status: 'pending',
  submitted_at: STAMP,
  decided_at: null,
  decided_by: null,
  decided_by_name: null,
  chief_override: false,
  expires_at: '2026-12-30T05:00:00Z',
  info_requested_at: '2026-12-11T15:00:00Z',
  reconfirm_requested_at: '2026-12-12T15:00:00Z',
  can_withdraw: false,
  can_confirm: false,
  can_respond: false,
  can_request_info: false,
  can_decide: true,
  can_override: false,
  can_attach: false,
  can_remove_attachment: false,
  attachments: [],
  actions: [],
};

test.use({ viewport: { width: 390, height: 844 } });

test('a waiting request keeps a readable row on a phone', async ({ page }) => {
  await signIn(page, { permissions: [...TEST_USER.permissions, 'training.view'] });
  await page.route('**/api/v1/organization/modules', (route) =>
    route.fulfill(json({ configured: true, enabled_modules: ['training'], module_settings: {} }))
  );
  await page.route(
    (url) => url.pathname === BASE || url.pathname.startsWith(`${BASE}/`),
    (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/attention')) return route.fulfill(json({ decides: true, pending: 1 }));
      if (url.pathname === BASE) {
        const items = url.searchParams.get('state') === 'decided' ? [] : [request];
        return route.fulfill(json({ items, total: items.length, skip: 0, limit: 50 }));
      }
      return route.fulfill(json({ detail: 'Not found' }, 404));
    }
  );

  await page.goto('/attendance-waivers');
  const row = page.getByRole('link', { name: /Riley Okafor/ });
  await expect(row).toBeVisible();

  // Squeezed beside the badges, the text column shrank to nothing in
  // Chromium and to a word a line in WebKit. It should take the row's width.
  const rowBox = await row.boundingBox();
  const session = await row.getByText(/^Ladder Operations Drill/).boundingBox();
  expect(session?.width ?? 0).toBeGreaterThan((rowBox?.width ?? Infinity) * 0.6);
  // One line of text is about 20px tall; let the session line wrap once.
  expect(session?.height ?? Infinity).toBeLessThan(45);
  // The badges go under the text rather than beside it.
  const badge = await row.getByText('Waiting on member', { exact: true }).boundingBox();
  expect(badge?.y ?? 0).toBeGreaterThan((session?.y ?? 0) + (session?.height ?? 0) - 1);
});
