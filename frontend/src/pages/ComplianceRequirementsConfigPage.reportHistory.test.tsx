/**
 * Report History whose list failed to load is not a department that has never
 * generated a report. It read "Report History (0)" and "No reports generated
 * yet", with only a toast saying otherwise.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

vi.mock('../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean; user: { timezone?: string } }) => unknown) =>
    selector({ checkPermission: () => true, user: { timezone: 'UTC' } }),
}));

const mockListReports = vi.fn();

vi.mock('../services/trainingServices', () => ({
  complianceConfigService: {
    getConfig: () => Promise.resolve(null),
    getAvailableRequirements: () => Promise.resolve({ requirements: [] }),
    listReports: (...args: unknown[]) => mockListReports(...args) as unknown,
    updateConfig: vi.fn(),
    initializeConfig: vi.fn(),
    updateProfile: vi.fn(),
    createProfile: vi.fn(),
    deleteProfile: vi.fn(),
    generateReport: vi.fn(),
    deleteReport: vi.fn(),
    emailReport: vi.fn(),
  },
}));

vi.mock('../modules/admin-hours/services/api', () => ({
  adminHoursCategoryService: { list: () => Promise.resolve([]) },
}));

import ComplianceRequirementsConfigPage from './ComplianceRequirementsConfigPage';

async function openReportHistory() {
  window.history.pushState({}, '', '/training/compliance-config');
  const user = userEvent.setup();
  renderWithRouter(<ComplianceRequirementsConfigPage />);
  await screen.findByRole('heading', { level: 1, name: 'Compliance Settings' });
  await user.click(screen.getByRole('button', { name: 'Report History' }));
  return user;
}

describe('ComplianceRequirementsConfigPage — a Report History that failed to load', () => {
  beforeEach(() => {
    mockListReports.mockReset();
    mockListReports.mockRejectedValue(new Error('Network Error'));
  });

  it('says the list failed rather than that no reports exist', async () => {
    await openReportHistory();

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load reports');
    expect(screen.queryByText(/No reports generated yet/)).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Report History (0)' })).not.toBeInTheDocument();
  });

  it('loads the list again from Try again', async () => {
    const user = await openReportHistory();
    await screen.findByRole('alert');
    mockListReports.mockReset();
    mockListReports.mockResolvedValue({ reports: [], total: 0 });

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText(/No reports generated yet/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mockListReports).toHaveBeenCalledWith({ limit: 20 });
  });
});
