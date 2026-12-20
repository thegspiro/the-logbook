import { expect, test } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';

/**
 * The donor-name review in a campaign's Public website dialog, on a phone.
 *
 * Each row holds a checkbox, the name and its gift date, and the Approve and
 * Decline buttons. The name's column took a zero starting width, so the row
 * never wrapped: the buttons stayed beside it and a name such as "Free pizza
 * for B shift" was drawn a few letters to a line. jsdom does no layout, so
 * this is checked in a browser.
 */

const STAMP = '2026-01-01T00:00:00Z';

const campaign = {
  id: 'cmp-rescue',
  organizationId: 'org-1',
  name: 'Rescue Equipment Fund',
  description: 'New extrication tools for Rescue 1.',
  campaignType: 'equipment',
  goalAmount: 40000,
  currentAmount: 12450,
  startDate: '2026-01-01',
  endDate: null,
  status: 'active',
  publicPageEnabled: true,
  publicShowGoal: true,
  publicShowRaised: true,
  publicShowProgress: true,
  publicDonorDisplay: 'names',
  publicPageUrl: null,
  publicSlug: 'rescue-equipment-fund',
  heroImageUrl: null,
  thankYouMessage: null,
  allowAnonymous: true,
  minimumDonation: null,
  suggestedAmounts: null,
  isRestricted: false,
  restrictionPurpose: null,
  createdBy: TEST_USER.id,
  createdAt: STAMP,
  updatedAt: STAMP,
};

const names = [
  { donationId: 'don-pizza', name: 'Free pizza for B shift', donationDate: STAMP, status: 'pending' },
  { donationId: 'don-alvarez', name: 'Lena Alvarez', donationDate: STAMP, status: 'approved' },
];

test.use({ viewport: { width: 390, height: 844 } });

test('a waiting donor name keeps a readable width on a phone', async ({ page }) => {
  await signIn(page, { permissions: [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage'] });
  await page.route('**/api/v1/organization/modules', (route) =>
    route.fulfill(json({ configured: true, enabled_modules: ['grants'], module_settings: {} }))
  );
  await page.route('**/api/v1/grants/public-names/waiting', (route) =>
    route.fulfill(json([{ campaignId: campaign.id, waiting: 1 }]))
  );
  await page.route('**/api/v1/grants/campaigns**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/public-names')) return route.fulfill(json(names));
    if (path.endsWith('/grants/campaigns')) return route.fulfill(json([campaign]));
    return route.fallback();
  });

  await page.goto('/grants/campaigns');
  await page.getByRole('button', { name: `Public website for ${campaign.name}` }).click();
  const review = page.getByRole('dialog').getByRole('region', { name: 'Names to review' });
  const name = review.getByText('Free pizza for B shift', { exact: true });
  await expect(name).toBeVisible();

  // One line of text is about 20px tall; squeezed, the name ran to five.
  const box = await name.boundingBox();
  expect(box?.height ?? Infinity).toBeLessThan(30);
  // The buttons go under the name rather than beside it.
  const approve = await review.getByRole('button', { name: 'Approve Free pizza for B shift' }).boundingBox();
  expect(approve?.y ?? 0).toBeGreaterThan((box?.y ?? 0) + (box?.height ?? 0));
});
