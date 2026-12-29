import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_DEPARTMENT, TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, VIDEO_ROOT, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8GL — "Importing Years of Past Shifts", on a phone (handbook 3,
 * "Importing years of past shifts").
 *
 * The fixture user (`scheduling.manage`) opens Administration → Scheduling,
 * taps Shift History Import, downloads the template (its header row is the
 * backend's `TEMPLATE_HEADERS`), picks a seven-row CSV exported from an old
 * system, chooses UTC as the zone its times were written in, and uploads it.
 * The upload is asserted to POST the file and `timezone=UTC` as multipart.
 *
 * Every review screen is the backend's own reading of that file: draft.py runs
 * the upload route's CSV reader, the import engine and the service's
 * `analysis_view` over an invented department (four members, two units), once
 * per point in the short, and validates each with `ShiftHistoryImportDetail`.
 * The draft opens on Issues with two: Dale Ostrow (#098) matches nobody, and
 * line 4 is an 85% match for the first E1 crew. Resolve opens Members, where
 * choosing "Create as an archived former member" is asserted to PUT
 * `{members: {"number:098": {action: "create"}}}`; on Shifts, Same shift is
 * asserted to PATCH line 4's row with `{match_decision: "accept"}`. Commit
 * import shows the backend-derived counts and "cannot be undone as a batch",
 * and is asserted to POST `/commit` with no payload (`null`). Each recorded write is then
 * parsed with its endpoint's request schema (draft.py again).
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name is invented.
 */

const SHORT = '8gl-shift-history-import';
const IMPORT_ID = '6b2d8f4a-3c1e-4a7b-9d5f-0e2a4c6b8d1f';
const FILENAME = 'old-system-2021.csv';
const ROW_IDS = [
  'a1c3e5f7-0b2d-4f6a-8c1e-3a5c7e9b1d01',
  'a1c3e5f7-0b2d-4f6a-8c1e-3a5c7e9b1d02',
  'a1c3e5f7-0b2d-4f6a-8c1e-3a5c7e9b1d03',
  'a1c3e5f7-0b2d-4f6a-8c1e-3a5c7e9b1d04',
  'a1c3e5f7-0b2d-4f6a-8c1e-3a5c7e9b1d05',
  'a1c3e5f7-0b2d-4f6a-8c1e-3a5c7e9b1d06',
  'a1c3e5f7-0b2d-4f6a-8c1e-3a5c7e9b1d07',
];
/** Line 4 of the file: Priya Okafor, signed in half an hour after the crew. */
const LATE_ROW = ROW_IDS[2] ?? '';
const DALE = 'number:098';
const NOW = '2026-12-20T15:00:00+00:00';
const COMMITTED_AT = '2026-12-20T15:04:00+00:00';

const CSV = [
  'member_name,membership_number,email,username,unit,agency,position,date,start_time,end_time,call_count,status',
  'Marisol Vance,214,,,E1,,Officer,2021-03-06,11:00,23:00,4,',
  'Theo Brandt,187,,,E1,,Driver,2021-03-06,11:00,23:00,4,',
  'Priya Okafor,232,,,E1,,Firefighter,2021-03-06,11:30,23:00,3,',
  'Gus Lindqvist,105,,,E1,,Officer,2021-03-07,11:00,23:00,2,',
  'Dale Ostrow,098,,,E1,,Firefighter,2021-03-07,11:00,23:00,2,',
  'Marisol Vance,214,,,L2,,Officer,2021-03-08,11:00,23:00,5,',
  'Theo Brandt,187,,,L2,,Driver,2021-03-08,11:00,23:00,5,',
  '',
].join('\n');

const member = (id: string, first: string, last: string, number: string) => ({
  id,
  first_name: first,
  last_name: last,
  membership_number: number,
  email: '',
  username: '',
});

const DEPARTMENT = {
  organization: TEST_DEPARTMENT,
  members: [
    member('5d1f3b7a-2c4e-4a6b-8d0f-1a3c5e7b9d21', 'Marisol', 'Vance', '214'),
    member('5d1f3b7a-2c4e-4a6b-8d0f-1a3c5e7b9d22', 'Theo', 'Brandt', '187'),
    member('5d1f3b7a-2c4e-4a6b-8d0f-1a3c5e7b9d23', 'Priya', 'Okafor', '232'),
    member('5d1f3b7a-2c4e-4a6b-8d0f-1a3c5e7b9d24', 'Gus', 'Lindqvist', '105'),
  ],
  units: [
    { id: '9e3a5c7b-1d2f-4b6a-8c0e-2f4a6c8e0b31', unit_number: 'E1', name: 'Engine 1' },
    { id: '9e3a5c7b-1d2f-4b6a-8c0e-2f4a6c8e0b32', unit_number: 'L2', name: 'Ladder 2' },
  ],
};

interface Analysis {
  can_commit: boolean;
  blocking_issue_count: number;
  counts: { new_shifts: number; attendances: number };
  issues: { code: string; message: string }[];
  members: { key: string; status: string }[];
  shifts: { attendances: { row_ids: string[]; confidence: number; needs_confirmation: boolean }[] }[];
}
interface Detail {
  import: Record<string, unknown> & { summary: unknown; status: string; committed_at: string | null };
  analysis: Analysis | null;
}

/** draft.py, with one JSON argument. */
function backend<T>(request: unknown): T {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', SHORT, 'draft.py');
  const run = spawnSync(python, ['-I', script, JSON.stringify(request)], { encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`draft.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as T;
}

const CREATE_DALE = { [DALE]: { action: 'create' } };

const state = {
  step: -1,
  committed: false,
  uploads: [] as string[],
  mappings: [] as unknown[],
  rows: [] as unknown[],
  commits: [] as (string | null)[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page, template: string[], drafts: Detail[]) {
  const current = (): Detail => {
    const draft = drafts[Math.max(state.step, 0)]!;
    if (!state.committed) return draft;
    const a = draft.analysis!;
    // What the commit writes for this analysis: one shift per proposed shift,
    // one attendance per entry, one archived record per member to create.
    const summary = {
      shifts_created: a.counts.new_shifts,
      shifts_updated: 0,
      attendance_created: a.counts.attendances,
      external_hours_created: 0,
      members_created: a.members.filter((m) => m.status === 'create').length,
      agencies_created: 0,
      external_units_created: 0,
      duplicates_skipped: 0,
      rows_skipped: 0,
      rows_excluded: 0,
      calls_recorded: 0,
      source_rows_recorded: 0,
    };
    return {
      ...draft,
      import: { ...draft.import, status: 'committed', committed_by: TEST_USER.id, committed_at: COMMITTED_AT, summary },
      analysis: null,
    };
  };
  const list = () => (state.step < 0 ? [] : [current().import]);

  await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, timezone: ZONE }));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['scheduling'], module_settings: {} })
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
  // The hub's own reads: the department's defaults, and no pre-shift time waiting.
  await page.route('**/api/v1/scheduling/shift-settings', (route) => json(route, { settings: {}, stored: false }));
  await page.route('**/api/v1/scheduling/pre-shift-work/pending', (route) => json(route, []));
  await page.route('**/api/v1/admin-hub/scheduling/summary**', (route) =>
    json(route, {
      moduleKey: 'scheduling',
      generatedAt: NOW,
      timezone: ZONE,
      metrics: [
        { key: 'shifts_needing_closeout', label: 'To close out', value: '0', context: 'nothing waiting', fixed: false },
        { key: 'needs_attention', label: 'Needs attention', value: '0', context: 'nothing waiting', fixed: true },
      ],
      attention: [],
    })
  );
  await page.route('**/api/v1/scheduling/history-import**', async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1/scheduling/history-import', '');
    const method = req.method();
    if (method !== 'GET') state.writes.push(`${method} ${path || '/'}`);

    if (path === '' && method === 'GET') return json(route, { imports: list() });
    if (path === '/template' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'text/csv',
        headers: { 'Content-Disposition': 'attachment; filename="shift_history_template.csv"' },
        body: `${template.join(',')}\r\n`,
      });
    }
    if (path === '' && method === 'POST') {
      state.uploads.push(req.postData() ?? '');
      state.step = 0;
      return json(route, current().import, 201);
    }
    if (path === `/${IMPORT_ID}` && method === 'GET') return json(route, current());
    if (path === `/${IMPORT_ID}/mappings` && method === 'PUT') {
      state.mappings.push(req.postDataJSON());
      state.step = 1;
      return json(route, current());
    }
    if (path === `/${IMPORT_ID}/rows/${LATE_ROW}` && method === 'PATCH') {
      state.rows.push(req.postDataJSON());
      state.step = 2;
      return json(route, current());
    }
    if (path === `/${IMPORT_ID}/commit` && method === 'POST') {
      state.commits.push(req.postData());
      state.committed = true;
      return json(route, current().import);
    }
    return json(route, { detail: `unexpected ${method} ${path}` }, 405);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8gl-shift-history-import', async ({ page }) => {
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
    if (req.method() !== 'GET' || !res.url().includes('/api/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  // The backend's reading of the file: as uploaded, after Dale Ostrow is to
  // be created, and after line 4 is confirmed as the same shift.
  const { template, drafts } = backend<{ template: string[]; drafts: Detail[] }>({
    csv: CSV,
    filename: FILENAME,
    timezone: 'UTC',
    row_ids: ROW_IDS,
    import_id: IMPORT_ID,
    created_by: TEST_USER.id,
    now: NOW,
    ...DEPARTMENT,
    steps: [
      {},
      { member_mappings: CREATE_DALE },
      { member_mappings: CREATE_DALE, match_decisions: { [LATE_ROW]: 'accept' } },
    ],
  });
  const [uploaded, created, decided] = drafts.map((d) => d.analysis!);
  expect(uploaded!.issues.map((i) => i.code)).toEqual(['member_unmatched', 'probable_match']);
  expect(uploaded!.issues[1]?.message).toContain('Line 4 is an 85% match');
  expect(created!.blocking_issue_count).toBe(1);
  expect(decided!.can_commit).toBe(true);
  expect(decided!.blocking_issue_count).toBe(0);
  expect(decided!.counts).toEqual(expect.objectContaining({ new_shifts: 3, attendances: 7 }));

  await prepare(page);
  await signIn(page);
  await mock(page, template, drafts);
  await page.goto('/scheduling/admin');
  await settle(page);

  const area = page.getByRole('tab', { name: 'Close-Out & History' });
  const entry = page.getByRole('navigation', { name: 'Close-Out & History pages' }).getByRole('link', {
    name: /Shift History Import/,
  });

  await recordShots(page, SHORT, async (shot) => {
    await shot('open', async () => {
      await page.waitForTimeout(1400);
      await tap(page, area);
      await expect(area).toHaveAttribute('aria-selected', 'true');
      await page.waitForTimeout(700);
      await tap(page, entry);
      await page.waitForURL('**/scheduling/admin/history-import');
      await expect(page.getByRole('heading', { name: 'Upload a file' })).toBeVisible();
      await expect(page.getByText('No imports yet')).toBeVisible();
    });

    const templateButton = page.getByRole('button', { name: 'Download template' });
    await shot('template', async () => {
      await centre(page, templateButton);
      const download = page.waitForEvent('download');
      await tap(page, templateButton);
      const file = await download;
      expect(file.suggestedFilename()).toBe('shift_history_template.csv');
      await expect(page.getByText('A CSV with one row per member per shift', { exact: false })).toBeVisible();
    });

    const zone = page.getByLabel('Times in the file are in');
    await shot('upload', async () => {
      await page.getByTestId('file-dropzone-input').setInputFiles({
        name: FILENAME,
        mimeType: 'text/csv',
        buffer: Buffer.from(CSV),
      });
      await expect(page.getByText(FILENAME)).toBeVisible();
      await page.waitForTimeout(300);
      await choose(page, zone, 'UTC');
      await page.waitForTimeout(300);
      await tap(page, page.getByRole('button', { name: 'Upload and review' }));
      await expect.poll(() => state.uploads.length).toBe(1);
      await page.waitForURL(`**/scheduling/admin/history-import/${IMPORT_ID}`);
      await expect(page.getByText(`Read 7 rows from ${FILENAME}`)).toBeVisible();
      await expect(page.getByText('7 rows · times read in UTC · 2 issues to resolve')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Commit import' })).toBeDisabled();
    });

    const issue = page.getByRole('listitem').filter({ hasText: "No member matches 'Dale Ostrow'" });
    const dale = page.getByLabel('Who is Dale Ostrow?');
    await shot('members', async () => {
      await centre(page, issue);
      await tap(page, issue.getByRole('button', { name: 'Resolve' }));
      await expect(page.getByRole('tab', { name: /Members/ })).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByText('1 of 5 people need a decision.')).toBeVisible();
      await centre(page, dale);
      await page.waitForTimeout(300);
      await choose(page, dale, '__create__');
      await expect.poll(() => state.mappings.length).toBe(1);
      expect(state.mappings[0]).toEqual({ members: CREATE_DALE });
      await expect(page.getByText('All 5 people in the file are settled.')).toBeVisible();
      // Settled, the row leaves the list; Show settled brings it back to read.
      await tap(page, page.getByRole('checkbox', { name: 'Show settled' }));
      const row = page.getByRole('listitem').filter({ has: dale });
      await expect(row).toContainText('Will be created');
      await expect(dale).toHaveValue('__create__');
      await centre(page, row);
    });

    const shiftsTab = page.getByRole('tab', { name: /^Shifts/ });
    const late = page.getByRole('listitem').filter({ hasText: 'Priya Okafor' }).filter({ hasText: '85% match' }).last();
    await shot('shifts', async () => {
      await centre(page, shiftsTab);
      await tap(page, shiftsTab);
      await expect(
        page.getByText("3 shifts on this department's units, 1 waiting on a decision", { exact: false })
      ).toBeVisible();
      await centre(page, late);
      await page.waitForTimeout(900);
      await tap(page, late.getByRole('button', { name: 'Same shift' }));
      await expect.poll(() => state.rows.length).toBe(1);
      expect(state.rows[0]).toEqual({ match_decision: 'accept' });
      await page.waitForTimeout(200);
    });

    const commit = page.getByRole('button', { name: 'Commit import' });
    const dialog = page.getByRole('dialog');
    await shot('commit', async () => {
      await centre(page, page.getByRole('region', { name: 'Import summary' }));
      await expect(page.getByText('7 rows · times read in UTC · ready to commit')).toBeVisible();
      await expect(commit).toBeEnabled();
      await tap(page, commit);
      await expect(dialog.getByText('This cannot be undone as a batch.')).toBeVisible();
      await expect(dialog).toContainText(
        'This writes 3 new shifts, adds members to 0 existing ones, and records 7 attendance and outside-agency entries, creating 1 archived former-member record.'
      );
      await page.waitForTimeout(1200);
      await tap(page, dialog.getByRole('button', { name: 'Commit import' }));
      await expect.poll(() => state.commits.length).toBe(1);
      await expect(page.getByText('Imported 7 attendance records on 3 shifts')).toBeVisible();
      const stats = page.getByRole('region', { name: /^Committed/ });
      await expect(stats.getByRole('group', { name: 'Former members created' })).toContainText('1');
      await expect(stats.getByRole('group', { name: 'Shifts created' })).toContainText('3');
      await centre(page, stats);
      await page.waitForTimeout(1200);
    });
  });

  // Exactly the writes the short shows, each one its endpoint accepts.
  expect(state.writes).toEqual([
    'POST /',
    `PUT /${IMPORT_ID}/mappings`,
    `PATCH /${IMPORT_ID}/rows/${LATE_ROW}`,
    `POST /${IMPORT_ID}/commit`,
  ]);
  const upload = state.uploads[0] ?? '';
  expect(upload).toMatch(new RegExp(`name="file"; filename="${FILENAME.replace(/\./g, '\\.')}"`));
  expect(upload).toContain(CSV.trim());
  expect(upload).toMatch(/name="timezone"\r\n\r\nUTC\r\n/);
  // historyImportService.commit posts `null`, which axios sends as JSON; the
  // commit route declares no body and reads none.
  expect(state.commits).toEqual(['null']);
  const parsed = backend<Record<string, unknown>>({
    bodies: { timezone: 'UTC', mappings: state.mappings[0], row: state.rows[0] },
  });
  expect(parsed).toEqual({
    timezone: 'UTC',
    mappings: { members: CREATE_DALE },
    row: { match_decision: 'accept' },
  });
  expect([...state.unmocked]).toEqual([]);
});
