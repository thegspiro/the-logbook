import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 12Q — "The Certified Results Package".
 *
 * On a phone, as an election administrator, the morning after the annual
 * meeting: Riverbend Fire Department's 2027 Annual Officer Election, the one
 * Chapter 16 films, closed automatically at 9:07 PM with nine of ten members
 * voted. The phone's dashboard offers "Certified Results (PDF)" as its one
 * button once an election is closed (primaryAction in ElectionDetailPage), so
 * a phone shows the whole step and this short stays on one, as 12P does.
 *
 * The download (GET /elections/{id}/certified-results, elections.manage,
 * closed elections only) is asserted and served a stand-in. What the viewer
 * then shows is the real document: pages/page-1.png and pages/page-2.png are
 * the output of render_certified_results_pdf
 * (backend/app/utils/certified_results_pdf.py), called with the dicts
 * ElectionService.build_certified_results_pdf hands it for this election and
 * rasterized with pdftoppm. The data is invented, as in Chapter 16; the
 * department's address is invented and its phone a 555 number. The PDF holds
 * no code or link a viewer could follow.
 *
 * The viewer itself, a dark bar over the pages, is drawn by this capture on
 * top of the app, standing in for the phone's own PDF viewer.
 *
 * Followed as the generator lays the file out, not as the script wrote it:
 * - Page 1: the letterhead (logo, name, address, phone, FDID), "Election
 *   closed ... by automatic close", when it was generated and the report
 *   number; Turnout & Quorum against the eligible count, which is the roll
 *   frozen at open plus any later overrides (_count_eligible_voters); then
 *   one table per office with Votes, % and WINNER. A tie adds a TIE or
 *   UNRESOLVED TIE line naming the tie rule; this election has none.
 * - Page 2: Paper-Ballot Batches (status, ballots, recorded by, attested
 *   by; a voided batch is listed "Voided — excluded from results"),
 *   Integrity Verification (signature and chain check, run by
 *   verify_vote_integrity as the file is built, plus the void and the
 *   destroyed anonymity salt), and Certification: President, Chief,
 *   Secretary and Date lines under a one-sentence certification.
 * - The report number is in page 1's close line and in the header band on
 *   every later page.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const DEPARTMENT = 'Riverbend Fire Department';
const ELECTION = '7a2e4c6b-9d1f-4e3a-8b5c-1d3f5a7b9c21';
const TITLE = '2027 Annual Officer Election';
const OFFICES = ['President', 'Vice President', 'Treasurer'];
const FILE = `certified_results_${TITLE.replace(/[^A-Za-z0-9_-]+/g, '_')}.pdf`;

/**
 * The times printed in the PDF, which was generated at 9:14 the morning after
 * (CST): the app's clock is held there so the dashboard agrees with the page.
 */
const OPENED = '2026-12-09T01:00:00Z';
const ENDS = '2026-12-09T03:00:00Z';
const CLOSED = '2026-12-09T03:07:00Z';
const MORNING = new Date('2026-12-09T15:14:00Z');

const ELIGIBLE = 10;
const VOTERS = 9;
const ELECTRONIC_VOTES = 15;
const PAPER_VOTES = 11;

const election = {
  id: ELECTION,
  organization_id: 'org-1',
  title: TITLE,
  description: 'President, vice president and treasurer, elected at the annual meeting.',
  election_type: 'general',
  positions: OFFICES,
  ballot_items: OFFICES.map((office, i) => ({
    id: `item_${i + 1}_${office.toLowerCase().replace(/ /g, '_')}`,
    type: 'officer_election',
    title: `Election for ${office}`,
    description: `Vote for the ${office} position.`,
    position: office,
    eligible_voter_types: ['all'],
    vote_type: 'candidate_selection',
    require_attendance: true,
  })),
  meeting_kind: 'annual',
  meeting_date: '2026-12-08',
  start_date: OPENED,
  end_date: ENDS,
  status: 'closed',
  closed_at: CLOSED,
  closed_by: null,
  closed_by_name: null,
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  seats_per_position: 1,
  results_visible_immediately: false,
  email_sent: true,
  email_sent_at: '2026-12-09T01:01:00Z',
  voting_method: 'simple_majority',
  victory_condition: 'majority',
  quorum_type: 'percentage',
  quorum_value: 51,
  enable_runoffs: true,
  runoff_type: 'top_two',
  max_runoff_rounds: 3,
  is_runoff: false,
  runoff_round: 0,
  tie_policy: 'co_winners',
  results_revisions: null,
  total_votes: ELECTRONIC_VOTES + PAPER_VOTES,
  total_voters: VOTERS,
  voter_turnout_percentage: 90,
  created_at: '2026-11-08T16:00:00Z',
  updated_at: CLOSED,
};

const NOMINEES: [string, string, string, number, boolean][] = [
  ['c1a2b3d4-e5f6-4a7b-8c9d-0e1f2a3b4c51', 'Dana Morales', 'President', 9, true],
  ['c2b3c4d5-f6a7-4b8c-9d0e-1f2a3b4c5d52', 'Priya Nandakumar', 'Vice President', 6, true],
  ['c6f7a8b9-d0e1-4f2a-9b4c-5d6e7f8a9b56', 'Drew Vance', 'Vice President', 3, false],
  ['c5e6f7a8-c9d0-4e1f-8a3b-4c5d6e7f8a55', 'Sam Whitaker', 'Treasurer', 8, true],
];

const candidates = () =>
  NOMINEES.map(([id, name, position], order) => ({
    id,
    election_id: ELECTION,
    name,
    position,
    display_order: order,
    nomination_date: OPENED,
    accepted: true,
    is_write_in: false,
    merged_into_candidate_id: null,
    created_at: OPENED,
    updated_at: OPENED,
  }));

const results = () => {
  const contests = OFFICES.map((office) => {
    const rows = NOMINEES.filter(([, , position]) => position === office);
    const total = rows.reduce((sum, [, , , votes]) => sum + votes, 0);
    return {
      position: office,
      label: null,
      total_votes: total,
      candidates: rows.map(([id, name, position, votes, winner]) => ({
        candidate_id: id,
        candidate_name: name,
        position,
        vote_count: votes,
        // share_percentage cuts to two decimals rather than rounding.
        percentage: Math.floor((votes * 10000) / total) / 100,
        is_winner: winner,
        is_tied: false,
      })),
      is_tie: false,
    };
  });
  return {
    election_id: ELECTION,
    election_title: TITLE,
    status: 'closed',
    total_votes: ELECTRONIC_VOTES + PAPER_VOTES,
    total_eligible_voters: ELIGIBLE,
    voter_turnout_percentage: 90,
    results_by_position: contests,
    overall_results: [],
    quorum_met: true,
    quorum_detail: `Quorum requires 51% turnout. Actual: 90.0% (${VOTERS}/${ELIGIBLE}).`,
    tie_policy: 'co_winners',
    voter_rule_exceptions: [],
  };
};

/** A stand-in for the server's file; the viewer shows the real pages. */
const STAND_IN_PDF = Buffer.from(
  '%PDF-1.4\n% Invented stand-in for a video capture\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
);

let certifiedReads = 0;

async function mockElection(page: Page) {
  await page.route('**/api/v1/auth/branding', (route) => json(route, { name: DEPARTMENT, logo: null }));
  await page.route(`**/api/v1/elections/${ELECTION}/**`, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(`/api/v1/elections/${ELECTION}`, '');
    if (path === '/results') return json(route, results());
    if (path === '/candidates') return json(route, candidates());
    if (path === '/manual-ballots') return json(route, { batches: [] });
    if (path === '/stats')
      return json(route, {
        election_id: ELECTION,
        total_candidates: NOMINEES.length,
        total_votes_cast: ELECTRONIC_VOTES + PAPER_VOTES,
        total_eligible_voters: ELIGIBLE,
        total_voters: VOTERS,
        voter_turnout_percentage: 90,
        votes_by_position: { President: 9, 'Vice President': 9, Treasurer: 8 },
        manual_votes: PAPER_VOTES,
        electronic_votes: ELECTRONIC_VOTES,
        voting_timeline: [],
      });
    if (path === '/certified-results' && req.method() === 'GET') {
      certifiedReads += 1;
      return route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: { 'Content-Disposition': `attachment; filename="${FILE}"` },
        body: STAND_IN_PDF,
      });
    }
    return json(route, []);
  });
  await page.route(
    (url) => url.pathname === `/api/v1/elections/${ELECTION}`,
    (route) => json(route, election)
  );
}

// ── The viewer ──

const PAGES = ['page-1.png', 'page-2.png'].map(
  (file) => `data:image/png;base64,${readFileSync(join(__dirname, 'pages', file)).toString('base64')}`
);

/** The rasterized pages' size, and the printed area's left and right edges, in their pixels. */
const PAGE_PX = { width: 1105, height: 1430, inkLeft: 92, inkRight: 1012 };

/** Where each part of the document starts, as [page, y in the page's pixels]. */
const PARTS = {
  turnout: [0, 290],
  results: [0, 585],
  paper: [1, 140],
  integrity: [1, 380],
  sign: [1, 600],
} as const;

/**
 * Open the file the way a phone's PDF viewer would, zoomed so the printed
 * area fills the screen's width, over the app.
 */
async function openViewer(page: Page) {
  await page.evaluate(
    ({ pages, px, file }) => {
      const bar = 48;
      // The root's stable scrollbar gutter (index.css) is painted outside
      // anything fixed, so it would sit beside the viewer as a pale strip and
      // take its width. The viewer covers the app; nothing under it scrolls.
      document.documentElement.style.overflow = 'hidden';
      document.documentElement.style.scrollbarGutter = 'auto';
      const zoom = document.documentElement.clientWidth / ((px.inkRight - px.inkLeft) / px.width);
      const height = (zoom * px.height) / px.width;
      const shell = document.createElement('div');
      shell.id = 'video-pdf-viewer';
      shell.style.cssText =
        'position:fixed;inset:0;z-index:2147483000;background:#3c4043;display:flex;flex-direction:column;' +
        'opacity:0;transition:opacity .3s ease-out;font-family:Inter,"DejaVu Sans",system-ui,sans-serif';
      const top = document.createElement('div');
      top.style.cssText =
        `height:${bar}px;flex:0 0 ${bar}px;background:#202124;color:#e8eaed;display:flex;align-items:center;` +
        'gap:12px;padding:0 14px;box-shadow:0 1px 4px rgba(0,0,0,.5);font-size:14px';
      const name = document.createElement('span');
      name.textContent = file;
      name.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
      const count = document.createElement('span');
      count.id = 'video-pdf-page';
      count.textContent = `1 / ${pages.length}`;
      count.style.cssText = 'flex:0 0 auto;background:#3c4043;border-radius:12px;padding:3px 10px;font-size:13px';
      top.append(name, count);
      const scroller = document.createElement('div');
      scroller.id = 'video-pdf-scroll';
      // No scrollbar: a phone's overlays the page, and a desktop one would take
      // the zoom's last 15px. Positioned, so a page's offsetTop is measured from here.
      scroller.style.cssText =
        'position:relative;flex:1;overflow-y:auto;overflow-x:hidden;scrollbar-width:none;padding:8px 0 50vh';
      pages.forEach((src, i) => {
        const sheet = document.createElement('div');
        sheet.style.cssText = `width:100%;height:${height}px;overflow:hidden;background:#fff;margin-bottom:8px`;
        const img = document.createElement('img');
        img.src = src;
        img.alt = `Page ${i + 1}`;
        // The app's base styles cap an image at its box's width; a zoomed page is wider.
        img.style.cssText = `display:block;max-width:none;width:${zoom}px;height:${height}px;margin-left:${(-zoom * px.inkLeft) / px.width}px`;
        sheet.appendChild(img);
        scroller.appendChild(sheet);
      });
      scroller.addEventListener('scroll', () => {
        const at = Math.min(
          pages.length,
          Math.floor((scroller.scrollTop + scroller.clientHeight / 2) / (height + 8)) + 1
        );
        count.textContent = `${at} / ${pages.length}`;
      });
      shell.append(top, scroller);
      document.body.appendChild(shell);
      requestAnimationFrame(() => {
        shell.style.opacity = '1';
      });
    },
    { pages: PAGES, px: PAGE_PX, file: FILE }
  );
  await page
    .locator('#video-pdf-viewer img')
    .nth(PAGES.length - 1)
    .waitFor();
  await page.waitForFunction(() =>
    [...document.querySelectorAll<HTMLImageElement>('#video-pdf-viewer img')].every((img) => img.complete)
  );
  await page.waitForTimeout(400);
}

/** Smooth-scroll the viewer until a part of the document sits just under the bar. */
async function scrollTo(page: Page, [index, y]: readonly [number, number]) {
  await page.evaluate(
    ({ index, y, px }) => {
      const scroller = document.getElementById('video-pdf-scroll');
      const sheet = scroller?.children[index];
      if (!(scroller && sheet instanceof HTMLElement)) throw new Error('no viewer page');
      const scale = sheet.clientHeight / px.height;
      const target = Math.min(sheet.offsetTop + y * scale - 8, scroller.scrollHeight - scroller.clientHeight);
      scroller.scrollTo({ top: target, behavior: 'smooth' });
    },
    { index, y, px: PAGE_PX }
  );
  await page.waitForTimeout(1200);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12q-certified-results', async ({ page }) => {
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
  await page.clock.setFixedTime(MORNING);
  await signIn(page, {
    permissions: [...TEST_USER.permissions, 'elections.view', 'elections.manage'],
  });
  await mockElection(page);
  await page.goto(`/elections/${ELECTION}`);
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const main = page.getByRole('main');
  const certified = seen(main.getByRole('button', { name: 'Certified Results (PDF)', exact: true }));
  await expect(seen(main.getByTestId('dashboard-voted'))).toHaveText(`${VOTERS} / ${ELIGIBLE}`);
  await certified.waitFor();
  /** Nothing on screen carries the dev server's address. */
  const devOrigin = new URL(page.url()).origin;
  await expect(page.locator('body')).not.toContainText(devOrigin);
  // The count, the close time and the button, between the header and the tab bar.
  const closedLine = seen(main.getByText(/^Closed /));
  await centre(page, closedLine);

  await recordShots(page, '12q-certified-results', async (shot) => {
    await shot('hook', async () => {
      await expect(closedLine).toBeInViewport();
      await expect(certified).toBeInViewport();
      await page.waitForTimeout(500);
    });

    await shot('download', async () => {
      await page.waitForTimeout(1500);
      const [download] = await Promise.all([page.waitForEvent('download'), tap(page, certified)]);
      expect(download.suggestedFilename()).toBe(FILE);
      expect(certifiedReads).toBe(1);
      await page.waitForTimeout(1200);
      await openViewer(page);
    });

    await shot('letterhead', async () => {
      await page.waitForTimeout(300);
    });
    await shot('turnout', () => scrollTo(page, PARTS.turnout));
    await shot('results', () => scrollTo(page, PARTS.results));
    await shot('paper', async () => {
      await scrollTo(page, PARTS.paper);
      await expect(page.locator('#video-pdf-page')).toHaveText(`2 / ${PAGES.length}`);
    });
    await shot('integrity', () => scrollTo(page, PARTS.integrity));
    await shot('sign', () => scrollTo(page, PARTS.sign));
    await shot('close', async () => {
      await page.waitForTimeout(300);
    });
  });

  // One certified download, and nothing on screen carries the dev server's address.
  expect(certifiedReads).toBe(1);
  await expect(page.locator('body')).not.toContainText(devOrigin);
});
