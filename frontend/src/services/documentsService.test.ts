import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPatch = vi.fn();
const mockDelete = vi.fn();

vi.mock('./apiClient', () => ({
  default: {
    get: (...args: unknown[]) => mockGet(...args) as unknown,
    post: (...args: unknown[]) => mockPost(...args) as unknown,
    put: (...args: unknown[]) => mockPut(...args) as unknown,
    patch: (...args: unknown[]) => mockPatch(...args) as unknown,
    delete: (...args: unknown[]) => mockDelete(...args) as unknown,
  },
}));
const mockPut = vi.fn();

import { documentsService } from './documentsService';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('documentsService', () => {
  // --- getFolders ---
  describe('getFolders', () => {
    it('should GET /documents/folders with no params', async () => {
      const data = { folders: [{ id: 'f1', name: 'Folder 1' }], total: 1, skip: 0, limit: 100 };
      mockGet.mockResolvedValueOnce({ data });

      const result = await documentsService.getFolders();

      expect(mockGet).toHaveBeenCalledWith('/documents/folders', { params: undefined });
      expect(result).toEqual(data);
    });

    it('should pass parent_id param when provided', async () => {
      const data = { folders: [], total: 0, skip: 0, limit: 100 };
      mockGet.mockResolvedValueOnce({ data });

      await documentsService.getFolders({ parent_id: 'parent-1' });

      expect(mockGet).toHaveBeenCalledWith('/documents/folders', { params: { parent_id: 'parent-1' } });
    });

    it('should forward skip and limit so the caller can page a level', async () => {
      mockGet.mockResolvedValueOnce({ data: { folders: [], total: 40, skip: 24, limit: 12 } });

      await documentsService.getFolders({ parent_id: 'parent-1', skip: 24, limit: 12 });

      expect(mockGet).toHaveBeenCalledWith('/documents/folders', {
        params: { parent_id: 'parent-1', skip: 24, limit: 12 },
      });
    });

    it('forwards an opaque nested folder id without changing it', async () => {
      mockGet.mockResolvedValueOnce({ data: { folders: [], total: 0, skip: 0, limit: 100 } });

      await documentsService.getFolders({ parent_id: '8b653a70-665f-4fd4-9077-a23bc13f3984' });

      expect(mockGet).toHaveBeenCalledWith('/documents/folders', {
        params: { parent_id: '8b653a70-665f-4fd4-9077-a23bc13f3984' },
      });
    });
  });

  // --- createFolder ---
  describe('createFolder', () => {
    it('should POST to /documents/folders', async () => {
      const folderData = { name: 'New Folder', description: 'Test' };
      const created = { id: 'f1', ...folderData };
      mockPost.mockResolvedValueOnce({ data: created });

      const result = await documentsService.createFolder(folderData);

      expect(mockPost).toHaveBeenCalledWith('/documents/folders', folderData);
      expect(result).toEqual(created);
    });

    it('should propagate errors', async () => {
      mockPost.mockRejectedValueOnce(new Error('Forbidden'));

      await expect(documentsService.createFolder({ name: 'X' })).rejects.toThrow('Forbidden');
    });
  });

  // --- updateFolder ---
  describe('updateFolder', () => {
    it('should PATCH /documents/folders/:id', async () => {
      const updateData = { name: 'Updated Name' };
      const updated = { id: 'f1', name: 'Updated Name' };
      mockPatch.mockResolvedValueOnce({ data: updated });

      const result = await documentsService.updateFolder('f1', updateData);

      expect(mockPatch).toHaveBeenCalledWith('/documents/folders/f1', updateData);
      expect(result).toEqual(updated);
    });
  });

  // --- deleteFolder ---
  describe('deleteFolder', () => {
    it('should DELETE /documents/folders/:id', async () => {
      mockDelete.mockResolvedValueOnce({});

      await documentsService.deleteFolder('f1');

      expect(mockDelete).toHaveBeenCalledWith('/documents/folders/f1');
    });
  });

  // --- getDocuments ---
  describe('getDocuments', () => {
    it('should GET /documents with params', async () => {
      const data = { documents: [{ id: 'd1' }], total: 1, skip: 0, limit: 20 };
      mockGet.mockResolvedValueOnce({ data });
      const params = { folder_id: 'f1', skip: 25, limit: 50, search: 'report', status: 'archived' };

      const result = await documentsService.getDocuments(params);

      expect(mockGet).toHaveBeenCalledWith('/documents', { params });
      expect(result).toEqual(data);
    });

    it('should GET /documents without params', async () => {
      const data = { documents: [], total: 0, skip: 0, limit: 20 };
      mockGet.mockResolvedValueOnce({ data });

      const result = await documentsService.getDocuments();

      expect(mockGet).toHaveBeenCalledWith('/documents', { params: undefined });
      expect(result).toEqual(data);
    });
  });

  // --- uploadDocument ---
  describe('uploadDocument', () => {
    it('should POST FormData to /documents/upload with multipart header', async () => {
      const formData = new FormData();
      const doc = { id: 'd1', name: 'test.pdf' };
      mockPost.mockResolvedValueOnce({ data: doc });

      const result = await documentsService.uploadDocument(formData);

      expect(mockPost).toHaveBeenCalledWith('/documents/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      expect(result).toEqual(doc);
    });
  });

  // --- downloadDocument ---
  describe('downloadDocument', () => {
    it('should GET /documents/:id/download as a blob named as the server named it', async () => {
      const blob = new Blob(['file bytes'], { type: 'application/pdf' });
      mockGet.mockResolvedValueOnce({
        data: blob,
        headers: { 'content-disposition': 'attachment; filename="2026-10-08_SOP-101.pdf"' },
      });

      const result = await documentsService.downloadDocument('d1', 'sop.pdf');

      expect(mockGet).toHaveBeenCalledWith('/documents/d1/download', { responseType: 'blob' });
      expect(result).toEqual({ blob, filename: '2026-10-08_SOP-101.pdf' });
    });

    it('falls back to the name it was given when the server names nothing', async () => {
      const blob = new Blob(['file bytes'], { type: 'application/pdf' });
      mockGet.mockResolvedValueOnce({ data: blob, headers: {} });

      const result = await documentsService.downloadDocument('d1', 'sop.pdf');

      expect(result).toEqual({ blob, filename: 'sop.pdf' });
    });

    it('should propagate errors (e.g. a document with no file, or cross-org 404)', async () => {
      mockGet.mockRejectedValueOnce(new Error('Not Found'));

      await expect(documentsService.downloadDocument('d1', 'sop.pdf')).rejects.toThrow('Not Found');
    });
  });

  describe('downloadPublishedMinutesAttachment', () => {
    it('keeps the filename the server sends', async () => {
      const blob = new Blob(['%PDF'], { type: 'application/pdf' });
      mockGet.mockResolvedValueOnce({
        data: blob,
        headers: { 'content-disposition': "attachment; filename*=UTF-8''Treasurer%20report.pdf" },
      });

      const result = await documentsService.downloadPublishedMinutesAttachment('doc-1', 'att-1', 'treasurer.pdf');

      expect(mockGet).toHaveBeenCalledWith('/documents/doc-1/minutes-attachments/att-1/file', {
        responseType: 'blob',
      });
      expect(result).toEqual({ blob, filename: 'Treasurer report.pdf' });
    });
  });

  // --- deleteDocument ---
  describe('deleteDocument', () => {
    it('should DELETE /documents/:id', async () => {
      mockDelete.mockResolvedValueOnce({});

      await documentsService.deleteDocument('d1');

      expect(mockDelete).toHaveBeenCalledWith('/documents/d1');
    });
  });

  // --- getSummary ---
  describe('getSummary', () => {
    it('should GET /documents/stats/summary', async () => {
      const summary = { total_documents: 42, total_folders: 5, total_size_bytes: 1024000, documents_this_month: 3 };
      mockGet.mockResolvedValueOnce({ data: summary });

      const result = await documentsService.getSummary();

      expect(mockGet).toHaveBeenCalledWith('/documents/stats/summary');
      expect(result).toEqual(summary);
    });
  });
});
