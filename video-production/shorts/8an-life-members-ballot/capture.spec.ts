import { expect, test, type Locator, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8AN — "The Ballot That Skipped the Life Members".
 *
 * On a portrait tablet, as an election administrator, on a draft election for the
 * annual meeting. The Ballot section shows the bylaw amendment's voter-type
 * pill, "Regular Members (status)" (`VOTER_TYPE_OPTIONS`). The Eligibility
 * roster, searched for "life" (its search matches the membership type), has
 * Harold Lindgren's row expanded: Eligible on both items. Searched for
 * "administrative", Riley Grant's row reads 1/2, and the amendment carries the
 * reason the roster writes, "Membership type 'administrative' not in
 * required: regular". Nothing is written.
 *
 * Followed as the app runs it, not as the script wrote it:
 * - There is no screen showing the old single field next to the new pair, and
 *   the roster's chip still prints the legacy membership_type ("Life"), so
 *   the short shows the effect, on the roster, rather than the fields.
 * - The rule is ElectionService._user_has_role_type: "regular" admits the
 *   operational class at regular or life status. Administrative members fail
 *   it whatever their status; "operational" still needs regular status, so a
 *   life member is still outside an operational-only item.
 * - The roster does say why a member misses an item, so the script's "nothing
 *   said so" is not narrated.
 *
 * Every write is refused and fails the run, as does any election or user read
 * this capture's routes do not answer. Names are invented; emails are at
 * example.com.
 */

/**
 * A portrait tablet, with the side navigation folded. On a 390px phone the
 * ballot card's title and the roster's per-item title both shrink to nothing
 * beside their badges and reasons, so the item the short is about would never
 * be named on screen.
 */
const SCREEN = { width: 820, height: 1180 };

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG_ID = 'org-1';
const ELECTION_ID = 'el-annual-ballot';
const MEETING_DAY = zoneDay(9);
const STAMP = zoned(zoneDay(-12), 10, 0).toISOString();
const TITLE = `${MEETING_DAY.getUTCFullYear()} Annual Meeting Ballot`;
const BYLAW_TITLE = 'Bylaw Amendment: Station 2 Response Area';

interface Member {
  id: string;
  first: string;
  last: string;
  /** membership_type, as the roster prints it. */
  type: 'active' | 'life' | 'administrative' | 'probationary';
}

/** Every active member, ordered as the roster orders them: by last name. */
const MEMBERS: Member[] = [
  { id: 'u-abernathy', first: 'Ruth', last: 'Abernathy', type: 'life' },
  { id: 'u-grant', first: 'Riley', last: 'Grant', type: 'administrative' },
  { id: 'u-lindgren', first: 'Harold', last: 'Lindgren', type: 'life' },
  { id: 'u-lindqvist', first: 'Casey', last: 'Lindqvist', type: 'probationary' },
  { id: 'u-morales', first: 'Dana', last: 'Morales', type: 'active' },
  { id: 'u-ortega', first: 'Luis', last: 'Ortega', type: 'active' },
];

const nameOf = (m: Member) => `${m.first} ${m.last}`;
const emailOf = (m: Member) => `${m.first}.${m.last}@example.com`.toLowerCase();

interface BallotItem {
  id: string;
  type: string;
  title: string;
  description: string;
  position?: string;
  eligible_voter_types: string[];
  vote_type: string;
  require_attendance: boolean;
}

const ITEMS: BallotItem[] = [
  {
    id: 'item_1_president',
    type: 'officer_election',
    title: 'Election for President',
    description: 'Vote for the President position.',
    position: 'President',
    eligible_voter_types: ['all'],
    vote_type: 'candidate_selection',
    require_attendance: false,
  },
  {
    id: 'item_2_bylaw',
    type: 'general_vote',
    title: BYLAW_TITLE,
    description: 'Move the boundary on Ridge Road to the county line, as the response committee recommends.',
    eligible_voter_types: ['regular'],
    vote_type: 'approval',
    require_attendance: false,
  },
];

const ELECTION = {
  id: ELECTION_ID,
  organization_id: ORG_ID,
  title: TITLE,
  description: 'President, and the Station 2 response area amendment.',
  election_type: 'general',
  positions: ['President'],
  ballot_items: ITEMS,
  position_eligibility: null,
  eligibility_rules: null,
  eligibility_override_reason: null,
  meeting_kind: 'annual',
  meeting_date: MEETING_DAY.toISOString().slice(0, 10),
  meeting_id: null,
  meeting_title: null,
  meeting_type: null,
  event_id: null,
  attendees: [],
  start_date: zoned(MEETING_DAY, 19, 0).toISOString(),
  end_date: zoned(MEETING_DAY, 21, 0).toISOString(),
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  seats_per_position: 1,
  results_visible_immediately: false,
  eligible_voters: null,
  voting_method: 'simple_majority',
  victory_condition: 'majority',
  victory_threshold: null,
  victory_percentage: null,
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 1,
  quorum_type: 'none',
  quorum_value: null,
  auto_open: false,
  reminder_hours_before_close: null,
  reminder_sent_at: null,
  nomination_deadline: null,
  nominations_closed_at: null,
  ballots_must_be_resent: false,
  ballots_resend_reason: null,
  nominations_announcement: null,
  tie_policy: 'co_winners',
  status: 'draft',
  created_by: TEST_USER.id,
  closed_at: null,
  closed_by: null,
  closed_by_name: null,
  results_revisions: null,
  created_at: STAMP,
  updated_at: STAMP,
  email_sent: false,
  email_sent_at: null,
  email_recipients: null,
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
  total_votes: 0,
  total_voters: 0,
  voter_turnout_percentage: null,
};

const CANDIDATES = [
  ['u-morales', 'Dana Morales'],
  ['u-ortega', 'Luis Ortega'],
].map(([userId = '', name = ''], n) => ({
  id: `cand-${n + 1}`,
  election_id: ELECTION_ID,
  user_id: userId,
  name,
  position: 'President',
  statement: null,
  photo_url: null,
  nomination_date: STAMP,
  nominated_by: TEST_USER.id,
  accepted: true,
  accepted_on_behalf_by: null,
  accepted_on_behalf_at: null,
  is_write_in: false,
  display_order: n,
  created_at: STAMP,
  updated_at: STAMP,
}));

/** Election Settings with no voter rules, so only each item's voter types decide. */
const SETTINGS = (() => {
  const eligibility = {
    rules: null,
    default_require_attendance: false,
    default_voter_types: ['all'],
    position_voter_types: {},
  };
  return {
    default_voting_method: 'simple_majority',
    default_victory_condition: 'majority',
    default_victory_percentage: null,
    default_anonymous_voting: true,
    default_allow_write_ins: false,
    default_quorum_type: 'none',
    default_quorum_value: null,
    proxy_voting_enabled: false,
    max_proxies_per_person: 1,
    nominations_enabled: false,
    paper_ballots_enabled: false,
    reminders_enabled: false,
    auto_open_enabled: false,
    paper_ballot_attestations_required: 2,
    eligibility,
    annual_eligibility: null,
    bylaws_eligibility: null,
    special_eligibility: null,
    voter_rows: [],
    tier_voting_rules: [],
    security: { vote_signing_key_configured: true, anonymity_salt_auto_destroy: true, vote_chain_hashing: true },
  };
})();

/**
 * ElectionService._user_has_role_type for the voter types these items use:
 * "regular" is the operational class at regular or life status. The legacy
 * "active" and "life" split to exactly those; "administrative" is the
 * administrative class and "probationary" the probationary status, so both
 * fail it.
 */
const typeAllows = (m: Member, types: string[]) =>
  types.includes('all') || (types.includes('regular') && (m.type === 'active' || m.type === 'life'));

/** One roster row, as get_eligibility_roster builds it with no voter rules or overrides. */
function rosterRow(m: Member) {
  const items = ITEMS.map((item) => {
    const eligible = typeAllows(m, item.eligible_voter_types);
    return {
      ballot_item_id: item.id,
      ballot_item_title: item.title,
      eligible,
      reason: eligible ? null : `Membership type '${m.type}' not in required: ${item.eligible_voter_types.join(', ')}`,
    };
  });
  const count = items.filter((i) => i.eligible).length;
  return {
    user_id: m.id,
    full_name: nameOf(m),
    email: emailOf(m),
    membership_type: m.type,
    has_override: false,
    has_voted: false,
    is_attending: false,
    will_receive_ballot: count > 0,
    ballot_sent: false,
    eligible_item_count: count,
    total_item_count: ITEMS.length,
    ineligibility_reason: null,
    item_eligibility: items,
  };
}

function roster() {
  const rows = MEMBERS.map(rosterRow);
  const eligible = rows.filter((r) => r.will_receive_ballot).length;
  return {
    election_id: ELECTION_ID,
    election_title: TITLE,
    election_status: 'draft',
    total_members: rows.length,
    total_eligible: eligible,
    total_ineligible: rows.length - eligible,
    total_voted: 0,
    total_overrides: 0,
    total_ballots_sent: 0,
    email_sent_at: null,
    roster: rows,
  };
}

const USERS = MEMBERS.map((m) => ({
  id: m.id,
  organization_id: ORG_ID,
  username: `${m.first[0] ?? ''}${m.last}`.toLowerCase(),
  email: emailOf(m),
  first_name: m.first,
  last_name: m.last,
  full_name: nameOf(m),
  status: 'active',
  membership_type: m.type,
  rank: 'firefighter',
}));

const state = {
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this short' }, 404);
};

function electionsRoute(route: Route, request: Request) {
  const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/elections\/?/, '');
  const method = request.method();
  if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
  if (path === '') {
    return json(route, [
      {
        id: ELECTION_ID,
        title: TITLE,
        election_type: 'general',
        start_date: ELECTION.start_date,
        end_date: ELECTION.end_date,
        closed_at: null,
        status: 'draft',
        positions: ELECTION.positions,
        total_votes: 0,
        meeting_id: null,
        meeting_title: null,
        meeting_date: ELECTION.meeting_date,
        is_runoff: false,
        parent_election_id: null,
        runoff_round: 0,
        enable_runoffs: false,
      },
    ]);
  }
  if (path === 'settings') return json(route, SETTINGS);
  if (path === ELECTION_ID) return json(route, ELECTION);
  if (path === `${ELECTION_ID}/candidates`) return json(route, CANDIDATES);
  if (path === `${ELECTION_ID}/eligibility-roster`) return json(route, roster());
  if (path === `${ELECTION_ID}/manual-ballots`) return json(route, { batches: [] });
  if (path === 'templates/ballot-items') return json(route, { templates: [] });
  if (path === 'templates/saved-ballots') return json(route, []);
  state.unmocked.add(`GET /elections/${path}`);
  return json(route, { detail: 'Not in this short' }, 404);
}

async function mockElections(page: Page) {
  // Any other write is not part of this short; reads fall through to the E2E fixtures.
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
    if (request.method() !== 'GET') return refuse(route, request, path);
    return route.fallback();
  });
  // Registered later, so these win where they overlap.
  await page.route(
    (url) => url.pathname === '/api/v1/elections' || url.pathname.startsWith('/api/v1/elections/'),
    (route) => electionsRoute(route, route.request())
  );
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => {
      if (route.request().method() !== 'GET') return refuse(route, route.request(), '/users');
      return json(route, USERS);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE, hasTouch: true });

test('capture 8an-life-members-ballot', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\/v1/, ''));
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
  const devOrigin = new URL(page.url()).origin;
  await page.goto(`/elections/${ELECTION_ID}/ballot`);
  await settle(page);
  // Off camera: fold the side navigation away. Beside it the page column is
  // about 550px, which truncates the amendment's title again and squeezes the
  // roster's search box to an icon.
  await page.getByRole('button', { name: 'Collapse navigation' }).click();
  await settle(page);

  const main = page.getByRole('main');
  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const bylawCard = main.locator('div.card-secondary').filter({ hasText: BYLAW_TITLE });
  const table = main.getByRole('table', { name: 'Voter eligibility roster' });
  const rowOf = (name: string) => table.getByRole('row').filter({ hasText: name }).first();
  const search = main.getByRole('textbox', { name: 'Search members' });
  const detail = main.getByText('Per-Item Eligibility');

  await bylawCard.waitFor();
  await expect(bylawCard).toContainText('Regular Members (status)');
  await expect(bylawCard).toContainText('Approve/Deny Vote');

  await recordShots(page, '8an-life-members-ballot', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
      await centre(page, bylawCard);
      await page.waitForTimeout(1500);
    });

    await shot('life', async () => {
      const sections = main.getByRole('navigation', { name: 'Election sections' });
      const eligibility = sections.getByRole('link', { name: /^Eligibility/ });
      await centre(page, sections);
      await tap(page, eligibility);
      await page.waitForURL(`**/elections/${ELECTION_ID}/eligibility`);
      await settle(page);
      await centre(page, search);
      await tap(page, search);
      await search.pressSequentially('life', { delay: 90 });
      await expect(table.getByRole('row').filter({ hasText: 'Dana Morales' })).toHaveCount(0);
      const harold = rowOf('Harold Lindgren');
      // The chip is lowercase in the DOM; CSS capitalizes it on screen.
      await expect(harold).toContainText('life');
      await expect(harold).toContainText('2/2');
      await tap(page, seen(harold.getByText('Harold Lindgren', { exact: true })));
      await expect(harold).toHaveAttribute('aria-expanded', 'true');
      await detail.first().waitFor();
      await centre(page, harold);
      await page.waitForTimeout(600);
    });

    await shot('administrative', async () => {
      await centre(page, search);
      await tap(page, search);
      await search.fill('');
      await search.pressSequentially('administrative', { delay: 55 });
      const riley = rowOf('Riley Grant');
      await expect(table.getByRole('row').filter({ hasText: 'Harold Lindgren' })).toHaveCount(0);
      await expect(riley).toContainText('administrative');
      await expect(riley).toContainText('1/2');
      await tap(page, seen(riley.getByText('Riley Grant', { exact: true })));
      await expect(riley).toHaveAttribute('aria-expanded', 'true');
      const reason = seen(main.getByText("Membership type 'administrative' not in required: regular"));
      await reason.waitFor();
      await centre(page, reason);
      await page.waitForTimeout(800);
    });

    await shot('check', async () => {
      const header = main.getByRole('button', { name: /^Voter Eligibility Roster/ });
      await centre(page, search);
      await tap(page, search);
      await search.fill('');
      await search.blur();
      await expect(table.getByRole('row').filter({ hasText: 'Dana Morales' })).toHaveCount(1);
      await expect(header).toContainText('6 eligible / 6 total');
      await page.waitForTimeout(600);
      // The whole roster under its header: every member's Items count at once.
      await header.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      await page.waitForTimeout(1600);
    });
  });

  await expect(page.locator('body')).not.toContainText(devOrigin);
  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
