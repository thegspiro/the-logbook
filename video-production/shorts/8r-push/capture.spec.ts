import { test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8R — "Get Department Alerts on Your Lock Screen".
 *
 * On a phone: the notification bell's inbox, then My Account → Notifications
 * and the Push Notifications on This Device switch. Headless Chromium has no
 * push service and no permission prompt, so an init script stands in for the
 * browser half — Notification.requestPermission answers granted and the
 * service worker hands back a fake subscription — while the app's own hook
 * (`usePushNotifications`) runs unchanged against mocked config and subscribe
 * endpoints. Nothing is registered with any push service.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

const NOTIFICATIONS = [
  {
    id: 'n-1',
    subject: 'Event reminder: Monday Night Drill',
    message: 'Ladder operations starts at 19:00 in the apparatus bay.',
    category: 'events',
    read: false,
    pinned: false,
    sent_at: hoursAgo(1),
    created_at: hoursAgo(1),
    action_url: '/events',
  },
  {
    id: 'n-2',
    subject: 'Certification expiring soon',
    message: 'Your CPR / BLS Provider certification expires in 24 days.',
    category: 'training',
    read: false,
    pinned: false,
    sent_at: hoursAgo(5),
    created_at: hoursAgo(5),
    action_url: '/training/my-training',
  },
  {
    id: 'n-3',
    subject: 'Shift changed',
    message: 'Saturday’s day shift now starts at 06:00.',
    category: 'scheduling',
    read: false,
    pinned: false,
    sent_at: hoursAgo(26),
    created_at: hoursAgo(26),
    action_url: '/scheduling',
  },
];

/** Stand-in for the browser's push machinery; see the file comment. */
function fakePushBrowser() {
  let permission: NotificationPermission = 'default';
  let subscription: object | null = null;
  Object.defineProperty(Notification, 'permission', { get: () => permission });
  Notification.requestPermission = () => {
    permission = 'granted';
    return Promise.resolve(permission);
  };
  const pushManager = {
    getSubscription: () => Promise.resolve(subscription),
    subscribe: () => {
      subscription = {
        endpoint: 'https://push.invalid/demo-device',
        toJSON: () => ({
          endpoint: 'https://push.invalid/demo-device',
          keys: { p256dh: 'demo', auth: 'demo' },
        }),
      };
      return Promise.resolve(subscription);
    },
  };
  Object.defineProperty(ServiceWorkerContainer.prototype, 'ready', {
    get: () => Promise.resolve({ pushManager }),
  });
}

async function mockPush(page: Page) {
  await page.addInitScript(fakePushBrowser);
  await page.route('**/api/v1/notifications/push/config**', (route) =>
    json(route, { enabled: true, public_key: 'AAAAAAAAAAAAAAAAAAAAAA' })
  );
  await page.route('**/api/v1/notifications/push/subscribe**', (route) => json(route, { ok: true }));
  await page.route('**/api/v1/notifications/my?**', (route) =>
    json(route, { logs: NOTIFICATIONS, total: NOTIFICATIONS.length, skip: 0, limit: 10 })
  );
  await page.route('**/api/v1/notifications/my/unread-count**', (route) =>
    json(route, { unread_count: NOTIFICATIONS.length })
  );
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) =>
    json(route, { categories: { events: 1, training: 1, scheduling: 1 } })
  );
  // My Account opens on the Account form; without the member's record it
  // flashes an empty, already-invalid First Name on the way to Notifications.
  await page.route('**/api/v1/users/*/with-roles**', (route) =>
    json(route, {
      ...TEST_USER,
      organization_id: 'org-1',
      full_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
      membership_number: '100',
      status: 'active',
      mobile: '555-0142',
      emergency_contacts: [],
      roles: [],
      notification_preferences: { email_notifications: true, sms_notifications: false },
    })
  );
  // My Account reads both lists as it loads; the shared catch-all answers an
  // object, which takes the page down.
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
  await page.route('**/api/v1/users/me/email-choices**', (route) =>
    json(route, {
      email_notifications: true,
      choices: [
        {
          key: 'event_reminders',
          label: 'Event reminders',
          audience: 'members',
          includes: ['Reminders before events'],
          enabled: true,
        },
        {
          key: 'shift_notices',
          label: 'Shift notices',
          audience: 'members',
          includes: ['Shift reminders'],
          enabled: true,
        },
      ],
      always_sent: ['Account and security', 'Election ballots', 'Department messages'],
    })
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: 'America/Chicago' });

test('capture 8r-push', async ({ page }) => {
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
  await mockPush(page);
  await page.goto('/notifications?tab=inbox');
  await settle(page);

  const main = page.getByRole('main');
  const seen = (loc: Locator) => loc.locator('visible=true').first();

  await recordShots(page, '8r-push', async (shot) => {
    await shot('hook', async () => {
      await seen(main.getByText('Event reminder: Monday Night Drill')).waitFor();
      await page.waitForTimeout(600);
    });
    await shot('bell', async () => {
      await seen(main.getByText('Shift changed')).waitFor();
      await page.waitForTimeout(600);
    });
    await shot('find', async () => {
      await page.goto('/account');
      await settle(page);
      await tap(page, seen(main.getByRole('button', { name: /^Notifications/ })));
      await settle(page);
      await centre(page, seen(main.getByText('Push Notifications on This Device')));
    });
    await shot('toggle', async () => {
      const push = seen(main.getByRole('switch', { name: 'Push notifications on this device' }));
      // A tap made while the page settles can land beside its target; tap
      // again until the switch reports on.
      for (let attempt = 0; attempt < 3 && (await push.getAttribute('aria-checked')) !== 'true'; attempt += 1) {
        await tap(page, push);
        await page.waitForTimeout(1_000);
      }
      if ((await push.getAttribute('aria-checked')) !== 'true') throw new Error('the push switch never turned on');
    });
    await shot('iphone', async () => {
      await page.waitForTimeout(400);
    });
    await shot('missing', async () => {
      await page.waitForTimeout(400);
    });
    await shot('device', async () => {
      await centre(page, seen(main.getByText(/Enabled per device/)));
    });
    await shot('outro', async () => {
      await centre(page, seen(main.getByText('Email Notifications')));
    });
  });
});
