import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ServiceHistory, ServicePeriod } from '../../types/user';

const mockGetServiceHistory = vi.fn();
const mockReplaceServicePeriods = vi.fn();
vi.mock('../../services/api', () => ({
  memberStatusService: {
    getServiceHistory: (...args: unknown[]) => mockGetServiceHistory(...args) as unknown,
    replaceServicePeriods: (...args: unknown[]) => mockReplaceServicePeriods(...args) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

// Import AFTER mocks
import { ServiceHistorySection } from './ServiceHistorySection';

const IMPLIED_STINT: ServicePeriod = {
  id: null,
  start_date: '2010-01-01',
  start_is_hire_date: true,
  end_date: null,
  separation_status: null,
  counts_toward_service: true,
  notes: null,
  days: 6000,
};

/** Never left: nothing recorded, one stint implied by the hire date. */
const IMPLIED: ServiceHistory = {
  user_id: 'u1',
  hire_date: '2010-01-01',
  revision: 'r1',
  periods: [IMPLIED_STINT],
  credited_days: 6000,
  credited_years: 16,
  prior_days: 0,
  effective_service_start: '2010-01-01',
  is_recorded: false,
  is_estimated: false,
  default_rejoin_credit: 'continue',
};

function renderSection(canEdit = true) {
  return render(<ServiceHistorySection userId="u1" canEdit={canEdit} tz="UTC" />);
}

describe('ServiceHistorySection', () => {
  beforeEach(() => {
    mockGetServiceHistory.mockReset();
    mockGetServiceHistory.mockResolvedValue(IMPLIED);
    mockReplaceServicePeriods.mockReset();
    mockReplaceServicePeriods.mockResolvedValue({ ...IMPLIED, is_recorded: true });
  });

  it('says when service is calculated from the hire date alone', async () => {
    renderSection();

    expect(await screen.findByText('Calculated from the hire date. No time away is recorded.')).toBeInTheDocument();
    expect(screen.getByText('Credited service')).toBeInTheDocument();
    expect(screen.queryByText('Prior service (not counted)')).not.toBeInTheDocument();
  });

  it('shows a closed stint through its last day', async () => {
    // 2020-03-01 through 2021-02-28 is 365 days served, a full year.
    const closed: ServicePeriod = {
      ...IMPLIED_STINT,
      id: 'p1',
      start_date: '2020-03-01',
      start_is_hire_date: false,
      end_date: '2021-02-28',
      separation_status: 'deceased',
      days: 365,
    };
    mockGetServiceHistory.mockResolvedValue({ ...IMPLIED, periods: [closed], is_recorded: true });
    renderSection();

    expect(await screen.findByText('1 year')).toBeInTheDocument();
  });

  it('offers no editing without members.manage', async () => {
    renderSection(false);

    await screen.findByText('Credited service');
    expect(screen.queryByRole('button', { name: 'Edit service history' })).not.toBeInTheDocument();
  });

  it('corrects the implied stint and adds earlier service in one save', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit service history' }));

    // The implied stint arrives as an editable row, named as the hire date.
    const first = screen.getByRole('group', { name: 'Stint 1' });
    expect(within(first).getByLabelText('Start')).toHaveValue('2010-01-01');
    expect(within(first).getByLabelText('Start')).toHaveAccessibleDescription(/this is also the hire date/);
    await user.type(within(first).getByLabelText(/^End/), '2015-01-01');
    await user.selectOptions(within(first).getByLabelText('How it ended'), 'dropped_voluntary');

    await user.click(screen.getByRole('button', { name: 'Add stint' }));
    const second = screen.getByRole('group', { name: 'Stint 2' });
    await user.type(within(second).getByLabelText('Start'), '2020-01-01');

    await user.click(screen.getByRole('button', { name: 'Save history' }));

    await waitFor(() =>
      expect(mockReplaceServicePeriods).toHaveBeenCalledWith(
        'u1',
        [
          {
            start_date: null,
            end_date: '2015-01-01',
            counts_toward_service: true,
            separation_status: 'dropped_voluntary',
            notes: null,
          },
          {
            start_date: '2020-01-01',
            end_date: null,
            counts_toward_service: true,
            separation_status: null,
            notes: null,
          },
        ],
        'r1',
        '2010-01-01'
      )
    );
    expect(await screen.findByRole('button', { name: 'Edit service history' })).toBeInTheDocument();
  });

  it('keeps ids and sends a removed stint by leaving it out', async () => {
    const user = userEvent.setup();
    mockGetServiceHistory.mockResolvedValue({
      ...IMPLIED,
      is_recorded: true,
      periods: [
        { ...IMPLIED_STINT, id: 'p1', end_date: '2015-01-01', separation_status: 'deceased' },
        { ...IMPLIED_STINT, id: 'p2', start_is_hire_date: false, start_date: '2020-01-01' },
      ],
    });
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit service history' }));
    await user.click(screen.getByRole('button', { name: 'Remove stint 1' }));
    await user.click(screen.getByRole('checkbox', { name: 'Counts toward length of service' }));
    await user.click(screen.getByRole('button', { name: 'Save history' }));

    await waitFor(() =>
      expect(mockReplaceServicePeriods).toHaveBeenCalledWith(
        'u1',
        [
          {
            id: 'p2',
            start_date: '2020-01-01',
            end_date: null,
            counts_toward_service: false,
            separation_status: null,
            notes: null,
          },
        ],
        'r1',
        '2010-01-01'
      )
    );
  });

  it('leaves an untouched hire date to the server, and sends one the officer changes', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit service history' }));
    await user.type(screen.getByLabelText(/^Notes/), 'Joined as a cadet');
    await user.click(screen.getByRole('button', { name: 'Save history' }));
    await waitFor(() => expect(mockReplaceServicePeriods).toHaveBeenCalledTimes(1));
    expect(mockReplaceServicePeriods).toHaveBeenLastCalledWith(
      'u1',
      [expect.objectContaining({ start_date: null, notes: 'Joined as a cadet' })],
      'r1',
      '2010-01-01'
    );

    await user.click(await screen.findByRole('button', { name: 'Edit service history' }));
    await user.clear(screen.getByLabelText('Start'));
    await user.type(screen.getByLabelText('Start'), '2009-06-01');
    await user.click(screen.getByRole('button', { name: 'Save history' }));
    await waitFor(() => expect(mockReplaceServicePeriods).toHaveBeenCalledTimes(2));
    expect(mockReplaceServicePeriods).toHaveBeenLastCalledWith(
      'u1',
      [expect.objectContaining({ start_date: '2009-06-01' })],
      'r1',
      '2010-01-01'
    );
  });

  it('says when an earlier stint will move the hire date, and tells the page after saving', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(<ServiceHistorySection userId="u1" canEdit tz="UTC" onSaved={onSaved} />);

    await user.click(await screen.findByRole('button', { name: 'Edit service history' }));
    expect(screen.queryByText(/Saving changes the hire date/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add stint' }));
    const earlier = screen.getByRole('group', { name: 'Stint 2' });
    await user.type(within(earlier).getByLabelText('Start'), '1998-05-01');
    await user.type(within(earlier).getByLabelText(/^End/), '2004-05-01');

    expect(within(earlier).getByText('First stint: this is also the hire date.')).toBeInTheDocument();
    expect(screen.getByText(/Saving changes the hire date from .*2010.* to .*1998/)).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Save history' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  it('keeps edits in progress when the hire date is corrected elsewhere on the page', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ServiceHistorySection userId="u1" canEdit tz="UTC" refreshKey="2010-01-01" />);
    await user.click(await screen.findByRole('button', { name: 'Edit service history' }));
    await user.type(screen.getByLabelText(/^Notes/), 'Joined as a cadet');

    mockGetServiceHistory.mockResolvedValue({
      ...IMPLIED,
      hire_date: '2010-04-01',
      periods: [{ ...IMPLIED_STINT, start_date: '2010-04-01' }],
    });
    rerender(<ServiceHistorySection userId="u1" canEdit tz="UTC" refreshKey="2010-04-01" />);

    await waitFor(() => expect(screen.getByLabelText('Start')).toHaveValue('2010-04-01'));
    expect(screen.getByLabelText(/^Notes/)).toHaveValue('Joined as a cadet');
  });

  it('sends the date it shows when the hire date is cleared elsewhere on the page', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ServiceHistorySection userId="u1" canEdit tz="UTC" refreshKey="2010-01-01" />);
    await user.click(await screen.findByRole('button', { name: 'Edit service history' }));

    mockGetServiceHistory.mockResolvedValue({ ...IMPLIED, hire_date: null, periods: [] });
    rerender(<ServiceHistorySection userId="u1" canEdit tz="UTC" refreshKey="" />);
    expect(await screen.findByText(/Saving sets the hire date to .*2010/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save history' }));

    await waitFor(() =>
      expect(mockReplaceServicePeriods).toHaveBeenCalledWith(
        'u1',
        [expect.objectContaining({ start_date: '2010-01-01' })],
        'r1',
        null
      )
    );
  });

  it('follows a new hire date entered after the old one was cleared', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ServiceHistorySection userId="u1" canEdit tz="UTC" refreshKey="2010-01-01" />);
    await user.click(await screen.findByRole('button', { name: 'Edit service history' }));
    await user.type(screen.getByLabelText(/^Notes/), 'Joined as a cadet');

    mockGetServiceHistory.mockResolvedValue({ ...IMPLIED, hire_date: null, periods: [] });
    rerender(<ServiceHistorySection userId="u1" canEdit tz="UTC" refreshKey="" />);
    expect(await screen.findByText(/Saving sets the hire date to/)).toBeInTheDocument();
    mockGetServiceHistory.mockResolvedValue({ ...IMPLIED, hire_date: '2010-02-01' });
    rerender(<ServiceHistorySection userId="u1" canEdit tz="UTC" refreshKey="2010-02-01" />);
    expect(await screen.findByDisplayValue('2010-02-01')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save history' }));

    await waitFor(() =>
      expect(mockReplaceServicePeriods).toHaveBeenCalledWith(
        'u1',
        [expect.objectContaining({ start_date: null, notes: 'Joined as a cadet' })],
        'r1',
        '2010-02-01'
      )
    );
  });

  it('sends the original start when it is typed back after the hire date moved', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ServiceHistorySection userId="u1" canEdit tz="UTC" refreshKey="2010-01-01" />);
    await user.click(await screen.findByRole('button', { name: 'Edit service history' }));
    await user.clear(screen.getByLabelText('Start'));
    await user.type(screen.getByLabelText('Start'), '2010-02-01');
    mockGetServiceHistory.mockResolvedValue({ ...IMPLIED, hire_date: '2010-03-01' });
    rerender(<ServiceHistorySection userId="u1" canEdit tz="UTC" refreshKey="2010-03-01" />);
    await screen.findByText(/changes the hire date from 3\/1\/2010/);
    await user.clear(screen.getByLabelText('Start'));
    await user.type(screen.getByLabelText('Start'), '2010-01-01');
    await user.click(screen.getByRole('button', { name: 'Save history' }));

    // Not null, which would keep the date the form says is being replaced.
    await waitFor(() =>
      expect(mockReplaceServicePeriods).toHaveBeenCalledWith(
        'u1',
        [expect.objectContaining({ start_date: '2010-01-01' })],
        'r1',
        '2010-01-01'
      )
    );
  });

  it('takes a hire date saved before the first stint was entered', async () => {
    const user = userEvent.setup();
    mockGetServiceHistory.mockResolvedValue({ ...IMPLIED, hire_date: null, periods: [] });
    const { rerender } = render(<ServiceHistorySection userId="u1" canEdit tz="UTC" refreshKey="" />);
    await user.click(await screen.findByRole('button', { name: 'Edit service history' }));
    await user.click(screen.getByRole('button', { name: 'Add stint' }));

    mockGetServiceHistory.mockResolvedValue({ ...IMPLIED, hire_date: '2010-06-01' });
    rerender(<ServiceHistorySection userId="u1" canEdit tz="UTC" refreshKey="2010-06-01" />);
    await waitFor(() => expect(mockGetServiceHistory).toHaveBeenCalledTimes(2));
    await user.type(await screen.findByLabelText('Start'), '2010-05-01');
    await user.click(screen.getByRole('button', { name: 'Save history' }));

    await waitFor(() =>
      expect(mockReplaceServicePeriods).toHaveBeenCalledWith(
        'u1',
        [expect.objectContaining({ start_date: '2010-05-01' })],
        'r1',
        '2010-06-01'
      )
    );
  });

  it('keeps the hire date a typed start was drafted against when the page reloads', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ServiceHistorySection userId="u1" canEdit tz="UTC" refreshKey="2010-01-01" />);
    await user.click(await screen.findByRole('button', { name: 'Edit service history' }));
    await user.clear(screen.getByLabelText('Start'));
    await user.type(screen.getByLabelText('Start'), '2010-03-01');

    // Another officer's correction, read when this one saves the phone number.
    mockGetServiceHistory.mockResolvedValue({ ...IMPLIED, hire_date: '2010-02-01' });
    rerender(<ServiceHistorySection userId="u1" canEdit tz="UTC" refreshKey="2010-02-01" />);
    expect(await screen.findByText(/changes the hire date from 2\/1\/2010/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save history' }));

    await waitFor(() =>
      expect(mockReplaceServicePeriods).toHaveBeenCalledWith(
        'u1',
        [expect.objectContaining({ start_date: '2010-03-01' })],
        'r1',
        '2010-01-01'
      )
    );
  });

  it('saves against the history the edits began from, not one loaded since', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ServiceHistorySection userId="u1" canEdit tz="UTC" refreshKey="active" />);
    await user.click(await screen.findByRole('button', { name: 'Edit service history' }));

    mockGetServiceHistory.mockResolvedValue({ ...IMPLIED, revision: 'r2' });
    rerender(<ServiceHistorySection userId="u1" canEdit tz="UTC" refreshKey="deceased" />);
    await waitFor(() => expect(mockGetServiceHistory).toHaveBeenCalledTimes(2));
    await user.click(await screen.findByRole('button', { name: 'Save history' }));

    await waitFor(() =>
      expect(mockReplaceServicePeriods).toHaveBeenCalledWith('u1', expect.any(Array), 'r1', '2010-01-01')
    );
  });

  it('refuses a stint with no start before sending anything', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit service history' }));
    await user.click(screen.getByRole('button', { name: 'Add stint' }));
    await user.click(screen.getByRole('button', { name: 'Save history' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Every stint needs a start date.');
    expect(mockReplaceServicePeriods).not.toHaveBeenCalled();
  });

  it('shows the backend refusal and stays in edit mode', async () => {
    const user = userEvent.setup();
    mockReplaceServicePeriods.mockRejectedValue(new Error('Service stints cannot overlap'));
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit service history' }));
    await user.click(screen.getByRole('button', { name: 'Save history' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Service stints cannot overlap');
    expect(screen.getByRole('button', { name: 'Save history' })).toBeInTheDocument();
  });
});
