import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import type { HistoricalImportDetail, MeetingPreview } from '../../../modules/integrations/types/historicalImport';

const mockPreview = vi.fn();
const mockSettings = vi.fn();
const mockCommit = vi.fn();
const mockUndoPreview = vi.fn();
const mockUndo = vi.fn();

vi.mock('../../../modules/integrations/services/historicalImportApi', () => ({
  historicalImportService: {
    getMeetingPreview: (...a: unknown[]) => mockPreview(...a) as unknown,
    updateMeetingSettings: (...a: unknown[]) => mockSettings(...a) as unknown,
    commitMeetings: (...a: unknown[]) => mockCommit(...a) as unknown,
    getUndoPreview: (...a: unknown[]) => mockUndoPreview(...a) as unknown,
    undoStep: (...a: unknown[]) => mockUndo(...a) as unknown,
  },
}));

const mockIsModuleOn = vi.fn();
vi.mock('../../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({
    enabledModules: null,
    isModuleOn: (key: string) => mockIsModuleOn(key) as boolean,
    isLoading: false,
  }),
}));

const mockCheckPermission = vi.fn();
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ checkPermission: (p: string) => mockCheckPermission(p) as boolean }),
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import MeetingsSection from './MeetingsSection';

const detail: HistoricalImportDetail = {
  import: {
    id: 'hist-1',
    status: 'routed',
    source_filename: 'FCVFDHours.csv',
    source_system: 'Hours database',
    timezone: 'America/New_York',
    row_count: 6,
  },
  headers: ['VID', 'Date', 'Start', 'End', 'Admin', 'FCVFDCoMeeting'],
  column_mapping: { membership_number: 'VID' },
  hour_columns: { Admin: 'admin' },
  call_columns: {},
  fields: ['membership_number'],
  record_types: ['shift', 'on_call', 'training', 'admin', 'ignore'],
  importable_types: ['shift', 'on_call', 'admin', 'training'],
  call_types: [],
  routing: { rows: 6, skipped: 0, with_errors: 0, errors: [], notes: {}, types: {} },
  rows_imported: 0,
  batches: [],
  settings_locked: false,
};

const preview = (overrides: Partial<MeetingPreview> = {}): MeetingPreview => ({
  settings: {
    mode: 'column',
    column: 'FCVFDCoMeeting',
    week: 2,
    weekday: 0,
    start: '20:00',
    end: '21:00',
    min_members: 3,
    lookback_months: 24,
  },
  headers: detail.headers,
  meeting_rows: 410,
  meeting_dates: 25,
  qualifying_dates: 23,
  first_date: '2025-01-13',
  last_date: '2026-11-09',
  skipped_rows: 2,
  meetings_created: 0,
  already_held_dates: ['2026-10-12'],
  short_dates: [
    { date: '2025-07-14', members: 2 },
    { date: '2025-12-08', members: 1 },
  ],
  dates: [{ date: '2026-11-09', members: 18, meeting_created: false }],
  members: [
    { user_id: 'u-alice', name: 'Alice Ng', attended: 20 },
    { user_id: 'u-bob', name: 'Bob Diaz', attended: 9 },
  ],
  can_commit: true,
  result: null,
  ...overrides,
});

const openSection = async (found = /23 meetings/) => {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <ConfirmProvider>
        <MeetingsSection detail={detail} />
      </ConfirmProvider>
    </MemoryRouter>
  );
  await user.click(screen.getByRole('button', { name: 'Set up meetings' }));
  await screen.findByText(found);
  return user;
};

describe('MeetingsSection', () => {
  beforeEach(() => {
    for (const mock of [mockPreview, mockSettings, mockCommit, mockUndoPreview, mockUndo]) mock.mockReset();
    mockIsModuleOn.mockReset().mockReturnValue(true);
    mockCheckPermission.mockReset().mockReturnValue(true);
    mockUndoPreview.mockRejectedValue(new Error('not in this test'));
    mockPreview.mockResolvedValue(preview());
    mockSettings.mockResolvedValue(preview());
    mockCommit.mockResolvedValue(
      preview({
        meetings_created: 23,
        result: { meetings_created: 23, present: 300, absent: 120, committed_at: '2026-12-15T19:00:00Z' },
      })
    );
  });

  it('goes further back when asked, up to the whole file', async () => {
    const older = preview({ qualifying_dates: 140, first_date: '2009-03-09' });
    mockSettings.mockResolvedValue({ ...older, settings: { ...older.settings, lookback_months: 0 } });
    const user = await openSection();
    const lookback = screen.getByLabelText('How far back');
    expect(lookback).toHaveDisplayValue('The last 24 months');

    await user.selectOptions(lookback, 'Everything in the file');

    expect(mockSettings).toHaveBeenCalledWith('hist-1', { lookback_months: 0 });
    expect(await screen.findByText('140 meetings')).toBeInTheDocument();
    expect(lookback).toHaveDisplayValue('Everything in the file');
  });

  it('shows the detected column and what it found', async () => {
    await openSection();
    expect(mockPreview).toHaveBeenCalledWith('hist-1');
    expect(screen.getByLabelText('A column marks meetings')).toBeChecked();
    expect(screen.getByLabelText('Meeting column')).toHaveValue('FCVFDCoMeeting');
    expect(screen.getByText(/2 meeting rows name someone not yet matched to a member/)).toBeInTheDocument();
    expect(screen.getByText(/1 date already has a business meeting/)).toBeInTheDocument();
    const short = screen.getByRole('list', { name: 'Dates with too few members' });
    expect(within(short).getAllByRole('listitem')).toHaveLength(2);
    const table = screen.getByRole('table', { name: 'Meetings attended by member' });
    expect(within(table).getByText('Alice Ng')).toBeInTheDocument();
    expect(within(table).getByText('20')).toBeInTheDocument();
  });

  it('counts one of a thing as one', async () => {
    mockPreview.mockResolvedValue(preview({ qualifying_dates: 1, meeting_rows: 1, meeting_dates: 1, skipped_rows: 1 }));
    await openSection(/^1 meeting$/);
    expect(await screen.findByText('1 meeting')).toBeInTheDocument();
    expect(screen.getByText(/from 1 meeting row on 1 date\./)).toBeInTheDocument();
    expect(screen.getByText(/1 meeting row names someone not/)).toBeInTheDocument();
  });

  it('switching to the schedule shows its controls and saves the mode', async () => {
    mockSettings.mockResolvedValue(preview({ settings: { ...preview().settings, mode: 'schedule' } }));
    const user = await openSection();

    await user.click(screen.getByLabelText('Meetings follow a schedule'));

    await waitFor(() => expect(mockSettings).toHaveBeenCalledWith('hist-1', { mode: 'schedule' }));
    expect(await screen.findByLabelText('Week of the month')).toHaveValue('2');
    expect(screen.getByLabelText('Day')).toHaveValue('0');
    expect(screen.getByLabelText('Starts')).toHaveValue('20:00');
    expect(screen.getByLabelText('Ends')).toHaveValue('21:00');
  });

  it('column mode can be chosen when no column was detected', async () => {
    mockPreview.mockResolvedValue(preview({ settings: { ...preview().settings, mode: 'schedule', column: '' } }));
    const user = await openSection();

    await user.click(screen.getByLabelText('A column marks meetings'));

    await waitFor(() => expect(mockSettings).toHaveBeenCalledWith('hist-1', { mode: 'column', column: 'VID' }));
  });

  it('saves a schedule change', async () => {
    mockPreview.mockResolvedValue(preview({ settings: { ...preview().settings, mode: 'schedule' } }));
    mockSettings.mockResolvedValue(preview({ settings: { ...preview().settings, mode: 'schedule', week: -1 } }));
    const user = await openSection();

    await user.selectOptions(screen.getByLabelText('Week of the month'), 'Last');

    await waitFor(() => expect(mockSettings).toHaveBeenCalledWith('hist-1', { week: -1 }));
  });

  it('saves the two times together and refuses a window that ends first', async () => {
    const scheduled = preview({ settings: { ...preview().settings, mode: 'schedule' } });
    mockPreview.mockResolvedValue(scheduled);
    mockSettings.mockResolvedValue(preview({ settings: { ...scheduled.settings, start: '22:00', end: '23:00' } }));
    await openSection();

    const starts = screen.getByLabelText('Starts');
    fireEvent.change(starts, { target: { value: '22:00' } });
    fireEvent.blur(starts);

    expect(screen.getByText('The meeting must end after it starts.')).toBeInTheDocument();
    expect(mockSettings).not.toHaveBeenCalled();

    const ends = screen.getByLabelText('Ends');
    fireEvent.change(ends, { target: { value: '23:00' } });
    fireEvent.blur(ends);

    await waitFor(() => expect(mockSettings).toHaveBeenCalledWith('hist-1', { start: '22:00', end: '23:00' }));
    expect(screen.queryByText('The meeting must end after it starts.')).not.toBeInTheDocument();
  });

  it('will not create meetings while the times on screen are not saved', async () => {
    mockPreview.mockResolvedValue(preview({ settings: { ...preview().settings, mode: 'schedule' } }));
    await openSection();

    const starts = screen.getByLabelText('Starts');
    fireEvent.change(starts, { target: { value: '22:00' } });
    fireEvent.blur(starts);

    expect(screen.getByRole('button', { name: 'Create meetings' })).toBeDisabled();
  });

  it('reads the preview again when the import is saved', async () => {
    const view = render(
      <ConfirmProvider>
        <MeetingsSection detail={detail} />
      </ConfirmProvider>
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Set up meetings' }));
    await screen.findByText(/23 meetings/);
    mockPreview.mockResolvedValue(preview({ qualifying_dates: 30 }));

    view.rerender(
      <ConfirmProvider>
        <MeetingsSection detail={{ ...detail, hour_columns: { Admin: 'admin', Other: 'admin' } }} />
      </ConfirmProvider>
    );

    expect(await screen.findByText(/30 meetings/)).toBeInTheDocument();
    expect(mockPreview).toHaveBeenCalledTimes(2);
  });

  it('counts the meetings from a fresh preview before asking', async () => {
    const user = await openSection();
    mockPreview.mockResolvedValue(preview({ qualifying_dates: 30 }));

    await user.click(screen.getByRole('button', { name: 'Create meetings' }));
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByText(/makes 30 past business meetings/)).toBeInTheDocument();
  });

  it('asks before creating the meetings, then reports them', async () => {
    const user = await openSection();

    await user.click(screen.getByRole('button', { name: 'Create meetings' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(/None counts toward voting eligibility until your secretary confirms/)
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Create meetings' }));

    await waitFor(() => expect(mockCommit).toHaveBeenCalledWith('hist-1'));
    expect(await screen.findByText(/23 meetings created/)).toBeInTheDocument();
  });

  it('links to the page where the meetings are confirmed', async () => {
    mockPreview.mockResolvedValue(preview({ meetings_created: 23 }));
    await openSection();
    expect(screen.getByRole('link', { name: 'Confirm past meetings' })).toHaveAttribute(
      'href',
      '/elections/past-meetings'
    );
    expect(screen.queryByText(/Elections module is off/)).not.toBeInTheDocument();
  });

  it('says Elections must be turned on instead of linking to a page that is off', async () => {
    mockIsModuleOn.mockImplementation((key: string) => key !== 'elections');
    mockPreview.mockResolvedValue(preview({ meetings_created: 23 }));
    await openSection();
    expect(screen.getByText(/The Elections module is off/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Confirm past meetings' })).not.toBeInTheDocument();
  });

  it('reads the undo control again once the meetings are made', async () => {
    const user = await openSection();
    const before = mockUndoPreview.mock.calls.length;

    await user.click(screen.getByRole('button', { name: 'Create meetings' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Create meetings' }));

    await screen.findByText(/23 meetings created/);
    await waitFor(() => expect(mockUndoPreview.mock.calls.length).toBeGreaterThan(before));
  });

  it('still lists the meetings an undo kept once the preview reloads', async () => {
    const step = (committed: boolean) => ({
      committed,
      blocked_by: [],
      removable: 22,
      kept_total: 1,
      kept: [{ kind: 'meeting', record_id: 'm-1', label: 'Business Meeting, 2026-11-09' }],
      already_gone: 0,
    });
    mockPreview.mockResolvedValueOnce(
      preview({
        meetings_created: 23,
        result: { meetings_created: 23, present: 300, absent: 120, committed_at: '2026-12-15T19:00:00Z' },
      })
    );
    mockUndoPreview.mockResolvedValue({ steps: { meetings: step(true) }, members_created: 0 });
    mockUndo.mockImplementation(() => {
      // As the server does: once undone, the step reads as not committed.
      mockUndoPreview.mockResolvedValue({ steps: { meetings: step(false) }, members_created: 0 });
      return Promise.resolve(undone);
    });
    const undone = {
      step: 'meetings',
      removed: 22,
      kept: 1,
      members_removed: 0,
      members_kept: 0,
      preview: { steps: { meetings: step(false) }, members_created: 0 },
    };
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ConfirmProvider>
          <MeetingsSection detail={detail} />
        </ConfirmProvider>
      </MemoryRouter>
    );
    await user.click(screen.getByRole('button', { name: 'Set up meetings' }));

    await user.click(await screen.findByRole('button', { name: 'Undo this step' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Undo this step' }));

    // The undo cleared the commit, so the section reads its preview again.
    await waitFor(() => expect(mockPreview).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Business Meeting, 2026-11-09')).toBeInTheDocument();
  });

  it('keeps the meetings when the confirmation is declined', async () => {
    const user = await openSection();

    await user.click(screen.getByRole('button', { name: 'Create meetings' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Not yet' }));

    expect(mockCommit).not.toHaveBeenCalled();
  });
});
