import { test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, centre, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';

/**
 * Short 8BA — "Vote on What Gets Done — the Idea Board".
 *
 * On a phone, as an ordinary member (not a reviewer): Suggestions → Ideas,
 * sorted Top. One vote cast on an open idea and taken back, then the Accepted
 * and Implemented filters, each card showing the reviewers' response.
 *
 * The mocks follow `SuggestionService.list_board`: `disposition=open` means
 * New or Under review, Top orders by votes, and an entry carries only the
 * published title and summary — no submitter. Vote and unvote return the
 * updated entry, as `/suggestions/board/{id}/vote` does.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const BOX = {
  id: 'box-station',
  name: 'Station & training ideas',
  description: 'Ideas for drills, the station and the trucks.',
  anonymityMode: 'allowed',
  followUpEnabled: true,
  publicBoardEnabled: true,
  intakeQuestions: [],
};

const published = (daysAgo: number) => zoneDay(-daysAgo).toISOString();

const ENTRIES = [
  {
    id: 'idea-night-drill',
    title: 'A monthly night drill',
    summary:
      'Run one drill a month after dark, so searches and ladder work are practised in the conditions we actually get called in.',
    disposition: 'accepted',
    publicResponse: 'Starting next month, on the second Tuesday. The Training Officer will put it on the calendar.',
    voteCount: 14,
    hasVoted: true,
    publishedAt: published(20),
  },
  {
    id: 'idea-rehab-cooler',
    title: 'A rehab cooler on every engine',
    summary: 'Keep water and electrolyte drinks on each engine, so rehab starts before the support unit arrives.',
    disposition: 'implemented',
    publicResponse: 'Done. Both engines carry a cooler; the restock list is on the bay door.',
    voteCount: 11,
    hasVoted: false,
    publishedAt: published(34),
  },
  {
    id: 'idea-hose-testing',
    title: 'Sign up for hose testing online',
    summary:
      'Put the annual hose testing days on the calendar with sign-up slots, instead of a sheet on the clipboard.',
    disposition: 'under_review',
    publicResponse: null,
    voteCount: 6,
    hasVoted: false,
    publishedAt: published(6),
  },
  {
    id: 'idea-dryer',
    title: 'A second turnout gear dryer',
    summary: 'One dryer means gear is still wet when the next call comes in after a long fire.',
    disposition: 'new',
    publicResponse: null,
    voteCount: 3,
    hasVoted: false,
    publishedAt: published(2),
  },
].map((entry) => ({ ...entry, boxId: BOX.id, boxName: BOX.name }));

const OPEN = new Set(['new', 'under_review']);

async function mockSuggestions(page: Page) {
  await page.route('**/api/v1/suggestions/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^.*\/api\/v1\/suggestions/, '');
    const method = route.request().method();
    if (path === '/boxes') return json(route, [BOX]);
    if (path === '/review/summary') return json(route, { isReviewer: false, openCount: 0, boxes: [] });
    if (path === '/mine') return json(route, []);
    if (path.startsWith('/pick-options')) return json(route, []);
    if (path === '/board') {
      const disposition = url.searchParams.get('disposition') ?? '';
      const items = ENTRIES.filter((e) =>
        !disposition ? true : disposition === 'open' ? OPEN.has(e.disposition) : e.disposition === disposition
      );
      return json(route, { items, total: items.length });
    }
    const vote = /^\/board\/([^/]+)\/vote$/.exec(path);
    if (vote) {
      const entry = ENTRIES.find((e) => e.id === vote[1]);
      if (!entry) return json(route, { detail: 'Not found' }, 404);
      const casting = method === 'POST';
      if (casting !== entry.hasVoted) {
        entry.hasVoted = casting;
        entry.voteCount += casting ? 1 : -1;
      }
      return json(route, entry);
    }
    return json(route, { detail: 'Not mocked' }, 404);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE });

test('capture 8ba-idea-board', async ({ page }) => {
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
  await signIn(page, { permissions: [] });
  await mockSuggestions(page);
  await page.goto('/suggestions');
  await settle(page);

  const ideasTab = page.getByRole('tab', { name: /Ideas|Idea board/ });
  const hoseVote = () => page.getByRole('button', { name: /Sign up for hose testing online/ });

  await recordShots(page, '8ba-idea-board', async (shot) => {
    await shot('hook', async () => {
      await ideasTab.waitFor();
      await page.waitForTimeout(1500);
      await tap(page, ideasTab);
      await page.getByRole('heading', { name: 'A monthly night drill' }).waitFor();
      await page.waitForTimeout(800);
    });
    await shot('vote', async () => {
      await centre(page, hoseVote());
      await tap(page, hoseVote());
      await page
        .getByRole('button', { name: 'Remove your vote for Sign up for hose testing online, 7 votes' })
        .waitFor();
    });
    await shot('unvote', async () => {
      await page.waitForTimeout(500);
      await tap(page, hoseVote());
      await page.getByRole('button', { name: 'Vote for Sign up for hose testing online, 6 votes' }).waitFor();
    });
    await shot('status', async () => {
      const status = page.getByRole('group', { name: 'Status' });
      await centre(page, status);
      await tap(page, status.getByRole('button', { name: 'Accepted' }));
      await page.getByText('Starting next month, on the second Tuesday.', { exact: false }).waitFor();
      await page.waitForTimeout(1500);
      await tap(page, status.getByRole('button', { name: 'Implemented' }));
      await page.getByText('Both engines carry a cooler', { exact: false }).waitFor();
    });
    await shot('nobody', async () => {
      await page.waitForTimeout(400);
      await tap(page, page.getByRole('group', { name: 'Status' }).getByRole('button', { name: 'All' }));
      await page.getByRole('heading', { name: 'A second turnout gear dryer' }).waitFor();
      await page.waitForTimeout(400);
    });
  });
});
