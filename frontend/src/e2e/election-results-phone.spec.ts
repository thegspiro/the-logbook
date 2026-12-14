import { expect, test } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';

/**
 * On a phone, a result card's winner mark, vote count and percentage used to
 * hold their width beside the candidate's name, so even "Priya Natarajan"
 * broke onto two lines. The numbers now drop under the name when the card
 * cannot hold both.
 */

const election = {
  id: 'election-1',
  organization_id: 'org-1',
  title: 'Treasurer Election',
  election_type: 'officer',
  positions: ['Treasurer'],
  ballot_items: [],
  start_date: '2026-12-10T01:00:00Z',
  end_date: '2026-12-10T03:00:00Z',
  status: 'closed',
  closed_at: '2026-12-10T02:00:00Z',
  total_votes: 38,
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
};

const row = (id: string, name: string, votes: number, winner: boolean) => ({
  candidate_id: id,
  candidate_name: name,
  position: 'Treasurer',
  vote_count: votes,
  percentage: Math.round((votes / 38) * 1000) / 10,
  is_winner: winner,
});

const results = {
  election_id: 'election-1',
  election_title: 'Treasurer Election',
  status: 'closed',
  total_votes: 38,
  total_eligible_voters: 46,
  voter_turnout_percentage: 82.6,
  results_by_position: [
    {
      position: 'Treasurer',
      total_votes: 38,
      candidates: [row('c-priya', 'Priya Natarajan', 24, true), row('c-jordan', 'Jordan Lee', 14, false)],
      is_tie: false,
    },
  ],
  overall_results: [],
  quorum_met: null,
  quorum_detail: null,
  tie_policy: 'co_winners',
  voter_rule_exceptions: [],
};

test("a result card keeps the winner's name on one line on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, { permissions: [...TEST_USER.permissions, 'elections.view', 'elections.manage'] });
  await page.route('**/api/v1/elections/election-1/**', (route) => {
    const url = route.request().url();
    if (url.endsWith('/results')) return route.fulfill(json(results));
    if (url.endsWith('/manual-ballots')) return route.fulfill(json({ batches: [] }));
    return route.fulfill(json([]));
  });
  await page.route(
    (url) => url.pathname === '/api/v1/elections/election-1',
    (route) => route.fulfill(json(election))
  );
  await page.goto('/elections/election-1/results');

  const card = page.getByLabel(/^Priya Natarajan: 24 votes/);
  await expect(card).toBeVisible();
  const name = card.getByText('Priya Natarajan', { exact: true });
  const lines = await name.evaluate((el) => {
    const height = el.getBoundingClientRect().height;
    return Math.round(height / parseFloat(getComputedStyle(el).lineHeight));
  });
  expect(lines).toBe(1);
});
