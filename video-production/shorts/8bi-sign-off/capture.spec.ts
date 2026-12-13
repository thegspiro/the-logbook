import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8BI — "An Applicant Is Waiting on Your Signature".
 *
 * On a phone, as the Fire Chief, who holds no prospective_members permission
 * at all: the dashboard's Needs you names the applicant waiting on their
 * sign-off (`GET /prospective-members/my-sign-offs`), Review opens the
 * Sign-offs page, where the President has signed and the Chief has not. Sign
 * as Fire Chief takes an optional note; the capture asserts the approval was
 * posted for the chief's role with that note.
 *
 * The refusal of Convert until every signature is in is the server's
 * (conversion checks every required stage); the last line narrates it over
 * the signed page rather than staging a second sign-in.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

let signed: Record<string, unknown> | null = null;

const pending = () =>
  signed
    ? []
    : [
        {
          prospect_id: 'p-dana',
          first_name: 'Dana',
          last_name: 'Whitfield',
          pipeline_name: 'Volunteer Firefighter',
          step_id: 'step-signoff',
          step_name: 'Officer Sign-off',
          step_description: 'The President and the Fire Chief approve the applicant before the membership vote.',
          roles_to_sign: [{ role: 'fire_chief', label: 'Fire Chief' }],
          required_roles: [
            { role: 'president', label: 'President', signed: true },
            { role: 'fire_chief', label: 'Fire Chief', signed: false },
          ],
        },
      ];

async function mockSignOffs(page: Page) {
  await page.route('**/api/v1/prospective-members/my-sign-offs**', (route) => json(route, pending()));
  await page.route('**/api/v1/prospective-members/prospects/p-dana/approve-step', (route) => {
    signed = route.request().postDataJSON() as Record<string, unknown>;
    return json(route, { prospect_id: 'p-dana', step_id: 'step-signoff', step_completed: true });
  });
  // The rest of the dashboard: a quiet week.
  await page.route('**/api/v1/scheduling/my-shifts**', (route) => json(route, { shifts: [], total: 0 }));
  await page.route('**/api/v1/scheduling/shifts/open**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 24, shifts: 2, calls: 5 }, months: [], years: [], all_time: { hours: 640 } })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8bi-sign-off', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  // No prospective_members permission: the page needs none.
  await signIn(page, { permissions: ['scheduling.view', 'events.view'] });
  await mockSignOffs(page);
  await page.goto('/dashboard');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const dialog = page.getByRole('dialog', { name: 'Sign as Fire Chief' });

  await recordShots(page, '8bi-sign-off', async (shot) => {
    await shot('hook', async () => {
      const item = seen(page.getByText('Dana Whitfield is waiting on your sign-off'));
      await item.waitFor();
      await centre(page, item);
    });
    await shot('page', async () => {
      const review = seen(page.getByRole('button', { name: 'Review' }));
      await tap(page, review);
      await page.waitForURL('**/prospective-members/sign-offs');
      await settle(page);
      const chips = seen(page.getByRole('list', { name: 'Required approvals' }));
      await chips.waitFor();
      await centre(page, chips);
      await page.waitForTimeout(500);
    });
    await shot('sign', async () => {
      await tap(page, seen(page.getByRole('button', { name: 'Sign as Fire Chief' })));
      await dialog.waitFor();
      const note = dialog.getByRole('textbox');
      await tap(page, note);
      await note.pressSequentially('Met with Dana on Tuesday. Good fit for B shift.', { delay: 25 });
      await tap(page, dialog.getByRole('button', { name: 'Sign', exact: true }));
      await seen(page.getByText(/Signed as Fire Chief\. Officer Sign-off is complete for Dana Whitfield\./)).waitFor();
      if (!signed || signed['role'] !== 'fire_chief' || !String(signed['notes'] ?? '').startsWith('Met with Dana'))
        throw new Error(`the sign-off was not sent with its role and note: ${JSON.stringify(signed)}`);
    });
    await shot('convert', async () => {
      await seen(page.getByText('Nothing is waiting on you')).waitFor();
      await page.waitForTimeout(800);
    });
  });
});
