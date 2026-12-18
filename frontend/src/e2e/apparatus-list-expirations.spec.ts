import { expect, test } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';

// The apparatus list's Expirations column: each unit's registration,
// inspection, insurance and warranty dates as the server graded them.

const APPARATUS_TYPE = {
  id: 'type-1',
  organizationId: null,
  name: 'Engine',
  code: 'engine',
  description: null,
  category: 'fire',
  isSystem: true,
  defaultType: null,
  icon: null,
  color: '#991b1b',
  sortOrder: 1,
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const APPARATUS_STATUS = {
  id: 'status-1',
  organizationId: null,
  name: 'In Service',
  code: 'in_service',
  description: null,
  isSystem: true,
  defaultStatus: null,
  isAvailable: true,
  isOperational: true,
  requiresReason: false,
  isArchivedStatus: false,
  color: '#166534',
  icon: null,
  sortOrder: 1,
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const unit = (id: string, unitNumber: string, expirations: unknown[]) => ({
  id,
  unitNumber,
  name: null,
  year: null,
  make: null,
  model: null,
  apparatusTypeId: 'type-1',
  statusId: 'status-1',
  primaryStationId: null,
  currentMileage: null,
  currentHours: null,
  minStaffing: 4,
  isArchived: false,
  hasDeficiency: false,
  deficiencySince: null,
  requiredEvocLevelId: null,
  registrationExpiration: null,
  inspectionExpiration: null,
  insuranceExpiration: null,
  warrantyExpiration: null,
  expirations,
  apparatusType: APPARATUS_TYPE,
  statusRecord: APPARATUS_STATUS,
});

const APPARATUS_LIST = {
  items: [
    unit('a-1', 'Engine-1', [
      { kind: 'inspection', expiresOn: '2026-11-30', standing: 'expired', daysRemaining: -3 },
      { kind: 'registration', expiresOn: '2027-01-31', standing: 'expiring_soon', daysRemaining: 59 },
      { kind: 'warranty', expiresOn: '2029-09-30', standing: 'current', daysRemaining: 1000 },
    ]),
    unit('a-2', 'Engine-2', [{ kind: 'insurance', expiresOn: '2027-06-30', standing: 'current', daysRemaining: 200 }]),
    unit('a-3', 'Engine-3', []),
  ],
  total: 3,
  page: 1,
  pageSize: 25,
  totalPages: 1,
};

for (const viewport of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'laptop', width: 1280, height: 800 },
]) {
  test(`apparatus list shows graded expiration dates — ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await signIn(page, { permissions: [...TEST_USER.permissions, 'apparatus.view'] });
    await page.route('**/api/v1/apparatus**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/apparatus')) return void route.fulfill(json(APPARATUS_LIST));
      if (path.endsWith('/apparatus/types')) return void route.fulfill(json([APPARATUS_TYPE]));
      if (path.endsWith('/apparatus/statuses')) return void route.fulfill(json([APPARATUS_STATUS]));
      return void route.fulfill(json([]));
    });
    await page.goto('/apparatus');

    const row = (unitNumber: string) => page.getByRole('row').filter({ hasText: unitNumber });
    const cell = (unitNumber: string) => row(unitNumber).locator('td[data-label="Expirations"]');

    // Both dates needing attention, each graded; the current warranty is not.
    await expect(cell('Engine-1')).toContainText('Inspection Nov 30, 2026');
    await expect(cell('Engine-1')).toContainText('Expired 3 days ago');
    await expect(cell('Engine-1')).toContainText('Registration Jan 31, 2027');
    await expect(cell('Engine-1')).toContainText('Expires in 59 days');
    await expect(cell('Engine-1')).not.toContainText('Warranty');

    // Nothing needs attention: the next date due, without a countdown.
    await expect(cell('Engine-2')).toHaveText('Insurance Jun 30, 2027');

    await expect(cell('Engine-3')).toHaveText('None recorded');
    await expect(cell('Engine-3')).toBeVisible();
  });
}
