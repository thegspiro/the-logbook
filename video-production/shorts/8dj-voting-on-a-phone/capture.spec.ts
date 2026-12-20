import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8DJ — "Run the Vote From Your Phone", on a phone, at the meeting.
 *
 * An officer who can manage elections opens an open election on a phone,
 * where its Overview is the meeting-night dashboard (ElectionPhoneDashboard):
 * "31 / 48 members have voted" with a turnout bar, the time left, one
 * full-width Close Election button, and the Live list (Resend ballot emails,
 * Remind non-voters, Record paper ballots, Check members in, Extend voting).
 * More lists every section; Cast Vote opens the officer's own in-app ballot.
 * Cast Ballot is asserted to POST /elections/{id}/ballot with exactly
 * { votes: [{ ballot_item_id: 'item-chief', choice: 'cand-dana' }] }, and the
 * answer carries the receipt the ballot shows once. Back on the dashboard the
 * tally reads 32 / 48. Close Election is asserted to POST /elections/{id}/close
 * with no body, and the page moves to the Results section.
 *
 * The browser's clock is fixed at 7:40 PM on the render day, with voting
 * open from 7 to 9 PM. Every name is invented, and the receipt is a made-up
 * hash.
 */

const ORG = 'org-1';
const ID = 'election-2027';
const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 19, 40);
const OPENED = zoned(TODAY, 19, 0).toISOString();
const ENDS = zoned(TODAY, 21, 0).toISOString();
const STAMP = zoned(zoneDay(-14), 10, 0).toISOString();
const ELIGIBLE = 48;
const RECEIPT = '3f9c1e7a52b84d06c9e1a7f3b2d5408e6a1c9f7b3e5d2a8064c1f9e7b3a5d208';

const state = {
  status: 'open' as 'open' | 'closed',
  voters: 31,
  voted: false,
  casts: [] as unknown[],
  closes: [] as (string | null)[],
  unmocked: new Set<string>(),
};

const CANDIDATES = [
  ['cand-dana', 'Dana Whitaker', 'Twelve years on Engine 2; I want every new member mentored for a full year.'],
  ['cand-chris', 'Chris Okafor', 'Better pump training and a fairer duty roster.'],
].map(([id, name, statement], i) => ({
  id,
  election_id: ID,
  name,
  position: 'Chief',
  statement,
  nomination_date: STAMP,
  accepted: true,
  is_write_in: false,
  display_order: i,
  created_at: STAMP,
  updated_at: STAMP,
}));

const BALLOT_ITEMS = [
  {
    id: 'item-chief',
    type: 'officer_election',
    title: 'Fire Chief',
    position: 'Chief',
    eligible_voter_types: ['all'],
    vote_type: 'candidate_selection',
  },
];

const election = () => ({
  id: ID,
  organization_id: ORG,
  title: '2027 Officer Election',
  election_type: 'general',
  positions: ['Chief'],
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  results_visible_immediately: false,
  voting_method: 'simple_majority',
  victory_condition: 'majority',
  enable_runoffs: false,
  start_date: OPENED,
  end_date: ENDS,
  status: state.status,
  ballot_items: BALLOT_ITEMS,
  email_sent: true,
  email_sent_at: OPENED,
  is_runoff: false,
  runoff_round: 0,
  closed_at: state.status === 'closed' ? NOW.toISOString() : null,
  total_votes: state.voters,
  total_voters: state.voters,
  voter_turnout_percentage: Math.round((state.voters / ELIGIBLE) * 1000) / 10,
  created_at: STAMP,
  updated_at: STAMP,
});

const stats = () => ({
  election_id: ID,
  total_candidates: CANDIDATES.length,
  total_votes_cast: state.voters,
  total_eligible_voters: ELIGIBLE,
  total_voters: state.voters,
  voter_turnout_percentage: Math.round((state.voters / ELIGIBLE) * 1000) / 10,
  votes_by_position: {},
});

const memberBallot = () => ({
  election: {
    id: ID,
    title: '2027 Officer Election',
    election_type: 'general',
    start_date: OPENED,
    end_date: ENDS,
    status: state.status,
    positions: ['Chief'],
    ballot_items: BALLOT_ITEMS,
    allow_write_ins: false,
    voting_method: 'simple_majority',
    max_votes_per_position: 1,
    seats_per_position: 1,
  },
  candidates: CANDIDATES,
  items: [{ ballot_item_id: 'item-chief', eligible: true, reason: null, voted: state.voted }],
  proxy: null,
});

const results = () => {
  const total = state.voters;
  const rows = [
    ['cand-dana', 'Dana Whitaker', 19, true],
    ['cand-chris', 'Chris Okafor', total - 19, false],
  ] as const;
  return {
    election_id: ID,
    election_title: '2027 Officer Election',
    status: state.status,
    total_votes: total,
    total_eligible_voters: ELIGIBLE,
    voter_turnout_percentage: Math.round((total / ELIGIBLE) * 1000) / 10,
    results_by_position: [
      {
        position: 'Chief',
        label: 'Fire Chief',
        ballot_item_id: 'item-chief',
        vote_type: 'candidate_selection',
        total_votes: total,
        candidates: rows.map(([candidate_id, candidate_name, vote_count, is_winner]) => ({
          candidate_id,
          candidate_name,
          vote_count,
          percentage: Math.round((vote_count / total) * 1000) / 10,
          is_winner,
        })),
      },
    ],
    overall_results: [],
    quorum_met: true,
  };
};

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['elections'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings**', (route) => json(route, { meetings: [], total: 0, skip: 0, limit: 100 }));
  await page.route('**/api/v1/prospective-members/election-packages**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/elections'),
    (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace('/api/v1/elections', '');
      const method = req.method();
      const one = `/${ID}`;

      if (path === '/settings' && method === 'GET') {
        return json(route, {
          nominations_enabled: true,
          paper_ballots_enabled: true,
          reminders_enabled: true,
          auto_open_enabled: true,
          paper_ballot_attestations_required: 2,
          proxy_voting_enabled: false,
        });
      }
      if (path === one && method === 'GET') return json(route, election());
      if (path === `${one}/candidates` && method === 'GET') return json(route, CANDIDATES);
      if (path === `${one}/stats`) return json(route, stats());
      if (path === `${one}/ballot/proxies`) return json(route, { proxies: [], unavailable_reason: null });
      if (path === `${one}/ballot` && method === 'GET') return json(route, memberBallot());
      if (path === `${one}/ballot` && method === 'POST') {
        state.casts.push(req.postDataJSON());
        state.voted = true;
        state.voters += 1;
        return json(
          route,
          {
            success: true,
            votes_cast: 1,
            abstentions: 0,
            message: 'Ballot recorded. 1 vote(s) cast, 0 item(s) left open.',
            receipt_hashes: [RECEIPT],
          },
          201
        );
      }
      if (path === `${one}/close` && method === 'POST') {
        state.closes.push(req.postData());
        state.status = 'closed';
        return json(route, election());
      }
      if (path === `${one}/results`) return json(route, results());
      if (path === `${one}/manual-ballots`) return json(route, { batches: [] });
      if (path === `${one}/integrity`) {
        return json(route, {
          election_id: ID,
          total_votes: state.voters,
          counted_votes: state.voters,
          pending_paper_votes: 0,
          test_votes: 0,
          valid_signatures: state.voters,
          unsigned_votes: 0,
          tampered_votes: 0,
          tampered_vote_ids: [],
          chain_verified: true,
          chain_break_at: null,
          integrity_status: 'PASS',
        });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE, hasTouch: true });

test('capture 8dj-voting-on-a-phone', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'elections.view', 'elections.manage'] });
  await mock(page);
  await page.goto(`/elections/${ID}`);

  const main = page.getByRole('main');
  const voted = main.getByTestId('dashboard-voted');
  const tonight = main.getByRole('list', { name: 'Tonight' });
  const dialog = page.getByRole('dialog');
  await voted.waitFor();
  await settle(page);

  await recordShots(page, '8dj-voting-on-a-phone', async (shot) => {
    await shot('hook', async () => {
      await expect(voted).toHaveText('31 / 48');
      await expect(main.getByText('members have voted', { exact: true })).toBeVisible();
      await expect(main.getByText('1h 20m remaining')).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('live', async () => {
      await expect(tonight.getByRole('button')).toHaveText([
        'Resend ballot emails',
        'Remind non-voters',
        'Record paper ballots',
        'Extend voting',
      ]);
      await expect(tonight.getByRole('link', { name: 'Check members in' })).toBeVisible();
      await centre(page, tonight);
      await page.waitForTimeout(1500);
    });

    await shot('more', async () => {
      const more = main.getByRole('button', { name: 'More', exact: true });
      await centre(page, more);
      await tap(page, more);
      const all = main.getByRole('navigation', { name: 'All of this election' });
      await all.waitFor();
      await centre(page, all);
      await page.waitForTimeout(500);
      await tap(page, all.getByRole('link', { name: 'Cast Vote' }));
      await main.getByRole('heading', { name: 'Cast Your Vote' }).waitFor();
      await settle(page);
    });

    await shot('ballot', async () => {
      const dana = main.getByText('Dana Whitaker', { exact: true });
      await centre(page, dana);
      await tap(page, dana);
      await page.waitForTimeout(500);
      const cast = main.getByRole('button', { name: 'Cast Ballot', exact: true });
      await centre(page, cast);
      await tap(page, cast);
      await dialog.waitFor();
      await expect(dialog).toContainText('Fire Chief: Dana Whitaker');
      await page.waitForTimeout(1000);
      await tap(page, dialog.getByRole('button', { name: 'Cast ballot' }));
      await main.getByText('You have already voted in this election.').waitFor();
      expect(state.casts).toEqual([{ votes: [{ ballot_item_id: 'item-chief', choice: 'cand-dana' }] }]);
    });

    await shot('cast', async () => {
      const receipt = main.getByTestId('ballot-receipts');
      await expect(receipt).toContainText(RECEIPT);
      await centre(page, receipt);
      await page.waitForTimeout(1500);
    });

    await shot('tally', async () => {
      await page.goBack();
      await voted.waitFor();
      await expect(voted).toHaveText('32 / 48');
      await centre(page, voted);
      await page.waitForTimeout(1200);
    });

    await shot('close', async () => {
      const close = main.getByRole('button', { name: 'Close Election', exact: true });
      await centre(page, close);
      await tap(page, close);
      await dialog.waitFor();
      await page.waitForTimeout(1500);
      await tap(page, dialog.getByRole('button', { name: 'Close election' }));
      await page.waitForURL(`**/elections/${ID}/results`);
      expect(state.closes).toEqual([null]);
      await settle(page);
    });

    await shot('results', async () => {
      const winner = main.getByText('Dana Whitaker', { exact: true }).first();
      await winner.waitFor();
      await centre(page, winner);
      await page.waitForTimeout(1800);
    });
  });

  expect([...state.unmocked]).toEqual([]);
});
