import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  decoyOrigin,
  decoyQr,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
} from '../../lib/recorder';

/**
 * Short 8BE — "Your Public Form Asks Visitors to Sign In".
 *
 * On a phone. A visitor with no session opens the public Station Tour Request
 * form, which still requires a sign-in, and is told so above the fields (the
 * page says it up front now, rather than after Submit). The form manager opens
 * Forms → Share and ticks Allow submissions without signing in; the PATCH
 * clears `require_authentication` (asserted) and the footnote changes. Back as
 * the visitor, the form submits and shows Submission Received (asserted).
 *
 * The visitor is the same browser with the session flag removed, so the
 * reload loads no user, as a private window would. Both cuts between the two
 * people happen off camera. The Share dialog's QR code is swapped for a decoy
 * (`decoyQr`), so nothing on screen can be scanned.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const SLUG = 'station-tour';
const form = {
  id: 'form-tour',
  organization_id: 'org-1',
  name: 'Station Tour Request',
  description: 'Bring a class, a scout troop or your family to see the station and the trucks.',
  category: 'public_outreach',
  status: 'published',
  allow_multiple_submissions: true,
  require_authentication: true,
  notify_on_submission: true,
  is_public: true,
  allow_embed: false,
  public_slug: SLUG,
  version: 1,
  is_template: false,
  field_count: 3,
  submission_count: 0,
  created_at: '2026-09-01T15:00:00Z',
  updated_at: '2026-09-01T15:00:00Z',
  published_at: '2026-09-01T15:00:00Z',
};

const FIELDS = [
  ['f-name', 'Your name', 'text', true],
  ['f-group', 'Group or school', 'text', false],
  ['f-notes', 'What would you like to see?', 'textarea', false],
].map(([id, label, field_type, required], i) => ({ id, label, field_type, required, sort_order: i }));

let patched: Record<string, unknown> | null = null;
let submittedData: Record<string, unknown> | null = null;

async function mockForms(page: Page) {
  await page.route(`**/api/public/v1/forms/${SLUG}`, (route) =>
    json(route, {
      id: form.id,
      name: form.name,
      description: form.description,
      category: form.category,
      allow_multiple_submissions: form.allow_multiple_submissions,
      require_authentication: form.require_authentication,
      fields: FIELDS,
      organization_name: 'Oakville Fire Department',
    })
  );
  await page.route(`**/api/public/v1/forms/${SLUG}/submit`, (route) => {
    if (form.require_authentication)
      return json(route, { detail: 'Authentication is required to submit this form' }, 401);
    submittedData = (route.request().postDataJSON() as { data: Record<string, unknown> }).data;
    return json(route, { id: 'sub-1', form_name: form.name, submitted_at: new Date().toISOString(), message: null });
  });
  await page.route('**/api/v1/forms/summary**', (route) =>
    json(route, {
      total_forms: 1,
      published_forms: 1,
      draft_forms: 0,
      total_submissions: 0,
      submissions_this_month: 0,
      public_forms: 1,
    })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/forms',
    (route) => json(route, { forms: [form], total: 1, skip: 0, limit: 50 })
  );
  await page.route(`**/api/v1/forms/${form.id}`, (route) => {
    const method = route.request().method();
    if (method === 'PATCH' || method === 'PUT') {
      patched = route.request().postDataJSON() as Record<string, unknown>;
      Object.assign(form, patched);
    }
    return json(route, { ...form, fields: FIELDS, integrations: [] });
  });
}

const visitor = async (page: Page) => {
  await page.evaluate(() => localStorage.removeItem('has_session'));
  await page.goto(`/f/${SLUG}`);
  await page.getByLabel('Your name').waitFor();
  await settle(page);
};

const seen = (l: Locator) => l.locator('visible=true').first();

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8be-public-form', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  // The Share dialog's Public URL field is built from the browser's origin.
  await decoyOrigin(page);
  await signIn(page, { permissions: ['forms.view', 'forms.manage'] });
  await mockForms(page);
  await prepare(page);
  await visitor(page);
  const notice = seen(page.getByText('Sign in to submit this form'));
  await notice.waitFor();

  await recordShots(page, '8be-public-form', async (shot) => {
    await shot('refused', async () => {
      await page.getByLabel('Your name').fill('Morgan Ellis');
      await page.getByLabel('Group or school').fill('Oakville Elementary, 2nd grade');
      await page.waitForTimeout(600);
      await centre(page, notice);
      await page.waitForTimeout(3000);
    });
    await shot('share', async () => {
      await offCamera(async () => {
        await page.evaluate(() => localStorage.setItem('has_session', '1'));
        await page.goto('/forms');
        await seen(page.getByRole('button', { name: 'Share', exact: true })).waitFor();
        await settle(page);
      });
      await page.waitForTimeout(700);
      const share = seen(page.getByRole('button', { name: 'Share', exact: true }));
      await centre(page, share);
      await tap(page, share);
      const box = page.locator('#share-allow-anonymous');
      await box.waitFor();
      await decoyQr(page.locator(`#qr-${SLUG}`).locator('..'));
      await centre(page, box);
      await page.waitForTimeout(1200);
      await tap(page, box);
      await seen(page.getByText('Anyone can submit this form without signing in.', { exact: false })).waitFor();
      if (patched?.['require_authentication'] !== false) throw new Error('require_authentication was not cleared');
      await page.waitForTimeout(1500);
      await centre(page, seen(page.getByText('Anyone can submit this form without signing in.', { exact: false })));
      await page.waitForTimeout(2000);
    });
    await shot('works', async () => {
      await offCamera(() => visitor(page));
      await page.getByLabel('Your name').fill('Morgan Ellis');
      await page.getByLabel('Group or school').fill('Oakville Elementary, 2nd grade');
      const submit = seen(page.getByRole('button', { name: /^Submit/ }));
      await centre(page, submit);
      await tap(page, submit);
      await seen(page.getByText('Submission Received')).waitFor();
      if (submittedData?.['f-name'] !== 'Morgan Ellis') throw new Error('the submission did not carry the answers');
      await page.waitForTimeout(2500);
    });
  });
});
