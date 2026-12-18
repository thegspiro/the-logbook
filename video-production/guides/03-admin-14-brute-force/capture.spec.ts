import { test } from '@playwright/test';

import { SCALE, ZONE, prepare, recordShots } from '../../lib/recorder';
import { type Card, showCard } from '../01-install-04-verify/cards';

/**
 * IT Manager Guide, Chapter 5 — "Brute-force protection, and which way each
 * control fails", as cited title cards on a landscape tablet. Nothing here
 * ran; each card states what the code says, cited beside it.
 *
 * Followed as the code runs, not as the script first wrote it: the sign-in
 * rate limits are constants, not settings; CAPTCHA does not guard sign-in; a
 * new CAPTCHA provider needs three entries, not two; and the app's own CORS
 * already allows X-Captcha-Token, so only a proxy in front of it can block it.
 */

const SCREEN = { width: 1180, height: 820 };

const INTRO: Card = {
  kicker: 'Security',
  title: 'Brute-force protection',
  rows: [
    { label: '1', text: 'Rate limiting' },
    { label: '2', text: 'Account lockout' },
    { label: '3', text: 'The per-address throttle' },
    { label: '4', text: 'Breached passwords and CAPTCHA' },
  ],
};

// backend/app/core/security_middleware.py:1103-1170 (rate_limit_login).
// RATE_LIMIT_ENABLED: config.py:519, required in production (config.py:747-753).
const RATE: Card = {
  kicker: 'Rate limiting',
  title: 'Every attempt, over a minute',
  rows: [
    { label: 'One account', text: '5 a minute from one address' },
    { label: 'One address', text: '30 a minute, for a station at shift change' },
    { label: 'Counts', text: 'Every attempt, successful or not' },
    { label: 'Set in', text: 'The code; `RATE_LIMIT_ENABLED` must stay on' },
  ],
};

// config.py:418-419; auth_service.py:412-456; auth.py:1351-1358, 1398-1402.
const LOCKOUT: Card = {
  kicker: 'Account lockout',
  title: 'Consecutive failures on one account',
  rows: [
    { label: 'Default', text: '`MAX_LOGIN_ATTEMPTS=5`, then 15 minutes' },
    { label: 'Setting', text: '`ACCOUNT_LOCKOUT_DURATION_MINUTES`' },
    { label: 'Two-factor', text: 'Wrong codes count too' },
    { label: 'Reset by', text: 'A full sign-in, not the right password alone' },
  ],
};

const GAP: Card = {
  kicker: 'The gap',
  title: 'Lockout is per account',
  rows: [{ text: 'One password tried across a thousand accounts never reaches five failures on any of them.' }],
};

// config.py:440-443; backend/app/core/suspicious_ip.py:155-234.
const THROTTLE: Card = {
  kicker: 'Per-address throttle',
  title: 'Failures across all accounts',
  rows: [
    { label: 'Default', text: '50 failures in an hour: blocked for 15 minutes' },
    { label: 'Settings', text: '`SUSPICIOUS_IP_MAX_FAILURES`, `_WINDOW_SECONDS`, `_BLOCK_SECONDS`' },
    { label: 'Cleared by', text: 'A full sign-in from that address' },
    { label: 'Never', text: 'Lifts a block already in force' },
  ],
};

// config.py:449-455; backend/app/core/breached_password.py:53, 94, 105-108.
const BREACHED: Card = {
  kicker: 'Fails open',
  title: 'Breached-password check',
  rows: [
    { label: 'Default', text: '`BREACHED_PASSWORD_CHECK_ENABLED=false`' },
    { label: 'Sends', text: 'The first 5 characters of the SHA-1 hash' },
    { label: 'Lookup fails', text: 'The password change goes through' },
    { label: 'Still applied', text: 'Complexity, history, two-factor, lockout' },
  ],
};

// config.py:461-468; backend/app/core/captcha.py:146-183; its callers at
// auth.py:2556, api/public/forms.py:213 and event_requests.py:412.
const CAPTCHA: Card = {
  kicker: 'Fails closed',
  title: 'CAPTCHA',
  rows: [
    { label: 'Default', text: '`CAPTCHA_ENABLED=false`' },
    { label: 'Providers', text: 'Turnstile, hCaptcha, reCAPTCHA' },
    { label: 'Unreachable', text: 'The submission is rejected' },
    { label: 'Guards', text: 'Password reset requests, public forms and event requests' },
    { label: 'Not', text: 'The sign-in form' },
  ],
};

// captcha.py:41-57 (_VERIFY_URLS, _WIDGET_ORIGINS); config.py:870
// (_CAPTCHA_PROVIDERS); security_middleware.py:925-930 (the CSP);
// backend/main.py:2353-2369 (allow_headers includes X-Captcha-Token).
const CAPTCHA_GOTCHA: Card = {
  kicker: 'CAPTCHA',
  title: 'When the challenge never appears',
  rows: [
    { label: 'Turning it on', text: "Widens the CSP for the provider's widget" },
    { label: 'New provider', text: '`_VERIFY_URLS`, `_WIDGET_ORIGINS`, `_CAPTCHA_PROVIDERS`' },
    { label: 'No widget origin', text: 'No challenge, no error: check the browser console' },
    { label: 'A proxy', text: 'Must pass the `X-Captcha-Token` header' },
  ],
};

// config.py:429; auth_service.py:350-374; the audit entries at auth.py:836-867.
const GENERIC: Card = {
  kicker: 'Lockout messages',
  title: 'Generic by default',
  rows: [
    { label: 'Locked account', text: '“Incorrect username or password”' },
    { label: 'Setting', text: '`ACCOUNT_LOCKOUT_REVEAL=false`' },
    { label: 'Audit log', text: '`login_failed`, reason `account_locked`' },
  ],
};

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-14-brute-force', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await showCard(page, INTRO);

  await recordShots(page, '03-admin-14-brute-force', async (shot) => {
    await shot('intro', () => page.waitForTimeout(800));
    await shot('rate', () => showCard(page, RATE));
    await shot('lockout', () => showCard(page, LOCKOUT));
    await shot('gap', () => showCard(page, GAP));
    await shot('throttle', () => showCard(page, THROTTLE));
    await shot('breached', () => showCard(page, BREACHED));
    await shot('captcha', () => showCard(page, CAPTCHA));
    await shot('captcha-gotcha', () => showCard(page, CAPTCHA_GOTCHA));
    await shot('generic', () => showCard(page, GENERIC));
  });
});
