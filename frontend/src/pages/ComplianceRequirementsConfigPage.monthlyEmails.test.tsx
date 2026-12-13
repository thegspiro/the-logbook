/**
 * The monthly training emails on the compliance settings page.
 *
 * The Required box used to write the member email policy the moment it was
 * ticked, while every other setting on the same card waited for Save
 * Configuration: an officer who ticked it and then walked away from the
 * page, expecting to discard their edits, had already changed the policy.
 * It is now part of the draft and saved with the rest.
 *
 * A recipient position nobody holds is also marked on the card, since the
 * email then reaches no one and only the server log would otherwise say so.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { renderWithRouter } from '../test/utils';
import type { AvailablePosition, ComplianceConfigData, MonthlyEmailsSettings } from '../types/training';
import type { MemberEmailPolicy } from '../services/communicationsServices';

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
const mockGetAvailablePositions = vi.fn();

vi.mock('../services/trainingServices', () => ({
  complianceConfigService: {
    getConfig: (...args: unknown[]) => mockGetConfig(...args) as unknown,
    updateConfig: (...args: unknown[]) => mockUpdateConfig(...args) as unknown,
    initializeConfig: vi.fn(),
    getAvailableRequirements: vi.fn().mockResolvedValue({ requirements: [] }),
    getAvailablePositions: (...args: unknown[]) => mockGetAvailablePositions(...args) as unknown,
    listReports: vi.fn().mockResolvedValue({ reports: [], total: 0 }),
    updateProfile: vi.fn(),
    createProfile: vi.fn(),
    deleteProfile: vi.fn(),
    generateReport: vi.fn(),
    deleteReport: vi.fn(),
    emailReport: vi.fn(),
    previewMonthlyEmail: vi.fn(),
  },
}));

const mockGetPolicy = vi.fn();
const mockSetRequired = vi.fn();

vi.mock('../services/communicationsServices', () => ({
  emailTemplatesService: {
    getMemberEmailPolicy: (...args: unknown[]) => mockGetPolicy(...args) as unknown,
    setEmailKindRequired: (...args: unknown[]) => mockSetRequired(...args) as unknown,
  },
}));

vi.mock('../modules/admin-hours/services/api', () => ({
  adminHoursCategoryService: {
    list: vi.fn().mockResolvedValue([]),
  },
}));

import ComplianceRequirementsConfigPage from './ComplianceRequirementsConfigPage';
import { DEFAULT_MONTHLY_EMAILS } from '../components/training/monthlyEmailsDefaults';

const SUMMARY = 'monthly_training_summary';
const OFFICER = 'training_officer_monthly_report';
const CHIEF = 'chief_training_escalation';

const policy = (required: string[]): MemberEmailPolicy => ({
  emails: [SUMMARY, OFFICER, CHIEF].map((key) => ({
    key,
    label: key,
    required: false,
    default_on: true,
    audience: 'members',
    includes: [],
    rationale: '',
    legacy_preference: null,
    department_required: required.includes(key),
  })),
  texts: [],
  text_conditions: [],
  can_edit: true,
});

const config = (monthlyEmails: MonthlyEmailsSettings = DEFAULT_MONTHLY_EMAILS): ComplianceConfigData => ({
  id: 'config-1',
  organizationId: 'org-1',
  thresholdType: 'percentage',
  compliantThreshold: 100,
  atRiskThreshold: 75,
  gracePeriodDays: 0,
  includeCurrentMonth: true,
  autoReportFrequency: 'monthly',
  reportEmailRecipients: [],
  reportDayOfMonth: 1,
  notifyNonCompliantMembers: false,
  notifyDaysBeforeDeadline: [30, 14, 7],
  monthlyEmails,
  profiles: [],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
});

const positions: AvailablePosition[] = [
  { id: 'p1', name: 'Training Officer', slug: 'training_officer', holders: 2, offices: ['training_officer'] },
  { id: 'p2', name: 'Fire Chief', slug: 'fire_chief', holders: 0, offices: ['chief'] },
  { id: 'p3', name: 'Captain', slug: 'captain', holders: 1, offices: [] },
];

async function renderLoaded() {
  window.history.pushState({}, '', '/training/compliance-config');
  renderWithRouter(<ComplianceRequirementsConfigPage />);
  await waitFor(() => {
    expect(screen.getByRole('heading', { name: 'Training officer report' })).toBeInTheDocument();
  });
  await waitFor(() => expect(mockGetPolicy).toHaveBeenCalled());
}

const requiredBox = (title: string) => {
  const card = screen.getByRole('region', { name: title });
  return within(card).getByRole('checkbox', { name: /^Required/ });
};

describe('ComplianceRequirementsConfigPage — monthly training emails', () => {
  beforeEach(() => {
    mockGetConfig.mockReset();
    mockGetConfig.mockResolvedValue(config());
    mockUpdateConfig.mockReset();
    mockUpdateConfig.mockResolvedValue(config());
    mockGetAvailablePositions.mockReset();
    mockGetAvailablePositions.mockResolvedValue({ positions });
    mockGetPolicy.mockReset();
    mockGetPolicy.mockResolvedValue(policy([]));
    mockSetRequired.mockReset();
    mockSetRequired.mockImplementation((kind: string) => Promise.resolve(policy([kind])));
    vi.mocked(toast.success).mockReset();
    vi.mocked(toast.error).mockReset();
  });

  it('a Required box waits for Save Configuration', async () => {
    await renderLoaded();
    const box = requiredBox('Training officer report');

    await userEvent.click(box);
    expect(box).toBeChecked();
    expect(mockSetRequired).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));

    await waitFor(() => expect(mockSetRequired).toHaveBeenCalledTimes(1));
    expect(mockSetRequired).toHaveBeenCalledWith(OFFICER, true);
  });

  it('a Required-only save does not write the configuration', async () => {
    // The whole form is sent on a configuration save; a policy-only save that
    // sent it too would put back any threshold saved from another tab since.
    await renderLoaded();
    await userEvent.click(requiredBox('Member summary'));

    await userEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));

    await waitFor(() => expect(mockSetRequired).toHaveBeenCalledWith(SUMMARY, true));
    expect(mockUpdateConfig).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith('Configuration saved');
  });

  it('a configuration change and a Required change are both saved', async () => {
    await renderLoaded();
    await userEvent.click(screen.getByRole('switch', { name: 'Member summary' }));
    await userEvent.click(requiredBox('Training officer report'));

    await userEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));

    await waitFor(() => expect(mockSetRequired).toHaveBeenCalledWith(OFFICER, true));
    expect(mockUpdateConfig).toHaveBeenCalledTimes(1);
  });

  it('a box ticked and unticked again changes nothing on Save', async () => {
    await renderLoaded();
    const box = requiredBox('Member summary');
    await userEvent.click(box);
    await userEvent.click(box);

    await userEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Configuration saved'));
    expect(mockSetRequired).not.toHaveBeenCalled();
  });

  it('turning the chief email on marks it required, saved with the rest', async () => {
    await renderLoaded();
    await userEvent.click(screen.getByRole('switch', { name: "Chief's escalation" }));
    expect(requiredBox("Chief's escalation")).toBeChecked();
    expect(mockSetRequired).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));

    await waitFor(() => expect(mockSetRequired).toHaveBeenCalledWith(CHIEF, true));
  });

  it('a failed config save leaves the policy alone', async () => {
    mockUpdateConfig.mockRejectedValue(new Error('boom'));
    await renderLoaded();
    await userEvent.click(screen.getByRole('switch', { name: 'Member summary' }));
    await userEvent.click(requiredBox('Member summary'));

    await userEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(mockSetRequired).not.toHaveBeenCalled();
  });

  it('a failed policy write is reported and the box keeps the change to retry', async () => {
    mockSetRequired.mockRejectedValue(new Error('nope'));
    await renderLoaded();
    await userEvent.click(requiredBox('Member summary'));

    await userEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('nope')));
    expect(toast.success).not.toHaveBeenCalledWith('Configuration saved');
    expect(requiredBox('Member summary')).toBeChecked();
  });

  it('a write that succeeded before a later one failed is undone if the box is cleared', async () => {
    mockSetRequired
      .mockImplementationOnce(() => Promise.resolve(policy([SUMMARY])))
      .mockImplementationOnce(() => Promise.reject(new Error('nope')));
    await renderLoaded();
    await userEvent.click(requiredBox('Member summary'));
    await userEvent.click(requiredBox('Training officer report'));
    await userEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(mockSetRequired.mock.calls).toEqual([
      [SUMMARY, true],
      [OFFICER, true],
    ]);

    mockSetRequired.mockReset();
    mockSetRequired.mockImplementation(() => Promise.resolve(policy([OFFICER])));
    await userEvent.click(requiredBox('Member summary'));
    await userEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));

    await waitFor(() => expect(mockSetRequired).toHaveBeenCalledTimes(2));
    expect(mockSetRequired).toHaveBeenCalledWith(OFFICER, true);
    expect(mockSetRequired).toHaveBeenCalledWith(SUMMARY, false);
  });

  it("a retry after a partial save leaves another administrator's change alone", async () => {
    // The first write's response carries a change to the chief's email made
    // elsewhere meanwhile; it is not this officer's to undo.
    mockSetRequired
      .mockImplementationOnce(() => Promise.resolve(policy([SUMMARY, CHIEF])))
      .mockImplementationOnce(() => Promise.reject(new Error('nope')));
    await renderLoaded();
    await userEvent.click(requiredBox('Member summary'));
    await userEvent.click(requiredBox('Training officer report'));
    await userEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());

    mockSetRequired.mockReset();
    mockSetRequired.mockImplementation(() => Promise.resolve(policy([SUMMARY, OFFICER, CHIEF])));
    await userEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Configuration saved'));
    expect(mockSetRequired.mock.calls).toEqual([[OFFICER, true]]);
  });

  it('a box ticked while a save is in flight survives its response, and is saved next', async () => {
    let release: (value: MemberEmailPolicy) => void = () => undefined;
    mockSetRequired.mockImplementationOnce(
      () =>
        new Promise<MemberEmailPolicy>((resolve) => {
          release = resolve;
        })
    );
    await renderLoaded();
    await userEvent.click(requiredBox('Member summary'));
    await userEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));
    await waitFor(() => expect(mockSetRequired).toHaveBeenCalledWith(SUMMARY, true));

    await userEvent.click(requiredBox('Training officer report'));
    release(policy([SUMMARY]));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Configuration saved'));

    expect(requiredBox('Member summary')).toBeChecked();
    expect(requiredBox('Training officer report')).toBeChecked();

    mockSetRequired.mockReset();
    mockSetRequired.mockImplementation(() => Promise.resolve(policy([SUMMARY, OFFICER])));
    await userEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));
    await waitFor(() => expect(mockSetRequired).toHaveBeenCalledTimes(1));
    expect(mockSetRequired).toHaveBeenCalledWith(OFFICER, true);
  });

  it('marks a recipient position that nobody holds', async () => {
    await renderLoaded();
    const chief = screen.getByRole('region', { name: "Chief's escalation" });
    // The stored "chief" office key expands to Fire Chief, which nobody holds.
    expect(within(chief).getByText(/Nobody holds the selected positions/)).toBeInTheDocument();
    const officer = screen.getByRole('region', { name: 'Training officer report' });
    expect(within(officer).queryByText(/Nobody holds the selected positions/)).not.toBeInTheDocument();
  });
});
