import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  VIDEO_ROOT,
  ZONE,
  centre,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8EM — "When an Applicant's Physicals Link Stops Working", on a phone,
 * signed out, as the applicant (handbook 13, "The applicant's copy of the
 * page").
 *
 * /physicals/{code} is ApplicantPhysicalsPage, fed by
 * GET /api/public/v1/physicals/{code}. Every read is asserted to carry the
 * code, which is plainly not a token, and the page's URL is never on screen.
 * The page as it loads is what `build_applicant_response` serves: the office,
 * the instructions and a form, no documents_folder_id; no Edit this page, and
 * the form's Download link is asserted to point at the public download route
 * with the same code.
 *
 * What the link does over its life is the backend's own decision:
 * link_checks.py signs a token per case with `screening_info_links.sign` and
 * runs it through the route's `_organization_for`, and the capture asserts
 * the result: an applicant active, on hold or approved opens the page; one
 * withdrawn, rejected, inactive or converted is a 404, as is the module
 * switched off and a link 91 days old (89 still opens). The 404 the page is
 * shown after the cut is that answer, detail and all.
 *
 * Page Unavailable is a dropped connection (the request is aborted), and Try
 * again issues a fresh read that loads the page. Nothing on this page writes.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name, address and number is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** Plainly not a token: no signature, and it says so. */
const CODE = 'EXAMPLE-not-a-real-link.demo-only-0000';

const INFO_PAGE = {
  is_configured: true,
  office_name: 'Oakville Occupational Health',
  address_line1: '200 Example Avenue',
  address_line2: null,
  city: 'Oakville',
  state: 'IL',
  zip_code: '60000',
  phone: '(555) 555-0142',
  email: 'clinic@example.org',
  hours: 'Mon–Fri 7:30 AM – 3:30 PM',
  scheduling_instructions: 'The department books your visit. To change it, call the clinic at least a day ahead.',
  preparation_instructions: 'Bring photo ID and the completed questionnaire from Forms.',
  general_information: null,
  faq_entries: [],
  content_format: 'text',
  updated_at: '2026-12-01T12:00:00Z',
  documents: [
    {
      id: 'doc-history-questionnaire',
      name: 'Medical History Questionnaire',
      description: 'Fill in before your visit',
      file_name: 'medical-history.pdf',
      file_size: 120000,
      file_type: 'application/pdf',
    },
  ],
  documents_folder_id: null,
};

interface Outcome {
  status: number;
  detail?: string;
  organization_id?: string;
}
type Checks = Record<string, Outcome> & { lifetime_days: unknown };

/** link_checks.py: which links the route opens, case by case. */
function linkChecks(): Checks {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', '8em-applicant-physicals-page', 'link_checks.py');
  const run = spawnSync(python, ['-I', script], { encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`link_checks.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Checks;
}

type Mode = 'open' | 'offline' | 'gone';

const state = {
  mode: 'open' as Mode,
  reads: [] as { code: string; mode: Mode }[],
  gone: null as Outcome | null,
  unmocked: new Set<string>(),
};

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/public/v1/physicals/**', (route) => {
    const request = route.request();
    if (request.method() !== 'GET') return json(route, { detail: 'unexpected' }, 405);
    const parts = new URL(request.url()).pathname.split('/');
    state.reads.push({ code: decodeURIComponent(parts[parts.length - 1] ?? ''), mode: state.mode });
    if (state.mode === 'offline') return route.abort('internetdisconnected');
    if (state.mode === 'gone' && state.gone) return json(route, { detail: state.gone.detail }, state.gone.status);
    return json(route, INFO_PAGE);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8em-applicant-physicals-page', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\//, ''));
    });
  }
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  // The backend's answer for each case the narration names.
  const checks = linkChecks();
  expect(checks.lifetime_days).toBe(90);
  for (const open of ['active', 'on_hold', 'approved', 'day_89']) {
    expect(checks[open]).toEqual({ status: 200, organization_id: 'org-1' });
  }
  for (const closed of ['withdrawn', 'rejected', 'inactive', 'converted', 'module_off', 'day_91']) {
    expect(checks[closed]).toEqual({ status: 404, detail: 'Not found' });
  }
  state.gone = checks.withdrawn ?? null;

  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(0), 18, 0));
  // The fixtures' catch-all; then sign out, as the applicant has no account.
  await signIn(page);
  await mock(page);
  await page.evaluate(() => localStorage.removeItem('has_session'));
  await page.goto(`/physicals/${CODE}`);
  await expect(page.getByRole('heading', { name: 'Physicals', level: 1 })).toBeVisible();
  await settle(page);

  const download = page.getByRole('link', { name: 'Download Medical History Questionnaire' });
  const heading = page.getByRole('heading', { level: 1 });

  /** Reload with the recording paused, so the boot screen is not filmed. */
  const reload = async (mode: Mode, expected: string) => {
    state.mode = mode;
    await offCamera(async () => {
      await page.reload();
      await expect(heading).toHaveText(expected);
      await page.evaluate(() => document.fonts.ready);
    });
    // The screencast sends a frame only when the screen changes.
    await page.evaluate(() => window.scrollTo({ top: 1 }));
    await page.waitForTimeout(150);
    await page.evaluate(() => window.scrollTo({ top: 0 }));
  };

  await recordShots(page, '8em-applicant-physicals-page', async (shot) => {
    await shot('hook', async () => {
      await expect(
        page.getByText('Where your physical takes place, how to schedule it, and what to bring.')
      ).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Oakville Occupational Health' })).toBeVisible();
      await page.waitForTimeout(2500);
    });

    await shot('forms', async () => {
      await centre(page, page.getByRole('heading', { name: 'How to schedule' }));
      await page.waitForTimeout(1500);
      await centre(page, page.getByRole('heading', { name: 'Forms' }));
      await expect(download).toHaveAttribute(
        'href',
        `/api/public/v1/physicals/${CODE}/documents/doc-history-questionnaire`
      );
      await expect(page.getByText('Edit this page')).toHaveCount(0);
      await expect(page.getByRole('link', { name: /Documents/ })).toHaveCount(0);
    });

    await shot('personal', async () => {
      await page.waitForTimeout(1200);
      await centre(page, heading);
    });

    await shot('unavailable', async () => {
      await reload('offline', 'Page Unavailable');
      await expect(
        page.getByText('The physicals information could not be loaded. Try again in a few minutes.')
      ).toBeVisible();
    });

    await shot('retry', async () => {
      await page.waitForTimeout(900);
      state.mode = 'open';
      await tap(page, page.getByRole('button', { name: 'Try again' }));
      await expect(heading).toHaveText('Physicals');
      await expect(page.getByRole('heading', { name: 'Oakville Occupational Health' })).toBeVisible();
    });

    await shot('gone', async () => {
      await page.waitForTimeout(1500);
      await reload('gone', 'Link No Longer Active');
    });

    await shot('same', async () => {
      await expect(
        page.getByText(
          'This link has expired or is no longer active. Contact the department for directions to your physical.'
        )
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
      await page.waitForTimeout(1500);
    });
  });

  // Every read carried the code, and each state was actually served.
  expect(new Set(state.reads.map((r) => r.code))).toEqual(new Set([CODE]));
  expect(new Set(state.reads.map((r) => r.mode))).toEqual(new Set<Mode>(['open', 'offline', 'gone']));
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  await expect(page.locator('body')).not.toContainText(CODE);
  expect([...state.unmocked]).toEqual([]);
});
