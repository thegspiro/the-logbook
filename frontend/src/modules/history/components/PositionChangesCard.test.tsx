import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

const mockList = vi.fn();
const mockConfirm = vi.fn();
const mockDismiss = vi.fn();

vi.mock('../services/api', () => ({
  historyService: {
    listPositionChanges: (...args: unknown[]) => mockList(...args) as unknown,
    confirmPositionChanges: (...args: unknown[]) => mockConfirm(...args) as unknown,
    dismissPositionChanges: (...args: unknown[]) => mockDismiss(...args) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { PositionChangesCard } from './PositionChangesCard';

const handover = {
  name: 'Fire Chief',
  kind: 'rank',
  changed_on: '2026-12-01',
  changes: [
    {
      id: 'rank-a',
      member_name: 'Rosa Whitfield',
      person_id: 'p1',
      asks_start: false,
      asks_end: true,
      started_on: '2019-04-02',
      ended_on: '2026-12-01',
    },
    {
      id: 'rank-b',
      member_name: 'Miles Okafor',
      person_id: null,
      asks_start: true,
      asks_end: false,
      started_on: '2026-12-01',
      ended_on: null,
    },
  ],
};
const office = {
  name: 'President',
  kind: 'office',
  changed_on: '2026-11-03',
  changes: [
    {
      id: 'position-c',
      member_name: 'Lena Marsh',
      person_id: 'p3',
      asks_start: true,
      asks_end: false,
      started_on: '2026-11-03',
      ended_on: null,
    },
  ],
};

const renderCard = () =>
  render(
    <MemoryRouter>
      <PositionChangesCard />
    </MemoryRouter>
  );

describe('PositionChangesCard', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockList.mockResolvedValue([handover, office]);
    mockConfirm.mockReset();
    mockConfirm.mockResolvedValue([office]);
    mockDismiss.mockReset();
    mockDismiss.mockResolvedValue([handover]);
  });

  it('starts each date as the day of the change and saves the corrected ones together', async () => {
    renderCard();
    const form = await screen.findByRole('form', { name: 'Fire Chief changed' });
    expect(within(form).getByLabelText('Last day for Rosa Whitfield')).toHaveValue('2026-12-01');
    expect(within(form).getByText(/a draft will be started/)).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText('First day for Miles Okafor'), { target: { value: '2027-01-15' } });
    await userEvent.click(within(form).getByRole('button', { name: 'Add to history' }));
    expect(mockConfirm).toHaveBeenCalledWith([
      { id: 'rank-a', started_on: null, ended_on: '2026-12-01' },
      { id: 'rank-b', started_on: '2027-01-15', ended_on: null },
    ]);
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Fire Chief changed' })).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { name: 'Position changes to confirm (1)' })).toBeInTheDocument();
  });

  it('leaves out a change the Historian does not want recorded', async () => {
    renderCard();
    const form = await screen.findByRole('form', { name: 'President changed' });
    await userEvent.click(within(form).getByRole('button', { name: "Don't record this" }));
    expect(mockDismiss).toHaveBeenCalledWith(['position-c']);
    await waitFor(() => expect(screen.queryByRole('form', { name: 'President changed' })).not.toBeInTheDocument());
  });

  it('says so when the changes could not be loaded', async () => {
    mockList.mockRejectedValue(new Error('The server is down'));
    renderCard();
    expect(await screen.findByRole('alert')).toHaveTextContent('The server is down');
  });
});
