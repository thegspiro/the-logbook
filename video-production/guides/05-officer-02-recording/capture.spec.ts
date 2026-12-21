import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, dayKey, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';
import { inDays, json } from '../10-pipelines-01-progress/pipeline';

/**
 * Training Officer Part 1, Chapter 4 — "Recording Training", on a landscape
 * tablet. Covers the script's Recording for Individual Members and Bulk
 * Recording After a Class; finalizing a training event's attendance is named
 * in one line, since 16-training-01-events films it.
 *
 * The app has no "add a completion" form on a member's history, so the
 * individual half is what the officer does there: John Smith's CPR card came
 * in through an approved submission without its expiration date. The officer
 * selects Edit, enters the expiration date, the card number and a note, and
 * saves (the PATCH body and its reason are asserted). Files opens the
 * record's attachments: the officer uploads the card as a PDF (the multipart
 * part is asserted) and removes a file filed against the wrong record through
 * its "Remove file" / "Keep it" confirmation (the DELETE is asserted); the
 * photo copied from the approved submission shows no bin.
 *
 * The bulk half is Record Crew Training, reached from Submit Training. The
 * officer names the drill, sets type, category, start, length, instructor and
 * place, chooses tonight's B shift (which checks its crew), adds Avery Brooks,
 * who came in off duty, and unchecks Pat Delgado, who missed it. Send for
 * review is asserted to POST every field and the six members present; the
 * page then says nobody is credited until a training officer approves.
 * Every name, number and file is invented. Responses are snake_case, as the
 * training schemas are.
 */

const SCREEN = { width: 1180, height: 820 };
const DAY = 86_400_000;
const stamp = (n: number) => `${inDays(n)}T15:00:00Z`;
const YEAR = Number(dayKey(zoneDay(0)).slice(0, 4));
const DAYS_TO_YEAR_END = Math.round((Date.UTC(YEAR, 11, 31) - zoneDay(0).getTime()) / DAY);

const JOHN = { id: 'u-john', name: 'John Smith' };
const CPR = 'CPR/AED for Professional Rescuers';
const CPR_DONE = inDays(-20);
const EXPIRES = `${Number(CPR_DONE.slice(0, 4)) + 2}${CPR_DONE.slice(4)}`;
const CARD_NUMBER = 'CPR-58213';
const NOTE = 'Added the expiration date from your card.';

const UPLOAD = { name: 'cpr-card-front-and-back.pdf', mimeType: 'application/pdf', text: '%PDF-1.4 invented card' };
const WRONG_FILE = 'pump-ops-signoff.pdf';

const state = {
  patches: [] as { body: unknown; reason: string | null }[],
  uploads: [] as string[],
  deletes: [] as string[],
  crew: [] as unknown[],
};

const record = (id: string, course: string, type: string, daysAgo: number, hours: number) => ({
  id,
  organization_id: 'org-1',
  user_id: JOHN.id,
  course_name: course,
  training_type: type,
  status: 'completed',
  completion_date: inDays(-daysAgo),
  hours_completed: hours,
  credit_hours: null as number | null,
  expiration_date: null as string | null,
  certification_number: null as string | null,
  source: 'logbook',
  source_label: 'The Logbook',
  voided_at: null,
  void_reason: null,
  created_at: stamp(-daysAgo),
  updated_at: stamp(-daysAgo),
});

const CPR_RECORD = record('tr-cpr', CPR, 'certification', 20, 4);
const RECORDS = [
  CPR_RECORD,
  record('tr-pump', 'Pump Operations Drill', 'skills_practice', 34, 2.5),
  record('tr-hazmat', 'Hazmat Operations Refresher', 'refresher', 61, 8),
  record('tr-search', 'Primary and Secondary Search', 'skills_practice', 96, 2.5),
];

const attachment = (index: number, id: string, file: string, type: string, size: number, removable: boolean) => ({
  index,
  id,
  can_remove: removable,
  file_name: file,
  file_type: type,
  file_size: size,
  uploaded_at: stamp(-20),
});

// The photo came with the approved submission, so the server reports it as
// not removable; the sign-off was filed against this record by mistake.
let attachments = [
  attachment(0, 'att-photo', 'cpr-card-photo.jpg', 'image/jpeg', 184_320, false),
  attachment(1, 'att-wrong', WRONG_FILE, 'application/pdf', 96_256, true),
];

const requirement = (over: Record<string, unknown>) => ({
  description: null,
  frequency: 'annual',
  training_type: null,
  required_hours: null,
  original_required_hours: null,
  completed_hours: null,
  progress_percentage: 0,
  is_met: false,
  due_date: `${YEAR}-12-31`,
  days_until_due: DAYS_TO_YEAR_END,
  catch_up_deadline: null,
  next_window_opens: null,
  waived_months: 0,
  leave_months: 0,
  waiver_months: 0,
  active_months: 12,
  cert_expired: false,
  expiry_date: null,
  certification_status_hidden: false,
  blocks_activity: false,
  not_applicable: false,
  excused: false,
  window_months: null,
  monthly_hours: [],
  monthly_average: null,
  monthly_needed: null,
  monthly_counts: [],
  course_checklist: [],
  ...over,
});

const memberRequirements = () => ({
  user_id: JOHN.id,
  as_of: inDays(0),
  standing: null,
  leave_month_rule: '',
  requirements_summary: { total_requirements: 2, met_requirements: 1, avg_compliance: 89 },
  requirements_detail: [
    requirement({
      id: 'req-hours',
      name: 'Annual Training Hours',
      requirement_type: 'hours',
      required_hours: 36,
      original_required_hours: 36,
      completed_hours: 28,
      progress_percentage: 78,
    }),
    requirement({
      id: 'req-cpr',
      name: 'CPR/AED Certification',
      requirement_type: 'certification',
      progress_percentage: 100,
      is_met: true,
      expiry_date: CPR_RECORD.expiration_date,
    }),
  ],
  optional_requirements_detail: [],
  leaves_of_absence: [],
});

const JOHN_USER = {
  id: JOHN.id,
  organization_id: 'org-1',
  username: 'john.smith',
  email: 'john.smith@example.org',
  first_name: 'John',
  last_name: 'Smith',
  full_name: JOHN.name,
  membership_number: '118',
  rank: 'firefighter',
  status: 'active',
  roles: [],
  positions: [],
  created_at: stamp(-900),
};

// ── Record Crew Training ───────────────────────────────────────────

const CREW_MEMBERS = [
  { id: 'u-avery', name: 'Avery Brooks' },
  { id: 'u-pat', name: 'Pat Delgado' },
  { id: 'u-riley', name: 'Riley Park' },
  { id: 'u-taylor', name: 'Taylor Quinn' },
  { id: JOHN.id, name: JOHN.name },
  { id: 'u-kara', name: 'Kara Smithers' },
  { id: TEST_USER.id, name: 'Alex Tester' },
  { id: 'u-jordan', name: 'Jordan Vellacott' },
];

const B_SHIFT = {
  id: 'sh-b',
  start_time: `${inDays(0)}T13:00:00Z`,
  end_time: `${inDays(1)}T13:00:00Z`,
  platoon: 'B',
  shift_officer_name: 'Kara Smithers',
  member_ids: ['u-kara', JOHN.id, 'u-riley', 'u-taylor', 'u-pat'],
};

const SUBMISSION_CONFIG = {
  id: 'src-1',
  organization_id: 'org-1',
  require_approval: true,
  approval_deadline_days: 14,
  notify_officer_on_submit: true,
  notify_member_on_decision: true,
  field_config: {},
  allowed_training_types: null,
  max_hours_per_submission: null,
  member_instructions: null,
  created_at: stamp(-300),
  updated_at: stamp(-300),
};

const category = (id: string, name: string) => ({
  id,
  organization_id: 'org-1',
  name,
  sort_order: 0,
  active: true,
  created_at: stamp(-300),
  updated_at: stamp(-300),
});
const CATEGORIES = [category('cat-ems', 'Emergency Medical'), category('cat-fire', 'Fire Suppression')];

const TOPIC = 'CPR and AED Refresher';
const SUGGESTED_REQUIREMENTS = [
  { id: 'req-cpr', name: 'CPR/AED Certification', active: true },
  { id: 'req-hours', name: 'Annual Training Hours', active: true },
];
const SUGGESTED_COURSES = [
  { id: 'crs-cpr', organization_id: 'org-1', name: TOPIC, active: true },
  { id: 'crs-pump', organization_id: 'org-1', name: 'Pump Operations Drill', active: true },
];

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route(`**/api/v1/users/${JOHN.id}/with-roles`, (route) => json(route, JOHN_USER));
  await page.route(`**/api/v1/training/module-config/members/${JOHN.id}/requirements`, (route) =>
    json(route, memberRequirements())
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
      if (path === `/api/v1/training/records/${CPR_RECORD.id}` && req.method() === 'PATCH') {
        const body = req.postDataJSON() as Partial<typeof CPR_RECORD>;
        state.patches.push({ body, reason: url.searchParams.get('reason') });
        Object.assign(CPR_RECORD, body);
        return json(route, CPR_RECORD);
      }
      const files = `/api/v1/training/records/${CPR_RECORD.id}/attachments`;
      if (path === files && req.method() === 'GET') return json(route, { record_id: CPR_RECORD.id, attachments });
      if (path === files && req.method() === 'POST') {
        state.uploads.push(req.postDataBuffer()?.toString('latin1') ?? '');
        attachments = [
          ...attachments,
          attachment(attachments.length, 'att-card', UPLOAD.name, UPLOAD.mimeType, UPLOAD.text.length, true),
        ];
        return json(route, { record_id: CPR_RECORD.id, attachments });
      }
      if (path.startsWith(`${files}/`) && req.method() === 'DELETE') {
        state.deletes.push(path);
        const id = decodeURIComponent(path.slice(files.length + 1));
        attachments = attachments.filter((a) => a.id !== id).map((a, index) => ({ ...a, index }));
        return route.fulfill({ status: 204 });
      }
      return route.fallback();
    }
  );

  await page.route('**/api/v1/training/submissions/crew/context**', (route) =>
    json(route, { can_record: true, members: CREW_MEMBERS })
  );
  await page.route('**/api/v1/training/submissions/crew/shifts**', (route) => json(route, [B_SHIFT]));
  await page.route(
    (url) => url.pathname === '/api/v1/training/submissions/crew',
    (route) => {
      const body = route.request().postDataJSON() as { member_ids: string[] };
      state.crew.push(body);
      return json(
        route,
        {
          crew_batch_id: 'batch-cpr',
          submissions: body.member_ids.map((id) => ({ id: `sub-${id}`, submitted_by: id, status: 'pending_review' })),
        },
        201
      );
    }
  );
  await page.route('**/api/v1/training/submissions/config**', (route) => json(route, SUBMISSION_CONFIG));
  await page.route('**/api/v1/training/submissions/my**', (route) => json(route, []));
  await page.route('**/api/v1/training/categories**', (route) => json(route, CATEGORIES));
  await page.route('**/api/v1/training/programs/requirements**', (route) => json(route, SUGGESTED_REQUIREMENTS));
  await page.route('**/api/v1/training/courses**', (route) => json(route, SUGGESTED_COURSES));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 05-officer-02-recording', async ({ page }) => {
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
  await signIn(page, { permissions: TEST_USER.permissions });
  await mock(page);
  // The member profile's event attendance requirements. None are set up in
  // this department, so the section stays empty rather than showing a failed read.
  await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
  await page.goto(`/members/${JOHN.id}/training`);

  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Training History' }).waitFor({ timeout: 15_000 });
  // This Year, the default, would drop the older records in an early-January render.
  await main.getByRole('combobox', { name: 'Training period' }).selectOption({ label: 'Last 12 Months' });
  const records = main.getByRole('list', { name: 'Training records' });
  const cprRow = records.getByRole('listitem').filter({ hasText: CPR });
  await cprRow.waitFor();
  await main.getByText('CPR/AED Certification').first().waitFor();
  await settle(page);

  const editor = page.getByRole('dialog', { name: 'Edit training record' });
  const files = page.getByRole('dialog', { name: 'Attachments' });

  await recordShots(page, '05-officer-02-recording', async (shot) => {
    await shot('history', async () => {
      await page.waitForTimeout(1500);
      await centre(page, records);
    });
    await shot('edit', async () => {
      await tap(page, cprRow.getByRole('button', { name: `Edit ${CPR}` }));
      await editor.waitFor();
      const expires = editor.getByLabel('Expiration date');
      await tap(page, expires);
      await expires.fill(EXPIRES);
      const cert = editor.getByLabel('Certification number');
      await tap(page, cert);
      await cert.pressSequentially(CARD_NUMBER, { delay: 60 });
      const note = editor.getByLabel('Note to the member (optional)');
      await centre(page, note);
      await tap(page, note);
      await note.pressSequentially(NOTE, { delay: 35 });
    });
    await shot('saved', async () => {
      await tap(page, editor.getByRole('button', { name: 'Save changes' }));
      await page.getByText('Training record updated').first().waitFor();
      expect(state.patches).toEqual([
        {
          body: {
            course_name: CPR,
            training_type: 'certification',
            completion_date: CPR_DONE,
            hours_completed: 4,
            credit_hours: null,
            expiration_date: EXPIRES,
            certification_number: CARD_NUMBER,
          },
          reason: NOTE,
        },
      ]);
      await cprRow.getByText(`Cert #: ${CARD_NUMBER}`).waitFor();
      await centre(page, cprRow);
    });
    await shot('files', async () => {
      await tap(page, cprRow.getByRole('button', { name: `Files for ${CPR}` }));
      await files.getByText(WRONG_FILE).waitFor();
      await page.waitForTimeout(1200);
      const chooser = page.waitForEvent('filechooser');
      await tap(page, files.getByText('Upload certificate'));
      // The file is made in the page, as the browser would hand it over; the
      // chooser is caught only so no native dialog opens.
      await (await chooser).element().evaluate((input, file) => {
        const picked = new DataTransfer();
        picked.items.add(new File([file.text], file.name, { type: file.mimeType }));
        (input as HTMLInputElement).files = picked.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }, UPLOAD);
      await page.getByText('Attachment uploaded').first().waitFor();
      expect(state.uploads).toHaveLength(1);
      const part = state.uploads[0] ?? '';
      expect(part).toContain(`Content-Disposition: form-data; name="file"; filename="${UPLOAD.name}"`);
      expect(part).toContain(`Content-Type: ${UPLOAD.mimeType}\r\n\r\n${UPLOAD.text}\r\n`);
      await files.getByText(UPLOAD.name).waitFor();
    });
    await shot(
      'remove',
      async () => {
        await tap(page, files.getByRole('button', { name: `Remove ${WRONG_FILE}` }));
        const ask = page.getByRole('dialog').filter({ hasText: `Remove "${WRONG_FILE}"?` });
        await ask.getByRole('button', { name: 'Keep it' }).waitFor();
        await page.waitForTimeout(1800);
        await tap(page, ask.getByRole('button', { name: 'Remove file' }));
        await page.getByText('File removed').first().waitFor();
        expect(state.deletes).toEqual([`/api/v1/training/records/${CPR_RECORD.id}/attachments/att-wrong`]);
        await files.getByText(WRONG_FILE).waitFor({ state: 'detached' });
        // The submission's photo is listed with its Download link and no bin.
        await expect(files.getByRole('button', { name: /^Remove / })).toHaveCount(1);
        await files.getByText('cpr-card-photo.jpg').waitFor();
      },
      async () => {
        await page.goto('/training/submit');
        await main.getByRole('link', { name: 'Record crew training' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    const topic = main.getByRole('combobox', { name: 'Topic' });
    await shot('crew', async () => {
      await page.waitForTimeout(1200);
      await tap(page, main.getByRole('link', { name: 'Record crew training' }));
      await page.waitForURL('**/training/record-crew');
      await topic.waitFor();
      await main.getByRole('combobox', { name: 'Shift (optional)' }).waitFor();
      await settle(page);
    });

    let completionDate = '';
    await shot('what', async () => {
      await tap(page, topic);
      await topic.pressSequentially(TOPIC, { delay: 45 });
      await choose(page, main.getByRole('combobox', { name: 'Training type' }), 'refresher');
      await choose(page, main.getByRole('combobox', { name: 'Category (optional)' }), 'cat-ems');
      // Today, as the form sets it; read back so the request is checked against the screen.
      completionDate = await main.getByLabel(/^Date/).inputValue();
      const start = main.getByLabel(/^Start time/);
      await centre(page, start);
      await tap(page, start);
      await start.fill('19:00');
      const minutes = main.getByRole('spinbutton', { name: 'Length (minutes)' });
      await tap(page, minutes);
      await minutes.fill('120');
      await main.getByText('2 hours', { exact: true }).waitFor();
      const instructor = main.getByRole('textbox', { name: 'Instructor (optional)' });
      await tap(page, instructor);
      await instructor.pressSequentially('Alex Tester', { delay: 45 });
      const where = main.getByRole('textbox', { name: 'Location (optional)' });
      await tap(page, where);
      await where.pressSequentially('Station 1 Training Room', { delay: 40 });
    });

    const present = main.getByRole('group', { name: 'Members present' });
    await shot('who', async () => {
      const shift = main.getByRole('combobox', { name: 'Shift (optional)' });
      await centre(page, shift);
      await choose(page, shift, B_SHIFT.id);
      await main.getByText('6 members selected').waitFor();
      await centre(page, present);
      await page.waitForTimeout(1200);
      const find = main.getByRole('searchbox', { name: 'Find a member' });
      await tap(page, find);
      await find.pressSequentially('Avery', { delay: 60 });
      const avery = present.getByRole('checkbox', { name: 'Avery Brooks' });
      await tap(page, avery);
      await expect(avery).toBeChecked();
      await find.fill('');
      await page.waitForTimeout(600);
      const pat = present.getByRole('checkbox', { name: 'Pat Delgado' });
      await tap(page, pat);
      await expect(pat).not.toBeChecked();
      await main.getByText('6 members selected').waitFor();
    });

    await shot('send', async () => {
      await tap(page, main.getByRole('button', { name: 'Send for review' }));
      await main.getByRole('heading', { name: 'Sent for review' }).waitFor();
      expect(state.crew).toEqual([
        {
          course_name: TOPIC,
          training_type: 'refresher',
          completion_date: completionDate,
          start_time: '19:00',
          hours_completed: 2,
          instructor: 'Alex Tester',
          location: 'Station 1 Training Room',
          category_id: 'cat-ems',
          shift_id: B_SHIFT.id,
          member_ids: [TEST_USER.id, 'u-kara', JOHN.id, 'u-riley', 'u-taylor', 'u-avery'],
        },
      ]);
    });

    await shot('approve', async () => {
      await main.getByText(/It will count once the training officer approves it\./).waitFor();
      await page.waitForTimeout(800);
    });
  });
});
