import { expect, test, type Page } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * A department's own qualifications, from defining one to putting it on a
 * member — as the training officer, who can manage training and cannot
 * manage members.
 *
 * The profile half is the reason this is a browser test. The card used to be
 * a member manager's only, so two things have to hold for the training
 * officer that no single component test sees together: the page shows them
 * the card at all, and inside it a built-in qualification is listed without
 * the buttons the server would refuse.
 */

const BUILT_IN = [
  { code: 'driver_operator', label: 'Driver / Operator', positions: ['driver'] },
  { code: 'paramedic', label: 'Paramedic', positions: ['ems', 'paramedic'] },
];

interface Definition {
  id: string;
  code: string;
  label: string;
  description: string | null;
  holders: number;
  seats: string[];
}

const SWIMMER: Definition = {
  id: 'dq-1',
  code: 'dept_rescue_swimmer',
  label: 'Rescue Swimmer',
  description: 'Annual pool test and open-water checkout',
  holders: 0,
  seats: [],
};

const TILLER: Definition = {
  id: 'dq-2',
  code: 'dept_tiller_operator',
  label: 'Tiller Operator',
  description: null,
  holders: 3,
  seats: ['Tiller'],
};

const held = (id: string, code: string, label: string, departmentDefined: boolean) => ({
  id,
  user_id: 'member-2',
  qualification_code: code,
  label,
  positions: [],
  granted_on: '2026-12-11',
  expires_on: null,
  notes: null,
  source: 'manual',
  in_force: true,
  department_defined: departmentDefined,
});

const TRAINING_OFFICER = ['members.view', 'training.view', 'training.manage'];

const mockProfile = async (page: Page) => {
  await page.route(
    '**/api/v1/users/member-2/service-history',
    (route) =>
      void route.fulfill(
        json({
          user_id: 'member-2',
          hire_date: null,
          periods: [],
          credited_days: 0,
          credited_years: 0,
          prior_days: 0,
          effective_service_start: null,
          is_recorded: false,
        })
      )
  );
  await page.route(
    '**/api/v1/users/member-2/supervisor',
    (route) => void route.fulfill(json({ member_id: 'member-2', current: null, history: [] }))
  );
};

test.describe('department qualifications', () => {
  test('a training officer defines one in Training admin', async ({ page }) => {
    await signIn(page, { permissions: TRAINING_OFFICER });
    let department = [TILLER];
    await page.route(
      '**/api/v1/qualifications',
      (route) => void route.fulfill(json({ built_in: BUILT_IN, department }))
    );
    await page.route('**/api/v1/qualifications/department', async (route) => {
      expect(route.request().method()).toBe('POST');
      expect(route.request().postDataJSON()).toEqual({
        label: 'Rescue Swimmer',
        description: 'Annual pool test and open-water checkout',
      });
      department = [SWIMMER, TILLER];
      await route.fulfill(json({ built_in: BUILT_IN, department }, 201));
    });

    await page.goto('/training/admin?page=curriculum&tab=qualifications');

    await expect(page.getByRole('heading', { name: 'Department qualifications' })).toBeVisible();
    await expect(page.getByText('3 members have it · qualifies for Tiller')).toBeVisible();
    // In use, so it cannot be deleted from here.
    await expect(page.getByRole('button', { name: 'Delete Tiller Operator' })).toBeDisabled();

    await page.getByTestId('admin-hub-body').getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByLabel('Name').fill('Rescue Swimmer');
    await page.getByLabel(/Description/).fill('Annual pool test and open-water checkout');
    await page.getByRole('button', { name: 'Save qualification' }).click();

    await expect(page.getByText('0 members have it · no seat requires it yet')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete Rescue Swimmer' })).toBeEnabled();
  });

  test('a training officer puts it on a member, and cannot change a built-in one', async ({ page }) => {
    await signIn(page, { memberRecord: true, permissions: TRAINING_OFFICER });
    await mockProfile(page);
    await page.route(
      '**/api/v1/qualifications',
      (route) => void route.fulfill(json({ built_in: BUILT_IN, department: [SWIMMER, TILLER] }))
    );
    const paramedic = held('q-1', 'paramedic', 'Paramedic', false);
    const swimmer = held('q-2', 'dept_rescue_swimmer', 'Rescue Swimmer', true);
    await page.route('**/api/v1/users/member-2/qualifications', (route) => void route.fulfill(json([paramedic])));
    await page.route('**/api/v1/users/member-2/qualifications/dept_rescue_swimmer', async (route) => {
      expect(route.request().method()).toBe('PUT');
      await route.fulfill(json([paramedic, swimmer]));
    });

    await page.goto('/members/member-2?tab=training');

    const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Qualifications' }) });
    await card.scrollIntoViewIfNeeded();
    // Listed, without the buttons the server would refuse.
    await expect(card.getByRole('listitem').filter({ hasText: 'Paramedic' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Edit Paramedic' })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Remove Paramedic' })).toHaveCount(0);

    await card.getByRole('button', { name: 'Add', exact: true }).click();
    const picker = card.getByLabel('Qualification');
    // Only the department's own are on offer to a training officer.
    await expect(picker.getByRole('option')).toHaveText(['Select…', 'Rescue Swimmer', 'Tiller Operator']);
    await picker.selectOption('dept_rescue_swimmer');
    await card.getByRole('button', { name: 'Save qualification' }).click();

    await expect(card.getByRole('button', { name: 'Edit Rescue Swimmer' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Remove Rescue Swimmer' })).toBeVisible();
  });
});
