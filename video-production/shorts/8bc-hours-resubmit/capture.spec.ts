import { test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8BC — "Hours Sent Back? Fix and Resubmit".
 *
 * My Admin Hours on a phone. One manual entry was rejected with a reason, one
 * is pending, one came from event attendance, and one is approved. The edit
 * and withdraw endpoints are mocked and change the entries in memory the way
 * `AdminHoursService.edit_own_entry` and `withdraw_own_entry` do: a resubmit
 * returns the entry to pending and clears the reason; a withdrawal keeps the
 * row, marked withdrawn. The admin-hours schemas serialize camelCase.
 */

const ME = TEST_USER.id;
const DAY = 86_400_000;
const today = zoneDay(0);
const at = (daysAgo: number, hour: number, minute = 0) =>
  zoned(new Date(today.getTime() - daysAgo * DAY), hour, minute).toISOString();

const CATEGORIES = [
  { id: 'cat-maint', name: 'Station Maintenance', color: '#2563EB' },
  { id: 'cat-pubed', name: 'Public Education', color: '#16A34A' },
  { id: 'cat-committee', name: 'Training Committee', color: '#9333EA' },
].map((c, i) => ({
  ...c,
  organizationId: 'org-1',
  description: null,
  requireApproval: true,
  autoApproveUnderHours: null,
  maxHoursPerSession: 12,
  isActive: true,
  sortOrder: i,
  createdAt: '2026-01-05T12:00:00Z',
  updatedAt: '2026-01-05T12:00:00Z',
}));

type Entry = Record<string, unknown> & {
  id: string;
  status: string;
  clockInAt: string;
  clockOutAt: string | null;
  durationMinutes: number | null;
  rejectionReason: string | null;
};

function entry(
  id: string,
  categoryIndex: number,
  start: string,
  end: string,
  extra: Partial<Entry> & { status: string }
): Entry {
  const category = CATEGORIES[categoryIndex] ?? CATEGORIES[0]!;
  return {
    id,
    organizationId: 'org-1',
    userId: ME,
    categoryId: category.id,
    clockInAt: start,
    clockOutAt: end,
    durationMinutes: Math.round((Date.parse(end) - Date.parse(start)) / 60_000),
    description: null,
    entryMethod: 'manual',
    approvedBy: null,
    approvedAt: null,
    rejectionReason: null,
    sourceEventId: null,
    sourceRsvpId: null,
    createdAt: start,
    updatedAt: start,
    categoryName: category.name,
    categoryColor: category.color,
    userName: 'Alex Tester',
    approverName: null,
    sourceEventName: null,
    ...extra,
  };
}

const entries: Entry[] = [
  entry('e-rejected', 0, at(2, 18), at(2, 23), {
    status: 'rejected',
    description: 'Truck bay floor and hose rack',
    rejectionReason: 'The bay was locked by 9 PM, so the end time looks wrong. Please correct it.',
    approvedBy: 'u-brooks',
    approvedAt: at(1, 9),
    approverName: 'Lt. Taylor Brooks',
  }),
  entry('e-pending', 1, at(1, 10), at(1, 11, 30), {
    status: 'pending',
    description: 'Fire safety talk at the library',
  }),
  entry('e-event', 2, at(4, 19), at(4, 21), {
    status: 'pending',
    entryMethod: 'event_attendance',
    sourceEventId: 'evt-committee',
    sourceEventName: 'Training Committee Meeting',
  }),
  entry('e-approved', 0, at(9, 9), at(9, 11), {
    status: 'approved',
    description: 'SCBA cylinder inventory',
    approvedBy: 'u-brooks',
    approvedAt: at(8, 8),
    approverName: 'Lt. Taylor Brooks',
  }),
];

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

function summary() {
  const counted = entries.filter((e) => e.status === 'approved' || e.status === 'pending');
  const hours = (list: Entry[]) => list.reduce((sum, e) => sum + (e.durationMinutes ?? 0), 0) / 60;
  const approved = counted.filter((e) => e.status === 'approved');
  const pending = counted.filter((e) => e.status === 'pending');
  return {
    totalHours: hours(counted),
    totalEntries: counted.length,
    approvedHours: hours(approved),
    approvedEntries: approved.length,
    pendingHours: hours(pending),
    pendingEntries: pending.length,
    byCategory: [],
    periodStart: null,
    periodEnd: null,
  };
}

async function mockAdminHours(page: Page) {
  await page.route('**/api/v1/admin-hours/categories**', (route) => json(route, CATEGORIES));
  await page.route('**/api/v1/admin-hours/active**', (route) => json(route, null));
  await page.route('**/api/v1/admin-hours/summary**', (route) => json(route, summary()));
  await page.route('**/api/v1/admin-hours/compliance/**', (route) => json(route, []));
  await page.route('**/api/v1/admin-hours/entries/my**', (route) =>
    json(route, { entries, total: entries.length, skip: 0, limit: 25 })
  );
  await page.route('**/api/v1/admin-hours/entries/my/*', (route) => {
    const req = route.request();
    if (req.method() !== 'PATCH') return route.fallback();
    const id = new URL(req.url()).pathname.split('/').at(-1) ?? '';
    const target = entries.find((e) => e.id === id);
    if (!target) return json(route, { detail: 'Entry not found' }, 404);
    const body = (req.postDataJSON() ?? {}) as { clock_in_at?: string; clock_out_at?: string; description?: string };
    if (body.clock_in_at) target.clockInAt = body.clock_in_at;
    if (body.clock_out_at) target.clockOutAt = body.clock_out_at;
    if (body.description !== undefined) target.description = body.description || null;
    target.durationMinutes = Math.round((Date.parse(target.clockOutAt ?? '') - Date.parse(target.clockInAt)) / 60_000);
    if (target.status === 'rejected') {
      Object.assign(target, {
        status: 'pending',
        approvedBy: null,
        approvedAt: null,
        approverName: null,
        rejectionReason: null,
      });
    }
    return json(route, target);
  });
  await page.route('**/api/v1/admin-hours/entries/my/*/withdraw', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2) ?? '';
    const target = entries.find((e) => e.id === id);
    if (!target) return json(route, { detail: 'Entry not found' }, 404);
    target.status = 'withdrawn';
    return json(route, target);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8bc-hours-resubmit', async ({ page }) => {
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
  await signIn(page);
  await mockAdminHours(page);
  await page.goto('/admin-hours');
  await settle(page);

  const main = page.getByRole('main');
  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const list = main.getByRole('list', { name: 'My hours entries' });
  const row = (text: string) => list.getByRole('listitem').filter({ hasText: text });

  await recordShots(page, '8bc-hours-resubmit', async (shot) => {
    await shot('hook', async () => {
      await seen(main.getByRole('heading', { name: 'My Admin Hours' })).waitFor();
      await page.waitForTimeout(600);
    });
    await shot('reason', async () => {
      await centre(page, seen(row('Truck bay floor').getByText(/^Rejected:/)));
    });
    await shot('edit', async () => {
      await tap(page, seen(row('Truck bay floor').getByRole('button', { name: /^Edit Station Maintenance/ })));
      await centre(page, seen(main.getByText('Returned with:')));
    });
    await shot('fix', async () => {
      const form = main.getByRole('form', { name: 'Edit entry' });
      const two = seen(form.getByRole('button', { name: '2 hours', exact: true }));
      await centre(page, two);
      await tap(page, two);
      await seen(form.getByText('2h 0m', { exact: true })).waitFor();
      await page.waitForTimeout(400);
    });
    await shot('resubmit', async () => {
      const resubmit = seen(main.getByRole('button', { name: 'Resubmit', exact: true }));
      await centre(page, resubmit);
      await tap(page, resubmit);
      await seen(page.getByText('Entry resubmitted for review')).waitFor();
      await centre(page, seen(row('Truck bay floor')));
    });
    await shot('withdraw', async () => {
      const library = row('Fire safety talk');
      await centre(page, seen(library));
      await tap(page, seen(library.getByRole('button', { name: /^Withdraw Public Education/ })));
      await seen(page.getByRole('dialog').getByText('Withdraw these hours?')).waitFor();
    });
    await shot('withdrawn', async () => {
      await tap(page, seen(page.getByRole('dialog').getByRole('button', { name: 'Withdraw', exact: true })));
      await seen(page.getByText('Entry withdrawn')).waitFor();
      await seen(row('Fire safety talk').getByText('Withdrawn', { exact: true })).waitFor();
      await centre(page, seen(row('Fire safety talk')));
    });
    await shot('event', async () => {
      await centre(page, seen(row('Training Committee')));
    });
    await shot('outro', async () => {
      await page.waitForTimeout(400);
    });
  });
});
