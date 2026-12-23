import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { StaffingLeftoversView } from '../../../modules/integrations/types/historicalImport';

const mockList = vi.fn();
const mockUpdate = vi.fn();
const mockReviewShown = vi.fn();

vi.mock('../../../modules/integrations/services/historicalImportApi', () => ({
  historicalImportService: {
    getStaffingLeftovers: (...a: unknown[]) => mockList(...a) as unknown,
    updateStaffingLeftovers: (...a: unknown[]) => mockUpdate(...a) as unknown,
    reviewShownStaffingLeftovers: (...a: unknown[]) => mockReviewShown(...a) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import StaffingLeftovers from './StaffingLeftovers';

const seats: StaffingLeftoversView = {
  kind: 'signups',
  total: 1,
  members: [{ id: 'u-1', name: 'Alice Ng' }],
  items: [
    {
      key: 'seat-501-4',
      state: 'open',
      date: '2016-05-03',
      member_id: 'u-1',
      member: 'Alice Ng',
      activity: 'A106E NS',
      title: 'Driver',
      paired_with: null,
      candidates: [
        { attendance_id: 'att-9', date: '2016-05-03', start: '2016-05-03T08:00:00Z', end: '2016-05-03T12:00:00Z' },
      ],
    },
  ],
};

const hours: StaffingLeftoversView = {
  kind: 'hours',
  total: 1,
  members: [{ id: 'u-1', name: 'Alice Ng' }],
  items: [
    {
      key: 'att-9',
      state: 'open',
      date: '2016-05-03',
      member_id: 'u-1',
      member: 'Alice Ng',
      attendance_id: 'att-9',
      start: '2016-05-03T08:00:00Z',
      end: '2016-05-03T12:00:00Z',
    },
  ],
};

describe('StaffingLeftovers', () => {
  const onChanged = vi.fn();

  beforeEach(() => {
    mockList.mockReset();
    mockUpdate.mockReset();
    onChanged.mockReset();
    mockList.mockImplementation((_id: string, query: { kind: string }) =>
      Promise.resolve(query.kind === 'hours' ? hours : seats)
    );
    mockUpdate.mockResolvedValue(undefined);
    mockReviewShown.mockReset();
    mockReviewShown.mockResolvedValue(1);
  });

  it('pairs a seat with one of its member’s hours entries', async () => {
    const user = userEvent.setup();
    renderWithRouter(<StaffingLeftovers importId="imp-1" tz="UTC" onChanged={onChanged} />);

    const pair = await screen.findByLabelText("Pair Alice Ng's Driver seat with hours");
    await user.selectOptions(pair, 'att-9');

    expect(mockUpdate).toHaveBeenCalledWith('imp-1', { pairs: { 'seat-501-4': 'att-9' } });
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  });

  it('does not offer seats as hours when the hours cannot be read', async () => {
    mockList.mockImplementation((_id: string, query: { kind: string }) =>
      query.kind === 'hours' ? Promise.reject(new Error('down')) : Promise.resolve(seats)
    );
    const user = userEvent.setup();
    renderWithRouter(<StaffingLeftovers importId="imp-1" tz="UTC" onChanged={onChanged} />);
    await screen.findByText('Alice Ng · Driver');

    await user.click(screen.getByRole('button', { name: 'Hours with no seat' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be read');
    expect(screen.queryByRole('button', { name: 'Mark reviewed' })).not.toBeInTheDocument();
  });

  it('marks an hours entry reviewed by its own key', async () => {
    const user = userEvent.setup();
    renderWithRouter(<StaffingLeftovers importId="imp-1" tz="UTC" onChanged={onChanged} />);

    await user.click(screen.getByRole('button', { name: 'Hours with no seat' }));
    // The hours row names the member alone; the seat row reads "Alice Ng · Driver".
    await screen.findByText('Alice Ng', { selector: 'p' });
    await user.click(screen.getByRole('button', { name: 'Mark reviewed' }));

    expect(mockUpdate).toHaveBeenCalledWith('imp-1', { reviewed: { 'hours:att-9': true } });
  });

  it('asks the server for one member and the resolved entries too', async () => {
    const user = userEvent.setup();
    renderWithRouter(<StaffingLeftovers importId="imp-1" tz="UTC" onChanged={onChanged} />);

    await screen.findByText('Alice Ng · Driver');
    await user.selectOptions(screen.getByLabelText('Member'), 'u-1');
    await user.click(screen.getByRole('checkbox', { name: 'Show paired and reviewed' }));

    await waitFor(() =>
      expect(mockList).toHaveBeenLastCalledWith('imp-1', {
        kind: 'signups',
        member_id: 'u-1',
        date_from: undefined,
        date_to: undefined,
        show_resolved: true,
        offset: 0,
        limit: 25,
      })
    );
  });

  it('marks every open entry the filters show reviewed, after asking', async () => {
    const user = userEvent.setup();
    renderWithRouter(<StaffingLeftovers importId="imp-1" tz="UTC" onChanged={onChanged} />);

    await screen.findByText('Alice Ng · Driver');
    await user.selectOptions(screen.getByLabelText('Member'), 'u-1');
    await user.click(screen.getByRole('button', { name: 'Mark all 1 reviewed' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Mark 1 reviewed?')).toBeInTheDocument();
    // Nothing is deleted, so the dialog is not drawn as a deletion.
    expect(within(dialog).getByRole('button', { name: 'Mark reviewed' })).toHaveClass('bg-blue-600');
    await user.click(within(dialog).getByRole('button', { name: 'Mark reviewed' }));

    await waitFor(() =>
      expect(mockReviewShown).toHaveBeenCalledWith('imp-1', {
        kind: 'signups',
        member_id: 'u-1',
        date_from: undefined,
        date_to: undefined,
      })
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  });

  it('offers and marks only what the newest list shows when an older read answers last', async () => {
    const user = userEvent.setup();
    renderWithRouter(<StaffingLeftovers importId="imp-1" tz="UTC" onChanged={onChanged} />);
    await screen.findByRole('button', { name: 'Mark all 1 reviewed' });

    // Narrow by a start date, then clear it before either read answers.
    const held: ((view: StaffingLeftoversView) => void)[] = [];
    mockList.mockImplementation(
      () =>
        new Promise<StaffingLeftoversView>((resolve) => {
          held.push(resolve);
        })
    );
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2016-05-01' } });
    await waitFor(() => expect(held).toHaveLength(1));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '' } });
    await waitFor(() => expect(held).toHaveLength(2));

    // The cleared list answers first, then the superseded narrow one.
    held[1]?.({ ...seats, total: 80 });
    await screen.findByRole('button', { name: 'Mark all 80 reviewed' });
    held[0]?.({ ...seats, total: 3 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole('button', { name: 'Mark all 3 reviewed' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Mark all 80 reviewed' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Mark 80 reviewed?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Mark reviewed' }));
    await waitFor(() =>
      expect(mockReviewShown).toHaveBeenCalledWith('imp-1', {
        kind: 'signups',
        member_id: undefined,
        date_from: undefined,
        date_to: undefined,
      })
    );
  });

  it('marks nothing when the reviewer keeps them open', async () => {
    const user = userEvent.setup();
    renderWithRouter(<StaffingLeftovers importId="imp-1" tz="UTC" onChanged={onChanged} />);

    await user.click(await screen.findByRole('button', { name: 'Mark all 1 reviewed' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Keep them open' }));

    expect(mockReviewShown).not.toHaveBeenCalled();
  });

  it('is not offered while paired and reviewed entries are shown too', async () => {
    const user = userEvent.setup();
    renderWithRouter(<StaffingLeftovers importId="imp-1" tz="UTC" onChanged={onChanged} />);

    await screen.findByRole('button', { name: 'Mark all 1 reviewed' });
    await user.click(screen.getByRole('checkbox', { name: 'Show paired and reviewed' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: /^Mark all/ })).not.toBeInTheDocument());
  });
});
