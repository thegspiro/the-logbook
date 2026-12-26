/**
 * What Compliance Settings says on screen: names rather than stored codes, a
 * load that failed rather than an empty list, and the server's own reason when
 * a change is refused. Found by the full application review of 2026-12-23.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { renderWithRouter } from '../test/utils';
import type {
  ComplianceConfigData,
  ComplianceProfile,
  ComplianceReportSummary,
  AvailableRequirement,
} from '../types/training';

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
const mockUpdateConfig = vi.fn();
const mockGetAvailableRequirements = vi.fn();
const mockListReports = vi.fn();
const mockGetAvailablePositions = vi.fn();
const mockDeleteReport = vi.fn();
const mockDeleteProfile = vi.fn();

vi.mock('../services/trainingServices', () => ({
  complianceConfigService: {
    getConfig: (...args: unknown[]) => mockGetConfig(...args) as unknown,
    updateConfig: (...args: unknown[]) => mockUpdateConfig(...args) as unknown,
    initializeConfig: vi.fn(),
    getAvailableRequirements: (...args: unknown[]) => mockGetAvailableRequirements(...args) as unknown,
    getAvailablePositions: (...args: unknown[]) => mockGetAvailablePositions(...args) as unknown,
    listReports: (...args: unknown[]) => mockListReports(...args) as unknown,
    updateProfile: vi.fn(),
    createProfile: vi.fn(),
    deleteProfile: (...args: unknown[]) => mockDeleteProfile(...args) as unknown,
    generateReport: vi.fn(),
    deleteReport: (...args: unknown[]) => mockDeleteReport(...args) as unknown,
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

const requirement: AvailableRequirement = {
  id: 'req-1',
  name: 'CPR Certification',
  requirement_type: 'certification',
  source: 'department',
  frequency: null,
};

const profile: ComplianceProfile = {
  id: 'profile-1',
  configId: 'config-1',
  name: 'Active Firefighter',
  description: 'Some description',
  membershipTypes: [],
  compliantThresholdOverride: 90,
  atRiskThresholdOverride: 70,
  requiredRequirementIds: ['req-1'],
  optionalRequirementIds: [],
  adminHoursRequirements: [],
  isActive: true,
  priority: 0,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const baseConfig: ComplianceConfigData = {
  id: 'config-1',
  organizationId: 'org-1',
  thresholdType: 'percentage',
  compliantThreshold: 100,
  atRiskThreshold: 75,
  gracePeriodDays: 0,
  includeCurrentMonth: true,
  autoReportFrequency: 'monthly',
  reportEmailRecipients: ['chief@dept.com'],
  reportDayOfMonth: 1,
  notifyNonCompliantMembers: false,
  notifyDaysBeforeDeadline: [30, 14, 7],
  profiles: [profile],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

async function renderLoaded() {
  // The active tab is read from the URL (`?tab=`), and renderWithRouter uses
  // a real BrowserRouter over jsdom's actual window.history — which, unlike
  // component state, is not reset between tests. Without this, a `?tab=`
  // pushed by an earlier test's tab click leaks into the next test's initial
  // render.
  window.history.pushState({}, '', '/training/compliance-config');
  renderWithRouter(<ComplianceRequirementsConfigPage />);
  await waitFor(() => {
    expect(screen.getByRole('heading', { level: 1, name: 'Compliance Settings' })).toBeInTheDocument();
    // The heading is drawn above the loading spinner too.
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
}

const report: ComplianceReportSummary = {
  id: 'report-1',
  organizationId: 'org-1',
  reportType: 'annual',
  periodLabel: '2026',
  periodYear: 2026,
  status: 'completed',
  emailedTo: ['chief@dept.com'],
  generatedAt: '2026-02-01T00:00:00Z',
};

const refused = (detail: string) => Object.assign(new Error(detail), { response: { status: 400, data: { detail } } });

const openTab = async (name: string) => {
  await renderLoaded();
  await userEvent.click(screen.getByRole('button', { name }));
};

describe('ComplianceRequirementsConfigPage, what the screen says', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetConfig.mockReset().mockResolvedValue(baseConfig);
    mockUpdateConfig.mockReset().mockResolvedValue(baseConfig);
    mockGetAvailableRequirements.mockReset().mockResolvedValue({ requirements: [requirement] });
    mockGetAvailablePositions.mockReset().mockResolvedValue({ positions: [{ id: 'pos-1', name: 'Captain' }] });
    mockListReports.mockReset().mockResolvedValue({ reports: [report], total: 1 });
    mockListCategories.mockReset().mockResolvedValue([]);
    mockDeleteProfile.mockReset();
    mockDeleteReport.mockReset();
  });

  describe('thresholds', () => {
    it('gives the at-risk band as the figures between the two thresholds', async () => {
      await renderLoaded();

      expect(screen.getByText('At Risk: ≥ 75% and < 100%')).toBeInTheDocument();
    });

    it('says there is no at-risk band when the thresholds are equal', async () => {
      mockGetConfig.mockResolvedValue({ ...baseConfig, compliantThreshold: 75, atRiskThreshold: 75 });
      await renderLoaded();

      expect(screen.getByText('At Risk: none, because both thresholds are 75%')).toBeInTheDocument();
    });

    it.each(['30, two weeks, 7', '30, 7.5', '14 days'])('refuses reminder days of "%s"', async (typed) => {
      await renderLoaded();
      const days = screen.getByLabelText('Reminder Days Before Deadline');
      await userEvent.clear(days);
      await userEvent.type(days, typed);

      await userEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));

      expect(toast.error).toHaveBeenCalledWith(
        expect.stringMatching(/^Reminder days must be whole numbers separated by commas/)
      );
      expect(mockUpdateConfig).not.toHaveBeenCalled();
      expect(days).toHaveValue(typed);
    });
  });

  describe('profiles', () => {
    const withProfile = (overrides: Partial<ComplianceProfile>) =>
      mockGetConfig.mockResolvedValue({ ...baseConfig, profiles: [{ ...profile, ...overrides }] });

    it('names membership types as the rest of the app does', async () => {
      withProfile({ membershipTypes: ['life', 'mutual_aid'] });
      await openTab('Profiles');

      expect(screen.getByText('Types: Life, mutual aid')).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: /Add Profile/ }));
      expect(screen.getByRole('button', { name: 'Life' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'life' })).not.toBeInTheDocument();
    });

    it('counts requirements in words that agree', async () => {
      await openTab('Profiles');

      expect(screen.getByText('Required: 1 requirement')).toBeInTheDocument();
    });

    it('says the lists could not be loaded, and does not call their entries deleted', async () => {
      withProfile({
        roleIds: ['pos-1'],
        adminHoursRequirements: [{ category_id: 'cat-1', required_hours: 5, frequency: 'annual' }],
      });
      mockGetAvailableRequirements.mockRejectedValueOnce(new Error('down'));
      mockGetAvailablePositions.mockRejectedValueOnce(new Error('down'));
      mockListCategories.mockRejectedValueOnce(new Error('down'));
      await openTab('Profiles');

      expect(screen.getByRole('alert')).toHaveTextContent(
        'The training requirements, positions and admin hours categories could not be loaded'
      );
      expect(screen.queryByText(/Deleted position/)).not.toBeInTheDocument();
      expect(screen.getByText('Positions: Name not loaded')).toBeInTheDocument();
      expect(screen.queryByText('req-1')).not.toBeInTheDocument();
      expect(screen.queryByText(/cat-1/)).not.toBeInTheDocument();

      mockListCategories.mockResolvedValue([{ id: 'cat-1', name: 'Station duty', isActive: true }]);
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findByText('Positions: Captain')).toBeInTheDocument();
      expect(screen.getByText('CPR Certification')).toBeInTheDocument();
      expect(screen.getByText(/^Station duty: 5h/)).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('does not print the id of a requirement that is no longer offered', async () => {
      withProfile({ requiredRequirementIds: ['gone-1'] });
      await openTab('Profiles');

      expect(screen.queryByText('gone-1')).not.toBeInTheDocument();
      expect(screen.getByText('Inactive or deleted requirement')).toBeInTheDocument();
    });

    it('gives the reason a profile was not deleted', async () => {
      mockDeleteProfile.mockRejectedValue(refused('This profile was already removed'));
      await openTab('Profiles');

      await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Delete profile' }));

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This profile was already removed'));
    });
  });

  describe('reports', () => {
    it('counts the addresses in the schedule summary, not the commas', async () => {
      mockGetConfig.mockResolvedValue({ ...baseConfig, autoReportFrequency: 'yearly' });
      await openTab('Auto Reports');
      const recipients = screen.getByPlaceholderText('chief@dept.com, training@dept.com');
      await userEvent.clear(recipients);
      await userEvent.type(recipients, 'chief@dept.com, ');

      expect(
        screen.getByText(/^A yearly compliance report .* on day 1 of January each year and emailed to 1 recipient\./)
      ).toBeInTheDocument();

      await userEvent.type(recipients, 'training@dept.com,');
      expect(screen.getByText(/emailed to 2 recipients\./)).toBeInTheDocument();
    });

    it('names the report type and counts who it was emailed to', async () => {
      await openTab('Report History');

      const history = await screen.findByText('· Emailed to 1 recipient');
      expect(history).toBeInTheDocument();
      expect(screen.queryByText('annual')).not.toBeInTheDocument();
      expect(screen.getByText('Yearly', { selector: 'span' })).toBeInTheDocument();
    });

    it('gives the reason a report was not deleted', async () => {
      mockDeleteReport.mockRejectedValue(refused('This report was already removed'));
      await openTab('Report History');

      await userEvent.click(await screen.findByRole('button', { name: 'Delete report' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This report was already removed'));
    });
  });
});
