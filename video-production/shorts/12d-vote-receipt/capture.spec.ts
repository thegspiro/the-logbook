import { test, type Locator, type Page, type Route } from '@playwright/test';

import { mockApi } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 12D — "Your Vote Receipt: Proof Without Exposure".
 *
 * On a phone, from a ballot email's link (the token is made up and the page
 * is served locally): Captain and Lieutenant picked, Submit Ballot, Cast
 * Ballot in the confirmation (`POST /elections/ballot/vote/bulk`, asserted to
 * carry both choices). The submitted page lists one receipt per vote; the
 * first is pasted into "Verify a vote receipt"
 * (`POST /elections/{id}/verify-receipt`, asserted), which reports it counted,
 * when, and for which position, using the backend's own wording.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const TOKEN = '0123456789abcdef0123456789abcdef';
const ELECTION = 'el-officers';
const RECEIPTS = [
  '9f2c4e7a1b8d3f6025e4c9a7b1d8e3f6a2c5b9e1d4f7a0c3e6b9d2f5a8c1e4b7',
  '4d1a7c3e9b2f5d8a0c6e3b9f2a5d8c1e7b4a0d3f6c9e2b5a8d1f4c7e0a3b6d9f',
];

let cast: { token: string; votes: { ballot_item_id: string; choice: string }[] } | null = null;
let verified: string | null = null;
let votedAt = '';

const item = (id: string, position: string) => ({
  id,
  type: 'officer_election',
  title: position,
  position,
  vote_type: 'candidate_selection',
  eligible_voter_types: ['all'],
});

const candidate = (id: string, name: string, position: string, order: number) => ({
  id,
  election_id: ELECTION,
  name,
  position,
  nomination_date: '2026-11-20T12:00:00Z',
  accepted: true,
  is_write_in: false,
  display_order: order,
  created_at: '2026-11-20T12:00:00Z',
  updated_at: '2026-11-20T12:00:00Z',
});

const ballot = {
  election: {
    id: ELECTION,
    title: '2027 Line Officer Election',
    election_type: 'officer',
    start_date: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    end_date: new Date(Date.now() + 22 * 3_600_000).toISOString(),
    status: 'open',
    allow_write_ins: false,
    voting_method: 'simple_majority',
    max_votes_per_position: 1,
    ballot_items: [item('item-captain', 'Captain'), item('item-lieutenant', 'Lieutenant')],
  },
  candidates: [
    candidate('c-sam', 'Sam Ortiz', 'Captain', 1),
    candidate('c-dana', 'Dana Whitfield', 'Captain', 2),
    candidate('c-priya', 'Priya Natarajan', 'Lieutenant', 3),
    candidate('c-marco', 'Marco Reyes', 'Lieutenant', 4),
  ],
};

async function mockBallot(page: Page) {
  await page.route('**/api/v1/elections/ballot/lookup', (route) => json(route, ballot));
  await page.route('**/api/v1/elections/ballot/vote/bulk', (route) => {
    cast = route.request().postDataJSON() as typeof cast;
    votedAt = new Date().toISOString();
    return json(route, {
      success: true,
      votes_cast: 2,
      abstentions: 0,
      message: 'Vote recorded',
      receipt_hashes: RECEIPTS,
    });
  });
  await page.route(`**/api/v1/elections/${ELECTION}/verify-receipt`, (route) => {
    verified = (route.request().postDataJSON() as { receipt: string }).receipt;
    // As the endpoint answers a counted vote: no candidate, only the office.
    return json(route, {
      verified: true,
      counted: true,
      voided: false,
      message: 'Your vote has been recorded and is counted',
      voted_at: votedAt,
      position: 'Captain',
    });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12d-vote-receipt', async ({ page }) => {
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
  await mockApi(page);
  await mockBallot(page);
  await page.goto(`/ballot#token=${TOKEN}`);
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const choose = async (name: string) => {
    const option = seen(page.getByRole('radio', { name }));
    await centre(page, option);
    await tap(page, option);
    await page.waitForTimeout(400);
  };

  await recordShots(page, '12d-vote-receipt', async (shot) => {
    await shot('hook', async () => {
      await seen(page.getByRole('heading', { name: '2027 Line Officer Election' })).waitFor();
      await page.waitForTimeout(800);
      await choose('Sam Ortiz');
      await choose('Priya Natarajan');
      const submit = seen(page.getByRole('button', { name: 'Submit Ballot' }));
      await centre(page, submit);
      await tap(page, submit);
      await page.getByRole('dialog', { name: 'Confirm Your Ballot' }).waitFor();
    });
    await shot('receipts', async () => {
      const dialog = page.getByRole('dialog', { name: 'Confirm Your Ballot' });
      await tap(page, dialog.getByRole('button', { name: 'Cast Ballot' }));
      await seen(page.getByRole('heading', { name: 'Ballot Submitted' })).waitFor();
      const votes = JSON.stringify(cast?.votes ?? null);
      if (
        cast?.token !== TOKEN ||
        votes !==
          JSON.stringify([
            { ballot_item_id: 'item-captain', choice: 'c-sam' },
            { ballot_item_id: 'item-lieutenant', choice: 'c-priya' },
          ])
      )
        throw new Error(`the ballot was not cast as chosen: ${JSON.stringify(cast)}`);
      const first = seen(page.getByText(RECEIPTS[0]!, { exact: true }));
      await first.waitFor();
      await centre(page, first);
    });
    await shot('verify', async () => {
      const input = seen(page.getByRole('textbox', { name: 'Receipt' }));
      await centre(page, input);
      await tap(page, input);
      await input.fill(RECEIPTS[0]!);
      await page.waitForTimeout(600);
      await tap(page, seen(page.getByRole('button', { name: 'Verify' })));
      const status = seen(page.getByRole('status').filter({ hasText: 'Vote counted' }));
      await status.waitFor();
      if (verified !== RECEIPTS[0]) throw new Error(`the receipt was not sent: ${verified}`);
      await centre(page, status);
    });
    await shot('secret', async () => {
      // The answer names the office and the time, and nothing about the choice.
      await page.waitForTimeout(500);
      await centre(page, seen(page.getByText('Position: Captain')));
    });
  });
});
