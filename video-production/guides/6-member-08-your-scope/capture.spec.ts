import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { NO_WORK } from '../../lib/dashboardWork';
import { json } from '../10-pipelines-01-progress/pipeline';
import { CHIEF, CHIEF_PERMISSIONS, SCREEN, mock } from '../04-chief-01-dashboard/dashboard';

/**
 * Member Guide, August 14 inserts — whose data the dashboard shows, and what
 * a personal export leaves out, on a landscape tablet. The dashboard is
 * 04-chief-01-dashboard's, so the leader's My Department is the one that
 * guide films.
 *
 * First signed in as a member with the baseline view grants: the dashboard has
 * no tab strip at all, and no Department pulse, whose figures the server sends
 * only to finance, fundraising and event managers (both asserted). Then, off
 * camera, as the chief: the tabs appear with Personal selected, and none of
 * the department-wide reads (admin summary, operations, asset widgets) has
 * been requested (asserted by counting requests). Opening My Department sends
 * them (asserted).
 *
 * The export beat is on My Account › Privacy. Download my data is answered
 * with a file shaped like DataExportService's, whose shift completion report
 * carries only the fields the department's trainee visibility settings leave
 * on: the officer narrative is off by default, so it is absent. The file is
 * never shown on screen. Every name is invented.
 */

const MEMBER_PERMISSIONS = [
  'members.view',
  'organization.view',
  'events.view',
  'training.view',
  'scheduling.view',
  'documents.view',
  'meetings.view',
  'elections.view',
];

const MEMBER = {
  ...CHIEF,
  username: 'jlee',
  email: 'jordan.lee@your-department.invalid',
  first_name: 'Jordan',
  last_name: 'Lee',
  rank: 'firefighter',
  membership_type: 'member',
  permissions: MEMBER_PERMISSIONS,
};

const EXPORT = {
  profile: { first_name: 'Jordan', last_name: 'Lee', rank: 'firefighter' },
  shift_completion_reports: [
    {
      id: 'scr-1',
      shift_date: '2026-11-04',
      hours_on_shift: 12,
      calls_responded: 3,
      performance_rating: 4,
      areas_of_strength: 'Hose deployment',
      areas_for_improvement: 'Radio discipline',
      skills_observed: ['Ladder raise'],
      review_status: 'approved',
    },
  ],
};

const DEPARTMENT_READS = /\/api\/v1\/dashboard\/(admin-summary|operations|asset-widgets)/;

async function mockExport(page: Page) {
  await page.route('**/api/v1/users/me/consents**', (route) =>
    json(route, [
      { consent_type: 'photo_use', granted: true, updated_at: null },
      { consent_type: 'public_roster_listing', granted: true, updated_at: null },
      { consent_type: 'sms_notifications', granted: false, updated_at: null },
    ])
  );
  await page.route('**/api/v1/users/me/profile-visibility**', (route) =>
    json(route, { email: true, personal_email: false, phone: true, mobile: true, address: false })
  );
  await page.route('**/api/v1/users/contact-info-enabled**', (route) =>
    json(route, { enabled: true, show_email: true, show_phone: true, show_mobile: true })
  );
  await page.route('**/api/v1/users/me/data-export**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Content-Disposition': 'attachment; filename="logbook-personal-data-export.json"' },
      body: JSON.stringify(EXPORT),
    })
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 6-member-08-your-scope', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  const departmentReads: string[] = [];
  page.on('request', (r) => {
    if (DEPARTMENT_READS.test(r.url())) departmentReads.push(r.url());
  });

  await prepare(page);
  await signIn(page, { permissions: MEMBER_PERMISSIONS });
  await mock(page);
  await page.route('**/api/v1/auth/me', (route) => json(route, MEMBER));
  // No position of theirs carries department work, so there is no second tab.
  await page.route('**/api/v1/dashboard/work', (route) => json(route, NO_WORK));
  // The pulse is grant-gated on the server (finance.manage, fundraising.view,
  // events.manage); none is a member's, so every section comes back empty.
  await page.route('**/api/v1/dashboard/widgets**', (route) =>
    json(route, { period: 'month', period_label: 'This month', finance: null, fundraising: null, community: null })
  );
  await mockExport(page);
  await page.goto('/dashboard');

  const main = page.getByRole('main');
  const tabs = main.getByRole('tablist', { name: 'Dashboard view' });
  const department = tabs.getByRole('tab', { name: 'My Department' });
  await main.getByText('Next 30 Days').first().waitFor();
  await settle(page);

  await recordShots(page, '6-member-08-your-scope', async (shot) => {
    await shot(
      'personal',
      async () => {
        await expect(tabs).toHaveCount(0);
        await expect(main.getByText('Department pulse')).toHaveCount(0);
        await page.waitForTimeout(1200);
      },
      async () => {
        await signIn(page, { permissions: CHIEF_PERMISSIONS });
        await mock(page);
        await mockExport(page);
        departmentReads.length = 0;
        await page.goto('/dashboard');
        await main.getByText('Next 30 Days').first().waitFor();
        await settle(page);
      }
    );
    await shot('leader', async () => {
      await expect(tabs.getByRole('tab', { name: 'Personal' })).toHaveAttribute('aria-selected', 'true');
      await centre(page, department);
      await page.waitForTimeout(800);
      expect(departmentReads).toEqual([]);
    });
    await shot(
      'department',
      async () => {
        await page.mouse.move(10, 10);
        await tap(page, department);
        await expect(department).toHaveAttribute('aria-selected', 'true');
        await main.getByRole('heading', { name: 'Department pulse' }).waitFor({ timeout: 15_000 });
        await settle(page);
        expect(departmentReads.length).toBeGreaterThan(0);
      },
      async () => {
        await page.goto('/account');
        await settle(page);
        await tap(
          page,
          main
            .getByRole('navigation', { name: 'Account sections' })
            .getByRole('button', { name: 'Privacy', exact: true })
        );
        await settle(page);
      }
    );
    await shot('export', async () => {
      await centre(page, main.getByRole('heading', { name: 'Your Data' }));
      await page.waitForTimeout(600);
    });
    await shot('hidden', async () => {
      const download = page.waitForEvent('download');
      await tap(page, main.getByRole('button', { name: 'Download my data' }));
      await download;
      await expect(page.getByText('Your data export has been downloaded')).toBeVisible();
      await page.waitForTimeout(800);
    });
  });
});
