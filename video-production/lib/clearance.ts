import type { Page, Route } from '@playwright/test';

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

const answer = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

/**
 * What a member's profile asks for besides who they are and their clearance,
 * kept plain so a capture reaches the clearance card: a department running
 * only the named modules, no tiers named, no leave on record.
 */
export async function mockPlainProfile(page: Page, since: string, modules: string[] = ['minutes']): Promise<void> {
  const plain: [string, unknown][] = [
    ['**/api/v1/organization/modules', { configured: true, enabled_modules: modules, module_settings: {} }],
    ['**/api/v1/hours-board/status', { enabled: false }],
    ['**/api/v1/users/me/crew', { members: [] }],
    ['**/api/v1/integrations/connected', []],
    ['**/api/v1/compliance/event-requirements/members/**', []],
    ['**/api/v1/finance/my-budgets/summary', { ownsAny: false }],
    ['**/api/v1/training/waivers/requests/attention', { decides: false, pending: 0 }],
    ['**/api/v1/meetings/waiver-requests/attention', { decides: false, pending: 0 }],
    ['**/api/v1/users/*/leaves-of-absence**', []],
    ['**/api/v1/admin-hours/compliance/**', []],
    ['**/api/v1/users/membership-tiers/names', { tiers: [] }],
    [
      '**/api/v1/users/contact-info-enabled',
      { enabled: true, show_email: true, show_phone: false, show_mobile: false },
    ],
    [
      '**/api/v1/users/me/profile-visibility',
      { email: false, personal_email: false, phone: false, mobile: false, address: false },
    ],
    ['**/api/v1/users/*/supervisor', { member_id: 'member', current: null, history: [] }],
    [
      '**/api/v1/users/*/service-history',
      {
        user_id: 'member',
        hire_date: since,
        periods: [],
        credited_days: 1500,
        credited_years: 4.1,
        prior_days: 0,
        effective_service_start: since,
        is_recorded: false,
        is_estimated: false,
        default_rejoin_credit: 'continue',
      },
    ],
  ];
  for (const [url, body] of plain) await page.route(url, (route) => answer(route, body));
}
