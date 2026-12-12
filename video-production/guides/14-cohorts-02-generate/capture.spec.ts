import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { LOCATIONS, PERMISSIONS, RECRUIT_SCHOOL, RS_ID, SYLLABUS } from '../14-cohorts-01-syllabus/course';
import {
  COHORT_ID,
  COHORT_NAME,
  COHORT_ROOM,
  MEMBERS,
  RECRUIT_IDS,
  START,
  cohortClasses,
  cohortMember,
  cohortRecord,
  preview,
  type Override,
} from './schedule';

/**
 * Multi-Class Courses & Cohorts, Chapter 3 — "Generating a Cohort", on a
 * landscape tablet.
 *
 * From Records → Course Cohorts the officer starts a cohort of Recruit School
 * for the fall, from Monday, October 4, on Tuesdays and Thursdays in the
 * Station 1 Classroom, with weekends rolled to the next weekday. The preview
 * flags the Fire Behavior night, when the classroom is already booked; giving
 * that class the apparatus bay re-checks it at once (the override is
 * asserted). Veterans Day is ticked and the schedule recalculated, so the
 * class that fell on it moves to the Friday. Four recruits are picked, a
 * matching pipeline is built, and the generate request is asserted in full.
 * Every name and number is invented. The browser clock is fixed at 9 AM on
 * Monday, September 13, 2027, three weeks before the intake.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(new Date('2027-09-13T00:00:00Z'), 9, 0);

const PAST = {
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
  previews: [] as Record<string, unknown>[],
  created: null as null | Record<string, unknown>,
  detail: null as null | ReturnType<typeof cohortRecord>,
};

async function mockCohorts(page: Page) {
  await page.route('**/api/v1/locations**', (route) => json(route, LOCATIONS));
  await page.route(
    (url) => url.pathname === '/api/v1/training/courses',
    (route) => json(route, [RECRUIT_SCHOOL])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, MEMBERS)
  );
  await page.route('**/api/v1/training/cohorts/preview', (route) => {
    const body = route.request().postDataJSON() as Parameters<typeof preview>[0];
    state.previews.push(body as Record<string, unknown>);
    return json(route, preview(body));
  });
  await page.route(
    (url) => url.pathname === '/api/v1/training/cohorts',
    (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as Parameters<typeof preview>[0] & {
          member_user_ids?: string[];
        };
        state.created = body as Record<string, unknown>;
        const rows = preview(body).classes;
        state.detail = cohortRecord(
          cohortClasses(rows),
          (body.member_user_ids ?? []).map((id) => cohortMember(id))
        );
        return json(route, state.detail, 201);
      }
      return json(route, state.detail ? [state.detail, PAST] : [PAST]);
    }
  );
  await page.route(`**/api/v1/training/cohorts/${COHORT_ID}`, (route) =>
    state.detail ? json(route, state.detail) : json(route, { detail: 'Not found' }, 404)
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 14-cohorts-02-generate', async ({ page }) => {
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
  await mockCohorts(page);
  await page.goto('/training/admin?page=records&tab=cohorts');
  await settle(page);

  const main = page.getByRole('main');
  const next = main.getByRole('button', { name: 'Next', exact: true });
  await main.getByText(PAST.name).waitFor();

  await recordShots(page, '14-cohorts-02-generate', async (shot) => {
    await shot('hook', async () => {
      await centre(page, main.getByRole('button', { name: 'New cohort' }).first());
    });
    await shot('course', async () => {
      await tap(page, main.getByRole('button', { name: 'New cohort' }).first());
      await choose(page, main.locator('#cohort-course'), RS_ID);
      const name = main.locator('#cohort-name');
      await expect(name).not.toHaveValue('');
      await name.fill('');
      await name.pressSequentially(COHORT_NAME, { delay: 45 });
    });
    await shot('schedule', async () => {
      await tap(page, next);
      const start = main.locator('#cohort-start');
      await start.waitFor();
      await centre(page, start);
      await start.fill(START);
      for (const day of ['Tue', 'Thu']) {
        await tap(page, main.getByRole('button', { name: day, exact: true }));
      }
    });
    await shot('policy', async () => {
      await choose(page, main.locator('#cohort-policy'), 'next_business_day');
    });
    await shot('room', async () => {
      await choose(page, main.locator('#cohort-location'), COHORT_ROOM);
    });
    await shot('preview', async () => {
      await tap(page, next);
      await main.getByText(/15 classes from/).waitFor();
      expect(state.previews.at(-1)).toMatchObject({
        course_id: RS_ID,
        start_date: START,
        meeting_days: [1, 3],
        date_roll_policy: 'next_business_day',
        location_id: COHORT_ROOM,
      });
    });
    await shot('clash', async () => {
      const clash = main.getByText('Location already booked: "Company Officers Meeting"');
      await centre(page, clash);
    });
    await shot('reroom', async () => {
      await choose(page, main.getByLabel('Room for Fire Behavior'), 'loc-bay');
      await expect
        .poll(() =>
          (state.previews.at(-1)?.classes as Override[] | undefined)?.find((o) => o.course_class_id === 'cls-5')
        )
        .toMatchObject({ location_id: 'loc-bay' });
      await expect(main.getByText('Location already booked', { exact: false })).toHaveCount(0);
      await main.getByText('Station 2 Apparatus Bay — chosen for this class').waitFor();
    });
    await shot('sources', async () => {
      await centre(page, main.getByText('Burn Tower — from the syllabus'));
    });
    await shot('holidays', async () => {
      await centre(page, main.getByText('Holidays in this range'));
    });
    await shot('recalc', async () => {
      await tap(page, main.getByRole('button', { name: 'Nov 11, 2027' }));
      await tap(page, main.getByRole('button', { name: 'Recalculate' }));
      const moved = main.getByText('Moved from 2027-11-11 to 2027-11-12 — 2027-11-11 is a blackout date.');
      await moved.waitFor();
      expect(state.previews.at(-1)).toMatchObject({ blackout_dates: ['2027-11-11'] });
      await centre(page, moved);
    });
    await shot('skip', async () => {
      await centre(page, main.getByText('Skip this class').nth(11));
    });
    await shot('roster', async () => {
      await tap(page, next);
      await main.getByRole('heading', { name: 'Who is taking this course?' }).waitFor();
      for (const id of RECRUIT_IDS) {
        const m = MEMBERS.find((x) => x.id === id);
        await tap(page, main.getByRole('checkbox', { name: new RegExp(`${m?.first_name} ${m?.last_name}`) }));
      }
      await main.getByText('4 selected').waitFor();
    });
    await shot('pipeline', async () => {
      await tap(page, next);
      await main.getByRole('heading', { name: 'Ready to generate' }).waitFor();
      const build = main.getByRole('checkbox', { name: 'Build a matching pipeline' });
      await centre(page, build);
      await expect(build).toBeChecked();
    });
    await shot('generate', async () => {
      await tap(page, main.getByRole('button', { name: 'Generate 15 classes' }));
      await page.waitForURL(`**/training/cohorts/${COHORT_ID}`);
      await settle(page);
      await main.getByRole('heading', { name: COHORT_NAME }).waitFor();
    });
    await shot('detail', async () => {
      await centre(page, main.getByText('Orientation', { exact: true }).first());
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });

  expect(state.created).toMatchObject({
    course_id: RS_ID,
    name: COHORT_NAME,
    start_date: START,
    meeting_days: [1, 3],
    date_roll_policy: 'next_business_day',
    blackout_dates: ['2027-11-11'],
    location_id: COHORT_ROOM,
    generate_program: true,
    member_user_ids: RECRUIT_IDS,
  });
  const overrides = (state.created?.classes as Override[] | undefined) ?? [];
  expect(overrides.find((o) => o.course_class_id === 'cls-5')).toMatchObject({ location_id: 'loc-bay' });
  expect(overrides.filter((o) => o.skip)).toEqual([]);
  expect(SYLLABUS).toHaveLength(15);
});
