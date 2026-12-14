import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 12I — "Investigating a Disputed Election".
 *
 * On a phone, as an election administrator: last night's closed Captain
 * election, its Integrity & Audit section. Run Check
 * (`GET /elections/{id}/integrity`, asserted) answers PASS with every
 * signature valid. The forensics report below it lists a blocked
 * `vote_double_attempt` in the audit log, one voided vote with its reason, and
 * the hourly voting timeline, keyed as the backend keys it (local hour, the
 * zone named beside it).
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ELECTION = 'el-captain';
const NIGHT = zoneDay(-1);
const DAY = NIGHT.toISOString().slice(0, 10);

let checked = false;

const election = {
  id: ELECTION,
  organization_id: 'org-1',
  title: 'Captain Election',
  election_type: 'officer',
  positions: ['Captain'],
  ballot_items: [],
  start_date: zoned(NIGHT, 19, 0).toISOString(),
  end_date: zoned(NIGHT, 21, 30).toISOString(),
  status: 'closed',
  closed_at: zoned(NIGHT, 21, 30).toISOString(),
  closed_by_name: 'Dana Whitfield',
  total_votes: 47,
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
  created_at: zoneDay(-20).toISOString(),
  updated_at: zoned(NIGHT, 21, 30).toISOString(),
};

const integrity = {
  election_id: ELECTION,
  total_votes: 47,
  counted_votes: 47,
  pending_paper_votes: 0,
  test_votes: 0,
  valid_signatures: 47,
  unsigned_votes: 0,
  tampered_votes: 0,
  tampered_vote_ids: [],
  chain_verified: true,
  chain_break_at: null,
  integrity_status: 'PASS',
  voided_votes: 1,
  voids: [],
};

const entry = (id: string, at: Date, type: string, severity: string) => ({
  id,
  timestamp: at.toISOString(),
  event_type: type,
  severity,
  user_id: null,
  ip_address: null,
  event_data: { election_id: ELECTION },
});

const forensics = {
  election_id: ELECTION,
  election_title: election.title,
  election_status: 'closed',
  anonymous_voting: true,
  voting_method: 'simple_majority',
  created_at: election.created_at,
  vote_integrity: integrity,
  deleted_votes: {
    count: 1,
    paper_batch_count: 0,
    records: [
      {
        vote_id: '5c1e9a3f-7d42-4b8e-a6f1-0e2d9c7b4a18',
        candidate_id: null,
        position: 'Captain',
        deleted_at: zoned(NIGHT, 21, 10).toISOString(),
        deleted_by: 'u-whitfield',
        deletion_reason: 'Cast by a member whose membership had lapsed; confirmed by the membership committee.',
        is_manual: false,
        manual_batch_id: null,
      },
    ],
  },
  rollback_history: [],
  voting_tokens: {
    total_issued: 52,
    total_used: 47,
    total_superseded: 3,
    total_expired: 2,
    total_live: 0,
    records: [],
  },
  // Newest first, as the endpoint orders them.
  audit_log: {
    total_entries: 3,
    entries: [
      entry('a-void', zoned(NIGHT, 21, 10), 'vote_soft_deleted', 'warning'),
      entry('a-double', zoned(NIGHT, 20, 22), 'vote_double_attempt', 'warning'),
      entry('a-open', zoned(NIGHT, 19, 0), 'election_opened', 'info'),
    ],
  },
  anomaly_detection: { suspicious_ips: {}, unique_ip_count: 0, ip_metadata_purged: true },
  voting_timeline: { [`${DAY} 19:00`]: 14, [`${DAY} 20:00`]: 27, [`${DAY} 21:00`]: 7 },
  voting_timeline_timezone: ZONE,
};

async function mockElections(page: Page) {
  await page.route('**/api/v1/elections/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1/elections', '');
    if (path === `/${ELECTION}`) return json(route, election);
    if (path === `/${ELECTION}/integrity`) {
      checked = true;
      return json(route, integrity);
    }
    if (path === `/${ELECTION}/forensics`) return json(route, forensics);
    if (path === `/${ELECTION}/manual-ballots`) return json(route, { batches: [] });
    return json(route, []);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12i-disputed', async ({ page }) => {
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
  await page.goto(`/elections/${ELECTION}/integrity`);
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const heading = seen(page.getByRole('heading', { name: 'Vote Integrity Check' }));
  await heading.waitFor();
  await centre(page, heading);

  await recordShots(page, '12i-disputed', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(5500);
    });
    await shot('check', async () => {
      await tap(page, seen(page.getByRole('button', { name: 'Run Check' })));
      const pass = seen(page.getByText('(47/47 valid signatures)'));
      await pass.waitFor();
      if (!checked) throw new Error('the integrity check was not run');
      await centre(page, pass);
      await page.waitForTimeout(7000);
    });
    await shot('audit', async () => {
      const audit = seen(page.getByRole('heading', { name: /^Audit Log/ }));
      await centre(page, audit);
      await page.waitForTimeout(900);
      await centre(page, seen(page.getByText('vote_double_attempt')));
      await page.waitForTimeout(3000);
    });
    await shot('voided', async () => {
      await centre(page, seen(page.getByText(/^Cast by a member whose membership had lapsed/)));
      await page.waitForTimeout(2500);
    });
    await shot('timeline', async () => {
      await centre(page, seen(page.getByRole('heading', { name: /^Voting Timeline/ })));
      await page.waitForTimeout(7000);
    });
  });
});
