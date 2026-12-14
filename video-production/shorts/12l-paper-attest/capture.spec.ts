import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 12L — "Why Isn't My Paper Batch Counting? Attestation".
 *
 * On a phone, as an election officer, in an open election's full controls
 * (the phone dashboard's More, then Details and all controls). A paper batch
 * of 23 ballots recorded by Dana Whitfield, attested once by Priya Natarajan,
 * reads Pending 1/2. Attest Count (`POST .../manual-ballots/{batch}/attest`,
 * asserted) confirms it, with the endpoint's own message.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ELECTION = 'el-captain';
const TODAY = zoneDay(0);
const BATCH = 'batch-meeting-floor';

let attested = false;

const election = {
  id: ELECTION,
  organization_id: 'org-1',
  title: 'Captain Election',
  election_type: 'officer',
  positions: ['Captain'],
  ballot_items: [],
  start_date: new Date(Date.now() - 2 * 3_600_000).toISOString(),
  end_date: new Date(Date.now() + 22 * 3_600_000).toISOString(),
  status: 'open',
  total_votes: 31,
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  results_visible_immediately: false,
  email_sent: true,
  voting_method: 'simple_majority',
  victory_condition: 'most_votes',
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 1,
  is_runoff: false,
  runoff_round: 0,
  created_at: zoneDay(-20).toISOString(),
  updated_at: zoned(TODAY, 18, 0).toISOString(),
};

const batch = () => ({
  batch_id: BATCH,
  status: attested ? 'confirmed' : 'pending',
  recorded_by: 'u-dana',
  recorded_by_name: 'Dana Whitfield',
  recorded_at: new Date(Date.now() - 40 * 60_000).toISOString(),
  notes: 'Paper ballots from the meeting floor',
  ballots_cast: 23,
  over_count_override: false,
  required_attestations: 2,
  attestations: [
    { user_id: 'u-priya', name: 'Priya Natarajan', attested_at: new Date(Date.now() - 25 * 60_000).toISOString() },
    ...(attested
      ? [
          {
            user_id: TEST_USER.id,
            name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
            attested_at: new Date().toISOString(),
          },
        ]
      : []),
  ],
  totals: [
    { candidate_id: 'c-sam', candidate_name: 'Sam Ortiz', position: 'Captain', count: 14 },
    { candidate_id: 'c-dana', candidate_name: 'Dana Whitfield', position: 'Captain', count: 9 },
  ],
  total_ballots: 23,
});

async function mockElection(page: Page) {
  await page.route('**/api/v1/elections/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1/elections', '');
    if (path === '/settings')
      return json(route, { paper_ballots_enabled: true, paper_ballot_attestations_required: 2 });
    if (path === `/${ELECTION}/manual-ballots/${BATCH}/attest` && req.method() === 'POST') {
      attested = true;
      return json(route, {
        attestations: 2,
        required: 2,
        status: 'confirmed',
        message: 'Batch fully attested — its ballots now count in results',
      });
    }
    if (path === `/${ELECTION}/manual-ballots`) return json(route, { batches: [batch()] });
    if (path === `/${ELECTION}/stats`)
      return json(route, {
        election_id: ELECTION,
        total_candidates: 2,
        total_votes_cast: 31,
        total_eligible_voters: 72,
        total_voters: 31,
        voter_turnout_percentage: 43.1,
        votes_by_position: { Captain: 31 },
        voting_timeline: [],
      });
    if (path === `/${ELECTION}`) return json(route, election);
    return json(route, []);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12l-paper-attest', async ({ page }) => {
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
  await mockElection(page);
  await page.goto(`/elections/${ELECTION}`);
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const card = seen(page.getByRole('listitem').filter({ hasText: '23 ballots' }));
  await tap(page, seen(page.getByRole('button', { name: 'More' })));
  await tap(page, seen(page.getByRole('button', { name: 'Details and all controls' })));
  await card.waitFor();
  await centre(page, card);

  await recordShots(page, '12l-paper-attest', async (shot) => {
    await shot('hook', async () => {
      await seen(card.getByText('Pending 1/2')).waitFor();
    });
    await shot('rule', async () => {
      await centre(page, seen(page.getByText(/^Pending batches do not count in results/)));
      await page.waitForTimeout(4000);
      await centre(page, card);
    });
    await shot('attest', async () => {
      await tap(page, card.getByRole('button', { name: 'Attest Count' }));
      await seen(page.getByText('Batch fully attested — its ballots now count in results')).waitFor();
      if (!attested) throw new Error('the attestation was not posted');
      await seen(card.getByText('Confirmed')).waitFor();
    });
    await shot('close', async () => {
      await centre(page, seen(card.getByRole('button', { name: 'Void Batch' })));
    });
  });
});
