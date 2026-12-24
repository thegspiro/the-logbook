import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8EH — "An Applicant's Documents", on a phone, as a membership
 * coordinator holding prospective_members.manage (handbook 01, "Documents").
 *
 * The applicant Jamie Holloway is on **Background Paperwork**, a Document
 * Upload stage whose `required_document_types` are "Photo ID" and "Signed
 * Application", so ApplicantDocumentsSection offers one button per label in
 * place of its plain Upload. A Photo ID filed at the first stage is already
 * on the record and earns no tick: the drawer counts only documents whose
 * `step_id` is the current stage, as `_advance_prospect_step` grades them.
 *
 * Each button opens the file picker and the capture asserts the multipart
 * `POST /prospects/{id}/documents` carries the file, that label as
 * `document_type` and the stage's id as `step_id`. The old copy is then
 * removed with the bin icon and **Remove document**, asserted to
 * `DELETE /prospects/{id}/documents/{document_id}` for that document only.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name and file is invented.
 */

const PIPELINE = 'pipeline-1';
const JAMIE = 'p-jamie';
const at = (daysAgo: number, hour = 10) => zoned(zoneDay(-daysAgo), hour, 0).toISOString();
const NOW = zoned(zoneDay(0), 10, 0);

const step = (id: string, name: string, sortOrder: number, stepType: string, config: unknown = null) => ({
  id,
  pipeline_id: PIPELINE,
  name,
  description: null,
  step_type: stepType,
  action_type: null,
  is_first_step: sortOrder === 1,
  is_final_step: sortOrder === 4,
  sort_order: sortOrder,
  email_template_id: null,
  required: true,
  config,
  inactivity_timeout_days: null,
  notify_prospect_on_completion: false,
  public_visible: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

const REQUIRED = ['Photo ID', 'Signed Application'];
const STEPS = [
  step('step-app', 'Application Received', 1, 'manual_approval'),
  step('step-docs', 'Background Paperwork', 2, 'document_upload', {
    required_document_types: REQUIRED,
    allow_multiple: true,
    auto_advance: false,
  }),
  step('step-interview', 'Officer Interview', 3, 'manual_approval'),
  step('step-vote', 'Membership Vote', 4, 'manual_approval'),
];
const stepOf = (id: string) => STEPS.find((s) => s.id === id) ?? STEPS[0]!;

const pipeline = {
  id: PIPELINE,
  organization_id: 'org-1',
  name: 'Volunteer Firefighter',
  description: null,
  is_template: false,
  is_default: true,
  is_active: true,
  auto_transfer_on_approval: false,
  inactivity_config: null,
  conversion_config: {
    operational: { member_class: 'operational', member_status: 'probationary' },
    administrative: { member_class: 'administrative', member_status: 'regular' },
  },
  public_status_enabled: false,
  public_show_future_stages: false,
  report_stage_groups: null,
  created_by: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  steps: STEPS,
  prospect_count: 3,
};

const PEOPLE = [
  { id: JAMIE, first: 'Jamie', last: 'Holloway', step: 'step-docs', days: 4 },
  { id: 'p-riley', first: 'Riley', last: 'Ortega', step: 'step-app', days: 2 },
  { id: 'p-sam', first: 'Sam', last: 'Delacroix', step: 'step-interview', days: 9 },
];

const listItem = (p: (typeof PEOPLE)[number]) => {
  const current = stepOf(p.step);
  return {
    id: p.id,
    first_name: p.first,
    last_name: p.last,
    email: `${p.first.toLowerCase()}.${p.last.toLowerCase()}@example.com`,
    phone: null,
    status: 'active',
    pipeline_id: PIPELINE,
    pipeline_name: pipeline.name,
    current_step_id: current.id,
    current_step_name: current.name,
    current_step: current,
    desired_membership_type: 'probationary',
    created_at: at(12),
    updated_at: at(1),
    stage_entered_at: at(p.days),
    days_in_stage: p.days,
    days_in_pipeline: 12,
    days_since_activity: 1,
    inactivity_alert_level: 'normal',
    inactivity_timeout_days: null,
    target_role_name: null,
    contact_change_pending: false,
    my_roles: [],
  };
};

const progress = (stepId: string, status: string) => ({
  id: `sp-${stepId}`,
  prospect_id: JAMIE,
  step_id: stepId,
  step: stepOf(stepId),
  status,
  completed_at: status === 'completed' ? at(4) : null,
  completed_by: null,
  notes: null,
  action_result: null,
  created_at: at(stepId === 'step-app' ? 12 : 4),
  updated_at: at(1),
});

const jamie = () => ({
  ...listItem(PEOPLE[0]!),
  address_street: null,
  address_city: null,
  address_state: null,
  address_zip: null,
  date_of_birth: null,
  notes: null,
  step_progress: [
    progress('step-app', 'completed'),
    progress('step-docs', 'in_progress'),
    progress('step-interview', 'pending'),
    progress('step-vote', 'pending'),
  ],
});

/** ProspectDocumentResponse. */
const doc = (id: string, stepId: string, type: string, name: string, size: number, mime: string, when: string) => ({
  id,
  prospect_id: JAMIE,
  step_id: stepId,
  document_type: type,
  file_name: name,
  file_size: size,
  mime_type: mime,
  uploaded_by: TEST_USER.id,
  created_at: when,
});

/** Filed with the application, at the first stage. */
const OLD_ID = doc(
  'doc-old-license',
  'step-app',
  'Photo ID',
  'drivers-license-scan.jpg',
  1_310_000,
  'image/jpeg',
  at(12)
);

const FILES: Record<string, { name: string; mimeType: string; size: number; head: number[] }> = {
  'Photo ID': { name: 'photo-id-front.jpg', mimeType: 'image/jpeg', size: 845_000, head: [0xff, 0xd8, 0xff, 0xe0] },
  'Signed Application': {
    name: 'signed-application.pdf',
    mimeType: 'application/pdf',
    size: 312_000,
    head: [0x25, 0x50, 0x44, 0x46, 0x2d],
  },
};
const fileFor = (type: string) => {
  const f = FILES[type]!;
  const buffer = Buffer.alloc(f.size, 0x20);
  Buffer.from(f.head).copy(buffer);
  return { name: f.name, mimeType: f.mimeType, buffer };
};

interface Upload {
  document_type: string | null;
  step_id: string | null;
  file_name: string | null;
  content_type: string | null;
  bytes: number;
}

const state = {
  documents: [OLD_ID] as ReturnType<typeof doc>[],
  uploads: [] as Upload[],
  deletes: [] as string[],
  defaulted: new Set<string>(),
  unmocked: new Set<string>(),
};

/** The parts of a multipart body, by field name. */
function multipart(body: Buffer, contentType: string): Upload {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType);
  if (!boundary) throw new Error(`not multipart: ${contentType}`);
  const marker = `--${boundary[1] ?? boundary[2]}`;
  const text = body.toString('latin1');
  const out: Upload = { document_type: null, step_id: null, file_name: null, content_type: null, bytes: 0 };
  for (const part of text.split(marker).slice(1, -1)) {
    const split = part.indexOf('\r\n\r\n');
    const head = part.slice(0, split);
    const value = part.slice(split + 4, part.length - 2);
    const name = /name="([^"]+)"/.exec(head)?.[1];
    if (name === 'document_type') out.document_type = value;
    if (name === 'step_id') out.step_id = value;
    if (name === 'file') {
      out.file_name = /filename="([^"]*)"/.exec(head)?.[1] ?? null;
      out.content_type = /Content-Type: (\S+)/i.exec(head)?.[1] ?? null;
      out.bytes = value.length;
    }
  }
  return out;
}

const MEMBERS = [
  {
    id: TEST_USER.id,
    first_name: TEST_USER.first_name,
    last_name: TEST_USER.last_name,
    status: 'active',
    email: TEST_USER.email,
  },
  { id: 'u-quinn', first_name: 'Robin', last_name: 'Quinn', status: 'active', email: 'robin.quinn@example.com' },
];

const ACCESS = {
  roles: [],
  view_all: true,
  can_work: true,
  can_manage: true,
  can_see_full: true,
  can_log_interview: true,
};

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['members', 'events', 'prospective_members'],
      module_settings: { prospective_members: true },
    })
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
  await page.route('**/api/v1/users/membership-tiers/names**', (route) => json(route, { tiers: [] }));
  // The assignment picker's roster.
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, MEMBERS)
  );
  await page.route('**/api/v1/prospective-members/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1/prospective-members', '');
    const method = req.method();

    if (path === `/prospects/${JAMIE}/documents` && method === 'GET') return json(route, state.documents);
    if (path === `/prospects/${JAMIE}/documents` && method === 'POST') {
      const sent = multipart(req.postDataBuffer() ?? Buffer.alloc(0), (await req.allHeaders())['content-type'] ?? '');
      state.uploads.push(sent);
      const type = sent.document_type ?? '';
      const file = FILES[type];
      if (!file) return json(route, { detail: `unexpected type ${type}` }, 400);
      const created = doc(
        `doc-${state.uploads.length}`,
        sent.step_id ?? '',
        type,
        sent.file_name ?? '',
        sent.bytes,
        sent.content_type ?? '',
        NOW.toISOString()
      );
      state.documents = [created, ...state.documents];
      return json(route, created, 201);
    }
    const remove = new RegExp(`^/prospects/${JAMIE}/documents/([^/]+)$`).exec(path);
    if (remove && method === 'DELETE') {
      state.deletes.push(remove[1]!);
      state.documents = state.documents.filter((d) => d.id !== remove[1]);
      return route.fulfill({ status: 204 });
    }
    if (path === `/prospects/${JAMIE}/my-access`) return json(route, ACCESS);
    if (path === `/prospects/${JAMIE}`) return json(route, jamie());
    if (path === '/prospects') {
      const status = url.searchParams.get('status') ?? 'active';
      const items = status === 'active' ? PEOPLE.map(listItem) : [];
      return json(route, { items, total: items.length, limit: 25, offset: 0 });
    }
    if (path === `/pipelines/${PIPELINE}`) return json(route, pipeline);
    if (path === `/pipelines/${PIPELINE}/recruitment-status`)
      return json(route, {
        pipeline_id: PIPELINE,
        paused: false,
        mode: 'hold',
        freeze_applicants: false,
        message: null,
        effective_message:
          'We are not processing new applications right now. You can still apply: we will keep your application on file and contact you when recruitment re-opens.',
        paused_at: null,
        reopens_at: null,
        retention_days: null,
        held_new_count: 0,
        held_in_progress_count: 0,
        active_count: 3,
      });
    if (path === `/pipelines/${PIPELINE}/stats`)
      return json(route, {
        pipeline_id: PIPELINE,
        total_prospects: 3,
        active_count: 3,
        on_hold_count: 0,
        inactive_count: 0,
        approved_count: 0,
        rejected_count: 0,
        withdrawn_count: 0,
        transferred_count: 0,
        by_step: [],
        avg_days_to_transfer: null,
        conversion_rate: 0,
      });
    if (path === '/pipelines')
      return json(route, [
        {
          id: PIPELINE,
          name: pipeline.name,
          description: null,
          is_template: false,
          is_default: true,
          is_active: true,
          auto_transfer_on_approval: false,
          step_count: 4,
          prospect_count: 3,
          created_at: '2026-01-01T00:00:00Z',
        },
      ]);
    // Lists nobody on this record has: assignments, linked events, interviews,
    // follow-up forms, activity.
    if (method !== 'GET') return json(route, { detail: `unexpected ${method} ${path}` }, 405);
    state.defaulted.add(path);
    return json(route, []);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8eh-applicant-documents', async ({ page }) => {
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
    if (req.method() !== 'GET' || !res.url().includes('/api/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, {
    permissions: [...TEST_USER.permissions, 'prospective_members.view', 'prospective_members.manage'],
  });
  await mock(page);
  await page.goto('/prospective-members');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Jamie Holloway' });
  const heading = dialog.getByRole('heading', { name: 'Documents', exact: true });
  const button = (type: string) => dialog.getByRole('button', { name: `Upload the ${type} document` });
  const ticked = (type: string) => dialog.getByRole('button', { name: `Upload another ${type} document` });
  const row = (name: string) => dialog.getByRole('listitem').filter({ hasText: name });

  const upload = async (type: string) => {
    const chooser = page.waitForEvent('filechooser');
    await tap(page, button(type));
    await (await chooser).setFiles(fileFor(type));
    await expect(ticked(type)).toBeVisible();
    await expect(page.getByText(`${FILES[type]!.name} filed as ${type}`)).toBeVisible();
  };

  await recordShots(page, '8eh-applicant-documents', async (shot) => {
    await shot('hook', async () => {
      const card = seen(page.getByText('Jamie Holloway'));
      await card.waitFor();
      await centre(page, card);
      await page.waitForTimeout(400);
      await tap(page, card);
      await dialog.waitFor();
      await seen(dialog.getByText('Background Paperwork')).waitFor();
      await page.waitForTimeout(500);
      await centre(page, dialog.getByRole('heading', { name: 'Linked Events', exact: true }));
      await page.waitForTimeout(600);
      await centre(page, heading);
      await expect(row('drivers-license-scan.jpg')).toBeVisible();
    });

    await shot('buttons', async () => {
      await expect(dialog.getByText('This step needs each of these before it can advance:')).toBeVisible();
      for (const type of REQUIRED) await expect(button(type)).toBeVisible();
      // The plain Upload is only for a stage that names no documents.
      await expect(dialog.getByRole('button', { name: 'Upload', exact: true })).toHaveCount(0);
      await page.waitForTimeout(1200);
    });

    await shot('earlier', async () => {
      const old = row('drivers-license-scan.jpg');
      await expect(old).toContainText('Photo ID');
      await expect(ticked('Photo ID')).toHaveCount(0);
      await centre(page, old);
      await page.waitForTimeout(1500);
      await centre(page, heading);
    });

    await shot('upload', async () => {
      await page.waitForTimeout(400);
      await upload('Photo ID');
      expect(state.uploads[0]).toEqual({
        document_type: 'Photo ID',
        step_id: 'step-docs',
        file_name: 'photo-id-front.jpg',
        content_type: 'image/jpeg',
        bytes: 845_000,
      });
    });

    await shot('second', async () => {
      await page.waitForTimeout(400);
      await upload('Signed Application');
      expect(state.uploads[1]).toEqual({
        document_type: 'Signed Application',
        step_id: 'step-docs',
        file_name: 'signed-application.pdf',
        content_type: 'application/pdf',
        bytes: 312_000,
      });
      for (const type of REQUIRED) await expect(ticked(type)).toBeVisible();
    });

    await shot('list', async () => {
      // The two upload toasts sit over the top of the drawer; the list is
      // shown once they have gone.
      await expect(page.getByText(/ filed as /)).toHaveCount(0, { timeout: 10_000 });
      const newest = row('signed-application.pdf');
      await expect(newest).toContainText('Signed Application · 305 KB');
      await expect(row('photo-id-front.jpg')).toContainText('Photo ID · 825 KB');
      await expect(row('drivers-license-scan.jpg')).toContainText('Photo ID · 1.2 MB');
      await expect(newest.getByRole('link', { name: 'signed-application.pdf' })).toHaveAttribute(
        'href',
        `/api/v1/prospective-members/prospects/${JAMIE}/documents/doc-2/download`
      );
      await centre(page, row('photo-id-front.jpg'));
      await page.waitForTimeout(1200);
    });

    await shot('remove', async () => {
      const old = row('drivers-license-scan.jpg');
      await centre(page, old);
      await page.waitForTimeout(500);
      await tap(page, old.getByRole('button', { name: 'Remove drivers-license-scan.jpg' }));
      const confirm = page.getByRole('dialog', { name: 'Remove this document?' });
      await confirm.waitFor();
      await page.waitForTimeout(900);
      await tap(page, confirm.getByRole('button', { name: 'Remove document' }));
      await expect.poll(() => state.deletes).toEqual([OLD_ID.id]);
      await expect(page.getByText('Document removed')).toBeVisible();
      await expect(row('drivers-license-scan.jpg')).toHaveCount(0);
      for (const type of REQUIRED) await expect(ticked(type)).toBeVisible();
      await page.waitForTimeout(600);
    });
  });

  expect(state.uploads).toHaveLength(2);
  expect([...state.unmocked]).toEqual([]);
  console.log('defaulted to []:', [...state.defaulted].join(', '));
});
