/**
 * Ballot-item and per-item eligibility titles stay readable in a narrow card.
 *
 * Three rows shared one line between a `truncate` title and fixed-width
 * neighbours, and lost the title entirely when the card was narrow:
 *
 * - the ballot builder's item header (badges + title + action buttons) left
 *   the title zero pixels wide on a 390px phone and on a tablet with the side
 *   navigation open;
 * - the roster's per-item eligibility row let a long red reason squeeze the
 *   item title to nothing on a phone and to "Bylaw A…" on a tablet with the
 *   side navigation open;
 * - the roster's search bar went to a row at the `sm` viewport breakpoint, so
 *   beside the side navigation the search box shrank to a sliver.
 */
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';

const LONG_ITEM_TITLE = 'Bylaw Amendment: Probationary Membership Period';
const LONG_REASON = "Membership type 'administrative' not in required: regular";

const VIEWPORTS = [
  { name: 'iPhone 390x844', width: 390, height: 844 },
  { name: 'iPad portrait 820x1180', width: 820, height: 1180 },
];

const baseElection = {
  id: 'election-1',
  organization_id: 'org-1',
  title: 'Annual Election of Line and Administrative Officers 2026',
  election_type: 'general',
  start_date: '2026-12-01T14:00:00Z',
  end_date: '2026-12-08T23:00:00Z',
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  results_visible_immediately: false,
  voting_method: 'simple_majority',
  victory_condition: 'most_votes',
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 1,
  is_runoff: false,
  runoff_round: 0,
  positions: [],
};

const draftElection = {
  ...baseElection,
  status: 'draft',
  email_sent: false,
  ballot_items: [
    {
      id: 'item-1',
      type: 'membership_approval',
      title: 'Approve Jonathan Okonkwo-Richardson for Probationary Membership',
      eligible_voter_types: ['regular'],
      vote_type: 'approval',
      prospect_package_id: 'package-1',
    },
    {
      id: 'item-2',
      type: 'general_vote',
      title: LONG_ITEM_TITLE,
      eligible_voter_types: ['all'],
      vote_type: 'approval',
    },
  ],
};

const openElection = { ...baseElection, status: 'open', email_sent: true, ballot_items: [] };

const roster = {
  election_id: 'election-1',
  election_title: baseElection.title,
  election_status: 'open',
  total_members: 1,
  total_eligible: 1,
  total_ineligible: 0,
  total_voted: 0,
  total_overrides: 0,
  total_ballots_sent: 1,
  email_sent_at: '2026-11-02T15:00:00Z',
  roster: [
    {
      user_id: 'user-0',
      full_name: 'Alexandra Ayala-Montgomery',
      email: 'member0@oakville-volunteer-fire.org',
      membership_type: 'administrative',
      has_override: false,
      has_voted: false,
      is_attending: true,
      will_receive_ballot: true,
      ballot_sent: true,
      eligible_item_count: 1,
      total_item_count: 2,
      item_eligibility: [
        { ballot_item_id: 'item-1', ballot_item_title: 'Election of Fire Chief', eligible: true },
        { ballot_item_id: 'item-2', ballot_item_title: LONG_ITEM_TITLE, eligible: false, reason: LONG_REASON },
      ],
    },
  ],
};

async function openElectionSection(page: Page, election: object, section: string) {
  await signIn(page, { permissions: [...TEST_USER.permissions, 'elections.view', 'elections.manage'] });
  await page.route('**/api/v1/meetings**', (route) =>
    route.fulfill(json({ meetings: [], total: 0, skip: 0, limit: 100 }))
  );
  await page.route('**/api/v1/elections/election-1/manual-ballots**', (route) => route.fulfill(json({ batches: [] })));
  await page.route('**/api/v1/elections/templates/ballot-items**', (route) => route.fulfill(json({ templates: [] })));
  await page.route('**/api/v1/elections/templates/saved-ballots**', (route) => route.fulfill(json([])));
  await page.route('**/api/v1/elections/election-1', (route) => route.fulfill(json(election)));
  await page.route('**/api/v1/elections/election-1/eligibility-roster**', (route) => route.fulfill(json(roster)));
  await page.goto(`/elections/election-1/${section}`);
}

// Soft, so one run reports every squeezed element rather than the first.
async function expectReadable(el: Locator, label: string, minWidth = 80) {
  await expect.soft(el, `${label} is not visible`).toBeVisible();
  const width = await el.evaluate((node) => node.getBoundingClientRect().width);
  expect.soft(width, `${label} is only ${Math.round(width)}px wide`).toBeGreaterThan(minWidth);
}

test.describe('Election titles stay readable in a narrow card', () => {
  for (const viewport of VIEWPORTS) {
    test(`ballot builder item titles — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openElectionSection(page, draftElection, 'ballot');
      for (const item of draftElection.ballot_items) {
        await expectReadable(page.getByText(item.title, { exact: true }), `"${item.title}"`);
      }
    });

    test(`eligibility per-item title and reason, search box — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openElectionSection(page, openElection, 'eligibility');
      const table = page.getByRole('table', { name: 'Voter eligibility roster' });
      await table.getByText('Alexandra Ayala-Montgomery').click();
      await table.getByText('Per-Item Eligibility').waitFor();

      await expectReadable(table.getByText(LONG_ITEM_TITLE, { exact: true }), 'per-item title');
      await expectReadable(table.getByText(LONG_REASON, { exact: true }), 'per-item reason');
      await expectReadable(page.getByRole('textbox', { name: 'Search members' }), 'search box', 160);
    });
  }
});
