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
 * Short 12P — "Three Spellings, One Candidate: Merging Write-Ins".
 *
 * On a phone, as an election administrator: a closed election for Training
 * Officer, write-ins allowed. The results list "John Smith" (5), "J. Smith"
 * (6) and "Jon Smith" (4) apart, so Dana Whitfield's 11 leads. Merge
 * Write-Ins, under the phone dashboard's More, Details and all controls:
 * "J. Smith" and "Jon Smith" counted for "John Smith"
 * (`POST /elections/{id}/write-ins/merge`, asserted). The results then count
 * fifteen for John Smith.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ELECTION = 'el-training';
const NIGHT = zoneDay(-1);
const POSITION = 'Training Officer';

let merged: Record<string, unknown> | null = null;

const election = {
  id: ELECTION,
  organization_id: 'org-1',
  title: 'Training Officer Election',
  election_type: 'officer',
  positions: [POSITION],
  ballot_items: [],
  start_date: zoned(NIGHT, 19, 0).toISOString(),
  end_date: zoned(NIGHT, 21, 0).toISOString(),
  status: 'closed',
  closed_at: zoned(NIGHT, 21, 0).toISOString(),
  anonymous_voting: true,
  allow_write_ins: true,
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
  tie_policy: 'co_winners',
  created_at: zoneDay(-30).toISOString(),
  updated_at: zoned(NIGHT, 21, 0).toISOString(),
};

const PEOPLE: [string, string, number, boolean][] = [
  ['c-dana', 'Dana Whitfield', 11, false],
  ['c-john', 'John Smith', 5, true],
  ['c-j', 'J. Smith', 6, true],
  ['c-jon', 'Jon Smith', 4, true],
];

const isMergedAway = (id: string) => merged !== null && (merged['source_candidate_ids'] as string[]).includes(id);

const candidates = () =>
  PEOPLE.map(([id, name, , writeIn], i) => ({
    id,
    election_id: ELECTION,
    name,
    position: POSITION,
    nomination_date: zoneDay(-30).toISOString(),
    accepted: true,
    is_write_in: writeIn,
    display_order: i,
    merged_into_candidate_id: isMergedAway(id) ? 'c-john' : null,
    created_at: zoned(NIGHT, 20, i).toISOString(),
    updated_at: zoned(NIGHT, 21, 0).toISOString(),
  }));

// Results count a merged variant's votes under its target; the vote rows
// themselves are untouched (ElectionService results).
const results = () => {
  const counts = new Map<string, number>();
  for (const [id, , votes] of PEOPLE) {
    const into = isMergedAway(id) ? 'c-john' : id;
    counts.set(into, (counts.get(into) ?? 0) + votes);
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const top = Math.max(...counts.values());
  const rows = PEOPLE.filter(([id]) => counts.has(id))
    .map(([id, name]) => ({
      candidate_id: id,
      candidate_name: name,
      position: POSITION,
      vote_count: counts.get(id) ?? 0,
      percentage: Math.round(((counts.get(id) ?? 0) / total) * 1000) / 10,
      is_winner: counts.get(id) === top,
    }))
    .sort((a, b) => b.vote_count - a.vote_count);
  return {
    election_id: ELECTION,
    election_title: election.title,
    status: 'closed',
    total_votes: total,
    total_eligible_voters: 34,
    voter_turnout_percentage: Math.round((total / 34) * 1000) / 10,
    results_by_position: [{ position: POSITION, total_votes: total, candidates: rows, is_tie: false }],
    // Only candidates outside every contest are listed here.
    overall_results: [],
    quorum_met: null,
    quorum_detail: null,
    tie_policy: 'co_winners',
    voter_rule_exceptions: [],
  };
};

async function mockElection(page: Page) {
  await page.route(`**/api/v1/elections/${ELECTION}/**`, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(`/api/v1/elections/${ELECTION}`, '');
    if (path === '/results') return json(route, results());
    if (path === '/candidates') return json(route, candidates());
    if (path === '/manual-ballots') return json(route, { batches: [] });
    if (path === '/stats')
      return json(route, {
        election_id: ELECTION,
        total_candidates: 4,
        total_votes_cast: 26,
        total_eligible_voters: 34,
        total_voters: 26,
        voter_turnout_percentage: 76.5,
        votes_by_position: { [POSITION]: 26 },
        voting_timeline: [],
      });
    if (path === '/write-ins/merge' && req.method() === 'POST') {
      merged = req.postDataJSON() as Record<string, unknown>;
      return json(route, { merged: 2, message: 'Merged 2 write-in variants into John Smith' });
    }
    return json(route, []);
  });
  await page.route(
    (url) => url.pathname === `/api/v1/elections/${ELECTION}`,
    (route) => json(route, election)
  );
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

test('capture 12p-merge-write-ins', async ({ page }) => {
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
  await page.goto(`/elections/${ELECTION}/results`);
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const card = (name: RegExp) => seen(page.getByLabel(name));

  await recordShots(page, '12p-merge-write-ins', async (shot) => {
    // Each cut is made off camera at the end of the shot before it, so the
    // frozen frame sits under that shot's narration rather than the next one's.
    await shot('hook', async () => {
      const john = card(/^John Smith: 5 votes/);
      await john.waitFor();
      await centre(page, john);
      await page.waitForTimeout(3500);
      await offCamera(async () => {
        await goInApp(page, `/elections/${ELECTION}`);
        await tap(page, seen(page.getByRole('button', { name: 'More' })));
        await tap(page, seen(page.getByRole('button', { name: 'Details and all controls' })));
        await centre(page, seen(page.getByRole('button', { name: 'Merge Write-Ins' })));
      });
    });
    await shot('merge', async () => {
      await page.waitForTimeout(500);
      await tap(page, seen(page.getByRole('button', { name: 'Merge Write-Ins' })));
      const dialog = page.getByRole('dialog', { name: 'Merge Write-In Variants' });
      await dialog.waitFor();
      await page.waitForTimeout(800);
      for (const name of ['J. Smith', 'Jon Smith']) {
        await tap(page, dialog.getByRole('checkbox', { name: new RegExp(`^${name.replace('.', '\\.')}`) }));
        await page.waitForTimeout(350);
      }
      const target = dialog.locator('#merge-target');
      await tap(page, target);
      await target.selectOption('c-john');
      await page.waitForTimeout(500);
      await tap(page, dialog.getByRole('button', { name: 'Merge 2 Variants' }));
      await seen(page.getByText('Merged 2 write-in variants into John Smith')).waitFor();
      const sources = merged ? JSON.stringify(merged['source_candidate_ids']) : null;
      if (sources !== JSON.stringify(['c-j', 'c-jon']) || merged?.['target_candidate_id'] !== 'c-john')
        throw new Error(`the merge was not posted as chosen: ${JSON.stringify(merged)}`);
      await page.waitForTimeout(800);
      await offCamera(async () => {
        await goInApp(page, `/elections/${ELECTION}/results`);
        await centre(page, card(/^John Smith: 15 votes/));
      });
    });
    await shot('after', async () => {
      const john = card(/^John Smith: 15 votes/);
      await john.waitFor();
      await centre(page, john);
    });
  });
});
