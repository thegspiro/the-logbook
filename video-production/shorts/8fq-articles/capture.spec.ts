import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { DEV_SERVER, SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8FQ — "Write Your Department's History", on a phone, as the
 * department's historian (history.manage and history.publish; handbook 01,
 * "Articles").
 *
 * History › Articles lists two invented articles. **Write an article** is
 * filled in: a **Title**, the **Byline** left blank, a paragraph in the
 * first text block, an archive photo added below it with its own
 * **Caption**, one reference under **Sources**, and **Research notes
 * (Historian only)**. **Save as a draft** sends `POST /history/articles`,
 * and the capture asserts the whole body: the blank byline is left out (the
 * server then writes the writer's name, `HistoryArticleService.create`), the
 * text block's HTML, the photo block at full width, the reference and the
 * notes. The article's page that follows reads **Draft**, lists the photo
 * under **Sources** by itself (`archive_sources`), and has the **PDF** and
 * **Word** buttons at its head.
 *
 * The archive's photos are drawings served as SVG, not photographs. Every
 * GET the signIn fixtures' catch-all answers with `{}` is recorded and fails
 * the capture. Every name, place and newspaper is invented.
 */

const NOW = '2026-12-19T16:00:00Z';
const NEW_ID = 'art-mill-street';
const PERMISSIONS = ['history.view', 'history.manage', 'history.publish'];
const WRITER = `${TEST_USER.first_name} ${TEST_USER.last_name}`;

const TITLE = 'The Mill Street Fire of 1931';
const PARAGRAPH = 'In March 1931, the old woolen mill on Mill Street caught fire.';
const CAPTION = 'Engine 1 at work on Mill Street.';
const REFERENCE = 'Oakville Example Gazette, March 3, 1931';
const NOTES = 'Ask the family before naming the watchman.';

interface Photo {
  id: string;
  title: string;
  year: number;
  tint: string;
  shape: 'engine' | 'house' | 'crew';
}

const PHOTOS: Photo[] = [
  { id: 'med-pumper', title: 'Pumper at Mill Street, 1931', year: 1931, tint: '#b08d57', shape: 'engine' },
  { id: 'med-hose-house', title: 'Hose House No. 1, about 1920', year: 1920, tint: '#a3845a', shape: 'house' },
  { id: 'med-crew', title: 'The 1948 crew', year: 1948, tint: '#9c8462', shape: 'crew' },
];

const mediaSummary = (p: Photo) => ({
  id: p.id,
  kind: 'photo',
  title: p.title,
  taken_date: `${p.year}-01-01`,
  taken_date_precision: 'year',
  taken_date_circa: p.shape === 'house',
  duration_seconds: null,
  has_thumbnail: true,
  publication_level: 'public',
});

/** A sepia drawing standing in for an archive photo. */
function drawing(p: Photo): string {
  const figure = {
    engine:
      '<rect x="40" y="150" width="200" height="60" rx="6" fill="#4a3826"/><rect x="180" y="115" width="60" height="40" fill="#4a3826"/><rect x="70" y="128" width="90" height="16" fill="#5c4630"/><circle cx="80" cy="215" r="20" fill="#2f2418"/><circle cx="205" cy="215" r="20" fill="#2f2418"/>',
    house:
      '<polygon points="60,120 150,60 240,120" fill="#4a3826"/><rect x="75" y="120" width="150" height="110" fill="#5c4630"/><rect x="120" y="160" width="60" height="70" fill="#2f2418"/><rect x="138" y="80" width="24" height="24" fill="#2f2418"/>',
    crew: [60, 105, 150, 195, 240]
      .map(
        (x) =>
          `<circle cx="${x}" cy="120" r="16" fill="#4a3826"/><rect x="${x - 18}" y="138" width="36" height="80" rx="10" fill="#5c4630"/>`
      )
      .join(''),
  }[p.shape];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 260" width="600" height="520"><rect width="300" height="260" fill="${p.tint}"/><rect x="8" y="8" width="284" height="244" fill="none" stroke="#e8dcc4" stroke-width="3"/>${figure}<rect y="232" width="300" height="28" fill="#000" opacity="0.12"/></svg>`;
}

const ARTICLES = [
  {
    id: 'art-hose-house',
    title: 'Hose House No. 1: The First Fifty Years',
    subtitle: null,
    byline: 'Ruth Example',
    summary: 'How a volunteer hose company on Example Street became the department’s first station.',
    cover: mediaSummary(PHOTOS[1] as Photo),
    publication_level: 'members',
    updated_at: '2026-12-02T15:00:00Z',
  },
  {
    id: 'art-chief',
    title: 'Chief Walter Example, 1946–1971',
    subtitle: 'Twenty-five years at the head of the department',
    byline: WRITER,
    summary: null,
    cover: mediaSummary(PHOTOS[2] as Photo),
    publication_level: 'members',
    updated_at: '2026-11-25T15:00:00Z',
  },
];

const state = {
  created: [] as unknown[],
  listed: [] as Record<string, string>[],
  photoSearches: [] as Record<string, string>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** The article as the server returns it after the create: a draft. */
function created() {
  const photo = mediaSummary(PHOTOS[0] as Photo);
  return {
    view: 'full',
    id: NEW_ID,
    title: TITLE,
    subtitle: null,
    byline: WRITER,
    summary: null,
    cover: null,
    citations: [REFERENCE],
    publication_level: 'draft',
    updated_at: NOW,
    blocks: [
      { id: 'blk-1', kind: 'text', html: `<p>${PARAGRAPH}</p>`, media: null, caption: null, size: 'full' },
      { id: 'blk-2', kind: 'photo', html: null, media: photo, media_id: photo.id, caption: CAPTION, size: 'full' },
    ],
    members: [],
    events: [],
    apparatus: [],
    stations: [],
    documents: [],
    sources: [{ kind: 'photo', id: photo.id, title: photo.title }],
    cover_media_id: null,
    research_notes: NOTES,
    published_at: null,
    revision_number: 1,
    public_revision_number: null,
    public_changes_pending: false,
    photos_not_public: [],
    clearance_required: true,
    cleared_for_public: false,
    clearance: null,
    can_edit: true,
    can_publish: true,
    created_at: NOW,
  };
}

const svg = (route: Route, body: string) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body });

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['history', 'events'], module_settings: {} })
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
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/history/'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api\/v1\/history\//, '');
      const method = req.method();
      if (method !== 'GET') state.writes.push(`${method} ${path}`);
      // Positions that changed hands and wait for the Historian: none.
      if (path === 'position-changes' && method === 'GET') return json(route, []);

      const file = /^media\/([^/]+)\/(thumbnail|view)$/.exec(path);
      if (file && method === 'GET') {
        const photo = PHOTOS.find((p) => p.id === file[1]);
        if (photo) return svg(route, drawing(photo));
      }
      if (path === 'media' && method === 'GET') {
        const params = Object.fromEntries(url.searchParams.entries());
        state.photoSearches.push(params);
        const q = (params.search ?? '').toLowerCase();
        const items = PHOTOS.filter((p) => !q || p.title.toLowerCase().includes(q)).map(mediaSummary);
        return json(route, { items, total: items.length });
      }
      if (path === 'articles' && method === 'GET') {
        state.listed.push(Object.fromEntries(url.searchParams.entries()));
        return json(route, { items: ARTICLES, total: ARTICLES.length });
      }
      if (path === 'articles' && method === 'POST') {
        state.created.push(req.postDataJSON());
        return json(route, created(), 201);
      }
      if (path === `articles/${NEW_ID}` && method === 'GET') return json(route, created());
      if (path === `articles/${NEW_ID}/revisions`) {
        return json(route, [
          { id: 'rev-1', revision_number: 1, kind: 'created', note: null, actor_name: WRITER, created_at: NOW },
        ]);
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8fq-articles', async ({ page }) => {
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
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/history');

  const main = page.getByRole('main');
  const sections = main.getByRole('navigation', { name: 'History sections' });
  await expect(main.getByRole('heading', { level: 1, name: 'Department History' })).toBeVisible();
  await settle(page);

  const form = main.locator('form');
  const body = form.getByRole('list', { name: 'Article body' });

  await recordShots(page, '8fq-articles', async (shot) => {
    await shot('hook', async () => {
      const articles = sections.getByRole('link', { name: 'Articles', exact: true });
      await centre(page, articles);
      await page.waitForTimeout(700);
      await tap(page, articles);
      await page.waitForURL('**/history/articles');
      await expect(main.getByRole('heading', { level: 1, name: 'Articles' })).toBeVisible();
      await expect(main.getByRole('link', { name: ARTICLES[0]?.title ?? '' })).toBeVisible();
      await expect(main.getByRole('link', { name: ARTICLES[1]?.title ?? '' })).toBeVisible();
      await settle(page);
      await page.waitForTimeout(800);
    });

    await shot('title', async () => {
      const write = main.getByRole('link', { name: 'Write an article' });
      await tap(page, write);
      await page.waitForURL('**/history/articles/new');
      await expect(main.getByRole('heading', { level: 1, name: 'Write an article' })).toBeVisible();
      await settle(page);
      const title = form.getByRole('textbox', { name: 'Title', exact: true });
      await tap(page, title);
      await title.pressSequentially(TITLE, { delay: 28 });
      const byline = form.getByRole('textbox', { name: 'Byline' });
      await expect(byline).toHaveValue('');
      await centre(page, byline);
      await page.waitForTimeout(500);
    });

    await shot('text', async () => {
      await centre(page, main.getByRole('heading', { name: 'The article' }));
      const text = body.getByRole('textbox', { name: 'Text, block 1 of 1' });
      await tap(page, text);
      await text.pressSequentially(PARAGRAPH, { delay: 12 });
    });

    await shot('photo', async () => {
      const add = body.getByRole('button', { name: 'Add photo below' });
      await tap(page, add);
      const choices = body.getByRole('list', { name: 'Photos to choose from' });
      await expect(choices.getByRole('button')).toHaveCount(3);
      // Only photos are asked for: a recording or a film cannot go in an article.
      expect(state.photoSearches.at(-1)).toEqual({ kind: 'photo', limit: '12' });
      await tap(page, choices.getByRole('button', { name: `Choose ${PHOTOS[0]?.title ?? ''}` }));
      const block = body.getByRole('listitem').nth(1);
      await expect(block).toContainText('Photo · 2');
      const caption = block.getByRole('textbox', { name: 'Caption' });
      await centre(page, block);
      await tap(page, caption);
      await caption.pressSequentially(CAPTION, { delay: 20 });
      await caption.blur();
    });

    await shot('sources', async () => {
      await centre(page, main.getByRole('heading', { name: 'Sources' }));
      await page.waitForTimeout(400);
      await tap(page, form.getByRole('button', { name: 'Add a reference' }));
      const reference = form.getByRole('textbox', { name: 'Reference 1' });
      await tap(page, reference);
      await reference.pressSequentially(REFERENCE, { delay: 25 });
      await reference.blur();
      await page.waitForTimeout(400);
    });

    await shot('notes', async () => {
      const notes = form.getByRole('textbox', { name: 'Research notes (Historian only)' });
      await centre(page, notes);
      await tap(page, notes);
      await notes.pressSequentially(NOTES, { delay: 16 });
      const save = form.getByRole('button', { name: 'Save as a draft' });
      await tap(page, save);
      await expect.poll(() => state.created.length).toBe(1);
      expect(state.created[0]).toEqual({
        title: TITLE,
        research_notes: NOTES,
        citations: [REFERENCE],
        blocks: [
          { kind: 'text', html: `<p>${PARAGRAPH}</p>` },
          { kind: 'photo', media_id: PHOTOS[0]?.id, caption: CAPTION, size: 'full' },
        ],
        member_ids: [],
        event_ids: [],
        apparatus_ids: [],
        station_ids: [],
        document_ids: [],
      });
      await page.waitForURL(`**/history/articles/${NEW_ID}`);
      const heading = main.getByRole('heading', { level: 1, name: TITLE });
      await expect(heading).toBeVisible();
      await expect(heading.locator('xpath=..').getByText('Draft', { exact: true })).toBeVisible();
      await expect(main.getByText(`By ${WRITER}`)).toBeVisible();
      await settle(page);
      await centre(page, heading);
    });

    await shot('page', async () => {
      await expect(main.getByRole('button', { name: 'PDF' })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Word' })).toBeVisible();
      // The buttons sit under the title while the line names them.
      await page.waitForTimeout(2200);
      const figure = main.locator('figure').first();
      await centre(page, figure);
      await page.waitForTimeout(900);
      const sources = main.getByRole('heading', { name: 'Sources' });
      await expect(sources.locator('xpath=..')).toContainText(`Photo: ${PHOTOS[0]?.title ?? ''}`);
      await expect(sources.locator('xpath=..')).toContainText(REFERENCE);
      await centre(page, sources);
      await page.waitForTimeout(1000);
    });
  });

  expect(state.writes).toEqual(['POST articles']);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
