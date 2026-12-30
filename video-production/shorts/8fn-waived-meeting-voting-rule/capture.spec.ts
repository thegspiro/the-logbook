import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  VIDEO_ROOT,
  ZONE,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  zoneDay,
} from '../../lib/recorder';
import { mockClearance } from '../../lib/clearance';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8FN — "A Waived Meeting and the Voting Rule", on a phone, as an
 * ordinary member on their own profile.
 *
 * The **Election eligibility** card (ElectionEligibilityCard) reads
 * GET /elections/me/eligibility. Its attendance numbers are the backend's
 * own: attendance_checks.py runs voter_rules.attendance_check, as the
 * endpoint does, over the member's last fifteen business meetings, one a
 * month. Of the twelve most recent outside their leave, three were waived and
 * missed, one was waived and attended anyway (check-in wins), seven more were
 * attended and one missed; the meeting eight months back fell during a leave
 * of absence, so the look-back skips it and reaches one further. The regular
 * rule, 6 of the last 12, reads 8 of 9 counted with 6 required: eligible.
 * The bylaws rule, 10 of the last 12, is capped at the 9 left: not eligible.
 * The annual and special meetings use the regular rules, as they do until a
 * department gives them their own.
 *
 * The page only reads, so the capture asserts nothing but GETs left the
 * browser and that no GET went unmocked. Every name is invented.
 */

const ID = '8fn-waived-meeting-voting-rule';
const TODAY = zoneDay(0);
const SINCE = dayKey(zoneDay(-5 * 365));
const WAIT_DONE = dayKey(zoneDay(-5 * 365 + 183));

// One business meeting a month, m00 the most recent.
const MEETINGS = Array.from({ length: 15 }, (_, i) => ({
  id: `m${String(i).padStart(2, '0')}`,
  date: dayKey(zoneDay(-30 * i - 6)),
}));
const LEAVE = { start: dayKey(zoneDay(-30 * 8 - 16)), end: dayKey(zoneDay(-30 * 8 + 4)) };
const WAIVED = ['m01', 'm04', 'm07', 'm09'];
const PRESENT = ['m00', 'm02', 'm03', 'm05', 'm06', 'm09', 'm10', 'm11', 'm13', 'm14'];

interface Check {
  mode: string;
  met: boolean;
  attended: number;
  considered: number;
  looked_back: number;
  required: number;
  waived: number;
  meeting_types: string[];
  reason: string | null;
  [key: string]: unknown;
}

/** attendance_checks.py: the two rules, as the backend reads them. */
function checked(): Record<'regular' | 'bylaws', Check> {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', ID, 'attendance_checks.py');
  const args = {
    window: [SINCE, dayKey(TODAY)],
    meetings: MEETINGS,
    waived: WAIVED,
    present: PRESENT,
    leaves: [LEAVE],
    rules: {
      regular: { min_meetings: 6, of_last_meetings: 12, meeting_types: ['business'] },
      bylaws: { min_meetings: 10, of_last_meetings: 12, meeting_types: ['business'] },
    },
  };
  const run = spawnSync(python, ['-I', script, JSON.stringify(args)], { encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`attendance_checks.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Record<'regular' | 'bylaws', Check>;
}

const CHECKS = checked();
// The endpoint sends MyAttendanceCheck, which has no reason; the verdict's
// reason is the ballot's refusal.
const shown = ({ reason: _reason, ...check }: Check) => check;

const positions = [
  { name: 'President', may_vote: true },
  { name: 'Vice President', may_vote: true },
  { name: 'Secretary', may_vote: true },
  { name: 'Fire Chief', may_vote: true },
];

const wait = (kind: string) => ({ meeting_kind: kind, state: 'eligible', months: 6, eligible_from: WAIT_DONE });

const kindFor = (kind: string, check: Check) => ({
  meeting_kind: kind,
  eligible: check.met,
  reason: check.reason,
  wait: wait(kind),
  attendance: [shown(check)],
  requires_check_in: kind !== 'bylaws',
  positions: positions.map((p) => ({ ...p, may_vote: p.may_vote && check.met })),
  other_items_may_vote: check.met,
});

const ELIGIBILITY = {
  member_type_label: 'Regular',
  type_since: SINCE,
  as_of: dayKey(TODAY),
  kinds: [
    kindFor('regular', CHECKS.regular),
    kindFor('annual', CHECKS.regular),
    kindFor('bylaws', CHECKS.bylaws),
    kindFor('special', CHECKS.regular),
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
  member_class: 'operational',
  member_status: 'regular',
  membership_type: 'operational',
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

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);

  // The backend's reading of the member's meetings, which the narration states.
  expect(CHECKS.regular).toMatchObject({
    met: true,
    attended: 8,
    considered: 9,
    looked_back: 12,
    required: 6,
    waived: 3,
  });
  expect(CHECKS.bylaws).toMatchObject({
    met: false,
    attended: 8,
    considered: 9,
    looked_back: 12,
    required: 9,
    waived: 3,
  });
  expect(CHECKS.bylaws.reason).toBe('Attended 8 of 9 meetings counted (the last 12, 3 waived); 9 required to vote');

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
  await mockClearance(page);
  await mock(page);
  await page.goto(`/members/${TEST_USER.id}?tab=voting`);

  const main = page.getByRole('main');
  const card = main.getByRole('region', { name: 'Election eligibility' });
  const kind = (name: string) => card.getByRole('region', { name });
  const regular = kind('Regular business meeting');
  const bylaws = kind('Bylaws amendment');
  const regularLine = regular.getByText(
    'Attendance: 8 of 9 business meetings counted (the last 12, 3 waived). 6 are required.',
    { exact: true }
  );
  await main.getByRole('heading', { level: 1 }).first().waitFor();
  await regular.waitFor();
  await settle(page);

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await centre(page, card.getByRole('heading', { name: 'Election eligibility' }));
      await page.waitForTimeout(600);
    });

    await shot('shorten', async () => {
      await centre(page, regular.getByRole('heading', { name: 'Regular business meeting' }));
      await expect(regularLine).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('counted', async () => {
      await centre(page, regular.getByRole('list'));
      await expect(regularLine).toBeVisible();
      await expect(regular.getByText('Eligible', { exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('attended', async () => {
      // The waived meeting they checked in at is among the 8, not the 3.
      await expect(regularLine).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('cap', async () => {
      await centre(page, bylaws);
      await expect(
        bylaws.getByText('Attendance: 8 of 9 business meetings counted (the last 12, 3 waived). 9 are required.', {
          exact: true,
        })
      ).toBeVisible();
      await expect(bylaws.getByText('Not eligible', { exact: true })).toBeVisible();
      await expect(bylaws.getByText('You cannot vote on any position at this meeting.', { exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('leave', async () => {
      await centre(page, kind('Special meeting'));
      await page.waitForTimeout(1500);
    });

    await shot('note', async () => {
      const ask = card.getByText('Questions? Reach out to the secretary.', { exact: true });
      await centre(page, ask);
      await page.waitForTimeout(1500);
    });
  });

  // The card asks for the signed-in member's own answer, never by id.
  expect([...new Set(state.elections)]).toEqual(['GET /api/v1/elections/me/eligibility']);
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
