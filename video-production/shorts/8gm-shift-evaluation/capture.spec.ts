import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page, type Request } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { DEFAULT_SETTINGS } from '../../../frontend/src/modules/scheduling/types/shiftSettings';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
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

/**
 * Short 8GM — "Filling In a Shift Evaluation", on a phone, as the shift's own
 * officer (the fixture user, who also holds training.manage, as the company
 * officers who file shift reports do). Handbook 02-training, "Shift
 * Evaluations", "After a shift".
 *
 * The Shift Completion Report for yesterday's Engine 1 shift opens from its
 * deep link (`?tab=shift-reports&shift=…&view=create`, the address the
 * evaluation page's back link returns to). Two trainees in Probationary
 * Firefighter have a Firefighter Shift Evaluation status line: Devon Marsh
 * Not started (Required before close-out), Lena Ortiz In progress (2 rated so
 * far). Pat Delgado, in no program, has none.
 *
 * Start evaluation for Devon Marsh opens /scheduling/shift-reports/{shift}/
 * evaluations/{member}/{scope}. The calls come prefilled from the shift (the
 * backend's `_prefill_statistics`, mocked as 4). Four items are answered: 4,
 * 3, a 2 on Radio communications (at the form's comment threshold, so the
 * comment opens by itself and is typed), and N/A ("Not Observed") on Ladder
 * raise. Submit evaluation is asserted to PUT exactly the expected body with
 * `submit: true`.
 *
 * The form and the summary are not copied: settle.py parses the form with the
 * backend's template schema, then parses the expected body with
 * `ShiftEvaluationSave` and settles it with `_settle_answers`, which refuses a
 * submission with anything left to answer. The page is served that snapshot,
 * and the saved evaluation and the report's Submitted line carry its average,
 * rated and low-rating counts.
 *
 * The page autosaves a draft every 30 seconds while there are unsaved edits;
 * should one fire during the filming it is answered as a draft and checked to
 * be a subset of the submission with `submit: false`. Every name is invented.
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture.
 */

const ID = '8gm-shift-evaluation';
const ME = TEST_USER.id;
const PERMISSIONS = [...TEST_USER.permissions, 'training.view', 'training.manage'];
const OFFICER = { ...TEST_USER, permissions: PERMISSIONS };

const DAY = zoneDay(-1);
const SHIFT = {
  id: 'sh-e1',
  organization_id: 'org-1',
  shift_date: dayKey(DAY),
  start_time: zoned(DAY, 7, 0).toISOString(),
  end_time: zoned(DAY, 19, 0).toISOString(),
  apparatus_id: 'app-engine',
  apparatus_name: 'Engine 1',
  apparatus_type: 'engine',
  attendee_count: 3,
  call_count: 4,
  is_outreach: false,
  shift_officer_id: ME,
  shift_officer_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
};

const PROGRAM = 'Probationary Firefighter';
const TEMPLATE_ID = '6f1c2a4e-0b7d-4c55-9a3e-2d8f1b6c7e90';
const DEVON = { id: 'u-devon', name: 'Devon Marsh', scope: 'en-u-devon' };
const LENA = { id: 'u-lena', name: 'Lena Ortiz', scope: 'en-u-lena' };
const COMMENT = 'Repeat orders back to command.';

/** The form as the editor would save it; settle.py turns it into the snapshot served. */
const TEMPLATE_WRITE = {
  name: 'Firefighter Shift Evaluation',
  scale: [
    { value: 1, label: 'Unsatisfactory' },
    { value: 2, label: 'Needs improvement' },
    { value: 3, label: 'Meets expectations' },
    { value: 4, label: 'Exceeds expectations' },
  ],
  allow_not_applicable: true,
  not_applicable_label: 'Not Observed',
  comment_required_at_or_below: 2,
  header_fields: [],
  statistics: ['calls'],
  sections: [
    {
      key: 'sec-fireground',
      title: 'Fireground Skills',
      column_heading: 'Skill',
      items: [
        { key: 'it-scba', label: 'Donning gear and SCBA' },
        { key: 'it-hose', label: 'Hose line advancement' },
        { key: 'it-radio', label: 'Radio communications' },
        { key: 'it-ladder', label: 'Ladder raise' },
      ],
    },
  ],
  closing_comments_label: null,
};

const EXPECTED = {
  template_id: TEMPLATE_ID,
  header_values: {},
  statistics: { calls: 4 },
  responses: {
    'it-scba': { rating: 4, not_applicable: false, comment: null },
    'it-hose': { rating: 3, not_applicable: false, comment: null },
    'it-radio': { rating: 2, not_applicable: false, comment: COMMENT },
    'it-ladder': { rating: null, not_applicable: true, comment: null },
  },
  closing_comments: null,
  submit: true,
};

interface Settled {
  snapshot: Record<string, unknown> & { name: string };
  answers: { average_rating: number | null; rated_count: number; low_rating_count: number } & Record<string, unknown>;
}

/** settle.py: the served form and the submission's summary, from the backend's own code. */
function settleWithBackend(): Settled {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', ID, 'settle.py');
  const run = spawnSync(python, ['-I', script], {
    input: JSON.stringify({ template: TEMPLATE_WRITE, body: EXPECTED }),
    encoding: 'utf8',
    timeout: 120_000,
  });
  if (run.status !== 0) throw new Error(`settle.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Settled;
}

const crewMember = (id: string, name: string, position: string, program?: string) => ({
  user_id: id,
  user_name: name,
  position,
  has_active_enrollment: Boolean(program),
  ...(program ? { enrollment_id: `en-${id}`, program_name: program } : {}),
  has_existing_report: false,
  calls_responded: 4,
  calls_source: 'call_log',
});

const CREW = [
  crewMember(DEVON.id, DEVON.name, 'firefighter', PROGRAM),
  crewMember(LENA.id, LENA.name, 'firefighter', PROGRAM),
  crewMember('u-pat', 'Pat Delgado', 'driver'),
];

const occasion = {
  occasion: 'shift',
  shift_id: SHIFT.id,
  external_shift_id: null,
  shift_date: SHIFT.shift_date,
  shift_start: SHIFT.start_time,
  shift_end: SHIFT.end_time,
  unit_label: 'Engine 1',
  platoon: null,
};

const OFFICER_NAME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
const STAMP = zoned(zoneDay(0), 9, 30).toISOString();

function requirement(who: typeof DEVON, evaluation: Record<string, unknown> | null) {
  return {
    member_id: who.id,
    member_name: who.name,
    seat: null,
    scope_key: who.scope,
    program_names: [PROGRAM],
    required: true,
    template_options: [{ id: TEMPLATE_ID, name: TEMPLATE_WRITE.name }],
    evaluation,
  };
}

const LENA_DRAFT = {
  id: 'ev-lena',
  status: 'draft',
  average_rating: null,
  rated_count: 2,
  low_rating_count: 0,
  evaluator_name: OFFICER_NAME,
  submitted_at: null,
  updated_at: STAMP,
};

const state = {
  devon: null as Record<string, unknown> | null,
  submits: [] as Record<string, unknown>[],
  drafts: [] as Record<string, unknown>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const body = (request: Request) => request.postDataJSON() as Record<string, unknown>;
const path = (request: Request) => new URL(request.url()).pathname.replace(/^\/api\/v1/, '');

async function mock(page: Page, settled: Settled) {
  const at = (p: string) => (url: URL) => url.pathname === `/api/v1${p}`;
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/auth/me', (route) => json(route, OFFICER));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['scheduling', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/attention')) return json(route, { decides: false, pending: 0 });
    return json(route, { items: [], total: 0, skip: 0, limit: 1 });
  });
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, {
      report_review_required: false,
      rating_scale_type: 'stars',
      practical_skills_method: 'shift_signoffs',
      shift_reports_include_training: true,
    })
  );

  await page.route('**/api/v1/organization/settings', (route) =>
    json(route, {
      contact_info_visibility: { enabled: true, show_email: false, show_phone: false, show_mobile: false },
    })
  );
  // The Scheduling page's own reads.
  await page.route(at('/users'), (route) => json(route, []));
  await page.route('**/api/v1/scheduling/templates**', (route) => json(route, []));
  await page.route(at('/scheduling/apparatus'), (route) =>
    json(route, [{ id: 'app-engine', name: 'Engine 1', apparatus_type: 'engine', is_active: true, positions: [] }])
  );
  await page.route('**/api/v1/scheduling/shift-settings', (route) =>
    json(route, { settings: DEFAULT_SETTINGS, stored: true })
  );

  // The Shift Completion Report.
  await page.route('**/api/v1/training/shift-reports/flagged**', (route) => json(route, []));
  await page.route('**/api/v1/training/shift-reports/my-reports**', (route) => json(route, []));
  await page.route('**/api/v1/training/shift-reports/by-officer**', (route) => json(route, []));
  await page.route('**/api/v1/training/shift-reports/officer-analytics**', (route) => json(route, null));
  await page.route('**/api/v1/training/shift-reports/drafts**', (route) => json(route, []));
  await page.route(at('/scheduling/shifts'), (route) => json(route, { shifts: [SHIFT], total: 1, skip: 0, limit: 50 }));
  await page.route(at(`/scheduling/shifts/${SHIFT.id}`), (route) => json(route, SHIFT));
  await page.route(at(`/training/shift-reports/shift-crew/${SHIFT.id}`), (route) => json(route, CREW));
  await page.route(at(`/training/shift-evaluations/shifts/${SHIFT.id}`), (route) =>
    json(route, {
      ...occasion,
      requirements: [requirement(DEVON, state.devon), requirement(LENA, LENA_DRAFT)],
    })
  );

  // Devon's evaluation page.
  const form = {
    ...occasion,
    requirement: requirement(DEVON, null),
    template: settled.snapshot,
    template_id: TEMPLATE_ID,
    evaluation: null,
    prefill_statistics: { calls: 4 },
  };
  await page.route(at(`/training/shift-evaluations/shifts/${SHIFT.id}/members/${DEVON.id}/${DEVON.scope}`), (route) => {
    const request = route.request();
    if (request.method() !== 'PUT') return json(route, form);
    const sent = body(request);
    const submitted = sent.submit === true;
    (submitted ? state.submits : state.drafts).push(sent);
    const summary = submitted
      ? settled.answers
      : {
          average_rating: null,
          rated_count: Object.values((sent.responses ?? {}) as Record<string, { rating: number | null }>).filter(
            (a) => a.rating != null
          ).length,
          low_rating_count: 0,
        };
    const saved = {
      id: 'ev-devon',
      status: submitted ? 'submitted' : 'draft',
      average_rating: summary.average_rating,
      rated_count: summary.rated_count,
      low_rating_count: summary.low_rating_count,
      evaluator_name: OFFICER_NAME,
      submitted_at: submitted ? zoned(zoneDay(0), 10, 4).toISOString() : null,
      updated_at: zoned(zoneDay(0), 10, 4).toISOString(),
    };
    state.devon = saved;
    return json(route, {
      ...saved,
      member_id: DEVON.id,
      member_name: DEVON.name,
      evaluator_id: ME,
      ...occasion,
      preceptor_name: null,
      via_preceptor_link: false,
      link_created_by_member: false,
      scope_key: DEVON.scope,
      program_names: [PROGRAM],
      template_id: TEMPLATE_ID,
      template_version: 1,
      template: settled.snapshot,
      header_values: sent.header_values ?? {},
      statistics: sent.statistics ?? {},
      responses: sent.responses ?? {},
      closing_comments: null,
    });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  const settled = settleWithBackend();
  // The summary the line reads: (4 + 3 + 2) / 3, one rating at the threshold.
  expect(settled.answers).toMatchObject({ average_rating: 3, rated_count: 3, low_rating_count: 1 });

  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') state.writes.push(`${r.method()} ${path(r)}`);
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(0), 10, 0));
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, settled);
  await page.goto(`/scheduling?tab=shift-reports&shift=${SHIFT.id}&view=create`);
  await settle(page);

  const main = page.getByRole('main');
  const start = main.getByRole('link', { name: `Start evaluation for ${DEVON.name}` });
  await start.waitFor();
  const devonLine = main
    .locator('div')
    .filter({ has: page.getByRole('link', { name: `Start evaluation for ${DEVON.name}` }) })
    .last();
  const lenaLink = main.getByRole('link', { name: `Continue evaluation for ${LENA.name}` });
  // Start on the crew: above it, the report's date and hours are the ones a
  // stale local draft restored (see the production note), not the shift's.
  await centre(page, main.getByText(/^Crew Members/).first());

  const rating = (item: string, value: string) =>
    main.getByRole('radiogroup', { name: `${item} rating` }).getByRole('radio', { name: value });

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1400);
    });

    await shot('status', async () => {
      await centre(page, start);
      await expect(devonLine).toContainText('Firefighter Shift Evaluation');
      await expect(devonLine).toContainText('Not started');
      await expect(devonLine).toContainText('Required before close-out');
      await expect(lenaLink).toBeVisible();
      await expect(main.getByText('2 rated so far')).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot('open', async () => {
      await tap(page, start);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${TEMPLATE_WRITE.name} — ${DEVON.name}`);
      await expect(main.getByText(new RegExp(`7:00 AM–7:00 PM · Engine 1 · ${PROGRAM}$`))).toBeVisible();
      await expect(main.getByText('Not saved yet', { exact: true })).toBeVisible();
      // Prefilled from the shift's call log (`_prefill_statistics`).
      const calls = main.getByRole('textbox', { name: 'Number of Calls' });
      await expect(calls).toHaveValue('4');
      await page.waitForTimeout(2200);
      await centre(page, calls);
    });

    await shot('rate', async () => {
      const scba = rating('Donning gear and SCBA', '4 – Exceeds expectations');
      await centre(page, main.getByRole('heading', { name: 'Fireground Skills' }));
      await tap(page, scba);
      await expect(scba).toHaveAttribute('aria-checked', 'true');
      const hose = rating('Hose line advancement', '3 – Meets expectations');
      await tap(page, hose);
      await expect(hose).toHaveAttribute('aria-checked', 'true');
    });

    await shot('low', async () => {
      const radio = rating('Radio communications', '2 – Needs improvement');
      await centre(page, radio);
      await tap(page, radio);
      const comment = main.getByRole('textbox', { name: /^Comment \*/ });
      await comment.waitFor();
      await expect(main.getByText('— required for a rating of 2 or lower')).toBeVisible();
      await tap(page, comment);
      await comment.pressSequentially(COMMENT, { delay: 25 });
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
    });

    await shot('na', async () => {
      const na = rating('Ladder raise', 'N/A – Not Observed');
      await centre(page, na);
      await tap(page, na);
      await expect(na).toHaveAttribute('aria-checked', 'true');
      await page.waitForTimeout(500);
    });

    await shot('submit', async () => {
      await tap(page, page.getByRole('button', { name: 'Submit evaluation' }));
      await page.getByRole('status').filter({ hasText: 'Evaluation submitted' }).first().waitFor();
      expect(state.submits).toEqual([EXPECTED]);
      const view = main.getByRole('link', { name: `View / edit for ${DEVON.name}` });
      await view.waitFor();
      await centre(page, view);
      await settle(page);
    });

    await shot('done', async () => {
      const view = main.getByRole('link', { name: `View / edit for ${DEVON.name}` });
      await centre(page, view);
      const line = main
        .locator('div')
        .filter({ has: page.getByRole('link', { name: `View / edit for ${DEVON.name}` }) })
        .last();
      await expect(line).toContainText('Submitted');
      await expect(line).toContainText('Average 3.0 · 1 low rating');
      await page.waitForTimeout(800);
    });
  });

  // Any autosaved draft is the submission so far, unsubmitted.
  for (const draft of state.drafts) {
    expect(draft).toMatchObject({ template_id: TEMPLATE_ID, header_values: {}, closing_comments: null, submit: false });
    for (const [key, answer] of Object.entries(draft.responses as Record<string, Record<string, unknown>>)) {
      expect(EXPECTED.responses).toHaveProperty(key);
      const rated = answer.rating ?? null;
      const want = EXPECTED.responses[key as keyof typeof EXPECTED.responses];
      expect(rated === null || rated === want.rating).toBe(true);
    }
  }
  const put = `PUT /training/shift-evaluations/shifts/${SHIFT.id}/members/${DEVON.id}/${DEVON.scope}`;
  expect(state.writes).toEqual([...state.drafts.map(() => put), put]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
