import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8EZ — "Sign In With a Passkey", on a phone, for an ordinary member
 * with no second step yet, in a Central-time department.
 *
 * My Account → Security → Passkeys (PasskeySettingsCard). **Add a passkey**
 * fetches `POST /auth/passkeys/register-options`; no step-up is asked for,
 * because this is the member's first second factor. **Create passkey** runs
 * the browser prompt and is asserted to send `POST /auth/passkeys/register`
 * with `{ name: "My phone", credential }`, and the first-factor response
 * carries the recovery codes the card shows once. The member is then signed
 * out off camera and signs in again: `POST /auth/login` answers with an MFA
 * token, `POST /auth/mfa/challenge` offers a passkey only (no authenticator),
 * and **Use your passkey** is asserted to send `POST /auth/mfa/login` with
 * `{ temp_token, passkey_credential }`. The sign-in returns to
 * /account?tab=security, where the passkey now reads "Last used".
 *
 * No real key material exists anywhere in this capture. `navigator.credentials`
 * is replaced before the app loads: `create()` and `get()` answer with buffers
 * that spell out placeholder words, and record the challenge they were handed
 * so the capture can check the app passed the server's options through. The
 * server's options and challenge are invented strings, the recovery codes
 * read "demo0-only0-not00-…", and nothing is verified. Every GET the
 * fixtures' catch-all answers with `{}` is recorded and fails the capture.
 */

const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 9, 15);
/** The card's en-US short date for TODAY, e.g. 12/22/2026; the capture runs on whatever day it is. */
const SHOWN_DAY = `${TODAY.getUTCMonth() + 1}/${TODAY.getUTCDate()}/${TODAY.getUTCFullYear()}`;

const PERMISSIONS = ['members.view', 'organization.view', 'events.view', 'training.view', 'scheduling.view'];
const ME_USER = { ...TEST_USER, permissions: PERMISSIONS };

const b64url = (text: string) => Buffer.from(text).toString('base64url');

/** What the stand-in authenticator hands back; readable placeholder words. */
const FAKE = {
  rawId: 'placeholder-credential-id',
  attestation: 'placeholder-attestation-not-a-real-key',
  clientData: 'placeholder-client-data',
  authData: 'placeholder-authenticator-data',
  signature: 'placeholder-signature-not-real',
  userHandle: 'placeholder-user-handle',
};
const REGISTER_CHALLENGE = 'placeholder-register-challenge';
const LOGIN_CHALLENGE = 'placeholder-login-challenge';
const TEMP_TOKEN = 'placeholder-mfa-token';

const RECOVERY_CODES = Array.from({ length: 10 }, (_, i) => `demo0-only0-not00-0000${i}`);

const EXPECTED_REGISTRATION = {
  id: b64url(FAKE.rawId),
  rawId: b64url(FAKE.rawId),
  response: {
    attestationObject: b64url(FAKE.attestation),
    clientDataJSON: b64url(FAKE.clientData),
    transports: ['internal'],
  },
  type: 'public-key',
  clientExtensionResults: {},
  authenticatorAttachment: 'platform',
};

const EXPECTED_ASSERTION = {
  id: b64url(FAKE.rawId),
  rawId: b64url(FAKE.rawId),
  response: {
    authenticatorData: b64url(FAKE.authData),
    clientDataJSON: b64url(FAKE.clientData),
    signature: b64url(FAKE.signature),
    userHandle: b64url(FAKE.userHandle),
  },
  type: 'public-key',
  clientExtensionResults: {},
  authenticatorAttachment: 'platform',
};

interface PromptCall {
  kind: 'create' | 'get';
  challenge: string;
  rpId: string | undefined;
  name: string | undefined;
}

/**
 * Stand in for the device's passkey prompt. Runs before the app's own code,
 * so @simplewebauthn/browser calls these instead of the real WebAuthn API.
 */
async function fakeAuthenticator(page: Page) {
  await page.addInitScript((fake) => {
    const bytes = (text: string) => new TextEncoder().encode(text).buffer;
    const read = (buf: BufferSource) =>
      new TextDecoder().decode(buf instanceof ArrayBuffer ? new Uint8Array(buf) : (buf as Uint8Array));
    const b64url = (text: string) => btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const calls: PromptCall[] = [];
    Object.assign(window, { __passkeyPrompts: calls });
    const pause = () => new Promise((resolve) => setTimeout(resolve, 900));
    const credential = (response: Record<string, unknown>) => ({
      id: b64url(fake.rawId),
      rawId: bytes(fake.rawId),
      type: 'public-key',
      authenticatorAttachment: 'platform',
      response,
      getClientExtensionResults: () => ({}),
    });
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: {
        create: async (options: CredentialCreationOptions) => {
          const pk = options.publicKey;
          calls.push({
            kind: 'create',
            challenge: pk ? read(pk.challenge) : '',
            rpId: pk?.rp.id,
            name: pk?.user.name,
          });
          await pause();
          return credential({
            attestationObject: bytes(fake.attestation),
            clientDataJSON: bytes(fake.clientData),
            getTransports: () => ['internal'],
          });
        },
        get: async (options: CredentialRequestOptions) => {
          const pk = options.publicKey;
          calls.push({ kind: 'get', challenge: pk ? read(pk.challenge) : '', rpId: pk?.rpId, name: undefined });
          await pause();
          return credential({
            authenticatorData: bytes(fake.authData),
            clientDataJSON: bytes(fake.clientData),
            signature: bytes(fake.signature),
            userHandle: bytes(fake.userHandle),
          });
        },
      },
    });
  }, FAKE);
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

interface Passkey {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
  backed_up: boolean;
}

const state = {
  passkeys: [] as Passkey[],
  recoveryRemaining: 0,
  bodies: {} as Record<string, unknown>,
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // What the app shell and My Account read as they load, answered as a plain
  // member with nothing extra switched on would be.
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: [], module_settings: {} })
  );
  await page.route('**/api/v1/integrations/connected**', (route) => json(route, []));
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/notifications/push/config', (route) => json(route, { enabled: false, public_key: null }));
  await page.route('**/api/v1/users/me/email-choices**', (route) =>
    json(route, { email_notifications: true, choices: [], always_sent: [] })
  );
  await page.route('**/api/v1/users/*/with-roles**', (route) =>
    json(route, {
      ...ME_USER,
      organization_id: 'org-1',
      full_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
      membership_number: '100',
      status: 'active',
      membership_type: 'active',
      phone: null,
      mobile: '555-0142',
      emergency_contacts: [],
      roles: [],
      notification_preferences: { email_notifications: true, sms_notifications: false },
    })
  );
  await page.route('**/api/v1/auth/mfa/status', (route) =>
    json(route, {
      mfa_enabled: false,
      passkey_count: state.passkeys.length,
      recovery_codes_remaining: state.recoveryRemaining,
    })
  );
  await page.route('**/api/v1/auth/mfa/policy', (route) =>
    json(route, { mfa_required: false, passkeys_enabled: true })
  );
  await page.route('**/api/v1/auth/passkeys', (route) =>
    json(route, { passkeys: state.passkeys, max_passkeys: 3, available: true, allowed: true })
  );
  await page.route('**/api/v1/station-sign-in/pin', (route) =>
    json(route, { state: 'none', set_at: null, stations_take_cards: false })
  );
  await page.route('**/api/v1/auth/passkeys/register-options', (route) => {
    state.bodies['register-options'] = route.request().postData();
    return json(route, {
      rp: { id: 'logbook.oakville-fire.invalid', name: 'Oakville Fire' },
      user: { id: b64url('placeholder-user-id'), name: 'atester', displayName: 'Alex Tester' },
      challenge: b64url(REGISTER_CHALLENGE),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      timeout: 60000,
      attestation: 'none',
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      excludeCredentials: [],
    });
  });
  await page.route('**/api/v1/auth/passkeys/register', (route) => {
    const body = route.request().postDataJSON() as { name: string };
    state.bodies.register = body;
    const passkey: Passkey = {
      id: 'pk-demo-1',
      name: body.name,
      created_at: NOW.toISOString(),
      last_used_at: null,
      backed_up: true,
    };
    state.passkeys = [passkey];
    // The member's first second factor, so the server issues recovery codes.
    state.recoveryRemaining = RECOVERY_CODES.length;
    return json(route, { passkey, recovery_codes: RECOVERY_CODES });
  });
  await page.route('**/api/v1/auth/login', (route) => {
    state.bodies.login = route.request().postDataJSON();
    return json(route, { mfa_required: true, mfa_token: TEMP_TOKEN });
  });
  // Passkey only: no authenticator app, so no code box under the button.
  await page.route('**/api/v1/auth/mfa/challenge', (route) => {
    state.bodies.challenge = route.request().postDataJSON();
    return json(route, {
      totp: false,
      passkey_options: {
        challenge: b64url(LOGIN_CHALLENGE),
        rpId: 'logbook.oakville-fire.invalid',
        allowCredentials: [{ type: 'public-key', id: b64url(FAKE.rawId), transports: ['internal'] }],
        timeout: 60000,
        userVerification: 'required',
      },
    });
  });
  await page.route('**/api/v1/auth/mfa/login', (route) => {
    state.bodies.mfaLogin = route.request().postDataJSON();
    state.passkeys = state.passkeys.map((p) => ({ ...p, last_used_at: NOW.toISOString() }));
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      // The store waits for a fresh csrf_token cookie before it trusts the
      // sign-in; without one it sits out its full settle timeout.
      headers: { 'set-cookie': 'csrf_token=placeholder-csrf-after-mfa; Path=/' },
      body: JSON.stringify({ user: ME_USER }),
    });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ez-using-a-passkey', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.on('request', (r) => {
    if (!r.url().includes('/api/v1/')) return;
    const path = new URL(r.url()).pathname.replace(/^.*\/api\/v1/, '');
    if (process.env.VIDEO_DEBUG) console.log('REQ', r.method(), path);
    if (r.method() !== 'GET') state.writes.push(`${r.method()} ${path}`);
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await fakeAuthenticator(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/account');

  const main = page.getByRole('main');
  await expect(
    main
      .getByRole('button', { name: /^Security/ })
      .locator('visible=true')
      .first()
  ).toBeVisible();
  await settle(page);

  const prompts = () =>
    page.evaluate(() => (window as Window & { __passkeyPrompts?: PromptCall[] }).__passkeyPrompts ?? []);
  const row = main.locator('li').filter({ hasText: 'My phone' });

  await recordShots(page, '8ez-using-a-passkey', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
    });

    await shot('security', async () => {
      await tap(
        page,
        main
          .getByRole('button', { name: /^Security/ })
          .locator('visible=true')
          .first()
      );
      const heading = main.getByRole('heading', { name: 'Passkeys', exact: true });
      await expect(heading).toBeVisible();
      await expect(main.getByText('You have no passkeys.', { exact: false })).toBeVisible();
      await centre(page, heading);
      await page.waitForTimeout(600);
      await tap(page, main.getByRole('button', { name: 'Add a passkey' }));
      await expect(main.locator('#passkey-name')).toBeVisible();
      // First second factor: the options are fetched without a step-up, and
      // the request carries no body.
      expect(state.bodies['register-options']).toBeNull();
    });

    await shot('name', async () => {
      const name = main.locator('#passkey-name');
      await centre(page, name);
      await tap(page, name);
      await name.fill('');
      await name.pressSequentially('My phone', { delay: 60 });
      await page.waitForTimeout(400);
      expect(state.bodies.register).toBeUndefined();
      await tap(page, main.getByRole('button', { name: 'Create passkey' }));
      await expect(main.getByText('Save your recovery codes')).toBeVisible();
      expect(state.bodies.register).toEqual({ name: 'My phone', credential: EXPECTED_REGISTRATION });
      expect(await prompts()).toEqual([
        { kind: 'create', challenge: REGISTER_CHALLENGE, rpId: 'logbook.oakville-fire.invalid', name: 'atester' },
      ]);
    });

    await shot('codes', async () => {
      await centre(page, main.getByText(RECOVERY_CODES[4] ?? '').first());
      await page.waitForTimeout(1200);
      await tap(page, main.getByRole('button', { name: 'Copy codes' }));
      await page.waitForTimeout(900);
      await tap(page, main.getByRole('button', { name: 'Done', exact: true }));
      await expect(row).toBeVisible();
    });

    await shot(
      'listed',
      async () => {
        await expect(row.getByText(`Syncs across your devices · Added ${SHOWN_DAY}`, { exact: true })).toBeVisible();
        await centre(page, row);
        await page.waitForTimeout(800);
        await centre(page, main.getByText('10 recovery codes left'));
      },
      async () => {
        // Signed out between shots: drop the session flag and open the sign-in
        // page, which returns to this tab once the member is in.
        await page.evaluate(() => localStorage.removeItem('has_session'));
        await page.goto(`/login?from=${encodeURIComponent('/account?tab=security')}`);
        await page.getByRole('heading', { name: /^Sign in to/ }).waitFor();
        await settle(page);
      }
    );

    await shot('signin', async () => {
      const user = page.getByPlaceholder('Username or Email');
      await tap(page, user);
      await user.pressSequentially('atester', { delay: 60 });
      const pass = page.getByPlaceholder('Password');
      await tap(page, pass);
      await pass.pressSequentially('not-a-real-password', { delay: 35 });
      await tap(page, page.getByRole('button', { name: 'Sign in', exact: true }));
      await page.getByRole('heading', { name: 'Two-factor authentication' }).waitFor();
      await expect(page.getByRole('button', { name: 'Use your passkey' })).toBeVisible();
      expect(state.bodies.login).toEqual({ username: 'atester', password: 'not-a-real-password' });
      expect(state.bodies.challenge).toEqual({ temp_token: TEMP_TOKEN });
    });

    await shot('use', async () => {
      // Passkey only: no Authenticator code box, but the recovery link stays.
      await expect(page.getByLabel('Authenticator code')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Use a recovery code' })).toBeVisible();
      await page.waitForTimeout(600);
      await tap(page, page.getByRole('button', { name: 'Use your passkey' }));
      await page.waitForURL((url) => url.pathname === '/account');
      expect(state.bodies.mfaLogin).toEqual({ temp_token: TEMP_TOKEN, passkey_credential: EXPECTED_ASSERTION });
      expect((await prompts()).map((p) => [p.kind, p.challenge, p.rpId])).toEqual([
        ['get', LOGIN_CHALLENGE, 'logbook.oakville-fire.invalid'],
      ]);
      await expect(main.getByRole('heading', { name: 'Passkeys', exact: true })).toBeVisible();
      await settle(page);
    });

    await shot('back', async () => {
      const used = row.getByText(`Syncs across your devices · Added ${SHOWN_DAY} · Last used ${SHOWN_DAY}`, {
        exact: true,
      });
      await expect(used).toBeVisible();
      await centre(page, row);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual([
    'POST /auth/passkeys/register-options',
    'POST /auth/passkeys/register',
    'POST /auth/login',
    'POST /auth/mfa/challenge',
    'POST /auth/mfa/login',
  ]);
  expect([...state.unmocked]).toEqual([]);
});
