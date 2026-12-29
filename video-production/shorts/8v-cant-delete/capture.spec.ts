import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8V — "Can't Delete This Member? Here's Why".
 *
 * On a phone, as a membership officer: Members → Filter by status → Dropped
 * (the roster opens on current members only) → Remove Chris Navarro →
 * Permanently Delete, whose preview lists what would go with him; the name
 * typed and Permanently Delete sent (`DELETE /users/{id}?hard=true`,
 * asserted), refused with the backend's own
 * 409 wording. Then his profile → Anonymize member → the name typed →
 * Anonymize (`POST /users/{id}/anonymize`, asserted).
 *
 * The script says the refusal names budgets and purchase requests; the
 * backend's message is general ("owns records that must retain an owner"), so
 * the narration gives a purchase request as an example, which is the case the
 * deletion service's own docstring uses. Every name is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const NOW = zoned(zoneDay(0), 10, 0);
const CHRIS = 'member-chris';
const REFUSAL =
  'This member owns records that must retain an owner, so they cannot be permanently deleted. Archive the member ' +
  'instead, then anonymize them from their profile to remove their personal information while keeping those ' +
  'records intact.';

const state = { hardDelete: null as string | null, anonymized: false };

const person = (id: string, first: string, last: string, number: string, rank: string, status: string) => ({
  id,
  organization_id: 'org-1',
  username: `${first[0] ?? ''}${last}`.toLowerCase(),
  email: null,
  first_name: first,
  last_name: last,
  preferred_name: null,
  full_name: `${first} ${last}`,
  display_name: `${first} ${last}`,
  membership_number: number,
  rank,
  station: 'Station 1',
  status,
  is_active: true,
  member_class: 'operational',
  membership_type: 'active',
  member_status: 'regular',
  hire_date: '2014-03-05',
  photo_url: null,
  roles: [],
  emergency_contacts: [],
});

const members = () => [
  person('member-pat', 'Pat', 'Morgan', '001', 'fire_chief', 'active'),
  person('member-dana', 'Dana', 'Smith', '014', 'captain', 'active'),
  person(CHRIS, 'Chris', 'Navarro', '052', 'firefighter', 'dropped_voluntary'),
  person('member-riya', 'Riya', 'Patel', '031', 'engineer', 'active'),
];

const impact = {
  user_id: CHRIS,
  full_name: 'Chris Navarro',
  display_name: 'Chris Navarro',
  status: 'dropped_voluntary',
  training_records: 41,
  inventory_items: 0,
  checked_out_items: 0,
  documents: 3,
  removed_records: [
    { table: 'training_records', label: 'Training records', count: 41 },
    { table: 'shift_assignments', label: 'Shift assignments', count: 118 },
    { table: 'event_attendance', label: 'Event attendance', count: 64 },
    { table: 'notifications', label: 'Notifications', count: 27 },
  ],
  total_records: 250,
};

async function mockMembers(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, members())
  );
  await page.route('**/api/v1/users/*/with-roles**', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').slice(-2)[0];
    return json(route, members().find((m) => m.id === id) ?? members()[0]);
  });
  await page.route(`**/api/v1/users/${CHRIS}/deletion-impact`, (route) => json(route, impact));
  await page.route(
    (url) => url.pathname === `/api/v1/users/${CHRIS}`,
    (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      state.hardDelete = new URL(route.request().url()).searchParams.get('hard');
      return json(route, { detail: REFUSAL }, 409);
    }
  );
  await page.route(`**/api/v1/users/${CHRIS}/anonymize`, (route) => {
    state.anonymized = true;
    return json(route, { user_id: CHRIS, anonymized_at: NOW.toISOString() });
  });
  await page.route('**/api/v1/users/*/service-history**', (route) =>
    json(route, {
      user_id: CHRIS,
      hire_date: '2014-03-05',
      periods: [],
      credited_days: 0,
      credited_years: 0,
      prior_days: 0,
      effective_service_start: null,
      is_recorded: false,
      is_estimated: true,
      default_rejoin_credit: 'continue',
    })
  );
  await page.route('**/api/v1/users/membership-tiers/names**', (route) => json(route, { tiers: [] }));
  await page.route('**/api/v1/users/*/supervisor**', (route) =>
    json(route, { member_id: CHRIS, current: null, history: [] })
  );
  await page.route('**/api/v1/users/*/leaves-of-absence**', (route) => json(route, []));
  await page.route('**/api/v1/training/records**', (route) => json(route, []));
  await page.route('**/api/v1/users/*/qualifications**', (route) => json(route, []));
  // The profile asks for the member's event attendance requirements (#5474);
  // this department sets none.
  await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
}

const seen = (l: Locator) => l.locator('visible=true').first();

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8v-cant-delete', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: ['members.view', 'members.manage', 'users.view', 'users.delete'] });
  await mockMembers(page);
  await prepare(page);

  await page.goto('/members');
  await choose(page, seen(page.getByRole('combobox', { name: 'Filter by status' })), 'dropped');
  await seen(page.getByRole('link', { name: 'Chris Navarro' })).waitFor();
  await settle(page);
  const remove = seen(page.getByRole('button', { name: 'Remove Chris Navarro' }));
  await centre(page, remove);

  const dialog = page.getByRole('dialog');
  await recordShots(page, '8v-cant-delete', async (shot) => {
    await shot('try', async () => {
      await page.waitForTimeout(1000);
      await tap(page, remove);
      await tap(page, dialog.getByRole('tab', { name: 'Permanently Delete' }));
      const list = dialog.getByRole('list', { name: 'Records permanently deleted' });
      await list.waitFor();
      await centre(page, list);
      await page.waitForTimeout(1800);
      const confirm = dialog.locator('#confirm-delete-name');
      await centre(page, confirm);
      await tap(page, confirm);
      await confirm.pressSequentially('Chris Navarro', { delay: 60 });
      await page.waitForTimeout(300);
    });
    await shot('refused', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Permanently Delete' }).last());
      const message = seen(page.getByText(/must retain an owner/));
      await message.waitFor();
      if (state.hardDelete !== 'true') throw new Error(`the permanent delete was not sent: ${state.hardDelete}`);
      await centre(page, message);
      await page.waitForTimeout(6000);
      await offCamera(async () => {
        await page.goto(`/members/${CHRIS}?tab=membership`);
        await seen(page.getByRole('button', { name: 'Anonymize member' })).waitFor();
        await settle(page);
        await centre(page, seen(page.getByRole('button', { name: 'Anonymize member' })));
      });
    });
    await shot('anonymize', async () => {
      await page.waitForTimeout(1500);
      await tap(page, seen(page.getByRole('button', { name: 'Anonymize member' })));
      await dialog.getByText('Name, email, phone numbers and address').waitFor();
      await page.waitForTimeout(2500);
    });
    await shot('done', async () => {
      const kept = dialog.getByText(/Former Member/);
      await centre(page, kept);
      await page.waitForTimeout(1500);
      const confirm = dialog.locator('#anonymize-member-confirm');
      await centre(page, confirm);
      await tap(page, confirm);
      await confirm.pressSequentially('Chris Navarro', { delay: 60 });
      await tap(page, dialog.getByRole('button', { name: 'Anonymize', exact: true }));
      await seen(page.getByText("Chris Navarro's personal information has been removed")).waitFor();
      if (!state.anonymized) throw new Error('the member was not anonymized');
      await page.waitForTimeout(2000);
    });
  });
});
