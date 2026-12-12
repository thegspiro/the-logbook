import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 12F — "Nobody Won: Automatic Runoffs".
 *
 * On a phone, as an election administrator: the Fire Chief election is open
 * with three candidates and a majority rule. Close Election
 * (`POST /elections/{id}/close`, asserted); the results show nobody over fifty
 * percent, and the Multi-Stage Election Chain already holds Runoff 1 as a
 * draft, built the way the backend builds one (top two, write-ins off, titled
 * "- Runoff Round 1"). Tap it, Edit Dates to a thirty-minute floor vote
 * (`PATCH /elections/{id}`, asserted), Open Election (`POST .../open`,
 * asserted), and the chain reads Original closed, Runoff 1 open.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORIGINAL = 'el-chief';
const RUNOFF = 'el-chief-r1';
const TONIGHT = zoneDay(0);

const state = {
  closed: false,
  dated: null as { start_date: string; end_date: string } | null,
  opened: false,
};

const base = {
  organization_id: 'org-1',
  election_type: 'officer',
  positions: ['Fire Chief'],
  ballot_items: [],
  anonymous_voting: true,
  max_votes_per_position: 1,
  results_visible_immediately: false,
  email_sent: true,
  voting_method: 'simple_majority',
  victory_condition: 'majority',
  enable_runoffs: true,
  runoff_type: 'top_two',
  max_runoff_rounds: 2,
  tie_policy: 'runoff',
  created_at: zoneDay(-21).toISOString(),
};

const original = () => ({
  ...base,
  id: ORIGINAL,
  title: 'Fire Chief Election',
  description: 'Election of the Fire Chief for 2027.',
  start_date: zoned(TONIGHT, 19, 0).toISOString(),
  end_date: zoned(TONIGHT, 22, 0).toISOString(),
  status: state.closed ? 'closed' : 'open',
  closed_at: state.closed ? new Date().toISOString() : null,
  total_votes: 64,
  allow_write_ins: true,
  is_runoff: false,
  runoff_round: 0,
  parent_election_id: null,
  updated_at: new Date().toISOString(),
});

const runoff = () => {
  // The backend drafts a runoff an hour out with a one-day window.
  const start = new Date(Date.now() + 60 * 60 * 1000);
  return {
    ...base,
    id: RUNOFF,
    title: 'Fire Chief Election - Runoff Round 1',
    description:
      'Runoff election for Fire Chief Election. No candidate received the required votes in the previous round.',
    start_date: state.dated?.start_date ?? start.toISOString(),
    end_date: state.dated?.end_date ?? new Date(start.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    status: state.opened ? 'open' : 'draft',
    closed_at: null,
    total_votes: 0,
    email_sent: false,
    allow_write_ins: false,
    is_runoff: true,
    runoff_round: 1,
    parent_election_id: ORIGINAL,
    updated_at: new Date().toISOString(),
  };
};

const candidate = (id: string, election: string, name: string, order: number) => ({
  id,
  election_id: election,
  name,
  position: 'Fire Chief',
  nomination_date: zoneDay(-14).toISOString(),
  accepted: true,
  is_write_in: false,
  display_order: order,
  created_at: zoneDay(-14).toISOString(),
  updated_at: zoneDay(-14).toISOString(),
});

const CANDIDATES: Record<string, unknown[]> = {
  [ORIGINAL]: [
    candidate('c-reyes', ORIGINAL, 'Marco Reyes', 0),
    candidate('c-ortiz', ORIGINAL, 'Sam Ortiz', 1),
    candidate('c-lee', ORIGINAL, 'Jordan Lee', 2),
  ],
  [RUNOFF]: [candidate('r-reyes', RUNOFF, 'Marco Reyes', 0), candidate('r-ortiz', RUNOFF, 'Sam Ortiz', 1)],
};

const row = (id: string, name: string, votes: number) => ({
  candidate_id: id,
  candidate_name: name,
  position: 'Fire Chief',
  vote_count: votes,
  percentage: Math.round((votes / 64) * 1000) / 10,
  is_winner: false,
});

const results = () => ({
  election_id: ORIGINAL,
  election_title: 'Fire Chief Election',
  status: 'closed',
  total_votes: 64,
  total_eligible_voters: 72,
  voter_turnout_percentage: 88.9,
  results_by_position: [
    {
      position: 'Fire Chief',
      total_votes: 64,
      candidates: [row('c-reyes', 'Marco Reyes', 28), row('c-ortiz', 'Sam Ortiz', 22), row('c-lee', 'Jordan Lee', 14)],
      is_tie: false,
    },
  ],
  // Only candidates outside every contest are listed here.
  overall_results: [],
  quorum_met: null,
  quorum_detail: null,
  tie_policy: 'runoff',
  voter_rule_exceptions: [],
});

const stats = (id: string, votes: number) => ({
  election_id: id,
  total_candidates: CANDIDATES[id]?.length ?? 0,
  total_votes_cast: votes,
  total_eligible_voters: 72,
  total_voters: votes,
  voter_turnout_percentage: Math.round((votes / 72) * 1000) / 10,
  votes_by_position: { 'Fire Chief': votes },
  voting_timeline: [],
});

const listItem = (e: ReturnType<typeof original> | ReturnType<typeof runoff>) => ({
  id: e.id,
  title: e.title,
  election_type: e.election_type,
  status: e.status,
  start_date: e.start_date,
  end_date: e.end_date,
  positions: e.positions,
  total_votes: e.total_votes,
  is_runoff: e.is_runoff,
  runoff_round: e.runoff_round,
  parent_election_id: e.parent_election_id,
  created_at: e.created_at,
});

async function mockElections(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/elections',
    (route) => json(route, state.closed ? [listItem(original()), listItem(runoff())] : [listItem(original())])
  );
  await page.route('**/api/v1/elections/**', async (route) => {
    const req = route.request();
    const [, id = '', ...rest] = new URL(req.url()).pathname.replace('/api/v1/elections', '').split('/');
    const sub = rest.join('/');
    const make = id === ORIGINAL ? original : id === RUNOFF && state.closed ? runoff : null;
    if (!make) return json(route, []);
    if (sub === 'close' && req.method() === 'POST' && id === ORIGINAL) {
      state.closed = true;
      return json(route, original());
    }
    if (sub === 'open' && req.method() === 'POST' && id === RUNOFF) {
      state.opened = true;
      return json(route, runoff());
    }
    if (sub === '' && req.method() === 'PATCH' && id === RUNOFF) {
      state.dated = req.postDataJSON() as { start_date: string; end_date: string };
      return json(route, runoff());
    }
    if (sub === '') return json(route, make());
    if (sub === 'results') return json(route, results());
    if (sub === 'candidates') return json(route, CANDIDATES[id] ?? []);
    if (sub === 'stats') return json(route, stats(id, make().total_votes));
    if (sub === 'manual-ballots') return json(route, { batches: [] });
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

test('capture 12f-runoffs', async ({ page }) => {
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

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const chain = () => seen(page.getByRole('heading', { name: 'Multi-Stage Election Chain' }));
  const openControls = async () => {
    await tap(page, seen(page.getByRole('button', { name: 'More' })));
    await tap(page, seen(page.getByRole('button', { name: 'Details and all controls' })));
  };

  await page.goto(`/elections/${ORIGINAL}`);
  await settle(page);

  await recordShots(page, '12f-runoffs', async (shot) => {
    // Each cut is made off camera at the end of the shot before it, so the
    // frozen frame sits under that shot's narration rather than the next one's.
    await shot('hook', async () => {
      const close = seen(page.getByRole('button', { name: 'Close Election' }));
      await close.waitFor();
      await page.waitForTimeout(5000);
      await tap(page, close);
      const dialog = page.getByRole('dialog', { name: 'Close election' });
      await dialog.waitFor();
      await page.waitForTimeout(1200);
    });
    await shot('closed', async () => {
      const dialog = page.getByRole('dialog', { name: 'Close election' });
      await tap(page, dialog.getByRole('button', { name: 'Close election' }));
      const leader = seen(page.getByLabel(/^Marco Reyes: 28 votes/));
      await leader.waitFor();
      if (!state.closed) throw new Error('the close was not sent');
      await centre(page, leader);
      await page.waitForTimeout(2200);
      await offCamera(async () => {
        await goInApp(page, `/elections/${ORIGINAL}`);
        await openControls();
        await centre(page, chain());
      });
    });
    await shot('chain', async () => {
      const node = seen(page.getByRole('link', { name: /Runoff 1/ }));
      await node.waitFor();
      await page.waitForTimeout(1800);
      await tap(page, node);
      await seen(page.getByText(/^Runoff election for Fire Chief Election/)).waitFor();
      await settle(page);
      await page.waitForTimeout(2200);
      await tap(page, seen(page.getByRole('button', { name: 'More' })));
      await tap(page, seen(page.getByText('Candidates', { exact: true })));
      const second = seen(page.getByText('Sam Ortiz', { exact: true }));
      await second.waitFor();
      await centre(page, second);
      await page.waitForTimeout(2500);
      await offCamera(async () => {
        await goInApp(page, `/elections/${RUNOFF}`);
        await openControls();
        await centre(page, seen(page.getByRole('button', { name: 'Edit Dates' })));
      });
    });
    await shot('open', async () => {
      await page.waitForTimeout(500);
      await tap(page, seen(page.getByRole('button', { name: 'Edit Dates' })));
      const dates = page.getByRole('dialog');
      await tap(page, dates.getByRole('button', { name: 'Start Now' }));
      await tap(page, dates.getByRole('button', { name: '30 Min' }));
      await page.waitForTimeout(500);
      await tap(page, dates.getByRole('button', { name: 'Save Window' }));
      await seen(page.getByText('Voting window updated')).waitFor();
      if (!state.dated) throw new Error('the voting window was not sent');
      const open = seen(page.getByRole('button', { name: 'Open Election' }));
      await centre(page, open);
      await tap(page, open);
      const confirm = page.getByRole('dialog', { name: 'Open election' });
      await tap(page, confirm.getByRole('button', { name: 'Open election' }));
      await page.waitForTimeout(800);
      if (!state.opened) throw new Error('the open was not sent');
    });
    await shot('series', async () => {
      await centre(page, chain());
      await seen(page.getByRole('link', { name: /Runoff 1\s*Open/ })).waitFor();
      await page.waitForTimeout(3000);
    });
  });
});
