import { expect, test } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';

/**
 * On a phone, a candidate row's Accepted / Edit / Remove buttons used to hold
 * their width beside the candidate's name, which left the name a column a
 * word or two wide: even "Marco Reyes" broke onto two lines. The actions now
 * wrap under the name when the row cannot hold both.
 */

const election = {
  id: 'election-1',
  organization_id: 'org-1',
  title: 'Fire Chief Election',
  election_type: 'officer',
  positions: ['Fire Chief'],
  ballot_items: [],
  start_date: '2027-01-01T01:00:00Z',
  end_date: '2027-01-01T03:00:00Z',
  status: 'draft',
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  results_visible_immediately: false,
  email_sent: false,
  voting_method: 'simple_majority',
  victory_condition: 'majority',
  enable_runoffs: true,
  runoff_type: 'top_two',
  max_runoff_rounds: 2,
  is_runoff: false,
  runoff_round: 0,
};

const candidate = (id: string, name: string, order: number) => ({
  id,
  election_id: 'election-1',
  name,
  position: 'Fire Chief',
  nomination_date: '2026-12-01T12:00:00Z',
  accepted: true,
  is_write_in: false,
  display_order: order,
  created_at: '2026-12-01T12:00:00Z',
  updated_at: '2026-12-01T12:00:00Z',
});

const candidates = [candidate('c-reyes', 'Marco Reyes', 0), candidate('c-ortiz', 'Sam Ortiz', 1)];

test("a candidate's name stays on one line on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, { permissions: [...TEST_USER.permissions, 'elections.view', 'elections.manage'] });
  await page.route('**/api/v1/elections/election-1/**', (route) => {
    const url = route.request().url();
    if (url.endsWith('/candidates')) return route.fulfill(json(candidates));
    if (url.endsWith('/manual-ballots')) return route.fulfill(json({ batches: [] }));
    return route.fulfill(json([]));
  });
  await page.route(
    (url) => url.pathname === '/api/v1/elections/election-1',
    (route) => route.fulfill(json(election))
  );
  await page.goto('/elections/election-1/candidates');

  await expect(page.getByRole('button', { name: 'Remove Marco Reyes' })).toBeVisible();
  const name = page.getByText('Marco Reyes', { exact: true });
  const lines = await name.evaluate((el) => {
    const height = el.getBoundingClientRect().height;
    return Math.round(height / parseFloat(getComputedStyle(el).lineHeight));
  });
  expect(lines).toBe(1);
});
