import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  dayKey,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DL — "Admin Hours for Your Physical", on a phone, cutting between an
 * officer (medical_screening.manage and admin_hours.manage) and an ordinary
 * member with no medical-screening permission.
 *
 * The officer's Medical Screening Info Page tab ends with Admin hours: Credit
 * physicals to, on "Don't offer admin hours". The officer chooses the Health
 * & Wellness category and taps Save page; the capture asserts one PUT
 * /medical-screening/info carrying admin_hours_category_id "cat-wellness"
 * (and the page's other fields unchanged) and the toast "Information page
 * saved".
 *
 * The member's Physicals page then reports claims_admin_hours: true, as
 * ScreeningSelfService.list_mine does once the page names an active
 * category, so Mark done offers Claim the time as admin hours. The member
 * ticks it, enters 9:30 to 10:45 AM on today (the browser's clock is at 2 PM,
 * since create_manual_entry refuses a time in the future), and Mark done is
 * asserted to POST /medical-screening/my/screenings/{id}/complete with
 * exactly {completed_date, hours_start, hours_end}, the times as UTC instants
 * of those department-time wall clocks. The toast is the hours one.
 *
 * Back as the officer, Admin Hours › Pending Review (read with
 * status=pending, asserted) holds the member's entry as
 * create_manual_entry writes it: pending, Manual, 1h 15m, and the
 * description "Department physical" (HOURS_DESCRIPTION) with no screening
 * named. The officer is not the member, since an officer's own entry cannot
 * be approved by them.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name and place is invented, and no screening
 * result appears anywhere.
 */

const OFFICER_PERMISSIONS = [
  ...TEST_USER.permissions,
  'medical_screening.view',
  'medical_screening.manage',
  'admin_hours.manage',
];
const MEMBER = { ...TEST_USER, id: 'member-riley', first_name: 'Riley', last_name: 'Brennan' };
const ORG = 'org-1';
const STAMP = zoned(zoneDay(-200), 10, 0).toISOString();

const TODAY_DAY = zoneDay(0);
const TODAY = dayKey(TODAY_DAY);
const AFTERNOON = zoned(TODAY_DAY, 14, 0);
const STARTED = zoned(TODAY_DAY, 9, 30).toISOString();
const FINISHED = zoned(TODAY_DAY, 10, 45).toISOString();

const PHYSICAL = 'req-annual-physical';
const DRUG = 'req-drug-screening';
const PHYSICAL_DUE = dayKey(zoneDay(20));
const DRUG_DUE = dayKey(zoneDay(240));
const NEXT_YEAR = (() => {
  const d = new Date(TODAY_DAY);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return dayKey(d);
})();

const WELLNESS = 'cat-wellness';
const category = (id: string, name: string, color: string, sortOrder: number) => ({
  id,
  organizationId: ORG,
  name,
  description: null,
  color,
  requireApproval: true,
  autoApproveUnderHours: null,
  maxHoursPerSession: 8,
  isActive: true,
  sortOrder,
  createdAt: STAMP,
  updatedAt: STAMP,
});
const CATEGORIES = [
  category('cat-station', 'Station Duties', '#1d4ed8', 1),
  category(WELLNESS, 'Health & Wellness', '#15803d', 2),
  category('cat-records', 'Records & Reports', '#b45309', 3),
];

/** formatCalendarDate's output, so the on-screen text is asserted exactly. */
const calendar = (key: string) =>
  new Date(`${key}T00:00:00Z`).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** The department's physicals page, invented. */
const INFO_PAGE = {
  is_configured: true,
  office_name: 'Oakville Occupational Health',
  address_line1: '200 Example Avenue',
  address_line2: null,
  city: 'Oakville',
  state: 'IL',
  zip_code: '60000',
  phone: '(555) 555-0142',
  email: 'clinic@example.org',
  hours: 'Mon–Fri 7:30 AM – 3:30 PM',
  scheduling_instructions: '<p>Call the clinic to book, then add the date under Your physicals.</p>',
  preparation_instructions: '<p>Bring photo ID and the questionnaire from Forms.</p>',
  general_information: null,
  faq_entries: [],
  content_format: 'html',
  updated_at: '2026-12-01T12:00:00Z',
  documents: [],
  documents_folder_id: null,
  admin_hours_category_id: null as string | null,
};

const state = {
  who: 'officer' as 'officer' | 'member',
  category: null as string | null,
  done: false,
  infoPuts: [] as Record<string, unknown>[],
  posts: [] as unknown[],
  pendingReads: [] as string[],
  unmocked: new Set<string>(),
};

/** MyScreenings as ScreeningSelfService.list_mine reports it to the member. */
function mine() {
  return {
    member_view: 'standing',
    duty_clearance: 'not_applicable',
    items: [
      {
        requirement_id: PHYSICAL,
        requirement_name: 'Annual Physical',
        is_compliant: true,
        expiring_soon: !state.done,
        due_date: state.done ? NEXT_YEAR : PHYSICAL_DUE,
        in_grace_period: false,
        last_done: state.done ? TODAY : dayKey(zoneDay(-345)),
        awaiting_result_since: state.done ? TODAY : null,
        self_recorded: state.done,
        appointment: null,
      },
      {
        requirement_id: DRUG,
        requirement_name: 'Drug Screening',
        is_compliant: true,
        expiring_soon: false,
        due_date: DRUG_DUE,
        in_grace_period: false,
        last_done: dayKey(zoneDay(-125)),
        self_recorded: false,
        appointment: null,
      },
    ],
    // Offered only while the info page names an active category.
    claims_admin_hours: state.category !== null,
  };
}

/** The entry create_manual_entry writes for the member's claim. */
function pendingEntries() {
  if (!state.done) return [];
  return [
    {
      id: 'entry-physical',
      organizationId: ORG,
      userId: MEMBER.id,
      categoryId: WELLNESS,
      clockInAt: STARTED,
      clockOutAt: FINISHED,
      durationMinutes: 75,
      description: 'Department physical',
      entryMethod: 'manual',
      status: 'pending',
      approvedBy: null,
      approvedAt: null,
      rejectionReason: null,
      sourceEventId: null,
      sourceRsvpId: null,
      createdAt: AFTERNOON.toISOString(),
      updatedAt: AFTERNOON.toISOString(),
      categoryName: 'Health & Wellness',
      categoryColor: '#15803d',
      userName: 'Riley Brennan',
      approverName: null,
      sourceEventName: null,
    },
  ];
}

async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, state.who === 'officer' ? { ...TEST_USER, permissions: OFFICER_PERMISSIONS } : MEMBER)
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['events', 'scheduling', 'training', 'medical_screening', 'admin_hours'],
      module_settings: {},
    })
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
  await page.route('**/api/v1/medical-screening/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/medical-screening/records**', (route) => json(route, []));
  await page.route('**/api/v1/medical-screening/expiring**', (route) => json(route, []));
  await page.route('**/api/v1/medical-screening/settings', (route) => json(route, { member_view: 'standing' }));
  await page.route('**/api/v1/medical-screening/info', (route) => {
    const req = route.request();
    if (req.method() === 'GET') return json(route, { ...INFO_PAGE, admin_hours_category_id: state.category });
    if (req.method() !== 'PUT') return json(route, { detail: 'unexpected' }, 405);
    const sent = req.postDataJSON() as Record<string, unknown>;
    state.infoPuts.push(sent);
    state.category = (sent.admin_hours_category_id as string | null) ?? null;
    return json(route, { ...INFO_PAGE, admin_hours_category_id: state.category });
  });
  await page.route('**/api/v1/medical-screening/my/screenings', (route) => json(route, mine()));
  await page.route(`**/api/v1/medical-screening/my/screenings/${PHYSICAL}/complete`, (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return json(route, { detail: 'unexpected' }, 405);
    state.posts.push(req.postDataJSON());
    state.done = true;
    return json(route, { ...mine(), hours_claimed: true });
  });

  await page.route('**/api/v1/admin-hours/categories**', (route) => json(route, CATEGORIES));
  await page.route('**/api/v1/admin-hours/settings', (route) =>
    json(route, { allowSelfApproval: false, resyncRequeueGrowthPercent: 25 })
  );
  await page.route('**/api/v1/admin-hours/active-sessions**', (route) => json(route, []));
  await page.route('**/api/v1/admin-hours/pending-count**', (route) => json(route, { count: pendingEntries().length }));
  await page.route(
    (url) => url.pathname === '/api/v1/admin-hours/entries',
    (route) => {
      const req = route.request();
      if (req.method() !== 'GET') return json(route, { detail: 'unexpected' }, 405);
      state.pendingReads.push(new URL(req.url()).searchParams.get('status') ?? '');
      const entries = pendingEntries();
      return json(route, { entries, total: entries.length, skip: 0, limit: 20 });
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8dl-hours-for-your-physical', async ({ page }) => {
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
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  // After the visit: the claimed times must not be in the future.
  await page.clock.setFixedTime(AFTERNOON);
  await signIn(page, { permissions: OFFICER_PERMISSIONS });
  await mock(page);

  const main = page.getByRole('main');
  const picker = main.locator('#info-hours-category');
  const panel = main.getByRole('region', { name: 'Your physicals' });
  const physicalRow = panel.getByRole('listitem').filter({ hasText: 'Annual Physical' });
  const done = page.getByRole('dialog', { name: 'Mark it done' });
  const claim = done.getByRole('checkbox', { name: /Claim the time as admin hours/ });

  const asMember = async () => {
    state.who = 'member';
    await page.goto('/medical-screening/info');
    await expect(physicalRow.getByText(`Due by ${calendar(PHYSICAL_DUE)}`, { exact: true })).toBeVisible();
    await expect(main.getByRole('heading', { name: 'Oakville Occupational Health' })).toBeVisible();
    await settle(page);
    await centre(page, panel.getByRole('list'));
  };
  const asApprover = async () => {
    state.who = 'officer';
    await page.goto('/admin-hours/manage?status=pending');
    await main.getByRole('heading', { name: 'Pending Review' }).waitFor();
    await main.getByText('Riley Brennan', { exact: true }).waitFor();
    await settle(page);
  };

  state.who = 'officer';
  await page.goto('/medical-screening?tab=info');
  await expect(picker).toBeEnabled();
  await expect(picker.locator('option')).toHaveCount(4);
  await expect(picker.locator('option:checked')).toHaveText("Don't offer admin hours");
  await settle(page);
  await centre(page, main.getByRole('heading', { name: 'Admin hours' }));

  await recordShots(page, '8dl-hours-for-your-physical', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await centre(page, picker);
      await page.waitForTimeout(500);
      await choose(page, picker, WELLNESS);
      await expect(picker.locator('option:checked')).toHaveText('Health & Wellness');
      await page.waitForTimeout(800);
    });

    await shot('save', async () => {
      const save = main.getByRole('button', { name: 'Save page' });
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.infoPuts.length).toBe(1);
      expect(state.infoPuts[0]).toEqual(
        expect.objectContaining({
          office_name: INFO_PAGE.office_name,
          phone: INFO_PAGE.phone,
          content_format: 'html',
          faq_entries: [],
          admin_hours_category_id: WELLNESS,
        })
      );
      await expect(page.getByText('Information page saved')).toBeVisible();
      await page.waitForTimeout(800);
      // The cut to the member's phone, inside the shot so its narration
      // covers it rather than a silent hold after it.
      await offCamera(asMember);
    });

    await shot('claim', async () => {
      await page.waitForTimeout(900);
      await tap(page, physicalRow.getByRole('button', { name: 'Mark done for Annual Physical' }));
      await done.waitFor();
      await expect(done.locator('#my-done-date')).toHaveValue(TODAY);
      await expect(claim).not.toBeChecked();
      await page.waitForTimeout(900);
      await tap(page, claim);
      await expect(claim).toBeChecked();
      await page.waitForTimeout(500);
    });

    await shot('times', async () => {
      const start = done.locator('#my-done-start');
      const end = done.locator('#my-done-end');
      await tap(page, start);
      await start.fill('09:30');
      await page.waitForTimeout(500);
      await tap(page, end);
      await end.fill('10:45');
      await page.waitForTimeout(800);
      await tap(page, done.getByRole('button', { name: 'Mark done', exact: true }));
      await expect.poll(() => state.posts.length).toBe(1);
      expect(state.posts[0]).toEqual({ completed_date: TODAY, hours_start: STARTED, hours_end: FINISHED });
      await expect(done).toBeHidden();
    });

    await shot('waiting', async () => {
      await expect(
        page.getByText('Marked done, waiting on the doctor. Your hours are waiting for approval.', { exact: true })
      ).toBeVisible();
      await expect(
        physicalRow.getByText(`Up to date. Visit on ${calendar(TODAY)}, waiting on the doctor`, { exact: true })
      ).toBeVisible();
      await page.waitForTimeout(1200);
      await offCamera(asApprover);
    });

    const description = main.getByText('Department physical', { exact: true });
    await shot('pending', async () => {
      expect(state.pendingReads).toContain('pending');
      await expect(main.getByRole('button', { name: /Pending Review/ })).toHaveAttribute('aria-pressed', 'true');
      await expect(main.getByText('1h 15m', { exact: true })).toBeVisible();
      await expect(main.getByText('Manual', { exact: true })).toBeVisible();
      await page.waitForTimeout(800);
      await centre(page, main.getByRole('heading', { name: 'Pending Review' }));
      await page.waitForTimeout(1500);
    });

    await shot('private', async () => {
      await expect(description).toBeVisible();
      await expect(main.getByText(/Annual Physical/)).toHaveCount(0);
      await centre(page, description);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.infoPuts).toHaveLength(1);
  expect(state.posts).toHaveLength(1);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
