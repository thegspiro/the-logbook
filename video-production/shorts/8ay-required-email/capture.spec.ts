import { readFileSync } from 'node:fs';
import path from 'node:path';

import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8AY — "Make an Optional Email Required".
 *
 * On a phone, in Communications → Member Emails & Texts. The list of email
 * kinds is the backend's own (`policy.json`, generated from `EMAIL_POLICIES`
 * and the SMS allowlist), so the page shows exactly what an installation does.
 * The officer switches on Require for every member on the Quartermaster duties
 * card; the PUT carries the new `required_kinds` (asserted) and the mock
 * answers with that kind marked `department_required`, as the endpoint does.
 *
 * Then My Account → Notifications for the same signed-in officer. The
 * email-choices mock is built the way `get_my_email_choices` builds it: a
 * required or department-required kind moves from the switches to Always
 * emailed to you, and officer kinds are listed because this member holds a
 * management permission.
 */

interface Kind {
  key: string;
  label: string;
  required: boolean;
  audience: string;
  includes: string[];
  department_required: boolean;
}

const POLICY = JSON.parse(readFileSync(path.join(__dirname, 'policy.json'), 'utf8')) as {
  emails: Kind[];
  [k: string]: unknown;
};

const KIND = 'inventory_duties';
const LABEL = 'Quartermaster duties';

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

let requiredKinds: string[] = [];
let putBody: { required_kinds?: string[] } | null = null;

const policy = () => ({
  ...POLICY,
  emails: POLICY.emails.map((k) => ({ ...k, department_required: !k.required && requiredKinds.includes(k.key) })),
});

const isRequired = (k: Kind) => k.required || requiredKinds.includes(k.key);

const ME = {
  id: 'e2e-user-id',
  organization_id: 'org-1',
  username: 'atester',
  email: 'alex.tester@your-department.invalid',
  first_name: 'Alex',
  last_name: 'Tester',
  full_name: 'Alex Tester',
  membership_number: '100',
  status: 'active',
  is_active: true,
  rank: 'lieutenant',
  station: 'Station 1',
  mobile: '555-0142',
  emergency_contacts: [],
  profile_visibility: { email: true, personal_email: false, phone: true, mobile: true, address: false },
  notification_preferences: { email_notifications: true, sms_notifications: false },
  roles: [],
  past_positions: [],
  permissions: [],
};

async function mockAccount(page: Page) {
  await page.route('**/api/v1/users/*/with-roles**', (route) => json(route, ME));
  await page.route('**/api/v1/users/*/contact-info**', (route) => json(route, ME));
  await page.route('**/api/v1/users/me/consents**', (route) =>
    json(
      route,
      ['photo_use', 'public_roster_listing', 'sms_notifications'].map((consent_type) => ({
        consent_type,
        granted: consent_type === 'sms_notifications' ? false : null,
        updated_at: null,
      }))
    )
  );
  await page.route('**/api/v1/users/me/profile-visibility**', (route) => json(route, ME.profile_visibility));
  await page.route('**/api/v1/users/contact-info-enabled**', (route) =>
    json(route, { enabled: true, show_email: true, show_phone: true, show_mobile: true })
  );
  await page.route('**/api/v1/users/me/event-needs**', (route) =>
    json(route, { dietary_restrictions: null, accessibility_needs: null })
  );
}

async function mockPolicy(page: Page) {
  await page.route('**/api/v1/email-templates/member-email-policy', (route) => {
    if (route.request().method() === 'PUT') {
      putBody = route.request().postDataJSON() as { required_kinds?: string[] };
      requiredKinds = putBody.required_kinds ?? [];
    }
    return json(route, policy());
  });
  await page.route('**/api/v1/users/me/email-choices**', (route) =>
    json(route, {
      email_notifications: true,
      choices: POLICY.emails
        .filter((k) => !isRequired(k))
        .map((k) => ({ key: k.key, label: k.label, audience: k.audience, includes: k.includes, enabled: true })),
      always_sent: POLICY.emails.filter(isRequired).map((k) => k.label),
    })
  );
}

const seen = (l: Locator) => l.locator('visible=true').first();

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ay-required-email', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  await signIn(page, { permissions: ['settings.manage', 'inventory.manage'] });
  await mockAccount(page);
  await mockPolicy(page);
  await prepare(page);

  await page.goto('/communications/member-emails');
  const alwaysHeading = seen(page.getByRole('heading', { name: 'Always sent', exact: true }));
  await alwaysHeading.waitFor();
  await settle(page);
  const card = page.locator('li').filter({ has: page.getByRole('heading', { name: LABEL, exact: true }) });
  const toggle = seen(page.getByRole('switch', { name: `Require ${LABEL} for every member` }));

  await recordShots(page, '8ay-required-email', async (shot) => {
    await shot('always', async () => {
      await centre(page, alwaysHeading);
      await page.waitForTimeout(1500);
      await centre(page, seen(page.getByRole('heading', { name: 'Department messages', exact: true })));
      await page.waitForTimeout(2500);
    });
    await shot('require', async () => {
      await centre(page, seen(page.getByRole('heading', { name: 'Members can turn off', exact: true })));
      await page.waitForTimeout(1200);
      await centre(page, seen(card));
      await page.waitForTimeout(1200);
      await centre(page, toggle);
      await tap(page, toggle);
      await seen(page.getByText('Now required for every member')).waitFor();
      if (!putBody?.required_kinds?.includes(KIND)) throw new Error('the PUT did not require the quartermaster email');
      await page.waitForTimeout(1500);
    });
    await shot('badge', async () => {
      await seen(card.getByText('Required by your department')).waitFor();
      await centre(page, seen(card));
      await page.waitForTimeout(1500);
    });
    await shot('member', async () => {
      // A client-side navigation, as a link in the app makes: a page.goto
      // reloads the whole app and shows a blank screen while it boots.
      await page.evaluate(() => {
        window.history.pushState({}, '', '/account?tab=notifications');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      const heading = seen(page.getByRole('heading', { name: 'Always emailed to you' }));
      await heading.waitFor();
      // The list sits at the foot of the page, so centring it would leave its
      // heading under the sticky header; put the heading near the top instead.
      await heading.evaluate((el) => {
        el.scrollIntoView({ block: 'start' });
        window.scrollBy(0, -140);
      });
      await seen(page.locator('section[aria-labelledby="always-sent-heading"] li', { hasText: LABEL })).waitFor();
      await page.waitForTimeout(3000);
    });
  });
});
