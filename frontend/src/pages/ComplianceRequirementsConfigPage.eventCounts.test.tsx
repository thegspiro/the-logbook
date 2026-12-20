/**
 * A compliance profile's event attendance requirements ("3 community
 * outreach events a year", owner decisions 2026-12-19) round-trip through
 * the profile form: loaded into the editor, sent on save with their ids, and
 * checked before the request goes out.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { renderWithRouter } from '../test/utils';
import type { ComplianceConfigData, ComplianceProfile, EventCountRequirementItem } from '../types/training';

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean; user: { timezone?: string } }) => unknown) =>
    selector({ checkPermission: () => true, user: { timezone: 'UTC' } }),
}));

const mockGetConfig = vi.fn();
const mockUpdateProfile = vi.fn();

vi.mock('../services/trainingServices', () => ({
  complianceConfigService: {
    getConfig: (...args: unknown[]) => mockGetConfig(...args) as unknown,
    updateConfig: vi.fn(),
    initializeConfig: vi.fn(),
    getAvailableRequirements: () => Promise.resolve({ requirements: [] }),
    listReports: () => Promise.resolve({ reports: [], total: 0 }),
    updateProfile: (...args: unknown[]) => mockUpdateProfile(...args) as unknown,
    createProfile: vi.fn(),
    deleteProfile: vi.fn(),
  },
}));

vi.mock('../modules/admin-hours/services/api', () => ({
  adminHoursCategoryService: { list: () => Promise.resolve([]) },
}));

const mockVisibleTypes = vi.fn();
vi.mock('../services/eventServices', () => ({
  eventService: {
    getVisibleEventTypesWithCategories: (...args: unknown[]) => mockVisibleTypes(...args) as unknown,
  },
}));

import ComplianceRequirementsConfigPage from './ComplianceRequirementsConfigPage';

const outreach: EventCountRequirementItem = {
  id: 'req-outreach',
  name: 'Community outreach',
  event_types: ['public_education'],
  custom_categories: [],
  required_count: 3,
  period: 'year',
  period_start_month: 1,
  period_start_day: 1,
  proration: 'time_left',
  proration_percent: null,
  quarterly_reminders: false,
};

const profile: ComplianceProfile = {
  id: 'profile-1',
  configId: 'config-1',
  name: 'Active Firefighter',
  membershipTypes: [],
  requiredRequirementIds: [],
  optionalRequirementIds: [],
  adminHoursRequirements: [],
  eventCountRequirements: [outreach],
  isActive: true,
  priority: 0,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const config: ComplianceConfigData = {
  id: 'config-1',
  organizationId: 'org-1',
  thresholdType: 'percentage',
  compliantThreshold: 100,
  atRiskThreshold: 75,
  gracePeriodDays: 0,
  includeCurrentMonth: true,
  autoReportFrequency: 'none',
  reportEmailRecipients: [],
  reportDayOfMonth: 1,
  notifyNonCompliantMembers: false,
  notifyDaysBeforeDeadline: [30, 14, 7],
  profiles: [profile],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

async function openEditForm() {
  window.history.pushState({}, '', '/training/compliance-config');
  renderWithRouter(<ComplianceRequirementsConfigPage />);
  await userEvent.click(await screen.findByRole('button', { name: 'Profiles' }));
  expect(await screen.findByText('Community outreach: 3 events / year')).toBeInTheDocument();
  await userEvent.click(screen.getByTitle('Edit'));
  await screen.findByRole('button', { name: 'Update Profile' });
}

const sentRequirements = (): EventCountRequirementItem[] => {
  const payload = mockUpdateProfile.mock.calls[0]?.[1] as { event_count_requirements: EventCountRequirementItem[] };
  return payload.event_count_requirements;
};

describe('ComplianceRequirementsConfigPage — event attendance requirements', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetConfig.mockReset();
    mockGetConfig.mockResolvedValue(config);
    mockUpdateProfile.mockReset();
    mockUpdateProfile.mockResolvedValue(profile);
    mockVisibleTypes.mockReset();
    mockVisibleTypes.mockResolvedValue({
      visible_event_types: [],
      custom_event_categories: [{ value: 'station_tour', label: 'Station Tours', color: 'red' }],
      visible_custom_categories: [],
      membership_types: [],
    });
  });

  it('sends an edited requirement back with its id', async () => {
    await openEditForm();

    const count = screen.getByLabelText('Events');
    await userEvent.clear(count);
    await userEvent.type(count, '4');
    await userEvent.click(screen.getByRole('checkbox', { name: /Station Tours/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Update Profile' }));

    await waitFor(() => expect(mockUpdateProfile).toHaveBeenCalledTimes(1));
    expect(sentRequirements()).toEqual([{ ...outreach, required_count: 4, custom_categories: ['station_tour'] }]);
  });

  it('sends the percentage only for a fixed-percentage requirement', async () => {
    await openEditForm();

    await userEvent.selectOptions(
      screen.getByLabelText('Members who join during a period'),
      'A fixed percentage of the count'
    );
    const percent = screen.getByLabelText('Percentage owed');
    expect(percent).toHaveValue(50);
    await userEvent.clear(percent);
    await userEvent.type(percent, '25');
    await userEvent.click(screen.getByRole('button', { name: 'Update Profile' }));

    await waitFor(() => expect(mockUpdateProfile).toHaveBeenCalledTimes(1));
    expect(sentRequirements()).toEqual([{ ...outreach, proration: 'fixed_percent', proration_percent: 25 }]);
  });

  it('sends the quarterly reminder switch the officer ticked', async () => {
    await openEditForm();

    const reminders = screen.getByRole('checkbox', { name: /Email quarterly reminders/ });
    expect(reminders).not.toBeChecked();
    await userEvent.click(reminders);
    await userEvent.click(screen.getByRole('button', { name: 'Update Profile' }));

    await waitFor(() => expect(mockUpdateProfile).toHaveBeenCalledTimes(1));
    expect(sentRequirements()).toEqual([{ ...outreach, quarterly_reminders: true }]);
  });

  it('refuses a new requirement with nothing to count before sending it', async () => {
    await openEditForm();

    await userEvent.click(screen.getByRole('button', { name: /Add event attendance requirement/ }));
    const fresh = screen.getByRole('group', { name: 'Event count requirement 2' });
    await userEvent.type(within(fresh).getByLabelText('Name'), 'Fundraisers');
    await userEvent.click(screen.getByRole('button', { name: 'Update Profile' }));

    expect(toast.error).toHaveBeenCalledWith('Choose at least one event type or category for Fundraisers');
    expect(mockUpdateProfile).not.toHaveBeenCalled();
  });

  it('removes a requirement', async () => {
    await openEditForm();

    const row = screen.getByRole('group', { name: 'Community outreach' });
    await userEvent.click(within(row).getByRole('button', { name: 'Remove Community outreach' }));
    await userEvent.click(screen.getByRole('button', { name: 'Update Profile' }));

    await waitFor(() => expect(mockUpdateProfile).toHaveBeenCalledTimes(1));
    expect(sentRequirements()).toEqual([]);
  });
});
