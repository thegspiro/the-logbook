import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, dayKey, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8BS — "Added a Recruit Late? Decide the Classes They Missed".
 *
 * On a phone, as a training officer: a running recruit academy cohort, two of
 * its classes already held. Roster → Add member → Sam Ortiz. The add reports
 * two classes held before he joined, and the decision panel opens at once
 * (`handleAddMember`). Class 1 is credited as completed, through the
 * confirmation that says what crediting writes; class 2 gets a make-up session
 * for him alone. The capture asserts both decisions reached their endpoints.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const COHORT_ID = 'cohort-academy';
const SAM = 'u-sam';

const cls = (id: string, sequence: number, title: string, dayOffset: number, status: string) => ({
  id,
  organization_id: 'org-1',
  cohort_id: COHORT_ID,
  course_class_id: `cc-${id}`,
  sequence,
  title,
  scheduled_start: zoned(zoneDay(dayOffset), 18, 30).toISOString(),
  scheduled_end: zoned(zoneDay(dayOffset), 21, 30).toISOString(),
  status,
  credit_hours: 3,
  counts_toward_certification: true,
  created_at: '2026-09-01T12:00:00Z',
  rsvp_count: 6,
  checked_in_count: status === 'completed' ? 6 : 0,
});

const CLASSES = [
  cls('c1', 1, 'Orientation and PPE', -13, 'completed'),
  cls('c2', 2, 'Fire Behavior', -6, 'completed'),
  cls('c3', 3, 'Ladders', 1, 'scheduled'),
  cls('c4', 4, 'Hose Lines and Streams', 8, 'scheduled'),
];

const member = (userId: string, first: string, last: string, progress: number, pending = 0) => ({
  id: `cm-${userId}`,
  organization_id: 'org-1',
  cohort_id: COHORT_ID,
  user_id: userId,
  status: 'active',
  added_at: '2026-11-20T12:00:00Z',
  full_name: `${first} ${last}`,
  display_name: `${first} ${last}`,
  email: `${first.toLowerCase()}@example.invalid`,
  progress_percentage: progress,
  missed_classes_pending: pending,
});

let samAdded = false;
let credited = false;
let makeup: Record<string, unknown> | null = null;

const missed = () => [
  {
    cohort_class_id: 'c1',
    sequence: 1,
    title: 'Orientation and PPE',
    scheduled_start: CLASSES[0]!.scheduled_start,
    scheduled_end: CLASSES[0]!.scheduled_end,
    credit_hours: 3,
    resolution: credited ? 'credited' : null,
    pending: !credited,
  },
  {
    cohort_class_id: 'c2',
    sequence: 2,
    title: 'Fire Behavior',
    scheduled_start: CLASSES[1]!.scheduled_start,
    scheduled_end: CLASSES[1]!.scheduled_end,
    credit_hours: 3,
    resolution: makeup ? 'makeup_scheduled' : null,
    pending: !makeup,
    makeup_scheduled_start: makeup ? (makeup['scheduled_start'] as string) : null,
    makeup_status: makeup ? 'scheduled' : null,
  },
];

const cohort = () => {
  const pending = missed().filter((m) => m.pending).length;
  const members = [
    member('u-avery', 'Avery', 'Collins', 50),
    member('u-priya', 'Priya', 'Natarajan', 50),
    ...(samAdded ? [member(SAM, 'Sam', 'Ortiz', 0, pending)] : []),
  ];
  return {
    id: COHORT_ID,
    organization_id: 'org-1',
    course_id: 'course-ff1',
    name: 'Recruit Academy, Fall 2026',
    start_date: dayKey(zoneDay(-13)),
    status: 'in_progress',
    date_roll_policy: 'skip',
    requires_rsvp: false,
    auto_create_records: true,
    created_at: '2026-09-01T12:00:00Z',
    course_name: 'Firefighter I',
    class_count: CLASSES.length,
    member_count: members.length,
    classes: CLASSES,
    members,
  };
};

async function mockCohort(page: Page) {
  await page.route('**/api/v1/training/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1/training', '');
    const base = `/cohorts/${COHORT_ID}`;
    if (path === '/skills-testing/candidates')
      return json(route, [{ id: SAM, name: 'Sam Ortiz', member_reference: 'Recruit' }]);
    if (path === `${base}/members` && req.method() === 'POST') {
      samAdded = true;
      return json(route, { success_count: 1, errors: [], warnings: [] });
    }
    if (path === `${base}/members/${SAM}/missed-classes`) return json(route, missed());
    if (path === `${base}/members/${SAM}/missed-classes/c1/credit` && req.method() === 'POST') {
      credited = true;
      return json(route, { missed_class: missed()[0], warnings: [] });
    }
    if (path === `${base}/members/${SAM}/missed-classes/c2/makeup` && req.method() === 'POST') {
      makeup = req.postDataJSON() as Record<string, unknown>;
      return json(route, { missed_class: missed()[1], warnings: [] });
    }
    if (path === base) return json(route, cohort());
    return json(route, []);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8bs-late-recruit', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'training.view', 'training.manage'] });
  await mockCohort(page);
  await page.goto(`/training/cohorts/${COHORT_ID}`);
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const panel = page.getByRole('dialog', { name: 'Classes Sam Ortiz missed' });

  await recordShots(page, '8bs-late-recruit', async (shot) => {
    await shot('hook', async () => {
      const rosterTab = seen(page.getByRole('button', { name: /^Roster/ }));
      await rosterTab.waitFor();
      await page.waitForTimeout(600);
      await tap(page, rosterTab);
      const add = seen(page.getByRole('button', { name: 'Add member' }));
      await add.waitFor();
      await tap(page, add);
      const search = page.getByRole('searchbox', { name: 'Search members by name' });
      await search.waitFor();
      await tap(page, search);
      await search.pressSequentially('Ortiz', { delay: 60 });
      const sam = page.getByRole('button', { name: /Sam Ortiz/ });
      await sam.waitFor();
      await page.waitForTimeout(300);
      await tap(page, sam);
      await panel.waitFor();
      if (!samAdded) throw new Error('the add was not sent');
    });
    await shot('missed', async () => {
      await seen(panel.getByText('Fire Behavior')).waitFor();
      await page.waitForTimeout(1200);
    });
    await shot('credit', async () => {
      const first = panel.getByRole('listitem').filter({ hasText: 'Orientation and PPE' });
      await tap(page, first.getByRole('button', { name: 'Credit as completed' }));
      const confirm = page.getByRole('dialog', { name: 'Credit this class?' });
      await confirm.waitFor();
      await page.waitForTimeout(1500);
      await tap(page, confirm.getByRole('button', { name: 'Credit as completed' }));
      await seen(panel.getByText('Credited as completed')).waitFor();
      if (!credited) throw new Error('the credit was not sent');
    });
    await shot('makeup', async () => {
      const second = panel.getByRole('listitem').filter({ hasText: 'Fire Behavior' });
      await tap(page, second.getByRole('button', { name: 'Schedule make-up' }));
      const date = second.locator('input[type="date"]');
      await date.waitFor();
      await date.fill(dayKey(zoneDay(3)));
      await page.waitForTimeout(500);
      await tap(page, second.getByRole('button', { name: 'Schedule', exact: true }));
      await seen(second.getByText(/^Make-up session (?!starts)/)).waitFor();
      if (!makeup) throw new Error('the make-up was not sent');
      await page.waitForTimeout(600);
    });
  });
});
