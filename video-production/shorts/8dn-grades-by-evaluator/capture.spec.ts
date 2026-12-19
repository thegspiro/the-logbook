import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  prepare,
  recordShots,
  settle,
  zoneDay,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DN — "Spot the Evaluator Who Grades Everyone the Same", on a phone,
 * as an officer holding evaluations.view_all (and no other evaluations
 * grant, so the page offers no drafting).
 *
 * All evaluations lists last year's period, 14 reviews under three invented
 * evaluators, 13 of them finalized, plus two in progress this year so the
 * Period list has a choice. Choosing last year's period shows Period results
 * ("13 of 14 complete" and the grade chips the list's own rows give) and,
 * at its foot, Grades by evaluator. The spread is worked out here the way
 * EvaluationService.grade_spread does: finalized rows only, under the
 * evaluator each row stands under, a grade outside the five labels
 * (OVERALL_LEVELS) counted as `other`, evaluators sorted by name. One review
 * is on a weighted form, whose overall reads "84% (weighted)" as
 * standing_overall words it, so Not on the five grades shows.
 *
 * Nothing on this page writes: the capture asserts the grade spread is read
 * with period_id of the period chosen, and that no request other than a GET
 * reaches the API. Every GET the signIn fixtures' catch-all answers with `{}`
 * is recorded and fails the capture. Every name is invented.
 */

const PERMISSIONS = [...TEST_USER.permissions, 'evaluations.view_all'];

const YEAR = zoneDay(0).getUTCFullYear();
const LAST = String(YEAR - 1);
const THIS = String(YEAR);

const LAST_PERIOD = { id: 'per-last', name: `${LAST} annual reviews`, start: `${LAST}-01-01`, end: `${LAST}-12-31` };
const THIS_PERIOD = { id: 'per-this', name: `${THIS} annual reviews`, start: `${THIS}-01-01`, end: `${THIS}-12-31` };

const LEVELS = ['Unsatisfactory', 'Needs improvement', 'Meets expectations', 'Exceeds expectations', 'Outstanding'];
const WEIGHTED = '84% (weighted)';

const TURNER = { id: 'u-turner', name: 'Alex Turner' };
const HARPER = { id: 'u-harper', name: 'Jamie Harper' };
const DELGADO = { id: 'u-delgado', name: 'Pat Delgado' };

type Person = { id: string; name: string };
interface Row {
  member: string;
  evaluator: Person;
  grade: string | null;
  form?: string;
}

/** Last year's reviews: Turner rates everyone the same, Harper harder. */
const LAST_YEAR: Row[] = [
  { member: 'Avery Brooks', evaluator: TURNER, grade: 'Outstanding' },
  { member: 'Sam Ortiz', evaluator: TURNER, grade: 'Outstanding' },
  { member: 'Riley Park', evaluator: TURNER, grade: 'Outstanding' },
  { member: 'Morgan Reyes', evaluator: TURNER, grade: 'Outstanding' },
  { member: 'Dana Smiley', evaluator: HARPER, grade: 'Needs improvement' },
  { member: 'Taylor Quinn', evaluator: HARPER, grade: 'Unsatisfactory' },
  { member: 'Drew Halvorsen', evaluator: HARPER, grade: 'Needs improvement' },
  { member: 'Jesse Moreau', evaluator: HARPER, grade: 'Meets expectations' },
  { member: 'Quinn Abernathy', evaluator: DELGADO, grade: 'Meets expectations' },
  { member: 'Logan Pike', evaluator: DELGADO, grade: 'Exceeds expectations' },
  { member: 'Reese Calloway', evaluator: DELGADO, grade: 'Exceeds expectations' },
  { member: 'Toni Marchetti', evaluator: DELGADO, grade: 'Meets expectations' },
  { member: 'Blair Okafor', evaluator: DELGADO, grade: WEIGHTED, form: 'Probationary Review' },
  // Still in progress: counted in "of 14", not in the spread.
  { member: 'Emery Lindqvist', evaluator: DELGADO, grade: null },
];
const THIS_YEAR: Row[] = [
  { member: 'Avery Brooks', evaluator: TURNER, grade: null },
  { member: 'Dana Smiley', evaluator: HARPER, grade: null },
];

const slug = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, '-');

function summary(row: Row, period: typeof LAST_PERIOD) {
  const finalized = row.grade !== null;
  return {
    id: `ev-${period.id}-${slug(row.member)}`,
    member: { id: `u-${slug(row.member)}`, name: row.member },
    evaluator: row.evaluator,
    period_id: period.id,
    period_name: period.name,
    period_start: period.start,
    period_end: period.end,
    template_name: row.form ?? 'Annual Member Evaluation',
    kind: row.form ? 'probationary' : 'annual',
    status: finalized ? 'finalized' : 'in_progress',
    current_step: finalized ? null : 'Evaluator',
    current_step_due: finalized ? null : `${period === LAST_PERIOD ? THIS : String(YEAR + 1)}-01-31`,
    created_at: `${period.start}T15:00:00Z`,
    overall_grade: row.grade,
  };
}

const ROWS = [...THIS_YEAR.map((r) => summary(r, THIS_PERIOD)), ...LAST_YEAR.map((r) => summary(r, LAST_PERIOD))];

/** EvaluationService.grade_spread over the rows above. */
function spread(periodId: string) {
  const tally = () => ({ counts: LEVELS.map(() => 0), other: 0, total: 0 });
  const department = tally();
  const byEvaluator = new Map<string, { evaluator_id: string | null; name: string } & ReturnType<typeof tally>>();
  for (const row of ROWS.filter((r) => r.period_id === periodId && r.status === 'finalized')) {
    const entry = byEvaluator.get(row.evaluator.id) ?? {
      evaluator_id: row.evaluator.id,
      name: row.evaluator.name,
      ...tally(),
    };
    byEvaluator.set(row.evaluator.id, entry);
    for (const counted of [entry, department]) {
      counted.total += 1;
      const index = LEVELS.indexOf(row.overall_grade ?? '');
      if (index === -1) counted.other += 1;
      else counted.counts[index] = (counted.counts[index] ?? 0) + 1;
    }
  }
  return {
    levels: LEVELS,
    evaluators: [...byEvaluator.values()].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase())),
    department,
  };
}

const state = {
  spreadReads: [] as string[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, permissions: PERMISSIONS }));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['events', 'scheduling', 'training', 'reports'],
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
  await page.route('**/api/v1/evaluations**', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^.*\/api\/v1/, '');
    if (req.method() !== 'GET') {
      state.writes.push(`${req.method()} ${path}`);
      return json(route, { detail: 'unexpected' }, 405);
    }
    if (path === '/evaluations') return json(route, ROWS);
    if (path === '/evaluations/attention') return json(route, { mine: 0, overdue: 0 });
    if (path === '/evaluations/removed') return json(route, []);
    if (path === '/evaluations/grade-spread') {
      const periodId = url.searchParams.get('period_id') ?? '';
      state.spreadReads.push(periodId);
      return json(route, spread(periodId));
    }
    return json(route, { detail: 'Not found' }, 404);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8dn-grades-by-evaluator', async ({ page }) => {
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
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);

  const main = page.getByRole('main');
  const picker = main.locator('#evaluation-period');
  const results = main.getByRole('region', { name: 'Period results' });
  const spreadHeading = results.getByRole('heading', { name: 'Grades by evaluator' });
  const line = (name: string, total: number) => results.getByRole('listitem').filter({ hasText: `${name} (${total})` });
  const count = (item: ReturnType<typeof line>, label: string) =>
    item
      .locator('dl > div')
      .filter({ has: page.getByText(label, { exact: true }) })
      .locator('dd');

  await page.goto('/reports/evaluations/conduct');
  await expect(main.getByRole('heading', { name: 'All evaluations' })).toBeVisible();
  await expect(picker.locator('option')).toHaveCount(3);
  await expect(picker.locator('option:checked')).toHaveText('All periods');
  await expect(results).toHaveCount(0);
  await settle(page);

  await recordShots(page, '8dn-grades-by-evaluator', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await centre(page, picker);
      await page.waitForTimeout(600);
      await choose(page, picker, LAST_PERIOD.id);
      await expect(picker.locator('option:checked')).toHaveText(LAST_PERIOD.name);
      await expect(results).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('results', async () => {
      await expect(results.getByText('13 of 14 complete', { exact: true })).toBeVisible();
      await expect(results.locator(':scope > dl > div')).toHaveCount(6);
      await centre(page, results.getByRole('heading', { name: 'Period results' }));
      await page.waitForTimeout(1500);
    });

    const department = results.getByRole('listitem').filter({ hasText: 'Whole department (13)' });
    await shot('department', async () => {
      await expect(spreadHeading).toBeVisible();
      // Dev React mounts effects twice; every read is for the period chosen.
      expect(state.spreadReads.length).toBeGreaterThan(0);
      expect(new Set(state.spreadReads)).toEqual(new Set([LAST_PERIOD.id]));
      await centre(page, spreadHeading);
      await page.waitForTimeout(1200);
      await expect(count(department, 'Unsatisfactory')).toHaveText('1');
      await expect(count(department, 'Needs improvement')).toHaveText('2');
      await expect(count(department, 'Meets expectations')).toHaveText('3');
      await expect(count(department, 'Exceeds expectations')).toHaveText('2');
      await expect(count(department, 'Outstanding')).toHaveText('4');
      await centre(page, department);
      await page.waitForTimeout(1200);
    });

    const turner = line(TURNER.name, 4);
    const harper = line(HARPER.name, 4);
    const delgado = line(DELGADO.name, 5);
    await shot('evaluators', async () => {
      await expect(results.getByRole('listitem')).toHaveCount(4);
      await expect(results.getByRole('listitem').nth(1)).toContainText(`${TURNER.name} (4)`);
      await expect(results.getByRole('listitem').nth(2)).toContainText(`${HARPER.name} (4)`);
      await expect(results.getByRole('listitem').nth(3)).toContainText(`${DELGADO.name} (5)`);
      await centre(page, harper);
      await page.waitForTimeout(1500);
    });

    await shot('spot', async () => {
      await centre(page, turner);
      await expect(count(turner, 'Outstanding')).toHaveText('4');
      await expect(count(turner, 'Meets expectations')).toHaveText('0');
      await page.waitForTimeout(2500);
      await expect(count(harper, 'Unsatisfactory')).toHaveText('1');
      await expect(count(harper, 'Needs improvement')).toHaveText('2');
      await expect(count(harper, 'Outstanding')).toHaveText('0');
      await centre(page, harper);
      await page.waitForTimeout(1500);
    });

    await shot('other', async () => {
      await expect(count(delgado, 'Not on the five grades')).toHaveText('1');
      await expect(count(turner, 'Not on the five grades')).toHaveCount(0);
      await expect(count(department, 'Not on the five grades')).toHaveText('1');
      await centre(page, delgado);
      await page.waitForTimeout(1500);
    });

    await shot('noflag', async () => {
      await centre(page, spreadHeading);
      await page.waitForTimeout(2000);
    });
  });

  expect(new Set(state.spreadReads)).toEqual(new Set([LAST_PERIOD.id]));
  expect(state.writes).toEqual([]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
