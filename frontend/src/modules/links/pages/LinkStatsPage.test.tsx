import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { ShortLink, ShortLinkStats } from '../types';

const mockStats = vi.fn();
const mockExport = vi.fn();
const mockSaveFile = vi.fn();
const mockCheckPermission = vi.fn();

vi.mock('../services/api', () => ({
  linksService: {
    stats: (...args: unknown[]) => mockStats(...args) as unknown,
    exportClicks: (...args: unknown[]) => mockExport(...args) as unknown,
  },
}));
vi.mock('../../../utils/fileDownload', () => ({
  saveFile: (...args: unknown[]) => mockSaveFile(...args) as unknown,
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('../../../stores/authStore', () => ({
  // The page reads the whole store; the breadcrumb trail reads it through a selector.
  useAuthStore: (selector?: (state: unknown) => unknown) => {
    const state = { checkPermission: (...args: unknown[]) => mockCheckPermission(...args) as unknown };
    return selector ? selector(state) : state;
  },
}));
vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router')>()),
  useParams: () => ({ linkId: 'l1' }),
}));

import LinkStatsPage from './LinkStatsPage';

const LINK: ShortLink = {
  id: 'l1',
  code: 'open-house',
  short_path: '/go/open-house',
  destination_url: 'https://example.org/open-house',
  title: 'Open house flyer',
  is_active: true,
  expires_at: null,
  is_live: true,
  click_count: 148,
  last_clicked_at: null,
  created_by: 'u1',
  created_at: '2026-10-01T12:00:00Z',
  updated_at: '2026-10-01T12:00:00Z',
};

const stats = (overrides: Partial<ShortLinkStats> = {}): ShortLinkStats => ({
  link: LINK,
  days: 30,
  retention_days: 365,
  total_clicks: 61,
  unique_visitors: 44,
  bot_hits: 9,
  series: [
    { date: '2026-11-01', clicks: 0 },
    { date: '2026-11-02', clicks: 40 },
    { date: '2026-11-03', clicks: 21 },
  ],
  referrers: [
    { label: 'Direct or unknown', clicks: 30 },
    { label: 'facebook.com', clicks: 10 },
  ],
  devices: [{ label: 'mobile', clicks: 41 }],
  browsers: [{ label: 'Safari', clicks: 33 }],
  operating_systems: [{ label: 'iOS', clicks: 31 }],
  ...overrides,
});

describe('LinkStatsPage', () => {
  beforeEach(() => {
    mockStats.mockReset();
    mockExport.mockReset();
    mockSaveFile.mockReset();
    mockCheckPermission.mockReset();
    mockStats.mockResolvedValue(stats());
    mockCheckPermission.mockReturnValue(true);
  });

  it('shows the figures the server reports for the default period', async () => {
    renderWithRouter(<LinkStatsPage />);

    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Open house flyer');
    expect(mockStats).toHaveBeenCalledWith('l1', 30);
    expect(screen.getByText(`${window.location.origin}/go/open-house`)).toBeInTheDocument();
    expect(screen.getByText('61')).toBeInTheDocument();
    expect(screen.getByText('44')).toBeInTheDocument();
    expect(screen.getByText('9')).toBeInTheDocument();
    expect(screen.getByText(/148 clicks since it was created/)).toBeInTheDocument();
  });

  it('gives the daily figures as a table as well as a drawing', async () => {
    renderWithRouter(<LinkStatsPage />);

    const table = await screen.findByRole('table', { name: 'Clicks by day', hidden: true });
    const rows = within(table).getAllByRole('row', { hidden: true });
    // The header, then only the days that had a click, newest first.
    expect(rows.map((row) => row.textContent)).toEqual(['DayClicks', 'November 3, 202621', 'November 2, 202640']);
  });

  it('lists where the clicks came from with each share', async () => {
    renderWithRouter(<LinkStatsPage />);

    const section = await screen.findByRole('region', { name: 'Where clicks came from' });
    expect(section).toHaveTextContent('Direct or unknown30 · 75%');
    expect(section).toHaveTextContent('facebook.com10 · 25%');
    // The stored device family is shown in plain words.
    expect(screen.getByRole('region', { name: 'Devices' })).toHaveTextContent('Phone41 · 100%');
  });

  it('asks the server again when the period changes', async () => {
    renderWithRouter(<LinkStatsPage />);
    const user = userEvent.setup();

    await user.selectOptions(await screen.findByLabelText('Period'), '90');

    await vi.waitFor(() => expect(mockStats).toHaveBeenLastCalledWith('l1', 90));
  });

  it('exports the clicks as a file', async () => {
    const file = { blob: new Blob(['a']), filename: 'clicks-open-house.csv' };
    mockExport.mockResolvedValue(file);
    renderWithRouter(<LinkStatsPage />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Export clicks (CSV)' }));

    await vi.waitFor(() => expect(mockSaveFile).toHaveBeenCalledWith(file));
    expect(mockExport).toHaveBeenCalledWith(LINK);
  });

  it('hides Edit from a member who can only read', async () => {
    mockCheckPermission.mockImplementation((permission: string) => permission === 'links.view');
    renderWithRouter(<LinkStatsPage />);

    expect(await screen.findByRole('button', { name: 'Copy link' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  });

  it('says so when the link cannot be loaded', async () => {
    mockStats.mockRejectedValue(new Error('Link not found'));
    // The trail comes from the address, and links only to what the viewer may open.
    window.history.pushState({}, '', '/links/link-1');
    renderWithRouter(<LinkStatsPage />);

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Short Links' })).toHaveAttribute('href', '/links');
    window.history.pushState({}, '', '/');
  });
});
