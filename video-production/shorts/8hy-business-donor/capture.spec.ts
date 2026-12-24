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
 * Short 8HY — "A Business Donor Needs No Contact Name", on a phone.
 *
 * Grants & Fundraising › Donors lists three individual donors. Add Donor opens
 * the New Donor form (DonorsPage.tsx) on Donor Type Individual, where First
 * Name and Last Name carry the required star. Switching to Business relabels
 * them Contact First Name / Contact Last Name, unstarred, and adds
 * Organization Name. Save Donor with everything blank is refused on the page
 * ("Enter the organization's name, or a contact's first and last name.") and
 * sends nothing. Oakville Lumber & Supply is typed, the contact left empty,
 * and Save Donor sends one POST /grants/donors, whose body is asserted
 * exactly. The stand-in server applies DonorBase's limits and
 * FundraisingService.check_donor_name, and answers GET /grants/donors in
 * list_donors' order — COALESCE(last_name, company_name), first_name, id — so
 * the new donor is listed under its own name between Marchetti and Wren.
 *
 * The browser's clock is fixed at 10 AM on the render day. Every name,
 * address and figure is invented.
 */

const ORG = '00000000-0000-4000-8000-000000000001';
const NEW_ID = '00000000-0000-4000-8000-000000000019';
const COMPANY = 'Oakville Lumber & Supply';

const DONOR_TYPES = ['individual', 'business', 'foundation', 'government', 'other'];

/** DonorBase's max_length per field (schemas/grant.py); names also have min_length 1. */
const MAX_LENGTH: Record<string, number> = {
  firstName: 100,
  lastName: 100,
  email: 255,
  phone: 20,
  addressLine1: 255,
  city: 100,
  state: 50,
  postalCode: 20,
  companyName: 255,
};

type DonorRow = Record<string, unknown> & {
  id: string;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
};

function fixtures() {
  const today = zoneDay(0);
  const stamp = zoned(zoneDay(-200), 9, 0).toISOString();
  const donor = (
    id: string,
    firstName: string,
    lastName: string,
    email: string,
    phone: string,
    totalDonated: number,
    donationCount: number,
    lastGift: number
  ): DonorRow => ({
    id,
    organizationId: ORG,
    userId: null,
    firstName,
    lastName,
    email,
    phone,
    addressLine1: null,
    addressLine2: null,
    city: null,
    state: null,
    postalCode: null,
    country: 'USA',
    donorType: 'individual',
    companyName: null,
    totalDonated,
    donationCount,
    firstDonationDate: dayKey(zoneDay(-180)),
    lastDonationDate: dayKey(zoneDay(lastGift)),
    notes: null,
    tags: null,
    communicationPreferences: null,
    isAnonymous: false,
    active: true,
    contactHidden: false,
    createdAt: stamp,
    updatedAt: stamp,
  });
  return {
    now: zoned(today, 10, 0),
    donors: [
      donor(
        '00000000-0000-4000-8000-000000000013',
        'Tobias',
        'Wren',
        'tobias.wren@example.com',
        '555-0142',
        500,
        2,
        -30
      ),
      donor('00000000-0000-4000-8000-000000000011', 'Avery', 'Dunn', 'avery.dunn@example.org', '555-0117', 250, 1, -95),
      donor(
        '00000000-0000-4000-8000-000000000012',
        'Lena',
        'Marchetti',
        'lena.marchetti@example.com',
        '555-0163',
        1200,
        3,
        -12
      ),
    ],
  };
}

type Fixtures = ReturnType<typeof fixtures>;

const state = {
  donors: [] as DonorRow[],
  writes: [] as { method: string; path: string; body: unknown }[],
  unmocked: new Set<string>(),
};

/** list_donors' ORDER BY; MySQL's default collation compares case-insensitively. */
function listed(): DonorRow[] {
  const key = (v: string | null) => (v ?? '').toLowerCase();
  return [...state.donors].sort(
    (a, b) =>
      key(a.lastName ?? a.companyName).localeCompare(key(b.lastName ?? b.companyName)) ||
      key(a.firstName).localeCompare(key(b.firstName)) ||
      a.id.localeCompare(b.id)
  );
}

/** DonorCreate's field rules, then FundraisingService.check_donor_name; null when accepted. */
function refusal(body: Record<string, unknown>): { status: number; detail: unknown } | null {
  for (const [field, max] of Object.entries(MAX_LENGTH)) {
    const value = body[field];
    if (value === undefined || value === null) continue;
    const tooShort = (field === 'firstName' || field === 'lastName') && String(value).length < 1;
    if (typeof value !== 'string' || value.length > max || tooShort) {
      return { status: 422, detail: [{ loc: ['body', field], msg: 'Invalid value' }] };
    }
  }
  const type = body.donorType ?? 'individual';
  if (!DONOR_TYPES.includes(String(type))) {
    return { status: 422, detail: [{ loc: ['body', 'donorType'], msg: 'Invalid donor type' }] };
  }
  const given = (v: unknown) => typeof v === 'string' && v.trim() !== '';
  const hasPerson = given(body.firstName) && given(body.lastName);
  if (type === 'individual' && !hasPerson) {
    return { status: 400, detail: 'An individual donor needs a first and last name' };
  }
  if (type !== 'individual' && !hasPerson && !given(body.companyName)) {
    return { status: 400, detail: "Give the organization's name, or a contact's first and last name" };
  }
  return null;
}

async function mock(page: Page, f: Fixtures) {
  state.donors = [...f.donors];
  const grants = async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/grants/, '');
    const method = req.method();

    if (path === '/donors' && method === 'GET') return json(route, listed());
    if (path === '/donors' && method === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown>;
      const refused = refusal(body);
      if (refused) return json(route, { detail: refused.detail }, refused.status);
      const stamp = f.now.toISOString();
      const created: DonorRow = {
        id: NEW_ID,
        organizationId: ORG,
        userId: null,
        firstName: (body.firstName as string | null) ?? null,
        lastName: (body.lastName as string | null) ?? null,
        email: body.email ?? null,
        phone: body.phone ?? null,
        addressLine1: body.addressLine1 ?? null,
        addressLine2: null,
        city: body.city ?? null,
        state: body.state ?? null,
        postalCode: body.postalCode ?? null,
        // The model's server defaults.
        country: 'USA',
        donorType: body.donorType ?? 'individual',
        companyName: (body.companyName as string | null) ?? null,
        totalDonated: 0,
        donationCount: 0,
        firstDonationDate: null,
        lastDonationDate: null,
        notes: null,
        tags: null,
        communicationPreferences: null,
        isAnonymous: false,
        active: true,
        contactHidden: false,
        createdAt: stamp,
        updatedAt: stamp,
      };
      state.donors.push(created);
      return json(route, created, 201);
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
  await page.route('**/api/v1/grants/**', grants);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hy-business-donor', async ({ page }) => {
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
  await page.goto('/grants/donors');
  await settle(page);

  const main = page.getByRole('main');
  const form = main.locator('form').filter({ has: page.getByRole('heading', { name: 'New Donor' }) });
  const label = (id: string) => form.locator(`label[for="${id}"]`);
  const firstName = form.locator('#donor-firstName');
  const lastName = form.locator('#donor-lastName');
  const donorType = form.getByRole('combobox', { name: 'Donor Type' });
  const company = form.getByRole('textbox', { name: 'Organization Name', exact: true });
  const companyError = form.locator('#donor-companyName-error');
  const save = form.getByRole('button', { name: 'Save Donor', exact: true });
  const names = main.locator('td[data-label="Name"]');

  await recordShots(page, '8hy-business-donor', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Donors', exact: true })).toBeVisible();
      await expect(names).toHaveText(['Avery Dunn', 'Lena Marchetti', 'Tobias Wren']);
      await page.waitForTimeout(2000);
      await tap(page, main.getByRole('button', { name: 'Add Donor' }));
      await form.waitFor();
      await page.waitForTimeout(400);
    });

    await shot('individual', async () => {
      await expect(donorType).toHaveValue('individual');
      await expect(label('donor-firstName')).toHaveText('First Name *');
      await expect(label('donor-lastName')).toHaveText('Last Name *');
      await expect(firstName).toHaveAttribute('aria-required', 'true');
      await expect(lastName).toHaveAttribute('aria-required', 'true');
      await expect(company).toHaveCount(0);
      await centre(page, lastName);
      await page.waitForTimeout(1200);
      await centre(page, donorType);
    });

    await shot('business', async () => {
      await choose(page, donorType, 'business');
      await expect(donorType.locator('option:checked')).toHaveText('Business');
      await expect(label('donor-firstName')).toHaveText('Contact First Name');
      await expect(label('donor-lastName')).toHaveText('Contact Last Name');
      await expect(firstName).not.toHaveAttribute('aria-required', 'true');
      await expect(lastName).not.toHaveAttribute('aria-required', 'true');
      await expect(label('donor-companyName')).toHaveText('Organization Name');
      await page.waitForTimeout(700);
      await centre(page, firstName);
      await page.waitForTimeout(1600);
      await centre(page, company);
    });

    await shot('empty', async () => {
      await centre(page, save);
      await tap(page, save);
      await expect(companyError).toHaveText("Enter the organization's name, or a contact's first and last name.");
      await expect(company).toHaveAttribute('aria-invalid', 'true');
      await expect(firstName).not.toHaveAttribute('aria-invalid', 'true');
      expect(state.writes).toEqual([]);
      await centre(page, companyError);
    });

    await shot('fill', async () => {
      await tap(page, company);
      await company.pressSequentially(COMPANY, { delay: 70 });
      await expect(companyError).toHaveCount(0);
      await expect(firstName).toHaveValue('');
      await expect(lastName).toHaveValue('');
      await company.blur();
      await page.waitForTimeout(1200);
      await centre(page, firstName);
      await page.waitForTimeout(1400);
      await centre(page, company);
    });

    await shot('saved', async () => {
      await centre(page, save);
      await tap(page, save);
      await page.getByText('Donor added').first().waitFor();
      await expect(form).toHaveCount(0);
      await expect(names).toHaveText(['Avery Dunn', 'Lena Marchetti', COMPANY, 'Tobias Wren']);
      const row = main.getByRole('row').filter({ hasText: COMPANY });
      await expect(row.locator('td[data-label="Type"]')).toHaveText('Business');
      await expect(row.locator('td[data-label="Total Donated"]')).toHaveText('$0.00');
      await page.waitForTimeout(600);
      await centre(page, names.filter({ hasText: 'Lena Marchetti' }));
      await page.waitForTimeout(1500);
      await centre(page, row.locator('td[data-label="Type"]'));
    });
  });

  expect(state.writes).toEqual([
    {
      method: 'POST',
      path: '/api/v1/grants/donors',
      body: {
        firstName: null,
        lastName: null,
        email: null,
        phone: null,
        donorType: 'business',
        companyName: COMPANY,
        addressLine1: null,
        city: null,
        state: null,
        postalCode: null,
      },
    },
  ]);
  expect([...state.unmocked]).toEqual([]);
});
