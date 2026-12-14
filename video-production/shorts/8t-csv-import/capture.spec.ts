import { readFile } from 'node:fs/promises';

import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8T — "Fix the Whole CSV Before You Import Anyone".
 *
 * On a phone, as a membership coordinator: Members Administration → Import
 * Members. A 24-row roster is chosen; the page checks every row before
 * creating anyone and lists 3 that will not import. Line 10 carries three
 * reasons at once — a date it cannot read, a role that matches none
 * configured, and an email already on the roster. Download Error Report hands
 * back only the failed rows, unchanged, with `errorReason` first (the capture
 * reads the file and asserts both). The template's John Doe, left in, is one
 * of the three. Nothing is created: the capture asserts no create request.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const HEADER = ['firstName', 'lastName', 'email', 'primaryPhone', 'joinDate', 'role'];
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
  ['Parker', 'Wright'],
  ['Quinn', 'Adams'],
  ['Riley', 'Turner'],
  ['Rowan', 'Bishop'],
  ['Sawyer', 'Lopez'],
  ['Skyler', 'Chen'],
  ['Tatum', 'Ward'],
  ['Wren', 'Ellis'],
  ['Blair', 'Hughes'],
];
const good = (first: string, last: string, i: number) => [
  first,
  last,
  `${first}.${last}@example.org`.toLowerCase(),
  `(555) 01${String(i).padStart(2, '0')}-0000`.slice(0, 14),
  `20${String(10 + (i % 14)).padStart(2, '0')}-0${(i % 9) + 1}-15`,
  'Member',
];
const BAD_THREE = ['Sam', 'Delgado', 'jordan.lee@example.org', '(555) 0199-0000', '13/45/2019', 'Captian'];
const BAD_DATE = ['Robin', 'Marsh', 'robin.marsh@example.org', '(555) 0198-0000', 'March 2nd', 'Member'];
const JOHN_DOE = ['John', 'Doe', 'john.doe@example.com', '(555) 123-4567', '2020-01-15', 'Member'];

const ROWS = NAMES.map(([f, l], i) => good(f ?? '', l ?? '', i));
ROWS.splice(7, 0, BAD_THREE); // line 10, once John Doe is on top
ROWS.splice(15, 0, BAD_DATE);
ROWS.unshift(JOHN_DOE); // left in from the template, as the top row
const CSV = [HEADER, ...ROWS].map((r) => r.join(',')).join('\n') + '\n';

let created = 0;

async function mockImport(page: Page) {
  await page.route('**/api/v1/roles**', (route) =>
    json(route, [
      { id: 'role-member', slug: 'member', name: 'Member', mirrors_rank: false },
      { id: 'role-secretary', slug: 'secretary', name: 'Secretary', mirrors_rank: false },
      { id: 'role-training', slug: 'training_officer', name: 'Training Officer', mirrors_rank: false },
    ])
  );
  await page.route('**/api/v1/users/with-roles**', (route) =>
    json(route, [
      {
        id: 'u-lee',
        username: 'jlee',
        email: 'jordan.lee@example.org',
        first_name: 'Jordan',
        last_name: 'Lee',
        full_name: 'Jordan Lee',
        membership_number: '114',
        organization_id: 'org-1',
        status: 'active',
        is_active: true,
        membership_type: 'active',
        member_status: 'regular',
        member_class: 'operational',
        station: 'Station 1',
        roles: [{ id: 'role-member', slug: 'member', name: 'Member' }],
      },
    ])
  );
  await page.route('**/api/v1/users', (route) => {
    if (route.request().method() === 'POST') created += 1;
    return route.fallback();
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE, acceptDownloads: true });

test('capture 8t-csv-import', async ({ page }) => {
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
  await mockImport(page);
  await page.goto('/members/admin?tab=import');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();

  await recordShots(page, '8t-csv-import', async (shot) => {
    await shot('hook', async () => {
      const step = seen(page.getByRole('heading', { name: 'Step 1: Upload CSV File' }));
      await step.waitFor();
      await centre(page, step);
    });
    await shot('check', async () => {
      const choose = seen(page.getByText('Choose a CSV file to upload'));
      const chooser = page.waitForEvent('filechooser');
      await tap(page, choose);
      await (await chooser).setFiles({ name: 'roster.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
      const preview = seen(page.getByText(/members that will be imported/));
      await preview.waitFor();
      await centre(page, seen(page.getByRole('heading', { name: 'Step 2: Preview Data' })));
    });
    await shot('reasons', async () => {
      await seen(page.getByText('3 row(s) will not be imported')).waitFor();
      const line = seen(page.getByText('Line 10', { exact: true }));
      await centre(page, line);
    });
    await shot('download', async () => {
      const button = seen(page.getByRole('button', { name: 'Download Error Report' }));
      await centre(page, button);
      await page.waitForTimeout(600);
      const download = page.waitForEvent('download');
      await tap(page, button);
      const file = await (await download).path();
      const report = await readFile(file, 'utf8');
      const lines = report.trim().split(/\r?\n/);
      if (!lines[0]?.startsWith('errorReason,firstName') || lines.length !== 4)
        throw new Error(`unexpected error report:\n${report}`);
      if (!lines.some((l) => l.includes('13/45/2019') && l.includes('Captian')))
        throw new Error(`the report lost the original row:\n${report}`);
      await page.waitForTimeout(800);
    });
    await shot('johndoe', async () => {
      const example = seen(page.getByText(/This is the template's example row/));
      await centre(page, example);
      await page.waitForTimeout(600);
      if (created !== 0) throw new Error(`${created} members were created`);
    });
  });
});
