import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  ZONE,
  centre,
  choose,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import {
  LADDERS_ID,
  LOCATIONS,
  PERMISSIONS,
  RECRUIT_SCHOOL,
  RS_ID,
  SUBJECT_COUNT,
  SUBJECT_COURSES,
  course,
  courseClass,
  patternOffsets,
  type CourseClassRow,
} from './course';

/**
 * Multi-Class Courses & Cohorts, Chapters 1 and 2 — "Building the Syllabus",
 * on a landscape tablet.
 *
 * From the Course Library the officer opens Recruit School's classes, adds
 * Orientation on day zero and the breathing-apparatus class the next day,
 * creates Ladders from inside the builder (the course POST is asserted) and
 * puts it two days later. The other twelve are added off camera; Fill from
 * pattern spaces all fifteen on Tuesdays and Thursdays from a Monday start
 * (the autofill POST is asserted), and the drill night is switched off for
 * certification credit (the PATCH is asserted). Every name and number is
 * invented. The browser clock is fixed at 9 AM.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(zoneDay(0), 9, 0);

const state = {
  catalog: SUBJECT_COURSES.filter((c) => c.id !== LADDERS_ID) as Record<string, unknown>[],
  classes: [] as CourseClassRow[],
  createdCourse: null as null | Record<string, unknown>,
  added: [] as Record<string, unknown>[],
  autofill: null as null | Record<string, unknown>,
  patched: null as null | Record<string, unknown>,
};

const catalogName = (id: unknown) => {
  const hit = state.catalog.find((c) => c.id === id);
  return { name: (hit?.name as string) ?? 'Course', code: (hit?.code as string) ?? null };
};

async function mockSyllabus(page: Page) {
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/locations**', (route) => json(route, LOCATIONS));
  await page.route(
    (url) => url.pathname === '/api/v1/training/courses',
    async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        state.createdCourse = body;
        const created = course(LADDERS_ID, String(body.name), String(body.code ?? ''), Number(body.credit_hours ?? 3));
        state.catalog.push(created);
        return json(route, created, 201);
      }
      return json(route, [RECRUIT_SCHOOL, ...state.catalog]);
    }
  );
  const base = `/api/v1/training/courses/${RS_ID}/classes`;
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === `${base}/autofill`) {
        const body = request.postDataJSON() as { meeting_days: number[]; start_weekday?: number };
        state.autofill = body;
        const offsets = patternOffsets(state.classes.length, body.meeting_days, body.start_weekday ?? 0);
        state.classes = state.classes.map((c, i) => ({ ...c, day_offset: offsets[i] ?? c.day_offset }));
        return json(route, state.classes);
      }
      if (path === base && request.method() === 'POST') {
        const body = request.postDataJSON() as Record<string, unknown>;
        state.added.push(body);
        const { name, code } = catalogName(body.class_course_id);
        const row = {
          ...courseClass(0, Number(body.day_offset ?? 0)),
          id: `cls-new-${state.classes.length + 1}`,
          sequence: state.classes.length + 1,
          class_course_id: String(body.class_course_id),
          class_course_name: name,
          class_course_code: code,
          section_name: (body.section_name as string) ?? null,
          start_time: (body.start_time as string) ?? '19:00',
          duration_minutes: Number(body.duration_minutes ?? 180),
          counts_toward_certification: body.counts_toward_certification !== false,
        };
        state.classes.push(row);
        return json(route, row, 201);
      }
      if (path !== base && request.method() === 'PATCH') {
        const id = path.slice(base.length + 1);
        const body = request.postDataJSON() as Record<string, unknown>;
        state.patched = body;
        state.classes = state.classes.map((c) => (c.id === id ? { ...c, ...body } : c));
        return json(
          route,
          state.classes.find((c) => c.id === id)
        );
      }
      return json(route, state.classes);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 14-cohorts-01-syllabus', async ({ page }) => {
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
  await mockSyllabus(page);
  await page.goto('/training/admin?page=curriculum&tab=courses');
  await settle(page);

  const main = page.getByRole('main');
  const manage = main.getByRole('button', { name: 'Manage classes for Recruit School' });
  await manage.waitFor();
  const dialog = page.getByRole('dialog', { name: 'Classes for Recruit School' });
  const form = dialog.locator('form');
  const row = (name: string) => dialog.locator('li').filter({ hasText: name });

  async function addClass(courseId: string, day: number) {
    await tap(page, dialog.getByRole('button', { name: 'Add class' }).first());
    await form.waitFor();
    await centre(page, form);
    await choose(page, form.locator('#class-course'), courseId);
    await page.waitForTimeout(500);
    if (day > 0) {
      const offset = form.locator('#class-offset');
      await offset.fill('');
      await offset.pressSequentially(String(day), { delay: 120 });
    }
  }
  async function submitClass(expected: number) {
    await tap(page, form.getByRole('button', { name: 'Add class' }));
    await expect.poll(() => state.classes.length).toBe(expected);
    await form.waitFor({ state: 'detached' });
  }

  await recordShots(page, '14-cohorts-01-syllabus', async (shot) => {
    await shot('hook', async () => {
      await centre(page, main.getByText('Recruit School', { exact: true }).first());
    });
    await shot('better', async () => {
      await page.waitForTimeout(800);
    });
    await shot('pieces', async () => {
      await page.waitForTimeout(800);
    });
    await shot('container', async () => {
      await centre(page, manage);
    });
    await shot('manage', async () => {
      await tap(page, manage);
      await dialog.getByText('No classes on this syllabus').waitFor();
    });
    await shot('add', async () => {
      await addClass('crs-orient', 0);
    });
    await shot('first', async () => {
      await centre(page, form.locator('#class-offset'));
      await page.waitForTimeout(600);
      await submitClass(1);
    });
    await shot('second', async () => {
      await addClass('crs-scba', 1);
      await submitClass(2);
    });
    await shot('create', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Add class' }).first());
      await form.waitFor();
      await centre(page, form);
      await tap(page, form.getByRole('button', { name: 'Create a new course' }));
      const modal = page.getByRole('dialog', { name: 'Add New Course' });
      await modal.locator('#course-name').waitFor();
      await modal.locator('#course-name').pressSequentially('Ladders', { delay: 70 });
      await modal.locator('#course-code').pressSequentially('LAD', { delay: 90 });
      await modal.locator('#course-training-type').selectOption('certification');
      const credits = modal.locator('#course-credit-hours');
      await centre(page, credits);
      await credits.pressSequentially('3', { delay: 90 });
      await tap(page, modal.getByRole('button', { name: 'Create Course' }));
      await modal.waitFor({ state: 'detached' });
      await expect(form.locator('#class-course')).toHaveValue(LADDERS_ID);
      expect(state.createdCourse).toMatchObject({ name: 'Ladders', code: 'LAD' });
    });
    await shot('third', async () => {
      const offset = form.locator('#class-offset');
      await centre(page, offset);
      await offset.fill('');
      await offset.pressSequentially('3', { delay: 120 });
      await submitClass(3);
    });
    await shot('labels', async () => {
      await centre(page, row('Ladders'));
      await row('Ladders').getByText('2 days later').waitFor();
    });
    await shot('rest', async () => {
      await offCamera(async () => {
        // The other twelve, added the same way. Placeholder spacing until
        // Fill from pattern re-spaces the lot.
        for (let i = state.classes.length; i < SUBJECT_COUNT; i += 1) {
          state.classes.push({ ...courseClass(i, i * 2), counts_toward_certification: true });
        }
        // A reload, not a close and reopen: the syllabus GET is held in the
        // app's response cache, which still has three classes.
        await page.reload();
        await settle(page);
        await manage.waitFor();
        await manage.click();
        await row('Skills Review').waitFor();
        await dialog.getByRole('heading', { name: 'Classes', exact: true }).scrollIntoViewIfNeeded();
      });
      await page.waitForTimeout(1200);
    });
    await shot('pattern', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Fill from pattern' }));
      await dialog.getByText('Fill offsets from a meeting pattern').waitFor();
    });
    await shot('days', async () => {
      const tue = dialog.getByRole('button', { name: 'Tue', exact: true });
      await centre(page, tue);
      await expect(tue).toHaveAttribute('aria-pressed', 'true');
      await choose(page, dialog.locator('#pattern-start'), '0');
    });
    await shot('apply', async () => {
      await tap(page, dialog.getByRole('button', { name: `Apply to all ${SUBJECT_COUNT} classes` }));
      await expect.poll(() => state.autofill).toMatchObject({ meeting_days: [1, 3], start_weekday: 0 });
      await row('Skills Review').getByText('Day 51').waitFor();
      await centre(page, row('Skills Review'));
    });
    await shot('credit', async () => {
      const drill = row('Company Drill Night');
      await centre(page, drill);
      await tap(page, drill.getByRole('button', { name: 'Edit class' }));
      const box = form.getByRole('checkbox', { name: 'Counts toward certification requirements' });
      await centre(page, box);
      await tap(page, box);
      await expect(box).not.toBeChecked();
    });
    await shot('save', async () => {
      await tap(page, form.getByRole('button', { name: 'Save class' }));
      await expect.poll(() => state.patched).toMatchObject({ counts_toward_certification: false });
      await form.waitFor({ state: 'detached' });
      await centre(page, row('Company Drill Night'));
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });

  expect(state.added.map((b) => b.class_course_id)).toEqual(['crs-orient', 'crs-scba', LADDERS_ID]);
  expect(state.added.map((b) => b.day_offset ?? 0)).toEqual([0, 1, 3]);
});
