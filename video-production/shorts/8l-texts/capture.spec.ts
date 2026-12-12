import { test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8L — "Why You're Not Getting Department Texts".
 *
 * On a phone: the three privacy choices start unanswered, the member ticks
 * Text message notifications, and the Notifications tab's Urgent Text Messages
 * switch is then on too — one setting shown in two places, as
 * `handleSmsAddOnToggle` writes the consent and the preference together. The
 * consent and the preference live in memory so each screen shows what the one
 * before it saved. No message is sent anywhere.
 */

const ME = TEST_USER.id;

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
  notification_preferences: { email_notifications: true } as Record<string, boolean>,
};

const consents: Record<string, boolean | null> = {
  photo_use: null,
  public_roster_listing: null,
  sms_notifications: null,
};

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function mockAccount(page: Page) {
  await page.route('**/api/v1/users/*/with-roles**', (route) => json(route, record));
  await page.route(`**/api/v1/users/${ME}/contact-info**`, (route) => {
    const req = route.request();
    if (req.method() === 'PATCH') {
      const body = (req.postDataJSON() ?? {}) as { notification_preferences?: Record<string, boolean> };
      record.notification_preferences = { ...record.notification_preferences, ...body.notification_preferences };
    }
    return json(route, record);
  });
  await page.route('**/api/v1/users/me/consents**', (route) => {
    const req = route.request();
    if (req.method() === 'PUT') {
      const url = new URL(req.url());
      consents[url.pathname.split('/').pop() ?? ''] = url.searchParams.get('granted') === 'true';
      return json(route, {});
    }
    return json(
      route,
      Object.entries(consents).map(([consent_type, granted]) => ({
        consent_type,
        granted,
        updated_at: granted === null ? null : '2026-12-11T15:00:00Z',
      }))
    );
  });
  await page.route('**/api/v1/users/me/profile-visibility**', (route) =>
    json(route, { email: true, personal_email: false, phone: true, mobile: true, address: false })
  );
  await page.route('**/api/v1/users/me/email-choices**', (route) =>
    json(route, {
      email_notifications: true,
      choices: [
        ['event_reminders', 'Event reminders', ['Reminders before events']],
        ['shift_notices', 'Shift notices', ['Shift reminders', 'Shift assignments']],
      ].map(([key, label, includes]) => ({ key, label, audience: 'members', includes, enabled: true })),
      always_sent: ['Account and security', 'Election ballots', 'Department messages'],
    })
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: 'America/Chicago' });

test('capture 8l-texts', async ({ page }) => {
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
  await signIn(page);
  await mockAccount(page);
  await page.goto('/account');
  await settle(page);

  const main = page.getByRole('main');
  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const section = async (name: RegExp) => {
    await tap(page, seen(main.getByRole('button', { name })));
    await settle(page);
  };

  await recordShots(page, '8l-texts', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(600);
    });
    await shot('choices', async () => {
      await section(/^Privacy/);
      await centre(page, seen(main.getByRole('heading', { name: 'Privacy Choices' })));
    });
    await shot('notanswered', async () => {
      await centre(page, seen(main.getByText('(not answered)')));
    });
    await shot('law', async () => {
      await page.waitForTimeout(400);
    });
    await shot('check', async () => {
      const box = seen(main.getByRole('checkbox', { name: /Text message notifications/ }));
      await centre(page, box);
      // A tap made while the page settles can land beside its target; tap
      // again until the box is actually ticked.
      for (let attempt = 0; attempt < 3 && !(await box.isChecked()); attempt += 1) {
        await tap(page, box);
        await page.waitForTimeout(800);
      }
      if (!(await box.isChecked())) throw new Error('the text-message box never ticked');
      await seen(page.getByText('Text messages turned on')).waitFor();
    });
    await shot('same', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(600);
      await section(/^Notifications/);
      const urgent = seen(main.getByRole('switch', { name: /Urgent Text Messages/ }));
      await centre(page, urgent);
    });
    await shot('mobile', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(600);
      await section(/^Account/);
      await centre(page, seen(main.getByLabel('Mobile')));
    });
    await shot('outro', async () => {
      await page.waitForTimeout(400);
    });
  });
});
