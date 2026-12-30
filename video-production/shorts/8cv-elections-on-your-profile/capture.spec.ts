import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { mockClearance } from '../../lib/clearance';
import { SCALE, SCREEN, ZONE, centre, dayKey, prepare, recordShots, settle, zoneDay, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8CV — "Can You Vote? Check Your Profile", on a phone, as an ordinary
 * member with no election permission.
 *
 * The member's own profile (`/members/{own id}`) with only the Elections
 * module on, so the **Election eligibility** card (ElectionEligibilityCard)
 * renders and the secretary's **Voting eligibility** card (elections.manage)
 * does not. The card reads GET /elections/me/eligibility, which takes no
 * member id; the capture asserts that is the only elections request and that
 * nothing but GETs left the browser, because the card changes nothing.
 *
 * The answer is shaped as MyElectionEligibilityResponse: a Regular member of
 * the Administrative class, eligible at a regular business meeting (wait
 * complete, 5 of the last 6 business meetings with 4 required, check-in
 * required), Fire Chief limited to operational members so it is crossed,
 * and refused at a bylaws amendment on attendance (7 of 12, 9 required), so
 * the card prints its own "You cannot vote on any position at this meeting."
 * rather than the server's reason. The response carries no override fields:
 * a waived wait reads "Waiting period: complete" like any other.
 *
 * Every name is invented.
 */

const TODAY = zoneDay(0);
const SINCE = dayKey(zoneDay(-3 * 365 - 40));
const WAIT_DONE = dayKey(zoneDay(-3 * 365 - 40 + 183));

const positions = [
  { name: 'President', may_vote: true },
  { name: 'Vice President', may_vote: true },
  { name: 'Secretary', may_vote: true },
  // Election Settings gives Fire Chief to operational members only.
  { name: 'Fire Chief', may_vote: false },
];

const wait = (kind: string) => ({ meeting_kind: kind, state: 'eligible', months: 6, eligible_from: WAIT_DONE });

const ELIGIBILITY = {
  member_type_label: 'Regular · Administrative',
  type_since: SINCE,
  as_of: dayKey(TODAY),
  kinds: [
    {
      meeting_kind: 'regular',
      eligible: true,
      reason: null,
      wait: wait('regular'),
      attendance: [
        {
          mode: 'count',
          met: true,
          attended: 5,
          considered: 6,
          looked_back: 6,
          required: 4,
          waived: 0,
          meeting_types: ['business'],
        },
      ],
      requires_check_in: true,
      positions,
      other_items_may_vote: true,
    },
    {
      meeting_kind: 'annual',
      eligible: true,
      reason: null,
      wait: wait('annual'),
      attendance: [],
      requires_check_in: true,
      positions,
      other_items_may_vote: true,
    },
    {
      meeting_kind: 'bylaws',
      eligible: false,
      reason: 'Attended 7 of the last 12 business meetings; 9 required to vote',
      wait: wait('bylaws'),
      attendance: [
        {
          mode: 'count',
          met: false,
          attended: 7,
          considered: 12,
          looked_back: 12,
          required: 9,
          waived: 0,
          meeting_types: ['business'],
        },
      ],
      requires_check_in: false,
      positions,
      other_items_may_vote: false,
    },
    {
      meeting_kind: 'special',
      eligible: true,
      reason: null,
      wait: { meeting_kind: 'special', state: 'no_rule' },
      attendance: [],
      requires_check_in: false,
      positions,
      other_items_may_vote: true,
    },
  ],
};

const ME = {
  ...TEST_USER,
  organization_id: 'org-1',
  full_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
  display_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
  membership_number: 'OFD-0218',
  rank: null,
  station: 'Station 1',
  status: 'active',
  member_class: 'administrative',
  member_status: 'regular',
  membership_type: 'administrative',
  service_since: SINCE,
  emergency_contacts: [],
  roles: [],
  positions: [],
};

const state = {
  unmocked: new Set<string>(),
  writes: [] as string[],
  elections: [] as string[],
};

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['elections'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  // The profile asks for the member's event attendance requirements (#5474);
  // this department sets none.
  await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route(`**/api/v1/users/${TEST_USER.id}/with-roles`, (route) => json(route, ME));
  // The rest of the member's own profile, kept plain so the short reaches the card.
  await page.route(`**/api/v1/users/${TEST_USER.id}/service-history`, (route) =>
    json(route, {
      user_id: TEST_USER.id,
      hire_date: SINCE,
      periods: [],
      credited_days: 3 * 365 + 40,
      credited_years: 3.1,
      prior_days: 0,
      effective_service_start: SINCE,
      is_recorded: false,
      is_estimated: false,
      default_rejoin_credit: 'continue',
    })
  );
  await page.route(`**/api/v1/users/${TEST_USER.id}/supervisor`, (route) =>
    json(route, { member_id: TEST_USER.id, current: null, history: [] })
  );
  await page.route(`**/api/v1/users/${TEST_USER.id}/leaves-of-absence**`, (route) => json(route, []));
  await page.route(`**/api/v1/admin-hours/compliance/${TEST_USER.id}**`, (route) => json(route, []));
  await page.route('**/api/v1/users/membership-tiers/names', (route) => json(route, { tiers: [] }));
  await page.route('**/api/v1/users/contact-info-enabled', (route) =>
    json(route, { enabled: true, show_email: true, show_phone: false, show_mobile: false })
  );
  await page.route('**/api/v1/users/me/profile-visibility', (route) =>
    json(route, { email: false, personal_email: false, phone: false, mobile: false, address: false })
  );
  await page.route('**/api/v1/elections/**', (route) => {
    state.elections.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    if (new URL(route.request().url()).pathname === '/api/v1/elections/me/eligibility') {
      return json(route, ELIGIBILITY);
    }
    return route.fallback();
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cv-elections-on-your-profile', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.on('request', (r) => {
    if (!r.url().includes('/api/v1/') || r.method() === 'GET') return;
    const path = new URL(r.url()).pathname;
    // Signing in and the error tracker are the app shell's, not this page's.
    if (path.startsWith('/api/v1/auth/') || path.startsWith('/api/v1/errors')) return;
    state.writes.push(`${r.method()} ${path}`);
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await signIn(page, { permissions: ['members.view'] });
  await mock(page);
  await mockClearance(page);
  await page.goto(`/members/${TEST_USER.id}`);

  const main = page.getByRole('main');
  const card = main.getByRole('region', { name: 'Election eligibility' });
  const kind = (name: string) => card.getByRole('region', { name });
  const regular = kind('Regular business meeting');
  const bylaws = kind('Bylaws amendment');
  await main.getByRole('heading', { level: 1 }).first().waitFor();
  const votingTab = main
    .getByRole('tablist', { name: 'Member profile sections' })
    .getByRole('tab', { name: 'Voting', exact: true });
  await votingTab.waitFor();
  await settle(page);

  await recordShots(page, '8cv-elections-on-your-profile', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await tap(page, votingTab);
      await regular.waitFor();
      await centre(page, card.getByRole('heading', { name: 'Election eligibility' }));
      await page.waitForTimeout(600);
    });

    await shot('type', async () => {
      await expect(card.getByText('Regular · Administrative', { exact: true })).toBeVisible();
      await expect(regular.getByText('Eligible', { exact: true })).toBeVisible();
      await expect(bylaws.getByText('Not eligible', { exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
      // Down past the four badges, so Not eligible is seen beside Eligible.
      await centre(page, bylaws.getByRole('heading', { name: 'Bylaws amendment' }));
      await page.waitForTimeout(1200);
    });

    await shot('regular', async () => {
      await centre(page, regular.getByRole('heading', { name: 'Regular business meeting' }));
      await expect(regular.getByText('Waiting period: complete', { exact: true })).toBeVisible();
      await expect(
        regular.getByText('Attendance: 5 of the last 6 business meetings. 4 are required.', { exact: true })
      ).toBeVisible();
      await expect(regular.getByText('You must check in at the meeting to vote.', { exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('positions', async () => {
      const list = regular.getByRole('list');
      await expect(list.getByRole('listitem').filter({ hasText: 'President' }).first()).toContainText('can vote');
      await expect(list.getByRole('listitem').filter({ hasText: 'Fire Chief' })).toContainText('cannot vote');
      await centre(page, list);
      await page.waitForTimeout(1500);
    });

    await shot('bylaws', async () => {
      await centre(page, bylaws);
      await expect(
        bylaws.getByText('Attendance: 7 of the last 12 business meetings. 9 are required.', { exact: true })
      ).toBeVisible();
      await expect(bylaws.getByText('You cannot vote on any position at this meeting.', { exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('private', async () => {
      await centre(page, kind('Special meeting'));
      await page.waitForTimeout(1500);
    });

    await shot('note', async () => {
      const ask = card.getByText('Questions? Reach out to the secretary.', { exact: true });
      await centre(page, ask);
      await expect(
        card.getByText(
          'This shows your typical eligibility under the rules the secretary has set. A specific election may have different rules or exceptions.',
          { exact: true }
        )
      ).toBeVisible();
      await page.waitForTimeout(1500);
    });
  });

  // The card asks for the signed-in member's own answer, never by id.
  expect([...new Set(state.elections)]).toEqual(['GET /api/v1/elections/me/eligibility']);
  await expect(main.getByRole('heading', { name: 'Voting eligibility' })).toHaveCount(0);
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
