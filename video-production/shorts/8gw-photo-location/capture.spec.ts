import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  VIDEO_ROOT,
  ZONE,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8GW — "Location in the Photos You Upload", on a phone, in Documents.
 *
 * photos.py builds three invented photos with Pillow and runs each through
 * the backend's own upload path for Documents (FileStorageService
 * .photo_for_storage with DOCUMENT_FILE_RULES, then upload_document's
 * naming): IMG_0042.jpg, whose EXIF names an invented phone, a time, a
 * sideways orientation and a GPS position of 0 N, 0 E (open ocean); the same
 * picture as IMG_0043.HEIC; and IMG_0044.jpg, the JPEG cut off before its
 * image data. The capture asserts what the backend kept: the JPEG with no
 * GPS, make or time and its orientation alone, the HEIC as a JPEG named
 * IMG_0043.jpg with nothing in it, and the damaged file refused with "We
 * couldn't read this photo. Save it again and retry." (LB-UPLD-002).
 *
 * Each upload is asserted to POST /documents/upload with exactly the file
 * (the very bytes chosen, under its own name) and the folder, and no name
 * part, since the name is left blank. The mock answers with what photos.py
 * says the server keeps, so the size and the name the card shows are the
 * backend's. Every GET the signIn fixtures' catch-all answers with `{}` is
 * recorded and fails the capture. Every name is invented.
 */

const ID = '8gw-photo-location';
const ORG = 'org-1';
const ME = TEST_USER.id;
const FOLDER = 'fld-station-information';
const PERMISSIONS = ['documents.view', 'documents.manage'];

interface Metadata {
  make: string | null;
  model: string | null;
  time: string | null;
  orientation: number | null;
  gps: boolean;
  tags: number[];
}
interface Photo {
  name: string;
  bytes: string;
  size: number;
  uploaded: Metadata | null;
  kept?: { name: string; file_name: string; size: number; type: string; metadata: Metadata };
  refused?: { status: number; detail: string; code: string };
}
type Photos = Record<'jpeg' | 'heic' | 'damaged', Photo>;

/** photos.py: the invented photos and what the backend's own code keeps of them. */
function photosFromBackend(): Photos {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', ID, 'photos.py');
  const run = spawnSync(python, ['-I', script], { encoding: 'utf8', timeout: 120_000, maxBuffer: 16 * 1024 * 1024 });
  if (run.status !== 0) throw new Error(`photos.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Photos;
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

type DocumentRecord = Record<string, unknown> & { id: string; folder_id: string; file_size: number };

function folder(n: number, id: string, name: string, description: string, count: number, stamp: string) {
  return {
    id,
    organization_id: ORG,
    name,
    slug: id.replace(/^fld-/, ''),
    description,
    color: '',
    icon: 'folder',
    is_system: n === 0,
    sort_order: n,
    parent_id: null,
    visibility: 'organization',
    owner_user_id: null,
    allowed_roles: null,
    required_permissions: null,
    document_count: count,
    created_at: stamp,
    updated_at: stamp,
    created_by: ME,
  };
}

function record(id: string, fields: Partial<DocumentRecord>, stamp: string): DocumentRecord {
  return {
    id,
    organization_id: ORG,
    folder_id: FOLDER,
    name: '',
    description: null,
    file_name: null,
    file_size: 0,
    file_type: 'application/pdf',
    has_file: true,
    status: 'active',
    version: 1,
    tags: null,
    created_at: stamp,
    updated_at: stamp,
    uploaded_by: ME,
    uploader_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
    folder_name: 'Station Information',
    under_correction_since: null,
    source_type: null,
    ...fields,
  };
}

/** The parts of a multipart body, by name, with each file part's filename and bytes. */
function parts(raw: Buffer, contentType: string) {
  const boundary = /boundary=(.+)$/.exec(contentType)?.[1] ?? '';
  const out: { name: string; filename?: string; body: Buffer }[] = [];
  const marker = Buffer.from(`--${boundary}`);
  let at = raw.indexOf(marker);
  while (at !== -1) {
    const start = at + marker.length;
    if (raw.subarray(start, start + 2).toString() === '--') break;
    const next = raw.indexOf(marker, start);
    const part = raw.subarray(start + 2, next - 2); // past CRLF, before CRLF
    const split = part.indexOf('\r\n\r\n');
    const head = part.subarray(0, split).toString('latin1');
    out.push({
      name: /name="([^"]*)"/.exec(head)?.[1] ?? '',
      ...(/filename="([^"]*)"/.test(head) ? { filename: /filename="([^"]*)"/.exec(head)?.[1] ?? '' } : {}),
      body: part.subarray(split + 4),
    });
    at = next;
  }
  return out;
}

const state = {
  uploads: [] as { file: string | null; bytes: Buffer; parts: string[]; folder: string | null }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page, photos: Photos, stamp: string) {
  const folders = [
    folder(0, 'fld-general-documents', 'General Documents', 'Files with no other folder', 6, stamp),
    folder(1, 'fld-sops', 'SOPs', 'Standard operating procedures and guidelines', 18, stamp),
    folder(2, FOLDER, 'Station Information', 'Floor plans, contacts and station rules', 1, stamp),
  ];
  const documents: DocumentRecord[] = [
    record(
      'doc-floor-plan',
      { name: 'Station 1 Floor Plan', file_name: 'station-1-floor-plan.pdf', file_size: 1_258_291 },
      stamp
    ),
  ];
  const byName = new Map(Object.values(photos).map((p) => [p.name, p]));

  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // The app shell's own reads, answered as for a member who leads nothing.
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training'], module_settings: {} })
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
    (url) => url.pathname.startsWith('/api/v1/documents'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api\/v1\/documents\/?/, '');
      const method = req.method();

      if (path === 'stats/summary') {
        return json(route, {
          total_documents: 25 + documents.length,
          total_folders: folders.length,
          total_size_bytes: 48_234_496 + documents.reduce((sum, d) => sum + d.file_size, 0),
          documents_this_month: 2 + documents.length,
        });
      }
      // The Folder list in Upload Document.
      if (path === 'folders/upload-targets') {
        return json(
          route,
          folders.map((f, i) => ({ id: f.id, path: f.name, visibility: 'organization', is_default: i === 0 }))
        );
      }
      if (path === 'folders') {
        const level = url.searchParams.get('parent_id') ? [] : folders;
        const skip = Number(url.searchParams.get('skip') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 12);
        return json(route, { folders: level.slice(skip, skip + limit), total: level.length, skip, limit });
      }
      if (path === 'upload' && method === 'POST') {
        const raw = req.postDataBuffer() ?? Buffer.alloc(0);
        const found = parts(raw, (await req.allHeaders())['content-type'] ?? '');
        const file = found.find((p) => p.name === 'file');
        const upload = {
          file: file?.filename ?? null,
          bytes: file?.body ?? Buffer.alloc(0),
          parts: found.map((p) => p.name),
          folder: found.find((p) => p.name === 'folder_id')?.body.toString() ?? null,
        };
        state.uploads.push(upload);
        const photo = byName.get(upload.file ?? '');
        if (!photo) return json(route, { detail: 'Not expected in this capture' }, 400);
        if (photo.refused)
          return json(route, { detail: photo.refused.detail, code: photo.refused.code }, photo.refused.status);
        const kept = photo.kept;
        if (!kept) throw new Error(`photos.py kept nothing of ${photo.name}`);
        const created = record(
          `doc-${photo.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          {
            name: kept.name,
            file_name: kept.file_name,
            file_size: kept.size,
            file_type: kept.type,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          stamp
        );
        documents.unshift(created);
        const target = folders.find((f) => f.id === FOLDER);
        if (target) target.document_count += 1;
        return json(route, created, 201);
      }
      if (path === '') {
        const folderId = url.searchParams.get('folder_id');
        const list = documents.filter((d) => !folderId || d.folder_id === folderId);
        const skip = Number(url.searchParams.get('skip') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 50);
        return json(route, { documents: list.slice(skip, skip + limit), total: list.length, skip, limit });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  const stamp = zoned(zoneDay(-90), 9, 0).toISOString();
  const photos = photosFromBackend();

  // What the backend keeps, before anything is filmed.
  const { jpeg, heic, damaged } = photos;
  expect(jpeg.uploaded).toEqual(
    expect.objectContaining({ make: 'ExamplePhone', time: '2026:12:01 09:30:00', orientation: 6, gps: true })
  );
  expect(jpeg.kept).toEqual(
    expect.objectContaining({ name: 'IMG_0042.jpg', file_name: 'IMG_0042.jpg', type: 'image/jpeg' })
  );
  expect(jpeg.kept?.metadata).toEqual(
    expect.objectContaining({ make: null, model: null, time: null, orientation: 6, gps: false, tags: [0x0112] })
  );
  expect(jpeg.kept?.size).toBeLessThan(jpeg.size);
  expect(heic.uploaded).toEqual(expect.objectContaining({ make: 'ExamplePhone', gps: true }));
  expect(heic.kept).toEqual(
    expect.objectContaining({ name: 'IMG_0043.jpg', file_name: 'IMG_0043.jpg', type: 'image/jpeg' })
  );
  expect(heic.kept?.metadata).toEqual(expect.objectContaining({ gps: false, make: null, tags: [] }));
  expect(damaged.refused).toEqual({
    status: 400,
    detail: "We couldn't read this photo. Save it again and retry.",
    code: 'LB-UPLD-002',
  });

  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') {
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, photos, stamp);
  await page.goto('/documents');

  const main = page.getByRole('main');
  const folderCard = main.getByRole('button', { name: /^Station Information/ });
  const dialog = page.getByRole('dialog', { name: 'Upload Document' });
  const card = (photo: Photo) =>
    main.getByTestId(`document-card-doc-${photo.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`);
  await main.getByRole('heading', { name: 'Documents & Files', level: 1 }).waitFor();
  await folderCard.waitFor();
  await settle(page);

  /**
   * Upload Document, the photo, and Upload, with the name left blank. The
   * first upload shows the Choose File tap; the later ones, already seen once,
   * set the file on the same input without it.
   */
  const upload = async (photo: Photo, mimeType: string, { pause = 0, pick = false } = {}) => {
    await tap(page, main.getByRole('button', { name: 'Upload Document' }).first());
    await dialog.waitFor();
    const file = { name: photo.name, mimeType, buffer: Buffer.from(photo.bytes, 'base64') };
    if (pick) {
      const chooser = page.waitForEvent('filechooser');
      await tap(page, dialog.getByText('Choose File', { exact: true }));
      await (await chooser).setFiles(file);
    } else {
      await page.waitForTimeout(500);
      await dialog.locator('#file-upload').setInputFiles(file);
    }
    await dialog.getByText(photo.name, { exact: true }).waitFor();
    await expect(dialog.locator('#upload-name')).toHaveValue('');
    await expect(dialog.locator('#upload-folder')).toHaveValue(FOLDER);
    await page.waitForTimeout(pause);
    const before = state.uploads.length;
    await tap(page, dialog.getByRole('button', { name: 'Upload', exact: true }));
    await expect.poll(() => state.uploads.length).toBe(before + 1);
    const sent = state.uploads.at(-1);
    expect(sent?.parts).toEqual(['file', 'folder_id']);
    expect(sent?.file).toBe(photo.name);
    expect(sent?.folder).toBe(FOLDER);
    expect(sent?.bytes.equals(Buffer.from(photo.bytes, 'base64'))).toBe(true);
  };

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      await centre(page, folderCard);
      await page.waitForTimeout(500);
      await tap(page, folderCard);
      await main.getByRole('heading', { name: 'Documents in Station Information' }).waitFor();
      await main.getByTestId('document-card-doc-floor-plan').waitFor();
      await settle(page);
    });

    await shot('upload', async () => {
      await upload(jpeg, 'image/jpeg', { pause: 400, pick: true });
      await dialog.waitFor({ state: 'detached' });
      await card(jpeg).waitFor();
    });

    await shot('kept', async () => {
      const added = card(jpeg);
      await expect(added).toContainText('IMG_0042.jpg');
      await expect(added).toContainText(`${((jpeg.kept?.size ?? 0) / 1024).toFixed(1)} KB`);
      await centre(page, added);
      await page.waitForTimeout(1500);
    });

    await shot('heic', async () => {
      await upload(heic, 'image/heic');
      await dialog.waitFor({ state: 'detached' });
      const added = card(heic);
      await added.waitFor();
      await expect(added).toContainText('IMG_0043.jpg');
      await expect(added).not.toContainText('HEIC');
      await centre(page, added);
      await page.waitForTimeout(1500);
    });

    await shot('damaged', async () => {
      await upload(damaged, 'image/jpeg');
      const alert = dialog.getByRole('alert');
      await expect(alert).toHaveText("We couldn't read this photo. Save it again and retry. (Error code: LB-UPLD-002)");
      await expect(alert).toBeInViewport();
      await page.waitForTimeout(2000);
      // The chosen file makes the form dirty, so Cancel asks first.
      await tap(page, dialog.getByRole('button', { name: 'Cancel' }));
      const discard = page.getByRole('dialog', { name: 'Discard your changes?' });
      await tap(page, discard.getByRole('button', { name: 'Discard changes' }));
      await dialog.waitFor({ state: 'detached' });
    });

    await shot('pdf', async () => {
      const plan = main.getByTestId('document-card-doc-floor-plan');
      await centre(page, plan);
      await expect(plan).toContainText('Station 1 Floor Plan');
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual(Array(3).fill('POST /api/v1/documents/upload'));
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
