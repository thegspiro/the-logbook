import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * First-Time Setup, Chapter 4 — "Module Selection", on a landscape tablet,
 * opened by a short beat on step 3, the Encryption Key, which no chapter of
 * the script covers.
 *
 * It starts where 02-setup-01-organization ended: Oakville Fire Department is
 * created, Dana Whitfield is the signed-in System Owner, and the wizard is on
 * /onboarding/encryption-key. That state is planted off camera, the way the
 * app keeps it: the setup session id and its CSRF token in sessionStorage, the
 * wizard's draft (department name, type, logo, owner) in the persisted
 * `onboarding-storage` store, and the `has_session` hint for `/auth/me`.
 *
 * Followed as the app runs it, not as the script first wrote it:
 * - The key step has no skip. The box must be ticked before Confirm and
 *   Continue is enabled, and the confirmation is an attestation: the server
 *   cannot see where the key is kept (KNOWN_LIMITATIONS, "Key custody is
 *   attested, not checked"). The fingerprint shown is an obviously fake
 *   placeholder, not key material and not a real fingerprint.
 * - Modules is step 4 of 12, grouped Essential / Recommended / Optional (not
 *   the script's five categories). Cards offer Enable and Skip — there is no
 *   Later — and Members, Events and Documents read "Always on" instead
 *   (ALWAYS_ON_MODULE_IDS; ONBOARDING_ALWAYS_ON_MODULES on the server). Custom
 *   Forms is essential and on by default, but skippable. Pressing Enabled
 *   again leaves a module on; only Skip turns it off.
 * - The save sends only the enabled ids. Facilities is enabled and then
 *   skipped, so it is in the store as "ignored" and absent from the body.
 *
 * The key confirmation and the module save are both asserted by body and by
 * their session and CSRF headers. Any onboarding request this capture does not
 * expect answers 404 and fails the run at the end. The Positions step that
 * Continue lands on reads the rank and membership ladders; both are mocked.
 * Every name is invented, and every email is at example.com.
 */

const SCREEN = { width: 1180, height: 820 };

const DEPARTMENT = 'Oakville Fire Department';
const SESSION = 'onboarding-session-video';
const CSRF = 'csrf-video';
// Deliberately not a fingerprint of anything: the real one is 16 hex digits
// of an HMAC. This one reads as a placeholder on screen.
const FINGERPRINT = '0123456789abcdef';
const ORG_ID = 'org-1';

const OWNER = {
  first: 'Dana',
  last: 'Whitfield',
  username: 'dwhitfield',
  email: 'dana.whitfield@example.com',
};

/** What the save carries: the four essentials, five recommended and Minutes. */
const ENABLED = [
  'members',
  'events',
  'documents',
  'forms',
  'training',
  'inventory',
  'scheduling',
  'apparatus',
  'elections',
  'minutes',
];

interface Written {
  body: Record<string, unknown>;
  session: string | undefined;
  csrf: string | undefined;
}

interface State {
  key: Written | null;
  modules: Written | null;
  unexpected: string[];
}

const state: State = { key: null, modules: null, unexpected: [] };

const written = (request: Request): Written => ({
  body: request.postDataJSON() as Record<string, unknown>,
  session: request.headers()['x-session-id'],
  csrf: request.headers()['x-csrf-token'],
});

function onboarding(route: Route, request: Request) {
  const endpoint = new URL(request.url()).pathname.replace('/api/v1/onboarding/', '');
  switch (`${request.method()} ${endpoint}`) {
    case 'GET status':
      return json(route, {
        needs_onboarding: true,
        is_completed: false,
        current_step: state.key ? 3 : 2,
        total_steps: 12,
        steps_completed: {
          admin_user: { completed: true },
          key_custody: { completed: state.key !== null },
        },
        organization_name: DEPARTMENT,
      });
    case 'GET session/key-custody':
      return json(route, {
        key_fingerprint: FINGERPRINT,
        confirmed: state.key !== null,
      });
    case 'POST session/key-custody':
      state.key = written(request);
      return json(route, {
        success: true,
        message: 'Encryption key safekeeping confirmed',
        step: 'key_custody',
      });
    case 'POST session/modules':
      state.modules = written(request);
      return json(route, {
        success: true,
        message: 'Module configuration saved successfully',
        step: 'modules',
      });
    default:
      state.unexpected.push(`${request.method()} ${endpoint}`);
      return json(route, { detail: `Not in this guide: ${endpoint}` }, 404);
  }
}

const STAMP = '2026-12-01T15:00:00Z';
const rank = (code: string, name: string, order: number) => ({
  id: `rank-${code}`,
  organization_id: ORG_ID,
  rank_code: code,
  display_name: name,
  description: null,
  sort_order: order,
  is_active: true,
  eligible_positions: null,
  default_permission_count: 0,
  is_built_in: true,
  created_at: STAMP,
  updated_at: STAMP,
});

async function mockSetup(page: Page) {
  // The E2E fixtures first, for everything the app shell reads in passing;
  // the routes below are registered later, so they win where they overlap.
  await mockApi(page);
  // Still a fresh install as far as Welcome is concerned, so the first,
  // off-camera load stays on it instead of going to sign-in.
  await page.route('**/api/v1/auth/branding', (route) => json(route, { name: null, logo: null }));
  await page.route('**/api/v1/onboarding/**', (route) => onboarding(route, route.request()));
  // Read by loadUser() for the signed-in System Owner.
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, {
      ...TEST_USER,
      id: 'owner-1',
      username: OWNER.username,
      email: OWNER.email,
      first_name: OWNER.first,
      last_name: OWNER.last,
      membership_number: 'OFD-0001',
      permissions: ['*'],
    })
  );
  // The Positions step, where the last shot lands, reads both ladders.
  const ranks = [
    rank('firefighter', 'Firefighter', 0),
    rank('lieutenant', 'Lieutenant', 1),
    rank('captain', 'Captain', 2),
    rank('fire_chief', 'Fire Chief', 3),
  ];
  await page.route('**/api/v1/operational-ranks', (route) => json(route, ranks));
  await page.route('**/api/v1/operational-ranks?**', (route) => json(route, ranks));
  await page.route('**/api/v1/operational-ranks/validate**', (route) => json(route, { issues: [], total: 0 }));
  await page.route('**/api/v1/users/membership-tiers/config**', (route) =>
    json(route, {
      auto_advance: true,
      tiers: [
        { id: 'probationary', name: 'Probationary', years_required: 0, sort_order: 0, benefits: {} },
        {
          id: 'active',
          name: 'Active Member',
          years_required: 1,
          sort_order: 1,
          benefits: { voting_eligible: true, can_hold_office: true },
        },
      ],
      member_counts: { active: 1 },
    })
  );
}

/** The same round logo as 02-setup-01, drawn in the page so no image ships. */
async function drawLogo(page: Page): Promise<string> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const g = canvas.getContext('2d');
    if (!g) return '';
    g.fillStyle = '#991b1b';
    g.beginPath();
    g.arc(128, 128, 120, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#ffffff';
    g.lineWidth = 8;
    g.beginPath();
    g.arc(128, 128, 100, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#ffffff';
    g.font = 'bold 64px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('OFD', 128, 132);
    return canvas.toDataURL('image/png');
  });
  if (!url) throw new Error('could not draw the logo');
  return url;
}

/** Leave the browser as 02-setup-01 did: mid-setup, the owner signed in. */
async function resumeSetup(page: Page, logo: string) {
  await page.evaluate(
    ({ session, csrf, draft }) => {
      sessionStorage.setItem('onboarding_session_id', session);
      sessionStorage.setItem('onboarding_csrf_token', csrf);
      localStorage.setItem('onboarding-storage', JSON.stringify({ state: draft, version: 0 }));
      localStorage.setItem('has_session', '1');
    },
    {
      session: SESSION,
      csrf: CSRF,
      draft: {
        departmentName: DEPARTMENT,
        organizationType: 'fire_department',
        logoData: logo,
        systemOwnerFirstName: OWNER.first,
        systemOwnerLastName: OWNER.last,
        systemOwnerEmail: OWNER.email,
      },
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 02-setup-02-modules', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await mockSetup(page);
  await page.goto('/');
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Get Started' }).waitFor();
  await resumeSetup(page, await drawLogo(page));
  await page.goto('/onboarding/encryption-key');
  await main.getByRole('heading', { name: 'Keep the Encryption Key Safe' }).waitFor();
  await expect(main.getByText(FINGERPRINT, { exact: true })).toBeVisible();
  await expect(main.getByText('Step 3 of 12: Encryption Key')).toBeAttached();
  // A planted session, so the "setup session has ended" notice stays away.
  await expect(page.getByText('Your setup session has ended')).toHaveCount(0);
  await settle(page);
  await page.waitForTimeout(1000);

  const acknowledge = main.getByRole('checkbox', {
    name: /A copy of ENCRYPTION_KEY and ENCRYPTION_SALT is stored somewhere other/,
  });
  const confirm = main.getByRole('button', { name: 'Confirm and Continue' });
  const count = main.locator('.split-row-main');
  const enable = (name: string) => main.getByRole('button', { name: `Enable ${name}`, exact: true });
  const enabled = (name: string) => main.getByRole('button', { name: `Enabled ${name}`, exact: true });
  const card = (name: string) => main.getByRole('group', { name, exact: true });

  await recordShots(page, '02-setup-02-modules', async (shot) => {
    await shot('key', async () => {
      await page.waitForTimeout(1500);
      await centre(page, main.getByText('ENCRYPTION_KEY', { exact: true }).first());
    });

    await shot('safe', async () => {
      await centre(page, main.getByText('If they are lost, nothing can recover your data').first());
      await page.waitForTimeout(3500);
      await centre(page, main.getByText('If they are stored with your backups').first());
      await page.waitForTimeout(3500);
      await centre(page, main.getByText(/a password manager or a sealed record held by the chief/));
    });

    await shot('confirm', async () => {
      await centre(page, main.getByText(FINGERPRINT, { exact: true }));
      await expect(acknowledge).not.toBeChecked();
      await expect(confirm).toBeDisabled();
      await page.waitForTimeout(4500);
      await tap(page, acknowledge);
      await expect(acknowledge).toBeChecked();
      await expect(confirm).toBeEnabled();
    });

    await shot('modules', async () => {
      await tap(page, confirm);
      await page.waitForURL('**/onboarding/modules');
      await main.getByRole('heading', { name: 'Choose Your Modules' }).waitFor();
      expect(state.key).toEqual({
        body: { key_fingerprint: FINGERPRINT },
        session: SESSION,
        csrf: CSRF,
      });
      await expect(main.getByText('Step 4 of 12: Modules')).toBeAttached();
      await settle(page);
      await centre(page, main.getByText('Turn on the features your department will use'));
    });

    await shot('buttons', async () => {
      await centre(page, count);
      await expect(count).toHaveText(/^\s*4\s*modules enabled/);
      await page.waitForTimeout(1500);
      await centre(page, card('Custom Forms'));
      await expect(enabled('Custom Forms')).toHaveAttribute('aria-pressed', 'true');
      await expect(main.getByRole('button', { name: 'Skip Custom Forms' })).toBeVisible();
    });

    await shot('essential', async () => {
      await centre(page, main.getByRole('heading', { name: 'ESSENTIAL MODULES' }));
      for (const name of ['Member Management', 'Events & RSVP', 'Documents & Files']) {
        await expect(card(name).getByText('Always on')).toBeVisible();
        await expect(card(name).getByRole('button')).toHaveCount(0);
      }
      await page.waitForTimeout(2500);
      await centre(page, card('Custom Forms'));
    });

    await shot('recommended', async () => {
      await centre(page, main.getByRole('heading', { name: 'RECOMMENDED MODULES' }));
      await expect(enable('Training & Certifications')).toHaveAttribute('aria-pressed', 'false');
      await expect(enable('Medical Supplies')).toBeVisible();
      await page.waitForTimeout(2000);
      await centre(page, card('Shift Scheduling'));
    });

    await shot('size', async () => {
      await page.waitForTimeout(1500);
      await centre(page, card('Apparatus & Fleet'));
    });

    await shot('enable', async () => {
      await centre(page, card('Inventory'));
      for (const name of [
        'Training & Certifications',
        'Inventory',
        'Shift Scheduling',
        'Apparatus & Fleet',
        'Elections & Voting',
      ]) {
        await tap(page, enable(name));
        await expect(enabled(name)).toHaveAttribute('aria-pressed', 'true');
        await page.waitForTimeout(300);
      }
      await expect(count).toHaveText(/^\s*9\s*modules enabled/);
    });

    await shot('skip', async () => {
      await tap(page, enable('Facilities Management'));
      await expect(count).toHaveText(/^\s*10\s*modules enabled/);
      await page.waitForTimeout(900);
      // Pressing it again changes nothing: it is not a toggle.
      await tap(page, enabled('Facilities Management'));
      await expect(enabled('Facilities Management')).toHaveAttribute('aria-pressed', 'true');
      await page.waitForTimeout(900);
      await tap(page, main.getByRole('button', { name: 'Skip Facilities Management' }));
      await expect(enable('Facilities Management')).toHaveAttribute('aria-pressed', 'false');
      await expect(count).toHaveText(/^\s*9\s*modules enabled/);
    });

    await shot('optional', async () => {
      await centre(page, main.getByRole('heading', { name: 'OPTIONAL MODULES' }));
      await page.waitForTimeout(2500);
      await centre(page, card('Department Store'));
    });

    await shot('public', async () => {
      await centre(page, card('In-App Notifications'));
      await expect(
        card('In-App Notifications').getByText('Notices are emailed whether or not this is on.')
      ).toBeVisible();
      await page.waitForTimeout(5000);
      await centre(page, card('Public Information'));
      await expect(enable('Public Information')).toHaveAttribute('aria-pressed', 'false');
    });

    await shot('minutes', async () => {
      await tap(page, enable('Meeting Minutes'));
      await expect(enabled('Meeting Minutes')).toHaveAttribute('aria-pressed', 'true');
      await page.waitForTimeout(600);
      await centre(page, count);
      await expect(count).toHaveText(/^\s*10\s*modules enabled/);
    });

    await shot('later', async () => {
      await centre(page, main.getByText(/You can turn\s+any other module on or off later from Settings → Modules\./));
    });

    await shot('positions', async () => {
      await centre(page, main.getByRole('button', { name: 'Continue to Ranks & Positions' }));
    });

    await shot('continue', async () => {
      await tap(page, main.getByRole('button', { name: 'Continue to Ranks & Positions' }));
      await page.waitForURL('**/onboarding/positions');
      await main.getByRole('heading', { name: 'Set Up Ranks & Positions' }).waitFor();
      expect(state.modules).toEqual({
        body: { modules: ENABLED },
        session: SESSION,
        csrf: CSRF,
      });
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
});
