import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  VIDEO_ROOT,
  ZONE,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DU — "See a Member's Reviews Over the Years", on a phone, as an
 * officer holding evaluations.view_all (and no other evaluations grant) who
 * is neither the member nor the evaluator.
 *
 * Casey Morgan's annual review for last year is final. Before it the member
 * has four other finalized reviews on three forms: the annual review the year
 * before, a summer of driver ride-alongs on a form with no overall grade, the
 * annual review two years before, and a probationary review from the first
 * half of that year on a weighted form, which has no period name and so is
 * listed by its dates. Opening last year's review shows the Last review card
 * (the annual one before it) and, below it, Review history with the four,
 * newest first as EvaluationService.review_history orders them (period_end
 * descending). Tapping the probationary review opens it on the same route,
 * where its own history lists the other four, last year's included.
 *
 * Each result is the backend's own: history_backend.py validates every form
 * as TemplateDefinition and every evaluator's part as PartContent, and words
 * each result with standing_overall. Every detail and history body served is
 * checked against EvaluationDetail and List[ReviewHistoryEntry]. Nothing on
 * this page writes: the capture asserts each history read names the review
 * on screen, and that no request other than a GET reaches the API. Every GET
 * the signIn fixtures' catch-all answers with `{}` is recorded and fails the
 * capture. Every name is invented.
 */

const PERMISSIONS = [...TEST_USER.permissions, 'evaluations.view_all'];

const YEAR = zoneDay(0).getUTCFullYear();
const Y = (back: number) => String(YEAR - back);

const MEMBER = { id: 'u-morgan', name: 'Casey Morgan' };
const EVALUATOR = { id: 'u-delgado', name: 'Pat Delgado' };

const LEVELS = [
  { value: 1, label: 'Unsatisfactory' },
  { value: 2, label: 'Needs improvement' },
  { value: 3, label: 'Meets expectations' },
  { value: 4, label: 'Exceeds expectations' },
  { value: 5, label: 'Outstanding' },
];

const FORMS = {
  annual: {
    overall_mode: 'evaluator',
    sections: [
      {
        key: 'year',
        title: 'The year',
        items: [
          {
            key: 'summary',
            label: 'Summary of the year',
            tool: 'narrative',
            comment: 'none',
          },
        ],
      },
    ],
  },
  rideAlong: {
    overall_mode: 'none',
    sections: [
      {
        key: 'driving',
        title: 'Driving',
        items: [{ key: 'notes', label: 'Notes from the ride-alongs', tool: 'narrative', comment: 'none' }],
      },
    ],
  },
  probationary: {
    overall_mode: 'weighted',
    sections: [
      {
        key: 'basics',
        title: 'Basics',
        items: [
          {
            key: 'equipment',
            label: 'Knowledge of equipment',
            tool: 'labeled_scale',
            levels: LEVELS,
            weight: 50,
            comment: 'none',
          },
          { key: 'teamwork', label: 'Teamwork', tool: 'labeled_scale', levels: LEVELS, weight: 50, comment: 'none' },
        ],
      },
    ],
  },
} as const;
type FormKey = keyof typeof FORMS;

interface Review {
  id: string;
  form: FormKey;
  templateName: string;
  kind: 'annual' | 'interim';
  periodId: string | null;
  periodName: string | null;
  start: string;
  end: string;
  content: {
    answers: Record<string, { text?: string; rating?: number }>;
    overall_rating?: number;
    overall_comment: string;
  };
}

/** Newest first, by period_end, as review_history orders them. */
const REVIEWS: Review[] = [
  {
    id: `ev-${Y(1)}-morgan`,
    form: 'annual',
    templateName: 'Annual Member Evaluation',
    kind: 'annual',
    periodId: `per-${Y(1)}`,
    periodName: `${Y(1)} annual reviews`,
    start: `${Y(1)}-01-01`,
    end: `${Y(1)}-12-31`,
    content: {
      answers: { summary: { text: 'A steady year. Took on the station 2 hose testing and ran it well.' } },
      overall_rating: 4,
      overall_comment: 'Ready to start officer development next year.',
    },
  },
  {
    id: `ev-${Y(2)}-morgan`,
    form: 'annual',
    templateName: 'Annual Member Evaluation',
    kind: 'annual',
    periodId: `per-${Y(2)}`,
    periodName: `${Y(2)} annual reviews`,
    start: `${Y(2)}-01-01`,
    end: `${Y(2)}-12-31`,
    content: {
      answers: { summary: { text: 'Finished driver training and became a reliable engine driver.' } },
      overall_rating: 4,
      overall_comment: 'A big step up from last year.',
    },
  },
  {
    id: `ev-${Y(2)}-morgan-ride`,
    form: 'rideAlong',
    templateName: 'Driver Ride-Along Review',
    kind: 'interim',
    periodId: `per-${Y(2)}-ride`,
    periodName: `Driver ride-alongs, summer ${Y(2)}`,
    start: `${Y(2)}-06-01`,
    end: `${Y(2)}-08-31`,
    content: {
      answers: { notes: { text: 'Smooth on the hills, careful backing in. Ready to drive on calls.' } },
      overall_comment: 'Cleared to drive the engine.',
    },
  },
  {
    id: `ev-${Y(3)}-morgan`,
    form: 'annual',
    templateName: 'Annual Member Evaluation',
    kind: 'annual',
    periodId: `per-${Y(3)}`,
    periodName: `${Y(3)} annual reviews`,
    start: `${Y(3)}-01-01`,
    end: `${Y(3)}-12-31`,
    content: {
      answers: { summary: { text: 'A good first full year on the line.' } },
      overall_rating: 3,
      overall_comment: 'Off probation and settling in well.',
    },
  },
  {
    id: `ev-${Y(3)}-morgan-probation`,
    form: 'probationary',
    templateName: 'Probationary Review',
    kind: 'interim',
    periodId: null,
    periodName: null,
    start: `${Y(3)}-01-01`,
    end: `${Y(3)}-06-30`,
    content: {
      answers: { equipment: { rating: 4 }, teamwork: { rating: 5 } },
      overall_comment: 'Recommended to finish probation on time.',
    },
  },
];

const OPENED = REVIEWS[0] as Review;
const PROBATION = REVIEWS[4] as Review;
const WEIGHTED = 87.5;
const EXPECTED_OVERALL = [
  'Exceeds expectations',
  'Exceeds expectations',
  null,
  'Meets expectations',
  `${String(WEIGHTED)}% (weighted)`,
];

const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
const helper = join(VIDEO_ROOT, 'shorts', '8du-review-history', 'history_backend.py');
const ask = <T>(...request: unknown[]): T =>
  JSON.parse(execFileSync(python, ['-I', helper], { input: JSON.stringify(request), encoding: 'utf8' })) as T;

const state = {
  historyReads: [] as string[],
  served: [] as [string, unknown][],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const after = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

async function mock(page: Page) {
  const graded = ask<{ definitions: Record<FormKey, unknown>; overall: (string | null)[] }>(
    'grade',
    FORMS,
    REVIEWS.map((r) => [r.form, r.content])
  );
  expect(graded.overall).toEqual(EXPECTED_OVERALL);
  const overall = new Map(REVIEWS.map((r, i) => [r.id, graded.overall[i] ?? null]));

  const history = (id: string) =>
    REVIEWS.filter((r) => r.id !== id).map((r) => ({
      evaluation_id: r.id,
      template_name: r.templateName,
      period_name: r.periodName,
      period_start: r.start,
      period_end: r.end,
      overall: overall.get(r.id) ?? null,
    }));

  const detail = (review: Review) => {
    const finalized = `${after(review.end, 45)}T16:00:00Z`;
    const signed = review.kind === 'annual';
    const steps = [
      { key: 'evaluator', type: 'evaluator', label: 'Evaluator', due: 30 },
      ...(signed
        ? [{ key: 'member_ack', type: 'member_acknowledgement', label: 'Member acknowledgement', due: 60 }]
        : []),
    ];
    const index = REVIEWS.indexOf(review);
    const previous = REVIEWS.slice(index + 1).find((r) => r.form === review.form);
    return {
      id: review.id,
      member: MEMBER,
      evaluator: EVALUATOR,
      period_id: review.periodId,
      period_name: review.periodName,
      period_start: review.start,
      period_end: review.end,
      template_name: review.templateName,
      kind: review.kind,
      status: 'finalized',
      current_step: null,
      current_step_due: null,
      created_at: `${review.start}T15:00:00Z`,
      coverage_start: review.start,
      coverage_end: review.end,
      excluded_ranges: [],
      includes_officer_sections: false,
      definition: graded.definitions[review.form],
      overall_levels: LEVELS,
      steps: steps.map((step, order) => ({
        key: step.key,
        type: step.type,
        label: step.label,
        order,
        status: 'completed',
        due_date: after(review.end, step.due),
        completed_at: finalized,
        assignee: null,
      })),
      data: {},
      sources: [],
      suggested_scores: {},
      suggested_ranges: {},
      scoring_bands: {},
      data_taken_at: `${review.end}T23:00:00Z`,
      parts: [
        {
          kind: 'evaluator',
          status: 'submitted',
          content: review.content,
          submitted_at: finalized,
          updated_at: finalized,
        },
      ],
      weighted_overall: review.form === 'probationary' ? WEIGHTED : null,
      grades: null,
      signatures: signed
        ? [
            {
              step_key: 'evaluator',
              label: 'Evaluator',
              signed_name: EVALUATOR.name,
              disposition: 'signed',
              signed_at: finalized,
            },
            {
              step_key: 'member_ack',
              label: 'Member acknowledgement',
              signed_name: MEMBER.name,
              disposition: 'acknowledged',
              signed_at: finalized,
            },
          ]
        : [],
      document_available: true,
      revision: 1,
      amendments: [],
      response_due: null,
      response_document_available: false,
      calibration_flags: [],
      previous_review: previous
        ? {
            evaluation_id: previous.id,
            period_name: previous.periodName,
            period_start: previous.start,
            period_end: previous.end,
            overall: overall.get(previous.id) ?? null,
            sections: [],
            goals: [],
          }
        : null,
      goals_under_review: null,
      viewer: {
        is_member: false,
        is_evaluator: false,
        can_edit_self_evaluation: false,
        can_edit_evaluation: false,
        can_refresh_data: false,
        can_calibrate: false,
        can_sign: null,
        can_delete: false,
        can_amend: false,
        can_assign_steps: false,
        can_respond: false,
      },
    };
  };

  const serve = (route: Route, schema: string, body: unknown) => {
    state.served.push([schema, body]);
    return json(route, body);
  };

  await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, permissions: PERMISSIONS }));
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
  await page.route('**/api/v1/evaluations**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
    if (req.method() !== 'GET') {
      state.writes.push(`${req.method()} ${path}`);
      return json(route, { detail: 'unexpected' }, 405);
    }
    if (path === '/evaluations/attention') return json(route, { mine: 0, overdue: 0 });
    const match = /^\/evaluations\/([^/]+)(\/history)?$/.exec(path);
    const review = REVIEWS.find((r) => r.id === match?.[1]);
    if (match && review) {
      if (match[2]) {
        state.historyReads.push(review.id);
        return serve(route, 'ReviewHistory', history(review.id));
      }
      return serve(route, 'EvaluationDetail', detail(review));
    }
    return json(route, { detail: 'Not found' }, 404);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8du-review-history', async ({ page }) => {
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
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') {
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);

  const main = page.getByRole('main');
  const lastReview = main.getByRole('region', { name: 'Last review' });
  const card = main.getByRole('region', { name: 'Review history' });
  const entries = card.getByRole('listitem');
  const entry = (n: number) => entries.nth(n);
  const period = (n: number) => entry(n).getByRole('link');

  await page.goto(`/reports/evaluations/${OPENED.id}`);
  await expect(main.getByRole('heading', { level: 1, name: MEMBER.name })).toBeVisible();
  await expect(main.getByText(`Annual Member Evaluation · ${OPENED.periodName ?? ''}`)).toBeVisible();
  await expect(entries).toHaveCount(4);
  await settle(page);

  await recordShots(page, '8du-review-history', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(3500);
    });

    await shot('last', async () => {
      await expect(lastReview.getByText(`Overall: Exceeds expectations`)).toBeVisible();
      await expect(lastReview.getByText(`${Y(2)} annual reviews,`, { exact: false })).toBeVisible();
      await centre(page, lastReview);
      await page.waitForTimeout(2500);
    });

    await shot('list', async () => {
      await centre(page, card.getByRole('heading', { name: 'Review history' }));
      // Newest first, the review on screen left out, every form included.
      await expect(card.getByRole('link')).toHaveText([
        `${Y(2)} annual reviews`,
        `Driver ride-alongs, summer ${Y(2)}`,
        `${Y(3)} annual reviews`,
        `Jan 1, ${Y(3)} – Jun 30, ${Y(3)}`,
      ]);
      await expect(card.getByRole('link', { name: `${Y(1)} annual reviews` })).toHaveCount(0);
      await page.waitForTimeout(2500);
    });

    await shot('entry', async () => {
      await expect(entry(0)).toHaveText(`${Y(2)} annual reviewsAnnual Member EvaluationOverall: Exceeds expectations`);
      await centre(page, entry(0));
      await page.waitForTimeout(2500);
    });

    await shot('none', async () => {
      await expect(entry(1)).toContainText('Driver Ride-Along Review');
      await expect(entry(1)).toContainText('Overall: No overall result');
      await centre(page, entry(1));
      await page.waitForTimeout(1500);
    });

    await shot('forms', async () => {
      await expect(entry(2)).toContainText('Overall: Meets expectations');
      await expect(entry(3)).toContainText('Probationary Review');
      await expect(entry(3)).toContainText(`Overall: ${String(WEIGHTED)}% (weighted)`);
      await centre(page, entry(3));
      await page.waitForTimeout(3500);
    });

    await shot('open', async () => {
      await tap(page, period(3));
      await expect(page).toHaveURL(new RegExp(`/reports/evaluations/${PROBATION.id}$`));
      await expect(main.getByText(`Probationary Review · One-off`)).toBeVisible();
      await expect(entries).toHaveCount(4);
      await expect(card.getByRole('link').first()).toHaveText(`${Y(1)} annual reviews`);
      await expect(lastReview).toHaveCount(0);
      await centre(page, main.getByRole('heading', { level: 1, name: MEMBER.name }));
      await page.waitForTimeout(1500);
      await centre(page, card.getByRole('heading', { name: 'Review history' }));
      await page.waitForTimeout(2500);
    });
  });

  // Every history read named the review on screen (dev React mounts twice).
  expect(new Set(state.historyReads)).toEqual(new Set([OPENED.id, PROBATION.id]));
  const checked = ask<{ problems: string[] }>('check', state.served);
  expect(checked.problems).toEqual([]);
  expect(state.writes).toEqual([]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
