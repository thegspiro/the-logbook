/**
 * Workflow review W53, Documents:
 *
 * - the file picker was `display: none`, so Tab never reached it and the
 *   keyboard could not upload anything;
 * - the upload and delete dialogs were not announced as dialogs;
 * - nothing said which folders members cannot see, so a confidential file
 *   could be filed into a members' folder without anyone noticing.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const mockGetFolders = vi.fn();
const mockGetUploadFolders = vi.fn();
const mockGetDocuments = vi.fn();
const mockGetSummary = vi.fn();

vi.mock('../services/api', () => ({
  documentsService: {
    getFolders: (...args: unknown[]) => mockGetFolders(...args) as unknown,
    getUploadFolders: (...args: unknown[]) => mockGetUploadFolders(...args) as unknown,
    getDocuments: (...args: unknown[]) => mockGetDocuments(...args) as unknown,
    getSummary: (...args: unknown[]) => mockGetSummary(...args) as unknown,
    downloadDocument: vi.fn(),
    uploadDocument: vi.fn(),
    deleteDocument: vi.fn(),
    createFolder: vi.fn(),
  },
}));

const mockAuthState: Record<string, unknown> = { checkPermission: () => true };
vi.mock('../stores/authStore', () => ({
  useAuthStore: (selector?: (state: Record<string, unknown>) => unknown) =>
    selector ? selector(mockAuthState) : mockAuthState,
}));

vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));

import DocumentsPage from './DocumentsPage';

const folder = (id: string, name: string, visibility: string) => ({
  id,
  organization_id: 'org-1',
  name,
  color: '',
  icon: '',
  document_count: 0,
  visibility,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
});

describe('DocumentsPage access cues and keyboard upload (W53)', () => {
  beforeEach(() => {
    mockGetUploadFolders.mockReset();
    mockGetUploadFolders.mockResolvedValue([
      { id: 'f1', path: 'SOPs & Procedures', visibility: 'organization', is_default: false },
      { id: 'f2', path: 'Officer Board', visibility: 'leadership', is_default: false },
    ]);
    mockGetFolders.mockReset();
    mockGetFolders.mockResolvedValue({
      folders: [
        folder('f1', 'SOPs & Procedures', 'organization'),
        folder('f2', 'Officer Board', 'leadership'),
        folder('f3', 'Pat Doe', 'owner'),
      ],
      total: 3,
      skip: 0,
      limit: 12,
    });
    mockGetDocuments.mockReset();
    mockGetDocuments.mockResolvedValue({
      documents: [
        {
          id: 'd1',
          organization_id: 'org-1',
          name: 'hose-test.txt',
          file_name: 'hose-test.txt',
          file_size: 37,
          file_type: 'text/plain',
          has_file: true,
          status: 'active',
          version: 1,
          created_at: '2026-10-04T18:24:16Z',
          updated_at: '2026-10-04T18:24:16Z',
        },
      ],
      total: 1,
      skip: 0,
      limit: 50,
    });
    mockGetSummary.mockReset();
    mockGetSummary.mockResolvedValue({
      total_documents: 1,
      total_folders: 3,
      total_size_bytes: 37,
      documents_this_month: 1,
    });
  });

  it('marks the folders members cannot open, and leaves the rest unmarked', async () => {
    renderWithRouter(<DocumentsPage />);

    const separations = await screen.findByRole('button', { name: /Officer Board/ });
    expect(within(separations).getByText('Document managers only')).toBeInTheDocument();
    expect(within(screen.getByRole('button', { name: /Pat Doe/ })).getByText('Only its owner')).toBeInTheDocument();
    expect(
      within(screen.getByRole('button', { name: /SOPs & Procedures/ })).queryByText(/only/)
    ).not.toBeInTheDocument();
  });

  it('says in the upload folder list which folders are restricted', async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);

    await user.click(await screen.findByRole('button', { name: 'Upload Document' }));
    await screen.findByRole('option', { name: 'SOPs & Procedures' });
    const options = within(screen.getByLabelText('Folder'))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toContain('Officer Board (document managers only)');
    expect(options).toContain('SOPs & Procedures');
  });

  it('lets the keyboard reach the file picker in a named upload dialog', async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);

    await user.click(await screen.findByRole('button', { name: 'Upload Document' }));
    const dialog = screen.getByRole('dialog', { name: 'Upload Document' });
    const picker = within(dialog).getByLabelText('Choose File');
    expect(picker).not.toHaveClass('hidden');

    picker.focus();
    expect(picker).toHaveFocus();
  });

  it('announces the delete confirmation as a named alert dialog', async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);

    await user.click(await screen.findByRole('button', { name: /SOPs & Procedures/ }));
    await user.click(await screen.findByTitle('Delete document'));
    const dialog = screen.getByRole('alertdialog', { name: 'Delete Document' });
    expect(dialog).toHaveAccessibleDescription(/permanently deletes the document/);
  });

  it('says which positions-only and permission-limited folders are restricted', async () => {
    mockGetFolders.mockResolvedValue({
      folders: [
        { ...folder('f1', 'Training Drills', 'organization'), allowed_roles: ['pos-1'] },
        { ...folder('f2', 'Apparatus Files', 'organization'), required_permissions: ['apparatus.view'] },
        {
          ...folder('f3', 'Budget', 'organization'),
          allowed_roles: ['pos-1'],
          required_permissions: ['finance.view'],
        },
      ],
      total: 3,
      skip: 0,
      limit: 12,
    });
    renderWithRouter(<DocumentsPage />);

    const card = await screen.findByRole('button', { name: /Training Drills/ });
    expect(within(card).getByText('Specific positions only')).toBeInTheDocument();
    expect(
      within(screen.getByRole('button', { name: /Apparatus Files/ })).getByText('Needs a permission')
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('button', { name: /Budget/ })).getByText('Specific positions only · Needs a permission')
    ).toBeInTheDocument();
  });

  it('keeps the documents already shown when the next page fails', async () => {
    const first = await (mockGetDocuments() as Promise<{ documents: unknown[] }>);
    mockGetDocuments.mockReset();
    mockGetDocuments.mockResolvedValueOnce({ ...first, total: 2 });
    mockGetDocuments.mockRejectedValueOnce(new Error('down'));
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);

    await user.click(await screen.findByRole('button', { name: /SOPs & Procedures/ }));
    await user.click(await screen.findByRole('button', { name: 'Load more' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load more documents/);
    expect(screen.getByText('hose-test.txt')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('offers the folders again after they fail to load', async () => {
    mockGetFolders.mockRejectedValueOnce(new Error('down'));
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);

    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /Officer Board/ })).toBeInTheDocument();
  });
});
