import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { DEV_SERVER, SCALE, SCREEN, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8FR — "Keep the Department's Papers", on a phone, as the
 * department's historian (history.view, history.manage and history.publish;
 * handbook 01, "Documents").
 *
 * History › Documents lists three invented papers. **Upload** is given four
 * files at once: a scanned letter (JPEG), two PDFs of minutes and a Word
 * file. The Word file is refused in the browser before anything is sent
 * (`documentPrecheck`: "Convert Word files to PDF first"). The other three
 * go one request each, with one `batch_id`; the capture reads every
 * multipart body and asserts the file name, the catalogue (empty, so the
 * server titles each file with its own name) and the shared batch id. The
 * April minutes are answered with the server's own refusal of a PDF that
 * needs a password (`history_document_files.make_pdf_copies`).
 *
 * The letter is then opened and edited: **Type** Letter, **Date** 1931,
 * **Author or sender**, **Recipient** and a **Transcription**. **Save**
 * sends `PATCH /history/documents/{id}` and the capture asserts the whole
 * body, a cleared field sent as null (`documentCatalogueForUpdate`).
 * **Publish to members** sends `{ level: "members" }`. The page then shows
 * **Open full size**, which opens the members' cleaned copy in a new tab;
 * it is not followed on camera.
 *
 * The scans and previews are drawings served as SVG, with no legible words.
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name, place and file is invented.
 */

const NOW = '2026-12-19T16:00:00Z';
const PERMISSIONS = ['history.view', 'history.manage', 'history.publish'];

const LETTER_ID = 'doc-letter-1931';
const MARCH_ID = 'doc-minutes-march';
const LETTER_TITLE = 'Letter to the council, 1931';
const AUTHOR = 'Chief Walter Example';
const RECIPIENT = 'Oakville Example Town Council';
const TRANSCRIPTION = 'Our hose wagon needs new wheels before winter.';
const LOCKED = 'This PDF is password-protected. Remove the password and upload it again';

const FILES = [
  { name: `${LETTER_TITLE}.jpg`, mimeType: 'image/jpeg' },
  { name: 'Minutes, March 1931.pdf', mimeType: 'application/pdf' },
  { name: 'Minutes, April 1931.pdf', mimeType: 'application/pdf' },
  {
    name: 'Annual dinner programme.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
];

const TYPES = ['Letter', 'Minutes', 'Newspaper clipping', 'Certificate', 'Programme', 'Report', 'Other'].map(
  (name, i) => ({
    id: `dt-${name.toLowerCase().replace(/ /g, '-')}`,
    name,
    sort_order: i,
    is_retired: false,
    usage_count: 0,
  })
);

type Paper = 'letter' | 'minutes' | 'clipping' | 'certificate';

/** A page drawn with ruled strokes for its words, so nothing on it is legible. */
function drawing(paper: Paper): string {
  const lines = (x: number, y0: number, n: number, w: number, gap: number, colour: string, wave = false) =>
    Array.from({ length: n }, (_, i) => {
      const y = y0 + i * gap;
      const len = w - ((i * 37) % 60);
      return wave
        ? `<path d="M${x} ${y} q 8 -6 16 0 t 16 0 t 16 0 t 16 0 t 16 0 t 16 0 t 16 0 t 16 0 t 16 0 t 16 0 t 16 0 t 16 0" transform="scale(${(len / 192).toFixed(2)} 1)" transform-origin="${x} ${y}" fill="none" stroke="${colour}" stroke-width="2.2"/>`
        : `<rect x="${x}" y="${y}" width="${len}" height="5" rx="2" fill="${colour}"/>`;
    }).join('');
  const body = {
    letter: `<rect width="300" height="400" fill="#efe4cb"/>${lines(34, 60, 1, 120, 0, '#3b3020', true)}${lines(34, 100, 11, 230, 22, '#3b3020', true)}${lines(170, 360, 1, 90, 0, '#3b3020', true)}`,
    minutes: `<rect width="300" height="400" fill="#f4efe2"/><rect x="80" y="36" width="140" height="9" fill="#2f2a22"/>${lines(30, 76, 14, 240, 20, '#5a5246')}`,
    clipping: `<rect width="300" height="400" fill="#e8e1cf"/><rect x="24" y="30" width="252" height="22" fill="#2f2a22"/><rect x="24" y="64" width="120" height="90" fill="#9c927c"/>${lines(156, 66, 5, 120, 18, '#5a5246')}${lines(24, 172, 10, 252, 18, '#5a5246')}`,
    certificate: `<rect width="300" height="400" fill="#f3ead2"/><rect x="16" y="16" width="268" height="368" fill="none" stroke="#8a6d3b" stroke-width="6"/><rect x="70" y="70" width="160" height="14" fill="#5c4630"/>${lines(60, 130, 5, 180, 26, '#6b5a40')}<circle cx="150" cy="320" r="30" fill="#a33a2c" opacity="0.8"/>`,
  }[paper];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400" width="600" height="800">${body}</svg>`;
}

const PAPER_OF: Record<string, Paper> = {
  'doc-hose-minutes': 'minutes',
  'doc-gazette': 'clipping',
  'doc-certificate': 'certificate',
  [LETTER_ID]: 'letter',
  [MARCH_ID]: 'minutes',
};

const LISTED = [
  {
    id: 'doc-hose-minutes',
    kind: 'pdf',
    title: 'Hose Company minutes, 1924',
    taken_date: '1924-01-01',
    taken_date_precision: 'year',
    taken_date_circa: false,
    document_type_name: 'Minutes',
    page_count: 6,
    has_thumbnail: true,
    publication_level: 'members',
  },
  {
    id: 'doc-gazette',
    kind: 'image',
    title: 'Gazette report of the Mill Street fire',
    taken_date: '1931-03-01',
    taken_date_precision: 'month',
    taken_date_circa: false,
    document_type_name: 'Newspaper clipping',
    page_count: null,
    has_thumbnail: true,
    publication_level: 'public',
  },
  {
    id: 'doc-certificate',
    kind: 'pdf',
    title: 'Certificate of service, 1948',
    taken_date: '1948-01-01',
    taken_date_precision: 'year',
    taken_date_circa: true,
    document_type_name: 'Certificate',
    page_count: null,
    has_thumbnail: true,
    publication_level: 'draft',
  },
];

/** The letter as the server holds it; the edit and the publish change it. */
const letter = {
  apparatus: [],
  stations: [],
  events: [],
  id: LETTER_ID,
  kind: 'image',
  title: LETTER_TITLE,
  description: null as string | null,
  taken_date: null as string | null,
  taken_date_precision: 'year',
  taken_date_circa: false,
  place: null,
  document_type_id: null as string | null,
  document_type_name: null as string | null,
  author: null as string | null,
  recipient: null as string | null,
  source_id: null,
  source_name: null,
  rights_note: null,
  accession_number: null,
  original_location: null,
  transcription: null as string | null,
  text_truncated: false,
  page_count: null,
  width: 2480,
  height: 3508,
  has_thumbnail: true,
  mime_type: 'image/webp',
  publication_level: 'draft',
  view: 'full',
  research_notes: null as string | null,
  original_filename: `${LETTER_TITLE}.jpg`,
  original_mime_type: 'image/jpeg',
  original_size_bytes: 3_400_000,
  batch_id: null as string | null,
  tags: [],
  published_at: null as string | null,
  revision_number: 1,
  public_revision_number: null,
  public_changes_pending: false,
  clearance_required: true,
  cleared_for_public: false,
  clearance: null,
  can_edit: true,
  can_publish: true,
  created_at: NOW,
  updated_at: NOW,
};

interface Upload {
  filename: string;
  contentType: string;
  catalogue: unknown;
  batchId: string;
}

const state = {
  uploads: [] as Upload[],
  patches: [] as unknown[],
  publishes: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** The parts of a multipart body: each part's name, filename, type and text. */
function parts(body: string) {
  const boundary = body.slice(0, body.indexOf('\r\n'));
  return body
    .split(boundary)
    .slice(1, -1)
    .map((part) => {
      const [head = '', ...rest] = part.replace(/^\r\n/, '').split('\r\n\r\n');
      return {
        name: /name="([^"]*)"/.exec(head)?.[1] ?? '',
        filename: /filename="([^"]*)"/.exec(head)?.[1] ?? null,
        type: /Content-Type: (.*)/i.exec(head)?.[1]?.trim() ?? null,
        value: rest.join('\r\n\r\n').replace(/\r\n$/, ''),
      };
    });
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

      const file = /^documents\/([^/]+)\/(thumbnail|view)$/.exec(path);
      if (file && method === 'GET') {
        const paper = PAPER_OF[file[1] ?? ''];
        if (paper) return svg(route, drawing(paper));
      }
      if (path === 'document-types' && method === 'GET') return json(route, TYPES);
      if (path === 'sources' && method === 'GET') return json(route, []);
      if (path === 'stations' && method === 'GET') return json(route, []);
      if (path === 'documents' && method === 'GET') return json(route, { items: LISTED, total: LISTED.length });
      if (path === 'documents' && method === 'POST') {
        const fields = Object.fromEntries(
          parts(req.postDataBuffer()?.toString('latin1') ?? '').map((p) => [p.name, p])
        );
        const upload: Upload = {
          filename: fields.file?.filename ?? '',
          contentType: fields.file?.type ?? '',
          catalogue: JSON.parse(fields.catalogue?.value ?? 'null') as unknown,
          batchId: fields.batch_id?.value ?? '',
        };
        state.uploads.push(upload);
        if (upload.filename.includes('April')) return json(route, { detail: LOCKED }, 400);
        const id = upload.filename.includes('March') ? MARCH_ID : LETTER_ID;
        if (id === LETTER_ID) letter.batch_id = upload.batchId;
        return json(route, { ...letter, id, batch_id: upload.batchId }, 201);
      }
      if (path === `documents/${LETTER_ID}` && method === 'GET') return json(route, letter);
      if (path === `documents/${LETTER_ID}` && method === 'PATCH') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.patches.push(body);
        Object.assign(letter, {
          taken_date: body.taken_date,
          document_type_id: body.document_type_id,
          document_type_name: TYPES.find((t) => t.id === body.document_type_id)?.name ?? null,
          author: body.author,
          recipient: body.recipient,
          transcription: body.transcription,
          revision_number: 2,
          updated_at: NOW,
        });
        return json(route, letter);
      }
      if (path === `documents/${LETTER_ID}/publish` && method === 'POST') {
        state.publishes.push(req.postDataJSON());
        Object.assign(letter, { publication_level: 'members', published_at: NOW });
        return json(route, letter);
      }
      if (path === `documents/${LETTER_ID}/revisions`) {
        const revisions = [
          { id: 'rev-1', revision_number: 1, kind: 'created', note: null, actor_name: 'Alex Tester', created_at: NOW },
        ];
        if (letter.revision_number > 1) {
          revisions.unshift({
            id: 'rev-2',
            revision_number: 2,
            kind: 'substantial',
            note: null,
            actor_name: 'Alex Tester',
            created_at: NOW,
          });
        }
        return json(route, revisions);
      }
      if (path === 'articles' && method === 'GET') return json(route, { items: [], total: 0 });
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8fr-history-documents', async ({ page }) => {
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

  const queue = main.getByRole('list', { name: 'Upload queue' });
  const row = (name: string) => queue.getByRole('listitem').filter({ hasText: name });

  await recordShots(page, '8fr-history-documents', async (shot) => {
    await shot('hook', async () => {
      const documents = sections.getByRole('link', { name: 'Documents', exact: true });
      await centre(page, documents);
      await page.waitForTimeout(500);
      await tap(page, documents);
      await page.waitForURL('**/history/documents');
      await expect(main.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
      for (const item of LISTED) await expect(main.getByText(item.title, { exact: true })).toBeVisible();
      await settle(page);
      await page.waitForTimeout(200);
      // The previews sit below the search and filters on a phone.
      await centre(page, main.getByText(LISTED[0]?.title ?? '', { exact: true }));
      await page.waitForTimeout(200);
    });

    await shot('upload', async () => {
      await tap(page, main.getByRole('link', { name: 'Upload' }));
      await page.waitForURL('**/history/documents/upload');
      await expect(main.getByRole('heading', { level: 1, name: 'Upload Documents' })).toBeVisible();
      await expect(main.getByText('PDFs, or scans as JPEG, PNG or WebP, up to 50 MB each')).toBeVisible();
      await settle(page);
      await centre(page, main.getByRole('heading', { name: 'Files' }));
    });

    await shot('word', async () => {
      const input = main.getByLabel('Choose files');
      await tap(page, input);
      await input.setInputFiles(
        FILES.map((f) => ({ name: f.name, mimeType: f.mimeType, buffer: Buffer.from(`invented ${f.name}`) }))
      );
      await expect(queue.getByRole('listitem')).toHaveCount(4);
      await expect(row('Annual dinner programme.docx')).toContainText('Convert Word files to PDF first');
      await expect(row('Minutes, March 1931.pdf')).toContainText('Ready');
      await centre(page, queue);
      await page.waitForTimeout(600);
    });

    await shot('send', async () => {
      const title = main.getByRole('textbox', { name: 'Title' });
      await centre(page, title);
      await expect(title).toHaveValue('');
      await expect(main.getByText('Leave blank and each file is titled with its own name.')).toBeVisible();
      await page.waitForTimeout(1800);
      const send = main.getByRole('button', { name: 'Upload 3 files' });
      await tap(page, send);
      await expect(row('Minutes, April 1931.pdf')).toContainText(LOCKED);
      await expect(row(`${LETTER_TITLE}.jpg`).getByRole('link', { name: 'Uploaded' })).toBeVisible();
      await expect(row('Minutes, March 1931.pdf').getByRole('link', { name: 'Uploaded' })).toBeVisible();
      await centre(page, queue);

      // One request a file, the Word file never sent, one batch id for all.
      expect(state.uploads.map((u) => [u.filename, u.contentType])).toEqual(
        FILES.slice(0, 3).map((f) => [f.name, f.mimeType])
      );
      for (const u of state.uploads) {
        expect(u.catalogue).toEqual({ taken_date_precision: 'year', taken_date_circa: false, tag_member_ids: [] });
      }
      const batch = state.uploads[0]?.batchId ?? '';
      expect(batch).toMatch(/^[0-9a-f-]{36}$/);
      expect(state.uploads.every((u) => u.batchId === batch)).toBe(true);
    });

    await shot('describe', async () => {
      await tap(page, row(`${LETTER_TITLE}.jpg`).getByRole('link', { name: 'Uploaded' }));
      await page.waitForURL(`**/history/documents/${LETTER_ID}`);
      const heading = main.getByRole('heading', { level: 1, name: LETTER_TITLE });
      await expect(heading).toBeVisible();
      await expect(heading.locator('xpath=..').getByText('Draft', { exact: true })).toBeVisible();
      await settle(page);
      await tap(page, main.getByRole('link', { name: 'Edit' }));
      await page.waitForURL(`**/history/documents/${LETTER_ID}/edit`);
      await expect(main.getByRole('heading', { level: 1, name: `Edit ${LETTER_TITLE}` })).toBeVisible();
      await settle(page);
      await choose(page, main.getByRole('combobox', { name: 'Type', exact: true }), 'dt-letter');
      const year = main.getByRole('textbox', { name: 'Date', exact: true });
      await tap(page, year);
      await year.pressSequentially('1931', { delay: 30 });
      await year.blur();
      const author = main.getByRole('textbox', { name: 'Author or sender' });
      await tap(page, author);
      await author.pressSequentially(AUTHOR, { delay: 8 });
      const recipient = main.getByRole('textbox', { name: 'Recipient' });
      await tap(page, recipient);
      await recipient.pressSequentially(RECIPIENT, { delay: 8 });
      await recipient.blur();
    });

    await shot('transcription', async () => {
      const box = main.getByRole('textbox', { name: 'Transcription' });
      await centre(page, box);
      await tap(page, box);
      await box.pressSequentially(TRANSCRIPTION, { delay: 6 });
      await box.blur();
      await page.waitForTimeout(300);
      await tap(page, main.getByRole('button', { name: 'Save', exact: true }));
      await expect.poll(() => state.patches.length).toBe(1);
      expect(state.patches[0]).toEqual({
        title: LETTER_TITLE,
        description: null,
        taken_date: '1931-01-01',
        taken_date_precision: 'year',
        taken_date_circa: false,
        place: null,
        document_type_id: 'dt-letter',
        author: AUTHOR,
        recipient: RECIPIENT,
        source_id: null,
        rights_note: null,
        accession_number: null,
        original_location: null,
        research_notes: null,
        transcription: TRANSCRIPTION,
        edit_kind: 'minor',
      });
      await page.waitForURL(`**/history/documents/${LETTER_ID}`);
      await expect(main.getByRole('heading', { name: 'Transcription' })).toBeVisible();
      await settle(page);
    });

    await shot('publish', async () => {
      const publish = main.getByRole('button', { name: 'Publish to members' });
      await centre(page, publish);
      await page.waitForTimeout(300);
      await tap(page, publish);
      await expect.poll(() => state.publishes.length).toBe(1);
      expect(state.publishes[0]).toEqual({ level: 'members' });
      await expect(main.getByRole('button', { name: 'Return to draft' })).toBeVisible();
      await page.waitForTimeout(200);
    });

    await shot('read', async () => {
      const heading = main.getByRole('heading', { level: 1, name: LETTER_TITLE });
      await centre(page, heading);
      await expect(heading.locator('xpath=..').getByText('Published to members', { exact: true })).toBeVisible();
      await page.waitForTimeout(300);
      const open = main.getByRole('link', { name: /Open full size/ });
      await expect(open).toHaveAttribute('href', `/api/v1/history/documents/${LETTER_ID}/view`);
      await expect(open).toHaveAttribute('target', '_blank');
      await centre(page, open);
      await page.waitForTimeout(1000);
    });
  });

  expect(state.writes).toEqual([
    'POST documents',
    'POST documents',
    'POST documents',
    `PATCH documents/${LETTER_ID}`,
    `POST documents/${LETTER_ID}/publish`,
  ]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
