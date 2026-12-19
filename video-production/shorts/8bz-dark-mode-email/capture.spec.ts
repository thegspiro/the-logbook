import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, VIDEO_ROOT, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import {
  REMINDER,
  SECRETARY_PERMISSIONS,
  mock,
  renderPreview,
  templates,
  type PreviewBody,
} from '../../guides/07-secretary-08-email-templates/templates';

/**
 * Short 8BZ — "Your Emails Follow Dark Mode", on a phone, in Communications →
 * Email Templates.
 *
 * The Footers tab opens with the Light and dark mode card, on the server's
 * default (Follow the reader's device). Event Reminder's preview is switched
 * to Dark and back to Light. Always light is picked: it saves at once
 * (asserted: one PUT {appearance: "light"}, the "Email appearance saved"
 * toast), and the preview, rendered again, has no Light / Dark switch.
 *
 * Templates, footers, officers and members come from guide 07's mock. The
 * preview reuses its renderer for the body and wraps it in the backend's own
 * document: build_email_document and apply_email_appearance from
 * app/services/email_theme.py, run once below, so the dark stylesheet and the
 * colour-scheme declaration are exactly what the server sends for each
 * choice. (The server also inlines the stylesheet; the iframe renders the
 * <style> block the same.) Every GET under /email-templates reaching the
 * signIn fixtures is recorded and fails the capture.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const SUBJECT = '@@SUBJECT@@';
const BODY = '@@BODY@@';

/** The backend's document shell for each appearance, with placeholders for subject and body. */
function documents(): Record<'auto' | 'light', string> {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const theme = join(VIDEO_ROOT, '..', 'backend', 'app', 'services', 'email_theme.py');
  // Loaded by path: email_theme is standard-library only, and importing it
  // through the app package would pull in the whole backend.
  const script = [
    'import importlib.util, json, sys',
    'spec = importlib.util.spec_from_file_location("email_theme", sys.argv[1])',
    'theme = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(theme)',
    `doc = theme.build_email_document(${JSON.stringify(SUBJECT)}, ${JSON.stringify(BODY)})`,
    'print(json.dumps({a: theme.apply_email_appearance(doc, a) for a in theme.EMAIL_APPEARANCES}))',
  ].join('\n');
  const run = spawnSync(python, ['-I', '-c', script, theme], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`email_theme.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Record<'auto' | 'light', string>;
}

const state = {
  appearance: 'auto' as 'auto' | 'light',
  puts: [] as unknown[],
  previews: [] as string[],
  unmocked: new Set<string>(),
};

async function mockAppearance(page: Page) {
  const docs = documents();
  expect(docs.auto).toContain('prefers-color-scheme: dark');
  expect(docs.light).not.toContain('prefers-color-scheme');

  // Registered first, so it is consulted last: whatever guide 07's handler
  // and the routes below pass on under /email-templates is recorded here.
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/email-templates'),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') state.unmocked.add(new URL(req.url()).pathname);
      return route.fallback();
    }
  );
  await mock(page);
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/email-templates/appearance', (route) => {
    const req = route.request();
    if (req.method() === 'PUT') {
      const body = req.postDataJSON() as { appearance: 'auto' | 'light' };
      state.puts.push(body);
      state.appearance = body.appearance;
    }
    return json(route, { appearance: state.appearance });
  });
  await page.route('**/api/v1/email-templates/*/preview', (route) => {
    const req = route.request();
    const id = new URL(req.url()).pathname.split('/').slice(-2)[0] ?? '';
    const target = templates.find((t) => t.id === id);
    if (!target || req.method() !== 'POST') return route.fallback();
    state.previews.push(`${id}:${state.appearance}`);
    const rendered = renderPreview(target, req.postDataJSON() as PreviewBody);
    const body = /<body>([\s\S]*)<\/body>/.exec(rendered.html_body)?.[1] ?? '';
    const escaped = rendered.subject.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return json(route, {
      ...rendered,
      html_body: docs[state.appearance].replace(SUBJECT, escaped).replace(BODY, body),
    });
  });
}

const seen = (l: Locator) => l.locator('visible=true').first();

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8bz-dark-mode-email', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  await prepare(page);
  await signIn(page, { permissions: [...SECRETARY_PERMISSIONS, 'settings.manage'] });
  await mockAppearance(page);

  await page.goto(`/communications/email-templates?tab=templates&template=${REMINDER.template_type}`);
  const main = page.getByRole('main');
  await main.locator('#template-html').waitFor();
  await expect(main.locator('#template-html')).toHaveValue(REMINDER.html_body);
  await settle(page);
  await page.evaluate(() => window.scrollTo({ top: 0 }));

  const tab = (name: string) => seen(main.getByRole('button', { name, exact: true }));
  const card = main.locator('section[aria-labelledby="email-appearance-heading"]');
  const follow = card.getByRole('radio', { name: /^Follow the reader's device/ });
  const always = card.getByRole('radio', { name: /^Always light/ });
  const email = page.frameLocator('iframe[title="Email template preview"]');
  const switcher = main.getByRole('group', { name: 'Preview appearance' });

  const openPreview = async () => {
    await tap(page, tab('Templates'));
    await main.locator('#template-html').waitFor({ state: 'attached' });
    await tap(page, tab('Preview'));
    await email.getByText('Monthly Business Meeting').first().waitFor();
  };
  /** The email's background, as the iframe paints it. */
  const paper = () => email.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor);

  await recordShots(page, '8bz-dark-mode-email', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      await centre(page, tab('Footers'));
      await tap(page, tab('Footers'));
      await card.waitFor();
      await expect(follow).toBeChecked();
      await page.waitForTimeout(400);
      await centre(page, card.getByRole('heading', { name: 'Light and dark mode' }));
    });

    await shot('choices', async () => {
      await page.waitForTimeout(800);
      await centre(page, always);
      await expect(follow).toBeChecked();
      await expect(always).not.toBeChecked();
    });

    await shot('preview', async () => {
      await openPreview();
      await centre(page, switcher);
      await expect(switcher.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
      await page.waitForTimeout(600);
      await tap(page, switcher.getByRole('button', { name: 'Dark' }));
      await expect.poll(paper).toBe('rgb(18, 20, 23)');
      // Bring more of the dark email up; the tap on Light scrolls back.
      await page.waitForTimeout(500);
      await page.evaluate(() => window.scrollBy({ top: 240, behavior: 'smooth' }));
      await page.waitForTimeout(1900);
      await tap(page, switcher.getByRole('button', { name: 'Light' }));
      await expect.poll(paper).toBe('rgb(238, 240, 243)');
    });

    await shot('gmail', async () => {
      await tap(page, tab('Footers'));
      await card.waitFor();
      await centre(page, card.getByText(/recolour mail themselves/));
    });

    await shot('light', async () => {
      await centre(page, always);
      const before = state.previews.length;
      await tap(page, always);
      await expect(page.getByText('Email appearance saved')).toBeVisible();
      expect(state.puts).toEqual([{ appearance: 'light' }]);
      await expect(always).toBeChecked();
      // The save renders the open template's preview again, from here on the
      // Footers tab, so nothing needs refreshing once the pane is reopened.
      await expect.poll(() => state.previews.length).toBeGreaterThan(before);
      expect(state.previews.at(-1)).toBe(`${REMINDER.id}:light`);
    });

    await shot('noswitch', async () => {
      await openPreview();
      await expect(switcher).toHaveCount(0);
      expect(state.previews.at(-1)).toBe(`${REMINDER.id}:light`);
    });
  });

  expect(state.puts).toEqual([{ appearance: 'light' }]);
  expect([...state.unmocked]).toEqual([]);
});
