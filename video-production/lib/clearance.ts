import type { Page } from '@playwright/test';

/**
 * Whether a member is cleared to staff (GET /users/{id}/clearance), which every
 * member profile asks for on whichever tab it opens. Answers for an operational
 * member nothing holds, seen by somebody who may know why but may not change it:
 * the member, or a members-manager who does not confirm clearance.
 */
export async function mockClearance(page: Page): Promise<void> {
  await page.route('**/api/v1/users/*/clearance', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        applies: true,
        cleared: true,
        can_see_reason: true,
        can_change: false,
        can_add: false,
        reasons: [],
        leave_start: null,
        leave_end: null,
        holds: [],
      }),
    })
  );
}
