/**
 * The audit-log export route existed with no screen calling it, so the only
 * way to take an offline copy of the log was the raw API. The page now offers
 * Export to members who hold `audit.export`, carrying the severity and
 * category filters the route understands.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { renderWithRouter } from '../test/utils';

const mockList = vi.fn();
const mockGetStats = vi.fn();
const mockExportAll = vi.fn();

vi.mock('../services/api', () => ({
  auditLogService: {
    list: (...args: unknown[]) => mockList(...args) as unknown,
    getStats: (...args: unknown[]) => mockGetStats(...args) as unknown,
    exportAll: (...args: unknown[]) => mockExportAll(...args) as unknown,
  },
}));

const mockCheckPermission = vi.fn();
const mockAuthState: Record<string, unknown> = {
  checkPermission: (...args: unknown[]) => mockCheckPermission(...args) as unknown,
};
vi.mock('../stores/authStore', () => ({
  useAuthStore: vi.fn((selector?: (state: Record<string, unknown>) => unknown) =>
    selector ? selector(mockAuthState) : mockAuthState
  ),
}));

const mockSaveBlob = vi.fn();
vi.mock('../utils/saveBlob', () => ({
  saveBlob: (...args: unknown[]) => mockSaveBlob(...args) as unknown,
}));

vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import AuditLogPage from './AuditLogPage';

const exported = {
  exported_at: '2026-12-12T13:00:00+00:00',
  exported_by: 'it.manager',
  filters: {},
  total_entries: 2,
  entries: [{ id: 1 }, { id: 2 }],
};

describe('AuditLogPage export', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockGetStats.mockReset();
    mockExportAll.mockReset();
    mockSaveBlob.mockReset();
    mockCheckPermission.mockReset();
    vi.mocked(toast.success).mockReset();
    vi.mocked(toast.error).mockReset();
    mockList.mockResolvedValue({ logs: [], total: 0, skip: 0, limit: 25 });
    mockGetStats.mockResolvedValue({ total: 0, by_severity: {}, by_category: { security: 3 } });
    mockExportAll.mockResolvedValue(exported);
    mockCheckPermission.mockImplementation((permission: string) => permission === 'audit.export');
  });

  it('is not offered without audit.export', async () => {
    mockCheckPermission.mockReturnValue(false);
    renderWithRouter(<AuditLogPage />);
    await screen.findByRole('button', { name: 'Refresh audit log' });
    expect(screen.queryByRole('button', { name: 'Export' })).not.toBeInTheDocument();
  });

  it('exports with the chosen severity and category and saves a dated JSON file', async () => {
    const user = userEvent.setup();
    renderWithRouter(<AuditLogPage />);
    await screen.findByRole('option', { name: 'security' });
    await user.selectOptions(screen.getByLabelText('Filter by severity'), 'warning');
    await user.selectOptions(screen.getByLabelText('Filter by category'), 'security');

    await user.click(screen.getByRole('button', { name: 'Export' }));

    await waitFor(() => expect(mockSaveBlob).toHaveBeenCalledTimes(1));
    expect(mockExportAll).toHaveBeenCalledWith({ severity: 'warning', event_category: 'security' });
    const [blob, fileName] = mockSaveBlob.mock.calls[0] as [Blob, string];
    expect(fileName).toMatch(/^audit-log-\d{4}-\d{2}-\d{2}\.json$/);
    expect(blob.type).toBe('application/json');
    expect(JSON.parse(await blob.text())).toEqual(exported);
    expect(toast.success).toHaveBeenCalledWith('Exported 2 entries.');
  });

  it('says the search box is not part of the export when a search is applied', async () => {
    const user = userEvent.setup();
    renderWithRouter(<AuditLogPage />);
    await user.type(await screen.findByLabelText('Search audit log'), 'jordan');
    await user.click(screen.getByRole('button', { name: 'Apply' }));

    await user.click(screen.getByRole('button', { name: 'Export' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(mockExportAll).toHaveBeenCalledWith({ severity: undefined, event_category: undefined });
    expect(vi.mocked(toast.success).mock.calls[0]?.[0]).toContain('does not apply to exports');
  });

  it('reports a failed export and saves nothing', async () => {
    mockExportAll.mockRejectedValueOnce(new Error('Re-verification was cancelled'));
    const user = userEvent.setup();
    renderWithRouter(<AuditLogPage />);

    await user.click(await screen.findByRole('button', { name: 'Export' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Re-verification was cancelled'));
    expect(mockSaveBlob).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Export' })).toBeEnabled();
  });
});
