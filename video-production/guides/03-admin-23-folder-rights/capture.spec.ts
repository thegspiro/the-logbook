import { expect, test, type Locator, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * IT Manager & System Administrator, Chapter 9 — who opens the built-in
 * document folders, on a landscape tablet.
 *
 * The folders are the backend's SYSTEM_FOLDERS (models/document.py), with
 * their real names, descriptions, colours and required_permissions. The mock
 * lists only the folders DocumentsService._folder_admits_user would admit for
 * the signed-in permission set: a full administrator ('*') passes every
 * folder, and otherwise a folder with required_permissions needs one of them,
 * documents.manage included. The three permission sets are the seeded Fire
 * Chief, Treasurer and Firefighter positions (core/permissions.py
 * DEFAULT_POSITIONS), copied on 2026-12-18. So the chief is shown twelve
 * folders without Finance or History, the Treasurer nine with Finance and
 * without Member Separations, and a firefighter nine.
 *
 * Member Separations holds one property return letter, named the way
 * PropertyReturnService names it. Manage folder on a built-in folder lists its
 * module rights read-only, by their registry descriptions. Nothing is saved:
 * both dialogs close with Cancel, asserted by no PATCH being sent.
 *
 * Names are invented. No schema in the documents module uses an alias
 * generator, so every body is snake_case.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const STAMP = zoned(zoneDay(-400), 10, 0).toISOString();

const CHIEF = [
  'users.view',
  'users.view_contact',
  'members.view',
  'positions.view',
  'organization.view',
  'settings.view',
  'legal.propose',
  'training.view',
  'training.view_all',
  'compliance.view',
  'scheduling.view',
  'inventory.check_view',
  'inventory.check_submit',
  'inventory.view',
  'storefront.view',
  'storefront.order',
  'meetings.view',
  'elections.view',
  'fundraising.view',
  'audit.view',
  'events.view',
  'apparatus_events.signup',
  'locations.view',
  'forms.view',
  'minutes.view',
  'documents.view',
  'apparatus.view',
  'analytics.view',
  'notifications.view',
  'reports.view',
  'prospective_members.view',
  'prospective_members.view_all',
  'users.create',
  'users.edit',
  'users.delete',
  'users.update_positions',
  'members.manage',
  'members.manage_id_cards',
  'members.check_in',
  'prospective_members.manage',
  'members.assign_positions',
  'members.create',
  'positions.create',
  'positions.edit',
  'positions.update',
  'positions.delete',
  'positions.manage_permissions',
  'organization.edit',
  'organization.update_settings',
  'settings.edit',
  'settings.manage',
  'legal.publish',
  'orgchart.manage',
  'security.manage',
  'settings.manage_contact_visibility',
  'training.manage',
  'training.configure',
  'training.view_analytics',
  'compliance.manage',
  'scheduling.manage',
  'scheduling.assign',
  'scheduling.swap',
  'scheduling.report',
  'inventory.check_manage',
  'inventory.manage',
  'inventory.view_medical',
  'inventory.manage_medical',
  'storefront.manage',
  'meetings.manage',
  'elections.manage',
  'fundraising.manage',
  'audit.export',
  'audit.manage',
  'events.create',
  'events.edit',
  'events.delete',
  'events.manage',
  'apparatus_events.manage',
  'crr.record',
  'crr.view_contact',
  'youth_firesetter.manage',
  'events.reopen_attendance',
  'locations.create',
  'locations.edit',
  'locations.delete',
  'locations.manage',
  'forms.manage',
  'minutes.manage',
  'documents.manage',
  'apparatus.create',
  'apparatus.edit',
  'apparatus.delete',
  'apparatus.maintenance',
  'apparatus.manage',
  'apparatus.approve_driver_exception',
  'facilities.create',
  'facilities.edit',
  'facilities.delete',
  'facilities.maintenance',
  'facilities.manage',
  'facilities.view_sensitive',
  'integrations.manage',
  'notifications.manage',
  'suggestions.manage',
  'links.view',
  'links.manage',
  'evaluations.configure',
  'evaluations.manage',
  'evaluations.conduct',
  'evaluations.view_all',
  'evaluations.delete',
  'admin.access',
  'apparatus.manage_nfc_tags',
  'locations.manage_nfc_tags',
];
const TREASURER = [
  'users.view',
  'users.view_contact',
  'members.view',
  'positions.view',
  'organization.view',
  'storefront.view',
  'storefront.order',
  'settings.view',
  'legal.propose',
  'fundraising.view',
  'fundraising.manage',
  'finance.view',
  'finance.manage',
  'finance.approve',
  'finance.configure_approvals',
  'facilities.view',
  'facilities.view_sensitive',
  'meetings.view',
  'documents.view',
  'documents.manage',
  'reports.view',
  'reports.manage',
  'audit.view',
  'notifications.view',
];
const FIREFIGHTER = [
  'members.view',
  'organization.view',
  'training.view',
  'scheduling.view',
  'scheduling.swap',
  'inventory.view',
  'storefront.view',
  'storefront.order',
  'meetings.view',
  'elections.view',
  'events.view',
  'apparatus_events.signup',
  'forms.view',
  'minutes.view',
  'documents.view',
  'locations.view',
];

/** The registry's descriptions, as GET /roles/permissions/by-category returns them. */
const PERMISSION_CATEGORIES = [
  {
    category: 'members',
    permissions: [{ name: 'members.manage', description: 'Manage member profiles', category: 'members' }],
  },
  {
    category: 'finance',
    permissions: [
      { name: 'finance.view', description: 'View financial data and budgets', category: 'finance' },
      {
        name: 'finance.manage',
        description: 'Manage budgets, fiscal years, categories, and process payments',
        category: 'finance',
      },
      {
        name: 'finance.approve',
        description: 'Approve purchase requests, expenses, and check requests',
        category: 'finance',
      },
    ],
  },
];

const POSITIONS = [
  ['pos-chief', 'fire_chief', 'Fire Chief'],
  ['pos-secretary', 'secretary', 'Secretary'],
  ['pos-treasurer', 'treasurer', 'Treasurer'],
  ['pos-firefighter', 'firefighter', 'Firefighter'],
].map(([id, slug, name]) => ({ id: id ?? '', slug: slug ?? '', name: name ?? '' }));

interface Folder {
  id: string;
  organization_id: string;
  name: string;
  slug: string;
  description: string;
  color: string;
  icon: string;
  is_system: boolean;
  sort_order: number;
  parent_id: null;
  visibility: string;
  owner_user_id: null;
  allowed_roles: null;
  required_permissions: string[] | null;
  document_count: number;
  created_at: string;
  updated_at: string;
  created_by: null;
}

// SYSTEM_FOLDERS, in their sort order.
const SYSTEM: [string, string, string, string, string, string[] | null, number][] = [
  ['meeting-minutes', 'Meeting Minutes', 'Published meeting minutes', 'clipboard-list', 'text-cyan-400', null, 24],
  ['sops', 'SOPs & Procedures', 'Standard Operating Procedures', 'file-text', 'text-amber-400', null, 18],
  ['policies', 'Policies', 'Department policies and guidelines', 'shield', 'text-blue-400', null, 9],
  ['forms', 'Forms & Templates', 'Blank forms and document templates', 'file', 'text-green-400', null, 7],
  ['reports', 'Reports', 'Monthly, quarterly, and annual reports', 'bar-chart', 'text-purple-400', null, 12],
  [
    'training',
    'Training Materials',
    'Training manuals and reference materials',
    'book-open',
    'text-red-400',
    ['training.view', 'training.manage'],
    14,
  ],
  ['general', 'General Documents', 'Miscellaneous department files', 'folder', 'text-slate-400', null, 6],
  [
    'members',
    'Member Files',
    'Per-member folders (auto-created, access-controlled)',
    'users',
    'text-emerald-400',
    null,
    0,
  ],
  [
    'apparatus',
    'Apparatus Files',
    'Per-vehicle folders with categorized sub-folders',
    'truck',
    'text-orange-400',
    ['apparatus.view', 'apparatus.edit', 'apparatus.manage'],
    0,
  ],
  [
    'facilities',
    'Facility Files',
    'Per-facility folders with categorized sub-folders',
    'building',
    'text-indigo-400',
    ['facilities.view', 'facilities.view_sensitive', 'facilities.edit', 'facilities.manage'],
    0,
  ],
  [
    'events',
    'Event Attachments',
    'Per-event attachment folders',
    'calendar',
    'text-rose-400',
    ['events.view', 'events.edit', 'events.manage'],
    0,
  ],
  [
    'member-separations',
    'Member Separations',
    'Property-return reports for departed members',
    'user-minus',
    'text-stone-400',
    ['members.manage'],
    1,
  ],
  [
    'finance',
    'Finance',
    'Receipts and finance records',
    'receipt',
    'text-lime-400',
    ['finance.view', 'finance.manage', 'finance.approve'],
    31,
  ],
  [
    'history',
    'History',
    "The archive's documents, catalogued in History",
    'landmark',
    'text-yellow-400',
    ['history.manage'],
    4,
  ],
  [
    'medical-screening',
    'Medical Screening',
    'Blank forms and handouts for physicals (no member results)',
    'stethoscope',
    'text-sky-400',
    null,
    3,
  ],
];

const folders: Folder[] = SYSTEM.map(([slug, name, description, icon, color, required, count], n) => ({
  id: `fld-${slug}`,
  organization_id: ORG,
  name,
  slug,
  description,
  color,
  icon,
  is_system: true,
  sort_order: n,
  parent_id: null,
  visibility: 'organization',
  owner_user_id: null,
  allowed_roles: null,
  required_permissions: required,
  document_count: count,
  created_at: STAMP,
  updated_at: STAMP,
  created_by: null,
}));

const DROPPED_ON = dayKey(zoneDay(-3));
const LETTER = {
  id: 'doc-property-return-harlan',
  organization_id: ORG,
  folder_id: 'fld-member-separations',
  name: `Property Return - Lee Harlan - ${DROPPED_ON}`,
  description: null,
  file_name: null,
  file_size: 6214,
  file_type: 'text/html',
  has_file: true,
  status: 'active',
  version: 1,
  tags: 'property-return,member-dropped,inventory',
  created_at: zoned(zoneDay(-3), 14, 5).toISOString(),
  updated_at: zoned(zoneDay(-3), 14, 5).toISOString(),
  uploaded_by: 'user-chief',
  uploader_name: 'Dana Whitfield',
  folder_name: 'Member Separations',
  under_correction_since: null,
  source_type: 'property_return_report',
};

/** DocumentsService._folder_admits_user, for a top-level organization folder. */
function admits(folder: Folder, held: readonly string[]): boolean {
  if (held.includes('*')) return true;
  return !folder.required_permissions || folder.required_permissions.some((p) => held.includes(p));
}

const sim = { held: CHIEF as readonly string[] };
const state = { patches: 0 };

async function mock(page: Page) {
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/documents'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api\/v1\/documents\/?/, '');
      const visible = folders.filter((f) => admits(f, sim.held));
      if (req.method() !== 'GET') {
        state.patches += 1;
        return json(route, { detail: 'Not expected in this capture' }, 400);
      }
      if (path === 'stats/summary') {
        return json(route, {
          total_documents: visible.reduce((sum, f) => sum + f.document_count, 0),
          total_folders: visible.length,
          total_size_bytes: 96_468_992,
          documents_this_month: 4,
        });
      }
      if (path === 'folders/role-options') return json(route, POSITIONS);
      if (path === 'folders') {
        const skip = Number(url.searchParams.get('skip') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 12);
        const level = url.searchParams.get('parent_id') ? [] : visible;
        return json(route, { folders: level.slice(skip, skip + limit), total: level.length, skip, limit });
      }
      if (path === '') {
        const folderId = url.searchParams.get('folder_id');
        const list =
          folderId === LETTER.folder_id && folders.some((f) => f.id === folderId && admits(f, sim.held))
            ? [LETTER]
            : [];
        return json(route, { documents: list, total: list.length, skip: 0, limit: 24 });
      }
      return json(route, { detail: 'Not expected in this capture' }, 400);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/roles/permissions/by-category',
    (route) => json(route, PERMISSION_CATEGORIES)
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-23-folder-rights', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);

  const main = page.getByRole('main');
  const card = (name: string) => main.getByRole('button', { name: new RegExp(`^${name}`) });
  const cards = main.locator('[id^="folder-title-"]');
  const manage = (name: string) => page.getByRole('dialog', { name: `Manage “${name}”` });

  async function openAs(held: readonly string[], first: string) {
    sim.held = held;
    await signIn(page, { permissions: [...held] });
    await mock(page);
    await page.goto('/documents');
    await main.getByRole('heading', { name: 'Documents & Files', level: 1 }).waitFor({ timeout: 15_000 });
    await card(first).waitFor({ timeout: 15_000 });
    await settle(page);
  }

  async function manageButton(name: string): Promise<Locator> {
    const button = card(name).locator('..').getByRole('button', { name: 'Manage folder' });
    await expect(button).toBeVisible();
    return button;
  }

  await openAs(CHIEF, 'Member Separations');

  await recordShots(page, '03-admin-23-folder-rights', async (shot) => {
    await shot('library', async () => {
      // Thirteen: a page holds twelve, and Medical Screening is on the second.
      await expect(cards).toHaveCount(12);
      await expect(main.getByText(/^Showing/)).toContainText(/of\s+13/);
      await expect(card('Finance')).toHaveCount(0);
      await expect(card('History')).toHaveCount(0);
      await page.waitForTimeout(1200);
      await centre(page, card('Member Separations'));
      await page.waitForTimeout(1500);
    });

    await shot(
      'separations',
      async () => {
        await tap(page, card('Member Separations'));
        await main.getByRole('heading', { name: 'Documents in Member Separations' }).waitFor();
        const letter = main.getByTestId(`document-card-${LETTER.id}`);
        await letter.waitFor();
        await expect(letter).toContainText(LETTER.name);
        await centre(page, letter);
        await page.waitForTimeout(2000);
      },
      async () => {
        await page.goto('/documents');
        await card('Member Separations').waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    await shot(
      'rights',
      async () => {
        await tap(page, await manageButton('Member Separations'));
        const dialog = manage('Member Separations');
        await dialog.waitFor();
        await expect(dialog.getByText('A system folder keeps its name and place')).toBeVisible();
        const rights = dialog.getByText('Module rights', { exact: true });
        await centre(page, rights);
        await expect(dialog.getByRole('listitem')).toHaveText(['Manage member profiles']);
        await page.waitForTimeout(2500);
      },
      async () => {
        await tap(page, manage('Member Separations').getByRole('button', { name: 'Cancel' }));
        await manage('Member Separations').waitFor({ state: 'detached' });
        await openAs(TREASURER, 'Finance');
      }
    );

    await shot('treasurer', async () => {
      await expect(cards).toHaveCount(10);
      await expect(card('Member Separations')).toHaveCount(0);
      await expect(card('Training Materials')).toHaveCount(0);
      await centre(page, card('Finance'));
      await page.waitForTimeout(1500);
    });

    await shot(
      'finance',
      async () => {
        await tap(page, await manageButton('Finance'));
        const dialog = manage('Finance');
        await dialog.waitFor();
        await centre(page, dialog.getByText('Module rights', { exact: true }));
        await expect(dialog.getByRole('listitem')).toHaveText([
          'View financial data and budgets',
          'Manage budgets, fiscal years, categories, and process payments',
          'Approve purchase requests, expenses, and check requests',
        ]);
        await page.waitForTimeout(1500);
      },
      async () => {
        await tap(page, manage('Finance').getByRole('button', { name: 'Cancel' }));
        await manage('Finance').waitFor({ state: 'detached' });
        await openAs(FIREFIGHTER, 'Event Attachments');
      }
    );

    await shot('firefighter', async () => {
      await expect(cards).toHaveText([
        'Meeting Minutes',
        'SOPs & Procedures',
        'Policies',
        'Forms & Templates',
        'Reports',
        'Training Materials',
        'General Documents',
        'Member Files',
        'Event Attachments',
        'Medical Screening',
      ]);
      await expect(main.getByRole('button', { name: 'Manage folder' })).toHaveCount(0);
      await page.waitForTimeout(1000);
      await centre(page, card('Event Attachments'));
      await page.waitForTimeout(1500);
    });

    await shot('outro', async () => {
      await centre(page, main.getByRole('heading', { name: 'Folders', exact: true }));
      await page.waitForTimeout(2500);
      expect(state.patches).toBe(0);
    });
  });
});
