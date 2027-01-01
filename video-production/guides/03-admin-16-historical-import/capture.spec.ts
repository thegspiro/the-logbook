import { expect, test } from '@playwright/test';
import type { Request, Route } from '@playwright/test';

import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { businessMeetingDates } from '../../lib/pastMeetings';
import { json } from '../10-pipelines-01-progress/pipeline';
import {
  OWNER,
  SCREEN,
  decoyOrigin,
  drawLogo,
  mockIntegrations,
  state,
} from '../03-admin-06-integrations/integrations';

/**
 * IT Manager Guide, Chapter 7 — "Historical Data Import", on a landscape
 * tablet.
 *
 * Oakville Fire Department after 03-admin-06-integrations turned the
 * Integrations module on. Dana Whitfield, the System Owner, holds IT Manager
 * (`*`); integrations.historical_import is granted to no other default role.
 *
 * Followed as the app runs it, not as the script first wrote it:
 * - The upload reads the file and sorts every row before anything is
 *   written. The detected columns are corrected on the page ("Admin Hrs" was
 *   not recognised) and "Save and re-sort" sorts the rows again.
 * - Shift and on-call rows go to shift review in batches of whole months,
 *   packed to about 5,000 rows (SHIFT_BATCH_TARGET_ROWS), not one batch a
 *   month: this file's 7,360 rows make two.
 * - Training subjects map to library courses; "Accept all suggestions" takes
 *   every suggested course, the rest import as written. Rows a provider sync
 *   already recorded are left out.
 * - Drills: a date counts when three members logged it
 *   (DEFAULT_DRILL_MIN_MEMBERS), linked to the requirements ticked.
 * - Undo goes in order: the training's undo names the drills step that builds
 *   on it (historical_import_undo._DEPENDENTS), and keeps records an officer
 *   changed since the import, labelled as _label writes them.
 *
 * Every write is asserted by body; any write or read this capture does not
 * expect fails the run at the end. The file, its people and its numbers are
 * invented.
 */

const IMPORT_ID = 'hist-oakville-1';
const FILE_NAME = 'hours-export-2019-2026.csv';
const SOURCE_SYSTEM = 'Hours database';
const BASE = '/api/v1/integrations/historical-imports';

const HEADERS = [
  'Member ID',
  'Name',
  'Date',
  'Time In',
  'Time Out',
  'Row ID',
  'Unit',
  'Station Hrs',
  'Recall Hrs',
  'Training Hrs',
  'Admin Hrs',
  'Subject',
  'Instructor',
  'Taught',
  'CompanyDrill',
  'Fire Calls',
  'EMS Calls',
];

/** A few invented rows: the page shows the server's counts, not the file. */
const CSV = [
  HEADERS.join(','),
  '1042,Avery Brooks,2019-01-05,1800,2400,r-1,Engine 1,6,0,0,0,,,,,1,0',
  '1107,Riley Park,2019-01-07,1900,2100,r-2,,0,0,2,0,CPR/AED,State Fire Academy,N,N,0,0',
  '1188,Jordan Reyes,2019-01-09,1900,2130,r-3,,0,0,2.5,0,Monthly Company Drill,Capt. Morgan,N,Y,0,0',
].join('\n');

const FIELDS = [
  'membership_number',
  'member_name',
  'first_name',
  'last_name',
  'email',
  'date',
  'start_time',
  'end_time',
  'source_id',
  'unit',
  'agency',
  'position',
];

const UPLOADED_AT = new Date(Date.now() - 2 * 60_000).toISOString();

const SUMMARY = {
  id: IMPORT_ID,
  status: 'routed',
  source_filename: FILE_NAME,
  source_system: SOURCE_SYSTEM,
  timezone: ZONE,
  row_count: 18406,
  created_by: OWNER.id,
  created_at: UPLOADED_AT,
  routed_at: UPLOADED_AT,
};

const SHIFT_TOTALS = {
  shift: { records: 6212, hours: 49696, first_date: '2019-01-02', last_date: '2026-11-28' },
  on_call: { records: 1148, hours: 9184, first_date: '2019-01-04', last_date: '2026-11-30' },
};
const TRAINING_TOTALS = { records: 5930, hours: 12402.5, first_date: '2019-01-07', last_date: '2026-12-01' };
const ADMIN_TOTALS = { records: 4900, hours: 7351.25, first_date: '2019-01-03', last_date: '2026-12-02' };

const NOTES = {
  past_midnight: { count: 37, examples: [{ line_number: 2214, message: 'End time 2430 read as 0030.' }] },
  hours_differ: {
    count: 118,
    examples: [{ line_number: 911, message: 'Recorded hours (4) used instead of the clock times (4.5 h).' }],
  },
};

const ERRORS = [
  { line_number: 6120, messages: ["Date '13/45/2021' is not a date."] },
  { line_number: 14388, messages: ["Training Hrs 'two' is not a number of hours."] },
];

interface Batch {
  id: string;
  status: string;
  source_filename: string;
  row_count: number;
  created_at: string;
}

const BATCHES: Batch[] = [
  {
    id: 'batch-1',
    status: 'draft',
    source_filename: `${FILE_NAME} (shifts 2019-01 to 2023-04)`,
    row_count: 4986,
    created_at: new Date().toISOString(),
  },
  {
    id: 'batch-2',
    status: 'draft',
    source_filename: `${FILE_NAME} (shifts 2023-05 to 2026-11)`,
    row_count: 2374,
    created_at: new Date().toISOString(),
  },
];

const COURSES = [
  { id: 'c-cpr', name: 'CPR & AED Recertification', training_type: 'certification' },
  { id: 'c-evoc', name: 'Emergency Vehicle Operations', training_type: 'certification' },
  { id: 'c-hazmat', name: 'Hazmat Awareness', training_type: 'certification' },
  { id: 'c-ics', name: 'ICS-100 Introduction', training_type: 'certification' },
  { id: 'c-ladder', name: 'Ladder Operations', training_type: 'skills_practice' },
  { id: 'c-pump', name: 'Pump Operations', training_type: 'skills_practice' },
  { id: 'c-scba', name: 'SCBA Proficiency', training_type: 'skills_practice' },
  { id: 'c-extrication', name: 'Vehicle Extrication', training_type: 'skills_practice' },
];

/** [key, subject as written, records, hours, suggested course] */
const SUBJECTS: [string, string, number, number, string | null][] = [
  ['monthly company drill', 'Monthly Company Drill', 2281, 4562, null],
  ['driver training', 'Driver Training', 810, 1620, null],
  ['cpr/aed', 'CPR/AED', 655, 1310, 'c-cpr'],
  ['scba confidence', 'SCBA Confidence', 610, 1220, 'c-scba'],
  ['hazmat awareness refresher', 'Hazmat Awareness Refresher', 412, 824, 'c-hazmat'],
  ['pump ops', 'Pump Ops', 388, 776, 'c-pump'],
  ['vehicle extrication', 'Vehicle Extrication', 300, 900, 'c-extrication'],
  ['ladder evolutions', 'Ladder Evolutions', 290, 580, null],
  ['officer development', 'Officer Development', 120, 360, null],
];
const PROVIDER_ROWS = 64;
const count = (n: number) => new Intl.NumberFormat('en-US').format(n);
const TRAINING_RECORDS = SUBJECTS.reduce((n, s) => n + s[2], 0);
const KEPT = [
  { kind: 'training_record', record_id: 'tr-kept-1', label: 'CPR & AED Recertification (2024-03-12)' },
  { kind: 'training_record', record_id: 'tr-kept-2', label: 'Hazmat Awareness (2025-06-03)' },
  { kind: 'training_record', record_id: 'tr-kept-3', label: 'Ladder Operations (2025-09-18)' },
];
const KEPT_TOTAL = 7;

const REQUIREMENTS = [
  { id: 'req-drill', name: 'Company Drill Attendance', required_attendance_pct: 60 },
  { id: 'req-officer', name: 'Officer Training Nights', required_attendance_pct: 75 },
];
const DRILLS = { rows: 2281, dates: 104, qualifying: 88, qualifyingRows: 2236 };
const DRILL_DATES = [
  ['2026-11-17', 21],
  ['2026-10-20', 18],
  ['2026-09-15', 23],
  ['2026-08-18', 16],
  ['2026-07-21', 19],
  ['2026-06-16', 22],
  ['2026-05-19', 20],
  ['2026-04-21', 17],
] as const;

const sim = {
  /** The upload's multipart body, as text. */
  upload: '',
  uploaded: false,
  adminMapped: false,
  settingsPatches: [] as Record<string, unknown>[],
  batchesSent: 0,
  courses: {} as Record<string, string>,
  acceptances: 0,
  trainingPatches: [] as Record<string, unknown>[],
  trainingCommitted: false,
  drillsCommitted: false,
  meetingsCommitted: false,
  undone: [] as string[],
};

/** The requirements ticked under Counts toward. */
let drillRequirements: string[] = [];

const routing = () => {
  const types: Record<string, unknown> = {
    ...SHIFT_TOTALS,
    training: TRAINING_TOTALS,
    ...(sim.adminMapped ? { admin: ADMIN_TOTALS } : {}),
  };
  const sorted = SHIFT_TOTALS.shift.records + SHIFT_TOTALS.on_call.records + TRAINING_TOTALS.records;
  const admin = sim.adminMapped ? ADMIN_TOTALS.records : 0;
  return {
    rows: SUMMARY.row_count,
    skipped: SUMMARY.row_count - sorted - admin - ERRORS.length,
    with_errors: ERRORS.length,
    errors: ERRORS,
    notes: NOTES,
    types,
  };
};

const detail = () => ({
  import: SUMMARY,
  headers: HEADERS,
  column_mapping: {
    membership_number: 'Member ID',
    member_name: 'Name',
    date: 'Date',
    start_time: 'Time In',
    end_time: 'Time Out',
    source_id: 'Row ID',
    unit: 'Unit',
  },
  hour_columns: {
    'Station Hrs': 'shift',
    'Recall Hrs': 'on_call',
    'Training Hrs': 'training',
    ...(sim.adminMapped ? { 'Admin Hrs': 'admin' } : {}),
  },
  call_columns: { 'Fire Calls': 'fire', 'EMS Calls': 'ems' },
  fields: FIELDS,
  record_types: ['shift', 'on_call', 'training', 'admin', 'ignore'],
  importable_types: ['shift', 'on_call', 'admin', 'training'],
  call_types: [
    { slug: 'ems', label: 'EMS' },
    { slug: 'fire', label: 'Fire' },
  ],
  routing: routing(),
  rows_imported: 0,
  batches: sim.batchesSent ? BATCHES : [],
  settings_locked: sim.batchesSent > 0,
});

const trainingSettings = () => ({
  subject_column: 'Subject',
  instructor_column: 'Instructor',
  taught_column: 'Taught',
  provider_patterns: ['State Fire Academy'],
  unmatched_provider_action: null,
  subject_courses: { ...sim.courses },
  drill_column: 'CompanyDrill',
  drill_requirement_ids: drillRequirements,
  drill_min_members: 3,
});

const trainingPreview = () => {
  const subjects = SUBJECTS.map(([key, subject, records, hours, suggested]) => ({
    key,
    subject,
    records,
    hours,
    course_id: sim.courses[key] ?? null,
    course_name: COURSES.find((c) => c.id === sim.courses[key])?.name ?? subject,
    suggested_course_id: suggested,
  }));
  const mapped = subjects.filter((s) => s.course_id);
  return {
    settings: trainingSettings(),
    headers: HEADERS,
    pending_records: sim.trainingCommitted ? 0 : TRAINING_RECORDS,
    already_imported: sim.trainingCommitted ? TRAINING_RECORDS : 0,
    provider_rows: PROVIDER_ROWS,
    provider_matched: PROVIDER_ROWS,
    provider_unmatched: 0,
    subject_count: subjects.length,
    subjects_mapped: mapped.length,
    records_mapped: mapped.reduce((n, s) => n + s.records, 0),
    subjects,
    subject_total: subjects.length,
    courses: COURSES,
    problems: [],
    problem_count: 0,
    members: [],
    member_options: [],
    can_commit: !sim.trainingCommitted,
    result: sim.trainingCommitted
      ? { records_created: TRAINING_RECORDS, provider_duplicates_skipped: PROVIDER_ROWS }
      : null,
  };
};

const drillPreview = (chosen: string[]) => ({
  settings: trainingSettings(),
  headers: HEADERS,
  drill_rows: DRILLS.rows,
  drill_dates: DRILLS.dates,
  qualifying_dates: DRILLS.qualifying,
  qualifying_rows: DRILLS.qualifyingRows,
  sessions_created: sim.drillsCommitted ? DRILLS.qualifying : 0,
  dates: DRILL_DATES.map(([date, members]) => ({ date, members, session_created: sim.drillsCommitted })),
  requirements: REQUIREMENTS,
  training_committed: sim.trainingCommitted,
  can_commit: sim.trainingCommitted && chosen.length > 0,
  result: sim.drillsCommitted
    ? {
        sessions_created: DRILLS.qualifying,
        sessions_relinked: 0,
        records_attached: DRILLS.qualifyingRows,
        committed_at: new Date().toISOString(),
      }
    : null,
});

/** Second Mondays; two of the dates had too few members to be a meeting. */
const MEETING_DATES = businessMeetingDates(UPLOADED_AT.slice(0, 10), 24);
const SHORT_MEETINGS = [5, 17].map((i) => ({ date: MEETING_DATES[i] ?? '', members: 2 }));
const HELD_MEETINGS = MEETING_DATES.filter((d) => !SHORT_MEETINGS.some((s) => s.date === d));
const MEETING_ROWS = 418;

const meetingPreview = () => ({
  settings: {
    mode: 'schedule',
    column: '',
    week: 2,
    weekday: 0,
    start: '19:00',
    end: '21:00',
    min_members: 5,
    lookback_months: 24,
  },
  headers: HEADERS,
  meeting_rows: MEETING_ROWS,
  meeting_dates: MEETING_DATES.length,
  qualifying_dates: HELD_MEETINGS.length,
  first_date: MEETING_DATES.at(-1) ?? null,
  last_date: MEETING_DATES[0] ?? null,
  skipped_rows: 0,
  meetings_created: sim.meetingsCommitted ? HELD_MEETINGS.length : 0,
  already_held_dates: [],
  short_dates: SHORT_MEETINGS,
  dates: HELD_MEETINGS.map((date, i) => ({
    date,
    members: 16 + ((i * 5) % 7),
    meeting_created: sim.meetingsCommitted,
  })),
  members: [],
  can_commit: !sim.meetingsCommitted,
  result: sim.meetingsCommitted
    ? { meetings_created: HELD_MEETINGS.length, present: MEETING_ROWS - 4, absent: 190 }
    : null,
});

const notCommitted = { committed: false, blocked_by: [], removable: 0, kept_total: 0, kept: [], already_gone: 0 };
const undoPreview = () => ({
  steps: {
    admin: notCommitted,
    shifts: notCommitted,
    staffing: notCommitted,
    meetings: sim.meetingsCommitted
      ? {
          committed: true,
          blocked_by: [],
          removable: HELD_MEETINGS.length,
          kept_total: 0,
          kept: [],
          already_gone: 0,
        }
      : notCommitted,
    training: sim.trainingCommitted
      ? {
          committed: true,
          blocked_by: sim.drillsCommitted ? ['company drills'] : [],
          blocked_reason: sim.drillsCommitted ? 'Undo the company drills step first: it builds on the training.' : null,
          removable: TRAINING_RECORDS - KEPT_TOTAL,
          kept_total: KEPT_TOTAL,
          kept: KEPT,
          already_gone: 0,
        }
      : notCommitted,
    drills: sim.drillsCommitted
      ? { committed: true, blocked_by: [], removable: DRILLS.qualifying, kept_total: 0, kept: [], already_gone: 0 }
      : notCommitted,
  },
  members_created: 0,
});

const unexpected = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

async function historicalRoute(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.slice(BASE.length);
  const method = request.method();
  const body = () => (request.postDataJSON() ?? {}) as Record<string, unknown>;

  if (path === '' && method === 'GET') return json(route, { imports: sim.uploaded ? [SUMMARY] : [] });
  if (path === '' && method === 'POST') {
    sim.upload = request.postDataBuffer()?.toString('utf8') ?? '';
    sim.uploaded = true;
    return json(route, SUMMARY, 201);
  }
  if (path !== `/${IMPORT_ID}` && !path.startsWith(`/${IMPORT_ID}/`)) return unexpected(route, request, path);
  const sub = path.slice(IMPORT_ID.length + 1);

  if (sub === '' && method === 'GET') return json(route, detail());
  if (sub === '' && method === 'PATCH') {
    const patch = body();
    sim.settingsPatches.push(patch);
    if ((patch.hour_columns as Record<string, unknown> | undefined)?.['Admin Hrs'] === 'admin') sim.adminMapped = true;
    return json(route, detail());
  }
  if (sub === '/shift-batches' && method === 'POST') {
    sim.batchesSent += 1;
    return json(route, { batches: BATCHES });
  }
  if (sub === '/training' && method === 'GET') return json(route, trainingPreview());
  if (sub === '/training-settings' && method === 'PATCH') {
    const patch = body();
    sim.trainingPatches.push(patch);
    const courses = (patch.subject_courses ?? {}) as Record<string, string | null>;
    for (const [key, course] of Object.entries(courses)) {
      if (course) sim.courses[key] = course;
      else delete sim.courses[key];
    }
    if (Array.isArray(patch.drill_requirement_ids)) drillRequirements = patch.drill_requirement_ids as string[];
    return json(route, trainingPreview());
  }
  if (sub === '/training/accept-suggestions' && method === 'POST') {
    sim.acceptances += 1;
    let mapped = 0;
    for (const [key, , , , suggested] of SUBJECTS) {
      if (suggested && !sim.courses[key]) {
        sim.courses[key] = suggested;
        mapped += 1;
      }
    }
    return json(route, { mapped });
  }
  if (sub === '/training/commit' && method === 'POST') {
    sim.trainingCommitted = true;
    return json(route, trainingPreview());
  }
  if (sub === '/drills' && method === 'GET') return json(route, drillPreview(drillRequirements));
  if (sub === '/drills/commit' && method === 'POST') {
    sim.drillsCommitted = true;
    return json(route, drillPreview(drillRequirements));
  }
  if (sub === '/meetings' && method === 'GET') return json(route, meetingPreview());
  if (sub === '/meetings/commit' && method === 'POST') {
    sim.meetingsCommitted = true;
    return json(route, meetingPreview());
  }
  if (sub === '/undo' && method === 'GET') return json(route, undoPreview());
  if (sub.startsWith('/undo/') && method === 'POST') {
    const step = sub.slice('/undo/'.length);
    sim.undone.push(step);
    let removed = 0;
    let kept = 0;
    if (step === 'drills' && sim.drillsCommitted) {
      removed = DRILLS.qualifying;
      sim.drillsCommitted = false;
    } else if (step === 'training' && sim.trainingCommitted && !sim.drillsCommitted) {
      removed = TRAINING_RECORDS - KEPT_TOTAL;
      kept = KEPT_TOTAL;
      sim.trainingCommitted = false;
    } else {
      return unexpected(route, request, path);
    }
    return json(route, { step, removed, kept, members_removed: 0, members_kept: 0, preview: undoPreview() });
  }
  return unexpected(route, request, path);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-16-historical-import', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // As 03-admin-06-integrations left it: the module is on.
  state.moduleSettings.integrations = true;
  await prepare(page);
  await decoyOrigin(page);
  await mockIntegrations(page);
  await page.route(
    (url) => url.pathname === BASE || url.pathname.startsWith(`${BASE}/`),
    (route) => historicalRoute(route, route.request())
  );

  // Off camera: draw the logo on the app origin and plant the session.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));

  await page.goto('/integrations');
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Integrations', level: 1 }).waitFor({ timeout: 15_000 });
  await settle(page);

  const section = (heading: string) =>
    main.locator('section, form').filter({ has: page.getByRole('heading', { name: heading, level: 2 }) });
  const dialog = page.getByRole('dialog');
  const confirmIn = async (title: string, button: string) => {
    await expect(dialog.getByRole('heading', { name: title })).toBeVisible();
    await page.waitForTimeout(2600);
    await tap(page, dialog.getByRole('button', { name: button, exact: true }));
    await expect(dialog).toHaveCount(0);
  };

  await recordShots(page, '03-admin-16-historical-import', async (shot) => {
    // ── Upload ──

    await shot('card', async () => {
      const card = main.getByRole('heading', { name: 'Historical Data Import', level: 2 });
      await centre(page, card);
      await page.waitForTimeout(1500);
      await tap(page, main.getByRole('link', { name: 'Open', exact: true }));
      await page.waitForURL('**/integrations/historical-import');
      await main.getByRole('heading', { name: 'Historical Data Import', level: 1 }).waitFor();
      await expect(main.getByText('No imports yet')).toBeVisible();
    });

    await shot('upload', async () => {
      await main.getByTestId('file-dropzone-input').setInputFiles({
        name: FILE_NAME,
        mimeType: 'text/csv',
        buffer: Buffer.from(CSV),
      });
      await expect(main.getByText(FILE_NAME)).toBeVisible();
      await page.waitForTimeout(800);
      const system = main.getByLabel('Which system is this from?');
      await tap(page, system);
      await system.pressSequentially(SOURCE_SYSTEM, { delay: 90 });
      await page.waitForTimeout(900);
      await tap(page, main.getByRole('button', { name: 'Upload and review', exact: true }));
      await page.waitForURL(`**/integrations/historical-import/${IMPORT_ID}`);
      expect(sim.upload).toContain(`filename="${FILE_NAME}"`);
      expect(sim.upload).toContain(SOURCE_SYSTEM);
      await expect(page.getByText(`Read 18,406 rows from ${FILE_NAME}`)).toBeVisible();
      await main.getByRole('heading', { name: FILE_NAME, level: 1 }).waitFor();
      await settle(page);
    });

    // ── How to read the file ──

    await shot('columns', async () => {
      await centre(page, main.getByRole('heading', { name: 'Columns', level: 3 }));
      await page.waitForTimeout(2500);
      await expect(main.getByLabel('Membership / volunteer ID', { exact: true })).toHaveValue('Member ID');
      await expect(main.getByLabel('Unit / apparatus', { exact: true })).toHaveValue('Unit');
    });

    await shot('hours', async () => {
      const hours = main.getByRole('heading', { name: 'Hours and calls', level: 3 });
      await centre(page, hours);
      await expect(main.getByLabel('Station Hrs', { exact: true })).toHaveValue('hours:shift');
      await expect(main.getByLabel('Admin Hrs', { exact: true })).toHaveValue('');
      await page.waitForTimeout(1200);
      await choose(page, main.getByLabel('Admin Hrs', { exact: true }), 'hours:admin');
      await page.waitForTimeout(900);
      await tap(page, main.getByRole('button', { name: 'Save and re-sort', exact: true }));
      await expect.poll(() => sim.settingsPatches.length).toBe(1);
      const patch = sim.settingsPatches[0] ?? {};
      expect(patch.hour_columns).toMatchObject({
        'Station Hrs': 'shift',
        'Recall Hrs': 'on_call',
        'Training Hrs': 'training',
        'Admin Hrs': 'admin',
        Subject: null,
      });
      expect(patch.call_columns).toMatchObject({ 'Fire Calls': 'fire', 'EMS Calls': 'ems' });
      expect(patch).not.toHaveProperty('source_system');
      await expect(page.getByText('Saved. Rows re-sorted.')).toBeVisible();
    });

    // ── How the rows sorted ──

    await shot('sorted', async () => {
      const sorted = section('2. How the rows sorted');
      await centre(page, sorted.getByRole('heading', { name: '2. How the rows sorted' }));
      await expect(
        sorted.getByText('18,406 rows read. 214 had no hours and are skipped; 2 could not be read.')
      ).toBeVisible();
      await expect(sorted.getByRole('cell', { name: 'Administrative hours' })).toBeVisible();
      await page.waitForTimeout(2500);
      const note = sorted.getByText('Time written past 2400, read as the next day: 37');
      await centre(page, note);
      await tap(page, note);
      await expect(sorted.getByText('Line 2214: End time 2430 read as 0030.')).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, sorted.getByRole('heading', { name: 'Rows that could not be read', level: 3 }));
      await expect(sorted.getByText("Line 6120: Date '13/45/2021' is not a date.")).toBeVisible();
    });

    await shot('send', async () => {
      const shifts = section('3. Shifts and on-call time');
      await centre(page, shifts.getByRole('heading', { name: '3. Shifts and on-call time' }));
      await page.waitForTimeout(800);
      await tap(page, shifts.getByRole('button', { name: 'Send to shift review', exact: true }));
      await expect(dialog).toContainText('Up to 7,360 shift and on-call rows go to shift review');
      await confirmIn('Send shifts to review?', 'Send to review');
      await expect.poll(() => sim.batchesSent).toBe(1);
      await expect(page.getByText('2 batches ready for review')).toBeVisible();
      await expect(shifts.getByText(`${FILE_NAME} (shifts 2019-01 to 2023-04)`)).toBeVisible();
      await expect(shifts.getByText('In review', { exact: true })).toHaveCount(2);
      await centre(page, shifts.getByText(`${FILE_NAME} (shifts 2023-05 to 2026-11)`));
    });

    // ── Training ──

    await shot('training', async () => {
      const training = section('5. Training');
      await centre(page, training.getByRole('heading', { name: '5. Training' }));
      await page.waitForTimeout(600);
      await tap(page, training.getByRole('button', { name: 'Set up training', exact: true }));
      await expect(training.getByText('9 subjects; 0 mapped, covering 0 records.')).toBeVisible();
      await expect(training.getByText(`${PROVIDER_ROWS} rows name a training provider`)).toBeVisible();
      await centre(page, training.getByRole('heading', { name: 'Subjects', level: 3 }));
      await page.waitForTimeout(1500);
    });

    await shot('suggest', async () => {
      const training = section('5. Training');
      await tap(page, training.getByRole('button', { name: 'Accept all suggestions', exact: true }));
      await expect.poll(() => sim.acceptances).toBe(1);
      await expect(page.getByText('5 subjects mapped to suggested courses')).toBeVisible();
      await expect(training.getByText('9 subjects; 5 mapped, covering 2,365 records.')).toBeVisible();
      await page.waitForTimeout(1200);
      const ladder = training.getByLabel('Course for Ladder Evolutions');
      await centre(page, ladder);
      await choose(page, ladder, 'c-ladder');
      await expect.poll(() => sim.trainingPatches).toEqual([{ subject_courses: { 'ladder evolutions': 'c-ladder' } }]);
      await expect(training.getByText('9 subjects; 6 mapped, covering 2,655 records.')).toBeVisible();
      await expect(training.getByLabel('Course for Monthly Company Drill')).toHaveValue('');
    });

    await shot('training-commit', async () => {
      const training = section('5. Training');
      const commit = training.getByRole('button', { name: 'Import training records', exact: true });
      await centre(page, commit);
      await tap(page, commit);
      await expect(dialog).toContainText(`This writes ${count(TRAINING_RECORDS)} completed training records.`);
      await confirmIn('Import the training records?', 'Import records');
      await expect.poll(() => sim.trainingCommitted).toBe(true);
      await expect(training.getByText(`Imported ${count(TRAINING_RECORDS)} training records.`)).toBeVisible();
      await expect(training.getByRole('button', { name: 'Undo this step', exact: true })).toBeEnabled();
      await centre(page, training.getByRole('heading', { name: '5. Training' }));
    });

    // ── Company drills ──

    await shot('drills', async () => {
      const drills = section('6. Company drills');
      await centre(page, drills.getByRole('heading', { name: '6. Company drills' }));
      await tap(page, drills.getByRole('button', { name: 'Set up drills', exact: true }));
      await expect(drills.getByLabel('Drill column')).toHaveValue('CompanyDrill');
      await expect(drills.getByLabel('Members needed')).toHaveValue('3');
      await expect(drills.getByText('2,281 drill rows on 104 dates;')).toBeVisible();
      await centre(page, drills.getByText('Counts toward'));
      await page.waitForTimeout(1200);
      await tap(page, drills.getByRole('checkbox', { name: /Company Drill Attendance/ }));
      await expect.poll(() => sim.trainingPatches.at(-1)).toEqual({ drill_requirement_ids: ['req-drill'] });
      await expect(drills.getByRole('checkbox', { name: /Company Drill Attendance/ })).toBeChecked();
      const held = drills.getByText('Held drills, newest first');
      await tap(page, held);
      await expect(drills.getByText('21 members')).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('drills-commit', async () => {
      const drills = section('6. Company drills');
      const create = drills.getByRole('button', { name: 'Create drills', exact: true });
      await centre(page, create);
      await tap(page, create);
      await expect(dialog).toContainText(
        'This makes 88 past, finalized drill sessions linked to the requirement you chose'
      );
      await confirmIn('Create the held drills?', 'Create drills');
      await expect.poll(() => sim.drillsCommitted).toBe(true);
      await expect(drills.getByText('88 drills created, 2,236 attendance records attached.')).toBeVisible();
      await centre(page, drills.getByText('88 drills created, 2,236 attendance records attached.'));
    });

    // ── Business meetings ──

    await shot('meetings', async () => {
      const meetings = section('8. Business meetings');
      await centre(page, meetings.getByRole('heading', { name: '8. Business meetings' }));
      await page.waitForTimeout(1200);
      await tap(page, meetings.getByRole('button', { name: 'Set up meetings', exact: true }));
      await expect(meetings.getByLabel('Week of the month')).toHaveValue('2');
      await expect(meetings.getByText('2 dates with too few members, left out')).toBeVisible();
      await page.waitForTimeout(2600);
      const create = meetings.getByRole('button', { name: 'Create meetings', exact: true });
      await centre(page, create);
      await tap(page, create);
      await expect(dialog).toContainText(
        'None counts toward voting eligibility until your secretary confirms who was there, under Elections.'
      );
      await confirmIn('Create the business meetings?', 'Create meetings');
      await expect.poll(() => sim.meetingsCommitted).toBe(true);
    });

    await shot('meetings-next', async () => {
      const meetings = section('8. Business meetings');
      const next = meetings.getByText('Next: confirm who was there, before the next election.');
      await expect(next).toBeVisible();
      await centre(page, next);
      await expect(meetings.getByRole('link', { name: 'Confirm past meetings' })).toBeVisible();
    });

    // ── Undo ──

    await shot('undo-order', async () => {
      const training = section('5. Training');
      const reason = training.getByText('Undo the company drills step first: it builds on the training.');
      await expect(reason).toBeVisible();
      await centre(page, reason);
      await expect(training.getByRole('button', { name: 'Undo this step', exact: true })).toBeDisabled();
      await page.waitForTimeout(2500);
      const drills = section('6. Company drills');
      const undo = drills.getByRole('button', { name: 'Undo this step', exact: true });
      await centre(page, undo);
      await tap(page, undo);
      await expect(dialog).toContainText('88 records are removed.');
      await confirmIn('Undo the drill sessions?', 'Undo this step');
      await expect.poll(() => sim.undone).toEqual(['drills']);
      await expect(page.getByText('88 records removed')).toBeVisible();
    });

    await shot('undo-training', async () => {
      const training = section('5. Training');
      const undo = training.getByRole('button', { name: 'Undo this step', exact: true });
      await expect(undo).toBeEnabled();
      await centre(page, undo);
      await page.waitForTimeout(800);
      await tap(page, undo);
      const removed = count(TRAINING_RECORDS - KEPT_TOTAL);
      await expect(dialog).toContainText(`${removed} records are removed.`);
      await expect(dialog).toContainText('7 records were changed since the import and are kept.');
      await page.waitForTimeout(1500);
      await confirmIn('Undo the training records?', 'Undo this step');
      await expect.poll(() => sim.undone).toEqual(['drills', 'training']);
      await expect(page.getByText(`${removed} records removed`)).toBeVisible();
      const kept = training.getByText('7 records were kept because they were changed after the import.', {
        exact: false,
      });
      await expect(kept).toBeVisible();
      await centre(page, kept);
      await expect(training.getByText('CPR & AED Recertification (2024-03-12)')).toBeVisible();
    });

    await shot('outro', async () => {
      await page.waitForTimeout(1500);
      await centre(page, main.getByRole('heading', { name: FILE_NAME, level: 1 }));
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
