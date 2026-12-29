import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  SHOWN_ORIGIN,
  VIDEO_ROOT,
  ZONE,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import {
  PROFILE,
  byType,
  mock as mockTemplates,
  state as templateState,
} from '../../guides/07-secretary-08-email-templates/templates';

/**
 * Short 8GO — "Follow-up Form Reminders and the Coordinator Notice", on a
 * phone (handbook 15, "Reminders" and "The coordinator notice").
 *
 * notices.py decides everything on screen with the backend's own code. Rosa
 * Delgado's Gear Sizing link went out sixteen days ago and she saved a draft
 * two days later. `FollowUpFormService.reminder_due` is asked about a run of
 * moments: not seven days after the link (the draft moved it back), not six
 * days after the draft, not before 09:00 or after 20:00, and never a fourth.
 * The real `_remind_one`, the per-request half of the hourly
 * `prospect_follow_up_reminders` task, then sends the first reminder seven
 * days ago at 09:04 and the second today at 09:04, and refuses a second send
 * in the same day. The second reminder's email is filmed, and `describe`
 * gives the drawer's row: Draft saved, Reminders 2 of 3.
 *
 * Mateo Alvarez then submits Applicant Details Confirmation with a changed
 * mobile number. `_notify_coordinators_of_submission` runs over four members
 * and emails the Membership Coordinator and one Assistant Membership
 * Coordinator; the other assistant turned Membership and store administration
 * emails off, and the chief holds neither position. The coordinator's email is
 * filmed: the applicant, the form, the stage, the contact-change line and a
 * View Applicant link to the Interview page on the `.invalid` decoy origin,
 * and none of the answers.
 *
 * Communications → Email Templates then lists both under Prospective Members,
 * each with its shipped name and description. The reminder is switched off
 * and confirmed: asserted to PUT exactly `{is_active: false}` to that
 * template, once. No other write is sent, and every GET the signIn fixtures'
 * catch-all answers with `{}` fails the capture. Every name is invented and
 * every address is at example.com.
 */

const PERMISSIONS = [...TEST_USER.permissions, 'settings.manage', 'prospective_members.view_all'];
const COORDINATOR = {
  ...TEST_USER,
  username: 'jcarver',
  email: 'jamie.carver@example.com',
  first_name: 'Jamie',
  last_name: 'Carver',
  permissions: PERMISSIONS,
};
const PIPELINE = '4b7e1c9a-2d5f-4e8b-a3c6-9f0d2e1b7a4c';
const ROSA = '6a2d8f1c-4e3b-4c7a-9d5e-2b1f0c3a4d5e';
const MATEO = '9c4e1a7b-3d2f-4b8e-a6c5-1f0e9d8c7b6a';
const DETAILS_REQUEST = '3f1c9a2e-7b4d-4e6a-9c8b-1d2e3f4a5b6c';
const GEAR_REQUEST = '8e5b2d7f-1c3a-4f9e-b6d2-4a7c0e3f1b9d';
const DETAILS_FORM = 'c2a9e4f1-6b3d-4a8c-9e7f-5d1b3c2a0e6f';
const GEAR_FORM = 'a7d3f9b2-5e1c-4b6a-8f4d-2c9e7a1b3d5f';
/** An invented link token; the decoy origin means the link opens nothing. */
const TOKEN = 'Xq7vN2pLr9KfT4wZbH3mYc8sDe6Ja1Uo';
/** The department's day being filmed, read once when the test starts so the
 * browser's clock, the mocked rows and notices.py all name the same day even
 * when a run crosses midnight in ZONE. */
let filmDay: Date | null = null;
const today = (): Date => {
  if (!filmDay) throw new Error('8go: the capture day is read before the test starts');
  return filmDay;
};
const daysFrom = (day: Date, offset: number): Date => {
  const d = new Date(day);
  d.setUTCDate(d.getUTCDate() + offset);
  return d;
};
const at = (daysAgo: number, hour = 10, minute = 0) => zoned(daysFrom(today(), -daysAgo), hour, minute).toISOString();
const REMINDER_TYPE = 'application_follow_up_reminder';
const NOTICE_TYPE = 'application_follow_up_submitted';

const step = (id: string, name: string, sortOrder: number, stepType: string, config: unknown = null) => ({
  id,
  pipeline_id: PIPELINE,
  name,
  description: null,
  step_type: stepType,
  action_type: null,
  is_first_step: sortOrder === 1,
  is_final_step: sortOrder === 5,
  sort_order: sortOrder,
  email_template_id: null,
  required: true,
  config,
  inactivity_timeout_days: null,
  notify_prospect_on_completion: false,
  public_visible: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

const STEPS = [
  step('step-app', 'Application Received', 1, 'manual_approval'),
  step('step-details', 'Confirm Your Details', 2, 'follow_up_form', {
    follow_up_form_id: DETAILS_FORM,
    auto_advance: true,
  }),
  step('step-gear', 'Gear Sizing', 3, 'follow_up_form', { follow_up_form_id: GEAR_FORM, auto_advance: true }),
  step('step-interview', 'Board Interview', 4, 'manual_approval'),
  step('step-vote', 'Membership Vote', 5, 'manual_approval'),
];
const CURRENT = STEPS[2]!;

const pipeline = {
  id: PIPELINE,
  organization_id: 'org-1',
  name: 'Volunteer Firefighter',
  description: null,
  is_template: false,
  is_default: true,
  is_active: true,
  auto_transfer_on_approval: false,
  inactivity_config: null,
  conversion_config: {
    operational: { member_class: 'operational', member_status: 'probationary' },
    administrative: { member_class: 'administrative', member_status: 'regular' },
  },
  public_status_enabled: false,
  public_show_future_stages: false,
  report_stage_groups: null,
  created_by: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  steps: STEPS,
  prospect_count: 1,
};

/** Submitted the details form sixteen days ago, which moved her onto Gear Sizing. */
const submitted = () => at(16, 19, 40);

const listItem = () => ({
  id: ROSA,
  first_name: 'Rosa',
  last_name: 'Delgado',
  email: 'rosa.delgado@example.com',
  phone: '(555) 010-0163',
  status: 'active',
  pipeline_id: PIPELINE,
  pipeline_name: pipeline.name,
  current_step_id: CURRENT.id,
  current_step_name: CURRENT.name,
  current_step: CURRENT,
  desired_membership_type: 'probationary',
  created_at: at(30),
  updated_at: at(0, 9, 4),
  stage_entered_at: submitted(),
  days_in_stage: 16,
  days_in_pipeline: 30,
  days_since_activity: 0,
  inactivity_alert_level: 'normal',
  inactivity_timeout_days: null,
  target_role_name: null,
  contact_change_pending: false,
  deactivated_at: null,
  withdrawn_at: null,
  withdrawal_reason: null,
  my_roles: [],
});

const detail = () => ({
  ...listItem(),
  mobile: null,
  address_street: null,
  address_city: 'Oakville',
  address_state: 'IL',
  address_zip: null,
  date_of_birth: null,
  notes: null,
  step_progress: STEPS.map((s) => ({
    id: `sp-${s.id}`,
    prospect_id: ROSA,
    step_id: s.id,
    step: s,
    status: s.sort_order < CURRENT.sort_order ? 'completed' : s.id === CURRENT.id ? 'in_progress' : 'pending',
    completed_at: s.sort_order < CURRENT.sort_order ? (s.id === 'step-details' ? submitted() : at(28)) : null,
    completed_by: null,
    notes: null,
    action_result: null,
    // A stage's progress row is made as the applicant enters it; the drawer
    // reads "Entered" from the current one.
    created_at: s.id === CURRENT.id ? submitted() : at(30),
    updated_at: at(0, 9, 4),
  })),
});

interface Mail {
  to: string[];
  subject: string;
  html_body: string;
  text_body: string;
  template_type: string;
}
interface Shipped {
  template_type: string;
  name: string;
  description: string;
  subject: string;
  html_body: string;
  text_body: string;
  footer_key: string | null;
  header_accent: string;
  status_chip: string;
  layout: string;
  available_variables: { name: string; description: string }[];
}
interface Backend {
  checks: Record<string, unknown>;
  reminders: Mail[];
  row: Record<string, unknown> & { reminder_count: number; status: string };
  notices: Mail[];
  told: string[];
  notice_logged: string[];
  templates: Shipped[];
  constants: { interval_days: number; max: number; hours: number[] };
}

/** notices.py: the reminders, the drawer's row and the coordinator notice, from the backend's own code. */
function backend(): Backend {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', '8go-applicant-reminders', 'notices.py');
  const input = JSON.stringify({
    origin: SHOWN_ORIGIN,
    org_name: PROFILE.name,
    zone: ZONE,
    today: dayKey(today()),
    token: TOKEN,
    ids: {
      pipeline: PIPELINE,
      rosa: ROSA,
      mateo: MATEO,
      gear_request: GEAR_REQUEST,
      gear_form: GEAR_FORM,
      gear_step: CURRENT.id,
    },
  });
  const run = spawnSync(python, ['-I', script], { input, encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`notices.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Backend;
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * An email as the recipient's phone shows it: the backend's document, with a
 * plain message header (subject, from, to) at the top of its body. Links do
 * not navigate. Shown by `showEmail`.
 */
function inbox(mail: Mail, toName: string): string {
  const header =
    '<section aria-label="Message headers" style="background:#ffffff;border-bottom:1px solid #d1d5db;' +
    "padding:14px 16px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#475569;font-size:13px;\">" +
    `<h1 style="margin:0 0 8px 0;font-size:17px;line-height:1.3;color:#0f172a;">${escape(mail.subject)}</h1>` +
    `<p style="margin:2px 0;"><strong>From:</strong> ${PROFILE.name} &lt;no-reply@oakville-fire.example.org&gt;</p>` +
    `<p style="margin:2px 0;"><strong>To:</strong> ${toName} &lt;${mail.to[0] ?? ''}&gt;</p></section>` +
    "<script>document.addEventListener('click',(e)=>{if(e.target.closest('a'))e.preventDefault();});</script>";
  const html = mail.html_body.replace(/<body([^>]*)>/, (m) => `${m}${header}`);
  if (html === mail.html_body) throw new Error('the email has no <body> to put the header in');
  return html;
}

const state = {
  writes: [] as string[],
  defaulted: new Set<string>(),
  unmocked: new Set<string>(),
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page, data: Backend) {
  const [reminderShipped, noticeShipped] = data.templates;
  const reminderRow = Object.assign(byType(REMINDER_TYPE), reminderShipped, { sent_count: 0 });
  const noticeRow = Object.assign(byType(NOTICE_TYPE), noticeShipped, { sent_count: 0 });
  await mockTemplates(page);

  const reminder = data.reminders[1]!;
  const notice = data.notices[0]!;
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/auth/me', (route) => json(route, COORDINATOR));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['members', 'events', 'prospective_members', 'communications'],
      module_settings: { prospective_members: true },
    })
  );
  await page.route('**/api/v1/organization/settings', (route) =>
    json(route, {
      contact_info_visibility: { enabled: true, show_email: false, show_phone: false, show_mobile: false },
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
  await page.route('**/api/v1/users/membership-tiers/names**', (route) => json(route, { tiers: [] }));

  /** FollowUpFormRequestResponse, as list_for_prospect orders them: by when each was made. */
  const requests = [
    {
      id: DETAILS_REQUEST,
      prospect_id: ROSA,
      step_id: 'step-details',
      step_name: 'Confirm Your Details',
      form_id: DETAILS_FORM,
      form_name: 'Applicant Details Confirmation',
      status: 'submitted',
      first_sent_at: at(23, 14, 12),
      last_sent_at: at(23, 14, 12),
      draft_saved_at: null,
      submitted_at: submitted(),
      submission_id: '0d4f7a2c-9b1e-4c3a-8e6d-7f2b5a1c9e3d',
      reminder_count: 0,
      last_reminder_at: null,
      changes: [],
      contact_changed: false,
      contact_change_reviewed_at: null,
      contact_change_reviewed_by_name: null,
    },
    data.row,
  ];

  await page.route('**/api/v1/prospective-members/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1/prospective-members', '');
    const method = req.method();
    if (method !== 'GET') {
      state.writes.push(`${method} ${path}`);
      return json(route, { detail: `unexpected ${method} ${path}` }, 405);
    }

    const rosa = `/prospects/${ROSA}`;
    if (path === `${rosa}/follow-up-forms`) return json(route, requests);
    if (path === `${rosa}/my-access`)
      return json(route, {
        roles: [],
        view_all: true,
        can_work: true,
        can_manage: true,
        can_see_full: true,
        can_log_interview: true,
        interviewer_title: 'Membership Coordinator',
      });
    if (path === `${rosa}/interview-requirement`) return json(route, null);
    if (path === rosa) return json(route, detail());
    if (path === '/prospects') {
      const status = url.searchParams.get('status') ?? 'active';
      const items = status === 'active' ? [listItem()] : [];
      return json(route, { items, total: items.length, limit: 25, offset: 0 });
    }
    if (path === `/pipelines/${PIPELINE}`) return json(route, pipeline);
    if (path === `/pipelines/${PIPELINE}/recruitment-status`)
      return json(route, {
        pipeline_id: PIPELINE,
        paused: false,
        mode: 'hold',
        freeze_applicants: false,
        message: null,
        effective_message: null,
        paused_at: null,
        reopens_at: null,
        retention_days: null,
        held_new_count: 0,
        held_in_progress_count: 0,
        active_count: 1,
      });
    if (path === `/pipelines/${PIPELINE}/stats`)
      return json(route, {
        pipeline_id: PIPELINE,
        total_prospects: 1,
        active_count: 1,
        on_hold_count: 0,
        inactive_count: 0,
        approved_count: 0,
        rejected_count: 0,
        withdrawn_count: 0,
        transferred_count: 0,
        by_step: [],
        avg_days_to_transfer: null,
        conversion_rate: 0,
      });
    if (path === '/pipelines')
      return json(route, [
        {
          id: PIPELINE,
          name: pipeline.name,
          description: null,
          is_template: false,
          is_default: true,
          is_active: true,
          auto_transfer_on_approval: false,
          step_count: STEPS.length,
          prospect_count: 1,
          created_at: '2026-01-01T00:00:00Z',
        },
      ]);
    if (path === '/my-applicants' || path === '/my-sign-offs') return json(route, []);
    // Lists Rosa has nothing in: linked events, documents, interviews,
    // assignments, activity.
    state.defaulted.add(path);
    return json(route, []);
  });
  return { reminderRow, noticeRow, reminder, notice };
}

/**
 * Lay an email over the whole screen, above the app. Loading the app again
 * after each email held a still frame on camera for seconds; an overlay
 * comes and goes at once, and the app beneath keeps its place.
 */
async function showEmail(page: Page, html: string) {
  await page.evaluate((doc) => {
    const frame = document.createElement('iframe');
    frame.id = 'inbox';
    frame.title = 'Email';
    frame.srcdoc = doc;
    Object.assign(frame.style, {
      position: 'fixed',
      inset: '0',
      width: '100vw',
      height: '100vh',
      border: '0',
      background: '#ffffff',
      zIndex: '2147483647',
    });
    document.body.appendChild(frame);
  }, html);
  await page.frameLocator('#inbox').getByRole('region', { name: 'Message headers' }).waitFor();
  await page.waitForTimeout(500);
}

async function hideEmail(page: Page) {
  await page.evaluate(() => document.getElementById('inbox')?.remove());
}

/** A client-side route change, as a link inside the app makes one. */
async function go(page: Page, path: string) {
  await page.evaluate((to) => {
    window.history.pushState(null, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8go-applicant-reminders', async ({ page }) => {
  test.setTimeout(300_000);
  filmDay = zoneDay(0);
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
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const data = backend();
  // What the backend decided, before anything is filmed on it.
  expect(data.constants).toEqual({ interval_days: 7, max: 3, hours: [9, 20] });
  expect(data.checks).toEqual({
    first_after_link_only: false,
    first_six_days_after_draft: false,
    first_before_nine: false,
    first_after_eight_pm: false,
    first_due: true,
    first_sent: true,
    first_logged: ['follow_up_form_reminder_sent'],
    count_after_first: 1,
    first_again: null,
    second_six_days_on: false,
    second_before_nine: false,
    second_sent: true,
    count_after_second: 2,
    fourth_ever: false,
  });
  expect(data.reminders.map((m) => [m.to, m.subject, m.template_type])).toEqual([
    [['rosa.delgado@example.com'], 'Reminder: Gear Sizing', REMINDER_TYPE],
    [['rosa.delgado@example.com'], 'Reminder: Gear Sizing', REMINDER_TYPE],
  ]);
  const formLink = `${SHOWN_ORIGIN}/application-form/${TOKEN}`;
  for (const mail of data.reminders) {
    expect(mail.text_body).toContain('Hi Rosa,');
    expect(mail.text_body).toContain('The answers you have saved so far are still there.');
    expect(mail.text_body).toContain(`Open the form: ${formLink}`);
    expect(mail.html_body).toContain(`href="${formLink}"`);
  }
  expect(data.row).toMatchObject({
    id: GEAR_REQUEST,
    status: 'draft',
    reminder_count: 2,
    last_reminder_at: at(0, 9, 4).replace('.000Z', 'Z'),
    draft_saved_at: at(14, 20, 5).replace('.000Z', 'Z'),
    last_sent_at: at(16, 19, 41).replace('.000Z', 'Z'),
  });
  // The coordinator and one assistant; not the assistant who turned
  // Membership and store administration emails off, nor the chief.
  expect(data.told).toEqual(['u-coordinator', 'u-assistant']);
  expect(data.notice_logged).toEqual(['follow_up_submitted_notice_sent']);
  expect(data.notices.map((m) => [m.to, m.subject, m.template_type])).toEqual([
    [['jamie.carver@example.com'], 'Mateo Alvarez submitted Applicant Details Confirmation', NOTICE_TYPE],
    [['lena.moritz@example.com'], 'Mateo Alvarez submitted Applicant Details Confirmation', NOTICE_TYPE],
  ]);
  const interviewLink = `${SHOWN_ORIGIN}/prospective-members/${MATEO}/interview`;
  const notice0 = data.notices[0]!;
  expect(notice0.text_body.replace(/\s+/g, ' ')).toContain(
    'Mateo Alvarez submitted Applicant Details Confirmation for the Confirm Your Details stage of their membership application.'
  );
  expect(notice0.text_body).toContain(
    "The applicant changed their contact details. Check them on the applicant's page."
  );
  expect(notice0.html_body).toContain(`href="${interviewLink}"`);
  // A link, never an answer: not even the new number he typed.
  expect(notice0.text_body).not.toMatch(/555|Mobile|mobile/);

  await prepare(page);
  await page.clock.setFixedTime(zoned(today(), 10, 0));
  await signIn(page, { permissions: PERMISSIONS });
  const { reminderRow, noticeRow, reminder, notice } = await mock(page, data);
  expect(reminderRow.always_sent).toBe(false);
  expect(noticeRow.always_sent).toBe(false);
  await page.goto('/prospective-members');

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const mail = page.frameLocator('#inbox');
  const headers = mail.getByRole('region', { name: 'Message headers' });
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog', { name: 'Applicant details' });
  const gear = dialog.getByRole('listitem').filter({ hasText: 'Stage: Gear Sizing' });
  const group = seen(main.getByRole('button', { name: /^Prospective Members/ }));
  const toggle = main.getByRole('button', { name: 'Switch this email off' });
  const status = () => main.getByRole('button', { name: /^Switch this email (off|on)$/ });

  await settle(page);
  await seen(page.getByText('Rosa Delgado')).waitFor();
  await showEmail(page, inbox(reminder, 'Rosa Delgado'));

  await recordShots(page, '8go-applicant-reminders', async (shot) => {
    await shot('hook', async () => {
      await expect(headers.getByRole('heading', { name: 'Reminder: Gear Sizing' })).toBeVisible();
      await expect(headers).toContainText('rosa.delgado@example.com');
      await page.waitForTimeout(1800);
      await centre(page, mail.getByText('A Reminder About Your Form').first());
    });

    await shot(
      'link',
      async () => {
        await centre(page, mail.getByText('The answers you have saved so far are still there.').first());
        await expect(mail.getByRole('link', { name: 'Open the Form' })).toBeInViewport();
      },
      () => hideEmail(page)
    );

    await shot('drawer', async () => {
      const rosa = seen(page.getByText('Rosa Delgado'));
      await centre(page, rosa);
      await tap(page, rosa);
      await dialog.waitFor();
      await gear.waitFor();
      await centre(page, gear);
      await expect(gear.locator('.badge')).toHaveText('Draft saved');
      await expect(gear).toContainText(/Reminders\s*2 of 3, last /);
      await expect(gear).toContainText('Draft saved');
    });

    await shot(
      'stops',
      async () => {
        await page.waitForTimeout(600);
        await expect(gear.getByRole('button', { name: 'Resend' })).toBeVisible();
        await centre(page, gear.getByRole('button', { name: 'Resend' }));
      },
      () => showEmail(page, inbox(notice, 'Jamie Carver'))
    );

    await shot('notice', async () => {
      await expect(
        headers.getByRole('heading', { name: 'Mateo Alvarez submitted Applicant Details Confirmation' })
      ).toBeVisible();
      await expect(headers).toContainText('jamie.carver@example.com');
      await page.waitForTimeout(1600);
      await centre(page, mail.getByText('Follow-up Form Submitted').first());
    });

    await shot(
      'never',
      async () => {
        await centre(page, mail.getByText('The applicant changed their contact details.').first());
        await expect(mail.getByRole('link', { name: 'View Applicant' })).toBeInViewport();
      },
      async () => {
        await hideEmail(page);
        await go(page, `/communications/email-templates?tab=templates&template=${REMINDER_TYPE}`);
        await main.locator('#template-html').waitFor();
        await expect(main.locator('#template-html')).toHaveValue(reminderRow.html_body);
        await settle(page);
        await page.evaluate(() => window.scrollTo({ top: 0 }));
      }
    );

    await shot('off', async () => {
      await expect(group).toHaveAttribute('aria-expanded', 'true');
      // The list's rows are buttons titled with the template's full name.
      const row = (name: string) => seen(main.locator(`button[title="${name}"]`));
      await expect(row(noticeRow.name)).toBeVisible();
      await centre(page, row(reminderRow.name));
      await page.waitForTimeout(1500);
      await centre(page, toggle);
      await expect(toggle.locator('xpath=preceding-sibling::span[1]')).toHaveText('Active');
      await tap(page, toggle);
      await expect(
        page.getByText(`${reminderRow.name} will not be sent to anyone until you switch it back on.`)
      ).toBeVisible();
      await page.waitForTimeout(500);
      await tap(page, page.getByRole('button', { name: 'Switch off', exact: true }));
      await expect.poll(() => templateState.puts.length).toBe(1);
      expect(templateState.puts[0]).toEqual({ id: reminderRow.id, body: { is_active: false } });
      await expect(page.getByText('Template deactivated')).toBeVisible();
      await expect(status().locator('xpath=preceding-sibling::span[1]')).toHaveText('Off — not sent');
    });
  });

  expect(templateState.puts).toHaveLength(1);
  expect(state.writes).toEqual([]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
  console.log('defaulted to []:', [...state.defaulted].join(', '));
});
