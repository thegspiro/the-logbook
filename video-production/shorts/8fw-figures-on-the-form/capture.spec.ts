import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { createInterface, type Interface } from 'node:readline';

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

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
 * Short 8FW — "Figures on the Form", on a phone: an item's **Data shown with
 * this item** list in the evaluation template builder, and the figure it puts
 * on the evaluator's form.
 *
 * Quinn Abernathy's department has the Scheduling module turned off. The
 * Annual Member Evaluation draft has one section, Participation, with two
 * rated items and no figures. The list is shown open, as a phone's picker
 * shows it (a recording never shows the browser's own popup, so the capture
 * gives the select a `size` for those shots and clicks a row in it): grouped
 * by area, with the Shifts and Calls figures marked "(turned off)". Picking
 * Business meeting attendance shows its description; Save draft sends the
 * draft, which the capture checks is the form with exactly that data block
 * added. Then Sam Whitlock's evaluation on that form shows "Business meeting
 * attendance: 75% (6 of 8 meetings attended)" above the item's rating.
 *
 * Every figure and label is the backend's: figures_backend.py builds the
 * catalog with the builder's own `data_sources` under these module settings,
 * tallies eight business meetings (six attended) with `tally_attendance`,
 * stores them with `build_snapshot`, and words the counts with the PDF's
 * `figure_detail`, which the screen must match. It also validates every
 * served body and the saved draft against their schemas, with the publish
 * checks. The only write allowed is that one PUT, and every GET the signIn
 * fixtures' catch-all answers with `{}` fails the capture. Every name is
 * invented.
 */

const SHORT = '8fw-figures-on-the-form';
const PERMISSIONS = [...TEST_USER.permissions, 'evaluations.configure', 'evaluations.conduct'];
const VIEWER = { ...TEST_USER, first_name: 'Quinn', last_name: 'Abernathy', full_name: 'Quinn Abernathy' };
const MODULES = ['events', 'training', 'reports'];

const YEAR = zoneDay(0).getUTCFullYear();
const NEXT = String(YEAR + 1);
const TEMPLATE_ID = 'tpl-annual';
const MEMBER = { id: 'u-whitlock', name: 'Sam Whitlock' };
const EVALUATOR = { id: TEST_USER.id, name: 'Quinn Abernathy' };
const EVALUATION_ID = `ev-${YEAR}-whitlock`;
const SOURCE = 'events.meeting_attendance_pct';
// Eight business meetings, the second Tuesday of January to August; Sam was
// marked present at six.
const MEETINGS = Array.from({ length: 8 }, (_, i) => [`mtg-${i + 1}`, `${YEAR}-${String(i + 1).padStart(2, '0')}-10`]);
const PRESENT = ['mtg-1', 'mtg-2', 'mtg-3', 'mtg-5', 'mtg-6', 'mtg-8'];

const LEVELS = ['Unsatisfactory', 'Needs improvement', 'Meets expectations', 'Exceeds expectations', 'Outstanding'];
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
  levels: LEVELS.map((name, i) => ({ value: i + 1, label: name, anchor: ANCHORS[i] ?? '' })),
  comment: 'none',
  weight: 50,
});
const FORM = {
  sections: [
    {
      key: 'participation',
      title: 'Participation',
      items: [scale('meetings', 'Meeting attendance'), scale('teamwork', 'Teamwork')],
    },
  ],
};

type Definition = { sections: { items: { key: string; data_block: unknown }[] }[] };
const withFigure = (definition: Definition): Definition => ({
  ...definition,
  sections: definition.sections.map((section) => ({
    ...section,
    items: section.items.map((item) =>
      item.key === 'meetings' ? { ...item, data_block: { source: SOURCE, scoring_rule: null } } : item
    ),
  })),
});

/**
 * The backend's catalog, figure and checks, kept running so each request
 * answers at once. figures_backend.py imports the backend, so it needs an
 * interpreter with the backend's packages (VIDEO_BACKEND_PYTHON, else
 * python3). If it exits, every pending answer is refused with what it printed.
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
    this.child = spawn(python, ['-I', join(VIDEO_ROOT, 'shorts', SHORT, 'figures_backend.py')]);
    this.child.stderr.on('data', (chunk: Buffer) => {
      this.stderr = (this.stderr + chunk.toString()).slice(-3000);
    });
    this.lines = createInterface({ input: this.child.stdout });
    this.ready = this.next();
    this.lines.on('line', (line) => this.waiting.shift()?.resolve(line));
    const fail = (why: string) => {
      this.failure = new Error(
        `figures_backend.py ${why}. Set VIDEO_BACKEND_PYTHON to a backend Python.\n${this.stderr}`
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

interface Setup {
  definition: Definition;
  workflow: unknown;
  catalog: { key: string; label: string; module: string; unavailable_reason: string | null }[];
  problems: string[];
}
interface Figure {
  snapshot: {
    taken_at: string;
    values: Record<string, unknown>;
    suggested_scores: Record<string, number>;
    suggested_ranges: Record<string, string>;
    scoring_bands: Record<string, unknown>;
  };
  sources: unknown[];
  detail: string;
}

const state = {
  served: [] as [string, unknown][],
  saved: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page, backend: Backend, setup: Setup) {
  const stamp = `${YEAR}-12-18T15:10:00Z`;
  let draft = setup.definition;

  const template = () => ({
    id: TEMPLATE_ID,
    name: 'Annual Member Evaluation',
    description: 'The yearly review for every member.',
    kind: 'annual',
    member_class: null,
    member_status: null,
    is_active: true,
    published_version: null,
    has_draft: true,
    evaluations_count: 0,
    updated_at: stamp,
    draft: {
      id: 'ver-1',
      version_number: 1,
      published_at: null,
      definition: draft,
      workflow: setup.workflow,
      updated_at: stamp,
    },
    published: null,
    versions: [{ id: 'ver-1', version_number: 1, published_at: null }],
  });

  // The evaluation is on the form as published with the figure added.
  const published = withFigure(setup.definition);
  const figure = await backend.ask<Figure>('evaluation', published, YEAR, MEETINGS, PRESENT);
  const content = { answers: {} };
  const evaluation = {
    id: EVALUATION_ID,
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
    definition: published,
    overall_levels: LEVELS.map((label, i) => ({ value: i + 1, label })),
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
    // As the service serves a snapshot to a viewer who may see the figures.
    data: figure.snapshot.values,
    sources: figure.sources,
    suggested_scores: figure.snapshot.suggested_scores,
    suggested_ranges: figure.snapshot.suggested_ranges,
    scoring_bands: figure.snapshot.scoring_bands,
    data_taken_at: figure.snapshot.taken_at,
    parts: [{ kind: 'evaluator', status: 'draft', content, submitted_at: null, updated_at: `${YEAR}-11-02T15:00:00Z` }],
    weighted_overall: null,
    grades: await backend.ask('grades', { definition: published, content }),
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
  };

  const serve = (route: Route, schema: string, body: unknown) => {
    state.served.push([schema, body]);
    return json(route, body);
  };

  await page.route('**/api/v1/auth/me', (route) => json(route, { ...VIEWER, permissions: PERMISSIONS }));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: MODULES, module_settings: {} })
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
    const method = req.method();
    if (method === 'PUT' && path === `/evaluations/templates/${TEMPLATE_ID}/draft`) {
      const body = req.postDataJSON() as { definition: Definition };
      state.saved.push(body);
      draft = body.definition;
      return serve(route, 'EvaluationTemplateDetail', template());
    }
    if (method === 'POST' && path === '/evaluations/grades') {
      const body = await backend.raw('grades', req.postDataJSON());
      return route.fulfill({ status: 200, contentType: 'application/json', body });
    }
    if (method !== 'GET') {
      state.writes.push(`${method} ${path}`);
      return json(route, { detail: 'unexpected' }, 405);
    }
    if (path === `/evaluations/templates/${TEMPLATE_ID}`) return serve(route, 'EvaluationTemplateDetail', template());
    if (path === '/evaluations/data-sources') return serve(route, 'DataSources', setup.catalog);
    if (path === '/evaluations/builder-options') return json(route, { positions: [], ranks: [] });
    if (path === '/evaluations/attention') return json(route, { mine: 1, overdue: 0 });
    if (path === `/evaluations/${EVALUATION_ID}`) return serve(route, 'EvaluationDetail', evaluation);
    return json(route, { detail: 'Not found' }, 404);
  });

  return figure;
}

interface TapWindow {
  __videoTap: (x: number, y: number) => void;
  __videoRelease: () => void;
}

/**
 * Show the select's options in place, as a phone's picker lists them. A
 * listbox draws every row, group headings included, at one height, so a row
 * is found by its index among them.
 */
const ROWS = 11;
async function openList(select: Locator) {
  await select.evaluate((el, rows) => {
    const list = el as HTMLSelectElement;
    list.size = rows;
    list.style.height = 'auto';
  }, ROWS);
}
async function closeList(select: Locator) {
  await select.evaluate((el) => {
    const list = el as HTMLSelectElement;
    list.removeAttribute('size');
    list.style.height = '';
  });
}
const rowGeometry = (select: Locator, text: string) =>
  select.evaluate((el, label) => {
    const list = el as HTMLSelectElement;
    const rows = [...list.querySelectorAll('option, optgroup')];
    const index = rows.findIndex((r) => (r instanceof HTMLOptGroupElement ? r.label : r.textContent) === label);
    if (index < 0) throw new Error(`no row ${label}`);
    const style = getComputedStyle(list);
    const pad = parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth);
    // A listbox's scrollHeight is its rows alone, without its padding.
    const rowHeight = list.scrollHeight / rows.length;
    return { index, rowHeight, pad, top: list.getBoundingClientRect().top, scrollTop: list.scrollTop };
  }, text);
/** Scroll the open list so the row `text` is the first one shown. */
async function scrollListTo(page: Page, select: Locator, text: string) {
  const { index, rowHeight } = await rowGeometry(select, text);
  await select.evaluate((el, top) => el.scrollTo({ top, behavior: 'smooth' }), index * rowHeight);
  await page.waitForTimeout(1200);
}
/** Tap the row `text` in the open list, the way tap() presses a control. */
async function tapRow(page: Page, select: Locator, text: string) {
  const g = await rowGeometry(select, text);
  const box = await select.boundingBox();
  if (!box) throw new Error('select has no bounding box');
  const x = box.x + box.width / 2;
  const y = g.top + g.pad + g.index * g.rowHeight - g.scrollTop + g.rowHeight / 2;
  await page.evaluate(([px, py]) => (window as unknown as TapWindow).__videoTap(px ?? 0, py ?? 0), [x, y]);
  await page.waitForTimeout(380);
  await page.mouse.click(x, y);
  await page.evaluate(() => (window as unknown as TapWindow).__videoRelease());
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
      !url.includes(`/evaluations/templates/${TEMPLATE_ID}/draft`) &&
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
    const setup = await backend.ask<Setup>('setup', FORM, MODULES, 'detailed');
    expect(setup.problems).toEqual([]);
    const off = setup.catalog.filter((s) => s.unavailable_reason).map((s) => s.module);
    expect([...new Set(off)]).toEqual(['scheduling', 'calls']);

    await prepare(page);
    await signIn(page, { permissions: PERMISSIONS });
    const figure = await mock(page, backend, setup);
    expect(figure.detail).toBe('6 of 8 meetings attended');

    const main = page.getByRole('main');
    const source = main.locator('#item-meetings-source');
    const item = main.locator('.card-secondary').filter({ has: page.locator('#item-meetings-source') });
    const description = main.getByText('Business meetings attended out of those held.');

    await page.goto(`/reports/evaluations/templates/${TEMPLATE_ID}`);
    await expect(main.getByRole('tab', { name: 'Sections & items' })).toHaveAttribute('aria-selected', 'true');
    await expect(source).toHaveValue('');
    await expect(main.getByLabel('Data shown with this item')).toHaveCount(2);
    await expect(item).toHaveCount(1);
    // The groups, in the order the list gives them.
    const groups = await source
      .locator('optgroup')
      .evaluateAll((els) => els.map((e) => (e as HTMLOptGroupElement).label));
    expect(groups).toEqual([
      'Training',
      'Business meetings',
      'Events',
      'Shifts',
      'Calls',
      'Administrative hours',
      'Apparatus & equipment',
      'Inventory',
      'Membership',
    ]);
    await expect(source.locator('option', { hasText: 'Shift hours (turned off)' })).toHaveCount(1);
    await expect(source.locator('option', { hasText: 'Call response rate (turned off)' })).toHaveCount(1);
    await expect(source.locator('option', { hasText: /^Business meeting attendance$/ })).toHaveCount(1);
    const itemName = item.getByLabel('Item', { exact: true });
    await expect(itemName).toHaveValue('Meeting attendance');
    await settle(page);
    // The item's name and tool under the header, so the viewer knows which item this is.
    await itemName.evaluate((el) => {
      const top = el.getBoundingClientRect().top + window.scrollY - 120;
      window.scrollTo({ top, behavior: 'instant' });
    });
    await page.waitForTimeout(500);

    await recordShots(page, SHORT, async (shot) => {
      await shot('hook', async () => {
        await page.waitForTimeout(1200);
        await centre(page, item.getByLabel('Data shown with this item'));
        await page.waitForTimeout(2000);
      });

      await shot('groups', async () => {
        await openList(source);
        await centre(page, source);
        await page.waitForTimeout(1500);
        await scrollListTo(page, source, 'Business meetings');
        await page.waitForTimeout(1200);
        await scrollListTo(page, source, 'Events');
        await page.waitForTimeout(1000);
      });

      await shot('off', async () => {
        await scrollListTo(page, source, 'Shifts');
        await page.waitForTimeout(2500);
      });

      await shot('pick', async () => {
        await scrollListTo(page, source, 'Business meetings');
        await page.waitForTimeout(600);
        await tapRow(page, source, 'Business meeting attendance');
        await expect(source).toHaveValue(SOURCE);
        await page.waitForTimeout(700);
        await closeList(source);
        await expect(description).toBeVisible();
        await expect(main.getByText('Unsaved changes')).toBeVisible();
        await centre(page, description);
        await page.waitForTimeout(1500);
      });

      await shot(
        'save',
        async () => {
          await tap(page, main.getByRole('button', { name: 'Save draft' }));
          await expect(page.getByText('Draft saved', { exact: true })).toBeVisible();
          await expect(source).toHaveValue(SOURCE);
          await centre(page, source);
          await page.waitForTimeout(1500);
        },
        async () => {
          await page.goto(`/reports/evaluations/${EVALUATION_ID}`);
          await expect(main.getByRole('heading', { level: 1, name: MEMBER.name })).toBeVisible();
          await settle(page);
        }
      );

      await shot('form', async () => {
        const line = main.locator('p', { hasText: /^Business meeting attendance:/ });
        await expect(line).toHaveText(`Business meeting attendance: 75% (${figure.detail})`);
        await expect(main.getByRole('radiogroup', { name: 'Meeting attendance rating' })).toBeVisible();
        await centre(page, line);
        await page.waitForTimeout(2500);
      });
    });

    // The one write: the draft as loaded, with the figure on Meeting attendance.
    expect(state.saved).toEqual([{ definition: withFigure(setup.definition), workflow: setup.workflow }]);
    const checked = await backend.ask<{ problems: string[] }>('check', [
      ...state.served,
      ...state.saved.map((body) => ['TemplateDraftWrite', body]),
    ]);
    expect(checked.problems).toEqual([]);
    expect(state.writes).toEqual([]);
    await expect(page.locator('body')).not.toContainText(DEV_SERVER);
    expect([...state.unmocked]).toEqual([]);
  } finally {
    backend.stop();
  }
});
