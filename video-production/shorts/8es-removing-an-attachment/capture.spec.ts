import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { inDays, json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8ES — "Remove a File From a Training Record", on a phone, as a member
 * without training.manage looking at their own Training History.
 *
 * The Hazmat Operations Refresher record holds three files, each listed with
 * the server's `can_remove` (`_removal_refusal` in
 * backend/app/api/v1/endpoints/training_enhancements.py): the certificate the
 * member's approved self-report copied onto it (never removable from here),
 * a signed roster a training officer uploaded (the member may not remove it)
 * and a drill photo the member uploaded by mistake, the only one with a bin.
 * The bin opens "Remove "…"?" with Remove file / Keep it; Remove file is
 * asserted to send exactly one DELETE
 * /training/records/tr-hazmat/attachments/att-photo with no body, and the
 * list is re-read. The record stays in the list. A voided record's Files then
 * lists its file with no bin and says it takes no new ones.
 *
 * Every name, date and file is invented. Responses are snake_case, as the
 * training schemas are. Every GET the app makes is answered here or by the
 * E2E fixtures; one the catch-all answers with `{}` fails the capture.
 */

const stamp = (n: number) => `${inDays(n)}T15:00:00Z`;
const ME = TEST_USER.id;
const HAZMAT = 'Hazmat Operations Refresher';
const PUMP = 'Pump Operations Drill';
const WRONG = 'drill-photo.jpg';
const ROSTER = 'signed-roster.pdf';
const CERT = 'refresher-cert.pdf';

const record = (id: string, course: string, type: string, daysAgo: number, hours: number) => ({
  id,
  organization_id: 'org-1',
  user_id: ME,
  course_name: course,
  training_type: type,
  status: 'completed',
  completion_date: inDays(-daysAgo),
  hours_completed: hours,
  credit_hours: null as number | null,
  expiration_date: null as string | null,
  certification_number: null as string | null,
  source: 'logbook',
  source_label: null,
  voided_at: null as string | null,
  void_reason: null as string | null,
  created_at: stamp(-daysAgo),
  updated_at: stamp(-daysAgo),
});

const HAZMAT_RECORD = record('tr-hazmat', HAZMAT, 'refresher', 9, 8);
const PUMP_RECORD = {
  ...record('tr-pump', PUMP, 'skills_practice', 23, 2.5),
  voided_at: stamp(-20),
  void_reason: 'Entered twice. The drill is on the other Pump Operations record.',
};
const RECORDS = [
  HAZMAT_RECORD,
  record('tr-pump-2', PUMP, 'skills_practice', 23, 2.5),
  PUMP_RECORD,
  record('tr-search', 'Primary and Secondary Search', 'skills_practice', 41, 3),
];

const attachment = (index: number, id: string, file: string, type: string, size: number, removable: boolean) => ({
  index,
  id,
  can_remove: removable,
  file_name: file,
  file_type: type,
  file_size: size,
  uploaded_at: stamp(-9),
});

let hazmatFiles = [
  attachment(0, 'att-cert', CERT, 'application/pdf', 212_480, false),
  attachment(1, 'att-roster', ROSTER, 'application/pdf', 98_304, false),
  attachment(2, 'att-photo', WRONG, 'image/jpeg', 1_482_752, true),
];
const PUMP_FILES = [attachment(0, 'att-signoff', 'pump-drill-signoff.pdf', 'application/pdf', 64_512, false)];

const ME_USER = {
  id: ME,
  organization_id: 'org-1',
  username: TEST_USER.username,
  email: TEST_USER.email,
  first_name: TEST_USER.first_name,
  last_name: TEST_USER.last_name,
  full_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
  membership_number: '142',
  rank: 'firefighter',
  status: 'active',
  roles: [],
  positions: [],
  created_at: stamp(-700),
};

const state = {
  deletes: [] as { path: string; body: string | null }[],
  unmocked: new Set<string>(),
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route(`**/api/v1/users/${ME}/with-roles`, (route) => json(route, ME_USER));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['training'], module_settings: {} })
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
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/training/records'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      if (path === '/api/v1/training/records' && req.method() === 'GET') {
        return json(route, Number(url.searchParams.get('skip') ?? '0') > 0 ? [] : RECORDS);
      }
      const hazmat = `/api/v1/training/records/${HAZMAT_RECORD.id}/attachments`;
      if (path === hazmat && req.method() === 'GET') {
        return json(route, { record_id: HAZMAT_RECORD.id, attachments: hazmatFiles });
      }
      if (path.startsWith(`${hazmat}/`) && req.method() === 'DELETE') {
        state.deletes.push({ path: `${path}${url.search}`, body: req.postData() });
        const id = decodeURIComponent(path.slice(hazmat.length + 1));
        hazmatFiles = hazmatFiles.filter((a) => a.id !== id).map((a, index) => ({ ...a, index }));
        return route.fulfill({ status: 204 });
      }
      const pump = `/api/v1/training/records/${PUMP_RECORD.id}/attachments`;
      if (path === pump && req.method() === 'GET') {
        return json(route, { record_id: PUMP_RECORD.id, attachments: PUMP_FILES });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8es-removing-an-attachment', async ({ page }) => {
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
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await signIn(page, { permissions: ['training.view'] });
  await mock(page);
  await page.goto(`/members/${ME}/training`);

  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Training History' }).waitFor();
  // This Year, the default, would drop the older records in an early-January render.
  await main.getByRole('combobox', { name: 'Training period' }).selectOption({ label: 'Last 12 Months' });
  const records = main.getByRole('list', { name: 'Training records' });
  const hazmatRow = records.getByRole('listitem').filter({ hasText: HAZMAT });
  const voidedRow = records.getByRole('listitem').filter({ hasText: 'voided' });
  await hazmatRow.waitFor();
  // A member is offered Files only: Edit and Void are training.manage's.
  await expect(hazmatRow.getByRole('button', { name: `Edit ${HAZMAT}` })).toHaveCount(0);
  await settle(page);

  const files = page.getByRole('dialog', { name: 'Attachments' });
  const bins = files.getByRole('button', { name: /^Remove / });
  const fileRow = (name: string) => files.getByRole('listitem').filter({ hasText: name });

  await recordShots(page, '8es-removing-an-attachment', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await tap(page, hazmatRow.getByRole('button', { name: `Files for ${HAZMAT}` }));
      await files.getByText(WRONG).waitFor();
    });

    await shot('bins', async () => {
      await expect(bins).toHaveCount(1);
      await expect(fileRow(WRONG).getByRole('button', { name: `Remove ${WRONG}` })).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot('officer', async () => {
      await expect(fileRow(ROSTER).getByRole('link', { name: 'Download' })).toBeVisible();
      await expect(fileRow(ROSTER).getByRole('button')).toHaveCount(0);
      await page.waitForTimeout(1200);
    });

    await shot('cert', async () => {
      await expect(fileRow(CERT).getByRole('link', { name: 'Download' })).toBeVisible();
      await expect(fileRow(CERT).getByRole('button')).toHaveCount(0);
      await page.waitForTimeout(1200);
    });

    const ask = page.getByRole('dialog').filter({ hasText: `Remove "${WRONG}"?` });
    await shot('confirm', async () => {
      await tap(page, fileRow(WRONG).getByRole('button', { name: `Remove ${WRONG}` }));
      await ask.getByRole('button', { name: 'Keep it' }).waitFor();
      await expect(ask).toContainText('The file is deleted from this training record. The record itself stays.');
      await page.waitForTimeout(2200);
    });

    await shot('removed', async () => {
      await tap(page, ask.getByRole('button', { name: 'Remove file' }));
      await page.getByText('File removed').first().waitFor();
      expect(state.deletes).toEqual([
        { path: `/api/v1/training/records/${HAZMAT_RECORD.id}/attachments/att-photo`, body: null },
      ]);
      await files.getByText(WRONG).waitFor({ state: 'detached' });
      await expect(bins).toHaveCount(0);
      await files.getByText(ROSTER).waitFor();
      await files.getByText(CERT).waitFor();
      await page.waitForTimeout(1500);
      await tap(page, files.getByRole('button', { name: 'Close' }));
      await files.waitFor({ state: 'detached' });
      await centre(page, hazmatRow);
      await expect(hazmatRow).toContainText('8 hrs');
    });

    await shot('voided', async () => {
      await tap(page, voidedRow.getByRole('button', { name: `Files for ${PUMP}` }));
      await files.getByText('pump-drill-signoff.pdf').waitFor();
      await expect(files).toContainText('This record was voided. It keeps the files it has, but takes no new ones.');
      await expect(bins).toHaveCount(0);
      await page.waitForTimeout(1200);
    });
  });

  expect(state.deletes).toHaveLength(1);
  expect([...state.unmocked]).toEqual([]);
});
