import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  VIDEO_ROOT,
  ZONE,
  centre,
  choose,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DZ — "Every Signed Review in One Download", on a phone, as an
 * officer holding evaluations.view_all (and no other evaluations grant, so
 * the page offers no drafting), with no second factor and no passkey.
 *
 * All evaluations lists last year's period, five reviews of which four are
 * finalized, and this year's, two reviews still in progress. Choosing this
 * year's period shows Period results with "0 of 2 complete" and Download
 * signed PDFs disabled (EvaluationListPage disables it while no listed row is
 * finalized); choosing last year's reads "4 of 5 complete" and enables it.
 *
 * The first GET /evaluations/export-pdfs is answered the way require_stepup
 * answers a session that has not re-verified (403, LB-AUTH-013); the shared
 * client opens Confirm it's you, an invented password is typed (shown as
 * dots), POST /auth/step-up is asserted to carry exactly it, and the client
 * repeats the download. The repeat is asserted to carry period_id of last
 * year's period and nothing else, and is held for a moment so the button's
 * Preparing… shows. Its body is a zip laid out by pdfs_backend.py the way
 * EvaluationDocumentService.period_bundle lays it out: the finalized rows
 * only, by member name, each named with the service's own _bundle_name
 * ("Member - Form - period end.pdf", the form's "/" becoming "_"). The
 * entries hold placeholder bytes, not rendered PDFs, and are never opened.
 *
 * The browser is asserted to save evaluation-pdfs.zip with exactly the bytes
 * served; the listing drawn over the app, standing in for a phone's file
 * viewer, is the names read back out of that saved file. The list the server
 * sends a view_all holder never includes their own evaluation, so neither
 * does this one.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture, and no write but the step-up is allowed. Every name is
 * invented.
 */

const PERMISSIONS = [...TEST_USER.permissions, 'evaluations.view_all'];
const PASSWORD = 'example-only-passphrase';
const ZIP = 'evaluation-pdfs.zip';

const YEAR = zoneDay(0).getUTCFullYear();
const LAST = String(YEAR - 1);
const THIS = String(YEAR);

const LAST_PERIOD = { id: 'per-last', name: `${LAST} annual reviews`, start: `${LAST}-01-01`, end: `${LAST}-12-31` };
const THIS_PERIOD = { id: 'per-this', name: `${THIS} annual reviews`, start: `${THIS}-01-01`, end: `${THIS}-12-31` };

const LEVELS = ['Unsatisfactory', 'Needs improvement', 'Meets expectations', 'Exceeds expectations', 'Outstanding'];

const HARPER = { id: 'u-harper', name: 'Jamie Harper' };
const DELGADO = { id: 'u-delgado', name: 'Pat Delgado' };

type Person = { id: string; name: string };
interface Row {
  member: string;
  evaluator: Person;
  grade: string | null;
  form?: string;
}

const DRIVER_FORM = 'Driver/Operator Review';

const LAST_YEAR: Row[] = [
  { member: 'Avery Brooks', evaluator: HARPER, grade: 'Meets expectations' },
  { member: 'Blair Okafor', evaluator: DELGADO, grade: 'Exceeds expectations', form: DRIVER_FORM },
  { member: 'Casey Lindqvist', evaluator: HARPER, grade: 'Outstanding' },
  { member: 'Dana Smiley', evaluator: DELGADO, grade: 'Meets expectations' },
  // Still in progress: counted in "of 5", and left out of the zip.
  { member: 'Emery Park', evaluator: DELGADO, grade: null },
];
const THIS_YEAR: Row[] = [
  { member: 'Avery Brooks', evaluator: HARPER, grade: null },
  { member: 'Casey Lindqvist', evaluator: HARPER, grade: null },
];

const slug = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, '-');

function summary(row: Row, period: typeof LAST_PERIOD) {
  const finalized = row.grade !== null;
  return {
    id: `ev-${period.id}-${slug(row.member)}`,
    member: { id: `u-${slug(row.member)}`, name: row.member },
    evaluator: row.evaluator,
    period_id: period.id,
    period_name: period.name,
    period_start: period.start,
    period_end: period.end,
    template_name: row.form ?? 'Annual Member Evaluation',
    // The template kinds are annual and interim; a driver's review is not annual.
    kind: row.form ? 'interim' : 'annual',
    status: finalized ? 'finalized' : 'in_progress',
    current_step: finalized ? null : 'Evaluator',
    current_step_due: finalized ? null : `${period === LAST_PERIOD ? THIS : String(YEAR + 1)}-01-31`,
    created_at: `${period.start}T15:00:00Z`,
    overall_grade: row.grade,
  };
}

const ROWS = [...THIS_YEAR.map((r) => summary(r, THIS_PERIOD)), ...LAST_YEAR.map((r) => summary(r, LAST_PERIOD))];

/** EvaluationService.grade_spread over the rows above. */
function spread(periodId: string) {
  const tally = () => ({ counts: LEVELS.map(() => 0), other: 0, total: 0 });
  const department = tally();
  const byEvaluator = new Map<string, { evaluator_id: string | null; name: string } & ReturnType<typeof tally>>();
  for (const row of ROWS.filter((r) => r.period_id === periodId && r.status === 'finalized')) {
    const entry = byEvaluator.get(row.evaluator.id) ?? {
      evaluator_id: row.evaluator.id,
      name: row.evaluator.name,
      ...tally(),
    };
    byEvaluator.set(row.evaluator.id, entry);
    for (const counted of [entry, department]) {
      counted.total += 1;
      const index = LEVELS.indexOf(row.overall_grade ?? '');
      if (index === -1) counted.other += 1;
      else counted.counts[index] = (counted.counts[index] ?? 0) + 1;
    }
  }
  return {
    levels: LEVELS,
    evaluators: [...byEvaluator.values()].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase())),
    department,
  };
}

const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
const helper = join(VIDEO_ROOT, 'shorts', '8dz-period-signed-pdfs', 'pdfs_backend.py');
const ask = <T>(...request: unknown[]): T =>
  JSON.parse(execFileSync(python, ['-I', helper], { input: JSON.stringify(request), encoding: 'utf8' })) as T;

const BUNDLE = ask<{ zip: string; names: string[] }>(
  'bundle',
  ROWS.filter((r) => r.period_id === LAST_PERIOD.id)
);
const EXPECTED_NAMES = [
  `Avery Brooks - Annual Member Evaluation - ${LAST}-12-31.pdf`,
  `Blair Okafor - Driver_Operator Review - ${LAST}-12-31.pdf`,
  `Casey Lindqvist - Annual Member Evaluation - ${LAST}-12-31.pdf`,
  `Dana Smiley - Annual Member Evaluation - ${LAST}-12-31.pdf`,
];

const state = {
  steppedUp: false,
  refused: 0,
  stepUps: [] as Record<string, unknown>[],
  downloads: [] as Record<string, string>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, {
      ...TEST_USER,
      timezone: ZONE,
      permissions: PERMISSIONS,
      // No second factor and no passkey: the step-up asks for the password.
      mfa_enabled: false,
      passkey_count: 0,
    })
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['events', 'scheduling', 'training', 'reports'],
      module_settings: {},
    })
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
  await page.route('**/api/v1/auth/step-up', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.stepUps.push(body);
    if (body.password !== PASSWORD) return json(route, { detail: 'Verification failed', code: 'LB-AUTH-004' }, 400);
    state.steppedUp = true;
    return json(route, { verified: true, valid_for_minutes: 10 });
  });
  await page.route('**/api/v1/evaluations**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^.*\/api\/v1/, '');
    if (req.method() !== 'GET') {
      state.writes.push(`${req.method()} ${path}`);
      return json(route, { detail: 'unexpected' }, 405);
    }
    if (path === '/evaluations') return json(route, ROWS);
    if (path === '/evaluations/attention') return json(route, { mine: 0, overdue: 0 });
    if (path === '/evaluations/removed') return json(route, []);
    if (path === '/evaluations/grade-spread') return json(route, spread(url.searchParams.get('period_id') ?? ''));
    if (path === '/evaluations/export-pdfs') {
      if (!state.steppedUp) {
        state.refused += 1;
        return route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Please confirm your identity to continue.', code: 'LB-AUTH-013' }),
        });
      }
      state.downloads.push(Object.fromEntries(url.searchParams));
      // Held a moment so the button's Preparing… is on screen, as a real
      // period's zip takes a while to build.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return route.fulfill({
        status: 200,
        contentType: 'application/zip',
        headers: { 'Content-Disposition': `attachment; filename="${ZIP}"`, 'Cache-Control': 'no-store' },
        body: Buffer.from(BUNDLE.zip, 'base64'),
      });
    }
    state.unmocked.add(`GET ${path}`);
    return json(route, { detail: 'Not found' }, 404);
  });
}

/** A file listing drawn over the app, standing in for a phone's file viewer. */
async function openListing(page: Page, file: string, names: string[]) {
  await page.evaluate(
    ({ file, names }) => {
      document.documentElement.style.overflow = 'hidden';
      document.documentElement.style.scrollbarGutter = 'auto';
      const shell = document.createElement('div');
      shell.id = 'video-file-viewer';
      shell.style.cssText =
        'position:fixed;inset:0;z-index:2147483000;background:#1e1f22;display:flex;flex-direction:column;' +
        'opacity:0;transition:opacity .3s ease-out;font-family:Inter,"DejaVu Sans",system-ui,sans-serif';
      const top = document.createElement('div');
      top.style.cssText =
        'height:48px;flex:0 0 48px;background:#2b2d31;color:#e8eaed;display:flex;align-items:center;' +
        'padding:0 14px;box-shadow:0 1px 4px rgba(0,0,0,.5);font-size:14px';
      top.textContent = file;
      const count = document.createElement('div');
      count.style.cssText = 'color:#9aa0a6;font-size:12px;padding:12px 14px 4px';
      count.textContent = `${names.length} items`;
      const list = document.createElement('ul');
      list.style.cssText = 'list-style:none;margin:0;padding:0 8px';
      for (const name of names) {
        const item = document.createElement('li');
        item.dataset.entry = name;
        item.style.cssText =
          'display:flex;align-items:center;gap:12px;padding:12px 6px;border-bottom:1px solid #34363b;' +
          'transition:background .3s ease-out';
        const badge = document.createElement('span');
        badge.textContent = 'PDF';
        badge.style.cssText =
          'flex:0 0 38px;height:46px;border-radius:4px;background:#b3261e;color:#fff;font-size:11px;' +
          'font-weight:700;display:flex;align-items:flex-end;justify-content:center;padding-bottom:6px;' +
          'box-sizing:border-box';
        const label = document.createElement('span');
        label.textContent = name;
        label.style.cssText = 'color:#e8eaed;font-size:14px;line-height:1.35;word-break:break-word';
        item.append(badge, label);
        list.appendChild(item);
      }
      shell.append(top, count, list);
      document.body.appendChild(shell);
      requestAnimationFrame(() => {
        shell.style.opacity = '1';
      });
    },
    { file, names }
  );
  await page.waitForTimeout(500);
}

/** Tint one entry of the listing, as a finger resting on it would. */
async function markEntry(page: Page, name: string | null) {
  await page.evaluate((name) => {
    for (const item of document.querySelectorAll<HTMLElement>('#video-file-viewer li')) {
      item.style.background = item.dataset.entry === name ? '#3a3d44' : 'transparent';
    }
  }, name);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8dz-period-signed-pdfs', async ({ page }) => {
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
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.includes('/api/v1/') && r.method() !== 'GET' && path !== '/api/v1/auth/step-up') {
      state.writes.push(`${r.method()} ${path}`);
    }
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  expect(BUNDLE.names).toEqual(EXPECTED_NAMES);

  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/reports/evaluations/conduct');

  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'All evaluations' })).toBeVisible();
  await expect(main.getByRole('link', { name: 'Emery Park' })).toHaveCount(1);
  await settle(page);

  const periodSelect = main.getByLabel('Period', { exact: true });
  const results = main.getByRole('region', { name: 'Period results' });
  const csv = results.getByRole('button', { name: 'Export CSV', exact: true });
  const pdfs = results.getByRole('button', { name: 'Download signed PDFs', exact: true });
  const stepUp = page.getByRole('dialog', { name: "Confirm it's you" });

  await recordShots(page, '8dz-period-signed-pdfs', async (shot) => {
    await shot('hook', async () => {
      await centre(page, periodSelect);
      await page.waitForTimeout(1500);
      await choose(page, periodSelect, THIS_PERIOD.id);
      await expect(results).toBeVisible();
    });

    await shot('greyed', async () => {
      await expect(results).toContainText('0 of 2 complete');
      await expect(csv).toBeEnabled();
      await expect(pdfs).toBeDisabled();
      await centre(page, pdfs);
      await page.waitForTimeout(1500);
    });

    await shot('ready', async () => {
      await centre(page, periodSelect);
      await choose(page, periodSelect, LAST_PERIOD.id);
      await expect(results).toContainText('4 of 5 complete');
      await expect(pdfs).toBeEnabled();
      await centre(page, pdfs);
      await page.waitForTimeout(1200);
    });

    let download: Promise<import('@playwright/test').Download> | null = null;
    await shot('stepup', async () => {
      download = page.waitForEvent('download', { timeout: 30_000 });
      await tap(page, pdfs);
      await stepUp.waitFor();
      expect(state.refused).toBe(1);
      expect(state.downloads).toEqual([]);
      const field = stepUp.getByLabel('Password', { exact: true });
      await expect(field).toHaveAttribute('type', 'password');
      await tap(page, field);
      await field.pressSequentially(PASSWORD, { delay: 45 });
      await page.waitForTimeout(300);
      await tap(page, stepUp.getByRole('button', { name: 'Confirm', exact: true }));
      await expect.poll(() => state.stepUps).toEqual([{ password: PASSWORD }]);
      await expect(stepUp).toHaveCount(0);
      await expect(results.getByRole('button', { name: 'Preparing…', exact: true })).toBeVisible();
      expect(state.downloads).toEqual([{ period_id: LAST_PERIOD.id }]);
    });

    let saved: string[] = [];
    await shot('saved', async () => {
      if (!download) throw new Error('no download awaited');
      const file = await download;
      expect(file.suggestedFilename()).toBe(ZIP);
      const path = await file.path();
      expect((await readFile(path)).equals(Buffer.from(BUNDLE.zip, 'base64'))).toBe(true);
      saved = ask<{ names: string[] }>('list', path).names;
      expect(saved).toEqual(EXPECTED_NAMES);
      await expect(pdfs).toBeEnabled();
      await page.waitForTimeout(600);
      await openListing(page, ZIP, saved);
      await page.waitForTimeout(1200);
    });

    await shot('names', async () => {
      await markEntry(page, saved[1] ?? null);
      await page.waitForTimeout(2600);
      await markEntry(page, null);
    });

    await shot('signed', async () => {
      await page.waitForTimeout(1200);
    });
  });

  expect(state.downloads).toEqual([{ period_id: LAST_PERIOD.id }]);
  expect(state.stepUps).toEqual([{ password: PASSWORD }]);
  expect(state.writes).toEqual([]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
