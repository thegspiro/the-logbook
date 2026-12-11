import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import type { StationFullView, StationMemberView } from '../types';

const mockGetStation = vi.fn();
const mockPublish = vi.fn();
const mockTimeline = vi.fn();
const mockListRevisions = vi.fn();
const mockListApparatus = vi.fn();
const mockListMedia = vi.fn();
const mockListDocuments = vi.fn();
const mockRelatedArticles = vi.fn();

vi.mock('../services/api', () => ({
  historyStationService: {
    getStation: (...args: unknown[]) => mockGetStation(...args) as unknown,
    publish: (...args: unknown[]) => mockPublish(...args) as unknown,
    timeline: (...args: unknown[]) => mockTimeline(...args) as unknown,
    listRevisions: (...args: unknown[]) => mockListRevisions(...args) as unknown,
  },
  historyApparatusService: { listApparatus: (...args: unknown[]) => mockListApparatus(...args) as unknown },
  historyMediaService: { listMedia: (...args: unknown[]) => mockListMedia(...args) as unknown },
  historyDocumentService: { listDocuments: (...args: unknown[]) => mockListDocuments(...args) as unknown },
  historyArticleService: { relatedTo: (...args: unknown[]) => mockRelatedArticles(...args) as unknown },
  historyService: {},
  mediaFileUrl: (id: string, which: string) => `/api/v1/history/media/${id}/${which}`,
  documentFileUrl: (id: string, which: string) => `/api/v1/history/documents/${id}/${which}`,
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

import HistoryStationPage from './HistoryStationPage';

const base = {
  id: 's1',
  name: 'Central Station',
  number: '1',
  address: '12 Main Street',
  opened_date: '1911-01-01',
  opened_precision: 'year' as const,
  opened_circa: false,
  closed_date: null,
  closed_precision: 'year' as const,
  closed_circa: false,
  fate: 'in_use' as const,
  current_use: null,
  description: 'Built after the mill fire.',
  source_id: null,
  source_name: null,
  names: [
    {
      id: 'n1',
      name: 'Hose House No. 1',
      number: null,
      start_date: '1890-01-01',
      start_precision: 'year' as const,
      start_circa: true,
      end_date: '1911-01-01',
      end_precision: 'year' as const,
      end_circa: false,
    },
  ],
  span: '1911–present',
  is_retired: false,
};

const memberView = (): StationMemberView => ({ ...base, view: 'member', publication_level: 'members' });

const fullView = (overrides: Partial<StationFullView> = {}): StationFullView => ({
  ...base,
  view: 'full',
  publication_level: 'draft',
  research_notes: 'Deed in the county office',
  facility_id: 'f1',
  facility_label: 'Station 1',
  published_at: null,
  revision_number: 1,
  public_revision_number: null,
  public_changes_pending: false,
  clearance_required: false,
  cleared_for_public: false,
  clearance: null,
  can_edit: true,
  can_publish: true,
  created_at: '2026-12-01T12:00:00Z',
  updated_at: '2026-12-01T12:00:00Z',
  ...overrides,
});

const renderPage = (path = '/history/stations/s1') =>
  render(
    <ConfirmProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/history/stations/:stationId" element={<HistoryStationPage />} />
        </Routes>
      </MemoryRouter>
    </ConfirmProvider>
  );

describe('HistoryStationPage', () => {
  beforeEach(() => {
    mockGetStation.mockReset();
    mockPublish.mockReset();
    mockTimeline.mockReset();
    mockTimeline.mockResolvedValue([]);
    mockListRevisions.mockReset();
    mockListRevisions.mockResolvedValue([]);
    mockListApparatus.mockReset();
    mockListApparatus.mockResolvedValue({ items: [], total: 0 });
    mockListMedia.mockReset();
    mockListMedia.mockResolvedValue({ items: [], total: 0 });
    mockListDocuments.mockReset();
    mockListDocuments.mockResolvedValue({ items: [], total: 0 });
    mockRelatedArticles.mockReset();
    mockRelatedArticles.mockResolvedValue([]);
  });

  it('shows a member the station and its names over time, and nothing of the Historian’s', async () => {
    mockGetStation.mockResolvedValue(memberView());
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Central Station' })).toBeInTheDocument();
    expect(screen.getByText('12 Main Street')).toBeInTheDocument();
    expect(screen.getByText('Hose House No. 1')).toBeInTheDocument();
    expect(screen.queryByText('Deed in the county office')).not.toBeInTheDocument();
    expect(screen.queryByText(/Facilities module/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Edit/ })).not.toBeInTheDocument();
  });

  it('lists the apparatus, photos, documents and articles linked to the station', async () => {
    mockGetStation.mockResolvedValue(memberView());
    mockListApparatus.mockResolvedValue({
      items: [
        {
          id: 'a1',
          name: '1924 Ahrens-Fox pumper',
          apparatus_type_name: null,
          year: 1924,
          make: null,
          model: null,
          designations: ['Engine 1'],
          service_span: '1924–1968',
          disposition: 'preserved',
          publication_level: 'members',
        },
      ],
      total: 1,
    });
    renderPage();
    expect(await screen.findByRole('link', { name: '1924 Ahrens-Fox pumper' })).toHaveAttribute(
      'href',
      '/history/apparatus/a1'
    );
    // The linked-record sections fetch from their own effects, so the apparatus
    // link can render before the articles request has been made.
    await waitFor(() => {
      expect(mockListApparatus).toHaveBeenCalledWith(expect.objectContaining({ station_id: 's1' }));
      expect(mockListMedia).toHaveBeenCalledWith(expect.objectContaining({ station_id: 's1' }));
      expect(mockListDocuments).toHaveBeenCalledWith(expect.objectContaining({ station_id: 's1' }));
      expect(mockRelatedArticles).toHaveBeenCalledWith(expect.objectContaining({ station_id: 's1' }));
    });
  });

  it('reaches the linked records past the first page', async () => {
    const truck = (id: string, name: string) => ({
      id,
      name,
      apparatus_type_name: null,
      year: null,
      make: null,
      model: null,
      designations: [],
      service_span: null,
      disposition: null,
      publication_level: 'members',
    });
    mockGetStation.mockResolvedValue(memberView());
    mockListApparatus.mockImplementation(({ offset }: { offset: number }) =>
      Promise.resolve({
        items: offset === 0 ? [truck('a1', 'Engine 1 pumper')] : [truck('a2', 'Ladder 1 aerial')],
        total: 2,
      })
    );
    renderPage();
    expect(await screen.findByRole('link', { name: 'Engine 1 pumper' })).toBeInTheDocument();
    expect(screen.getByText('Showing 1 of 2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show more apparatus' }));
    expect(await screen.findByRole('link', { name: 'Ladder 1 aerial' })).toBeInTheDocument();
    expect(mockListApparatus).toHaveBeenLastCalledWith(expect.objectContaining({ station_id: 's1', offset: 1 }));
    expect(screen.queryByRole('button', { name: 'Show more apparatus' })).not.toBeInTheDocument();
  });

  it('gives the Historian the research notes and the Facilities link, and publishes', async () => {
    mockGetStation.mockResolvedValue(fullView());
    mockPublish.mockResolvedValue(fullView({ publication_level: 'members' }));
    renderPage();
    expect(await screen.findByText('Deed in the county office')).toBeInTheDocument();
    expect(screen.getByText(/Linked to Station 1 in the Facilities module/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Publish to members' }));
    expect(mockPublish).toHaveBeenCalledWith('s1', 'members');
  });

  it('follows a station merged into another to the one it went into', async () => {
    mockGetStation.mockImplementation((id: string) =>
      Promise.resolve({ ...memberView(), id: 's2', redirected_from: id === 'old' ? 'old' : null })
    );
    renderPage('/history/stations/old');
    await waitFor(() => expect(mockGetStation).toHaveBeenCalledWith('s2'));
    expect(await screen.findByRole('heading', { name: 'Central Station' })).toBeInTheDocument();
    expect(mockListApparatus).toHaveBeenCalledWith(expect.objectContaining({ station_id: 's2' }));
    expect(mockListApparatus).not.toHaveBeenCalledWith(expect.objectContaining({ station_id: 'old' }));
  });
});
