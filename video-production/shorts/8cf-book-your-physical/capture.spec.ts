import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8CF — "Booked Your Physical? Put It In", on a phone, as an ordinary
 * member with no medical-screening permission.
 *
 * The Physicals page (`/medical-screening/info`, open to every member) opens
 * with Your physicals: the Annual Physical, a requirement marked Required for
 * duty, due in three weeks ("Due by …"), so the box opens with "You are cleared
 * for duty." Set date books it for the first Tuesday at least four days out
 * at 9:30 AM with the confirmation email ticked (asserted: one PUT
 * /medical-screening/my/screenings/{id}/appointment carrying exactly
 * {scheduled_date, scheduled_time: "09:30", notify: true}), and the row reads
 * "Booked for … at 9:30 AM".
 *
 * The browser's clock then moves to that Tuesday afternoon, after the visit.
 * Mark done opens with Date it was done filled from the booking
 * (MyScreeningDoneDialog), and is asserted to POST
 * /medical-screening/my/screenings/{id}/complete with exactly
 * {completed_date} (the department offers no admin hours, so no times). The
 * row then reads "Up to date. Visit on …, waiting on the doctor": current_result in
 * medical_screening_service.py lets a visit waiting on the doctor (pending
 * review) stand only while the result before it still counted on the day. The
 * closing line describes the other case, a visit after the last one lapsed,
 * and is narrated, not shown. The mocked responses follow that.
 *
 * Every GET that reaches the fixtures' catch-all (which answers `{}`) is
 * recorded and fails the capture. Every name and place is invented.
 */

const REQ = 'req-annual-physical';
const DRUG = 'req-drug-screening';
const CLEARED = 'You are cleared for duty.';

/** The first Tuesday at least `from` days out. */
function tuesdayFrom(from: number): number {
  for (let offset = from; offset < from + 7; offset += 1) {
    if (zoneDay(offset).getUTCDay() === 2) return offset;
  }
  throw new Error('no Tuesday within a week');
}
const VISIT_OFFSET = tuesdayFrom(4);
const VISIT_DAY = zoneDay(VISIT_OFFSET);
const VISIT = dayKey(VISIT_DAY);
const NEXT_YEAR = (() => {
  const d = new Date(VISIT_DAY);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return dayKey(d);
})();
/** After the visit, so the member goes on time. */
const PHYSICAL_DUE = dayKey(zoneDay(21));
const DRUG_DUE = dayKey(zoneDay(200));

/** formatCalendarDate's output, so the on-screen text is asserted exactly. */
const calendar = (
  key: string,
  options: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric' }
) => new Date(`${key}T00:00:00Z`).toLocaleString('en-US', { ...options, timeZone: 'UTC' });
const LONG: Intl.DateTimeFormatOptions = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' };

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
  scheduling_instructions: 'Call the clinic to book, then add the date under Your physicals.',
  preparation_instructions: 'Bring photo ID and the questionnaire from Forms.',
  general_information: null,
  faq_entries: [],
  content_format: 'text',
  updated_at: '2026-12-01T12:00:00Z',
  documents: [],
  documents_folder_id: null,
  admin_hours_category_id: null,
};

type Stage = 'due' | 'booked' | 'done';

const state = {
  stage: 'due' as Stage,
  puts: [] as unknown[],
  posts: [] as unknown[],
  unmocked: new Set<string>(),
};

/** MyScreenings at each stage, as ScreeningSelfService.list_mine reports it. */
function mine(stage: Stage) {
  const physical = {
    requirement_id: REQ,
    requirement_name: 'Annual Physical',
    is_compliant: true,
    expiring_soon: stage !== 'done',
    due_date: stage === 'done' ? NEXT_YEAR : PHYSICAL_DUE,
    in_grace_period: false,
    last_done: stage === 'done' ? VISIT : dayKey(zoneDay(-344)),
    awaiting_result_since: stage === 'done' ? VISIT : null,
    self_recorded: stage === 'done',
    appointment:
      stage === 'booked' ? { record_id: 'rec-booked', scheduled_date: VISIT, scheduled_time: '09:30:00' } : null,
  };
  const drug = {
    requirement_id: DRUG,
    requirement_name: 'Drug Screening',
    is_compliant: true,
    expiring_soon: false,
    due_date: DRUG_DUE,
    in_grace_period: false,
    last_done: dayKey(zoneDay(-165)),
    self_recorded: false,
    appointment: null,
  };
  return {
    member_view: 'standing',
    // The earlier result is still in date, so the member's own entry changes nothing here.
    duty_clearance: 'cleared',
    items: [physical, drug],
    claims_admin_hours: false,
  };
}

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['events', 'scheduling', 'training', 'medical_screening'],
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
  await page.route('**/api/v1/medical-screening/info', (route) => json(route, INFO_PAGE));
  await page.route('**/api/v1/medical-screening/my/screenings', (route) => json(route, mine(state.stage)));
  await page.route(`**/api/v1/medical-screening/my/screenings/${REQ}/appointment`, (route) => {
    const req = route.request();
    if (req.method() !== 'PUT') return json(route, { detail: 'unexpected' }, 405);
    state.puts.push(req.postDataJSON());
    state.stage = 'booked';
    return json(route, { ...mine(state.stage), confirmation_sent: true });
  });
  await page.route(`**/api/v1/medical-screening/my/screenings/${REQ}/complete`, (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return json(route, { detail: 'unexpected' }, 405);
    state.posts.push(req.postDataJSON());
    state.stage = 'done';
    return json(route, { ...mine(state.stage), hours_claimed: false });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cf-book-your-physical', async ({ page }) => {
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
  await page.clock.setFixedTime(zoned(zoneDay(0), 10, 0));
  await signIn(page);
  await mock(page);
  await page.goto('/medical-screening/info');

  const main = page.getByRole('main');
  const panel = main.getByRole('region', { name: 'Your physicals' });
  const physicalRow = panel.getByRole('listitem').filter({ hasText: 'Annual Physical' });
  const duty = panel.getByText(CLEARED, { exact: true });
  await expect(panel).toBeVisible();
  await expect(duty).toBeVisible();
  await expect(physicalRow.getByText(`Due by ${calendar(PHYSICAL_DUE)}`, { exact: true })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Oakville Occupational Health' })).toBeVisible();
  await settle(page);

  await recordShots(page, '8cf-book-your-physical', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      await centre(page, panel.getByRole('list'));
      await page.waitForTimeout(1200);
    });

    const dialog = page.getByRole('dialog', { name: 'Set your appointment' });
    await shot('setdate', async () => {
      await tap(page, panel.getByRole('button', { name: 'Set date for Annual Physical' }));
      await dialog.waitFor();
      await page.waitForTimeout(500);
      const date = dialog.locator('#my-appointment-date');
      await tap(page, date);
      await date.fill(VISIT);
      await page.waitForTimeout(400);
      const time = dialog.locator('#my-appointment-time');
      await tap(page, time);
      await time.fill('09:30');
      await page.waitForTimeout(600);
    });

    await shot('save', async () => {
      const notify = dialog.getByRole('checkbox', { name: /Email me a confirmation with a calendar invite/ });
      await expect(notify).toBeChecked();
      await centre(page, notify);
      await page.waitForTimeout(1500);
      await tap(page, dialog.getByRole('button', { name: 'Save appointment' }));
      await expect.poll(() => state.puts.length).toBe(1);
      expect(state.puts[0]).toEqual({ scheduled_date: VISIT, scheduled_time: '09:30', notify: true });
      await expect(dialog).toBeHidden();
      await expect(page.getByText('Appointment saved. A confirmation is on its way.')).toBeVisible();
    });

    const booked = physicalRow.getByText(`Booked for ${calendar(VISIT, LONG)} at 9:30 AM`, { exact: true });
    await shot('booked', async () => {
      await expect(booked).toBeVisible();
      await centre(page, physicalRow);
      await page.waitForTimeout(1500);
    });

    const done = page.getByRole('dialog', { name: 'Mark it done' });
    await shot('markdone', async () => {
      // After the visit: that Tuesday afternoon.
      await page.clock.setFixedTime(zoned(VISIT_DAY, 14, 0));
      await page.waitForTimeout(600);
      await tap(page, physicalRow.getByRole('button', { name: 'Mark done for Annual Physical' }));
      await done.waitFor();
      await expect(done.locator('#my-done-date')).toHaveValue(VISIT);
      await expect(done.getByText('Claim the time as admin hours')).toHaveCount(0);
      await page.waitForTimeout(1800);
      await tap(page, done.getByRole('button', { name: 'Mark done', exact: true }));
      await expect.poll(() => state.posts.length).toBe(1);
      expect(state.posts[0]).toEqual({ completed_date: VISIT });
      await expect(done).toBeHidden();
      await expect(page.getByText('Marked done, waiting on the doctor.', { exact: true })).toBeVisible();
    });

    await shot('counts', async () => {
      const waiting = physicalRow.getByText(`Up to date. Visit on ${calendar(VISIT)}, waiting on the doctor`, {
        exact: true,
      });
      await expect(waiting).toBeVisible();
      await expect(booked).toHaveCount(0);
      await centre(page, physicalRow);
      await page.waitForTimeout(1500);
    });

    await shot('clearance', async () => {
      await expect(duty).toBeVisible();
      await centre(page, duty);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.puts).toHaveLength(1);
  expect(state.posts).toHaveLength(1);
  expect([...state.unmocked]).toEqual([]);
});
