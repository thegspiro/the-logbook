import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockUpdate = vi.fn();

vi.mock('../../../services/api', () => ({
  organizationService: { updateSettings: (...a: unknown[]) => mockUpdate(...a) as unknown },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { QuorumCountingPanel } from './QuorumCountingPanel';
import type { MinutesReminderSettings } from '../types/minutes';

const settings = (overrides: Partial<MinutesReminderSettings> = {}): MinutesReminderSettings => ({
  action_item_reminders: true,
  reminder_days_before_due: 3,
  overdue_repeat_days: 7,
  open_items_digest: true,
  signature_slots: [],
  public_posting: false,
  executive_library_publishing: false,
  executive_public_posting: false,
  executive_effective_library: false,
  executive_effective_public: false,
  attendance_listing: 'all',
  auto_file_election_results: true,
  quorum_type: null,
  quorum_threshold: null,
  quorum_membership: 40,
  quorum_counts_late: true,
  quorum_counts_left_early: true,
  quorum_counts_retired: false,
  proxy_attendance: false,
  ...overrides,
});

describe('QuorumCountingPanel', () => {
  const onSaved = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdate.mockReset();
    mockUpdate.mockResolvedValue({});
    onSaved.mockReset();
    onSaved.mockResolvedValue(undefined);
  });

  const open = (overrides: Partial<MinutesReminderSettings> = {}, canEdit = true) =>
    render(<QuorumCountingPanel settings={settings(overrides)} canEdit={canEdit} onSaved={onSaved} />);

  it('shows what the server applies', () => {
    open({ quorum_counts_left_early: false, proxy_attendance: true });

    expect(screen.getByRole('checkbox', { name: /arrived late/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /left early/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /proxies/ })).toBeChecked();
  });

  it('offers nothing to save until a choice changes', () => {
    open();

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('saves every switch it owns and asks the page to re-read', async () => {
    const user = userEvent.setup();
    open();

    await user.click(screen.getByRole('checkbox', { name: /left early/ }));
    await user.click(screen.getByRole('checkbox', { name: /Retired Life members/ }));
    await user.click(screen.getByRole('checkbox', { name: /proxies/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(mockUpdate).toHaveBeenCalledWith({
      minutes: {
        quorum_counts_late: true,
        quorum_counts_left_early: false,
        quorum_counts_retired: true,
        proxy_attendance: true,
      },
      quorum_config: { enabled: false },
    });
    expect(onSaved).toHaveBeenCalled();
  });

  it('saves a percentage and says what it comes to today', async () => {
    const user = userEvent.setup();
    open();

    await user.selectOptions(screen.getByLabelText('Quorum'), 'percentage');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.type(screen.getByLabelText(/Percentage of current members/), '50.01');
    expect(screen.getByText(/With 40 current members today, 21 must attend\./)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ quorum_config: { enabled: true, type: 'percentage', threshold: 50.01 } })
    );
    expect(onSaved).toHaveBeenCalled();
  });

  it('shows the saved figure, and drops it when the kind of figure changes', async () => {
    const user = userEvent.setup();
    open({ quorum_type: 'count', quorum_threshold: 15 });

    expect(screen.getByLabelText('Quorum')).toHaveValue('count');
    expect(screen.getByLabelText(/Members who must attend/)).toHaveValue('15');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    await user.selectOptions(screen.getByLabelText('Quorum'), 'percentage');
    expect(screen.getByLabelText(/Percentage of current members/)).toHaveValue('');
  });

  it('turns quorum off', async () => {
    const user = userEvent.setup();
    open({ quorum_type: 'count', quorum_threshold: 15 });

    await user.selectOptions(screen.getByLabelText('Quorum'), 'none');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ quorum_config: { enabled: false } }));
  });

  it.each([
    ['percentage', '101'],
    ['percentage', '0'],
    ['count', '2.5'],
  ])('refuses a %s of %s', async (type, typed) => {
    const user = userEvent.setup();
    open();

    await user.selectOptions(screen.getByLabelText('Quorum'), type);
    await user.type(screen.getByLabelText(/Percentage of current members|Members who must attend/), typed);

    expect(screen.getByText(/^Enter a/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('is read-only without the settings permission', () => {
    open({}, false);

    expect(screen.getByLabelText('Quorum')).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /left early/ })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('does not report a save that failed', async () => {
    mockUpdate.mockRejectedValue(new Error('Nope'));
    const user = userEvent.setup();
    open();

    await user.click(screen.getByRole('checkbox', { name: /arrived late/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(onSaved).not.toHaveBeenCalled();
  });
});
