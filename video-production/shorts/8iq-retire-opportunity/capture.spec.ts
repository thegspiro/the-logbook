import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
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
 * Short 8IQ — "Editing or Retiring a Grant Opportunity", on a phone.
 *
 * Grants & Fundraising › Opportunities (GrantOpportunitiesPage.tsx) lists the
 * four programs every department is seeded with (grant_federal_programs.py)
 * and two invented ones: Northvale Fire Equipment Grant, whose fixed deadline
 * was typed a month early (12 days out, so the card carries the red "12d
 * left"), and Lakeshore County Volunteer Fire Assistance, whose deadline has
 * passed.
 *
 * The pencil (Edit Northvale…) opens Edit Grant Opportunity
 * (GrantOpportunityFormPage.tsx at /grants/opportunities/:id/edit), loaded by
 * GET /grants/{id}. The Deadline date is moved 30 days later and Save changes
 * sends PUT /grants/{id} with every field the form owns, a blank one as null
 * (toOpportunityUpdatePayload), asserted exactly. "Opportunity saved" and the
 * library again, the card now showing the date itself.
 *
 * Retire (the archive button, aria-label "Retire Lakeshore…") asks "Retire
 * this opportunity?" (Keep it / Retire); Retire sends PUT /grants/{id} with
 * exactly {isActive: false}, the card leaves the list and "Opportunity
 * retired" shows. Show retired lists it again (GET /grants?active_only=false),
 * marked Retired, with Reinstate and no Start Application. Those two PUTs are
 * the only writes.
 *
 * The stand-in server applies GrantOpportunityUpdate (the length limits, the
 * amount and match bounds, the category and deadline lists, ISO dates,
 * validate_external_http_url), then update_opportunity: exclude_unset, so an
 * absent key is left alone; apply_updates, which refuses a null for name,
 * match_required or is_active; and _check_opportunity's backwards range and
 * undated fixed deadline. Amounts answer as Numeric(12, 2) strings.
 *
 * The browser's clock is fixed at 10 AM on the render day. Programs, agencies
 * and amounts are invented.
 */

const ORG = '00000000-0000-4000-8000-000000000001';
const NORTHVALE_ID = '00000000-0000-4000-8000-000000000091';
const LAKESHORE_ID = '00000000-0000-4000-8000-000000000092';
const PROGRAM = 'Northvale Fire Equipment Grant';
const AGENCY = 'Northvale State Fire Marshal';
const ELIGIBLE = 'Volunteer departments serving under 25,000 residents.';
const APPLY_URL = 'https://firegrants.example.org/apply';
const CLOSED = 'Lakeshore County Volunteer Fire Assistance';
const CLOSED_AGENCY = 'Lakeshore County Emergency Management';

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

/** GrantOpportunityUpdate's fields, camelCase as the request sends them. */
const UPDATE_FIELDS = [
  'name',
  'agency',
  'description',
  'eligibleUses',
  'typicalAwardMin',
  'typicalAwardMax',
  'eligibilityCriteria',
  'applicationUrl',
  'programUrl',
  'matchRequired',
  'matchPercentage',
  'matchDescription',
  'deadlineType',
  'deadlineDate',
  'recurringSchedule',
  'requiredDocuments',
  'tags',
  'category',
  'federalProgramCode',
  'isActive',
  'notes',
];
/** The model's NOT NULL columns among them (apply_updates refuses a null). */
const NOT_NULL = ['name', 'matchRequired', 'isActive'];

type Row = Record<string, unknown>;

/** A Numeric(12, 2) or Numeric(5, 2) column as the response serializes it. */
const money = (v: unknown) => (v == null ? null : Number(v).toFixed(2));

function fixtures() {
  const today = zoneDay(0);
  return {
    now: zoned(today, 10, 0),
    stamp: zoned(zoneDay(-200), 9, 0).toISOString(),
    edited: zoned(today, 10, 1).toISOString(),
    mistyped: dayKey(zoneDay(12)),
    corrected: dayKey(zoneDay(42)),
    closed: dayKey(zoneDay(-9)),
  };
}

type Fixtures = ReturnType<typeof fixtures>;

/** The four seeded programs and the two invented ones, as GrantOpportunityResponse. */
function library(f: Fixtures): Row[] {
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
    federalProgramCode: null,
    notes: null,
    isActive: true,
    createdBy: null,
    createdAt: f.stamp,
    updatedAt: f.stamp,
  };
  const seeded = [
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
  return [
    ...seeded,
    {
      ...base,
      id: NORTHVALE_ID,
      name: PROGRAM,
      agency: AGENCY,
      category: 'equipment',
      eligibilityCriteria: ELIGIBLE,
      typicalAwardMin: '5000.00',
      typicalAwardMax: '50000.00',
      deadlineType: 'fixed',
      deadlineDate: f.mistyped,
      applicationUrl: APPLY_URL,
      createdBy: TEST_USER.id,
    },
    {
      ...base,
      id: LAKESHORE_ID,
      name: CLOSED,
      agency: CLOSED_AGENCY,
      category: 'training',
      typicalAwardMin: '1000.00',
      typicalAwardMax: '10000.00',
      deadlineType: 'fixed',
      deadlineDate: f.closed,
      createdBy: TEST_USER.id,
    },
  ];
}

const state = {
  opportunities: [] as Row[],
  writes: [] as { method: string; path: string; body: unknown }[],
  listQueries: [] as string[],
  unmocked: new Set<string>(),
};

/** validate_external_http_url, then the 500-character limit; the cleaned value or an error. */
function checkUrl(value: unknown): { value: unknown } | { error: string } {
  if (value == null || typeof value !== 'string') return { value };
  const cleaned = value.trim();
  if (!cleaned) return { value: null };
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return { error: 'Value error, URL must be an absolute HTTP or HTTPS URL' };
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) {
    return { error: 'Value error, URL must be an absolute HTTP or HTTPS URL' };
  }
  if (cleaned.length > 500) return { error: 'String should have at most 500 characters' };
  return { value: cleaned };
}

/** GrantOpportunityUpdate: the 422 it would answer, or the parsed body. */
function parseUpdate(body: Row): { error: { loc: string; msg: string } } | { data: Row } {
  const data: Row = {};
  for (const [key, value] of Object.entries(body)) {
    // pydantic ignores keys the schema does not declare.
    if (!UPDATE_FIELDS.includes(key)) continue;
    data[key] = value;
  }
  const refuse = (loc: string, msg: string) => ({ error: { loc, msg } });
  const name = data.name;
  if (name != null && (typeof name !== 'string' || name.length < 1 || name.length > 255)) {
    return refuse('name', 'Invalid name');
  }
  const limits: [string, number][] = [
    ['agency', 255],
    ['matchDescription', 500],
    ['federalProgramCode', 50],
  ];
  for (const [key, max] of limits) {
    const v = data[key];
    if (v != null && (typeof v !== 'string' || v.length > max)) return refuse(key, 'Too long');
  }
  for (const key of ['typicalAwardMin', 'typicalAwardMax']) {
    if (data[key] == null) continue;
    const n = Number(data[key]);
    if (!Number.isFinite(n) || n < 0 || n > MAX_AMOUNT) return refuse(key, 'Invalid amount');
    data[key] = money(n);
  }
  if (data.matchPercentage != null) {
    const n = Number(data.matchPercentage);
    if (!Number.isFinite(n) || n < 0 || n > 100) return refuse('matchPercentage', 'Invalid percentage');
    data.matchPercentage = money(n);
  }
  for (const key of ['matchRequired', 'isActive']) {
    if (data[key] != null && typeof data[key] !== 'boolean') return refuse(key, 'Input should be a valid boolean');
  }
  if (data.category != null && !CATEGORIES.includes(String(data.category))) return refuse('category', 'Invalid');
  if (data.deadlineType != null && !DEADLINE_TYPES.includes(String(data.deadlineType))) {
    return refuse('deadlineType', 'Invalid');
  }
  if (data.deadlineDate != null && !/^\d{4}-\d{2}-\d{2}$/.test(String(data.deadlineDate))) {
    return refuse('deadlineDate', 'Input should be a valid date');
  }
  for (const key of ['applicationUrl', 'programUrl']) {
    if (!(key in data)) continue;
    const checked = checkUrl(data[key]);
    if ('error' in checked) return refuse(key, checked.error);
    data[key] = checked.value;
  }
  return { data };
}

/** update_opportunity: apply_updates, then _check_opportunity; a 400 message or the row. */
function applyUpdate(row: Row, data: Row): { error: string } | { row: Row } {
  for (const [key, value] of Object.entries(data)) {
    if (value === null && NOT_NULL.includes(key)) {
      const snake = key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
      return { error: `Field '${snake}' cannot be cleared` };
    }
  }
  const next = { ...row, ...data };
  const [low, high] = [next.typicalAwardMin, next.typicalAwardMax];
  if (low != null && high != null && Number(high) < Number(low)) {
    return { error: 'The largest award cannot be below the smallest.' };
  }
  if (next.deadlineType === 'fixed' && next.deadlineDate == null) return { error: 'A fixed deadline needs its date.' };
  return { row: next };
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
  state.opportunities = library(f);

  const grants = async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1\/grants/, '');
    const method = req.method();

    if (path === '' && method === 'GET') {
      state.listQueries.push(url.searchParams.get('active_only') ?? '');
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
    const byId = /^\/([0-9a-f-]{36})$/.exec(path);
    if (byId) {
      const index = state.opportunities.findIndex((o) => o.id === byId[1]);
      const row = state.opportunities[index];
      if (!row) return json(route, { detail: 'Grant opportunity not found' }, 404);
      if (method === 'GET') return json(route, row);
      if (method === 'PUT') {
        const parsed = parseUpdate(req.postDataJSON() as Row);
        if ('error' in parsed) {
          return json(route, { detail: [{ loc: ['body', parsed.error.loc], msg: parsed.error.msg }] }, 422);
        }
        const applied = applyUpdate(row, parsed.data);
        if ('error' in applied) return json(route, { detail: applied.error }, 400);
        const updated = { ...applied.row, updatedAt: f.edited };
        state.opportunities = state.opportunities.map((o, i) => (i === index ? updated : o));
        return json(route, updated);
      }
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

test('capture 8iq-retire-opportunity', async ({ page }) => {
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
  const titles = main.locator('div.card h3');
  const cardOf = (name: string) =>
    main.locator('div.card').filter({ has: page.getByRole('heading', { name, exact: true }) });
  const northvale = cardOf(PROGRAM);
  const lakeshore = cardOf(CLOSED);
  // formatDate: toLocaleDateString('en-US') of a calendar date, as M/D/YYYY.
  const shown = (key: string) => {
    const [y, m, d] = key.split('-').map(Number);
    return `${m ?? 0}/${d ?? 0}/${y ?? 0}`;
  };
  const SEEDED = [
    'Assistance to Firefighters Grant (AFG)',
    'Staffing for Adequate Fire and Emergency Response (SAFER)',
    'Fire Prevention & Safety (FP&S)',
    'Firehouse Subs Public Safety Foundation',
  ];

  await recordShots(page, '8iq-retire-opportunity', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Grant Opportunities', exact: true })).toBeVisible();
      await expect(titles).toHaveText([CLOSED, PROGRAM, ...SEEDED]);
      await expect(northvale.getByText(shown(f.mistyped), { exact: true })).toBeVisible();
      await expect(northvale.getByText('12d left', { exact: true })).toBeVisible();
      await page.waitForTimeout(600);
      await centre(page, northvale);
      await page.waitForTimeout(900);
      const edit = northvale.getByRole('link', { name: `Edit ${PROGRAM}`, exact: true });
      await expect(edit).toHaveAttribute('title', 'Edit');
      await tap(page, edit);
      await page.waitForURL(`**/grants/opportunities/${NORTHVALE_ID}/edit`);
      await expect(main.getByRole('heading', { name: 'Edit Grant Opportunity', exact: true })).toBeVisible();
    });

    await shot('form', async () => {
      const field = (key: string) => main.locator(`#opportunity-field-${key}`);
      await expect(field('name')).toHaveValue(PROGRAM);
      await expect(field('agency')).toHaveValue(AGENCY);
      await expect(field('category')).toHaveValue('equipment');
      await expect(field('typicalAwardMin')).toHaveValue('5000.00');
      await expect(field('deadlineType')).toHaveValue('fixed');
      const date = field('deadlineDate');
      await expect(date).toHaveValue(f.mistyped);
      await page.waitForTimeout(1000);
      await centre(page, main.getByRole('heading', { name: 'Deadline and links', exact: true }));
      await page.waitForTimeout(500);
      await tap(page, date);
      await date.fill(f.corrected);
      await date.blur();
      await expect(date).toHaveValue(f.corrected);
      expect(state.writes).toEqual([]);
    });

    await shot('save', async () => {
      const save = main.getByRole('button', { name: 'Save changes', exact: true });
      await centre(page, save);
      await tap(page, save);
      await page.waitForURL('**/grants/opportunities');
      await page.getByText('Opportunity saved').first().waitFor();
      await expect(titles).toHaveText([CLOSED, PROGRAM, ...SEEDED]);
      await expect(northvale.getByText(shown(f.corrected), { exact: true })).toBeVisible();
      await expect(northvale.getByText(/d left$/)).toHaveCount(0);
      await centre(page, northvale);
    });

    await shot('retire', async () => {
      await centre(page, lakeshore);
      await page.waitForTimeout(700);
      const retire = lakeshore.getByRole('button', { name: `Retire ${CLOSED}`, exact: true });
      await expect(retire).toHaveAttribute('title', 'Retire');
      await tap(page, retire);
      const dialog = page.getByRole('dialog', { name: 'Retire this opportunity?' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Keep it', exact: true })).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Retire', exact: true })).toBeVisible();
    });

    await shot('confirm', async () => {
      const dialog = page.getByRole('dialog', { name: 'Retire this opportunity?' });
      await expect(dialog).toContainText(
        `“${CLOSED}” leaves the opportunity library, so nobody can start a new application from it. Applications already started from it are not affected, and it can be reinstated from Show retired.`
      );
      await page.waitForTimeout(3200);
      expect(state.writes).toHaveLength(1);
      await tap(page, dialog.getByRole('button', { name: 'Retire', exact: true }));
      await expect(dialog).toHaveCount(0);
      await page.getByText('Opportunity retired').first().waitFor();
      await expect(titles).toHaveText([PROGRAM, ...SEEDED]);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(600);
    });

    await shot('retired', async () => {
      const box = main.getByRole('checkbox', { name: 'Show retired' });
      await expect(box).not.toBeChecked();
      await tap(page, box);
      await expect(box).toBeChecked();
      await expect(titles).toHaveText([CLOSED, PROGRAM, ...SEEDED]);
      await expect(lakeshore.getByText('Retired', { exact: true })).toBeVisible();
      await expect(lakeshore.getByRole('link', { name: 'Start Application' })).toHaveCount(0);
      const reinstate = lakeshore.getByRole('button', { name: `Reinstate ${CLOSED}`, exact: true });
      await expect(reinstate).toHaveAttribute('title', 'Reinstate');
      await expect(northvale.getByRole('link', { name: 'Start Application' })).toBeVisible();
      await centre(page, lakeshore);
      await page.waitForTimeout(800);
    });
  });

  expect(state.writes).toEqual([
    {
      method: 'PUT',
      path: `/api/v1/grants/${NORTHVALE_ID}`,
      body: {
        name: PROGRAM,
        agency: AGENCY,
        category: 'equipment',
        description: null,
        eligibleUses: null,
        eligibilityCriteria: ELIGIBLE,
        typicalAwardMin: '5000.00',
        typicalAwardMax: '50000.00',
        matchRequired: false,
        matchPercentage: null,
        matchDescription: null,
        deadlineType: 'fixed',
        deadlineDate: f.corrected,
        applicationUrl: APPLY_URL,
        programUrl: null,
        federalProgramCode: null,
        notes: null,
      },
    },
    { method: 'PUT', path: `/api/v1/grants/${LAKESHORE_ID}`, body: { isActive: false } },
  ]);
  const stored = (id: string) => state.opportunities.find((o) => o.id === id);
  expect(stored(NORTHVALE_ID)?.deadlineDate).toBe(f.corrected);
  expect(stored(LAKESHORE_ID)?.isActive).toBe(false);
  expect(state.listQueries.at(-1)).toBe('false');
  expect([...state.unmocked]).toEqual([]);
});
