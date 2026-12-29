import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { LIBRARY, MODULE_CONFIG, PERMISSIONS, SUMMARY, TRAUMA_ITEM } from '../15-skills-01-sheet/skills';
import { OFFICER_ID, SELF_REFUSAL, listRow, queue, type Test } from './queue';

/**
 * Skills Testing, Chapter 3.5 — "The Officer's Signature", on a landscape
 * tablet.
 *
 * A training officer opens the Needs Validation tile, which lands on Test
 * Records filtered to three member-run evaluations. John Smith's is read and
 * accepted (asserted). Kara Smithers's is voided with a reason (asserted),
 * after the officer reads that she is not shown it. The officer's own test,
 * examined by a peer, offers no accept, send-back or void, in the queue or on
 * its scorecard; the mock still answers with the backend's refusal, and the
 * capture asserts nothing reached it. Every name and number is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const QUEUE_URL = '/training/admin?page=skills-testing&tab=tests&status=pending_validation';
const VOID_REASON = 'Timer started late, so the bleeding control time cannot be trusted.';

const state = {
  tests: queue(),
  validated: [] as string[],
  voided: [] as { id: string; reason: unknown }[],
  refused: 0,
};

const find = (id: string): Test | undefined => state.tests.find((t) => t.id === id);

async function mockTesting(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.slice(base.length);
      if (path === '/summary') {
        return json(route, { ...SUMMARY, pending_validation: state.tests.filter((t) => t.pending_validation).length });
      }
      if (path === '/templates') return json(route, [TRAUMA_ITEM, ...LIBRARY]);
      if (path === '/tests') {
        const rows = url.searchParams.get('pending_validation')
          ? state.tests.filter((t) => t.pending_validation)
          : state.tests;
        return json(route, { items: rows.map(listRow), total: rows.length });
      }
      const match = /^\/tests\/([^/]+)(?:\/(\w+))?$/.exec(path);
      const current = match ? find(match[1] ?? '') : undefined;
      if (match && current) {
        const action = match[2];
        if (action === 'viewers') return json(route, []);
        if (action === 'validate' && request.method() === 'POST') {
          if (current.candidate_id === OFFICER_ID) {
            state.refused += 1;
            return json(route, { detail: SELF_REFUSAL }, 400);
          }
          state.validated.push(current.id);
          Object.assign(current, {
            pending_validation: false,
            validated_at: '2027-03-10T16:20:00Z',
            validated_by_name: 'Alex Tester',
            version: current.version + 1,
          });
          return json(route, current);
        }
        if (action === 'void' && request.method() === 'POST') {
          const body = request.postDataJSON() as { reason?: unknown };
          state.voided.push({ id: current.id, reason: body.reason });
          Object.assign(current, {
            status: 'voided',
            pending_validation: false,
            voided_at: '2027-03-10T16:24:00Z',
            voided_by_name: 'Alex Tester',
            void_reason: body.reason,
            version: current.version + 1,
          });
          return json(route, current);
        }
        if (!action) return json(route, current);
      }
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15-skills-03-validate', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mockTesting(page);
  await page.goto('/training/admin?page=skills-testing&tab=templates');
  await settle(page);

  const main = page.getByRole('main');
  const tile = main.getByRole('button', { name: 'Needs Validation 3' });
  await tile.waitFor();
  const row = (who: string) => main.getByRole('group', { name: `${TRAUMA_ITEM.name}, ${who}` });
  const openRow = async (who: string) => {
    await tap(page, row(who).getByRole('button', { name: TRAUMA_ITEM.name }));
    await main.getByRole('heading', { name: `${TRAUMA_ITEM.name} result` }).waitFor();
    await settle(page);
  };
  // A reload's blank boot screen is not worth showing: the cut goes straight
  // from the scorecard to the refreshed queue.
  const backToQueue = () =>
    offCamera(async () => {
      await page.goto(QUEUE_URL);
      await row('Alex Tester').waitFor();
      await settle(page);
    });
  const banner = main.getByText("Awaiting a training officer's validation");
  const accept = main.getByRole('button', { name: 'Accept result' });
  const voidButton = main.getByRole('button', { name: 'Void result' });

  await recordShots(page, '15-skills-03-validate', async (shot) => {
    await shot('hook', async () => {
      await centre(page, tile);
    });
    await shot('tile', async () => {
      await page.waitForTimeout(800);
    });
    await shot('queue', async () => {
      await tap(page, tile);
      await page.waitForURL('**status=pending_validation**');
      await row('John Smith').waitFor();
      await settle(page);
      await centre(page, row('Kara Smithers'));
    });
    await shot('open', async () => {
      await openRow('John Smith');
      await centre(page, banner);
    });
    await shot('candidate', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('read', async () => {
      await centre(page, main.getByText('Controls major bleeding within 60 seconds'));
    });
    await shot('accept', async () => {
      await centre(page, accept);
      await tap(page, accept);
      await expect.poll(() => state.validated).toContain('t-jsmith');
      await main.getByText(/^Accepted .* by Alex Tester\./).waitFor();
    });
    await shot('counts', async () => {
      await centre(page, main.getByText(/^Accepted .* by Alex Tester\./));
    });
    await shot('officer', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('disagree', async () => {
      await backToQueue();
      await openRow('Kara Smithers');
      await centre(page, voidButton);
    });
    await shot('sendback', async () => {
      await centre(page, main.getByRole('button', { name: 'Send back to examiner' }));
    });
    await shot('void', async () => {
      await tap(page, voidButton);
      const dialog = page.getByRole('dialog', { name: 'Void test result' });
      await dialog.waitFor();
      await tap(page, dialog.getByLabel('Reason for voiding'));
      await page.keyboard.type(VOID_REASON, { delay: 25 });
    });
    await shot('hidden', async () => {
      await centre(
        page,
        page.getByRole('dialog').getByText(/Kara Smithers is told the test was voided, but is not shown this reason/)
      );
    });
    await shot('kept', async () => {
      const dialog = page.getByRole('dialog', { name: 'Void test result' });
      await tap(page, dialog.getByRole('button', { name: 'Void result' }));
      await expect.poll(() => state.voided.length).toBe(1);
      await main.getByText('Result withdrawn').waitFor();
      await settle(page);
      await centre(page, main.getByText('Result withdrawn'));
    });
    await shot('self', async () => {
      await backToQueue();
      await centre(page, row('Alex Tester').getByText('Another officer decides this one'));
    });
    await shot('own', async () => {
      await openRow('Alex Tester');
      await expect(accept).toHaveCount(0);
      await expect(voidButton).toHaveCount(0);
      await centre(page, main.getByText(/^This is your own result\./));
    });
    await shot('why', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('housekeeping', async () => {
      await page.waitForTimeout(800);
    });
    await shot('history', async () => {
      await page.waitForTimeout(800);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });

  expect(state.validated).toEqual(['t-jsmith']);
  expect(state.voided).toEqual([{ id: 't-ksmithers', reason: VOID_REASON }]);
  expect(state.refused).toBe(0);
  expect(find('t-self')?.pending_validation).toBe(true);
});
