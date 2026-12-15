import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { course } from '../14-cohorts-01-syllabus/course';

/**
 * Training Officer Part 2, December 2026 insert — "Department
 * Qualifications", on a landscape tablet.
 *
 * Training Admin › Curriculum › Qualifications starts with no department
 * qualifications. The officer adds Rescue Swimmer with a description (the
 * POST is asserted). In the Course Library they edit Surface Water Rescue and
 * set Certifies to it (the PATCH is asserted to carry its code), and the card
 * then reads "Certifies: Rescue Swimmer". Back on Qualifications, the row
 * names the course that certifies it.
 *
 * The officer holds training.manage without members.manage, as the script's
 * production note asks: the Certifies field's hint then says a built-in
 * qualification needs the Manage members permission. The built-in list is
 * the backend's QUALIFICATIONS, and the code is the one
 * department_qualification_service derives from the name. Every name is
 * invented.
 */

const SCREEN = { width: 1180, height: 820 };
const PERMISSIONS = ['training.manage', 'training.view', 'members.view'];

const BUILT_IN = [
  { code: 'firefighter_i', label: 'Firefighter I', positions: ['firefighter'] },
  { code: 'firefighter_ii', label: 'Firefighter II', positions: ['firefighter'] },
  { code: 'driver_operator', label: 'Driver / Operator', positions: ['driver'] },
  { code: 'emt', label: 'EMT', positions: ['ems'] },
  { code: 'aemt', label: 'Advanced EMT', positions: ['ems'] },
  { code: 'officer_in_charge', label: 'Officer in Charge', positions: ['officer', 'captain', 'lieutenant'] },
  { code: 'paramedic', label: 'Paramedic', positions: ['ems', 'paramedic'] },
  { code: 'driver_trainer', label: 'Driver Trainer', positions: ['driver'] },
  { code: 'officer_trainer', label: 'Officer Trainer', positions: ['officer', 'captain', 'lieutenant'] },
];

const NAME = 'Rescue Swimmer';
const CODE = 'dept_rescue_swimmer';
const DESCRIPTION = 'Pass the pool swim test and the Surface Water Rescue course.';
const SWR_ID = 'crs-swr';

interface Row {
  id: string;
  code: string;
  label: string;
  description: string | null;
  holders: number;
  seats: string[];
  courses: string[];
}

const COURSES: Record<string, unknown>[] = [
  course('crs-ff1', 'Firefighter I', 'FF1', 160, { grants_qualification: 'firefighter_i' }),
  course('crs-evoc', 'Emergency Vehicle Operations', 'EVOC', 16, { grants_qualification: 'driver_operator' }),
  course('crs-hazmat', 'Hazmat Operations', 'HMO', 24),
  course(SWR_ID, 'Surface Water Rescue', 'SWR', 12, {
    description: 'Throw bags, reach and wade rescues, and the swim to a conscious victim.',
    expiration_months: 24,
  }),
  course('crs-rope', 'Rope Rescue Technician', 'RRT', 40),
  course('crs-cpr', 'CPR and AED', 'CPR', 4, { training_type: 'refresher', expiration_months: 24 }),
];

const state = {
  department: [] as Row[],
  created: [] as Record<string, unknown>[],
  patched: [] as Record<string, unknown>[],
};

const catalogue = () => ({ built_in: BUILT_IN, department: state.department });

async function mock(page: Page) {
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/qualifications',
    (route) => json(route, catalogue())
  );
  await page.route(
    (url) => url.pathname === '/api/v1/qualifications/department',
    (route) => {
      const body = route.request().postDataJSON() as { label: string; description: string | null };
      state.created.push(body);
      state.department.push({
        id: 'dq-swimmer',
        code: CODE,
        label: body.label,
        description: body.description,
        holders: 0,
        seats: [],
        courses: [],
      });
      return json(route, catalogue(), 201);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/courses',
    (route) => json(route, COURSES)
  );
  await page.route(
    (url) => url.pathname === `/api/v1/training/courses/${SWR_ID}`,
    (route) => {
      if (route.request().method() !== 'PATCH')
        return json(
          route,
          COURSES.find((c) => c.id === SWR_ID)
        );
      const body = route.request().postDataJSON() as Record<string, unknown>;
      state.patched.push(body);
      const index = COURSES.findIndex((c) => c.id === SWR_ID);
      const saved = { ...COURSES[index], ...body };
      COURSES[index] = saved;
      // As the catalogue does: a course that certifies a department
      // qualification is listed on its row.
      for (const row of state.department) {
        if (row.code === body.grants_qualification) row.courses = ['Surface Water Rescue'];
      }
      return json(route, saved);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-compliance-04-qualifications', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/training/admin?page=curriculum&tab=qualifications');

  const main = page.getByRole('main');
  const own = main.locator('.card').filter({ has: page.getByRole('heading', { name: 'Department qualifications' }) });
  const builtIn = main.locator('.card').filter({ has: page.getByRole('heading', { name: 'Built-in qualifications' }) });
  await own.getByText('None defined yet.').waitFor();
  await builtIn.getByText('Officer Trainer', { exact: true }).waitFor();
  await settle(page);

  await recordShots(page, '16-compliance-04-qualifications', async (shot) => {
    await shot('where', async () => {
      await centre(page, builtIn);
      await page.waitForTimeout(1200);
      await centre(page, own);
    });
    await shot('add', async () => {
      await tap(page, own.getByRole('button', { name: 'Add', exact: true }));
      const name = own.locator('#department-qualification-label');
      await tap(page, name);
      await name.pressSequentially(NAME, { delay: 70 });
      const description = own.locator('#department-qualification-description');
      await tap(page, description);
      await description.pressSequentially(DESCRIPTION, { delay: 35 });
    });
    await shot(
      'save',
      async () => {
        await tap(page, own.getByRole('button', { name: 'Save qualification' }));
        await expect.poll(() => state.created).toEqual([{ label: NAME, description: DESCRIPTION }]);
        await own.getByText(NAME, { exact: true }).waitFor();
        await expect(own.getByText('0 members have it · no seat requires it yet')).toBeVisible();
      },
      async () => {
        await page.goto('/training/admin?page=curriculum&tab=courses');
        await main.getByRole('button', { name: 'Edit Surface Water Rescue' }).waitFor();
        await settle(page);
      }
    );

    const dialog = page.getByRole('dialog', { name: 'Edit Course' });
    const certifies = dialog.locator('#course-grants-qualification');
    await shot('course', async () => {
      const edit = main.getByRole('button', { name: 'Edit Surface Water Rescue' });
      await centre(page, edit);
      await tap(page, edit);
      await certifies.waitFor();
      await centre(page, certifies);
      await choose(page, certifies, CODE);
      await expect(certifies).toHaveValue(CODE);
    });
    await shot('permission', async () => {
      await centre(page, dialog.getByText('needs the Manage members permission', { exact: false }));
    });
    await shot(
      'badge',
      async () => {
        const update = dialog.getByRole('button', { name: 'Update Course' });
        await centre(page, update);
        await tap(page, update);
        await expect.poll(() => state.patched.length).toBe(1);
        expect(state.patched[0]).toMatchObject({ grants_qualification: CODE });
        await dialog.waitFor({ state: 'detached' });
        const badge = main.getByText(`Certifies: ${NAME}`, { exact: true });
        await badge.waitFor();
        await centre(page, badge);
      },
      async () => {
        await page.goto('/training/admin?page=curriculum&tab=qualifications');
        await own.getByText('certified by Surface Water Rescue', { exact: false }).waitFor();
        await settle(page);
      }
    );
    await shot('seats', async () => {
      await centre(page, own);
    });
  });
});
