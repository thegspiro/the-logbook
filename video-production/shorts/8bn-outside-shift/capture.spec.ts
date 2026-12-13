import { test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8BN — "Rode With Another Department? Log It".
 *
 * On a phone, as a member: Scheduling → My Shifts → Hours, the All shifts
 * list, then Log outside shift: a start two days ago at 7 AM, +12 hours, a
 * department and one of its apparatus from the officer-maintained list, and
 * Log shift. The entry joins the list and the year's hours at once.
 *
 * The POST mock follows `ExternalShiftHoursService.log`: the department has
 * not switched on `external_shifts_require_approval`, so the entry is stored
 * `counted`, with its date and hours derived from the times.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const TODAY = zoneDay(0);
const YEAR = TODAY.getUTCFullYear();
const MONTH = TODAY.getUTCMonth() + 1;
const SHIFT_DAY = zoneDay(-2);

const AGENCIES = [
  {
    id: 'ag-millbrook',
    name: 'Millbrook Fire District',
    is_active: true,
    evaluate_shifts: false,
    apparatus: [
      { id: 'ap-e41', agency_id: 'ag-millbrook', name: 'Engine 41', apparatus_type: 'Engine', is_active: true },
      { id: 'ap-t47', agency_id: 'ag-millbrook', name: 'Tanker 47', apparatus_type: 'Tanker', is_active: true },
    ],
  },
  {
    id: 'ag-clay',
    name: 'Clay Township VFD',
    is_active: true,
    evaluate_shifts: false,
    apparatus: [{ id: 'ap-r12', agency_id: 'ag-clay', name: 'Rescue 12', apparatus_type: 'Rescue', is_active: true }],
  },
];

const unitById = (id: string) => {
  for (const agency of AGENCIES) {
    const unit = agency.apparatus.find((u) => u.id === id);
    if (unit) return { agency, unit };
  }
  return null;
};

// Department shifts already on the member's record this year: a 12-hour day
// shift every few days, the last of them a week ago.
const departmentShifts = [7, 11, 15, 19, 24, 28].map((ago, i) => {
  const day = zoneDay(-ago);
  return {
    shift_id: `ds-${String(i)}`,
    shift_date: dayKey(day),
    start_time: zoned(day, 7, 0).toISOString(),
    end_time: zoned(day, 19, 0).toISOString(),
    hours: 12,
    calls: [3, 5, 2, 4, 6, 3][i] ?? 3,
    credited: true,
    on_call: false,
    unit: 'Engine 1',
    template_name: 'Day Shift',
    position: i % 2 ? 'Driver' : 'Firefighter',
  };
});

const externalEntry = (
  id: string,
  unitId: string,
  start: Date,
  hours: number,
  role: string | null
): Record<string, unknown> => {
  const found = unitById(unitId);
  const end = new Date(start.getTime() + hours * 3_600_000);
  return {
    id,
    user_id: TEST_USER.id,
    member_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
    shift_date: start.toLocaleDateString('en-CA', { timeZone: ZONE }),
    hours,
    start_at: start.toISOString(),
    end_at: end.toISOString(),
    external_apparatus_id: unitId,
    agency_name: found?.agency.name ?? '',
    apparatus_name: found?.unit.name ?? '',
    role,
    notes: null,
    status: 'counted',
    evaluation_status: null,
    reviewed_by: null,
    reviewer_name: null,
    reviewed_at: null,
    rejection_reason: null,
    created_at: end.toISOString(),
    updated_at: end.toISOString(),
  };
};

const externalShifts: Record<string, unknown>[] = [
  externalEntry('ex-1', 'ap-r12', zoned(zoneDay(-21), 18, 0), 12, 'Firefighter'),
];

const externalHours = () => externalShifts.reduce((sum, e) => sum + Number(e.hours), 0);

const month = (m: number) => {
  const current = m === MONTH;
  const shifts = current ? departmentShifts.length : m < MONTH ? 7 : 0;
  return {
    year: YEAR,
    month: m,
    shifts,
    hours: shifts * 12,
    calls: shifts * 4,
    pending_shifts: 0,
    pending_hours: 0,
    external_shifts: current ? externalShifts.length : 0,
    external_hours: current ? externalHours() : 0,
  };
};

function hoursHistory() {
  const months = Array.from({ length: 12 }, (_, i) => month(i + 1));
  const sum = (key: 'shifts' | 'hours' | 'calls' | 'external_shifts' | 'external_hours') =>
    months.reduce((total, m) => total + (m[key] ?? 0), 0);
  const totals = {
    shifts: sum('shifts'),
    hours: sum('hours'),
    calls: sum('calls'),
    pending_shifts: 0,
    pending_hours: 0,
    external_shifts: sum('external_shifts'),
    external_hours: sum('external_hours'),
  };
  const previous = month(MONTH - 1 || 12);
  return {
    year: YEAR,
    earliest_year: YEAR,
    timezone: ZONE,
    months,
    totals,
    all_time: totals,
    current_month: month(MONTH),
    previous_month: previous,
    years: [{ year: YEAR, totals, months }],
    department_label: 'Oakville FD',
    history: months.filter((m) => m.month <= MONTH),
    positions: [
      {
        position: 'Firefighter',
        shifts: Math.ceil(totals.shifts / 2),
        hours: Math.ceil(totals.shifts / 2) * 12,
        calls: 0,
      },
      {
        position: 'Driver',
        shifts: Math.floor(totals.shifts / 2),
        hours: Math.floor(totals.shifts / 2) * 12,
        calls: 0,
      },
    ],
  };
}

async function mockHours(page: Page) {
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) => json(route, hoursHistory()));
  await page.route('**/api/v1/scheduling/my-shift-history**', (route) =>
    json(route, {
      year: YEAR,
      department_shifts: departmentShifts,
      external_shifts: externalShifts,
      external_total: externalShifts.length,
    })
  );
  await page.route('**/api/v1/scheduling/external-hours/apparatus-options**', (route) =>
    json(route, { agencies: AGENCIES })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/scheduling/external-hours',
    async (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fallback();
      const body = req.postDataJSON() as {
        start_at: string;
        end_at: string;
        external_apparatus_id: string;
        role?: string;
      };
      const start = new Date(body.start_at);
      const hours = (new Date(body.end_at).getTime() - start.getTime()) / 3_600_000;
      const entry = externalEntry(
        `ex-${String(externalShifts.length + 1)}`,
        body.external_apparatus_id,
        start,
        hours,
        body.role ?? null
      );
      externalShifts.unshift(entry);
      return json(route, entry, 201);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8bn-outside-shift', async ({ page }) => {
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
  await signIn(page, { permissions: ['scheduling.view'] });
  await mockHours(page);
  await page.goto('/scheduling?tab=my-shifts&view=hours');
  await settle(page);

  const main = page.getByRole('main');
  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const dialog = page.getByRole('dialog');
  const logButton = seen(main.getByRole('button', { name: 'Log outside shift' }));

  await recordShots(page, '8bn-outside-shift', async (shot) => {
    await shot('hook', async () => {
      await logButton.waitFor();
      await centre(page, logButton);
    });
    await shot('start', async () => {
      await tap(page, logButton);
      const startDate = dialog.getByRole('textbox', { name: 'Start', exact: true });
      await startDate.waitFor();
      await page.waitForTimeout(500);
      await startDate.fill(dayKey(SHIFT_DAY));
      await page.waitForTimeout(400);
      await choose(page, dialog.getByRole('combobox', { name: 'Start time hour' }), '7');
      await page.waitForTimeout(300);
      await tap(page, dialog.getByRole('button', { name: '+12 hours' }));
      await dialog.getByText(/Counts as/).waitFor();
      await page.waitForTimeout(500);
    });
    await shot('pick', async () => {
      const department = dialog.getByRole('combobox', { name: 'Department' });
      await department.scrollIntoViewIfNeeded();
      await choose(page, department, 'ag-millbrook');
      await page.waitForTimeout(400);
      await choose(page, dialog.getByRole('combobox', { name: 'Apparatus' }), 'ap-e41');
      await page.waitForTimeout(400);
      const position = dialog.getByRole('textbox', { name: /^Position/ });
      await tap(page, position);
      await position.pressSequentially('Firefighter', { delay: 45 });
      await page.waitForTimeout(400);
    });
    await shot('save', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Log shift', exact: true }));
      await page.getByText('Shift logged').waitFor();
      await dialog.waitFor({ state: 'hidden' });
      await centre(page, seen(main.getByText('Engine 41 · Firefighter')));
    });
    await shot('officer', async () => {
      await page.waitForTimeout(400);
    });
  });
});
