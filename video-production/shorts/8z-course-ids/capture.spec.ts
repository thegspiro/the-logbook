import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8Z — "Your Course Requirement Shows Everyone Incomplete".
 *
 * On a phone, as a training officer. The department's CPR requirement was
 * built before the course picker, so `required_courses` holds the two typed
 * names rather than library ids; its details show them raw and the editor
 * shows each as "Course no longer in the library". Both are removed, the two
 * library courses picked, and the save for everyone is asserted to send the
 * two course ids and nothing else in `required_courses`.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const stamp = '2025-03-04T15:00:00Z';
const course = (id: string, name: string, code: string, training_type: string, credit_hours: number) => ({
  id,
  organization_id: 'org-1',
  name,
  code,
  training_type,
  credit_hours,
  duration_hours: credit_hours,
  active: true,
  created_at: stamp,
  updated_at: stamp,
});
const COURSES = [
  course('crs-cpr', 'CPR/AED for Healthcare Providers', 'BLS-1', 'certification', 4),
  course('crs-fa', 'First Aid', 'FA-1', 'certification', 3),
  course('crs-hazmat', 'Hazmat Awareness Refresher', 'HM-A', 'continuing_education', 2),
  course('crs-ics', 'ICS-100', 'IS-100', 'certification', 3),
  course('crs-ladder', 'Ladder Operations', 'TRK-2', 'skills_practice', 2),
];

let requirement: Record<string, unknown> = {
  id: 'req-cpr',
  organization_id: 'org-1',
  name: 'CPR & First Aid',
  description: 'Every member holds current CPR and first aid.',
  requirement_type: 'courses',
  training_type: 'certification',
  source: 'department',
  frequency: 'biannual',
  due_date_type: 'rolling',
  rolling_period_months: 24,
  required_courses: ['CPR/AED for Healthcare Providers', 'First Aid'],
  applies_to_all: true,
  required_membership_types: [],
  required_roles: [],
  required_positions: [],
  category_ids: [],
  is_editable: true,
  active: true,
  created_at: stamp,
  updated_at: stamp,
};
let patch: Record<string, unknown> | null = null;

async function mockTraining(page: Page) {
  await page.route('**/api/v1/training/courses**', (route) => json(route, COURSES));
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements?**', (route) => json(route, [requirement]));
  await page.route('**/api/v1/training/requirements/req-cpr', (route) => {
    if (route.request().method() !== 'PATCH') return json(route, requirement);
    patch = route.request().postDataJSON() as Record<string, unknown>;
    requirement = { ...requirement, required_courses: patch.required_courses };
    return json(route, requirement);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8z-course-ids', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: ['training.view', 'training.manage'] });
  await mockTraining(page);
  await page.goto('/training/admin?page=setup&tab=requirements');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const dialog = page.getByRole('dialog').last();

  await recordShots(page, '8z-course-ids', async (shot) => {
    await shot('hook', async () => {
      const name = seen(page.getByText('CPR & First Aid', { exact: true }));
      await centre(page, name);
      await page.waitForTimeout(1000);
    });
    await shot('names', async () => {
      await tap(page, seen(page.getByRole('button', { name: 'Expand details' })));
      const typed = seen(page.getByText('CPR/AED for Healthcare Providers, First Aid'));
      await centre(page, typed);
      await page.waitForTimeout(1200);
    });
    await shot('pick', async () => {
      await tap(page, seen(page.getByRole('button', { name: 'Edit CPR & First Aid' })));
      const search = seen(dialog.getByPlaceholder('Search by course name or code…'));
      await centre(page, search);
      await seen(dialog.getByText('Course no longer in the library')).waitFor();
      await page.waitForTimeout(1400);
      await tap(page, seen(dialog.getByRole('button', { name: 'Remove unavailable course' })));
      await tap(page, seen(dialog.getByRole('button', { name: 'Remove unavailable course' })));
      await tap(page, seen(dialog.getByRole('checkbox', { name: /CPR\/AED for Healthcare Providers/ })));
      await tap(page, seen(dialog.getByRole('checkbox', { name: /^First Aid/ })));
      await seen(dialog.getByRole('button', { name: 'Remove First Aid' })).waitFor();
      await page.waitForTimeout(800);
    });
    await shot('save', async () => {
      const submit = seen(page.getByRole('button', { name: 'Update Requirement' }));
      await centre(page, submit);
      await tap(page, submit);
      const forEveryone = seen(page.getByRole('button', { name: 'Save for everyone' }));
      await forEveryone.waitFor();
      await page.waitForTimeout(900);
      await tap(page, forEveryone);
      await seen(page.getByText('Requirement updated')).waitFor();
      const sent = (patch as Record<string, unknown> | null)?.required_courses;
      if (JSON.stringify(sent) !== JSON.stringify(['crs-cpr', 'crs-fa']))
        throw new Error(`saved required_courses ${JSON.stringify(sent)}`);
      const linked = seen(page.getByText('CPR/AED for Healthcare Providers, First Aid'));
      await centre(page, linked);
      await page.waitForTimeout(1500);
    });
  });
});
