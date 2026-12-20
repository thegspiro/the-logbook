/**
 * The Priority box held a number, so emptying it put 0 back and typing "20"
 * afterwards read "020". It now holds what was typed, and the save sends the
 * number (0 for an empty box, the schema's default).
 *
 * These render the real page and assert the request body the mocked service
 * received.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { AvailablePosition, ComplianceConfigData, ComplianceProfile } from '../types/training';

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean; user: { timezone?: string } }) => unknown) =>
    selector({ checkPermission: () => true, user: { timezone: 'UTC' } }),
}));

const mockGetConfig = vi.fn();
const mockGetAvailableRequirements = vi.fn();
const mockGetAvailablePositions = vi.fn();
const mockListReports = vi.fn();
const mockUpdateProfile = vi.fn();

vi.mock('../services/trainingServices', () => ({
  complianceConfigService: {
    getConfig: (...args: unknown[]) => mockGetConfig(...args) as unknown,
    updateConfig: vi.fn(),
    initializeConfig: vi.fn(),
    getAvailableRequirements: (...args: unknown[]) => mockGetAvailableRequirements(...args) as unknown,
    getAvailablePositions: (...args: unknown[]) => mockGetAvailablePositions(...args) as unknown,
    listReports: (...args: unknown[]) => mockListReports(...args) as unknown,
    updateProfile: (...args: unknown[]) => mockUpdateProfile(...args) as unknown,
    createProfile: vi.fn(),
    deleteProfile: vi.fn(),
    generateReport: vi.fn(),
    deleteReport: vi.fn(),
    emailReport: vi.fn(),
  },
}));

const mockListCategories = vi.fn();

vi.mock('../modules/admin-hours/services/api', () => ({
  adminHoursCategoryService: {
    list: (...args: unknown[]) => mockListCategories(...args) as unknown,
  },
}));

import ComplianceRequirementsConfigPage from './ComplianceRequirementsConfigPage';

const nonOperational: AvailablePosition = { id: 'pos-nonop', name: 'Life Member - Non-Operational' };
const driver: AvailablePosition = { id: 'pos-driver', name: 'Driver' };

const profile: ComplianceProfile = {
  id: 'profile-1',
  configId: 'config-1',
  name: 'Non-operational life members',
  membershipTypes: ['life'],
  roleIds: [],
  requiredRequirementIds: [],
  optionalRequirementIds: [],
  adminHoursRequirements: [],
  isActive: true,
  priority: 10,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

function configWith(p: ComplianceProfile): ComplianceConfigData {
  return {
    id: 'config-1',
    organizationId: 'org-1',
    thresholdType: 'percentage',
    compliantThreshold: 100,
    atRiskThreshold: 75,
    gracePeriodDays: 0,
    includeCurrentMonth: true,
    autoReportFrequency: 'none',
    reportEmailRecipients: null,
    reportDayOfMonth: 1,
    notifyNonCompliantMembers: false,
    notifyDaysBeforeDeadline: null,
    profiles: [p],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

async function openProfiles() {
  // The tab is read from the URL and jsdom's history is not reset between tests.
  window.history.pushState({}, '', '/training/compliance-config?tab=profiles');
  renderWithRouter(<ComplianceRequirementsConfigPage />);
  await screen.findByText('Non-operational life members');
}

async function openEditForm() {
  await openProfiles();
  await userEvent.click(screen.getByTitle('Edit'));
  await screen.findByRole('button', { name: 'Update Profile' });
}

describe('ComplianceRequirementsConfigPage — the Priority box', () => {
  beforeEach(() => {
    mockGetConfig.mockReset();
    mockGetConfig.mockResolvedValue(configWith(profile));
    mockGetAvailableRequirements.mockReset();
    mockGetAvailableRequirements.mockResolvedValue({ requirements: [] });
    mockGetAvailablePositions.mockReset();
    mockGetAvailablePositions.mockResolvedValue({ positions: [driver, nonOperational] });
    mockListReports.mockReset();
    mockListReports.mockResolvedValue({ reports: [], total: 0 });
    mockListCategories.mockReset();
    mockListCategories.mockResolvedValue([]);
    mockUpdateProfile.mockReset();
    mockUpdateProfile.mockResolvedValue(profile);
  });

  it('stays empty when cleared, so a new value replaces the old one', async () => {
    await openEditForm();

    const box = screen.getByLabelText('Priority');
    await userEvent.clear(box);
    expect(box).toHaveValue(null);
    await userEvent.type(box, '20');
    expect(box).toHaveDisplayValue('20');
    await userEvent.click(screen.getByRole('button', { name: 'Update Profile' }));

    await waitFor(() => expect(mockUpdateProfile).toHaveBeenCalledTimes(1));
    expect(mockUpdateProfile).toHaveBeenCalledWith('profile-1', expect.objectContaining({ priority: 20 }));
  });

  it('sends a fraction as typed, for the server to refuse, rather than rounding it', async () => {
    await openEditForm();

    const box = screen.getByLabelText('Priority');
    await userEvent.clear(box);
    await userEvent.type(box, '20.5');
    await userEvent.click(screen.getByRole('button', { name: 'Update Profile' }));

    await waitFor(() => expect(mockUpdateProfile).toHaveBeenCalledTimes(1));
    expect(mockUpdateProfile).toHaveBeenCalledWith('profile-1', expect.objectContaining({ priority: 20.5 }));
  });

  it('saves an empty box as 0', async () => {
    await openEditForm();

    await userEvent.clear(screen.getByLabelText('Priority'));
    await userEvent.click(screen.getByRole('button', { name: 'Update Profile' }));

    await waitFor(() => expect(mockUpdateProfile).toHaveBeenCalledTimes(1));
    expect(mockUpdateProfile).toHaveBeenCalledWith('profile-1', expect.objectContaining({ priority: 0 }));
  });
});
