import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { createInterface, type Interface } from 'node:readline';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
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
} from '../../lib/recorder';

/**
 * Fire Chief guide, Chapter 4 — member performance evaluations from the
 * Chief's side, on a landscape tablet.
 *
 * All evaluations, as a holder of evaluations.manage and view_all: Draft a
 * review period for this year (preview, one member left out for serving no
 * full month, the Chief's own row given an evaluator, then drafted; the POST
 * is asserted). One drafted review the Chief evaluates: the member's figures,
 * the suggested rating and the item's whole scale with the member's range in
 * bold; a rating that departs from the suggestion asks for a reason, and the
 * saved draft is asserted. Then last year's period: Period results, Grades by
 * evaluator and Export CSV (the request is asserted).
 *
 * The figures are invented; everything worked out from them is the
 * backend's own code, run by `backend.py`: the snapshot (suggested scores,
 * the range each fell in, every range of each scoring rule), the grades,
 * last year's review summary and the goals it set. Every body served is
 * checked against the response schema it stands in for. The list, the
 * export and the grade spread follow `list_evaluations`, `period_results_csv`
 * and `grade_spread`: the caller's own evaluation is left out of all three.
 */

const SCREEN = { width: 1180, height: 820 };
const PERMISSIONS = [
  ...TEST_USER.permissions,
  'evaluations.manage',
  'evaluations.view_all',
  'evaluations.conduct',
  'evaluations.delete',
];
const GUIDE = __dirname;
const ROOT = join(GUIDE, '..', '..', '..');

const YEAR = zoneDay(0).getUTCFullYear();
const NOW = new Date().toISOString();
const LAST_DRAFTED = `${String(YEAR - 1)}-12-02T15:00:00Z`;

interface Person {
  id: string;
  name: string;
}
const person = (id: string, name: string): Person => ({ id, name });
const CHIEF = person(TEST_USER.id, `${TEST_USER.first_name} ${TEST_USER.last_name}`);
const DEPUTY = person('u-vance', 'Robin Vance');
const HALE = person('u-hale', 'Jordan Hale');
const MORGAN = person('u-cmorgan', 'Casey Morgan');
const NEWEST = person('u-quinn', 'Taylor Quinn');

/** Each current member and the evaluator drafting would give them. */
const ROSTER: { member: Person; evaluator: Person | null }[] = [
  { member: person('u-brooks', 'Avery Brooks'), evaluator: HALE },
  { member: HALE, evaluator: CHIEF },
  { member: MORGAN, evaluator: CHIEF },
  { member: person('u-ortiz', 'Sam Ortiz'), evaluator: MORGAN },
  { member: person('u-park', 'Riley Park'), evaluator: HALE },
  { member: NEWEST, evaluator: null },
  { member: person('u-reyes', 'Morgan Reyes'), evaluator: MORGAN },
  { member: person('u-smiley', 'Dana Smiley'), evaluator: MORGAN },
  { member: person('u-smithers', 'Kara Smithers'), evaluator: HALE },
  // The drafter's own default would be the drafter, so nobody qualifies.
  { member: CHIEF, evaluator: null },
  { member: DEPUTY, evaluator: CHIEF },
];
const CONDUCTORS = [CHIEF, DEPUTY, HALE, MORGAN];
const NO_FULL_MONTH = 'Served no full month of the period.';

/** Last year's grades, as finalized. Jordan Hale's comes from the backend. */
const LAST_YEAR: Record<string, string> = {
  'u-brooks': 'Outstanding',
  'u-park': 'Outstanding',
  'u-smithers': 'Outstanding',
  'u-ortiz': 'Meets expectations',
  'u-reyes': 'Needs improvement',
  'u-smiley': 'Exceeds expectations',
  'u-cmorgan': 'Meets expectations',
  'u-vance': 'Exceeds expectations',
};

const PERIOD = {
  id: 'per-this',
  name: `${String(YEAR)} annual reviews`,
  start_date: `${String(YEAR)}-01-01`,
  end_date: `${String(YEAR)}-12-31`,
};
const LAST_PERIOD = {
  id: 'per-last',
  name: `${String(YEAR - 1)} annual reviews`,
  start_date: `${String(YEAR - 1)}-01-01`,
  end_date: `${String(YEAR - 1)}-12-31`,
};
const TEMPLATE = { id: 'tpl-annual', name: 'Annual Member Evaluation' };
const after = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return dayKey(d);
};

/** Jordan Hale's figures over this year, as the data sources store them. */
const HALE_VALUES = {
  'training.hours': {
    available: true,
    value: 30.5,
    breakdown: '14 training records: Fire Suppression 12 h; Emergency Medical 10.5 h; Hazardous Materials 8 h',
  },
  'training.requirements_met_pct': { available: true, value: 91.7, met: 11, total: 12 },
  'certifications.current': {
    available: true,
    value: [
      { label: 'Firefighter II', expires_on: null },
      { label: 'Fire Officer I', expires_on: null },
      { label: 'EMT-Basic', expires_on: `${String(YEAR + 1)}-06-30` },
    ],
  },
  'shifts.hours': { available: true, value: 412.5, external_hours: 0, breakdown: '35 shifts' },
  'events.meeting_attendance_pct': { available: true, value: 83.3, attended: 10, held: 12 },
};

const REASON = 'Ran the spring driver training course for our four newest members.';

/** Last year's evaluator part of Jordan Hale's review, for the backend to summarise. */
const lastYearContent = (rated: string[]) => ({
  answers: {
    ...Object.fromEntries(rated.map((key) => [key, { rating: 4 }])),
    goals: {
      goals: [
        { id: 'goal-1', text: 'Earn Fire Officer I.', target_date: `${String(YEAR)}-06-30` },
        { id: 'goal-2', text: 'Mentor one probationary member through their first year.', target_date: null },
      ],
    },
  },
});

/**
 * The backend's evaluation code, kept running so each answer is immediate.
 * `backend.py` imports the backend, so it needs an interpreter with the
 * backend's packages: `VIDEO_BACKEND_PYTHON` names one, else `python3`.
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
    this.child = spawn(python, [join(GUIDE, 'backend.py')], {
      cwd: ROOT,
      env: { ...process.env, PYTHONPATH: join(ROOT, 'backend') },
    });
    this.child.stderr.on('data', (chunk: Buffer) => {
      this.stderr = (this.stderr + chunk.toString()).slice(-2000);
    });
    this.lines = createInterface({ input: this.child.stdout });
    this.ready = this.next();
    this.lines.on('line', (line) => this.waiting.shift()?.resolve(line));
    const fail = (why: string) => {
      this.failure = new Error(
        `backend.py ${why}. It needs the backend's Python packages: set VIDEO_BACKEND_PYTHON ` +
          `to an interpreter that has them.\n${this.stderr}`
      );
      for (const pending of this.waiting.splice(0)) pending.reject(this.failure);
    };
    this.child.on('error', (error) => fail(`could not start ${python}: ${error.message}`));
    this.child.on('exit', (code, signal) => fail(`exited (${signal ?? `code ${String(code)}`})`));
  }

  private next(): Promise<string> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => this.waiting.push({ resolve, reject }));
  }

  async ask<T>(request: Record<string, unknown>): Promise<T> {
    const answer = this.next();
    this.child.stdin.write(`${JSON.stringify(request)}\n`);
    return JSON.parse(await answer) as T;
  }

  stop(): void {
    this.child.removeAllListeners('exit');
    this.lines.close();
    this.child.kill();
  }
}

interface Form {
  name: string;
  definition: { sections: { key: string; items: { key: string; tool: string }[] }[] };
  workflow: { steps: { key: string; type: string; label: string; due_days: number }[] };
  overall_levels: { value: number; label: string }[];
  sources: { key: string }[];
}

interface Snapshot {
  taken_at: string;
  values: Record<string, unknown>;
  suggested_scores: Record<string, number>;
  suggested_ranges: Record<string, string>;
  scoring_bands: Record<string, { score: number; range: string; matched: boolean }[]>;
}

interface Graded {
  grades: unknown;
  weighted_overall: number | null;
}

interface Previous {
  review: { overall: string | null } & Record<string, unknown>;
  goals: Record<string, unknown>[];
}

interface Content {
  answers: Record<string, Record<string, unknown>>;
}

interface State {
  drafted: boolean;
  bulkBody: unknown;
  saved: Content | null;
  exports: string[];
  writes: string[];
  problems: string[];
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function mock(page: Page, state: State, backend: Backend) {
  const form = await backend.ask<Form>({ op: 'form' });
  const rated = form.definition.sections.flatMap((s) =>
    s.items.filter((i) => i.tool === 'labeled_scale').map((i) => i.key)
  );
  const snapshot = await backend.ask<Snapshot>({
    op: 'snapshot',
    definition: form.definition,
    start: PERIOD.start_date,
    end: PERIOD.end_date,
    values: HALE_VALUES,
  });
  const previous = await backend.ask<Previous>({
    op: 'previous',
    definition: form.definition,
    content: lastYearContent(rated),
    view: {
      id: 'ev-last-u-hale',
      period_name: LAST_PERIOD.name,
      period_start: LAST_PERIOD.start_date,
      period_end: LAST_PERIOD.end_date,
    },
  });
  const haleLastYear = previous.review.overall;
  if (!haleLastYear) throw new Error('the backend gave last year’s review no overall grade');

  // The caller's own evaluation is left out of the list, the export and the spread.
  const listed = ROSTER.filter((r) => r.member.id !== CHIEF.id);
  const lastYearRows = listed
    .filter((r) => r.member.id !== NEWEST.id)
    .map((r) => ({
      id: `ev-last-${r.member.id}`,
      member: r.member,
      evaluator: r.evaluator,
      period_id: LAST_PERIOD.id,
      period_name: LAST_PERIOD.name,
      period_start: LAST_PERIOD.start_date,
      period_end: LAST_PERIOD.end_date,
      template_name: TEMPLATE.name,
      kind: 'annual',
      status: 'finalized',
      current_step: null,
      current_step_due: null,
      created_at: LAST_DRAFTED,
      overall_grade: r.member.id === HALE.id ? haleLastYear : (LAST_YEAR[r.member.id] ?? null),
    }));
  const selfStep = form.workflow.steps[0];
  const thisYearRows = () =>
    listed
      .filter((r) => r.member.id !== NEWEST.id)
      .map((r) => ({
        id: `ev-this-${r.member.id}`,
        member: r.member,
        evaluator: r.evaluator,
        period_id: PERIOD.id,
        period_name: PERIOD.name,
        period_start: PERIOD.start_date,
        period_end: PERIOD.end_date,
        template_name: TEMPLATE.name,
        kind: 'annual',
        status: 'in_progress',
        current_step: selfStep?.label ?? null,
        current_step_due: after(PERIOD.end_date, selfStep?.due_days ?? 0),
        created_at: NOW,
        overall_grade: null,
      }));
  const rows = () => [...(state.drafted ? thisYearRows() : []), ...lastYearRows];

  const preview = {
    period: PERIOD,
    kind: 'annual',
    rows: ROSTER.map((r) =>
      r.member.id === NEWEST.id
        ? { member: r.member, template: TEMPLATE, skip_reason: NO_FULL_MONTH }
        : { member: r.member, template: TEMPLATE, evaluator: r.evaluator }
    ),
    evaluators: CONDUCTORS,
  };

  const detail = async () => {
    const content = state.saved;
    const graded = content
      ? await backend.ask<Graded>({ op: 'grade', definition: form.definition, content })
      : { grades: null, weighted_overall: null };
    return {
      id: `ev-this-${HALE.id}`,
      member: HALE,
      evaluator: CHIEF,
      period_id: PERIOD.id,
      period_name: PERIOD.name,
      period_start: PERIOD.start_date,
      period_end: PERIOD.end_date,
      template_name: TEMPLATE.name,
      kind: 'annual',
      status: 'in_progress',
      current_step: selfStep?.label ?? null,
      current_step_due: after(PERIOD.end_date, selfStep?.due_days ?? 0),
      created_at: NOW,
      coverage_start: PERIOD.start_date,
      coverage_end: PERIOD.end_date,
      excluded_ranges: [],
      includes_officer_sections: false,
      definition: form.definition,
      overall_levels: form.overall_levels,
      steps: form.workflow.steps.map((step, order) => ({
        key: step.key,
        type: step.type,
        label: step.label,
        order,
        status: step.type === 'self_evaluation' || step.type === 'evaluator' ? 'open' : 'pending',
        due_date: after(PERIOD.end_date, step.due_days),
        completed_at: null,
        assignee: null,
      })),
      data: snapshot.values,
      sources: form.sources.filter((s) => s.key in snapshot.values),
      suggested_scores: snapshot.suggested_scores,
      suggested_ranges: snapshot.suggested_ranges,
      scoring_bands: snapshot.scoring_bands,
      data_taken_at: snapshot.taken_at,
      parts: content ? [{ kind: 'evaluator', status: 'draft', content, submitted_at: null, updated_at: NOW }] : [],
      weighted_overall: graded.weighted_overall,
      grades: graded.grades,
      signatures: [],
      document_available: false,
      revision: 1,
      amendments: [],
      response_due: null,
      response_document_available: false,
      calibration_flags: [],
      previous_review: previous.review,
      goals_under_review: {
        evaluation_id: `ev-last-${HALE.id}`,
        period_name: LAST_PERIOD.name,
        period_start: LAST_PERIOD.start_date,
        period_end: LAST_PERIOD.end_date,
        goals: previous.goals,
      },
      viewer: {
        is_member: false,
        is_evaluator: true,
        can_edit_self_evaluation: false,
        can_edit_evaluation: true,
        can_refresh_data: true,
        can_calibrate: false,
        can_sign: null,
        can_delete: true,
        can_amend: false,
        can_assign_steps: true,
        can_respond: false,
      },
    };
  };

  const spread = (periodId: string) => {
    const labels = form.overall_levels.map((l) => l.label);
    const tally = () => ({ counts: labels.map(() => 0), other: 0, total: 0 });
    const department = tally();
    const byEvaluator = new Map<string, { evaluator_id: string | null; name: string } & ReturnType<typeof tally>>();
    for (const row of rows().filter((r) => r.period_id === periodId && r.status === 'finalized')) {
      const evaluator = row.evaluator ?? { id: '', name: 'No evaluator' };
      const entry = byEvaluator.get(evaluator.id) ?? {
        evaluator_id: evaluator.id || null,
        name: evaluator.name,
        ...tally(),
      };
      byEvaluator.set(evaluator.id, entry);
      for (const counted of [entry, department]) {
        counted.total += 1;
        const index = labels.indexOf(row.overall_grade ?? '');
        if (index === -1) counted.other += 1;
        else counted.counts[index] = (counted.counts[index] ?? 0) + 1;
      }
    }
    return {
      levels: labels,
      evaluators: [...byEvaluator.values()].sort((a, b) => a.name.localeCompare(b.name)),
      department,
    };
  };

  // The columns and order of `period_results_csv`.
  const csv = (periodId: string) => {
    const quote = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const lines = [['Member', 'Form', 'Evaluator', 'Status', 'Waiting on', 'Overall grade']];
    for (const row of rows()
      .filter((r) => r.period_id === periodId)
      .sort((a, b) => a.member.name.toLowerCase().localeCompare(b.member.name.toLowerCase()))) {
      lines.push([
        row.member.name,
        row.template_name,
        row.evaluator?.name ?? '',
        row.status === 'finalized' ? 'Finalized' : 'In progress',
        row.current_step ?? '',
        row.overall_grade ?? '',
      ]);
    }
    return lines.map((l) => l.map(quote).join(',')).join('\r\n') + '\r\n';
  };

  const serve = async (route: Route, schema: string, body: unknown, status = 200) => {
    const checked = await backend.ask<{ problems: string[] }>({ op: 'check', schema, body });
    for (const problem of checked.problems) state.problems.push(`${schema}: ${problem}`);
    return json(route, body, status);
  };

  await page.route('**/api/v1/evaluations**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^.*\/api\/v1/, '');
    const method = request.method();
    if (method === 'GET') {
      if (path === '/evaluations') return serve(route, 'EvaluationSummary[]', rows());
      if (path === '/evaluations/attention') return serve(route, 'AttentionCounts', { mine: 0, overdue: 0 });
      if (path === '/evaluations/removed') return serve(route, 'EvaluationDeletionRecordResponse[]', []);
      if (path === '/evaluations/draft-options')
        return serve(route, 'DraftOptions', {
          members: ROSTER.map((r) => r.member),
          evaluators: CONDUCTORS,
          periods: [PERIOD],
          templates: [{ ...TEMPLATE, kind: 'annual' }],
        });
      if (path === '/evaluations/bulk-preview') {
        expect(url.searchParams.get('period_id')).toBe(PERIOD.id);
        expect(url.searchParams.get('kind')).toBe('annual');
        return serve(route, 'BulkDraftPreview', preview);
      }
      if (path === `/evaluations/ev-this-${HALE.id}`) return serve(route, 'EvaluationDetail', await detail());
      if (path === `/evaluations/ev-this-${HALE.id}/history`)
        return serve(route, 'ReviewHistoryEntry[]', [
          {
            evaluation_id: `ev-last-${HALE.id}`,
            template_name: TEMPLATE.name,
            period_name: LAST_PERIOD.name,
            period_start: LAST_PERIOD.start_date,
            period_end: LAST_PERIOD.end_date,
            overall: haleLastYear,
          },
        ]);
      if (path === '/evaluations/grade-spread')
        return serve(route, 'GradeSpread', spread(url.searchParams.get('period_id') ?? ''));
      if (path === '/evaluations/export') {
        const periodId = url.searchParams.get('period_id') ?? '';
        state.exports.push(periodId);
        return route.fulfill({ status: 200, contentType: 'text/csv; charset=utf-8', body: csv(periodId) });
      }
      return route.fulfill({ status: 404, body: '' });
    }
    if (method === 'POST' && path === '/evaluations/bulk') {
      state.bulkBody = request.postDataJSON();
      state.drafted = true;
      const items = (state.bulkBody as { items: { member_id: string }[] }).items;
      return serve(route, 'BulkDraftResponse', {
        drafted: items.length,
        results: items.map((i) => ({ member_id: i.member_id, evaluation_id: `ev-this-${i.member_id}` })),
      });
    }
    if (method === 'POST' && path === '/evaluations/grades') {
      const body = request.postDataJSON() as { definition: unknown; content: unknown };
      const graded = await backend.ask<Graded>({ op: 'grade', definition: body.definition, content: body.content });
      return json(route, graded.grades);
    }
    if (method === 'PUT' && path === `/evaluations/ev-this-${HALE.id}/parts/evaluator`) {
      state.saved = (request.postDataJSON() as { content: Content }).content;
      return serve(route, 'EvaluationDetail', await detail());
    }
    state.writes.push(`${method} ${path}`);
    return route.fulfill({ status: 405, body: '' });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-22-evaluations', async ({ page }) => {
  test.setTimeout(600_000);
  const state: State = { drafted: false, bulkBody: null, saved: null, exports: [], writes: [], problems: [] };
  const expectedWrites = new Set([
    'POST /evaluations/bulk',
    'POST /evaluations/grades',
    `PUT /evaluations/ev-this-${HALE.id}/parts/evaluator`,
  ]);
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (!path.includes('/api/v1/') || r.method() === 'GET') return;
    const write = `${r.method()} ${path.replace(/^.*\/api\/v1/, '')}`;
    if (!expectedWrites.has(write)) state.writes.push(write);
  });
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  const backend = new Backend();
  await backend.ready;
  try {
    await prepare(page);
    await signIn(page, { permissions: PERMISSIONS });
    await mock(page, state, backend);
    await page.goto('/reports/evaluations/conduct');

    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { name: 'All evaluations' })).toBeVisible();
    await expect(main.getByRole('link', { name: HALE.name })).toHaveCount(1);
    await settle(page);

    const dialog = page.getByRole('dialog', { name: 'Draft a review period' });
    const haleThisYear = main
      .getByRole('row')
      .filter({ hasText: PERIOD.name })
      .filter({ hasText: HALE.name })
      .getByRole('link', { name: HALE.name });
    const item = main.getByRole('group', { name: 'Training participation' });
    const scale = main.getByRole('list', { name: 'How Training participation is scored' });
    const results = main.getByRole('region', { name: 'Period results' });

    await recordShots(page, '04-chief-22-evaluations', async (shot) => {
      await shot('list', async () => {
        await expect(main.getByRole('cell', { name: LAST_PERIOD.name }).first()).toBeVisible();
        await page.waitForTimeout(2500);
        await centre(page, main.getByRole('button', { name: 'Draft a review period' }));
      });

      await shot('period', async () => {
        await tap(page, main.getByRole('button', { name: 'Draft a review period' }));
        const period = dialog.getByLabel('Review period');
        await expect(period.locator('option', { hasText: PERIOD.name })).toHaveCount(1);
        await choose(page, period, PERIOD.id);
        await expect(dialog.getByLabel('Kind')).toHaveValue('annual');
        await page.waitForTimeout(1200);
        await tap(page, dialog.getByRole('button', { name: 'Preview members' }));
        await expect(dialog.getByText(`${PERIOD.name}: untick anyone you do not want drafted.`)).toBeVisible();
      });

      await shot('rows', async () => {
        const newest = dialog.getByText(NO_FULL_MONTH);
        await expect(newest).toBeVisible();
        await expect(dialog.getByLabel(NEWEST.name)).toBeDisabled();
        await centre(page, newest);
      });

      await shot('yourself', async () => {
        const own = dialog.getByLabel(`Evaluator for ${CHIEF.name}`);
        await expect(own).toHaveValue('');
        await expect(
          dialog.getByText('Choose an evaluator for each ticked member who has none, or untick them.')
        ).toBeVisible();
        await centre(page, own);
        await page.waitForTimeout(1500);
        await choose(page, own, DEPUTY.id);
        await expect(dialog.getByRole('button', { name: 'Draft 10 evaluations' })).toBeEnabled();
      });

      await shot('drafted', async () => {
        await tap(page, dialog.getByRole('button', { name: 'Draft 10 evaluations' }));
        await expect(
          dialog.getByText(
            'Drafted 10 evaluations. Each member and evaluator has been emailed that their part is open.'
          )
        ).toBeVisible();
        expect(state.bulkBody).toEqual({
          period_id: PERIOD.id,
          kind: 'annual',
          items: ROSTER.filter((r) => r.member.id !== NEWEST.id).map((r) => ({
            member_id: r.member.id,
            evaluator_id: (r.member.id === CHIEF.id ? DEPUTY : r.evaluator)?.id,
          })),
        });
        await page.waitForTimeout(1500);
        await tap(page, dialog.getByRole('button', { name: 'Done' }));
        await expect(haleThisYear).toBeVisible();
      });

      await shot('figures', async () => {
        await tap(page, haleThisYear);
        await expect(main.getByRole('heading', { level: 1, name: HALE.name })).toBeVisible();
        await expect(item.getByText('30.5 h')).toBeVisible();
        await expect(item.getByText('Suggested: Meets expectations')).toBeVisible();
        await settle(page);
        await centre(page, item.getByText('Suggested: Meets expectations'));
      });

      await shot('scale', async () => {
        await expect(scale.getByRole('listitem')).toHaveText([
          'Unsatisfactory: under 12 h',
          'Needs improvement: 12 h to under 24 h',
          'Meets expectations: 24 h to under 36 h',
          'Exceeds expectations: 36 h to under 48 h',
          'Outstanding: 48 h or more',
        ]);
        await expect(scale.locator('[aria-current="true"]')).toHaveText('Meets expectations: 24 h to under 36 h');
        await centre(page, scale);
      });

      await shot(
        'reason',
        async () => {
          const group = main.getByRole('radiogroup', { name: 'Training participation rating' });
          await tap(page, group.getByRole('radio', { name: /^Exceeds expectations/ }));
          const why = main.getByLabel('Why does your rating differ from the suggested one? (required)');
          await expect(why).toBeVisible();
          await centre(page, why);
          await tap(page, why);
          await why.pressSequentially(REASON, { delay: 18 });
          await page.waitForTimeout(500);
          const save = main.getByRole('button', { name: 'Save draft' });
          // A cut, not a scroll: scrolling this long form, smoothly or in
          // short steps, outran Chromium's painting and the screencast caught
          // most of a second of an empty page.
          await offCamera(async () => {
            await save.evaluate((el) => el.scrollIntoView({ block: 'center' }));
            await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
            await page.waitForTimeout(1500);
          });
          await tap(page, save);
          await expect(page.getByText('Saved', { exact: true })).toBeVisible();
          expect(state.saved?.answers['training_participation']).toMatchObject({
            rating: 4,
            na: false,
            justification: REASON,
          });
        },
        // Off camera, for the same reason as the cut to Save draft.
        async () => {
          await main.getByRole('link', { name: 'All evaluations' }).first().click();
          await expect(main.getByRole('heading', { name: 'All evaluations' })).toBeAttached();
          await settle(page);
        }
      );

      await shot('results', async () => {
        const period = main.getByLabel('Period');
        await expect(period).toBeVisible();
        await choose(page, period, LAST_PERIOD.id);
        await expect(results.getByText('9 of 9 complete')).toBeVisible();
        await expect(results.getByRole('heading', { name: 'Grades by evaluator' })).toBeVisible();
        await settle(page);
        await centre(page, results.getByRole('heading', { name: 'Period results' }));
      });

      await shot('evaluators', async () => {
        const hale = results.getByRole('listitem').filter({ hasText: `${HALE.name} (3)` });
        await expect(hale).toContainText('Outstanding3');
        await expect(results.getByText('Whole department')).toBeVisible();
        await centre(page, results.getByRole('heading', { name: 'Grades by evaluator' }));
      });

      await shot('export', async () => {
        const download = page.waitForEvent('download');
        await tap(page, results.getByRole('button', { name: 'Export CSV' }));
        expect((await download).suggestedFilename()).toBe('evaluation-results.csv');
        expect(state.exports).toEqual([LAST_PERIOD.id]);
        await centre(page, results.getByRole('button', { name: 'Export CSV' }));
      });
    });

    expect(state.problems).toEqual([]);
    expect(state.writes).toEqual([]);
  } finally {
    backend.stop();
  }
});
