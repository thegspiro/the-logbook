import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 12B — "Test Ballots: Practice Without Polluting the Results".
 *
 * On a phone, as an election administrator: Election Settings → Test Ballot,
 * the draft election chosen and Send Test Ballot
 * (`POST /elections/{id}/send-test-ballot`, asserted), with the backend's own
 * "Test ballot sent to your email". Then the emailed link (the token is made
 * up and the page is served locally): the TEST BALLOT notice, a vote cast
 * (`POST /elections/ballot/vote/bulk`, asserted), "Test Ballot Submitted", and
 * the receipt verified (`POST /elections/{id}/verify-receipt`, asserted)
 * with the backend's test-vote answer: recorded, not counted.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const TOKEN = 'fedcba9876543210fedcba9876543210';
const ELECTION = 'el-officers';
const RECEIPT = '7b3e9d1f5a2c8e4b6d0f3a7c9e1b5d8f2a4c6e0b3d7f9a1c5e8b2d4f6a0c3e7b';

const state = {
  sent: null as string | null,
  cast: null as { token: string; votes: { ballot_item_id: string; choice: string }[] } | null,
  verified: null as string | null,
  votedAt: '',
};

const settings = {
  default_voting_method: 'simple_majority',
  default_victory_condition: 'most_votes',
  default_victory_percentage: null,
  default_anonymous_voting: true,
  default_allow_write_ins: false,
  default_quorum_type: 'none',
  default_quorum_value: null,
  proxy_voting_enabled: false,
  max_proxies_per_person: 1,
  nominations_enabled: true,
  paper_ballots_enabled: true,
  reminders_enabled: true,
  auto_open_enabled: true,
  paper_ballot_attestations_required: 2,
  annual_eligibility: null,
  bylaws_eligibility: null,
  special_eligibility: null,
  voter_rows: [],
  tier_voting_rules: [],
  security: null,
};

const start = new Date(Date.now() + 3 * 24 * 3_600_000);
const end = new Date(start.getTime() + 2 * 3_600_000);

const drafts = [
  {
    id: ELECTION,
    title: '2027 Line Officer Election',
    election_type: 'officer',
    status: 'draft',
    start_date: start.toISOString(),
    end_date: end.toISOString(),
    positions: ['Captain', 'Lieutenant'],
    total_votes: 0,
    is_runoff: false,
    runoff_round: 0,
    parent_election_id: null,
    created_at: new Date(Date.now() - 7 * 24 * 3_600_000).toISOString(),
  },
];

const item = (id: string, position: string) => ({
  id,
  type: 'officer_election',
  title: position,
  position,
  vote_type: 'candidate_selection',
  eligible_voter_types: ['all'],
});

const candidate = (id: string, name: string, position: string, order: number) => ({
  id,
  election_id: ELECTION,
  name,
  position,
  nomination_date: '2026-11-20T12:00:00Z',
  accepted: true,
  is_write_in: false,
  display_order: order,
  created_at: '2026-11-20T12:00:00Z',
  updated_at: '2026-11-20T12:00:00Z',
});

const ballot = {
  election: {
    id: ELECTION,
    title: '2027 Line Officer Election',
    election_type: 'officer',
    start_date: start.toISOString(),
    end_date: end.toISOString(),
    status: 'draft',
    allow_write_ins: false,
    voting_method: 'simple_majority',
    max_votes_per_position: 1,
    ballot_items: [item('item-captain', 'Captain'), item('item-lieutenant', 'Lieutenant')],
  },
  candidates: [
    candidate('c-sam', 'Sam Ortiz', 'Captain', 1),
    candidate('c-dana', 'Dana Whitfield', 'Captain', 2),
    candidate('c-priya', 'Priya Natarajan', 'Lieutenant', 3),
    candidate('c-marco', 'Marco Reyes', 'Lieutenant', 4),
  ],
  is_test: true,
};

async function mockElections(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/elections',
    (route) => json(route, drafts)
  );
  await page.route('**/api/v1/elections/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1/elections', '');
    if (path === '/settings') return json(route, settings);
    if (path === '/ballot/lookup') return json(route, ballot);
    if (path === '/ballot/vote/bulk' && req.method() === 'POST') {
      state.cast = req.postDataJSON() as typeof state.cast;
      state.votedAt = new Date().toISOString();
      return json(route, {
        success: true,
        votes_cast: 2,
        abstentions: 0,
        message: 'Vote recorded',
        receipt_hashes: [RECEIPT],
      });
    }
    if (path === `/${ELECTION}/send-test-ballot` && req.method() === 'POST') {
      state.sent = ELECTION;
      return json(route, { success: true, message: 'Test ballot sent to your email' });
    }
    if (path === `/${ELECTION}/verify-receipt` && req.method() === 'POST') {
      state.verified = (req.postDataJSON() as { receipt: string }).receipt;
      // As the endpoint answers a test vote's receipt.
      return json(route, {
        verified: true,
        counted: false,
        message: 'This was a test vote. It was recorded but is not counted toward the election results.',
        voted_at: state.votedAt,
        position: 'Captain',
      });
    }
    return json(route, []);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12b-test-ballots', async ({ page }) => {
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
  await page.goto('/elections/settings?tab=test');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const choose = async (name: string) => {
    const option = seen(page.getByRole('radio', { name }));
    await centre(page, option);
    await tap(page, option);
    await page.waitForTimeout(400);
  };
  const select = seen(page.locator('#test-ballot-election'));
  await select.waitFor();
  await centre(page, select);

  await recordShots(page, '12b-test-ballots', async (shot) => {
    // Each cut is made off camera at the end of the shot before it, so the
    // frozen frame sits under that shot's narration rather than the next one's.
    await shot('send', async () => {
      await page.waitForTimeout(900);
      await tap(page, select);
      await select.selectOption(ELECTION);
      await page.waitForTimeout(600);
      await tap(page, seen(page.getByRole('button', { name: 'Send Test Ballot' })));
      await seen(page.getByText('Test ballot sent to your email')).waitFor();
      if (state.sent !== ELECTION) throw new Error('the test ballot was not requested');
      await page.waitForTimeout(2500);
      await offCamera(async () => {
        await page.goto(`/ballot#token=${TOKEN}`);
        await settle(page);
        await seen(page.getByRole('status', { name: 'Test ballot notice' })).waitFor();
      });
    });
    await shot('vote', async () => {
      await page.waitForTimeout(2200);
      await choose('Sam Ortiz');
      await choose('Priya Natarajan');
      const submit = seen(page.getByRole('button', { name: 'Submit Ballot' }));
      await centre(page, submit);
      await tap(page, submit);
      const dialog = page.getByRole('dialog', { name: 'Confirm Your Ballot' });
      await tap(page, dialog.getByRole('button', { name: 'Cast Ballot' }));
      await seen(page.getByRole('heading', { name: 'Test Ballot Submitted' })).waitFor();
      if (state.cast?.token !== TOKEN || state.cast.votes.length !== 2)
        throw new Error(`the test ballot was not cast: ${JSON.stringify(state.cast)}`);
    });
    await shot('flagged', async () => {
      await centre(page, seen(page.getByText(/^This was a test ballot\./)));
      await page.waitForTimeout(3000);
    });
    await shot('receipt', async () => {
      const input = seen(page.getByRole('textbox', { name: 'Receipt' }));
      await centre(page, input);
      await tap(page, input);
      await input.fill(RECEIPT);
      await page.waitForTimeout(500);
      await tap(page, seen(page.getByRole('button', { name: 'Verify' })));
      const status = seen(page.getByRole('status').filter({ hasText: 'Test vote — not counted' }));
      await status.waitFor();
      if (state.verified !== RECEIPT) throw new Error(`the receipt was not sent: ${state.verified}`);
      await centre(page, status);
    });
  });
});
