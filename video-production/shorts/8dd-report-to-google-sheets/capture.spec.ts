import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DD — "Send a Report to Google Sheets", on a phone, for an officer
 * who runs reports (reports.view, members.view).
 *
 * GET /reports/google-sheets/status answers `{ available: true }`, as
 * google_sheets_export_status does once the department's Google Workspace
 * integration names a reports folder, so ExportControls offers **Google
 * Sheets** after CSV, Excel and PDF. Member Roster's **Generate Report**
 * opens the report; **Google Sheets** is asserted to POST
 * /reports/export/google-sheets with exactly `{ report_type: 'member_roster' }`
 * (the request that produced the report, never its rows), and the page then
 * shows "Report saved to the department's Google Drive" and **Open the sheet**.
 *
 * No real spreadsheet is shown or linked. ExportControls renders the link only
 * for a docs.google.com/spreadsheets/d/<id>/edit address, so the mocked
 * response carries that shape with an id Drive never issued; once the link is
 * asserted to carry it, its href is swapped for a decoy on an `.invalid` host,
 * so the anchor on screen leads nowhere. The link is never followed.
 *
 * Closing the report and opening it again is asserted to clear the link, as
 * the `[source]` effect in ExportControls does. Every GET that reaches the
 * fixtures' catch-all (which answers `{}`) is recorded and fails the capture.
 * Every name is invented; emails are example.com.
 */

const iso = (d: Date) => d.toISOString();
const MORNING = zoned(zoneDay(0), 9, 0);
const MOCK_SHEET = 'https://docs.google.com/spreadsheets/d/video-decoy-not-a-real-sheet/edit';
const DECOY_SHEET = 'https://sheets.oakville-fire.invalid/spreadsheets/d/video-decoy/edit';

const people: [string, string, string, string, string, string, string[]][] = [
  ['Avery', 'Brooks', 'Captain', 'Station 1', '0112', '2011-03-14', ['Officer']],
  ['Jordan', 'Reyes', 'Lieutenant', 'Station 2', '0127', '2014-06-02', ['Officer']],
  ['Dana', 'Whitfield', 'Firefighter', 'Station 1', '0141', '2017-09-18', ['Member']],
  ['Sam', 'Okafor', 'Firefighter', 'Station 2', '0158', '2019-01-07', ['Member']],
  ['Priya', 'Natarajan', 'Engineer', 'Station 1', '0163', '2020-04-20', ['Member']],
  ['Morgan', 'Lee', 'Firefighter', 'Station 2', '0170', '2022-11-01', ['Member']],
];

const ROSTER = {
  report_type: 'member_roster',
  generated_at: iso(MORNING),
  total_members: people.length,
  active_members: people.length,
  inactive_members: 0,
  members: people.map(([first, last, rank, station, number, joined, roles]) => ({
    id: `u-${last.toLowerCase()}`,
    first_name: first,
    last_name: last,
    email: `${first.toLowerCase()}.${last.toLowerCase()}@example.com`,
    membership_number: number,
    rank,
    status: 'active',
    station,
    joined_date: joined,
    roles,
  })),
};

const state = {
  generated: [] as Record<string, unknown>[],
  sent: [] as unknown[],
  unmocked: new Set<string>(),
};

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['reports'], module_settings: {} })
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
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, { ...TEST_USER, timezone: ZONE, permissions: ['reports.view', 'members.view'] })
  );
  await page.route('**/api/v1/reports/available', (route) =>
    json(route, {
      available_reports: [
        ['member_roster', 'Member Roster', 'member'],
        ['event_attendance', 'Event Attendance', 'event'],
        ['training_summary', 'Training & Program Progress Summary', 'training'],
        ['certification_expiration', 'Certification Expiration', 'training'],
      ].map(([id = '', title = '', category = '']) => ({ id, title, description: title, category, available: true })),
    })
  );
  await page.route('**/api/v1/reports/google-sheets/status', (route) => json(route, { available: true }));
  await page.route('**/api/v1/reports/generate', async (route) => {
    state.generated.push(route.request().postDataJSON() as Record<string, unknown>);
    return json(route, ROSTER);
  });
  await page.route('**/api/v1/reports/export/google-sheets', async (route) => {
    expect(route.request().method()).toBe('POST');
    state.sent.push(route.request().postDataJSON());
    // Drive converts the workbook before the server answers.
    await new Promise((resolve) => setTimeout(resolve, 1400));
    return json(route, { file_id: 'video-decoy-not-a-real-sheet', url: MOCK_SHEET, row_count: people.length });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8dd-report-to-google-sheets', async ({ page }) => {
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
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(MORNING);
  await signIn(page, { permissions: ['reports.view', 'members.view'] });
  await mock(page);
  await page.goto('/reports');

  const main = page.getByRole('main');
  const card = main.getByRole('heading', { name: 'Member Roster', exact: true }).locator('..');
  const generate = card.getByRole('button', { name: 'Generate Report' });
  await generate.waitFor();
  await settle(page);

  const dialog = page.getByRole('dialog');
  const sheets = dialog.getByRole('button', { name: 'Google Sheets', exact: true });
  const link = dialog.getByRole('link', { name: /Open the sheet/ });
  const toastText = page.getByText("Report saved to the department's Google Drive", { exact: true });

  await recordShots(page, '8dd-report-to-google-sheets', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      await centre(page, card);
      await page.waitForTimeout(1500);
    });

    await shot('open', async () => {
      await tap(page, generate);
      await expect(dialog.getByRole('heading', { name: 'Member Roster', exact: true })).toBeVisible();
      expect(state.generated.at(-1)).toEqual({ report_type: 'member_roster' });
      for (const name of ['CSV', 'Excel', 'PDF']) {
        await expect(dialog.getByRole('button', { name, exact: true })).toBeEnabled();
      }
      await expect(sheets).toBeEnabled();
      await page.waitForTimeout(600);
      await centre(page, sheets);
      await page.waitForTimeout(1500);
    });

    await shot('send', async () => {
      await tap(page, sheets);
      await expect(sheets).toHaveAttribute('aria-busy', 'true');
      await expect(toastText).toBeVisible();
      expect(state.sent).toEqual([{ report_type: 'member_roster' }]);
      await expect(link).toHaveAttribute('href', MOCK_SHEET);
      await expect(link).toHaveAttribute('target', '_blank');
      await link.evaluate((a, href) => a.setAttribute('href', href), DECOY_SHEET);
      await page.waitForTimeout(1500);
    });

    await shot('link', async () => {
      await centre(page, link);
      await page.waitForTimeout(1500);
    });

    await shot('drive', async () => {
      await centre(page, dialog.getByText('Dana', { exact: false }).first());
      await page.waitForTimeout(1500);
      await centre(page, link);
      await page.waitForTimeout(800);
    });

    await shot('again', async () => {
      await expect(toastText).toBeHidden({ timeout: 10_000 });
      // Opening the report again clears the last report's link.
      await tap(page, dialog.getByRole('button', { name: 'Close report' }));
      await expect(dialog).toBeHidden();
      await tap(page, generate);
      await expect(sheets).toBeEnabled();
      await expect(link).toHaveCount(0);
      await centre(page, sheets);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.sent).toHaveLength(1);
  expect([...state.unmocked]).toEqual([]);
});
