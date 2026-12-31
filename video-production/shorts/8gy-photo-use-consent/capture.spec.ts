import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  ZONE,
  bottomMost,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';

/**
 * Short 8GY — "Photo Use Consent", on a phone.
 *
 * The signed-in member holds the Communications Officer / PIO position's
 * grants that matter here (users.view, which opens the Administration section
 * of the menu, users.view_consents and notifications.manage). Under My
 * Account → Privacy → Privacy Choices their Photo use reads "(not answered)";
 * they choose Yes, which is asserted to be exactly one
 * PUT /users/me/consents/photo_use?granted=true with no body, and the
 * "Privacy choice saved" toast. They then open Forms & Comms → Photo Use
 * Consent from the menu: the roster (GET /users/consents/photo-use, asserted
 * to ask include_inactive=false first) counts agreed, declined and not
 * answered, lists each member by name, rank, station and membership number
 * only (ConsentService.roster returns no contact fields), and with Include
 * inactive members turned on asks again with include_inactive=true and shows
 * a retired member. The roster's own entry for the member reads Agreed, from
 * the answer saved a moment before.
 *
 * The mocked roster is built the way ConsentService.roster builds it: active
 * account statuses only unless include_inactive, ordered by last name, a row
 * with no answer as not_answered, and the summary counted from the rows.
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name and number is invented.
 */

const ID = '8gy-photo-use-consent';
const ME = TEST_USER.id;
const PERMISSIONS = ['users.view', 'members.view', 'users.view_consents', 'notifications.manage'];

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const RANKS = [
  ['fire_chief', 'Chief'],
  ['captain', 'Captain'],
  ['lieutenant', 'Lieutenant'],
  ['engineer', 'Engineer'],
  ['firefighter', 'Firefighter'],
].map(([code = '', name = ''], i) => ({
  id: `rank-${code}`,
  organization_id: 'org-1',
  rank_code: code,
  display_name: name,
  description: null,
  sort_order: i,
  is_active: true,
  eligible_positions: null,
  default_permission_count: 1,
  is_built_in: true,
  created_at: '2026-01-05T15:00:00Z',
  updated_at: '2026-01-05T15:00:00Z',
}));

interface Member {
  user_id: string;
  first_name: string;
  last_name: string;
  rank: string;
  station: string;
  membership_number: string;
  member_status: string;
  /** Days before the capture day the member answered; null if never asked. */
  answered: { granted: boolean; daysAgo: number } | null;
}

const OTHERS: Member[] = [
  {
    user_id: 'mem-whitlock',
    first_name: 'Dana',
    last_name: 'Whitlock',
    rank: 'lieutenant',
    station: 'Station 1',
    membership_number: '104',
    member_status: 'active',
    answered: { granted: true, daysAgo: 41 },
  },
  {
    user_id: 'mem-bell',
    first_name: 'Marcus',
    last_name: 'Bell',
    rank: 'firefighter',
    station: 'Station 2',
    membership_number: '212',
    member_status: 'active',
    answered: { granted: false, daysAgo: 23 },
  },
  {
    user_id: 'mem-brandt',
    first_name: 'Riley',
    last_name: 'Brandt',
    rank: 'lieutenant',
    station: 'Station 2',
    membership_number: '205',
    member_status: 'active',
    answered: { granted: true, daysAgo: 9 },
  },
  {
    user_id: 'mem-castillo',
    first_name: 'Jamie',
    last_name: 'Castillo',
    rank: 'firefighter',
    station: 'Station 1',
    membership_number: '131',
    member_status: 'probationary',
    answered: null,
  },
  {
    user_id: 'mem-okoro',
    first_name: 'Sam',
    last_name: 'Okoro',
    rank: 'engineer',
    station: 'Station 2',
    membership_number: '231',
    member_status: 'active',
    answered: null,
  },
  {
    user_id: 'mem-raman',
    first_name: 'Priya',
    last_name: 'Raman',
    rank: 'firefighter',
    station: 'Station 1',
    membership_number: '140',
    member_status: 'active',
    answered: { granted: false, daysAgo: 64 },
  },
  {
    user_id: 'mem-pruitt',
    first_name: 'Walter',
    last_name: 'Pruitt',
    rank: 'captain',
    station: 'Station 1',
    membership_number: '061',
    member_status: 'retired',
    answered: { granted: true, daysAgo: 400 },
  },
];

/** ACTIVE_ACCOUNT_STATUSES in backend/app/models/user.py. */
const CURRENT = new Set(['active', 'probationary']);

const state = {
  consents: { photo_use: null, public_roster_listing: null, sms_notifications: null } as Record<string, boolean | null>,
  decidedAt: null as string | null,
  puts: [] as { path: string; query: string; body: string | null }[],
  rosterReads: [] as (string | null)[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** The member's own record, for the account page. */
const record = {
  ...TEST_USER,
  organization_id: 'org-1',
  full_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
  membership_number: '100',
  rank: 'captain',
  station: 'Station 1',
  status: 'active',
  membership_type: 'active',
  phone: null,
  mobile: '555-0142',
  emergency_contacts: [],
  roles: [],
  permissions: PERMISSIONS,
  notification_preferences: { email_notifications: true },
};

/** GET /users/consents/photo-use, as ConsentService.roster answers it. */
function roster(includeInactive: boolean) {
  const me: Member = {
    user_id: ME,
    first_name: TEST_USER.first_name,
    last_name: TEST_USER.last_name,
    rank: record.rank,
    station: record.station,
    membership_number: record.membership_number,
    member_status: 'active',
    answered: null,
  };
  const granted = (m: Member) =>
    m.user_id === ME ? (state.consents.photo_use ?? null) : (m.answered?.granted ?? null);
  const decided = (m: Member) =>
    m.user_id === ME ? state.decidedAt : m.answered ? zoned(zoneDay(-m.answered.daysAgo), 18, 30).toISOString() : null;
  const rows = [me, ...OTHERS]
    .filter((m) => includeInactive || CURRENT.has(m.member_status))
    .sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name))
    .map((m) => {
      const g = granted(m);
      return {
        user_id: m.user_id,
        first_name: m.first_name,
        last_name: m.last_name,
        preferred_name: null,
        photo_url: null,
        rank: m.rank,
        station: m.station,
        membership_number: m.membership_number,
        member_status: m.member_status,
        status: g === null ? 'not_answered' : g ? 'granted' : 'declined',
        granted: g,
        decided_at: g === null ? null : decided(m),
      };
    });
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  return {
    consent_type: 'photo_use',
    summary: {
      granted: count('granted'),
      declined: count('declined'),
      not_answered: count('not_answered'),
      total: rows.length,
    },
    members: rows,
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page, now: Date) {
  // The app shell's own reads, answered as for a department with nothing
  // waiting on this member.
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/notifications/push/config', (route) => json(route, { enabled: false, public_key: null }));
  await page.route('**/api/v1/users/contact-info-enabled**', (route) =>
    json(route, { enabled: true, show_email: true, show_phone: true, show_mobile: false })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/operational-ranks',
    (route) => json(route, RANKS)
  );
  await page.route('**/api/v1/users/*/with-roles**', (route) => json(route, record));
  await page.route(`**/api/v1/users/${ME}/contact-info**`, (route) => json(route, record));
  await page.route('**/api/v1/users/me/profile-visibility**', (route) =>
    json(route, { email: true, personal_email: false, phone: true, mobile: false, address: false })
  );
  await page.route('**/api/v1/users/me/email-choices**', (route) =>
    json(route, { email_notifications: true, choices: [], always_sent: [] })
  );
  await page.route('**/api/v1/users/me/consents**', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'PUT') {
      const type = url.pathname.split('/').pop() ?? '';
      state.puts.push({ path: url.pathname, query: url.search, body: req.postData() });
      const granted = url.searchParams.get('granted') === 'true';
      state.consents[type] = granted;
      if (type === 'photo_use') state.decidedAt = now.toISOString();
      return json(route, { consent_type: type, granted });
    }
    return json(
      route,
      Object.entries(state.consents).map(([consent_type, granted]) => ({
        consent_type,
        granted,
        updated_at: granted === null ? null : now.toISOString(),
      }))
    );
  });
  await page.route('**/api/v1/users/consents/photo-use**', (route) => {
    const param = new URL(route.request().url()).searchParams.get('include_inactive');
    state.rosterReads.push(param);
    return json(route, roster(param === 'true'));
  });
}

const seen = (l: Locator) => l.locator('visible=true').first();

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  const now = zoned(zoneDay(0), 10, 0);

  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') {
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(now);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, now);
  await page.goto('/account');

  const main = page.getByRole('main');
  await seen(main.getByRole('button', { name: /^Privacy/ })).waitFor();
  // The dev server compiles a lazy page on its first request; do it now, not
  // while the menu shot waits on it.
  await page.evaluate(async (name) => {
    await import(/* @vite-ignore */ `/src/modules/communications/pages/${name}.tsx`);
  }, 'PhotoUseConsentPage');
  await settle(page);

  const choices = seen(main.getByRole('heading', { name: 'Privacy Choices', level: 2 }));
  const photoUse = main.getByRole('group', { name: /^Photo use/ });
  const yes = photoUse.getByRole('radio', { name: 'Yes', exact: true });
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const inactive = main.getByRole('checkbox', { name: 'Include suspended and former members' });
  const card = (name: string) => main.getByRole('row').filter({ hasText: name });
  const tile = (label: string) => main.getByRole('button', { name: new RegExp(`^${label}`) });

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
      await tap(page, seen(main.getByRole('button', { name: /^Privacy/ })));
      await choices.waitFor();
      await settle(page);
    });

    await shot('answer', async () => {
      await centre(page, choices);
      await expect(photoUse).toContainText('(not answered)');
      await page.waitForTimeout(1000);
      await tap(page, yes);
      await expect.poll(() => state.puts.length).toBe(1);
      await expect(page.getByText('Privacy choice saved')).toBeVisible();
      await expect(yes).toBeChecked();
      await expect(photoUse).not.toContainText('(not answered)');
    });

    await shot('menu', async () => {
      await tap(page, await bottomMost(page.getByRole('button', { name: /^More: open full navigation menu/ })));
      await nav.waitFor();
      await page.waitForTimeout(200);
      const group = nav.locator('button[aria-controls="submenu-Forms-Comms"]');
      await tap(page, group);
      await expect(group).toHaveAttribute('aria-expanded', 'true');
      await page.waitForTimeout(200);
      await tap(page, menuEntry(nav, { name: 'Photo Use Consent', exact: true }));
      await page.waitForURL('**/communications/photo-use-consent');
      await main.getByRole('heading', { name: 'Photo Use Consent', level: 1 }).waitFor();
      await expect(tile('Agreed')).toContainText('3');
      await page.waitForTimeout(300);
    });

    await shot('counts', async () => {
      await expect(tile('Declined')).toContainText('2');
      await expect(tile('Not answered')).toContainText('2');
      await centre(page, tile('Declined'));
      await page.waitForTimeout(1200);
      await centre(page, main.getByText('A member who has not answered has not agreed.'));
      await page.waitForTimeout(600);
    });

    await shot('list', async () => {
      const mine = card(`${TEST_USER.first_name} ${TEST_USER.last_name}`);
      await expect(mine).toContainText('#100');
      await expect(mine).toContainText('Captain');
      await expect(mine).toContainText('Station 1');
      await expect(mine).toContainText('Agreed');
      await centre(page, card('Sam Okoro'));
      await page.waitForTimeout(1000);
      await centre(page, mine);
      await page.waitForTimeout(500);
    });

    await shot('inactive', async () => {
      await centre(page, inactive);
      await page.waitForTimeout(300);
      await tap(page, inactive);
      await expect(inactive).toBeChecked();
      await expect.poll(() => state.rosterReads.at(-1)).toBe('true');
      const retired = card('Walter Pruitt');
      await expect(retired).toContainText('retired');
      await centre(page, retired);
      await page.waitForTimeout(1200);
    });

    await shot('readonly', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await expect(main.getByText('it cannot be changed on their behalf from here', { exact: false })).toBeVisible();
      await page.waitForTimeout(1500);
    });
  });

  // The one write: the member's own answer, in the query string, with no body.
  expect(state.puts).toEqual([{ path: '/api/v1/users/me/consents/photo_use', query: '?granted=true', body: null }]);
  expect(state.writes).toEqual(['PUT /api/v1/users/me/consents/photo_use']);
  // The dev build's StrictMode runs the page's load effect twice on mount, so
  // the first read can arrive twice; what matters is the order of the answers.
  expect(state.rosterReads.filter((v, i, all) => v !== all[i - 1])).toEqual(['false', 'true']);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
