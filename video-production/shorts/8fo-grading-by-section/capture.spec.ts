import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { createInterface, type Interface } from 'node:readline';

import { expect, test, type Page, type Route } from '@playwright/test';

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
 * Short 8FO — "Graded by Section", on a phone, as the evaluator writing a
 * member's annual review.
 *
 * The form is graded by section: Operational performance weighs 60% of the
 * overall and Professionalism 40%, each with two rated items sharing it
 * equally. Lee Navarro's draft for Sam Whitlock rates every item Meets
 * expectations, which reads 3.0 of 5 — Meets expectations, not failing.
 * Rating Fireground skills Exceeds moves the section to 3.5, which reads
 * Exceeds: the grade is read from the score as shown. Your grade then shows
 * "Exceeds expectations (calculated)"; picking Exceeds by name keeps it, with
 * the note that it needs no reason while it matches. Rating Fireground skills
 * Meets again moves the calculated grade back to Meets, the kept Exceeds now
 * differs, and the reason box appears. The overall counts the regraded section
 * at 4 — 0.6 × 4 + 0.4 × 3 = 3.6, Exceeds. Save draft sends the draft, which
 * the capture checks is exactly the ratings, the section grade and its reason.
 *
 * Every grade on screen is the backend's: section_grades.py answers
 * POST /evaluations/grades with `grade_content`, as the endpoint does, and
 * computes the detail's `grades` the same way. It also validates the form, the
 * served details as EvaluationDetail and the saved body as PartWrite with the
 * save's and the submit's checks. The only write allowed is that one PUT, and
 * every GET the signIn fixtures' catch-all answers with `{}` fails the
 * capture. Every name is invented.
 */

const SHORT = '8fo-grading-by-section';
const PERMISSIONS = [...TEST_USER.permissions, 'evaluations.conduct'];
const VIEWER = { ...TEST_USER, first_name: 'Lee', last_name: 'Navarro', full_name: 'Lee Navarro' };

const YEAR = String(zoneDay(0).getUTCFullYear());
const NEXT = String(zoneDay(0).getUTCFullYear() + 1);

const MEMBER = { id: 'u-whitlock', name: 'Sam Whitlock' };
const EVALUATOR = { id: TEST_USER.id, name: 'Lee Navarro' };
const ID = `ev-${YEAR}-whitlock`;
const REASON = 'Ran the crew at the Birch Lane drill and coached two new members.';

const LEVELS = [
  { value: 1, label: 'Unsatisfactory' },
  { value: 2, label: 'Needs improvement' },
  { value: 3, label: 'Meets expectations' },
  { value: 4, label: 'Exceeds expectations' },
  { value: 5, label: 'Outstanding' },
];
// Every level of a published labeled scale describes its behavior.
const ANCHORS = [
  'Well below the standard',
  'Sometimes below the standard',
  'Meets the standard',
  'Often above the standard',
  'Well above the standard',
];
const scale = (key: string, label: string) => ({
  key,
  label,
  tool: 'labeled_scale',
  levels: LEVELS.map((l, i) => ({ ...l, anchor: ANCHORS[i] ?? '' })),
  comment: 'none',
  weight: 50,
});

const FORM = {
  overall_mode: 'sectioned',
  sections: [
    {
      key: 'operational',
      title: 'Operational performance',
      weight: 60,
      items: [scale('fireground', 'Fireground skills'), scale('equipment', 'Equipment care')],
    },
    {
      key: 'professionalism',
      title: 'Professionalism',
      weight: 40,
      items: [scale('teamwork', 'Teamwork'), scale('attendance', 'Attendance')],
    },
  ],
};

type Answer = { rating: number; na?: boolean };
type Content = { answers: Record<string, Answer>; section_grades?: Record<string, { level: number; reason: string }> };
const DRAFT: Content = {
  answers: {
    fireground: { rating: 3 },
    equipment: { rating: 3 },
    teamwork: { rating: 3 },
    attendance: { rating: 3 },
  },
};
// A tap on a level sends `na: false` with it (EvaluationForm's radio).
const SAVED: Content = {
  answers: { ...DRAFT.answers, fireground: { rating: 3, na: false } },
  section_grades: { operational: { level: 4, reason: REASON } },
};

/**
 * The backend's grading, kept running so each request answers at once.
 * section_grades.py imports the backend, so it needs an interpreter with the
 * backend's packages (VIDEO_BACKEND_PYTHON, else python3). If it exits, every
 * pending answer is refused with what it printed.
 */
class Backend {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly lines: Interface;
  private readonly waiting: { resolve: (line: string) => void; reject: (error: Error) => void }[] = [];
  private failure: Error | null = null;
  private stderr = '';
  readonly ready: Promise<string>;

  constructor() {
    const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
    this.child = spawn(python, ['-I', join(VIDEO_ROOT, 'shorts', SHORT, 'section_grades.py')]);
    this.child.stderr.on('data', (chunk: Buffer) => {
      this.stderr = (this.stderr + chunk.toString()).slice(-3000);
    });
    this.lines = createInterface({ input: this.child.stdout });
    this.ready = this.next();
    this.lines.on('line', (line) => this.waiting.shift()?.resolve(line));
    const fail = (why: string) => {
      this.failure = new Error(
        `section_grades.py ${why}. Set VIDEO_BACKEND_PYTHON to a backend Python.\n${this.stderr}`
      );
      for (const pending of this.waiting.splice(0)) pending.reject(this.failure);
    };
    this.child.on('error', (error) => fail(`could not start ${python}: ${error.message}`));
    this.child.on('exit', (code, signal) => fail(`exited (${signal ?? `code ${code}`})`));
  }

  private next(): Promise<string> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => this.waiting.push({ resolve, reject }));
  }

  raw(...request: unknown[]): Promise<string> {
    const answer = this.next();
    this.child.stdin.write(`${JSON.stringify(request)}\n`);
    return answer;
  }

  async ask<T>(...request: unknown[]): Promise<T> {
    return JSON.parse(await this.raw(...request)) as T;
  }

  stop(): void {
    this.child.removeAllListeners('exit');
    this.lines.close();
    this.child.kill();
  }
}

const state = {
  served: [] as [string, unknown][],
  saved: [] as unknown[],
  graded: 0,
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page, backend: Backend) {
  const form = await backend.ask<{ definition: unknown; problems: string[] }>('form', FORM, DRAFT);
  expect(form.problems).toEqual([]);
  const definition = form.definition;
  let evaluator: Content = DRAFT;

  const detail = async () => ({
    id: ID,
    member: MEMBER,
    evaluator: EVALUATOR,
    period_id: `per-${YEAR}`,
    period_name: `${YEAR} annual reviews`,
    period_start: `${YEAR}-01-01`,
    period_end: `${YEAR}-12-31`,
    template_name: 'Annual Member Evaluation',
    kind: 'annual',
    status: 'in_progress',
    current_step: 'evaluator',
    current_step_due: `${NEXT}-01-31`,
    created_at: `${YEAR}-11-02T15:00:00Z`,
    coverage_start: `${YEAR}-01-01`,
    coverage_end: `${YEAR}-12-31`,
    excluded_ranges: [],
    includes_officer_sections: false,
    definition,
    overall_levels: LEVELS,
    steps: [
      {
        key: 'evaluator',
        type: 'evaluator',
        label: 'Evaluator',
        order: 0,
        status: 'open',
        due_date: `${NEXT}-01-31`,
        completed_at: null,
        assignee: null,
      },
      {
        key: 'member_ack',
        type: 'member_acknowledgement',
        label: 'Member acknowledgement',
        order: 1,
        status: 'pending',
        due_date: `${NEXT}-02-28`,
        completed_at: null,
        assignee: null,
      },
    ],
    data: {},
    sources: [],
    suggested_scores: {},
    suggested_ranges: {},
    scoring_bands: {},
    data_taken_at: `${YEAR}-11-02T15:00:00Z`,
    parts: [
      {
        kind: 'evaluator',
        status: 'draft',
        content: evaluator,
        submitted_at: null,
        updated_at: `${YEAR}-12-16T18:00:00Z`,
      },
    ],
    weighted_overall: null,
    // As the service does: grade_content on the evaluator's stored part.
    grades: await backend.ask('grades', { definition, content: evaluator }),
    signatures: [],
    document_available: false,
    revision: 1,
    amendments: [],
    response_due: null,
    response_document_available: false,
    calibration_flags: [],
    previous_review: null,
    goals_under_review: null,
    viewer: {
      is_member: false,
      is_evaluator: true,
      reads_content: true,
      can_edit_self_evaluation: false,
      can_edit_evaluation: true,
      can_refresh_data: false,
      can_calibrate: false,
      can_sign: null,
      can_delete: false,
      can_amend: false,
      can_assign_steps: false,
      can_respond: false,
    },
  });

  const serve = async (route: Route) => {
    const body = await detail();
    state.served.push(['EvaluationDetail', body]);
    return json(route, body);
  };

  await page.route('**/api/v1/auth/me', (route) => json(route, { ...VIEWER, permissions: PERMISSIONS }));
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
  await page.route('**/api/v1/evaluations**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
    if (req.method() === 'POST' && path === '/evaluations/grades') {
      state.graded += 1;
      const body = await backend.raw('grades', req.postDataJSON());
      return route.fulfill({ status: 200, contentType: 'application/json', body });
    }
    if (req.method() === 'PUT' && path === `/evaluations/${ID}/parts/evaluator`) {
      const body = req.postDataJSON() as { content: Content };
      state.saved.push(body);
      evaluator = body.content;
      return serve(route);
    }
    if (req.method() !== 'GET') {
      state.writes.push(`${req.method()} ${path}`);
      return json(route, { detail: 'unexpected' }, 405);
    }
    if (path === '/evaluations/attention') return json(route, { mine: 1, overdue: 0 });
    if (path === `/evaluations/${ID}`) return serve(route);
    return json(route, { detail: 'Not found' }, 404);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${SHORT}`, async ({ page }) => {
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
    const url = r.url();
    if (
      url.includes('/api/v1/') &&
      r.method() !== 'GET' &&
      !url.includes(`/evaluations/${ID}/parts/evaluator`) &&
      !url.includes('/evaluations/grades')
    ) {
      state.writes.push(`${r.method()} ${new URL(url).pathname}`);
    }
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const backend = new Backend();
  try {
    expect(await backend.ready).toBe('"ready"');
    await prepare(page);
    await signIn(page, { permissions: PERMISSIONS });
    await mock(page, backend);

    const main = page.getByRole('main');
    const operational = main.getByRole('region', { name: 'Operational performance' });
    const overall = main.getByRole('region', { name: 'Overall grade' });
    const sectionLine = operational.locator('p', { hasText: /^Section grade:/ });
    const overallLine = overall.locator('p', { hasText: /^Overall grade:/ });
    const yourGrade = operational.getByLabel('Your grade');
    const kept = operational.getByText(/^You chose Exceeds expectations\./);
    const reason = operational.getByLabel(
      'Why is this Exceeds expectations rather than Meets expectations? (required)'
    );
    const level = (item: string, label: string) =>
      main
        .getByRole('radiogroup', { name: `${item} rating` })
        .locator('label')
        .filter({ hasText: new RegExp(`^${label}`) });

    await page.goto(`/reports/evaluations/${ID}`);
    await expect(main.getByRole('heading', { level: 1, name: MEMBER.name })).toBeVisible();
    await expect(main.getByRole('heading', { name: 'Your evaluation' })).toBeVisible();
    await expect(sectionLine).toHaveText('Section grade: 3.0 of 5 — Meets expectations');
    await expect(overallLine).toHaveText('Overall grade: 3.0 of 5 — Meets expectations');
    await settle(page);

    await recordShots(page, SHORT, async (shot) => {
      await shot('hook', async () => {
        await centre(page, sectionLine);
        await page.waitForTimeout(2500);
      });

      await shot('raise', async () => {
        await centre(page, main.getByRole('radiogroup', { name: 'Fireground skills rating' }));
        await tap(page, level('Fireground skills', 'Exceeds expectations'));
        await expect(main.getByText('Unsaved changes')).toBeVisible();
        await expect(sectionLine).toHaveText('Section grade: 3.5 of 5 — Exceeds expectations');
        await centre(page, sectionLine);
        await page.waitForTimeout(1500);
      });

      await shot('list', async () => {
        await expect(yourGrade.locator('option:checked')).toHaveText('Exceeds expectations (calculated)');
        await centre(page, yourGrade);
        await page.waitForTimeout(1800);
        await choose(page, yourGrade, '4');
        await expect(kept).toHaveText(
          'You chose Exceeds expectations. It stays Exceeds expectations if later ratings change the calculated grade, and you will then be asked why.'
        );
        await expect(reason).toHaveCount(0);
        await centre(page, kept);
        await page.waitForTimeout(1500);
      });

      await shot('moved', async () => {
        await centre(page, main.getByRole('radiogroup', { name: 'Fireground skills rating' }));
        await tap(page, level('Fireground skills', 'Meets expectations'));
        await expect(sectionLine).toHaveText('Section grade: 3.0 of 5 — Meets expectations');
        await expect(yourGrade.locator('option:checked')).toHaveText('Exceeds expectations');
        await expect(reason).toBeVisible();
        await centre(page, reason);
        await tap(page, reason);
        await reason.pressSequentially(REASON, { delay: 25 });
        await page.waitForTimeout(800);
      });

      await shot('overall', async () => {
        await expect(overallLine).toHaveText('Overall grade: 3.6 of 5 — Exceeds expectations');
        await centre(page, overallLine);
        await page.waitForTimeout(2500);
      });

      await shot('save', async () => {
        await tap(page, main.getByRole('button', { name: 'Save draft' }));
        await expect(page.getByText('Saved', { exact: true })).toBeVisible();
        await expect(main.getByText('All changes saved')).toBeVisible();
        await expect(reason).toHaveValue(REASON);
        await centre(page, operational.getByText('Your grade', { exact: true }));
        await page.waitForTimeout(2000);
      });
    });

    // The one write: the draft as revised, the section grade and its reason.
    expect(state.saved).toEqual([{ content: SAVED }]);
    expect(state.graded).toBeGreaterThan(0);
    const checked = await backend.ask<{ problems: string[] }>('check', FORM, [
      ...state.served,
      ...state.saved.map((body) => ['PartWrite', body]),
    ]);
    expect(checked.problems).toEqual([]);
    expect(state.writes).toEqual([]);
    await expect(page.locator('body')).not.toContainText(DEV_SERVER);
    expect([...state.unmocked]).toEqual([]);
  } finally {
    backend.stop();
  }
});
