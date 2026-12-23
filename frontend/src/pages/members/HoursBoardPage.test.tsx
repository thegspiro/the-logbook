/**
 * The Hours Board page lays out what the server decided: lists, figures,
 * places and the period. It never ranks or totals members itself.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import { useAuthStore } from '../../stores/authStore';
import type { HoursBoard, HoursBoardRow } from '../../types/hoursBoard';

const getBoard = vi.fn();
vi.mock('../../services/api', () => ({
  hoursBoardService: { getBoard: (...args: unknown[]) => getBoard(...args) as unknown },
}));

import HoursBoardPage from './HoursBoardPage';

const row = (id: string, name: string, place: number | null, total: number): HoursBoardRow => ({
  user_id: id,
  name,
  rank: 'Firefighter',
  former_member: false,
  place,
  shift_hours: total - 10,
  training_hours: 10,
  admin_hours: null,
  total_hours: total,
  calls: 12,
  events_attended: null,
  meetings_attended: null,
  external_hours: null,
});

const board = (patch: Partial<HoursBoard> = {}): HoursBoard => ({
  enabled: true,
  period: 'year',
  period_start: '2025-01-01',
  period_end: '2025-12-31',
  previous_start: '2024-01-01',
  next_start: '2026-01-01',
  columns: ['shift_hours', 'training_hours', 'total_hours', 'calls'],
  order: 'ranked',
  rank_by: 'total_hours',
  ranking_style: 'medals',
  lists: [
    {
      id: 'all',
      name: 'All Members',
      visibility: 'members',
      rows: [row('u1', 'Dana Whitaker', 1, 300.5), row('me', 'Sam Ortega', 2, 200)],
    },
    { id: 'short', name: 'Shortlist', visibility: 'leadership', rows: [row('u1', 'Dana Whitaker', 1, 300.5)] },
  ],
  can_manage: false,
  ...patch,
});

describe('HoursBoardPage', () => {
  beforeEach(() => {
    getBoard.mockReset();
    getBoard.mockResolvedValue(board());
    useAuthStore.setState({ user: { id: 'me' } as never });
    // The router reads the real address, which a test that steps periods
    // leaves holding ?start=.
    window.history.replaceState({}, '', '/');
  });

  it('shows the period, the members in the server’s order, and the caller', async () => {
    renderWithRouter(<HoursBoardPage />);

    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('Dana Whitaker');
    expect(rows[0]).toHaveTextContent('Gold, place 1');
    expect(rows[1]).toHaveTextContent('Sam Ortega');
    expect(rows[1]).toHaveTextContent('You');
    expect(rows[1]).toHaveTextContent('Silver, place 2');
    expect(screen.getByText(/each member, January 1, 2025 – December 31, 2025/)).toBeInTheDocument();
    expect(getBoard).toHaveBeenCalledWith(undefined);
  });

  it('shows numbers rather than medals when the department chose them', async () => {
    getBoard.mockResolvedValue(board({ ranking_style: 'numbers' }));
    renderWithRouter(<HoursBoardPage />);

    const rows = within(await screen.findByRole('table'))
      .getAllByRole('row')
      .slice(1);
    expect(rows[0]).toHaveTextContent('Place 1');
    expect(rows[0]).not.toHaveTextContent('Gold');
  });

  it('shows no places on a plain table', async () => {
    getBoard.mockResolvedValue(board({ ranking_style: 'table' }));
    renderWithRouter(<HoursBoardPage />);

    const rows = within(await screen.findByRole('table'))
      .getAllByRole('row')
      .slice(1);
    expect(rows[0]).not.toHaveTextContent(/place/i);
  });

  it('totals each column of the list shown', async () => {
    renderWithRouter(<HoursBoardPage />);

    const totals = await screen.findByRole('list', { name: 'All Members totals' });
    const tile = (label: string) =>
      within(totals)
        .getAllByRole('listitem')
        .find((item) => item.textContent?.startsWith(label));
    expect(tile('Total hours')).toHaveTextContent('Total hours500.5');
    expect(tile('Calls run')).toHaveTextContent('Calls run24');
    // Two members on one call add two: a sum of members, not a call count.
    expect(tile('Calls run')).toHaveTextContent("Every member's added together");
    expect(tile('Total hours')).not.toHaveTextContent('added together');
  });

  it('switches lists with the tabs and marks a leadership list', async () => {
    const user = userEvent.setup();
    renderWithRouter(<HoursBoardPage />);

    const tab = await screen.findByRole('tab', { name: /Shortlist/ });
    expect(tab).toHaveTextContent('Leadership only');
    await user.click(tab);

    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2);
  });

  it('steps to the earlier period', async () => {
    const user = userEvent.setup();
    renderWithRouter(<HoursBoardPage />);

    await user.click(await screen.findByRole('button', { name: 'Earlier' }));

    expect(getBoard).toHaveBeenLastCalledWith('2024-01-01');
  });

  it('keeps the newer period when an older request finishes last', async () => {
    const user = userEvent.setup();
    let releaseEarlier: (value: HoursBoard) => void = () => undefined;
    const earlier = new Promise<HoursBoard>((resolve) => {
      releaseEarlier = resolve;
    });
    renderWithRouter(<HoursBoardPage />);
    await screen.findByRole('tab', { name: /All Members/ });

    // The 2024 request is still out when the member presses Back.
    getBoard.mockReturnValueOnce(earlier);
    await user.click(screen.getByRole('button', { name: 'Earlier' }));
    expect(getBoard).toHaveBeenLastCalledWith('2024-01-01');
    await act(async () => {
      // What Back does: the address changes, then the router hears popstate.
      window.history.pushState({}, '', window.location.pathname);
      window.dispatchEvent(new PopStateEvent('popstate'));
      await Promise.resolve();
    });
    expect(getBoard).toHaveBeenLastCalledWith(undefined);

    await act(async () => {
      releaseEarlier(
        board({
          period_start: '2024-01-01',
          lists: [{ id: 'all', name: 'Last year', visibility: 'members', rows: [] }],
        })
      );
      await earlier;
    });

    expect(screen.queryByRole('tab', { name: /Last year/ })).not.toBeInTheDocument();
    expect(await screen.findByRole('tab', { name: /All Members/ })).toBeInTheDocument();
  });

  it('cannot step past the current period', async () => {
    getBoard.mockResolvedValue(board({ next_start: null }));
    renderWithRouter(<HoursBoardPage />);

    expect(await screen.findByRole('button', { name: 'Later' })).toBeDisabled();
  });

  it('says the board is off, and points a manager at the settings', async () => {
    getBoard.mockResolvedValue(board({ enabled: false, lists: [], can_manage: true }));
    renderWithRouter(<HoursBoardPage />);

    expect(await screen.findByText('The hours board is off')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Board settings' })).toHaveAttribute(
      'href',
      '/members/admin/settings/hours-board'
    );
  });

  it('offers a retry when the board does not load', async () => {
    getBoard.mockRejectedValue(new Error('offline'));
    renderWithRouter(<HoursBoardPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Try again');
  });
});
