import { expect, test, type Locator, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  ZONE,
  centre,
  choose,
  dayKey,
  decoyQr,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Secretary & Administrative Officer, Chapter 5 — "Document Management", on a
 * landscape tablet.
 *
 * Documents & Files opens on its folders. New Folder creates Personnel
 * Policies open to two positions, Fire Chief and Secretary (asserted: the
 * create body), and its card then reads "Specific roles only". Inside it, a
 * PDF is uploaded as "Leave and Absence Policy" (asserted: the multipart parts
 * and their order). Who may open a file is set on the folder; a document has
 * no setting of its own.
 *
 * Waivers: picking yourself shows the warning and greys out Create Waiver;
 * a medical waiver for Morgan Lee covering training, meetings and shifts is
 * asserted to POST one leave of absence. The server also requires
 * scheduling.assign for that, which the sign-in carries here and a default
 * Secretary does not. Active Waivers asks before Deactivate (Keep it: no
 * DELETE is sent), and All Waivers shows an expired and a switched-off leave.
 *
 * Forms: Share turns on public access, then sign-in-free submissions, then
 * embedding (asserted: three single-key PATCHes), and the embed code is
 * copied. The QR code is a decoy. The builder adds a required text area shown
 * only when Membership Type equals EMT (asserted: the field POST) and marks
 * Driving record Sensitive (asserted: the PATCH, blanks sent as null). The
 * Submissions tab lists the responses with the sensitive answers withheld.
 *
 * None of these schemas uses an alias generator, so every body is snake_case.
 * Names, emails (example.com) and phone numbers (555-01xx) are invented; the
 * department's website is at example.org.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const ME = TEST_USER.id;
const STAMP = zoned(zoneDay(-200), 10, 0).toISOString();
const TODAY = dayKey(zoneDay(0));
const day = (offset: number) => dayKey(zoneDay(offset));

// ── Documents ────────────────────────────────────────────────────────────────

const POSITIONS = [
  ['pos-chief', 'fire_chief', 'Fire Chief'],
  ['pos-deputy', 'deputy_chief', 'Deputy Chief'],
  ['pos-captain', 'captain', 'Captain'],
  ['pos-lieutenant', 'lieutenant', 'Lieutenant'],
  ['pos-secretary', 'secretary', 'Secretary'],
  ['pos-treasurer', 'treasurer', 'Treasurer'],
  ['pos-training', 'training_officer', 'Training Officer'],
  ['pos-member', 'member', 'Member'],
].map(([id, slug, name]) => ({ id: id ?? '', slug: slug ?? '', name: name ?? '' }));

const PERMISSION_CATEGORIES = [
  {
    category: 'documents',
    permissions: [
      { name: 'documents.view', description: 'View documents', category: 'documents' },
      { name: 'documents.manage', description: 'Manage documents and folders', category: 'documents' },
    ],
  },
  {
    category: 'members',
    permissions: [
      { name: 'members.view', description: 'View the member roster', category: 'members' },
      { name: 'members.manage', description: 'Manage member records', category: 'members' },
    ],
  },
  {
    category: 'inventory',
    permissions: [
      { name: 'inventory.view', description: 'View inventory', category: 'inventory' },
      { name: 'inventory.manage', description: 'Inventory management', category: 'inventory' },
    ],
  },
];

interface Folder {
  id: string;
  organization_id: string;
  name: string;
  slug: string;
  description: string | null;
  color: string;
  icon: string;
  is_system: boolean;
  sort_order: number;
  parent_id: string | null;
  visibility: string;
  owner_user_id: string | null;
  allowed_roles: string[] | null;
  required_permissions: string[] | null;
  document_count: number;
  created_at: string;
  updated_at: string;
  created_by: string | null;
}

function folder(n: number, name: string, description: string, count: number, extra: Partial<Folder> = {}): Folder {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return {
    id: `fld-${slug}`,
    organization_id: ORG,
    name,
    slug,
    description,
    color: '',
    icon: 'folder',
    is_system: false,
    sort_order: n,
    parent_id: null,
    visibility: 'organization',
    owner_user_id: null,
    allowed_roles: null,
    required_permissions: null,
    document_count: count,
    created_at: STAMP,
    updated_at: STAMP,
    created_by: ME,
    ...extra,
  };
}

const folders: Folder[] = [
  folder(0, 'SOPs', 'Standard operating procedures and guidelines', 18),
  folder(1, 'Policies', 'Department policies and bylaws', 9),
  folder(2, 'Training Materials', 'Lesson plans, handouts and drill guides', 14),
  folder(3, 'Forms', 'Blank forms to print or fill in', 7),
  folder(4, 'Meeting Records', 'Published minutes and agendas', 22),
  folder(5, 'Station Information', 'Floor plans, contacts and station rules', 5),
  folder(6, 'Officers', 'Officer meeting notes and drafts', 3, { visibility: 'leadership' }),
];

const NEW_FOLDER = {
  name: 'Personnel Policies',
  description: 'Discipline, grievance and leave policies',
};
const PERSONNEL = 'fld-personnel-policies';
const UPLOAD = { name: 'personnel-leave-policy.pdf', mimeType: 'application/pdf', text: '%PDF-1.4 invented policy' };
const DOC_NAME = 'Leave and Absence Policy';

type DocumentRecord = Record<string, unknown> & { id: string; folder_id: string | null; file_size: number };
const documents: DocumentRecord[] = [];

function docsSummary() {
  return {
    total_documents: 78 + documents.length,
    total_folders: folders.length,
    total_size_bytes: 157_286_400 + documents.reduce((sum, d) => sum + d.file_size, 0),
    documents_this_month: 5 + documents.length,
  };
}

// ── Waivers ──────────────────────────────────────────────────────────────────

const RANKS = [
  ['fire_chief', 'Fire Chief'],
  ['captain', 'Captain'],
  ['lieutenant', 'Lieutenant'],
  ['firefighter', 'Firefighter'],
  ['probationary_firefighter', 'Probationary Firefighter'],
].map(([code, name], i) => ({
  id: `rank-${code}`,
  organization_id: ORG,
  rank_code: code,
  display_name: name,
  description: null,
  sort_order: i,
  is_active: true,
  eligible_positions: null,
  default_permission_count: 0,
}));

function member(n: number, id: string, first: string, last: string, rank: string, status = 'active') {
  return {
    id,
    organization_id: ORG,
    username: `${first}_${last}`.toLowerCase(),
    email: `${first}.${last}@example.com`.toLowerCase(),
    first_name: first,
    middle_name: null,
    last_name: last,
    preferred_name: null,
    full_name: `${first} ${last}`,
    display_name: `${first} ${last}`,
    membership_number: `OFD-${String(140 + n).padStart(4, '0')}`,
    phone: `555-01${String(10 + n).padStart(2, '0')}`,
    mobile: null,
    photo_url: null,
    status,
    membership_type: 'active',
    member_class: 'operational',
    member_status: 'regular',
    compliance_exempt: false,
    hire_date: '2015-04-06',
    rank,
    station: n % 2 ? 'Station 1' : 'Station 2',
    platoon: null,
  };
}

const MORGAN = 'u-lee';
const roster = [
  member(0, ME, 'Alex', 'Tester', 'lieutenant'),
  member(1, 'u-morgan', 'Pat', 'Morgan', 'fire_chief'),
  member(2, 'u-smith', 'Dana', 'Smith', 'captain'),
  member(3, 'u-patel', 'Chris', 'Patel', 'lieutenant'),
  member(4, 'u-shah', 'Riya', 'Shah', 'firefighter'),
  member(5, MORGAN, 'Morgan', 'Lee', 'firefighter'),
  member(6, 'u-okafor', 'Sam', 'Okafor', 'firefighter', 'leave'),
  member(7, 'u-brooks', 'Taylor', 'Brooks', 'probationary_firefighter', 'probationary'),
];

const REQUIREMENTS = [
  ['req-ce', 'Annual continuing education', 24],
  ['req-ems', 'EMS refresher', 12],
].map(([id, name, hours]) => ({
  id,
  organization_id: ORG,
  name,
  description: null,
  requirement_type: 'hours',
  source: 'department',
  training_type: 'continuing_education',
  required_hours: hours,
  frequency: 'annual',
  applies_to_all: true,
  active: true,
  created_at: STAMP,
  updated_at: STAMP,
}));

type Leave = {
  id: string;
  organization_id: string;
  user_id: string;
  leave_type: string;
  reason: string | null;
  start_date: string;
  end_date: string | null;
  granted_by: string | null;
  granted_at: string | null;
  active: boolean;
  exempt_from_training_waiver: boolean;
  linked_training_waiver_id: string | null;
  created_at: string | null;
  updated_at: string | null;
};

function leave(
  id: string,
  userId: string,
  type: string,
  start: number,
  end: number,
  extra: Partial<Leave> = {}
): Leave {
  const granted = zoned(zoneDay(start - 2), 9, 0).toISOString();
  return {
    id,
    organization_id: ORG,
    user_id: userId,
    leave_type: type,
    reason: null,
    start_date: day(start),
    end_date: day(end),
    granted_by: 'u-morgan',
    granted_at: granted,
    active: true,
    exempt_from_training_waiver: false,
    linked_training_waiver_id: null,
    created_at: granted,
    updated_at: granted,
    ...extra,
  };
}

function trainingWaiver(id: string, userId: string, type: string, start: string, end: string | null, reason: string) {
  const granted = zoned(zoneDay(-12), 9, 0).toISOString();
  return {
    id,
    organization_id: ORG,
    user_id: userId,
    waiver_type: type,
    reason,
    start_date: start,
    end_date: end,
    requirement_ids: null,
    granted_by: 'u-morgan',
    granted_at: granted,
    active: true,
    created_at: granted,
    updated_at: granted,
  };
}

const leaves: Leave[] = [
  leave('loa-okafor', 'u-okafor', 'military', -40, 50, {
    reason: 'Reserve deployment',
    linked_training_waiver_id: 'tw-okafor',
  }),
  leave('loa-patel', 'u-patel', 'medical', -160, -100, { reason: 'Knee surgery and recovery' }),
  leave('loa-smith', 'u-smith', 'personal', -60, 20, { reason: 'Family matter', active: false }),
];
const trainingWaivers = [
  trainingWaiver('tw-okafor', 'u-okafor', 'military', day(-40), day(50), 'Reserve deployment'),
  trainingWaiver('tw-shah', 'u-shah', 'personal', day(-10), day(30), 'Night classes this term'),
];

const WAIVER_END = day(56);
const WAIVER_REASON = 'Shoulder surgery, cleared to return in eight weeks';

// ── Forms ────────────────────────────────────────────────────────────────────

const MEMBERSHIP = 'form-membership';
const SLUG = 'membership-application';
const WEBSITE = 'https://www.oakvillefire.example.org';

type Form = Record<string, unknown> & {
  id: string;
  name: string;
  status: string;
  is_public: boolean;
  public_slug: string | null;
  require_authentication: boolean;
  allow_embed: boolean;
  submission_count: number;
  field_count: number;
};

function form(id: string, name: string, description: string, category: string, extra: Partial<Form> = {}): Form {
  return {
    id,
    organization_id: ORG,
    name,
    description,
    category,
    status: 'published',
    allow_multiple_submissions: true,
    require_authentication: true,
    notify_on_submission: true,
    notification_emails: null,
    is_public: false,
    allow_embed: false,
    public_slug: null,
    integration_type: null,
    version: 1,
    is_template: false,
    field_count: 0,
    submission_count: 0,
    created_at: STAMP,
    updated_at: STAMP,
    published_at: STAMP,
    created_by: ME,
    ...extra,
  };
}

const forms: Form[] = [
  form(MEMBERSHIP, 'Membership Application', 'Apply to join the department as a volunteer member.', 'administration'),
  form(
    'form-inspection',
    'Apparatus Inspection Checklist',
    'Daily walk-around check for each apparatus.',
    'operations',
    {
      submission_count: 41,
    }
  ),
  form('form-survey', 'Member Satisfaction Survey', 'A short annual survey of how members feel.', 'other', {
    status: 'draft',
    published_at: null,
  }),
];

type Field = Record<string, unknown> & { id: string; sort_order: number; label: string };

function field(
  id: string,
  label: string,
  type: string,
  order: number,
  extra: Partial<Record<string, unknown>> = {}
): Field {
  return {
    id,
    form_id: MEMBERSHIP,
    label,
    field_type: type,
    placeholder: null,
    help_text: null,
    default_value: null,
    required: false,
    min_length: null,
    max_length: null,
    min_value: null,
    max_value: null,
    validation_pattern: null,
    options: null,
    condition_field_id: null,
    condition_operator: null,
    condition_value: null,
    sort_order: order,
    width: 'full',
    is_sensitive: false,
    applicant_field: null,
    created_at: STAMP,
    updated_at: STAMP,
    ...extra,
  };
}

const fields: Field[] = [
  field('fld-name', 'Full name', 'text', 0, { required: true }),
  field('fld-email', 'Email', 'email', 1, { required: true }),
  field('fld-phone', 'Phone', 'phone', 2),
  field('fld-type', 'Membership Type', 'radio', 3, {
    required: true,
    options: [
      { value: 'firefighter', label: 'Firefighter' },
      { value: 'emt', label: 'EMT' },
      { value: 'social', label: 'Social member' },
    ],
  }),
  field('fld-driving', 'Driving record', 'textarea', 4, {
    help_text: 'Moving violations in the last five years',
  }),
];

const NEW_FIELD = 'Previous EMT experience';

function submission(
  n: number,
  name: string,
  type: string,
  daysAgo: number,
  isPublic: boolean,
  submittedBy: string | null = null
) {
  const at = zoned(zoneDay(-daysAgo), 19, 10 + n * 7).toISOString();
  const email = `${name.replace(' ', '.')}@example.com`.toLowerCase();
  return {
    id: `sub-${n}`,
    organization_id: ORG,
    form_id: MEMBERSHIP,
    submitted_by: submittedBy,
    submitted_at: at,
    data: {
      'fld-name': name,
      'fld-email': email,
      'fld-phone': `555-01${String(60 + n).padStart(2, '0')}`,
      'fld-type': type,
    },
    submitter_name: name,
    submitter_email: email,
    is_public_submission: isPublic,
    integration_processed: false,
    integration_result: null,
    created_at: at,
    // The Driving record answers are held back from a viewer without
    // sensitive_answers.view, which forms.manage does not include.
    sensitive_answers: null,
    sensitive_withheld: true,
  };
}

const SUBMISSIONS = [
  submission(1, 'Jordan Ellis', 'emt', 1, true),
  submission(2, 'Casey Morgan', 'firefighter', 4, true),
  submission(3, 'Avery Collins', 'social', 9, false, 'u-collins'),
  submission(4, 'Quinn Harper', 'firefighter', 15, true),
];
const membership = forms.find((f) => f.id === MEMBERSHIP);
if (membership) {
  membership.submission_count = SUBMISSIONS.length;
  membership.field_count = fields.length;
}

function formsSummary() {
  return {
    total_forms: forms.length,
    published_forms: forms.filter((f) => f.status === 'published').length,
    draft_forms: forms.filter((f) => f.status === 'draft').length,
    total_submissions: forms.reduce((sum, f) => sum + f.submission_count, 0),
    submissions_this_month: SUBMISSIONS.length + 12,
    public_forms: forms.filter((f) => f.is_public).length,
  };
}

const state = {
  folders: [] as unknown[],
  uploads: [] as string[],
  leaves: [] as unknown[],
  deletes: [] as string[],
  formPatches: [] as unknown[],
  fieldPosts: [] as unknown[],
  fieldPatches: [] as unknown[],
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  // ── Documents ──
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/documents'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api\/v1\/documents\/?/, '');
      const method = req.method();

      if (path === 'stats/summary') return json(route, docsSummary());
      if (path === 'folders/role-options') return json(route, POSITIONS);
      if (path === 'folders' && method === 'POST') {
        const body = req.postDataJSON() as { name: string; description?: string; allowed_roles?: string[] };
        state.folders.push(body);
        const created = folder(folders.length, body.name, body.description ?? '', 0, {
          id: PERSONNEL,
          allowed_roles: body.allowed_roles ?? null,
        });
        folders.push(created);
        return json(route, created, 201);
      }
      if (path === 'folders') {
        const skip = Number(url.searchParams.get('skip') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 12);
        // Every folder here sits at the top level; none has subfolders.
        const level = url.searchParams.get('parent_id') ? [] : folders;
        return json(route, { folders: level.slice(skip, skip + limit), total: level.length, skip, limit });
      }
      if (path === 'upload' && method === 'POST') {
        const raw = req.postDataBuffer()?.toString('latin1') ?? '';
        state.uploads.push(raw);
        const created: DocumentRecord = {
          id: 'doc-leave-policy',
          organization_id: ORG,
          folder_id: PERSONNEL,
          name: DOC_NAME,
          description: null,
          file_name: UPLOAD.name,
          file_size: UPLOAD.text.length,
          file_type: UPLOAD.mimeType,
          has_file: true,
          status: 'active',
          version: 1,
          tags: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          uploaded_by: ME,
          uploader_name: 'Alex Tester',
          folder_name: NEW_FOLDER.name,
          under_correction_since: null,
          source_type: null,
        };
        documents.push(created);
        const target = folders.find((f) => f.id === PERSONNEL);
        if (target) target.document_count += 1;
        return json(route, created, 201);
      }
      if (path === '') {
        const folderId = url.searchParams.get('folder_id');
        const skip = Number(url.searchParams.get('skip') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 24);
        const list = documents.filter((d) => !folderId || d.folder_id === folderId);
        return json(route, { documents: list.slice(skip, skip + limit), total: list.length, skip, limit });
      }
      return json(route, { detail: 'Not expected in this capture' }, 400);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/roles/permissions/by-category',
    (route) => json(route, PERMISSION_CATEGORIES)
  );

  // ── Waivers ──
  await page.route(
    (url) => url.pathname === '/api/v1/users' || url.pathname.startsWith('/api/v1/users/leaves-of-absence'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/users\/?/, '');
      const method = req.method();
      if (path === '') return json(route, roster);
      if (path === 'leaves-of-absence') {
        if (method === 'POST') {
          const body = req.postDataJSON() as {
            user_id: string;
            leave_type: string;
            reason?: string;
            start_date: string;
            end_date?: string;
            exempt_from_training_waiver: boolean;
          };
          state.leaves.push(body);
          // The server creates the linked training waiver unless exempted.
          const now = new Date().toISOString();
          const created: Leave = {
            id: 'loa-lee',
            organization_id: ORG,
            user_id: body.user_id,
            leave_type: body.leave_type,
            reason: body.reason ?? null,
            start_date: body.start_date,
            end_date: body.end_date ?? null,
            granted_by: ME,
            granted_at: now,
            active: true,
            exempt_from_training_waiver: body.exempt_from_training_waiver,
            linked_training_waiver_id: body.exempt_from_training_waiver ? null : 'tw-lee',
            created_at: now,
            updated_at: now,
          };
          leaves.push(created);
          if (!body.exempt_from_training_waiver) {
            trainingWaivers.push(
              trainingWaiver('tw-lee', body.user_id, body.leave_type, body.start_date, body.end_date ?? null, '')
            );
          }
          return json(route, created, 201);
        }
        const skip = Number(new URL(req.url()).searchParams.get('skip') ?? 0);
        return json(route, skip > 0 ? [] : leaves);
      }
      if (method === 'DELETE') {
        state.deletes.push(path);
        return json(route, { detail: 'Not expected in this capture' }, 400);
      }
      return route.fallback();
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/waivers',
    (route) => {
      const skip = Number(new URL(route.request().url()).searchParams.get('skip') ?? 0);
      return json(route, skip > 0 ? [] : trainingWaivers);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/requirements',
    (route) => json(route, REQUIREMENTS)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/operational-ranks',
    (route) => json(route, RANKS)
  );

  // ── Forms ──
  await page.route(
    (url) => url.pathname === '/api/v1/organization/settings',
    (route) =>
      json(route, {
        contact_info_visibility: { enabled: false, show_email: false, show_phone: false, show_mobile: false },
        forms: { embed_allowed_origins: [WEBSITE] },
      })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/forms' || url.pathname.startsWith('/api/v1/forms/'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api\/v1\/forms\/?/, '');
      const method = req.method();

      if (path === '') return json(route, { forms, total: forms.length, skip: 0, limit: 50 });
      if (path === 'summary') return json(route, formsSummary());

      const [id = '', ...rest] = path.split('/');
      const sub = rest.join('/');
      const target = forms.find((f) => f.id === id);
      if (!target) return json(route, { detail: 'Form not found' }, 404);
      const sorted = () => [...fields].sort((a, b) => a.sort_order - b.sort_order);

      if (sub === '' && method === 'PATCH') {
        const body = req.postDataJSON() as Partial<Form>;
        state.formPatches.push(body);
        Object.assign(target, body, { updated_at: new Date().toISOString() });
        // The server assigns the public link's slug the first time a form goes public.
        if (body.is_public && !target.public_slug) target.public_slug = SLUG;
        return json(route, { ...target, fields: id === MEMBERSHIP ? sorted() : [], integrations: [] });
      }
      if (sub === '') return json(route, { ...target, fields: id === MEMBERSHIP ? sorted() : [], integrations: [] });

      if (sub === 'fields' && method === 'POST') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.fieldPosts.push(body);
        const created = field('fld-emt', String(body.label), String(body.field_type), fields.length, body);
        fields.push(created);
        target.field_count = fields.length;
        return json(route, created, 201);
      }
      if (sub.startsWith('fields/') && method === 'PATCH') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.fieldPatches.push(body);
        const edited = fields.find((f) => f.id === sub.slice('fields/'.length));
        if (!edited) return json(route, { detail: 'Field not found' }, 404);
        Object.assign(edited, body, { updated_at: new Date().toISOString() });
        return json(route, edited);
      }
      if (sub === 'submissions') {
        const skip = Number(url.searchParams.get('skip') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 20);
        const list = id === MEMBERSHIP ? SUBMISSIONS : [];
        return json(route, { submissions: list.slice(skip, skip + limit), total: list.length, skip, limit });
      }
      return json(route, { detail: 'Not expected in this capture' }, 400);
    }
  );
}

async function type(page: Page, box: Locator, text: string) {
  await tap(page, box);
  await box.pressSequentially(text, { delay: 30 });
}

/** Where the public link and embed code appear to live; the dev server's own address is never shown. */
const SHOWN_ORIGIN = 'https://logbook.your-department.invalid';

/**
 * The Share dialog builds its link and embed code from window.location.origin,
 * which in a capture is the dev server. Rewrite it as the field is set, as the
 * scheduling guide does for the calendar feed.
 */
async function decoyOrigin(page: Page) {
  await page.addInitScript((shown) => {
    for (const proto of [HTMLInputElement.prototype, HTMLTextAreaElement.prototype]) {
      const native = Object.getOwnPropertyDescriptor(proto, 'value');
      if (!native?.set || !native.get) continue;
      const { get, set } = native;
      Object.defineProperty(proto, 'value', {
        configurable: true,
        get() {
          return get.call(this);
        },
        set(v: unknown) {
          set.call(this, typeof v === 'string' ? v.split(window.location.origin).join(shown) : v);
        },
      });
    }
  }, SHOWN_ORIGIN);
}

/** The QR code is swapped once it draws, and again if a reload ever redraws it. */
async function hideQr(page: Page) {
  const real = page.locator(`#qr-${SLUG}`);
  if ((await real.count()) > 0) await decoyQr(real.locator('..'));
}

/** The part names of a multipart body, in the order they were sent. */
const partNames = (raw: string) =>
  [...raw.matchAll(/Content-Disposition: form-data; name="([^"]+)"/g)].map((m) => m[1]);

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 07-secretary-06-documents', async ({ page }) => {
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
  await decoyOrigin(page);
  // scheduling.assign: the server asks for it, beside members.manage, to
  // record a leave of absence.
  await signIn(page, { permissions: [...TEST_USER.permissions, 'scheduling.assign'] });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await mock(page);
  await page.goto('/documents');

  const main = page.getByRole('main');
  const folderCard = (name: string) => main.getByRole('button', { name: new RegExp(`^${name}`) });
  await main.getByRole('heading', { name: 'Documents & Files', level: 1 }).waitFor({ timeout: 15_000 });
  await folderCard('Meeting Records').waitFor({ timeout: 15_000 });
  await settle(page);

  await recordShots(page, '07-secretary-06-documents', async (shot) => {
    // ── Documents ──
    await shot('library', async () => {
      await expect(main.getByText('Total Documents')).toBeVisible();
      await centre(page, main.getByRole('heading', { name: 'Folders', exact: true }));
      for (const name of ['SOPs', 'Policies', 'Training Materials', 'Forms', 'Meeting Records']) {
        await expect(folderCard(name)).toBeVisible();
      }
      await expect(folderCard('Officers')).toContainText('Document managers only');
      await page.waitForTimeout(1500);
    });

    const create = page.getByRole('dialog', { name: 'Create Folder' });
    await shot('folder', async () => {
      await tap(page, main.getByRole('button', { name: 'New Folder' }));
      await create.waitFor();
      await type(page, create.locator('#folder-name'), NEW_FOLDER.name);
      await type(page, create.locator('#folder-description'), NEW_FOLDER.description);
      const organization = create.getByRole('radio', { name: 'Organization' });
      await expect(organization).toBeChecked();
      await expect(create.getByRole('radio', { name: 'Leadership' })).toBeVisible();
      await tap(page, create.getByRole('radio', { name: 'Specific positions' }));
      const positions = create.getByRole('group', { name: 'Positions' });
      await positions.waitFor();
      await centre(page, positions);
      await tap(page, positions.getByRole('checkbox', { name: 'Fire Chief' }));
      await tap(page, positions.getByRole('checkbox', { name: 'Secretary' }));
      await expect(positions.getByRole('checkbox', { checked: true })).toHaveCount(2);
    });

    const upload = page.getByRole('dialog', { name: 'Upload Document' });
    await shot(
      'upload',
      async () => {
        await tap(page, create.getByRole('button', { name: 'Create Folder' }));
        await expect.poll(() => state.folders.length).toBe(1);
        expect(state.folders[0]).toEqual({
          name: NEW_FOLDER.name,
          description: NEW_FOLDER.description,
          allowed_roles: ['pos-chief', 'pos-secretary'],
        });
        await create.waitFor({ state: 'detached' });
        const card = folderCard(NEW_FOLDER.name);
        await card.waitFor();
        await expect(card).toContainText('Specific roles only');
        await centre(page, card);
        await page.waitForTimeout(900);
        await tap(page, card);
        await main.getByRole('heading', { name: `Documents in ${NEW_FOLDER.name}` }).waitFor();
        await expect(main.getByText('No Documents in This Folder')).toBeVisible();
        await tap(page, main.getByRole('button', { name: 'Upload a Document', exact: true }));
        await upload.waitFor();
        const chooser = page.waitForEvent('filechooser');
        await tap(page, upload.getByText('Choose File', { exact: true }));
        await (
          await chooser
        ).setFiles({ name: UPLOAD.name, mimeType: UPLOAD.mimeType, buffer: Buffer.from(UPLOAD.text) });
        await upload.getByText(UPLOAD.name).waitFor();
        await type(page, upload.locator('#upload-name'), DOC_NAME);
        await expect(upload.locator('#upload-folder')).toHaveValue(PERSONNEL);
        await page.waitForTimeout(600);
        await tap(page, upload.getByRole('button', { name: 'Upload', exact: true }));
        await expect.poll(() => state.uploads.length).toBe(1);
        const raw = state.uploads[0] ?? '';
        expect(partNames(raw)).toEqual(['file', 'name', 'folder_id']);
        expect(raw).toContain(`name="file"; filename="${UPLOAD.name}"`);
        expect(raw).toContain(`Content-Type: ${UPLOAD.mimeType}\r\n\r\n${UPLOAD.text}\r\n`);
        expect(raw).toContain(`name="name"\r\n\r\n${DOC_NAME}\r\n`);
        expect(raw).toContain(`name="folder_id"\r\n\r\n${PERSONNEL}\r\n`);
        await upload.waitFor({ state: 'detached' });
        const added = main.getByTestId('document-card-doc-leave-policy');
        await added.waitFor();
        await expect(added).toContainText(DOC_NAME);
        await centre(page, added);
      },
      async () => {
        await page.goto('/members/admin/waivers');
        await page.getByRole('navigation', { name: 'Waiver tabs' }).waitFor({ timeout: 15_000 });
        await main.getByRole('link', { name: 'Sam Okafor' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── Waivers ──
    const tabs = page.getByRole('navigation', { name: 'Waiver tabs' });
    const memberSelect = main.locator('#waiver-member');
    const submit = main.locator('form').getByRole('button', { name: 'Create Waiver', exact: true });
    const hint = (text: string) => main.getByText(text, { exact: true });
    await shot('waivers', async () => {
      await expect(main.getByRole('heading', { name: 'Waivers', level: 1 })).toBeVisible();
      await tap(page, tabs.getByRole('button', { name: 'Create Waiver' }));
      await memberSelect.waitFor();
      await expect(memberSelect.locator('option', { hasText: 'Morgan Lee (Firefighter)' })).toHaveCount(1);
      await choose(page, memberSelect, ME);
      const warning = main.getByRole('note').filter({ hasText: 'You cannot excuse your own requirements.' });
      await warning.waitFor();
      await expect(warning.getByRole('link', { name: 'submit a leave request' })).toBeVisible();
      await expect(submit).toBeDisabled();
      await page.waitForTimeout(2500);
      await choose(page, memberSelect, MORGAN);
      await warning.waitFor({ state: 'detached' });
      await expect(submit).toBeEnabled();
    });

    await shot('applies', async () => {
      await choose(page, main.locator('#waiver-type'), 'medical');
      const start = main.locator('#waiver-start-date');
      await tap(page, start);
      await start.fill(TODAY);
      const end = main.locator('#waiver-end-date');
      await tap(page, end);
      await end.fill(WAIVER_END);
      const training = main.getByRole('checkbox', { name: 'Training Requirements' });
      const meetings = main.getByRole('checkbox', { name: 'Meeting Attendance & Shift Requirements' });
      await centre(page, meetings);
      await expect(training).toBeChecked();
      await expect(meetings).toBeChecked();
      await expect(hint('Creates a leave of absence that automatically generates a training waiver.')).toBeVisible();
      await page.waitForTimeout(1200);
      await tap(page, training);
      await expect(hint('Creates a leave of absence but keeps training requirements active.')).toBeVisible();
      await page.waitForTimeout(2000);
      await tap(page, training);
      await expect(hint('Creates a leave of absence that automatically generates a training waiver.')).toBeVisible();
    });

    await shot('waiver-save', async () => {
      await type(page, main.locator('#waiver-reason'), WAIVER_REASON);
      await tap(page, submit);
      await expect.poll(() => state.leaves.length).toBe(1);
      expect(state.leaves[0]).toEqual({
        user_id: MORGAN,
        leave_type: 'medical',
        reason: WAIVER_REASON,
        start_date: TODAY,
        end_date: WAIVER_END,
        exempt_from_training_waiver: false,
      });
      const done = main.getByText('Waiver created for Morgan Lee');
      await done.waitFor();
      await centre(page, done);
      await expect(memberSelect).toHaveValue('');
    });

    await shot(
      'active',
      async () => {
        await tap(page, tabs.getByRole('button', { name: /^Active Waivers/ }));
        const table = main.getByRole('table');
        await table.waitFor();
        const row = (name: string) => table.getByRole('row').filter({ has: page.getByRole('link', { name }) });
        await expect(row('Morgan Lee')).toContainText('Training, Meetings, Shifts');
        await expect(row('Sam Okafor')).toContainText('Military');
        await expect(row('Riya Shah')).toContainText('Training Only');
        await expect(table.getByRole('link', { name: 'Chris Patel' })).toHaveCount(0);
        await centre(page, table);
        await page.waitForTimeout(800);
        await tap(page, row('Sam Okafor').getByRole('button', { name: 'Deactivate' }));
        const ask = page.getByRole('dialog').filter({ hasText: 'Deactivate the waiver for Sam Okafor?' });
        await ask.getByRole('button', { name: 'Keep it' }).waitFor();
        await page.waitForTimeout(1800);
        await tap(page, ask.getByRole('button', { name: 'Keep it' }));
        await ask.waitFor({ state: 'detached' });
        expect(state.deletes).toEqual([]);
        await tap(page, tabs.getByRole('button', { name: 'All Waivers' }));
        const history = main.getByRole('table');
        await expect(history.getByRole('row').filter({ hasText: 'Chris Patel' })).toContainText('Expired');
        await expect(history.getByRole('row').filter({ hasText: 'Dana Smith' })).toContainText('Inactive');
        await centre(page, history);
      },
      async () => {
        await page.goto('/forms');
        await main.getByRole('heading', { name: 'Membership Application', level: 3 }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── Forms ──
    const card = (name: string) =>
      main.locator('div.card-hover').filter({ has: page.getByRole('heading', { name, level: 3, exact: true }) });
    const share = page.getByRole('dialog', { name: 'Share Form' });
    await shot('forms', async () => {
      await expect(page.getByRole('tab', { name: 'Forms', exact: true })).toHaveAttribute('aria-selected', 'true');
      await expect(card('Membership Application')).toContainText('Accepting submissions');
      await expect(card('Membership Application')).toContainText(`${SUBMISSIONS.length} submissions`);
      await expect(card('Member Satisfaction Survey')).toContainText('Not accepting submissions');
      await centre(page, card('Apparatus Inspection Checklist'));
      await page.waitForTimeout(1500);
    });

    await shot('share', async () => {
      await centre(page, card('Membership Application'));
      await tap(page, card('Membership Application').getByRole('button', { name: 'Share', exact: true }));
      await share.waitFor();
      await expect(share.getByText('Only signed-in members can submit this form.', { exact: false })).toBeVisible();
      await page.waitForTimeout(900);
      await tap(page, share.getByRole('button', { name: 'Enable public access' }));
      await expect.poll(() => state.formPatches.length).toBe(1);
      expect(state.formPatches[0]).toEqual({ is_public: true });
      await share.getByRole('button', { name: 'Disable public access' }).waitFor();
      await share.getByRole('textbox', { name: 'Public URL' }).waitFor();
      await hideQr(page);
      await expect(
        share.getByText('Anyone with the link can view this form; submitting requires signing in')
      ).toBeVisible();
      await page.waitForTimeout(1200);
      const anonymous = share.locator('#share-allow-anonymous');
      await tap(page, anonymous);
      await expect.poll(() => state.formPatches.length).toBe(2);
      expect(state.formPatches[1]).toEqual({ require_authentication: false });
      await expect(anonymous).toBeChecked();
      await hideQr(page);
      await expect(share.getByText('Anyone can submit this form without signing in.', { exact: false })).toBeVisible();
    });

    await shot(
      'embed',
      async () => {
        const embed = share.locator('#share-allow-embed');
        await centre(page, embed);
        await tap(page, embed);
        await expect.poll(() => state.formPatches.length).toBe(3);
        expect(state.formPatches[2]).toEqual({ allow_embed: true });
        const code = share.locator('#share-embed-code');
        await code.waitFor();
        await hideQr(page);
        await expect(code).toHaveValue(new RegExp(`/embed/f/${SLUG}"`));
        await expect(share.getByText(`Works on: ${WEBSITE}`)).toBeVisible();
        await centre(page, code);
        await page.waitForTimeout(900);
        await tap(page, share.getByRole('button', { name: 'Copy embed code' }));
        await share.getByRole('button', { name: 'Copied' }).waitFor();
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        expect(copied).toContain(`/embed/f/${SLUG}`);
      },
      async () => {
        await share.getByRole('button', { name: 'Done' }).click();
        await share.waitFor({ state: 'detached' });
        await settle(page);
      }
    );

    const editor = page.getByRole('dialog', { name: 'Membership Application' });
    const addField = page.getByRole('dialog', { name: 'Add Field' });
    const fieldRow = (label: string) => editor.locator('div.card-secondary.group').filter({ hasText: label });
    await shot('builder', async () => {
      await tap(page, card('Membership Application').getByRole('button', { name: 'Edit Fields' }));
      await editor.waitFor();
      await fieldRow('Driving record').waitFor();
      await settle(page);
      await tap(page, editor.getByRole('button', { name: 'Add Field', exact: true }));
      await addField.waitFor();
      await tap(page, addField.getByRole('radio', { name: /Text Area$/ }));
      await type(page, addField.locator('#field-label'), NEW_FIELD);
      await tap(page, addField.getByRole('checkbox', { name: 'Required', exact: true }));
      const parent = addField.locator('#condition-field');
      await centre(page, parent);
      await choose(page, parent, 'fld-type');
      await choose(page, addField.locator('#condition-operator'), 'equals');
      await choose(page, addField.locator('#condition-value'), 'emt');
    });

    await shot('conditional', async () => {
      await tap(page, addField.getByRole('button', { name: 'Add Field', exact: true }));
      await expect.poll(() => state.fieldPosts.length).toBe(1);
      expect(state.fieldPosts[0]).toEqual({
        label: NEW_FIELD,
        field_type: 'textarea',
        width: 'full',
        required: true,
        is_sensitive: false,
        condition_field_id: 'fld-type',
        condition_operator: 'equals',
        condition_value: 'emt',
      });
      await addField.waitFor({ state: 'detached' });
      const row = fieldRow(NEW_FIELD);
      await row.waitFor();
      await expect(row.getByText('Required', { exact: true })).toBeVisible();
      await expect(row.getByText('Conditional', { exact: true })).toBeVisible();
      await centre(page, row);
    });

    const editField = page.getByRole('dialog', { name: 'Edit Field' });
    await shot('sensitive', async () => {
      const row = fieldRow('Driving record');
      await centre(page, row);
      await row.hover();
      await page.waitForTimeout(500);
      await tap(page, row.getByRole('button', { name: 'Edit Driving record' }));
      await editField.waitFor();
      await expect(editField.locator('#field-help-text')).toHaveValue('Moving violations in the last five years');
      const sensitive = editField.getByRole('checkbox', { name: 'Sensitive', exact: true });
      await centre(page, sensitive);
      await tap(page, sensitive);
      await expect(sensitive).toBeChecked();
      await expect(editField.getByText(/once any answer is stored this way it cannot be turned off/)).toBeVisible();
      await page.waitForTimeout(2500);
      await tap(page, editField.getByRole('button', { name: 'Update Field' }));
      await expect.poll(() => state.fieldPatches.length).toBe(1);
      expect(state.fieldPatches[0]).toEqual({
        label: 'Driving record',
        field_type: 'textarea',
        sort_order: 4,
        width: 'full',
        required: false,
        is_sensitive: true,
        help_text: 'Moving violations in the last five years',
        applicant_field: null,
        placeholder: null,
        default_value: null,
        min_length: null,
        max_length: null,
        min_value: null,
        max_value: null,
        validation_pattern: null,
        options: null,
        condition_field_id: null,
        condition_operator: null,
        condition_value: null,
      });
      await editField.waitFor({ state: 'detached' });
      await expect(fieldRow('Driving record').getByText('Sensitive', { exact: true })).toBeVisible();
      await page.mouse.move(10, 10);
    });

    await shot('submissions', async () => {
      await tap(page, editor.getByRole('button', { name: 'Close editor' }));
      await editor.waitFor({ state: 'detached' });
      await tap(page, page.getByRole('tab', { name: 'Submissions', exact: true }));
      const select = main.locator('#submission-form-select');
      await expect(select).toHaveValue(MEMBERSHIP);
      const first = main.getByRole('button', { name: 'Submission by Jordan Ellis' });
      await first.waitFor();
      await expect(main.getByText(`${SUBMISSIONS.length} submissions`, { exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: /^Submission by / })).toHaveCount(SUBMISSIONS.length);
      const exportCsv = main.getByRole('button', { name: 'Export CSV' });
      await centre(page, exportCsv);
      await page.waitForTimeout(1800);
      await tap(page, main.getByRole('button', { name: 'Results', exact: true }));
      await main.getByRole('heading', { name: 'Membership Type', level: 4 }).waitFor();
      await page.waitForTimeout(2200);
      await tap(page, main.getByRole('button', { name: 'Responses', exact: true }));
      await first.waitFor();
      await tap(page, first);
      const restricted = main.getByText(
        'Restricted: this submission has answers to sensitive questions, which you do not have permission to view.'
      );
      await restricted.waitFor();
      await centre(page, restricted);
    });
  });
});
