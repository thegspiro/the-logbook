import { expect, test, type Page } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * A member's own profile puts "Visible to members" and its switch on the same
 * row as each contact value. In the profile's side column on a tablet with the
 * navigation open, that control used to take the whole row and leave the
 * value a few letters wide, so an email address printed one fragment per line
 * down the card. The value must keep a readable width: the control moves
 * below it instead.
 */

const ME = 'e2e-user-id';
const EMAIL = 'alex.tester@your-department.invalid';

const RECORD = {
  id: ME,
  organization_id: 'org-1',
  username: 'atester',
  email: EMAIL,
  personal_email: null,
  first_name: 'Alex',
  last_name: 'Tester',
  full_name: 'Alex Tester',
  photo_url: null,
  membership_number: '100',
  status: 'active',
  is_active: true,
  rank: 'lieutenant',
  member_class: 'operational',
  membership_type: 'active',
  member_status: 'regular',
  station: 'Station 1',
  service_since: '2016-04-11',
  phone: null,
  mobile: '555-0142',
  address_street: '12 Mill Road',
  address_city: 'Oakville',
  address_state: 'NY',
  address_zip: '10000',
  address_country: 'USA',
  emergency_contacts: [],
  profile_visibility: { email: true, personal_email: false, phone: true, mobile: true, address: false },
  roles: [],
  past_positions: [],
  permissions: [],
};

/**
 * How far `el` runs past two lines of its own text, in pixels; at most 0 when
 * it fits. Polled rather than read once: the computed line-height can read
 * `normal` for a moment before the page's styles settle, which once measured a
 * correct layout against a limit of NaN.
 */
const pastTwoLines = (el: Element): number => {
  const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
  if (!Number.isFinite(lineHeight)) return Infinity;
  return el.getBoundingClientRect().height - (lineHeight * 2 + 1);
};

const EMPTY_MONTH = { shifts: 0, hours: 0, calls: 0, pending_shifts: 0, pending_hours: 0 };

const HOURS = {
  year: 2026,
  earliest_year: 2016,
  timezone: 'America/Chicago',
  months: [],
  totals: EMPTY_MONTH,
  all_time: EMPTY_MONTH,
  current_month: { year: 2026, month: 12, ...EMPTY_MONTH },
  previous_month: { year: 2026, month: 11, ...EMPTY_MONTH },
};

async function mockProfile(page: Page) {
  await signIn(page, { permissions: ['members.view'] });
  await page.route('**/api/v1/users/*/with-roles**', (route) => route.fulfill(json(RECORD)));
  await page.route('**/api/v1/users/*/contact-info**', (route) => route.fulfill(json(RECORD)));
  await page.route('**/api/v1/users/me/profile-visibility**', (route) =>
    route.fulfill(json(RECORD.profile_visibility))
  );
  await page.route('**/api/v1/users/contact-info-enabled**', (route) =>
    route.fulfill(json({ enabled: true, show_email: true, show_phone: true, show_mobile: true }))
  );
  await page.route('**/api/v1/users/*/service-history**', (route) =>
    route.fulfill(
      json({ hire_date: '2016-04-11', periods: [], credited_days: 3900, credited_years: 10.7, prior_days: 0 })
    )
  );
  await page.route('**/api/v1/scheduling/members/*/hours-history**', (route) => route.fulfill(json(HOURS)));
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) => route.fulfill(json(HOURS)));
  // My Account reads these two lists as it loads; the shared catch-all answers
  // an object, which is not a list.
  await page.route('**/api/v1/users/me/consents**', (route) => route.fulfill(json([])));
  await page.route('**/api/v1/users/me/email-choices**', (route) =>
    route.fulfill(json({ email_notifications: true, choices: [], always_sent: [] }))
  );
}

for (const viewport of [
  { name: 'tablet landscape', width: 1180, height: 820 },
  { name: 'tablet portrait', width: 820, height: 1180 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test.describe(`at ${viewport.name} width`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('keeps the email readable beside its visibility switch', async ({ page }) => {
      await mockProfile(page);
      await page.goto(`/members/${ME}`);
      const email = page.getByText(EMAIL, { exact: true }).locator('visible=true').first();
      await expect(email).toBeVisible();
      await expect(
        page.getByRole('switch', { name: 'Email visibility' }).locator('visible=true').first()
      ).toBeVisible();
      // The address may wrap once at the "@" on a narrow card; crushed, it ran
      // to a dozen lines or more.
      await expect.poll(() => email.evaluate(pastTwoLines)).toBeLessThanOrEqual(0);
    });

    test('keeps the mailing address readable beside its visibility switch', async ({ page }) => {
      await mockProfile(page);
      await page.goto(`/members/${ME}`);
      // Not filtered to visible: crushed, the address is squeezed to no width
      // at all, and the failure should say so rather than "not found".
      const address = page.getByText('12 Mill Road');
      await expect(address).toHaveCount(1);
      await expect(page.getByRole('switch', { name: 'Mailing address visibility' })).toBeVisible();

      // Two lines, street then town; crushed, it ran a word to a line.
      await expect.poll(() => address.evaluate(pastTwoLines)).toBeLessThanOrEqual(0);
      const box = await address.boundingBox();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(120);
    });

    test('keeps the email readable on My Account → Privacy', async ({ page }) => {
      await mockProfile(page);
      // A fresh installation has the department's contact setting off, which
      // gives each switch its longest label: "Shared once the department
      // allows it". That label is what crushed the value on a phone.
      await page.route('**/api/v1/users/contact-info-enabled**', (route) =>
        route.fulfill(json({ enabled: false, show_email: false, show_phone: false, show_mobile: false }))
      );
      await page.goto('/account');
      await page
        .getByRole('main')
        .getByRole('button', { name: /^Privacy/ })
        .locator('visible=true')
        .first()
        .click();
      await expect(page.getByRole('switch', { name: 'Work email visibility' })).toBeVisible();
      // Not filtered to visible, for the same reason as the address above.
      const email = page.getByText(EMAIL, { exact: true });
      await expect(email).toHaveCount(1);
      await expect.poll(() => email.evaluate(pastTwoLines)).toBeLessThanOrEqual(0);
    });
  });
}
