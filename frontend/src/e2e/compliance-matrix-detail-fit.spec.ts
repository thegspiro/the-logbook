import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * A member's requirement row shares its card with the member queue, so how much
 * room it has depends on the card and not on the window. Its four columns were
 * switched on by the window's width: from 768px up to a small laptop the name
 * column shrank below the length of its words, and the requirement's name ran
 * across its own progress bar.
 */

const NAME = 'CPR Certification Current';

const openMatrix = async (page: Page) => {
  await signIn(page, { permissions: ['training.manage'] });
  await page.route('**/api/v1/training/compliance-matrix', (route) =>
    route.fulfill(
      json({
        generated_at: '2026-11-20T12:45:00Z',
        as_of: '2026-11-20',
        requirements: [{ id: 'req-cpr', name: NAME, requirement_type: 'certification', frequency: 'biannual' }],
        members: [
          {
            user_id: 'u1',
            member_name: 'Brooks, Alex',
            completion_pct: 0,
            standing: 'non_compliant',
            requirements_met: 0,
            requirements_total: 1,
            requirements: [
              {
                requirement_id: 'req-cpr',
                requirement_name: NAME,
                as_of: '2026-11-20',
                status: 'expired',
                expiry_date: '2026-03-14',
              },
            ],
          },
        ],
      })
    )
  );
  await page.goto('/training/admin?page=dashboard&tab=compliance');
};

for (const width of [768, 1024, 1180, 1280, 1920]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('the requirement name does not run into its progress', async ({ page }) => {
      await openMatrix(page);
      const name = page.getByText(NAME, { exact: true }).last();
      await expect(name).toBeVisible();

      const overlap = await name.evaluate((el) => {
        const words = document.createRange();
        words.selectNodeContents(el);
        const text = words.getBoundingClientRect();
        const progress = el.parentElement?.nextElementSibling?.getBoundingClientRect();
        if (!progress) throw new Error('the row has no progress column');
        const across = Math.min(text.right, progress.right) - Math.max(text.left, progress.left);
        const down = Math.min(text.bottom, progress.bottom) - Math.max(text.top, progress.top);
        return across > 0 && down > 0 ? Math.round(across) : 0;
      });
      expect(overlap).toBe(0);
    });
  });
}
