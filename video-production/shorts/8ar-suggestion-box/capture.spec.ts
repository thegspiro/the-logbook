import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';

/**
 * Short 8AR — "A Suggestion Box Nobody Can Trace".
 *
 * On a phone, as an ordinary member: More → Suggestions, the Submit tab. The
 * seeded Compliance box (`COMPLIANCE_BOX_NAME` in suggestion_service.py,
 * anonymity allowed, follow-up on), a title and details, Submit anonymously
 * ticked — which shows the screenshot note — a screenshot attached, and
 * Submit anonymously. The receipt carries a follow-up key; Copy.
 *
 * The key is a demo string, plainly labelled as one, and the submission POST
 * is mocked: nothing is sent and no real key exists.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const BOXES = [
  {
    id: 'box-compliance',
    name: 'Compliance',
    description:
      'Report a compliance concern: a policy, safety, training-record or regulatory issue. Reviewed by the Compliance Officer.',
    anonymityMode: 'allowed',
    followUpEnabled: true,
    publicBoardEnabled: false,
    intakeQuestions: [],
  },
  {
    id: 'box-station',
    name: 'Station & training ideas',
    description: 'Ideas for drills, the station and the trucks.',
    anonymityMode: 'allowed',
    followUpEnabled: true,
    publicBoardEnabled: false,
    intakeQuestions: [],
  },
  {
    id: 'box-chief',
    name: "Chief's open door",
    description: 'Straight to the Fire Chief.',
    anonymityMode: 'disabled',
    followUpEnabled: true,
    publicBoardEnabled: false,
    intakeQuestions: [],
  },
];

const DEMO_KEY = 'DEMO-KEY-not-a-real-key-x7Qm2LpV9tRk4NwB8c';

let submitted = false;

async function mockSuggestions(page: Page) {
  await page.route('**/api/v1/suggestions/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1\/suggestions/, '');
    const method = route.request().method();
    if (path === '/boxes') return json(route, BOXES);
    if (path === '/review/summary') return json(route, { isReviewer: false, openCount: 0, boxes: [] });
    if (path === '/mine') return json(route, []);
    if (path.startsWith('/pick-options')) return json(route, []);
    if (method === 'POST' && path === '/boxes/box-compliance/submissions') {
      submitted = true;
      return json(route, { id: null, isAnonymous: true, followUpKey: DEMO_KEY, boxName: 'Compliance' }, 201);
    }
    return json(route, { detail: 'Not mocked' }, 404);
  });
}

/** A plain screenshot-sized PNG: a title bar and a few list rows. */
async function screenshotPng(page: Page): Promise<Buffer> {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 390;
    canvas.height = 300;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 390, 300);
    ctx.fillStyle = '#991b1b';
    ctx.fillRect(0, 0, 390, 44);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText('SCBA fit tests', 16, 28);
    ctx.fillStyle = '#334155';
    ctx.font = '15px sans-serif';
    ['B shift: 6 overdue', 'Last test: 14 months ago', 'Next scheduled: none'].forEach((row, i) =>
      ctx.fillText(row, 16, 90 + i * 40)
    );
    return canvas.toDataURL('image/png');
  });
  return Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE });

test('capture 8ar-suggestion-box', async ({ page, context }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await prepare(page);
  await signIn(page, { permissions: [] });
  await mockSuggestions(page);
  await page.goto('/dashboard');
  await settle(page);
  const png = await screenshotPng(page);

  const menu = page.getByRole('navigation', { name: 'Side navigation' });
  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const keyPanel = page.getByRole('status').filter({ hasText: 'Save your follow-up key' });

  await recordShots(page, '8ar-suggestion-box', async (shot) => {
    await shot('hook', async () => {
      await tap(page, seen(page.getByRole('button', { name: /^More/ })));
      const suggestions = seen(menuEntry(menu, { name: 'Suggestions', exact: true }));
      await suggestions.waitFor();
      await suggestions.scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      await tap(page, suggestions);
      const box = page.getByRole('combobox', { name: /Suggestion box/ });
      await box.waitFor();
      await page.waitForTimeout(1500);
      await box.selectOption('box-compliance');
      await page.getByText('Reviewed by the Compliance Officer.').first().waitFor();
    });
    await shot('anonymous', async () => {
      const anonymous = page.getByRole('checkbox', { name: /Submit anonymously/ });
      await centre(page, anonymous);
      await tap(page, anonymous);
      if (!(await anonymous.isChecked())) await anonymous.check();
      await page.waitForTimeout(400);
      const title = page.getByRole('textbox', { name: /^Title/ });
      await centre(page, title);
      await title.pressSequentially('SCBA fit tests overdue on B shift', { delay: 35 });
      const details = page.getByRole('textbox', { name: /^Details/ });
      await details.pressSequentially('Six of us have not had a fit test in over a year, and none is scheduled.', {
        delay: 25,
      });
    });
    await shot('metadata', async () => {
      await page
        .locator('input[type="file"]')
        .setInputFiles({ name: 'scba-fit-tests.png', mimeType: 'image/png', buffer: png });
      await centre(page, page.getByText('Image metadata (such as location and device) is removed.', { exact: false }));
    });
    await shot('picture', async () => {
      await page.waitForTimeout(500);
    });
    await shot('key', async () => {
      const send = page.getByRole('button', { name: 'Submit anonymously', exact: true });
      await centre(page, send);
      await tap(page, send);
      await keyPanel.waitFor();
      if (!submitted) throw new Error('the submission was not sent');
      await centre(page, keyPanel);
      await page.waitForTimeout(1800);
      await tap(page, keyPanel.getByRole('button', { name: 'Copy' }));
      await page.getByText('Key copied').waitFor();
    });
    await shot('reviewers', async () => {
      await page.waitForTimeout(600);
    });
  });
});
