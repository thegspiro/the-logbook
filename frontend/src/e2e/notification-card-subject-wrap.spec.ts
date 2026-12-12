import { expect, test, type Page } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * A notification's subject is one truncated line, which is right while the
 * card is a row in a list. Opening the card shows the full message but kept
 * the subject cut off, and nothing else on the card repeats it, so on a phone
 * "Your equipment request was declined: Structural Firefighting Gloves" could
 * only ever be read as "Your equipment re…". An opened card shows its whole
 * subject.
 */

const SUBJECT = 'Your equipment request was declined: Structural Firefighting Gloves';

const NOTICE = {
  id: 'n-gear',
  subject: SUBJECT,
  message: 'The quartermaster declined your request for Structural Firefighting Gloves.',
  category: 'inventory',
  read: false,
  pinned: false,
  sent_at: new Date(Date.now() - 5 * 60_000).toISOString(),
  created_at: new Date(Date.now() - 5 * 60_000).toISOString(),
  action_url: '/inventory/my-equipment',
};

async function mockInbox(page: Page) {
  await page.route('**/api/v1/notifications/my?**', (route) =>
    route.fulfill(json({ logs: [NOTICE], total: 1, skip: 0, limit: 10 }))
  );
  await page.route('**/api/v1/notifications/my/unread-count**', (route) => route.fulfill(json({ unread_count: 1 })));
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) =>
    route.fulfill(json({ categories: { inventory: 1 } }))
  );
  await page.route('**/api/v1/notifications/my/*/read**', (route) => route.fulfill(json({ ok: true })));
}

for (const viewport of [
  { name: 'iPhone 390x844', width: 390, height: 844 },
  { name: 'small phone 360x740', width: 360, height: 740 },
]) {
  test(`shows the whole subject of an opened notification at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await signIn(page);
    await mockInbox(page);
    await page.goto('/notifications?tab=inbox');

    const header = page.getByRole('button', { name: new RegExp(`^${SUBJECT}`) });
    await header.click();
    await expect(header).toHaveAttribute('aria-expanded', 'true');

    const subject = header.getByText(SUBJECT, { exact: true });
    const clipped = await subject.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(clipped).toBeLessThanOrEqual(1);
  });
}
