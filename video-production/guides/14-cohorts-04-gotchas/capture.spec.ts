import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import {
  LOCATIONS,
  PERMISSIONS,
  RECRUIT_SCHOOL,
  RS_ID,
  SUBJECT_COURSES,
  SYLLABUS,
  patternOffsets,
  type CourseClassRow,
} from '../14-cohorts-01-syllabus/course';
import {
  COHORT_ID,
  COHORT_NAME,
  COHORT_ROOM,
  RECRUIT_IDS,
  START,
  cohortClasses,
  cohortMember,
  cohortRecord,
  preview,
} from '../14-cohorts-02-generate/schedule';

/**
 * Multi-Class Courses & Cohorts, Chapters 5 and 6 — "Three Things That Trip
 * People Up", on a landscape tablet.
 *
 * In the syllabus builder Ladders is moved above the breathing-apparatus
 * class (the reorder is asserted): its day stays day 9 and the next row's
 * label reads "5 days earlier". Fill from pattern re-spaces the list (the
 * autofill is asserted). The fall cohort, already running, keeps the order it
 * was generated with. The difference between a cohort and a recurring
 * session is narrated over the cohort list, and the wrap-up closes there.
 * Every name and number is invented. The browser clock is fixed at 9 AM on
 * Wednesday, October 20, 2027.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(new Date('2027-10-20T00:00:00Z'), 9, 0);

const running = cohortRecord(
  cohortClasses(
    preview({
      start_date: START,
      blackout_dates: ['2027-11-11'],
      location_id: COHORT_ROOM,
      classes: [{ course_class_id: 'cls-5', location_id: 'loc-bay' }],
    }).classes,
    (i) => (i < 5 ? { status: 'completed', checked_in_count: 4 } : {})
  ),
  RECRUIT_IDS.map((id) => cohortMember(id, { progress_percentage: 33 })),
  { status: 'in_progress' }
);
const SPRING = {
  ...cohortRecord([], []),
  id: 'coh-spring27',
  name: 'Recruit School — Spring 2027',
  start_date: '2027-03-01',
  end_date: '2027-04-20',
  status: 'completed',
  class_count: 15,
  member_count: 6,
};

const state = {
  classes: SYLLABUS.map((c) => ({ ...c })) as CourseClassRow[],
  reorder: null as null | string[],
  autofill: null as null | Record<string, unknown>,
};

async function mockAll(page: Page) {
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/locations**', (route) => json(route, LOCATIONS));
  await page.route(
    (url) => url.pathname === '/api/v1/training/courses',
    (route) => json(route, [RECRUIT_SCHOOL, ...SUBJECT_COURSES])
  );
  const base = `/api/v1/training/courses/${RS_ID}/classes`;
  await page.route(
    (url) => url.pathname.startsWith(base),
    (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === `${base}/reorder`) {
        const ids = (request.postDataJSON() as { class_ids: string[] }).class_ids;
        state.reorder = ids;
        state.classes = ids
          .map((id) => state.classes.find((c) => c.id === id))
          .filter((c): c is CourseClassRow => Boolean(c))
          .map((c, i) => ({ ...c, sequence: i + 1 }));
        return json(route, state.classes);
      }
      if (path === `${base}/autofill`) {
        const body = request.postDataJSON() as { meeting_days: number[]; start_weekday?: number };
        state.autofill = body;
        const offsets = patternOffsets(state.classes.length, body.meeting_days, body.start_weekday ?? 0);
        state.classes = state.classes.map((c, i) => ({ ...c, day_offset: offsets[i] ?? c.day_offset }));
        return json(route, state.classes);
      }
      return json(route, state.classes);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/cohorts',
    (route) => json(route, [running, SPRING])
  );
  await page.route(`**/api/v1/training/cohorts/${COHORT_ID}`, (route) => json(route, running));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 14-cohorts-04-gotchas', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mockAll(page);
  await page.goto('/training/admin?page=curriculum&tab=courses');
  await settle(page);

  const main = page.getByRole('main');
  const manage = main.getByRole('button', { name: 'Manage classes for Recruit School' });
  await manage.waitFor();
  const dialog = page.getByRole('dialog', { name: 'Classes for Recruit School' });
  const row = (name: string) => dialog.locator('li').filter({ hasText: name });

  await recordShots(page, '14-cohorts-04-gotchas', async (shot) => {
    await shot('hook', async () => {
      await tap(page, manage);
      await row('Ladders').waitFor();
      await centre(page, row('Ladders'));
    });
    await shot('one', async () => {
      await row('Ladders').getByText('Day 9').waitFor();
    });
    await shot('reorder', async () => {
      await tap(page, row('Ladders').getByRole('button', { name: 'Move class earlier' }));
      await expect.poll(() => state.reorder?.slice(0, 3)).toEqual(['cls-1', 'cls-3', 'cls-2']);
      await row('SCBA Operations').getByText('5 days earlier').waitFor();
    });
    await shot('label', async () => {
      await centre(page, row('SCBA Operations'));
    });
    await shot('respace', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Fill from pattern' }));
      const apply = dialog.getByRole('button', { name: 'Apply to all 15 classes' });
      await centre(page, apply);
      await tap(page, apply);
      await expect.poll(() => state.autofill).toMatchObject({ meeting_days: [1, 3], start_weekday: 0 });
      await row('Ladders').getByText('Day 2').waitFor();
      await centre(page, row('SCBA Operations'));
    });
    await shot('two', async () => {
      await page.goto(`/training/cohorts/${COHORT_ID}`);
      await settle(page);
      await main.getByRole('heading', { name: COHORT_NAME }).waitFor();
      await centre(page, main.getByText('SCBA Operations', { exact: true }).first());
    });
    await shot('why', async () => {
      await page.waitForTimeout(800);
    });
    await shot('three', async () => {
      await page.goto('/training/admin?page=records&tab=cohorts');
      await settle(page);
      await main.getByText(SPRING.name).waitFor();
      await centre(page, main.getByText(COHORT_NAME).first());
    });
    await shot('recurring', async () => {
      await page.waitForTimeout(800);
    });
    await shot('cohort', async () => {
      await page.waitForTimeout(800);
    });
    await shot('wrap', async () => {
      await page.waitForTimeout(800);
    });
    await shot('spring', async () => {
      await centre(page, main.getByRole('button', { name: 'New cohort' }).first());
    });
    await shot('next', async () => {
      await page.waitForTimeout(800);
    });
  });
});
