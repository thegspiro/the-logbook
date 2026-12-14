import { expect, test } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';

/**
 * On a phone, a nomination row's badge and its Accept / Decline buttons used
 * to hold their width beside the nominee's name, which left the name, the
 * position and the statement a column a few words wide. The actions now wrap
 * under the text when the row cannot hold both.
 */

const ME = TEST_USER.id;
const NAME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;

const election = {
  id: 'election-1',
  organization_id: 'org-1',
  title: '2027 Line Officer Election',
  election_type: 'officer',
  positions: ['Captain', 'Lieutenant'],
  ballot_items: [],
  start_date: '2027-01-01T01:00:00Z',
  end_date: '2027-01-01T03:00:00Z',
  status: 'nominations',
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
  nomination_deadline: '2026-12-31T03:00:00Z',
};

const candidates = [
  {
    id: 'c-me',
    election_id: 'election-1',
    user_id: ME,
    name: NAME,
    position: 'Lieutenant',
    statement: 'Ran the ladder drills all year.',
    nomination_date: '2026-12-01T12:00:00Z',
    nominated_by: 'u-avery',
    accepted: false,
    is_write_in: false,
    display_order: 1,
    created_at: '2026-12-01T12:00:00Z',
    updated_at: '2026-12-01T12:00:00Z',
  },
];

test('a pending nomination keeps its name on one line on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, { permissions: TEST_USER.permissions.filter((p) => !p.startsWith('elections')) });
  await page.route('**/api/v1/elections/election-1/**', (route) =>
    route.request().url().endsWith('/candidates') ? route.fulfill(json(candidates)) : route.fulfill(json([]))
  );
  await page.route(
    (url) => url.pathname === '/api/v1/elections/election-1',
    (route) => route.fulfill(json(election))
  );
  await page.goto('/elections/election-1/nominations');

  const row = page.getByRole('listitem').filter({ hasText: NAME });
  await expect(row.getByRole('button', { name: 'Accept' })).toBeVisible();
  const name = row.getByText(`${NAME} — Lieutenant`);
  const lines = await name.evaluate((el) => {
    const height = el.getBoundingClientRect().height;
    return Math.round(height / parseFloat(getComputedStyle(el).lineHeight));
  });
  expect(lines).toBe(1);
});
