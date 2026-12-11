import { test } from '@playwright/test';
import { json, signIn } from './helpers';
import { TABLE_FIT_VIEWPORTS, expectTableFitsItsCard } from './tableFit';

const folder = {
  id: 'folder-general',
  organization_id: 'org-1',
  parent_id: null,
  name: 'General Documents',
  slug: 'general-documents',
  description: null,
  color: null,
  icon: null,
  is_system: true,
  sort_order: 0,
  visibility: 'organization',
  owner_user_id: null,
  allowed_roles: null,
  required_permissions: null,
  document_count: 3,
  created_at: '2026-01-05T15:00:00Z',
  updated_at: '2026-01-05T15:00:00Z',
};

const doc = (id: string, name: string, description: string, fileType: string, extra: Record<string, unknown> = {}) => ({
  id,
  organization_id: 'org-1',
  folder_id: folder.id,
  folder_name: folder.name,
  name,
  description,
  file_name: `${name}.bin`,
  file_size: 12_582_912,
  file_type: fileType,
  has_file: true,
  status: 'active',
  tags: null,
  version: 1,
  uploaded_by: 'user-1',
  uploader_name: 'Alexandra Ayala-Montgomery',
  under_correction_since: null,
  source_type: null,
  created_at: '2026-11-28T15:00:00Z',
  updated_at: '2026-11-28T15:00:00Z',
  ...extra,
});

// Long, realistic names: a document is usually named after its file, and the
// filed minutes carry a meeting's full title.
const documents = [
  doc(
    'doc-1',
    'Standard_Operating_Guideline_Hazardous_Materials_Decontamination_Revision_2026',
    'Adopted by the board after the county hazmat team review; supersedes every earlier revision',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ),
  doc(
    'doc-2',
    'Regular Business Meeting of the Board of Fire Commissioners — November 2026',
    'Meeting minutes from 2026-11-18',
    'text/html',
    { source_type: 'meeting_minutes', source_id: 'minutes-1' }
  ),
  doc('doc-3', 'Annual Apparatus Pump Test Results', 'Engine 1, Engine 2 and Tower Ladder 1', 'application/pdf'),
];

// The documents list view: name with its description, size, type, upload date
// and up to three actions. It sits in its card's horizontal scroller, so a
// table wider than the card scrolls sideways with the bar at the foot of the
// list, and a tablet with the side navigation open gives the card far less
// than the viewport.
test.describe('Documents table fits its card', () => {
  for (const viewport of [{ name: 'iPhone 390x844', width: 390, height: 844 }, ...TABLE_FIT_VIEWPORTS]) {
    test(`/documents list view — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await signIn(page);
      await page.route('**/api/v1/documents/folders**', (route) =>
        route.fulfill(json({ folders: [folder], total: 1, skip: 0, limit: 12 }))
      );
      await page.route('**/api/v1/documents?**', (route) =>
        route.fulfill(json({ documents, total: documents.length, skip: 0, limit: 50 }))
      );
      await page.goto('/documents');

      await page.getByRole('button', { name: /All Documents/ }).click();
      await page.getByRole('button', { name: 'List view' }).click();

      const table = page
        .getByRole('table')
        .filter({ has: page.getByRole('columnheader', { includeHidden: true, name: 'Uploaded', exact: true }) });
      await table.waitFor();
      await expectTableFitsItsCard(table, 'Documents table');
    });
  }
});
