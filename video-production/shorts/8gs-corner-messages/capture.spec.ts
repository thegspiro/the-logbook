import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  VIDEO_ROOT,
  ZONE,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8GS — "Messages in the Corner of the Screen", on a phone, in My
 * Account › Account (handbook 00-getting-started, "Messages in the corner of
 * the screen").
 *
 * Morgan Ellis types a mobile number with the word "cell" after it and taps
 * Save Profile. The save is asserted to PATCH /users/{id}/profile with the
 * whole form, and the server's answer is what the backend sends for that
 * value: `_validated_phone_changes` in endpoints/users.py refuses it with a
 * 400 "Mobile: " + INVALID_PHONE_MESSAGE, which main.py's handler sends with
 * the fallback code LB-API-400. The message and the verdicts on both numbers
 * come from app/utils/phone_numbers.py, run below. The red notice
 * (App.tsx's error options, AppToast) shows across the top under the header,
 * is still there well past a success notice's four seconds, and
 * is closed with its X, "Close this notice". With "cell" taken out, the second
 * save sends the same body with the clean number, the server accepts it, and
 * the green "Profile saved" notice goes away by itself.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name is invented and the number is a 555-01xx one.
 */

const PERMISSIONS = ['events.view'];
const TYPED = '217-555-0147 cell';
const FIXED = '217-555-0147';

const MEMBER = {
  ...TEST_USER,
  id: 'u-morgan-ellis',
  username: 'mellis',
  email: 'morgan.ellis@example.com',
  first_name: 'Morgan',
  last_name: 'Ellis',
  display_name: 'Morgan Ellis',
  permissions: PERMISSIONS,
};

const ACCOUNT = {
  ...MEMBER,
  full_name: 'Morgan Ellis',
  middle_name: null,
  preferred_name: null,
  membership_number: '231',
  status: 'active',
  rank: 'firefighter',
  station: 'Station 2',
  phone: null,
  mobile: null,
  address_street: null,
  address_city: null,
  address_state: null,
  address_zip: null,
  address_country: null,
  emergency_contacts: [],
  profile_visibility: { email: true, personal_email: false, phone: true, mobile: true, address: false },
  notification_preferences: { email_notifications: true, sms_notifications: false },
  roles: [],
  past_positions: [],
};

interface Verdicts {
  message: string;
  typed: string | null;
  fixed: string | null;
}

/** phone_numbers.py on both numbers: the refusal's wording, and what each would store. */
function verdicts(): Verdicts {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const module = join(VIDEO_ROOT, '..', 'backend', 'app', 'utils', 'phone_numbers.py');
  // Loaded by path: phone_numbers is standard-library only, and importing it
  // through the app package would pull in the whole backend.
  const script = [
    'import importlib.util, json, sys',
    'spec = importlib.util.spec_from_file_location("phone_numbers", sys.argv[1])',
    'p = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(p)',
    'def run(v):',
    '    try:',
    '        return p.validate_member_phone(v, None)',
    '    except ValueError:',
    '        return None',
    'print(json.dumps({"message": p.INVALID_PHONE_MESSAGE, "typed": run(sys.argv[2]), "fixed": run(sys.argv[3])}))',
  ].join('\n');
  const run = spawnSync(python, ['-I', '-c', script, module, TYPED, FIXED], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`phone_numbers.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Verdicts;
}

const state = {
  bodies: [] as Record<string, unknown>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** The whole form as handleSaveProfile sends it, blanks as explicit nulls. */
const body = (mobile: string) => ({
  first_name: 'Morgan',
  last_name: 'Ellis',
  middle_name: null,
  preferred_name: null,
  phone: null,
  mobile,
  address_street: null,
  address_city: null,
  address_state: null,
  address_zip: null,
  address_country: 'USA',
});

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page, refusal: string) {
  await page.route('**/api/v1/auth/me', (route) => json(route, MEMBER));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'notifications'], module_settings: {} })
  );
  // A rank ladder, so the Rank box reads "Firefighter", not the code.
  await page.route(
    (url) => url.pathname === '/api/v1/operational-ranks',
    (route) =>
      json(
        route,
        [
          ['captain', 'Captain'],
          ['lieutenant', 'Lieutenant'],
          ['firefighter', 'Firefighter'],
        ].map(([code, name], i) => ({
          id: `rank-${code}`,
          organization_id: 'org-1',
          rank_code: code,
          display_name: name,
          description: null,
          sort_order: i,
          is_active: true,
          eligible_positions: null,
          default_permission_count: 0,
        }))
      )
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/notifications/push/config', (route) => json(route, { enabled: false, public_key: null }));
  await page.route('**/api/v1/users/*/with-roles**', (route) => json(route, ACCOUNT));
  await page.route('**/api/v1/users/*/contact-info**', (route) => json(route, ACCOUNT));
  await page.route('**/api/v1/users/me/email-choices**', (route) =>
    json(route, { email_notifications: true, choices: [], always_sent: [] })
  );
  await page.route(`**/api/v1/users/${MEMBER.id}/profile`, async (route) => {
    const req = route.request();
    if (req.method() !== 'PATCH') return route.fallback();
    const sent = req.postDataJSON() as Record<string, unknown>;
    state.bodies.push(sent);
    if (sent.mobile === TYPED) {
      return json(route, { detail: `Mobile: ${refusal}`, code: 'LB-API-400' }, 400);
    }
    return json(route, { ...ACCOUNT, mobile: sent.mobile });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8gs-corner-messages', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') {
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const phone = verdicts();
  expect(phone.typed).toBeNull();
  expect(phone.fixed).toBe(FIXED);
  const refusal = `Mobile: ${phone.message} (Error code: LB-API-400)`;

  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, phone.message);
  await page.goto('/account');
  await settle(page);

  const main = page.getByRole('main');
  const mobile = main.getByLabel('Mobile', { exact: true });
  const save = main.getByRole('button', { name: 'Save Profile' });
  const errorNotice = page.locator('.app-toast--error');
  const close = errorNotice.getByRole('button', { name: 'Close this notice' });
  const saved = page.locator('.app-toast--success');
  await mobile.waitFor();
  await expect(main.getByLabel('First Name')).toHaveValue('Morgan');
  await expect(main.locator('#rank')).toHaveValue('Firefighter');

  /** The notice spans the screen inside a 16px gutter, below the 64px header. */
  const placement = (notice: typeof errorNotice) =>
    notice.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return {
        left: Math.round(r.left),
        // The page scrolls in <body>, so its scrollbar (none on a phone) is
        // inside body's width, not the window's.
        gap: Math.round(document.body.clientWidth - r.right),
        top: Math.round(r.top),
      };
    });

  await recordShots(page, '8gs-corner-messages', async (shot) => {
    await shot('hook', async () => {
      await centre(page, mobile);
      await page.waitForTimeout(500);
      await tap(page, mobile);
      await mobile.pressSequentially(TYPED, { delay: 60 });
      await page.waitForTimeout(500);
    });

    await shot('save', async () => {
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.bodies.length).toBe(1);
      expect(state.bodies[0]).toEqual(body(TYPED));
      await expect(errorNotice).toBeVisible();
      await expect(errorNotice.locator('[aria-live]')).toHaveText(refusal);
      // Measured once its entrance (a scale from 0.6) has finished.
      await page.waitForTimeout(700);
      const at = await placement(errorNotice);
      expect(at.left).toBe(16);
      expect(at.gap).toBe(16);
      expect(at.top).toBeGreaterThanOrEqual(64);
      await page.waitForTimeout(800);
    });

    await shot('stays', async () => {
      // Past a success notice's four seconds, and it is still there.
      await page.waitForTimeout(5500);
      await expect(errorNotice).toBeVisible();
    });

    await shot('close', async () => {
      await page.waitForTimeout(400);
      await tap(page, close);
      await expect(errorNotice).toHaveCount(0);
      await page.waitForTimeout(600);
    });

    await shot('fix', async () => {
      await centre(page, mobile);
      await tap(page, mobile);
      await mobile.press('End');
      for (let i = 0; i < ' cell'.length; i += 1) {
        await mobile.press('Backspace');
        await page.waitForTimeout(110);
      }
      await expect(mobile).toHaveValue(FIXED);
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.bodies.length).toBe(2);
      expect(state.bodies[1]).toEqual(body(FIXED));
      await expect(saved).toBeVisible();
      await expect(saved.locator('[aria-live]')).toHaveText('Profile saved');
      await expect(saved.getByRole('button', { name: 'Close this notice' })).toHaveCount(0);
    });

    await shot('success', async () => {
      // About four seconds from when it appeared, plus its exit.
      await expect(saved).toHaveCount(0, { timeout: 7000 });
      await centre(page, mobile);
      await page.waitForTimeout(600);
    });

    await shot('more', async () => {
      await expect(mobile).toHaveValue(FIXED);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual([
    `PATCH /api/v1/users/${MEMBER.id}/profile`,
    `PATCH /api/v1/users/${MEMBER.id}/profile`,
  ]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
