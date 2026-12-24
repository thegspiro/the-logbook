import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  SHOWN_ORIGIN,
  VIDEO_ROOT,
  ZONE,
  centre,
  choose,
  dayKey,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DY — "Directions for an Applicant's Physical", on a phone, as a
 * medical officer holding medical_screening.view and .manage (handbook 13,
 * "The email an applicant gets" and "The applicant's copy of the page").
 *
 * Medical Screening → Records → Add Record: Record is for **Prospect**, the
 * applicant Taylor Brooks (the picker lists the open prospects
 * `list_subjects` serves), linked to the Annual Physical, left on Scheduled,
 * for a weekday a week or more out at 9:30 AM. **Email the applicant a
 * confirmation** is shown ticked (the form's `offerNotify`), so Add Record is
 * asserted to POST /medical-screening/records with exactly the prospect,
 * requirement, type, status, date and time, and no `notify_member` (the
 * server's default, send, applies).
 *
 * The email is the backend's own: notice.py renders the shipped
 * screening_scheduled default with the context `ScreeningScheduleNotices`
 * builds for an applicant, whose button carries the private link
 * (`screening_info_links.page_url`). On camera the link is the `.invalid`
 * decoy origin and a code that is plainly not a token, and the inbox around
 * it is a plain header with the `appointment.ics` the sender attaches. The
 * email is asserted to name the screening, the date and the office, and to
 * carry none of the record's status words.
 *
 * Its button opens /physicals/{code} signed out: ApplicantPhysicalsPage, fed
 * by GET /api/public/v1/physicals/{code} (asserted to carry that code),
 * answered as `build_applicant_response` does: the office, the instructions
 * and the forms, no documents_folder_id, and no Edit this page.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name, address and number is invented.
 */

const ORG = 'org-1';
const STAMP = zoned(zoneDay(-60), 10, 0).toISOString();
const PERMISSIONS = [...TEST_USER.permissions, 'medical_screening.view', 'medical_screening.manage'];
const DEPARTMENT = 'Oakville Fire Department';

const REQ = 'req-annual-physical';
const APPLICANT = {
  id: 'pros-taylor-brooks',
  first: 'Taylor',
  name: 'Taylor Brooks',
  email: 'taylor.brooks@example.com',
};

/** Plainly not a token: no signature, and it says so. */
const CODE = 'EXAMPLE-not-a-real-link.demo-only-0000';
const SHOWN_LINK = `${SHOWN_ORIGIN}/physicals/${CODE}`;

/**
 * The first Tuesday at least a week out on a two-digit day of the month, so
 * the email's date ("%B %d, %Y") reads without a leading zero.
 */
function visitOffset(): number {
  for (let offset = 7; offset < 60; offset += 1) {
    const day = zoneDay(offset);
    if (day.getUTCDay() === 2 && day.getUTCDate() >= 10) return offset;
  }
  throw new Error('no Tuesday found');
}
const VISIT_DAY = zoneDay(visitOffset());
const VISIT = dayKey(VISIT_DAY);
/** The date as the email prints it ("%B %d, %Y"). */
const VISIT_LABEL = new Date(`${VISIT}T00:00:00Z`).toLocaleString('en-US', {
  month: 'long',
  day: '2-digit',
  year: 'numeric',
  timeZone: 'UTC',
});

/** The department's physicals page, invented. */
const OFFICE = {
  office_name: 'Oakville Occupational Health',
  address_line1: '200 Example Avenue',
  address_line2: null,
  city: 'Oakville',
  state: 'IL',
  zip_code: '60000',
  phone: '(555) 555-0142',
  hours: 'Mon–Fri 7:30 AM – 3:30 PM',
};
const INFO_PAGE = {
  is_configured: true,
  ...OFFICE,
  email: 'clinic@example.org',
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

interface Notice {
  subject: string;
  html_body: string;
  text_body: string;
}

/** notice.py: the confirmation as the backend renders it for this applicant. */
function notice(): Notice {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', '8dy-applicant-screening-email', 'notice.py');
  const run = spawnSync(
    python,
    [
      '-I',
      script,
      DEPARTMENT,
      ZONE,
      APPLICANT.first,
      'Annual Physical',
      VISIT,
      '09:30',
      SHOWN_LINK,
      JSON.stringify(OFFICE),
    ],
    { encoding: 'utf8', timeout: 120_000 }
  );
  if (run.status !== 0) throw new Error(`notice.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Notice;
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The email as an applicant's phone shows it: the backend's document, with a
 * plain message header (subject, from, to, the invite) at the top of its body.
 * Links do not navigate here; the capture opens the page the button names.
 */
function inbox(mail: Notice): string {
  const header =
    '<section aria-label="Message headers" style="background:#ffffff;border-bottom:1px solid #d1d5db;' +
    "padding:14px 16px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#475569;font-size:13px;\">" +
    `<h1 style="margin:0 0 8px 0;font-size:17px;line-height:1.3;color:#0f172a;">${escape(mail.subject)}</h1>` +
    `<p style="margin:2px 0;"><strong>From:</strong> ${DEPARTMENT} &lt;no-reply@oakville-fire.example.org&gt;</p>` +
    `<p style="margin:2px 0;"><strong>To:</strong> ${APPLICANT.name} &lt;${APPLICANT.email}&gt;</p>` +
    '<p style="margin:10px 0 0 0;"><span style="display:inline-block;border:1px solid #cbd5e1;border-radius:6px;' +
    'padding:4px 10px;color:#0f172a;">Attachment: appointment.ics</span></p></section>' +
    "<script>document.addEventListener('click',(e)=>{if(e.target.closest('a'))e.preventDefault();});</script>";
  const html = mail.html_body.replace(/<body([^>]*)>/, (m) => `${m}${header}`);
  if (html === mail.html_body) throw new Error('the email has no <body> to put the header in');
  return html;
}

/** ScreeningRecordResponse for the new record. */
function created(sent: Record<string, unknown>) {
  return {
    id: 'rec-taylor-physical',
    organization_id: ORG,
    requirement_id: REQ,
    user_id: null,
    prospect_id: APPLICANT.id,
    screening_type: 'physical_exam',
    status: 'scheduled',
    scheduled_date: sent.scheduled_date,
    scheduled_time: '09:30:00',
    completed_date: null,
    expiration_date: null,
    provider_name: null,
    result_summary: null,
    result_data: null,
    reviewed_by: null,
    reviewed_at: null,
    self_recorded: false,
    notes: null,
    user_name: null,
    prospect_name: APPLICANT.name,
    reviewer_name: null,
    requirement_name: 'Annual Physical',
    created_at: STAMP,
    updated_at: STAMP,
  };
}

const state = {
  records: [] as Record<string, unknown>[],
  posts: [] as Record<string, unknown>[],
  publicReads: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page, mail: Notice) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['scheduling', 'training', 'medical_screening'],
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
  await page.route('**/api/v1/medical-screening/expiring**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/medical-screening/requirements',
    (route) =>
      json(route, [
        {
          id: REQ,
          organization_id: ORG,
          name: 'Annual Physical',
          screening_type: 'physical_exam',
          description: 'Yearly exam with the department physician.',
          frequency_months: 12,
          applies_to_roles: null,
          is_active: true,
          grace_period_days: 30,
          required_for_duty: false,
          standard_reference: null,
          standard_component_key: null,
          standard_cost: null,
          position_costs: [],
          billing_cadence: 'per_visit',
          created_at: STAMP,
          updated_at: STAMP,
        },
      ])
  );
  await page.route('**/api/v1/medical-screening/subjects**', (route) =>
    json(route, {
      members: [
        { id: 'u-avery', name: 'Jordan Avery' },
        { id: 'u-nakamura', name: 'Riley Nakamura' },
      ],
      prospects: [
        { id: APPLICANT.id, name: APPLICANT.name },
        { id: 'pros-sam-delgado', name: 'Sam Delgado' },
      ],
    })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/medical-screening/records',
    (route) => {
      const request = route.request();
      if (request.method() === 'GET') return json(route, state.records);
      if (request.method() !== 'POST') return json(route, { detail: 'unexpected' }, 405);
      const sent = request.postDataJSON() as Record<string, unknown>;
      state.posts.push(sent);
      const record = created(sent);
      state.records.push(record);
      return json(route, record, 201);
    }
  );
  await page.route('**/applicant-email', (route) => route.fulfill({ contentType: 'text/html', body: inbox(mail) }));
  await page.route('**/api/public/v1/physicals/**', (route) => {
    const request = route.request();
    if (request.method() !== 'GET') return json(route, { detail: 'unexpected' }, 405);
    state.publicReads.push(decodeURIComponent(new URL(request.url()).pathname.split('/').pop() ?? ''));
    return json(route, INFO_PAGE);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8dy-applicant-screening-email', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\//, ''));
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

  const mail = notice();
  expect(mail.subject).toBe(`Your appointment is scheduled for ${VISIT_LABEL} at 9:30 AM`);
  expect(mail.text_body).toContain(`Hello ${APPLICANT.first},`);
  expect(mail.text_body).toContain(`Your Annual Physical has been scheduled for ${VISIT_LABEL} at 9:30 AM.`);
  expect(mail.text_body).toContain('Where: Oakville Occupational Health, 200 Example Avenue, Oakville, IL 60000');
  expect(mail.text_body).toContain(`Information page: ${SHOWN_LINK}`);
  expect(mail.html_body).toContain(`href="${SHOWN_LINK}"`);
  // The record's status is never named; neither is a result or a note.
  for (const word of ['Passed', 'Failed', 'Pending Review', 'Waived', 'result', 'note']) {
    expect(mail.text_body).not.toContain(word);
  }

  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(0), 10, 0));
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, mail);
  await page.goto('/medical-screening?tab=records');
  await settle(page);

  const main = page.getByRole('main');
  await expect(main.getByText('No screening records yet.')).toBeVisible();

  const form = page.getByRole('dialog', { name: 'Add Screening Record' });
  const subject = form.locator('#rec-subject');
  const notify = form.getByRole('checkbox', { name: /^Email the applicant a confirmation/ });

  await recordShots(page, '8dy-applicant-screening-email', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await tap(page, main.getByRole('button', { name: 'Add Record' }));
      await form.waitFor();
      await expect(subject).toBeEnabled();
    });

    await shot('prospect', async () => {
      await page.waitForTimeout(500);
      await tap(page, form.getByRole('radio', { name: 'Prospect' }));
      await expect(form.getByRole('radio', { name: 'Prospect' })).toBeChecked();
      await page.waitForTimeout(400);
      await choose(page, subject, APPLICANT.id);
      await page.waitForTimeout(600);
      await choose(page, form.locator('#rec-requirement'), REQ);
      await expect(form.locator('#rec-type')).toHaveValue('physical_exam');
    });

    await shot('date', async () => {
      const status = form.locator('#rec-status');
      await expect(status).toHaveValue('scheduled');
      await centre(page, status);
      await page.waitForTimeout(700);
      const date = form.locator('#rec-scheduled');
      await tap(page, date);
      await date.fill(VISIT);
      await form.getByLabel('Appointment time hour').waitFor();
      await page.waitForTimeout(400);
      await choose(page, form.getByLabel('Appointment time hour'), '9');
      await choose(page, form.getByLabel('Appointment time minute'), '30');
      await expect(form.getByLabel('Appointment time AM/PM')).toHaveValue('AM');
    });

    await shot('save', async () => {
      await expect(notify).toBeChecked();
      await centre(page, notify);
      await page.waitForTimeout(600);
      const add = form.getByRole('button', { name: 'Add Record' });
      await centre(page, add);
      await tap(page, add);
      await expect.poll(() => state.posts.length).toBe(1);
      expect(state.posts[0]).toEqual({
        prospect_id: APPLICANT.id,
        screening_type: 'physical_exam',
        status: 'scheduled',
        requirement_id: REQ,
        scheduled_date: VISIT,
        scheduled_time: '09:30',
      });
      await expect(form).toBeHidden();
      await expect(page.getByText('Record created')).toBeVisible();
      await expect(main.getByText(new RegExp(`^${APPLICANT.name} — Annual Physical — Scheduled: `))).toBeVisible();
      await page.waitForTimeout(1500);
    });

    const email = page.getByRole('region', { name: 'Message headers' });
    const button = page.getByRole('link', { name: 'Open the Information Page' });
    await shot('email', async () => {
      // The applicant's phone: nobody is signed in there.
      await page.evaluate(() => localStorage.removeItem('has_session'));
      await page.goto('/applicant-email');
      await email.waitFor();
      await settle(page);
      await page.waitForTimeout(1000);
      await centre(page, page.getByText('Your Screening Is Scheduled').first());
      await page.waitForTimeout(2200);
      await centre(page, page.getByText('Oakville Occupational Health').first());
      await page.waitForTimeout(1500);
      await centre(page, button);
      await expect(page.getByText(`Or open this link: ${SHOWN_LINK}`)).toBeVisible();
    });

    await shot('link', async () => {
      await page.waitForTimeout(300);
      await tap(page, button);
      // The app's boot screen is blank; the email holds while the page loads.
      await offCamera(async () => {
        await page.goto(`/physicals/${CODE}`);
        await expect(page.getByRole('heading', { name: 'Physicals', level: 1 })).toBeVisible();
        await expect(
          page.getByText('Where your physical takes place, how to schedule it, and what to bring.')
        ).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
      });
      // The screencast sends a frame only when the screen changes, so the
      // loaded page is nudged to reach the recording now, not at the next scroll.
      await page.evaluate(() => window.scrollTo({ top: 1 }));
      await page.waitForTimeout(150);
      await page.evaluate(() => window.scrollTo({ top: 0 }));
    });

    await shot('page', async () => {
      // Twice under the dev server's StrictMode; each read carries the code.
      expect(state.publicReads.length).toBeGreaterThan(0);
      expect(new Set(state.publicReads)).toEqual(new Set([CODE]));
      await expect(page.getByRole('heading', { name: 'Oakville Occupational Health' })).toBeVisible();
      await expect(page.getByText('Edit this page')).toHaveCount(0);
      await page.waitForTimeout(1200);
      await centre(page, page.getByRole('heading', { name: 'Forms' }));
      await expect(page.getByRole('link', { name: 'Download Medical History Questionnaire' })).toBeVisible();
      await page.waitForTimeout(1500);
    });
  });

  expect(state.posts).toHaveLength(1);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
