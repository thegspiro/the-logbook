import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import type { AlbumDetail } from '../types';

const mockGetAlbum = vi.fn();
const mockSetEntries = vi.fn();
const mockUpdateAlbum = vi.fn();
const mockListMedia = vi.fn();

vi.mock('../services/api', () => ({
  historyMediaService: {
    getAlbum: (...args: unknown[]) => mockGetAlbum(...args) as unknown,
    setAlbumEntries: (...args: unknown[]) => mockSetEntries(...args) as unknown,
    updateAlbum: (...args: unknown[]) => mockUpdateAlbum(...args) as unknown,
    listMedia: (...args: unknown[]) => mockListMedia(...args) as unknown,
  },
  historyDocumentService: { listDocuments: vi.fn().mockResolvedValue({ items: [], total: 0 }) },
  mediaFileUrl: (id: string, which: string) => `/api/v1/history/media/${id}/${which}`,
  documentFileUrl: (id: string, which: string) => `/api/v1/history/documents/${id}/${which}`,
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import HistoryAlbumPage from './HistoryAlbumPage';

const photo = {
  id: 'm1',
  kind: 'photo' as const,
  title: 'Engine 3 at the parade',
  taken_date: null,
  taken_date_precision: 'year' as const,
  taken_date_circa: false,
  duration_seconds: null,
  has_thumbnail: false,
  publication_level: 'members' as const,
};
const letter = {
  id: 'd1',
  kind: 'pdf' as const,
  title: 'The parade programme',
  taken_date: null,
  taken_date_precision: 'year' as const,
  taken_date_circa: false,
  document_type_name: 'Programme',
  page_count: 4,
  has_thumbnail: false,
  publication_level: 'members' as const,
};

const album = (): AlbumDetail => ({
  id: 'a1',
  name: 'Parade 1962',
  description: null,
  level: 'members',
  cover_media_id: null,
  item_count: 2,
  items: [photo],
  entries: [
    { kind: 'document', media: null, document: letter },
    { kind: 'media', media: photo, document: null },
  ],
  can_edit: true,
});

const renderPage = () =>
  render(
    <ConfirmProvider>
      <MemoryRouter initialEntries={['/history/albums/a1']}>
        <Routes>
          <Route path="/history/albums/:albumId" element={<HistoryAlbumPage />} />
        </Routes>
      </MemoryRouter>
    </ConfirmProvider>
  );

describe('HistoryAlbumPage', () => {
  beforeEach(() => {
    mockGetAlbum.mockReset();
    mockSetEntries.mockReset();
    mockGetAlbum.mockResolvedValue(album());
    mockSetEntries.mockResolvedValue(album());
    mockUpdateAlbum.mockReset();
    mockListMedia.mockReset();
    mockListMedia.mockResolvedValue({ items: [], total: 0 });
  });

  it('shows photos and documents in the album’s one order', async () => {
    renderPage();
    const links = await screen.findAllByRole('link', { name: /parade/i });
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/history/documents/d1', '/history/media/m1']);
  });

  it('removing a photo keeps the document', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Engine 3 at the parade from the album' }));
    expect(mockSetEntries).toHaveBeenCalledWith('a1', [{ kind: 'document', id: 'd1' }]);
  });

  it('moves a document after a photo', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Move The parade programme later' }));
    expect(mockSetEntries).toHaveBeenCalledWith('a1', [
      { kind: 'media', id: 'm1' },
      { kind: 'document', id: 'd1' },
    ]);
  });

  it('says when the album did not load, and loads it on a second try', async () => {
    mockGetAlbum.mockReset();
    mockGetAlbum.mockRejectedValueOnce(new Error('The server is down'));
    mockGetAlbum.mockResolvedValue(album());
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('The server is down');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Parade 1962' })).toBeInTheDocument();
  });

  it('renames the album and clears its description', async () => {
    mockGetAlbum.mockResolvedValue({ ...album(), description: 'Taken by the chief' });
    mockUpdateAlbum.mockResolvedValue({ ...album(), name: 'Parade 1963' });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit name and description' }));
    const name = screen.getByRole('textbox', { name: 'Name' });
    await userEvent.clear(name);
    await userEvent.type(name, 'Parade 1963');
    await userEvent.clear(screen.getByRole('textbox', { name: 'Description' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(mockUpdateAlbum).toHaveBeenCalledWith('a1', { name: 'Parade 1963', description: null });
    expect(await screen.findByRole('heading', { name: 'Parade 1963' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Name' })).not.toBeInTheDocument();
  });

  it('calls a recording a recording', async () => {
    mockListMedia.mockResolvedValue({
      items: [{ ...photo, id: 'm2', kind: 'audio', title: 'Chief Doyle remembers' }],
      total: 1,
    });
    renderPage();
    await userEvent.type(await screen.findByRole('searchbox'), 'Doyle');
    expect(await screen.findByRole('button', { name: /Add recording.*Chief Doyle remembers/ })).toBeInTheDocument();
  });
});
