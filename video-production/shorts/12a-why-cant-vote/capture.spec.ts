import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
} from '../../lib/recorder';

/**
 * Short 12A — "Why Can't This Member Vote?".
 *
 * On a phone, as an election administrator, with voting open at the meeting:
 * the Eligibility roster searched for Jordan Lee, whose row is expanded to
 * the per-item reason the backend gives for a meeting-only item, "Not checked
 * in for meeting". Then Overrides → + Add Override, the member picked by
 * name, a reason typed and Add Override
 * (`POST /elections/{id}/voter-overrides`, asserted to carry both). Back on
 * the roster the row carries the Override badge and two of two items, and
 * the election's Resend Ballot Emails dialog is opened to its warning that
 * every eligible voter gets a new token. Nothing is sent: the app has no
 * per-member resend, so the short says what the real one does.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ELECTION = 'el-officers';
const JORDAN = 'u-jordan';
const REASON = 'Present at the meeting; the door check-in was missed. Confirmed by the chair.';

let override: { user_id: string; reason: string } | null = null;

const election = {
  id: ELECTION,
  organization_id: 'org-1',
  title: '2027 Line Officer Election',
  election_type: 'officer',
  positions: ['Captain', 'Lieutenant'],
  ballot_items: [
    {
      id: 'item-captain',
      type: 'officer_election',
      title: 'Captain',
      position: 'Captain',
      vote_type: 'candidate_selection',
      eligible_voter_types: ['all'],
      require_attendance: true,
    },
    {
      id: 'item-lieutenant',
      type: 'officer_election',
      title: 'Lieutenant',
      position: 'Lieutenant',
      vote_type: 'candidate_selection',
      eligible_voter_types: ['all'],
      require_attendance: true,
    },
  ],
  start_date: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
  end_date: new Date(Date.now() + 90 * 60 * 1000).toISOString(),
  status: 'open',
  closed_at: null,
  total_votes: 31,
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  results_visible_immediately: false,
  email_sent: true,
  email_sent_at: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
  voting_method: 'simple_majority',
  victory_condition: 'most_votes',
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 1,
  is_runoff: false,
  runoff_round: 0,
  created_at: zoneDay(-14).toISOString(),
  updated_at: zoneDay(0).toISOString(),
};

const items = (eligible: boolean) =>
  election.ballot_items.map((i) => ({
    ballot_item_id: i.id,
    ballot_item_title: i.title,
    eligible,
    reason: eligible ? null : 'Not checked in for meeting',
  }));

const member = (id: string, name: string, type: string, extra: object) => ({
  user_id: id,
  full_name: name,
  email: `${id.slice(2)}@example.org`,
  membership_type: type,
  has_override: false,
  has_voted: false,
  is_attending: true,
  will_receive_ballot: true,
  ballot_sent: true,
  eligible_item_count: 2,
  total_item_count: 2,
  item_eligibility: items(true),
  ...extra,
});

const roster = () => {
  const jordan = override
    ? member(JORDAN, 'Jordan Lee', 'regular', { has_override: true, is_attending: false, ballot_sent: false })
    : member(JORDAN, 'Jordan Lee', 'regular', {
        is_attending: false,
        will_receive_ballot: false,
        ballot_sent: false,
        eligible_item_count: 0,
        ineligibility_reason: 'Not checked in for meeting',
        item_eligibility: items(false),
      });
  const rows = [
    member('u-ortiz', 'Sam Ortiz', 'regular', { has_voted: true }),
    jordan,
    member('u-natarajan', 'Priya Natarajan', 'regular', { has_voted: true }),
    member('u-reyes', 'Marco Reyes', 'regular', {}),
  ];
  return {
    election_id: ELECTION,
    election_title: election.title,
    election_status: 'open',
    total_members: 46,
    total_eligible: override ? 39 : 38,
    total_ineligible: override ? 7 : 8,
    total_voted: 31,
    total_overrides: override ? 1 : 0,
    total_ballots_sent: 38,
    email_sent_at: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
    roster: rows,
  };
};

const user = (id: string, first: string, last: string) => ({
  id,
  username: `${first}.${last}`.toLowerCase(),
  email: `${first}.${last}@example.org`.toLowerCase(),
  first_name: first,
  last_name: last,
  full_name: `${first} ${last}`,
  status: 'active',
  organization_id: 'org-1',
});

const USERS = [
  user('u-ortiz', 'Sam', 'Ortiz'),
  user(JORDAN, 'Jordan', 'Lee'),
  user('u-natarajan', 'Priya', 'Natarajan'),
  user('u-reyes', 'Marco', 'Reyes'),
];

async function mockApi(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, USERS)
  );
  await page.route('**/api/v1/elections/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1/elections', '');
    if (path === `/${ELECTION}`) return json(route, election);
    if (path === `/${ELECTION}/eligibility-roster`) return json(route, roster());
    if (path === `/${ELECTION}/voter-overrides` && req.method() === 'POST') {
      override = req.postDataJSON() as typeof override;
      return json(route, {
        user_id: JORDAN,
        member_name: 'Jordan Lee',
        reason: override?.reason ?? '',
        overridden_by: TEST_USER.id,
        overridden_by_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
        overridden_at: new Date().toISOString(),
      });
    }
    if (path === `/${ELECTION}/voter-overrides`) return json(route, { overrides: [] });
    if (path === `/${ELECTION}/manual-ballots`) return json(route, { batches: [] });
    return json(route, []);
  });
}

async function goInApp(page: Page, path: string) {
  // An in-app navigation, as a link would make; page.goto reloads the app
  // and flashes its loading screen.
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12a-why-cant-vote', async ({ page }) => {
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
  await mockApi(page);
  await page.goto(`/elections/${ELECTION}/eligibility`);
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const search = seen(
    page.getByRole('searchbox', { name: 'Search members' }).or(page.getByRole('textbox', { name: 'Search members' }))
  );
  await search.waitFor();
  await centre(page, search);

  await recordShots(page, '12a-why-cant-vote', async (shot) => {
    // Each cut is made off camera at the end of the shot before it, so the
    // frozen frame sits under that shot's narration rather than the next one's.
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await tap(page, search);
      await search.pressSequentially('Jordan', { delay: 70 });
      await seen(page.getByText('Jordan Lee', { exact: true })).waitFor();
      await page.waitForTimeout(1200);
    });
    await shot('why', async () => {
      await tap(page, seen(page.getByText('Jordan Lee', { exact: true })));
      const reason = seen(page.getByText('Per-Item Eligibility'));
      await reason.waitFor();
      await centre(page, reason);
      await page.waitForTimeout(7000);
      await offCamera(async () => {
        await goInApp(page, `/elections/${ELECTION}/overrides`);
        await centre(page, seen(page.getByRole('button', { name: '+ Add Override' })));
      });
    });
    await shot('override', async () => {
      await page.waitForTimeout(500);
      await tap(page, seen(page.getByRole('button', { name: '+ Add Override' })));
      const pick = seen(page.locator('#voter-override-member'));
      await centre(page, pick);
      await choose(page, pick, JORDAN);
      const reason = seen(page.locator('#voter-override-reason'));
      await tap(page, reason);
      await reason.pressSequentially(REASON, { delay: 18 });
      const add = seen(page.getByRole('button', { name: 'Add Override', exact: true }));
      await centre(page, add);
      await tap(page, add);
      await seen(page.getByText('Voter override added')).waitFor();
      if (override?.user_id !== JORDAN || override.reason !== REASON)
        throw new Error(`the override was not sent: ${JSON.stringify(override)}`);
      await offCamera(async () => {
        await goInApp(page, `/elections/${ELECTION}/eligibility`);
        await tap(page, search);
        await search.fill('Jordan');
        await centre(page, seen(page.getByText('Jordan Lee', { exact: true })));
      });
    });
    await shot('resend', async () => {
      await seen(page.getByText('Override', { exact: true })).waitFor();
      await page.waitForTimeout(1000);
      await offCamera(async () => {
        await goInApp(page, `/elections/${ELECTION}`);
        await tap(page, seen(page.getByRole('button', { name: 'More' })));
        await tap(page, seen(page.getByRole('button', { name: 'Details and all controls' })));
        await centre(page, seen(page.getByRole('button', { name: 'Resend Ballot Emails' })));
      });
      await page.waitForTimeout(300);
      await tap(page, seen(page.getByRole('button', { name: 'Resend Ballot Emails' })));
      const warning = seen(page.getByText(/Sending again will generate new voting tokens/));
      await warning.waitFor();
      await page.waitForTimeout(3500);
    });
  });
});
