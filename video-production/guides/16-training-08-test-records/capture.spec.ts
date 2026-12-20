import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, decoyOrigin, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { MEMBER, PERMISSIONS, RECORDS_URL, ROWS, SCREEN, SEARCH, day, filedOn, mock, state } from './records';

/**
 * Training Officer Part 2, Chapter 2 — "Test Records", on a landscape tablet.
 *
 * Skills Test Records (SkillsTestingTestRecordsTab) holds thirty-six tests,
 * thirty-two of them inside the default window. The tab opens on the last
 * 365 days (asserted on the date fields and on the first GET /tests, which
 * also asks for page one, 25 rows). Next page asks for offset 25. A search
 * for a member's surname is sent to the server as `search` and the list
 * narrows to his tests; the status filter's Needs Validation sends
 * `pending_validation=true` and shows the one waiting on an officer.
 *
 * Back on All Statuses, the start date is moved eighteen months back: Export
 * becomes a disabled button labelled with the reason, and the same reason
 * shows under the dates. Moved back to 365 days, Export is a link again, and
 * following it downloads `skill_tests_criteria.csv`; the request is asserted
 * to carry detail=criteria, the search and both dates, and no status, the
 * filters the list was showing.
 *
 * Followed as the app runs it: EXPORT_MAX_SPAN_DAYS (366) in the tab and in
 * `export_tests_csv`, which refuses a request with no range or a longer one;
 * the search matches template, candidate or examiner name in
 * `_apply_test_filters`. Every name is invented.
 */

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

const YEAR_AGO = day(-365);
const TODAY = day(0);
const TOO_FAR = day(-548);
const BLOCKED = 'An export can cover at most a year — narrow the date range';

test('capture 16-training-08-test-records', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await decoyOrigin(page);
  await signIn(page, { permissions: PERMISSIONS });
  // Let the sign-in page's own requests finish on the fixtures, so none lands
  // on the catch-all while this guide's routes are still being registered.
  await page.waitForLoadState('networkidle');
  await mock(page);
  await page.goto(RECORDS_URL);

  const main = page.getByRole('main');
  const panel = main.getByRole('tabpanel', { name: 'Skills Test Records' });
  const rows = panel.locator('div.card[role="group"]');
  const start = main.getByLabel('Start date');
  const end = main.getByLabel('End date');
  const search = main.getByRole('textbox', { name: 'Search tests...' });
  const status = main.getByRole('combobox', { name: 'Filter by status' });
  const exportLink = main.getByRole('link', { name: 'Export' });
  const exportBlocked = main.getByRole('button', { name: `Export unavailable: ${BLOCKED}` });
  const inWindow = ROWS.filter((r) => filedOn(r) >= YEAR_AGO && filedOn(r) <= TODAY).length;
  const theirs = ROWS.filter((r) => r.candidate_name === MEMBER);

  await expect(rows).toHaveCount(25, { timeout: 15_000 });
  await settle(page);
  await expect(start).toHaveValue(YEAR_AGO);
  await expect(end).toHaveValue(TODAY);
  const first = state.lists.at(-1);
  expect(first?.get('date_from')).toBe(YEAR_AGO);
  expect(first?.get('date_to')).toBe(TODAY);
  expect(first?.get('limit')).toBe('25');
  expect(first?.get('offset')).toBe('0');
  expect(inWindow).toBeGreaterThan(25);
  // The hub scrolls the open page's panel to the top; bring its tab back into
  // view, so the opening line can name where the records live.
  await centre(page, main.getByRole('tab', { name: 'Skills Test Records' }));

  await recordShots(page, '16-training-08-test-records', async (shot) => {
    await shot('intro', async () => {
      await page.waitForTimeout(3000);
      await centre(page, rows.nth(3));
    });
    await shot('page', async () => {
      const next = main.getByRole('button', { name: /next page/i });
      await centre(page, next);
      await tap(page, next);
      await expect.poll(() => state.lists.at(-1)?.get('offset')).toBe('25');
      await expect(rows).toHaveCount(inWindow - 25);
      await settle(page);
      await centre(page, rows.first());
    });
    await shot('search', async () => {
      await centre(page, search);
      await tap(page, search);
      await search.pressSequentially(SEARCH, { delay: 120 });
      await expect.poll(() => state.lists.at(-1)?.get('search')).toBe(SEARCH);
      expect(state.lists.at(-1)?.get('offset')).toBe('0');
      await expect(rows.first()).toContainText(`Candidate: ${MEMBER}`);
      await settle(page);
    });
    await shot('pending', async () => {
      await choose(page, status, 'pending_validation');
      await expect.poll(() => state.lists.at(-1)?.get('pending_validation')).toBe('true');
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText('Needs validation');
      await settle(page);
    });
    await shot('range', async () => {
      await choose(page, status, '');
      await expect.poll(() => state.lists.at(-1)?.get('pending_validation')).toBeNull();
      await centre(page, start);
      await expect(exportLink).toBeVisible();
    });
    await shot('widen', async () => {
      await tap(page, start);
      await start.fill(TOO_FAR);
      await expect(exportBlocked).toBeVisible();
      await expect(exportBlocked).toBeDisabled();
      await expect(main.getByText(`${BLOCKED}.`, { exact: true })).toBeVisible();
      await page.waitForTimeout(600);
    });
    await shot('narrow', async () => {
      await tap(page, start);
      await start.fill(YEAR_AGO);
      await expect(exportLink).toBeVisible();
      await expect(main.getByText(`${BLOCKED}.`, { exact: true })).toHaveCount(0);
    });
    await shot('export', async () => {
      const download = page.waitForEvent('download');
      await tap(page, exportLink);
      expect((await download).suggestedFilename()).toBe('skill_tests_criteria.csv');
      const sent = state.exports.at(-1);
      expect(Object.fromEntries(sent ?? [])).toEqual({
        detail: 'criteria',
        search: SEARCH,
        date_from: YEAR_AGO,
        date_to: TODAY,
      });
      expect(theirs.length).toBeGreaterThan(1);
    });
    await shot('outro', async () => {
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await page.waitForTimeout(800);
    });
  });

  expect(state.exports).toHaveLength(1);
  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
