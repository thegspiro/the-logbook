import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';

/**
 * Email settings, Recipients tab: who received each automated message, by
 * message or by position. The rows are a list that opens in place, so the
 * check that matters at each width is that a long label wraps instead of
 * pushing the page sideways, and that a message's link opens its own template.
 */

const PERMISSIONS = [...TEST_USER.permissions, 'settings.manage'];

const template = (type: string, name: string) => ({
  id: `template-${type}`,
  organization_id: 'org-1',
  template_type: type,
  name,
  subject: name,
  html_body: '<p>Body</p>',
  is_active: true,
  attachments: [],
  available_variables: [],
});

const TEMPLATES = [
  template('welcome', 'Welcome Email'),
  template('shift_decline', 'Shift Decline Notice to the Shift Officer and Chief Officers'),
];

const report = {
  channel: 'email',
  days: 30,
  max_days: 90,
  since: '2026-11-11T12:00:00Z',
  until: '2026-12-11T12:00:00Z',
  total: 1284,
  member_count: 46,
  non_member_count: 18,
  hidden_count: 9,
  messages: [
    {
      key: 'shift_decline',
      label: 'Shift Decline Notice to the Shift Officer and Chief Officers',
      sensitive: false,
      subjects_hidden: false,
      withheld_subject_count: 0,
      total: 312,
      member_count: 2,
      non_member_count: 18,
      last_sent_at: '2026-12-11T06:42:00Z',
      recipients: [
        {
          user_id: 'u1',
          name: 'Rosalind Alvarez-Montgomery',
          positions: ['Chief', 'Training Officer', 'Apparatus Maintenance Coordinator'],
          count: 204,
          last_sent_at: '2026-12-11T06:42:00Z',
        },
        { user_id: 'u2', name: 'Mo Okafor', positions: ['Deputy Chief'], count: 90, last_sent_at: null },
      ],
      positions: [
        { position_id: 'p1', name: 'Chief', count: 204 },
        { position_id: 'p2', name: 'Deputy Chief', count: 90 },
      ],
      subjects: [],
    },
    {
      key: 'evaluation_overdue',
      label: 'Evaluation Overdue',
      sensitive: true,
      subjects_hidden: false,
      withheld_subject_count: 0,
      total: 9,
      member_count: 0,
      non_member_count: 0,
      last_sent_at: null,
      recipients: [],
      positions: [],
      subjects: [],
    },
  ],
  positions: [
    {
      position_id: 'p1',
      name: 'Chief',
      holders: [{ user_id: 'u1', name: 'Rosalind Alvarez-Montgomery' }],
      total: 212,
      messages: [
        {
          key: 'shift_decline',
          label: 'Shift Decline Notice to the Shift Officer and Chief Officers',
          count: 204,
          last_sent_at: '2026-12-11T06:42:00Z',
        },
      ],
      members: [
        { user_id: 'u1', name: 'Rosalind Alvarez-Montgomery', count: 180, current: true },
        { user_id: 'u2', name: 'Mo Okafor', count: 32, current: false },
      ],
    },
  ],
};

async function openRecipients(page: Page, viewport: { width: number; height: number }, search = '') {
  await page.setViewportSize(viewport);
  await signIn(page, { permissions: PERMISSIONS });
  await page.route(/\/api\/v1\/email-templates(\?.*)?$/, (route) => void route.fulfill(json(TEMPLATES)));
  await page.route('**/api/v1/message-history/recipients**', (route) => void route.fulfill(json(report)));
  await page.goto(`/communications/email-templates?tab=recipients${search}`);
  await expect(page.getByText('1,284 emails')).toBeVisible();
}

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow, 'the page scrolls sideways').toBeLessThanOrEqual(0);
}

const VIEWPORTS = [
  { name: 'iPhone 390x844', width: 390, height: 844 },
  { name: 'iPad 820x1180', width: 820, height: 1180 },
  { name: 'Laptop 1280x800', width: 1280, height: 800 },
];

test.describe('Email recipients tab', () => {
  for (const viewport of VIEWPORTS) {
    test(`a message opens to its recipients without widening the page — ${viewport.name}`, async ({ page }) => {
      await openRecipients(page, viewport);

      await page.getByRole('button', { name: /Shift Decline Notice/ }).click();

      const members = page.getByRole('list', { name: /Members who received Shift Decline Notice/ });
      await expect(members.getByText('Rosalind Alvarez-Montgomery')).toBeVisible();
      await expect(page.getByText(/Not matched to a member: 18/)).toBeVisible();
      await expectNoSidewaysScroll(page);
    });

    test(`a position opens to what its holders received — ${viewport.name}`, async ({ page }) => {
      await openRecipients(page, viewport, '&view=position');

      await page.getByRole('button', { name: /Chief/ }).click();

      await expect(page.getByRole('list', { name: 'Messages received as Chief' })).toBeVisible();
      await expect(page.getByText(/earlier holders while they held it: Mo Okafor \(32\)/)).toBeVisible();
      await expectNoSidewaysScroll(page);
    });
  }

  test("a message's template link opens that template", async ({ page }) => {
    await openRecipients(page, { width: 1280, height: 800 });
    await page.getByRole('button', { name: /Shift Decline Notice/ }).click();

    await page.getByRole('link', { name: 'Template and copies (CC)' }).click();

    await expect(page).toHaveURL(/tab=templates&template=shift_decline/);
    await expect(page.getByRole('button', { name: 'Send Test to Me' })).toBeVisible();
    await expect(page.getByLabel('Subject line')).toHaveValue(
      'Shift Decline Notice to the Shift Officer and Chief Officers'
    );
  });
});
