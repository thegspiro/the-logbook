import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8K — "Download Everything The Logbook Knows About You".
 *
 * My Account → Privacy → Your Data, on a phone. The export endpoint answers
 * with an invented file laid out like the real one (the section names are
 * `data_export_service.py`'s), and after the download the short opens that
 * same file so the viewer sees what is in it. Every value is made up; the
 * email is the shared demo user's, on the reserved example.com domain, so it
 * matches what My Account shows.
 */

const ME = 'e2e-user-id';

const EXPORT = {
  export_format: 'the-logbook/personal-data-export/v1',
  generated_at: '2026-12-11T14:05:00Z',
  profile: {
    id: ME,
    first_name: 'Alex',
    last_name: 'Tester',
    email: 'e2e@example.com',
    rank: 'lieutenant',
    station: 'Station 1',
    service_since: '2016-04-11',
  },
  training_records: [
    { course_name: 'CPR / BLS Provider', completion_date: '2025-01-14', expiration_date: '2027-01-14', hours: 4 },
    { course_name: 'Hazmat Operations Refresher', completion_date: '2026-11-02', hours: 8 },
  ],
  shift_attendance: [
    { shift_date: '2026-12-06', position: 'firefighter', hours: 24 },
    { shift_date: '2026-11-28', position: 'driver', hours: 12 },
  ],
  event_rsvps: [{ event: 'Monday Night Drill: Ladder Operations', status: 'going', checked_in: true }],
  admin_hours: [{ category: 'Station maintenance', hours: 3.5, date: '2026-12-02' }],
  equipment_assignments: [{ item: 'Structural helmet', serial: 'H-1042' }],
  medical_screening_records: [{ screening: 'Annual physical', completed: '2026-03-18' }],
};

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function mockExport(page: Page) {
  await page.route('**/api/v1/users/me/data-export**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'content-disposition': 'attachment; filename="logbook-personal-data-export.json"' },
      body: JSON.stringify(EXPORT),
    })
  );
  await page.route('**/api/v1/users/me/consents**', (route) =>
    json(route, [
      { consent_type: 'photo_use', granted: true },
      { consent_type: 'public_roster_listing', granted: false },
      { consent_type: 'sms_notifications', granted: true },
    ])
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: 'America/Chicago' });

test('capture 8k-data-export', async ({ page }) => {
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
  await signIn(page, { memberRecord: true });
  await mockExport(page);
  await page.goto('/account');
  await settle(page);

  const main = page.getByRole('main');
  const seen = (loc: Locator) => loc.locator('visible=true').first();

  await recordShots(page, '8k-data-export', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(600);
    });
    await shot('privacy', async () => {
      await tap(page, seen(main.getByRole('button', { name: /^Privacy/ })));
      await seen(main.getByRole('heading', { name: 'Your Data' })).waitFor();
      await settle(page);
    });
    await shot('scroll', async () => {
      await centre(page, seen(main.getByRole('heading', { name: 'Your Data' })));
    });
    await shot('download', async () => {
      const button = seen(main.getByRole('button', { name: 'Download my data' }));
      let downloaded = false;
      page.on('download', () => {
        downloaded = true;
      });
      // A tap made while the page settles can land beside its target, so tap
      // again until the download has actually started.
      for (let attempt = 0; attempt < 3 && !downloaded; attempt += 1) {
        await centre(page, button);
        await tap(page, button);
        await page.waitForTimeout(900);
      }
      if (!downloaded) throw new Error('the download never started');
      await page.waitForTimeout(400);
    });
    await shot('file', async () => {
      // The file the download just delivered, opened as a phone shows a text file.
      const text = JSON.stringify(EXPORT, null, 2);
      await page.goto(`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`);
      await page.addStyleTag({
        content:
          'body{margin:0;padding:14px;background:#fff;color:#111}pre{white-space:pre-wrap;font-size:12px;line-height:1.45}',
      });
      await page.waitForTimeout(1200);
      await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight / 2.2, behavior: 'smooth' }));
      await page.waitForTimeout(1600);
    });
    await shot('only', async () => {
      await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }));
      await page.waitForTimeout(800);
    });
    await shot('outro', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(500);
    });
  });
});
