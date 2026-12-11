/**
 * App review B23 pass 9 — the member audit history's loads.
 *
 * SEC9-F1: nothing numbered the history loads. A Load More still in flight
 * when the officer changed the filter answered after the filtered list and
 * appended unfiltered entries under the new filter, then moved the page to 2,
 * so the next Load More skipped the filtered list's second page. A failed
 * first load also offered no way to try again but leaving the page.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { MemberAuditLogEntry } from '../types/user';

const mockGetHistory = vi.fn();
const mockGetUserRoles = vi.fn();

vi.mock('../services/userServices', () => ({
  userService: {
    getMemberAuditHistory: (...args: unknown[]) => mockGetHistory(...args) as unknown,
    getUserRoles: (...args: unknown[]) => mockGetUserRoles(...args) as unknown,
    getUserWithRoles: vi.fn(),
  },
}));

vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return {
    ...actual,
    useNavigate: () => vi.fn(),
    useParams: () => ({ userId: 'user-1' }),
  };
});

import MemberAuditHistoryPage from './MemberAuditHistoryPage';

const row = (id: number, description: string): MemberAuditLogEntry => ({
  id,
  timestamp: '2026-12-10T14:30:00Z',
  event_type: 'user_profile_updated',
  severity: 'info',
  description,
  changed_by_username: 'chief',
  event_data: {},
});

const page = (from: number, description: string) =>
  Array.from({ length: 50 }, (_, i) => row(from + i, `${description} ${from + i}`));

const deferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

describe('MemberAuditHistoryPage — app review B23 pass 9', () => {
  beforeEach(() => {
    mockGetHistory.mockReset();
    mockGetUserRoles.mockReset();
    mockGetUserRoles.mockResolvedValue({
      user_id: 'user-1',
      username: 'eadeyemi',
      full_name: 'Emeka Adeyemi',
      roles: [],
    });
  });

  it('keeps an older Load More out of the list for a newer filter', async () => {
    const olderPageTwo = deferred<MemberAuditLogEntry[]>();
    mockGetHistory
      .mockResolvedValueOnce(page(1, 'Unfiltered'))
      .mockReturnValueOnce(olderPageTwo.promise)
      .mockResolvedValueOnce(page(1001, 'Status change'));
    const user = userEvent.setup();
    renderWithRouter(<MemberAuditHistoryPage />);

    await user.click(await screen.findByRole('button', { name: 'Load More' }));
    await user.selectOptions(screen.getByLabelText(/filter/i), 'status_change');
    expect(await screen.findByText('Status change 1001')).toBeInTheDocument();

    olderPageTwo.resolve(page(51, 'Unfiltered'));
    await waitFor(() => expect(screen.queryByText('Loading...')).not.toBeInTheDocument());

    expect(screen.queryByText('Unfiltered 51')).not.toBeInTheDocument();
    expect(screen.getByText('Showing 50 entries')).toBeInTheDocument();
  });

  it("asks for the new filter's second page after an older Load More answers", async () => {
    const olderPageTwo = deferred<MemberAuditLogEntry[]>();
    mockGetHistory
      .mockResolvedValueOnce(page(1, 'Unfiltered'))
      .mockReturnValueOnce(olderPageTwo.promise)
      .mockResolvedValueOnce(page(1001, 'Status change'))
      .mockResolvedValueOnce([row(1051, 'Status change 1051')]);
    const user = userEvent.setup();
    renderWithRouter(<MemberAuditHistoryPage />);

    await user.click(await screen.findByRole('button', { name: 'Load More' }));
    await user.selectOptions(screen.getByLabelText(/filter/i), 'status_change');
    await screen.findByText('Status change 1001');
    olderPageTwo.resolve(page(51, 'Unfiltered'));
    await waitFor(() => expect(screen.queryByText('Loading...')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Load More' }));

    await waitFor(() => expect(mockGetHistory).toHaveBeenCalledTimes(4));
    expect(mockGetHistory.mock.calls[3]).toEqual(['user-1', 2, 'status_change']);
  });

  it('offers Try again when the history fails to load, and shows it once it loads', async () => {
    mockGetHistory
      .mockRejectedValueOnce(new Error('Server error'))
      .mockResolvedValueOnce([row(7, 'Member status changed')]);
    const user = userEvent.setup();
    renderWithRouter(<MemberAuditHistoryPage />);

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Member status changed')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mockGetHistory.mock.calls[1]).toEqual(['user-1', 1, undefined]);
  });
});
