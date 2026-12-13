import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 12K — "The Pre-Meeting Package".
 *
 * On a phone, as the secretary: the annual meeting's draft election, its
 * controls opened, and Pre-Meeting Package. In the modal, Leadership prefills
 * five officers (`GET /elections/{id}/package-recipients?mode=leadership`) and
 * ticks the full-roster version as the modal does for a leadership list; one
 * officer is removed and the board's counsel added (every address is on
 * example.org, RFC 2606). Send queues the job
 * (`POST /elections/{id}/package-send-jobs`, asserted to carry the edited
 * list and the full roster) and the toast carries the backend's own wording.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ELECTION = 'el-annual';
const MEETING = zoneDay(14);
const COUNSEL = 'counsel@example.org';

let sent: { recipient_emails: string[]; include_full_roster: boolean } | null = null;

const election = {
  id: ELECTION,
  organization_id: 'org-1',
  title: '2027 Annual Meeting Election',
  description: 'Officer elections and the bylaws amendment, at the annual meeting.',
  election_type: 'officer',
  positions: ['Captain', 'Lieutenant', 'Secretary'],
  ballot_items: [],
  start_date: zoned(MEETING, 19, 30).toISOString(),
  end_date: zoned(MEETING, 21, 0).toISOString(),
  status: 'draft',
  closed_at: null,
  total_votes: 0,
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  results_visible_immediately: false,
  email_sent: false,
  voting_method: 'simple_majority',
  victory_condition: 'most_votes',
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 1,
  is_runoff: false,
  runoff_round: 0,
  meeting_kind: 'annual',
  created_at: zoneDay(-10).toISOString(),
  updated_at: zoneDay(-1).toISOString(),
};

const person = (id: string, name: string, email: string) => ({ user_id: id, name, email });

const LEADERSHIP = [
  person('u-brooks', 'Chief Avery Brooks', 'avery.brooks@example.org'),
  person('u-ortiz', 'Capt. Sam Ortiz', 'sam.ortiz@example.org'),
  person('u-reyes', 'Lt. Marco Reyes', 'marco.reyes@example.org'),
  person('u-whitfield', 'Dana Whitfield', 'dana.whitfield@example.org'),
  person('u-natarajan', 'Priya Natarajan', 'priya.natarajan@example.org'),
];

async function mockElections(page: Page) {
  await page.route('**/api/v1/elections/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1/elections', '');
    if (path === `/${ELECTION}`) return json(route, election);
    if (path === `/${ELECTION}/package-recipients`) return json(route, { recipients: LEADERSHIP });
    if (path === `/${ELECTION}/package-send-jobs` && req.method() === 'POST') {
      sent = req.postDataJSON() as typeof sent;
      return json(route, {
        id: 'job-package',
        election_id: ELECTION,
        kind: 'package',
        status: 'queued',
        created_at: new Date().toISOString(),
        started_at: null,
        finished_at: null,
        result: null,
        error: null,
      });
    }
    if (path === `/${ELECTION}/ballot-send-jobs/job-package`) {
      const count = sent?.recipient_emails.length ?? 0;
      return json(route, {
        id: 'job-package',
        election_id: ELECTION,
        kind: 'package',
        status: 'completed',
        created_at: new Date().toISOString(),
        started_at: new Date().toISOString(),
        finished_at: new Date().toISOString(),
        result: {
          success: true,
          recipients_count: count,
          failed_count: 0,
          skipped_count: 0,
          skipped_details: [],
          message: `Pre-meeting package sent to ${count} recipient(s)`,
        },
        error: null,
      });
    }
    if (path === `/${ELECTION}/manual-ballots`) return json(route, { batches: [] });
    return json(route, []);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12k-pre-meeting-package', async ({ page }) => {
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
  await signIn(page, {
    permissions: [...TEST_USER.permissions, 'elections.view', 'elections.manage'],
  });
  await mockElections(page);
  await page.goto(`/elections/${ELECTION}`);
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const packageButton = seen(page.getByRole('button', { name: 'Pre-Meeting Package' }));
  await tap(page, seen(page.getByRole('button', { name: 'More' })));
  await tap(page, seen(page.getByRole('button', { name: 'Details and all controls' })));
  await centre(page, packageButton);

  const dialog = page.getByRole('dialog', { name: 'Email Pre-Meeting Package' });

  await recordShots(page, '12k-pre-meeting-package', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(2500);
      await tap(page, packageButton);
      await dialog.waitFor();
      await page.waitForTimeout(6000);
    });
    await shot('recipients', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Leadership', exact: true }));
      await dialog.getByText('Recipients (5)').waitFor();
      await page.waitForTimeout(1200);
      await tap(page, dialog.getByRole('button', { name: 'Remove priya.natarajan@example.org' }));
      await page.waitForTimeout(600);
      const add = dialog.getByRole('textbox', { name: 'Add an email address' });
      await centre(page, add);
      await tap(page, add);
      await add.pressSequentially(COUNSEL, { delay: 45 });
      await tap(page, dialog.getByRole('button', { name: 'Add', exact: true }));
      await dialog.getByText(COUNSEL).waitFor();
      await page.waitForTimeout(800);
    });
    await shot('versions', async () => {
      const roster = dialog.getByRole('checkbox', { name: /Include full roster detail/ });
      await centre(page, roster);
      if (!(await roster.isChecked())) throw new Error('a leadership list should default to the full roster');
      await page.waitForTimeout(3000);
    });
    await shot('send', async () => {
      await centre(page, dialog.getByRole('button', { name: 'Member version' }));
      await page.waitForTimeout(1800);
      const send = dialog.getByRole('button', { name: 'Send to 5 recipients' });
      await centre(page, send);
      await tap(page, send);
      await seen(page.getByText('Pre-meeting package sent to 5 recipient(s)')).waitFor();
      const emails = sent?.recipient_emails ?? [];
      if (
        emails.length !== 5 ||
        !emails.includes(COUNSEL) ||
        emails.includes('priya.natarajan@example.org') ||
        sent?.include_full_roster !== true
      )
        throw new Error(`the package was not sent as edited: ${JSON.stringify(sent)}`);
      await page.waitForTimeout(1500);
    });
  });
});
