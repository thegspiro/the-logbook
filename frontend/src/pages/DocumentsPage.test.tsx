import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiError, renderWithRouter } from '../test/utils';
import type { DocumentRecord } from '../services/formsServices';

const mockGetFolders = vi.fn();
const mockGetUploadFolders = vi.fn();
const mockGetDocuments = vi.fn();
const mockGetSummary = vi.fn();
const mockDownloadDocument = vi.fn();
const mockCreateFolder = vi.fn();
const mockGetAdminOnlyFolders = vi.fn();
const mockUploadDocument = vi.fn();
const mockSaveFile = vi.fn();

vi.mock('../services/api', () => ({
  documentsService: {
    getFolders: (...args: unknown[]) => mockGetFolders(...args) as unknown,
    getUploadFolders: (...args: unknown[]) => mockGetUploadFolders(...args) as unknown,
    getDocuments: (...args: unknown[]) => mockGetDocuments(...args) as unknown,
    getSummary: (...args: unknown[]) => mockGetSummary(...args) as unknown,
    downloadDocument: (...args: unknown[]) => mockDownloadDocument(...args) as unknown,
    uploadDocument: (...args: unknown[]) => mockUploadDocument(...args) as unknown,
    deleteDocument: vi.fn(),
    createFolder: (...args: unknown[]) => mockCreateFolder(...args) as unknown,
    getAdminOnlyFolders: (...args: unknown[]) => mockGetAdminOnlyFolders(...args) as unknown,
    // Read by the folder access fields when a folder dialog opens.
    getFolderRoleOptions: () => Promise.resolve([{ id: 'pos-qm', slug: 'quartermaster', name: 'Quartermaster' }]),
  },
  roleService: {
    getPermissionsByCategory: () => Promise.resolve([]),
  },
}));

const mockAuthState: Record<string, unknown> = {
  checkPermission: vi.fn().mockReturnValue(true),
};
vi.mock('../stores/authStore', () => ({
  useAuthStore: vi.fn((selector?: (state: Record<string, unknown>) => unknown) =>
    selector ? selector(mockAuthState) : mockAuthState
  ),
}));

vi.mock('../utils/fileDownload', () => ({
  saveFile: (...args: unknown[]) => mockSaveFile(...args) as unknown,
}));

vi.mock('../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

// Import AFTER mocks
import DocumentsPage from './DocumentsPage';

function makeDocument(overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    id: 'd1',
    organization_id: 'org-1',
    name: 'Roster.pdf',
    file_name: 'Roster.pdf',
    file_size: 1024,
    file_type: 'application/pdf',
    has_file: true,
    status: 'active',
    version: 1,
    created_at: '2026-08-01T00:00:00Z',
    updated_at: '2026-08-01T00:00:00Z',
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  // vi.clearAllMocks() clears call history, not implementations, so a test that
  // makes this return false would otherwise leak into every test after it
  // (CLAUDE.md pitfall #28). Most of this file assumes documents.manage.
  mockAuthState.checkPermission = vi.fn().mockReturnValue(true);
  mockGetUploadFolders.mockReset();
  mockGetUploadFolders.mockResolvedValue([{ id: 'f1', path: 'SOPs', visibility: 'organization', is_default: false }]);
  mockGetFolders.mockReset();
  mockGetDocuments.mockReset();
  mockGetSummary.mockReset();
  mockDownloadDocument.mockReset();
  mockCreateFolder.mockReset();
  mockGetAdminOnlyFolders.mockReset();
  mockUploadDocument.mockReset();
  mockSaveFile.mockReset();
  mockGetAdminOnlyFolders.mockResolvedValue([]);
  mockGetFolders.mockResolvedValue({
    folders: [{ id: 'f1', name: 'SOPs', document_count: 0 }],
    total: 1,
    skip: 0,
    limit: 12,
  });
  mockGetDocuments.mockResolvedValue({ documents: [], total: 0, skip: 0, limit: 50 });
  mockCreateFolder.mockResolvedValue({ id: 'created' });
  mockGetSummary.mockResolvedValue({
    total_documents: 1,
    total_folders: 1,
    total_size_bytes: 1024,
    documents_this_month: 1,
  });
});

describe('DocumentsPage', () => {
  it('keeps folder browsing available and retries a failed summary', async () => {
    const user = userEvent.setup();
    mockGetSummary.mockRejectedValueOnce(new Error('summary unavailable')).mockResolvedValueOnce({
      total_documents: 7,
      total_folders: 3,
      total_size_bytes: 2048,
      documents_this_month: 2,
    });

    renderWithRouter(<DocumentsPage />);

    expect(await screen.findByText('Unable to load document totals.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sops/i })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(mockGetSummary).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByText('7')).toBeInTheDocument();
    expect(screen.getByText('2.0 KB')).toBeInTheDocument();
    expect(screen.queryByText('Unable to load document totals.')).not.toBeInTheDocument();
  });

  it('lists a folderless document under "All Documents" (DOC-22)', async () => {
    const user = userEvent.setup();
    // A folderless upload has folder_id undefined and is only ever returned
    // when the caller asks for every document, not a specific folder_id.
    mockGetDocuments.mockResolvedValue({
      documents: [makeDocument({ id: 'd-no-folder', name: 'Org-level notice.pdf' })],
      total: 1,
      skip: 0,
      limit: 20,
    });

    renderWithRouter(<DocumentsPage />);

    const allDocsButton = await screen.findByRole('button', { name: /all documents/i });
    await user.click(allDocsButton);

    await waitFor(() => {
      expect(mockGetDocuments).toHaveBeenCalledWith({ skip: 0, limit: 50 });
    });
    expect(await screen.findByText('Org-level notice.pdf')).toBeInTheDocument();
  });

  it('hides the Download action for a generated document with no file (DOC-23)', async () => {
    const user = userEvent.setup();
    mockGetDocuments.mockResolvedValue({
      documents: [
        makeDocument({ id: 'd-upload', name: 'Uploaded.pdf', has_file: true }),
        makeDocument({ id: 'd-generated', name: 'Meeting Minutes', has_file: false, file_name: '' }),
      ],
      total: 2,
      skip: 0,
      limit: 20,
    });

    renderWithRouter(<DocumentsPage />);

    const folderButton = await screen.findByRole('button', { name: /sops/i });
    await user.click(folderButton);

    await screen.findByText('Uploaded.pdf');
    const generatedCard = screen.getByTestId('document-card-d-generated');
    expect(within(generatedCard).queryByTitle('Download document')).not.toBeInTheDocument();

    const uploadedCard = screen.getByTestId('document-card-d-upload');
    expect(within(uploadedCard).getByTitle('Download document')).toBeInTheDocument();
  });

  it.each(['Grid view', 'List view'])('opens and downloads filed minutes in %s', async (view) => {
    const user = userEvent.setup();
    const name = 'September meeting minutes';
    const html = '<h1>Adopted minutes</h1><p><a href="/events">Meeting event</a></p>';
    const file = { blob: { text: async () => html }, filename: '2026-09-15_September-meeting-minutes.html' };
    mockDownloadDocument.mockResolvedValue(file);
    mockGetDocuments.mockResolvedValue({
      documents: [
        makeDocument({
          id: 'filed-minutes',
          name,
          file_name: '',
          file_type: 'text/html',
          file_size: 257,
          source_type: 'meeting_minutes',
        }),
      ],
      total: 1,
      skip: 0,
      limit: 50,
    });

    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));
    await user.click(screen.getByRole('button', { name: view }));

    expect(await screen.findByText('257 B')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name }));
    const dialog = await screen.findByRole('dialog', { name });
    const preview = await within(dialog).findByTitle(`Preview of ${name}`);
    const headerClose = within(dialog).getByRole('button', { name: 'Close modal' });
    const footerClose = within(dialog).getByRole('button', { name: /^Close$/ });
    headerClose.focus();
    await user.tab();
    expect(preview).toHaveFocus();
    footerClose.focus();
    await user.tab();
    expect(headerClose).toHaveFocus();
    expect(preview).toHaveAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
    expect(preview).toHaveAttribute('srcdoc', expect.stringContaining(`<base target="_blank">${html}`));
    expect(preview).toHaveAttribute(
      'srcdoc',
      expect.stringContaining("default-src 'none'; style-src 'unsafe-inline'; img-src data:")
    );
    expect(mockDownloadDocument).toHaveBeenCalledWith('filed-minutes', name);
    expect(mockSaveFile).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    await user.click(screen.getByTitle('Download document'));
    await waitFor(() => expect(mockSaveFile).toHaveBeenCalledWith(file));
  });

  it('sends a History document to History instead of offering to delete it', async () => {
    const user = userEvent.setup();
    mockGetDocuments.mockResolvedValue({
      documents: [
        makeDocument({ id: 'd-plain', name: 'Roster.pdf' }),
        makeDocument({ id: 'd-history', name: 'Letter of thanks', source_type: 'history_document' }),
      ],
      total: 2,
      skip: 0,
      limit: 20,
    });

    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));

    const historyCard = await screen.findByTestId('document-card-d-history');
    expect(within(historyCard).getByRole('link', { name: 'Managed in History' })).toHaveAttribute(
      'href',
      '/history/documents/d-history'
    );
    expect(within(historyCard).queryByTitle('Delete document')).not.toBeInTheDocument();
    // Its file can still be downloaded by whoever may open the folder.
    expect(within(historyCard).getByTitle('Download document')).toBeInTheDocument();

    const plainCard = screen.getByTestId('document-card-d-plain');
    expect(within(plainCard).getByTitle('Delete document')).toBeInTheDocument();
    expect(within(plainCard).queryByRole('link', { name: 'Managed in History' })).not.toBeInTheDocument();
  });

  it('downloads a document via the service when Download is clicked', async () => {
    const user = userEvent.setup();
    mockGetDocuments.mockResolvedValue({
      documents: [makeDocument({ id: 'd1', name: 'Roster.pdf' })],
      total: 1,
      skip: 0,
      limit: 20,
    });
    const blob = new Blob(['bytes'], { type: 'application/pdf' });
    mockDownloadDocument.mockResolvedValue({ blob, filename: '2026-08-01_SOPs_Roster.pdf' });

    renderWithRouter(<DocumentsPage />);
    const folderButton = await screen.findByRole('button', { name: /sops/i });
    await user.click(folderButton);

    const downloadButton = await screen.findByTitle('Download document');
    await user.click(downloadButton);

    await waitFor(() => {
      expect(mockDownloadDocument).toHaveBeenCalledWith('d1', 'Roster.pdf');
    });
    // Saved under the name the server chose, not the uploader's file name.
    expect(mockSaveFile).toHaveBeenCalledWith({ blob, filename: '2026-08-01_SOPs_Roster.pdf' });
  });

  it('offers the document name as the fallback when the record has no file name', async () => {
    const user = userEvent.setup();
    mockGetDocuments.mockResolvedValue({
      documents: [makeDocument({ id: 'd1', name: 'Pump manual', file_name: null })],
      total: 1,
      skip: 0,
      limit: 20,
    });
    mockDownloadDocument.mockResolvedValue({ blob: new Blob(['x']), filename: 'Pump manual' });

    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));
    await user.click(await screen.findByTitle('Download document'));

    await waitFor(() => {
      expect(mockDownloadDocument).toHaveBeenCalledWith('d1', 'Pump manual');
    });
    expect(screen.queryByText(/null/)).not.toBeInTheDocument();
  });

  it('retains the total and loads the next result set', async () => {
    const user = userEvent.setup();
    const firstPage = Array.from({ length: 50 }, (_, index) =>
      makeDocument({ id: `d-${index + 1}`, name: `Document ${index + 1}` })
    );
    mockGetDocuments
      .mockResolvedValueOnce({ documents: firstPage, total: 51, skip: 0, limit: 50 })
      .mockResolvedValueOnce({
        documents: [makeDocument({ id: 'd-51', name: 'Document 51' })],
        total: 51,
        skip: 50,
        limit: 50,
      });

    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));

    expect(await screen.findByText('Showing 1–50 of 51')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Load more' }));

    expect(await screen.findByText('Document 51')).toBeInTheDocument();
    expect(screen.getByText('Showing 1–51 of 51')).toBeInTheDocument();
    expect(mockGetDocuments).toHaveBeenLastCalledWith({ folder_id: 'f1', skip: 50, limit: 50 });
  });

  it('sends a trimmed, debounced search and resets pagination', async () => {
    const user = userEvent.setup();
    mockGetDocuments
      .mockResolvedValueOnce({
        documents: [makeDocument({ id: 'first', name: 'First page' })],
        total: 75,
        skip: 0,
        limit: 50,
      })
      .mockResolvedValueOnce({
        documents: [makeDocument({ id: 'match', name: 'Incident report' })],
        total: 1,
        skip: 0,
        limit: 50,
      });

    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));
    await screen.findByText('First page');
    await user.type(screen.getByRole('textbox', { name: 'Search documents' }), '  incident  ');

    await waitFor(
      () => {
        expect(mockGetDocuments).toHaveBeenLastCalledWith({
          folder_id: 'f1',
          skip: 0,
          limit: 50,
          search: 'incident',
        });
      },
      { timeout: 1500 }
    );
    expect(await screen.findByText('Incident report')).toBeInTheDocument();
    expect(screen.getByText('Showing 1–1 of 1')).toBeInTheDocument();
  });

  it('says a search found nothing rather than calling the folder empty', async () => {
    const user = userEvent.setup();
    mockGetDocuments
      .mockResolvedValueOnce({ documents: [makeDocument({ name: 'SOP' })], total: 1, skip: 0, limit: 50 })
      .mockResolvedValueOnce({ documents: [], total: 0, skip: 0, limit: 50 });

    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));
    await screen.findByText('SOP');
    await user.type(screen.getByRole('textbox', { name: 'Search documents' }), 'nothing');

    expect(await screen.findByText('No Matching Documents', {}, { timeout: 1500 })).toBeInTheDocument();
    expect(screen.getByText('Try a different search.')).toBeInTheDocument();
    expect(screen.queryByText('No Documents in This Folder')).not.toBeInTheDocument();
    expect(screen.queryByText('Upload a document to add it to this folder.')).not.toBeInTheDocument();
  });

  it('resets to the first page when the selected folder changes', async () => {
    const user = userEvent.setup();
    mockGetFolders.mockResolvedValue({
      folders: [
        { id: 'f1', name: 'SOPs', document_count: 1 },
        { id: 'f2', name: 'Policies', document_count: 0 },
      ],
      total: 2,
      skip: 0,
      limit: 12,
    });
    mockGetDocuments
      .mockResolvedValueOnce({ documents: [makeDocument({ name: 'SOP' })], total: 1, skip: 0, limit: 50 })
      .mockResolvedValueOnce({ documents: [], total: 0, skip: 0, limit: 50 });

    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));
    await waitFor(() => expect(mockGetDocuments).toHaveBeenCalledWith({ folder_id: 'f1', skip: 0, limit: 50 }));
    await user.click(screen.getByRole('button', { name: 'All Folders' }));
    await user.click(screen.getByRole('button', { name: /policies/i }));

    expect(await screen.findByText('No Documents in This Folder')).toBeInTheDocument();
    expect(mockGetDocuments).toHaveBeenLastCalledWith({ folder_id: 'f2', skip: 0, limit: 50 });
  });

  it('does not allow an older search response to replace newer results', async () => {
    const user = userEvent.setup();
    let resolveInitial: ((value: object) => void) | undefined;
    const initialResponse = new Promise<object>((resolve) => {
      resolveInitial = resolve;
    });
    mockGetDocuments.mockReturnValueOnce(initialResponse).mockResolvedValueOnce({
      documents: [makeDocument({ id: 'new', name: 'Newest result' })],
      total: 1,
      skip: 0,
      limit: 50,
    });

    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));
    await user.type(screen.getByRole('textbox', { name: 'Search documents' }), 'new');
    expect(await screen.findByText('Newest result', {}, { timeout: 1500 })).toBeInTheDocument();

    resolveInitial?.({
      documents: [makeDocument({ id: 'old', name: 'Stale result' })],
      total: 1,
      skip: 0,
      limit: 50,
    });
    await waitFor(() => expect(screen.queryByText('Stale result')).not.toBeInTheDocument());
    expect(screen.getByText('Newest result')).toBeInTheDocument();
  });

  it('loads child folders and documents for each entered level', async () => {
    const user = userEvent.setup();
    mockGetFolders.mockImplementation((params?: { parent_id?: string }) =>
      Promise.resolve(
        params?.parent_id === 'f1'
          ? { folders: [{ id: 'f2', name: 'Training', document_count: 0 }], total: 1 }
          : params?.parent_id === 'f2'
            ? { folders: [], total: 0 }
            : { folders: [{ id: 'f1', name: 'SOPs', document_count: 0 }], total: 1 }
      )
    );
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));
    await user.click(await screen.findByRole('button', { name: /training/i }));

    await waitFor(() => expect(mockGetFolders).toHaveBeenCalledWith({ parent_id: 'f2', skip: 0, limit: 12 }));
    expect(mockGetDocuments).toHaveBeenCalledWith({ folder_id: 'f2', skip: 0, limit: 50 });
  });

  // App review B8 pass 7, DOC2-17: any failed folder load ejected the user
  // with "It may have been deleted, or you no longer have access", a network
  // blip or a 503 included.
  it('stays in a folder whose contents failed to load, rather than calling it deleted', async () => {
    const user = userEvent.setup();
    mockGetFolders.mockImplementation((params?: { parent_id?: string }) =>
      params?.parent_id === 'f1'
        ? Promise.reject(createMockApiError('Service unavailable', 503))
        : Promise.resolve({ folders: [{ id: 'f1', name: 'SOPs', document_count: 0 }], total: 1 })
    );
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));

    await waitFor(() => expect(mockGetFolders).toHaveBeenCalledWith({ parent_id: 'f1', skip: 0, limit: 12 }));
    expect(screen.queryByText(/It may have been deleted/)).not.toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: /breadcrumb/i })).toHaveTextContent('SOPs');
  });

  it('leaves a folder the server says is gone', async () => {
    const user = userEvent.setup();
    mockGetFolders.mockImplementation((params?: { parent_id?: string }) =>
      params?.parent_id === 'f1'
        ? Promise.reject(createMockApiError('Folder not found', 404))
        : Promise.resolve({ folders: [{ id: 'f1', name: 'SOPs', document_count: 0 }], total: 1 })
    );
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));

    expect(await screen.findByText(/It may have been deleted/)).toBeInTheDocument();
  });

  it('traverses ancestors with accessible breadcrumb labels', async () => {
    const user = userEvent.setup();
    mockGetFolders.mockImplementation((params?: { parent_id?: string }) =>
      Promise.resolve(
        params?.parent_id === 'f1'
          ? { folders: [{ id: 'f2', name: 'Training', document_count: 0 }], total: 1 }
          : { folders: [{ id: 'f1', name: 'SOPs', document_count: 0 }], total: 1 }
      )
    );
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));
    await user.click(await screen.findByRole('button', { name: /training/i }));
    await user.click(screen.getByRole('button', { name: 'Go to folder SOPs' }));

    await waitFor(() => expect(mockGetFolders).toHaveBeenLastCalledWith({ parent_id: 'f1', skip: 0, limit: 12 }));
    expect(screen.queryByText('Training', { selector: '[aria-current="page"]' })).not.toBeInTheDocument();
  });

  it('creates folders under the visible parent and root from All Documents', async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));
    await user.click(screen.getByRole('button', { name: /new folder/i }));
    expect(within(screen.getByRole('dialog')).getByText('SOPs', { selector: 'span' })).toBeInTheDocument();
    await user.type(screen.getByLabelText(/folder name/i), 'Operations');
    await user.click(screen.getByRole('button', { name: /^create folder$/i }));
    await waitFor(() => expect(mockCreateFolder).toHaveBeenCalledWith({ name: 'Operations', parent_id: 'f1' }));

    await user.click(screen.getByRole('button', { name: 'Go to root folders' }));
    await user.click(screen.getByRole('button', { name: /all documents/i }));
    await user.click(screen.getByRole('button', { name: /new folder/i }));
    expect(screen.getByText(/folders created from all documents are placed at the root/i)).toBeInTheDocument();
  });

  it('sets access when creating a folder, so it is never open in between', async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /new folder/i }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/folder name/i), 'Stores');
    await user.click(within(dialog).getByRole('radio', { name: 'Specific positions' }));
    // Forms review F-3: the button used to grey out here; pressing it now
    // says what it is waiting for, and sends nothing.
    await user.click(within(dialog).getByRole('button', { name: /^create folder$/i }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Choose at least one position who can open the folder.'
    );
    expect(mockCreateFolder).not.toHaveBeenCalled();
    await user.click(await within(dialog).findByRole('checkbox', { name: 'Quartermaster' }));
    await user.click(within(dialog).getByRole('button', { name: /^create folder$/i }));

    await waitFor(() => expect(mockCreateFolder).toHaveBeenCalledWith({ name: 'Stores', allowed_roles: ['pos-qm'] }));
  });

  it('names a missing folder name on an empty save and focuses it', async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /new folder/i }));
    const dialog = screen.getByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: /^create folder$/i }));

    const name = within(dialog).getByLabelText(/folder name/i);
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription('Enter a name for the folder.');
    expect(name).toHaveFocus();
    expect(mockCreateFolder).not.toHaveBeenCalled();
  });

  it('confirms a folder only full administrators could open, then creates it', async () => {
    const user = userEvent.setup();
    mockCreateFolder.mockRejectedValueOnce({
      response: { status: 400, data: { detail: 'No active member could open this folder', code: 'LB-DOC-001' } },
    });
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /new folder/i }));
    await user.type(screen.getByLabelText(/folder name/i), 'Command staff');
    await user.click(screen.getByRole('button', { name: /^create folder$/i }));
    await user.click(await screen.findByRole('button', { name: 'Save for administrators only' }));

    await waitFor(() =>
      expect(mockCreateFolder).toHaveBeenLastCalledWith({ name: 'Command staff', confirm_admin_only: true })
    );
  });

  it('keeps the create dialog open with the server’s reason when it is refused', async () => {
    const user = userEvent.setup();
    mockCreateFolder.mockRejectedValueOnce({
      response: { status: 400, data: { detail: 'These settings would shut you out of this folder.' } },
    });
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /new folder/i }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/folder name/i), 'Stores');
    await user.click(within(dialog).getByRole('button', { name: /^create folder$/i }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('shut you out');
  });

  it('puts a server refusal on the folder name and creates nothing', async () => {
    const user = userEvent.setup();
    mockCreateFolder.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'name', message: 'Value is too long.' }] } },
    });
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /new folder/i }));
    const dialog = screen.getByRole('dialog');
    // Enter submits: the dialog is a real form (forms review F-7).
    await user.type(within(dialog).getByLabelText(/folder name/i), 'Stores{Enter}');

    const name = within(dialog).getByLabelText(/folder name/i);
    await waitFor(() => expect(name).toHaveAccessibleDescription('Value is too long.'));
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAttribute('maxLength', '255');
    expect(within(dialog).queryByText(/name: Value/)).not.toBeInTheDocument();
  });

  it('flags an empty folder name on the field instead of a greyed-out button', async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /new folder/i }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^create folder$/i }));

    const name = within(dialog).getByLabelText(/folder name/i);
    expect(name).toHaveAccessibleDescription('Enter a name for the folder.');
    await waitFor(() => expect(name).toHaveFocus());
    expect(mockCreateFolder).not.toHaveBeenCalled();
  });

  it('asks before Escape discards a half-typed folder', async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /new folder/i }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/folder name/i), 'Stores');
    await user.keyboard('{Escape}');

    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(within(dialog).getByLabelText(/folder name/i)).toHaveValue('Stores');
  });

  it('asks before Cancel discards an upload with a document name typed', async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /upload document/i }));
    const dialog = screen.getByRole('dialog', { name: 'Upload Document' });
    await user.type(within(dialog).getByLabelText('Document Name'), 'Hose test log');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(within(dialog).getByLabelText('Document Name')).toHaveValue('Hose test log');
  });

  it('shows the current folder as the selected upload destination', async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));
    await user.click(screen.getByRole('button', { name: /upload document/i }));

    expect(await screen.findByRole('option', { name: 'SOPs (current)' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Folder' })).toHaveValue('f1');
  });

  it('files nothing until a folder is chosen when the one on screen takes no uploads', async () => {
    mockGetUploadFolders.mockResolvedValue([
      { id: 'g', path: 'General Documents', visibility: 'organization', is_default: true },
    ]);
    mockUploadDocument.mockResolvedValue({});
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));
    await user.click(screen.getByRole('button', { name: /upload document/i }));
    const dialog = screen.getByRole('dialog', { name: 'Upload Document' });
    expect(await within(dialog).findByText('SOPs does not take uploads. Choose another folder.')).toBeInTheDocument();

    await user.upload(
      within(dialog).getByLabelText(/file/i, { selector: 'input[type="file"]' }),
      new File(['x'], 'a.pdf')
    );
    await user.click(within(dialog).getByRole('button', { name: 'Upload' }));
    expect(within(dialog).getByText('Choose the folder to file this in.')).toBeInTheDocument();
    expect(mockUploadDocument).not.toHaveBeenCalled();

    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Folder' }), '');
    await user.click(within(dialog).getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(mockUploadDocument).toHaveBeenCalled());
  });

  it('keeps the folder selected when only its documents fail to load', async () => {
    const user = userEvent.setup();
    mockGetDocuments.mockRejectedValue(new Error('documents unavailable'));
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));

    expect(await screen.findByText(/could not load documents/i)).toBeInTheDocument();
    expect(screen.getByText('SOPs', { selector: '[aria-current="page"]' })).toBeInTheDocument();
  });

  describe('without documents.manage', () => {
    beforeEach(() => {
      mockAuthState.checkPermission = vi.fn().mockReturnValue(false);
    });

    it('offers no upload or folder controls', async () => {
      renderWithRouter(<DocumentsPage />);

      await screen.findByRole('button', { name: /sops/i });
      expect(screen.queryByRole('button', { name: /Upload Document/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /New Folder/i })).not.toBeInTheDocument();
    });

    it('leaves the page blank when the library is empty', async () => {
      mockGetFolders.mockResolvedValue({ folders: [], total: 0, skip: 0, limit: 12 });
      renderWithRouter(<DocumentsPage />);

      // The card's copy and its action are both invitations to start
      // uploading, so a member gets neither.
      await waitFor(() => expect(mockGetFolders).toHaveBeenCalled());
      await waitFor(() => expect(screen.queryByText('Start Your Document Library')).not.toBeInTheDocument());
      expect(screen.queryByText(/Upload SOPs, policies, and department files/i)).not.toBeInTheDocument();
    });

    it('still reports an empty folder, without telling them to upload', async () => {
      const user = userEvent.setup();
      mockGetDocuments.mockResolvedValue({ documents: [], total: 0, skip: 0, limit: 50 });
      renderWithRouter(<DocumentsPage />);

      await user.click(await screen.findByRole('button', { name: /sops/i }));

      // They opened the folder deliberately, so the emptiness is reported;
      // only the upload instruction is withheld.
      expect(await screen.findByText('No Documents in This Folder')).toBeInTheDocument();
      expect(screen.queryByText('Upload a document to add it to this folder.')).not.toBeInTheDocument();
    });
  });

  it('offers the upload prompt to a manager with an empty library', async () => {
    mockGetFolders.mockResolvedValue({ folders: [], total: 0, skip: 0, limit: 12 });
    renderWithRouter(<DocumentsPage />);

    expect(await screen.findByText('Start Your Document Library')).toBeInTheDocument();
    expect(screen.getByText(/Upload SOPs, policies, and department files/i)).toBeInTheDocument();
  });

  describe('folder pagination', () => {
    const page = (ids: string[], total: number, skip: number) => ({
      folders: ids.map((id) => ({ id, name: `Folder ${id}`, document_count: 0 })),
      total,
      skip,
      limit: 12,
    });

    beforeEach(() => {
      mockGetFolders.mockReset();
    });

    it('does not offer pagination for a level that fits on one page', async () => {
      mockGetFolders.mockResolvedValue(page(['f1'], 1, 0));

      renderWithRouter(<DocumentsPage />);

      await screen.findByRole('button', { name: /folder f1/i });
      expect(screen.queryByRole('navigation', { name: /pagination/i })).not.toBeInTheDocument();
    });

    it('pages a level without leaving it', async () => {
      const user = userEvent.setup();
      mockGetFolders.mockImplementation((params?: { skip?: number }) =>
        Promise.resolve(params?.skip === 12 ? page(['f13'], 13, 12) : page(['f1'], 13, 0))
      );

      renderWithRouter(<DocumentsPage />);
      await screen.findByRole('button', { name: /folder f1/i });
      await user.click(screen.getByRole('button', { name: 'Next page' }));

      expect(await screen.findByRole('button', { name: /folder f13/i })).toBeInTheDocument();
      // The level did not change, so the parent stays as it was and only the
      // offset moves.
      expect(mockGetFolders).toHaveBeenLastCalledWith({ skip: 12, limit: 12 });
    });

    it('starts a newly entered level at its first page', async () => {
      // Regression guard: folderSkip is page state, not level state. Carrying
      // page 2's offset into a child that has one page shows an empty folder
      // that is not empty.
      const user = userEvent.setup();
      mockGetFolders.mockImplementation((params?: { parent_id?: string; skip?: number }) => {
        if (params?.parent_id === 'f13') return Promise.resolve(page(['child'], 1, 0));
        return Promise.resolve(params?.skip === 12 ? page(['f13'], 13, 12) : page(['f1'], 13, 0));
      });

      renderWithRouter(<DocumentsPage />);
      await screen.findByRole('button', { name: /folder f1/i });
      await user.click(screen.getByRole('button', { name: 'Next page' }));
      await user.click(await screen.findByRole('button', { name: /folder f13/i }));

      await waitFor(() => expect(mockGetFolders).toHaveBeenLastCalledWith({ parent_id: 'f13', skip: 0, limit: 12 }));
      expect(await screen.findByRole('button', { name: /folder child/i })).toBeInTheDocument();
    });

    it('reports the level total, not the page length', async () => {
      // A full page of twelve out of thirty. Measuring the returned array for
      // the total would call it "of 12" and hide the other eighteen behind a
      // control that thinks there is nowhere to go.
      // Zero-padded so "Folder f01" cannot also match f10 through f12.
      const ids = Array.from({ length: 12 }, (_unused, index) => `f${String(index + 1).padStart(2, '0')}`);
      mockGetFolders.mockResolvedValue(page(ids, 30, 0));

      renderWithRouter(<DocumentsPage />);

      await screen.findByRole('button', { name: /folder f01/i });
      // The count is split across spans, so match on the assembled text.
      const range = await screen.findByText(
        (_content, element) => element?.textContent?.replace(/\s+/g, ' ').trim() === 'Showing 1 – 12 of 30'
      );
      expect(range).toBeInTheDocument();
    });
  });

  it('ignores stale child-folder responses after returning to root', async () => {
    const user = userEvent.setup();
    let resolveChildren: ((value: object) => void) | undefined;
    mockGetFolders.mockImplementation((params?: { parent_id?: string }) => {
      if (params?.parent_id === 'f1') return new Promise<object>((resolve) => (resolveChildren = resolve));
      return Promise.resolve({ folders: [{ id: 'f1', name: 'SOPs', document_count: 0 }], total: 1 });
    });
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));
    await user.click(screen.getByRole('button', { name: 'Go to root folders' }));
    resolveChildren?.({ folders: [{ id: 'f2', name: 'Stale child', document_count: 0 }], total: 1 });

    await waitFor(() => expect(screen.queryByText('Stale child')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /sops/i })).toBeInTheDocument();
  });
});

describe('DocumentsPage folder management (W53-4)', () => {
  it('offers Manage folder on each card to a documents manager, opening its settings', async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);

    const manage = await screen.findByRole('button', { name: 'Manage folder' });
    expect(manage).toHaveAccessibleDescription('SOPs');
    await user.click(manage);

    expect(await screen.findByRole('dialog', { name: 'Manage “SOPs”' })).toBeInTheDocument();
  });

  it('offers no folder management without documents.manage', async () => {
    mockAuthState.checkPermission = vi.fn().mockReturnValue(false);
    renderWithRouter(<DocumentsPage />);

    await screen.findByRole('button', { name: /sops/i });
    expect(screen.queryByRole('button', { name: 'Manage folder' })).not.toBeInTheDocument();
  });
});

describe('DocumentsPage minutes being corrected (MM-17)', () => {
  const corrected = makeDocument({
    id: 'd-minutes',
    name: 'October Business Meeting',
    has_file: false,
    file_name: '',
    under_correction_since: '2026-10-12T15:00:00Z',
  });
  const current = makeDocument({ id: 'd-current', name: 'September Business Meeting', has_file: false });

  beforeEach(() => {
    mockGetDocuments.mockReset();
    mockGetDocuments.mockResolvedValue({ documents: [corrected, current], total: 2, skip: 0, limit: 20 });
  });

  it('keeps the document listed but marks it as being corrected', async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));

    const card = await screen.findByTestId('document-card-d-minutes');
    const notice = within(card).getByRole('status');
    expect(notice).toHaveTextContent('Being corrected.');
    expect(notice).toHaveTextContent('These minutes were reopened for correction on Oct 12, 2026.');
    expect(notice).toHaveTextContent('A corrected version will replace this document when it is approved.');
    expect(within(card).getByText('October Business Meeting')).toBeInTheDocument();
    expect(within(screen.getByTestId('document-card-d-current')).queryByRole('status')).not.toBeInTheDocument();
  });

  it('marks it in the list view too', async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));
    await screen.findByText('October Business Meeting');
    await user.click(screen.getByRole('button', { name: 'List view' }));

    const table = screen.getByRole('table');
    expect(within(table).getAllByText(/reopened for correction on Oct 12, 2026/)).toHaveLength(1);
  });
});

describe('DocumentsPage folders only administrators can open (decision 30)', () => {
  it('lists them for a full administrator', async () => {
    mockGetAdminOnlyFolders.mockResolvedValue([
      {
        id: 'f-qm',
        organization_id: 'org-1',
        name: 'Quartermaster files',
        color: '#3B82F6',
        icon: 'folder',
        document_count: 0,
        created_at: '2026-10-01T00:00:00Z',
        updated_at: '2026-10-01T00:00:00Z',
      },
    ]);
    renderWithRouter(<DocumentsPage />);

    expect(await screen.findByText('A folder only full administrators can open')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change who can open Quartermaster files' })).toBeInTheDocument();
  });

  it('does not ask for them for a documents manager who is not a full administrator', async () => {
    mockAuthState.checkPermission = vi.fn((permission: string) => permission !== '*');
    renderWithRouter(<DocumentsPage />);

    await screen.findByRole('button', { name: /sops/i });
    expect(mockGetAdminOnlyFolders).not.toHaveBeenCalled();
  });
});

describe('DocumentsPage document type (W53-6)', () => {
  const word = makeDocument({
    id: 'd-word',
    name: 'Bylaws',
    file_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });

  beforeEach(() => {
    mockGetDocuments.mockReset();
    mockGetDocuments.mockResolvedValue({ documents: [word], total: 1, skip: 0, limit: 20 });
  });

  it('names the type on the card rather than printing its MIME type', async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));

    const card = await screen.findByTestId('document-card-d-word');
    expect(within(card).getByText('Word')).toBeInTheDocument();
    expect(within(card).queryByText(/application\//i)).not.toBeInTheDocument();
  });

  it('names it in the list view too', async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));
    await screen.findByText('Bylaws');
    await user.click(screen.getByRole('button', { name: 'List view' }));

    const table = screen.getByRole('table');
    expect(within(table).getByText('Word')).toBeInTheDocument();
    expect(within(table).queryByText(/application\//i)).not.toBeInTheDocument();
  });
});

describe('DocumentsPage list view names (long names)', () => {
  const longName = 'Standard Operating Guideline 214 — Hazardous Materials Decontamination Corridor Setup and Teardown';
  const longDescription = 'Applies to every apparatus responding to a level A or level B hazardous materials incident.';

  beforeEach(() => {
    mockGetDocuments.mockReset();
    mockGetDocuments.mockResolvedValue({
      documents: [makeDocument({ id: 'd-long', name: longName, description: longDescription })],
      total: 1,
      skip: 0,
      limit: 20,
    });
  });

  it('gives a truncated name and description their full text as a title', async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: /sops/i }));
    await screen.findByText(longName);
    await user.click(screen.getByRole('button', { name: 'List view' }));

    const table = screen.getByRole('table');
    expect(within(table).getByText(longName)).toHaveAttribute('title', longName);
    expect(within(table).getByText(longDescription)).toHaveAttribute('title', longDescription);
  });
});

describe('DocumentsPage upload in flight', () => {
  async function startUpload() {
    const user = userEvent.setup();
    let finish: (value: unknown) => void = () => undefined;
    mockUploadDocument.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    renderWithRouter(<DocumentsPage />);
    await user.click(await screen.findByRole('button', { name: 'Upload Document' }));
    const dialog = screen.getByRole('dialog', { name: 'Upload Document' });
    await user.upload(
      within(dialog).getByLabelText('Choose File'),
      new File(['%PDF'], 'sop.pdf', { type: 'application/pdf' })
    );
    await user.click(within(dialog).getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(mockUploadDocument).toHaveBeenCalled());
    return { user, dialog, finish: () => finish({ id: 'new' }) };
  }

  it('cannot be cancelled or closed while the file is uploading', async () => {
    const { user, dialog, finish } = await startUpload();

    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Close dialog' })).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Upload Document' })).toBeInTheDocument();
    // No "discard changes?" question is put over an upload that cannot be recalled.
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    finish();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Upload Document' })).not.toBeInTheDocument());
  });
});
