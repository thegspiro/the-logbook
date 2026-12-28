import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { attentionButton, openAttention } from '../../lib/adminHub';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8FF — "Training Records That Name No Course", on a phone, for a
 * training officer (training.manage). Handbook 02, "Course Links — Records
 * That Name No Course".
 *
 * Training Administration opens on its Overview. "1 needs attention", in the
 * line under its title, opens the row `_course_link_attention` builds (backend/app/services/admin_hub_service.py):
 * "2 training names can be linked to a course", "across 13 records", Review
 * links. Only the two names with a suggestion count, as there. Review links
 * opens Curriculum → Course Links (CourseLinksPanel), whose tab carries the
 * same count as its badge.
 *
 * The four names, their grouped spellings and the two suggestions were
 * checked against the backend's own code, not invented to look right:
 * `name_key` (training_course_links.py) folds "Vehicle Extrication",
 * "VEHICLE EXTRICATION" and "CAPCE Vehicle Extrication (3088740)" to
 * `vehicleextrication`, and `SuggestionCandidates.pick` against this library
 * suggests Vehicle Extrication and Hazardous Materials Awareness (for
 * "Hazardous Materials Awareness 2026") and nothing for Pump Ops or CPR
 * Refresher. The keys below are `name_key`'s output.
 *
 * Pump Ops is linked to Pump Operations: the capture asserts exactly one
 * `POST /training/course-links` with `{key: "pumpops", course_id}`, after the
 * confirmation (Link records / Not yet). The row then leaves the list, as
 * `unlinked_names` would leave it out, and Recent links reads "Pump Ops → Pump
 * Operations" with Undo. Undo, confirmed with Undo link, is asserted to POST
 * once to `/training/course-links/<id>/undo` with no body, and the row then
 * reads "undone … by" with no Undo button, and Pump Ops is back in the list.
 *
 * The browser's clock is fixed at 9 AM on the render day. Every name is
 * invented. Every GET that reaches the fixtures' catch-all (`{}`) is recorded
 * and fails the capture.
 */

const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const MORNING = zoned(TODAY, 9, 0);
const OFFICER_NAME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;

const course = (n: number, name: string, code: string) => ({
  id: `5b3f2c1e-8a4d-4c6b-9e21-00000000000${n}`,
  name,
  code,
});
// The active library, by name, as `TrainingCourseLinkService.library` orders it.
const COURSES = [
  course(1, 'CPR for Healthcare Providers', 'CPR-HCP'),
  course(2, 'Hazardous Materials Awareness', 'HM-AW'),
  course(3, 'Ladder Operations', 'LAD-1'),
  course(4, 'Pump Operations', 'PUMP-1'),
  course(5, 'Vehicle Extrication', 'EXT-1'),
];
const byName = (name: string) => {
  const found = COURSES.find((c) => c.name === name);
  if (!found) throw new Error(`no course ${name}`);
  return found;
};
const PUMP = byName('Pump Operations');

interface Name {
  key: string;
  label: string;
  spellings: { name: string; records: number }[];
  records: number;
  members: number;
  first_date: string;
  last_date: string;
  suggested_course: { id: string; name: string; code: string } | null;
}

const NAMES: Name[] = [
  {
    key: 'vehicleextrication',
    label: 'Vehicle Extrication',
    spellings: [
      { name: 'Vehicle Extrication', records: 5 },
      { name: 'VEHICLE EXTRICATION', records: 2 },
      { name: 'CAPCE Vehicle Extrication (3088740)', records: 1 },
    ],
    records: 8,
    members: 6,
    first_date: dayKey(zoneDay(-610)),
    last_date: dayKey(zoneDay(-45)),
    suggested_course: byName('Vehicle Extrication'),
  },
  {
    key: 'pumpops',
    label: 'Pump Ops',
    spellings: [{ name: 'Pump Ops', records: 6 }],
    records: 6,
    members: 5,
    first_date: dayKey(zoneDay(-480)),
    last_date: dayKey(zoneDay(-20)),
    suggested_course: null,
  },
  {
    key: 'hazardousmaterialsawareness2026',
    label: 'Hazardous Materials Awareness 2026',
    spellings: [{ name: 'Hazardous Materials Awareness 2026', records: 5 }],
    records: 5,
    members: 5,
    first_date: dayKey(zoneDay(-300)),
    last_date: dayKey(zoneDay(-90)),
    suggested_course: byName('Hazardous Materials Awareness'),
  },
  {
    key: 'cprrefresher',
    label: 'CPR Refresher',
    spellings: [{ name: 'CPR Refresher', records: 3 }],
    records: 3,
    members: 3,
    first_date: dayKey(zoneDay(-200)),
    last_date: dayKey(zoneDay(-150)),
    suggested_course: null,
  },
];
const PUMP_OPS = NAMES[1] as Name;

interface Link {
  id: string;
  course_id: string;
  course_name: string;
  label: string;
  record_count: number;
  linked_by_name: string | null;
  linked_at: string;
  undone_at: string | null;
  undone_by_name: string | null;
}
const NEW_LINK_ID = '9d0e7a42-3c51-4f8e-b6a2-7c1f0e5d2b18';
// One earlier link, so Recent links is not new to the department.
const HISTORY: Link[] = [
  {
    id: '2a6c4e10-7b3d-4f21-a8c9-5e0d1f3b7a64',
    course_id: byName('Ladder Operations').id,
    course_name: 'Ladder Operations',
    label: 'Ladder Ops',
    record_count: 4,
    linked_by_name: 'Dana Whitfield',
    linked_at: iso(zoned(zoneDay(-12), 14, 5)),
    undone_at: null,
    undone_by_name: null,
  },
];

const state = {
  linked: new Set<string>(),
  links: [] as unknown[],
  undos: [] as { path: string; body: string | null }[],
  listReads: [] as Record<string, string>[],
  unmocked: new Set<string>(),
};

const unlinked = () => NAMES.filter((n) => !state.linked.has(n.key));

/** The queue row `_course_link_attention` builds: names with a suggestion only. */
function attention() {
  const suggested = unlinked().filter((n) => n.suggested_course);
  if (suggested.length === 0) return [];
  const records = suggested.reduce((sum, n) => sum + n.records, 0);
  return [
    {
      key: 'unlinked_course_names',
      title: `${suggested.length} training ${suggested.length === 1 ? 'name' : 'names'} can be linked to a course`,
      detail: `across ${records} ${records === 1 ? 'record' : 'records'}`,
      actionLabel: 'Review links',
      href: '/training/admin?page=curriculum&tab=course-links',
      severity: 'warning',
      count: suggested.length,
      oldestAgeDays: null,
    },
  ];
}

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/attention')) return json(route, { decides: false, pending: 0 });
    return json(route, { items: [], total: 0, skip: 0, limit: 1 });
  });
  // The Overview the hub opens on.
  await page.route('**/api/v1/training/dashboard-summary**', (route) =>
    json(route, {
      widget_metadata: {},
      stats: {
        total_members: 25,
        tracked_members: 25,
        active_requirements: 6,
        active_courses: COURSES.length,
        training_sessions: 12,
        active_programs: 2,
        graded_members: 25,
        not_applicable_members: 0,
        compliant_members: 21,
        compliance_percentage: 84,
        expiring_count: 0,
        completions_last_30_days: 31,
        total_hours_this_year: 1184,
        average_hours_per_member: 47.4,
      },
      expirations: [],
      recent_completions: [],
      requirements: [],
      members_needing_intervention: [],
      upcoming_session_capacity: [],
      pending_validation: { count: 0 },
      requirements_at_risk: [],
    })
  );
  await page.route('**/api/v1/admin-hub/training/summary**', (route) => {
    const queue = attention();
    return json(route, {
      moduleKey: 'training',
      generatedAt: iso(MORNING),
      timezone: ZONE,
      metrics: [
        { key: 'compliance_rate', label: 'Compliance', value: '84%', context: '21 of 25 members current' },
        {
          key: 'needs_attention',
          label: 'Needs attention',
          value: String(queue.length),
          context: queue.length ? `${queue.length} exception` : 'nothing waiting',
          fixed: true,
        },
      ],
      attention: queue,
    });
  });
  await page.route('**/api/v1/training/course-links**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^.*\/training\/course-links/, '');
    const q = Object.fromEntries(url.searchParams.entries());
    if (req.method() === 'GET' && path === '') {
      state.listReads.push(q);
      const all = unlinked();
      const offset = Number(q.offset ?? 0);
      const limit = Number(q.limit ?? 25);
      const suggested = all.filter((n) => n.suggested_course);
      return json(route, {
        items: all.slice(offset, offset + limit),
        total: all.length,
        offset,
        limit,
        suggested_names: suggested.length,
        suggested_records: suggested.reduce((sum, n) => sum + n.records, 0),
        courses: COURSES,
      });
    }
    if (req.method() === 'GET' && path === '/history') {
      const items = [...HISTORY].sort((a, b) => b.linked_at.localeCompare(a.linked_at));
      return json(route, { items, total: items.length, offset: 0, limit: 10 });
    }
    if (req.method() === 'POST' && path === '') {
      const body = req.postDataJSON() as { key: string; course_id: string };
      state.links.push(body);
      const name = unlinked().find((n) => n.key === body.key);
      const target = COURSES.find((c) => c.id === body.course_id);
      if (!name || !target) return json(route, { detail: 'No unlinked training records carry that name.' }, 400);
      state.linked.add(name.key);
      HISTORY.push({
        id: NEW_LINK_ID,
        course_id: target.id,
        course_name: target.name,
        label: name.label,
        record_count: name.records,
        linked_by_name: OFFICER_NAME,
        linked_at: iso(MORNING),
        undone_at: null,
        undone_by_name: null,
      });
      return json(route, { names: 1, records: name.records });
    }
    const undo = path.match(/^\/([^/]+)\/undo$/);
    if (req.method() === 'POST' && undo) {
      state.undos.push({ path: url.pathname, body: req.postData() });
      const link = HISTORY.find((l) => l.id === undo[1]);
      if (!link || link.undone_at) return json(route, { detail: 'That link was not found.' }, 400);
      link.undone_at = iso(MORNING);
      link.undone_by_name = OFFICER_NAME;
      const name = NAMES.find((n) => n.label === link.label);
      if (name) state.linked.delete(name.key);
      return json(route, { reverted: link.record_count, kept: 0 });
    }
    if (req.method() === 'GET') state.unmocked.add(`GET ${url.pathname}`);
    return json(route, { detail: 'Not expected in this capture' }, 400);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ff-course-links', async ({ page }) => {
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
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(MORNING);
  await signIn(page, { permissions: ['training.view', 'training.manage'] });
  await mock(page);
  await page.goto('/training/admin');

  const main = page.getByRole('main');
  const queue = main.getByRole('region', { name: 'Needs attention' });
  const queueRow = queue.getByRole('listitem').filter({ hasText: 'can be linked to a course' });
  const list = main.locator('ul.card').first();
  const row = (label: string) => list.getByRole('listitem').filter({ has: page.getByText(label, { exact: true }) });
  const recent = main.getByRole('region', { name: 'Recent links' });
  const dialog = page.getByRole('dialog');

  await attentionButton(page).waitFor();
  await settle(page);

  await recordShots(page, '8ff-course-links', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      await openAttention(page);
      await expect(queueRow).toContainText('2 training names can be linked to a course');
      await expect(queueRow).toContainText('across 13 records');
      await centre(page, queue);
      await page.waitForTimeout(1500);
    });

    await shot('open', async () => {
      await tap(page, queueRow.getByRole('link', { name: 'Review links' }));
      await expect(page).toHaveURL(/page=curriculum&tab=course-links/);
      await expect(main.getByRole('heading', { name: 'Course Links', level: 2 })).toBeVisible();
      await expect(main.getByText('4 names to link, most records first.')).toBeVisible();
      await settle(page);
      await centre(page, main.getByText('4 names to link, most records first.'));
      await page.waitForTimeout(800);
    });

    await shot('spellings', async () => {
      const extrication = row('Vehicle Extrication');
      await expect(extrication).toContainText('8 records · 6 members');
      await expect(extrication).toContainText('Also spelled VEHICLE EXTRICATION, CAPCE Vehicle Extrication (3088740)');
      await centre(page, extrication);
      await page.waitForTimeout(1000);
    });

    await shot('suggest', async () => {
      await expect(row('Vehicle Extrication')).toContainText('Suggested: Vehicle Extrication');
      await expect(row('Vehicle Extrication').getByLabel('Library course for Vehicle Extrication')).toHaveValue(
        byName('Vehicle Extrication').id
      );
      await page.waitForTimeout(1500);
      expect(state.links).toEqual([]);
    });

    await shot('pick', async () => {
      const pump = row(PUMP_OPS.label);
      await expect(pump).not.toContainText('Suggested');
      const select = pump.getByLabel(`Library course for ${PUMP_OPS.label}`);
      await expect(select).toHaveValue('');
      await centre(page, pump);
      await page.waitForTimeout(500);
      await choose(page, select, PUMP.id);
      await expect(select).toHaveValue(PUMP.id);
      await page.waitForTimeout(500);
      await tap(page, pump.getByRole('button', { name: `Link ${PUMP_OPS.label}` }));
      await expect(dialog).toContainText(`Link “${PUMP_OPS.label}” to ${PUMP.name}?`);
    });

    await shot('confirm', async () => {
      await expect(dialog).toContainText(
        '6 records for 5 members take this course, its category and its training type'
      );
      await expect(dialog).toContainText('Each keeps its own name, date and hours.');
      await expect(dialog.getByRole('button', { name: 'Not yet' })).toBeVisible();
      await page.waitForTimeout(3200);
      await tap(page, dialog.getByRole('button', { name: 'Link records' }));
      await expect(page.getByText(`6 records linked to ${PUMP.name}`)).toBeVisible();
      expect(state.links).toEqual([{ key: PUMP_OPS.key, course_id: PUMP.id }]);
      await expect(row(PUMP_OPS.label)).toHaveCount(0);
      await expect(main.getByText('3 names to link, most records first.')).toBeVisible();
    });

    await shot('undo', async () => {
      const item = recent.getByRole('listitem').filter({ hasText: `${PUMP_OPS.label} → ${PUMP.name}` });
      await expect(item).toContainText(`6 records · linked`);
      await expect(item).toContainText(`by ${OFFICER_NAME}`);
      await centre(page, item);
      await page.waitForTimeout(900);
      await tap(page, item.getByRole('button', { name: `Undo the link of ${PUMP_OPS.label}` }));
      await expect(dialog).toContainText(`Undo the link of “${PUMP_OPS.label}” to ${PUMP.name}?`);
      await expect(dialog.getByRole('button', { name: 'Keep it' })).toBeVisible();
      await page.waitForTimeout(1400);
      await tap(page, dialog.getByRole('button', { name: 'Undo link' }));
      await expect(page.getByText('6 records unlinked', { exact: true })).toBeVisible();
      expect(state.undos).toEqual([{ path: `/api/v1/training/course-links/${NEW_LINK_ID}/undo`, body: null }]);
      await expect(item).toContainText(`undone`);
      await expect(item.getByRole('button')).toHaveCount(0);
      await expect(row(PUMP_OPS.label)).toHaveCount(1);
      await page.waitForTimeout(800);
    });
  });

  expect(state.links).toHaveLength(1);
  expect(state.undos).toHaveLength(1);
  expect(state.listReads.length).toBeGreaterThan(0);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
