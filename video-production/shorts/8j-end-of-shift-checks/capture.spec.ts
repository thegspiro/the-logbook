import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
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
 * Short 8J — "Require End-of-Shift Checks Before Finalizing".
 *
 * On a phone, as a scheduling officer in a detailed-mode department (per the
 * script's shooting note, the single close-out checklist rather than the
 * count-only wizard): Scheduling → Settings → General, Shift close-out rules,
 * and the Require end-of-shift equipment checks switch (`PUT
 * /scheduling/settings` with `require_end_of_shift_checks: true`, asserted).
 * Then yesterday's Engine 1 shift with its end-of-shift checklist not done:
 * the close-out lists it under Must be resolved first and Close out is
 * disabled until the override is ticked and a reason typed, which the finalize
 * request carries (asserted).
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const YESTERDAY = zoneDay(-1);
const REASON = 'Engine 1 still at a working fire. Checks on return.';

let settings: Record<string, unknown> = {
  platoons_enabled: false,
  max_hours_per_window: null,
  hours_window_days: 7,
  auto_generate_enabled: false,
  auto_generate_weeks: 4,
  require_end_of_shift_checks: false,
  restrict_checkin_to_assigned: false,
  pre_shift_work_enabled: true,
  signup_closes_minutes_before: 0,
  late_signup_grace_minutes: 60,
  open_ended_shift_cushion_hours: 12,
  enforce_evoc: false,
  call_tracking: { mode: 'detailed', call_types: [] },
};
let settingsPut: Record<string, unknown> | null = null;
let finalized: Record<string, unknown> | null = null;

const SHIFT = {
  id: 'shift-yesterday',
  organization_id: 'org-1',
  shift_date: YESTERDAY.toISOString().slice(0, 10),
  start_time: zoned(YESTERDAY, 7, 0).toISOString(),
  end_time: zoned(YESTERDAY, 19, 0).toISOString(),
  apparatus_unit_number: 'Engine 1',
  apparatus_name: 'Engine 1',
  positions: [
    { position: 'officer', required: true },
    { position: 'driver', required: true },
    { position: 'firefighter', required: true },
    { position: 'firefighter', required: true },
  ],
  min_staffing: 4,
  attendee_count: 4,
  call_count: 2,
  is_finalized: false,
  created_at: '2026-11-01T12:00:00Z',
  updated_at: '2026-11-01T12:00:00Z',
};

const CREW: Array<[string, string]> = [
  ['Capt. Dana Smith', 'officer'],
  ['Riya Patel', 'driver'],
  ['Jordan Lee', 'firefighter'],
  ['Sam Ortiz', 'firefighter'],
];

const check = (templateId: string, templateName: string, checkTiming: string, done: boolean) => ({
  templateId,
  templateName,
  checkTiming,
  isCompleted: done,
  overallStatus: done ? 'pass' : undefined,
  checkedByName: done ? 'Riya Patel' : undefined,
  checkedAt: done ? zoned(YESTERDAY, 7, 20).toISOString() : undefined,
  totalItems: 24,
  completedItems: done ? 24 : 0,
  failedItems: 0,
});

async function mockScheduling(page: Page) {
  await page.route('**/api/v1/scheduling/settings**', async (route) => {
    if (route.request().method() === 'PUT') {
      settingsPut = route.request().postDataJSON() as Record<string, unknown>;
      settings = { ...settings, ...settingsPut };
    }
    return json(route, settings);
  });
  await page.route('**/api/v1/scheduling/calendar/**', (route) => json(route, [SHIFT]));
  await page.route('**/api/v1/apparatus-events/calendar**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/swap-requests**', (route) =>
    json(route, { items: [], total: 0, skip: 0, limit: 50 })
  );
  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/bulk')) return json(route, { [SHIFT.id]: ['firefighter'] });
    return json(route, { positions: ['firefighter'], is_excluded: false });
  });
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT.id}/assignments`, (route) =>
    json(
      route,
      CREW.map(([user_name, position], i) => ({
        id: `a-${i}`,
        shift_id: SHIFT.id,
        user_id: `u-${i}`,
        user_name,
        position,
        assignment_status: 'confirmed',
      }))
    )
  );
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT.id}/attendance`, (route) => json(route, []));
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT.id}/finalize`, (route) => {
    finalized = route.request().postDataJSON() as Record<string, unknown>;
    return json(route, { ...SHIFT, is_finalized: true, finalized_at: new Date().toISOString() });
  });
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT.id}`, (route) =>
    json(route, finalized ? { ...SHIFT, is_finalized: true, finalized_at: new Date().toISOString() } : SHIFT)
  );
  await page.route(`**/api/v1/equipment-checks/shifts/${SHIFT.id}/checklists`, (route) =>
    json(route, [
      check('tpl-start', 'Engine 1 Start of Shift', 'start_of_shift', true),
      check('tpl-end', 'Engine 1 End of Shift', 'end_of_shift', false),
    ])
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8j-end-of-shift-checks', async ({ page }) => {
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
  await signIn(page, {
    permissions: [
      ...TEST_USER.permissions,
      'scheduling.view',
      'scheduling.manage',
      'inventory.view',
      'inventory.check_manage',
    ],
  });
  await mockScheduling(page);
  await page.goto('/scheduling/admin/settings/general');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();

  await recordShots(page, '8j-end-of-shift-checks', async (shot) => {
    await shot('hook', async () => {
      const heading = seen(page.getByRole('heading', { name: 'Shift close-out rules' }));
      await heading.waitFor();
      await page.waitForTimeout(500);
      await centre(page, heading);
    });
    await shot('toggle', async () => {
      const toggle = seen(page.getByRole('switch', { name: 'Require end-of-shift equipment checks' }));
      await page.waitForTimeout(2500);
      await tap(page, toggle);
      await page.waitForFunction((el) => el?.getAttribute('aria-checked') === 'true', await toggle.elementHandle());
      if (settingsPut?.['require_end_of_shift_checks'] !== true)
        throw new Error(`the switch was not saved: ${JSON.stringify(settingsPut)}`);
      await page.waitForTimeout(1500);
      await offCamera(async () => {
        await page.goto(`/scheduling?shift=${SHIFT.id}`);
        await settle(page);
      });
    });
    await shot('blocked', async () => {
      const closeOut = seen(page.getByRole('button', { name: 'Close out shift' }));
      await closeOut.waitFor();
      await centre(page, closeOut);
      await page.waitForTimeout(500);
      await tap(page, closeOut);
      const blocker = seen(page.getByText('Must fix before close-out: end-of-shift equipment checks incomplete'));
      await blocker.waitFor();
      await centre(page, blocker);
    });
    await shot('override', async () => {
      const box = seen(page.getByRole('checkbox', { name: 'Finalize anyway, with equipment checks outstanding' }));
      await centre(page, box);
      await page.waitForTimeout(400);
      await tap(page, box);
      const reason = seen(page.getByRole('textbox', { name: 'Reason for closing out with checks outstanding' }));
      await reason.waitFor();
      await tap(page, reason);
      await reason.pressSequentially(REASON, { delay: 35 });
      const submit = seen(page.getByRole('button', { name: /Close out shift/ }));
      await centre(page, submit);
      await page.waitForTimeout(400);
      await tap(page, submit);
      await page.waitForFunction(() => document.body.innerText.includes('finalized'));
      if (finalized?.['override_incomplete_checks'] !== true || finalized?.['override_reason'] !== REASON)
        throw new Error(`the override was not sent: ${JSON.stringify(finalized)}`);
      await centre(page, seen(page.getByText(/finalized/).first()));
      await page.waitForTimeout(2500);
    });
  });
});
