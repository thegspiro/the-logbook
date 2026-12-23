/**
 * A refused document delete says why — for instance, that the document is the
 * receipt on a submitted purchase request — instead of "Check your
 * connection", which no refusal is.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const mockGetFolders = vi.fn();
const mockGetUploadFolders = vi.fn();
const mockGetDocuments = vi.fn();
const mockGetSummary = vi.fn();
const mockDeleteDocument = vi.fn();
const mockGetAdminOnlyFolders = vi.fn();

vi.mock('../services/api', () => ({
  documentsService: {
    getFolders: (...args: unknown[]) => mockGetFolders(...args) as unknown,
    getUploadFolders: (...args: unknown[]) => mockGetUploadFolders(...args) as unknown,
    getDocuments: (...args: unknown[]) => mockGetDocuments(...args) as unknown,
    getSummary: (...args: unknown[]) => mockGetSummary(...args) as unknown,
    deleteDocument: (...args: unknown[]) => mockDeleteDocument(...args) as unknown,
    getAdminOnlyFolders: (...args: unknown[]) => mockGetAdminOnlyFolders(...args) as unknown,
    downloadDocument: vi.fn(),
    uploadDocument: vi.fn(),
    createFolder: vi.fn(),
  },
  roleService: {
    getPermissionsByCategory: () => Promise.resolve([]),
  },
}));

const mockAuthState: Record<string, unknown> = {};
vi.mock('../stores/authStore', () => ({
  useAuthStore: (selector?: (state: Record<string, unknown>) => unknown) =>
    selector ? selector(mockAuthState) : mockAuthState,
}));

vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import DocumentsPage from './DocumentsPage';

const REFUSAL = 'This document is the receipt on purchase request PR-0007 and cannot be deleted';

describe('DocumentsPage delete', () => {
  beforeEach(() => {
    mockAuthState.checkPermission = () => true;
    mockGetUploadFolders.mockReset();
    mockGetUploadFolders.mockResolvedValue([]);
    mockGetFolders.mockReset();
    mockGetFolders.mockResolvedValue({ folders: [], total: 0, skip: 0, limit: 12 });
    mockGetDocuments.mockReset();
    mockGetDocuments.mockResolvedValue({
      documents: [
        {
          id: 'd1',
          organization_id: 'org-1',
          name: 'Hose receipt.pdf',
          file_name: 'Hose receipt.pdf',
          file_size: 1024,
          file_type: 'application/pdf',
          has_file: true,
          status: 'active',
          version: 1,
          created_at: '2026-08-01T00:00:00Z',
          updated_at: '2026-08-01T00:00:00Z',
        },
      ],
      total: 1,
      skip: 0,
      limit: 50,
    });
    mockGetSummary.mockReset();
    mockGetSummary.mockResolvedValue({
      total_documents: 1,
      total_folders: 0,
      total_size_bytes: 1024,
      documents_this_month: 1,
    });
    mockGetAdminOnlyFolders.mockReset();
    mockGetAdminOnlyFolders.mockResolvedValue([]);
    mockDeleteDocument.mockReset();
    mockDeleteDocument.mockRejectedValue({
      isAxiosError: true,
      message: 'Request failed with status code 409',
      response: { status: 409, data: { detail: REFUSAL } },
    });
  });

  it("shows the server's reason when the delete is refused", async () => {
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);

    await user.click(await screen.findByRole('button', { name: /all documents/i }));
    await screen.findByText('Hose receipt.pdf');
    // The grid and the table each render the row's actions; either opens the same dialog.
    await user.click(screen.getAllByTitle('Delete document')[0] ?? document.body);
    await user.click(screen.getByRole('button', { name: 'Delete Document' }));

    await waitFor(() => expect(mockDeleteDocument).toHaveBeenCalledWith('d1'));
    expect(await screen.findByText(REFUSAL)).toBeInTheDocument();
    expect(screen.queryByText(/Check your connection/)).not.toBeInTheDocument();
  });

  it('says the server failed, not the connection, when the delete hits a 500', async () => {
    mockDeleteDocument.mockRejectedValue({
      response: { status: 500, data: { detail: 'Internal server error', code: 'LB-SYS-001' } },
    });
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);

    await user.click(await screen.findByRole('button', { name: /all documents/i }));
    await screen.findByText('Hose receipt.pdf');
    await user.click(screen.getAllByTitle('Delete document')[0] ?? document.body);
    await user.click(screen.getByRole('button', { name: 'Delete Document' }));

    expect(await screen.findByText(/Could not delete the document: the server hit a problem/)).toHaveTextContent(
      'LB-SYS-001'
    );
    expect(screen.queryByText(/Check your connection/)).not.toBeInTheDocument();
  });

  // App review B8 pass 7, DOC2-18: after a delete, the handler reloaded the
  // folder it captured when it started. A user who opened another folder
  // while the refresh ran got the first folder's documents under the second
  // folder's heading.
  it("does not put the first folder's documents under the folder opened meanwhile", async () => {
    mockGetFolders.mockImplementation((params?: { parent_id?: string }) =>
      Promise.resolve(
        params?.parent_id === 'f1'
          ? { folders: [{ id: 'f2', name: 'Sub', document_count: 0 }], total: 1 }
          : params?.parent_id === 'f2'
            ? { folders: [], total: 0 }
            : { folders: [{ id: 'f1', name: 'SOPs', document_count: 1 }], total: 1 }
      )
    );
    const receipt = (await mockGetDocuments()) as { documents: unknown[] };
    mockGetDocuments.mockReset();
    mockGetDocuments.mockImplementation((params: { folder_id?: string }) =>
      Promise.resolve(
        params.folder_id === 'f1'
          ? { documents: receipt.documents, total: 1, skip: 0, limit: 50 }
          : { documents: [], total: 0, skip: 0, limit: 50 }
      )
    );
    mockDeleteDocument.mockReset();
    mockDeleteDocument.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);

    await user.click(await screen.findByRole('button', { name: /sops/i }));
    await screen.findByText('Hose receipt.pdf');
    let releaseSummary: () => void = () => undefined;
    mockGetSummary.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseSummary = () =>
            resolve({ total_documents: 0, total_folders: 1, total_size_bytes: 0, documents_this_month: 0 });
        })
    );
    await user.click(screen.getAllByTitle('Delete document')[0] ?? document.body);
    await user.click(screen.getByRole('button', { name: 'Delete Document' }));
    await waitFor(() => expect(mockDeleteDocument).toHaveBeenCalledWith('d1'));

    await user.click(await screen.findByRole('button', { name: /^sub/i }));
    await act(async () => {
      releaseSummary();
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(mockGetDocuments).toHaveBeenLastCalledWith(expect.objectContaining({ folder_id: 'f2' }))
    );
    expect(screen.queryByText('Hose receipt.pdf')).not.toBeInTheDocument();
  });

  // DOC2-19: Cancel stayed live while the delete ran. The delete went ahead,
  // and its refusal landed on the closed dialog, then showed on the next one.
  it('does not show an earlier refusal when the delete dialog is opened again', async () => {
    let refuse: () => void = () => undefined;
    mockDeleteDocument.mockReset();
    mockDeleteDocument.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          refuse = () =>
            reject({
              isAxiosError: true,
              message: 'Request failed with status code 409',
              response: { status: 409, data: { detail: REFUSAL } },
            });
        })
    );
    const user = userEvent.setup();
    renderWithRouter(<DocumentsPage />);

    await user.click(await screen.findByRole('button', { name: /all documents/i }));
    await screen.findByText('Hose receipt.pdf');
    await user.click(screen.getAllByTitle('Delete document')[0] ?? document.body);
    await user.click(screen.getByRole('button', { name: 'Delete Document' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => {
      refuse();
      await Promise.resolve();
    });
    // Held open through the refusal, it shows it there; closing clears it.
    expect(await screen.findByText(REFUSAL)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getAllByTitle('Delete document')[0] ?? document.body);

    expect(screen.queryByText(REFUSAL)).not.toBeInTheDocument();
  });
});
