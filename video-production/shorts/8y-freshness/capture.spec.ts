import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8Y — "Taken Within the Last 180 Days".
 *
 * On a phone, as a training officer. The recruit academy's one-time CPR
 * requirement links the library course and has no freshness window. The
 * editor's Require a recent completion is switched on (it defaults to 180
 * days), and the save for everyone is asserted to send `recency_days: 180`
 * with the course link untouched; the details then read "Completed within the
 * last 180 days".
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
  name: 'Recruit Academy CPR',
  description: 'Every recruit holds CPR before the first live drill.',
  requirement_type: 'courses',
  training_type: 'certification',
  source: 'department',
  frequency: 'one_time',
  required_courses: ['crs-cpr'],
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
    requirement = { ...requirement, ...patch };
    return json(route, requirement);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8y-freshness', async ({ page }) => {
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

  await recordShots(page, '8y-freshness', async (shot) => {
    await shot('hook', async () => {
      await tap(page, seen(page.getByRole('button', { name: 'Expand details' })));
      const linked = seen(page.getByText('CPR/AED for Healthcare Providers', { exact: true }));
      await centre(page, linked);
      await page.waitForTimeout(1200);
    });
    await shot('window', async () => {
      await tap(page, seen(page.getByRole('button', { name: 'Edit Recruit Academy CPR' })));
      const toggle = seen(dialog.getByRole('checkbox', { name: 'Require a recent completion' }));
      await centre(page, toggle);
      await seen(dialog.getByText(/Off: a completion counts however long ago/)).waitFor();
      await page.waitForTimeout(1500);
    });
    await shot('set', async () => {
      await tap(page, seen(dialog.getByRole('checkbox', { name: 'Require a recent completion' })));
      await seen(dialog.getByText(/an officer can.t credit a record from outside the/)).waitFor();
      await page.waitForTimeout(1000);
      await tap(page, seen(dialog.getByRole('button', { name: '180 days' })));
      await page.waitForTimeout(1200);
    });
    await shot('save', async () => {
      const submit = seen(page.getByRole('button', { name: 'Update Requirement' }));
      await centre(page, submit);
      await tap(page, submit);
      const forEveryone = seen(page.getByRole('button', { name: 'Save for everyone' }));
      await forEveryone.waitFor();
      await page.waitForTimeout(800);
      await tap(page, forEveryone);
      await seen(page.getByText('Requirement updated')).waitFor();
      const sent = patch as Record<string, unknown> | null;
      if (sent?.recency_days !== 180 || JSON.stringify(sent.required_courses) !== JSON.stringify(['crs-cpr']))
        throw new Error(`saved ${JSON.stringify(sent)}`);
      const window = seen(page.getByText('Completed within the last 180 days'));
      await centre(page, window);
      await page.waitForTimeout(1800);
    });
  });
});
