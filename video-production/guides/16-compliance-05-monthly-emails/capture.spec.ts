import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SHOWN_ORIGIN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG } from '../15-skills-01-sheet/skills';

/**
 * Training Officer Part 2, Chapter 3 — "Monthly Training Emails", with the
 * Fire Chief guide's Chief's escalation beat (Chapter 7), on a landscape
 * tablet.
 *
 * On Compliance Settings › Thresholds the officer switches on all three
 * monthly emails (switching the chief's on ticks Required, which is asserted)
 * and saves: the config PUT carries all three enabled and the policy PUT makes
 * the chief's escalation required. On Curriculum › Requirements they give CPR
 * a 60-day limit (the PATCH is asserted), come back to see it among the
 * requirements that escalate, and send the chief's preview. The email shown
 * afterwards is rendered by the backend itself (`escalation.py`), from
 * invented lapses graded as of November 30. Every name is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const GUIDE = __dirname;
const ROOT = join(GUIDE, '..', '..', '..');

const PERMISSIONS = [
  'members.view',
  'positions.view',
  'organization.view',
  'training.view',
  'training.manage',
  'training.configure',
  'training.view_all',
  'compliance.manage',
];

const stamp = '2026-01-05T15:00:00Z';

/** A TrainingRequirementResponse with every field RequirementModal reads. */
const requirement = (id: string, name: string, type: string, over: Record<string, unknown> = {}) => ({
  id,
  organization_id: 'org-demo',
  name,
  description: null,
  requirement_type: type,
  source: 'department',
  registry_name: null,
  registry_code: null,
  is_editable: true,
  allows_external_credit: false,
  allows_chief_override: false,
  shift_credited: false,
  credited_seat: null,
  training_type: null,
  required_hours: null,
  required_courses: null,
  required_shifts: null,
  required_calls: null,
  required_transports: null,
  required_refusals: null,
  required_attendance_pct: null,
  evaluation_excludes_lowest_rating: false,
  required_call_types: null,
  required_skills: null,
  checklist_items: null,
  passing_score: null,
  max_attempts: null,
  frequency: 'annual',
  year: null,
  applies_to_all: true,
  required_roles: null,
  required_positions: null,
  required_membership_types: null,
  new_member_cutoff_date: null,
  existing_member_deadline: null,
  start_date: null,
  due_date: null,
  time_limit_days: null,
  due_date_type: 'calendar_period',
  rolling_period_months: null,
  period_start_month: 1,
  period_start_day: 1,
  period_end_month: null,
  period_end_day: null,
  include_current_month: null,
  recency_days: null,
  escalate_after_days: null,
  category_ids: null,
  active: true,
  created_at: stamp,
  updated_at: stamp,
  created_by: null,
  applies_to_joined_before: null,
  config_warning: null,
  ...over,
});

const CPR_ID = 'r-cpr';

const state = {
  requirements: [
    requirement('r-hazmat', 'Annual Hazmat Refresher', 'certification', { escalate_after_days: 90 }),
    requirement('r-hours', 'Annual Training Hours', 'hours', { required_hours: 36 }),
    requirement(CPR_ID, 'CPR / BLS Provider', 'certification', { frequency: 'biannual' }),
    requirement('r-apparatus', 'Apparatus Familiarization', 'hours', {
      frequency: 'monthly',
      required_hours: 4,
      escalate_after_days: 0,
    }),
  ] as Record<string, unknown>[],
  config: {
    id: 'cfg-1',
    organizationId: 'org-demo',
    thresholdType: 'percentage',
    compliantThreshold: 90,
    atRiskThreshold: 75,
    gracePeriodDays: 30,
    includeCurrentMonth: true,
    leaveMonthRule: 'full_month',
    autoReportFrequency: 'none',
    reportEmailRecipients: null,
    reportDayOfMonth: 1,
    notifyNonCompliantMembers: false,
    notifyDaysBeforeDeadline: null,
    monthlyEmails: {
      memberSummary: { enabled: false, expiringWithinDays: 90 },
      officerReport: { enabled: false, positions: ['training_officer'] },
      chiefEscalation: { enabled: false, positions: ['fire_chief'] },
    },
    profiles: [],
    createdAt: stamp,
    updatedAt: stamp,
  } as Record<string, unknown>,
  required: [] as string[],
  configPuts: [] as Record<string, unknown>[],
  policyPuts: [] as { kind: string; required: unknown }[],
  patches: [] as Record<string, unknown>[],
  previews: [] as unknown[],
};

const POSITIONS = [
  { id: 'p-chief', name: 'Fire Chief', slug: 'fire_chief', holders: 1, offices: ['chief'] },
  { id: 'p-training', name: 'Training Officer', slug: 'training_officer', holders: 2, offices: [] },
  { id: 'p-captain', name: 'Captain', slug: 'captain', holders: 4, offices: [] },
];

const EMAIL_KINDS = [
  ['monthly_training_summary', 'Monthly training summary', 'members'],
  ['training_officer_monthly_report', 'Training officer monthly report', 'officers'],
  ['chief_training_escalation', "Chief's training escalation", 'officers'],
] as const;

const policy = () => ({
  emails: EMAIL_KINDS.map(([key, label, audience]) => ({
    key,
    label,
    required: false,
    default_on: true,
    audience,
    includes: [],
    rationale: '',
    legacy_preference: null,
    department_required: state.required.includes(key),
  })),
  texts: [],
  text_conditions: [],
  can_edit: true,
});

/** The compliance page lists requirements in its own, shorter shape. */
const available = () =>
  state.requirements.map((r) => ({
    id: r.id,
    name: r.name,
    requirement_type: r.requirement_type,
    source: r.source,
    frequency: r.frequency,
    escalate_after_days: r.escalate_after_days,
  }));

async function requirements(route: Route) {
  const request = route.request();
  const id = new URL(request.url()).pathname.split('/').pop();
  if (request.method() === 'PATCH' && id) {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.patches.push(body);
    const index = state.requirements.findIndex((r) => r.id === id);
    const saved = { ...state.requirements[index], ...body, id, updated_at: new Date().toISOString() };
    state.requirements[index] = saved;
    return json(route, saved);
  }
  return json(route, state.requirements);
}

async function mock(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/admin-hub/training/summary**', (route) =>
    json(route, {
      moduleKey: 'training',
      generatedAt: new Date().toISOString(),
      timezone: ZONE,
      metrics: [
        {
          key: 'compliance_rate',
          label: 'Compliance',
          value: '86%',
          context: '19 of 22 members current',
          fixed: false,
        },
        { key: 'hours_this_quarter', label: 'Hours this quarter', value: '412 hrs', context: 'to date', fixed: false },
        { key: 'active_programs', label: 'Active programs', value: '2', context: '7 members enrolled', fixed: false },
        { key: 'needs_attention', label: 'Needs attention', value: '0', context: 'nothing waiting', fixed: true },
      ],
      attention: [],
    })
  );
  await page.route('**/api/v1/training/waivers/requests?**', (route) => json(route, { items: [], total: 0 }));
  await page.route('**/api/v1/events/visible-event-types', (route) =>
    json(route, {
      visible_event_types: ['business_meeting', 'training'],
      custom_event_categories: [],
      visible_custom_categories: [],
      membership_types: [
        { value: 'active', label: 'Active' },
        { value: 'probationary', label: 'Probationary' },
        { value: 'life', label: 'Life' },
      ],
      mandatory_rsvp_window_days: 14,
    })
  );
  await page.route(
    (url) =>
      url.pathname === '/api/v1/training/requirements' || url.pathname.startsWith('/api/v1/training/requirements/r-'),
    requirements
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/categories',
    (route) => json(route, [])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/courses',
    (route) => json(route, [])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/programs/requirements/registries',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/compliance/config/requirements', (route) => json(route, { requirements: available() }));
  await page.route('**/api/v1/compliance/config/positions', (route) => json(route, { positions: POSITIONS }));
  await page.route('**/api/v1/compliance/reports**', (route) => json(route, { reports: [], total: 0 }));
  await page.route('**/api/v1/compliance/config', async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      state.configPuts.push(body);
      state.config = { ...state.config, monthlyEmails: body.monthly_emails };
    }
    return json(route, state.config);
  });
  await page.route('**/api/v1/compliance/monthly-emails/preview', (route) => {
    state.previews.push(route.request().postDataJSON());
    return json(route, { sent: true, detail: `Preview sent to ${TEST_USER.email}.` });
  });
  await page.route('**/api/v1/email-templates/member-email-policy', (route) => json(route, policy()));
  await page.route('**/api/v1/email-templates/member-email-policy/kinds/*', (route) => {
    const kind = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop() ?? '');
    const { required } = route.request().postDataJSON() as { required: unknown };
    state.policyPuts.push({ kind, required });
    state.required = required
      ? [...state.required.filter((k) => k !== kind), kind]
      : state.required.filter((k) => k !== kind);
    return json(route, policy());
  });
}

/** The chief's preview as the backend renders it, in a plain mail reader. */
function inbox(): string {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const out = execFileSync(python, [join(GUIDE, 'escalation.py')], {
    cwd: ROOT,
    env: { ...process.env, PYTHONPATH: join(ROOT, 'backend') },
    encoding: 'utf8',
  });
  const email = JSON.parse(out) as { subject: string; html: string };
  const escape = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const from = `Oakville Fire Department &lt;logbook@${new URL(SHOWN_ORIGIN).hostname}&gt;`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Inbox</title><style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #e2e8f0; color: #0f172a; }
    header { background: #fff; border-bottom: 1px solid #cbd5e1; padding: 18px 28px; }
    h1 { margin: 0 0 8px; font-size: 22px; }
    .meta { font-size: 14px; color: #334155; line-height: 1.6; }
    iframe { display: block; border: 0; width: 100%; height: 2000px; background: #fff; }
  </style></head><body>
  <header><h1 id="subject">${escape(email.subject)}</h1>
  <div class="meta">From: ${from}<br>To: ${escape(TEST_USER.email)}<br>Tuesday, December 1, 2026, 6:02 AM</div></header>
  <iframe title="Message" srcdoc="${escape(email.html)}"></iframe></body></html>`;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-compliance-05-monthly-emails', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  const mail = inbox();
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);

  const main = page.getByRole('main');
  const card = (title: string) => main.getByRole('region', { name: title, exact: true });
  const member = card('Member summary');
  const officer = card('Training officer report');
  const chief = card("Chief's escalation");
  const required = (region: typeof chief) =>
    region.getByRole('checkbox', { name: 'Required — recipients cannot turn this off' });

  const openThresholds = async () => {
    await page.goto('/training/compliance-config?tab=thresholds');
    await chief.waitFor({ timeout: 15_000 });
    await settle(page);
  };
  await openThresholds();

  await recordShots(page, '16-compliance-05-monthly-emails', async (shot) => {
    await shot('intro', async () => {
      await centre(page, main.getByRole('heading', { name: 'Monthly training emails' }));
      await page.waitForTimeout(800);
      for (const region of [member, officer, chief])
        await expect(region.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    });
    await shot('member', async () => {
      await centre(page, member);
      await tap(page, member.getByRole('switch'));
      await expect(member.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
      await centre(page, member.getByLabel('“Expiring soon” looks ahead (days)'));
    });
    await shot('officer', async () => {
      await centre(page, officer);
      await tap(page, officer.getByRole('switch'));
      await expect(officer.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
      await expect(officer.getByRole('checkbox', { name: 'Training Officer' })).toBeChecked();
    });
    await shot('chief', async () => {
      await centre(page, chief);
      await expect(required(chief)).not.toBeChecked();
      await tap(page, chief.getByRole('switch'));
      await expect(required(chief)).toBeChecked();
      await expect(chief.getByRole('checkbox', { name: 'Fire Chief' })).toBeChecked();
    });
    await shot('limits', async () => {
      const list = chief.getByText('Requirements that escalate');
      await centre(page, list);
      await expect(chief.getByText('Annual Hazmat Refresher (90 days)')).toBeVisible();
      await expect(chief.getByText('Apparatus Familiarization (0 days)')).toBeVisible();
      await expect(chief.getByText(/CPR/)).toHaveCount(0);
    });
    await shot(
      'save',
      async () => {
        const save = main.getByRole('button', { name: 'Save Configuration' });
        await centre(page, save);
        await tap(page, save);
        await expect.poll(() => state.configPuts.length).toBe(1);
        expect(state.configPuts[0]?.monthly_emails).toMatchObject({
          memberSummary: { enabled: true, expiringWithinDays: 90 },
          officerReport: { enabled: true, positions: ['training_officer'] },
          chiefEscalation: { enabled: true, positions: ['fire_chief'] },
        });
        await expect.poll(() => state.policyPuts).toEqual([{ kind: 'chief_training_escalation', required: true }]);
        await page.getByText('Configuration saved').first().waitFor();
      },
      async () => {
        await page.goto('/training/admin?page=curriculum&tab=requirements');
        await main.getByRole('button', { name: 'Edit CPR / BLS Provider' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );
    await shot('requirement', async () => {
      await tap(page, main.getByRole('button', { name: 'Edit CPR / BLS Provider' }));
      const form = page.getByRole('dialog', { name: 'Edit Requirement' });
      await form.waitFor();
      await settle(page);
      const limit = form.getByLabel('Tell the chief after this many days out of compliance');
      await centre(page, limit);
      await tap(page, limit);
      await limit.pressSequentially('60', { delay: 200 });
      await expect(limit).toHaveValue('60');
    });
    await shot(
      'update',
      async () => {
        const form = page.getByRole('dialog', { name: 'Edit Requirement' });
        const update = form.getByRole('button', { name: 'Update Requirement' });
        await centre(page, update);
        await tap(page, update);
        const scope = page.getByRole('dialog', { name: 'Who does this change apply to?' });
        await scope.waitFor();
        await settle(page);
        await expect(scope.getByRole('radio', { name: /Everyone/ })).toBeChecked();
        await tap(page, scope.getByRole('button', { name: 'Save for everyone' }));
        await expect.poll(() => state.patches.length).toBe(1);
        expect(state.patches[0]).toMatchObject({ escalate_after_days: 60 });
        await page.getByText('Requirement updated').first().waitFor();
      },
      openThresholds
    );
    await shot('back', async () => {
      await centre(page, chief.getByText('Requirements that escalate'));
      await expect(chief.getByText('CPR / BLS Provider (60 days)')).toBeVisible();
    });
    await shot(
      'preview',
      async () => {
        const send = chief.getByRole('button', { name: 'Send me a preview' });
        await centre(page, send);
        await tap(page, send);
        await page.getByText(`Preview sent to ${TEST_USER.email}.`).first().waitFor();
        expect(state.previews).toEqual([{ kind: 'chief_escalation' }]);
      },
      async () => {
        await page.setContent(mail);
        await page.getByRole('heading', { name: /^\[Preview\] November 2026 training escalation/ }).waitFor();
        await page.frameLocator('iframe[title="Message"]').getByText('Past the limit').first().waitFor();
        // setContent keeps the settings page's scroll offset, which opened the
        // message at its footer.
        await page.evaluate(() => window.scrollTo(0, 0));
      }
    );
    await shot('email', async () => {
      await page.waitForTimeout(1500);
      const message = page.frameLocator('iframe[title="Message"]');
      const dana = message.getByText('Dana Reyes');
      await dana.scrollIntoViewIfNeeded();
      await expect(dana).toBeInViewport();
      await page.waitForTimeout(1200);
    });
    await shot('lists', async () => {
      const message = page.frameLocator('iframe[title="Message"]');
      const willPass = message.getByText('Will pass the limit before the next report');
      await willPass.scrollIntoViewIfNeeded();
      await page.waitForTimeout(1500);
      await expect(message.getByText('Terry Vance')).toBeVisible();
      await expect(message.getByText('Jordan Price')).toBeVisible();
      await expect(message.getByText('Sam Okafor')).toHaveCount(0);
      await page.waitForTimeout(1500);
    });
  });
});
