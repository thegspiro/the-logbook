import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8AX — "Turn Off Just the Emails You Don't Need".
 *
 * My Account → Notifications on a phone. `email-choices.json` is what
 * `GET /users/me/email-choices` answers for a member with no officer
 * permissions on a department that has made nothing extra required — built
 * from `EMAIL_POLICIES` in `app/services/email_policy.py`, so the labels and
 * the always-emailed list are the real ones. The save is mocked and kept in
 * memory.
 */

const ME = TEST_USER.id;
const CHOICES = JSON.parse(readFileSync(join(__dirname, 'email-choices.json'), 'utf8')) as {
  email_notifications: boolean;
  choices: { key: string; enabled: boolean }[];
  always_sent: string[];
};

const record = {
  ...TEST_USER,
  organization_id: 'org-1',
  full_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
  membership_number: '100',
  status: 'active',
  membership_type: 'active',
  phone: null,
  mobile: '555-0142',
  emergency_contacts: [],
  roles: [],
  permissions: [],
  notification_preferences: { email_notifications: true, sms_notifications: false } as Record<string, unknown>,
};

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function mockAccount(page: Page) {
  await page.route('**/api/v1/users/*/with-roles**', (route) => json(route, record));
  await page.route(`**/api/v1/users/${ME}/contact-info**`, (route) => {
    const req = route.request();
    if (req.method() === 'PATCH') {
      const body = (req.postDataJSON() ?? {}) as { notification_preferences?: Record<string, unknown> };
      record.notification_preferences = { ...record.notification_preferences, ...body.notification_preferences };
    }
    return json(route, record);
  });
  await page.route('**/api/v1/users/me/email-choices**', (route) => json(route, CHOICES));
  await page.route('**/api/v1/users/me/consents**', (route) =>
    json(
      route,
      ['photo_use', 'public_roster_listing', 'sms_notifications'].map((consent_type) => ({
        consent_type,
        granted: null,
        updated_at: null,
      }))
    )
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: 'America/Chicago' });

test('capture 8ax-email-choices', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page);
  await mockAccount(page);
  await page.goto('/account');
  await settle(page);

  const main = page.getByRole('main');
  const seen = (loc: Locator) => loc.locator('visible=true').first();

  await recordShots(page, '8ax-email-choices', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(600);
    });
    await shot('find', async () => {
      await tap(page, seen(main.getByRole('button', { name: /^Notifications/ })));
      await settle(page);
    });
    await shot('list', async () => {
      await centre(page, seen(main.getByRole('heading', { name: 'Emails you can turn off' })));
    });
    await shot('off', async () => {
      const store = seen(main.getByRole('switch', { name: 'Store announcements' }));
      await centre(page, store);
      // A tap made while the page settles can land beside its target; tap
      // again until the switch reports off.
      for (let attempt = 0; attempt < 3 && (await store.getAttribute('aria-checked')) !== 'false'; attempt += 1) {
        await tap(page, store);
        await page.waitForTimeout(800);
      }
      if ((await store.getAttribute('aria-checked')) !== 'false') throw new Error('the store switch never turned off');
    });
    await shot('always', async () => {
      await centre(page, seen(main.getByRole('heading', { name: 'Always emailed to you' })));
    });
    await shot('bell', async () => {
      await centre(page, seen(main.getByText(/The notice still appears in your bell either way/)));
    });
    await shot('save', async () => {
      const save = seen(main.getByRole('button', { name: 'Save Preferences' }));
      await centre(page, save);
      await tap(page, save);
      await seen(page.getByText('Notification preferences saved')).waitFor();
    });
    await shot('outro', async () => {
      await page.waitForTimeout(400);
    });
  });
});
