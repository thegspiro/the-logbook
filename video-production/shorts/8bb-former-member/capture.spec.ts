import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8BB — "Bring a Former Member Back".
 *
 * On a phone, as a membership officer: Members → Filter by status → Archived
 * lists Chris Navarro, who left in 2021. Reactivate opens the dialog, whose
 * choices come from Chris's service history (`default_rejoin_credit` marks the
 * department default). A return date on the first of the month, Continue prior
 * service, Reactivate: the POST carries both (asserted).
 *
 * The service history mock then answers as the backend does after a
 * continued rejoin: a second stint from the return date, and credited service
 * that counts both stints but not the years between. The profile is opened off
 * camera. Every name and date is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const DAY = 86_400_000;
const NOW = zoned(zoneDay(0), 10, 0);
const TODAY = zoneDay(0);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const RETURN = iso(new Date(Date.UTC(TODAY.getUTCFullYear(), TODAY.getUTCMonth(), 1)));
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;

const CHRIS = 'member-chris';
const HIRED = '2012-03-05';
const LEFT = '2021-06-30';

let reactivated: Record<string, unknown> | null = null;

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
  is_active: status !== 'archived',
  member_class: 'operational',
  membership_type: 'active',
  member_status: 'regular',
  hire_date: id === CHRIS ? HIRED : '2016-04-11',
  photo_url: null,
  roles: [],
  emergency_contacts: [],
});

const members = () => [
  person('member-pat', 'Pat', 'Morgan', '001', 'fire_chief', 'active'),
  person('member-dana', 'Dana', 'Smith', '014', 'captain', 'active'),
  person(CHRIS, 'Chris', 'Navarro', '052', 'firefighter', reactivated ? 'active' : 'archived'),
  person('member-riya', 'Riya', 'Patel', '031', 'engineer', 'active'),
  person('member-sam', 'Sam', 'Okafor', '066', 'firefighter', 'archived'),
];

const history = () => {
  const first = {
    id: 'stint-1',
    start_date: HIRED,
    start_is_hire_date: true,
    end_date: LEFT,
    separation_status: 'dropped_voluntary',
    counts_toward_service: true,
    notes: 'Moved out of the district',
    days: days(HIRED, LEFT),
  };
  if (!reactivated) {
    return {
      user_id: CHRIS,
      hire_date: HIRED,
      periods: [first],
      credited_days: first.days,
      credited_years: Math.round((first.days / 365.25) * 10) / 10,
      prior_days: 0,
      effective_service_start: null,
      is_recorded: true,
      is_estimated: false,
      default_rejoin_credit: 'continue',
    };
  }
  const second = {
    id: 'stint-2',
    start_date: RETURN,
    start_is_hire_date: false,
    end_date: null,
    separation_status: null,
    counts_toward_service: true,
    notes: null,
    days: days(RETURN, iso(TODAY)),
  };
  const credited = first.days + second.days;
  return {
    user_id: CHRIS,
    hire_date: HIRED,
    periods: [first, second],
    credited_days: credited,
    credited_years: Math.round((credited / 365.25) * 10) / 10,
    prior_days: 0,
    // Continue: the service clock reads as if the time away never happened.
    effective_service_start: iso(new Date(TODAY.getTime() - (credited - 1) * DAY)),
    is_recorded: true,
    is_estimated: false,
    default_rejoin_credit: 'continue',
  };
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
  await page.route('**/api/v1/users/*/service-history**', (route) => json(route, history()));
  await page.route(`**/api/v1/users/${CHRIS}/reactivate`, (route) => {
    reactivated = route.request().postDataJSON() as Record<string, unknown>;
    return json(route, {
      user_id: CHRIS,
      member_name: 'Chris Navarro',
      previous_status: 'archived',
      new_status: 'active',
      reactivated_at: NOW.toISOString(),
      reason: '',
      service_credit: reactivated['service_credit'],
    });
  });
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

test('capture 8bb-former-member', async ({ page }) => {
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
  await signIn(page, { permissions: ['members.view', 'members.manage', 'users.view'] });
  await mockMembers(page);
  await prepare(page);

  await page.goto('/members');
  const filter = seen(page.getByLabel('Filter by status'));
  await filter.waitFor();
  await seen(page.getByRole('link', { name: 'Pat Morgan' })).waitFor();
  await settle(page);

  await recordShots(page, '8bb-former-member', async (shot) => {
    await shot('archived', async () => {
      await centre(page, filter);
      await page.waitForTimeout(800);
      await filter.selectOption('archived');
      await seen(page.getByRole('link', { name: 'Chris Navarro' })).waitFor();
      await page.waitForTimeout(600);
      await centre(page, seen(page.getByRole('link', { name: 'Chris Navarro' })));
      await page.waitForTimeout(2000);
    });
    const dialog = page.getByRole('dialog');
    await shot('reactivate', async () => {
      const button = seen(page.getByRole('button', { name: 'Reactivate Chris Navarro' }));
      await centre(page, button);
      await tap(page, button);
      await dialog.getByText('Continue prior service').waitFor();
      await page.waitForTimeout(3500);
    });
    await shot('credit', async () => {
      const restart = dialog.getByText(/Restart at zero/);
      await centre(page, restart);
      await page.waitForTimeout(3500);
      const date = dialog.locator('#rejoin-date');
      await centre(page, date);
      await date.fill(RETURN);
      await page.waitForTimeout(1500);
      await tap(page, dialog.getByRole('button', { name: 'Reactivate', exact: true }));
      await seen(page.getByText('Chris Navarro has been reactivated')).waitFor();
      if (reactivated?.['service_credit'] !== 'continue' || reactivated['rejoin_date'] !== RETURN)
        throw new Error(`the reactivation did not carry the choices: ${JSON.stringify(reactivated)}`);
      await page.waitForTimeout(1500);
    });
    await shot('history', async () => {
      const card = seen(page.getByRole('heading', { name: 'Service History' }));
      await offCamera(async () => {
        await page.goto(`/members/${CHRIS}?tab=membership`);
        await card.waitFor();
        await settle(page);
      });
      await centre(page, card);
      await page.waitForTimeout(800);
      await centre(page, seen(page.getByRole('list', { name: 'Service stints' })));
      await page.waitForTimeout(3000);
    });
  });
});
