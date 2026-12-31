import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';

const mockGetUsers = vi.fn();
const mockGetConfig = vi.fn();
const mockGetApparatusOptions = vi.fn();
vi.mock('../../services/api', () => ({
  shiftCompletionService: {},
  trainingModuleConfigService: {
    getConfig: (...a: unknown[]) => mockGetConfig(...a) as unknown,
  },
  userService: {
    getUsers: (...a: unknown[]) => mockGetUsers(...a) as unknown,
  },
}));

vi.mock('../../modules/scheduling/services/api', () => ({
  schedulingService: {
    getApparatusOptions: (...a: unknown[]) => mockGetApparatusOptions(...a) as unknown,
    // The call-type chips come from the department's one list, not a
    // report-specific one.
    getFeatureSettings: () =>
      Promise.resolve({
        call_tracking: {
          mode: 'detailed',
          call_types: [
            { slug: 'structure_fire', label: 'Structure Fire', active: true },
            { slug: 'brush', label: 'Brush Fire', active: false },
          ],
        },
      }),
  },
}));

vi.mock('../../stores/authStore', () => {
  const state = { user: { id: 'officer-1', organization_id: 'org-1' } };
  return {
    // Selector-aware, as the real store is: the draft hook reads the user id through one.
    useAuthStore: (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state),
  };
});

vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));

import ManualShiftReportPage from './ManualShiftReportPage';
import { sessionDraftKey, writeSessionDraft } from '../../utils/sessionDrafts';
import { getTodayLocalDate } from '../../utils/dateFormatting';

describe('ManualShiftReportPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    mockGetUsers.mockReset();
    mockGetUsers.mockResolvedValue([
      { id: 'u1', first_name: 'Jordan', last_name: 'Avery', username: 'javery', status: 'active' },
      { id: 'u2', first_name: 'Jordan', last_name: 'Pike', username: 'jpike', status: 'dropped_voluntary' },
    ]);
    mockGetConfig.mockReset();
    mockGetConfig.mockResolvedValue({ manual_entry_require_apparatus: true });
    mockGetApparatusOptions.mockReset();
    mockGetApparatusOptions.mockResolvedValue({
      options: [{ id: 'app-1', name: 'Engine 1', unit_number: 'E-1', apparatus_type: 'engine', source: 'basic' }],
    });
  });

  it('says the apparatus list could not be loaded, not that none is configured', async () => {
    mockGetApparatusOptions.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    renderWithRouter(<ManualShiftReportPage />);

    expect(await screen.findByText('The apparatus list could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByText(/No apparatus configured/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('option', { name: /Engine 1/ })).toBeInTheDocument();
    expect(screen.queryByText('The apparatus list could not be loaded.')).not.toBeInTheDocument();
  });

  it('says the member list could not be loaded, not that nobody matches', async () => {
    mockGetUsers.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    renderWithRouter(<ManualShiftReportPage />);

    expect(await screen.findByText('The member list could not be loaded.')).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText(/search/i), 'jor');
    expect(screen.queryByText('No matching members found.')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /Jordan Avery/ })).toBeInTheDocument();
  });

  // A shared station's member list carries no usernames.
  it('tells two members of the same name apart by their membership number', async () => {
    mockGetUsers.mockResolvedValue([
      { id: 'u1', first_name: 'Alex', last_name: 'Rivera', username: '', membership_number: '42', status: 'active' },
      { id: 'u2', first_name: 'Alex', last_name: 'Rivera', username: '', membership_number: '87', status: 'active' },
    ]);
    const user = userEvent.setup();
    renderWithRouter(<ManualShiftReportPage />);
    const search = await screen.findByPlaceholderText(/search/i);

    await user.type(search, 'alex');
    expect(await screen.findByRole('button', { name: /Alex Rivera\s*#42/ })).toBeInTheDocument();
    await user.clear(search);
    await user.type(search, '87');
    expect(await screen.findByRole('button', { name: /Alex Rivera\s*#87/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /#42/ })).not.toBeInTheDocument();
  });

  it('keeps a time the officer already typed when the settings load on a retry', async () => {
    mockGetConfig.mockRejectedValueOnce(new Error('offline'));
    mockGetConfig.mockResolvedValue({
      manual_entry_require_apparatus: true,
      manual_entry_default_start_time: '19:00',
      manual_entry_default_duration_hours: 12,
    });
    const user = userEvent.setup();
    renderWithRouter(<ManualShiftReportPage />);
    await screen.findByText("The department's shift report settings could not be loaded.");
    const start = screen.getByLabelText(/^Start Time/);
    await user.type(start, '06:30');

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/^Apparatus \*$/)).toBeInTheDocument();
    expect(start).toHaveValue('06:30');
  });

  it("says the department's report settings could not be loaded, and applies them on a retry", async () => {
    mockGetConfig.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    renderWithRouter(<ManualShiftReportPage />);

    expect(await screen.findByText("The department's shift report settings could not be loaded.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/^Apparatus \*$/)).toBeInTheDocument();
    expect(screen.queryByText("The department's shift report settings could not be loaded.")).not.toBeInTheDocument();
  });

  // Forms review F-6, owner decision 2026-11-06.
  it('restores a half-written report from its local draft, and says so', async () => {
    const user = userEvent.setup();
    const view = renderWithRouter(<ManualShiftReportPage />);
    await user.selectOptions(await screen.findByLabelText(/^Apparatus/), 'app-1');
    await user.type(screen.getByLabelText('Overall Shift Narrative'), 'Quiet night, two EMS assists.');
    view.unmount();

    renderWithRouter(<ManualShiftReportPage />);
    expect(await screen.findByText('Restored your unsaved draft.')).toBeInTheDocument();
    expect(screen.getByLabelText('Overall Shift Narrative')).toHaveValue('Quiet night, two EMS assists.');
    expect(await screen.findByLabelText(/^Apparatus/)).toHaveValue('app-1');
  });

  it("puts a fresh report's dates and times back when the draft is discarded", async () => {
    writeSessionDraft(sessionDraftKey('officer-1', 'manual-shift-report'), {
      apparatusId: 'app-1',
      shiftDate: '2026-01-03',
      startTime: '19:00',
      endDate: '2026-01-04',
      endTime: '07:00',
      callsResponded: 2,
      callTypes: [],
      narrative: 'Old report',
      crew: [],
      selectedIds: [],
      traineeEvals: {},
    });
    const user = userEvent.setup();
    renderWithRouter(<ManualShiftReportPage />);
    expect(await screen.findByText('Restored your unsaved draft.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Start Date/)).toHaveValue('2026-01-03');

    await user.click(await screen.findByRole('button', { name: /discard/i }));

    const today = getTodayLocalDate('America/Chicago');
    expect(screen.getByLabelText(/^Start Date/)).toHaveValue(today);
    expect(screen.getByLabelText(/^Start Time/)).toHaveValue('');
    expect(screen.getByLabelText(/^End Date/)).toHaveValue(today);
    expect(screen.getByLabelText(/^End Time/)).toHaveValue('');
    expect(screen.getByLabelText('Overall Shift Narrative')).toHaveValue('');
  });

  it('offers only current members to add to the crew', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ManualShiftReportPage />);

    await user.type(await screen.findByRole('textbox', { name: 'Search members to add' }), 'Jordan');

    expect(await screen.findByRole('button', { name: /Jordan Avery/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Jordan Pike/ })).not.toBeInTheDocument();
  });

  it('names its fields by their labels and exposes the chosen call types', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ManualShiftReportPage />);

    expect(await screen.findByLabelText(/^Apparatus/)).toBeInTheDocument();
    for (const label of [
      /^Start Date/,
      /^Start Time/,
      /^End Date/,
      /^End Time/,
      'Calls Responded',
      'Overall Shift Narrative',
    ]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
    expect(screen.getByRole('textbox', { name: 'Search members to add' })).toBeInTheDocument();

    const structure = await screen.findByRole('button', { name: 'Structure Fire' });
    // A retired type is not offered for a new report.
    expect(screen.queryByRole('button', { name: 'Brush Fire' })).not.toBeInTheDocument();
    expect(structure).toHaveAttribute('aria-pressed', 'false');
    await user.click(structure);
    expect(structure).toHaveAttribute('aria-pressed', 'true');
  });
});
