import { test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, centre, choose, dayKey, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';

/**
 * Short 8BL — "A Leave Covers Meetings and Shifts Together".
 *
 * On a phone, as a membership officer: Members → Waivers → Create Waiver. A
 * member and Leave of Absence, then Applies To: both boxes start ticked.
 * Training Requirements is unticked and the line beneath changes to "keeps
 * training requirements active", then ticked again ("automatically generates a
 * training waiver"). The dates and reason are filled before recording; Create Waiver posts one leave of
 * absence with `exempt_from_training_waiver` false, as
 * `WaiverManagementPage.handleCreateWaiver` builds it.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const member = (id: string, first: string, last: string, rank: string) => ({
  id,
  organization_id: 'org-1',
  username: `${first}.${last}`.toLowerCase(),
  first_name: first,
  last_name: last,
  full_name: `${first} ${last}`,
  rank,
  status: 'active',
  membership_type: 'active',
});

const MEMBERS = [
  member('m-morgan', 'Morgan', 'Reyes', 'firefighter'),
  member('m-jordan', 'Jordan', 'Lee', 'lieutenant'),
  member('m-sam', 'Sam', 'Ortiz', 'firefighter'),
];

const START = zoneDay(3);
const END = zoneDay(94);
const leaves: Record<string, unknown>[] = [];
let posted: Record<string, unknown> | null = null;

async function mockWaivers(page: Page) {
  await page.route('**/api/v1/users/leaves-of-absence**', (route) => {
    if (route.request().method() === 'POST') {
      posted = route.request().postDataJSON() as Record<string, unknown>;
      const leave = {
        id: 'loa-new',
        organization_id: 'org-1',
        ...posted,
        reason: posted.reason ?? null,
        end_date: posted.end_date ?? null,
        granted_by: 'e2e-user-id',
        granted_at: new Date().toISOString(),
        active: true,
        linked_training_waiver_id: 'tw-new',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      leaves.push(leave);
      return json(route, leave, 201);
    }
    return json(route, leaves);
  });
  await page.route('**/api/v1/training/waivers**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, MEMBERS)
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE });

test('capture 8bl-leave-covers', async ({ page }) => {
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
  await signIn(page, { permissions: ['members.view', 'members.manage', 'training.view', 'training.manage'] });
  await mockWaivers(page);
  await page.goto('/members/admin/waivers?tab=create');
  await settle(page);
  // The dates and reason are filled before recording: the short is about the
  // two boxes, and typing them would use up the narration about the line.
  await page.locator('#waiver-start-date').fill(dayKey(START));
  await page.locator('#waiver-end-date').fill(dayKey(END));
  await page.getByLabel('Reason').fill('Deployed with the National Guard.');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);

  const appliesTo = page.getByRole('group', { name: 'Applies To' });
  const training = appliesTo.getByRole('checkbox', { name: 'Training Requirements' });
  const leave = appliesTo.getByRole('checkbox', { name: 'Meeting Attendance & Shift Requirements' });

  await recordShots(page, '8bl-leave-covers', async (shot) => {
    await shot('hook', async () => {
      await page.getByRole('heading', { name: 'Create New Waiver' }).waitFor();
      await page.waitForTimeout(600);
      await choose(page, page.getByLabel('Member'), 'm-morgan');
      await page.waitForTimeout(400);
      await centre(page, appliesTo);
    });
    await shot('together', async () => {
      await leave.waitFor();
      if (!(await leave.isChecked()) || !(await training.isChecked()))
        throw new Error('both boxes should start ticked');
      await page.waitForTimeout(500);
    });
    await shot('untick', async () => {
      await tap(page, training);
      await page.getByText('Creates a leave of absence but keeps training requirements active.').waitFor();
    });
    await shot('tick', async () => {
      await page.waitForTimeout(300);
      await tap(page, training);
      await page.getByText('Creates a leave of absence that automatically generates a training waiver.').waitFor();
    });
    await shot('create', async () => {
      await page.getByText('Creates a leave of absence that automatically generates a training waiver.').waitFor();
      await page.waitForTimeout(1800);
      const create = page.getByRole('button', { name: 'Create Waiver', exact: true }).last();
      await centre(page, create);
      await tap(page, create);
      await page.getByText('Waiver created for Morgan Reyes').waitFor();
      if (!posted || posted.exempt_from_training_waiver !== false || posted.user_id !== 'm-morgan') {
        throw new Error(`unexpected leave payload ${JSON.stringify(posted)}`);
      }
      await centre(page, page.getByText('Waiver created for Morgan Reyes'));
    });
  });
});
