import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * First-Time Setup, Chapters 1 to 3 — "Introduction", "Before You Start &
 * Organization Setup" and "Administrator Account", on a landscape tablet.
 *
 * A fresh install, signed out: no `has_session` flag, and `/auth/branding`
 * answers with no department name, so the Welcome page stays up instead of
 * sending the visitor to sign-in. Get Started runs the services check (the
 * health answer is held a moment so the check is on screen), which asks
 * `/onboarding/status` and moves to the pre-flight list at /onboarding/prepare.
 *
 * The wizard is followed as the app runs it, not as the script first wrote it:
 * - Twelve steps, three of them required (organization, administrator, and
 *   the encryption key), from config/steps.ts — not eleven and two.
 * - Organization types are Fire Department, EMS Only and Fire/EMS Combined.
 * - The logo takes PNG or JPG, the formats the server's validator accepts.
 * - Member numbers live inside the collapsed Department Identifiers section.
 * - The administrator form also asks for a username, and there is no
 *   two-factor step in setup: that is My Account → Security afterwards.
 *
 * The step-1 save and the account creation are both asserted by body, and the
 * account creation carries the password exactly as typed into the masked
 * fields. Nothing else in the wizard is written; any onboarding request this
 * capture does not expect answers 404 and fails the run at the end. Every
 * name is invented and every email is at example.com.
 */

const SCREEN = { width: 1180, height: 820 };

const DEPARTMENT = 'Oakville Fire Department';
const SESSION = 'onboarding-session-video';
const CSRF = 'csrf-video';
const FINGERPRINT = 'b7e4091c5a2d6f38';
const ORG_ID = 'org-1';

const ADDRESS = {
  line1: '400 Station Street',
  city: 'Oakville',
  state: 'IL',
  zip: '62999',
};
const PHONE = '(217) 555-0140';
const ORG_EMAIL = 'contact@example.com';
const PREFIX = 'OFD-';

const OWNER = {
  first: 'Dana',
  last: 'Whitfield',
  username: 'dwhitfield',
  email: 'dana.whitfield@example.com',
};
// Invented, and meets all seven rules: no run of three ("abc", "123") and no
// character three times in a row. Typed into masked fields only.
const PASSWORD = 'Cedar!Lantern62Bridge';

interface State {
  organization: Record<string, unknown> | null;
  organizationSession: string | undefined;
  owner: Record<string, unknown> | null;
  starts: number;
  unexpected: string[];
}

const state: State = {
  organization: null,
  organizationSession: undefined,
  owner: null,
  starts: 0,
  unexpected: [],
};

function onboarding(route: Route, request: Request) {
  const endpoint = new URL(request.url()).pathname.replace('/api/v1/onboarding/', '');
  switch (`${request.method()} ${endpoint}`) {
    case 'GET status':
      return json(route, {
        needs_onboarding: true,
        is_completed: false,
        current_step: state.owner ? 2 : state.organization ? 1 : 0,
        total_steps: 12,
        steps_completed: { admin_user: { completed: state.owner !== null } },
        organization_name: state.organization ? DEPARTMENT : null,
      });
    case 'POST start':
      state.starts += 1;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'X-CSRF-Token': CSRF },
        body: JSON.stringify({
          session_id: SESSION,
          csrf_token: CSRF,
          expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
          message: 'Onboarding started successfully',
          current_step: 0,
          steps: [],
        }),
      });
    case 'POST session/organization': {
      state.organization = request.postDataJSON() as Record<string, unknown>;
      state.organizationSession = request.headers()['x-session-id'];
      return json(route, {
        id: ORG_ID,
        name: DEPARTMENT,
        slug: 'oakville-fire-department',
        organization_type: 'fire_department',
        timezone: 'America/Chicago',
        active: true,
        created_at: new Date().toISOString(),
      });
    }
    case 'POST system-owner':
      state.owner = request.postDataJSON() as Record<string, unknown>;
      return json(route, {
        id: 'owner-1',
        username: OWNER.username,
        email: OWNER.email,
        first_name: OWNER.first,
        last_name: OWNER.last,
        membership_number: `${PREFIX}0001`,
        status: 'active',
        authenticated: true,
      });
    case 'GET session/key-custody':
      return json(route, { key_fingerprint: FINGERPRINT, confirmed: false });
    default:
      state.unexpected.push(`${request.method()} ${endpoint}`);
      return json(route, { detail: `Not in this guide: ${endpoint}` }, 404);
  }
}

async function mockSetup(page: Page) {
  // The E2E fixtures first, for everything the public pages read in passing;
  // the routes below are registered later, so they win where they overlap.
  await mockApi(page);
  // A fresh install: no department yet, so Welcome does not redirect to sign-in.
  await page.route('**/api/v1/auth/branding', (route) => json(route, { name: null, logo: null }));
  // Held a moment so the services check is on screen before it moves on.
  await page.route('**/health', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return json(route, {
      status: 'healthy',
      ready: true,
      version: '1.0.0',
      checks: { database: 'connected', redis: 'connected' },
    });
  });
  await page.route('**/api/v1/onboarding/**', (route) => onboarding(route, route.request()));
  // Read by loadUser() once the System Owner's cookies are set.
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, {
      ...TEST_USER,
      id: 'owner-1',
      username: OWNER.username,
      email: OWNER.email,
      first_name: OWNER.first,
      last_name: OWNER.last,
      permissions: ['*'],
    })
  );
}

/** A plain round logo, drawn in the page so no image file ships with the guide. */
async function drawLogo(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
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
    return canvas.toDataURL('image/png').split(',')[1] ?? '';
  });
  if (!base64) throw new Error('could not draw the logo');
  return Buffer.from(base64, 'base64');
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 02-setup-01-organization', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/') || r.url().endsWith('/health'))
        console.log('REQ', r.method(), r.url().replace(/^.*?(\/api\/v1|\/health)/, '$1'));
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
  const logo = await drawLogo(page);
  await settle(page);
  await page.waitForTimeout(1200);

  const type = async (field: string, text: string) => {
    const input = page.locator(field);
    await tap(page, input);
    await input.pressSequentially(text, { delay: 45 });
  };

  await recordShots(page, '02-setup-01-organization', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await centre(page, main.getByRole('button', { name: 'Get Started' }));
    });

    await shot('prepare', async () => {
      await tap(page, main.getByRole('button', { name: 'Get Started' }));
      await page.getByText('Initializing The Logbook').waitFor();
      await main.getByRole('heading', { name: 'What setup will ask for' }).waitFor({ timeout: 15_000 });
      await settle(page);
    });

    const required = main.locator('section[aria-labelledby="required-heading"]');
    const optional = main.locator('section[aria-labelledby="optional-heading"]');

    await shot('required', async () => {
      await expect(
        main.getByText('Only the first 3 steps are required.', {
          exact: false,
        })
      ).toBeVisible();
      await expect(
        required.getByText('Organization Setup, Administrator Account and Encryption Key', { exact: false })
      ).toBeVisible();
      await centre(page, required);
      await page.waitForTimeout(1500);
      await centre(page, required.getByText('A safe place for the server’s encryption key'));
    });

    await shot('optional', async () => {
      await centre(page, optional);
      await expect(optional.getByText('9 of the 12 steps are optional.')).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, optional.getByText('9 of the 12 steps are optional.'));
    });

    await shot('resume', async () => {
      await centre(page, main.getByRole('button', { name: 'Start setup' }));
    });

    await shot('org', async () => {
      await tap(page, main.getByRole('button', { name: 'Start setup' }));
      await main.getByRole('heading', { name: 'Organization Setup' }).waitFor();
      await settle(page);
      await expect(main.getByText('Step 1 of 12: Organization Setup')).toBeAttached();
      await page.waitForTimeout(800);
      await centre(page, page.locator('#org-name'));
    });

    await shot('name', async () => {
      await type('#org-name', DEPARTMENT);
      await page.waitForTimeout(400);
      await choose(page, page.locator('#org-type'), 'fire_department');
    });

    await shot('timezone', async () => {
      await page.waitForTimeout(600);
      await choose(page, page.locator('#org-timezone'), 'America/Chicago');
      await expect(page.locator('#org-timezone')).toHaveValue('America/Chicago');
    });

    await shot('contact', async () => {
      await type('#org-phone', PHONE);
      await type('#org-email', ORG_EMAIL);
      await centre(page, main.getByText('Why is this required?'));
      await type('#mailing-line1', ADDRESS.line1);
      await type('#mailing-city', ADDRESS.city);
      await choose(page, page.locator('#mailing-state'), ADDRESS.state);
      await type('#mailing-zip', ADDRESS.zip);
      await page.waitForTimeout(300);
      await centre(page, main.getByRole('button', { name: 'Physical Address' }));
    });

    await shot('numbers', async () => {
      await tap(page, main.getByRole('button', { name: 'Department Identifiers' }));
      const numbered = main.getByRole('checkbox', {
        name: /Our members have member numbers/,
      });
      await centre(page, numbered);
      await tap(page, numbered);
      await expect(numbered).toBeChecked();
      await type('#member-number-prefix', PREFIX);
      await expect(page.locator('#member-number-start')).toHaveValue('1');
      await centre(page, page.locator('#member-number-start'));
    });

    await shot('logo', async () => {
      const dropzone = main.getByRole('button', {
        name: /Drop your logo here, or click to browse/,
      });
      await centre(page, dropzone);
      const chooser = page.waitForEvent('filechooser');
      await tap(page, dropzone);
      await (
        await chooser
      ).setFiles({
        name: 'oakville-logo.png',
        mimeType: 'image/png',
        buffer: logo,
      });
      await main.getByRole('img', { name: 'Organization logo preview' }).waitFor();
      await centre(page, main.getByText('Logo uploaded'));
    });

    await shot('continue', async () => {
      await tap(page, main.getByRole('button', { name: 'Continue to next step' }));
      await page.waitForURL('**/onboarding/system-owner');
      await main.getByRole('heading', { name: 'Create System Owner Account' }).waitFor();
      expect(state.starts).toBeGreaterThanOrEqual(1);
      expect(state.organizationSession).toBe(SESSION);
      expect(state.organization).toMatchObject({
        name: DEPARTMENT,
        organization_type: 'fire_department',
        timezone: 'America/Chicago',
        phone: PHONE,
        email: ORG_EMAIL,
        mailing_address: {
          line1: ADDRESS.line1,
          city: ADDRESS.city,
          state: ADDRESS.state,
          zip_code: ADDRESS.zip,
          country: 'USA',
        },
        physical_address_same: true,
        identifier_type: 'department_id',
        membership_id: {
          enabled: true,
          auto_generate: true,
          prefix: PREFIX,
          next_number: 1,
          start_number: 1,
        },
      });
      expect(state.organization?.logo).toEqual(expect.stringMatching(/^data:image\/png;base64,/));
      // Blank optional fields are left out, not sent as empty strings.
      expect(state.organization).not.toHaveProperty('fax');
      expect(state.organization).not.toHaveProperty('website');
      await settle(page);
    });

    await shot('owner', async () => {
      await centre(page, main.getByText('System Owner / IT Manager'));
    });

    await shot('details', async () => {
      await type('#firstName', OWNER.first);
      await type('#lastName', OWNER.last);
      await centre(page, page.locator('#membershipNumber'));
      await page.waitForTimeout(600);
      await type('#username', OWNER.username);
      await type('#email', OWNER.email);
    });

    await shot('password', async () => {
      await expect(page.locator('#password')).toHaveAttribute('type', 'password');
      await expect(page.locator('#confirmPassword')).toHaveAttribute('type', 'password');
      await centre(page, page.locator('#password-requirements'));
      const password = page.locator('#password');
      await tap(page, password);
      await password.pressSequentially(PASSWORD, { delay: 110 });
      await expect(main.getByText('No character three times in a row (aaa)')).toHaveClass(/text-theme-accent-green/);
    });

    await shot('create', async () => {
      const create = main.getByRole('button', {
        name: 'Create Account & Continue',
      });
      await centre(page, create);
      await expect(create).toBeDisabled();
      await page.waitForTimeout(700);
      await type('#confirmPassword', PASSWORD);
      await expect(main.getByText('Passwords match')).toBeVisible();
      await expect(create).toBeEnabled();
      await page.waitForTimeout(600);
      await tap(page, create);
      await page.waitForURL('**/onboarding/encryption-key');
      await main.getByRole('heading', { name: 'Keep the Encryption Key Safe' }).waitFor();
      expect(state.owner).toEqual({
        username: OWNER.username,
        email: OWNER.email,
        password: PASSWORD,
        password_confirm: PASSWORD,
        first_name: OWNER.first,
        last_name: OWNER.last,
      });
      await settle(page);
    });

    await shot('mfa', async () => {
      await expect(main.getByText(FINGERPRINT, { exact: true })).toBeVisible();
      await centre(page, main.getByText('Step 3 of 12: Encryption Key'));
      await page.waitForTimeout(1200);
      await centre(page, main.getByRole('heading', { name: 'Keep the Encryption Key Safe' }));
    });
  });

  expect(state.unexpected).toEqual([]);
});
