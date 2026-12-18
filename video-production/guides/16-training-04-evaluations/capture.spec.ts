import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface, type Interface } from 'node:readline';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Training Officer Part 2, Chapter 2 — Member Performance Evaluations: Reports
 * › Evaluations › Templates & periods, a template made from the Annual Member
 * Evaluation starter, and its builder, on a landscape tablet.
 *
 * `annual-starter.json` was dumped from the backend itself on 2026-12-18: the
 * starter list, the annual starter's definition and workflow, the data-source
 * catalog and a sample-figures preview of that definition, each serialized
 * through its response schema. The grades the preview shows as items are
 * rated come from the backend's `grade_content`, run by `grades.py`, so no
 * grade on screen is worked out by this file.
 */

const SCREEN = { width: 1180, height: 820 };
const PERMISSIONS = [...TEST_USER.permissions, 'evaluations.manage', 'evaluations.configure'];
const GUIDE = __dirname;
const ROOT = join(GUIDE, '..', '..', '..');

interface StarterDump {
  starters: { key: string; name: string; description: string }[];
  definition: { sections: { key: string; title: string; items: { label: string; tool: string; weight: number }[] }[] };
  workflow: unknown;
  data_sources: unknown[];
  preview: unknown;
}

const DUMP = JSON.parse(readFileSync(join(GUIDE, 'annual-starter.json'), 'utf8')) as StarterDump;
const ANNUAL = DUMP.starters.find((s) => s.key === 'annual_member');
if (!ANNUAL) throw new Error('annual-starter.json has no annual_member starter');

const STAMP = '2026-12-18T15:10:00Z';
const TEMPLATE_ID = 'tpl-annual';

const detail = () => ({
  id: TEMPLATE_ID,
  name: ANNUAL.name,
  description: ANNUAL.description,
  kind: 'annual',
  member_class: null,
  member_status: null,
  is_active: true,
  published_version: null,
  has_draft: true,
  evaluations_count: 0,
  updated_at: STAMP,
  draft: {
    id: 'ver-1',
    version_number: 1,
    published_at: null,
    definition: DUMP.definition,
    workflow: DUMP.workflow,
    updated_at: STAMP,
  },
  published: null,
  versions: [{ id: 'ver-1', version_number: 1, published_at: null }],
});

const PERIODS = [
  {
    id: 'per-2026',
    name: '2026 annual reviews',
    start_date: '2026-01-01',
    end_date: '2026-12-31',
    is_closed: false,
    evaluations_count: 0,
    created_at: '2026-01-05T15:00:00Z',
    updated_at: '2026-01-05T15:00:00Z',
  },
];

const POSITIONS = [
  { id: 'pos-chief', name: 'Fire Chief' },
  { id: 'pos-training', name: 'Training Officer' },
];

const RANKS = [
  { rank_code: 'chief', display_name: 'Chief', is_active: true },
  { rank_code: 'captain', display_name: 'Captain', is_active: true },
  { rank_code: 'lieutenant', display_name: 'Lieutenant', is_active: true },
  { rank_code: 'firefighter', display_name: 'Firefighter', is_active: true },
];

/**
 * The backend's grading, kept running so each request answers at once.
 *
 * `grades.py` imports the backend, so it needs an interpreter with the
 * backend's packages installed: `VIDEO_BACKEND_PYTHON` names one (a backend
 * virtualenv's python), else `python3` is used. If the helper exits or
 * cannot start, every pending answer is refused with what it printed, rather
 * than the capture waiting out its timeout.
 */
class Grader {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly lines: Interface;
  private readonly waiting: { resolve: (line: string) => void; reject: (error: Error) => void }[] = [];
  private failure: Error | null = null;
  private stderr = '';
  readonly ready: Promise<string>;

  constructor() {
    const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
    this.child = spawn(python, [join(GUIDE, 'grades.py')], {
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
        `grades.py ${why}. It needs the backend's Python packages: set VIDEO_BACKEND_PYTHON ` +
          `to an interpreter that has them.\n${this.stderr}`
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

  grade(body: string): Promise<string> {
    const answer = this.next();
    this.child.stdin.write(`${body.replace(/\n/g, ' ')}\n`);
    return answer;
  }

  stop(): void {
    this.child.removeAllListeners('exit');
    this.lines.close();
    this.child.kill();
  }
}

interface State {
  created: boolean;
  createBody: Record<string, unknown> | null;
}

async function mock(page: Page, state: State, grader: Grader) {
  const refuse = (route: Route) => route.fulfill({ status: 405, body: '' });
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/evaluations**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^.*\/api\/v1/, '');
    const method = request.method();
    if (path === '/evaluations/templates' && method === 'GET') {
      const { draft: _draft, published: _published, versions: _versions, ...summary } = detail();
      return json(route, state.created ? [summary] : []);
    }
    if (path === '/evaluations/templates' && method === 'POST') {
      state.createBody = request.postDataJSON() as Record<string, unknown>;
      state.created = true;
      return json(route, detail(), 201);
    }
    if (path === '/evaluations/templates/starters') return json(route, DUMP.starters);
    if (path === `/evaluations/templates/${TEMPLATE_ID}` && method === 'GET') return json(route, detail());
    if (path === '/evaluations/templates/preview-options')
      return json(route, { can_use_member_data: false, members: [], periods: [] });
    if (path === '/evaluations/templates/preview' && method === 'POST') return json(route, DUMP.preview);
    if (path === '/evaluations/grades' && method === 'POST') {
      const body = await grader.grade(request.postData() ?? '{}');
      return route.fulfill({ status: 200, contentType: 'application/json', body });
    }
    if (path === '/evaluations/data-sources') return json(route, DUMP.data_sources);
    if (path === '/evaluations/builder-options') return json(route, { positions: POSITIONS, ranks: RANKS });
    if (path === '/evaluations/periods' && method === 'GET') return json(route, PERIODS);
    if (method !== 'GET') return refuse(route);
    return route.fulfill({ status: 404, body: '' });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-training-04-evaluations', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  const grader = new Grader();
  await grader.ready;
  const state: State = { created: false, createBody: null };
  try {
    await prepare(page);
    await signIn(page, { permissions: PERMISSIONS });
    await mock(page, state, grader);
    await page.goto('/reports/evaluations');

    const main = page.getByRole('main');
    const startAnnual = main.getByRole('button', { name: `Start from ${ANNUAL.name}` });
    await expect(startAnnual).toBeVisible();
    await expect(main.getByRole('cell', { name: '2026 annual reviews', exact: true })).toBeVisible();
    await settle(page);

    await recordShots(page, '16-training-04-evaluations', async (shot) => {
      await shot('starters', async () => {
        await expect(main.getByRole('heading', { name: ANNUAL.name })).toBeVisible();
        await centre(page, main.getByRole('heading', { name: ANNUAL.name }));
      });

      await shot('create', async () => {
        await tap(page, startAnnual);
        const dialog = page.getByRole('dialog', { name: 'New evaluation template' });
        await expect(dialog.getByLabel('Name')).toHaveValue(ANNUAL.name);
        await settle(page);
        await tap(page, dialog.getByRole('button', { name: 'Create and open builder' }));
        await expect(main.getByRole('tab', { name: 'Sections & items' })).toHaveAttribute('aria-selected', 'true');
        expect(state.createBody).toMatchObject({ starter: 'annual_member', kind: 'annual' });
        await settle(page);
      });

      const tabs = main.getByRole('tablist', { name: 'Template builder' });

      await shot('workflow', async () => {
        await tap(page, tabs.getByRole('tab', { name: 'Workflow & deadlines' }));
        await expect(main.getByLabel('Member’s written response window after finalization (days)')).toHaveValue('30');
        await expect(main.getByRole('button', { name: 'Approval' })).toBeVisible();
        await expect(main.getByRole('button', { name: 'Calibration' })).toBeVisible();
        await settle(page);
        await centre(page, main.getByText('Member acknowledgement').first());
      });

      await shot('weights', async () => {
        await tap(page, tabs.getByRole('tab', { name: 'Sections & items' }));
        await tap(
          page,
          main.getByRole('navigation', { name: 'Template sections' }).getByText('Operational performance')
        );
        const weight = main.getByLabel('Section weight in overall (%)');
        await expect(weight).toHaveValue('45');
        await settle(page);
        await centre(page, weight);
      });

      await shot('grades', async () => {
        const mode = main.getByLabel('Overall rating');
        await expect(mode).toHaveValue('sectioned');
        await choose(page, mode, 'sectioned');
        await expect(main.getByText('Section weights add up to 100% — they must total 100% to publish.')).toBeVisible();
        await expect(main.getByLabel('Outstanding from')).toBeVisible();
        await settle(page);
        await centre(page, main.getByText('Grades', { exact: true }));
      });

      await shot('meets', async () => {
        await tap(page, tabs.getByRole('tab', { name: 'Preview' }));
        await expect(main.getByText('Sample figures. Choose a member to see real ones.')).toBeVisible();
        const rated = DUMP.definition.sections.flatMap((s) =>
          s.items.filter((i) => i.tool === 'labeled_scale' && i.weight > 0).map((i) => i.label)
        );
        for (const label of rated) {
          const group = main.getByRole('radiogroup', { name: `${label} rating` });
          await centre(page, group);
          await tap(page, group.getByRole('radio', { name: /^Meets expectations/ }));
        }
        const overall = main.getByRole('region', { name: 'Overall grade' });
        await expect(overall.getByText('3.0 of 5 — Meets expectations').first()).toBeVisible();
        await settle(page);
        await centre(page, overall);
      });

      await shot('regrade', async () => {
        const section = main.getByRole('region', { name: 'Operational performance' });
        const grade = section.getByLabel('Your grade');
        await centre(page, grade);
        await choose(page, grade, '4');
        const reason = section.getByLabel(
          'Why is this Exceeds expectations rather than Meets expectations? (required)'
        );
        await tap(page, reason);
        await reason.pressSequentially('Led the crew at the Elm Street fire and ran the scene safely.', {
          delay: 25,
        });
        await settle(page);
        await centre(page, reason);
      });
    });
  } finally {
    grader.stop();
  }
});
