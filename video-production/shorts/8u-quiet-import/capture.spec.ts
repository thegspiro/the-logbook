import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8U — "Don't Email Sixty People a Password Link by Accident".
 *
 * On a phone, as a membership coordinator with email set up. Import Members
 * takes a clean 12-row roster; the preview's "Send welcome emails now" box is
 * unticked, as ImportMembers.tsx starts it. The import runs and every create
 * the capture sees carries `send_welcome_email: false` (asserted — the
 * backend's own default is true, so the flag must be sent). Then Member
 * Management → a new member's ⋯ menu → Reset Password, with "change at next
 * sign-in" left ticked (the body is asserted). Last, Add Member's Account
 * Password section, where leaving the box unticked emails a temporary password.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const NAMES = [
  ['Avery', 'Brooks'],
  ['Casey', 'Nguyen'],
  ['Devon', 'Hale'],
  ['Emerson', 'Kim'],
  ['Finley', 'Ortiz'],
  ['Gray', 'Patel'],
  ['Harper', 'Reyes'],
  ['Jamie', 'Santos'],
  ['Kendall', 'Moore'],
  ['Logan', 'Price'],
  ['Morgan', 'Okafor'],
  ['Noel', 'Fischer'],
];
const HEADER = ['firstName', 'lastName', 'email', 'joinDate', 'role'];
const CSV =
  [
    HEADER,
    ...NAMES.map(([f = '', l = ''], i) => [
      f,
      l,
      `${f}.${l}@example.org`.toLowerCase(),
      `20${String(12 + i).padStart(2, '0')}-0${(i % 9) + 1}-15`,
      'Member',
    ]),
  ]
    .map((r) => r.join(','))
    .join('\n') + '\n';

const PASSWORD = 'Ladder-Four-Pumper-27';

const member = (id: string, first: string, last: string, email: string, num: string) => ({
  id,
  username: email.split('@')[0],
  email,
  first_name: first,
  last_name: last,
  full_name: `${first} ${last}`,
  membership_number: num,
  organization_id: 'org-1',
  status: 'active',
  is_active: true,
  membership_type: 'active',
  member_status: 'regular',
  member_class: 'operational',
  station: 'Station 1',
  roles: [{ id: 'role-member', slug: 'member', name: 'Member' }],
});

const roster = [member('u-lee', 'Jordan', 'Lee', 'jordan.lee@example.org', '114')];
const createBodies: Array<Record<string, unknown>> = [];
let resetBody: Record<string, unknown> | null = null;

async function mockMembers(page: Page) {
  await page.route('**/api/v1/roles**', (route) =>
    json(route, [
      { id: 'role-member', slug: 'member', name: 'Member', mirrors_rank: false },
      { id: 'role-secretary', slug: 'secretary', name: 'Secretary', mirrors_rank: false },
    ])
  );
  await page.route('**/api/v1/users/welcome-email-available', (route) => json(route, { available: true }));
  await page.route('**/api/v1/users/with-roles**', (route) => json(route, roster));
  await page.route('**/api/v1/users', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = route.request().postDataJSON() as Record<string, unknown>;
    createBodies.push(body);
    const n = roster.length;
    const created = member(
      `u-new-${n}`,
      String(body.first_name),
      String(body.last_name),
      String(body.email),
      String(200 + n)
    );
    roster.push(created);
    return json(route, created, 201);
  });
  await page.route('**/api/v1/users/*/reset-password', (route) => {
    resetBody = route.request().postDataJSON() as Record<string, unknown>;
    return json(route, { message: 'Password reset' });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8u-quiet-import', async ({ page }) => {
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
  await signIn(page, { permissions: [...TEST_USER.permissions, 'members.manage', 'members.view', 'users.create'] });
  await mockMembers(page);
  await page.goto('/members/admin?tab=import');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();

  await recordShots(page, '8u-quiet-import', async (shot) => {
    await shot('hook', async () => {
      const choose = seen(page.getByText('Choose a CSV file to upload'));
      await centre(page, choose);
      const chooser = page.waitForEvent('filechooser');
      await tap(page, choose);
      await (await chooser).setFiles({ name: 'roster.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
      const preview = seen(page.getByRole('heading', { name: 'Step 2: Preview Data' }));
      await preview.waitFor();
      await page.waitForTimeout(2500);
      await centre(page, preview);
      await page.waitForTimeout(1500);
    });
    await shot('off', async () => {
      const box = seen(page.getByRole('checkbox', { name: /Send welcome emails now/ }));
      await centre(page, box);
      if (await box.isChecked()) throw new Error('welcome emails start ticked');
    });
    await shot('import', async () => {
      const go = seen(page.getByRole('button', { name: 'Import 12 Members' }));
      await centre(page, go);
      await tap(page, go);
      await seen(page.getByRole('heading', { name: 'Import Complete' })).waitFor();
      await centre(page, seen(page.getByRole('heading', { name: 'Import Complete' })));
      if (createBodies.length !== 12) throw new Error(`${createBodies.length} creates`);
      const emailed = createBodies.filter((b) => b.send_welcome_email !== false);
      if (emailed.length) throw new Error(`${emailed.length} creates asked for a welcome email`);
      await page.waitForTimeout(800);
      await offCamera(async () => {
        await page.goto('/members/admin?tab=manage');
        await settle(page);
      });
    });
    await shot('reset', async () => {
      const more = seen(page.getByRole('button', { name: 'More actions for Avery Brooks' }));
      await centre(page, more);
      await tap(page, more);
      await tap(page, seen(page.getByRole('menuitem', { name: 'Reset password for Avery Brooks' })));
      await seen(page.getByLabel('New Password')).fill(PASSWORD);
      await seen(page.getByLabel('Confirm Password')).fill(PASSWORD);
      const force = seen(page.getByRole('checkbox', { name: /change this password at next sign-in/ }));
      await centre(page, force);
      if (!(await force.isChecked())) throw new Error('force change starts unticked');
      await page.waitForTimeout(600);
      await tap(page, seen(page.getByRole('button', { name: 'Reset Password' })));
      await seen(page.getByText('Password reset for Avery Brooks')).waitFor();
      const sent = resetBody as Record<string, unknown> | null;
      if (sent?.new_password !== PASSWORD || sent.force_change !== true)
        throw new Error(`unexpected reset body ${JSON.stringify(sent)}`);
      await page.waitForTimeout(700);
      await offCamera(async () => {
        await page.goto('/members/admin?tab=add');
        await settle(page);
      });
    });
    await shot('add', async () => {
      const box = seen(page.getByRole('checkbox', { name: /Set initial password/ }));
      await centre(page, box);
      await seen(page.getByText('Leave unchecked to email the member a temporary password.')).waitFor();
      await page.waitForTimeout(1500);
    });
  });
});
