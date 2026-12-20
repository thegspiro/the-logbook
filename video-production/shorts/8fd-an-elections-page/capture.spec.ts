import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SHOWN_ORIGIN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8FD — "An Election's Page, Section by Section" (the handbook's "An
 * election's page: the header, the Overview and the sections"), on a
 * portrait tablet, as an election manager.
 *
 * A tablet because the subject is: below 768px a manager's Overview is the
 * meeting-night dashboard (ElectionPhoneDashboard) instead of this header, and
 * the handbook's section opens "On a tablet or computer". 8E is the other
 * tablet short.
 *
 * The 2027 Officer Election is open at 7:20 PM on its meeting night, closing
 * at 9:00, with 24 of 40 members voted. The header (ElectionHeaderCard) shows
 * Draft, Voting Open and Closed with Voting Open current (Nominations is drawn
 * only while an election is in it), "Voting closes" with "1h 40m remaining",
 * "24 voted · 60%" and the Winner rule; beside the status badge is Close
 * Election, which asks first and is backed out of with Keep it open, asserted
 * to send nothing. The Overview holds the details card with the lifecycle,
 * communication and danger-zone controls, then Results & Publishing.
 *
 * Candidates (its link carries the count, 4) and Integrity & Audit are opened
 * by their links, each at its own path, then Back walks out through them to
 * the Overview. Last, an old `?tab=candidates` link, followed in the page,
 * opens Candidates (ElectionDetailRoute forwards it). The address shown at the foot of the
 * screen is drawn by this capture from the page's own location, with the
 * `.invalid` decoy in place of the dev server's origin.
 *
 * Nothing on this page is written; every request is a GET, and any other is
 * recorded and fails the capture. Every name and number is invented.
 */

const TABLET = { width: 820, height: 1180 };
const ID = '5c1e9a7d-3b2f-4d6a-9e8c-7f0a1b2c3d4e';
const TITLE = '2027 Officer Election';
const OFFICES = ['President', 'Vice President', 'Treasurer'];
const OPENED = '2027-01-12T00:00:00Z';
const CLOSES = '2027-01-12T03:00:00Z';
const NOW = new Date('2027-01-12T01:20:00Z');
const CREATED = '2026-12-14T16:00:00Z';
const ELIGIBLE = 40;
const VOTERS = 24;
const VOTES = 66;

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const election = {
  id: ID,
  organization_id: 'org-1',
  title: TITLE,
  description: 'President, vice president and treasurer, elected at the January business meeting.',
  election_type: 'general',
  positions: OFFICES,
  ballot_items: OFFICES.map((office, i) => ({
    id: `item_${i + 1}`,
    type: 'officer_election',
    title: `Election for ${office}`,
    description: `Vote for the ${office} position.`,
    position: office,
    eligible_voter_types: ['all'],
    vote_type: 'candidate_selection',
  })),
  start_date: OPENED,
  end_date: CLOSES,
  status: 'open',
  closed_at: null,
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  seats_per_position: 1,
  results_visible_immediately: false,
  email_sent: true,
  email_sent_at: '2027-01-12T00:01:00Z',
  voting_method: 'simple_majority',
  victory_condition: 'majority',
  enable_runoffs: false,
  is_runoff: false,
  runoff_round: 0,
  ballots_must_be_resent: false,
  total_votes: VOTES,
  total_voters: VOTERS,
  voter_turnout_percentage: (VOTERS / ELIGIBLE) * 100,
  created_at: CREATED,
  updated_at: OPENED,
};

const NOMINEES: [string, string][] = [
  ['Dana Morales', 'President'],
  ['Priya Nandakumar', 'Vice President'],
  ['Drew Vance', 'Vice President'],
  ['Sam Whitaker', 'Treasurer'],
];
const candidates = NOMINEES.map(([name, position], i) => ({
  id: `cand-${i + 1}`,
  election_id: ID,
  name,
  position,
  display_order: i,
  nomination_date: CREATED,
  accepted: true,
  is_write_in: false,
  merged_into_candidate_id: null,
  created_at: CREATED,
  updated_at: CREATED,
}));

const integrity = {
  election_id: ID,
  total_votes: VOTES,
  counted_votes: VOTES,
  pending_paper_votes: 0,
  test_votes: 0,
  valid_signatures: VOTES,
  unsigned_votes: 0,
  tampered_votes: 0,
  tampered_vote_ids: [],
  chain_verified: true,
  chain_break_at: null,
  integrity_status: 'PASS',
  voided_votes: 0,
  voids: [],
};

/** As ElectionService builds it for an open anonymous election (get_forensics_report). */
const forensics = {
  election_id: ID,
  election_title: TITLE,
  election_status: 'open',
  anonymous_voting: true,
  voting_method: 'simple_majority',
  created_at: CREATED,
  vote_integrity: integrity,
  deleted_votes: { count: 0, paper_batch_count: 0, records: [] },
  rollback_history: [],
  voting_tokens: {
    total_issued: ELIGIBLE,
    total_used: VOTERS,
    total_superseded: 0,
    total_expired: 0,
    total_live: ELIGIBLE - VOTERS,
    records: [],
  },
  audit_log: { total_entries: 0, entries: [] },
  anomaly_detection: { suspicious_ips: {}, unique_ip_count: 21, ip_metadata_purged: false },
  // 66 votes from 24 voters, by the hour they were cast, in the department's zone.
  voting_timeline: { '2027-01-11 18:00': 41, '2027-01-11 19:00': 25 },
  voting_timeline_timezone: ZONE,
};

const writes: string[] = [];
const unmocked = new Set<string>();

async function mockPage(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // Unconfigured, so every module shows, as the fixtures' `{}` already meant.
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: false, enabled_modules: [], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  // Candidate Management's member picker; the candidates here are already in.
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/elections/settings', (route) =>
    route.request().method() === 'GET'
      ? json(route, {
          nominations_enabled: true,
          paper_ballots_enabled: true,
          reminders_enabled: true,
          auto_open_enabled: true,
          paper_ballot_attestations_required: 2,
          proxy_voting_enabled: false,
        })
      : route.fallback()
  );
  await page.route(`**/api/v1/elections/${ID}/**`, (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(`/api/v1/elections/${ID}`, '');
    if (req.method() !== 'GET') {
      writes.push(`${req.method()} ${path}`);
      return route.fulfill({ status: 500 });
    }
    if (path === '/candidates') return json(route, candidates);
    if (path === '/manual-ballots') return json(route, { batches: [] });
    if (path === '/integrity') return json(route, integrity);
    if (path === '/forensics') return json(route, forensics);
    return route.fallback();
  });
  await page.route(
    (url) => url.pathname === `/api/v1/elections/${ID}`,
    (route) => (route.request().method() === 'GET' ? json(route, election) : route.fallback())
  );
  // Any other write anywhere is one this short says it does not make.
  page.on('request', (req) => {
    if (req.url().includes('/api/v1/') && req.method() !== 'GET' && !req.url().includes('/errors/log')) {
      const path = new URL(req.url()).pathname.replace('/api/v1', '');
      if (!writes.includes(`${req.method()} ${path}`)) writes.push(`${req.method()} ${path}`);
    }
  });
}

/**
 * A browser's address bar at the foot of the screen, which a headless capture
 * has none of: the page's own path and query, under the decoy origin. Drawn
 * once `window.__videoAddress` is on; `__videoAddressOverride` shows a link
 * about to be opened.
 */
async function addressBar(page: Page) {
  await page.addInitScript((origin) => {
    const w = window as unknown as { __videoAddress?: boolean; __videoAddressOverride?: string | null };
    w.__videoAddress = sessionStorage.getItem('video-address') === '1';
    const draw = () => {
      let bar = document.getElementById('video-address');
      if (!w.__videoAddress) {
        bar?.remove();
        return;
      }
      if (!bar && document.body) {
        bar = document.createElement('div');
        bar.id = 'video-address';
        bar.style.cssText =
          'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:2147483000;pointer-events:none;' +
          'max-width:calc(100% - 32px);box-sizing:border-box;padding:10px 18px;border-radius:999px;' +
          'background:rgba(17,24,39,.92);color:#f9fafb;font:500 14px/1.2 Inter,"DejaVu Sans",system-ui,sans-serif;' +
          'box-shadow:0 4px 16px rgba(0,0,0,.3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
        document.body.appendChild(bar);
      }
      if (!bar) return;
      const text = origin + (w.__videoAddressOverride ?? window.location.pathname + window.location.search);
      if (bar.textContent !== text) bar.textContent = text;
    };
    setInterval(draw, 100);
  }, SHOWN_ORIGIN);
}

async function collapseNavigation(page: Page) {
  await page.getByRole('button', { name: 'Collapse navigation' }).click();
  await page.waitForTimeout(600);
}

test.use({ viewport: TABLET, deviceScaleFactor: SCALE, timezoneId: ZONE, hasTouch: true });

test('capture 8fd-an-elections-page', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });
  await prepare(page);
  await addressBar(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'elections.view', 'elections.manage'] });
  await mockPage(page);
  await page.goto(`/elections/${ID}`);
  await settle(page);
  await collapseNavigation(page);

  const main = page.getByRole('main');
  const progress = main.getByRole('list', { name: 'Election progress' });
  const steps = progress.getByRole('listitem');
  const sections = main.getByRole('navigation', { name: 'Election sections' });
  const link = (name: RegExp) => sections.getByRole('link', { name });
  const closeButton = main.getByRole('button', { name: 'Close Election', exact: true });
  const ask = page.getByRole('dialog', { name: 'Close election' });
  const facts = main.locator('dl').filter({ hasText: 'Turnout' }).first();
  const address = page.locator('#video-address');
  const showAddress = (on: boolean) =>
    page.evaluate((v) => {
      (window as unknown as { __videoAddress?: boolean }).__videoAddress = v;
      sessionStorage.setItem('video-address', v ? '1' : '0');
    }, on);

  await expect(steps).toHaveText([/^Draft/, /^2Voting Open/, /^3Closed/]);
  await expect(progress.locator('[aria-current="step"]')).toContainText('Voting Open');
  await expect(facts).toContainText('Voting closes');
  await expect(facts).toContainText('Monday, January 11, 2027 at 9:00 PM');
  await expect(facts).toContainText('1h 40m remaining');
  await expect(facts).toContainText(`${VOTERS} voted · 60%`);
  await expect(facts).toContainText('Majority (>50% of votes)');
  await expect(main.getByText('Open', { exact: true }).first()).toBeVisible();
  // The rule is in the header only, not again in the details card.
  await expect(main.getByText('Majority (>50% of votes)')).toHaveCount(1);
  await expect(sections.getByRole('link')).toHaveText([
    'Overview',
    /^Ballot\s*3$/,
    /^Candidates\s*4$/,
    'Eligibility',
    'Attendance',
    'Overrides',
    'Proxy Voting',
    'Cast Vote',
    'Integrity & Audit',
  ]);
  await expect(link(/^Overview$/)).toHaveAttribute('aria-current', 'page');

  await recordShots(page, '8fd-an-elections-page', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
      await progress.evaluate((el) => {
        el.style.transition = 'box-shadow .4s';
        el.style.boxShadow = '0 0 0 3px rgba(37,99,235,.45)';
        el.style.borderRadius = '10px';
      });
      await page.waitForTimeout(1600);
    });

    await shot('facts', async () => {
      await progress.evaluate((el) => {
        el.style.boxShadow = 'none';
      });
      await facts.evaluate((el) => {
        el.style.transition = 'box-shadow .4s';
        el.style.boxShadow = 'inset 0 0 0 3px rgba(37,99,235,.45)';
      });
      await page.waitForTimeout(2500);
    });

    await shot('button', async () => {
      await facts.evaluate((el) => {
        el.style.boxShadow = 'none';
      });
      await page.waitForTimeout(1200);
      await tap(page, closeButton);
      await ask.waitFor();
      await expect(ask).toContainText('Because ballots are anonymous, closing is final');
      await page.waitForTimeout(1800);
      await tap(page, ask.getByRole('button', { name: 'Keep it open', exact: true }));
      await expect(ask).toHaveCount(0);
      expect(writes).toEqual([]);
      await page.waitForTimeout(400);
    });

    await shot('overview', async () => {
      const details = main.getByText('Start Date', { exact: true });
      await expect(main.getByRole('button', { name: 'Extend Time' })).toBeVisible();
      await centre(page, details);
      await page.waitForTimeout(1200);
      const publishing = main.getByRole('heading', { name: 'Results & Publishing' });
      await centre(page, publishing);
      await page.waitForTimeout(900);
    });

    await shot('candidates', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(900);
      await showAddress(true);
      await expect(address).toHaveText(`${SHOWN_ORIGIN}/elections/${ID}`);
      await page.waitForTimeout(700);
      await tap(page, link(/^Candidates/));
      await expect(page).toHaveURL(new RegExp(`/elections/${ID}/candidates$`));
      await expect(address).toHaveText(`${SHOWN_ORIGIN}/elections/${ID}/candidates`);
      await expect(link(/^Candidates/)).toHaveAttribute('aria-current', 'page');
      await expect(main.getByRole('heading', { name: 'Candidates (4)' })).toBeVisible();
      await expect(main.getByText('Start Date', { exact: true })).toHaveCount(0);
    });

    await shot('integrity', async () => {
      await tap(page, link(/^Integrity & Audit$/));
      await expect(page).toHaveURL(new RegExp(`/elections/${ID}/integrity$`));
      await expect(address).toHaveText(`${SHOWN_ORIGIN}/elections/${ID}/integrity`);
      await main.getByText('Voting Timeline').waitFor();
      await tap(page, main.getByRole('button', { name: 'Run Check', exact: true }));
      await expect(main.getByText('PASS', { exact: true })).toBeVisible();
      const voided = main.getByText(/^Voided Votes \(0\)/);
      await expect(voided).toBeVisible();
      await page.waitForTimeout(900);
      await centre(page, voided);
      await expect(main.getByText('2027-01-11 19:00')).toBeInViewport();
    });

    await shot('back', async () => {
      await page.waitForTimeout(600);
      await page.goBack();
      await expect(address).toHaveText(`${SHOWN_ORIGIN}/elections/${ID}/candidates`);
      await expect(link(/^Candidates/)).toHaveAttribute('aria-current', 'page');
      await page.waitForTimeout(1300);
      await page.goBack();
      await expect(address).toHaveText(`${SHOWN_ORIGIN}/elections/${ID}`);
      await expect(link(/^Overview$/)).toHaveAttribute('aria-current', 'page');
      await page.waitForTimeout(600);
    });

    await shot('old', async () => {
      const old = `/elections/${ID}?tab=candidates`;
      await page.evaluate((o) => {
        (window as unknown as { __videoAddressOverride?: string }).__videoAddressOverride = o;
      }, old);
      await expect(address).toHaveText(`${SHOWN_ORIGIN}${old}`);
      await page.waitForTimeout(1300);
      // Followed in place rather than by a reload, whose blank boot screen
      // would fill the shot: the router reads the new location exactly as it
      // reads one typed into the address bar, and ElectionDetailRoute
      // forwards it the same way.
      await page.evaluate((o) => {
        (window as unknown as { __videoAddressOverride?: string | null }).__videoAddressOverride = null;
        window.history.pushState(null, '', o);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, old);
      await expect(page).toHaveURL(new RegExp(`/elections/${ID}/candidates$`));
      await expect(address).toHaveText(`${SHOWN_ORIGIN}/elections/${ID}/candidates`);
      await expect(link(/^Candidates/)).toHaveAttribute('aria-current', 'page');
      await expect(main.getByRole('heading', { name: 'Candidates (4)' })).toBeVisible();
      await page.waitForTimeout(1200);
    });
  });

  expect(writes).toEqual([]);
  expect([...unmocked]).toEqual([]);
});
