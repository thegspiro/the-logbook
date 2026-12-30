import { expect, test, type Locator, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * First-Time Setup, Chapters 7–8 — IT & Backup Contacts, Email and File
 * Storage, on a landscape tablet.
 *
 * Oakville Fire Department (Fire Department, Central time) has finished steps
 * 1 to 7, and Dana Whitfield, the System Owner created in
 * 02-setup-01-organization, is signed in. The wizard keeps its draft in the
 * `onboarding-storage` localStorage entry and its session in sessionStorage, so
 * both are planted off camera the way the earlier steps would have left them.
 * The IT contacts are deliberately not persisted by the store (PII), so the
 * step opens with only the owner prefilled as the primary contact, exactly as
 * it does in the app. Nothing on these three steps needs the signed-in
 * account, so the capture loads /onboarding/it-team directly, as
 * 02-setup-02-modules does for its step.
 *
 * Followed as the app runs it, not as the script first wrote it:
 * - The steps are 8, 9 and 10 of 12 (config/steps.ts), not 7.
 * - IT contacts are not an emergency-access mechanism and get no access code.
 *   Each is emailed when any member asks for a password reset (auth.py,
 *   `_notify_it_team`), and each without an account gets a member account at
 *   completion with no password sent (`create_it_team_users`). The backup
 *   recovery email and phone are only stored with the organization settings;
 *   nothing reads them.
 * - Gmail and Microsoft 365 have their own tiles (smtp.gmail.com and
 *   smtp.office365.com are filled in), Microsoft starts on an Entra ID app
 *   registration, and SMTP offers quick-fill presets for other providers.
 * - The connection test connects and signs in without saving or sending
 *   (`test_smtp_connection`); a failed test can still be saved after a
 *   warning (W01-27).
 * - File storage is no longer "recorded but not acted on" for S3 and Google
 *   Drive: new files go there once Settings → Storage's connection test
 *   passes. OneDrive / SharePoint is still not connected, and Local Storage's
 *   path is recorded but unused (KNOWN_LIMITATIONS, "File Storage — The
 *   Onboarding Platform Choice Has No Reader").
 * - What a lapsed session keeps is ONB2-11, an open owner decision; the
 *   narration states the current behaviour and nothing more.
 *
 * The IT contacts save, the connection test, the email save and the storage
 * save are asserted by body and by their session and CSRF headers. Any
 * onboarding request this capture does not expect answers 404 and fails the
 * run at the end. Every name is invented, every email is at example.com, every
 * phone number is a 555-01xx number, and the SMTP password is an obvious fake
 * typed into a masked field.
 */

const SCREEN = { width: 1180, height: 820 };

const DEPARTMENT = 'Oakville Fire Department';
const SESSION = 'onboarding-session-video';
const CSRF = 'csrf-video';
const ORG_ID = 'org-1';
const ENABLED_MODULES = ['members', 'events', 'documents', 'forms'];

const OWNER = {
  id: 'owner-1',
  first: 'Dana',
  last: 'Whitfield',
  username: 'dwhitfield',
  email: 'dana.whitfield@example.com',
  phone: '(217) 555-0142',
};

const VOLUNTEER = {
  name: 'Marcus Ellery',
  email: 'marcus.ellery@example.com',
  phone: '(217) 555-0158',
  rank: 'firefighter',
};

const BACKUP = {
  email: 'officers@example.com',
  phone: '(217) 555-0176',
  secondary: 'deputy.chief@example.com',
};

const SMTP = {
  from: 'notifications@example.com',
  host: 'smtp.example.com',
  port: '587',
  username: 'notifications@example.com',
  // Obviously not a credential; the field masks it on screen anyway.
  password: 'not-a-real-password',
};

// ── The rank ladder as 02-setup-03-positions left it ──

const STAMP = '2026-12-01T15:00:00Z';
const rank = (order: number, code: string, name: string, builtIn = true) => ({
  id: `5b0c7e1a-3d42-4f6e-9a1b-00000000000${order}`,
  organization_id: ORG_ID,
  rank_code: code,
  display_name: name,
  description: null,
  sort_order: order,
  is_active: true,
  eligible_positions: null,
  default_permission_count: builtIn ? 1 : 0,
  is_built_in: builtIn,
  created_at: STAMP,
  updated_at: STAMP,
});

const RANKS = [
  rank(0, 'fire_chief', 'Chief'),
  rank(1, 'deputy_chief', 'Deputy Chief'),
  rank(2, 'assistant_chief', 'Assistant Chief'),
  rank(3, 'captain', 'Captain'),
  rank(4, 'lieutenant', 'Lieutenant'),
  rank(5, 'engineer', 'Driver Operator'),
  rank(6, 'firefighter_ii', 'Firefighter II', false),
  rank(7, 'firefighter', 'Firefighter'),
  rank(8, 'emt', 'EMT'),
];

interface Written {
  body: Record<string, unknown>;
  session: string | undefined;
  csrf: string | undefined;
}

interface State {
  arrived: boolean;
  itTeam: Written[];
  emailTests: Written[];
  email: Written[];
  storage: Written[];
  unexpected: string[];
}

const state: State = {
  arrived: false,
  itTeam: [],
  emailTests: [],
  email: [],
  storage: [],
  unexpected: [],
};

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
        current_step: 7,
        total_steps: 12,
        steps_completed: { admin_user: { completed: true }, key_custody: { completed: true } },
        organization_name: DEPARTMENT,
      });
    case 'GET session/data':
      return json(route, { data: {} });
    case 'POST session/it-team':
      state.itTeam.push(written(request));
      return json(route, { success: true, message: 'IT team information saved successfully', step: 'it_team' });
    case 'POST test/email':
      state.emailTests.push(written(request));
      // What test_smtp_connection reports for a STARTTLS server that accepted
      // the sign-in.
      return json(route, {
        success: true,
        message: 'SMTP connection successful',
        details: {
          host: SMTP.host,
          port: Number(SMTP.port),
          encryption: 'tls',
          connected: true,
          tls_enabled: true,
          authenticated: true,
        },
      });
    case 'POST session/email':
      state.email.push(written(request));
      return json(route, { success: true, message: 'Email configuration saved successfully', step: 'email' });
    case 'POST session/file-storage':
      state.storage.push(written(request));
      return json(route, {
        success: true,
        message: 'File storage configuration saved successfully',
        step: 'file_storage',
      });
    default:
      if (state.arrived) state.unexpected.push(`${request.method()} ${endpoint}`);
      return json(route, { detail: `Not in this guide: ${endpoint}` }, 404);
  }
}

async function mockSetup(page: Page) {
  // The E2E fixtures first, for everything the app shell reads in passing;
  // the routes below are registered later, so they win where they overlap.
  await mockApi(page);
  await page.route('**/api/v1/onboarding/**', (route) => onboarding(route, route.request()));
  // The IT step's rank picker reads the ladder (useRanks, is_active=true).
  await page.route('**/api/v1/operational-ranks', (route) => json(route, RANKS));
  await page.route('**/api/v1/operational-ranks?**', (route) => json(route, RANKS));
  await page.route('**/api/v1/operational-ranks/validate**', (route) => json(route, { issues: [], total: 0 }));
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, {
      ...TEST_USER,
      id: OWNER.id,
      organization_id: ORG_ID,
      username: OWNER.username,
      email: OWNER.email,
      first_name: OWNER.first,
      last_name: OWNER.last,
      membership_type: 'active',
      rank: null,
      permissions: ['*'],
    })
  );
}

/** The plain round logo 02-setup-01-organization uploaded, as the data URL the draft keeps. */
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

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 02-setup-05-integrations', async ({ page }) => {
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

  // Off camera: leave the draft and the session as steps 1 to 7 would have.
  await page.goto('/privacy');
  const logo = await drawLogo(page);
  await page.evaluate(
    ({ department, logoData, owner, modules, session, csrf }) => {
      localStorage.setItem('has_session', '1');
      localStorage.setItem(
        'onboarding-storage',
        JSON.stringify({
          state: {
            departmentName: department,
            organizationType: 'fire_department',
            logoData,
            systemOwnerFirstName: owner.first,
            systemOwnerLastName: owner.last,
            systemOwnerEmail: owner.email,
            positionsConfig: null,
            reconciledSeededSlugs: [],
            selectedModules: modules,
            moduleStatuses: Object.fromEntries(modules.map((id) => [id, 'enabled'])),
            emailPlatform: null,
            fileStoragePlatform: null,
          },
          version: 0,
        })
      );
      sessionStorage.setItem('onboarding_session_id', session);
      sessionStorage.setItem('onboarding_csrf_token', csrf);
    },
    { department: DEPARTMENT, logoData: logo, owner: OWNER, modules: ENABLED_MODULES, session: SESSION, csrf: CSRF }
  );
  state.arrived = true;
  await page.goto('/onboarding/it-team');

  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'IT & Backup Contacts', exact: true }).waitFor();
  // A planted session, so the "setup session has ended" notice stays away.
  await expect(page.getByText('Your setup session has ended')).toHaveCount(0);
  const primaryName = page.locator('#it-contact-1-name');
  await expect(primaryName).toHaveValue(`${OWNER.first} ${OWNER.last}`);
  await expect(page.getByRole('combobox', { name: 'Operational rank for IT contact 1' })).toBeEnabled();
  await settle(page);
  await page.waitForTimeout(800);

  const enter = async (field: Locator, text: string) => {
    await tap(page, field);
    await field.press('ControlOrMeta+a');
    await field.pressSequentially(text, { delay: 55 });
  };
  // The primary card's heading carries a "*Required" marker, so match the h4's
  // text rather than an exact accessible name.
  const contactCard = (heading: string) =>
    main.locator('div.card-secondary').filter({ has: page.locator('h4', { hasText: heading }) });

  await recordShots(page, '02-setup-05-integrations', async (shot) => {
    // ── Step 8: IT & Backup Contacts ──

    await shot('intro', async () => {
      await expect(main.getByText('Step 8 of 12: IT & Backup Contacts')).toBeAttached();
      await expect(
        main.getByText('This step is optional. You can skip it — every required step is done.')
      ).toBeAttached();
      await expect(main.getByRole('button', { name: 'Skip for now', exact: true })).toBeAttached();
      await page.waitForTimeout(1500);
      await centre(page, main.getByText('Who to contact when something goes wrong with The Logbook'));
    });

    await shot('primary', async () => {
      const primary = contactCard('Primary IT Contact');
      await centre(page, primary);
      await expect(page.locator('#it-contact-1-email')).toHaveValue(OWNER.email);
      await expect(page.locator('#it-contact-1-role')).toHaveValue('IT Manager');
      await page.waitForTimeout(1500);
      await enter(page.locator('#it-contact-1-phone'), OWNER.phone);
      await expect(page.locator('#it-contact-1-phone')).toHaveValue(OWNER.phone);
    });

    await shot('add-member', async () => {
      await tap(page, main.getByRole('button', { name: 'Add Member', exact: true }));
      const second = contactCard('IT Team Member 2');
      await second.waitFor();
      await expect(second.locator('input[id$="-role"]')).toHaveValue('IT Support');
      await centre(page, second);
      await enter(second.locator('input[id$="-name"]'), VOLUNTEER.name);
      await enter(second.locator('input[id$="-email"]'), VOLUNTEER.email);
      await enter(second.locator('input[id$="-phone"]'), VOLUNTEER.phone);
      const rankPicker = page.getByRole('combobox', { name: 'Operational rank for IT contact 2' });
      await expect(rankPicker.locator('option')).toHaveCount(RANKS.length + 1);
      await choose(page, rankPicker, VOLUNTEER.rank);
      await expect(rankPicker).toHaveValue(VOLUNTEER.rank);
    });

    await shot('what-for', async () => {
      const note = main.getByText('every contact is emailed whenever a member asks to reset their password', {
        exact: false,
      });
      await centre(page, note);
      await expect(note).toContainText('Anyone without an account gets a member account when setup finishes');
      await expect(note).toContainText('Forgot your password?');
    });

    await shot('backup', async () => {
      await centre(page, main.getByRole('heading', { name: 'Backup Access Methods' }));
      await expect(main.getByText('The Logbook does not contact these automatically.', { exact: false })).toBeVisible();
      await page.waitForTimeout(1200);
      await enter(page.locator('#backup-email'), BACKUP.email);
      await expect(main.getByText('Use a different email than the primary admin account')).toBeVisible();
      await enter(page.locator('#backup-phone'), BACKUP.phone);
    });

    await shot('secondary', async () => {
      await enter(page.locator('#secondary-admin-email'), BACKUP.secondary);
      await centre(page, main.getByText('Saved with your organization settings', { exact: false }));
      await page.waitForTimeout(2500);
      await tap(page, main.getByRole('button', { name: 'Continue to Email', exact: true }));
      await expect(page.getByText('IT contacts saved')).toBeVisible();
      await page.waitForURL('**/onboarding/email-platform');
      await main.getByRole('heading', { name: 'Email Platform', exact: true }).waitFor();

      await expect.poll(() => state.itTeam.length).toBe(1);
      const saved = state.itTeam[0];
      expect(saved?.session).toBe(SESSION);
      expect(saved?.csrf).toBe(CSRF);
      expect(saved?.body).toEqual({
        it_team: [
          {
            name: `${OWNER.first} ${OWNER.last}`,
            email: OWNER.email,
            phone: OWNER.phone,
            role: 'IT Manager',
            rank: '',
          },
          {
            name: VOLUNTEER.name,
            email: VOLUNTEER.email,
            phone: VOLUNTEER.phone,
            role: 'IT Support',
            rank: VOLUNTEER.rank,
          },
        ],
        backup_access: {
          email: BACKUP.email,
          phone: BACKUP.phone,
          secondary_admin_email: BACKUP.secondary,
        },
      });
    });

    // ── Step 9: Email ──

    await shot('platforms', async () => {
      await expect(main.getByText('Step 9 of 12: Email')).toBeAttached();
      await centre(page, main.getByText('Which email service does your department use?'));
      for (const name of ['Gmail', 'Microsoft 365', 'SMTP', 'Cloudflare', 'Skip for now'])
        await expect(main.getByRole('button', { name: `Select ${name}`, exact: true })).toBeVisible();
      await page.waitForTimeout(2500);
      const skip = main.getByRole('button', { name: 'Select Skip for now', exact: true });
      await centre(page, skip);
      await expect(skip).toContainText('No email is sent until this is configured');
    });

    await shot('providers', async () => {
      const gmail = main.getByRole('button', { name: 'Select Gmail', exact: true });
      const microsoft = main.getByRole('button', { name: 'Select Microsoft 365', exact: true });
      await expect(gmail).toContainText('Sends through smtp.gmail.com');
      await expect(gmail).toContainText('Signs in with a Google App Password');
      await expect(microsoft).toContainText('Signs in with an Entra ID app registration or an App Password');
      await centre(page, gmail);
      await page.waitForTimeout(4500);
      const cloudflare = main.getByRole('button', { name: 'Select Cloudflare', exact: true });
      await expect(cloudflare).toContainText('REST API — no SMTP server needed');
      await centre(page, cloudflare);
    });

    await shot('smtp', async () => {
      const smtp = main.getByRole('button', { name: 'Select SMTP', exact: true });
      await expect(smtp).toContainText('SendGrid, Amazon SES, Mailgun, Postmark and other relays');
      await centre(page, smtp);
      await page.waitForTimeout(1500);
      await tap(page, smtp);
      await expect(smtp).toHaveAttribute('aria-pressed', 'true');
      await expect(main.getByText("Next, you'll enter your SMTP connection details.", { exact: false })).toBeVisible();
      await tap(page, main.getByRole('button', { name: 'Continue to next step' }));
      await page.waitForURL('**/onboarding/email-config');
      await main.getByRole('heading', { name: 'Configure SMTP Email' }).waitFor();
    });

    await shot('server', async () => {
      await expect(page.locator('#email-from-name')).toHaveValue(DEPARTMENT);
      await enter(page.locator('#email-from-email'), SMTP.from);
      await centre(page, page.locator('#email-from-name'));
      await page.waitForTimeout(800);
      const quickFill = page.locator('#onboarding-smtp-quick-fill');
      await expect(quickFill).toHaveValue('');
      await centre(page, quickFill);
      await page.waitForTimeout(1200);
      await enter(page.locator('#email-smtp-host'), SMTP.host);
      // Port and encryption start on 587 and STARTTLS.
      await expect(page.locator('#email-smtp-port')).toHaveValue(SMTP.port);
      await expect(page.locator('#email-smtp-encryption')).toHaveValue('tls');
      await centre(page, page.locator('#email-smtp-port'));
    });

    await shot('credentials', async () => {
      await enter(page.locator('#email-smtp-username'), SMTP.username);
      const password = page.locator('#email-smtp-password');
      await expect(password).toHaveAttribute('type', 'password');
      await enter(password, SMTP.password);
      await centre(page, password);
      await expect(main.getByText('(leave blank if the server needs no sign-in)')).toBeVisible();
      await expect(main.getByText('(required when a username is entered)')).toBeVisible();
    });

    await shot('test', async () => {
      const testButton = main.getByRole('button', { name: 'Test Email Connection', exact: true });
      await centre(page, testButton);
      await expect(main.getByText('Checks that The Logbook can connect and sign in. No email is sent.')).toBeVisible();
      await page.waitForTimeout(1800);
      await tap(page, testButton);
      await expect(main.getByRole('button', { name: 'Connection Test Passed' })).toBeVisible();
      await expect(page.getByText('SMTP connection successful')).toBeVisible();
      await expect.poll(() => state.emailTests.length).toBe(1);
      const tested = state.emailTests[0];
      expect(tested?.session).toBe(SESSION);
      expect(tested?.csrf).toBe(CSRF);
      expect(tested?.body).toEqual({
        platform: 'selfhosted',
        config: {
          smtpEncryption: 'tls',
          smtpPort: SMTP.port,
          fromName: DEPARTMENT,
          fromEmail: SMTP.from,
          smtpHost: SMTP.host,
          smtpUsername: SMTP.username,
          smtpPassword: SMTP.password,
        },
      });
      // The test saves nothing.
      expect(state.email).toEqual([]);
    });

    await shot('save-email', async () => {
      const go = main.getByRole('button', { name: 'Continue', exact: true });
      await centre(page, go);
      await page.waitForTimeout(1200);
      await tap(page, go);
      await expect(page.getByText('Email settings saved')).toBeVisible();
      await page.waitForURL('**/onboarding/file-storage');
      await main.getByRole('heading', { name: 'File Storage', exact: true }).waitFor();

      await expect.poll(() => state.email.length).toBe(1);
      const saved = state.email[0];
      expect(saved?.session).toBe(SESSION);
      expect(saved?.csrf).toBe(CSRF);
      expect(saved?.body).toEqual({
        platform: 'selfhosted',
        config: {
          smtpEncryption: 'tls',
          smtpPort: SMTP.port,
          fromName: DEPARTMENT,
          fromEmail: SMTP.from,
          smtpHost: SMTP.host,
          smtpUsername: SMTP.username,
          smtpPassword: SMTP.password,
        },
      });
    });

    // ── Step 10: File Storage ──

    const storageCard = (name: string) =>
      main.locator('button', { has: page.locator('h3', { hasText: new RegExp(`^${name}$`) }) });

    await shot('storage', async () => {
      await expect(main.getByText('Step 10 of 12: File Storage')).toBeAttached();
      const drive = storageCard('Google Drive');
      const s3 = storageCard('Amazon S3');
      await expect(drive).toContainText('Requires Google Workspace (Shared Drives)');
      await expect(drive).toContainText('once the connection test in Settings > Storage passes');
      await expect(s3).toContainText('once the connection test in Settings > Storage passes');
      await centre(page, drive);
      await page.waitForTimeout(5000);
      const onedrive = storageCard('OneDrive / SharePoint');
      await expect(onedrive).toContainText('not connected yet');
      await centre(page, onedrive);
    });

    await shot('local', async () => {
      const local = storageCard('Local Storage');
      await expect(local).toHaveAttribute('aria-pressed', 'true');
      await expect(local).toContainText('Recommended');
      await centre(page, local);
      await page.waitForTimeout(3000);
      const later = storageCard('Configure Later');
      await expect(later).toContainText('Uses local storage until then');
      await centre(page, later);
      await page.waitForTimeout(1500);
      await tap(page, main.getByRole('button', { name: 'Continue to next step' }));
      await page.waitForURL('**/onboarding/file-storage-config');
      await main.getByRole('heading', { name: 'Configure Local Storage' }).waitFor();
      // Choosing a platform with a settings page saves nothing yet.
      expect(state.storage).toEqual([]);
    });

    await shot('local-folder', async () => {
      const notice = main.getByRole('note');
      await expect(notice).toContainText('A path entered here is recorded but not used yet');
      await centre(page, notice);
      await expect(page.locator('#localStoragePath')).toHaveValue('');
      await page.waitForTimeout(3500);
      const useDefault = main.getByRole('button', { name: 'Use the default folder', exact: true });
      await centre(page, useDefault);
      await tap(page, useDefault);
      await expect(page.getByText(/Using the server.s default storage folder/)).toBeVisible();
      await page.waitForURL('**/onboarding/authentication');
      await main.getByRole('heading', { name: 'Sign-In Method', exact: true }).waitFor();

      await expect.poll(() => state.storage.length).toBe(1);
      const saved = state.storage[0];
      expect(saved?.session).toBe(SESSION);
      expect(saved?.csrf).toBe(CSRF);
      expect(saved?.body).toEqual({ platform: 'local', config: {} });
    });

    await shot('outro', async () => {
      await expect(main.getByText('Step 11 of 12: Sign-In Method')).toBeAttached();
      await centre(page, main.getByText('How should members sign in?'));
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
});
