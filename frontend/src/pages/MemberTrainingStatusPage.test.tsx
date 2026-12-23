import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockToastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: { error: (...args: unknown[]) => mockToastError(...args) as unknown, success: vi.fn() },
}));

const getMemberPeriodStatus = vi.fn();
vi.mock('../services/trainingServices', () => ({
  trainingService: {
    getMemberPeriodStatus: (...args: unknown[]) => getMemberPeriodStatus(...args) as unknown,
  },
}));

vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import { renderWithRouter } from '../test/utils';
import MemberTrainingStatusPage from './MemberTrainingStatusPage';

describe('MemberTrainingStatusPage', () => {
  beforeEach(() => {
    mockToastError.mockReset();
    getMemberPeriodStatus.mockReset();
    getMemberPeriodStatus.mockResolvedValue({ members: [] });
  });

  // An empty roster reads as "nobody trained this period", so a 200 whose body
  // is not this shape (a captive portal's HTML page) must be reported as a
  // failed load. Reading it unchecked crashed the whole Training hub on
  // `rows is not iterable`.
  it.each([
    ['an HTML page', '<html>Sign in to Wi-Fi</html>'],
    ['an object without members', {}],
  ])('reports a failed load for %s instead of crashing', async (_label, body) => {
    getMemberPeriodStatus.mockResolvedValue(body);
    renderWithRouter(<MemberTrainingStatusPage />);

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Failed to load member training status'));
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument();
  });

  it('loads without an error for a well-formed empty period', async () => {
    renderWithRouter(<MemberTrainingStatusPage />);

    expect(await screen.findByText('No members to show')).toBeInTheDocument();
    expect(mockToastError).not.toHaveBeenCalled();
  });

  // Rendered bare inside the <tr>, the sort buttons all collapsed into one
  // anonymous cell above the first columns, so no heading sat over its data.
  it('renders one column header per data column', async () => {
    getMemberPeriodStatus.mockResolvedValue({
      members: [
        {
          user_id: 'u1',
          member_name: 'Adams, Laura',
          trainings_completed: 0,
          hours_completed: 0,
          last_activity: null,
          compliance_status: 'red',
          requirements_met: 0,
          requirements_total: 2,
        },
      ],
    });
    renderWithRouter(<MemberTrainingStatusPage />);

    await screen.findByText('Adams, Laura');
    const headers = screen.getAllByRole('columnheader');
    expect(headers.map((h) => h.textContent)).toEqual(['Member', 'Trainings', 'Hours', 'Last activity', 'Status']);
    const firstRow = screen.getAllByRole('row')[1];
    expect(firstRow).toBeDefined();
    expect(within(firstRow as HTMLElement).getAllByRole('cell')).toHaveLength(headers.length);
    expect(headers.every((h) => h.getAttribute('aria-sort') !== null)).toBe(true);
  });

  // Owner decision 2026-12-15: an exempt member is graded and labelled, so
  // their figures show beside the Exempt badge.
  it('shows an exempt member graded beside the Exempt label', async () => {
    getMemberPeriodStatus.mockResolvedValue({
      members: [
        {
          user_id: 'u1',
          member_name: 'Boss, Chief',
          trainings_completed: 1,
          hours_completed: 2,
          last_activity: null,
          compliance_status: 'exempt',
          requirements_met: 1,
          requirements_total: 2,
        },
      ],
    });
    renderWithRouter(<MemberTrainingStatusPage />);

    const row = await screen.findByRole('row', { name: /Boss, Chief/ });
    expect(within(row).getByText('Exempt')).toBeInTheDocument();
    expect(within(row).getByText('1/2 met')).toBeInTheDocument();
  });

  // Stepping through months fires a load per step, and the answers can come
  // back in any order. The rows on screen were whichever answered last, while
  // the export named its file after the month selected — so a file called
  // November could hold December's roster.
  describe('changing the period while a load is out', () => {
    const member = (name: string) => ({
      user_id: name,
      member_name: name,
      trainings_completed: 1,
      hours_completed: 2,
      last_activity: null,
      compliance_status: 'green',
      requirements_met: 1,
      requirements_total: 1,
    });

    const deferred = () => {
      let resolve: (value: unknown) => void = () => undefined;
      let reject: (reason: unknown) => void = () => undefined;
      const promise = new Promise<unknown>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };

    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    let exported: { name: string; blob: Blob | null };

    beforeEach(() => {
      exported = { name: '', blob: null };
      URL.createObjectURL = vi.fn((blob: Blob) => {
        exported.blob = blob;
        return 'blob:mock';
      });
      URL.revokeObjectURL = vi.fn();
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        exported.name = this.download;
      });
    });

    afterEach(() => {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      vi.restoreAllMocks();
    });

    it('shows and exports the period last asked for, whatever order the answers arrive in', async () => {
      const current = deferred();
      const previous = deferred();
      getMemberPeriodStatus.mockReturnValueOnce(current.promise).mockReturnValueOnce(previous.promise);
      const user = userEvent.setup();
      renderWithRouter(<MemberTrainingStatusPage />);

      await user.click(screen.getByRole('button', { name: 'Previous month' }));
      const [previousStart, previousEnd] = getMemberPeriodStatus.mock.calls[1] as [string, string];
      previous.resolve({ members: [member('Previous Month Member')] });
      expect(await screen.findByText('Previous Month Member')).toBeInTheDocument();
      await act(async () => {
        current.resolve({ members: [member('Current Month Member')] });
        await current.promise;
      });

      expect(screen.getByText('Previous Month Member')).toBeInTheDocument();
      expect(screen.queryByText('Current Month Member')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Export CSV/ }));
      expect(exported.name).toBe(`training-status_${previousStart}_to_${previousEnd}.csv`);
      const csv = await (exported.blob as Blob).text();
      expect(csv).toContain('Previous Month Member');
      expect(csv).not.toContain('Current Month Member');
    });

    it('exports hours as the table shows them, at quarter-hour precision', async () => {
      // The CSV wrote the raw sum, 7.333333333333333, beside a table reading 7.25.
      getMemberPeriodStatus.mockResolvedValue({
        members: [{ ...member('Thirds Member'), hours_completed: 22 / 3 }],
      });
      const user = userEvent.setup();
      renderWithRouter(<MemberTrainingStatusPage />);
      await screen.findByText('Thirds Member');

      await user.click(screen.getByRole('button', { name: /Export CSV/ }));
      const csv = await (exported.blob as Blob).text();
      expect(csv.split('\n')[1]).toBe('Thirds Member,1,7.25,,Compliant,1,1');
    });

    it('drops the last period’s rows when the next one fails to load, and offers to try again', async () => {
      getMemberPeriodStatus.mockResolvedValueOnce({ members: [member('Current Month Member')] });
      getMemberPeriodStatus.mockRejectedValueOnce(new Error('offline'));
      const user = userEvent.setup();
      renderWithRouter(<MemberTrainingStatusPage />);
      await screen.findByText('Current Month Member');

      await user.click(screen.getByRole('button', { name: 'Previous month' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load member training status');
      expect(screen.queryByText('Current Month Member')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Export CSV/ })).toBeDisabled();

      getMemberPeriodStatus.mockResolvedValueOnce({ members: [member('Previous Month Member')] });
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('Previous Month Member')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    // An invalid range is answered by its own message; the failure notice from
    // an earlier load would claim a load failed that was never attempted.
    it('drops an earlier load failure when the range entered is invalid', async () => {
      getMemberPeriodStatus.mockRejectedValue(new Error('offline'));
      const user = userEvent.setup();
      renderWithRouter(<MemberTrainingStatusPage />);
      expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load member training status');

      await user.click(screen.getByRole('button', { name: 'Custom range' }));
      const start = screen.getByLabelText('Start date');
      fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2000-01-01' } });

      expect((start as HTMLInputElement).value > '2000-01-01').toBe(true);
      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    });
  });

  it('waits for the second date of a custom range rather than calling the empty box out of order', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MemberTrainingStatusPage />);
    await screen.findByText('No members to show');
    await user.click(screen.getByRole('button', { name: 'Custom range' }));
    const calls = getMemberPeriodStatus.mock.calls.length;

    fireEvent.change(screen.getByLabelText('End date'), { target: { value: '' } });

    expect(await screen.findByText('Choose a start and an end date.')).toBeInTheDocument();
    expect(mockToastError).not.toHaveBeenCalled();
    expect(getMemberPeriodStatus.mock.calls.length).toBe(calls);
  });

  it('tells a screen reader which period choice is on', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MemberTrainingStatusPage />);
    await screen.findByText('No members to show');

    expect(screen.getByRole('button', { name: 'Month' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Custom range' }));
    expect(screen.getByRole('button', { name: 'Custom range' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Month' })).toHaveAttribute('aria-pressed', 'false');
  });
});
