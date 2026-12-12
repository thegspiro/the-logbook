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
 * Short 12N — "The Election That Runs Itself".
 *
 * On a phone, as an election administrator: Create Election with "Open
 * Automatically at Start Time" ticked and "Auto-Remind Non-Voters" set to a
 * day before close. Then last night's bylaws vote, which nobody closed: its
 * overview reads "closed automatically at the scheduled end" (the detail
 * carries no closer's name, as the backend sends it for a lifecycle close),
 * and Integrity & Audit lists the three lifecycle entries the backend writes:
 * `election_auto_opened`, `election_reminder_sent` and `election_auto_closed`.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ELECTION = 'el-bylaws';
const START = zoned(zoneDay(-3), 19, 0);
const END = zoned(zoneDay(-1), 21, 0);
const REMINDED = zoned(zoneDay(-2), 21, 0);

const settings = {
  default_voting_method: 'simple_majority',
  default_victory_condition: 'most_votes',
  default_victory_percentage: null,
  default_anonymous_voting: true,
  default_allow_write_ins: false,
  default_quorum_type: 'none',
  default_quorum_value: null,
  proxy_voting_enabled: false,
  max_proxies_per_person: 1,
  nominations_enabled: true,
  paper_ballots_enabled: true,
  reminders_enabled: true,
  auto_open_enabled: true,
  paper_ballot_attestations_required: 2,
  annual_eligibility: null,
  bylaws_eligibility: null,
  special_eligibility: null,
  voter_rows: [],
  tier_voting_rules: [],
  security: null,
};

const election = {
  id: ELECTION,
  organization_id: 'org-1',
  title: 'Bylaws Amendment Vote',
  description: 'Article IV, Section 2: probationary period from twelve to six months.',
  election_type: 'general',
  positions: [],
  ballot_items: [],
  start_date: START.toISOString(),
  end_date: END.toISOString(),
  status: 'closed',
  closed_at: END.toISOString(),
  closed_by_name: null,
  total_votes: 51,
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
  auto_open: true,
  reminder_hours_before_close: 24,
  created_at: zoneDay(-14).toISOString(),
  updated_at: END.toISOString(),
};

const entry = (id: string, at: Date, type: string) => ({
  id,
  timestamp: at.toISOString(),
  event_type: type,
  severity: 'info',
  user_id: null,
  ip_address: null,
  event_data: { election_id: ELECTION, title: election.title },
});

const forensics = {
  election_id: ELECTION,
  election_title: election.title,
  election_status: 'closed',
  anonymous_voting: true,
  voting_method: 'simple_majority',
  created_at: election.created_at,
  vote_integrity: {
    election_id: ELECTION,
    total_votes: 51,
    counted_votes: 51,
    pending_paper_votes: 0,
    test_votes: 0,
    valid_signatures: 51,
    unsigned_votes: 0,
    tampered_votes: 0,
    tampered_vote_ids: [],
    chain_verified: true,
    chain_break_at: null,
    integrity_status: 'PASS',
    voided_votes: 0,
    voids: [],
  },
  deleted_votes: { count: 0, paper_batch_count: 0, records: [] },
  rollback_history: [],
  voting_tokens: {
    total_issued: 109,
    total_used: 51,
    total_superseded: 46,
    total_expired: 12,
    total_live: 0,
    records: [],
  },
  // Newest first, as the endpoint orders them.
  audit_log: {
    total_entries: 3,
    entries: [
      entry('a-close', END, 'election_auto_closed'),
      entry('a-remind', REMINDED, 'election_reminder_sent'),
      entry('a-open', START, 'election_auto_opened'),
    ],
  },
  anomaly_detection: { suspicious_ips: {}, unique_ip_count: 0, ip_metadata_purged: true },
  voting_timeline: {},
  voting_timeline_timezone: ZONE,
};

const stats = {
  election_id: ELECTION,
  total_candidates: 0,
  total_votes_cast: 51,
  total_eligible_voters: 63,
  total_voters: 51,
  voter_turnout_percentage: 81,
  votes_by_position: {},
  voting_timeline: [],
};

async function mockElections(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/elections',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/elections/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1/elections', '');
    if (path === '/settings') return json(route, settings);
    if (path === `/${ELECTION}`) return json(route, election);
    if (path === `/${ELECTION}/forensics`) return json(route, forensics);
    if (path === `/${ELECTION}/stats`) return json(route, stats);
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

test('capture 12n-runs-itself', async ({ page }) => {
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
  await page.goto('/elections');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  await tap(page, seen(page.getByRole('button', { name: 'Create Election' })));
  const autoOpen = seen(page.locator('#election-auto-open'));
  await centre(page, autoOpen);

  await recordShots(page, '12n-runs-itself', async (shot) => {
    // Each cut is made off camera at the end of the shot before it, so the
    // frozen frame sits under that shot's narration rather than the next one's.
    await shot('open', async () => {
      await page.waitForTimeout(2500);
      await tap(page, autoOpen);
      if (!(await autoOpen.isChecked())) throw new Error('auto-open did not tick');
      await page.waitForTimeout(5000);
    });
    await shot('remind', async () => {
      const remind = seen(page.locator('#election-reminder-hours'));
      await centre(page, remind);
      await page.waitForTimeout(1500);
      await tap(page, remind);
      await remind.selectOption('24');
      await page.waitForTimeout(6000);
      await offCamera(async () => {
        await page.keyboard.press('Escape');
        await goInApp(page, `/elections/${ELECTION}`);
        await tap(page, seen(page.getByRole('button', { name: 'More' })));
        await tap(page, seen(page.getByRole('button', { name: 'Details and all controls' })));
        await centre(page, seen(page.getByText(/closed automatically at the scheduled end/)));
      });
    });
    await shot('close', async () => {
      await seen(page.getByText(/closed automatically at the scheduled end/)).waitFor();
      await page.waitForTimeout(3000);
    });
    await shot('why', async () => {
      await page.waitForTimeout(7000);
      await offCamera(async () => {
        await goInApp(page, `/elections/${ELECTION}/integrity`);
        await centre(page, seen(page.getByRole('heading', { name: /^Audit Log/ })));
      });
    });
    await shot('audit', async () => {
      await seen(page.getByText('election_auto_closed')).waitFor();
      await page.waitForTimeout(1200);
      await centre(page, seen(page.getByText('election_reminder_sent')));
      await page.waitForTimeout(1500);
    });
  });
});
