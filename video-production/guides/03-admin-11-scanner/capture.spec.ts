import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * IT Manager Guide, August 14 insert for Chapter 4 — the directory and the ID
 * card scanner are separate permissions, on a landscape tablet. Scripts 06
 * and 07 carry the same beat.
 *
 * First signed in with members.view and nothing that opens Administration:
 * the member directory loads, and the menu has no Scan Member ID (asserted).
 * Then, off camera, signed in again with users.view added, as a refreshed
 * session would be after the position changed: Administration › Members now
 * lists Scan Member ID (asserted), which is the same users.view or
 * members.manage rule the /members/scan route applies. The directory is the
 * 6-member-06-documents roster. Every name is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const BASE = ['members.view', 'events.view', 'documents.view'];

const PEOPLE: [string, string, string, string, string][] = [
  ['Pat', 'Morgan', '001', 'fire_chief', 'active'],
  ['Dana', 'Smith', '014', 'captain', 'active'],
  ['Taylor', 'Brooks', '022', 'lieutenant', 'active'],
  ['Riya', 'Patel', '031', 'engineer', 'active'],
  ['Morgan', 'Kim', '037', 'firefighter', 'active'],
  ['Jordan', 'Lee', '040', 'firefighter', 'active'],
  ['Sam', 'Ortiz', '044', 'firefighter', 'active'],
  ['Chris', 'Reyes', '052', 'firefighter', 'active'],
  ['Ada', 'Okafor', '058', 'firefighter', 'probationary'],
  ['Jamie', 'Nguyen', '061', 'emt', 'active'],
  ['Lee', 'Walsh', '070', 'emt', 'active'],
];

const directory = () =>
  PEOPLE.map(([first, last, number, rank, status]) => ({
    id: `u-${last.toLowerCase()}`,
    first_name: first,
    last_name: last,
    preferred_name: null,
    display_name: `${first} ${last}`,
    full_name: `${first} ${last}`,
    membership_number: number,
    photo_url: null,
    status,
    rank,
    email: null,
    phone: null,
    mobile: null,
  }));

async function mockDirectory(page: Page) {
  await page.route('**/api/v1/users/directory**', (route) => json(route, directory()));
  await page.route('**/api/v1/users/contact-info-enabled**', (route) =>
    json(route, { enabled: false, show_email: false, show_phone: false, show_mobile: false })
  );
  await page.route('**/api/v1/users/membership-tiers/names**', (route) => json(route, { tiers: [] }));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-11-scanner', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: BASE });
  await mockDirectory(page);
  await page.goto('/members');

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const scan = nav.getByText('Scan Member ID', { exact: true });
  await main.getByText('Dana Smith').locator('visible=true').first().waitFor();
  await settle(page);

  await recordShots(page, '03-admin-11-scanner', async (shot) => {
    await shot('directory', async () => {
      await page.waitForTimeout(800);
    });
    await shot(
      'missing',
      async () => {
        await expect(nav.getByText('Administration', { exact: true })).toHaveCount(0);
        await expect(scan).toHaveCount(0);
        await centre(page, nav.getByText('Evaluations', { exact: true }));
      },
      async () => {
        await signIn(page, { permissions: [...BASE, 'users.view'] });
        await mockDirectory(page);
        await page.goto('/members');
        await main.getByText('Dana Smith').locator('visible=true').first().waitFor();
        await settle(page);
      }
    );
    await shot('added', async () => {
      await expect(nav.getByText('Administration', { exact: true }).first()).toBeVisible();
      if ((await scan.count()) === 0) {
        const group = menuEntry(nav, { name: 'Members', exact: true }).last();
        await centre(page, group);
        await tap(page, group);
      }
      await scan.waitFor({ state: 'attached' });
      await page.waitForTimeout(400);
      await centre(page, scan);
    });
    await shot('same', async () => {
      await page.waitForTimeout(800);
    });
  });
});
