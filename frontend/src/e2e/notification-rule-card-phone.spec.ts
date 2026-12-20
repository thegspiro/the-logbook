import { expect, test } from '@playwright/test';
import { TEST_USER, json, signIn } from './helpers';

/**
 * A notification rule's card put its name and description in one row with the
 * status, edit, delete and on/off controls. Those controls do not shrink, so on
 * a phone they took most of the row and left the rule's own text a column one
 * word wide: "Screening / due / reminders". When the card is too narrow for
 * both, the controls wrap under the text, and the name keeps the card's width.
 */

const NAME = 'Screening due reminders';
const PERMISSIONS = [...TEST_USER.permissions, 'notifications.view', 'notifications.manage'];

const RULE = {
  id: 'rule-screening',
  organization_id: 'org-1',
  name: NAME,
  description: 'Emails a member as a medical screening falls due.',
  trigger: 'medical_screening_expiry',
  category: 'training',
  channel: 'email',
  enabled: true,
  enforced: true,
  created_at: '2026-12-01T15:00:00Z',
  updated_at: '2026-12-01T15:00:00Z',
};

for (const viewport of [
  { name: 'iPhone 390x844', width: 390, height: 844 },
  { name: 'small phone 360x740', width: 360, height: 740 },
]) {
  test(`keeps a rule's name on one line at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await signIn(page, { permissions: PERMISSIONS });
    await page.route('**/api/v1/notifications/rules**', (route) => route.fulfill(json({ rules: [RULE], total: 1 })));
    await page.goto('/notifications?tab=rules');

    const name = page.getByRole('heading', { name: NAME, exact: true });
    await expect(name).toBeVisible();
    await expect(page.getByRole('switch', { name: new RegExp(`^${NAME}`) })).toBeVisible();

    const lineHeight = await name.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    const height = await name.evaluate((el) => el.getBoundingClientRect().height);
    expect(height).toBeLessThan(lineHeight * 1.5);
  });
}
