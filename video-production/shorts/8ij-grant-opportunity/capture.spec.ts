import { expect, test, type Page, type Route } from '@playwright/test';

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
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8IJ — "Adding a Grant Opportunity", on a phone.
 *
 * Grants & Fundraising › Opportunities (GrantOpportunitiesPage.tsx) lists the
 * four programs every department is seeded with (grant_federal_programs.py:
 * recurring deadlines, no dates, no award range). Add Opportunity opens Add
 * Grant Opportunity (GrantOpportunityFormPage.tsx): Program name, Agency or
 * funder, Category Equipment (from the Other default) and Who is eligible.
 *
 * The award range is typed as 5000 to 500, and Add opportunity is refused in
 * the browser by validateOpportunity — "The largest award cannot be below the
 * smallest." — with nothing sent. The largest is corrected to 50000, Deadline
 * set to Fixed date with a date 52 days out, and an example.org application
 * link added, and Add opportunity sends POST /grants, asserted exactly.
 * The library then lists the new program first (list_opportunities sorts by
 * deadline, nulls last, then id), Equipment, $5,000 - $50,000 and its date;
 * Details shows Eligibility Criteria and Application Website. That POST is the
 * only write.
 *
 * The stand-in server applies GrantOpportunityCreate (name 1–255, the length
 * limits, amounts 0 to MAX_AMOUNT, a match of 0–100, the category and deadline
 * lists, an ISO date, validate_external_http_url on both links), the model's
 * defaults (active, no match), and answers amounts as Numeric(12, 2) strings.
 *
 * The browser's clock is fixed at 10 AM on the render day. The program, the
 * funder and the state are invented.
 */

const ORG = '00000000-0000-4000-8000-000000000001';
const NEW_ID = '00000000-0000-4000-8000-000000000091';
const PROGRAM = 'Northvale Fire Equipment Grant';
const AGENCY = 'Northvale State Fire Marshal';
const ELIGIBLE = 'Volunteer departments serving under 25,000 residents.';
const APPLY_URL = 'https://firegrants.example.org/apply';
const DEADLINE_OFFSET = 52;

/** schemas/grant.py. */
const MAX_AMOUNT = 100_000_000;
const CATEGORIES = [
  'equipment',
  'staffing',
  'training',
  'prevention',
  'facilities',
  'vehicles',
  'wellness',
  'community',
  'other',
];
const DEADLINE_TYPES = ['fixed', 'recurring', 'rolling'];

type Row = Record<string, unknown>;

/** A Numeric(12, 2) or Numeric(5, 2) column as the response serializes it. */
const money = (v: unknown) => (v == null ? null : Number(v).toFixed(2));

/** The rows grant_federal_programs.py seeds, as GrantOpportunityResponse. */
function seeded(stamp: string): Row[] {
  const base = {
    organizationId: ORG,
    description: null,
    eligibleUses: null,
    typicalAwardMin: null,
    typicalAwardMax: null,
    eligibilityCriteria: null,
    applicationUrl: null,
    programUrl: null,
    matchRequired: false,
    matchPercentage: null,
    matchDescription: null,
    deadlineType: 'recurring',
    deadlineDate: null,
    recurringSchedule: null,
    requiredDocuments: null,
    tags: null,
    notes: null,
    isActive: true,
    createdBy: null,
    createdAt: stamp,
    updatedAt: stamp,
  };
  return [
    ['11', 'AFG', 'Assistance to Firefighters Grant (AFG)', 'FEMA', 'equipment'],
    ['12', 'SAFER', 'Staffing for Adequate Fire and Emergency Response (SAFER)', 'FEMA', 'staffing'],
    ['13', 'FP&S', 'Fire Prevention & Safety (FP&S)', 'FEMA', 'prevention'],
    ['14', 'FIREHOUSE_SUBS', 'Firehouse Subs Public Safety Foundation', 'Firehouse Subs Foundation', 'equipment'],
  ].map(([n, code, name, agency, category]) => ({
    ...base,
    id: `00000000-0000-4000-8000-0000000000${n}`,
    federalProgramCode: code,
    name,
    agency,
    category,
  }));
}

function fixtures() {
  const today = zoneDay(0);
  return {
    now: zoned(today, 10, 0),
    stamp: zoned(zoneDay(-200), 9, 0).toISOString(),
    deadline: dayKey(zoneDay(DEADLINE_OFFSET)),
  };
}

type Fixtures = ReturnType<typeof fixtures>;

const state = {
  opportunities: [] as Row[],
  writes: [] as { method: string; path: string; body: unknown }[],
  unmocked: new Set<string>(),
};

/** validate_external_http_url, then the 500-character limit. */
function badUrl(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== 'string') return 'Input should be a valid string';
  const cleaned = value.trim();
  if (!cleaned) return null;
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return 'Value error, URL must be an absolute HTTP or HTTPS URL';
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) {
    return 'Value error, URL must be an absolute HTTP or HTTPS URL';
  }
  if (cleaned.length > 500) return 'String should have at most 500 characters';
  return null;
}

/** The 422 GrantOpportunityCreate would answer, or null. */
function refuseOpportunity(body: Row): { loc: string; msg: string } | null {
  const name = body.name;
  if (typeof name !== 'string' || name.length < 1 || name.length > 255) return { loc: 'name', msg: 'Invalid name' };
  const limits: [string, number][] = [
    ['agency', 255],
    ['matchDescription', 500],
    ['federalProgramCode', 50],
  ];
  for (const [key, max] of limits) {
    const v = body[key];
    if (v != null && (typeof v !== 'string' || v.length > max)) return { loc: key, msg: 'Too long' };
  }
  for (const key of ['typicalAwardMin', 'typicalAwardMax']) {
    if (body[key] == null) continue;
    const n = Number(body[key]);
    if (!Number.isFinite(n) || n < 0 || n > MAX_AMOUNT) return { loc: key, msg: 'Invalid amount' };
  }
  if (body.matchPercentage != null) {
    const n = Number(body.matchPercentage);
    if (!Number.isFinite(n) || n < 0 || n > 100) return { loc: 'matchPercentage', msg: 'Invalid percentage' };
  }
  if ('matchRequired' in body && typeof body.matchRequired !== 'boolean') {
    return { loc: 'matchRequired', msg: 'Input should be a valid boolean' };
  }
  if (body.category != null && !CATEGORIES.includes(String(body.category))) return { loc: 'category', msg: 'Invalid' };
  if (body.deadlineType != null && !DEADLINE_TYPES.includes(String(body.deadlineType))) {
    return { loc: 'deadlineType', msg: 'Invalid' };
  }
  if (body.deadlineDate != null && !/^\d{4}-\d{2}-\d{2}$/.test(String(body.deadlineDate))) {
    return { loc: 'deadlineDate', msg: 'Input should be a valid date' };
  }
  for (const key of ['applicationUrl', 'programUrl']) {
    const msg = badUrl(body[key]);
    if (msg) return { loc: key, msg };
  }
  return null;
}

/** list_opportunities: deadline_date ascending with NULLs last, then id. */
function ordered(rows: Row[]): Row[] {
  return [...rows].sort((a, b) => {
    const [da, db] = [a.deadlineDate as string | null, b.deadlineDate as string | null];
    if ((da == null) !== (db == null)) return da == null ? 1 : -1;
    if (da != null && db != null && da !== db) return da < db ? -1 : 1;
    return String(a.id) < String(b.id) ? -1 : 1;
  });
}

async function mock(page: Page, f: Fixtures) {
  state.opportunities = seeded(f.stamp);

  const grants = async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1\/grants/, '');
    const method = req.method();

    if (path === '' && method === 'GET') {
      const activeOnly = url.searchParams.get('active_only') !== 'false';
      const category = url.searchParams.get('category');
      const search = url.searchParams.get('search')?.toLowerCase();
      return json(
        route,
        ordered(
          state.opportunities.filter(
            (o) =>
              (!activeOnly || o.isActive === true) &&
              (!category || o.category === category) &&
              (!search ||
                [o.name, o.agency, o.description].some((v) =>
                  String(v ?? '')
                    .toLowerCase()
                    .includes(search)
                ))
          )
        )
      );
    }
    if (path === '' && method === 'POST') {
      const body = req.postDataJSON() as Row;
      const bad = refuseOpportunity(body);
      if (bad) return json(route, { detail: [{ loc: ['body', bad.loc], msg: bad.msg }] }, 422);
      const stamp = f.now.toISOString();
      const clean = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
      const row: Row = {
        id: NEW_ID,
        organizationId: ORG,
        name: body.name,
        agency: body.agency ?? null,
        description: body.description ?? null,
        eligibleUses: body.eligibleUses ?? null,
        typicalAwardMin: money(body.typicalAwardMin),
        typicalAwardMax: money(body.typicalAwardMax),
        eligibilityCriteria: body.eligibilityCriteria ?? null,
        applicationUrl: clean(body.applicationUrl),
        programUrl: clean(body.programUrl),
        // The model's default.
        matchRequired: body.matchRequired ?? false,
        matchPercentage: money(body.matchPercentage),
        matchDescription: body.matchDescription ?? null,
        deadlineType: body.deadlineType ?? null,
        deadlineDate: body.deadlineDate ?? null,
        recurringSchedule: null,
        requiredDocuments: null,
        tags: null,
        category: body.category ?? null,
        federalProgramCode: body.federalProgramCode ?? null,
        notes: body.notes ?? null,
        isActive: true,
        createdBy: TEST_USER.id,
        createdAt: stamp,
        updatedAt: stamp,
      };
      state.opportunities = [...state.opportunities, row];
      return json(route, row, 201);
    }
    return route.fallback();
  };

  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['grants'], module_settings: {} })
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
  await page.route(/\/api\/v1\/grants(\/.*)?(\?.*)?$/, grants);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ij-grant-opportunity', async ({ page }) => {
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
  // Every write the app sends, whoever answers it.
  page.on('request', (r) => {
    if (r.method() === 'GET' || !r.url().includes('/api/v1/')) return;
    let body: unknown = null;
    try {
      body = r.postDataJSON();
    } catch {
      body = r.postData();
    }
    state.writes.push({ method: r.method(), path: new URL(r.url()).pathname, body });
  });
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const f = fixtures();

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage'] });
  await mock(page, f);
  await page.goto('/grants/opportunities');
  await settle(page);

  const main = page.getByRole('main');
  const field = (key: string) => main.locator(`#opportunity-field-${key}`);
  const submit = main.getByRole('button', { name: 'Add opportunity', exact: true });
  const card = main.locator('div.card').filter({ has: page.getByRole('heading', { name: PROGRAM, exact: true }) });
  // formatDate: toLocaleDateString('en-US') of a calendar date, as M/D/YYYY.
  const [y, m, d] = f.deadline.split('-').map(Number);
  const shownDeadline = `${m ?? 0}/${d ?? 0}/${y ?? 0}`;

  const type = async (key: string, value: string, delay = 15) => {
    const box = field(key);
    await tap(page, box);
    await box.pressSequentially(value, { delay });
    await page.waitForTimeout(120);
  };

  await recordShots(page, '8ij-grant-opportunity', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Grant Opportunities', exact: true })).toBeVisible();
      await expect(main.getByText('Browse grant programs and start an application')).toBeVisible();
      await expect(main.locator('div.card h3')).toHaveText([
        'Assistance to Firefighters Grant (AFG)',
        'Staffing for Adequate Fire and Emergency Response (SAFER)',
        'Fire Prevention & Safety (FP&S)',
        'Firehouse Subs Public Safety Foundation',
      ]);
      await page.waitForTimeout(1000);
      await tap(page, main.getByRole('button', { name: 'Add Opportunity', exact: true }));
      await page.waitForURL('**/grants/opportunities/new');
      await expect(main.getByRole('heading', { name: 'Add Grant Opportunity', exact: true })).toBeVisible();
      await settle(page);
    });

    await shot('program', async () => {
      await expect(field('name')).toHaveAttribute('aria-required', 'true');
      await type('name', PROGRAM);
      await type('agency', AGENCY);
      const category = field('category');
      await expect(category.locator('option')).toHaveText([
        'Equipment',
        'Staffing',
        'Training',
        'Prevention',
        'Facilities',
        'Vehicles',
        'Wellness',
        'Community',
        'Other',
      ]);
      await expect(category).toHaveValue('other');
      await choose(page, category, 'equipment');
      await expect(category.locator('option:checked')).toHaveText('Equipment');
    });

    await shot('eligible', async () => {
      await type('eligibilityCriteria', ELIGIBLE, 12);
    });

    await shot('range', async () => {
      await type('typicalAwardMin', '5000', 60);
      await type('typicalAwardMax', '500', 60);
      await tap(page, submit);
      await page.getByText('Fix the fields marked below.').first().waitFor();
      const error = main.locator('#opportunity-field-typicalAwardMax-error');
      await expect(error).toHaveText('The largest award cannot be below the smallest.');
      await expect(field('typicalAwardMax')).toBeFocused();
      await centre(page, field('typicalAwardMax'));
      await page.waitForTimeout(600);
      expect(state.writes).toEqual([]);
    });

    await shot('deadline', async () => {
      // An error notice stays until it is closed (App.tsx's Toaster).
      await tap(page, page.getByRole('button', { name: 'Close this notice' }));
      await expect(page.getByText('Fix the fields marked below.')).toHaveCount(0);
      const max = field('typicalAwardMax');
      await tap(page, max);
      await max.press('ControlOrMeta+a');
      await max.pressSequentially('50000', { delay: 60 });
      await expect(max).toHaveValue('50000');
      await expect(main.locator('#opportunity-field-typicalAwardMax-error')).toHaveCount(0);
      await page.waitForTimeout(300);
      const deadline = field('deadlineType');
      await expect(deadline.locator('option')).toHaveText([
        'Not known',
        'Fixed date',
        'Recurring (each cycle)',
        'Rolling — no deadline',
      ]);
      await expect(deadline).toHaveValue('');
      await choose(page, deadline, 'fixed');
      const date = field('deadlineDate');
      await expect(date).toHaveAttribute('aria-required', 'true');
      await tap(page, date);
      await date.fill(f.deadline);
      await date.blur();
      await page.waitForTimeout(300);
      await type('applicationUrl', APPLY_URL, 12);
      await tap(page, submit);
      await page.waitForURL('**/grants/opportunities');
      await page.getByText('Opportunity added').first().waitFor();
    });

    await shot('listed', async () => {
      await expect(main.locator('div.card h3').first()).toHaveText(PROGRAM);
      await expect(card.getByText(AGENCY, { exact: true })).toBeVisible();
      await expect(card.getByText('Equipment', { exact: true })).toBeVisible();
      await expect(card.getByText('$5,000 - $50,000', { exact: true })).toBeVisible();
      await expect(card.getByText(shownDeadline, { exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot('details', async () => {
      await tap(page, card.getByRole('button', { name: 'Details' }));
      await expect(card.getByText('Eligibility Criteria', { exact: true })).toBeVisible();
      await expect(card.getByText(ELIGIBLE, { exact: true })).toBeVisible();
      const link = card.getByRole('link', { name: 'Application Website' });
      await expect(link).toHaveAttribute('href', APPLY_URL);
      await centre(page, link);
      await page.waitForTimeout(800);
    });
  });

  expect(state.writes).toEqual([
    {
      method: 'POST',
      path: '/api/v1/grants',
      body: {
        name: PROGRAM,
        agency: AGENCY,
        category: 'equipment',
        eligibilityCriteria: ELIGIBLE,
        typicalAwardMin: '5000',
        typicalAwardMax: '50000',
        matchRequired: false,
        deadlineType: 'fixed',
        deadlineDate: f.deadline,
        applicationUrl: APPLY_URL,
      },
    },
  ]);
  expect([...state.unmocked]).toEqual([]);
});
