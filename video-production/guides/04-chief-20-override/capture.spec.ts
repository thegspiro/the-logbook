import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';

/**
 * Fire Chief guide, Chapter 3 — "The Chief's Override", on a landscape tablet.
 *
 * Training Admin › Compliance Matrix, as the Chief (the E2E fixture user;
 * the matrix's `can_override` is what the backend sends a Chief-position
 * holder). "Company Drills" is a Session Attendance requirement, 60% of the
 * year's drills, with the Chief's override allowed. Morgan Reyes has 2 of 3
 * sessions. The Chief opens Chief override, keeps the requirement's period as
 * the dates, writes the reason and records it; the POST is asserted. The
 * matrix is fetched again, and the cell reads met, "Met by the Chief's
 * override", with the real count still shown, and the override listed with
 * Revoke beside it.
 *
 * The mock follows `tally_session_attendance`: an override covering the
 * grading date meets the requirement whatever the count, and the cell keeps
 * `progress_current`. Every name and figure is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const YEAR = zoneDay(0).getUTCFullYear();
const TODAY = zoneDay(0).toISOString().slice(0, 10);
const WINDOW_START = `${String(YEAR)}-01-01`;
const WINDOW_END = `${String(YEAR)}-12-31`;
const REASON =
  'Deployed with the National Guard from March to August; attended every drill held while home. Approved at the officers meeting.';

type Person = { id: string; first: string; last: string };
const person = (id: string, first: string, last: string): Person => ({ id, first, last });
const MORGAN = person('u-morgan', 'Morgan', 'Reyes');
const PEOPLE = [
  person('u-kara', 'Kara', 'Smithers'),
  MORGAN,
  person('u-riley', 'Riley', 'Park'),
  person('u-avery', 'Avery', 'Brooks'),
  person('u-sam', 'Sam', 'Ortiz'),
  person('u-dana', 'Dana', 'Smiley'),
];
const filed = (p: Person) => `${p.last}, ${p.first}`;
const full = (p: Person) => `${p.first} ${p.last}`;

const HOURS = 'Annual Training Hours';
const DRILLS = 'Company Drills';

const REQUIREMENTS = [
  { id: 'rq-hours', name: HOURS, requirement_type: 'hours', frequency: 'annual', target: 24, target_unit: 'hours' },
  {
    id: 'rq-drills',
    name: DRILLS,
    requirement_type: 'session_attendance',
    frequency: 'annual',
    target: 60,
    target_unit: 'percent_of_sessions',
    can_override: true,
  },
];

// Hours this year, drills attended, drills needed.
const FIGURES: Record<string, [number, number]> = {
  'u-kara': [30, 4],
  'u-morgan': [26, 2],
  'u-riley': [28, 5],
  'u-avery': [31, 4],
  'u-sam': [25, 3],
  'u-dana': [27, 4],
};
const NEEDED = 3;

interface Override {
  id: string;
  requirement_id: string;
  user_id: string;
  member_name: string;
  start_date: string;
  end_date: string;
  reason: string;
  granted_by_name: string;
  granted_at: string;
  revoked_at: string | null;
}

const overrides: Override[] = [];
const posted: unknown[] = [];

const overriddenNow = (userId: string) =>
  overrides.some((o) => o.user_id === userId && !o.revoked_at && o.start_date <= TODAY && TODAY <= o.end_date);

const matrix = () => ({
  members: PEOPLE.map((p) => {
    const [hours, drills] = FIGURES[p.id] ?? [0, 0];
    const overridden = overriddenNow(p.id);
    const drillsMet = drills >= NEEDED || overridden;
    const met = (hours >= 24 ? 1 : 0) + (drillsMet ? 1 : 0);
    return {
      user_id: p.id,
      member_name: filed(p),
      membership_type: 'active',
      member_class: 'operational',
      requirements: [
        {
          requirement_id: 'rq-hours',
          requirement_name: HOURS,
          status: hours >= 24 ? 'completed' : 'in_progress',
          progress_current: hours,
          progress_required: 24,
          progress_unit: 'hours',
          window_start: WINDOW_START,
          window_end: WINDOW_END,
        },
        {
          requirement_id: 'rq-drills',
          requirement_name: DRILLS,
          status: drillsMet ? 'completed' : 'in_progress',
          progress_current: drills,
          progress_required: NEEDED,
          progress_unit: 'sessions',
          window_start: WINDOW_START,
          window_end: WINDOW_END,
          ...(overridden && drills < NEEDED ? { overridden: true } : {}),
        },
      ],
      completion_pct: Math.round((met / 2) * 100),
      requirements_met: met,
      requirements_total: 2,
      standing: met === 2 ? 'compliant' : 'non_compliant',
    };
  }),
  requirements: REQUIREMENTS,
  as_of: TODAY,
  threshold_type: 'percentage',
  generated_at: new Date().toISOString(),
});

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function mock(page: Page) {
  await page.route('**/api/v1/training/compliance-matrix**', (route) => json(route, matrix()));
  await page.route('**/api/v1/training/requirements/rq-drills/overrides**', (route) => {
    const req = route.request();
    if (req.method() === 'GET') return json(route, overrides);
    if (req.method() !== 'POST') return route.fallback();
    const body = req.postDataJSON() as { user_id: string; start_date: string; end_date: string; reason: string };
    posted.push(body);
    const target = PEOPLE.find((p) => p.id === body.user_id);
    const created: Override = {
      id: `ov-${String(overrides.length + 1)}`,
      requirement_id: 'rq-drills',
      user_id: body.user_id,
      member_name: target ? full(target) : body.user_id,
      start_date: body.start_date,
      end_date: body.end_date,
      reason: body.reason,
      granted_by_name: 'Alex Tester',
      granted_at: new Date().toISOString(),
      revoked_at: null,
    };
    overrides.push(created);
    return json(route, created, 201);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-20-override', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'training.view', 'training.manage'] });
  await mock(page);
  await page.goto('/training/admin?page=dashboard&tab=compliance');

  const main = page.getByRole('main');
  const queue = main.getByRole('navigation', { name: 'Compliance queue' });
  await queue.waitFor({ timeout: 15_000 });
  await settle(page);
  const detailName = (p: Person) => main.getByRole('heading', { level: 3, name: filed(p) });
  const overrideButton = main.getByRole('button', { name: 'Chief override', exact: true });

  await recordShots(page, '04-chief-20-override', async (shot) => {
    await shot('matrix', async () => {
      await tap(page, queue.getByRole('button', { name: new RegExp(filed(MORGAN)) }));
      await expect(detailName(MORGAN)).toBeVisible();
      const count = main.getByText(`2 of ${String(NEEDED)} sessions`);
      await expect(count).toBeVisible();
      await centre(page, count);
      await page.waitForTimeout(2500);
    });

    await shot('open', async () => {
      await expect(overrideButton).toHaveCount(1);
      await centre(page, overrideButton);
      await tap(page, overrideButton);
      await expect(main.getByText(`Chief override for ${filed(MORGAN)}`)).toBeVisible();
      await expect(main.getByRole('textbox', { name: 'From' })).toHaveValue(WINDOW_START);
      await expect(main.getByRole('textbox', { name: 'To' })).toHaveValue(WINDOW_END);
      await centre(page, main.getByLabel('Reason'));
      await page.waitForTimeout(2000);
    });

    await shot('reason', async () => {
      const reason = main.getByLabel('Reason');
      await tap(page, reason);
      await reason.pressSequentially(REASON, { delay: 18 });
      await page.waitForTimeout(600);
      await tap(page, main.getByRole('button', { name: 'Record override' }));
      await expect(page.getByText(`Override recorded for ${filed(MORGAN)}`)).toBeVisible();
      expect(posted.at(-1)).toEqual({
        user_id: MORGAN.id,
        start_date: WINDOW_START,
        end_date: WINDOW_END,
        reason: REASON,
      });
      await page.waitForTimeout(1200);
    });

    await shot('met', async () => {
      const note = main.getByText("Met by the Chief's override");
      await expect(note).toBeVisible();
      await expect(main.getByText(`2 of ${String(NEEDED)} sessions`)).toBeVisible();
      await centre(page, note);
      await page.waitForTimeout(2500);
    });

    await shot('revoke', async () => {
      // Recording reloads the matrix, which closes the control again.
      if (!(await main.getByRole('button', { name: 'Revoke' }).isVisible())) {
        await centre(page, overrideButton);
        await tap(page, overrideButton);
      }
      const revoke = main.getByRole('button', { name: 'Revoke' });
      await expect(revoke).toBeVisible();
      await expect(main.getByText(REASON, { exact: false })).toBeVisible();
      await centre(page, revoke);
      await page.waitForTimeout(2500);
    });

    await shot('outro', async () => {
      await centre(page, detailName(MORGAN));
      await settle(page);
    });
  });
});
