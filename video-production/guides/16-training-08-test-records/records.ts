import type { Page, Route } from '@playwright/test';

import { TEST_USER } from '../../../frontend/src/e2e/helpers';
import { ZONE, dayKey, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { LIBRARY, TRAUMA_ITEM } from '../15-skills-01-sheet/skills';

/**
 * A department's skills-test history for the Test Records tab: thirty-six
 * tests over the last sixteen months, dated relative to the render day in the
 * department's zone, and the routes that answer for them. Every name is
 * invented.
 *
 * GET /tests is answered the way `_apply_test_filters` in
 * `backend/app/api/v1/endpoints/skills_testing.py` answers it: the search
 * matches the template, candidate or examiner name; `status` and
 * `pending_validation` narrow it; the date window is the department's days,
 * on the completion date or, for an unfinished test, the day it was opened;
 * newest first, `limit` rows from `offset`, with the full count.
 *
 * Strict: a catch-all registered after the E2E fixtures records every request
 * no route here answers, and the capture fails on any of them.
 */

export const SCREEN = { width: 1180, height: 820 };
export const RECORDS_URL = '/training/admin?page=skills-testing&tab=tests';
export const PERMISSIONS = ['training.manage', 'training.view', 'members.view'];
const ORG = 'org-1';

/** The member searched for: candidate on several tests, examiner on none. */
export const MEMBER = 'Theo Okafor';
export const SEARCH = 'Okafor';

const CANDIDATES = [
  MEMBER,
  'Mara Lindqvist',
  'Sam Petrakis',
  'Ivy Duchamp',
  'Ruben Achterberg',
  'Noor Haddad',
  'Callum Breck',
  'Lena Vasquez',
];
const EXAMINERS = ['Dana Smiley', 'Wren Calloway', 'Hal Pemberton'];
const TEMPLATES = [TRAUMA_ITEM, ...LIBRARY];

const slug = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, '-');

interface Row {
  id: string;
  template_id: string;
  template_name: string;
  candidate_id: string;
  candidate_name: string;
  examiner_id: string;
  examiner_name: string;
  status: string;
  result: string;
  is_practice: boolean;
  overall_score: number | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  validated_at: string | null;
  voided_at: string | null;
  released_at: string | null;
  pending_validation: boolean;
}

/** The day each test was finished (or opened), in days before today. */
const AGES = [
  1, 3, 6, 9, 13, 18, 22, 27, 33, 40, 46, 55, 63, 71, 80, 92, 104, 118, 131, 147, 160, 178, 196, 214, 233, 251, 270,
  289, 305, 322, 340, 358, 392, 421, 447, 486,
];

function build(): Row[] {
  return AGES.map((age, i) => {
    const template = TEMPLATES[i % TEMPLATES.length] ?? TRAUMA_ITEM;
    // Theo Okafor is every fifth candidate, so his tests spread across the year.
    const candidate = i % 5 === 0 ? MEMBER : (CANDIDATES[1 + (i % (CANDIDATES.length - 1))] ?? MEMBER);
    const examiner = EXAMINERS[i % EXAMINERS.length] ?? 'Dana Smiley';
    const finished = zoned(zoneDay(-age), 9 + (i % 8), (i * 7) % 60);
    const opened = new Date(finished.getTime() - 14 * 60_000);
    const fail = i % 7 === 3;
    const score = fail ? 62 + (i % 9) : 84 + (i % 16);
    let row: Row = {
      id: `t-${String(i + 1).padStart(2, '0')}`,
      template_id: template.id,
      template_name: template.name,
      candidate_id: `u-${slug(candidate)}`,
      candidate_name: candidate,
      examiner_id: `u-${slug(examiner)}`,
      examiner_name: examiner,
      status: 'completed',
      result: fail ? 'fail' : 'pass',
      is_practice: false,
      overall_score: score,
      started_at: opened.toISOString(),
      completed_at: finished.toISOString(),
      created_at: opened.toISOString(),
      validated_at: finished.toISOString(),
      voided_at: null,
      released_at: finished.toISOString(),
      pending_validation: false,
    };
    // Two member-run results still waiting on an officer: one is Theo's.
    if (i === 1 || i === 5) {
      row = {
        ...row,
        result: 'pass',
        overall_score: 96,
        validated_at: null,
        released_at: null,
        pending_validation: true,
      };
    }
    // Opened this morning and not yet scored.
    if (i === 0) {
      row = { ...row, status: 'in_progress', result: 'incomplete', overall_score: null, completed_at: null };
    }
    if (i === 12) {
      row = { ...row, status: 'voided', voided_at: finished.toISOString() };
    }
    return row;
  });
}

export const ROWS = build();

/** The department's calendar day a row is filed under, as the list filters it. */
export const filedOn = (row: Row) =>
  new Date(row.completed_at ?? row.created_at).toLocaleDateString('en-CA', { timeZone: ZONE });

export const day = (offset: number) => dayKey(zoneDay(offset));

/** Who the officer is: a training officer, not an administrator. */
const ME = {
  ...TEST_USER,
  organization_id: ORG,
  membership_type: 'active',
  rank: 'captain',
  timezone: ZONE,
  permissions: PERMISSIONS,
};

const MODULE_SETTINGS = {
  training: true,
  inventory: true,
  scheduling: true,
  apparatus: true,
  minutes: true,
  reports: true,
  notifications: true,
  forms: true,
  integrations: false,
  facilities: true,
  prospective_members: true,
  public_info: false,
  communications: false,
  elections: true,
  mobile: false,
  incidents: false,
  hr_payroll: false,
  grants: false,
  storefront: false,
  medical_supplies: false,
};
const MODULES = {
  enabled_modules: [
    'members',
    'events',
    'documents',
    'roles',
    'settings',
    ...Object.entries(MODULE_SETTINGS)
      .filter(([, on]) => on)
      .map(([key]) => key),
  ],
  module_settings: MODULE_SETTINGS,
  configured: true,
};

export const state = {
  /** Every GET /tests query string, in order. */
  lists: [] as URLSearchParams[],
  /** Every export query string. */
  exports: [] as URLSearchParams[],
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

const refuse = (route: Route, what: string) => {
  state.unexpected.push(`${route.request().method()} ${what}`);
  return json(route, { detail: 'Not expected in this guide' }, 400);
};

function list(route: Route, q: URLSearchParams) {
  state.lists.push(q);
  const search = (q.get('search') ?? '').toLowerCase();
  const from = q.get('date_from');
  const to = q.get('date_to');
  const status = q.get('status');
  const pending = q.get('pending_validation') === 'true';
  const rows = ROWS.filter(
    (r) =>
      (!search || [r.template_name, r.candidate_name, r.examiner_name].some((n) => n.toLowerCase().includes(search))) &&
      (!status || r.status === status) &&
      (!pending || r.pending_validation) &&
      (!from || filedOn(r) >= from) &&
      (!to || filedOn(r) <= to)
  ).sort((a, b) => filedOn(b).localeCompare(filedOn(a)));
  const limit = Number(q.get('limit') ?? '50');
  const offset = Number(q.get('offset') ?? '0');
  return json(route, { items: rows.slice(offset, offset + limit), total: rows.length });
}

/** The file's contents are never opened on camera; the request is what is asserted. */
const CSV = 'Test ID,Template,Candidate,Examiner\r\n';

function skillsRoute(route: Route) {
  const request = route.request();
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/training\/skills-testing/, '');
  if (request.method() !== 'GET') return refuse(route, `/training/skills-testing${path}`);
  if (path === '/tests') return list(route, url.searchParams);
  if (path === '/tests/export/csv') {
    state.exports.push(url.searchParams);
    return route.fulfill({
      status: 200,
      contentType: 'text/csv; charset=utf-8',
      headers: {
        'Content-Disposition': `attachment; filename=skill_tests_${url.searchParams.get('detail') ?? ''}.csv`,
      },
      body: CSV,
    });
  }
  if (path === '/templates') return json(route, TEMPLATES);
  state.unmocked.add(`GET /training/skills-testing${path}`);
  return route.fallback();
}

/** Registered after signIn's fixtures, so every route here answers first. */
export async function mock(page: Page) {
  // Every request that reaches here was answered by no route of this guide's
  // and would get the fixtures' generic answer; it is recorded, and fails the run.
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
    if (request.method() === 'GET') state.unmocked.add(`GET ${path}`);
    else state.unexpected.push(`${request.method()} ${path}`);
    return route.fallback();
  });
  // The side navigation asks whether the Hours Board is switched on.
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/auth/me', (route) => json(route, ME));
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: 'Oakville Fire Department', logo: null, navigation_layout: 'left' })
  );
  await page.route('**/api/v1/auth/oauth-config', (route) =>
    json(route, { googleEnabled: false, microsoftEnabled: false, authentikEnabled: false })
  );
  await page.route('**/api/v1/auth/session-settings', (route) =>
    json(route, { session_timeout_minutes: 60, password_max_age_days: 90, is_kiosk: false, kiosk_available: true })
  );
  await page.route('**/api/v1/organization/modules', (route) => json(route, MODULES));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/notifications/my/unread-count', (route) => json(route, { unread_count: 0 }));
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { organization_id: ORG, practical_skills_method: 'skills_testing' })
  );
  await page.route('**/api/v1/prospective-members/my-applicants**', (route) => json(route, []));
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/users/leave-requests/summary', (route) =>
    json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 })
  );
  // The Training Administration header's headline cards and its waiver count.
  await page.route('**/api/v1/admin-hub/training/summary**', (route) =>
    json(route, {
      moduleKey: 'training',
      generatedAt: new Date().toISOString(),
      timezone: ZONE,
      metrics: [
        { key: 'compliance_rate', label: 'Compliance', value: '91%', context: '32 of 35 members', fixed: false },
        { key: 'needs_attention', label: 'Needs attention', value: '0', context: 'nothing waiting', fixed: true },
      ],
      attention: [],
    })
  );
  await page.route('**/api/v1/training/waivers/requests?**', (route) => json(route, { items: [], total: 0 }));
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/training/skills-testing/'),
    (route) => skillsRoute(route)
  );
}
