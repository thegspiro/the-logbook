import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { MODULE_CONFIG } from '../15-skills-01-sheet/skills';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Training Officer Part 2, Chapter 3 — "Compliance Reports", on a landscape
 * tablet.
 *
 * A training officer opens Program Management › Reports and downloads the
 * compliance report (the export request and the file are asserted), then
 * picks This Quarter for every member's records and downloads them as one
 * PDF (the request's format and date window are asserted). The file bodies
 * are placeholders; nothing on screen is read from them.
 */

const SCREEN = { width: 1180, height: 820 };

const state = { exports: [] as Record<string, unknown>[] };

async function mock(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/training/reports/export', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.exports.push(body);
    const pdf = body.format === 'pdf';
    return route.fulfill({
      status: 200,
      contentType: pdf ? 'application/pdf' : 'text/csv',
      body: pdf ? '%PDF-1.4\n%%EOF\n' : 'Member,Standing\n',
    });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-compliance-03-reports', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: ['training.view', 'training.manage'] });
  await mock(page);
  await page.goto('/training/admin?page=enhancements&tab=reports');

  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Reports & Analytics' }).waitFor();
  await settle(page);
  const card = (name: string) => main.getByRole('button', { name: new RegExp(`^${name}`) });
  const period = main.getByRole('combobox', { name: 'Member records period' });

  await recordShots(page, '16-compliance-03-reports', async (shot) => {
    await shot('when', async () => {
      await centre(page, main.getByRole('heading', { name: 'Reports & Analytics' }));
    });
    await shot('compliance', async () => {
      const [download] = await Promise.all([page.waitForEvent('download'), tap(page, card('Compliance Report'))]);
      expect(download.suggestedFilename()).toMatch(/^training_report_compliance_\d{4}-\d{2}-\d{2}\.csv$/);
      expect(state.exports[0]).toEqual({ report_type: 'compliance', format: 'csv' });
    });
    await shot('hours', async () => {
      await centre(page, card('Hours Summary'));
    });
    await shot('certs', async () => {
      await centre(page, card('Certification Report'));
    });
    await shot('records', async () => {
      await centre(page, period);
      await choose(page, period, 'quarter');
      await expect(period).toHaveValue('quarter');
    });
    await shot('formats', async () => {
      const pdf = main.getByRole('button', { name: 'PDF', exact: true });
      await centre(page, pdf);
      const [download] = await Promise.all([page.waitForEvent('download'), tap(page, pdf)]);
      expect(download.suggestedFilename()).toMatch(/^training_member_records_quarter_.*\.pdf$/);
      expect(state.exports[1]).toMatchObject({ report_type: 'member_records', format: 'pdf' });
      expect(String(state.exports[1]?.start_date)).toMatch(/^\d{4}-(01|04|07|10)-01$/);
    });
    await shot('inspector', async () => {
      await page.waitForTimeout(800);
    });
  });
});
